"""Comprehensive unit tests for ``tools/generate_ws_types.py``."""

from __future__ import annotations

import ast
import runpy
import sys
from pathlib import Path

import pytest

from tools import generate_ws_types as ws_gen


def _parse_expr(source: str) -> ast.expr:
    """Parse a single Python expression string into its AST node."""
    return ast.parse(source, mode="eval").body


def _write_schema(schemas_dir: Path, filename: str, content: str) -> Path:
    """Write a UTF-8 schema fixture module under ``schemas_dir``."""
    path = schemas_dir / filename
    path.write_text(content, encoding="utf-8")
    return path


def test_public_exports_and_real_schema_byte_parity() -> None:
    """Public API is explicit and real ``frontend/schemas/`` output matches ``ws_types.ts``."""
    assert ws_gen.__all__ == (
        "OUTPUT_PATH",
        "REPO_ROOT",
        "SCHEMAS_PATH",
        "SCHEMA_MODULES",
        "generate_ts_source",
        "main",
    )
    rendered = ws_gen.generate_ts_source()
    actual_bytes = ws_gen.OUTPUT_PATH.read_bytes()
    assert b"\r\n" not in actual_bytes
    assert actual_bytes == rendered.encode("utf-8")
    assert ws_gen.main(("--check",)) == 0


@pytest.mark.parametrize(
    ("expr", "expected"),
    [
        ("str", "string"),
        ("int", "number"),
        ("float", "number"),
        ("bool", "boolean"),
        ("None", "null"),
        ("Any", "unknown"),
        ("typing.Any", "unknown"),
        ("typing_extensions.Any", "unknown"),
        ("CustomPayload", "CustomPayload"),
    ],
)
def test_convert_primitives_any_and_custom_names(expr: str, expected: str) -> None:
    """Convert scalar primitives, qualified ``Any``, and valid named references."""
    assert ws_gen._convert_annotation(_parse_expr(expr)) == expected


def test_convert_bare_name_checks_known_types_when_provided() -> None:
    """Validate named references against ``known_types`` when supplied."""
    known = frozenset({"KnownPayload"})
    assert ws_gen._convert_annotation(_parse_expr("KnownPayload"), known_types=known) == (
        "KnownPayload"
    )
    with pytest.raises(ValueError, match="Unknown schema type reference: 'MissingPayload'"):
        ws_gen._convert_annotation(_parse_expr("MissingPayload"), known_types=known)


@pytest.mark.parametrize(
    "expr",
    [
        "list",
        "dict",
        "tuple",
        "set",
        "frozenset",
        "bytes",
        "bytearray",
        "complex",
        "object",
        "Sequence",
        "Mapping",
        "Literal",
        "Optional",
        "Union",
        "NotRequired",
        "Required",
        "ReadOnly",
        "Annotated",
        "TypedDict",
        "List",
        "Dict",
        "Tuple",
    ],
)
def test_convert_rejects_unsupported_bare_names(expr: str) -> None:
    """Reject unparameterized containers, qualifiers, and non-JSON builtins."""
    with pytest.raises(ValueError, match="Unsupported bare schema type annotation"):
        ws_gen._convert_annotation(_parse_expr(expr))


@pytest.mark.parametrize(
    "expr",
    [
        "other.Any",
        "datetime.datetime",
        "get_mod().Any",
        "42",
        "True",
        "3.14",
        "b'raw'",
        "...",
        "int + str",
        "Field(default=1)",
        "[int, str]",
        "set[str]",
        "frozenset[int]",
        "Callable[[int], str]",
        "collections.abc.Set[str]",
        "typing.list[str]",
        "typing.dict[str, int]",
        "typing.tuple[int, int]",
        "other.Sequence[str]",
        "other.Mapping[str, int]",
        "other.Literal['a']",
        "other.Union[str, int]",
        "other.Optional[str]",
        "other.NotRequired[str]",
        "collections.abc.NotRequired[str]",
        "get_typing().NotRequired[str]",
        "factory()[str]",
    ],
)
def test_convert_rejects_unsupported_ast_expressions(expr: str) -> None:
    """Fail loudly on unsupported attributes, constants, operators, and subscript targets."""
    with pytest.raises(ValueError, match="Unsupported schema annotation AST"):
        ws_gen._convert_annotation(_parse_expr(expr))


