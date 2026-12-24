"""Harvest readiness and phase-plan progress read models."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant

from ...coercion import days_since
from ...const import CONF_GENETICS_TYPE, DEFAULT_DRYING_EQUILIBRIUM_HOURS
from ...engine import (
    PLAN_PHASES,
    CuringContainerSnapshot,
    HarvestReadinessEvaluation,
    PersistentCounters,
    TrichomeSample,
    evaluate_harvest_readiness,
    is_phase_plan_due,
    resolve_phase_plan_days,
)
from ...telemetry import read_curing_containers
from .energy import entry_genetics

if TYPE_CHECKING:
    from ...engine import (
        ControllerConfig,
        EffectivePhaseTargets,
        ZoneEnvironment,
    )
    from ...engine.models import PsychrometricMetrics
    from .. import GrowboxCoordinatorData, KrautControlCoordinator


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
    from ...runs.metrics import compute_run_summary_view

    cache = coord.read_model_cache
    data = coord.data
    resolved_lung_metrics = (
        lung_metrics
        if lung_metrics is not None
        else (data.result.lung_room_metrics if data is not None else None)
    )
    resolved_lung_env = (
        lung_env
        if lung_env is not None
        else (data.snapshot.lung_room if data is not None else None)
    )
    room_temp = (
        resolved_lung_metrics.air_temp_c
        if resolved_lung_metrics is not None
        else (resolved_lung_env.temperature_c if resolved_lung_env is not None else None)
    )
    room_rh = (
        resolved_lung_metrics.relative_humidity_pct
        if resolved_lung_metrics is not None
        else (resolved_lung_env.relative_humidity_pct if resolved_lung_env is not None else None)
    )

    stored = coord.stored_state
    resolved_counters = (
        counters
        if counters is not None
        else (data.result.counters if data is not None else stored.counters)
    )
    resolved_cfg = cfg if cfg is not None else coord.build_controller_config()
    resolved_targets = targets if targets is not None else coord.build_effective_targets()
    tick_completed_on = data.result.completed_lights_on_time if data is not None else None
    harvest_key: tuple[object, ...] = (
        coord.state_revision,
        now_utc,
        local_dt,
        room_temp,
        room_rh,
        resolved_cfg.lights_on_time,
        resolved_cfg.pre_dark_purge_minutes,
        resolved_targets.hours_on,
        resolved_targets.lock_light_off,
        resolved_counters.run_started_at,
        resolved_counters.phase_started_at,
        resolved_counters.lights_on_shift,
        tick_completed_on,
    )
    if cache.harvest_key == harvest_key and cache.harvest_value is not None:
        return cache.harvest_value

    meta = stored.current_run_metadata
    genetics = entry_genetics(meta.genetics_type or coord.entry.data.get(CONF_GENETICS_TYPE))
    lung_sub = coord.lung_room_subentry

    view = compute_run_summary_view(
        now=now_utc,
        counters=resolved_counters,
        active_phase=stored.active_phase,
        flower_started_at=stored.flower_started_at,
        completed_flower_days=stored.completed_flower_days,
    )
    resolved_photo = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=resolved_cfg,
        targets=resolved_targets,
        counters=resolved_counters,
    )
    projected_next_lights_on_utc = (
        resolved_photo.next_transition_utc if not resolved_photo.window.is_lights_on else None
    )
    samples = [
        TrichomeSample(
            timestamp_utc=item.timestamp_utc,
            run_day=item.run_day,
            clear_pct=item.trichome_reading.clear_pct,
            cloudy_pct=item.trichome_reading.cloudy_pct,
            amber_pct=item.trichome_reading.amber_pct,
        )
        for item in stored.current_run_journal
        if item.trichome_reading is not None
    ]

    evaluation = evaluate_harvest_readiness(
        active_phase=stored.active_phase,
        genetics=genetics,
        run_day=view.total_days,
        flower_day=view.flower_days,
        expected_harvest_day=meta.expected_harvest_day,
        harvest_slot_preference=meta.harvest_slot_preference,
        harvest_ready_marked=stored.harvest_ready_marked,
        trichome_samples=samples,
        now_utc=now_utc,
        local_dt=local_dt,
        lights_on_time=resolved_photo.effective_lights_on_time,
        hours_on=resolved_photo.effective_hours_on,
        lock_light_off=resolved_targets.lock_light_off,
        next_light_transition_utc=projected_next_lights_on_utc,
        has_lung_room=lung_sub is not None,
        lung_room_temp_c=room_temp,
        lung_room_rh_pct=room_rh,
    )
    cache.harvest_key = harvest_key
    cache.harvest_value = evaluation
    return evaluation


def is_harvest_slot_open_one_shot(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
) -> tuple[bool, HarvestReadinessEvaluation]:
    """Return ``(is_open_one_shot, evaluation)`` for the ``harvest_slot_open`` binary sensor."""
    ev = evaluate_coordinator_harvest_readiness(coord, now_utc=now_utc, local_dt=local_dt)
    stored = coord.stored_state
    active_end = stored.harvest_slot_active_window_end
    if (
        not ev.slot_trigger_eligible
        or stored.harvest_slot_fired_at is None
        or active_end is None
        or ev.slot_window.window_end_utc is None
    ):
        return False, ev
    # Stay ON only for the single slot window that latched harvest_slot_fired_at (one-shot).
    same_window = abs((ev.slot_window.window_end_utc - active_end).total_seconds()) <= 60.0
    return same_window and now_utc < active_end, ev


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
    now_utc = data.snapshot.now_utc
    phase_day = days_since(data.result.counters.phase_started_at, now_utc)
    genetics = entry_genetics(
        state.current_run_metadata.genetics_type or coord.entry.data.get(CONF_GENETICS_TYPE)
    )
    due, planned_days = is_phase_plan_due(
        active_phase=state.active_phase,
        phase_day=phase_day,
        genetics=genetics,
        custom_plan=state.current_run_phase_plan,
    )
    resolved = resolve_phase_plan_days(genetics, state.current_run_phase_plan)
    overdue_days = max(0, phase_day - planned_days) if (due and planned_days is not None) else 0
    return PhasePlanStatus(
        due=due,
        phase_day=phase_day,
        planned_days=planned_days,
        overdue_days=overdue_days,
        phase_plan_days={phase.value: resolved[phase] for phase in PLAN_PHASES},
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
) -> DryingEquilibriumDisplay:
    """Compute clamped display progress so 24.0 / 24 h (100%) only shows once ready."""
    safe_hours = max(0.0, raw_hours)
    target = float(DEFAULT_DRYING_EQUILIBRIUM_HOURS)
    ready = bool(reached) if reached is not None else (safe_hours >= target)
    hours = round(safe_hours, 1)
    if not ready and hours >= target:
        hours = round(max(0.0, target - 0.1), 1)
    pct = 100.0 if ready else min(99.9, round((safe_hours / target) * 100.0, 1))
    return DryingEquilibriumDisplay(hours=hours, target_hours=target, pct=pct, ready=ready)


def collect_curing_container_states(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData | None,
    now_utc: datetime,
) -> list[tuple[ConfigSubentry, CuringContainerSnapshot, bool]]:
    """Resolve live snapshots and burp-needed flags for all configured curing containers."""
    snap_by_id: dict[str, CuringContainerSnapshot] = (
        {c.container_id: c for c in data.snapshot.curing_containers} if data is not None else {}
    )
    burp_ids = set(data.result.curing_burp_container_ids) if data is not None else set()
    rows: list[tuple[ConfigSubentry, CuringContainerSnapshot, bool]] = []
    for sub in coord.curing_container_subentries:
        snap = snap_by_id.get(sub.subentry_id)
        if snap is None:
            snap = read_curing_containers(hass, (sub,), now_utc=now_utc)[0]
            burp_needed = (
                snap.humidity_pct is not None and snap.humidity_pct >= snap.burp_alert_rh_pct
            )
        else:
            burp_needed = sub.subentry_id in burp_ids
        rows.append((sub, snap, burp_needed))
    return rows
