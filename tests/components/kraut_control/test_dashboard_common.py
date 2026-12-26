"""Unit tests for shared Lovelace dashboard primitives in ``frontend/dashboard/common.py``."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util.yaml import dump as yaml_dump
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_CONTAINER_NAME,
    CONF_LEAK_SENSOR,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_NAME,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine.irrigation import IrrigationZoneStatus
from custom_components.kraut_control.frontend.const import (
    DASHBOARD_URL_PATH,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
    SETTINGS_VIEW_PATH,
)
from custom_components.kraut_control.frontend.dashboard.common import (
    _ENTITY_REG_CACHE,
    _LOGBOOK_ROWS,
    _LUNG_ROOM_LOGBOOK_ROWS,
    _NUMERIC_INPUT_FEATURE,
    OVERVIEW_VIEW_PATH,
    _build_camera_card,
    _build_entry_paths,
    _build_shared_room_status_eids,
    _build_status_alert_configs,
    _build_status_tiles,
    _button_tile_if_present,
    _clone_value,
    _external_entity_tile,
    _fallback_grid_section,
    _guarded_more_info_action,
    _has_sidebar_dashboard,
    _heading_badges,
    _language_for_hass,
    _loaded_entries,
    _lookup_entity_entry,
    _lookup_entity_id,
    _meaningful_slug,
    _option_bool,
    _pack_tile_pair,
    _pack_variable_tiles,
    _paths_available,
    _pick_unique_view_path,
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _resolve_entry_for_widget,
    _resolve_entry_in_list,
    _resolve_field_guide_nav_path,
    _scoped_entity_registry_cache,
    _set_tile_columns,
    _short_entity_name,
    _subview_paths_for,
    _tile_if_present,
    _valid_grid_dimension,
    _with_alert_context,
)
from custom_components.kraut_control.frontend.schemas import StatusAlertConfigPayload
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry, KrautControlRuntimeData

from ._helpers import assert_matches_typeddict, make_growbox_entry

_DEFAULT_RUNTIME_SENTINEL: object = object()


def _make_subentry(
    subentry_type: str,
    *,
    subentry_id: str,
    title: str = "",
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Create a typed ``ConfigSubentry`` stub for dashboard common tests."""
    return ConfigSubentry(
        data=MappingProxyType(dict(data or {})),
        subentry_type=subentry_type,
        title=title,
        unique_id=subentry_id or None,
        subentry_id=subentry_id,
    )


def _make_runtime_data(
    *,
    is_unloading: bool = False,
    lung_room_subentry: ConfigSubentry | None = None,
    room_key: str | None = None,
    irrigation_zones: tuple[ConfigSubentry, ...] = (),
    curing_containers: tuple[ConfigSubentry, ...] = (),
) -> KrautControlRuntimeData:
    """Build a ``KrautControlRuntimeData`` backed by a minimal coordinator stub."""
    coord = SimpleNamespace(
        is_unloading=is_unloading,
        lung_room_subentry=lung_room_subentry,
        room_key=room_key,
        irrigation_zone_subentries=irrigation_zones,
        curing_container_subentries=curing_containers,
    )
    return KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=cast(Any, SimpleNamespace()),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, coord),
    )


def _make_entry(
    entry_id: str,
    *,
    name: str = "Test Tent",
    state: ConfigEntryState = ConfigEntryState.LOADED,
    disabled_by: ConfigEntryDisabler | None = None,
    runtime_data: object = _DEFAULT_RUNTIME_SENTINEL,
    options: dict[str, object] | None = None,
    hass: HomeAssistant | None = None,
) -> KrautControlConfigEntry:
    """Create a synthetic growbox ``MockConfigEntry`` with controlled runtime state."""
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"uid_{entry_id or 'blank'}",
        name=name,
        options=options,
    )
    if hass is not None:
        entry.add_to_hass(hass)
        entry.mock_state(hass, state)
    else:
        object.__setattr__(entry, "state", state)
    object.__setattr__(entry, "disabled_by", disabled_by)
    if runtime_data is _DEFAULT_RUNTIME_SENTINEL:
        entry.runtime_data = _make_runtime_data()
    elif runtime_data is not None:
        entry.runtime_data = cast(Any, runtime_data)
    return cast(KrautControlConfigEntry, entry)


def _make_fake_hass(
    entries: list[KrautControlConfigEntry],
    *,
    language: object = "en",
    include_config: bool = True,
) -> HomeAssistant:
    """Build a lightweight ``HomeAssistant`` double with controlled config and entries."""
    config = SimpleNamespace(language=language) if include_config else None
    config_entries = SimpleNamespace(
        async_entries=lambda domain: list(entries) if domain == DOMAIN else []
    )
    return cast(HomeAssistant, SimpleNamespace(config=config, config_entries=config_entries))


def _register_entity(
    entity_reg: er.EntityRegistry,
    *,
    entry: KrautControlConfigEntry,
    domain: str,
    key: str,
    subentry_id: str | None = None,
    disabled_by: er.RegistryEntryDisabler | None = None,
    name: str | None = None,
    original_name: str | None = None,
) -> er.RegistryEntry:
    """Register one KrautControl entity in HA's ``EntityRegistry``."""
    reg_entry = entity_reg.async_get_or_create(
        domain,
        DOMAIN,
        entity_unique_id(entry.entry_id, key, subentry_id=subentry_id),
        config_entry=cast(MockConfigEntry, entry),
        disabled_by=disabled_by,
        original_name=original_name,
    )
    if name is not None:
        reg_entry = entity_reg.async_update_entity(reg_entry.entity_id, name=name)
    return reg_entry


# ---------------------------------------------------------------------------
# Constants, language resolution, and loaded-entry filtering
# ---------------------------------------------------------------------------


def test_module_constants_are_immutable_and_expected() -> None:
    """Shared dashboard constants expose expected defaults and immutable feature templates."""
    assert OVERVIEW_VIEW_PATH == "overview"
    assert _LOGBOOK_ROWS == 7
    assert _LUNG_ROOM_LOGBOOK_ROWS == 5
    assert _ENTITY_REG_CACHE.get() is None
    assert isinstance(_NUMERIC_INPUT_FEATURE, tuple)
    assert len(_NUMERIC_INPUT_FEATURE) == 1
    assert isinstance(_NUMERIC_INPUT_FEATURE[0], MappingProxyType)
    assert dict(_NUMERIC_INPUT_FEATURE[0]) == {"type": "numeric-input", "style": "buttons"}
    with pytest.raises(TypeError):
        cast(Any, _NUMERIC_INPUT_FEATURE[0])["style"] = "box"


