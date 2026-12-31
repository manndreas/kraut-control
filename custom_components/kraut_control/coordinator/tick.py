"""Pipeline helpers for one serialized coordinator tick.

``async_execute_tick`` runs a linear pipeline: read Home Assistant inputs, evaluate the pure
engine, arbitrate the shared Lung Room, sync stored state, then commit (persist + dispatch)
and publish derived coordinator data.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, time, timedelta
from types import MappingProxyType
from typing import TYPE_CHECKING, Final

from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from ..coercion import clamp_finite_float, ensure_utc, is_finite_number
from ..const import (
    CONF_FIRE_DETECTORS,
    CONF_PROPAGATION_DOME_USED,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_SENSOR_CALIBRATIONS,
    DEFAULT_SATURATED_RH_MIN_EXHAUST_PCT,
    DEFAULT_TICK_INTERVAL_SECONDS,
)
from ..engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    FireShutdownLatch,
    IrrigationHintZone,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    OperatingMode,
    OutdoorWeatherForecast,
    PhotoperiodWindow,
    PlausibilityInputs,
    SensorPlacement,
    SensorPlausibilityFault,
    SensorPlausibilityState,
    TickResult,
    TickSnapshot,
    ZoneKind,
    apply_irrigation_action_hints,
    collect_probe_disagreement_faults,
    evaluate_sensor_plausibility,
    evaluate_tick,
    normalize_run_type,
    reconcile_lung_room_assist,
)
from ..frontend import async_notify_frontend_update
from ..lung_room import merge_fire_shutdown_latches
from ..lung_room_siblings import iter_lung_room_siblings
from ..repairs import sync_coordinator_repairs
from ..runs.snapshot_service import has_due_scheduled_snapshot
from ..telemetry import (
    fuse_growbox_raw_inputs,
    fuse_lung_room_raw_inputs,
    read_curing_containers,
    read_fire_detectors,
    read_growbox_raw_inputs,
    read_lung_room_raw_inputs,
    read_outdoor_zone,
    read_standalone_power_watts_optional,
)
from .activity import emit_safety_and_hold_activities
from .dispatch import async_dispatch_tick_commands
from .faults import collect_device_fault_details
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
        LightsOnShiftState,
        PersistentCounters,
        ZoneEnvironment,
    )
    from ..engine.models import PsychrometricMetrics
    from . import GrowboxCoordinatorData, KrautControlCoordinator

__all__ = (
    "ScheduledSnapshotRequest",
    "StateSyncOutcome",
    "TickInputs",
    "arbitrate_lung_room",
    "async_execute_tick",
    "commit_tick",
    "publish_tick",
    "read_tick_inputs",
    "sync_stored_state",
)

_LOGGER = logging.getLogger(__name__)

_MAX_TICK_DT_SECONDS: Final = 600.0
_SECONDS_PER_HOUR: Final = 3600.0
_WATTS_PER_KILOWATT: Final = 1000.0
_MAX_VWC_DEFICIT_PCT: Final = 100.0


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
    rh_sensor_implausible: bool = False
    temp_sensor_fault_confirmed: bool = False
    sensor_plausibility_faults: tuple[SensorPlausibilityFault, ...] = ()
    lung_temp_res: FusedChannelResult | None = None
    lung_rh_res: FusedChannelResult | None = None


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


@dataclass(frozen=True, slots=True)
class StateSyncOutcome:
    """Result of reconciling stored state with this tick's evaluation."""

    result: TickResult
    irrigation_runtimes: dict[str, IrrigationZoneRuntime]
    next_irr_wakeup: datetime | None
    prev_zone_states: dict[str, IrrigationZonePersistentState]
    needs_immediate_save: bool
    lights_on_shift_changed: bool = False


def _opt_utc(value: datetime | None) -> datetime | None:
    """Normalize an optional ``datetime`` to UTC."""
    return ensure_utc(value) if value is not None else None


def _non_negative_finite(value: float) -> float:
    """Return ``float(value)`` when finite and strictly positive, else ``0.0``."""
    return float(value) if is_finite_number(value) and float(value) > 0.0 else 0.0


def _accumulate_non_negative(prev: float, delta: float, ndigits: int) -> float:
    """Add positive finite ``delta`` to sanitized ``prev``, preserving ``prev`` on overflow."""
    base = _non_negative_finite(prev)
    if delta <= 0.0:
        return round(base, ndigits) + 0.0
    total = base + delta
    if not math.isfinite(total):
        return round(base, ndigits) + 0.0
    return round(total, ndigits) + 0.0


def _compute_tick_dt_seconds(now_utc: datetime, prev_tick_utc: datetime | None) -> float:
    """Compute elapsed seconds since ``prev_tick_utc`` clamped to ``[0, _MAX_TICK_DT_SECONDS]``."""
    if prev_tick_utc is None:
        return 0.0
    # Cap at 600s and clamp >= 0 so host sleep or clock jumps never spike kWh/runtime.
    raw_dt = (now_utc - ensure_utc(prev_tick_utc)).total_seconds()
    return clamp_finite_float(raw_dt, minimum=0.0, maximum=_MAX_TICK_DT_SECONDS) + 0.0


