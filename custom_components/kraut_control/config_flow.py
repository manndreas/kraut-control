"""Concise 3-step multi-tent ConfigFlow for KrautControl."""

from __future__ import annotations

from datetime import timedelta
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
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from .engine.models import GrowthPhase, OperatingMode, PersistentCounters
from .flow_helpers import (
    build_step_actuators_schema,
    build_step_climate_schema,
    build_step_user_schema,
)
from .identifiers import config_entry_unique_id
from .options_flow import KrautControlOptionsFlow
from .store import KrautControlStore
from .subentry_flow import (
    CuringContainerSubentryFlow,
    IrrigationZoneSubentryFlow,
    LungRoomSubentryFlow,
    PhaseRecipeSubentryFlow,
)


class KrautControlConfigFlow(ConfigFlow, domain=DOMAIN):
    """Handle the 60-second 3-step setup and reconfiguration for a growbox."""

    VERSION = CONFIG_ENTRY_VERSION
    MINOR_VERSION = CONFIG_ENTRY_MINOR_VERSION

    def __init__(self) -> None:
        self._draft: dict[str, Any] = {}
        self._is_reconfigure = False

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
        )

    async def async_step_reconfigure(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Step 1 of 3 when reconfiguring an existing growbox ConfigEntry."""
        entry = self._get_reconfigure_entry()
        if not self._draft:
            self._draft = dict(entry.data)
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
        )

    async def async_step_actuators(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Step 2 of 3: Core tent actuators and mid-run photoperiod anchor."""
        if user_input is not None:
            for opt_key in (
                "grow_light",
                "exhaust_fan",
                "exhaust_mode_select",
                "exhaust_power_sensor",
            ):
                self._draft.pop(opt_key, None)
            self._draft.update({k: v for k, v in user_input.items() if v not in ("", None)})
            return await self.async_step_climate()

        return self.async_show_form(
            step_id="actuators",
            data_schema=build_step_actuators_schema(self._draft),
        )

    async def async_step_climate(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Step 3 of 3: Climate helpers and initial operating mode (`Autopilot` / `Advisor`)."""
        if user_input is not None:
            for opt_key in ("humidifier", "dehumidifier", "heater", "cooler"):
                self._draft.pop(opt_key, None)
            self._draft.update({k: v for k, v in user_input.items() if v not in ("", None)})
            name = str(self._draft[CONF_NAME])

            if self._is_reconfigure:
                entry = self._get_reconfigure_entry()
                await self._async_sync_reconfigured_store(entry)
                return self.async_update_reload_and_abort(
                    entry,
                    unique_id=config_entry_unique_id(name),
                    title=name,
                    data=dict(self._draft),
                )

            return self.async_create_entry(title=name, data=dict(self._draft))

        return self.async_show_form(
            step_id="climate",
            data_schema=build_step_climate_schema(self._draft),
        )

    async def _async_sync_reconfigured_store(self, entry: ConfigEntry[Any]) -> None:
        """Apply reconfigured mode, phase, or phase_day edits to persisted runtime state."""
        store = KrautControlStore(self.hass, entry.entry_id)
        new_mode = OperatingMode(
            str(self._draft.get(CONF_OPERATING_MODE, OperatingMode.AUTOPILOT.value))
        )
        new_phase = GrowthPhase(
            str(self._draft.get(CONF_INITIAL_PHASE, GrowthPhase.EARLY_VEG.value))
        )
        state = await store.async_load(default_phase=new_phase, default_mode=new_mode)
        changed = False

        if self._draft.get(CONF_OPERATING_MODE) != entry.data.get(CONF_OPERATING_MODE):
            state.operating_mode = new_mode
            changed = True

        phase_changed = self._draft.get(CONF_INITIAL_PHASE) != entry.data.get(CONF_INITIAL_PHASE)
        day_changed = self._draft.get(CONF_PHASE_DAY) != entry.data.get(CONF_PHASE_DAY)
        if phase_changed or day_changed:
            now = dt_util.utcnow()
            phase_day = max(1, int(self._draft.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY)))
            new_phase_start = now - timedelta(days=phase_day - 1)
            prev = state.counters
            run_start = (
                min(prev.run_started_at, new_phase_start)
                if prev.run_started_at is not None
                else new_phase_start
            )
            state.active_phase = new_phase
            state.custom_recipe_subentry_id = None
            state.climate_temp_offset_c = 0.0
            state.completed_flower_days = 0
            if new_phase in (
                GrowthPhase.STRETCH,
                GrowthPhase.EARLY_FLOWER,
                GrowthPhase.LATE_FLOWER,
            ):
                state.flower_started_at = new_phase_start
            else:
                state.flower_started_at = None
            state.counters = PersistentCounters(
                run_started_at=run_start,
                phase_started_at=new_phase_start,
                accumulated_dli_mol_m2_d=prev.accumulated_dli_mol_m2_d,
                daily_irrigation_seconds=prev.daily_irrigation_seconds,
                carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
                energy_kwh_current_run=prev.energy_kwh_current_run,
                pi_integral_error=0.0 if phase_changed else prev.pi_integral_error,
                drying_equilibrium_hours=0.0 if phase_changed else prev.drying_equilibrium_hours,
                last_door_open_utc=prev.last_door_open_utc,
                last_tick_utc=prev.last_tick_utc,
                stability_score_ema=prev.stability_score_ema,
                ppfd_target_dim_pct=None if phase_changed else prev.ppfd_target_dim_pct,
            )
            changed = True

        if changed:
            await store.async_save(state)
