#!/usr/bin/env python3
"""Generate TypeScript WebSocket payload types from ``frontend/schemas/``.

Pure Python standard-library AST generator (no Home Assistant runtime import
required) so it runs identically in local dev, pytest, and CI's ``Frontend JS``
job without installing Python test dependencies.
"""

from __future__ import annotations

import ast
import json
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

__all__ = (
    "OUTPUT_PATH",
    "REPO_ROOT",
    "SCHEMAS_PATH",
    "SCHEMA_MODULES",
    "generate_ts_source",
    "main",
)

REPO_ROOT: Path = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from tools._codegen import run_codegen_cli  # noqa: E402

SCHEMAS_PATH: Path = REPO_ROOT / "custom_components" / "kraut_control" / "frontend" / "schemas"
OUTPUT_PATH: Path = REPO_ROOT / "frontend" / "src" / "generated" / "ws_types.ts"

# Explicit module order preserves deterministic output ordering in ws_types.ts.
SCHEMA_MODULES: Final[tuple[str, ...]] = (
    "common.py",
    "guide.py",
    "actuators.py",
    "activity.py",
    "journal.py",
    "climate.py",
    "irrigation.py",
    "curing.py",
    "run.py",
    "overview.py",
    "status.py",
    "settings.py",
    "camera.py",
)

_HEADER: Final[str] = """/**
 * AUTO-GENERATED from `custom_components/kraut_control/frontend/schemas/`.
 *
 * Do NOT edit by hand — run `python3 tools/generate_ws_types.py` (or `make ws-types`).
 */
"""

_PRIMITIVE_TYPES: Final[dict[str, str]] = {
    "str": "string",
    "int": "number",
    "float": "number",
    "bool": "boolean",
    "None": "null",
    "Any": "unknown",
}

_TYPING_MODULES: Final[frozenset[str | None]] = frozenset({None, "typing", "typing_extensions"})
_COLLECTION_MODULES: Final[frozenset[str | None]] = frozenset(
    {None, "typing", "typing_extensions", "collections.abc"}
)
_MIN_ANNOTATED_ARGS: Final[int] = 2

# Bare names that are never valid TypeScript types and must not be emitted verbatim.
_UNSUPPORTED_BARE_NAMES: Final[frozenset[str]] = frozenset(
    {
        "Annotated",
        "Callable",
        "ClassVar",
        "Dict",
        "Final",
        "FrozenSet",
        "Generic",
        "List",
        "Literal",
        "Mapping",
        "MutableMapping",
        "MutableSequence",
        "Never",
        "NoReturn",
        "NotRequired",
        "Optional",
        "Protocol",
        "ReadOnly",
        "Required",
        "Self",
        "Sequence",
        "Set",
        "Tuple",
        "TypeVar",
        "TypedDict",
        "Union",
        "bytearray",
        "bytes",
        "complex",
        "dict",
        "frozenset",
        "list",
        "memoryview",
        "object",
        "set",
        "tuple",
    }
)

_INVALID_RECORD_KEY_ARMS: Final[frozenset[str]] = frozenset(
    {"boolean", "null", "unknown", "true", "false"}
)
_INVALID_RECORD_KEY_PREFIXES: Final[tuple[str, ...]] = (
    "Array<",
    "ReadonlyArray<",
    "Record<",
    "Readonly<",
    "readonly ",
)


@dataclass(frozen=True, slots=True)
class _ConvertContext:
    """Immutable traversal context threaded through annotation AST conversion."""

    known_types: frozenset[str] | None = None
    typeddict_names: frozenset[str] = frozenset()
    allow_forward_ref: bool = True


def _resolve_qualified_name(expr: ast.expr) -> tuple[str | None, str] | None:
    """Return ``(module_path, attr_name)`` for ``Name`` or dotted ``pkg.mod.Name``."""
    if isinstance(expr, ast.Name):
        return (None, expr.id)
    if isinstance(expr, ast.Attribute):
        parts: list[str] = [expr.attr]
        base = expr.value
        while isinstance(base, ast.Attribute):
            parts.append(base.attr)
            base = base.value
        if isinstance(base, ast.Name):
            parts.append(base.id)
            parts.reverse()
            return (".".join(parts[:-1]), parts[-1])
    return None


def _is_ellipsis(node: ast.expr) -> bool:
    """Return True when ``node`` is the ``...`` literal."""
    return isinstance(node, ast.Constant) and node.value is Ellipsis


