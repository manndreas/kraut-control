"""Shared helpers for KrautControl Cockpit widget payload builders."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from ...const import DEFAULT_NAME, DOMAIN
from ...identifiers import entity_unique_id, friendly_entity_name
from ...models import KrautControlConfigEntry


def _loaded_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    return [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED
        and entry.disabled_by is None
        and getattr(entry, "runtime_data", None) is not None
    ]


def _resolve_entry_for_widget(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> KrautControlConfigEntry | None:
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    entity_reg = er.async_get(hass)
    if entity_id and (ent_entry := entity_reg.async_get(entity_id.strip())) is not None:
        matched = next(
            (item for item in loaded if item.entry_id == ent_entry.config_entry_id),
            None,
        )
        if matched is not None:
            return matched

    if not growbox or not growbox.strip():
        return loaded[0]

    needle = growbox.strip()
    needle_lower = needle.lower()
    needle_slug = slugify(needle)
    for entry in loaded:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        if entry.entry_id == needle or name.lower() == needle_lower or slugify(name) == needle_slug:
            return entry
    return None


def _build_entry_entity_map(
    entity_reg: er.EntityRegistry,
    entry_id: str,
) -> dict[str, str]:
    return {
        item.unique_id: item.entity_id
        for item in er.async_entries_for_config_entry(entity_reg, entry_id)
        if item.disabled_by is None
    }


def _lookup_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    entity_map: Mapping[str, str] | None = None,
) -> str | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    if entity_map is not None:
        return entity_map.get(uid)
    for item in er.async_entries_for_config_entry(entity_reg, entry_id):
        if item.unique_id == uid and item.disabled_by is None:
            return item.entity_id
    return None


def _friendly_name(hass: HomeAssistant, entity_id: str) -> str:
    return friendly_entity_name(hass, entity_id)


def _is_grow_light_dimmable(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return True when a configured grow-light entity supports dimming or steps."""
    if not entity_id:
        return False
    if entity_id.startswith("switch."):
        return False
    if entity_id.startswith(("number.", "select.")):
        return True
    if entity_id.startswith("light."):
        # Treat light.* as dimmable unless HA explicitly reports only onoff/unknown modes.
        state = hass.states.get(entity_id)
        if state is None:
            return True
        raw_modes = state.attributes.get("supported_color_modes")
        if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
            return any(mode not in ("onoff", "unknown") for mode in raw_modes)
        return True
    return False


def _format_hhmm(minutes_value: float) -> str:
    total = int(round(minutes_value)) % 1440
    return f"{total // 60:02d}:{total % 60:02d}"


def _not_found_payload(
    *,
    resolved_lang: str,
    growbox: str | None,
    dash_labels: Mapping[str, str],
    widget_labels: dict[str, str],
    extra: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    empty_msg = (
        dash_labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
        if growbox and growbox.strip()
        else dash_labels["empty_md"]
    )
    payload: dict[str, Any] = {
        "found": False,
        "language": resolved_lang,
        "empty_message": empty_msg,
        "labels": widget_labels,
    }
    if extra:
        payload.update(extra)
    return payload
