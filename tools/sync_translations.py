#!/usr/bin/env python3
"""Synchronize ``translations/en.json``, generate per-card TS i18n modules, and validate locales.

Ensures:
- ``translations/en.json`` is generated deterministically from ``strings.json``
- ``frontend/src/generated/i18n/*.ts`` is generated deterministically from the
  frontend card sections in ``locale/*.json`` (Single Source of Truth)
- Every ``translations/*.json``, ``locale/*.json``, and ``locale/field_guide/*.json``
  shares identical key trees, list lengths, and ``{placeholder}`` token sets with EN
- Hassfest string rules (no quoted ``'{placeholder}'`` / ``"{placeholder}"`` tokens)
  and Kraut terminology rules hold across all localization catalogs.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Final

REPO_ROOT: Final = Path(__file__).resolve().parent.parent
COMPONENT_DIR: Final = REPO_ROOT / "custom_components" / "kraut_control"
STRINGS_PATH: Final = COMPONENT_DIR / "strings.json"
EN_TRANSLATION_PATH: Final = COMPONENT_DIR / "translations" / "en.json"
TRANSLATIONS_DIR: Final = COMPONENT_DIR / "translations"
LOCALE_DIR: Final = COMPONENT_DIR / "locale"
FIELD_GUIDE_LOCALE_DIR: Final = LOCALE_DIR / "field_guide"
CARD_I18N_OUTPUT_DIR: Final = REPO_ROOT / "frontend" / "src" / "generated" / "i18n"

_PLACEHOLDER_RE: Final = re.compile(r"\{([a-zA-Z0-9_]+(?::[^}]+)?)\}")
_QUOTED_PLACEHOLDER_RE: Final = re.compile(r"""['"]\{[a-zA-Z0-9_]+(?::[^}]+)?\}['"]""")
_HASSFEST_KEY_RE: Final = re.compile(r"^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$")
# Split literals so repo-wide terminology scans do not flag this validator itself.
_DISALLOWED_TERMS_RE: Final = re.compile(
    r"(?<!s)" + "ca" + "nna" + "b" + r"|" + "ma" + "ri" + "ju" + r"|" + "ma" + "ri" + "hu",
    re.IGNORECASE,
)

# (locale JSON section key, TS const export name, TS key type name, TS labels map type name)
CARD_I18N_SECTIONS: Final[tuple[tuple[str, str, str, str], ...]] = (
    ("nav_card", "NAV_CARD_I18N", "NavCardI18nKey", "NavCardLabels"),
    ("light_cycle", "LIGHT_CYCLE_I18N", "LightCycleI18nKey", "LightCycleLabels"),
    ("actuators_card", "ACTUATORS_CARD_I18N", "ActuatorsCardI18nKey", "ActuatorsCardLabels"),
    ("journal_card", "JOURNAL_CARD_I18N", "JournalCardI18nKey", "JournalCardLabels"),
    ("climate_chart", "CLIMATE_CHART_I18N", "ClimateChartI18nKey", "ClimateChartLabels"),
    ("status_card", "STATUS_CARD_I18N", "StatusCardI18nKey", "StatusCardLabels"),
    ("phase_tip_card", "PHASE_TIP_CARD_I18N", "PhaseTipCardI18nKey", "PhaseTipCardLabels"),
    ("irrigation_card", "IRRIGATION_CARD_I18N", "IrrigationCardI18nKey", "IrrigationCardLabels"),
    ("curing_card", "CURING_CARD_I18N", "CuringCardI18nKey", "CuringCardLabels"),
    ("run_card", "RUN_CARD_I18N", "RunCardI18nKey", "RunCardLabels"),
    ("overview_card", "OVERVIEW_CARD_I18N", "OverviewCardI18nKey", "OverviewCardLabels"),
    ("camera_card", "CAMERA_CARD_I18N", "CameraCardI18nKey", "CameraCardLabels"),
    ("settings_card", "SETTINGS_CARD_I18N", "SettingsCardI18nKey", "SettingsCardLabels"),
)


def _flatten_leaves(obj: Any, prefix: str = "") -> dict[str, Any]:
    """Flatten nested JSON dicts into dotted leaf paths, preserving strings and lists."""
    out: dict[str, Any] = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = f"{prefix}.{k}" if prefix else str(k)
            if isinstance(v, dict):
                out.update(_flatten_leaves(v, key))
            else:
                out[key] = v
    return out


