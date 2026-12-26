"""Unit and contract tests for ``frontend.widgets.settings.groups_subentries``."""

from __future__ import annotations

import json
from collections.abc import Mapping
from datetime import UTC, datetime, time
from types import MappingProxyType, SimpleNamespace
from typing import Any

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_PH_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_PUMP_POWER_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ControllerConfig,
    IrrigationMode,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
)
from custom_components.kraut_control.frontend import build_settings_catalog_response
from custom_components.kraut_control.frontend.schemas import (
    SettingsCatalogPayload,
    SettingsGroupPayload,
)
from custom_components.kraut_control.frontend.widgets.settings.groups_subentries import (
    build_curing_group,
    build_device_wiring_group,
    build_irrigation_group,
    build_lung_room_group,
)
from custom_components.kraut_control.frontend.widgets.settings.rows_live import EntryHubCtx
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _make_subentry(
    subentry_type: str,
    *,
    subentry_id: str,
    title: str,
    data: Mapping[str, Any],
) -> ConfigSubentry:
    """Create a real immutable ``ConfigSubentry`` with arbitrary test data."""
    return ConfigSubentry(
        subentry_id=subentry_id,
        subentry_type=subentry_type,
        title=title,
        unique_id=subentry_id,
        data=MappingProxyType(dict(data)),
    )


def _assert_group_contract(payload: SettingsGroupPayload, *, label: str) -> None:
    """Verify TypedDict schema conformance and strict finite JSON serializability."""
    assert_matches_typeddict(payload, SettingsGroupPayload, label=label)
    serialized = json.dumps(payload, allow_nan=False)
    assert isinstance(serialized, str)


def _make_ctx(
    hass: HomeAssistant,
    *,
    lang: str = "en",
    entry_id: str = "entry_sub_test",
    entry_name: str = "Subentry Tent",
    lung_room_subentry: ConfigSubentry | None = None,
    room_key: str | None = None,
    irrigation_zones: tuple[ConfigSubentry, ...] = (),
    curing_containers: tuple[ConfigSubentry, ...] = (),
    device_bindings: tuple[ConfigSubentry, ...] = (),
    shared_room_tents: dict[str, list[str]] | None = None,
    controller_config: ControllerConfig | None = None,
    register_lung_quiet_switch: bool = False,
    local_now: time = time(23, 0),
) -> EntryHubCtx:
    """Build a lightweight typed ``EntryHubCtx`` for direct subentry group tests."""
    entry = make_growbox_entry(name=entry_name, entry_id=entry_id)
    entry.add_to_hass(hass)
    cfg = controller_config if controller_config is not None else ControllerConfig()
    coord = SimpleNamespace(
        lung_room_subentry=lung_room_subentry,
        room_key=room_key,
        irrigation_zone_subentries=irrigation_zones,
        curing_container_subentries=curing_containers,
        device_binding_subentries=device_bindings,
        build_controller_config=lambda: cfg,
    )
    entry.runtime_data = SimpleNamespace(coordinator=coord)

    ent_reg = er.async_get(hass)
    reg_by_uid: dict[str, er.RegistryEntry] = {}
    if register_lung_quiet_switch and lung_room_subentry is not None:
        uid = entity_unique_id(
            entry.entry_id,
            "lung_room_quiet_hours_enabled",
            subentry_id=lung_room_subentry.subentry_id,
        )
        reg_entry = ent_reg.async_get_or_create(
            "switch",
            DOMAIN,
            uid,
            config_entry=entry,
        )
        reg_by_uid[uid] = reg_entry

    return EntryHubCtx(
        hass=hass,
        entity_reg=ent_reg,
        lang=lang,
        hub=t_section(lang, "settings_hub"),
        en_hub=t_section("en", "settings_hub"),
        entry=entry,
        reg_by_uid=reg_by_uid,
        active_limits={},
        shared_room_tents=shared_room_tents if shared_room_tents is not None else {},
        now_utc=datetime(2026, 6, 15, 21, 0, tzinfo=UTC),
        local_now=local_now,
    )


def test_unconfigured_subentry_groups_return_empty_with_add_hints(hass: HomeAssistant) -> None:
    """All four builders return unconfigured payloads with localized add hints when empty."""
    ctx = _make_ctx(hass, lang="en")
    for builder, expected_key in (
        (build_lung_room_group, "lung_room"),
        (build_irrigation_group, "irrigation"),
        (build_curing_group, "curing"),
        (build_device_wiring_group, "device_wiring"),
    ):
        payload = builder(ctx)
        _assert_group_contract(payload, label=f"unconfigured.{expected_key}")
        assert payload["key"] == expected_key
        assert payload["configured"] is False
        assert payload["modified_count"] == 0
        assert payload["rows"] == []
        assert payload.get("add_hint") == ctx.hub["add_hints"][expected_key]
        assert "room_key" not in payload
        assert "shared_tents" not in payload