@pytest.mark.parametrize(
    ("expr", "expected"),
    [
        ("NotRequired[str]", "string"),
        ("typing.NotRequired[int]", "number"),
        ("typing_extensions.NotRequired[bool]", "boolean"),
        ("Required[str]", "string"),
        ("typing.Required[float]", "number"),
        ("typing_extensions.Required[str]", "string"),
        ("ReadOnly[str]", "string"),
        ("typing.ReadOnly[int]", "number"),
        ("typing_extensions.ReadOnly[bool]", "boolean"),
        ("Annotated[str, 'meta']", "string"),
        ("typing.Annotated[int, 'm1', 2]", "number"),
        ("typing_extensions.Annotated[bool, object()]", "boolean"),
        ("ReadOnly[NotRequired[str]]", "string"),
        ("NotRequired[ReadOnly[str]]", "string"),
        ("ReadOnly[Required[str]]", "string"),
        ("ReadOnly[ReadOnly[str]]", "string"),
        ("Annotated[ReadOnly[NotRequired[str | None]], 'doc']", "string | null"),
        ("typing.ReadOnly[typing.Annotated[typing_extensions.NotRequired[int], 'm']]", "number"),
        ("Annotated[Annotated[str, 'a'], 'b']", "string"),
        ("list[Annotated[str, 'item']]", "string[]"),
        ("dict[Annotated[str, 'k'], Annotated[int, 'v']]", "Record<string, number>"),
        ("Annotated[str, 'a'] | Annotated[int, 'b']", "string | number"),
        ("Optional[Annotated[str, 'a']]", "string | null"),
    ],
)
def test_convert_unwraps_qualifiers_and_annotated(expr: str, expected: str) -> None:
    """Unwrap ``NotRequired``, ``Required``, ``ReadOnly``, and ``Annotated`` wrappers."""
    assert ws_gen._convert_annotation(_parse_expr(expr)) == expected


def test_convert_handles_deep_qualifier_nesting_without_recursion_error() -> None:
    """Iterative qualifier unwrapping tolerates nesting beyond Python's recursion limit."""
    node: ast.expr = _parse_expr("NotRequired[int]")
    for idx in range(1200):
        if idx % 2 == 0:
            node = ast.Subscript(
                value=ast.Name(id="ReadOnly", ctx=ast.Load()),
                slice=node,
                ctx=ast.Load(),
            )
        else:
            node = ast.Subscript(
                value=ast.Name(id="Annotated", ctx=ast.Load()),
                slice=ast.Tuple(elts=[node, ast.Constant(value="meta")], ctx=ast.Load()),
                ctx=ast.Load(),
            )
    assert ws_gen._convert_annotation(node) == "number"


@pytest.mark.parametrize(
    ("expr", "pattern"),
    [
        ("Annotated[str]", "Malformed Annotated annotation"),
        ("Annotated[str,]", "Malformed Annotated annotation"),
        ("Annotated[()]", "Malformed Annotated annotation"),
        ("NotRequired[int, str]", "Malformed NotRequired annotation"),
        ("NotRequired[()]", "Malformed NotRequired annotation"),
        ("Required[int, str]", "Malformed Required annotation"),
        ("ReadOnly[int, str]", "Malformed ReadOnly annotation"),
        ("Required[NotRequired[str]]", "Nested or conflicting Required/NotRequired"),
        ("NotRequired[Required[str]]", "Nested or conflicting Required/NotRequired"),
        ("NotRequired[NotRequired[str]]", "Nested or conflicting Required/NotRequired"),
        ("Required[Required[str]]", "Nested or conflicting Required/NotRequired"),
        ("list[NotRequired[str]]", r"NotRequired\[\.\.\.\] is only valid on top-level"),
        ("list[ReadOnly[str]]", r"ReadOnly\[\.\.\.\] is only valid on top-level"),
        ("list[Required[str]]", r"Required\[\.\.\.\] is only valid on top-level"),
        ("NotRequired[str] | None", r"NotRequired\[\.\.\.\] is only valid on top-level"),
        ("Optional[NotRequired[str]]", r"NotRequired\[\.\.\.\] is only valid on top-level"),
        ("Annotated[ReadOnly[str] | None, 'm']", r"ReadOnly\[\.\.\.\] is only valid on top-level"),
    ],
)
def test_convert_rejects_malformed_or_misplaced_qualifiers(expr: str, pattern: str) -> None:
    """Reject malformed qualifier arity, conflicting requiredness, and nested field qualifiers."""
    with pytest.raises(ValueError, match=pattern):
        ws_gen._convert_annotation(_parse_expr(expr))


