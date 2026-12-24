"""Immutable Home Assistant device and entity identifier helpers (ADR-4)."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from .coercion import opt_str
from .const import CONF_RECIPE_NAME, DEFAULT_NAME, DOMAIN


def strip_actuator_role_prefix(actuator_id: str) -> str:
    """Return the underlying HA ``entity_id`` from a possibly ``role:entity_id`` actuator key."""
    if ":" in actuator_id:
        _, _, remainder = actuator_id.partition(":")
        if "." in remainder:
            return remainder
    return actuator_id


def friendly_entity_name(hass: HomeAssistant, entity_id: str) -> str:
    """Resolve a human-readable label for an entity or ``role:entity_id`` actuator key."""
    resolved = strip_actuator_role_prefix(entity_id)
    state = hass.states.get(resolved)
    if state is not None:
        friendly = state.attributes.get("friendly_name")
        if isinstance(friendly, str) and friendly.strip():
            return friendly.strip()
    reg_entry = er.async_get(hass).async_get(resolved)
    if reg_entry is not None:
        label = reg_entry.name or reg_entry.original_name
        if isinstance(label, str) and label.strip():
            return label.strip()
    return resolved


def config_entry_unique_id(name: str) -> str:
    """Normalize a growbox name into a deduplicated ConfigEntry unique_id."""
    stripped = name.strip()
    if not stripped:
        return "growbox"
    normalized = slugify(stripped)
    # HA slugify() returns "unknown" for punctuation/emoji-only input; map both to fallback.
    return "growbox" if normalized in ("", "unknown") else normalized


def growbox_device_identifier(entry_id: str) -> tuple[str, str]:
    """Return the immutable device registry identifier for a growbox ConfigEntry."""
    return (DOMAIN, entry_id)


def subentry_device_identifier(entry_id: str, subentry_id: str) -> tuple[str, str]:
    """Return the immutable device registry identifier for a modular subentry."""
    return (DOMAIN, f"{entry_id}_{subentry_id}")


def entity_unique_id(
    entry_id: str,
    entity_key: str,
    *,
    subentry_id: str | None = None,
) -> str:
    """Build an immutable entity unique_id anchored to entry/subentry IDs, never names."""
    if subentry_id is not None:
        return f"{entry_id}_{subentry_id}_{entity_key}"
    return f"{entry_id}_{entity_key}"


def entry_display_name(entry: ConfigEntry) -> str:
    """Return the growbox display name (``CONF_NAME`` > entry title > default)."""
    return opt_str(entry.data.get(CONF_NAME)) or opt_str(entry.title) or DEFAULT_NAME


def custom_recipe_label(subentry: ConfigSubentry) -> str:
    """Return display name of a custom phase recipe."""
    return str(subentry.data.get(CONF_RECIPE_NAME, subentry.title))
