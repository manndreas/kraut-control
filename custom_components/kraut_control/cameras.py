"""Multi-camera configuration normalization and display helpers (#24)."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.util import slugify

from .const import (
    CONF_TENT_CAMERA,
    CONF_TENT_CAMERAS,
    MAX_CAMERA_LABEL_LENGTH,
    MAX_TENT_CAMERAS,
)
from .identifiers import friendly_entity_name

_VALID_CAMERA_PREFIXES = ("camera.", "image.")


@dataclass(frozen=True, slots=True)
class ConfiguredCamera:
    """Normalized camera or image entity configured for a growbox."""

    entity_id: str
    label: str | None
    slug: str
    is_primary: bool


def camera_slug(entity_id: str) -> str:
    """Return a deterministic, filename-safe slug unique per HA entity ID."""
    return slugify(entity_id) or "camera"


def _clean_camera_entity_id(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or not cleaned.startswith(_VALID_CAMERA_PREFIXES):
        return None
    # Require a non-empty object_id after the domain dot.
    parts = cleaned.split(".", 1)
    if len(parts) != 2 or not parts[1].strip():
        return None
    return cleaned


def _clean_camera_label(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = " ".join(raw.split())[:MAX_CAMERA_LABEL_LENGTH].strip()
    return cleaned or None


def normalize_tent_cameras(
    raw_cameras: Any,
    *,
    fallback_camera: Any = None,
) -> list[dict[str, str]]:
    """Normalize ordered ``tent_cameras`` option entries (max 4, deduplicated).

    Falls back to ``fallback_camera`` (legacy ``CONF_TENT_CAMERA``) when ``raw_cameras``
    is empty or invalid so pre-v8 config entries stay seamlessly compatible.
    """
    result: list[dict[str, str]] = []
    seen: set[str] = set()

    if isinstance(raw_cameras, (list, tuple)):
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

    if not result:
        fallback_eid = _clean_camera_entity_id(fallback_camera)
        if fallback_eid is not None:
            result.append({"entity_id": fallback_eid})

    return result


def resolve_configured_cameras(options: Mapping[str, Any]) -> tuple[ConfiguredCamera, ...]:
    """Return the ordered configured cameras for a growbox (index 0 is primary)."""
    normalized = normalize_tent_cameras(
        options.get(CONF_TENT_CAMERAS),
        fallback_camera=options.get(CONF_TENT_CAMERA),
    )
    return tuple(
        ConfiguredCamera(
            entity_id=item["entity_id"],
            label=item.get("label"),
            slug=camera_slug(item["entity_id"]),
            is_primary=(idx == 0),
        )
        for idx, item in enumerate(normalized)
    )


def primary_camera_entity_id(options: Mapping[str, Any]) -> str | None:
    """Return the primary tent camera entity ID, or ``None`` when no camera is configured."""
    cameras = resolve_configured_cameras(options)
    return cameras[0].entity_id if cameras else None


def camera_display_label(hass: HomeAssistant | None, cam: ConfiguredCamera) -> str:
    """Return user-visible label for ``cam`` (explicit label, HA friendly name, or entity ID)."""
    if cam.label:
        return cam.label
    if hass is not None:
        return friendly_entity_name(hass, cam.entity_id)
    return cam.entity_id
