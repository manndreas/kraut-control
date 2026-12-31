"""Admin-only WebSocket action handler for persisting sensor calibration offsets."""

from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...activity_log import async_fire_activity_event, resolve_device_and_status_entity
from ...calibration import (
    SensorCalibrationMetric,
    calibration_offset_bounds,
    normalize_calibration_date,
    resolve_sensor_calibration,
    validate_calibration_offset,
)
from ...coercion import opt_str
from ...const import (
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
)
from ...coordinator.config import update_entry_in_place
from ...i18n import format_unit, t
from ...identifiers import entry_display_name, friendly_entity_name
from ...lung_room_siblings import iter_lung_room_siblings, lung_room_key
from ...models import KrautControlConfigEntry
from ...settings_catalog import SettingValidationError
from ..calibration_sensors import (
    collect_bound_calibration_sensors,
    format_calibration_offset_label,
    iter_clean_sensor_ids,
    live_entry_coordinator,
)
from ..schemas import SensorCalibrationUpdatePayload
from ..subscriptions import async_notify_frontend_update
from .common import _resolve_entry_for_widget, resolve_widget_language

if TYPE_CHECKING:
    from ...coordinator import KrautControlCoordinator

__all__ = ["async_set_sensor_calibration_action"]

_TEMP_UNIT: Final = "°C"
_RH_UNIT: Final = "%"


def _apply_calibration_to_options(
    options: Mapping[str, object],
    *,
    entity_id: str,
    offset: float | None,
    calibrated_at: str | None,
    clear: bool,
) -> dict[str, object]:
    """Return a new options dict with ``entity_id`` updated or cleared in ``sensor_calibrations``."""
    new_opts: dict[str, object] = dict(options)
    raw_cals = options.get(CONF_SENSOR_CALIBRATIONS)
    target_lower = entity_id.lower()
    updated_cals: dict[str, object] = (
        {
            k: v
            for k, v in raw_cals.items()
            if not (isinstance(k, str) and k.strip().lower() == target_lower)
        }
        if isinstance(raw_cals, Mapping)
        else {}
    )
    if not clear:
        assert offset is not None
        assert calibrated_at is not None
        updated_cals[entity_id] = {"offset": offset, "calibrated_at": calibrated_at}

    if updated_cals:
        new_opts[CONF_SENSOR_CALIBRATIONS] = updated_cals
    else:
        new_opts.pop(CONF_SENSOR_CALIBRATIONS, None)
    return new_opts


def _subentry_binds_sensor(sub_data: Mapping[str, object], entity_id: str) -> bool:
    """Return True when a Lung-Room subentry references ``entity_id`` as a room sensor."""
    target = entity_id.lower()
    for list_key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS):
        if any(eid.lower() == target for eid in iter_clean_sensor_ids(sub_data.get(list_key))):
            return True
    return False


def _validate_calibration_inputs(
    *,
    metric: SensorCalibrationMetric,
    offset: object,
    calibrated_at: object,
    clear: bool,
    lang: str,
) -> tuple[float | None, str | None]:
    """Validate offset and optional date inputs, returning ``(offset, calibrated_at)``."""
    if clear:
        return None, None
    if offset is None:
        raise SettingValidationError(
            "offset_required",
            t(lang, "backend_widgets.errors.offset_required"),
        )
    low, high = calibration_offset_bounds(metric)
    try:
        validated_offset = validate_calibration_offset(offset, metric=metric)
    except ValueError as err:
        unit = _TEMP_UNIT if metric == "temp" else _RH_UNIT
        raise SettingValidationError(
            "invalid_calibration_offset",
            t(
                lang,
                "backend_widgets.errors.invalid_calibration_offset",
                min=format_unit(low, unit, lang, decimals=0),
                max=format_unit(high, unit, lang, decimals=0),
            ),
        ) from err

    if calibrated_at is None or (isinstance(calibrated_at, str) and not calibrated_at.strip()):
        resolved_date = dt_util.as_local(dt_util.utcnow()).date().isoformat()
    else:
        parsed_date = normalize_calibration_date(calibrated_at)
        if parsed_date is None:
            raise SettingValidationError(
                "invalid_calibration_date",
                t(lang, "backend_widgets.errors.invalid_calibration_date"),
            )
        resolved_date = parsed_date
    return validated_offset, resolved_date