async def async_execute_tick(coord: KrautControlCoordinator) -> GrowboxCoordinatorData:
    """Run one serialized coordinator tick (caller holds ``coord.tick_lock``)."""
    now_utc = ensure_utc(dt_util.utcnow())
    local_dt = dt_util.as_local(now_utc)
    needs_immediate_save = (
        False
        if coord.is_unloading
        else rollover_daily_budget_if_needed(coord, local_dt.date().isoformat())
    )

    outdoor_forecast: OutdoorWeatherForecast | None = None
    refresh_forecast = getattr(coord, "async_refresh_outdoor_forecast", None)
    if (
        callable(refresh_forecast)
        and not coord.is_unloading
        and coord.stored_state.operating_mode is not OperatingMode.STANDBY
    ):
        outdoor_forecast = await refresh_forecast(
            now_utc=now_utc,
            local_dt=local_dt,
        )

    inp = read_tick_inputs(
        coord,
        now_utc=now_utc,
        local_dt=local_dt,
        outdoor_forecast=outdoor_forecast,
    )
    result = evaluate_tick(
        inp.snapshot,
        growbox_id=coord.entry.entry_id,
        rh_sensor_implausible=inp.rh_sensor_implausible,
        temp_sensor_fault_confirmed=inp.temp_sensor_fault_confirmed,
    )
    result, room_arb = await arbitrate_lung_room(coord, inp, result)
    # Abort stored-state mutation and dispatch if unload began while awaiting room arbitration,
    # preventing phantom irrigation pulses, entry mutations, or bus events during shutdown.
    if coord.is_unloading:
        return publish_tick(
            coord,
            inp,
            StateSyncOutcome(
                result=result,
                irrigation_runtimes={},
                next_irr_wakeup=None,
                prev_zone_states={},
                needs_immediate_save=False,
            ),
            room_arb,
        )
    sync = sync_stored_state(coord, inp, result, needs_immediate_save=needs_immediate_save)
    await commit_tick(coord, inp, sync)
    return publish_tick(coord, inp, sync, room_arb)


def _climate_activity_signals(
    actuators: Sequence[ActuatorStateSnapshot],
    *,
    is_lung_room: bool = False,
) -> tuple[bool, bool]:
    """Derive ``(dehumidification_active, climate_activity_active)`` from live actuator states."""
    vent_role = ActuatorRole.ROOM_VENTILATION if is_lung_room else ActuatorRole.EXHAUST_FAN
    dehum_active = False
    climate_active = False
    for act in actuators:
        if not act.is_on:
            continue
        if act.role in (ActuatorRole.DEHUMIDIFIER, ActuatorRole.COOLER):
            dehum_active = True
            climate_active = True
        elif act.role in (ActuatorRole.HEATER, ActuatorRole.HUMIDIFIER):
            climate_active = True
        elif act.role is vent_role:
            if act.level_pct is None or (
                is_finite_number(act.level_pct)
                and float(act.level_pct) >= DEFAULT_SATURATED_RH_MIN_EXHAUST_PCT
            ):
                dehum_active = True
                climate_active = True
    return dehum_active, climate_active


def _read_sibling_live_fire_latch(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
) -> FireShutdownLatch | None:
    """Synthesize a live P0 fire latch when any shared-room sibling detector is currently ON."""
    room_key = getattr(coord, "room_key", None)
    if not isinstance(room_key, str) or not room_key.strip():
        return None
    config_entries = getattr(coord.hass, "config_entries", None)
    if config_entries is None or not callable(getattr(config_entries, "async_entries", None)):
        return None
    merged: FireShutdownLatch | None = None
    for other_entry, other_sub in iter_lung_room_siblings(
        coord.hass,
        exclude_entry_id=coord.entry.entry_id,
        room_keys={room_key},
    ):
        sib_alarm, sib_active_ids, _ = read_fire_detectors(
            coord.hass, other_entry.options.get(CONF_FIRE_DETECTORS)
        )
        if sib_alarm:
            merged = merge_fire_shutdown_latches(
                merged,
                FireShutdownLatch(
                    active=True,
                    triggered_at_utc=now_utc,
                    triggered_by_entities=sib_active_ids,
                    origin_zone="sibling_growbox",
                    source_growbox_id=other_entry.entry_id,
                    room_key=room_key,
                ),
                room_key=room_key,
            )
        room_alarm, room_active_ids, _ = read_fire_detectors(
            coord.hass, other_sub.data.get(CONF_ROOM_FIRE_DETECTORS)
        )
        if room_alarm:
            merged = merge_fire_shutdown_latches(
                merged,
                FireShutdownLatch(
                    active=True,
                    triggered_at_utc=now_utc,
                    triggered_by_entities=room_active_ids,
                    origin_zone="lung_room",
                    source_growbox_id=other_entry.entry_id,
                    room_key=room_key,
                ),
                room_key=room_key,
            )
    return merged


def _effective_input_fire_latch(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
) -> FireShutdownLatch | None:
    """Merge local stored latch, shared Lung-Room latch, and live sibling detector alarms."""
    local_latch = coord.stored_state.fire_shutdown
    room_latch = coord.domain_arbiter.room_fire_latch(coord.room_key)
    sibling_live_latch = _read_sibling_live_fire_latch(coord, now_utc=now_utc)
    merged = merge_fire_shutdown_latches(
        merge_fire_shutdown_latches(local_latch, room_latch, room_key=coord.room_key),
        sibling_live_latch,
        room_key=coord.room_key,
    )
    if merged is None:
        return None
    if local_latch is None or not local_latch.active:
        if room_latch is not None:
            origin_zone = (
                "sibling_growbox"
                if (
                    room_latch.origin_zone == "growbox"
                    and room_latch.source_growbox_id != coord.entry.entry_id
                )
                else room_latch.origin_zone
            )
            return replace(merged, origin_zone=origin_zone)
        if sibling_live_latch is not None:
            return replace(merged, origin_zone=sibling_live_latch.origin_zone)
    return merged


