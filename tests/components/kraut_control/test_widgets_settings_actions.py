"""Focused unit and contract tests for Settings Hub write, export, and import actions."""

from __future__ import annotations

import asyncio
import json
import math
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from types import MappingProxyType
from typing import cast
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_ROOM_RH_PCT,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_NOMINAL_PPFD_UMOL,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_TARGET_MODE,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import FusionStrategy, OperatingMode
from custom_components.kraut_control.frontend.schemas import (
    SettingsExportPayload,
    SettingsImportResultPayload,
    SettingsUpdateResultPayload,
)
from custom_components.kraut_control.frontend.widgets.settings.actions import (
    async_import_settings_action,
    async_update_setting_action,
    build_export_settings_response,
    format_scalar_value_display,
    read_current_option_scalar,
    resolve_target_entry,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.settings_catalog import (
    EXPORTABLE_SETTING_KEYS,
    SETTING_DEFINITIONS_BY_KEY,
    SETTINGS_EXPORT_SCHEMA_VERSION,
    SettingValidationError,
    get_setting_spec,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _assert_json_safe(payload: object) -> None:
    """Assert payload serializes cleanly to strict JSON without NaN, Inf, or negative zero."""
    encoded = json.dumps(payload, allow_nan=False)
    assert "-0.0" not in encoded


async def _setup_tent(
    hass: HomeAssistant,
    name: str,
    *,
    options: dict[str, object] | None = None,
    with_lung_room: bool = False,
    room_name: str = "Grow Room",
    subentry_id: str = "sub_lr_1",
) -> KrautControlConfigEntry:
    """Create and load a minimal growbox config entry with optional Lung Room subentry."""
    slug = name.lower().replace(" ", "_")
    t_eid = f"sensor.{slug}_t"
    h_eid = f"sensor.{slug}_h"
    hass.states.async_set(t_eid, "24.0")
    hass.states.async_set(h_eid, "55.0")

    subentries: list[dict[str, object]] = []
    if with_lung_room:
        hass.states.async_set("sensor.shared_rt", "21.0")
        hass.states.async_set("sensor.shared_rh", "48.0")
        subentries.append(
            {
                "subentry_id": subentry_id,
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": room_name,
                "unique_id": room_name.lower().replace(" ", "_"),
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: room_name,
                        CONF_ROOM_TEMP_SENSORS: ["sensor.shared_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.shared_rh"],
                    }
                ),
            }
        )

    entry = make_growbox_entry(
        name=name,
        temp_sensors=(t_eid,),
        humidity_sensors=(h_eid,),
        initial_phase="early_veg",
        operating_mode="autopilot",
        options=options or {},
        subentries_data=subentries or None,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return cast(KrautControlConfigEntry, entry)


async def test_resolve_target_entry_precedence_and_unloading(hass: HomeAssistant) -> None:
    """resolve_target_entry handles entry_id, growbox name, defaults, and unloading entries."""
    assert resolve_target_entry(hass) is None

    box_a = await _setup_tent(hass, "Alpha Box")
    box_b = await _setup_tent(hass, "Beta Box")

    # Default resolves first loaded entry; whitespace entry_id falls through cleanly.
    assert resolve_target_entry(hass) is box_a
    assert resolve_target_entry(hass, entry_id="   ", growbox="Beta Box") is box_b
    assert resolve_target_entry(hass, entry_id=box_b.entry_id) is box_b
    assert resolve_target_entry(hass, growbox="beta box") is box_b
    assert resolve_target_entry(hass, entry_id="missing", growbox="Beta Box") is None

    # Unloading entry is excluded from resolution.
    box_b.runtime_data.coordinator._unloading = True
    try:
        assert resolve_target_entry(hass, entry_id=box_b.entry_id) is None
        assert resolve_target_entry(hass, growbox="Beta Box") is None
    finally:
        box_b.runtime_data.coordinator._unloading = False


def test_read_current_option_scalar_strict_coercion_and_fallbacks() -> None:
    """read_current_option_scalar enforces strict types and normalizes -0.0 without raising."""
    bool_spec = get_setting_spec("propagation_dome_used")
    assert read_current_option_scalar({}, bool_spec) is False
    assert read_current_option_scalar({CONF_PROPAGATION_DOME_USED: True}, bool_spec) is True
    assert read_current_option_scalar({CONF_PROPAGATION_DOME_USED: False}, bool_spec) is False
    corrupt_bools: tuple[object, ...] = ("false", "true", "0", 1, 0, None, [])
    for corrupt_bool in corrupt_bools:
        assert (
            read_current_option_scalar({CONF_PROPAGATION_DOME_USED: corrupt_bool}, bool_spec)
            is False
        )

    time_spec = get_setting_spec("quiet_hours_start")
    assert read_current_option_scalar({CONF_QUIET_HOURS_START: "21:15"}, time_spec) == "21:15:00"
    assert (
        read_current_option_scalar({CONF_QUIET_HOURS_START: " 07:05:30 "}, time_spec) == "07:05:30"
    )
    for bad_time in ("", "   ", "bad", "21:30\n", "0١:0٢", 123, True, None):
        assert (
            read_current_option_scalar({CONF_QUIET_HOURS_START: bad_time}, time_spec) == "22:00:00"
        )

    snap_spec = get_setting_spec("camera_snapshots_per_day")
    for raw_ok, expected in ((0, 0), (4, 4), (2.0, 2), (-0.0, 0), ("4", 4), ("04", 4), (" 1 ", 1)):
        got = read_current_option_scalar({CONF_CAMERA_SNAPSHOTS_PER_DAY: raw_ok}, snap_spec)
        assert got == expected and type(got) is int
    for raw_bad in (
        True,
        False,
        1.6,
        99,
        "99",
        "bad",
        "4\n",
        "٤",
        float("nan"),
        float("inf"),
        10**5000,
        None,
    ):
        assert read_current_option_scalar({CONF_CAMERA_SNAPSHOTS_PER_DAY: raw_bad}, snap_spec) == 0

    str_sel_spec = get_setting_spec("fusion_strategy")
    enum_val = read_current_option_scalar(
        {CONF_FUSION_STRATEGY: FusionStrategy.WORST_CASE}, str_sel_spec
    )
    assert enum_val == "worst_case" and type(enum_val) is str
    for bad_sel in ("unknown", 123, None, True):
        assert read_current_option_scalar({CONF_FUSION_STRATEGY: bad_sel}, str_sel_spec) == (
            "average"
        )

    int_spec = get_setting_spec("tent_door_open_delay_seconds")
    assert read_current_option_scalar({CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 25}, int_spec) == 25
    assert read_current_option_scalar({CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 25.0}, int_spec) == 25
    assert read_current_option_scalar({CONF_TENT_DOOR_OPEN_DELAY_SECONDS: -0.0}, int_spec) == 0
    for bad_int in (True, False, float("nan"), float("inf"), 10**5000, "bad", None):
        got_int = read_current_option_scalar({CONF_TENT_DOOR_OPEN_DELAY_SECONDS: bad_int}, int_spec)
        assert got_int == int(int_spec.default) and type(got_int) is int

    num_spec = get_setting_spec("day_temp_offset")
    for neg_zero_in in (-0.0, "-0.0"):
        got_zero = read_current_option_scalar({OPT_DAY_TEMP_OFFSET_C: neg_zero_in}, num_spec)
        assert (
            isinstance(got_zero, float) and got_zero == 0.0 and math.copysign(1.0, got_zero) == 1.0
        )
    for bad_num in (True, False, float("nan"), float("inf"), float("-inf"), 10**5000, "bad", None):
        assert read_current_option_scalar({OPT_DAY_TEMP_OFFSET_C: bad_num}, num_spec) == 0.0


def test_format_scalar_value_display_all_types_and_fallbacks() -> None:
    """format_scalar_value_display handles all scalar types, locales, currencies, and fallbacks."""
    en_hub = t_section("en", "settings_hub")
    de_hub = t_section("de", "settings_hub")

    with pytest.raises(KeyError, match="no scalar value_spec"):
        format_scalar_value_display("temp_sensors", "sensor.a", lang="en", hub=en_hub)

    assert format_scalar_value_display("propagation_dome_used", True, lang="en", hub=en_hub) == "On"
    assert (
        format_scalar_value_display("propagation_dome_used", False, lang="en", hub=en_hub) == "Off"
    )
    assert (
        format_scalar_value_display("propagation_dome_used", "true", lang="en", hub=en_hub) == "Off"
    )

    assert format_scalar_value_display("quiet_hours_start", "21:30:00", lang="en", hub=en_hub) == (
        "21:30"
    )
    assert format_scalar_value_display("camera_snapshots_per_day", 0, lang="en", hub=en_hub) == (
        "Off"
    )
    assert "4" in format_scalar_value_display("camera_snapshots_per_day", 4, lang="en", hub=en_hub)
    assert format_scalar_value_display("camera_snapshots_per_day", True, lang="en", hub=en_hub) == (
        "Off"
    )

    assert format_scalar_value_display("fusion_strategy", "average", lang="en", hub=en_hub)
    assert (
        format_scalar_value_display("fusion_strategy", "custom_fallback", lang="en", hub=en_hub)
        == "custom_fallback"
    )

    # Currency formatting falls back to EUR when blank; non-finite / bool values render safely.
    assert "USD/kWh" in format_scalar_value_display(
        "electricity_price_per_kwh", 0.35, lang="en", hub=en_hub, currency="USD"
    )
    assert "EUR/kWh" in format_scalar_value_display(
        "electricity_price_per_kwh", 0.35, lang="en", hub=en_hub, currency="   "
    )
    assert "\u00a0%" in format_scalar_value_display(
        "quiet_max_fan_pct", 45.0, lang="de", hub=de_hub
    )
    assert (
        format_scalar_value_display("quiet_max_fan_pct", float("nan"), lang="en", hub=en_hub) == "—"
    )
    assert format_scalar_value_display("quiet_max_fan_pct", True, lang="en", hub=en_hub) == "—"

    # Missing or malformed hub sections degrade gracefully without KeyError.
    partial_hub: dict[str, object] = {"values": "not_a_mapping", "enums": {"fusion_strategy": 123}}
    assert (
        format_scalar_value_display("propagation_dome_used", True, lang="en", hub=partial_hub) == ""
    )
    assert (
        format_scalar_value_display("fusion_strategy", "average", lang="en", hub=partial_hub)
        == "average"
    )


async def test_update_setting_validation_errors_and_preconditions(hass: HomeAssistant) -> None:
    """async_update_setting_action rejects unknown, non-editable, invalid, and unmet preconditions."""
    with pytest.raises(SettingValidationError) as err_unk:
        await async_update_setting_action(hass, key="nope", value=1)
    assert err_unk.value.code == "unknown_setting"

    with pytest.raises(SettingValidationError) as err_ro:
        await async_update_setting_action(hass, key="temp_sensors", value="sensor.x", language="de")
    assert err_ro.value.code == "not_editable"

    with pytest.raises(SettingValidationError) as err_no_global:
        await async_update_setting_action(hass, key="show_field_guide", value=False, language="de")
    assert err_no_global.value.code == "growbox_not_found"

    with pytest.raises(SettingValidationError) as err_no_box:
        await async_update_setting_action(hass, key="fusion_strategy", value="average")
    assert err_no_box.value.code == "growbox_not_found"

    entry = await _setup_tent(
        hass,
        "Precond Box",
        options={CONF_PPFD_SENSOR: 123},  # non-string corrupt value must not satisfy precondition
    )

    for bad_val in (float("nan"), float("inf"), float("-inf"), True, False, "50"):
        with pytest.raises(SettingValidationError) as err_num:
            await async_update_setting_action(
                hass, entry_id=entry.entry_id, key="quiet_max_fan_pct", value=bad_val
            )
        assert err_num.value.code == "invalid_type"

    with pytest.raises(SettingValidationError) as err_cam:
        await async_update_setting_action(
            hass, entry_id=entry.entry_id, key="camera_snapshots_per_day", value=2, language="de"
        )
    assert err_cam.value.code == "camera_required_for_snapshots"

    # Setting snapshots to 0 is allowed without a configured camera.
    res_zero = await async_update_setting_action(
        hass, entry_id=entry.entry_id, key="camera_snapshots_per_day", value=0
    )
    assert_matches_typeddict(res_zero, SettingsUpdateResultPayload, label="snap_zero")
    assert res_zero["value"] == 0

    with pytest.raises(SettingValidationError) as err_ppfd:
        await async_update_setting_action(
            hass,
            entry_id=entry.entry_id,
            key="light_intensity_mode",
            value="ppfd_target",
            language="de",
        )
    assert err_ppfd.value.code == "ppfd_sensor_required"

    with pytest.raises(SettingValidationError) as err_lr:
        await async_update_setting_action(
            hass, entry_id=entry.entry_id, key="lung_room_max_rh", value=58.0, language="de"
        )
    assert err_lr.value.code == "lung_room_not_configured"


async def test_update_setting_global_scope_sidebar_and_unloading(hass: HomeAssistant) -> None:
    """Global setting updates active loaded boxes only and respects sync_sidebar flag."""
    box_a = await _setup_tent(hass, "Global Box A")
    box_b = await _setup_tent(hass, "Global Box B")
    box_b.runtime_data.coordinator._unloading = True

    try:
        with (
            patch(
                "custom_components.kraut_control.frontend.widgets.settings.actions.async_sync_sidebar_dashboard",
                new_callable=AsyncMock,
            ) as mock_sync,
            patch(
                "custom_components.kraut_control.frontend.widgets.settings.actions.async_notify_frontend_update",
            ) as mock_notify,
        ):
            res = await async_update_setting_action(
                hass, key="register_sidebar_dashboard", value=False
            )
        assert_matches_typeddict(res, SettingsUpdateResultPayload, label="global_update")
        _assert_json_safe(res)
        assert res == {
            "ok": True,
            "entry_id": "global",
            "key": "register_sidebar_dashboard",
            "value": False,
            "reloaded": False,
        }
        assert box_a.options[CONF_REGISTER_SIDEBAR_DASHBOARD] is False
        assert CONF_REGISTER_SIDEBAR_DASHBOARD not in box_b.options
        assert mock_sync.await_count == 1
        mock_notify.assert_called_once_with(hass, topic="config")
    finally:
        box_b.runtime_data.coordinator._unloading = False

    # Patched global setting with sync_sidebar=False skips sidebar dashboard sync.
    orig_defn = SETTING_DEFINITIONS_BY_KEY["show_field_guide"]
    assert orig_defn.value_spec is not None
    no_sync_defn = replace(
        orig_defn,
        value_spec=replace(orig_defn.value_spec, sync_sidebar=False),
    )
    patched_defs = {**SETTING_DEFINITIONS_BY_KEY, "show_field_guide": no_sync_defn}
    with (
        patch(
            "custom_components.kraut_control.frontend.widgets.settings.actions.SETTING_DEFINITIONS_BY_KEY",
            patched_defs,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.settings.actions.async_sync_sidebar_dashboard",
            new_callable=AsyncMock,
        ) as mock_sync_off,
    ):
        res_no_sync = await async_update_setting_action(hass, key="show_field_guide", value=False)
    assert res_no_sync["ok"] is True
    assert mock_sync_off.await_count == 0
    assert box_a.options[CONF_SHOW_FIELD_GUIDE] is False
    assert box_b.options[CONF_SHOW_FIELD_GUIDE] is False


async def test_update_setting_lung_room_emits_single_config_notification(
    hass: HomeAssistant,
) -> None:
    """Lung-Room update delegates to coordinator without duplicating WS config notifications."""
    tent_a = await _setup_tent(
        hass, "Shared LR Tent A", with_lung_room=True, room_name="Main Room", subentry_id="sub_a"
    )
    tent_b = await _setup_tent(
        hass, "Shared LR Tent B", with_lung_room=True, room_name="Main Room", subentry_id="sub_b"
    )

    with (
        patch(
            "custom_components.kraut_control.coordinator.config.async_notify_frontend_update",
        ) as coord_notify,
        patch(
            "custom_components.kraut_control.frontend.widgets.settings.actions.async_notify_frontend_update",
        ) as actions_notify,
    ):
        res_num = await async_update_setting_action(
            hass, entry_id=tent_a.entry_id, key="lung_room_max_rh", value=57.0
        )
        res_bool = await async_update_setting_action(
            hass, entry_id=tent_a.entry_id, key="lung_room_quiet_hours_enabled", value=True
        )

    assert_matches_typeddict(res_num, SettingsUpdateResultPayload, label="lr_num")
    assert_matches_typeddict(res_bool, SettingsUpdateResultPayload, label="lr_bool")
    _assert_json_safe(res_num)
    _assert_json_safe(res_bool)
    assert res_num["value"] == 57.0
    assert res_bool["value"] is True
    assert actions_notify.call_count == 0
    # Two writes x two shared growboxes = 4 coordinator notifications, zero duplicates from actions.
    notified_entries = [call.kwargs.get("entry_id") for call in coord_notify.call_args_list]
    assert notified_entries.count(tent_a.entry_id) == 2
    assert notified_entries.count(tent_b.entry_id) == 2
    assert tent_a.subentries["sub_a"].data[CONF_MAX_ROOM_RH_PCT] == pytest.approx(57.0)
    assert tent_b.subentries["sub_b"].data[CONF_MAX_ROOM_RH_PCT] == pytest.approx(57.0)
    assert tent_a.subentries["sub_a"].data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True


async def test_update_setting_growbox_live_reload_reset_and_neg_zero(
    hass: HomeAssistant,
) -> None:
    """Growbox updates normalize -0.0, serialize times, honor unset_on_default, and report reload."""
    entry = await _setup_tent(
        hass,
        "Growbox Update Tent",
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_1"}],
            CONF_PPFD_SENSOR: "sensor.ppfd_1",
            CONF_NOMINAL_PPFD_UMOL: 950.0,
        },
    )

    # -0.0 normalizes cleanly to +0.0 and serializes without "-0.0".
    res_zero = await async_update_setting_action(
        hass, entry_id=entry.entry_id, key="day_temp_offset", value=-0.0
    )
    assert_matches_typeddict(res_zero, SettingsUpdateResultPayload, label="neg_zero")
    _assert_json_safe(res_zero)
    assert isinstance(res_zero["value"], float) and math.copysign(1.0, res_zero["value"]) == 1.0

    # Time setting persists HH:MM:SS and returns HH:MM.
    res_time = await async_update_setting_action(
        hass, entry_id=entry.entry_id, key="quiet_hours_start", value="21:45"
    )
    assert_matches_typeddict(res_time, SettingsUpdateResultPayload, label="time_update")
    assert res_time["value"] == "21:45"
    assert entry.options[CONF_QUIET_HOURS_START] == "21:45:00"

    # Preconditions pass when camera & PPFD sensor are configured.
    res_snap = await async_update_setting_action(
        hass, entry_id=entry.entry_id, key="camera_snapshots_per_day", value="4"
    )
    assert res_snap["value"] == 4
    res_ppfd = await async_update_setting_action(
        hass, entry_id=entry.entry_id, key="light_intensity_mode", value="ppfd_target"
    )
    assert res_ppfd["value"] == "ppfd_target"
    assert entry.options[OPT_LIGHT_INTENSITY_MODE] == "ppfd_target"

    # reset=True ignores invalid value and removes unset_on_default key.
    res_reset = await async_update_setting_action(
        hass,
        entry_id=entry.entry_id,
        key="nominal_ppfd_umol",
        value=float("nan"),
        reset=True,
    )
    assert_matches_typeddict(res_reset, SettingsUpdateResultPayload, label="reset_unset")
    assert CONF_NOMINAL_PPFD_UMOL not in entry.options

    # requires_reload=True reports reloaded=True on change, False on no-op, and supports unset_on_default.
    res_reload = await async_update_setting_action(
        hass, entry_id=entry.entry_id, key="manual_hold_minutes", value=60
    )
    assert_matches_typeddict(res_reload, SettingsUpdateResultPayload, label="reload_change")
    assert res_reload["reloaded"] is True
    await hass.async_block_till_done()

    res_noop = await async_update_setting_action(
        hass, entry_id=entry.entry_id, key="manual_hold_minutes", value=60
    )
    assert res_noop["reloaded"] is False

    hass.config_entries.async_update_entry(
        entry, options={**entry.options, CONF_NOMINAL_PPFD_UMOL: 900.0}
    )
    await hass.async_block_till_done()
    orig_defn = SETTING_DEFINITIONS_BY_KEY["nominal_ppfd_umol"]
    patched = {
        **SETTING_DEFINITIONS_BY_KEY,
        "nominal_ppfd_umol": replace(orig_defn, requires_reload=True),
    }
    with patch(
        "custom_components.kraut_control.frontend.widgets.settings.actions.SETTING_DEFINITIONS_BY_KEY",
        patched,
    ):
        res_reload_unset = await async_update_setting_action(
            hass,
            entry_id=entry.entry_id,
            key="nominal_ppfd_umol",
            value=DEFAULT_NOMINAL_PPFD_UMOL,
        )
    assert res_reload_unset["reloaded"] is True
    assert CONF_NOMINAL_PPFD_UMOL not in entry.options


