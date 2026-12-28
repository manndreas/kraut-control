"""Unit and contract tests for ``frontend/widgets/settings/rows_live.py``."""

from __future__ import annotations

import json
import math
from collections import UserList
from collections.abc import Mapping
from datetime import UTC, datetime, time
from types import MappingProxyType, SimpleNamespace
from typing import cast
from unittest.mock import patch

import pytest
from homeassistant.components.number import NumberMode
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_FUSION_STRATEGY,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_ROOM_RH_PCT,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_START,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_INSPECTION_DIM_ENABLED,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_TARGET_MODE,
    OPT_MAX_EXHAUST_PCT,
)
from custom_components.kraut_control.engine import (
    FusionStrategy,
    LightIntensityMode,
    ManualTargetMode,
)
from custom_components.kraut_control.frontend.schemas import (
    SettingsEntityControl,
    SettingsGroupPayload,
    SettingsHintTone,
    SettingsOptionControl,
    SettingsRowItem,
)
from custom_components.kraut_control.frontend.widgets.settings.rows_live import (
    EntryHubCtx,
    build_catalog_scalar_row,
    build_entity_ref_row,
    build_live_number_row,
    build_live_select_row,
    build_live_switch_row,
    build_option_control,
    finalize_group,
    fmt_bool,
    fmt_hhmm_str,
    format_entity_list,
    make_row,
    num_by_key,
    quiet_window_hint,
    read_entity_id_list,
    resolve_number_control,
    resolve_switch_control,
    switch_by_key,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.number import (
    LUNG_ROOM_NUMBER_DESCRIPTIONS,
    NUMBER_DESCRIPTIONS,
    KrautControlNumberDescription,
)
from custom_components.kraut_control.settings_catalog import (
    GLOBAL_GROUP_SPEC,
    GROWBOX_GROUP_SPECS,
)
from custom_components.kraut_control.switch import (
    LUNG_ROOM_SWITCH_DESCRIPTIONS,
    SWITCH_DESCRIPTIONS,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _assert_json_clean_row(row: SettingsRowItem, *, label: str) -> None:
    """Assert schema compliance and strict JSON serializability (no NaN/Inf)."""
    assert_matches_typeddict(row, SettingsRowItem, label=label)
    json.dumps(row, allow_nan=False)


def _assert_json_clean_option_control(ctrl: SettingsOptionControl, *, label: str) -> None:
    """Assert ``SettingsOptionControl`` schema compliance and strict JSON serializability."""
    assert_matches_typeddict(ctrl, SettingsOptionControl, label=label)
    json.dumps(ctrl, allow_nan=False)


def _assert_json_clean_entity_control(ctrl: SettingsEntityControl, *, label: str) -> None:
    """Assert ``SettingsEntityControl`` schema compliance and strict JSON serializability."""
    assert_matches_typeddict(ctrl, SettingsEntityControl, label=label)
    json.dumps(ctrl, allow_nan=False)


def _make_reg_entry(
    entity_id: str,
    *,
    disabled_by: er.RegistryEntryDisabler | None = None,
) -> er.RegistryEntry:
    """Build a lightweight stub matching the ``er.RegistryEntry`` attributes read by rows_live."""
    return cast(
        er.RegistryEntry,
        SimpleNamespace(entity_id=entity_id, disabled_by=disabled_by),
    )


def _make_ctx(
    hass: HomeAssistant,
    *,
    lang: str = "en",
    entry_id: str = "entry-1",
    options: Mapping[str, object] | None = None,
    reg_by_uid: dict[str, er.RegistryEntry] | None = None,
    active_limits: dict[str, tuple[str, SettingsHintTone]] | None = None,
    local_now: time = time(12, 0),
) -> EntryHubCtx:
    """Construct an isolated ``EntryHubCtx`` backed by real locale catalogs."""
    entry = make_growbox_entry(
        name="Test Tent",
        entry_id=entry_id,
        options=dict(options) if options is not None else {},
    )
    return EntryHubCtx(
        hass=hass,
        entity_reg=er.async_get(hass),
        lang=lang,
        hub=t_section(lang, "settings_hub"),
        en_hub=t_section("en", "settings_hub"),
        entry=cast(KrautControlConfigEntry, entry),
        reg_by_uid=reg_by_uid if reg_by_uid is not None else {},
        active_limits=active_limits if active_limits is not None else {},
        shared_room_tents={},
        now_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
        local_now=local_now,
    )


def test_cached_description_indexes_are_complete_and_immutable() -> None:
    """``num_by_key`` and ``switch_by_key`` expose immutable mappings covering all descriptions."""
    nums = num_by_key()
    switches = switch_by_key()
    assert isinstance(nums, MappingProxyType)
    assert isinstance(switches, MappingProxyType)
    assert set(nums) == {d.key for d in (*NUMBER_DESCRIPTIONS, *LUNG_ROOM_NUMBER_DESCRIPTIONS)}
    assert set(switches) == {d.key for d in (*SWITCH_DESCRIPTIONS, *LUNG_ROOM_SWITCH_DESCRIPTIONS)}
    assert num_by_key() is nums
    assert switch_by_key() is switches


def test_read_entity_id_list_normalizes_deduplicates_and_rejects_invalid_containers() -> None:
    """Normalize strings/sequences, deduplicate case-insensitively, and ignore non-sequences."""
    assert read_entity_id_list("  sensor.temp_1  ") == ["sensor.temp_1"]
    assert read_entity_id_list("   ") == []
    assert read_entity_id_list("") == []
    assert read_entity_id_list(
        ["sensor.a", "  sensor.A  ", "", "   ", None, 42, True, "sensor.b"]
    ) == ["sensor.a", "sensor.b"]
    assert read_entity_id_list(("sensor.x", "sensor.y")) == ["sensor.x", "sensor.y"]
    assert read_entity_id_list(UserList([" sensor.c ", "sensor.c", 1, "sensor.d"])) == [
        "sensor.c",
        "sensor.d",
    ]
    non_sequences: tuple[object, ...] = (
        None,
        123,
        True,
        b"sensor.a",
        bytearray(b"sensor.a"),
        memoryview(b"abc"),
        {},
    )
    for non_seq in non_sequences:
        assert read_entity_id_list(non_seq) == []


def test_fmt_hhmm_str_fmt_bool_format_entity_list_and_quiet_window_hint(
    hass: HomeAssistant,
) -> None:
    """Exercise time, bool, entity-list, and quiet-window formatting helpers."""
    en_hub = t_section("en", "settings_hub")
    de_hub = t_section("de", "settings_hub")

    assert fmt_hhmm_str("21:30:45", "22:00:00") == "21:30"
    assert fmt_hhmm_str(time(6, 5), "22:00:00") == "06:05"
    assert fmt_hhmm_str("invalid", "22:00:00") == "22:00"
    assert fmt_hhmm_str("0١:0٢", "22:00:00") == "22:00"
    assert fmt_hhmm_str("22:30\n", "07:15:00") == "07:15"
    assert fmt_hhmm_str(None, "07:15:00") == "07:15"

    assert fmt_bool(True, en_hub) == "On"
    assert fmt_bool(False, en_hub) == "Off"
    assert fmt_bool(True, de_hub) == de_hub["values"]["on"]
    assert fmt_bool(False, {"values": {"on": "Yes", "off": "No"}}) == "No"

    hass.states.async_set("sensor.canopy_t", "24.0", {"friendly_name": "Canopy Temp"})
    assert format_entity_list(hass, [], en_hub) == en_hub["values"]["not_set"]
    assert format_entity_list(hass, ["", "   "], en_hub) == en_hub["values"]["not_set"]
    assert format_entity_list(hass, ["sensor.canopy_t", "  ", "sensor.canopy_t"], en_hub) == (
        "Canopy Temp"
    )
    assert format_entity_list(hass, ["sensor.canopy_t", "sensor.raw_h"], en_hub) == (
        "Canopy Temp, sensor.raw_h"
    )
    # Bare str passed to Sequence[str] does not split into single characters.
    assert format_entity_list(hass, "sensor.canopy_t", en_hub) == "Canopy Temp"

    assert quiet_window_hint(False, time(22, 0), time(7, 0), time(23, 0), en_hub) == (None, None)
    active_hint, active_tone = quiet_window_hint(
        True, time(22, 0), time(7, 0), time(23, 30), en_hub
    )
    assert active_tone == "warn"
    assert active_hint is not None and "07:00" in active_hint

    armed_hint, armed_tone = quiet_window_hint(True, time(22, 0), time(7, 0), time(12, 0), en_hub)
    assert armed_tone == "ok"
    assert armed_hint is not None and "22:00" in armed_hint


def test_build_option_control_handles_all_types_and_corrupt_inputs() -> None:
    """Validate option-control coercion, clamping, -0.0 normalization, and schema parity."""
    en_hub = t_section("en", "settings_hub")

    # Non-scalar and lung-room specs return None.
    assert build_option_control("temp_sensors", "x", hub=en_hub) is None
    assert build_option_control("lung_room_max_rh", 60.0, hub=en_hub) is None

    # Global bool + strict bool rejection of non-bool values.
    glob_ctrl = build_option_control("register_sidebar_dashboard", False, hub=en_hub)
    assert glob_ctrl is not None
    _assert_json_clean_option_control(glob_ctrl, label="global_bool")
    assert glob_ctrl["scope"] == "global"
    assert glob_ctrl["raw_value"] is False
    assert glob_ctrl["default_value"] is True

    corrupt_bool = build_option_control("propagation_dome_used", "false", hub=en_hub)
    assert corrupt_bool is not None
    _assert_json_clean_option_control(corrupt_bool, label="corrupt_bool")
    assert corrupt_bool["scope"] == "growbox"
    assert corrupt_bool["raw_value"] is False

    # Time setting handles valid strings, time objects, and invalid/Unicode fallbacks.
    time_ok = build_option_control("quiet_hours_start", "21:45:30", hub=en_hub)
    assert time_ok is not None
    _assert_json_clean_option_control(time_ok, label="time_ok")
    assert time_ok["raw_value"] == "21:45"
    assert time_ok["default_value"] == "22:00"

    time_bad = build_option_control("quiet_hours_start", "25:99", hub=en_hub)
    assert time_bad is not None and time_bad["raw_value"] == "22:00"
    time_obj = build_option_control("quiet_hours_start", time(20, 15), hub=en_hub)
    assert time_obj is not None and time_obj["raw_value"] == "20:15"

    # Integer select (camera_snapshots_per_day) validates digits/ints/whole floats and rejects junk.
    for valid_raw, expected in (
        (0, "0"),
        (2, "2"),
        (4.0, "4"),
        (-0.0, "0"),
        ("04", "4"),
        (" 00 ", "0"),
        (" 2 ", "2"),
    ):
        snap_ctrl = build_option_control("camera_snapshots_per_day", valid_raw, hub=en_hub)
        assert snap_ctrl is not None
        _assert_json_clean_option_control(snap_ctrl, label=f"snap_{valid_raw!r}")
        assert snap_ctrl["raw_value"] == expected
        assert snap_ctrl["default_value"] == str(DEFAULT_CAMERA_SNAPSHOTS_PER_DAY)
        assert snap_ctrl["options"][0] == {"value": "0", "label": "Off"}
        assert snap_ctrl["options"][-1] == {"value": "4", "label": "4 / day"}

    for bad_snap in (
        True,
        False,
        None,
        float("nan"),
        float("inf"),
        2.5,
        99,
        10**5000,
        "bad",
        "4\n",
        "٢",
        "99",
        "1" * 5000,
    ):
        snap_bad = build_option_control("camera_snapshots_per_day", bad_snap, hub=en_hub)
        assert snap_bad is not None
        assert snap_bad["raw_value"] == str(DEFAULT_CAMERA_SNAPSHOTS_PER_DAY)

    # String select normalizes StrEnum, falls back on invalid/non-str, handles missing enum map.
    sel_enum = build_option_control("fusion_strategy", FusionStrategy.WORST_CASE, hub=en_hub)
    assert sel_enum is not None
    _assert_json_clean_option_control(sel_enum, label="sel_enum")
    assert sel_enum["raw_value"] == "worst_case"
    assert type(sel_enum["raw_value"]) is str

    sel_bad = build_option_control("fusion_strategy", 123, hub=en_hub)
    assert sel_bad is not None and sel_bad["raw_value"] == "average"

    minimal_hub: dict[str, object] = {"enums": {}, "values": en_hub["values"]}
    sel_fallback_labels = build_option_control("fusion_strategy", "median", hub=minimal_hub)
    assert sel_fallback_labels is not None
    assert sel_fallback_labels["raw_value"] == "average"
    assert sel_fallback_labels["options"][0] == {"value": "average", "label": "average"}

    # Number control clamps out-of-range, normalizes -0.0, rejects NaN/Inf/bool, resolves units.
    num_neg_zero = build_option_control(
        "electricity_price_per_kwh", -0.0, hub=en_hub, unit_override="  USD/kWh  "
    )
    assert num_neg_zero is not None
    _assert_json_clean_option_control(num_neg_zero, label="num_neg_zero")
    assert num_neg_zero["raw_value"] == 0.0
    assert math.copysign(1.0, float(num_neg_zero["raw_value"])) == 1.0
    assert num_neg_zero["unit"] == "USD/kWh"

    num_hi = build_option_control("electricity_price_per_kwh", 99.0, hub=en_hub)
    assert num_hi is not None and num_hi["raw_value"] == 5.0
    assert "unit" not in num_hi

    num_lo = build_option_control("autoflower_hours_on", 2.0, hub=en_hub, unit_override="   ")
    assert num_lo is not None and num_lo["raw_value"] == 12.0 and num_lo["unit"] == "h"

    for bad_num in (float("nan"), float("inf"), float("-inf"), True, False, "bad", None, 10**400):
        num_bad = build_option_control("electricity_price_per_kwh", bad_num, hub=en_hub)
        assert num_bad is not None
        _assert_json_clean_option_control(num_bad, label=f"num_bad_{bad_num!r}")
        assert num_bad["raw_value"] == pytest.approx(DEFAULT_ELECTRICITY_PRICE_PER_KWH)

    # Int control clamps and preserves strict int type.
    int_clamped = build_option_control("manual_hold_minutes", 999.0, hub=en_hub)
    assert int_clamped is not None
    _assert_json_clean_option_control(int_clamped, label="int_clamped")
    assert int_clamped["raw_value"] == 240 and type(int_clamped["raw_value"]) is int

    int_zero = build_option_control("manual_hold_minutes", -0.0, hub=en_hub)
    assert int_zero is not None
    assert int_zero["raw_value"] == 0 and type(int_zero["raw_value"]) is int

    int_bad = build_option_control("manual_hold_minutes", True, hub=en_hub)
    assert int_bad is not None
    assert int_bad["raw_value"] == 30 and type(int_bad["raw_value"]) is int


def test_make_row_and_finalize_group_cover_all_metadata_and_reset_branches(
    hass: HomeAssistant,
) -> None:
    """Exercise global/entry rows, active limits, whitespace trimming, can_reset, and groups."""
    en_hub = t_section("en", "settings_hub")
    de_hub = t_section("de", "settings_hub")

    # 1. Global row (ctx=None) with option_control -> can_reset=True when modified.
    opt_ctrl = build_option_control("register_sidebar_dashboard", False, hub=de_hub)
    global_row = make_row(
        None,
        hub=de_hub,
        en_hub=en_hub,
        key="register_sidebar_dashboard",
        value_display="Aus",
        default_display="Ein",
        is_modified=True,
        option_control=opt_ctrl,
        label_override="   ",
        description_override="   ",
        row_id="   ",
        sub_block_id="   ",
        sub_block_label="   ",
    )
    _assert_json_clean_row(global_row, label="global_row")
    assert global_row["id"] == "global:register_sidebar_dashboard"
    assert global_row["entry_id"] == "global"
    assert global_row["can_reset"] is True
    assert global_row["label"] == de_hub["items"]["register_sidebar_dashboard"]["label"]
    assert "sub_block_id" not in global_row
    assert "sub_block_label" not in global_row
    assert "unit" not in global_row

    # 2. Entry row picking up active_limits when effective_hint is blank, plus overrides.
    ctx = _make_ctx(
        hass,
        active_limits={
            "max_exhaust_speed": ("Capped at 70%", "warn"),
            "min_exhaust_speed": ("   ", "warn"),
        },
    )
    enabled_ctrl: SettingsEntityControl = {
        "entity_id": "number.tent_max_exhaust",
        "domain": "number",
        "disabled_in_registry": False,
        "default_value": 100.0,
    }
    limited_row = make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="max_exhaust_speed",
        value_display="70%",
        default_display="100%",
        is_modified=True,
        effective_hint="   ",
        inactive_group="manual_targets",
        entity_control=enabled_ctrl,
        extra_keywords="  extra_kw  ",
        row_id="  custom:row  ",
        label_override="  Custom Label  ",
        description_override="  Custom Desc  ",
        sub_block_id="  blk-1  ",
        sub_block_label="  Block One  ",
    )
    _assert_json_clean_row(limited_row, label="limited_row")
    assert limited_row["id"] == "custom:row"
    assert limited_row["label"] == "Custom Label"
    assert limited_row["description"] == "Custom Desc"
    assert limited_row["unit"] == "%"
    assert limited_row["is_active_limit"] is True
    assert limited_row["effective_hint"] == "Capped at 70%"
    assert limited_row["effective_tone"] == "warn"
    assert limited_row["inactive_group"] == "manual_targets"
    assert limited_row["can_reset"] is True
    assert limited_row["sub_block_id"] == "blk-1"
    assert limited_row["sub_block_label"] == "Block One"
    assert "number.tent_max_exhaust" in limited_row["keywords"]
    assert "Block One" in limited_row["keywords"]
    assert "extra_kw" in limited_row["keywords"]

    # 3. Blank active-limit text is ignored; disabled entity suppresses can_reset.
    disabled_ctrl: SettingsEntityControl = {
        "entity_id": "number.tent_min_exhaust",
        "domain": "number",
        "disabled_in_registry": True,
        "default_value": 20.0,
    }
    blank_limit_row = make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="min_exhaust_speed",
        value_display="30%",
        default_display="   ",
        is_modified=True,
        entity_control=disabled_ctrl,
    )
    _assert_json_clean_row(blank_limit_row, label="blank_limit_row")
    assert "effective_hint" not in blank_limit_row
    assert "is_active_limit" not in blank_limit_row
    assert "default_display" not in blank_limit_row
    assert blank_limit_row["can_reset"] is False

    # 4. Explicit hint without tone defaults effective_tone to "info"; unmodified cannot reset.
    explicit_row = make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="max_exhaust_speed",
        value_display="100%",
        is_modified=False,
        effective_hint="  Explicit guidance  ",
        entity_control=enabled_ctrl,
    )
    _assert_json_clean_row(explicit_row, label="explicit_row")
    assert explicit_row["effective_hint"] == "Explicit guidance"
    assert explicit_row["effective_tone"] == "info"
    assert "is_active_limit" not in explicit_row
    assert explicit_row["can_reset"] is False

    # 5. finalize_group: configured, room_key, shared_tents, unconfigured add_hint, blank filters.
    lr_spec = next(spec for spec in GROWBOX_GROUP_SPECS if spec.key == "lung_room")
    rows_input = [limited_row, explicit_row]
    grp_conf = finalize_group(
        lr_spec,
        hub=en_hub,
        configured=True,
        rows=rows_input,
        add_hint_key="lung_room",
        room_key="  room-1  ",
        shared_tents=["Tent A", "  ", "Tent B"],
    )
    assert_matches_typeddict(grp_conf, SettingsGroupPayload, label="grp_conf")
    json.dumps(grp_conf, allow_nan=False)
    assert grp_conf["modified_count"] == 1
    assert grp_conf["room_key"] == "room-1"
    assert grp_conf["shared_tents"] == ["Tent A", "Tent B"]
    assert "add_hint" not in grp_conf
    rows_input.clear()
    assert len(grp_conf["rows"]) == 2

    grp_unconf = finalize_group(
        lr_spec,
        hub=en_hub,
        configured=False,
        rows=[],
        add_hint_key="lung_room",
        room_key="   ",
        shared_tents=["   "],
    )
    assert_matches_typeddict(grp_unconf, SettingsGroupPayload, label="grp_unconf")
    assert grp_unconf["add_hint"] == en_hub["add_hints"]["lung_room"]
    assert "room_key" not in grp_unconf
    assert "shared_tents" not in grp_unconf

    grp_no_hint = finalize_group(
        GLOBAL_GROUP_SPEC,
        hub=en_hub,
        configured=False,
        rows=[],
        add_hint_key="   ",
    )
    assert_matches_typeddict(grp_no_hint, SettingsGroupPayload, label="grp_no_hint")
    assert "add_hint" not in grp_no_hint


