"""Domain-level Multi-Tent Lung-Room Arbiter (`engine/arbiter.py`, ADR-1 & ADR-2)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from ..const import DEFAULT_LUNG_ROOM_MAX_RH_PCT
from .models import (
    ActuatorCommand,
    ActuatorRole,
    GrowthPhase,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    PriorityTier,
)

# Within identical PriorityTier, mold-sensitive late stages outrank vegetative humidity wishes
_PHASE_SENSITIVITY_RANK: Final[Mapping[GrowthPhase, int]] = {
    GrowthPhase.DRYING: 0,
    GrowthPhase.LATE_FLOWER: 1,
    GrowthPhase.EARLY_FLOWER: 2,
    GrowthPhase.STRETCH: 3,
    GrowthPhase.CURING: 4,
    GrowthPhase.LATE_VEG: 5,
    GrowthPhase.EARLY_VEG: 6,
    GrowthPhase.SEEDLING: 7,
}


@dataclass(frozen=True, slots=True)
class SharedLungRoomTargets:
    """Entity IDs of shared conditioning hardware inside one physical Lung Room."""

    ventilation_id: str | None = None
    dehumidifier_id: str | None = None
    humidifier_id: str | None = None
    cooler_id: str | None = None
    heater_id: str | None = None
    shading_cover_ids: tuple[str, ...] = ()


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


def arbitrate_lung_room(
    demands: Sequence[LungRoomDemand],
    targets: SharedLungRoomTargets,
) -> LungRoomArbitrationResult:
    """Arbitrate competing Lung-Room requests from ``1..N`` growboxes deterministically.

    Rules (ADR-1 & ADR-2):
    - Window-open pause and the strictest ``max_room_rh_pct`` mold ceiling apply globally.
    - Only ``AUTOPILOT`` demands emit live hardware commands; ``ADVISOR`` / ``STANDBY``
      tents never hijack shared room hardware.
    - When all participating growboxes are in ``STANDBY`` (or no active ``AUTOPILOT``
      tent remains), ``all_standby=True`` signals the domain coordinator to release or
      restore the room's standby baseline preset.
    - When *Tent A (Seedling/Veg)* wants humidification while *Tent B (Late Flower /
      Drying)* needs dehumidification, the higher-priority / mold-sensitive stage wins,
      preventing conflicting humidify + dehumidify activation.
    """
    active = [d for d in demands if d.operating_mode is OperatingMode.AUTOPILOT]
    rh_source = active if active else demands
    effective_max_rh = (
        min(d.max_room_rh_pct for d in rh_source) if rh_source else DEFAULT_LUNG_ROOM_MAX_RH_PCT
    )
    window_open = any(d.window_open for d in demands)

    if not active:
        return LungRoomArbitrationResult(
            all_standby=True,
            winning_growbox_id=None,
            winning_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
            effective_max_room_rh_pct=effective_max_rh,
            window_open_paused=window_open,
            transient_ventilation_throttled=False,
            commands=(),
            status=(LungRoomStatus.PAUSED_WINDOW_OPEN if window_open else LungRoomStatus.STANDBY),
        )

    ranked = sorted(
        active,
        key=lambda d: (int(d.priority), _PHASE_SENSITIVITY_RANK[d.phase], d.growbox_id),
    )
    leader = ranked[0]

    commands: list[ActuatorCommand] = []

    if window_open:
        # Pause active room conditioning while windows are open to avoid wasting energy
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
        return LungRoomArbitrationResult(
            all_standby=False,
            winning_growbox_id=leader.growbox_id,
            winning_priority=leader.priority,
            effective_max_room_rh_pct=effective_max_rh,
            window_open_paused=True,
            transient_ventilation_throttled=False,
            commands=tuple(commands),
            status=LungRoomStatus.PAUSED_WINDOW_OPEN,
        )

    # Moisture arbitration: any dehumidification demand from a higher/equal priority wins
    dehum_demands = [d for d in ranked if d.request_dehumidify]
    hum_demands = [d for d in ranked if d.request_humidify]

    run_dehum = False
    run_hum = False
    moisture_prio = leader.priority
    if dehum_demands and hum_demands:
        top_dehum = dehum_demands[0]
        top_hum = hum_demands[0]
        if (int(top_dehum.priority), _PHASE_SENSITIVITY_RANK[top_dehum.phase]) <= (
            int(top_hum.priority),
            _PHASE_SENSITIVITY_RANK[top_hum.phase],
        ):
            run_dehum = True
            moisture_prio = top_dehum.priority
        else:
            run_hum = True
            moisture_prio = top_hum.priority
    elif dehum_demands:
        run_dehum = True
        moisture_prio = dehum_demands[0].priority
    elif hum_demands:
        run_hum = True
        moisture_prio = hum_demands[0].priority

    # Thermal arbitration: cooling vs heating mutual exclusion
    cool_demands = [d for d in ranked if d.request_cool]
    heat_demands = [d for d in ranked if d.request_heat]
    run_cool = False
    run_heat = False
    if cool_demands and heat_demands:
        if (int(cool_demands[0].priority), _PHASE_SENSITIVITY_RANK[cool_demands[0].phase]) <= (
            int(heat_demands[0].priority),
            _PHASE_SENSITIVITY_RANK[heat_demands[0].phase],
        ):
            run_cool = True
        else:
            run_heat = True
    elif cool_demands:
        run_cool = True
    elif heat_demands:
        run_heat = True

    if targets.dehumidifier_id is not None:
        commands.append(
            ActuatorCommand(
                actuator_id=targets.dehumidifier_id,
                role=ActuatorRole.DEHUMIDIFIER,
                turn_on=run_dehum,
                level_pct=effective_max_rh - 5.0 if run_dehum else None,
                priority=moisture_prio,
                reason_key="arbiter_room_dehumidify" if run_dehum else "idle",
            )
        )
    if targets.humidifier_id is not None:
        hum_level: float | None = None
        if run_hum and hum_demands:
            raw_hum_target = hum_demands[0].target_room_rh_pct
            resolved_hum = (
                raw_hum_target if raw_hum_target is not None else min(effective_max_rh - 3.0, 55.0)
            )
            hum_level = round(min(effective_max_rh - 2.0, max(30.0, resolved_hum)), 1)
        commands.append(
            ActuatorCommand(
                actuator_id=targets.humidifier_id,
                role=ActuatorRole.HUMIDIFIER,
                turn_on=run_hum,
                level_pct=hum_level,
                priority=moisture_prio,
                reason_key="arbiter_room_humidify" if run_hum else "idle",
            )
        )
    cool_target_temp = cool_demands[0].target_room_temp_c if (run_cool and cool_demands) else None
    heat_target_temp = heat_demands[0].target_room_temp_c if (run_heat and heat_demands) else None
    effective_min_temp = max(d.min_room_temp_c for d in active)
    effective_max_temp = min(d.max_room_temp_c for d in active)
    if cool_target_temp is not None:
        cool_target_temp = round(max(effective_min_temp, cool_target_temp), 1)
    if heat_target_temp is not None:
        heat_target_temp = round(min(effective_max_temp, heat_target_temp), 1)
    if targets.cooler_id is not None and targets.cooler_id == targets.heater_id:
        if run_cool:
            commands.append(
                ActuatorCommand(
                    actuator_id=targets.cooler_id,
                    role=ActuatorRole.COOLER,
                    turn_on=True,
                    level_pct=cool_target_temp,
                    preset_mode="cool",
                    priority=cool_demands[0].priority,
                    reason_key="arbiter_room_cool",
                )
            )
        elif run_heat:
            commands.append(
                ActuatorCommand(
                    actuator_id=targets.cooler_id,
                    role=ActuatorRole.HEATER,
                    turn_on=True,
                    level_pct=heat_target_temp,
                    preset_mode="heat",
                    priority=heat_demands[0].priority,
                    reason_key="arbiter_room_heat",
                )
            )
        else:
            commands.append(
                ActuatorCommand(
                    actuator_id=targets.cooler_id,
                    role=ActuatorRole.COOLER,
                    turn_on=False,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    reason_key="idle",
                )
            )
    else:
        if targets.cooler_id is not None:
            commands.append(
                ActuatorCommand(
                    actuator_id=targets.cooler_id,
                    role=ActuatorRole.COOLER,
                    turn_on=run_cool,
                    level_pct=cool_target_temp,
                    priority=(
                        cool_demands[0].priority if run_cool else PriorityTier.P3_AGRONOMIC_TARGET
                    ),
                    reason_key="arbiter_room_cool" if run_cool else "idle",
                )
            )
        if targets.heater_id is not None:
            commands.append(
                ActuatorCommand(
                    actuator_id=targets.heater_id,
                    role=ActuatorRole.HEATER,
                    turn_on=run_heat,
                    level_pct=heat_target_temp,
                    priority=(
                        heat_demands[0].priority if run_heat else PriorityTier.P3_AGRONOMIC_TARGET
                    ),
                    reason_key="arbiter_room_heat" if run_heat else "idle",
                )
            )

    # Room ventilation: boost for dehumidification/cooling vs throttling for humidification
    effective_min_vent = max(d.min_room_ventilation_pct for d in active)
    effective_max_vent = max(effective_min_vent, min(d.max_room_ventilation_pct for d in active))
    throttled = False
    boost_outranks_throttle = False
    if targets.ventilation_id is not None:
        boost_demands = [
            d
            for d in ranked
            if not d.throttle_ventilation
            and d.desired_ventilation_pct is not None
            and d.desired_ventilation_pct > 0.0
        ]
        throttle_demands = [d for d in hum_demands if d.throttle_ventilation]
        boost_outranks_throttle = bool(boost_demands) and (
            not (run_hum and throttle_demands)
            or (int(boost_demands[0].priority), _PHASE_SENSITIVITY_RANK[boost_demands[0].phase])
            <= (
                int(throttle_demands[0].priority),
                _PHASE_SENSITIVITY_RANK[throttle_demands[0].phase],
            )
        )
        if boost_outranks_throttle:
            raw_vent_pct = max(
                d.desired_ventilation_pct
                for d in boost_demands
                if d.desired_ventilation_pct is not None
            )
            has_p1_mold = any(d.room_mold_breach for d in boost_demands)
            ceiling = 100.0 if has_p1_mold else effective_max_vent
            vent_pct = round(max(effective_min_vent, min(ceiling, raw_vent_pct)), 1)
            commands.append(
                ActuatorCommand(
                    actuator_id=targets.ventilation_id,
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=vent_pct,
                    priority=boost_demands[0].priority,
                    reason_key="arbiter_room_ventilation_boost",
                )
            )
        elif run_hum and throttle_demands:
            throttled = True
            throttle_pct = round(effective_min_vent, 1)
            commands.append(
                ActuatorCommand(
                    actuator_id=targets.ventilation_id,
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=throttle_pct > 0.0,
                    level_pct=throttle_pct,
                    priority=moisture_prio,
                    reason_key="arbiter_throttle_for_humidification",
                )
            )

    close_shades = run_cool and any(d.close_shading for d in cool_demands)
    for cover_id in targets.shading_cover_ids:
        commands.append(
            ActuatorCommand(
                actuator_id=cover_id,
                role=ActuatorRole.SHADING_COVER,
                turn_on=close_shades,
                level_pct=85.0 if close_shades else 0.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="solar_heat_gain_shading" if close_shades else "shading_open",
            )
        )

    room_mold_breach = any(d.room_mold_breach for d in active)
    vent_boost_active = bool(targets.ventilation_id is not None and boost_outranks_throttle)
    if room_mold_breach:
        room_status = LungRoomStatus.MOLD_GUARD
    elif run_dehum and targets.dehumidifier_id is not None:
        room_status = LungRoomStatus.DEHUMIDIFYING
    elif run_hum and targets.humidifier_id is not None:
        room_status = LungRoomStatus.HUMIDIFYING
    elif run_cool and targets.cooler_id is not None:
        room_status = LungRoomStatus.COOLING
    elif run_heat and targets.heater_id is not None:
        room_status = LungRoomStatus.HEATING
    elif throttled:
        room_status = LungRoomStatus.VENTILATION_THROTTLED
    elif vent_boost_active:
        room_status = LungRoomStatus.VENTILATION_BOOST
    else:
        room_status = LungRoomStatus.IDLE

    return LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id=leader.growbox_id,
        winning_priority=leader.priority,
        effective_max_room_rh_pct=effective_max_rh,
        window_open_paused=False,
        transient_ventilation_throttled=throttled,
        commands=_deduplicate_commands(commands),
        status=room_status,
    )


def _deduplicate_commands(commands: Sequence[ActuatorCommand]) -> tuple[ActuatorCommand, ...]:
    """Ensure each shared entity ID receives at most one winning command per tick."""
    by_id: dict[str, ActuatorCommand] = {}
    for cmd in commands:
        prev = by_id.get(cmd.actuator_id)
        if prev is None:
            by_id[cmd.actuator_id] = cmd
            continue
        if (cmd.turn_on and not prev.turn_on) or (
            cmd.turn_on == prev.turn_on and int(cmd.priority) < int(prev.priority)
        ):
            by_id[cmd.actuator_id] = cmd
    return tuple(by_id.values())
