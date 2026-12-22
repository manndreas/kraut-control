#!/usr/bin/env python3
"""Generate JSON Schema (Draft 2020-12) from ``runs/export_schema.py``.

Pure Python standard-library AST generator (no Home Assistant runtime import
required) so it runs identically in local dev, pytest, and CI without installing
integration dependencies.
"""

from __future__ import annotations

import argparse
import ast
import json
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
SCHEMA_SOURCE_PATH = REPO_ROOT / "custom_components" / "kraut_control" / "runs" / "export_schema.py"
OUTPUT_PATH = REPO_ROOT / "docs" / "schemas" / "grow-report.v1.schema.json"

SCHEMA_DRAFT_URL = "https://json-schema.org/draft/2020-12/schema"
SCHEMA_ID_URL = (
    "https://raw.githubusercontent.com/manndreas/kraut-control/main/"
    "docs/schemas/grow-report.v1.schema.json"
)

# Root payload emitted as the top-level JSON Schema object; AI projections are internal only.
_ROOT_TYPE_NAME = "ExportPayload"
_EXCLUDED_DEFS = frozenset(
    {
        _ROOT_TYPE_NAME,
        "AiExportGrowbox",
        "AiExportMetricStatistics",
        "AiExportRunBase",
        "AiExportRunEnergy",
        "AiExportRun",
        "AiExportPayload",
    }
)

_DATETIME_FIELDS = frozenset(
    {
        "exported_at",
        "started_at",
        "ended_at",
        "finished_at",
        "drying_finished_at",
        "captured_at",
        "timestamp_utc",
        "t",
    }
)
_DATE_FIELDS = frozenset({"date"})
_URI_FIELDS = frozenset({"$schema"})
_NON_NEGATIVE_INT_FIELDS = frozenset(
    {
        "archived_runs_count",
        "total_days",
        "flower_days",
        "drying_days",
        "samples",
        "day_samples",
        "night_samples",
    }
)
_POSITIVE_INT_FIELDS = frozenset(
    {"run_number", "run_day", "phase_day", "duration_days", "plant_count", "turn_count"}
)
_BOUNDED_INT_FIELDS: dict[str, tuple[int, int]] = {
    "expected_harvest_day": (1, 365),
    "clear_pct": (0, 100),
    "cloudy_pct": (0, 100),
    "amber_pct": (0, 100),
}


def _is_not_required(node: ast.expr) -> bool:
    return (
        isinstance(node, ast.Subscript)
        and isinstance(node.value, ast.Name)
        and node.value.id == "NotRequired"
    )


def _unwrap_not_required(node: ast.expr) -> ast.expr:
    if _is_not_required(node) and isinstance(node, ast.Subscript):
        return node.slice
    return node


def _split_union(node: ast.expr) -> list[ast.expr]:
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        return [*_split_union(node.left), *_split_union(node.right)]
    return [node]


def _is_none_node(node: ast.expr) -> bool:
    return (isinstance(node, ast.Constant) and node.value is None) or (
        isinstance(node, ast.Name) and node.id == "None"
    )


def _primitive_schema(name: str, field_name: str | None) -> dict[str, Any]:
    primitive: dict[str, str] = {
        "str": "string",
        "int": "integer",
        "float": "number",
        "bool": "boolean",
    }
    schema: dict[str, Any] = {"type": primitive[name]}
    if name == "str":
        if field_name in _DATETIME_FIELDS:
            schema["format"] = "date-time"
        elif field_name in _DATE_FIELDS:
            schema["format"] = "date"
        elif field_name in _URI_FIELDS:
            schema["format"] = "uri"
    elif name == "int":
        if field_name in _BOUNDED_INT_FIELDS:
            low, high = _BOUNDED_INT_FIELDS[field_name]
            schema["minimum"] = low
            schema["maximum"] = high
        elif field_name in _NON_NEGATIVE_INT_FIELDS:
            schema["minimum"] = 0
        elif field_name in _POSITIVE_INT_FIELDS:
            schema["minimum"] = 1
    return schema


