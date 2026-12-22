"""Modular ConfigSubentryFlows for Lung Room, Irrigation, Phase Recipes, and Curing."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Mapping
from typing import Any

import probatio as vol
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigSubentry,
    ConfigSubentryFlow,
    SubentryFlowResult,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import selector, translation

from ..bindings import (
    ActuatorSlot,
    collect_entry_actuator_slots,
    lung_room_actuator_slots,
    validate_actuator_uniqueness,
)
from ..coercion import opt_float as _opt_float
from ..coercion import safe_float as _safe_float
from ..coercion import safe_int as _safe_int
from ..const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_ZONE_NAME,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_PULSE_SECONDS,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    MAX_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_SPAN_PCT,
    SECTION_IRRIGATION_CUSTOM_VWC,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_QUIET_HOURS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SHARED_LUNG_ROOM_NEW,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from ..engine.models import StandbyReleasePolicy
from ..identifiers import config_entry_unique_id, friendly_entity_name
from ..lung_room_siblings import iter_lung_room_siblings
from .helpers import (
    build_curing_container_schema,
    build_device_binding_schema,
    build_irrigation_zone_schema,
    build_lung_room_schema,
    build_lung_room_standby_schema,
    build_phase_recipe_schema,
)
from .selectors import flatten_sections
from .subentry_schemas import collect_bindable_control_entities


def _discover_shareable_lung_rooms(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str,
) -> dict[str, tuple[str, ConfigSubentry]]:
    """Find Lung Room subentries configured on sibling growboxes for 1-click sharing."""
    found: dict[str, tuple[str, ConfigSubentry]] = {}
    for entry, subentry in iter_lung_room_siblings(hass, exclude_entry_id=exclude_entry_id):
        token = f"{entry.entry_id}:{subentry.subentry_id}"
        label = f"{subentry.title} ({entry.title})"
        found[token] = (label, subentry)
    return found


_LUNG_ROOM_OPTIONAL_ENTITIES = (
    "window_sensors",
    "room_ventilation_entity",
    "room_extract_fan",
    "room_dehumidifier",
    "room_humidifier",
    "room_climate",
    "shading_covers",
)

_LUNG_ROOM_SECTIONS = (
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_QUIET_HOURS,
)

_IRRIGATION_ZONE_SECTIONS = (
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_CUSTOM_VWC,
    SECTION_IRRIGATION_SENSORS,
)

_PHASE_RECIPE_SECTIONS = (
    SECTION_RECIPE_TEMPERATURES,
    SECTION_RECIPE_HUMIDITY_VPD,
)

_IRRIGATION_SCHEDULE_DEFAULTS: dict[str, int] = {
    CONF_INTERVAL_HOURS: DEFAULT_INTERVAL_HOURS,
    CONF_PULSE_SECONDS: DEFAULT_PULSE_SECONDS,
    CONF_MAX_PULSE_WATCHDOG_SECONDS: DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_DAILY_MAX_SECONDS: DEFAULT_DAILY_MAX_SECONDS,
}

_PHASE_RECIPE_NUMERIC_DEFAULTS: dict[str, float] = {
    CONF_DAY_TEMP_LOW_C: 23.0,
    CONF_DAY_TEMP_HIGH_C: 25.0,
    CONF_NIGHT_TEMP_LOW_C: 19.0,
    CONF_NIGHT_TEMP_HIGH_C: 21.0,
    CONF_TARGET_RH_LOW_PCT: 48.0,
    CONF_TARGET_RH_HIGH_PCT: 54.0,
    CONF_TARGET_VPD_LOW_KPA: 1.1,
    CONF_TARGET_VPD_HIGH_KPA: 1.4,
}


class LungRoomSubentryFlow(ConfigSubentryFlow):
    """Add (or 1-click share) a Lung Room module, or reconfigure an existing one."""

    def __init__(self) -> None:
        super().__init__()
        self._draft: dict[str, Any] = {}
        self._is_reconfigure = False

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Offer 1-click room sharing when another tent already has a Lung Room, else details."""
        entry = self._get_entry()
        if any(sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM for sub in entry.subentries.values()):
            return self.async_abort(reason="already_configured")

        shareable = _discover_shareable_lung_rooms(self.hass, exclude_entry_id=entry.entry_id)
        if not shareable:
            return await self.async_step_details()

        if user_input is not None:
            choice = str(user_input[CONF_SHARED_LUNG_ROOM_SOURCE])
            if choice == SHARED_LUNG_ROOM_NEW or choice not in shareable:
                return await self.async_step_details()
            _, source_sub = shareable[choice]
            data = dict(source_sub.data)
            room_name = str(data.get(CONF_ROOM_NAME, source_sub.title)).strip()
            return self.async_create_entry(
                title=room_name,
                data=data,
                unique_id=_subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name),
            )

        # Resolve only the sentinel option via translations; sibling tokens use dynamic labels.
        translations = await translation.async_get_translations(
            self.hass,
            self.hass.config.language,
            "selector",
            {DOMAIN},
        )
        new_room_label = translations.get(
            f"component.{DOMAIN}.selector.shared_lung_room.options.{SHARED_LUNG_ROOM_NEW}",
            "Configure a separate new Lung Room",
        )
        options = [
            selector.SelectOptionDict(value=token, label=label)
            for token, (label, _) in shareable.items()
        ]
        options.append(
            selector.SelectOptionDict(
                value=SHARED_LUNG_ROOM_NEW,
                label=new_room_label,
            )
        )
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_SHARED_LUNG_ROOM_SOURCE,
                        default=next(iter(shareable)),
                    ): selector.SelectSelector(
                        selector.SelectSelectorConfig(
                            options=options,
                            mode=selector.SelectSelectorMode.DROPDOWN,
                        )
                    )
                }
            ),
        )

    async def async_step_details(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Configure sensors, actuators, mold ceiling, and standby policy of a Lung Room."""
        entry = self._get_entry()
        self._is_reconfigure = False
        errors: dict[str, str] = {}
        form_defaults: Mapping[str, Any] = self._draft
        if user_input is not None:
            flat_input = flatten_sections(user_input, _LUNG_ROOM_SECTIONS)
            room_name, errors = _validate_lung_room_input(
                self.hass,
                entry,
                flat_input,
                exclude_entry_id=entry.entry_id,
            )
            form_defaults = flat_input
            if not errors:
                cleaned = self._merge_lung_room_input({}, flat_input, room_name)
                if not self._needs_standby_baseline_step(cleaned):
                    cleaned.pop(CONF_STANDBY_BASELINE_PRESET, None)
                    cleaned.pop(CONF_STANDBY_BASELINE_FAN_PCT, None)
                self._draft = cleaned
                if self._needs_standby_baseline_step(cleaned):
                    return await self.async_step_standby_baseline()
                return self.async_create_entry(
                    title=room_name,
                    data=cleaned,
                    unique_id=_subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name),
                )

        return self.async_show_form(
            step_id="details",
            data_schema=build_lung_room_schema(form_defaults),
            errors=errors,
        )

    async def async_step_reconfigure(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Edit an existing Lung Room subentry."""
        entry = self._get_entry()
        subentry = self._get_reconfigure_subentry()
        self._is_reconfigure = True
        errors: dict[str, str] = {}

        form_defaults: Mapping[str, Any] = subentry.data
        if user_input is not None:
            flat_input = flatten_sections(user_input, _LUNG_ROOM_SECTIONS)
            raw_room_name = str(flat_input.get(CONF_ROOM_NAME, "")).strip()
            candidate = self._merge_lung_room_input(subentry.data, flat_input, raw_room_name)
            old_room_key = config_entry_unique_id(
                str(subentry.data.get(CONF_ROOM_NAME, subentry.title))
            )
            room_name, errors = _validate_lung_room_input(
                self.hass,
                entry,
                candidate,
                exclude_entry_id=entry.entry_id,
                ignore_room_key=old_room_key,
            )
            form_defaults = candidate

            if not errors:
                cleaned = dict(candidate)
                if not self._needs_standby_baseline_step(cleaned):
                    cleaned.pop(CONF_STANDBY_BASELINE_PRESET, None)
                    cleaned.pop(CONF_STANDBY_BASELINE_FAN_PCT, None)
                self._draft = cleaned
                if self._needs_standby_baseline_step(cleaned):
                    return await self.async_step_standby_baseline()
                # Sync siblings before finishing so renames stay linked by old_room_key.
                _sync_shared_lung_room_siblings(
                    self.hass,
                    source_entry_id=entry.entry_id,
                    old_room_key=old_room_key,
                    room_name=room_name,
                    data=cleaned,
                )
                return _finish_subentry_reconfigure(
                    self,
                    entry,
                    subentry,
                    title=room_name,
                    data=cleaned,
                    unique_id=_subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name),
                )

        return self.async_show_form(
            step_id="reconfigure",
            data_schema=build_lung_room_schema(form_defaults),
            errors=errors,
        )

    async def async_step_standby_baseline(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Ask for standby preset or fan percentage only when 'apply_baseline_preset' is chosen."""
        errors: dict[str, str] = {}
        if user_input is not None:
            merged = dict(self._draft)
            if CONF_STANDBY_BASELINE_FAN_PCT in user_input:
                merged.pop(CONF_STANDBY_BASELINE_PRESET, None)
                merged[CONF_STANDBY_BASELINE_FAN_PCT] = _safe_float(
                    user_input[CONF_STANDBY_BASELINE_FAN_PCT],
                    0.0,
                )
            elif CONF_STANDBY_BASELINE_PRESET in user_input:
                preset_val = str(user_input[CONF_STANDBY_BASELINE_PRESET]).strip()
                if not preset_val:
                    errors[CONF_STANDBY_BASELINE_PRESET] = "invalid_preset"
                else:
                    merged.pop(CONF_STANDBY_BASELINE_FAN_PCT, None)
                    merged[CONF_STANDBY_BASELINE_PRESET] = preset_val

            if not errors:
                room_name = str(merged[CONF_ROOM_NAME])
                if self._is_reconfigure:
                    entry = self._get_entry()
                    subentry = self._get_reconfigure_subentry()
                    old_room_key = config_entry_unique_id(
                        str(subentry.data.get(CONF_ROOM_NAME, subentry.title))
                    )
                    _sync_shared_lung_room_siblings(
                        self.hass,
                        source_entry_id=entry.entry_id,
                        old_room_key=old_room_key,
                        room_name=room_name,
                        data=merged,
                    )
                    return _finish_subentry_reconfigure(
                        self,
                        entry,
                        subentry,
                        title=room_name,
                        data=merged,
                        unique_id=_subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name),
                    )
                return self.async_create_entry(
                    title=room_name,
                    data=merged,
                    unique_id=_subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name),
                )

        return self.async_show_form(
            step_id="standby_baseline",
            data_schema=build_lung_room_standby_schema(self.hass, self._draft),
            errors=errors,
        )

    @staticmethod
    def _needs_standby_baseline_step(data: Mapping[str, Any]) -> bool:
        return bool(
            data.get(CONF_STANDBY_RELEASE_POLICY)
            == StandbyReleasePolicy.APPLY_BASELINE_PRESET.value
            and data.get(CONF_ROOM_VENTILATION_ENTITY)
        )

    @staticmethod
    def _merge_lung_room_input(
        existing: Mapping[str, Any],
        flat_input: Mapping[str, Any],
        room_name: str,
    ) -> dict[str, Any]:
        cleaned = dict(existing)
        # Cleared optional selectors are omitted by HA; drop old values first.
        for key in _LUNG_ROOM_OPTIONAL_ENTITIES:
            cleaned.pop(key, None)
        cleaned.update({k: v for k, v in flat_input.items() if v not in ("", None)})
        cleaned[CONF_ROOM_NAME] = room_name
        return cleaned


class _SingleStepSubentryFlow(ConfigSubentryFlow, ABC):
    """Shared ``user`` / ``reconfigure`` scaffold for single-step ConfigSubentryFlows."""

    subentry_type: str
    name_key: str
    default_name_prefix: str | None = None
    strip_empty_values: bool = True

    def _merge_input(
        self,
        existing: Mapping[str, Any],
        user_input: Mapping[str, Any],
    ) -> dict[str, Any]:
        del existing
        return dict(user_input)

    @abstractmethod
    def _validate(self, flat_input: Mapping[str, Any]) -> dict[str, str]: ...

    def _validate_with_context(
        self,
        entry: ConfigEntry[Any],
        flat_input: Mapping[str, Any],
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        del entry, exclude_subentry_id
        return self._validate(flat_input)

    @abstractmethod
    def _build_schema(self, defaults: Mapping[str, Any]) -> vol.Schema: ...

    async def _async_handle_step(
        self,
        *,
        step_id: str,
        user_input: dict[str, Any] | None,
        subentry: ConfigSubentry | None,
    ) -> SubentryFlowResult:
        entry = self._get_entry()
        existing = subentry.data if subentry is not None else {}
        flat_input = self._merge_input(existing, user_input) if user_input is not None else None
        exclude_id = subentry.subentry_id if subentry is not None else None
        errors = (
            self._validate_with_context(entry, flat_input, exclude_subentry_id=exclude_id)
            if flat_input is not None
            else {}
        )
        if flat_input is not None and not errors:
            name = str(flat_input[self.name_key]).strip()
            if _has_duplicate_subentry_name(
                entry,
                self.subentry_type,
                name,
                exclude_subentry_id=subentry.subentry_id if subentry is not None else None,
            ):
                errors[self.name_key] = "name_already_exists"
        if flat_input is not None and not errors:
            name = str(flat_input[self.name_key]).strip()
            cleaned = (
                {k: v for k, v in flat_input.items() if v not in ("", None)}
                if self.strip_empty_values
                else dict(flat_input)
            )
            cleaned[self.name_key] = name
            uid = _subentry_unique_id(self.subentry_type, name)
            if subentry is not None:
                return _finish_subentry_reconfigure(
                    self,
                    entry,
                    subentry,
                    title=name,
                    data=cleaned,
                    unique_id=uid,
                )
            return self.async_create_entry(title=name, data=cleaned, unique_id=uid)

        if subentry is not None:
            defaults: Mapping[str, Any] = flat_input if flat_input is not None else subentry.data
        elif user_input is not None:
            defaults = dict(user_input)
        elif self.default_name_prefix is not None:
            defaults = {
                self.name_key: _next_default_subentry_name(
                    entry, self.subentry_type, self.default_name_prefix
                )
            }
        else:
            defaults = {}
        return self.async_show_form(
            step_id=step_id,
            data_schema=self._build_schema(defaults),
            errors=errors,
        )

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Create a new subentry."""
        return await self._async_handle_step(step_id="user", user_input=user_input, subentry=None)

    async def async_step_reconfigure(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Edit an existing subentry."""
        return await self._async_handle_step(
            step_id="reconfigure",
            user_input=user_input,
            subentry=self._get_reconfigure_subentry(),
        )


class IrrigationZoneSubentryFlow(_SingleStepSubentryFlow):
    """Add or reconfigure one of ``1..N`` modular Irrigation Zones."""

    subentry_type = SUBENTRY_TYPE_IRRIGATION_ZONE
    name_key = CONF_ZONE_NAME
    default_name_prefix = "Zone"

    def _merge_input(
        self,
        existing: Mapping[str, Any],
        user_input: Mapping[str, Any],
    ) -> dict[str, Any]:
        return _merge_irrigation_zone_input(existing, user_input)

    def _validate(self, flat_input: Mapping[str, Any]) -> dict[str, str]:
        return _validate_irrigation_zone(flat_input)

    def _validate_with_context(
        self,
        entry: ConfigEntry[Any],
        flat_input: Mapping[str, Any],
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        errors = self._validate(flat_input)
        actuator_id = str(flat_input.get(CONF_IRRIGATION_ACTUATOR, "")).strip()
        if (
            CONF_IRRIGATION_ACTUATOR not in errors
            and actuator_id
            and _has_duplicate_irrigation_actuator(
                self.hass,
                actuator_id,
                exclude_entry_id=entry.entry_id,
                exclude_subentry_id=exclude_subentry_id,
            )
        ):
            errors[CONF_IRRIGATION_ACTUATOR] = "actuator_already_assigned"
        return errors

    def _build_schema(self, defaults: Mapping[str, Any]) -> vol.Schema:
        return build_irrigation_zone_schema(defaults)


class PhaseRecipeSubentryFlow(_SingleStepSubentryFlow):
    """Add or edit a Custom Phase Recipe subentry."""

    subentry_type = SUBENTRY_TYPE_PHASE_RECIPE
    name_key = CONF_RECIPE_NAME
    strip_empty_values = False

    def _merge_input(
        self,
        existing: Mapping[str, Any],
        user_input: Mapping[str, Any],
    ) -> dict[str, Any]:
        return _merge_phase_recipe_input(existing, user_input)

    def _validate(self, flat_input: Mapping[str, Any]) -> dict[str, str]:
        return _validate_phase_recipe(flat_input)

    def _build_schema(self, defaults: Mapping[str, Any]) -> vol.Schema:
        return build_phase_recipe_schema(defaults)


class CuringContainerSubentryFlow(_SingleStepSubentryFlow):
    """Add or edit a BLE curing jar / Grove-Bag hygrometer monitor."""

    subentry_type = SUBENTRY_TYPE_CURING_CONTAINER
    name_key = CONF_CONTAINER_NAME
    default_name_prefix = "Jar"

    def _validate(self, flat_input: Mapping[str, Any]) -> dict[str, str]:
        errors: dict[str, str] = {}
        if not str(flat_input.get(CONF_CONTAINER_NAME, "")).strip():
            errors[CONF_CONTAINER_NAME] = "invalid_name"
        if not str(flat_input.get(CONF_CONTAINER_HUMIDITY_SENSOR, "")).strip():
            errors[CONF_CONTAINER_HUMIDITY_SENSOR] = "sensor_required"
        return errors

    def _build_schema(self, defaults: Mapping[str, Any]) -> vol.Schema:
        return build_curing_container_schema(defaults)


class DeviceBindingSubentryFlow(ConfigSubentryFlow):
    """Link cross-device mode select, power switch, or power sensor to one physical actuator."""

    async def _async_handle_step(
        self,
        *,
        step_id: str,
        user_input: dict[str, Any] | None,
        subentry: ConfigSubentry | None,
    ) -> SubentryFlowResult:
        entry = self._get_entry()
        current_control = (
            str(subentry.data.get(CONF_BINDING_CONTROL_ENTITY, "")).strip() or None
            if subentry is not None
            else None
        )
        bindable = collect_bindable_control_entities(entry, include_entity_id=current_control)
        if not bindable:
            return self.async_abort(reason="no_actuators_configured")

        errors: dict[str, str] = {}
        if user_input is not None:
            control = str(user_input.get(CONF_BINDING_CONTROL_ENTITY, "")).strip()
            binding_name = str(user_input.get(CONF_BINDING_NAME, "")).strip()
            mode_select = str(user_input.get(CONF_BINDING_MODE_SELECT, "")).strip()
            power_switch = str(user_input.get(CONF_BINDING_POWER_SWITCH, "")).strip()
            power_sensor = str(user_input.get(CONF_BINDING_POWER_SENSOR, "")).strip()

            errors = _validate_device_binding(
                entry,
                hass=self.hass,
                control=control,
                mode_select=mode_select,
                power_switch=power_switch,
                power_sensor=power_sensor,
                exclude_subentry_id=subentry.subentry_id if subentry is not None else None,
            )
            if not errors:
                cleaned: dict[str, Any] = {CONF_BINDING_CONTROL_ENTITY: control}
                if binding_name:
                    cleaned[CONF_BINDING_NAME] = binding_name
                if mode_select:
                    cleaned[CONF_BINDING_MODE_SELECT] = mode_select
                if power_switch:
                    cleaned[CONF_BINDING_POWER_SWITCH] = power_switch
                if power_sensor:
                    cleaned[CONF_BINDING_POWER_SENSOR] = power_sensor
                title = binding_name or friendly_entity_name(self.hass, control)
                uid = _subentry_unique_id(SUBENTRY_TYPE_DEVICE_BINDING, control)
                if subentry is not None:
                    return _finish_subentry_reconfigure(
                        self,
                        entry,
                        subentry,
                        title=title,
                        data=cleaned,
                        unique_id=uid,
                    )
                return self.async_create_entry(title=title, data=cleaned, unique_id=uid)

        defaults: Mapping[str, Any] = (
            user_input
            if user_input is not None
            else (subentry.data if subentry is not None else {})
        )
        return self.async_show_form(
            step_id=step_id,
            data_schema=build_device_binding_schema(
                self.hass,
                entry,
                defaults,
                current_control=current_control,
            ),
            errors=errors,
        )

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Create a new cross-device actuator wiring subentry."""
        return await self._async_handle_step(step_id="user", user_input=user_input, subentry=None)

    async def async_step_reconfigure(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Edit an existing cross-device actuator wiring subentry."""
        return await self._async_handle_step(
            step_id="reconfigure",
            user_input=user_input,
            subentry=self._get_reconfigure_subentry(),
        )


def _validate_device_binding_aux_uniqueness(
    hass: HomeAssistant | None,
    entry: ConfigEntry[Any],
    *,
    control: str,
    mode_select: str,
    power_switch: str,
    exclude_subentry_id: str | None,
    existing_errors: Mapping[str, str],
) -> dict[str, str]:
    norm_control = control.strip().lower()
    aux_candidates: list[ActuatorSlot] = []
    if mode_select and CONF_BINDING_MODE_SELECT not in existing_errors:
        aux_candidates.append(
            ActuatorSlot(
                field_key=CONF_BINDING_MODE_SELECT,
                entity_id=mode_select.strip().lower(),
                owner_control=norm_control,
                slot_kind="mode_select",
            )
        )
    if power_switch and CONF_BINDING_POWER_SWITCH not in existing_errors:
        aux_candidates.append(
            ActuatorSlot(
                field_key=CONF_BINDING_POWER_SWITCH,
                entity_id=power_switch.strip().lower(),
                owner_control=norm_control,
                slot_kind="power_switch",
            )
        )
    if not aux_candidates:
        return {}
    existing = collect_entry_actuator_slots(entry, exclude_subentry_id=exclude_subentry_id)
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


def _validate_device_binding(
    entry: ConfigEntry[Any],
    *,
    hass: HomeAssistant | None = None,
    control: str,
    mode_select: str,
    power_switch: str,
    power_sensor: str,
    exclude_subentry_id: str | None = None,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    if not control:
        errors[CONF_BINDING_CONTROL_ENTITY] = "control_required"
        return errors

    for sub in entry.subentries.values():
        if sub.subentry_type != SUBENTRY_TYPE_DEVICE_BINDING:
            continue
        if exclude_subentry_id is not None and sub.subentry_id == exclude_subentry_id:
            continue
        if str(sub.data.get(CONF_BINDING_CONTROL_ENTITY, "")).strip() == control:
            errors[CONF_BINDING_CONTROL_ENTITY] = "control_already_bound"
            break

    if not (mode_select or power_switch or power_sensor):
        errors["base"] = "wiring_slot_required"
    if mode_select and mode_select == control:
        errors[CONF_BINDING_MODE_SELECT] = "self_binding_not_allowed"
    if power_switch and power_switch == control:
        errors[CONF_BINDING_POWER_SWITCH] = "self_binding_not_allowed"
    elif power_switch and control.startswith("switch."):
        errors[CONF_BINDING_POWER_SWITCH] = "power_switch_on_switch_control"

    errors.update(
        _validate_device_binding_aux_uniqueness(
            hass,
            entry,
            control=control,
            mode_select=mode_select,
            power_switch=power_switch,
            exclude_subentry_id=exclude_subentry_id,
            existing_errors=errors,
        )
    )
    return errors


def _subentry_unique_id(subentry_type: str, name: str) -> str:
    """Return a type-scoped unique_id preventing collisions across different subentry types."""
    return f"{subentry_type}:{config_entry_unique_id(name)}"


def _has_duplicate_subentry_name(
    entry: ConfigEntry[Any],
    subentry_type: str,
    name: str,
    *,
    exclude_subentry_id: str | None = None,
) -> bool:
    """Return True if another subentry on ``entry`` already claims the same unique_id."""
    typed_uid = _subentry_unique_id(subentry_type, name)
    for sub in entry.subentries.values():
        if exclude_subentry_id is not None and sub.subentry_id == exclude_subentry_id:
            continue
        if sub.unique_id == typed_uid:
            return True
    return False


def _next_default_subentry_name(
    entry: ConfigEntry[Any],
    subentry_type: str,
    prefix: str,
) -> str:
    """Suggest the first unused numbered name such as ``Zone 1``, ``Zone 2``, ..."""
    idx = 1
    while _has_duplicate_subentry_name(entry, subentry_type, f"{prefix} {idx}"):
        idx += 1
    return f"{prefix} {idx}"


def _sync_shared_lung_room_siblings(
    hass: HomeAssistant,
    *,
    source_entry_id: str,
    old_room_key: str,
    room_name: str,
    data: Mapping[str, Any],
) -> None:
    """Propagate Lung Room reconfigure changes to sibling growboxes sharing the same room."""
    new_uid = _subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name)
    for other_entry, other_sub in iter_lung_room_siblings(
        hass, exclude_entry_id=source_entry_id, room_keys={old_room_key}
    ):
        hass.config_entries.async_update_subentry(
            other_entry,
            other_sub,
            title=room_name,
            data=dict(data),
            unique_id=new_uid,
        )


def _finish_subentry_reconfigure(
    flow: ConfigSubentryFlow,
    entry: ConfigEntry[Any],
    subentry: ConfigSubentry,
    *,
    title: str,
    data: Mapping[str, Any],
    unique_id: str | None = None,
) -> SubentryFlowResult:
    """Update a subentry safely whether its parent entry is loaded or unloaded."""
    kwargs: dict[str, Any] = {"title": title, "data": data}
    if unique_id is not None:
        kwargs["unique_id"] = unique_id
    # Loaded entries already reload via _async_reload_entry; avoid double reload.
    if entry.update_listeners:
        return flow.async_update_and_abort(entry, subentry, **kwargs)
    return flow.async_update_reload_and_abort(
        entry,
        subentry,
        **kwargs,
        reload_even_if_entry_is_unchanged=False,
    )


def _has_conflicting_lung_room_name(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str,
    room_name: str,
    ignore_room_key: str | None = None,
) -> bool:
    """Return True if another growbox owns a distinct Lung Room with the same normalized key."""
    new_key = config_entry_unique_id(room_name)
    for other_entry in hass.config_entries.async_entries(DOMAIN):
        if other_entry.entry_id == exclude_entry_id:
            continue
        for other_sub in other_entry.subentries.values():
            if other_sub.subentry_type != SUBENTRY_TYPE_LUNG_ROOM:
                continue
            other_key = config_entry_unique_id(
                str(other_sub.data.get(CONF_ROOM_NAME, other_sub.title))
            )
            # Ignore sibling tents that already share the Lung Room being reconfigured.
            if ignore_room_key is not None and other_key == ignore_room_key:
                continue
            if other_key == new_key:
                return True
    return False


def _validate_lung_room_input(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    flat_input: Mapping[str, Any],
    *,
    exclude_entry_id: str,
    ignore_room_key: str | None = None,
) -> tuple[str, dict[str, str]]:
    """Validate flattened Lung Room inputs and return ``(trimmed_name, errors)``."""
    errors: dict[str, str] = {}
    room_name = str(flat_input.get(CONF_ROOM_NAME, "")).strip()
    if not room_name:
        errors[CONF_ROOM_NAME] = "invalid_name"
    elif _has_conflicting_lung_room_name(
        hass,
        exclude_entry_id=exclude_entry_id,
        room_name=room_name,
        ignore_room_key=ignore_room_key,
    ):
        errors[CONF_ROOM_NAME] = "name_already_exists"

    if not flat_input.get(CONF_ROOM_TEMP_SENSORS):
        errors[CONF_ROOM_TEMP_SENSORS] = "sensors_required"
    if not flat_input.get(CONF_ROOM_HUMIDITY_SENSORS):
        errors[CONF_ROOM_HUMIDITY_SENSORS] = "sensors_required"

    min_temp = _safe_float(flat_input.get(CONF_MIN_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MIN_TEMP_C)
    max_temp = _safe_float(flat_input.get(CONF_MAX_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MAX_TEMP_C)
    min_vent = _safe_float(
        flat_input.get(CONF_MIN_ROOM_VENTILATION_PCT), DEFAULT_MIN_ROOM_VENTILATION_PCT
    )
    max_vent = _safe_float(
        flat_input.get(CONF_MAX_ROOM_VENTILATION_PCT), DEFAULT_MAX_ROOM_VENTILATION_PCT
    )
    if min_temp >= max_temp:
        errors["base"] = "invalid_range"
    elif min_vent > max_vent:
        errors["base"] = "invalid_ventilation_range"

    # Negative pressure requires a dedicated extract fan distinct from the main ventilation.
    if flat_input.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED):
        vent_id = str(flat_input.get(CONF_ROOM_VENTILATION_ENTITY) or "").strip()
        extract_id = str(flat_input.get(CONF_ROOM_EXTRACT_FAN) or "").strip()
        if not vent_id or not extract_id or vent_id == extract_id:
            errors.setdefault("base", "extract_fan_required")

    room_candidates = lung_room_actuator_slots(flat_input)
    existing_slots = collect_entry_actuator_slots(entry, include_lung_room=False)
    if validate_actuator_uniqueness(room_candidates, existing_slots):
        errors.setdefault("base", "actuator_already_assigned")

    return room_name, errors


def _merge_irrigation_zone_input(
    existing: Mapping[str, Any],
    user_input: Mapping[str, Any],
) -> dict[str, Any]:
    """Flatten irrigation zone sections while preserving schedule defaults when omitted."""
    flat = flatten_sections(user_input, _IRRIGATION_ZONE_SECTIONS)
    # HA omits untouched collapsed sections; seed from existing values before applying flat.
    merged: dict[str, Any] = {
        key: _safe_int(existing.get(key), default)
        for key, default in _IRRIGATION_SCHEDULE_DEFAULTS.items()
    }
    merged.update(flat)
    return merged


def _merge_phase_recipe_input(
    existing: Mapping[str, Any],
    user_input: Mapping[str, Any],
) -> dict[str, Any]:
    """Flatten phase recipe sections while preserving target defaults when omitted."""
    flat = flatten_sections(user_input, _PHASE_RECIPE_SECTIONS)
    # HA omits untouched collapsed sections; seed from existing values before applying flat.
    merged: dict[str, Any] = {
        key: _safe_float(existing.get(key), default)
        for key, default in _PHASE_RECIPE_NUMERIC_DEFAULTS.items()
    }
    merged.update(flat)
    return merged


def _has_duplicate_irrigation_actuator(
    hass: HomeAssistant,
    actuator_id: str,
    *,
    exclude_entry_id: str,
    exclude_subentry_id: str | None = None,
) -> bool:
    """Return True if ``actuator_id`` is already claimed by any actuator slot on any growbox."""
    normalized = actuator_id.strip().lower()
    if not normalized:
        return False
    existing: list[ActuatorSlot] = []
    for cfg_entry in hass.config_entries.async_entries(DOMAIN):
        excl_sub = exclude_subentry_id if cfg_entry.entry_id == exclude_entry_id else None
        existing.extend(collect_entry_actuator_slots(cfg_entry, exclude_subentry_id=excl_sub))
    candidate = [ActuatorSlot(field_key=CONF_IRRIGATION_ACTUATOR, entity_id=normalized)]
    return bool(validate_actuator_uniqueness(candidate, existing))


def _validate_irrigation_zone(user_input: Mapping[str, Any]) -> dict[str, str]:
    errors: dict[str, str] = {}
    if not str(user_input.get(CONF_ZONE_NAME, "")).strip():
        errors[CONF_ZONE_NAME] = "invalid_name"
    if not str(user_input.get(CONF_IRRIGATION_ACTUATOR, "")).strip():
        errors[CONF_IRRIGATION_ACTUATOR] = "actuator_required"

    if user_input.get(
        CONF_IRRIGATION_MODE
    ) == IRRIGATION_MODE_MOISTURE_AUTOPILOT and not user_input.get(CONF_SOIL_MOISTURE_SENSOR):
        errors[CONF_SOIL_MOISTURE_SENSOR] = "moisture_sensor_required"

    pulse = _safe_int(user_input.get(CONF_PULSE_SECONDS), 1)
    watchdog = _safe_int(user_input.get(CONF_MAX_PULSE_WATCHDOG_SECONDS), 1)
    daily_cap = _safe_int(user_input.get(CONF_DAILY_MAX_SECONDS), 1)
    # Safety invariants: a normal pulse must fit inside both the watchdog and daily cap.
    if watchdog < pulse:
        errors["base"] = "watchdog_below_pulse"
    elif daily_cap < pulse:
        errors["base"] = "daily_cap_below_pulse"

    raw_low = user_input.get(CONF_CUSTOM_VWC_LOW_PCT)
    raw_high = user_input.get(CONF_CUSTOM_VWC_HIGH_PCT)
    low_present = raw_low not in ("", None)
    high_present = raw_high not in ("", None)
    if low_present != high_present:
        errors.setdefault("base", "custom_vwc_pair_required")
    elif low_present and high_present:
        vwc_low = _opt_float(raw_low)
        vwc_high = _opt_float(raw_high)
        if (
            vwc_low is None
            or vwc_high is None
            or not (MIN_CUSTOM_VWC_PCT <= vwc_low <= MAX_CUSTOM_VWC_PCT)
            or not (MIN_CUSTOM_VWC_PCT <= vwc_high <= MAX_CUSTOM_VWC_PCT)
            or (vwc_high - vwc_low) < MIN_CUSTOM_VWC_SPAN_PCT
        ):
            errors.setdefault("base", "invalid_custom_vwc_range")
    return errors


def _validate_phase_recipe(user_input: Mapping[str, Any]) -> dict[str, str]:
    errors: dict[str, str] = {}
    if not str(user_input.get(CONF_RECIPE_NAME, "")).strip():
        errors[CONF_RECIPE_NAME] = "invalid_name"
    if (
        _safe_float(user_input.get(CONF_DAY_TEMP_LOW_C), 23.0)
        > _safe_float(user_input.get(CONF_DAY_TEMP_HIGH_C), 25.0)
        or _safe_float(user_input.get(CONF_NIGHT_TEMP_LOW_C), 19.0)
        > _safe_float(user_input.get(CONF_NIGHT_TEMP_HIGH_C), 21.0)
        or _safe_float(user_input.get(CONF_TARGET_RH_LOW_PCT), 48.0)
        > _safe_float(user_input.get(CONF_TARGET_RH_HIGH_PCT), 54.0)
        or _safe_float(user_input.get(CONF_TARGET_VPD_LOW_KPA), 1.1)
        > _safe_float(user_input.get(CONF_TARGET_VPD_HIGH_KPA), 1.4)
    ):
        errors["base"] = "min_above_max"
    return errors
