"""Built-in horticulture lifecycle presets, genetics scaling, and substrate profiles."""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import replace
from types import MappingProxyType
from typing import Final

from ..const import (
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CARBON_FILTER_MAX_RH_PCT,
    DEFAULT_MANUAL_MAX_RH_NO_AKF_PCT,
    DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
    DEFAULT_MANUAL_RH_HALF_BAND_PCT,
    DEFAULT_MANUAL_RH_HEADROOM_PCT,
    DEFAULT_MANUAL_TARGET_RH_PCT,
    DEFAULT_MANUAL_TARGET_TEMP_C,
    DEFAULT_MANUAL_TARGET_VPD_KPA,
    DEFAULT_MANUAL_TEMP_HALF_BAND_C,
    DEFAULT_MANUAL_VPD_HALF_BAND_KPA,
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
    FLOWER_MIN_DEW_POINT_SPREAD_C,
    LATE_FLOWER_MIN_DEW_POINT_SPREAD_C,
    MAX_VALID_RH_PCT,
    MIN_VALID_RH_PCT,
)
from .models import (
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    ManualTargetMode,
    PhaseProfile,
    RangeBand,
    SubstrateProfile,
    SubstrateType,
)

_SECONDS_PER_HOUR: Final = 3600.0
_UMOL_PER_MOL: Final = 1_000_000.0

