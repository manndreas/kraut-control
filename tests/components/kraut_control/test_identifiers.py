"""Unit tests for immutable device, entity, and display identifier helpers."""

from __future__ import annotations

from types import MappingProxyType
from typing import Any

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_RECIPE_NAME,
    DEFAULT_NAME,
    DOMAIN,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.identifiers import (
    config_entry_unique_id,
    custom_recipe_label,
    entity_unique_id,
    entry_display_name,
    friendly_entity_name,
    growbox_device_identifier,
    strip_actuator_role_prefix,
    subentry_device_identifier,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("cooler:climate.shared", "climate.shared"),
        ("room_ventilation:fan.kwl_1", "fan.kwl_1"),
        ("cooler:light.dli_onoff", "light.dli_onoff"),
        ("fan.exhaust", "fan.exhaust"),
        ("", ""),
        (":light.foo", ":light.foo"),
        ("   :light.foo", "   :light.foo"),
        ("cooler:.", "cooler:."),
        ("cooler:light.", "cooler:light."),
        ("cooler:.foo", "cooler:.foo"),
        ("cooler:not_an_entity", "cooler:not_an_entity"),
        ("cooler:light.a.b", "cooler:light.a.b"),
        ("sensor.a:light.b", "sensor.a:light.b"),
        ("http://example.com", "http://example.com"),
        ("cooler:light.foo\n", "cooler:light.foo\n"),
    ],
)
def test_strip_actuator_role_prefix(raw: str, expected: str) -> None:
    """Strip only well-formed ``role:domain.object_id`` prefixes."""
    assert strip_actuator_role_prefix(raw) == expected


def test_friendly_entity_name_resolution_and_fallbacks(hass: HomeAssistant) -> None:
    """Resolve labels across state attributes, entity registry, and raw entity IDs."""
    assert friendly_entity_name(hass, "") == ""
    assert friendly_entity_name(hass, "   ") == ""
    assert friendly_entity_name(hass, "fan.missing") == "fan.missing"
    assert friendly_entity_name(hass, "  cooler:fan.missing  ") == "fan.missing"

    hass.states.async_set("light.main", "on", {"friendly_name": "  Grow Light  "})
    assert friendly_entity_name(hass, "light.main") == "Grow Light"
    assert friendly_entity_name(hass, "  grow_light:light.main  ") == "Grow Light"

    ent_reg = er.async_get(hass)
    entry_named = ent_reg.async_get_or_create(
        "fan",
        "test",
        "uid_named",
        suggested_object_id="exhaust_named",
        original_name="Original Exhaust",
    )
    ent_reg.async_update_entity(entry_named.entity_id, name="  Custom Exhaust  ")
    # Blank state friendly_name falls through to the entity registry.
    hass.states.async_set(entry_named.entity_id, "on", {"friendly_name": "   "})
    assert friendly_entity_name(hass, entry_named.entity_id) == "Custom Exhaust"

    # Whitespace-only user override name falls back to original_name rather than raw entity_id.
    ent_reg.async_update_entity(entry_named.entity_id, name="   ")
    assert friendly_entity_name(hass, entry_named.entity_id) == "Original Exhaust"

    # Registry entry without any usable name falls back to the resolved entity_id.
    entry_unnamed = ent_reg.async_get_or_create(
        "switch",
        "test",
        "uid_unnamed",
        suggested_object_id="bare_switch",
    )
    assert friendly_entity_name(hass, entry_unnamed.entity_id) == entry_unnamed.entity_id


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("  Blütezelt #1  ", "blutezelt_1"),
        ("Growbox", "growbox"),
        ("", "growbox"),
        ("   ", "growbox"),
        ("!!!", "growbox"),
        ("🌱", "growbox"),
        ("___", "growbox"),
        ("\u200b", "growbox"),
        ("Unknown", "unknown"),
        ("  unknown  ", "unknown"),
        ("Unknown!", "unknown"),
        ("Ünknown", "unknown"),
    ],
)
def test_config_entry_unique_id_normalization(raw: str, expected: str) -> None:
    """Normalize names to slugs while separating literal 'Unknown' from empty-slug fallbacks."""
    assert config_entry_unique_id(raw) == expected