@dataclass(frozen=True, slots=True)
class _GrowboxZoneInputs:
    """Fused growbox telemetry and plausibility outputs for one tick."""

    env: ZoneEnvironment
    temp_res: FusedChannelResult
    rh_res: FusedChannelResult
    rh_sensor_implausible: bool
    temp_sensor_fault_confirmed: bool
    plausibility_faults: tuple[SensorPlausibilityFault, ...]


@dataclass(frozen=True, slots=True)
class _LungRoomZoneInputs:
    """Fused optional Lung-Room telemetry and plausibility outputs for one tick."""

    env: ZoneEnvironment | None
    temp_res: FusedChannelResult | None
    rh_res: FusedChannelResult | None
    plausibility_faults: tuple[SensorPlausibilityFault, ...]


def _read_growbox_zone_inputs(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    targets: EffectivePhaseTargets,
    photo_win: PhotoperiodWindow,
    actuator_snaps: tuple[ActuatorStateSnapshot, ...],
    in_startup_grace: bool,
) -> _GrowboxZoneInputs:
    """Read, plausibility-check, and fuse growbox zone sensors for one tick."""
    gb_dehum_active, gb_climate_active = _climate_activity_signals(actuator_snaps)
    raw_dome = coord.entry.options.get(CONF_PROPAGATION_DOME_USED)
    propagation_dome_used = raw_dome if isinstance(raw_dome, bool) else False
    gb_raw = read_growbox_raw_inputs(
        coord.hass,
        data=coord.entry.data,
        options=coord.entry.options,
        now_utc=now_utc,
    )
    prev_gb_plausibility = getattr(coord, "plausibility_state", SensorPlausibilityState())
    gb_plausibility = evaluate_sensor_plausibility(
        prev_gb_plausibility,
        PlausibilityInputs(
            temperature_samples=gb_raw.temp_samples,
            humidity_samples=gb_raw.rh_samples,
            now_utc=now_utc,
            zone=ZoneKind.GROWBOX,
            phase=targets.phase,
            propagation_dome_used=propagation_dome_used,
            operating_mode=coord.stored_state.operating_mode,
            is_lights_on=photo_win.is_lights_on,
            contact_open=gb_raw.door_open,
            suppress_jumps=in_startup_grace,
            dehumidification_active=gb_dehum_active,
            climate_activity_active=gb_climate_active,
        ),
    )
    if not coord.is_unloading and hasattr(coord, "plausibility_state"):
        coord.plausibility_state = gb_plausibility.state

    growbox_env, temp_res, rh_res = fuse_growbox_raw_inputs(
        gb_raw,
        is_lights_on=photo_win.is_lights_on,
        minutes_into_period=photo_win.minutes_into_period,
        temperature_samples=gb_plausibility.temperature_samples,
        humidity_samples=gb_plausibility.humidity_samples,
    )
    faults = (
        *gb_plausibility.faults,
        *collect_probe_disagreement_faults(temp_res, rh_res, zone=ZoneKind.GROWBOX),
    )
    # Stale (> 60 min) or plausibility-excluded (flatline/jump) control temp loss is already a
    # confirmed sensor fault only when EVERY control probe is stale or implausible (not when a
    # surviving probe merely dropped transiently to unavailable or a 1-tick spike).
    control_temp = tuple(
        sample
        for sample in gb_plausibility.temperature_samples
        if sample.placement is not SensorPlacement.MONITOR_ONLY
    )
    temp_sensor_fault_confirmed = (
        temp_res.value is None
        and bool(control_temp)
        and all(sample.is_stale or sample.is_implausible for sample in control_temp)
    )
    return _GrowboxZoneInputs(
        env=growbox_env,
        temp_res=temp_res,
        rh_res=rh_res,
        rh_sensor_implausible=gb_plausibility.all_control_rh_implausible,
        temp_sensor_fault_confirmed=temp_sensor_fault_confirmed,
        plausibility_faults=faults,
    )


def _read_lung_room_zone_inputs(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    calibrations: Mapping[str, object] | None,
    in_startup_grace: bool,
) -> _LungRoomZoneInputs:
    """Read, plausibility-check, and fuse optional Lung-Room sensors for one tick."""
    lung_sub = coord.lung_room_subentry
    if lung_sub is None:
        return _LungRoomZoneInputs(env=None, temp_res=None, rh_res=None, plausibility_faults=())

    raw_room_adapters = getattr(coord, "room_adapters", None)
    room_snaps = (
        tuple(adapter.read_snapshot(now_utc=now_utc) for adapter in raw_room_adapters.values())
        if isinstance(raw_room_adapters, Mapping)
        else ()
    )
    room_dehum_active, room_climate_active = _climate_activity_signals(
        room_snaps,
        is_lung_room=True,
    )
    lung_raw = read_lung_room_raw_inputs(
        coord.hass,
        lung_sub,
        now_utc=now_utc,
        sensor_calibrations=calibrations,
    )
    prev_lung_plausibility = getattr(coord, "lung_plausibility_state", SensorPlausibilityState())
    lung_plausibility = evaluate_sensor_plausibility(
        prev_lung_plausibility,
        PlausibilityInputs(
            temperature_samples=lung_raw.temp_samples,
            humidity_samples=lung_raw.rh_samples,
            now_utc=now_utc,
            zone=ZoneKind.LUNG_ROOM,
            operating_mode=coord.stored_state.operating_mode,
            contact_open=lung_raw.win_open,
            suppress_jumps=in_startup_grace,
            dehumidification_active=room_dehum_active,
            climate_activity_active=room_climate_active,
        ),
    )
    if not coord.is_unloading and hasattr(coord, "lung_plausibility_state"):
        coord.lung_plausibility_state = lung_plausibility.state
    lung_env, lung_temp_res, lung_rh_res = fuse_lung_room_raw_inputs(
        lung_raw,
        temperature_samples=lung_plausibility.temperature_samples,
        humidity_samples=lung_plausibility.humidity_samples,
    )
    faults = (
        *lung_plausibility.faults,
        *collect_probe_disagreement_faults(lung_temp_res, lung_rh_res, zone=ZoneKind.LUNG_ROOM),
    )
    return _LungRoomZoneInputs(
        env=lung_env,
        temp_res=lung_temp_res,
        rh_res=lung_rh_res,
        plausibility_faults=faults,
    )


