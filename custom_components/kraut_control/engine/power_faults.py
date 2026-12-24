"""Pure actuator power-plausibility and empty-tank wattage fault checks."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from datetime import datetime
from types import MappingProxyType
from typing import Final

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
)

_LUNG_ROOM_APPLIANCE_POLICY: Final[tuple[float, float, str, str]] = (
    DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
    DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
    "lung_room_actuator_no_power",
    "lung_room_actuator_zero_wattage_while_active",
)

# (zone, role) -> (min_watts, settle_s, code_base, message_key). Growbox lights and
# humidifier/dehumidifier are excluded here because dedicated guards handle them.
_ACTUATOR_POWER_FAULT_POLICIES: Final[
    Mapping[tuple[ZoneKind, ActuatorRole], tuple[float, float, str, str]]
] = MappingProxyType(
    {
        (ZoneKind.GROWBOX, ActuatorRole.EXHAUST_FAN): (
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "exhaust_fan_failure",
            "exhaust_fan_zero_wattage_while_active",
        ),
        (ZoneKind.GROWBOX, ActuatorRole.CIRCULATION_FAN): (
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "circulation_fan_failure",
            "circulation_fan_zero_wattage_while_active",
        ),
        (ZoneKind.GROWBOX, ActuatorRole.HEATER): (
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "heater_no_power",
            "heater_zero_wattage_while_active",
        ),
        (ZoneKind.GROWBOX, ActuatorRole.COOLER): (
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "cooler_no_power",
            "cooler_zero_wattage_while_active",
        ),
        (ZoneKind.LUNG_ROOM, ActuatorRole.ROOM_VENTILATION): (
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (ZoneKind.LUNG_ROOM, ActuatorRole.DEHUMIDIFIER): _LUNG_ROOM_APPLIANCE_POLICY,
        (ZoneKind.LUNG_ROOM, ActuatorRole.HUMIDIFIER): _LUNG_ROOM_APPLIANCE_POLICY,
        (ZoneKind.LUNG_ROOM, ActuatorRole.COOLER): _LUNG_ROOM_APPLIANCE_POLICY,
        (ZoneKind.LUNG_ROOM, ActuatorRole.HEATER): _LUNG_ROOM_APPLIANCE_POLICY,
    }
)


def _eligible_power_w(
    act: ActuatorStateSnapshot,
    now_utc: datetime,
    settle_seconds: float,
) -> float | None:
    """Return finite wattage when actuator is on, unheld, unshared, and past settle delay."""
    if (
        not act.is_on
        or act.power_sensor_shared
        or act.is_held_or_excluded(now_utc)
        or act.power_w is None
        or not math.isfinite(act.power_w)
    ):
        return None
    if (
        act.last_changed_at is not None
        and (now_utc - act.last_changed_at).total_seconds() < settle_seconds
    ):
        return None
    return act.power_w


def evaluate_actuator_power_faults(
    actuators: Sequence[ActuatorStateSnapshot],
    commands: Sequence[ActuatorCommand],
    now_utc: datetime,
    *,
    zone: ZoneKind = ZoneKind.GROWBOX,
) -> tuple[SafetyEvent, ...]:
    """Check commanded-on actuators for near-zero wattage using role-safe thresholds."""
    cmd_by_id = {cmd.actuator_id: cmd for cmd in commands}
    events: list[SafetyEvent] = []
    for act in actuators:
        policy = _ACTUATOR_POWER_FAULT_POLICIES.get((zone, act.role))
        if policy is None:
            continue
        cmd = cmd_by_id.get(act.actuator_id)
        if cmd is None or not cmd.turn_on or (cmd.level_pct is not None and cmd.level_pct <= 0.0):
            continue
        min_watts, settle_seconds, code_base, message_key = policy
        power_w = _eligible_power_w(act, now_utc, settle_seconds)
        if power_w is not None and power_w < min_watts:
            events.append(
                SafetyEvent(
                    code=code_base,
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key=message_key,
                    zone=zone,
                    target_id=act.actuator_id,
                )
            )
    return tuple(events)


def check_empty_tank_wattage(
    actuators: tuple[ActuatorStateSnapshot, ...],
    now_utc: datetime,
    safety_events: list[SafetyEvent],
) -> frozenset[str]:
    """Detect humidifier/dehumidifier empty-tank faults via smart-plug wattage."""
    fault_ids: set[str] = set()
    for act in actuators:
        if act.role not in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER):
            continue
        power_w = _eligible_power_w(act, now_utc, DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS)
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