async def test_export_settings_utc_normalization_sanitization_and_contract(
    hass: HomeAssistant,
) -> None:
    """build_export_settings_response enforces ensure_utc, excludes entity IDs, and sanitizes corrupt options."""
    with pytest.raises(SettingValidationError) as err_nf:
        build_export_settings_response(hass, growbox="Missing", language="de")
    assert err_nf.value.code == "growbox_not_found"

    entry = await _setup_tent(
        hass,
        "Export Tent",
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.private_cam"}],
            CONF_PPFD_SENSOR: "sensor.private_ppfd",
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.42,
            CONF_QUIET_HOURS_START: "21:15:00",
            OPT_DAY_TEMP_OFFSET_C: -0.0,
            CONF_PROPAGATION_DOME_USED: "false",  # corrupt non-bool falls back to False
            CONF_QUIET_MAX_FAN_PCT: float("nan"),  # corrupt NaN falls back to default
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 1.6,  # corrupt non-int falls back to 0
        },
    )

    naive_dt = datetime(2026, 6, 15, 12, 0, 0)
    with patch(
        "custom_components.kraut_control.frontend.widgets.settings.actions.dt_util.utcnow",
        return_value=naive_dt,
    ):
        payload = build_export_settings_response(hass, entry_id=entry.entry_id)

    assert_matches_typeddict(payload, SettingsExportPayload, label="export_naive")
    _assert_json_safe(payload)
    assert payload["schema_version"] == SETTINGS_EXPORT_SCHEMA_VERSION
    assert payload["exported_at_utc"] == "2026-06-15T12:00:00+00:00"
    assert payload["entry_id"] == entry.entry_id
    assert payload["growbox"] == "Export Tent"
    assert set(payload["all_settings"]) == set(EXPORTABLE_SETTING_KEYS)
    assert payload["diff_count"] == len(payload["diff"]) == 2
    assert payload["diff"] == {
        "quiet_hours_start": "21:15",
        "electricity_price_per_kwh": 0.42,
    }
    assert "camera.private_cam" not in json.dumps(payload, allow_nan=False)
    assert "sensor.private_ppfd" not in json.dumps(payload, allow_nan=False)
    assert "register_sidebar_dashboard" not in payload["all_settings"]
    assert "lung_room_max_rh" not in payload["all_settings"]

    # Non-UTC offset datetime is converted to UTC (+00:00).
    offset_dt = datetime(2026, 6, 15, 14, 0, 0, tzinfo=timezone(timedelta(hours=2)))
    with patch(
        "custom_components.kraut_control.frontend.widgets.settings.actions.dt_util.utcnow",
        return_value=offset_dt,
    ):
        offset_payload = build_export_settings_response(hass, growbox="Export Tent")
    assert offset_payload["exported_at_utc"] == "2026-06-15T12:00:00+00:00"