def _unwrap_qualifiers(
    node: ast.expr,
    *,
    allow_field_qualifiers: bool,
) -> tuple[ast.expr, bool | None, bool]:
    """Iteratively unwrap ``Annotated`` and (when allowed) ``TypedDict`` field qualifiers.

    Returns ``(inner_expr, required_flag, is_readonly)`` where ``required_flag`` is ``True``
    for ``Required[...]``, ``False`` for ``NotRequired[...]``, or ``None`` if unspecified,
    and ``is_readonly`` is ``True`` when PEP 705 ``ReadOnly[...]`` wrapped the field.
    """
    current: ast.expr = node
    required_flag: bool | None = None
    is_readonly = False
    while isinstance(current, ast.Subscript):
        resolved = _resolve_qualified_name(current.value)
        if resolved is None:
            break
        module, name = resolved
        if module not in _TYPING_MODULES:
            break
        if name == "Annotated":
            # PEP 593: Annotated requires (T, metadata, ...); discard metadata safely.
            if (
                not isinstance(current.slice, ast.Tuple)
                or len(current.slice.elts) < _MIN_ANNOTATED_ARGS
            ):
                raise ValueError(f"Malformed Annotated annotation: {ast.dump(current)}")
            current = current.slice.elts[0]
            continue
        if name in ("NotRequired", "Required", "ReadOnly"):
            if not allow_field_qualifiers:
                raise ValueError(
                    f"{name}[...] is only valid on top-level TypedDict fields: {ast.dump(current)}"
                )
            if isinstance(current.slice, ast.Tuple):
                raise ValueError(f"Malformed {name} annotation: {ast.dump(current)}")
            if name == "ReadOnly":
                is_readonly = True
            else:
                if required_flag is not None:
                    raise ValueError(
                        f"Nested or conflicting Required/NotRequired qualifier: {ast.dump(node)}"
                    )
                required_flag = name == "Required"
            current = current.slice
            continue
        break
    return current, required_flag, is_readonly


def _parse_forward_ref(ref: str) -> ast.expr:
    """Parse a PEP 484 string forward reference into a single Python expression AST."""
    if not ref.strip():
        raise ValueError("Empty forward reference annotation")
    try:
        return ast.parse(ref, mode="eval").body
    except SyntaxError as exc:
        raise ValueError(f"Invalid forward reference annotation: {ref!r}") from exc


def _convert_bare_name(name: str, *, known_types: frozenset[str] | None) -> str:
    """Convert a bare ``ast.Name`` annotation into a TS primitive or validated type name."""
    if name in _PRIMITIVE_TYPES:
        return _PRIMITIVE_TYPES[name]
    if name in _UNSUPPORTED_BARE_NAMES:
        raise ValueError(f"Unsupported bare schema type annotation: {name!r}")
    if known_types is not None and name not in known_types:
        raise ValueError(f"Unknown schema type reference: {name!r}")
    return name


def _convert_literal_element(elt: ast.expr) -> list[str]:
    """Convert a single ``Literal[...]`` argument into one or more TS literal arms."""
    if isinstance(elt, ast.Subscript):
        resolved = _resolve_qualified_name(elt.value)
        if resolved is not None and resolved[0] in _TYPING_MODULES and resolved[1] == "Literal":
            return _convert_literal_slice(elt.slice)
        raise ValueError(f"Unsupported Literal element: {ast.dump(elt)}")

    if isinstance(elt, ast.Constant):
        if elt.value is None:
            return ["null"]
        if isinstance(elt.value, bool):
            return ["true" if elt.value else "false"]
        if type(elt.value) is int:
            return [str(elt.value)]
        if isinstance(elt.value, str):
            return [json.dumps(elt.value)]
        raise ValueError(f"Unsupported Literal constant: {ast.dump(elt)}")

    if (
        isinstance(elt, ast.UnaryOp)
        and isinstance(elt.op, (ast.USub, ast.UAdd))
        and isinstance(elt.operand, ast.Constant)
        and type(elt.operand.value) is int
    ):
        value = -elt.operand.value if isinstance(elt.op, ast.USub) else elt.operand.value
        return [str(value)]

    raise ValueError(f"Unsupported Literal element: {ast.dump(elt)}")