PHASE_PROFILES: Final[Mapping[GrowthPhase, PhaseProfile]] = MappingProxyType(
    {
        GrowthPhase.SEEDLING: PhaseProfile(
            phase=GrowthPhase.SEEDLING,
            photoperiod_hours_on=18.0,
            day_temp_c=RangeBand(24.0, 25.0),
            night_temp_c=RangeBand(21.5, 22.5),
            target_rh_pct=RangeBand(65.0, 72.0),
            hard_max_rh_pct=75.0,
            target_leaf_vpd_kpa=RangeBand(0.4, 0.8),
            target_dli_mol_m2_d=RangeBand(12.0, 18.0),
            min_dew_point_spread_c=DEFAULT_MIN_DEW_POINT_SPREAD_C,
            default_light_intensity_pct=35.0,
        ),
        GrowthPhase.EARLY_VEG: PhaseProfile(
            phase=GrowthPhase.EARLY_VEG,
            photoperiod_hours_on=18.0,
            day_temp_c=RangeBand(24.5, 25.5),
            night_temp_c=RangeBand(21.0, 22.0),
            target_rh_pct=RangeBand(60.0, 65.0),
            hard_max_rh_pct=68.0,
            target_leaf_vpd_kpa=RangeBand(0.8, 1.0),
            target_dli_mol_m2_d=RangeBand(20.0, 30.0),
            min_dew_point_spread_c=DEFAULT_MIN_DEW_POINT_SPREAD_C,
            default_light_intensity_pct=55.0,
        ),
        GrowthPhase.LATE_VEG: PhaseProfile(
            phase=GrowthPhase.LATE_VEG,
            photoperiod_hours_on=18.0,
            day_temp_c=RangeBand(24.5, 25.5),
            night_temp_c=RangeBand(20.5, 21.5),
            target_rh_pct=RangeBand(55.0, 60.0),
            hard_max_rh_pct=65.0,
            target_leaf_vpd_kpa=RangeBand(0.9, 1.2),
            target_dli_mol_m2_d=RangeBand(30.0, 40.0),
            min_dew_point_spread_c=DEFAULT_MIN_DEW_POINT_SPREAD_C,
            default_light_intensity_pct=75.0,
        ),
        GrowthPhase.STRETCH: PhaseProfile(
            phase=GrowthPhase.STRETCH,
            photoperiod_hours_on=12.0,
            day_temp_c=RangeBand(24.0, 25.0),
            night_temp_c=RangeBand(22.0, 23.0),
            target_rh_pct=RangeBand(52.0, 58.0),
            hard_max_rh_pct=62.0,
            target_leaf_vpd_kpa=RangeBand(1.0, 1.3),
            target_dli_mol_m2_d=RangeBand(35.0, 45.0),
            min_dew_point_spread_c=FLOWER_MIN_DEW_POINT_SPREAD_C,
            dark_period_light_leak_guard=True,
            default_light_intensity_pct=85.0,
        ),
        GrowthPhase.EARLY_FLOWER: PhaseProfile(
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod_hours_on=12.0,
            day_temp_c=RangeBand(24.0, 25.0),
            night_temp_c=RangeBand(20.0, 21.0),
            target_rh_pct=RangeBand(48.0, 52.0),
            hard_max_rh_pct=58.0,
            target_leaf_vpd_kpa=RangeBand(1.2, 1.4),
            target_dli_mol_m2_d=RangeBand(40.0, 50.0),
            min_dew_point_spread_c=FLOWER_MIN_DEW_POINT_SPREAD_C,
            dark_period_light_leak_guard=True,
            default_light_intensity_pct=100.0,
        ),
        GrowthPhase.LATE_FLOWER: PhaseProfile(
            phase=GrowthPhase.LATE_FLOWER,
            photoperiod_hours_on=12.0,
            day_temp_c=RangeBand(22.0, 24.0),
            night_temp_c=RangeBand(18.0, 20.0),
            target_rh_pct=RangeBand(42.0, 48.0),
            hard_max_rh_pct=52.0,
            target_leaf_vpd_kpa=RangeBand(1.3, 1.6),
            target_dli_mol_m2_d=RangeBand(35.0, 45.0),
            min_dew_point_spread_c=LATE_FLOWER_MIN_DEW_POINT_SPREAD_C,
            dark_period_light_leak_guard=True,
            default_light_intensity_pct=95.0,
        ),
        GrowthPhase.DRYING: PhaseProfile(
            phase=GrowthPhase.DRYING,
            photoperiod_hours_on=0.0,
            day_temp_c=RangeBand(18.0, 20.0),
            night_temp_c=RangeBand(18.0, 20.0),
            target_rh_pct=RangeBand(55.0, 60.0),
            hard_max_rh_pct=62.0,
            target_leaf_vpd_kpa=RangeBand(0.75, 1.05),
            target_dli_mol_m2_d=None,
            min_dew_point_spread_c=FLOWER_MIN_DEW_POINT_SPREAD_C,
            lock_light_off=True,
            allow_circulation_humidity_boost=False,
            enforce_odor_negative_pressure=True,
            default_light_intensity_pct=0.0,
        ),
        GrowthPhase.CURING: PhaseProfile(
            phase=GrowthPhase.CURING,
            photoperiod_hours_on=0.0,
            day_temp_c=RangeBand(17.0, 21.0),
            night_temp_c=RangeBand(17.0, 21.0),
            target_rh_pct=RangeBand(58.0, 62.0),
            hard_max_rh_pct=64.0,
            target_leaf_vpd_kpa=None,
            target_dli_mol_m2_d=None,
            min_dew_point_spread_c=FLOWER_MIN_DEW_POINT_SPREAD_C,
            lock_light_off=True,
            allow_circulation_humidity_boost=False,
            enforce_odor_negative_pressure=False,
            default_light_intensity_pct=0.0,
        ),
    }
)

SUBSTRATE_PROFILES: Final[Mapping[SubstrateType, SubstrateProfile]] = MappingProxyType(
    {
        SubstrateType.STANDARD_SOIL: SubstrateProfile(
            substrate=SubstrateType.STANDARD_SOIL,
            veg_vwc_pct=RangeBand(38.0, 62.0),
            flower_vwc_pct=RangeBand(32.0, 58.0),
            pulse_seconds=20,
            soak_minutes=5,
            post_lights_on_delay_minutes=30,
            pre_lights_off_cutoff_minutes=120,
            min_delta_vwc_pct=1.5,
            max_unresponsive_pulses=3,
        ),
        SubstrateType.LIVING_SOIL: SubstrateProfile(
            substrate=SubstrateType.LIVING_SOIL,
            veg_vwc_pct=RangeBand(48.0, 60.0),
            flower_vwc_pct=RangeBand(45.0, 56.0),
            pulse_seconds=15,
            soak_minutes=8,
            post_lights_on_delay_minutes=30,
            pre_lights_off_cutoff_minutes=150,
            min_delta_vwc_pct=1.0,
            max_unresponsive_pulses=3,
        ),
        SubstrateType.COCO_ROCKWOOL: SubstrateProfile(
            substrate=SubstrateType.COCO_ROCKWOOL,
            veg_vwc_pct=RangeBand(50.0, 68.0),
            flower_vwc_pct=RangeBand(35.0, 62.0),
            pulse_seconds=12,
            soak_minutes=4,
            post_lights_on_delay_minutes=90,
            pre_lights_off_cutoff_minutes=180,
            min_delta_vwc_pct=2.0,
            max_unresponsive_pulses=2,
        ),
    }
)

