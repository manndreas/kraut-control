"""Concise 3-step multi-tent ConfigFlow for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, Final

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigEntryState,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentryFlow,
)
from homeassistant.const import CONF_NAME
from homeassistant.core import callback
from homeassistant.util import dt as dt_util

from .binding_uniqueness import (
    ActuatorSlot,
    collect_entry_actuator_slots,
    tent_form_actuator_slots,
    validate_actuator_uniqueness,
)
from .bindings import (
    TENT_FORM_ACTUATOR_KEYS,
    form_draft_to_stored_bindings,
    iter_stored_device_bindings,
    stored_bindings_to_form_defaults,
)
from .calibration import collect_calibratable_sensor_ids, prune_sensor_calibrations
from .coercion import days_since
from .coercion import opt_str as _opt_str
from .coercion import safe_enum as _safe_enum
from .coercion import safe_int as _safe_int
from .const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_PHASE_DAY,
    DOMAIN,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from .engine.models import ActuatorRole, GeneticsType, GrowthPhase, OperatingMode
from .flows import (
    CuringContainerSubentryFlow,
    DeviceBindingSubentryFlow,
    IrrigationZoneSubentryFlow,
    KrautControlOptionsFlow,
    LungRoomSubentryFlow,
    PhaseRecipeSubentryFlow,
    build_step_actuators_schema,
    build_step_climate_schema,
    build_step_user_schema,
)
from .flows.selectors import finish_reconfigure, flatten_sections
from .identifiers import config_entry_unique_id
from .models import KrautControlRuntimeData
from .persistence import StoredGrowboxState
from .runs.entry_runs import async_load_live_entry_state, async_sync_reconfigured_state_for_entry
from .settings_catalog import SettingValidationError, normalize_time_str

__all__ = ["KrautControlConfigFlow"]

_MIN_PHASE_DAY: Final = 1
_MAX_PHASE_DAY: Final = 365

_STEP_ACTUATOR_SINGLE_OPT_KEYS: Final[tuple[str, ...]] = (
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_EXHAUST_POWER_SENSOR,
)
_STEP_ACTUATOR_OPT_KEYS: Final[tuple[str, ...]] = (
    *_STEP_ACTUATOR_SINGLE_OPT_KEYS,
    CONF_CIRCULATION_FANS,
)
_STEP_ACTUATOR_SECTION_FIELDS: Final[frozenset[str]] = frozenset(
    {
        CONF_GROW_LIGHT_MODE_SELECT,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_EXHAUST_MODE_SELECT,
        CONF_EXHAUST_POWER_SWITCH,
    }
)
_STEP_CLIMATE_OPT_KEYS: Final[tuple[str, ...]] = (
    CONF_HUMIDIFIER,
    CONF_DEHUMIDIFIER,
    CONF_HEATER,
    CONF_COOLER,
)
_PRESERVED_AUX_ROLE_FIELDS: Final[Mapping[ActuatorRole, str]] = MappingProxyType(
    {
        ActuatorRole.CIRCULATION_FAN: CONF_CIRCULATION_FANS,
        ActuatorRole.HUMIDIFIER: CONF_HUMIDIFIER,
        ActuatorRole.DEHUMIDIFIER: CONF_DEHUMIDIFIER,
        ActuatorRole.HEATER: CONF_HEATER,
        ActuatorRole.COOLER: CONF_COOLER,
    }
)
_STEP_ACTUATOR_PRESERVED_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.CIRCULATION_FAN}
)
_STEP_CLIMATE_PRESERVED_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {
        ActuatorRole.HUMIDIFIER,
        ActuatorRole.DEHUMIDIFIER,
        ActuatorRole.HEATER,
        ActuatorRole.COOLER,
    }
)


def _clamp_phase_day(raw: object) -> int:
    """Coerce and clamp ``phase_day`` into ``1..365`` as a strict ``int``."""
    return max(_MIN_PHASE_DAY, min(_MAX_PHASE_DAY, _safe_int(raw, DEFAULT_PHASE_DAY)))


def _safe_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` only when it is strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _normalize_lights_on_time(raw: object) -> str:
    """Normalize ``lights_on_time`` to ``HH:MM:SS``, falling back to the default."""
    try:
        return normalize_time_str(raw)
    except SettingValidationError:
        return DEFAULT_LIGHTS_ON_TIME


def _clean_entity_list(raw: object) -> list[str]:
    """Return trimmed, order-preserving, case-insensitively deduplicated entity IDs."""
    if not isinstance(raw, (list, tuple)):
        return []
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if (eid := _opt_str(item)) is None:
            continue
        key = eid.lower()
        if key not in seen:
            seen.add(key)
            cleaned.append(eid)
    return cleaned


def _pick_field(
    user_input: Mapping[str, object],
    draft: Mapping[str, object],
    key: str,
) -> object:
    """Return the submitted value when ``key`` is present, else fall back to ``draft``."""
    return user_input[key] if key in user_input else draft.get(key)


def _loaded_runtime(entry: ConfigEntry[Any]) -> KrautControlRuntimeData | None:
    """Return ``entry.runtime_data`` only while ``entry`` is loaded and not unloading."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
        return None
    return runtime