def _lung_room_has_available_cooler(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
) -> bool:
    """Return True when the coupled Lung Room has an active, non-blocked cooler actuator."""
    room_targets = (
        coord.domain_arbiter.room_targets(coord.room_key) if coord.room_key is not None else None
    )
    blocked_room_ids: frozenset[str] = (
        frozenset(coord.domain_arbiter.active_room_exclusions(coord.room_key, now_utc=now_utc))
        | coord.domain_arbiter.unavailable_room_actuator_ids(coord.room_key)
        if coord.room_key is not None
        else frozenset()
    )
    if room_targets is not None:
        return room_targets.cooler_id is not None and room_targets.cooler_id not in blocked_room_ids
    raw_room_adapters = getattr(coord, "room_adapters", None)
    return isinstance(raw_room_adapters, Mapping) and any(
        getattr(adapter, "role", None) is ActuatorRole.COOLER and aid not in blocked_room_ids
        for aid, adapter in raw_room_adapters.items()
    )


def read_tick_inputs(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
    outdoor_forecast: OutdoorWeatherForecast | None = None,
) -> TickInputs:
    """Read HA states and adapters into the immutable engine ``TickSnapshot``."""
    safe_now_utc = ensure_utc(now_utc)
    dt_seconds = _compute_tick_dt_seconds(safe_now_utc, coord.stored_state.counters.last_tick_utc)
    cfg = coord.build_controller_config()
    targets = coord.build_effective_targets()

    photo_win = coord.resolve_effective_photoperiod(
        safe_now_utc,
        local_dt,
        cfg=cfg,
        targets=targets,
        counters=coord.stored_state.counters,
    ).window

    actuator_snaps = tuple(
        adapter.read_snapshot(now_utc=safe_now_utc) for adapter in coord.adapters.values()
    )
    startup_grace = getattr(coord, "startup_grace", None)
    in_startup_grace = bool(
        startup_grace is not None
        and callable(getattr(startup_grace, "in_grace_period", None))
        and startup_grace.in_grace_period()
    )

    gb_inputs = _read_growbox_zone_inputs(
        coord,
        now_utc=safe_now_utc,
        targets=targets,
        photo_win=photo_win,
        actuator_snaps=actuator_snaps,
        in_startup_grace=in_startup_grace,
    )
    raw_calibrations = coord.entry.options.get(CONF_SENSOR_CALIBRATIONS)
    calibrations: Mapping[str, object] | None = (
        raw_calibrations if isinstance(raw_calibrations, Mapping) else None
    )
    lung_inputs = _read_lung_room_zone_inputs(
        coord,
        now_utc=safe_now_utc,
        calibrations=calibrations,
        in_startup_grace=in_startup_grace,
    )

    outdoor_env = read_outdoor_zone(coord.hass, coord.entry.options, now_utc=safe_now_utc)
    jars = read_curing_containers(
        coord.hass,
        coord.curing_container_subentries,
        now_utc=safe_now_utc,
        sensor_calibrations=calibrations,
    )
    effective_fire_latch = _effective_input_fire_latch(coord, now_utc=safe_now_utc)
    lung_room_has_cooler = _lung_room_has_available_cooler(coord, now_utc=safe_now_utc)

    snapshot = TickSnapshot(
        now_utc=safe_now_utc,
        local_time=local_dt.time(),
        operating_mode=coord.stored_state.operating_mode,
        targets=targets,
        growbox=gb_inputs.env,
        lung_room=lung_inputs.env,
        outdoor=outdoor_env,
        actuators=actuator_snaps,
        counters=coord.stored_state.counters,
        config=cfg,
        curing_containers=jars,
        maintenance_pause_until=_opt_utc(coord.stored_state.maintenance_pause_until),
        inspection_light_until=_opt_utc(coord.stored_state.inspection_light_until),
        local_dt=local_dt,
        fire_shutdown_latch=effective_fire_latch,
        outdoor_forecast=outdoor_forecast,
        lung_room_has_cooler=lung_room_has_cooler,
        run_type=normalize_run_type(coord.stored_state.current_run_metadata.run_type),
        in_startup_grace=in_startup_grace,
    )
    return TickInputs(
        now_utc=safe_now_utc,
        local_dt=local_dt,
        dt_seconds=dt_seconds,
        cfg=cfg,
        targets=targets,
        photo_win=photo_win,
        growbox_env=gb_inputs.env,
        lung_env=lung_inputs.env,
        temp_res=gb_inputs.temp_res,
        rh_res=gb_inputs.rh_res,
        snapshot=snapshot,
        rh_sensor_implausible=gb_inputs.rh_sensor_implausible,
        temp_sensor_fault_confirmed=gb_inputs.temp_sensor_fault_confirmed,
        sensor_plausibility_faults=(
            *gb_inputs.plausibility_faults,
            *lung_inputs.plausibility_faults,
        ),
        lung_temp_res=lung_inputs.temp_res,
        lung_rh_res=lung_inputs.rh_res,
    )


