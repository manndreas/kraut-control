"""Regression guards for Home Assistant Recorder and database footprint."""

from __future__ import annotations

import json
import math
from collections import Counter
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType
from typing import Any, Final, cast

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.recorder.db_schema import StateAttributes
from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import EVENT_STATE_CHANGED, MATCH_ALL
from homeassistant.core import Event, HomeAssistant, ServiceCall, State, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity import EntityDescription

from custom_components.kraut_control import PLATFORMS
from custom_components.kraut_control.binary_sensor import (
    CURING_BURP_DESCRIPTION,
    GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
    IRRIGATION_LOCKOUT_DESCRIPTION,
    IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
    LUNG_ROOM_MOLD_RISK_DESCRIPTION,
    KrautControlBinarySensor,
    KrautControlSubentryBinarySensor,
)
from custom_components.kraut_control.button import (
    BUTTON_DESCRIPTIONS,
    IRRIGATION_BUTTON_DESCRIPTIONS,
)
from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_QUIET_HOURS_ENABLED,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    DEFAULT_TICK_INTERVAL_SECONDS,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
    KrautControlCoordinator,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LungRoomArbitrationResult,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.energy_forecast import (
    EnergyForecastInputs,
    project_run_electricity_cost,
)
from custom_components.kraut_control.engine.models import (
    ActionHint,
    LimitedActuatorSummary,
    PsychrometricMetrics,
    RangeBand,
    StabilityBreakdown,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.number import (
    LUNG_ROOM_NUMBER_DESCRIPTIONS,
    NUMBER_DESCRIPTIONS,
)
from custom_components.kraut_control.persistence import LastRunSummary, RunMetadata
from custom_components.kraut_control.select import SELECT_DESCRIPTIONS
from custom_components.kraut_control.sensor import (
    CURING_SENSOR_DESCRIPTIONS,
    GROWBOX_SENSOR_DESCRIPTIONS,
    IRRIGATION_SENSOR_DESCRIPTIONS,
    LUNG_ROOM_SENSOR_DESCRIPTIONS,
    KrautControlLifetimeEnergySensor,
    KrautControlProjectedRunCostSensor,
    KrautControlRunCostSensor,
    KrautControlSensor,
    KrautControlSubentrySensor,
    _stability_write_signature,
)
from custom_components.kraut_control.switch import (
    LUNG_ROOM_SWITCH_DESCRIPTIONS,
    SWITCH_DESCRIPTIONS,
    KrautControlConfigSwitch,
)

from ._helpers import make_growbox_entry

# ---------------------------------------------------------------------------
#  Entity description tables and expected footprint budgets
# ---------------------------------------------------------------------------

_ALL_ENTITY_DESCRIPTIONS: Final[dict[str, EntityDescription]] = {
    desc.key: desc
    for desc in (
        *GROWBOX_SENSOR_DESCRIPTIONS,
        *LUNG_ROOM_SENSOR_DESCRIPTIONS,
        *CURING_SENSOR_DESCRIPTIONS,
        *IRRIGATION_SENSOR_DESCRIPTIONS,
        *GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
        LUNG_ROOM_MOLD_RISK_DESCRIPTION,
        CURING_BURP_DESCRIPTION,
        IRRIGATION_LOCKOUT_DESCRIPTION,
        IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
        *SWITCH_DESCRIPTIONS,
        *LUNG_ROOM_SWITCH_DESCRIPTIONS,
        *NUMBER_DESCRIPTIONS,
        *LUNG_ROOM_NUMBER_DESCRIPTIONS,
        *SELECT_DESCRIPTIONS,
        *BUTTON_DESCRIPTIONS,
        *IRRIGATION_BUTTON_DESCRIPTIONS,
    )
}

_ALL_SENSOR_DESCRIPTIONS: Final[dict[str, SensorEntityDescription]] = {
    desc.key: desc
    for desc in (
        *GROWBOX_SENSOR_DESCRIPTIONS,
        *LUNG_ROOM_SENSOR_DESCRIPTIONS,
        *CURING_SENSOR_DESCRIPTIONS,
        *IRRIGATION_SENSOR_DESCRIPTIONS,
    )
}

# UX-critical sensors used by live charts, canopy mold badges, Lung-Room diagnostics,
# and Grow Report Long-Term Statistics must remain enabled by default.
_MUST_STAY_ENABLED_BY_DEFAULT: Final[frozenset[str]] = frozenset(
    {
        "canopy_temperature",
        "canopy_humidity",
        "leaf_vpd",
        "dew_point",
        "dew_point_spread",
        "stability_score",
        "daily_light_integral",
        "run_energy",
        "lung_room_temperature",
        "lung_room_humidity",
        "lung_room_vpd",
        "lung_room_dew_point",
        "lung_room_absolute_humidity",
        "lung_room_moisture_delta",
        "soil_moisture",
    }
)

# Optional high-churn or expert-only entities that must stay disabled by default.
_MUST_STAY_DISABLED_BY_DEFAULT: Final[frozenset[str]] = frozenset(
    {
        "absolute_humidity",
        "carbon_filter_wear_hours",
        "manual_night_temp_drop",
        "day_leaf_temp_offset",
        "night_leaf_temp_offset",
        "sunrise_ramp_duration",
    }
)

# Exact default-enabled / default-disabled entity budgets across all 8 platforms.
# Updating these budgets requires an intentional review of Recorder impact.
_EXPECTED_MINIMAL_GROWBOX_COUNTS: Final[tuple[int, int]] = (32, 4)
_EXPECTED_FULL_REFERENCE_COUNTS: Final[tuple[int, int]] = (79, 6)

# Keys Home Assistant intentionally preserves when MATCH_ALL is in _unrecorded_attributes.
_MATCH_ALL_RECORDED_METADATA_KEYS: Final[frozenset[str]] = frozenset(
    {"device_class", "state_class", "unit_of_measurement", "friendly_name"}
)
_MAX_RECORDED_ATTRS_BYTES: Final = 256

# Budget for realistic 24-hour diurnal simulation on a full-capability reference setup
# (growbox + Lung Room + Irrigation Zone + Curing Container + Power + PPFD + CO2).
_ACTIVE_24H_STATE_WRITE_BUDGET: Final = 7_000
_ACTIVE_24H_RUN_ENERGY_COST_WRITE_BUDGET: Final = 800
_ACTIVE_24H_PROJECTED_COST_WRITE_BUDGET: Final = 350

_FROZEN_BASE: Final = "2026-06-15T12:00:00+00:00"
_BASE_DT: Final = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _recorded_attrs_for_state(state: State) -> tuple[bytes, dict[str, Any]]:
    """Serialize recorded state_attributes bytes using Home Assistant's exact Recorder logic."""
    event: Event[Any] = Event(
        EVENT_STATE_CHANGED,
        {"entity_id": state.entity_id, "old_state": None, "new_state": state},
    )
    raw = StateAttributes.shared_attrs_bytes_from_event(event, None)
    parsed = json.loads(raw.decode("utf-8"))
    assert isinstance(parsed, dict)
    return raw, parsed


async def _register_noop_services(hass: HomeAssistant) -> None:
    """Register stub hardware services needed for realistic coordinator ticks."""

    async def _noop(_call: ServiceCall) -> None:
        return None

    for domain, services in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage", "set_preset_mode")),
        ("valve", ("open_valve", "close_valve")),
    ):
        for service in services:
            if not hass.services.has_service(domain, service):
                hass.services.async_register(domain, service, _noop)


