"""Pure psychrometrics, stomatal leaf-VPD, and actuator thermodynamics."""

from __future__ import annotations

import math
from collections.abc import Mapping
from types import MappingProxyType
from typing import Final

from ..const import (
    CARBON_FILTER_WEAR_BASE_RH_PCT,
    DEFAULT_COOLING_AUTHORITY_FLOOR_C,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_DRYING_AUTHORITY_FLOOR_G_M3,
    DEFAULT_IR_LEAF_CLAMP_DELTA_C,
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_STOMATAL_RAMP_MINUTES,
    DEFAULT_SUMMER_BYPASS_MIN_OUTDOOR_TEMP_C,
    DEFAULT_VENT_AH_DEADBAND_G_M3,
    DEFAULT_VENT_TEMP_DEADBAND_C,
    ERV_MOISTURE_RECOVERY_EFFICIENCY,
    ERV_THERMAL_RECOVERY_EFFICIENCY,
    MAX_VALID_RH_PCT,
    MIN_VALID_RH_PCT,
    RECOVERY_MIN_COOLING_DELTA_C,
    WRG_MOISTURE_RECOVERY_EFFICIENCY,
    WRG_THERMAL_RECOVERY_EFFICIENCY,
)
from .models import (
    ActuatorRole,
    ActuatorSideEffectProfile,
    MoistureEffect,
    PsychrometricMetrics,
    ThermalEffect,
    VentilationFeasibility,
    VentilationRecoveryType,
    ZoneKind,
)

# Alduchov & Eskridge (1996) Magnus coefficients for water vapor (-40..+50 °C)
_MAGNUS_A_KPA: Final = 0.61094
_MAGNUS_B: Final = 17.625
_MAGNUS_C: Final = 243.04

# Ideal gas constant ratio for water vapor: (M_w / R) * 1000 = (18.01528 / 8.314462618) * 1000
_WATER_VAPOR_DENSITY_FACTOR: Final = 2166.74
_KELVIN_OFFSET: Final = 273.15

_SIDE_EFFECT_PROFILES: Final[Mapping[ActuatorRole, ActuatorSideEffectProfile]] = MappingProxyType(
    {
        ActuatorRole.GROW_LIGHT: ActuatorSideEffectProfile(
            role=ActuatorRole.GROW_LIGHT,
            thermal_effect=ThermalEffect.HEATS,
            moisture_effect=MoistureEffect.NEUTRAL,
            sensible_heat_factor=0.75,
        ),
        ActuatorRole.EXHAUST_FAN: ActuatorSideEffectProfile(
            role=ActuatorRole.EXHAUST_FAN,
            thermal_effect=ThermalEffect.NEUTRAL,
            moisture_effect=MoistureEffect.EXCHANGES_AIR,
        ),
        ActuatorRole.CIRCULATION_FAN: ActuatorSideEffectProfile(
            role=ActuatorRole.CIRCULATION_FAN,
            thermal_effect=ThermalEffect.NEUTRAL,
            moisture_effect=MoistureEffect.NEUTRAL,
        ),
        ActuatorRole.HUMIDIFIER: ActuatorSideEffectProfile(
            role=ActuatorRole.HUMIDIFIER,
            thermal_effect=ThermalEffect.COOLS,
            moisture_effect=MoistureEffect.HUMIDIFIES,
            sensible_heat_factor=-0.15,
        ),
        ActuatorRole.DEHUMIDIFIER: ActuatorSideEffectProfile(
            role=ActuatorRole.DEHUMIDIFIER,
            thermal_effect=ThermalEffect.HEATS,
            moisture_effect=MoistureEffect.DEHUMIDIFIES,
            # >1.0: compressor electrical waste plus latent heat of condensation warms the air.
            sensible_heat_factor=1.35,
            causes_heat_trap_in_closed_zone=True,
        ),
        ActuatorRole.HEATER: ActuatorSideEffectProfile(
            role=ActuatorRole.HEATER,
            thermal_effect=ThermalEffect.HEATS,
            moisture_effect=MoistureEffect.NEUTRAL,
            sensible_heat_factor=1.0,
            causes_heat_trap_in_closed_zone=True,
        ),
        ActuatorRole.COOLER: ActuatorSideEffectProfile(
            role=ActuatorRole.COOLER,
            thermal_effect=ThermalEffect.COOLS,
            moisture_effect=MoistureEffect.DEHUMIDIFIES,
            sensible_heat_factor=-1.0,
        ),
        ActuatorRole.ROOM_VENTILATION: ActuatorSideEffectProfile(
            role=ActuatorRole.ROOM_VENTILATION,
            thermal_effect=ThermalEffect.NEUTRAL,
            moisture_effect=MoistureEffect.EXCHANGES_AIR,
        ),
        ActuatorRole.SHADING_COVER: ActuatorSideEffectProfile(
            role=ActuatorRole.SHADING_COVER,
            thermal_effect=ThermalEffect.COOLS,
            moisture_effect=MoistureEffect.NEUTRAL,
        ),
        ActuatorRole.CO2_VALVE: ActuatorSideEffectProfile(
            role=ActuatorRole.CO2_VALVE,
            thermal_effect=ThermalEffect.NEUTRAL,
            moisture_effect=MoistureEffect.NEUTRAL,
        ),
        ActuatorRole.IRRIGATION_VALVE: ActuatorSideEffectProfile(
            role=ActuatorRole.IRRIGATION_VALVE,
            thermal_effect=ThermalEffect.NEUTRAL,
            moisture_effect=MoistureEffect.HUMIDIFIES,
        ),
    }
)