def _convert_literal_slice(sl: ast.expr) -> list[str]:
    """Convert the slice of ``Literal[...]`` into ordered, deduplicated TS literal arms."""
    elts = sl.elts if isinstance(sl, ast.Tuple) else [sl]
    if not elts:
        raise ValueError("Literal[...] requires at least one argument")
    arms: list[str] = []
    for elt in elts:
        arms.extend(_convert_literal_element(elt))
    return list(dict.fromkeys(arms))


def _wrap_array_ts(inner: str, *, readonly: bool) -> str:
    """Format a TS array type, using generic syntax when ``T[]`` would be ambiguous."""
    # Use Array<T> / ReadonlyArray<T> for unions, compound types, and negative literals.
    if "|" in inner or " " in inner or inner.startswith("-"):
        return f"ReadonlyArray<{inner}>" if readonly else f"Array<{inner}>"
    return f"readonly {inner}[]" if readonly else f"{inner}[]"


def _convert_inner(node: ast.expr, *, ctx: _ConvertContext) -> str:
    """Convert a nested type annotation (where field qualifiers are disallowed)."""
    return " | ".join(_collect_type_arms(node, ctx=ctx, allow_field_qualifiers=False))


def _format_array_type(sl: ast.expr, *, readonly: bool, ctx: _ConvertContext) -> str:
    """Convert a single-element sequence slice (``list[T]`` / ``Sequence[T]``) to TS."""
    if isinstance(sl, ast.Tuple):
        raise ValueError(f"Sequence annotation expects a single type argument: {ast.dump(sl)}")
    return _wrap_array_ts(_convert_inner(sl, ctx=ctx), readonly=readonly)


def _is_valid_record_key_arm(arm: str, typeddict_names: frozenset[str] = frozenset()) -> bool:
    """Return True if a converted TS union arm is assignable to TS ``PropertyKey``."""
    return (
        arm not in _INVALID_RECORD_KEY_ARMS
        and arm not in typeddict_names
        and not arm.endswith("[]")
        and not arm.startswith(_INVALID_RECORD_KEY_PREFIXES)
    )


def _format_record_type(sl: ast.expr, *, readonly: bool, ctx: _ConvertContext) -> str:
    """Convert ``dict[K, V]`` / ``Mapping[K, V]`` slice to TS ``Record`` / ``Readonly<Record>``."""
    if not isinstance(sl, ast.Tuple) or len(sl.elts) != 2:
        raise ValueError(f"Mapping annotation expects exactly two type arguments: {ast.dump(sl)}")
    key_arms = _collect_type_arms(sl.elts[0], ctx=ctx, allow_field_qualifiers=False)
    bad_keys = [arm for arm in key_arms if not _is_valid_record_key_arm(arm, ctx.typeddict_names)]
    if bad_keys:
        raise ValueError(f"Unsupported TypeScript Record key type(s): {', '.join(bad_keys)}")
    val_ts = _convert_inner(sl.elts[1], ctx=ctx)
    record = f"Record<{' | '.join(key_arms)}, {val_ts}>"
    return f"Readonly<{record}>" if readonly else record


def _format_tuple_type(sl: ast.expr, *, ctx: _ConvertContext) -> str:
    """Convert ``tuple[...]`` slice to TS ``readonly [...]`` or variadic readonly array."""
    elts = sl.elts if isinstance(sl, ast.Tuple) else [sl]
    if len(elts) == 2 and _is_ellipsis(elts[1]) and not _is_ellipsis(elts[0]):
        return _wrap_array_ts(_convert_inner(elts[0], ctx=ctx), readonly=True)
    if any(_is_ellipsis(elt) for elt in elts):
        raise ValueError(f"Unsupported variadic tuple annotation: {ast.dump(sl)}")
    rendered = [_convert_inner(elt, ctx=ctx) for elt in elts]
    return f"readonly [{', '.join(rendered)}]"


def _convert_optional_slice(node: ast.Subscript, *, ctx: _ConvertContext) -> list[str]:
    """Convert ``Optional[T]`` into ordered, deduplicated TS union arms ending in ``null``."""
    if isinstance(node.slice, ast.Tuple):
        raise ValueError(f"Malformed Optional annotation: {ast.dump(node)}")
    inner_arms = _collect_type_arms(node.slice, ctx=ctx, allow_field_qualifiers=False)
    return list(dict.fromkeys([*inner_arms, "null"]))


