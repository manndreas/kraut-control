"""Focused unit and integration tests for ``frontend.widgets.curing``."""

from __future__ import annotations

import json
import math
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from types import MappingProxyType
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.coercion import strict_finite_float as _finite_float
from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_RECIPE_NAME,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_RH_PCT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine import (
    CuringContainerSnapshot,
    GeneticsType,
    GrowthPhase,
    ManualTargetMode,
    OperatingMode,
)
from custom_components.kraut_control.frontend import build_curing_overview_response
from custom_components.kraut_control.frontend.schemas import CuringOverviewPayload
from custom_components.kraut_control.frontend.widgets.common import (
    _format_utc_iso,
    resolve_widget_context,
)
from custom_components.kraut_control.frontend.widgets.curing import (
    _classify_climate_check,
    _classify_jar_rh_status,
    _normalize_band,
    _serialize_container,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _is_positive_zero(value: float) -> bool:
    """Return True when ``value`` is ``0.0`` and not IEEE-754 ``-0.0``."""
    return value == 0.0 and math.copysign(1.0, value) == 1.0


def _assert_strict_json_contract(payload: CuringOverviewPayload, *, label: str) -> None:
    """Assert schema conformance and strict JSON serializability (rejecting NaN/Inf)."""
    assert_matches_typeddict(payload, CuringOverviewPayload, label=label)
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded.startswith("{")


async def _setup_tent(
    hass: HomeAssistant,
    *,
    name: str = "Curing Unit Tent",
    initial_phase: GrowthPhase = GrowthPhase.DRYING,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    genetics_type: str = GeneticsType.PHOTOPERIOD.value,
    temp_state: str = "19.0",
    rh_state: str = "58.5",
    jar1_rh: str = "65.2",
    jar1_temp: str = "19.3",
    jar2_rh: str = "60.0",
    jar_subentries: list[dict[str, object]] | None = None,
    options: dict[str, object] | None = None,
) -> MockConfigEntry:
    """Create and set up a KrautControl growbox entry for curing-widget tests."""
    hass.states.async_set("sensor.cw_temp", temp_state)
    hass.states.async_set("sensor.cw_rh", rh_state)
    hass.states.async_set("sensor.cw_jar1_rh", jar1_rh)
    hass.states.async_set("sensor.cw_jar1_temp", jar1_temp)
    hass.states.async_set("sensor.cw_jar2_rh", jar2_rh)

    subentries = (
        jar_subentries
        if jar_subentries is not None
        else [
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar Alpha",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Jar Alpha",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cw_jar1_rh",
                    CONF_CONTAINER_TEMP_SENSOR: "sensor.cw_jar1_temp",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar Beta",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Jar Beta",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cw_jar2_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
        ]
    )

    entry = make_growbox_entry(
        name=name,
        temp_sensors=("sensor.cw_temp",),
        humidity_sensors=("sensor.cw_rh",),
        genetics_type=genetics_type,
        initial_phase=initial_phase.value,
        operating_mode=operating_mode.value,
        subentries_data=subentries,
        options=options,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_finite_float_and_band_normalization_edge_cases() -> None:
    """Verify finite-number coercion, -0.0 normalization, inverted bounds, and fallbacks."""
    assert _finite_float(19.5) == 19.5
    assert _finite_float(18) == 18.0
    neg_zero = _finite_float(-0.0)
    assert neg_zero is not None and _is_positive_zero(neg_zero)
    for bad in (None, True, False, "19.0", float("nan"), float("inf"), float("-inf")):
        assert _finite_float(bad) is None

    assert _normalize_band(18.0, 20.0, fallback=(15.0, 25.0)) == (18.0, 20.0)
    assert _normalize_band(20.0, 18.0, fallback=(15.0, 25.0)) == (18.0, 20.0)
    assert _normalize_band(float("nan"), 20.0, fallback=(18.0, 20.0)) == (18.0, 20.0)
    assert _normalize_band(18.0, float("inf"), fallback=(18.0, 20.0)) == (18.0, 20.0)
    neg_band = _normalize_band(-0.04, -0.01, fallback=(18.0, 20.0))
    assert _is_positive_zero(neg_band[0]) and _is_positive_zero(neg_band[1])


def test_format_utc_iso_handles_none_naive_and_offset_datetimes() -> None:
    """Ensure optional timestamps always serialize as explicit UTC ISO-8601 strings."""
    assert _format_utc_iso(None) is None
    naive = datetime(2026, 6, 15, 10, 30, 0)
    assert _format_utc_iso(naive) == "2026-06-15T10:30:00+00:00"
    plus_two = datetime(2026, 6, 15, 12, 30, 0, tzinfo=timezone(timedelta(hours=2)))
    assert _format_utc_iso(plus_two) == "2026-06-15T10:30:00+00:00"
    utc_dt = datetime(2026, 6, 15, 10, 30, 0, tzinfo=UTC)
    assert _format_utc_iso(utc_dt) == "2026-06-15T10:30:00+00:00"


@pytest.mark.parametrize(
    ("value", "low", "high", "expected_val", "expected_band", "expected_status"),
    [
        (None, 18.0, 20.0, None, (18.0, 20.0), "unavailable"),
        (float("nan"), 18.0, 20.0, None, (18.0, 20.0), "unavailable"),
        (float("inf"), 18.0, 20.0, None, (18.0, 20.0), "unavailable"),
        (float("-inf"), 18.0, 20.0, None, (18.0, 20.0), "unavailable"),
        (17.94, 18.0, 20.0, 17.9, (18.0, 20.0), "low"),
        (17.96, 18.0, 20.0, 18.0, (18.0, 20.0), "ok"),
        (20.04, 18.0, 20.0, 20.0, (18.0, 20.0), "ok"),
        (20.06, 18.0, 20.0, 20.1, (18.0, 20.0), "high"),
        (19.0, 20.0, 18.0, 19.0, (18.0, 20.0), "ok"),
        (19.0, float("nan"), 20.0, 19.0, (0.0, 0.0), "unavailable"),
        (19.0, 18.0, float("inf"), 19.0, (0.0, 0.0), "unavailable"),
        (float("nan"), float("nan"), 20.0, None, (0.0, 0.0), "unavailable"),
    ],
)
def test_classify_climate_check_sanitization_and_bounds(
    value: float | None,
    low: float,
    high: float,
    expected_val: float | None,
    expected_band: tuple[float, float],
    expected_status: str,
) -> None:
    """Verify climate-check chip handles NaN/Inf, inverted bounds, and rounded edges."""
    chip = _classify_climate_check(
        value=value,
        low=low,
        high=high,
        unit="°C",
        entity_id="  sensor.canopy_temp  ",
    )
    assert chip["value"] == expected_val
    assert chip["band"] == expected_band
    assert chip["status"] == expected_status
    assert chip["entity_id"] == "sensor.canopy_temp"


def test_classify_climate_check_negative_zero_and_blank_entity_id() -> None:
    """Verify -0.0 normalizes to +0.0 and whitespace-only entity IDs collapse to None."""
    chip = _classify_climate_check(
        value=-0.04,
        low=-0.04,
        high=-0.01,
        unit="°C",
        entity_id="   ",
    )
    assert chip["value"] is not None and _is_positive_zero(chip["value"])
    assert _is_positive_zero(chip["band"][0]) and _is_positive_zero(chip["band"][1])
    assert chip["status"] == "ok"
    assert chip["entity_id"] is None


@pytest.mark.parametrize(
    ("humidity_pct", "target_low", "target_high", "burp_needed", "expected"),
    [
        (None, 58.0, 62.0, False, "unavailable"),
        (None, 58.0, 62.0, True, "unavailable"),
        (float("nan"), 58.0, 62.0, False, "unavailable"),
        (float("nan"), 58.0, 62.0, True, "unavailable"),
        (float("inf"), 58.0, 62.0, True, "unavailable"),
        (float("-inf"), 58.0, 62.0, False, "unavailable"),
        (65.0, 58.0, 62.0, True, "burp_needed"),
        (63.0, 58.0, 62.0, False, "elevated"),
        (57.96, 58.0, 62.0, False, "in_band"),
        (62.04, 58.0, 62.0, False, "in_band"),
        (56.5, 58.0, 62.0, False, "dry"),
        (54.96, 58.0, 62.0, False, "dry"),
        (54.94, 58.0, 62.0, False, "too_dry"),
        (-0.0, 58.0, 62.0, False, "too_dry"),
        (60.0, float("nan"), 62.0, False, "in_band"),
        (60.0, 62.0, 58.0, False, "in_band"),
    ],
)
def test_classify_jar_rh_status_sanitization_and_bands(
    humidity_pct: float | None,
    target_low: float,
    target_high: float,
    burp_needed: bool,
    expected: str,
) -> None:
    """Verify curing jar RH classification rejects non-finite values even when burp_needed=True."""
    assert (
        _classify_jar_rh_status(
            humidity_pct=humidity_pct,
            target_low=target_low,
            target_high=target_high,
            burp_needed=burp_needed,
        )
        == expected
    )


async def test_curing_overview_not_found_and_entity_id_lookup(hass: HomeAssistant) -> None:
    """Verify not-found payload contract and entity_id-based growbox resolution."""
    missing = build_curing_overview_response(hass, growbox="Missing Box", language="de")
    assert missing["found"] is False
    assert missing["language"] == "de"
    assert missing["containers"] == []
    assert missing["empty_message"]
    _assert_strict_json_contract(missing, label="curing_not_found")

    entry = await _setup_tent(hass, name="Lookup Tent", initial_phase=GrowthPhase.CURING)
    ctx, _, _ = resolve_widget_context(hass, growbox="Lookup Tent", language="en")
    assert ctx is not None
    status_eid = ctx.entity_id("status")
    assert status_eid is not None

    by_entity = build_curing_overview_response(hass, entity_id=status_eid, language="de")
    assert by_entity["found"] is True
    assert by_entity["entry_id"] == entry.entry_id
    assert by_entity["phase"] == GrowthPhase.CURING.value
    assert by_entity["drying"] is None
    _assert_strict_json_contract(by_entity, label="curing_by_entity")


async def test_whitespace_genetics_metadata_does_not_shadow_entry_genetics(
    hass: HomeAssistant,
) -> None:
    """Verify whitespace-only run metadata genetics falls back to entry CONF_GENETICS_TYPE."""
    entry = await _setup_tent(
        hass,
        name="Genetics Fallback Tent",
        initial_phase=GrowthPhase.DRYING,
        genetics_type=GeneticsType.AUTOFLOWER.value,
    )
    coord = entry.runtime_data.coordinator
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata,
        genetics_type="   ",
    )

    seen_genetics: list[GeneticsType] = []

    def _spy_default_plan(genetics: GeneticsType) -> dict[GrowthPhase, int]:
        seen_genetics.append(genetics)
        return {GrowthPhase.DRYING: 12 if genetics is GeneticsType.AUTOFLOWER else 14}

    def _spy_resolve_plan(
        genetics: GeneticsType,
        _custom: dict[str, int] | None = None,
    ) -> dict[GrowthPhase, int]:
        return {GrowthPhase.DRYING: 12 if genetics is GeneticsType.AUTOFLOWER else 14}

    with (
        patch(
            "custom_components.kraut_control.frontend.widgets.curing.default_phase_plan_days",
            side_effect=_spy_default_plan,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.curing.resolve_phase_plan_days",
            side_effect=_spy_resolve_plan,
        ),
    ):
        res = build_curing_overview_response(hass, growbox="Genetics Fallback Tent", language="en")

    assert seen_genetics == [GeneticsType.AUTOFLOWER]
    assert res["drying"] is not None
    assert res["drying"]["planned_drying_days"] == 12
    assert res["drying"]["planned_drying_is_custom"] is False
    _assert_strict_json_contract(res, label="curing_whitespace_genetics")


async def test_drying_non_finite_metrics_negative_zero_and_corrupted_bands(
    hass: HomeAssistant,
) -> None:
    """Verify NaN/Inf/-0.0 metrics, non-finite equilibrium hours, and invalid bands sanitize."""
    entry = await _setup_tent(hass, name="NonFinite Drying Tent", initial_phase=GrowthPhase.DRYING)
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    assert orig_data is not None
    assert orig_data.result.growbox_metrics is not None

    # 1) Non-finite canopy metrics and non-finite equilibrium hours sanitize to None / 0.0
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            drying_equilibrium_reached=False,
            active_moisture_intervention=False,
            counters=replace(orig_data.result.counters, drying_equilibrium_hours=float("nan")),
            growbox_metrics=replace(
                orig_data.result.growbox_metrics,
                air_temp_c=float("nan"),
                relative_humidity_pct=float("inf"),
            ),
        ),
    )
    res_nan = build_curing_overview_response(hass, growbox="NonFinite Drying Tent", language="en")
    assert res_nan["drying"] is not None
    assert res_nan["drying"]["equilibrium_hours"] == 0.0
    assert res_nan["drying"]["equilibrium_pct"] == 0.0
    assert res_nan["drying"]["equilibrium_state"] == "unavailable"
    assert res_nan["drying"]["canopy_rh_pct"] is None
    assert res_nan["drying"]["temp_check"]["value"] is None
    assert res_nan["drying"]["temp_check"]["status"] == "unavailable"
    assert res_nan["drying"]["temp_check"]["band"] == (18.0, 20.0)
    assert res_nan["drying"]["rh_check"]["value"] is None
    assert res_nan["drying"]["rh_check"]["status"] == "unavailable"
    assert res_nan["drying"]["rh_check"]["band"] == (55.0, 60.0)
    _assert_strict_json_contract(res_nan, label="curing_drying_non_finite")

    # 2) -0.04 canopy readings normalize to +0.0 (never IEEE -0.0)
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(
                orig_data.result.growbox_metrics,
                air_temp_c=-0.04,
                relative_humidity_pct=-0.04,
            ),
        ),
    )
    res_zero = build_curing_overview_response(hass, growbox="NonFinite Drying Tent", language="en")
    assert res_zero["drying"] is not None
    assert res_zero["drying"]["canopy_rh_pct"] is not None
    assert _is_positive_zero(res_zero["drying"]["canopy_rh_pct"])
    assert res_zero["drying"]["temp_check"]["value"] is not None
    assert _is_positive_zero(res_zero["drying"]["temp_check"]["value"])
    assert res_zero["drying"]["rh_check"]["value"] is not None
    assert _is_positive_zero(res_zero["drying"]["rh_check"]["value"])
    _assert_strict_json_contract(res_zero, label="curing_drying_neg_zero")

    # 3) Missing growbox_metrics with ready=False -> unavailable
    coord.data = replace(
        orig_data,
        result=replace(orig_data.result, growbox_metrics=None),
    )
    res_no_metrics = build_curing_overview_response(
        hass, growbox="NonFinite Drying Tent", language="en"
    )
    assert res_no_metrics["drying"] is not None
    assert res_no_metrics["drying"]["equilibrium_state"] == "unavailable"
    assert res_no_metrics["drying"]["canopy_rh_pct"] is None
    _assert_strict_json_contract(res_no_metrics, label="curing_drying_no_metrics")


