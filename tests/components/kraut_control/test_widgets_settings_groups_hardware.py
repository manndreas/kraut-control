"""Unit and integration tests for ``frontend/widgets/settings/groups_hardware.py``."""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, datetime, time
from types import MappingProxyType
from typing import cast

import attr
import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.bindings import DeviceBinding
from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEVICE_BINDINGS,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_RECIPE_NAME,
    CONF_SENSOR_PLACEMENTS,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    OPT_AUTO_TENDING_ENABLED,
    OPT_CIRCULATION_BREEZE_VARIATION,
    OPT_INSPECTION_DIM_ENABLED,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_TARGET_MODE,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator.config import update_entry_in_place
from custom_components.kraut_control.engine import (
    ActuatorRole,
    GrowthPhase,
    LightIntensityMode,
    LightsOnShiftState,
    ManualTargetMode,
    OperatingMode,
)
from custom_components.kraut_control.frontend.schemas import (
    SettingsGroupPayload,
    SettingsRowItem,
)
from custom_components.kraut_control.frontend.widgets.common import _strict_bool
from custom_components.kraut_control.frontend.widgets.settings.groups_hardware import (
    GROUP_SPEC_BY_KEY,
    _binding_entity_ids,
    _dedup_entity_ids,
    _manual_axis_hint,
    build_appliances_group,
    build_auxiliary_safety_group,
    build_camera_export_group,
    build_circulation_group,
    build_climate_vpd_group,
    build_exhaust_group,
    build_light_group,
    build_quiet_hours_group,
    build_sensors_group,
)
from custom_components.kraut_control.frontend.widgets.settings.rows_live import EntryHubCtx
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.settings_catalog import GROWBOX_GROUP_SPECS

from ._helpers import assert_matches_typeddict, make_growbox_entry

_DEFAULT_NOW_UTC = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _build_ctx(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    *,
    lang: str = "en",
    now_utc: datetime = _DEFAULT_NOW_UTC,
    local_now: time = time(12, 0),
) -> EntryHubCtx:
    entity_reg = er.async_get(hass)
    reg_by_uid = {
        item.unique_id: item
        for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
    }
    return EntryHubCtx(
        hass=hass,
        entity_reg=entity_reg,
        lang=lang,
        hub=t_section(lang, "settings_hub"),
        en_hub=t_section("en", "settings_hub"),
        entry=cast(KrautControlConfigEntry, entry),
        reg_by_uid=reg_by_uid,
        active_limits={},
        shared_room_tents={},
        now_utc=now_utc,
        local_now=local_now,
    )


def _assert_group_contract(payload: SettingsGroupPayload, *, label: str) -> None:
    assert_matches_typeddict(payload, SettingsGroupPayload, label=label)
    serialized = json.dumps(payload, allow_nan=False)
    assert isinstance(serialized, str) and serialized


def _rows_by_key(payload: SettingsGroupPayload) -> dict[str, SettingsRowItem]:
    return {row["key"]: row for row in payload["rows"]}


def _set_entry_fields(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    *,
    data: Mapping[str, object] | None = None,
    options: Mapping[str, object] | None = None,
) -> None:
    update_entry_in_place(
        hass,
        entry,
        data={**entry.data, **data} if data is not None else None,
        options={**entry.options, **options} if options is not None else None,
        coordinator=entry.runtime_data.coordinator,
    )


def test_group_spec_index_and_pure_helpers() -> None:
    """Verify immutable spec lookup and pure bool/entity-ID/manual-hint helpers."""
    assert set(GROUP_SPEC_BY_KEY) == {spec.key for spec in GROWBOX_GROUP_SPECS}
    for spec in GROWBOX_GROUP_SPECS:
        assert GROUP_SPEC_BY_KEY[spec.key] == spec
    with pytest.raises(TypeError):
        cast(dict[str, object], GROUP_SPEC_BY_KEY)["extra"] = object()

    assert _strict_bool(True, False) is True
    assert _strict_bool(False, True) is False
    non_bools: tuple[object, ...] = (None, 0, 1, "", "false", "true", [], {})
    for raw in non_bools:
        assert _strict_bool(raw, True) is True
        assert _strict_bool(raw, False) is False

    assert _dedup_entity_ids(()) == []
    assert _dedup_entity_ids(
        [None, 123, True, "", "   ", " sensor.a ", "SENSOR.A", "sensor.b", "sensor.a"]
    ) == ["sensor.a", "sensor.b"]

    binding = DeviceBinding(
        role=ActuatorRole.GROW_LIGHT,
        control=" light.led ",
        mode_select="   ",
        power_switch="switch.led_plug",
        power_sensor="sensor.led_w",
    )
    assert _binding_entity_ids(binding, extra_entity_id="SENSOR.LED_W") == [
        "light.led",
        "switch.led_plug",
        "sensor.led_w",
    ]
    assert _binding_entity_ids(binding, extra_entity_id="sensor.extra_w") == [
        "light.led",
        "switch.led_plug",
        "sensor.led_w",
        "sensor.extra_w",
    ]

    assert (
        _manual_axis_hint(
            is_manual=False,
            axis_enabled=True,
            manual_inactive_hint="inactive",
            axis_disabled_hint="disabled",
        )
        == "inactive"
    )
    assert (
        _manual_axis_hint(
            is_manual=True,
            axis_enabled=True,
            manual_inactive_hint="inactive",
            axis_disabled_hint="disabled",
        )
        is None
    )
    assert (
        _manual_axis_hint(
            is_manual=True,
            axis_enabled=False,
            manual_inactive_hint="inactive",
            axis_disabled_hint="disabled",
        )
        == "disabled"
    )


