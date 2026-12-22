"""Automated Home Assistant repair issue synchronization for KrautControl."""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from ..bindings import (
    collect_referenced_actuator_entities,
    collect_referenced_sensor_entities,
    get_role_control,
)
from ..const import (
    DOMAIN,
)
from ..engine import ActuatorRole, ControllerStatus
from ..i18n import t
from ..identifiers import (
    entry_display_name,
    friendly_entity_name,
    strip_actuator_role_prefix,
)

if TYPE_CHECKING:
    from ..coordinator import GrowboxCoordinatorData, KrautControlCoordinator

ISSUE_MISSING_ENTITY_PREFIX = "missing_entity_"
ISSUE_UIS_CONFLICT_PREFIX = "ac_infinity_mode_conflict_"
ISSUE_IRRIGATION_LOCKOUT_PREFIX = "irrigation_lockout_"
ISSUE_EMPTY_TANK_PREFIX = "empty_tank_"
ISSUE_ACTUATOR_POWER_FAULT_PREFIX = "actuator_power_fault_"

CONF_REPLACEMENT_ENTITY = "replacement_entity"
CONF_REMOVE_ENTITY = "remove_entity"


def _belongs_to_entry(issue_id: str, entry_id: str) -> bool:
    if issue_id == f"{ISSUE_EMPTY_TANK_PREFIX}{entry_id}":
        return True
    return any(
        issue_id.startswith(f"{prefix}{entry_id}_")
        for prefix in (
            ISSUE_MISSING_ENTITY_PREFIX,
            ISSUE_UIS_CONFLICT_PREFIX,
            ISSUE_IRRIGATION_LOCKOUT_PREFIX,
            ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
        )
    )


def delete_entry_repair_issues(hass: HomeAssistant, entry_id: str) -> None:
    """Remove all Repair issues scoped to ``entry_id``."""
    issue_reg = ir.async_get(hass)
    stale_ids = [
        issue_id
        for (domain, issue_id) in list(issue_reg.issues)
        if domain == DOMAIN and _belongs_to_entry(issue_id, entry_id)
    ]
    for issue_id in stale_ids:
        ir.async_delete_issue(hass, DOMAIN, issue_id)


def _collect_power_fault_entities(
    coordinator: KrautControlCoordinator,
    data: GrowboxCoordinatorData,
) -> list[str]:
    entry = coordinator.entry
    power_fault_eids: list[str] = []
    for ev in data.result.safety_events:
        if ev.code == "grow_light_no_power":
            light_eid = get_role_control(entry.data, ActuatorRole.GROW_LIGHT) or ""
            if light_eid and light_eid not in power_fault_eids:
                power_fault_eids.append(light_eid)
            continue
        base_code = ev.base_code
        target_id = ev.resolved_target_id
        resolved_target = strip_actuator_role_prefix(target_id) if target_id else ""
        if (
            base_code
            in (
                "exhaust_fan_failure",
                "circulation_fan_failure",
                "heater_no_power",
                "cooler_no_power",
            )
            and resolved_target
            and resolved_target not in power_fault_eids
        ):
            power_fault_eids.append(resolved_target)
    # Scope shared lung-room faults to the primary entry to avoid duplicate Repair alerts.
    if coordinator.is_primary_room_entry:
        for room_eid in data.room_power_fault_entities:
            resolved_room_eid = strip_actuator_role_prefix(room_eid)
            if resolved_room_eid not in power_fault_eids:
                power_fault_eids.append(resolved_room_eid)
    return power_fault_eids


def _sync_empty_tank_repair(
    hass: HomeAssistant,
    *,
    entry_id: str,
    growbox_name: str,
    data: GrowboxCoordinatorData,
    active_issue_ids: set[str],
) -> None:
    empty_tank_codes = {
        ev.code for ev in data.result.safety_events if ev.code.endswith("_tank_empty_or_idle")
    }
    if data.result.status is not ControllerStatus.FAULT_EMPTY_TANK and not empty_tank_codes:
        return
    tank_issue_id = f"{ISSUE_EMPTY_TANK_PREFIX}{entry_id}"
    active_issue_ids.add(tank_issue_id)
    has_hum = "humidifier_tank_empty_or_idle" in empty_tank_codes
    has_dehum = "dehumidifier_tank_empty_or_idle" in empty_tank_codes
    appliance_key = (
        "both"
        if (has_hum and has_dehum)
        else "humidifier"
        if has_hum
        else "dehumidifier"
        if has_dehum
        else "generic"
    )
    appliance_label = t(hass.config.language, f"repairs.empty_tank_appliances.{appliance_key}")
    ir.async_create_issue(
        hass,
        DOMAIN,
        tank_issue_id,
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        translation_placeholders={
            "growbox": growbox_name,
            "appliance": appliance_label,
        },
        data={"entry_id": entry_id},
    )


