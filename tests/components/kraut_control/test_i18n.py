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
    ManualTargetMode,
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
    format_int,
    format_number,
    format_percent,
    format_unit,
    normalize_language,
    t,
    t_list,
    t_or,
    t_section,
)
from tools.sync_translations import validate_json_tree_parity, validate_terminology

_LOCALE_DIR = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control" / "locale"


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

    assert validate_json_tree_parity(_LOCALE_DIR / "en.json", locale_files) == []
    assert validate_terminology(locale_files) == []
    en_data = json.loads((_LOCALE_DIR / "en.json").read_text(encoding="utf-8"))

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
        "manual_target_mode": {e.value for e in ManualTargetMode},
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
    assert format_percent(65.0, "en") == "65%"
    assert format_percent(65.5, "de", decimals=1) == "65,5\u00a0%"
    assert format_unit(24.5, None, "en") == "24.5"
    assert format_unit(60.0, "%", "de") == "60\u00a0%"
    assert format_unit(24.5, "°C", "de", decimals=1) == "24,5\u00a0°C"
    assert format_int(7680, "en") == "7,680"
    assert format_int(7680, "de") == "7.680"

    # JS-only card sections are excluded from the Python runtime catalog; status_card stays loaded.
    with pytest.raises(KeyError):
        t_section("en", "settings_card")
    assert "state_optimal" in t_section("en", "status_card")

    # Shared coercion primitives (strict_finite_float, clamp_finite_float, UTC-ISO helpers)
    from datetime import UTC, datetime, timedelta, timezone

    from custom_components.kraut_control.coercion import (
        clamp_finite_float,
        dt_to_iso,
        ensure_utc,
        iso_to_dt,
        strict_finite_float,
    )

    assert strict_finite_float(3) == 3.0
    assert strict_finite_float(2.5) == 2.5
    assert strict_finite_float(True) is None
    assert strict_finite_float("2.5") is None
    assert strict_finite_float(float("nan")) is None
    assert strict_finite_float(float("inf")) is None
    assert clamp_finite_float(-5.0, minimum=0.0, maximum=10.0) == 0.0
    assert clamp_finite_float(15.0, minimum=0.0, maximum=10.0) == 10.0
    assert clamp_finite_float(5.0, minimum=0.0) == 5.0
    assert clamp_finite_float(float("nan"), minimum=1.0, maximum=10.0) == 1.0
    assert clamp_finite_float(True, minimum=2.0) == 2.0
    naive_dt = datetime(2026, 6, 1, 12, 0)
    assert ensure_utc(naive_dt) == datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    tz2 = datetime(2026, 6, 1, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    assert ensure_utc(tz2) == datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    assert dt_to_iso(None) is None
    assert dt_to_iso(ensure_utc(naive_dt)) == "2026-06-01T12:00:00+00:00"
    assert iso_to_dt(None) is None
    assert iso_to_dt("") is None
    assert iso_to_dt("not-a-date") is None
    assert iso_to_dt("2026-06-01T12:00:00Z") == datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    assert iso_to_dt("2026-06-01T12:00:00") == datetime(2026, 6, 1, 12, 0, tzinfo=UTC)


def test_field_guide_locale_catalogs_parity_and_terminology() -> None:
    """Verify locale/field_guide/{en,de}.json structural, placeholder, and terminology parity."""
    fg_dir = _LOCALE_DIR / "field_guide"
    fg_files = sorted(fg_dir.glob("*.json"))
    assert {p.stem for p in fg_files} == set(available_locales())
    assert validate_json_tree_parity(fg_dir / "en.json", fg_files) == []
    assert validate_terminology(fg_files) == []

    en_fg = json.loads((fg_dir / "en.json").read_text(encoding="utf-8"))
    en_zone_ids = [z["id"] for z in en_fg["triage_zones"]]
    en_sym_ids = [[s["id"] for s in z["symptoms"]] for z in en_fg["triage_zones"]]
    en_chap_nums = [c["num"] for c in en_fg["chapters"]]
    guide_root = _LOCALE_DIR.parents[2] / "docs" / "guide"

    for path in fg_files:
        data = json.loads(path.read_text(encoding="utf-8"))
        docs_lang = data["docs_lang"]
        assert (guide_root / docs_lang / data["glossary_file"]).is_file()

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

        assert len(data["glossary"]) == len(en_fg["glossary"]) == 103
        for g_loc in data["glossary"]:
            for field in ("term", "cat", "def"):
                assert isinstance(g_loc[field], str) and g_loc[field].strip()
            assert (guide_root / docs_lang / g_loc["file"]).is_file()

        # Settings Finder quick-reference parity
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

    # Per-card i18n sync writes expected files and detects stale extra files
    out_dir = tmp_path / "i18n"
    monkeypatch.setattr(st, "CARD_I18N_OUTPUT_DIR", out_dir)
    assert st.sync_card_i18n(check_only=True) is False
    assert st.sync_card_i18n(check_only=False) is False
    assert (out_dir / "locales.ts").is_file()
    assert (out_dir / "status_card.ts").is_file()
    assert (out_dir / "field_guide_types.ts").is_file()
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

    # Disallowed terminology detection (genus, derivatives, and slang; allows "scannable")
    for sample in (
        "Do not mention " + "ca" + "nna" + "bi" + "s here",
        "Avoid " + "ca" + "nna" + "binoid here",
        "Avoid " + "ma" + "ri" + "juana here",
    ):
        bad_term_file = tmp_path / "term.json"
        bad_term_file.write_text(json.dumps({"note": sample}), encoding="utf-8")
        assert len(st.validate_terminology([bad_term_file])) == 1

    ok_term_file = tmp_path / "ok.json"
    ok_term_file.write_text(
        json.dumps({"note": "Fast, scannable kraut ECS guide (Ca…is / Ca…oid)"}),
        encoding="utf-8",
    )
    assert st.validate_terminology([ok_term_file]) == []


def test_no_shouted_all_caps_emphasis_in_strings_or_locales() -> None:
    """Enforce UI Style Guide rule: use bold instead of ALL-CAPS emphasis."""
    component_dir = _LOCALE_DIR.parent
    allowed_acronyms = frozenset(
        {
            "ASTM",
            "PPFD",
            "SCROG",
            "THCA",
            "CBDA",
            "THCV",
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


def test_coercion_type_is_guards_and_i18n_english_miss_single_lookup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify TypeIs guards and single-pass English miss resolution in i18n._resolve_raw."""
    from collections.abc import Mapping

    from custom_components.kraut_control import i18n as i18n_mod
    from custom_components.kraut_control.coercion import is_finite_number, is_strict_int

    # is_strict_int accepts non-bool ints and rejects bool/float/str/None
    good_ints: tuple[object, ...] = (0, 1, -42, 10**9)
    bad_ints: tuple[object, ...] = (True, False, 1.0, 0.0, "1", None, [], float("nan"))
    for val in good_ints:
        assert is_strict_int(val) is True
    for bad in bad_ints:
        assert is_strict_int(bad) is False

    # is_finite_number accepts finite ints/floats and rejects bool/NaN/Inf/str/None
    good_nums: tuple[object, ...] = (0, 7, -3.5, 0.0, 1e6)
    bad_nums: tuple[object, ...] = (
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        "2.5",
        None,
        {},
    )
    for num in good_nums:
        assert is_finite_number(num) is True
    for bad_num in bad_nums:
        assert is_finite_number(bad_num) is False

    # English lookup misses traverse _CATALOGS["en"] only once; non-English falls back to "en"
    lookups: list[str] = []
    real_catalogs = i18n_mod._CATALOGS

    class _CountingCatalogs(Mapping[str, Any]):
        def __getitem__(self, key: str) -> Any:
            return real_catalogs[key]

        def __iter__(self) -> Any:
            return iter(real_catalogs)

        def __len__(self) -> int:
            return len(real_catalogs)

        def get(self, key: str, default: Any = None) -> Any:
            lookups.append(key)
            return real_catalogs.get(key, default)

    monkeypatch.setattr(i18n_mod, "_CATALOGS", _CountingCatalogs())
    assert i18n_mod._resolve_raw("en", "missing.key") is i18n_mod._MISSING
    assert lookups == ["en"]

    lookups.clear()
    assert i18n_mod._resolve_raw("de", "missing.key") is i18n_mod._MISSING
    assert lookups == ["de", "en"]


def test_format_unit_localized_time_units_and_thousands() -> None:
    """Verify localized time/rate units, NBSP separator in DE, and 4-digit integer grouping."""
    expected_pairs = (
        ("h", 12, "12 h", "12\u00a0Std."),
        ("min", 30, "30 min", "30\u00a0Min."),
        ("d", 7, "7 d", "7\u00a0T."),
        ("s", 15, "15 s", "15\u00a0s"),
        ("min/d", 30, "30 min/d", "30\u00a0Min./T."),
        ("s/d", 180, "180 s/d", "180\u00a0s/T."),
    )
    for unit, val, expected_en, expected_de in expected_pairs:
        assert format_unit(val, unit, "en", decimals=0) == expected_en
        assert format_unit(val, unit, "de", decimals=0) == expected_de

    # 4-digit numbers with decimals=0 use locale thousands grouping and typographic minus;
    # fractional decimals keep format_number
    assert format_unit(1200, "h", "en", decimals=0) == "1,200 h"
    assert format_unit(1200, "h", "de", decimals=0) == "1.200\u00a0Std."
    assert format_unit(999.6, "h", "en", decimals=0) == "1,000 h"
    assert format_unit(-999.6, "h", "de", decimals=0) == "−1.000\u00a0Std."
    assert format_unit(-1500, "s/d", "de", decimals=0) == "−1.500\u00a0s/T."
    assert format_unit(-999, "s/d", "de", decimals=0) == "−999\u00a0s/T."
    assert format_unit(999, "h", "de", decimals=0) == "999\u00a0Std."
    assert format_unit(1250.5, "W", "en", decimals=1) == "1250.5 W"
    assert format_unit(1250.5, "W", "de", decimals=1) == "1250,5\u00a0W"


def test_i18n_edge_cases_normalization_catalog_loading_placeholders_and_numbers(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify catalog loading, fallback chains, placeholder safety, and numeric edge cases."""
    from types import MappingProxyType

    from custom_components.kraut_control import i18n as i18n_mod

    # Normalization: fast-path loaded codes, whitespace/uppercase, whitespace-only, regional match
    assert normalize_language("de") == "de"
    assert normalize_language("en") == "en"
    assert normalize_language(" DE ") == "de"
    assert normalize_language("   ") == DEFAULT_LOCALE

    # Placeholder safety: braces in param values, extra unused keys, missing keys, positional-only
    assert t("en", "dashboard.cockpit", name="Tent {1}") == "Tent {1} · Cockpit"
    assert t("en", "dashboard.cockpit", name="Tent 1", unused="ignored") == "Tent 1 · Cockpit"
    with pytest.raises(KeyError):
        t("en", "dashboard.cockpit", wrong="x")
    assert t_or("en", "missing.key", "raw {literal}") == "raw {literal}"
    assert (
        t_or(
            "en",
            "missing.key",
            "k={key} l={language} d={default}",
            key="a",
            language="b",
            default="c",
        )
        == "k=a l=b d=c"
    )

    # Negative values, -0 normalization, and non-finite guards across all numeric formatters
    assert format_number(-0.0, "de") == "0"
    assert format_number(-0.04, "de") == "0"
    assert format_number(-0.001, "de", decimals=2) == "0,00"
    assert format_number(-0.4, "en", decimals=0) == "0"
    assert format_number(0.0, "de", decimals=2) == "0,00"
    assert format_number(-1.5, "de") == "−1,5"
    assert format_number(-2.0, "en") == "−2"
    assert format_number(-1.5, "de", decimals=1) == "−1,5"
    assert format_int(-1500, "en") == "−1,500"
    assert format_int(-1500, "de") == "−1.500"
    assert format_int(-0.4, "de") == "0"
    assert format_band(-2.0, -1.5, "de") == "−2–−1,5"

    for non_finite in (float("nan"), float("inf"), float("-inf")):
        assert format_number(non_finite, "en") == "—"
        assert format_number(non_finite, "de", decimals=1) == "—"
        assert format_band(non_finite, 1.0, "en") == "—"
        assert format_band(1.0, non_finite, "de") == "—"
        assert format_percent(non_finite, "de") == "—"
        assert format_unit(non_finite, "h", "en", decimals=0) == "—"
        assert format_unit(non_finite, "°C", "de", decimals=1) == "—"
        assert format_int(non_finite, "en") == "—"

    # _load_catalogs skips non-dict JSON, strips JS-only sections, normalizes stems, deep-freezes
    (tmp_path / "en.json").write_text(
        json.dumps(
            {
                "nav_card": {"ignored": "js only"},
                "section": {"msg": "Hello", "items": ["a", {"nested": "v"}], "bad_list": [1, "x"]},
            }
        ),
        encoding="utf-8",
    )
    (tmp_path / "pt_BR.json").write_text(
        json.dumps({"section": {"only_pt": "Olá"}}),
        encoding="utf-8",
    )
    (tmp_path / "invalid.json").write_text(json.dumps(["not", "a", "dict"]), encoding="utf-8")

    monkeypatch.setattr(i18n_mod, "_LOCALE_DIR", tmp_path)
    loaded = i18n_mod._load_catalogs()
    assert set(loaded) == {"en", "pt-br"}
    assert "nav_card" not in loaded["en"]
    assert isinstance(loaded["en"]["section"], MappingProxyType)
    assert isinstance(loaded["en"]["section"]["items"], tuple)
    assert isinstance(loaded["en"]["section"]["items"][1], MappingProxyType)

    # Regional exact match, fallback to DEFAULT_LOCALE on missing key, and non-str list rejection
    monkeypatch.setattr(i18n_mod, "_CATALOGS", loaded)
    assert normalize_language("pt_BR") == "pt-br"
    assert t("pt-BR", "section.only_pt") == "Olá"
    assert t("pt-BR", "section.msg") == "Hello"
    with pytest.raises(KeyError):
        t_list("en", "section.bad_list")