def clamp_rh_pct(rh_pct: float) -> float:
    """Clamp relative humidity into the valid psychrometric domain ``[1.0, 100.0]%``."""
    # Guard NaN explicitly and enforce RH > 0 so math.log(rh/100) in dew_point_c never fails.
    if math.isnan(rh_pct):
        return MIN_VALID_RH_PCT
    return min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, rh_pct))


def saturation_vapor_pressure_kpa(temp_c: float) -> float:
    """Compute saturation vapor pressure ``e_s`` in ``kPa`` using Alduchov-Eskridge Magnus."""
    return _MAGNUS_A_KPA * math.exp((_MAGNUS_B * temp_c) / (temp_c + _MAGNUS_C))


def actual_vapor_pressure_kpa(temp_c: float, rh_pct: float) -> float:
    """Compute actual ambient water-vapor partial pressure ``e_a`` in ``kPa``."""
    clamped_rh = clamp_rh_pct(rh_pct)
    return saturation_vapor_pressure_kpa(temp_c) * (clamped_rh / 100.0)


def air_vpd_kpa(temp_c: float, rh_pct: float) -> float:
    """Compute air vapor-pressure deficit in ``kPa``."""
    es = saturation_vapor_pressure_kpa(temp_c)
    ea = es * (clamp_rh_pct(rh_pct) / 100.0)
    return max(0.0, es - ea)


def leaf_vpd_kpa(air_temp_c: float, rh_pct: float, leaf_temp_c: float) -> float:
    """Compute leaf-to-air vapor-pressure deficit in ``kPa`` (clamped at ``0.0`` on condensation)."""
    es_leaf = saturation_vapor_pressure_kpa(leaf_temp_c)
    ea_air = actual_vapor_pressure_kpa(air_temp_c, rh_pct)
    return max(0.0, es_leaf - ea_air)


def dew_point_c(temp_c: float, rh_pct: float) -> float:
    """Compute analytical dew-point temperature in ``°C``."""
    clamped_rh = clamp_rh_pct(rh_pct)
    gamma = math.log(clamped_rh / 100.0) + (_MAGNUS_B * temp_c) / (_MAGNUS_C + temp_c)
    return (_MAGNUS_C * gamma) / (_MAGNUS_B - gamma)


def absolute_humidity_g_m3(temp_c: float, rh_pct: float) -> float:
    """Compute water-vapor mass concentration in ``g/m³`` from the ideal gas law."""
    ea_kpa = actual_vapor_pressure_kpa(temp_c, rh_pct)
    return (ea_kpa * _WATER_VAPOR_DENSITY_FACTOR) / (temp_c + _KELVIN_OFFSET)


def estimate_rh_at_temperature_pct(
    current_temp_c: float,
    current_rh_pct: float,
    target_temp_c: float,
) -> float:
    """Predict resulting ``RH%`` when an air parcel changes temperature at constant ``g/m³``.

    Used both for predicting pre-lights-off cooling RH spikes and for evaluating
    resistive-heating / compressor-dehumidifier thermal side effects.
    """
    ah_g_m3 = absolute_humidity_g_m3(current_temp_c, current_rh_pct)
    ea_at_target_kpa = (ah_g_m3 * (target_temp_c + _KELVIN_OFFSET)) / _WATER_VAPOR_DENSITY_FACTOR
    es_at_target_kpa = saturation_vapor_pressure_kpa(target_temp_c)
    raw_rh = (ea_at_target_kpa / es_at_target_kpa) * 100.0
    return clamp_rh_pct(raw_rh)