async def arbitrate_lung_room(
    coord: KrautControlCoordinator, inp: TickInputs, result: TickResult
) -> tuple[TickResult, LungRoomArbitrationResult | None]:
    """Arbitrate the shared Lung Room before finalizing counters and headline status."""
    if coord.room_key is None or coord.is_unloading:
        return result, None
    now_utc = ensure_utc(inp.now_utc)
    # Arbitrate shared Lung Room BEFORE finalizing unmet_demand counters & headline status
    # so active Lung-Room assistance is reflected in the same tick with zero 1-tick lag.
    result_latch = result.fire_shutdown_latch
    if result_latch is not None and result_latch.active and result_latch.room_key != coord.room_key:
        result_latch = replace(result_latch, room_key=coord.room_key)
        result = replace(result, fire_shutdown_latch=result_latch)
    room_arb = await coord.domain_arbiter.async_update_demand(
        coord.room_key,
        coord.entry.entry_id,
        result.lung_room_demand,
        now_utc=now_utc,
        fire_shutdown_latch=result_latch,
    )
    if (
        result_latch is not None
        and result_latch.active
        and (room_latch := coord.domain_arbiter.room_fire_latch(coord.room_key)) is not None
    ):
        merged_latch = merge_fire_shutdown_latches(
            result_latch, room_latch, room_key=coord.room_key
        )
        if merged_latch is not None and merged_latch != result.fire_shutdown_latch:
            result = replace(result, fire_shutdown_latch=merged_latch)
    if room_arb is None or coord.is_unloading:
        return result, room_arb
    room_targets = coord.domain_arbiter.room_targets(coord.room_key)
    if room_targets is None:
        return result, room_arb
    excl_room_ids = frozenset(
        coord.domain_arbiter.active_room_exclusions(coord.room_key, now_utc=now_utc)
    )
    paused_room_ids = excl_room_ids | frozenset(
        coord.domain_arbiter.active_room_holds(coord.room_key, now_utc=now_utc)
    )
    unavail_room_ids = coord.domain_arbiter.unavailable_room_actuator_ids(coord.room_key)
    reconciled = reconcile_lung_room_assist(
        result,
        snapshot=inp.snapshot,
        assist=LungRoomAssistContext(
            targets=room_targets,
            arbitration=room_arb,
            paused_actuator_ids=paused_room_ids,
            unavailable_actuator_ids=unavail_room_ids,
            excluded_actuator_ids=excl_room_ids,
        ),
    )
    return reconciled, room_arb


def _build_irrigation_hint_zones(
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    *,
    operating_mode: OperatingMode,
) -> list[IrrigationHintZone]:
    """Build sanitized irrigation hint inputs for ``apply_irrigation_action_hints``."""
    hint_zones: list[IrrigationHintZone] = []
    for z_id, rt in sorted(irrigation_runtimes.items()):
        vwc = rt.telemetry.soil_moisture_vwc_pct
        band_low = rt.result.target_vwc_band.low
        is_locked = rt.result.state.locked_status is not None
        if is_finite_number(vwc) and is_finite_number(band_low) and float(vwc) < float(band_low):
            dry_below_band = True
            deficit = (
                round(
                    min(_MAX_VWC_DEFICIT_PCT, max(0.0, float(band_low) - float(vwc))),
                    1,
                )
                + 0.0
            )
        else:
            dry_below_band = False
            deficit = 0.0
        no_auto = operating_mode is OperatingMode.ADVISOR or not rt.config.actuator_id.strip()
        hint_zones.append(
            IrrigationHintZone(
                zone_id=z_id,
                name=rt.config.name,
                locked=is_locked,
                needs_manual_watering=dry_below_band and (is_locked or no_auto),
                vwc_deficit_pct=deficit,
            )
        )
    return hint_zones


def _sync_irrigation_and_hints(
    coord: KrautControlCoordinator,
    inp: TickInputs,
    result: TickResult,
    *,
    now_utc: datetime,
    dt_seconds: float,
    leak_detected: bool,
    fire_shutdown_active: bool = False,
) -> tuple[
    TickResult,
    dict[str, IrrigationZoneRuntime],
    datetime | None,
    dict[str, IrrigationZonePersistentState],
    bool,
]:
    """Evaluate irrigation zones, refresh manual-watering hints, and report zone state diffs."""
    # Snapshot zone states before in-place evaluation for save diffing and pulse-end shutoffs.
    prev_zone_states = dict(coord.stored_state.irrigation_zones)
    irrigation_runtimes, raw_next_irr_wakeup = evaluate_all_irrigation_zones(
        coord,
        now_utc=now_utc,
        dt_seconds=dt_seconds,
        targets=inp.targets,
        photoperiod=inp.photo_win,
        tent_leak_detected=leak_detected,
        fire_shutdown_active=fire_shutdown_active,
    )
    zones_changed = any(
        coord.stored_state.irrigation_zones.get(z_id) != prev_zone_states.get(z_id)
        for z_id in irrigation_runtimes
    )
    hint_zones = _build_irrigation_hint_zones(
        irrigation_runtimes,
        operating_mode=coord.stored_state.operating_mode,
    )
    if hint_zones or any(h.code == "water_manually" for h in result.action_hints):
        result = apply_irrigation_action_hints(inp.snapshot, result, hint_zones)
    return (
        result,
        irrigation_runtimes,
        _opt_utc(raw_next_irr_wakeup),
        prev_zone_states,
        zones_changed,
    )


