"""Unit tests for run, irrigation, curing, energy, journal, tip, and activity section builders."""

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
    CONF_BINDING_POWER_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_ROOM_NAME,
    CONF_SHOW_FIELD_GUIDE,
    DEFAULT_NAME,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine.models import GrowthPhase
from custom_components.kraut_control.frontend.dashboard.sections_run import (
    _build_activity_log_section,
    _build_drying_and_curing_section,
    _build_energy_section,
    _build_field_guide_tip_section,
    _build_irrigation_section,
    _build_journal_section,
    _build_run_lifecycle_section,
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


def _make_subentry(
    subentry_type: str,
    *,
    subentry_id: str,
    title: str = "",
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Create a typed ``ConfigSubentry`` stub for section builder tests."""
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
    active_phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    run_type: str = "standard",
    irrigation_zones: tuple[ConfigSubentry, ...] = (),
    curing_containers: tuple[ConfigSubentry, ...] = (),
    lung_room_subentry: ConfigSubentry | None = None,
    room_key: str | None = None,
) -> KrautControlRuntimeData:
    """Build a ``KrautControlRuntimeData`` backed by a minimal coordinator stub."""
    fake_coord = SimpleNamespace(
        is_unloading=is_unloading,
        stored_state=SimpleNamespace(
            active_phase=active_phase,
            current_run_metadata=SimpleNamespace(run_type=run_type),
        ),
        irrigation_zone_subentries=irrigation_zones,
        curing_container_subentries=curing_containers,
        lung_room_subentry=lung_room_subentry,
        room_key=room_key,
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
    entry_id: str = "01KRAUTSECRUN0000000001",
    options: dict[str, Any] | None = None,
    device_bindings: list[dict[str, Any]] | None = None,
    subentries_data: list[dict[str, Any]] | None = None,
    runtime_data: Any = None,
    state: ConfigEntryState = ConfigEntryState.LOADED,
) -> KrautControlConfigEntry:
    """Register a ``MockConfigEntry`` in ``hass`` with controlled state and ``runtime_data``."""
    entry = make_growbox_entry(
        name=name,
        entry_id=entry_id,
        options=options,
        device_bindings=device_bindings,
        subentries_data=subentries_data,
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
) -> er.RegistryEntry:
    """Register one KrautControl entity in HA's ``EntityRegistry``."""
    return entity_reg.async_get_or_create(
        domain,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, key, subentry_id=subentry_id),
        config_entry=config_entry,
        disabled_by=disabled_by,
        original_name=original_name,
    )


# ---------------------------------------------------------------------------
# _build_irrigation_section
# ---------------------------------------------------------------------------


def test_irrigation_section_returns_none_when_unloaded_unloading_or_without_valid_zones(
    hass: HomeAssistant,
) -> None:
    """Omit irrigation section on unloaded/unloading entries and empty/blank-ID zones."""
    zone = _make_subentry(SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="zone_1", title="Zone 1")
    blank_zone = _make_subentry(SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="   ", title="Broken")

    not_loaded = _make_loaded_entry(
        hass,
        entry_id="01IRR_NOTLOADED000001",
        state=ConfigEntryState.NOT_LOADED,
        runtime_data=_make_runtime_data(irrigation_zones=(zone,)),
    )
    no_runtime = _make_loaded_entry(hass, entry_id="01IRR_NORUNTIME000002", runtime_data=None)
    wrong_runtime = _make_loaded_entry(
        hass,
        entry_id="01IRR_WRONGTYPE000003",
        runtime_data=SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False)),
    )
    unloading = _make_loaded_entry(
        hass,
        entry_id="01IRR_UNLOADING000004",
        runtime_data=_make_runtime_data(is_unloading=True, irrigation_zones=(zone,)),
    )
    no_zones = _make_loaded_entry(
        hass,
        entry_id="01IRR_NOZONES00000005",
        runtime_data=_make_runtime_data(irrigation_zones=()),
    )
    only_blank_zone = _make_loaded_entry(
        hass,
        entry_id="01IRR_BLANKZONE000006",
        runtime_data=_make_runtime_data(irrigation_zones=(blank_zone,)),
    )

    for entry in (not_loaded, no_runtime, wrong_runtime, unloading, no_zones, only_blank_zone):
        assert (
            _build_irrigation_section(
                entry,
                name="Flower Tent",
                labels=_EN_LABELS,
                language="en",
            )
            is None
        )