def effective_leaf_temperature_c(
    air_temp_c: float,
    *,
    is_lights_on: bool,
    ir_leaf_temp_c: float | None = None,
    day_offset_c: float = DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    night_offset_c: float = DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    minutes_since_light_transition: float | None = None,
    stomatal_ramp_minutes: float = DEFAULT_STOMATAL_RAMP_MINUTES,
    ir_clamp_delta_c: float = DEFAULT_IR_LEAF_CLAMP_DELTA_C,
) -> float:
    """Resolve effective leaf temperature using clamped IR telemetry or dynamic stomatal offsets.

    At lights-off, plant stomata close and transpirational leaf cooling subsides
    toward ``night_offset_c`` (``0.0 °C`` by default), preventing nighttime Leaf
    VPD from being falsely underestimated.
    """
    if ir_leaf_temp_c is not None and math.isfinite(ir_leaf_temp_c):
        # Clamp IR readings around air temp so mis-aimed probes (LEDs/walls) cannot skew VPD.
        bound = abs(ir_clamp_delta_c)
        return min(air_temp_c + bound, max(air_temp_c - bound, ir_leaf_temp_c))

    start_offset = night_offset_c if is_lights_on else day_offset_c
    target_offset = day_offset_c if is_lights_on else night_offset_c

    if (
        minutes_since_light_transition is None
        or stomatal_ramp_minutes <= 0.0
        or minutes_since_light_transition >= stomatal_ramp_minutes
    ):
        return air_temp_c + target_offset

    progress = max(0.0, minutes_since_light_transition) / stomatal_ramp_minutes
    interpolated_offset = start_offset + (target_offset - start_offset) * progress
    return air_temp_c + interpolated_offset


def compute_psychrometrics(
    air_temp_c: float,
    rh_pct: float,
    *,
    leaf_temp_c: float | None = None,
    min_dew_point_spread_c: float = DEFAULT_MIN_DEW_POINT_SPREAD_C,
) -> PsychrometricMetrics:
    """Compute the full psychrometric state of a zone."""
    clamped_rh = clamp_rh_pct(rh_pct)
    resolved_leaf_temp = air_temp_c if leaf_temp_c is None else leaf_temp_c

    es_air = saturation_vapor_pressure_kpa(air_temp_c)
    ea = es_air * (clamped_rh / 100.0)
    vpd_air = max(0.0, es_air - ea)
    vpd_leaf = leaf_vpd_kpa(air_temp_c, clamped_rh, resolved_leaf_temp)
    t_dew = dew_point_c(air_temp_c, clamped_rh)
    air_spread = air_temp_c - t_dew
    leaf_spread = resolved_leaf_temp - t_dew
    ah = (ea * _WATER_VAPOR_DENSITY_FACTOR) / (air_temp_c + _KELVIN_OFFSET)

    return PsychrometricMetrics(
        air_temp_c=round(air_temp_c, 3),
        relative_humidity_pct=round(clamped_rh, 3),
        leaf_temp_c=round(resolved_leaf_temp, 3),
        saturation_vapor_pressure_air_kpa=round(es_air, 4),
        actual_vapor_pressure_kpa=round(ea, 4),
        air_vpd_kpa=round(vpd_air, 4),
        leaf_vpd_kpa=round(vpd_leaf, 4),
        dew_point_c=round(t_dew, 3),
        air_dew_point_spread_c=round(air_spread, 3),
        leaf_dew_point_spread_c=round(leaf_spread, 3),
        absolute_humidity_g_m3=round(ah, 3),
        # Check leaf spread rather than air spread: cooler transpiring leaves condense first.
        condensation_risk=leaf_spread < min_dew_point_spread_c,
    )


def recovery_efficiencies(recovery_type: VentilationRecoveryType) -> tuple[float, float]:
    """Return ``(thermal_efficiency, moisture_efficiency)`` for a KWL/HRV/ERV unit."""
    if recovery_type is VentilationRecoveryType.HEAT_RECOVERY:
        return WRG_THERMAL_RECOVERY_EFFICIENCY, WRG_MOISTURE_RECOVERY_EFFICIENCY
    if recovery_type is VentilationRecoveryType.ENTHALPY:
        return ERV_THERMAL_RECOVERY_EFFICIENCY, ERV_MOISTURE_RECOVERY_EFFICIENCY
    return 0.0, 0.0