def _active_controls_for_role(draft: Mapping[str, object], role: ActuatorRole) -> set[str]:
    """Return lowercased active control entity IDs in ``draft`` for a non-form-aux role."""
    field_key = _PRESERVED_AUX_ROLE_FIELDS[role]
    raw = draft.get(field_key)
    if role is ActuatorRole.CIRCULATION_FAN:
        return {eid.lower() for eid in _clean_entity_list(raw)}
    return {eid.lower()} if (eid := _opt_str(raw)) is not None else set()


def _preserved_aux_slots(
    draft: Mapping[str, object],
    existing_bindings: object,
    roles: frozenset[ActuatorRole],
) -> list[ActuatorSlot]:
    """Collect stored non-form auxiliary slots that survive reconfiguration in ``roles``."""
    if existing_bindings is None:
        return []
    slots: list[ActuatorSlot] = []
    for binding in iter_stored_device_bindings({CONF_DEVICE_BINDINGS: existing_bindings}):
        if binding.role not in roles:
            continue
        ctrl_norm = binding.control.lower()
        if ctrl_norm not in _active_controls_for_role(draft, binding.role):
            continue
        field_key = _PRESERVED_AUX_ROLE_FIELDS[binding.role]
        if binding.mode_select is not None:
            slots.append(
                ActuatorSlot(
                    field_key=field_key,
                    entity_id=binding.mode_select,
                    owner_control=ctrl_norm,
                    slot_kind="mode_select",
                )
            )
        if binding.power_switch is not None:
            slots.append(
                ActuatorSlot(
                    field_key=field_key,
                    entity_id=binding.power_switch,
                    owner_control=ctrl_norm,
                    slot_kind="power_switch",
                )
            )
    return slots


