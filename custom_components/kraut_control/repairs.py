"""Interactive Repair flows and automated issue synchronization for KrautControl."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import probatio as vol
from homeassistant.components.repairs import ConfirmRepairFlow, RepairsFlow, RepairsFlowResult
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_ENTITY_ID, CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import selector

from .adapters import AcInfinityUisAdapter
from .const import (
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    DOMAIN,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from .engine import ControllerStatus
from .identifiers import config_entry_unique_id

if TYPE_CHECKING:
    from .coordinator import GrowboxCoordinatorData, KrautControlCoordinator

ISSUE_MISSING_ENTITY_PREFIX = "missing_entity_"
ISSUE_UIS_CONFLICT_PREFIX = "ac_infinity_mode_conflict_"
ISSUE_IRRIGATION_LOCKOUT_PREFIX = "irrigation_lockout_"
ISSUE_EMPTY_TANK_PREFIX = "empty_tank_"

CONF_REPLACEMENT_ENTITY = "replacement_entity"


def collect_referenced_sensor_entities(entry: ConfigEntry[Any]) -> set[str]:
    """Collect all configured sensor/binary_sensor entity IDs referenced by ``entry``."""
    refs: set[str] = set()
    for list_key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        for item in entry.data.get(list_key, ()):
            if isinstance(item, str) and item:
                refs.add(item)

    if isinstance(exh_pw := entry.data.get(CONF_EXHAUST_POWER_SENSOR), str) and exh_pw:
        refs.add(exh_pw)

    for opt_key in (
        CONF_IR_LEAF_TEMP_SENSOR,
        CONF_TENT_DOOR_SENSOR,
        CONF_LEAK_SENSOR,
        CONF_PPFD_SENSOR,
        CONF_CO2_SENSOR,
        CONF_POWER_SENSOR,
        CONF_HUMIDIFIER_POWER_SENSOR,
        CONF_DEHUMIDIFIER_POWER_SENSOR,
        CONF_OUTDOOR_WEATHER_ENTITY,
        CONF_TENT_CAMERA,
    ):
        val = entry.options.get(opt_key)
        if isinstance(val, str) and val:
            refs.add(val)

    for sub in entry.subentries.values():
        for list_key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS, CONF_WINDOW_SENSORS):
            for item in sub.data.get(list_key, ()):
                if isinstance(item, str) and item:
                    refs.add(item)
        for single_key in (
            CONF_SOIL_MOISTURE_SENSOR,
            CONF_RESERVOIR_EMPTY_SENSOR,
            CONF_PUMP_POWER_SENSOR,
            CONF_EC_SENSOR,
            CONF_PH_SENSOR,
            CONF_WATER_TEMP_SENSOR,
            CONF_CONTAINER_HUMIDITY_SENSOR,
            CONF_CONTAINER_TEMP_SENSOR,
        ):
            val = sub.data.get(single_key)
            if isinstance(val, str) and val:
                refs.add(val)

    return refs


def collect_referenced_actuator_entities(entry: ConfigEntry[Any]) -> set[str]:
    """Collect all configured actuator entity IDs referenced by ``entry`` and its subentries."""
    refs: set[str] = set()
    for single_key in (
        CONF_GROW_LIGHT,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_EXHAUST_FAN,
        CONF_EXHAUST_MODE_SELECT,
        CONF_HUMIDIFIER,
        CONF_DEHUMIDIFIER,
        CONF_HEATER,
        CONF_COOLER,
    ):
        val = entry.data.get(single_key)
        if isinstance(val, str) and val:
            refs.add(val)

    for item in entry.data.get(CONF_CIRCULATION_FANS, ()):
        if isinstance(item, str) and item:
            refs.add(item)

    for sub in entry.subentries.values():
        for sub_key in (
            CONF_ROOM_VENTILATION_ENTITY,
            CONF_ROOM_EXTRACT_FAN,
            CONF_ROOM_DEHUMIDIFIER,
            CONF_ROOM_HUMIDIFIER,
            CONF_ROOM_CLIMATE,
            CONF_IRRIGATION_ACTUATOR,
        ):
            val = sub.data.get(sub_key)
            if isinstance(val, str) and val:
                refs.add(val)
        for cov in sub.data.get(CONF_SHADING_COVERS, ()):
            if isinstance(cov, str) and cov:
                refs.add(cov)

    return refs


def _belongs_to_entry(issue_id: str, entry_id: str) -> bool:
    if issue_id == f"{ISSUE_EMPTY_TANK_PREFIX}{entry_id}":
        return True
    return any(
        issue_id.startswith(f"{prefix}{entry_id}_")
        for prefix in (
            ISSUE_MISSING_ENTITY_PREFIX,
            ISSUE_UIS_CONFLICT_PREFIX,
            ISSUE_IRRIGATION_LOCKOUT_PREFIX,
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


def sync_coordinator_repairs(
    coordinator: KrautControlCoordinator,
    data: GrowboxCoordinatorData,
) -> None:
    """Create or auto-resolve Home Assistant Repair issues after a coordinator tick."""
    if data.in_startup_grace:
        return

    hass = coordinator.hass
    entry = coordinator.entry
    growbox_name = str(entry.data.get(CONF_NAME, entry.title))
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

    # 2) AC Infinity UIS autonomous mode conflict
    for act_id, adapter in coordinator.adapters.items():
        if isinstance(adapter, AcInfinityUisAdapter) and adapter.has_controller_mode_conflict():
            issue_id = f"{ISSUE_UIS_CONFLICT_PREFIX}{entry.entry_id}_{act_id}"
            active_issue_ids.add(issue_id)
            mode_entity = str(entry.data.get(CONF_EXHAUST_MODE_SELECT, ""))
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
                },
            )

    # 3) Empty humidifier / dehumidifier tank detection (auto-clears once refilled)
    if data.result.status is ControllerStatus.FAULT_EMPTY_TANK or any(
        ev.code.endswith("_tank_empty_or_idle") for ev in data.result.safety_events
    ):
        tank_issue_id = f"{ISSUE_EMPTY_TANK_PREFIX}{entry.entry_id}"
        active_issue_ids.add(tank_issue_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            tank_issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="empty_appliance_tank",
            translation_placeholders={"growbox": growbox_name},
            data={"entry_id": entry.entry_id},
        )

    # 4) Latched Irrigation Zone safety lockouts
    for zone_id, rt in data.irrigation_zones.items():
        if rt.result.state.locked_status is not None:
            lock_issue_id = f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}{entry.entry_id}_{zone_id}"
            active_issue_ids.add(lock_issue_id)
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
                    "reason": rt.result.state.locked_status.value,
                },
                data={
                    "entry_id": entry.entry_id,
                    "zone_id": zone_id,
                },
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


def _replace_entity_in_mapping(
    mapping: dict[str, Any],
    old_entity_id: str,
    new_entity_id: str,
) -> bool:
    changed = False
    for key, val in list(mapping.items()):
        if val == old_entity_id:
            mapping[key] = new_entity_id
            changed = True
        elif isinstance(val, list) and old_entity_id in val:
            replaced = [new_entity_id if item == old_entity_id else item for item in val]
            mapping[key] = list(dict.fromkeys(replaced))
            changed = True
    return changed


class RebindMissingEntityRepairFlow(RepairsFlow):
    """Interactive Repair flow rebinding a renamed or replaced source entity."""

    def __init__(self, data: dict[str, str | int | float | None] | None) -> None:
        super().__init__()
        self._data = data or {}

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> RepairsFlowResult:
        """Select replacement entity and update entry/options/subentries in place."""
        entry_id = str(self._data.get("entry_id", ""))
        old_entity_id = str(self._data.get("missing_entity_id", ""))
        entry = self.hass.config_entries.async_get_entry(entry_id)
        if entry is None or not old_entity_id:
            return self.async_abort(reason="entry_not_found")

        domain = old_entity_id.split(".", maxsplit=1)[0]
        if user_input is not None:
            new_entity_id = str(user_input[CONF_REPLACEMENT_ENTITY]).strip()
            new_data = dict(entry.data)
            new_opts = dict(entry.options)
            data_changed = _replace_entity_in_mapping(new_data, old_entity_id, new_entity_id)
            opts_changed = _replace_entity_in_mapping(new_opts, old_entity_id, new_entity_id)
            if data_changed or opts_changed:
                self.hass.config_entries.async_update_entry(
                    entry,
                    data=new_data,
                    options=new_opts,
                )
            for sub in list(entry.subentries.values()):
                sub_data = dict(sub.data)
                if _replace_entity_in_mapping(sub_data, old_entity_id, new_entity_id):
                    self.hass.config_entries.async_update_subentry(entry, sub, data=sub_data)
                    if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                        room_key = config_entry_unique_id(
                            str(sub.data.get(CONF_ROOM_NAME, sub.title))
                        )
                        for other_entry in self.hass.config_entries.async_entries(DOMAIN):
                            if other_entry.entry_id == entry.entry_id:
                                continue
                            for other_sub in list(other_entry.subentries.values()):
                                if other_sub.subentry_type != SUBENTRY_TYPE_LUNG_ROOM:
                                    continue
                                other_key = config_entry_unique_id(
                                    str(other_sub.data.get(CONF_ROOM_NAME, other_sub.title))
                                )
                                if other_key != room_key:
                                    continue
                                other_data = dict(other_sub.data)
                                if _replace_entity_in_mapping(
                                    other_data, old_entity_id, new_entity_id
                                ):
                                    self.hass.config_entries.async_update_subentry(
                                        other_entry,
                                        other_sub,
                                        data=other_data,
                                    )
            return self.async_create_entry(data={})

        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_REPLACEMENT_ENTITY): selector.EntitySelector(
                        selector.EntitySelectorConfig(domain=domain)
                    )
                }
            ),
            description_placeholders={"entity_id": old_entity_id},
        )


class AcInfinityConflictRepairFlow(RepairsFlow):
    """Switch an AC Infinity UIS port from internal Auto/VPD to manual HA control."""

    def __init__(self, data: dict[str, str | int | float | None] | None) -> None:
        super().__init__()
        self._data = data or {}

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> RepairsFlowResult:
        """Confirm switching the UIS port mode select to 'On'."""
        entry_id = str(self._data.get("entry_id", ""))
        mode_entity_id = str(self._data.get("mode_entity_id", ""))
        if user_input is not None:
            entry = self.hass.config_entries.async_get_entry(entry_id) if entry_id else None
            runtime_data = getattr(entry, "runtime_data", None) if entry is not None else None
            if mode_entity_id and self.hass.services.has_service("select", "select_option"):
                on_option = _resolve_select_on_option(self.hass, mode_entity_id)
                ctx = (
                    runtime_data.override_tracker.create_command_context(
                        (mode_entity_id,),
                        expected_state=on_option,
                    )
                    if runtime_data is not None
                    else None
                )
                await self.hass.services.async_call(
                    "select",
                    "select_option",
                    {ATTR_ENTITY_ID: mode_entity_id, "option": on_option},
                    blocking=True,
                    context=ctx,
                )
            if runtime_data is not None:
                await runtime_data.coordinator.async_refresh()
            return self.async_create_entry(data={})

        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({}),
            description_placeholders={"entity_id": mode_entity_id},
        )


class IrrigationLockoutRepairFlow(RepairsFlow):
    """Clear a latched irrigation safety lockout directly from Home Assistant Repairs."""

    def __init__(self, data: dict[str, str | int | float | None] | None) -> None:
        super().__init__()
        self._data = data or {}

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> RepairsFlowResult:
        """Confirm physical inspection of the zone and clear the lockout."""
        entry_id = str(self._data.get("entry_id", ""))
        zone_id = str(self._data.get("zone_id", ""))
        entry = self.hass.config_entries.async_get_entry(entry_id)
        if entry is None or not zone_id:
            return self.async_abort(reason="entry_not_found")

        if user_input is not None:
            runtime_data = getattr(entry, "runtime_data", None)
            if runtime_data is not None:
                await runtime_data.coordinator.async_clear_zone_lockout(zone_id)
            return self.async_create_entry(data={})

        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({}),
        )


def _resolve_select_on_option(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    if state is not None:
        raw_opts = state.attributes.get("options")
        if isinstance(raw_opts, (list, tuple)):
            for opt in raw_opts:
                if str(opt).strip().lower() == "on":
                    return str(opt)
    return "On"


async def async_create_fix_flow(
    hass: HomeAssistant,
    issue_id: str,
    data: dict[str, str | int | float | None] | None,
) -> RepairsFlow:
    """Create the appropriate interactive RepairsFlow for ``issue_id``."""
    del hass
    if issue_id.startswith(ISSUE_MISSING_ENTITY_PREFIX):
        return RebindMissingEntityRepairFlow(data)
    if issue_id.startswith(ISSUE_UIS_CONFLICT_PREFIX):
        return AcInfinityConflictRepairFlow(data)
    if issue_id.startswith(ISSUE_IRRIGATION_LOCKOUT_PREFIX):
        return IrrigationLockoutRepairFlow(data)
    return ConfirmRepairFlow()