@pytest.mark.parametrize(
    "raw_vent",
    [None, "", "   ", "\t\n", True, 123, ["fan.hrv"]],
)
def test_lung_room_ventilation_gate_rejects_blank_and_non_strings(
    hass: HomeAssistant,
    raw_vent: object,
) -> None:
    """Whitespace or non-string ventilation config never unlocks ventilation rows."""
    sub = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_no_vent",
        title="Utility Room",
        data={
            CONF_ROOM_NAME: "Utility Room",
            CONF_ROOM_VENTILATION_ENTITY: raw_vent,
        },
    )
    ctx = _make_ctx(
        hass,
        lung_room_subentry=sub,
        room_key="utility_room",
        register_lung_quiet_switch=True,
    )
    payload = build_lung_room_group(ctx)
    _assert_group_contract(payload, label=f"lung_room_no_vent({raw_vent!r})")

    row_keys = [row["key"] for row in payload["rows"]]
    assert "lung_room_min_ventilation" not in row_keys
    assert "lung_room_max_ventilation" not in row_keys
    assert "lung_room_quiet_max_ventilation" not in row_keys
    assert "lung_room_ventilation_physics" not in row_keys
    # Quiet-hours switch and window rows still render for non-ventilation room appliances.
    assert "lung_room_quiet_hours_enabled" in row_keys
    assert "lung_room_quiet_window" in row_keys


def test_lung_room_display_name_room_key_and_shared_tents(hass: HomeAssistant) -> None:
    """Room label avoids str(None), falls back cleanly, and populates shared-room hints."""
    # 1. Explicit padded name + fallback to lung_room_key when coord.room_key is whitespace.
    sub_named = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_1",
        title="Fallback Title",
        data={CONF_ROOM_NAME: "  Cellar Room  "},
    )
    ctx_shared = _make_ctx(
        hass,
        lung_room_subentry=sub_named,
        room_key="   ",
        shared_room_tents={"cellar_room": ["Tent A", "Tent B"]},
    )
    shared_payload = build_lung_room_group(ctx_shared)
    _assert_group_contract(shared_payload, label="lung_room.shared")
    assert shared_payload["room_key"] == "cellar_room"
    assert shared_payload.get("shared_tents") == ["Tent A", "Tent B"]
    id_row = shared_payload["rows"][0]
    assert id_row["value_display"] == "Cellar Room"
    assert id_row["sub_block_label"] == "Cellar Room"
    assert id_row.get("effective_tone") == "info"
    assert "Tent A, Tent B" in str(id_row.get("effective_hint"))

    # 2. Corrupt None/non-string CONF_ROOM_NAME falls back to sub.title, never "None".
    sub_none_name = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_2",
        title="Basement",
        data={CONF_ROOM_NAME: None},
    )
    ctx_single = _make_ctx(hass, lung_room_subentry=sub_none_name, room_key=None)
    single_payload = build_lung_room_group(ctx_single)
    _assert_group_contract(single_payload, label="lung_room.title_fallback")
    assert single_payload["rows"][0]["value_display"] == "Basement"
    assert "shared_tents" not in single_payload
    assert "effective_hint" not in single_payload["rows"][0]

    # 3. Blank data name and blank title fall back to immutable subentry_id.
    sub_id_fallback = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_id_only",
        title="   ",
        data={CONF_ROOM_NAME: 123},
    )
    ctx_id = _make_ctx(hass, lung_room_subentry=sub_id_fallback, room_key="lr_id_only")
    id_payload = build_lung_room_group(ctx_id)
    _assert_group_contract(id_payload, label="lung_room.id_fallback")
    assert id_payload["rows"][0]["value_display"] == "lr_id_only"


