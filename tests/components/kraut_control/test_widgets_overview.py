"""Focused unit and integration tests for ``frontend.widgets.overview``."""

from __future__ import annotations

import json
import math
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.const import STATE_OFF, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.adapters import HardwareAdapter
from custom_components.kraut_control.cameras import ConfiguredCamera
from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DEVICE_BINDINGS,
    CONF_TENT_CAMERAS,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    CuringContainerSnapshot,
    GrowthPhase,
    OperatingMode,
    PriorityTier,
    RangeBand,
)
from custom_components.kraut_control.engine.models import (
    ActionHint,
    LimitedActuatorSummary,
    SafetyEvent,
)
from custom_components.kraut_control.frontend.schemas import GrowboxOverviewPayload
from custom_components.kraut_control.frontend.widgets.common import (
    _round_finite_opt as _round_finite,
)
from custom_components.kraut_control.frontend.widgets.common import resolve_widget_context
from custom_components.kraut_control.frontend.widgets.overview import (
    _build_curing_summary,
    _build_status_payload,
    _classify_overview_metric,
    _finite_band,
    _resolve_last_snapshot_url,
    _serialize_action_hints,
    _serialize_limited_actuators,
    build_growbox_overview_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry

from ._helpers import assert_matches_typeddict, make_growbox_entry
from ._widget_test_helpers import setup_widget_tent

_PLUS_2 = timezone(timedelta(hours=2))


def _assert_json_clean(payload: object) -> None:
    """Assert payload serializes cleanly as strict JSON with zero NaN/Inf/-0.0 values."""
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded

    def _walk(node: object, path: str) -> None:
        if isinstance(node, float):
            assert math.isfinite(node), f"Non-finite float at {path}: {node!r}"
            if node == 0.0:
                assert math.copysign(1.0, node) > 0.0, f"Negative zero at {path}"
        elif isinstance(node, dict):
            for key, value in node.items():
                _walk(value, f"{path}.{key}")
        elif isinstance(node, (list, tuple)):
            for idx, item in enumerate(node):
                _walk(item, f"{path}[{idx}]")

    _walk(payload, "$")


def _make_light_adapter(
    *,
    actuator_id: str,
    watched: tuple[str, ...],
    is_on: bool = True,
    level_pct: float | None = 65.0,
    capability: str = "variable",
) -> MagicMock:
    """Create a minimal ``HardwareAdapter`` mock for grow-light summary tests."""
    adapter = MagicMock(spec=HardwareAdapter)
    adapter.actuator_id = actuator_id
    adapter.role = ActuatorRole.GROW_LIGHT
    adapter.watched_entity_ids = watched
    adapter.power_sensor_entity_id = None
    adapter.ui_capability_kind.return_value = capability
    adapter.read_snapshot.return_value = ActuatorStateSnapshot(
        actuator_id=actuator_id,
        role=ActuatorRole.GROW_LIGHT,
        is_on=is_on,
        level_pct=level_pct,
    )
    return adapter


def test_round_finite_and_band_helpers_sanitize_non_finite_negative_zero_and_inversion() -> None:
    """Numeric helpers reject NaN/Inf/bool/overflow, normalize -0.0, and order inverted bands."""
    assert _round_finite(24.56, 1) == 24.6
    assert _round_finite(25, 1) == 25.0
    neg_zero = _round_finite(-0.0001, 2)
    assert neg_zero == 0.0
    assert neg_zero is not None and math.copysign(1.0, neg_zero) > 0.0

    for bad in (None, True, False, "24.5", float("nan"), float("inf"), float("-inf"), 10**400):
        assert _round_finite(bad, 1) is None

    assert _finite_band(float("nan"), 26.0) is None
    assert _finite_band(20.0, float("inf")) is None
    assert _finite_band(True, 26.0) is None
    assert _finite_band(20.0, 26.0) == (20.0, 26.0)
    assert _finite_band(26.0, 20.0) == (20.0, 26.0)
    unrounded_zero = _finite_band(-0.0, 1.5)
    assert unrounded_zero == (0.0, 1.5)
    assert unrounded_zero is not None and math.copysign(1.0, unrounded_zero[0]) > 0.0

    rounded_zero = _finite_band(-0.001, 1.256, decimals=2)
    assert rounded_zero == (0.0, 1.26)
    assert rounded_zero is not None and math.copysign(1.0, rounded_zero[0]) > 0.0
    assert _finite_band(26.04, 20.06, decimals=1) == (20.1, 26.0)


@pytest.mark.parametrize(
    ("value", "unavailable", "band", "hard_max", "raw_value", "expected"),
    [
        (None, False, (20.0, 26.0), None, None, "unavailable"),
        (float("nan"), False, (20.0, 26.0), 30.0, None, "unavailable"),
        (float("inf"), False, (20.0, 26.0), 30.0, None, "unavailable"),
        (float("-inf"), False, (20.0, 26.0), None, None, "unavailable"),
        (22.0, True, (20.0, 26.0), None, None, "unavailable"),
        (52.5, False, (40.0, 50.0), 52.5, 52.54, "above_ceiling"),
        (55.0, False, (40.0, 50.0), 52.5, float("nan"), "above_ceiling"),
        (55.0, False, None, 52.5, 55.0, "above_ceiling"),
        (45.0, False, (40.0, 50.0), float("nan"), 45.0, "in_range"),
        (45.0, False, None, None, None, "neutral"),
        (45.0, False, (float("nan"), 50.0), None, None, "neutral"),
        (19.0, False, (26.0, 20.0), None, None, "below"),
        (23.0, False, (26.0, 20.0), None, None, "in_range"),
        (27.0, False, (26.0, 20.0), None, None, "above"),
    ],
)
def test_classify_overview_metric_edge_cases(
    value: float | None,
    unavailable: bool,
    band: tuple[float, float] | None,
    hard_max: float | None,
    raw_value: float | None,
    expected: str,
) -> None:
    """Metric classification handles NaN/Inf values, ceilings, inverted bands, and raw RH edges."""
    assert (
        _classify_overview_metric(
            value=value,
            unavailable=unavailable,
            band=band,
            hard_max=hard_max,
            raw_value=raw_value,
        )
        == expected
    )


def test_serialize_limited_actuators_and_action_hints_sanitize_edges() -> None:
    """Limit and hint serializers drop non-finite/blank items, clamp bounds, and normalize UTC."""
    items = (
        LimitedActuatorSummary(
            role=ActuatorRole.EXHAUST_FAN,
            actuator_id="fan.ignored",
            kind="user_max",
            unconstrained_pct=90.0,
            applied_pct=50.0,
            relevant=False,
        ),
        LimitedActuatorSummary(
            role=ActuatorRole.EXHAUST_FAN,
            actuator_id="fan.nan_unconstrained",
            kind="user_max",
            unconstrained_pct=float("nan"),
            applied_pct=50.0,
            relevant=True,
        ),
        LimitedActuatorSummary(
            role=ActuatorRole.EXHAUST_FAN,
            actuator_id="fan.inf_applied",
            kind="user_max",
            unconstrained_pct=90.0,
            applied_pct=float("inf"),
            relevant=True,
        ),
        LimitedActuatorSummary(
            role=ActuatorRole.EXHAUST_FAN,
            actuator_id="   ",
            kind="user_max",
            unconstrained_pct=90.0,
            applied_pct=50.0,
            relevant=True,
        ),
        LimitedActuatorSummary(
            role=ActuatorRole.EXHAUST_FAN,
            actuator_id=" exhaust_fan:fan.tent_ex ",
            kind="user_max",
            unconstrained_pct=125.4,
            applied_pct=-0.04,
            relevant=True,
            safety_purge_capped=True,
        ),
    )
    serialized = _serialize_limited_actuators(items, lang="en")
    assert len(serialized) == 1
    assert serialized[0]["actuator_id"] == "fan.tent_ex"
    assert serialized[0]["role"] == "exhaust_fan"
    assert serialized[0]["unconstrained_pct"] == 100.0
    assert serialized[0]["applied_pct"] == 0.0
    assert math.copysign(1.0, serialized[0]["applied_pct"]) > 0.0
    assert serialized[0]["safety_purge_capped"] is True

    hints = (
        ActionHint(
            code="open_window_cool",
            severity="warning",
            since_utc=datetime(2026, 6, 15, 10, 30),
        ),
        ActionHint(
            code="open_window_dry",
            severity="info",
            since_utc=None,
        ),
    )
    hint_items = _serialize_action_hints(hints, lang="en")
    assert len(hint_items) == 2
    assert hint_items[0]["since"] == "2026-06-15T10:30:00+00:00"
    assert "since" not in hint_items[1]
    _assert_json_clean(serialized)
    _assert_json_clean(hint_items)


def test_resolve_last_snapshot_url_handles_mixed_case_legacy_and_naive_timestamps() -> None:
    """Snapshot URL lookup folds mixed-case/blank legacy camera IDs and handles naive datetimes."""
    cameras = (
        ConfiguredCamera(
            entity_id="camera.primary_cam",
            label="Primary",
            slug="camera_primary_cam",
            is_primary=True,
        ),
        ConfiguredCamera(
            entity_id="camera.side_cam",
            label="Side",
            slug="camera_side_cam",
            is_primary=False,
        ),
    )
    assert _resolve_last_snapshot_url("entry-1", (), ()) is None
    assert _resolve_last_snapshot_url("entry-1", (), cameras) is None

    # Only side-camera, user-upload, and blank/slash-only paths -> returns None.
    non_primary_journal = (
        RunJournalEntry(
            entry_id="side-only",
            timestamp_utc=datetime(2026, 6, 15, 10, 0, tzinfo=UTC),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/tent/run/side.jpg",
                    captured_at=datetime(2026, 6, 15, 10, 0, tzinfo=UTC),
                    camera_id="camera.side_cam",
                ),
                JournalMedia(
                    file_path="snapshots/tent/run/upload.jpg",
                    captured_at=datetime(2026, 6, 15, 11, 0, tzinfo=UTC),
                    source="upload",
                    camera_id="camera.primary_cam",
                ),
                JournalMedia(
                    file_path="   ",
                    captured_at=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
                    camera_id="camera.primary_cam",
                ),
                JournalMedia(
                    file_path="///",
                    captured_at=datetime(2026, 6, 15, 13, 0, tzinfo=UTC),
                    camera_id="camera.primary_cam",
                ),
            ),
        ),
    )
    assert _resolve_last_snapshot_url("entry-1", non_primary_journal, cameras) is None

    # Mixed-case, blank-legacy, naive, and non-UTC timestamps compare without TypeError.
    mixed_journal = (
        RunJournalEntry(
            entry_id="blank-cam",
            timestamp_utc=datetime(2026, 6, 15, 10, 0, tzinfo=UTC),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/tent/run/legacy_blank.jpg",
                    captured_at=datetime(2026, 6, 15, 10, 0),
                    camera_id="   ",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="mixed-case-cam",
            timestamp_utc=datetime(2026, 6, 15, 11, 0, tzinfo=UTC),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/tent/run/mixed_case.jpg",
                    captured_at=datetime(2026, 6, 15, 13, 30, tzinfo=_PLUS_2),
                    camera_id=" Camera.Primary_Cam ",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="side-newer",
            timestamp_utc=datetime(2026, 6, 15, 15, 0, tzinfo=UTC),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/tent/run/side_newer.jpg",
                    captured_at=datetime(2026, 6, 15, 15, 0, tzinfo=UTC),
                    camera_id="camera.side_cam",
                ),
            ),
        ),
    )
    # 13:30+02:00 == 11:30Z > 10:00Z naive, while side_newer (15:00Z) is ignored.
    assert _resolve_last_snapshot_url("entry-1", mixed_journal, cameras) == (
        "/api/kraut_control/snapshots/entry-1/snapshots/tent/run/mixed_case.jpg"
    )


