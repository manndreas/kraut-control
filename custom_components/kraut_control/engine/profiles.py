"""Built-in horticulture lifecycle presets, genetics scaling, and substrate profiles."""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final

from ..const import (
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CARBON_FILTER_MAX_RH_PCT,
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


def get_phase_profile(phase: GrowthPhase) -> PhaseProfile:
    """Return the built-in horticultural profile for ``phase``."""
    return PHASE_PROFILES[phase]


def get_substrate_profile(substrate: SubstrateType) -> SubstrateProfile:
    """Return the built-in irrigation steering profile for ``substrate``."""
    return SUBSTRATE_PROFILES[substrate]


def dli_from_ppfd(ppfd_umol: float, hours_on: float) -> float:
    """Compute Daily Light Integral (``mol/m²/d``) from instantaneous PPFD and hours on."""
    if (
        not math.isfinite(ppfd_umol)
        or not math.isfinite(hours_on)
        or ppfd_umol <= 0.0
        or hours_on <= 0.0
    ):
        return 0.0
    clamped_hours = min(24.0, hours_on)
    return round((ppfd_umol * clamped_hours * _SECONDS_PER_HOUR) / _UMOL_PER_MOL, 3)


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

    effective_max_rh = profile.hard_max_rh_pct
    rh_low = profile.target_rh_pct.low
    rh_high = profile.target_rh_pct.high
    akf_cap_active = False

    # Cap tent RH to protect activated carbon unless a propagation dome isolates high humidity.
    if carbon_filter_installed and not propagation_dome_used and effective_max_rh > akf_max_rh_pct:
        effective_max_rh = akf_max_rh_pct
        akf_cap_active = True
        rh_high = min(rh_high, akf_max_rh_pct)
        rh_low = min(rh_low, rh_high)

    clamped_low = min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, round(rh_low, 2)))
    clamped_high = min(MAX_VALID_RH_PCT, max(clamped_low, round(rh_high, 2)))
    target_rh = RangeBand(
        low=clamped_low,
        high=clamped_high,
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
        effective_max_rh_pct=min(
            MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, round(effective_max_rh, 2))
        ),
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


PLAN_PHASES: Final[tuple[GrowthPhase, ...]] = (
    GrowthPhase.SEEDLING,
    GrowthPhase.EARLY_VEG,
    GrowthPhase.LATE_VEG,
    GrowthPhase.STRETCH,
    GrowthPhase.EARLY_FLOWER,
    GrowthPhase.LATE_FLOWER,
    GrowthPhase.DRYING,
)

DEFAULT_PHOTOPERIOD_PHASE_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    {
        GrowthPhase.SEEDLING: 15,
        GrowthPhase.EARLY_VEG: 15,
        GrowthPhase.LATE_VEG: 10,
        GrowthPhase.STRETCH: 20,
        GrowthPhase.EARLY_FLOWER: 21,
        GrowthPhase.LATE_FLOWER: 7,
        GrowthPhase.DRYING: 7,
    }
)

DEFAULT_AUTOFLOWER_PHASE_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    {
        GrowthPhase.SEEDLING: 14,
        GrowthPhase.EARLY_VEG: 13,
        GrowthPhase.LATE_VEG: 7,
        GrowthPhase.STRETCH: 12,
        GrowthPhase.EARLY_FLOWER: 14,
        GrowthPhase.LATE_FLOWER: 5,
        GrowthPhase.DRYING: 7,
    }
)


def default_phase_plan_days(genetics: GeneticsType) -> dict[GrowthPhase, int]:
    """Return a mutable copy of typical per-phase durations (days) for ``genetics``."""
    base = (
        DEFAULT_AUTOFLOWER_PHASE_DAYS
        if genetics is GeneticsType.AUTOFLOWER
        else DEFAULT_PHOTOPERIOD_PHASE_DAYS
    )
    return {phase: base[phase] for phase in PLAN_PHASES}


def resolve_phase_plan_days(
    genetics: GeneticsType,
    custom_plan: Mapping[str, int] | None = None,
) -> dict[GrowthPhase, int]:
    """Resolve effective per-phase planned durations overlaying valid ``custom_plan`` overrides."""
    resolved = default_phase_plan_days(genetics)
    if not custom_plan:
        return resolved
    for phase in PLAN_PHASES:
        raw = custom_plan.get(phase.value)
        if isinstance(raw, int) and not isinstance(raw, bool) and 1 <= raw <= 365:
            resolved[phase] = raw
    return resolved


def is_phase_plan_due(
    *,
    active_phase: GrowthPhase,
    phase_day: int,
    genetics: GeneticsType,
    custom_plan: Mapping[str, int] | None = None,
) -> tuple[bool, int | None]:
    """Return ``(is_due, planned_days)`` when ``phase_day`` exceeds the phase's planned days.

    ``phase_day`` is 1-indexed (day 1 = first 24h), so ``phase_day > planned`` fires once the
    full planned duration has elapsed rather than prematurely on the final morning.
    """
    if active_phase not in PLAN_PHASES:
        return False, None
    planned = resolve_phase_plan_days(genetics, custom_plan)[active_phase]
    return int(phase_day) > planned, planned


def _cumulative_remaining_days(
    phase_days: Mapping[GrowthPhase, int],
) -> dict[GrowthPhase, int]:
    """Compute cumulative remaining run days from each phase start through Drying."""
    out: dict[GrowthPhase, int] = {GrowthPhase.CURING: 0}
    running = 0
    for phase in reversed(PLAN_PHASES):
        running += phase_days[phase]
        out[phase] = running
    return out


