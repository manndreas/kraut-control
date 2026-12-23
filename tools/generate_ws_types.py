#!/usr/bin/env python3
"""Generate TypeScript WebSocket payload types from ``frontend/schemas/``.

Pure Python standard-library AST generator (no Home Assistant runtime import
required) so it runs identically in local dev, pytest, and CI's ``Frontend JS``
job without installing Python test dependencies.
"""

from __future__ import annotations

import argparse
import ast
import json
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SCHEMAS_PATH = REPO_ROOT / "custom_components" / "kraut_control" / "frontend" / "schemas"
OUTPUT_PATH = REPO_ROOT / "frontend" / "src" / "generated" / "ws_types.ts"

# Explicit module order preserves deterministic output ordering in ws_types.ts.
SCHEMA_MODULES: tuple[str, ...] = (
    "common.py",
    "guide.py",
    "actuators.py",
    "journal.py",
    "climate.py",
    "irrigation.py",
    "curing.py",
    "run.py",
    "overview.py",
    "settings.py",
    "camera.py",
)

_HEADER = """/**
 * AUTO-GENERATED from `custom_components/kraut_control/frontend/schemas.py`.
 *
 * Do NOT edit by hand — run `python3 tools/generate_ws_types.py` (or `make ws-types`).
 */
"""


def _convert_annotation(node: ast.expr) -> str:
    """Convert a Python type annotation AST node into a TypeScript type string."""
    if isinstance(node, ast.Name):
        mapping = {
            "str": "string",
            "int": "number",
            "float": "number",
            "bool": "boolean",
            "None": "null",
            "Any": "unknown",
        }
        return mapping.get(node.id, node.id)

    if isinstance(node, ast.Constant):
        if node.value is None:
            return "null"
        return json.dumps(node.value)

    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        left = _convert_annotation(node.left)
        right = _convert_annotation(node.right)
        return f"{left} | {right}"

    if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name):
        base = node.value.id
        sl = node.slice
        if base == "Literal":
            elts = sl.elts if isinstance(sl, ast.Tuple) else [sl]
            return " | ".join(_convert_annotation(e) for e in elts)
        if base == "list":
            inner = _convert_annotation(sl)
            # Use Array<T> for unions/compound types to avoid TS precedence bugs (e.g. T | U[]).
            return f"Array<{inner}>" if ("|" in inner or " " in inner) else f"{inner}[]"
        if base == "dict" and isinstance(sl, ast.Tuple) and len(sl.elts) == 2:
            k = _convert_annotation(sl.elts[0])
            v = _convert_annotation(sl.elts[1])
            return f"Record<{k}, {v}>"
        if base == "tuple":
            elts = sl.elts if isinstance(sl, ast.Tuple) else [sl]
            inner = ", ".join(_convert_annotation(e) for e in elts)
            return f"readonly [{inner}]"
        if base == "NotRequired":
            # Optionality (?) is emitted on the field name; unwrap to the inner value type here.
            return _convert_annotation(sl)

    raise ValueError(f"Unsupported schema annotation AST: {ast.dump(node)}")


def _is_not_required(node: ast.expr) -> bool:
    return (
        isinstance(node, ast.Subscript)
        and isinstance(node.value, ast.Name)
        and node.value.id == "NotRequired"
    )


def _iter_schema_files(schemas_path: Path) -> list[Path]:
    if schemas_path.is_file():
        return [schemas_path]
    ordered = [schemas_path / name for name in SCHEMA_MODULES if (schemas_path / name).is_file()]
    known = set(ordered)
    extras = sorted(
        p for p in schemas_path.glob("*.py") if p.name != "__init__.py" and p not in known
    )
    return [*ordered, *extras]


def generate_ts_source(schemas_path: Path = SCHEMAS_PATH) -> str:
    """Parse ``frontend/schemas/`` modules and return deterministic TypeScript declarations."""
    blocks: list[str] = [_HEADER.rstrip()]

    for file_path in _iter_schema_files(schemas_path):
        tree = ast.parse(file_path.read_text(encoding="utf-8"), filename=str(file_path))
        for stmt in tree.body:
            if isinstance(stmt, ast.TypeAlias) and isinstance(stmt.name, ast.Name):
                ts_type = _convert_annotation(stmt.value)
                blocks.append(f"export type {stmt.name.id} = {ts_type};")
            elif isinstance(stmt, ast.ClassDef):
                bases = [b.id for b in stmt.bases if isinstance(b, ast.Name)]
                if "TypedDict" not in bases:
                    continue
                lines = [f"export interface {stmt.name} {{"]
                for item in stmt.body:
                    if isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
                        field_name = item.target.id
                        optional = "?" if _is_not_required(item.annotation) else ""
                        ts_type = _convert_annotation(item.annotation)
                        lines.append(f"  {field_name}{optional}: {ts_type};")
                lines.append("}")
                blocks.append("\n".join(lines))

    return "\n\n".join(blocks) + "\n"


def main(argv: list[str] | None = None) -> int:
    """Regenerate ``frontend/src/generated/ws_types.ts`` or verify sync with ``--check``."""
    parser = argparse.ArgumentParser(
        description="Generate TypeScript WebSocket payload types from frontend/schemas/."
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Check whether frontend/src/generated/ws_types.ts is in sync without writing.",
    )
    args = parser.parse_args(argv)
    rendered = generate_ts_source()
    rel_out = OUTPUT_PATH.relative_to(REPO_ROOT)
    if args.check:
        current = OUTPUT_PATH.read_text(encoding="utf-8") if OUTPUT_PATH.exists() else ""
        if current != rendered:
            print(
                f"ERROR: {rel_out} is out of sync with "
                "custom_components/kraut_control/frontend/schemas/ — run `make ws-types`."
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