PLAN_PHASES: Final[tuple[GrowthPhase, ...]] = (
    GrowthPhase.SEEDLING,
    GrowthPhase.EARLY_VEG,
    GrowthPhase.LATE_VEG,
    GrowthPhase.STRETCH,
    GrowthPhase.EARLY_FLOWER,
    GrowthPhase.LATE_FLOWER,
    GrowthPhase.DRYING,
)


def get_phase_profile(phase: GrowthPhase) -> PhaseProfile:
    """Return the built-in horticultural profile for ``phase``."""
    return PHASE_PROFILES[phase]


def get_substrate_profile(substrate: SubstrateType) -> SubstrateProfile:
    """Return the built-in irrigation steering profile for ``substrate``."""
    return SUBSTRATE_PROFILES[substrate]


def ppfd_from_dli(dli_mol_m2_d: float, hours_on: float) -> float:
    """Compute target canopy PPFD (``µmol/m²/s``) required to reach ``dli_mol_m2_d``."""
    if (
        not math.isfinite(dli_mol_m2_d)
        or not math.isfinite(hours_on)
        or dli_mol_m2_d <= 0.0
        or hours_on <= 0.0
    ):
        return 0.0
    clamped_hours = min(24.0, hours_on)
    return round((dli_mol_m2_d * _UMOL_PER_MOL) / (clamped_hours * _SECONDS_PER_HOUR), 1)


def _apply_akf_rh_cap(
    *,
    phase: GrowthPhase,
    rh_low: float,
    rh_high: float,
    raw_max_rh: float,
    carbon_filter_installed: bool,
    propagation_dome_used: bool,
    akf_max_rh_pct: float,
    clamp_target_band: bool = True,
    fallback_akf_cap_active: bool = False,
) -> tuple[RangeBand, float, bool]:
    """Apply AKF RH ceiling (relaxed only for Seedling domes) and clamp into valid bounds."""
    # Propagation dome only relaxes AKF RH ceilings during Seedling, never Veg/Flower/Drying.
    dome_active = propagation_dome_used and phase is GrowthPhase.SEEDLING
    hard_max_rh = raw_max_rh
    akf_cap_active = False
    if carbon_filter_installed and not dome_active:
        if raw_max_rh > akf_max_rh_pct:
            hard_max_rh = akf_max_rh_pct
            akf_cap_active = True
            if clamp_target_band:
                rh_high = min(rh_high, akf_max_rh_pct)
                rh_low = min(rh_low, rh_high)
        else:
            akf_cap_active = fallback_akf_cap_active

    clamped_low = min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, round(rh_low, 2)))
    clamped_high = min(MAX_VALID_RH_PCT, max(clamped_low, round(rh_high, 2)))
    effective_max_rh = min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, round(hard_max_rh, 2)))
    return RangeBand(low=clamped_low, high=clamped_high), effective_max_rh, akf_cap_active