def _merge_standalone_role_energy(
    role_energy_kwh: tuple[tuple[str, float], ...],
    extra_kwh: float,
) -> tuple[tuple[str, float], ...]:
    """Credit standalone wattmeter energy into the ``other`` role bucket."""
    if extra_kwh <= 0.0:
        return role_energy_kwh
    role_map = {
        role: float(kwh)
        for role, kwh in role_energy_kwh
        if role and is_finite_number(kwh) and float(kwh) > 0.0
    }
    role_map["other"] = _accumulate_non_negative(role_map.get("other", 0.0), extra_kwh, 5)
    return tuple(sorted((role, kwh) for role, kwh in role_map.items() if kwh > 0.0))


def _merge_standalone_energy_and_irrigation_counters(
    coord: KrautControlCoordinator,
    inp: TickInputs,
    result: TickResult,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    *,
    dt_seconds: float,
) -> PersistentCounters:
    """Merge irrigation runtime totals and standalone wattmeter energy into tick counters."""
    daily_irr_pairs = tuple(
        (z_id, clamp_finite_float(rt.result.state.daily_runtime_seconds, minimum=0.0) + 0.0)
        for z_id, rt in sorted(irrigation_runtimes.items())
    )
    rc = result.counters
    rc_energy = rc.energy
    raw_watts = read_standalone_power_watts_optional(
        coord.hass, coord.entry.options, coord.adapters
    )
    standalone_watts = (
        float(raw_watts) if is_finite_number(raw_watts) and float(raw_watts) >= 0.0 else None
    )
    dt_hours = dt_seconds / _SECONDS_PER_HOUR
    extra_kwh = (
        (standalone_watts / _WATTS_PER_KILOWATT) * dt_hours
        if standalone_watts is not None and standalone_watts > 0.0 and dt_hours > 0.0
        else 0.0
    )
    next_role_energy = _merge_standalone_role_energy(rc_energy.role_energy_kwh, extra_kwh)
    next_phase_kwh = _accumulate_non_negative(rc_energy.phase_energy_kwh, extra_kwh, 5)
    prev_phase_hours = _non_negative_finite(inp.snapshot.counters.energy.phase_energy_hours)
    next_phase_hours = _non_negative_finite(rc_energy.phase_energy_hours)
    # Advance phase_energy_hours on any valid standalone reading (including 0 W during dark)
    # when no actuator power sensor already credited this tick; skip unavailable readings.
    if standalone_watts is not None and next_phase_hours == prev_phase_hours and dt_hours > 0.0:
        next_phase_hours = _accumulate_non_negative(next_phase_hours, dt_hours, 4)

    return replace(
        rc,
        daily_irrigation_seconds=daily_irr_pairs,
        energy=replace(
            rc_energy,
            energy_kwh_current_run=_accumulate_non_negative(
                rc_energy.energy_kwh_current_run, extra_kwh, 5
            ),
            lifetime_energy_kwh=_accumulate_non_negative(
                rc_energy.lifetime_energy_kwh, extra_kwh, 5
            ),
            phase_energy_kwh=next_phase_kwh,
            phase_energy_hours=next_phase_hours,
            role_energy_kwh=next_role_energy,
        ),
    )


def _sync_lights_on_shift(
    coord: KrautControlCoordinator,
    *,
    prev_shift: LightsOnShiftState | None,
    updated_counters: PersistentCounters,
    completed_lights_on_time: time | None,
) -> tuple[bool, bool]:
    """Apply lights-on shift completion side effects; return ``(shift_changed, needs_save)``."""
    shift_differs = updated_counters.lights_on_shift != prev_shift
    shift_changed = shift_differs or completed_lights_on_time is not None
    needs_save = shift_differs
    if completed_lights_on_time is not None:
        coord._sync_active_entry_lights_on_time(completed_lights_on_time)
        coord.emit_lifecycle_activity(
            kind="lights_on_shift_completed",
            reason_key="lights_on_shift_completed",
            to_state=completed_lights_on_time.strftime("%H:%M"),
        )
        needs_save = True
    return shift_changed, needs_save


def _sync_overrides_and_exclusions(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
) -> bool:
    """Reconcile active manual holds and tent/room exclusions; return True when changed."""
    changed = False
    prev_holds = dict(coord.stored_state.manual_holds)
    new_holds = coord.override_tracker.active_holds(now_utc=now_utc)
    coord.stored_state.manual_holds = new_holds
    # Forget expired holds from the debouncer so the next autopilot command logs and is
    # tagged as resuming from manual hold.
    coord.activity.note_hold_releases(new_holds)
    if new_holds != prev_holds:
        changed = True

    prev_exclusions = dict(coord.stored_state.excluded_actuators)
    active_tent_excl = coord.override_tracker.active_exclusions(now_utc=now_utc)
    active_room_excl = coord.domain_arbiter.active_room_exclusions(coord.room_key, now_utc=now_utc)
    merged_exclusions: dict[str, datetime | None] = {**active_tent_excl, **active_room_excl}
    for expired_excl_id in set(prev_exclusions) - set(merged_exclusions):
        coord.activity.debouncer.forget(expired_excl_id)
    coord.stored_state.excluded_actuators = merged_exclusions
    if merged_exclusions != prev_exclusions:
        changed = True
    return changed


