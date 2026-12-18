"""Device fault aggregation and activity-log emission helpers for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant

from ..adapters import AcInfinityUisAdapter, HardwareAdapter, SwitchedDimmerAdapter
from ..const import (
    CONF_GROW_LIGHT,
    CONF_PPFD_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
)
from ..engine import ControllerStatus, FusedChannelResult, PriorityTier, TickResult
from ..identifiers import strip_actuator_role_prefix
from ..logbook import (
    ActivityDebouncer,
    async_fire_activity_event,
    priority_code,
    resolve_device_and_status_entity,
)
from ..lung_room import LungRoomDomainCoordinator
from ..repairs import collect_referenced_sensor_entities
from ..telemetry import opt_str as _opt_str

if TYPE_CHECKING:
    from . import IrrigationZoneRuntime

_TARGETED_SAFETY_FAULT_CODES: frozenset[str] = frozenset(
    {
        "exhaust_fan_failure",
        "circulation_fan_failure",
        "heater_no_power",
        "cooler_no_power",
    }
)


def _is_entity_unavailable(hass: HomeAssistant, entity_id: str) -> bool:
    st = hass.states.get(entity_id)
    return st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE)


class _FaultAccumulator:
    """Ordered deduplicating collector for fault reason keys and affected entity IDs."""

    __slots__ = ("affected", "reasons")

    def __init__(self) -> None:
        self.reasons: list[str] = []
        self.affected: list[str] = []

    def add_reason(self, reason: str) -> None:
        if reason not in self.reasons:
            self.reasons.append(reason)

    def add_entity(self, entity_id: str) -> None:
        if entity_id not in self.affected:
            self.affected.append(entity_id)

    def add(self, reason: str, entity_id: str) -> None:
        self.add_reason(reason)
        self.add_entity(entity_id)


def _collect_sensor_and_adapter_faults(
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    temp_res: FusedChannelResult,
    rh_res: FusedChannelResult,
    adapters: Mapping[str, HardwareAdapter],
) -> None:
    if temp_res.degraded or rh_res.degraded:
        acc.add_reason("sensor_degraded")
        for eid in (
            *temp_res.unavailable_sensor_ids,
            *temp_res.rejected_outlier_ids,
            *rh_res.unavailable_sensor_ids,
            *rh_res.rejected_outlier_ids,
        ):
            acc.add_entity(eid)

    for act_id, adapter in adapters.items():
        for eid in adapter.watched_entity_ids:
            if _is_entity_unavailable(hass, eid):
                acc.add("actuator_unavailable", eid)
        if adapter.last_dispatch_failed:
            acc.add_reason("actuator_command_failed")
            for eid in adapter.watched_entity_ids:
                acc.add_entity(eid)
        if (
            isinstance(adapter, (AcInfinityUisAdapter, SwitchedDimmerAdapter))
            and adapter.has_controller_mode_conflict()
        ):
            acc.add("controller_mode_conflict", adapter.mode_entity_id or act_id)


def _collect_lung_room_and_referenced_faults(
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[Any],
    lung_sub: ConfigSubentry | None,
    domain_arbiter: LungRoomDomainCoordinator,
    room_key: str | None,
    room_power_fault_entities: tuple[str, ...],
) -> None:
    if lung_sub is not None:
        for list_key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS):
            for eid in lung_sub.data.get(list_key, ()):
                if isinstance(eid, str) and eid and _is_entity_unavailable(hass, eid):
                    acc.add("lung_room_sensor_unavailable", eid)

    for eid in domain_arbiter.unavailable_room_entities(room_key):
        acc.add("lung_room_actuator_unavailable", eid)
    for eid in domain_arbiter.failed_room_entities(room_key):
        acc.add("actuator_command_failed", eid)
    if domain_arbiter.has_config_mismatch(room_key):
        acc.add_reason("lung_room_config_mismatch")

    # Skip entities already recorded under specific sensor/lung-room faults to avoid duplicates.
    for eid in sorted(collect_referenced_sensor_entities(entry)):
        if eid not in acc.affected and _is_entity_unavailable(hass, eid):
            acc.add("sensor_unavailable", eid)

    for eid in room_power_fault_entities:
        acc.add("lung_room_actuator_no_power", eid)


def _collect_safety_event_faults(
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[Any],
    result: TickResult,
) -> None:
    if result.status is ControllerStatus.FAULT_EMPTY_TANK or any(
        ev.code.endswith("_tank_empty_or_idle") for ev in result.safety_events
    ):
        acc.add_reason("empty_tank")

    for ev in result.safety_events:
        if ev.code == "grow_light_no_power":
            acc.add_reason("grow_light_no_power")
            if (light_eid := _opt_str(entry.data.get(CONF_GROW_LIGHT))) is not None:
                acc.add_entity(light_eid)
            continue
        if ev.code == "grow_light_stuck_on":
            acc.add_reason("grow_light_stuck_on")
            continue
        if ev.code == "ppfd_sensor_occluded":
            acc.add_reason("ppfd_sensor_occluded")
            if (ppfd_eid := _opt_str(entry.options.get(CONF_PPFD_SENSOR))) is not None:
                acc.add_entity(ppfd_eid)
            continue
        # Targeted power/failure events use "<code>:<actuator_id>"; partition on the first ":"
        # because target_id may itself carry a role prefix (e.g. "heater:climate.x").
        base_code, _, target_id = ev.code.partition(":")
        if base_code in _TARGETED_SAFETY_FAULT_CODES:
            acc.add_reason(base_code)
            if target_id:
                acc.add_entity(strip_actuator_role_prefix(target_id))


def collect_device_faults(
    hass: HomeAssistant,
    *,
    entry: ConfigEntry[Any],
    adapters: Mapping[str, HardwareAdapter],
    domain_arbiter: LungRoomDomainCoordinator,
    room_key: str | None,
    lung_sub: ConfigSubentry | None,
    temp_res: FusedChannelResult,
    rh_res: FusedChannelResult,
    result: TickResult,
    in_startup_grace: bool,
    room_power_fault_entities: tuple[str, ...] = (),
) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Collect active device/sensor outage reasons and affected entity IDs."""
    # Suppress cold-boot unavailable/unknown noise until integrations finish initializing.
    if in_startup_grace:
        return (), ()

    acc = _FaultAccumulator()
    _collect_sensor_and_adapter_faults(
        hass,
        acc,
        temp_res=temp_res,
        rh_res=rh_res,
        adapters=adapters,
    )
    _collect_lung_room_and_referenced_faults(
        hass,
        acc,
        entry=entry,
        lung_sub=lung_sub,
        domain_arbiter=domain_arbiter,
        room_key=room_key,
        room_power_fault_entities=room_power_fault_entities,
    )
    _collect_safety_event_faults(acc, entry=entry, result=result)
    return tuple(acc.reasons), tuple(acc.affected)


