"""Multi-sensor fusion, outlier rejection, and offline fallback logic."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from datetime import datetime
from statistics import median
from types import MappingProxyType
from typing import Final

from ..const import (
    DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_RH_PCT,
    DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_IR_LEAF_CLAMP_DELTA_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
    DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
    DEFAULT_STOMATAL_RAMP_MINUTES,
    DEFAULT_STRATIFICATION_RH_DELTA_PCT,
    DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
)
from .models import (
    FusedChannelResult,
    FusionStrategy,
    SensorPlacement,
    SensorSample,
    ZoneEnvironment,
    ZoneKind,
)
from .psychrometrics import effective_leaf_temperature_c

_CANOPY_PRIORITY_WEIGHTS: Final[Mapping[SensorPlacement, float]] = MappingProxyType(
    {
        SensorPlacement.CANOPY: 3.0,
        SensorPlacement.CONTROLLER_PROBE: 1.5,
        SensorPlacement.UPPER: 1.0,
        SensorPlacement.LOWER: 1.0,
    }
)

# Deterministic fallback order for P1/P0 thermal protection when canopy probes are absent/offline.
_THERMAL_FALLBACK_ORDER: Final[tuple[SensorPlacement, ...]] = (
    SensorPlacement.CANOPY,
    SensorPlacement.UPPER,
    SensorPlacement.CONTROLLER_PROBE,
    SensorPlacement.LOWER,
)

# Mold/dew-point risk concentrates in dense canopy foliage and cooler lower/substrate air.
_MOLD_PRIMARY_PLACEMENTS: Final[frozenset[SensorPlacement]] = frozenset(
    {SensorPlacement.CANOPY, SensorPlacement.LOWER}
)


def _compute_thermal_channel(surviving: Sequence[tuple[SensorSample, float]]) -> float | None:
    """Resolve P1/P0 thermal protection temperature using canopy first, then deterministic fallback."""
    for placement in _THERMAL_FALLBACK_ORDER:
        vals = [val for sample, val in surviving if sample.placement is placement]
        if vals:
            return round(max(vals), 3)
    return None


def _compute_mold_channel(
    surviving: Sequence[tuple[SensorSample, float]],
    *,
    worst_case_high: bool,
) -> float | None:
    """Resolve P1 mold/dew-point value across canopy+lower probes (fallback to remaining control)."""
    primary = [val for sample, val in surviving if sample.placement in _MOLD_PRIMARY_PLACEMENTS]
    pool = primary if primary else [val for _, val in surviving]
    if not pool:
        return None
    return round(max(pool) if worst_case_high else min(pool), 3)


def _compute_vertical_stratification(
    surviving: Sequence[tuple[SensorSample, float]],
) -> tuple[float | None, float | None, float | None]:
    """Return ``(top_value, bottom_value, top - bottom)`` across vertical sensor placements."""
    upper_vals = [val for s, val in surviving if s.placement is SensorPlacement.UPPER]
    canopy_vals = [val for s, val in surviving if s.placement is SensorPlacement.CANOPY]
    lower_vals = [val for s, val in surviving if s.placement is SensorPlacement.LOWER]

    if upper_vals and lower_vals:
        top_vals, bottom_vals = upper_vals, lower_vals
    elif canopy_vals and lower_vals:
        top_vals, bottom_vals = canopy_vals, lower_vals
    elif upper_vals and canopy_vals:
        top_vals, bottom_vals = upper_vals, canopy_vals
    else:
        return None, None, None

    top_mean = sum(top_vals) / len(top_vals)
    bottom_mean = sum(bottom_vals) / len(bottom_vals)
    return round(top_mean, 3), round(bottom_mean, 3), round(top_mean - bottom_mean, 2)


def is_zone_stratified(
    env: ZoneEnvironment,
    *,
    temp_threshold_c: float = DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    rh_threshold_pct: float = DEFAULT_STRATIFICATION_RH_DELTA_PCT,
) -> bool:
    """Return True when vertical top-vs-bottom gradient exceeds stratification thresholds."""
    return (
        env.stratification_temp_delta_c is not None
        and abs(env.stratification_temp_delta_c) > temp_threshold_c
    ) or (
        env.stratification_rh_delta_pct is not None
        and abs(env.stratification_rh_delta_pct) > rh_threshold_pct
    )


def _compute_fused_value(
    surviving: Sequence[tuple[SensorSample, float]],
    *,
    strategy: FusionStrategy,
    worst_case_high: bool,
) -> float:
    """Combine surviving control samples according to the P3 fusion strategy."""
    values = [val for _, val in surviving]
    if strategy is FusionStrategy.WORST_CASE:
        return max(values) if worst_case_high else min(values)
    if strategy is FusionStrategy.CANOPY_PRIORITY:
        weighted_sum = 0.0
        total_weight = 0.0
        for sample, val in surviving:
            weight = _CANOPY_PRIORITY_WEIGHTS[sample.placement]
            weighted_sum += val * weight
            total_weight += weight
        return weighted_sum / total_weight
    return sum(values) / len(values)


_CROSS_STRATUM_DEVIATION_FACTOR: Final = 2.5


def _reject_placement_aware_outliers(
    plausible: Sequence[tuple[SensorSample, float]],
    *,
    max_outlier_deviation: float,
    cross_placement_max_outlier_deviation: float | None,
) -> tuple[list[tuple[SensorSample, float]], list[str], bool]:
    """Filter outliers tightly within co-located placements and coarsely across vertical strata."""
    by_placement: dict[SensorPlacement, list[tuple[int, SensorSample, float]]] = {}
    for idx, (sample, val) in enumerate(plausible):
        by_placement.setdefault(sample.placement, []).append((idx, sample, val))

    rejected_ids: list[str] = []
    probe_spread_detected = False
    stage1_indexed: list[tuple[int, SensorSample, float]] = []

    # Tight co-located rejection/spread checks preserve genuine vertical canopy/lower gradients.
    for group in by_placement.values():
        if len(group) >= 3:
            med = median(val for _, _, val in group)
            inliers = [item for item in group if abs(item[2] - med) <= max_outlier_deviation]
            if inliers:
                rejected_ids.extend(
                    item[1].sensor_id
                    for item in group
                    if abs(item[2] - med) > max_outlier_deviation
                )
                stage1_indexed.extend(inliers)
            else:
                stage1_indexed.extend(group)
        else:
            if len(group) == 2 and abs(group[0][2] - group[1][2]) > max_outlier_deviation:
                probe_spread_detected = True
            stage1_indexed.extend(group)

    stage1_indexed.sort(key=lambda item: item[0])
    surviving = [(sample, val) for _, sample, val in stage1_indexed]

    # Across distinct vertical strata, reject only gross plausibility outliers (e.g. probe on LED).
    distinct_placements = {sample.placement for sample, _ in surviving}
    if len(distinct_placements) >= 2:
        cross_dev = (
            cross_placement_max_outlier_deviation
            if (
                cross_placement_max_outlier_deviation is not None
                and cross_placement_max_outlier_deviation > 0.0
            )
            else max_outlier_deviation * _CROSS_STRATUM_DEVIATION_FACTOR
        )
        if len(surviving) >= 3:
            med = median(val for _, val in surviving)
            inliers_cross = [(s, val) for s, val in surviving if abs(val - med) <= cross_dev]
            if inliers_cross:
                rejected_ids.extend(
                    s.sensor_id for s, val in surviving if abs(val - med) > cross_dev
                )
                surviving = inliers_cross
        elif len(surviving) == 2 and abs(surviving[0][1] - surviving[1][1]) > cross_dev:
            probe_spread_detected = True

    return surviving, rejected_ids, probe_spread_detected


def fuse_sensor_samples(
    samples: Sequence[SensorSample],
    *,
    strategy: FusionStrategy = FusionStrategy.AVERAGE,
    min_valid: float,
    max_valid: float,
    max_outlier_deviation: float | None = None,
    cross_placement_max_outlier_deviation: float | None = None,
    worst_case_high: bool = True,
    mold_worst_case_high: bool = True,
) -> FusedChannelResult:
    """Fuse 1..N sensor samples with bounds checking, outlier rejection, and fallback."""
    if not samples:
        return FusedChannelResult(value=None, degraded=True)

    # Strictly isolate monitor_only probes before fusion, outlier rejection, and fault checks.
    monitor_only_ids: list[str] = []
    control_samples: list[SensorSample] = []
    for sample in samples:
        if sample.placement is SensorPlacement.MONITOR_ONLY:
            monitor_only_ids.append(sample.sensor_id)
        else:
            control_samples.append(sample)

    if not control_samples:
        return FusedChannelResult(
            value=None,
            monitor_only_sensor_ids=tuple(monitor_only_ids),
            degraded=True,
        )

    had_configured_canopy = any(s.placement is SensorPlacement.CANOPY for s in control_samples)

    unavailable_ids: list[str] = []
    stale_ids: list[str] = []
    outlier_ids: list[str] = []
    plausible: list[tuple[SensorSample, float]] = []

    for sample in control_samples:
        if sample.is_stale:
            stale_ids.append(sample.sensor_id)
            continue
        val = sample.value
        if not sample.is_available or val is None or not math.isfinite(val):
            unavailable_ids.append(sample.sensor_id)
            continue
        if val < min_valid or val > max_valid:
            outlier_ids.append(sample.sensor_id)
            continue
        plausible.append((sample, val))

    if not plausible:
        return FusedChannelResult(
            value=None,
            unavailable_sensor_ids=tuple(unavailable_ids),
            rejected_outlier_ids=tuple(outlier_ids),
            stale_sensor_ids=tuple(stale_ids),
            monitor_only_sensor_ids=tuple(monitor_only_ids),
            degraded=True,
        )

    surviving = plausible
    probe_spread_detected = False
    if max_outlier_deviation is not None and max_outlier_deviation > 0.0:
        surviving, rejected_in_pass, probe_spread_detected = _reject_placement_aware_outliers(
            plausible,
            max_outlier_deviation=max_outlier_deviation,
            cross_placement_max_outlier_deviation=cross_placement_max_outlier_deviation,
        )
        outlier_ids.extend(rejected_in_pass)

    values = [val for _, val in surviving]
    fused_val = _compute_fused_value(surviving, strategy=strategy, worst_case_high=worst_case_high)

    canopy_surviving = any(s.placement is SensorPlacement.CANOPY for s, _ in surviving)
    canopy_fallback_active = had_configured_canopy and not canopy_surviving
    top_val, bottom_val, strat_delta = _compute_vertical_stratification(surviving)
    thermal_val = _compute_thermal_channel(surviving)
    mold_val = _compute_mold_channel(surviving, worst_case_high=mold_worst_case_high)

    active_ids = tuple(s.sensor_id for s, _ in surviving)
    degraded = bool(
        unavailable_ids
        or stale_ids
        or outlier_ids
        or probe_spread_detected
        or canopy_fallback_active
    )
    return FusedChannelResult(
        value=round(fused_val, 3),
        active_sensor_ids=active_ids,
        rejected_outlier_ids=tuple(outlier_ids),
        unavailable_sensor_ids=tuple(unavailable_ids),
        stale_sensor_ids=tuple(stale_ids),
        monitor_only_sensor_ids=tuple(monitor_only_ids),
        probe_spread_detected=probe_spread_detected,
        degraded=degraded,
        min_value=round(min(values), 3),
        max_value=round(max(values), 3),
        top_value=top_val,
        bottom_value=bottom_val,
        stratification_delta=strat_delta,
        thermal_value=thermal_val,
        mold_value=mold_val,
        canopy_fallback_active=canopy_fallback_active,
    )


def fuse_zone_environment(
    zone: ZoneKind,
    *,
    temperature_samples: Sequence[SensorSample],
    humidity_samples: Sequence[SensorSample],
    strategy: FusionStrategy = FusionStrategy.AVERAGE,
    is_lights_on: bool = True,
    ir_leaf_samples: Sequence[SensorSample] = (),
    day_leaf_offset_c: float = DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    night_leaf_offset_c: float = DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    minutes_since_light_transition: float | None = None,
    stomatal_ramp_minutes: float = DEFAULT_STOMATAL_RAMP_MINUTES,
    ir_clamp_delta_c: float = DEFAULT_IR_LEAF_CLAMP_DELTA_C,
    co2_ppm: float | None = None,
    ppfd_umol: float | None = None,
    contact_open: bool = False,
    contact_open_since_utc: datetime | None = None,
    contact_configured: bool = False,
    leak_detected: bool = False,
) -> tuple[ZoneEnvironment, FusedChannelResult, FusedChannelResult]:
    """Fuse raw temperature, humidity, and optional IR leaf probes into a ``ZoneEnvironment``."""
    # WORST_CASE takes upper extremes because high temp (heat stress) and high RH (mold) dominate;
    # mold_value on temperature takes the coldest canopy/lower spot for condensation margins.
    temp_result = fuse_sensor_samples(
        temperature_samples,
        strategy=strategy,
        min_valid=MIN_VALID_TEMP_C,
        max_valid=MAX_VALID_TEMP_C,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
        cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
        worst_case_high=True,
        mold_worst_case_high=False,
    )
    rh_result = fuse_sensor_samples(
        humidity_samples,
        strategy=strategy,
        min_valid=MIN_VALID_RH_PCT,
        max_valid=MAX_VALID_RH_PCT,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
        cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_RH_PCT,
        worst_case_high=True,
        mold_worst_case_high=True,
    )

    leaf_temp_c: float | None = None
    if temp_result.value is not None and zone is ZoneKind.GROWBOX:
        ir_fused: float | None = None
        if ir_leaf_samples:
            ir_result = fuse_sensor_samples(
                ir_leaf_samples,
                strategy=FusionStrategy.CANOPY_PRIORITY,
                min_valid=MIN_VALID_TEMP_C,
                max_valid=MAX_VALID_TEMP_C,
                max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
                cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
            )
            ir_fused = ir_result.value

        leaf_temp_c = round(
            effective_leaf_temperature_c(
                temp_result.value,
                is_lights_on=is_lights_on,
                ir_leaf_temp_c=ir_fused,
                day_offset_c=day_leaf_offset_c,
                night_offset_c=night_leaf_offset_c,
                minutes_since_light_transition=minutes_since_light_transition,
                stomatal_ramp_minutes=stomatal_ramp_minutes,
                ir_clamp_delta_c=ir_clamp_delta_c,
            ),
            3,
        )

    env = ZoneEnvironment(
        zone=zone,
        temperature_c=temp_result.value,
        relative_humidity_pct=rh_result.value,
        leaf_temperature_c=leaf_temp_c,
        co2_ppm=co2_ppm,
        ppfd_umol=ppfd_umol,
        contact_open=contact_open,
        contact_open_since_utc=contact_open_since_utc if contact_open else None,
        contact_configured=contact_configured,
        leak_detected=leak_detected,
        thermal_temperature_c=temp_result.thermal_value,
        mold_relative_humidity_pct=rh_result.mold_value,
        mold_temperature_c=temp_result.mold_value,
        temp_min_c=temp_result.min_value,
        temp_max_c=temp_result.max_value,
        rh_min_pct=rh_result.min_value,
        rh_max_pct=rh_result.max_value,
        stratification_temp_delta_c=temp_result.stratification_delta,
        stratification_rh_delta_pct=rh_result.stratification_delta,
    )
    return env, temp_result, rh_result