def test_irrigation_section_builds_card_with_strict_alerts_and_normalized_inputs(
    hass: HomeAssistant,
) -> None:
    """Build irrigation section with normalized growbox/language and strict bool alert flag."""
    blank_zone = _make_subentry(SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id=" ", title="Blank")
    valid_zone = _make_subentry(SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="zone_1", title="Bed A")
    entry = _make_loaded_entry(
        hass,
        name="Canopy Box",
        runtime_data=_make_runtime_data(irrigation_zones=(blank_zone, valid_zone)),
    )

    sec_default = _build_irrigation_section(
        entry,
        name="   ",
        labels=_DE_LABELS,
        language="de-AT",
    )
    assert sec_default == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _DE_LABELS["irrigation"],
                "heading_style": "title",
                "icon": "mdi:watering-can-outline",
            },
            {
                "type": "custom:kraut-control-irrigation-card",
                "growbox": "Canopy Box",
                "language": "de",
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }

    sec_suppressed = _build_irrigation_section(
        entry,
        name="  Custom Name  ",
        labels=_EN_LABELS,
        language="en",
        suppress_redundant_alerts=True,
    )
    assert sec_suppressed is not None
    assert sec_suppressed["cards"][1]["growbox"] == "Custom Name"
    assert sec_suppressed["cards"][1]["suppress_redundant_alerts"] is True

    # Non-bool truthy value must not activate suppress_redundant_alerts.
    sec_non_bool = _build_irrigation_section(
        entry,
        name="Canopy Box",
        labels=_EN_LABELS,
        language="en",
        suppress_redundant_alerts=cast(Any, "true"),
    )
    assert sec_non_bool is not None
    assert "suppress_redundant_alerts" not in sec_non_bool["cards"][1]


# ---------------------------------------------------------------------------
# _build_drying_and_curing_section
# ---------------------------------------------------------------------------


def test_drying_and_curing_section_gating_and_unloaded_guards(hass: HomeAssistant) -> None:
    """Gate drying/curing on active coordinator, valid containers, or post-harvest phase."""
    blank_jar = _make_subentry(SUBENTRY_TYPE_CURING_CONTAINER, subentry_id="", title="Empty")
    valid_jar = _make_subentry(SUBENTRY_TYPE_CURING_CONTAINER, subentry_id="jar_1", title="Jar 1")

    unloaded = _make_loaded_entry(hass, entry_id="01CURE_UNLOAD000001", runtime_data=None)
    assert (
        _build_drying_and_curing_section(unloaded, name="Tent", labels=_EN_LABELS, language="en")
        is None
    )

    veg_no_jars = _make_loaded_entry(
        hass,
        entry_id="01CURE_VEG000000002",
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.EARLY_VEG,
            curing_containers=(blank_jar,),
        ),
    )
    assert (
        _build_drying_and_curing_section(veg_no_jars, name="Tent", labels=_EN_LABELS, language="en")
        is None
    )

    for post_phase in (GrowthPhase.DRYING, GrowthPhase.CURING):
        post_entry = _make_loaded_entry(
            hass,
            entry_id=f"01CURE_{post_phase.value.upper()}00003",
            runtime_data=_make_runtime_data(active_phase=post_phase, curing_containers=()),
        )
        sec = _build_drying_and_curing_section(
            post_entry,
            name="Tent",
            labels=_EN_LABELS,
            language="en",
        )
        assert sec is not None
        assert sec["cards"][1]["type"] == "custom:kraut-control-curing-card"

    veg_with_jar = _make_loaded_entry(
        hass,
        entry_id="01CURE_JAR000000004",
        name="Jar Tent",
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.EARLY_VEG,
            curing_containers=(valid_jar,),
        ),
    )
    sec_jar = _build_drying_and_curing_section(
        veg_with_jar,
        name="  ",
        labels=_EN_LABELS,
        language="fr",
        journal_path="  /kraut-control/jar_tent-journal  ",
        suppress_redundant_alerts=True,
    )
    assert sec_jar == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _EN_LABELS["drying_curing"],
                "heading_style": "title",
                "icon": "mdi:bottle-tonic-outline",
            },
            {
                "type": "custom:kraut-control-curing-card",
                "growbox": "Jar Tent",
                "language": "en",
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
                "suppress_redundant_alerts": True,
                "journal_path": "/kraut-control/jar_tent-journal",
            },
        ],
    }

    # Whitespace-only journal_path and non-bool suppress_redundant_alerts must be omitted.
    sec_blank_path = _build_drying_and_curing_section(
        veg_with_jar,
        name="Jar Tent",
        labels=_EN_LABELS,
        language="en",
        journal_path="   ",
        suppress_redundant_alerts=cast(Any, 1),
    )
    assert sec_blank_path is not None
    assert "journal_path" not in sec_blank_path["cards"][1]
    assert "suppress_redundant_alerts" not in sec_blank_path["cards"][1]


