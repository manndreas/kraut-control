"""Unit tests for shared Cockpit widget helpers in ``frontend/widgets/common.py``."""

from __future__ import annotations

import math
from dataclasses import FrozenInstanceError
from datetime import UTC, datetime, timedelta, timezone
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_HUMIDITY_SENSORS,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TEMP_SENSORS,
    DOMAIN,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    LimitInfo,
    SensorPlacement,
)
from custom_components.kraut_control.engine.models import LimitedActuatorSummary
from custom_components.kraut_control.frontend.widgets.common import (
    _LIMIT_ENTITY_KEY_FALLBACK,
    _LIMIT_SETTING_KEYS,
    VALID_LIMITING_FACTORS,
    WidgetContext,
    WidgetNavPaths,
    _build_entry_entity_map,
    _format_hhmm,
    _loaded_entries,
    _meaningful_slug,
    _not_found_empty_message,
    _resolve_entry_for_widget,
    _resolve_entry_in_list,
    classify_band_value,
    is_note_journal_entry,
    read_tent_climate_probes,
    resolve_limit_setting_key,
    resolve_widget_context,
    resolve_widget_language,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry, KrautControlRuntimeData
from custom_components.kraut_control.persistence import (
    AiJournalMetadata,
    JournalMedia,
    RunJournalEntry,
    TrichomeReading,
)

from ._helpers import make_growbox_entry

_NOW_UTC = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _make_runtime_data(
    *,
    is_unloading: bool = False,
    data: object = None,
    lung_room_subentry: object = None,
) -> KrautControlRuntimeData:
    coord = SimpleNamespace(
        is_unloading=is_unloading,
        data=data,
        lung_room_subentry=lung_room_subentry,
    )
    return KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=cast(Any, SimpleNamespace()),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, coord),
    )


def _make_synthetic_entry(
    entry_id: str,
    *,
    name: str,
    state: ConfigEntryState = ConfigEntryState.LOADED,
    disabled_by: ConfigEntryDisabler | None = None,
    runtime_data: object = _NOW_UTC,
    options: dict[str, object] | None = None,
) -> MockConfigEntry:
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"uid_{entry_id}",
        name=name,
        options=options,
    )
    object.__setattr__(entry, "state", state)
    object.__setattr__(entry, "disabled_by", disabled_by)
    if runtime_data is _NOW_UTC:
        entry.runtime_data = _make_runtime_data()
    elif runtime_data is not None:
        entry.runtime_data = cast(Any, runtime_data)
    return entry


def _make_fake_hass(
    entries: list[KrautControlConfigEntry],
    *,
    language: str | None = "en",
    include_config: bool = True,
) -> HomeAssistant:
    config = SimpleNamespace(language=language) if include_config else None
    config_entries = SimpleNamespace(
        async_entries=lambda domain: list(entries) if domain == DOMAIN else []
    )
    return cast(HomeAssistant, SimpleNamespace(config=config, config_entries=config_entries))


def test_constants_and_dataclasses_are_immutable() -> None:
    """Module lookup tables and context/path containers reject runtime mutation."""
    assert isinstance(VALID_LIMITING_FACTORS, MappingProxyType)
    assert set(VALID_LIMITING_FACTORS) == {
        "optimal",
        "temperature",
        "vpd",
        "humidity",
        "mold_risk",
        "humidity_ceiling",
        "sensor_unavailable",
    }
    assert isinstance(_LIMIT_SETTING_KEYS, MappingProxyType)
    assert isinstance(_LIMIT_ENTITY_KEY_FALLBACK, MappingProxyType)

    with pytest.raises(TypeError):
        cast(Any, VALID_LIMITING_FACTORS)["extra"] = "optimal"
    with pytest.raises(TypeError):
        cast(Any, _LIMIT_SETTING_KEYS)[(ActuatorRole.HEATER, "user_max")] = "bad"
    with pytest.raises(TypeError):
        cast(Any, _LIMIT_ENTITY_KEY_FALLBACK)["x"] = "y"

    nav = WidgetNavPaths(
        sidebar_enabled=True,
        view_path="/kraut-control/tent",
        journal_path="/kraut-control/tent-journal",
        devices_path="/kraut-control/tent-devices",
        field_guide_path="/kraut-control/field-guide",
        settings_path="/kraut-control/settings",
        lung_rooms_path=None,
    )
    with pytest.raises(FrozenInstanceError):
        cast(Any, nav).sidebar_enabled = False

    entry = _make_synthetic_entry("e_frozen", name="Frozen Tent")
    ctx = WidgetContext(
        hass=_make_fake_hass([entry]),
        language="en",
        entry=entry,
        coordinator=entry.runtime_data.coordinator,
        growbox="Frozen Tent",
        loaded_entries=[entry],
        entity_reg=cast(er.EntityRegistry, SimpleNamespace()),
        entity_map={},
    )
    with pytest.raises(FrozenInstanceError):
        cast(Any, ctx).language = "de"


