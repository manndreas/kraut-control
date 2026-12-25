"""Unit tests for multi-camera configuration normalization and display helpers."""

from __future__ import annotations

from types import MappingProxyType

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.cameras import (
    ConfiguredCamera,
    camera_display_label,
    camera_slug,
    normalize_tent_cameras,
    primary_camera_entity_id,
    resolve_configured_cameras,
)
from custom_components.kraut_control.const import (
    CONF_TENT_CAMERAS,
    MAX_CAMERA_LABEL_LENGTH,
    MAX_TENT_CAMERAS,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("camera.top", "camera_top"),
        ("image.top", "image_top"),
        ("camera.tent_1", "camera_tent_1"),
        ("image.side_canopy", "image_side_canopy"),
        ("camera.unknown", "camera_unknown"),
        ("image.unknown", "image_unknown"),
        ("  camera.top  ", "camera_top"),
        ("", "camera"),
        ("   ", "camera"),
        ("\t\n", "camera"),
        ("???", "camera"),
        ("...", "camera"),
        ("___", "camera"),
        ("📷", "camera"),
        ("\u200b", "camera"),
        ("unknown", "unknown"),
        ("Unknown", "unknown"),
        ("  unknown!  ", "unknown"),
    ],
)
def test_camera_slug_normalization(raw: str, expected: str) -> None:
    """Keep valid entity slugs stable and separate literal 'unknown' from empty-slug fallbacks."""
    assert camera_slug(raw) == expected


@pytest.mark.parametrize(
    "invalid_entry",
    [
        None,
        True,
        False,
        123,
        3.14,
        "",
        "   ",
        "sensor.temperature",
        "light.grow_light",
        "camera_no_dot",
        "camera.",
        "image.",
        "camera.   ",
        "camera. one",
        "camera.a b",
        "camera.a\nb",
        "camera.a-b",
        "camera.a/b",
        "camera.a.b",
        "camera.???",
        "camera.a__b",
        "camera._lead",
        "camera.trail_",
        "camera.ä",
        "camera.٢",
        "camera.\u212a",
        ["camera.nested"],
        {"entity_id": None},
        {"entity_id": True},
        {"entity_id": 42},
        {"entity_id": "camera."},
        {"entity_id": "camera.a-b"},
        {},
    ],
)
def test_normalize_tent_cameras_rejects_invalid_entries(invalid_entry: object) -> None:
    """Drop corrupt, non-camera, non-ASCII, and malformed HA entity IDs."""
    assert normalize_tent_cameras([invalid_entry]) == []


@pytest.mark.parametrize(
    "corrupt_container",
    [
        None,
        "",
        "camera.one",
        123,
        True,
        False,
        {"entity_id": "camera.one"},
        {"camera.one"},
    ],
)
def test_normalize_tent_cameras_rejects_non_sequence_containers(
    corrupt_container: object,
) -> None:
    """Return an empty list when the stored option value is not a list or tuple."""
    assert normalize_tent_cameras(corrupt_container) == []


def test_normalize_tent_cameras_case_deduplication_and_cap() -> None:
    """Canonicalize case/whitespace, deduplicate first-seen, and enforce MAX_TENT_CAMERAS."""
    raw = (
        None,
        "sensor.ignored",
        MappingProxyType({"entity_id": "  CAMERA.One  ", "label": "Primary Top"}),
        {"entity_id": "camera.one", "label": "Duplicate Lower"},
        "CAMERA.ONE",
        {"entity_id": "Image.Side_2", "label": "Side"},
        "camera.three",
        "camera.a-invalid",
        "image.four",
        "camera.five_overflow",
    )

    normalized = normalize_tent_cameras(raw)

    assert len(normalized) == MAX_TENT_CAMERAS
    assert normalized == [
        {"entity_id": "camera.one", "label": "Primary Top"},
        {"entity_id": "image.side_2", "label": "Side"},
        {"entity_id": "camera.three"},
        {"entity_id": "image.four"},
    ]


