"""Tests for the bilingual Kraut Growing Field Guide, dashboard integration, and handbook files."""

from __future__ import annotations

import json
import re
from pathlib import Path
from types import MappingProxyType

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_DAILY_MAX_SECONDS,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_ZONE_NAME,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    FIELD_GUIDE_VIEW_PATH,
    IRRIGATION_MODE_INTERVAL,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine.models import (
    GeneticsType,
    GrowthPhase,
    SubstrateType,
)
from custom_components.kraut_control.engine.profiles import (
    PHASE_PROFILES,
    SUBSTRATE_PROFILES,
    ppfd_from_dli,
)
from custom_components.kraut_control.frontend import build_dashboard_config
from custom_components.kraut_control.frontend.field_guide import (
    CHAPTERS,
    build_field_guide_card_config,
    build_field_guide_view,
    build_phase_tip_markdown,
    chapter_url,
    cockpit_guide_heading,
    normalize_guide_language,
    serialize_phase_reference,
    serialize_substrate_reference,
)

_REPO_ROOT = Path(__file__).resolve().parents[3]
_GUIDE_DIR = _REPO_ROOT / "docs" / "guide"
_GFM_SLUG_STRIP_RE = re.compile(r"[\u2000-\u206F\u2E00-\u2E7F'\"!#$%&()*+,./:;<=>?@\[\\\]^`{|}~]")
_HEADING_RE = re.compile(r"^#{1,6}\s+(.+?)\s*$", re.MULTILINE)
_LINK_RE = re.compile(r"\[([^\]]+)\]\(([^)]+)\)")


def _gfm_slug(heading: str) -> str:
    cleaned = heading.strip().lower().replace("`", "")
    cleaned = _GFM_SLUG_STRIP_RE.sub("", cleaned)
    return cleaned.replace(" ", "-")


def test_field_guide_handbook_files_links_and_profile_sync() -> None:
    """Verify every handbook file, relative link, GFM heading anchor, and profile table sync."""
    assert (_GUIDE_DIR / "README.md").is_file()
    assert (_GUIDE_DIR / "en" / "README.md").is_file()
    assert (_GUIDE_DIR / "de" / "README.md").is_file()

    for chapter in CHAPTERS:
        en_path = _GUIDE_DIR / "en" / chapter.en_file
        de_path = _GUIDE_DIR / "de" / chapter.de_file
        assert en_path.is_file(), f"Missing English chapter {en_path}"
        assert de_path.is_file(), f"Missing German chapter {de_path}"
        assert chapter_url(chapter.key, "en").endswith(f"/en/{chapter.en_file}")
        assert chapter_url(chapter.key, "de").endswith(f"/de/{chapter.de_file}")

    md_files = sorted(_GUIDE_DIR.rglob("*.md"))
    assert len(md_files) == 23
    disallowed_term = "ca" + "nna" + "bi" + "s"
    for md_file in md_files:
        text = md_file.read_text(encoding="utf-8")
        assert disallowed_term not in text.lower(), f"Disallowed term in {md_file}"
        slugs = {_gfm_slug(m.group(1)) for m in _HEADING_RE.finditer(text)}
        for _, target in _LINK_RE.findall(text):
            if target.startswith(("http://", "https://")):
                continue
            if target.startswith("#"):
                assert target[1:] in slugs, f"Broken anchor {target} in {md_file}"
            else:
                path_part, _, frag = target.partition("#")
                resolved = (md_file.parent / path_part).resolve()
                assert resolved.is_file(), f"Broken link {target} in {md_file}"
                if frag:
                    target_slugs = {
                        _gfm_slug(m.group(1))
                        for m in _HEADING_RE.finditer(resolved.read_text(encoding="utf-8"))
                    }
                    assert frag in target_slugs, f"Broken cross-file anchor {target} in {md_file}"

    # Verify Chapter 02 PPFD tables match exact ppfd_from_dli() calculations
    flw_dli = PHASE_PROFILES[GrowthPhase.EARLY_FLOWER].target_dli_mol_m2_d
    assert flw_dli is not None
    expected_12h = (
        f"{round(ppfd_from_dli(flw_dli.low, 12.0))}–{round(ppfd_from_dli(flw_dli.high, 12.0))}"
    )
    expected_18h = (
        f"{round(ppfd_from_dli(flw_dli.low, 18.0))}–{round(ppfd_from_dli(flw_dli.high, 18.0))}"
    )
    for ch02 in (
        _GUIDE_DIR / "en" / "02-light-and-photosynthesis.md",
        _GUIDE_DIR / "de" / "02-licht-und-photosynthese.md",
    ):
        ch02_text = ch02.read_text(encoding="utf-8")
        assert expected_12h in ch02_text
        assert expected_18h in ch02_text


