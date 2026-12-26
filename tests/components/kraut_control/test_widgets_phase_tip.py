"""Unit tests for ``kraut_control/phase_tip`` widget payload builder."""

from __future__ import annotations

import json
import math
from types import MappingProxyType
from typing import Any
from unittest.mock import MagicMock, patch

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_EC_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_ZONE_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_PULSE_SECONDS,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_TEMP_C,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine.models import (
    GrowthPhase,
    ManualTargetMode,
    OperatingMode,
    SubstrateType,
)
from custom_components.kraut_control.frontend.const import WS_TYPE_PHASE_TIP
from custom_components.kraut_control.frontend.schemas import (
    PhaseTipPayload,
    StatusAlertConfigPayload,
)
from custom_components.kraut_control.frontend.widgets.phase_tip import (
    _active_custom_recipe_name,
    _collect_curing_burps,
    _collect_irrigation_context,
    _parse_substrate,
    _safe_bool,
    _safe_burp_rh,
    _safe_option_float,
    _safe_pulse_seconds,
    build_phase_tip_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _assert_valid_phase_tip_payload(
    payload: PhaseTipPayload,
    *,
    label: str,
    visited: set[type[Any]] | None = None,
) -> None:
    """Assert typed-dict schema compliance and strict JSON serializability (no NaN/Inf)."""
    assert_matches_typeddict(payload, PhaseTipPayload, label=label, visited=visited)
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded


def _make_subentry(
    *,
    subentry_id: str,
    subentry_type: str,
    title: str,
    data: dict[str, object],
) -> ConfigSubentry:
    """Construct a ``ConfigSubentry`` for pure helper unit tests."""
    return ConfigSubentry(
        data=MappingProxyType(data),
        subentry_type=subentry_type,
        title=title,
        unique_id=f"uid_{subentry_id}",
        subentry_id=subentry_id,
    )


def test_phase_tip_scalar_and_subentry_helper_guards() -> None:
    """Helper parsers reject non-finite/bool/malformed values and normalize ``-0.0`` and names."""
    # Strict boolean parsing never treats None, strings, or ints as valid booleans.
    assert _safe_bool(True, False) is True
    assert _safe_bool(False, True) is False
    invalid_bools: tuple[object, ...] = (None, "false", "true", 0, 1, [], {})
    for invalid_bool in invalid_bools:
        assert _safe_bool(invalid_bool, True) is True
        assert _safe_bool(invalid_bool, False) is False

    # Numeric option parsing rejects non-finite/bool/overflow and drops IEEE-754 -0.0.
    neg_zero = _safe_option_float(-0.0, -2.0)
    assert neg_zero == 0.0
    assert math.copysign(1.0, neg_zero) > 0.0
    assert _safe_option_float("-0.0", -2.0) == 0.0
    assert math.copysign(1.0, _safe_option_float("-0.0", -2.0)) > 0.0
    assert _safe_option_float("-1.5", -2.0) == -1.5
    for bad_num in (None, True, False, float("nan"), float("inf"), float("-inf"), 10**400, "bad"):
        assert _safe_option_float(bad_num, DEFAULT_DAY_LEAF_TEMP_OFFSET_C) == (
            DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        )

    # Pulse duration matches coordinator bounds [0, 86400], falls back on invalid, drops -0.0.
    for bad_pulse in (None, True, float("nan"), float("inf"), "bad", 10**400):
        assert _safe_pulse_seconds(bad_pulse) == float(DEFAULT_PULSE_SECONDS)
    clamped_neg = _safe_pulse_seconds(-12.5)
    assert clamped_neg == 0.0
    assert math.copysign(1.0, clamped_neg) > 0.0
    clamped_neg_zero = _safe_pulse_seconds(-0.0)
    assert clamped_neg_zero == 0.0
    assert math.copysign(1.0, clamped_neg_zero) > 0.0
    assert _safe_pulse_seconds("15") == 15.0
    assert _safe_pulse_seconds(200_000.0) == 86_400.0

    # Burp threshold validates plausible [1, 100] %RH range, rejecting <=0 and non-finite inputs.
    for bad_rh in (None, False, float("nan"), float("inf"), -0.0, 0.0, 0.9, 100.1, "bad"):
        assert _safe_burp_rh(bad_rh) == float(DEFAULT_CURING_JAR_BURP_RH_PCT)
    assert _safe_burp_rh(1.0) == 1.0
    assert _safe_burp_rh(100.0) == 100.0
    assert _safe_burp_rh("62.5") == 62.5

    # Substrate parser trims/lowercases strings, accepts StrEnum, and rejects invalid tokens.
    assert _parse_substrate(SubstrateType.COCO_ROCKWOOL) is SubstrateType.COCO_ROCKWOOL
    assert _parse_substrate("  LIVING_SOIL  ") is SubstrateType.LIVING_SOIL
    assert _parse_substrate("standard_soil") is SubstrateType.STANDARD_SOIL
    for bad_sub in (None, "", "   ", 42, "hydroponics"):
        assert _parse_substrate(bad_sub) is None

    # Active custom recipe label resolution handles None, missing ID, and valid subentry.
    recipe_sub = _make_subentry(
        subentry_id="rec_1",
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="Fallback Title",
        data={CONF_RECIPE_NAME: "  Fast Bloom  "},
    )
    assert _active_custom_recipe_name(None, {"rec_1": recipe_sub}) is None
    assert _active_custom_recipe_name("deleted_rec", {"rec_1": recipe_sub}) is None
    assert _active_custom_recipe_name("rec_1", {"rec_1": recipe_sub}) == "Fast Bloom"

    # Irrigation & curing subentry collectors skip invalid substrates and never emit "None" names.
    assert _collect_irrigation_context(()) == ([], [])
    assert _collect_curing_burps(()) == []
    irr_subs = (
        _make_subentry(
            subentry_id="z_skip",
            subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
            title="Unknown Sub",
            data={CONF_SUBSTRATE_TYPE: "invalid_substrate", CONF_ZONE_NAME: "Ignored"},
        ),
        _make_subentry(
            subentry_id="z_title",
            subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
            title="  Zone Title Fallback  ",
            data={
                CONF_SUBSTRATE_TYPE: "  COCO_ROCKWOOL ",
                CONF_ZONE_NAME: None,
                CONF_PULSE_SECONDS: -4.0,
            },
        ),
        _make_subentry(
            subentry_id="z_id_only",
            subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
            title="   ",
            data={
                CONF_SUBSTRATE_TYPE: SubstrateType.LIVING_SOIL,
                CONF_ZONE_NAME: "   ",
                CONF_PULSE_SECONDS: 18,
            },
        ),
    )
    subs, pulses = _collect_irrigation_context(irr_subs)
    assert subs == [SubstrateType.COCO_ROCKWOOL, SubstrateType.LIVING_SOIL]
    assert pulses == [
        ("Zone Title Fallback", SubstrateType.COCO_ROCKWOOL, 0.0),
        ("z_id_only", SubstrateType.LIVING_SOIL, 18.0),
    ]

    jar_subs = (
        _make_subentry(
            subentry_id="jar_named",
            subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
            title="Title",
            data={CONF_CONTAINER_NAME: "  Amber Jar  ", CONF_BURP_ALERT_RH_PCT: 61.5},
        ),
        _make_subentry(
            subentry_id="jar_title",
            subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
            title="  Jar Title Fallback ",
            data={CONF_CONTAINER_NAME: None, CONF_BURP_ALERT_RH_PCT: 150.0},
        ),
        _make_subentry(
            subentry_id="jar_id_only",
            subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
            title="   ",
            data={CONF_CONTAINER_NAME: "   ", CONF_BURP_ALERT_RH_PCT: -5.0},
        ),
    )
    assert _collect_curing_burps(jar_subs) == [
        ("Amber Jar", 61.5),
        ("Jar Title Fallback", float(DEFAULT_CURING_JAR_BURP_RH_PCT)),
        ("jar_id_only", float(DEFAULT_CURING_JAR_BURP_RH_PCT)),
    ]


async def test_phase_tip_not_found_unloaded_and_language_fallback(
    hass: HomeAssistant,
) -> None:
    """Missing, unloaded, or blank requests return typed localized ``found=False`` payloads."""
    hass.config.language = "de"

    # Zero entries + blank args inherit HA's configured locale ("de") and generic empty text.
    empty = build_phase_tip_response(hass, language="   ", growbox="   ", entity_id="   ")
    assert empty["found"] is False
    assert empty["language"] == "de"
    assert empty["heading"]
    assert empty["empty_message"]
    _assert_valid_phase_tip_payload(empty, label="phase_tip.empty_de")

    # Regional tag normalizes ("de-AT" -> "de") and explicit unknown growbox is trimmed.
    missing_de = build_phase_tip_response(hass, growbox="  Ghost Box  ", language="de-AT")
    assert missing_de["found"] is False
    assert missing_de["language"] == "de"
    assert "Ghost Box" in missing_de["empty_message"]
    _assert_valid_phase_tip_payload(missing_de, label="phase_tip.missing_de_at")

    # Unsupported language falls back to "en", and unloaded config entries are ignored.
    unloaded = make_growbox_entry(name="Unloaded Tent")
    unloaded.add_to_hass(hass)
    unloaded_res = build_phase_tip_response(hass, growbox="Unloaded Tent", language="fr")
    assert unloaded_res["found"] is False
    assert unloaded_res["language"] == "en"
    assert "Unloaded Tent" in unloaded_res["empty_message"]
    _assert_valid_phase_tip_payload(unloaded_res, label="phase_tip.unloaded_fr")


async def test_phase_tip_cold_boot_context_resolution_and_boolean_parity(
    hass: HomeAssistant,
) -> None:
    """Cold boot (``coord.data is None``), multi-tent lookup, and strict AKF/dome bool parity."""
    hass.config.language = "de"
    hass.states.async_set("sensor.pt_a_t", "24.0")
    hass.states.async_set("sensor.pt_a_h", "66.0")
    hass.states.async_set("sensor.pt_b_t", "23.5")
    hass.states.async_set("sensor.pt_b_h", "52.0")

    # Seedling tent with malformed AKF=None and dome="true" must match coordinator defaults
    # (AKF=True, dome=False) and emit zero phantom RH deviations.
    entry_a = make_growbox_entry(
        name="Seedling Alpha",
        temp_sensors=("sensor.pt_a_t",),
        humidity_sensors=("sensor.pt_a_h",),
        initial_phase=GrowthPhase.SEEDLING.value,
        extra_data={CONF_CARBON_FILTER_INSTALLED: None},
        options={CONF_PROPAGATION_DOME_USED: "true"},
    )
    entry_b = make_growbox_entry(
        name="Auto Beta",
        temp_sensors=("sensor.pt_b_t",),
        humidity_sensors=("sensor.pt_b_h",),
        genetics_type="autoflower",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        carbon_filter_installed=False,
        options={
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            OPT_DAY_TEMP_OFFSET_C: 1.5,
        },
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    await hass.async_block_till_done()
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()

    # Blank args resolve first loaded tent in HA language ("de") with zero phantom deviations.
    res_a = build_phase_tip_response(hass, language="   ", growbox="   ", entity_id="   ")
    assert res_a["found"] is True
    assert res_a["language"] == "de"
    assert res_a["entry_id"] == entry_a.entry_id
    assert res_a["growbox"] == "Seedling Alpha"
    assert res_a["phase"] == "seedling"
    assert res_a["deviations"] == []
    _assert_valid_phase_tip_payload(res_a, label="phase_tip.seedling_strict_bool")

    # Padded uppercase entity_id resolves second tent, and cold boot (coord.data=None) keeps live offsets.
    ent_reg = er.async_get(hass)
    beta_phase_uid = entity_unique_id(entry_b.entry_id, "growth_phase")
    beta_phase_eid = next(
        item.entity_id
        for item in er.async_entries_for_config_entry(ent_reg, entry_b.entry_id)
        if item.unique_id == beta_phase_uid
    )
    coord_b = entry_b.runtime_data.coordinator
    orig_data = coord_b.data
    try:
        coord_b.data = None
        res_b = build_phase_tip_response(
            hass,
            entity_id=f"  {beta_phase_eid.upper()}  ",
            language="en",
        )
    finally:
        coord_b.data = orig_data

    assert res_b["found"] is True
    assert res_b["entry_id"] == entry_b.entry_id
    assert res_b["growbox"] == "Auto Beta"
    assert res_b["phase"] == "early_flower"
    assert res_b["phase_entity_id"] == beta_phase_eid
    dev_labels = {item["label"] for item in res_b["deviations"]}
    assert "Photoperiod" in dev_labels
    assert "Day temp" in dev_labels
    _assert_valid_phase_tip_payload(res_b, label="phase_tip.cold_boot_by_entity")


async def test_phase_tip_custom_recipe_base_phase_alignment_and_manual_mode(
    hass: HomeAssistant,
) -> None:
    """Custom recipe aligns ``phase`` with ``eff_targets.phase``; deleted recipe & manual mode work."""
    hass.states.async_set("sensor.rec_t", "23.0")
    hass.states.async_set("sensor.rec_h", "46.0")

    recipe_id = "01KRAUTRECIPEPHASE01"
    entry = make_growbox_entry(
        name="Recipe Tent",
        temp_sensors=("sensor.rec_t",),
        humidity_sensors=("sensor.rec_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
        subentries_data=[
            {
                "subentry_id": recipe_id,
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Recipe Fallback",
                "unique_id": "phase_tip_recipe_1",
                "data": {
                    CONF_RECIPE_NAME: "Finish Dry-Back",
                    CONF_BASE_PHASE: GrowthPhase.LATE_FLOWER.value,
                    CONF_PHOTOPERIOD_HOURS_ON: 11.0,
                    CONF_DAY_TEMP_LOW_C: 21.0,
                    CONF_DAY_TEMP_HIGH_C: 23.0,
                    CONF_NIGHT_TEMP_LOW_C: 17.5,
                    CONF_NIGHT_TEMP_HIGH_C: 19.5,
                    CONF_TARGET_RH_LOW_PCT: 40.0,
                    CONF_TARGET_RH_HIGH_PCT: 45.0,
                    CONF_TARGET_VPD_LOW_KPA: 1.4,
                    CONF_TARGET_VPD_HIGH_KPA: 1.7,
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    # Simulate base_phase drift (stored active_phase is early_veg while active recipe targets late_flower).
    coord.stored_state.custom_recipe_subentry_id = recipe_id
    res_recipe = build_phase_tip_response(hass, growbox=entry.entry_id, language="en")
    assert res_recipe["found"] is True
    assert res_recipe["phase"] == GrowthPhase.LATE_FLOWER.value
    assert res_recipe["custom_recipe_name"] == "Finish Dry-Back"
    assert "Finish Dry-Back" in res_recipe["phase_title"]
    assert "08" in res_recipe["chapter_label"]
    assert any("Finish Dry-Back" in d["source"] for d in res_recipe["deviations"])
    _assert_valid_phase_tip_payload(res_recipe, label="phase_tip.custom_recipe")

    # Deleted/unknown custom recipe ID falls back cleanly to stored active_phase without crashing.
    coord.stored_state.custom_recipe_subentry_id = "missing_recipe_id"
    res_missing = build_phase_tip_response(hass, growbox="Recipe Tent", language="en")
    assert res_missing["phase"] == GrowthPhase.EARLY_VEG.value
    assert res_missing["custom_recipe_name"] is None
    _assert_valid_phase_tip_payload(res_missing, label="phase_tip.deleted_recipe")

    # OperatingMode.MANUAL (temp_only) reports manual targets and omits VPD metric.
    coord.stored_state.custom_recipe_subentry_id = None
    coord.stored_state.operating_mode = OperatingMode.MANUAL
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            OPT_MANUAL_TARGET_MODE: ManualTargetMode.TEMP_ONLY.value,
            OPT_MANUAL_TARGET_TEMP_C: 26.5,
        },
    )
    await hass.async_block_till_done()
    res_manual = build_phase_tip_response(hass, growbox="Recipe Tent", language="en")
    target_keys = {t["key"] for t in res_manual["targets"]}
    assert "temp" in target_keys
    assert "rh" in target_keys
    assert "vpd" not in target_keys
    assert any(d["label"] == "Day temp" for d in res_manual["deviations"])
    _assert_valid_phase_tip_payload(res_manual, label="phase_tip.manual_mode")


async def test_phase_tip_corrupted_options_alerts_cache_and_ws_handler(
    hass: HomeAssistant,
) -> None:
    """Corrupted options stay JSON-safe, alert lookups share one ER scan, and WS handler works."""
    hass.states.async_set("sensor.full_t", "24.0")
    hass.states.async_set("sensor.full_h", "50.0")
    hass.states.async_set("fan.full_exh", "on", {"percentage": 45})
    hass.states.async_set("binary_sensor.full_leak", "off")
    hass.states.async_set("sensor.full_rt", "21.0")
    hass.states.async_set("sensor.full_rh", "48.0")
    hass.states.async_set("sensor.full_vwc", "50.0")
    hass.states.async_set("sensor.full_ec", "1.4")
    hass.states.async_set("switch.full_pump", "off")
    hass.states.async_set("sensor.full_jar_rh", "62.0")

    entry = make_growbox_entry(
        name="Alerts & Guards Tent",
        temp_sensors=("sensor.full_t",),
        humidity_sensors=("sensor.full_h",),
        exhaust_fan="fan.full_exh",
        carbon_filter_installed=True,
        options={
            CONF_LEAK_SENSOR: "binary_sensor.full_leak",
            CONF_SHOW_FIELD_GUIDE: True,
            CONF_REGISTER_SIDEBAR_DASHBOARD: True,
            CONF_AUTOFLOWER_HOURS_ON: float("nan"),
            CONF_DAY_LEAF_TEMP_OFFSET_C: -0.0,
            CONF_NIGHT_LEAF_TEMP_OFFSET_C: float("inf"),
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTPTLUNG00001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": "pt_guard_room_1",
                "data": {
                    CONF_ROOM_NAME: "Grow Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.full_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.full_rh"],
                },
            },
            {
                "subentry_id": "01KRAUTPTIRR000001",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco Fallback Title",
                "unique_id": "pt_guard_irr_1",
                "data": {
                    CONF_ZONE_NAME: None,
                    CONF_SUBSTRATE_TYPE: "  COCO_ROCKWOOL  ",
                    CONF_IRRIGATION_MODE: "moisture_autopilot",
                    CONF_IRRIGATION_ACTUATOR: "switch.full_pump",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.full_vwc",
                    CONF_EC_SENSOR: "sensor.full_ec",
                    CONF_PULSE_SECONDS: -5.0,
                },
            },
            {
                "subentry_id": "01KRAUTPTJAR000001",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar Fallback Title",
                "unique_id": "pt_guard_jar_1",
                "data": {
                    CONF_CONTAINER_NAME: "   ",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.full_jar_rh",
                    CONF_BURP_ALERT_RH_PCT: 250.0,
                },
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Enable carbon_filter_wear_hours and disable growth_phase to verify entity registry gating.
    ent_reg = er.async_get(hass)
    for item in er.async_entries_for_config_entry(ent_reg, entry.entry_id):
        if item.unique_id == entity_unique_id(entry.entry_id, "carbon_filter_wear_hours"):
            ent_reg.async_update_entity(item.entity_id, disabled_by=None)
        elif item.unique_id == entity_unique_id(entry.entry_id, "growth_phase"):
            ent_reg.async_update_entity(item.entity_id, disabled_by=er.RegistryEntryDisabler.USER)

    # Verify _scoped_entity_registry_cache bounds registry scans (1 for ctx map + 1 for alerts).
    orig_entries_for_cfg = er.async_entries_for_config_entry
    scan_count = 0

    def _counting_entries(
        registry: er.EntityRegistry, config_entry_id: str
    ) -> list[er.RegistryEntry]:
        nonlocal scan_count
        scan_count += 1
        return orig_entries_for_cfg(registry, config_entry_id)

    with patch.object(er, "async_entries_for_config_entry", side_effect=_counting_entries):
        res = build_phase_tip_response(hass, growbox="Alerts & Guards Tent", language="en")

    assert scan_count == 2
    assert res["found"] is True
    assert res["phase_entity_id"] is None
    assert res["status_entity_id"] is not None
    assert res["field_guide_path"] == "/kraut-control/field-guide"
    assert isinstance(res["status_alerts"], list)

    visited: set[type[Any]] = set()
    _assert_valid_phase_tip_payload(res, label="phase_tip.corrupted_and_alerts", visited=visited)
    assert StatusAlertConfigPayload in visited

    # Verify blank/None names never leak "None", negative pulse clamps to 0 s, out-of-range burp falls back.
    dev_by_label = {d["label"]: d for d in res["deviations"]}
    assert all("None" not in label for label in dev_by_label)
    assert "Irrigation pulse (Coco Fallback Title)" in dev_by_label
    assert dev_by_label["Irrigation pulse (Coco Fallback Title)"]["configured"] == "0 s"
    assert not any("Jar Fallback Title" in label for label in dev_by_label)
    leaf_dev = dev_by_label["Leaf temp offset"]
    assert leaf_dev["configured"].startswith("0\u00a0°C /")

    # Verify alerts carry expected kinds, thresholds, and standalone navigation paths.
    alerts_by_kind = {a.get("kind"): a for a in res["status_alerts"]}
    assert "carbon_filter_replace" in alerts_by_kind
    assert alerts_by_kind["carbon_filter_replace"]["error_above"] == float(
        CARBON_FILTER_WEAR_RECOMMENDED_HOURS
    )
    assert alerts_by_kind["carbon_filter_replace"]["navigation_path"] == (
        "/kraut-control/alerts_guards_tent-journal"
    )
    assert alerts_by_kind["lung_room_mold_risk"]["navigation_path"] == "/kraut-control/lung-rooms"
    assert alerts_by_kind["device_fault"]["navigation_path"] == (
        "/kraut-control/alerts_guards_tent-devices"
    )

    # Disabling sidebar dashboard clears field_guide_path and strips alert navigation paths.
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
    )
    await hass.async_block_till_done()
    no_sidebar = build_phase_tip_response(hass, growbox="Alerts & Guards Tent", language="en")
    assert no_sidebar["field_guide_path"] is None
    assert all("navigation_path" not in alert for alert in no_sidebar["status_alerts"])
    _assert_valid_phase_tip_payload(no_sidebar, label="phase_tip.no_sidebar")

    # Exercise the registered kraut_control/phase_tip WebSocket handler end-to-end.
    ws_handler, ws_schema = hass.data["websocket_api"][WS_TYPE_PHASE_TIP]
    conn = MagicMock()
    ws_handler(
        hass,
        conn,
        ws_schema(
            {
                "id": 91,
                "type": WS_TYPE_PHASE_TIP,
                "growbox": "Alerts & Guards Tent",
                "language": "de",
            }
        ),
    )
    conn.send_result.assert_called_once()
    msg_id, ws_payload = conn.send_result.call_args[0]
    assert msg_id == 91
    assert ws_payload["found"] is True
    assert ws_payload["language"] == "de"
    _assert_valid_phase_tip_payload(ws_payload, label="phase_tip.ws_handler")