@pytest.mark.parametrize(
    ("expr", "expected"),
    [
        ("str | int", "string | number"),
        ("int | float", "number"),
        ("(str | int) | (int | bool | None)", "string | number | boolean | null"),
        ("Optional[str]", "string | null"),
        ("typing.Optional[int]", "number | null"),
        ("typing_extensions.Optional[str | None]", "string | null"),
        ("Union[str]", "string"),
        ("Union[str, int]", "string | number"),
        ("typing.Union[str, typing_extensions.Union[int, None]]", "string | number | null"),
        ("Union[int, float, str]", "number | string"),
        ("Literal['a', 'b'] | Literal['b', 'c'] | None", '"a" | "b" | "c" | null'),
        ("Literal['a | b'] | None", '"a | b" | null'),
        ("Optional[Literal['x', None]]", '"x" | null'),
    ],
)
def test_convert_unions_and_optionals_flatten_and_deduplicate(expr: str, expected: str) -> None:
    """Flatten nested unions/optionals and deduplicate identical TS arms in first-seen order."""
    assert ws_gen._convert_annotation(_parse_expr(expr)) == expected


@pytest.mark.parametrize(
    ("expr", "pattern"),
    [
        ("Optional[str, int]", "Malformed Optional annotation"),
        ("Optional[()]", "Malformed Optional annotation"),
        ("Union[()]", r"Union\[\.\.\.\] requires at least one argument"),
    ],
)
def test_convert_rejects_malformed_union_and_optional(expr: str, pattern: str) -> None:
    """Reject empty ``Union`` and multi-arg/empty ``Optional`` annotations."""
    with pytest.raises(ValueError, match=pattern):
        ws_gen._convert_annotation(_parse_expr(expr))


@pytest.mark.parametrize(
    ("expr", "expected"),
    [
        ("Literal['a']", '"a"'),
        ("Literal['a', 'b', 'a']", '"a" | "b"'),
        ("typing.Literal['x', 'y']", '"x" | "y"'),
        ("typing_extensions.Literal['z']", '"z"'),
        ("Literal[0, False, 1, True, None]", "0 | false | 1 | true | null"),
        ("Literal[-1, +2, 0]", "-1 | 2 | 0"),
        ("Literal['a', Literal['b', 'a'], typing.Literal['c']]", '"a" | "b" | "c"'),
    ],
)
def test_convert_literals_including_signed_ints_bools_and_nesting(expr: str, expected: str) -> None:
    """Convert valid PEP 586 literals without colliding bools and ints."""
    assert ws_gen._convert_annotation(_parse_expr(expr)) == expected


@pytest.mark.parametrize(
    ("expr", "pattern"),
    [
        ("Literal[()]", r"Literal\[\.\.\.\] requires at least one argument"),
        ("Literal[1.5]", "Unsupported Literal constant"),
        ("Literal[b'bytes']", "Unsupported Literal constant"),
        ("Literal[...]", "Unsupported Literal constant"),
        ("Literal[-True]", "Unsupported Literal element"),
        ("Literal[+False]", "Unsupported Literal element"),
        ("Literal[-'x']", "Unsupported Literal element"),
        ("Literal[str]", "Unsupported Literal element"),
        ("Literal[list[str]]", "Unsupported Literal element"),
        ("Literal[Annotated['a', 'm']]", "Unsupported Literal element"),
        ("Literal[foo.Literal['a']]", "Unsupported Literal element"),
        ("Literal[get_lit()['a']]", "Unsupported Literal element"),
    ],
)
def test_convert_rejects_invalid_literals(expr: str, pattern: str) -> None:
    """Reject empty, non-JSON, float, bytes, type-name, and non-literal ``Literal`` arguments."""
    with pytest.raises(ValueError, match=pattern):
        ws_gen._convert_annotation(_parse_expr(expr))


