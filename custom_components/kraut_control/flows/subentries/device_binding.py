"""Device Wiring (Binding) ConfigSubentryFlow, selector schema, and validators."""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from typing import Final, Literal

import probatio as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import selector

from ...binding_uniqueness import (
    ActuatorSlot,
    absorbable_circulation_fan_controls,
    collect_entry_actuator_slots,
    validate_actuator_uniqueness,
)
from ...bindings import iter_stored_device_bindings, serialize_device_binding
from ...coercion import opt_str
from ...const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_DEVICE_BINDINGS,
    CONF_IRRIGATION_ACTUATOR,
    DOMAIN,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ...engine.models import ActuatorRole
from ...i18n import resolve_hass_language, t_or
from ...identifiers import friendly_entity_name
from ..selectors import opt_entity, schema_from_fields
from .common import (
    EntryRef,
    FlowData,
    FlowMapping,
    SingleStepSubentryFlow,
    subentry_unique_id,
)

__all__ = [
    "DeviceBindingSubentryFlow",
    "build_device_binding_schema",
    "collect_bindable_control_entities",
    "validate_device_binding",
]

type AuxSlotKind = Literal["mode_select", "power_switch"]

_BINDING_OPTIONAL_KEYS: Final[tuple[str, ...]] = (
    CONF_BINDING_NAME,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
    CONF_BINDING_POWER_SENSOR,
)


def collect_bindable_control_entities(
    entry: EntryRef,
    *,
    include_entity_id: str | None = None,
) -> list[str]:
    """Return ordered unique actuator control entity IDs configured on ``entry``."""
    controls: list[str] = []
    seen: set[str] = set()

    def _add(raw: object) -> None:
        if (eid := opt_str(raw)) is not None and (key := eid.lower()) not in seen:
            seen.add(key)
            controls.append(eid)

    for binding in iter_stored_device_bindings(entry.data):
        _add(binding.control)
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            _add(sub.data.get(CONF_IRRIGATION_ACTUATOR))
    _add(include_entity_id)
    return controls


def _resolve_default_control(
    raw_control: object,
    control_ids: Sequence[str],
) -> str | None:
    """Return matching control entity ID from ``control_ids``, falling back to the first."""
    if not control_ids:
        return None
    if (cleaned := opt_str(raw_control)) is not None:
        if cleaned in control_ids:
            return cleaned
        by_lower = {eid.lower(): eid for eid in control_ids}
        if (matched := by_lower.get(cleaned.lower())) is not None:
            return matched
    return control_ids[0]


