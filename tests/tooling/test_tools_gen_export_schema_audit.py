"""Unit tests for the Draft 2020-12 export schema generator ``tools/generate_export_schema.py``."""

from __future__ import annotations

import ast
import json
import runpy
import sys
from pathlib import Path
from typing import cast

import pytest

from tools import generate_export_schema as schema_gen
from tools._codegen import is_not_required
from tools.generate_export_schema import (
    OUTPUT_PATH,
    SCHEMA_DRAFT_URL,
    SCHEMA_ID_URL,
    JsonObject,
    generate_schema_dict,
    generate_schema_json,
    main,
)


def _parse_expr(source: str) -> ast.expr:
    """Parse a single Python expression string into its AST node."""
    return ast.parse(source, mode="eval").body


def _write_schema_module(tmp_path: Path, source: str, name: str = "sample_schema.py") -> Path:
    """Write a synthetic Python schema module to ``tmp_path`` and return its path."""
    path = tmp_path / name
    path.write_text(source, encoding="utf-8")
    return path


def test_public_exports_and_no_any_in_generator_source() -> None:
    """Generator exports its documented public API and uses zero ``Any`` annotations."""
    expected_exports = (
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
    assert schema_gen.__all__ == expected_exports

    source = Path(schema_gen.__file__).read_text(encoding="utf-8")
    tree = ast.parse(source, filename=schema_gen.__file__)
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == "typing":
            imported = {alias.name for alias in node.names}
            assert "Any" not in imported
        if isinstance(node, ast.Name):
            assert node.id != "Any"


def test_real_schema_generation_is_deterministic_and_matches_committed_file() -> None:
    """Repeated generation is byte-identical and matches the committed JSON Schema file."""
    first = generate_schema_json()
    second = generate_schema_json()
    assert first == second
    assert first.endswith("\n")
    assert first == OUTPUT_PATH.read_text(encoding="utf-8")


def test_real_schema_constrains_user_photos_attached_non_negative() -> None:
    """Generated schema enforces ``minimum: 0`` for ``ExportAiJournalMetadata.user_photos_attached``."""
    schema = generate_schema_dict()
    defs = cast(JsonObject, schema["$defs"])

    ai_meta = cast(JsonObject, defs["ExportAiJournalMetadata"])
    ai_meta_props = cast(JsonObject, ai_meta["properties"])
    assert ai_meta_props["user_photos_attached"] == {"type": "integer", "minimum": 0}

    journal_entry = cast(JsonObject, defs["ExportJournalEntry"])
    journal_props = cast(JsonObject, journal_entry["properties"])
    assert journal_props["ai_metadata"] == {
        "anyOf": [{"$ref": "#/$defs/ExportAiJournalMetadata"}, {"type": "null"}]
    }


@pytest.mark.parametrize(
    ("annotation", "expected_schema"),
    [
        ("NotRequired[str]", {"type": "string"}),
        ("NotRequired[str | None]", {"type": ["string", "null"]}),
        (
            "NotRequired[list[dict[str, int]]]",
            {
                "type": "array",
                "items": {"type": "object", "additionalProperties": {"type": "integer"}},
            },
        ),
        ("typing.NotRequired[str]", {"type": "string"}),
        ("typing_extensions.NotRequired[int]", {"type": "integer"}),
        ("pkg.sub.typing.NotRequired[bool]", {"type": "boolean"}),
        ("ReadOnly[NotRequired[str]]", {"type": "string"}),
        ("typing.ReadOnly[typing.NotRequired[str]]", {"type": "string"}),
        ("NotRequired[ReadOnly[str]]", {"type": "string"}),
        ("Annotated[NotRequired[str], 'meta']", {"type": "string"}),
        ("typing.Annotated[typing.NotRequired[str], 'meta', 1]", {"type": "string"}),
        ("Annotated[ReadOnly[NotRequired[str]], 'meta']", {"type": "string"}),
        ("ReadOnly[Annotated[NotRequired[str], 'meta']]", {"type": "string"}),
        ("Annotated[Annotated[ReadOnly[NotRequired[str]], 'm1'], 'm2']", {"type": "string"}),
        ("NotRequired[Annotated[str, 'meta']]", {"type": "string"}),
        (
            "typing.ReadOnly[typing.Annotated[typing_extensions.NotRequired[typing.Optional[str]], 'm']]",
            {"type": ["string", "null"]},
        ),
    ],
)
def test_optional_qualifier_unwrapping_matches_is_not_required(
    annotation: str,
    expected_schema: JsonObject,
) -> None:
    """Every ``is_not_required``-positive wrapper unwraps cleanly to the inner JSON Schema."""
    expr = _parse_expr(annotation)
    assert is_not_required(expr) is True
    assert schema_gen._annotation_to_schema(expr, known_defs=set()) == expected_schema


@pytest.mark.parametrize(
    ("annotation", "expected_schema"),
    [
        ("str", {"type": "string"}),
        ("ReadOnly[str]", {"type": "string"}),
        ("typing.ReadOnly[int]", {"type": "integer"}),
        ("Annotated[str, 'meta']", {"type": "string"}),
        ("Annotated[str, NotRequired[int]]", {"type": "string"}),
        ("Annotated[ReadOnly[str], 'meta']", {"type": "string"}),
        ("Required[str]", {"type": "string"}),
        ("typing.Required[float]", {"type": "number"}),
        ("ReadOnly[Required[str]]", {"type": "string"}),
        ("Annotated[ReadOnly[Required[bool]], 'meta']", {"type": "boolean"}),
    ],
)
def test_required_qualifier_unwrapping_matches_is_not_required(
    annotation: str,
    expected_schema: JsonObject,
) -> None:
    """Non-optional wrappers keep ``is_not_required == False`` and unwrap to the inner schema."""
    expr = _parse_expr(annotation)
    assert is_not_required(expr) is False
    assert schema_gen._annotation_to_schema(expr, known_defs=set()) == expected_schema


@pytest.mark.parametrize(
    "annotation",
    [
        "NotRequired",
        "typing.NotRequired",
        "Required[NotRequired[str]]",
        "NotRequired[Required[str]]",
        "NotRequired[NotRequired[str]]",
        "Required[Required[str]]",
        "list[NotRequired[str]]",
        "dict[str, NotRequired[int]]",
        "Optional[NotRequired[str]]",
        "Union[NotRequired[str], None]",
        "NotRequired[str] | None",
        "Annotated[NotRequired[str], 'meta'] | None",
        "'NotRequired[str]'",
        "NotRequired[int, str]",
        "NotRequired[()]",
        "NotRequired[int,]",
        "Required[int, str]",
        "ReadOnly[NotRequired[str], 'extra']",
        "Annotated[NotRequired[str]]",
        "Annotated[NotRequired[str],]",
        "Annotated[()]",
        "get_typing().NotRequired[str]",
        "factory()[str]",
    ],
)
def test_malformed_or_misplaced_qualifiers_fail_loudly(annotation: str) -> None:
    """Malformed, conflicting, or nested field qualifiers raise ``ValueError``."""
    expr = _parse_expr(annotation)
    with pytest.raises(ValueError, match="Unsupported|Unknown"):
        schema_gen._annotation_to_schema(expr, known_defs=set())


def test_deep_qualifier_nesting_avoids_recursion_error() -> None:
    """Iterative unwrapping tolerates qualifier nesting deeper than Python's recursion limit."""
    expr: ast.expr = _parse_expr("NotRequired[int]")
    for idx in range(1200):
        if idx % 2 == 0:
            expr = ast.Subscript(
                value=ast.Name(id="ReadOnly", ctx=ast.Load()),
                slice=expr,
                ctx=ast.Load(),
            )
        else:
            expr = ast.Subscript(
                value=ast.Name(id="Annotated", ctx=ast.Load()),
                slice=ast.Tuple(elts=[expr, ast.Constant(value="meta")], ctx=ast.Load()),
                ctx=ast.Load(),
            )

    assert is_not_required(expr) is True
    assert schema_gen._annotation_to_schema(expr, known_defs=set()) == {"type": "integer"}


@pytest.mark.parametrize(
    ("annotation", "field_name", "expected"),
    [
        ("str", None, {"type": "string"}),
        ("str", "name", {"type": "string"}),
        ("str", "exported_at", {"type": "string", "format": "date-time"}),
        ("str", "date", {"type": "string", "format": "date"}),
        ("str", "$schema", {"type": "string", "format": "uri"}),
        ("int", None, {"type": "integer"}),
        ("int", "unconstrained_count", {"type": "integer"}),
        ("int", "user_photos_attached", {"type": "integer", "minimum": 0}),
        ("int", "samples", {"type": "integer", "minimum": 0}),
        ("int", "run_number", {"type": "integer", "minimum": 1}),
        ("int", "expected_harvest_day", {"type": "integer", "minimum": 21, "maximum": 240}),
        ("int", "clear_pct", {"type": "integer", "minimum": 0, "maximum": 100}),
        ("float", "canopy_temp_c", {"type": "number"}),
        ("bool", "starred", {"type": "boolean"}),
        ("None", None, {"type": "null"}),
        (
            "Annotated[ReadOnly[NotRequired[typing.Optional[str]]], 'iso']",
            "ended_at",
            {"type": ["string", "null"], "format": "date-time"},
        ),
        (
            "typing.ReadOnly[typing_extensions.NotRequired[int | None]]",
            "expected_harvest_day",
            {"type": ["integer", "null"], "minimum": 21, "maximum": 240},
        ),
    ],
)
def test_primitive_and_field_semantic_constraints(
    annotation: str,
    field_name: str | None,
    expected: JsonObject,
) -> None:
    """Primitives and semantic field constraints map accurately, including through wrappers."""
    assert (
        schema_gen._annotation_to_schema(
            _parse_expr(annotation),
            known_defs=set(),
            field_name=field_name,
        )
        == expected
    )


def test_none_name_node_and_known_vs_unknown_references() -> None:
    """Handle programmatic ``ast.Name('None')``, resolve known refs, and reject unknown refs."""
    none_name = ast.Name(id="None", ctx=ast.Load())
    assert schema_gen._annotation_to_schema(none_name, known_defs=set()) == {"type": "null"}
    assert schema_gen._annotation_to_schema(
        _parse_expr("ExportChild"),
        known_defs={"ExportChild"},
    ) == {"$ref": "#/$defs/ExportChild"}

    with pytest.raises(ValueError, match="Unknown type reference in export_schema.py: MissingType"):
        schema_gen._annotation_to_schema(_parse_expr("MissingType"), known_defs=set())


@pytest.mark.parametrize(
    ("annotation", "expected"),
    [
        ("Literal['ai']", {"type": "string", "const": "ai"}),
        ("typing.Literal['a', 'b']", {"type": "string", "enum": ["a", "b"]}),
        ("typing_extensions.Literal['dup', 'dup']", {"type": "string", "const": "dup"}),
        ("Literal['b', 'a', 'b']", {"type": "string", "enum": ["b", "a"]}),
        ("Literal[1]", {"type": "integer", "const": 1}),
        ("Literal[-1]", {"type": "integer", "const": -1}),
        ("Literal[+2]", {"type": "integer", "const": 2}),
        ("Literal[-1, 0, 1]", {"type": "integer", "enum": [-1, 0, 1]}),
        ("Literal[True]", {"type": "boolean", "const": True}),
        ("Literal[False]", {"type": "boolean", "const": False}),
        ("Literal[True, False]", {"type": "boolean", "enum": [True, False]}),
        ("Literal[None]", {"type": "null"}),
        ("Literal['auto', 1]", {"enum": ["auto", 1]}),
        ("Literal[True, 1]", {"enum": [True, 1]}),
        ("Literal[False, 0]", {"enum": [False, 0]}),
        ("Literal['a', None]", {"enum": ["a", None]}),
    ],
)
def test_literal_schema_variants(annotation: str, expected: JsonObject) -> None:
    """Convert string, integer (including signed), boolean, null, mixed, and deduplicated Literals."""
    assert schema_gen._annotation_to_schema(_parse_expr(annotation), known_defs=set()) == expected


@pytest.mark.parametrize(
    ("annotation", "match"),
    [
        ("Literal[()]", "requires at least one value"),
        ("Literal[b'raw']", "Unsupported Literal element"),
        ("Literal[3.14]", "Unsupported Literal element"),
        ("Literal[...]", "Unsupported Literal element"),
        ("Literal[-True]", "Unsupported Literal element"),
        ("Literal[~1]", "Unsupported Literal element"),
        ("Literal[-x]", "Unsupported Literal element"),
        ("Literal[SOME_CONST]", "Unsupported Literal element"),
    ],
)
def test_literal_rejects_empty_and_non_json_elements(annotation: str, match: str) -> None:
    """Reject empty Literals and non-JSON-compatible or non-constant Literal arguments."""
    with pytest.raises(ValueError, match=match):
        schema_gen._annotation_to_schema(_parse_expr(annotation), known_defs=set())


@pytest.mark.parametrize(
    ("annotation", "known_defs", "expected"),
    [
        ("str | None", set(), {"type": ["string", "null"]}),
        ("None | str", set(), {"type": ["string", "null"]}),
        ("Optional[str]", set(), {"type": ["string", "null"]}),
        ("typing.Optional[int]", set(), {"type": ["integer", "null"]}),
        ("Union[str, None]", set(), {"type": ["string", "null"]}),
        ("typing.Union[str]", set(), {"type": "string"}),
        ("typing.Union[str | int]", set(), {"anyOf": [{"type": "string"}, {"type": "integer"}]}),
        ("None | None", set(), {"type": "null"}),
        ("Optional[None]", set(), {"type": "null"}),
        ("Literal[None] | None", set(), {"type": "null"}),
        ("str | Annotated[None, 'meta']", set(), {"type": ["string", "null"]}),
        ("Annotated[str | None, 'meta']", set(), {"type": ["string", "null"]}),
        (
            "Annotated[str | int, 'meta'] | None",
            set(),
            {"anyOf": [{"type": "string"}, {"type": "integer"}, {"type": "null"}]},
        ),
        (
            "str | int | None | None",
            set(),
            {"anyOf": [{"type": "string"}, {"type": "integer"}, {"type": "null"}]},
        ),
        (
            "Optional[Union[str, int]]",
            set(),
            {"anyOf": [{"type": "string"}, {"type": "integer"}, {"type": "null"}]},
        ),
        (
            "str | int",
            set(),
            {"anyOf": [{"type": "string"}, {"type": "integer"}]},
        ),
        (
            "ExportChild | None",
            {"ExportChild"},
            {"anyOf": [{"$ref": "#/$defs/ExportChild"}, {"type": "null"}]},
        ),
        (
            "Literal['a', 'b'] | None",
            set(),
            {"anyOf": [{"type": "string", "enum": ["a", "b"]}, {"type": "null"}]},
        ),
        (
            "Literal[1] | None",
            set(),
            {"anyOf": [{"type": "integer", "const": 1}, {"type": "null"}]},
        ),
        (
            "list[str] | None",
            set(),
            {"type": ["array", "null"], "items": {"type": "string"}},
        ),
        (
            "dict[str, float] | None",
            set(),
            {"type": ["object", "null"], "additionalProperties": {"type": "number"}},
        ),
    ],
)
def test_union_and_optional_schema_variants(
    annotation: str,
    known_defs: set[str],
    expected: JsonObject,
) -> None:
    """Unions and Optionals flatten, deduplicate null, and preserve valid nullability for enums."""
    assert (
        schema_gen._annotation_to_schema(_parse_expr(annotation), known_defs=known_defs) == expected
    )


@pytest.mark.parametrize(
    ("annotation", "expected"),
    [
        ("list[str]", {"type": "array", "items": {"type": "string"}}),
        ("typing.List[Annotated[int, 'm']]", {"type": "array", "items": {"type": "integer"}}),
        ("dict[str, float]", {"type": "object", "additionalProperties": {"type": "number"}}),
        (
            "typing.Dict[Annotated[str, 'k'], ReadOnly[bool]]",
            {"type": "object", "additionalProperties": {"type": "boolean"}},
        ),
    ],
)
def test_list_and_dict_generics(annotation: str, expected: JsonObject) -> None:
    """Both builtin and ``typing.*`` list/dict generics convert accurately."""
    assert schema_gen._annotation_to_schema(_parse_expr(annotation), known_defs=set()) == expected


@pytest.mark.parametrize(
    ("annotation", "match"),
    [
        ("Optional[str, int]", "Unsupported export schema annotation AST"),
        ("Union[()]", "Unsupported export schema annotation AST"),
        ("list[str, int]", "Unsupported export schema annotation AST"),
        ("dict[str]", "Unsupported export schema annotation AST"),
        ("dict[str, int, float]", "Unsupported export schema annotation AST"),
        ("dict[int, str]", "JSON object dict keys must be 'str'"),
        ("dict[NotRequired[str], int]", "JSON object dict keys must be 'str'"),
        ("tuple[int, str]", "Unsupported export schema annotation AST"),
        ("set[str]", "Unsupported export schema annotation AST"),
    ],
)
def test_invalid_generic_annotations_raise(annotation: str, match: str) -> None:
    """Malformed generics, non-str dict keys, and unsupported containers raise ``ValueError``."""
    with pytest.raises(ValueError, match=match):
        schema_gen._annotation_to_schema(_parse_expr(annotation), known_defs=set())


def test_extract_docstring_handles_empty_whitespace_and_non_string_bodies() -> None:
    """Docstring extractor normalizes whitespace and returns ``None`` for absent/blank docs."""
    assert schema_gen._extract_docstring([]) is None
    assert schema_gen._extract_docstring([ast.Pass()]) is None
    assert schema_gen._extract_docstring([ast.Expr(value=ast.Constant(value=123))]) is None
    assert schema_gen._extract_docstring([ast.Expr(value=ast.Constant(value="  \n\t "))]) is None
    assert (
        schema_gen._extract_docstring([ast.Expr(value=ast.Constant(value=" Line 1\n  Line 2. "))])
        == "Line 1 Line 2."
    )


def test_generate_schema_dict_from_synthetic_module(tmp_path: Path) -> None:
    """End-to-end AST parsing handles qualified TypedDicts, optional-only objects, and exclusions."""
    src = _write_schema_module(
        tmp_path,
        """
import typing
from typing import Annotated, Literal, NotRequired, ReadOnly, TypedDict

__all__ = ["ExportPayload"]
a, b = 1, 2
IGNORED_CALL = dict(a=1)

type AiExportPayload = Literal["ignored"]
type ExportStatus = typing.Literal["ok", "warn"]


class HelperNotTypedDict:
    x: int


class AiExportGrowbox(TypedDict, total=False):
    name: str


class ExportOptionalOnly(typing.TypedDict, total=True):
    \"\"\"   \"\"\"

    note: ReadOnly[NotRequired[str | None]]
    pass


class ExportDetails(TypedDict):
    \"\"\"Multi-line
    description for details.\"\"\"

    status: Annotated[ExportStatus, "meta"]
    ended_at: typing.Optional[str]


AiExportRun = TypedDict("AiExportRun", {"ignored": int}, total=False)

ExportCustomMap = typing.TypedDict(
    "ExportCustomMap",
    {"$tag": str, "extra": NotRequired[ExportOptionalOnly]},
)

ExportPayload = typing.TypedDict(
    "ExportPayload",
    {
        "$schema": NotRequired[str],
        "schema_version": Literal[1],
        "details": ExportDetails,
        "custom": ExportCustomMap,
        "label": Annotated[str, "utf8: °C / μmol"],
    },
    total=True,
)
""",
    )

    schema = generate_schema_dict(src)
    assert schema["$schema"] == SCHEMA_DRAFT_URL
    assert schema["$id"] == SCHEMA_ID_URL
    assert schema["required"] == ["schema_version", "details", "custom", "label"]

    defs = cast(JsonObject, schema["$defs"])
    assert set(defs) == {"ExportStatus", "ExportOptionalOnly", "ExportDetails", "ExportCustomMap"}
    assert defs["ExportStatus"] == {"type": "string", "enum": ["ok", "warn"]}

    opt_only = cast(JsonObject, defs["ExportOptionalOnly"])
    assert "description" not in opt_only
    assert "required" not in opt_only
    assert opt_only["properties"] == {"note": {"type": ["string", "null"]}}

    details = cast(JsonObject, defs["ExportDetails"])
    assert details["description"] == "Multi-line description for details."
    assert details["required"] == ["status", "ended_at"]
    assert details["properties"] == {
        "status": {"$ref": "#/$defs/ExportStatus"},
        "ended_at": {"type": ["string", "null"], "format": "date-time"},
    }

    custom_map = cast(JsonObject, defs["ExportCustomMap"])
    assert custom_map["required"] == ["$tag"]
    assert custom_map["properties"] == {
        "$tag": {"type": "string"},
        "extra": {"$ref": "#/$defs/ExportOptionalOnly"},
    }

    # Verify JSON text preserves Unicode cleanly and parses back identically.
    rendered = generate_schema_json(src)
    assert json.loads(rendered) == schema


@pytest.mark.parametrize(
    ("source", "match"),
    [
        (
            "from typing import TypedDict\nclass OnlyChild(TypedDict):\n    x: int\n",
            "Root TypedDict 'ExportPayload' not found",
        ),
        (
            "from typing import TypedDict\n"
            "ExportPayload = TypedDict('ExportPayload', {'a': str})\n"
            "ExportPayload = TypedDict('ExportPayload', {'b': int})\n",
            "Duplicate root TypedDict 'ExportPayload'",
        ),
        (
            "from typing import TypedDict\n"
            "type ExportDup = str\n"
            "class ExportDup(TypedDict):\n"
            "    a: str\n"
            "ExportPayload = TypedDict('ExportPayload', {'a': ExportDup})\n",
            "Duplicate schema definition 'ExportDup'",
        ),
        (
            "from typing import TypedDict\n"
            "class ExportDupField(TypedDict):\n"
            "    a: str\n"
            "    a: int\n"
            "ExportPayload = TypedDict('ExportPayload', {'x': ExportDupField})\n",
            "Duplicate field 'a' in TypedDict 'ExportDupField'",
        ),
        (
            "from typing import TypedDict\n"
            "ExportPayload = TypedDict('ExportPayload', {'a': str, 'a': int})\n",
            "Duplicate field 'a' in TypedDict 'ExportPayload'",
        ),
        (
            "from typing import TypedDict\n"
            "class ExportPartial(TypedDict, total=False):\n"
            "    a: str\n"
            "ExportPayload = TypedDict('ExportPayload', {'x': ExportPartial})\n",
            "Unsupported TypedDict total= on 'ExportPartial'",
        ),
        (
            "from typing import TypedDict\n"
            "FLAG = True\n"
            "class ExportDynTotal(TypedDict, total=FLAG):\n"
            "    a: str\n"
            "ExportPayload = TypedDict('ExportPayload', {'x': ExportDynTotal})\n",
            "Unsupported TypedDict total= on 'ExportDynTotal'",
        ),
        (
            "from typing import TypedDict\n"
            "class ExportIntTotal(TypedDict, total=1):\n"
            "    a: str\n"
            "ExportPayload = TypedDict('ExportPayload', {'x': ExportIntTotal})\n",
            "Unsupported TypedDict total= on 'ExportIntTotal'",
        ),
        (
            "from typing import TypedDict\n"
            "ExportPayload = TypedDict('ExportPayload', {'a': str}, total=False)\n",
            "Unsupported TypedDict total= on 'ExportPayload'",
        ),
        (
            "from typing import TypedDict\n"
            "class Base(TypedDict):\n"
            "    a: str\n"
            "class Child(Base, TypedDict):\n"
            "    b: int\n"
            "ExportPayload = TypedDict('ExportPayload', {'x': Child})\n",
            "Unsupported multiple inheritance on exported TypedDict 'Child'",
        ),
        (
            "from typing import TypedDict\n"
            "class WithDefault(TypedDict):\n"
            "    a: int = 1\n"
            "ExportPayload = TypedDict('ExportPayload', {'x': WithDefault})\n",
            "field 'a' cannot have a default value",
        ),
        (
            "from typing import TypedDict\n"
            "class BadTarget(TypedDict):\n"
            "    obj.a: int\n"
            "ExportPayload = TypedDict('ExportPayload', {'x': BadTarget})\n",
            "Unsupported annotated target in TypedDict 'BadTarget'",
        ),
        (
            "from typing import TypedDict\nExportPayload = TypedDict('ExportPayload', {1: str})\n",
            "Functional TypedDict keys must be string literals",
        ),
        (
            "from typing import TypedDict\n"
            "OTHER = {'a': str}\n"
            "ExportPayload = TypedDict('ExportPayload', {**OTHER})\n",
            r"Functional TypedDict keys must be string literals, got \*\*unpacking",
        ),
        (
            "from typing import NotRequired, TypedDict\n"
            "type ExportBadAlias = NotRequired[str]\n"
            "ExportPayload = TypedDict('ExportPayload', {'a': ExportBadAlias})\n",
            "Unsupported export schema annotation AST",
        ),
        (
            "from typing import TypedDict\n"
            "class AiExportRun(TypedDict):\n"
            "    a: str\n"
            "ExportPayload = TypedDict('ExportPayload', {'a': AiExportRun})\n",
            "Unknown type reference in export_schema.py: AiExportRun",
        ),
    ],
)
def test_generate_schema_dict_rejects_invalid_modules(
    tmp_path: Path,
    source: str,
    match: str,
) -> None:
    """Invalid or unsupported schema module constructs fail with actionable ``ValueError``s."""
    src = _write_schema_module(tmp_path, source)
    with pytest.raises(ValueError, match=match):
        generate_schema_dict(src)


def test_dynamic_source_path_and_sequence_argv_cli(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Monkeypatching ``SCHEMA_SOURCE_PATH`` works dynamically and ``main`` accepts ``Sequence``."""
    custom_src = _write_schema_module(
        tmp_path,
        """
from typing import Literal, TypedDict

ExportPayload = TypedDict(
    "ExportPayload",
    {"schema_version": Literal[1], "title": str},
)
""",
    )
    custom_out = tmp_path / "out.schema.json"
    monkeypatch.setattr(schema_gen, "SCHEMA_SOURCE_PATH", custom_src)
    monkeypatch.setattr(schema_gen, "OUTPUT_PATH", custom_out)
    monkeypatch.setattr(schema_gen, "REPO_ROOT", tmp_path)

    # Tuple argv verifies Sequence[str] widening on main().
    assert main(()) == 0
    assert main(("--check",)) == 0
    parsed = json.loads(custom_out.read_text(encoding="utf-8"))
    assert parsed["properties"] == {
        "schema_version": {"type": "integer", "const": 1},
        "title": {"type": "string"},
    }


def test_generate_schema_json_rejects_non_finite_floats(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """JSON serialization passes ``allow_nan=False`` so non-finite floats never emit invalid JSON."""
    monkeypatch.setattr(schema_gen, "generate_schema_dict", lambda _src=None: {"bad": float("nan")})
    with pytest.raises(ValueError, match="Out of range float values"):
        generate_schema_json()


def test_script_entrypoint_bootstraps_sys_path_and_runs_check(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Direct script execution inserts ``REPO_ROOT`` into ``sys.path`` and exits cleanly."""
    repo_root_str = str(schema_gen.REPO_ROOT)
    trimmed_path = [entry for entry in sys.path if entry != repo_root_str]
    monkeypatch.setattr(sys, "path", trimmed_path)
    monkeypatch.setattr(sys, "argv", ["generate_export_schema.py", "--check"])

    with pytest.raises(SystemExit) as exc_info:
        runpy.run_path(str(Path(schema_gen.__file__)), run_name="__main__")

    assert exc_info.value.code == 0
    assert repo_root_str in sys.path