async def test_build_sensors_group_dedup_bare_str_and_placement_hygiene(
    hass: HomeAssistant,
) -> None:
    """Sensors group normalizes bare strings, deduplicates IDs, and ignores corrupt placements."""
    hass.states.async_set("sensor.s_t1", "24.0", {"friendly_name": "Canopy Temp"})
    hass.states.async_set("sensor.s_t2", "26.0", {"friendly_name": "Upper Temp"})
    hass.states.async_set("sensor.s_t3", "21.0", {"friendly_name": "Lower Temp"})
    hass.states.async_set("sensor.s_h1", "55.0", {"friendly_name": "Canopy RH"})

    entry = make_growbox_entry(
        name="Sensors Box",
        temp_sensors=("sensor.s_t1",),
        humidity_sensors=("sensor.s_h1",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Non-mapping placements (bare str) and duplicate/bare-str sensor lists stay clean.
    _set_entry_fields(
        hass,
        entry,
        data={
            CONF_TEMP_SENSORS: "  sensor.s_t1  ",
            CONF_HUMIDITY_SENSORS: ["sensor.s_h1", "SENSOR.H1", "sensor.s_h1", "  ", 42],
        },
        options={CONF_SENSOR_PLACEMENTS: "sensor.s_t1"},
    )
    grp_bare = build_sensors_group(_build_ctx(hass, entry, lang="en"))
    _assert_group_contract(grp_bare, label="sensors_bare_str")
    rows_bare = _rows_by_key(grp_bare)
    assert rows_bare["temp_sensors"]["value_display"] == "Canopy Temp"
    assert rows_bare["humidity_sensors"]["value_display"] == "Canopy RH, SENSOR.H1"
    assert rows_bare["sensor_placements"]["is_modified"] is False
    assert (
        rows_bare["sensor_placements"]["value_display"]
        == (t_section("en", "settings_hub")["values"]["all_canopy"])
    )

    # Corrupt placement keys/values and canopy-only entries do not flip is_modified.
    _set_entry_fields(
        hass,
        entry,
        options={
            CONF_SENSOR_PLACEMENTS: {
                "": "upper",
                "   ": "lower",
                None: "upper",
                99: "lower",
                "sensor.s_t1": "  CANOPY  ",
                "sensor.s_t2": "   ",
                "sensor.s_t3": None,
                "sensor.s_h1": True,
            }
        },
    )
    grp_corrupt = build_sensors_group(_build_ctx(hass, entry, lang="en"))
    _assert_group_contract(grp_corrupt, label="sensors_corrupt_placements")
    plc_corrupt = _rows_by_key(grp_corrupt)["sensor_placements"]
    assert plc_corrupt["is_modified"] is False
    assert "None" not in plc_corrupt["keywords"]
    assert "99" not in plc_corrupt["keywords"]
    assert "sensor.s_t1" in plc_corrupt["keywords"]

    # Valid non-canopy placements normalize case/whitespace and fall back for unknown tokens.
    _set_entry_fields(
        hass,
        entry,
        options={
            CONF_SENSOR_PLACEMENTS: {
                "sensor.s_t1": "canopy",
                "sensor.s_t2": "  UPPER  ",
                "sensor.s_t3": "custom_stratum",
            }
        },
    )
    grp_valid = build_sensors_group(_build_ctx(hass, entry, lang="de"))
    _assert_group_contract(grp_valid, label="sensors_valid_de")
    plc_valid = _rows_by_key(grp_valid)["sensor_placements"]
    assert plc_valid["is_modified"] is True
    de_upper = t_section("de", "sensor_placements")["upper"]
    assert f"Upper Temp: {de_upper}" in plc_valid["value_display"]
    assert "Lower Temp: custom_stratum" in plc_valid["value_display"]


async def test_build_light_group_unconfigured_and_binary_corrupt_values(
    hass: HomeAssistant,
) -> None:
    """Light group handles missing light, binary switch light, and corrupt genetics/autoflower."""
    hass.states.async_set("sensor.lb_t", "24.0")
    hass.states.async_set("sensor.lb_h", "55.0")
    hass.states.async_set("switch.lb_lamp", "on")

    entry = make_growbox_entry(
        name="Binary Light Box",
        temp_sensors=("sensor.lb_t",),
        humidity_sensors=("sensor.lb_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Unconfigured grow light returns collapsed group with add_hint.
    unconf = build_light_group(_build_ctx(hass, entry))
    _assert_group_contract(unconf, label="light_unconfigured")
    assert unconf["configured"] is False
    assert unconf["rows"] == []
    assert unconf.get("add_hint")

    # Binary switch light omits dimmable controls and coerces invalid genetics/autoflower inputs.
    for bad_genetics in (None, "", "   ", 123, True, "unknown_genetics"):
        _set_entry_fields(
            hass,
            entry,
            data={
                CONF_DEVICE_BINDINGS: [{"role": "grow_light", "control": "switch.lb_lamp"}],
                CONF_GENETICS_TYPE: bad_genetics,
            },
            options={CONF_AUTOFLOWER_HOURS_ON: float("nan")},
        )
        grp = build_light_group(_build_ctx(hass, entry))
        _assert_group_contract(grp, label=f"light_bad_genetics_{type(bad_genetics).__name__}")
        rows = _rows_by_key(grp)
        assert list(rows) == ["grow_light", "genetics_type", "lights_on_time"]
        assert rows["genetics_type"]["is_modified"] is False
        assert (
            rows["genetics_type"]["value_display"]
            == (t_section("en", "settings_hub")["enums"]["genetics_type"]["photoperiod"])
        )

    # Non-finite / bool autoflower hours stay hidden; modified finite hours appear on photoperiod.
    for bad_hours in (float("inf"), float("-inf"), True, False, 10**400, "invalid"):
        _set_entry_fields(hass, entry, options={CONF_AUTOFLOWER_HOURS_ON: bad_hours})
        grp_bad_h = build_light_group(_build_ctx(hass, entry))
        assert "autoflower_hours_on" not in _rows_by_key(grp_bad_h)

    _set_entry_fields(hass, entry, options={CONF_AUTOFLOWER_HOURS_ON: 20.0})
    grp_mod_h = build_light_group(_build_ctx(hass, entry))
    _assert_group_contract(grp_mod_h, label="light_photoperiod_mod_auto_hours")
    assert "autoflower_hours_on" in _rows_by_key(grp_mod_h)


async def test_build_light_group_dimmable_ppfd_opt_str_strict_bool_and_shift(
    hass: HomeAssistant,
) -> None:
    """Dimmable light enforces opt_str on PPFD sensor, strict bool on inspection dim, and shift."""
    hass.states.async_set("sensor.ld_t", "24.0")
    hass.states.async_set("sensor.ld_h", "55.0")
    hass.states.async_set(
        "light.ld_lamp",
        "on",
        {"brightness": 200, "supported_color_modes": ["brightness"], "friendly_name": "Main LED"},
    )
    hass.states.async_set("select.ld_mode", "On", {"friendly_name": "LED Mode"})
    hass.states.async_set("switch.ld_plug", "on", {"friendly_name": "LED Plug"})
    hass.states.async_set("sensor.ld_watt", "220.0", {"friendly_name": "LED Watt"})
    hass.states.async_set("sensor.ld_ppfd", "700.0")

    entry = make_growbox_entry(
        name="Dimmable Light Box",
        temp_sensors=("sensor.ld_t",),
        humidity_sensors=("sensor.ld_h",),
        device_bindings=[
            {
                "role": "grow_light",
                "control": "light.ld_lamp",
                "mode_select": "select.ld_mode",
                "power_switch": "switch.ld_plug",
                "power_sensor": "sensor.ld_watt",
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Blank/whitespace/non-string CONF_PPFD_SENSOR must NOT unlock ppfd_target mode.
    for bad_ppfd in ("", "   ", "\t\n", True, 123, ["sensor.ld_ppfd"]):
        _set_entry_fields(
            hass,
            entry,
            options={
                CONF_PPFD_SENSOR: bad_ppfd,
                OPT_LIGHT_INTENSITY_MODE: LightIntensityMode.PPFD_TARGET.value,
            },
        )
        grp_no_ppfd = build_light_group(_build_ctx(hass, entry))
        _assert_group_contract(grp_no_ppfd, label="light_invalid_ppfd_sensor")
        mode_ctrl = _rows_by_key(grp_no_ppfd)["light_intensity_mode"].get("entity_control")
        assert mode_ctrl is not None
        option_vals = [opt["value"] for opt in mode_ctrl.get("options", [])]
        assert option_vals == [
            LightIntensityMode.MANUAL_PERCENT.value,
            LightIntensityMode.PHASE_PRESET.value,
        ]
        assert _rows_by_key(grp_no_ppfd)["light_intensity_mode"]["is_modified"] is False

    # Valid trimmed PPFD sensor unlocks ppfd_target; non-bool inspection_dim_enabled defaults True.
    _set_entry_fields(
        hass,
        entry,
        data={CONF_GENETICS_TYPE: "  autoflower  ", CONF_LIGHTS_ON_TIME: "07:30:00"},
        options={
            CONF_PPFD_SENSOR: "  sensor.ld_ppfd  ",
            OPT_LIGHT_INTENSITY_MODE: LightIntensityMode.PPFD_TARGET.value,
            OPT_INSPECTION_DIM_ENABLED: None,
            CONF_AUTOFLOWER_HOURS_ON: 18.0,
        },
    )
    coord = entry.runtime_data.coordinator
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        lights_on_shift=LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(7, 30),
            target_time=time(9, 0),
            max_minutes_per_day=30,
            step_direction=1,
            completed_steps=3,
            total_steps=6,
            next_step_at_utc=None,
        ),
    )
    grp_full = build_light_group(_build_ctx(hass, entry))
    _assert_group_contract(grp_full, label="light_dimmable_full")
    rows_full = _rows_by_key(grp_full)
    assert "Main LED" in rows_full["grow_light"]["value_display"]
    assert "LED Mode" in rows_full["grow_light"]["value_display"]
    assert "LED Plug" in rows_full["grow_light"]["value_display"]
    assert "LED Watt" in rows_full["grow_light"]["value_display"]
    assert rows_full["genetics_type"]["is_modified"] is True
    assert rows_full["lights_on_time"]["is_modified"] is True
    assert "07:30" in str(rows_full["lights_on_time"].get("effective_hint"))
    assert "09:00" in str(rows_full["lights_on_time"].get("effective_hint"))
    assert rows_full["inspection_dim_enabled"]["value_display"] == "On"
    assert rows_full["inspection_dim_enabled"]["is_modified"] is False
    assert "autoflower_hours_on" in rows_full
    assert "min_dim_percent" in rows_full
    assert "heat_limited_light_max_cut_pct" in rows_full
    mode_ctrl_full = rows_full["light_intensity_mode"].get("entity_control")
    assert mode_ctrl_full is not None
    assert [opt["value"] for opt in mode_ctrl_full.get("options", [])] == [
        LightIntensityMode.MANUAL_PERCENT.value,
        LightIntensityMode.PHASE_PRESET.value,
        LightIntensityMode.PPFD_TARGET.value,
    ]

    # Explicit False on inspection_dim_enabled renders Off and modified.
    _set_entry_fields(hass, entry, options={OPT_INSPECTION_DIM_ENABLED: False})
    grp_dim_off = build_light_group(_build_ctx(hass, entry))
    dim_row = _rows_by_key(grp_dim_off)["inspection_dim_enabled"]
    assert dim_row["value_display"] == "Off"
    assert dim_row["is_modified"] is True


async def test_build_exhaust_and_circulation_groups_strict_bools_and_tiers(
    hass: HomeAssistant,
) -> None:
    """Exhaust & circulation groups gate speed sliders and strictly coerce boolean flags."""
    hass.states.async_set("sensor.ec_t", "24.0")
    hass.states.async_set("sensor.ec_h", "55.0")
    hass.states.async_set("switch.ec_exh_bin", "on")
    hass.states.async_set("fan.ec_exh_var", "on", {"percentage": 50, "supported_features": 1})
    hass.states.async_set("switch.ec_circ_bin", "on")
    hass.states.async_set("fan.ec_circ_var", "on", {"percentage": 40, "supported_features": 1})

    entry = make_growbox_entry(
        name="Airflow Box",
        temp_sensors=("sensor.ec_t",),
        humidity_sensors=("sensor.ec_h",),
        initial_phase="seedling",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Unconfigured exhaust & circulation (including bare-string corrupt device_bindings).
    _set_entry_fields(hass, entry, data={CONF_DEVICE_BINDINGS: "fan.ec_circ_var"})
    exh_unconf = build_exhaust_group(_build_ctx(hass, entry))
    circ_unconf = build_circulation_group(_build_ctx(hass, entry))
    _assert_group_contract(exh_unconf, label="exhaust_unconfigured")
    _assert_group_contract(circ_unconf, label="circulation_unconfigured")
    assert exh_unconf["configured"] is False and exh_unconf.get("add_hint")
    assert circ_unconf["configured"] is False and circ_unconf.get("add_hint")

    # Binary exhaust & circulation omit variable controls; strict bool on carbon_filter_installed.
    for non_bool in (None, 0, 1, "", "false"):
        _set_entry_fields(
            hass,
            entry,
            data={
                CONF_CARBON_FILTER_INSTALLED: non_bool,
                CONF_DEVICE_BINDINGS: [
                    {"role": "exhaust_fan", "control": "switch.ec_exh_bin"},
                    {"role": "circulation_fan", "control": "switch.ec_circ_bin"},
                ],
            },
        )
        exh_bin = build_exhaust_group(_build_ctx(hass, entry))
        _assert_group_contract(exh_bin, label=f"exhaust_non_bool_{type(non_bool).__name__}")
        exh_rows = _rows_by_key(exh_bin)
        assert list(exh_rows) == ["exhaust_fan", "carbon_filter_installed"]
        assert exh_rows["carbon_filter_installed"]["value_display"] == "On"
        assert exh_rows["carbon_filter_installed"]["is_modified"] is False
        assert exh_rows["carbon_filter_installed"].get("effective_hint") is not None

        circ_bin = build_circulation_group(_build_ctx(hass, entry))
        _assert_group_contract(circ_bin, label="circulation_binary")
        assert list(_rows_by_key(circ_bin)) == ["circulation_fans"]

    # Explicit False carbon filter clears AKF hint; variable exhaust/circulation show sliders.
    _set_entry_fields(
        hass,
        entry,
        data={
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_DEVICE_BINDINGS: [
                {"role": "exhaust_fan", "control": "fan.ec_exh_var"},
                {"role": "circulation_fan", "control": "fan.ec_circ_var"},
            ],
        },
        options={OPT_CIRCULATION_BREEZE_VARIATION: "false"},
    )
    exh_var = build_exhaust_group(_build_ctx(hass, entry))
    _assert_group_contract(exh_var, label="exhaust_variable")
    exh_var_rows = _rows_by_key(exh_var)
    assert exh_var_rows["carbon_filter_installed"]["value_display"] == "Off"
    assert exh_var_rows["carbon_filter_installed"]["is_modified"] is True
    assert exh_var_rows["carbon_filter_installed"].get("effective_hint") is None
    assert "min_exhaust_speed" in exh_var_rows and "max_exhaust_speed" in exh_var_rows

    circ_var_str = build_circulation_group(_build_ctx(hass, entry))
    _assert_group_contract(circ_var_str, label="circulation_variable_str_false")
    circ_rows = _rows_by_key(circ_var_str)
    assert circ_rows["circulation_breeze_variation"]["value_display"] == "Off"
    assert circ_rows["circulation_breeze_variation"]["is_modified"] is False

    _set_entry_fields(hass, entry, options={OPT_CIRCULATION_BREEZE_VARIATION: True})
    circ_var_on = build_circulation_group(_build_ctx(hass, entry))
    assert _rows_by_key(circ_var_on)["circulation_breeze_variation"]["value_display"] == "On"
    assert _rows_by_key(circ_var_on)["circulation_breeze_variation"]["is_modified"] is True


async def test_build_climate_vpd_group_manual_axes_night_drop_and_dome(
    hass: HomeAssistant,
) -> None:
    """Climate group applies manual axis hints, night-drop registry rules, IR opt_str, and dome."""
    hass.states.async_set("sensor.cv_t", "24.0")
    hass.states.async_set("sensor.cv_h", "55.0")
    hass.states.async_set("sensor.cv_ir", "22.5")

    entry = make_growbox_entry(
        name="Climate Box",
        temp_sensors=("sensor.cv_t",),
        humidity_sensors=("sensor.cv_h",),
        operating_mode="autopilot",
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "   ",
            CONF_PROPAGATION_DOME_USED: "false",
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    en_hints = t_section("en", "settings_hub")["hints"]
    night_uid = entity_unique_id(entry.entry_id, "manual_night_temp_drop")

    # Autopilot: blank IR is ignored; string "false" dome stays Off; disabled night drop keeps HA hint.
    auto_ctx = _build_ctx(hass, entry)
    assert night_uid in auto_ctx.reg_by_uid
    auto_grp = build_climate_vpd_group(auto_ctx)
    _assert_group_contract(auto_grp, label="climate_autopilot")
    auto_rows = _rows_by_key(auto_grp)
    assert auto_rows["day_leaf_temp_offset"].get("inactive_group") is None
    assert auto_rows["propagation_dome_used"]["value_display"] == "Off"
    assert auto_rows["propagation_dome_used"]["is_modified"] is False
    assert (
        auto_rows["manual_night_temp_drop"].get("effective_hint")
        == en_hints["entity_disabled_default"]
    )

    # Simulate enabled manual_night_temp_drop registry entry + valid IR + dome=True.
    _set_entry_fields(
        hass,
        entry,
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "  sensor.cv_ir  ",
            CONF_PROPAGATION_DOME_USED: True,
        },
    )
    enabled_night_reg = attr.evolve(auto_ctx.reg_by_uid[night_uid], disabled_by=None)

    def _ctx_with_enabled_night_drop() -> EntryHubCtx:
        ctx = _build_ctx(hass, entry)
        ctx.reg_by_uid[night_uid] = enabled_night_reg
        return ctx

    auto_enabled_grp = build_climate_vpd_group(_ctx_with_enabled_night_drop())
    auto_en_rows = _rows_by_key(auto_enabled_grp)
    assert (
        auto_en_rows["manual_night_temp_drop"].get("effective_hint")
        == en_hints["manual_targets_only_in_manual_mode"]
    )
    assert auto_en_rows["day_leaf_temp_offset"].get("inactive_group") == "leaf_temp_offsets"
    assert auto_en_rows["propagation_dome_used"]["value_display"] == "On"
    assert auto_en_rows["propagation_dome_used"]["is_modified"] is True

    # Manual mode across all ManualTargetMode variants verifies per-axis hints.
    entry.runtime_data.coordinator.stored_state.operating_mode = OperatingMode.MANUAL
    for mode in ManualTargetMode:
        _set_entry_fields(hass, entry, options={OPT_MANUAL_TARGET_MODE: mode.value})
        man_grp = build_climate_vpd_group(_ctx_with_enabled_night_drop())
        _assert_group_contract(man_grp, label=f"climate_manual_{mode.value}")
        rows = _rows_by_key(man_grp)
        assert rows["day_temp_offset"].get("inactive_group") == "phase_offsets"
        assert rows["manual_target_temp"].get("effective_hint") == (
            None if mode.controls_temperature else en_hints["manual_axis_disabled_by_mode"]
        )
        assert rows["manual_target_rh"].get("effective_hint") == (
            None if mode.controls_rh else en_hints["manual_axis_disabled_by_mode"]
        )
        assert rows["manual_target_vpd"].get("effective_hint") == (
            None if mode.controls_vpd else en_hints["manual_axis_disabled_by_mode"]
        )
        assert rows["manual_night_temp_drop"].get("effective_hint") == (
            None if mode.controls_temperature else en_hints["manual_axis_disabled_by_mode"]
        )

    # Missing registry entry yields no hint on manual_night_temp_drop.
    _set_entry_fields(
        hass, entry, options={OPT_MANUAL_TARGET_MODE: ManualTargetMode.VPD_ONLY.value}
    )
    missing_ctx = _build_ctx(hass, entry)
    missing_ctx.reg_by_uid.pop(night_uid, None)
    removed_grp = build_climate_vpd_group(missing_ctx)
    assert _rows_by_key(removed_grp)["manual_night_temp_drop"].get("effective_hint") is None


async def test_build_climate_vpd_group_custom_phase_recipes_parity_and_sanitization(
    hass: HomeAssistant,
) -> None:
    """Custom phase recipes match controller bands, handle active/inactive, and sanitize corruption."""
    hass.states.async_set("sensor.rc_t", "24.0")
    hass.states.async_set("sensor.rc_h", "55.0")

    entry = make_growbox_entry(
        name="Recipe Box",
        temp_sensors=("sensor.rc_t",),
        humidity_sensors=("sensor.rc_h",),
        subentries_data=[
            {
                "subentry_id": "rec_drying_defaults",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Drying Defaults",
                "unique_id": "rec_drying_defaults",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Drying Defaults",
                        CONF_BASE_PHASE: GrowthPhase.DRYING.value,
                    }
                ),
            },
            {
                "subentry_id": "rec_corrupt",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Corrupt Recipe",
                "unique_id": "rec_corrupt",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Corrupt Recipe",
                        CONF_BASE_PHASE: None,
                        CONF_DAY_TEMP_LOW_C: 28.0,
                        CONF_DAY_TEMP_HIGH_C: 22.0,
                        CONF_NIGHT_TEMP_LOW_C: float("nan"),
                        CONF_NIGHT_TEMP_HIGH_C: float("inf"),
                        CONF_TARGET_RH_LOW_PCT: 65.0,
                        CONF_TARGET_RH_HIGH_PCT: 45.0,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    entry.runtime_data.coordinator.stored_state.custom_recipe_subentry_id = "rec_drying_defaults"

    en_grp = build_climate_vpd_group(_build_ctx(hass, entry, lang="en"))
    _assert_group_contract(en_grp, label="climate_recipes_en")
    en_recipes = {r["sub_block_id"]: r for r in en_grp["rows"] if r["key"] == "phase_recipe"}

    # Drying-based recipe with omitted bounds inherits Drying profile bands (18-20°C / 55-60%).
    dry_row = en_recipes["rec_drying_defaults"]
    assert dry_row.get("effective_tone") == "ok"
    assert (
        dry_row.get("effective_hint") == t_section("en", "settings_hub")["hints"]["recipe_active"]
    )
    assert "18.0–20.0 °C / 18.0–20.0 °C · 55–60%" in dry_row["value_display"]

    # Corrupt recipe falls back to early_flower, orders inverted bands, and replaces NaN/Inf.
    corrupt_row = en_recipes["rec_corrupt"]
    assert corrupt_row.get("effective_hint") is None
    assert corrupt_row.get("effective_tone") is None
    assert "Early / mid flower" in corrupt_row["value_display"]
    assert "22.0–28.0 °C" in corrupt_row["value_display"]
    assert "20.0–21.0 °C" in corrupt_row["value_display"]
    assert "45–65%" in corrupt_row["value_display"]

    # German formatting uses comma decimals and DIN 5008 non-breaking percent space.
    de_grp = build_climate_vpd_group(_build_ctx(hass, entry, lang="de"))
    _assert_group_contract(de_grp, label="climate_recipes_de")
    de_corrupt = next(r for r in de_grp["rows"] if r.get("sub_block_id") == "rec_corrupt")
    assert "22,0–28,0 °C" in de_corrupt["value_display"]
    assert "45–65\u00a0%" in de_corrupt["value_display"]


async def test_build_appliances_and_quiet_hours_groups(hass: HomeAssistant) -> None:
    """Appliances include auxiliary binding slots; quiet hours gate sliders and strict bool."""
    hass.states.async_set("sensor.aq_t", "24.0")
    hass.states.async_set("sensor.aq_h", "55.0")
    hass.states.async_set("humidifier.aq_hum", "off", {"friendly_name": "Tent Hum"})
    hass.states.async_set("select.aq_hum_mode", "Auto", {"friendly_name": "Hum Mode"})
    hass.states.async_set("switch.aq_hum_plug", "on", {"friendly_name": "Hum Plug"})
    hass.states.async_set("sensor.aq_hum_pw", "20.0", {"friendly_name": "Hum Watt"})
    hass.states.async_set("switch.aq_cool", "off", {"friendly_name": "Tent Cooler"})
    hass.states.async_set("fan.aq_exh", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("fan.aq_circ", "on", {"percentage": 35, "supported_features": 1})

    entry = make_growbox_entry(
        name="Appliances Quiet Box",
        temp_sensors=("sensor.aq_t",),
        humidity_sensors=("sensor.aq_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Unconfigured appliances and quiet hours return collapsed groups with add hints.
    app_unconf = build_appliances_group(_build_ctx(hass, entry))
    qh_unconf = build_quiet_hours_group(_build_ctx(hass, entry))
    _assert_group_contract(app_unconf, label="appliances_unconfigured")
    _assert_group_contract(qh_unconf, label="quiet_hours_unconfigured")
    assert app_unconf["configured"] is False and app_unconf.get("add_hint")
    assert qh_unconf["configured"] is False and qh_unconf.get("add_hint")

    # Configure appliances with auxiliary slots + exhaust-only for quiet hours.
    _set_entry_fields(
        hass,
        entry,
        data={
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "humidifier",
                    "control": "humidifier.aq_hum",
                    "mode_select": "select.aq_hum_mode",
                    "power_switch": "switch.aq_hum_plug",
                    "power_sensor": "sensor.aq_hum_pw",
                },
                {"role": "cooler", "control": "switch.aq_cool"},
                {"role": "exhaust_fan", "control": "fan.aq_exh"},
            ]
        },
        options={
            CONF_QUIET_HOURS_ENABLED: "false",
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
        },
    )
    app_grp = build_appliances_group(_build_ctx(hass, entry))
    _assert_group_contract(app_grp, label="appliances_configured")
    app_rows = _rows_by_key(app_grp)
    assert list(app_rows) == ["humidifier", "cooler"]
    assert app_rows["humidifier"]["value_display"] == "Tent Hum, Hum Mode, Hum Plug, Hum Watt"

    # Exhaust-only quiet hours with string "false" renders Off with no active/armed hint.
    qh_exh = build_quiet_hours_group(_build_ctx(hass, entry, local_now=time(23, 0)))
    _assert_group_contract(qh_exh, label="quiet_hours_exhaust_only_str_false")
    qh_exh_rows = _rows_by_key(qh_exh)
    assert list(qh_exh_rows) == [
        "quiet_hours_enabled",
        "quiet_hours_start",
        "quiet_hours_end",
        "quiet_max_fan_pct",
    ]
    assert qh_exh_rows["quiet_hours_enabled"]["value_display"] == "Off"
    assert qh_exh_rows["quiet_hours_enabled"]["is_modified"] is False
    assert qh_exh_rows["quiet_hours_enabled"].get("effective_hint") is None

    # Circulation-only quiet hours with enabled=True shows active (warn) vs armed (ok) hints.
    _set_entry_fields(
        hass,
        entry,
        data={CONF_DEVICE_BINDINGS: [{"role": "circulation_fan", "control": "fan.aq_circ"}]},
        options={CONF_QUIET_HOURS_ENABLED: True},
    )
    qh_circ_night = build_quiet_hours_group(_build_ctx(hass, entry, local_now=time(23, 0)))
    _assert_group_contract(qh_circ_night, label="quiet_hours_circ_only_active")
    qh_circ_rows = _rows_by_key(qh_circ_night)
    assert list(qh_circ_rows) == [
        "quiet_hours_enabled",
        "quiet_hours_start",
        "quiet_hours_end",
        "quiet_max_circulation_pct",
    ]
    assert qh_circ_rows["quiet_hours_enabled"]["value_display"] == "On"
    assert qh_circ_rows["quiet_hours_enabled"].get("effective_tone") == "warn"

    qh_circ_day = build_quiet_hours_group(_build_ctx(hass, entry, local_now=time(12, 0)))
    assert _rows_by_key(qh_circ_day)["quiet_hours_enabled"].get("effective_tone") == "ok"


async def test_build_auxiliary_safety_group_opt_str_nominal_ppfd_and_dedup(
    hass: HomeAssistant,
) -> None:
    """Auxiliary group enforces opt_str, positive standalone nominal PPFD, strict bool, and dedup."""
    hass.states.async_set("sensor.ax_t", "24.0")
    hass.states.async_set("sensor.ax_h", "55.0")
    hass.states.async_set("sensor.ax_out", "20.0", {"friendly_name": "Outdoor Probe"})

    entry = make_growbox_entry(
        name="Aux Box",
        temp_sensors=("sensor.ax_t",),
        humidity_sensors=("sensor.ax_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Blank/non-string sensor options and non-positive/non-finite nominal PPFD stay hidden.
    for bad_nominal in (None, 0, 0.0, -0.0, -50.0, float("nan"), float("inf"), True, "bad"):
        _set_entry_fields(
            hass,
            entry,
            options={
                CONF_IR_LEAF_TEMP_SENSOR: "   ",
                CONF_TENT_DOOR_SENSOR: "",
                CONF_LEAK_SENSOR: True,
                CONF_PPFD_SENSOR: "  ",
                CONF_NOMINAL_PPFD_UMOL: bad_nominal,
                CONF_CO2_SENSOR: 123,
                CONF_OUTDOOR_WEATHER_ENTITY: "  ",
                CONF_OUTDOOR_HUMIDITY_SENSOR: None,
                CONF_AI_TASK_ENTITY: "\t",
                CONF_POWER_SENSOR: "  ",
            },
        )
        grp_min = build_auxiliary_safety_group(_build_ctx(hass, entry))
        _assert_group_contract(grp_min, label="aux_minimal")
        assert list(_rows_by_key(grp_min)) == [
            "electricity_price_per_kwh",
            "manual_hold_minutes",
        ]

    # Positive standalone nominal PPFD appears without ppfd_sensor; outdoor sensors deduplicate.
    _set_entry_fields(
        hass,
        entry,
        options={
            CONF_NOMINAL_PPFD_UMOL: 850.0,
            CONF_OUTDOOR_WEATHER_ENTITY: "sensor.ax_out",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "SENSOR.AX_OUT",
        },
    )
    grp_standalone = build_auxiliary_safety_group(_build_ctx(hass, entry))
    _assert_group_contract(grp_standalone, label="aux_standalone_ppfd")
    standalone_rows = _rows_by_key(grp_standalone)
    assert "ppfd_sensor" not in standalone_rows
    assert "lux_to_ppfd_factor" not in standalone_rows
    assert "nominal_ppfd_umol" in standalone_rows
    assert standalone_rows["outdoor_sensors"]["value_display"] == "Outdoor Probe"

    # Full auxiliary setup verifies door auto_tending strict bool and full row ordering.
    _set_entry_fields(
        hass,
        entry,
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ax_ir",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.ax_door",
            OPT_AUTO_TENDING_ENABLED: "false",
            CONF_LEAK_SENSOR: "binary_sensor.ax_leak",
            CONF_PPFD_SENSOR: "sensor.ax_ppfd",
            CONF_NOMINAL_PPFD_UMOL: None,
            CONF_CO2_SENSOR: "sensor.ax_co2",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.ax_home",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.ax_out",
            CONF_AI_TASK_ENTITY: "ai_task.ax_ai",
            CONF_POWER_SENSOR: "sensor.ax_power",
        },
    )
    grp_full = build_auxiliary_safety_group(_build_ctx(hass, entry))
    _assert_group_contract(grp_full, label="aux_full")
    full_rows = _rows_by_key(grp_full)
    assert list(full_rows) == [
        "ir_leaf_temp_sensor",
        "tent_door_sensor",
        "auto_tending_enabled",
        "tent_door_open_delay_seconds",
        "leak_sensor",
        "ppfd_sensor",
        "lux_to_ppfd_factor",
        "nominal_ppfd_umol",
        "co2_sensor",
        "outdoor_sensors",
        "ai_task_entity",
        "power_sensors",
        "electricity_price_per_kwh",
        "manual_hold_minutes",
    ]
    assert full_rows["auto_tending_enabled"]["value_display"] == "Off"
    assert full_rows["auto_tending_enabled"]["is_modified"] is False


async def test_build_camera_export_group_bare_str_multi_camera_and_strict_bools(
    hass: HomeAssistant,
) -> None:
    """Camera/export group guards bare strings, formats 1..N cameras, and enforces strict bools."""
    hass.states.async_set("sensor.cm_t", "24.0")
    hass.states.async_set("sensor.cm_h", "55.0")
    hass.states.async_set("camera.cm_two", "idle", {"friendly_name": "Side View"})

    entry = make_growbox_entry(
        name="Camera Box",
        temp_sensors=("sensor.cm_t",),
        humidity_sensors=("sensor.cm_h",),
        options={
            CONF_TENT_CAMERAS: "camera.bare_str_ignored",
            CONF_AUTO_EXPORT_ON_FINISH: "false",
            CONF_AUTO_EXPORT_FORMAT: "markdown",
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Bare string tent_cameras is ignored; auto_export_on_finish string "false" stays Off.
    grp_none = build_camera_export_group(_build_ctx(hass, entry))
    _assert_group_contract(grp_none, label="camera_bare_str")
    rows_none = _rows_by_key(grp_none)
    assert list(rows_none) == ["auto_export_on_finish", "auto_export_format"]
    assert rows_none["auto_export_on_finish"]["value_display"] == "Off"
    assert rows_none["auto_export_on_finish"]["is_modified"] is False

    # Single camera without label/friendly_name deduplicates keyword token; timelapse strict bool.
    _set_entry_fields(
        hass,
        entry,
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.cm_one"}],
            CONF_CAMERA_VIEW: "auto",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: float("nan"),
            CONF_CAMERA_TIMELAPSE_GIF: 0,
            CONF_AUTO_EXPORT_ON_FINISH: True,
        },
    )
    grp_one = build_camera_export_group(_build_ctx(hass, entry))
    _assert_group_contract(grp_one, label="camera_single")
    rows_one = _rows_by_key(grp_one)
    assert list(rows_one) == [
        "tent_camera",
        "camera_view",
        "camera_snapshots_per_day",
        "camera_timelapse_gif",
        "auto_export_on_finish",
        "auto_export_format",
    ]
    assert rows_one["tent_camera"]["value_display"] == "camera.cm_one"
    assert rows_one["tent_camera"]["keywords"].count("camera.cm_one") == 2  # value_display + 1 kw
    assert rows_one["camera_timelapse_gif"]["value_display"] == "On"
    assert rows_one["camera_timelapse_gif"]["is_modified"] is False
    assert rows_one["auto_export_on_finish"]["value_display"] == "On"
    assert rows_one["auto_export_on_finish"]["is_modified"] is True

    # Multiple cameras format localized count and explicit False disables camera_timelapse_gif.
    _set_entry_fields(
        hass,
        entry,
        options={
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.cm_one", "label": "Top Canopy"},
                {"entity_id": "camera.cm_two"},
            ],
            CONF_CAMERA_TIMELAPSE_GIF: False,
        },
    )
    grp_multi = build_camera_export_group(_build_ctx(hass, entry, lang="de"))
    _assert_group_contract(grp_multi, label="camera_multi_de")
    rows_multi = _rows_by_key(grp_multi)
    assert "2 Kameras" in rows_multi["tent_camera"]["value_display"]
    assert "Top Canopy" in rows_multi["tent_camera"]["value_display"]
    assert "Side View" in rows_multi["tent_camera"]["value_display"]
    assert "camera.cm_one" in rows_multi["tent_camera"]["keywords"]
    assert "camera.cm_two" in rows_multi["tent_camera"]["keywords"]
    assert (
        rows_multi["camera_timelapse_gif"]["value_display"]
        == (t_section("de", "settings_hub")["values"]["off"])
    )
    assert rows_multi["camera_timelapse_gif"]["is_modified"] is True
