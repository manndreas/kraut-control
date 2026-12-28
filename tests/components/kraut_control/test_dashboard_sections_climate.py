"""Unit tests for climate, lighting, airflow, actuator, and offset section builders."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast

import pytest
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util.yaml import dump as yaml_dump
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_HUMIDITY_SENSORS,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    DOMAIN,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine.models import ManualTargetMode, OperatingMode
from custom_components.kraut_control.frontend.dashboard.sections_climate import (
    _build_actuators_section,
    _build_airflow_section,
    _build_camera_section,
    _build_canopy_physics_section,
    _build_cockpit_section,
    _build_fine_offsets_section,
    _build_light_cycle_section,
    _build_lighting_section,
    _build_manual_target_tiles,
    _has_tent_climate_sensors,
    _manual_axis_visibility,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)

from ._helpers import make_growbox_entry

_EN_LABELS: Mapping[str, str] = t_section("en", "dashboard")
_DE_LABELS: Mapping[str, str] = t_section("de", "dashboard")


def _make_recipe_subentry(
    subentry_id: str,
    *,
    base_phase: object = None,
    title: str = "Recipe",
) -> ConfigSubentry:
    """Create a phase-recipe ``ConfigSubentry`` stub for dew-point badge tests."""
    data: dict[str, object] = {}
    if base_phase is not None:
        data[CONF_BASE_PHASE] = base_phase
    return ConfigSubentry(
        data=MappingProxyType(data),
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title=title,
        unique_id=subentry_id or None,
        subentry_id=subentry_id,
    )


def _make_runtime_data(
    *,
    is_unloading: bool = False,
    adapters: Mapping[str, object] | None = None,
    room_adapters: Mapping[str, object] | None = None,
    min_dew_point_spread_c: object = 3.0,
    custom_recipe_subentries: Mapping[str, ConfigSubentry] | None = None,
) -> KrautControlRuntimeData:
    """Build a ``KrautControlRuntimeData`` backed by a minimal coordinator stub."""
    fake_targets = SimpleNamespace(min_dew_point_spread_c=min_dew_point_spread_c)
    fake_coord = SimpleNamespace(
        is_unloading=is_unloading,
        adapters=dict(adapters or {}),
        room_adapters=dict(room_adapters or {}),
        custom_recipe_subentries=dict(custom_recipe_subentries or {}),
        lung_room_subentry=None,
        irrigation_zone_subentries=(),
        curing_container_subentries=(),
        build_effective_targets=lambda: fake_targets,
    )
    return KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=cast(Any, SimpleNamespace()),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, fake_coord),
    )


def _make_loaded_entry(
    hass: HomeAssistant,
    *,
    name: str = "Flower Tent",
    entry_id: str = "01KRAUTSECCLIM000000001",
    temp_sensors: tuple[str, ...] = ("sensor.tent_t",),
    humidity_sensors: tuple[str, ...] = ("sensor.tent_h",),
    options: dict[str, Any] | None = None,
    device_bindings: list[dict[str, Any]] | None = None,
    runtime_data: Any = None,
    state: ConfigEntryState = ConfigEntryState.LOADED,
) -> KrautControlConfigEntry:
    """Register a ``MockConfigEntry`` in ``hass`` with controlled state and ``runtime_data``."""
    entry = make_growbox_entry(
        name=name,
        entry_id=entry_id,
        temp_sensors=temp_sensors,
        humidity_sensors=humidity_sensors,
        options=options,
        device_bindings=device_bindings,
    )
    entry.add_to_hass(hass)
    entry.mock_state(hass, state)
    if runtime_data is not None:
        entry.runtime_data = runtime_data
    return cast(KrautControlConfigEntry, entry)


def _register_entity(
    entity_reg: er.EntityRegistry,
    *,
    config_entry: MockConfigEntry | KrautControlConfigEntry,
    domain: str,
    key: str,
    subentry_id: str | None = None,
    disabled_by: er.RegistryEntryDisabler | None = None,
    original_name: str | None = None,
    name: str | None = None,
) -> er.RegistryEntry:
    """Register one KrautControl entity in HA's ``EntityRegistry``."""
    reg = entity_reg.async_get_or_create(
        domain,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, key, subentry_id=subentry_id),
        config_entry=config_entry,
        disabled_by=disabled_by,
        original_name=original_name,
    )
    if name is not None:
        reg = entity_reg.async_update_entity(reg.entity_id, name=name)
    return reg


# ---------------------------------------------------------------------------
# _manual_axis_visibility & _build_manual_target_tiles
# ---------------------------------------------------------------------------


def test_manual_axis_visibility_handles_blank_ids_empty_modes_and_dedup() -> None:
    """Validate blank entity-ID guards, empty allowed_modes, trimming, and mode deduplication."""
    assert _manual_axis_visibility("   ", "select.axis", (ManualTargetMode.TEMP_ONLY,)) == []

    single_none = _manual_axis_visibility(
        "  select.op_mode  ",
        None,
        (ManualTargetMode.TEMP_VPD,),
    )
    assert single_none == [
        {
            "condition": "state",
            "entity": "select.op_mode",
            "state": OperatingMode.MANUAL.value,
        }
    ]

    single_blank_target = _manual_axis_visibility(
        "select.op_mode",
        "   ",
        (ManualTargetMode.TEMP_VPD,),
    )
    assert single_blank_target == single_none

    single_empty_modes = _manual_axis_visibility("select.op_mode", "select.axis", ())
    assert single_empty_modes == single_none

    deduped = _manual_axis_visibility(
        " select.op_mode ",
        " select.axis ",
        (
            ManualTargetMode.TEMP_VPD,
            ManualTargetMode.VPD_ONLY,
            ManualTargetMode.TEMP_VPD,
        ),
    )
    assert deduped == [
        {
            "condition": "state",
            "entity": "select.op_mode",
            "state": OperatingMode.MANUAL.value,
        },
        {
            "condition": "or",
            "conditions": [
                {"condition": "state", "entity": "select.axis", "state": "temp_vpd"},
                {"condition": "state", "entity": "select.axis", "state": "vpd_only"},
            ],
        },
    ]