def test_loaded_entries_filters_unloaded_disabled_invalid_and_unloading() -> None:
    """Only active LOADED entries with non-unloading KrautControlRuntimeData are returned."""
    not_loaded = _make_synthetic_entry(
        "e_not_loaded", name="Off", state=ConfigEntryState.NOT_LOADED
    )
    setup_err = _make_synthetic_entry("e_err", name="Err", state=ConfigEntryState.SETUP_ERROR)
    disabled = _make_synthetic_entry(
        "e_disabled",
        name="Disabled",
        disabled_by=ConfigEntryDisabler.USER,
    )
    no_runtime = _make_synthetic_entry("e_no_rt", name="No Runtime", runtime_data=None)
    wrong_runtime = _make_synthetic_entry(
        "e_wrong_rt",
        name="Wrong Runtime",
        runtime_data=SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False)),
    )
    unloading = _make_synthetic_entry(
        "e_unloading",
        name="Unloading",
        runtime_data=_make_runtime_data(is_unloading=True, data=SimpleNamespace()),
    )
    cold_boot = _make_synthetic_entry(
        "e_cold_boot",
        name="Cold Boot",
        runtime_data=_make_runtime_data(is_unloading=False, data=None),
    )
    active = _make_synthetic_entry(
        "e_active",
        name="Active",
        runtime_data=_make_runtime_data(is_unloading=False, data=SimpleNamespace()),
    )

    hass = _make_fake_hass(
        [not_loaded, setup_err, disabled, no_runtime, wrong_runtime, unloading, cold_boot, active]
    )
    result = _loaded_entries(hass)
    assert [item.entry_id for item in result] == ["e_cold_boot", "e_active"]


def test_meaningful_slug_distinguishes_unknown_word_from_punctuation() -> None:
    """Literal 'Unknown' produces a slug while empty/punctuation-only text returns None."""
    assert _meaningful_slug("Tent 1") == "tent_1"
    assert _meaningful_slug("Großbox") == "grossbox"
    assert _meaningful_slug("Unknown") == "unknown"
    assert _meaningful_slug("Unknown!") == "unknown"
    assert _meaningful_slug("") is None
    assert _meaningful_slug("!!!") is None
    assert _meaningful_slug("🌱") is None


