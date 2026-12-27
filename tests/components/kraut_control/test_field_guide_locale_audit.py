"""Contract and alignment tests for ``locale/field_guide/{en,de}.json``."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any, Final

from custom_components.kraut_control.advisors.ai import ALL_AI_SECTIONS
from custom_components.kraut_control.frontend.field_guide import CHAPTERS

_REPO_ROOT: Final = Path(__file__).resolve().parents[3]
_COMPONENT_DIR: Final = _REPO_ROOT / "custom_components" / "kraut_control"
_FG_LOCALE_DIR: Final = _COMPONENT_DIR / "locale" / "field_guide"
_FALLBACKS_TS: Final = _REPO_ROOT / "frontend" / "src" / "cards" / "field_guide" / "fallbacks.ts"

_SYMPTOM_GROUPS_RE: Final = re.compile(
    r"export const SYMPTOM_LIVE_GROUPS[^=]*=\s*\{(?P<body>.*?)\};",
    re.DOTALL,
)
_SYMPTOM_KEY_RE: Final = re.compile(r"^\s*([a-z0-9_]+):", re.MULTILINE)
_BOLD_ALLOWED_RE: Final = re.compile(
    r"^(?:ui\.diag_note|triage_zones\[\d+\]\.symptoms\[\d+\]\.(?:cause|why|action|confused|check\[\d+\]))$"
)


def _load_json(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    assert isinstance(data, dict)
    return data


def _iter_leaf_strings(obj: Any, prefix: str = "") -> Iterator[tuple[str, str]]:
    if isinstance(obj, dict):
        for key, value in obj.items():
            path = f"{prefix}.{key}" if prefix else str(key)
            yield from _iter_leaf_strings(value, path)
    elif isinstance(obj, list):
        for idx, value in enumerate(obj):
            yield from _iter_leaf_strings(value, f"{prefix}[{idx}]")
    elif isinstance(obj, str):
        yield prefix, obj


def _symptom_by_id(catalog: dict[str, Any], symptom_id: str) -> dict[str, Any]:
    for zone in catalog["triage_zones"]:
        for symptom in zone["symptoms"]:
            if symptom["id"] == symptom_id:
                assert isinstance(symptom, dict)
                return symptom
    raise AssertionError(f"Symptom {symptom_id!r} not found")


def _settings_item_by_id(catalog: dict[str, Any], item_id: str) -> dict[str, Any]:
    for item in catalog["settings_map"]:
        if item["id"] == item_id:
            assert isinstance(item, dict)
            return item
    raise AssertionError(f"Settings map entry {item_id!r} not found")


def test_field_guide_locale_ai_sources_and_triage_live_groups_match_code() -> None:
    """Ensure AI context source labels and triage symptom IDs match backend/frontend registries."""
    en_fg = _load_json(_FG_LOCALE_DIR / "en.json")
    de_fg = _load_json(_FG_LOCALE_DIR / "de.json")

    expected_sections = list(ALL_AI_SECTIONS)
    assert list(en_fg["ui"]["ai_sources"]) == expected_sections
    assert list(de_fg["ui"]["ai_sources"]) == expected_sections

    match = _SYMPTOM_GROUPS_RE.search(_FALLBACKS_TS.read_text(encoding="utf-8"))
    assert match is not None
    live_group_ids = set(_SYMPTOM_KEY_RE.findall(match.group("body")))
    en_symptom_ids = {s["id"] for z in en_fg["triage_zones"] for s in z["symptoms"]}
    de_symptom_ids = {s["id"] for z in de_fg["triage_zones"] for s in z["symptoms"]}
    assert en_symptom_ids == de_symptom_ids == live_group_ids


def test_field_guide_locale_chapters_glossary_and_entity_names_stay_synced() -> None:
    """Keep chapter titles, glossary cross-links, and quoted entity names aligned across locales."""
    en_fg = _load_json(_FG_LOCALE_DIR / "en.json")
    de_fg = _load_json(_FG_LOCALE_DIR / "de.json")

    for lang, fg_data, ha_strings_path in (
        ("en", en_fg, _COMPONENT_DIR / "strings.json"),
        ("de", de_fg, _COMPONENT_DIR / "translations" / "de.json"),
    ):
        runtime_locale = _load_json(_COMPONENT_DIR / "locale" / f"{lang}.json")
        guide_chapters = runtime_locale["guide"]["chapters"]
        assert len(fg_data["chapters"]) == len(CHAPTERS)
        for ch_meta, fg_ch in zip(CHAPTERS, fg_data["chapters"], strict=True):
            assert fg_ch["num"] == ch_meta.number
            assert fg_ch["title"] == guide_chapters[ch_meta.key]["title"]
            assert fg_ch["file"] == guide_chapters[ch_meta.key]["file"]

        # Chapter 00 footer link in My Setup must match Chapter 00's canonical localized title.
        assert fg_data["chapters"][0]["title"] in fg_data["ui"]["setup_ch00_link"]

        # Quoted HA entity labels inside triage advice must match strings.json / translations.
        ha_strings = _load_json(ha_strings_path)
        entity_strings = ha_strings["entity"]
        assert (
            entity_strings["number"]["max_light_intensity"]["name"]
            in _symptom_by_id(fg_data, "light_stress")["action"]
        )
        assert (
            entity_strings["number"]["max_circulation_speed"]["name"]
            in _symptom_by_id(fg_data, "wind_burn")["action"]
        )
        assert (
            entity_strings["binary_sensor"]["dark_period_light_leak"]["name"]
            in _symptom_by_id(fg_data, "hermie")["check"][0]
        )

    # Every triage symptom and glossary item must link to the matching chapter number in EN & DE.
    for z_en, z_de in zip(en_fg["triage_zones"], de_fg["triage_zones"], strict=True):
        for s_en, s_de in zip(z_en["symptoms"], z_de["symptoms"], strict=True):
            assert s_en["chapter"][:2] == s_de["chapter"][:2]

    en_cat_counts: list[int] = []
    de_cat_counts: list[int] = []
    seen_en: dict[str, int] = {}
    seen_de: dict[str, int] = {}
    for g_en, g_de in zip(en_fg["glossary"], de_fg["glossary"], strict=True):
        en_tag = "GLOSS" if g_en["file"] == en_fg["glossary_file"] else g_en["file"][:2]
        de_tag = "GLOSS" if g_de["file"] == de_fg["glossary_file"] else g_de["file"][:2]
        assert en_tag == de_tag, f"Glossary file chapter mismatch for {g_en['term']}"
        seen_en[g_en["cat"]] = seen_en.get(g_en["cat"], 0) + 1
        seen_de[g_de["cat"]] = seen_de.get(g_de["cat"], 0) + 1
    en_cat_counts.extend(seen_en.values())
    de_cat_counts.extend(seen_de.values())
    assert en_cat_counts == de_cat_counts


def test_field_guide_locale_settings_map_alignment_and_string_hygiene() -> None:
    """Verify Settings Finder group references, reload accuracy, keyword parity, and text hygiene."""
    en_fg = _load_json(_FG_LOCALE_DIR / "en.json")
    de_fg = _load_json(_FG_LOCALE_DIR / "de.json")

    for lang, fg_data, hub_prefix in (
        ("en", en_fg, "Settings Hub → "),
        ("de", de_fg, "Einstellungs-Hub → "),
    ):
        runtime_locale = _load_json(_COMPONENT_DIR / "locale" / f"{lang}.json")
        valid_groups = set(runtime_locale["settings_hub"]["groups"].values()) | {
            runtime_locale["settings_card"]["scope_global"]
        }

        ids = [item["id"] for item in fg_data["settings_map"]]
        assert len(ids) == len(set(ids)), f"Duplicate settings_map IDs in {lang}"

        for item in fg_data["settings_map"]:
            path_text: str = item["path"]
            if path_text.startswith(hub_prefix):
                segment = path_text.removeprefix(hub_prefix).split(" · ", 1)[0]
                primary_group = segment.split(" (", 1)[0].strip()
                assert primary_group in valid_groups, (
                    f"{lang} settings_map[{item['id']}] references unknown group {primary_group!r}"
                )

        # Reload-effect accuracy guards against settings_catalog/specs.py metadata.
        assert "Hub" in _settings_item_by_id(fg_data, "sensors_placement")["effect"]
        assert "Sub-entry" in _settings_item_by_id(en_fg, "climate_offsets")["effect"]
        assert "Untereintrag" in _settings_item_by_id(de_fg, "climate_offsets")["effect"]
        assert "Min dim" in _settings_item_by_id(en_fg, "light_photoperiod")["effect"]
        assert "Mindestdimmwert" in _settings_item_by_id(de_fg, "light_photoperiod")["effect"]
        assert "Manual hold" in _settings_item_by_id(en_fg, "auxiliary_energy_ai")["effect"]
        assert "Haltezeit" in _settings_item_by_id(de_fg, "auxiliary_energy_ai")["effect"]
        assert "Schalter" in _settings_item_by_id(de_fg, "quiet_hours")["effect"]

        # String hygiene: no raw whitespace defects, ASCII ellipses, or unrendered bold Markdown.
        for dotted, value in _iter_leaf_strings(fg_data):
            assert value == value.strip(), f"{lang} {dotted} has leading/trailing whitespace"
            assert "  " not in value, f"{lang} {dotted} contains consecutive spaces"
            assert "..." not in value, f"{lang} {dotted} uses ASCII '...' instead of '…'"
            assert value.count("**") % 2 == 0, f"{lang} {dotted} has unbalanced bold markers"
            if "**" in value:
                assert _BOLD_ALLOWED_RE.match(dotted), (
                    f"{lang} {dotted} contains '**' in a plain-text field not rendered as Markdown"
                )

    # Bilingual search keywords in settings_map stay identical in token coverage across EN & DE.
    for en_item, de_item in zip(en_fg["settings_map"], de_fg["settings_map"], strict=True):
        assert set(en_item["keywords"].split()) == set(de_item["keywords"].split()), (
            f"settings_map[{en_item['id']}] bilingual keyword drift"
        )
