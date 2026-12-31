"""Domain-level Multi-Tent Lung-Room Arbiter (`engine/arbiter.py`, ADR-1 & ADR-2)."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Final

from ..coercion import clamp_finite_float, clamp_pct, strict_finite_float
from ..const import (
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MIN_CYCLE_OFF_SECONDS,
    DEFAULT_MIN_CYCLE_ON_SECONDS,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
)
from .arbiter_commands import (
    ARBITER_CLIMATE_ASSIST_VENT_REASONS as ARBITER_CLIMATE_ASSIST_VENT_REASONS,
)
from .arbiter_commands import (
    ARBITER_REASON_BALANCED_COOL_HUMIDIFY as ARBITER_REASON_BALANCED_COOL_HUMIDIFY,
)
from .arbiter_commands import (
    ARBITER_REASON_QUIET_HOURS_CAP as ARBITER_REASON_QUIET_HOURS_CAP,
)
from .arbiter_commands import (
    ARBITER_REASON_QUIET_HOURS_PAUSED as ARBITER_REASON_QUIET_HOURS_PAUSED,
)
from .arbiter_commands import (
    ARBITER_REASON_VENT_BOOST as ARBITER_REASON_VENT_BOOST,
)
from .arbiter_commands import (
    PHASE_SENSITIVITY_RANK,
    axis_demand_rank,
    build_fire_shutdown_commands,
    build_moisture_commands,
    build_shading_commands,
    build_thermal_commands,
    build_ventilation_commands,
    build_window_open_commands,
)
from .cycle_guards import REASON_MIN_OFF_CYCLE_GUARD
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    LungRoomDemand,
    LungRoomStatus,
    PriorityTier,
    deduplicate_commands,
)

__all__ = [
    "ARBITER_CLIMATE_ASSIST_VENT_REASONS",
    "ARBITER_REASON_BALANCED_COOL_HUMIDIFY",
    "ARBITER_REASON_QUIET_HOURS_CAP",
    "ARBITER_REASON_QUIET_HOURS_PAUSED",
    "ARBITER_REASON_VENT_BOOST",
    "LungRoomArbitrationResult",
    "SharedLungRoomTargets",
    "arbitrate_lung_room",
]

_THERMAL_ERROR_TIEBREAK_MIN_DIFF_C: Final = 0.5


@dataclass(frozen=True, slots=True)
class SharedLungRoomTargets:
    """Entity IDs of shared conditioning hardware inside one physical Lung Room."""

    ventilation_id: str | None = None
    dehumidifier_id: str | None = None
    humidifier_id: str | None = None
    cooler_id: str | None = None
    heater_id: str | None = None
    shading_cover_ids: tuple[str, ...] = ()
    has_separate_extract_fan: bool = False
    odor_negative_pressure_enabled: bool = False
    odor_negative_pressure_offset_pct: float = DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT


@dataclass(frozen=True, slots=True)
class LungRoomArbitrationResult:
    """Resolved conflict-free command set for a Lung Room shared by 1..N growboxes."""

    all_standby: bool
    winning_growbox_id: str | None
    winning_priority: PriorityTier
    effective_max_room_rh_pct: float
    window_open_paused: bool
    transient_ventilation_throttled: bool
    commands: tuple[ActuatorCommand, ...]
    status: LungRoomStatus = LungRoomStatus.STANDBY
    quiet_hours_active: bool = False
    pre_cooling_active: bool = False
    pre_cooling_offset_c: float = 0.0
    pre_cooling_target_temp_c: float | None = None
    pre_cooling_base_temp_c: float | None = None
    moisture_winner_id: str | None = None
    thermal_winner_id: str | None = None
    ventilation_winner_id: str | None = None


@dataclass(frozen=True, slots=True)
class _QuietPolicy:
    """Aggregated quiet-hours state across active growboxes."""

    quiet_active: bool
    quiet_pause_appliances: bool
    effective_quiet_max_vent: float | None


@dataclass(frozen=True, slots=True)
class _AxisIntent:
    """Resolved competing moisture and thermal demands after quiet-hours pausing."""

    room_mold_breach: bool
    dehum_demands: list[LungRoomDemand]
    hum_demands: list[LungRoomDemand]
    cool_demands: list[LungRoomDemand]
    heat_demands: list[LungRoomDemand]
    run_dehum: bool
    run_hum: bool
    moisture_prio: PriorityTier
    run_cool: bool
    run_heat: bool
    dehum_quiet_paused: bool
    hum_quiet_paused: bool
    cool_quiet_paused: bool
    heat_quiet_paused: bool


@dataclass(frozen=True, slots=True)
class _EffectiveApplianceRuns:
    """Effective appliance run flags observed after shared-entity command deduplication."""

    run_dehum: bool
    run_hum: bool
    run_cool: bool
    run_heat: bool
    hum_in_min_off_guard: bool


@dataclass(frozen=True, slots=True)
class _PreCoolSummary:
    """Summarized dynamic pre-cooling state for telemetry."""

    active: bool
    offset_c: float
    target_temp_c: float | None
    base_temp_c: float | None


def _safe_thermal_error(demand: LungRoomDemand) -> float:
    """Return finite non-negative temperature deviation for deterministic thermal tie-breaking."""
    return clamp_finite_float(demand.thermal_error_c, minimum=0.0)


def _effective_dehum_priority(demand: LungRoomDemand) -> PriorityTier:
    """Elevate dehumidification priority to at least P1 during an active room mold breach."""
    if demand.room_mold_breach:
        return min(demand.moisture_priority, PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return demand.moisture_priority


def _demand_rank(demand: LungRoomDemand) -> tuple[int, int]:
    return axis_demand_rank(demand, demand.priority)


def _resolve_opposing_demands(
    primary: Sequence[LungRoomDemand],
    secondary: Sequence[LungRoomDemand],
    default_priority: PriorityTier,
    *,
    priority_of: Callable[[LungRoomDemand], PriorityTier],
) -> tuple[bool, bool, PriorityTier]:
    """Resolve mutually exclusive competing demands by axis priority and phase sensitivity."""
    if primary and secondary:
        # Inputs are pre-sorted by axis rank; ties favor primary (dehum/cool) as the safer side.
        p_prio = priority_of(primary[0])
        s_prio = priority_of(secondary[0])
        if axis_demand_rank(primary[0], p_prio) <= axis_demand_rank(secondary[0], s_prio):
            return True, False, p_prio
        return False, True, s_prio
    if primary:
        return True, False, priority_of(primary[0])
    if secondary:
        return False, True, priority_of(secondary[0])
    return False, False, default_priority


def _resolve_thermal_demands(
    cool_demands: Sequence[LungRoomDemand],
    heat_demands: Sequence[LungRoomDemand],
    default_priority: PriorityTier,
) -> tuple[bool, bool, PriorityTier]:
    """Resolve opposing cool vs heat demands with strict tier precedence & same-tier error magnitude."""
    if cool_demands and heat_demands:
        cool_prio = cool_demands[0].thermal_priority
        heat_prio = heat_demands[0].thermal_priority
        if int(cool_prio) != int(heat_prio):
            return (
                (True, False, cool_prio)
                if int(cool_prio) < int(heat_prio)
                else (False, True, heat_prio)
            )
        # Within identical PriorityTier, let a substantially larger temperature deviation win.
        cool_err = max(
            _safe_thermal_error(d) for d in cool_demands if d.thermal_priority is cool_prio
        )
        heat_err = max(
            _safe_thermal_error(d) for d in heat_demands if d.thermal_priority is heat_prio
        )
        if abs(cool_err - heat_err) >= _THERMAL_ERROR_TIEBREAK_MIN_DIFF_C:
            return (True, False, cool_prio) if cool_err >= heat_err else (False, True, heat_prio)
        if axis_demand_rank(cool_demands[0], cool_prio) <= axis_demand_rank(
            heat_demands[0], heat_prio
        ):
            return True, False, cool_prio
        return False, True, heat_prio
    return _resolve_opposing_demands(
        cool_demands,
        heat_demands,
        default_priority,
        priority_of=lambda d: d.thermal_priority,
    )


def _select_thermal_winner(demands: Sequence[LungRoomDemand]) -> LungRoomDemand:
    """Return the driving demand on one thermal side (priority, then error magnitude, then phase)."""
    return min(
        demands,
        key=lambda d: (
            int(d.thermal_priority),
            -_safe_thermal_error(d),
            PHASE_SENSITIVITY_RANK[d.phase],
            d.growbox_id,
        ),
    )


def _apply_quiet_pause(
    run: bool,
    demands: Sequence[LungRoomDemand],
    *,
    quiet_pause_appliances: bool,
    is_p1: Callable[[LungRoomDemand], bool],
) -> tuple[bool, bool]:
    """Pause a P2–P4 appliance run during quiet hours unless a P0/P1 demand overrides it."""
    if quiet_pause_appliances and run and not any(is_p1(d) for d in demands):
        return False, True
    return run, False


def _resolve_quiet_policy(active: Sequence[LungRoomDemand]) -> _QuietPolicy:
    """Aggregate quiet-hours activation, appliance pause, and strictest ventilation cap."""
    quiet_demands = [d for d in active if d.quiet_hours_active]
    return _QuietPolicy(
        quiet_active=bool(quiet_demands),
        quiet_pause_appliances=any(d.quiet_pause_appliances for d in quiet_demands),
        effective_quiet_max_vent=(
            min(
                clamp_pct(
                    d.quiet_max_room_ventilation_pct,
                    default=DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
                )
                for d in quiet_demands
            )
            if quiet_demands
            else None
        ),
    )


def _resolve_axis_intents(active: Sequence[LungRoomDemand], quiet: _QuietPolicy) -> _AxisIntent:
    """Resolve moisture and thermal axis winners and apply quiet-hours appliance pausing."""
    room_mold_breach = any(d.room_mold_breach for d in active)
    dehum_demands = sorted(
        (d for d in active if d.request_dehumidify),
        key=lambda d: (*axis_demand_rank(d, _effective_dehum_priority(d)), d.growbox_id),
    )
    # Never humidify a Lung Room that is breaching its P1 mold ceiling, even if a direct
    # caller omitted request_dehumidify alongside room_mold_breach.
    hum_demands = (
        []
        if room_mold_breach
        else sorted(
            (d for d in active if d.request_humidify),
            key=lambda d: (*axis_demand_rank(d, d.moisture_priority), d.growbox_id),
        )
    )
    # hum_demands is empty whenever room_mold_breach is True, so _effective_dehum_priority
    # only elevates dehumidification demands to P1 without altering humidification tiers.
    run_dehum, run_hum, moisture_prio = _resolve_opposing_demands(
        dehum_demands,
        hum_demands,
        PriorityTier.P3_AGRONOMIC_TARGET,
        priority_of=_effective_dehum_priority,
    )

    cool_demands = sorted(
        (d for d in active if d.request_cool),
        key=lambda d: (*axis_demand_rank(d, d.thermal_priority), d.growbox_id),
    )
    heat_demands = sorted(
        (d for d in active if d.request_heat),
        key=lambda d: (*axis_demand_rank(d, d.thermal_priority), d.growbox_id),
    )
    run_cool, run_heat, _ = _resolve_thermal_demands(
        cool_demands, heat_demands, PriorityTier.P3_AGRONOMIC_TARGET
    )

    # Quiet hours only pause P2-P4 appliance runs; P0/P1 safety on that specific axis runs.
    run_dehum, dehum_quiet_paused = _apply_quiet_pause(
        run_dehum,
        dehum_demands,
        quiet_pause_appliances=quiet.quiet_pause_appliances,
        is_p1=lambda d: _effective_dehum_priority(d).outranks_or_equals(
            PriorityTier.P1_CROP_AND_MOLD_GUARD
        ),
    )
    run_hum, hum_quiet_paused = _apply_quiet_pause(
        run_hum,
        hum_demands,
        quiet_pause_appliances=quiet.quiet_pause_appliances,
        is_p1=lambda d: d.moisture_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD),
    )
    run_cool, cool_quiet_paused = _apply_quiet_pause(
        run_cool,
        cool_demands,
        quiet_pause_appliances=quiet.quiet_pause_appliances,
        is_p1=lambda d: d.thermal_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD),
    )
    run_heat, heat_quiet_paused = _apply_quiet_pause(
        run_heat,
        heat_demands,
        quiet_pause_appliances=quiet.quiet_pause_appliances,
        is_p1=lambda d: d.thermal_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD),
    )
    return _AxisIntent(
        room_mold_breach=room_mold_breach,
        dehum_demands=dehum_demands,
        hum_demands=hum_demands,
        cool_demands=cool_demands,
        heat_demands=heat_demands,
        run_dehum=run_dehum,
        run_hum=run_hum,
        moisture_prio=moisture_prio,
        run_cool=run_cool,
        run_heat=run_heat,
        dehum_quiet_paused=dehum_quiet_paused,
        hum_quiet_paused=hum_quiet_paused,
        cool_quiet_paused=cool_quiet_paused,
        heat_quiet_paused=heat_quiet_paused,
    )


def _resolve_effective_appliance_runs(
    appliance_cmds: Sequence[ActuatorCommand],
) -> _EffectiveApplianceRuns:
    """Summarize actual ON states and humidifier min-off guard after command deduplication."""
    return _EffectiveApplianceRuns(
        run_dehum=any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in appliance_cmds),
        run_hum=any(c.role is ActuatorRole.HUMIDIFIER and c.turn_on for c in appliance_cmds),
        run_cool=any(c.role is ActuatorRole.COOLER and c.turn_on for c in appliance_cmds),
        run_heat=any(c.role is ActuatorRole.HEATER and c.turn_on for c in appliance_cmds),
        # Keep KWL humidification throttling active across brief min-off cycle-guard pauses so
        # room moisture is not vented right before the humidifier restarts.
        hum_in_min_off_guard=any(
            c.role is ActuatorRole.HUMIDIFIER
            and not c.turn_on
            and c.reason_key == REASON_MIN_OFF_CYCLE_GUARD
            for c in appliance_cmds
        ),
    )


def _summarize_pre_cooling(
    cool_demands: Sequence[LungRoomDemand],
    appliance_cmds: Sequence[ActuatorCommand],
    *,
    run_cool: bool,
    eff_run_cool: bool,
) -> _PreCoolSummary:
    """Build dynamic pre-cooling telemetry summary from active cool demands and commands."""
    cool_cmd_target = next(
        (c.level_pct for c in appliance_cmds if c.role is ActuatorRole.COOLER and c.turn_on),
        None,
    )
    pre_cool_entries = [
        (d, offset)
        for d in cool_demands
        if (offset := strict_finite_float(d.pre_cooling_offset_c)) is not None and offset > 0.0
    ]
    pre_cool_active = run_cool and eff_run_cool and bool(pre_cool_entries)
    if not pre_cool_active:
        return _PreCoolSummary(active=False, offset_c=0.0, target_temp_c=None, base_temp_c=None)
    pre_cool_bases = [
        base
        for d, _ in pre_cool_entries
        if (base := strict_finite_float(d.base_cool_room_temp_c)) is not None
    ]
    return _PreCoolSummary(
        active=True,
        offset_c=round(max(offset for _, offset in pre_cool_entries), 3),
        target_temp_c=cool_cmd_target,
        base_temp_c=min(pre_cool_bases) if pre_cool_bases else None,
    )


def _resolve_lung_room_status(
    targets: SharedLungRoomTargets,
    *,
    room_mold_breach: bool,
    run_dehum: bool,
    run_hum: bool,
    run_cool: bool,
    run_heat: bool,
    throttled: bool,
    vent_boost_active: bool,
) -> LungRoomStatus:
    """Resolve discrete Lung-Room headline ENUM status."""
    if room_mold_breach:
        return LungRoomStatus.MOLD_GUARD
    if run_dehum and targets.dehumidifier_id is not None:
        return LungRoomStatus.DEHUMIDIFYING
    if run_hum and targets.humidifier_id is not None:
        return LungRoomStatus.HUMIDIFYING
    if run_cool and targets.cooler_id is not None:
        return LungRoomStatus.COOLING
    if run_heat and targets.heater_id is not None:
        return LungRoomStatus.HEATING
    if throttled:
        return LungRoomStatus.VENTILATION_THROTTLED
    if vent_boost_active:
        return LungRoomStatus.VENTILATION_BOOST
    return LungRoomStatus.IDLE


def _has_active_room_request(demand: LungRoomDemand) -> bool:
    return (
        demand.room_mold_breach
        or demand.request_dehumidify
        or demand.request_humidify
        or demand.request_cool
        or demand.request_heat
        or demand.request_co2_ventilation
    )


def _resolve_winning_growbox(
    *,
    room_status: LungRoomStatus,
    ranked: Sequence[LungRoomDemand],
    leader: LungRoomDemand,
    mold_winner: LungRoomDemand | None,
    moisture_winner: LungRoomDemand | None,
    thermal_winner: LungRoomDemand | None,
    vent_winner: LungRoomDemand | None,
) -> tuple[str, PriorityTier]:
    """Resolve the headline driving growbox and priority matching ``room_status``."""
    if room_status is LungRoomStatus.MOLD_GUARD and mold_winner is not None:
        return mold_winner.growbox_id, min(
            mold_winner.priority, PriorityTier.P1_CROP_AND_MOLD_GUARD
        )
    if (
        room_status in (LungRoomStatus.DEHUMIDIFYING, LungRoomStatus.HUMIDIFYING)
        and moisture_winner is not None
    ):
        return moisture_winner.growbox_id, moisture_winner.moisture_priority
    if (
        room_status in (LungRoomStatus.COOLING, LungRoomStatus.HEATING)
        and thermal_winner is not None
    ):
        return thermal_winner.growbox_id, thermal_winner.thermal_priority
    if room_status is LungRoomStatus.VENTILATION_THROTTLED and vent_winner is not None:
        return vent_winner.growbox_id, vent_winner.moisture_priority
    if room_status is LungRoomStatus.VENTILATION_BOOST and vent_winner is not None:
        return vent_winner.growbox_id, vent_winner.ventilation_priority
    # Never report an idle box as winning while another participating box holds an active demand.
    first_demanding = next((d for d in ranked if _has_active_room_request(d)), None)
    chosen = first_demanding if first_demanding is not None else leader
    return chosen.growbox_id, chosen.priority


def _build_fire_shutdown_result(
    demands: Sequence[LungRoomDemand],
    active: Sequence[LungRoomDemand],
    fire_demands: Sequence[LungRoomDemand],
    targets: SharedLungRoomTargets,
    *,
    effective_max_rh: float,
    window_open: bool,
    quiet_any_active: bool,
) -> LungRoomArbitrationResult:
    """Build the P0 emergency fire-shutdown arbitration result."""
    winner_pool = fire_demands or active or list(demands)
    fire_winner_id = (
        sorted(winner_pool, key=lambda d: (*_demand_rank(d), d.growbox_id))[0].growbox_id
        if winner_pool
        else None
    )
    return LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id=fire_winner_id,
        winning_priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        effective_max_room_rh_pct=effective_max_rh,
        window_open_paused=window_open,
        transient_ventilation_throttled=False,
        quiet_hours_active=quiet_any_active,
        commands=build_fire_shutdown_commands(targets),
        status=LungRoomStatus.EMERGENCY_FIRE_SHUTDOWN,
    )


@dataclass(frozen=True, slots=True)
class _ActiveRoomCommands:
    """Bundled appliance, ventilation, and shading command dispatch outcomes."""

    appliance_cmds: tuple[ActuatorCommand, ...]
    eff: _EffectiveApplianceRuns
    vent_cmds: list[ActuatorCommand]
    shading_cmds: list[ActuatorCommand]
    throttled: bool
    vent_boost_active: bool
    vent_winner: LungRoomDemand | None


def _build_active_room_commands(
    *,
    targets: SharedLungRoomTargets,
    active: Sequence[LungRoomDemand],
    ranked: Sequence[LungRoomDemand],
    intent: _AxisIntent,
    quiet: _QuietPolicy,
    effective_max_rh: float,
    actuator_states: Mapping[str, ActuatorStateSnapshot] | None,
    now_utc: datetime | None,
    min_cycle_on_seconds: float,
    min_cycle_off_seconds: float,
) -> _ActiveRoomCommands:
    """Build deduplicated appliance commands, KWL ventilation commands, and shading commands."""
    moisture_cmds = build_moisture_commands(
        targets,
        intent.dehum_demands,
        intent.hum_demands,
        effective_max_rh=effective_max_rh,
        room_mold_breach=intent.room_mold_breach,
        run_dehum=intent.run_dehum,
        run_hum=intent.run_hum,
        moisture_prio=intent.moisture_prio,
        dehum_quiet_paused=intent.dehum_quiet_paused,
        hum_quiet_paused=intent.hum_quiet_paused,
        actuator_states=actuator_states,
        now_utc=now_utc,
        min_on_s=min_cycle_on_seconds,
        min_off_s=min_cycle_off_seconds,
    )
    thermal_cmds = build_thermal_commands(
        targets,
        active,
        intent.cool_demands,
        intent.heat_demands,
        run_cool=intent.run_cool,
        run_heat=intent.run_heat,
        cool_quiet_paused=intent.cool_quiet_paused,
        heat_quiet_paused=intent.heat_quiet_paused,
        actuator_states=actuator_states,
        now_utc=now_utc,
        min_on_s=min_cycle_on_seconds,
        min_off_s=min_cycle_off_seconds,
    )
    # Deduplicate shared combo entities before resolving status, winners, and ventilation so
    # losing commands dropped on a multi-role climate entity never misreport room status.
    appliance_cmds = deduplicate_commands((*moisture_cmds, *thermal_cmds))
    eff = _resolve_effective_appliance_runs(appliance_cmds)
    vent_cmds, throttled, vent_boost_active, vent_winner = build_ventilation_commands(
        targets,
        active,
        ranked,
        intent.hum_demands,
        run_dehum=eff.run_dehum if targets.dehumidifier_id is not None else intent.run_dehum,
        run_hum=(
            (eff.run_hum or eff.hum_in_min_off_guard)
            if targets.humidifier_id is not None
            else intent.run_hum
        ),
        run_cool=eff.run_cool if targets.cooler_id is not None else intent.run_cool,
        run_heat=eff.run_heat if targets.heater_id is not None else intent.run_heat,
        moisture_prio=intent.moisture_prio,
        quiet_active=quiet.quiet_active,
        effective_quiet_max_vent=quiet.effective_quiet_max_vent,
    )
    shading_cmds = build_shading_commands(
        targets,
        intent.cool_demands,
        run_cool=intent.run_cool,
        quiet_active=quiet.quiet_active,
    )
    return _ActiveRoomCommands(
        appliance_cmds=appliance_cmds,
        eff=eff,
        vent_cmds=vent_cmds,
        shading_cmds=shading_cmds,
        throttled=throttled,
        vent_boost_active=vent_boost_active,
        vent_winner=vent_winner,
    )


def _build_decision_result(
    *,
    targets: SharedLungRoomTargets,
    ranked: Sequence[LungRoomDemand],
    leader: LungRoomDemand,
    intent: _AxisIntent,
    quiet: _QuietPolicy,
    effective_max_rh: float,
    active_cmds: _ActiveRoomCommands,
) -> LungRoomArbitrationResult:
    """Resolve room status, axis winners, pre-cooling telemetry, and final result."""
    eff = active_cmds.eff
    room_status = _resolve_lung_room_status(
        targets,
        room_mold_breach=intent.room_mold_breach,
        run_dehum=eff.run_dehum,
        run_hum=eff.run_hum,
        run_cool=eff.run_cool,
        run_heat=eff.run_heat,
        throttled=active_cmds.throttled,
        vent_boost_active=active_cmds.vent_boost_active,
    )
    moisture_winner: LungRoomDemand | None = (
        intent.dehum_demands[0]
        if (eff.run_dehum and intent.dehum_demands)
        else (intent.hum_demands[0] if (eff.run_hum and intent.hum_demands) else None)
    )
    thermal_winner: LungRoomDemand | None = (
        _select_thermal_winner(intent.cool_demands)
        if (eff.run_cool and intent.cool_demands)
        else (
            _select_thermal_winner(intent.heat_demands)
            if (eff.run_heat and intent.heat_demands)
            else None
        )
    )
    mold_winner = next((d for d in ranked if d.room_mold_breach), None)
    winning_growbox_id, winning_priority = _resolve_winning_growbox(
        room_status=room_status,
        ranked=ranked,
        leader=leader,
        mold_winner=mold_winner,
        moisture_winner=moisture_winner,
        thermal_winner=thermal_winner,
        vent_winner=active_cmds.vent_winner,
    )
    pre_cool = _summarize_pre_cooling(
        intent.cool_demands,
        active_cmds.appliance_cmds,
        run_cool=intent.run_cool,
        eff_run_cool=eff.run_cool,
    )
    return LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id=winning_growbox_id,
        winning_priority=winning_priority,
        effective_max_room_rh_pct=effective_max_rh,
        window_open_paused=False,
        transient_ventilation_throttled=active_cmds.throttled,
        commands=deduplicate_commands(
            (*active_cmds.appliance_cmds, *active_cmds.vent_cmds, *active_cmds.shading_cmds)
        ),
        status=room_status,
        quiet_hours_active=quiet.quiet_active,
        pre_cooling_active=pre_cool.active,
        pre_cooling_offset_c=pre_cool.offset_c,
        pre_cooling_target_temp_c=pre_cool.target_temp_c,
        pre_cooling_base_temp_c=pre_cool.base_temp_c,
        moisture_winner_id=moisture_winner.growbox_id if moisture_winner is not None else None,
        thermal_winner_id=thermal_winner.growbox_id if thermal_winner is not None else None,
        ventilation_winner_id=(
            active_cmds.vent_winner.growbox_id if active_cmds.vent_winner is not None else None
        ),
    )


def arbitrate_lung_room(
    demands: Sequence[LungRoomDemand],
    targets: SharedLungRoomTargets,
    *,
    actuator_states: Mapping[str, ActuatorStateSnapshot] | None = None,
    now_utc: datetime | None = None,
    min_cycle_on_seconds: float = DEFAULT_MIN_CYCLE_ON_SECONDS,
    min_cycle_off_seconds: float = DEFAULT_MIN_CYCLE_OFF_SECONDS,
    fire_shutdown_active: bool = False,
) -> LungRoomArbitrationResult:
    """Arbitrate competing Lung-Room requests from ``1..N`` growboxes deterministically.

    Rules (ADR-1 & ADR-2):
    - Window-open pause and the strictest ``max_room_rh_pct`` mold ceiling apply globally.
    - Only active-control (``AUTOPILOT`` / ``MANUAL``) demands emit live hardware
      commands; ``ADVISOR`` / ``STANDBY`` tents never hijack shared room hardware.
    - When all participating growboxes are in ``STANDBY`` (or no active-control tent
      remains), ``all_standby=True`` signals the domain coordinator to release or
      restore the room's standby baseline preset.
    - When *Tent A (Seedling/Veg)* wants humidification while *Tent B (Late Flower /
      Drying)* needs dehumidification, the higher-priority / mold-sensitive stage wins,
      preventing conflicting humidify + dehumidify activation.
    """
    active = [d for d in demands if d.operating_mode.is_active_control]
    # Fall back to all demands when standby so telemetry still reports strictest RH/quiet limits;
    # window_open always spans all demands because a shared room window affects every tent.
    rh_source = active if active else demands
    effective_max_rh = (
        min(clamp_pct(d.max_room_rh_pct, default=DEFAULT_LUNG_ROOM_MAX_RH_PCT) for d in rh_source)
        if rh_source
        else DEFAULT_LUNG_ROOM_MAX_RH_PCT
    )
    window_open = any(d.window_open for d in demands)
    quiet_any_active = any(d.quiet_hours_active for d in rh_source)

    # P0 fire shutdown overrides standby, Advisor, quiet hours, and open-window pauses so
    # room ventilation and all conditioning appliances are always commanded OFF.
    fire_demands = [d for d in demands if d.fire_shutdown_active]
    if fire_shutdown_active or fire_demands:
        return _build_fire_shutdown_result(
            demands,
            active,
            fire_demands,
            targets,
            effective_max_rh=effective_max_rh,
            window_open=window_open,
            quiet_any_active=quiet_any_active,
        )

    if not active:
        return LungRoomArbitrationResult(
            all_standby=True,
            winning_growbox_id=None,
            winning_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
            effective_max_room_rh_pct=effective_max_rh,
            window_open_paused=window_open,
            transient_ventilation_throttled=False,
            quiet_hours_active=quiet_any_active,
            commands=(),
            status=(LungRoomStatus.PAUSED_WINDOW_OPEN if window_open else LungRoomStatus.STANDBY),
        )

    # growbox_id tie-breaker guarantees deterministic arbitration regardless of input order.
    ranked = sorted(active, key=lambda d: (*_demand_rank(d), d.growbox_id))
    leader = ranked[0]

    if window_open:
        return LungRoomArbitrationResult(
            all_standby=False,
            winning_growbox_id=leader.growbox_id,
            winning_priority=leader.priority,
            effective_max_room_rh_pct=effective_max_rh,
            window_open_paused=True,
            transient_ventilation_throttled=False,
            quiet_hours_active=quiet_any_active,
            commands=build_window_open_commands(targets),
            status=LungRoomStatus.PAUSED_WINDOW_OPEN,
        )

    quiet = _resolve_quiet_policy(active)
    intent = _resolve_axis_intents(active, quiet)
    active_cmds = _build_active_room_commands(
        targets=targets,
        active=active,
        ranked=ranked,
        intent=intent,
        quiet=quiet,
        effective_max_rh=effective_max_rh,
        actuator_states=actuator_states,
        now_utc=now_utc,
        min_cycle_on_seconds=min_cycle_on_seconds,
        min_cycle_off_seconds=min_cycle_off_seconds,
    )
    return _build_decision_result(
        targets=targets,
        ranked=ranked,
        leader=leader,
        intent=intent,
        quiet=quiet,
        effective_max_rh=effective_max_rh,
        active_cmds=active_cmds,
    )