def test_language_for_hass_normalizes_and_falls_back_cleanly() -> None:
    """Normalize valid HA language tags and default to ``en`` on missing or invalid values."""
    assert _language_for_hass(_make_fake_hass([], language="de")) == "de"
    assert _language_for_hass(_make_fake_hass([], language="  de-AT  ")) == "de"
    assert _language_for_hass(_make_fake_hass([], language="fr-FR")) == "en"
    assert _language_for_hass(_make_fake_hass([], language="   ")) == "en"
    assert _language_for_hass(_make_fake_hass([], language=None)) == "en"
    assert _language_for_hass(_make_fake_hass([], language=123)) == "en"
    assert _language_for_hass(_make_fake_hass([], include_config=False)) == "en"


def test_loaded_entries_filters_inactive_disabled_foreign_and_unloading() -> None:
    """Only active LOADED entries with non-unloading KrautControlRuntimeData are returned."""
    not_loaded = _make_entry("e_not_loaded", state=ConfigEntryState.NOT_LOADED)
    disabled = _make_entry("e_disabled", disabled_by=ConfigEntryDisabler.USER)
    no_runtime = _make_entry("e_no_runtime", runtime_data=None)
    foreign_runtime = _make_entry(
        "e_foreign",
        runtime_data=SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False)),
    )
    unloading = _make_entry("e_unloading", runtime_data=_make_runtime_data(is_unloading=True))
    active_a = _make_entry("e_active_a", name="Alpha")
    active_b = _make_entry("e_active_b", name="Beta")

    hass = _make_fake_hass(
        [not_loaded, disabled, no_runtime, foreign_runtime, unloading, active_a, active_b]
    )
    assert [item.entry_id for item in _loaded_entries(hass)] == ["e_active_a", "e_active_b"]


# ---------------------------------------------------------------------------
# Slug probing and growbox entry resolution
# ---------------------------------------------------------------------------


def test_meaningful_slug_distinguishes_unknown_word_from_fallback_sentinel() -> None:
    """Literal 'Unknown' keeps its slug while empty/punctuation/emoji text returns None."""
    assert _meaningful_slug("Tent 1") == "tent_1"
    assert _meaningful_slug("Großbox") == "grossbox"
    assert _meaningful_slug("Unknown") == "unknown"
    assert _meaningful_slug("Unknown!") == "unknown"
    assert _meaningful_slug("") is None
    assert _meaningful_slug("   ") is None
    assert _meaningful_slug("!!!") is None
    assert _meaningful_slug("🌱") is None
    assert _meaningful_slug("_") is None


async def test_resolve_entry_in_list_precedence_fail_closed_entry_id_and_entity_lookup(
    hass: HomeAssistant,
) -> None:
    """Verify strict entry_id (fail-closed) > entity_id > exact id > casefold > slug precedence."""
    assert _resolve_entry_in_list([]) is None

    e_dash = _make_entry("01KRAUTDASH01", name="Tent-1", hass=hass)
    e_space = _make_entry("01KRAUTSPACE2", name="Tent 1", hass=hass)
    e_german = _make_entry("01KRAUTDE0003", name="Großbox", hass=hass)
    e_unknown = _make_entry("01KRAUTUNK004", name="Unknown", hass=hass)
    e_emoji = _make_entry("01KRAUTEMOJI5", name="🌱", hass=hass)
    foreign = _make_entry("01FOREIGN9999", name="Foreign", hass=hass)

    entity_reg = er.async_get(hass)
    space_ent = _register_entity(entity_reg, entry=e_space, domain="sensor", key="status")
    foreign_ent = _register_entity(entity_reg, entry=foreign, domain="sensor", key="status")
    loaded = [e_dash, e_space, e_german, e_unknown, e_emoji]

    # Explicit entry_id: exact, whitespace-trimmed, missing, and fail-closed on blank string.
    assert _resolve_entry_in_list(loaded, entry_id="  01KRAUTSPACE2  ") is e_space
    assert _resolve_entry_in_list(loaded, entry_id="missing") is None
    assert _resolve_entry_in_list(loaded, entry_id="") is None
    assert _resolve_entry_in_list(loaded, entry_id="   ", growbox="Großbox") is None

    # Entity registry lookup: exact, uppercase fallback, blank, no registry, missing, foreign.
    assert (
        _resolve_entry_in_list(
            loaded, entity_id=space_ent.entity_id, growbox="Tent-1", entity_reg=entity_reg
        )
        is e_space
    )
    assert (
        _resolve_entry_in_list(
            loaded, entity_id=f"  {space_ent.entity_id.upper()}  ", entity_reg=entity_reg
        )
        is e_space
    )
    assert (
        _resolve_entry_in_list(loaded, entity_id="   ", growbox="Großbox", entity_reg=entity_reg)
        is e_german
    )
    assert (
        _resolve_entry_in_list(
            loaded, entity_id=space_ent.entity_id, growbox="Großbox", entity_reg=None
        )
        is e_german
    )
    assert (
        _resolve_entry_in_list(
            loaded, entity_id="sensor.missing", growbox="Großbox", entity_reg=entity_reg
        )
        is e_german
    )
    assert (
        _resolve_entry_in_list(
            loaded, entity_id=foreign_ent.entity_id, growbox="Tent-1", entity_reg=entity_reg
        )
        is e_dash
    )

    # Blank/None growbox falls back to first loaded entry.
    assert _resolve_entry_in_list(loaded) is e_dash
    assert _resolve_entry_in_list(loaded, growbox="   ") is e_dash

    # Growbox matching: exact entry_id, casefold display name, meaningful slug, no sentinel hijack.
    assert _resolve_entry_in_list(loaded, growbox="01KRAUTDE0003") is e_german
    assert _resolve_entry_in_list(loaded, growbox="Tent 1") is e_space
    assert _resolve_entry_in_list(loaded, growbox="TENT-1") is e_dash
    assert _resolve_entry_in_list(loaded, growbox="GROSSBOX") is e_german
    assert _resolve_entry_in_list(loaded, growbox="🌱") is e_emoji
    assert _resolve_entry_in_list(loaded, growbox="tent_1") is e_dash
    assert _resolve_entry_in_list(loaded, growbox="unknown!") is e_unknown
    assert _resolve_entry_in_list(loaded, growbox="!!!") is None
    assert _resolve_entry_in_list(loaded, growbox="No Such Tent") is None


