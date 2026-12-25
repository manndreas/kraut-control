"""Multi-camera configuration normalization and display helpers."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final

from homeassistant.core import HomeAssistant, valid_entity_id
from homeassistant.util import slugify

from .coercion import opt_str
from .const import (
    CONF_TENT_CAMERAS,
    MAX_CAMERA_LABEL_LENGTH,
    MAX_TENT_CAMERAS,
)
from .identifiers import friendly_entity_name

_VALID_CAMERA_PREFIXES: Final[tuple[str, ...]] = ("camera.", "image.")
_FALLBACK_CAMERA_SLUG: Final = "camera"


@dataclass(frozen=True, slots=True)
class ConfiguredCamera:
    """Normalized camera or image entity configured for a growbox."""

    entity_id: str
    label: str | None
    slug: str
    is_primary: bool


def camera_slug(entity_id: str) -> str:
    """Return a deterministic, filename-safe slug unique per camera/image entity ID."""
    stripped = entity_id.strip()
    if not stripped:
        return _FALLBACK_CAMERA_SLUG
    normalized = slugify(stripped)
    # HA slugify() returns "unknown" when no slug characters exist (e.g. emoji/punctuation);
    # probe with a suffix so a literal "unknown" does not collapse to the fallback.
    if not normalized or (normalized == "unknown" and slugify(f"{stripped}_x") == "x"):
        return _FALLBACK_CAMERA_SLUG
    return normalized


def _clean_camera_entity_id(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    stripped = raw.strip()
    # Reject non-ASCII before lowercasing so Unicode digits or Kelvin sign cannot pass or collide.
    if not stripped.isascii():
        return None
    cleaned = stripped.lower()
    if not cleaned.startswith(_VALID_CAMERA_PREFIXES) or not valid_entity_id(cleaned):
        return None
    return cleaned


def _clean_camera_label(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = " ".join(raw.split())[:MAX_CAMERA_LABEL_LENGTH].strip()
    return cleaned or None


def normalize_tent_cameras(raw_cameras: object) -> list[dict[str, str]]:
    """Normalize ordered ``tent_cameras`` option entries (max 4, deduplicated)."""
    if not isinstance(raw_cameras, (list, tuple)):
        return []

    result: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw_cameras:
        if len(result) >= MAX_TENT_CAMERAS:
            break
        if isinstance(item, Mapping):
            eid = _clean_camera_entity_id(item.get("entity_id"))
            label = _clean_camera_label(item.get("label"))
        else:
            eid = _clean_camera_entity_id(item)
            label = None
        if eid is None or eid in seen:
            continue
        seen.add(eid)
        entry_dict: dict[str, str] = {"entity_id": eid}
        if label is not None:
            entry_dict["label"] = label
        result.append(entry_dict)

    return result


def resolve_configured_cameras(options: Mapping[str, object]) -> tuple[ConfiguredCamera, ...]:
    """Return the ordered configured cameras for a growbox (index 0 is primary)."""
    normalized = normalize_tent_cameras(options.get(CONF_TENT_CAMERAS))
    return tuple(
        ConfiguredCamera(
            entity_id=item["entity_id"],
            label=item.get("label"),
            slug=camera_slug(item["entity_id"]),
            is_primary=(idx == 0),
        )
        for idx, item in enumerate(normalized)
    )


def primary_camera_entity_id(options: Mapping[str, object]) -> str | None:
    """Return the primary tent camera entity ID, or ``None`` when no camera is configured."""
    cameras = resolve_configured_cameras(options)
    return cameras[0].entity_id if cameras else None


def camera_display_label(hass: HomeAssistant | None, cam: ConfiguredCamera) -> str:
    """Return user-visible label for ``cam`` (explicit label, HA friendly name, or entity ID)."""
    if label := opt_str(cam.label):
        return label
    if hass is not None:
        return friendly_entity_name(hass, cam.entity_id)
    return cam.entity_id