def test_field_guide_metadata_and_markdown_bilingual_coverage() -> None:
    """Verify language normalization, decimal formatting, AKF caps, and bilingual builders."""
    assert normalize_guide_language("de-DE") == "de"
    assert normalize_guide_language("DE") == "de"
    assert normalize_guide_language("en-US") == "en"
    assert normalize_guide_language("fr") == "en"
    assert normalize_guide_language(None) == "en"

    assert cockpit_guide_heading("en") == "Field Guide · Phase Tip"
    assert cockpit_guide_heading("de") == "Kraut-Guide · Phasen-Tipp"

    phases = serialize_phase_reference()
    assert len(phases) == len(PHASE_PROFILES)
    by_phase = {row["phase"]: row for row in phases}
    assert by_phase["seedling"]["target_rh_pct"] == [65.0, 68.0]
    assert by_phase["seedling"]["unclipped_rh_pct"] == [65.0, 72.0]
    assert by_phase["seedling"]["akf_rh_cap_active"] is True
    assert by_phase["early_flower"]["ppfd_12h"] is not None
    assert by_phase["seedling"]["ppfd_12h"] is None
    assert by_phase["drying"]["dli_mol_m2_d"] is None
    assert by_phase["curing"]["leaf_vpd_kpa"] is None

    phases_dome = serialize_phase_reference(autoflower_hours_on=20.0, propagation_dome_used=True)
    seedling_dome = {r["phase"]: r for r in phases_dome}["seedling"]
    assert seedling_dome["target_rh_pct"] == [65.0, 72.0]
    assert seedling_dome["akf_rh_cap_active"] is False
    assert seedling_dome["autoflower_h"] == 20.0

    substrates = serialize_substrate_reference()
    assert len(substrates) == len(SUBSTRATE_PROFILES)
    living_sub = next(s for s in substrates if s["substrate"] == "living_soil")
    assert living_sub["ec_veg"] == "Water / Organic"
    assert living_sub["de_ec_veg"] == "Wasser / Organisch"

    # Regression for .5 banker's rounding, localized DE commas, AKF capping, 60/60 note & advance cues
    veg_en = build_phase_tip_markdown(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
    )
    veg_de = build_phase_tip_markdown(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="de",
    )
    assert "24.5–25.5 °C" in veg_en
    assert "0.80–1.00 kPa" in veg_en
    assert "24,5–25,5 °C" in veg_de
    assert "0,80–1,00 kPa" in veg_de

    seedling_akf = build_phase_tip_markdown(
        GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
        carbon_filter_installed=True,
    )
    seedling_unclipped = build_phase_tip_markdown(
        GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
        carbon_filter_installed=False,
    )
    assert "65–68% RH" in seedling_akf
    assert "65–72% RH" in seedling_unclipped

    for lang in ("en", "de"):
        advance_marker = "**When to advance:**" if lang == "en" else "**Wann weiter:**"
        for phase in GrowthPhase:
            tip_photo = build_phase_tip_markdown(
                phase,
                genetics=GeneticsType.PHOTOPERIOD,
                substrates=[SubstrateType.COCO_ROCKWOOL, SubstrateType.COCO_ROCKWOOL],
                language=lang,
            )
            tip_auto = build_phase_tip_markdown(
                phase,
                genetics=GeneticsType.AUTOFLOWER,
                substrates=[SubstrateType.LIVING_SOIL, SubstrateType.STANDARD_SOIL],
                language=lang,
                autoflower_hours_on=20.0,
                custom_recipe_name="Custom Kush",
                propagation_dome_used=True,
            )
            assert "Coco" in tip_photo
            assert "Living Soil" in tip_auto
            assert "(Custom Kush)" in tip_auto
            assert advance_marker in tip_photo
            if phase is GrowthPhase.DRYING:
                assert "60 °F" in tip_photo

    card_minimal = build_field_guide_card_config(language="en")
    assert card_minimal["type"] == "custom:kraut-control-field-guide-card"
    assert "active_phase" not in card_minimal
    assert "active_substrate" not in card_minimal
    assert "active_genetics" not in card_minimal
    assert "autoflower_hours_on" not in card_minimal

    card_full = build_field_guide_card_config(
        language="de-AT",
        active_phase=GrowthPhase.LATE_FLOWER,
        active_substrate=SubstrateType.COCO_ROCKWOOL,
        active_genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=20.0,
        active_entries=[
            {"name": "Tent A", "phase": "late_flower", "substrates": ["coco_rockwool"]}
        ],
        live_telemetry={"air_temp_c": 24.0, "rh_pct": 50.0},
    )
    assert card_full["language"] == "de"
    assert card_full["active_phase"] == "late_flower"
    assert card_full["active_substrate"] == "coco_rockwool"
    assert card_full["active_genetics"] == "autoflower"
    assert card_full["autoflower_hours_on"] == 20.0
    assert len(card_full["active_entries"]) == 1
    assert card_full["live_telemetry"]["air_temp_c"] == 24.0

    view_de = build_field_guide_view(
        language="de",
        active_phase=GrowthPhase.EARLY_VEG,
        active_substrate=SubstrateType.STANDARD_SOIL,
    )
    assert view_de["path"] == FIELD_GUIDE_VIEW_PATH
    assert view_de["title"] == "Kraut-Guide"
    assert len(view_de["sections"]) == 1


