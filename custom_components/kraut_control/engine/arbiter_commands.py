"""Lung-Room arbiter command builders for appliances, ventilation, shading, and safety lockouts."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Final

from ..coercion import clamp_finite_float, clamp_pct, finite_or, strict_finite_float
from ..const import (
    DEFAULT_CO2_VENT_BOOST_PCT,
    DEFAULT_LIMIT_MIN_DELTA_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_CYCLE_OFF_SECONDS,
    DEFAULT_MIN_CYCLE_ON_SECONDS,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
)
from .cycle_guards import (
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
    PriorityTier,
)

if TYPE_CHECKING:
    from .arbiter import SharedLungRoomTargets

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

# Within identical PriorityTier, mold-sensitive late stages outrank vegetative humidity wishes.
PHASE_SENSITIVITY_RANK: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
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

# Phases with significant floral/terpene odor where optional Lung-Room negative pressure applies.
_LUNG_ROOM_ODOR_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
        GrowthPhase.DRYING,
    }
)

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


@dataclass(frozen=True, slots=True)
class _VentBounds:
    """Resolved room ventilation speed bounds, quiet ceiling, and odor negative-pressure setup."""

    effective_min_vent: float
    effective_max_vent: float
    mid_vent_cap: float
    quiet_ceiling: float
    odor_neg_active: bool
    odor_offset: float


def axis_demand_rank(demand: LungRoomDemand, axis_priority: PriorityTier) -> tuple[int, int]:
    """Return deterministic ``(priority, phase_sensitivity)`` ranking tuple for one axis."""
    return (int(axis_priority), PHASE_SENSITIVITY_RANK[demand.phase])


def effective_vent_priority(demand: LungRoomDemand) -> PriorityTier:
    """Elevate ventilation boost priority to at least P1 during an active room mold breach."""
    if demand.room_mold_breach:
        return min(demand.ventilation_priority, PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return demand.ventilation_priority


def _is_cold_outdoor_heating_conflict(demand: LungRoomDemand, *, run_heat: bool) -> bool:
    """Return True when cold unrecovered outdoor air conflicts with active room heating."""
    return demand.heat_vs_dehum_cold_outdoor or (run_heat and demand.cold_outdoor_unrecovered)


def build_window_open_commands(targets: SharedLungRoomTargets) -> tuple[ActuatorCommand, ...]:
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


def build_fire_shutdown_commands(targets: SharedLungRoomTargets) -> tuple[ActuatorCommand, ...]:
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


def build_moisture_commands(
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


def _resolve_thermal_target_temps(
    active: Sequence[LungRoomDemand],
    cool_demands: Sequence[LungRoomDemand],
    heat_demands: Sequence[LungRoomDemand],
    *,
    run_cool: bool,
    run_heat: bool,
) -> tuple[float | None, float | None]:
    """Honor strictest same-direction room temperature setpoints within shared min/max bounds."""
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
        finite_or(d.min_room_temp_c, DEFAULT_LUNG_ROOM_MIN_TEMP_C) for d in active
    )
    effective_max_temp = min(
        finite_or(d.max_room_temp_c, DEFAULT_LUNG_ROOM_MAX_TEMP_C) for d in active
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
    return cool_target_temp, heat_target_temp


def _build_shared_climate_command(
    climate_id: str,
    cool_demands: Sequence[LungRoomDemand],
    heat_demands: Sequence[LungRoomDemand],
    *,
    run_cool: bool,
    run_heat: bool,
    cool_target_temp: float | None,
    heat_target_temp: float | None,
    cool_quiet_paused: bool,
    heat_quiet_paused: bool,
) -> ActuatorCommand:
    """Build a single command with explicit cool/heat preset_mode for a shared climate entity."""
    if run_cool:
        return ActuatorCommand(
            actuator_id=climate_id,
            role=ActuatorRole.COOLER,
            turn_on=True,
            level_pct=cool_target_temp,
            preset_mode="cool",
            priority=cool_demands[0].thermal_priority,
            reason_key="arbiter_room_cool",
        )
    if run_heat:
        return ActuatorCommand(
            actuator_id=climate_id,
            role=ActuatorRole.HEATER,
            turn_on=True,
            level_pct=heat_target_temp,
            preset_mode="heat",
            priority=heat_demands[0].thermal_priority,
            reason_key="arbiter_room_heat",
        )
    quiet_paused = cool_quiet_paused or heat_quiet_paused
    return ActuatorCommand(
        actuator_id=climate_id,
        role=ActuatorRole.COOLER,
        turn_on=False,
        priority=(
            PriorityTier.P4_COMFORT_AND_EFFICIENCY
            if quiet_paused
            else PriorityTier.P3_AGRONOMIC_TARGET
        ),
        reason_key=ARBITER_REASON_QUIET_HOURS_PAUSED if quiet_paused else "idle",
    )


def _opposing_thermal_p1_priority(
    demands: Sequence[LungRoomDemand], *, is_running: bool
) -> PriorityTier | None:
    """Return P0/P1 thermal priority of an active opposing side, or None."""
    if (
        is_running
        and demands
        and demands[0].thermal_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ):
        return demands[0].thermal_priority
    return None


def build_thermal_commands(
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
    cool_target_temp, heat_target_temp = _resolve_thermal_target_temps(
        active,
        cool_demands,
        heat_demands,
        run_cool=run_cool,
        run_heat=run_heat,
    )

    if targets.cooler_id is not None and targets.cooler_id == targets.heater_id:
        shared_cmd = _build_shared_climate_command(
            targets.cooler_id,
            cool_demands,
            heat_demands,
            run_cool=run_cool,
            run_heat=run_heat,
            cool_target_temp=cool_target_temp,
            heat_target_temp=heat_target_temp,
            cool_quiet_paused=cool_quiet_paused,
            heat_quiet_paused=heat_quiet_paused,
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

    opposing_heat_p1 = _opposing_thermal_p1_priority(heat_demands, is_running=run_heat)
    opposing_cool_p1 = _opposing_thermal_p1_priority(cool_demands, is_running=run_cool)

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


def _build_balanced_ventilation_command(
    vent_id: str,
    throttle_demands: Sequence[LungRoomDemand],
    *,
    bounds: _VentBounds,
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
            PHASE_SENSITIVITY_RANK[item[0].phase],
            item[0].growbox_id,
        ),
    )
    span = 1.0 - _BALANCED_COOL_HUM_MIN_SHARE
    raw_balanced = bounds.effective_min_vent + (
        (best_share - _BALANCED_COOL_HUM_MIN_SHARE) / span
    ) * (bounds.mid_vent_cap - bounds.effective_min_vent)
    balanced_ceiling = min(bounds.quiet_ceiling, bounds.mid_vent_cap)
    balanced_pct = round(max(bounds.effective_min_vent, min(balanced_ceiling, raw_balanced)), 1)
    if balanced_pct <= round(bounds.effective_min_vent, 1):
        return None
    cmd, is_active = _make_vent_command(
        vent_id,
        balanced_pct,
        ceiling=balanced_ceiling,
        odor_neg_active=bounds.odor_neg_active,
        odor_offset=bounds.odor_offset,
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


def _resolve_vent_bounds(
    targets: SharedLungRoomTargets,
    active: Sequence[LungRoomDemand],
    *,
    quiet_active: bool,
    effective_quiet_max_vent: float | None,
) -> _VentBounds:
    """Resolve effective min/max ventilation caps, quiet ceiling, and odor negative pressure."""
    effective_min_vent = max(
        clamp_pct(d.min_room_ventilation_pct, default=DEFAULT_MIN_ROOM_VENTILATION_PCT)
        for d in active
    )
    effective_max_vent = max(
        effective_min_vent,
        min(
            clamp_pct(d.max_room_ventilation_pct, default=DEFAULT_MAX_ROOM_VENTILATION_PCT)
            for d in active
        ),
    )
    mid_vent_cap = effective_min_vent + 0.6 * (effective_max_vent - effective_min_vent)
    odor_offset = clamp_pct(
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
    return _VentBounds(
        effective_min_vent=effective_min_vent,
        effective_max_vent=effective_max_vent,
        mid_vent_cap=mid_vent_cap,
        quiet_ceiling=quiet_ceiling,
        odor_neg_active=odor_neg_active,
        odor_offset=odor_offset,
    )


def _filter_vent_boost_demands(
    ranked: Sequence[LungRoomDemand],
    *,
    run_heat: bool,
    run_dehum: bool,
    has_dehumidifier: bool,
) -> list[LungRoomDemand]:
    """Collect and filter ranked KWL boost demands against active heating and room dehumidifiers."""
    boost_demands = sorted(
        (
            d
            for d in ranked
            if not d.throttle_ventilation
            and (desired := strict_finite_float(d.desired_ventilation_pct)) is not None
            and desired > 0.0
        ),
        key=lambda d: (*axis_demand_rank(d, effective_vent_priority(d)), d.growbox_id),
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
        and has_dehumidifier
        and all(
            _is_cold_outdoor_heating_conflict(d, run_heat=run_heat)
            and not d.room_mold_breach
            and not d.ventilation_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
            for d in boost_demands
        )
    ):
        return []
    return boost_demands


def _evaluate_single_vent_boost(
    demand: LungRoomDemand,
    *,
    bounds: _VentBounds,
    quiet_active: bool,
    effective_quiet_max_vent: float | None,
    run_heat: bool,
) -> _EvaluatedVentBoost:
    """Evaluate one demand's KWL boost against its own tier ceiling and quiet/cold-outdoor caps."""
    raw = clamp_finite_float(demand.desired_ventilation_pct or 0.0, minimum=0.0, maximum=100.0)
    unconstrained_raw = (
        max(raw, DEFAULT_CO2_VENT_BOOST_PCT) if _is_co2_only_vent_demand(demand) else 100.0
    )
    if demand.room_mold_breach:
        return _EvaluatedVentBoost(
            applied_pct=max(bounds.effective_min_vent, min(100.0, raw)),
            ceiling_pct=100.0,
            quiet_capped=False,
            unclamped_quiet_pct=100.0,
            unclamped_room_pct=100.0,
            p1_non_mold=False,
        )
    if demand.ventilation_priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
        capped = max(bounds.effective_min_vent, min(bounds.effective_max_vent, raw))
        return _EvaluatedVentBoost(
            applied_pct=capped,
            ceiling_pct=bounds.effective_max_vent,
            quiet_capped=False,
            unclamped_quiet_pct=unconstrained_raw,
            unclamped_room_pct=unconstrained_raw,
            p1_non_mold=True,
        )

    cold_conflict = _is_cold_outdoor_heating_conflict(demand, run_heat=run_heat)
    p3_cap = bounds.mid_vent_cap if cold_conflict else bounds.effective_max_vent
    unclamped_without_quiet = min(p3_cap, raw)
    unclamped_room = unclamped_without_quiet if cold_conflict else min(100.0, unconstrained_raw)
    if quiet_active and effective_quiet_max_vent is not None:
        # Never let odor negative pressure exceed mid_vent_cap when quiet ceiling is higher.
        p3_ceiling = min(bounds.quiet_ceiling, p3_cap)
        return _EvaluatedVentBoost(
            applied_pct=max(bounds.effective_min_vent, min(p3_ceiling, unclamped_without_quiet)),
            ceiling_pct=p3_ceiling,
            quiet_capped=bounds.quiet_ceiling < unclamped_without_quiet,
            unclamped_quiet_pct=unclamped_without_quiet,
            unclamped_room_pct=unclamped_room,
            p1_non_mold=False,
        )
    return _EvaluatedVentBoost(
        applied_pct=max(bounds.effective_min_vent, min(p3_cap, raw)),
        ceiling_pct=p3_cap,
        quiet_capped=False,
        unclamped_quiet_pct=unclamped_without_quiet,
        unclamped_room_pct=unclamped_room,
        p1_non_mold=False,
    )


