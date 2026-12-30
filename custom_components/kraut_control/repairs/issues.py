"""Automated Home Assistant repair issue synchronization for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Protocol

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from ..bindings import (
    ENTITY_BINDING_DOMAINS,
    collect_referenced_actuator_entities,
    collect_referenced_sensor_entities,
    get_role_control,
    iter_stored_device_bindings,
)
from ..cameras import resolve_configured_cameras
from ..coercion import dt_to_iso, opt_str
from ..const import DOMAIN
from ..engine import ActuatorRole, ControllerStatus
from ..i18n import normalize_language, t, t_or
from ..identifiers import (
    entry_display_name,
    friendly_entity_name,
    strip_actuator_role_prefix,
)

if TYPE_CHECKING:
    from ..coordinator import GrowboxCoordinatorData

    class _RepairAdapterLike(Protocol):
        @property
        def role(self) -> ActuatorRole: ...

        @property
        def mode_entity_id(self) -> str | None: ...

        def has_controller_mode_conflict(self) -> bool: ...

    class _RepairCoordinatorLike[T](Protocol):
        @property
        def hass(self) -> HomeAssistant: ...

        @property
        def entry(self) -> ConfigEntry[T]: ...

        @property
        def is_unloading(self) -> bool: ...

        @property
        def is_primary_room_entry(self) -> bool: ...

        @property
        def adapters(self) -> Mapping[str, _RepairAdapterLike]: ...


__all__ = (
    "CONF_REMOVE_ENTITY",
    "CONF_REPLACEMENT_ENTITY",
    "ISSUE_ACTUATOR_POWER_FAULT_PREFIX",
    "ISSUE_EMPTY_TANK_PREFIX",
    "ISSUE_FIRE_SHUTDOWN_PREFIX",
    "ISSUE_IRRIGATION_LOCKOUT_PREFIX",
    "ISSUE_MISSING_ENTITY_PREFIX",
    "ISSUE_UIS_CONFLICT_PREFIX",
    "delete_entry_repair_issues",
    "sync_coordinator_repairs",
)

ISSUE_MISSING_ENTITY_PREFIX: Final = "missing_entity_"
ISSUE_UIS_CONFLICT_PREFIX: Final = "ac_infinity_mode_conflict_"
ISSUE_IRRIGATION_LOCKOUT_PREFIX: Final = "irrigation_lockout_"
ISSUE_EMPTY_TANK_PREFIX: Final = "empty_tank_"
ISSUE_ACTUATOR_POWER_FAULT_PREFIX: Final = "actuator_power_fault_"
ISSUE_FIRE_SHUTDOWN_PREFIX: Final = "fire_shutdown_"

CONF_REPLACEMENT_ENTITY: Final = "replacement_entity"
CONF_REMOVE_ENTITY: Final = "remove_entity"

_ENTRY_SCOPED_PREFIXES: Final[tuple[str, ...]] = (
    ISSUE_MISSING_ENTITY_PREFIX,
    ISSUE_UIS_CONFLICT_PREFIX,
    ISSUE_IRRIGATION_LOCKOUT_PREFIX,
    ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
    ISSUE_FIRE_SHUTDOWN_PREFIX,
)

# Growbox power-loss codes emitted by engine/power_faults.py; grow_light_no_power is handled
# separately (lighting.py leaves target_id unset and falls back to entry data) while shared
# lung-room power faults arrive via room_power_fault_entities gated on the primary room owner.
_TARGETED_POWER_FAULT_CODES: Final[frozenset[str]] = frozenset(
    {
        "exhaust_fan_failure",
        "circulation_fan_failure",
        "heater_no_power",
        "cooler_no_power",
    }
)

_EMPTY_TANK_APPLIANCE_KEYS: Final[Mapping[tuple[bool, bool], str]] = MappingProxyType(
    {
        (True, True): "both",
        (True, False): "humidifier",
        (False, True): "dehumidifier",
        (False, False): "generic",
    }
)


def _belongs_to_entry(issue_id: str, entry_id: str) -> bool:
    """Return True when ``issue_id`` matches a managed repair prefix for ``entry_id``."""
    clean_entry_id = entry_id.strip()
    if not clean_entry_id:
        return False
    if issue_id == f"{ISSUE_EMPTY_TANK_PREFIX}{clean_entry_id}":
        return True
    return any(
        issue_id.startswith(f"{prefix}{clean_entry_id}_") for prefix in _ENTRY_SCOPED_PREFIXES
    )


def _issue_belongs_to_entry(issue_id: str, issue: ir.IssueEntry, entry_id: str) -> bool:
    """Return True when ``issue`` is a managed repair issue owned by ``entry_id``."""
    if not _belongs_to_entry(issue_id, entry_id):
        return False
    clean_entry_id = entry_id.strip()
    if issue.config_entry_id is not None and issue.config_entry_id != clean_entry_id:
        return False
    # Disambiguate entries whose IDs share an underscore-delimited prefix (e.g. "box" vs "box_1").
    if issue.data is not None and (owner_id := opt_str(issue.data.get("entry_id"))) is not None:
        return owner_id == clean_entry_id
    return True


def _resolve_issue_binding(
    hass: HomeAssistant,
    entry_id: str,
    *,
    subentry_id: str | None = None,
) -> tuple[str | None, str | None]:
    """Return HA-validated ``(config_entry_id, config_subentry_id)`` binding IDs."""
    # HA's issue registry raises HomeAssistantError if an entry or subentry is not registered.
    live_entry = hass.config_entries.async_get_entry(entry_id)
    if live_entry is None:
        return None, None
    clean_subentry_id = opt_str(subentry_id)
    if clean_subentry_id is not None and clean_subentry_id in live_entry.subentries:
        return entry_id, clean_subentry_id
    return entry_id, None


def _mapping_references_entity(mapping: Mapping[str, object], entity_id: str) -> bool:
    """Return True when any entity-binding key in ``mapping`` references ``entity_id``."""
    for key, val in mapping.items():
        if key not in ENTITY_BINDING_DOMAINS:
            continue
        if opt_str(val) == entity_id:
            return True
        if isinstance(val, (list, tuple)) and any(opt_str(item) == entity_id for item in val):
            return True
    return False


def _entry_top_level_references_entity[T](entry: ConfigEntry[T], entity_id: str) -> bool:
    """Return True when ``entry.data`` or ``entry.options`` references ``entity_id``."""
    if _mapping_references_entity(entry.data, entity_id) or _mapping_references_entity(
        entry.options, entity_id
    ):
        return True
    for binding in iter_stored_device_bindings(entry.data):
        if entity_id in (
            binding.control,
            binding.mode_select,
            binding.power_switch,
            binding.power_sensor,
        ):
            return True
    return any(cam.entity_id == entity_id for cam in resolve_configured_cameras(entry.options))


def _resolve_missing_entity_subentry_id[T](entry: ConfigEntry[T], entity_id: str) -> str | None:
    """Return the sole owning subentry ID for ``entity_id``, or ``None`` if entry-scoped/shared."""
    if _entry_top_level_references_entity(entry, entity_id):
        return None
    owners = [
        sub.subentry_id
        for sub in entry.subentries.values()
        if _mapping_references_entity(sub.data, entity_id)
    ]
    return owners[0] if len(owners) == 1 else None


def _prune_entry_repair_issues(
    hass: HomeAssistant,
    entry_id: str,
    *,
    active_issue_ids: frozenset[str] | set[str] = frozenset(),
) -> None:
    """Delete managed Repair issues owned by ``entry_id`` not present in ``active_issue_ids``."""
    clean_entry_id = entry_id.strip()
    if not clean_entry_id:
        return
    issue_reg = ir.async_get(hass)
    stale_ids = [
        issue_id
        for (domain, issue_id), issue in list(issue_reg.issues.items())
        if domain == DOMAIN
        and issue_id not in active_issue_ids
        and _issue_belongs_to_entry(issue_id, issue, clean_entry_id)
    ]
    for issue_id in stale_ids:
        ir.async_delete_issue(hass, DOMAIN, issue_id)


def delete_entry_repair_issues(hass: HomeAssistant, entry_id: str) -> None:
    """Remove all Repair issues scoped to ``entry_id``."""
    _prune_entry_repair_issues(hass, entry_id)


def _resolve_language(hass: HomeAssistant) -> str:
    """Resolve a normalized locale code from ``hass.config.language``."""
    config: object = getattr(hass, "config", None)
    return normalize_language(opt_str(getattr(config, "language", None)))


def _normalize_entity_id(raw: object) -> str | None:
    """Trim whitespace, strip any ``role:`` prefix, and lowercase an entity ID."""
    cleaned = opt_str(raw)
    if cleaned is None:
        return None
    return strip_actuator_role_prefix(cleaned).lower()


def _record_power_fault_entity(seen: dict[str, None], raw: object) -> None:
    """Add normalized ``raw`` entity ID to ordered deduplication map ``seen``."""
    normalized = _normalize_entity_id(raw)
    if normalized is not None:
        seen.setdefault(normalized, None)


def _collect_power_fault_entities[T](
    coordinator: _RepairCoordinatorLike[T],
    data: GrowboxCoordinatorData,
) -> tuple[str, ...]:
    """Collect normalized, deduplicated actuator entity IDs currently reporting power loss."""
    entry = coordinator.entry
    seen: dict[str, None] = {}
    for ev in data.result.safety_events:
        if ev.code == "grow_light_no_power":
            target = _normalize_entity_id(ev.target_id) or get_role_control(
                entry.data, ActuatorRole.GROW_LIGHT
            )
            _record_power_fault_entity(seen, target)
        elif ev.code in _TARGETED_POWER_FAULT_CODES:
            _record_power_fault_entity(seen, ev.target_id)
    # Scope shared lung-room faults to the primary entry to avoid duplicate Repair alerts.
    if coordinator.is_primary_room_entry:
        for room_eid in data.room_power_fault_entities:
            _record_power_fault_entity(seen, room_eid)
    return tuple(seen)


def _sync_missing_entity_repairs[T](
    hass: HomeAssistant,
    *,
    entry: ConfigEntry[T],
    entry_id: str,
    growbox_name: str,
    active_issue_ids: set[str],
) -> None:
    """Open fixable Repair issues for referenced sensor/actuator entities missing from HA."""
    referenced_all = collect_referenced_sensor_entities(
        entry
    ) | collect_referenced_actuator_entities(entry)
    for entity_id in sorted(referenced_all):
        if hass.states.get(entity_id) is None:
            issue_id = f"{ISSUE_MISSING_ENTITY_PREFIX}{entry_id}_{entity_id}"
            active_issue_ids.add(issue_id)
            config_entry_id, config_subentry_id = _resolve_issue_binding(
                hass,
                entry_id,
                subentry_id=_resolve_missing_entity_subentry_id(entry, entity_id),
            )
            ir.async_create_issue(
                hass,
                DOMAIN,
                issue_id,
                config_entry_id=config_entry_id,
                config_subentry_id=config_subentry_id,
                is_fixable=True,
                severity=ir.IssueSeverity.WARNING,
                translation_key="missing_source_entity",
                translation_placeholders={
                    "growbox": growbox_name,
                    "entity_id": entity_id,
                },
                data={
                    "entry_id": entry_id,
                    "missing_entity_id": entity_id,
                },
            )


def _sync_uis_conflict_repairs[T](
    hass: HomeAssistant,
    *,
    coordinator: _RepairCoordinatorLike[T],
    entry_id: str,
    growbox_name: str,
    active_issue_ids: set[str],
) -> None:
    """Open fixable Repair issues for AC Infinity UIS ports stuck in autonomous mode."""
    for act_id, adapter in coordinator.adapters.items():
        if not adapter.has_controller_mode_conflict():
            continue
        clean_act_id = act_id.strip()
        if not clean_act_id:
            continue
        issue_id = f"{ISSUE_UIS_CONFLICT_PREFIX}{entry_id}_{clean_act_id}"
        active_issue_ids.add(issue_id)
        mode_entity = opt_str(adapter.mode_entity_id) or ""
        display_entity = mode_entity or strip_actuator_role_prefix(clean_act_id)
        config_entry_id, config_subentry_id = _resolve_issue_binding(hass, entry_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            config_entry_id=config_entry_id,
            config_subentry_id=config_subentry_id,
            is_fixable=True,
            severity=ir.IssueSeverity.WARNING,
            translation_key="ac_infinity_mode_conflict",
            translation_placeholders={
                "growbox": growbox_name,
                "entity_id": display_entity,
            },
            data={
                "entry_id": entry_id,
                "mode_entity_id": mode_entity,
                "actuator_id": clean_act_id,
                "role": adapter.role.value,
            },
        )


def _sync_empty_tank_repair(
    hass: HomeAssistant,
    *,
    entry_id: str,
    growbox_name: str,
    language: str,
    data: GrowboxCoordinatorData,
    active_issue_ids: set[str],
) -> None:
    """Create the auto-resolving Repair notice for empty humidifier/dehumidifier tanks."""
    empty_tank_codes = {
        ev.code for ev in data.result.safety_events if ev.code.endswith("_tank_empty_or_idle")
    }
    if data.result.status is not ControllerStatus.FAULT_EMPTY_TANK and not empty_tank_codes:
        return
    tank_issue_id = f"{ISSUE_EMPTY_TANK_PREFIX}{entry_id}"
    active_issue_ids.add(tank_issue_id)
    appliance_key = _EMPTY_TANK_APPLIANCE_KEYS[
        (
            "humidifier_tank_empty_or_idle" in empty_tank_codes,
            "dehumidifier_tank_empty_or_idle" in empty_tank_codes,
        )
    ]
    appliance_label = t(language, f"repairs.empty_tank_appliances.{appliance_key}")
    config_entry_id, config_subentry_id = _resolve_issue_binding(hass, entry_id)
    ir.async_create_issue(
        hass,
        DOMAIN,
        tank_issue_id,
        config_entry_id=config_entry_id,
        config_subentry_id=config_subentry_id,
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        translation_placeholders={
            "growbox": growbox_name,
            "appliance": appliance_label,
        },
        data={"entry_id": entry_id},
    )


def _sync_irrigation_lockout_repairs(
    hass: HomeAssistant,
    *,
    entry_id: str,
    growbox_name: str,
    language: str,
    data: GrowboxCoordinatorData,
    active_issue_ids: set[str],
) -> None:
    """Open fixable ERROR Repair issues for latched irrigation zone safety lockouts."""
    for zone_id, rt in data.irrigation_zones.items():
        locked_status = rt.result.state.locked_status
        if locked_status is None:
            continue
        clean_zone_id = zone_id.strip()
        if not clean_zone_id:
            continue
        lock_issue_id = f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}{entry_id}_{clean_zone_id}"
        active_issue_ids.add(lock_issue_id)
        zone_name = opt_str(rt.config.name) or clean_zone_id
        raw_reason = locked_status.value
        reason_label = t_or(language, f"repairs.lockout_reasons.{raw_reason}", raw_reason)
        config_entry_id, config_subentry_id = _resolve_issue_binding(
            hass,
            entry_id,
            subentry_id=clean_zone_id,
        )
        ir.async_create_issue(
            hass,
            DOMAIN,
            lock_issue_id,
            config_entry_id=config_entry_id,
            config_subentry_id=config_subentry_id,
            is_fixable=True,
            severity=ir.IssueSeverity.ERROR,
            translation_key="irrigation_zone_lockout",
            translation_placeholders={
                "growbox": growbox_name,
                "zone": zone_name,
                "reason": reason_label,
            },
            data={
                "entry_id": entry_id,
                "zone_id": clean_zone_id,
                "zone": zone_name,
                "reason": reason_label,
            },
        )


def _sync_power_fault_repairs[T](
    hass: HomeAssistant,
    *,
    coordinator: _RepairCoordinatorLike[T],
    entry_id: str,
    growbox_name: str,
    data: GrowboxCoordinatorData,
    active_issue_ids: set[str],
) -> None:
    """Create auto-resolving WARNING Repair notices for actuators drawing near-zero power."""
    for act_eid in _collect_power_fault_entities(coordinator, data):
        pf_issue_id = f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_id}_{act_eid}"
        active_issue_ids.add(pf_issue_id)
        config_entry_id, config_subentry_id = _resolve_issue_binding(hass, entry_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            pf_issue_id,
            config_entry_id=config_entry_id,
            config_subentry_id=config_subentry_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="actuator_no_power",
            translation_placeholders={
                "growbox": growbox_name,
                "actuator": friendly_entity_name(hass, act_eid),
            },
            data={"entry_id": entry_id, "entity_id": act_eid},
        )


def _sync_fire_shutdown_repair(
    hass: HomeAssistant,
    *,
    entry_id: str,
    growbox_name: str,
    data: GrowboxCoordinatorData,
    active_issue_ids: set[str],
) -> None:
    """Create or clear the CRITICAL fixable Repair issue for an active P0 fire shutdown."""
    fire_issue_id = f"{ISSUE_FIRE_SHUTDOWN_PREFIX}{entry_id}_active"
    latch = data.result.fire_shutdown_latch
    fire_active = data.result.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN or (
        latch is not None and latch.active
    )
    if not fire_active:
        ir.async_delete_issue(hass, DOMAIN, fire_issue_id)
        return
    active_issue_ids.add(fire_issue_id)
    detector_ids = latch.triggered_by_entities if latch is not None else ()
    detectors_label = (
        ", ".join(friendly_entity_name(hass, eid) for eid in detector_ids) if detector_ids else "—"
    )
    triggered_at = dt_to_iso(latch.triggered_at_utc) if latch is not None else None
    config_entry_id, config_subentry_id = _resolve_issue_binding(hass, entry_id)
    ir.async_create_issue(
        hass,
        DOMAIN,
        fire_issue_id,
        config_entry_id=config_entry_id,
        config_subentry_id=config_subentry_id,
        is_fixable=True,
        severity=ir.IssueSeverity.CRITICAL,
        translation_key="fire_shutdown_active",
        translation_placeholders={
            "growbox": growbox_name,
            "detectors": detectors_label,
        },
        data={
            "entry_id": entry_id,
            "growbox": growbox_name,
            "detectors": detectors_label,
            "triggered_at": triggered_at or "—",
        },
    )


def sync_coordinator_repairs[T](
    coordinator: _RepairCoordinatorLike[T],
    data: GrowboxCoordinatorData,
) -> None:
    """Create or auto-resolve Home Assistant Repair issues after a coordinator tick."""
    if coordinator.is_unloading:
        return

    entry = coordinator.entry
    entry_id = entry.entry_id.strip()
    if not entry_id:
        return

    hass = coordinator.hass
    growbox_name = entry_display_name(entry)
    active_issue_ids: set[str] = set()

    # P0 fire shutdown repair is never suppressed during startup grace so a persisted or
    # boot-time fire lockout is immediately visible to the user.
    _sync_fire_shutdown_repair(
        hass,
        entry_id=entry_id,
        growbox_name=growbox_name,
        data=data,
        active_issue_ids=active_issue_ids,
    )

    # Skip remaining non-P0 repairs during HA boot while integrations finish restoring states.
    if data.in_startup_grace:
        return

    language = _resolve_language(hass)

    _sync_missing_entity_repairs(
        hass,
        entry=entry,
        entry_id=entry_id,
        growbox_name=growbox_name,
        active_issue_ids=active_issue_ids,
    )
    _sync_uis_conflict_repairs(
        hass,
        coordinator=coordinator,
        entry_id=entry_id,
        growbox_name=growbox_name,
        active_issue_ids=active_issue_ids,
    )
    _sync_empty_tank_repair(
        hass,
        entry_id=entry_id,
        growbox_name=growbox_name,
        language=language,
        data=data,
        active_issue_ids=active_issue_ids,
    )
    _sync_irrigation_lockout_repairs(
        hass,
        entry_id=entry_id,
        growbox_name=growbox_name,
        language=language,
        data=data,
        active_issue_ids=active_issue_ids,
    )
    _sync_power_fault_repairs(
        hass,
        coordinator=coordinator,
        entry_id=entry_id,
        growbox_name=growbox_name,
        data=data,
        active_issue_ids=active_issue_ids,
    )
    _prune_entry_repair_issues(hass, entry_id, active_issue_ids=active_issue_ids)