def test_manual_target_tiles_gates_entities_night_drop_and_fresh_dicts(
    hass: HomeAssistant,
) -> None:
    """Gate manual tiles on operating_mode, strict include_night_drop, and fresh YAML dicts."""
    entity_reg = er.async_get(hass)
    entry = _make_loaded_entry(hass, entry_id="01MANTILES00000000001")

    # Missing operating_mode yields empty list.
    assert _build_manual_target_tiles(entity_reg, entry) == []

    # Disabled operating_mode also yields empty list.
    op_reg = _register_entity(
        entity_reg,
        config_entry=entry,
        domain="select",
        key="operating_mode",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    assert _build_manual_target_tiles(entity_reg, entry) == []

    # Re-enable operating_mode while manual_target_mode stays disabled.
    entity_reg.async_update_entity(op_reg.entity_id, disabled_by=None)
    axis_reg = _register_entity(
        entity_reg,
        config_entry=entry,
        domain="select",
        key="manual_target_mode",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    temp_reg = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="manual_target_temp"
    )
    vpd_reg = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="manual_target_vpd"
    )
    rh_reg = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="manual_target_rh"
    )
    drop_reg = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="manual_night_temp_drop"
    )

    no_axis_tiles = _build_manual_target_tiles(entity_reg, entry)
    assert [t["entity"] for t in no_axis_tiles] == [
        temp_reg.entity_id,
        vpd_reg.entity_id,
        rh_reg.entity_id,
    ]
    # Without manual_target_mode, visibility falls back to operating_mode == manual only.
    assert all(len(cast(list[Any], t["visibility"])) == 1 for t in no_axis_tiles)

    # Enable manual_target_mode; non-bool truthy include_night_drop must not include night drop.
    entity_reg.async_update_entity(axis_reg.entity_id, disabled_by=None)
    tiles_non_bool = _build_manual_target_tiles(
        entity_reg,
        entry,
        include_night_drop=cast(Any, "yes"),
    )
    assert [t["entity"] for t in tiles_non_bool] == [
        axis_reg.entity_id,
        temp_reg.entity_id,
        vpd_reg.entity_id,
        rh_reg.entity_id,
    ]

    tiles_with_drop = _build_manual_target_tiles(
        entity_reg,
        entry,
        columns_mode=12,
        columns_value=12,
        include_night_drop=True,
    )
    assert [t["entity"] for t in tiles_with_drop] == [
        axis_reg.entity_id,
        temp_reg.entity_id,
        vpd_reg.entity_id,
        rh_reg.entity_id,
        drop_reg.entity_id,
    ]
    assert all(cast(dict[str, Any], t["grid_options"])["columns"] == 12 for t in tiles_with_drop)
    assert tiles_with_drop[1]["features"] is not tiles_with_drop[2]["features"]
    exported = yaml_dump(tiles_with_drop)
    assert "&id" not in exported
    assert "*id" not in exported


# ---------------------------------------------------------------------------
# _build_cockpit_section
# ---------------------------------------------------------------------------


def test_cockpit_section_guards_unloaded_unloading_and_foreign_runtime(
    hass: HomeAssistant,
) -> None:
    """Omit coordinator-backed status and pause tiles safely when unloaded or unloading."""
    entity_reg = er.async_get(hass)
    cases = (
        _make_loaded_entry(
            hass,
            entry_id="01COCKPIT_NOTLOAD0001",
            state=ConfigEntryState.NOT_LOADED,
            runtime_data=_make_runtime_data(adapters={"light.main": object()}),
        ),
        _make_loaded_entry(
            hass,
            entry_id="01COCKPIT_NORUN000002",
            runtime_data=None,
        ),
        _make_loaded_entry(
            hass,
            entry_id="01COCKPIT_FOREIGN0003",
            runtime_data=SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False)),
        ),
        _make_loaded_entry(
            hass,
            entry_id="01COCKPIT_UNLOAD00004",
            runtime_data=_make_runtime_data(
                is_unloading=True,
                adapters={"light.main": object()},
            ),
        ),
    )

    for entry in cases:
        _register_entity(entity_reg, config_entry=entry, domain="sensor", key="status")
        _register_entity(entity_reg, config_entry=entry, domain="button", key="maintenance_pause")
        inspect_reg = _register_entity(
            entity_reg, config_entry=entry, domain="button", key="inspection_light"
        )

        sec = _build_cockpit_section(entity_reg, entry, name="Tent", labels=_EN_LABELS)
        cards = sec["cards"]
        assert sec["type"] == "grid"
        assert all(c.get("type") != "custom:kraut-control-status-card" for c in cards)
        assert all("maintenance_pause" not in str(c.get("entity", "")) for c in cards)
        assert cards[-1]["entity"] == inspect_reg.entity_id
        assert cards[-1]["grid_options"]["columns"] == "full"