def test_build_catalog_scalar_row_currency_clamping_and_errors(hass: HomeAssistant) -> None:
    """Verify scalar option rows, currency resolution, corrupt-value sanitization, and errors."""
    hass.config.currency = "  USD  "
    ctx = _make_ctx(
        hass,
        options={
            CONF_ELECTRICITY_PRICE_PER_KWH: -0.0,
            CONF_PROPAGATION_DOME_USED: "false",
            CONF_MANUAL_HOLD_MINUTES: 999,
            CONF_QUIET_HOURS_START: "bad-time",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: True,
            CONF_FUSION_STRATEGY: "invalid_mode",
        },
    )

    # -0.0 normalized to +0.0, currency trimmed to USD.
    price_row = build_catalog_scalar_row(ctx, "electricity_price_per_kwh")
    _assert_json_clean_row(price_row, label="price_row")
    assert price_row["value_display"] == "0.00 USD/kWh"
    assert price_row["is_modified"] is True
    assert price_row["option_control"] is not None
    assert price_row["option_control"]["unit"] == "USD/kWh"
    assert price_row["option_control"]["raw_value"] == 0.0
    assert math.copysign(1.0, float(price_row["option_control"]["raw_value"])) == 1.0

    # Strict bool rejects string "false" -> falls back to default False (unmodified).
    dome_row = build_catalog_scalar_row(ctx, "propagation_dome_used")
    _assert_json_clean_row(dome_row, label="dome_row")
    assert dome_row["is_modified"] is False
    assert dome_row["option_control"] is not None
    assert dome_row["option_control"]["raw_value"] is False

    # Out-of-range int clamped to max (240) consistently across display and option_control.
    hold_row = build_catalog_scalar_row(ctx, "manual_hold_minutes")
    _assert_json_clean_row(hold_row, label="hold_row")
    assert hold_row["is_modified"] is True
    assert hold_row["option_control"] is not None
    assert hold_row["option_control"]["raw_value"] == 240
    assert "240" in hold_row["value_display"]

    # Invalid time, bool for int-select, and invalid string-select fall back cleanly to default.
    for key in ("quiet_hours_start", "camera_snapshots_per_day", "fusion_strategy"):
        row = build_catalog_scalar_row(ctx, key)
        _assert_json_clean_row(row, label=f"fallback_{key}")
        assert row["is_modified"] is False

    # Blank hass.config.currency falls back to EUR; source_mapping & explicit unit_override work.
    hass.config.currency = "   "
    override_row = build_catalog_scalar_row(
        ctx,
        "electricity_price_per_kwh",
        source_mapping={CONF_ELECTRICITY_PRICE_PER_KWH: float("nan")},
        unit_override="CHF/kWh",
        effective_hint="Tariff estimate",
        effective_tone="ok",
    )
    _assert_json_clean_row(override_row, label="override_row")
    assert override_row["is_modified"] is False
    assert override_row["value_display"] == f"{DEFAULT_ELECTRICITY_PRICE_PER_KWH:.2f} EUR/kWh"
    assert override_row["option_control"] is not None
    assert override_row["option_control"]["unit"] == "CHF/kWh"
    assert override_row["effective_hint"] == "Tariff estimate"
    assert override_row["effective_tone"] == "ok"

    # Lung-room scalar setting builds cleanly with option_control omitted.
    lr_row = build_catalog_scalar_row(
        ctx,
        "lung_room_max_rh",
        source_mapping={CONF_MAX_ROOM_RH_PCT: 60.0},
    )
    _assert_json_clean_row(lr_row, label="lr_scalar_row")
    assert "option_control" not in lr_row
    assert lr_row["can_reset"] is False

    # Non-scalar setting raises KeyError cleanly (no assert).
    with pytest.raises(KeyError):
        build_catalog_scalar_row(ctx, "temp_sensors")


