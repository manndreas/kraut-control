"""Pure, clock-free live action hints for manual interventions."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Final

from ..coercion import (
    clamp_finite_float,
    ensure_utc,
    is_finite_number,
    is_strict_int,
    strict_finite_float,
)
from ..const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CLIMATE_RH_EXCESS_TRIGGER_PCT,
    CLIMATE_TEMP_ERR_TRIGGER_C,
    CLIMATE_VPD_ERR_DRY_TRIGGER_KPA,
    DEFAULT_ACTION_HINT_EFFECTIVENESS_WINDOW_SECONDS,
    DEFAULT_ACTION_HINT_FILTER_WEAR_RATIO,
    DEFAULT_ACTION_HINT_INEFFECTIVE_COOLDOWN_SECONDS,
    DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES,
    DEFAULT_ACTION_HINT_MIN_SNOOZE_MINUTES,
    DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
    DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS,
    DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
)
from .capacity import lung_room_role_load_key
from .models import (
    ActionHint,
    ActionHintCode,
    ActionHintSeverity,
    ActionHintState,
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    CapacityState,
    ControllerStatus,
    GrowthPhase,
    IrrigationHintZone,
    PersistentCounters,
    PriorityTier,
    TickResult,
    TickSnapshot,
    VentilationFeasibility,
    ZoneKind,
    advance_hysteresis_timer,
    is_standby_tick,
)
from .photoperiod import evaluate_effective_photoperiod, is_time_in_window
from .psychrometrics import evaluate_ventilation_feasibility
from .tick_status import (
    capped_tick_dt_seconds,
    compute_climate_errors,
    resolve_result_temp_band,
)

ACTION_HINT_CODES: Final[tuple[ActionHintCode, ...]] = (
    "refill_or_empty_appliance",
    "open_window_dry",
    "open_window_cool",
    "close_window_heat",
    "raise_light",
    "water_manually",
    "check_filter",
    "open_tent_door_brief",
    "prepare_heat_wave",
)

ACTION_HINT_CODE_SET: Final[frozenset[str]] = frozenset(ACTION_HINT_CODES)

_CLIMATE_ACTION_HINT_CODES: Final[frozenset[ActionHintCode]] = frozenset(
    {
        "open_window_dry",
        "open_window_cool",
        "close_window_heat",
        "open_tent_door_brief",
    }
)

_PRIORITY_RANK: Final[dict[ActionHintCode, int]] = {
    code: idx for idx, code in enumerate(ACTION_HINT_CODES)
}

_TEMP_ERR_URGENT_C: Final = 2.0
_DOOR_TEMP_ERR_TRIGGER_C: Final = 1.5
_DOOR_RH_EXCESS_TRIGGER_PCT: Final = 8.0
_IMPROVE_TEMP_C: Final = 0.25
_IMPROVE_RH_PCT: Final = 2.0
_IMPROVE_VWC_PCT: Final = 1.0
_FILTER_REPLACE_HANDOFF_RATIO: Final = 0.95
_MAX_SNOOZE_HORIZON: Final = timedelta(
    seconds=max(
        DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES * 60.0,
        DEFAULT_ACTION_HINT_INEFFECTIVE_COOLDOWN_SECONDS,
    )
)

_EXHAUST_DRYING_REASONS: Final[frozenset[str]] = frozenset(
    {
        "passive_exhaust_dehumidifying",
        "passive_exhaust_cooling_and_drying",
        "balanced_exhaust_drying_vs_heat",
        "balanced_exhaust_drying_vs_cold",
        "pre_dark_purge",
        "mold_guard_purge",
    }
)
_EXHAUST_COOLING_REASONS: Final[frozenset[str]] = frozenset(
    {
        "passive_exhaust_cooling",
        "passive_exhaust_cooling_and_drying",
        "balanced_exhaust_cooling_vs_humidity",
        "vpd_thermal_headroom_cooling",
        "emergency_thermal_purge",
    }
)


@dataclass(frozen=True, slots=True)
class _CandidateHint:
    code: ActionHintCode
    severity: ActionHintSeverity
    target_zone: ZoneKind = ZoneKind.GROWBOX
    expected_benefit_key: str | None = None
    expected_delta: float | None = None
    window_contact_known: bool = True
    detail_target: str | None = None
    persistence_seconds: float = DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS
    error_metric: float | None = None
    improvement_threshold: float = 0.0


def _is_mode_or_phase_suppressed(snapshot: TickSnapshot) -> bool:
    """Return True when explicit Standby mode or passive Curing clears all active hint state."""
    return is_standby_tick(snapshot.operating_mode, snapshot.targets.phase)


def _is_temporarily_suppressed(result: TickResult) -> bool:
    """Return True during temporary pauses or P0 emergencies where hint state must freeze."""
    return result.status in (
        ControllerStatus.PAUSED_MAINTENANCE,
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.EMERGENCY_FIRE_SHUTDOWN,
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
    )


def _freeze_hint_counters(
    prev_counters: PersistentCounters,
    target_counters: PersistentCounters,
) -> PersistentCounters:
    """Carry hint timers, dismissals, snoozes, and baselines unchanged across temporary pauses."""
    return replace(
        target_counters,
        action_hints=prev_counters.action_hints,
    )


def _compute_outdoor_feasibility(
    snapshot: TickSnapshot,
    *,
    ref_zone: ZoneKind,
    ref_temp_c: float | None,
    ref_rh_pct: float | None,
) -> VentilationFeasibility | None:
    if snapshot.outdoor is None or snapshot.outdoor.temperature_c is None or ref_temp_c is None:
        return None
    return evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=snapshot.outdoor.temperature_c,
        source_rh_pct=snapshot.outdoor.relative_humidity_pct,
        target_zone=ref_zone,
        target_temp_c=ref_temp_c,
        target_rh_pct=ref_rh_pct,
    )


def _hint_sort_key(hint: ActionHint) -> tuple[int, int]:
    """Order warning hints before info hints, then by canonical action-hint priority."""
    return (0 if hint.severity == "warning" else 1, _PRIORITY_RANK.get(hint.code, 99))


def _safe_tick_dt_seconds(snapshot: TickSnapshot) -> float:
    """Return capped non-negative tick duration safely across naive and aware timestamps."""
    last_tick = snapshot.counters.last_tick_utc
    if last_tick is None:
        return 0.0
    if snapshot.now_utc.tzinfo is last_tick.tzinfo:
        return capped_tick_dt_seconds(snapshot)
    normalized = replace(
        snapshot,
        now_utc=ensure_utc(snapshot.now_utc),
        counters=replace(snapshot.counters, last_tick_utc=ensure_utc(last_tick)),
    )
    return capped_tick_dt_seconds(normalized)


def _normalize_snooze_until(until: datetime, *, now_u: datetime) -> datetime | None:
    """Return active UTC snooze deadline, clamped against backward clock jumps."""
    until_u = ensure_utc(until)
    if until_u <= now_u:
        return None
    max_until = now_u + _MAX_SNOOZE_HORIZON
    return max_until if until_u > max_until else until_u


def _sanitize_snooze_minutes(raw_minutes: object) -> int:
    """Clamp snooze duration into configured bounds, falling back on bool/non-finite inputs."""
    if is_strict_int(raw_minutes):
        minutes = raw_minutes
    elif is_finite_number(raw_minutes):
        minutes = int(raw_minutes)
    else:
        minutes = DEFAULT_ACTION_HINT_SNOOZE_MINUTES
    return max(
        DEFAULT_ACTION_HINT_MIN_SNOOZE_MINUTES,
        min(DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES, minutes),
    )


def _is_actuator_excluded(act: ActuatorStateSnapshot, now_u: datetime) -> bool:
    """Return True when ``act`` has an active (unexpired) exclusion at UTC ``now_u``."""
    return act.excluded and (act.excluded_until is None or ensure_utc(act.excluded_until) > now_u)


def _is_actuator_held(act: ActuatorStateSnapshot, now_u: datetime) -> bool:
    """Return True when ``act`` has an active manual user hold at UTC ``now_u``."""
    return act.manual_hold_until is not None and ensure_utc(act.manual_hold_until) > now_u


def _lookup_actuator(
    cmd: ActuatorCommand,
    *,
    act_by_key: Mapping[tuple[str, ActuatorRole], ActuatorStateSnapshot],
    act_by_id: Mapping[str, ActuatorStateSnapshot],
) -> ActuatorStateSnapshot | None:
    """Resolve the snapshot for ``cmd``, preferring exact ``(actuator_id, role)`` matches."""
    return act_by_key.get((cmd.actuator_id, cmd.role)) or act_by_id.get(cmd.actuator_id)


def _effective_command_state(
    cmd: ActuatorCommand,
    act: ActuatorStateSnapshot | None,
    now_u: datetime,
) -> tuple[bool, float | None]:
    """Return ``(is_active_on, effective_level_pct)`` accounting for exclusions and manual holds."""
    if not cmd.turn_on:
        return False, None
    if act is None:
        return True, cmd.level_pct
    if _is_actuator_excluded(act, now_u):
        return False, None
    if not cmd.priority.outranks_or_equals(
        PriorityTier.P1_CROP_AND_MOLD_GUARD
    ) and _is_actuator_held(act, now_u):
        # Under a P2-P4 manual hold the adapter skips cmd, so physical actuator state governs.
        return act.is_on, (act.level_pct if act.is_on else None)
    return True, cmd.level_pct


def _is_exhaust_actively_mitigating(
    cmds: Sequence[ActuatorCommand],
    *,
    exhaust_reasons: frozenset[str],
    min_exhaust_pct: float,
    act_by_key: Mapping[tuple[str, ActuatorRole], ActuatorStateSnapshot],
    act_by_id: Mapping[str, ActuatorStateSnapshot],
    now_u: datetime,
) -> bool:
    """Return True when an unblocked exhaust command runs above baseline for ``exhaust_reasons``."""
    for cmd in cmds:
        if cmd.role is not ActuatorRole.EXHAUST_FAN or cmd.reason_key not in exhaust_reasons:
            continue
        active_on, level_pct = _effective_command_state(
            cmd,
            _lookup_actuator(cmd, act_by_key=act_by_key, act_by_id=act_by_id),
            now_u,
        )
        if not active_on:
            continue
        if level_pct is None or (math.isfinite(level_pct) and level_pct > min_exhaust_pct + 0.5):
            return True
    return False


def _is_axis_unhandled(
    result: TickResult,
    *,
    role: ActuatorRole,
    vent_boost_axes: tuple[str, ...],
    exhaust_reasons: frozenset[str],
    p1_override: bool,
    min_exhaust_pct: float,
    capacity_map: Mapping[str, CapacityState],
    room_assist_active_roles: frozenset[ActuatorRole],
    room_vent_boost_axis: str | None,
    act_by_key: Mapping[tuple[str, ActuatorRole], ActuatorStateSnapshot],
    act_by_id: Mapping[str, ActuatorStateSnapshot],
    now_u: datetime,
) -> bool:
    """Return True when automation is not actively holding an axis without saturation."""
    # Check dispatched commands only so Monitor-Only (Advisor) mode still gets manual hints.
    cmds = result.commands
    tent_cmd_active = any(
        c.role is role
        and _effective_command_state(
            c,
            _lookup_actuator(c, act_by_key=act_by_key, act_by_id=act_by_id),
            now_u,
        )[0]
        for c in cmds
    )
    tent_ok = tent_cmd_active and capacity_map.get(role.value) != "at_capacity"
    room_ok = (
        role in room_assist_active_roles
        and capacity_map.get(lung_room_role_load_key(role)) != "at_capacity"
    )
    room_vent_ok = room_vent_boost_axis in vent_boost_axes and capacity_map.get(
        ActuatorRole.ROOM_VENTILATION.value
    ) not in ("at_capacity", "user_limited")
    # Inspect dispatched exhaust commands directly so concurrent cooling/heating/inspection
    # headline statuses never mask active passive exhaust on this axis.
    exhaust_cmd_active = _is_exhaust_actively_mitigating(
        cmds,
        exhaust_reasons=exhaust_reasons,
        min_exhaust_pct=min_exhaust_pct,
        act_by_key=act_by_key,
        act_by_id=act_by_id,
        now_u=now_u,
    )
    exhaust_sat_s = result.counters.climate_loop.exhaust_saturated_seconds
    exhaust_ok = (
        not p1_override
        and exhaust_cmd_active
        and capacity_map.get(ActuatorRole.EXHAUST_FAN.value) not in ("at_capacity", "user_limited")
        and math.isfinite(exhaust_sat_s)
        and exhaust_sat_s < DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS
    )
    return not (tent_ok or room_ok or room_vent_ok or exhaust_ok)


@dataclass(frozen=True, slots=True)
class _ClimateHintContext:
    """Derived thermal, moisture, window, and outdoor feasibility signals for hints."""

    air_temp_c: float
    relative_humidity_pct: float
    temp_err: float
    rh_excess: float
    mold_rh_excess: float
    room_rh_excess: float
    vpd_active: bool
    vpd_err: float
    mold_risk: bool
    room_mold_breach: bool
    high_temp_override: bool
    window_open: bool
    window_contact_known: bool
    room_quiet: bool
    ref_temp: float
    outdoor_temp: float | None
    outdoor_feas: VentilationFeasibility | None
    target_window_zone: ZoneKind
    drying_unhandled: bool
    cooling_unhandled: bool
    act_by_key: Mapping[tuple[str, ActuatorRole], ActuatorStateSnapshot]
    act_by_id: Mapping[str, ActuatorStateSnapshot]
    now_u: datetime


def _build_climate_hint_context(
    snapshot: TickSnapshot,
    result: TickResult,
    *,
    capacity_map: Mapping[str, CapacityState],
    room_assist_active_roles: frozenset[ActuatorRole],
    room_vent_boost_axis: str | None,
) -> _ClimateHintContext | None:
    """Derive shared climate, outdoor feasibility, and unhandled-demand signals."""
    gm = result.growbox_metrics
    if gm is None or not (
        math.isfinite(gm.air_temp_c)
        and math.isfinite(gm.relative_humidity_pct)
        and math.isfinite(gm.leaf_vpd_kpa)
    ):
        return None

    cfg = snapshot.config
    targets = snapshot.targets
    now_u = ensure_utc(snapshot.now_utc)
    # Strip non-finite canopy thermal telemetry before computing errors so Inf cannot poison
    # temp_err and NaN cannot mask air_temp_c on P1 thermal overrides.
    eval_snapshot = (
        replace(snapshot, growbox=replace(snapshot.growbox, thermal_temperature_c=None))
        if (
            snapshot.growbox.thermal_temperature_c is not None
            and not math.isfinite(snapshot.growbox.thermal_temperature_c)
        )
        else snapshot
    )
    temp_band = resolve_result_temp_band(eval_snapshot, result)
    errors = compute_climate_errors(
        eval_snapshot,
        gm,
        is_lights_on=result.is_lights_on,
        temp_band=temp_band,
    )
    mold_rh = strict_finite_float(snapshot.growbox.mold_relative_humidity_pct)
    mold_rh_excess = (
        max(0.0, mold_rh - targets.effective_max_rh_pct) if mold_rh is not None else 0.0
    )
    mold_risk = (
        gm.condensation_risk
        or gm.relative_humidity_pct > targets.effective_max_rh_pct
        or mold_rh_excess > 0.0
        or result.reason_key == "mold_ceiling_guard"
        or any(ev.code == "botrytis_mold_ceiling" for ev in result.safety_events)
    )
    room_mold_breach = bool(result.lung_room_demand and result.lung_room_demand.room_mold_breach)

    lung = snapshot.lung_room
    lung_temp = strict_finite_float(lung.temperature_c) if lung is not None else None
    lung_rh = strict_finite_float(lung.relative_humidity_pct) if lung is not None else None
    max_room_rh = strict_finite_float(cfg.lung_room_max_rh_pct)
    room_rh_excess = (
        max(0.0, lung_rh - max_room_rh)
        if (room_mold_breach and lung_rh is not None and max_room_rh is not None)
        else 0.0
    )
    window_open = bool(
        (lung is not None and lung.contact_open)
        or (result.lung_room_demand is not None and result.lung_room_demand.window_open)
    )
    window_contact_known = bool(lung is not None and lung.contact_configured)
    room_quiet = cfg.lung_room_quiet_hours_enabled and is_time_in_window(
        snapshot.local_time,
        cfg.lung_room_quiet_hours_start,
        cfg.lung_room_quiet_hours_end,
    )

    ref_zone = ZoneKind.LUNG_ROOM if lung_temp is not None else ZoneKind.GROWBOX
    ref_temp = lung_temp if lung_temp is not None else gm.air_temp_c
    ref_rh = lung_rh if lung_temp is not None else gm.relative_humidity_pct
    outdoor_feas = _compute_outdoor_feasibility(
        snapshot,
        ref_zone=ref_zone,
        ref_temp_c=ref_temp,
        ref_rh_pct=ref_rh,
    )

    act_by_key = {(act.actuator_id, act.role): act for act in snapshot.actuators}
    act_by_id = {act.actuator_id: act for act in snapshot.actuators}
    min_exhaust_pct = (
        clamp_finite_float(cfg.min_exhaust_pct, minimum=0.0, maximum=100.0)
        if targets.enforce_odor_negative_pressure
        else 0.0
    )
    drying_unhandled = _is_axis_unhandled(
        result,
        role=ActuatorRole.DEHUMIDIFIER,
        vent_boost_axes=("dehumidify", "mold"),
        exhaust_reasons=_EXHAUST_DRYING_REASONS,
        p1_override=mold_risk or room_mold_breach,
        min_exhaust_pct=min_exhaust_pct,
        capacity_map=capacity_map,
        room_assist_active_roles=room_assist_active_roles,
        room_vent_boost_axis=room_vent_boost_axis,
        act_by_key=act_by_key,
        act_by_id=act_by_id,
        now_u=now_u,
    )
    cooling_unhandled = _is_axis_unhandled(
        result,
        role=ActuatorRole.COOLER,
        vent_boost_axes=("cool",),
        exhaust_reasons=_EXHAUST_COOLING_REASONS,
        p1_override=errors.high_temp_override,
        min_exhaust_pct=min_exhaust_pct,
        capacity_map=capacity_map,
        room_assist_active_roles=room_assist_active_roles,
        room_vent_boost_axis=room_vent_boost_axis,
        act_by_key=act_by_key,
        act_by_id=act_by_id,
        now_u=now_u,
    )
    outdoor_temp = (
        strict_finite_float(snapshot.outdoor.temperature_c)
        if snapshot.outdoor is not None
        else None
    )
    return _ClimateHintContext(
        air_temp_c=gm.air_temp_c,
        relative_humidity_pct=gm.relative_humidity_pct,
        temp_err=errors.temp_err,
        rh_excess=errors.rh_excess,
        mold_rh_excess=mold_rh_excess,
        room_rh_excess=room_rh_excess,
        vpd_active=errors.vpd_active,
        vpd_err=errors.vpd_err,
        mold_risk=mold_risk,
        room_mold_breach=room_mold_breach,
        high_temp_override=errors.high_temp_override,
        window_open=window_open,
        window_contact_known=window_contact_known,
        room_quiet=room_quiet,
        ref_temp=ref_temp,
        outdoor_temp=outdoor_temp,
        outdoor_feas=outdoor_feas,
        target_window_zone=ZoneKind.LUNG_ROOM if lung is not None else ZoneKind.GROWBOX,
        drying_unhandled=drying_unhandled,
        cooling_unhandled=cooling_unhandled,
        act_by_key=act_by_key,
        act_by_id=act_by_id,
        now_u=now_u,
    )


def _maybe_open_window_dry_candidate(hctx: _ClimateHintContext) -> _CandidateHint | None:
    """Suggest opening a window to dehumidify when outdoor air has lower absolute humidity."""
    need_dry_hint = (
        hctx.mold_risk
        or hctx.room_mold_breach
        or hctx.rh_excess >= CLIMATE_RH_EXCESS_TRIGGER_PCT
        or (hctx.vpd_active and hctx.vpd_err <= -CLIMATE_VPD_ERR_DRY_TRIGGER_KPA)
    )
    # Avoid recommending cold outdoor air on an already cold tent unless mold risk overrides.
    cold_outdoor_blocks_dry = (
        not hctx.mold_risk
        and not hctx.room_mold_breach
        and hctx.temp_err <= -CLIMATE_TEMP_ERR_TRIGGER_C
        and hctx.outdoor_temp is not None
        and hctx.outdoor_temp < hctx.air_temp_c
    )
    if not (
        need_dry_hint
        and hctx.drying_unhandled
        and not hctx.window_open
        and not cold_outdoor_blocks_dry
        and hctx.outdoor_feas is not None
        and hctx.outdoor_feas.humidity_axis_known
        and hctx.outdoor_feas.can_dehumidify_target
        and (not hctx.room_quiet or hctx.mold_risk or hctx.room_mold_breach)
    ):
        return None
    ah_delta = round(abs(hctx.outdoor_feas.absolute_humidity_delta_g_m3), 1)
    dry_metric = max(
        hctx.rh_excess,
        hctx.mold_rh_excess,
        hctx.room_rh_excess,
        abs(hctx.vpd_err) * 20.0 if hctx.vpd_err < 0.0 else 0.0,
    )
    return _CandidateHint(
        code="open_window_dry",
        severity="warning" if (hctx.mold_risk or hctx.room_mold_breach) else "info",
        target_zone=hctx.target_window_zone,
        expected_benefit_key="outdoor_ah_delta_g_m3" if ah_delta > 0.0 else None,
        expected_delta=ah_delta if ah_delta > 0.0 else None,
        window_contact_known=hctx.window_contact_known,
        error_metric=dry_metric if dry_metric > 0.0 else None,
        improvement_threshold=_IMPROVE_RH_PCT,
    )


def _maybe_open_window_cool_candidate(hctx: _ClimateHintContext) -> _CandidateHint | None:
    """Suggest opening a window to cool when outdoor air is cooler than the reference zone."""
    if not (
        hctx.temp_err >= CLIMATE_TEMP_ERR_TRIGGER_C
        and hctx.cooling_unhandled
        and not hctx.window_open
        and hctx.outdoor_feas is not None
        and hctx.outdoor_feas.temp_axis_known
        and hctx.outdoor_feas.can_cool_target
        and (not hctx.room_quiet or hctx.high_temp_override or hctx.temp_err >= _TEMP_ERR_URGENT_C)
    ):
        return None
    temp_delta = round(abs(hctx.outdoor_feas.temp_delta_c), 1)
    return _CandidateHint(
        code="open_window_cool",
        severity="warning"
        if (hctx.high_temp_override or hctx.temp_err >= _TEMP_ERR_URGENT_C)
        else "info",
        target_zone=hctx.target_window_zone,
        expected_benefit_key="outdoor_temp_delta_c" if temp_delta > 0.0 else None,
        expected_delta=temp_delta if temp_delta > 0.0 else None,
        window_contact_known=hctx.window_contact_known,
        error_metric=hctx.temp_err,
        improvement_threshold=_IMPROVE_TEMP_C,
    )


def _maybe_close_window_heat_candidate(hctx: _ClimateHintContext) -> _CandidateHint | None:
    """Suggest closing an open window when the tent is cold and outdoor air is colder."""
    if not (
        hctx.window_open
        and hctx.temp_err <= -CLIMATE_TEMP_ERR_TRIGGER_C
        and (hctx.outdoor_temp is None or hctx.outdoor_temp < hctx.ref_temp)
    ):
        return None
    raw_delta = (
        round(hctx.ref_temp - hctx.outdoor_temp, 1)
        if (hctx.outdoor_temp is not None and hctx.ref_temp > hctx.outdoor_temp)
        else 0.0
    )
    cold_delta = raw_delta if raw_delta > 0.0 else None
    return _CandidateHint(
        code="close_window_heat",
        severity="warning" if hctx.temp_err <= -_TEMP_ERR_URGENT_C else "info",
        target_zone=hctx.target_window_zone,
        expected_benefit_key="outdoor_temp_delta_c" if cold_delta is not None else None,
        expected_delta=cold_delta,
        window_contact_known=True,
        error_metric=abs(hctx.temp_err),
        improvement_threshold=_IMPROVE_TEMP_C,
    )


def _maybe_raise_light_candidate(
    hctx: _ClimateHintContext,
    result: TickResult,
) -> _CandidateHint | None:
    """Suggest raising the grow light during persistent P1 thermal dimming."""
    cmds = result.planned_commands or result.commands
    # Inspect safety_events as well so monitor-only setups without a bound lamp still get hints.
    thermal_dimming = any(
        c.role is ActuatorRole.GROW_LIGHT and c.reason_key == "thermal_light_dimming" for c in cmds
    ) or any(ev.code == "high_temperature_dimming" for ev in result.safety_events)
    if not (
        thermal_dimming and hctx.temp_err >= CLIMATE_TEMP_ERR_TRIGGER_C and hctx.cooling_unhandled
    ):
        return None
    return _CandidateHint(
        code="raise_light",
        severity="warning",
        target_zone=ZoneKind.GROWBOX,
        error_metric=hctx.temp_err,
        improvement_threshold=_IMPROVE_TEMP_C,
    )


def _evaluate_window_and_climate_candidates(
    snapshot: TickSnapshot,
    result: TickResult,
    *,
    capacity_map: Mapping[str, CapacityState],
    room_assist_active_roles: frozenset[ActuatorRole],
    room_vent_boost_axis: str | None,
) -> dict[ActionHintCode, _CandidateHint]:
    """Evaluate climate, window, light-height, and tent-door action-hint preconditions."""
    hctx = _build_climate_hint_context(
        snapshot,
        result,
        capacity_map=capacity_map,
        room_assist_active_roles=room_assist_active_roles,
        room_vent_boost_axis=room_vent_boost_axis,
    )
    if hctx is None:
        return {}

    candidates: dict[ActionHintCode, _CandidateHint] = {}
    for maybe in (
        _maybe_open_window_dry_candidate(hctx),
        _maybe_open_window_cool_candidate(hctx),
        _maybe_close_window_heat_candidate(hctx),
        _maybe_raise_light_candidate(hctx, result),
    ):
        if maybe is not None:
            candidates[maybe.code] = maybe

    _maybe_add_tent_door_candidate(
        candidates,
        snapshot=snapshot,
        result=result,
        hctx=hctx,
        capacity_map=capacity_map,
    )
    return candidates


def _is_tent_door_dark_blocked(snapshot: TickSnapshot, result: TickResult) -> bool:
    """Return True when flowering dark-period guard forbids opening the tent door."""
    targets = snapshot.targets
    if not targets.dark_period_light_leak_guard:
        return False
    if not result.is_lights_on or result.status is ControllerStatus.PRE_DARK_PURGE:
        return True
    # Also block during pre-dark purge when Advisor mode or a P1/P2 status masks PRE_DARK_PURGE.
    cfg = snapshot.config
    photo_win, _, _, _ = evaluate_effective_photoperiod(
        local_time=snapshot.local_time,
        base_lights_on_time=result.completed_lights_on_time or cfg.lights_on_time,
        shift=result.counters.lights_on_shift,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
        local_dt=snapshot.local_dt,
        now_utc=snapshot.now_utc,
    )
    return photo_win.is_lights_on == result.is_lights_on and photo_win.in_pre_dark_purge


def _maybe_add_tent_door_candidate(
    candidates: dict[ActionHintCode, _CandidateHint],
    *,
    snapshot: TickSnapshot,
    result: TickResult,
    hctx: _ClimateHintContext,
    capacity_map: Mapping[str, CapacityState],
) -> None:
    """Add low-priority open-tent-door hint when room air helps and dark guard is inactive."""
    # Never suggest opening the tent door during guarded flowering dark periods or pre-dark purge.
    if _is_tent_door_dark_blocked(snapshot, result):
        return
    if (
        snapshot.growbox.contact_open
        or "open_window_cool" in candidates
        or "open_window_dry" in candidates
        or snapshot.lung_room is None
        or snapshot.lung_room.temperature_c is None
    ):
        return

    cmds = result.planned_commands or result.commands
    has_exhaust = any(
        c.role is ActuatorRole.EXHAUST_FAN
        and not (
            (act := _lookup_actuator(c, act_by_key=hctx.act_by_key, act_by_id=hctx.act_by_id))
            is not None
            and _is_actuator_excluded(act, hctx.now_u)
        )
        for c in cmds
    )
    exhaust_sat_s = result.counters.climate_loop.exhaust_saturated_seconds
    exhaust_constrained = (
        not has_exhaust
        or capacity_map.get(ActuatorRole.EXHAUST_FAN.value) in ("at_capacity", "user_limited")
        or (
            math.isfinite(exhaust_sat_s)
            and exhaust_sat_s >= DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS
        )
    )
    if not exhaust_constrained:
        return

    room_feas = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.LUNG_ROOM,
        source_temp_c=snapshot.lung_room.temperature_c,
        source_rh_pct=snapshot.lung_room.relative_humidity_pct,
        target_zone=ZoneKind.GROWBOX,
        target_temp_c=hctx.air_temp_c,
        target_rh_pct=hctx.relative_humidity_pct,
    )
    if (
        hctx.temp_err >= _DOOR_TEMP_ERR_TRIGGER_C
        and hctx.cooling_unhandled
        and room_feas.temp_axis_known
        and room_feas.can_cool_target
    ):
        temp_delta = round(abs(room_feas.temp_delta_c), 1)
        candidates["open_tent_door_brief"] = _CandidateHint(
            code="open_tent_door_brief",
            severity="info",
            target_zone=ZoneKind.GROWBOX,
            expected_benefit_key="room_temp_delta_c" if temp_delta > 0.0 else None,
            expected_delta=temp_delta if temp_delta > 0.0 else None,
            error_metric=hctx.temp_err,
            improvement_threshold=_IMPROVE_TEMP_C,
        )
    elif (
        hctx.rh_excess >= _DOOR_RH_EXCESS_TRIGGER_PCT
        and hctx.drying_unhandled
        and room_feas.humidity_axis_known
        and room_feas.can_dehumidify_target
    ):
        ah_delta = round(abs(room_feas.absolute_humidity_delta_g_m3), 1)
        candidates["open_tent_door_brief"] = _CandidateHint(
            code="open_tent_door_brief",
            severity="info",
            target_zone=ZoneKind.GROWBOX,
            expected_benefit_key="room_ah_delta_g_m3" if ah_delta > 0.0 else None,
            expected_delta=ah_delta if ah_delta > 0.0 else None,
            error_metric=hctx.rh_excess,
            improvement_threshold=_IMPROVE_RH_PCT,
        )


def _evaluate_equipment_candidates(
    snapshot: TickSnapshot,
    result: TickResult,
) -> tuple[dict[ActionHintCode, _CandidateHint], frozenset[ActionHintCode]]:
    """Evaluate empty/full appliance tank and carbon-filter maintenance hints."""
    candidates: dict[ActionHintCode, _CandidateHint] = {}
    suppressed: set[ActionHintCode] = set()

    tank_roles: list[str] = []
    for ev in result.safety_events:
        if ev.code == "humidifier_tank_empty_or_idle" and "humidifier" not in tank_roles:
            tank_roles.append("humidifier")
        elif ev.code == "dehumidifier_tank_empty_or_idle" and "dehumidifier" not in tank_roles:
            tank_roles.append("dehumidifier")
    if tank_roles:
        # Suppress redundant tank hint when FAULT_EMPTY_TANK is already the primary status
        # (alongside the Tier-1 device_fault alert) while preserving any prior dismissal.
        if result.status is ControllerStatus.FAULT_EMPTY_TANK:
            suppressed.add("refill_or_empty_appliance")
        else:
            target = "both" if len(tank_roles) > 1 else tank_roles[0]
            candidates["refill_or_empty_appliance"] = _CandidateHint(
                code="refill_or_empty_appliance",
                severity="warning",
                target_zone=ZoneKind.GROWBOX,
                detail_target=target,
                persistence_seconds=DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS,
            )

    wear_threshold = CARBON_FILTER_WEAR_RECOMMENDED_HOURS * DEFAULT_ACTION_HINT_FILTER_WEAR_RATIO
    replace_threshold = CARBON_FILTER_WEAR_RECOMMENDED_HOURS * _FILTER_REPLACE_HANDOFF_RATIO
    wear_hours = result.counters.carbon_filter_wear_hours
    # Hand off to the Tier-1 carbon_filter_replace alert at >= 95% wear to avoid duplication.
    if (
        snapshot.config.carbon_filter_installed
        and math.isfinite(wear_hours)
        and wear_threshold <= wear_hours < replace_threshold
    ):
        wear_pct = float(
            max(0, math.floor((wear_hours / CARBON_FILTER_WEAR_RECOMMENDED_HOURS) * 100.0))
        )
        candidates["check_filter"] = _CandidateHint(
            code="check_filter",
            severity="info",
            target_zone=ZoneKind.GROWBOX,
            expected_benefit_key="filter_wear_pct",
            expected_delta=wear_pct,
        )

    return candidates, frozenset(suppressed)


def _evaluate_irrigation_candidate(
    snapshot: TickSnapshot,
    irrigation_zones: Sequence[IrrigationHintZone],
) -> _CandidateHint | None:
    """Evaluate manual-watering hint for locked-out or monitor-only dry zones."""
    if snapshot.targets.phase in (GrowthPhase.DRYING, GrowthPhase.CURING):
        return None
    dry_zones = [z for z in irrigation_zones if z.needs_manual_watering]
    if not dry_zones:
        return None
    names = ", ".join(stripped for z in dry_zones if (stripped := z.name.strip())) or None
    deficits = [
        z.vwc_deficit_pct
        for z in dry_zones
        if math.isfinite(z.vwc_deficit_pct) and z.vwc_deficit_pct > 0.0
    ]
    max_deficit = max(deficits, default=0.0)
    rounded_deficit = round(max_deficit, 1)
    return _CandidateHint(
        code="water_manually",
        severity="warning" if any(z.locked for z in dry_zones) else "info",
        target_zone=ZoneKind.GROWBOX,
        expected_benefit_key="vwc_deficit_pct" if rounded_deficit > 0.0 else None,
        expected_delta=rounded_deficit if rounded_deficit > 0.0 else None,
        detail_target=names,
        error_metric=max_deficit if max_deficit > 0.0 else None,
        improvement_threshold=_IMPROVE_VWC_PCT,
    )


@dataclass(slots=True)
class _HintStateMaps:
    """Mutable working maps assembled while reconciling ``ActionHintState``."""

    pending: dict[str, float]
    snooze: dict[str, datetime]
    dismissed: set[str]
    active_since: dict[str, datetime]
    baseline: dict[str, float]
    counts: dict[str, int]


def _init_unmanaged_state_maps(
    target_hints: ActionHintState,
    *,
    managed_set: frozenset[str],
    now_u: datetime,
) -> _HintStateMaps:
    """Copy and sanitize state for hint codes outside ``managed_set``."""
    snooze: dict[str, datetime] = {}
    for code, until in target_hints.snoozed_until:
        if (
            code not in managed_set
            and (norm := _normalize_snooze_until(until, now_u=now_u)) is not None
        ):
            snooze[code] = norm
    return _HintStateMaps(
        pending={
            k: v
            for k, v in target_hints.pending_seconds
            if k not in managed_set and math.isfinite(v) and v > 0.0
        },
        snooze=snooze,
        dismissed={k for k in target_hints.dismissed_codes if k not in managed_set},
        active_since={
            k: ensure_utc(v) for k, v in target_hints.active_since if k not in managed_set
        },
        baseline={
            k: v
            for k, v in target_hints.baseline_error
            if k not in managed_set and math.isfinite(v)
        },
        counts={
            k: v
            for k, v in target_hints.counts
            if k not in managed_set and is_strict_int(v) and v > 0
        },
    )


def _evaluate_active_hint_window(
    cand: _CandidateHint,
    *,
    now_u: datetime,
    was_active_since: datetime | None,
    prev_baseline: float | None,
) -> tuple[datetime, float | None, datetime | None]:
    """Return ``(next_since, next_baseline, cooldown_until)`` for effectiveness checks."""
    error_metric = strict_finite_float(cand.error_metric)
    rounded_error = round(error_metric, 3) if error_metric is not None else None
    if was_active_since is None:
        return now_u, rounded_error, None

    prev_since_u = ensure_utc(was_active_since)
    baseline = strict_finite_float(prev_baseline)
    elapsed_active = (now_u - prev_since_u).total_seconds()
    # Re-anchor on backward clock steps or when an error metric first becomes available
    # so the 30-min effectiveness window always measures a genuine forward interval.
    if elapsed_active < 0.0:
        return now_u, (baseline if baseline is not None else rounded_error), None
    if baseline is None:
        if rounded_error is not None:
            return now_u, rounded_error, None
        return prev_since_u, None, None
    if (
        error_metric is not None
        and elapsed_active >= DEFAULT_ACTION_HINT_EFFECTIVENESS_WINDOW_SECONDS
    ):
        if (baseline - error_metric) < cand.improvement_threshold:
            cooldown_until = now_u + timedelta(
                seconds=DEFAULT_ACTION_HINT_INEFFECTIVE_COOLDOWN_SECONDS
            )
            return prev_since_u, None, cooldown_until
        # Making progress: roll baseline window forward for the next 30-min check.
        return now_u, rounded_error, None
    return prev_since_u, baseline, None


def _reconcile_missing_candidate(
    code: ActionHintCode,
    *,
    suppressed: bool,
    prev_dismissed: set[str],
    prev_pending_sec: float,
    prev_active_since: datetime | None,
    prev_baseline: float | None,
    safe_dt: float,
    state: _HintStateMaps,
) -> None:
    """Handle one managed hint code whose candidate is absent on this tick."""
    if suppressed:
        # Underlying fault remains active while masked by a higher-level status banner:
        # preserve prior dismissal, pending timer, and active baseline across banner toggles.
        if code in prev_dismissed:
            state.dismissed.add(code)
        if math.isfinite(prev_pending_sec) and prev_pending_sec > 0.0:
            state.pending[code] = min(prev_pending_sec, DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS)
        if prev_active_since is not None:
            state.active_since[code] = ensure_utc(prev_active_since)
        if prev_baseline is not None and math.isfinite(prev_baseline):
            state.baseline[code] = prev_baseline
        return
    # Condition cleared: decay timer at 2x speed and re-arm any prior dismissal.
    decayed, _ = advance_hysteresis_timer(
        prev_pending_sec,
        active=False,
        dt_seconds=safe_dt,
        threshold_seconds=DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
        cap_seconds=DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
    )
    if decayed > 0.0:
        state.pending[code] = decayed


def _reconcile_managed_code(
    code: ActionHintCode,
    *,
    cand: _CandidateHint | None,
    suppressed: bool,
    prev_pending_sec: float,
    prev_snooze_until: datetime | None,
    prev_dismissed: set[str],
    prev_active_since: datetime | None,
    prev_baseline: float | None,
    prev_count: int,
    safe_dt: float,
    now_u: datetime,
    state: _HintStateMaps,
) -> ActionHint | None:
    """Reconcile timers, snoozes, dismissals, and effectiveness for one managed hint code."""
    if is_strict_int(prev_count) and prev_count > 0:
        state.counts[code] = prev_count
    active_snooze = (
        _normalize_snooze_until(prev_snooze_until, now_u=now_u)
        if prev_snooze_until is not None
        else None
    )
    if active_snooze is not None:
        state.snooze[code] = active_snooze

    if cand is None:
        _reconcile_missing_candidate(
            code,
            suppressed=suppressed,
            prev_dismissed=prev_dismissed,
            prev_pending_sec=prev_pending_sec,
            prev_active_since=prev_active_since,
            prev_baseline=prev_baseline,
            safe_dt=safe_dt,
            state=state,
        )
        return None

    if code in prev_dismissed:
        state.dismissed.add(code)
        return None
    if active_snooze is not None:
        return None

    next_sec, reached = advance_hysteresis_timer(
        prev_pending_sec,
        active=True,
        dt_seconds=safe_dt,
        threshold_seconds=cand.persistence_seconds,
        cap_seconds=cand.persistence_seconds,
    )
    if next_sec > 0.0:
        state.pending[code] = next_sec
    if not reached:
        return None

    since, next_baseline, cooldown_until = _evaluate_active_hint_window(
        cand,
        now_u=now_u,
        was_active_since=prev_active_since,
        prev_baseline=prev_baseline,
    )
    if cooldown_until is not None:
        state.snooze[code] = cooldown_until
        state.pending.pop(code, None)
        return None

    if prev_active_since is None:
        state.counts[code] = state.counts.get(code, 0) + 1
    state.active_since[code] = since
    if next_baseline is not None:
        state.baseline[code] = next_baseline

    return ActionHint(
        code=cand.code,
        severity=cand.severity,
        target_zone=cand.target_zone,
        since_utc=since,
        expected_benefit_key=cand.expected_benefit_key,
        expected_delta=cand.expected_delta,
        window_contact_known=cand.window_contact_known,
        detail_target=cand.detail_target,
    )


def _reconcile_hint_codes(
    *,
    managed_codes: Sequence[ActionHintCode],
    candidates: Mapping[ActionHintCode, _CandidateHint],
    suppressed_codes: frozenset[ActionHintCode] = frozenset(),
    prev_counters: PersistentCounters,
    target_counters: PersistentCounters,
    now_utc: datetime,
    dt_seconds: float,
) -> tuple[list[ActionHint], PersistentCounters]:
    """Advance hysteresis timers, dismissals, snoozes, and effectiveness cooldown checks."""
    now_u = ensure_utc(now_utc)
    safe_dt = clamp_finite_float(dt_seconds, minimum=0.0)
    managed_set = frozenset(managed_codes)

    # Preserve state for codes outside managed_set (taken from target_counters so staged
    # irrigation merge preserves climate codes updated earlier in the same tick).
    state = _init_unmanaged_state_maps(
        target_counters.action_hints,
        managed_set=managed_set,
        now_u=now_u,
    )

    # Always read previous tick's baseline for managed_codes from snapshot.counters so
    # post-arbitration re-evaluation within the same tick never double-advances dt_seconds.
    prev_hints = prev_counters.action_hints
    prev_pending = dict(prev_hints.pending_seconds)
    prev_snooze = dict(prev_hints.snoozed_until)
    prev_dismissed = set(prev_hints.dismissed_codes)
    prev_active_since = dict(prev_hints.active_since)
    prev_baseline = dict(prev_hints.baseline_error)
    prev_counts = dict(prev_hints.counts)

    emitted: list[ActionHint] = []
    for code in managed_codes:
        hint = _reconcile_managed_code(
            code,
            cand=candidates.get(code),
            suppressed=code in suppressed_codes,
            prev_pending_sec=prev_pending.get(code, 0.0),
            prev_snooze_until=prev_snooze.get(code),
            prev_dismissed=prev_dismissed,
            prev_active_since=prev_active_since.get(code),
            prev_baseline=prev_baseline.get(code),
            prev_count=prev_counts.get(code, 0),
            safe_dt=safe_dt,
            now_u=now_u,
            state=state,
        )
        if hint is not None:
            emitted.append(hint)

    updated = replace(
        target_counters,
        action_hints=ActionHintState(
            pending_seconds=tuple(sorted((k, v) for k, v in state.pending.items() if v > 0.0)),
            snoozed_until=tuple(sorted(state.snooze.items())),
            dismissed_codes=tuple(sorted(state.dismissed)),
            active_since=tuple(sorted(state.active_since.items())),
            baseline_error=tuple(sorted(state.baseline.items())),
            counts=tuple(sorted((k, v) for k, v in state.counts.items() if v > 0)),
        ),
    )
    return emitted, updated


def compute_action_hints(
    snapshot: TickSnapshot,
    result: TickResult,
    *,
    room_assist_active_roles: frozenset[ActuatorRole] = frozenset(),
    room_vent_boost_axis: str | None = None,
) -> tuple[tuple[ActionHint, ...], PersistentCounters]:
    """Compute advisory live action hints and updated hint persistence counters."""
    dt_seconds = _safe_tick_dt_seconds(snapshot)
    if _is_mode_or_phase_suppressed(snapshot):
        _, updated_counters = _reconcile_hint_codes(
            managed_codes=ACTION_HINT_CODES,
            candidates={},
            prev_counters=snapshot.counters,
            target_counters=result.counters,
            now_utc=snapshot.now_utc,
            dt_seconds=dt_seconds,
        )
        return (), updated_counters
    if _is_temporarily_suppressed(result):
        # Preserve dismissals, pending timers, and active baselines across temporary pauses
        # and P0 emergencies so closing the tent door does not re-trigger dismissed hints.
        return (), _freeze_hint_counters(snapshot.counters, result.counters)

    capacity_map = dict(result.capacity_states)
    candidates: dict[ActionHintCode, _CandidateHint] = {}
    candidates.update(
        _evaluate_window_and_climate_candidates(
            snapshot,
            result,
            capacity_map=capacity_map,
            room_assist_active_roles=room_assist_active_roles,
            room_vent_boost_axis=room_vent_boost_axis,
        )
    )
    equipment_candidates, suppressed_codes = _evaluate_equipment_candidates(snapshot, result)
    candidates.update(equipment_candidates)
    if (advisory := result.heat_wave_advisory) is not None:
        candidates["prepare_heat_wave"] = _CandidateHint(
            code="prepare_heat_wave",
            severity=advisory.severity,
            target_zone=ZoneKind.OUTDOOR,
            persistence_seconds=0.0,
            error_metric=None,
            improvement_threshold=0.0,
        )

    emitted, updated_counters = _reconcile_hint_codes(
        managed_codes=ACTION_HINT_CODES,
        candidates=candidates,
        suppressed_codes=suppressed_codes,
        prev_counters=snapshot.counters,
        target_counters=result.counters,
        now_utc=snapshot.now_utc,
        dt_seconds=dt_seconds,
    )
    emitted.sort(key=_hint_sort_key)
    return tuple(emitted), updated_counters


def apply_irrigation_action_hints(
    snapshot: TickSnapshot,
    result: TickResult,
    irrigation_zones: Sequence[IrrigationHintZone],
) -> TickResult:
    """Merge live irrigation-zone manual-watering hints into ``result`` idempotently."""
    if _is_temporarily_suppressed(result):
        frozen_counters = _freeze_hint_counters(snapshot.counters, result.counters)
        stripped = tuple(h for h in result.action_hints if h.code != "water_manually")
        if stripped == result.action_hints and frozen_counters == result.counters:
            return result
        return replace(result, action_hints=stripped, counters=frozen_counters)

    dt_seconds = _safe_tick_dt_seconds(snapshot)
    candidates: dict[ActionHintCode, _CandidateHint] = {}
    if not _is_mode_or_phase_suppressed(snapshot):
        if (irr_cand := _evaluate_irrigation_candidate(snapshot, irrigation_zones)) is not None:
            candidates["water_manually"] = irr_cand

    emitted_irr, updated_counters = _reconcile_hint_codes(
        managed_codes=("water_manually",),
        candidates=candidates,
        prev_counters=snapshot.counters,
        target_counters=result.counters,
        now_utc=snapshot.now_utc,
        dt_seconds=dt_seconds,
    )
    merged_hints = [h for h in result.action_hints if h.code != "water_manually"]
    merged_hints.extend(emitted_irr)
    merged_hints.sort(key=_hint_sort_key)
    merged_tuple = tuple(merged_hints)
    if merged_tuple == result.action_hints and updated_counters == result.counters:
        return result
    return replace(result, action_hints=merged_tuple, counters=updated_counters)


def apply_action_hint_snooze(
    counters: PersistentCounters,
    *,
    code: str,
    now_utc: datetime,
    snooze_minutes: int = DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    dismiss: bool = False,
) -> PersistentCounters:
    """Snooze or dismiss a live action hint code in ``PersistentCounters``."""
    if code not in ACTION_HINT_CODE_SET:
        msg = f"Unknown action hint code '{code}'"
        raise ValueError(msg)

    now_u = ensure_utc(now_utc)
    hints = counters.action_hints
    pending_map = {
        k: v for k, v in hints.pending_seconds if k != code and math.isfinite(v) and v > 0.0
    }
    active_since_map = {k: ensure_utc(v) for k, v in hints.active_since if k != code}
    baseline_map = {k: v for k, v in hints.baseline_error if k != code and math.isfinite(v)}
    snooze_map: dict[str, datetime] = {}
    for k, v in hints.snoozed_until:
        if (norm := _normalize_snooze_until(v, now_u=now_u)) is not None:
            snooze_map[k] = norm
    dismissed_set = set(hints.dismissed_codes)

    if dismiss:
        dismissed_set.add(code)
        snooze_map.pop(code, None)
    else:
        clamped_min = _sanitize_snooze_minutes(snooze_minutes)
        snooze_map[code] = now_u + timedelta(minutes=clamped_min)
        dismissed_set.discard(code)

    return replace(
        counters,
        action_hints=replace(
            hints,
            pending_seconds=tuple(sorted(pending_map.items())),
            snoozed_until=tuple(sorted(snooze_map.items())),
            dismissed_codes=tuple(sorted(dismissed_set)),
            active_since=tuple(sorted(active_since_map.items())),
            baseline_error=tuple(sorted(baseline_map.items())),
        ),
    )


def count_climate_action_hints(action_hint_counts: Sequence[tuple[str, int]]) -> int:
    """Return total per-run trigger count of manual climate window/door action hints."""
    total = 0
    for code, count in action_hint_counts:
        if code not in _CLIMATE_ACTION_HINT_CODES:
            continue
        if is_strict_int(count):
            total += max(0, count)
        elif is_finite_number(count):
            total += max(0, int(count))
    return total
