"""Focused unit and integration tests for ``frontend.widgets.irrigation``."""

from __future__ import annotations

import json
import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, timezone
from types import MappingProxyType
from unittest.mock import patch

import pytest
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    SwitchActuatorAdapter,
    SwitchedPowerAdapter,
)
from custom_components.kraut_control.coercion import strict_finite_float as _finite_float
from custom_components.kraut_control.const import (
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_PH_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    DEFAULT_MAX_EC_MS_CM,
    DEFAULT_MIN_EC_MS_CM,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.coordinator.irrigation import IrrigationZoneRuntime
from custom_components.kraut_control.engine import (
    ActuatorRole,
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    OperatingMode,
    RangeBand,
    SubstrateType,
)
from custom_components.kraut_control.engine.irrigation import _LOCKOUT_SPECS
from custom_components.kraut_control.frontend import build_irrigation_overview_response
from custom_components.kraut_control.frontend.schemas import IrrigationOverviewPayload
from custom_components.kraut_control.frontend.widgets.common import (
    _format_utc_iso,
    _normalize_band,
)
from custom_components.kraut_control.frontend.widgets.common import (
    _non_negative_finite_or as _non_negative_finite,
)
from custom_components.kraut_control.frontend.widgets.irrigation import (
    _LOCKED_STATUSES,
    _build_metric_reading,
    _compute_daily_budget_pct,
    _compute_next_interval_iso,
    _format_advisor_recommendation,
    _format_mode_label,
    _is_actuator_unavailable,
    _resolve_pulse_end_iso,
    _round1,
    _safe_non_negative_int,
    _sanitize_vwc_pct,
    _status_severity,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.runs.entry_runs import (
    is_irrigation_lockout_condition_active,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _is_positive_zero(value: float) -> bool:
    """Return True when ``value`` is ``0.0`` and not IEEE-754 ``-0.0``."""
    return value == 0.0 and math.copysign(1.0, value) == 1.0


def _assert_strict_json_contract(payload: IrrigationOverviewPayload, *, label: str) -> None:
    """Assert schema conformance and strict JSON serializability (rejecting NaN/Inf)."""
    assert_matches_typeddict(payload, IrrigationOverviewPayload, label=label)
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded.startswith("{")


async def _setup_tent(
    hass: HomeAssistant,
    *,
    name: str = "Irrigation Unit Tent",
    initial_phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    leak_sensor: str | None = "binary_sensor.iw_leak",
    leak_state: str | None = "off",
    reservoir_sensor: str | None = "binary_sensor.iw_res_empty",
    reservoir_state: str | None = "off",
    include_second_zone: bool = True,
) -> MockConfigEntry:
    """Create and set up a growbox entry with configurable irrigation safety sensors."""
    hass.states.async_set("sensor.iw_temp", "24.5")
    hass.states.async_set("sensor.iw_rh", "52.0")
    hass.states.async_set("switch.iw_z1_pump", "off")
    hass.states.async_set("switch.iw_z2_valve", "off")
    hass.states.async_set("sensor.iw_z1_vwc", "45.0")
    hass.states.async_set("sensor.iw_z1_ec", "1.6")
    hass.states.async_set("sensor.iw_z1_ph", "6.0")
    hass.states.async_set("sensor.iw_z1_wtemp", "20.0")
    if leak_sensor is not None and leak_state is not None:
        hass.states.async_set(leak_sensor, leak_state)
    if reservoir_sensor is not None and reservoir_state is not None:
        hass.states.async_set(reservoir_sensor, reservoir_state)

    z1_data: dict[str, object] = {
        CONF_ZONE_NAME: "Coco Zone",
        CONF_IRRIGATION_ACTUATOR: "switch.iw_z1_pump",
        CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL.value,
        CONF_IRRIGATION_MODE: IrrigationMode.MOISTURE_AUTOPILOT.value,
        CONF_SOIL_MOISTURE_SENSOR: "sensor.iw_z1_vwc",
        CONF_EC_SENSOR: "sensor.iw_z1_ec",
        CONF_PH_SENSOR: "sensor.iw_z1_ph",
        CONF_WATER_TEMP_SENSOR: "sensor.iw_z1_wtemp",
        CONF_PULSE_SECONDS: 15.0,
        CONF_MAX_PULSE_WATCHDOG_SECONDS: 60.0,
        CONF_DAILY_MAX_SECONDS: 180.0,
    }
    if reservoir_sensor is not None:
        z1_data[CONF_RESERVOIR_EMPTY_SENSOR] = reservoir_sensor

    subentries: list[dict[str, object]] = [
        {
            "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
            "title": "Coco Zone",
            "unique_id": "iw_z1",
            "data": z1_data,
        }
    ]
    if include_second_zone:
        subentries.append(
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Soil Zone",
                "unique_id": "iw_z2",
                "data": {
                    CONF_ZONE_NAME: "Soil Zone",
                    CONF_IRRIGATION_ACTUATOR: "switch.iw_z2_valve",
                    CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
                    CONF_IRRIGATION_MODE: IrrigationMode.INTERVAL.value,
                    CONF_INTERVAL_HOURS: 12.0,
                    CONF_PULSE_SECONDS: 20.0,
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: 60.0,
                    CONF_DAILY_MAX_SECONDS: 180.0,
                },
            }
        )

    options: dict[str, object] = {}
    if leak_sensor is not None:
        options[CONF_LEAK_SENSOR] = leak_sensor

    entry = make_growbox_entry(
        name=name,
        temp_sensors=("sensor.iw_temp",),
        humidity_sensors=("sensor.iw_rh",),
        initial_phase=initial_phase.value,
        operating_mode=operating_mode.value,
        options=options,
        subentries_data=subentries,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_locked_statuses_match_canonical_engine_definitions() -> None:
    """Verify widget lockout set matches engine lockout specs and all ``locked_*`` enum values."""
    expected_from_enum = frozenset(
        status for status in IrrigationZoneStatus if status.value.startswith("locked_")
    )
    # LOCKED_FIRE is derived from the growbox fire latch rather than persisted in zone _LOCKOUT_SPECS.
    assert _LOCKED_STATUSES == frozenset(_LOCKOUT_SPECS) | {IrrigationZoneStatus.LOCKED_FIRE}
    assert _LOCKED_STATUSES == expected_from_enum


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        (IrrigationZoneStatus.LOCKED_FIRE, "error"),
        (IrrigationZoneStatus.LOCKED_LEAK, "error"),
        (IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR, "error"),
        (IrrigationZoneStatus.LOCKED_DAILY_CAP, "error"),
        (IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG, "error"),
        (IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE, "error"),
        (IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE, "warning"),
        (IrrigationZoneStatus.SENSOR_UNAVAILABLE, "warning"),
        (IrrigationZoneStatus.PULSING, "active"),
        (IrrigationZoneStatus.MANUAL_PULSE, "active"),
        (IrrigationZoneStatus.SOAKING, "info"),
        (IrrigationZoneStatus.DARK_WINDOW_BLOCKED, "info"),
        (IrrigationZoneStatus.STANDBY, "info"),
        (IrrigationZoneStatus.IDLE, "ok"),
    ],
)
def test_status_severity_covers_all_statuses(status: IrrigationZoneStatus, expected: str) -> None:
    """Verify every ``IrrigationZoneStatus`` enum value maps to its expected widget severity."""
    assert _status_severity(status) == expected


def test_numeric_sanitization_and_timestamp_helpers() -> None:
    """Verify finite-number coercion, -0.0 normalization, bounds, and UTC formatting."""
    assert _finite_float(12) == 12.0
    neg_zero = _finite_float(-0.0)
    assert neg_zero is not None and _is_positive_zero(neg_zero)
    for bad in (None, True, False, "12.0", float("nan"), float("inf"), float("-inf")):
        assert _finite_float(bad) is None

    assert _non_negative_finite(5.5) == 5.5
    for non_pos in (-5.0, -0.0, 0.0, None, True, float("nan"), float("inf"), float("-inf")):
        res = _non_negative_finite(non_pos)
        assert _is_positive_zero(res)

    assert _is_positive_zero(_round1(-0.04))
    assert _round1(12.36) == 12.4

    assert _safe_non_negative_int(3) == 3
    assert _safe_non_negative_int(0) == 0
    assert _safe_non_negative_int(-2) == 0
    assert _safe_non_negative_int(True) == 0
    assert _safe_non_negative_int("3") == 0

    assert _sanitize_vwc_pct(45.56) == 45.6
    vwc_zero = _sanitize_vwc_pct(-0.0)
    assert vwc_zero is not None and _is_positive_zero(vwc_zero)
    assert _sanitize_vwc_pct(100.0) == 100.0
    for invalid_vwc in (None, True, -0.1, 100.1, float("nan"), float("inf"), float("-inf")):
        assert _sanitize_vwc_pct(invalid_vwc) is None

    assert _normalize_band(1.0, 2.0, fallback_low=0.4, fallback_high=3.2) == (1.0, 2.0)
    assert _normalize_band(3.0, 1.0, fallback_low=0.4, fallback_high=3.2) == (1.0, 3.0)
    assert _normalize_band(float("nan"), 2.5, fallback_low=0.4, fallback_high=3.2) == (0.4, 2.5)
    assert _normalize_band(0.8, float("inf"), fallback_low=0.4, fallback_high=3.2) == (0.8, 3.2)
    neg_band = _normalize_band(-0.0, -0.0, fallback_low=0.4, fallback_high=3.2)
    assert _is_positive_zero(neg_band[0]) and _is_positive_zero(neg_band[1])

    assert _format_utc_iso(None) is None
    assert _format_utc_iso(datetime(2026, 6, 15, 10, 0, 0)) == "2026-06-15T10:00:00+00:00"
    plus_two = datetime(2026, 6, 15, 12, 0, 0, tzinfo=timezone(timedelta(hours=2)))
    assert _format_utc_iso(plus_two) == "2026-06-15T10:00:00+00:00"

    assert _is_positive_zero(_compute_daily_budget_pct(0.0, 180.0))
    assert _is_positive_zero(_compute_daily_budget_pct(20.0, 0.0))
    assert _compute_daily_budget_pct(90.0, 180.0) == 50.0
    assert _compute_daily_budget_pct(225.0, 180.0) == 125.0
    assert _compute_daily_budget_pct(1e308, 0.1) == 100.0


def test_metric_reading_advisor_mode_label_and_pulse_end_edge_cases() -> None:
    """Verify metric readings, advisor text, mode labels, and pulse-end overflow guards."""
    assert (
        _build_metric_reading(
            configured_sensor="   ",
            entity_id="sensor.res_ec",
            value=1.5,
            min_val=0.4,
            max_val=3.2,
            default_min=DEFAULT_MIN_EC_MS_CM,
            default_max=DEFAULT_MAX_EC_MS_CM,
            unit="mS/cm",
            decimals=2,
        )
        is None
    )
    fallback_metric = _build_metric_reading(
        configured_sensor="  sensor.raw_ec  ",
        entity_id="   ",
        value=float("nan"),
        min_val=float("nan"),
        max_val=float("inf"),
        default_min=DEFAULT_MIN_EC_MS_CM,
        default_max=DEFAULT_MAX_EC_MS_CM,
        unit="mS/cm",
        decimals=2,
    )
    assert fallback_metric == {
        "value": None,
        "min": DEFAULT_MIN_EC_MS_CM,
        "max": DEFAULT_MAX_EC_MS_CM,
        "unit": "mS/cm",
        "status": "unavailable",
        "entity_id": "sensor.raw_ec",
    }
    neg_zero_metric = _build_metric_reading(
        configured_sensor="sensor.raw_ec",
        entity_id="sensor.kc_ec",
        value=-0.004,
        min_val=0.0,
        max_val=3.2,
        default_min=DEFAULT_MIN_EC_MS_CM,
        default_max=DEFAULT_MAX_EC_MS_CM,
        unit="mS/cm",
        decimals=2,
    )
    assert neg_zero_metric is not None
    assert neg_zero_metric["value"] is not None and _is_positive_zero(neg_zero_metric["value"])
    assert neg_zero_metric["status"] == "ok"
    assert neg_zero_metric["entity_id"] == "sensor.kc_ec"

    irr_labels_en = t_section("en", "backend_widgets.irrigation")
    irr_labels_de = t_section("de", "backend_widgets.irrigation")
    assert (
        _format_advisor_recommendation(
            irr_labels=irr_labels_en,
            reason_key="dryback_reached",
            pulse_seconds=0.2,
            fallback="ignored",
        )
        == "Irrigate for 1 s (dryback target reached)"
    )
    assert (
        _format_advisor_recommendation(
            irr_labels=irr_labels_en,
            reason_key="custom_reason",
            pulse_seconds=8.4,
            fallback=None,
        )
        == "Irrigate for 8 s (custom_reason)"
    )
    for bad_pulse in (None, 0.0, -5.0, float("nan"), float("inf"), True):
        assert (
            _format_advisor_recommendation(
                irr_labels=irr_labels_en,
                reason_key="dryback_reached",
                pulse_seconds=bad_pulse,
                fallback="  Custom fallback  ",
            )
            == "Custom fallback"
        )
    assert (
        _format_advisor_recommendation(
            irr_labels=irr_labels_en,
            reason_key="   ",
            pulse_seconds=10.0,
            fallback="   ",
        )
        is None
    )

    cfg_moist = IrrigationZoneConfig(
        zone_id="z",
        name="Z",
        actuator_id="switch.p",
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
    )
    assert _format_mode_label(cfg_moist, irr_labels=irr_labels_en, language="en") == "Pulse & soak"
    cfg_int_whole = replace(cfg_moist, mode=IrrigationMode.INTERVAL, interval_hours=12.0)
    assert (
        _format_mode_label(cfg_int_whole, irr_labels=irr_labels_en, language="en")
        == "Interval (12h)"
    )
    cfg_int_frac = replace(cfg_moist, mode=IrrigationMode.INTERVAL, interval_hours=12.5)
    assert (
        _format_mode_label(cfg_int_frac, irr_labels=irr_labels_de, language="de")
        == "Intervall (12,5\u00a0Std.)"
    )
    for bad_hours in (0.0, -3.0, float("nan"), float("inf")):
        cfg_bad = replace(cfg_moist, mode=IrrigationMode.INTERVAL, interval_hours=bad_hours)
        assert (
            _format_mode_label(cfg_bad, irr_labels=irr_labels_en, language="en") == "Interval (24h)"
        )

    assert (
        _resolve_pulse_end_iso(
            status=IrrigationZoneStatus.IDLE,
            z_state=IrrigationZonePersistentState(),
            next_trans=datetime(2026, 6, 15, 10, 0, tzinfo=UTC),
            safe_pulse_s=15.0,
        )
        is None
    )
    assert (
        _resolve_pulse_end_iso(
            status=IrrigationZoneStatus.PULSING,
            z_state=IrrigationZonePersistentState(),
            next_trans=datetime(2026, 6, 15, 12, 0, tzinfo=timezone(timedelta(hours=2))),
            safe_pulse_s=15.0,
        )
        == "2026-06-15T10:00:00+00:00"
    )
    assert (
        _resolve_pulse_end_iso(
            status=IrrigationZoneStatus.PULSING,
            z_state=IrrigationZonePersistentState(pulse_started_at=None),
            next_trans=None,
            safe_pulse_s=15.0,
        )
        is None
    )
    assert (
        _resolve_pulse_end_iso(
            status=IrrigationZoneStatus.MANUAL_PULSE,
            z_state=IrrigationZonePersistentState(
                pulse_started_at=datetime(2026, 6, 15, 10, 0, 0),
                pulse_target_seconds=float("nan"),
            ),
            next_trans=None,
            safe_pulse_s=20.0,
        )
        == "2026-06-15T10:00:20+00:00"
    )
    assert (
        _resolve_pulse_end_iso(
            status=IrrigationZoneStatus.PULSING,
            z_state=IrrigationZonePersistentState(
                pulse_started_at=datetime(2026, 6, 15, 10, 0, 0, tzinfo=UTC),
                pulse_target_seconds=1e15,
            ),
            next_trans=None,
            safe_pulse_s=15.0,
        )
        is None
    )


async def test_compute_next_interval_iso_edge_and_overflow_cases(hass: HomeAssistant) -> None:
    """Verify interval forecast handles invalid intervals, cold boot, offsets, and overflows."""
    entry = await _setup_tent(hass)
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    now_utc = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)

    for bad_hours in (0.0, -2.0, float("nan"), float("inf")):
        assert (
            _compute_next_interval_iso(
                now_utc=now_utc,
                last_watered_utc=now_utc,
                interval_hours=bad_hours,
                substrate=SubstrateType.STANDARD_SOIL,
                coord_data=None,
            )
            is None
        )

    # Cold boot (coord_data=None) normalizes naive/offset datetimes and clamps past candidates to now
    assert (
        _compute_next_interval_iso(
            now_utc=datetime(2026, 6, 15, 10, 0, 0),
            last_watered_utc=datetime(2026, 6, 15, 5, 0, 0),
            interval_hours=2.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=None,
        )
        == "2026-06-15T10:00:00+00:00"
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=1e9,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=None,
        )
        is None
    )

    # Active photoperiod path with explicit coord vs snapshot fallback and dark-shift overflow
    base_day = datetime(2026, 6, 15, 0, 0, tzinfo=dt_util.get_default_time_zone())
    snap_12h = replace(
        coord.data,
        snapshot=replace(
            coord.data.snapshot,
            config=replace(coord.data.snapshot.config, lights_on_time=time(6, 0)),
            targets=replace(coord.data.snapshot.targets, hours_on=12.0, lock_light_off=False),
        ),
    )
    assert (
        _compute_next_interval_iso(
            now_utc=dt_util.as_utc(base_day.replace(hour=8)),
            last_watered_utc=dt_util.as_utc(base_day.replace(hour=9)),
            interval_hours=1.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_12h,
            coord=None,
        )
        == dt_util.as_utc(base_day.replace(hour=10)).isoformat()
    )
    with_coord = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=8)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=9)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
        coord=coord,
    )
    assert with_coord is not None and with_coord.endswith("+00:00")

    # Dark-period shift past datetime.max overflows inside engine helper and degrades to None
    year_max_evening = datetime(9999, 12, 31, 22, 0, tzinfo=UTC)
    assert (
        _compute_next_interval_iso(
            now_utc=year_max_evening,
            last_watered_utc=year_max_evening,
            interval_hours=1.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_12h,
            coord=None,
        )
        is None
    )