def evaluate_ventilation_feasibility(
    *,
    source_zone: ZoneKind,
    source_temp_c: float | None,
    source_rh_pct: float | None,
    target_zone: ZoneKind,
    target_temp_c: float | None,
    target_rh_pct: float | None,
    temp_deadband_c: float = DEFAULT_VENT_TEMP_DEADBAND_C,
    ah_deadband_g_m3: float = DEFAULT_VENT_AH_DEADBAND_G_M3,
    cooling_authority_floor_c: float = DEFAULT_COOLING_AUTHORITY_FLOOR_C,
    drying_authority_floor_g_m3: float = DEFAULT_DRYING_AUTHORITY_FLOOR_G_M3,
    recovery_type: VentilationRecoveryType = VentilationRecoveryType.NONE,
    summer_bypass: bool = False,
) -> VentilationFeasibility:
    """Evaluate whether drawing air from ``source_zone`` into ``target_zone`` helps or hurts.

    Evaluates temperature and absolute-humidity axes independently so a missing RH
    sensor does not discard temperature feasibility (CG-11 / CG-12). Non-finite or
    missing inputs fail closed on the affected axis and mark authority exhausted to
    freeze PI windup. When ``recovery_type`` models a KWL heat exchanger
    (``heat_recovery`` / WRG) or enthalpy exchanger (``enthalpy`` / ERV), post-exchanger
    effective supply air (``T_eff``, ``AH_eff``) is used; ``summer_bypass`` treats mild
    cool outdoor air (``>= 10 °C`` and cooler than room) as unrecovered, while without
    bypass cooling/heating requires an effective post-exchanger delta ``>= 1.5 °C`` (CG-19).
    """
    temp_known = (
        source_temp_c is not None
        and target_temp_c is not None
        and math.isfinite(source_temp_c)
        and math.isfinite(target_temp_c)
    )
    humidity_known = (
        temp_known
        and source_rh_pct is not None
        and target_rh_pct is not None
        and math.isfinite(source_rh_pct)
        and math.isfinite(target_rh_pct)
    )
    # Real KWL summer bypass dampers only open when outdoor air is cooler than the room and
    # above the winter comfort cutoff (>= 10 °C), preserving winter heat recovery automatically.
    bypass_active = (
        summer_bypass
        and recovery_type is not VentilationRecoveryType.NONE
        and temp_known
        and source_temp_c is not None
        and target_temp_c is not None
        and source_temp_c < target_temp_c
        and source_temp_c >= DEFAULT_SUMMER_BYPASS_MIN_OUTDOOR_TEMP_C
    )
    eff_recovery = VentilationRecoveryType.NONE if bypass_active else recovery_type
    eta_t, eta_h = recovery_efficiencies(eff_recovery)

    if temp_known and source_temp_c is not None and target_temp_c is not None:
        eff_source_temp_c = source_temp_c + eta_t * (target_temp_c - source_temp_c)
        temp_delta = round(eff_source_temp_c - target_temp_c, 3)
        if eff_recovery is VentilationRecoveryType.NONE:
            can_cool = eff_source_temp_c + temp_deadband_c < target_temp_c
            can_heat = eff_source_temp_c - temp_deadband_c > target_temp_c
            cooling_exhausted = target_temp_c <= (eff_source_temp_c + cooling_authority_floor_c)
        else:
            # Derive residual cooling/heating through the exchanger with a minimum effective delta
            # so large outdoor/room splits still cool while small deltas avoid wasted fan power.
            can_cool = (target_temp_c - eff_source_temp_c) >= RECOVERY_MIN_COOLING_DELTA_C
            can_heat = (eff_source_temp_c - target_temp_c) >= RECOVERY_MIN_COOLING_DELTA_C
            cooling_exhausted = not can_cool
    else:
        temp_delta = 0.0
        can_cool = False
        can_heat = False
        cooling_exhausted = True

    if (
        humidity_known
        and source_temp_c is not None
        and source_rh_pct is not None
        and target_temp_c is not None
        and target_rh_pct is not None
    ):
        source_ah = absolute_humidity_g_m3(source_temp_c, source_rh_pct)
        target_ah = absolute_humidity_g_m3(target_temp_c, target_rh_pct)
        eff_source_ah = source_ah + eta_h * (target_ah - source_ah)
        ah_delta = round(eff_source_ah - target_ah, 3)
        can_dehumidify = eff_source_ah + ah_deadband_g_m3 < target_ah
        can_humidify = eff_source_ah - ah_deadband_g_m3 > target_ah
        drying_exhausted = target_ah <= (eff_source_ah + drying_authority_floor_g_m3)
    else:
        ah_delta = 0.0
        can_dehumidify = False
        can_humidify = False
        drying_exhausted = True

    return VentilationFeasibility(
        source_zone=source_zone,
        target_zone=target_zone,
        temp_delta_c=temp_delta,
        absolute_humidity_delta_g_m3=ah_delta,
        can_cool_target=can_cool,
        can_heat_target=can_heat,
        can_dehumidify_target=can_dehumidify,
        can_humidify_target=can_humidify,
        cooling_authority_exhausted=cooling_exhausted,
        drying_authority_exhausted=drying_exhausted,
        temp_axis_known=temp_known,
        humidity_axis_known=humidity_known,
    )