async def test_dashboard_field_guide_bilingual_toggle_and_path_collision(
    hass: HomeAssistant,
) -> None:
    """Verify EN/DE dashboard guide rendering, custom recipes, multi-tent context, and toggle."""
    hass.states.async_set("sensor.fg_t", "24.0")
    hass.states.async_set("sensor.fg_h", "55.0")
    hass.states.async_set("sensor.fg_ppfd", "650.0")
    hass.states.async_set("valve.fg_pump", "closed", {"supported_features": 0})

    # Name the growbox "Field Guide" to exercise path reservation & fallback non-string genetics
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Field Guide",
        unique_id="field_guide_tent",
        data={
            CONF_NAME: "Field Guide",
            CONF_TEMP_SENSORS: ["sensor.fg_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.fg_h"],
            CONF_GENETICS_TYPE: 123,  # non-string fallback branch
            CONF_INITIAL_PHASE: "seedling",
            CONF_PHASE_DAY: 5,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_SHOW_FIELD_GUIDE: True,
            CONF_PPFD_SENSOR: "sensor.fg_ppfd",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Pot Zone",
                "unique_id": "pot_zone",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Pot Zone",
                        CONF_IRRIGATION_ACTUATOR: "valve.fg_pump",
                        CONF_SUBSTRATE_TYPE: "living_soil",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                        CONF_INTERVAL_HOURS: 24,
                        CONF_PULSE_SECONDS: 15,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                        CONF_DAILY_MAX_SECONDS: 180,
                    }
                ),
            },
            {
                "subentry_id": "custom_recipe_1",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Clone Boost",
                "unique_id": "clone_boost",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Clone Boost",
                        CONF_BASE_PHASE: "seedling",
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Activate custom recipe to exercise custom_recipe_name in cockpit phase tip
    await entry.runtime_data.coordinator.async_select_phase_option("recipe:custom_recipe_1")
    await hass.async_block_till_done()

    # German Home Assistant language renders localized Kraut-Guide tab & effective AKF-capped RH
    hass.config.language = "de"
    dash_de = build_dashboard_config(hass)
    paths = [v["path"] for v in dash_de["views"]]
    assert len(paths) == len(set(paths)) == 2
    assert paths[-1] == FIELD_GUIDE_VIEW_PATH
    assert dash_de["views"][-1]["title"] == "Kraut-Guide"
    assert dash_de["views"][0]["sections"][-1]["cards"][0]["heading"] == "Kraut-Guide · Phasen-Tipp"
    tip_md = dash_de["views"][0]["sections"][-1]["cards"][1]["content"]
    assert "65–68% rF" in tip_md
    assert "(Clone Boost)" in tip_md

    # Add a second autoflower growbox to verify multi-tent active_entries & autoflower hours
    entry2 = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Auto Tent",
        unique_id="auto_tent_2",
        data={
            CONF_NAME: "Auto Tent",
            CONF_TEMP_SENSORS: ["sensor.fg_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.fg_h"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_SHOW_FIELD_GUIDE: True,
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            CONF_PROPAGATION_DOME_USED: True,
        },
    )
    entry2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry2.entry_id)
    await hass.async_block_till_done()

    dash_multi = build_dashboard_config(hass)
    guide_card = dash_multi["views"][-1]["sections"][0]["cards"][1]
    assert len(guide_card["active_entries"]) == 2
    assert guide_card["live_telemetry"]["ppfd"] == 650

    await hass.config_entries.async_unload(entry2.entry_id)
    await hass.config_entries.async_remove(entry2.entry_id)
    await hass.async_block_till_done()

    # Disabling show_field_guide hides both the cockpit tip section and the Field Guide tab
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_SHOW_FIELD_GUIDE: False},
    )
    await hass.async_block_till_done()

    dash_hidden = build_dashboard_config(hass)
    assert len(dash_hidden["views"]) == 1
    assert all(v["path"] != FIELD_GUIDE_VIEW_PATH for v in dash_hidden["views"])
    assert all(
        sec["cards"][0].get("heading") != "Kraut-Guide · Phasen-Tipp"
        for sec in dash_hidden["views"][0]["sections"]
    )

    # Also verify non-string/unknown substrate & None coordinator data fallback safely
    sub = entry.runtime_data.coordinator.irrigation_zone_subentries[0]
    hass.config_entries.async_update_subentry(
        entry,
        sub,
        data={**sub.data, CONF_SUBSTRATE_TYPE: "unknown_substrate"},
    )
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_SHOW_FIELD_GUIDE: True},
    )
    await hass.async_block_till_done()
    entry.runtime_data.coordinator.data = None
    hass.config.language = "en"
    dash_en = build_dashboard_config(hass)
    assert dash_en["views"][-1]["title"] == "Field Guide"
    card_cfg = dash_en["views"][-1]["sections"][0]["cards"][1]
    assert "active_substrate" not in card_cfg
    assert "live_telemetry" not in card_cfg


