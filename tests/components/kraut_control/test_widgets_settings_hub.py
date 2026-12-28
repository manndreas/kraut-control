"""Focused unit and integration tests for ``frontend.widgets.settings.hub``."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, datetime, time
from types import MappingProxyType, SimpleNamespace
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryDisabler, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHOW_FIELD_GUIDE,
    DOMAIN,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    LightsOnShiftState,
    LimitInfo,
)
from custom_components.kraut_control.engine.models import LimitedActuatorSummary
from custom_components.kraut_control.frontend.schemas import SettingsCatalogPayload
from custom_components.kraut_control.frontend.widgets.settings.hub import (
    _GROUP_BUILDERS,
    _active_limit_hints,
    _build_global_group,
    _collect_shared_rooms,
    _format_limit_hint,
    _load_hub_locale,
    _normalize_scope,
    _read_bool_option,
    _resolve_entry_nav_paths,
    _resolve_nav_path,
    build_settings_catalog_response,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.settings_catalog import (
    GROWBOX_GROUP_SPECS,
    INTEGRATION_SETTINGS_URL,
    VALID_GROUP_KEYS,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _assert_catalog_contract(payload: SettingsCatalogPayload, *, label: str) -> None:
    """Assert TypedDict schema conformance and strict JSON serializability (no NaN/Inf)."""
    assert_matches_typeddict(payload, SettingsCatalogPayload, label=label)
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded.startswith("{")


def _make_stub_entry(
    *,
    entry_id: str = "e1",
    name: str = "Tent A",
    options: MappingProxyType[str, object] | dict[str, object] | None = None,
    coord_data: object = None,
    room_key: str | None = None,
    lung_subentry: ConfigSubentry | None = None,
) -> SimpleNamespace:
    """Build a minimal entry/coordinator stub for pure helper unit tests."""
    coord = SimpleNamespace(
        data=coord_data,
        room_key=room_key,
        lung_room_subentry=lung_subentry,
    )
    return SimpleNamespace(
        entry_id=entry_id,
        title=name,
        data={"name": name},
        options=dict(options) if options is not None else {},
        runtime_data=SimpleNamespace(coordinator=coord),
    )


def _make_lung_subentry(
    *,
    subentry_id: str = "sub_lr_1",
    title: str = "Grow Room",
    room_name: object = "Grow Room",
    include_room_name_key: bool = True,
) -> ConfigSubentry:
    """Create a real HA ``ConfigSubentry`` for lung-room fallback tests."""
    data: dict[str, object] = {}
    if include_room_name_key:
        data[CONF_ROOM_NAME] = room_name
    return ConfigSubentry(
        subentry_id=subentry_id,
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title=title,
        unique_id=subentry_id,
        data=MappingProxyType(data),
    )


async def _setup_tent(
    hass: HomeAssistant,
    *,
    name: str,
    temp_eid: str,
    rh_eid: str,
    light_eid: str | None = None,
    options: dict[str, object] | None = None,
    subentries_data: list[dict[str, object]] | None = None,
) -> MockConfigEntry:
    """Register sensor states and set up a loaded growbox config entry."""
    hass.states.async_set(temp_eid, "24.0")
    hass.states.async_set(rh_eid, "55.0")
    if light_eid is not None:
        hass.states.async_set(
            light_eid,
            "on",
            {"brightness": 180, "supported_color_modes": ["brightness"]},
        )
    entry = make_growbox_entry(
        name=name,
        temp_sensors=(temp_eid,),
        humidity_sensors=(rh_eid,),
        grow_light=light_eid,
        options=options,
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_group_builders_match_canonical_growbox_group_specs() -> None:
    """Group builder order and keys must match ``GROWBOX_GROUP_SPECS`` deterministically."""
    builder_keys = [key for key, _ in _GROUP_BUILDERS]
    spec_keys = [spec.key for spec in GROWBOX_GROUP_SPECS]
    assert builder_keys == spec_keys
    assert frozenset(builder_keys) == VALID_GROUP_KEYS


@pytest.mark.parametrize(
    ("raw_scope", "expected"),
    [
        (None, "all"),
        ("", "all"),
        ("   ", "all"),
        ("all", "all"),
        ("  GLOBAL  ", "global"),
        ("Growbox", "growbox"),
        ("climate-vpd", "climate_vpd"),
        ("  Light-Photoperiod ", "light_photoperiod"),
        ("camera_export", "camera_export"),
        ("unknown-scope", "all"),
        (123, "all"),
    ],
)
def test_normalize_scope_handles_blank_case_hyphens_and_invalid(
    raw_scope: object,
    expected: str,
) -> None:
    """Scope normalization trims, lowercases, converts hyphens, and falls back to ``all``."""
    assert _normalize_scope(raw_scope) == expected  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("options", "default", "expected"),
    [
        ({}, True, True),
        ({}, False, False),
        ({"flag": True}, False, True),
        ({"flag": False}, True, False),
        ({"flag": None}, True, True),
        ({"flag": None}, False, False),
        ({"flag": "false"}, True, True),
        ({"flag": "true"}, False, False),
        ({"flag": 0}, True, True),
        ({"flag": 1}, False, False),
    ],
)
def test_read_bool_option_enforces_strict_bool(
    options: dict[str, object],
    default: bool,
    expected: bool,
) -> None:
    """Strict boolean reader rejects None, ints, and strings in favor of ``default``."""
    assert _read_bool_option(options, "flag", default) is expected


def test_format_limit_hint_handles_finite_safety_and_non_finite() -> None:
    """Limit hint formatter guards against NaN/Inf/bool and formats normal & safety caps."""
    en_locale = _load_hub_locale("en")
    de_locale = _load_hub_locale("de")

    normal = _format_limit_hint(
        30.6,
        79.4,
        safety_capped=False,
        lang=en_locale.lang,
        hints=en_locale.hints,
    )
    assert normal is not None
    assert normal[1] == "warn"
    assert "31%" in normal[0] and "79%" in normal[0]

    safety = _format_limit_hint(
        -0.0,
        100.0,
        safety_capped=True,
        lang=de_locale.lang,
        hints=de_locale.hints,
    )
    assert safety is not None
    assert safety[1] == "warn"
    assert "0%" in safety[0] or "0" in safety[0]
    assert "-0" not in safety[0] and "−0" not in safety[0]

    # Non-bool truthy value does not trigger the safety-purge template.
    non_bool_safety = _format_limit_hint(
        40.0,
        80.0,
        safety_capped="yes",  # type: ignore[arg-type]
        lang=en_locale.lang,
        hints=en_locale.hints,
    )
    assert non_bool_safety == _format_limit_hint(
        40.0,
        80.0,
        safety_capped=False,
        lang=en_locale.lang,
        hints=en_locale.hints,
    )

    for bad_applied, bad_target in (
        (float("nan"), 80.0),
        (40.0, float("nan")),
        (float("inf"), 80.0),
        (40.0, float("-inf")),
        (True, 80.0),
        (40.0, False),
    ):
        assert (
            _format_limit_hint(
                bad_applied,
                bad_target,
                safety_capped=False,
                lang=en_locale.lang,
                hints=en_locale.hints,
            )
            is None
        )


def test_active_limit_hints_cold_boot_filtering_and_room_arbitration() -> None:
    """Active limit hints skip cold-boot None, irrelevant, unmapped, and non-finite limits."""
    locale = _load_hub_locale("en")

    # Cold boot: coordinator.data is None.
    cold_entry = _make_stub_entry(coord_data=None)
    assert _active_limit_hints(cold_entry, locale) == {}  # type: ignore[arg-type]

    # Tent limits only (room_arbitration is None).
    tent_only_data = SimpleNamespace(
        result=SimpleNamespace(
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="fan.exh",
                    kind="user_max",
                    unconstrained_pct=90.0,
                    applied_pct=60.0,
                    relevant=False,
                ),
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="fan.exh",
                    kind="drying_cap",  # unmapped in Settings Hub
                    unconstrained_pct=90.0,
                    applied_pct=50.0,
                    relevant=True,
                ),
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="fan.exh",
                    kind="user_min",
                    unconstrained_pct=float("nan"),  # non-finite skipped without crash
                    applied_pct=30.0,
                    relevant=True,
                ),
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="fan.exh",
                    kind="user_max",
                    unconstrained_pct=95.0,
                    applied_pct=70.0,
                    relevant=True,
                    safety_purge_capped=True,
                ),
            )
        ),
        room_arbitration=None,
    )
    tent_hints = _active_limit_hints(
        _make_stub_entry(coord_data=tent_only_data),  # type: ignore[arg-type]
        locale,
    )
    assert set(tent_hints) == {"max_exhaust_speed"}
    assert tent_hints["max_exhaust_speed"][1] == "warn"
    assert "70%" in tent_hints["max_exhaust_speed"][0]

    # Room arbitration commands: ignore non-ventilation, limit=None, unmapped kind, and NaN.
    room_data = SimpleNamespace(
        result=SimpleNamespace(limited_actuators=()),
        room_arbitration=SimpleNamespace(
            commands=(
                ActuatorCommand(
                    actuator_id="humidifier.room",
                    role=ActuatorRole.DEHUMIDIFIER,
                    turn_on=True,
                    level_pct=100.0,
                    limit=LimitInfo(kind="quiet_hours", unconstrained_pct=100.0, applied_pct=50.0),
                ),
                ActuatorCommand(
                    actuator_id="fan.hrv",
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=40.0,
                    limit=None,
                ),
                ActuatorCommand(
                    actuator_id="fan.hrv",
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=40.0,
                    limit=LimitInfo(kind="drying_cap", unconstrained_pct=80.0, applied_pct=40.0),
                ),
                ActuatorCommand(
                    actuator_id="fan.hrv",
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=20.0,
                    limit=LimitInfo(
                        kind="quiet_hours",
                        unconstrained_pct=float("inf"),
                        applied_pct=20.0,
                    ),
                ),
                ActuatorCommand(
                    actuator_id="fan.hrv",
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=35.0,
                    limit=LimitInfo(
                        kind="lung_room_cap",
                        unconstrained_pct=10.0,
                        applied_pct=35.0,
                    ),
                ),
                ActuatorCommand(
                    actuator_id="fan.hrv",
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=25.0,
                    limit=LimitInfo(
                        kind="quiet_hours",
                        unconstrained_pct=80.0,
                        applied_pct=25.0,
                        safety_purge_capped=True,
                    ),
                ),
            )
        ),
    )
    room_hints = _active_limit_hints(
        _make_stub_entry(coord_data=room_data),  # type: ignore[arg-type]
        locale,
    )
    assert set(room_hints) == {
        "lung_room_min_ventilation",
        "lung_room_quiet_max_ventilation",
    }
    assert "35%" in room_hints["lung_room_min_ventilation"][0]
    assert "25%" in room_hints["lung_room_quiet_max_ventilation"][0]


def test_collect_shared_rooms_opt_str_fallbacks_and_no_none_string() -> None:
    """Room-name resolution uses ``opt_str`` so None/blank values never render as ``"None"``."""
    no_room = _make_stub_entry(entry_id="e0", name="Solo Tent", lung_subentry=None)
    none_name = _make_stub_entry(
        entry_id="e1",
        name="Tent One",
        room_key="   ",  # blank room_key falls back to lung_room_key(sub)
        lung_subentry=_make_lung_subentry(
            subentry_id="sub_basement",
            title="Basement Room",
            room_name=None,
        ),
    )
    blank_both_first = _make_stub_entry(
        entry_id="e2",
        name="Tent Two",
        room_key="shared_cellar",
        lung_subentry=_make_lung_subentry(
            subentry_id="sub_c1",
            title="   ",
            room_name="   ",
        ),
    )
    titled_second = _make_stub_entry(
        entry_id="e3",
        name="Tent Three",
        room_key="shared_cellar",
        lung_subentry=_make_lung_subentry(
            subentry_id="sub_c2",
            title="Fallback Title",
            room_name="Shared Cellar",
        ),
    )
    later_alias = _make_stub_entry(
        entry_id="e4",
        name="Tent Four",
        room_key="shared_cellar",
        lung_subentry=_make_lung_subentry(
            subentry_id="sub_c3",
            title="Ignored Alias",
            room_name="Ignored Alias",
        ),
    )
    all_blank_only = _make_stub_entry(
        entry_id="e5",
        name="Tent Five",
        room_key="orphan_room_key",
        lung_subentry=_make_lung_subentry(
            subentry_id="sub_orphan",
            title="  ",
            room_name=12345,
        ),
    )

    loaded = [no_room, none_name, blank_both_first, titled_second, later_alias, all_blank_only]
    room_tents, room_titles = _collect_shared_rooms(loaded)  # type: ignore[arg-type]

    assert list(room_tents) == ["basement_room", "shared_cellar", "orphan_room_key"]
    assert room_tents["basement_room"] == ["Tent One"]
    assert room_tents["shared_cellar"] == ["Tent Two", "Tent Three", "Tent Four"]
    assert room_tents["orphan_room_key"] == ["Tent Five"]

    assert room_titles["basement_room"] == "Basement Room"
    assert room_titles["shared_cellar"] == "Shared Cellar"
    assert "orphan_room_key" not in room_titles

    locale = _load_hub_locale("en")
    grp = _build_global_group(
        loaded,  # type: ignore[arg-type]
        locale=locale,
        shared_room_tents=room_tents,
        shared_room_titles=room_titles,
    )
    shared_row = next(r for r in grp["rows"] if r["key"] == "shared_lung_rooms")
    assert "None" not in shared_row["value_display"]
    assert "Basement Room (Tent One)" in shared_row["value_display"]
    assert "Shared Cellar (Tent Two, Tent Three, Tent Four)" in shared_row["value_display"]
    assert "orphan_room_key (Tent Five)" in shared_row["value_display"]
    assert shared_row["is_modified"] is True
    assert shared_row.get("effective_tone") == "info"


def test_build_global_group_empty_mixed_and_strict_bool_options() -> None:
    """Global group handles empty sequences, all-on/off/mixed ratios, and non-bool option values."""
    locale = _load_hub_locale("en")

    # Empty sequence falls back cleanly to catalog defaults with zero modifications.
    empty_grp = _build_global_group(
        [],
        locale=locale,
        shared_room_tents={},
        shared_room_titles={},
    )
    assert [r["key"] for r in empty_grp["rows"]] == [
        "register_sidebar_dashboard",
        "show_field_guide",
        "shared_lung_rooms",
        "ui_language",
    ]
    empty_by_key = {r["key"]: r for r in empty_grp["rows"]}
    assert empty_by_key["register_sidebar_dashboard"]["is_modified"] is False
    assert empty_by_key["show_field_guide"]["is_modified"] is False
    assert empty_by_key["shared_lung_rooms"]["is_modified"] is False
    assert empty_by_key["shared_lung_rooms"]["value_display"] == locale.values["none_configured"]

    # Non-bool values ("false", None, 0) fall back strictly to default (True), avoiding false Off/Mixed.
    e_corrupt = _make_stub_entry(
        entry_id="c1",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: None,
            CONF_SHOW_FIELD_GUIDE: "false",
        },
    )
    e_default = _make_stub_entry(
        entry_id="c2",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: 0,
            CONF_SHOW_FIELD_GUIDE: True,
        },
    )
    strict_grp = _build_global_group(
        [e_corrupt, e_default],  # type: ignore[list-item]
        locale=locale,
        shared_room_tents={},
        shared_room_titles={},
    )
    strict_by_key = {r["key"]: r for r in strict_grp["rows"]}
    assert strict_by_key["register_sidebar_dashboard"]["value_display"] == locale.values["on"]
    assert strict_by_key["register_sidebar_dashboard"]["is_modified"] is False
    assert strict_by_key["show_field_guide"]["value_display"] == locale.values["on"]
    assert strict_by_key["show_field_guide"]["is_modified"] is False

    # Mixed (1/2) on sidebar and all-off (0/2) on field guide.
    e_on = _make_stub_entry(
        entry_id="m1",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: True,
            CONF_SHOW_FIELD_GUIDE: False,
        },
    )
    e_off = _make_stub_entry(
        entry_id="m2",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
            CONF_SHOW_FIELD_GUIDE: False,
        },
    )
    mixed_grp = _build_global_group(
        [e_on, e_off],  # type: ignore[list-item]
        locale=locale,
        shared_room_tents={"solo_room": ["Tent 1"]},
        shared_room_titles={"solo_room": "Solo Room"},
    )
    mixed_by_key = {r["key"]: r for r in mixed_grp["rows"]}
    assert mixed_by_key["register_sidebar_dashboard"]["is_modified"] is True
    assert "1/2" in mixed_by_key["register_sidebar_dashboard"]["value_display"]
    assert mixed_by_key["register_sidebar_dashboard"].get("effective_tone") == "info"
    assert mixed_by_key["show_field_guide"]["value_display"] == locale.values["off"]
    assert mixed_by_key["show_field_guide"]["is_modified"] is True
    assert "effective_hint" not in mixed_by_key["show_field_guide"]
    # Single tent in a room marks shared_lung_rooms modified without the multi-tent shared hint.
    assert mixed_by_key["shared_lung_rooms"]["is_modified"] is True
    assert "effective_hint" not in mixed_by_key["shared_lung_rooms"]


def test_resolve_nav_path_and_entry_nav_paths_edges() -> None:
    """Navigation path helpers guard blank slugs, missing entry IDs, and disabled sidebars."""
    assert _resolve_nav_path(None, sidebar_enabled=True) is None
    assert _resolve_nav_path("   ", sidebar_enabled=True) is None
    assert _resolve_nav_path("settings", sidebar_enabled=False) is None
    assert _resolve_nav_path("  settings  ", sidebar_enabled=True) == "/kraut-control/settings"

    assert _resolve_entry_nav_paths({}, "missing", sidebar_enabled=True) == (None, None, None)
    assert _resolve_entry_nav_paths({"e1": "   "}, "e1", sidebar_enabled=True) == (
        None,
        None,
        None,
    )
    assert _resolve_entry_nav_paths({"e1": "tent_a"}, "e1", sidebar_enabled=False) == (
        None,
        None,
        None,
    )
    assert _resolve_entry_nav_paths({"e1": "tent_a"}, "e1", sidebar_enabled=True) == (
        "/kraut-control/tent_a",
        "/kraut-control/tent_a-devices",
        "/kraut-control/tent_a-journal",
    )


def test_build_settings_catalog_empty_and_missing_growbox_messages(
    hass: HomeAssistant,
) -> None:
    """Empty HA returns consistent not-found / empty banners and valid strict JSON payloads."""
    dash_en = t_section("en", "dashboard")

    plain = build_settings_catalog_response(hass, language="en", growbox="   ", scope="bogus")
    assert plain["found"] is False
    assert plain["scope"] == "all"
    assert plain["integration_url"] == INTEGRATION_SETTINGS_URL
    assert plain["growboxes"] == []
    assert plain["empty_message"] == dash_en["empty_plain"]
    _assert_catalog_contract(plain, label="empty_plain")

    named = build_settings_catalog_response(
        hass,
        language="en",
        growbox="  Missing Box  ",
        scope="climate-vpd",
    )
    assert named["found"] is False
    assert named["scope"] == "climate_vpd"
    assert "Missing Box" in named["empty_message"]
    _assert_catalog_contract(named, label="empty_named")


async def test_build_settings_catalog_excludes_unloading_disabled_and_unloaded_entries(
    hass: HomeAssistant,
) -> None:
    """Unloading, disabled, not-loaded, and missing-runtime entries are excluded safely."""
    active = await _setup_tent(
        hass,
        name="Active Tent",
        temp_eid="sensor.hub_act_t",
        rh_eid="sensor.hub_act_h",
    )
    unloading = await _setup_tent(
        hass,
        name="Unloading Tent",
        temp_eid="sensor.hub_unl_t",
        rh_eid="sensor.hub_unl_h",
    )
    disabled = await _setup_tent(
        hass,
        name="Disabled Tent",
        temp_eid="sensor.hub_dis_t",
        rh_eid="sensor.hub_dis_h",
    )
    await hass.config_entries.async_set_disabled_by(disabled.entry_id, ConfigEntryDisabler.USER)
    await hass.async_block_till_done()

    not_loaded = make_growbox_entry(
        name="Not Loaded Tent",
        temp_sensors=("sensor.hub_act_t",),
        humidity_sensors=("sensor.hub_act_h",),
    )
    not_loaded.add_to_hass(hass)

    unloading.runtime_data.coordinator._unloading = True

    payload = build_settings_catalog_response(hass, language="en")
    assert payload["found"] is True
    assert [gb["entry_id"] for gb in payload["growboxes"]] == [active.entry_id]
    _assert_catalog_contract(payload, label="filtered_entries")

    # When the last remaining loaded entry starts unloading, catalog reports found=False cleanly.
    active.runtime_data.coordinator._unloading = True
    empty_unloading = build_settings_catalog_response(hass, language="en")
    assert empty_unloading["found"] is False
    assert empty_unloading["growboxes"] == []
    _assert_catalog_contract(empty_unloading, label="all_unloading")

    # Restore flag before teardown so HA unloads both entries cleanly.
    active.runtime_data.coordinator._unloading = False
    unloading.runtime_data.coordinator._unloading = False


async def test_build_settings_catalog_cold_boot_disabled_status_and_naive_utc(
    hass: HomeAssistant,
) -> None:
    """Cold boot (coord.data=None), disabled status entity, and naive utcnow all work cleanly."""
    entry = await _setup_tent(
        hass,
        name="Cold Boot Tent",
        temp_eid="sensor.hub_cold_t",
        rh_eid="sensor.hub_cold_h",
        light_eid="light.hub_cold_led",
    )
    coord = entry.runtime_data.coordinator
    coord.data = None

    # Disable the status sensor in HA's entity registry: status_entity_id must omit it,
    # while disabled config controls (e.g. sunrise_ramp_duration) still report disabled_in_registry.
    ent_reg = er.async_get(hass)
    status_uid = entity_unique_id(entry.entry_id, "status")
    status_eid = ent_reg.async_get_entity_id("sensor", DOMAIN, status_uid)
    assert status_eid is not None
    ent_reg.async_update_entity(status_eid, disabled_by=er.RegistryEntryDisabler.USER)

    naive_now = datetime(2026, 6, 15, 14, 30, 0)
    with patch(
        "custom_components.kraut_control.frontend.widgets.settings.hub.dt_util.utcnow",
        return_value=naive_now,
    ):
        payload = build_settings_catalog_response(hass, language="en")

    assert payload["found"] is True
    assert payload["server_now_utc"] == datetime(2026, 6, 15, 14, 30, 0, tzinfo=UTC).isoformat()
    box = payload["growboxes"][0]
    assert box["status_entity_id"] is None
    assert [g["key"] for g in box["groups"]] == [s.key for s in GROWBOX_GROUP_SPECS]
    assert box["modified_count"] == sum(g["modified_count"] for g in box["groups"])

    light_rows = {
        r["key"]: r for g in box["groups"] if g["key"] == "light_photoperiod" for r in g["rows"]
    }
    assert light_rows["sunrise_ramp_duration"]["entity_control"] is not None
    assert light_rows["sunrise_ramp_duration"]["entity_control"]["disabled_in_registry"] is True
    _assert_catalog_contract(payload, label="cold_boot_disabled_status")


async def test_build_settings_catalog_scopes_ordering_shift_and_room_none_fallback(
    hass: HomeAssistant,
) -> None:
    """Verify scope matrix, deterministic ordering, lights-on shift, and null room name fallback."""
    hass.states.async_set("sensor.hub_lr_t", "21.0")
    hass.states.async_set("sensor.hub_lr_h", "48.0")

    alpha = await _setup_tent(
        hass,
        name="Tent Alpha",
        temp_eid="sensor.hub_a_t",
        rh_eid="sensor.hub_a_h",
        light_eid="light.hub_a_led",
        subentries_data=[
            {
                "subentry_id": "sub_lr_alpha",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Cellar",
                "unique_id": "grow_cellar",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: None,
                        CONF_ROOM_TEMP_SENSORS: ["sensor.hub_lr_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.hub_lr_h"],
                    }
                ),
            }
        ],
    )
    beta = await _setup_tent(
        hass,
        name="Tent Beta",
        temp_eid="sensor.hub_b_t",
        rh_eid="sensor.hub_b_h",
        options={CONF_REGISTER_SIDEBAR_DASHBOARD: False},
    )

    # Inject active shift and a mix of finite + NaN active limits on Tent Alpha.
    coord_a = alpha.runtime_data.coordinator
    shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(7, 0),
        target_time=time(8, 0),
        max_minutes_per_day=30,
        step_direction=1,
        completed_steps=2,
        total_steps=4,
        next_step_at_utc=None,
    )
    coord_a.stored_state.counters = replace(coord_a.stored_state.counters, lights_on_shift=shift)
    assert coord_a.data is not None
    coord_a.data = replace(
        coord_a.data,
        result=replace(
            coord_a.data.result,
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.GROW_LIGHT,
                    actuator_id="light.hub_a_led",
                    kind="light_max",
                    unconstrained_pct=100.0,
                    applied_pct=75.0,
                    relevant=True,
                ),
                LimitedActuatorSummary(
                    role=ActuatorRole.GROW_LIGHT,
                    actuator_id="light.hub_a_led",
                    kind="light_min_dim",
                    unconstrained_pct=float("nan"),
                    applied_pct=10.0,
                    relevant=True,
                ),
            ),
        ),
    )

    # scope="all" includes global_group + both growboxes in deterministic insertion order.
    all_cat = build_settings_catalog_response(hass, language="de", scope="all")
    assert all_cat["found"] is True
    assert all_cat["language"] == "de"
    assert all_cat["lung_rooms_path"] == "/kraut-control/lung-rooms"
    assert all_cat["settings_path"] == "/kraut-control/settings"
    assert all_cat["global_group"] is not None
    assert [gb["name"] for gb in all_cat["growboxes"]] == ["Tent Alpha", "Tent Beta"]
    assert all_cat["growboxes"][0]["status_entity_id"] is not None
    assert all_cat["growboxes"][0]["active_lights_on_shift"] is not None
    assert all_cat["growboxes"][0]["active_lights_on_shift"]["current_time"] == "07:00"

    g_rows = {r["key"]: r for r in all_cat["global_group"]["rows"]}
    assert g_rows["shared_lung_rooms"]["value_display"] == "Grow Cellar (Tent Alpha)"
    assert "None" not in g_rows["shared_lung_rooms"]["value_display"]
    assert g_rows["ui_language"]["value_display"] == "Deutsch"
    _assert_catalog_contract(all_cat, label="all_de")

    # scope="global" omits growboxes; unknown growbox still returns found=False.
    global_cat = build_settings_catalog_response(hass, language="en", scope="global")
    assert global_cat["found"] is True
    assert global_cat["global_group"] is not None
    assert global_cat["growboxes"] == []
    _assert_catalog_contract(global_cat, label="scope_global")

    missing_cat = build_settings_catalog_response(
        hass, language="en", scope="global", growbox="Ghost Tent"
    )
    assert missing_cat["found"] is False
    assert "Ghost Tent" in missing_cat["empty_message"]
    _assert_catalog_contract(missing_cat, label="scope_global_missing_growbox")

    # scope="growbox" picks first loaded when growbox is omitted, or exact match when supplied.
    first_gb = build_settings_catalog_response(hass, language="en", scope="growbox")
    assert first_gb["global_group"] is None
    assert [gb["entry_id"] for gb in first_gb["growboxes"]] == [alpha.entry_id]
    _assert_catalog_contract(first_gb, label="scope_growbox_default")

    second_gb = build_settings_catalog_response(
        hass, language="en", scope="growbox", growbox="  Tent Beta  "
    )
    assert second_gb["global_group"] is None
    assert [gb["entry_id"] for gb in second_gb["growboxes"]] == [beta.entry_id]
    _assert_catalog_contract(second_gb, label="scope_growbox_selected")

    # Single-group scope (hyphenated) filters every selected growbox to that single group.
    single_grp = build_settings_catalog_response(hass, language="en", scope="climate-vpd")
    assert single_grp["scope"] == "climate_vpd"
    assert single_grp["global_group"] is None
    assert len(single_grp["growboxes"]) == 2
    for gb in single_grp["growboxes"]:
        assert [g["key"] for g in gb["groups"]] == ["climate_vpd"]
    _assert_catalog_contract(single_grp, label="scope_single_group")