def emit_safety_and_hold_activities(
    hass: HomeAssistant,
    *,
    entry_id: str,
    growbox_name: str,
    adapters: Mapping[str, HardwareAdapter],
    activity_debouncer: ActivityDebouncer,
    result: TickResult,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    active_holds: Mapping[str, datetime],
    logged_safety_codes: set[str],
    logged_irrigation_safety_codes: set[tuple[str, str]],
    logged_manual_holds: set[str],
    now_utc: datetime,
) -> tuple[set[str], set[tuple[str, str]], set[str]]:
    """Emit rising-edge activity events for P0/P1 safety events and manual holds."""
    device_id, status_eid = resolve_device_and_status_entity(
        hass,
        entry_id=entry_id,
        status_key="status",
    )

    next_safety = _emit_tent_safety_events(
        hass,
        growbox_name=growbox_name,
        status_eid=status_eid,
        device_id=device_id,
        result=result,
        logged_codes=logged_safety_codes,
    )
    next_irr = _emit_irrigation_safety_events(
        hass,
        entry_id=entry_id,
        irrigation_runtimes=irrigation_runtimes,
        logged_codes=logged_irrigation_safety_codes,
    )
    next_holds = _emit_manual_hold_events(
        hass,
        growbox_name=growbox_name,
        status_eid=status_eid,
        device_id=device_id,
        adapters=adapters,
        activity_debouncer=activity_debouncer,
        active_holds=active_holds,
        logged_holds=logged_manual_holds,
        now_utc=now_utc,
    )
    return next_safety, next_irr, next_holds


def _emit_tent_safety_events(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    status_eid: str | None,
    device_id: str | None,
    result: TickResult,
    logged_codes: set[str],
) -> set[str]:
    active_high_codes: set[str] = set()
    for ev in result.safety_events:
        if not ev.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
            continue
        active_high_codes.add(ev.code)
        if ev.code not in logged_codes:
            async_fire_activity_event(
                hass,
                name=growbox_name,
                kind="safety",
                reason_key=ev.code,
                entity_id=status_eid,
                device_id=device_id,
                priority=priority_code(ev.priority),
            )
    return active_high_codes


def _emit_irrigation_safety_events(
    hass: HomeAssistant,
    *,
    entry_id: str,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    logged_codes: set[tuple[str, str]],
) -> set[tuple[str, str]]:
    active_irr_codes: set[tuple[str, str]] = set()
    for z_id, rt in irrigation_runtimes.items():
        for ev in rt.result.safety_events:
            if not ev.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
                continue
            irr_key = (z_id, ev.code)
            active_irr_codes.add(irr_key)
            if irr_key not in logged_codes:
                z_dev_id, z_status_eid = resolve_device_and_status_entity(
                    hass,
                    entry_id=entry_id,
                    status_key="irrigation_status",
                    subentry_id=z_id,
                )
                async_fire_activity_event(
                    hass,
                    name=rt.config.name,
                    kind="safety",
                    reason_key=ev.code,
                    entity_id=z_status_eid,
                    device_id=z_dev_id,
                    priority=priority_code(ev.priority),
                )
    return active_irr_codes


def _emit_manual_hold_events(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    status_eid: str | None,
    device_id: str | None,
    adapters: Mapping[str, HardwareAdapter],
    activity_debouncer: ActivityDebouncer,
    active_holds: Mapping[str, datetime],
    logged_holds: set[str],
    now_utc: datetime,
) -> set[str]:
    # Reset debouncer history on hold start/end so the first autopilot command after a
    # manual hold expires always logs even if within the continuous delta threshold.
    for changed_id in logged_holds ^ set(active_holds):
        activity_debouncer.forget(changed_id)
    for act_id, hold_until in active_holds.items():
        if act_id in logged_holds:
            continue
        adapter = adapters.get(act_id)
        mins = max(1, round((hold_until - now_utc).total_seconds() / 60.0))
        async_fire_activity_event(
            hass,
            name=growbox_name,
            kind="manual_hold",
            reason_key="manual_hold_active",
            entity_id=status_eid,
            device_id=device_id,
            role=adapter.role.value if adapter is not None else None,
            target_entity_id=act_id,
            detail=str(mins),
        )
    return set(active_holds)
