"""Shared Lung-Room sibling discovery.

Growboxes that bind the same physical room share one Lung-Room subentry configuration.
Repairs, coordinator settings sync and flows all resolve "who shares my room" here.
"""

from __future__ import annotations

from collections.abc import Collection, Iterator, Mapping
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.util import slugify

from .coercion import opt_str
from .const import CONF_ROOM_NAME, DOMAIN, SUBENTRY_TYPE_LUNG_ROOM

__all__ = [
    "iter_lung_room_siblings",
    "lung_room_key",
    "normalize_lung_room_name",
]


def normalize_lung_room_name(raw_name: object) -> str | None:
    """Normalize a Lung-Room name to its shared-room key, or ``None`` for fallback-only names."""
    cleaned = opt_str(raw_name)
    if cleaned is None:
        return None
    normalized = slugify(cleaned)
    # HA slugify() yields "unknown" when no slug characters exist (e.g. emoji/punctuation);
    # probe with a suffix so real names like "Unknown", "Unknown!", or "Ünknown" keep "unknown".
    if not normalized or (normalized == "unknown" and slugify(f"{cleaned}_x") == "x"):
        return None
    return normalized


def lung_room_key(subentry: ConfigSubentry) -> str:
    """Return the normalized shared-room key of a Lung-Room subentry.

    Precedence: non-blank ``CONF_ROOM_NAME`` > non-blank ``subentry.title`` > ``subentry.subentry_id``.
    """
    # Resolve the explicit room name before normalizing so an emoji/punctuation-only
    # CONF_ROOM_NAME falls back to subentry_id rather than collapsing onto a generic title.
    raw_name = opt_str(subentry.data.get(CONF_ROOM_NAME)) or opt_str(subentry.title)
    return normalize_lung_room_name(raw_name) or subentry.subentry_id


def _normalize_filter_collection[T](
    values: Collection[T] | None,
    *,
    param_name: str,
) -> frozenset[T] | None:
    """Validate and freeze an optional collection filter, rejecting bare string/bytes values."""
    if values is None:
        return None
    if isinstance(values, (str, bytes, bytearray)):
        msg = f"{param_name} must be a collection of values, not {type(values).__name__}"
        raise TypeError(msg)
    return frozenset(values)


def _iter_lung_room_siblings(
    hass: HomeAssistant,
    *,
    excluded_id: str | None,
    allowed_keys: frozenset[str] | None,
    allowed_states: frozenset[ConfigEntryState] | None,
) -> Iterator[tuple[ConfigEntry[Any], ConfigSubentry]]:
    """Yield matching Lung-Room sibling subentries sorted by ``(entry_id, subentry_id)``."""
    entries = sorted(
        hass.config_entries.async_entries(DOMAIN),
        key=lambda entry: entry.entry_id,
    )
    for other_entry in entries:
        if excluded_id is not None and other_entry.entry_id == excluded_id:
            continue
        if allowed_states is not None and other_entry.state not in allowed_states:
            continue
        raw_subentries = getattr(other_entry, "subentries", None)
        if not isinstance(raw_subentries, Mapping):
            continue
        # Snapshot and sort before yielding so caller subentry updates cannot invalidate iteration.
        lung_subs = sorted(
            (
                sub
                for sub in raw_subentries.values()
                if isinstance(sub, ConfigSubentry) and sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
            ),
            key=lambda sub: sub.subentry_id,
        )
        for other_sub in lung_subs:
            if allowed_keys is not None and lung_room_key(other_sub) not in allowed_keys:
                continue
            yield other_entry, other_sub


def iter_lung_room_siblings(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str | None = None,
    room_keys: Collection[str] | None = None,
    allowed_states: Collection[ConfigEntryState] | None = None,
) -> Iterator[tuple[ConfigEntry[Any], ConfigSubentry]]:
    """Yield Lung-Room subentries of other growboxes in deterministic ID order.

    Optionally filters by ``exclude_entry_id``, exact ``room_keys``, and ``allowed_states``.
    """
    allowed_keys = _normalize_filter_collection(room_keys, param_name="room_keys")
    allowed_state_set = _normalize_filter_collection(
        allowed_states,
        param_name="allowed_states",
    )
    if (allowed_keys is not None and not allowed_keys) or (
        allowed_state_set is not None and not allowed_state_set
    ):
        return iter(())
    return _iter_lung_room_siblings(
        hass,
        excluded_id=opt_str(exclude_entry_id),
        allowed_keys=allowed_keys,
        allowed_states=allowed_state_set,
    )