@pytest.mark.parametrize(
    ("expr", "expected"),
    [
        ("list[str]", "string[]"),
        ("typing.List[int]", "number[]"),
        ("typing_extensions.List[bool]", "boolean[]"),
        ("list[list[str]]", "string[][]"),
        ("list[str | int]", "Array<string | number>"),
        ("list[tuple[str, str]]", "Array<readonly [string, string]>"),
        ("list[dict[str, int]]", "Array<Record<string, number>>"),
        ("list[Literal[-1]]", "Array<-1>"),
        ("list[Literal['a | b']]", 'Array<"a | b">'),
        ("Sequence[str]", "readonly string[]"),
        ("collections.abc.Sequence[int]", "readonly number[]"),
        ("typing.Sequence[str | int]", "ReadonlyArray<string | number>"),
        ("typing_extensions.Sequence[Literal[-1]]", "ReadonlyArray<-1>"),
        ("Sequence[Sequence[str]]", "ReadonlyArray<readonly string[]>"),
        ("list[Sequence[str]]", "Array<readonly string[]>"),
        ("dict[str, int]", "Record<string, number>"),
        ("typing.Dict[int, str]", "Record<number, string>"),
        ("typing_extensions.Dict[str | int, bool]", "Record<string | number, boolean>"),
        ("dict[Literal['a', 'b'], int]", 'Record<"a" | "b", number>'),
        ("dict[Literal['null'], int]", 'Record<"null", number>'),
        ("dict[Literal[1, -2], str]", "Record<1 | -2, string>"),
        ("Mapping[str, int]", "Readonly<Record<string, number>>"),
        ("collections.abc.Mapping[str, str | None]", "Readonly<Record<string, string | null>>"),
        ("typing.Mapping[str, int]", "Readonly<Record<string, number>>"),
        ("tuple[float, float]", "readonly [number, number]"),
        ("typing.Tuple[str]", "readonly [string]"),
        ("typing_extensions.Tuple[()]", "readonly []"),
        ("tuple[int, ...]", "readonly number[]"),
        ("tuple[str | int, ...]", "ReadonlyArray<string | number>"),
    ],
)
def test_convert_sequences_mappings_and_tuples(expr: str, expected: str) -> None:
    """Convert ``list``, ``Sequence``, ``dict``, ``Mapping``, and fixed/variadic ``tuple``."""
    assert ws_gen._convert_annotation(_parse_expr(expr)) == expected


@pytest.mark.parametrize(
    ("expr", "pattern"),
    [
        ("list[str, int]", "Sequence annotation expects a single type argument"),
        ("list[()]", "Sequence annotation expects a single type argument"),
        ("Sequence[str, int]", "Sequence annotation expects a single type argument"),
        ("dict[str]", "Mapping annotation expects exactly two type arguments"),
        ("dict[str, int, bool]", "Mapping annotation expects exactly two type arguments"),
        ("Mapping[str]", "Mapping annotation expects exactly two type arguments"),
        ("dict[bool, str]", "Unsupported TypeScript Record key type"),
        ("dict[None, str]", "Unsupported TypeScript Record key type"),
        ("dict[str | None, str]", "Unsupported TypeScript Record key type"),
        ("dict[Any, str]", "Unsupported TypeScript Record key type"),
        ("dict[Literal[True], str]", "Unsupported TypeScript Record key type"),
        ("dict[Literal[None], str]", "Unsupported TypeScript Record key type"),
        ("dict[list[str], str]", "Unsupported TypeScript Record key type"),
        ("dict[list[str | int], str]", "Unsupported TypeScript Record key type"),
        ("dict[Sequence[str], str]", "Unsupported TypeScript Record key type"),
        ("dict[Sequence[str | int], str]", "Unsupported TypeScript Record key type"),
        ("dict[dict[str, str], str]", "Unsupported TypeScript Record key type"),
        ("dict[Mapping[str, str], str]", "Unsupported TypeScript Record key type"),
        ("dict[tuple[str, str], str]", "Unsupported TypeScript Record key type"),
        ("tuple[...]", "Unsupported variadic tuple annotation"),
        ("tuple[..., ...]", "Unsupported variadic tuple annotation"),
        ("tuple[int, str, ...]", "Unsupported variadic tuple annotation"),
        ("tuple[..., int]", "Unsupported variadic tuple annotation"),
    ],
)
def test_convert_rejects_malformed_containers_and_invalid_record_keys(
    expr: str, pattern: str
) -> None:
    """Reject wrong container arities, invalid variadic tuples, and non-PropertyKey dict keys."""
    with pytest.raises(ValueError, match=pattern):
        ws_gen._convert_annotation(_parse_expr(expr))


