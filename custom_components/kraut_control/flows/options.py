"""OptionsFlow for KrautControl growbox fine-tuning, auxiliary sensors, and run lifecycle."""

from __future__ import annotations

import math
from typing import Any

from homeassistant.config_entries import ConfigFlowResult, OptionsFlow
from homeassistant.util import dt as dt_util

from ..coercion import safe_int as _safe_int
from ..const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CO2_SENSOR,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_DRY_YIELD_GRAMS,
    CONF_GENETICS_TYPE,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_INITIAL_PHASE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_NEXT_PHASE,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_TENT_CAMERA,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_PHASE_DAY,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
)
from ..engine.models import GrowthPhase, OperatingMode
from ..models import KrautControlRuntimeData
from ..run_lifecycle import apply_finish_run, apply_start_new_run, async_maybe_auto_export
from ..store import KrautControlStore
from ..telemetry import safe_enum as _safe_enum
from .helpers import (
    build_options_auxiliary_sensors_schema,
    build_options_camera_schema,
    build_options_finish_run_schema,
    build_options_start_new_run_schema,
    build_options_tuning_schema,
)

_TUNING_SECTIONS = (
    SECTION_QUIET_HOURS,
    SECTION_EXPERT_OFFSETS,
    SECTION_DASHBOARD_EXPORT,
)

_AUX_TOP_ENTITY_KEYS = (
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_CO2_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_AI_TASK_ENTITY,
)

_AUX_POWER_ENTITY_KEYS = (
    CONF_POWER_SENSOR,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
)

# Removed pre-native-camera keys pruned on save to keep entry.options clean.
_LEGACY_CAMERA_OPTION_KEYS = (
    "camera_card_type",
    "camera_stream_url",
)


def _flatten_sections(
    user_input: dict[str, Any],
    section_keys: tuple[str, ...],
) -> dict[str, Any]:
    """Flatten collapsible HA section dicts into flat option keys."""
    flat = {k: v for k, v in user_input.items() if k not in section_keys}
    for sec_key in section_keys:
        sec_val = user_input.get(sec_key)
        if isinstance(sec_val, dict):
            flat.update(sec_val)
    return flat


