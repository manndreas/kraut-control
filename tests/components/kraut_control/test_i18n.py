"""Tests for centralized runtime i18n loader and locale/{en,de}.json parity."""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path
from typing import Any, cast

import pytest

from custom_components.kraut_control.engine import IrrigationMode
from custom_components.kraut_control.engine.models import (
    ActuatorRole,
    FusionStrategy,
    GeneticsType,
    GrowthPhase,
    LightIntensityMode,
    OperatingMode,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
)
from custom_components.kraut_control.frontend.field_guide import CHAPTERS
from custom_components.kraut_control.i18n import (
    DEFAULT_LOCALE,
    available_locales,
    format_band,
    format_number,
    normalize_language,
    t,
    t_list,
    t_or,
    t_section,
)

_LOCALE_DIR = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control" / "locale"
_PH_RE = re.compile(r"\{[a-zA-Z0-9_]+(?::[^}]+)?\}")


def _flatten_locale(payload: Any, prefix: str = "") -> dict[str, Any]:
    leaves: dict[str, Any] = {}
    if isinstance(payload, dict):
        for key, value in payload.items():
            path = f"{prefix}.{key}" if prefix else key
            if isinstance(value, dict):
                leaves.update(_flatten_locale(value, path))
            else:
                leaves[path] = value
    return leaves


def _assert_locale_parity(
    path: Path,
    en_leaves: dict[str, Any],
    disallowed: str,
) -> None:
    raw = path.read_text(encoding="utf-8")
    assert disallowed not in raw.lower(), f"Disallowed genus term in {path.name}"
    loc_data = json.loads(raw)
    loc_leaves = _flatten_locale(loc_data)
    assert set(loc_leaves) == set(en_leaves), f"Key mismatch in {path.name}"
    for key, en_val in en_leaves.items():
        loc_val = loc_leaves[key]
        assert type(loc_val) is type(en_val), f"Type mismatch at {path.name}:{key}"
        if isinstance(en_val, list):
            assert len(loc_val) == len(en_val), f"List length mismatch at {path.name}:{key}"
            for idx, (e_item, l_item) in enumerate(zip(en_val, loc_val, strict=True)):
                assert set(_PH_RE.findall(l_item)) == set(_PH_RE.findall(e_item)), (
                    f"Placeholder mismatch at {path.name}:{key}[{idx}]"
                )
        elif isinstance(en_val, str):
            assert set(_PH_RE.findall(loc_val)) == set(_PH_RE.findall(en_val)), (
                f"Placeholder mismatch at {path.name}:{key}"
            )


def _extract_safety_event_codes(node: ast.Call) -> set[str]:
    codes: set[str] = set()
    if not (isinstance(node.func, ast.Name) and node.func.id == "SafetyEvent"):
        return codes
    for kw in node.keywords:
        if kw.arg != "code":
            continue
        if isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, str):
            codes.add(kw.value.value.split(":", 1)[0])
        elif isinstance(kw.value, ast.JoinedStr) and kw.value.values:
            first = kw.value.values[0]
            if isinstance(first, ast.Constant) and isinstance(first.value, str):
                base = first.value.split(":", 1)[0]
                if base:
                    codes.add(base)
    return codes


def _collect_engine_reason_literals(engine_dir: Path) -> set[str]:
    literals: set[str] = set()
    for py_path in sorted(engine_dir.glob("*.py")):
        tree = ast.parse(py_path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                literals.update(_extract_safety_event_codes(node))
            elif isinstance(node, ast.keyword) and node.arg in ("reason_key", "headline_reason"):
                literals.update(
                    sub.value
                    for sub in ast.walk(node.value)
                    if isinstance(sub, ast.Constant) and isinstance(sub.value, str)
                )
            elif (
                isinstance(node, ast.Return)
                and isinstance(node.value, ast.Tuple)
                and len(node.value.elts) == 3
                and isinstance(node.value.elts[1], ast.Constant)
                and isinstance(node.value.elts[1].value, str)
            ):
                literals.add(node.value.elts[1].value)
            elif isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Name) and "reason" in target.id:
                        literals.update(
                            sub.value
                            for sub in ast.walk(node.value)
                            if isinstance(sub, ast.Constant) and isinstance(sub.value, str)
                        )
    return literals