def _convert_union_slice(sl: ast.expr, *, ctx: _ConvertContext) -> list[str]:
    """Convert ``Union[...]`` into ordered, deduplicated TS union arms."""
    elts = sl.elts if isinstance(sl, ast.Tuple) else [sl]
    if not elts:
        raise ValueError("Union[...] requires at least one argument")
    arms: list[str] = []
    for elt in elts:
        arms.extend(_collect_type_arms(elt, ctx=ctx, allow_field_qualifiers=False))
    return list(dict.fromkeys(arms))


def _is_generic(
    module: str | None,
    base: str,
    *,
    builtin: str,
    typing_alias: str,
) -> bool:
    """Return True if ``(module, base)`` matches a builtin generic or its ``typing`` alias."""
    return (module is None and base == builtin) or (
        module in _TYPING_MODULES and base == typing_alias
    )


def _convert_subscript_arms(node: ast.Subscript, *, ctx: _ConvertContext) -> list[str]:
    """Convert a subscript type annotation AST node into TS union arms."""
    resolved = _resolve_qualified_name(node.value)
    if resolved is None:
        raise ValueError(f"Unsupported schema annotation AST: {ast.dump(node)}")
    module, base = resolved
    sl = node.slice

    if module in _TYPING_MODULES:
        if base == "Literal":
            return _convert_literal_slice(sl)
        if base == "Optional":
            return _convert_optional_slice(node, ctx=ctx)
        if base == "Union":
            return _convert_union_slice(sl, ctx=ctx)

    if _is_generic(module, base, builtin="list", typing_alias="List"):
        return [_format_array_type(sl, readonly=False, ctx=ctx)]
    if module in _COLLECTION_MODULES and base == "Sequence":
        return [_format_array_type(sl, readonly=True, ctx=ctx)]
    if _is_generic(module, base, builtin="dict", typing_alias="Dict"):
        return [_format_record_type(sl, readonly=False, ctx=ctx)]
    if module in _COLLECTION_MODULES and base == "Mapping":
        return [_format_record_type(sl, readonly=True, ctx=ctx)]
    if _is_generic(module, base, builtin="tuple", typing_alias="Tuple"):
        return [_format_tuple_type(sl, ctx=ctx)]

    raise ValueError(f"Unsupported schema annotation AST: {ast.dump(node)}")


def _collect_type_arms(
    node: ast.expr,
    *,
    ctx: _ConvertContext,
    allow_field_qualifiers: bool,
) -> list[str]:
    """Convert an annotation AST node into ordered, deduplicated TypeScript union arms."""
    unwrapped, _, _ = _unwrap_qualifiers(node, allow_field_qualifiers=allow_field_qualifiers)

    if isinstance(unwrapped, ast.Name):
        return [_convert_bare_name(unwrapped.id, known_types=ctx.known_types)]

    if isinstance(unwrapped, ast.Attribute):
        resolved = _resolve_qualified_name(unwrapped)
        if resolved is not None and resolved[0] in _TYPING_MODULES and resolved[1] == "Any":
            return ["unknown"]
        raise ValueError(f"Unsupported schema annotation AST: {ast.dump(unwrapped)}")

    if isinstance(unwrapped, ast.Constant):
        if unwrapped.value is None:
            return ["null"]
        if isinstance(unwrapped.value, str) and ctx.allow_forward_ref:
            nested_ctx = _ConvertContext(
                known_types=ctx.known_types,
                typeddict_names=ctx.typeddict_names,
                allow_forward_ref=False,
            )
            return _collect_type_arms(
                _parse_forward_ref(unwrapped.value),
                ctx=nested_ctx,
                allow_field_qualifiers=False,
            )
        raise ValueError(f"Unsupported schema annotation AST: {ast.dump(unwrapped)}")

    if isinstance(unwrapped, ast.BinOp) and isinstance(unwrapped.op, ast.BitOr):
        left_arms = _collect_type_arms(unwrapped.left, ctx=ctx, allow_field_qualifiers=False)
        right_arms = _collect_type_arms(unwrapped.right, ctx=ctx, allow_field_qualifiers=False)
        return list(dict.fromkeys([*left_arms, *right_arms]))

    if isinstance(unwrapped, ast.Subscript):
        return _convert_subscript_arms(unwrapped, ctx=ctx)

    raise ValueError(f"Unsupported schema annotation AST: {ast.dump(unwrapped)}")


def _convert_annotation(
    node: ast.expr,
    *,
    known_types: frozenset[str] | None = None,
    typeddict_names: frozenset[str] = frozenset(),
    allow_field_qualifiers: bool = True,
) -> str:
    """Convert a Python type annotation AST node into a TypeScript type string."""
    ctx = _ConvertContext(
        known_types=known_types,
        typeddict_names=typeddict_names,
        allow_forward_ref=True,
    )
    arms = _collect_type_arms(node, ctx=ctx, allow_field_qualifiers=allow_field_qualifiers)
    return " | ".join(arms)