def test_resolve_number_and_switch_controls_cover_registry_states(hass: HomeAssistant) -> None:
    """Verify enabled, disabled, missing, blank-entity, and blank-subentry registry cases."""
    uid_num_ok = entity_unique_id("entry-1", "day_temp_offset")
    uid_num_dis = entity_unique_id("entry-1", "lung_room_max_rh", subentry_id="sub-1")
    uid_num_blank = entity_unique_id("entry-1", "night_temp_offset")
    uid_sw_ok = entity_unique_id("entry-1", "quiet_hours_enabled")
    uid_sw_dis = entity_unique_id("entry-1", "lung_room_quiet_hours_enabled", subentry_id="sub-1")

    ctx = _make_ctx(
        hass,
        reg_by_uid={
            uid_num_ok: _make_reg_entry("number.tent_day_offset"),
            uid_num_dis: _make_reg_entry(
                "number.room_max_rh",
                disabled_by=er.RegistryEntryDisabler.INTEGRATION,
            ),
            uid_num_blank: _make_reg_entry("   "),
            uid_sw_ok: _make_reg_entry("switch.tent_quiet"),
            uid_sw_dis: _make_reg_entry(
                "switch.room_quiet",
                disabled_by=er.RegistryEntryDisabler.USER,
            ),
        },
    )

    num_ctrl, num_hint = resolve_number_control(ctx, "day_temp_offset")
    assert num_ctrl is not None and num_hint is None
    _assert_json_clean_entity_control(num_ctrl, label="num_ctrl_ok")
    assert num_ctrl["entity_id"] == "number.tent_day_offset"
    assert num_ctrl["min"] == -5.0
    assert num_ctrl["max"] == 5.0
    assert num_ctrl["step"] == 0.5
    assert num_ctrl["default_value"] == 0.0
    assert num_ctrl["disabled_in_registry"] is False

    lr_num_ctrl, lr_num_hint = resolve_number_control(ctx, "lung_room_max_rh", subentry_id="sub-1")
    assert lr_num_ctrl is not None and lr_num_hint is not None
    _assert_json_clean_entity_control(lr_num_ctrl, label="lr_num_ctrl_dis")
    assert lr_num_ctrl["disabled_in_registry"] is True

    # Missing entity, blank subentry_id, and blank registry entity_id all return (None, None).
    assert resolve_number_control(ctx, "vpd_offset") == (None, None)
    assert resolve_number_control(ctx, "lung_room_max_rh", subentry_id="   ") == (None, None)
    assert resolve_number_control(ctx, "night_temp_offset") == (None, None)

    sw_ctrl, sw_hint = resolve_switch_control(ctx, "quiet_hours_enabled")
    assert sw_ctrl is not None and sw_hint is None
    _assert_json_clean_entity_control(sw_ctrl, label="sw_ctrl_ok")
    assert sw_ctrl["entity_id"] == "switch.tent_quiet"
    assert sw_ctrl["default_value"] is False
    assert sw_ctrl["disabled_in_registry"] is False

    lr_sw_ctrl, lr_sw_hint = resolve_switch_control(
        ctx, "lung_room_quiet_hours_enabled", subentry_id="sub-1"
    )
    assert lr_sw_ctrl is not None and lr_sw_hint is not None
    _assert_json_clean_entity_control(lr_sw_ctrl, label="lr_sw_ctrl_dis")
    assert lr_sw_ctrl["disabled_in_registry"] is True

    assert resolve_switch_control(ctx, "auto_tending_enabled") == (None, None)
    assert resolve_switch_control(ctx, "lung_room_quiet_hours_enabled", subentry_id="  ") == (
        None,
        None,
    )


