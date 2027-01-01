"""Tests for the bilingual Kraut Growing Field Guide, dashboard integration, and handbook files."""

from __future__ import annotations

import json
import math
import re
import unicodedata
import xml.etree.ElementTree as ET
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from types import MappingProxyType
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.const import (
    CAMERA_VIEW_LIVE,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_VIEW,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_GENETICS_TYPE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    IRRIGATION_MODE_INTERVAL,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_VPD_OFFSET_KPA,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.docs_links import (
    _read_manifest_version,
    docs_git_ref,
    docs_guide_base_url,
    docs_hardware_recipes_url,
    export_schema_url,
    resolve_docs_ref,
)
from custom_components.kraut_control.engine.models import (
    GeneticsType,
    GrowthPhase,
    RangeBand,
    SubstrateType,
)
from custom_components.kraut_control.engine.profiles import (
    PHASE_PROFILES,
    SUBSTRATE_PROFILES,
    ppfd_from_dli,
    resolve_effective_targets,
)
from custom_components.kraut_control.frontend import (
    async_setup_frontend,
    build_dashboard_config,
    build_field_guide_payload,
    build_phase_tip_response,
    build_section_config,
    build_view_config,
)
from custom_components.kraut_control.frontend.const import (
    FIELD_GUIDE_VIEW_PATH,
    WS_TYPE_DASHBOARD_CONFIG,
    WS_TYPE_FIELD_GUIDE_CONFIG,
    WS_TYPE_PHASE_TIP,
)
from custom_components.kraut_control.frontend.field_guide import (
    CHAPTERS,
    PhaseTipContent,
    _fmt_schedule,
    build_field_guide_card_config,
    build_field_guide_view,
    build_phase_tip_payload,
    chapter_file,
    chapter_title,
    chapter_url,
    cockpit_guide_heading,
    compute_tent_guide_deviations,
    serialize_phase_reference,
    serialize_substrate_reference,
)
from custom_components.kraut_control.frontend.schemas import (
    DeviationRecord,
    FieldGuideConfig,
    PhaseReference,
    PhaseTipPayload,
    SubstrateReference,
)
from custom_components.kraut_control.i18n import format_int, normalize_language

from ._helpers import FakeWsConnection, assert_matches_typeddict, make_growbox_entry

_REPO_ROOT = Path(__file__).resolve().parents[3]
_GUIDE_DIR = _REPO_ROOT / "docs" / "guide"
_GFM_SLUG_STRIP_RE = re.compile(r"[\u2000-\u206F\u2E00-\u2E7F'\"!#$%&()*+,./:;<=>?@\[\\\]^`{|}~]")
_HEADING_RE = re.compile(r"^#{1,6}\s+(.+?)\s*$", re.MULTILINE)
_LINK_RE = re.compile(r"\[([^\]]+)\]\(([^)]+)\)")


def _gfm_slug(heading: str) -> str:
    cleaned = heading.strip().lower().replace("`", "")
    cleaned = _LINK_RE.sub(r"\1", cleaned)
    cleaned = _GFM_SLUG_STRIP_RE.sub("", cleaned)
    cleaned = "".join(
        ch for ch in cleaned if ch in (" ", "-", "_") or unicodedata.category(ch)[0] in ("L", "N")
    )
    return cleaned.replace(" ", "-")


def test_field_guide_handbook_files_links_and_profile_sync() -> None:
    """Verify every handbook file, relative link, GFM heading anchor, and profile table sync."""
    assert (_GUIDE_DIR / "README.md").is_file()
    assert (_GUIDE_DIR / "en" / "README.md").is_file()
    assert (_GUIDE_DIR / "de" / "README.md").is_file()

    for chapter in CHAPTERS:
        en_file = chapter_file(chapter.key, "en")
        de_file = chapter_file(chapter.key, "de")
        en_path = _GUIDE_DIR / "en" / en_file
        de_path = _GUIDE_DIR / "de" / de_file
        assert en_path.is_file(), f"Missing English chapter {en_path}"
        assert de_path.is_file(), f"Missing German chapter {de_path}"
        assert chapter_url(chapter.key, "en").endswith(f"/en/{en_file}")
        assert chapter_url(chapter.key, "de").endswith(f"/de/{de_file}")

    md_files = sorted(_GUIDE_DIR.rglob("*.md"))
    assert len(md_files) == 37

    # Verify EN/DE dedicated glossary structural parity and JS card sync
    en_gloss = (_GUIDE_DIR / "en" / "glossary.md").read_text(encoding="utf-8")
    de_gloss = (_GUIDE_DIR / "de" / "glossar.md").read_text(encoding="utf-8")
    en_cats = [line for line in en_gloss.splitlines() if line.startswith("## ")]
    de_cats = [line for line in de_gloss.splitlines() if line.startswith("## ")]
    en_terms = [line for line in en_gloss.splitlines() if line.startswith("- **")]
    de_terms = [line for line in de_gloss.splitlines() if line.startswith("- **")]
    assert len(en_cats) == len(de_cats) == 7
    assert len(en_terms) == len(de_terms) == 103
    assert "./glossary.md" in (_GUIDE_DIR / "en" / "README.md").read_text(encoding="utf-8")
    assert "./glossar.md" in (_GUIDE_DIR / "de" / "README.md").read_text(encoding="utf-8")

    frontend_src = _REPO_ROOT / "frontend" / "src"
    bundle_dir = _REPO_ROOT / "custom_components" / "kraut_control" / "frontend" / "bundle"
    bundle_js = bundle_dir / "kraut-control-strategy.js"
    chunk_files = list((bundle_dir / "chunks").glob("*.js"))
    assert bundle_js.is_file() and 2_000 < bundle_js.stat().st_size < 50_000
    assert len(chunk_files) >= 5
    assert sum(p.stat().st_size for p in chunk_files) > 100_000
    ts_card = (frontend_src / "cards" / "field_guide" / "field-guide-card.ts").read_text(
        encoding="utf-8"
    )
    ts_calc = (frontend_src / "cards" / "field_guide" / "tabs" / "calculators.ts").read_text(
        encoding="utf-8"
    )
    ts_svgs = (frontend_src / "cards" / "field_guide" / "svgs.ts").read_text(encoding="utf-8")
    ts_physics = (frontend_src / "cards" / "field_guide" / "physics.ts").read_text(encoding="utf-8")
    assert "./tabs/diagnostics.ts" in ts_card
    fg_locale_dir = _REPO_ROOT / "custom_components" / "kraut_control" / "locale" / "field_guide"
    en_fg = json.loads((fg_locale_dir / "en.json").read_text(encoding="utf-8"))
    de_fg = json.loads((fg_locale_dir / "de.json").read_text(encoding="utf-8"))
    assert len(en_fg["glossary"]) == len(de_fg["glossary"]) == len(en_terms)

    en_symptoms = [s for z in en_fg["triage_zones"] for s in z["symptoms"]]
    de_symptoms = [s for z in de_fg["triage_zones"] for s in z["symptoms"]]
    assert len(en_symptoms) == len(de_symptoms) == 27
    for en_sym, de_sym in zip(en_symptoms, de_symptoms, strict=True):
        assert en_sym["id"] == de_sym["id"]
        assert en_sym["confused"] and de_sym["confused"]
        assert re.search(
            rf"^\s*{re.escape(en_sym['id'])}:\s*\(g\)\s*=>",
            ts_svgs,
            re.MULTILINE,
        ), f"Missing SVG renderer for {en_sym['id']}"

    guide_svgs = sorted((_REPO_ROOT / "docs" / "images" / "guide").glob("*.svg"))
    assert len(guide_svgs) == 32
    assert (
        _REPO_ROOT / "docs" / "images" / "guide" / "ch06-ph-nutrient-availability-en.svg"
    ).is_file()
    assert (
        _REPO_ROOT / "docs" / "images" / "guide" / "ch06-ph-nutrient-availability-de.svg"
    ).is_file()
    assert (
        _REPO_ROOT / "docs" / "images" / "guide" / "ch08-diagnostics-pests-and-ipm-en.svg"
    ).is_file()
    assert (
        _REPO_ROOT / "docs" / "images" / "guide" / "ch08-diagnostics-pests-and-ipm-de.svg"
    ).is_file()

    # Verify EN/DE reference counts, DOI link parity, and inline citations across chapters
    doi_re = re.compile(r"https://doi\.org/10\.\d{4,9}/[^\s)]+")
    inline_year_re = re.compile(r"\b(?:19|20)\d\d[a-b]?\b")
    for chapter in CHAPTERS:
        en_body, en_sep, en_refs = (
            (_GUIDE_DIR / "en" / chapter_file(chapter.key, "en"))
            .read_text(encoding="utf-8")
            .partition("## Scientific References")
        )
        de_body, de_sep, de_refs = (
            (_GUIDE_DIR / "de" / chapter_file(chapter.key, "de"))
            .read_text(encoding="utf-8")
            .partition("## Wissenschaftliche Quellen")
        )
        assert en_sep and de_sep, f"Missing references heading in {chapter.key}"
        en_ref_lines = [ln for ln in en_refs.splitlines() if ln.startswith("- ")]
        de_ref_lines = [ln for ln in de_refs.splitlines() if ln.startswith("- ")]
        assert len(en_ref_lines) == len(de_ref_lines) >= 3, (
            f"Reference count mismatch in {chapter.key}"
        )
        en_dois = doi_re.findall(en_refs)
        de_dois = doi_re.findall(de_refs)
        assert en_dois == de_dois and len(en_dois) >= 2, f"DOI parity mismatch in {chapter.key}"
        assert len(inline_year_re.findall(en_body)) >= 2, (
            f"Missing inline cites in EN {chapter.key}"
        )
        assert len(inline_year_re.findall(de_body)) >= 2, (
            f"Missing inline cites in DE {chapter.key}"
        )

    # Verify TS Night-Spike / Air-Exchange constants stay synced with engine/psychrometrics.py
    assert "const WATER_VAPOR_DENSITY_FACTOR = 2166.74;" in ts_physics
    assert "export function absHumidityGm3(" in ts_physics
    assert "export function estimateRhAtTemp(" in ts_physics
    assert "export function calcRoMix(" in ts_physics
    assert 'data-dlimode="dli_to_ppfd"' in ts_calc
    disallowed_terms_re = re.compile(
        r"(?<!s)" + "ca" + "nna" + "b" + r"|" + "ma" + "ri" + "ju" + r"|" + "ma" + "ri" + "hu",
        re.IGNORECASE,
    )
    for md_file in md_files:
        text = md_file.read_text(encoding="utf-8")
        assert not disallowed_terms_re.search(text), f"Disallowed term in {md_file}"
        slugs = _heading_slugs(md_file)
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
                    assert frag in _heading_slugs(resolved), (
                        f"Broken cross-file anchor {target} in {md_file}"
                    )
    for svg_file in sorted((_REPO_ROOT / "docs" / "images").rglob("*.svg")):
        svg_text = svg_file.read_text(encoding="utf-8")
        assert not disallowed_terms_re.search(svg_text), f"Disallowed term in {svg_file}"
        svg_root = ET.fromstring(svg_text)
        assert svg_root.tag == "{http://www.w3.org/2000/svg}svg", f"Invalid SVG root in {svg_file}"

    # Verify Chapter 03 PPFD tables match exact ppfd_from_dli() calculations
    flw_dli = PHASE_PROFILES[GrowthPhase.EARLY_FLOWER].target_dli_mol_m2_d
    assert flw_dli is not None
    ppfd_12h_lo = ppfd_from_dli(flw_dli.low, 12.0)
    ppfd_12h_hi = ppfd_from_dli(flw_dli.high, 12.0)
    ppfd_18h_lo = ppfd_from_dli(flw_dli.low, 18.0)
    ppfd_18h_hi = ppfd_from_dli(flw_dli.high, 18.0)
    for lang_code, ch03 in (
        ("en", _GUIDE_DIR / "en" / "03-light-and-photosynthesis.md"),
        ("de", _GUIDE_DIR / "de" / "03-licht-und-photosynthese.md"),
    ):
        expected_12h = f"{format_int(ppfd_12h_lo, lang_code)}–{format_int(ppfd_12h_hi, lang_code)}"
        expected_18h = f"{format_int(ppfd_18h_lo, lang_code)}–{format_int(ppfd_18h_hi, lang_code)}"
        ch03_text = ch03.read_text(encoding="utf-8")
        assert expected_12h in ch03_text
        assert expected_18h in ch03_text

    # Verify Chapter 15 (EN & DE) stays in sync with real psychrometric & photometric constants
    ch15_en = (_GUIDE_DIR / "en" / "15-physics-formulas-and-control-theory.md").read_text(
        encoding="utf-8"
    )
    ch15_de = (_GUIDE_DIR / "de" / "15-physik-formeln-und-regelungstechnik.md").read_text(
        encoding="utf-8"
    )
    ch15_de_plain = ch15_de.replace("{,}", ",")
    for token in ("0.61094", "17.625", "243.04", "2166.74", "0.0185"):
        assert token in ch15_en
        assert token.replace(".", ",") in ch15_de_plain


def test_field_guide_metadata_and_markdown_bilingual_coverage() -> None:
    """Verify language normalization, decimal formatting, AKF caps, and bilingual builders."""
    assert normalize_language("de-DE") == "de"
    assert normalize_language("DE") == "de"
    assert normalize_language("en-US") == "en"
    assert normalize_language("fr") == "en"
    assert normalize_language(None) == "en"

    assert cockpit_guide_heading("en") == "Field Guide · Phase tip"
    assert cockpit_guide_heading("de") == "Kraut-Guide · Phasentipp"

    phases = serialize_phase_reference()
    assert len(phases) == len(PHASE_PROFILES)
    for row in phases:
        assert_matches_typeddict(row, PhaseReference, label=f"phase_ref[{row['phase']}]")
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
    for sub_row in substrates:
        assert_matches_typeddict(
            sub_row, SubstrateReference, label=f"substrate_ref[{sub_row['substrate']}]"
        )
    living_sub = next(s for s in substrates if s["substrate"] == "living_soil")
    assert living_sub["i18n"]["en"]["ec_veg"] == "Water / organic"
    assert living_sub["i18n"]["de"]["ec_veg"] == "Wasser / organisch"

    # Regression: .5 rounding, DE commas, AKF capping, 60/60 note, and advance cues
    veg_en = build_phase_tip_payload(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
    )
    veg_de = build_phase_tip_payload(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="de",
    )
    veg_en_by_key = {item["key"]: item for item in veg_en["targets"]}
    veg_de_by_key = {item["key"]: item for item in veg_de["targets"]}
    assert veg_en_by_key["temp"]["value"] == "24.5–25.5\u00a0°C"
    assert veg_en_by_key["vpd"]["value"] == "0.80–1.00\u00a0kPa"
    assert veg_de_by_key["temp"]["value"] == "24,5–25,5\u00a0°C"
    assert veg_de_by_key["vpd"]["value"] == "0,80–1,00\u00a0kPa"

    seedling_akf = build_phase_tip_payload(
        GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
        carbon_filter_installed=True,
    )
    seedling_unclipped = build_phase_tip_payload(
        GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
        carbon_filter_installed=False,
    )
    assert next(t for t in seedling_akf["targets"] if t["key"] == "rh")["value"] == "65–68% RH"
    assert (
        next(t for t in seedling_unclipped["targets"] if t["key"] == "rh")["value"] == "65–72% RH"
    )

    for lang in ("en", "de"):
        advance_marker = "**When to advance:**" if lang == "en" else "**Wann weiter:**"
        for phase in GrowthPhase:
            tip_photo_payload = build_phase_tip_payload(
                phase,
                genetics=GeneticsType.PHOTOPERIOD,
                substrates=[SubstrateType.COCO_ROCKWOOL, SubstrateType.COCO_ROCKWOOL],
                language=lang,
            )
            tip_auto_payload = build_phase_tip_payload(
                phase,
                genetics=GeneticsType.AUTOFLOWER,
                substrates=[SubstrateType.LIVING_SOIL, SubstrateType.STANDARD_SOIL],
                language=lang,
                autoflower_hours_on=20.0,
                custom_recipe_name="Custom Kush",
                propagation_dome_used=True,
            )
            assert_matches_typeddict(
                tip_photo_payload, PhaseTipContent, label=f"tip_photo[{lang}:{phase.value}]"
            )
            assert_matches_typeddict(
                tip_auto_payload, PhaseTipContent, label=f"tip_auto[{lang}:{phase.value}]"
            )
            if phase in (GrowthPhase.DRYING, GrowthPhase.CURING):
                assert tip_photo_payload["substrate_tips"] == []
                assert tip_auto_payload["substrate_tips"] == []
            else:
                assert len(tip_photo_payload["substrate_tips"]) == 1
                assert len(tip_auto_payload["substrate_tips"]) == 2
                assert ("Coco" if lang == "en" else "Kokos") in (
                    tip_photo_payload["substrate_tips"][0]["name"]
                )
                assert ("Living soil" if lang == "en" else "Living Soil") in (
                    tip_auto_payload["substrate_tips"][0]["name"]
                )
                rh_target = next(t for t in tip_photo_payload["targets"] if t["key"] == "rh")
                if lang == "de":
                    assert "\u00a0%" in rh_target["value"]
                else:
                    assert "% RH" in rh_target["value"]
            assert "(Custom Kush)" in tip_auto_payload["phase_title"]
            assert any(advance_marker in tip for tip in tip_photo_payload["tips"])
            if phase is GrowthPhase.DRYING:
                expected_60f = "60\u00a0°F" if lang == "de" else "60 °F"
                assert any(expected_60f in tip for tip in tip_photo_payload["tips"])

    card_minimal = build_field_guide_card_config(language="en")
    assert_matches_typeddict(card_minimal, FieldGuideConfig, label="card_minimal")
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
    assert_matches_typeddict(card_full, FieldGuideConfig, label="card_full")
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
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify EN/DE dashboard guide rendering, custom recipes, multi-tent context, and toggle."""
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))
    hass.states.async_set("sensor.fg_t", "24.0")
    hass.states.async_set("sensor.fg_h", "55.0")
    hass.states.async_set("sensor.fg_ppfd", "650.0")
    hass.states.async_set("valve.fg_pump", "closed", {"supported_features": 0})

    # Name the growbox "Field Guide" to exercise path reservation & fallback non-string genetics
    entry = make_growbox_entry(
        name="Field Guide",
        unique_id="field_guide_tent",
        temp_sensors=("sensor.fg_t",),
        humidity_sensors=("sensor.fg_h",),
        initial_phase="seedling",
        phase_day=5,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        extra_data={CONF_GENETICS_TYPE: 123},  # non-string fallback branch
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
    # Single tent produces main view + 3 subviews (-journal, -devices, -activity) + Field Guide + Settings (= 6 views)
    hass.config.language = "de"
    dash_de = build_dashboard_config(hass, include_settings=True)
    paths = [v["path"] for v in dash_de["views"]]
    assert len(paths) == len(set(paths)) == 6
    assert paths[-2] == FIELD_GUIDE_VIEW_PATH
    assert paths[-1] == "settings"
    assert dash_de["views"][-2]["title"] == "Kraut-Guide"
    journal_sub = next(v for v in dash_de["views"] if str(v["path"]).endswith("-journal"))
    assert journal_sub["subview"] is True
    assert journal_sub["back_path"] == dash_de["views"][0]["path"]
    sidebar_cards = journal_sub["sections"][1]["cards"]
    assert sidebar_cards[0]["heading"] == "Durchgang & Wartung"
    assert sidebar_cards[1]["type"] == "custom:kraut-control-run-card"
    assert sidebar_cards[2]["heading"] == "Kraut-Guide · Phasentipp"
    assert sidebar_cards[3]["type"] == "custom:kraut-control-phase-tip-card"
    assert sidebar_cards[3]["growbox"] == "Field Guide"
    assert sidebar_cards[3]["show_header"] is False
    # Control activity lives in its dedicated -activity subview (custom:kraut-control-activity-card)
    assert not any(c.get("heading") == "Aktivität" for c in sidebar_cards)
    activity_sub = next(v for v in dash_de["views"] if str(v["path"]).endswith("-activity"))
    assert activity_sub["subview"] is True
    assert activity_sub["back_path"] == dash_de["views"][0]["path"]
    assert any(
        sec.get("column_span") == 2
        and any(c.get("type") == "custom:kraut-control-activity-card" for c in sec["cards"])
        for sec in activity_sub["sections"]
    )
    live_tip = build_phase_tip_response(hass, growbox="Field Guide", language="de")
    assert_matches_typeddict(live_tip, PhaseTipPayload, label="live_tip")
    assert live_tip["found"] is True
    assert live_tip["custom_recipe_name"] == "Clone Boost"
    assert live_tip["field_guide_path"] == "/kraut-control/field-guide"
    assert "(Clone Boost)" in live_tip["phase_title"]
    target_keys = [item["key"] for item in live_tip["targets"]]
    assert target_keys == ["temp", "rh", "vpd", "dli"]
    assert "65–68\u00a0% rF" in live_tip["targets"][1]["value"]
    assert "Max. 68\u00a0% rF" in live_tip["targets"][1]["detail"]
    # Standalone status-card hydration fields accompany status_entity_id
    assert live_tip["resume_entity_id"] and live_tip["resume_entity_id"].startswith("button.")
    assert live_tip["maintenance_pause_ends_entity_id"] is not None
    assert live_tip["manual_hold_ends_entity_id"] is not None
    hydrated_alert_kinds = {a.get("kind") for a in live_tip["status_alerts"]}
    assert {"device_fault", "sensor_degraded", "condensation_risk"}.issubset(hydrated_alert_kinds)

    entry2 = make_growbox_entry(
        name="Auto Tent",
        unique_id="auto_tent_2",
        temp_sensors=("sensor.fg_t",),
        humidity_sensors=("sensor.fg_h",),
        genetics_type="autoflower",
        initial_phase="early_flower",
        phase_day=10,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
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
    guide_view_multi = next(v for v in dash_multi["views"] if v["path"] == FIELD_GUIDE_VIEW_PATH)
    guide_card = guide_view_multi["sections"][0]["cards"][0]
    assert_matches_typeddict(guide_card, FieldGuideConfig, label="guide_card_multi")
    assert len(guide_card["active_entries"]) == 2
    assert len(guide_card["tent_contexts"]) == 2
    assert guide_card["locale_base_url"] == "/kraut_control_static/field_guide_locale"
    assert guide_card["available_locales"] == ["en", "de"]
    assert guide_card["tent_contexts"][0]["entities"]["temp"].startswith("sensor.")
    assert guide_card["tent_contexts"][0]["entities"]["status"].startswith("sensor.")
    assert guide_card["tent_contexts"][0]["entities"]["phase"].startswith(("select.", "sensor."))
    assert guide_card["tent_contexts"][0]["entities"]["ppfd"] == "sensor.fg_ppfd"
    assert guide_card["tent_contexts"][0]["day_leaf_offset_c"] == -1.5
    assert guide_card["tent_contexts"][0]["night_leaf_offset_c"] == 0.0
    assert isinstance(guide_card["tent_contexts"][0]["is_lights_on"], bool)
    assert guide_card["live_telemetry"]["ppfd"] == 650
    assert guide_card["live_telemetry"]["leaf_offset_c"] == -1.5

    # Setup Advisor is embedded directly in Field Guide card config for bilingual rendering
    assert len(guide_view_multi["sections"]) == 1
    assert len(guide_card["setup_advisor"]) == 2
    assert set(guide_card["setup_advisor"][0]["i18n"]) == {"en", "de"}
    assert guide_card["hardware_recipes_url"].endswith("HARDWARE_RECIPES.md")

    # Verify night-period leaf offset & is_lights_on=False in tent context and JS card safeguards.
    # Move clock into dark period (02:00 with lights_on_time=06:00, 18/6) so live photoperiod
    # evaluation reports night even while the last cached tick snapshot still holds daytime data.
    orig_data = entry.runtime_data.coordinator.data
    assert orig_data is not None
    entry.runtime_data.coordinator.data = replace(
        orig_data,
        snapshot=replace(
            orig_data.snapshot,
            growbox=replace(orig_data.snapshot.growbox, leaf_temperature_c=None),
        ),
    )
    freezer.move_to(datetime(2026, 6, 15, 2, 0, tzinfo=dt_util.get_default_time_zone()))
    dash_night = build_dashboard_config(hass)
    guide_view_night = next(v for v in dash_night["views"] if v["path"] == FIELD_GUIDE_VIEW_PATH)
    night_card = guide_view_night["sections"][0]["cards"][0]
    assert night_card["tent_contexts"][0]["is_lights_on"] is False
    assert night_card["live_telemetry"]["leaf_offset_c"] == 0.0
    entry.runtime_data.coordinator.data = orig_data
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))

    ai_ctrl_source = (
        _REPO_ROOT / "frontend" / "src" / "cards" / "field_guide" / "ai_controller.ts"
    ).read_text(encoding="utf-8")
    live_ts_source = (
        _REPO_ROOT / "frontend" / "src" / "cards" / "field_guide" / "live.ts"
    ).read_text(encoding="utf-8")
    assert "tgt.night_temp_c" in live_ts_source
    assert "_stateByTent" in ai_ctrl_source

    await hass.config_entries.async_unload(entry2.entry_id)
    await hass.config_entries.async_remove(entry2.entry_id)
    await hass.async_block_till_done()

    # Disabling show_field_guide hides both the cockpit tip section and the Field Guide tab
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_SHOW_FIELD_GUIDE: False},
    )
    await hass.async_block_till_done()

    dash_hidden = build_dashboard_config(hass, include_settings=True)
    assert len(dash_hidden["views"]) == 5
    assert all(v["path"] != FIELD_GUIDE_VIEW_PATH for v in dash_hidden["views"])
    hidden_journal = next(v for v in dash_hidden["views"] if str(v["path"]).endswith("-journal"))
    hidden_journal_cards = [c for sec in hidden_journal["sections"] for c in sec["cards"]]
    assert all(c.get("heading") != cockpit_guide_heading("de") for c in hidden_journal_cards)
    assert all(c.get("type") != "custom:kraut-control-phase-tip-card" for c in hidden_journal_cards)

    # Verify unknown substrate & None coordinator data fall back safely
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
    guide_view_en = next(v for v in dash_en["views"] if v["path"] == FIELD_GUIDE_VIEW_PATH)
    assert guide_view_en["title"] == "Field Guide"
    card_cfg = guide_view_en["sections"][0]["cards"][0]
    assert "active_substrate" not in card_cfg
    assert "live_telemetry" not in card_cfg


def _parse_js_fallback_array(source: str, const_name: str) -> list[dict[str, object]]:
    """Parse a plain JS/TS object-literal array constant (``export const NAME[: ...] = [...];``)."""
    match = re.search(
        rf"^(?:export )?const {const_name}(?::[^\n=]+)? = (\[.*?^\]);",
        source,
        re.MULTILINE | re.DOTALL,
    )
    assert match is not None, f"{const_name} not found in field guide card"
    literal = re.sub(r"^(\s*)([A-Za-z_]\w*):", r'\1"\2":', match.group(1), flags=re.MULTILINE)
    literal = re.sub(r",(\s*[\]}])", r"\1", literal)
    parsed = json.loads(literal)
    assert isinstance(parsed, list)
    return parsed


def test_field_guide_card_fallback_data_matches_python_profiles() -> None:
    """Keep the TS card's offline fallback tables in sync with PHASE/SUBSTRATE_PROFILES."""
    frontend_src = _REPO_ROOT / "frontend/src"
    card_ts = (frontend_src / "cards/field_guide/field-guide-card.ts").read_text(encoding="utf-8")
    targets_ts = (frontend_src / "cards/field_guide/tabs/targets.ts").read_text(encoding="utf-8")
    fallbacks_ts = (frontend_src / "cards/field_guide/fallbacks.ts").read_text(encoding="utf-8")

    expected_phases = {row["phase"]: row for row in serialize_phase_reference()}
    fallback_phases = _parse_js_fallback_array(fallbacks_ts, "FALLBACK_PHASES")
    assert [row["phase"] for row in fallback_phases] == list(expected_phases)
    for row in fallback_phases:
        expected = expected_phases[str(row["phase"])]
        for key, value in row.items():
            assert value == expected[key], f"FALLBACK_PHASES[{row['phase']}].{key} drifted"

    expected_subs = {row["substrate"]: row for row in serialize_substrate_reference()}
    fallback_subs = _parse_js_fallback_array(fallbacks_ts, "FALLBACK_SUBSTRATES")
    assert [row["substrate"] for row in fallback_subs] == list(expected_subs)
    for row in fallback_subs:
        expected = expected_subs[str(row["substrate"])]
        for key, value in row.items():
            assert value == expected[key], f"FALLBACK_SUBSTRATES[{row['substrate']}].{key} drifted"

    # Verify 60/60 checklist, chapter links (in locale catalogs) & support links (in TS card)
    fg_locale_dir = _REPO_ROOT / "custom_components/kraut_control/locale/field_guide"
    en_fg_text = (fg_locale_dir / "en.json").read_text(encoding="utf-8")
    de_fg_text = (fg_locale_dir / "de.json").read_text(encoding="utf-8")
    assert "60 °F" in en_fg_text and "60\u00a0°F" in de_fg_text
    assert "drying_checklist_title" in targets_ts
    assert "deviations_title" in targets_ts
    assert "15-physics-formulas-and-control-theory.md" in en_fg_text
    assert "https://github.com/sponsors/manndreas" in card_ts
    assert "https://ko-fi.com/manndreas" in card_ts

    # Verify modular frontend unit tests exist (executed with coverage by `make js-check` and CI `Frontend JS`).
    test_files = sorted((_REPO_ROOT / "frontend/tests").glob("*.test.ts"))
    assert test_files, "Expected modular frontend/tests/*.test.ts files"


def test_tent_guide_deviations_and_cockpit_comparison() -> None:
    """Verify deviations stay empty on defaults and surface all configured overrides cleanly."""
    default_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    assert (
        compute_tent_guide_deviations(
            GrowthPhase.EARLY_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            effective_targets=default_targets,
            irrigation_pulses=[("Zone 1", SubstrateType.STANDARD_SOIL, 20.0)],
            curing_burp_thresholds=[("Jar 1", 64.0)],
        )
        == []
    )

    custom_targets = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=20.0,
        day_temp_offset_c=1.5,
        night_temp_offset_c=-1.0,
        vpd_offset_kpa=0.15,
    )
    devs = compute_tent_guide_deviations(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        effective_targets=custom_targets,
        day_leaf_offset_c=-2.0,
        night_leaf_offset_c=-0.5,
        irrigation_pulses=[("Pot A", SubstrateType.COCO_ROCKWOOL, 25.0)],
        curing_burp_thresholds=[("Jar A", 62.0)],
    )
    for dev in devs:
        assert_matches_typeddict(dev, DeviationRecord, label=f"dev[{dev['key']}]")
    labels = {d["i18n"]["en"]["label"] for d in devs}
    assert labels == {
        "Photoperiod",
        "Day temp",
        "Night temp",
        "Leaf VPD",
        "Leaf temp offset",
        "Irrigation pulse (Pot A)",
        "Curing burp (Jar A)",
    }

    tip_en = build_phase_tip_payload(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        substrates=[],
        language="en",
        effective_targets=custom_targets,
    )
    tip_de = build_phase_tip_payload(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        substrates=[],
        language="de",
        effective_targets=custom_targets,
    )
    assert_matches_typeddict(tip_en, PhaseTipContent, label="tip_en")
    assert_matches_typeddict(tip_de, PhaseTipContent, label="tip_de")
    assert tip_en["deviates_label"] == "Customized vs. recommendation"
    assert tip_de["deviates_label"] == "Abweichend von der Empfehlung"
    assert tip_en["deviations"]
    assert tip_de["deviations"]