async def test_resolve_entry_for_widget_registry_short_circuit_and_unloading(
    hass: HomeAssistant,
) -> None:
    """Resolve loaded entries via hass and skip entity registry lookups when unneeded."""
    assert _resolve_entry_for_widget(hass) is None

    entry_a = _make_entry("01DCWIDGETA01", name="Alpha Box", hass=hass)
    entry_b = _make_entry("01DCWIDGETB02", name="Beta Box", hass=hass)
    entity_reg = er.async_get(hass)
    b_status = _register_entity(entity_reg, entry=entry_b, domain="sensor", key="status")

    # Blank entity_id or explicit entry_id avoids touching er.async_get.
    with patch(
        "custom_components.kraut_control.frontend.dashboard.common.er.async_get",
        side_effect=AssertionError("should not fetch entity registry"),
    ):
        assert _resolve_entry_for_widget(hass, growbox="beta box", entity_id="   ") is entry_b
        assert (
            _resolve_entry_for_widget(hass, entry_id=entry_a.entry_id, entity_id=b_status.entity_id)
            is entry_a
        )
        assert _resolve_entry_for_widget(hass, entry_id="   ") is None

    # Uppercase entity_id resolves through HA's entity registry.
    assert _resolve_entry_for_widget(hass, entity_id=b_status.entity_id.upper()) is entry_b

    # Marking entry_b as unloading hides it immediately.
    cast(Any, entry_b.runtime_data.coordinator).is_unloading = True
    assert _resolve_entry_for_widget(hass, entry_id=entry_b.entry_id) is None
    assert _resolve_entry_for_widget(hass, growbox="Beta Box") is None
    assert _resolve_entry_for_widget(hass) is entry_a


# ---------------------------------------------------------------------------
# Navigation paths, strict bool options, and unique view slug generation
# ---------------------------------------------------------------------------


def test_option_bool_sidebar_and_nav_path_helpers() -> None:
    """Enforce strict boolean options and guard blank/disabled navigation paths."""
    entry_default = _make_entry("e_def", options={})
    entry_false = _make_entry(
        "e_false",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
            CONF_SHOW_FIELD_GUIDE: False,
        },
    )
    entry_corrupt = _make_entry(
        "e_corrupt",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: "false",
            CONF_SHOW_FIELD_GUIDE: 0,
        },
    )
    entry_true = _make_entry(
        "e_true",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: True,
            CONF_SHOW_FIELD_GUIDE: True,
        },
    )

    assert _option_bool(entry_default, CONF_SHOW_FIELD_GUIDE, False) is False
    assert _option_bool(entry_corrupt, CONF_REGISTER_SIDEBAR_DASHBOARD, False) is False
    assert _option_bool(entry_corrupt, CONF_SHOW_FIELD_GUIDE, True) is True
    assert _option_bool(entry_true, CONF_SHOW_FIELD_GUIDE, False) is True
    assert _option_bool(entry_false, CONF_SHOW_FIELD_GUIDE, True) is False

    assert _has_sidebar_dashboard([]) is False
    assert _has_sidebar_dashboard([entry_false]) is False
    assert _has_sidebar_dashboard([entry_false, entry_true]) is True
    # Invalid non-bool option falls back to DEFAULT_REGISTER_SIDEBAR_DASHBOARD (True).
    assert _has_sidebar_dashboard([entry_corrupt]) is True

    # _resolve_dashboard_nav_path: blank/slash-only, built-in relative, standalone on/off.
    assert _resolve_dashboard_nav_path("", standalone=False, sidebar_enabled=True) is None
    assert _resolve_dashboard_nav_path("  ///  ", standalone=True, sidebar_enabled=True) is None
    assert (
        _resolve_dashboard_nav_path(" /tent_1 ", standalone=False, sidebar_enabled=False)
        == "tent_1"
    )
    assert _resolve_dashboard_nav_path("tent_1", standalone=True, sidebar_enabled=False) is None
    assert (
        _resolve_dashboard_nav_path("/tent_1", standalone=True, sidebar_enabled=True)
        == f"/{DASHBOARD_URL_PATH}/tent_1"
    )

    # _resolve_field_guide_nav_path
    assert (
        _resolve_field_guide_nav_path(show_guide_tab=False, standalone=False, sidebar_enabled=True)
        is None
    )
    assert (
        _resolve_field_guide_nav_path(show_guide_tab=True, standalone=False, sidebar_enabled=False)
        == FIELD_GUIDE_VIEW_PATH
    )
    assert (
        _resolve_field_guide_nav_path(show_guide_tab=True, standalone=True, sidebar_enabled=False)
        is None
    )
    assert (
        _resolve_field_guide_nav_path(show_guide_tab=True, standalone=True, sidebar_enabled=True)
        == f"/{DASHBOARD_URL_PATH}/{FIELD_GUIDE_VIEW_PATH}"
    )

    # _resolve_entry_dashboard_paths combines strict bool options with slug generation.
    sidebar, guide, paths = _resolve_entry_dashboard_paths([entry_false])
    assert sidebar is False
    assert guide is False
    assert paths == {"e_false": "test_tent"}

    sidebar_c, guide_c, _paths_c = _resolve_entry_dashboard_paths([entry_corrupt])
    assert sidebar_c is True
    assert guide_c is True