def test_build_live_number_row_clamps_normalizes_neg_zero_and_handles_corrupt_values(
    hass: HomeAssistant,
) -> None:
    """Clamp bounds, normalize -0.0, reject NaN/Inf/bool, and respect hint precedence."""
    uid_off = entity_unique_id("entry-1", "day_temp_offset")
    uid_exh = entity_unique_id("entry-1", "max_exhaust_speed")
    ctx = _make_ctx(
        hass,
        reg_by_uid={
            uid_off: _make_reg_entry(
                "number.tent_day_offset",
                disabled_by=er.RegistryEntryDisabler.USER,
            ),
            uid_exh: _make_reg_entry("number.tent_max_exhaust"),
        },
    )

    # -0.0 normalizes to +0.0 (no minus sign, unmodified) and picks up disabled hint.
    neg_zero_row = build_live_number_row(
        ctx,
        "day_temp_offset",
        source_mapping={OPT_DAY_TEMP_OFFSET_C: -0.0},
        decimals=1,
        effective_hint="   ",
    )
    _assert_json_clean_row(neg_zero_row, label="live_num_neg_zero")
    assert neg_zero_row["value_display"] == "0.0 °C"
    assert neg_zero_row["is_modified"] is False
    assert neg_zero_row["effective_hint"] == ctx.hub["hints"]["entity_disabled_default"]
    assert neg_zero_row["effective_tone"] == "info"

    # Above max clamps back to max (100.0 == default) -> unmodified; below min clamps to min (20.0).
    clamped_hi = build_live_number_row(
        ctx,
        "max_exhaust_speed",
        source_mapping={OPT_MAX_EXHAUST_PCT: 250.0},
        decimals=0,
    )
    _assert_json_clean_row(clamped_hi, label="live_num_clamped_hi")
    assert clamped_hi["value_display"] == "100%"
    assert clamped_hi["is_modified"] is False

    clamped_lo = build_live_number_row(
        ctx,
        "max_exhaust_speed",
        source_mapping={OPT_MAX_EXHAUST_PCT: -10.0},
        decimals=0,
        effective_hint="Custom cap hint",
        effective_tone="warn",
    )
    _assert_json_clean_row(clamped_lo, label="live_num_clamped_lo")
    assert clamped_lo["value_display"] == "20%"
    assert clamped_lo["is_modified"] is True
    assert clamped_lo["can_reset"] is True
    assert clamped_lo["effective_hint"] == "Custom cap hint"
    assert clamped_lo["effective_tone"] == "warn"

    # Non-finite, bool, invalid string, None, and huge int fall back cleanly to default.
    for bad_val in (float("nan"), float("inf"), float("-inf"), True, False, "bad", None, 10**400):
        row = build_live_number_row(
            ctx,
            "max_exhaust_speed",
            source_mapping={OPT_MAX_EXHAUST_PCT: bad_val},
            decimals=0,
        )
        _assert_json_clean_row(row, label=f"live_num_bad_{bad_val!r}")
        assert row["value_display"] == "100%"
        assert row["is_modified"] is False

    # Explicit hint overrides disabled hint on disabled entity (matching manual_night_temp_drop).
    override_hint_row = build_live_number_row(
        ctx,
        "day_temp_offset",
        source_mapping={OPT_DAY_TEMP_OFFSET_C: 2.5},
        effective_hint="Overridden by manual mode",
        effective_tone="info",
    )
    _assert_json_clean_row(override_hint_row, label="live_num_override_hint")
    assert override_hint_row["effective_hint"] == "Overridden by manual mode"
    assert override_hint_row["can_reset"] is False

    # Synthetic unbounded description exercises optional-None bounds in _clamp_to_bounds & _opt_finite_float.
    unbounded_desc = KrautControlNumberDescription(
        key="day_temp_offset",
        option_key=OPT_DAY_TEMP_OFFSET_C,
        default_value=-0.0,
        native_min_value=None,
        native_max_value=None,
        native_step=None,
        mode=NumberMode.BOX,
    )
    with patch(
        "custom_components.kraut_control.frontend.widgets.settings.rows_live.num_by_key",
        return_value={"day_temp_offset": unbounded_desc},
    ):
        unbounded_row = build_live_number_row(
            ctx,
            "day_temp_offset",
            source_mapping={OPT_DAY_TEMP_OFFSET_C: -0.0},
        )
    _assert_json_clean_row(unbounded_row, label="live_num_unbounded")
    assert unbounded_row["value_display"] == "0.0 °C"
    assert unbounded_row["entity_control"] is not None
    assert unbounded_row["entity_control"]["min"] is None
    assert unbounded_row["entity_control"]["max"] is None
    assert unbounded_row["entity_control"]["step"] is None
    assert unbounded_row["entity_control"]["default_value"] == 0.0
    assert math.copysign(1.0, float(unbounded_row["entity_control"]["default_value"])) == 1.0