def test_immutable_device_and_entity_identifiers() -> None:
    """Preserve exact ADR-4 identifier formats and reject empty identifier components."""
    assert growbox_device_identifier("entry_abc") == (DOMAIN, "entry_abc")
    assert subentry_device_identifier("entry_abc", "sub_xyz") == (DOMAIN, "entry_abc_sub_xyz")
    assert entity_unique_id("entry_abc", "leaf_vpd") == "entry_abc_leaf_vpd"
    assert (
        entity_unique_id("entry_abc", "soil_moisture", subentry_id="sub_xyz")
        == "entry_abc_sub_xyz_soil_moisture"
    )

    for bad in ("", "   "):
        with pytest.raises(ValueError, match="entry_id"):
            growbox_device_identifier(bad)
        with pytest.raises(ValueError, match="entry_id"):
            subentry_device_identifier(bad, "sub_xyz")
        with pytest.raises(ValueError, match="subentry_id"):
            subentry_device_identifier("entry_abc", bad)
        with pytest.raises(ValueError, match="entry_id"):
            entity_unique_id(bad, "leaf_vpd")
        with pytest.raises(ValueError, match="entity_key"):
            entity_unique_id("entry_abc", bad)
        with pytest.raises(ValueError, match="subentry_id"):
            entity_unique_id("entry_abc", "soil_moisture", subentry_id=bad)


@pytest.mark.parametrize(
    ("data", "title", "expected"),
    [
        ({CONF_NAME: "  My Box  "}, "Fallback Title", "My Box"),
        ({CONF_NAME: ""}, "  Tent A  ", "Tent A"),
        ({CONF_NAME: "   "}, "Tent B", "Tent B"),
        ({CONF_NAME: None}, "Tent C", "Tent C"),
        ({CONF_NAME: 42}, "Tent D", "Tent D"),
        ({CONF_NAME: None}, "   ", DEFAULT_NAME),
        ({}, "", DEFAULT_NAME),
    ],
)
def test_entry_display_name(data: dict[str, Any], title: str, expected: str) -> None:
    """Resolve growbox display name with CONF_NAME > title > DEFAULT_NAME precedence."""
    entry = MockConfigEntry(domain=DOMAIN, title=title, data=data)
    assert entry_display_name(entry) == expected


@pytest.mark.parametrize(
    ("data", "title", "subentry_id", "expected"),
    [
        (
            {CONF_RECIPE_NAME: "  Lotus Cool Finish  "},
            "Ignored Title",
            "sub_1",
            "Lotus Cool Finish",
        ),
        ({}, "  Title Fallback  ", "sub_2", "Title Fallback"),
        ({CONF_RECIPE_NAME: ""}, "Title Fallback", "sub_3", "Title Fallback"),
        ({CONF_RECIPE_NAME: "   "}, "Title Fallback", "sub_4", "Title Fallback"),
        ({CONF_RECIPE_NAME: None}, "Title Fallback", "sub_5", "Title Fallback"),
        ({CONF_RECIPE_NAME: 123}, "Title Fallback", "sub_6", "Title Fallback"),
        ({CONF_RECIPE_NAME: None}, "   ", "sub_7", "sub_7"),
        ({}, "", "sub_8", "sub_8"),
    ],
)
def test_custom_recipe_label(
    data: dict[str, Any],
    title: str,
    subentry_id: str,
    expected: str,
) -> None:
    """Resolve recipe display label with CONF_RECIPE_NAME > title > subentry_id precedence."""
    subentry = ConfigSubentry(
        data=MappingProxyType(data),
        subentry_id=subentry_id,
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title=title,
        unique_id=f"{SUBENTRY_TYPE_PHASE_RECIPE}:{subentry_id}",
    )
    assert custom_recipe_label(subentry) == expected
