"""Facade completeness, canonical import, DAG, and parity tests for ``frontend.schemas``."""

from __future__ import annotations

import ast
import importlib
import re
import typing
from pathlib import Path
from typing import Final

from custom_components.kraut_control.frontend import schemas as ws_schemas
from tools.generate_ws_types import OUTPUT_PATH, SCHEMA_MODULES, SCHEMAS_PATH

_INIT_PATH: Final = SCHEMAS_PATH / "__init__.py"
_SUBMODULE_PKG: Final = "custom_components.kraut_control.frontend.schemas"
_TS_EXPORT_RE: Final = re.compile(r"^export\s+(type|interface)\s+([A-Za-z_][A-Za-z0-9_]*)\b")
_NATORD_SPLIT_RE: Final = re.compile(r"(\d+)")


def _ruff_all_sort_key(name: str) -> tuple[int, tuple[tuple[int, int, str], ...]]:
    """Match ruff RUF022 ordering: CONSTANT_CASE, CamelCase, then snake_case."""
    if len(name) > 1 and name.isupper():
        group = 0
    elif name[0].isupper():
        group = 1
    else:
        group = 2
    parts = tuple(
        (0, int(part), "") if part.isdigit() else (1, 0, part)
        for part in _NATORD_SPLIT_RE.split(name)
        if part
    )
    return (group, parts)


def _iter_submodule_paths() -> list[Path]:
    """Return sorted schema submodule paths excluding ``__init__.py``."""
    return sorted(p for p in SCHEMAS_PATH.glob("*.py") if p.name != "__init__.py")


def _collect_submodule_definitions() -> dict[str, tuple[str, str]]:
    """Map every declared schema symbol to ``(submodule_stem, kind)`` across all submodules."""
    definitions: dict[str, tuple[str, str]] = {}
    for path in _iter_submodule_paths():
        stem = path.stem
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for stmt in tree.body:
            name, kind = _classify_submodule_stmt(stmt, path.name)
            if name is None or kind is None:
                continue
            assert name not in definitions, (
                f"Duplicate schema symbol {name!r} in {stem}.py and {definitions[name][0]}.py"
            )
            definitions[name] = (stem, kind)
    return definitions


def _classify_submodule_stmt(stmt: ast.stmt, filename: str) -> tuple[str | None, str | None]:
    """Classify one top-level submodule AST statement as a schema type alias or TypedDict."""
    if isinstance(stmt, (ast.ImportFrom, ast.Expr)):
        return None, None
    if isinstance(stmt, ast.TypeAlias) and isinstance(stmt.name, ast.Name):
        return stmt.name.id, "type"
    if isinstance(stmt, ast.ClassDef):
        bases = [b.id for b in stmt.bases if isinstance(b, ast.Name)]
        assert "TypedDict" in bases, f"Non-TypedDict class {stmt.name!r} in {filename}"
        return stmt.name, "typeddict"
    raise AssertionError(f"Unexpected top-level statement {type(stmt).__name__} in {filename}")


def _parse_init_reexports() -> dict[str, str]:
    """Map each symbol imported in ``frontend/schemas/__init__.py`` to its source submodule."""
    tree = ast.parse(_INIT_PATH.read_text(encoding="utf-8"), filename=str(_INIT_PATH))
    imported_from: dict[str, str] = {}
    for stmt in tree.body:
        if not isinstance(stmt, ast.ImportFrom):
            continue
        assert stmt.level == 1 and stmt.module is not None, (
            f"Expected relative submodule import in __init__.py (line {stmt.lineno})"
        )
        for alias in stmt.names:
            assert alias.asname is None, (
                f"Unexpected aliased re-export {alias.name} as {alias.asname} in __init__.py"
            )
            assert alias.name not in imported_from, (
                f"Duplicate import of {alias.name!r} in __init__.py"
            )
            imported_from[alias.name] = stmt.module
    return imported_from


def _parse_ts_exports(ts_source: str) -> tuple[list[str], list[str]]:
    """Return ``(type_names, interface_names)`` exported by ``ws_types.ts``."""
    ts_types: list[str] = []
    ts_interfaces: list[str] = []
    for line in ts_source.splitlines():
        match = _TS_EXPORT_RE.match(line)
        if not match:
            continue
        kind, name = match.group(1), match.group(2)
        if kind == "type":
            ts_types.append(name)
        else:
            ts_interfaces.append(name)
    return ts_types, ts_interfaces


def _collect_submodule_deps(paths: list[Path]) -> dict[str, set[str]]:
    """Build the inter-submodule dependency graph and enforce pure stdlib-only imports."""
    deps: dict[str, set[str]] = {}
    for path in paths:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        mod_deps: set[str] = set()
        for node in ast.walk(tree):
            _assert_pure_schema_import(node, path.name)
            if isinstance(node, ast.ImportFrom) and node.level > 0:
                assert node.level == 1 and node.module is not None, (
                    f"{path.name} must not import from schemas.__init__ or parent packages "
                    f"(line {node.lineno})"
                )
                mod_deps.add(node.module)
        deps[path.stem] = mod_deps
    return deps


