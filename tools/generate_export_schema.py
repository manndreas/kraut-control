#!/usr/bin/env python3
"""Generate JSON Schema (Draft 2020-12) from ``runs/export_schema.py``.

Pure Python standard-library AST generator (no Home Assistant runtime import
required) so it runs identically in local dev, pytest, and CI without installing
integration dependencies.
"""

from __future__ import annotations

import ast
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Final

REPO_ROOT: Path = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from tools._codegen import is_not_required, run_codegen_cli  # noqa: E402

type JsonScalar = None | bool | int | float | str
type JsonValue = JsonScalar | list[JsonValue] | dict[str, JsonValue]
type JsonObject = dict[str, JsonValue]
type _LiteralScalar = None | bool | int | str

__all__ = (
    "OUTPUT_PATH",
    "REPO_ROOT",
    "SCHEMA_DRAFT_URL",
    "SCHEMA_ID_URL",
    "SCHEMA_SOURCE_PATH",
    "JsonObject",
    "JsonScalar",
    "JsonValue",
    "generate_schema_dict",
    "generate_schema_json",
    "main",
)

SCHEMA_SOURCE_PATH: Path = (
    REPO_ROOT / "custom_components" / "kraut_control" / "runs" / "export_schema.py"
)
OUTPUT_PATH: Path = REPO_ROOT / "docs" / "schemas" / "grow-report.v1.schema.json"

SCHEMA_DRAFT_URL: Final[str] = "https://json-schema.org/draft/2020-12/schema"
SCHEMA_ID_URL: Final[str] = (
    "https://raw.githubusercontent.com/manndreas/kraut-control/main/"
    "docs/schemas/grow-report.v1.schema.json"
)

