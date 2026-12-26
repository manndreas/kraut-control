"""Focused unit and integration tests for ``frontend.widgets.climate``."""

from __future__ import annotations

import json
import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, tzinfo
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import patch
from zoneinfo import ZoneInfo

from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.const import (
    CONF_MAX_ROOM_RH_PCT,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_RH_PCT,
    DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DOMAIN,
    MAX_VALID_RH_PCT,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import ResolvedPhotoperiod
from custom_components.kraut_control.engine import (
    OperatingMode,
    PhotoperiodWindow,
    RangeBand,
    SensorPlacement,
    SensorSample,
)
from custom_components.kraut_control.frontend.schemas import ClimateTargetsPayload
from custom_components.kraut_control.frontend.widgets.climate import (
    _build_lung_room_climate_targets,
    _build_photoperiod_shading,
    _build_probes_and_stratification,
    _compute_dark_intervals_utc,
    _finite_diff_round,
    _normalize_scope,
    _ready_lung_room_entry,
    _resolve_channel_stratification,
    _resolve_hard_max_rh,
    _resolve_photoperiod_mode_and_hours,
    _resolve_vertical_tier_values,
    _round_clean,
    _round_finite_band,
    _round_finite_opt,
    build_climate_targets_response,
    resolve_default_lung_room_entry,
)
from custom_components.kraut_control.frontend.widgets.common import (
    WidgetContext,
    _build_entry_entity_map,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry
from ._widget_test_helpers import setup_widget_tent


class _NullOffsetTz(tzinfo):
    """Timezone stub returning ``None`` from ``utcoffset()`` to test naive-tz fallback."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None


def _assert_no_negative_zero_and_strict_json(payload: object, *, label: str) -> None:
    """Assert ``payload`` serializes with ``allow_nan=False`` and contains no ``-0.0`` floats."""
    json.dumps(payload, allow_nan=False)

    def _walk(node: object, path: str) -> None:
        if isinstance(node, float):
            assert math.isfinite(node), f"{label}.{path}: non-finite float {node!r}"
            if node == 0.0:
                assert math.copysign(1.0, node) > 0.0, f"{label}.{path}: negative zero"
        elif isinstance(node, dict):
            for key, value in node.items():
                _walk(value, f"{path}.{key}")
        elif isinstance(node, (list, tuple)):
            for idx, value in enumerate(node):
                _walk(value, f"{path}[{idx}]")

    _walk(payload, "$")


def _assert_valid_climate_payload(payload: ClimateTargetsPayload, *, label: str) -> None:
    """Validate schema compliance, strict JSON finiteness, and canonical positive zero."""
    assert_matches_typeddict(payload, ClimateTargetsPayload, label=label)
    _assert_no_negative_zero_and_strict_json(payload, label=label)


def _make_runtime_data(
    *,
    is_unloading: bool = False,
    lung_room_subentry: object = None,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
) -> KrautControlRuntimeData:
    coord = SimpleNamespace(
        is_unloading=is_unloading,
        lung_room_subentry=lung_room_subentry,
        stored_state=SimpleNamespace(operating_mode=operating_mode),
    )
    return KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=cast(Any, SimpleNamespace()),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, coord),
    )


def test_numeric_sanitization_helpers_guard_non_finite_overflow_and_negative_zero() -> None:
    """Numeric helpers reject NaN/Inf/bool/overflow, order bands, and normalize -0.0."""
    zero = _round_clean(-0.0004, 2)
    assert zero == 0.0 and math.copysign(1.0, zero) > 0.0
    assert _round_clean(23.46, 1) == 23.5

    for invalid in (None, True, False, "24.0", float("nan"), float("inf"), float("-inf"), 10**400):
        assert _round_finite_opt(invalid, 1) is None
    assert _round_finite_opt(-0.0, 2) == 0.0
    assert math.copysign(1.0, _round_finite_opt(-0.0, 2) or 0.0) > 0.0
    assert _round_finite_opt(12, 1) == 12.0

    assert _round_finite_band(26.0, 20.0, ndigits=1) == (20.0, 26.0)
    assert _round_finite_band(-0.04, 1.24, ndigits=1) == (0.0, 1.2)
    assert math.copysign(1.0, (_round_finite_band(-0.04, 1.24, ndigits=1) or (1.0, 1.0))[0]) > 0.0
    assert _round_finite_band(float("nan"), 24.0, ndigits=1) is None
    assert _round_finite_band(20.0, float("inf"), ndigits=1) is None
    assert _round_finite_band(True, 24.0, ndigits=1) is None

    assert _finite_diff_round(10.0, 10.0, 1) == 0.0
    assert _finite_diff_round(10.0, 10.04, 1) == 0.0
    assert math.copysign(1.0, _finite_diff_round(10.0, 10.04, 1) or 0.0) > 0.0
    assert _finite_diff_round(float("nan"), 1.0, 1) is None
    assert _finite_diff_round(1.0, float("inf"), 1) is None
    assert _finite_diff_round(1e308, -1e308, 1) is None

    assert _resolve_hard_max_rh(float("nan"), None, 58.26, fallback=62.0) == 58.3
    assert _resolve_hard_max_rh(125.0, fallback=62.0) == MAX_VALID_RH_PCT
    assert _resolve_hard_max_rh(-5.0, fallback=62.0) == 0.0
    assert math.copysign(1.0, _resolve_hard_max_rh(-0.0, fallback=62.0)) > 0.0
    assert _resolve_hard_max_rh(None, float("inf"), True, fallback=62.0) == 62.0

    assert _normalize_scope("lung_room") == "lung_room"
    assert _normalize_scope("  LUNG-ROOM ") == "lung_room"
    assert _normalize_scope("growbox") == "growbox"
    assert _normalize_scope("   ") == "growbox"
    assert _normalize_scope(None) == "growbox"
    assert _normalize_scope(123) == "growbox"


def test_photoperiod_mode_and_dark_intervals_dst_naive_and_edge_cases() -> None:
    """Photoperiod mode and dark intervals handle DST transitions, fold=1, naive UTC, and NaN."""
    for bad_hours in (0.0, -0.0, -4.0, float("nan"), float("inf"), float("-inf"), True, None):
        assert _resolve_photoperiod_mode_and_hours(
            raw_effective_hours_on=bad_hours,
            lock_light_off=False,
        ) == ("continuous_dark", 0.0)
    assert _resolve_photoperiod_mode_and_hours(
        raw_effective_hours_on=12.0,
        lock_light_off=True,
    ) == ("continuous_dark", 0.0)
    assert _resolve_photoperiod_mode_and_hours(
        raw_effective_hours_on=24.0,
        lock_light_off=False,
    ) == ("continuous_light", 24.0)
    assert _resolve_photoperiod_mode_and_hours(
        raw_effective_hours_on=26.0,
        lock_light_off=False,
    ) == ("continuous_light", 24.0)
    assert _resolve_photoperiod_mode_and_hours(
        raw_effective_hours_on=11.5,
        lock_light_off=False,
    ) == ("normal", 11.5)

    berlin = ZoneInfo("Europe/Berlin")

    # Zero or negative lookback_days returns no intervals (never zero-length or inverted).
    now_naive = datetime(2026, 6, 15, 12, 0)
    assert (
        _compute_dark_intervals_utc(
            now_utc=now_naive,
            local_dt=now_naive,
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=True,
            lookback_days=0,
        )
        == []
    )
    assert (
        _compute_dark_intervals_utc(
            now_utc=now_naive,
            local_dt=now_naive,
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=False,
            lookback_days=-2,
        )
        == []
    )

    # Naive now_utc + non-finite hours_on fails closed to full UTC dark window.
    nan_dark = _compute_dark_intervals_utc(
        now_utc=now_naive,
        local_dt=now_naive,
        lights_on_time=time(6, 0),
        hours_on=float("nan"),
        lock_light_off=False,
        lookback_days=2,
    )
    assert nan_dark == [("2026-06-13T12:00:00+00:00", "2026-06-15T12:00:00+00:00")]

    # Continuous light emits no dark intervals.
    assert (
        _compute_dark_intervals_utc(
            now_utc=now_naive,
            local_dt=now_naive,
            lights_on_time=time(6, 0),
            hours_on=24.0,
            lock_light_off=False,
            lookback_days=2,
        )
        == []
    )

    # Custom tzinfo whose utcoffset() is None falls back cleanly to UTC.
    null_tz_dt = datetime(2026, 6, 15, 12, 0, tzinfo=_NullOffsetTz())
    null_tz_intervals = _compute_dark_intervals_utc(
        now_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
        local_dt=null_tz_dt,
        lights_on_time=time(6, 0, tzinfo=berlin, fold=1),
        hours_on=12.0,
        lock_light_off=False,
        lookback_days=1,
    )
    assert null_tz_intervals == [("2026-06-14T18:00:00+00:00", "2026-06-15T06:00:00+00:00")]

    # Spring-forward DST night (2026-03-29 in Europe/Berlin):
    # Lights on at 20:00 CET (19:00 UTC) for 12h -> off at 07:00 UTC (09:00 CEST),
    # next lights-on at 20:00 CEST (18:00 UTC) -> 11h dark interval.
    spring_local = datetime(2026, 3, 29, 21, 0, tzinfo=berlin)
    spring_iv = _compute_dark_intervals_utc(
        now_utc=spring_local.astimezone(UTC),
        local_dt=spring_local,
        lights_on_time=time(20, 0),
        hours_on=12.0,
        lock_light_off=False,
        lookback_days=1,
    )
    assert ("2026-03-29T07:00:00+00:00", "2026-03-29T18:00:00+00:00") in spring_iv

    # Spring-forward 23h day with 23.5h lights_on skips the inverted DST day cleanly.
    spring_long_iv = _compute_dark_intervals_utc(
        now_utc=spring_local.astimezone(UTC),
        local_dt=spring_local,
        lights_on_time=time(20, 0),
        hours_on=23.5,
        lock_light_off=False,
        lookback_days=2,
    )
    assert all(
        datetime.fromisoformat(end) > datetime.fromisoformat(start) for start, end in spring_long_iv
    )
    assert all(start != "2026-03-29T18:30:00+00:00" for start, _ in spring_long_iv)

    # Fall-back DST night (2026-10-25 in Europe/Berlin):
    # Lights on at 20:00 CEST (18:00 UTC) for 12h -> off at 06:00 UTC (07:00 CET),
    # next lights-on at 20:00 CET (19:00 UTC) -> 13h dark interval.
    fall_local = datetime(2026, 10, 25, 21, 0, tzinfo=berlin)
    fall_iv = _compute_dark_intervals_utc(
        now_utc=fall_local.astimezone(UTC),
        local_dt=fall_local,
        lights_on_time=time(20, 0, fold=1),
        hours_on=12.0,
        lock_light_off=False,
        lookback_days=1,
    )
    assert ("2026-10-25T06:00:00+00:00", "2026-10-25T19:00:00+00:00") in fall_iv


def test_vertical_tier_values_stratification_and_cross_stratum_outliers(
    hass: HomeAssistant,
) -> None:
    """Stratification handles tier fallbacks, overflow, -0.0, and cross-stratum thresholds."""
    mixed_invalid = (
        SensorSample("sensor.mon", 30.0, placement=SensorPlacement.MONITOR_ONLY),
        SensorSample("sensor.unavail", 29.0, placement=SensorPlacement.UPPER, is_available=False),
        SensorSample("sensor.stale", 28.0, placement=SensorPlacement.UPPER, is_stale=True),
        SensorSample("sensor.none", None, placement=SensorPlacement.UPPER),
        SensorSample("sensor.nan", float("nan"), placement=SensorPlacement.UPPER),
        SensorSample("sensor.inf", float("inf"), placement=SensorPlacement.LOWER),
        SensorSample("sensor.bool", cast(float, True), placement=SensorPlacement.LOWER),
        SensorSample("sensor.oob", 99.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.only_canopy", 24.0, placement=SensorPlacement.CANOPY),
    )
    assert _resolve_vertical_tier_values(mixed_invalid, min_valid=-40.0, max_valid=70.0) == (
        None,
        None,
    )

    # All three tier combinations + averaging + -0.0 normalization.
    upper_lower = (
        SensorSample("sensor.u1", -0.0001, placement=SensorPlacement.UPPER),
        SensorSample("sensor.u2", 0.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.l1", -0.0001, placement=SensorPlacement.LOWER),
    )
    top_ul, bot_ul = _resolve_vertical_tier_values(upper_lower, min_valid=-40.0, max_valid=70.0)
    assert top_ul == 0.0 and bot_ul == 0.0
    assert math.copysign(1.0, top_ul) > 0.0 and math.copysign(1.0, bot_ul) > 0.0

    upper_canopy = (
        SensorSample("sensor.u", 27.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.c", 24.5, placement=SensorPlacement.CANOPY),
    )
    assert _resolve_vertical_tier_values(upper_canopy, min_valid=-40.0, max_valid=70.0) == (
        27.0,
        24.5,
    )

    canopy_lower = (
        SensorSample("sensor.c", 25.0, placement=SensorPlacement.CANOPY),
        SensorSample("sensor.l", 22.0, placement=SensorPlacement.LOWER),
    )
    assert _resolve_vertical_tier_values(canopy_lower, min_valid=-40.0, max_valid=70.0) == (
        25.0,
        22.0,
    )

    # Snapshot fast-path normalizes -0.0 snapshot_delta to +0.0.
    snap_delta, snap_top, snap_bot = _resolve_channel_stratification(
        upper_lower,
        snapshot_delta=-0.0,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert snap_delta == 0.0 and math.copysign(1.0, snap_delta) > 0.0
    assert snap_top == 0.0 and snap_bot == 0.0

    # Missing tier returns (None, None, None) without invoking fusion.
    assert _resolve_channel_stratification(
        mixed_invalid,
        snapshot_delta=1.0,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    ) == (None, None, None)

    # Subtraction overflow returns (None, None, None) safely.
    overflow_samples = (
        SensorSample("sensor.u_max", 1e308, placement=SensorPlacement.UPPER),
        SensorSample("sensor.l_min", -1e308, placement=SensorPlacement.LOWER),
    )
    assert _resolve_channel_stratification(
        overflow_samples,
        snapshot_delta=None,
        min_valid=-float("inf"),
        max_valid=float("inf"),
        max_outlier_deviation=4.0,
    ) == (None, None, None)

    # Explicit cross_placement_max_outlier_deviation governs cross-stratum outlier rejection.
    # Median is 24.0; upper probe at 32.0 deviates by 8.0 (> 6.0 tight cross-cap, <= 10.0 default).
    cross_samples = (
        SensorSample("sensor.u", 32.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.c", 24.0, placement=SensorPlacement.CANOPY),
        SensorSample("sensor.l", 23.0, placement=SensorPlacement.LOWER),
    )
    assert _resolve_channel_stratification(
        cross_samples,
        snapshot_delta=None,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
        cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
    ) == (9.0, 32.0, 23.0)
    assert _resolve_channel_stratification(
        cross_samples,
        snapshot_delta=float("nan"),
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
        cross_placement_max_outlier_deviation=6.0,
    ) == (1.0, 24.0, 23.0)

    # _build_probes_and_stratification skips blank sensor_id, masks unavailable/stale/NaN values,
    # and passes explicit cross_placement_max_outlier_deviation for both temp and RH channels.
    hass.states.async_set("sensor.u_t", "26.0", {"friendly_name": "Upper Temp"})
    fake_temp = (
        SensorSample("   ", 25.0, placement=SensorPlacement.CANOPY),
        SensorSample("sensor.u_t", 26.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.l_t", 25.0, placement=SensorPlacement.LOWER),
        SensorSample("sensor.stale_t", 24.5, placement=SensorPlacement.MONITOR_ONLY, is_stale=True),
        SensorSample("sensor.nan_t", float("nan"), placement=SensorPlacement.MONITOR_ONLY),
    )
    fake_rh = (
        SensorSample("sensor.u_h", 44.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.l_h", 58.0, placement=SensorPlacement.LOWER),
    )
    captured_cross: list[float | None] = []
    real_fuse = _resolve_channel_stratification

    def _spy_strat(
        samples: Any,
        **kwargs: Any,
    ) -> tuple[float | None, float | None, float | None]:
        captured_cross.append(kwargs.get("cross_placement_max_outlier_deviation"))
        return real_fuse(samples, **kwargs)

    with (
        patch(
            "custom_components.kraut_control.frontend.widgets.climate.read_tent_climate_probes",
            return_value=(fake_temp, fake_rh),
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.climate._resolve_channel_stratification",
            side_effect=_spy_strat,
        ),
    ):
        probes, strat = _build_probes_and_stratification(
            hass,
            entry_data={},
            entry_options={},
            now_utc=datetime(2026, 6, 15, 12, 0),
            lang="en",
            growbox_env=None,
        )

    assert captured_cross == [
        DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
        DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_RH_PCT,
    ]
    assert [p["entity_id"] for p in probes] == [
        "sensor.u_t",
        "sensor.l_t",
        "sensor.stale_t",
        "sensor.nan_t",
        "sensor.u_h",
        "sensor.l_h",
    ]
    by_id = {p["entity_id"]: p for p in probes}
    assert by_id["sensor.u_t"]["name"] == "Upper Temp"
    assert by_id["sensor.stale_t"]["value"] is None
    assert by_id["sensor.stale_t"]["stale"] is True
    assert by_id["sensor.nan_t"]["value"] is None
    assert strat is not None
    # Temp delta is 1.0 (<= 3.0) while RH delta is -14.0 (> 10.0) -> is_stratified=True.
    assert strat["temp_delta_c"] == 1.0
    assert strat["rh_delta_pct"] == -14.0
    assert strat["is_stratified"] is True

    # Temp-only stratification (no RH tiers) with small delta yields is_stratified=False.
    with patch(
        "custom_components.kraut_control.frontend.widgets.climate.read_tent_climate_probes",
        return_value=(
            (
                SensorSample("sensor.u_t", 25.0, placement=SensorPlacement.UPPER),
                SensorSample("sensor.c_t", 24.5, placement=SensorPlacement.CANOPY),
            ),
            (SensorSample("sensor.only_h", 50.0, placement=SensorPlacement.CANOPY),),
        ),
    ):
        _, temp_only_strat = _build_probes_and_stratification(
            hass,
            entry_data={},
            entry_options={},
            now_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            lang="en",
            growbox_env=None,
        )
    assert temp_only_strat == {
        "temp_delta_c": 0.5,
        "rh_delta_pct": None,
        "temp_top_c": 25.0,
        "temp_bottom_c": 24.5,
        "rh_top_pct": None,
        "rh_bottom_pct": None,
        "is_stratified": False,
    }


def test_ready_and_default_lung_room_entry_handles_unloading_and_modes() -> None:
    """Default Lung-Room selection skips invalid/unloading entries and prefers active control."""
    no_runtime: KrautControlConfigEntry = make_growbox_entry(entry_id="no_rt", name="No Runtime")
    foreign_runtime: KrautControlConfigEntry = make_growbox_entry(
        entry_id="foreign_rt", name="Foreign Runtime"
    )
    foreign_runtime.runtime_data = cast(Any, SimpleNamespace(coordinator=SimpleNamespace()))

    sub_a = SimpleNamespace(subentry_id="lr_a")
    unloading: KrautControlConfigEntry = make_growbox_entry(
        entry_id="unloading", name="Unloading Tent"
    )
    unloading.runtime_data = _make_runtime_data(is_unloading=True, lung_room_subentry=sub_a)

    no_lr: KrautControlConfigEntry = make_growbox_entry(entry_id="no_lr", name="No Lung Room")
    no_lr.runtime_data = _make_runtime_data(lung_room_subentry=None)

    standby_lr: KrautControlConfigEntry = make_growbox_entry(
        entry_id="standby_lr", name="Standby LR"
    )
    standby_lr.runtime_data = _make_runtime_data(
        lung_room_subentry=sub_a,
        operating_mode=OperatingMode.STANDBY,
    )

    active_lr: KrautControlConfigEntry = make_growbox_entry(entry_id="active_lr", name="Active LR")
    active_lr.runtime_data = _make_runtime_data(
        lung_room_subentry=sub_a,
        operating_mode=OperatingMode.AUTOPILOT,
    )

    assert _ready_lung_room_entry(no_runtime) is None
    assert _ready_lung_room_entry(foreign_runtime) is None
    assert _ready_lung_room_entry(unloading) is None
    assert _ready_lung_room_entry(no_lr) is None
    assert _ready_lung_room_entry(standby_lr) is not None

    assert resolve_default_lung_room_entry([]) is None
    assert resolve_default_lung_room_entry([no_runtime, foreign_runtime, unloading, no_lr]) is None
    assert resolve_default_lung_room_entry([no_lr, standby_lr]) == standby_lr
    assert resolve_default_lung_room_entry([unloading, standby_lr, active_lr]) == active_lr


async def test_growbox_scope_photoperiod_alignment_bands_and_non_finite_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Growbox scope aligns photoperiod mode/hours/intervals and sanitizes non-finite telemetry."""
    freezer.move_to(datetime(2026, 6, 15, 14, 0, tzinfo=UTC))

    # Empty hass -> not found payload matches contract.
    empty = build_climate_targets_response(hass, language="en")
    assert empty["found"] is False
    _assert_valid_climate_payload(empty, label="empty")

    entry = await setup_widget_tent(
        hass,
        name="Alpha Box",
        with_light=True,
        with_lung_room=False,
        with_irrigation=False,
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    # 1) Normal growbox payload with valid data matches schema and strict JSON.
    normal = build_climate_targets_response(hass, growbox="Alpha Box", language="en")
    assert normal["found"] is True
    assert normal["scope"] == "growbox"
    assert normal["photoperiod"]["mode"] == "normal"
    _assert_valid_climate_payload(normal, label="growbox_normal")

    # 2) Mode/hours_on/dark_intervals stay aligned when resolved_photo.effective_hours_on diverges
    #    from targets.hours_on (0.0, 24.0, NaN, and lock_light_off=True with positive hours_on).
    base_targets = coord.effective_targets()
    base_cfg = coord.controller_config()

    for eff_hours, lock_off, raw_is_on, expected_mode, expected_is_on, expected_hours in (
        (0.0, False, True, "continuous_dark", False, 0.0),
        (float("nan"), False, True, "continuous_dark", False, 0.0),
        (12.0, True, True, "continuous_dark", False, 0.0),
        (24.0, False, False, "continuous_light", True, 24.0),
        (11.5, False, True, "normal", True, 11.5),
    ):
        stub_resolved = ResolvedPhotoperiod(
            window=PhotoperiodWindow(
                is_lights_on=raw_is_on,
                minutes_into_period=60.0,
                minutes_until_transition=60.0,
                in_pre_dark_purge=False,
            ),
            next_transition_utc=None,
            effective_lights_on_time=time(10, 0),
            effective_hours_on=eff_hours,
            active_shift=None,
            completed_lights_on_time=None,
        )
        patched_targets = replace(base_targets, hours_on=12.0, lock_light_off=lock_off)
        with (
            patch.object(coord, "effective_targets", return_value=patched_targets),
            patch.object(coord, "resolve_effective_photoperiod", return_value=stub_resolved),
        ):
            res = build_climate_targets_response(hass, growbox="Alpha Box", language="en")
        _assert_valid_climate_payload(res, label=f"aligned_{expected_mode}_{eff_hours}")
        assert res["photoperiod"]["mode"] == expected_mode
        assert res["photoperiod"]["is_lights_on"] is expected_is_on
        assert res["photoperiod"]["hours_on"] == expected_hours
        if expected_mode == "continuous_dark":
            assert len(res["dark_intervals"]) == 1
        elif expected_mode == "continuous_light":
            assert res["dark_intervals"] == []
        else:
            assert len(res["dark_intervals"]) >= 7

    # Naive local_dt in _build_photoperiod_shading produces tz_offset_minutes=0.
    photo_naive, _ = _build_photoperiod_shading(
        coord,
        now_utc=datetime(2026, 6, 15, 14, 0, tzinfo=UTC),
        local_dt=datetime(2026, 6, 15, 14, 0),
        cfg=base_cfg,
        targets=base_targets,
    )
    assert photo_naive["tz_offset_minutes"] == 0

    # 3) Non-finite / -0.0 live telemetry, disabled & corrupted bands, and missing probes key.
    corrupt_targets = replace(
        base_targets,
        target_leaf_vpd_kpa=cast(RangeBand, SimpleNamespace(low=float("nan"), high=1.4)),
        day_temp_c=cast(RangeBand, SimpleNamespace(low=27.0, high=21.0)),
        night_temp_c=cast(RangeBand, SimpleNamespace(low=19.0, high=float("inf"))),
        target_rh_pct=RangeBand(low=45.0, high=55.0),
        effective_max_rh_pct=float("nan"),
        control_temperature=False,
        control_rh=False,
    )
    saved_data = coord.data
    assert saved_data.result.growbox_metrics is not None
    corrupt_data = replace(
        saved_data,
        snapshot=replace(
            saved_data.snapshot,
            growbox=replace(
                saved_data.snapshot.growbox,
                temperature_c=-0.04,
                relative_humidity_pct=float("inf"),
            ),
            targets=corrupt_targets,
        ),
        result=replace(
            saved_data.result,
            growbox_metrics=replace(
                saved_data.result.growbox_metrics,
                leaf_vpd_kpa=float("nan"),
            ),
        ),
    )
    coord.data = corrupt_data
    try:
        with patch(
            "custom_components.kraut_control.frontend.widgets.climate.read_tent_climate_probes",
            return_value=((), ()),
        ):
            corrupt_res = build_climate_targets_response(hass, growbox="Alpha Box", language="en")
    finally:
        coord.data = saved_data

    _assert_valid_climate_payload(corrupt_res, label="growbox_corrupt")
    assert corrupt_res["live"] == {"vpd_kpa": None, "temp_c": 0.0, "rh_pct": None}
    assert corrupt_res["targets"]["vpd_kpa"] is None
    assert corrupt_res["targets"]["day_temp_c"] is None
    assert corrupt_res["targets"]["night_temp_c"] is None
    assert corrupt_res["targets"]["rh_pct"] is None
    assert corrupt_res["targets"]["hard_max_rh_pct"] == MAX_VALID_RH_PCT
    assert "probes" not in corrupt_res
    assert "stratification" not in corrupt_res

    # 3b) Growbox scope with target_leaf_vpd_kpa=None and growbox_metrics=None.
    no_vpd_targets = replace(base_targets, target_leaf_vpd_kpa=None)
    coord.data = replace(
        saved_data,
        snapshot=replace(saved_data.snapshot, targets=no_vpd_targets),
        result=replace(saved_data.result, growbox_metrics=None),
    )
    try:
        no_vpd_res = build_climate_targets_response(hass, growbox="Alpha Box", language="en")
    finally:
        coord.data = saved_data
    _assert_valid_climate_payload(no_vpd_res, label="growbox_no_vpd_metrics")
    assert no_vpd_res["targets"]["vpd_kpa"] is None
    assert no_vpd_res["live"]["vpd_kpa"] is None

    # 4) Cold-boot (coord.data is None) + explicit multi-probe stratification included in payload.
    hass.states.async_set("sensor.wt_t_top", "28.0")
    hass.states.async_set("sensor.wt_t_low", "22.0")
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_TEMP_SENSORS: ["sensor.wt_t_top", "sensor.wt_t_low"]},
        options={
            **entry.options,
            CONF_SENSOR_PLACEMENTS: {
                "sensor.wt_t_top": SensorPlacement.UPPER.value,
                "sensor.wt_t_low": SensorPlacement.LOWER.value,
            },
        },
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    saved_after_reload = coord.data
    coord.data = None
    try:
        cold = build_climate_targets_response(hass, growbox="Alpha Box", language="en")
    finally:
        coord.data = saved_after_reload

    _assert_valid_climate_payload(cold, label="growbox_cold_boot")
    assert cold["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    assert cold["stratification"] is not None
    assert cold["stratification"]["temp_delta_c"] == 6.0
    assert cold["stratification"]["is_stratified"] is True

    # Unknown growbox returns not-found payload matching contract.
    missing = build_climate_targets_response(hass, growbox="Missing Box", language="de")
    assert missing["found"] is False
    _assert_valid_climate_payload(missing, label="growbox_missing")


async def test_lung_room_scope_fallback_unloading_names_and_non_finite_guards(
    hass: HomeAssistant,
) -> None:
    """Lung Room scope handles fallback, unloading, blank room names, and non-finite metrics."""
    # 1) Single plain tent without Lung Room -> scope='lung_room' returns found=False.
    plain = await setup_widget_tent(
        hass,
        name="Plain Tent",
        with_light=False,
        with_lung_room=False,
        with_irrigation=False,
    )
    no_lr = build_climate_targets_response(hass, scope="lung_room", language="en")
    assert no_lr["found"] is False
    _assert_valid_climate_payload(no_lr, label="lung_room_none_anywhere")

    # 2) Add two shared-room tents + one unrelated-room tent.
    tent_a = await setup_widget_tent(
        hass,
        name="Room Tent A",
        with_light=False,
        with_lung_room=True,
        with_irrigation=False,
    )
    tent_b = await setup_widget_tent(
        hass,
        name="Room Tent B",
        with_light=False,
        with_lung_room=True,
        with_irrigation=False,
        share_lung_room_from=tent_a,
    )
    hass.states.async_set("sensor.other_rt", "21.0")
    hass.states.async_set("sensor.other_rh", "48.0")
    other_room = make_growbox_entry(
        name="Other Room Box",
        temp_sensors=("sensor.wt_t",),
        humidity_sensors=("sensor.wt_h",),
        subentries_data=[
            {
                "subentry_id": "01KRAUTOTHERROOM000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Attic",
                "unique_id": "attic",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Attic",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.other_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.other_rh"],
                        CONF_MAX_ROOM_RH_PCT: 60.0,
                    }
                ),
            }
        ],
    )
    other_room.add_to_hass(hass)
    assert await hass.config_entries.async_setup(other_room.entry_id)
    await hass.async_block_till_done()

    # Whitespace-only growbox/entity_id still falls back to Lung Room tent (scope hyphenated).
    via_fallback = build_climate_targets_response(
        hass,
        growbox="   ",
        entity_id="  ",
        scope="lung-room",
        language="en",
    )
    assert via_fallback["found"] is True
    assert via_fallback["scope"] == "lung_room"
    assert via_fallback["growbox"] == "Room Tent A"
    _assert_valid_climate_payload(via_fallback, label="lung_room_fallback")

    # Explicit entity_id on plain tent does NOT fall back to another tent's Lung Room.
    ent_reg = er.async_get(hass)
    plain_status_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(plain.entry_id, "status")
    )
    assert plain_status_eid is not None
    explicit_eid_res = build_climate_targets_response(
        hass, entity_id=plain_status_eid, scope="lung_room", language="en"
    )
    assert explicit_eid_res["found"] is False
    _assert_valid_climate_payload(explicit_eid_res, label="lung_room_explicit_eid_no_lr")

    # 3) CONF_ROOM_NAME=None and blank title fall back cleanly to subentry_id (never "None").
    coord_a = tent_a.runtime_data.coordinator
    sub_a = coord_a.lung_room_subentry
    assert sub_a is not None
    hass.config_entries.async_update_subentry(
        tent_a,
        sub_a,
        title="   ",
        data={**sub_a.data, CONF_ROOM_NAME: None},
    )
    await hass.async_block_till_done()
    coord_a = tent_a.runtime_data.coordinator
    sub_a = coord_a.lung_room_subentry
    assert sub_a is not None
    blank_name_res = build_climate_targets_response(
        hass, growbox="Room Tent A", scope="lung_room", language="en"
    )
    assert blank_name_res["found"] is True
    assert blank_name_res["room_name"] == sub_a.subentry_id
    assert blank_name_res["room_name"] != "None"
    _assert_valid_climate_payload(blank_name_res, label="lung_room_blank_name")

    # 4) Unloading primary coordinator returns found=False cleanly from helper.
    unloading_ctx = WidgetContext(
        hass=hass,
        language="en",
        entry=tent_a,
        coordinator=coord_a,
        growbox="Room Tent A",
        loaded_entries=[tent_a, tent_b, other_room],
        entity_reg=ent_reg,
        entity_map=_build_entry_entity_map(ent_reg, tent_a.entry_id),
    )
    with patch.object(coord_a, "_unloading", True):
        unloading_res = _build_lung_room_climate_targets(
            unloading_ctx, now_utc=datetime(2026, 6, 15, 12, 0)
        )
    assert unloading_res["found"] is False
    _assert_valid_climate_payload(unloading_res, label="lung_room_unloading_primary")

    # 5) Non-finite / -0.0 / overflow values, room_arbitration=None vs NaN arbitration,
    #    unloading sibling exclusion, and STATE_UNKNOWN diagnostics masking.
    coord_b = tent_b.runtime_data.coordinator
    assert coord_a.data is not None and coord_b.data is not None
    assert coord_a.data.snapshot.lung_room is not None
    assert coord_a.data.result.lung_room_metrics is not None
    assert coord_a.data.result.growbox_metrics is not None
    assert coord_b.data.result.growbox_metrics is not None
    assert coord_b.data.result.lung_room_metrics is not None

    saved_a = coord_a.data
    saved_b = coord_b.data
    saved_arb = saved_a.room_arbitration
    coord_a.data = replace(
        saved_a,
        snapshot=replace(
            saved_a.snapshot,
            lung_room=replace(
                saved_a.snapshot.lung_room,
                temperature_c=float("nan"),
                relative_humidity_pct=-0.04,
            ),
            config=replace(
                saved_a.snapshot.config,
                lung_room_min_temp_c=float("inf"),
                lung_room_max_temp_c=24.0,
                lung_room_max_rh_pct=float("nan"),
            ),
        ),
        result=replace(
            saved_a.result,
            lung_room_metrics=replace(
                saved_a.result.lung_room_metrics,
                air_vpd_kpa=float("inf"),
                dew_point_c=float("nan"),
                absolute_humidity_g_m3=-1e308,
            ),
            growbox_metrics=replace(
                saved_a.result.growbox_metrics,
                absolute_humidity_g_m3=1e308,
            ),
        ),
        room_arbitration=(
            replace(saved_arb, effective_max_room_rh_pct=float("nan"))
            if saved_arb is not None
            else None
        ),
    )
    # Give tent_b growbox_metrics=None so its moisture delta is None without crashing.
    coord_b.data = replace(
        saved_b,
        result=replace(saved_b.result, growbox_metrics=None),
    )
    try:
        # Also test room_key alignment when sub_a name was blanked and tent_b is in same room.
        with (
            patch.object(coord_a, "_room_key", "shared_key"),
            patch.object(coord_b, "_room_key", "shared_key"),
        ):
            corrupt_lr = build_climate_targets_response(
                hass, growbox="Room Tent A", scope="lung_room", language="en"
            )
    finally:
        coord_a.data = saved_a
        coord_b.data = saved_b

    _assert_valid_climate_payload(corrupt_lr, label="lung_room_corrupt")
    assert corrupt_lr["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": 0.0}
    assert corrupt_lr["targets"]["day_temp_c"] is None
    assert corrupt_lr["targets"]["night_temp_c"] is None
    assert corrupt_lr["targets"]["hard_max_rh_pct"] == DEFAULT_LUNG_ROOM_MAX_RH_PCT
    assert corrupt_lr["room_diagnostics"]["dew_point_c"] is None
    assert corrupt_lr["room_diagnostics"]["abs_humidity_g_m3"] == -1e308
    deltas_by_box = {
        item["growbox"]: item["delta_g_m3"]
        for item in corrupt_lr["room_diagnostics"]["moisture_deltas"]
    }
    assert deltas_by_box == {"Room Tent A": None, "Room Tent B": None}

    # 6) room_arbitration=None + lung_room_metrics=None + STATE_UNKNOWN masking + cold boot.
    coord_a.data = replace(
        saved_a,
        snapshot=replace(saved_a.snapshot, lung_room=None),
        result=replace(saved_a.result, lung_room_metrics=None),
        room_arbitration=None,
    )
    try:
        partial_lr = build_climate_targets_response(
            hass, growbox="Room Tent A", scope="lung_room", language="en"
        )
    finally:
        coord_a.data = saved_a

    _assert_valid_climate_payload(partial_lr, label="lung_room_partial_none")
    assert partial_lr["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    assert partial_lr["room_diagnostics"]["dew_point_c"] is None
    assert partial_lr["room_diagnostics"]["abs_humidity_g_m3"] is None

    # STATE_UNKNOWN / STATE_UNAVAILABLE on room diagnostics entities mask live & diagnostics.
    psid = sub_a.subentry_id
    for key in (
        "lung_room_vpd",
        "lung_room_temperature",
        "lung_room_humidity",
        "lung_room_dew_point",
        "lung_room_absolute_humidity",
        "lung_room_moisture_delta",
    ):
        eid = ent_reg.async_get_entity_id(
            "sensor", DOMAIN, entity_unique_id(tent_a.entry_id, key, subentry_id=psid)
        )
        assert eid is not None
        hass.states.async_set(eid, STATE_UNKNOWN if "dew" in key else STATE_UNAVAILABLE)

    masked_lr = build_climate_targets_response(
        hass, growbox="Room Tent A", scope="lung_room", language="en"
    )
    _assert_valid_climate_payload(masked_lr, label="lung_room_masked")
    assert masked_lr["unavailable"] == {"vpd": True, "temp": True, "rh": True}
    assert masked_lr["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    assert masked_lr["room_diagnostics"]["dew_point_c"] is None
    assert masked_lr["room_diagnostics"]["abs_humidity_g_m3"] is None
    assert masked_lr["room_diagnostics"]["moisture_deltas"][0]["delta_g_m3"] is None

    # Cold boot (coord.data is None) falls back cleanly to controller_config().
    coord_a.data = None
    try:
        cold_lr = build_climate_targets_response(
            hass, growbox="Room Tent A", scope="lung_room", language="en"
        )
    finally:
        coord_a.data = saved_a

    _assert_valid_climate_payload(cold_lr, label="lung_room_cold_boot")
    assert cold_lr["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    assert cold_lr["targets"]["hard_max_rh_pct"] == 62.0

    # Sibling unloading is skipped in moisture_deltas.
    with (
        patch.object(coord_a, "_room_key", "shared_key"),
        patch.object(coord_b, "_room_key", "shared_key"),
        patch.object(coord_b, "_unloading", True),
    ):
        skip_unloading_res = _build_lung_room_climate_targets(
            unloading_ctx, now_utc=dt_util.utcnow()
        )
    _assert_valid_climate_payload(skip_unloading_res, label="lung_room_skip_unloading_sibling")
    assert [d["growbox"] for d in skip_unloading_res["room_diagnostics"]["moisture_deltas"]] == [
        "Room Tent A"
    ]
