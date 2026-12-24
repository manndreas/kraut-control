"""Target resolution and strict numeric validators for KrautControl service actions."""

from __future__ import annotations

from collections.abc import Mapping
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


def _opt_str(data: Mapping[str, Any], key: str, *, strip: bool = False) -> str | None:
    """Return stringified optional field value (optionally stripped) or ``None``."""
    raw = data.get(key)
    if raw is None:
        return None
    text = str(raw)
    return text.strip() if strip else text


def _opt_int(data: Mapping[str, Any], key: str) -> int | None:
    """Return ``int`` optional field value or ``None``."""
    raw = data.get(key)
    return int(raw) if raw is not None else None


def _opt_float(data: Mapping[str, Any], key: str) -> float | None:
    """Return ``float`` optional field value or ``None``."""
    raw = data.get(key)
    return float(raw) if raw is not None else None


def _opt_str_list(data: Mapping[str, Any], key: str) -> list[str] | None:
    """Return ``list[str]`` optional field value when provided as a list, else ``None``."""
    raw = data.get(key)
    return [str(item) for item in raw] if isinstance(raw, list) else None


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


def _match_target_entries(
    target_data: Mapping[str, Any],
    *,
    area_reg: ar.AreaRegistry,
    dev_reg: dr.DeviceRegistry,
    ent_reg: er.EntityRegistry,
    loaded: dict[str, KrautControlCoordinator],
) -> set[str]:
    """Resolve one HA target or exclude mapping to matching loaded config entry IDs."""
    matched: set[str] = set()
    for field in ("device_id", "entity_id", "area_id", "floor_id", "label_id"):
        for val in _as_str_list(target_data.get(field)):
            norm = val.strip().lower()
            if norm == "all":
                matched.update(loaded)
                continue
            if norm == "none":
                continue
            if field == "device_id":
                _add_device_entries(dev_reg.async_get(val), loaded, matched)
            elif field == "entity_id":
                ent = ent_reg.async_get(val)
                if ent is not None and ent.config_entry_id in loaded:
                    matched.add(ent.config_entry_id)
            elif field == "area_id":
                _add_area_entries(val, dev_reg, ent_reg, loaded, matched)
            elif field == "floor_id":
                for area in ar.async_entries_for_floor(area_reg, val):
                    _add_area_entries(area.id, dev_reg, ent_reg, loaded, matched)
            elif field == "label_id":
                _add_label_entries(val, area_reg, dev_reg, ent_reg, loaded, matched)
    return matched


def _resolve_target_coordinators(
    hass: HomeAssistant,
    call: ServiceCall,
) -> list[KrautControlCoordinator]:
    """Resolve targeted growbox coordinators from HA service target and exclude fields."""
    loaded = _loaded_coordinators(hass)
    area_reg = ar.async_get(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    matched_entry_ids = _match_target_entries(
        call.data,
        area_reg=area_reg,
        dev_reg=dev_reg,
        ent_reg=ent_reg,
        loaded=loaded,
    )

    raw_exclude = call.data.get("exclude")
    if isinstance(raw_exclude, Mapping):
        excluded_entry_ids = _match_target_entries(
            raw_exclude,
            area_reg=area_reg,
            dev_reg=dev_reg,
            ent_reg=ent_reg,
            loaded=loaded,
        )
        matched_entry_ids -= excluded_entry_ids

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