def test_build_live_switch_row_enforces_strict_bool_and_registry_hints(
    hass: HomeAssistant,
) -> None:
    """Reject truthy/falsy non-bool values and verify registry-disabled vs explicit hints."""
    uid_dim = entity_unique_id("entry-1", "inspection_dim_enabled")
    uid_quiet = entity_unique_id("entry-1", "quiet_hours_enabled")
    uid_lr_quiet = entity_unique_id("entry-1", "lung_room_quiet_hours_enabled", subentry_id="sub-1")
    ctx = _make_ctx(
        hass,
        options={
            OPT_INSPECTION_DIM_ENABLED: None,
            CONF_QUIET_HOURS_ENABLED: "false",
        },
        reg_by_uid={
            uid_dim: _make_reg_entry("switch.tent_dim"),
            uid_quiet: _make_reg_entry(
                "switch.tent_quiet",
                disabled_by=er.RegistryEntryDisabler.USER,
            ),
            uid_lr_quiet: _make_reg_entry("switch.room_quiet"),
        },
    )

    # default=True must stay True when stored value is None, 0, or "" (strict bool).
    falsy_non_bools: tuple[object, ...] = (None, 0, "", [], {})
    for non_bool_falsy in falsy_non_bools:
        dim_row = build_live_switch_row(
            ctx,
            "inspection_dim_enabled",
            source_mapping={OPT_INSPECTION_DIM_ENABLED: non_bool_falsy},
        )
        _assert_json_clean_row(dim_row, label=f"switch_dim_{non_bool_falsy!r}")
        assert dim_row["value_display"] == "On"
        assert dim_row["is_modified"] is False

    # default=False must stay False when stored value is "false", "0", 1, or ["x"].
    for non_bool_truthy in ("false", "0", 1, ["x"], {"k": 1}):
        quiet_row = build_live_switch_row(
            ctx,
            "quiet_hours_enabled",
            source_mapping={CONF_QUIET_HOURS_ENABLED: non_bool_truthy},
        )
        _assert_json_clean_row(quiet_row, label=f"switch_quiet_{non_bool_truthy!r}")
        assert quiet_row["value_display"] == "Off"
        assert quiet_row["is_modified"] is False
        assert quiet_row["effective_hint"] == ctx.hub["hints"]["entity_disabled_default"]
        assert quiet_row["effective_tone"] == "info"

    # Real bool values flip state and respect subentry_id & explicit hint.
    dim_off = build_live_switch_row(
        ctx,
        "inspection_dim_enabled",
        source_mapping={OPT_INSPECTION_DIM_ENABLED: False},
    )
    assert dim_off["value_display"] == "Off"
    assert dim_off["is_modified"] is True
    assert dim_off["can_reset"] is True

    lr_on = build_live_switch_row(
        ctx,
        "lung_room_quiet_hours_enabled",
        source_mapping={CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True},
        subentry_id="sub-1",
        effective_hint="Active now until 07:00",
        effective_tone="warn",
        sub_block_id="sub-1",
        sub_block_label="Grow Room",
    )
    _assert_json_clean_row(lr_on, label="switch_lr_on")
    assert lr_on["value_display"] == "On"
    assert lr_on["is_modified"] is True
    assert lr_on["can_reset"] is True
    assert lr_on["effective_hint"] == "Active now until 07:00"
    assert lr_on["effective_tone"] == "warn"
    assert lr_on["sub_block_id"] == "sub-1"
    assert lr_on["sub_block_label"] == "Grow Room"


