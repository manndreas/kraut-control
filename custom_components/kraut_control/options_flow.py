"""OptionsFlow for KrautControl growbox fine-tuning and auxiliary sensors."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigFlowResult, OptionsFlow

from .flow_helpers import (
    build_options_auxiliary_sensors_schema,
    build_options_tuning_schema,
)


class KrautControlOptionsFlow(OptionsFlow):
    """Progressive-disclosure OptionsFlow split into tuning and auxiliary sensors."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Present a clean 2-item menu rather than an overwhelming wall of settings."""
        del user_input
        return self.async_show_menu(
            step_id="init",
            menu_options=["tuning", "auxiliary_sensors"],
        )

    async def async_step_tuning(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure sensor fusion, leaf offsets, dimmer floor, and quiet hours."""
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
            if "lux_to_ppfd_factor" in user_input:
                cleaned["lux_to_ppfd_factor"] = float(user_input["lux_to_ppfd_factor"])
            return self.async_create_entry(title="", data=cleaned)

        return self.async_show_form(
            step_id="auxiliary_sensors",
            data_schema=build_options_auxiliary_sensors_schema(self.config_entry.options),
        )
