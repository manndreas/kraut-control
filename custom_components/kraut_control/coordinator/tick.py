"""Phase helpers for one serialized coordinator tick.

``async_execute_tick`` reads like the pipeline it is: read inputs, evaluate the pure engine,
arbitrate the shared Lung Room, sync stored state, then commit (persist + dispatch) and publish.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from homeassistant.util import dt as dt_util

from ..const import DEFAULT_TICK_INTERVAL_SECONDS
from ..engine import (
    IrrigationHintZone,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    OperatingMode,
    PhotoperiodWindow,
    TickResult,
    TickSnapshot,
    apply_irrigation_action_hints,
    evaluate_tick,
    reconcile_lung_room_assist,
)
from ..frontend import async_notify_frontend_update
from ..repairs import sync_coordinator_repairs
from ..runs.snapshot_service import has_due_scheduled_snapshot
from ..telemetry import (
    read_curing_containers,
    read_growbox_zone,
    read_lung_room_zone,
    read_outdoor_zone,
    read_standalone_power_watts_optional,
)
from .activity import emit_safety_and_hold_activities
from .dispatch import async_dispatch_tick_commands
from .faults import collect_device_faults
from .irrigation import (
    IrrigationZoneRuntime,
    evaluate_all_irrigation_zones,
    rollover_daily_budget_if_needed,
)
from .read_models import evaluate_coordinator_harvest_readiness

if TYPE_CHECKING:
    from ..engine import (
        ControllerConfig,
        EffectivePhaseTargets,
        FusedChannelResult,
        IrrigationZonePersistentState,
        PersistentCounters,
        ZoneEnvironment,
    )
    from ..engine.models import PsychrometricMetrics
    from . import GrowboxCoordinatorData, KrautControlCoordinator


@dataclass(frozen=True, slots=True)
class TickInputs:
    """Everything read from Home Assistant for one tick, plus the derived engine snapshot."""

    now_utc: datetime
    local_dt: datetime
    dt_seconds: float
    cfg: ControllerConfig
    targets: EffectivePhaseTargets
    photo_win: PhotoperiodWindow
    growbox_env: ZoneEnvironment
    lung_env: ZoneEnvironment | None
    temp_res: FusedChannelResult
    rh_res: FusedChannelResult
    snapshot: TickSnapshot


@dataclass(frozen=True, slots=True)
class ScheduledSnapshotRequest:
    """Captured tick context for deferred post-tick scheduled snapshot execution."""

    now_utc: datetime
    local_dt: datetime
    photo_win: PhotoperiodWindow
    targets: EffectivePhaseTargets
    cfg: ControllerConfig
    growbox_env: ZoneEnvironment
    result: TickResult


@dataclass(slots=True)
class StateSyncOutcome:
    """Result of reconciling stored state with this tick's evaluation."""

    result: TickResult
    irrigation_runtimes: dict[str, IrrigationZoneRuntime]
    next_irr_wakeup: datetime | None
    prev_zone_states: dict[str, IrrigationZonePersistentState]
    needs_immediate_save: bool
    lights_on_shift_changed: bool = False


async def async_execute_tick(coord: KrautControlCoordinator) -> GrowboxCoordinatorData:
    """Run one serialized coordinator tick (caller holds ``coord.tick_lock``)."""
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    needs_immediate_save = rollover_daily_budget_if_needed(coord, local_dt.date().isoformat())

    inp = read_tick_inputs(coord, now_utc=now_utc, local_dt=local_dt)
    result = evaluate_tick(inp.snapshot, growbox_id=coord.entry.entry_id)
    result, room_arb = await arbitrate_lung_room(coord, inp, result)
    sync = sync_stored_state(coord, inp, result, needs_immediate_save=needs_immediate_save)
    await commit_tick(coord, inp, sync)
    return publish_tick(coord, inp, sync, room_arb)