def _evaluate_vent_boost_demands(
    boost_demands: Sequence[LungRoomDemand],
    *,
    bounds: _VentBounds,
    quiet_active: bool,
    effective_quiet_max_vent: float | None,
    run_heat: bool,
) -> tuple[float, float, bool, LimitInfo | None]:
    """Select the winning KWL boost percentage, ceiling, quiet-capped flag, and optional LimitInfo."""
    # Cap each boost demand against its own authority ceiling so a P3 tent cannot
    # piggyback on another tent's P1 override to exceed quiet-hours limits.
    evaluated_boosts = [
        _evaluate_single_vent_boost(
            demand,
            bounds=bounds,
            quiet_active=quiet_active,
            effective_quiet_max_vent=effective_quiet_max_vent,
            run_heat=run_heat,
        )
        for demand in boost_demands
    ]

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


def _build_throttle_ventilation_command(
    vent_id: str,
    throttle_demands: Sequence[LungRoomDemand],
    *,
    bounds: _VentBounds,
    run_cool: bool,
    has_cooler: bool,
    moisture_prio: PriorityTier,
) -> tuple[list[ActuatorCommand], bool, bool, LungRoomDemand | None]:
    """Build either a balanced cool/humidify KWL command or a baseline humidification throttle."""
    # When no closed-room AC is running and cooling urgency is significant (>= 35%), blend
    # KWL smoothly toward a moderate middle ground instead of a binary min_vent -> P1 jump.
    if (
        not (run_cool and has_cooler)
        and (
            balanced := _build_balanced_ventilation_command(
                vent_id,
                throttle_demands,
                bounds=bounds,
            )
        )
        is not None
    ):
        return balanced

    throttle_pct = round(bounds.effective_min_vent, 1)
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
        vent_id,
        throttle_pct,
        ceiling=bounds.quiet_ceiling,
        odor_neg_active=bounds.odor_neg_active,
        odor_offset=bounds.odor_offset,
        priority=moisture_prio,
        reason_key="arbiter_throttle_for_humidification",
        limit=throttle_limit,
        allow_full_off=False,
    )
    return ([throttle_cmd], True, False, throttle_demands[0])