async def _setup_reference_entry(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    *,
    power_w: str = "240.0",
    ppfd_umol: str = "0.0",
    operating_mode: str = OperatingMode.AUTOPILOT.value,
    initial_phase: str = GrowthPhase.EARLY_FLOWER.value,
    lights_on_time: str = "06:00:00",
    now_iso: str = _FROZEN_BASE,
) -> tuple[str, KrautControlCoordinator]:
    """Set up a full-capability growbox + Lung Room + Irrigation + Curing reference installation."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(now_iso)
    await _register_noop_services(hass)

    hass.states.async_set("sensor.fp_tent_t", "24.5")
    hass.states.async_set("sensor.fp_tent_h", "50.0")
    hass.states.async_set("sensor.fp_tent_co2", "820")
    hass.states.async_set("sensor.fp_tent_ppfd", ppfd_umol)
    hass.states.async_set("sensor.fp_tent_power", power_w)
    hass.states.async_set("binary_sensor.fp_tent_door", "off")
    hass.states.async_set(
        "light.fp_led",
        "on",
        {"brightness": 255, "supported_color_modes": ["brightness"]},
    )
    hass.states.async_set("fan.fp_exhaust", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set("fan.fp_circ", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("sensor.fp_room_t", "21.0")
    hass.states.async_set("sensor.fp_room_h", "48.0")
    hass.states.async_set("fan.fp_room_vent", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("valve.fp_bed1", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.fp_bed1_vwc", "52.0")
    hass.states.async_set("sensor.fp_bed1_ec", "1.65")
    hass.states.async_set("sensor.fp_bed1_ph", "6.10")
    hass.states.async_set("sensor.fp_bed1_wtemp", "20.5")
    hass.states.async_set("sensor.fp_jar1_rh", "61.0")
    hass.states.async_set("sensor.fp_jar1_t", "19.8")

    entry = make_growbox_entry(
        entry_id="01KRAUTFOOTPRINTENTRY00000",
        unique_id="footprint_growbox",
        name="Footprint Tent",
        temp_sensors=("sensor.fp_tent_t",),
        humidity_sensors=("sensor.fp_tent_h",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=initial_phase,
        phase_day=21,
        grow_light="light.fp_led",
        lights_on_time=lights_on_time,
        exhaust_fan="fan.fp_exhaust",
        circulation_fans=("fan.fp_circ",),
        carbon_filter_installed=True,
        operating_mode=operating_mode,
        options={
            CONF_CO2_SENSOR: "sensor.fp_tent_co2",
            CONF_PPFD_SENSOR: "sensor.fp_tent_ppfd",
            CONF_POWER_SENSOR: "sensor.fp_tent_power",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.fp_tent_door",
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.35,
            CONF_QUIET_HOURS_ENABLED: True,
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTFPSUBLUNG0000000000",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement Room",
                "unique_id": "fp_basement_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Basement Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.fp_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.fp_room_h"],
                        CONF_ROOM_VENTILATION_ENTITY: "fan.fp_room_vent",
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                        CONF_STANDBY_RELEASE_POLICY: "release_only",
                        CONF_STANDBY_BASELINE_PRESET: "low",
                    }
                ),
            },
            {
                "subentry_id": "01KRAUTFPSUBIRR00000000000",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Main Bed",
                "unique_id": "fp_main_bed",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Main Bed",
                        CONF_IRRIGATION_ACTUATOR: "valve.fp_bed1",
                        CONF_SUBSTRATE_TYPE: "coco_rockwool",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.fp_bed1_vwc",
                        CONF_EC_SENSOR: "sensor.fp_bed1_ec",
                        CONF_PH_SENSOR: "sensor.fp_bed1_ph",
                        CONF_WATER_TEMP_SENSOR: "sensor.fp_bed1_wtemp",
                        CONF_INTERVAL_HOURS: 24,
                        CONF_PULSE_SECONDS: 12,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                        CONF_DAILY_MAX_SECONDS: 180,
                    }
                ),
            },
            {
                "subentry_id": "01KRAUTFPSUBJAR00000000000",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Cure Jar 1",
                "unique_id": "fp_cure_jar_1",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Cure Jar 1",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.fp_jar1_rh",
                        CONF_CONTAINER_TEMP_SENSOR: "sensor.fp_jar1_t",
                        CONF_BURP_ALERT_RH_PCT: 64.0,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry.entry_id, entry.runtime_data.coordinator


# ---------------------------------------------------------------------------
#  1. Default-enabled entity count & UX-safety budgets
# ---------------------------------------------------------------------------


class TestDefaultEnabledEntityBudgets:
    def test_ux_critical_and_optional_entity_defaults_match_budget(self) -> None:
        """Keep dashboard/LTS sensors enabled by default and high-churn extras disabled."""
        assert _MUST_STAY_ENABLED_BY_DEFAULT <= set(_ALL_ENTITY_DESCRIPTIONS)
        assert _MUST_STAY_DISABLED_BY_DEFAULT <= set(_ALL_ENTITY_DESCRIPTIONS)
        assert _MUST_STAY_ENABLED_BY_DEFAULT.isdisjoint(_MUST_STAY_DISABLED_BY_DEFAULT)

        for key in sorted(_MUST_STAY_ENABLED_BY_DEFAULT):
            assert _ALL_ENTITY_DESCRIPTIONS[key].entity_registry_enabled_default is True, (
                f"{key} must stay enabled by default for dashboard charts/badges and LTS"
            )
        for key in sorted(_MUST_STAY_DISABLED_BY_DEFAULT):
            assert _ALL_ENTITY_DESCRIPTIONS[key].entity_registry_enabled_default is False, (
                f"{key} must stay disabled by default to protect the Recorder database"
            )

    async def test_minimal_and_full_reference_entity_registry_budgets(
        self,
        hass: HomeAssistant,
        entity_registry: er.EntityRegistry,
        freezer: FrozenDateTimeFactory,
    ) -> None:
        """Verify exact enabled/disabled counts on minimal and full-capability setups."""
        freezer.move_to(_FROZEN_BASE)
        hass.states.async_set("sensor.min_t", "24.0")
        hass.states.async_set("sensor.min_h", "55.0")
        min_entry = make_growbox_entry(
            entry_id="01KRAUTMINFOOTPRINT0000000",
            unique_id="min_footprint",
            name="Minimal Tent",
            temp_sensors=("sensor.min_t",),
            humidity_sensors=("sensor.min_h",),
            carbon_filter_installed=False,
        )
        min_entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(min_entry.entry_id)
        await hass.async_block_till_done()
        try:
            min_regs = er.async_entries_for_config_entry(entity_registry, min_entry.entry_id)
            min_enabled = [r for r in min_regs if r.disabled_by is None]
            min_disabled = [r for r in min_regs if r.disabled_by is not None]
            assert (len(min_enabled), len(min_disabled)) == _EXPECTED_MINIMAL_GROWBOX_COUNTS
        finally:
            await hass.config_entries.async_unload(min_entry.entry_id)

        full_entry_id, _coord = await _setup_reference_entry(hass, freezer)
        try:
            full_regs = er.async_entries_for_config_entry(entity_registry, full_entry_id)
            full_enabled = [r for r in full_regs if r.disabled_by is None]
            full_disabled = [r for r in full_regs if r.disabled_by is not None]
            assert (len(full_enabled), len(full_disabled)) == _EXPECTED_FULL_REFERENCE_COUNTS

            # Confirm UX-critical sensors are enabled in the live entity registry.
            by_uid = {r.unique_id: r for r in full_regs}
            for key, sub_id in (
                ("dew_point_spread", None),
                ("stability_score", None),
                ("dew_point", None),
                ("lung_room_vpd", "01KRAUTFPSUBLUNG0000000000"),
                ("lung_room_dew_point", "01KRAUTFPSUBLUNG0000000000"),
                ("lung_room_absolute_humidity", "01KRAUTFPSUBLUNG0000000000"),
                ("lung_room_moisture_delta", "01KRAUTFPSUBLUNG0000000000"),
            ):
                uid = entity_unique_id(full_entry_id, key, subentry_id=sub_id)
                assert by_uid[uid].disabled_by is None, f"{key} must stay enabled by default"
        finally:
            await hass.config_entries.async_unload(full_entry_id)


# ---------------------------------------------------------------------------
#  2. _unrecorded_attributes coverage & recorded payload size bounds
# ---------------------------------------------------------------------------


class TestUnrecordedAttributesAndPayloadBounds:
    def test_every_sensor_binary_sensor_and_switch_class_excludes_extra_attributes(self) -> None:
        """Every sensor, binary_sensor, and switch class excludes extra attributes via MATCH_ALL."""
        guarded_classes = (
            KrautControlSensor,
            KrautControlLifetimeEnergySensor,
            KrautControlRunCostSensor,
            KrautControlProjectedRunCostSensor,
            KrautControlSubentrySensor,
            KrautControlBinarySensor,
            KrautControlSubentryBinarySensor,
            KrautControlConfigSwitch,
        )
        for cls in guarded_classes:
            assert MATCH_ALL in cls._unrecorded_attributes, (
                f"{cls.__name__} must include MATCH_ALL in _unrecorded_attributes"
            )

    async def test_live_recorded_attributes_stay_small_and_strip_volatile_payloads(
        self,
        hass: HomeAssistant,
        entity_registry: er.EntityRegistry,
        freezer: FrozenDateTimeFactory,
    ) -> None:
        """Verify HA Recorder serializes only compact metadata for all sensor/binary/switch states."""
        entry_id, coord = await _setup_reference_entry(hass, freezer)
        try:
            # Populate rich diagnostic payloads (archived run, completed forecast, faults, hints,
            # limited actuators, pre-cooling) to prove none leak into Recorder state_attributes.
            assert coord.data is not None
            now_utc = coord.data.snapshot.now_utc
            coord.stored_state.run_history.append(
                LastRunSummary(
                    finished_at=now_utc - timedelta(days=30),
                    total_days=84,
                    flower_days=56,
                    total_energy_kwh=215.4,
                    average_stability_score=93.2,
                    run_id="run-000",
                    metadata=RunMetadata(run_name="Prior Grow"),
                )
            )
            coord.stored_state.counters = PersistentCounters(
                run_started_at=now_utc - timedelta(hours=72),
                phase_started_at=now_utc - timedelta(hours=72),
                accumulated_dli_mol_m2_d=28.4,
                stability_score_ema=89.5,
                energy=EnergyCounters(
                    energy_kwh_current_run=18.0,
                    lifetime_energy_kwh=233.4,
                    phase_energy_kwh=18.0,
                    phase_energy_hours=72.0,
                    role_energy_kwh=(("grow_light", 15.0), ("exhaust_fan", 3.0)),
                ),
            )
            rich_arb = LungRoomArbitrationResult(
                all_standby=False,
                winning_growbox_id=entry_id,
                winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                effective_max_room_rh_pct=60.0,
                window_open_paused=False,
                transient_ventilation_throttled=False,
                commands=(),
                status=LungRoomStatus.COOLING,
                pre_cooling_active=True,
                pre_cooling_offset_c=2.0,
                pre_cooling_target_temp_c=19.0,
                pre_cooling_base_temp_c=21.0,
            )
            rich_data = replace(
                coord.data,
                room_arbitration=rich_arb,
                device_fault_reasons=("actuator_unavailable", "empty_tank"),
                device_fault_entities=("fan.fp_exhaust",),
                in_startup_grace=False,
                result=replace(
                    coord.data.result,
                    counters=coord.stored_state.counters,
                    limited_actuators=(
                        LimitedActuatorSummary(
                            role=ActuatorRole.EXHAUST_FAN,
                            actuator_id="exhaust_fan:fan.fp_exhaust",
                            kind="quiet_hours",
                            unconstrained_pct=85.0,
                            applied_pct=45.0,
                            relevant=True,
                        ),
                    ),
                    action_hints=(ActionHint(code="open_window_dry", severity="warning"),),
                    capacity_states=(("exhaust_fan", "at_capacity"),),
                ),
            )
            coord.async_set_updated_data(rich_data)
            await hass.async_block_till_done()

            regs = er.async_entries_for_config_entry(entity_registry, entry_id)
            checked = 0
            for reg in regs:
                if reg.disabled_by is not None or reg.domain not in (
                    "sensor",
                    "binary_sensor",
                    "switch",
                ):
                    continue
                state = hass.states.get(reg.entity_id)
                assert state is not None, f"Missing state for {reg.entity_id}"
                raw_bytes, recorded = _recorded_attrs_for_state(state)
                assert len(raw_bytes) <= _MAX_RECORDED_ATTRS_BYTES, (
                    f"Recorded attributes for {reg.entity_id} exceeded {_MAX_RECORDED_ATTRS_BYTES}B"
                    f" ({len(raw_bytes)}B): {recorded}"
                )
                assert set(recorded) <= _MATCH_ALL_RECORDED_METADATA_KEYS, (
                    f"Unexpected recorded attributes on {reg.entity_id}: "
                    f"{set(recorded) - _MATCH_ALL_RECORDED_METADATA_KEYS}"
                )
                checked += 1

            # Ensure all sensor, binary_sensor, and switch entities were inspected.
            assert checked >= 40
        finally:
            await hass.config_entries.async_unload(entry_id)


# ---------------------------------------------------------------------------
#  3. state_class, device_class & quantization hygiene guards
# ---------------------------------------------------------------------------


class TestSensorStateClassAndQuantizationGuards:
    def test_every_sensor_has_expected_state_class_and_no_free_text_states(self) -> None:
        """Classify every sensor's state_class explicitly so LTS and ENUM hygiene cannot drift."""
        enum_keys = {"status", "lung_room_status", "irrigation_status"}
        timestamp_keys = {
            "maintenance_pause_ends_at",
            "manual_hold_ends_at",
            "next_light_transition",
        }
        total_keys = {"run_energy"}
        total_increasing_keys = {
            "daily_light_integral",
            "carbon_filter_wear_hours",
            "irrigation_daily_runtime",
        }
        measurement_keys = (
            set(_ALL_SENSOR_DESCRIPTIONS)
            - enum_keys
            - timestamp_keys
            - total_keys
            - total_increasing_keys
        )

        # Verify disjointness and full coverage of all declarative sensor descriptions.
        all_buckets = (enum_keys, timestamp_keys, total_keys, total_increasing_keys)
        for bucket in all_buckets:
            assert bucket <= set(_ALL_SENSOR_DESCRIPTIONS)
        assert len(enum_keys | timestamp_keys | total_keys | total_increasing_keys) == sum(
            len(bucket) for bucket in all_buckets
        )

        for key in sorted(enum_keys):
            desc = _ALL_SENSOR_DESCRIPTIONS[key]
            assert desc.device_class is SensorDeviceClass.ENUM, key
            assert desc.state_class is None, key
            assert desc.options and len(desc.options) >= 3, key
        for key in sorted(timestamp_keys):
            desc = _ALL_SENSOR_DESCRIPTIONS[key]
            assert desc.device_class is SensorDeviceClass.TIMESTAMP, key
            assert desc.state_class is None, key
        for key in sorted(total_keys):
            desc = _ALL_SENSOR_DESCRIPTIONS[key]
            assert desc.state_class is SensorStateClass.TOTAL, key
        for key in sorted(total_increasing_keys):
            desc = _ALL_SENSOR_DESCRIPTIONS[key]
            assert desc.state_class is SensorStateClass.TOTAL_INCREASING, key
        for key in sorted(measurement_keys):
            desc = _ALL_SENSOR_DESCRIPTIONS[key]
            assert desc.state_class is SensorStateClass.MEASUREMENT, key

        # Standalone class-based energy/cost sensors follow identical LTS rules.
        life_probe = object.__new__(KrautControlLifetimeEnergySensor)
        cost_probe = object.__new__(KrautControlRunCostSensor)
        proj_probe = object.__new__(KrautControlProjectedRunCostSensor)
        assert life_probe.state_class is SensorStateClass.TOTAL_INCREASING
        assert cost_probe.state_class is SensorStateClass.TOTAL
        assert proj_probe.device_class is SensorDeviceClass.MONETARY
        assert proj_probe.state_class is None

    def test_continuous_float_sensors_quantize_sub_display_jitter(
        self,
        hass: HomeAssistant,
    ) -> None:
        """Sub-display-precision jitter produces identical native_value on every numeric sensor."""
        targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

        def _metrics(
            *,
            t_c: float,
            rh: float,
            vpd: float,
            dew: float,
            spread: float,
            ah: float,
        ) -> PsychrometricMetrics:
            return PsychrometricMetrics(
                air_temp_c=t_c,
                relative_humidity_pct=rh,
                leaf_temp_c=t_c - 1.5,
                saturation_vapor_pressure_air_kpa=3.0,
                actual_vapor_pressure_kpa=1.5,
                air_vpd_kpa=vpd,
                leaf_vpd_kpa=vpd,
                dew_point_c=dew,
                air_dew_point_spread_c=spread,
                leaf_dew_point_spread_c=spread,
                absolute_humidity_g_m3=ah,
                condensation_risk=False,
            )

        def _data_with(
            *,
            t_c: float,
            rh: float,
            vpd: float,
            dew: float,
            spread: float,
            ah: float,
            co2: float,
            room_t: float,
            room_rh: float,
            room_vpd: float,
            room_dew: float,
            room_ah: float,
            dli: float,
            akf_h: float,
            run_kwh: float,
            stab_ema: float,
            jar_rh: float,
            jar_t: float,
            irr_sec: float,
            vwc: float,
            ec: float,
            ph: float,
            wtemp: float,
        ) -> GrowboxCoordinatorData:
            gm = _metrics(t_c=t_c, rh=rh, vpd=vpd, dew=dew, spread=spread, ah=ah)
            lm = _metrics(
                t_c=room_t,
                rh=room_rh,
                vpd=room_vpd,
                dew=room_dew,
                spread=room_t - room_dew,
                ah=room_ah,
            )
            counters = PersistentCounters(
                run_started_at=_BASE_DT - timedelta(days=5),
                phase_started_at=_BASE_DT - timedelta(days=2),
                accumulated_dli_mol_m2_d=dli,
                carbon_filter_wear_hours=akf_h,
                stability_score_ema=stab_ema,
                energy=EnergyCounters(
                    energy_kwh_current_run=run_kwh,
                    lifetime_energy_kwh=100.0 + run_kwh,
                ),
            )
            irr_rt = IrrigationZoneRuntime(
                config=IrrigationZoneConfig(zone_id="z1", name="Bed 1", actuator_id="valve.z1"),
                telemetry=IrrigationZoneTelemetry(
                    soil_moisture_vwc_pct=vwc,
                    ec_ms_cm=ec,
                    ph=ph,
                    water_temp_c=wtemp,
                ),
                result=IrrigationZoneResult(
                    zone_id="z1",
                    status=IrrigationZoneStatus.IDLE,
                    command=ActuatorCommand("valve.z1", ActuatorRole.IRRIGATION_VALVE, False),
                    state=IrrigationZonePersistentState(daily_runtime_seconds=irr_sec),
                    target_vwc_band=RangeBand(35.0, 55.0),
                ),
            )
            snap = TickSnapshot(
                now_utc=_BASE_DT,
                local_time=time(12, 0),
                local_dt=_BASE_DT,
                operating_mode=OperatingMode.AUTOPILOT,
                targets=targets,
                growbox=ZoneEnvironment(ZoneKind.GROWBOX, t_c, rh, co2_ppm=co2),
                lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, room_t, room_rh),
                curing_containers=(
                    CuringContainerSnapshot(
                        container_id="jar1",
                        name="Jar 1",
                        humidity_pct=jar_rh,
                        temperature_c=jar_t,
                    ),
                ),
                config=ControllerConfig(),
            )
            res = TickResult(
                status=ControllerStatus.OPTIMAL,
                reason_key="in_corridor",
                active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                commands=(),
                safety_events=(),
                next_wakeup_utc=_BASE_DT + timedelta(seconds=30),
                counters=counters,
                growbox_metrics=gm,
                lung_room_metrics=lm,
                stability_breakdown=StabilityBreakdown(
                    instant_score=stab_ema,
                    temp_penalty=0.0,
                    vpd_penalty=0.0,
                    mold_penalty=0.0,
                    limiting_factor="optimal",
                ),
            )
            return GrowboxCoordinatorData(
                snapshot=snap,
                result=res,
                room_arbitration=None,
                irrigation_zones={"z1": irr_rt},
                sensor_degraded=False,
                in_startup_grace=False,
            )

        # Two samples separated purely by sub-display jitter (< 0.5 * 10^-precision).
        base = _data_with(
            t_c=24.510,
            rh=50.010,
            vpd=1.1211,
            dew=13.412,
            spread=11.112,
            ah=11.161,
            co2=820.1,
            room_t=21.010,
            room_rh=48.010,
            room_vpd=1.2911,
            room_dew=9.612,
            room_ah=8.781,
            dli=24.511,
            akf_h=120.112,
            run_kwh=12.3412,
            stab_ema=91.41,
            jar_rh=61.21,
            jar_t=19.81,
            irr_sec=36.1,
            vwc=48.51,
            ec=1.651,
            ph=6.101,
            wtemp=20.51,
        )
        jittered = _data_with(
            t_c=24.540,
            rh=50.040,
            vpd=1.1241,
            dew=13.442,
            spread=11.142,
            ah=11.164,
            co2=820.4,
            room_t=21.040,
            room_rh=48.040,
            room_vpd=1.2941,
            room_dew=9.642,
            room_ah=8.784,
            dli=24.514,
            akf_h=120.142,
            run_kwh=12.3441,
            stab_ema=91.44,
            jar_rh=61.24,
            jar_t=19.84,
            irr_sec=36.4,
            vwc=48.54,
            ec=1.654,
            ph=6.104,
            wtemp=20.54,
        )

        for desc in (*GROWBOX_SENSOR_DESCRIPTIONS, *LUNG_ROOM_SENSOR_DESCRIPTIONS):
            if desc.suggested_display_precision is None:
                continue
            v1 = desc.value_fn(base)
            v2 = desc.value_fn(jittered)
            assert isinstance(v1, float), desc.key
            assert v1 == v2, f"{desc.key} leaked sub-display jitter: {v1!r} != {v2!r}"
            assert round(v1, desc.suggested_display_precision) == v1, desc.key

        for c_desc in CURING_SENSOR_DESCRIPTIONS:
            assert c_desc.suggested_display_precision is not None
            v1 = c_desc.value_fn(base.snapshot.curing_containers[0])
            v2 = c_desc.value_fn(jittered.snapshot.curing_containers[0])
            assert isinstance(v1, float) and v1 == v2, c_desc.key

        for i_desc in IRRIGATION_SENSOR_DESCRIPTIONS:
            if i_desc.suggested_display_precision is None:
                continue
            v1 = i_desc.value_fn(base.irrigation_zones["z1"])
            v2 = i_desc.value_fn(jittered.irrigation_zones["z1"])
            assert isinstance(v1, float) and v1 == v2, i_desc.key

        # Standalone lifetime_energy keeps 4 decimals (0.1 Wh) for RestoreSensor fidelity on
        # sub-6 W loads while still suppressing sub-0.0001 kWh noise.
        entry = make_growbox_entry(name="Jitter Tent")
        entry.add_to_hass(hass)
        fake_coord = cast(
            KrautControlCoordinator,
            type("_FakeCoord", (), {"hass": hass, "entry": entry, "data": base})(),
        )
        life = KrautControlLifetimeEnergySensor(fake_coord)
        v_life_1 = life.native_value
        micro_kwh_data = replace(
            base,
            result=replace(
                base.result,
                counters=replace(
                    base.result.counters,
                    energy=EnergyCounters(
                        energy_kwh_current_run=12.34124,
                        lifetime_energy_kwh=112.34124,
                    ),
                ),
            ),
        )
        fake_coord.data = micro_kwh_data
        life._sync_accumulated_kwh()
        v_life_2 = life.native_value
        assert v_life_1 == v_life_2 == 112.3412