async def test_drying_manual_mode_disabled_axes_and_custom_phase_plan(
    hass: HomeAssistant,
) -> None:
    """Verify disabled manual axes fall back to 60/60 benchmarks and custom drying plan."""
    entry = await _setup_tent(
        hass,
        name="Manual Drying Tent",
        initial_phase=GrowthPhase.DRYING,
        operating_mode=OperatingMode.MANUAL,
        options={
            OPT_MANUAL_TARGET_MODE: ManualTargetMode.VPD_ONLY.value,
        },
    )
    coord = entry.runtime_data.coordinator
    await coord.async_set_phase_plan(phase_days={"drying": 10})

    res = build_curing_overview_response(hass, growbox="Manual Drying Tent", language="en")
    assert res["drying"] is not None
    assert res["drying"]["temp_check"]["band"] == (18.0, 20.0)
    assert res["drying"]["rh_check"]["band"] == (55.0, 60.0)
    assert res["drying"]["planned_drying_days"] == 10
    assert res["drying"]["planned_drying_is_custom"] is True
    _assert_strict_json_contract(res, label="curing_manual_drying_vpd_only")


async def test_stale_tick_phase_and_mode_rebuild_targets_without_leaking_bands(
    hass: HomeAssistant,
) -> None:
    """Verify mid-transition phase/mode changes rebuild targets instead of reusing stale ticks."""
    entry = await _setup_tent(
        hass,
        name="Transition Tent",
        initial_phase=GrowthPhase.DRYING,
        operating_mode=OperatingMode.AUTOPILOT,
        options={
            OPT_MANUAL_TARGET_MODE: ManualTargetMode.TEMP_RH.value,
            OPT_MANUAL_TARGET_RH_PCT: 48.0,
        },
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    assert coord.data.snapshot.targets.phase is GrowthPhase.DRYING
    assert coord.data.snapshot.targets.is_manual_targets is False

    # Stored phase moved to CURING before next tick ran -> jars must use 58-62%, not DRYING 55-60%.
    coord.stored_state.active_phase = GrowthPhase.CURING
    curing_res = build_curing_overview_response(hass, growbox="Transition Tent", language="en")
    assert curing_res["drying"] is None
    assert curing_res["containers"][0]["target_rh_band"] == (58.0, 62.0)
    _assert_strict_json_contract(curing_res, label="curing_stale_tick_phase")

    # Stored operating mode moved to MANUAL before next tick ran -> rebuild manual targets.
    coord.stored_state.active_phase = GrowthPhase.DRYING
    coord.stored_state.operating_mode = OperatingMode.MANUAL
    assert coord.data.snapshot.targets.is_manual_targets is False
    manual_res = build_curing_overview_response(hass, growbox="Transition Tent", language="en")
    assert manual_res["drying"] is not None
    assert manual_res["drying"]["rh_check"]["band"] == (46.0, 50.0)
    assert manual_res["containers"][0]["target_rh_band"] == (58.0, 62.0)
    _assert_strict_json_contract(manual_res, label="curing_stale_tick_mode")


async def test_curing_custom_recipe_band_vs_manual_override_isolation(
    hass: HomeAssistant,
) -> None:
    """Verify CURING uses custom curing recipe RH in Autopilot but ignores Manual tent RH."""
    entry = await _setup_tent(
        hass,
        name="Recipe Curing Tent",
        initial_phase=GrowthPhase.CURING,
        operating_mode=OperatingMode.AUTOPILOT,
        options={
            OPT_MANUAL_TARGET_MODE: ManualTargetMode.TEMP_RH.value,
            OPT_MANUAL_TARGET_RH_PCT: 45.0,
        },
        jar_subentries=[
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar One",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Jar One",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cw_jar2_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Slow Cure",
                "unique_id": "slow_cure",
                "data": {
                    CONF_RECIPE_NAME: "Slow Cure",
                    CONF_BASE_PHASE: GrowthPhase.CURING.value,
                    CONF_TARGET_RH_LOW_PCT: 57.0,
                    CONF_TARGET_RH_HIGH_PCT: 61.0,
                },
            },
        ],
    )
    coord = entry.runtime_data.coordinator
    recipe_sid = next(iter(coord.custom_recipe_subentries))
    coord.stored_state.custom_recipe_subentry_id = recipe_sid
    await coord.async_request_refresh()
    await hass.async_block_till_done()

    autopilot_res = build_curing_overview_response(
        hass, growbox="Recipe Curing Tent", language="en"
    )
    assert autopilot_res["containers"][0]["target_rh_band"] == (57.0, 61.0)
    _assert_strict_json_contract(autopilot_res, label="curing_custom_recipe")

    # Switching to MANUAL with tent RH=45% keeps sealed jar target band at built-in 58-62%.
    coord.stored_state.operating_mode = OperatingMode.MANUAL
    await coord.async_request_refresh()
    await hass.async_block_till_done()
    manual_res = build_curing_overview_response(hass, growbox="Recipe Curing Tent", language="en")
    assert manual_res["containers"][0]["target_rh_band"] == (58.0, 62.0)
    _assert_strict_json_contract(manual_res, label="curing_manual_isolation")


