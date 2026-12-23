"""Shared Lung-Room sibling discovery.

Growboxes that bind the same physical room share one Lung-Room subentry configuration.
Repairs, coordinator settings sync and flows all resolve "who shares my room" here.
"""

from __future__ import annotations

from collections.abc import Collection, Iterator

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.util import slugify

from .coercion import opt_str
from .const import CONF_ROOM_NAME, DOMAIN, SUBENTRY_TYPE_LUNG_ROOM


def lung_room_key(subentry: ConfigSubentry) -> str:
    """Return the normalized shared-room key of a Lung-Room subentry."""
    raw_name = opt_str(subentry.data.get(CONF_ROOM_NAME)) or opt_str(subentry.title)
    if raw_name is not None:
        normalized = slugify(raw_name)
        # HA slugify() yields "unknown" for emoji/punctuation-only names; fall back to the
        # immutable subentry_id so unrelated rooms never collide on a shared fallback key.
        if normalized and (normalized != "unknown" or raw_name.casefold() == "unknown"):
            return normalized
    return subentry.subentry_id


def iter_lung_room_siblings(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str,
    room_keys: Collection[str] | None = None,
) -> Iterator[tuple[ConfigEntry, ConfigSubentry]]:
    """Yield Lung-Room subentries of other growboxes, optionally limited to ``room_keys``."""
    for other_entry in hass.config_entries.async_entries(DOMAIN):
        if other_entry.entry_id == exclude_entry_id:
            continue
        for other_sub in list(other_entry.subentries.values()):
            if other_sub.subentry_type != SUBENTRY_TYPE_LUNG_ROOM:
                continue
            if room_keys is not None and lung_room_key(other_sub) not in room_keys:
                continue
            yield other_entry, other_sub