async def test_lockout_condition_active_aligns_with_entry_runs_live_sensors(
    hass: HomeAssistant,
) -> None:
    """Align ``lockout_condition_active`` and ``can_reset_lockout`` with ``entry_runs``."""
    entry = await _setup_tent(hass)
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    orig_data = coord.data
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    rt1 = orig_data.irrigation_zones[z1_sid]

    def _set_status(status: IrrigationZoneStatus) -> None:
        coord.data = replace(
            orig_data,
            irrigation_zones={
                **orig_data.irrigation_zones,
                z1_sid: IrrigationZoneRuntime(
                    config=rt1.config,
                    telemetry=rt1.telemetry,
                    result=replace(
                        rt1.result,
                        status=status,
                        state=replace(rt1.result.state, locked_status=status),
                    ),
                ),
            },
        )

    # 1) Live floor leak blocks clearing EVERY lockout type even if rt.telemetry is stale False
    hass.states.async_set("binary_sensor.iw_leak", "on")
    for lock_status in _LOCKED_STATUSES:
        _set_status(lock_status)
        payload = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
        _assert_strict_json_contract(payload, label=f"live_leak_{lock_status.value}")
        z = payload["zones"][0]
        assert z["leak_detected"] is True
        assert z["lockout_condition_active"] is True
        assert z["can_reset_lockout"] is False
        assert z["can_water_now"] is False
        assert is_irrigation_lockout_condition_active(hass, entry, z1_sid, lock_status) is True

    # 2) Offline leak sensor fails closed on LOCKED_LEAK, but does NOT block LOCKED_DAILY_CAP
    for offline_state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        hass.states.async_set("binary_sensor.iw_leak", offline_state)
        _set_status(IrrigationZoneStatus.LOCKED_LEAK)
        z_leak = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
            "zones"
        ][0]
        assert z_leak["leak_sensor_unavailable"] is True
        assert z_leak["lockout_condition_active"] is True
        assert z_leak["can_reset_lockout"] is False
        assert (
            is_irrigation_lockout_condition_active(
                hass, entry, z1_sid, IrrigationZoneStatus.LOCKED_LEAK
            )
            is True
        )

        _set_status(IrrigationZoneStatus.LOCKED_DAILY_CAP)
        z_cap = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
            "zones"
        ][0]
        assert z_cap["lockout_condition_active"] is False
        assert z_cap["can_reset_lockout"] is True
        assert (
            is_irrigation_lockout_condition_active(
                hass, entry, z1_sid, IrrigationZoneStatus.LOCKED_DAILY_CAP
            )
            is False
        )

    # 3) Drying live leak sensor unblocks LOCKED_LEAK even when prior tick telemetry was True
    hass.states.async_set("binary_sensor.iw_leak", "off")
    coord.data = replace(
        orig_data,
        irrigation_zones={
            **orig_data.irrigation_zones,
            z1_sid: IrrigationZoneRuntime(
                config=rt1.config,
                telemetry=replace(rt1.telemetry, leak_detected=True),
                result=replace(
                    rt1.result,
                    status=IrrigationZoneStatus.LOCKED_LEAK,
                    state=replace(rt1.result.state, locked_status=IrrigationZoneStatus.LOCKED_LEAK),
                ),
            ),
        },
    )
    z_dried = build_irrigation_overview_response(hass, growbox=entry.title, language="en")["zones"][
        0
    ]
    assert z_dried["leak_detected"] is False
    assert z_dried["lockout_condition_active"] is False
    assert z_dried["can_reset_lockout"] is True

    # 4) Reservoir float switch ON or offline fails closed on LOCKED_EMPTY_RESERVOIR only
    for res_state in ("on", STATE_UNAVAILABLE, STATE_UNKNOWN):
        hass.states.async_set("binary_sensor.iw_res_empty", res_state)
        _set_status(IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR)
        z_res = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
            "zones"
        ][0]
        assert z_res["reservoir_empty"] is (res_state == "on")
        assert z_res["lockout_condition_active"] is True
        assert z_res["can_reset_lockout"] is False
        assert (
            is_irrigation_lockout_condition_active(
                hass, entry, z1_sid, IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
            )
            is True
        )

        _set_status(IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE)
        z_other = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
            "zones"
        ][0]
        assert z_other["lockout_condition_active"] is False
        assert z_other["can_reset_lockout"] is True

    # Missing float switch entity also fails closed on LOCKED_EMPTY_RESERVOIR
    hass.states.async_remove("binary_sensor.iw_res_empty")
    _set_status(IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR)
    z_missing_res = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
        "zones"
    ][0]
    assert z_missing_res["lockout_condition_active"] is True
    assert z_missing_res["can_reset_lockout"] is False

    # Restoring float switch to off unblocks LOCKED_EMPTY_RESERVOIR
    hass.states.async_set("binary_sensor.iw_res_empty", "off")
    z_refilled = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
        "zones"
    ][0]
    assert z_refilled["lockout_condition_active"] is False
    assert z_refilled["can_reset_lockout"] is True


