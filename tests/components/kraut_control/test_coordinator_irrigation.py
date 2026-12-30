"""Unit tests for coordinator irrigation evaluation, config parsing, rollover, and actions."""

from __future__ import annotations

import asyncio
import json
import math
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from types import MappingProxyType
from typing import Any
from unittest.mock import AsyncMock

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.adapters import ManualOverrideTracker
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
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import irrigation as irr_mod
from custom_components.kraut_control.coordinator.irrigation import (
    IrrigationZoneRuntime,
    async_clear_zone_lockout,
    async_water_zone_now,
    evaluate_all_irrigation_zones,
    irrigation_zone_config_from_subentry,
    rollover_daily_budget_if_needed,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    GrowthPhase,
    IrrigationMode,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    OperatingMode,
    PersistentCounters,
    PhotoperiodWindow,
    SubstrateType,
    resolve_effective_targets,
)
from custom_components.kraut_control.identifiers import entry_display_name
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.telemetry import read_binary

from ._helpers import make_growbox_entry

_STRINGS_PATH = (
    Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control" / "strings.json"
)


class _StubAdapter:
    """Minimal deterministic hardware adapter stub for irrigation coordinator tests."""

    def __init__(
        self,
        actuator_id: str,
        *,
        watched_entity_ids: tuple[str, ...] | None = None,
        is_on: bool = False,
        power_w: float | None = None,
    ) -> None:
        self.actuator_id = actuator_id
        self.watched_entity_ids = (
            watched_entity_ids if watched_entity_ids is not None else (actuator_id,)
        )
        self._is_on = is_on
        self._power_w = power_w
        self.last_snapshot_now_utc: datetime | None = None

    def read_snapshot(self, *, now_utc: datetime | None = None) -> ActuatorStateSnapshot:
        self.last_snapshot_now_utc = now_utc
        return ActuatorStateSnapshot(
            actuator_id=self.actuator_id,
            role=ActuatorRole.IRRIGATION_VALVE,
            is_on=self._is_on,
            power_w=self._power_w,
        )