def _check_value_parity(
    rel: Path,
    key: str,
    base_val: Any,
    target_val: Any,
) -> list[str]:
    """Compare leaf value types, list lengths, and placeholder sets."""
    errors: list[str] = []
    if type(target_val) is not type(base_val):
        errors.append(
            f"{rel} [{key}]: type mismatch expected={type(base_val).__name__} "
            f"got={type(target_val).__name__}"
        )
        return errors

    if isinstance(base_val, str):
        base_ph = Counter(_PLACEHOLDER_RE.findall(base_val))
        target_ph = Counter(_PLACEHOLDER_RE.findall(target_val))
        if base_ph != target_ph:
            errors.append(
                f"{rel} [{key}]: placeholder mismatch expected={dict(sorted(base_ph.items()))} "
                f"got={dict(sorted(target_ph.items()))}"
            )
    elif isinstance(base_val, list):
        if len(target_val) != len(base_val):
            errors.append(
                f"{rel} [{key}]: list length mismatch expected={len(base_val)} "
                f"got={len(target_val)}"
            )
            return errors
        for idx, (b_item, t_item) in enumerate(zip(base_val, target_val, strict=True)):
            if isinstance(b_item, dict) and isinstance(t_item, dict):
                errors.extend(_compare_mappings(rel, f"{key}[{idx}]", b_item, t_item))
            else:
                errors.extend(_check_value_parity(rel, f"{key}[{idx}]", b_item, t_item))
    return errors


def _compare_mappings(
    rel: Path,
    prefix: str,
    base_obj: dict[str, Any],
    target_obj: dict[str, Any],
) -> list[str]:
    """Compare two JSON dict trees for exact key, list, and placeholder parity."""
    base_flat = _flatten_leaves(base_obj, prefix)
    target_flat = _flatten_leaves(target_obj, prefix)
    base_keys = set(base_flat)
    target_keys = set(target_flat)
    errors: list[str] = []

    missing = sorted(base_keys - target_keys)
    extra = sorted(target_keys - base_keys)
    if missing:
        errors.append(f"{rel}: missing {len(missing)} keys (first: {missing[0]})")
    if extra:
        errors.append(f"{rel}: extra {len(extra)} keys (first: {extra[0]})")

    for key in sorted(base_keys & target_keys):
        errors.extend(_check_value_parity(rel, key, base_flat[key], target_flat[key]))
    return errors


def _display_path(path: Path) -> Path:
    """Return path relative to ``REPO_ROOT`` when inside the repo, else its basename."""
    try:
        return path.relative_to(REPO_ROOT)
    except ValueError:
        return Path(path.name)


def validate_json_tree_parity(base_path: Path, target_paths: list[Path]) -> list[str]:
    """Return a list of key, list, or placeholder parity errors across locale JSON files."""
    base_data = json.loads(base_path.read_text(encoding="utf-8"))
    if not isinstance(base_data, dict):
        return [f"{_display_path(base_path)}: root must be a JSON object"]
    errors: list[str] = []

    for path in target_paths:
        if path == base_path:
            continue
        target_data = json.loads(path.read_text(encoding="utf-8"))
        rel = _display_path(path)
        if not isinstance(target_data, dict):
            errors.append(f"{rel}: root must be a JSON object")
            continue
        errors.extend(_compare_mappings(rel, "", base_data, target_data))
    return errors


def _validate_hassfest_keys(obj: Any, rel: Path, prefix: str = "") -> list[str]:
    """Validate that every JSON object key complies with Hassfest key naming rules."""
    errors: list[str] = []
    if isinstance(obj, dict):
        for key, value in obj.items():
            path_label = f"{prefix}.{key}" if prefix else str(key)
            if not isinstance(key, str) or not _HASSFEST_KEY_RE.fullmatch(key):
                errors.append(f"{rel} [{path_label}]: invalid Hassfest translation key {key!r}")
            errors.extend(_validate_hassfest_keys(value, rel, path_label))
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            errors.extend(_validate_hassfest_keys(item, rel, f"{prefix}[{idx}]"))
    return errors


def validate_hassfest_strings(paths: list[Path]) -> list[str]:
    """Check ``strings.json`` / ``translations/*.json`` for Hassfest key and placeholder rules."""
    errors: list[str] = []
    for path in paths:
        data = json.loads(path.read_text(encoding="utf-8"))
        rel = _display_path(path)
        errors.extend(_validate_hassfest_keys(data, rel))
        for key, value in _flatten_leaves(data).items():
            if isinstance(value, str) and _QUOTED_PLACEHOLDER_RE.search(value):
                errors.append(f"{rel} [{key}]: quoted placeholder forbidden by Hassfest: {value!r}")
    return errors