def read_tick_inputs(
    coord: KrautControlCoordinator, *, now_utc: datetime, local_dt: datetime
) -> TickInputs:
    """Phase 1: read HA states and adapters into the immutable engine ``TickSnapshot``."""
    prev_tick_utc = coord.stored_state.counters.last_tick_utc
    # Cap at 600s and clamp >= 0 so host sleep or clock jumps never spike kWh/runtime.
    dt_seconds = (
        min(600.0, max(0.0, (now_utc - prev_tick_utc).total_seconds()))
        if prev_tick_utc is not None
        else 0.0
    )
    cfg = coord.build_controller_config()
    targets = coord.build_effective_targets()

    photo_win = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=cfg,
        targets=targets,
        counters=coord.stored_state.counters,
    ).window

    growbox_env, temp_res, rh_res = read_growbox_zone(
        coord.hass,
        data=coord.entry.data,
        options=coord.entry.options,
        is_lights_on=photo_win.is_lights_on,
        minutes_into_period=photo_win.minutes_into_period,
        now_utc=now_utc,
    )
    lung_env = read_lung_room_zone(coord.hass, coord.lung_room_subentry, now_utc=now_utc)
    outdoor_env = read_outdoor_zone(coord.hass, coord.entry.options, now_utc=now_utc)
    jars = read_curing_containers(coord.hass, coord.curing_container_subentries, now_utc=now_utc)
    actuator_snaps = tuple(
        adapter.read_snapshot(now_utc=now_utc) for adapter in coord.adapters.values()
    )

    snapshot = TickSnapshot(
        now_utc=now_utc,
        local_time=local_dt.time(),
        operating_mode=coord.stored_state.operating_mode,
        targets=targets,
        growbox=growbox_env,
        lung_room=lung_env,
        outdoor=outdoor_env,
        actuators=actuator_snaps,
        counters=coord.stored_state.counters,
        config=cfg,
        curing_containers=jars,
        maintenance_pause_until=coord.stored_state.maintenance_pause_until,
        inspection_light_until=coord.stored_state.inspection_light_until,
        local_dt=local_dt,
    )
    return TickInputs(
        now_utc=now_utc,
        local_dt=local_dt,
        dt_seconds=dt_seconds,
        cfg=cfg,
        targets=targets,
        photo_win=photo_win,
        growbox_env=growbox_env,
        lung_env=lung_env,
        temp_res=temp_res,
        rh_res=rh_res,
        snapshot=snapshot,
    )


async def arbitrate_lung_room(
    coord: KrautControlCoordinator, inp: TickInputs, result: TickResult
) -> tuple[TickResult, LungRoomArbitrationResult | None]:
    """Phase 2: arbitrate the shared Lung Room BEFORE finalizing counters and headline status."""
    now_utc = inp.now_utc
    snapshot = inp.snapshot
    # Arbitrate shared Lung Room BEFORE finalizing unmet_demand counters & headline status
    # so active Lung-Room assistance is reflected in the same tick with zero 1-tick lag.
    room_arb: LungRoomArbitrationResult | None = None
    if coord.room_key is not None:
        room_arb = await coord.domain_arbiter.async_update_demand(
            coord.room_key,
            coord.entry.entry_id,
            result.lung_room_demand,
            now_utc=now_utc,
        )
        room_targets = coord.domain_arbiter.room_targets(coord.room_key)
        if room_arb is not None and room_targets is not None:
            paused_room_ids = frozenset(
                coord.domain_arbiter.active_room_exclusions(coord.room_key, now_utc=now_utc)
            ) | frozenset(coord.domain_arbiter.active_room_holds(coord.room_key, now_utc=now_utc))
            unavail_room_ids = coord.domain_arbiter.unavailable_room_actuator_ids(coord.room_key)
            result = reconcile_lung_room_assist(
                result,
                snapshot=snapshot,
                assist=LungRoomAssistContext(
                    targets=room_targets,
                    arbitration=room_arb,
                    paused_actuator_ids=paused_room_ids,
                    unavailable_actuator_ids=unavail_room_ids,
                ),
            )
    return result, room_arb


def _sync_harvest_slot_latch(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
    cfg: ControllerConfig,
    targets: EffectivePhaseTargets,
    counters: PersistentCounters,
    lung_env: ZoneEnvironment | None,
    lung_metrics: PsychrometricMetrics | None,
) -> bool:
    """Latch the one-shot advisory ``harvest_slot_open`` state; return True when changed."""
    changed = False
    if coord.stored_state.harvest_ready_marked:
        # Pass the current tick's inputs so the latch never evaluates stale previous-tick data.
        harvest_eval = evaluate_coordinator_harvest_readiness(
            coord,
            now_utc=now_utc,
            local_dt=local_dt,
            cfg=cfg,
            targets=targets,
            counters=counters,
            lung_env=lung_env,
            lung_metrics=lung_metrics,
        )
        if (
            harvest_eval.slot_trigger_eligible
            and coord.stored_state.harvest_slot_fired_at is None
            and harvest_eval.slot_window.window_end_utc is not None
        ):
            coord.stored_state.harvest_slot_fired_at = now_utc
            coord.stored_state.harvest_slot_active_window_end = (
                harvest_eval.slot_window.window_end_utc
            )
            coord.emit_lifecycle_activity(
                kind="harvest_slot_open",
                reason_key="harvest_slot_open",
            )
            changed = True
    if (
        coord.stored_state.harvest_slot_active_window_end is not None
        and now_utc >= coord.stored_state.harvest_slot_active_window_end
    ):
        coord.stored_state.harvest_slot_active_window_end = None
        changed = True
    return changed


