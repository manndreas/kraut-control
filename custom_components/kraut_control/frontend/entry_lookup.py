"""Canonical config-entry resolution helpers shared across dashboards, widgets, and views."""

from __future__ import annotations

from collections.abc import Sequence

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from ..coercion import opt_str
from ..const import DOMAIN
from ..identifiers import entry_display_name
from ..models import KrautControlConfigEntry, KrautControlRuntimeData

__all__ = [
    "_loaded_entries",
    "_lookup_registry_entry",
    "_match_entry_by_growbox",
    "_meaningful_slug",
    "_resolve_entry_by_entity_id",
    "_resolve_entry_for_widget",
    "_resolve_entry_in_list",
    "loaded_entries",
    "resolve_entry_for_widget",
    "resolve_entry_in_list",
]


def _loaded_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    """Return active, non-disabled, non-unloading loaded KrautControl config entries."""
    loaded: list[KrautControlConfigEntry] = []
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is not ConfigEntryState.LOADED or entry.disabled_by is not None:
            continue
        # Exclude entries with missing/foreign runtime_data or teardown in progress.
        runtime: object = getattr(entry, "runtime_data", None)
        if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
            continue
        loaded.append(entry)
    return loaded


def _meaningful_slug(text: str) -> str | None:
    """Return HA ``slugify(text)`` or ``None`` when HA fell back to its ``"unknown"`` sentinel."""
    normalized = slugify(text)
    # HA slugify() returns "unknown" for punctuation/emoji-only text; probe with a suffix so a
    # real tent named "Unknown" matches while "!!!" never hijacks "Unknown" or "🌱".
    if not normalized or (normalized == "unknown" and slugify(f"{text}_x") == "x"):
        return None
    return normalized


def _lookup_registry_entry(
    entity_reg: er.EntityRegistry,
    entity_id: str,
) -> er.RegistryEntry | None:
    """Look up an entity registry entry, falling back to lowercase for HA entity IDs."""
    ent = entity_reg.async_get(entity_id)
    if ent is None and (lowered := entity_id.lower()) != entity_id:
        ent = entity_reg.async_get(lowered)
    return ent


def _resolve_entry_by_entity_id(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    entity_id: str | None,
    entity_reg: er.EntityRegistry | None,
) -> KrautControlConfigEntry | None:
    """Resolve a loaded growbox entry from an entity ID via the HA entity registry."""
    clean_eid = opt_str(entity_id)
    if clean_eid is None or entity_reg is None:
        return None
    ent_entry = _lookup_registry_entry(entity_reg, clean_eid)
    if ent_entry is None:
        return None
    return next(
        (item for item in loaded if item.entry_id == ent_entry.config_entry_id),
        None,
    )


def _match_entry_by_growbox(
    loaded: Sequence[KrautControlConfigEntry],
    needle: str,
) -> KrautControlConfigEntry | None:
    """Match a growbox entry by exact ``entry_id``, case-insensitive name, then slug."""
    # Strict precedence prevents similar names (e.g. "Tent-1" vs "Tent 1") from hijacking cards.
    for entry in loaded:
        if entry.entry_id == needle:
            return entry
    needle_fold = needle.casefold()
    for entry in loaded:
        if entry_display_name(entry).casefold() == needle_fold:
            return entry
    needle_slug = _meaningful_slug(needle)
    if needle_slug is not None:
        for entry in loaded:
            if _meaningful_slug(entry_display_name(entry)) == needle_slug:
                return entry
    return None


def _resolve_entry_in_list(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    entity_reg: er.EntityRegistry | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve one growbox entry from a pre-fetched ``loaded`` sequence."""
    if not loaded:
        return None
    if entry_id is not None:
        # Fail closed on explicit blank entry_id so HTTP views/widgets never fall back to loaded[0].
        clean_entry_id = opt_str(entry_id)
        if clean_entry_id is None:
            return None
        return next((item for item in loaded if item.entry_id == clean_entry_id), None)
    if (
        matched := _resolve_entry_by_entity_id(
            loaded,
            entity_id=entity_id,
            entity_reg=entity_reg,
        )
    ) is not None:
        return matched
    if (needle := opt_str(growbox)) is None:
        return loaded[0]
    return _match_entry_by_growbox(loaded, needle)


def _resolve_entry_for_widget(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve one loaded growbox entry by ``entry_id``, ``entity_id``, ``growbox``, or default."""
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    clean_entity_id = opt_str(entity_id)
    entity_reg = er.async_get(hass) if entry_id is None and clean_entity_id is not None else None
    return _resolve_entry_in_list(
        loaded,
        entry_id=entry_id,
        growbox=growbox,
        entity_id=clean_entity_id,
        entity_reg=entity_reg,
    )


loaded_entries = _loaded_entries
resolve_entry_in_list = _resolve_entry_in_list
resolve_entry_for_widget = _resolve_entry_for_widget