async def test_lockout_condition_active_fallback_without_configured_sensors(
    hass: HomeAssistant,
) -> None:
    """Verify telemetry-fallback lockout guards when no leak/reservoir sensors are configured."""
    entry = await _setup_tent(
        hass,
        name="Sensorless Lockout Tent",
        leak_sensor=None,
        reservoir_sensor=None,
        include_second_zone=False,
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    orig_data = coord.data
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    rt1 = orig_data.irrigation_zones[z1_sid]

    def _query(
        status: IrrigationZoneStatus,
        *,
        leak_detected: bool = False,
        leak_sensor_unavailable: bool = False,
        reservoir_empty: bool = False,
    ) -> dict[str, object]:
        coord.data = replace(
            orig_data,
            irrigation_zones={
                z1_sid: IrrigationZoneRuntime(
                    config=rt1.config,
                    telemetry=replace(
                        rt1.telemetry,
                        leak_detected=leak_detected,
                        leak_sensor_unavailable=leak_sensor_unavailable,
                        reservoir_empty=reservoir_empty,
                    ),
                    result=replace(
                        rt1.result,
                        status=status,
                        state=replace(rt1.result.state, locked_status=status),
                    ),
                )
            },
        )
        payload = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
        _assert_strict_json_contract(payload, label=f"fallback_{status.value}")
        return dict(payload["zones"][0])

    # Snapshot leak blocks any lockout (even LOCKED_DAILY_CAP)
    z_cap_leak = _query(IrrigationZoneStatus.LOCKED_DAILY_CAP, leak_detected=True)
    assert z_cap_leak["lockout_condition_active"] is True
    assert z_cap_leak["can_reset_lockout"] is False

    # Snapshot offline leak sensor fails closed on LOCKED_LEAK
    z_leak_unavail = _query(IrrigationZoneStatus.LOCKED_LEAK, leak_sensor_unavailable=True)
    assert z_leak_unavail["lockout_condition_active"] is True
    assert z_leak_unavail["can_reset_lockout"] is False

    z_leak_clear = _query(IrrigationZoneStatus.LOCKED_LEAK)
    assert z_leak_clear["lockout_condition_active"] is False
    assert z_leak_clear["can_reset_lockout"] is True

    # Snapshot empty reservoir blocks LOCKED_EMPTY_RESERVOIR; dry-run cleared allows reset
    z_res_empty = _query(IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR, reservoir_empty=True)
    assert z_res_empty["lockout_condition_active"] is True
    assert z_res_empty["can_reset_lockout"] is False

    z_res_clear = _query(IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR, reservoir_empty=False)
    assert z_res_clear["lockout_condition_active"] is False
    assert z_res_clear["can_reset_lockout"] is True

    # Other lockouts with no leak allow reset
    z_watchdog = _query(IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG)
    assert z_watchdog["lockout_condition_active"] is False
    assert z_watchdog["can_reset_lockout"] is True


async def test_can_water_now_aligns_with_coordinator_manual_gates(
    hass: HomeAssistant,
) -> None:
    """Verify ``can_water_now`` matches ``coordinator/irrigation.py`` fail-closed manual gates."""
    entry = await _setup_tent(hass, name="Manual Gates Tent")
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    orig_data = coord.data
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    rt1 = orig_data.irrigation_zones[z1_sid]

    # Healthy baseline allows manual watering
    base = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
    _assert_strict_json_contract(base, label="manual_gate_healthy")
    assert base["zones"][0]["can_water_now"] is True

    # 1) Offline reservoir float switch fails closed on can_water_now AND coordinator raises
    hass.states.async_set("binary_sensor.iw_res_empty", STATE_UNAVAILABLE)
    z_res_offline = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
        "zones"
    ][0]
    assert z_res_offline["reservoir_empty"] is False
    assert z_res_offline["can_water_now"] is False
    with pytest.raises(ServiceValidationError) as err_res:
        await coord.async_water_zone_now(z1_sid)
    assert err_res.value.translation_key == "irrigation_zone_locked_blocked"
    hass.states.async_set("binary_sensor.iw_res_empty", "off")

    # 2) Live floor leak between ticks fails closed on can_water_now AND coordinator raises
    hass.states.async_set("binary_sensor.iw_leak", "on")
    # Restore pre-tick snapshot to verify the live sensor gate even before a tick latches LOCKED_LEAK
    coord.data = orig_data
    z_live_leak = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
        "zones"
    ][0]
    assert z_live_leak["leak_detected"] is True
    assert z_live_leak["is_locked"] is False
    assert z_live_leak["lockout_condition_active"] is False
    assert z_live_leak["can_water_now"] is False
    with pytest.raises(ServiceValidationError) as err_leak:
        await coord.async_water_zone_now(z1_sid)
    assert err_leak.value.translation_key == "irrigation_zone_locked_blocked"
    hass.states.async_set("binary_sensor.iw_leak", "off")
    await hass.async_block_till_done()
    # Clear any leak lockout latched by the immediate critical-sensor listener before step 3
    await coord.async_clear_zone_lockout(z1_sid)
    await hass.async_block_till_done()
    assert coord.data is not None
    orig_data = coord.data
    rt1 = orig_data.irrigation_zones[z1_sid]

    # 3) Exhausted daily cap & sub-0.05 s rounding edge fail closed
    for runtime_s, max_s, pulse_s, watchdog_s in (
        (180.0, 180.0, 15.0, 60.0),
        (179.96, 180.0, 15.0, 60.0),
        (20.04, 20.06, 15.0, 60.0),
        (0.0, 0.0, 15.0, 60.0),
        (0.0, 180.0, 0.0, 60.0),
        (0.0, 180.0, 15.0, 0.0),
    ):
        coord.data = replace(
            orig_data,
            irrigation_zones={
                **orig_data.irrigation_zones,
                z1_sid: IrrigationZoneRuntime(
                    config=replace(
                        rt1.config,
                        daily_max_seconds=max_s,
                        pulse_seconds=pulse_s,
                        max_pulse_watchdog_seconds=watchdog_s,
                    ),
                    telemetry=rt1.telemetry,
                    result=replace(
                        rt1.result,
                        state=replace(rt1.result.state, daily_runtime_seconds=runtime_s),
                    ),
                ),
            },
        )
        z_cap = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
            "zones"
        ][0]
        assert z_cap["can_water_now"] is False

    # 4) Advisor mode blocks can_water_now
    coord.data = orig_data
    orig_mode = coord.stored_state.operating_mode
    try:
        coord.stored_state.operating_mode = OperatingMode.ADVISOR
        z_adv = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
            "zones"
        ][0]
        assert z_adv["can_water_now"] is False
    finally:
        coord.stored_state.operating_mode = orig_mode

    # 5) Locked zone with unavailable actuator keeps error severity (never downgraded to warning)
    hass.states.async_set("switch.iw_z1_pump", STATE_UNAVAILABLE)
    coord.data = replace(
        orig_data,
        irrigation_zones={
            **orig_data.irrigation_zones,
            z1_sid: IrrigationZoneRuntime(
                config=rt1.config,
                telemetry=rt1.telemetry,
                result=replace(
                    rt1.result,
                    status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                    state=replace(
                        rt1.result.state,
                        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                    ),
                ),
            ),
        },
    )
    z_locked_unavail = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
        "zones"
    ][0]
    assert z_locked_unavail["actuator_unavailable"] is True
    assert z_locked_unavail["severity"] == "error"
    assert z_locked_unavail["can_water_now"] is False
    hass.states.async_set("switch.iw_z1_pump", "off")
    coord.data = orig_data

    # 6) Composite actuator watched_entity_ids & missing/blank actuator_id helper coverage
    assert _is_actuator_unavailable(hass, coord, None) is False
    assert _is_actuator_unavailable(hass, coord, "   ") is False
    orig_adapter = coord.adapters.get("switch.iw_z1_pump")
    coord.adapters["switch.iw_z1_pump"] = SwitchedPowerAdapter(
        hass,
        actuator_id="switch.iw_z1_pump",
        role=ActuatorRole.IRRIGATION_VALVE,
        power_switch_entity_id="switch.iw_z1_mains",
        control_adapter=SwitchActuatorAdapter(
            hass,
            actuator_id="switch.iw_z1_pump",
            role=ActuatorRole.IRRIGATION_VALVE,
            entity_id="switch.iw_z1_pump",
        ),
    )
    try:
        # Missing secondary mains switch fails closed via is_missing_or_unavailable
        assert _is_actuator_unavailable(hass, coord, "switch.iw_z1_pump") is True
        z_comp = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
            "zones"
        ][0]
        assert z_comp["actuator_unavailable"] is True
        assert z_comp["severity"] == "warning"
        assert z_comp["can_water_now"] is False

        hass.states.async_set("switch.iw_z1_mains", "on")
        assert _is_actuator_unavailable(hass, coord, "switch.iw_z1_pump") is False
    finally:
        if orig_adapter is not None:
            coord.adapters["switch.iw_z1_pump"] = orig_adapter
        else:
            coord.adapters.pop("switch.iw_z1_pump", None)

    # 7) Disabled water_now button entity disables can_water_now
    ent_reg = er.async_get(hass)
    water_now_eid = base["zones"][0]["entities"]["water_now"]
    assert water_now_eid is not None
    ent_reg.async_update_entity(water_now_eid, disabled_by=er.RegistryEntryDisabler.USER)
    z_disabled_btn = build_irrigation_overview_response(hass, growbox=entry.title, language="en")[
        "zones"
    ][0]
    assert z_disabled_btn["entities"]["water_now"] is None
    assert z_disabled_btn["can_water_now"] is False