def sync_stored_state(
    coord: KrautControlCoordinator,
    inp: TickInputs,
    result: TickResult,
    *,
    needs_immediate_save: bool,
) -> StateSyncOutcome:
    """Phase 3: irrigation zones, counters, holds, exclusions and timer expiries."""
    now_utc = inp.now_utc
    dt_seconds = inp.dt_seconds
    targets = inp.targets
    photo_win = inp.photo_win
    growbox_env = inp.growbox_env
    lung_env = inp.lung_env
    # Snapshot zone states before in-place evaluation for save diffing and pulse-end shutoffs.
    prev_zone_states = dict(coord.stored_state.irrigation_zones)
    irrigation_runtimes, next_irr_wakeup = evaluate_all_irrigation_zones(
        coord,
        now_utc=now_utc,
        dt_seconds=dt_seconds,
        targets=targets,
        photoperiod=photo_win,
        tent_leak_detected=growbox_env.leak_detected,
    )
    if any(
        coord.stored_state.irrigation_zones.get(z_id) != prev_zone_states.get(z_id)
        for z_id in irrigation_runtimes
    ):
        needs_immediate_save = True

    irrigation_hint_zones: list[IrrigationHintZone] = []
    for z_id, rt in sorted(irrigation_runtimes.items()):
        vwc = rt.telemetry.soil_moisture_vwc_pct
        vwc_band = rt.result.target_vwc_band
        is_locked = rt.result.state.locked_status is not None
        dry_below_band = vwc is not None and vwc < vwc_band.low
        no_auto = (
            coord.stored_state.operating_mode is OperatingMode.ADVISOR or not rt.config.actuator_id
        )
        deficit = (
            round(max(0.0, vwc_band.low - vwc), 1)
            if (vwc is not None and vwc < vwc_band.low)
            else 0.0
        )
        irrigation_hint_zones.append(
            IrrigationHintZone(
                zone_id=z_id,
                name=rt.config.name,
                locked=is_locked,
                needs_manual_watering=dry_below_band and (is_locked or no_auto),
                vwc_deficit_pct=deficit,
            )
        )
    if irrigation_hint_zones or any(h.code == "water_manually" for h in result.action_hints):
        result = apply_irrigation_action_hints(inp.snapshot, result, irrigation_hint_zones)

    daily_irr_pairs = tuple(
        (z_id, rt.result.state.daily_runtime_seconds)
        for z_id, rt in sorted(irrigation_runtimes.items())
    )
    rc = result.counters
    rc_energy = rc.energy
    standalone_watts = read_standalone_power_watts_optional(
        coord.hass, coord.entry.options, coord.adapters
    )
    dt_hours = dt_seconds / 3600.0
    extra_kwh = (standalone_watts * dt_hours) / 1000.0 if standalone_watts else 0.0
    next_role_energy = rc_energy.role_energy_kwh
    next_phase_kwh = rc_energy.phase_energy_kwh
    next_phase_hours = rc_energy.phase_energy_hours
    if extra_kwh > 0.0:
        role_map = dict(rc_energy.role_energy_kwh)
        role_map["other"] = round(role_map.get("other", 0.0) + extra_kwh, 5)
        next_role_energy = tuple(sorted((k, v) for k, v in role_map.items() if v > 0.0))
        next_phase_kwh = round(rc_energy.phase_energy_kwh + extra_kwh, 5)
    # Advance phase_energy_hours on any valid standalone reading (including 0 W during dark)
    # when no actuator power sensor already credited this tick; skip unavailable readings.
    if (
        standalone_watts is not None
        and next_phase_hours == inp.snapshot.counters.energy.phase_energy_hours
        and dt_hours > 0.0
    ):
        next_phase_hours = round(next_phase_hours + dt_hours, 4)
    updated_counters = replace(
        rc,
        daily_irrigation_seconds=daily_irr_pairs,
        energy=replace(
            rc_energy,
            energy_kwh_current_run=round(rc_energy.energy_kwh_current_run + extra_kwh, 5),
            lifetime_energy_kwh=round(rc_energy.lifetime_energy_kwh + extra_kwh, 5),
            phase_energy_kwh=next_phase_kwh,
            phase_energy_hours=next_phase_hours,
            role_energy_kwh=next_role_energy,
        ),
    )
    prev_shift = coord.stored_state.counters.lights_on_shift
    coord.stored_state.counters = updated_counters
    lights_on_shift_changed = (
        updated_counters.lights_on_shift != prev_shift
        or result.completed_lights_on_time is not None
    )
    if updated_counters.lights_on_shift != prev_shift:
        needs_immediate_save = True
    if result.completed_lights_on_time is not None:
        coord._sync_active_entry_lights_on_time(result.completed_lights_on_time)
        coord.emit_lifecycle_activity(
            kind="lights_on_shift_completed",
            reason_key="lights_on_shift_completed",
            to_state=result.completed_lights_on_time.strftime("%H:%M"),
        )
        needs_immediate_save = True
    prev_holds = dict(coord.stored_state.manual_holds)
    new_holds = coord.override_tracker.active_holds(now_utc=now_utc)
    coord.stored_state.manual_holds = new_holds
    # Forget expired holds from the debouncer so the next autopilot command logs and is
    # tagged as resuming from manual hold.
    coord.activity.note_hold_releases(new_holds)
    if new_holds != prev_holds:
        needs_immediate_save = True
    prev_exclusions = dict(coord.stored_state.excluded_actuators)
    active_tent_excl = coord.override_tracker.active_exclusions(now_utc=now_utc)
    active_room_excl = coord.domain_arbiter.active_room_exclusions(coord.room_key, now_utc=now_utc)
    merged_exclusions: dict[str, datetime | None] = {**active_tent_excl, **active_room_excl}
    for expired_excl_id in set(prev_exclusions) - set(merged_exclusions):
        coord.activity.debouncer.forget(expired_excl_id)
    coord.stored_state.excluded_actuators = merged_exclusions
    if merged_exclusions != prev_exclusions:
        needs_immediate_save = True
    if updated_counters != result.counters:
        result = replace(result, counters=updated_counters)

    if (
        coord.stored_state.maintenance_pause_until is not None
        and coord.stored_state.maintenance_pause_until <= now_utc
    ):
        coord.stored_state.maintenance_pause_until = None
        needs_immediate_save = True
    # Auto-cancel inspection light on dark-period guard or P0 lockout so it cannot turn
    # lighting back on automatically if the lockout clears before the timer expires.
    if coord.stored_state.inspection_light_until is not None and (
        coord.stored_state.inspection_light_until <= now_utc
        or (targets.dark_period_light_leak_guard and not photo_win.is_lights_on)
        or growbox_env.leak_detected
        or result.counters.thermal_shutoff_latched
    ):
        coord.stored_state.inspection_light_until = None
        needs_immediate_save = True

    # One-shot advisory harvest_slot_open latch: fires at most once per harvest-ready mark.
    latch_cfg = (
        replace(inp.cfg, lights_on_time=result.completed_lights_on_time)
        if result.completed_lights_on_time is not None
        else inp.cfg
    )
    if _sync_harvest_slot_latch(
        coord,
        now_utc=now_utc,
        local_dt=inp.local_dt,
        cfg=latch_cfg,
        targets=targets,
        counters=result.counters,
        lung_env=lung_env,
        lung_metrics=result.lung_room_metrics,
    ):
        needs_immediate_save = True

    return StateSyncOutcome(
        result=result,
        irrigation_runtimes=irrigation_runtimes,
        next_irr_wakeup=next_irr_wakeup,
        prev_zone_states=prev_zone_states,
        needs_immediate_save=needs_immediate_save,
        lights_on_shift_changed=lights_on_shift_changed,
    )