def test_build_live_select_row_sanitizes_options_enums_and_registry_state(
    hass: HomeAssistant,
) -> None:
    """Validate StrEnum/non-string handling, option dedup, disabled precedence, and fallback."""
    uid_light = entity_unique_id("entry-1", "light_intensity_mode")
    uid_manual = entity_unique_id("entry-1", "manual_target_mode")
    ctx = _make_ctx(
        hass,
        options={
            OPT_LIGHT_INTENSITY_MODE: LightIntensityMode.PHASE_PRESET,
            OPT_MANUAL_TARGET_MODE: 10**5000,
        },
        reg_by_uid={
            uid_light: _make_reg_entry("select.tent_light_mode"),
            uid_manual: _make_reg_entry(
                "select.tent_manual_mode",
                disabled_by=er.RegistryEntryDisabler.USER,
            ),
        },
    )

    # StrEnum stored value resolves cleanly to plain str; options deduplicated & blank-filtered.
    row_light, val_light = build_live_select_row(
        ctx,
        "light_intensity_mode",
        option_key=OPT_LIGHT_INTENSITY_MODE,
        default_value=f"  {LightIntensityMode.MANUAL_PERCENT.value}  ",
        available_options=[
            "manual_percent",
            "  ",
            "phase_preset",
            "phase_preset",
        ],
        enum_section="   ",
    )
    _assert_json_clean_row(row_light, label="select_light")
    assert val_light == "phase_preset" and type(val_light) is str
    assert row_light["is_modified"] is True
    assert row_light["can_reset"] is True
    assert row_light["entity_control"] is not None
    assert [opt["value"] for opt in row_light["entity_control"]["options"]] == [
        "manual_percent",
        "phase_preset",
    ]

    # Huge int stored value does not trigger int_max_str_digits; disabled hint overrides effective_hint.
    row_manual, val_manual = build_live_select_row(
        ctx,
        "manual_target_mode",
        option_key=OPT_MANUAL_TARGET_MODE,
        default_value=ManualTargetMode.TEMP_VPD.value,
        available_options=[m.value for m in ManualTargetMode],
        effective_hint="Active only in Manual mode",
        effective_tone="warn",
        inactive_group="manual_targets",
    )
    _assert_json_clean_row(row_manual, label="select_manual_disabled")
    assert val_manual == ManualTargetMode.TEMP_VPD.value
    assert row_manual["is_modified"] is False
    assert row_manual["effective_hint"] == ctx.hub["hints"]["entity_disabled_default"]
    assert row_manual["effective_tone"] == "info"
    assert row_manual["entity_control"] is not None
    assert row_manual["entity_control"]["disabled_in_registry"] is True

    # Missing registry entity omits entity_control and keeps explicit effective_hint; unknown enum_section falls back.
    ctx_missing = _make_ctx(
        hass,
        options={OPT_MANUAL_TARGET_MODE: ManualTargetMode.TEMP_RH.value},
    )
    row_missing, val_missing = build_live_select_row(
        ctx_missing,
        "manual_target_mode",
        option_key=OPT_MANUAL_TARGET_MODE,
        default_value=ManualTargetMode.TEMP_VPD.value,
        available_options=[m.value for m in ManualTargetMode],
        enum_section="nonexistent_enum_section",
        effective_hint="Only in manual mode",
        effective_tone="ok",
    )
    _assert_json_clean_row(row_missing, label="select_missing_reg")
    assert val_missing == ManualTargetMode.TEMP_RH.value
    assert row_missing["value_display"] == ManualTargetMode.TEMP_RH.value
    assert "entity_control" not in row_missing
    assert row_missing["can_reset"] is False
    assert row_missing["effective_hint"] == "Only in manual mode"
    assert row_missing["effective_tone"] == "ok"