def build_ventilation_commands(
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

    bounds = _resolve_vent_bounds(
        targets,
        active,
        quiet_active=quiet_active,
        effective_quiet_max_vent=effective_quiet_max_vent,
    )
    boost_demands = _filter_vent_boost_demands(
        ranked,
        run_heat=run_heat,
        run_dehum=run_dehum,
        has_dehumidifier=targets.dehumidifier_id is not None,
    )
    throttle_demands = [d for d in hum_demands if d.throttle_ventilation]
    boost_outranks_throttle = bool(boost_demands) and (
        not (run_hum and throttle_demands)
        or axis_demand_rank(boost_demands[0], effective_vent_priority(boost_demands[0]))
        <= axis_demand_rank(throttle_demands[0], throttle_demands[0].moisture_priority)
    )
    if boost_outranks_throttle:
        vent_pct, ceiling, best_quiet_capped, vent_limit = _evaluate_vent_boost_demands(
            boost_demands,
            bounds=bounds,
            quiet_active=quiet_active,
            effective_quiet_max_vent=effective_quiet_max_vent,
            run_heat=run_heat,
        )
        co2_only_boost = all(_is_co2_only_vent_demand(d) for d in boost_demands)
        reason_key = (
            ARBITER_REASON_QUIET_HOURS_CAP
            if best_quiet_capped
            else ("arbiter_co2_fresh_air_boost" if co2_only_boost else ARBITER_REASON_VENT_BOOST)
        )
        boost_cmd, is_active = _make_vent_command(
            targets.ventilation_id,
            vent_pct,
            ceiling=ceiling,
            odor_neg_active=bounds.odor_neg_active,
            odor_offset=bounds.odor_offset,
            priority=effective_vent_priority(boost_demands[0]),
            reason_key=reason_key,
            limit=vent_limit,
        )
        boost_winner = next((d for d in boost_demands if d.room_mold_breach), boost_demands[0])
        return ([boost_cmd], False, is_active, boost_winner if is_active else None)

    if run_hum and throttle_demands:
        return _build_throttle_ventilation_command(
            targets.ventilation_id,
            throttle_demands,
            bounds=bounds,
            run_cool=run_cool,
            has_cooler=targets.cooler_id is not None,
            moisture_prio=moisture_prio,
        )

    if bounds.odor_neg_active:
        odor_cmd, _ = _make_vent_command(
            targets.ventilation_id,
            round(bounds.effective_min_vent, 1),
            ceiling=bounds.quiet_ceiling,
            odor_neg_active=True,
            odor_offset=bounds.odor_offset,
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


def build_shading_commands(
    targets: SharedLungRoomTargets,
    cool_demands: Sequence[LungRoomDemand],
    *,
    run_cool: bool,
    quiet_active: bool,
) -> list[ActuatorCommand]:
    """Build solar-shading cover commands, suppressed during Lung-Room quiet hours."""
    if quiet_active:
        return []
    close_shades = run_cool and any(d.close_shading for d in cool_demands)
    return [
        ActuatorCommand(
            actuator_id=cover_id,
            role=ActuatorRole.SHADING_COVER,
            turn_on=close_shades,
            level_pct=85.0 if close_shades else 0.0,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="solar_heat_gain_shading" if close_shades else "shading_open",
        )
        for cover_id in targets.shading_cover_ids
    ]
