"""Unit and integration tests for top-level Lovelace dashboard, view, and section builders."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast

import pytest
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util.yaml import dump as yaml_dump

from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_ROOM_RH_PCT,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DEFAULT_NAME,
    IRRIGATION_MODE_INTERVAL,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.frontend.const import (
    ACTIVITY_VIEW_PATH,
    DASHBOARD_URL_PATH,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_ACTIVITY_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
    SETTINGS_VIEW_PATH,
)
from custom_components.kraut_control.frontend.dashboard.common import OVERVIEW_VIEW_PATH
from custom_components.kraut_control.frontend.dashboard.views import (
    _SECTION_BUILDERS,
    _active_coordinator,
    _arrange_growbox_secondary_columns,
    _build_global_activity_subview,
    _build_growbox_activity_subview,
    _build_growbox_devices_subview,
    _build_growbox_journal_subview,
    _build_growbox_view,
    _build_multi_tent_overview_view,
    _build_overview_card,
    _build_settings_card,
    _build_settings_view,
    _build_standalone_field_guide_view,
    _clean_view_path,
    _fallback_view,
    _has_lung_room,
    _normalize_strategy_key,
    _resolve_language,
    _section_cards,
    _show_field_guide,
    _valid_column_span,
    build_dashboard_config,
    build_section_config,
    build_view_config,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
)

from ._helpers import make_growbox_entry
from ._stubs import make_runtime_data

_EN_LABELS: Mapping[str, str] = t_section("en", "dashboard")
_DE_LABELS: Mapping[str, str] = t_section("de", "dashboard")


def _make_stub_entry(
    hass: HomeAssistant,
    *,
    name: str = "Stub Tent",
    entry_id: str = "01KRAUTVIEWSSTUB000001",
    options: dict[str, Any] | None = None,
    runtime_data: Any = None,
    state: ConfigEntryState = ConfigEntryState.LOADED,
    disabled_by: ConfigEntryDisabler | None = None,
) -> KrautControlConfigEntry:
    """Register a lightweight config entry with controlled lifecycle state and runtime data."""
    entry = make_growbox_entry(
        name=name,
        entry_id=entry_id,
        options=options,
    )
    entry.add_to_hass(hass)
    entry.mock_state(hass, state)
    if disabled_by is not None:
        object.__setattr__(entry, "disabled_by", disabled_by)
    if runtime_data is not None:
        entry.runtime_data = runtime_data
    return cast(KrautControlConfigEntry, entry)


def _seed_full_states(hass: HomeAssistant, prefix: str = "vw") -> None:
    """Populate HA states for a fully equipped test growbox."""
    hass.states.async_set(f"sensor.{prefix}_t", "24.0")
    hass.states.async_set(f"sensor.{prefix}_h", "54.0")
    hass.states.async_set(f"sensor.{prefix}_rt", "21.0")
    hass.states.async_set(f"sensor.{prefix}_rh", "48.0")
    hass.states.async_set(f"sensor.{prefix}_ppfd", "520.0")
    hass.states.async_set(f"sensor.{prefix}_power", "210.0")
    hass.states.async_set(f"sensor.{prefix}_jar_rh", "61.0")
    hass.states.async_set(f"camera.{prefix}_cam", "idle")
    hass.states.async_set(
        f"light.{prefix}_led",
        "on",
        {"brightness": 220, "supported_color_modes": ["brightness"]},
    )
    hass.states.async_set(f"fan.{prefix}_ex", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set(f"fan.{prefix}_circ", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set(f"valve.{prefix}_irr", "closed", {"supported_features": 0})


async def _setup_full_entry(
    hass: HomeAssistant,
    *,
    name: str = "Alpha Tent",
    entry_id: str | None = None,
    prefix: str = "vw",
    initial_phase: str = "early_flower",
    with_lung_room: bool = True,
    with_irrigation: bool = True,
    with_curing: bool = True,
    with_camera: bool = True,
    with_light: bool = True,
    options: dict[str, Any] | None = None,
) -> KrautControlConfigEntry:
    """Set up a real KrautControl entry with configurable optional subsystems."""
    _seed_full_states(hass, prefix)
    subentries: list[dict[str, Any]] = []
    if with_lung_room:
        subentries.append(
            {
                "subentry_id": f"{prefix}_lr_sub",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": f"{prefix}_grow_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Grow Room",
                        CONF_ROOM_TEMP_SENSORS: [f"sensor.{prefix}_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: [f"sensor.{prefix}_rh"],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        )
    if with_irrigation:
        subentries.append(
            {
                "subentry_id": f"{prefix}_irr_sub",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Main Pot",
                "unique_id": f"{prefix}_main_pot",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Main Pot",
                        CONF_IRRIGATION_ACTUATOR: f"valve.{prefix}_irr",
                        CONF_SUBSTRATE_TYPE: "coco_rockwool",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    }
                ),
            }
        )
    if with_curing:
        subentries.append(
            {
                "subentry_id": f"{prefix}_jar_sub",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar One",
                "unique_id": f"{prefix}_jar_one",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Jar One",
                        CONF_CONTAINER_HUMIDITY_SENSOR: f"sensor.{prefix}_jar_rh",
                        CONF_BURP_ALERT_RH_PCT: 62.0,
                    }
                ),
            }
        )
    merged_options: dict[str, Any] = {
        CONF_PPFD_SENSOR: f"sensor.{prefix}_ppfd",
        CONF_POWER_SENSOR: f"sensor.{prefix}_power",
    }
    if with_camera:
        merged_options[CONF_TENT_CAMERAS] = [{"entity_id": f"camera.{prefix}_cam"}]
    if options is not None:
        merged_options.update(options)

    entry = make_growbox_entry(
        entry_id=entry_id,
        name=name,
        temp_sensors=(f"sensor.{prefix}_t",),
        humidity_sensors=(f"sensor.{prefix}_h",),
        grow_light=f"light.{prefix}_led" if with_light else None,
        exhaust_fan=f"fan.{prefix}_ex",
        circulation_fans=(f"fan.{prefix}_circ",),
        initial_phase=initial_phase,
        operating_mode="autopilot",
        options=merged_options,
        subentries_data=subentries or None,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return cast(KrautControlConfigEntry, entry)


# ---------------------------------------------------------------------------
# Coercion, normalization, coordinator guards, and small card builders
# ---------------------------------------------------------------------------


def test_language_strategy_key_column_span_and_path_helpers(hass: HomeAssistant) -> None:
    """Verify opt_str normalization for language, keys, column_span, and view paths."""
    hass.config.language = "de"
    assert _resolve_language(hass, "en-US") == "en"
    assert _resolve_language(hass, "  de-AT  ") == "de"
    # Blank or non-string overrides must fall back to Home Assistant's configured language.
    assert _resolve_language(hass, None) == "de"
    assert _resolve_language(hass, "") == "de"
    assert _resolve_language(hass, "   ") == "de"
    assert _resolve_language(hass, cast(Any, 42)) == "de"

    assert _normalize_strategy_key("  Lung-Rooms  ", default="growbox") == "lung_rooms"
    assert _normalize_strategy_key("   ", default="growbox") == "growbox"
    assert _normalize_strategy_key(None, default="cockpit") == "cockpit"
    assert _normalize_strategy_key(123, default="cockpit") == "cockpit"

    assert _valid_column_span(2) == 2
    assert _valid_column_span(1) == 1
    for invalid_span in (None, 0, -2, True, False, "2"):
        assert _valid_column_span(cast(Any, invalid_span)) is None

    entry = _make_stub_entry(hass, entry_id="01PATHFALLBACK00001")
    assert _clean_view_path("  / tent_a  ", entry) == "tent_a"
    assert _clean_view_path("///", entry) == "01pathfallback00001"
    assert _clean_view_path("   ", entry) == "01pathfallback00001"
    blank_id_entry = _make_stub_entry(hass, entry_id="   ")
    assert _clean_view_path("   ", blank_id_entry) == "growbox"

    # _section_cards skips invalid inputs and deep-clones mapping cards cleanly.
    assert _section_cards(None) == []
    assert _section_cards({"type": "grid"}) == []
    assert _section_cards({"cards": "not_a_list"}) == []
    shared_nested = {"columns": "full"}
    orig_card = {"type": "tile", "grid_options": shared_nested}
    cloned = _section_cards({"cards": [orig_card, "malformed", 99]})
    assert cloned == [{"type": "tile", "grid_options": {"columns": "full"}}]
    assert cloned[0] is not orig_card
    assert cloned[0]["grid_options"] is not shared_nested


def test_coordinator_guards_and_strict_field_guide_option(hass: HomeAssistant) -> None:
    """Verify lifecycle/runtime guards and strict boolean show_field_guide evaluation."""
    lung_sub = ConfigSubentry(
        data=MappingProxyType({CONF_ROOM_NAME: "Room A"}),
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Room A",
        unique_id="room_a",
        subentry_id="lr_1",
    )

    not_loaded = _make_stub_entry(
        hass,
        entry_id="01GUARD_NOTLOADED01",
        state=ConfigEntryState.NOT_LOADED,
        runtime_data=make_runtime_data(lung_room_subentry=lung_sub),
    )
    disabled = _make_stub_entry(
        hass,
        entry_id="01GUARD_DISABLED002",
        disabled_by=ConfigEntryDisabler.USER,
        runtime_data=make_runtime_data(lung_room_subentry=lung_sub),
    )
    no_runtime = _make_stub_entry(hass, entry_id="01GUARD_NORUNTIME03", runtime_data=None)
    wrong_runtime = _make_stub_entry(
        hass,
        entry_id="01GUARD_WRONGTYPE04",
        runtime_data=SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False)),
    )
    unloading = _make_stub_entry(
        hass,
        entry_id="01GUARD_UNLOADING05",
        runtime_data=make_runtime_data(is_unloading=True, lung_room_subentry=lung_sub),
    )
    active_no_lr = _make_stub_entry(
        hass,
        entry_id="01GUARD_ACTIVE_NLR6",
        runtime_data=make_runtime_data(lung_room_subentry=None),
    )
    active_lr = _make_stub_entry(
        hass,
        entry_id="01GUARD_ACTIVE_LR07",
        runtime_data=make_runtime_data(lung_room_subentry=lung_sub),
    )

    for inactive in (not_loaded, disabled, no_runtime, wrong_runtime, unloading):
        assert _active_coordinator(inactive) is None
        assert _has_lung_room(inactive) is False

    assert _active_coordinator(active_no_lr) is not None
    assert _has_lung_room(active_no_lr) is False
    assert _active_coordinator(active_lr) is not None
    assert _has_lung_room(active_lr) is True

    # Strict bool check: only explicit False disables Field Guide; invalid types default to True.
    assert (
        _show_field_guide(
            _make_stub_entry(hass, entry_id="01FG_FALSE", options={CONF_SHOW_FIELD_GUIDE: False})
        )
        is False
    )
    for raw_opt in (True, None, 0, "", "false"):
        ent = _make_stub_entry(
            hass,
            entry_id=f"01FG_{type(raw_opt).__name__}_{raw_opt}",
            options={CONF_SHOW_FIELD_GUIDE: raw_opt},
        )
        assert _show_field_guide(ent) is True


def test_card_and_fallback_builders_normalize_strings_bools_and_fresh_dicts() -> None:
    """Verify overview/settings/nav/fallback builders normalize inputs with zero shared dicts."""
    ov_a = _build_overview_card(
        growbox="   ",
        language="de-AT",
        field_guide_path="   ",
        navigation_path="   ",
    )
    ov_b = _build_overview_card(
        growbox="  Tent A  ",
        language="en",
        field_guide_path="  /kraut-control/field-guide  ",
        navigation_path="  /kraut-control/tent_a  ",
    )
    assert ov_a == {
        "type": "custom:kraut-control-overview-card",
        "growbox": DEFAULT_NAME,
        "language": "de",
        "show_camera": True,
        "field_guide_path": None,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    assert ov_b == {
        "type": "custom:kraut-control-overview-card",
        "growbox": "Tent A",
        "language": "en",
        "show_camera": True,
        "field_guide_path": "/kraut-control/field-guide",
        "navigation_path": "/kraut-control/tent_a",
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    assert ov_a["grid_options"] is not ov_b["grid_options"]

    assert _build_settings_card(language="de-CH", growbox="   ") == {
        "type": "custom:kraut-control-settings-card",
        "scope": "all",
        "language": "de",
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    assert _build_settings_card(language="en", growbox="  Tent A  ") == {
        "type": "custom:kraut-control-settings-card",
        "scope": "growbox",
        "growbox": "Tent A",
        "language": "en",
        "grid_options": {"columns": "full", "rows": "auto"},
    }

    settings_view = _build_settings_view(
        labels=_DE_LABELS,
        language="de-DE",
        growbox="  Tent A  ",
        show_icon_and_title=cast(Any, "yes"),
    )
    assert settings_view["path"] == SETTINGS_VIEW_PATH
    assert settings_view["show_icon_and_title"] is False
    assert settings_view["sections"][0]["cards"][0]["growbox"] == "Tent A"

    fb_default = _fallback_view("Notice", title="   ", path="   ")
    assert fb_default["title"] == "KrautControl"
    assert fb_default["path"] == DASHBOARD_URL_PATH
    fb_custom = _fallback_view("Notice", title="  Custom  ", path="  custom-path  ")
    assert fb_custom["title"] == "Custom"
    assert fb_custom["path"] == "custom-path"


def test_multi_tent_overview_view_path_constant_missing_paths_and_strict_bools(
    hass: HomeAssistant,
) -> None:
    """Verify Overview view uses OVERVIEW_VIEW_PATH, skips missing paths, and avoids anchors."""
    e1 = _make_stub_entry(hass, name="Tent One", entry_id="01OV_ONE00000001")
    e2 = _make_stub_entry(hass, name="Tent Two", entry_id="01OV_TWO00000002")
    e3 = _make_stub_entry(hass, name="Tent Three", entry_id="01OV_THREE000003")

    view_two = _build_multi_tent_overview_view(
        [e1, e2],
        entry_paths={e1.entry_id: "tent_one"},
        labels=_EN_LABELS,
        language="en",
        standalone=False,
        sidebar_enabled=True,
        field_guide_path="field-guide",
    )
    assert view_two["path"] == OVERVIEW_VIEW_PATH
    assert view_two["max_columns"] == 2
    assert view_two["sections"][0]["column_span"] == 2
    assert view_two["sections"][0]["cards"][0]["badges"] == [
        {
            "type": "button",
            "icon": "mdi:history",
            "label": _EN_LABELS["open_activity"],
            "text": _EN_LABELS["subview_activity"],
            "tap_action": {"action": "navigate", "navigation_path": ACTIVITY_VIEW_PATH},
        }
    ]
    assert view_two["sections"][1]["cards"][0]["navigation_path"] == "tent_one"
    assert "navigation_path" not in view_two["sections"][2]["cards"][0]

    # 3 entries -> max_columns=3; non-bool truthy standalone/sidebar_enabled treated as False -> no dead badge.
    view_three = _build_multi_tent_overview_view(
        [e1, e2, e3],
        entry_paths={e1.entry_id: "tent_one", e2.entry_id: "  ", e3.entry_id: "tent_three"},
        labels=_DE_LABELS,
        language="de-AT",
        standalone=True,
        sidebar_enabled=cast(Any, "true"),
        field_guide_path="   ",
    )
    assert view_three["max_columns"] == 3
    assert len(view_three["sections"]) == 3
    assert view_three["sections"][0]["cards"][0]["language"] == "de"
    assert view_three["sections"][0]["cards"][0]["field_guide_path"] is None
    assert "navigation_path" not in view_three["sections"][0]["cards"][0]
    assert "navigation_path" not in view_three["sections"][1]["cards"][0]

    # Standalone with sidebar enabled emits absolute /kraut-control/<slug> links and zero anchors.
    view_abs = _build_multi_tent_overview_view(
        [e1, e2],
        entry_paths={e1.entry_id: "tent_one", e2.entry_id: "tent_two"},
        labels=_EN_LABELS,
        language="en",
        standalone=True,
        sidebar_enabled=True,
        field_guide_path="/kraut-control/field-guide",
    )
    assert view_abs["sections"][0]["cards"][0]["badges"][0]["tap_action"]["navigation_path"] == (
        f"/{DASHBOARD_URL_PATH}/{ACTIVITY_VIEW_PATH}"
    )
    assert view_abs["sections"][1]["cards"][0]["navigation_path"] == "/kraut-control/tent_one"
    assert view_abs["sections"][2]["cards"][0]["navigation_path"] == "/kraut-control/tent_two"

    # Single-entry standalone overview omits global activity header (no global activity subview exists).
    view_single = _build_multi_tent_overview_view(
        [e1],
        entry_paths={e1.entry_id: "tent_one"},
        labels=_EN_LABELS,
        language="en",
        standalone=True,
        sidebar_enabled=True,
    )
    assert len(view_single["sections"]) == 1
    assert view_single["sections"][0]["cards"][0]["type"] == "custom:kraut-control-overview-card"

    dumped = yaml_dump(view_abs)
    assert "&id" not in dumped
    assert "*id" not in dumped


def test_global_and_growbox_activity_subview_builders(hass: HomeAssistant) -> None:
    """Verify global and per-growbox Activity subviews in built-in and standalone modes."""
    entry = _make_stub_entry(hass, name="Solo Tent", entry_id="01ACT_SUBV000001")

    global_builtin = _build_global_activity_subview(
        labels=_EN_LABELS,
        language="en-US",
        field_guide_path="field-guide",
    )
    assert global_builtin["subview"] is True
    assert global_builtin["back_path"] == OVERVIEW_VIEW_PATH
    assert global_builtin["path"] == ACTIVITY_VIEW_PATH
    assert global_builtin["sections"][0]["column_span"] == 2
    assert global_builtin["sections"][0]["cards"][1]["scope"] == "all"

    global_standalone = _build_global_activity_subview(
        labels=_DE_LABELS,
        language="de-AT",
        standalone=True,
    )
    assert global_standalone["subview"] is False
    assert "back_path" not in global_standalone
    assert global_standalone["sections"][0]["cards"][1]["language"] == "de"

    tent_builtin = _build_growbox_activity_subview(
        entry,
        view_path="  /solo_tent  ",
        labels=_EN_LABELS,
        language="en",
        field_guide_path="field-guide",
    )
    assert tent_builtin["subview"] is True
    assert tent_builtin["back_path"] == "solo_tent"
    assert tent_builtin["path"] == "solo_tent-activity"
    assert tent_builtin["title"] == f"Solo Tent · {_EN_LABELS['subview_activity']}"
    assert tent_builtin["sections"][0]["cards"][1]["scope"] == "growbox"
    assert tent_builtin["sections"][0]["cards"][1]["growbox"] == "Solo Tent"
    assert tent_builtin["sections"][0]["cards"][1]["include_linked_lung_room"] is False

    tent_standalone = _build_growbox_activity_subview(
        entry,
        view_path="solo_tent",
        labels=_EN_LABELS,
        language="en",
        standalone=True,
    )
    assert tent_standalone["subview"] is False
    assert "back_path" not in tent_standalone


# ---------------------------------------------------------------------------
# _arrange_growbox_secondary_columns
# ---------------------------------------------------------------------------


def _sec(tag: str) -> dict[str, Any]:
    """Build a tagged Lovelace grid section fixture for column-arrangement assertions."""
    return {
        "type": "grid",
        "cards": [
            {
                "type": "markdown",
                "content": tag,
                "grid_options": {"columns": "full", "rows": "auto"},
            }
        ],
    }


def _tags(cards: list[dict[str, Any]]) -> list[str]:
    return [str(card["content"]) for card in cards]


def test_arrange_growbox_secondary_columns_covers_all_placement_branches_and_clones() -> None:
    """Verify every lit/unlit and active/post-harvest branch plus deep-clone isolation."""
    # 1) Lit, active growth: full set -> Col2 Canopy+Irr, Col3 Light+Cam, Overflow Drying.
    canopy = _sec("canopy")
    lighting = _sec("lighting")
    camera = _sec("camera")
    irrigation = _sec("irrigation")
    drying = _sec("drying")
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=canopy,
        lighting_sec=lighting,
        camera_sec=camera,
        irrigation_sec=irrigation,
        drying_curing_sec=drying,
        is_post_harvest=False,
    )
    assert _tags(col2) == ["canopy", "irrigation"]
    assert _tags(col3) == ["lighting", "camera"]
    assert overflow is not None and _tags(overflow["cards"]) == ["drying"]
    # Returned dicts are independent deep copies (no shared mutable aliases or YAML anchors).
    assert col2[0] is not canopy["cards"][0]
    assert overflow is not drying
    assert overflow["cards"][0] is not drying["cards"][0]
    exported = yaml_dump({"col2": col2, "col3": col3, "overflow": overflow})
    assert "&id" not in exported
    assert "*id" not in exported

    # 2) Lit, active growth: Camera + Drying (no Irrigation) -> Drying falls back into Col2.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=_sec("lighting"),
        camera_sec=_sec("camera"),
        irrigation_sec=None,
        drying_curing_sec=_sec("drying"),
        is_post_harvest=False,
    )
    assert _tags(col2) == ["canopy", "drying"]
    assert _tags(col3) == ["lighting", "camera"]
    assert overflow is None

    # 3) Lit, active growth: Irrigation + Drying (no Camera) -> Col3 Light+Drying, Col2 Canopy+Irr.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=_sec("lighting"),
        camera_sec=None,
        irrigation_sec=_sec("irrigation"),
        drying_curing_sec=_sec("drying"),
        is_post_harvest=False,
    )
    assert _tags(col2) == ["canopy", "irrigation"]
    assert _tags(col3) == ["lighting", "drying"]
    assert overflow is None

    # 4) Lit, active growth: Irrigation only (no Camera/Drying) -> Col3 Light+Irr.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=_sec("lighting"),
        camera_sec=None,
        irrigation_sec=_sec("irrigation"),
        drying_curing_sec=None,
        is_post_harvest=False,
    )
    assert _tags(col2) == ["canopy"]
    assert _tags(col3) == ["lighting", "irrigation"]
    assert overflow is None

    # 5) Lit, active growth: Light only (no other sections).
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=None,
        lighting_sec=_sec("lighting"),
        camera_sec=None,
        irrigation_sec=None,
        drying_curing_sec=None,
        is_post_harvest=False,
    )
    assert col2 == []
    assert _tags(col3) == ["lighting"]
    assert overflow is None

    # 6) Lit, post-harvest: full set -> Drying promoted into Col2, Irrigation overflows.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=_sec("lighting"),
        camera_sec=_sec("camera"),
        irrigation_sec=_sec("irrigation"),
        drying_curing_sec=_sec("drying"),
        is_post_harvest=True,
    )
    assert _tags(col2) == ["canopy", "drying"]
    assert _tags(col3) == ["lighting", "camera"]
    assert overflow is not None and _tags(overflow["cards"]) == ["irrigation"]

    # 7) Lit, post-harvest: no Camera -> Drying stays in Col2, Irrigation moves to Col3.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=_sec("lighting"),
        camera_sec=None,
        irrigation_sec=_sec("irrigation"),
        drying_curing_sec=_sec("drying"),
        is_post_harvest=True,
    )
    assert _tags(col2) == ["canopy", "drying"]
    assert _tags(col3) == ["lighting", "irrigation"]
    assert overflow is None

    # 8) Lit, post-harvest: Drying only (no Camera/Irrigation) -> Drying stays in Col2 under Canopy.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=_sec("lighting"),
        camera_sec=None,
        irrigation_sec=None,
        drying_curing_sec=_sec("drying"),
        is_post_harvest=True,
    )
    assert _tags(col2) == ["canopy", "drying"]
    assert _tags(col3) == ["lighting"]
    assert overflow is None

    # 9) Non-bool truthy is_post_harvest must behave as False (active growth priority).
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=_sec("lighting"),
        camera_sec=_sec("camera"),
        irrigation_sec=_sec("irrigation"),
        drying_curing_sec=_sec("drying"),
        is_post_harvest=cast(Any, "true"),
    )
    assert _tags(col2) == ["canopy", "irrigation"]
    assert overflow is not None and _tags(overflow["cards"]) == ["drying"]

    # 10) Lightless: Drying + Camera + Irrigation -> Col3 Drying+Camera, Col2 Canopy+Irrigation.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=None,
        camera_sec=_sec("camera"),
        irrigation_sec=_sec("irrigation"),
        drying_curing_sec=_sec("drying"),
        is_post_harvest=True,
    )
    assert _tags(col2) == ["canopy", "irrigation"]
    assert _tags(col3) == ["drying", "camera"]
    assert overflow is None

    # 11) Lightless: Drying + Irrigation (no Camera) -> Col3 Drying, Col2 Canopy+Irrigation.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=None,
        camera_sec=None,
        irrigation_sec=_sec("irrigation"),
        drying_curing_sec=_sec("drying"),
        is_post_harvest=False,
    )
    assert _tags(col2) == ["canopy", "irrigation"]
    assert _tags(col3) == ["drying"]
    assert overflow is None

    # 12) Lightless: Irrigation only -> Irrigation moves to Col3.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=None,
        camera_sec=None,
        irrigation_sec=_sec("irrigation"),
        drying_curing_sec=None,
        is_post_harvest=False,
    )
    assert _tags(col2) == ["canopy"]
    assert _tags(col3) == ["irrigation"]
    assert overflow is None

    # 13) Lightless: nothing configured -> empty Col3.
    col2, col3, overflow = _arrange_growbox_secondary_columns(
        canopy_sec=_sec("canopy"),
        lighting_sec=None,
        camera_sec=None,
        irrigation_sec=None,
        drying_curing_sec=None,
        is_post_harvest=False,
    )
    assert _tags(col2) == ["canopy"]
    assert col3 == []
    assert overflow is None


# ---------------------------------------------------------------------------
# Direct view/subview builders & inactive entry guards
# ---------------------------------------------------------------------------


def test_direct_growbox_view_devices_and_guide_guard_inactive_entries(
    hass: HomeAssistant,
) -> None:
    """Direct builder calls degrade gracefully on unloaded/unloading/missing-runtime entries."""
    entity_reg = er.async_get(hass)
    unloading = _make_stub_entry(
        hass,
        name="Teardown Tent",
        entry_id="01TEARDOWN00000001",
        runtime_data=make_runtime_data(is_unloading=True),
    )
    no_runtime = _make_stub_entry(
        hass,
        name="Unloaded Tent",
        entry_id="01UNLOADED00000002",
        runtime_data=None,
    )

    gb_view = _build_growbox_view(
        entity_reg,
        unloading,
        view_path="  / teardown_tent  ",
        labels=_EN_LABELS,
        language="en",
    )
    assert gb_view == {
        "type": "sections",
        "title": "Teardown Tent",
        "path": "teardown_tent",
        "icon": "mdi:greenhouse",
        "show_icon_and_title": True,
        "max_columns": 2,
        "sections": [
            {
                "type": "grid",
                "cards": [{"type": "markdown", "content": _EN_LABELS["empty_md"]}],
            }
        ],
    }

    dev_view = _build_growbox_devices_subview(
        no_runtime,
        view_path="   ",
        labels=_EN_LABELS,
        language="en",
        standalone=False,
    )
    assert dev_view["subview"] is True
    assert dev_view["back_path"] == "01unloaded00000002"
    assert dev_view["path"] == "01unloaded00000002-devices"
    assert dev_view["sections"][0]["cards"][0]["type"] == "markdown"

    # Standalone field guide view filters out inactive entries without crashing.
    fg_view = _build_standalone_field_guide_view(
        hass,
        entity_reg,
        [unloading, no_runtime],
        growbox="Teardown Tent",
        labels=_DE_LABELS,
        language="de-AT",
        sidebar_enabled=True,
    )
    assert fg_view["path"] == FIELD_GUIDE_VIEW_PATH
    assert fg_view["sections"][0]["cards"][0]["language"] == "de"
    assert "tent_contexts" not in fg_view["sections"][0]["cards"][0]


async def test_growbox_view_and_subviews_direct_edge_branches(hass: HomeAssistant) -> None:
    """Exercise direct growbox view (col2/col3/overflow/empty), journal tip toggle, & devices."""
    entry = await _setup_full_entry(hass, name="Direct Tent", prefix="dir")
    entity_reg = er.async_get(hass)

    # Full growbox view with all 4 sections (Cockpit, Col2, Col3, Overflow) -> max_columns=3.
    full_view = _build_growbox_view(
        entity_reg,
        entry,
        view_path="  /direct_tent  ",
        labels=_EN_LABELS,
        language="en-US",
        standalone=False,
        sidebar_enabled=True,
        field_guide_path="  field-guide  ",
    )
    assert full_view["path"] == "direct_tent"
    assert full_view["max_columns"] == 3
    assert len(full_view["sections"]) == 4

    # Journal subview with show_field_guide=True includes phase tip; False keeps only run lifecycle.
    journal_with_tip = _build_growbox_journal_subview(
        entry,
        view_path="direct_tent",
        labels=_EN_LABELS,
        language="en",
        standalone=False,
        sidebar_enabled=True,
    )
    assert journal_with_tip["subview"] is True
    assert journal_with_tip["back_path"] == "direct_tent"
    assert any(
        c.get("type") == "custom:kraut-control-phase-tip-card"
        for c in journal_with_tip["sections"][1]["cards"]
    )

    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_SHOW_FIELD_GUIDE: False},
    )
    journal_no_tip = _build_growbox_journal_subview(
        entry,
        view_path="direct_tent",
        labels=_EN_LABELS,
        language="en",
        standalone=True,
        sidebar_enabled=False,
    )
    assert journal_no_tip["subview"] is False
    assert "back_path" not in journal_no_tip
    assert [c.get("type") for c in journal_no_tip["sections"][1]["cards"]] == [
        "heading",
        "custom:kraut-control-run-card",
    ]

    # Growbox view with NO canopy, lighting, camera, irrigation, or drying -> single Cockpit section.
    minimal = await _setup_full_entry(
        hass,
        name="Minimal Direct",
        prefix="mdir",
        with_lung_room=False,
        with_irrigation=False,
        with_curing=False,
        with_camera=False,
        with_light=False,
    )
    for item in er.async_entries_for_config_entry(entity_reg, minimal.entry_id):
        if item.unique_id.endswith(
            ("leaf_vpd", "canopy_temperature", "canopy_humidity", "daily_light_integral")
        ):
            entity_reg.async_update_entity(
                item.entity_id, disabled_by=er.RegistryEntryDisabler.USER
            )
    cockpit_only = _build_growbox_view(
        entity_reg,
        minimal,
        view_path="minimal_direct",
        labels=_EN_LABELS,
        language="en",
    )
    assert len(cockpit_only["sections"]) == 1
    assert cockpit_only["max_columns"] == 3

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_unload(minimal.entry_id)


# ---------------------------------------------------------------------------
# build_dashboard_config
# ---------------------------------------------------------------------------


async def test_build_dashboard_config_empty_inactive_and_whitespace_language(
    hass: HomeAssistant,
) -> None:
    """Return empty-state dashboard when entries are absent or inactive and honor hass locale."""
    hass.config.language = "de"
    _make_stub_entry(
        hass,
        entry_id="01DASH_NOTLOADED1",
        state=ConfigEntryState.NOT_LOADED,
        runtime_data=make_runtime_data(),
    )
    _make_stub_entry(
        hass,
        entry_id="01DASH_UNLOADING2",
        runtime_data=make_runtime_data(is_unloading=True),
    )

    empty = build_dashboard_config(hass, language="   ")
    assert empty == {
        "title": "KrautControl",
        "views": [
            {
                "type": "sections",
                "title": "KrautControl",
                "path": DASHBOARD_URL_PATH,
                "icon": "mdi:sprout",
                "max_columns": 2,
                "sections": [
                    {
                        "type": "grid",
                        "cards": [{"type": "markdown", "content": _DE_LABELS["empty_md"]}],
                    }
                ],
            }
        ],
    }


@pytest.mark.parametrize("raw_guide_opt", [None, 0, "", "false"])
async def test_build_dashboard_config_non_bool_show_field_guide_does_not_crash(
    hass: HomeAssistant,
    raw_guide_opt: object,
) -> None:
    """Strict bool option handling prevents IndexError when show_field_guide has invalid type."""
    entry = await _setup_full_entry(
        hass,
        name="Option Guard Tent",
        prefix="optg",
        with_lung_room=False,
        with_irrigation=False,
        with_curing=False,
        with_camera=False,
        options={CONF_SHOW_FIELD_GUIDE: raw_guide_opt},
    )

    dash = build_dashboard_config(hass, language="en", include_settings=True)
    paths = [v["path"] for v in dash["views"]]
    assert FIELD_GUIDE_VIEW_PATH in paths
    assert SETTINGS_VIEW_PATH in paths

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_build_dashboard_config_single_multi_guide_settings_and_yaml_anchors(
    hass: HomeAssistant,
) -> None:
    """Verify single vs multi-tent layout, mixed guide flags, strict include_settings, & YAML."""
    t1 = await _setup_full_entry(
        hass,
        name="Tent Alpha",
        prefix="d1",
        options={CONF_SHOW_FIELD_GUIDE: False},
    )

    # Single tent with show_field_guide=False and non-bool include_settings omits Overview/Guide/Settings.
    dash_single = build_dashboard_config(
        hass,
        language="en",
        include_settings=cast(Any, "yes"),
    )
    single_paths = [v["path"] for v in dash_single["views"]]
    assert OVERVIEW_VIEW_PATH not in single_paths
    assert FIELD_GUIDE_VIEW_PATH not in single_paths
    assert SETTINGS_VIEW_PATH not in single_paths
    assert LUNG_ROOMS_VIEW_PATH in single_paths

    # Add 2nd tent with show_field_guide=True -> Overview appears & Field Guide includes only Tent Beta.
    t2 = await _setup_full_entry(
        hass,
        name="Tent Beta",
        prefix="d2",
        with_lung_room=False,
        with_irrigation=False,
        with_curing=False,
        with_camera=False,
        options={CONF_SHOW_FIELD_GUIDE: True},
    )
    dash_two = build_dashboard_config(hass, language="en", include_settings=True)
    assert dash_two["views"][0]["path"] == OVERVIEW_VIEW_PATH
    assert dash_two["views"][0]["max_columns"] == 2
    assert dash_two["views"][1]["path"] == ACTIVITY_VIEW_PATH
    assert dash_two["views"][1]["subview"] is True
    assert dash_two["views"][1]["back_path"] == OVERVIEW_VIEW_PATH
    two_paths = {v["path"] for v in dash_two["views"]}
    assert {
        "tent_alpha-activity",
        "tent_beta-activity",
        LUNG_ROOMS_ACTIVITY_VIEW_PATH,
    } <= two_paths
    fg_view = next(v for v in dash_two["views"] if v["path"] == FIELD_GUIDE_VIEW_PATH)
    assert [ctx["name"] for ctx in fg_view["sections"][0]["cards"][0]["tent_contexts"]] == [
        "Tent Beta"
    ]
    assert dash_two["views"][-1]["path"] == SETTINGS_VIEW_PATH
    assert dash_two["views"][-1]["show_icon_and_title"] is False

    # Add 3rd and 4th tents -> Overview max_columns=3 and utility tabs compact to icon-only.
    t3 = await _setup_full_entry(
        hass,
        name="Tent Gamma",
        prefix="d3",
        with_lung_room=False,
        with_irrigation=False,
        with_curing=False,
        with_camera=False,
    )
    t4 = await _setup_full_entry(
        hass,
        name="Tent Delta",
        prefix="d4",
        with_lung_room=False,
        with_irrigation=False,
        with_curing=False,
        with_camera=False,
    )
    dash_four = build_dashboard_config(hass, language="en", include_settings=True)
    assert dash_four["views"][0]["max_columns"] == 3
    for utility_path in (LUNG_ROOMS_VIEW_PATH, FIELD_GUIDE_VIEW_PATH, SETTINGS_VIEW_PATH):
        util_view = next(v for v in dash_four["views"] if v["path"] == utility_path)
        assert util_view["show_icon_and_title"] is False

    exported_yaml = yaml_dump(dash_four)
    assert "&id" not in exported_yaml
    assert "*id" not in exported_yaml

    for entry in (t1, t2, t3, t4):
        assert await hass.config_entries.async_unload(entry.entry_id)


# ---------------------------------------------------------------------------
# build_view_config
# ---------------------------------------------------------------------------


async def test_build_view_config_all_views_fallbacks_and_edge_cases(
    hass: HomeAssistant,
) -> None:
    """Verify every standalone view key, normalization, empty state, and not-found fallback."""
    hass.config.language = "de"

    # 0 entries: field_guide still builds standalone; other views return empty fallback.
    fg_empty = build_view_config(hass, view="  Field-Guide  ", language="   ")
    assert fg_empty["path"] == FIELD_GUIDE_VIEW_PATH
    assert fg_empty["sections"][0]["cards"][0]["language"] == "de"
    empty_view = build_view_config(hass, view="   ", language="   ")
    assert empty_view["sections"][0]["cards"][0]["content"] == _DE_LABELS["empty_md"]

    # Set up tent without Lung Room first to exercise strategy_no_lung_rooms.
    t1 = await _setup_full_entry(
        hass,
        name="Solo Box",
        prefix="v1",
        with_lung_room=False,
        with_irrigation=False,
        with_curing=False,
        with_camera=False,
    )
    no_lr = build_view_config(hass, view="lung-rooms", language="en")
    assert no_lr["path"] == LUNG_ROOMS_VIEW_PATH
    assert no_lr["sections"][0]["cards"][0]["content"] == _EN_LABELS["strategy_no_lung_rooms"]

    # Set up second tent with Lung Room so every view branch executes.
    t2 = await _setup_full_entry(hass, name="Second Box", prefix="v2", with_lung_room=True)

    # Blank view defaults to "growbox"; standalone field_guide promotes requested growbox or falls back.
    default_view = build_view_config(hass, view="   ", growbox="  Second Box  ", language="en")
    assert default_view["title"] == "Second Box"

    fg_no_filter = build_view_config(hass, view="field_guide", growbox="   ", language="en")
    assert len(fg_no_filter["sections"][0]["cards"][0]["tent_contexts"]) == 2
    fg_promoted = build_view_config(hass, view="field_guide", growbox="Second Box", language="en")
    assert fg_promoted["sections"][0]["cards"][0]["tent_contexts"][0]["name"] == "Second Box"
    fg_missing = build_view_config(hass, view="field_guide", growbox="Ghost", language="en")
    assert fg_missing["path"] == FIELD_GUIDE_VIEW_PATH
    assert "Ghost" in fg_missing["sections"][0]["cards"][0]["content"]

    ov_view = build_view_config(hass, view="overview", language="en")
    assert ov_view["path"] == OVERVIEW_VIEW_PATH
    assert len(ov_view["sections"]) == 3
    assert ov_view["sections"][0]["column_span"] == 2
    assert ov_view["sections"][0]["cards"][0]["badges"][0]["tap_action"]["navigation_path"] == (
        f"/{DASHBOARD_URL_PATH}/{ACTIVITY_VIEW_PATH}"
    )

    act_all = build_view_config(hass, view="activity", growbox="   ", language="en")
    assert act_all["subview"] is False
    assert "back_path" not in act_all
    assert act_all["path"] == ACTIVITY_VIEW_PATH
    assert act_all["sections"][0]["cards"][1]["scope"] == "all"

    act_one = build_view_config(hass, view="activity", growbox="Second Box", language="en")
    assert act_one["subview"] is False
    assert "back_path" not in act_one
    assert act_one["path"] == "second_box-activity"
    assert act_one["sections"][0]["cards"][1]["scope"] == "growbox"
    assert act_one["sections"][0]["cards"][1]["growbox"] == "Second Box"
    assert act_one["sections"][0]["cards"][1]["include_linked_lung_room"] is True

    act_missing = build_view_config(hass, view="activity", growbox="Ghost", language="en")
    assert "Ghost" in act_missing["sections"][0]["cards"][0]["content"]

    settings_all = build_view_config(hass, view="settings", growbox="   ", language="en")
    assert settings_all["path"] == SETTINGS_VIEW_PATH
    assert settings_all["sections"][0]["cards"][0]["scope"] == "all"
    assert "growbox" not in settings_all["sections"][0]["cards"][0]

    settings_one = build_view_config(hass, view="settings", growbox="Second Box", language="en")
    assert settings_one["sections"][0]["cards"][0]["scope"] == "growbox"
    assert settings_one["sections"][0]["cards"][0]["growbox"] == "Second Box"

    settings_missing = build_view_config(hass, view="settings", growbox="Ghost", language="en")
    assert settings_missing["path"] == SETTINGS_VIEW_PATH
    assert "Ghost" in settings_missing["sections"][0]["cards"][0]["content"]

    lr_view = build_view_config(hass, view="lung-rooms", language="en")
    assert lr_view["path"] == LUNG_ROOMS_VIEW_PATH
    assert lr_view["title"] == "Grow Room"

    journal_view = build_view_config(hass, view="journal", growbox="Second Box", language="en")
    assert journal_view["subview"] is False
    assert "back_path" not in journal_view
    assert journal_view["path"] == "second_box-journal"

    devices_view = build_view_config(hass, view="devices", growbox="Second Box", language="en")
    assert devices_view["subview"] is False
    assert "back_path" not in devices_view
    assert devices_view["path"] == "second_box-devices"

    missing_gb = build_view_config(hass, view="growbox", growbox="Ghost", language="en")
    assert "Ghost" in missing_gb["sections"][0]["cards"][0]["content"]

    unknown_view = build_view_config(hass, view="bogus-view", language="en")
    assert "bogus_view" in unknown_view["sections"][0]["cards"][0]["content"]

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


# ---------------------------------------------------------------------------
# build_section_config
# ---------------------------------------------------------------------------


async def test_build_section_config_all_sections_validation_and_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Exercise all 19 sections, column_span guards, empty/unknown fallbacks, and YAML export."""
    hass.config.language = "de"

    # 0 entries: field_guide still builds; other sections return empty markdown.
    fg_empty = build_section_config(hass, section="  Field-Guide  ", language="   ")
    assert fg_empty["column_span"] == 2
    assert fg_empty["cards"][0]["type"] == "custom:kraut-control-field-guide-card"
    assert fg_empty["cards"][0]["language"] == "de"

    empty_sec = build_section_config(hass, section="   ", language="   ")
    assert empty_sec["cards"][0]["content"] == _DE_LABELS["empty_md"]

    full_entry = await _setup_full_entry(hass, name="Full Box", prefix="s1")
    bare_entry = await _setup_full_entry(
        hass,
        name="Bare Box",
        prefix="s2",
        with_lung_room=False,
        with_irrigation=False,
        with_curing=False,
        with_camera=False,
        with_light=False,
        options={CONF_REGISTER_SIDEBAR_DASHBOARD: True},
    )

    # Field Guide section with blank, valid, and unknown growbox.
    fg_all = build_section_config(hass, section="field_guide", growbox="   ", language="en")
    assert fg_all["cards"][0]["type"] == "custom:kraut-control-field-guide-card"
    fg_one = build_section_config(hass, section="field_guide", growbox="Full Box", language="en")
    assert fg_one["cards"][0]["tent_contexts"][0]["name"] == "Full Box"
    fg_missing = build_section_config(hass, section="field_guide", growbox="Ghost", language="en")
    assert "Ghost" in fg_missing["cards"][0]["content"]

    # Lung Room section (hyphenated key).
    lr_sec = build_section_config(hass, section="lung-room", room="  Grow Room  ", language="en")
    assert lr_sec["type"] == "grid"
    assert lr_sec["cards"][0]["heading"] == "Grow Room"

    # Settings section with blank, valid, and unknown growbox.
    set_all = build_section_config(hass, section="settings", growbox="   ", language="en")
    assert set_all["column_span"] == 2
    assert set_all["cards"][0]["scope"] == "all"
    assert "growbox" not in set_all["cards"][0]
    set_one = build_section_config(hass, section="settings", growbox="Full Box", language="en")
    assert set_one["cards"][0]["scope"] == "growbox"
    assert set_one["cards"][0]["growbox"] == "Full Box"
    set_missing = build_section_config(hass, section="settings", growbox="Ghost", language="en")
    assert "Ghost" in set_missing["cards"][0]["content"]

    # Blank section defaults to "cockpit".
    default_sec = build_section_config(hass, section="   ", growbox="Full Box", language="en")
    assert default_sec["cards"][0]["type"] == "heading"
    assert "Full Box" in default_sec["cards"][0]["heading"]

    # Every single _SECTION_BUILDERS entry succeeds on the fully equipped growbox.
    built_sections: list[dict[str, Any]] = []
    for section_key in _SECTION_BUILDERS:
        sec = build_section_config(
            hass,
            section=section_key.replace("_", "-"),
            growbox="Full Box",
            language="en",
            column_span=2,
        )
        assert sec["type"] == "grid"
        assert sec["cards"], f"Section {section_key} unexpectedly empty"
        assert sec["cards"][0].get("type") != "markdown", f"Section {section_key} fell back"
        built_sections.append(sec)

    # Invalid column_span values must never leak into generated Lovelace configs.
    for invalid_span in (0, -1, True, False, "2"):
        act_sec = build_section_config(
            hass,
            section="actuators",
            growbox="Full Box",
            language="en",
            column_span=cast(Any, invalid_span),
        )
        assert "column_span" not in act_sec
        off_sec = build_section_config(
            hass,
            section="offsets",
            growbox="Full Box",
            language="en",
            column_span=cast(Any, invalid_span),
        )
        assert "column_span" not in off_sec

    # Unknown growbox, unknown section, and unconfigured section fallbacks.
    missing_gb = build_section_config(hass, section="cockpit", growbox="Ghost", language="en")
    assert "Ghost" in missing_gb["cards"][0]["content"]
    unknown_sec = build_section_config(
        hass, section="does-not-exist", growbox="Full Box", language="en"
    )
    assert "does_not_exist" in unknown_sec["cards"][0]["content"]
    empty_cam = build_section_config(hass, section="camera", growbox="Bare Box", language="en")
    assert empty_cam["cards"][0]["type"] == "markdown"
    assert "Bare Box" in empty_cam["cards"][0]["content"]

    # YAML export across all generated sections emits zero anchors or aliases.
    exported = yaml_dump(built_sections)
    assert "&id" not in exported
    assert "*id" not in exported

    assert await hass.config_entries.async_unload(full_entry.entry_id)
    assert await hass.config_entries.async_unload(bare_entry.entry_id)