_PHOTOPERIOD_REMAINING_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    _cumulative_remaining_days(DEFAULT_PHOTOPERIOD_PHASE_DAYS)
)

_AUTOFLOWER_REMAINING_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    _cumulative_remaining_days(DEFAULT_AUTOFLOWER_PHASE_DAYS)
)


@dataclass(frozen=True, slots=True)
class ProjectedRunCost:
    """Transparent projected electricity cost summary for the active grow run."""

    projected_total_cost: float
    projected_total_kwh: float
    avg_daily_kwh: float
    avg_daily_cost: float
    assumed_remaining_days: int
    elapsed_days: float


_PHASE_REMAINING_FLOOR_NEXT: Final[Mapping[GrowthPhase, GrowthPhase | None]] = MappingProxyType(
    {
        GrowthPhase.SEEDLING: GrowthPhase.EARLY_VEG,
        GrowthPhase.EARLY_VEG: GrowthPhase.LATE_VEG,
        GrowthPhase.LATE_VEG: GrowthPhase.STRETCH,
        GrowthPhase.STRETCH: GrowthPhase.EARLY_FLOWER,
        GrowthPhase.EARLY_FLOWER: GrowthPhase.LATE_FLOWER,
        GrowthPhase.LATE_FLOWER: GrowthPhase.DRYING,
        GrowthPhase.DRYING: None,
        GrowthPhase.CURING: None,
    }
)


def estimate_remaining_run_days(
    phase: GrowthPhase,
    genetics: GeneticsType,
    *,
    phase_day: int = 1,
    phase_plan: Mapping[str, int] | None = None,
) -> int:
    """Return typical or planned remaining run days adjusted for elapsed days in ``phase``."""
    table: Mapping[GrowthPhase, int] = (
        _cumulative_remaining_days(resolve_phase_plan_days(genetics, phase_plan))
        if phase_plan
        else (
            _AUTOFLOWER_REMAINING_DAYS
            if genetics is GeneticsType.AUTOFLOWER
            else _PHOTOPERIOD_REMAINING_DAYS
        )
    )
    base = table.get(phase, 0)
    if base <= 0:
        return 0
    elapsed_in_phase = max(0, int(phase_day) - 1)
    next_phase = _PHASE_REMAINING_FLOOR_NEXT.get(phase)
    # Clamp to the next phase's remaining-days baseline (or 1d in Drying) so overdue phases
    # never under-project remaining downstream stages.
    floor = table.get(next_phase, 1) if next_phase is not None else 1
    return max(floor, base - elapsed_in_phase)


def project_run_electricity_cost(
    *,
    current_energy_kwh: float,
    elapsed_hours: float,
    price_per_kwh: float,
    phase: GrowthPhase,
    genetics: GeneticsType,
    phase_day: int = 1,
    phase_plan: Mapping[str, int] | None = None,
    min_warmup_hours: float = 24.0,
) -> ProjectedRunCost | None:
    """Project total run electricity cost from observed daily average + remaining days.

    Returns ``None`` before ``min_warmup_hours`` of runtime have elapsed (except in
    ``CURING``, where ``assumed_remaining_days == 0`` so actual accrued cost is final).
    """
    if not (
        math.isfinite(current_energy_kwh)
        and math.isfinite(elapsed_hours)
        and math.isfinite(price_per_kwh)
        and math.isfinite(min_warmup_hours)
    ):
        return None
    remaining_days = estimate_remaining_run_days(
        phase, genetics, phase_day=phase_day, phase_plan=phase_plan
    )
    safe_kwh = max(0.0, float(current_energy_kwh))
    safe_price = max(0.0, float(price_per_kwh))
    safe_elapsed_hours = max(0.0, float(elapsed_hours))
    elapsed_days = safe_elapsed_hours / 24.0

    if remaining_days == 0:
        # Require >= 1h runtime before dividing to avoid exploding daily averages on fresh runs.
        avg_daily_kwh = safe_kwh / elapsed_days if elapsed_days >= (1.0 / 24.0) else 0.0
        avg_daily_cost = avg_daily_kwh * safe_price
        return ProjectedRunCost(
            projected_total_cost=round(safe_kwh * safe_price, 2),
            projected_total_kwh=round(safe_kwh, 2),
            avg_daily_kwh=round(avg_daily_kwh, 2),
            avg_daily_cost=round(avg_daily_cost, 2),
            assumed_remaining_days=0,
            elapsed_days=round(elapsed_days, 2),
        )

    if safe_elapsed_hours < max(1.0, float(min_warmup_hours)) or safe_kwh <= 0.0:
        return None

    avg_daily_kwh = safe_kwh / elapsed_days
    avg_daily_cost = avg_daily_kwh * safe_price
    projected_total_kwh = safe_kwh + (avg_daily_kwh * remaining_days)
    projected_total_cost = round(projected_total_kwh * safe_price, 2)
    return ProjectedRunCost(
        projected_total_cost=projected_total_cost,
        projected_total_kwh=round(projected_total_kwh, 2),
        avg_daily_kwh=round(avg_daily_kwh, 2),
        avg_daily_cost=round(avg_daily_cost, 2),
        assumed_remaining_days=remaining_days,
        elapsed_days=round(elapsed_days, 2),
    )
