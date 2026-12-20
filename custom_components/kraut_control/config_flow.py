"""Concise 3-step multi-tent ConfigFlow for KrautControl."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentryFlow,
)
from homeassistant.const import CONF_NAME
from homeassistant.core import callback
from homeassistant.util import dt as dt_util

from .coercion import safe_int as _safe_int
from .const import (
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DEFAULT_PHASE_DAY,
    DOMAIN,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from .engine.models import GrowthPhase, OperatingMode
from .flows import (
    CuringContainerSubentryFlow,
    IrrigationZoneSubentryFlow,
    KrautControlOptionsFlow,
    LungRoomSubentryFlow,
    PhaseRecipeSubentryFlow,
    build_step_actuators_schema,
    build_step_climate_schema,
    build_step_user_schema,
)
from .identifiers import config_entry_unique_id
from .run_lifecycle import apply_reconfigured_state
from .store import KrautControlStore, StoredGrowboxState
from .telemetry import safe_enum as _safe_enum


class KrautControlConfigFlow(ConfigFlow, domain=DOMAIN):
    """Handle the 60-second 3-step setup and reconfiguration for a growbox."""

    VERSION = CONFIG_ENTRY_VERSION
    MINOR_VERSION = CONFIG_ENTRY_MINOR_VERSION

    def __init__(self) -> None:
        self._draft: dict[str, Any] = {}
        self._is_reconfigure = False
        self._reconfigure_baseline: tuple[str, str, int] | None = None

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
        }

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Step 1 of 3: Tent name, primary environmental sensors, genetics, and phase."""
        errors: dict[str, str] = {}
        if user_input is not None:
            name = str(user_input.get(CONF_NAME, "")).strip()
            if not name:
                errors[CONF_NAME] = "invalid_name"
            if not user_input.get(CONF_TEMP_SENSORS):
                errors[CONF_TEMP_SENSORS] = "sensors_required"
            if not user_input.get(CONF_HUMIDITY_SENSORS):
                errors[CONF_HUMIDITY_SENSORS] = "sensors_required"

            if not errors:
                await self.async_set_unique_id(config_entry_unique_id(name))
                self._abort_if_unique_id_configured()
                self._draft = {**user_input, CONF_NAME: name}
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
            live_state = await self._async_load_live_state(entry)
            now = dt_util.utcnow()
            live_day = (
                max(
                    1,
                    min(
                        365,
                        int((now - live_state.counters.phase_started_at).total_seconds() // 86400)
                        + 1,
                    ),
                )
                if live_state.counters.phase_started_at is not None
                else max(
                    1,
                    min(365, _safe_int(entry.data.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY)),
                )
            )
            # Snapshot live state (which diverges from entry.data mid-run) so step 3
            # only mutates persisted runtime state when the user changes these fields.
            self._reconfigure_baseline = (
                live_state.operating_mode.value,
                live_state.active_phase.value,
                live_day,
            )
            self._draft = {
                **entry.data,
                CONF_OPERATING_MODE: live_state.operating_mode.value,
                CONF_INITIAL_PHASE: live_state.active_phase.value,
                CONF_PHASE_DAY: live_day,
            }
        self._is_reconfigure = True

        errors: dict[str, str] = {}
        if user_input is not None:
            name = str(user_input.get(CONF_NAME, "")).strip()
            if not name:
                errors[CONF_NAME] = "invalid_name"
            if not user_input.get(CONF_TEMP_SENSORS):
                errors[CONF_TEMP_SENSORS] = "sensors_required"
            if not user_input.get(CONF_HUMIDITY_SENSORS):
                errors[CONF_HUMIDITY_SENSORS] = "sensors_required"

            if not errors:
                new_uid = config_entry_unique_id(name)
                if new_uid != entry.unique_id:
                    await self.async_set_unique_id(new_uid)
                    self._abort_if_unique_id_configured()
                self._draft = {**self._draft, **user_input, CONF_NAME: name}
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
        if user_input is not None:
            # Cleared optional selectors are omitted by HA; drop old values first.
            for opt_key in (
                "grow_light",
                "grow_light_power_switch",
                "exhaust_fan",
                "circulation_fans",
                "exhaust_mode_select",
                "exhaust_power_sensor",
            ):
                self._draft.pop(opt_key, None)
            flat_input = {
                k: v
                for k, v in user_input.items()
                if k not in (SECTION_ADVANCED_EXHAUST, SECTION_ADVANCED_LIGHT)
            }
            for sec_key in (SECTION_ADVANCED_LIGHT, SECTION_ADVANCED_EXHAUST):
                raw_sec = user_input.get(sec_key)
                if isinstance(raw_sec, dict):
                    flat_input.update(raw_sec)
            self._draft.update({k: v for k, v in flat_input.items() if v not in ("", None)})
            return await self.async_step_climate()

        return self.async_show_form(
            step_id="actuators",
            data_schema=build_step_actuators_schema(self._draft),
            last_step=False,
        )

    async def async_step_climate(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Step 3 of 3: Optional climate appliances and initial operating mode."""
        if user_input is not None:
            # Cleared optional selectors are omitted by HA; drop old values first.
            for opt_key in ("humidifier", "dehumidifier", "heater", "cooler"):
                self._draft.pop(opt_key, None)
            self._draft.update({k: v for k, v in user_input.items() if v not in ("", None)})
            name = str(self._draft[CONF_NAME])

            if self._is_reconfigure:
                entry = self._get_reconfigure_entry()
                store_changed = await self._async_sync_reconfigured_store(entry)
                new_uid = config_entry_unique_id(name)
                new_data = dict(self._draft)
                entry_unchanged = (
                    dict(entry.data) == new_data
                    and entry.title == name
                    and entry.unique_id == new_uid
                )
                # HA skips reload when entry fields are unchanged; push store edits live.
                if store_changed and entry_unchanged:
                    runtime = getattr(entry, "runtime_data", None)
                    if runtime is not None:
                        await runtime.coordinator.async_refresh()
                # Loaded entries already reload via _async_reload_entry; avoid double reload.
                if entry.update_listeners:
                    return self.async_update_and_abort(
                        entry,
                        unique_id=new_uid,
                        title=name,
                        data=new_data,
                    )
                return self.async_update_reload_and_abort(
                    entry,
                    unique_id=new_uid,
                    title=name,
                    data=new_data,
                    reload_even_if_entry_is_unchanged=False,
                )

            return self.async_create_entry(title=name, data=dict(self._draft))

        return self.async_show_form(
            step_id="climate",
            data_schema=build_step_climate_schema(self._draft),
            last_step=True,
        )

    async def _async_load_live_state(self, entry: ConfigEntry[Any]) -> StoredGrowboxState:
        """Return in-memory or disk-persisted runtime state for ``entry``."""
        runtime = getattr(entry, "runtime_data", None)
        if runtime is not None:
            return runtime.state  # type: ignore[no-any-return]
        fallback_phase = _safe_enum(
            GrowthPhase,
            entry.data.get(CONF_INITIAL_PHASE),
            GrowthPhase.EARLY_VEG,
        )
        fallback_mode = _safe_enum(
            OperatingMode,
            entry.data.get(CONF_OPERATING_MODE),
            OperatingMode.AUTOPILOT,
        )
        return await KrautControlStore(self.hass, entry.entry_id).async_load(
            default_phase=fallback_phase,
            default_mode=fallback_mode,
        )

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
        phase_day = max(1, min(365, _safe_int(self._draft.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY)))

        runtime = getattr(entry, "runtime_data", None)
        if runtime is not None:
            return bool(
                await runtime.coordinator.async_sync_reconfigured_state(
                    new_mode=new_mode,
                    new_phase=new_phase,
                    phase_day=phase_day,
                    baseline=self._reconfigure_baseline,
                )
            )

        store = KrautControlStore(self.hass, entry.entry_id)
        state = await self._async_load_live_state(entry)
        fallback_day = max(
            1, min(365, _safe_int(entry.data.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY))
        )
        changed = apply_reconfigured_state(
            state,
            now=dt_util.utcnow(),
            new_mode=new_mode,
            new_phase=new_phase,
            phase_day=phase_day,
            fallback_day=fallback_day,
            baseline=self._reconfigure_baseline,
        )
        if changed:
            await store.async_save(state)
        return changed
