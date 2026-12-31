"""Read-only Daily Grow Digest service handler (``kraut_control.get_daily_digest``)."""

from __future__ import annotations

from typing import Final

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType
from homeassistant.util.json import JsonObjectType

from ..coercion import opt_str
from ..i18n import normalize_language, resolve_hass_language
from ..runs.digest import (
    ALL_DIGEST_SECTIONS,
    async_build_daily_digest,
    combine_daily_digests,
)
from .const import ATTR_INCLUDE_SECTIONS, ATTR_LANGUAGE
from .targeting import bounded_text, opt_str_list, resolve_target_coordinators

__all__ = [
    "GET_DAILY_DIGEST_SCHEMA",
    "_handle_get_daily_digest",
]

_MAX_LANGUAGE_LENGTH: Final = 32
_LANGUAGE_VALIDATOR: Final = bounded_text(_MAX_LANGUAGE_LENGTH, strict_str=True)


def _optional_language(value: object) -> str | None:
    """Treat ``None`` or blank strings as unset; validate non-empty values as bounded text."""
    if value is None:
        return None
    cleaned = _LANGUAGE_VALIDATOR(value).strip()
    return cleaned or None


_GET_DAILY_DIGEST_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_INCLUDE_SECTIONS): vol.All(
        cv.ensure_list,
        [vol.In(list(ALL_DIGEST_SECTIONS))],
    ),
    vol.Optional(ATTR_LANGUAGE): _optional_language,
}
GET_DAILY_DIGEST_SCHEMA: Final = vol.Schema(_GET_DAILY_DIGEST_FIELDS)


async def _handle_get_daily_digest(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Return a read-only structured and localized daily grow digest for targeted growboxes."""
    coords = resolve_target_coordinators(hass, call)
    include_sections = opt_str_list(call.data, ATTR_INCLUDE_SECTIONS)
    raw_language = call.data.get(ATTR_LANGUAGE)
    language = opt_str(raw_language) if isinstance(raw_language, str) else None

    digests: list[JsonObjectType] = [
        await async_build_daily_digest(
            hass,
            coord,
            include_sections=include_sections,
            language=language,
        )
        for coord in coords
    ]
    if len(digests) == 1:
        return digests[0]

    resolved_lang = (
        normalize_language(language) if language is not None else resolve_hass_language(hass)
    )
    return combine_daily_digests(digests, language=resolved_lang)
