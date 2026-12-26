"""Unit tests for Lung Room(s) Lovelace view and section-filtering builders."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast

from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util.yaml import dump as yaml_dump
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_ROOM_NAME,
    CONF_WINDOW_SENSORS,
    DEFAULT_LUNG_ROOM_NAME,
    DOMAIN,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine.models import OperatingMode
from custom_components.kraut_control.frontend.const import LUNG_ROOMS_VIEW_PATH
from custom_components.kraut_control.frontend.dashboard.lung_rooms_view import (
    _build_lung_room_activity_section,
    _build_lung_room_climate_section,
    _build_lung_room_section,
    _build_lung_room_status_section,
    _build_lung_rooms_view,
    _extract_window_entity_ids,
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


def _make_lung_subentry(
    *,
    subentry_id: str = "lr_1",
    title: str = "Basement Room",
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Create a typed Lung Room ``ConfigSubentry`` stub."""
    return ConfigSubentry(
        data=MappingProxyType(dict(data or {})),
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title=title,
        unique_id=subentry_id or None,
        subentry_id=subentry_id,
    )


def _make_adapter(*watched_entity_ids: object) -> Any:
    """Create a minimal room-adapter stub exposing ``watched_entity_ids``."""
    return SimpleNamespace(watched_entity_ids=tuple(watched_entity_ids))


def _make_runtime_data(
    *,
    is_unloading: bool = False,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    lung_room_subentry: ConfigSubentry | None = None,
    room_key: str | None = None,
    room_adapters: Mapping[str, Any] | None = None,
) -> KrautControlRuntimeData:
    """Build a ``KrautControlRuntimeData`` backed by a minimal coordinator stub."""
    fake_coord = SimpleNamespace(
        is_unloading=is_unloading,
        stored_state=SimpleNamespace(operating_mode=operating_mode),
        lung_room_subentry=lung_room_subentry,
        room_key=room_key,
        room_adapters=dict(room_adapters or {}),
    )
    return KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=cast(Any, SimpleNamespace()),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, fake_coord),
    )


def _make_entry(
    hass: HomeAssistant,
    *,
    name: str = "Flower Tent",
    entry_id: str = "01KRAUTLRVIEW0000000001",
    runtime_data: Any = None,
    state: ConfigEntryState = ConfigEntryState.LOADED,
    disabled_by: ConfigEntryDisabler | None = None,
) -> KrautControlConfigEntry:
    """Register a ``MockConfigEntry`` in ``hass`` with controlled lifecycle metadata."""
    entry = make_growbox_entry(name=name, entry_id=entry_id)
    entry.add_to_hass(hass)
    entry.mock_state(hass, state)
    if disabled_by is not None:
        object.__setattr__(entry, "disabled_by", disabled_by)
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
) -> er.RegistryEntry:
    """Register one KrautControl entity in Home Assistant's ``EntityRegistry``."""
    return entity_reg.async_get_or_create(
        domain,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, key, subentry_id=subentry_id),
        config_entry=config_entry,
        disabled_by=disabled_by,
    )


def _register_external_entity(
    entity_reg: er.EntityRegistry,
    *,
    domain: str,
    unique_id: str,
    object_id: str,
    disabled_by: er.RegistryEntryDisabler | None = None,
) -> er.RegistryEntry:
    """Register a non-KrautControl entity in Home Assistant's ``EntityRegistry``."""
    return entity_reg.async_get_or_create(
        domain,
        "external_test",
        unique_id,
        suggested_object_id=object_id,
        disabled_by=disabled_by,
    )


# ---------------------------------------------------------------------------
# _extract_window_entity_ids
# ---------------------------------------------------------------------------


