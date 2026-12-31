"""Multi-sensor fusion, outlier rejection, and offline fallback logic."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from statistics import median
from types import MappingProxyType
from typing import Final

from ..coercion import round_clean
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

type _PlausibleSample = tuple[SensorSample, float]
type _IndexedSample = tuple[int, SensorSample, float]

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
_THERMAL_FALLBACK_RANK: Final[Mapping[SensorPlacement, int]] = MappingProxyType(
    {placement: rank for rank, placement in enumerate(_THERMAL_FALLBACK_ORDER)}
)

# Mold/dew-point risk concentrates in dense canopy foliage and cooler lower/substrate air.
_MOLD_PRIMARY_PLACEMENTS: Final[frozenset[SensorPlacement]] = frozenset(
    {SensorPlacement.CANOPY, SensorPlacement.LOWER}
)

_CROSS_STRATUM_DEVIATION_FACTOR: Final = 2.5
# Tolerance for binary float subtraction at inclusive thresholds (e.g. 19.1 - 15.1 > 4.0).
_DEVIATION_EPS: Final = 1e-9


def _sanitize_non_negative(value: float | None) -> float | None:
    """Return ``value`` if finite and ``>= 0.0``, otherwise ``None``."""
    if value is None or not math.isfinite(value) or value < 0.0:
        return None
    return value


def _compute_thermal_channel(surviving: Sequence[_PlausibleSample]) -> float:
    """Resolve P1/P0 thermal protection temperature using canopy first, then deterministic fallback."""
    fallback_rank = len(_THERMAL_FALLBACK_ORDER)
    best_rank = min(
        _THERMAL_FALLBACK_RANK.get(sample.placement, fallback_rank) for sample, _ in surviving
    )
    return round_clean(
        max(
            val
            for sample, val in surviving
            if _THERMAL_FALLBACK_RANK.get(sample.placement, fallback_rank) == best_rank
        ),
        3,
    )


def _compute_mold_channel(
    surviving: Sequence[_PlausibleSample],
    *,
    worst_case_high: bool,
) -> float:
    """Resolve P1 mold/dew-point value across canopy+lower probes (fallback to remaining control)."""
    primary = [val for sample, val in surviving if sample.placement in _MOLD_PRIMARY_PLACEMENTS]
    pool = primary or [val for _, val in surviving]
    return round_clean(max(pool) if worst_case_high else min(pool), 3)


def _compute_vertical_stratification(
    surviving: Sequence[_PlausibleSample],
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
    return (
        round_clean(top_mean, 3),
        round_clean(bottom_mean, 3),
        round_clean(top_mean - bottom_mean, 2),
    )


def is_zone_stratified(
    env: ZoneEnvironment,
    *,
    temp_threshold_c: float = DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    rh_threshold_pct: float = DEFAULT_STRATIFICATION_RH_DELTA_PCT,
) -> bool:
    """Return True when vertical top-vs-bottom gradient exceeds stratification thresholds."""
    return (
        env.stratification_temp_delta_c is not None
        and math.isfinite(env.stratification_temp_delta_c)
        and abs(env.stratification_temp_delta_c) > temp_threshold_c
    ) or (
        env.stratification_rh_delta_pct is not None
        and math.isfinite(env.stratification_rh_delta_pct)
        and abs(env.stratification_rh_delta_pct) > rh_threshold_pct
    )


def _compute_fused_value(
    surviving: Sequence[_PlausibleSample],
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
            weight = _CANOPY_PRIORITY_WEIGHTS.get(sample.placement, 1.0)
            weighted_sum += val * weight
            total_weight += weight
        return weighted_sum / total_weight
    return sum(values) / len(values)


def _filter_outlier_group(
    items: Sequence[_IndexedSample],
    max_dev: float,
) -> tuple[list[_IndexedSample], list[tuple[int, str]], bool]:
    """Reject median outliers for N >= 3, or flag wide/bimodal disagreement without blinding."""
    limit = max_dev + _DEVIATION_EPS
    if len(items) >= 3:
        med = median(val for _, _, val in items)
        inliers: list[_IndexedSample] = []
        rejected: list[tuple[int, str]] = []
        for item in items:
            if abs(item[2] - med) <= limit:
                inliers.append(item)
            else:
                rejected.append((item[0], item[1].sensor_id))
        if inliers:
            return inliers, rejected, False
        # Even bimodal split (all probes > max_dev from median): keep all rather than blinding,
        # but flag spread so diagnostics surface sensor_probe_spread / sensor_degraded.
        return list(items), [], True
    spread = len(items) == 2 and abs(items[0][2] - items[1][2]) > limit
    return list(items), [], spread


def _reject_placement_aware_outliers(
    plausible: Sequence[_PlausibleSample],
    *,
    max_outlier_deviation: float,
    cross_placement_max_outlier_deviation: float | None,
) -> tuple[list[_PlausibleSample], list[str], bool]:
    """Filter outliers tightly within co-located placements and coarsely across vertical strata."""
    by_placement: dict[SensorPlacement, list[_IndexedSample]] = {}
    for idx, (sample, val) in enumerate(plausible):
        by_placement.setdefault(sample.placement, []).append((idx, sample, val))

    rejected_indexed: list[tuple[int, str]] = []
    stage1_spread_placements: set[SensorPlacement] = set()
    stage1_indexed: list[_IndexedSample] = []

    # Tight co-located rejection/spread checks preserve genuine vertical canopy/lower gradients.
    for placement, group in by_placement.items():
        kept, rej, spread = _filter_outlier_group(group, max_outlier_deviation)
        stage1_indexed.extend(kept)
        rejected_indexed.extend(rej)
        if spread:
            stage1_spread_placements.add(placement)

    stage1_indexed.sort(key=lambda item: item[0])
    stage1_spread = bool(stage1_spread_placements)
    spread_cross = False

    # Across distinct vertical strata, reject only gross plausibility outliers (e.g. probe on LED).
    distinct_placements = {sample.placement for _, sample, _ in stage1_indexed}
    if len(distinct_placements) >= 2:
        cross_dev = (
            cross_placement_max_outlier_deviation
            if (
                cross_placement_max_outlier_deviation is not None
                and math.isfinite(cross_placement_max_outlier_deviation)
                and cross_placement_max_outlier_deviation > 0.0
            )
            else max_outlier_deviation * _CROSS_STRATUM_DEVIATION_FACTOR
        )
        stage1_indexed, rej_cross, spread_cross = _filter_outlier_group(stage1_indexed, cross_dev)
        rejected_indexed.extend(rej_cross)
        # If the cross-stratum pass evicted a faulty probe from a co-located spread group,
        # re-check whether any co-located disagreement remains so healthy survivors are not blamed.
        if rej_cross and stage1_spread_placements:
            stage1_spread = False
            for placement in stage1_spread_placements:
                rem = [item for item in stage1_indexed if item[1].placement is placement]
                _, rem_rej, rem_spread = _filter_outlier_group(rem, max_outlier_deviation)
                if rem_spread or rem_rej:
                    stage1_spread = True
                    break

    rejected_indexed.sort(key=lambda item: item[0])
    probe_spread_detected = stage1_spread or spread_cross
    return (
        [(sample, val) for _, sample, val in stage1_indexed],
        [sensor_id for _, sensor_id in rejected_indexed],
        probe_spread_detected,
    )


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
    monitor_only_ids: list[str] = []
    unavailable_ids: list[str] = []
    stale_ids: list[str] = []
    outlier_ids: list[str] = []
    implausible_ids: list[str] = []
    implausible_reasons: list[tuple[str, str]] = []
    transient_spike_count = 0
    plausible: list[_PlausibleSample] = []

    for sample in samples:
        if sample.placement is SensorPlacement.MONITOR_ONLY:
            # Strictly isolate monitor_only probes before fusion, outlier rejection, and fault checks.
            monitor_only_ids.append(sample.sensor_id)
            continue
        if sample.is_stale:
            stale_ids.append(sample.sensor_id)
            continue
        if sample.is_implausible:
            implausible_ids.append(sample.sensor_id)
            implausible_reasons.append(
                (sample.sensor_id, sample.plausibility_reason or "implausible")
            )
            continue
        if sample.transient_spike:
            transient_spike_count += 1
            continue
        val = sample.value
        if not sample.is_available or val is None or not math.isfinite(val):
            unavailable_ids.append(sample.sensor_id)
            continue
        if not (min_valid <= val <= max_valid):
            outlier_ids.append(sample.sensor_id)
            continue
        plausible.append((sample, val))

    if not plausible:
        # Absorb a single-tick transient spike on a sole probe without raising degraded/fault yet.
        degraded = not (
            transient_spike_count > 0
            and not unavailable_ids
            and not outlier_ids
            and not stale_ids
            and not implausible_ids
        )
        return FusedChannelResult(
            value=None,
            unavailable_sensor_ids=tuple(unavailable_ids),
            rejected_outlier_ids=tuple(outlier_ids),
            stale_sensor_ids=tuple(stale_ids),
            monitor_only_sensor_ids=tuple(monitor_only_ids),
            implausible_sensor_ids=tuple(implausible_ids),
            implausible_reasons=tuple(implausible_reasons),
            degraded=degraded,
        )

    surviving = plausible
    probe_spread_detected = False
    if (
        max_outlier_deviation is not None
        and math.isfinite(max_outlier_deviation)
        and max_outlier_deviation > 0.0
    ):
        surviving, rejected_in_pass, probe_spread_detected = _reject_placement_aware_outliers(
            plausible,
            max_outlier_deviation=max_outlier_deviation,
            cross_placement_max_outlier_deviation=cross_placement_max_outlier_deviation,
        )
        outlier_ids.extend(rejected_in_pass)

    values = [val for _, val in surviving]
    fused_val = _compute_fused_value(surviving, strategy=strategy, worst_case_high=worst_case_high)
    top_val, bottom_val, strat_delta = _compute_vertical_stratification(surviving)
    thermal_val = _compute_thermal_channel(surviving)
    mold_val = _compute_mold_channel(surviving, worst_case_high=mold_worst_case_high)

    # Note: losing any configured canopy probe also populates unavailable/stale/outlier/implausible,
    # so degraded is automatically True whenever thermal/control falls back off canopy.
    degraded = bool(
        unavailable_ids or stale_ids or outlier_ids or implausible_ids or probe_spread_detected
    )
    return FusedChannelResult(
        value=round_clean(fused_val, 3),
        active_sensor_ids=tuple(s.sensor_id for s, _ in surviving),
        rejected_outlier_ids=tuple(outlier_ids),
        unavailable_sensor_ids=tuple(unavailable_ids),
        stale_sensor_ids=tuple(stale_ids),
        monitor_only_sensor_ids=tuple(monitor_only_ids),
        implausible_sensor_ids=tuple(implausible_ids),
        implausible_reasons=tuple(implausible_reasons),
        probe_spread_detected=probe_spread_detected,
        degraded=degraded,
        min_value=round_clean(min(values), 3),
        max_value=round_clean(max(values), 3),
        top_value=top_val,
        bottom_value=bottom_val,
        stratification_delta=strat_delta,
        thermal_value=thermal_val,
        mold_value=mold_val,
    )


@dataclass(frozen=True, slots=True)
class FusionConfig:
    """Immutable fusion strategy and leaf-temperature estimation parameters."""

    strategy: FusionStrategy = FusionStrategy.AVERAGE
    day_leaf_offset_c: float = DEFAULT_DAY_LEAF_TEMP_OFFSET_C
    night_leaf_offset_c: float = DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
    stomatal_ramp_minutes: float = DEFAULT_STOMATAL_RAMP_MINUTES
    ir_clamp_delta_c: float = DEFAULT_IR_LEAF_CLAMP_DELTA_C


@dataclass(frozen=True, slots=True, kw_only=True)
class ZoneFusionInputs:
    """Per-tick probe samples and zone flags for ``fuse_zone_environment``."""

    zone: ZoneKind
    temperature_samples: Sequence[SensorSample]
    humidity_samples: Sequence[SensorSample]
    is_lights_on: bool = True
    ir_leaf_samples: Sequence[SensorSample] = ()
    minutes_since_light_transition: float | None = None
    co2_ppm: float | None = None
    ppfd_umol: float | None = None
    contact_open: bool = False
    contact_open_since_utc: datetime | None = None
    contact_configured: bool = False
    leak_detected: bool = False
    fire_alarm_active: bool = False
    fire_alarm_entity_ids: tuple[str, ...] = ()
    fire_detectors_configured: bool = False


_DEFAULT_FUSION_CONFIG: Final = FusionConfig()


def fuse_zone_environment(
    inputs: ZoneFusionInputs,
    *,
    config: FusionConfig = _DEFAULT_FUSION_CONFIG,
) -> tuple[ZoneEnvironment, FusedChannelResult, FusedChannelResult]:
    """Fuse raw temperature, humidity, and optional IR leaf probes into a ``ZoneEnvironment``."""
    # WORST_CASE takes upper extremes because high temp (heat stress) and high RH (mold) dominate;
    # mold_value on temperature takes the coldest canopy/lower spot for condensation margins.
    temp_result = fuse_sensor_samples(
        inputs.temperature_samples,
        strategy=config.strategy,
        min_valid=MIN_VALID_TEMP_C,
        max_valid=MAX_VALID_TEMP_C,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
        cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
        worst_case_high=True,
        mold_worst_case_high=False,
    )
    rh_result = fuse_sensor_samples(
        inputs.humidity_samples,
        strategy=config.strategy,
        min_valid=MIN_VALID_RH_PCT,
        max_valid=MAX_VALID_RH_PCT,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
        cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_RH_PCT,
        worst_case_high=True,
        mold_worst_case_high=True,
    )

    leaf_temp_c: float | None = None
    if temp_result.value is not None and inputs.zone is ZoneKind.GROWBOX:
        ir_fused: float | None = None
        if inputs.ir_leaf_samples:
            ir_result = fuse_sensor_samples(
                inputs.ir_leaf_samples,
                strategy=FusionStrategy.CANOPY_PRIORITY,
                min_valid=MIN_VALID_TEMP_C,
                max_valid=MAX_VALID_TEMP_C,
                max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
                cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
            )
            ir_fused = ir_result.value

        leaf_temp_c = round_clean(
            effective_leaf_temperature_c(
                temp_result.value,
                is_lights_on=inputs.is_lights_on,
                ir_leaf_temp_c=ir_fused,
                day_offset_c=config.day_leaf_offset_c,
                night_offset_c=config.night_leaf_offset_c,
                minutes_since_light_transition=inputs.minutes_since_light_transition,
                stomatal_ramp_minutes=config.stomatal_ramp_minutes,
                ir_clamp_delta_c=config.ir_clamp_delta_c,
            ),
            3,
        )

    env = ZoneEnvironment(
        zone=inputs.zone,
        temperature_c=temp_result.value,
        relative_humidity_pct=rh_result.value,
        leaf_temperature_c=leaf_temp_c,
        co2_ppm=_sanitize_non_negative(inputs.co2_ppm),
        ppfd_umol=_sanitize_non_negative(inputs.ppfd_umol),
        contact_open=inputs.contact_open,
        contact_open_since_utc=inputs.contact_open_since_utc if inputs.contact_open else None,
        contact_configured=inputs.contact_configured,
        leak_detected=inputs.leak_detected,
        fire_alarm_active=inputs.fire_alarm_active,
        fire_alarm_entity_ids=inputs.fire_alarm_entity_ids,
        fire_detectors_configured=inputs.fire_detectors_configured,
        thermal_temperature_c=temp_result.thermal_value,
        mold_relative_humidity_pct=rh_result.mold_value,
        mold_temperature_c=temp_result.mold_value,
        stratification_temp_delta_c=temp_result.stratification_delta,
        stratification_rh_delta_pct=rh_result.stratification_delta,
    )
    return env, temp_result, rh_result