def _literal_schema(sl: ast.expr) -> dict[str, Any]:
    elts = sl.elts if isinstance(sl, ast.Tuple) else [sl]
    values: list[Any] = []
    for elt in elts:
        if not isinstance(elt, ast.Constant):
            raise ValueError(f"Unsupported Literal element: {ast.dump(elt)}")
        values.append(elt.value)
    if len(values) == 1:
        val = values[0]
        if isinstance(val, bool):
            return {"type": "boolean", "const": val}
        if isinstance(val, int):
            return {"type": "integer", "const": val}
        if isinstance(val, str):
            return {"type": "string", "const": val}
        return {"const": val}
    if all(isinstance(v, str) for v in values):
        return {"type": "string", "enum": values}
    return {"enum": values}


def _union_schema(
    branches: list[ast.expr],
    *,
    known_defs: set[str],
    field_name: str | None,
) -> dict[str, Any]:
    nullable = any(_is_none_node(b) for b in branches)
    non_null = [b for b in branches if not _is_none_node(b)]
    if nullable and len(non_null) == 1:
        inner = _annotation_to_schema(non_null[0], known_defs=known_defs, field_name=field_name)
        if "type" in inner and isinstance(inner["type"], str):
            return {**inner, "type": [inner["type"], "null"]}
        return {"anyOf": [inner, {"type": "null"}]}
    return {
        "anyOf": [
            _annotation_to_schema(b, known_defs=known_defs, field_name=field_name) for b in branches
        ]
    }


def _annotation_to_schema(
    node: ast.expr,
    *,
    known_defs: set[str],
    field_name: str | None = None,
) -> dict[str, Any]:
    """Convert a Python typing AST node into a JSON Schema Draft 2020-12 fragment."""
    node = _unwrap_not_required(node)

    branches = _split_union(node)
    if len(branches) > 1:
        return _union_schema(branches, known_defs=known_defs, field_name=field_name)

    if _is_none_node(node):
        return {"type": "null"}

    if isinstance(node, ast.Name):
        if node.id in ("str", "int", "float", "bool"):
            return _primitive_schema(node.id, field_name)
        if node.id in known_defs:
            return {"$ref": f"#/$defs/{node.id}"}
        raise ValueError(f"Unknown type reference in export_schema.py: {node.id}")

    if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name):
        base = node.value.id
        sl = node.slice
        if base == "Literal":
            return _literal_schema(sl)
        if base == "list":
            return {
                "type": "array",
                "items": _annotation_to_schema(sl, known_defs=known_defs),
            }
        if base == "dict" and isinstance(sl, ast.Tuple) and len(sl.elts) == 2:
            return {
                "type": "object",
                "additionalProperties": _annotation_to_schema(sl.elts[1], known_defs=known_defs),
            }

    raise ValueError(f"Unsupported export schema annotation AST: {ast.dump(node)}")


def _extract_docstring(body: list[ast.stmt]) -> str | None:
    if (
        body
        and isinstance(body[0], ast.Expr)
        and isinstance(body[0].value, ast.Constant)
        and isinstance(body[0].value.value, str)
    ):
        return " ".join(body[0].value.value.strip().split())
    return None


def _parse_functional_typeddict(stmt: ast.Assign) -> tuple[str, list[tuple[str, ast.expr]]] | None:
    if (
        len(stmt.targets) != 1
        or not isinstance(stmt.targets[0], ast.Name)
        or not isinstance(stmt.value, ast.Call)
        or not isinstance(stmt.value.func, ast.Name)
        or stmt.value.func.id != "TypedDict"
        or len(stmt.value.args) < 2
        or not isinstance(stmt.value.args[1], ast.Dict)
    ):
        return None
    fields: list[tuple[str, ast.expr]] = []
    for k_node, v_node in zip(stmt.value.args[1].keys, stmt.value.args[1].values, strict=True):
        if not isinstance(k_node, ast.Constant) or not isinstance(k_node.value, str):
            raise ValueError("Functional TypedDict keys must be string literals")
        fields.append((k_node.value, v_node))
    return stmt.targets[0].id, fields