async def commit_tick(
    coord: KrautControlCoordinator, inp: TickInputs, sync: StateSyncOutcome
) -> None:
    """Phase 4a: persist before dispatch, dispatch commands, log activity, queue due snapshots."""
    if coord.is_unloading:
        return
    now_utc = inp.now_utc
    local_dt = inp.local_dt
    cfg = inp.cfg
    targets = inp.targets
    photo_win = inp.photo_win
    growbox_env = inp.growbox_env
    snapshot = inp.snapshot
    result = sync.result
    irrigation_runtimes = sync.irrigation_runtimes
    prev_zone_states = sync.prev_zone_states
    needs_immediate_save = sync.needs_immediate_save

    # Persist state before dispatching commands so pulse start times/lockouts survive crashes.
    if needs_immediate_save:
        await coord.store.async_save(coord.stored_state)
    else:
        coord.store.async_delay_save(coord.stored_state)

    if coord.is_unloading:
        return

    await async_dispatch_tick_commands(
        coord,
        now_utc=now_utc,
        snapshot=snapshot,
        result=result,
        irrigation_runtimes=irrigation_runtimes,
        prev_zone_states=prev_zone_states,
    )

    if coord.is_unloading:
        return

    emit_safety_and_hold_activities(coord, result, irrigation_runtimes, now_utc=now_utc)

    # Re-sync manual holds immediately if a P0/P1 emergency command cleared a hold
    post_holds = coord.override_tracker.active_holds(now_utc=now_utc)
    if post_holds != coord.stored_state.manual_holds:
        coord.stored_state.manual_holds = post_holds
        coord.activity.retain_holds(post_holds)
        await coord.store.async_save(coord.stored_state)

    # Defer camera HTTP I/O until after tick_lock is released so slow/hung cameras never delay
    # persistence, command dispatch, irrigation pulse cutoffs, or leak interrupts.
    if has_due_scheduled_snapshot(
        coord,
        now_utc=now_utc,
        local_dt=local_dt,
        photo_win=photo_win,
        targets=targets,
        cfg=cfg,
        result=result,
    ):
        coord.queue_scheduled_snapshot(
            ScheduledSnapshotRequest(
                now_utc=now_utc,
                local_dt=local_dt,
                photo_win=photo_win,
                targets=targets,
                cfg=cfg,
                growbox_env=growbox_env,
                result=result,
            )
        )