async def test_cold_boot_fallback_and_corrupt_stored_lockout(hass: HomeAssistant) -> None:
    """Verify cold-boot (``coord.data is None``) behavior with live and absent safety sensors."""
    entry = await _setup_tent(
        hass,
        name="Cold Boot Tent",
        leak_sensor=None,
        reservoir_sensor=None,
    )
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    orig_phase = coord.stored_state.active_phase
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    z2_sid = coord.irrigation_zone_subentries[1].subentry_id
    now_utc = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)

    coord.data = None
    try:
        # 1) Sensorless cold boot: idle + interval forecast + corrupt non-lockout ignored in DRYING
        coord.stored_state.irrigation_zones[z1_sid] = IrrigationZonePersistentState(
            daily_runtime_seconds=25.0,
            locked_status=IrrigationZoneStatus.IDLE,  # invalid non-lockout token
        )
        coord.stored_state.irrigation_zones[z2_sid] = IrrigationZonePersistentState(
            last_completed_watering_at=now_utc - timedelta(hours=2),
        )
        with patch(
            "custom_components.kraut_control.frontend.widgets.irrigation.dt_util.utcnow",
            return_value=now_utc,
        ):
            cold_res = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
        _assert_strict_json_contract(cold_res, label="cold_boot_sensorless")
        z1, z2 = cold_res["zones"]
        assert z1["status"] == "idle"
        assert z1["leak_detected"] is False
        assert z1["leak_sensor_unavailable"] is False
        assert z1["reservoir_empty"] is False
        assert z1["vwc_unavailable"] is True
        assert z2["next_interval_at_iso"] == (now_utc + timedelta(hours=10)).isoformat()

        # Corrupt non-lockout token must not mask DRYING standby status
        coord.stored_state.active_phase = GrowthPhase.DRYING
        drying_res = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
        assert drying_res["zones"][0]["status"] == "standby"

        # Valid persisted lockout survives cold boot
        coord.stored_state.irrigation_zones[z1_sid] = IrrigationZonePersistentState(
            locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
        )
        locked_cold = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
        _assert_strict_json_contract(locked_cold, label="cold_boot_locked")
        assert locked_cold["zones"][0]["status"] == "locked_daily_cap"
        assert locked_cold["zones"][0]["is_locked"] is True
        assert locked_cold["zones"][0]["can_reset_lockout"] is True
        assert locked_cold["zones"][0]["can_water_now"] is False
    finally:
        coord.stored_state.active_phase = orig_phase
        coord.data = orig_data