# ---------------------------------------------------------------------------
# _build_run_lifecycle_section & _build_journal_section
# ---------------------------------------------------------------------------


def test_run_lifecycle_and_journal_sections_normalize_inputs_and_column_span() -> None:
    """Verify run lifecycle and journal cards, name/language normalization, and column_span."""
    run_sec = _build_run_lifecycle_section(name="   ", labels=_DE_LABELS, language="de-DE")
    assert run_sec == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _DE_LABELS["run_lifecycle"],
                "heading_style": "title",
                "icon": "mdi:chart-box-outline",
            },
            {
                "type": "custom:kraut-control-run-card",
                "growbox": DEFAULT_NAME,
                "language": "de",
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }

    journal_span2 = _build_journal_section(
        name="  Alpha Box  ",
        labels=_EN_LABELS,
        language="en-US",
        column_span=2,
    )
    assert journal_span2 == {
        "type": "grid",
        "column_span": 2,
        "cards": [
            {
                "type": "heading",
                "heading": _EN_LABELS["journal"],
                "heading_style": "title",
                "icon": "mdi:notebook-edit-outline",
            },
            {
                "type": "custom:kraut-control-journal-card",
                "growbox": "Alpha Box",
                "language": "en",
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }

    for invalid_span in (None, 0, -2, True, False):
        journal_no_span = _build_journal_section(
            name="",
            labels=_EN_LABELS,
            language="en",
            column_span=cast(Any, invalid_span),
        )
        assert "column_span" not in journal_no_span
        assert journal_no_span["cards"][1]["growbox"] == DEFAULT_NAME

    # Fresh nested dicts guarantee YAML export never emits anchors/aliases.
    exported = yaml_dump([run_sec, journal_span2])
    assert "&id" not in exported
    assert "*id" not in exported
    assert run_sec["cards"][1]["grid_options"] is not journal_span2["cards"][1]["grid_options"]


# ---------------------------------------------------------------------------
# _build_energy_section
# ---------------------------------------------------------------------------


def test_energy_section_packs_tile_pairs_and_filters_disabled_power_badges(
    hass: HomeAssistant,
) -> None:
    """Verify energy tile packing, empty/blank guards, and enabled power-sensor heading badges."""
    entity_reg = er.async_get(hass)

    blank_entry = _make_loaded_entry(hass, entry_id="   ")
    assert _build_energy_section(entity_reg, blank_entry, labels=_EN_LABELS) is None

    # Register two external power sensors in the registry: one enabled, one user-disabled.
    enabled_plug = entity_reg.async_get_or_create(
        "sensor",
        "test_plug",
        "plug_enabled",
        suggested_object_id="led_power_enabled",
    )
    disabled_plug = entity_reg.async_get_or_create(
        "sensor",
        "test_plug",
        "plug_disabled",
        suggested_object_id="pump_power_disabled",
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    entry = _make_loaded_entry(
        hass,
        entry_id="01ENERGY000000000001",
        options={CONF_POWER_SENSOR: "sensor.unregistered_strip_power"},
        device_bindings=[
            {
                "role": "grow_light",
                "control": "light.main",
                "power_sensor": enabled_plug.entity_id,
            }
        ],
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "subentry_id": "z_pwr_1",
                "data": {CONF_PUMP_POWER_SENSOR: disabled_plug.entity_id},
            },
            {
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Extra Binding",
                "subentry_id": "b_pwr_1",
                "data": {CONF_BINDING_POWER_SENSOR: disabled_plug.entity_id},
            },
        ],
    )

    # No energy/cost entities registered yet -> omit section even when power sensors exist.
    assert _build_energy_section(entity_reg, entry, labels=_EN_LABELS) is None

    # Register 3 of 4 energy/cost entities: first pair has 2 tiles (6+6), second has 1 (full).
    run_e = _register_entity(entity_reg, config_entry=entry, domain="sensor", key="run_energy")
    life_e = _register_entity(
        entity_reg, config_entry=entry, domain="sensor", key="lifetime_energy"
    )
    cost_e = _register_entity(
        entity_reg, config_entry=entry, domain="sensor", key="run_electricity_cost"
    )
    _register_entity(
        entity_reg,
        config_entry=entry,
        domain="sensor",
        key="projected_run_electricity_cost",
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    sec = _build_energy_section(entity_reg, entry, labels=_EN_LABELS)
    assert sec is not None
    heading = sec["cards"][0]
    assert heading == {
        "type": "heading",
        "heading": _EN_LABELS["energy"],
        "heading_style": "title",
        "icon": "mdi:lightning-bolt-outline",
        "badges": [
            {"type": "entity", "entity": "sensor.unregistered_strip_power"},
            {"type": "entity", "entity": enabled_plug.entity_id},
        ],
    }
    tiles = sec["cards"][1:]
    assert [tile["entity"] for tile in tiles] == [
        run_e.entity_id,
        life_e.entity_id,
        cost_e.entity_id,
    ]
    assert [tile["name"] for tile in tiles] == [
        _EN_LABELS["tile_run_energy"],
        _EN_LABELS["tile_total_energy"],
        _EN_LABELS["tile_run_cost"],
    ]
    assert tiles[0]["grid_options"]["columns"] == 6
    assert tiles[1]["grid_options"]["columns"] == 6
    assert tiles[2]["grid_options"]["columns"] == "full"

    # When every configured power sensor is disabled, omit heading badges cleanly.
    only_disabled_entry = _make_loaded_entry(
        hass,
        entry_id="01ENERGY000000000002",
        options={CONF_POWER_SENSOR: disabled_plug.entity_id},
    )
    _register_entity(
        entity_reg, config_entry=only_disabled_entry, domain="sensor", key="run_energy"
    )
    sec_no_badges = _build_energy_section(entity_reg, only_disabled_entry, labels=_EN_LABELS)
    assert sec_no_badges is not None
    assert "badges" not in sec_no_badges["cards"][0]


# ---------------------------------------------------------------------------
# _build_field_guide_tip_section
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "option_value",
    [True, None, "false", 0, ""],
)
def test_field_guide_tip_section_strict_bool_option_and_navigation(
    hass: HomeAssistant,
    option_value: object,
) -> None:
    """Treat missing/None/non-bool show_field_guide values as default True and resolve nav paths."""
    entry = _make_loaded_entry(
        hass,
        entry_id=f"01FG_OPT_{type(option_value).__name__}_{option_value}",
        name="Guide Tent",
        options={CONF_SHOW_FIELD_GUIDE: option_value},
    )
    sec = _build_field_guide_tip_section(
        entry,
        language="de-AT",
        standalone=True,
        sidebar_enabled=True,
        show_guide_tab=True,
    )
    assert sec == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": "Kraut-Guide · Phasentipp",
                "heading_style": "title",
                "icon": "mdi:book-open-page-variant-outline",
                "tap_action": {
                    "action": "navigate",
                    "navigation_path": "/kraut-control/field-guide",
                },
            },
            {
                "type": "custom:kraut-control-phase-tip-card",
                "growbox": "Guide Tent",
                "language": "de",
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
                "field_guide_path": "/kraut-control/field-guide",
            },
        ],
    }


