"""Tests for KWL WRG/ERV recovery physics, summer bypass, and opt-in odor negative pressure."""

from __future__ import annotations

import math
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType
from unittest.mock import patch

import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.adapters import ManualOverrideTracker, RoomVentilationAdapter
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
    DEFAULT_SUMMER_BYPASS_MIN_OUTDOOR_TEMP_C,
    DEFAULT_SUMMER_BYPASS_MIN_TARGET_TEMP_C,
    ERV_MOISTURE_RECOVERY_EFFICIENCY,
    ERV_THERMAL_RECOVERY_EFFICIENCY,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    RECOVERY_FROST_SHUTOFF_TEMP_C,
    RECOVERY_MIN_COOLING_DELTA_C,
    RECOVERY_UNHEATED_CHILL_MARGIN_C,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SUBENTRY_TYPE_LUNG_ROOM,
    WRG_MOISTURE_RECOVERY_EFFICIENCY,
    WRG_THERMAL_RECOVERY_EFFICIENCY,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerConfig,
    GeneticsType,
    GrowthPhase,
    LungRoomDemand,
    OperatingMode,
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
from custom_components.kraut_control.engine.models import VentilationFeasibility
from custom_components.kraut_control.engine.psychrometrics import recovery_efficiencies
from custom_components.kraut_control.frontend.widgets import build_actuator_overview_response
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator

from ._helpers import make_growbox_entry, make_tick, register_recording_services

_FIXED_WINTER_UTC = datetime(2026, 1, 15, 12, 0, tzinfo=UTC)
_FIXED_SUMMER_UTC = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)


def _outdoor_to_room_feasibility(
    *,
    outdoor_temp_c: float | None,
    outdoor_rh_pct: float | None,
    room_temp_c: float | None,
    room_rh_pct: float | None,
    recovery_type: VentilationRecoveryType = VentilationRecoveryType.NONE,
    summer_bypass: bool = False,
    bypass_min_target_temp_c: float = DEFAULT_SUMMER_BYPASS_MIN_TARGET_TEMP_C,
) -> VentilationFeasibility:
    """Evaluate outdoor-to-lung-room ventilation feasibility with canonical zone kinds."""
    return evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=outdoor_temp_c,
        source_rh_pct=outdoor_rh_pct,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=room_temp_c,
        target_rh_pct=room_rh_pct,
        recovery_type=recovery_type,
        summer_bypass=summer_bypass,
        bypass_min_target_temp_c=bypass_min_target_temp_c,
    )


def _make_lung_tick(
    *,
    phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    tent_temp: float = 23.0,
    tent_rh: float = 60.0,
    room_temp: float = 18.0,
    room_rh: float = 59.0,
    outdoor_temp: float | None = 0.0,
    outdoor_rh: float | None = 80.0,
    recovery_type: VentilationRecoveryType = VentilationRecoveryType.NONE,
    summer_bypass: bool = False,
    has_heater: bool = False,
    min_room_temp: float = 18.0,
) -> TickSnapshot:
    """Build a deterministic lung-room tick snapshot for KWL recovery physics tests."""
    targets = resolve_effective_targets(phase, genetics=GeneticsType.PHOTOPERIOD)
    cfg = ControllerConfig(
        lung_room_min_temp_c=min_room_temp,
        lung_room_max_rh_pct=62.0,
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=75.0,
        lung_room_ventilation_recovery_type=recovery_type,
        lung_room_ventilation_summer_bypass=summer_bypass,
        lung_room_has_heater=has_heater,
    )
    outdoor_zone = (
        ZoneEnvironment(
            zone=ZoneKind.OUTDOOR,
            temperature_c=outdoor_temp,
            relative_humidity_pct=outdoor_rh,
        )
        if (outdoor_temp is not None or outdoor_rh is not None)
        else None
    )
    return make_tick(
        _FIXED_WINTER_UTC,
        local_time=time(13, 0),
        targets=targets,
        temp_c=tent_temp,
        rh_pct=tent_rh,
        lung_room=ZoneEnvironment(
            zone=ZoneKind.LUNG_ROOM,
            temperature_c=room_temp,
            relative_humidity_pct=room_rh,
        ),
        outdoor=outdoor_zone,
        config=cfg,
    )


def _make_odor_demand(
    *,
    growbox_id: str = "t1",
    phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    desired_ventilation_pct: float | None = None,
    min_room_ventilation_pct: float = 20.0,
    max_room_ventilation_pct: float = 75.0,
    quiet_hours_active: bool = False,
    quiet_max_room_ventilation_pct: float = 35.0,
    room_mold_breach: bool = False,
    request_humidify: bool = False,
    throttle_ventilation: bool = False,
) -> LungRoomDemand:
    """Construct a LungRoomDemand with defaults tailored for odor negative-pressure tests."""
    return LungRoomDemand(
        growbox_id=growbox_id,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=phase,
        priority=priority,
        desired_ventilation_pct=desired_ventilation_pct,
        min_room_ventilation_pct=min_room_ventilation_pct,
        max_room_ventilation_pct=max_room_ventilation_pct,
        quiet_hours_active=quiet_hours_active,
        quiet_max_room_ventilation_pct=quiet_max_room_ventilation_pct,
        room_mold_breach=room_mold_breach,
        request_humidify=request_humidify,
        throttle_ventilation=throttle_ventilation,
    )