async def test_import_settings_envelopes_non_string_keys_and_coupled_bounds(
    hass: HomeAssistant,
) -> None:
    """Import preserves non-string keys across envelopes and validates coupled min/max bounds."""
    with pytest.raises(SettingValidationError) as err_nf:
        await async_import_settings_action(hass, settings={}, growbox="Missing", language="de")
    assert err_nf.value.code == "growbox_not_found"

    entry = await _setup_tent(
        hass,
        "Import Envelope Tent",
        options={
            OPT_MIN_EXHAUST_PCT: 20.0,
            OPT_MAX_EXHAUST_PCT: 50.0,
            OPT_MIN_CIRCULATION_PCT: 30.0,
            OPT_MAX_CIRCULATION_PCT: 60.0,
        },
    )

    class _SpoofKey:
        def __str__(self) -> str:
            return "fusion_strategy"

    # Non-string key inside an all_settings envelope must NOT be coerced into "fusion_strategy".
    spoof = _SpoofKey()
    env_payload: dict[str, object] = {
        "all_settings": {
            spoof: "worst_case",
            123: "ignored_int_key",
            "electricity_price_per_kwh": 0.44,
        }
    }
    res_env = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings=env_payload,
        dry_run=True,
    )
    assert_matches_typeddict(res_env, SettingsImportResultPayload, label="import_env_spoof")
    _assert_json_safe(res_env)
    assert res_env["ok"] is True
    assert set(res_env["skipped_keys"]) == {"fusion_strategy", "123"}
    assert [c["key"] for c in res_env["changes"]] == ["electricity_price_per_kwh"]

    # diff envelope (with non-mapping all_settings) + non-string key + invalid & coupled bounds.
    diff_env: dict[str, object] = {
        "all_settings": "not_a_mapping",
        "diff": {
            spoof: "worst_case",
            "min_exhaust_speed": 75.0,  # exceeds stored max_exhaust_speed (50.0)
            "max_circulation_speed": 20.0,  # below stored min_circulation_speed (30.0)
            "quiet_max_fan_pct": float("nan"),
            "fusion_strategy": "worst_case",
        },
    }
    res_invalid = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings=diff_env,
        dry_run=False,
    )
    assert_matches_typeddict(res_invalid, SettingsImportResultPayload, label="import_invalid")
    _assert_json_safe(res_invalid)
    assert res_invalid["ok"] is False
    assert res_invalid["applied_count"] == 0
    assert res_invalid["skipped_keys"] == ["fusion_strategy"]
    assert res_invalid["invalid_keys"] == {
        "min_exhaust_speed": "min_exceeds_max",
        "max_circulation_speed": "min_exceeds_max",
        "quiet_max_fan_pct": "invalid_type",
    }
    assert [c["key"] for c in res_invalid["changes"]] == ["fusion_strategy"]
    # Atomic rejection: no options were modified.
    assert CONF_FUSION_STRATEGY not in entry.options

    # Already-invalid member of a coupled pair preserves its original error code.
    res_oor_pair = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings={"min_exhaust_speed": 999.0, "max_exhaust_speed": 45.0},
        dry_run=True,
    )
    assert res_oor_pair["invalid_keys"] == {"min_exhaust_speed": "out_of_range"}

    # Paired shifted range where new min > old max and new min <= new max succeeds cleanly.
    res_shift = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings={"min_exhaust_speed": 60.0, "max_exhaust_speed": 85.0},
        dry_run=False,
    )
    assert res_shift["ok"] is True
    assert res_shift["applied_count"] == 2
    assert entry.options[OPT_MIN_EXHAUST_PCT] == pytest.approx(60.0)
    assert entry.options[OPT_MAX_EXHAUST_PCT] == pytest.approx(85.0)