def test_field_guide_tip_section_disabled_force_and_omitted_nav(hass: HomeAssistant) -> None:
    """Respect explicit False, strict force flag, built-in nav, and omitted nav when disabled."""
    entry = _make_loaded_entry(
        hass,
        entry_id="01FG_OFF00000000001",
        name="Silent Tent",
        options={CONF_SHOW_FIELD_GUIDE: False},
    )
    assert _build_field_guide_tip_section(entry, language="en") is None
    # Non-bool truthy force must not bypass disabled option.
    assert _build_field_guide_tip_section(entry, language="en", force=cast(Any, "yes")) is None

    # Forced section with guide tab disabled omits both tap_action and field_guide_path.
    forced_no_tab = _build_field_guide_tip_section(
        entry,
        language="en",
        force=True,
        standalone=False,
        show_guide_tab=False,
    )
    assert forced_no_tab is not None
    assert "tap_action" not in forced_no_tab["cards"][0]
    assert "field_guide_path" not in forced_no_tab["cards"][1]

    # Standalone with sidebar disabled also omits navigation paths.
    forced_no_sidebar = _build_field_guide_tip_section(
        entry,
        language="en",
        force=True,
        standalone=True,
        sidebar_enabled=False,
        show_guide_tab=True,
    )
    assert forced_no_sidebar is not None
    assert "tap_action" not in forced_no_sidebar["cards"][0]
    assert "field_guide_path" not in forced_no_sidebar["cards"][1]

    # Built-in dashboard emits relative field-guide path.
    builtin = _build_field_guide_tip_section(
        entry,
        language="en",
        force=True,
        standalone=False,
        show_guide_tab=True,
    )
    assert builtin is not None
    assert builtin["cards"][0]["tap_action"] == {
        "action": "navigate",
        "navigation_path": "field-guide",
    }
    assert builtin["cards"][1]["field_guide_path"] == "field-guide"