def _iter_schema_files(schemas_path: Path) -> list[Path]:
    """Return schema module paths in deterministic topological-plus-alphabetical order."""
    if not schemas_path.is_dir():
        raise FileNotFoundError(f"Schema directory does not exist: {schemas_path}")
    ordered = [schemas_path / name for name in SCHEMA_MODULES if (schemas_path / name).is_file()]
    known = set(ordered)
    extras = sorted(
        (
            p
            for p in schemas_path.glob("*.py")
            if p.name != "__init__.py" and p.is_file() and p not in known
        ),
        key=lambda p: p.name,
    )
    return [*ordered, *extras]


def _is_typeddict_base(base: ast.expr) -> bool:
    """Return True if ``base`` refers to ``TypedDict`` (unqualified or ``typing*``)."""
    resolved = _resolve_qualified_name(base)
    return resolved is not None and resolved[0] in _TYPING_MODULES and resolved[1] == "TypedDict"


def _discover_typeddict_names(parsed_files: Sequence[tuple[Path, ast.Module]]) -> frozenset[str]:
    """Discover all direct and derived ``TypedDict`` class names across parsed schema modules."""
    classes = [
        stmt for _, tree in parsed_files for stmt in tree.body if isinstance(stmt, ast.ClassDef)
    ]
    typeddicts: set[str] = {
        stmt.name for stmt in classes if any(_is_typeddict_base(base) for base in stmt.bases)
    }
    # Propagate transitively so ``class Child(Parent):`` is recognized without repeating TypedDict.
    changed = True
    while changed:
        changed = False
        for stmt in classes:
            if stmt.name in typeddicts:
                continue
            if any(isinstance(base, ast.Name) and base.id in typeddicts for base in stmt.bases):
                typeddicts.add(stmt.name)
                changed = True
    return frozenset(typeddicts)


def _collect_schema_symbols(
    parsed_files: Sequence[tuple[Path, ast.Module]],
) -> tuple[frozenset[str], frozenset[str]]:
    """Return ``(known_types, known_typeddicts)`` while rejecting duplicates and generics."""
    known_typeddicts = _discover_typeddict_names(parsed_files)
    known_types: set[str] = set()
    for file_path, tree in parsed_files:
        for stmt in tree.body:
            if isinstance(stmt, ast.TypeAlias):
                name = stmt.name.id
                if stmt.type_params:
                    raise ValueError(
                        f"Generic type alias is not supported: {name} ({file_path.name})"
                    )
            elif isinstance(stmt, ast.ClassDef) and stmt.name in known_typeddicts:
                name = stmt.name
                if stmt.type_params:
                    raise ValueError(
                        f"Generic TypedDict is not supported: {name} ({file_path.name})"
                    )
            else:
                continue
            if name in known_types:
                raise ValueError(f"Duplicate schema definition: {name!r} in {file_path.name}")
            known_types.add(name)
    return frozenset(known_types), known_typeddicts


def _classify_typeddict_bases(
    stmt: ast.ClassDef,
    known_typeddicts: frozenset[str],
) -> list[str]:
    """Return parent ``TypedDict`` names for a known ``TypedDict`` class, validating all bases."""
    parents: list[str] = []
    seen_parents: set[str] = set()
    for base in stmt.bases:
        if _is_typeddict_base(base):
            continue
        if isinstance(base, ast.Name) and base.id in known_typeddicts:
            if base.id == stmt.name:
                raise ValueError(f"TypedDict {stmt.name!r} cannot inherit from itself")
            if base.id in seen_parents:
                raise ValueError(f"Duplicate base class {base.id!r} on TypedDict {stmt.name}")
            seen_parents.add(base.id)
            parents.append(base.id)
            continue
        raise ValueError(f"Unsupported base class on TypedDict {stmt.name}: {ast.dump(base)}")
    return parents


def _parse_typeddict_total(stmt: ast.ClassDef) -> bool:
    """Parse ``total=...`` from a ``TypedDict`` class header, rejecting unsupported kwargs."""
    total = True
    for kw in stmt.keywords:
        if kw.arg != "total":
            raise ValueError(f"Unsupported TypedDict class keyword {kw.arg!r} on {stmt.name}")
        if not isinstance(kw.value, ast.Constant) or not isinstance(kw.value.value, bool):
            raise ValueError(
                f"TypedDict total= must be a boolean literal on {stmt.name}: {ast.dump(kw.value)}"
            )
        total = kw.value.value
    return total