@pytest.mark.parametrize(
    ("expr", "expected"),
    [
        ("'ChildPayload'", "ChildPayload"),
        ("'ChildPayload | None'", "ChildPayload | null"),
        ("list['ChildPayload']", "ChildPayload[]"),
        ("Optional['ChildPayload']", "ChildPayload | null"),
        ("NotRequired['ChildPayload | None']", "ChildPayload | null"),
        ("\"Literal['a', 'b']\"", '"a" | "b"'),
        ("'None'", "null"),
    ],
)
def test_convert_resolves_pep484_string_forward_references(expr: str, expected: str) -> None:
    """Parse and convert valid PEP 484 string forward references cleanly."""
    known = frozenset({"ChildPayload"})
    assert ws_gen._convert_annotation(_parse_expr(expr), known_types=known) == expected


@pytest.mark.parametrize(
    ("expr", "pattern"),
    [
        ("''", "Empty forward reference annotation"),
        ("'   '", "Empty forward reference annotation"),
        ("'x = 1'", "Invalid forward reference annotation"),
        ("'\"Nested\"'", "Unsupported schema annotation AST"),
        ("\"list['Nested']\"", "Unsupported schema annotation AST"),
        ("'NotRequired[str]'", r"NotRequired\[\.\.\.\] is only valid on top-level"),
        ("'42'", "Unsupported schema annotation AST"),
        ("'UnknownType'", "Unknown schema type reference: 'UnknownType'"),
    ],
)
def test_convert_rejects_invalid_forward_references(expr: str, pattern: str) -> None:
    """Reject empty, syntactically invalid, nested-string, qualifier, and unknown forward refs."""
    known = frozenset({"KnownType"})
    with pytest.raises(ValueError, match=pattern):
        ws_gen._convert_annotation(_parse_expr(expr), known_types=known)


def test_generate_ts_source_handles_missing_and_empty_schema_dirs(tmp_path: Path) -> None:
    """Missing or non-directory paths fail loudly; empty existing directories emit header only."""
    missing = tmp_path / "does_not_exist"
    with pytest.raises(FileNotFoundError, match="Schema directory does not exist"):
        ws_gen.generate_ts_source(missing)

    regular_file = tmp_path / "not_a_dir.py"
    regular_file.write_text("", encoding="utf-8")
    with pytest.raises(FileNotFoundError, match="Schema directory does not exist"):
        ws_gen.generate_ts_source(regular_file)

    empty_dir = tmp_path / "empty_schemas"
    empty_dir.mkdir()
    (empty_dir / "__init__.py").write_text("type Ignored = str\n", encoding="utf-8")
    (empty_dir / "nested.py").mkdir()
    result = ws_gen.generate_ts_source(empty_dir)
    assert result.startswith("/**\n * AUTO-GENERATED")
    assert result.endswith("\n")
    assert "Ignored" not in result


