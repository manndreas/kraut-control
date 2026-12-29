"""Target resolution and strict numeric validators for KrautControl service actions."""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from typing import Final

import probatio as vol
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.target import TargetSelection, async_extract_referenced_entity_ids

from ..const import DOMAIN
from ..coordinator import KrautControlCoordinator
from ..models import KrautControlRuntimeData

__all__ = [
    "_as_str_list",
    "_bounded_text",
    "_loaded_coordinators",
    "_match_target_entries",
    "_opt_float",
    "_opt_int",
    "_opt_str",
    "_opt_str_list",
    "_resolve_target_coordinators",
    "_strict_float",
    "_strict_int",
]

_SINGLE_LINE_CONTROL_RE: Final = re.compile(r"[\x00-\x1f\x7f]")
_MULTILINE_CONTROL_RE: Final = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _bounded_text(
    max_length: int,
    *,
    allow_newlines: bool = False,
    strict_str: bool = False,
) -> Callable[[object], str]:
    """Validate bounded text length and forbid unsafe ASCII control characters."""
    pattern = _MULTILINE_CONTROL_RE if allow_newlines else _SINGLE_LINE_CONTROL_RE

    def _validate(value: object) -> str:
        if strict_str:
            if not isinstance(value, str):
                raise vol.Invalid("Expected a string value")
            text = value
        else:
            text = cv.string(value)
        if len(text) > max_length:
            raise vol.Invalid(f"Text exceeds maximum length of {max_length} characters")
        if pattern.search(text) is not None:
            raise vol.Invalid("Text must not contain control characters")
        return text

    return _validate


_TARGET_FIELDS: Final[tuple[str, ...]] = (
    "device_id",
    "entity_id",
    "area_id",
    "floor_id",
    "label_id",
)


def _strict_int(value: object) -> int:
    """Coerce non-boolean integral values to ``int`` without truncating fractions."""
    if isinstance(value, bool):
        raise vol.Invalid("Boolean value is not a valid integer")
    if isinstance(value, int):
        return int(value)
    if isinstance(value, float):
        # Accept whole finite floats (e.g. 3.0 from HA NumberSelector) without truncating 3.7.
        if not math.isfinite(value) or not value.is_integer():
            raise vol.Invalid("Expected an integer value")
        return int(value)
    if isinstance(value, str):
        try:
            return int(value.strip())
        except (OverflowError, ValueError, TypeError) as err:
            raise vol.Invalid("Expected an integer value") from err
    raise vol.Invalid("Expected an integer value")


def _strict_float(value: object) -> float:
    """Coerce non-boolean finite numeric values to ``float``, normalizing ``-0.0``."""
    if isinstance(value, bool):
        raise vol.Invalid("Boolean value is not a valid number")
    if not isinstance(value, (int, float, str)):
        raise vol.Invalid("Expected a finite number")
    try:
        result = float(value.strip()) if isinstance(value, str) else float(value)
    except (OverflowError, ValueError, TypeError) as err:
        raise vol.Invalid("Expected a finite number") from err
    if not math.isfinite(result):
        raise vol.Invalid("Non-finite number is not allowed")
    # Normalize IEEE-754 -0.0 to +0.0 so downstream JSON/YAML payloads never emit -0.0.
    return 0.0 if result == 0.0 else result


def _opt_str(data: Mapping[str, object], key: str, *, strip: bool = False) -> str | None:
    """Return stringified optional field value (optionally stripped) or ``None``."""
    raw = data.get(key)
    if raw is None:
        return None
    text = str(raw)
    return text.strip() if strip else text


def _opt_int(data: Mapping[str, object], key: str) -> int | None:
    """Return strictly validated ``int`` optional field value or ``None``."""
    raw = data.get(key)
    return _strict_int(raw) if raw is not None else None


def _opt_float(data: Mapping[str, object], key: str) -> float | None:
    """Return strictly validated finite ``float`` optional field value or ``None``."""
    raw = data.get(key)
    return _strict_float(raw) if raw is not None else None