class _FakeCoordinator:
    """Minimal coordinator harness matching the attributes accessed by coordinator.irrigation."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        name: str = "Irrigation Tent",
        options: dict[str, Any] | None = None,
        subentries_data: list[dict[str, Any]] | None = None,
        stored_state: StoredGrowboxState | None = None,
        adapters: dict[str, _StubAdapter] | None = None,
    ) -> None:
        self.hass = hass
        self.entry = make_growbox_entry(
            name=name,
            options=options or {},
            subentries_data=subentries_data or [],
        )
        self.stored_state = stored_state if stored_state is not None else StoredGrowboxState()
        self.adapters: dict[str, _StubAdapter] = dict(adapters or {})
        self.override_tracker = ManualOverrideTracker(hass)
        self.tick_lock = asyncio.Lock()
        self.store = _FakeStore()
        self.async_refresh = AsyncMock()

    def is_fire_shutdown_active(self) -> bool:
        return bool(
            self.stored_state.fire_shutdown is not None and self.stored_state.fire_shutdown.active
        )

    @property
    def irrigation_zone_subentries(self) -> tuple[ConfigSubentry, ...]:
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
        )

    def growbox_display_name(self) -> str:
        return entry_display_name(self.entry)

    def is_live_leak_detected(self) -> bool:
        leak_eid = self.entry.options.get(CONF_LEAK_SENSOR)
        return (
            isinstance(leak_eid, str)
            and bool(leak_eid.strip())
            and read_binary(self.hass, leak_eid)
        )


class _FakeStore:
    """Minimal async store spy supporting optional failure injection."""

    def __init__(self) -> None:
        self.save_calls: list[StoredGrowboxState] = []
        self.fail_with: BaseException | None = None

    async def async_save(self, state: StoredGrowboxState) -> None:
        if self.fail_with is not None:
            raise self.fail_with
        self.save_calls.append(state)


def _midday_window() -> PhotoperiodWindow:
    return PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=180.0,
        minutes_until_transition=420.0,
        in_pre_dark_purge=False,
    )


def _zone_subentry(
    data: dict[str, Any],
    *,
    title: str = "Zone Title",
    subentry_id: str | None = None,
) -> ConfigSubentry:
    sub = ConfigSubentry(
        data=MappingProxyType(data),
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title=title,
        unique_id=f"irr:{subentry_id or title}",
    )
    if subentry_id is not None:
        object.__setattr__(sub, "subentry_id", subentry_id)
    return sub


def _zone_spec(
    subentry_id: str,
    *,
    zone_name: Any = "Bed 1",
    title: str = "Bed 1 Title",
    actuator_id: Any = "valve.bed_1",
    mode: str = IRRIGATION_MODE_INTERVAL,
    substrate: str = SubstrateType.STANDARD_SOIL.value,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    data: dict[str, Any] = {
        CONF_ZONE_NAME: zone_name,
        CONF_IRRIGATION_ACTUATOR: actuator_id,
        CONF_SUBSTRATE_TYPE: substrate,
        CONF_IRRIGATION_MODE: mode,
        CONF_INTERVAL_HOURS: 24.0,
        CONF_PULSE_SECONDS: 20.0,
        CONF_MAX_PULSE_WATCHDOG_SECONDS: 60.0,
        CONF_DAILY_MAX_SECONDS: 180.0,
    }
    if extra:
        data.update(extra)
    return {
        "subentry_id": subentry_id,
        "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
        "title": title,
        "unique_id": f"irrigation_zone:{subentry_id}",
        "data": data,
    }


def _set_state_with_age(
    hass: HomeAssistant,
    entity_id: str,
    value: str,
    *,
    now_utc: datetime,
    age_seconds: float,
    attributes: dict[str, Any] | None = None,
) -> None:
    """Set an HA state and backdate its last_reported/last_updated timestamps."""
    hass.states.async_set(entity_id, value, attributes or {})
    state = hass.states.get(entity_id)
    assert state is not None
    ts = now_utc - timedelta(seconds=age_seconds)
    object.__setattr__(state, "last_reported", ts)
    object.__setattr__(state, "last_updated", ts)


def test_public_exports() -> None:
    """Module exposes an explicit, complete __all__ tuple."""
    assert set(irr_mod.__all__) == {
        "IrrigationZoneRuntime",
        "async_clear_zone_lockout",
        "async_water_zone_now",
        "evaluate_all_irrigation_zones",
        "irrigation_zone_config_from_subentry",
        "rollover_daily_budget_if_needed",
    }


def test_rollover_daily_budget_monotonicity_and_corrupt_dates(hass: HomeAssistant) -> None:
    """Rollover rejects invalid/past dates, resets runtime monotonically, and preserves lockouts."""
    last_watered = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        daily_budget_date="2026-06-16",
        counters=PersistentCounters(daily_irrigation_seconds=(("z1", 120.0),)),
        irrigation_zones={
            "z1": IrrigationZonePersistentState(
                daily_runtime_seconds=120.0,
                locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                last_completed_watering_at=last_watered,
            ),
        },
    )
    coord = _FakeCoordinator(hass, stored_state=state)

    # Malformed / non-ASCII / invalid calendar today_iso strings must be rejected without mutation.
    for bad_today in ("", "2026-6-17", "2026/06/17", "2026-02-30", "٢٠٢٦-٠٦-١٧", "invalid"):
        assert rollover_daily_budget_if_needed(coord, bad_today) is False  # type: ignore[arg-type]
    assert state.daily_budget_date == "2026-06-16"
    assert state.irrigation_zones["z1"].daily_runtime_seconds == 120.0

    # Same-day and backward clock jumps do not reset daily runtime.
    assert rollover_daily_budget_if_needed(coord, "2026-06-16") is False  # type: ignore[arg-type]
    assert rollover_daily_budget_if_needed(coord, "2026-06-15") is False  # type: ignore[arg-type]
    assert state.irrigation_zones["z1"].daily_runtime_seconds == 120.0

    # Forward rollover resets counters & zone daily_runtime_seconds while keeping latched lockouts.
    assert rollover_daily_budget_if_needed(coord, "2026-06-17") is True  # type: ignore[arg-type]
    assert state.daily_budget_date == "2026-06-17"
    assert state.counters.daily_irrigation_seconds == ()
    assert state.irrigation_zones["z1"].daily_runtime_seconds == 0.0
    assert state.irrigation_zones["z1"].locked_status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    assert state.irrigation_zones["z1"].last_completed_watering_at == last_watered

    # Corrupt stored daily_budget_date (even lexicographically > today) recovers cleanly.
    state.daily_budget_date = "not-a-valid-date"
    state.irrigation_zones["z1"] = replace(state.irrigation_zones["z1"], daily_runtime_seconds=45.0)
    assert rollover_daily_budget_if_needed(coord, "2026-06-17") is True  # type: ignore[arg-type]
    assert state.daily_budget_date == "2026-06-17"
    assert state.irrigation_zones["z1"].daily_runtime_seconds == 0.0

    # Unset daily_budget_date with empty irrigation_zones still rolls over cleanly.
    empty_coord = _FakeCoordinator(hass, stored_state=StoredGrowboxState(daily_budget_date=None))
    assert rollover_daily_budget_if_needed(empty_coord, "2026-06-18") is True  # type: ignore[arg-type]
    assert empty_coord.stored_state.daily_budget_date == "2026-06-18"


def test_irrigation_zone_config_from_subentry_sanitization_and_bounds() -> None:
    """Zone config parsing handles names, enums, non-finite/bool/-0.0/negative/inverted bounds."""
    # 1) Valid config with enum instances, whitespace-padded strings, and custom VWC band.
    valid_sub = _zone_subentry(
        {
            CONF_ZONE_NAME: "  Coco Drip  ",
            CONF_IRRIGATION_ACTUATOR: "  valve.coco  ",
            CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL,
            CONF_IRRIGATION_MODE: " MOISTURE_AUTOPILOT ",
            CONF_INTERVAL_HOURS: "12.5",
            CONF_PULSE_SECONDS: 15,
            CONF_MAX_PULSE_WATCHDOG_SECONDS: 45.0,
            CONF_DAILY_MAX_SECONDS: 180.0,
            CONF_CUSTOM_VWC_LOW_PCT: 28.0,
            CONF_CUSTOM_VWC_HIGH_PCT: 44.0,
        },
        title="Fallback Title",
        subentry_id="z_valid",
    )
    cfg = irrigation_zone_config_from_subentry(valid_sub)
    assert cfg.zone_id == "z_valid"
    assert cfg.name == "Coco Drip"
    assert cfg.actuator_id == "valve.coco"
    assert cfg.substrate is SubstrateType.COCO_ROCKWOOL
    assert cfg.mode is IrrigationMode.MOISTURE_AUTOPILOT
    assert cfg.interval_hours == 12.5
    assert cfg.pulse_seconds == 15.0
    assert cfg.max_pulse_watchdog_seconds == 45.0
    assert cfg.daily_max_seconds == 180.0
    assert cfg.custom_vwc_low_pct == 28.0
    assert cfg.custom_vwc_high_pct == 44.0

    # 2) Name fallbacks (None/blank -> sub.title -> subentry_id) and invalid actuator/enums.
    title_fallback_sub = _zone_subentry(
        {
            CONF_ZONE_NAME: None,
            CONF_IRRIGATION_ACTUATOR: None,
            CONF_SUBSTRATE_TYPE: "   ",
            CONF_IRRIGATION_MODE: 42,
        },
        title="  Title Bed  ",
        subentry_id="z_title",
    )
    cfg_title = irrigation_zone_config_from_subentry(title_fallback_sub)
    assert cfg_title.name == "Title Bed"
    assert cfg_title.actuator_id == ""
    assert cfg_title.substrate is SubstrateType.STANDARD_SOIL
    assert cfg_title.mode is IrrigationMode.INTERVAL

    id_fallback_sub = _zone_subentry(
        {
            CONF_ZONE_NAME: "   ",
            CONF_IRRIGATION_ACTUATOR: "   ",
            CONF_SUBSTRATE_TYPE: "unknown_substrate",
            CONF_IRRIGATION_MODE: True,
        },
        title="   ",
        subentry_id="z_id_only",
    )
    cfg_id = irrigation_zone_config_from_subentry(id_fallback_sub)
    assert cfg_id.name == "z_id_only"
    assert cfg_id.actuator_id == ""
    assert cfg_id.substrate is SubstrateType.STANDARD_SOIL
    assert cfg_id.mode is IrrigationMode.INTERVAL

    # 3) Non-finite, bool, and huge values: defaults for invalid, capped for overflow safety.
    bad_nums_sub = _zone_subentry(
        {
            CONF_INTERVAL_HOURS: True,
            CONF_PULSE_SECONDS: float("nan"),
            CONF_MAX_PULSE_WATCHDOG_SECONDS: float("inf"),
            CONF_DAILY_MAX_SECONDS: False,
        },
        subentry_id="z_bad_nums",
    )
    cfg_bad = irrigation_zone_config_from_subentry(bad_nums_sub)
    assert cfg_bad.interval_hours == float(DEFAULT_INTERVAL_HOURS)
    assert cfg_bad.pulse_seconds == float(DEFAULT_PULSE_SECONDS)
    assert cfg_bad.max_pulse_watchdog_seconds == float(DEFAULT_MAX_PULSE_WATCHDOG_SECONDS)
    assert cfg_bad.daily_max_seconds == float(DEFAULT_DAILY_MAX_SECONDS)

    # 4) Negative & -0.0 bounds: interval falls back to default; durations fail-closed at +0.0.
    neg_sub = _zone_subentry(
        {
            CONF_INTERVAL_HOURS: -4.0,
            CONF_PULSE_SECONDS: -0.0,
            CONF_MAX_PULSE_WATCHDOG_SECONDS: -30.0,
            CONF_DAILY_MAX_SECONDS: -60.0,
        },
        subentry_id="z_neg",
    )
    cfg_neg = irrigation_zone_config_from_subentry(neg_sub)
    assert cfg_neg.interval_hours == float(DEFAULT_INTERVAL_HOURS)
    assert cfg_neg.pulse_seconds == 0.0 and math.copysign(1.0, cfg_neg.pulse_seconds) == 1.0
    assert cfg_neg.max_pulse_watchdog_seconds == 0.0
    assert cfg_neg.daily_max_seconds == 0.0

    # Zero interval_hours also falls back (never turns interval mode into every-tick watering),
    # and huge finite values clamp below timedelta overflow limits.
    zero_and_huge_sub = _zone_subentry(
        {
            CONF_INTERVAL_HOURS: 0.0,
            CONF_PULSE_SECONDS: 1e9,
            CONF_MAX_PULSE_WATCHDOG_SECONDS: 1e9,
            CONF_DAILY_MAX_SECONDS: 1e9,
        },
        subentry_id="z_huge",
    )
    cfg_huge = irrigation_zone_config_from_subentry(zero_and_huge_sub)
    assert cfg_huge.interval_hours == float(DEFAULT_INTERVAL_HOURS)
    assert cfg_huge.pulse_seconds == 86_400.0
    assert cfg_huge.max_pulse_watchdog_seconds == 86_400.0
    assert cfg_huge.daily_max_seconds == 86_400.0

    huge_interval_sub = _zone_subentry({CONF_INTERVAL_HOURS: 1e9}, subentry_id="z_huge_int")
    assert irrigation_zone_config_from_subentry(huge_interval_sub).interval_hours == 8760.0

    # 5) Invalid, partial, inverted, narrow, bool, or out-of-range custom VWC -> (None, None).
    for bad_low, bad_high in (
        (None, None),
        (30.0, None),
        (None, 50.0),
        (60.0, 35.0),  # inverted
        (40.0, 42.9),  # span < 3.0%
        (4.9, 40.0),  # below min 5.0%
        (40.0, 95.1),  # above max 95.0%
        (-5.0, 40.0),
        (-0.0, 40.0),
        (True, 50.0),
        (float("nan"), 50.0),
        (30.0, float("inf")),
    ):
        sub = _zone_subentry(
            {
                CONF_CUSTOM_VWC_LOW_PCT: bad_low,
                CONF_CUSTOM_VWC_HIGH_PCT: bad_high,
            },
            subentry_id="z_vwc",
        )
        parsed = irrigation_zone_config_from_subentry(sub)
        assert (parsed.custom_vwc_low_pct, parsed.custom_vwc_high_pct) == (None, None)


def test_evaluate_all_irrigation_zones_staleness_plausibility_and_multi_zone_wakeup(
    hass: HomeAssistant,
) -> None:
    """Verify staleness checks, physical bounds on VWC/EC/pH/water temp/power, and wakeup min."""
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 0) Empty zone list returns ({}, None) immediately.
    empty_coord = _FakeCoordinator(hass)
    assert evaluate_all_irrigation_zones(
        empty_coord,  # type: ignore[arg-type]
        now_utc=now_utc,
        dt_seconds=30.0,
        targets=targets,
        photoperiod=_midday_window(),
        tent_leak_detected=False,
    ) == ({}, None)

    # 1) Fresh telemetry with °F water temp, valid bounds, and multiple zones for wakeup ordering.
    _set_state_with_age(hass, "sensor.z1_vwc", "30.0", now_utc=now_utc, age_seconds=60.0)
    _set_state_with_age(hass, "sensor.z1_ec", "1.8", now_utc=now_utc, age_seconds=60.0)
    _set_state_with_age(hass, "sensor.z1_ph", "6.1", now_utc=now_utc, age_seconds=60.0)
    _set_state_with_age(
        hass,
        "sensor.z1_wtemp",
        "68.0",
        now_utc=now_utc,
        age_seconds=60.0,
        attributes={"unit_of_measurement": "°F"},
    )
    hass.states.async_set("binary_sensor.z1_empty", "off")
    hass.states.async_set("binary_sensor.tent_leak", "off")

    coord = _FakeCoordinator(
        hass,
        options={CONF_LEAK_SENSOR: "binary_sensor.tent_leak"},
        subentries_data=[
            _zone_spec(
                "z_slow",
                zone_name="Slow Zone",
                actuator_id="valve.slow",
                mode=IRRIGATION_MODE_INTERVAL,
                extra={CONF_PULSE_SECONDS: 25.0},
            ),
            _zone_spec(
                "z_fast",
                zone_name="Fast Zone",
                actuator_id="valve.fast",
                mode=IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                substrate=SubstrateType.COCO_ROCKWOOL.value,
                extra={
                    CONF_PULSE_SECONDS: 10.0,
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.z1_vwc",
                    CONF_EC_SENSOR: "sensor.z1_ec",
                    CONF_PH_SENSOR: "sensor.z1_ph",
                    CONF_WATER_TEMP_SENSOR: "sensor.z1_wtemp",
                    CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.z1_empty",
                },
            ),
            _zone_spec(
                "z_later",
                zone_name="Later Zone",
                actuator_id="valve.later",
                mode=IRRIGATION_MODE_INTERVAL,
                extra={CONF_PULSE_SECONDS: 40.0},
            ),
            _zone_spec(
                "z_idle",
                zone_name="Idle Zone",
                actuator_id="",
                mode=IRRIGATION_MODE_INTERVAL,
                extra={CONF_PULSE_SECONDS: 15.0},
            ),
        ],
        stored_state=StoredGrowboxState(
            irrigation_zones={
                "z_idle": IrrigationZonePersistentState(
                    last_completed_watering_at=now_utc - timedelta(hours=1),
                )
            }
        ),
        adapters={
            "valve.fast": _StubAdapter("valve.fast", is_on=True, power_w=14.5),
            "valve.later": _StubAdapter("valve.later", is_on=False, power_w=-0.0),
        },
    )

    # Pass a non-UTC offset datetime to verify UTC normalization throughout.
    plus_two = datetime(2026, 6, 15, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    runtimes, earliest = evaluate_all_irrigation_zones(
        coord,  # type: ignore[arg-type]
        now_utc=plus_two,
        dt_seconds=30.0,
        targets=targets,
        photoperiod=_midday_window(),
        tent_leak_detected=False,
    )
    assert isinstance(runtimes["z_fast"], IrrigationZoneRuntime)
    assert coord.adapters["valve.fast"].last_snapshot_now_utc == now_utc
    assert runtimes["z_fast"].telemetry.soil_moisture_vwc_pct == 30.0
    assert runtimes["z_fast"].telemetry.ec_ms_cm == 1.8
    assert runtimes["z_fast"].telemetry.ph == 6.1
    assert runtimes["z_fast"].telemetry.water_temp_c == pytest.approx(20.0)
    assert runtimes["z_fast"].telemetry.actuator_is_on is True
    assert runtimes["z_fast"].telemetry.pump_power_w == 14.5
    assert runtimes["z_later"].telemetry.pump_power_w == 0.0
    assert math.copysign(1.0, runtimes["z_later"].telemetry.pump_power_w) == 1.0
    assert runtimes["z_idle"].telemetry.actuator_is_on is False
    assert runtimes["z_idle"].telemetry.pump_power_w is None
    assert runtimes["z_idle"].result.next_transition_utc is None
    # Earliest wakeup must come from z_fast (10s), beating z_slow (25s) and z_later (40s).
    assert earliest == now_utc + timedelta(seconds=10)

    # 2) Frozen (stale) reservoir & VWC sensors must all be rejected as None.
    stale_age = DEFAULT_SENSOR_STALENESS_SECONDS + 120.0
    for eid, val in (
        ("sensor.z1_vwc", "30.0"),
        ("sensor.z1_ec", "4.5"),
        ("sensor.z1_ph", "8.5"),
        ("sensor.z1_wtemp", "32.0"),
    ):
        _set_state_with_age(hass, eid, val, now_utc=now_utc, age_seconds=stale_age)

    stale_coord = _FakeCoordinator(
        hass,
        subentries_data=[
            _zone_spec(
                "z_stale",
                actuator_id="valve.stale",
                mode=IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                extra={
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.z1_vwc",
                    CONF_EC_SENSOR: "sensor.z1_ec",
                    CONF_PH_SENSOR: "sensor.z1_ph",
                    CONF_WATER_TEMP_SENSOR: "sensor.z1_wtemp",
                },
            )
        ],
    )
    # Naive now_utc also normalizes cleanly to UTC for staleness comparisons.
    stale_runtimes, _ = evaluate_all_irrigation_zones(
        stale_coord,  # type: ignore[arg-type]
        now_utc=datetime(2026, 6, 15, 12, 0),
        dt_seconds=30.0,
        targets=targets,
        photoperiod=_midday_window(),
        tent_leak_detected=False,
    )
    st_tel = stale_runtimes["z_stale"].telemetry
    assert st_tel.soil_moisture_vwc_pct is None
    assert st_tel.ec_ms_cm is None
    assert st_tel.ph is None
    assert st_tel.water_temp_c is None
    assert stale_runtimes["z_stale"].result.status is IrrigationZoneStatus.SENSOR_UNAVAILABLE
    assert stale_runtimes["z_stale"].result.nutrient_drift_detected is False

    # 3) Physically implausible fresh readings (out-of-range VWC, negative EC, pH < 0 or > 14,
    #    implausible water temp, negative/NaN pump power) must be discarded as None.
    implausible_cases = [
        ("-0.5", "-0.1", "-0.2", "-50.0", -5.0),
        ("101.0", "-10.0", "14.5", "95.0", float("nan")),
    ]
    for vwc_s, ec_s, ph_s, wt_s, bad_power in implausible_cases:
        _set_state_with_age(hass, "sensor.z1_vwc", vwc_s, now_utc=now_utc, age_seconds=10.0)
        _set_state_with_age(hass, "sensor.z1_ec", ec_s, now_utc=now_utc, age_seconds=10.0)
        _set_state_with_age(hass, "sensor.z1_ph", ph_s, now_utc=now_utc, age_seconds=10.0)
        _set_state_with_age(hass, "sensor.z1_wtemp", wt_s, now_utc=now_utc, age_seconds=10.0)
        bad_coord = _FakeCoordinator(
            hass,
            subentries_data=[
                _zone_spec(
                    "z_bad",
                    actuator_id="valve.bad",
                    mode=IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                    extra={
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.z1_vwc",
                        CONF_EC_SENSOR: "sensor.z1_ec",
                        CONF_PH_SENSOR: "sensor.z1_ph",
                        CONF_WATER_TEMP_SENSOR: "sensor.z1_wtemp",
                    },
                )
            ],
            adapters={"valve.bad": _StubAdapter("valve.bad", is_on=True, power_w=bad_power)},
        )
        bad_runtimes, _ = evaluate_all_irrigation_zones(
            bad_coord,  # type: ignore[arg-type]
            now_utc=now_utc,
            dt_seconds=10.0,
            targets=targets,
            photoperiod=_midday_window(),
            tent_leak_detected=False,
        )
        tel = bad_runtimes["z_bad"].telemetry
        assert tel.soil_moisture_vwc_pct is None
        assert tel.ec_ms_cm is None
        assert tel.ph is None
        assert tel.water_temp_c is None
        assert tel.pump_power_w is None
        assert bad_runtimes["z_bad"].result.nutrient_drift_detected is False
        assert bad_runtimes["z_bad"].result.status is IrrigationZoneStatus.SENSOR_UNAVAILABLE

    # 4) Exact boundary values (0.0 / 100.0 / 14.0 / -0.0) are accepted and drop -0.0 sign.
    for vwc_s, ec_s, ph_s, exp_vwc, exp_ec, exp_ph in (
        ("-0.0", "-0.0", "-0.0", 0.0, 0.0, 0.0),
        ("100.0", "0.0", "14.0", 100.0, 0.0, 14.0),
    ):
        _set_state_with_age(hass, "sensor.z1_vwc", vwc_s, now_utc=now_utc, age_seconds=5.0)
        _set_state_with_age(hass, "sensor.z1_ec", ec_s, now_utc=now_utc, age_seconds=5.0)
        _set_state_with_age(hass, "sensor.z1_ph", ph_s, now_utc=now_utc, age_seconds=5.0)
        edge_coord = _FakeCoordinator(
            hass,
            subentries_data=[
                _zone_spec(
                    "z_edge",
                    actuator_id="valve.edge",
                    extra={
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.z1_vwc",
                        CONF_EC_SENSOR: "sensor.z1_ec",
                        CONF_PH_SENSOR: "sensor.z1_ph",
                    },
                )
            ],
        )
        edge_rts, _ = evaluate_all_irrigation_zones(
            edge_coord,  # type: ignore[arg-type]
            now_utc=now_utc,
            dt_seconds=10.0,
            targets=targets,
            photoperiod=_midday_window(),
            tent_leak_detected=False,
        )
        edge_tel = edge_rts["z_edge"].telemetry
        assert edge_tel.soil_moisture_vwc_pct == exp_vwc
        assert math.copysign(1.0, edge_tel.soil_moisture_vwc_pct) == 1.0
        assert edge_tel.ec_ms_cm == exp_ec
        assert math.copysign(1.0, edge_tel.ec_ms_cm) == 1.0
        assert edge_tel.ph == exp_ph
        assert math.copysign(1.0, edge_tel.ph) == 1.0


def test_evaluate_all_irrigation_zones_safety_and_advisor_mode(hass: HomeAssistant) -> None:
    """Verify leak/unavailable leak propagation, dry-run power lockout, and Advisor read-only."""
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    hass.states.async_set("binary_sensor.leak_u", "unavailable")
    hass.states.async_set("sensor.adv_vwc", "28.0")

    # Unavailable configured leak sensor triggers LEAK_SENSOR_UNAVAILABLE fail-safe.
    coord_unavail = _FakeCoordinator(
        hass,
        options={CONF_LEAK_SENSOR: "binary_sensor.leak_u"},
        subentries_data=[_zone_spec("z_leak_u", actuator_id="valve.z1")],
    )
    rts_unavail, _ = evaluate_all_irrigation_zones(
        coord_unavail,  # type: ignore[arg-type]
        now_utc=now_utc,
        dt_seconds=30.0,
        targets=targets,
        photoperiod=_midday_window(),
        tent_leak_detected=False,
    )
    assert rts_unavail["z_leak_u"].telemetry.leak_sensor_unavailable is True
    assert rts_unavail["z_leak_u"].result.status is IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE
    assert rts_unavail["z_leak_u"].result.command.turn_on is False

    # Low pump wattage (< 3 W after 5 s) latches LOCKED_EMPTY_RESERVOIR through coordinator glue.
    coord_dry = _FakeCoordinator(
        hass,
        subentries_data=[_zone_spec("z_dry", actuator_id="valve.dry")],
        stored_state=StoredGrowboxState(
            irrigation_zones={
                "z_dry": IrrigationZonePersistentState(
                    pulse_started_at=now_utc - timedelta(seconds=8),
                    pulse_target_seconds=20.0,
                )
            }
        ),
        adapters={"valve.dry": _StubAdapter("valve.dry", is_on=True, power_w=0.5)},
    )
    rts_dry, _ = evaluate_all_irrigation_zones(
        coord_dry,  # type: ignore[arg-type]
        now_utc=now_utc,
        dt_seconds=8.0,
        targets=targets,
        photoperiod=_midday_window(),
        tent_leak_detected=False,
    )
    assert rts_dry["z_dry"].result.status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    assert rts_dry["z_dry"].result.command.turn_on is False

    # Advisor mode never switches irrigation actuators on even when soil is dry.
    hass.states.async_set("binary_sensor.leak_u", "off")
    coord_adv = _FakeCoordinator(
        hass,
        options={CONF_LEAK_SENSOR: "binary_sensor.leak_u"},
        subentries_data=[
            _zone_spec(
                "z_adv",
                actuator_id="valve.adv",
                mode=IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                substrate=SubstrateType.COCO_ROCKWOOL.value,
                extra={CONF_SOIL_MOISTURE_SENSOR: "sensor.adv_vwc"},
            )
        ],
        stored_state=StoredGrowboxState(operating_mode=OperatingMode.ADVISOR),
    )
    rts_adv, wakeup_adv = evaluate_all_irrigation_zones(
        coord_adv,  # type: ignore[arg-type]
        now_utc=now_utc,
        dt_seconds=30.0,
        targets=targets,
        photoperiod=_midday_window(),
        tent_leak_detected=False,
    )
    assert rts_adv["z_adv"].result.command.turn_on is False
    assert rts_adv["z_adv"].result.advisor_reason_key == "dryback_reached"
    assert wakeup_adv is None


async def test_async_water_zone_now_safety_gates_and_validation_errors(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify every safety gate, priority rule, and ServiceValidationError placeholder."""
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=UTC))
    today_iso = dt_util.as_local(dt_util.utcnow()).date().isoformat()
    yesterday_iso = (dt_util.as_local(dt_util.utcnow()).date() - timedelta(days=1)).isoformat()

    hass.states.async_set("binary_sensor.w_leak", "off")
    hass.states.async_set("binary_sensor.w_empty", "off")
    hass.states.async_set("valve.w_bed", "closed")
    hass.states.async_set("switch.w_mains", "on")

    coord = _FakeCoordinator(
        hass,
        name="Water Gate Tent",
        options={CONF_LEAK_SENSOR: "binary_sensor.w_leak"},
        subentries_data=[
            _zone_spec(
                "z_bed",
                zone_name=None,
                title="Fallback Bed",
                actuator_id="valve.w_bed",
                extra={CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.w_empty"},
            ),
            {
                "subentry_id": "sub_lung",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Lung Room",
                "unique_id": "lung:main",
                "data": {},
            },
            _zone_spec("z_zero_cap", zone_name="Zero Cap", extra={CONF_DAILY_MAX_SECONDS: 0.0}),
            _zone_spec("z_no_act", zone_name="No Actuator", actuator_id=""),
        ],
        stored_state=StoredGrowboxState(daily_budget_date=today_iso),
        adapters={
            "valve.w_bed": _StubAdapter(
                "valve.w_bed",
                watched_entity_ids=("valve.w_bed", "switch.w_mains"),
            )
        },
    )

    strings = json.loads(_STRINGS_PATH.read_text(encoding="utf-8"))
    exceptions_map: dict[str, dict[str, str]] = strings["exceptions"]

    def _assert_error(
        err: ServiceValidationError,
        expected_key: str,
        expected_placeholders: dict[str, str],
    ) -> None:
        assert err.translation_domain == DOMAIN
        assert err.translation_key == expected_key
        assert err.translation_placeholders == expected_placeholders
        # Verify strings.json formats cleanly with the emitted placeholders.
        formatted = exceptions_map[expected_key]["message"].format(**expected_placeholders)
        assert formatted and "{" not in formatted

    # 1) Unknown zone and non-irrigation subentry -> irrigation_zone_not_found.
    for bad_sid in ("missing_zone", "sub_lung"):
        with pytest.raises(ServiceValidationError) as err_nf:
            await async_water_zone_now(coord, bad_sid)  # type: ignore[arg-type]
        _assert_error(
            err_nf.value,
            "irrigation_zone_not_found",
            {"growbox": "Water Gate Tent", "zone": bad_sid},
        )

    # 2) Advisor mode is strictly read-only.
    coord.stored_state.operating_mode = OperatingMode.ADVISOR
    with pytest.raises(ServiceValidationError) as err_adv:
        await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    _assert_error(
        err_adv.value,
        "advisor_mode_irrigation_blocked",
        {"growbox": "Water Gate Tent"},
    )
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT

    # 3) P0 live leak takes precedence even over an already latched P2 reservoir lockout.
    coord.stored_state.irrigation_zones["z_bed"] = IrrigationZonePersistentState(
        locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    )
    hass.states.async_set("binary_sensor.w_leak", "on")
    with pytest.raises(ServiceValidationError) as err_live_leak:
        await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    _assert_error(
        err_live_leak.value,
        "irrigation_zone_locked_blocked",
        {"growbox": "Water Gate Tent", "zone": "Fallback Bed", "reason": "locked_leak"},
    )
    hass.states.async_set("binary_sensor.w_leak", "off")

    # 4) Latched lockout blocks with its canonical lockout reason.
    for latched in (
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
    ):
        coord.stored_state.irrigation_zones["z_bed"] = IrrigationZonePersistentState(
            locked_status=latched
        )
        with pytest.raises(ServiceValidationError) as err_latched:
            await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
        _assert_error(
            err_latched.value,
            "irrigation_zone_locked_blocked",
            {"growbox": "Water Gate Tent", "zone": "Fallback Bed", "reason": latched.value},
        )

    # 5) Corrupt non-lockout locked_status (e.g. IDLE) is ignored rather than blocking as "idle".
    coord.stored_state.irrigation_zones["z_bed"] = IrrigationZonePersistentState(
        locked_status=IrrigationZoneStatus.IDLE
    )

    # 6) Leak sensor unavailable -> LEAK_SENSOR_UNAVAILABLE.
    hass.states.async_set("binary_sensor.w_leak", "unavailable")
    with pytest.raises(ServiceValidationError) as err_leak_u:
        await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    _assert_error(
        err_leak_u.value,
        "irrigation_zone_locked_blocked",
        {
            "growbox": "Water Gate Tent",
            "zone": "Fallback Bed",
            "reason": "leak_sensor_unavailable",
        },
    )
    hass.states.async_set("binary_sensor.w_leak", "off")

    # 7) Exhausted same-day daily cap and 0s daily cap both refuse cleanly without latching state.
    coord.stored_state.irrigation_zones["z_bed"] = IrrigationZonePersistentState(
        daily_runtime_seconds=180.0
    )
    with pytest.raises(ServiceValidationError) as err_cap:
        await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    _assert_error(
        err_cap.value,
        "irrigation_zone_locked_blocked",
        {"growbox": "Water Gate Tent", "zone": "Fallback Bed", "reason": "locked_daily_cap"},
    )
    assert coord.stored_state.irrigation_zones["z_bed"].locked_status is None

    with pytest.raises(ServiceValidationError) as err_zero_cap:
        await async_water_zone_now(coord, "z_zero_cap")  # type: ignore[arg-type]
    _assert_error(
        err_zero_cap.value,
        "irrigation_zone_locked_blocked",
        {"growbox": "Water Gate Tent", "zone": "Zero Cap", "reason": "locked_daily_cap"},
    )

    # 8) Reservoir empty sensor active OR unavailable/unknown/missing fails closed.
    coord.stored_state.irrigation_zones["z_bed"] = IrrigationZonePersistentState()
    for bad_res in ("on", "unavailable", "unknown"):
        hass.states.async_set("binary_sensor.w_empty", bad_res)
        with pytest.raises(ServiceValidationError) as err_res:
            await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
        _assert_error(
            err_res.value,
            "irrigation_zone_locked_blocked",
            {
                "growbox": "Water Gate Tent",
                "zone": "Fallback Bed",
                "reason": "locked_empty_reservoir",
            },
        )
    hass.states.async_remove("binary_sensor.w_empty")
    with pytest.raises(ServiceValidationError) as err_res_missing:
        await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    assert err_res_missing.value.translation_key == "irrigation_zone_locked_blocked"
    hass.states.async_set("binary_sensor.w_empty", "off")

    # 9) Composite helper entity unavailable & direct actuator unavailable (no adapter).
    hass.states.async_set("switch.w_mains", "unavailable")
    with pytest.raises(ServiceValidationError) as err_mains:
        await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    _assert_error(
        err_mains.value,
        "irrigation_actuator_unavailable",
        {"growbox": "Water Gate Tent", "zone": "Fallback Bed", "entity_id": "switch.w_mains"},
    )
    hass.states.async_set("switch.w_mains", "on")

    # Direct lookup fallback when adapter is not registered yet.
    saved_adapter = coord.adapters.pop("valve.w_bed")
    hass.states.async_set("valve.w_bed", "unavailable")
    with pytest.raises(ServiceValidationError) as err_direct:
        await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    _assert_error(
        err_direct.value,
        "irrigation_actuator_unavailable",
        {"growbox": "Water Gate Tent", "zone": "Fallback Bed", "entity_id": "valve.w_bed"},
    )
    hass.states.async_set("valve.w_bed", "closed")
    coord.adapters["valve.w_bed"] = saved_adapter

    # 10) Excluded actuator -> irrigation_actuator_excluded.
    coord.override_tracker.set_exclusion("valve.w_bed", None)
    with pytest.raises(ServiceValidationError) as err_excl:
        await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    _assert_error(
        err_excl.value,
        "irrigation_actuator_excluded",
        {"growbox": "Water Gate Tent", "zone": "Fallback Bed", "entity_id": "valve.w_bed"},
    )
    coord.override_tracker.clear_exclusion("valve.w_bed")
    assert coord.store.save_calls == []
    coord.async_refresh.assert_not_awaited()

    # 11) Yesterday's exhausted budget allows manual watering (midnight rollover pending),
    #     clears active hold, saves, and refreshes (also works in Standby mode).
    coord.stored_state.operating_mode = OperatingMode.STANDBY
    coord.stored_state.daily_budget_date = yesterday_iso
    coord.stored_state.irrigation_zones["z_bed"] = IrrigationZonePersistentState(
        daily_runtime_seconds=180.0
    )
    coord.override_tracker.restore_holds({"valve.w_bed": dt_util.utcnow() + timedelta(minutes=20)})
    await async_water_zone_now(coord, "z_bed")  # type: ignore[arg-type]
    assert coord.stored_state.irrigation_zones["z_bed"].manual_pulse_requested is True
    assert "valve.w_bed" not in coord.override_tracker.active_holds()
    assert len(coord.store.save_calls) == 1
    assert coord.async_refresh.await_count == 1

    # 12) Zone without configured actuator still succeeds without crashing hold clear.
    await async_water_zone_now(coord, "z_no_act")  # type: ignore[arg-type]
    assert coord.stored_state.irrigation_zones["z_no_act"].manual_pulse_requested is True
    assert coord.async_refresh.await_count == 2


async def test_async_water_zone_now_rolls_back_on_save_failure(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Save failure in async_water_zone_now restores previous state, pops new keys, keeps holds."""
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=UTC))
    hass.states.async_set("valve.rb_1", "closed")
    hass.states.async_set("valve.rb_2", "closed")

    orig_state = IrrigationZonePersistentState(daily_runtime_seconds=30.0)
    hold_until = dt_util.utcnow() + timedelta(minutes=15)
    coord = _FakeCoordinator(
        hass,
        subentries_data=[
            _zone_spec("z_existing", actuator_id="valve.rb_1"),
            _zone_spec("z_brand_new", actuator_id="valve.rb_2"),
        ],
        stored_state=StoredGrowboxState(
            daily_budget_date=dt_util.as_local(dt_util.utcnow()).date().isoformat(),
            irrigation_zones={"z_existing": orig_state},
        ),
    )
    coord.override_tracker.restore_holds({"valve.rb_1": hold_until, "valve.rb_2": hold_until})
    coord.store.fail_with = OSError("disk full")

    # Existing zone rolls back to orig_state and keeps its manual hold.
    with pytest.raises(OSError, match="disk full"):
        await async_water_zone_now(coord, "z_existing")  # type: ignore[arg-type]
    assert coord.stored_state.irrigation_zones["z_existing"] == orig_state
    assert "valve.rb_1" in coord.override_tracker.active_holds()
    coord.async_refresh.assert_not_awaited()

    # Previously absent zone key is popped cleanly on save failure.
    with pytest.raises(OSError, match="disk full"):
        await async_water_zone_now(coord, "z_brand_new")  # type: ignore[arg-type]
    assert "z_brand_new" not in coord.stored_state.irrigation_zones
    assert "valve.rb_2" in coord.override_tracker.active_holds()
    coord.async_refresh.assert_not_awaited()

    # Task cancellation (BaseException) mid-save also rolls back state and preserves holds.
    coord.store.fail_with = asyncio.CancelledError()
    with pytest.raises(asyncio.CancelledError):
        await async_water_zone_now(coord, "z_existing")  # type: ignore[arg-type]
    assert coord.stored_state.irrigation_zones["z_existing"] == orig_state
    assert "valve.rb_1" in coord.override_tracker.active_holds()
    coord.async_refresh.assert_not_awaited()

    # TOCTOU: switching to Advisor while waiting on tick_lock rejects manual watering cleanly.
    coord.store.fail_with = None
    async with coord.tick_lock:
        pending_water = asyncio.create_task(
            async_water_zone_now(coord, "z_existing")  # type: ignore[arg-type]
        )
        await asyncio.sleep(0)
        coord.stored_state.operating_mode = OperatingMode.ADVISOR
    with pytest.raises(ServiceValidationError) as err_toctou:
        await pending_water
    assert err_toctou.value.translation_key == "advisor_mode_irrigation_blocked"
    assert coord.stored_state.irrigation_zones["z_existing"] == orig_state


async def test_async_clear_zone_lockout_gates_reset_and_save_rollback(
    hass: HomeAssistant,
) -> None:
    """Verify lockout clear active-condition checks, daily-cap reset, fallback names, & rollback."""
    hass.states.async_set("binary_sensor.c_leak", "off")
    hass.states.async_set("binary_sensor.c_empty", "off")
    last_watered = datetime(2026, 6, 15, 8, 0, tzinfo=UTC)

    coord = _FakeCoordinator(
        hass,
        name="Clear Lockout Tent",
        options={CONF_LEAK_SENSOR: "binary_sensor.c_leak"},
        subentries_data=[
            _zone_spec(
                "z_clear",
                zone_name="  Drip Zone  ",
                actuator_id="valve.c1",
                extra={CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.c_empty"},
            ),
            {
                "subentry_id": "sub_lung_other",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Lung Room",
                "unique_id": "lung:other",
                "data": {},
            },
        ],
        stored_state=StoredGrowboxState(
            irrigation_zones={
                "z_clear": IrrigationZonePersistentState(
                    daily_runtime_seconds=180.0,
                    last_completed_watering_at=last_watered,
                    locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                ),
            }
        ),
    )

    strings = json.loads(_STRINGS_PATH.read_text(encoding="utf-8"))
    lock_active_template: str = strings["exceptions"]["irrigation_lockout_condition_active"][
        "message"
    ]

    # 1) Active floor leak blocks clearing with localized placeholders for valid & non-zone IDs.
    hass.states.async_set("binary_sensor.c_leak", "on")
    with pytest.raises(ServiceValidationError) as err_leak:
        await async_clear_zone_lockout(coord, "z_clear")  # type: ignore[arg-type]
    assert err_leak.value.translation_key == "irrigation_lockout_condition_active"
    assert err_leak.value.translation_placeholders == {
        "growbox": "Clear Lockout Tent",
        "zone": "Drip Zone",
    }
    assert "{" not in lock_active_template.format(**err_leak.value.translation_placeholders)

    # Non-irrigation subentry / unknown subentry falls back to subentry_id as zone label.
    with pytest.raises(ServiceValidationError) as err_non_irr:
        await async_clear_zone_lockout(coord, "sub_lung_other")  # type: ignore[arg-type]
    assert err_non_irr.value.translation_placeholders == {
        "growbox": "Clear Lockout Tent",
        "zone": "sub_lung_other",
    }

    # 2) Unavailable leak sensor fails closed on LOCKED_LEAK.
    hass.states.async_set("binary_sensor.c_leak", "unavailable")
    with pytest.raises(ServiceValidationError) as err_leak_u:
        await async_clear_zone_lockout(coord, "z_clear")  # type: ignore[arg-type]
    assert err_leak_u.value.translation_key == "irrigation_lockout_condition_active"

    # 2b) Active or unavailable reservoir sensor fails closed on LOCKED_EMPTY_RESERVOIR.
    hass.states.async_set("binary_sensor.c_leak", "off")
    coord.stored_state.irrigation_zones["z_clear"] = IrrigationZonePersistentState(
        daily_runtime_seconds=180.0,
        last_completed_watering_at=last_watered,
        locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
    )
    for bad_res in ("on", "unavailable"):
        hass.states.async_set("binary_sensor.c_empty", bad_res)
        with pytest.raises(ServiceValidationError) as err_res_clear:
            await async_clear_zone_lockout(coord, "z_clear")  # type: ignore[arg-type]
        assert err_res_clear.value.translation_key == "irrigation_lockout_condition_active"
    hass.states.async_set("binary_sensor.c_empty", "off")
    coord.stored_state.irrigation_zones["z_clear"] = IrrigationZonePersistentState(
        daily_runtime_seconds=180.0,
        last_completed_watering_at=last_watered,
        locked_status=IrrigationZoneStatus.LOCKED_LEAK,
    )

    # 3) Save failure rolls back existing lockout state cleanly without calling async_refresh.
    latched_leak = coord.stored_state.irrigation_zones["z_clear"]
    coord.store.fail_with = RuntimeError("storage unavailable")
    with pytest.raises(RuntimeError, match="storage unavailable"):
        await async_clear_zone_lockout(coord, "z_clear")  # type: ignore[arg-type]
    assert coord.stored_state.irrigation_zones["z_clear"] == latched_leak
    coord.async_refresh.assert_not_awaited()

    # Save failure on a zone absent from stored_state pops the transient entry cleanly.
    with pytest.raises(RuntimeError, match="storage unavailable"):
        await async_clear_zone_lockout(coord, "orphan_zone")  # type: ignore[arg-type]
    assert "orphan_zone" not in coord.stored_state.irrigation_zones
    coord.async_refresh.assert_not_awaited()

    # 4) Successful clear of LOCKED_LEAK preserves daily_runtime_seconds and last_watered.
    coord.store.fail_with = None
    await async_clear_zone_lockout(coord, "z_clear")  # type: ignore[arg-type]
    cleared_leak = coord.stored_state.irrigation_zones["z_clear"]
    assert cleared_leak.locked_status is None
    assert cleared_leak.daily_runtime_seconds == 180.0
    assert cleared_leak.last_completed_watering_at == last_watered
    assert coord.async_refresh.await_count == 1

    # 5) Successful clear of LOCKED_DAILY_CAP zeroes daily_runtime_seconds.
    coord.stored_state.irrigation_zones["z_clear"] = IrrigationZonePersistentState(
        daily_runtime_seconds=185.0,
        last_completed_watering_at=last_watered,
        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
    )
    await async_clear_zone_lockout(coord, "z_clear")  # type: ignore[arg-type]
    cleared_cap = coord.stored_state.irrigation_zones["z_clear"]
    assert cleared_cap.locked_status is None
    assert cleared_cap.daily_runtime_seconds == 0.0
    assert cleared_cap.last_completed_watering_at == last_watered
    assert coord.async_refresh.await_count == 2