def test_entry_path_generation_sentinel_probe_reservations_and_collisions() -> None:
    """Avoid HA's 'unknown' sentinel, reserve built-in slugs, and resolve nested collisions."""
    assert _subview_paths_for("tent_a") == ("tent_a-journal", "tent_a-devices")
    assert _paths_available("tent_a", {"other"}) is True
    assert _paths_available("tent_a", {"tent_a"}) is False
    assert _paths_available("tent_a", {"tent_a-journal"}) is False
    assert _paths_available("tent_a", {"tent_a-devices"}) is False

    # Single tent named "Overview" can claim "overview" since no Overview tab is generated.
    single_overview = _make_entry("01SINGLEOV001", name="Overview")
    assert _build_entry_paths([single_overview], has_lung_rooms=False, show_guide_tab=False) == {
        "01SINGLEOV001": OVERVIEW_VIEW_PATH
    }

    # Multi-tent: reserve overview, settings, lung-rooms, field-guide; probe emoji vs "Unknown".
    e_ov = _make_entry("01OVERV000001", name="Overview")
    e_settings = _make_entry("01SETT0000002", name="Settings")
    e_emoji = _make_entry("01EMOJI000003", name="🌱")
    e_unknown = _make_entry("01UNKN0000004", name="Unknown")
    e_lr_id = _make_entry(LUNG_ROOMS_VIEW_PATH, name="!!!")
    e_fg_id = _make_entry(FIELD_GUIDE_VIEW_PATH, name="###")
    e_blank_id = _make_entry("   ", name="🌿")
    e_t1 = _make_entry("01AAAA_SAME66", name="Tent 1")
    e_t2 = _make_entry("01BBBB_SAME66", name="Tent-1")
    e_t3 = _make_entry("01CCCC_SAME66", name="Tent_1")

    paths = _build_entry_paths(
        [e_ov, e_settings, e_emoji, e_unknown, e_lr_id, e_fg_id, e_blank_id, e_t1, e_t2, e_t3],
        has_lung_rooms=True,
        show_guide_tab=True,
    )
    assert paths[e_ov.entry_id] == f"{OVERVIEW_VIEW_PATH}-000001"
    assert paths[e_settings.entry_id] == f"{SETTINGS_VIEW_PATH}-000002"
    # Emoji-only name falls back to entry_id rather than HA's "unknown" sentinel.
    assert paths[e_emoji.entry_id] == "01emoji000003"
    # Real tent named "Unknown" keeps "unknown".
    assert paths[e_unknown.entry_id] == "unknown"
    assert paths[e_lr_id.entry_id] == f"{LUNG_ROOMS_VIEW_PATH}-{LUNG_ROOMS_VIEW_PATH[-6:]}"
    assert paths[e_fg_id.entry_id] == f"{FIELD_GUIDE_VIEW_PATH}-{FIELD_GUIDE_VIEW_PATH[-6:]}"
    assert paths[e_blank_id.entry_id] == "growbox"
    assert paths[e_t1.entry_id] == "tent_1"
    assert paths[e_t2.entry_id] == "tent_1-same66"
    # Same last-6 suffix falls back to full entry_id.
    assert paths[e_t3.entry_id] == "tent_1-01cccc_same66"
    assert len(set(paths.values())) == len(paths)

    # Pathological collision where base, short suffix, full suffix, and "-2" are all occupied.
    occupied = {
        "box",
        "box-abcdef",
        "box-01abcdef",
        "box-01abcdef-2-journal",
    }
    assert _pick_unique_view_path("box", "01abcdef", occupied) == "box-01abcdef-3"


# ---------------------------------------------------------------------------
# Shared lung-room status grouping and entity-registry cache/lookups
# ---------------------------------------------------------------------------


async def test_build_shared_room_status_eids_groups_and_guards_blank_keys(
    hass: HomeAssistant,
) -> None:
    """Group enabled lung_room_status entities by room key and skip missing/blank ones."""
    lr_sub_a = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_sub_a",
        title="Basement",
        data={CONF_ROOM_NAME: "Basement"},
    )
    lr_sub_b = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_sub_b",
        title="Basement",
        data={CONF_ROOM_NAME: "Basement"},
    )
    lr_sub_blank = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="   ",
        title="   ",
        data={CONF_ROOM_NAME: "   "},
    )
    lr_sub_no_ent = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_sub_missing",
        title="Attic",
        data={CONF_ROOM_NAME: "Attic"},
    )

    e_no_lr = _make_entry("e_no_lr", runtime_data=_make_runtime_data(), hass=hass)
    e_blank_key = _make_entry(
        "e_blank_key",
        runtime_data=_make_runtime_data(lung_room_subentry=lr_sub_blank, room_key="   "),
        hass=hass,
    )
    e_a = _make_entry(
        "e_lr_a",
        runtime_data=_make_runtime_data(lung_room_subentry=lr_sub_a, room_key="basement"),
        hass=hass,
    )
    e_b = _make_entry(
        "e_lr_b",
        runtime_data=_make_runtime_data(lung_room_subentry=lr_sub_b, room_key="   "),
        hass=hass,
    )
    e_missing = _make_entry(
        "e_lr_missing",
        runtime_data=_make_runtime_data(lung_room_subentry=lr_sub_no_ent, room_key="attic"),
        hass=hass,
    )

    entity_reg = er.async_get(hass)
    ent_a = _register_entity(
        entity_reg, entry=e_a, domain="sensor", key="lung_room_status", subentry_id="lr_sub_a"
    )
    ent_b = _register_entity(
        entity_reg, entry=e_b, domain="sensor", key="lung_room_status", subentry_id="lr_sub_b"
    )

    grouped = _build_shared_room_status_eids(
        entity_reg, [e_no_lr, e_blank_key, e_a, e_b, e_missing]
    )
    assert grouped == {"basement": [ent_a.entity_id, ent_b.entity_id]}