def actuator_side_effect_profile(role: ActuatorRole) -> ActuatorSideEffectProfile:
    """Return the thermodynamic side-effect model for ``role``."""
    return _SIDE_EFFECT_PROFILES[role]


def would_dehumidifier_breach_temp_ceiling(
    current_temp_c: float,
    max_allowed_temp_c: float,
    *,
    estimated_temp_rise_c: float = 1.5,
) -> bool:
    """Return True if starting an in-zone compressor dehumidifier risks overheating buds."""
    return (current_temp_c + max(0.0, estimated_temp_rise_c)) > max_allowed_temp_c


def does_intake_worsen_dryness(
    *,
    tent_temp_c: float,
    tent_rh_pct: float,
    tent_leaf_temp_c: float,
    source_temp_c: float,
    source_rh_pct: float,
    vpd_active: bool,
    target_vpd_high_kpa: float | None = None,
    mix_fraction: float = 0.25,
) -> bool:
    """Return True when pulling ``source`` air into a warm, dry tent hurts RH/VPD balance.

    Uses a constant-``AH``/``T`` air-mixing step so a cool, moist basement intake that lowers
    both canopy temperature and Leaf VPD is recognized as synergistic rather than conflicting.
    """
    tent_ah = absolute_humidity_g_m3(tent_temp_c, tent_rh_pct)
    source_ah = absolute_humidity_g_m3(source_temp_c, source_rh_pct)
    if source_ah >= tent_ah - DEFAULT_VENT_AH_DEADBAND_G_M3:
        return False

    frac = min(1.0, max(0.05, mix_fraction))
    mix_temp = tent_temp_c + frac * (source_temp_c - tent_temp_c)
    mix_ah = tent_ah + frac * (source_ah - tent_ah)
    mix_ea = (mix_ah * (mix_temp + _KELVIN_OFFSET)) / _WATER_VAPOR_DENSITY_FACTOR
    mix_es = saturation_vapor_pressure_kpa(mix_temp)
    mix_rh = clamp_rh_pct((mix_ea / mix_es) * 100.0)

    if not vpd_active:
        return mix_rh < tent_rh_pct - 0.5

    leaf_offset = tent_leaf_temp_c - tent_temp_c
    tent_vpd = leaf_vpd_kpa(tent_temp_c, tent_rh_pct, tent_leaf_temp_c)
    mix_vpd = leaf_vpd_kpa(mix_temp, mix_rh, mix_temp + leaf_offset)
    if target_vpd_high_kpa is not None and mix_vpd <= target_vpd_high_kpa:
        return False
    return not (mix_vpd < tent_vpd - 0.05 and mix_rh >= tent_rh_pct - 0.5)


def carbon_filter_wear_multiplier(rh_pct: float) -> float:
    """Compute humidity-accelerated activated-carbon wear factor (>= 1.0).

    Below ``60% RH`` carbon operates at nominal wear (``1.0x``). Above ``60% RH``
    water vapor competes for micropores, accelerating wear quadratically.
    """
    clamped_rh = clamp_rh_pct(rh_pct)
    if clamped_rh <= CARBON_FILTER_WEAR_BASE_RH_PCT:
        return 1.0
    excess_decades = (clamped_rh - CARBON_FILTER_WEAR_BASE_RH_PCT) / 10.0
    return round(1.0 + (excess_decades * excess_decades), 4)