def _is_ignored_typeddict_stmt(item: ast.stmt) -> bool:
    """Return True for valid non-field ``TypedDict`` body statements (docstring, ``pass``, ``...``)."""
    if isinstance(item, ast.Pass):
        return True
    return (
        isinstance(item, ast.Expr)
        and isinstance(item.value, ast.Constant)
        and (isinstance(item.value.value, str) or item.value.value is Ellipsis)
    )


def _render_typeddict(
    stmt: ast.ClassDef,
    *,
    parent_names: list[str],
    known_types: frozenset[str],
    known_typeddicts: frozenset[str],
) -> str:
    """Render a ``TypedDict`` class AST node as a TypeScript ``export interface`` block."""
    total = _parse_typeddict_total(stmt)
    extends = f" extends {', '.join(parent_names)}" if parent_names else ""
    lines = [f"export interface {stmt.name}{extends} {{"]
    seen_fields: set[str] = set()

    for item in stmt.body:
        if _is_ignored_typeddict_stmt(item):
            continue
        if (
            not isinstance(item, ast.AnnAssign)
            or not isinstance(item.target, ast.Name)
            or item.value is not None
        ):
            raise ValueError(f"Unsupported statement in TypedDict {stmt.name}: {ast.dump(item)}")
        field_name = item.target.id
        if field_name in seen_fields:
            raise ValueError(f"Duplicate field {field_name!r} in TypedDict {stmt.name}")
        seen_fields.add(field_name)

        inner, required_flag, is_readonly = _unwrap_qualifiers(
            item.annotation,
            allow_field_qualifiers=True,
        )
        if total:
            optional = "?" if required_flag is False else ""
        else:
            optional = "" if required_flag is True else "?"

        readonly_prefix = "readonly " if is_readonly else ""
        ts_type = _convert_annotation(
            inner,
            known_types=known_types,
            typeddict_names=known_typeddicts,
            allow_field_qualifiers=False,
        )
        lines.append(f"  {readonly_prefix}{field_name}{optional}: {ts_type};")

    lines.append("}")
    return "\n".join(lines)


def generate_ts_source(schemas_path: Path | None = None) -> str:
    """Parse ``frontend/schemas/`` modules and return deterministic TypeScript declarations."""
    resolved_path = SCHEMAS_PATH if schemas_path is None else schemas_path
    parsed_files: list[tuple[Path, ast.Module]] = [
        (file_path, ast.parse(file_path.read_text(encoding="utf-8"), filename=str(file_path)))
        for file_path in _iter_schema_files(resolved_path)
    ]
    known_types, known_typeddicts = _collect_schema_symbols(parsed_files)

    blocks: list[str] = [_HEADER.rstrip()]
    for _, tree in parsed_files:
        for stmt in tree.body:
            if isinstance(stmt, ast.TypeAlias):
                ts_type = _convert_annotation(
                    stmt.value,
                    known_types=known_types,
                    typeddict_names=known_typeddicts,
                    allow_field_qualifiers=False,
                )
                blocks.append(f"export type {stmt.name.id} = {ts_type};")
            elif isinstance(stmt, ast.ClassDef) and stmt.name in known_typeddicts:
                parent_names = _classify_typeddict_bases(stmt, known_typeddicts)
                blocks.append(
                    _render_typeddict(
                        stmt,
                        parent_names=parent_names,
                        known_types=known_types,
                        known_typeddicts=known_typeddicts,
                    )
                )

    return "\n\n".join(blocks) + "\n"


def main(argv: Sequence[str] | None = None) -> int:
    """Regenerate ``frontend/src/generated/ws_types.ts`` or verify sync with ``--check``."""
    return run_codegen_cli(
        argv=argv,
        description="Generate TypeScript WebSocket payload types from frontend/schemas/.",
        check_help="Check whether frontend/src/generated/ws_types.ts is in sync without writing.",
        output_path=OUTPUT_PATH,
        repo_root=REPO_ROOT,
        source_label="custom_components/kraut_control/frontend/schemas/",
        sync_command="make ws-types",
        render=generate_ts_source,
    )


if __name__ == "__main__":
    raise SystemExit(main())