async def test_resolve_entry_in_list_precedence_casefold_and_entity_lookup(
    hass: HomeAssistant,
) -> None:
    """Verify strict entry_id > entity_id > exact name > casefold > slug precedence."""
    assert _resolve_entry_in_list([]) is None

    e_dash = _make_synthetic_entry("01KRAUTDASH01", name="Tent-1")
    e_space = _make_synthetic_entry("01KRAUTSPACE2", name="Tent 1")
    e_german = _make_synthetic_entry("01KRAUTDE0003", name="Großbox")
    e_unknown = _make_synthetic_entry("01KRAUTUNK004", name="Unknown")
    e_emoji = _make_synthetic_entry("01KRAUTEMOJI5", name="🌱")
    e_dash.add_to_hass(hass)
    e_space.add_to_hass(hass)
    foreign_entry = make_growbox_entry(entry_id="01FOREIGN999", unique_id="uid_foreign", name="X")
    foreign_entry.add_to_hass(hass)
    entity_reg = er.async_get(hass)
    space_ent = entity_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(e_space.entry_id, "status"),
        config_entry=e_space,
    )
    foreign_ent = entity_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(foreign_entry.entry_id, "status"),
        config_entry=foreign_entry,
    )
    loaded = [e_dash, e_space, e_german, e_unknown, e_emoji]

    # Explicit entry_id: exact, whitespace-trimmed, missing (no fallback), and blank (fail-closed).
    assert _resolve_entry_in_list(loaded, entry_id="  01KRAUTSPACE2  ") is e_space
    assert _resolve_entry_in_list(loaded, entry_id="missing_id") is None
    assert _resolve_entry_in_list(loaded, entry_id="") is None
    assert _resolve_entry_in_list(loaded, entry_id="   ", growbox="Großbox") is None

    # Entity registry lookup: lowercase, uppercase fallback, missing entity, foreign entry, no reg.

    assert (
        _resolve_entry_in_list(
            loaded,
            entity_id=space_ent.entity_id,
            growbox="Tent-1",
            entity_reg=entity_reg,
        )
        is e_space
    )
    assert (
        _resolve_entry_in_list(
            loaded,
            entity_id=f"  {space_ent.entity_id.upper()}  ",
            entity_reg=entity_reg,
        )
        is e_space
    )
    assert (
        _resolve_entry_in_list(
            loaded,
            entity_id=space_ent.entity_id,
            growbox="Großbox",
            entity_reg=None,
        )
        is e_german
    )
    assert (
        _resolve_entry_in_list(
            loaded,
            entity_id="sensor.does_not_exist",
            growbox="Großbox",
            entity_reg=entity_reg,
        )
        is e_german
    )
    assert (
        _resolve_entry_in_list(
            loaded,
            entity_id=foreign_ent.entity_id,
            growbox="Tent-1",
            entity_reg=entity_reg,
        )
        is e_dash
    )

    # Blank/None growbox returns first loaded entry.
    assert _resolve_entry_in_list(loaded) is e_dash
    assert _resolve_entry_in_list(loaded, growbox="   ") is e_dash

    # Growbox matching: exact entry_id, casefold display name, meaningful slug, and no false hits.
    assert _resolve_entry_in_list(loaded, growbox="01KRAUTDE0003") is e_german
    assert _resolve_entry_in_list(loaded, growbox="Tent 1") is e_space
    assert _resolve_entry_in_list(loaded, growbox="TENT-1") is e_dash
    assert _resolve_entry_in_list(loaded, growbox="GROSSBOX") is e_german
    assert _resolve_entry_in_list(loaded, growbox="🌱") is e_emoji
    assert _resolve_entry_in_list(loaded, growbox="tent_1") is e_dash
    assert _resolve_entry_in_list(loaded, growbox="unknown!") is e_unknown
    assert _resolve_entry_in_list(loaded, growbox="!!!") is None
    assert _resolve_entry_in_list(loaded, growbox="Nonexistent Tent") is None