# ---------------------------------------------------------------------------
#  4. Real-HA steady-state zero-churn & 24-hour diurnal write-budget guards
# ---------------------------------------------------------------------------


def _diurnal_tick_inputs(second: int) -> tuple[float, float, float, float, float, float, float]:
    """Generate deterministic diurnal climate, power, and PPFD values at real probe resolution."""
    hour = second / 3600.0
    is_day = 6.0 <= hour < 18.0
    # Model realistic Zigbee/ESPHome/AC Infinity probe resolution (0.1 °C, 0.5% RH, 5 ppm CO2).
    tent_t = round(
        (24.5 if is_day else 20.5) + 0.8 * math.sin(2 * math.pi * (hour - 6.0) / 24.0), 1
    )
    tent_rh = (
        round(((50.0 if is_day else 53.0) - 2.5 * math.sin(2 * math.pi * (hour - 6.0) / 24.0)) * 2)
        / 2.0
    )
    room_t = round(20.5 + 0.9 * math.sin(2 * math.pi * (hour - 10.0) / 24.0), 1)
    room_rh = round((47.0 + 3.0 * math.cos(2 * math.pi * (hour - 10.0) / 24.0)) * 2) / 2.0
    co2 = (
        round(
            (
                460.0
                + (220.0 if is_day else 40.0) * max(0.0, math.sin(math.pi * (hour - 6.0) / 12.0))
            )
            / 5.0
        )
        * 5.0
    )
    power_w = 240.0 if is_day else 25.0
    ppfd = 700.0 if is_day else 0.0
    return tent_t, tent_rh, room_t, room_rh, co2, power_w, ppfd


