"""Curing Container ConfigSubentryFlow, selector schema, and validators."""

from __future__ import annotations

from typing import Final

import probatio as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry

from ...coercion import clamp_float, opt_str, safe_float
from ...const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    DEFAULT_CURING_CONTAINER_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    SUBENTRY_TYPE_CURING_CONTAINER,
)
from ..selectors import number_field, opt_entity, schema_from_fields
from .common import (
    EntryRef,
    FlowData,
    FlowMapping,
    SingleStepSubentryFlow,
    prune_entry_calibrations_in_place,
    req_entity,
    text_field,
)

__all__ = [
    "CuringContainerSubentryFlow",
    "build_curing_container_schema",
]

_CURING_BURP_RH_MIN_PCT: Final = 55.0
_CURING_BURP_RH_MAX_PCT: Final = 75.0
_CURING_BURP_RH_STEP_PCT: Final = 0.5


def build_curing_container_schema(defaults: FlowMapping) -> vol.Schema:
    """Schema for adding or editing a BLE Curing Jar / Grove-Bag subentry."""
    return schema_from_fields(
        text_field(
            CONF_CONTAINER_NAME,
            defaults.get(CONF_CONTAINER_NAME),
            DEFAULT_CURING_CONTAINER_NAME,
        ),
        req_entity(
            CONF_CONTAINER_HUMIDITY_SENSOR,
            defaults,
            domain="sensor",
            device_class=SensorDeviceClass.HUMIDITY,
        ),
        opt_entity(
            CONF_CONTAINER_TEMP_SENSOR,
            defaults,
            domain="sensor",
            device_class=SensorDeviceClass.TEMPERATURE,
        ),
        number_field(
            CONF_BURP_ALERT_RH_PCT,
            clamp_float(
                safe_float(defaults.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT),
                _CURING_BURP_RH_MIN_PCT,
                _CURING_BURP_RH_MAX_PCT,
            ),
            min_value=_CURING_BURP_RH_MIN_PCT,
            max_value=_CURING_BURP_RH_MAX_PCT,
            step=_CURING_BURP_RH_STEP_PCT,
            unit="%",
        ),
    )


class CuringContainerSubentryFlow(SingleStepSubentryFlow):
    """Add or edit a BLE curing jar / Grove-Bag hygrometer monitor."""

    subentry_type = SUBENTRY_TYPE_CURING_CONTAINER
    name_key = CONF_CONTAINER_NAME
    default_name_prefix = "Jar"

    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        del entry, exclude_subentry_id
        errors: dict[str, str] = {}
        if opt_str(flat_input.get(CONF_CONTAINER_NAME)) is None:
            errors[CONF_CONTAINER_NAME] = "invalid_name"
        if opt_str(flat_input.get(CONF_CONTAINER_HUMIDITY_SENSOR)) is None:
            errors[CONF_CONTAINER_HUMIDITY_SENSOR] = "sensor_required"
        return errors

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        name, cleaned, uid = super()._finalize_submission(flat_input)
        cleaned[CONF_CONTAINER_HUMIDITY_SENSOR] = (
            opt_str(flat_input.get(CONF_CONTAINER_HUMIDITY_SENSOR)) or ""
        )
        if (temp_eid := opt_str(flat_input.get(CONF_CONTAINER_TEMP_SENSOR))) is not None:
            cleaned[CONF_CONTAINER_TEMP_SENSOR] = temp_eid
        else:
            cleaned.pop(CONF_CONTAINER_TEMP_SENSOR, None)
        cleaned[CONF_BURP_ALERT_RH_PCT] = clamp_float(
            safe_float(flat_input.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT),
            _CURING_BURP_RH_MIN_PCT,
            _CURING_BURP_RH_MAX_PCT,
        )
        return name, cleaned, uid

    def _before_commit(
        self,
        entry: EntryRef,
        cleaned: FlowData,
        *,
        subentry: ConfigSubentry | None,
    ) -> None:
        if subentry is None:
            return
        prune_entry_calibrations_in_place(
            self.hass,
            entry,
            subentry_overrides={subentry.subentry_id: cleaned},
        )

    def _build_schema(
        self,
        defaults: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> vol.Schema:
        del entry, subentry
        return build_curing_container_schema(defaults)
