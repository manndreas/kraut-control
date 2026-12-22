"""Tests for KWL WRG/ERV recovery physics & opt-in odor negative pressure."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Any

import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.adapters.composite import RoomVentilationAdapter
from custom_components.kraut_control.adapters.override import ManualOverrideTracker
from custom_components.kraut_control.const import (
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_VENTILATION_RECOVERY_TYPE,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerConfig,
    GeneticsType,
    GrowthPhase,
    LungRoomDemand,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    SharedLungRoomTargets,
    TickSnapshot,
    VentilationRecoveryType,
    ZoneEnvironment,
    ZoneKind,
    absolute_humidity_g_m3,
    arbitrate_lung_room,
    evaluate_tick,
    evaluate_ventilation_feasibility,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.psychrometrics import recovery_efficiencies
from custom_components.kraut_control.frontend.widgets import build_actuator_overview_response
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator


def test_recovery_efficiencies_and_feasibility_physics() -> None:
    """WRG/ERV compute effective post-exchanger supply and block passive summer cooling."""
    assert recovery_efficiencies(VentilationRecoveryType.NONE) == (0.0, 0.0)
    assert recovery_efficiencies(VentilationRecoveryType.HEAT_RECOVERY) == (0.88, 0.0)
    assert recovery_efficiencies(VentilationRecoveryType.ENTHALPY) == (0.82, 0.58)

    # Summer cool night: outdoor 16 °C / 60% RH vs room 24 °C / 60% RH
    none_summer = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=16.0,
        source_rh_pct=60.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.NONE,
    )
    wrg_summer = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=16.0,
        source_rh_pct=60.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    erv_summer = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=16.0,
        source_rh_pct=60.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )

    assert none_summer.can_cool_target is True
    assert none_summer.cooling_authority_exhausted is False
    # WRG & ERV without summer bypass cannot passively cool
    assert wrg_summer.can_cool_target is False
    assert wrg_summer.can_heat_target is False
    assert wrg_summer.cooling_authority_exhausted is True
    assert erv_summer.can_cool_target is False
    assert erv_summer.can_heat_target is False
    assert erv_summer.cooling_authority_exhausted is True

    # Effective temperature delta reflects 88% / 82% recovery
    assert wrg_summer.temp_delta_c == pytest.approx((16.0 + 0.88 * 8.0) - 24.0, abs=0.01)
    assert erv_summer.temp_delta_c == pytest.approx((16.0 + 0.82 * 8.0) - 24.0, abs=0.01)

    # Moisture recovery: WRG preserves full AH delta, ERV retains 58% of room moisture
    ah_out = absolute_humidity_g_m3(16.0, 60.0)
    ah_room = absolute_humidity_g_m3(24.0, 60.0)
    assert wrg_summer.absolute_humidity_delta_g_m3 == pytest.approx(ah_out - ah_room, abs=0.01)
    assert erv_summer.absolute_humidity_delta_g_m3 == pytest.approx(
        (ah_out + 0.58 * (ah_room - ah_out)) - ah_room,
        abs=0.01,
    )

    # Moderate outdoor dryness: WRG can dry, ERV's 58% moisture recovery reduces effective dAH
    # Room 21 °C / 55% RH (~10.1 g/m3) vs Outdoor 16 °C / 68% RH (~9.2 g/m3, dAH ~ -0.9 g/m3)
    wrg_mod = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=16.0,
        source_rh_pct=68.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=21.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    erv_mod = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=16.0,
        source_rh_pct=68.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=21.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    assert wrg_mod.can_dehumidify_target is True
    assert erv_mod.can_dehumidify_target is False
    assert erv_mod.drying_authority_exhausted is True


def _make_lung_tick(
    *,
    phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    tent_temp: float = 23.0,
    tent_rh: float = 60.0,
    room_temp: float = 18.0,
    room_rh: float = 59.0,
    outdoor_temp: float = 0.0,
    outdoor_rh: float = 80.0,
    recovery_type: VentilationRecoveryType = VentilationRecoveryType.NONE,
    has_heater: bool = False,
    min_room_temp: float = 18.0,
) -> TickSnapshot:
    targets = resolve_effective_targets(phase, genetics=GeneticsType.PHOTOPERIOD)
    cfg = ControllerConfig(
        lung_room_min_temp_c=min_room_temp,
        lung_room_max_rh_pct=62.0,
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=75.0,
        lung_room_ventilation_recovery_type=recovery_type,
        lung_room_has_heater=has_heater,
    )
    return TickSnapshot(
        now_utc=datetime(2026, 1, 15, 12, 0, tzinfo=UTC),
        local_time=time(13, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        config=cfg,
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=tent_temp,
            relative_humidity_pct=tent_rh,
        ),
        lung_room=ZoneEnvironment(
            zone=ZoneKind.LUNG_ROOM,
            temperature_c=room_temp,
            relative_humidity_pct=room_rh,
        ),
        outdoor=ZoneEnvironment(
            zone=ZoneKind.OUTDOOR,
            temperature_c=outdoor_temp,
            relative_humidity_pct=outdoor_rh,
        ),
        actuators=(),
        counters=PersistentCounters(),
    )


def test_controller_wrg_winter_drying_and_frost_and_summer_cooling() -> None:
    """WRG enables winter drying at 0 °C, blocks frost/unheated chill, and blocks summer cooling."""
    # 1) Winter 0 °C outdoor, room right at 18 °C min temp, tent needs drying
    res_none = evaluate_tick(
        _make_lung_tick(recovery_type=VentilationRecoveryType.NONE),
        growbox_id="box1",
    )
    res_wrg = evaluate_tick(
        _make_lung_tick(recovery_type=VentilationRecoveryType.HEAT_RECOVERY),
        growbox_id="box1",
    )
    assert res_none.lung_room_demand is not None
    assert res_wrg.lung_room_demand is not None
    # Without WRG, 0 °C outdoor air is blocked by cold_outdoor_blocked
    assert res_none.lung_room_demand.desired_ventilation_pct is None
    # With WRG (88% heat recovery), 0 °C dry outdoor air safely dries the room!
    assert res_wrg.lung_room_demand.desired_ventilation_pct == 75.0

    # 2) Deep frost (-8 °C outdoor) blocks WRG even with heat recovery — both at min_temp and
    # in a normally heated room (21 °C > 18 °C min_temp, R2-03)!
    res_frost = evaluate_tick(
        _make_lung_tick(
            outdoor_temp=-8.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            has_heater=True,
        ),
        growbox_id="box1",
    )
    assert res_frost.lung_room_demand is not None
    assert res_frost.lung_room_demand.desired_ventilation_pct is None

    res_frost_warm_room = evaluate_tick(
        _make_lung_tick(
            room_temp=21.0,
            min_room_temp=18.0,
            outdoor_temp=-10.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            has_heater=True,
        ),
        growbox_id="box1",
    )
    assert res_frost_warm_room.lung_room_demand is not None
    assert res_frost_warm_room.lung_room_demand.request_dehumidify is True
    assert res_frost_warm_room.lung_room_demand.desired_ventilation_pct is None

    # Acute P1 room_mold_breach (72% RH) still permits 100% KWL boost during frost so rooms
    # without a dedicated dehumidifier keep condensation/mold protection.
    res_frost_mold = evaluate_tick(
        _make_lung_tick(
            room_temp=21.0,
            room_rh=72.0,
            min_room_temp=18.0,
            outdoor_temp=-10.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            has_heater=True,
        ),
        growbox_id="box1",
    )
    assert res_frost_mold.lung_room_demand is not None
    assert res_frost_mold.lung_room_demand.room_mold_breach is True
    assert res_frost_mold.lung_room_demand.desired_ventilation_pct == 100.0

    # R2-07: Non-finite inputs to evaluate_ventilation_feasibility fail closed safely
    import math

    nan_feas = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=math.nan,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=21.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    assert nan_feas.can_cool_target is False
    assert nan_feas.can_dehumidify_target is False
    assert nan_feas.cooling_authority_exhausted is True
    assert nan_feas.drying_authority_exhausted is True

    # 3) Room already chilled 2 °C below min_temp (16.0 °C vs 18.0 °C) at +2 °C outdoor:
    # blocked without heater, allowed when room heater compensates minimal ventilation loss
    res_unheated = evaluate_tick(
        _make_lung_tick(
            room_temp=16.0,
            outdoor_temp=2.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            has_heater=False,
        ),
        growbox_id="box1",
    )
    res_heated = evaluate_tick(
        _make_lung_tick(
            room_temp=16.0,
            outdoor_temp=2.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            has_heater=True,
        ),
        growbox_id="box1",
    )
    assert res_unheated.lung_room_demand is not None
    assert res_unheated.lung_room_demand.desired_ventilation_pct is None
    assert res_heated.lung_room_demand is not None
    assert res_heated.lung_room_demand.desired_ventilation_pct == 75.0

    # 4) Summer cooling: hot tent/room (28 °C), cool outdoor (16 °C), VPD/RH in band
    res_cool_none = evaluate_tick(
        _make_lung_tick(
            phase=GrowthPhase.EARLY_FLOWER,
            tent_temp=29.0,
            tent_rh=54.0,
            room_temp=28.0,
            room_rh=45.0,
            outdoor_temp=16.0,
            outdoor_rh=90.0,
            recovery_type=VentilationRecoveryType.NONE,
        ),
        growbox_id="box1",
    )
    res_cool_wrg = evaluate_tick(
        _make_lung_tick(
            phase=GrowthPhase.EARLY_FLOWER,
            tent_temp=29.0,
            tent_rh=54.0,
            room_temp=28.0,
            room_rh=45.0,
            outdoor_temp=16.0,
            outdoor_rh=90.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        ),
        growbox_id="box1",
    )
    assert res_cool_none.lung_room_demand is not None
    assert res_cool_none.lung_room_demand.request_cool is True
    assert res_cool_none.lung_room_demand.desired_ventilation_pct == 75.0
    assert res_cool_wrg.lung_room_demand is not None
    assert res_cool_wrg.lung_room_demand.request_cool is True
    assert res_cool_wrg.lung_room_demand.desired_ventilation_pct is None


def test_arbiter_odor_negative_pressure_phases_and_bounds() -> None:
    """Opt-in odor negative pressure applies only in flower/drying and respects all ceilings."""
    targets = SharedLungRoomTargets(
        ventilation_id="fan.kwl_supply",
        has_separate_extract_fan=True,
        odor_negative_pressure_enabled=True,
        odor_negative_pressure_offset_pct=10.0,
    )

    # 1) Veg phase -> NOT active (preserves WRG efficiency)
    veg_res = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                min_room_ventilation_pct=20.0,
                max_room_ventilation_pct=75.0,
            )
        ],
        targets,
    )
    assert veg_res.commands == ()

    # 2) Early Flower idle -> gentle negative pressure (20% supply / 30% extract)
    flower_idle = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                min_room_ventilation_pct=20.0,
                max_room_ventilation_pct=75.0,
            )
        ],
        targets,
    )
    assert len(flower_idle.commands) == 1
    cmd = flower_idle.commands[0]
    assert cmd.level_pct == 20.0
    assert cmd.secondary_level_pct == 30.0
    assert cmd.reason_key == "arbiter_odor_negative_pressure"

    # 3) Quiet hours cap (25% ceiling) -> extract capped at 25%, supply reduced to 15%
    flower_quiet = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                min_room_ventilation_pct=20.0,
                max_room_ventilation_pct=75.0,
                quiet_hours_active=True,
                quiet_max_room_ventilation_pct=25.0,
            )
        ],
        targets,
    )
    assert flower_quiet.commands[0].level_pct == 15.0
    assert flower_quiet.commands[0].secondary_level_pct == 25.0

    # 4) Boost at max ceiling (75%) -> extract=75%, supply=65%
    flower_boost_cap = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.DRYING,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                desired_ventilation_pct=75.0,
                min_room_ventilation_pct=20.0,
                max_room_ventilation_pct=75.0,
            )
        ],
        targets,
    )
    assert flower_boost_cap.commands[0].level_pct == 65.0
    assert flower_boost_cap.commands[0].secondary_level_pct == 75.0

    # 5) P1 mold guard -> extract=100%, supply=90%
    mold_res = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                desired_ventilation_pct=100.0,
                room_mold_breach=True,
                min_room_ventilation_pct=20.0,
                max_room_ventilation_pct=75.0,
            )
        ],
        targets,
    )
    assert mold_res.commands[0].level_pct == 90.0
    assert mold_res.commands[0].secondary_level_pct == 100.0

    # 6) Humidification throttle preserves negative pressure offset (20% / 30%)
    throttle_res = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                throttle_ventilation=True,
                min_room_ventilation_pct=20.0,
                max_room_ventilation_pct=75.0,
            )
        ],
        targets,
    )
    assert throttle_res.transient_ventilation_throttled is True
    assert throttle_res.commands[0].level_pct == 20.0
    assert throttle_res.commands[0].secondary_level_pct == 30.0

    # 7) Zero ceiling in idle -> emits no command
    zero_ceiling = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                min_room_ventilation_pct=0.0,
                max_room_ventilation_pct=0.0,
            )
        ],
        targets,
    )
    assert zero_ceiling.commands == ()


async def test_room_ventilation_adapter_asymmetric_dispatch_and_convergence(
    hass: HomeAssistant,
) -> None:
    """RoomVentilationAdapter dispatches distinct supply/extract targets and checks convergence."""
    calls: list[tuple[str, str, dict[str, Any]]] = []

    async def _rec(call: Any) -> None:
        calls.append((call.domain, call.service, dict(call.data)))

    hass.services.async_register("fan", "set_percentage", _rec)
    hass.services.async_register("fan", "turn_off", _rec)
    hass.services.async_register("number", "set_value", _rec)

    hass.states.async_set(
        "fan.kwl_supply",
        STATE_ON,
        {"percentage": 20, "supported_features": FanEntityFeature.SET_SPEED},
    )
    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 20, "supported_features": FanEntityFeature.SET_SPEED},
    )

    tracker = ManualOverrideTracker(hass)
    adapter = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_supply",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_supply",
        extract_fan_entity_id="fan.kwl_extract",
        override_tracker=tracker,
    )
    now = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    asym_cmd = ActuatorCommand(
        actuator_id="fan.kwl_supply",
        role=ActuatorRole.ROOM_VENTILATION,
        turn_on=True,
        level_pct=20.0,
        secondary_level_pct=30.0,
        reason_key="arbiter_odor_negative_pressure",
    )
    # Not converged while extract is still at 20%
    assert adapter.is_converged_with(asym_cmd) is False
    res = await adapter.async_apply(asym_cmd, now_utc=now)
    assert res.dispatched is True
    assert ("fan", "set_percentage", {"entity_id": "fan.kwl_supply", "percentage": 20}) in calls
    assert ("fan", "set_percentage", {"entity_id": "fan.kwl_extract", "percentage": 30}) in calls

    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 30, "supported_features": FanEntityFeature.SET_SPEED},
    )
    assert adapter.is_converged_with(asym_cmd) is True

    # Mixed off/on: supply 0% (off), extract 10% (on)
    calls.clear()
    mixed_adapter = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_supply",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_supply",
        extract_fan_entity_id="fan.kwl_extract",
        override_tracker=ManualOverrideTracker(hass),
    )
    mixed_cmd = ActuatorCommand(
        actuator_id="fan.kwl_supply",
        role=ActuatorRole.ROOM_VENTILATION,
        turn_on=True,
        level_pct=0.0,
        secondary_level_pct=10.0,
        reason_key="arbiter_odor_negative_pressure",
    )
    res_mixed = await mixed_adapter.async_apply(mixed_cmd, now_utc=now + timedelta(minutes=10))
    assert res_mixed.dispatched is True
    assert ("fan", "turn_off", {"entity_id": "fan.kwl_supply"}) in calls
    assert ("fan", "set_percentage", {"entity_id": "fan.kwl_extract", "percentage": 10}) in calls
    hass.states.async_set("fan.kwl_supply", STATE_OFF, {"percentage": 0})
    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 10, "supported_features": FanEntityFeature.SET_SPEED},
    )
    assert mixed_adapter.is_converged_with(mixed_cmd) is True

    # Number primary + fan extract asymmetric dispatch
    calls.clear()
    hass.states.async_set("number.kwl_supply", "20", {"min": 0, "max": 100, "step": 1})
    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 20, "supported_features": FanEntityFeature.SET_SPEED},
    )
    num_adapter = RoomVentilationAdapter(
        hass,
        actuator_id="number.kwl_supply",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="number.kwl_supply",
        extract_fan_entity_id="fan.kwl_extract",
        override_tracker=ManualOverrideTracker(hass),
    )
    num_cmd = ActuatorCommand(
        actuator_id="number.kwl_supply",
        role=ActuatorRole.ROOM_VENTILATION,
        turn_on=True,
        level_pct=20.0,
        secondary_level_pct=30.0,
        reason_key="arbiter_odor_negative_pressure",
    )
    assert num_adapter.is_converged_with(num_cmd) is False
    await num_adapter.async_apply(num_cmd, now_utc=now)
    assert ("number", "set_value", {"entity_id": "number.kwl_supply", "value": 20.0}) in calls
    assert ("fan", "set_percentage", {"entity_id": "fan.kwl_extract", "percentage": 30}) in calls
    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 30, "supported_features": FanEntityFeature.SET_SPEED},
    )
    assert num_adapter.is_converged_with(num_cmd) is True


async def test_lung_room_subentry_validation_sharing_and_widgets(
    hass: HomeAssistant,
) -> None:
    """Subentry flow validates extract fan, shares recovery/odor config, and widgets show In/Out."""
    hass.states.async_set("sensor.tent_t", "24.0", {"device_class": "temperature"})
    hass.states.async_set("sensor.tent_h", "55.0", {"device_class": "humidity"})
    hass.states.async_set("sensor.room_t", "20.0", {"device_class": "temperature"})
    hass.states.async_set("sensor.room_h", "50.0", {"device_class": "humidity"})
    hass.states.async_set(
        "fan.kwl_supply",
        STATE_ON,
        {"percentage": 20, "supported_features": FanEntityFeature.SET_SPEED},
    )
    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 30, "supported_features": FanEntityFeature.SET_SPEED},
    )
    hass.states.async_set("climate.room_trv", "heat", {"hvac_modes": ["off", "heat"]})

    from ._helpers import make_growbox_entry

    entry = make_growbox_entry(
        name="Flower Tent",
        temp_sensors=("sensor.tent_t",),
        humidity_sensors=("sensor.tent_h",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        lights_on_time="06:00:00",
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    entry.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # 1) Subentry flow rejects odor_negative_pressure without room_extract_fan
    init_res = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": "user"},
    )
    err_res = await hass.config_entries.subentries.async_configure(
        init_res["flow_id"],
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_supply",
                CONF_VENTILATION_RECOVERY_TYPE: VentilationRecoveryType.HEAT_RECOVERY.value,
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
                CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: 10.0,
            },
        },
    )
    assert err_res["type"] == "form"
    assert err_res["errors"]["base"] == "extract_fan_required"

    ok_res = await hass.config_entries.subentries.async_configure(
        init_res["flow_id"],
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_supply",
                CONF_ROOM_EXTRACT_FAN: "fan.kwl_extract",
                CONF_VENTILATION_RECOVERY_TYPE: VentilationRecoveryType.HEAT_RECOVERY.value,
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
                CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: 10.0,
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_VENTILATION_PCT: 20.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 75.0,
            },
        },
    )
    assert ok_res["type"] == "create_entry"
    await hass.async_block_till_done()

    # Reconfigure also validates missing extract fan
    sub_id = next(iter(entry.subentries))
    reconf_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": "reconfigure", "subentry_id": sub_id},
    )
    reconf_err = await hass.config_entries.subentries.async_configure(
        reconf_init["flow_id"],
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_supply",
                CONF_VENTILATION_RECOVERY_TYPE: VentilationRecoveryType.ENTHALPY.value,
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
                CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: 15.0,
            },
        },
    )
    assert reconf_err["type"] == "form"
    assert reconf_err["errors"]["base"] == "extract_fan_required"

    # 3) Coordinator exposes WRG recovery type and widget shows asymmetric In/Out target!
    coord = entry.runtime_data.coordinator
    cfg = coord.controller_config()
    assert cfg.lung_room_ventilation_recovery_type is VentilationRecoveryType.HEAT_RECOVERY

    await coord.async_refresh()
    payload = build_actuator_overview_response(hass, language="en", growbox=entry.entry_id)
    assert payload["found"] is True
    kwl_row = next(d for d in payload["devices"] if d["extract_entity_id"] is not None)
    assert kwl_row["target_label"] == "In 20% · Out 30%"
    assert "odor negative pressure" in kwl_row["reason_label"].lower()

    de_reasons = t_section("de", "logbook")["reasons"]
    assert "arbiter_odor_negative_pressure" in de_reasons

    # 4) _RoomConfigSignature conflict check detects recovery_type mismatch & handles invalid values
    from types import MappingProxyType

    domain_coord = LungRoomDomainCoordinator.async_get(hass)
    bad_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        unique_id="lung_room:grow_room",
        title="Grow Room",
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Grow Room",
                CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_supply",
                CONF_ROOM_EXTRACT_FAN: "fan.kwl_extract",
                CONF_ROOM_CLIMATE: "climate.room_trv",
                CONF_VENTILATION_RECOVERY_TYPE: "bogus_invalid",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
                CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: "not_a_number",
            }
        ),
    )
    room_key = domain_coord.register_growbox_room(
        "other_entry", bad_sub, ManualOverrideTracker(hass)
    )
    assert domain_coord.has_config_mismatch(room_key) is True


def test_cg12_outdoor_temp_only_sensor_enables_kwl_cooling_and_frost_guard() -> None:
    """Temp-only outdoor sensor.* enables KWL cooling and cold-outdoor block without RH."""
    # 1) Cool outdoor temp-only sensor (14 °C, RH None) enables KWL cooling boost (NONE recovery)
    cool_snap = _make_lung_tick(
        room_temp=27.0,
        room_rh=50.0,
        tent_temp=28.0,
        tent_rh=50.0,
        outdoor_temp=14.0,
        recovery_type=VentilationRecoveryType.NONE,
    )
    cool_snap = TickSnapshot(
        now_utc=cool_snap.now_utc,
        local_time=cool_snap.local_time,
        operating_mode=cool_snap.operating_mode,
        targets=cool_snap.targets,
        growbox=cool_snap.growbox,
        lung_room=cool_snap.lung_room,
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, None),
        actuators=cool_snap.actuators,
        config=cool_snap.config,
    )
    res_cool = evaluate_tick(cool_snap, growbox_id="box1")
    assert res_cool.lung_room_demand is not None
    assert res_cool.lung_room_demand.request_cool is True
    assert res_cool.lung_room_demand.desired_ventilation_pct == 75.0

    # 2) Cold outdoor temp-only sensor (8 °C, RH None) blocks KWL when room <= min_temp (18 °C)
    cold_snap = _make_lung_tick(
        room_temp=18.0,
        room_rh=58.0,
        tent_temp=23.0,
        tent_rh=58.0,
        outdoor_temp=8.0,
        recovery_type=VentilationRecoveryType.NONE,
    )
    cold_snap = TickSnapshot(
        now_utc=cold_snap.now_utc,
        local_time=cold_snap.local_time,
        operating_mode=cold_snap.operating_mode,
        targets=cold_snap.targets,
        growbox=cold_snap.growbox,
        lung_room=cold_snap.lung_room,
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 8.0, None),
        actuators=cold_snap.actuators,
        config=cold_snap.config,
    )
    res_cold = evaluate_tick(cold_snap, growbox_id="box1")
    assert res_cold.lung_room_demand is not None
    assert res_cold.lung_room_demand.desired_ventilation_pct is None

    # 3) Non-mold dehumidification does NOT boost KWL blindly when outdoor RH is unknown
    dehum_snap = _make_lung_tick(
        room_temp=22.0,
        room_rh=58.0,
        tent_temp=24.0,
        tent_rh=58.0,
        outdoor_temp=15.0,
        recovery_type=VentilationRecoveryType.NONE,
    )
    dehum_snap = TickSnapshot(
        now_utc=dehum_snap.now_utc,
        local_time=dehum_snap.local_time,
        operating_mode=dehum_snap.operating_mode,
        targets=dehum_snap.targets,
        growbox=dehum_snap.growbox,
        lung_room=dehum_snap.lung_room,
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 15.0, None),
        actuators=dehum_snap.actuators,
        config=dehum_snap.config,
    )
    res_dehum = evaluate_tick(dehum_snap, growbox_id="box1")
    assert res_dehum.lung_room_demand is not None
    assert res_dehum.lung_room_demand.request_dehumidify is True
    assert res_dehum.lung_room_demand.desired_ventilation_pct is None

    # 4) Acute P1 room_mold_breach still boosts KWL to 100% when outdoor RH is unknown
    mold_snap = _make_lung_tick(
        room_temp=22.0,
        room_rh=68.0,
        tent_temp=24.0,
        tent_rh=50.0,
        outdoor_temp=15.0,
        recovery_type=VentilationRecoveryType.NONE,
    )
    mold_snap = TickSnapshot(
        now_utc=mold_snap.now_utc,
        local_time=mold_snap.local_time,
        operating_mode=mold_snap.operating_mode,
        targets=mold_snap.targets,
        growbox=mold_snap.growbox,
        lung_room=mold_snap.lung_room,
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 15.0, None),
        actuators=mold_snap.actuators,
        config=mold_snap.config,
    )
    res_mold = evaluate_tick(mold_snap, growbox_id="box1")
    assert res_mold.lung_room_demand is not None
    assert res_mold.lung_room_demand.room_mold_breach is True
    assert res_mold.lung_room_demand.desired_ventilation_pct == 100.0


def test_cg19_wrg_erv_summer_bypass_and_derived_residual_cooling() -> None:
    """Verify CG-19: WRG/ERV residual cooling >= 1.5 °C and opt-in summer bypass (>= 10 °C)."""
    # 1) Without bypass: room 27 °C, outdoor 12 °C, WRG (η=0.88 -> eff 25.2 °C = 1.8 K drop >= 1.5 K)
    wrg_large_delta = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=12.0,
        source_rh_pct=60.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=27.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    assert wrg_large_delta.can_cool_target is True
    assert wrg_large_delta.cooling_authority_exhausted is False

    # Residual heating when outdoor is much warmer than room (32 °C vs 18 °C -> +1.68 K >= 1.5 K)
    wrg_warm_out = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=32.0,
        source_rh_pct=40.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=18.0,
        target_rh_pct=50.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    assert wrg_warm_out.can_heat_target is True

    # 2) With summer_bypass=True on a cool summer night (16 °C >= 10 °C, room 24 °C): full cooling!
    wrg_bypass_summer = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=16.0,
        source_rh_pct=60.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert wrg_bypass_summer.can_cool_target is True
    assert wrg_bypass_summer.cooling_authority_exhausted is False
    assert wrg_bypass_summer.temp_delta_c == pytest.approx(-8.0)

    # 3) With summer_bypass=True in winter (0 °C < 10 °C cutoff): heat recovery stays active!
    wrg_bypass_winter = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=0.0,
        source_rh_pct=80.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=18.0,
        target_rh_pct=59.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert wrg_bypass_winter.temp_delta_c == pytest.approx((0.0 + 0.88 * 18.0) - 18.0, abs=0.01)

    # 4) End-to-end controller tick with lung_room_ventilation_summer_bypass=True enables cooling KWL
    snap = _make_lung_tick(
        phase=GrowthPhase.EARLY_FLOWER,
        tent_temp=29.0,
        tent_rh=54.0,
        room_temp=28.0,
        room_rh=45.0,
        outdoor_temp=16.0,
        outdoor_rh=90.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    from dataclasses import replace

    bypass_snap = replace(
        snap,
        config=replace(snap.config, lung_room_ventilation_summer_bypass=True),
    )
    res_bypass = evaluate_tick(bypass_snap, growbox_id="box1")
    assert res_bypass.lung_room_demand is not None
    assert res_bypass.lung_room_demand.request_cool is True
    assert res_bypass.lung_room_demand.desired_ventilation_pct == 75.0


def test_summer_bypass_room_comfort_threshold_and_cold_outdoor_unrecovered() -> None:
    """Summer bypass stays closed in a cool room (preserving ERV) and flags unrecovered air when open."""
    from dataclasses import replace

    # 1) Cool room (19 °C < 22 °C threshold) with 11 °C outdoor: ERV bypass stays CLOSED,
    #    retaining thermal and moisture recovery efficiencies.
    erv_cool_room = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=11.0,
        source_rh_pct=45.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=19.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
    )
    assert erv_cool_room.bypass_active is False
    # With ERV eta_t=0.82, eff_temp = 11 + 0.82 * 8 = 17.56 -> delta = -1.44 °C (not -8.0 °C)
    assert erv_cool_room.temp_delta_c == pytest.approx(-1.44, abs=0.02)

    # 2) Warm room (24 °C >= 22 °C threshold) with 15 °C outdoor: bypass OPENS!
    erv_warm_room = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=15.0,
        source_rh_pct=45.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
    )
    assert erv_warm_room.bypass_active is True
    assert erv_warm_room.temp_delta_c == pytest.approx(-9.0)

    # 3) Open summer bypass on WRG/ERV reports cold_outdoor_unrecovered=True on LungRoomDemand,
    #    and blocks cooling outdoor air when room is at or below lung_room_min_temp_c.
    snap = _make_lung_tick(
        phase=GrowthPhase.EARLY_FLOWER,
        tent_temp=23.5,
        tent_rh=60.0,
        room_temp=24.0,
        room_rh=58.0,
        outdoor_temp=14.0,
        outdoor_rh=45.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    open_bypass_snap = replace(
        snap,
        config=replace(snap.config, lung_room_ventilation_summer_bypass=True),
    )
    res_open = evaluate_tick(open_bypass_snap, growbox_id="box1")
    assert res_open.lung_room_demand is not None
    assert res_open.lung_room_demand.cold_outdoor_unrecovered is True

    blocked_bypass_snap = replace(
        open_bypass_snap,
        config=replace(open_bypass_snap.config, lung_room_min_temp_c=24.0),
    )
    res_blocked = evaluate_tick(blocked_bypass_snap, growbox_id="box1")
    assert res_blocked.lung_room_demand is not None
    assert res_blocked.lung_room_demand.cold_outdoor_unrecovered is False
    assert res_blocked.lung_room_demand.desired_ventilation_pct is None