def _collect_fault_reason_literals(module_paths: tuple[Path, ...]) -> set[str]:
    literals: set[str] = set()
    for py_path in module_paths:
        assert py_path.is_file(), f"Missing module {py_path}"
        tree = ast.parse(py_path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr in ("add", "add_reason")
                and node.args
                and isinstance(node.args[0], ast.Constant)
                and isinstance(node.args[0].value, str)
            ):
                literals.add(node.args[0].value)
    return literals


def test_locale_files_parity_placeholders_enums_and_terminology() -> None:
    """Verify EN/DE runtime locale JSON files share exact keys, list lengths, and placeholders."""
    locale_files = sorted(_LOCALE_DIR.glob("*.json"))
    assert {p.stem for p in locale_files} == {"en", "de"}
    assert available_locales() == ("en", "de")

    en_data = json.loads((_LOCALE_DIR / "en.json").read_text(encoding="utf-8"))
    en_leaves = _flatten_locale(en_data)
    disallowed = "ca" + "nna" + "bi" + "s"

    for path in locale_files:
        _assert_locale_parity(path, en_leaves, disallowed)

    # Enum & chapter coverage in runtime locale catalogs
    assert set(en_data["phases"]) == {p.value for p in GrowthPhase}
    assert set(en_data["guide"]["phase_guidance"]) == {p.value for p in GrowthPhase}
    assert set(en_data["guide"]["substrates"]) == {s.value for s in SubstrateType}
    assert set(en_data["guide"]["chapters"]) == {c.key for c in CHAPTERS}
    assert {r.value for r in ActuatorRole} <= set(en_data["logbook"]["roles"])

    # Settings Hub enum label tables stay in exact parity with engine enums and selector options
    strings_data = json.loads((_LOCALE_DIR.parent / "strings.json").read_text(encoding="utf-8"))
    selectors = strings_data["selector"]
    expected_settings_enums: dict[str, set[str]] = {
        "operating_mode": {e.value for e in OperatingMode},
        "fusion_strategy": {e.value for e in FusionStrategy},
        "genetics_type": {e.value for e in GeneticsType},
        "light_intensity_mode": {e.value for e in LightIntensityMode},
        "ventilation_recovery_type": {e.value for e in VentilationRecoveryType},
        "standby_release_policy": {e.value for e in StandbyReleasePolicy},
        "irrigation_mode": {e.value for e in IrrigationMode},
        "camera_view": set(selectors["camera_view"]["options"]),
        "export_format": set(selectors["export_format"]["options"]),
    }
    settings_enums = en_data["settings_hub"]["enums"]
    assert set(settings_enums) == set(expected_settings_enums)
    for enum_key, expected_values in expected_settings_enums.items():
        assert set(settings_enums[enum_key]) == expected_values, (
            f"settings_hub.enums.{enum_key} drift"
        )

    # Every engine ActuatorCommand reason_key literal & SafetyEvent code base key must be localized
    known_reasons = set(en_data["logbook"]["reasons"])
    fault_reasons = _collect_fault_reason_literals(
        (
            _LOCALE_DIR.parent / "coordinator" / "faults.py",
            _LOCALE_DIR.parent / "coordinator" / "__init__.py",
        )
    )
    assert fault_reasons, "Expected fault reason literals from coordinator/faults.py"
    discovered_reasons = (
        _collect_engine_reason_literals(_LOCALE_DIR.parent / "engine") | fault_reasons
    )
    missing_reasons = discovered_reasons - known_reasons
    assert not missing_reasons, f"Unlocalized engine/fault reasons: {sorted(missing_reasons)}"