# ---------------------------------------------------------------------------
# _build_activity_log_section
# ---------------------------------------------------------------------------


def test_activity_log_section_guards_unloaded_blank_ids_and_empty_entities(
    hass: HomeAssistant,
) -> None:
    """Return None when entry_id is blank, coordinator is inactive, or no entities qualify."""
    entity_reg = er.async_get(hass)

    blank_id = _make_loaded_entry(hass, entry_id="   ", runtime_data=_make_runtime_data())
    unloaded = _make_loaded_entry(hass, entry_id="01ACT_UNLOAD000001", runtime_data=None)
    unloading = _make_loaded_entry(
        hass,
        entry_id="01ACT_UNLOADING002",
        runtime_data=_make_runtime_data(is_unloading=True),
    )
    empty_entities = _make_loaded_entry(
        hass,
        entry_id="01ACT_EMPTY0000003",
        runtime_data=_make_runtime_data(
            lung_room_subentry=_make_subentry(
                SUBENTRY_TYPE_LUNG_ROOM,
                subentry_id="",
                title="   ",
                data={CONF_ROOM_NAME: "   "},
            ),
            room_key="   ",
            irrigation_zones=(
                _make_subentry(SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="   ", title="Broken"),
            ),
        ),
    )

    for entry in (blank_id, unloaded, unloading, empty_entities):
        assert (
            _build_activity_log_section(
                entity_reg,
                entry,
                labels=_EN_LABELS,
                shared_room_status_eids={},
            )
            is None
        )