def test_normalize_tent_cameras_label_cleaning_and_truncation() -> None:
    """Collapse label whitespace, strip trailing spaces after truncation, and omit empty labels."""
    exact_max = "x" * MAX_CAMERA_LABEL_LENGTH
    boundary_space = "a" * (MAX_CAMERA_LABEL_LENGTH - 1) + "   trailing"

    normalized = normalize_tent_cameras(
        [
            {"entity_id": "camera.one", "label": "  Top   View\t\nCam  "},
            {"entity_id": "camera.two", "label": exact_max},
            {"entity_id": "camera.three", "label": boundary_space},
            {"entity_id": "camera.four", "label": "   \t\n  "},
        ]
    )
    assert normalized == [
        {"entity_id": "camera.one", "label": "Top View Cam"},
        {"entity_id": "camera.two", "label": exact_max},
        {"entity_id": "camera.three", "label": "a" * (MAX_CAMERA_LABEL_LENGTH - 1)},
        {"entity_id": "camera.four"},
    ]

    non_str_labels = normalize_tent_cameras(
        [
            {"entity_id": "camera.a", "label": None},
            {"entity_id": "camera.b", "label": 42},
            {"entity_id": "camera.c", "label": True},
            {"entity_id": "camera.d", "label": ["Top"]},
        ]
    )
    assert non_str_labels == [
        {"entity_id": "camera.a"},
        {"entity_id": "camera.b"},
        {"entity_id": "camera.c"},
        {"entity_id": "camera.d"},
    ]


def test_resolve_configured_cameras_and_primary() -> None:
    """Resolve immutable camera models with unique slugs and primary designation on index 0."""
    assert resolve_configured_cameras({}) == ()
    assert primary_camera_entity_id({}) is None
    assert resolve_configured_cameras({CONF_TENT_CAMERAS: "corrupt"}) == ()
    assert primary_camera_entity_id({CONF_TENT_CAMERAS: None}) is None

    options = MappingProxyType(
        {
            CONF_TENT_CAMERAS: [
                {"entity_id": "Camera.Top", "label": "Canopy"},
                {"entity_id": "Image.Top"},
            ]
        }
    )
    resolved = resolve_configured_cameras(options)

    assert resolved == (
        ConfiguredCamera(
            entity_id="camera.top",
            label="Canopy",
            slug="camera_top",
            is_primary=True,
        ),
        ConfiguredCamera(
            entity_id="image.top",
            label=None,
            slug="image_top",
            is_primary=False,
        ),
    )
    assert len({cam.slug for cam in resolved}) == len(resolved)
    assert primary_camera_entity_id(options) == "camera.top"


def test_camera_display_label_precedence(hass: HomeAssistant) -> None:
    """Prefer explicit label over HA friendly name/registry name over raw entity ID."""
    hass.states.async_set("camera.top", "idle", {"friendly_name": "State Friendly Top"})

    explicit = ConfiguredCamera("camera.top", "Custom Canopy", "camera_top", True)
    assert camera_display_label(hass, explicit) == "Custom Canopy"
    assert camera_display_label(None, explicit) == "Custom Canopy"

    # Whitespace-only explicit label falls back cleanly rather than returning blank text.
    blank_label = ConfiguredCamera("camera.top", "   ", "camera_top", True)
    assert camera_display_label(hass, blank_label) == "State Friendly Top"
    assert camera_display_label(None, blank_label) == "camera.top"

    unlabeled = ConfiguredCamera("camera.top", None, "camera_top", True)
    assert camera_display_label(hass, unlabeled) == "State Friendly Top"
    assert camera_display_label(None, unlabeled) == "camera.top"

    # Entity registry name resolves when no state friendly_name is set.
    ent_reg = er.async_get(hass)
    reg_entry = ent_reg.async_get_or_create(
        "image",
        "test",
        "uid_side_cam",
        suggested_object_id="side_cam",
        original_name="Registry Side Cam",
    )
    reg_cam = ConfiguredCamera(reg_entry.entity_id, None, camera_slug(reg_entry.entity_id), False)
    assert camera_display_label(hass, reg_cam) == "Registry Side Cam"

    # Missing entity falls back to raw entity ID even when hass is provided.
    missing_cam = ConfiguredCamera("camera.absent", None, "camera_absent", False)
    assert camera_display_label(hass, missing_cam) == "camera.absent"
