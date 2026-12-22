"""Device fault aggregation helpers for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.core import HomeAssistant

from ..adapters import HardwareAdapter
from ..bindings import collect_referenced_sensor_entities, get_role_control
from ..coercion import opt_str as _opt_str
from ..const import (
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ..engine import ActuatorRole, ControllerStatus, FusedChannelResult, TickResult
from ..entity_state import is_missing_or_unavailable
from ..identifiers import strip_actuator_role_prefix
from ..lung_room import LungRoomDomainCoordinator
from ..telemetry import is_state_stale

_TARGETED_SAFETY_FAULT_CODES: frozenset[str] = frozenset(
    {
        "exhaust_fan_failure",
        "circulation_fan_failure",
        "heater_no_power",
        "cooler_no_power",
    }
)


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
            *temp_res.stale_sensor_ids,
            *temp_res.rejected_outlier_ids,
            *rh_res.unavailable_sensor_ids,
            *rh_res.stale_sensor_ids,
            *rh_res.rejected_outlier_ids,
        ):
            acc.add_entity(eid)
        if temp_res.stale_sensor_ids or rh_res.stale_sensor_ids:
            acc.add_reason("sensor_stale")
        if temp_res.probe_spread_detected:
            acc.add_reason("sensor_probe_spread")
            for eid in temp_res.active_sensor_ids:
                acc.add_entity(eid)
        if rh_res.probe_spread_detected:
            acc.add_reason("sensor_probe_spread")
            for eid in rh_res.active_sensor_ids:
                acc.add_entity(eid)

    for act_id, adapter in adapters.items():
        for eid in adapter.watched_entity_ids:
            if is_missing_or_unavailable(hass, eid):
                acc.add("actuator_unavailable", eid)
        if adapter.last_dispatch_failed:
            acc.add_reason("actuator_command_failed")
            for eid in adapter.watched_entity_ids:
                acc.add_entity(eid)
        if adapter.has_controller_mode_conflict():
            acc.add("controller_mode_conflict", adapter.mode_entity_id or act_id)


def _collect_optional_stale_sensor_faults(
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[Any],
    monitor_only_ids: frozenset[str],
    now_utc: datetime | None,
) -> None:
    """Surface frozen VWC, BLE curing jar, PPFD, and CO2 probes as ``sensor_stale`` faults."""
    if now_utc is None:
        return
    stale_candidates: list[tuple[str, float]] = []
    for opt_key in (CONF_PPFD_SENSOR, CONF_CO2_SENSOR):
        if (eid := _opt_str(entry.options.get(opt_key))) is not None:
            stale_candidates.append((eid, DEFAULT_SENSOR_STALENESS_SECONDS))
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            if (vwc_eid := _opt_str(sub.data.get(CONF_SOIL_MOISTURE_SENSOR))) is not None:
                stale_candidates.append((vwc_eid, DEFAULT_SENSOR_STALENESS_SECONDS))
        elif sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER:
            for jar_key in (CONF_CONTAINER_HUMIDITY_SENSOR, CONF_CONTAINER_TEMP_SENSOR):
                if (jar_eid := _opt_str(sub.data.get(jar_key))) is not None:
                    stale_candidates.append((jar_eid, DEFAULT_CURING_SENSOR_STALENESS_SECONDS))
    for eid, max_age in stale_candidates:
        if (
            eid not in acc.affected
            and eid not in monitor_only_ids
            and not is_missing_or_unavailable(hass, eid)
            and is_state_stale(hass.states.get(eid), now_utc=now_utc, max_staleness_seconds=max_age)
        ):
            acc.add("sensor_stale", eid)


def _collect_lung_room_and_referenced_faults(
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[Any],
    lung_sub: ConfigSubentry | None,
    domain_arbiter: LungRoomDomainCoordinator,
    room_key: str | None,
    room_power_fault_entities: tuple[str, ...],
    monitor_only_ids: frozenset[str] = frozenset(),
    now_utc: datetime | None = None,
) -> None:
    if lung_sub is not None:
        for list_key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS):
            for eid in lung_sub.data.get(list_key, ()):
                if not isinstance(eid, str) or not eid:
                    continue
                if is_missing_or_unavailable(hass, eid):
                    acc.add("lung_room_sensor_unavailable", eid)
                elif is_state_stale(hass.states.get(eid), now_utc=now_utc):
                    acc.add("lung_room_sensor_stale", eid)

    for eid in domain_arbiter.unavailable_room_entities(room_key):
        acc.add("lung_room_actuator_unavailable", eid)
    for eid in domain_arbiter.failed_room_entities(room_key):
        acc.add("actuator_command_failed", eid)
    if domain_arbiter.has_config_mismatch(room_key):
        acc.add_reason("lung_room_config_mismatch")

    # Skip entities already recorded under specific sensor/lung-room faults, marked monitor_only,
    # or classified as optional auxiliary entities (cameras, outdoor weather, external curing jars).
    for eid in sorted(collect_referenced_sensor_entities(entry, include_optional_auxiliary=False)):
        if (
            eid not in acc.affected
            and eid not in monitor_only_ids
            and is_missing_or_unavailable(hass, eid)
        ):
            acc.add("sensor_unavailable", eid)

    _collect_optional_stale_sensor_faults(
        hass,
        acc,
        entry=entry,
        monitor_only_ids=monitor_only_ids,
        now_utc=now_utc,
    )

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
            if (light_eid := get_role_control(entry.data, ActuatorRole.GROW_LIGHT)) is not None:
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
        if ev.code in _TARGETED_SAFETY_FAULT_CODES:
            acc.add_reason(ev.code)
            if ev.target_id:
                acc.add_entity(strip_actuator_role_prefix(ev.target_id))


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
    now_utc: datetime | None = None,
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
    monitor_only_ids = frozenset(
        (*temp_res.monitor_only_sensor_ids, *rh_res.monitor_only_sensor_ids)
    )
    _collect_lung_room_and_referenced_faults(
        hass,
        acc,
        entry=entry,
        lung_sub=lung_sub,
        domain_arbiter=domain_arbiter,
        room_key=room_key,
        room_power_fault_entities=room_power_fault_entities,
        monitor_only_ids=monitor_only_ids,
        now_utc=now_utc,
    )
    _collect_safety_event_faults(acc, entry=entry, result=result)
    return tuple(acc.reasons), tuple(acc.affected)