async def test_entity_registry_cache_blank_id_guards_and_disabled_filtering(
    hass: HomeAssistant,
) -> None:
    """Guard blank IDs against ValueError, exclude disabled entities, and isolate scoped caches."""
    entry = _make_entry("01CACHEENTRY1", name="Cache Tent", hass=hass)
    entity_reg = er.async_get(hass)
    enabled_ent = _register_entity(entity_reg, entry=entry, domain="sensor", key="status")
    _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="disabled_key",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    sub_ent = _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="soil_moisture",
        subentry_id="zone_1",
    )

    # Blank IDs return None instead of raising ValueError from entity_unique_id.
    assert _lookup_entity_entry(entity_reg, "   ", "status") is None
    assert _lookup_entity_entry(entity_reg, entry.entry_id, "   ") is None
    assert _lookup_entity_entry(entity_reg, entry.entry_id, "status", subentry_id="   ") is None

    # Uncached lookups: present (with trimmed IDs), subentry, disabled, and missing.
    assert _lookup_entity_id(entity_reg, f" {entry.entry_id} ", " status ") == enabled_ent.entity_id
    assert (
        _lookup_entity_id(entity_reg, entry.entry_id, "soil_moisture", subentry_id=" zone_1 ")
        == sub_ent.entity_id
    )
    assert _lookup_entity_id(entity_reg, entry.entry_id, "disabled_key") is None
    assert _lookup_entity_id(entity_reg, entry.entry_id, "nonexistent") is None

    # Scoped cache populates once per (registry, entry_id) and restores cleanly across nesting/errors.
    real_entries_fn = er.async_entries_for_config_entry
    call_count = 0

    def _counting_entries(reg: er.EntityRegistry, eid: str) -> list[er.RegistryEntry]:
        nonlocal call_count
        call_count += 1
        return real_entries_fn(reg, eid)

    with (
        patch(
            "custom_components.kraut_control.frontend.dashboard.common.er.async_entries_for_config_entry",
            side_effect=_counting_entries,
        ),
        _scoped_entity_registry_cache(),
    ):
        outer_cache = _ENTITY_REG_CACHE.get()
        assert outer_cache is not None
        assert _lookup_entity_id(entity_reg, entry.entry_id, "status") == enabled_ent.entity_id
        assert _lookup_entity_id(entity_reg, entry.entry_id, "disabled_key") is None
        assert _lookup_entity_id(entity_reg, entry.entry_id, "soil_moisture", subentry_id="zone_1")
        assert call_count == 1

        with pytest.raises(RuntimeError), _scoped_entity_registry_cache():
            assert _ENTITY_REG_CACHE.get() is not outer_cache
            assert _lookup_entity_id(entity_reg, entry.entry_id, "status") == enabled_ent.entity_id
            assert call_count == 2
            raise RuntimeError("boom")

        assert _ENTITY_REG_CACHE.get() is outer_cache

    assert _ENTITY_REG_CACHE.get() is None


# ---------------------------------------------------------------------------
# Grid layout, cloning, and tile/card primitives
# ---------------------------------------------------------------------------


def test_short_entity_name_grid_dimensions_packing_and_fallback_section() -> None:
    """Verify entity label precedence, grid dimension validation, tile packing, and fallback."""
    reg_renamed = cast(
        er.RegistryEntry,
        SimpleNamespace(name="  My Temp  ", original_name="Canopy Temperature"),
    )
    reg_orig = cast(
        er.RegistryEntry,
        SimpleNamespace(name="   ", original_name="  Canopy Temp  "),
    )
    reg_empty = cast(er.RegistryEntry, SimpleNamespace(name=None, original_name="   "))

    assert _short_entity_name(reg_renamed, label_override="Override") == "My Temp"
    assert _short_entity_name(reg_orig, label_override="  Compact  ") == "Compact"
    assert _short_entity_name(reg_orig, label_override="   ") == "Canopy Temp"
    assert _short_entity_name(reg_empty, label_override=None) is None

    assert _valid_grid_dimension(6) == 6
    assert _valid_grid_dimension(0) is None
    assert _valid_grid_dimension(-4) is None
    assert _valid_grid_dimension(True) is None
    assert _valid_grid_dimension(" full ") == "full"
    assert _valid_grid_dimension("   ") is None
    assert _valid_grid_dimension(None) is None

    # _set_tile_columns preserves valid rows and always writes a fresh grid_options dict.
    original_opts = {"columns": 12, "rows": 4}
    card_a: dict[str, Any] = {"type": "tile", "grid_options": original_opts}
    _set_tile_columns(card_a, 6)
    assert card_a["grid_options"] == {"columns": 6, "rows": 4}
    assert card_a["grid_options"] is not original_opts

    card_bad_opts: dict[str, Any] = {"type": "tile", "grid_options": {"rows": False}}
    _set_tile_columns(card_bad_opts, 0)
    assert card_bad_opts["grid_options"] == {"columns": "full", "rows": "auto"}

    card_no_opts: dict[str, Any] = {"type": "tile", "grid_options": "invalid"}
    _set_tile_columns(card_no_opts, "full")
    assert card_no_opts["grid_options"] == {"columns": "full", "rows": "auto"}

    # _pack_tile_pair
    assert _pack_tile_pair([]) == []
    one: list[dict[str, Any]] = [{"type": "tile"}]
    _pack_tile_pair(one)
    assert one[0]["grid_options"] == {"columns": "full", "rows": "auto"}
    two: list[dict[str, Any]] = [{"type": "tile"}, {"type": "tile"}]
    _pack_tile_pair(two)
    assert [c["grid_options"]["columns"] for c in two] == [6, 6]
    three: list[dict[str, Any]] = [{"type": "tile"}, {"type": "tile"}, {"type": "tile"}]
    _pack_tile_pair(three)
    assert all("grid_options" not in c for c in three)

    # _pack_variable_tiles
    assert _pack_variable_tiles([]) == []
    var_odd: list[dict[str, Any]] = [{"type": "tile"}, {"type": "tile"}, {"type": "tile"}]
    _pack_variable_tiles(var_odd)
    assert [c["grid_options"]["columns"] for c in var_odd] == [6, 6, "full"]
    var_even: list[dict[str, Any]] = [{"type": "tile"}, {"type": "tile"}]
    _pack_variable_tiles(var_even)
    assert [c["grid_options"]["columns"] for c in var_even] == [6, 6]

    # _fallback_grid_section
    fb = _fallback_grid_section("Hello **world**")
    assert fb == {
        "type": "grid",
        "cards": [{"type": "markdown", "content": "Hello **world**"}],
    }

    # _clone_value handles nested MappingProxyType, lists, tuples, and scalars.
    nested = MappingProxyType({"a": (1, {"b": [2, 3]}), "c": "ok"})
    cloned = _clone_value(nested)
    assert cloned == {"a": [1, {"b": [2, 3]}], "c": "ok"}
    assert isinstance(cloned, dict)
    assert isinstance(cloned["a"], list)