def _sync_timed_pauses_and_inspection(
    coord: KrautControlCoordinator,
    inp: TickInputs,
    result: TickResult,
    *,
    now_utc: datetime,
    leak_detected: bool,
    fire_shutdown_active: bool = False,
) -> bool:
    """Expire maintenance pauses and auto-cancel blocked/expired inspection light timers."""
    changed = False
    maint_until = coord.stored_state.maintenance_pause_until
    if maint_until is not None and (fire_shutdown_active or ensure_utc(maint_until) <= now_utc):
        coord.stored_state.maintenance_pause_until = None
        changed = True

    insp_until = coord.stored_state.inspection_light_until
    # Auto-cancel inspection light on Advisor mode, guarded dark period, or P0 lockout so it
    # cannot re-enable lighting automatically if the blocking condition clears before expiry.
    if insp_until is not None and (
        fire_shutdown_active
        or ensure_utc(insp_until) <= now_utc
        or coord.stored_state.operating_mode is OperatingMode.ADVISOR
        or (inp.targets.dark_period_light_leak_guard and not inp.photo_win.is_lights_on)
        or leak_detected
        or result.counters.thermal_shutoff_latched
    ):
        coord.stored_state.inspection_light_until = None
        changed = True
    return changed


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
    safe_now_utc = ensure_utc(now_utc)
    changed = False
    if coord.stored_state.harvest_ready_marked:
        # Pass the current tick's inputs so the latch never evaluates stale previous-tick data.
        harvest_eval = evaluate_coordinator_harvest_readiness(
            coord,
            now_utc=safe_now_utc,
            local_dt=local_dt,
            cfg=cfg,
            targets=targets,
            counters=counters,
            lung_env=lung_env,
            lung_metrics=lung_metrics,
        )
        window_end = _opt_utc(harvest_eval.slot_window.window_end_utc)
        if (
            harvest_eval.slot_trigger_eligible
            and coord.stored_state.harvest_slot_fired_at is None
            and window_end is not None
            and window_end > safe_now_utc
        ):
            coord.stored_state.harvest_slot_fired_at = safe_now_utc
            coord.stored_state.harvest_slot_active_window_end = window_end
            coord.emit_lifecycle_activity(
                kind="harvest_slot_open",
                reason_key="harvest_slot_open",
            )
            changed = True
    active_window_end = _opt_utc(coord.stored_state.harvest_slot_active_window_end)
    if active_window_end is not None and safe_now_utc >= active_window_end:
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
    """Reconcile irrigation zones, counters, holds, exclusions, and timer expiries."""
    now_utc = ensure_utc(inp.now_utc)
    dt_seconds = clamp_finite_float(inp.dt_seconds, minimum=0.0, maximum=_MAX_TICK_DT_SECONDS) + 0.0
    # Match engine/controller.py P0 leak semantics across tent and lung room.
    leak_detected = inp.growbox_env.leak_detected or (
        inp.lung_env is not None and inp.lung_env.leak_detected
    )
    fire_shutdown_active = bool(
        result.fire_shutdown_latch is not None and result.fire_shutdown_latch.active
    )
    if result.fire_shutdown_latch != coord.stored_state.fire_shutdown:
        coord.stored_state.fire_shutdown = result.fire_shutdown_latch
        needs_immediate_save = True

    result, irrigation_runtimes, next_irr_wakeup, prev_zone_states, zones_changed = (
        _sync_irrigation_and_hints(
            coord,
            inp,
            result,
            now_utc=now_utc,
            dt_seconds=dt_seconds,
            leak_detected=leak_detected,
            fire_shutdown_active=fire_shutdown_active,
        )
    )
    needs_immediate_save = needs_immediate_save or zones_changed

    updated_counters = _merge_standalone_energy_and_irrigation_counters(
        coord,
        inp,
        result,
        irrigation_runtimes,
        dt_seconds=dt_seconds,
    )
    prev_shift = coord.stored_state.counters.lights_on_shift
    coord.stored_state.counters = updated_counters
    lights_on_shift_changed, shift_needs_save = _sync_lights_on_shift(
        coord,
        prev_shift=prev_shift,
        updated_counters=updated_counters,
        completed_lights_on_time=result.completed_lights_on_time,
    )
    needs_immediate_save = needs_immediate_save or shift_needs_save

    if _sync_overrides_and_exclusions(coord, now_utc=now_utc):
        needs_immediate_save = True
    if updated_counters != result.counters:
        result = replace(result, counters=updated_counters)
    if _sync_timed_pauses_and_inspection(
        coord,
        inp,
        result,
        now_utc=now_utc,
        leak_detected=leak_detected,
        fire_shutdown_active=fire_shutdown_active,
    ):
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
        targets=inp.targets,
        counters=result.counters,
        lung_env=inp.lung_env,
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


async def _async_persist_tick_state(
    coord: KrautControlCoordinator,
    *,
    immediate: bool,
    context: str,
) -> None:
    """Persist ``coord.stored_state``, falling back to delayed save on transient I/O errors."""
    if not immediate:
        coord.store.async_delay_save(coord.stored_state)
        return
    try:
        await coord.store.async_save(coord.stored_state)
    except (OSError, HomeAssistantError) as err:
        _LOGGER.warning(
            "Failed to persist %s tick state for %s; scheduling delayed save: %s",
            context,
            coord.entry.entry_id,
            err,
        )
        if not coord.is_unloading:
            coord.store.async_delay_save(coord.stored_state)