async def test_utc_timestamp_normalization_and_phase_day_clamping(hass: HomeAssistant) -> None:
    """Verify naive/non-UTC snapshot now_utc, last_burped_at, and backward clock skew."""
    entry = await _setup_tent(hass, name="UTC Tent", initial_phase=GrowthPhase.DRYING)
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    assert orig_data is not None

    jar1_sid = coord.curing_container_subentries[0].subentry_id
    jar2_sid = coord.curing_container_subentries[1].subentry_id

    # Non-UTC aware wall clock (+02:00) ahead of stale snapshot clock + naive/offset last_burped_at
    # + future phase_started_at: server_now_utc must reflect live wall clock normalized to UTC.
    local_plus_two = datetime(2026, 7, 1, 14, 0, 0, tzinfo=timezone(timedelta(hours=2)))
    stale_snapshot_clock = local_plus_two - timedelta(minutes=5)
    coord.stored_state.curing_last_burped[jar1_sid] = datetime(2026, 7, 1, 10, 0, 0)
    coord.stored_state.curing_last_burped[jar2_sid] = datetime(
        2026, 7, 1, 13, 0, 0, tzinfo=timezone(timedelta(hours=2))
    )
    coord.data = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, now_utc=stale_snapshot_clock),
        result=replace(
            orig_data.result,
            counters=replace(
                orig_data.result.counters,
                phase_started_at=local_plus_two + timedelta(days=2),
            ),
        ),
    )
    with patch(
        "custom_components.kraut_control.frontend.widgets.curing.dt_util.utcnow",
        return_value=local_plus_two,
    ):
        res = build_curing_overview_response(hass, growbox="UTC Tent", language="en")
    assert res["server_now_utc"] == "2026-07-01T12:00:00+00:00"
    assert res["phase_day"] == 1
    assert res["drying"] is not None and res["drying"]["drying_day"] == 1
    assert res["containers"][0]["last_burped_at"] == "2026-07-01T10:00:00+00:00"
    assert res["containers"][1]["last_burped_at"] == "2026-07-01T11:00:00+00:00"
    _assert_strict_json_contract(res, label="curing_utc_normalization")