async def test_tile_button_badge_external_and_camera_builders_without_yaml_aliases(
    hass: HomeAssistant,
) -> None:
    """Verify tile, button, badge, external, and camera builders emit fresh YAML-safe dicts."""
    entry = _make_entry(
        "01TILEENTRY01",
        name="Tile Tent",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_top"}]},
        hass=hass,
    )
    entry_no_cam = _make_entry("01NOCAM000002", name="No Cam Tent", options={}, hass=hass)
    entity_reg = er.async_get(hass)
    temp_ent = _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="canopy_temperature",
        original_name="Canopy Temp",
    )
    nameless_ent = _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="nameless_metric",
        original_name=None,
    )
    btn_ent = _register_entity(
        entity_reg,
        entry=entry,
        domain="button",
        key="maintenance_pause",
        original_name="Maintenance Pause",
    )

    # _guarded_more_info_action
    assert _guarded_more_info_action("   ") == {"action": "more-info"}
    act_a = _guarded_more_info_action("  Confirm?  ")
    act_b = _guarded_more_info_action("  Confirm?  ")
    assert act_a == {"action": "more-info", "confirmation": {"text": "Confirm?"}}
    assert act_a is not act_b
    assert act_a["confirmation"] is not act_b["confirmation"]

    # _tile_if_present: missing entity, minimal nameless entity, and full options with shared inputs.
    assert _tile_if_present(entity_reg, entry.entry_id, "missing") == []
    minimal_tiles = _tile_if_present(
        entity_reg,
        entry.entry_id,
        "nameless_metric",
        color="   ",
        columns=0,
        state_content=["   ", ""],
        features=[],
        visibility=[],
        tap_action={},
        icon_tap_action={},
    )
    assert minimal_tiles == [{"type": "tile", "entity": nameless_ent.entity_id}]

    shared_action: dict[str, Any] = {
        "action": "more-info",
        "confirmation": {"text": "Sure?"},
    }
    shared_vis = [{"condition": "state", "entity": temp_ent.entity_id, "state": "on"}]
    tile_1 = _tile_if_present(
        entity_reg,
        entry.entry_id,
        "canopy_temperature",
        color=" amber ",
        columns=6,
        features=_NUMERIC_INPUT_FEATURE,
        visibility=shared_vis,
        state_content=(" state ", "   ", "last-changed"),
        label_override="Temp",
        vertical=True,
        tap_action=shared_action,
        icon_tap_action=shared_action,
    )[0]
    tile_2 = _tile_if_present(
        entity_reg,
        entry.entry_id,
        "canopy_temperature",
        features=_NUMERIC_INPUT_FEATURE,
        visibility=shared_vis,
        tap_action=shared_action,
        icon_tap_action=shared_action,
    )[0]
    assert tile_1 == {
        "type": "tile",
        "entity": temp_ent.entity_id,
        "name": "Temp",
        "color": "amber",
        "vertical": True,
        "state_content": ["state", "last-changed"],
        "grid_options": {"columns": 6, "rows": "auto"},
        "features": [{"type": "numeric-input", "style": "buttons"}],
        "visibility": [{"condition": "state", "entity": temp_ent.entity_id, "state": "on"}],
        "tap_action": {"action": "more-info", "confirmation": {"text": "Sure?"}},
        "icon_tap_action": {"action": "more-info", "confirmation": {"text": "Sure?"}},
    }
    # Deep-copy isolation: mutating tile_1 leaves tile_2 and inputs untouched; YAML has no anchors.
    tile_1["tap_action"]["confirmation"]["text"] = "Mutated"
    tile_1["visibility"][0]["state"] = "off"
    tile_1["features"][0]["style"] = "box"
    assert tile_2["tap_action"]["confirmation"]["text"] == "Sure?"
    assert tile_2["icon_tap_action"]["confirmation"]["text"] == "Sure?"
    assert tile_2["tap_action"] is not tile_2["icon_tap_action"]
    assert shared_action["confirmation"]["text"] == "Sure?"
    assert shared_vis[0]["state"] == "on"
    dumped_tiles = yaml_dump([tile_1, tile_2])
    assert "&id" not in dumped_tiles and "*id" not in dumped_tiles

    # _button_tile_if_present
    assert _button_tile_if_present(entity_reg, entry.entry_id, "missing_btn") == []
    btn_plain = _button_tile_if_present(
        entity_reg,
        entry.entry_id,
        "maintenance_pause",
        confirmation_text="   ",
    )[0]
    assert btn_plain["hide_state"] is True
    assert btn_plain["tap_action"] == {
        "action": "perform-action",
        "perform_action": "button.press",
        "target": {"entity_id": btn_ent.entity_id},
    }
    assert btn_plain["tap_action"] is not btn_plain["icon_tap_action"]
    assert btn_plain["tap_action"]["target"] is not btn_plain["icon_tap_action"]["target"]

    btn_confirmed = _button_tile_if_present(
        entity_reg,
        entry.entry_id,
        "maintenance_pause",
        color="amber",
        columns="full",
        confirmation_text="  Pause now?  ",
        label_override="Pause",
    )[0]
    assert btn_confirmed["tap_action"]["confirmation"] == {"text": "Pause now?"}
    assert (
        btn_confirmed["tap_action"]["confirmation"]
        is not btn_confirmed["icon_tap_action"]["confirmation"]
    )
    dumped_btn = yaml_dump(btn_confirmed)
    assert "&id" not in dumped_btn and "*id" not in dumped_btn

    # _heading_badges
    badges = _heading_badges(
        entity_reg,
        entry.entry_id,
        ("canopy_temperature", "nameless_metric", "missing_key"),
        names={"canopy_temperature": "  Temp  ", "nameless_metric": "   "},
    )
    assert badges == [
        {
            "type": "entity",
            "entity": temp_ent.entity_id,
            "name": "Temp",
            "state_content": ["name", "state"],
        },
        {
            "type": "entity",
            "entity": nameless_ent.entity_id,
        },
    ]

    # _build_camera_card
    assert _build_camera_card(entry_no_cam, name="No Cam", language="en") is None
    cam_card = _build_camera_card(
        entry,
        name="   ",
        language="de-DE",
        journal_path="  /kraut-control/tile_tent-journal  ",
        show_header=False,
    )
    assert cam_card == {
        "type": "custom:kraut-control-camera-card",
        "growbox": "Tile Tent",
        "language": "de",
        "show_header": False,
        "grid_options": {"columns": "full", "rows": "auto"},
        "journal_path": "/kraut-control/tile_tent-journal",
    }
    cam_no_journal = _build_camera_card(
        entry, name="Custom", language="en", journal_path="   ", show_header=True
    )
    assert cam_no_journal is not None
    assert cam_no_journal["growbox"] == "Custom"
    assert cam_no_journal["show_header"] is True
    assert "journal_path" not in cam_no_journal

    # _external_entity_tile
    assert _external_entity_tile("  binary_sensor.window_1  ") == {
        "type": "tile",
        "entity": "binary_sensor.window_1",
    }
    assert _external_entity_tile("binary_sensor.window_1", color=" blue ", columns=6) == {
        "type": "tile",
        "entity": "binary_sensor.window_1",
        "color": "blue",
        "grid_options": {"columns": 6, "rows": "auto"},
    }
    assert _external_entity_tile("binary_sensor.window_1", color="  ", columns=-1) == {
        "type": "tile",
        "entity": "binary_sensor.window_1",
    }