class KrautControlOptionsFlow(OptionsFlow):
    """Progressive-disclosure OptionsFlow split into tuning, sensors, camera, and run lifecycle."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Present a clean 4-item menu rather than an overwhelming wall of settings."""
        del user_input
        return self.async_show_menu(
            step_id="init",
            menu_options=["tuning", "auxiliary_sensors", "camera", "manage_run"],
        )

    async def async_step_tuning(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure sensor fusion, quiet hours, expert offsets, and dashboard/auto-export."""
        if user_input is not None:
            flat = _flatten_sections(user_input, _TUNING_SECTIONS)
            merged = {**self.config_entry.options, **flat}
            return self.async_create_entry(title="", data=merged)

        return self.async_show_form(
            step_id="tuning",
            data_schema=build_options_tuning_schema(
                self.config_entry.options,
                genetics_type=str(self.config_entry.data.get(CONF_GENETICS_TYPE, "")),
            ),
        )

    async def async_step_auxiliary_sensors(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure optional IR leaf, door, leak, PPFD, CO2, outdoor, and power sensors."""
        if user_input is not None:
            cleaned = dict(self.config_entry.options)
            flat = _flatten_sections(user_input, (SECTION_POWER_AND_LUX,))
            # Cleared optional selectors are omitted by HA; prune absent keys.
            for key in (*_AUX_TOP_ENTITY_KEYS, *_AUX_POWER_ENTITY_KEYS):
                if key in flat and flat[key]:
                    cleaned[key] = flat[key]
                else:
                    cleaned.pop(key, None)
            if CONF_TENT_DOOR_OPEN_DELAY_SECONDS in flat:
                cleaned[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] = int(
                    flat[CONF_TENT_DOOR_OPEN_DELAY_SECONDS]
                )
            if CONF_LUX_TO_PPFD_FACTOR in flat:
                cleaned[CONF_LUX_TO_PPFD_FACTOR] = float(flat[CONF_LUX_TO_PPFD_FACTOR])
            # Drop empty, zero, or non-finite values so unset nominal PPFD falls back.
            raw_nominal = flat.get(CONF_NOMINAL_PPFD_UMOL)
            if (
                isinstance(raw_nominal, (int, float))
                and not isinstance(raw_nominal, bool)
                and math.isfinite(raw_nominal)
                and float(raw_nominal) > 0.0
            ):
                cleaned[CONF_NOMINAL_PPFD_UMOL] = float(raw_nominal)
            else:
                cleaned.pop(CONF_NOMINAL_PPFD_UMOL, None)
            return self.async_create_entry(title="", data=cleaned)

        return self.async_show_form(
            step_id="auxiliary_sensors",
            data_schema=build_options_auxiliary_sensors_schema(self.config_entry.options),
        )

    async def async_step_camera(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure optional native HA tent camera, live view, snapshots, and timelapse GIFs."""
        errors: dict[str, str] = {}
        if user_input is not None:
            per_day = int(user_input[CONF_CAMERA_SNAPSHOTS_PER_DAY])
            if per_day > 0 and not user_input.get(CONF_TENT_CAMERA):
                errors[CONF_CAMERA_SNAPSHOTS_PER_DAY] = "camera_required_for_snapshots"
            else:
                cleaned = dict(self.config_entry.options)
                for legacy_key in _LEGACY_CAMERA_OPTION_KEYS:
                    cleaned.pop(legacy_key, None)
                if user_input.get(CONF_TENT_CAMERA):
                    cleaned[CONF_TENT_CAMERA] = user_input[CONF_TENT_CAMERA]
                else:
                    cleaned.pop(CONF_TENT_CAMERA, None)
                cleaned[CONF_CAMERA_VIEW] = str(user_input[CONF_CAMERA_VIEW])
                cleaned[CONF_CAMERA_SNAPSHOTS_PER_DAY] = per_day
                cleaned[CONF_CAMERA_TIMELAPSE_GIF] = bool(user_input[CONF_CAMERA_TIMELAPSE_GIF])
                return self.async_create_entry(title="", data=cleaned)

        return self.async_show_form(
            step_id="camera",
            data_schema=build_options_camera_schema(user_input or self.config_entry.options),
            errors=errors,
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
        entry_default_phase = _safe_enum(
            GrowthPhase,
            self.config_entry.data.get(CONF_INITIAL_PHASE),
            GrowthPhase.EARLY_VEG,
        )
        entry_default_mode = _safe_enum(
            OperatingMode,
            self.config_entry.data.get(CONF_OPERATING_MODE),
            OperatingMode.AUTOPILOT,
        )
        if user_input is not None:
            phase = _safe_enum(
                GrowthPhase, user_input.get(CONF_INITIAL_PHASE), GrowthPhase.SEEDLING
            )
            run_name_raw = user_input.get(CONF_RUN_NAME)
            run_name = str(run_name_raw).strip() if isinstance(run_name_raw, str) else None
            phase_day = max(
                1, min(365, _safe_int(user_input.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY))
            )
            mode = _safe_enum(
                OperatingMode, user_input.get(CONF_OPERATING_MODE), OperatingMode.AUTOPILOT
            )
            raw_genetics = user_input.get(CONF_GENETICS_TYPE)
            genetics_type = (
                str(raw_genetics).strip().lower()
                if isinstance(raw_genetics, str) and raw_genetics.strip()
                else None
            )

            if runtime is not None:
                await runtime.coordinator.async_start_new_run(
                    initial_phase=phase,
                    run_name=run_name or None,
                    phase_day=phase_day,
                    operating_mode=mode,
                    genetics_type=genetics_type,
                )
            else:
                store = KrautControlStore(self.hass, self.config_entry.entry_id)
                state = await store.async_load(
                    default_phase=entry_default_phase,
                    default_mode=entry_default_mode,
                )
                now = dt_util.utcnow()
                # Capture pre-reset metrics/phase before apply_start_new_run clears state.
                prev_unmet_demand = state.counters.unmet_demand
                prev_phase = state.active_phase
                archived_summary = apply_start_new_run(
                    self.hass,
                    self.config_entry,
                    state,
                    now=now,
                    initial_phase=phase,
                    run_name=run_name or None,
                    phase_day=phase_day,
                    operating_mode=mode,
                    genetics_type=genetics_type,
                )
                if genetics_type is not None and genetics_type != self.config_entry.data.get(
                    CONF_GENETICS_TYPE
                ):
                    self.hass.config_entries.async_update_entry(
                        self.config_entry,
                        data={**self.config_entry.data, CONF_GENETICS_TYPE: genetics_type},
                    )
                if archived_summary is not None:
                    await async_maybe_auto_export(
                        self.hass,
                        self.config_entry,
                        state,
                        archived_summary,
                        save_export=None,
                        now=now,
                        unmet_demand_override=prev_unmet_demand,
                        advisor_phase_override=prev_phase,
                    )
                await store.async_save(state)

            return self.async_create_entry(title="", data=dict(self.config_entry.options))

        # Starting a new run wakes Standby into Autopilot, but preserves Advisor.
        default_mode = OperatingMode.AUTOPILOT.value
        if runtime is not None:
            if runtime.coordinator.stored_state.operating_mode is OperatingMode.ADVISOR:
                default_mode = OperatingMode.ADVISOR.value
        else:
            loaded_state = await KrautControlStore(
                self.hass, self.config_entry.entry_id
            ).async_load(
                default_phase=entry_default_phase,
                default_mode=entry_default_mode,
            )
            if loaded_state.operating_mode is OperatingMode.ADVISOR:
                default_mode = OperatingMode.ADVISOR.value

        return self.async_show_form(
            step_id="start_new_run",
            data_schema=build_options_start_new_run_schema(
                default_mode=default_mode,
                default_genetics=str(self.config_entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
            ),
        )

    async def async_step_finish_run(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Archive the active grow run and transition into Drying or Curing / Standby."""
        runtime: KrautControlRuntimeData | None = getattr(self.config_entry, "runtime_data", None)
        if user_input is not None:
            next_phase = _safe_enum(
                GrowthPhase, user_input.get(CONF_NEXT_PHASE), GrowthPhase.DRYING
            )
            raw_notes = user_input.get(CONF_RUN_NOTES)
            notes = str(raw_notes).strip() if isinstance(raw_notes, str) else None
            raw_yield = user_input.get(CONF_DRY_YIELD_GRAMS)
            dry_yield_grams = (
                float(raw_yield)
                if isinstance(raw_yield, (int, float))
                and not isinstance(raw_yield, bool)
                and math.isfinite(raw_yield)
                and float(raw_yield) > 0.0
                else None
            )
            save_export = bool(user_input.get(CONF_SAVE_EXPORT, False))

            if runtime is not None:
                await runtime.coordinator.async_finish_run(
                    next_phase=next_phase,
                    notes=notes or None,
                    save_export=save_export,
                    dry_yield_grams=dry_yield_grams,
                )
            else:
                store = KrautControlStore(self.hass, self.config_entry.entry_id)
                state = await store.async_load(
                    default_phase=_safe_enum(
                        GrowthPhase,
                        self.config_entry.data.get(CONF_INITIAL_PHASE),
                        GrowthPhase.EARLY_VEG,
                    ),
                    default_mode=_safe_enum(
                        OperatingMode,
                        self.config_entry.data.get(CONF_OPERATING_MODE),
                        OperatingMode.AUTOPILOT,
                    ),
                )
                now = dt_util.utcnow()
                # Capture pre-reset metrics/phase before apply_finish_run clears state.
                prev_unmet_demand = state.counters.unmet_demand
                prev_phase = state.active_phase
                summary = apply_finish_run(
                    self.hass,
                    self.config_entry,
                    state,
                    now=now,
                    next_phase=next_phase,
                    notes=notes or None,
                    dry_yield_grams=dry_yield_grams,
                )
                if summary is not None:
                    await async_maybe_auto_export(
                        self.hass,
                        self.config_entry,
                        state,
                        summary,
                        save_export=save_export,
                        now=now,
                        unmet_demand_override=prev_unmet_demand,
                        advisor_phase_override=prev_phase,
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