async def test_cold_boot_drying_ready_and_live_jar_fallback(hass: HomeAssistant) -> None:
    """Verify cold boot (coordinator.data is None) for both ready and in-progress equilibrium."""
    entry = await _setup_tent(
        hass,
        name="Cold Boot Tent",
        initial_phase=GrowthPhase.DRYING,
        jar1_rh="66.0",
        jar2_rh=STATE_UNAVAILABLE,
    )
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    coord.data = None
    try:
        # Ready from persisted >= 24.0h even before first tick produces growbox_metrics
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            drying_equilibrium_hours=24.5,
            phase_started_at=dt_util.utcnow() - timedelta(days=5),
        )
        ready_cold = build_curing_overview_response(hass, growbox="Cold Boot Tent", language="en")
        assert ready_cold["found"] is True
        assert ready_cold["phase_day"] == 6
        assert ready_cold["server_now_utc"].endswith("+00:00")
        assert ready_cold["drying"] is not None
        assert ready_cold["drying"]["equilibrium_ready"] is True
        assert ready_cold["drying"]["equilibrium_pct"] == 100.0
        assert ready_cold["drying"]["equilibrium_state"] == "ready"
        assert ready_cold["drying"]["temp_check"]["status"] == "unavailable"
        assert ready_cold["drying"]["rh_check"]["status"] == "unavailable"
        assert ready_cold["burp_needed_count"] == 1
        assert ready_cold["containers"][0]["burp_needed"] is True
        assert ready_cold["containers"][0]["rh_status"] == "burp_needed"
        assert ready_cold["containers"][1]["burp_needed"] is False
        assert ready_cold["containers"][1]["rh_status"] == "unavailable"
        _assert_strict_json_contract(ready_cold, label="curing_cold_boot_ready")

        # Non-finite persisted hours sanitize to 0.0 / unavailable
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            drying_equilibrium_hours=float("inf"),
        )
        inf_cold = build_curing_overview_response(hass, growbox="Cold Boot Tent", language="en")
        assert inf_cold["drying"] is not None
        assert inf_cold["drying"]["equilibrium_ready"] is False
        assert inf_cold["drying"]["equilibrium_hours"] == 0.0
        assert inf_cold["drying"]["equilibrium_state"] == "unavailable"
        _assert_strict_json_contract(inf_cold, label="curing_cold_boot_inf")
    finally:
        coord.data = orig_data