def test_extract_window_entity_ids_normalizes_deduplicates_and_filters_disabled(
    hass: HomeAssistant,
) -> None:
    """Support single strings, sequences, case-insensitive dedup, and registry filtering."""
    entity_reg = er.async_get(hass)
    enabled_win = _register_external_entity(
        entity_reg,
        domain="binary_sensor",
        unique_id="win_enabled",
        object_id="lr_win_enabled",
    )
    disabled_win = _register_external_entity(
        entity_reg,
        domain="binary_sensor",
        unique_id="win_disabled",
        object_id="lr_win_disabled",
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    # Non-sequence / binary / blank inputs yield empty lists.
    for raw in (None, 42, b"binary_sensor.bytes", bytearray(b"x"), {"a": "b"}, "   "):
        sub = SimpleNamespace(data={CONF_WINDOW_SENSORS: raw})
        assert _extract_window_entity_ids(sub, entity_reg=entity_reg) == []

    # Single string sensor is supported and filtered by registry state.
    single_sub = SimpleNamespace(data={CONF_WINDOW_SENSORS: f"  {enabled_win.entity_id}  "})
    assert _extract_window_entity_ids(single_sub, entity_reg=entity_reg) == [enabled_win.entity_id]

    disabled_single = SimpleNamespace(data={CONF_WINDOW_SENSORS: disabled_win.entity_id.upper()})
    assert _extract_window_entity_ids(disabled_single, entity_reg=entity_reg) == []

    # Sequence filters blanks/non-strings, case-insensitively deduplicates, and preserves external.
    seq_sub = _make_lung_subentry(
        data={
            CONF_WINDOW_SENSORS: [
                "   ",
                123,
                f"  {enabled_win.entity_id} ",
                enabled_win.entity_id.upper(),
                disabled_win.entity_id,
                disabled_win.entity_id.upper(),
                "binary_sensor.unregistered_window",
                "BINARY_SENSOR.UNREGISTERED_WINDOW",
            ]
        }
    )
    assert _extract_window_entity_ids(seq_sub, entity_reg=entity_reg) == [
        enabled_win.entity_id,
        "binary_sensor.unregistered_window",
    ]
    # Without entity_reg, disabled entities are not queried and remain in the raw list.
    assert _extract_window_entity_ids(seq_sub) == [
        enabled_win.entity_id,
        disabled_win.entity_id,
        "binary_sensor.unregistered_window",
    ]


# ---------------------------------------------------------------------------
# _build_lung_room_status_section
# ---------------------------------------------------------------------------


def test_status_section_builds_status_alert_windows_devices_and_clones_links(
    hass: HomeAssistant,
) -> None:
    """Build status card with mold alert, cloned links, packed windows, and room actuators."""
    entity_reg = er.async_get(hass)
    enabled_win = _register_external_entity(
        entity_reg,
        domain="binary_sensor",
        unique_id="status_win_ok",
        object_id="status_win_ok",
    )
    disabled_win = _register_external_entity(
        entity_reg,
        domain="binary_sensor",
        unique_id="status_win_off",
        object_id="status_win_off",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    lung_sub = _make_lung_subentry(
        subentry_id="lr_status_1",
        title="Title Room",
        data={
            CONF_ROOM_NAME: "  Cellar Room  ",
            CONF_WINDOW_SENSORS: [
                enabled_win.entity_id,
                disabled_win.entity_id,
                enabled_win.entity_id.upper(),
                "binary_sensor.balcony_a",
                "binary_sensor.balcony_b",
            ],
        },
    )
    entry = _make_entry(
        hass,
        name="Alpha Tent",
        entry_id="01LRSTATUS00000000001",
        runtime_data=_make_runtime_data(
            lung_room_subentry=lung_sub,
            room_adapters={"dehum": _make_adapter("switch.room_dehum")},
        ),
    )
    status_reg = _register_entity(
        entity_reg,
        config_entry=entry,
        domain="sensor",
        key="lung_room_status",
        subentry_id="lr_status_1",
    )
    mold_reg = _register_entity(
        entity_reg,
        config_entry=entry,
        domain="binary_sensor",
        key="lung_room_mold_risk",
        subentry_id="lr_status_1",
    )

    caller_links = [
        {"label": "  Alpha Tent  ", "path": "  /kraut-control/alpha_tent  "},
        {"label": "   ", "path": "/kraut-control/ignored"},
        {"label": "No Path", "path": "   "},
    ]
    sec = _build_lung_room_status_section(
        entity_reg,
        entry,
        lung_sub,
        room_title="   ",
        primary_tent_name="   ",
        tent_names="   ",
        multi_room=True,
        labels=_DE_LABELS,
        language="de-AT",
        field_guide_path="  /kraut-control/field-guide  ",
        context_links=caller_links,
    )

    # Mutating caller_links after construction must not affect the generated Lovelace card.
    caller_links[0]["label"] = "MUTATED"

    assert sec["type"] == "grid"
    cards = sec["cards"]
    assert cards[0] == {
        "type": "heading",
        "heading": "Cellar Room",
        "heading_style": "title",
        "icon": "mdi:home-thermometer-outline",
    }
    assert cards[1] == {
        "type": "custom:kraut-control-status-card",
        "entity": status_reg.entity_id,
        "language": "de",
        "field_guide_path": "/kraut-control/field-guide",
        "context_subtitle": _DE_LABELS["lung_room_tents_plain"].format(tents="Alpha Tent"),
        "context_links": [{"label": "Alpha Tent", "path": "/kraut-control/alpha_tent"}],
        "alerts": [
            {
                "entity": mold_reg.entity_id,
                "kind": "lung_room_mold_risk",
                "severity": "error",
                "detail_attribute": "detail",
            }
        ],
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    assert "show_telemetry" not in cards[1]

    # 3 enabled window tiles pack cleanly as 6 + 6 + full (disabled window excluded before packing).
    assert cards[2:5] == [
        {
            "type": "tile",
            "entity": enabled_win.entity_id,
            "grid_options": {"columns": 6, "rows": "auto"},
        },
        {
            "type": "tile",
            "entity": "binary_sensor.balcony_a",
            "grid_options": {"columns": 6, "rows": "auto"},
        },
        {
            "type": "tile",
            "entity": "binary_sensor.balcony_b",
            "grid_options": {"columns": "full", "rows": "auto"},
        },
    ]
    assert cards[5] == {
        "type": "heading",
        "heading": _DE_LABELS["lung_room_devices"],
        "heading_style": "title",
        "icon": "mdi:devices",
    }
    assert cards[6] == {
        "type": "custom:kraut-control-actuators-card",
        "growbox": "Alpha Tent",
        "scope": "lung_room",
        "language": "de",
        "show_header": False,
        "field_guide_path": "/kraut-control/field-guide",
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    assert cards[1]["grid_options"] is not cards[6]["grid_options"]
    dumped = yaml_dump(sec)
    assert "&id" not in dumped
    assert "*id" not in dumped


def test_status_section_fallbacks_strict_bools_and_inactive_entry_guards(
    hass: HomeAssistant,
) -> None:
    """Verify markdown fallback, title fallback chain, strict multi_room, and inactive guards."""
    entity_reg = er.async_get(hass)

    # Blank subentry_id + None CONF_ROOM_NAME + blank title falls back cleanly to DEFAULT_LUNG_ROOM_NAME.
    blank_sub = _make_lung_subentry(
        subentry_id="   ",
        title="   ",
        data={CONF_ROOM_NAME: None},
    )
    unloaded_entry = _make_entry(
        hass,
        name="Fallback Tent",
        entry_id="01LRSTATUS_FB0000001",
        runtime_data=None,
    )
    sec_blank = _build_lung_room_status_section(
        entity_reg,
        unloaded_entry,
        blank_sub,
        room_title="",
        primary_tent_name="Fallback Tent",
        tent_names="Fallback Tent, Partner Tent",
        multi_room=True,
        labels=_EN_LABELS,
        language="fr",
        field_guide_path="   ",
    )
    assert sec_blank["cards"] == [
        {
            "type": "heading",
            "heading": DEFAULT_LUNG_ROOM_NAME,
            "heading_style": "title",
            "icon": "mdi:home-thermometer-outline",
        },
        {
            "type": "markdown",
            "content": _EN_LABELS["lung_room_tents"].format(tents="Fallback Tent, Partner Tent"),
        },
    ]

    # Active status entity without mold alert, invalid-only context_links, non-bool multi_room,
    # and unloading entry must omit alerts, context_links, and actuators card safely.
    valid_sub = _make_lung_subentry(
        subentry_id="lr_unloading_1",
        title="   ",
        data={CONF_ROOM_NAME: None},
    )
    unloading_entry = _make_entry(
        hass,
        name="Unloading Tent",
        entry_id="01LRSTATUS_UNL000002",
        runtime_data=_make_runtime_data(
            is_unloading=True,
            lung_room_subentry=valid_sub,
            room_adapters={"vent": _make_adapter("fan.room_vent")},
        ),
    )
    status_reg = _register_entity(
        entity_reg,
        config_entry=unloading_entry,
        domain="sensor",
        key="lung_room_status",
        subentry_id="lr_unloading_1",
    )
    _register_entity(
        entity_reg,
        config_entry=unloading_entry,
        domain="binary_sensor",
        key="lung_room_mold_risk",
        subentry_id="lr_unloading_1",
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    sec_unloading = _build_lung_room_status_section(
        entity_reg,
        unloading_entry,
        valid_sub,
        room_title="Ignored Because Non-Bool",
        primary_tent_name="Unloading Tent",
        tent_names="Unloading Tent",
        multi_room=cast(Any, "true"),
        labels=_EN_LABELS,
        language="en",
        field_guide_path="   ",
        context_links=[{"label": " ", "path": "tent"}],
    )
    assert sec_unloading["cards"][0]["heading"] == _EN_LABELS["lung_room_overview"]
    assert sec_unloading["cards"][1] == {
        "type": "custom:kraut-control-status-card",
        "entity": status_reg.entity_id,
        "language": "en",
        "field_guide_path": None,
        "context_subtitle": _EN_LABELS["lung_room_tents_plain"].format(tents="Unloading Tent"),
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    assert len(sec_unloading["cards"]) == 2


# ---------------------------------------------------------------------------
# _build_lung_room_climate_section
# ---------------------------------------------------------------------------


def test_climate_section_guards_and_sensor_gating(hass: HomeAssistant) -> None:
    """Gate climate chart on active coordinator, valid subentry_id, and any enabled sensor."""
    entity_reg = er.async_get(hass)
    lung_sub = _make_lung_subentry(subentry_id="lr_clim_1", title="Climate Room")

    not_loaded = _make_entry(
        hass,
        entry_id="01LRCLIM_NOTLOAD0001",
        state=ConfigEntryState.NOT_LOADED,
        runtime_data=_make_runtime_data(lung_room_subentry=lung_sub),
    )
    disabled_entry = _make_entry(
        hass,
        entry_id="01LRCLIM_DISABLED002",
        disabled_by=ConfigEntryDisabler.USER,
        runtime_data=_make_runtime_data(lung_room_subentry=lung_sub),
    )
    no_runtime = _make_entry(hass, entry_id="01LRCLIM_NORUN000003", runtime_data=None)
    foreign_runtime = _make_entry(
        hass,
        entry_id="01LRCLIM_FOREIGN0004",
        runtime_data=SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False)),
    )
    unloading = _make_entry(
        hass,
        entry_id="01LRCLIM_UNLOAD00005",
        runtime_data=_make_runtime_data(is_unloading=True, lung_room_subentry=lung_sub),
    )
    active = _make_entry(
        hass,
        name="Climate Tent",
        entry_id="01LRCLIM_ACTIVE00006",
        runtime_data=_make_runtime_data(lung_room_subentry=lung_sub),
    )

    for bad_entry in (not_loaded, disabled_entry, no_runtime, foreign_runtime, unloading):
        _register_entity(
            entity_reg,
            config_entry=bad_entry,
            domain="sensor",
            key="lung_room_temperature",
            subentry_id="lr_clim_1",
        )
        assert (
            _build_lung_room_climate_section(
                entity_reg,
                bad_entry,
                "lr_clim_1",
                primary_tent_name="Tent",
                labels=_EN_LABELS,
                language="en",
            )
            is None
        )

    # Blank psid and disabled-only sensors return None.
    assert (
        _build_lung_room_climate_section(
            entity_reg,
            active,
            "   ",
            primary_tent_name="Climate Tent",
            labels=_EN_LABELS,
            language="en",
        )
        is None
    )
    _register_entity(
        entity_reg,
        config_entry=active,
        domain="sensor",
        key="lung_room_temperature",
        subentry_id="lr_clim_1",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    assert (
        _build_lung_room_climate_section(
            entity_reg,
            active,
            "lr_clim_1",
            primary_tent_name="Climate Tent",
            labels=_EN_LABELS,
            language="en",
        )
        is None
    )

    # Enabling VPD alone unlocks the chart card and normalizes blank growbox & language.
    _register_entity(
        entity_reg,
        config_entry=active,
        domain="sensor",
        key="lung_room_vpd",
        subentry_id="lr_clim_1",
    )
    sec = _build_lung_room_climate_section(
        entity_reg,
        active,
        "  lr_clim_1  ",
        primary_tent_name="  ",
        labels=_DE_LABELS,
        language="de-CH",
    )
    assert sec == {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": _DE_LABELS["lung_room_climate"],
                "heading_style": "title",
                "icon": "mdi:thermometer-lines",
            },
            {
                "type": "custom:kraut-control-climate-chart-card",
                "growbox": "Climate Tent",
                "scope": "lung_room",
                "default_metric": "temp",
                "language": "de",
                "show_header": False,
                "suppress_mold_alert_banner": True,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }


# ---------------------------------------------------------------------------
# _build_lung_room_activity_section
# ---------------------------------------------------------------------------


def test_activity_section_guards_deduplicates_and_filters_registry_disabled(
    hass: HomeAssistant,
) -> None:
    """Collect deduplicated, enabled status/window/adapter entities and guard inactive entries."""
    entity_reg = er.async_get(hass)
    disabled_status = _register_external_entity(
        entity_reg,
        domain="sensor",
        unique_id="act_disabled_status",
        object_id="act_disabled_status",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    disabled_win = _register_external_entity(
        entity_reg,
        domain="binary_sensor",
        unique_id="act_disabled_win",
        object_id="act_disabled_win",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    enabled_fan = _register_external_entity(
        entity_reg,
        domain="fan",
        unique_id="act_enabled_fan",
        object_id="act_enabled_fan",
    )
    disabled_dehum = _register_external_entity(
        entity_reg,
        domain="switch",
        unique_id="act_disabled_dehum",
        object_id="act_disabled_dehum",
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    sub = _make_lung_subentry(
        subentry_id="lr_act_1",
        data={
            CONF_WINDOW_SENSORS: [
                "binary_sensor.win_main",
                "BINARY_SENSOR.WIN_MAIN",
                disabled_win.entity_id,
            ]
        },
    )

    # Inactive / unloading entries return None cleanly.
    unloaded = _make_entry(hass, entry_id="01LRACT_UNLOAD000001", runtime_data=None)
    unloading = _make_entry(
        hass,
        entry_id="01LRACT_TEARDOWN0002",
        runtime_data=_make_runtime_data(is_unloading=True, lung_room_subentry=sub),
    )
    for bad in (unloaded, unloading):
        assert (
            _build_lung_room_activity_section(
                bad,
                sub,
                room_key="basement",
                labels=_EN_LABELS,
                shared_room_status_eids={"basement": ["sensor.room_status"]},
                entity_reg=entity_reg,
            )
            is None
        )

    active = _make_entry(
        hass,
        entry_id="01LRACT_ACTIVE000003",
        runtime_data=_make_runtime_data(
            lung_room_subentry=sub,
            room_adapters={
                "vent": _make_adapter(
                    "   ",
                    enabled_fan.entity_id,
                    enabled_fan.entity_id.upper(),
                    "BINARY_SENSOR.WIN_MAIN",
                ),
                "dehum": _make_adapter(disabled_dehum.entity_id.upper(), None),
            },
        ),
    )

    shared_map = MappingProxyType(
        {
            "basement": (
                "  ",
                "  sensor.room_status_a  ",
                "SENSOR.ROOM_STATUS_A",
                disabled_status.entity_id,
            ),
            "": ("sensor.must_not_match_blank_key",),
        }
    )

    sec = _build_lung_room_activity_section(
        active,
        sub,
        room_key="  basement  ",
        labels=_EN_LABELS,
        shared_room_status_eids=shared_map,
        entity_reg=entity_reg,
    )
    assert sec == {
        "type": "grid",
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
                    "sensor.room_status_a",
                    "binary_sensor.win_main",
                    enabled_fan.entity_id,
                ],
                "hours_to_show": 24,
                "grid_options": {"columns": "full", "rows": 5},
            },
        ],
    }

    # Blank room_key skips shared_room_status_eids lookup (never matches "" key) and still
    # collects window + adapter entities; when none survive, returns None.
    blank_key_sec = _build_lung_room_activity_section(
        active,
        sub,
        room_key="   ",
        labels=_EN_LABELS,
        shared_room_status_eids=shared_map,
        entity_reg=entity_reg,
    )
    assert blank_key_sec is not None
    assert blank_key_sec["cards"][1]["entities"] == [
        "binary_sensor.win_main",
        enabled_fan.entity_id,
    ]

    empty_entry = _make_entry(
        hass,
        entry_id="01LRACT_EMPTY0000004",
        runtime_data=_make_runtime_data(
            lung_room_subentry=_make_lung_subentry(subentry_id="lr_empty", data={}),
            room_adapters={"dehum": _make_adapter(disabled_dehum.entity_id)},
        ),
    )
    assert (
        _build_lung_room_activity_section(
            empty_entry,
            SimpleNamespace(data={CONF_WINDOW_SENSORS: [disabled_win.entity_id]}),
            room_key="basement",
            labels=_EN_LABELS,
            shared_room_status_eids={"basement": [disabled_status.entity_id]},
            entity_reg=entity_reg,
        )
        is None
    )

    # Backwards-compatible call without entity_reg preserves duck-typed window sensors.
    legacy_sec = _build_lung_room_activity_section(
        empty_entry,
        SimpleNamespace(data={CONF_WINDOW_SENSORS: "binary_sensor.legacy_win"}),
        room_key="missing",
        labels=_EN_LABELS,
        shared_room_status_eids={},
    )
    assert legacy_sec is not None
    assert legacy_sec["cards"][1]["entities"] == [
        "binary_sensor.legacy_win",
        disabled_dehum.entity_id,
    ]


# ---------------------------------------------------------------------------
# _build_lung_rooms_view
# ---------------------------------------------------------------------------


def test_lung_rooms_view_filters_entries_deduplicates_selects_active_controller_and_titles(
    hass: HomeAssistant,
) -> None:
    """Verify entry filtering, shared-room primary selection, room title fallback, and nav paths."""
    entity_reg = er.async_get(hass)

    # Shared room: standby tent appears first, active autopilot tent appears second.
    # Also test None CONF_ROOM_NAME falling back cleanly to subentry.title (never "None").
    shared_sub_standby = _make_lung_subentry(
        subentry_id="lr_shared_a",
        title="Basement Room",
        data={CONF_ROOM_NAME: None},
    )
    shared_sub_active = _make_lung_subentry(
        subentry_id="lr_shared_b",
        title="Basement Room",
        data={CONF_ROOM_NAME: None, CONF_WINDOW_SENSORS: ["binary_sensor.cellar_win"]},
    )
    standby_tent = _make_entry(
        hass,
        name="Standby Tent",
        entry_id="01LRVIEW_STANDBY0001",
        runtime_data=_make_runtime_data(
            operating_mode=OperatingMode.STANDBY,
            lung_room_subentry=shared_sub_standby,
            room_key="   ",  # whitespace falls back to lung_room_key -> "basement_room"
        ),
    )
    active_tent = _make_entry(
        hass,
        name="Active Tent",
        entry_id="01LRVIEW_ACTIVE00002",
        runtime_data=_make_runtime_data(
            operating_mode=OperatingMode.AUTOPILOT,
            lung_room_subentry=shared_sub_active,
            room_key="basement_room",
            room_adapters={"vent": _make_adapter("fan.basement_hrv")},
        ),
    )
    status_reg = _register_entity(
        entity_reg,
        config_entry=active_tent,
        domain="sensor",
        key="lung_room_status",
        subentry_id="lr_shared_b",
    )
    _register_entity(
        entity_reg,
        config_entry=active_tent,
        domain="sensor",
        key="lung_room_temperature",
        subentry_id="lr_shared_b",
    )

    # Entries that must all be skipped cleanly.
    blank_eid_entry = _make_entry(
        hass,
        name="Blank ID",
        entry_id="   ",
        runtime_data=_make_runtime_data(lung_room_subentry=shared_sub_active),
    )
    no_room_entry = _make_entry(
        hass,
        name="No Room",
        entry_id="01LRVIEW_NOROOM00003",
        runtime_data=_make_runtime_data(lung_room_subentry=None),
    )
    blank_sub_entry = _make_entry(
        hass,
        name="Blank Sub",
        entry_id="01LRVIEW_BLANKSUB004",
        runtime_data=_make_runtime_data(
            lung_room_subentry=_make_lung_subentry(subentry_id="   ", title="Broken")
        ),
    )
    unloading_entry = _make_entry(
        hass,
        name="Unloading",
        entry_id="01LRVIEW_UNLOAD00005",
        runtime_data=_make_runtime_data(is_unloading=True, lung_room_subentry=shared_sub_active),
    )
    disabled_entry = _make_entry(
        hass,
        name="Disabled",
        entry_id="01LRVIEW_DISABLD0006",
        disabled_by=ConfigEntryDisabler.USER,
        runtime_data=_make_runtime_data(lung_room_subentry=shared_sub_active),
    )

    view = _build_lung_rooms_view(
        entity_reg,
        [
            blank_eid_entry,
            no_room_entry,
            blank_sub_entry,
            unloading_entry,
            disabled_entry,
            standby_tent,
            active_tent,
            active_tent,  # duplicate entry_id must be deduplicated
        ],
        labels=_EN_LABELS,
        language="en-US",
        shared_room_status_eids={"basement_room": [status_reg.entity_id]},
        field_guide_path="field-guide",
        entry_paths={
            standby_tent.entry_id: "standby_tent",
            active_tent.entry_id: "active_tent",
        },
        standalone=False,
        sidebar_enabled=True,
        show_icon_and_title=True,
    )

    assert view["type"] == "sections"
    assert view["path"] == LUNG_ROOMS_VIEW_PATH
    assert view["title"] == "Basement Room"
    assert view["show_icon_and_title"] is True
    assert view["max_columns"] == 3
    assert len(view["sections"]) == 3

    # Column 1 reflects Active Tent as controller while preserving both tents in order.
    col1_cards = view["sections"][0]["cards"]
    assert col1_cards[0]["heading"] == _EN_LABELS["lung_room_overview"]
    assert col1_cards[1]["entity"] == status_reg.entity_id
    assert col1_cards[1]["context_subtitle"] == _EN_LABELS["lung_room_tents_plain"].format(
        tents="Standby Tent, Active Tent"
    )
    assert col1_cards[1]["context_links"] == [
        {"label": "Standby Tent", "path": "standby_tent"},
        {"label": "Active Tent", "path": "active_tent"},
    ]
    assert col1_cards[-1]["growbox"] == "Active Tent"
    assert view["sections"][1]["cards"][1]["growbox"] == "Active Tent"
    assert view["sections"][2]["cards"][1]["entities"] == [
        status_reg.entity_id,
        "binary_sensor.cellar_win",
        "fan.basement_hrv",
    ]


def test_lung_rooms_view_multi_room_empty_paths_strict_bools_and_yaml_anchors(
    hass: HomeAssistant,
) -> None:
    """Verify multi-room tab title, fallback to first member, path edge cases, and strict bools."""
    entity_reg = er.async_get(hass)

    # Empty / inactive input yields empty sections with generic tab title.
    empty_view = _build_lung_rooms_view(
        entity_reg,
        [],
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={},
        show_icon_and_title=cast(Any, "true"),
    )
    assert empty_view == {
        "type": "sections",
        "title": _EN_LABELS["lung_rooms_tab"],
        "path": LUNG_ROOMS_VIEW_PATH,
        "icon": "mdi:home-thermometer-outline",
        "show_icon_and_title": False,
        "max_columns": 3,
        "sections": [],
    }

    # Two distinct rooms, both in ADVISOR mode (fallback to members[0]), with no climate/activity.
    sub_one = _make_lung_subentry(
        subentry_id="lr_multi_1",
        title="   ",
        data={CONF_ROOM_NAME: "   "},  # falls back to subentry_id "lr_multi_1"
    )
    sub_two = _make_lung_subentry(
        subentry_id="lr_multi_2",
        title="Attic",
        data={CONF_ROOM_NAME: "Attic Room"},
    )
    tent_one = _make_entry(
        hass,
        name="Tent One",
        entry_id="01LRMULTI_1000000001",
        runtime_data=_make_runtime_data(
            operating_mode=OperatingMode.ADVISOR,
            lung_room_subentry=sub_one,
        ),
    )
    tent_two = _make_entry(
        hass,
        name="Tent Two",
        entry_id="01LRMULTI_2000000002",
        runtime_data=_make_runtime_data(
            operating_mode=OperatingMode.ADVISOR,
            lung_room_subentry=sub_two,
        ),
    )
    _register_entity(
        entity_reg,
        config_entry=tent_one,
        domain="sensor",
        key="lung_room_status",
        subentry_id="lr_multi_1",
    )
    _register_entity(
        entity_reg,
        config_entry=tent_two,
        domain="sensor",
        key="lung_room_status",
        subentry_id="lr_multi_2",
    )

    multi_view = _build_lung_rooms_view(
        entity_reg,
        [tent_one, tent_two],
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={},
        include_activity=True,  # activity still omitted because no entities exist
        entry_paths={
            tent_one.entry_id: "   ",  # blank raw path skipped
            tent_two.entry_id: "///",  # slash-only path resolves to None and skipped
        },
        standalone=True,
        sidebar_enabled=True,
    )
    assert multi_view["title"] == _EN_LABELS["lung_rooms_tab"]
    assert len(multi_view["sections"]) == 2
    assert multi_view["sections"][0]["cards"][0]["heading"] == "lr_multi_1"
    assert multi_view["sections"][1]["cards"][0]["heading"] == "Attic Room"
    assert "context_links" not in multi_view["sections"][0]["cards"][1]
    assert "context_links" not in multi_view["sections"][1]["cards"][1]

    # Non-bool include_activity / show_single_room_heading must be treated strictly as False.
    single_strict = _build_lung_rooms_view(
        entity_reg,
        [tent_two],
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={"attic_room": ["sensor.attic_status"]},
        include_activity=cast(Any, "yes"),
        show_single_room_heading=cast(Any, 1),
        entry_paths=None,
    )
    assert len(single_strict["sections"]) == 1
    assert single_strict["sections"][0]["cards"][0]["heading"] == _EN_LABELS["lung_room_overview"]

    dumped = yaml_dump(multi_view)
    assert "&id" not in dumped
    assert "*id" not in dumped


# ---------------------------------------------------------------------------
# _build_lung_room_section
# ---------------------------------------------------------------------------


def test_lung_room_section_filtering_shared_expansion_and_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Verify room/growbox/default selection, None-name guard, shared expansion, and flattening."""
    entity_reg = er.async_get(hass)

    # Empty or inactive-only entries return strategy_no_lung_rooms fallback.
    inactive = _make_entry(
        hass,
        entry_id="01LRSEC_INACT0000001",
        runtime_data=_make_runtime_data(is_unloading=True),
    )
    no_rooms = _build_lung_room_section(
        entity_reg,
        [inactive],
        growbox=None,
        room=None,
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={},
    )
    assert no_rooms == {
        "type": "grid",
        "cards": [{"type": "markdown", "content": _EN_LABELS["strategy_no_lung_rooms"]}],
    }

    # Room A ("Basement" via title with CONF_ROOM_NAME=None) shared by Tent A1 and Tent A2.
    sub_a1 = _make_lung_subentry(
        subentry_id="lr_sec_a1",
        title="Basement",
        data={CONF_ROOM_NAME: None},
    )
    sub_a2 = _make_lung_subentry(
        subentry_id="lr_sec_a2",
        title="Cellar Alias",
        data={CONF_ROOM_NAME: "Cellar Alias"},
    )
    # Room B (emoji-only name -> room_key falls back to ULID subentry_id).
    sub_fire = _make_lung_subentry(
        subentry_id="01LRSECFIRE000000001",
        title="🔥",
        data={CONF_ROOM_NAME: "🔥"},
    )
    tent_a1 = _make_entry(
        hass,
        name="Tent A1",
        entry_id="01LRSEC_A10000000001",
        runtime_data=_make_runtime_data(
            operating_mode=OperatingMode.STANDBY,
            lung_room_subentry=sub_a1,
            room_key="basement",
        ),
    )
    tent_a2 = _make_entry(
        hass,
        name="Tent A2",
        entry_id="01LRSEC_A20000000002",
        runtime_data=_make_runtime_data(
            operating_mode=OperatingMode.MANUAL,
            lung_room_subentry=sub_a2,
            room_key="basement",
        ),
    )
    tent_fire = _make_entry(
        hass,
        name="Fire Tent",
        entry_id="01LRSEC_FIRE00000003",
        runtime_data=_make_runtime_data(
            operating_mode=OperatingMode.AUTOPILOT,
            lung_room_subentry=sub_fire,
            room_key=None,
        ),
    )
    tent_plain = _make_entry(
        hass,
        name="Plain Tent",
        entry_id="01LRSEC_PLAIN0000004",
        runtime_data=_make_runtime_data(lung_room_subentry=None),
    )

    for entry, sid in (
        (tent_a2, "lr_sec_a2"),
        (tent_fire, "01LRSECFIRE000000001"),
    ):
        _register_entity(
            entity_reg,
            config_entry=entry,
            domain="sensor",
            key="lung_room_status",
            subentry_id=sid,
        )
        _register_entity(
            entity_reg,
            config_entry=entry,
            domain="sensor",
            key="lung_room_humidity",
            subentry_id=sid,
        )

    entries: Sequence[KrautControlConfigEntry] = (tent_plain, tent_a1, tent_a2, tent_fire)
    entry_paths = {
        tent_a1.entry_id: "tent_a1",
        tent_a2.entry_id: "tent_a2",
        tent_fire.entry_id: "fire_tent",
    }

    # 1) room="None" must NEVER falsely match a subentry whose CONF_ROOM_NAME is None.
    none_miss = _build_lung_room_section(
        entity_reg,
        entries,
        growbox="Tent A1",
        room="None",
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={},
    )
    assert none_miss == {
        "type": "grid",
        "cards": [
            {
                "type": "markdown",
                "content": _EN_LABELS["strategy_room_not_found"].format(room="None"),
            }
        ],
    }

    # 2) room filter takes precedence over growbox and expands across shared-room members.
    by_room_alias = _build_lung_room_section(
        entity_reg,
        entries,
        growbox="Fire Tent",
        room="  basement  ",
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={"basement": ["sensor.should_be_omitted_logbook"]},
        entry_paths=entry_paths,
        standalone=True,
        sidebar_enabled=True,
    )
    assert by_room_alias["type"] == "grid"
    assert by_room_alias["cards"][0]["heading"] == "Cellar Alias"
    status_card = by_room_alias["cards"][1]
    assert status_card["context_links"] == [
        {"label": "Tent A1", "path": "/kraut-control/tent_a1"},
        {"label": "Tent A2", "path": "/kraut-control/tent_a2"},
    ]
    # Flattened section includes climate chart and omits tall logbook.
    assert any(
        card.get("type") == "custom:kraut-control-climate-chart-card"
        for card in by_room_alias["cards"]
    )
    assert all(card.get("type") != "logbook" for card in by_room_alias["cards"])

    # 3) room filter matches emoji room by exact display name AND by case-insensitive ULID key.
    for room_query in ("🔥", "01lrsecfire000000001"):
        by_fire = _build_lung_room_section(
            entity_reg,
            entries,
            growbox=None,
            room=room_query,
            labels=_EN_LABELS,
            language="en",
            shared_room_status_eids={},
            entry_paths=entry_paths,
            standalone=True,
            sidebar_enabled=False,
        )
        assert by_fire["cards"][0]["heading"] == "🔥"
        assert "context_links" not in by_fire["cards"][1]

    # 4) growbox filter expands to all tents sharing that growbox's room; unknown growbox fails closed.
    by_growbox = _build_lung_room_section(
        entity_reg,
        entries,
        growbox="Tent A1",
        room="   ",
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={},
        entry_paths=entry_paths,
        standalone=False,
    )
    assert by_growbox["cards"][1]["context_links"] == [
        {"label": "Tent A1", "path": "tent_a1"},
        {"label": "Tent A2", "path": "tent_a2"},
    ]

    missing_gb = _build_lung_room_section(
        entity_reg,
        entries,
        growbox="Plain Tent",  # has no Lung Room subentry
        room=None,
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={},
    )
    assert missing_gb == {
        "type": "grid",
        "cards": [
            {
                "type": "markdown",
                "content": _EN_LABELS["strategy_growbox_not_found"].format(growbox="Plain Tent"),
            }
        ],
    }

    # 5) Default (neither room nor growbox) selects first active room and expands shared members.
    by_default = _build_lung_room_section(
        entity_reg,
        entries,
        growbox=cast(Any, 123),
        room=cast(Any, 456),
        labels=_EN_LABELS,
        language="en",
        shared_room_status_eids={},
        entry_paths=entry_paths,
        standalone=cast(Any, "yes"),
        sidebar_enabled=cast(Any, "yes"),
    )
    # Non-bool standalone="yes" evaluates strictly to False -> relative context links.
    assert by_default["cards"][1]["context_links"] == [
        {"label": "Tent A1", "path": "tent_a1"},
        {"label": "Tent A2", "path": "tent_a2"},
    ]
    dumped = yaml_dump(by_default)
    assert "&id" not in dumped
    assert "*id" not in dumped