def test_lung_room_quiet_hours_strict_bool_and_window_variants(hass: HomeAssistant) -> None:
    """Quiet-hours rows omit without switch, require strict bool, and include vent cap when set."""
    # 1. Without registered quiet switch, all quiet rows are omitted.
    sub_no_sw = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_no_sw",
        title="Sensor Room",
        data={CONF_ROOM_NAME: "Sensor Room"},
    )
    no_sw_payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_no_sw))
    _assert_group_contract(no_sw_payload, label="lung_room.no_quiet_switch")
    assert all("quiet" not in row["key"] for row in no_sw_payload["rows"])

    # 2. Non-bool pause_appliances ("false", 1) must be treated strictly as False.
    for raw_pause in ("false", "1", 1, None, ["yes"]):
        sub_default_win = _make_subentry(
            SUBENTRY_TYPE_LUNG_ROOM,
            subentry_id="lr_q_def",
            title="Quiet Room",
            data={
                CONF_ROOM_NAME: "Quiet Room",
                CONF_ROOM_VENTILATION_ENTITY: "  fan.hrv  ",
                CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: raw_pause,
            },
        )
        ctx = _make_ctx(
            hass,
            lung_room_subentry=sub_default_win,
            register_lung_quiet_switch=True,
        )
        payload = build_lung_room_group(ctx)
        _assert_group_contract(payload, label=f"lung_room.quiet_pause({raw_pause!r})")
        by_key = {row["key"]: row for row in payload["rows"]}
        assert "lung_room_quiet_max_ventilation" in by_key
        win_row = by_key["lung_room_quiet_window"]
        assert win_row["value_display"] == "22:00–07:00"
        assert win_row["is_modified"] is False

    # 3. Custom quiet window + strict True pause_appliances marks row modified with suffix.
    sub_custom_win = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_q_mod",
        title="Quiet Room",
        data={
            CONF_ROOM_NAME: "Quiet Room",
            CONF_ROOM_VENTILATION_ENTITY: "fan.hrv",
            CONF_LUNG_ROOM_QUIET_HOURS_START: "21:30:00",
            CONF_LUNG_ROOM_QUIET_HOURS_END: "06:30:00",
            CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: True,
        },
    )
    mod_ctx = _make_ctx(
        hass,
        lung_room_subentry=sub_custom_win,
        register_lung_quiet_switch=True,
        controller_config=ControllerConfig(
            lung_room_quiet_hours_enabled=True,
            lung_room_quiet_hours_start=time(21, 30),
            lung_room_quiet_hours_end=time(6, 30),
        ),
        local_now=time(23, 0),
    )
    mod_payload = build_lung_room_group(mod_ctx)
    _assert_group_contract(mod_payload, label="lung_room.quiet_custom")
    mod_by_key = {row["key"]: row for row in mod_payload["rows"]}
    assert mod_by_key["lung_room_quiet_window"]["is_modified"] is True
    win_display = mod_by_key["lung_room_quiet_window"]["value_display"]
    assert "21:30–06:30" in win_display
    assert mod_ctx.hub["values"]["pause_appliances"] in win_display


def test_lung_room_ventilation_physics_strict_bool_enum_and_clamping(
    hass: HomeAssistant,
) -> None:
    """Ventilation physics normalizes enums, rejects truthy non-bools, and clamps offsets."""
    # 1. Corrupt recovery type + truthy string booleans fall back to unmodified defaults.
    for bad_rec in (None, "", "   ", 42, "bogus_recovery"):
        sub_bad = _make_subentry(
            SUBENTRY_TYPE_LUNG_ROOM,
            subentry_id="lr_phys_bad",
            title="HRV Room",
            data={
                CONF_ROOM_NAME: "HRV Room",
                CONF_ROOM_VENTILATION_ENTITY: "fan.hrv",
                CONF_VENTILATION_RECOVERY_TYPE: bad_rec,
                CONF_VENTILATION_SUMMER_BYPASS: "false",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: "true",
            },
        )
        payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_bad))
        _assert_group_contract(payload, label=f"lung_room.phys_bad({bad_rec!r})")
        row = next(r for r in payload["rows"] if r["key"] == "lung_room_ventilation_physics")
        assert row["value_display"] == "No heat recovery"
        assert row["is_modified"] is False
        assert "None" not in row["value_display"]

    # 2. Enum instance + bypass=True + odor_np=False.
    sub_bypass = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_phys_bp",
        title="HRV Room",
        data={
            CONF_ROOM_NAME: "HRV Room",
            CONF_ROOM_VENTILATION_ENTITY: "fan.hrv",
            CONF_VENTILATION_RECOVERY_TYPE: VentilationRecoveryType.ENTHALPY,
            CONF_VENTILATION_SUMMER_BYPASS: True,
            CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: False,
        },
    )
    bp_payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_bypass))
    _assert_group_contract(bp_payload, label="lung_room.phys_bypass")
    bp_row = next(r for r in bp_payload["rows"] if r["key"] == "lung_room_ventilation_physics")
    assert bp_row["value_display"] == "Enthalpy recovery (ERV) · Summer bypass"
    assert bp_row["is_modified"] is True

    # 3. Odor negative pressure offset: non-finite fallback, negative floor, and max ceiling.
    for raw_offset, expected_pct in (
        (float("nan"), "+10%"),
        (float("inf"), "+10%"),
        (float("-inf"), "+10%"),
        (True, "+10%"),
        (-5.0, "+0%"),
        (15.0, "+15%"),
        (999.0, "+20%"),
    ):
        sub_odor = _make_subentry(
            SUBENTRY_TYPE_LUNG_ROOM,
            subentry_id="lr_phys_odor",
            title="HRV Room",
            data={
                CONF_ROOM_NAME: "HRV Room",
                CONF_ROOM_VENTILATION_ENTITY: "fan.hrv",
                CONF_VENTILATION_RECOVERY_TYPE: "  HEAT_RECOVERY  ",
                CONF_VENTILATION_SUMMER_BYPASS: False,
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
                CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: raw_offset,
            },
        )
        odor_payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_odor))
        _assert_group_contract(odor_payload, label=f"lung_room.odor({raw_offset!r})")
        odor_row = next(
            r for r in odor_payload["rows"] if r["key"] == "lung_room_ventilation_physics"
        )
        assert odor_row["is_modified"] is True
        assert "Heat recovery (HRV)" in odor_row["value_display"]
        assert expected_pct in odor_row["value_display"]