def resolve_effective_targets(
    phase: GrowthPhase | PhaseProfile,
    *,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    hours_on_override: float | None = None,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    akf_max_rh_pct: float = DEFAULT_CARBON_FILTER_MAX_RH_PCT,
    day_temp_offset_c: float = 0.0,
    night_temp_offset_c: float = 0.0,
    vpd_offset_kpa: float = 0.0,
) -> EffectivePhaseTargets:
    """Resolve effective targets after applying genetics, AKF moisture caps, and user offsets."""
    profile = phase if isinstance(phase, PhaseProfile) else PHASE_PROFILES[phase]

    # Precedence: lock_light_off (drying/curing) always wins; autoflowers skip dark leak guard.
    if profile.lock_light_off:
        hours_on = 0.0
        leak_guard = False
    elif hours_on_override is not None:
        hours_on = min(24.0, max(0.0, hours_on_override))
        leak_guard = profile.dark_period_light_leak_guard and genetics is GeneticsType.PHOTOPERIOD
    elif genetics is GeneticsType.AUTOFLOWER:
        hours_on = min(24.0, max(1.0, autoflower_hours_on))
        leak_guard = False
    else:
        hours_on = profile.photoperiod_hours_on
        leak_guard = profile.dark_period_light_leak_guard

    hours_off = round(24.0 - hours_on, 4)

    target_rh, effective_max_rh, akf_cap_active = _apply_akf_rh_cap(
        phase=profile.phase,
        rh_low=profile.target_rh_pct.low,
        rh_high=profile.target_rh_pct.high,
        raw_max_rh=profile.hard_max_rh_pct,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
        akf_max_rh_pct=akf_max_rh_pct,
    )

    day_temp = profile.day_temp_c.shifted(day_temp_offset_c)
    night_temp = profile.night_temp_c.shifted(night_temp_offset_c)

    target_vpd = (
        profile.target_leaf_vpd_kpa.shifted(vpd_offset_kpa, floor=0.1, ceiling=3.0)
        if profile.target_leaf_vpd_kpa is not None
        else None
    )

    # Derive PPFD from DLI using effective hours_on so 18h autoflowers target lower PPFD.
    target_ppfd: RangeBand | None = None
    if profile.target_dli_mol_m2_d is not None and hours_on > 0.0:
        target_ppfd = RangeBand(
            low=ppfd_from_dli(profile.target_dli_mol_m2_d.low, hours_on),
            high=ppfd_from_dli(profile.target_dli_mol_m2_d.high, hours_on),
        )

    return EffectivePhaseTargets(
        phase=profile.phase,
        genetics=genetics,
        hours_on=hours_on,
        hours_off=hours_off,
        day_temp_c=day_temp,
        night_temp_c=night_temp,
        target_rh_pct=target_rh,
        effective_max_rh_pct=effective_max_rh,
        akf_rh_cap_active=akf_cap_active,
        target_leaf_vpd_kpa=target_vpd,
        target_dli_mol_m2_d=profile.target_dli_mol_m2_d,
        target_ppfd_umol=target_ppfd,
        min_dew_point_spread_c=profile.min_dew_point_spread_c,
        lock_light_off=profile.lock_light_off,
        dark_period_light_leak_guard=leak_guard,
        allow_circulation_humidity_boost=profile.allow_circulation_humidity_boost,
        enforce_odor_negative_pressure=profile.enforce_odor_negative_pressure,
        default_light_intensity_pct=profile.default_light_intensity_pct,
    )