async def test_dashboard_camera_webrtc_modes_and_guide_deviations(hass: HomeAssistant) -> None:
    """Verify native live camera cards, ignored legacy WebRTC options, and guide deviations."""
    hass.states.async_set("sensor.cam_t", "24.5")
    hass.states.async_set("sensor.cam_h", "52.0")
    hass.states.async_set("sensor.jar_rh", "60.0")
    hass.states.async_set("valve.cam_pump", "closed", {"supported_features": 0})
    hass.states.async_set("camera.tent_live", "idle")

    entry = make_growbox_entry(
        name="WebRTC Tent",
        unique_id="webrtc_tent",
        temp_sensors=("sensor.cam_t",),
        humidity_sensors=("sensor.cam_h",),
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=12,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={
            CONF_SHOW_FIELD_GUIDE: True,
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_live"}],
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
            OPT_DAY_TEMP_OFFSET_C: 1.5,
            OPT_NIGHT_TEMP_OFFSET_C: -0.5,
            OPT_VPD_OFFSET_KPA: 0.1,
            CONF_DAY_LEAF_TEMP_OFFSET_C: -2.0,
            CONF_NIGHT_LEAF_TEMP_OFFSET_C: 0.0,
        },
        subentries_data=[
            {
                "subentry_id": "custom_flw",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Cool Bloom",
                "unique_id": "cool_bloom",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Cool Bloom",
                        CONF_BASE_PHASE: "early_flower",
                        CONF_PHOTOPERIOD_HOURS_ON: 11.0,
                        CONF_DAY_TEMP_LOW_C: 23.0,
                        CONF_DAY_TEMP_HIGH_C: 24.0,
                        CONF_NIGHT_TEMP_LOW_C: 19.0,
                        CONF_NIGHT_TEMP_HIGH_C: 20.0,
                        CONF_TARGET_RH_LOW_PCT: 44.0,
                        CONF_TARGET_RH_HIGH_PCT: 49.0,
                        CONF_TARGET_VPD_LOW_KPA: 1.3,
                        CONF_TARGET_VPD_HIGH_KPA: 1.5,
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Dripper 1",
                "unique_id": "dripper_1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Dripper 1",
                        CONF_IRRIGATION_ACTUATOR: "valve.cam_pump",
                        CONF_SUBSTRATE_TYPE: "standard_soil",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                        CONF_INTERVAL_HOURS: 24,
                        CONF_PULSE_SECONDS: 35,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                        CONF_DAILY_MAX_SECONDS: 180,
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar Alpha",
                "unique_id": "jar_alpha",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Jar Alpha",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
                        CONF_BURP_ALERT_RH_PCT: 62.0,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    await entry.runtime_data.coordinator.async_select_phase_option("recipe:custom_flw")
    await hass.async_block_till_done()

    # Dedicated Tent Camera section sits in Column 3 below Lighting (heading + compact camera card)
    dash = build_dashboard_config(hass)
    cam_heading = dash["views"][0]["sections"][2]["cards"][-2]
    cam_card = dash["views"][0]["sections"][2]["cards"][-1]
    assert cam_heading["type"] == "heading"
    assert cam_heading["heading"] == "Tent camera"
    assert cam_card["type"] == "custom:kraut-control-camera-card"
    assert cam_card["growbox"] == "WebRTC Tent"
    assert cam_card["journal_path"] == "webrtc_tent-journal"
    assert cam_card["show_header"] is False

    guide_view = next(v for v in dash["views"] if v["path"] == FIELD_GUIDE_VIEW_PATH)
    guide_card = guide_view["sections"][0]["cards"][0]
    assert_matches_typeddict(guide_card, FieldGuideConfig, label="webrtc_guide_card")
    assert len(guide_card["active_entries"]) == 1
    dev_labels = {d["i18n"]["en"]["label"] for d in guide_card["active_entries"][0]["deviations"]}
    assert {
        "Photoperiod",
        "Target RH",
        "Leaf temp offset",
        "Irrigation pulse (Dripper 1)",
        "Curing burp (Jar Alpha)",
    } <= dev_labels

    # Button tiles press directly with hidden Unknown/timestamp state; irrigation uses custom card
    all_tent_cards = [c for sec in dash["views"][0]["sections"] for c in sec["cards"]]
    maint_tile = next(
        c for c in all_tent_cards if str(c.get("entity", "")).endswith("_maintenance_pause_30_min")
    )
    assert maint_tile["name"] == "Pause (30 min)"
    assert maint_tile["hide_state"] is True
    assert maint_tile["tap_action"]["perform_action"] == "button.press"
    assert maint_tile["icon_tap_action"] == maint_tile["tap_action"]
    assert "confirmation" not in maint_tile["tap_action"]

    irr_card = next(
        c for c in all_tent_cards if c.get("type") == "custom:kraut-control-irrigation-card"
    )
    assert irr_card["growbox"] == "WebRTC Tent"
    assert irr_card["show_header"] is False
    assert irr_card["grid_options"] == {"columns": "full", "rows": "auto"}

    # Report download is centralized inside Grow Journal (no duplicate card in Telemetry)
    all_dash_cards = [c for v in dash["views"] for sec in v["sections"] for c in sec["cards"]]
    assert all(c.get("type") != "custom:kraut-control-report-download-card" for c in all_dash_cards)
    assert any(c.get("type") == "custom:kraut-control-journal-card" for c in all_dash_cards)

    # Legacy stored AlexxIT WebRTC options are ignored gracefully; dedicated camera card stays
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            "camera_card_type": "webrtc_camera",
            "camera_stream_url": "rtsp://go2rtc:8554/tent1",
        },
    )
    await hass.async_block_till_done()
    dash_legacy = build_dashboard_config(hass)
    cam_legacy = dash_legacy["views"][0]["sections"][2]["cards"][-1]
    assert cam_legacy["type"] == "custom:kraut-control-camera-card"
    assert cam_legacy["growbox"] == "WebRTC Tent"

    # Without tent_cameras configured, camera card is omitted cleanly across all sections
    opts_none = dict(entry.options)
    opts_none.pop(CONF_TENT_CAMERAS, None)
    hass.config_entries.async_update_entry(entry, options=opts_none)
    await hass.async_block_till_done()
    dash_no_cam = build_dashboard_config(hass)
    assert all(
        c.get("type") != "custom:kraut-control-camera-card"
        for sec in dash_no_cam["views"][0]["sections"]
        for c in sec["cards"]
    )


def _heading_slugs(md_path: Path) -> set[str]:
    seen: dict[str, int] = {}
    slugs: set[str] = set()
    for match in _HEADING_RE.finditer(md_path.read_text(encoding="utf-8")):
        base = _gfm_slug(match.group(1))
        count = seen.get(base, 0)
        seen[base] = count + 1
        slugs.add(base if count == 0 else f"{base}-{count}")
    return slugs


def test_all_repository_markdown_links_and_anchors() -> None:
    """Verify every relative Markdown link and GFM anchor across root and docs/ files."""
    md_files = sorted(
        [
            *(_REPO_ROOT.glob("*.md")),
            *((_REPO_ROOT / "docs").rglob("*.md")),
        ]
    )
    assert len(md_files) >= 40
    fenced_re = re.compile(r"```.*?```", re.DOTALL)
    slug_cache: dict[Path, set[str]] = {}

    def _get_slugs(path: Path) -> set[str]:
        if path not in slug_cache:
            slug_cache[path] = _heading_slugs(path)
        return slug_cache[path]

    for md_file in md_files:
        cleaned = fenced_re.sub("", md_file.read_text(encoding="utf-8"))
        for _, raw_target in _LINK_RE.findall(cleaned):
            target = raw_target.strip()
            if target.startswith(("http://", "https://", "mailto:", "data:")):
                continue
            if target.startswith("#"):
                assert target[1:] in _get_slugs(md_file), (
                    f"Broken local anchor {target} in {md_file.relative_to(_REPO_ROOT)}"
                )
                continue
            path_part, _, frag = target.partition("#")
            if not path_part:
                continue
            resolved = (md_file.parent / path_part).resolve()
            assert resolved.exists(), f"Broken link {target} in {md_file.relative_to(_REPO_ROOT)}"
            if frag and resolved.is_file() and resolved.suffix == ".md":
                assert frag in _get_slugs(resolved), (
                    f"Broken cross-file anchor {target} in {md_file.relative_to(_REPO_ROOT)}"
                )


async def test_modular_view_section_strategies_and_hydration_websockets(
    hass: HomeAssistant,
) -> None:
    """Verify view/section strategies, self-hydrating WS endpoints, and empty/fallback paths."""
    await async_setup_frontend(hass)
    ws_handlers = hass.data["websocket_api"]
    dash_ws, _ = ws_handlers[WS_TYPE_DASHBOARD_CONFIG]
    guide_ws, _ = ws_handlers[WS_TYPE_FIELD_GUIDE_CONFIG]
    tip_ws, _ = ws_handlers[WS_TYPE_PHASE_TIP]

    # 1) Empty-state fallbacks before any growbox is loaded
    empty_fg = build_field_guide_payload(hass)
    assert_matches_typeddict(empty_fg, FieldGuideConfig, label="empty_fg")
    assert empty_fg["type"] == "custom:kraut-control-field-guide-card"
    empty_tip = build_phase_tip_response(hass)
    assert_matches_typeddict(empty_tip, PhaseTipPayload, label="empty_tip")
    assert empty_tip["found"] is False
    assert build_view_config(hass, view="field_guide")["path"] == FIELD_GUIDE_VIEW_PATH
    assert build_view_config(hass, view="growbox")["sections"][0]["cards"][0]["type"] == "markdown"
    assert build_section_config(hass, section="cockpit")["cards"][0]["type"] == "markdown"
    assert (
        build_section_config(hass, section="field_guide")["cards"][0]["type"]
        == "custom:kraut-control-field-guide-card"
    )

    # 2) Configure two growboxes: Tent 1 (show_field_guide=False, no lung room/irrigation)
    #    and Tent 2 (with lung room, irrigation, curing jar)
    hass.states.async_set("sensor.mod_t", "24.0")
    hass.states.async_set("sensor.mod_h", "54.0")
    hass.states.async_set("sensor.mod_rt", "21.0")
    hass.states.async_set("sensor.mod_rh", "48.0")
    hass.states.async_set("valve.mod_pump", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.mod_jar", "60.0")

    entry1 = make_growbox_entry(
        name="Minimal Tent",
        unique_id="minimal_mod_tent",
        temp_sensors=("sensor.mod_t",),
        humidity_sensors=("sensor.mod_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=3,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={CONF_SHOW_FIELD_GUIDE: False},
    )
    entry1.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry1.entry_id)
    await hass.async_block_till_done()

    # No lung rooms configured yet -> lung_rooms view & lung_room section return clean fallback
    no_lr_view = build_view_config(hass, view="lung_rooms", language="de")
    assert "Lung-Room" in no_lr_view["sections"][0]["cards"][0]["content"]
    no_lr_sec = build_section_config(hass, section="lung_room", language="de")
    assert "Lung-Room" in no_lr_sec["cards"][0]["content"]

    # Explicit phase_tip section works even when show_field_guide is False
    forced_tip_sec = build_section_config(
        hass, section="phase_tip", growbox="Minimal Tent", language="de"
    )
    assert forced_tip_sec["cards"][0]["heading"] == "Kraut-Guide · Phasentipp"
    empty_irr = build_section_config(
        hass, section="irrigation", growbox="Minimal Tent", language="en"
    )
    assert "not configured" in empty_irr["cards"][0]["content"]

    entry2 = make_growbox_entry(
        name="Full Tent",
        unique_id="full_mod_tent",
        temp_sensors=("sensor.mod_t",),
        humidity_sensors=("sensor.mod_h",),
        genetics_type="autoflower",
        initial_phase="early_flower",
        phase_day=14,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={CONF_SHOW_FIELD_GUIDE: True},
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": "mod_grow_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Grow Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.mod_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.mod_rh"],
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Drip 1",
                "unique_id": "mod_drip_1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Drip 1",
                        CONF_IRRIGATION_ACTUATOR: "valve.mod_pump",
                        CONF_SUBSTRATE_TYPE: "coco_rockwool",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                        CONF_INTERVAL_HOURS: 24,
                        CONF_PULSE_SECONDS: 12,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                        CONF_DAILY_MAX_SECONDS: 180,
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "mod_jar_1",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Jar 1",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.mod_jar",
                        CONF_BURP_ALERT_RH_PCT: 64.0,
                    }
                ),
            },
        ],
    )
    entry2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry2.entry_id)
    await hass.async_block_till_done()

    # 3) View strategy via WS and direct builder (all views plus unknown/missing fallbacks)
    conn = FakeWsConnection()
    dash_ws(
        hass,
        conn,
        {"id": 1, "type": WS_TYPE_DASHBOARD_CONFIG, "view": "growbox", "growbox": "Full Tent"},
    )
    assert conn.last["success"] is True and conn.last["id"] == 1
    gb_view = conn.last["result"]
    assert gb_view["title"] == "Full Tent"

    assert build_view_config(hass, view="overview")["path"] == "overview"
    assert build_view_config(hass, view="lung_rooms")["path"] == "lung-rooms"
    j_view = build_view_config(hass, view="journal", growbox="Full Tent", language="de")
    assert j_view["subview"] is False
    assert j_view["path"] == "full_tent-journal"
    assert "back_path" not in j_view
    d_view = build_view_config(hass, view="devices", growbox="Full Tent", language="de")
    assert d_view["subview"] is False
    assert d_view["path"] == "full_tent-devices"
    assert "back_path" not in d_view
    fg_view = build_view_config(hass, view="field_guide", growbox="Full Tent", language="de")
    assert fg_view["path"] == FIELD_GUIDE_VIEW_PATH
    assert fg_view["sections"][0]["cards"][0]["tent_contexts"][0]["name"] == "Full Tent"
    assert (
        "Unknown KrautControl view"
        in build_view_config(hass, view="does_not_exist")["sections"][0]["cards"][0]["content"]
    )
    assert (
        "No KrautControl growbox"
        in build_view_config(hass, view="growbox", growbox="Ghost")["sections"][0]["cards"][0][
            "content"
        ]
    )

    # 4) Exercise Section Strategy via WS for all section keys + fallbacks
    for idx, sec_key in enumerate(
        (
            "cockpit",
            "canopy",
            "lighting",
            "airflow",
            "offsets",
            "irrigation",
            "drying_curing",
            "telemetry",
            "energy",
            "phase_tip",
            "activity",
            "field_guide",
        ),
        start=20,
    ):
        dash_ws(
            hass,
            conn,
            {
                "id": idx,
                "type": WS_TYPE_DASHBOARD_CONFIG,
                "section": sec_key,
                "growbox": "Full Tent",
                "language": "en",
            },
        )
        assert conn.last["success"] is True and conn.last["id"] == idx
        sec = conn.last["result"]
        assert sec["type"] == "grid"
        assert sec["cards"]

    lr_by_room = build_section_config(hass, section="lung_room", room="Grow Room")
    assert lr_by_room["cards"][0]["heading"] == "Grow Room"
    # Merged lung_room section includes Climate & Controls cards (not just Status) without logbook
    assert not any(c.get("type") == "logbook" for c in lr_by_room["cards"])
    assert len(lr_by_room["cards"]) > 3
    lr_by_gb = build_section_config(hass, section="lung_room", growbox="Full Tent")
    assert lr_by_gb["cards"][0]["heading"] == "Grow Room"
    lr_default = build_section_config(hass, section="lung_room")
    assert lr_default["cards"][0]["heading"] == "Grow Room"
    lr_missing = build_section_config(hass, section="lung_room", room="Unknown Room")
    assert "No KrautControl Lung Room" in lr_missing["cards"][0]["content"]
    assert (
        "Unknown KrautControl section"
        in build_section_config(hass, section="bogus", growbox="Full Tent")["cards"][0]["content"]
    )
    assert (
        "No KrautControl growbox"
        in build_section_config(hass, section="cockpit", growbox="Ghost")["cards"][0]["content"]
    )

    # 5) Exercise Field Guide & Phase Tip Hydration WebSockets
    guide_ws(
        hass,
        conn,
        {"id": 3, "type": WS_TYPE_FIELD_GUIDE_CONFIG, "growbox": "Full Tent", "language": "de"},
    )
    assert conn.last["success"] is True and conn.last["id"] == 3
    fg_payload = conn.last["result"]
    assert_matches_typeddict(fg_payload, FieldGuideConfig, label="ws_fg_payload")
    assert fg_payload["language"] == "de"
    assert fg_payload["tent_contexts"][0]["name"] == "Full Tent"

    tip_ws(
        hass,
        conn,
        {"id": 4, "type": WS_TYPE_PHASE_TIP, "growbox": "full-tent", "language": "de"},
    )
    assert conn.last["success"] is True and conn.last["id"] == 4
    tip_by_slug = conn.last["result"]
    assert_matches_typeddict(tip_by_slug, PhaseTipPayload, label="ws_tip_by_slug")
    assert tip_by_slug["found"] is True
    assert tip_by_slug["growbox"] == "Full Tent"
    assert tip_by_slug["phase_entity_id"].endswith("_growth_phase")
    assert tip_by_slug["substrate_tips"]

    tip_ws(
        hass,
        conn,
        {
            "id": 5,
            "type": WS_TYPE_PHASE_TIP,
            "entity_id": tip_by_slug["phase_entity_id"],
            "language": "en",
        },
    )
    assert conn.last["success"] is True and conn.last["id"] == 5
    tip_by_ent = conn.last["result"]
    assert_matches_typeddict(tip_by_ent, PhaseTipPayload, label="ws_tip_by_ent")
    assert tip_by_ent["found"] is True
    assert tip_by_ent["growbox"] == "Full Tent"

    missing_tip = build_phase_tip_response(hass, growbox="Ghost")
    assert_matches_typeddict(missing_tip, PhaseTipPayload, label="missing_tip")
    assert missing_tip["found"] is False
    assert "Ghost" in missing_tip["empty_message"]
    assert conn.errors == []