async def commit_tick(
    coord: KrautControlCoordinator, inp: TickInputs, sync: StateSyncOutcome
) -> None:
    """Persist state before dispatch, dispatch commands, emit activity, and queue due snapshots."""
    if coord.is_unloading:
        return
    now_utc = ensure_utc(inp.now_utc)
    result = sync.result

    # Persist state before dispatching commands so pulse start times/lockouts survive crashes.
    await _async_persist_tick_state(
        coord,
        immediate=sync.needs_immediate_save,
        context="pre-dispatch",
    )

    if coord.is_unloading:
        return

    await async_dispatch_tick_commands(
        coord,
        now_utc=now_utc,
        snapshot=inp.snapshot,
        result=result,
        irrigation_runtimes=sync.irrigation_runtimes,
        prev_zone_states=sync.prev_zone_states,
    )

    if coord.is_unloading:
        return

    # Emit hold activities against pre-clear stored_state.manual_holds before post_holds sync
    # so a newly latched manual override is still audited even if P0/P1 immediately clears it.
    emit_safety_and_hold_activities(coord, result, sync.irrigation_runtimes, now_utc=now_utc)

    # Re-sync manual holds immediately if a P0/P1 emergency command cleared a hold.
    post_holds = coord.override_tracker.active_holds(now_utc=now_utc)
    if post_holds != coord.stored_state.manual_holds:
        coord.stored_state.manual_holds = post_holds
        coord.activity.retain_holds(post_holds)
        await _async_persist_tick_state(
            coord,
            immediate=True,
            context="post-dispatch holds",
        )

    if coord.is_unloading:
        return

    # Defer camera HTTP I/O until after tick_lock is released so slow/hung cameras never delay
    # persistence, command dispatch, irrigation pulse cutoffs, or leak interrupts.
    if has_due_scheduled_snapshot(
        coord,
        now_utc=now_utc,
        local_dt=inp.local_dt,
        photo_win=inp.photo_win,
        targets=inp.targets,
        cfg=inp.cfg,
        result=result,
    ):
        coord.queue_scheduled_snapshot(
            ScheduledSnapshotRequest(
                now_utc=now_utc,
                local_dt=inp.local_dt,
                photo_win=inp.photo_win,
                targets=inp.targets,
                cfg=inp.cfg,
                growbox_env=inp.growbox_env,
                result=result,
            )
        )


def _resolve_sub_tick_wakeup(
    *,
    now_utc: datetime,
    contact_wakeup_utc: datetime | None,
    irr_wakeup_utc: datetime | None,
) -> datetime | None:
    """Return the earliest sub-tick wakeup strictly before the next default tick, or ``None``."""
    default_next = now_utc + timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS)
    candidates: list[datetime] = []
    for raw_wakeup in (contact_wakeup_utc, irr_wakeup_utc):
        if raw_wakeup is None:
            continue
        wakeup_utc = ensure_utc(raw_wakeup)
        if wakeup_utc < default_next:
            candidates.append(wakeup_utc)
    return min(candidates) if candidates else None


def publish_tick(
    coord: KrautControlCoordinator,
    inp: TickInputs,
    sync: StateSyncOutcome,
    room_arb: LungRoomArbitrationResult | None,
) -> GrowboxCoordinatorData:
    """Schedule the sub-tick wakeup, collect device faults, and build coordinator data."""
    now_utc = ensure_utc(inp.now_utc)
    result = sync.result
    combined_wakeup = (
        None
        if coord.is_unloading
        else _resolve_sub_tick_wakeup(
            now_utc=now_utc,
            contact_wakeup_utc=result.next_wakeup_utc,
            irr_wakeup_utc=sync.next_irr_wakeup,
        )
    )
    coord._schedule_pulse_wakeup(combined_wakeup)

    in_grace = inp.snapshot.in_startup_grace
    room_power_faults = (
        ()
        if in_grace
        else coord.domain_arbiter.power_fault_room_entities(
            coord.room_key,
            now_utc=now_utc,
        )
    )
    fault_reasons, fault_entities, fault_details = collect_device_fault_details(
        coord.hass,
        entry=coord.entry,
        adapters=coord.adapters,
        domain_arbiter=coord.domain_arbiter,
        room_key=coord.room_key,
        lung_sub=coord.lung_room_subentry,
        temp_res=inp.temp_res,
        rh_res=inp.rh_res,
        result=result,
        in_startup_grace=in_grace,
        room_power_fault_entities=room_power_faults,
        now_utc=now_utc,
        lung_temp_res=inp.lung_temp_res,
        lung_rh_res=inp.lung_rh_res,
    )
    # Local import avoids circular import while coordinator/__init__.py imports async_execute_tick.
    from . import GrowboxCoordinatorData

    coord_data = GrowboxCoordinatorData(
        snapshot=inp.snapshot,
        result=result,
        room_arbitration=room_arb,
        irrigation_zones=sync.irrigation_runtimes,
        sensor_degraded=(
            inp.temp_res.degraded
            or inp.rh_res.degraded
            or (inp.lung_temp_res is not None and inp.lung_temp_res.degraded)
            or (inp.lung_rh_res is not None and inp.lung_rh_res.degraded)
        ),
        in_startup_grace=in_grace,
        room_manual_holds=MappingProxyType(
            dict(
                coord.domain_arbiter.active_room_holds(
                    coord.room_key,
                    now_utc=now_utc,
                )
            )
        ),
        room_exclusions=MappingProxyType(
            dict(
                coord.domain_arbiter.active_room_exclusions(
                    coord.room_key,
                    now_utc=now_utc,
                )
            )
        ),
        device_fault_reasons=fault_reasons,
        device_fault_entities=fault_entities,
        device_fault_details=fault_details,
        room_power_fault_entities=room_power_faults,
        sensor_plausibility_faults=inp.sensor_plausibility_faults,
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
