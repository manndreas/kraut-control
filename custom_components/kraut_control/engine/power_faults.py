"""Pure actuator power-plausibility and empty-tank wattage fault checks."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from types import MappingProxyType
from typing import Final, NamedTuple

from ..coercion import clamp_finite_float, ensure_utc, strict_finite_float
from ..const import (
    DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
    DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
    DEFAULT_EMPTY_TANK_MIN_WATTS,
    DEFAULT_FAN_FAULT_MIN_WATTS,
    DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
)
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    PriorityTier,
    SafetyEvent,
    ZoneKind,
    deduplicate_commands,
)


class _PowerFaultPolicy(NamedTuple):
    """Role-specific wattage floor, settle delay, and safety-event metadata."""

    min_watts: float
    settle_seconds: float
    code: str
    message_key: str


_LUNG_ROOM_APPLIANCE_POLICY: Final = _PowerFaultPolicy(
    min_watts=DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
    settle_seconds=DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
    code="lung_room_actuator_no_power",
    message_key="lung_room_actuator_zero_wattage_while_active",
)

# Growbox lights, irrigation pumps, and humidifier/dehumidifier are excluded here because
# dedicated guards handle them; shading covers draw 0 W at rest once positioned.
_ACTUATOR_POWER_FAULT_POLICIES: Final[Mapping[tuple[ZoneKind, ActuatorRole], _PowerFaultPolicy]] = (
    MappingProxyType(
        {
            (ZoneKind.GROWBOX, ActuatorRole.EXHAUST_FAN): _PowerFaultPolicy(
                min_watts=DEFAULT_FAN_FAULT_MIN_WATTS,
                settle_seconds=DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
                code="exhaust_fan_failure",
                message_key="exhaust_fan_zero_wattage_while_active",
            ),
            (ZoneKind.GROWBOX, ActuatorRole.CIRCULATION_FAN): _PowerFaultPolicy(
                min_watts=DEFAULT_FAN_FAULT_MIN_WATTS,
                settle_seconds=DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
                code="circulation_fan_failure",
                message_key="circulation_fan_zero_wattage_while_active",
            ),
            (ZoneKind.GROWBOX, ActuatorRole.HEATER): _PowerFaultPolicy(
                min_watts=DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
                settle_seconds=DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
                code="heater_no_power",
                message_key="heater_zero_wattage_while_active",
            ),
            (ZoneKind.GROWBOX, ActuatorRole.COOLER): _PowerFaultPolicy(
                min_watts=DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
                settle_seconds=DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
                code="cooler_no_power",
                message_key="cooler_zero_wattage_while_active",
            ),
            (ZoneKind.LUNG_ROOM, ActuatorRole.ROOM_VENTILATION): _PowerFaultPolicy(
                min_watts=DEFAULT_FAN_FAULT_MIN_WATTS,
                settle_seconds=DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
                code="lung_room_actuator_no_power",
                message_key="lung_room_actuator_zero_wattage_while_active",
            ),
            (ZoneKind.LUNG_ROOM, ActuatorRole.DEHUMIDIFIER): _LUNG_ROOM_APPLIANCE_POLICY,
            (ZoneKind.LUNG_ROOM, ActuatorRole.HUMIDIFIER): _LUNG_ROOM_APPLIANCE_POLICY,
            (ZoneKind.LUNG_ROOM, ActuatorRole.COOLER): _LUNG_ROOM_APPLIANCE_POLICY,
            (ZoneKind.LUNG_ROOM, ActuatorRole.HEATER): _LUNG_ROOM_APPLIANCE_POLICY,
        }
    )
)

_EMPTY_TANK_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER}
)


def _is_held_or_excluded(act: ActuatorStateSnapshot, now_utc: datetime) -> bool:
    """Return True when ``act`` has an active exclusion or manual hold at UTC ``now_utc``."""
    if act.excluded and (act.excluded_until is None or ensure_utc(act.excluded_until) > now_utc):
        return True
    return act.manual_hold_until is not None and ensure_utc(act.manual_hold_until) > now_utc


def _command_is_active(cmd: ActuatorCommand) -> bool:
    """Return True when ``cmd`` actively commands power to at least one output channel."""
    if not cmd.turn_on:
        return False
    if cmd.level_pct is None and cmd.secondary_level_pct is None:
        return True
    primary = strict_finite_float(cmd.level_pct)
    secondary = strict_finite_float(cmd.secondary_level_pct)
    return (primary is not None and primary > 0.0) or (secondary is not None and secondary > 0.0)


def _eligible_power_w(
    act: ActuatorStateSnapshot,
    now_utc: datetime,
    settle_seconds: float,
) -> float | None:
    """Return non-negative finite wattage when actuator is on, unheld, unshared, and settled."""
    now = ensure_utc(now_utc)
    if not act.is_on or act.power_sensor_shared or _is_held_or_excluded(act, now):
        return None
    power_w = strict_finite_float(act.power_w)
    if power_w is None or power_w < 0.0:
        return None
    if act.last_changed_at is not None:
        safe_settle = clamp_finite_float(settle_seconds, minimum=0.0)
        elapsed = (now - ensure_utc(act.last_changed_at)).total_seconds()
        # Ignore backward clock steps (elapsed < 0) so NTP jumps cannot blind fault watchdogs.
        if 0.0 <= elapsed < safe_settle:
            return None
    return power_w


def evaluate_actuator_power_faults(
    actuators: Sequence[ActuatorStateSnapshot],
    commands: Sequence[ActuatorCommand],
    now_utc: datetime,
    *,
    zone: ZoneKind = ZoneKind.GROWBOX,
) -> tuple[SafetyEvent, ...]:
    """Check commanded-on actuators for near-zero wattage using role-safe thresholds."""
    now = ensure_utc(now_utc)
    active_cmds: dict[str, tuple[ActuatorCommand, _PowerFaultPolicy]] = {}
    for cmd in deduplicate_commands(commands):
        if not _command_is_active(cmd):
            continue
        policy = _ACTUATOR_POWER_FAULT_POLICIES.get((zone, cmd.role))
        if policy is not None:
            active_cmds[cmd.actuator_id] = (cmd, policy)
    if not active_cmds:
        return ()
    # Prefer the snapshot whose role matches the winning command on multi-role shared IDs,
    # while still allowing single-adapter dual-mode entities (e.g. Lung-Room split AC).
    exact_role_ids = {
        act.actuator_id
        for act in actuators
        if (entry := active_cmds.get(act.actuator_id)) is not None and act.role is entry[0].role
    }
    seen_ids: set[str] = set()
    events: list[SafetyEvent] = []
    for act in actuators:
        entry = active_cmds.get(act.actuator_id)
        if entry is None or act.actuator_id in seen_ids:
            continue
        cmd, policy = entry
        if act.actuator_id in exact_role_ids and act.role is not cmd.role:
            continue
        seen_ids.add(act.actuator_id)
        power_w = _eligible_power_w(act, now, policy.settle_seconds)
        if power_w is not None and power_w < policy.min_watts:
            events.append(
                SafetyEvent(
                    code=policy.code,
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key=policy.message_key,
                    zone=zone,
                    target_id=act.actuator_id,
                )
            )
    return tuple(events)


def check_empty_tank_wattage(
    actuators: Sequence[ActuatorStateSnapshot],
    now_utc: datetime,
    safety_events: list[SafetyEvent],
) -> frozenset[str]:
    """Detect humidifier/dehumidifier empty-tank faults via smart-plug wattage."""
    now = ensure_utc(now_utc)
    fault_ids: set[str] = set()
    for act in actuators:
        if act.role not in _EMPTY_TANK_ROLES or act.actuator_id in fault_ids:
            continue
        power_w = _eligible_power_w(act, now, DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS)
        if power_w is not None and power_w < DEFAULT_EMPTY_TANK_MIN_WATTS:
            fault_ids.add(act.actuator_id)
            safety_events.append(
                SafetyEvent(
                    code=f"{act.role.value}_tank_empty_or_idle",
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key="appliance_low_wattage_check_tank",
                    target_id=act.actuator_id,
                )
            )
    return frozenset(fault_ids)