def resolve_manual_targets(
    base_targets: EffectivePhaseTargets,
    *,
    target_mode: ManualTargetMode = ManualTargetMode.TEMP_VPD,
    target_temp_c: float = DEFAULT_MANUAL_TARGET_TEMP_C,
    target_rh_pct: float = DEFAULT_MANUAL_TARGET_RH_PCT,
    target_vpd_kpa: float = DEFAULT_MANUAL_TARGET_VPD_KPA,
    night_temp_drop_c: float = DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    akf_max_rh_pct: float = DEFAULT_CARBON_FILTER_MAX_RH_PCT,
) -> EffectivePhaseTargets:
    """Overlay user manual climate targets onto ``base_targets`` while keeping safety & light rules."""
    controls_temp = target_mode.controls_temperature
    controls_rh = target_mode.controls_rh
    controls_vpd = target_mode.controls_vpd

    if controls_temp:
        safe_temp = target_temp_c if math.isfinite(target_temp_c) else DEFAULT_MANUAL_TARGET_TEMP_C
        clamped_temp = min(32.0, max(12.0, round(safe_temp, 1)))
        safe_drop = (
            night_temp_drop_c
            if math.isfinite(night_temp_drop_c)
            else DEFAULT_MANUAL_NIGHT_TEMP_DROP_C
        )
        clamped_drop = min(8.0, max(0.0, round(safe_drop, 1)))
        day_temp = RangeBand(
            low=round(clamped_temp - DEFAULT_MANUAL_TEMP_HALF_BAND_C, 2),
            high=round(clamped_temp + DEFAULT_MANUAL_TEMP_HALF_BAND_C, 2),
        )
        # Keep night band low >= 12.0 °C to match ClimateEntity min_temp.
        night_mid = max(12.5, round(clamped_temp - clamped_drop, 1))
        night_temp = RangeBand(
            low=round(night_mid - DEFAULT_MANUAL_TEMP_HALF_BAND_C, 2),
            high=round(night_mid + DEFAULT_MANUAL_TEMP_HALF_BAND_C, 2),
        )
    else:
        day_temp = base_targets.day_temp_c
        night_temp = base_targets.night_temp_c

    if controls_rh:
        safe_rh = target_rh_pct if math.isfinite(target_rh_pct) else DEFAULT_MANUAL_TARGET_RH_PCT
        clamped_rh = min(80.0, max(25.0, round(safe_rh, 1)))
        rh_low = clamped_rh - DEFAULT_MANUAL_RH_HALF_BAND_PCT
        rh_high = clamped_rh + DEFAULT_MANUAL_RH_HALF_BAND_PCT
        # Preserve tighter phase mold ceilings when the manual RH target fits below them,
        # while giving explicit higher RH targets >=4 %RH headroom above the target band.
        raw_max_rh = max(
            base_targets.effective_max_rh_pct, rh_high + DEFAULT_MANUAL_RH_HEADROOM_PCT
        )
    elif controls_vpd:
        rh_low = base_targets.target_rh_pct.low
        rh_high = base_targets.target_rh_pct.high
        raw_max_rh = max(base_targets.effective_max_rh_pct, DEFAULT_MANUAL_MAX_RH_NO_AKF_PCT)
    else:
        # Pure thermostat mode (temp_only): keep the underlying phase Botrytis/AKF mold ceiling intact.
        rh_low = base_targets.target_rh_pct.low
        rh_high = base_targets.target_rh_pct.high
        raw_max_rh = base_targets.effective_max_rh_pct

    target_rh, effective_max_rh, akf_cap_active = _apply_akf_rh_cap(
        phase=base_targets.phase,
        rh_low=rh_low,
        rh_high=rh_high,
        raw_max_rh=raw_max_rh,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
        akf_max_rh_pct=akf_max_rh_pct,
        clamp_target_band=controls_rh,
        fallback_akf_cap_active=(
            base_targets.akf_rh_cap_active if (not controls_rh and not controls_vpd) else False
        ),
    )

    if controls_vpd:
        safe_vpd = (
            target_vpd_kpa if math.isfinite(target_vpd_kpa) else DEFAULT_MANUAL_TARGET_VPD_KPA
        )
        clamped_vpd = min(2.2, max(0.3, round(safe_vpd, 2)))
        target_vpd: RangeBand | None = RangeBand(
            low=max(0.1, round(clamped_vpd - DEFAULT_MANUAL_VPD_HALF_BAND_KPA, 2)),
            high=min(3.0, round(clamped_vpd + DEFAULT_MANUAL_VPD_HALF_BAND_KPA, 2)),
        )
    else:
        target_vpd = None

    return replace(
        base_targets,
        day_temp_c=day_temp,
        night_temp_c=night_temp,
        target_rh_pct=target_rh,
        effective_max_rh_pct=effective_max_rh,
        akf_rh_cap_active=akf_cap_active,
        target_leaf_vpd_kpa=target_vpd,
        control_temperature=controls_temp,
        control_rh=controls_rh,
        vpd_control_24h=controls_vpd,
        is_manual_targets=True,
        manual_target_mode=target_mode,
    )
