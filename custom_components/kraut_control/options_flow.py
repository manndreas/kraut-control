"""OptionsFlow for KrautControl growbox fine-tuning, auxiliary sensors, and run lifecycle."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigFlowResult, OptionsFlow
from homeassistant.util import dt as dt_util

from .const import (
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_INITIAL_PHASE,
    CONF_NEXT_PHASE,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_PHASE_DAY,
)
from .engine.models import GrowthPhase, OperatingMode
from .flow_helpers import (
    build_options_auxiliary_sensors_schema,
    build_options_finish_run_schema,
    build_options_start_new_run_schema,
    build_options_tuning_schema,
)
from .models import KrautControlRuntimeData
from .run_lifecycle import apply_finish_run, apply_start_new_run, async_maybe_auto_export
from .store import KrautControlStore


class KrautControlOptionsFlow(OptionsFlow):
    """Progressive-disclosure OptionsFlow split into tuning, sensors, and run lifecycle."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Present a clean 3-item menu rather than an overwhelming wall of settings."""
        del user_input
        return self.async_show_menu(
            step_id="init",
            menu_options=["tuning", "auxiliary_sensors", "manage_run"],
        )

    async def async_step_tuning(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure sensor fusion, leaf offsets, dimmer floor, quiet hours, and auto-export."""
        if user_input is not None:
            merged = {**self.config_entry.options, **user_input}
            return self.async_create_entry(title="", data=merged)

        return self.async_show_form(
            step_id="tuning",
            data_schema=build_options_tuning_schema(self.config_entry.options),
        )

    async def async_step_auxiliary_sensors(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure optional IR leaf, door, leak, PPFD, CO2, power, camera, and weather."""
        if user_input is not None:
            cleaned = dict(self.config_entry.options)
            for key in (
                "ir_leaf_temp_sensor",
                "tent_door_sensor",
                "leak_sensor",
                "ppfd_sensor",
                "co2_sensor",
                "power_sensor",
                "humidifier_power_sensor",
                "dehumidifier_power_sensor",
                "outdoor_weather_entity",
                "tent_camera",
            ):
                if key in user_input and user_input[key]:
                    cleaned[key] = user_input[key]
                else:
                    cleaned.pop(key, None)
            cleaned["lux_to_ppfd_factor"] = float(user_input["lux_to_ppfd_factor"])
            cleaned["camera_view"] = str(user_input["camera_view"])
            cleaned["camera_card_type"] = str(user_input["camera_card_type"])
            raw_stream = user_input.get("camera_stream_url")
            if isinstance(raw_stream, str) and raw_stream.strip():
                cleaned["camera_stream_url"] = raw_stream.strip()
            else:
                cleaned.pop("camera_stream_url", None)
            cleaned["camera_snapshots_per_day"] = int(user_input["camera_snapshots_per_day"])
            cleaned["camera_timelapse_gif"] = bool(user_input["camera_timelapse_gif"])
            return self.async_create_entry(title="", data=cleaned)

        return self.async_show_form(
            step_id="auxiliary_sensors",
            data_schema=build_options_auxiliary_sensors_schema(self.config_entry.options),
        )

    async def async_step_manage_run(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Choose between finishing the active grow run or starting a new run."""
        del user_input
        return self.async_show_menu(
            step_id="manage_run",
            menu_options=["start_new_run", "finish_run"],
        )

    async def async_step_start_new_run(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Archive the active run and start a fresh grow run with optional name & phase day."""
        runtime: KrautControlRuntimeData | None = getattr(self.config_entry, "runtime_data", None)
        if user_input is not None:
            phase = GrowthPhase(str(user_input[CONF_INITIAL_PHASE]))
            run_name_raw = user_input.get(CONF_RUN_NAME)
            run_name = str(run_name_raw).strip() if isinstance(run_name_raw, str) else None
            phase_day = int(user_input.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY))
            mode = OperatingMode(str(user_input[CONF_OPERATING_MODE]))

            if runtime is not None:
                await runtime.coordinator.async_start_new_run(
                    initial_phase=phase,
                    run_name=run_name or None,
                    phase_day=phase_day,
                    operating_mode=mode,
                )
            else:
                store = KrautControlStore(self.hass, self.config_entry.entry_id)
                state = await store.async_load()
                now = dt_util.utcnow()
                archived_summary = apply_start_new_run(
                    self.hass,
                    self.config_entry,
                    state,
                    now=now,
                    initial_phase=phase,
                    run_name=run_name or None,
                    phase_day=phase_day,
                    operating_mode=mode,
                )
                if archived_summary is not None:
                    await async_maybe_auto_export(
                        self.hass,
                        self.config_entry,
                        state,
                        archived_summary,
                        save_export=None,
                        now=now,
                    )
                await store.async_save(state)

            return self.async_create_entry(title="", data=dict(self.config_entry.options))

        default_mode = OperatingMode.AUTOPILOT.value
        if (
            runtime is not None
            and runtime.coordinator.stored_state.operating_mode is OperatingMode.ADVISOR
        ):
            default_mode = OperatingMode.ADVISOR.value

        return self.async_show_form(
            step_id="start_new_run",
            data_schema=build_options_start_new_run_schema(default_mode=default_mode),
        )

    async def async_step_finish_run(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Archive the active grow run and transition into Drying or Curing / Standby."""
        runtime: KrautControlRuntimeData | None = getattr(self.config_entry, "runtime_data", None)
        if user_input is not None:
            next_phase = GrowthPhase(str(user_input[CONF_NEXT_PHASE]))
            raw_notes = user_input.get(CONF_RUN_NOTES)
            notes = str(raw_notes).strip() if isinstance(raw_notes, str) else None
            save_export = bool(user_input.get(CONF_SAVE_EXPORT, False))

            if runtime is not None:
                await runtime.coordinator.async_finish_run(
                    next_phase=next_phase,
                    notes=notes or None,
                    save_export=save_export,
                )
            else:
                store = KrautControlStore(self.hass, self.config_entry.entry_id)
                state = await store.async_load()
                now = dt_util.utcnow()
                summary = apply_finish_run(
                    self.hass,
                    self.config_entry,
                    state,
                    now=now,
                    next_phase=next_phase,
                    notes=notes or None,
                )
                if summary is not None:
                    await async_maybe_auto_export(
                        self.hass,
                        self.config_entry,
                        state,
                        summary,
                        save_export=save_export,
                        now=now,
                    )
                await store.async_save(state)

            return self.async_create_entry(title="", data=dict(self.config_entry.options))

        default_export = bool(
            self.config_entry.options.get(
                CONF_AUTO_EXPORT_ON_FINISH,
                DEFAULT_AUTO_EXPORT_ON_FINISH,
            )
        )
        return self.async_show_form(
            step_id="finish_run",
            data_schema=build_options_finish_run_schema(default_save_export=default_export),
        )
