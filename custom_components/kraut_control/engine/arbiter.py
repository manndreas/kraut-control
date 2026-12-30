"""Domain-level Multi-Tent Lung-Room Arbiter (`engine/arbiter.py`, ADR-1 & ADR-2)."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import Final

from ..coercion import clamp_finite_float, strict_finite_float
from ..const import (
    DEFAULT_CO2_VENT_BOOST_PCT,
    DEFAULT_LIMIT_MIN_DELTA_PCT,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_CYCLE_OFF_SECONDS,
    DEFAULT_MIN_CYCLE_ON_SECONDS,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
)
from .cycle_guards import (
    REASON_MIN_OFF_CYCLE_GUARD,
    REASON_MUTUAL_EXCLUSION_GUARD,
    guard_opposing_room_commands,
    guard_shared_climate_command,
)
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    GrowthPhase,
    LimitInfo,
    LungRoomDemand,
    LungRoomStatus,
    PriorityTier,
    deduplicate_commands,
)

# Shared arbiter reason keys referenced by post-arbitration reconciliation (`lung_reconcile.py`).
ARBITER_REASON_VENT_BOOST: Final = "arbiter_room_ventilation_boost"
ARBITER_REASON_BALANCED_COOL_HUMIDIFY: Final = "arbiter_balanced_cool_humidify"
ARBITER_REASON_QUIET_HOURS_CAP: Final = "arbiter_quiet_hours_cap"
ARBITER_REASON_QUIET_HOURS_PAUSED: Final = "arbiter_quiet_hours_paused"
ARBITER_CLIMATE_ASSIST_VENT_REASONS: Final[frozenset[str]] = frozenset(
    {
        ARBITER_REASON_VENT_BOOST,
        ARBITER_REASON_BALANCED_COOL_HUMIDIFY,
        ARBITER_REASON_QUIET_HOURS_CAP,
    }
)


# Within identical PriorityTier, mold-sensitive late stages outrank vegetative humidity wishes
_PHASE_SENSITIVITY_RANK: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    {
        GrowthPhase.DRYING: 0,
        GrowthPhase.LATE_FLOWER: 1,
        GrowthPhase.EARLY_FLOWER: 2,
        GrowthPhase.STRETCH: 3,
        GrowthPhase.CURING: 4,
        GrowthPhase.LATE_VEG: 5,
        GrowthPhase.EARLY_VEG: 6,
        GrowthPhase.SEEDLING: 7,
        GrowthPhase.PROPAGATION: 8,
    }
)


# Phases with significant floral/terpene odor where optional Lung-Room negative pressure applies
_LUNG_ROOM_ODOR_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
        GrowthPhase.DRYING,
    }
)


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


_THERMAL_ERROR_TIEBREAK_MIN_DIFF_C: Final = 0.5
_BALANCED_COOL_HUM_MIN_SHARE: Final = 0.35


@dataclass(frozen=True, slots=True)
class _EvaluatedVentBoost:
    """Per-demand ventilation boost evaluated against its own authority ceiling."""

    applied_pct: float
    ceiling_pct: float
    quiet_capped: bool
    unclamped_quiet_pct: float
    unclamped_room_pct: float
    p1_non_mold: bool


def _finite_or(value: float, default: float) -> float:
    """Return finite ``value`` as float, or ``default`` when non-finite."""
    parsed = strict_finite_float(value)
    return parsed if parsed is not None else default


def _clamp_pct(value: float, *, default: float, low: float = 0.0, high: float = 100.0) -> float:
    """Clamp finite percentage to ``[low, high]``, defaulting non-finite values to ``default``."""
    return max(low, min(high, _finite_or(value, default)))


def _safe_thermal_error(demand: LungRoomDemand) -> float:
    """Return finite non-negative temperature deviation for deterministic thermal tie-breaking."""
    return clamp_finite_float(demand.thermal_error_c, minimum=0.0)


def _effective_dehum_priority(demand: LungRoomDemand) -> PriorityTier:
    """Elevate dehumidification priority to at least P1 during an active room mold breach."""
    if demand.room_mold_breach:
        return min(demand.moisture_priority, PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return demand.moisture_priority


def _effective_vent_priority(demand: LungRoomDemand) -> PriorityTier:
    """Elevate ventilation boost priority to at least P1 during an active room mold breach."""
    if demand.room_mold_breach:
        return min(demand.ventilation_priority, PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return demand.ventilation_priority


def _axis_demand_rank(demand: LungRoomDemand, axis_priority: PriorityTier) -> tuple[int, int]:
    return (int(axis_priority), _PHASE_SENSITIVITY_RANK[demand.phase])


def _demand_rank(demand: LungRoomDemand) -> tuple[int, int]:
    return _axis_demand_rank(demand, demand.priority)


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
        if _axis_demand_rank(primary[0], p_prio) <= _axis_demand_rank(secondary[0], s_prio):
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
        if _axis_demand_rank(cool_demands[0], cool_prio) <= _axis_demand_rank(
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
            _PHASE_SENSITIVITY_RANK[d.phase],
            d.growbox_id,
        ),
    )


def _is_cold_outdoor_heating_conflict(demand: LungRoomDemand, *, run_heat: bool) -> bool:
    """Return True when cold unrecovered outdoor air conflicts with active room heating."""
    return demand.heat_vs_dehum_cold_outdoor or (run_heat and demand.cold_outdoor_unrecovered)


def _build_window_open_commands(targets: SharedLungRoomTargets) -> tuple[ActuatorCommand, ...]:
    """Pause active room conditioning while windows are open."""
    commands: list[ActuatorCommand] = []
    seen_ids: set[str] = set()
    for act_id, role in (
        (targets.dehumidifier_id, ActuatorRole.DEHUMIDIFIER),
        (targets.humidifier_id, ActuatorRole.HUMIDIFIER),
        (targets.cooler_id, ActuatorRole.COOLER),
        (targets.heater_id, ActuatorRole.HEATER),
    ):
        if act_id is not None and act_id not in seen_ids:
            seen_ids.add(act_id)
            commands.append(
                ActuatorCommand(
                    actuator_id=act_id,
                    role=role,
                    turn_on=False,
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    reason_key="paused_window_open",
                )
            )
    return tuple(commands)


def _build_fire_shutdown_commands(targets: SharedLungRoomTargets) -> tuple[ActuatorCommand, ...]:
    """Build P0 emergency fire shutdown OFF commands for all active Lung-Room loads.

    Shading covers are intentionally omitted so shutters hold position rather than energizing
    230 V tubular motors or obstructing egress windows during a fire event.
    """
    commands: list[ActuatorCommand] = []
    seen_ids: set[str] = set()
    if targets.ventilation_id is not None:
        seen_ids.add(targets.ventilation_id)
        commands.append(
            ActuatorCommand(
                actuator_id=targets.ventilation_id,
                role=ActuatorRole.ROOM_VENTILATION,
                turn_on=False,
                level_pct=0.0,
                secondary_level_pct=0.0 if targets.has_separate_extract_fan else None,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="emergency_fire_shutdown",
                allow_full_off=True,
            )
        )
    for act_id, role in (
        (targets.dehumidifier_id, ActuatorRole.DEHUMIDIFIER),
        (targets.humidifier_id, ActuatorRole.HUMIDIFIER),
        (targets.cooler_id, ActuatorRole.COOLER),
        (targets.heater_id, ActuatorRole.HEATER),
    ):
        if act_id is not None and act_id not in seen_ids:
            seen_ids.add(act_id)
            commands.append(
                ActuatorCommand(
                    actuator_id=act_id,
                    role=role,
                    turn_on=False,
                    level_pct=None,
                    priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                    reason_key="emergency_fire_shutdown",
                    allow_full_off=True,
                )
            )
    return tuple(commands)


def _resolve_axis_command_meta(
    *,
    is_active: bool,
    active_prio: PriorityTier,
    active_reason: str,
    opposing_p1_prio: PriorityTier | None,
    quiet_paused: bool,
) -> tuple[PriorityTier, str]:
    """Resolve priority and reason_key for one actuator in a mutually exclusive axis."""
    if is_active:
        return active_prio, active_reason
    if opposing_p1_prio is not None:
        # Propagate opposing P1 priority onto OFF so dispatch can override lower-tier holds.
        return opposing_p1_prio, REASON_MUTUAL_EXCLUSION_GUARD
    if quiet_paused:
        return PriorityTier.P4_COMFORT_AND_EFFICIENCY, ARBITER_REASON_QUIET_HOURS_PAUSED
    return PriorityTier.P3_AGRONOMIC_TARGET, "idle"


def _build_moisture_commands(
    targets: SharedLungRoomTargets,
    dehum_demands: Sequence[LungRoomDemand],
    hum_demands: Sequence[LungRoomDemand],
    *,
    effective_max_rh: float,
    room_mold_breach: bool,
    run_dehum: bool,
    run_hum: bool,
    moisture_prio: PriorityTier,
    dehum_quiet_paused: bool,
    hum_quiet_paused: bool,
    actuator_states: Mapping[str, ActuatorStateSnapshot] | None = None,
    now_utc: datetime | None = None,
    min_on_s: float = DEFAULT_MIN_CYCLE_ON_SECONDS,
    min_off_s: float = DEFAULT_MIN_CYCLE_OFF_SECONDS,
) -> list[ActuatorCommand]:
    """Build mutually exclusive room dehumidifier and humidifier commands."""
    dehum_cmd: ActuatorCommand | None = None
    hum_cmd: ActuatorCommand | None = None
    moisture_p1 = (
        moisture_prio
        if moisture_prio.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        else None
    )
    if targets.dehumidifier_id is not None:
        dehum_prio, dehum_reason = _resolve_axis_command_meta(
            is_active=run_dehum,
            active_prio=moisture_prio,
            active_reason="arbiter_room_dehumidify",
            opposing_p1_prio=moisture_p1 if run_hum else None,
            quiet_paused=dehum_quiet_paused,
        )
        dehum_ceiling = max(30.0, effective_max_rh - 5.0)
        dehum_targets = [
            target
            for d in dehum_demands
            if (target := strict_finite_float(d.target_room_dehum_rh_pct)) is not None
        ]
        resolved_dehum = min((dehum_ceiling, *dehum_targets))
        dehum_cmd = ActuatorCommand(
            actuator_id=targets.dehumidifier_id,
            role=ActuatorRole.DEHUMIDIFIER,
            turn_on=run_dehum,
            # Honor strictest AH-derived dehumidification target capped >= 5% below mold ceiling.
            level_pct=round(max(30.0, resolved_dehum), 1) if run_dehum else None,
            priority=dehum_prio,
            reason_key=dehum_reason,
        )
    if targets.humidifier_id is not None:
        hum_level: float | None = None
        if run_hum and hum_demands:
            # Pick the most mold-conservative finite target across demanding tents so a drier
            # sibling never gets overshot regardless of growbox_id ordering.
            hum_targets = [
                target
                for d in hum_demands
                if (target := strict_finite_float(d.target_room_rh_pct)) is not None
            ]
            resolved_hum = min(hum_targets) if hum_targets else min(effective_max_rh - 3.0, 55.0)
            # Cap humidifier >= 2% below effective_max_rh so it never overshoots into mold guard.
            hum_level = round(max(0.0, min(effective_max_rh - 2.0, max(30.0, resolved_hum))), 1)
        hum_cutoff_p1 = (
            moisture_p1
            if run_dehum
            else (PriorityTier.P1_CROP_AND_MOLD_GUARD if room_mold_breach else None)
        )
        hum_prio, hum_reason = _resolve_axis_command_meta(
            is_active=run_hum,
            active_prio=moisture_prio,
            active_reason="arbiter_room_humidify",
            opposing_p1_prio=hum_cutoff_p1,
            quiet_paused=hum_quiet_paused,
        )
        hum_cmd = ActuatorCommand(
            actuator_id=targets.humidifier_id,
            role=ActuatorRole.HUMIDIFIER,
            turn_on=run_hum,
            level_pct=hum_level,
            priority=hum_prio,
            reason_key=hum_reason,
        )
    return guard_opposing_room_commands(
        dehum_cmd,
        hum_cmd,
        actuator_states=actuator_states,
        now_utc=now_utc,
        min_on_s=min_on_s,
        min_off_s=min_off_s,
    )


def _build_thermal_commands(
    targets: SharedLungRoomTargets,
    active: Sequence[LungRoomDemand],
    cool_demands: Sequence[LungRoomDemand],
    heat_demands: Sequence[LungRoomDemand],
    *,
    run_cool: bool,
    run_heat: bool,
    cool_quiet_paused: bool = False,
    heat_quiet_paused: bool = False,
    actuator_states: Mapping[str, ActuatorStateSnapshot] | None = None,
    now_utc: datetime | None = None,
    min_on_s: float = DEFAULT_MIN_CYCLE_ON_SECONDS,
    min_off_s: float = DEFAULT_MIN_CYCLE_OFF_SECONDS,
) -> list[ActuatorCommand]:
    """Build mutually exclusive room cooler/heater (or shared climate) commands."""
    # Honor the strictest same-direction setpoint across all demanding tents within room limits.
    cool_targets = [
        target
        for d in cool_demands
        if (target := strict_finite_float(d.target_room_temp_c)) is not None
    ]
    heat_targets = [
        target
        for d in heat_demands
        if (target := strict_finite_float(d.target_room_temp_c)) is not None
    ]
    cool_target_temp = min(cool_targets) if (run_cool and cool_targets) else None
    heat_target_temp = max(heat_targets) if (run_heat and heat_targets) else None
    effective_min_temp = max(
        _finite_or(d.min_room_temp_c, DEFAULT_LUNG_ROOM_MIN_TEMP_C) for d in active
    )
    effective_max_temp = min(
        _finite_or(d.max_room_temp_c, DEFAULT_LUNG_ROOM_MAX_TEMP_C) for d in active
    )
    # Apply the opposite bound only when limits overlap; disjoint bounds keep the safer side.
    if cool_target_temp is not None:
        clamped_cool = max(effective_min_temp, cool_target_temp)
        if effective_min_temp <= effective_max_temp:
            clamped_cool = min(effective_max_temp, clamped_cool)
        cool_target_temp = round(clamped_cool, 1)
    if heat_target_temp is not None:
        clamped_heat = min(effective_max_temp, heat_target_temp)
        if effective_min_temp <= effective_max_temp:
            clamped_heat = max(effective_min_temp, clamped_heat)
        heat_target_temp = round(clamped_heat, 1)

    # Shared heat-pump/AC climate entity: emit one command with explicit cool/heat preset_mode.
    if targets.cooler_id is not None and targets.cooler_id == targets.heater_id:
        if run_cool:
            shared_cmd = ActuatorCommand(
                actuator_id=targets.cooler_id,
                role=ActuatorRole.COOLER,
                turn_on=True,
                level_pct=cool_target_temp,
                preset_mode="cool",
                priority=cool_demands[0].thermal_priority,
                reason_key="arbiter_room_cool",
            )
        elif run_heat:
            shared_cmd = ActuatorCommand(
                actuator_id=targets.cooler_id,
                role=ActuatorRole.HEATER,
                turn_on=True,
                level_pct=heat_target_temp,
                preset_mode="heat",
                priority=heat_demands[0].thermal_priority,
                reason_key="arbiter_room_heat",
            )
        else:
            quiet_paused = cool_quiet_paused or heat_quiet_paused
            shared_cmd = ActuatorCommand(
                actuator_id=targets.cooler_id,
                role=ActuatorRole.COOLER,
                turn_on=False,
                priority=(
                    PriorityTier.P4_COMFORT_AND_EFFICIENCY
                    if quiet_paused
                    else PriorityTier.P3_AGRONOMIC_TARGET
                ),
                reason_key=ARBITER_REASON_QUIET_HOURS_PAUSED if quiet_paused else "idle",
            )
        return [
            guard_shared_climate_command(
                shared_cmd,
                actuator_states=actuator_states,
                now_utc=now_utc,
                min_on_s=min_on_s,
                min_off_s=min_off_s,
            )
        ]

    opposing_heat_p1 = (
        heat_demands[0].thermal_priority
        if (
            run_heat
            and heat_demands
            and heat_demands[0].thermal_priority.outranks_or_equals(
                PriorityTier.P1_CROP_AND_MOLD_GUARD
            )
        )
        else None
    )
    opposing_cool_p1 = (
        cool_demands[0].thermal_priority
        if (
            run_cool
            and cool_demands
            and cool_demands[0].thermal_priority.outranks_or_equals(
                PriorityTier.P1_CROP_AND_MOLD_GUARD
            )
        )
        else None
    )

    cool_cmd: ActuatorCommand | None = None
    heat_cmd: ActuatorCommand | None = None
    if targets.cooler_id is not None:
        cool_prio, cool_reason = _resolve_axis_command_meta(
            is_active=run_cool,
            active_prio=(
                cool_demands[0].thermal_priority
                if cool_demands
                else PriorityTier.P3_AGRONOMIC_TARGET
            ),
            active_reason="arbiter_room_cool",
            opposing_p1_prio=opposing_heat_p1,
            quiet_paused=cool_quiet_paused,
        )
        cool_cmd = ActuatorCommand(
            actuator_id=targets.cooler_id,
            role=ActuatorRole.COOLER,
            turn_on=run_cool,
            level_pct=cool_target_temp,
            priority=cool_prio,
            reason_key=cool_reason,
        )
    if targets.heater_id is not None:
        heat_prio, heat_reason = _resolve_axis_command_meta(
            is_active=run_heat,
            active_prio=(
                heat_demands[0].thermal_priority
                if heat_demands
                else PriorityTier.P3_AGRONOMIC_TARGET
            ),
            active_reason="arbiter_room_heat",
            opposing_p1_prio=opposing_cool_p1,
            quiet_paused=heat_quiet_paused,
        )
        heat_cmd = ActuatorCommand(
            actuator_id=targets.heater_id,
            role=ActuatorRole.HEATER,
            turn_on=run_heat,
            level_pct=heat_target_temp,
            priority=heat_prio,
            reason_key=heat_reason,
        )
    return guard_opposing_room_commands(
        cool_cmd,
        heat_cmd,
        actuator_states=actuator_states,
        now_utc=now_utc,
        min_on_s=min_on_s,
        min_off_s=min_off_s,
    )


def _apply_odor_negative_pressure(
    base_supply_pct: float,
    *,
    ceiling: float,
    offset: float,
) -> tuple[float, float]:
    """Compute bounded ``(supply_pct, extract_pct)`` guaranteeing ``supply <= extract <= ceiling``."""
    extract_pct = round(min(ceiling, max(0.0, base_supply_pct + offset)), 1)
    # Derive supply from capped extract so negative pressure holds even at the ceiling.
    supply_pct = round(max(0.0, extract_pct - offset), 1)
    return supply_pct, extract_pct


def _make_vent_command(
    vent_id: str,
    base_pct: float,
    *,
    ceiling: float,
    odor_neg_active: bool,
    odor_offset: float,
    priority: PriorityTier,
    reason_key: str,
    limit: LimitInfo | None = None,
    allow_full_off: bool = True,
    apply_odor_at_zero: bool = False,
) -> tuple[ActuatorCommand, bool]:
    """Build a bounded KWL ``ActuatorCommand`` with optional odor negative pressure."""
    supply_pct = base_pct
    extract_pct: float | None = None
    if odor_neg_active and (apply_odor_at_zero or base_pct > 0.0):
        supply_pct, extract_pct = _apply_odor_negative_pressure(
            base_pct,
            ceiling=ceiling,
            offset=odor_offset,
        )
    is_active = (extract_pct if extract_pct is not None else supply_pct) > 0.0
    return (
        ActuatorCommand(
            actuator_id=vent_id,
            role=ActuatorRole.ROOM_VENTILATION,
            turn_on=is_active,
            level_pct=supply_pct,
            secondary_level_pct=extract_pct,
            priority=priority,
            reason_key=reason_key,
            limit=limit,
            allow_full_off=allow_full_off,
        ),
        is_active,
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


def _build_balanced_ventilation_command(
    vent_id: str,
    throttle_demands: Sequence[LungRoomDemand],
    *,
    effective_min_vent: float,
    mid_vent_cap: float,
    quiet_ceiling: float,
    odor_neg_active: bool,
    odor_offset: float,
) -> tuple[list[ActuatorCommand], bool, bool, LungRoomDemand | None] | None:
    """Compute a smooth intermediate KWL command when cooling & humidifying compete without AC."""
    balanced_candidates = [
        (d, min(1.0, share))
        for d in throttle_demands
        if (share := strict_finite_float(d.cooling_vs_humidity_share)) is not None
        and share >= _BALANCED_COOL_HUM_MIN_SHARE
    ]
    if not balanced_candidates:
        return None
    best_demand, best_share = min(
        balanced_candidates,
        key=lambda item: (
            -item[1],
            int(item[0].moisture_priority),
            _PHASE_SENSITIVITY_RANK[item[0].phase],
            item[0].growbox_id,
        ),
    )
    span = 1.0 - _BALANCED_COOL_HUM_MIN_SHARE
    raw_balanced = effective_min_vent + ((best_share - _BALANCED_COOL_HUM_MIN_SHARE) / span) * (
        mid_vent_cap - effective_min_vent
    )
    balanced_ceiling = min(quiet_ceiling, mid_vent_cap)
    balanced_pct = round(max(effective_min_vent, min(balanced_ceiling, raw_balanced)), 1)
    if balanced_pct <= round(effective_min_vent, 1):
        return None
    cmd, is_active = _make_vent_command(
        vent_id,
        balanced_pct,
        ceiling=balanced_ceiling,
        odor_neg_active=odor_neg_active,
        odor_offset=odor_offset,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key=ARBITER_REASON_BALANCED_COOL_HUMIDIFY,
    )
    return ([cmd], False, is_active, best_demand if is_active else None)


def _is_co2_only_vent_demand(demand: LungRoomDemand) -> bool:
    """Return True when ``demand`` requests KWL ventilation exclusively for CO2 fresh air."""
    return demand.ventilation_boost_axis == "co2" or (
        demand.ventilation_boost_axis is None
        and demand.request_co2_ventilation
        and not demand.request_dehumidify
        and not demand.request_cool
        and not demand.request_heat
        and not demand.request_humidify
        and not demand.room_mold_breach
    )


def _evaluate_vent_boost_demands(
    boost_demands: Sequence[LungRoomDemand],
    *,
    effective_min_vent: float,
    effective_max_vent: float,
    mid_vent_cap: float,
    quiet_active: bool,
    effective_quiet_max_vent: float | None,
    quiet_ceiling: float,
    run_heat: bool,
) -> tuple[float, float, bool, LimitInfo | None]:
    """Select the winning KWL boost percentage, ceiling, quiet-capped flag, and optional LimitInfo."""
    # Cap each boost demand against its own authority ceiling so a P3 tent cannot
    # piggyback on another tent's P1 override to exceed quiet-hours limits.
    evaluated_boosts: list[_EvaluatedVentBoost] = []
    for demand in boost_demands:
        raw = clamp_finite_float(demand.desired_ventilation_pct or 0.0, minimum=0.0, maximum=100.0)
        unconstrained_raw = (
            max(raw, DEFAULT_CO2_VENT_BOOST_PCT) if _is_co2_only_vent_demand(demand) else 100.0
        )
        if demand.room_mold_breach:
            evaluated_boosts.append(
                _EvaluatedVentBoost(
                    applied_pct=max(effective_min_vent, min(100.0, raw)),
                    ceiling_pct=100.0,
                    quiet_capped=False,
                    unclamped_quiet_pct=100.0,
                    unclamped_room_pct=100.0,
                    p1_non_mold=False,
                )
            )
        elif demand.ventilation_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
            capped = max(effective_min_vent, min(effective_max_vent, raw))
            evaluated_boosts.append(
                _EvaluatedVentBoost(
                    applied_pct=capped,
                    ceiling_pct=effective_max_vent,
                    quiet_capped=False,
                    unclamped_quiet_pct=unconstrained_raw,
                    unclamped_room_pct=unconstrained_raw,
                    p1_non_mold=True,
                )
            )
        else:
            cold_conflict = _is_cold_outdoor_heating_conflict(demand, run_heat=run_heat)
            p3_cap = mid_vent_cap if cold_conflict else effective_max_vent
            unclamped_without_quiet = min(p3_cap, raw)
            unclamped_room = (
                unclamped_without_quiet if cold_conflict else min(100.0, unconstrained_raw)
            )
            if quiet_active and effective_quiet_max_vent is not None:
                # Never let odor negative pressure exceed mid_vent_cap when quiet ceiling is higher.
                p3_ceiling = min(quiet_ceiling, p3_cap)
                capped = max(effective_min_vent, min(p3_ceiling, unclamped_without_quiet))
                evaluated_boosts.append(
                    _EvaluatedVentBoost(
                        applied_pct=capped,
                        ceiling_pct=p3_ceiling,
                        quiet_capped=quiet_ceiling < unclamped_without_quiet,
                        unclamped_quiet_pct=unclamped_without_quiet,
                        unclamped_room_pct=unclamped_room,
                        p1_non_mold=False,
                    )
                )
            else:
                evaluated_boosts.append(
                    _EvaluatedVentBoost(
                        applied_pct=max(effective_min_vent, min(p3_cap, raw)),
                        ceiling_pct=p3_cap,
                        quiet_capped=False,
                        unclamped_quiet_pct=unclamped_without_quiet,
                        unclamped_room_pct=unclamped_room,
                        p1_non_mold=False,
                    )
                )

    # On equal speed, prefer higher authority ceiling, uncapped status, P1 purge flag, and
    # larger unconstrained demand so limit diagnostics remain deterministic regardless of order.
    best = max(
        evaluated_boosts,
        key=lambda item: (
            item.applied_pct,
            item.ceiling_pct,
            not item.quiet_capped,
            item.p1_non_mold,
            item.unclamped_quiet_pct,
            item.unclamped_room_pct,
        ),
    )
    vent_pct = round(best.applied_pct, 1)
    has_p1_mold = any(d.room_mold_breach for d in boost_demands)
    vent_limit: LimitInfo | None = None
    if best.quiet_capped and best.unclamped_quiet_pct - vent_pct >= DEFAULT_LIMIT_MIN_DELTA_PCT:
        vent_limit = LimitInfo(
            kind="quiet_hours",
            unconstrained_pct=round(best.unclamped_quiet_pct, 1),
            applied_pct=vent_pct,
        )
    elif not has_p1_mold and best.unclamped_room_pct - vent_pct >= DEFAULT_LIMIT_MIN_DELTA_PCT:
        vent_limit = LimitInfo(
            kind="lung_room_cap",
            unconstrained_pct=round(best.unclamped_room_pct, 1),
            applied_pct=vent_pct,
            safety_purge_capped=best.p1_non_mold,
        )
    return vent_pct, best.ceiling_pct, best.quiet_capped, vent_limit


def _build_ventilation_commands(
    targets: SharedLungRoomTargets,
    active: Sequence[LungRoomDemand],
    ranked: Sequence[LungRoomDemand],
    hum_demands: Sequence[LungRoomDemand],
    *,
    run_dehum: bool,
    run_hum: bool,
    run_cool: bool,
    run_heat: bool,
    moisture_prio: PriorityTier,
    quiet_active: bool = False,
    effective_quiet_max_vent: float | None = None,
) -> tuple[list[ActuatorCommand], bool, bool, LungRoomDemand | None]:
    """Arbitrate KWL/HRV boost vs humidification throttling within comfort/mold/quiet bounds."""
    if targets.ventilation_id is None:
        return [], False, False, None

    effective_min_vent = max(
        _clamp_pct(d.min_room_ventilation_pct, default=DEFAULT_MIN_ROOM_VENTILATION_PCT)
        for d in active
    )
    effective_max_vent = max(
        effective_min_vent,
        min(
            _clamp_pct(d.max_room_ventilation_pct, default=DEFAULT_MAX_ROOM_VENTILATION_PCT)
            for d in active
        ),
    )
    mid_vent_cap = effective_min_vent + 0.6 * (effective_max_vent - effective_min_vent)
    odor_offset = _clamp_pct(
        targets.odor_negative_pressure_offset_pct,
        default=DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        low=0.0,
        high=MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    )
    odor_neg_active = (
        targets.has_separate_extract_fan
        and targets.odor_negative_pressure_enabled
        and odor_offset > 0.0
        and any(d.phase in _LUNG_ROOM_ODOR_PHASES for d in active)
    )
    quiet_ceiling = (
        max(effective_min_vent, min(effective_max_vent, effective_quiet_max_vent))
        if (quiet_active and effective_quiet_max_vent is not None)
        else effective_max_vent
    )
    boost_demands = sorted(
        (
            d
            for d in ranked
            if not d.throttle_ventilation
            and (desired := strict_finite_float(d.desired_ventilation_pct)) is not None
            and desired > 0.0
        ),
        key=lambda d: (*_axis_demand_rank(d, _effective_vent_priority(d)), d.growbox_id),
    )
    # Drop losing P3 cooling-only KWL boosts when the thermal axis chose room heating.
    if run_heat and boost_demands:
        boost_demands = [
            d
            for d in boost_demands
            if not (
                d.request_cool
                and not d.request_dehumidify
                and not d.room_mold_breach
                and not d.request_co2_ventilation
                and not d.ventilation_priority.outranks_or_equals(
                    PriorityTier.P1_CROP_AND_MOLD_GUARD
                )
            )
        ]
    # Defer cold outdoor drying boost room-wide when a closed-loop room dehumidifier handles P3
    # drying alongside room heating (prevents fighting room heat with cold unrecovered air).
    if (
        boost_demands
        and run_dehum
        and targets.dehumidifier_id is not None
        and all(
            _is_cold_outdoor_heating_conflict(d, run_heat=run_heat)
            and not d.room_mold_breach
            and not d.ventilation_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
            for d in boost_demands
        )
    ):
        boost_demands = []

    throttle_demands = [d for d in hum_demands if d.throttle_ventilation]
    boost_outranks_throttle = bool(boost_demands) and (
        not (run_hum and throttle_demands)
        or _axis_demand_rank(boost_demands[0], _effective_vent_priority(boost_demands[0]))
        <= _axis_demand_rank(throttle_demands[0], throttle_demands[0].moisture_priority)
    )
    if boost_outranks_throttle:
        vent_pct, ceiling, best_quiet_capped, vent_limit = _evaluate_vent_boost_demands(
            boost_demands,
            effective_min_vent=effective_min_vent,
            effective_max_vent=effective_max_vent,
            mid_vent_cap=mid_vent_cap,
            quiet_active=quiet_active,
            effective_quiet_max_vent=effective_quiet_max_vent,
            quiet_ceiling=quiet_ceiling,
            run_heat=run_heat,
        )
        co2_only_boost = all(_is_co2_only_vent_demand(d) for d in boost_demands)
        reason_key = (
            ARBITER_REASON_QUIET_HOURS_CAP
            if best_quiet_capped
            else ("arbiter_co2_fresh_air_boost" if co2_only_boost else ARBITER_REASON_VENT_BOOST)
        )
        vent_prio = _effective_vent_priority(boost_demands[0])
        boost_cmd, is_active = _make_vent_command(
            targets.ventilation_id,
            vent_pct,
            ceiling=ceiling,
            odor_neg_active=odor_neg_active,
            odor_offset=odor_offset,
            priority=vent_prio,
            reason_key=reason_key,
            limit=vent_limit,
        )
        boost_winner = next((d for d in boost_demands if d.room_mold_breach), boost_demands[0])
        return ([boost_cmd], False, is_active, boost_winner if is_active else None)
    if run_hum and throttle_demands:
        # When no closed-room AC is running and cooling urgency is significant (>= 35%), blend
        # KWL smoothly toward a moderate middle ground instead of a binary min_vent -> P1 jump.
        if (
            not (run_cool and targets.cooler_id is not None)
            and (
                balanced := _build_balanced_ventilation_command(
                    targets.ventilation_id,
                    throttle_demands,
                    effective_min_vent=effective_min_vent,
                    mid_vent_cap=mid_vent_cap,
                    quiet_ceiling=quiet_ceiling,
                    odor_neg_active=odor_neg_active,
                    odor_offset=odor_offset,
                )
            )
            is not None
        ):
            return balanced

        throttle_pct = round(effective_min_vent, 1)
        throttle_limit = (
            LimitInfo(
                kind="lung_room_cap",
                unconstrained_pct=0.0,
                applied_pct=throttle_pct,
            )
            if throttle_pct >= DEFAULT_LIMIT_MIN_DELTA_PCT
            else None
        )
        throttle_cmd, _ = _make_vent_command(
            targets.ventilation_id,
            throttle_pct,
            ceiling=quiet_ceiling,
            odor_neg_active=odor_neg_active,
            odor_offset=odor_offset,
            priority=moisture_prio,
            reason_key="arbiter_throttle_for_humidification",
            limit=throttle_limit,
            allow_full_off=False,
        )
        return ([throttle_cmd], True, False, throttle_demands[0])
    if odor_neg_active:
        odor_cmd, _ = _make_vent_command(
            targets.ventilation_id,
            round(effective_min_vent, 1),
            ceiling=quiet_ceiling,
            odor_neg_active=True,
            odor_offset=odor_offset,
            priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
            reason_key="arbiter_odor_negative_pressure",
            apply_odor_at_zero=True,
        )
        if (
            odor_cmd.secondary_level_pct is not None
            and odor_cmd.level_pct is not None
            and odor_cmd.secondary_level_pct > odor_cmd.level_pct
        ):
            return [odor_cmd], False, False, None
    return [], False, False, None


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
        min(_clamp_pct(d.max_room_rh_pct, default=DEFAULT_LUNG_ROOM_MAX_RH_PCT) for d in rh_source)
        if rh_source
        else DEFAULT_LUNG_ROOM_MAX_RH_PCT
    )
    window_open = any(d.window_open for d in demands)
    quiet_any_active = any(d.quiet_hours_active for d in rh_source)

    # P0 fire shutdown overrides standby, Advisor, quiet hours, and open-window pauses so
    # room ventilation and all conditioning appliances are always commanded OFF.
    fire_demands = [d for d in demands if d.fire_shutdown_active]
    if fire_shutdown_active or fire_demands:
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
            commands=_build_fire_shutdown_commands(targets),
            status=LungRoomStatus.EMERGENCY_FIRE_SHUTDOWN,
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
            commands=_build_window_open_commands(targets),
            status=LungRoomStatus.PAUSED_WINDOW_OPEN,
        )

    room_mold_breach = any(d.room_mold_breach for d in active)
    dehum_demands = sorted(
        (d for d in active if d.request_dehumidify),
        key=lambda d: (*_axis_demand_rank(d, _effective_dehum_priority(d)), d.growbox_id),
    )
    # Never humidify a Lung Room that is breaching its P1 mold ceiling, even if a direct
    # caller omitted request_dehumidify alongside room_mold_breach.
    hum_demands = (
        []
        if room_mold_breach
        else sorted(
            (d for d in active if d.request_humidify),
            key=lambda d: (*_axis_demand_rank(d, d.moisture_priority), d.growbox_id),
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
        key=lambda d: (*_axis_demand_rank(d, d.thermal_priority), d.growbox_id),
    )
    heat_demands = sorted(
        (d for d in active if d.request_heat),
        key=lambda d: (*_axis_demand_rank(d, d.thermal_priority), d.growbox_id),
    )
    run_cool, run_heat, _ = _resolve_thermal_demands(
        cool_demands, heat_demands, PriorityTier.P3_AGRONOMIC_TARGET
    )

    quiet_demands = [d for d in active if d.quiet_hours_active]
    quiet_active = bool(quiet_demands)
    quiet_pause_appliances = any(d.quiet_pause_appliances for d in quiet_demands)
    effective_quiet_max_vent = (
        min(
            _clamp_pct(
                d.quiet_max_room_ventilation_pct,
                default=DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
            )
            for d in quiet_demands
        )
        if quiet_demands
        else None
    )

    # Quiet hours only pause P2-P4 appliance runs; P0/P1 safety on that specific axis runs.
    run_dehum, dehum_quiet_paused = _apply_quiet_pause(
        run_dehum,
        dehum_demands,
        quiet_pause_appliances=quiet_pause_appliances,
        is_p1=lambda d: _effective_dehum_priority(d).outranks_or_equals(
            PriorityTier.P1_CROP_AND_MOLD_GUARD
        ),
    )
    run_hum, hum_quiet_paused = _apply_quiet_pause(
        run_hum,
        hum_demands,
        quiet_pause_appliances=quiet_pause_appliances,
        is_p1=lambda d: d.moisture_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD),
    )
    run_cool, cool_quiet_paused = _apply_quiet_pause(
        run_cool,
        cool_demands,
        quiet_pause_appliances=quiet_pause_appliances,
        is_p1=lambda d: d.thermal_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD),
    )
    run_heat, heat_quiet_paused = _apply_quiet_pause(
        run_heat,
        heat_demands,
        quiet_pause_appliances=quiet_pause_appliances,
        is_p1=lambda d: d.thermal_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD),
    )

    moisture_cmds = _build_moisture_commands(
        targets,
        dehum_demands,
        hum_demands,
        effective_max_rh=effective_max_rh,
        room_mold_breach=room_mold_breach,
        run_dehum=run_dehum,
        run_hum=run_hum,
        moisture_prio=moisture_prio,
        dehum_quiet_paused=dehum_quiet_paused,
        hum_quiet_paused=hum_quiet_paused,
        actuator_states=actuator_states,
        now_utc=now_utc,
        min_on_s=min_cycle_on_seconds,
        min_off_s=min_cycle_off_seconds,
    )
    thermal_cmds = _build_thermal_commands(
        targets,
        active,
        cool_demands,
        heat_demands,
        run_cool=run_cool,
        run_heat=run_heat,
        cool_quiet_paused=cool_quiet_paused,
        heat_quiet_paused=heat_quiet_paused,
        actuator_states=actuator_states,
        now_utc=now_utc,
        min_on_s=min_cycle_on_seconds,
        min_off_s=min_cycle_off_seconds,
    )
    # Deduplicate shared combo entities before resolving status, winners, and ventilation so
    # losing commands dropped on a multi-role climate entity never misreport room status.
    appliance_cmds = deduplicate_commands((*moisture_cmds, *thermal_cmds))
    eff_run_dehum = any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in appliance_cmds)
    eff_run_hum = any(c.role is ActuatorRole.HUMIDIFIER and c.turn_on for c in appliance_cmds)
    eff_run_cool = any(c.role is ActuatorRole.COOLER and c.turn_on for c in appliance_cmds)
    eff_run_heat = any(c.role is ActuatorRole.HEATER and c.turn_on for c in appliance_cmds)
    # Keep KWL humidification throttling active across brief min-off cycle-guard pauses so
    # room moisture is not vented right before the humidifier restarts.
    hum_in_min_off_guard = any(
        c.role is ActuatorRole.HUMIDIFIER
        and not c.turn_on
        and c.reason_key == REASON_MIN_OFF_CYCLE_GUARD
        for c in appliance_cmds
    )

    commands: list[ActuatorCommand] = [*appliance_cmds]
    vent_cmds, throttled, vent_boost_active, vent_winner = _build_ventilation_commands(
        targets,
        active,
        ranked,
        hum_demands,
        run_dehum=eff_run_dehum if targets.dehumidifier_id is not None else run_dehum,
        run_hum=(
            (eff_run_hum or hum_in_min_off_guard) if targets.humidifier_id is not None else run_hum
        ),
        run_cool=eff_run_cool if targets.cooler_id is not None else run_cool,
        run_heat=eff_run_heat if targets.heater_id is not None else run_heat,
        moisture_prio=moisture_prio,
        quiet_active=quiet_active,
        effective_quiet_max_vent=effective_quiet_max_vent,
    )
    commands.extend(vent_cmds)

    # Suppress automated shading cover movement during Lung-Room quiet hours
    if not quiet_active:
        close_shades = run_cool and any(d.close_shading for d in cool_demands)
        commands.extend(
            ActuatorCommand(
                actuator_id=cover_id,
                role=ActuatorRole.SHADING_COVER,
                turn_on=close_shades,
                level_pct=85.0 if close_shades else 0.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="solar_heat_gain_shading" if close_shades else "shading_open",
            )
            for cover_id in targets.shading_cover_ids
        )

    room_status = _resolve_lung_room_status(
        targets,
        room_mold_breach=room_mold_breach,
        run_dehum=eff_run_dehum,
        run_hum=eff_run_hum,
        run_cool=eff_run_cool,
        run_heat=eff_run_heat,
        throttled=throttled,
        vent_boost_active=vent_boost_active,
    )
    moisture_winner: LungRoomDemand | None = (
        dehum_demands[0]
        if (eff_run_dehum and dehum_demands)
        else (hum_demands[0] if (eff_run_hum and hum_demands) else None)
    )
    thermal_winner: LungRoomDemand | None = (
        _select_thermal_winner(cool_demands)
        if (eff_run_cool and cool_demands)
        else (_select_thermal_winner(heat_demands) if (eff_run_heat and heat_demands) else None)
    )
    mold_winner = next((d for d in ranked if d.room_mold_breach), None)
    winning_growbox_id, winning_priority = _resolve_winning_growbox(
        room_status=room_status,
        ranked=ranked,
        leader=leader,
        mold_winner=mold_winner,
        moisture_winner=moisture_winner,
        thermal_winner=thermal_winner,
        vent_winner=vent_winner,
    )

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
    pre_cool_offset = (
        round(max(offset for _, offset in pre_cool_entries), 3) if pre_cool_active else 0.0
    )
    pre_cool_bases = [
        base
        for d, _ in pre_cool_entries
        if (base := strict_finite_float(d.base_cool_room_temp_c)) is not None
    ]
    return LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id=winning_growbox_id,
        winning_priority=winning_priority,
        effective_max_room_rh_pct=effective_max_rh,
        window_open_paused=False,
        transient_ventilation_throttled=throttled,
        commands=deduplicate_commands(commands),
        status=room_status,
        quiet_hours_active=quiet_active,
        pre_cooling_active=pre_cool_active,
        pre_cooling_offset_c=pre_cool_offset,
        pre_cooling_target_temp_c=cool_cmd_target if pre_cool_active else None,
        pre_cooling_base_temp_c=(
            min(pre_cool_bases) if (pre_cool_active and pre_cool_bases) else None
        ),
        moisture_winner_id=moisture_winner.growbox_id if moisture_winner is not None else None,
        thermal_winner_id=thermal_winner.growbox_id if thermal_winner is not None else None,
        ventilation_winner_id=vent_winner.growbox_id if vent_winner is not None else None,
    )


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
