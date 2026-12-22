"""Built-in horticulture lifecycle presets, genetics scaling, and substrate profiles."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final, Literal

from ..const import (
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CARBON_FILTER_MAX_RH_PCT,
    DEFAULT_FORECAST_DRYING_BASELINE_FACTOR,
    DEFAULT_FORECAST_INITIAL_LIGHT_SHARE,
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


type ForecastMethod = Literal["light_index", "phase_history", "dim_curve", "actual_final"]
type PhaseForecastSource = Literal["current_measured", "prior_history", "dim_curve", "light_index"]


@dataclass(frozen=True, slots=True)
class PhaseForecastSegment:
    """Projected remaining energy and cost for one lifecycle phase (#34)."""

    phase: str
    remaining_days: int
    projected_daily_kwh: float
    projected_kwh: float
    projected_cost: float
    source: PhaseForecastSource


@dataclass(frozen=True, slots=True)
class ProjectedRunCost:
    """Transparent phase-aware projected electricity cost summary for the active grow run (#34)."""

    projected_total_cost: float
    projected_total_kwh: float
    avg_daily_kwh: float
    avg_daily_cost: float
    assumed_remaining_days: int
    elapsed_days: float
    projected_total_cost_low: float = 0.0
    projected_total_cost_high: float = 0.0
    forecast_method: ForecastMethod = "light_index"
    phase_breakdown: tuple[PhaseForecastSegment, ...] = ()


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


_MIN_PHASE_HOURS_FOR_DIRECT_RATE: Final = 12.0


def phase_light_schedule(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    hours_on_override: float | None = None,
    intensity_override_pct: float | None = None,
) -> tuple[float, float]:
    """Return ``(hours_on, intensity_pct)`` used to model energy scaling for ``phase``."""
    profile = PHASE_PROFILES[phase]
    if profile.lock_light_off:
        return 0.0, 0.0
    if hours_on_override is not None and math.isfinite(hours_on_override):
        hours_on = min(24.0, max(0.0, float(hours_on_override)))
    elif genetics is GeneticsType.AUTOFLOWER:
        hours_on = min(24.0, max(1.0, float(autoflower_hours_on)))
    else:
        hours_on = profile.photoperiod_hours_on
    if intensity_override_pct is not None and math.isfinite(intensity_override_pct):
        intensity = min(100.0, max(0.0, float(intensity_override_pct)))
    else:
        intensity = profile.default_light_intensity_pct
    return hours_on, intensity


def phase_light_index(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    hours_on_override: float | None = None,
    intensity_override_pct: float | None = None,
) -> float:
    """Return dimensionless daily light index ``L = intensity% * hours_on / 100``."""
    hours_on, intensity = phase_light_schedule(
        phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        hours_on_override=hours_on_override,
        intensity_override_pct=intensity_override_pct,
    )
    return round((intensity * hours_on) / 100.0, 4)


def interpolate_dim_curve_watts(
    dim_curve: Mapping[int, float],
    intensity_pct: float,
) -> float | None:
    """Estimate lamp wattage at ``intensity_pct`` from calibrated 10%-step dim buckets."""
    if not dim_curve or not math.isfinite(intensity_pct):
        return None
    clamped = min(100.0, max(0.0, float(intensity_pct)))
    if clamped <= 0.0:
        return 0.0
    points = sorted(
        (int(k), float(v))
        for k, v in dim_curve.items()
        if 1 <= int(k) <= 100 and math.isfinite(v) and v > 0.0
    )
    if not points:
        return None
    # Anchor at (0%, 0 W) so piecewise-linear interpolation covers low dim levels cleanly.
    anchors: list[tuple[float, float]] = [(0.0, 0.0), *((float(k), w) for k, w in points)]
    for idx in range(len(anchors) - 1):
        x0, y0 = anchors[idx]
        x1, y1 = anchors[idx + 1]
        if x0 <= clamped <= x1:
            span = max(1e-6, x1 - x0)
            return y0 + ((clamped - x0) / span) * (y1 - y0)
    # Above highest observed bucket: scale proportionally from the highest observed point.
    max_x, max_y = anchors[-1]
    return max_y * (clamped / max(1.0, max_x))


def _remaining_days_by_phase(
    phase: GrowthPhase,
    genetics: GeneticsType,
    *,
    phase_day: int,
    phase_plan: Mapping[str, int] | None,
) -> tuple[tuple[GrowthPhase, int], ...]:
    """Split ``estimate_remaining_run_days`` into exact per-phase remaining day segments."""
    if phase not in PLAN_PHASES:
        return ()
    plan_days = resolve_phase_plan_days(genetics, phase_plan)
    start_idx = PLAN_PHASES.index(phase)
    elapsed_in_phase = max(0, int(phase_day) - 1)
    segments: list[tuple[GrowthPhase, int]] = []
    for idx in range(start_idx, len(PLAN_PHASES)):
        p = PLAN_PHASES[idx]
        if idx == start_idx:
            rem = (
                max(1, plan_days[p] - elapsed_in_phase)
                if p is GrowthPhase.DRYING
                else max(0, plan_days[p] - elapsed_in_phase)
            )
        else:
            rem = plan_days[p]
        if rem > 0:
            segments.append((p, rem))
    return tuple(segments)


def _fit_linear_energy_model(
    observations: Sequence[tuple[float, float]],
    *,
    fallback_daily: float,
    fallback_light_index: float,
    light_share: float,
) -> tuple[float, float]:
    """Fit ``kwh_day = baseline + k * L`` with safe non-negative bounds."""
    valid = [
        (li, rate)
        for li, rate in observations
        if math.isfinite(li) and math.isfinite(rate) and li >= 0.0 and rate > 0.0
    ]
    if len(valid) >= 2:
        mean_x = sum(x for x, _ in valid) / len(valid)
        mean_y = sum(y for _, y in valid) / len(valid)
        var_x = sum((x - mean_x) ** 2 for x, _ in valid)
        if var_x >= 0.5:
            cov_xy = sum((x - mean_x) * (y - mean_y) for x, y in valid)
            slope = max(0.0, cov_xy / var_x)
            intercept = max(0.0, mean_y - slope * mean_x)
            # Keep baseline at least 5% of observed daily load so lights-off phases stay positive.
            min_base = max(0.0, min(y for _, y in valid) * 0.05)
            if intercept < min_base and mean_x > 0.0:
                intercept = min_base
                slope = max(0.0, (mean_y - intercept) / mean_x)
            return intercept, slope
    clamped_share = min(0.95, max(0.10, light_share))
    if fallback_light_index > 0.0:
        baseline = fallback_daily * (1.0 - clamped_share)
        slope = (fallback_daily * clamped_share) / fallback_light_index
        return baseline, slope
    return fallback_daily, 0.0


def _normalize_dim_curve(
    raw: Mapping[int, float] | Sequence[tuple[int, float]] | None,
) -> dict[int, float]:
    if not raw:
        return {}
    items = raw.items() if isinstance(raw, Mapping) else raw
    return {
        int(k): float(v)
        for k, v in items
        if 1 <= int(k) <= 100 and math.isfinite(float(v)) and float(v) > 0.0
    }


def _normalize_role_energy(
    raw: Mapping[str, float] | Sequence[tuple[str, float]] | None,
) -> dict[str, float]:
    if not raw:
        return {}
    items = raw.items() if isinstance(raw, Mapping) else raw
    return {str(k): float(v) for k, v in items if k and math.isfinite(float(v)) and float(v) > 0.0}


def _resolve_uncertainty_sigma(
    *,
    method: ForecastMethod,
    has_measured_split: bool,
    has_completed_phases: bool,
) -> float:
    """Return half-width uncertainty fraction applied to remaining unspent kWh."""
    if method == "actual_final":
        return 0.0
    if method == "phase_history":
        return 0.10
    if method == "dim_curve":
        return 0.12
    if has_measured_split or has_completed_phases:
        return 0.15
    return 0.20


@dataclass(frozen=True, slots=True)
class _PhaseEnergyModel:
    """Resolved current-run energy scaling parameters for phase-aware forecasting."""

    cur_daily_kwh: float
    has_direct_phase_rate: bool
    has_measured_role_split: bool
    has_completed_phases: bool
    baseline_kwh_day: float
    k_per_l: float
    dim_curve: dict[int, float]
    dim_baseline: float
    drying_daily_kwh: float
    prior_map: dict[str, float]


def _build_phase_energy_model(
    *,
    safe_kwh: float,
    elapsed_days: float,
    run_avg_daily_kwh: float,
    phase: GrowthPhase,
    genetics: GeneticsType,
    autoflower_hours_on: float,
    active_hours_on: float | None,
    active_light_intensity_pct: float | None,
    phase_energy_kwh: float | None,
    phase_energy_hours: float | None,
    role_energy_kwh: Mapping[str, float] | Sequence[tuple[str, float]] | None,
    completed_phase_rates: Mapping[str, float] | None,
    prior_phase_rates: Mapping[str, float] | None,
    light_dim_curve: Mapping[int, float] | Sequence[tuple[int, float]] | None,
) -> _PhaseEnergyModel:
    has_direct_phase_rate = (
        phase_energy_kwh is not None
        and phase_energy_hours is not None
        and math.isfinite(phase_energy_kwh)
        and math.isfinite(phase_energy_hours)
        and phase_energy_kwh > 0.0
        and phase_energy_hours >= _MIN_PHASE_HOURS_FOR_DIRECT_RATE
    )
    cur_daily_kwh = (
        float(phase_energy_kwh) / (float(phase_energy_hours) / 24.0)  # type: ignore[arg-type]
        if has_direct_phase_rate
        else run_avg_daily_kwh
    )
    cur_light_index = phase_light_index(
        phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        hours_on_override=active_hours_on,
        intensity_override_pct=active_light_intensity_pct,
    )
    role_map = _normalize_role_energy(role_energy_kwh)
    role_total = sum(role_map.values())
    light_role_kwh = role_map.get("grow_light", 0.0)
    has_measured_role_split = role_total > 0.0 and light_role_kwh > 0.0
    measured_light_share = (
        min(0.95, max(0.10, light_role_kwh / role_total))
        if has_measured_role_split
        else DEFAULT_FORECAST_INITIAL_LIGHT_SHARE
    )
    measured_baseline_daily = (
        max(0.0, (safe_kwh * (1.0 - measured_light_share)) / elapsed_days)
        if has_measured_role_split
        else None
    )

    fit_points: list[tuple[float, float]] = []
    valid_completed: dict[str, float] = {}
    for p_key, p_rate in (completed_phase_rates or {}).items():
        if not (math.isfinite(p_rate) and p_rate > 0.0):
            continue
        try:
            p_enum = GrowthPhase(p_key)
        except ValueError:
            continue
        valid_completed[p_key] = float(p_rate)
        fit_points.append(
            (
                phase_light_index(
                    p_enum,
                    genetics=genetics,
                    autoflower_hours_on=autoflower_hours_on,
                ),
                float(p_rate),
            )
        )
    if has_direct_phase_rate or not fit_points:
        fit_points.append((cur_light_index, cur_daily_kwh))

    if has_measured_role_split and cur_light_index > 0.0:
        baseline_kwh_day = (
            cur_daily_kwh * (1.0 - measured_light_share)
            if has_direct_phase_rate
            else (measured_baseline_daily or cur_daily_kwh * (1.0 - measured_light_share))
        )
        k_per_l = max(0.0, (cur_daily_kwh - baseline_kwh_day) / cur_light_index)
    else:
        baseline_kwh_day, k_per_l = _fit_linear_energy_model(
            fit_points,
            fallback_daily=cur_daily_kwh,
            fallback_light_index=cur_light_index,
            light_share=measured_light_share,
        )

    dim_curve = _normalize_dim_curve(light_dim_curve)
    dim_baseline = (
        measured_baseline_daily if measured_baseline_daily is not None else baseline_kwh_day
    )
    if dim_curve and cur_light_index > 0.0:
        cur_hours, cur_int = phase_light_schedule(
            phase,
            genetics=genetics,
            autoflower_hours_on=autoflower_hours_on,
            hours_on_override=active_hours_on,
            intensity_override_pct=active_light_intensity_pct,
        )
        cur_dim_w = interpolate_dim_curve_watts(dim_curve, cur_int)
        if cur_dim_w is not None and measured_baseline_daily is None:
            inferred_base = max(0.0, cur_daily_kwh - (cur_dim_w * cur_hours) / 1000.0)
            dim_baseline = max(cur_daily_kwh * 0.05, inferred_base)

    if phase is GrowthPhase.DRYING and has_direct_phase_rate:
        drying_daily_kwh = cur_daily_kwh
    elif measured_baseline_daily is not None and measured_baseline_daily > 0.0:
        drying_daily_kwh = measured_baseline_daily
    elif cur_light_index > 0.0:
        drying_daily_kwh = min(
            baseline_kwh_day,
            cur_daily_kwh * DEFAULT_FORECAST_DRYING_BASELINE_FACTOR,
        )
    else:
        drying_daily_kwh = run_avg_daily_kwh * DEFAULT_FORECAST_DRYING_BASELINE_FACTOR

    prior_map = {
        str(k): float(v)
        for k, v in (prior_phase_rates or {}).items()
        if math.isfinite(float(v)) and float(v) > 0.0
    }
    return _PhaseEnergyModel(
        cur_daily_kwh=cur_daily_kwh,
        has_direct_phase_rate=has_direct_phase_rate,
        has_measured_role_split=has_measured_role_split,
        has_completed_phases=bool(valid_completed),
        baseline_kwh_day=baseline_kwh_day,
        k_per_l=k_per_l,
        dim_curve=dim_curve,
        dim_baseline=dim_baseline,
        drying_daily_kwh=drying_daily_kwh,
        prior_map=prior_map,
    )


def _project_phase_segment(
    seg_phase: GrowthPhase,
    seg_days: int,
    *,
    active_phase: GrowthPhase,
    genetics: GeneticsType,
    autoflower_hours_on: float,
    safe_price: float,
    model: _PhaseEnergyModel,
) -> PhaseForecastSegment:
    seg_source: PhaseForecastSource
    if seg_phase is active_phase:
        if model.has_direct_phase_rate:
            seg_daily = model.cur_daily_kwh
            seg_source = "current_measured"
        elif (
            seg_phase is GrowthPhase.DRYING
            and (prior_dry := model.prior_map.get(seg_phase.value)) is not None
        ):
            seg_daily = 0.75 * prior_dry + 0.25 * model.drying_daily_kwh
            seg_source = "prior_history"
        elif seg_phase is GrowthPhase.DRYING:
            seg_daily = model.drying_daily_kwh
            seg_source = "light_index"
        else:
            seg_daily = model.cur_daily_kwh
            seg_source = "light_index"
    else:
        seg_hours, seg_int = phase_light_schedule(
            seg_phase,
            genetics=genetics,
            autoflower_hours_on=autoflower_hours_on,
        )
        seg_li = (seg_int * seg_hours) / 100.0
        if seg_phase is GrowthPhase.DRYING:
            model_daily = model.drying_daily_kwh
            model_source: PhaseForecastSource = "light_index"
        elif (
            model.dim_curve
            and seg_hours > 0.0
            and (est_w := interpolate_dim_curve_watts(model.dim_curve, seg_int)) is not None
        ):
            model_daily = model.dim_baseline + (est_w * seg_hours) / 1000.0
            model_source = "dim_curve"
        else:
            model_daily = model.baseline_kwh_day + model.k_per_l * seg_li
            model_source = "light_index"

        if (prior_rate := model.prior_map.get(seg_phase.value)) is not None:
            # Blend prior-run phase observation with current-run scale for hardware resilience.
            seg_daily = 0.75 * prior_rate + 0.25 * model_daily
            seg_source = "prior_history"
        else:
            seg_daily = model_daily
            seg_source = model_source

    seg_daily = max(0.0, seg_daily)
    seg_kwh = seg_daily * seg_days
    return PhaseForecastSegment(
        phase=seg_phase.value,
        remaining_days=seg_days,
        projected_daily_kwh=round(seg_daily, 3),
        projected_kwh=round(seg_kwh, 2),
        projected_cost=round(seg_kwh * safe_price, 2),
        source=seg_source,
    )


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
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    active_hours_on: float | None = None,
    active_light_intensity_pct: float | None = None,
    phase_energy_kwh: float | None = None,
    phase_energy_hours: float | None = None,
    role_energy_kwh: Mapping[str, float] | Sequence[tuple[str, float]] | None = None,
    completed_phase_rates: Mapping[str, float] | None = None,
    prior_phase_rates: Mapping[str, float] | None = None,
    light_dim_curve: Mapping[int, float] | Sequence[tuple[int, float]] | None = None,
) -> ProjectedRunCost | None:
    """Project total run electricity cost using phase-aware light-index scaling & history (#34).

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
        final_cost = round(safe_kwh * safe_price, 2)
        return ProjectedRunCost(
            projected_total_cost=final_cost,
            projected_total_kwh=round(safe_kwh, 2),
            avg_daily_kwh=round(avg_daily_kwh, 2),
            avg_daily_cost=round(avg_daily_cost, 2),
            assumed_remaining_days=0,
            elapsed_days=round(elapsed_days, 2),
            projected_total_cost_low=final_cost,
            projected_total_cost_high=final_cost,
            forecast_method="actual_final",
            phase_breakdown=(),
        )

    if safe_elapsed_hours < max(1.0, float(min_warmup_hours)) or safe_kwh <= 0.0:
        return None

    run_avg_daily_kwh = safe_kwh / elapsed_days
    run_avg_daily_cost = run_avg_daily_kwh * safe_price
    model = _build_phase_energy_model(
        safe_kwh=safe_kwh,
        elapsed_days=elapsed_days,
        run_avg_daily_kwh=run_avg_daily_kwh,
        phase=phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        active_hours_on=active_hours_on,
        active_light_intensity_pct=active_light_intensity_pct,
        phase_energy_kwh=phase_energy_kwh,
        phase_energy_hours=phase_energy_hours,
        role_energy_kwh=role_energy_kwh,
        completed_phase_rates=completed_phase_rates,
        prior_phase_rates=prior_phase_rates,
        light_dim_curve=light_dim_curve,
    )
    remaining_segments = _remaining_days_by_phase(
        phase, genetics, phase_day=phase_day, phase_plan=phase_plan
    )
    breakdown = tuple(
        _project_phase_segment(
            seg_phase,
            seg_days,
            active_phase=phase,
            genetics=genetics,
            autoflower_hours_on=autoflower_hours_on,
            safe_price=safe_price,
            model=model,
        )
        for seg_phase, seg_days in remaining_segments
    )

    remaining_kwh = sum(seg.projected_daily_kwh * seg.remaining_days for seg in breakdown)
    # Monotonicity invariant: projected total can never drop below already-consumed energy.
    projected_total_kwh = max(safe_kwh, safe_kwh + remaining_kwh)
    projected_total_cost = round(projected_total_kwh * safe_price, 2)

    if any(s.source == "prior_history" for s in breakdown) or (
        model.has_completed_phases and not model.has_measured_role_split
    ):
        method: ForecastMethod = "phase_history"
    elif any(s.source == "dim_curve" for s in breakdown):
        method = "dim_curve"
    else:
        method = "light_index"

    sigma = _resolve_uncertainty_sigma(
        method=method,
        has_measured_split=model.has_measured_role_split,
        has_completed_phases=model.has_completed_phases,
    )
    low_kwh = max(safe_kwh, safe_kwh + remaining_kwh * (1.0 - sigma))
    high_kwh = max(projected_total_kwh, safe_kwh + remaining_kwh * (1.0 + sigma))
    cost_low = min(projected_total_cost, round(low_kwh * safe_price, 2))
    cost_high = max(projected_total_cost, round(high_kwh * safe_price, 2))

    return ProjectedRunCost(
        projected_total_cost=projected_total_cost,
        projected_total_kwh=round(projected_total_kwh, 2),
        avg_daily_kwh=round(run_avg_daily_kwh, 2),
        avg_daily_cost=round(run_avg_daily_cost, 2),
        assumed_remaining_days=remaining_days,
        elapsed_days=round(elapsed_days, 2),
        projected_total_cost_low=cost_low,
        projected_total_cost_high=cost_high,
        forecast_method=method,
        phase_breakdown=breakdown,
    )
