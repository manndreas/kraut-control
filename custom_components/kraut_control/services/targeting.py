"""Target resolution and strict numeric validators for KrautControl service actions."""

from __future__ import annotations

from typing import Any

import probatio as vol
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from ..const import DOMAIN
from ..coordinator import KrautControlCoordinator
from ..models import KrautControlConfigEntry


def _strict_int(value: Any) -> int:
    """Coerce non-boolean numeric values to ``int``."""
    if isinstance(value, bool):
        raise vol.Invalid("Boolean value is not a valid integer")
    return int(vol.Coerce(int)(value))


def _strict_float(value: Any) -> float:
    """Coerce non-boolean numeric values to ``float``."""
    if isinstance(value, bool):
        raise vol.Invalid("Boolean value is not a valid number")
    return float(vol.Coerce(float)(value))


def _loaded_coordinators(hass: HomeAssistant) -> dict[str, KrautControlCoordinator]:
    loaded: dict[str, KrautControlCoordinator] = {}
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is not ConfigEntryState.LOADED:
            continue
        typed: KrautControlConfigEntry = entry
        runtime = getattr(typed, "runtime_data", None)
        if runtime is not None:
            loaded[entry.entry_id] = runtime.coordinator
    return loaded


def _add_device_entries(
    dev: dr.BaseDeviceEntry | None,
    loaded: dict[str, KrautControlCoordinator],
    matched: set[str],
) -> None:
    if dev is not None:
        for entry_id in dev.config_entries:
            if entry_id in loaded:
                matched.add(entry_id)


def _add_area_entries(
    area_id: str,
    dev_reg: dr.DeviceRegistry,
    ent_reg: er.EntityRegistry,
    loaded: dict[str, KrautControlCoordinator],
    matched: set[str],
) -> None:
    for dev in dr.async_entries_for_area(dev_reg, area_id):
        _add_device_entries(dev, loaded, matched)
    for ent in er.async_entries_for_area(ent_reg, area_id):
        if ent.config_entry_id in loaded:
            matched.add(ent.config_entry_id)


def _add_label_entries(
    label_id: str,
    area_reg: ar.AreaRegistry,
    dev_reg: dr.DeviceRegistry,
    ent_reg: er.EntityRegistry,
    loaded: dict[str, KrautControlCoordinator],
    matched: set[str],
) -> None:
    for area in ar.async_entries_for_label(area_reg, label_id):
        _add_area_entries(area.id, dev_reg, ent_reg, loaded, matched)
    for dev in dr.async_entries_for_label(dev_reg, label_id):
        _add_device_entries(dev, loaded, matched)
    for ent in er.async_entries_for_label(ent_reg, label_id):
        if ent.config_entry_id in loaded:
            matched.add(ent.config_entry_id)


def _resolve_target_coordinators(
    hass: HomeAssistant,
    call: ServiceCall,
) -> list[KrautControlCoordinator]:
    """Resolve targeted growbox coordinators from HA service target fields."""
    loaded = _loaded_coordinators(hass)
    matched_entry_ids: set[str] = set()
    area_reg = ar.async_get(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    for dev_id in _as_str_list(call.data.get("device_id")):
        _add_device_entries(dev_reg.async_get(dev_id), loaded, matched_entry_ids)

    for ent_id in _as_str_list(call.data.get("entity_id")):
        ent = ent_reg.async_get(ent_id)
        if ent is not None and ent.config_entry_id in loaded:
            matched_entry_ids.add(ent.config_entry_id)

    for area_id in _as_str_list(call.data.get("area_id")):
        _add_area_entries(area_id, dev_reg, ent_reg, loaded, matched_entry_ids)

    for floor_id in _as_str_list(call.data.get("floor_id")):
        for area in ar.async_entries_for_floor(area_reg, floor_id):
            _add_area_entries(area.id, dev_reg, ent_reg, loaded, matched_entry_ids)

    for label_id in _as_str_list(call.data.get("label_id")):
        _add_label_entries(label_id, area_reg, dev_reg, ent_reg, loaded, matched_entry_ids)

    if not matched_entry_ids:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="no_target_growbox_found",
        )

    return [loaded[eid] for eid in sorted(matched_entry_ids)]


def _as_str_list(raw: Any) -> list[str]:
    if isinstance(raw, str):
        return [raw]
    return [str(item) for item in (raw or ())]