def _collect_bindable_control_roles(entry: EntryRef) -> dict[str, ActuatorRole]:
    """Map lowercased bindable control entity IDs on ``entry`` to their primary role."""
    roles: dict[str, ActuatorRole] = {}
    for binding in iter_stored_device_bindings(entry.data):
        roles.setdefault(binding.control.strip().lower(), binding.role)
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            if (eid := opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None:
                roles.setdefault(eid.lower(), ActuatorRole.IRRIGATION_VALVE)
    return roles


def build_device_binding_schema(
    hass: HomeAssistant,
    entry: EntryRef,
    defaults: FlowMapping,
    *,
    current_control: str | None = None,
) -> vol.Schema:
    """Schema for adding or editing a cross-device Device Wiring subentry."""
    control_ids = collect_bindable_control_entities(entry, include_entity_id=current_control)
    roles_by_control = _collect_bindable_control_roles(entry)
    lang = resolve_hass_language(hass)
    options: list[selector.SelectOptionDict] = []
    for eid in control_ids:
        fname = friendly_entity_name(hass, eid)
        entity_label = eid if fname == eid else f"{fname} ({eid})"
        role = roles_by_control.get(eid.lower())
        if role is not None:
            role_label = t_or(lang, f"logbook.roles.{role.value}", role.value)
            label = f"{role_label} · {entity_label}"
        else:
            label = entity_label
        options.append(selector.SelectOptionDict(value=eid, label=label))

    default_control = _resolve_default_control(
        defaults.get(CONF_BINDING_CONTROL_ENTITY),
        control_ids,
    )
    control_marker = (
        vol.Required(CONF_BINDING_CONTROL_ENTITY, default=default_control)
        if default_control is not None
        else vol.Required(CONF_BINDING_CONTROL_ENTITY)
    )

    clean_name = opt_str(defaults.get(CONF_BINDING_NAME))
    name_key = (
        vol.Optional(CONF_BINDING_NAME, description={"suggested_value": clean_name})
        if clean_name is not None
        else vol.Optional(CONF_BINDING_NAME)
    )

    return schema_from_fields(
        (
            control_marker,
            selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=options,
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
        ),
        (name_key, selector.TextSelector()),
        opt_entity(CONF_BINDING_MODE_SELECT, defaults, domain="select"),
        opt_entity(CONF_BINDING_POWER_SWITCH, defaults, domain="switch"),
        opt_entity(
            CONF_BINDING_POWER_SENSOR,
            defaults,
            domain="sensor",
            device_class=SensorDeviceClass.POWER,
        ),
    )


def _validate_device_binding_aux_uniqueness(
    hass: HomeAssistant | None,
    entry: EntryRef,
    *,
    control: str,
    mode_select: str,
    power_switch: str,
    exclude_subentry_id: str | None,
    existing_errors: Mapping[str, str],
) -> dict[str, str]:
    norm_control = control.strip().lower()
    slot_specs: tuple[tuple[str, str, AuxSlotKind], ...] = (
        (CONF_BINDING_MODE_SELECT, mode_select, "mode_select"),
        (CONF_BINDING_POWER_SWITCH, power_switch, "power_switch"),
    )
    aux_candidates = [
        ActuatorSlot(
            field_key=field_key,
            entity_id=entity_id.lower(),
            owner_control=norm_control,
            slot_kind=slot_kind,
        )
        for field_key, raw_entity, slot_kind in slot_specs
        if field_key not in existing_errors and (entity_id := opt_str(raw_entity)) is not None
    ]
    if not aux_candidates:
        return {}
    absorbable = absorbable_circulation_fan_controls(
        entry,
        owner_control=norm_control,
        exclude_subentry_id=exclude_subentry_id,
    )
    existing = collect_entry_actuator_slots(entry, exclude_subentry_id=exclude_subentry_id)
    if absorbable:
        existing = [
            slot
            for slot in existing
            if not (
                slot.field_key == ActuatorRole.CIRCULATION_FAN.value
                and slot.slot_kind == "control"
                and slot.entity_id in absorbable
            )
        ]
    if hass is not None:
        for other_entry in hass.config_entries.async_entries(DOMAIN):
            if other_entry.entry_id != entry.entry_id:
                existing.extend(
                    collect_entry_actuator_slots(
                        other_entry,
                        include_tent=False,
                        include_lung_room=False,
                        include_device_bindings=False,
                    )
                )
    return validate_actuator_uniqueness(aux_candidates, existing)


def _has_existing_device_binding(
    entry: EntryRef,
    norm_control: str,
    *,
    exclude_subentry_id: str | None,
) -> bool:
    """Return True if another device_binding subentry on ``entry`` already binds ``norm_control``."""
    for sub in entry.subentries.values():
        if sub.subentry_type != SUBENTRY_TYPE_DEVICE_BINDING:
            continue
        if exclude_subentry_id is not None and sub.subentry_id == exclude_subentry_id:
            continue
        existing = opt_str(sub.data.get(CONF_BINDING_CONTROL_ENTITY))
        if existing is not None and existing.lower() == norm_control:
            return True
    return False


def _validate_device_binding_slots(
    *,
    norm_control: str,
    binding_name: str | None = None,
    norm_mode: str | None,
    norm_switch: str | None,
    norm_sensor: str | None,
) -> dict[str, str]:
    """Validate wiring slot presence, self-binding, and switch-on-switch constraints."""
    errors: dict[str, str] = {}
    if not (opt_str(binding_name) or norm_mode or norm_switch or norm_sensor):
        errors["base"] = "wiring_slot_required"
    if norm_mode is not None and norm_mode == norm_control:
        errors[CONF_BINDING_MODE_SELECT] = "self_binding_not_allowed"
    if norm_switch is not None and norm_switch == norm_control:
        errors[CONF_BINDING_POWER_SWITCH] = "self_binding_not_allowed"
    elif norm_switch is not None and norm_control.startswith("switch."):
        errors[CONF_BINDING_POWER_SWITCH] = "power_switch_on_switch_control"
    if norm_sensor is not None and norm_sensor == norm_control:
        errors[CONF_BINDING_POWER_SENSOR] = "self_binding_not_allowed"
    return errors


def validate_device_binding(
    entry: EntryRef,
    *,
    hass: HomeAssistant | None = None,
    control: str,
    binding_name: str = "",
    mode_select: str,
    power_switch: str,
    power_sensor: str,
    exclude_subentry_id: str | None = None,
    allowed_controls: Collection[str] | None = None,
) -> dict[str, str]:
    """Validate Device Wiring subentry submission against entry slots and constraints."""
    errors: dict[str, str] = {}
    clean_control = opt_str(control)
    if clean_control is None:
        errors[CONF_BINDING_CONTROL_ENTITY] = "control_required"
        return errors

    norm_control = clean_control.lower()
    if allowed_controls is not None and norm_control not in {
        cleaned.lower() for item in allowed_controls if (cleaned := opt_str(item)) is not None
    }:
        errors[CONF_BINDING_CONTROL_ENTITY] = "control_required"
        return errors

    if _has_existing_device_binding(
        entry,
        norm_control,
        exclude_subentry_id=exclude_subentry_id,
    ):
        errors[CONF_BINDING_CONTROL_ENTITY] = "control_already_bound"

    clean_name = opt_str(binding_name)
    clean_mode = opt_str(mode_select)
    clean_switch = opt_str(power_switch)
    clean_sensor = opt_str(power_sensor)
    errors.update(
        _validate_device_binding_slots(
            norm_control=norm_control,
            binding_name=clean_name,
            norm_mode=clean_mode.lower() if clean_mode is not None else None,
            norm_switch=clean_switch.lower() if clean_switch is not None else None,
            norm_sensor=clean_sensor.lower() if clean_sensor is not None else None,
        )
    )
    errors.update(
        _validate_device_binding_aux_uniqueness(
            hass,
            entry,
            control=norm_control,
            mode_select=clean_mode or "",
            power_switch=clean_switch or "",
            exclude_subentry_id=exclude_subentry_id,
            existing_errors=errors,
        )
    )
    return errors


class DeviceBindingSubentryFlow(SingleStepSubentryFlow):
    """Link cross-device mode select, power switch, or power sensor to one physical actuator."""

    subentry_type = SUBENTRY_TYPE_DEVICE_BINDING
    name_key = CONF_BINDING_CONTROL_ENTITY
    check_unique_name = False

    @staticmethod
    def _current_control(subentry: ConfigSubentry | None) -> str | None:
        if subentry is None:
            return None
        return opt_str(subentry.data.get(CONF_BINDING_CONTROL_ENTITY))

    def _pre_step_abort(self, entry: EntryRef, subentry: ConfigSubentry | None) -> str | None:
        bindable = collect_bindable_control_entities(
            entry, include_entity_id=self._current_control(subentry)
        )
        return None if bindable else "no_actuators_configured"

    def _merge_input(
        self,
        existing: FlowMapping,
        user_input: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> FlowData:
        del existing
        merged = dict(user_input)
        if (raw_control := opt_str(user_input.get(CONF_BINDING_CONTROL_ENTITY))) is not None:
            bindable = collect_bindable_control_entities(
                entry, include_entity_id=self._current_control(subentry)
            )
            by_lower = {eid.lower(): eid for eid in bindable}
            if (canonical := by_lower.get(raw_control.lower())) is not None:
                merged[CONF_BINDING_CONTROL_ENTITY] = canonical
        return merged

    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        subentry = (
            entry.subentries.get(exclude_subentry_id) if exclude_subentry_id is not None else None
        )
        bindable = collect_bindable_control_entities(
            entry, include_entity_id=self._current_control(subentry)
        )
        return validate_device_binding(
            entry,
            hass=self.hass,
            control=opt_str(flat_input.get(CONF_BINDING_CONTROL_ENTITY)) or "",
            binding_name=opt_str(flat_input.get(CONF_BINDING_NAME)) or "",
            mode_select=opt_str(flat_input.get(CONF_BINDING_MODE_SELECT)) or "",
            power_switch=opt_str(flat_input.get(CONF_BINDING_POWER_SWITCH)) or "",
            power_sensor=opt_str(flat_input.get(CONF_BINDING_POWER_SENSOR)) or "",
            exclude_subentry_id=exclude_subentry_id,
            allowed_controls=bindable,
        )

    def _before_commit(
        self,
        entry: EntryRef,
        cleaned: FlowData,
        *,
        subentry: ConfigSubentry | None,
    ) -> None:
        """Fold promoted standalone circulation-fan entities out of ``entry.data`` on commit."""
        control = opt_str(cleaned.get(CONF_BINDING_CONTROL_ENTITY))
        promoted_aux = {
            eid.lower()
            for key in (CONF_BINDING_MODE_SELECT, CONF_BINDING_POWER_SWITCH)
            if (eid := opt_str(cleaned.get(key))) is not None
        }
        if control is None or not promoted_aux:
            return
        exclude_id = subentry.subentry_id if subentry is not None else None
        absorbable = absorbable_circulation_fan_controls(
            entry,
            owner_control=control,
            exclude_subentry_id=exclude_id,
        )
        to_prune = promoted_aux & absorbable
        if not to_prune:
            return
        updated_bindings = [
            serialize_device_binding(binding)
            for binding in iter_stored_device_bindings(entry.data)
            if not (
                binding.role is ActuatorRole.CIRCULATION_FAN
                and binding.control.strip().lower() in to_prune
            )
        ]
        self.hass.config_entries.async_update_entry(
            entry,
            data={**entry.data, CONF_DEVICE_BINDINGS: updated_bindings},
        )

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        control = opt_str(flat_input.get(CONF_BINDING_CONTROL_ENTITY)) or ""
        binding_name = opt_str(flat_input.get(CONF_BINDING_NAME))
        cleaned: FlowData = {CONF_BINDING_CONTROL_ENTITY: control}
        for key in _BINDING_OPTIONAL_KEYS:
            if (val := opt_str(flat_input.get(key))) is not None:
                cleaned[key] = val
        title = binding_name or friendly_entity_name(self.hass, control)
        return title, cleaned, subentry_unique_id(self.subentry_type, control)

    def _build_schema(
        self,
        defaults: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> vol.Schema:
        return build_device_binding_schema(
            self.hass,
            entry,
            defaults,
            current_control=self._current_control(subentry),
        )