async def test_import_settings_roundtrip_apply_sidebar_and_reload(hass: HomeAssistant) -> None:
    """Import supports lossless round-trip no-op, in-place apply with/without sidebar sync, and reload."""
    entry = await _setup_tent(
        hass,
        "Import Apply Tent",
        options={
            CONF_NOMINAL_PPFD_UMOL: 920.0,
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.31,
        },
    )

    # Round-trip of exported payload is an idempotent no-op.
    exported = build_export_settings_response(hass, entry_id=entry.entry_id)
    noop = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings=exported,
        dry_run=False,
    )
    assert_matches_typeddict(noop, SettingsImportResultPayload, label="roundtrip_noop")
    assert noop["ok"] is True
    assert noop["applied_count"] == 0
    assert noop["changes"] == []

    # In-place apply without sync_sidebar skips sidebar sync and honors unset_on_default.
    with patch(
        "custom_components.kraut_control.frontend.widgets.settings.actions.async_sync_sidebar_dashboard",
        new_callable=AsyncMock,
    ) as mock_sync:
        res_plain = await async_import_settings_action(
            hass,
            entry_id=entry.entry_id,
            settings={
                "electricity_price_per_kwh": 0.39,
                "nominal_ppfd_umol": DEFAULT_NOMINAL_PPFD_UMOL,
            },
            dry_run=False,
        )
    assert_matches_typeddict(res_plain, SettingsImportResultPayload, label="apply_plain")
    _assert_json_safe(res_plain)
    assert res_plain["ok"] is True
    assert res_plain["applied_count"] == 2
    assert res_plain["requires_reload"] is False
    assert mock_sync.await_count == 0
    assert entry.options[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.39)
    assert CONF_NOMINAL_PPFD_UMOL not in entry.options

    # In-place apply with sync_sidebar=True triggers sidebar sync.
    with patch(
        "custom_components.kraut_control.frontend.widgets.settings.actions.async_sync_sidebar_dashboard",
        new_callable=AsyncMock,
    ) as mock_sync_on:
        res_sidebar = await async_import_settings_action(
            hass,
            entry_id=entry.entry_id,
            settings={"autoflower_hours_on": 20.0},
            dry_run=False,
        )
    assert res_sidebar["ok"] is True
    assert res_sidebar["applied_count"] == 1
    assert mock_sync_on.await_count == 1
    assert entry.options[CONF_AUTOFLOWER_HOURS_ON] == pytest.approx(20.0)

    # Reload-required apply persists via async_update_entry and flags requires_reload=True.
    res_reload = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings={"manual_hold_minutes": 75},
        dry_run=False,
    )
    assert_matches_typeddict(res_reload, SettingsImportResultPayload, label="apply_reload")
    assert res_reload["ok"] is True
    assert res_reload["applied_count"] == 1
    assert res_reload["requires_reload"] is True
    assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 75