def test_i18n_helpers_normalization_fallbacks_and_formatting() -> None:
    """Verify normalize_language, t, t_or, t_list, t_section, and locale-aware numbers."""
    assert normalize_language("de-AT") == "de"
    assert normalize_language("DE_CH") == "de"
    assert normalize_language("en-US") == "en"
    assert normalize_language("fr") == DEFAULT_LOCALE
    assert normalize_language(None) == DEFAULT_LOCALE
    assert normalize_language("") == DEFAULT_LOCALE

    assert t("en", "dashboard.cockpit", name="Tent 1") == "Tent 1 · Cockpit"
    assert t("de-DE", "dashboard.activity") == "Aktivität"
    assert t("fr", "dashboard.activity") == "Activity"

    with pytest.raises(KeyError):
        t("en", "does.not.exist")
    with pytest.raises(KeyError):
        t_list("en", "dashboard.activity")
    with pytest.raises(KeyError):
        t_section("en", "dashboard.activity")

    assert t_or("de", "logbook.roles.exhaust_fan", "fallback") == "Abluft"
    assert t_or("de", "logbook.roles.unknown_role", "fallback {x}", x="ok") == "fallback ok"
    assert len(t_list("de", "guide.phase_guidance.seedling")) == 4
    dash_section = t_section("en", "dashboard")
    assert "cockpit" in dash_section
    # Returned sections are read-only proxies so callers cannot corrupt the global catalog.
    with pytest.raises(TypeError):
        cast(dict[str, Any], dash_section)["cockpit"] = "CORRUPTED"
    assert t_section("en", "dashboard")["cockpit"] == "{name} · Cockpit"

    assert format_number(24.5, "en") == "24.5"
    assert format_number(24.5, "de") == "24,5"
    assert format_number(24.0, "de") == "24"
    assert format_band(0.8, 1.0, "de", decimals=2) == "0,80–1,00"