def test_lung_room_standby_policy_enum_opt_str_and_clamping(hass: HomeAssistant) -> None:
    """Standby policy normalizes enums, avoids str(None) presets, and clamps fan percent."""
    # 1. Missing/corrupt policy falls back to release_only without "None".
    for bad_pol in (None, "", "   ", 123, "unknown_policy"):
        sub_bad = _make_subentry(
            SUBENTRY_TYPE_LUNG_ROOM,
            subentry_id="lr_pol_bad",
            title="Room",
            data={CONF_ROOM_NAME: "Room", CONF_STANDBY_RELEASE_POLICY: bad_pol},
        )
        payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_bad))
        _assert_group_contract(payload, label=f"lung_room.pol_bad({bad_pol!r})")
        row = next(r for r in payload["rows"] if r["key"] == "lung_room_standby_policy")
        assert row["value_display"] == "Release control only"
        assert row["is_modified"] is False

    # 2. Baseline preset with corrupt preset + non-finite/out-of-range fan_pct.
    for raw_preset, raw_pct, expected_fragment in (
        (None, float("nan"), "(low / 25%)"),
        ("   ", float("inf"), "(low / 25%)"),
        (123, True, "(low / 25%)"),
        ("  eco  ", -15.0, "(eco / 0%)"),
        ("quiet", 250.0, "(quiet / 100%)"),
        ("night", 40.0, "(night / 40%)"),
    ):
        sub_base = _make_subentry(
            SUBENTRY_TYPE_LUNG_ROOM,
            subentry_id="lr_pol_base",
            title="Room",
            data={
                CONF_ROOM_NAME: "Room",
                CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                CONF_STANDBY_BASELINE_PRESET: raw_preset,
                CONF_STANDBY_BASELINE_FAN_PCT: raw_pct,
            },
        )
        payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_base))
        _assert_group_contract(payload, label=f"lung_room.pol_base({raw_preset!r},{raw_pct!r})")
        row = next(r for r in payload["rows"] if r["key"] == "lung_room_standby_policy")
        assert row["is_modified"] is True
        assert expected_fragment in row["value_display"]
        assert "None" not in row["value_display"]

    # 3. German formatting uses NBSP before %.
    sub_de = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_pol_de",
        title="Raum",
        data={
            CONF_ROOM_NAME: "Raum",
            CONF_STANDBY_RELEASE_POLICY: "  APPLY_BASELINE_PRESET ",
            CONF_STANDBY_BASELINE_PRESET: "low",
            CONF_STANDBY_BASELINE_FAN_PCT: 35.0,
        },
    )
    de_payload = build_lung_room_group(_make_ctx(hass, lang="de", lung_room_subentry=sub_de))
    _assert_group_contract(de_payload, label="lung_room.pol_de")
    de_row = next(r for r in de_payload["rows"] if r["key"] == "lung_room_standby_policy")
    assert "(low / 35\u00a0%)" in de_row["value_display"]