def _recorded_calls(calls: list[ServiceCall]) -> list[tuple[str, str, dict[str, object]]]:
    """Normalize recorded ServiceCall objects into comparable tuples."""
    return [(call.domain, call.service, dict(call.data)) for call in calls]


def test_recovery_efficiencies_and_feasibility_physics() -> None:
    """WRG/ERV compute effective post-exchanger supply, moisture damping, and negative deltas."""
    assert recovery_efficiencies(VentilationRecoveryType.NONE) == (0.0, 0.0)
    assert recovery_efficiencies(VentilationRecoveryType.HEAT_RECOVERY) == (
        WRG_THERMAL_RECOVERY_EFFICIENCY,
        WRG_MOISTURE_RECOVERY_EFFICIENCY,
    )
    assert recovery_efficiencies(VentilationRecoveryType.ENTHALPY) == (
        ERV_THERMAL_RECOVERY_EFFICIENCY,
        ERV_MOISTURE_RECOVERY_EFFICIENCY,
    )

    # Summer cool night: outdoor 16 °C / 60% RH vs room 24 °C / 60% RH (negative T and AH deltas)
    none_summer = _outdoor_to_room_feasibility(
        outdoor_temp_c=16.0,
        outdoor_rh_pct=60.0,
        room_temp_c=24.0,
        room_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.NONE,
    )
    wrg_summer = _outdoor_to_room_feasibility(
        outdoor_temp_c=16.0,
        outdoor_rh_pct=60.0,
        room_temp_c=24.0,
        room_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    erv_summer = _outdoor_to_room_feasibility(
        outdoor_temp_c=16.0,
        outdoor_rh_pct=60.0,
        room_temp_c=24.0,
        room_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )

    assert none_summer.can_cool_target is True
    assert none_summer.cooling_authority_exhausted is False
    assert none_summer.bypass_active is False
    # WRG & ERV without summer bypass cannot passively cool when post-exchanger delta < 1.5 °C
    assert wrg_summer.can_cool_target is False
    assert wrg_summer.can_heat_target is False
    assert wrg_summer.cooling_authority_exhausted is True
    assert erv_summer.can_cool_target is False
    assert erv_summer.can_heat_target is False
    assert erv_summer.cooling_authority_exhausted is True

    # Effective negative temperature deltas reflect 88% / 82% thermal recovery
    assert wrg_summer.temp_delta_c == pytest.approx(
        (16.0 + WRG_THERMAL_RECOVERY_EFFICIENCY * 8.0) - 24.0,
        abs=0.01,
    )
    assert erv_summer.temp_delta_c == pytest.approx(
        (16.0 + ERV_THERMAL_RECOVERY_EFFICIENCY * 8.0) - 24.0,
        abs=0.01,
    )

    # Moisture recovery: WRG preserves full negative AH delta, ERV retains 58% of room moisture
    ah_out = absolute_humidity_g_m3(16.0, 60.0)
    ah_room = absolute_humidity_g_m3(24.0, 60.0)
    assert wrg_summer.absolute_humidity_delta_g_m3 == pytest.approx(ah_out - ah_room, abs=0.01)
    assert erv_summer.absolute_humidity_delta_g_m3 == pytest.approx(
        (ah_out + ERV_MOISTURE_RECOVERY_EFFICIENCY * (ah_room - ah_out)) - ah_room,
        abs=0.01,
    )

    # Moderate outdoor dryness: WRG can dry, ERV's 58% moisture recovery reduces effective dAH
    # Room 21 °C / 55% RH (~10.1 g/m³) vs Outdoor 16 °C / 68% RH (~9.2 g/m³, dAH ~ -0.9 g/m³)
    wrg_mod_dry = _outdoor_to_room_feasibility(
        outdoor_temp_c=16.0,
        outdoor_rh_pct=68.0,
        room_temp_c=21.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    erv_mod_dry = _outdoor_to_room_feasibility(
        outdoor_temp_c=16.0,
        outdoor_rh_pct=68.0,
        room_temp_c=21.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    assert wrg_mod_dry.can_dehumidify_target is True
    assert wrg_mod_dry.drying_authority_exhausted is False
    assert erv_mod_dry.can_dehumidify_target is False
    assert erv_mod_dry.drying_authority_exhausted is True

    # Symmetric positive AH delta (humidification damping): ERV retains 58% of room dryness
    # Outdoor 20 °C / 60% RH (~10.4 g/m³) vs Room 20 °C / 55% RH (~9.5 g/m³, dAH ~ +0.86 g/m³)
    wrg_mod_hum = _outdoor_to_room_feasibility(
        outdoor_temp_c=20.0,
        outdoor_rh_pct=60.0,
        room_temp_c=20.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    erv_mod_hum = _outdoor_to_room_feasibility(
        outdoor_temp_c=20.0,
        outdoor_rh_pct=60.0,
        room_temp_c=20.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    assert wrg_mod_hum.can_humidify_target is True
    assert erv_mod_hum.can_humidify_target is False
    assert erv_mod_hum.absolute_humidity_delta_g_m3 == pytest.approx(
        wrg_mod_hum.absolute_humidity_delta_g_m3 * (1.0 - ERV_MOISTURE_RECOVERY_EFFICIENCY),
        abs=0.01,
    )

    # Sub-zero winter air (-15 °C / 80% RH vs 20 °C / 55% RH): large negative deltas remain finite
    # and yield residual cooling through both WRG (-4.2 °C) and ERV (-6.3 °C)
    wrg_subzero = _outdoor_to_room_feasibility(
        outdoor_temp_c=-15.0,
        outdoor_rh_pct=80.0,
        room_temp_c=20.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    erv_subzero = _outdoor_to_room_feasibility(
        outdoor_temp_c=-15.0,
        outdoor_rh_pct=80.0,
        room_temp_c=20.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    assert wrg_subzero.temp_delta_c == pytest.approx(-4.2, abs=0.01)
    assert erv_subzero.temp_delta_c == pytest.approx(-6.3, abs=0.01)
    assert wrg_subzero.can_cool_target is True
    assert erv_subzero.can_cool_target is True
    assert wrg_subzero.can_dehumidify_target is True
    assert erv_subzero.can_dehumidify_target is True
    assert erv_subzero.absolute_humidity_delta_g_m3 > wrg_subzero.absolute_humidity_delta_g_m3

    # Identical conditions normalize to signed +0.0 (never -0.0) with both authorities exhausted
    equal = _outdoor_to_room_feasibility(
        outdoor_temp_c=21.0,
        outdoor_rh_pct=55.0,
        room_temp_c=21.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    assert equal.temp_delta_c == 0.0
    assert math.copysign(1.0, equal.temp_delta_c) > 0.0
    assert equal.absolute_humidity_delta_g_m3 == 0.0
    assert math.copysign(1.0, equal.absolute_humidity_delta_g_m3) > 0.0
    assert equal.can_cool_target is False
    assert equal.can_heat_target is False
    assert equal.can_dehumidify_target is False
    assert equal.can_humidify_target is False
    assert equal.cooling_authority_exhausted is True
    assert equal.drying_authority_exhausted is True


@pytest.mark.parametrize(
    ("outdoor_temp_c", "room_temp_c"),
    [
        (None, 21.0),
        (16.0, None),
        (math.nan, 21.0),
        (16.0, math.inf),
        (-250.0, 21.0),
    ],
)
def test_feasibility_non_finite_or_missing_temp_fails_closed(
    outdoor_temp_c: float | None,
    room_temp_c: float | None,
) -> None:
    """Missing, non-finite, or sub-Magnus temperatures fail both ventilation axes closed."""
    feas = _outdoor_to_room_feasibility(
        outdoor_temp_c=outdoor_temp_c,
        outdoor_rh_pct=50.0,
        room_temp_c=room_temp_c,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert feas.temp_axis_known is False
    assert feas.humidity_axis_known is False
    assert feas.bypass_active is False
    assert feas.can_cool_target is False
    assert feas.can_heat_target is False
    assert feas.can_dehumidify_target is False
    assert feas.can_humidify_target is False
    assert feas.cooling_authority_exhausted is True
    assert feas.drying_authority_exhausted is True


@pytest.mark.parametrize("bad_rh", [None, math.nan, math.inf, -math.inf])
def test_feasibility_missing_or_non_finite_rh_preserves_temp_axis(
    bad_rh: float | None,
) -> None:
    """Missing or non-finite outdoor RH fails humidity closed while keeping thermal feasibility."""
    feas = _outdoor_to_room_feasibility(
        outdoor_temp_c=14.0,
        outdoor_rh_pct=bad_rh,
        room_temp_c=26.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.NONE,
    )
    assert feas.temp_axis_known is True
    assert feas.can_cool_target is True
    assert feas.cooling_authority_exhausted is False
    assert feas.temp_delta_c == pytest.approx(-12.0)
    assert feas.humidity_axis_known is False
    assert feas.absolute_humidity_delta_g_m3 == 0.0
    assert feas.can_dehumidify_target is False
    assert feas.can_humidify_target is False
    assert feas.drying_authority_exhausted is True


def test_controller_wrg_winter_drying_and_frost_and_summer_cooling() -> None:
    """WRG/ERV govern winter drying, frost/chill cutoffs, ERV moisture damping, and summer cool."""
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
    # With WRG (88% heat recovery), 0 °C dry outdoor air safely dries the room
    assert res_wrg.lung_room_demand.desired_ventilation_pct == 75.0
    assert res_wrg.lung_room_demand.cold_outdoor_unrecovered is False

    # 2) Frost shutoff boundary (-5.0 °C blocked, -4.9 °C allowed) and deep frost (-8 / -10 °C)
    res_just_above_frost = evaluate_tick(
        _make_lung_tick(
            room_temp=21.0,
            min_room_temp=18.0,
            outdoor_temp=RECOVERY_FROST_SHUTOFF_TEMP_C + 0.1,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            has_heater=True,
        ),
        growbox_id="box1",
    )
    res_at_frost = evaluate_tick(
        _make_lung_tick(
            room_temp=21.0,
            min_room_temp=18.0,
            outdoor_temp=RECOVERY_FROST_SHUTOFF_TEMP_C,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            has_heater=True,
        ),
        growbox_id="box1",
    )
    assert res_just_above_frost.lung_room_demand is not None
    assert res_just_above_frost.lung_room_demand.desired_ventilation_pct == 75.0
    assert res_at_frost.lung_room_demand is not None
    assert res_at_frost.lung_room_demand.request_dehumidify is True
    assert res_at_frost.lung_room_demand.desired_ventilation_pct is None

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

    # 3) Unheated room chill margin boundary (1.5 °C below min_room_temp = 16.5 °C):
    # allowed at 16.6 °C without heater, blocked at <= 16.5 °C without heater, allowed with heater
    chill_cutoff = 18.0 - RECOVERY_UNHEATED_CHILL_MARGIN_C
    res_above_chill = evaluate_tick(
        _make_lung_tick(
            room_temp=chill_cutoff + 0.1,
            outdoor_temp=2.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            has_heater=False,
        ),
        growbox_id="box1",
    )
    res_at_chill_unheated = evaluate_tick(
        _make_lung_tick(
            room_temp=chill_cutoff,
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
    assert res_above_chill.lung_room_demand is not None
    assert res_above_chill.lung_room_demand.desired_ventilation_pct == 75.0
    assert res_at_chill_unheated.lung_room_demand is not None
    assert res_at_chill_unheated.lung_room_demand.desired_ventilation_pct is None
    assert res_heated.lung_room_demand is not None
    assert res_heated.lung_room_demand.desired_ventilation_pct == 75.0

    # 4) End-to-end ERV moisture damping: moderate outdoor dryness dries with WRG, not ERV
    res_wrg_mod = evaluate_tick(
        _make_lung_tick(
            room_temp=21.0,
            room_rh=59.0,
            outdoor_temp=16.0,
            outdoor_rh=72.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        ),
        growbox_id="box1",
    )
    res_erv_mod = evaluate_tick(
        _make_lung_tick(
            room_temp=21.0,
            room_rh=59.0,
            outdoor_temp=16.0,
            outdoor_rh=72.0,
            recovery_type=VentilationRecoveryType.ENTHALPY,
        ),
        growbox_id="box1",
    )
    assert res_wrg_mod.lung_room_demand is not None
    assert res_wrg_mod.lung_room_demand.desired_ventilation_pct == 75.0
    assert res_erv_mod.lung_room_demand is not None
    assert res_erv_mod.lung_room_demand.request_dehumidify is True
    assert res_erv_mod.lung_room_demand.desired_ventilation_pct is None

    # 5) Summer cooling: hot tent/room (28 °C), cool outdoor (16 °C), VPD/RH in band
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

    # 1) Veg and curing phases -> NOT active (preserves WRG efficiency)
    for non_odor_phase in (GrowthPhase.LATE_VEG, GrowthPhase.CURING):
        idle_res = arbitrate_lung_room([_make_odor_demand(phase=non_odor_phase)], targets)
        assert idle_res.commands == ()

    # 2) Disabled toggle, missing extract fan, or zero offset -> NOT active even in flower
    for disabled_targets in (
        SharedLungRoomTargets(
            ventilation_id="fan.kwl_supply",
            has_separate_extract_fan=False,
            odor_negative_pressure_enabled=True,
            odor_negative_pressure_offset_pct=10.0,
        ),
        SharedLungRoomTargets(
            ventilation_id="fan.kwl_supply",
            has_separate_extract_fan=True,
            odor_negative_pressure_enabled=False,
            odor_negative_pressure_offset_pct=10.0,
        ),
        SharedLungRoomTargets(
            ventilation_id="fan.kwl_supply",
            has_separate_extract_fan=True,
            odor_negative_pressure_enabled=True,
            odor_negative_pressure_offset_pct=0.0,
        ),
    ):
        assert (
            arbitrate_lung_room(
                [_make_odor_demand(phase=GrowthPhase.LATE_FLOWER)],
                disabled_targets,
            ).commands
            == ()
        )

    # 3) Early Flower idle -> gentle negative pressure (20% supply / 30% extract)
    flower_idle = arbitrate_lung_room([_make_odor_demand(phase=GrowthPhase.EARLY_FLOWER)], targets)
    assert len(flower_idle.commands) == 1
    cmd = flower_idle.commands[0]
    assert cmd.actuator_id == "fan.kwl_supply"
    assert cmd.role is ActuatorRole.ROOM_VENTILATION
    assert cmd.turn_on is True
    assert cmd.level_pct == 20.0
    assert cmd.secondary_level_pct == 30.0
    assert cmd.priority is PriorityTier.P4_COMFORT_AND_EFFICIENCY
    assert cmd.reason_key == "arbiter_odor_negative_pressure"

    # 4) Multi-tent mixed phases (veg + flower) activates odor negative pressure
    mixed_phases = arbitrate_lung_room(
        [
            _make_odor_demand(growbox_id="veg", phase=GrowthPhase.LATE_VEG),
            _make_odor_demand(growbox_id="flower", phase=GrowthPhase.EARLY_FLOWER),
        ],
        targets,
    )
    assert len(mixed_phases.commands) == 1
    assert mixed_phases.commands[0].level_pct == 20.0
    assert mixed_phases.commands[0].secondary_level_pct == 30.0

    # 5) Quiet hours cap (25% ceiling) -> extract capped at 25%, supply reduced to 15%
    flower_quiet = arbitrate_lung_room(
        [
            _make_odor_demand(
                phase=GrowthPhase.LATE_FLOWER,
                quiet_hours_active=True,
                quiet_max_room_ventilation_pct=25.0,
            )
        ],
        targets,
    )
    assert len(flower_quiet.commands) == 1
    assert flower_quiet.commands[0].turn_on is True
    assert flower_quiet.commands[0].level_pct == 15.0
    assert flower_quiet.commands[0].secondary_level_pct == 25.0
    assert flower_quiet.commands[0].reason_key == "arbiter_odor_negative_pressure"

    # 6) Boost at max ceiling (75%) -> extract=75%, supply=65%
    flower_boost_cap = arbitrate_lung_room(
        [
            _make_odor_demand(
                phase=GrowthPhase.DRYING,
                desired_ventilation_pct=75.0,
            )
        ],
        targets,
    )
    assert len(flower_boost_cap.commands) == 1
    assert flower_boost_cap.commands[0].turn_on is True
    assert flower_boost_cap.commands[0].level_pct == 65.0
    assert flower_boost_cap.commands[0].secondary_level_pct == 75.0
    assert flower_boost_cap.commands[0].priority is PriorityTier.P3_AGRONOMIC_TARGET

    # 7) P1 mold guard -> extract=100%, supply=90%
    mold_res = arbitrate_lung_room(
        [
            _make_odor_demand(
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                desired_ventilation_pct=100.0,
                room_mold_breach=True,
            )
        ],
        targets,
    )
    assert len(mold_res.commands) == 1
    assert mold_res.commands[0].turn_on is True
    assert mold_res.commands[0].level_pct == 90.0
    assert mold_res.commands[0].secondary_level_pct == 100.0
    assert mold_res.commands[0].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 8) Humidification throttle preserves negative pressure offset (20% / 30%)
    throttle_res = arbitrate_lung_room(
        [
            _make_odor_demand(
                phase=GrowthPhase.EARLY_FLOWER,
                request_humidify=True,
                throttle_ventilation=True,
            )
        ],
        targets,
    )
    assert throttle_res.transient_ventilation_throttled is True
    assert len(throttle_res.commands) == 1
    assert throttle_res.commands[0].turn_on is True
    assert throttle_res.commands[0].level_pct == 20.0
    assert throttle_res.commands[0].secondary_level_pct == 30.0
    assert throttle_res.commands[0].reason_key == "arbiter_throttle_for_humidification"

    # 9) Ceiling below offset clamps supply cleanly at 0% (never negative) with extract at ceiling
    low_ceiling = arbitrate_lung_room(
        [
            _make_odor_demand(
                phase=GrowthPhase.EARLY_FLOWER,
                min_room_ventilation_pct=0.0,
                max_room_ventilation_pct=5.0,
            )
        ],
        targets,
    )
    assert len(low_ceiling.commands) == 1
    assert low_ceiling.commands[0].turn_on is True
    assert low_ceiling.commands[0].level_pct == 0.0
    assert low_ceiling.commands[0].secondary_level_pct == 5.0

    # 10) Oversized offset clamps to MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT (20%)
    oversized_targets = SharedLungRoomTargets(
        ventilation_id="fan.kwl_supply",
        has_separate_extract_fan=True,
        odor_negative_pressure_enabled=True,
        odor_negative_pressure_offset_pct=50.0,
    )
    oversized_res = arbitrate_lung_room(
        [_make_odor_demand(phase=GrowthPhase.EARLY_FLOWER)],
        oversized_targets,
    )
    assert len(oversized_res.commands) == 1
    assert oversized_res.commands[0].level_pct == 20.0
    assert (
        oversized_res.commands[0].secondary_level_pct
        == 20.0 + MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    )

    # 11) Zero ceiling in idle -> emits no command
    zero_ceiling = arbitrate_lung_room(
        [
            _make_odor_demand(
                phase=GrowthPhase.EARLY_FLOWER,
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
    calls = register_recording_services(
        hass,
        {
            "fan": ("set_percentage", "turn_off"),
            "number": ("set_value",),
        },
    )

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

    adapter = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_supply",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_supply",
        extract_fan_entity_id="fan.kwl_extract",
        override_tracker=ManualOverrideTracker(hass),
    )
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
    res = await adapter.async_apply(asym_cmd, now_utc=_FIXED_SUMMER_UTC)
    assert res.dispatched is True
    assert _recorded_calls(calls) == [
        ("fan", "set_percentage", {"entity_id": "fan.kwl_supply", "percentage": 20}),
        ("fan", "set_percentage", {"entity_id": "fan.kwl_extract", "percentage": 30}),
    ]

    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 30, "supported_features": FanEntityFeature.SET_SPEED},
    )
    assert adapter.is_converged_with(asym_cmd) is True
    assert adapter.is_converged_with_last_command() is True

    # Unavailable extract fan fails convergence check closed
    hass.states.async_set("fan.kwl_extract", STATE_UNAVAILABLE)
    assert adapter.is_converged_with(asym_cmd) is False
    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 30, "supported_features": FanEntityFeature.SET_SPEED},
    )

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
    assert mixed_adapter.is_converged_with(mixed_cmd) is False
    res_mixed = await mixed_adapter.async_apply(
        mixed_cmd,
        now_utc=_FIXED_SUMMER_UTC + timedelta(minutes=10),
    )
    assert res_mixed.dispatched is True
    assert _recorded_calls(calls) == [
        ("fan", "turn_off", {"entity_id": "fan.kwl_supply"}),
        ("fan", "set_percentage", {"entity_id": "fan.kwl_extract", "percentage": 10}),
    ]
    hass.states.async_set("fan.kwl_supply", STATE_OFF, {"percentage": 0})
    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 10, "supported_features": FanEntityFeature.SET_SPEED},
    )
    assert mixed_adapter.is_converged_with(mixed_cmd) is True
    assert mixed_adapter.is_converged_with_last_command() is True
    hw_on, hw_pct, _ = mixed_adapter._read_hardware_state()
    assert hw_on is True
    assert hw_pct == 10.0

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
    res_num = await num_adapter.async_apply(num_cmd, now_utc=_FIXED_SUMMER_UTC)
    assert res_num.dispatched is True
    assert _recorded_calls(calls) == [
        ("number", "set_value", {"entity_id": "number.kwl_supply", "value": 20.0}),
        ("fan", "set_percentage", {"entity_id": "fan.kwl_extract", "percentage": 30}),
    ]
    hass.states.async_set(
        "fan.kwl_extract",
        STATE_ON,
        {"percentage": 30, "supported_features": FanEntityFeature.SET_SPEED},
    )
    assert num_adapter.is_converged_with(num_cmd) is True
    assert num_adapter.is_converged_with_last_command() is True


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
    # Pin UTC clock to midday so photoperiod day/night transitions cannot vary across wall-clock runs.
    with patch("homeassistant.util.dt.utcnow", return_value=_FIXED_SUMMER_UTC):
        assert await hass.config_entries.async_setup(entry.entry_id) is True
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
        assert err_res["type"] == FlowResultType.FORM
        assert err_res["errors"] == {"base": "extract_fan_required"}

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
        assert ok_res["type"] == FlowResultType.CREATE_ENTRY
        await hass.async_block_till_done()

        # 2) Reconfigure also validates missing extract fan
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
        assert reconf_err["type"] == FlowResultType.FORM
        assert reconf_err["errors"] == {"base": "extract_fan_required"}

        # 3) Coordinator exposes WRG recovery type and widget shows asymmetric In/Out target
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

        # 4) Room config signature check detects recovery_type mismatch & handles invalid values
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


def test_outdoor_temp_only_sensor_enables_kwl_cooling_and_frost_guard() -> None:
    """Temp-only outdoor sensor.* enables KWL cooling and cold-outdoor block without RH."""
    # 1) Cool outdoor temp-only sensor (14 °C, RH None) enables KWL cooling boost (NONE recovery)
    res_cool = evaluate_tick(
        _make_lung_tick(
            room_temp=27.0,
            room_rh=50.0,
            tent_temp=28.0,
            tent_rh=50.0,
            outdoor_temp=14.0,
            outdoor_rh=None,
            recovery_type=VentilationRecoveryType.NONE,
        ),
        growbox_id="box1",
    )
    assert res_cool.lung_room_demand is not None
    assert res_cool.lung_room_demand.request_cool is True
    assert res_cool.lung_room_demand.desired_ventilation_pct == 75.0
    assert res_cool.lung_room_demand.cold_outdoor_unrecovered is True

    # 2) Cold outdoor temp-only sensor (8 °C, RH None) blocks KWL when room <= min_temp (18 °C)
    res_cold = evaluate_tick(
        _make_lung_tick(
            room_temp=18.0,
            room_rh=58.0,
            tent_temp=23.0,
            tent_rh=58.0,
            outdoor_temp=8.0,
            outdoor_rh=None,
            recovery_type=VentilationRecoveryType.NONE,
        ),
        growbox_id="box1",
    )
    assert res_cold.lung_room_demand is not None
    assert res_cold.lung_room_demand.desired_ventilation_pct is None
    assert res_cold.lung_room_demand.cold_outdoor_unrecovered is False

    # 3) Non-mold dehumidification does NOT boost KWL blindly when outdoor RH is unknown
    res_dehum = evaluate_tick(
        _make_lung_tick(
            room_temp=22.0,
            room_rh=58.0,
            tent_temp=24.0,
            tent_rh=58.0,
            outdoor_temp=15.0,
            outdoor_rh=None,
            recovery_type=VentilationRecoveryType.NONE,
        ),
        growbox_id="box1",
    )
    assert res_dehum.lung_room_demand is not None
    assert res_dehum.lung_room_demand.request_dehumidify is True
    assert res_dehum.lung_room_demand.desired_ventilation_pct is None

    # 4) Acute P1 room_mold_breach still boosts KWL to 100% when outdoor RH is unknown
    res_mold = evaluate_tick(
        _make_lung_tick(
            room_temp=22.0,
            room_rh=68.0,
            tent_temp=24.0,
            tent_rh=50.0,
            outdoor_temp=15.0,
            outdoor_rh=None,
            recovery_type=VentilationRecoveryType.NONE,
        ),
        growbox_id="box1",
    )
    assert res_mold.lung_room_demand is not None
    assert res_mold.lung_room_demand.room_mold_breach is True
    assert res_mold.lung_room_demand.desired_ventilation_pct == 100.0


def test_wrg_erv_summer_bypass_and_derived_residual_cooling() -> None:
    """Verify WRG/ERV residual cooling/heating threshold (>= 1.5 °C) and summer bypass gates."""
    # 1) Exact residual cooling threshold boundary for WRG (eta_t=0.88 -> 12% residual delta)
    # 12.5 K split -> -1.5 K (== RECOVERY_MIN_COOLING_DELTA_C) => can_cool True
    # 12.0 K split -> -1.44 K (< 1.5 K) => can_cool False
    wrg_exact_cool = _outdoor_to_room_feasibility(
        outdoor_temp_c=14.5,
        outdoor_rh_pct=60.0,
        room_temp_c=27.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    wrg_just_below_cool = _outdoor_to_room_feasibility(
        outdoor_temp_c=15.0,
        outdoor_rh_pct=60.0,
        room_temp_c=27.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    assert wrg_exact_cool.temp_delta_c == pytest.approx(-RECOVERY_MIN_COOLING_DELTA_C, abs=0.001)
    assert wrg_exact_cool.can_cool_target is True
    assert wrg_exact_cool.cooling_authority_exhausted is False
    assert wrg_just_below_cool.temp_delta_c == pytest.approx(-1.44, abs=0.01)
    assert wrg_just_below_cool.can_cool_target is False
    assert wrg_just_below_cool.cooling_authority_exhausted is True

    # ERV residual cooling & heating (eta_t=0.82 -> 18% residual delta)
    erv_cool_pass = _outdoor_to_room_feasibility(
        outdoor_temp_c=18.0,
        outdoor_rh_pct=55.0,
        room_temp_c=27.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    erv_cool_below = _outdoor_to_room_feasibility(
        outdoor_temp_c=19.0,
        outdoor_rh_pct=55.0,
        room_temp_c=27.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    erv_warm_out = _outdoor_to_room_feasibility(
        outdoor_temp_c=27.0,
        outdoor_rh_pct=40.0,
        room_temp_c=18.0,
        room_rh_pct=50.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
    )
    assert erv_cool_pass.temp_delta_c == pytest.approx(-1.62, abs=0.01)
    assert erv_cool_pass.can_cool_target is True
    assert erv_cool_below.temp_delta_c == pytest.approx(-1.44, abs=0.01)
    assert erv_cool_below.can_cool_target is False
    assert erv_warm_out.temp_delta_c == pytest.approx(1.62, abs=0.01)
    assert erv_warm_out.can_heat_target is True

    # WRG residual heating when outdoor is much warmer than room (32 °C vs 18 °C -> +1.68 K >= 1.5 K)
    wrg_warm_out = _outdoor_to_room_feasibility(
        outdoor_temp_c=32.0,
        outdoor_rh_pct=40.0,
        room_temp_c=18.0,
        room_rh_pct=50.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
    )
    assert wrg_warm_out.temp_delta_c == pytest.approx(1.68, abs=0.01)
    assert wrg_warm_out.can_heat_target is True

    # 2) Summer bypass exact outdoor lower gate (>= 10.0 °C opens; 9.9 °C stays closed)
    bypass_at_min_out = _outdoor_to_room_feasibility(
        outdoor_temp_c=DEFAULT_SUMMER_BYPASS_MIN_OUTDOOR_TEMP_C,
        outdoor_rh_pct=60.0,
        room_temp_c=24.0,
        room_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    bypass_below_min_out = _outdoor_to_room_feasibility(
        outdoor_temp_c=DEFAULT_SUMMER_BYPASS_MIN_OUTDOOR_TEMP_C - 0.1,
        outdoor_rh_pct=60.0,
        room_temp_c=24.0,
        room_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert bypass_at_min_out.bypass_active is True
    assert bypass_at_min_out.can_cool_target is True
    assert bypass_at_min_out.temp_delta_c == pytest.approx(-14.0)
    assert bypass_below_min_out.bypass_active is False
    assert bypass_below_min_out.temp_delta_c == pytest.approx(-14.1 * 0.12, abs=0.01)

    # 3) Summer bypass stays closed when outdoor >= room or when recovery_type is NONE
    for outdoor_t in (24.0, 28.0):
        warm_or_equal = _outdoor_to_room_feasibility(
            outdoor_temp_c=outdoor_t,
            outdoor_rh_pct=60.0,
            room_temp_c=24.0,
            room_rh_pct=60.0,
            recovery_type=VentilationRecoveryType.ENTHALPY,
            summer_bypass=True,
        )
        assert warm_or_equal.bypass_active is False

    none_with_bypass = _outdoor_to_room_feasibility(
        outdoor_temp_c=16.0,
        outdoor_rh_pct=60.0,
        room_temp_c=24.0,
        room_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.NONE,
        summer_bypass=True,
    )
    assert none_with_bypass.bypass_active is False
    assert none_with_bypass.temp_delta_c == pytest.approx(-8.0)

    # 4) Summer bypass on ERV drops BOTH thermal and moisture recovery, unlocking drying
    erv_closed_dry = _outdoor_to_room_feasibility(
        outdoor_temp_c=19.0,
        outdoor_rh_pct=65.0,
        room_temp_c=24.0,
        room_rh_pct=54.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=False,
    )
    erv_open_dry = _outdoor_to_room_feasibility(
        outdoor_temp_c=19.0,
        outdoor_rh_pct=65.0,
        room_temp_c=24.0,
        room_rh_pct=54.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
    )
    raw_ah_delta = absolute_humidity_g_m3(19.0, 65.0) - absolute_humidity_g_m3(24.0, 54.0)
    assert erv_closed_dry.bypass_active is False
    assert erv_closed_dry.can_dehumidify_target is False
    assert erv_open_dry.bypass_active is True
    assert erv_open_dry.can_dehumidify_target is True
    assert erv_open_dry.drying_authority_exhausted is False
    assert erv_open_dry.absolute_humidity_delta_g_m3 == pytest.approx(raw_ah_delta, abs=0.01)

    # 5) With summer_bypass=True in winter (0 °C < 10 °C cutoff): heat recovery stays active
    wrg_bypass_winter = _outdoor_to_room_feasibility(
        outdoor_temp_c=0.0,
        outdoor_rh_pct=80.0,
        room_temp_c=18.0,
        room_rh_pct=59.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert wrg_bypass_winter.bypass_active is False
    assert wrg_bypass_winter.temp_delta_c == pytest.approx((0.0 + 0.88 * 18.0) - 18.0, abs=0.01)

    # 6) End-to-end controller tick with lung_room_ventilation_summer_bypass=True enables KWL cool
    res_bypass = evaluate_tick(
        _make_lung_tick(
            phase=GrowthPhase.EARLY_FLOWER,
            tent_temp=29.0,
            tent_rh=54.0,
            room_temp=28.0,
            room_rh=45.0,
            outdoor_temp=16.0,
            outdoor_rh=90.0,
            recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
            summer_bypass=True,
        ),
        growbox_id="box1",
    )
    assert res_bypass.lung_room_demand is not None
    assert res_bypass.lung_room_demand.request_cool is True
    assert res_bypass.lung_room_demand.desired_ventilation_pct == 75.0
    assert res_bypass.lung_room_demand.cold_outdoor_unrecovered is True


def test_summer_bypass_room_comfort_threshold_and_cold_outdoor_unrecovered() -> None:
    """Summer bypass enforces room comfort thresholds and flags unrecovered air when open."""
    # 1) Exact default room comfort boundary (21.9 °C closed vs 22.0 °C open)
    erv_just_below_comfort = _outdoor_to_room_feasibility(
        outdoor_temp_c=15.0,
        outdoor_rh_pct=45.0,
        room_temp_c=DEFAULT_SUMMER_BYPASS_MIN_TARGET_TEMP_C - 0.1,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
    )
    erv_at_comfort = _outdoor_to_room_feasibility(
        outdoor_temp_c=15.0,
        outdoor_rh_pct=45.0,
        room_temp_c=DEFAULT_SUMMER_BYPASS_MIN_TARGET_TEMP_C,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
    )
    assert erv_just_below_comfort.bypass_active is False
    assert erv_just_below_comfort.temp_delta_c == pytest.approx(-6.9 * 0.18, abs=0.02)
    assert erv_at_comfort.bypass_active is True
    assert erv_at_comfort.temp_delta_c == pytest.approx(-7.0)

    # Custom bypass_min_target_temp_c overrides default 22 °C threshold
    custom_closed = _outdoor_to_room_feasibility(
        outdoor_temp_c=15.0,
        outdoor_rh_pct=45.0,
        room_temp_c=24.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
        bypass_min_target_temp_c=25.0,
    )
    custom_open = _outdoor_to_room_feasibility(
        outdoor_temp_c=15.0,
        outdoor_rh_pct=45.0,
        room_temp_c=25.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
        bypass_min_target_temp_c=25.0,
    )
    assert custom_closed.bypass_active is False
    assert custom_open.bypass_active is True

    # 2) Cool room (19 °C < 22 °C threshold) with 11 °C outdoor: ERV bypass stays CLOSED,
    #    retaining thermal and moisture recovery efficiencies.
    erv_cool_room = _outdoor_to_room_feasibility(
        outdoor_temp_c=11.0,
        outdoor_rh_pct=45.0,
        room_temp_c=19.0,
        room_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
    )
    assert erv_cool_room.bypass_active is False
    # With ERV eta_t=0.82, eff_temp = 11 + 0.82 * 8 = 17.56 -> delta = -1.44 °C (not -8.0 °C)
    assert erv_cool_room.temp_delta_c == pytest.approx(-1.44, abs=0.02)

    # 3) Open summer bypass on WRG/ERV reports cold_outdoor_unrecovered=True on LungRoomDemand,
    #    and blocks cooling outdoor air when room is at or below lung_room_min_temp_c.
    res_open = evaluate_tick(
        _make_lung_tick(
            phase=GrowthPhase.EARLY_FLOWER,
            tent_temp=23.5,
            tent_rh=60.0,
            room_temp=24.0,
            room_rh=58.0,
            outdoor_temp=14.0,
            outdoor_rh=45.0,
            recovery_type=VentilationRecoveryType.ENTHALPY,
            summer_bypass=True,
        ),
        growbox_id="box1",
    )
    assert res_open.lung_room_demand is not None
    assert res_open.lung_room_demand.cold_outdoor_unrecovered is True

    res_blocked = evaluate_tick(
        _make_lung_tick(
            phase=GrowthPhase.EARLY_FLOWER,
            tent_temp=23.5,
            tent_rh=60.0,
            room_temp=24.0,
            room_rh=58.0,
            outdoor_temp=14.0,
            outdoor_rh=45.0,
            recovery_type=VentilationRecoveryType.ENTHALPY,
            summer_bypass=True,
            min_room_temp=24.0,
        ),
        growbox_id="box1",
    )
    assert res_blocked.lung_room_demand is not None
    assert res_blocked.lung_room_demand.cold_outdoor_unrecovered is False
    assert res_blocked.lung_room_demand.desired_ventilation_pct is None