def test_field_guide_locale_catalogs_parity_and_terminology() -> None:
    """Verify locale/field_guide/{en,de}.json structural, placeholder, and terminology parity."""
    fg_dir = _LOCALE_DIR / "field_guide"
    fg_files = sorted(fg_dir.glob("*.json"))
    assert {p.stem for p in fg_files} == set(available_locales())

    en_fg = json.loads((fg_dir / "en.json").read_text(encoding="utf-8"))
    en_ui_leaves = _flatten_locale(en_fg["ui"])
    en_zone_ids = [z["id"] for z in en_fg["triage_zones"]]
    en_sym_ids = [[s["id"] for s in z["symptoms"]] for z in en_fg["triage_zones"]]
    en_chap_nums = [c["num"] for c in en_fg["chapters"]]
    disallowed = "ca" + "nna" + "bi" + "s"
    guide_root = _LOCALE_DIR.parents[2] / "docs" / "guide"

    for path in fg_files:
        raw = path.read_text(encoding="utf-8")
        assert disallowed not in raw.lower(), f"Disallowed genus term in {path.name}"
        data = json.loads(raw)
        docs_lang = data["docs_lang"]
        assert (guide_root / docs_lang / data["glossary_file"]).is_file()

        # UI strings: exact key, type, list-length & placeholder parity
        ui_leaves = _flatten_locale(data["ui"])
        assert set(ui_leaves) == set(en_ui_leaves), f"UI key mismatch in {path.name}"
        for key, en_val in en_ui_leaves.items():
            loc_val = ui_leaves[key]
            assert type(loc_val) is type(en_val), f"UI type mismatch at {path.name}:{key}"
            if isinstance(en_val, list):
                assert len(loc_val) == len(en_val), f"UI list length mismatch at {path.name}:{key}"
                for idx, (e_item, l_item) in enumerate(zip(en_val, loc_val, strict=True)):
                    assert set(_PH_RE.findall(l_item)) == set(_PH_RE.findall(e_item)), (
                        f"Placeholder mismatch at {path.name}:{key}[{idx}]"
                    )
            elif isinstance(en_val, str):
                assert set(_PH_RE.findall(loc_val)) == set(_PH_RE.findall(en_val)), (
                    f"Placeholder mismatch at {path.name}:{key}"
                )

        # Triage zones & symptoms parity + valid handbook links
        assert [z["id"] for z in data["triage_zones"]] == en_zone_ids
        assert [[s["id"] for s in z["symptoms"]] for z in data["triage_zones"]] == en_sym_ids
        for z_en, z_loc in zip(en_fg["triage_zones"], data["triage_zones"], strict=True):
            assert z_loc["label"].strip()
            for s_en, s_loc in zip(z_en["symptoms"], z_loc["symptoms"], strict=True):
                assert len(s_loc["check"]) == len(s_en["check"]) >= 1
                for field in ("label", "cause", "tag", "why", "action", "confused"):
                    assert isinstance(s_loc[field], str) and s_loc[field].strip()
                assert (guide_root / docs_lang / s_loc["chapter"]).is_file()

        # Chapters & glossary parity + valid handbook links
        assert [c["num"] for c in data["chapters"]] == en_chap_nums
        for c_en, c_loc in zip(en_fg["chapters"], data["chapters"], strict=True):
            assert len(c_loc["points"]) == len(c_en["points"]) >= 2
            assert (guide_root / docs_lang / c_loc["file"]).is_file()

        assert len(data["glossary"]) == len(en_fg["glossary"]) == 80
        for g_loc in data["glossary"]:
            for field in ("term", "cat", "def"):
                assert isinstance(g_loc[field], str) and g_loc[field].strip()
            assert (guide_root / docs_lang / g_loc["file"]).is_file()

        # Settings Finder quick-reference parity (#26 Stage 0)
        en_settings_map = en_fg["settings_map"]
        loc_settings_map = data["settings_map"]
        assert len(loc_settings_map) == len(en_settings_map) >= 12
        assert [item["id"] for item in loc_settings_map] == [item["id"] for item in en_settings_map]
        assert [item["source"] for item in loc_settings_map] == [
            item["source"] for item in en_settings_map
        ]
        valid_sources = set(data["ui"]["setup_where_sources"])
        for item in loc_settings_map:
            assert item["source"] in valid_sources
            for field in ("topic", "path", "examples", "keywords", "effect"):
                assert isinstance(item[field], str) and item[field].strip()

    # Settings Hub menu breadcrumbs stay aligned with the real HA options/subentry labels
    comp_dir = _LOCALE_DIR.parent
    for lang, strings_path in (
        ("en", comp_dir / "strings.json"),
        ("de", comp_dir / "translations" / "de.json"),
    ):
        ha_strings = json.loads(strings_path.read_text(encoding="utf-8"))
        menu_opts = ha_strings["options"]["step"]["init"]["menu_options"]
        menus = t_section(lang, "settings_hub")["menus"]
        assert menus["options_tuning"].endswith(menu_opts["tuning"])
        assert menus["options_placements"].endswith(menu_opts["sensor_placements"])
        assert menus["options_auxiliary"].endswith(menu_opts["auxiliary_sensors"])
        assert menus["options_camera"].endswith(menu_opts["camera"])
        curing_type = ha_strings["config_subentries"]["curing_container"]["entry_type"]
        assert curing_type in menus["subentry_curing"]

    # German Field Guide uses unified "Geräte-Verknüpfung" terminology matching translations/de.json
    de_fg_raw = (fg_dir / "de.json").read_text(encoding="utf-8")
    assert "Geräte-Kopplung" not in de_fg_raw
    assert "Geräte-Verknüpfung" in de_fg_raw


