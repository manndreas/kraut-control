"""Parity and codegen regression tests for ``frontend/schemas/settings.py``."""

from __future__ import annotations

import ast
import re
import typing
from pathlib import Path
from typing import Any

import pytest

from custom_components.kraut_control.frontend import schemas as ws_schemas
from custom_components.kraut_control.frontend.schemas import settings as settings_schema
from custom_components.kraut_control.frontend.schemas.settings import (
    SettingsExportPayload,
    SettingsOptionControl,
    SettingsUpdateResultPayload,
)
from custom_components.kraut_control.settings_catalog import specs as catalog_specs
from tools.generate_ws_types import SCHEMAS_PATH, generate_ts_source

from ._helpers import assert_matches_typeddict

_SETTINGS_SCHEMA_PATH = SCHEMAS_PATH / "settings.py"


def _declared_symbols(path: Path) -> tuple[list[str], list[str]]:
    """Return ``(type_aliases, typed_dicts)`` declared at module level in ``path``."""
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    aliases: list[str] = []
    typed_dicts: list[str] = []
    for stmt in tree.body:
        if isinstance(stmt, ast.TypeAlias) and isinstance(stmt.name, ast.Name):
            aliases.append(stmt.name.id)
        elif isinstance(stmt, ast.ClassDef):
            bases = [b.id for b in stmt.bases if isinstance(b, ast.Name)]
            if "TypedDict" in bases:
                typed_dicts.append(stmt.name)
    return aliases, typed_dicts


def test_settings_schema_codegen_emits_deduplicated_scalar_unions() -> None:
    """Generated TS for settings schemas must emit clean scalar unions without duplicate arms."""
    ts_source = generate_ts_source()
    assert "number | number" not in ts_source

    for line in ts_source.splitlines():
        if ":" not in line or "|" not in line:
            continue
        rhs = line.split(":", 1)[1].strip().rstrip(";")
        segments = [*re.findall(r"Record<[^,]+,\s*([^>]+)>", rhs), rhs]
        for seg in segments:
            parts = [part.strip() for part in seg.split("|")]
            assert len(parts) == len(set(parts)), f"Duplicate union arm in generated TS: {line}"

    assert "raw_value: number | boolean | string;" in ts_source
    assert "default_value: number | boolean | string;" in ts_source
    assert "value: number | boolean | string;" in ts_source
    assert "diff: Record<string, number | boolean | string>;" in ts_source
    assert "all_settings: Record<string, number | boolean | string>;" in ts_source


def test_settings_schema_literals_stay_in_sync_with_catalog_specs() -> None:
    """Settings schema Literal aliases must match ``settings_catalog.specs``."""
    schema_sources = set(typing.get_args(settings_schema.SettingsSourceKind.__value__))
    catalog_sources = set(typing.get_args(catalog_specs.CatalogSourceKind.__value__))
    assert schema_sources == catalog_sources
    assert {defn.source for defn in catalog_specs.SETTING_DEFINITIONS} <= schema_sources

    schema_val_types = set(typing.get_args(settings_schema.SettingsOptionValueType.__value__))
    catalog_val_types = set(typing.get_args(catalog_specs.SettingValueType.__value__))
    assert schema_val_types == catalog_val_types
    assert {
        defn.value_spec.value_type
        for defn in catalog_specs.SETTING_DEFINITIONS
        if defn.value_spec is not None
    } <= schema_val_types

    schema_scopes = set(typing.get_args(settings_schema.SettingsOptionScope.__value__))
    catalog_scopes = set(typing.get_args(catalog_specs.SettingScopeKind.__value__))
    # Lung-room settings use live HA entities (SettingsEntityControl), never option_control.
    assert schema_scopes == catalog_scopes - {"lung_room"}


def test_settings_schema_exports_and_runtime_type_hints() -> None:
    """Every alias and TypedDict in ``settings.py`` must be re-exported and runtime-resolvable."""
    aliases, typed_dicts = _declared_symbols(_SETTINGS_SCHEMA_PATH)
    assert aliases
    assert typed_dicts

    exported_all = set(ws_schemas.__all__)
    for symbol in (*aliases, *typed_dicts):
        assert symbol in exported_all, f"{symbol} missing from frontend.schemas.__all__"
        assert hasattr(ws_schemas, symbol), f"{symbol} missing from frontend.schemas"

    for td_name in typed_dicts:
        td_cls = getattr(settings_schema, td_name)
        hints = typing.get_type_hints(td_cls, include_extras=True)
        assert hints, f"Expected resolved annotations on {td_name}"


@pytest.mark.parametrize(
    ("value_type", "sample_value"),
    [
        ("int", 30),
        ("number", 0.35),
        ("bool", True),
        ("time", "22:00"),
        ("select", "average"),
    ],
)
def test_settings_scalar_payloads_validate_all_runtime_scalar_types(
    value_type: str,
    sample_value: Any,
) -> None:
    """PEP 484 ``float | bool | str`` accepts int, float, bool, and str while rejecting None."""
    option_ctrl: dict[str, Any] = {
        "value_type": value_type,
        "raw_value": sample_value,
        "default_value": sample_value,
        "mid_run_risky": False,
        "scope": "growbox",
    }
    assert_matches_typeddict(option_ctrl, SettingsOptionControl, label=f"opt_{value_type}")

    update_res: dict[str, Any] = {
        "ok": True,
        "entry_id": "entry_1",
        "key": "sample_key",
        "value": sample_value,
        "reloaded": False,
    }
    assert_matches_typeddict(update_res, SettingsUpdateResultPayload, label=f"upd_{value_type}")

    export_payload: dict[str, Any] = {
        "schema_version": 1,
        "exported_at_utc": "2026-06-15T12:00:00+00:00",
        "growbox": "Tent A",
        "entry_id": "entry_1",
        "diff_count": 1,
        "diff": {"sample_key": sample_value},
        "all_settings": {"sample_key": sample_value},
    }
    assert_matches_typeddict(export_payload, SettingsExportPayload, label=f"exp_{value_type}")


@pytest.mark.parametrize("bad_value", [None, ["a"], {"nested": 1}])
def test_settings_scalar_payloads_reject_non_scalar_values(bad_value: Any) -> None:
    """Scalar value fields must reject None and compound JSON containers."""
    with pytest.raises(AssertionError):
        assert_matches_typeddict(
            {
                "ok": True,
                "entry_id": "entry_1",
                "key": "sample_key",
                "value": bad_value,
                "reloaded": False,
            },
            SettingsUpdateResultPayload,
            label="bad_scalar",
        )
