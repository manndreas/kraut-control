"""Immutable Home Assistant device and entity identifier helpers (ADR-4)."""

from __future__ import annotations

import re
from typing import Final

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from .coercion import opt_str
from .const import CONF_RECIPE_NAME, DEFAULT_NAME, DOMAIN

_FALLBACK_UNIQUE_ID: Final = "growbox"
# Match ``role:domain.object_id`` keys (non-dotted role prefix + two-part HA entity_id).
_ROLE_PREFIXED_ENTITY_RE: Final = re.compile(r"\A[^.\s:/]+:([^.\s:/]+\.[^.\s:/]+)\Z")


def _require_identifier_part(name: str, value: str) -> str:
    """Validate that an immutable identifier component is non-empty without mutating it."""
    if not value.strip():
        msg = f"{name} must be a non-empty string"
        raise ValueError(msg)
    return value


def strip_actuator_role_prefix(actuator_id: str) -> str:
    """Return the underlying HA ``entity_id`` from a possibly ``role:entity_id`` actuator key."""
    if match := _ROLE_PREFIXED_ENTITY_RE.match(actuator_id):
        return match.group(1)
    return actuator_id


def friendly_entity_name(hass: HomeAssistant, entity_id: str) -> str:
    """Resolve a human-readable label for an entity or ``role:entity_id`` actuator key."""
    resolved = strip_actuator_role_prefix(entity_id.strip())
    if not resolved:
        return ""
    state = hass.states.get(resolved)
    if state is not None and (friendly := opt_str(state.attributes.get("friendly_name"))):
        return friendly
    reg_entry = er.async_get(hass).async_get(resolved)
    if reg_entry is not None and (
        label := opt_str(reg_entry.name) or opt_str(reg_entry.original_name)
    ):
        return label
    return resolved


def config_entry_unique_id(name: str) -> str:
    """Normalize a growbox name into a deduplicated ConfigEntry unique_id."""
    stripped = name.strip()
    if not stripped:
        return _FALLBACK_UNIQUE_ID
    normalized = slugify(stripped)
    # HA slugify() returns "unknown" when no slug characters exist (e.g. emoji/punctuation);
    # probe with a suffix so a real name like "Unknown" does not collide with "growbox".
    if not normalized or (normalized == "unknown" and slugify(f"{stripped}_x") == "x"):
        return _FALLBACK_UNIQUE_ID
    return normalized


def growbox_device_identifier(entry_id: str) -> tuple[str, str]:
    """Return the immutable device registry identifier for a growbox ConfigEntry."""
    return (DOMAIN, _require_identifier_part("entry_id", entry_id))


def subentry_device_identifier(entry_id: str, subentry_id: str) -> tuple[str, str]:
    """Return the immutable device registry identifier for a modular subentry."""
    eid = _require_identifier_part("entry_id", entry_id)
    sid = _require_identifier_part("subentry_id", subentry_id)
    return (DOMAIN, f"{eid}_{sid}")


def entity_unique_id(
    entry_id: str,
    entity_key: str,
    *,
    subentry_id: str | None = None,
) -> str:
    """Build an immutable entity unique_id anchored to entry/subentry IDs, never names."""
    eid = _require_identifier_part("entry_id", entry_id)
    key = _require_identifier_part("entity_key", entity_key)
    if subentry_id is not None:
        sid = _require_identifier_part("subentry_id", subentry_id)
        return f"{eid}_{sid}_{key}"
    return f"{eid}_{key}"


def entry_display_name(entry: ConfigEntry) -> str:
    """Return the growbox display name (``CONF_NAME`` > entry title > default)."""
    return opt_str(entry.data.get(CONF_NAME)) or opt_str(entry.title) or DEFAULT_NAME


def custom_recipe_label(subentry: ConfigSubentry) -> str:
    """Return the custom phase recipe display name (``CONF_RECIPE_NAME`` > title > subentry ID)."""
    return (
        opt_str(subentry.data.get(CONF_RECIPE_NAME))
        or opt_str(subentry.title)
        or subentry.subentry_id
    )