async def test_resolve_entry_for_widget_handles_empty_and_live_entries(
    hass: HomeAssistant,
) -> None:
    """_resolve_entry_for_widget returns None when unloaded and skips registry for blank entity_id."""
    assert _resolve_entry_for_widget(hass) is None

    hass.states.async_set("sensor.w_t1", "24.0")
    hass.states.async_set("sensor.w_h1", "55.0")
    entry_a = make_growbox_entry(
        entry_id="01WIDGETA0001",
        unique_id="uid_widget_a",
        name="Alpha Tent",
        temp_sensors=("sensor.w_t1",),
        humidity_sensors=("sensor.w_h1",),
    )
    entry_b = make_growbox_entry(
        entry_id="01WIDGETB0002",
        unique_id="uid_widget_b",
        name="Beta Tent",
        temp_sensors=("sensor.w_t1",),
        humidity_sensors=("sensor.w_h1",),
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()

    # Blank entity_id or explicit entry_id avoids calling er.async_get; blank entry_id fails closed.
    entity_reg = er.async_get(hass)
    b_map = _build_entry_entity_map(entity_reg, entry_b.entry_id)
    status_eid = b_map[entity_unique_id(entry_b.entry_id, "status")]
    with patch(
        "custom_components.kraut_control.frontend.widgets.common.er.async_get",
        side_effect=AssertionError("should not fetch entity registry when unneeded"),
    ):
        resolved_b = _resolve_entry_for_widget(hass, growbox="beta tent", entity_id="   ")
        assert resolved_b is not None
        assert resolved_b.entry_id == entry_b.entry_id
        assert _resolve_entry_for_widget(hass, entry_id="") is None
        assert _resolve_entry_for_widget(hass, entry_id="   ", growbox="Beta Tent") is None
        resolved_explicit = _resolve_entry_for_widget(
            hass, entry_id=entry_a.entry_id, entity_id=status_eid
        )
        assert resolved_explicit is not None
        assert resolved_explicit.entry_id == entry_a.entry_id

    # Non-blank uppercase entity_id resolves entry_b through the entity registry.
    resolved_by_eid = _resolve_entry_for_widget(hass, entity_id=status_eid.upper())
    assert resolved_by_eid is not None
    assert resolved_by_eid.entry_id == entry_b.entry_id
    resolved_a = _resolve_entry_for_widget(hass, entry_id=entry_a.entry_id)
    assert resolved_a is not None
    assert resolved_a.entry_id == entry_a.entry_id

    # Marking entry_b as unloading hides it from widget resolution immediately.
    entry_b.runtime_data.coordinator._unloading = True
    try:
        assert _resolve_entry_for_widget(hass, entry_id=entry_b.entry_id) is None
        assert _resolve_entry_for_widget(hass, growbox="Beta Tent") is None
        fallback_entry = _resolve_entry_for_widget(hass)
        assert fallback_entry is not None
        assert fallback_entry.entry_id == entry_a.entry_id
    finally:
        entry_b.runtime_data.coordinator._unloading = False


def test_resolve_widget_language_and_blank_fallback() -> None:
    """Explicit locale overrides HA config; whitespace-only falls back to HA config then 'en'."""
    hass_de = _make_fake_hass([], language="de-AT")
    hass_blank = _make_fake_hass([], language="   ")
    hass_no_cfg = _make_fake_hass([], include_config=False)

    assert resolve_widget_language(hass_de, "en-US") == "en"
    assert resolve_widget_language(hass_de, "  de_DE  ") == "de"
    assert resolve_widget_language(hass_de, "   ") == "de"
    assert resolve_widget_language(hass_de, None) == "de"
    assert resolve_widget_language(hass_de, "fr") == "en"
    assert resolve_widget_language(hass_blank, None) == "en"
    assert resolve_widget_language(hass_no_cfg, None) == "en"


async def test_resolve_widget_context_cold_boot_empty_entity_id_and_nav_paths(
    hass: HomeAssistant,
) -> None:
    """Verify resolve_widget_context, entity_id filtering, cold boot, and nav_paths variants."""
    # Empty HA instance does not touch entity registry and formats localized empty/not-found text.
    hass.config.language = "de"
    with patch(
        "custom_components.kraut_control.frontend.widgets.common.er.async_get",
        side_effect=AssertionError("should not fetch entity registry when no entries are loaded"),
    ):
        ctx_none, lang_de, msg_plain = resolve_widget_context(hass)
        assert ctx_none is None
        assert lang_de == "de"
        assert msg_plain == t_section("de", "dashboard")["empty_plain"]

        ctx_miss, lang_en, msg_missing = resolve_widget_context(
            hass, language="en", growbox="  Ghost Box  "
        )
        assert ctx_miss is None
        assert lang_en == "en"
        assert "Ghost Box" in msg_missing

    hass.states.async_set("sensor.ctx_t", "23.5")
    hass.states.async_set("sensor.ctx_h", "55.0")
    hass.states.async_set("sensor.ctx_rt", "21.0")
    hass.states.async_set("sensor.ctx_rh", "48.0")
    entry = make_growbox_entry(
        entry_id="01CTXENTRY001",
        unique_id="uid_ctx_1",
        name="Cockpit Tent",
        temp_sensors=("sensor.ctx_t",),
        humidity_sensors=("sensor.ctx_h",),
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: True,
            CONF_SHOW_FIELD_GUIDE: True,
        },
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Main Room",
                "unique_id": "main_room_ctx",
                "data": {
                    CONF_ROOM_NAME: "Main Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.ctx_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ctx_rh"],
                },
            },
        ),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Loaded entry but unknown growbox returns localized not-found message.
    missing_ctx, missing_lang, missing_msg = resolve_widget_context(
        hass, language="en", growbox="Does Not Exist"
    )
    assert missing_ctx is None
    assert missing_lang == "en"
    assert "Does Not Exist" in missing_msg

    # Disable one entity so _build_entry_entity_map excludes it while keeping enabled entities.
    entity_reg = er.async_get(hass)
    status_uid = entity_unique_id(entry.entry_id, "status")
    vpd_uid = entity_unique_id(entry.entry_id, "leaf_vpd")
    vpd_eid = _build_entry_entity_map(entity_reg, entry.entry_id)[vpd_uid]
    entity_reg.async_update_entity(vpd_eid, disabled_by=er.RegistryEntryDisabler.USER)

    # Cold-boot state (coordinator.data is None) still resolves cleanly.
    saved_data = entry.runtime_data.coordinator.data
    entry.runtime_data.coordinator.data = None
    try:
        ctx, resolved_lang, empty_msg = resolve_widget_context(
            hass, language="  ", growbox="COCKPIT TENT"
        )
        assert ctx is not None
        assert resolved_lang == "de"
        assert empty_msg == ""
        assert ctx.growbox == "Cockpit Tent"
        assert ctx.coordinator.data is None

        # entity_id lookups: enabled, disabled, subentry, blank key, blank subentry_id.
        assert ctx.entity_id("status") == ctx.entity_map[status_uid]
        assert ctx.entity_id("leaf_vpd") is None
        assert ctx.entity_id("   ") is None
        assert ctx.entity_id("status", subentry_id="   ") is None
        lung_sub = ctx.coordinator.lung_room_subentry
        assert lung_sub is not None
        assert ctx.entity_id("lung_room_status", subentry_id=lung_sub.subentry_id) is not None

        # nav_paths with sidebar + guide + lung room enabled.
        nav_full = ctx.nav_paths()
        assert nav_full.sidebar_enabled is True
        assert nav_full.view_path == "/kraut-control/cockpit_tent"
        assert nav_full.journal_path == "/kraut-control/cockpit_tent-journal"
        assert nav_full.devices_path == "/kraut-control/cockpit_tent-devices"
        assert nav_full.field_guide_path == "/kraut-control/field-guide"
        assert nav_full.settings_path == "/kraut-control/settings"
        assert nav_full.lung_rooms_path == "/kraut-control/lung-rooms"
    finally:
        entry.runtime_data.coordinator.data = saved_data

    # nav_paths when self.entry is missing from loaded_entries, sidebar off, or no lung room/guide.
    plain_entry = _make_synthetic_entry(
        "01PLAIN000001",
        name="Plain Tent",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: True,
            CONF_SHOW_FIELD_GUIDE: False,
        },
        runtime_data=_make_runtime_data(lung_room_subentry=None),
    )
    ctx_missing_self = WidgetContext(
        hass=hass,
        language="en",
        entry=plain_entry,
        coordinator=plain_entry.runtime_data.coordinator,
        growbox="Plain Tent",
        loaded_entries=[],
        entity_reg=entity_reg,
        entity_map={},
    )
    nav_plain = ctx_missing_self.nav_paths()
    assert nav_plain.sidebar_enabled is True
    assert nav_plain.view_path == "/kraut-control/plain_tent"
    assert nav_plain.field_guide_path is None
    assert nav_plain.lung_rooms_path is None

    no_sidebar_entry = _make_synthetic_entry(
        "01NOSIDEBAR01",
        name="No Sidebar",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
            CONF_SHOW_FIELD_GUIDE: True,
        },
        runtime_data=_make_runtime_data(lung_room_subentry=SimpleNamespace(subentry_id="lr1")),
    )
    ctx_no_sidebar = WidgetContext(
        hass=hass,
        language="en",
        entry=no_sidebar_entry,
        coordinator=no_sidebar_entry.runtime_data.coordinator,
        growbox="No Sidebar",
        loaded_entries=[no_sidebar_entry],
        entity_reg=entity_reg,
        entity_map={},
    )
    nav_disabled = ctx_no_sidebar.nav_paths()
    assert nav_disabled.sidebar_enabled is False
    assert nav_disabled.view_path is None
    assert nav_disabled.journal_path is None
    assert nav_disabled.devices_path is None
    assert nav_disabled.field_guide_path is None
    assert nav_disabled.settings_path is None
    assert nav_disabled.lung_rooms_path is None


