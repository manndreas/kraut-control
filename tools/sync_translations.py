#!/usr/bin/env python3
"""Synchronize ``translations/en.json`` from ``strings.json`` and validate locale parity.

Prepares KrautControl for additional community locales (Idea #20) by ensuring:
- ``translations/en.json`` is generated deterministically from ``strings.json``
- Every ``translations/*.json`` and ``locale/*.json`` file shares identical nested
  key trees and ``{placeholder}`` token sets with the English source of truth.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
COMPONENT_DIR = REPO_ROOT / "custom_components" / "kraut_control"
STRINGS_PATH = COMPONENT_DIR / "strings.json"
EN_TRANSLATION_PATH = COMPONENT_DIR / "translations" / "en.json"
TRANSLATIONS_DIR = COMPONENT_DIR / "translations"
LOCALE_DIR = COMPONENT_DIR / "locale"

_PLACEHOLDER_RE = re.compile(r"\{([a-zA-Z0-9_]+)\}")


def _flatten_strings(obj: Any, prefix: str = "") -> dict[str, str]:
    out: dict[str, str] = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = f"{prefix}.{k}" if prefix else str(k)
            out.update(_flatten_strings(v, key))
    elif isinstance(obj, str):
        out[prefix] = obj
    return out


def validate_json_tree_parity(base_path: Path, target_paths: list[Path]) -> list[str]:
    """Return a list of key or placeholder parity errors across locale JSON files."""
    base_data = json.loads(base_path.read_text(encoding="utf-8"))
    base_flat = _flatten_strings(base_data)
    base_keys = set(base_flat)
    errors: list[str] = []

    for path in target_paths:
        if path == base_path:
            continue
        target_data = json.loads(path.read_text(encoding="utf-8"))
        target_flat = _flatten_strings(target_data)
        target_keys = set(target_flat)
        rel = path.relative_to(REPO_ROOT)

        missing = sorted(base_keys - target_keys)
        extra = sorted(target_keys - base_keys)
        if missing:
            errors.append(f"{rel}: missing {len(missing)} keys (first: {missing[0]})")
        if extra:
            errors.append(f"{rel}: extra {len(extra)} keys (first: {extra[0]})")

        for key in sorted(base_keys & target_keys):
            base_ph = set(_PLACEHOLDER_RE.findall(base_flat[key]))
            target_ph = set(_PLACEHOLDER_RE.findall(target_flat[key]))
            if base_ph != target_ph:
                errors.append(
                    f"{rel} [{key}]: placeholder mismatch expected={sorted(base_ph)} got={sorted(target_ph)}"
                )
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


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for ``make i18n-sync`` and CI parity checks."""
    parser = argparse.ArgumentParser(description="Sync English translation and validate locales.")
    parser.add_argument(
        "--check",
        action="store_true",
        help="Fail without modifying files if translations/en.json is out of sync.",
    )
    args = parser.parse_args(argv)

    in_sync = sync_english_translation(check_only=args.check)
    errors: list[str] = []
    if args.check and not in_sync:
        errors.append(
            "translations/en.json is out of sync with strings.json (run `make i18n-sync`)"
        )

    errors.extend(validate_json_tree_parity(STRINGS_PATH, sorted(TRANSLATIONS_DIR.glob("*.json"))))
    errors.extend(
        validate_json_tree_parity(LOCALE_DIR / "en.json", sorted(LOCALE_DIR.glob("*.json")))
    )

    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    print("i18n sync & parity check OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