def test_lung_room_windows_bare_str_guard_and_delay_clamping(hass: HomeAssistant) -> None:
    """Bare-string window sensors stay intact, invalid types omit row, and delays clamp safely."""
    hass.states.async_set(
        "binary_sensor.lr_win",
        "off",
        {"friendly_name": "South Window"},
    )

    # 1. Bare string must be treated as one entity ID (never iterated per character).
    sub_bare = _make_subentry(
        SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="lr_win_bare",
        title="Room",
        data={
            CONF_ROOM_NAME: "Room",
            CONF_WINDOW_SENSORS: "  binary_sensor.lr_win  ",
            CONF_WINDOW_OPEN_DELAY_SECONDS: float("nan"),
        },
    )
    bare_payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_bare))
    _assert_group_contract(bare_payload, label="lung_room.win_bare")
    win_row = next(r for r in bare_payload["rows"] if r["key"] == "lung_room_windows")
    assert win_row["value_display"] == "South Window (30 s)"
    assert win_row["is_modified"] is False
    assert "binary_sensor.lr_win" in win_row["keywords"]

    # 2. Invalid/empty collections omit lung_room_windows completely.
    for bad_wins in (None, "", "   ", [], ["  ", None, 42], b"binary_sensor.lr_win", {"a": 1}, 99):
        sub_empty = _make_subentry(
            SUBENTRY_TYPE_LUNG_ROOM,
            subentry_id="lr_win_empty",
            title="Room",
            data={CONF_ROOM_NAME: "Room", CONF_WINDOW_SENSORS: bad_wins},
        )
        payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_empty))
        _assert_group_contract(payload, label=f"lung_room.win_empty({bad_wins!r})")
        assert all(r["key"] != "lung_room_windows" for r in payload["rows"])

    # 3. Delay clamping handles negative, huge, and custom values without overflow.
    for raw_delay, expected_text, expected_mod in (
        (-10.0, "(0 s)", True),
        (1e100, "(86,400 s)", True),
        (45.0, "(45 s)", True),
        (True, "(30 s)", False),
    ):
        sub_delay = _make_subentry(
            SUBENTRY_TYPE_LUNG_ROOM,
            subentry_id="lr_win_delay",
            title="Room",
            data={
                CONF_ROOM_NAME: "Room",
                CONF_WINDOW_SENSORS: ["binary_sensor.lr_win", None, "  ", 42],
                CONF_WINDOW_OPEN_DELAY_SECONDS: raw_delay,
            },
        )
        delay_payload = build_lung_room_group(_make_ctx(hass, lung_room_subentry=sub_delay))
        _assert_group_contract(delay_payload, label=f"lung_room.win_delay({raw_delay!r})")
        d_row = next(r for r in delay_payload["rows"] if r["key"] == "lung_room_windows")
        assert expected_text in d_row["value_display"]
        assert d_row["is_modified"] is expected_mod