def _parse_js_fallback_array(source: str, const_name: str) -> list[dict[str, object]]:
    """Parse a plain JS object-literal array constant (``const NAME = [...];``) into Python."""
    match = re.search(rf"^const {const_name} = (\[.*?^\]);", source, re.MULTILINE | re.DOTALL)
    assert match is not None, f"{const_name} not found in field guide card"
    literal = re.sub(r"^(\s*)([A-Za-z_]\w*):", r'\1"\2":', match.group(1), flags=re.MULTILINE)
    literal = re.sub(r",(\s*[\]}])", r"\1", literal)
    parsed = json.loads(literal)
    assert isinstance(parsed, list)
    return parsed


def test_field_guide_card_fallback_data_matches_python_profiles() -> None:
    """Keep the JS card's offline fallback tables in sync with PHASE/SUBSTRATE_PROFILES."""
    card_js = (
        _REPO_ROOT / "custom_components/kraut_control/frontend/kraut-control-field-guide-card.js"
    ).read_text(encoding="utf-8")

    expected_phases = {row["phase"]: row for row in serialize_phase_reference()}
    fallback_phases = _parse_js_fallback_array(card_js, "FALLBACK_PHASES")
    assert [row["phase"] for row in fallback_phases] == list(expected_phases)
    for row in fallback_phases:
        expected = expected_phases[str(row["phase"])]
        for key, value in row.items():
            assert value == expected[key], f"FALLBACK_PHASES[{row['phase']}].{key} drifted"

    expected_subs = {row["substrate"]: row for row in serialize_substrate_reference()}
    fallback_subs = _parse_js_fallback_array(card_js, "FALLBACK_SUBSTRATES")
    assert [row["substrate"] for row in fallback_subs] == list(expected_subs)
    for row in fallback_subs:
        expected = expected_subs[str(row["substrate"])]
        for key, value in row.items():
            assert value == expected[key], f"FALLBACK_SUBSTRATES[{row['substrate']}].{key} drifted"

    # Verify inline 60/60 checklist + explanation and subtle support links exist in the JS card
    assert "60 °F" in card_js
    assert "drying_checklist_title" in card_js
    assert "https://github.com/sponsors/manndreas" in card_js
    assert "https://ko-fi.com/manndreas" in card_js