async def test_serialize_container_sanitizes_blank_names_entities_and_non_finite_values(
    hass: HomeAssistant,
) -> None:
    """Verify _serialize_container hardens blank names/entity IDs, -0.0, and NaN/Inf telemetry."""
    await _setup_tent(hass, name="Serialize Tent", initial_phase=GrowthPhase.CURING)
    ctx, _, _ = resolve_widget_context(hass, growbox="Serialize Tent", language="en")
    assert ctx is not None

    sub_blank = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "   ",
                CONF_CONTAINER_HUMIDITY_SENSOR: "  sensor.raw_jar_rh  ",
                CONF_CONTAINER_TEMP_SENSOR: "   ",
            }
        ),
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="   ",
        unique_id=None,
        subentry_id="jar-fallback-id",
    )

    # 1) NaN humidity with burp_needed=True -> burp_needed suppressed, rh_status=unavailable,
    #    blank snap.name/data.name/title falls back to subentry_id, invalid burp threshold -> default.
    row_nan = _serialize_container(
        ctx,
        sub=sub_blank,
        snap=CuringContainerSnapshot(
            container_id="jar-fallback-id",
            name="   ",
            humidity_pct=float("nan"),
            temperature_c=float("inf"),
            burp_alert_rh_pct=float("nan"),
        ),
        burp_needed=True,
        target_low=float("nan"),
        target_high=62.0,
        last_burped_at="   ",
    )
    assert row_nan["name"] == "jar-fallback-id"
    assert row_nan["humidity_pct"] is None
    assert row_nan["temperature_c"] is None
    assert row_nan["has_temp_sensor"] is False
    assert row_nan["burp_needed"] is False
    assert row_nan["rh_status"] == "unavailable"
    assert row_nan["burp_alert_rh_pct"] == float(DEFAULT_CURING_JAR_BURP_RH_PCT)
    assert row_nan["target_rh_band"] == (58.0, 62.0)
    assert row_nan["last_burped_at"] is None
    assert row_nan["entities"]["humidity"] == "sensor.raw_jar_rh"
    assert row_nan["entities"]["temperature"] is None

    # 2) Out-of-range burp threshold (0.0 / 150.0) falls back to 64.0; -0.04 normalizes to +0.0.
    sub_named = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "  Mason Jar 1  ",
                CONF_CONTAINER_HUMIDITY_SENSOR: "   ",
                CONF_CONTAINER_TEMP_SENSOR: "  sensor.jar_t_clean  ",
            }
        ),
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Title Fallback",
        unique_id=None,
        subentry_id="jar-named-id",
    )
    row_zero = _serialize_container(
        ctx,
        sub=sub_named,
        snap=CuringContainerSnapshot(
            container_id="jar-named-id",
            name="   ",
            humidity_pct=-0.04,
            temperature_c=-0.04,
            burp_alert_rh_pct=150.0,
        ),
        burp_needed=False,
        target_low=62.0,
        target_high=58.0,
        last_burped_at="  2026-07-01T10:00:00+00:00  ",
    )
    assert row_zero["name"] == "Mason Jar 1"
    assert row_zero["humidity_pct"] is not None and _is_positive_zero(row_zero["humidity_pct"])
    assert row_zero["temperature_c"] is not None and _is_positive_zero(row_zero["temperature_c"])
    assert row_zero["has_temp_sensor"] is True
    assert row_zero["burp_alert_rh_pct"] == float(DEFAULT_CURING_JAR_BURP_RH_PCT)
    assert row_zero["target_rh_band"] == (58.0, 62.0)
    assert row_zero["last_burped_at"] == "2026-07-01T10:00:00+00:00"
    assert row_zero["entities"]["humidity"] is None
    assert row_zero["entities"]["temperature"] == "sensor.jar_t_clean"