def test_is_note_journal_entry_variants() -> None:
    """Bare captionless photo entries are excluded; text, body, structured, or medialess count."""
    media = (JournalMedia(file_path="cam/001.jpg", captured_at=_NOW_UTC),)

    def _entry(**kwargs: Any) -> RunJournalEntry:
        return RunJournalEntry(
            entry_id="j1",
            timestamp_utc=_NOW_UTC,
            run_day=5,
            phase="early_veg",
            phase_day=5,
            **kwargs,
        )

    assert is_note_journal_entry(_entry(media=media)) is False
    assert is_note_journal_entry(_entry(title="   ", content=" \n ", media=media)) is False
    assert is_note_journal_entry(_entry(title="Defoliated lowers", media=media)) is True
    assert is_note_journal_entry(_entry(content="Details here", media=media)) is True
    assert (
        is_note_journal_entry(
            _entry(
                trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=80, amber_pct=10),
                media=media,
            )
        )
        is True
    )
    assert is_note_journal_entry(_entry(ai_metadata=AiJournalMetadata(), media=media)) is True
    assert is_note_journal_entry(_entry(burped_container_ids=("jar_1",), media=media)) is True
    assert is_note_journal_entry(_entry(media=())) is True


def test_classify_band_value_normal_boundaries_and_non_finite_guards() -> None:
    """classify_band_value handles rounding, band ordering, -0.0, bool, and non-finite inputs."""
    assert classify_band_value(None, low=5.5, high=6.5) == (None, 5.5, 6.5, "unavailable")
    assert classify_band_value(5.44, low=5.5, high=6.5) == (5.4, 5.5, 6.5, "low")
    assert classify_band_value(5.46, low=5.5, high=6.5) == (5.5, 5.5, 6.5, "ok")
    assert classify_band_value(6.0, low=5.5, high=6.5) == (6.0, 5.5, 6.5, "ok")
    assert classify_band_value(6.54, low=5.5, high=6.5) == (6.5, 5.5, 6.5, "ok")
    assert classify_band_value(6.56, low=5.5, high=6.5) == (6.6, 5.5, 6.5, "high")
    assert classify_band_value(1.236, low=1.0, high=1.4, decimals=2) == (1.24, 1.0, 1.4, "ok")

    # Inverted bounds are normalized before classification.
    assert classify_band_value(6.0, low=6.5, high=5.5) == (6.0, 5.5, 6.5, "ok")

    # Non-finite and bool values fail closed as unavailable.
    for bad in (float("nan"), float("inf"), float("-inf"), True, False):
        assert classify_band_value(cast(Any, bad), low=5.5, high=6.5) == (
            None,
            5.5,
            6.5,
            "unavailable",
        )
        assert classify_band_value(6.0, low=cast(Any, bad), high=6.5) == (
            None,
            0.0,
            0.0,
            "unavailable",
        )
        assert classify_band_value(6.0, low=5.5, high=cast(Any, bad)) == (
            None,
            0.0,
            0.0,
            "unavailable",
        )

    # IEEE-754 negative zero is normalized to +0.0 across value and bounds.
    val_z, lo_z, hi_z, status_z = classify_band_value(-0.001, low=-0.0, high=1.0, decimals=1)
    assert (val_z, lo_z, hi_z, status_z) == (0.0, 0.0, 1.0, "ok")
    assert val_z is not None
    assert math.copysign(1.0, val_z) == 1.0
    assert math.copysign(1.0, lo_z) == 1.0