def _assert_pure_schema_import(node: ast.AST, filename: str) -> None:
    """Reject Home Assistant or asyncio imports inside ``frontend/schemas/``."""
    if isinstance(node, ast.Import):
        for alias in node.names:
            assert not alias.name.startswith(("homeassistant", "asyncio")), (
                f"{filename} must stay HA- and asyncio-free (found {alias.name})"
            )
    elif isinstance(node, ast.ImportFrom) and node.module:
        assert not node.module.startswith(("homeassistant", "asyncio")), (
            f"{filename} must stay HA- and asyncio-free (found {node.module})"
        )


def test_schemas_facade_exports_every_submodule_definition_canonically() -> None:
    """``frontend.schemas`` canonically re-exports every submodule symbol in RUF022 order."""
    submod_paths = _iter_submodule_paths()
    assert {p.name for p in submod_paths} == set(SCHEMA_MODULES)

    definitions = _collect_submodule_definitions()
    assert definitions

    imported_from = _parse_init_reexports()
    assert set(imported_from) == set(definitions), (
        f"__init__.py imports drift from submodules: "
        f"missing={sorted(set(definitions) - set(imported_from))}, "
        f"extra={sorted(set(imported_from) - set(definitions))}"
    )

    for symbol, (canonical_mod, _) in definitions.items():
        assert imported_from[symbol] == canonical_mod, (
            f"{symbol!r} imported from .{imported_from[symbol]} instead of canonical "
            f".{canonical_mod}"
        )

    exported = ws_schemas.__all__
    assert len(exported) == len(set(exported)), "Duplicate names in frontend.schemas.__all__"
    assert all(not name.startswith("_") for name in exported), (
        "Private symbols must not appear in frontend.schemas.__all__"
    )
    assert set(exported) == set(definitions)
    assert exported == sorted(exported, key=_ruff_all_sort_key), (
        "frontend.schemas.__all__ must stay sorted in RUF022 order"
    )

    submod_names = {p.stem for p in submod_paths}
    leaked = [
        name
        for name in vars(ws_schemas)
        if not name.startswith("__") and name not in set(exported) and name not in submod_names
    ]
    assert not leaked, f"Unexpected non-__all__ attributes on frontend.schemas: {leaked}"

    loaded_submods = {
        stem: importlib.import_module(f"{_SUBMODULE_PKG}.{stem}") for stem in submod_names
    }
    for symbol, (canonical_mod, _) in definitions.items():
        assert getattr(ws_schemas, symbol) is getattr(loaded_submods[canonical_mod], symbol)


def test_schemas_facade_matches_ws_types_and_resolves_all_runtime_annotations() -> None:
    """Every exported TypedDict and type alias resolves at runtime and matches ``ws_types.ts``."""
    ts_types, ts_interfaces = _parse_ts_exports(OUTPUT_PATH.read_text(encoding="utf-8"))
    assert len(ts_types) == len(set(ts_types)), "Duplicate export type names in ws_types.ts"
    assert len(ts_interfaces) == len(set(ts_interfaces)), (
        "Duplicate export interface names in ws_types.ts"
    )

    runtime_aliases: set[str] = set()
    runtime_typeddicts: set[str] = set()
    for name in ws_schemas.__all__:
        obj = getattr(ws_schemas, name)
        if typing.is_typeddict(obj):
            hints = typing.get_type_hints(obj, include_extras=True)
            assert hints, f"Expected resolved annotations on TypedDict {name}"
            runtime_typeddicts.add(name)
        elif isinstance(obj, typing.TypeAliasType):
            assert obj.__value__ is not None, f"Expected non-None value for type alias {name}"
            runtime_aliases.add(name)
        else:
            raise AssertionError(f"Unexpected export kind for {name!r}: {type(obj).__name__}")

    assert runtime_aliases == set(ts_types)
    assert runtime_typeddicts == set(ts_interfaces)
    assert runtime_aliases | runtime_typeddicts == set(ws_schemas.__all__)


def test_schema_submodules_form_pure_acyclic_dag_matching_codegen_order() -> None:
    """Submodules stay pure/acyclic and ``SCHEMA_MODULES`` follows topological order."""
    init_tree = ast.parse(_INIT_PATH.read_text(encoding="utf-8"), filename=str(_INIT_PATH))
    for node in ast.walk(init_tree):
        _assert_pure_schema_import(node, _INIT_PATH.name)

    deps = _collect_submodule_deps(_iter_submodule_paths())

    # Topological order check also guarantees the dependency graph is strictly acyclic.
    order_index = {filename.removesuffix(".py"): idx for idx, filename in enumerate(SCHEMA_MODULES)}
    for module, module_deps in deps.items():
        for dep in module_deps:
            assert dep in order_index, f"Unknown schema dependency {dep!r} in {module}.py"
            assert order_index[dep] < order_index[module], (
                f"Cycle or topological inversion in SCHEMA_MODULES: {module}.py imports .{dep}"
            )