async def test_import_settings_manual_pi_reset_rollback_and_unloading_races(
    hass: HomeAssistant,
) -> None:
    """Import resets manual PI loop atomically on target-mode switch and handles unloading races."""
    entry = await _setup_tent(
        hass,
        "Manual Import Tent",
        options={OPT_MANUAL_TARGET_MODE: "temp_vpd"},
    )
    coord = entry.runtime_data.coordinator
    coord.stored_state.operating_mode = OperatingMode.MANUAL

    # Failed PI-reset save aborts before mutating entry.options (atomic failure semantics).
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("disk full")),
        pytest.raises(OSError, match="disk full"),
    ):
        await async_import_settings_action(
            hass,
            entry_id=entry.entry_id,
            settings={"manual_target_mode": "temp_rh", "electricity_price_per_kwh": 0.5},
            dry_run=False,
        )
    assert entry.options[OPT_MANUAL_TARGET_MODE] == "temp_vpd"
    assert CONF_ELECTRICITY_PRICE_PER_KWH not in entry.options

    # Successful manual_target_mode switch resets PI loop before persisting options.
    with patch.object(
        coord,
        "_async_reset_manual_climate_loop_locked",
        wraps=coord._async_reset_manual_climate_loop_locked,
    ) as spy_reset:
        res_mode = await async_import_settings_action(
            hass,
            entry_id=entry.entry_id,
            settings={"manual_target_mode": "temp_rh"},
            dry_run=False,
        )
    assert res_mode["ok"] is True
    assert spy_reset.await_count == 1
    assert entry.options[OPT_MANUAL_TARGET_MODE] == "temp_rh"

    # Combined reload + manual_target_mode switch also resets PI loop before reload.
    with patch.object(
        coord,
        "_async_reset_manual_climate_loop_locked",
        wraps=coord._async_reset_manual_climate_loop_locked,
    ) as spy_reload_reset:
        res_combo = await async_import_settings_action(
            hass,
            entry_id=entry.entry_id,
            settings={"manual_target_mode": "temp_only", "manual_hold_minutes": 45},
            dry_run=False,
        )
    assert res_combo["ok"] is True
    assert res_combo["requires_reload"] is True
    assert spy_reload_reset.await_count == 1
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    assert entry.options[OPT_MANUAL_TARGET_MODE] == "temp_only"
    assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 45

    # Unloading starting while waiting on tick_lock aborts without mutating entry.options.
    async with coord.tick_lock:
        import_task = asyncio.create_task(
            async_import_settings_action(
                hass,
                entry_id=entry.entry_id,
                settings={"electricity_price_per_kwh": 0.48},
                dry_run=False,
            )
        )
        await asyncio.sleep(0)
        coord._unloading = True
    try:
        with pytest.raises(SettingValidationError) as err_unloading:
            await import_task
        assert err_unloading.value.code == "growbox_not_found"
        assert CONF_ELECTRICITY_PRICE_PER_KWH not in entry.options
    finally:
        coord._unloading = False

    # Unloading starting right after options write skips post-write refresh cleanly.
    def _unload_during_write(*args: object, **kwargs: object) -> bool:
        coord._unloading = True
        return True

    with (
        patch(
            "custom_components.kraut_control.frontend.widgets.settings.actions.update_entry_in_place",
            side_effect=_unload_during_write,
        ),
        patch.object(coord, "async_refresh", new_callable=AsyncMock) as mock_refresh,
    ):
        try:
            res_post_unload = await async_import_settings_action(
                hass,
                entry_id=entry.entry_id,
                settings={"electricity_price_per_kwh": 0.49},
                dry_run=False,
            )
        finally:
            coord._unloading = False
    assert res_post_unload["ok"] is True
    assert mock_refresh.await_count == 0