def test_sync_translations_tool_checks_lists_hassfest_terminology_and_card_i18n(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify Hassfest, locale parity, terminology, and per-card TS i18n guards."""
    from tools import sync_translations as st

    # Repo artifacts must be completely in sync right now
    assert st.main(["--check"]) == 0
    assert st.sync_card_i18n(check_only=True) is True

    # Per-card i18n sync writes expected files, detects stale extra files, and cleans up legacy file
    out_dir = tmp_path / "i18n"
    legacy_path = tmp_path / "card_i18n.ts"
    legacy_path.write_text("// legacy monolith\n", encoding="utf-8")
    monkeypatch.setattr(st, "CARD_I18N_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(st, "LEGACY_CARD_I18N_PATH", legacy_path)
    assert st.sync_card_i18n(check_only=True) is False
    assert st.sync_card_i18n(check_only=False) is False
    assert not legacy_path.exists()
    assert (out_dir / "locales.ts").is_file()
    assert (out_dir / "status_card.ts").is_file()
    assert st.sync_card_i18n(check_only=True) is True

    stale_file = out_dir / "stale_removed_card.ts"
    stale_file.write_text("// stale\n", encoding="utf-8")
    assert st.sync_card_i18n(check_only=True) is False
    assert st.sync_card_i18n(check_only=False) is False
    assert not stale_file.exists()
    assert st.sync_card_i18n(check_only=True) is True

    # Quoted placeholder detection (Hassfest guard)
    quoted_file = tmp_path / "strings_bad.json"
    quoted_file.write_text(
        json.dumps({"exceptions": {"bad": {"message": "Bad '{mode}' value"}}}),
        encoding="utf-8",
    )
    quoted_errors = st.validate_hassfest_strings([quoted_file])
    assert len(quoted_errors) == 1
    assert "quoted placeholder" in quoted_errors[0]

    # Invalid Hassfest translation key detection (leading/trailing _ or -, uppercase)
    bad_keys_file = tmp_path / "strings_bad_keys.json"
    bad_keys_file.write_text(
        json.dumps(
            {
                "entity": {
                    "_bad": {"name": "Leading underscore"},
                    "bad-": {"name": "Trailing hyphen"},
                    "BadKey": {"name": "Uppercase"},
                }
            }
        ),
        encoding="utf-8",
    )
    key_errors = st.validate_hassfest_strings([bad_keys_file])
    assert len(key_errors) == 3
    assert any("_bad" in e for e in key_errors)
    assert any("bad-" in e for e in key_errors)
    assert any("BadKey" in e for e in key_errors)

    # List length & format-specifier placeholder parity
    base_json = tmp_path / "en.json"
    bad_json = tmp_path / "de.json"
    base_json.write_text(
        json.dumps({"items": ["Value {v:.1f}", "Second"]}),
        encoding="utf-8",
    )
    bad_json.write_text(
        json.dumps({"items": ["Wert {v}"]}),
        encoding="utf-8",
    )
    list_errors = st.validate_json_tree_parity(base_json, [bad_json])
    assert any("list length mismatch" in e for e in list_errors)

    bad_json.write_text(
        json.dumps({"items": ["Wert {v}", "Zweiter"]}),
        encoding="utf-8",
    )
    ph_errors = st.validate_json_tree_parity(base_json, [bad_json])
    assert any("placeholder mismatch" in e for e in ph_errors)

    # Disallowed terminology detection
    bad_term_file = tmp_path / "term.json"
    bad_term_file.write_text(
        json.dumps({"note": "Do not mention " + "ca" + "nna" + "bi" + "s here"}),
        encoding="utf-8",
    )
    term_errors = st.validate_terminology([bad_term_file])
    assert len(term_errors) == 1


def test_no_shouted_all_caps_emphasis_in_strings_or_locales() -> None:
    """Enforce UX-05 UI Style Guide rule: use bold instead of ALL-CAPS emphasis."""
    component_dir = _LOCALE_DIR.parent
    allowed_acronyms = frozenset(
        {
            "PPFD",
            "SCROG",
            "HVAC",
            "JPEG",
            "JSON",
            "YAML",
            "HTML",
            "HTTP",
            "HTTPS",
            "MQTT",
            "RTSP",
            "UUID",
            "WCAG",
        }
    )
    caps_re = re.compile(r"\b[A-ZÄÖÜ]{4,}\b")
    paths = [
        component_dir / "strings.json",
        *sorted((component_dir / "translations").glob("*.json")),
        *sorted(_LOCALE_DIR.glob("*.json")),
        *sorted((_LOCALE_DIR / "field_guide").glob("*.json")),
    ]

    violations: list[str] = []

    def _scan(obj: Any, rel: Path, dotted: str = "") -> None:
        if isinstance(obj, dict):
            for k, v in obj.items():
                _scan(v, rel, f"{dotted}.{k}" if dotted else str(k))
        elif isinstance(obj, list):
            for idx, v in enumerate(obj):
                _scan(v, rel, f"{dotted}[{idx}]")
        elif isinstance(obj, str):
            bad = [m.group(0) for m in caps_re.finditer(obj) if m.group(0) not in allowed_acronyms]
            if bad:
                violations.append(f"{rel}:{dotted} -> {bad}")

    for path in paths:
        _scan(json.loads(path.read_text(encoding="utf-8")), path.relative_to(component_dir))

    assert not violations, f"Shouted ALL-CAPS words found (use **bold** instead): {violations}"