def test_read_tent_climate_probes_placements_and_utc_normalization(
    hass: HomeAssistant,
) -> None:
    """read_tent_climate_probes reads temp/RH sensors, handles non-mapping placements, and normalizes tz."""
    hass.states.async_set("sensor.p_t1", "77.0", {"unit_of_measurement": "°F"})
    hass.states.async_set("sensor.p_t2", "22.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.p_h1", "58.0", {"unit_of_measurement": "%"})

    # Explicit placement mapping and non-UTC timezone-aware now_utc.
    plus_two = timezone(timedelta(hours=2))
    aware_non_utc = datetime(2026, 6, 15, 14, 0, tzinfo=plus_two)
    with patch(
        "custom_components.kraut_control.frontend.widgets.common.read_sensor_list",
        wraps=read_tent_climate_probes.__globals__["read_sensor_list"],
    ) as spy_read:
        temps, rhs = read_tent_climate_probes(
            hass,
            entry_data={
                CONF_TEMP_SENSORS: ["sensor.p_t1", "sensor.p_t2"],
                CONF_HUMIDITY_SENSORS: ["sensor.p_h1"],
            },
            entry_options={
                CONF_SENSOR_PLACEMENTS: {
                    "sensor.p_t1": "upper",
                    "sensor.p_t2": "monitor_only",
                    "sensor.p_h1": "canopy",
                }
            },
            now_utc=aware_non_utc,
        )
        assert spy_read.call_count == 2
        for call in spy_read.call_args_list:
            assert call.kwargs["now_utc"] == _NOW_UTC
            assert call.kwargs["now_utc"].tzinfo is UTC

    assert len(temps) == 2
    assert temps[0].placement is SensorPlacement.UPPER
    assert temps[0].value == pytest.approx(25.0)
    assert temps[1].placement is SensorPlacement.MONITOR_ONLY
    assert temps[1].value == pytest.approx(22.5)
    assert len(rhs) == 1
    assert rhs[0].placement is SensorPlacement.CANOPY
    assert rhs[0].value == pytest.approx(58.0)

    # Non-mapping placements fall back to None (list-order defaults); naive now_utc gets UTC.
    naive_now = datetime(2026, 6, 15, 12, 0)
    temps_def, rhs_def = read_tent_climate_probes(
        hass,
        entry_data={
            CONF_TEMP_SENSORS: ["sensor.p_t1", "sensor.p_t2"],
            CONF_HUMIDITY_SENSORS: (),
        },
        entry_options={CONF_SENSOR_PLACEMENTS: ["not-a-mapping"]},
        now_utc=naive_now,
    )
    assert [s.placement for s in temps_def] == [SensorPlacement.CANOPY, SensorPlacement.LOWER]
    assert rhs_def == ()