# Root payload emitted as the top-level JSON Schema object; AI projections are internal only.
_ROOT_TYPE_NAME: Final[str] = "ExportPayload"
_EXCLUDED_DEFS: Final[frozenset[str]] = frozenset(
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

_PRIMITIVE_TYPES: Final[dict[str, str]] = {
    "str": "string",
    "int": "integer",
    "float": "number",
    "bool": "boolean",
}
_LIST_TYPES: Final[frozenset[str]] = frozenset({"list", "List"})
_DICT_TYPES: Final[frozenset[str]] = frozenset({"dict", "Dict"})
_LITERAL_QUALIFIER: Final[str] = "Literal"
_OPTIONAL_QUALIFIER: Final[str] = "Optional"
_UNION_QUALIFIER: Final[str] = "Union"
_FIELD_QUALIFIERS: Final[frozenset[str]] = frozenset({"NotRequired", "Required"})
_READ_ONLY_QUALIFIER: Final[str] = "ReadOnly"
_ANNOTATED_QUALIFIER: Final[str] = "Annotated"
_TYPEDDICT_QUALIFIER: Final[str] = "TypedDict"
_MIN_ANNOTATED_ARGS: Final[int] = 2

_DATETIME_FIELDS: Final[frozenset[str]] = frozenset(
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
_DATE_FIELDS: Final[frozenset[str]] = frozenset({"date"})
_URI_FIELDS: Final[frozenset[str]] = frozenset({"$schema"})
_NON_NEGATIVE_INT_FIELDS: Final[frozenset[str]] = frozenset(
    {
        "archived_runs_count",
        "total_days",
        "flower_days",
        "drying_days",
        "samples",
        "day_samples",
        "night_samples",
        "total_cuttings_taken",
        "user_photos_attached",
    }
)
_POSITIVE_INT_FIELDS: Final[frozenset[str]] = frozenset(
    {"run_number", "run_day", "phase_day", "duration_days", "plant_count", "turn_count"}
)
_BOUNDED_INT_FIELDS: Final[dict[str, tuple[int, int]]] = {
    # Matches MIN_EXPECTED_HARVEST_DAY..MAX_EXPECTED_HARVEST_DAY and MAX_CUTTINGS_COUNT in const.py.
    "expected_harvest_day": (21, 240),
    "cuttings_count": (1, 500),
    "clear_pct": (0, 100),
    "cloudy_pct": (0, 100),
    "amber_pct": (0, 100),
}


def _qualified_name(expr: ast.expr) -> str | None:
    """Return the terminal identifier for ``Name`` or dotted ``pkg.mod.Name``."""
    if isinstance(expr, ast.Name):
        return expr.id
    if isinstance(expr, ast.Attribute):
        base = expr.value
        while isinstance(base, ast.Attribute):
            base = base.value
        if isinstance(base, ast.Name):
            return expr.attr
    return None


def _unwrap_type_qualifiers(
    node: ast.expr,
    *,
    allow_field_qualifier: bool = True,
) -> ast.expr:
    """Iteratively unwrap ``ReadOnly``, ``Annotated``, and top-level ``NotRequired``/``Required``.

    Mirrors ``tools._codegen.is_not_required`` validation rules so malformed wrappers
    (e.g. ``NotRequired[int, str]`` or ``Annotated[int]``) and nested/conflicting field
    qualifiers stay intact and fail loudly during schema conversion.
    """
    current: ast.expr = node
    field_qualifier_allowed = allow_field_qualifier
    while isinstance(current, ast.Subscript):
        name = _qualified_name(current.value)
        if name in _FIELD_QUALIFIERS:
            if not field_qualifier_allowed or isinstance(current.slice, ast.Tuple):
                break
            field_qualifier_allowed = False
            current = current.slice
            continue
        if name == _READ_ONLY_QUALIFIER:
            if isinstance(current.slice, ast.Tuple):
                break
            current = current.slice
            continue
        if name == _ANNOTATED_QUALIFIER:
            if (
                not isinstance(current.slice, ast.Tuple)
                or len(current.slice.elts) < _MIN_ANNOTATED_ARGS
            ):
                break
            current = current.slice.elts[0]
            continue
        break
    return current


def _split_union(node: ast.expr) -> list[ast.expr]:
    """Flatten ``A | B``, ``Union[...]``, and ``Optional[...]`` into branch AST nodes."""
    unwrapped = _unwrap_type_qualifiers(node, allow_field_qualifier=False)
    if isinstance(unwrapped, ast.BinOp) and isinstance(unwrapped.op, ast.BitOr):
        return [*_split_union(unwrapped.left), *_split_union(unwrapped.right)]
    if isinstance(unwrapped, ast.Subscript):
        base = _qualified_name(unwrapped.value)
        sl = unwrapped.slice
        if base == _OPTIONAL_QUALIFIER and not isinstance(sl, ast.Tuple):
            return [*_split_union(sl), ast.Constant(value=None)]
        if base == _UNION_QUALIFIER:
            elts = sl.elts if isinstance(sl, ast.Tuple) else [sl]
            if elts:
                branches: list[ast.expr] = []
                for elt in elts:
                    branches.extend(_split_union(elt))
                return branches
    return [unwrapped]


def _is_none_node(node: ast.expr) -> bool:
    return (isinstance(node, ast.Constant) and node.value is None) or (
        isinstance(node, ast.Name) and node.id == "None"
    )


def _primitive_schema(name: str, field_name: str | None) -> JsonObject:
    schema: JsonObject = {"type": _PRIMITIVE_TYPES[name]}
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


def _extract_literal_value(elt: ast.expr) -> _LiteralScalar:
    """Extract a JSON-compatible scalar from a ``Literal[...]`` AST argument."""
    if isinstance(elt, ast.Constant):
        val = elt.value
        if val is None or isinstance(val, (bool, int, str)):
            return val
    elif (
        isinstance(elt, ast.UnaryOp)
        and isinstance(elt.op, (ast.USub, ast.UAdd))
        and isinstance(elt.operand, ast.Constant)
        and isinstance(elt.operand.value, int)
        and not isinstance(elt.operand.value, bool)
    ):
        return -elt.operand.value if isinstance(elt.op, ast.USub) else elt.operand.value
    raise ValueError(f"Unsupported Literal element: {ast.dump(elt)}")


def _literal_schema(sl: ast.expr) -> JsonObject:
    """Convert a ``Literal[...]`` slice into a JSON Schema ``const`` or ``enum`` fragment."""
    elts = sl.elts if isinstance(sl, ast.Tuple) else [sl]
    if not elts:
        raise ValueError("Literal annotation requires at least one value")

    scalars: list[_LiteralScalar] = []
    seen: set[tuple[type[object], _LiteralScalar]] = set()
    for elt in elts:
        val = _extract_literal_value(elt)
        # Key by (type, value) so bool True/False never collides with int 1/0.
        key = (type(val), val)
        if key not in seen:
            seen.add(key)
            scalars.append(val)

    if len(scalars) == 1:
        single = scalars[0]
        if single is None:
            return {"type": "null"}
        if isinstance(single, bool):
            return {"type": "boolean", "const": single}
        if isinstance(single, int):
            return {"type": "integer", "const": single}
        return {"type": "string", "const": single}

    enum_values: list[JsonValue] = list(scalars)
    if all(isinstance(v, str) for v in scalars):
        return {"type": "string", "enum": enum_values}
    if all(isinstance(v, bool) for v in scalars):
        return {"type": "boolean", "enum": enum_values}
    if all(isinstance(v, int) and not isinstance(v, bool) for v in scalars):
        return {"type": "integer", "enum": enum_values}
    return {"enum": enum_values}


def _union_schema(
    branches: list[ast.expr],
    *,
    known_defs: set[str],
    field_name: str | None,
) -> JsonObject:
    nullable = any(_is_none_node(b) for b in branches)
    non_null = [b for b in branches if not _is_none_node(b)]
    if nullable and not non_null:
        return {"type": "null"}
    if nullable and len(non_null) == 1:
        inner = _annotation_to_schema(
            non_null[0],
            known_defs=known_defs,
            field_name=field_name,
            allow_field_qualifier=False,
        )
        inner_type = inner.get("type")
        if inner_type == "null":
            return inner
        # Keep const/enum inside anyOf so JSON Schema validation still accepts null.
        if isinstance(inner_type, str) and "const" not in inner and "enum" not in inner:
            return {**inner, "type": [inner_type, "null"]}
        return {"anyOf": [inner, {"type": "null"}]}

    any_of: list[JsonValue] = [
        _annotation_to_schema(
            b,
            known_defs=known_defs,
            field_name=field_name,
            allow_field_qualifier=False,
        )
        for b in non_null
    ]
    if nullable:
        any_of.append({"type": "null"})
    return {"anyOf": any_of}


def _subscript_schema(node: ast.Subscript, *, known_defs: set[str]) -> JsonObject:
    """Convert a subscripted generic annotation (``Literal``, ``list``, ``dict``) to JSON Schema."""
    base = _qualified_name(node.value)
    sl = node.slice
    if base == _LITERAL_QUALIFIER:
        return _literal_schema(sl)
    if base in _LIST_TYPES and not isinstance(sl, ast.Tuple):
        return {
            "type": "array",
            "items": _annotation_to_schema(
                sl,
                known_defs=known_defs,
                allow_field_qualifier=False,
            ),
        }
    if base in _DICT_TYPES and isinstance(sl, ast.Tuple) and len(sl.elts) == 2:
        key_node = _unwrap_type_qualifiers(sl.elts[0], allow_field_qualifier=False)
        if not (isinstance(key_node, ast.Name) and key_node.id == "str"):
            raise ValueError(f"JSON object dict keys must be 'str', got: {ast.dump(sl.elts[0])}")
        return {
            "type": "object",
            "additionalProperties": _annotation_to_schema(
                sl.elts[1],
                known_defs=known_defs,
                allow_field_qualifier=False,
            ),
        }
    raise ValueError(f"Unsupported export schema annotation AST: {ast.dump(node)}")


def _annotation_to_schema(
    node: ast.expr,
    *,
    known_defs: set[str],
    field_name: str | None = None,
    allow_field_qualifier: bool = True,
) -> JsonObject:
    """Convert a Python typing AST node into a JSON Schema Draft 2020-12 fragment."""
    node = _unwrap_type_qualifiers(node, allow_field_qualifier=allow_field_qualifier)

    branches = _split_union(node)
    if len(branches) > 1:
        return _union_schema(branches, known_defs=known_defs, field_name=field_name)
    node = branches[0]

    if _is_none_node(node):
        return {"type": "null"}

    if isinstance(node, ast.Name):
        if node.id in _PRIMITIVE_TYPES:
            return _primitive_schema(node.id, field_name)
        if node.id in known_defs:
            return {"$ref": f"#/$defs/{node.id}"}
        raise ValueError(f"Unknown type reference in export_schema.py: {node.id}")

    if isinstance(node, ast.Subscript):
        return _subscript_schema(node, known_defs=known_defs)

    raise ValueError(f"Unsupported export schema annotation AST: {ast.dump(node)}")


def _extract_docstring(body: list[ast.stmt]) -> str | None:
    if (
        body
        and isinstance(body[0], ast.Expr)
        and isinstance(body[0].value, ast.Constant)
        and isinstance(body[0].value.value, str)
    ):
        return " ".join(body[0].value.value.split()) or None
    return None


def _is_typeddict_class(stmt: ast.ClassDef) -> bool:
    return any(_qualified_name(base) == _TYPEDDICT_QUALIFIER for base in stmt.bases)


def _validate_typeddict_total(keywords: list[ast.keyword], *, type_name: str) -> None:
    """Reject ``total=False`` or dynamic ``total=`` on exported ``TypedDict`` definitions."""
    for kw in keywords:
        if kw.arg == "total" and not (
            isinstance(kw.value, ast.Constant) and kw.value.value is True
        ):
            raise ValueError(
                f"Unsupported TypedDict total= on '{type_name}'; "
                "use total=True with NotRequired[...] instead"
            )


def _match_functional_typeddict(
    stmt: ast.Assign,
) -> tuple[str, ast.Dict, list[ast.keyword]] | None:
    """Return ``(name, fields_dict, keywords)`` for ``Name = TypedDict(...)``, else ``None``."""
    if (
        len(stmt.targets) != 1
        or not isinstance(stmt.targets[0], ast.Name)
        or not isinstance(stmt.value, ast.Call)
        or _qualified_name(stmt.value.func) != _TYPEDDICT_QUALIFIER
        or len(stmt.value.args) < 2
        or not isinstance(stmt.value.args[1], ast.Dict)
    ):
        return None
    return stmt.targets[0].id, stmt.value.args[1], stmt.value.keywords


def _extract_functional_fields(fields_dict: ast.Dict) -> list[tuple[str, ast.expr]]:
    """Extract ``(field_name, annotation)`` pairs from a functional ``TypedDict`` dict literal."""
    fields: list[tuple[str, ast.expr]] = []
    for k_node, v_node in zip(fields_dict.keys, fields_dict.values, strict=True):
        if not isinstance(k_node, ast.Constant) or not isinstance(k_node.value, str):
            detail = "**unpacking" if k_node is None else ast.dump(k_node)
            raise ValueError(f"Functional TypedDict keys must be string literals, got {detail}")
        fields.append((k_node.value, v_node))
    return fields


def _build_object_schema(
    fields: list[tuple[str, ast.expr]],
    *,
    known_defs: set[str],
    type_name: str,
    description: str | None = None,
) -> JsonObject:
    properties: dict[str, JsonValue] = {}
    required: list[JsonValue] = []
    for field_name, ann in fields:
        if field_name in properties:
            raise ValueError(f"Duplicate field '{field_name}' in TypedDict '{type_name}'")
        if not is_not_required(ann):
            required.append(field_name)
        properties[field_name] = _annotation_to_schema(
            ann,
            known_defs=known_defs,
            field_name=field_name,
        )
    schema: JsonObject = {
        "type": "object",
        "additionalProperties": True,
        "properties": properties,
    }
    if description:
        schema = {"description": description, **schema}
    if required:
        schema["required"] = required
    return schema


def _build_class_schema(stmt: ast.ClassDef, *, known_defs: set[str]) -> JsonObject:
    """Validate and convert a ``TypedDict`` class AST node into a JSON Schema object."""
    if len(stmt.bases) != 1:
        raise ValueError(f"Unsupported multiple inheritance on exported TypedDict '{stmt.name}'")
    _validate_typeddict_total(stmt.keywords, type_name=stmt.name)
    fields: list[tuple[str, ast.expr]] = []
    for item in stmt.body:
        if not isinstance(item, ast.AnnAssign):
            continue
        if not isinstance(item.target, ast.Name):
            raise ValueError(
                f"Unsupported annotated target in TypedDict '{stmt.name}': {ast.dump(item.target)}"
            )
        if item.value is not None:
            raise ValueError(
                f"TypedDict '{stmt.name}' field '{item.target.id}' cannot have a default value"
            )
        fields.append((item.target.id, item.annotation))
    return _build_object_schema(
        fields,
        known_defs=known_defs,
        type_name=stmt.name,
        description=_extract_docstring(stmt.body),
    )


def _collect_known_defs(body: list[ast.stmt], *, source_path: Path) -> set[str]:
    """Collect all non-excluded type alias and ``TypedDict`` definition names."""
    known_defs: set[str] = set()
    for stmt in body:
        name: str | None = None
        if isinstance(stmt, ast.TypeAlias):
            name = stmt.name.id
        elif isinstance(stmt, ast.ClassDef) and _is_typeddict_class(stmt):
            name = stmt.name
        elif isinstance(stmt, ast.Assign):
            matched = _match_functional_typeddict(stmt)
            if matched is not None:
                name = matched[0]
        if name is None or name in _EXCLUDED_DEFS:
            continue
        if name in known_defs:
            raise ValueError(f"Duplicate schema definition '{name}' in {source_path}")
        known_defs.add(name)
    return known_defs


def generate_schema_dict(source_path: Path | None = None) -> JsonObject:
    """Parse ``runs/export_schema.py`` and return a Draft 2020-12 JSON Schema dict."""
    resolved_source = SCHEMA_SOURCE_PATH if source_path is None else source_path
    tree = ast.parse(resolved_source.read_text(encoding="utf-8"), filename=str(resolved_source))
    known_defs = _collect_known_defs(tree.body, source_path=resolved_source)

    defs: dict[str, JsonValue] = {}
    root_fields: list[tuple[str, ast.expr]] | None = None

    for stmt in tree.body:
        if isinstance(stmt, ast.TypeAlias):
            if stmt.name.id in _EXCLUDED_DEFS:
                continue
            defs[stmt.name.id] = _annotation_to_schema(
                stmt.value,
                known_defs=known_defs,
                allow_field_qualifier=False,
            )
        elif isinstance(stmt, ast.ClassDef):
            if not _is_typeddict_class(stmt) or stmt.name in _EXCLUDED_DEFS:
                continue
            defs[stmt.name] = _build_class_schema(stmt, known_defs=known_defs)
        elif isinstance(stmt, ast.Assign):
            matched = _match_functional_typeddict(stmt)
            if matched is None:
                continue
            name, fields_dict, keywords = matched
            if name == _ROOT_TYPE_NAME:
                if root_fields is not None:
                    raise ValueError(
                        f"Duplicate root TypedDict '{_ROOT_TYPE_NAME}' in {resolved_source}"
                    )
                _validate_typeddict_total(keywords, type_name=name)
                root_fields = _extract_functional_fields(fields_dict)
            elif name not in _EXCLUDED_DEFS:
                _validate_typeddict_total(keywords, type_name=name)
                defs[name] = _build_object_schema(
                    _extract_functional_fields(fields_dict),
                    known_defs=known_defs,
                    type_name=name,
                )

    if root_fields is None:
        raise ValueError(f"Root TypedDict '{_ROOT_TYPE_NAME}' not found in {resolved_source}")

    root_obj = _build_object_schema(
        root_fields,
        known_defs=known_defs,
        type_name=_ROOT_TYPE_NAME,
    )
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


def generate_schema_json(source_path: Path | None = None) -> str:
    """Return deterministically formatted JSON Schema text."""
    return (
        json.dumps(
            generate_schema_dict(source_path),
            indent=2,
            ensure_ascii=False,
            allow_nan=False,
        )
        + "\n"
    )


def main(argv: Sequence[str] | None = None) -> int:
    """Regenerate ``docs/schemas/grow-report.v1.schema.json`` or check sync with ``--check``."""
    return run_codegen_cli(
        argv=argv,
        description="Generate grow-report JSON Schema from runs/export_schema.py.",
        check_help="Verify docs/schemas/grow-report.v1.schema.json is in sync without writing.",
        output_path=OUTPUT_PATH,
        repo_root=REPO_ROOT,
        source_label="custom_components/kraut_control/runs/export_schema.py",
        sync_command="make export-schema",
        render=generate_schema_json,
    )


if __name__ == "__main__":
    raise SystemExit(main())