# ---------------------------------------------------------------------------
# Status alert configs and reactive status card builder
# ---------------------------------------------------------------------------


async def test_status_alert_configs_full_matrix_and_schema_compliance(
    hass: HomeAssistant,
) -> None:
    """Cover core, lung-room, irrigation, curing, and carbon-filter alerts and edge cases."""
    lr_sub = _make_subentry(SUBENTRY_TYPE_LUNG_ROOM, subentry_id="lr_1", title="Room 1")
    irr_named = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="zone_1",
        title="Fallback Title",
        data={CONF_ZONE_NAME: "  Main Pots  "},
    )
    irr_none_name = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="zone_2",
        title="  Zone Two Title  ",
        data={CONF_ZONE_NAME: None},
    )
    irr_blank = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="   ",
        title="   ",
        data={CONF_ZONE_NAME: "   "},
    )
    jar_named = _make_subentry(
        SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="jar_1",
        title="Jar Title",
        data={CONF_CONTAINER_NAME: None},
    )
    jar_no_ent = _make_subentry(
        SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="jar_missing",
        title="Missing Jar",
        data={CONF_CONTAINER_NAME: "Missing Jar"},
    )

    entry = _make_entry(
        "01ALERTENTRY1",
        name="Alert Tent",
        options={CONF_LEAK_SENSOR: "binary_sensor.tent_leak"},
        runtime_data=_make_runtime_data(
            lung_room_subentry=lr_sub,
            irrigation_zones=(irr_named, irr_none_name, irr_blank),
            curing_containers=(jar_named, jar_no_ent),
        ),
        hass=hass,
    )
    entity_reg = er.async_get(hass)

    # Core alerts
    e_light_leak = _register_entity(
        entity_reg, entry=entry, domain="binary_sensor", key="dark_period_light_leak"
    )
    e_fault = _register_entity(entity_reg, entry=entry, domain="binary_sensor", key="device_fault")
    e_degraded = _register_entity(
        entity_reg, entry=entry, domain="binary_sensor", key="sensor_degraded"
    )
    e_cond = _register_entity(
        entity_reg, entry=entry, domain="binary_sensor", key="condensation_risk"
    )
    # Lung room mold alert
    e_lr_mold = _register_entity(
        entity_reg,
        entry=entry,
        domain="binary_sensor",
        key="lung_room_mold_risk",
        subentry_id="lr_1",
    )
    # Irrigation alerts (zone_1 has all 3; zone_2 has only lockout to cover missing-entity branches)
    e_lock_1 = _register_entity(
        entity_reg,
        entry=entry,
        domain="binary_sensor",
        key="irrigation_lockout",
        subentry_id="zone_1",
    )
    e_irr_stat_1 = _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="irrigation_status",
        subentry_id="zone_1",
    )
    e_drift_1 = _register_entity(
        entity_reg,
        entry=entry,
        domain="binary_sensor",
        key="reservoir_nutrient_drift",
        subentry_id="zone_1",
    )
    e_lock_2 = _register_entity(
        entity_reg,
        entry=entry,
        domain="binary_sensor",
        key="irrigation_lockout",
        subentry_id="zone_2",
    )
    # Curing jar burp alert
    e_burp_1 = _register_entity(
        entity_reg,
        entry=entry,
        domain="binary_sensor",
        key="curing_burp_needed",
        subentry_id="jar_1",
    )
    # Carbon filter wear sensor
    e_akf = _register_entity(
        entity_reg, entry=entry, domain="sensor", key="carbon_filter_wear_hours"
    )

    alerts = _build_status_alert_configs(
        entity_reg,
        entry,
        standalone=True,
        sidebar_enabled=True,
        journal_path="  /kraut-control/alert_tent-journal  ",
        devices_path="  /kraut-control/alert_tent-devices  ",
    )
    for item in alerts:
        assert_matches_typeddict(item, StatusAlertConfigPayload, label="status_alert")

    assert list(alerts) == [
        {
            "entity": e_light_leak.entity_id,
            "kind": "dark_period_light_leak",
            "severity": "error",
        },
        {
            "entity": e_fault.entity_id,
            "kind": "device_fault",
            "severity": "error",
            "detail_attribute": "fault_summary",
            "navigation_path": "/kraut-control/alert_tent-devices",
        },
        {
            "entity": e_degraded.entity_id,
            "kind": "sensor_degraded",
            "severity": "warning",
            "navigation_path": "/kraut-control/alert_tent-devices",
        },
        {
            "entity": e_cond.entity_id,
            "kind": "condensation_risk",
            "severity": "error",
            "detail_attribute": "detail",
        },
        {
            "entity": e_lr_mold.entity_id,
            "kind": "lung_room_mold_risk",
            "severity": "error",
            "detail_attribute": "detail",
            "navigation_path": f"/{DASHBOARD_URL_PATH}/{LUNG_ROOMS_VIEW_PATH}",
        },
        {
            "entity": e_lock_1.entity_id,
            "kind": "irrigation_lockout",
            "severity": "error",
            "context": "Main Pots",
        },
        {
            "entity": e_irr_stat_1.entity_id,
            "kind": "leak_sensor_unavailable",
            "severity": "warning",
            "active_state": IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE.value,
            "context": "Main Pots",
        },
        {
            "entity": e_drift_1.entity_id,
            "kind": "reservoir_nutrient_drift",
            "severity": "warning",
            "context": "Main Pots",
        },
        {
            "entity": e_lock_2.entity_id,
            "kind": "irrigation_lockout",
            "severity": "error",
            "context": "Zone Two Title",
        },
        {
            "entity": e_burp_1.entity_id,
            "kind": "curing_burp_needed",
            "severity": "warning",
            "context": "Jar Title",
        },
        {
            "entity": e_akf.entity_id,
            "kind": "carbon_filter_replace",
            "severity": "warning",
            "above": round(CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.95, 1),
            "error_above": float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS),
            "navigation_path": "/kraut-control/alert_tent-journal",
        },
    ]

    # Standalone with sidebar disabled omits room navigation_path; blank paths omit nav links.
    alerts_no_sidebar = _build_status_alert_configs(
        entity_reg,
        entry,
        standalone=True,
        sidebar_enabled=False,
        journal_path="   ",
        devices_path="   ",
    )
    by_kind = {a["kind"]: a for a in alerts_no_sidebar}
    assert "navigation_path" not in by_kind["lung_room_mold_risk"]
    assert "navigation_path" not in by_kind["device_fault"]
    assert "navigation_path" not in by_kind["carbon_filter_replace"]

    # Blank CONF_LEAK_SENSOR suppresses leak_sensor_unavailable alert.
    entry_blank_leak = _make_entry(
        "01BLANKLEAK02",
        name="Blank Leak Tent",
        options={CONF_LEAK_SENSOR: "   "},
        runtime_data=_make_runtime_data(
            lung_room_subentry=lr_sub,
            irrigation_zones=(irr_named,),
        ),
        hass=hass,
    )
    _register_entity(
        entity_reg,
        entry=entry_blank_leak,
        domain="sensor",
        key="irrigation_status",
        subentry_id="zone_1",
    )
    # Also covers lung_room_subentry present without a lung_room_mold_risk entity.
    assert _build_status_alert_configs(entity_reg, entry_blank_leak) == []

    # _with_alert_context trims non-blank context and omits None/blank.
    alert_none: StatusAlertConfigPayload = {"entity": "sensor.x", "kind": "curing_burp_needed"}
    alert_blank: StatusAlertConfigPayload = {"entity": "sensor.x", "kind": "curing_burp_needed"}
    alert_label: StatusAlertConfigPayload = {"entity": "sensor.x", "kind": "curing_burp_needed"}
    assert _with_alert_context(alert_none, None) == {
        "entity": "sensor.x",
        "kind": "curing_burp_needed",
    }
    assert _with_alert_context(alert_blank, "   ") == {
        "entity": "sensor.x",
        "kind": "curing_burp_needed",
    }
    assert _with_alert_context(alert_label, "  Jar A  ") == {
        "entity": "sensor.x",
        "kind": "curing_burp_needed",
        "context": "Jar A",
    }