def sync_coordinator_repairs(
    coordinator: KrautControlCoordinator,
    data: GrowboxCoordinatorData,
) -> None:
    """Create or auto-resolve Home Assistant Repair issues after a coordinator tick."""
    # Skip during HA boot while external integrations are still restoring entity states.
    if data.in_startup_grace:
        return

    hass = coordinator.hass
    entry = coordinator.entry
    growbox_name = entry_display_name(entry)
    active_issue_ids: set[str] = set()

    # 1) Missing / renamed source sensor or actuator entities
    referenced_all = collect_referenced_sensor_entities(
        entry
    ) | collect_referenced_actuator_entities(entry)
    for entity_id in sorted(referenced_all):
        if hass.states.get(entity_id) is None:
            issue_id = f"{ISSUE_MISSING_ENTITY_PREFIX}{entry.entry_id}_{entity_id}"
            active_issue_ids.add(issue_id)
            ir.async_create_issue(
                hass,
                DOMAIN,
                issue_id,
                is_fixable=True,
                severity=ir.IssueSeverity.WARNING,
                translation_key="missing_source_entity",
                translation_placeholders={
                    "growbox": growbox_name,
                    "entity_id": entity_id,
                },
                data={
                    "entry_id": entry.entry_id,
                    "missing_entity_id": entity_id,
                },
            )

    # 2) AC Infinity UIS autonomous mode conflict (exhaust, circulation, or any UIS port)
    for act_id, adapter in coordinator.adapters.items():
        if adapter.has_controller_mode_conflict():
            issue_id = f"{ISSUE_UIS_CONFLICT_PREFIX}{entry.entry_id}_{act_id}"
            active_issue_ids.add(issue_id)
            mode_entity = adapter.mode_entity_id or ""
            ir.async_create_issue(
                hass,
                DOMAIN,
                issue_id,
                is_fixable=True,
                severity=ir.IssueSeverity.WARNING,
                translation_key="ac_infinity_mode_conflict",
                translation_placeholders={
                    "growbox": growbox_name,
                    "entity_id": mode_entity or act_id,
                },
                data={
                    "entry_id": entry.entry_id,
                    "mode_entity_id": mode_entity,
                    "actuator_id": act_id,
                    "role": adapter.role.value,
                },
            )

    # 3) Empty humidifier / dehumidifier tank detection (auto-clears once refilled)
    _sync_empty_tank_repair(
        hass,
        entry_id=entry.entry_id,
        growbox_name=growbox_name,
        data=data,
        active_issue_ids=active_issue_ids,
    )

    # 4) Latched Irrigation Zone safety lockouts
    for zone_id, rt in data.irrigation_zones.items():
        if rt.result.state.locked_status is not None:
            lock_issue_id = f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}{entry.entry_id}_{zone_id}"
            active_issue_ids.add(lock_issue_id)
            raw_reason = rt.result.state.locked_status.value
            reason_label = _localize_lockout_reason(hass.config.language, raw_reason)
            ir.async_create_issue(
                hass,
                DOMAIN,
                lock_issue_id,
                is_fixable=True,
                severity=ir.IssueSeverity.ERROR,
                translation_key="irrigation_zone_lockout",
                translation_placeholders={
                    "growbox": growbox_name,
                    "zone": rt.config.name,
                    "reason": reason_label,
                },
                data={
                    "entry_id": entry.entry_id,
                    "zone_id": zone_id,
                    "zone": rt.config.name,
                    "reason": reason_label,
                },
            )

    # 4b) Actuator power-loss faults (auto-clears once normal power draw resumes)
    for act_eid in _collect_power_fault_entities(coordinator, data):
        pf_issue_id = f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry.entry_id}_{act_eid}"
        active_issue_ids.add(pf_issue_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            pf_issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="actuator_no_power",
            translation_placeholders={
                "growbox": growbox_name,
                "actuator": friendly_entity_name(hass, act_eid),
            },
            data={"entry_id": entry.entry_id, "entity_id": act_eid},
        )

    # 5) Auto-resolve cleared issues and sweep stale issues for rebound/deleted configs
    issue_reg = ir.async_get(hass)
    for domain, issue_id in list(issue_reg.issues):
        if (
            domain == DOMAIN
            and _belongs_to_entry(issue_id, entry.entry_id)
            and issue_id not in active_issue_ids
        ):
            ir.async_delete_issue(hass, DOMAIN, issue_id)


def _localize_lockout_reason(language: str | None, raw_reason: str) -> str:
    try:
        return t(language, f"repairs.lockout_reasons.{raw_reason}")
    except KeyError:
        return raw_reason