async def test_non_finite_corrupt_runtime_and_soak_pulsing_contract(
    hass: HomeAssistant,
) -> None:
    """Verify non-finite telemetry/config, overflow budgets, naive timestamps, & soaking edges."""
    entry = await _setup_tent(hass, name="Sanitization Tent", include_second_zone=False)
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    orig_data = coord.data
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    rt1 = orig_data.irrigation_zones[z1_sid]

    # 1) Corrupt NaN/Inf/-0.0/overflow runtime values still emit valid strict JSON
    corrupt_rt = IrrigationZoneRuntime(
        config=replace(
            rt1.config,
            name="   ",
            pulse_seconds=float("nan"),
            max_pulse_watchdog_seconds=float("inf"),
            daily_max_seconds=0.1,
            min_ec_ms_cm=float("nan"),
            max_ec_ms_cm=float("inf"),
            min_ph=7.0,
            max_ph=5.5,
            min_water_temp_c=-0.0,
            max_water_temp_c=float("nan"),
            custom_vwc_low_pct=float("nan"),
            custom_vwc_high_pct=float("inf"),
        ),
        telemetry=replace(
            rt1.telemetry,
            soil_moisture_vwc_pct=float("nan"),
            ec_ms_cm=float("inf"),
            ph=-0.0,
            water_temp_c=float("-inf"),
        ),
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.SOAKING,
            target_vwc_band=RangeBand(low=-0.04, high=-0.01),
            next_transition_utc=None,
            advisor_reason_key="dryback_reached",
            advisor_pulse_seconds=float("inf"),
            advisor_recommendation="   ",
            state=replace(
                rt1.result.state,
                daily_runtime_seconds=1e308,
                soak_until=None,
                last_completed_watering_at=datetime(2026, 6, 15, 9, 30, 0),
                pulses_in_current_cycle=-4,
            ),
        ),
    )
    coord.data = replace(orig_data, irrigation_zones={z1_sid: corrupt_rt})
    sanitized = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
    _assert_strict_json_contract(sanitized, label="corrupt_non_finite_runtime")
    z = sanitized["zones"][0]
    assert z["name"] == "Coco Zone"  # falls back from blank cfg.name to sub.title
    assert z["vwc_pct"] is None
    assert z["vwc_unavailable"] is True
    assert _is_positive_zero(z["target_vwc_band"][0]) and _is_positive_zero(z["target_vwc_band"][1])
    assert z["custom_vwc_override"] is False
    assert _is_positive_zero(z["pulse_seconds"])
    assert _is_positive_zero(z["effective_pulse_seconds"])
    assert z["daily_budget_pct"] == 100.0
    assert z["pulses_in_cycle"] == 0
    assert z["advisor_recommendation"] is None
    assert z["soak_until_iso"] is None
    assert z["last_watered_iso"] == "2026-06-15T09:30:00+00:00"
    assert z["can_water_now"] is False
    assert z["ec"] is not None and z["ec"]["status"] == "unavailable"
    assert z["ph"] is not None and z["ph"]["min"] == 5.5 and z["ph"]["max"] == 7.0
    assert z["ph"]["value"] is not None and _is_positive_zero(z["ph"]["value"])
    assert z["water_temp"] is not None and z["water_temp"]["status"] == "unavailable"

    # 2) Soaking with explicit next_transition_utc and Pulsing without start/transition
    soak_with_next = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.SOAKING,
            next_transition_utc=datetime(2026, 6, 15, 13, 0, tzinfo=timezone(timedelta(hours=2))),
            state=replace(rt1.result.state, soak_until=None),
        ),
    )
    coord.data = replace(orig_data, irrigation_zones={z1_sid: soak_with_next})
    soak_payload = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
    _assert_strict_json_contract(soak_payload, label="soaking_with_next_transition")
    assert soak_payload["zones"][0]["soak_until_iso"] == "2026-06-15T11:00:00+00:00"

    # 3) Resolve via entity_id and verify not-found payload contract
    status_eid = soak_payload["zones"][0]["entities"]["status"]
    assert status_eid is not None
    by_eid = build_irrigation_overview_response(hass, entity_id=status_eid, language="de")
    _assert_strict_json_contract(by_eid, label="resolve_by_entity_id")
    assert by_eid["found"] is True
    assert by_eid["language"] == "de"

    not_found = build_irrigation_overview_response(hass, growbox="No Such Tent", language="en")
    _assert_strict_json_contract(not_found, label="not_found_payload")
    assert not_found["found"] is False
    assert not_found["zones"] == []

    # Restore original data and ensure missing subentry in coord.data.irrigation_zones works
    coord.data = replace(orig_data, irrigation_zones={})
    missing_rt = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
    _assert_strict_json_contract(missing_rt, label="missing_zone_runtime")
    assert missing_rt["zones"][0]["status"] == "idle"
    assert missing_rt["zones"][0]["vwc_pct"] is None
    coord.data = orig_data