def test_irrigation_group_opt_str_enums_vwc_validation_and_watchdogs(hass: HomeAssistant) -> None:
    """Irrigation rows enforce opt_str, enum fallbacks, valid VWC bands, and clamped watchdogs."""
    hass.states.async_set("valve.z_coco", "closed", {"friendly_name": "Coco Valve"})
    hass.states.async_set("sensor.z_vwc", "45.0", {"friendly_name": "Root VWC"})
    hass.states.async_set("sensor.z_ec", "1.5", {"friendly_name": "Tank EC"})

    # Zone 1: valid Coco defaults (recommended 12 s pulse is NOT flagged modified) + custom VWC.
    z_valid = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="irr_1",
        title="Coco Zone",
        data={
            CONF_ZONE_NAME: "  Coco Zone  ",
            CONF_IRRIGATION_ACTUATOR: "  valve.z_coco  ",
            CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL,
            CONF_IRRIGATION_MODE: IrrigationMode.MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.z_vwc",
            CONF_CUSTOM_VWC_LOW_PCT: 38.0,
            CONF_CUSTOM_VWC_HIGH_PCT: 56.0,
            CONF_PULSE_SECONDS: 12,
            CONF_EC_SENSOR: "sensor.z_ec",
            CONF_PH_SENSOR: True,
            CONF_WATER_TEMP_SENSOR: "   ",
        },
    )
    # Zone 2: corrupt values everywhere (None/non-str names & entities, invalid VWC & watchdogs).
    z_corrupt = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="irr_2",
        title="Fallback Zone",
        data={
            CONF_ZONE_NAME: None,
            CONF_IRRIGATION_ACTUATOR: True,
            CONF_SUBSTRATE_TYPE: None,
            CONF_IRRIGATION_MODE: None,
            CONF_SOIL_MOISTURE_SENSOR: 123,
            # Inverted custom VWC band must be rejected (matches engine/irrigation.py).
            CONF_CUSTOM_VWC_LOW_PCT: 60.0,
            CONF_CUSTOM_VWC_HIGH_PCT: 40.0,
            CONF_PULSE_SECONDS: float("nan"),
            CONF_MAX_PULSE_WATCHDOG_SECONDS: float("inf"),
            CONF_DAILY_MAX_SECONDS: True,
            CONF_INTERVAL_HOURS: 0,
            CONF_RESERVOIR_EMPTY_SENSOR: False,
            CONF_PUMP_POWER_SENSOR: "   ",
        },
    )
    # Zone 3: valid custom VWC without probe + negative/huge durations + whitespace/upper enums.
    z_custom_only = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="irr_3",
        title="   ",
        data={
            CONF_ZONE_NAME: "   ",
            CONF_IRRIGATION_ACTUATOR: "   ",
            CONF_SUBSTRATE_TYPE: "  LIVING_SOIL  ",
            CONF_IRRIGATION_MODE: "  MOISTURE_AUTOPILOT ",
            CONF_CUSTOM_VWC_LOW_PCT: 42.0,
            CONF_CUSTOM_VWC_HIGH_PCT: 58.0,
            CONF_PULSE_SECONDS: -5.0,
            CONF_MAX_PULSE_WATCHDOG_SECONDS: 1e20,
            CONF_DAILY_MAX_SECONDS: -10.0,
            CONF_INTERVAL_HOURS: 99_999.0,
        },
    )
    # Zone 4: VWC probe present with invalid narrow custom band (< 3% span) -> falls back to preset.
    z_probe_bad_band = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="irr_4",
        title="Soil Probe",
        data={
            CONF_ZONE_NAME: "Soil Probe",
            CONF_SOIL_MOISTURE_SENSOR: "sensor.z_vwc",
            CONF_CUSTOM_VWC_LOW_PCT: 50.0,
            CONF_CUSTOM_VWC_HIGH_PCT: 51.0,
            CONF_INTERVAL_HOURS: -6.0,
        },
    )

    ctx = _make_ctx(
        hass,
        irrigation_zones=(z_valid, z_corrupt, z_custom_only, z_probe_bad_band),
    )
    payload = build_irrigation_group(ctx)
    _assert_group_contract(payload, label="irrigation.multi")
    assert payload["configured"] is True

    by_id = {row["id"]: row for row in payload["rows"]}

    # Zone 1 assertions
    z1_mode = by_id["entry_sub_test:irr:irr_1:mode"]
    assert "Coco Valve" in z1_mode["value_display"]
    assert "Moisture autopilot (VWC)" in z1_mode["value_display"]
    assert z1_mode["sub_block_label"] == "Coco Zone"
    z1_vwc = by_id["entry_sub_test:irr:irr_1:vwc"]
    assert z1_vwc["value_display"] == "Root VWC · 38–56%"
    assert z1_vwc["is_modified"] is True
    assert z1_vwc.get("effective_hint") is not None
    z1_wd = by_id["entry_sub_test:irr:irr_1:watchdogs"]
    assert z1_wd["is_modified"] is False
    z1_res = by_id["entry_sub_test:irr:irr_1:reservoir"]
    assert z1_res["value_display"] == "Tank EC"
    assert "True" not in z1_res["keywords"]

    # Zone 2 assertions: corrupt values produce clean defaults, no "None"/"True", no VWC/reservoir.
    z2_mode = by_id["entry_sub_test:irr:irr_2:mode"]
    assert z2_mode["sub_block_label"] == "Fallback Zone"
    assert z2_mode["value_display"].startswith("Not set · ")
    assert "Interval schedule" in z2_mode["value_display"]
    assert "None" not in z2_mode["value_display"]
    assert "True" not in z2_mode["value_display"]
    assert "entry_sub_test:irr:irr_2:vwc" not in by_id
    assert "entry_sub_test:irr:irr_2:reservoir" not in by_id
    z2_wd = by_id["entry_sub_test:irr:irr_2:watchdogs"]
    assert z2_wd["is_modified"] is False
    assert "20 s" in z2_wd["value_display"]
    assert "24 h" in z2_wd["value_display"]

    # Zone 3 assertions: ID fallback, custom-only VWC, clamped durations and capped interval.
    z3_mode = by_id["entry_sub_test:irr:irr_3:mode"]
    assert z3_mode["sub_block_label"] == "irr_3"
    assert "Moisture autopilot (VWC)" in z3_mode["value_display"]
    z3_vwc = by_id["entry_sub_test:irr:irr_3:vwc"]
    assert z3_vwc["value_display"] == "42–58%"
    assert z3_vwc["is_modified"] is True
    z3_wd = by_id["entry_sub_test:irr:irr_3:watchdogs"]
    assert z3_wd["is_modified"] is True
    assert "0 s" in z3_wd["value_display"]
    assert "86,400 s" in z3_wd["value_display"]
    assert "8,760 h" in z3_wd["value_display"]

    # Zone 4 assertions: probe with narrow custom band ignores invalid override and keeps preset.
    z4_vwc = by_id["entry_sub_test:irr:irr_4:vwc"]
    assert z4_vwc["value_display"] == "Root VWC · 38–62%"
    assert z4_vwc["is_modified"] is False
    assert "effective_hint" not in z4_vwc
    z4_wd = by_id["entry_sub_test:irr:irr_4:watchdogs"]
    assert z4_wd["is_modified"] is False
    assert "24 h" in z4_wd["value_display"]