def _opt_str_list(data: Mapping[str, object], key: str) -> list[str] | None:
    """Return ``list[str]`` when ``key`` holds a non-string sequence, skipping ``None`` items."""
    raw = data.get(key)
    if not isinstance(raw, Sequence) or isinstance(raw, (str, bytes, bytearray, memoryview)):
        return None
    return [str(item) for item in raw if item is not None]


def _as_str_list(raw: object) -> list[str]:
    """Coerce a target scalar or iterable to stripped non-empty strings."""
    if isinstance(raw, str):
        stripped = raw.strip()
        return [stripped] if stripped else []
    if isinstance(raw, (bytes, bytearray, memoryview, Mapping)) or not isinstance(raw, Iterable):
        return []
    result: list[str] = []
    for item in raw:
        if item is None:
            continue
        if cleaned := str(item).strip():
            result.append(cleaned)
    return result


def _loaded_coordinators(hass: HomeAssistant) -> dict[str, KrautControlCoordinator]:
    """Return active, non-unloading coordinators keyed by loaded config entry ID."""
    loaded: dict[str, KrautControlCoordinator] = {}
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is not ConfigEntryState.LOADED:
            continue
        runtime: object = getattr(entry, "runtime_data", None)
        if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
            continue
        loaded[entry.entry_id] = runtime.coordinator
    return loaded


def _add_device_entries(
    dev: dr.BaseDeviceEntry | None,
    loaded: Mapping[str, KrautControlCoordinator],
    matched: set[str],
) -> None:
    """Add the loaded KrautControl config entry owning ``dev``, if any."""
    if dev is not None and dev.config_entry_id in loaded:
        matched.add(dev.config_entry_id)


def _add_entity_entry(
    ent: er.RegistryEntry | None,
    loaded: Mapping[str, KrautControlCoordinator],
    matched: set[str],
) -> None:
    """Add the loaded KrautControl config entry owning ``ent``, if any."""
    if ent is not None and ent.config_entry_id is not None and ent.config_entry_id in loaded:
        matched.add(ent.config_entry_id)


def _match_target_entries(
    hass: HomeAssistant,
    target_data: Mapping[str, object],
    *,
    dev_reg: dr.DeviceRegistry,
    ent_reg: er.EntityRegistry,
    loaded: Mapping[str, KrautControlCoordinator],
) -> set[str]:
    """Resolve one HA target or exclude mapping to matching loaded config entry IDs."""
    # Pre-pass handles case-insensitive 'all'/'none' sentinels and whitespace across every
    # target field before delegating device/area/floor/label/group expansion to HA Core.
    cleaned_target: dict[str, list[str]] = {}
    for field in _TARGET_FIELDS:
        values: list[str] = []
        for val in _as_str_list(target_data.get(field)):
            norm = val.lower()
            if norm == "all":
                return set(loaded)
            if norm == "none":
                continue
            values.append(val)
        if values:
            cleaned_target[field] = values

    if not cleaned_target:
        return set()

    selected = async_extract_referenced_entity_ids(
        hass,
        TargetSelection(cleaned_target),
        primary_entities_only=False,
    )
    matched: set[str] = set()
    for device_id in selected.referenced_devices:
        _add_device_entries(dev_reg.async_get(device_id), loaded, matched)
    for entity_id in selected.referenced | selected.indirectly_referenced:
        _add_entity_entry(ent_reg.async_get(entity_id), loaded, matched)
    return matched


def _resolve_target_coordinators(
    hass: HomeAssistant,
    call: ServiceCall,
) -> list[KrautControlCoordinator]:
    """Resolve targeted growbox coordinators from HA service target and exclude fields."""
    loaded = _loaded_coordinators(hass)
    if not loaded:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="no_target_growbox_found",
        )

    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    matched_entry_ids = _match_target_entries(
        hass,
        call.data,
        dev_reg=dev_reg,
        ent_reg=ent_reg,
        loaded=loaded,
    )

    raw_exclude: object = call.data.get("exclude")
    if matched_entry_ids and isinstance(raw_exclude, Mapping):
        excluded_entry_ids = _match_target_entries(
            hass,
            raw_exclude,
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