async def test_serialize_zone_actuator_excluded_and_custom_vwc_override(
    hass: HomeAssistant,
) -> None:
    """Verify actuator exclusion, custom VWC override, and missing subentry fallback."""
    hass.states.async_set("sensor.iw_c_temp", "24.0")
    hass.states.async_set("sensor.iw_c_rh", "50.0")
    hass.states.async_set("sensor.iw_c_vwc", "40.0")
    hass.states.async_set("switch.iw_c_pump", "off")
    entry = make_growbox_entry(
        name="Custom Exclusion Tent",
        temp_sensors=("sensor.iw_c_temp",),
        humidity_sensors=("sensor.iw_c_rh",),
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Custom Zone",
                "unique_id": "iw_custom_z",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Custom Zone",
                        CONF_IRRIGATION_ACTUATOR: "switch.iw_c_pump",
                        CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
                        CONF_IRRIGATION_MODE: IrrigationMode.MOISTURE_AUTOPILOT.value,
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.iw_c_vwc",
                        CONF_CUSTOM_VWC_LOW_PCT: 28.0,
                        CONF_CUSTOM_VWC_HIGH_PCT: 44.0,
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    coord.override_tracker.set_exclusion("switch.iw_c_pump", None)
    try:
        payload = build_irrigation_overview_response(hass, growbox=entry.title, language="en")
        _assert_strict_json_contract(payload, label="excluded_custom_vwc")
        z = payload["zones"][0]
        assert z["target_vwc_band"] == (28.0, 44.0)
        assert z["custom_vwc_override"] is True
        assert z["actuator_excluded"] is True
        assert z["severity"] == "warning"
        assert z["can_water_now"] is False
    finally:
        coord.override_tracker.clear_exclusion("switch.iw_c_pump")