class TestRecorderWriteBudgets:
    async def test_steady_state_and_volatile_attr_ticks_emit_zero_spurious_writes(
        self,
        hass: HomeAssistant,
        entity_registry: er.EntityRegistry,
        freezer: FrozenDateTimeFactory,
    ) -> None:
        """Steady ticks, sub-display jitter, and volatile unrecorded attr drift emit zero writes."""
        # Start in early-flower lights-off (00:00 UTC) with in-band night climate (20.0 °C / 50%)
        # and 0 W / 0 PPFD so all sensors are genuinely in steady state.
        entry_id, coord = await _setup_reference_entry(
            hass,
            freezer,
            power_w="0.0",
            ppfd_umol="0.0",
            now_iso="2026-06-15T00:00:00+00:00",
        )
        try:
            kraut_eids = {
                reg.entity_id
                for reg in er.async_entries_for_config_entry(entity_registry, entry_id)
                if reg.disabled_by is None
            }
            assert len(kraut_eids) == _EXPECTED_FULL_REFERENCE_COUNTS[0]

            # Align tent probe & light to calm in-band night state and settle initial refresh.
            hass.states.async_set("sensor.fp_tent_t", "20.0")
            hass.states.async_set("sensor.fp_tent_h", "50.0")
            hass.states.async_set("light.fp_led", "off")
            await coord.async_refresh()
            await hass.async_block_till_done()

            # 1) 1 hour of steady 30 s ticks (120 ticks, with identical mid-window probe heartbeat
            # keeping sensors fresh) -> ZERO KrautControl EVENT_STATE_CHANGED writes.
            steady_events: list[str] = []

            @callback
            def _on_steady_change(event: Event[Any]) -> None:
                eid = event.data["entity_id"]
                if eid in kraut_eids:
                    steady_events.append(eid)

            steady_probes = (
                "sensor.fp_tent_t",
                "sensor.fp_tent_h",
                "sensor.fp_tent_co2",
                "sensor.fp_tent_ppfd",
                "sensor.fp_tent_power",
                "sensor.fp_room_t",
                "sensor.fp_room_h",
                "sensor.fp_bed1_vwc",
                "sensor.fp_bed1_ec",
                "sensor.fp_bed1_ph",
                "sensor.fp_bed1_wtemp",
                "sensor.fp_jar1_rh",
                "sensor.fp_jar1_t",
            )
            unsub = hass.bus.async_listen(EVENT_STATE_CHANGED, _on_steady_change)
            try:
                for tick in range(120):
                    freezer.tick(timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS))
                    # Re-report identical probe values every 30 min so 60-min staleness never fires.
                    if tick == 60:
                        for probe_eid in steady_probes:
                            cur = hass.states.get(probe_eid)
                            assert cur is not None
                            hass.states.async_set(probe_eid, cur.state, dict(cur.attributes))
                    await coord.async_refresh()
                await hass.async_block_till_done()
            finally:
                unsub()

            assert steady_events == [], (
                f"Unexpected steady-state EVENT_STATE_CHANGED writes: {Counter(steady_events)}"
            )

            # 2) Active 24 W warmup + sub-display sensor jitter + healthy RH drift on mold binary
            # sensors + converged stability_score with drifting run_average_score.
            # With 24 W, each 30 s tick adds 0.00020 kWh (< 0.005 kWh across 10 ticks -> 0.00 kWh),
            # while role_energy_kwh (4 dec) and elapsed_hours tick on every update.
            hass.states.async_set("sensor.fp_tent_power", "24.0")
            # Warm tent slightly above night target (22.5 °C) where instant_score stays steady
            # while run_average_score drifts on every tick.
            hass.states.async_set("sensor.fp_tent_t", "20.010")
            hass.states.async_set("sensor.fp_tent_h", "50.010")
            assert coord.data is not None
            now_utc = coord.data.snapshot.now_utc
            coord.stored_state.counters = PersistentCounters(
                run_started_at=now_utc - timedelta(hours=6),
                phase_started_at=now_utc - timedelta(hours=6),
                stability_score_ema=100.0,
                run_stability_sum_hours=510.0,
                run_stability_hours=6.0,
                energy=EnergyCounters(
                    energy_kwh_current_run=1.0001,
                    lifetime_energy_kwh=1.0001,
                    role_energy_kwh=(("other", 1.0001),),
                ),
            )
            await coord.async_refresh()
            await hass.async_block_till_done()

            # Baseline refreshed; now simulate 10 ticks with sub-display jitter + drifting
            # run_average_score (85.0 -> 85.1+ while stability_score stays 100.0!).
            jitter_events: list[str] = []

            @callback
            def _on_jitter_change(event: Event[Any]) -> None:
                eid = event.data["entity_id"]
                if eid in kraut_eids:
                    jitter_events.append(eid)

            unsub_j = hass.bus.async_listen(EVENT_STATE_CHANGED, _on_jitter_change)
            try:
                for step in range(1, 11):
                    # Sub-display jitter strictly inside rounding bins (no .x5 midpoint crossings).
                    delta = 0.002 * ((step % 3) - 1)
                    hass.states.async_set("sensor.fp_tent_t", f"{20.010 + delta:.3f}")
                    hass.states.async_set("sensor.fp_tent_h", f"{50.010 + delta:.3f}")
                    hass.states.async_set("sensor.fp_tent_co2", f"{820.1 + delta * 10:.2f}")
                    hass.states.async_set("sensor.fp_room_t", f"{21.001 + delta:.3f}")
                    hass.states.async_set("sensor.fp_room_h", f"{48.001 + delta:.3f}")
                    hass.states.async_set("sensor.fp_bed1_vwc", f"{52.010 + delta:.3f}")
                    hass.states.async_set("sensor.fp_bed1_ec", f"{1.651 + delta * 0.1:.4f}")
                    hass.states.async_set("sensor.fp_bed1_ph", f"{6.101 + delta * 0.1:.4f}")
                    hass.states.async_set("sensor.fp_bed1_wtemp", f"{20.510 + delta:.3f}")
                    hass.states.async_set("sensor.fp_jar1_rh", f"{61.010 + delta:.3f}")
                    hass.states.async_set("sensor.fp_jar1_t", f"{19.810 + delta:.3f}")
                    freezer.tick(timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS))
                    await coord.async_refresh()
                await hass.async_block_till_done()
            finally:
                unsub_j()

            # Mold binary sensors, stability_score, projected cost, energy sensors, and all
            # quantized climate sensors must emit ZERO state changes under sub-display jitter
            # and drifting unrecorded attributes.
            must_be_silent = {
                "sensor.footprint_tent_climate_stability_score",
                "sensor.footprint_tent_projected_run_electricity_cost",
                "sensor.footprint_tent_run_energy",
                "sensor.footprint_tent_run_electricity_cost",
                "sensor.footprint_tent_canopy_temperature",
                "sensor.footprint_tent_canopy_humidity",
                "sensor.footprint_tent_canopy_co2",
                "sensor.footprint_tent_leaf_vpd",
                "sensor.footprint_tent_dew_point",
                "sensor.footprint_tent_leaf_dew_point_spread",
                "sensor.basement_room_temperature",
                "sensor.basement_room_humidity",
                "sensor.basement_room_air_vpd",
                "sensor.basement_room_dew_point",
                "sensor.basement_room_absolute_humidity",
                "sensor.basement_room_tent_to_room_moisture_delta",
                "sensor.cure_jar_1_humidity",
                "sensor.cure_jar_1_temperature",
                "sensor.main_bed_soil_moisture",
                "sensor.main_bed_reservoir_ec",
                "sensor.main_bed_reservoir_ph",
                "sensor.main_bed_reservoir_water_temperature",
                "binary_sensor.footprint_tent_condensation_mold_risk",
                "binary_sensor.basement_room_condensation_mold_risk",
            }
            assert must_be_silent <= kraut_eids
            noisy = Counter(eid for eid in jitter_events if eid in must_be_silent)
            assert not noisy, f"Sub-display jitter / volatile attrs caused Recorder writes: {noisy}"

            # Also verify large safe-band RH drift (46% -> 53%, well below 58% ceiling) emits
            # ZERO state changes on condensation_risk and lung_room_mold_risk!
            mold_events: list[str] = []

            @callback
            def _on_mold_change(event: Event[Any]) -> None:
                eid = event.data["entity_id"]
                if eid in (
                    "binary_sensor.footprint_tent_condensation_mold_risk",
                    "binary_sensor.basement_room_condensation_mold_risk",
                ):
                    mold_events.append(eid)

            unsub_m = hass.bus.async_listen(EVENT_STATE_CHANGED, _on_mold_change)
            try:
                for rh in (46.0, 48.0, 50.0, 52.0, 53.0):
                    hass.states.async_set("sensor.fp_tent_h", f"{rh:.1f}")
                    hass.states.async_set("sensor.fp_room_h", f"{rh:.1f}")
                    freezer.tick(timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS))
                    await coord.async_refresh()
                await hass.async_block_till_done()
            finally:
                unsub_m()

            assert mold_events == [], f"Healthy RH drift spammed mold binary sensors: {mold_events}"
        finally:
            await hass.config_entries.async_unload(entry_id)

    def test_active_24h_diurnal_simulation_stays_within_write_budget(self) -> None:
        """Realistic 24-hour active grow day stays well within the Recorder state-write budget."""
        base_dt = datetime(2026, 6, 15, 0, 0, tzinfo=UTC)
        targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
        cfg = ControllerConfig(lights_on_time=time(6, 0), lung_room_max_rh_pct=62.0)
        counters = PersistentCounters(
            run_started_at=base_dt - timedelta(days=30),
            phase_started_at=base_dt - timedelta(days=10),
            stability_score_ema=95.0,
            run_stability_sum_hours=68_400.0,
            run_stability_hours=720.0,
            energy=EnergyCounters(
                energy_kwh_current_run=95.0,
                lifetime_energy_kwh=295.0,
                phase_energy_kwh=32.0,
                phase_energy_hours=240.0,
                role_energy_kwh=(("grow_light", 80.0), ("exhaust_fan", 15.0)),
            ),
            last_tick_utc=base_dt - timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS),
        )

        previous: dict[str, object] = {}
        writes_by_group: Counter[str] = Counter()

        def _record(group: str, key: str, value: object) -> None:
            if key in previous and previous[key] != value:
                writes_by_group[group] += 1
            previous[key] = value

        sensor_by_key = {
            desc.key: desc
            for desc in (*GROWBOX_SENSOR_DESCRIPTIONS, *LUNG_ROOM_SENSOR_DESCRIPTIONS)
        }
        curing_by_key = {desc.key: desc for desc in CURING_SENSOR_DESCRIPTIONS}
        irr_by_key = {desc.key: desc for desc in IRRIGATION_SENSOR_DESCRIPTIONS}
        irr_runtime_s = 0.0

        for second in range(0, 86_400, int(DEFAULT_TICK_INTERVAL_SECONDS)):
            now_utc = base_dt + timedelta(seconds=second)
            tent_t, tent_rh, room_t, room_rh, co2, power_w, ppfd = _diurnal_tick_inputs(second)

            # Two bounded 12 s irrigation pulses during daytime (10:00 and 14:00).
            if second in (10 * 3600, 14 * 3600):
                irr_runtime_s += 12.0
            vwc = 46.0 + 4.0 * math.cos(2 * math.pi * (second / 86_400.0))
            jar_rh = 61.0 + 0.6 * math.sin(2 * math.pi * (second / 86_400.0))
            jar_t = 19.8 + 0.4 * math.sin(2 * math.pi * (second / 86_400.0))

            snap = TickSnapshot(
                now_utc=now_utc,
                local_time=now_utc.time(),
                local_dt=now_utc,
                operating_mode=OperatingMode.AUTOPILOT,
                targets=targets,
                growbox=ZoneEnvironment(
                    ZoneKind.GROWBOX,
                    tent_t,
                    tent_rh,
                    co2_ppm=co2,
                    ppfd_umol=ppfd,
                ),
                lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, room_t, room_rh),
                curing_containers=(
                    CuringContainerSnapshot(
                        "jar1", "Jar 1", humidity_pct=jar_rh, temperature_c=jar_t
                    ),
                ),
                counters=counters,
                config=cfg,
            )
            res = evaluate_tick(snap)
            # Advance energy counters deterministically for realistic 240 W day / 25 W night load.
            dt_h = DEFAULT_TICK_INTERVAL_SECONDS / 3600.0
            dkwh = (power_w * dt_h) / 1000.0
            prev_e = res.counters.energy
            new_energy = EnergyCounters(
                energy_kwh_current_run=round(prev_e.energy_kwh_current_run + dkwh, 5),
                lifetime_energy_kwh=round(prev_e.lifetime_energy_kwh + dkwh, 5),
                phase_energy_kwh=round(prev_e.phase_energy_kwh + dkwh, 5),
                phase_energy_hours=round(prev_e.phase_energy_hours + dt_h, 4),
                role_energy_kwh=(
                    (
                        "grow_light",
                        round(dict(prev_e.role_energy_kwh).get("grow_light", 0.0) + dkwh * 0.85, 5),
                    ),
                    (
                        "exhaust_fan",
                        round(
                            dict(prev_e.role_energy_kwh).get("exhaust_fan", 0.0) + dkwh * 0.15, 5
                        ),
                    ),
                ),
            )
            counters = replace(res.counters, energy=new_energy)
            res = replace(res, counters=counters)

            irr_rt = IrrigationZoneRuntime(
                config=IrrigationZoneConfig(zone_id="z1", name="Bed 1", actuator_id="valve.z1"),
                telemetry=IrrigationZoneTelemetry(
                    soil_moisture_vwc_pct=vwc,
                    ec_ms_cm=1.65,
                    ph=6.10,
                    water_temp_c=20.5,
                ),
                result=IrrigationZoneResult(
                    zone_id="z1",
                    status=IrrigationZoneStatus.IDLE,
                    command=ActuatorCommand("valve.z1", ActuatorRole.IRRIGATION_VALVE, False),
                    state=IrrigationZonePersistentState(daily_runtime_seconds=irr_runtime_s),
                    target_vwc_band=RangeBand(35.0, 55.0),
                ),
            )
            data = GrowboxCoordinatorData(
                snapshot=snap,
                result=res,
                room_arbitration=None,
                irrigation_zones={"z1": irr_rt},
                sensor_degraded=False,
                in_startup_grace=False,
            )

            for key in (
                "canopy_temperature",
                "canopy_humidity",
                "leaf_vpd",
                "dew_point",
                "dew_point_spread",
                "canopy_co2",
            ):
                _record("growbox_climate", key, sensor_by_key[key].value_fn(data))

            for key in (
                "lung_room_temperature",
                "lung_room_humidity",
                "lung_room_vpd",
                "lung_room_dew_point",
                "lung_room_absolute_humidity",
                "lung_room_moisture_delta",
            ):
                _record("lung_room_climate", key, sensor_by_key[key].value_fn(data))

            # Change-gated stability_score signature.
            stab_val = sensor_by_key["stability_score"].value_fn(data)
            fake_coord = cast(KrautControlCoordinator, type("_C", (), {"data": data})())
            _record(
                "stability_score",
                "stability_score",
                _stability_write_signature(fake_coord, stab_val),
            )

            # DLI + energy & cost sensors (quantized + change-gated projected cost;
            # lifetime_energy retains 0.0001 kWh precision for RestoreSensor sub-6 W fidelity).
            _record(
                "dli", "daily_light_integral", sensor_by_key["daily_light_integral"].value_fn(data)
            )
            _record("run_energy_and_cost", "run_energy", sensor_by_key["run_energy"].value_fn(data))
            _record(
                "lifetime_energy",
                "lifetime_energy",
                round(counters.energy.lifetime_energy_kwh, 4),
            )
            _record(
                "run_energy_and_cost",
                "run_electricity_cost",
                round(counters.energy.energy_kwh_current_run * 0.35, 2),
            )

            assert counters.run_started_at is not None
            elapsed_h = (now_utc - counters.run_started_at).total_seconds() / 3600.0
            proj = project_run_electricity_cost(
                EnergyForecastInputs(
                    current_energy_kwh=counters.energy.energy_kwh_current_run,
                    elapsed_hours=elapsed_h,
                    price_per_kwh=0.35,
                    phase=GrowthPhase.EARLY_FLOWER,
                    genetics=GeneticsType.PHOTOPERIOD,
                    phase_day=11,
                    phase_energy_kwh=counters.energy.phase_energy_kwh,
                    phase_energy_hours=counters.energy.phase_energy_hours,
                    role_energy_kwh=counters.energy.role_energy_kwh,
                )
            )
            proj_sig = (
                (
                    round(proj.projected_total_cost, 2),
                    proj.forecast_method,
                    proj.assumed_remaining_days,
                )
                if proj is not None
                else None
            )
            _record("projected_cost", "projected_run_electricity_cost", proj_sig)

            # Status ENUMs, timestamps, day counters, and quiet hours.
            _record(
                "status_and_timers",
                "status",
                (res.status.value, res.reason_key, res.active_priority.name),
            )
            _record("status_and_timers", "next_light_transition", res.next_light_transition_utc)
            _record("status_and_timers", "phase_day", sensor_by_key["phase_day"].value_fn(data))
            _record("status_and_timers", "run_day", sensor_by_key["run_day"].value_fn(data))
            quiet_active = now_utc.hour >= 22 or now_utc.hour < 7
            _record("status_and_timers", "quiet_hours_enabled", (True, quiet_active))

            # Curing & irrigation subentry sensors.
            _record(
                "curing_and_irrigation",
                "curing_jar_humidity",
                curing_by_key["curing_jar_humidity"].value_fn(snap.curing_containers[0]),
            )
            _record(
                "curing_and_irrigation",
                "curing_jar_temperature",
                curing_by_key["curing_jar_temperature"].value_fn(snap.curing_containers[0]),
            )
            _record(
                "curing_and_irrigation",
                "irrigation_daily_runtime",
                irr_by_key["irrigation_daily_runtime"].value_fn(irr_rt),
            )
            _record(
                "curing_and_irrigation",
                "soil_moisture",
                irr_by_key["soil_moisture"].value_fn(irr_rt),
            )

            # Binary alerts (change-gated mold risk stays silent when healthy).
            assert res.growbox_metrics is not None and res.lung_room_metrics is not None
            _record(
                "binary_alerts",
                "condensation_risk",
                res.growbox_metrics.condensation_risk or tent_rh > targets.effective_max_rh_pct,
            )
            _record(
                "binary_alerts",
                "lung_room_mold_risk",
                res.lung_room_metrics.condensation_risk or room_rh > cfg.lung_room_max_rh_pct,
            )

        total_writes = sum(writes_by_group.values())
        assert writes_by_group["binary_alerts"] == 0, dict(writes_by_group)
        assert writes_by_group["projected_cost"] <= _ACTIVE_24H_PROJECTED_COST_WRITE_BUDGET, dict(
            writes_by_group
        )
        assert (
            writes_by_group["run_energy_and_cost"] + writes_by_group["projected_cost"]
            <= _ACTIVE_24H_RUN_ENERGY_COST_WRITE_BUDGET
        ), dict(writes_by_group)
        assert total_writes <= _ACTIVE_24H_STATE_WRITE_BUDGET, (
            f"24h state writes ({total_writes}) exceeded budget "
            f"({_ACTIVE_24H_STATE_WRITE_BUDGET}): {dict(writes_by_group)}"
        )

    async def test_all_platforms_smoke_covered(
        self,
        hass: HomeAssistant,
        freezer: FrozenDateTimeFactory,
    ) -> None:
        """Sanity-check PLATFORMS constant includes all 8 expected domains."""
        assert len(PLATFORMS) == 8
        del hass, freezer