def test_activity_log_section_deduplicates_filters_disabled_and_resolves_room_keys(
    hass: HomeAssistant,
) -> None:
    """Collect status, shared room, and zone entities with deduplication and room_key fallback."""
    entity_reg = er.async_get(hass)

    lung_sub = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_1",
        title="Basement",
        data={CONF_ROOM_NAME: "Basement Room"},
    )
    zone_ok = _make_subentry(SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="iz_1", title="Zone 1")
    zone_missing = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="iz_missing", title="Zone 2"
    )
    zone_blank = _make_subentry(SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="  ", title="Broken")

    # Whitespace coord.room_key falls back cleanly to lung_room_key(lung_sub) == "basement_room".
    entry = _make_loaded_entry(
        hass,
        entry_id="01ACT_FULL00000001",
        runtime_data=_make_runtime_data(
            lung_room_subentry=lung_sub,
            room_key="   ",
            irrigation_zones=(zone_blank, zone_ok, zone_missing),
        ),
    )

    status_reg = _register_entity(entity_reg, config_entry=entry, domain="sensor", key="status")
    irr_reg = _register_entity(
        entity_reg,
        config_entry=entry,
        domain="sensor",
        key="irrigation_status",
        subentry_id="iz_1",
    )
    disabled_room_status = _register_entity(
        entity_reg,
        config_entry=entry,
        domain="sensor",
        key="lung_room_status",
        subentry_id="lr_disabled",
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    shared_map = MappingProxyType(
        {
            "basement_room": (
                "  ",
                f"  {status_reg.entity_id.upper()}  ",
                "sensor.partner_room_status",
                "SENSOR.PARTNER_ROOM_STATUS",
                disabled_room_status.entity_id,
                "sensor.second_room_status",
            ),
        }
    )

    sec = _build_activity_log_section(
        entity_reg,
        entry,
        labels=_EN_LABELS,
        shared_room_status_eids=shared_map,
        column_span=2,
    )
    assert sec == {
        "type": "grid",
        "column_span": 2,
        "cards": [
            {
                "type": "heading",
                "heading": _EN_LABELS["activity"],
                "heading_style": "title",
                "icon": "mdi:history",
            },
            {
                "type": "logbook",
                "entities": [
                    status_reg.entity_id,
                    "sensor.partner_room_status",
                    "sensor.second_room_status",
                    irr_reg.entity_id,
                ],
                "hours_to_show": 24,
                "grid_options": {"columns": "full", "rows": 7},
            },
        ],
    }

    # Explicit coord.room_key takes precedence over lung_room_key(lung_sub), and invalid span omitted.
    explicit_entry = _make_loaded_entry(
        hass,
        entry_id="01ACT_EXPLICIT0002",
        runtime_data=_make_runtime_data(
            lung_room_subentry=lung_sub,
            room_key="custom_room_key",
        ),
    )
    sec_explicit = _build_activity_log_section(
        entity_reg,
        explicit_entry,
        labels=_DE_LABELS,
        shared_room_status_eids={"custom_room_key": ["sensor.explicit_room_status"]},
        column_span=0,
    )
    assert sec_explicit is not None
    assert "column_span" not in sec_explicit
    assert sec_explicit["cards"][0]["heading"] == _DE_LABELS["activity"]
    assert sec_explicit["cards"][1]["entities"] == ["sensor.explicit_room_status"]


def test_energy_section_uses_rolling_30d_tile_label_for_mother_runs(
    hass: HomeAssistant,
) -> None:
    """Mother-plant runs label the projected cost tile 'Est. 30 d' / 'Ca. 30 T.'."""
    entity_reg = er.async_get(hass)
    mother_entry = _make_loaded_entry(
        hass,
        entry_id="01ENERGY_MOTHER00001",
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.EARLY_VEG,
            run_type="mother",
        ),
    )
    proj_e = _register_entity(
        entity_reg,
        config_entry=mother_entry,
        domain="sensor",
        key="projected_run_electricity_cost",
    )

    sec_en = _build_energy_section(entity_reg, mother_entry, labels=_EN_LABELS)
    assert sec_en is not None
    assert sec_en["cards"][1]["entity"] == proj_e.entity_id
    assert sec_en["cards"][1]["name"] == _EN_LABELS["tile_projected_cost_rolling_30d"]
    assert sec_en["cards"][1]["name"] == "Est. 30 d"

    sec_de = _build_energy_section(entity_reg, mother_entry, labels=_DE_LABELS)
    assert sec_de is not None
    assert sec_de["cards"][1]["name"] == "Ca.\u00a030\u00a0T."