def test_cockpit_section_builds_full_layout_clones_nav_and_avoids_yaml_anchors(
    hass: HomeAssistant,
) -> None:
    """Build full cockpit with badges, status, mode/phase, tending, cloned nav, run, and camera."""
    entity_reg = er.async_get(hass)
    entry = _make_loaded_entry(
        hass,
        entry_id="01COCKPIT_FULL0000001",
        name="Bloom Box",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.bloom_cam"}]},
        runtime_data=_make_runtime_data(adapters={"fan.exhaust": object()}),
    )
    phase_day = _register_entity(entity_reg, config_entry=entry, domain="sensor", key="phase_day")
    status_reg = _register_entity(entity_reg, config_entry=entry, domain="sensor", key="status")
    mode_reg = _register_entity(
        entity_reg, config_entry=entry, domain="select", key="operating_mode"
    )
    phase_reg = _register_entity(
        entity_reg, config_entry=entry, domain="select", key="growth_phase"
    )
    pause_reg = _register_entity(
        entity_reg, config_entry=entry, domain="button", key="maintenance_pause"
    )
    inspect_reg = _register_entity(
        entity_reg, config_entry=entry, domain="button", key="inspection_light"
    )

    shared_nav: dict[str, object] = {
        "type": "custom:kraut-control-nav-card",
        "growbox": "Bloom Box",
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    sec1 = _build_cockpit_section(
        entity_reg,
        entry,
        name="  Custom Box  ",
        labels=_DE_LABELS,
        language="de-AT",
        show_name=True,
        nav_card=shared_nav,
        journal_path="  bloom-journal  ",
        devices_path="  bloom-devices  ",
        lung_room_path="  lung-rooms  ",
        field_guide_path="  field-guide  ",
        standalone=True,
        sidebar_enabled=True,
        include_camera=True,
        include_run_summary=True,
    )
    sec2 = _build_cockpit_section(
        entity_reg,
        entry,
        name="  Custom Box  ",
        labels=_DE_LABELS,
        language="de-AT",
        show_name=True,
        nav_card=shared_nav,
        journal_path="  bloom-journal  ",
        include_camera=True,
        include_run_summary=True,
    )

    # Mutating caller's nav_card must not affect already built sections.
    cast(dict[str, object], shared_nav["grid_options"])["columns"] = 6

    cards = sec1["cards"]
    heading = cards[0]
    assert heading == {
        "type": "heading",
        "heading": _DE_LABELS["cockpit"].format(name="Custom Box"),
        "heading_style": "title",
        "icon": "mdi:sprout",
        "badges": [
            {
                "type": "entity",
                "entity": phase_day.entity_id,
                "name": _DE_LABELS["badge_day"],
                "state_content": ["name", "state"],
            }
        ],
    }

    status_card = cards[1]
    assert status_card["type"] == "custom:kraut-control-status-card"
    assert status_card["entity"] == status_reg.entity_id
    assert status_card["language"] == "de"
    assert status_card["journal_path"] == "bloom-journal"
    assert status_card["devices_path"] == "bloom-devices"
    assert status_card["lung_room_path"] == "lung-rooms"
    assert status_card["field_guide_path"] == "field-guide"

    mode_tile, phase_tile = cards[2], cards[3]
    assert mode_tile["entity"] == mode_reg.entity_id
    assert phase_tile["entity"] == phase_reg.entity_id
    assert mode_tile["grid_options"]["columns"] == 6
    assert phase_tile["grid_options"]["columns"] == 6
    assert mode_tile["tap_action"] is not mode_tile["icon_tap_action"]
    assert "Custom Box" in mode_tile["tap_action"]["confirmation"]["text"]

    pause_tile, inspect_tile = cards[4], cards[5]
    assert pause_tile["entity"] == pause_reg.entity_id
    assert inspect_tile["entity"] == inspect_reg.entity_id
    assert pause_tile["grid_options"]["columns"] == 6
    assert inspect_tile["grid_options"]["columns"] == 6

    cloned_nav = cards[6]
    assert cloned_nav["type"] == "custom:kraut-control-nav-card"
    assert cloned_nav["grid_options"]["columns"] == "full"
    assert cloned_nav is not shared_nav

    run_heading, run_card, cam_card = cards[7], cards[8], cards[9]
    assert run_heading == {
        "type": "heading",
        "heading": _DE_LABELS["run_cockpit"],
        "heading_style": "title",
        "icon": "mdi:chart-box-outline",
        "tap_action": {"action": "navigate", "navigation_path": "bloom-journal"},
    }
    assert run_card == {
        "type": "custom:kraut-control-run-card",
        "growbox": "Custom Box",
        "language": "de",
        "show_header": False,
        "compact": True,
        "navigation_path": "bloom-journal",
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    assert cam_card == {
        "type": "custom:kraut-control-camera-card",
        "growbox": "Custom Box",
        "language": "de",
        "show_header": True,
        "journal_path": "bloom-journal",
        "grid_options": {"columns": "full", "rows": "auto"},
    }

    exported = yaml_dump([sec1, sec2])
    assert "&id" not in exported
    assert "*id" not in exported


def test_cockpit_section_edge_flags_room_adapters_and_blank_paths(
    hass: HomeAssistant,
) -> None:
    """Verify strict bool flags, room-adapter pause gating, empty nav_card, and blank paths."""
    entity_reg = er.async_get(hass)

    # Room adapters alone still unlock maintenance_pause; blank name falls back to entry name.
    room_entry = _make_loaded_entry(
        hass,
        entry_id="01COCKPIT_ROOM0000001",
        name="Room-Backed Box",
        runtime_data=_make_runtime_data(room_adapters={"fan.room": object()}),
    )
    pause_reg = _register_entity(
        entity_reg, config_entry=room_entry, domain="button", key="maintenance_pause"
    )
    # Disabled phase_day omits heading badges cleanly.
    _register_entity(
        entity_reg,
        config_entry=room_entry,
        domain="sensor",
        key="phase_day",
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    sec_room = _build_cockpit_section(
        entity_reg,
        room_entry,
        name="   ",
        labels=_EN_LABELS,
        language="fr",
        show_name=cast(Any, "true"),
        nav_card={},
        journal_path="   ",
        include_camera=True,
        include_run_summary=True,
    )
    cards = sec_room["cards"]
    assert cards[0] == {
        "type": "heading",
        "heading": _EN_LABELS["cockpit_short"],
        "heading_style": "title",
        "icon": "mdi:sprout",
    }
    assert cards[1]["entity"] == pause_reg.entity_id
    assert cards[1]["grid_options"]["columns"] == "full"
    # Blank journal_path omits tap_action and navigation_path; missing camera omits camera card.
    assert "tap_action" not in cards[2]
    assert cards[3] == {
        "type": "custom:kraut-control-run-card",
        "growbox": "Room-Backed Box",
        "language": "en",
        "show_header": False,
        "compact": True,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    assert len(cards) == 4

    # Monitor-only entry (neither adapters nor room_adapters) and non-bool flags omit extras.
    monitor_entry = _make_loaded_entry(
        hass,
        entry_id="01COCKPIT_MON00000002",
        name="Monitor Tent",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.mon_cam"}]},
        runtime_data=_make_runtime_data(),
    )
    _register_entity(
        entity_reg, config_entry=monitor_entry, domain="button", key="maintenance_pause"
    )
    sec_mon = _build_cockpit_section(
        entity_reg,
        monitor_entry,
        name="Monitor Tent",
        labels=_EN_LABELS,
        include_camera=cast(Any, "yes"),
        include_run_summary=cast(Any, 1),
    )
    assert len(sec_mon["cards"]) == 1
    assert sec_mon["cards"][0]["type"] == "heading"


# ---------------------------------------------------------------------------
# _build_camera_section
# ---------------------------------------------------------------------------


def test_camera_section_gating_and_compact_card_normalization(hass: HomeAssistant) -> None:
    """Omit camera section without camera and normalize compact card config when configured."""
    no_cam = _make_loaded_entry(hass, entry_id="01CAM_NONE00000000001")
    assert _build_camera_section(no_cam, name="Tent", labels=_EN_LABELS, language="en") is None

    with_cam = _make_loaded_entry(
        hass,
        entry_id="01CAM_OK0000000000002",
        name="Cam Tent",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_live"}]},
    )
    sec = _build_camera_section(
        with_cam,
        name="   ",
        labels=_DE_LABELS,
        language="de-DE",
        journal_path="  cam-journal  ",
    )
    assert sec == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _DE_LABELS["camera"],
                "heading_style": "title",
                "icon": "mdi:camera-outline",
            },
            {
                "type": "custom:kraut-control-camera-card",
                "growbox": "Cam Tent",
                "language": "de",
                "show_header": False,
                "journal_path": "cam-journal",
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }


# ---------------------------------------------------------------------------
# _build_canopy_physics_section
# ---------------------------------------------------------------------------


def test_canopy_physics_section_guards_unloaded_blank_id_and_missing_sensors(
    hass: HomeAssistant,
) -> None:
    """Return None when entry_id is blank, coordinator is inactive, or chart sensors are absent."""
    entity_reg = er.async_get(hass)

    blank_id = _make_loaded_entry(hass, entry_id="   ", runtime_data=_make_runtime_data())
    not_loaded = _make_loaded_entry(
        hass,
        entry_id="01CANOPY_NOTLOAD00001",
        state=ConfigEntryState.NOT_LOADED,
        runtime_data=_make_runtime_data(),
    )
    unloading = _make_loaded_entry(
        hass,
        entry_id="01CANOPY_UNLOAD000002",
        runtime_data=_make_runtime_data(is_unloading=True),
    )
    disabled_sensors = _make_loaded_entry(
        hass,
        entry_id="01CANOPY_DISABLED0003",
        runtime_data=_make_runtime_data(),
    )
    for key in ("leaf_vpd", "canopy_temperature", "canopy_humidity"):
        _register_entity(
            entity_reg,
            config_entry=disabled_sensors,
            domain="sensor",
            key=key,
            disabled_by=er.RegistryEntryDisabler.USER,
        )

    for entry in (blank_id, not_loaded, unloading, disabled_sensors):
        assert (
            _build_canopy_physics_section(
                entity_reg,
                entry,
                name="Tent",
                labels=_EN_LABELS,
                language="en",
            )
            is None
        )


def test_canopy_physics_section_dew_spread_badge_recipes_and_non_finite_guard(
    hass: HomeAssistant,
) -> None:
    """Verify dew-point badge visibility, custom-recipe dedup/filtering, and non-finite guards."""
    entity_reg = er.async_get(hass)

    # 1) Chart sensor present, dew_point_spread disabled -> heading without badges.
    no_badge_entry = _make_loaded_entry(
        hass,
        entry_id="01CANOPY_NOBADGE00001",
        name="Leaf Box",
        runtime_data=_make_runtime_data(),
    )
    _register_entity(entity_reg, config_entry=no_badge_entry, domain="sensor", key="leaf_vpd")
    _register_entity(
        entity_reg,
        config_entry=no_badge_entry,
        domain="sensor",
        key="dew_point_spread",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    sec_no_badge = _build_canopy_physics_section(
        entity_reg,
        no_badge_entry,
        name="   ",
        labels=_DE_LABELS,
        language="de-AT",
    )
    assert sec_no_badge == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _DE_LABELS["canopy"],
                "heading_style": "title",
                "icon": "mdi:leaf-circle-outline",
            },
            {
                "type": "custom:kraut-control-climate-chart-card",
                "growbox": "Leaf Box",
                "language": "de",
                "show_header": False,
                "suppress_mold_alert_banner": True,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }

    # 2) Dew-point spread + growth_phase + custom recipes (valid, padded dup, non-risk, malformed).
    recipes = {
        "   ": _make_recipe_subentry("   ", base_phase="early_flower"),
        "rec_missing": _make_recipe_subentry("rec_missing", base_phase=None),
        "rec_non_str": _make_recipe_subentry("rec_non_str", base_phase=123),
        "rec_veg": _make_recipe_subentry("rec_veg", base_phase="early_veg"),
        "rec_flower": _make_recipe_subentry("rec_flower", base_phase="  LATE_FLOWER  "),
        " rec_flower ": _make_recipe_subentry("rec_flower", base_phase="drying"),
    }
    full_entry = _make_loaded_entry(
        hass,
        entry_id="01CANOPY_BADGE0000002",
        runtime_data=_make_runtime_data(
            min_dew_point_spread_c=2.5,
            custom_recipe_subentries=recipes,
        ),
    )
    _register_entity(entity_reg, config_entry=full_entry, domain="sensor", key="canopy_temperature")
    dp_reg = _register_entity(
        entity_reg, config_entry=full_entry, domain="sensor", key="dew_point_spread"
    )
    phase_reg = _register_entity(
        entity_reg, config_entry=full_entry, domain="select", key="growth_phase"
    )

    sec_full = _build_canopy_physics_section(
        entity_reg,
        full_entry,
        name="Leaf Box",
        labels=_EN_LABELS,
        language="en",
    )
    assert sec_full is not None
    badges = sec_full["cards"][0]["badges"]
    assert badges == [
        {
            "type": "entity",
            "entity": dp_reg.entity_id,
            "name": _EN_LABELS["badge_dew_spread"],
            "state_content": ["name", "state"],
            "visibility": [
                {
                    "condition": "or",
                    "conditions": [
                        {
                            "condition": "numeric_state",
                            "entity": dp_reg.entity_id,
                            "below": 3.5,
                        },
                        {"condition": "state", "entity": phase_reg.entity_id, "state": "stretch"},
                        {
                            "condition": "state",
                            "entity": phase_reg.entity_id,
                            "state": "early_flower",
                        },
                        {
                            "condition": "state",
                            "entity": phase_reg.entity_id,
                            "state": "late_flower",
                        },
                        {"condition": "state", "entity": phase_reg.entity_id, "state": "drying"},
                        {
                            "condition": "state",
                            "entity": phase_reg.entity_id,
                            "state": "recipe:rec_flower",
                        },
                    ],
                }
            ],
        }
    ]

    # 3) No growth_phase entity + -1.0 threshold normalizes -0.0 to 0.0.
    no_phase_entry = _make_loaded_entry(
        hass,
        entry_id="01CANOPY_NOPHASE00003",
        runtime_data=_make_runtime_data(min_dew_point_spread_c=-1.0),
    )
    _register_entity(
        entity_reg, config_entry=no_phase_entry, domain="sensor", key="canopy_humidity"
    )
    dp_zero = _register_entity(
        entity_reg, config_entry=no_phase_entry, domain="sensor", key="dew_point_spread"
    )
    sec_zero = _build_canopy_physics_section(
        entity_reg, no_phase_entry, name="Tent", labels=_EN_LABELS, language="en"
    )
    assert sec_zero is not None
    conds_zero = sec_zero["cards"][0]["badges"][0]["visibility"][0]["conditions"]
    assert conds_zero == [{"condition": "numeric_state", "entity": dp_zero.entity_id, "below": 0.0}]
    assert str(conds_zero[0]["below"]) == "0.0"

    # 4) Non-finite / bool min_dew_point_spread_c without growth_phase omits empty visibility.
    for bad_spread in (float("nan"), float("inf"), True):
        bad_entry = _make_loaded_entry(
            hass,
            entry_id=f"01CANOPY_BAD_{type(bad_spread).__name__}_{bad_spread}",
            runtime_data=_make_runtime_data(min_dew_point_spread_c=bad_spread),
        )
        _register_entity(entity_reg, config_entry=bad_entry, domain="sensor", key="leaf_vpd")
        dp_bad = _register_entity(
            entity_reg, config_entry=bad_entry, domain="sensor", key="dew_point_spread"
        )
        sec_bad = _build_canopy_physics_section(
            entity_reg, bad_entry, name="Tent", labels=_EN_LABELS, language="en"
        )
        assert sec_bad is not None
        assert sec_bad["cards"][0]["badges"] == [
            {
                "type": "entity",
                "entity": dp_bad.entity_id,
                "name": _EN_LABELS["badge_dew_spread"],
                "state_content": ["name", "state"],
            }
        ]


# ---------------------------------------------------------------------------
# _build_lighting_section & _build_light_cycle_section
# ---------------------------------------------------------------------------


def test_lighting_and_light_cycle_sections_cover_light_and_lightless_tents(
    hass: HomeAssistant,
) -> None:
    """Verify lighting capability gating, DLI heading badge, lightless DLI tile, and light cycle."""
    entity_reg = er.async_get(hass)

    # Lightless without DLI sensor -> both lighting and light_cycle return None.
    lightless = _make_loaded_entry(hass, entry_id="01LIGHT_NONE000000001", name="Dark Box")
    assert (
        _build_lighting_section(
            entity_reg, lightless, name="Dark Box", labels=_EN_LABELS, language="en"
        )
        is None
    )
    assert (
        _build_light_cycle_section(lightless, name="Dark Box", labels=_EN_LABELS, language="en")
        is None
    )

    # Lightless with disabled DLI still returns None; enabling DLI surfaces a full-width tile.
    dli_reg = _register_entity(
        entity_reg,
        config_entry=lightless,
        domain="sensor",
        key="daily_light_integral",
        disabled_by=er.RegistryEntryDisabler.USER,
        original_name="Daily light integral",
    )
    assert (
        _build_lighting_section(
            entity_reg, lightless, name="Dark Box", labels=_EN_LABELS, language="en"
        )
        is None
    )
    entity_reg.async_update_entity(dli_reg.entity_id, disabled_by=None)
    sec_dli_only = _build_lighting_section(
        entity_reg, lightless, name="Dark Box", labels=_EN_LABELS, language="en"
    )
    assert sec_dli_only == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _EN_LABELS["lighting"],
                "heading_style": "title",
                "icon": "mdi:white-balance-sunny",
            },
            {
                "type": "tile",
                "entity": dli_reg.entity_id,
                "name": "Daily light integral",
                "color": "amber",
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }

    # Grow light bound without DLI -> card with suppress_redundant_alerts and no heading badges.
    lit = _make_loaded_entry(
        hass,
        entry_id="01LIGHT_BOUND00000002",
        name="Sun Tent",
        device_bindings=[{"role": "grow_light", "control": "light.main_led"}],
    )
    sec_lit_no_dli = _build_lighting_section(
        entity_reg, lit, name="   ", labels=_DE_LABELS, language="de-CH"
    )
    assert sec_lit_no_dli == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _DE_LABELS["lighting"],
                "heading_style": "title",
                "icon": "mdi:white-balance-sunny",
            },
            {
                "type": "custom:kraut-control-light-cycle-card",
                "growbox": "Sun Tent",
                "language": "de",
                "show_header": False,
                "suppress_redundant_alerts": True,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }

    # Adding DLI promotes it to a heading badge on lighting section.
    lit_dli = _register_entity(
        entity_reg, config_entry=lit, domain="sensor", key="daily_light_integral"
    )
    sec_lit_dli = _build_lighting_section(
        entity_reg, lit, name="Sun Tent", labels=_EN_LABELS, language="en"
    )
    assert sec_lit_dli is not None
    assert sec_lit_dli["cards"][0]["badges"] == [
        {
            "type": "entity",
            "entity": lit_dli.entity_id,
            "name": _EN_LABELS["badge_dli"],
            "state_content": ["name", "state"],
        }
    ]

    # Standalone light_cycle section omits suppress_redundant_alerts and normalizes growbox/lang.
    sec_cycle = _build_light_cycle_section(lit, name="  ", labels=_DE_LABELS, language="de-DE")
    assert sec_cycle == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _DE_LABELS["light_cycle"],
                "heading_style": "title",
                "icon": "mdi:sun-clock-outline",
            },
            {
                "type": "custom:kraut-control-light-cycle-card",
                "growbox": "Sun Tent",
                "language": "de",
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }


