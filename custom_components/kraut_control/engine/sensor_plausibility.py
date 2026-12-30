"""Pure, clock-free sensor plausibility detectors beyond basic staleness."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from types import MappingProxyType
from typing import Literal

from ..coercion import ensure_utc, is_finite_number
from ..const import (
    DEFAULT_DOOR_JUMP_COOLDOWN_SECONDS,
    DEFAULT_FLATLINE_EPSILON,
    DEFAULT_FLATLINE_HOLD_SECONDS,
    DEFAULT_JUMP_MAX_WINDOW_SECONDS,
    DEFAULT_JUMP_REBASELINE_SECONDS,
    DEFAULT_MAX_RH_JUMP_PCT,
    DEFAULT_MAX_TEMP_JUMP_C,
    DEFAULT_SATURATED_RH_CLEAR_PCT,
    DEFAULT_SATURATED_RH_HOLD_SECONDS,
    DEFAULT_SATURATED_RH_THRESHOLD_PCT,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
)
from .models import (
    FusedChannelResult,
    GrowthPhase,
    OperatingMode,
    SensorPlacement,
    SensorPlausibilityFault,
    SensorSample,
    ZoneKind,
    is_standby_tick,
)

__all__ = (
    "PlausibilityEvaluation",
    "ProbePlausibilityEntry",
    "SensorPlausibilityState",
    "collect_probe_disagreement_faults",
    "evaluate_sensor_plausibility",
)

type _MetricKind = Literal["temp", "rh"]


@dataclass(frozen=True, slots=True)
class ProbePlausibilityEntry:
    """Per-probe history carried across ticks for plausibility detection."""

    last_raw_value: float
    last_seen_utc: datetime
    flatline_since_utc: datetime
    flatline_had_climate_activity: bool = False
    saturated_since_utc: datetime | None = None
    saturated_fault_active: bool = False
    pending_jump_value: float | None = None
    pending_jump_utc: datetime | None = None
    jump_fault_active: bool = False
    last_reported_utc: datetime | None = None


@dataclass(frozen=True, slots=True)
class SensorPlausibilityState:
    """Immutable cross-tick plausibility state for one zone."""

    probes: Mapping[str, ProbePlausibilityEntry] = field(
        default_factory=lambda: MappingProxyType({})
    )
    last_door_open_utc: datetime | None = None
    last_lights_on: bool | None = None


@dataclass(frozen=True, slots=True)
class PlausibilityEvaluation:
    """Output of evaluating temperature and humidity samples for plausibility."""

    state: SensorPlausibilityState
    temperature_samples: tuple[SensorSample, ...]
    humidity_samples: tuple[SensorSample, ...]
    faults: tuple[SensorPlausibilityFault, ...]
    implausible_temp_ids: tuple[str, ...]
    implausible_rh_ids: tuple[str, ...]
    all_control_rh_implausible: bool


@dataclass(frozen=True, slots=True)
class _PlausibilityThresholds:
    """Resolved immutable threshold configuration for a single plausibility pass."""

    saturated_rh_threshold_pct: float
    saturated_rh_clear_pct: float
    saturated_rh_hold_seconds: float
    flatline_hold_seconds: float
    flatline_epsilon: float
    max_temp_jump_c: float
    max_rh_jump_pct: float
    jump_max_window_seconds: float
    jump_rebaseline_seconds: float
    door_jump_cooldown_seconds: float


def _probe_key(metric: _MetricKind, sensor_id: str) -> str:
    """Build canonical case-insensitive probe state key."""
    return f"{metric}:{sensor_id.strip().lower()}"


def _sample_raw_value(sample: SensorSample) -> float | None:
    """Extract finite raw reading (falling back to ``sample.value`` if uncalibrated)."""
    if is_finite_number(sample.raw_value):
        return float(sample.raw_value) + 0.0
    if is_finite_number(sample.value):
        return float(sample.value) + 0.0
    return None


def _is_within_physical_bounds(raw: float, metric: _MetricKind) -> bool:
    """Return True when ``raw`` lies within the valid physical sensor domain."""
    if metric == "temp":
        return MIN_VALID_TEMP_C <= raw <= MAX_VALID_TEMP_C
    return MIN_VALID_RH_PCT <= raw <= MAX_VALID_RH_PCT


def _resolve_door_suppression(
    prev_door_open_utc: datetime | None,
    *,
    contact_open: bool,
    now: datetime,
    cooldown_seconds: float,
) -> tuple[datetime | None, bool]:
    """Return ``(next_last_door_open_utc, suppression_active)`` for jump suppression."""
    if contact_open:
        return now, True
    if prev_door_open_utc is None:
        return None, False
    prev_utc = ensure_utc(prev_door_open_utc)
    elapsed = (now - prev_utc).total_seconds()
    if 0.0 <= elapsed <= cooldown_seconds:
        return prev_utc, True
    return None, False


def _evaluate_jump_detector(
    sample: SensorSample,
    *,
    metric: _MetricKind,
    raw: float,
    prev: ProbePlausibilityEntry,
    jump_dt: float,
    same_report: bool,
    sample_reported_utc: datetime | None,
    now: datetime,
    zone: ZoneKind,
    door_suppressed: bool,
    thresholds: _PlausibilityThresholds,
) -> tuple[SensorSample, ProbePlausibilityEntry, SensorPlausibilityFault | None] | None:
    """Evaluate single-tick spike absorption, Tick-2+ jump confirmation, and plateau re-baseline."""
    jump_limit = thresholds.max_temp_jump_c if metric == "temp" else thresholds.max_rh_jump_pct
    if door_suppressed or jump_dt > thresholds.jump_max_window_seconds:
        return None
    if abs(raw - prev.last_raw_value) <= jump_limit:
        return None

    # Re-baseline cleanly once a physically valid reading holds at a consistent new plateau
    # past the bounded hold window so legitimate shifts never lock a probe out permanently.
    plateau_consistent = (
        prev.pending_jump_value is not None and abs(raw - prev.pending_jump_value) <= jump_limit
    )
    if (
        plateau_consistent
        and prev.pending_jump_utc is not None
        and (now - ensure_utc(prev.pending_jump_utc)).total_seconds()
        >= thresholds.jump_rebaseline_seconds
    ):
        return None

    next_reported = (
        sample_reported_utc if sample_reported_utc is not None else prev.last_reported_utc
    )
    if same_report:
        if prev.jump_fault_active:
            next_pending_val = prev.pending_jump_value if plateau_consistent else raw
            next_pending_utc = (
                prev.pending_jump_utc if (plateau_consistent and prev.pending_jump_utc) else now
            )
            return (
                replace(sample, is_implausible=True, plausibility_reason="implausible_jump"),
                replace(
                    prev,
                    last_seen_utc=now,
                    last_reported_utc=next_reported,
                    pending_jump_value=next_pending_val,
                    pending_jump_utc=next_pending_utc,
                ),
                SensorPlausibilityFault(
                    sensor_id=sample.sensor_id,
                    metric=metric,
                    kind="implausible_jump",
                    zone=zone,
                    raw_value=raw,
                    reference_value=prev.last_raw_value,
                ),
            )
        if prev.pending_jump_value is not None:
            # Cached re-read of an unconfirmed Tick-1 spike: keep absorbed without escalating.
            return (
                replace(sample, transient_spike=True),
                replace(
                    prev,
                    last_seen_utc=now,
                    last_reported_utc=next_reported,
                ),
                None,
            )
        # Same-timestamp re-read (dt == 0.0): outside strict (0, jump_max_window] rate window.
        return None

    if prev.pending_jump_value is None and not prev.jump_fault_active:
        # Tick 1 single spike: absorb cleanly without emitting a persistent fault yet.
        return (
            replace(sample, transient_spike=True),
            replace(
                prev,
                last_seen_utc=now,
                last_reported_utc=next_reported,
                pending_jump_value=raw,
                pending_jump_utc=now,
            ),
            None,
        )

    # Tick 2+ confirmed jump: flag implausible while keeping baseline and plateau anchor intact.
    next_pending_val = prev.pending_jump_value if plateau_consistent else raw
    next_pending_utc = (
        prev.pending_jump_utc if (plateau_consistent and prev.pending_jump_utc) else now
    )
    return (
        replace(sample, is_implausible=True, plausibility_reason="implausible_jump"),
        replace(
            prev,
            last_seen_utc=now,
            last_reported_utc=next_reported,
            pending_jump_value=next_pending_val,
            pending_jump_utc=next_pending_utc,
            jump_fault_active=True,
        ),
        SensorPlausibilityFault(
            sensor_id=sample.sensor_id,
            metric=metric,
            kind="implausible_jump",
            zone=zone,
            raw_value=raw,
            reference_value=prev.last_raw_value,
        ),
    )


def _evaluate_saturated_rh(
    *,
    raw: float,
    prev: ProbePlausibilityEntry | None,
    now: datetime,
    dome_suppressed: bool,
    dehumidification_active: bool,
    thresholds: _PlausibilityThresholds,
) -> tuple[datetime | None, bool]:
    """Evaluate condensation-saturated RH state with latch and clear hysteresis."""
    if dome_suppressed or raw < thresholds.saturated_rh_clear_pct:
        return None, False
    if prev is not None and prev.saturated_fault_active:
        # Stay latched after moisture appliances pause until raw RH drops below clear threshold.
        sat_since = (
            ensure_utc(prev.saturated_since_utc) if prev.saturated_since_utc is not None else now
        )
        return sat_since, True
    if not dehumidification_active:
        return None, False
    if raw >= thresholds.saturated_rh_threshold_pct:
        sat_since = (
            ensure_utc(prev.saturated_since_utc)
            if (prev is not None and prev.saturated_since_utc is not None)
            else now
        )
        return (
            sat_since,
            (now - sat_since).total_seconds() >= thresholds.saturated_rh_hold_seconds,
        )
    if prev is not None and prev.saturated_since_utc is not None:
        # Hysteresis band [clear, threshold): preserve active saturation timer against jitter.
        sat_since = ensure_utc(prev.saturated_since_utc)
        return (
            sat_since,
            (now - sat_since).total_seconds() >= thresholds.saturated_rh_hold_seconds,
        )
    return None, False


def _evaluate_probe_sample(
    sample: SensorSample,
    *,
    metric: _MetricKind,
    prev: ProbePlausibilityEntry | None,
    now: datetime,
    zone: ZoneKind,
    door_suppressed: bool,
    dome_suppressed: bool,
    dehumidification_active: bool,
    passive_monitoring: bool,
    activity_now: bool,
    thresholds: _PlausibilityThresholds,
) -> tuple[SensorSample, ProbePlausibilityEntry | None, SensorPlausibilityFault | None]:
    """Evaluate one temperature or humidity sample against jump, saturation, and flatline rules."""
    if (
        sample.placement is SensorPlacement.MONITOR_ONLY
        or sample.is_stale
        or not sample.is_available
    ):
        return sample, None, None
    raw = _sample_raw_value(sample)
    if raw is None or not _is_within_physical_bounds(raw, metric):
        return sample, None, None

    sample_reported = (
        ensure_utc(sample.reported_at_utc) if sample.reported_at_utc is not None else None
    )

    if prev is not None:
        tick_dt = (now - ensure_utc(prev.last_seen_utc)).total_seconds()
        # Backward clock step (NTP jump): re-baseline cleanly without advancing timers or faulting.
        if tick_dt < 0.0:
            return (
                sample,
                ProbePlausibilityEntry(
                    last_raw_value=raw,
                    last_seen_utc=now,
                    flatline_since_utc=now,
                    last_reported_utc=sample_reported,
                ),
                None,
            )
        prev_reported = (
            ensure_utc(prev.last_reported_utc) if prev.last_reported_utc is not None else None
        )
        if sample_reported is not None and prev_reported is not None:
            report_dt = (sample_reported - prev_reported).total_seconds()
            if report_dt < 0.0:
                return (
                    sample,
                    ProbePlausibilityEntry(
                        last_raw_value=raw,
                        last_seen_utc=now,
                        flatline_since_utc=now,
                        last_reported_utc=sample_reported,
                    ),
                    None,
                )
            same_report = report_dt == 0.0
            jump_dt = report_dt
        else:
            same_report = tick_dt == 0.0
            jump_dt = tick_dt
        jump_outcome = _evaluate_jump_detector(
            sample,
            metric=metric,
            raw=raw,
            prev=prev,
            jump_dt=jump_dt,
            same_report=same_report,
            sample_reported_utc=sample_reported,
            now=now,
            zone=zone,
            door_suppressed=door_suppressed,
            thresholds=thresholds,
        )
        if jump_outcome is not None:
            return jump_outcome

    # Detector 2: Saturated RH (condensation-logged capacitive RH chip stuck at >= 99% while drying).
    sat_since: datetime | None = None
    saturated_fault = False
    if metric == "rh":
        sat_since, saturated_fault = _evaluate_saturated_rh(
            raw=raw,
            prev=prev,
            now=now,
            dome_suppressed=dome_suppressed,
            dehumidification_active=dehumidification_active,
            thresholds=thresholds,
        )

    # Detector 3: Flatline (frozen ADC/radio reporting identical values during active control).
    # Passive monitoring (Standby or passive Curing) resets flatline activity/timer so stale
    # pre-standby climate activity never carries over into or out of passive monitoring.
    if passive_monitoring:
        flat_since = now
        flat_active = False
    elif prev is None or abs(raw - prev.last_raw_value) > thresholds.flatline_epsilon:
        flat_since = now
        flat_active = False
    else:
        flat_since = ensure_utc(prev.flatline_since_utc)
        flat_active = prev.flatline_had_climate_activity or activity_now

    flatline_fault = (
        not passive_monitoring
        and not saturated_fault
        and flat_active
        and (now - flat_since).total_seconds() >= thresholds.flatline_hold_seconds
    )

    next_entry = ProbePlausibilityEntry(
        last_raw_value=raw,
        last_seen_utc=now,
        flatline_since_utc=flat_since,
        flatline_had_climate_activity=flat_active,
        saturated_since_utc=sat_since,
        saturated_fault_active=saturated_fault,
        last_reported_utc=sample_reported,
    )
    if saturated_fault:
        return (
            replace(sample, is_implausible=True, plausibility_reason="saturated_rh"),
            next_entry,
            SensorPlausibilityFault(
                sensor_id=sample.sensor_id,
                metric="rh",
                kind="saturated_rh",
                zone=zone,
                raw_value=raw,
            ),
        )
    if flatline_fault:
        return (
            replace(sample, is_implausible=True, plausibility_reason="flatline"),
            next_entry,
            SensorPlausibilityFault(
                sensor_id=sample.sensor_id,
                metric=metric,
                kind="flatline",
                zone=zone,
                raw_value=raw,
            ),
        )
    return sample, next_entry, None


def _is_usable_control_rh(sample: SensorSample) -> bool:
    """Return True when a non-monitor RH sample is available, fresh, plausible, and in range."""
    return (
        sample.placement is not SensorPlacement.MONITOR_ONLY
        and sample.is_available
        and not sample.is_stale
        and not sample.is_implausible
        and not sample.transient_spike
        and sample.value is not None
        and math.isfinite(sample.value)
        and MIN_VALID_RH_PCT <= sample.value <= MAX_VALID_RH_PCT
    )


def evaluate_sensor_plausibility(
    prev_state: SensorPlausibilityState,
    *,
    temperature_samples: Sequence[SensorSample],
    humidity_samples: Sequence[SensorSample],
    now_utc: datetime,
    zone: ZoneKind = ZoneKind.GROWBOX,
    phase: GrowthPhase | None = None,
    propagation_dome_used: bool = False,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    is_lights_on: bool | None = None,
    contact_open: bool = False,
    suppress_jumps: bool = False,
    dehumidification_active: bool = False,
    climate_activity_active: bool = False,
    saturated_rh_threshold_pct: float = DEFAULT_SATURATED_RH_THRESHOLD_PCT,
    saturated_rh_clear_pct: float = DEFAULT_SATURATED_RH_CLEAR_PCT,
    saturated_rh_hold_seconds: float = DEFAULT_SATURATED_RH_HOLD_SECONDS,
    flatline_hold_seconds: float = DEFAULT_FLATLINE_HOLD_SECONDS,
    flatline_epsilon: float = DEFAULT_FLATLINE_EPSILON,
    max_temp_jump_c: float = DEFAULT_MAX_TEMP_JUMP_C,
    max_rh_jump_pct: float = DEFAULT_MAX_RH_JUMP_PCT,
    jump_max_window_seconds: float = DEFAULT_JUMP_MAX_WINDOW_SECONDS,
    jump_rebaseline_seconds: float = DEFAULT_JUMP_REBASELINE_SECONDS,
    door_jump_cooldown_seconds: float = DEFAULT_DOOR_JUMP_COOLDOWN_SECONDS,
) -> PlausibilityEvaluation:
    """Evaluate temperature and humidity probes for saturation, flatline, and implausible jumps."""
    now = ensure_utc(now_utc)
    thresholds = _PlausibilityThresholds(
        saturated_rh_threshold_pct=saturated_rh_threshold_pct,
        saturated_rh_clear_pct=saturated_rh_clear_pct,
        saturated_rh_hold_seconds=saturated_rh_hold_seconds,
        flatline_hold_seconds=flatline_hold_seconds,
        flatline_epsilon=flatline_epsilon,
        max_temp_jump_c=max_temp_jump_c,
        max_rh_jump_pct=max_rh_jump_pct,
        jump_max_window_seconds=jump_max_window_seconds,
        jump_rebaseline_seconds=jump_rebaseline_seconds,
        door_jump_cooldown_seconds=door_jump_cooldown_seconds,
    )
    next_last_door_open, door_suppressed = _resolve_door_suppression(
        prev_state.last_door_open_utc,
        contact_open=contact_open,
        now=now,
        cooldown_seconds=thresholds.door_jump_cooldown_seconds,
    )
    jump_suppressed = door_suppressed or suppress_jumps
    # High humidity under a propagation dome (Propagation or Seedling) is physically expected,
    # so skip saturated_rh lockout while P1 mold ceilings and jump/flatline guards remain active.
    # Undomed carbon-filter-capped clone tents still catch wet/saturated RH probes.
    dome_suppressed = (
        zone is ZoneKind.GROWBOX
        and propagation_dome_used
        and phase in (GrowthPhase.PROPAGATION, GrowthPhase.SEEDLING)
    )
    light_transition = (
        prev_state.last_lights_on is not None
        and is_lights_on is not None
        and is_lights_on != prev_state.last_lights_on
    )
    passive_monitoring = (
        operating_mode is OperatingMode.STANDBY
        if phase is None
        else is_standby_tick(operating_mode, phase)
    )
    activity_now = not passive_monitoring and (climate_activity_active or light_transition)
    next_lights_on = is_lights_on if is_lights_on is not None else prev_state.last_lights_on

    next_probes: dict[str, ProbePlausibilityEntry] = {}
    out_temp: list[SensorSample] = []
    out_rh: list[SensorSample] = []
    faults: list[SensorPlausibilityFault] = []
    implausible_temp_ids: list[str] = []
    implausible_rh_ids: list[str] = []

    metric_batches: tuple[
        tuple[_MetricKind, Sequence[SensorSample], list[SensorSample], list[str]], ...
    ] = (
        ("temp", temperature_samples, out_temp, implausible_temp_ids),
        ("rh", humidity_samples, out_rh, implausible_rh_ids),
    )
    for metric, samples, out_samples, implausible_ids in metric_batches:
        for sample in samples:
            key = _probe_key(metric, sample.sensor_id)
            updated, next_entry, fault = _evaluate_probe_sample(
                sample,
                metric=metric,
                prev=prev_state.probes.get(key),
                now=now,
                zone=zone,
                door_suppressed=jump_suppressed,
                dome_suppressed=dome_suppressed,
                dehumidification_active=dehumidification_active,
                passive_monitoring=passive_monitoring,
                activity_now=activity_now,
                thresholds=thresholds,
            )
            out_samples.append(updated)
            if next_entry is not None:
                next_probes[key] = next_entry
            if fault is not None:
                faults.append(fault)
            if updated.is_implausible:
                implausible_ids.append(updated.sensor_id)

    control_rh = [s for s in out_rh if s.placement is not SensorPlacement.MONITOR_ONLY]
    all_control_rh_implausible = any(s.is_implausible for s in control_rh) and not any(
        _is_usable_control_rh(s) for s in control_rh
    )
    next_state = SensorPlausibilityState(
        probes=MappingProxyType(next_probes),
        last_door_open_utc=next_last_door_open,
        last_lights_on=next_lights_on,
    )
    return PlausibilityEvaluation(
        state=next_state,
        temperature_samples=tuple(out_temp),
        humidity_samples=tuple(out_rh),
        faults=tuple(faults),
        implausible_temp_ids=tuple(implausible_temp_ids),
        implausible_rh_ids=tuple(implausible_rh_ids),
        all_control_rh_implausible=all_control_rh_implausible,
    )


def collect_probe_disagreement_faults(
    temp_result: FusedChannelResult,
    rh_result: FusedChannelResult,
    *,
    zone: ZoneKind = ZoneKind.GROWBOX,
) -> tuple[SensorPlausibilityFault, ...]:
    """Collect calibrated multi-probe disagreement faults from fused channel results."""
    faults: list[SensorPlausibilityFault] = []
    channels: tuple[tuple[_MetricKind, FusedChannelResult], ...] = (
        ("temp", temp_result),
        ("rh", rh_result),
    )
    for metric, result in channels:
        if not result.probe_spread_detected:
            continue
        for sensor_id in result.active_sensor_ids:
            faults.append(
                SensorPlausibilityFault(
                    sensor_id=sensor_id,
                    metric=metric,
                    kind="probe_disagreement",
                    zone=zone,
                )
            )
    return tuple(faults)