def test_curing_group_opt_str_and_plausible_burp_rh(hass: HomeAssistant) -> None:
    """Curing rows sanitize names/sensors with opt_str and bound burp RH to [1, 100]."""
    hass.states.async_set("sensor.jar_h", "61.0", {"friendly_name": "Jar RH"})
    hass.states.async_set("sensor.jar_t", "19.0", {"friendly_name": "Jar Temp"})

    jar_valid = _make_subentry(
        SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="jar_1",
        title="Amber Jar",
        data={
            CONF_CONTAINER_NAME: "  Amber Jar  ",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_h",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_t",
            CONF_BURP_ALERT_RH_PCT: 62.0,
        },
    )
    jar_corrupt = _make_subentry(
        SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="jar_2",
        title="Fallback Jar",
        data={
            CONF_CONTAINER_NAME: None,
            CONF_CONTAINER_HUMIDITY_SENSOR: True,
            CONF_CONTAINER_TEMP_SENSOR: 42,
            CONF_BURP_ALERT_RH_PCT: float("inf"),
        },
    )
    jar_oob = _make_subentry(
        SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="jar_3",
        title="   ",
        data={
            CONF_CONTAINER_NAME: "   ",
            CONF_CONTAINER_HUMIDITY_SENSOR: "   ",
            CONF_BURP_ALERT_RH_PCT: 150.0,
        },
    )
    jar_min = _make_subentry(
        SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="jar_4",
        title="Min Jar",
        data={CONF_CONTAINER_NAME: "Min Jar", CONF_BURP_ALERT_RH_PCT: 0.0},
    )

    payload = build_curing_group(
        _make_ctx(
            hass,
            lang="de",
            curing_containers=(jar_valid, jar_corrupt, jar_oob, jar_min),
        )
    )
    _assert_group_contract(payload, label="curing.multi_de")
    assert payload["configured"] is True

    by_id = {row["id"]: row for row in payload["rows"]}
    assert by_id["entry_sub_test:jar:jar_1:sensor"]["value_display"] == "Jar RH, Jar Temp"
    assert by_id["entry_sub_test:jar:jar_1:burp"]["value_display"] == "62\u00a0%"
    assert by_id["entry_sub_test:jar:jar_1:burp"]["is_modified"] is True

    assert by_id["entry_sub_test:jar:jar_2:sensor"]["sub_block_label"] == "Fallback Jar"
    assert by_id["entry_sub_test:jar:jar_2:sensor"]["value_display"] == "Nicht gesetzt"
    assert "True" not in by_id["entry_sub_test:jar:jar_2:sensor"]["keywords"]
    assert by_id["entry_sub_test:jar:jar_2:burp"]["value_display"] == "64\u00a0%"
    assert by_id["entry_sub_test:jar:jar_2:burp"]["is_modified"] is False

    assert by_id["entry_sub_test:jar:jar_3:sensor"]["sub_block_label"] == "jar_3"
    assert by_id["entry_sub_test:jar:jar_3:burp"]["value_display"] == "64\u00a0%"
    assert by_id["entry_sub_test:jar:jar_3:burp"]["is_modified"] is False

    assert by_id["entry_sub_test:jar:jar_4:burp"]["value_display"] == "64\u00a0%"
    assert by_id["entry_sub_test:jar:jar_4:burp"]["is_modified"] is False


