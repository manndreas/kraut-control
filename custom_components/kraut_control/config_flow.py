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
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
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
from .run_lifecycle import FLOWER_PHASES, apply_set_phase_day, close_open_phase_record
from .store import KrautControlStore, PhaseRecord, StoredGrowboxState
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
                else int(entry.data.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY))
            )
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
        )

    async def async_step_actuators(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Step 2 of 3: Core tent actuators and mid-run photoperiod anchor."""
        if user_input is not None:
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
                if entry.update_listeners:
                    return self.async_update_and_abort(
                        entry,
                        unique_id=config_entry_unique_id(name),
                        title=name,
                        data=dict(self._draft),
                    )
                return self.async_update_reload_and_abort(
                    entry,
                    unique_id=config_entry_unique_id(name),
                    title=name,
                    data=dict(self._draft),
                    reload_even_if_entry_is_unchanged=False,
                )

            return self.async_create_entry(title=name, data=dict(self._draft))

        return self.async_show_form(
            step_id="climate",
            data_schema=build_step_climate_schema(self._draft),
        )

    async def _async_load_live_state(self, entry: ConfigEntry[Any]) -> StoredGrowboxState:
        """Return in-memory or disk-persisted runtime state for ``entry``."""
        runtime = getattr(entry, "runtime_data", None)
        if runtime is not None:
            return runtime.state  # type: ignore[no-any-return]
        fallback_phase = GrowthPhase(
            str(entry.data.get(CONF_INITIAL_PHASE, GrowthPhase.EARLY_VEG.value))
        )
        fallback_mode = OperatingMode(
            str(entry.data.get(CONF_OPERATING_MODE, OperatingMode.AUTOPILOT.value))
        )
        return await KrautControlStore(self.hass, entry.entry_id).async_load(
            default_phase=fallback_phase,
            default_mode=fallback_mode,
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
        state = await self._async_load_live_state(entry)
        now = dt_util.utcnow()
        current_day = (
            max(
                1,
                min(
                    365,
                    int((now - state.counters.phase_started_at).total_seconds() // 86400) + 1,
                ),
            )
            if state.counters.phase_started_at is not None
            else int(entry.data.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY))
        )
        base_mode, base_phase, base_day = self._reconfigure_baseline or (
            state.operating_mode.value,
            state.active_phase.value,
            current_day,
        )
        changed = False

        if new_mode.value != base_mode:
            state.operating_mode = new_mode
            changed = True

        phase_day = max(1, min(365, int(self._draft.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY))))
        phase_changed = new_phase.value != base_phase
        day_changed = phase_day != base_day
        if phase_changed:
            was_flowering = state.active_phase in FLOWER_PHASES
            now_flowering = new_phase in FLOWER_PHASES
            if was_flowering and not now_flowering:
                anchor = state.flower_started_at or state.counters.phase_started_at
                if anchor is not None and (now - anchor).total_seconds() >= 3600.0:
                    elapsed_days = max(1, int((now - anchor).total_seconds() // 86400) + 1)
                    state.completed_flower_days += elapsed_days
                state.flower_started_at = None

            closed_history = close_open_phase_record(
                state.current_run_phase_history,
                now=now,
                fallback_phase=state.active_phase.value,
                fallback_started_at=state.counters.phase_started_at,
            )
            new_phase_start = now - timedelta(days=phase_day - 1)
            closed_history.append(PhaseRecord(phase=new_phase.value, started_at=new_phase_start))
            state.current_run_phase_history = closed_history
            state.active_phase = new_phase
            state.custom_recipe_subentry_id = None
            if now_flowering and state.flower_started_at is None:
                state.flower_started_at = new_phase_start

            prev = state.counters
            run_start = (
                min(prev.run_started_at, new_phase_start)
                if prev.run_started_at is not None
                else new_phase_start
            )
            state.counters = PersistentCounters(
                run_started_at=run_start,
                phase_started_at=new_phase_start,
                accumulated_dli_mol_m2_d=prev.accumulated_dli_mol_m2_d,
                daily_irrigation_seconds=prev.daily_irrigation_seconds,
                carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
                energy_kwh_current_run=prev.energy_kwh_current_run,
                lifetime_energy_kwh=prev.lifetime_energy_kwh,
                pi_integral_error=0.0,
                drying_equilibrium_hours=0.0,
                last_door_open_utc=prev.last_door_open_utc,
                last_tick_utc=prev.last_tick_utc,
                stability_score_ema=prev.stability_score_ema,
                run_stability_sum_hours=prev.run_stability_sum_hours,
                run_stability_hours=prev.run_stability_hours,
                ppfd_target_dim_pct=None,
                unmet_demand=prev.unmet_demand,
            )
            changed = True
        elif day_changed:
            apply_set_phase_day(state, now=now, phase_day=phase_day)
            changed = True

        if changed:
            await store.async_save(state)