def publish_tick(
    coord: KrautControlCoordinator,
    inp: TickInputs,
    sync: StateSyncOutcome,
    room_arb: LungRoomArbitrationResult | None,
) -> GrowboxCoordinatorData:
    """Phase 4b: schedule the sub-tick wakeup, collect device faults, build coordinator data."""
    now_utc = inp.now_utc
    temp_res = inp.temp_res
    rh_res = inp.rh_res
    snapshot = inp.snapshot
    result = sync.result
    irrigation_runtimes = sync.irrigation_runtimes
    next_irr_wakeup = sync.next_irr_wakeup
    default_next = now_utc + timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS)
    contact_wakeup = result.next_wakeup_utc if result.next_wakeup_utc < default_next else None
    irr_wakeup = (
        next_irr_wakeup if next_irr_wakeup is not None and next_irr_wakeup < default_next else None
    )
    combined_wakeup = (
        min(irr_wakeup, contact_wakeup)
        if (irr_wakeup is not None and contact_wakeup is not None)
        else (irr_wakeup or contact_wakeup)
    )
    coord._schedule_pulse_wakeup(None if coord.is_unloading else combined_wakeup)

    in_grace = coord.startup_grace.in_grace_period()
    room_power_faults = (
        ()
        if in_grace
        else coord.domain_arbiter.power_fault_room_entities(
            coord.room_key,
            now_utc=now_utc,
        )
    )
    fault_reasons, fault_entities = collect_device_faults(
        coord.hass,
        entry=coord.entry,
        adapters=coord.adapters,
        domain_arbiter=coord.domain_arbiter,
        room_key=coord.room_key,
        lung_sub=coord.lung_room_subentry,
        temp_res=temp_res,
        rh_res=rh_res,
        result=result,
        in_startup_grace=in_grace,
        room_power_fault_entities=room_power_faults,
        now_utc=now_utc,
    )
    from . import GrowboxCoordinatorData

    coord_data = GrowboxCoordinatorData(
        snapshot=snapshot,
        result=result,
        room_arbitration=room_arb,
        irrigation_zones=irrigation_runtimes,
        sensor_degraded=temp_res.degraded or rh_res.degraded,
        in_startup_grace=in_grace,
        room_manual_holds=coord.domain_arbiter.active_room_holds(
            coord.room_key,
            now_utc=now_utc,
        ),
        room_exclusions=coord.domain_arbiter.active_room_exclusions(
            coord.room_key,
            now_utc=now_utc,
        ),
        device_fault_reasons=fault_reasons,
        device_fault_entities=fault_entities,
        room_power_fault_entities=room_power_faults,
    )
    if not coord.is_unloading:
        sync_coordinator_repairs(coord, coord_data)
        if sync.lights_on_shift_changed:
            async_notify_frontend_update(
                coord.hass,
                entry_id=coord.entry.entry_id,
                topic="config",
            )
    return coord_data
