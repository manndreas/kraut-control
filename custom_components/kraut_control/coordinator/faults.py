"""Device fault aggregation helpers for KrautControl."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Protocol

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.core import HomeAssistant

from ..bindings import collect_referenced_sensor_entities, get_role_control
from ..coercion import ensure_utc
from ..coercion import opt_str as _opt_str
from ..const import (
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_EC_SENSOR,
    CONF_FIRE_DETECTORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_PH_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ..engine import ActuatorRole, ControllerStatus, FusedChannelResult, TickResult
from ..entity_state import is_missing_or_unavailable, is_state_unavailable
from ..identifiers import strip_actuator_role_prefix
from ..telemetry import is_state_stale

if TYPE_CHECKING:
    from ..engine.models import SafetyEvent

    class _FaultAdapterLike(Protocol):
        @property
        def watched_entity_ids(self) -> Sequence[str]: ...

        @property
        def last_dispatch_failed(self) -> bool: ...

        @property
        def mode_entity_id(self) -> str | None: ...

        def has_controller_mode_conflict(self) -> bool: ...

    class _RoomFaultArbiterLike(Protocol):
        def unavailable_room_entities(self, room_key: str | None) -> Sequence[str]: ...

        def failed_room_entities(self, room_key: str | None) -> Sequence[str]: ...

        def has_config_mismatch(self, room_key: str | None) -> bool: ...


__all__ = (
    "DeviceFaultDetail",
    "collect_device_fault_details",
    "collect_device_faults",
)


@dataclass(frozen=True, slots=True)
class DeviceFaultDetail:
    """Single fault reason paired with its normalized affected entity IDs."""

    reason: str
    entity_ids: tuple[str, ...]


_TARGETED_SAFETY_FAULT_CODES: Final[frozenset[str]] = frozenset(
    {
        "exhaust_fan_failure",
        "circulation_fan_failure",
        "heater_no_power",
        "cooler_no_power",
    }
)

_STALE_OPTION_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_CO2_SENSOR,
)

# Match the staleness windows enforced by telemetry.py and coordinator/irrigation.py so
# sensors silently dropped as frozen also surface under device_fault.
_STALE_SUBENTRY_SENSOR_SPECS: Final[Mapping[str, tuple[tuple[str, ...], float]]] = MappingProxyType(
    {
        SUBENTRY_TYPE_IRRIGATION_ZONE: (
            (
                CONF_SOIL_MOISTURE_SENSOR,
                CONF_EC_SENSOR,
                CONF_PH_SENSOR,
                CONF_WATER_TEMP_SENSOR,
            ),
            DEFAULT_SENSOR_STALENESS_SECONDS,
        ),
        SUBENTRY_TYPE_CURING_CONTAINER: (
            (
                CONF_CONTAINER_HUMIDITY_SENSOR,
                CONF_CONTAINER_TEMP_SENSOR,
            ),
            DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
        ),
    }
)


def _normalize_entity_id(raw: object) -> str | None:
    """Trim whitespace, strip any ``role:`` prefix, and lowercase an entity ID."""
    cleaned = _opt_str(raw)
    if cleaned is None:
        return None
    return strip_actuator_role_prefix(cleaned).lower()


def _iter_entity_ids(raw: object) -> tuple[str, ...]:
    """Normalize a bare string or iterable of entity IDs into deduplicated canonical IDs."""
    # Accept a bare string as a single ID (matching telemetry._iter_entity_ids) while rejecting
    # bytes/mappings/non-iterables so corrupt config values never iterate chars or dict keys.
    if isinstance(raw, str):
        normalized = _normalize_entity_id(raw)
        return (normalized,) if normalized is not None else ()
    if not isinstance(raw, Iterable) or isinstance(raw, (bytes, bytearray, Mapping)):
        return ()
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        normalized = _normalize_entity_id(item)
        if normalized is None or normalized in seen:
            continue
        seen.add(normalized)
        out.append(normalized)
    return tuple(out)


def _safe_ensure_utc(value: datetime | None) -> datetime | None:
    """Normalize an optional ``datetime`` to UTC, returning ``None`` on timezone overflow."""
    if value is None:
        return None
    try:
        return ensure_utc(value)
    except OverflowError:
        return None


class _FaultAccumulator:
    """Ordered deduplicating collector for fault reason keys and affected entity IDs."""

    __slots__ = (
        "_affected_set",
        "_reason_entities",
        "_reason_entity_sets",
        "_reason_set",
        "affected",
        "reasons",
    )

    def __init__(self) -> None:
        self.reasons: list[str] = []
        self.affected: list[str] = []
        self._reason_set: set[str] = set()
        self._affected_set: set[str] = set()
        self._reason_entities: dict[str, list[str]] = {}
        self._reason_entity_sets: dict[str, set[str]] = {}

    def add_reason(self, reason: str) -> None:
        if reason not in self._reason_set:
            self._reason_set.add(reason)
            self.reasons.append(reason)
            self._reason_entities[reason] = []
            self._reason_entity_sets[reason] = set()

    def add_entity(self, entity_id: object) -> None:
        normalized = _normalize_entity_id(entity_id)
        if normalized is not None and normalized not in self._affected_set:
            self._affected_set.add(normalized)
            self.affected.append(normalized)

    def add_entities(self, entity_ids: Iterable[object]) -> None:
        for entity_id in entity_ids:
            self.add_entity(entity_id)

    def has_entity(self, normalized_entity_id: str) -> bool:
        return normalized_entity_id in self._affected_set

    def add(self, reason: str, entity_id: object) -> None:
        self.add_reason(reason)
        normalized = _normalize_entity_id(entity_id)
        if normalized is None:
            return
        if normalized not in self._affected_set:
            self._affected_set.add(normalized)
            self.affected.append(normalized)
        reason_set = self._reason_entity_sets[reason]
        if normalized not in reason_set:
            reason_set.add(normalized)
            self._reason_entities[reason].append(normalized)

    def add_for_reason(self, reason: str, entity_ids: Iterable[object]) -> None:
        self.add_reason(reason)
        for entity_id in entity_ids:
            self.add(reason, entity_id)

    def details(self) -> tuple[DeviceFaultDetail, ...]:
        """Return ordered ``DeviceFaultDetail`` records preserving reason-entity pairings."""
        return tuple(
            DeviceFaultDetail(reason=reason, entity_ids=tuple(self._reason_entities[reason]))
            for reason in self.reasons
        )


_PLAUSIBILITY_REASON_TO_FAULT: Final[Mapping[str, str]] = MappingProxyType(
    {
        "saturated_rh": "sensor_saturated_rh",
        "flatline": "sensor_flatline",
        "implausible_jump": "sensor_implausible_jump",
    }
)


def _collect_fused_channel_faults(
    acc: _FaultAccumulator,
    *,
    channels: tuple[FusedChannelResult, ...],
) -> None:
    """Collect degraded, stale, implausible, outlier, and probe-spread faults from fused channels."""
    stale_entities: list[str] = []
    implausible_entities: list[str] = []
    specific_implausible: list[tuple[str, str]] = []
    for ch in channels:
        unavail = _iter_entity_ids(ch.unavailable_sensor_ids)
        stale = _iter_entity_ids(ch.stale_sensor_ids)
        outliers = _iter_entity_ids(ch.rejected_outlier_ids)
        implausible = _iter_entity_ids(ch.implausible_sensor_ids)
        if not (
            ch.degraded or unavail or stale or outliers or implausible or ch.probe_spread_detected
        ):
            continue
        acc.add_reason("sensor_degraded")
        # Preserve canonical entity discovery order (unavailable, stale, outliers, implausible).
        acc.add_entities((*unavail, *stale, *outliers, *implausible))
        acc.add_for_reason("sensor_degraded", (*unavail, *outliers))
        if stale:
            stale_entities.extend(stale)
        if implausible:
            implausible_entities.extend(implausible)
            for raw_sid, raw_reason in ch.implausible_reasons:
                norm_sid = _normalize_entity_id(raw_sid)
                mapped_reason = _PLAUSIBILITY_REASON_TO_FAULT.get(raw_reason)
                if norm_sid is not None and mapped_reason is not None:
                    specific_implausible.append((mapped_reason, norm_sid))
    if stale_entities:
        acc.add_for_reason("sensor_stale", stale_entities)
    if implausible_entities:
        acc.add_for_reason("sensor_implausible", implausible_entities)
        for reason_key, sid in specific_implausible:
            acc.add(reason_key, sid)
    for ch in channels:
        if ch.probe_spread_detected:
            acc.add_for_reason("sensor_probe_spread", _iter_entity_ids(ch.active_sensor_ids))


def _collect_adapter_faults(
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    adapters: Mapping[str, _FaultAdapterLike],
) -> None:
    """Collect unavailable entities, failed writes, and mode conflicts across tent adapters."""
    for act_id, adapter in adapters.items():
        watched = _iter_entity_ids(adapter.watched_entity_ids)
        unavail_fn = getattr(adapter, "unavailable_entity_ids", None)
        if callable(unavail_fn):
            unavail_ids = _iter_entity_ids(unavail_fn())
        else:
            unavail_ids = tuple(eid for eid in watched if is_missing_or_unavailable(hass, eid))
        for eid in unavail_ids:
            acc.add("actuator_unavailable", eid)
        if adapter.last_dispatch_failed:
            acc.add_for_reason("actuator_command_failed", watched or (act_id,))
        if adapter.has_controller_mode_conflict():
            conflict_target = _normalize_entity_id(adapter.mode_entity_id) or act_id
            acc.add("controller_mode_conflict", conflict_target)


def _record_stale_candidate(
    candidates: dict[str, float],
    raw_eid: object,
    max_age: float,
) -> None:
    eid = _normalize_entity_id(raw_eid)
    if eid is None:
        return
    # Keep the strictest threshold when a sensor is bound under multiple roles/subentries.
    prev = candidates.get(eid)
    if prev is None or max_age < prev:
        candidates[eid] = max_age


def _collect_stale_sensor_candidates[T](entry: ConfigEntry[T]) -> dict[str, float]:
    """Gather deduplicated optional/subentry probes and their staleness limits in stable order."""
    candidates: dict[str, float] = {}
    for opt_key in _STALE_OPTION_SENSOR_KEYS:
        _record_stale_candidate(
            candidates,
            entry.options.get(opt_key),
            DEFAULT_SENSOR_STALENESS_SECONDS,
        )
    for sub in sorted(entry.subentries.values(), key=lambda s: s.subentry_id):
        spec = _STALE_SUBENTRY_SENSOR_SPECS.get(sub.subentry_type)
        if spec is None:
            continue
        keys, max_age = spec
        for key in keys:
            _record_stale_candidate(candidates, sub.data.get(key), max_age)
    return candidates


def _collect_optional_stale_sensor_faults[T](
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[T],
    monitor_only_ids: frozenset[str],
    now_utc: datetime | None,
) -> None:
    """Surface frozen IR leaf, PPFD, CO2, irrigation, and curing probes as ``sensor_stale``."""
    if now_utc is None:
        return
    for eid, max_age in _collect_stale_sensor_candidates(entry).items():
        if acc.has_entity(eid) or eid in monitor_only_ids:
            continue
        state = hass.states.get(eid)
        if not is_state_unavailable(state) and is_state_stale(
            state, now_utc=now_utc, max_staleness_seconds=max_age
        ):
            acc.add("sensor_stale", eid)


def _collect_lung_room_sensor_faults(
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    lung_sub: ConfigSubentry | None,
    now_utc: datetime | None,
    lung_channels: tuple[FusedChannelResult, ...] = (),
) -> None:
    """Collect unavailable, stale, implausible, outlier, and probe-spread Lung-Room probe faults."""
    if lung_sub is None:
        return
    room_sensor_ids = dict.fromkeys(
        eid
        for list_key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS)
        for eid in _iter_entity_ids(lung_sub.data.get(list_key))
    )
    for eid in room_sensor_ids:
        state = hass.states.get(eid)
        if is_state_unavailable(state):
            acc.add("lung_room_sensor_unavailable", eid)
        elif is_state_stale(state, now_utc=now_utc):
            acc.add("lung_room_sensor_stale", eid)
    for ch in lung_channels:
        for eid in _iter_entity_ids(ch.implausible_sensor_ids):
            acc.add("lung_room_sensor_implausible", eid)
        for eid in _iter_entity_ids(ch.rejected_outlier_ids):
            acc.add("lung_room_sensor_implausible", eid)
        if ch.probe_spread_detected:
            acc.add_for_reason("sensor_probe_spread", _iter_entity_ids(ch.active_sensor_ids))


def _collect_lung_room_faults(
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    lung_sub: ConfigSubentry | None,
    domain_arbiter: _RoomFaultArbiterLike,
    room_key: str | None,
    now_utc: datetime | None,
    lung_channels: tuple[FusedChannelResult, ...] = (),
) -> None:
    """Collect shared Lung-Room sensor, actuator, dispatch, and config-mismatch faults."""
    _collect_lung_room_sensor_faults(
        hass,
        acc,
        lung_sub=lung_sub,
        now_utc=now_utc,
        lung_channels=lung_channels,
    )
    for eid in _iter_entity_ids(domain_arbiter.unavailable_room_entities(room_key)):
        acc.add("lung_room_actuator_unavailable", eid)
    for eid in _iter_entity_ids(domain_arbiter.failed_room_entities(room_key)):
        acc.add("actuator_command_failed", eid)
    if domain_arbiter.has_config_mismatch(room_key):
        acc.add_reason("lung_room_config_mismatch")


def _collect_fire_detector_faults[T](
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[T],
    lung_sub: ConfigSubentry | None,
) -> None:
    """Collect unavailable growbox and coupled Lung-Room fire/smoke/heat detector faults."""
    for eid in _iter_entity_ids(entry.options.get(CONF_FIRE_DETECTORS)):
        if is_missing_or_unavailable(hass, eid):
            acc.add("fire_detector_unavailable", eid)
    if lung_sub is not None:
        for eid in _iter_entity_ids(lung_sub.data.get(CONF_ROOM_FIRE_DETECTORS)):
            if is_missing_or_unavailable(hass, eid):
                acc.add("lung_room_fire_detector_unavailable", eid)


def _collect_referenced_sensor_faults[T](
    hass: HomeAssistant,
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[T],
    monitor_only_ids: frozenset[str],
) -> None:
    """Collect remaining unavailable control-critical sensors not yet classified."""
    # Skip entities already recorded under specific sensor/lung-room faults, marked monitor_only,
    # or classified as optional auxiliary entities (cameras, outdoor weather, external curing jars).
    referenced_ids = sorted(
        _iter_entity_ids(
            collect_referenced_sensor_entities(entry, include_optional_auxiliary=False)
        )
    )
    for eid in referenced_ids:
        if (
            not acc.has_entity(eid)
            and eid not in monitor_only_ids
            and is_missing_or_unavailable(hass, eid)
        ):
            acc.add("sensor_unavailable", eid)


def _record_safety_event_fault[T](
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[T],
    ev: SafetyEvent,
) -> None:
    if ev.code == "grow_light_no_power":
        acc.add(
            "grow_light_no_power",
            _normalize_entity_id(ev.target_id)
            or get_role_control(entry.data, ActuatorRole.GROW_LIGHT),
        )
        return
    if ev.code == "grow_light_stuck_on":
        acc.add(
            "grow_light_stuck_on",
            _normalize_entity_id(ev.target_id)
            or get_role_control(entry.data, ActuatorRole.GROW_LIGHT),
        )
        return
    if ev.code == "ppfd_sensor_occluded":
        acc.add(
            "ppfd_sensor_occluded",
            _normalize_entity_id(ev.target_id) or entry.options.get(CONF_PPFD_SENSOR),
        )
        return
    if ev.code in _TARGETED_SAFETY_FAULT_CODES:
        acc.add(ev.code, ev.target_id)


def _collect_safety_event_faults[T](
    acc: _FaultAccumulator,
    *,
    entry: ConfigEntry[T],
    result: TickResult,
) -> None:
    """Collect hardware fault reasons and affected entities from engine safety events."""
    if result.status is ControllerStatus.FAULT_EMPTY_TANK:
        acc.add_reason("empty_tank")
    for ev in result.safety_events:
        if ev.code.endswith("_tank_empty_or_idle"):
            acc.add("empty_tank", ev.target_id)
    for ev in result.safety_events:
        _record_safety_event_fault(acc, entry=entry, ev=ev)


def collect_device_fault_details[T](
    hass: HomeAssistant,
    *,
    entry: ConfigEntry[T],
    adapters: Mapping[str, _FaultAdapterLike],
    domain_arbiter: _RoomFaultArbiterLike,
    room_key: str | None,
    lung_sub: ConfigSubentry | None,
    temp_res: FusedChannelResult,
    rh_res: FusedChannelResult,
    result: TickResult,
    in_startup_grace: bool,
    room_power_fault_entities: Sequence[str] = (),
    now_utc: datetime | None = None,
    lung_temp_res: FusedChannelResult | None = None,
    lung_rh_res: FusedChannelResult | None = None,
) -> tuple[tuple[str, ...], tuple[str, ...], tuple[DeviceFaultDetail, ...]]:
    """Collect active device/sensor fault reasons, affected entities, and paired details."""
    # Suppress cold-boot unavailable/unknown noise until integrations finish initializing.
    if in_startup_grace:
        return (), (), ()

    safe_now_utc = _safe_ensure_utc(now_utc)
    acc = _FaultAccumulator()
    _collect_fused_channel_faults(acc, channels=(temp_res, rh_res))
    _collect_adapter_faults(hass, acc, adapters=adapters)

    monitor_only_ids = frozenset(
        _iter_entity_ids((*temp_res.monitor_only_sensor_ids, *rh_res.monitor_only_sensor_ids))
    )
    lung_channels = tuple(ch for ch in (lung_temp_res, lung_rh_res) if ch is not None)
    _collect_lung_room_faults(
        hass,
        acc,
        lung_sub=lung_sub,
        domain_arbiter=domain_arbiter,
        room_key=room_key,
        now_utc=safe_now_utc,
        lung_channels=lung_channels,
    )
    _collect_fire_detector_faults(
        hass,
        acc,
        entry=entry,
        lung_sub=lung_sub,
    )
    _collect_referenced_sensor_faults(
        hass,
        acc,
        entry=entry,
        monitor_only_ids=monitor_only_ids,
    )
    _collect_optional_stale_sensor_faults(
        hass,
        acc,
        entry=entry,
        monitor_only_ids=monitor_only_ids,
        now_utc=safe_now_utc,
    )
    for eid in _iter_entity_ids(room_power_fault_entities):
        acc.add("lung_room_actuator_no_power", eid)

    _collect_safety_event_faults(acc, entry=entry, result=result)
    return tuple(acc.reasons), tuple(acc.affected), acc.details()


def collect_device_faults[T](
    hass: HomeAssistant,
    *,
    entry: ConfigEntry[T],
    adapters: Mapping[str, _FaultAdapterLike],
    domain_arbiter: _RoomFaultArbiterLike,
    room_key: str | None,
    lung_sub: ConfigSubentry | None,
    temp_res: FusedChannelResult,
    rh_res: FusedChannelResult,
    result: TickResult,
    in_startup_grace: bool,
    room_power_fault_entities: Sequence[str] = (),
    now_utc: datetime | None = None,
    lung_temp_res: FusedChannelResult | None = None,
    lung_rh_res: FusedChannelResult | None = None,
) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Collect active device/sensor outage reasons and affected entity IDs."""
    reasons, entities, _details = collect_device_fault_details(
        hass,
        entry=entry,
        adapters=adapters,
        domain_arbiter=domain_arbiter,
        room_key=room_key,
        lung_sub=lung_sub,
        temp_res=temp_res,
        rh_res=rh_res,
        result=result,
        in_startup_grace=in_startup_grace,
        room_power_fault_entities=room_power_fault_entities,
        now_utc=now_utc,
        lung_temp_res=lung_temp_res,
        lung_rh_res=lung_rh_res,
    )
    return reasons, entities