def validate_terminology(paths: list[Path]) -> list[str]:
    """Enforce Kraut terminology across all translation and locale JSON catalogs."""
    errors: list[str] = []
    for path in paths:
        raw = path.read_text(encoding="utf-8")
        if _DISALLOWED_TERMS_RE.search(raw):
            errors.append(f"{_display_path(path)}: disallowed terminology detected")
    return errors


def sync_english_translation(*, check_only: bool = False) -> bool:
    """Sync ``translations/en.json`` from ``strings.json``; return True if already in sync."""
    source_text = STRINGS_PATH.read_text(encoding="utf-8")
    current_text = (
        EN_TRANSLATION_PATH.read_text(encoding="utf-8") if EN_TRANSLATION_PATH.is_file() else ""
    )
    if current_text == source_text:
        return True
    if not check_only:
        EN_TRANSLATION_PATH.write_text(source_text, encoding="utf-8")
    return False


_GENERATED_HEADER: Final[tuple[str, ...]] = (
    "/**",
    " * AUTO-GENERATED from `custom_components/kraut_control/locale/*.json`.",
    " *",
    " * Do NOT edit by hand — run `python3 tools/sync_translations.py` (or `make i18n-sync`).",
    " */",
    "",
)


_GENERATED_FG_TYPES_HEADER: Final[tuple[str, ...]] = (
    "/**",
    " * AUTO-GENERATED from `custom_components/kraut_control/locale/field_guide/en.json`.",
    " *",
    " * Type-only contract for runtime-fetched Field Guide locale JSON (zero runtime bytes).",
    " * Do NOT edit by hand — run `python3 tools/sync_translations.py` (or `make i18n-sync`).",
    " */",
    "",
)

_TS_IDENT_RE: Final = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _ts_prop_key(key: str) -> str:
    """Format a TypeScript interface property key (unquoted when a valid identifier)."""
    return key if _TS_IDENT_RE.fullmatch(key) else json.dumps(key)


def _generate_field_guide_types_ts() -> str:
    """Render type-only `FieldGuideUiStrings` interface from `locale/field_guide/en.json`."""
    fg_en = json.loads((FIELD_GUIDE_LOCALE_DIR / "en.json").read_text(encoding="utf-8"))
    ui = fg_en.get("ui")
    if not isinstance(ui, dict):
        raise ValueError("locale/field_guide/en.json must contain a 'ui' object")

    lines: list[str] = [*_GENERATED_FG_TYPES_HEADER, "export interface FieldGuideUiStrings {"]
    for key, val in ui.items():
        if not isinstance(key, str):
            raise ValueError(f"locale/field_guide/en.json ui key must be str, got {key!r}")
        prop = _ts_prop_key(key)
        if isinstance(val, str):
            lines.append(f"  {prop}: string;")
        elif isinstance(val, list) and all(isinstance(item, str) for item in val):
            lines.append(f"  {prop}: string[];")
        elif isinstance(val, dict) and all(
            isinstance(k, str) and isinstance(v, str) for k, v in val.items()
        ):
            lines.append(f"  {prop}: {{")
            for sub_key in val:
                lines.append(f"    {_ts_prop_key(sub_key)}: string;")
            lines.append("  };")
        else:
            raise ValueError(
                f"locale/field_guide/en.json ui.{key} has unsupported type {type(val).__name__}"
            )
    lines.extend(["}", ""])
    return "\n".join(lines)