async def test_build_status_tiles_minimal_full_and_missing_status(hass: HomeAssistant) -> None:
    """Build status tile cleanly across missing-status, minimal, and full-telemetry configs."""
    entry = _make_entry("01STATTILES01", name="Status Tent", hass=hass)
    entity_reg = er.async_get(hass)

    # Missing status entity returns empty list.
    assert _build_status_tiles(entity_reg, entry) == []

    # Minimal card: no telemetry, blank language, None field_guide_path, no optional entities/alerts.
    e_status = _register_entity(entity_reg, entry=entry, domain="sensor", key="status")
    minimal = _build_status_tiles(
        entity_reg,
        entry,
        language="   ",
        field_guide_path="   ",
        show_telemetry=False,
    )
    assert minimal == [
        {
            "type": "custom:kraut-control-status-card",
            "entity": e_status.entity_id,
            "grid_options": {"columns": "full", "rows": "auto"},
            "field_guide_path": None,
        }
    ]

    # Full card: telemetry, normalized language, optional timers/resume, and integrated alerts.
    e_resume = _register_entity(entity_reg, entry=entry, domain="button", key="resume_autopilot")
    e_maint = _register_entity(
        entity_reg, entry=entry, domain="sensor", key="maintenance_pause_ends_at"
    )
    e_hold = _register_entity(entity_reg, entry=entry, domain="sensor", key="manual_hold_ends_at")
    e_fault = _register_entity(entity_reg, entry=entry, domain="binary_sensor", key="device_fault")

    full = _build_status_tiles(
        entity_reg,
        entry,
        language="de-AT",
        standalone=True,
        sidebar_enabled=True,
        journal_path="  /kraut-control/status_tent-journal  ",
        devices_path=" /kraut-control/status_tent-devices ",
        lung_room_path="   ",
        field_guide_path="  /kraut-control/field-guide  ",
        show_telemetry=True,
    )
    assert full == [
        {
            "type": "custom:kraut-control-status-card",
            "entity": e_status.entity_id,
            "grid_options": {"columns": "full", "rows": "auto"},
            "growbox": "Status Tent",
            "show_telemetry": True,
            "devices_path": "/kraut-control/status_tent-devices",
            "journal_path": "/kraut-control/status_tent-journal",
            "language": "de",
            "field_guide_path": "/kraut-control/field-guide",
            "resume_entity": e_resume.entity_id,
            "maintenance_pause_ends_entity": e_maint.entity_id,
            "manual_hold_ends_entity": e_hold.entity_id,
            "alerts": [
                {
                    "entity": e_fault.entity_id,
                    "kind": "device_fault",
                    "severity": "error",
                    "detail_attribute": "fault_summary",
                    "navigation_path": "/kraut-control/status_tent-devices",
                }
            ],
        }
    ]