# ---------------------------------------------------------------------------
# _has_tent_climate_sensors & _build_actuators_section
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("data", "expected"),
    [
        ({CONF_TEMP_SENSORS: "sensor.t1"}, True),
        ({CONF_HUMIDITY_SENSORS: "  sensor.h1  "}, True),
        ({CONF_TEMP_SENSORS: "   ", CONF_HUMIDITY_SENSORS: ("  ", None, 42, "sensor.h2")}, True),
        ({CONF_TEMP_SENSORS: "   ", CONF_HUMIDITY_SENSORS: "  "}, False),
        ({CONF_TEMP_SENSORS: ["", None, True], CONF_HUMIDITY_SENSORS: ()}, False),
        ({CONF_TEMP_SENSORS: b"sensor.t1", CONF_HUMIDITY_SENSORS: {"sensor.h1": 1}}, False),
        ({}, False),
    ],
)
def test_has_tent_climate_sensors_handles_single_str_lists_and_malformed_values(
    data: dict[str, object],
    expected: bool,
) -> None:
    """Accept legacy single-string and list/tuple sensor IDs while ignoring blanks and non-seqs."""
    stub = cast(KrautControlConfigEntry, SimpleNamespace(data=data))
    assert _has_tent_climate_sensors(stub) is expected


def test_actuators_section_guards_unloaded_scopes_paths_and_column_span(
    hass: HomeAssistant,
) -> None:
    """Validate unloaded guards, scope normalization, monitor-only gating, and column_span."""
    unloaded = _make_loaded_entry(hass, entry_id="01ACTU_UNLOAD000001", runtime_data=None)
    unloading = _make_loaded_entry(
        hass,
        entry_id="01ACTU_TEARDOWN0002",
        runtime_data=_make_runtime_data(is_unloading=True, adapters={"fan.e": object()}),
    )
    for bad_entry in (unloaded, unloading):
        assert (
            _build_actuators_section(bad_entry, name="Tent", labels=_EN_LABELS, language="en")
            is None
        )

    # Empty entry (no adapters, no room adapters, no tent climate sensors) -> None across scopes.
    empty = _make_loaded_entry(
        hass,
        entry_id="01ACTU_EMPTY0000003",
        temp_sensors=(),
        humidity_sensors=(),
        runtime_data=_make_runtime_data(),
    )
    for scope in (None, "all", "tent", "lung_room", "invalid"):
        assert (
            _build_actuators_section(
                empty, name="Empty", labels=_EN_LABELS, language="en", scope=scope
            )
            is None
        )

    # Monitor-only tent (climate sensors only, no adapters): tent/all included, lung_room omitted.
    monitor = _make_loaded_entry(
        hass,
        entry_id="01ACTU_MONITOR00004",
        name="Monitor Tent",
        temp_sensors=("sensor.m_t",),
        humidity_sensors=(),
        runtime_data=_make_runtime_data(),
    )
    assert (
        _build_actuators_section(
            monitor, name="Monitor Tent", labels=_EN_LABELS, language="en", scope="lung_room"
        )
        is None
    )
    sec_tent = _build_actuators_section(
        monitor,
        name="  ",
        labels=_DE_LABELS,
        language="de-AT",
        scope="  TENT  ",
        column_span=2,
        field_guide_path="  /kraut-control/field-guide  ",
    )
    assert sec_tent == {
        "type": "grid",
        "column_span": 2,
        "cards": [
            {
                "type": "heading",
                "heading": _DE_LABELS["actuators"],
                "heading_style": "title",
                "icon": "mdi:devices",
            },
            {
                "type": "custom:kraut-control-actuators-card",
                "growbox": "Monitor Tent",
                "language": "de",
                "show_header": False,
                "field_guide_path": "/kraut-control/field-guide",
                "scope": "tent",
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }

    # Room-only adapters: lung_room and unscoped/all included; tent-scoped omitted.
    room_only = _make_loaded_entry(
        hass,
        entry_id="01ACTU_ROOM00000005",
        name="Room Tent",
        temp_sensors=(),
        humidity_sensors=(),
        runtime_data=_make_runtime_data(room_adapters={"fan.room": object()}),
    )
    assert (
        _build_actuators_section(
            room_only, name="Room Tent", labels=_EN_LABELS, language="en", scope="tent"
        )
        is None
    )
    sec_room = _build_actuators_section(
        room_only,
        name="Room Tent",
        labels=_EN_LABELS,
        language="en",
        scope="  LUNG_ROOM ",
        field_guide_path="   ",
        column_span=cast(Any, True),
    )
    assert sec_room is not None
    assert "column_span" not in sec_room
    assert sec_room["cards"][1]["scope"] == "lung_room"
    assert sec_room["cards"][1]["field_guide_path"] is None

    # Unknown/blank scope omits scope key; explicit "all" preserves scope="all"; invalid span omitted.
    for raw_scope, expected_scope in (("   ", None), ("bogus", None), (" ALL ", "all")):
        sec = _build_actuators_section(
            room_only,
            name="Room Tent",
            labels=_EN_LABELS,
            language="en",
            scope=raw_scope,
            column_span=0,
        )
        assert sec is not None
        assert "column_span" not in sec
        if expected_scope is None:
            assert "scope" not in sec["cards"][1]
        else:
            assert sec["cards"][1]["scope"] == expected_scope


# ---------------------------------------------------------------------------
# _build_airflow_section
# ---------------------------------------------------------------------------


def test_airflow_section_subgroups_packing_and_blank_entry_guard(hass: HomeAssistant) -> None:
    """Verify airflow subgroup headings, pair packing, disabled filtering, and blank entry_id."""
    entity_reg = er.async_get(hass)

    blank_entry = _make_loaded_entry(hass, entry_id="   ")
    assert _build_airflow_section(entity_reg, blank_entry, labels=_EN_LABELS) is None

    entry = _make_loaded_entry(hass, entry_id="01AIRFLOW00000000001")
    # No airflow entities yet -> None.
    assert _build_airflow_section(entity_reg, entry, labels=_EN_LABELS) is None

    # Only quiet hours -> title heading + quiet tile, zero subgroup headings.
    quiet_reg = _register_entity(
        entity_reg, config_entry=entry, domain="switch", key="quiet_hours_enabled"
    )
    sec_quiet = _build_airflow_section(entity_reg, entry, labels=_EN_LABELS)
    assert sec_quiet is not None
    assert len(sec_quiet["cards"]) == 2
    assert sec_quiet["cards"][1]["entity"] == quiet_reg.entity_id

    # Exhaust only (1 tile) -> packed full width, still no subgroup headings.
    min_ex = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="min_exhaust_speed"
    )
    sec_ex_only = _build_airflow_section(entity_reg, entry, labels=_EN_LABELS)
    assert sec_ex_only is not None
    assert all(c.get("heading_style") != "subtitle" for c in sec_ex_only["cards"])
    assert sec_ex_only["cards"][1]["entity"] == min_ex.entity_id
    assert sec_ex_only["cards"][1]["grid_options"]["columns"] == "full"

    # Circulation only (disable exhaust, add breeze) -> no subgroup headings.
    entity_reg.async_update_entity(min_ex.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    breeze_reg = _register_entity(
        entity_reg, config_entry=entry, domain="switch", key="circulation_breeze_variation"
    )
    sec_circ_only = _build_airflow_section(entity_reg, entry, labels=_EN_LABELS)
    assert sec_circ_only is not None
    assert all(c.get("heading_style") != "subtitle" for c in sec_circ_only["cards"])
    assert sec_circ_only["cards"][1]["entity"] == breeze_reg.entity_id

    # Both exhaust and circulation groups -> emit both subtitle headings (without icon key).
    entity_reg.async_update_entity(min_ex.entity_id, disabled_by=None)
    max_ex = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="max_exhaust_speed"
    )
    min_circ = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="min_circulation_speed"
    )
    max_circ = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="max_circulation_speed"
    )

    sec_full = _build_airflow_section(entity_reg, entry, labels=_DE_LABELS)
    assert sec_full is not None
    cards = sec_full["cards"]
    assert cards[0] == {
        "type": "heading",
        "heading": _DE_LABELS["airflow"],
        "heading_style": "title",
        "icon": "mdi:fan",
    }
    assert cards[1] == {
        "type": "heading",
        "heading": _DE_LABELS["subgroup_exhaust"],
        "heading_style": "subtitle",
    }
    assert [cards[2]["entity"], cards[3]["entity"]] == [min_ex.entity_id, max_ex.entity_id]
    assert [cards[2]["grid_options"]["columns"], cards[3]["grid_options"]["columns"]] == [6, 6]
    assert cards[4] == {
        "type": "heading",
        "heading": _DE_LABELS["subgroup_circulation"],
        "heading_style": "subtitle",
    }
    assert [cards[5]["entity"], cards[6]["entity"]] == [min_circ.entity_id, max_circ.entity_id]
    assert [cards[5]["grid_options"]["columns"], cards[6]["grid_options"]["columns"]] == [6, 6]
    assert cards[7]["entity"] == breeze_reg.entity_id
    assert cards[8]["entity"] == quiet_reg.entity_id


