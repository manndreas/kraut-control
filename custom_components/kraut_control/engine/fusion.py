"""Multi-sensor fusion, outlier rejection, and offline fallback logic."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from datetime import datetime
from statistics import median
from types import MappingProxyType
from typing import Final

from ..const import (
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_IR_LEAF_CLAMP_DELTA_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
    DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
    DEFAULT_STOMATAL_RAMP_MINUTES,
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
        SensorPlacement.LOWER: 1.0,
        SensorPlacement.AMBIENT: 1.0,
    }
)


def fuse_sensor_samples(
    samples: Sequence[SensorSample],
    *,
    strategy: FusionStrategy = FusionStrategy.AVERAGE,
    min_valid: float,
    max_valid: float,
    max_outlier_deviation: float | None = None,
    worst_case_high: bool = True,
) -> FusedChannelResult:
    """Fuse 1..N sensor samples with bounds checking, outlier rejection, and fallback."""
    if not samples:
        return FusedChannelResult(value=None, degraded=True)

    unavailable_ids: list[str] = []
    stale_ids: list[str] = []
    outlier_ids: list[str] = []
    plausible: list[tuple[SensorSample, float]] = []

    for sample in samples:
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
            degraded=True,
        )

    surviving = plausible
    probe_spread_detected = False
    # Median outlier rejection needs >=3 sensors (2 sensors have no majority); keep all if
    # none survive (e.g. bimodal split) rather than blinding the controller.
    if len(plausible) >= 3 and max_outlier_deviation is not None and max_outlier_deviation > 0.0:
        med = median(val for _, val in plausible)
        inliers = [(s, val) for s, val in plausible if abs(val - med) <= max_outlier_deviation]
        if inliers:
            rejected_in_pass = [
                s.sensor_id for s, val in plausible if abs(val - med) > max_outlier_deviation
            ]
            outlier_ids.extend(rejected_in_pass)
            surviving = inliers
    elif (
        len(plausible) == 2
        and max_outlier_deviation is not None
        and max_outlier_deviation > 0.0
        and abs(plausible[0][1] - plausible[1][1]) > max_outlier_deviation
    ):
        # 2 probes have no majority to reject one; keep fused value but flag degradation (CG-13).
        probe_spread_detected = True

    if strategy is FusionStrategy.WORST_CASE:
        values = [val for _, val in surviving]
        fused_val = max(values) if worst_case_high else min(values)
    elif strategy is FusionStrategy.CANOPY_PRIORITY:
        weighted_sum = 0.0
        total_weight = 0.0
        for sample, val in surviving:
            weight = _CANOPY_PRIORITY_WEIGHTS[sample.placement]
            weighted_sum += val * weight
            total_weight += weight
        fused_val = weighted_sum / total_weight
    else:
        fused_val = sum(val for _, val in surviving) / len(surviving)

    active_ids = tuple(s.sensor_id for s, _ in surviving)
    degraded = bool(unavailable_ids or stale_ids or outlier_ids or probe_spread_detected)
    return FusedChannelResult(
        value=round(fused_val, 3),
        active_sensor_ids=active_ids,
        rejected_outlier_ids=tuple(outlier_ids),
        unavailable_sensor_ids=tuple(unavailable_ids),
        stale_sensor_ids=tuple(stale_ids),
        probe_spread_detected=probe_spread_detected,
        degraded=degraded,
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
    # WORST_CASE takes upper extremes because high temp (heat stress) and high RH (mold) dominate.
    temp_result = fuse_sensor_samples(
        temperature_samples,
        strategy=strategy,
        min_valid=MIN_VALID_TEMP_C,
        max_valid=MAX_VALID_TEMP_C,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
        worst_case_high=True,
    )
    rh_result = fuse_sensor_samples(
        humidity_samples,
        strategy=strategy,
        min_valid=MIN_VALID_RH_PCT,
        max_valid=MAX_VALID_RH_PCT,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
        worst_case_high=True,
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
    )
    return env, temp_result, rh_result