def test_device_wiring_group_opt_str_and_name_fallback(hass: HomeAssistant) -> None:
    """Device binding rows skip non-string entity slots and avoid str(None) labels."""
    hass.states.async_set("light.bind_led", "on", {"friendly_name": "Main LED"})
    hass.states.async_set("switch.bind_plug", "on", {"friendly_name": "Lamp Plug"})

    b_valid = _make_subentry(
        SUBENTRY_TYPE_DEVICE_BINDING,
        subentry_id="bind_1",
        title="LED Chain",
        data={
            CONF_BINDING_NAME: "  LED Chain  ",
            CONF_BINDING_CONTROL_ENTITY: "light.bind_led",
            CONF_BINDING_MODE_SELECT: "   ",
            CONF_BINDING_POWER_SWITCH: "switch.bind_plug",
            CONF_BINDING_POWER_SENSOR: True,
        },
    )
    b_corrupt = _make_subentry(
        SUBENTRY_TYPE_DEVICE_BINDING,
        subentry_id="bind_2",
        title="   ",
        data={
            CONF_BINDING_NAME: None,
            CONF_BINDING_CONTROL_ENTITY: 123,
            CONF_BINDING_MODE_SELECT: False,
            CONF_BINDING_POWER_SWITCH: ["switch.bind_plug"],
            CONF_BINDING_POWER_SENSOR: "",
        },
    )

    payload = build_device_wiring_group(_make_ctx(hass, device_bindings=(b_valid, b_corrupt)))
    _assert_group_contract(payload, label="device_wiring.multi")
    assert payload["configured"] is True
    assert payload["modified_count"] == 2

    by_id = {row["id"]: row for row in payload["rows"]}
    r1 = by_id["entry_sub_test:binding:bind_1"]
    assert r1["label"] == "LED Chain"
    assert r1["sub_block_label"] == "LED Chain"
    assert r1["value_display"] == "Main LED, Lamp Plug"
    assert "True" not in r1["keywords"]

    r2 = by_id["entry_sub_test:binding:bind_2"]
    assert r2["label"] == "bind_2"
    assert r2["sub_block_label"] == "bind_2"
    assert r2["value_display"] == "Not set"
    assert "None" not in r2["label"]
    assert "123" not in r2["keywords"]


async def test_end_to_end_catalog_matches_number_ventilation_gate(hass: HomeAssistant) -> None:
    """Real entry setup with whitespace ventilation entity matches number.py and switch.py."""
    hass.states.async_set("sensor.e2e_t", "24.0")
    hass.states.async_set("sensor.e2e_h", "55.0")
    hass.states.async_set("sensor.e2e_rt", "21.0")
    hass.states.async_set("sensor.e2e_rh", "50.0")
    hass.states.async_set("switch.e2e_dehum", "off")

    entry = make_growbox_entry(
        name="E2E Subentry Tent",
        temp_sensors=("sensor.e2e_t",),
        humidity_sensors=("sensor.e2e_h",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_e2e",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "E2E Room",
                "unique_id": "e2e_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "E2E Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.e2e_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.e2e_rh"],
                        CONF_ROOM_VENTILATION_ENTITY: "   ",
                        CONF_ROOM_DEHUMIDIFIER: "switch.e2e_dehum",
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    catalog = build_settings_catalog_response(hass, growbox="E2E Subentry Tent", language="en")
    assert_matches_typeddict(catalog, SettingsCatalogPayload, label="e2e.settings_catalog")
    json.dumps(catalog, allow_nan=False)

    lr_group = next(g for g in catalog["growboxes"][0]["groups"] if g["key"] == "lung_room")
    lr_keys = [row["key"] for row in lr_group["rows"]]
    assert "lung_room_quiet_hours_enabled" in lr_keys
    assert "lung_room_quiet_window" in lr_keys
    assert "lung_room_min_ventilation" not in lr_keys
    assert "lung_room_max_ventilation" not in lr_keys
    assert "lung_room_quiet_max_ventilation" not in lr_keys
    assert "lung_room_ventilation_physics" not in lr_keys

    assert await hass.config_entries.async_unload(entry.entry_id)
