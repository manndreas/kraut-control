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
import os
import re
import stat
import sys
import tempfile
from collections import Counter
from collections.abc import Sequence
from pathlib import Path
from typing import Final

type JsonScalar = str | int | float | bool | None
type JsonValue = JsonScalar | list[JsonValue] | dict[str, JsonValue]
type JsonObject = dict[str, JsonValue]

REPO_ROOT: Final = Path(__file__).resolve().parent.parent
COMPONENT_DIR: Final = REPO_ROOT / "custom_components" / "kraut_control"
STRINGS_PATH: Final = COMPONENT_DIR / "strings.json"
EN_TRANSLATION_PATH: Final = COMPONENT_DIR / "translations" / "en.json"
TRANSLATIONS_DIR: Final = COMPONENT_DIR / "translations"
LOCALE_DIR: Final = COMPONENT_DIR / "locale"
FIELD_GUIDE_LOCALE_DIR: Final = LOCALE_DIR / "field_guide"
CARD_I18N_OUTPUT_DIR: Final = REPO_ROOT / "frontend" / "src" / "generated" / "i18n"

_ENCODING: Final[str] = "utf-8"
_NEWLINE: Final[str] = "\n"
_UTF8_BOM: Final[str] = "\ufeff"
_DEFAULT_LOCALE: Final[str] = "en"

# Match escaped double braces first so literal {{name}} is not counted as a placeholder,
# while {{{name}}} still captures {name}.
_PLACEHOLDER_RE: Final = re.compile(r"\{\{|\}\}|\{([a-zA-Z0-9_]+(?::[^}]+)?)\}")
_QUOTED_PLACEHOLDER_RE: Final = re.compile(r"""['"]\{[a-zA-Z0-9_]+(?::[^}]+)?\}['"]""")
_HASSFEST_KEY_RE: Final = re.compile(r"^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$")
_LOCALE_CODE_RE: Final = re.compile(r"^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$")
# Split literals so repo-wide terminology scans do not flag this validator itself.
_DISALLOWED_TERMS_RE: Final = re.compile(
    r"(?<!s)" + "ca" + "nna" + "b" + r"|" + "ma" + "ri" + "ju" + r"|" + "ma" + "ri" + "hu",
    re.IGNORECASE,
)
_TS_IDENT_RE: Final = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
# Keys that mutate object prototypes or shadow Object.prototype members in JS/TS object literals.
_FORBIDDEN_TS_KEYS: Final[frozenset[str]] = frozenset({"__proto__", "constructor", "prototype"})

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


class _CliArgs(argparse.Namespace):
    """Typed CLI namespace for :func:`main`."""

    check: bool = False


def _display_path(path: Path) -> str:
    """Return POSIX path relative to ``REPO_ROOT`` when inside the repo, else its basename."""
    try:
        return path.relative_to(REPO_ROOT).as_posix()
    except ValueError:
        return path.name


def _require_regular_mode(st: os.stat_result, rel: str) -> None:
    """Reject symlinks and non-regular files (directories, FIFOs, sockets)."""
    if stat.S_ISLNK(st.st_mode):
        raise OSError(f"{rel}: is a symlink; expected a regular file")
    if not stat.S_ISREG(st.st_mode):
        raise OSError(f"{rel}: is not a regular file")


def _read_regular_utf8_text(path: Path) -> str:
    """Read a regular UTF-8 file without universal-newline translation, rejecting symlinks."""
    rel = _display_path(path)
    try:
        st = path.lstat()
    except OSError as exc:
        raise OSError(f"{rel}: cannot read file ({exc})") from exc
    _require_regular_mode(st, rel)
    try:
        # newline="" preserves raw CR/CRLF bytes so line-ending drift is never masked.
        with path.open("r", encoding=_ENCODING, newline="") as fh:
            return fh.read()
    except (OSError, UnicodeDecodeError) as exc:
        raise OSError(f"{rel}: failed to read UTF-8 text ({exc})") from exc


