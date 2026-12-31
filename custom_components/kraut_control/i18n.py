"""Lightweight zero-dependency JSON localization loader for KrautControl runtime strings.

Home Assistant's native ``strings.json`` / ``translations/*.json`` handles config flows,
entity names/states, services, triggers, conditions, repairs, and exceptions. This module
centralizes all remaining runtime texts (Logbook, Lovelace dashboard strategy, Setup
Advisor, and Field Guide metadata) in ``locale/<lang>.json`` and
``locale/field_guide/<lang>.json`` so Python modules never carry hardcoded ``en_*``/``de_*``
fields or inline language conditionals.
"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Final

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant

DEFAULT_LOCALE: Final = "en"
_LOCALE_DIR: Final = Path(__file__).resolve().parent / "locale"
_MISSING: Final = object()
_NON_FINITE_FALLBACK: Final = "—"
# Frontend-only card i18n sections compiled to TS modules by tools/sync_translations.py
# and never read at Python runtime (status_card & light_cycle stay loaded for backend widgets).
_JS_ONLY_CARD_SECTIONS: Final[frozenset[str]] = frozenset(
    {
        "nav_card",
        "actuators_card",
        "journal_card",
        "climate_chart",
        "phase_tip_card",
        "irrigation_card",
        "curing_card",
        "run_card",
        "overview_card",
        "camera_card",
        "settings_card",
        "activity_card",
    }
)


def _freeze_value(value: object) -> Any:
    """Recursively freeze parsed JSON containers so catalog reads are zero-copy and immutable."""
    if isinstance(value, dict):
        return MappingProxyType({k: _freeze_value(v) for k, v in value.items()})
    if isinstance(value, list):
        return tuple(_freeze_value(item) for item in value)
    return value


def _load_catalogs() -> Mapping[str, Mapping[str, Any]]:
    catalogs: dict[str, Mapping[str, Any]] = {}
    for path in sorted(_LOCALE_DIR.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            filtered = {k: v for k, v in data.items() if k not in _JS_ONLY_CARD_SECTIONS}
            code = path.stem.lower().replace("_", "-")
            catalogs[code] = _freeze_value(filtered)
    return MappingProxyType(catalogs)


# Loaded and deep-frozen once at import to avoid event-loop I/O and per-call deep copies.
_CATALOGS: Final[Mapping[str, Mapping[str, Any]]] = _load_catalogs()
SUPPORTED_LOCALES: Final[tuple[str, ...]] = (
    DEFAULT_LOCALE,
    *(code for code in sorted(_CATALOGS) if code != DEFAULT_LOCALE),
)


def available_locales() -> tuple[str, ...]:
    """Return supported runtime locale codes with ``en`` first."""
    return SUPPORTED_LOCALES


def normalize_language(language: str | None) -> str:
    """Normalize a Home Assistant language tag (e.g. ``de-AT``) to a loaded locale code."""
    if not language:
        return DEFAULT_LOCALE
    if language in _CATALOGS:
        return language
    cleaned = str(language).strip().lower().replace("_", "-")
    if cleaned in _CATALOGS:
        return cleaned
    base = cleaned.split("-", maxsplit=1)[0]
    return base if base in _CATALOGS else DEFAULT_LOCALE


def resolve_hass_language(hass: HomeAssistant | None) -> str:
    """Resolve a normalized locale code from ``hass.config.language``."""
    config: object = getattr(hass, "config", None)
    raw_language: object = getattr(config, "language", None)
    return normalize_language(raw_language if isinstance(raw_language, str) else None)


def _resolve_raw(language: str | None, key: str) -> object:
    lang = normalize_language(language)
    codes = (lang,) if lang == DEFAULT_LOCALE else (lang, DEFAULT_LOCALE)
    for code in codes:
        node: object = _CATALOGS.get(code)
        for part in key.split("."):
            if not isinstance(node, Mapping) or part not in node:
                node = _MISSING
                break
            node = node[part]
        if node is not _MISSING:
            return node
    return _MISSING


def t(language: str | None, key: str, /, **params: object) -> str:
    """Return localized string for dotted ``key`` with optional ``str.format`` parameters."""
    value = _resolve_raw(language, key)
    if not isinstance(value, str):
        raise KeyError(f"Missing i18n string key: {key}")
    return value.format(**params) if params else value


def t_or(language: str | None, key: str, default: str, /, **params: object) -> str:
    """Return localized string for dotted ``key``, or ``default`` if key does not exist."""
    value = _resolve_raw(language, key)
    text = value if isinstance(value, str) else default
    return text.format(**params) if params else text


def t_list(language: str | None, key: str) -> tuple[str, ...]:
    """Return a localized tuple of strings for dotted ``key``."""
    value = _resolve_raw(language, key)
    if not isinstance(value, tuple) or not all(isinstance(item, str) for item in value):
        raise KeyError(f"Missing i18n string list key: {key}")
    return value


def t_section(language: str | None, key: str) -> Mapping[str, Any]:
    """Return an immutable read-only localized mapping section for dotted ``key`` in O(1)."""
    value = _resolve_raw(language, key)
    if not isinstance(value, Mapping):
        raise KeyError(f"Missing i18n section key: {key}")
    return value


def _normalize_minus(text: str) -> str:
    """Replace a leading ASCII hyphen-minus with typographic minus ``−`` (U+2212)."""
    return f"−{text[1:]}" if text.startswith("-") else text


def format_number(value: float, language: str | None, *, decimals: int | None = None) -> str:
    """Format ``value`` with locale decimal mark and typographic minus, normalizing ``-0``."""
    if not math.isfinite(value):
        return _NON_FINITE_FALLBACK
    if decimals is not None:
        text = f"{value:.{decimals}f}"
        if text.startswith("-") and float(text) == 0.0:
            text = text[1:]
    else:
        rounded = round(value, 1)
        if rounded == 0.0:
            text = "0"
        else:
            text = f"{int(rounded)}" if rounded.is_integer() else f"{rounded:.1f}"
    text = _normalize_minus(text)
    sep = t(language, "format.decimal_sep")
    return text.replace(".", sep) if sep != "." else text


def format_band(
    low: float,
    high: float,
    language: str | None,
    *,
    decimals: int | None = None,
) -> str:
    """Format a localized ``low–high`` numeric corridor."""
    if not (math.isfinite(low) and math.isfinite(high)):
        return _NON_FINITE_FALLBACK
    lang = normalize_language(language)
    return (
        f"{format_number(low, lang, decimals=decimals)}–"
        f"{format_number(high, lang, decimals=decimals)}"
    )


def format_percent(
    value: float,
    language: str | None,
    *,
    decimals: int | None = None,
) -> str:
    """Format ``value`` as a localized percentage (``65%`` EN / ``65 %`` DE)."""
    if not math.isfinite(value):
        return _NON_FINITE_FALLBACK
    lang = normalize_language(language)
    return f"{format_number(value, lang, decimals=decimals)}{t(lang, 'format.percent_space')}%"


_UNIT_I18N_KEYS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "h": "format.unit_h",
        "min": "format.unit_min",
        "d": "format.unit_d",
        "s": "format.unit_s",
        "min/d": "format.unit_min_per_day",
        "s/d": "format.unit_s_per_day",
    }
)


def format_unit(
    value: float,
    unit: str | None,
    language: str | None,
    *,
    decimals: int | None = None,
) -> str:
    """Format ``value`` with an optional localized unit suffix."""
    if not math.isfinite(value):
        return _NON_FINITE_FALLBACK
    lang = normalize_language(language)
    if not unit:
        return format_number(value, lang, decimals=decimals)
    if unit == "%":
        return format_percent(value, lang, decimals=decimals)
    num_str = (
        format_int(value, lang) if decimals == 0 else format_number(value, lang, decimals=decimals)
    )
    unit_key = _UNIT_I18N_KEYS.get(unit)
    localized_unit = t(lang, unit_key) if unit_key is not None else unit
    sep = t(lang, "format.percent_space") or " "
    return f"{num_str}{sep}{localized_unit}"


def format_int(value: float | int, language: str | None) -> str:
    """Format a rounded integer with locale thousands separator and typographic minus."""
    if not math.isfinite(value):
        return _NON_FINITE_FALLBACK
    grouped = _normalize_minus(f"{round(value):,}")
    sep = t(language, "format.thousands_sep")
    return grouped.replace(",", sep) if sep != "," else grouped