# ---------------------------------------------------------------------------
# _build_fine_offsets_section
# ---------------------------------------------------------------------------


def test_fine_offsets_section_packs_narrow_wide_and_manual_only_layouts(
    hass: HomeAssistant,
) -> None:
    """Verify narrow/wide tile packing (0..4 non-manual tiles), invalid spans, and YAML safety."""
    entity_reg = er.async_get(hass)

    blank_entry = _make_loaded_entry(hass, entry_id="   ")
    assert _build_fine_offsets_section(entity_reg, blank_entry, labels=_EN_LABELS) is None

    entry = _make_loaded_entry(hass, entry_id="01OFFSETS000000000001")
    # No entities enabled -> None.
    assert _build_fine_offsets_section(entity_reg, entry, labels=_EN_LABELS) is None

    # Manual-only wide section (0 non-manual tiles -> _pack_wide_offset_tiles handles count == 0).
    op_reg = _register_entity(entity_reg, config_entry=entry, domain="select", key="operating_mode")
    axis_reg = _register_entity(
        entity_reg, config_entry=entry, domain="select", key="manual_target_mode"
    )
    drop_reg = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="manual_night_temp_drop"
    )
    sec_manual_only = _build_fine_offsets_section(
        entity_reg, entry, labels=_EN_LABELS, column_span=2
    )
    assert sec_manual_only is not None
    assert sec_manual_only["column_span"] == 2
    assert [c["entity"] for c in sec_manual_only["cards"][1:]] == [
        axis_reg.entity_id,
        drop_reg.entity_id,
    ]
    assert all(c["grid_options"]["columns"] == 12 for c in sec_manual_only["cards"][1:])

    # Register climate + 3 offset entities and inspect 1, 2, 3, and 4 wide non-manual counts.
    climate_reg = _register_entity(
        entity_reg, config_entry=entry, domain="climate", key="growbox_climate"
    )
    day_reg = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="day_temp_offset"
    )
    night_reg = _register_entity(
        entity_reg, config_entry=entry, domain="number", key="night_temp_offset"
    )
    vpd_reg = _register_entity(entity_reg, config_entry=entry, domain="number", key="vpd_offset")

    def _non_manual_cols(sec: dict[str, Any]) -> list[int | str]:
        return [
            c["grid_options"]["columns"]
            for c in sec["cards"][1:]
            if not any(
                v.get("state") == OperatingMode.MANUAL.value for v in c.get("visibility", [])
            )
        ]

    # 4 tiles -> [12, 12, 12, 12]
    sec_wide_4 = _build_fine_offsets_section(entity_reg, entry, labels=_EN_LABELS, column_span=2)
    assert sec_wide_4 is not None
    assert _non_manual_cols(sec_wide_4) == [12, 12, 12, 12]

    # 3 tiles -> [8, 8, 8]
    entity_reg.async_update_entity(vpd_reg.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    sec_wide_3 = _build_fine_offsets_section(entity_reg, entry, labels=_EN_LABELS, column_span=2)
    assert sec_wide_3 is not None
    assert _non_manual_cols(sec_wide_3) == [8, 8, 8]

    # 2 tiles -> [12, 12]
    entity_reg.async_update_entity(night_reg.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    sec_wide_2 = _build_fine_offsets_section(entity_reg, entry, labels=_EN_LABELS, column_span=2)
    assert sec_wide_2 is not None
    assert _non_manual_cols(sec_wide_2) == [12, 12]

    # 1 tile -> ["full"]
    entity_reg.async_update_entity(day_reg.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    sec_wide_1 = _build_fine_offsets_section(entity_reg, entry, labels=_EN_LABELS, column_span=2)
    assert sec_wide_1 is not None
    assert _non_manual_cols(sec_wide_1) == ["full"]

    # Re-enable all offsets, test narrow (column_span=1 and invalid non-strict/<=1 spans).
    for reg in (day_reg, night_reg, vpd_reg):
        entity_reg.async_update_entity(reg.entity_id, disabled_by=None)
    for span in (1, 0, -2, True, False, "2"):
        sec_narrow = _build_fine_offsets_section(
            entity_reg,
            entry,
            labels=_EN_LABELS,
            column_span=cast(Any, span),
        )
        assert sec_narrow is not None
        assert "column_span" not in sec_narrow
        assert _non_manual_cols(sec_narrow) == ["full", 6, 6, "full"]

    # Disable operating_mode -> offset tiles omit visibility and manual tiles are omitted.
    entity_reg.async_update_entity(op_reg.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    sec_no_op = _build_fine_offsets_section(entity_reg, entry, labels=_EN_LABELS, column_span=1)
    assert sec_no_op is not None
    assert [c["entity"] for c in sec_no_op["cards"][1:]] == [
        climate_reg.entity_id,
        day_reg.entity_id,
        night_reg.entity_id,
        vpd_reg.entity_id,
    ]
    assert all("visibility" not in c for c in sec_no_op["cards"][1:])

    # YAML export across multiple offset sections emits zero anchors/aliases.
    exported = yaml_dump([sec_wide_4, sec_no_op])
    assert "&id" not in exported
    assert "*id" not in exported