def test_format_hhmm_wrapping_rounding_and_non_finite_guards() -> None:
    """_format_hhmm formats finite minutes with 24h wrap and falls back to 00:00 if non-finite."""
    assert _format_hhmm(0.0) == "00:00"
    assert _format_hhmm(-0.0) == "00:00"
    assert _format_hhmm(90.0) == "01:30"
    assert _format_hhmm(360.4) == "06:00"
    assert _format_hhmm(1439.6) == "00:00"
    assert _format_hhmm(1500.0) == "01:00"
    assert _format_hhmm(-30.0) == "23:30"

    for bad in (float("nan"), float("inf"), float("-inf"), True, False):
        assert _format_hhmm(cast(Any, bad)) == "00:00"


def test_resolve_limit_setting_key_matrix_and_guards() -> None:
    """resolve_limit_setting_key maps Hub keys, entity fallbacks, room min/max, and non-finite guards."""
    for (role, kind), expected_key in _LIMIT_SETTING_KEYS.items():
        lim = LimitInfo(kind=cast(Any, kind), unconstrained_pct=80.0, applied_pct=50.0)
        summary = LimitedActuatorSummary(
            role=role,
            actuator_id="fan.test",
            kind=cast(Any, kind),
            unconstrained_pct=80.0,
            applied_pct=50.0,
            relevant=True,
        )
        assert resolve_limit_setting_key(role, lim) == expected_key
        assert resolve_limit_setting_key(role, summary) == expected_key
        expected_entity = _LIMIT_ENTITY_KEY_FALLBACK.get(expected_key, expected_key)
        assert resolve_limit_setting_key(role, lim, for_entity=True) == expected_entity

    # Room ventilation lung_room_cap branches: min floor, max cap, equal cap, and non-finite guard.
    room_min = LimitInfo(kind="lung_room_cap", unconstrained_pct=15.0, applied_pct=30.0)
    room_max = LimitInfo(kind="lung_room_cap", unconstrained_pct=85.0, applied_pct=60.0)
    room_eq = LimitInfo(kind="lung_room_cap", unconstrained_pct=50.0, applied_pct=50.0)
    assert (
        resolve_limit_setting_key(ActuatorRole.ROOM_VENTILATION, room_min)
        == "lung_room_min_ventilation"
    )
    assert (
        resolve_limit_setting_key(ActuatorRole.ROOM_VENTILATION, room_min, for_entity=True)
        == "lung_room_min_ventilation"
    )
    assert (
        resolve_limit_setting_key(ActuatorRole.ROOM_VENTILATION, room_max)
        == "lung_room_max_ventilation"
    )
    assert (
        resolve_limit_setting_key(ActuatorRole.ROOM_VENTILATION, room_eq)
        == "lung_room_max_ventilation"
    )

    for bad_unconstrained, bad_applied in (
        (float("nan"), 50.0),
        (50.0, float("inf")),
        (True, 50.0),
    ):
        bad_limit = LimitInfo(
            kind="lung_room_cap",
            unconstrained_pct=cast(Any, bad_unconstrained),
            applied_pct=cast(Any, bad_applied),
        )
        assert resolve_limit_setting_key(ActuatorRole.ROOM_VENTILATION, bad_limit) is None

    # Unmapped combinations return None for both Hub and entity mode.
    drying = LimitInfo(kind="drying_cap", unconstrained_pct=70.0, applied_pct=35.0)
    assert resolve_limit_setting_key(ActuatorRole.EXHAUST_FAN, drying) is None
    assert resolve_limit_setting_key(ActuatorRole.EXHAUST_FAN, drying, for_entity=True) is None
    assert resolve_limit_setting_key(ActuatorRole.HEATER, room_max) is None