async def async_set_sensor_calibration_action(
    hass: HomeAssistant,
    *,
    entity_id: str,
    offset: object = None,
    calibrated_at: object = None,
    clear: bool = False,
    entry_id: str | None = None,
    growbox: str | None = None,
    language: str | None = None,
) -> SensorCalibrationUpdatePayload:
    """Validate and apply or clear a sensor calibration offset without reloading the entry."""
    resolved_lang = resolve_widget_language(hass, language)
    entry = _resolve_entry_for_widget(
        hass,
        entry_id=opt_str(entry_id),
        growbox=opt_str(growbox),
    )
    coord = live_entry_coordinator(entry) if entry is not None else None
    if entry is None or coord is None:
        raise SettingValidationError(
            "growbox_not_found",
            t(resolved_lang, "backend_widgets.errors.growbox_not_found"),
        )

    clean_eid = opt_str(entity_id)
    bound_sensors = collect_bound_calibration_sensors(hass, entry, lang=resolved_lang)
    bound = (
        next((s for s in bound_sensors if s.entity_id.lower() == clean_eid.lower()), None)
        if clean_eid is not None
        else None
    )
    if bound is None:
        raise SettingValidationError(
            "unknown_sensor",
            t(
                resolved_lang,
                "backend_widgets.errors.unknown_sensor",
                entity_id=clean_eid or "",
            ),
        )

    new_offset, new_date = _validate_calibration_inputs(
        metric=bound.metric,
        offset=offset,
        calibrated_at=calibrated_at,
        clear=clear,
        lang=resolved_lang,
    )

    prev_cal = resolve_sensor_calibration(
        entry.options.get(CONF_SENSOR_CALIBRATIONS),
        bound.entity_id,
        metric=bound.metric,
    )
    prev_state = (
        format_calibration_offset_label(prev_cal.offset, metric=bound.metric, lang=resolved_lang)
        if prev_cal is not None
        else "none"
    )

    new_opts = _apply_calibration_to_options(
        entry.options,
        entity_id=bound.entity_id,
        offset=new_offset,
        calibrated_at=new_date,
        clear=clear,
    )
    update_entry_in_place(hass, entry, options=new_opts, coordinator=coord)

    synced_count = 1
    refresh_targets: list[tuple[KrautControlConfigEntry, KrautControlCoordinator]] = [
        (entry, coord)
    ]
    if bound.scope == "lung_room" and (lung_sub := coord.lung_room_subentry) is not None:
        r_key = opt_str(coord.room_key) or lung_room_key(lung_sub)
        for other_entry, other_sub in iter_lung_room_siblings(
            hass,
            exclude_entry_id=entry.entry_id,
            room_keys={r_key},
        ):
            if not _subentry_binds_sensor(other_sub.data, bound.entity_id):
                continue
            other_opts = _apply_calibration_to_options(
                other_entry.options,
                entity_id=bound.entity_id,
                offset=new_offset,
                calibrated_at=new_date,
                clear=clear,
            )
            other_coord = (
                live_entry_coordinator(other_entry)
                if other_entry.state is ConfigEntryState.LOADED
                else None
            )
            update_entry_in_place(hass, other_entry, options=other_opts, coordinator=other_coord)
            synced_count += 1
            if other_coord is not None:
                refresh_targets.append((other_entry, other_coord))

    for target_entry, target_coord in refresh_targets:
        await target_coord.async_refresh()
        async_notify_frontend_update(hass, entry_id=target_entry.entry_id, topic="config")
        async_notify_frontend_update(hass, entry_id=target_entry.entry_id, topic="tick")

    sensor_name = friendly_entity_name(hass, bound.entity_id)
    if clear:
        reason_key = "sensor_calibration_cleared"
        to_state = "cleared"
        detail = sensor_name
    else:
        assert new_offset is not None
        reason_key = "sensor_calibration_updated"
        to_state = format_calibration_offset_label(
            new_offset, metric=bound.metric, lang=resolved_lang
        )
        detail = f"{sensor_name}: {to_state} ({new_date})"

    lung_sub = coord.lung_room_subentry if bound.scope == "lung_room" else None
    if lung_sub is not None:
        dev_id, status_eid = resolve_device_and_status_entity(
            hass,
            entry_id=entry.entry_id,
            status_key="lung_room_status",
            subentry_id=lung_sub.subentry_id,
        )
        event_name = (
            opt_str(lung_sub.data.get(CONF_ROOM_NAME))
            or opt_str(lung_sub.title)
            or entry_display_name(entry)
        )
    else:
        dev_id, status_eid = resolve_device_and_status_entity(
            hass,
            entry_id=entry.entry_id,
            status_key="status",
        )
        event_name = entry_display_name(entry)
    async_fire_activity_event(
        hass,
        name=event_name,
        kind="sensor_calibration",
        reason_key=reason_key,
        entity_id=status_eid,
        device_id=dev_id,
        target_entity_id=bound.entity_id,
        from_state=prev_state,
        to_state=to_state,
        detail=detail,
        manual=True,
        entry_id=entry.entry_id,
        subentry_id=lung_sub.subentry_id if lung_sub is not None else None,
    )

    return {
        "ok": True,
        "entry_id": entry.entry_id,
        "entity_id": bound.entity_id,
        "metric": bound.metric,
        "offset": new_offset,
        "calibrated_at": new_date,
        "synced_entries": synced_count,
    }