def _write_text_atomically(output_path: Path, content: str) -> None:
    """Write UTF-8 LF text atomically via a same-directory temp file and ``os.replace``."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        # Stage in output_path.parent so os.replace is an atomic same-filesystem rename.
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding=_ENCODING,
            newline=_NEWLINE,
            dir=output_path.parent,
            prefix=f".{output_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(content)
            tmp.flush()
        os.replace(tmp_path, output_path)
    except BaseException:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def _sync_text_file(output_path: Path, expected_text: str, *, check_only: bool) -> bool:
    """Check or atomically update a generated UTF-8 LF file; return True if already in sync."""
    rel = _display_path(output_path)
    try:
        st: os.stat_result | None = output_path.lstat()
    except FileNotFoundError:
        st = None
    except OSError as exc:
        raise OSError(f"{rel}: cannot inspect file ({exc})") from exc

    if st is not None:
        _require_regular_mode(st, rel)
        try:
            with output_path.open("r", encoding=_ENCODING, newline="") as fh:
                current_text: str | None = fh.read()
        except UnicodeDecodeError:
            # Corrupt UTF-8 bytes count as drift so --check fails and write mode repairs.
            current_text = None
        except OSError as exc:
            raise OSError(f"{rel}: failed to read file ({exc})") from exc
        if current_text == expected_text:
            return True

    if not check_only:
        _write_text_atomically(output_path, expected_text)
    return False


def _validate_text_hygiene(raw: str, rel: str) -> None:
    """Reject UTF-8 BOM and CR/CRLF line endings to enforce clean UTF-8 LF files."""
    if raw.startswith(_UTF8_BOM):
        raise ValueError(f"{rel}: contains UTF-8 BOM")
    if "\r" in raw:
        raise ValueError(f"{rel}: contains CR/CRLF line endings (expected LF)")


def _reject_non_standard_json_constant(token: str) -> JsonScalar:
    """Reject RFC 8259-invalid JSON constants (NaN, Infinity, -Infinity)."""
    raise ValueError(f"non-standard JSON constant {token!r} is not allowed")


def _parse_json_object(raw: str, rel: str) -> JsonObject:
    """Parse strict RFC 8259 JSON, rejecting BOM/CRLF, duplicate keys, and non-object roots."""
    _validate_text_hygiene(raw, rel)

    def _no_duplicate_keys(pairs: list[tuple[str, JsonValue]]) -> JsonObject:
        obj: JsonObject = {}
        for key, value in pairs:
            if key in obj:
                raise ValueError(f"duplicate JSON key {key!r}")
            obj[key] = value
        return obj

    try:
        parsed: JsonValue = json.loads(
            raw,
            object_pairs_hook=_no_duplicate_keys,
            parse_constant=_reject_non_standard_json_constant,
        )
    except json.JSONDecodeError as exc:
        raise ValueError(
            f"{rel}: malformed JSON at line {exc.lineno}, column {exc.colno}: {exc.msg}"
        ) from exc
    except ValueError as exc:
        raise ValueError(f"{rel}: {exc}") from exc

    if not isinstance(parsed, dict):
        raise ValueError(f"{rel}: root must be a JSON object")
    return parsed


def _load_json_object(path: Path) -> JsonObject:
    """Read and parse a regular UTF-8 LF JSON object file with strict validation."""
    raw = _read_regular_utf8_text(path)
    return _parse_json_object(raw, _display_path(path))


def _extract_placeholders(text: str) -> Counter[str]:
    """Return a multiset of format placeholders, ignoring escaped ``{{`` / ``}}`` braces."""
    return Counter(match for match in _PLACEHOLDER_RE.findall(text) if match)


def _compare_values(
    rel: str,
    key: str,
    base_val: JsonValue,
    target_val: JsonValue,
) -> list[str]:
    """Compare JSON values recursively for type, dict-key, list-length, and placeholder parity."""
    if isinstance(base_val, dict) and isinstance(target_val, dict):
        return _compare_mappings(rel, key, base_val, target_val)
    if isinstance(base_val, str) and isinstance(target_val, str):
        base_ph = _extract_placeholders(base_val)
        target_ph = _extract_placeholders(target_val)
        if base_ph != target_ph:
            return [
                f"{rel} [{key}]: placeholder mismatch expected={dict(sorted(base_ph.items()))} "
                f"got={dict(sorted(target_ph.items()))}"
            ]
        return []
    if isinstance(base_val, list) and isinstance(target_val, list):
        if len(target_val) != len(base_val):
            return [
                f"{rel} [{key}]: list length mismatch expected={len(base_val)} "
                f"got={len(target_val)}"
            ]
        errors: list[str] = []
        for idx, (b_item, t_item) in enumerate(zip(base_val, target_val, strict=True)):
            errors.extend(_compare_values(rel, f"{key}[{idx}]", b_item, t_item))
        return errors
    if type(target_val) is not type(base_val):
        return [
            f"{rel} [{key}]: type mismatch expected={type(base_val).__name__} "
            f"got={type(target_val).__name__}"
        ]
    return []


def _collect_mapping_parity(
    rel: str,
    prefix: str,
    base_obj: JsonObject,
    target_obj: JsonObject,
    missing: list[str],
    extra: list[str],
    value_errors: list[str],
) -> None:
    """Recursively compare two JSON objects, preserving tree structure and empty mappings."""
    base_keys = set(base_obj)
    target_keys = set(target_obj)

    for key in sorted(base_keys - target_keys):
        missing.append(f"{prefix}.{key}" if prefix else key)
    for key in sorted(target_keys - base_keys):
        extra.append(f"{prefix}.{key}" if prefix else key)

    for key in sorted(base_keys & target_keys):
        child_path = f"{prefix}.{key}" if prefix else key
        base_val = base_obj[key]
        target_val = target_obj[key]
        if isinstance(base_val, dict) and isinstance(target_val, dict):
            _collect_mapping_parity(
                rel, child_path, base_val, target_val, missing, extra, value_errors
            )
        else:
            value_errors.extend(_compare_values(rel, child_path, base_val, target_val))


def _compare_mappings(
    rel: str,
    prefix: str,
    base_obj: JsonObject,
    target_obj: JsonObject,
) -> list[str]:
    """Compare two JSON dict trees for exact key, list, and placeholder parity."""
    missing: list[str] = []
    extra: list[str] = []
    value_errors: list[str] = []
    _collect_mapping_parity(rel, prefix, base_obj, target_obj, missing, extra, value_errors)

    errors: list[str] = []
    if missing:
        missing.sort()
        errors.append(f"{rel}: missing {len(missing)} keys (first: {missing[0]})")
    if extra:
        extra.sort()
        errors.append(f"{rel}: extra {len(extra)} keys (first: {extra[0]})")
    errors.extend(value_errors)
    return errors


def validate_json_tree_parity(base_path: Path, target_paths: Sequence[Path]) -> list[str]:
    """Return a list of key, list, or placeholder parity errors across locale JSON files."""
    try:
        base_data = _load_json_object(base_path)
    except (OSError, ValueError) as exc:
        return [str(exc)]

    errors: list[str] = []
    for path in target_paths:
        if path == base_path:
            continue
        try:
            target_data = _load_json_object(path)
        except (OSError, ValueError) as exc:
            errors.append(str(exc))
            continue
        errors.extend(_compare_mappings(_display_path(path), "", base_data, target_data))
    return errors


def _validate_hassfest_tree(obj: JsonValue, rel: str, prefix: str = "") -> list[str]:
    """Recursively validate Hassfest key names and forbid quoted placeholders everywhere."""
    errors: list[str] = []
    if isinstance(obj, dict):
        for key, value in obj.items():
            path_label = f"{prefix}.{key}" if prefix else key
            if not _HASSFEST_KEY_RE.fullmatch(key):
                errors.append(f"{rel} [{path_label}]: invalid Hassfest translation key {key!r}")
            errors.extend(_validate_hassfest_tree(value, rel, path_label))
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            errors.extend(_validate_hassfest_tree(item, rel, f"{prefix}[{idx}]"))
    elif isinstance(obj, str) and _QUOTED_PLACEHOLDER_RE.search(obj):
        errors.append(f"{rel} [{prefix}]: quoted placeholder forbidden by Hassfest: {obj!r}")
    return errors


def validate_hassfest_strings(paths: Sequence[Path]) -> list[str]:
    """Check ``strings.json`` / ``translations/*.json`` for Hassfest key and placeholder rules."""
    errors: list[str] = []
    for path in paths:
        try:
            data = _load_json_object(path)
        except (OSError, ValueError) as exc:
            errors.append(str(exc))
            continue
        errors.extend(_validate_hassfest_tree(data, _display_path(path)))
    return errors


def validate_terminology(paths: Sequence[Path]) -> list[str]:
    """Enforce Kraut terminology across all translation, locale, and metadata text catalogs."""
    errors: list[str] = []
    for path in paths:
        try:
            raw = _read_regular_utf8_text(path)
        except OSError as exc:
            errors.append(str(exc))
            continue
        if _DISALLOWED_TERMS_RE.search(raw):
            errors.append(f"{_display_path(path)}: disallowed terminology detected")
    return errors


def sync_english_translation(*, check_only: bool = False) -> bool:
    """Sync ``translations/en.json`` from ``strings.json``; return True if already in sync."""
    source_text = _read_regular_utf8_text(STRINGS_PATH)
    _parse_json_object(source_text, _display_path(STRINGS_PATH))
    return _sync_text_file(EN_TRANSLATION_PATH, source_text, check_only=check_only)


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


def _validate_ts_key(key: str, context: str) -> None:
    """Reject keys that mutate JS object prototypes or shadow ``Object.prototype``."""
    if key in _FORBIDDEN_TS_KEYS:
        raise ValueError(f"{context}: forbidden JavaScript prototype key {key!r}")


def _ts_prop_key(key: str, *, context: str) -> str:
    """Format a TypeScript interface property key (unquoted when a valid identifier)."""
    _validate_ts_key(key, context)
    return key if _TS_IDENT_RE.fullmatch(key) else json.dumps(key)


def _dumps_ts_json(payload: object) -> str:
    """Serialize JSON for embedding in a TypeScript module, escaping JS line separators."""
    # Escape U+2028/U+2029 so embedded TS literals remain safe across all JS/TS parsers.
    return (
        json.dumps(payload, ensure_ascii=False, indent=2)
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def _generate_field_guide_types_ts() -> str:
    """Render type-only ``FieldGuideUiStrings`` interface from ``locale/field_guide/en.json``."""
    fg_en = _load_json_object(FIELD_GUIDE_LOCALE_DIR / f"{_DEFAULT_LOCALE}.json")
    ui = fg_en.get("ui")
    if not isinstance(ui, dict):
        raise ValueError("locale/field_guide/en.json must contain a 'ui' object")

    lines: list[str] = [*_GENERATED_FG_TYPES_HEADER, "export interface FieldGuideUiStrings {"]
    for key, val in ui.items():
        prop = _ts_prop_key(key, context="locale/field_guide/en.json ui")
        if isinstance(val, str):
            lines.append(f"  {prop}: string;")
        elif isinstance(val, list) and all(isinstance(item, str) for item in val):
            lines.append(f"  {prop}: string[];")
        elif isinstance(val, dict) and all(isinstance(v, str) for v in val.values()):
            lines.append(f"  {prop}: {{")
            for sub_key in val:
                sub_prop = _ts_prop_key(sub_key, context=f"locale/field_guide/en.json ui.{key}")
                lines.append(f"    {sub_prop}: string;")
            lines.append("  };")
        else:
            raise ValueError(
                f"locale/field_guide/en.json ui.{key} has unsupported type {type(val).__name__}"
            )
    lines.extend(["}", ""])
    return "\n".join(lines)


def _load_locale_catalogs() -> tuple[list[str], dict[str, JsonObject]]:
    """Load and validate all ``locale/*.json`` catalogs, ordering ``en`` first."""
    locale_paths = sorted(LOCALE_DIR.glob("*.json"), key=lambda p: p.name)
    seen_codes: set[str] = set()
    validated_paths: list[tuple[str, Path]] = []
    for path in locale_paths:
        code = path.stem.lower()
        if not _LOCALE_CODE_RE.fullmatch(code):
            raise ValueError(f"{_display_path(path)}: invalid locale code {path.stem!r}")
        if code in seen_codes:
            raise ValueError(
                f"{_display_path(path)}: duplicate locale code {code!r} (case collision)"
            )
        seen_codes.add(code)
        validated_paths.append((code, path))

    catalogs: dict[str, JsonObject] = {
        code: _load_json_object(path) for code, path in validated_paths
    }

    if _DEFAULT_LOCALE not in catalogs:
        raise ValueError(f"locale/{_DEFAULT_LOCALE}.json is required to generate card i18n")

    other_codes = sorted(code for code in catalogs if code != _DEFAULT_LOCALE)
    return [_DEFAULT_LOCALE, *other_codes], catalogs


def _extract_string_section(
    catalog: JsonObject,
    *,
    code: str,
    section_key: str,
) -> dict[str, str]:
    """Validate and return a flat ``dict[str, str]`` card section with prototype-safe keys."""
    raw_sec = catalog.get(section_key)
    if not isinstance(raw_sec, dict):
        raise ValueError(f"locale/{code}.json section '{section_key}' must be a flat string map")
    result: dict[str, str] = {}
    for key, value in raw_sec.items():
        _validate_ts_key(key, f"locale/{code}.json section '{section_key}'")
        if not isinstance(value, str):
            raise ValueError(
                f"locale/{code}.json section '{section_key}' must be a flat string map"
            )
        result[key] = value
    return result


def generate_card_i18n_files() -> dict[str, str]:
    """Render deterministic per-card TypeScript i18n modules from ``locale/*.json``."""
    ordered_codes, catalogs = _load_locale_catalogs()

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
        en_section = _extract_string_section(
            catalogs[_DEFAULT_LOCALE],
            code=_DEFAULT_LOCALE,
            section_key=section_key,
        )
        en_key_order = list(en_section)
        section_map: dict[str, dict[str, str]] = {_DEFAULT_LOCALE: en_section}
        for code in ordered_codes[1:]:
            loc_section = _extract_string_section(
                catalogs[code],
                code=code,
                section_key=section_key,
            )
            # Align non-EN locales to EN's canonical key order; sort any extras deterministically.
            ordered_loc = {k: loc_section[k] for k in en_key_order if k in loc_section}
            for extra_key in sorted(k for k in loc_section if k not in ordered_loc):
                ordered_loc[extra_key] = loc_section[extra_key]
            section_map[code] = ordered_loc

        payload_json = _dumps_ts_json(section_map)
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


def _inspect_output_dir(output_dir: Path) -> list[Path] | None:
    """Inspect ``output_dir`` via ``lstat``; return existing entries or ``None`` if absent."""
    rel = _display_path(output_dir)
    try:
        st = output_dir.lstat()
    except FileNotFoundError:
        return None
    except OSError as exc:
        raise OSError(f"{rel}: cannot inspect output directory ({exc})") from exc

    if stat.S_ISLNK(st.st_mode):
        raise OSError(f"{rel}: is a symlink; expected a directory")
    if not stat.S_ISDIR(st.st_mode):
        raise OSError(f"{rel}: is not a directory")

    entries = sorted(output_dir.iterdir(), key=lambda p: p.name)
    for entry in entries:
        entry_rel = _display_path(entry)
        try:
            entry_st = entry.lstat()
        except OSError as exc:
            raise OSError(f"{entry_rel}: cannot inspect file ({exc})") from exc
        _require_regular_mode(entry_st, entry_rel)
    return entries


def sync_card_i18n(*, check_only: bool = False) -> bool:
    """Sync ``frontend/src/generated/i18n/*.ts``; return True if already in sync."""
    expected_files = generate_card_i18n_files()
    existing_entries = _inspect_output_dir(CARD_I18N_OUTPUT_DIR)
    if existing_entries is None:
        if check_only:
            return False
        CARD_I18N_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        for filename, expected_text in expected_files.items():
            _write_text_atomically(CARD_I18N_OUTPUT_DIR / filename, expected_text)
        return False

    in_sync = True
    stale_entries = [entry for entry in existing_entries if entry.name not in expected_files]
    if stale_entries:
        in_sync = False
        if not check_only:
            for stale in stale_entries:
                stale.unlink()

    for filename, expected_text in expected_files.items():
        if not _sync_text_file(
            CARD_I18N_OUTPUT_DIR / filename,
            expected_text,
            check_only=check_only,
        ):
            in_sync = False

    return in_sync


def _build_parser() -> argparse.ArgumentParser:
    """Build a strict CLI argument parser supporting only ``--check`` and ``--help``."""
    # Disable prefix abbreviation so partial flags like ``--ch`` are rejected explicitly.
    parser = argparse.ArgumentParser(
        description=(
            "Sync English translation, generate per-card TS i18n modules, and validate locales."
        ),
        allow_abbrev=False,
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Fail without modifying files if generated translation artifacts are out of sync.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for ``make i18n-sync`` and CI parity checks."""
    args = _build_parser().parse_args(argv, namespace=_CliArgs())

    errors: list[str] = []

    # Sync generated artifacts before globbing/validating so write runs validate fresh outputs.
    try:
        en_in_sync = sync_english_translation(check_only=args.check)
    except (OSError, ValueError) as exc:
        errors.append(str(exc))
    else:
        if args.check and not en_in_sync:
            errors.append(
                "translations/en.json is out of sync with strings.json (run `make i18n-sync`)"
            )

    try:
        card_i18n_in_sync = sync_card_i18n(check_only=args.check)
    except (OSError, ValueError) as exc:
        errors.append(str(exc))
    else:
        if args.check and not card_i18n_in_sync:
            errors.append(
                "frontend/src/generated/i18n/ is out of sync with locale/*.json "
                "(run `make i18n-sync`)"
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
    errors.extend(validate_json_tree_parity(LOCALE_DIR / f"{_DEFAULT_LOCALE}.json", locale_files))
    errors.extend(
        validate_json_tree_parity(
            FIELD_GUIDE_LOCALE_DIR / f"{_DEFAULT_LOCALE}.json", fg_locale_files
        )
    )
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