class KrautControlConfigFlow(ConfigFlow, domain=DOMAIN):
    """Handle the 60-second 3-step setup and reconfiguration for a growbox."""

    VERSION = CONFIG_ENTRY_VERSION
    MINOR_VERSION = CONFIG_ENTRY_MINOR_VERSION

    def __init__(self) -> None:
        self._draft: dict[str, object] = {}
        self._is_reconfigure = False
        self._reconfigure_baseline: tuple[str, str, int] | None = None
        self._existing_bindings: object = None

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry[Any]) -> KrautControlOptionsFlow:
        """Return the OptionsFlow handler."""
        del config_entry
        return KrautControlOptionsFlow()

    @classmethod
    @callback
    def async_get_supported_subentry_types(
        cls,
        config_entry: ConfigEntry[Any],
    ) -> dict[str, type[ConfigSubentryFlow]]:
        """Return all modular ConfigSubentryFlow handlers."""
        del config_entry
        return {
            SUBENTRY_TYPE_LUNG_ROOM: LungRoomSubentryFlow,
            SUBENTRY_TYPE_IRRIGATION_ZONE: IrrigationZoneSubentryFlow,
            SUBENTRY_TYPE_PHASE_RECIPE: PhaseRecipeSubentryFlow,
            SUBENTRY_TYPE_CURING_CONTAINER: CuringContainerSubentryFlow,
            SUBENTRY_TYPE_DEVICE_BINDING: DeviceBindingSubentryFlow,
        }

    def _validate_step_one(
        self,
        user_input: Mapping[str, object],
    ) -> tuple[dict[str, object], dict[str, str]]:
        """Validate and normalize Step 1 basics; return ``(cleaned_fields, errors)``."""
        errors: dict[str, str] = {}
        name = _opt_str(user_input.get(CONF_NAME))
        if name is None:
            errors[CONF_NAME] = "invalid_name"
        temp_sensors = _clean_entity_list(user_input.get(CONF_TEMP_SENSORS))
        if not temp_sensors:
            errors[CONF_TEMP_SENSORS] = "sensors_required"
        humidity_sensors = _clean_entity_list(user_input.get(CONF_HUMIDITY_SENSORS))
        if not humidity_sensors:
            errors[CONF_HUMIDITY_SENSORS] = "sensors_required"
        if name is None or errors:
            return {}, errors

        genetics = _safe_enum(
            GeneticsType,
            _pick_field(user_input, self._draft, CONF_GENETICS_TYPE),
            GeneticsType.PHOTOPERIOD,
        )
        phase = _safe_enum(
            GrowthPhase,
            _pick_field(user_input, self._draft, CONF_INITIAL_PHASE),
            GrowthPhase.EARLY_VEG,
        )
        cleaned: dict[str, object] = {
            CONF_NAME: name,
            CONF_TEMP_SENSORS: temp_sensors,
            CONF_HUMIDITY_SENSORS: humidity_sensors,
            CONF_GENETICS_TYPE: genetics.value,
            CONF_INITIAL_PHASE: phase.value,
            CONF_PHASE_DAY: _clamp_phase_day(_pick_field(user_input, self._draft, CONF_PHASE_DAY)),
        }
        return cleaned, errors

    async def _async_init_reconfigure_draft(self, entry: ConfigEntry[Any]) -> None:
        """Seed reconfigure draft and baseline snapshot from live runtime state once."""
        live_state = await self._async_load_live_state(entry)
        live_day = (
            _clamp_phase_day(days_since(live_state.counters.phase_started_at, dt_util.utcnow()))
            if live_state.counters.phase_started_at is not None
            else _clamp_phase_day(entry.data.get(CONF_PHASE_DAY))
        )
        # Snapshot live state (which diverges from entry.data mid-run) so step 3
        # only mutates persisted runtime state when the user changes these fields.
        self._reconfigure_baseline = (
            live_state.operating_mode.value,
            live_state.active_phase.value,
            live_day,
        )
        self._existing_bindings = entry.data.get(CONF_DEVICE_BINDINGS)
        # Strip any legacy flat actuator keys so canonical device_bindings stay authoritative.
        base_data = {k: v for k, v in entry.data.items() if k not in TENT_FORM_ACTUATOR_KEYS}
        self._draft = {
            **base_data,
            **stored_bindings_to_form_defaults(entry.data),
            CONF_OPERATING_MODE: live_state.operating_mode.value,
            CONF_INITIAL_PHASE: live_state.active_phase.value,
            CONF_PHASE_DAY: live_day,
        }

    def _apply_step_actuators_input(self, user_input: Mapping[str, object]) -> None:
        """Merge and normalize Step 2 actuator selectors and schedule fields into ``_draft``."""
        flat_input = flatten_sections(
            user_input,
            (SECTION_ADVANCED_LIGHT, SECTION_ADVANCED_EXHAUST),
        )
        # Cleared optional selectors are omitted by HA; replace or drop every optional key.
        for key in _STEP_ACTUATOR_SINGLE_OPT_KEYS:
            if (cleaned := _opt_str(flat_input.get(key))) is not None:
                self._draft[key] = cleaned
            else:
                self._draft.pop(key, None)
        if circ_fans := _clean_entity_list(flat_input.get(CONF_CIRCULATION_FANS)):
            self._draft[CONF_CIRCULATION_FANS] = circ_fans
        else:
            self._draft.pop(CONF_CIRCULATION_FANS, None)
        self._draft[CONF_LIGHTS_ON_TIME] = _normalize_lights_on_time(
            _pick_field(flat_input, self._draft, CONF_LIGHTS_ON_TIME)
        )
        self._draft[CONF_CARBON_FILTER_INSTALLED] = _safe_bool(
            _pick_field(flat_input, self._draft, CONF_CARBON_FILTER_INSTALLED),
            DEFAULT_CARBON_FILTER_INSTALLED,
        )

    def _apply_step_climate_input(self, user_input: Mapping[str, object]) -> None:
        """Merge and normalize Step 3 climate appliances and operating mode into ``_draft``."""
        # Cleared optional selectors are omitted by HA; replace or drop every optional key.
        for key in _STEP_CLIMATE_OPT_KEYS:
            if (cleaned := _opt_str(user_input.get(key))) is not None:
                self._draft[key] = cleaned
            else:
                self._draft.pop(key, None)
        mode = _safe_enum(
            OperatingMode,
            _pick_field(user_input, self._draft, CONF_OPERATING_MODE),
            OperatingMode.AUTOPILOT,
        )
        self._draft[CONF_OPERATING_MODE] = mode.value

    def _collect_existing_actuator_slots(self) -> list[ActuatorSlot]:
        """Collect non-tent slots on the reconfigured entry plus sibling irrigation pumps."""
        existing: list[ActuatorSlot] = []
        exclude_entry_id: str | None = None
        if self._is_reconfigure:
            entry = self._get_reconfigure_entry()
            exclude_entry_id = entry.entry_id
            existing.extend(collect_entry_actuator_slots(entry, include_tent=False))
        # P0 flood safety: irrigation pumps/valves are globally exclusive across all growboxes.
        for other_entry in self.hass.config_entries.async_entries(DOMAIN):
            if other_entry.entry_id == exclude_entry_id:
                continue
            existing.extend(
                collect_entry_actuator_slots(
                    other_entry,
                    include_tent=False,
                    include_lung_room=False,
                    include_device_bindings=False,
                )
            )
        return existing

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Step 1 of 3: Tent name, primary environmental sensors, genetics, and phase."""
        errors: dict[str, str] = {}
        if user_input is not None:
            cleaned, errors = self._validate_step_one(user_input)
            if not errors:
                name = str(cleaned[CONF_NAME])
                await self.async_set_unique_id(config_entry_unique_id(name))
                self._abort_if_unique_id_configured()
                self._draft = cleaned
                self._is_reconfigure = False
                return await self.async_step_actuators()

        return self.async_show_form(
            step_id="user",
            data_schema=build_step_user_schema(user_input or self._draft),
            errors=errors,
            last_step=False,
        )

    async def async_step_reconfigure(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Step 1 of 3 when reconfiguring an existing growbox ConfigEntry."""
        entry = self._get_reconfigure_entry()
        if not self._draft:
            await self._async_init_reconfigure_draft(entry)
        self._is_reconfigure = True

        errors: dict[str, str] = {}
        if user_input is not None:
            cleaned, errors = self._validate_step_one(user_input)
            if not errors:
                name = str(cleaned[CONF_NAME])
                new_uid = config_entry_unique_id(name)
                if new_uid != entry.unique_id:
                    await self.async_set_unique_id(new_uid)
                    self._abort_if_unique_id_configured()
                self._draft = {**self._draft, **cleaned}
                return await self.async_step_actuators()

        return self.async_show_form(
            step_id="reconfigure",
            data_schema=build_step_user_schema(user_input or self._draft),
            errors=errors,
            last_step=False,
        )

    async def async_step_actuators(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Step 2 of 3: Core tent actuators and mid-run photoperiod anchor."""
        errors: dict[str, str] = {}
        if user_input is not None:
            self._apply_step_actuators_input(user_input)
            candidates = [
                *_preserved_aux_slots(
                    self._draft,
                    self._existing_bindings,
                    _STEP_ACTUATOR_PRESERVED_ROLES,
                ),
                *tent_form_actuator_slots(self._draft, keys=_STEP_ACTUATOR_OPT_KEYS),
            ]
            errors = validate_actuator_uniqueness(
                candidates,
                self._collect_existing_actuator_slots(),
                section_fields=_STEP_ACTUATOR_SECTION_FIELDS,
            )
            if not errors:
                return await self.async_step_climate()

        return self.async_show_form(
            step_id="actuators",
            data_schema=build_step_actuators_schema(self._draft),
            errors=errors,
            last_step=False,
        )

    async def _async_finish_reconfigure(
        self,
        name: str,
        new_data: dict[str, object],
    ) -> ConfigFlowResult:
        """Sync persisted runtime state and commit a reconfigured ConfigEntry."""
        entry = self._get_reconfigure_entry()
        new_uid = config_entry_unique_id(name)
        existing = self.hass.config_entries.async_entry_for_domain_unique_id(DOMAIN, new_uid)
        # Recheck unique_id before mutating runtime state in case a sibling entry claimed it.
        if existing is not None and existing.entry_id != entry.entry_id:
            return self.async_abort(reason="already_configured")

        store_changed = await self._async_sync_reconfigured_store(entry)
        active_sensor_ids = collect_calibratable_sensor_ids(
            new_data,
            entry.options,
            ((sub.subentry_type, sub.data) for sub in entry.subentries.values()),
        )
        pruned_options = prune_sensor_calibrations(entry.options, active_sensor_ids)
        entry_unchanged = (
            dict(entry.data) == new_data
            and entry.title == name
            and entry.unique_id == new_uid
            and pruned_options is None
        )
        # HA skips reload when entry fields are unchanged; push store edits live.
        if store_changed and entry_unchanged:
            runtime = _loaded_runtime(entry)
            if runtime is not None:
                await runtime.coordinator.async_refresh()
        return finish_reconfigure(
            self,
            entry,
            unique_id=new_uid,
            title=name,
            data=new_data,
            options=pruned_options,
        )

    async def async_step_climate(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Step 3 of 3: Optional climate appliances and initial operating mode."""
        errors: dict[str, str] = {}
        if user_input is not None:
            self._apply_step_climate_input(user_input)
            candidates = [
                *_preserved_aux_slots(
                    self._draft,
                    self._existing_bindings,
                    _STEP_CLIMATE_PRESERVED_ROLES,
                ),
                *tent_form_actuator_slots(self._draft, keys=_STEP_CLIMATE_OPT_KEYS),
            ]
            existing = [
                *tent_form_actuator_slots(self._draft, keys=_STEP_ACTUATOR_OPT_KEYS),
                *_preserved_aux_slots(
                    self._draft,
                    self._existing_bindings,
                    _STEP_ACTUATOR_PRESERVED_ROLES,
                ),
                *self._collect_existing_actuator_slots(),
            ]
            errors = validate_actuator_uniqueness(candidates, existing)
            if not errors:
                name = str(self._draft[CONF_NAME])
                new_data = self._build_entry_data()
                if self._is_reconfigure:
                    return await self._async_finish_reconfigure(name, new_data)
                self._abort_if_unique_id_configured()
                return self.async_create_entry(title=name, data=new_data)

        return self.async_show_form(
            step_id="climate",
            data_schema=build_step_climate_schema(self._draft),
            errors=errors,
            last_step=True,
        )

    def _build_entry_data(self) -> dict[str, object]:
        """Materialize canonical ``device_bindings`` in ConfigEntry data from the 3-step draft."""
        stored_bindings = form_draft_to_stored_bindings(
            self._draft,
            existing_bindings=self._existing_bindings,
        )
        entry_data = {k: v for k, v in self._draft.items() if k not in TENT_FORM_ACTUATOR_KEYS}
        entry_data[CONF_DEVICE_BINDINGS] = stored_bindings
        return entry_data

    async def _async_load_live_state(self, entry: ConfigEntry[Any]) -> StoredGrowboxState:
        """Return in-memory or disk-persisted runtime state for ``entry``."""
        return await async_load_live_entry_state(self.hass, entry)

    async def _async_sync_reconfigured_store(self, entry: ConfigEntry[Any]) -> bool:
        """Apply reconfigured mode, phase, or phase_day edits to persisted runtime state."""
        new_mode = _safe_enum(
            OperatingMode,
            self._draft.get(CONF_OPERATING_MODE),
            OperatingMode.AUTOPILOT,
        )
        new_phase = _safe_enum(
            GrowthPhase,
            self._draft.get(CONF_INITIAL_PHASE),
            GrowthPhase.EARLY_VEG,
        )
        phase_day = _clamp_phase_day(self._draft.get(CONF_PHASE_DAY))
        lights_on_changed = _normalize_lights_on_time(
            self._draft.get(CONF_LIGHTS_ON_TIME)
        ) != _normalize_lights_on_time(entry.data.get(CONF_LIGHTS_ON_TIME))

        return await async_sync_reconfigured_state_for_entry(
            self.hass,
            entry,
            new_mode=new_mode,
            new_phase=new_phase,
            phase_day=phase_day,
            baseline=self._reconfigure_baseline,
            cancel_lights_on_shift=lights_on_changed,
        )