def test_generate_ts_source_ordering_inheritance_total_false_and_future_annotations(
    tmp_path: Path,
) -> None:
    """Verify deterministic ordering, ``from __future__ import annotations``, inheritance, and ``total=False``."""
    _write_schema(
        tmp_path,
        "z_extra.py",
        """from __future__ import annotations
import typing
import typing_extensions
from collections.abc import Mapping, Sequence
from typing import Annotated, Literal, NotRequired, ReadOnly, Required, TypedDict

CONSTANT_IGNORED = 42


class HelperIgnored:
    x: int


class OtherTypedDictIgnored(other_pkg.TypedDict):
    x: int


class GrandChild(Child, total=False):
    \"\"\"Transitive subclass declared before its parent.\"\"\"
    req_field: ReadOnly[Required[str]]
    opt_field: int
    explicit_opt: NotRequired[bool]


class Child(Base):
    ...
    pass
    tags: Sequence[str]
    meta: Mapping[str, int]


class Base(typing.TypedDict, total=True):
    \"\"\"Root interface.\"\"\"
    id: str
    forward: "GrandChild | None"
    future_ref: Child | None
    qualified_opt: typing_extensions.ReadOnly[typing.NotRequired[Annotated[str, "doc"]]]


class ExplicitMulti(Base, typing_extensions.TypedDict):
    code: Literal[-1, 0, 1]


class EmptyPayload(TypedDict):
    pass
""",
    )
    _write_schema(
        tmp_path,
        "a_extra.py",
        """from typing import Annotated, Literal

type Mode = Annotated[Literal["fast", "slow"], "doc"]
""",
    )
    _write_schema(
        tmp_path,
        "common.py",
        """type CommonId = str
""",
    )

    ts = ws_gen.generate_ts_source(tmp_path)

    # Ordering: known SCHEMA_MODULES ("common.py") first, then extras alphabetically ("a_extra.py", "z_extra.py").
    pos_common = ts.index("export type CommonId = string;")
    pos_a = ts.index('export type Mode = "fast" | "slow";')
    pos_z = ts.index("export interface GrandChild extends Child {")
    assert pos_common < pos_a < pos_z

    assert "HelperIgnored" not in ts
    assert "OtherTypedDictIgnored" not in ts
    assert "CONSTANT_IGNORED" not in ts

    assert (
        "export interface GrandChild extends Child {\n"
        "  readonly req_field: string;\n"
        "  opt_field?: number;\n"
        "  explicit_opt?: boolean;\n"
        "}"
    ) in ts
    assert (
        "export interface Child extends Base {\n"
        "  tags: readonly string[];\n"
        "  meta: Readonly<Record<string, number>>;\n"
        "}"
    ) in ts
    assert (
        "export interface Base {\n"
        "  id: string;\n"
        "  forward: GrandChild | null;\n"
        "  future_ref: Child | null;\n"
        "  readonly qualified_opt?: string;\n"
        "}"
    ) in ts
    assert "export interface ExplicitMulti extends Base {\n  code: -1 | 0 | 1;\n}" in ts
    assert "export interface EmptyPayload {\n}" in ts


@pytest.mark.parametrize(
    ("schema_code", "pattern"),
    [
        (
            "type Box[T] = list[T]\n",
            "Generic type alias is not supported: Box",
        ),
        (
            "from typing import TypedDict\nclass Box[T](TypedDict):\n    x: T\n",
            "Generic TypedDict is not supported: Box",
        ),
        (
            "type Dup = str\ntype Dup = int\n",
            "Duplicate schema definition: 'Dup'",
        ),
        (
            "from typing import TypedDict\nclass A(TypedDict):\n    x: str\ntype A = str\n",
            "Duplicate schema definition: 'A'",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict, UnknownBase):\n    x: str\n",
            "Unsupported base class on TypedDict Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict, pkg.Base):\n    x: str\n",
            "Unsupported base class on TypedDict Bad",
        ),
        (
            "from typing import TypedDict\nclass Loop(Loop, TypedDict):\n    x: str\n",
            "TypedDict 'Loop' cannot inherit from itself",
        ),
        (
            "from typing import TypedDict\n"
            "class Base(TypedDict):\n    a: str\n"
            "class Dup(Base, Base):\n    b: int\n",
            "Duplicate base class 'Base' on TypedDict Dup",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict, closed=True):\n    x: str\n",
            "Unsupported TypedDict class keyword 'closed' on Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict, **kw):\n    x: str\n",
            "Unsupported TypedDict class keyword None on Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict, total=1):\n    x: str\n",
            r"TypedDict total= must be a boolean literal on Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict, total=flag):\n    x: str\n",
            r"TypedDict total= must be a boolean literal on Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict):\n    x: str = 'default'\n",
            "Unsupported statement in TypedDict Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict):\n    def m(self): pass\n",
            "Unsupported statement in TypedDict Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict):\n    a.b: int\n",
            "Unsupported statement in TypedDict Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict):\n    123\n",
            "Unsupported statement in TypedDict Bad",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict):\n    x: str\n    x: int\n",
            "Duplicate field 'x' in TypedDict Bad",
        ),
        (
            "from typing import NotRequired\ntype Bad = NotRequired[str]\n",
            r"NotRequired\[\.\.\.\] is only valid on top-level",
        ),
        (
            "from typing import TypedDict\nclass Bad(TypedDict):\n    x: MissingRef\n",
            "Unknown schema type reference: 'MissingRef'",
        ),
        (
            "from typing import TypedDict\n"
            "class KeyObj(TypedDict):\n    id: str\n"
            "class Bad(TypedDict):\n    m: dict[KeyObj, int]\n",
            "Unsupported TypeScript Record key type\\(s\\): KeyObj",
        ),
    ],
)
def test_generate_ts_source_rejects_invalid_schema_constructs(
    tmp_path: Path,
    schema_code: str,
    pattern: str,
) -> None:
    """Fail loudly on generic, duplicate, malformed, or unresolved schema definitions."""
    _write_schema(tmp_path, "sample.py", schema_code)
    with pytest.raises(ValueError, match=pattern):
        ws_gen.generate_ts_source(tmp_path)