async def test_light_summary_resolves_role_prefixed_and_case_insensitive_adapter_keys(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """``_build_light_summary`` resolves ``grow_light:<lowered>`` and lowercase adapter keys."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T14:00:00+00:00")

    hass.states.async_set("sensor.lp_temp", "24.0")
    hass.states.async_set("sensor.lp_rh", "52.0")
    # Entity reports non-dimmable onoff mode so adapter capability vs fallback is clearly distinct.
    hass.states.async_set(
        "light.prefixed_lamp",
        "on",
        {"brightness": 128, "supported_color_modes": ["onoff"]},
    )

    entry = make_growbox_entry(
        name="Prefixed Lamp Tent",
        temp_sensors=("sensor.lp_temp",),
        humidity_sensors=("sensor.lp_rh",),
        grow_light="light.prefixed_lamp",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # Configure mixed-case control binding while storing adapter under role-prefixed lowercase key.
    mixed_bindings = [
        {
            **binding,
            "control": "Light.Prefixed_Lamp",
        }
        if binding.get("role") == ActuatorRole.GROW_LIGHT.value
        else binding
        for binding in entry.data[CONF_DEVICE_BINDINGS]
    ]
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_DEVICE_BINDINGS: mixed_bindings},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    prefixed_variable = _make_light_adapter(
        actuator_id="grow_light:light.prefixed_lamp",
        watched=("light.prefixed_lamp",),
        is_on=True,
        level_pct=62.5,
        capability="variable",
    )
    saved_adapters = dict(coord.adapters)
    coord.adapters.clear()
    coord.adapters["grow_light:light.prefixed_lamp"] = prefixed_variable
    try:
        res_prefixed = build_growbox_overview_response(
            hass, growbox="Prefixed Lamp Tent", language="en"
        )
        assert res_prefixed["found"] is True
        assert res_prefixed["light"] is not None
        assert res_prefixed["light"]["is_dimmable"] is True
        assert res_prefixed["light"]["is_on"] is True
        assert res_prefixed["light"]["unavailable"] is False
        assert res_prefixed["light"]["level_pct"] == 62.5
        assert res_prefixed["light"]["entity_id"] == "Light.Prefixed_Lamp"
        assert_matches_typeddict(res_prefixed, GrowboxOverviewPayload, label="prefixed_variable")
        _assert_json_clean(res_prefixed)

        # Lowercase key without role prefix also resolves against mixed-case binding.
        lower_onoff = _make_light_adapter(
            actuator_id="light.prefixed_lamp",
            watched=("light.prefixed_lamp",),
            is_on=False,
            level_pct=0.0,
            capability="on_off",
        )
        coord.adapters.clear()
        coord.adapters["light.prefixed_lamp"] = lower_onoff
        res_lower = build_growbox_overview_response(
            hass, growbox="Prefixed Lamp Tent", language="en"
        )
        assert res_lower["light"] is not None
        assert res_lower["light"]["is_dimmable"] is False
        assert res_lower["light"]["is_on"] is False
        assert res_lower["light"]["unavailable"] is False
        assert res_lower["light"]["level_pct"] == 0.0
        assert_matches_typeddict(res_lower, GrowboxOverviewPayload, label="lowercase_onoff")
        _assert_json_clean(res_lower)

        # Unavailable hardware entity reports unavailable=True, is_on=False, level_pct=None.
        hass.states.async_set("light.prefixed_lamp", STATE_UNAVAILABLE)
        res_unavail = build_growbox_overview_response(
            hass, growbox="Prefixed Lamp Tent", language="en"
        )
        assert res_unavail["light"] is not None
        assert res_unavail["light"]["unavailable"] is True
        assert res_unavail["light"]["is_on"] is False
        assert res_unavail["light"]["level_pct"] is None
        assert_matches_typeddict(res_unavail, GrowboxOverviewPayload, label="light_unavailable")
        _assert_json_clean(res_unavail)

        # Missing adapter falls back to is_grow_light_dimmable and reports unavailable=True.
        hass.states.async_set(
            "light.prefixed_lamp", STATE_OFF, {"supported_color_modes": ["onoff"]}
        )
        coord.adapters.clear()
        res_no_adp = build_growbox_overview_response(
            hass, growbox="Prefixed Lamp Tent", language="en"
        )
        assert res_no_adp["light"] is not None
        assert res_no_adp["light"]["unavailable"] is True
        assert res_no_adp["light"]["is_on"] is False
        assert res_no_adp["light"]["is_dimmable"] is False
        assert res_no_adp["light"]["level_pct"] is None
        assert_matches_typeddict(res_no_adp, GrowboxOverviewPayload, label="light_no_adapter")
        _assert_json_clean(res_no_adp)
    finally:
        coord.adapters.clear()
        coord.adapters.update(saved_adapters)


async def test_cold_boot_timers_thermal_latch_and_naive_utcnow_safety(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cold boot handles naive/offset timers, P0 thermal latch suppression, and naive utcnow()."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T14:00:00+00:00")

    entry = await setup_widget_tent(
        hass,
        name="Cold Timer Tent",
        with_light=True,
        with_lung_room=False,
        with_irrigation=False,
        phase=GrowthPhase.EARLY_FLOWER.value,
    )
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    assert orig_data is not None

    try:
        # Cold boot with naive maintenance_pause_until and +02:00 inspection_light_until (daytime).
        coord.data = None
        coord.stored_state.maintenance_pause_until = datetime(2026, 6, 15, 14, 20)
        coord.stored_state.inspection_light_until = datetime(2026, 6, 15, 16, 10, tzinfo=_PLUS_2)
        coord.stored_state.counters = replace(
            coord.stored_state.counters, thermal_shutoff_latched=False
        )
        with patch(
            "custom_components.kraut_control.frontend.widgets.overview.dt_util.utcnow",
            return_value=datetime(2026, 6, 15, 14, 0),
        ):
            cold_day = build_growbox_overview_response(
                hass, growbox="Cold Timer Tent", language="en"
            )
        assert cold_day["found"] is True
        assert cold_day["server_now_utc"] == "2026-06-15T14:00:00+00:00"
        assert cold_day["status"]["state"] == ControllerStatus.STANDBY.value
        timers_by_kind = {t["kind"]: t for t in cold_day["status"]["timers"]}
        assert set(timers_by_kind) == {"maintenance_pause", "inspection_light"}
        assert timers_by_kind["maintenance_pause"]["ends_at_utc"] == "2026-06-15T14:20:00+00:00"
        assert timers_by_kind["inspection_light"]["ends_at_utc"] == "2026-06-15T14:10:00+00:00"
        assert_matches_typeddict(cold_day, GrowboxOverviewPayload, label="cold_day_timers")
        _assert_json_clean(cold_day)

        # Persisted P0 thermal shutoff latch suppresses inspection_light timer on cold boot.
        coord.stored_state.counters = replace(
            coord.stored_state.counters, thermal_shutoff_latched=True
        )
        cold_latched = build_growbox_overview_response(
            hass, growbox="Cold Timer Tent", language="en"
        )
        assert [t["kind"] for t in cold_latched["status"]["timers"]] == ["maintenance_pause"]
        assert_matches_typeddict(cold_latched, GrowboxOverviewPayload, label="cold_latched")
        _assert_json_clean(cold_latched)

        # Guarded flowering dark period also suppresses inspection_light on cold boot.
        coord.stored_state.counters = replace(
            coord.stored_state.counters, thermal_shutoff_latched=False
        )
        freezer.move_to("2026-06-15T02:00:00+00:00")
        coord.stored_state.maintenance_pause_until = datetime(2026, 6, 15, 1, 50)
        coord.stored_state.inspection_light_until = datetime(2026, 6, 15, 2, 15)
        cold_dark = build_growbox_overview_response(hass, growbox="Cold Timer Tent", language="en")
        assert cold_dark["is_dark_period"] is True
        assert cold_dark["dark_period_light_leak_guard"] is True
        assert cold_dark["status"]["timers"] == []
        assert_matches_typeddict(cold_dark, GrowboxOverviewPayload, label="cold_dark")
        _assert_json_clean(cold_dark)

        # Live tick with non-shutoff safety event (high_temperature_dimming) keeps inspection timer.
        freezer.move_to("2026-06-15T14:00:00+00:00")
        coord.stored_state.maintenance_pause_until = None
        coord.stored_state.inspection_light_until = datetime(2026, 6, 15, 14, 15, tzinfo=UTC)
        coord.data = replace(
            orig_data,
            result=replace(
                orig_data.result,
                status=ControllerStatus.COOLING_ACTIVE,
                safety_events=(
                    SafetyEvent(
                        code="high_temperature_dimming",
                        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                        message_key="thermal_light_dimming",
                    ),
                ),
            ),
        )
        live_dim = build_growbox_overview_response(hass, growbox="Cold Timer Tent", language="en")
        assert [t["kind"] for t in live_dim["status"]["timers"]] == ["inspection_light"]
        assert_matches_typeddict(live_dim, GrowboxOverviewPayload, label="live_dim_keeps_insp")
        _assert_json_clean(live_dim)

        # Live tick with critical_over_temperature event suppresses inspection_light timer.
        coord.data = replace(
            orig_data,
            result=replace(
                orig_data.result,
                status=ControllerStatus.COOLING_ACTIVE,
                safety_events=(
                    SafetyEvent(
                        code="critical_over_temperature",
                        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                        message_key="emergency_thermal_cutoff",
                    ),
                ),
            ),
        )
        live_shutoff = build_growbox_overview_response(
            hass, growbox="Cold Timer Tent", language="en"
        )
        assert all(t["kind"] != "inspection_light" for t in live_shutoff["status"]["timers"])
        assert_matches_typeddict(live_shutoff, GrowboxOverviewPayload, label="live_shutoff")
        _assert_json_clean(live_shutoff)

        # Advisor mode suppresses inspection_light timer even during daytime with clean tick.
        coord.data = orig_data
        coord.stored_state.operating_mode = OperatingMode.ADVISOR
        advisor_res = build_growbox_overview_response(
            hass, growbox="Cold Timer Tent", language="en"
        )
        assert advisor_res["operating_mode"] == OperatingMode.ADVISOR.value
        assert advisor_res["status"]["timers"] == []
        assert_matches_typeddict(advisor_res, GrowboxOverviewPayload, label="advisor_suppresses")
        _assert_json_clean(advisor_res)
    finally:
        coord.data = orig_data
        coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
        coord.stored_state.maintenance_pause_until = None
        coord.stored_state.inspection_light_until = None
        coord.stored_state.counters = replace(
            coord.stored_state.counters, thermal_shutoff_latched=False
        )


async def test_phase_or_mode_change_ahead_of_tick_rebuilds_targets_immediately(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Switching phase or manual mode ahead of a tick immediately updates targets and dark guard."""
    await hass.config.async_set_time_zone("UTC")
    # 02:00 UTC is dark for 10:00..22:00 flower (12h) AND dark for 10:00..04:00? No: 18h from 10:00
    # runs 10:00..04:00, so 06:00 UTC is dark in both Early Veg (18h) and Early Flower (12h)!
    freezer.move_to("2026-06-15T06:00:00+00:00")

    entry = await setup_widget_tent(
        hass,
        name="Stale Tick Tent",
        with_light=True,
        with_lung_room=False,
        with_irrigation=False,
        phase=GrowthPhase.EARLY_VEG.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    assert coord.data.snapshot.targets.phase is GrowthPhase.EARLY_VEG
    assert coord.data.snapshot.targets.dark_period_light_leak_guard is False

    # Move stored phase to EARLY_FLOWER without refreshing coord.data: dark guard MUST activate.
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    flower_res = build_growbox_overview_response(hass, growbox="Stale Tick Tent", language="en")
    assert flower_res["phase"] == GrowthPhase.EARLY_FLOWER.value
    assert flower_res["is_dark_period"] is True
    assert flower_res["dark_period_light_leak_guard"] is True
    assert_matches_typeddict(flower_res, GrowboxOverviewPayload, label="stale_phase_rebuilt")
    _assert_json_clean(flower_res)

    # Restore phase and move operating_mode to MANUAL without refreshing coord.data.
    coord.stored_state.active_phase = GrowthPhase.EARLY_VEG
    coord.stored_state.operating_mode = OperatingMode.MANUAL
    manual_res = build_growbox_overview_response(hass, growbox="Stale Tick Tent", language="en")
    assert manual_res["operating_mode"] == OperatingMode.MANUAL.value
    assert_matches_typeddict(manual_res, GrowboxOverviewPayload, label="stale_mode_rebuilt")
    _assert_json_clean(manual_res)


async def test_non_finite_metrics_targets_limits_hints_and_status_fallbacks(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Corrupt NaN/Inf/-0.0 metrics, targets, limits, blank reasons, and drying stay JSON-safe."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T14:00:00+00:00")

    entry = await setup_widget_tent(
        hass,
        name="Corrupt Metrics Tent",
        with_light=False,
        with_lung_room=False,
        with_irrigation=False,
        phase=GrowthPhase.EARLY_FLOWER.value,
    )
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    assert orig_data is not None
    assert orig_data.result.growbox_metrics is not None

    try:
        # 1) Non-finite temp, RH, VPD, hard_max, -0.0 bands, and blank reason / advisor_rec.
        corrupt_targets = replace(
            orig_data.snapshot.targets,
            day_temp_c=RangeBand(-0.0, 26.0),
            effective_max_rh_pct=float("nan"),
        )
        corrupt_data = replace(
            orig_data,
            snapshot=replace(
                orig_data.snapshot,
                targets=corrupt_targets,
                growbox=replace(
                    orig_data.snapshot.growbox,
                    temperature_c=float("nan"),
                    relative_humidity_pct=float("inf"),
                ),
            ),
            result=replace(
                orig_data.result,
                reason_key="   ",
                advisor_recommendation="   ",
                climate_conflict="cooling_vs_humidifying",
                growbox_metrics=replace(
                    orig_data.result.growbox_metrics, leaf_vpd_kpa=float("nan")
                ),
                limited_actuators=(
                    LimitedActuatorSummary(
                        role=ActuatorRole.EXHAUST_FAN,
                        actuator_id="fan.corrupt",
                        kind="user_max",
                        unconstrained_pct=float("nan"),
                        applied_pct=50.0,
                        relevant=True,
                    ),
                ),
                action_hints=(
                    ActionHint(
                        code="open_window_cool",
                        severity="warning",
                        since_utc=datetime(2026, 6, 15, 13, 30),
                    ),
                    ActionHint(code="open_window_dry", severity="info", since_utc=None),
                ),
            ),
        )
        coord.data = corrupt_data
        res_corrupt = build_growbox_overview_response(
            hass, growbox="Corrupt Metrics Tent", language="en"
        )
        assert res_corrupt["metrics"]["temp"]["value"] is None
        assert res_corrupt["metrics"]["temp"]["target_band"] == (0.0, 26.0)
        assert res_corrupt["metrics"]["temp"]["status"] == "unavailable"
        assert res_corrupt["metrics"]["rh"]["value"] is None
        assert res_corrupt["metrics"]["rh"]["hard_max"] is None
        assert res_corrupt["metrics"]["rh"]["status"] == "unavailable"
        assert res_corrupt["metrics"]["vpd"]["value"] is None
        assert res_corrupt["metrics"]["vpd"]["status"] == "unavailable"
        assert res_corrupt["status"]["reason"] == ""
        assert res_corrupt["status"]["advisor_recommendation"] is None
        assert res_corrupt["status"]["climate_conflict"] == "cooling_vs_humidifying"
        assert "limited_actuators" not in res_corrupt["status"]
        assert len(res_corrupt["status"]["action_hints"]) == 2
        assert_matches_typeddict(res_corrupt, GrowboxOverviewPayload, label="corrupt_metrics")
        _assert_json_clean(res_corrupt)

        # 2) -0.0 readings, disabled control_temperature / control_rh, growbox_metrics=None,
        #    and valid limited_actuators + advisor_recommendation + manual holds.
        neg_zero_targets = replace(
            orig_data.snapshot.targets,
            control_temperature=False,
            control_rh=False,
            target_leaf_vpd_kpa=None,
            effective_max_rh_pct=60.0,
        )
        coord.data = replace(
            orig_data,
            snapshot=replace(
                orig_data.snapshot,
                targets=neg_zero_targets,
                growbox=replace(
                    orig_data.snapshot.growbox,
                    temperature_c=-0.0,
                    relative_humidity_pct=-0.0,
                ),
                actuators=(
                    ActuatorStateSnapshot(
                        actuator_id="exhaust_fan:number.wt_exhaust",
                        role=ActuatorRole.EXHAUST_FAN,
                        is_on=True,
                        excluded=True,
                        manual_hold_until=datetime(2026, 6, 15, 14, 30, tzinfo=UTC),
                    ),
                ),
            ),
            result=replace(
                orig_data.result,
                advisor_recommendation="  Increase exhaust  ",
                growbox_metrics=None,
                limited_actuators=(
                    LimitedActuatorSummary(
                        role=ActuatorRole.EXHAUST_FAN,
                        actuator_id="exhaust_fan:number.wt_exhaust",
                        kind="user_max",
                        unconstrained_pct=85.0,
                        applied_pct=55.0,
                        relevant=True,
                    ),
                ),
            ),
        )
        res_zero = build_growbox_overview_response(
            hass, growbox="Corrupt Metrics Tent", language="de"
        )
        assert res_zero["metrics"]["temp"]["value"] == 0.0
        assert res_zero["metrics"]["temp"]["status"] == "neutral"
        assert res_zero["metrics"]["rh"]["value"] == 0.0
        assert res_zero["metrics"]["rh"]["status"] == "neutral"
        assert res_zero["metrics"]["vpd"]["value"] is None
        assert res_zero["metrics"]["vpd"]["status"] == "unavailable"
        assert res_zero["status"]["advisor_recommendation"] == "Increase exhaust"
        assert "limited_actuators" in res_zero["status"]
        assert res_zero["status"]["excluded_actuators_count"] == 1
        assert [t["kind"] for t in res_zero["status"]["timers"]] == ["manual_hold"]
        assert_matches_typeddict(res_zero, GrowboxOverviewPayload, label="neg_zero_disabled_axes")
        _assert_json_clean(res_zero)

        # 3) Drying phase with NaN drying_equilibrium_hours stays finite and matches schema.
        coord.stored_state.active_phase = GrowthPhase.DRYING
        coord.data = replace(
            orig_data,
            snapshot=replace(
                orig_data.snapshot,
                targets=replace(orig_data.snapshot.targets, phase=GrowthPhase.DRYING),
            ),
            result=replace(
                orig_data.result,
                drying_equilibrium_reached=False,
                counters=replace(
                    orig_data.result.counters,
                    drying_equilibrium_hours=float("nan"),
                ),
            ),
        )
        res_dry_nan = build_growbox_overview_response(
            hass, growbox="Corrupt Metrics Tent", language="en"
        )
        assert res_dry_nan["drying"] is not None
        assert res_dry_nan["drying"]["equilibrium_hours"] == 0.0
        assert res_dry_nan["drying"]["equilibrium_ready"] is False
        assert_matches_typeddict(res_dry_nan, GrowboxOverviewPayload, label="drying_nan_hours")
        _assert_json_clean(res_dry_nan)

        # 4) Direct _build_status_payload check with empty status_labels & naive now_utc.
        ctx, _, _ = resolve_widget_context(hass, growbox="Corrupt Metrics Tent", language="en")
        assert ctx is not None
        cold_fallback = _build_status_payload(
            ctx,
            status_labels={},
            now_utc=datetime(2026, 6, 15, 14, 0),
            targets=orig_data.snapshot.targets,
            photo_is_lights_on=True,
            data=None,
        )
        assert cold_fallback["label"] == ControllerStatus.STANDBY.value
        live_fallback = _build_status_payload(
            ctx,
            status_labels={},
            now_utc=datetime(2026, 6, 15, 14, 0),
            targets=orig_data.snapshot.targets,
            photo_is_lights_on=True,
            data=orig_data,
        )
        assert live_fallback["label"] == orig_data.result.status.value
    finally:
        coord.data = orig_data
        coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER


async def test_curing_summary_entity_precedence_offline_jars_and_non_finite_rh(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Curing summary handles empty/offline jars, burp entity precedence, and NaN/-0.0 humidity."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T14:00:00+00:00")

    hass.states.async_set("sensor.cs_temp", "20.0")
    hass.states.async_set("sensor.cs_rh", "58.0")
    hass.states.async_set("sensor.cs_jar_1", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.cs_jar_2", "66.4")
    hass.states.async_set("sensor.cs_jar_3", "65.2")

    entry = make_growbox_entry(
        name="Curing Summary Tent",
        temp_sensors=("sensor.cs_temp",),
        humidity_sensors=("sensor.cs_rh",),
        initial_phase=GrowthPhase.CURING.value,
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.cs_cam"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # No curing jars yet -> curing is None.
    res_no_jars = build_growbox_overview_response(
        hass, growbox="Curing Summary Tent", language="en"
    )
    assert res_no_jars["curing"] is None
    assert_matches_typeddict(res_no_jars, GrowboxOverviewPayload, label="no_curing_jars")
    _assert_json_clean(res_no_jars)

    # Add 3 jars: Jar 1 unavailable (no burp), Jar 2 burp-needed, Jar 3 burp-needed.
    for jar_name, sensor_eid in (
        ("Jar One", "sensor.cs_jar_1"),
        ("Jar Two", "sensor.cs_jar_2"),
        ("Jar Three", "sensor.cs_jar_3"),
    ):
        flow = await hass.config_entries.subentries.async_init(
            (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.config_entries.subentries.async_configure(
            str(flow["flow_id"]),
            {
                CONF_CONTAINER_NAME: jar_name,
                CONF_CONTAINER_HUMIDITY_SENSOR: sensor_eid,
                CONF_BURP_ALERT_RH_PCT: 64.0,
            },
        )
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    subs = coord.curing_container_subentries
    assert len(subs) == 3

    # Disable Jar 2's KrautControl humidity entity so it falls back to source sensor_eid.
    ent_reg = er.async_get(hass)
    jar2_uid = entity_unique_id(
        entry.entry_id, "curing_jar_humidity", subentry_id=subs[1].subentry_id
    )
    jar2_eid = ent_reg.async_get_entity_id("sensor", DOMAIN, jar2_uid)
    assert jar2_eid is not None
    ent_reg.async_update_entity(jar2_eid, disabled_by=er.RegistryEntryDisabler.USER)

    res_burp = build_growbox_overview_response(hass, growbox="Curing Summary Tent", language="en")
    assert res_burp["curing"] is not None
    assert res_burp["curing"]["container_count"] == 3
    assert res_burp["curing"]["burp_needed_count"] == 2
    assert res_burp["curing"]["min_rh_pct"] == 65.2
    assert res_burp["curing"]["max_rh_pct"] == 66.4
    # First burp-needed jar (Jar 2) takes precedence over first non-burp jar (Jar 1).
    assert res_burp["curing"]["entity_id"] == "sensor.cs_jar_2"
    assert_matches_typeddict(res_burp, GrowboxOverviewPayload, label="curing_burp_precedence")
    _assert_json_clean(res_burp)

    # All jars offline + synthetic burp jar with no entity_id + NaN/-0.0 snapshot humidity.
    ctx, _, _ = resolve_widget_context(hass, growbox="Curing Summary Tent", language="en")
    assert ctx is not None
    no_sensor_sub = MagicMock()
    no_sensor_sub.subentry_id = "sub-missing"
    no_sensor_sub.data = {CONF_CONTAINER_HUMIDITY_SENSOR: "   "}

    with patch(
        "custom_components.kraut_control.frontend.widgets.overview.collect_curing_container_states",
        return_value=[
            (
                no_sensor_sub,
                CuringContainerSnapshot(
                    container_id="sub-missing",
                    name="No Sensor",
                    humidity_pct=float("nan"),
                    temperature_c=None,
                ),
                True,
            ),
            (
                no_sensor_sub,
                CuringContainerSnapshot(
                    container_id="sub-missing-2",
                    name="No Sensor 2",
                    humidity_pct=None,
                    temperature_c=None,
                ),
                False,
            ),
        ],
    ):
        offline_summary = _build_curing_summary(ctx, data=None, now_utc=dt_util.utcnow())

    assert offline_summary == {
        "container_count": 2,
        "burp_needed_count": 1,
        "min_rh_pct": None,
        "max_rh_pct": None,
        "entity_id": None,
    }
    _assert_json_clean(offline_summary)


async def test_not_found_and_entity_id_lookup_contract_parity(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Not-found and entity_id-resolved responses match ``GrowboxOverviewPayload`` strictly."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T14:00:00+00:00")

    not_found = build_growbox_overview_response(hass, growbox="Missing Tent", language="en")
    assert not_found["found"] is False
    assert "Missing Tent" in not_found["empty_message"]
    assert_matches_typeddict(not_found, GrowboxOverviewPayload, label="not_found")
    _assert_json_clean(not_found)

    entry = await setup_widget_tent(
        hass,
        name="Lookup Tent",
        with_light=True,
        with_lung_room=True,
        with_irrigation=True,
        phase=GrowthPhase.EARLY_FLOWER.value,
    )
    ent_reg = er.async_get(hass)
    status_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "status")
    )
    assert status_eid is not None

    by_eid = build_growbox_overview_response(hass, entity_id=status_eid, language="de")
    assert by_eid["found"] is True
    assert by_eid["entry_id"] == entry.entry_id
    assert by_eid["entities"]["status"] == status_eid
    assert_matches_typeddict(by_eid, GrowboxOverviewPayload, label="lookup_by_entity_id")
    _assert_json_clean(by_eid)

    # Unavailable canopy entities hide stale KPI readings and suppress stability badge.
    temp_eid = by_eid["entities"]["temp"]
    rh_eid = by_eid["entities"]["rh"]
    vpd_eid = by_eid["entities"]["vpd"]
    assert temp_eid is not None and rh_eid is not None and vpd_eid is not None
    hass.states.async_set(temp_eid, STATE_UNAVAILABLE)
    hass.states.async_set(rh_eid, STATE_UNAVAILABLE)
    hass.states.async_set(vpd_eid, STATE_UNAVAILABLE)
    unavail = build_growbox_overview_response(hass, growbox="Lookup Tent", language="en")
    assert unavail["metrics"]["temp"]["value"] is None
    assert unavail["metrics"]["temp"]["status"] == "unavailable"
    assert unavail["metrics"]["rh"]["value"] is None
    assert unavail["metrics"]["rh"]["status"] == "unavailable"
    assert unavail["metrics"]["vpd"]["value"] is None
    assert unavail["metrics"]["vpd"]["status"] == "unavailable"
    assert unavail["stability_current_pct"] is None
    assert unavail["stability_level"] is None
    assert_matches_typeddict(unavail, GrowboxOverviewPayload, label="unavailable_canopy_kpis")
    _assert_json_clean(unavail)

    # Standard overview omits run_type; active mother-plant run emits run_type="mother".
    assert "run_type" not in by_eid
    coord = entry.runtime_data.coordinator
    await coord.async_start_new_run(run_type="mother")
    mother_res = build_growbox_overview_response(hass, growbox="Lookup Tent", language="en")
    assert mother_res.get("run_type") == "mother"
    assert_matches_typeddict(mother_res, GrowboxOverviewPayload, label="mother_overview_badge")
    _assert_json_clean(mother_res)