async def test_field_guide_phase_tip_effective_targets_safe_floats_and_vpd_none_mismatch(
    hass: HomeAssistant,
) -> None:
    """Verify effective_targets with data=None, safe floats, and VPD diff handling."""
    # VPD deviation reported even when baseline is None (curing) and custom recipe sets VPD
    curing_base = resolve_effective_targets(GrowthPhase.CURING)
    curing_custom_vpd = replace(curing_base, target_leaf_vpd_kpa=RangeBand(0.7, 0.9))
    vpd_devs = compute_tent_guide_deviations(
        GrowthPhase.CURING,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=curing_custom_vpd,
        custom_recipe_name="Custom\nCure",
    )
    assert any(d["key"] == "leaf_vpd" for d in vpd_devs)

    # Multiline recipe / zone / jar names stay single-line in structured phase tip payload
    safe_tip = build_phase_tip_payload(
        GrowthPhase.CURING,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
        effective_targets=curing_custom_vpd,
        custom_recipe_name="Custom\nCure",
        curing_burp_thresholds=[("Jar\n1", 60.0)],
    )
    assert_matches_typeddict(safe_tip, PhaseTipContent, label="safe_tip")
    assert "Custom Cure" in safe_tip["phase_title"]
    assert "\n" not in safe_tip["phase_title"]
    assert any("Jar 1" in d["label"] for d in safe_tip["deviations"])

    # Lit phase where day_temp == night_temp omits redundant night/dark detail on temp target
    flat_veg = replace(
        resolve_effective_targets(GrowthPhase.EARLY_VEG),
        night_temp_c=resolve_effective_targets(GrowthPhase.EARLY_VEG).day_temp_c,
    )
    flat_payload = build_phase_tip_payload(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
        effective_targets=flat_veg,
    )
    assert_matches_typeddict(flat_payload, PhaseTipContent, label="flat_payload")
    assert "detail" not in flat_payload["targets"][0]

    # build_phase_tip_response uses coord.effective_targets() even when coord.data is None
    # and tolerates None numeric options without crashing.
    hass.states.async_set("sensor.fb_tip_t", "24.0")
    hass.states.async_set("sensor.fb_tip_h", "52.0")
    entry = make_growbox_entry(
        name="Fallback Tip Tent",
        unique_id="fallback_tip_tent",
        temp_sensors=("sensor.fb_tip_t",),
        humidity_sensors=("sensor.fb_tip_h",),
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=10,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={
            CONF_SHOW_FIELD_GUIDE: True,
            OPT_DAY_TEMP_OFFSET_C: 2.0,
            CONF_AUTOFLOWER_HOURS_ON: None,
            CONF_DAY_LEAF_TEMP_OFFSET_C: None,
            CONF_NIGHT_LEAF_TEMP_OFFSET_C: None,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar None",
                "unique_id": "jar_none",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Jar None",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.fb_tip_h",
                        CONF_BURP_ALERT_RH_PCT: None,
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Clear coord.data (simulates pre-first-tick / reload) -> must STILL reflect +2.0°C offset
    entry.runtime_data.coordinator.data = None
    tip_resp = build_phase_tip_response(hass, growbox="Fallback Tip Tent", language="en")
    assert_matches_typeddict(tip_resp, PhaseTipPayload, label="fallback_tip_resp")
    assert tip_resp["found"] is True
    assert "targets_summary" not in tip_resp
    temp_tile = next(t for t in tip_resp["targets"] if t["key"] == "temp")
    assert "26–27\u00a0°C" in temp_tile["value"]
    assert any(d["label"] == "Day temp" for d in tip_resp["deviations"])

    # Field guide payload must also survive None numeric options cleanly
    fg_payload = build_field_guide_payload(
        hass, growbox="Fallback Tip Tent", language="en", is_admin=True
    )
    assert_matches_typeddict(fg_payload, FieldGuideConfig, label="fallback_fg_payload")
    assert fg_payload["type"] == "custom:kraut-control-field-guide-card"
    assert fg_payload["settings_view_path"] == "/kraut-control/settings"
    assert fg_payload["setup_advisor"][0]["entry_id"] == entry.entry_id
    assert fg_payload["tent_contexts"][0]["autoflower_hours_on"] == 18.0
    assert fg_payload["tent_contexts"][0]["carbon_filter_installed"] is True
    assert fg_payload["tent_contexts"][0]["propagation_dome_used"] is False


async def test_field_guide_payload_per_tent_targets_and_disabled_sidebar(
    hass: HomeAssistant,
) -> None:
    """Per-tent target flags populate TentContext and disabled sidebar omits settings_view_path."""
    hass.states.async_set("sensor.tent_b_t", "24.0")
    hass.states.async_set("sensor.tent_b_rh", "68.0")
    entry = make_growbox_entry(
        name="Dome Tent",
        temp_sensors=("sensor.tent_b_t",),
        humidity_sensors=("sensor.tent_b_rh",),
        carbon_filter_installed=False,
        options={
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            CONF_PROPAGATION_DOME_USED: True,
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    fg_payload = build_field_guide_payload(hass, growbox=entry.entry_id, language="en")
    assert_matches_typeddict(fg_payload, FieldGuideConfig, label="dome_fg_payload")
    assert "settings_view_path" not in fg_payload
    tent_ctx = fg_payload["tent_contexts"][0]
    assert tent_ctx["autoflower_hours_on"] == 20.0
    assert tent_ctx["carbon_filter_installed"] is False
    assert tent_ctx["propagation_dome_used"] is True
    assert "journal_view_path" not in tent_ctx
    assert fg_payload["setup_advisor"][0]["entry_id"] == entry.entry_id


async def test_phase_tip_live_targets_nav_paths_de_spacing_and_post_harvest(
    hass: HomeAssistant,
) -> None:
    """Verify live target rebuild, gated field_guide_path, DE DIN 5008 spacing, and post-harvest filter."""
    hass.states.async_set("sensor.pt_t", "24.0")
    hass.states.async_set("sensor.pt_h", "50.0")
    hass.states.async_set("valve.pt_pump", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.pt_jar_rh", "60.0")
    entry = make_growbox_entry(
        name="Phase Tip Live",
        unique_id="phase_tip_live",
        temp_sensors=("sensor.pt_t",),
        humidity_sensors=("sensor.pt_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=5,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={
            CONF_SHOW_FIELD_GUIDE: True,
            CONF_REGISTER_SIDEBAR_DASHBOARD: True,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco Zone",
                "unique_id": "pt_coco_zone",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Coco Zone",
                        CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL.value,
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                        CONF_IRRIGATION_ACTUATOR: "valve.pt_pump",
                        CONF_INTERVAL_HOURS: 12.0,
                        CONF_PULSE_SECONDS: 20,
                        CONF_DAILY_MAX_SECONDS: 120,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Curing Jar",
                "unique_id": "pt_jar",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Curing Jar",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.pt_jar_rh",
                        CONF_BURP_ALERT_RH_PCT: 62.0,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    # 1. Active sidebar + show_field_guide=True emits absolute /kraut-control/field-guide path
    #    and DE DIN 5008 non-breaking spaces before % in targets and curing-burp deviation.
    resp_de = build_phase_tip_response(hass, growbox="Phase Tip Live", language="de")
    assert_matches_typeddict(resp_de, PhaseTipPayload, label="pt_resp_de")
    assert resp_de["found"] is True
    assert resp_de["field_guide_path"] == "/kraut-control/field-guide"
    rh_tile = next(t for t in resp_de["targets"] if t["key"] == "rh")
    assert rh_tile["value"].endswith("\u00a0% rF")
    assert rh_tile["detail"].endswith("\u00a0% rF")
    burp_dev = next(d for d in resp_de["deviations"] if "Curing Jar" in d["label"])
    assert burp_dev["configured"] == "62\u00a0%"
    assert burp_dev["recommended"] == "64\u00a0%"
    assert len(resp_de["substrate_tips"]) == 1

    # 2. Mutate stored_state.active_phase + day temp offset WITHOUT running a coordinator tick
    #    (coord.data still holds stale early_veg snapshot targets) -> live build_effective_targets()
    #    must produce late_flower targets with no ghost RH/VPD deviations.
    assert coord.data.snapshot.targets.phase is GrowthPhase.EARLY_VEG
    coord.stored_state.active_phase = GrowthPhase.LATE_FLOWER
    object.__setattr__(
        entry,
        "options",
        MappingProxyType({**entry.options, OPT_DAY_TEMP_OFFSET_C: 1.5}),
    )
    resp_stale_tick = build_phase_tip_response(hass, growbox="Phase Tip Live", language="en")
    assert_matches_typeddict(resp_stale_tick, PhaseTipPayload, label="pt_resp_stale")
    assert resp_stale_tick["phase"] == "late_flower"
    dev_labels = {d["label"] for d in resp_stale_tick["deviations"]}
    assert "Day temp" in dev_labels
    assert "Target RH" not in dev_labels
    assert "Leaf VPD" not in dev_labels
    assert "Photoperiod" not in dev_labels
    temp_tile = next(t for t in resp_stale_tick["targets"] if t["key"] == "temp")
    assert temp_tile["value"] == "23.5–25.5\u00a0°C"

    # 3. Post-harvest drying suppresses substrate watering tips even with irrigation zone configured
    entry.runtime_data.coordinator.stored_state.active_phase = GrowthPhase.DRYING
    resp_drying = build_phase_tip_response(hass, growbox="Phase Tip Live", language="en")
    assert resp_drying["substrate_tips"] == []

    # 4. show_field_guide=False clears field_guide_path and omits heading tap_action in section: phase_tip
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_SHOW_FIELD_GUIDE: False},
    )
    await hass.async_block_till_done()
    resp_no_guide = build_phase_tip_response(hass, growbox="Phase Tip Live", language="en")
    assert resp_no_guide["field_guide_path"] is None
    sec_no_guide = build_section_config(
        hass, section="phase_tip", growbox="Phase Tip Live", language="en"
    )
    assert "tap_action" not in sec_no_guide["cards"][0]

    # 5. register_sidebar_dashboard=False also clears field_guide_path even when show_field_guide=True
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_SHOW_FIELD_GUIDE: True,
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
        },
    )
    await hass.async_block_till_done()
    resp_no_sidebar = build_phase_tip_response(hass, growbox="Phase Tip Live", language="en")
    assert resp_no_sidebar["field_guide_path"] is None


def test_docs_urls_pinned_to_manifest_release_tag(tmp_path: Path) -> None:
    """Verify GitHub docs URLs pin to the manifest release tag with safe main fallback."""
    manifest = json.loads(
        (_REPO_ROOT / "custom_components" / "kraut_control" / "manifest.json").read_text(
            encoding="utf-8"
        )
    )
    expected_ref = f"v{manifest['version']}"
    assert _read_manifest_version() == manifest["version"]
    assert docs_git_ref() == expected_ref
    assert docs_guide_base_url() == (
        f"https://github.com/manndreas/kraut-control/blob/{expected_ref}/docs/guide"
    )
    assert docs_hardware_recipes_url() == (
        f"https://github.com/manndreas/kraut-control/blob/{expected_ref}/docs/HARDWARE_RECIPES.md"
    )
    assert export_schema_url() == (
        f"https://raw.githubusercontent.com/manndreas/kraut-control/"
        f"{expected_ref}/docs/schemas/grow-report.v1.schema.json"
    )
    assert export_schema_url(2).endswith("/docs/schemas/grow-report.v2.schema.json")
    assert chapter_url("planning", "en").startswith(f"{docs_guide_base_url()}/en/")

    # URL helpers must never perform blocking disk I/O after import.
    with patch.object(Path, "read_text", side_effect=AssertionError("unexpected disk I/O")):
        assert docs_git_ref() == expected_ref
        assert docs_guide_base_url().endswith("/docs/guide")
        assert docs_hardware_recipes_url().endswith("/docs/HARDWARE_RECIPES.md")
        assert export_schema_url().endswith("/docs/schemas/grow-report.v1.schema.json")

    for invalid_schema_version in (0, -1, True, False):
        with pytest.raises(ValueError, match="positive integer"):
            export_schema_url(invalid_schema_version)

    assert resolve_docs_ref("0.12.0") == "v0.12.0"
    assert resolve_docs_ref(" 0.14.0 ") == "v0.14.0"
    assert resolve_docs_ref("1.0.0-rc1") == "v1.0.0-rc1"
    assert resolve_docs_ref("1.0.0-rc.1") == "v1.0.0-rc.1"
    assert resolve_docs_ref("1.0.0-beta-2") == "v1.0.0-beta-2"
    assert resolve_docs_ref(None) == "main"
    assert resolve_docs_ref("") == "main"
    assert resolve_docs_ref("   ") == "main"
    assert resolve_docs_ref("0.0.0") == "main"
    assert resolve_docs_ref("0.0.0-rc1") == "main"
    assert resolve_docs_ref("0.0.0-dev") == "main"
    assert resolve_docs_ref("1.2.3-dev1") == "main"
    assert resolve_docs_ref("1.2.3-DEV.1") == "main"
    assert resolve_docs_ref("01.2.3") == "main"
    assert resolve_docs_ref("1.2.3.4") == "main"
    assert resolve_docs_ref("1.2.3-") == "main"
    assert resolve_docs_ref("1.2.3--1") == "main"
    assert resolve_docs_ref("v0.14.0") == "main"
    assert resolve_docs_ref("١.٢.٣") == "main"
    assert resolve_docs_ref("not-a-version!") == "main"

    assert _read_manifest_version(tmp_path / "missing.json") is None
    bad_json = tmp_path / "bad.json"
    bad_json.write_text("{invalid", encoding="utf-8")
    assert _read_manifest_version(bad_json) is None
    bad_utf8 = tmp_path / "bad_utf8.json"
    bad_utf8.write_bytes(b"\xff\xfe")
    assert _read_manifest_version(bad_utf8) is None
    list_json = tmp_path / "list.json"
    list_json.write_text("[]", encoding="utf-8")
    assert _read_manifest_version(list_json) is None
    num_ver = tmp_path / "num.json"
    num_ver.write_text('{"version": 123}', encoding="utf-8")
    assert _read_manifest_version(num_ver) is None
    ok_json = tmp_path / "ok.json"
    ok_json.write_text('{"version": "2.3.4"}', encoding="utf-8")
    assert _read_manifest_version(ok_json) == "2.3.4"


async def test_field_guide_payload_live_targets_and_cold_start_lights_on(
    hass: HomeAssistant,
) -> None:
    """Verify build_field_guide_payload uses live build_effective_targets and is_currently_lights_on."""
    hass.states.async_set("sensor.fg_live_t", "24.0")
    hass.states.async_set("sensor.fg_live_rh", "52.0")
    entry = make_growbox_entry(
        name="Live Parity Tent",
        unique_id="fg_live_parity",
        temp_sensors=("sensor.fg_live_t",),
        humidity_sensors=("sensor.fg_live_rh",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        lights_on_time="06:00:00",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    # Switch phase directly on stored_state without running a coordinator tick:
    # cached coord.data.snapshot.targets still holds early_veg, while build_effective_targets()
    # resolves late_flower cleanly without spurious deviations.
    coord.stored_state.active_phase = GrowthPhase.LATE_FLOWER
    with patch.object(coord, "is_currently_lights_on", return_value=False):
        payload = build_field_guide_payload(hass, growbox=entry.entry_id, language="en")
    assert_matches_typeddict(payload, FieldGuideConfig, label="live_parity_payload")
    tent_ctx = payload["tent_contexts"][0]
    assert tent_ctx["phase"] == GrowthPhase.LATE_FLOWER.value
    assert tent_ctx["targets"]["day_temp_c"] == [22.0, 24.0]
    assert tent_ctx["targets"]["rh_pct"] == [42.0, 48.0]
    assert tent_ctx["is_lights_on"] is False
    assert "active_entries" not in payload  # no spurious deviations for single tent

    # Cold start (coord.data is None) in dark period / drying 0/24 must report is_lights_on=False.
    coord.stored_state.active_phase = GrowthPhase.DRYING
    coord.data = None
    cold_payload = build_field_guide_payload(hass, growbox=entry.entry_id, language="en")
    assert_matches_typeddict(cold_payload, FieldGuideConfig, label="cold_start_payload")
    assert cold_payload["tent_contexts"][0]["is_lights_on"] is False
    assert cold_payload["tent_contexts"][0]["targets"]["hours_on"] == 0.0


def test_field_guide_sanitizers_and_chapter_lookup_guards() -> None:
    """Verify autoflower/telemetry sanitizers, schedule formatting, and chapter KeyError guards."""
    # Non-finite autoflower hours fall back to default 18.0 h (and omit optional card field).
    phases_nan = serialize_phase_reference(autoflower_hours_on=math.nan)
    assert next(r for r in phases_nan if r["phase"] == "early_flower")["autoflower_h"] == 18.0
    phases_low = serialize_phase_reference(autoflower_hours_on=0.2)
    assert next(r for r in phases_low if r["phase"] == "early_flower")["autoflower_h"] == 1.0
    phases_high = serialize_phase_reference(autoflower_hours_on=30.0)
    assert next(r for r in phases_high if r["phase"] == "early_flower")["autoflower_h"] == 24.0

    card_inf_auto = build_field_guide_card_config(language="en", autoflower_hours_on=math.inf)
    assert_matches_typeddict(card_inf_auto, FieldGuideConfig, label="card_inf_auto")
    assert "autoflower_hours_on" not in card_inf_auto

    # Live telemetry filters unknown keys, booleans, and non-finite floats, normalizing -0.0 -> 0.0.
    card_mixed_telem = build_field_guide_card_config(
        language="en",
        live_telemetry={
            "air_temp_c": -0.0,
            "ppfd": 650,
            "rh_pct": math.nan,
            "hours_on": True,
            "room_temp_c": math.inf,
            "unknown_metric": 42.0,
        },
    )
    assert_matches_typeddict(card_mixed_telem, FieldGuideConfig, label="card_mixed_telem")
    telem = card_mixed_telem["live_telemetry"]
    assert telem == {"air_temp_c": 0.0, "ppfd": 650}
    assert math.copysign(1.0, telem["air_temp_c"]) > 0
    assert type(telem["ppfd"]) is int

    card_invalid_telem = build_field_guide_card_config(
        language="en",
        live_telemetry={"unknown_metric": 1.0, "air_temp_c": math.nan},
    )
    assert "live_telemetry" not in card_invalid_telem

    # Schedule formatter defensive fallback on non-finite input and clamping at [0, 24].
    assert _fmt_schedule(math.nan, "en") == "—"
    assert _fmt_schedule(math.inf, "de") == "—"
    assert _fmt_schedule(0.0, "en") == "0/24"
    assert _fmt_schedule(24.0, "de") == "24/0"
    assert _fmt_schedule(30.0, "en") == "24/0"
    assert _fmt_schedule(-5.0, "de") == "0/24"

    # Chapter helpers localize known keys and fail fast with KeyError on unknown keys.
    assert chapter_title("planning", "en") != chapter_title("planning", "de")
    with pytest.raises(KeyError):
        chapter_file("nonexistent_chapter", "en")
    with pytest.raises(KeyError):
        chapter_title("nonexistent_chapter", "de")
    with pytest.raises(KeyError):
        chapter_url("nonexistent_chapter", "en")


def test_field_guide_manual_targets_disabled_axes_and_non_finite_deviations() -> None:
    """Verify manual-mode deviations, disabled temp/RH axes, and non-finite input skipping."""
    base_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # Disabled temperature and RH axes in manual mode surface "Not controlled" / "Nicht geregelt"
    # deviations, omit night_temp, omit temp chip, and show max-RH-only value without detail.
    disabled_axes = replace(
        base_targets,
        is_manual_targets=True,
        control_temperature=False,
        control_rh=False,
    )
    devs_off = compute_tent_guide_deviations(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=disabled_axes,
    )
    for dev in devs_off:
        assert_matches_typeddict(dev, DeviationRecord, label=f"dev_off[{dev['key']}]")
    by_key = {d["key"]: d for d in devs_off}
    assert set(by_key) == {"day_temp", "target_rh"}
    assert by_key["day_temp"]["i18n"]["en"]["configured"] == "Not controlled"
    assert by_key["day_temp"]["i18n"]["de"]["configured"] == "Nicht geregelt"
    assert by_key["day_temp"]["i18n"]["en"]["source"] == "Manual mode"
    assert by_key["target_rh"]["i18n"]["de"]["source"] == "Manueller Modus"

    tip_off_en = build_phase_tip_payload(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="en",
        effective_targets=disabled_axes,
    )
    assert_matches_typeddict(tip_off_en, PhaseTipContent, label="tip_off_en")
    assert all(item["key"] != "temp" for item in tip_off_en["targets"])
    rh_off_en = next(item for item in tip_off_en["targets"] if item["key"] == "rh")
    assert rh_off_en["value"].startswith("Max ")
    assert "detail" not in rh_off_en

    tip_off_de = build_phase_tip_payload(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=[],
        language="de",
        effective_targets=disabled_axes,
    )
    assert_matches_typeddict(tip_off_de, PhaseTipContent, label="tip_off_de")
    rh_off_de = next(item for item in tip_off_de["targets"] if item["key"] == "rh")
    assert rh_off_de["value"].startswith("Max. ")
    assert "detail" not in rh_off_de

    # Manual-mode override with active axes attributes source to manual mode.
    manual_custom_temp = replace(
        base_targets,
        is_manual_targets=True,
        day_temp_c=RangeBand(21.0, 23.0),
    )
    devs_manual = compute_tent_guide_deviations(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=manual_custom_temp,
    )
    assert len(devs_manual) == 1
    assert devs_manual[0]["key"] == "day_temp"
    assert devs_manual[0]["i18n"]["en"]["source"] == "Manual mode"

    # Non-finite photoperiod hours, irrigation pulses, and curing burp thresholds are skipped.
    nan_hours = replace(base_targets, hours_on=math.nan)
    devs_non_finite = compute_tent_guide_deviations(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=nan_hours,
        irrigation_pulses=[
            ("NaN Zone", SubstrateType.COCO_ROCKWOOL, math.nan),
            ("Inf Zone", SubstrateType.STANDARD_SOIL, math.inf),
        ],
        curing_burp_thresholds=[("NaN Jar", math.nan), ("Inf Jar", -math.inf)],
    )
    assert devs_non_finite == []


def test_field_guide_propagation_phase_tips_and_reference_en_de() -> None:
    """Field guide phase reference and phase tips support GrowthPhase.PROPAGATION in EN and DE."""
    ref_no_dome = serialize_phase_reference(
        carbon_filter_installed=True,
        propagation_dome_used=False,
    )
    assert ref_no_dome[0]["phase"] == "propagation"
    assert ref_no_dome[0]["akf_rh_cap_active"] is True
    assert ref_no_dome[0]["hard_max_rh_pct"] == 68.0
    assert ref_no_dome[0]["unclipped_hard_max_rh_pct"] == 88.0
    assert ref_no_dome[0]["unclipped_rh_pct"] == [75.0, 85.0]

    ref_dome = serialize_phase_reference(
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert ref_dome[0]["phase"] == "propagation"
    assert ref_dome[0]["akf_rh_cap_active"] is False
    assert ref_dome[0]["hard_max_rh_pct"] == 88.0
    assert ref_dome[0]["target_rh_pct"] == [75.0, 85.0]

    for lang, expected_marker in (("en", "**When to advance:**"), ("de", "**Wann weiter:**")):
        tip = build_phase_tip_payload(
            GrowthPhase.PROPAGATION,
            genetics=GeneticsType.PHOTOPERIOD,
            substrates=[SubstrateType.COCO_ROCKWOOL],
            language=lang,
            propagation_dome_used=True,
        )
        assert_matches_typeddict(tip, PhaseTipContent, label=f"prop_tip_{lang}")
        assert "02" in tip["chapter_label"]
        assert any(expected_marker in line for line in tip["tips"])