def test_build_entity_ref_row_handles_single_blank_and_sequence_entity_ids(
    hass: HomeAssistant,
) -> None:
    """Format single/sequence entity IDs uniformly and display localized unset on blank input."""
    hass.states.async_set("sensor.ir_leaf", "22.5", {"friendly_name": "IR Leaf Probe"})
    ctx = _make_ctx(hass)

    single_row = build_entity_ref_row(
        ctx,
        "ir_leaf_temp_sensor",
        "  sensor.ir_leaf  ",
        is_modified=True,
        row_id="custom:ir",
        label_override="Leaf IR",
        sub_block_id="blk-ir",
        sub_block_label="Canopy",
    )
    _assert_json_clean_row(single_row, label="entity_ref_single")
    assert single_row["value_display"] == "IR Leaf Probe"
    assert "sensor.ir_leaf" in single_row["keywords"]
    assert single_row["id"] == "custom:ir"
    assert single_row["label"] == "Leaf IR"
    assert single_row["can_reset"] is False

    blank_row = build_entity_ref_row(ctx, "ir_leaf_temp_sensor", "   ", is_modified=False)
    _assert_json_clean_row(blank_row, label="entity_ref_blank")
    assert blank_row["value_display"] == ctx.hub["values"]["not_set"]

    seq_row = build_entity_ref_row(
        ctx,
        "temp_sensors",
        ["sensor.ir_leaf", " ", "sensor.IR_LEAF", "sensor.t2"],
        is_modified=False,
    )
    _assert_json_clean_row(seq_row, label="entity_ref_seq")
    assert seq_row["value_display"] == "IR Leaf Probe, sensor.t2"
    assert "sensor.ir_leaf sensor.t2" in seq_row["keywords"]