def test_main_uses_current_schemas_path_and_returns_clean_exit_codes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``main`` resolves ``SCHEMAS_PATH`` dynamically and returns clean CLI exit codes."""
    schemas_dir = tmp_path / "schemas"
    schemas_dir.mkdir()
    _write_schema(
        schemas_dir,
        "demo.py",
        "from typing import TypedDict\n\nclass Demo(TypedDict):\n    ok: bool\n",
    )
    out_file = tmp_path / "generated" / "ws_types.ts"

    monkeypatch.setattr(ws_gen, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(ws_gen, "SCHEMAS_PATH", schemas_dir)
    monkeypatch.setattr(ws_gen, "OUTPUT_PATH", out_file)

    assert ws_gen.main(["--check"]) == 1
    assert "is missing" in capsys.readouterr().out

    assert ws_gen.main(()) == 0
    assert "Generated generated/ws_types.ts" in capsys.readouterr().out
    assert "export interface Demo {\n  ok: boolean;\n}" in out_file.read_text(encoding="utf-8")

    assert ws_gen.main(("--check",)) == 0
    assert "OK: generated/ws_types.ts is in sync" in capsys.readouterr().out

    with pytest.raises(SystemExit) as exc_info:
        ws_gen.main(["--invalid-flag"])
    assert exc_info.value.code == 2


def test_generate_ts_source_emits_readonly_for_pep705_fields(tmp_path: Path) -> None:
    """PEP 705 ``ReadOnly[T]`` emits TypeScript ``readonly`` properties across total/optional forms."""
    _write_schema(
        tmp_path,
        "ro.py",
        """from typing import Annotated, NotRequired, ReadOnly, Required, TypedDict

class ImmutableTotal(TypedDict):
    name: ReadOnly[str]
    opt_after: ReadOnly[NotRequired[int]]
    opt_before: NotRequired[ReadOnly[bool]]
    annotated: Annotated[ReadOnly[str | None], "doc"]


class ImmutablePartial(TypedDict, total=False):
    maybe_ro: ReadOnly[str]
    must_ro: ReadOnly[Required[int]]
""",
    )
    ts = ws_gen.generate_ts_source(tmp_path)
    assert (
        "export interface ImmutableTotal {\n"
        "  readonly name: string;\n"
        "  readonly opt_after?: number;\n"
        "  readonly opt_before?: boolean;\n"
        "  readonly annotated: string | null;\n"
        "}"
    ) in ts
    assert (
        "export interface ImmutablePartial {\n"
        "  readonly maybe_ro?: string;\n"
        "  readonly must_ro: number;\n"
        "}"
    ) in ts


def test_script_entrypoint_bootstraps_sys_path_and_exits_zero(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Running the script directly bootstraps ``REPO_ROOT`` on ``sys.path`` and exits 0."""
    script_path = Path(ws_gen.__file__).resolve()
    repo_root_str = str(ws_gen.REPO_ROOT)
    trimmed_sys_path = [entry for entry in sys.path if entry != repo_root_str]

    monkeypatch.setattr(sys, "path", trimmed_sys_path)
    monkeypatch.setattr(sys, "argv", [str(script_path), "--check"])

    with pytest.raises(SystemExit) as exc_info:
        runpy.run_path(str(script_path), run_name="__main__")

    assert exc_info.value.code == 0
    assert repo_root_str in sys.path
    assert "OK: frontend/src/generated/ws_types.ts is in sync" in capsys.readouterr().out