def generate_card_i18n_files() -> dict[str, str]:
    """Render deterministic per-card TypeScript i18n modules from ``locale/*.json``."""
    locale_paths = sorted(LOCALE_DIR.glob("*.json"))
    ordered_codes = ["en", *(p.stem.lower() for p in locale_paths if p.stem.lower() != "en")]
    catalogs: dict[str, dict[str, Any]] = {
        p.stem.lower(): json.loads(p.read_text(encoding="utf-8")) for p in locale_paths
    }

    files: dict[str, str] = {}
    locales_literal = ", ".join(json.dumps(code) for code in ordered_codes)
    files["locales.ts"] = "\n".join(
        [
            *_GENERATED_HEADER,
            f"export const SUPPORTED_CARD_LOCALES = [{locales_literal}] as const;",
            "",
            "export type CardLocale = (typeof SUPPORTED_CARD_LOCALES)[number];",
            "",
            "export type CardI18nCatalog<K extends string> = Readonly<",
            "  Record<CardLocale, Readonly<Record<K, string>>>",
            ">;",
            "",
        ]
    )

    for section_key, export_name, key_type_name, labels_type_name in CARD_I18N_SECTIONS:
        section_map: dict[str, dict[str, str]] = {}
        for code in ordered_codes:
            raw_sec = catalogs[code].get(section_key)
            if not isinstance(raw_sec, dict) or not all(
                isinstance(k, str) and isinstance(v, str) for k, v in raw_sec.items()
            ):
                raise ValueError(
                    f"locale/{code}.json section '{section_key}' must be a flat string map"
                )
            section_map[code] = raw_sec

        payload_json = json.dumps(section_map, ensure_ascii=False, indent=2)
        files[f"{section_key}.ts"] = "\n".join(
            [
                *_GENERATED_HEADER,
                f"export const {export_name} = {payload_json} as const;",
                f"export type {key_type_name} = keyof typeof {export_name}.en;",
                f"export type {labels_type_name} = Readonly<Record<{key_type_name}, string>>;",
                "",
            ]
        )

    files["field_guide_types.ts"] = _generate_field_guide_types_ts()

    return files


def sync_card_i18n(*, check_only: bool = False) -> bool:
    """Sync ``frontend/src/generated/i18n/*.ts``; return True if already in sync."""
    expected_files = generate_card_i18n_files()
    in_sync = True

    existing_files = (
        {p.name for p in CARD_I18N_OUTPUT_DIR.iterdir() if p.is_file()}
        if CARD_I18N_OUTPUT_DIR.is_dir()
        else set()
    )
    stale_files = sorted(existing_files - set(expected_files))
    if stale_files:
        in_sync = False
        if not check_only:
            for name in stale_files:
                (CARD_I18N_OUTPUT_DIR / name).unlink()

    if not check_only:
        CARD_I18N_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    for filename, expected_text in expected_files.items():
        target = CARD_I18N_OUTPUT_DIR / filename
        current_text = target.read_text(encoding="utf-8") if target.is_file() else ""
        if current_text != expected_text:
            in_sync = False
            if not check_only:
                target.write_text(expected_text, encoding="utf-8")

    return in_sync


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for ``make i18n-sync`` and CI parity checks."""
    parser = argparse.ArgumentParser(
        description=(
            "Sync English translation, generate per-card TS i18n modules, and validate locales."
        )
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Fail without modifying files if generated translation artifacts are out of sync.",
    )
    args = parser.parse_args(argv)

    # Sync generated artifacts before globbing/validating so write runs validate fresh outputs.
    en_in_sync = sync_english_translation(check_only=args.check)
    card_i18n_in_sync = sync_card_i18n(check_only=args.check)
    errors: list[str] = []
    if args.check and not en_in_sync:
        errors.append(
            "translations/en.json is out of sync with strings.json (run `make i18n-sync`)"
        )
    if args.check and not card_i18n_in_sync:
        errors.append(
            "frontend/src/generated/i18n/ is out of sync with locale/*.json (run `make i18n-sync`)"
        )

    translation_files = sorted(TRANSLATIONS_DIR.glob("*.json"))
    locale_files = sorted(LOCALE_DIR.glob("*.json"))
    fg_locale_files = sorted(FIELD_GUIDE_LOCALE_DIR.glob("*.json"))

    translation_codes = {p.stem for p in translation_files}
    locale_codes = {p.stem for p in locale_files}
    fg_locale_codes = {p.stem for p in fg_locale_files}
    if not (translation_codes == locale_codes == fg_locale_codes):
        errors.append(
            f"Locale code mismatch across translations/ ({sorted(translation_codes)}), "
            f"locale/ ({sorted(locale_codes)}), "
            f"and locale/field_guide/ ({sorted(fg_locale_codes)})"
        )

    errors.extend(validate_json_tree_parity(STRINGS_PATH, translation_files))
    errors.extend(validate_json_tree_parity(LOCALE_DIR / "en.json", locale_files))
    errors.extend(validate_json_tree_parity(FIELD_GUIDE_LOCALE_DIR / "en.json", fg_locale_files))
    errors.extend(validate_hassfest_strings([STRINGS_PATH, *translation_files]))
    errors.extend(
        validate_terminology([STRINGS_PATH, *translation_files, *locale_files, *fg_locale_files])
    )

    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    print("i18n sync & parity check OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