def test_not_found_empty_message_handles_blank_and_braces() -> None:
    """_not_found_empty_message trims growbox names, keeps braces safe, and falls back when blank."""
    en_labels = t_section("en", "dashboard")
    de_labels = t_section("de", "dashboard")

    assert _not_found_empty_message(None, en_labels) == en_labels["empty_plain"]
    assert _not_found_empty_message("", en_labels) == en_labels["empty_plain"]
    assert _not_found_empty_message("   ", de_labels) == de_labels["empty_plain"]
    assert _not_found_empty_message("  Tent A  ", en_labels) == en_labels[
        "strategy_growbox_not_found"
    ].format(growbox="Tent A")
    assert "{literal}" in _not_found_empty_message(" {literal} ", en_labels)


def test_is_note_journal_entry_counts_cuttings_only_entries_with_media() -> None:
    """is_note_journal_entry returns True for cuttings-only entries even when photos are attached."""
    from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    photo = (JournalMedia(file_path="snapshots/t/run-001/a.jpg", captured_at=now),)
    bare_photo = RunJournalEntry(
        entry_id="bare-1",
        timestamp_utc=now,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("snapshot",),
        content="",
        media=photo,
    )
    cuttings_photo = RunJournalEntry(
        entry_id="cut-photo-1",
        timestamp_utc=now,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("cuttings",),
        content="",
        media=photo,
        cuttings_count=6,
    )
    assert is_note_journal_entry(bare_photo) is False
    assert is_note_journal_entry(cuttings_photo) is True
