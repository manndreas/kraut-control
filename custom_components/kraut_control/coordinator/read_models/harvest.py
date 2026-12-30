"""Harvest readiness, phase-plan progress, drying equilibrium, and curing read models."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...coercion import (
    days_since,
    ensure_utc,
    is_finite_number,
    is_strict_int,
    opt_str,
    strict_finite_float,
)
from ...const import (
    CONF_CONTAINER_NAME,
    CONF_GENETICS_TYPE,
    CONF_SENSOR_CALIBRATIONS,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_CURING_JAR_MIN_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
)
from ...engine import (
    PLAN_PHASES,
    CuringContainerSnapshot,
    GeneticsType,
    GrowthPhase,
    HarvestReadinessEvaluation,
    PersistentCounters,
    RunType,
    TrichomeSample,
    evaluate_harvest_readiness,
    is_phase_plan_due,
    normalize_run_type,
    resolve_phase_plan_days,
)
from ...engine.harvest import normalize_harvest_slot_preference
from ...runs.metrics import compute_run_summary_view
from ...telemetry import read_curing_containers
from .energy import entry_genetics

if TYPE_CHECKING:
    from ...engine import (
        ControllerConfig,
        EffectivePhaseTargets,
        LightsOnShiftState,
        ZoneEnvironment,
    )
    from ...engine.harvest import HarvestSlotPreference
    from ...engine.models import PsychrometricMetrics
    from ...persistence import RunJournalEntry, TrichomeReading
    from .. import GrowboxCoordinatorData, KrautControlCoordinator

__all__ = [
    "DryingEquilibriumDisplay",
    "PhasePlanStatus",
    "collect_curing_container_states",
    "evaluate_coordinator_harvest_readiness",
    "evaluate_phase_plan_status",
    "has_custom_phase_plan",
    "is_harvest_slot_open_one_shot",
    "resolve_drying_equilibrium_display",
]

# Absorb minor tick/rounding drift when matching the latched one-shot slot window end.
_SLOT_WINDOW_MATCH_TOLERANCE_SECONDS: Final = 60.0
_MAX_PRE_READY_PCT: Final = 99.9
_TRICHOME_PCT_TOTAL: Final = 100


def _finite_float(value: object) -> float | None:
    """Return finite non-bool float normalized so ``-0.0`` becomes ``+0.0``, else ``None``."""
    parsed = strict_finite_float(value)
    return parsed + 0.0 if parsed is not None else None


def _plausible_rh(value: object) -> float | None:
    """Return finite RH within ``[MIN_VALID_RH_PCT, MAX_VALID_RH_PCT]``, else ``None``."""
    parsed = _finite_float(value)
    if parsed is not None and MIN_VALID_RH_PCT <= parsed <= MAX_VALID_RH_PCT:
        return parsed
    return None


def _plausible_temp(value: object) -> float | None:
    """Return finite temperature within ``[MIN_VALID_TEMP_C, MAX_VALID_TEMP_C]``, else ``None``."""
    parsed = _finite_float(value)
    if parsed is not None and MIN_VALID_TEMP_C <= parsed <= MAX_VALID_TEMP_C:
        return parsed
    return None


def _strict_positive_int(value: object) -> int | None:
    """Return finite strict int ``>= 1`` (rejecting bool and float-overflowing ints)."""
    if is_strict_int(value) and is_finite_number(value) and value >= 1:
        return value
    return None


def _strict_non_negative_int(value: object) -> int:
    """Return finite strict int ``>= 0``, falling back to ``0`` on invalid/overflowing input."""
    if is_strict_int(value) and is_finite_number(value) and value >= 0:
        return value
    return 0


def _optional_utc(value: datetime | None) -> datetime | None:
    """Normalize an optional ``datetime`` to UTC."""
    return ensure_utc(value) if value is not None else None


def _local_dt_cache_token(local_dt: datetime) -> tuple[object, ...]:
    """Capture wall time, PEP-495 fold, timezone, and UTC offset for cache-key identity."""
    # Python compares cross-zone datetimes by instant and ignores fold within one zone,
    # so bare datetime equality would collide on timezone swaps or fall-back repeated hours.
    return (local_dt.replace(tzinfo=None), local_dt.fold, local_dt.tzinfo, local_dt.utcoffset())


def _shift_cache_token(shift: LightsOnShiftState | None) -> tuple[object, ...] | None:
    """Normalize an active gradual shift state into a UTC-canonical cache token."""
    if shift is None:
        return None
    return (
        shift.start_time,
        shift.current_time,
        shift.target_time,
        shift.max_minutes_per_day,
        shift.step_direction,
        _optional_utc(shift.next_step_at_utc),
        shift.total_steps,
        shift.completed_steps,
    )


def _resolve_entry_genetics(
    meta_genetics: object,
    entry_data: Mapping[str, object],
) -> GeneticsType:
    """Resolve effective run genetics, falling back to entry data when metadata is blank."""
    if isinstance(meta_genetics, GeneticsType):
        return meta_genetics
    return entry_genetics(opt_str(meta_genetics) or entry_data.get(CONF_GENETICS_TYPE))


def _resolve_lung_room_readings(
    *,
    data: GrowboxCoordinatorData | None,
    lung_env: ZoneEnvironment | None,
    lung_metrics: PsychrometricMetrics | None,
) -> tuple[float | None, float | None]:
    """Resolve finite ``(temp_c, rh_pct)`` without letting previous-tick metrics mask ``lung_env``."""
    if lung_metrics is not None:
        return (
            _finite_float(lung_metrics.air_temp_c),
            _finite_float(lung_metrics.relative_humidity_pct),
        )
    if lung_env is not None:
        return (
            _finite_float(lung_env.temperature_c),
            _finite_float(lung_env.relative_humidity_pct),
        )
    if data is None:
        return None, None
    if data.result.lung_room_metrics is not None:
        return (
            _finite_float(data.result.lung_room_metrics.air_temp_c),
            _finite_float(data.result.lung_room_metrics.relative_humidity_pct),
        )
    if data.snapshot.lung_room is not None:
        return (
            _finite_float(data.snapshot.lung_room.temperature_c),
            _finite_float(data.snapshot.lung_room.relative_humidity_pct),
        )
    return None, None


def _validated_trichome_split(reading: TrichomeReading) -> tuple[int, int, int] | None:
    """Validate strict-int trichome percentages in ``0..100`` summing to ``100``."""
    clear = reading.clear_pct
    cloudy = reading.cloudy_pct
    amber = reading.amber_pct
    if (
        is_strict_int(clear)
        and is_strict_int(cloudy)
        and is_strict_int(amber)
        and 0 <= clear <= _TRICHOME_PCT_TOTAL
        and 0 <= cloudy <= _TRICHOME_PCT_TOTAL
        and 0 <= amber <= _TRICHOME_PCT_TOTAL
        and clear + cloudy + amber == _TRICHOME_PCT_TOTAL
    ):
        return clear, cloudy, amber
    return None


def _extract_trichome_samples(
    journal: Sequence[RunJournalEntry],
) -> tuple[TrichomeSample, ...]:
    """Extract validated, UTC-normalized trichome samples as a cacheable tuple."""
    samples: list[TrichomeSample] = []
    for item in journal:
        reading = item.trichome_reading
        if reading is None:
            continue
        split = _validated_trichome_split(reading)
        if split is None:
            continue
        clear, cloudy, amber = split
        run_day = _strict_positive_int(item.run_day) or 1
        samples.append(
            TrichomeSample(
                timestamp_utc=ensure_utc(item.timestamp_utc),
                run_day=run_day,
                clear_pct=clear,
                cloudy_pct=cloudy,
                amber_pct=amber,
            )
        )
    return tuple(samples)


@dataclass(frozen=True, slots=True)
class _HarvestEvalContext:
    """Resolved, sanitized inputs and canonical cache key for one harvest-readiness query."""

    now_utc: datetime
    cfg: ControllerConfig
    targets: EffectivePhaseTargets
    counters: PersistentCounters
    genetics: GeneticsType
    has_lung_room: bool
    room_temp: float | None
    room_rh: float | None
    flower_started_at: datetime | None
    completed_flower_days: int
    expected_harvest_day: int | None
    slot_preference: HarvestSlotPreference
    harvest_ready_marked: bool
    run_type: RunType
    target_hours_valid: bool
    lock_light_off: bool
    samples: tuple[TrichomeSample, ...]
    cache_key: tuple[object, ...]


def _build_harvest_eval_context(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
    cfg: ControllerConfig | None,
    targets: EffectivePhaseTargets | None,
    counters: PersistentCounters | None,
    lung_env: ZoneEnvironment | None,
    lung_metrics: PsychrometricMetrics | None,
) -> _HarvestEvalContext:
    """Resolve coordinator defaults, sanitize numeric fields, and assemble the cache key."""
    data = coord.data
    stored = coord.stored_state
    safe_now_utc = ensure_utc(now_utc)
    room_temp, room_rh = _resolve_lung_room_readings(
        data=data,
        lung_env=lung_env,
        lung_metrics=lung_metrics,
    )
    resolved_counters = (
        counters
        if counters is not None
        else (data.result.counters if data is not None else stored.counters)
    )
    resolved_cfg = cfg if cfg is not None else coord.build_controller_config()
    resolved_targets = targets if targets is not None else coord.build_effective_targets()
    tick_completed_on = data.result.completed_lights_on_time if data is not None else None

    meta = stored.current_run_metadata
    genetics = _resolve_entry_genetics(meta.genetics_type, coord.entry.data)
    has_lung_room = coord.lung_room_subentry is not None
    flower_started_at = _optional_utc(stored.flower_started_at)
    completed_flower_days = _strict_non_negative_int(stored.completed_flower_days)
    expected_harvest_day = _strict_positive_int(meta.expected_harvest_day)
    slot_preference = normalize_harvest_slot_preference(opt_str(meta.harvest_slot_preference))
    harvest_ready_marked = bool(stored.harvest_ready_marked)
    run_type = normalize_run_type(getattr(meta, "run_type", None))
    target_hours_token = _finite_float(resolved_targets.hours_on)
    lock_light_off = bool(resolved_targets.lock_light_off)
    samples = _extract_trichome_samples(stored.current_run_journal)

    cache_key: tuple[object, ...] = (
        coord.state_revision,
        safe_now_utc,
        _local_dt_cache_token(local_dt),
        stored.active_phase.value,
        genetics.value,
        run_type.value,
        has_lung_room,
        room_temp,
        room_rh,
        resolved_cfg.lights_on_time,
        _finite_float(resolved_cfg.pre_dark_purge_minutes),
        target_hours_token,
        lock_light_off,
        _optional_utc(resolved_counters.run_started_at),
        _optional_utc(resolved_counters.phase_started_at),
        _shift_cache_token(resolved_counters.lights_on_shift),
        tick_completed_on,
        flower_started_at,
        completed_flower_days,
        expected_harvest_day,
        slot_preference,
        harvest_ready_marked,
        samples,
    )
    return _HarvestEvalContext(
        now_utc=safe_now_utc,
        cfg=resolved_cfg,
        targets=resolved_targets,
        counters=resolved_counters,
        genetics=genetics,
        has_lung_room=has_lung_room,
        room_temp=room_temp,
        room_rh=room_rh,
        flower_started_at=flower_started_at,
        completed_flower_days=completed_flower_days,
        expected_harvest_day=expected_harvest_day,
        slot_preference=slot_preference,
        harvest_ready_marked=harvest_ready_marked,
        run_type=run_type,
        target_hours_valid=target_hours_token is not None,
        lock_light_off=lock_light_off,
        samples=samples,
        cache_key=cache_key,
    )


def evaluate_coordinator_harvest_readiness(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
    cfg: ControllerConfig | None = None,
    targets: EffectivePhaseTargets | None = None,
    counters: PersistentCounters | None = None,
    lung_env: ZoneEnvironment | None = None,
    lung_metrics: PsychrometricMetrics | None = None,
) -> HarvestReadinessEvaluation:
    """Evaluate advisory Harvest Readiness once as a revision-cached shared read model."""
    cache = coord.read_model_cache
    ctx = _build_harvest_eval_context(
        coord,
        now_utc=now_utc,
        local_dt=local_dt,
        cfg=cfg,
        targets=targets,
        counters=counters,
        lung_env=lung_env,
        lung_metrics=lung_metrics,
    )
    if cache.harvest_key == ctx.cache_key and cache.harvest_value is not None:
        return cache.harvest_value

    stored = coord.stored_state
    view = compute_run_summary_view(
        now=ctx.now_utc,
        counters=ctx.counters,
        active_phase=stored.active_phase,
        flower_started_at=ctx.flower_started_at,
        completed_flower_days=ctx.completed_flower_days,
    )
    resolved_photo = coord.resolve_effective_photoperiod(
        ctx.now_utc,
        local_dt,
        cfg=ctx.cfg,
        targets=ctx.targets,
        counters=ctx.counters,
    )
    projected_next_lights_on_utc = (
        resolved_photo.next_transition_utc if not resolved_photo.window.is_lights_on else None
    )
    resolved_hours = _finite_float(resolved_photo.effective_hours_on)
    effective_hours_on = (
        resolved_hours if (ctx.target_hours_valid and resolved_hours is not None) else 0.0
    )

    evaluation = evaluate_harvest_readiness(
        active_phase=stored.active_phase,
        genetics=ctx.genetics,
        run_day=view.total_days,
        flower_day=view.flower_days,
        expected_harvest_day=ctx.expected_harvest_day,
        harvest_slot_preference=ctx.slot_preference,
        harvest_ready_marked=ctx.harvest_ready_marked,
        trichome_samples=ctx.samples,
        now_utc=ctx.now_utc,
        local_dt=local_dt,
        lights_on_time=resolved_photo.effective_lights_on_time,
        hours_on=effective_hours_on,
        lock_light_off=ctx.lock_light_off,
        next_light_transition_utc=projected_next_lights_on_utc,
        has_lung_room=ctx.has_lung_room,
        lung_room_temp_c=ctx.room_temp,
        lung_room_rh_pct=ctx.room_rh,
        run_type=ctx.run_type,
    )
    cache.harvest_key = ctx.cache_key
    cache.harvest_value = evaluation
    return evaluation


def is_harvest_slot_open_one_shot(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
) -> tuple[bool, HarvestReadinessEvaluation]:
    """Return ``(is_open_one_shot, evaluation)`` for the ``harvest_slot_open`` binary sensor."""
    safe_now = ensure_utc(now_utc)
    ev = evaluate_coordinator_harvest_readiness(coord, now_utc=safe_now, local_dt=local_dt)
    stored = coord.stored_state
    active_end = stored.harvest_slot_active_window_end
    window_end = ev.slot_window.window_end_utc
    if (
        not ev.slot_trigger_eligible
        or stored.harvest_slot_fired_at is None
        or active_end is None
        or window_end is None
    ):
        return False, ev
    active_end_utc = ensure_utc(active_end)
    # Stay ON only for the single slot window that latched harvest_slot_fired_at (one-shot).
    same_window = (
        abs((ensure_utc(window_end) - active_end_utc).total_seconds())
        <= _SLOT_WINDOW_MATCH_TOLERANCE_SECONDS
    )
    return same_window and safe_now < active_end_utc, ev


_PLAN_PHASE_VALUES: Final[frozenset[str]] = frozenset(p.value for p in PLAN_PHASES)
_MIN_PHASE_PLAN_DAYS: Final = 1
_MAX_PHASE_PLAN_DAYS: Final = 365


def has_custom_phase_plan(custom_plan: Mapping[str, int] | None) -> bool:
    """Return True when the user explicitly configured at least one valid phase-plan duration."""
    if not isinstance(custom_plan, Mapping):
        return False
    for key, raw_days in custom_plan.items():
        if (
            isinstance(key, str)
            and key in _PLAN_PHASE_VALUES
            and is_strict_int(raw_days)
            and _MIN_PHASE_PLAN_DAYS <= raw_days <= _MAX_PHASE_PLAN_DAYS
        ):
            return True
    return False


@dataclass(frozen=True, slots=True)
class PhasePlanStatus:
    """Resolved phase-plan progress and due state shared by sensors and binary sensors."""

    due: bool
    phase_day: int
    planned_days: int | None
    overdue_days: int
    phase_plan_days: dict[str, int]


def evaluate_phase_plan_status(coord: KrautControlCoordinator) -> PhasePlanStatus:
    """Compute active phase-plan progress and due state once for sensors and binary sensors."""
    state = coord.stored_state
    data = coord.data
    if data is not None:
        now_utc = ensure_utc(data.snapshot.now_utc)
        phase_started_at = data.result.counters.phase_started_at
    else:
        now_utc = dt_util.utcnow()
        phase_started_at = state.counters.phase_started_at
    phase_day = days_since(phase_started_at, now_utc)
    run_type = normalize_run_type(getattr(state.current_run_metadata, "run_type", None))
    if run_type is RunType.MOTHER:
        return PhasePlanStatus(
            due=False,
            phase_day=phase_day,
            planned_days=None,
            overdue_days=0,
            phase_plan_days={},
        )
    genetics = _resolve_entry_genetics(state.current_run_metadata.genetics_type, coord.entry.data)
    custom_plan = (
        state.current_run_phase_plan if isinstance(state.current_run_phase_plan, Mapping) else None
    )
    raw_due, planned_days = is_phase_plan_due(
        active_phase=state.active_phase,
        phase_day=phase_day,
        genetics=genetics,
        custom_plan=custom_plan,
        run_type=run_type,
    )
    # Mute advisory due warnings when using unconfirmed genetics defaults; keep planned_days
    # and phase_plan_days intact for energy forecasts and curing duration estimates.
    due = raw_due and has_custom_phase_plan(custom_plan)
    resolved = resolve_phase_plan_days(genetics, custom_plan)
    overdue_days = max(0, phase_day - planned_days) if (due and planned_days is not None) else 0
    # Match run_overview.py: keep standard seed runs on the 7-phase timeline unless propagation
    # is currently active, recorded in history/actuals, or explicitly customized in the plan.
    raw_phase_history = getattr(state, "current_run_phase_history", ())
    raw_phase_actual_days = getattr(state, "current_run_phase_actual_days", None)
    has_propagation_history = any(
        (rec_phase := opt_str(rec.phase)) is not None
        and rec_phase.lower() == GrowthPhase.PROPAGATION.value
        for rec in raw_phase_history
    ) or (
        isinstance(raw_phase_actual_days, Mapping)
        and GrowthPhase.PROPAGATION.value in raw_phase_actual_days
    )
    include_propagation = (
        state.active_phase is GrowthPhase.PROPAGATION
        or has_propagation_history
        or (isinstance(custom_plan, Mapping) and GrowthPhase.PROPAGATION.value in custom_plan)
    )
    visible_phases = (
        PLAN_PHASES
        if include_propagation
        else tuple(phase for phase in PLAN_PHASES if phase is not GrowthPhase.PROPAGATION)
    )
    return PhasePlanStatus(
        due=due,
        phase_day=phase_day,
        planned_days=planned_days,
        overdue_days=overdue_days,
        phase_plan_days={phase.value: resolved[phase] for phase in visible_phases},
    )


@dataclass(frozen=True, slots=True)
class DryingEquilibriumDisplay:
    """Clamped display progress for the Drying 60/60 equilibrium readiness counter."""

    hours: float
    target_hours: float
    pct: float
    ready: bool


def resolve_drying_equilibrium_display(
    *,
    raw_hours: float,
    reached: bool | None,
    target_hours: float = DEFAULT_DRYING_EQUILIBRIUM_HOURS,
) -> DryingEquilibriumDisplay:
    """Compute clamped display progress so 24.0 / 24 h (100%) only shows once ready."""
    parsed_hours = _finite_float(raw_hours)
    safe_hours = max(0.0, parsed_hours) + 0.0 if parsed_hours is not None else 0.0
    parsed_target = _finite_float(target_hours)
    target = (
        parsed_target
        if (parsed_target is not None and parsed_target > 0.0)
        else float(DEFAULT_DRYING_EQUILIBRIUM_HOURS)
    )
    ready = bool(reached) if reached is not None else (safe_hours >= target)
    hours = round(safe_hours, 1) + 0.0
    if not ready and hours >= target:
        hours = round(max(0.0, target - 0.1), 1) + 0.0
    if ready:
        pct = 100.0
    else:
        # Cap numerator at target so huge finite safe_hours cannot overflow (hours / target) * 100.
        ratio = min(safe_hours, target) / target
        pct = min(_MAX_PRE_READY_PCT, round(ratio * 100.0, 1)) + 0.0
    return DryingEquilibriumDisplay(hours=hours, target_hours=target, pct=pct, ready=ready)


def _sanitize_curing_snapshot(
    snap: CuringContainerSnapshot,
    sub: ConfigSubentry,
) -> CuringContainerSnapshot:
    """Return a curing snapshot with finite, plausible telemetry and non-blank fallback name."""
    name = (
        opt_str(snap.name)
        or opt_str(sub.data.get(CONF_CONTAINER_NAME))
        or opt_str(sub.title)
        or sub.subentry_id
    )
    burp_rh = _plausible_rh(snap.burp_alert_rh_pct)
    dry_rh = _plausible_rh(snap.dry_alert_rh_pct)
    return CuringContainerSnapshot(
        container_id=snap.container_id,
        name=name,
        humidity_pct=_plausible_rh(snap.humidity_pct),
        temperature_c=_plausible_temp(snap.temperature_c),
        burp_alert_rh_pct=(
            burp_rh if burp_rh is not None else float(DEFAULT_CURING_JAR_BURP_RH_PCT)
        ),
        dry_alert_rh_pct=(dry_rh if dry_rh is not None else float(DEFAULT_CURING_JAR_MIN_RH_PCT)),
    )


def collect_curing_container_states(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData | None,
    now_utc: datetime,
) -> list[tuple[ConfigSubentry, CuringContainerSnapshot, bool]]:
    """Resolve live snapshots and burp-needed flags for all configured curing containers."""
    safe_now_utc = ensure_utc(now_utc)
    snap_by_id: dict[str, CuringContainerSnapshot] = (
        {c.container_id: c for c in data.snapshot.curing_containers} if data is not None else {}
    )
    burp_ids = frozenset(data.result.curing_burp_container_ids) if data is not None else frozenset()
    raw_options = getattr(getattr(coord, "entry", None), "options", None)
    raw_calibrations = (
        raw_options.get(CONF_SENSOR_CALIBRATIONS) if isinstance(raw_options, Mapping) else None
    )
    calibrations: Mapping[str, object] | None = (
        raw_calibrations if isinstance(raw_calibrations, Mapping) else None
    )
    rows: list[tuple[ConfigSubentry, CuringContainerSnapshot, bool]] = []
    for sub in coord.curing_container_subentries:
        raw_snap = snap_by_id.get(sub.subentry_id)
        if raw_snap is None:
            snap = _sanitize_curing_snapshot(
                read_curing_containers(
                    hass,
                    (sub,),
                    now_utc=safe_now_utc,
                    sensor_calibrations=calibrations,
                )[0],
                sub,
            )
            burp_needed = (
                snap.humidity_pct is not None and snap.humidity_pct >= snap.burp_alert_rh_pct
            )
        else:
            snap = _sanitize_curing_snapshot(raw_snap, sub)
            burp_needed = snap.humidity_pct is not None and sub.subentry_id in burp_ids
        rows.append((sub, snap, burp_needed))
    return rows