async def test_import_settings_genetics_plus_reload_preserves_concurrent_options_and_unloading_guard(
    hass: HomeAssistant,
) -> None:
    """Concurrent option edits during genetics + reload import survive and mid-import unload aborts."""
    entry = await _setup_tent(
        hass,
        "Import Race Tent",
        options={OPT_MANUAL_TARGET_MODE: "temp_vpd"},
    )
    coord = entry.runtime_data.coordinator
    orig_update_meta = coord.async_update_run_metadata

    # 1) Concurrent option update during async_update_run_metadata is NOT clobbered by reload write.
    async def _meta_with_concurrent_option_edit(*, genetics_type: str) -> object:
        res = await orig_update_meta(genetics_type=genetics_type)
        hass.config_entries.async_update_entry(
            entry,
            options={
                **entry.options,
                CONF_SENSOR_CALIBRATIONS: {
                    "sensor.import_race_tent_t": {"offset": 0.4, "calibrated_at": "2026-06-15"}
                },
            },
        )
        return res

    with patch.object(
        coord, "async_update_run_metadata", side_effect=_meta_with_concurrent_option_edit
    ):
        res_race = await async_import_settings_action(
            hass,
            entry_id=entry.entry_id,
            settings={"genetics_type": "autoflower", "manual_hold_minutes": 90},
            dry_run=False,
        )
    assert res_race["ok"] is True
    assert res_race["requires_reload"] is True
    await hass.async_block_till_done()
    assert entry.data[CONF_GENETICS_TYPE] == "autoflower"
    assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 90
    assert entry.options[CONF_SENSOR_CALIBRATIONS] == {
        "sensor.import_race_tent_t": {"offset": 0.4, "calibrated_at": "2026-06-15"}
    }

    # 2) Concurrent option edit during manual PI-reset await is NOT clobbered either.
    coord = entry.runtime_data.coordinator
    coord.stored_state.operating_mode = OperatingMode.MANUAL
    orig_pi_reset = coord._async_reset_manual_climate_loop_locked

    async def _pi_reset_with_concurrent_option_edit() -> None:
        await orig_pi_reset()
        hass.config_entries.async_update_entry(
            entry,
            options={**entry.options, CONF_ELECTRICITY_PRICE_PER_KWH: 0.47},
        )

    with patch.object(
        coord,
        "_async_reset_manual_climate_loop_locked",
        side_effect=_pi_reset_with_concurrent_option_edit,
    ):
        res_pi = await async_import_settings_action(
            hass,
            entry_id=entry.entry_id,
            settings={"manual_target_mode": "temp_rh"},
            dry_run=False,
        )
    assert res_pi["ok"] is True
    assert entry.options[OPT_MANUAL_TARGET_MODE] == "temp_rh"
    assert entry.options[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.47)

    # 3) Unloading triggered during async_update_run_metadata aborts cleanly before options write.
    async def _meta_triggers_unload(**kwargs: object) -> None:
        del kwargs
        coord._unloading = True

    with (
        patch.object(coord, "async_update_run_metadata", side_effect=_meta_triggers_unload),
        patch.object(
            hass.config_entries,
            "async_update_entry",
            wraps=hass.config_entries.async_update_entry,
        ) as spy_update,
    ):
        try:
            with pytest.raises(SettingValidationError) as err_mid_unload:
                await async_import_settings_action(
                    hass,
                    entry_id=entry.entry_id,
                    settings={"genetics_type": "photoperiod", "manual_hold_minutes": 120},
                    dry_run=False,
                )
            assert err_mid_unload.value.code == "growbox_not_found"
            assert spy_update.call_count == 0
            assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 90
        finally:
            coord._unloading = False

    # 4) Unloading triggered during manual PI-reset in a reload import skips async_update_entry!
    async def _pi_reset_triggers_unload() -> None:
        coord._unloading = True

    with (
        patch.object(
            coord,
            "_async_reset_manual_climate_loop_locked",
            side_effect=_pi_reset_triggers_unload,
        ),
        patch.object(
            hass.config_entries,
            "async_update_entry",
            wraps=hass.config_entries.async_update_entry,
        ) as spy_reload_update,
    ):
        try:
            res_pi_unload = await async_import_settings_action(
                hass,
                entry_id=entry.entry_id,
                settings={"manual_target_mode": "temp_only", "manual_hold_minutes": 150},
                dry_run=False,
            )
            assert res_pi_unload["ok"] is True
            assert spy_reload_update.call_count == 0
            assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 90
        finally:
            coord._unloading = False

    # 5) Genetics-only import succeeds without touching options and rejects unloading state.
    res_gen_only = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings={"genetics_type": "photoperiod"},
        dry_run=False,
    )
    assert res_gen_only["ok"] is True
    assert res_gen_only["applied_count"] == 1
    assert entry.data[CONF_GENETICS_TYPE] == "photoperiod"

    from custom_components.kraut_control.frontend.widgets.settings.actions import (
        _async_apply_import_updates,
        _require_value_spec,
    )

    gen_defn, gen_spec = _require_value_spec("genetics_type")
    coord._unloading = True
    try:
        with pytest.raises(SettingValidationError) as err_gen_unloading:
            await _async_apply_import_updates(
                hass,
                entry,
                {"genetics_type": (gen_defn, gen_spec, "autoflower")},
                requires_reload=False,
                lang="en",
            )
        assert err_gen_unloading.value.code == "growbox_not_found"
    finally:
        coord._unloading = False