def _build_object_schema(
    fields: list[tuple[str, ast.expr]],
    *,
    known_defs: set[str],
    description: str | None = None,
) -> dict[str, Any]:
    properties: dict[str, Any] = {}
    required: list[str] = []
    for field_name, ann in fields:
        if not _is_not_required(ann):
            required.append(field_name)
        properties[field_name] = _annotation_to_schema(
            ann,
            known_defs=known_defs,
            field_name=field_name,
        )
    schema: dict[str, Any] = {
        "type": "object",
        "additionalProperties": True,
        "properties": properties,
    }
    if description:
        schema = {"description": description, **schema}
    if required:
        schema["required"] = required
    return schema


def generate_schema_dict(source_path: Path = SCHEMA_SOURCE_PATH) -> dict[str, Any]:
    """Parse ``runs/export_schema.py`` and return a Draft 2020-12 JSON Schema dict."""
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))

    known_defs: set[str] = set()
    for stmt in tree.body:
        if isinstance(stmt, ast.TypeAlias) and isinstance(stmt.name, ast.Name):
            if stmt.name.id not in _EXCLUDED_DEFS:
                known_defs.add(stmt.name.id)
        elif isinstance(stmt, ast.ClassDef):
            bases = [b.id for b in stmt.bases if isinstance(b, ast.Name)]
            if "TypedDict" in bases and stmt.name not in _EXCLUDED_DEFS:
                known_defs.add(stmt.name)

    defs: dict[str, Any] = {}
    root_fields: list[tuple[str, ast.expr]] | None = None

    for stmt in tree.body:
        if isinstance(stmt, ast.TypeAlias) and isinstance(stmt.name, ast.Name):
            if stmt.name.id in _EXCLUDED_DEFS:
                continue
            defs[stmt.name.id] = _annotation_to_schema(stmt.value, known_defs=known_defs)
        elif isinstance(stmt, ast.ClassDef):
            bases = [b.id for b in stmt.bases if isinstance(b, ast.Name)]
            if "TypedDict" not in bases or stmt.name in _EXCLUDED_DEFS:
                continue
            fields: list[tuple[str, ast.expr]] = [
                (item.target.id, item.annotation)
                for item in stmt.body
                if isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name)
            ]
            defs[stmt.name] = _build_object_schema(
                fields,
                known_defs=known_defs,
                description=_extract_docstring(stmt.body),
            )
        elif isinstance(stmt, ast.Assign):
            parsed = _parse_functional_typeddict(stmt)
            if parsed is not None and parsed[0] == _ROOT_TYPE_NAME:
                root_fields = parsed[1]

    if root_fields is None:
        raise ValueError(f"Root TypedDict '{_ROOT_TYPE_NAME}' not found in {source_path}")

    root_obj = _build_object_schema(root_fields, known_defs=known_defs)
    return {
        "$schema": SCHEMA_DRAFT_URL,
        "$id": SCHEMA_ID_URL,
        "title": "KrautControl Grow Report Export (v1)",
        "description": (
            "Auto-generated from custom_components/kraut_control/runs/export_schema.py. "
            "Additive changes stay within schema_version 1; breaking changes bump schema_version."
        ),
        **root_obj,
        "$defs": defs,
    }


def generate_schema_json(source_path: Path = SCHEMA_SOURCE_PATH) -> str:
    """Return deterministically formatted JSON Schema text."""
    return json.dumps(generate_schema_dict(source_path), indent=2, ensure_ascii=False) + "\n"


def main(argv: list[str] | None = None) -> int:
    """Regenerate ``docs/schemas/grow-report.v1.schema.json`` or check sync with ``--check``."""
    parser = argparse.ArgumentParser(
        description="Generate grow-report JSON Schema from runs/export_schema.py."
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify docs/schemas/grow-report.v1.schema.json is in sync without writing.",
    )
    args = parser.parse_args(argv)
    rendered = generate_schema_json()
    rel_out = OUTPUT_PATH.relative_to(REPO_ROOT)
    if args.check:
        current = OUTPUT_PATH.read_text(encoding="utf-8") if OUTPUT_PATH.exists() else ""
        if current != rendered:
            print(
                f"ERROR: {rel_out} is out of sync with "
                "custom_components/kraut_control/runs/export_schema.py — run `make export-schema`."
            )
            return 1
        print(f"OK: {rel_out} is in sync ({len(rendered.splitlines())} lines).")
        return 0
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(rendered, encoding="utf-8")
    print(f"Generated {rel_out} ({len(rendered.splitlines())} lines)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
