"""Repository-wide code hygiene guards for stale tracking IDs, ADR links, and skipped tests."""

from __future__ import annotations

import ast
import os
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Final

import pytest

from tests._paths import CUSTOM_COMPONENT_DIR, DOCS_DIR, FRONTEND_DIR, REPO_ROOT

ADRS_DOC_PATH: Final = DOCS_DIR / "dev" / "ADRS.md"
FRONTEND_TESTS_DIR: Final = FRONTEND_DIR / "tests"
PYTHON_TESTS_DIR: Final = REPO_ROOT / "tests"
SELF_PATH: Final = Path(__file__).resolve()

SCAN_ROOTS: Final[tuple[str, ...]] = (
    "custom_components",
    "frontend",
    "tools",
    "tests",
)
EXCLUDED_DIRS: Final[tuple[Path, ...]] = (
    CUSTOM_COMPONENT_DIR / "frontend" / "bundle",
    FRONTEND_DIR / "src" / "generated",
)
SKIP_DIR_NAMES: Final[frozenset[str]] = frozenset(
    {
        "__pycache__",
        "node_modules",
        ".git",
        ".venv",
        ".venv-compat",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
    }
)


def _should_skip_dir(name: str) -> bool:
    """Return whether ``name`` is a cache or virtual environment directory to prune."""
    return name in SKIP_DIR_NAMES or name.startswith(".venv")


SOURCE_EXTENSIONS: Final[frozenset[str]] = frozenset(
    {".py", ".pyi", ".ts", ".tsx", ".mts", ".cts", ".mjs", ".cjs", ".js", ".jsx"}
)

STALE_ID_RULES: Final[tuple[tuple[str, re.Pattern[str]], ...]] = (
    ("action_plan_id", re.compile(r"\bAP[- \t]?\d+\b")),
    ("roadmap_package_id", re.compile(r"\bP1\d\b")),
    ("priority_ux_bucket", re.compile(r"\bP\d[ \t]*[-–][ \t]*P\d[ \t]+UX\b", re.IGNORECASE)),
    ("review_finding_num", re.compile(r"\b(?:Minor|Nit)[ \t]*#\d+\b", re.IGNORECASE)),
    (
        "stale_review_phrasing",
        re.compile(
            r"(?<![a-z0-9])review(?:[ \t_-]+(?:fixes?|hardening|edge[ \t_-]+cases?))(?![a-z0-9])",
            re.IGNORECASE,
        ),
    ),
    ("review_id", re.compile(r"\bR\d{1,2}-\d{2}\b")),
    ("cross_boundary_id", re.compile(r"\bXB-\d+\b")),
    ("tech_debt_id", re.compile(r"\bTD-\d+\b")),
    ("control_gap_id", re.compile(r"\bCG-\d+\b")),
    ("ux_backlog_id", re.compile(r"\bUX-\d+\b")),
    ("roadmap_slice", re.compile(r"\bSlices?[- \t]+\d+(?:\.\d+)?\b")),
    ("roadmap_stage", re.compile(r"\bStages?[- \t]+\d+(?:\.\d+)?\b")),
    ("idea_ref", re.compile(r"\bIdea[ \t]*#\d+\b", re.IGNORECASE)),
    # Cap at 1-2 digits so parenthesized 3-/6-digit CSS hex colors like (#282828) stay allowed.
    (
        "paren_backlog_ref",
        re.compile(
            r"\([ \t]*#[1-9]\d?(?:[ \t]*[,/&][ \t]*#[1-9]\d?|[ \t]+(?:S\d+|Stage[ \t]*\d+))*[ \t]*\)"
        ),
    ),
    ("hash_stage_ref", re.compile(r"#\d+[ \t]+(?:Stages?|S\d+)\b")),
    (
        "audit_comment_marker",
        re.compile(
            r"(?:^|[ \t])(?:#|//)[ \t]*(?:\d+\)[ \t]*)?[HML]\d{1,2}(?:/[HML]\d{1,2})*\b[:\- \t]",
            re.MULTILINE,
        ),
    ),
    # Anchor bare '*' to line start so JSDoc continuation lines match without flagging multiplication.
    (
        "audit_block_comment_marker",
        re.compile(
            r"(?:^[ \t]*\*|/\*\*?)[ \t]*(?:\d+\)[ \t]*)?[HML]\d{1,2}(?:/[HML]\d{1,2})*\b[:\-]",
            re.MULTILINE,
        ),
    ),
    (
        "audit_paren_marker",
        re.compile(r"\([HML]\d{1,2}(?:[ \t]*[/,&][ \t]*[HML]\d{1,2})*\)"),
    ),
    (
        "audit_docstring_marker",
        re.compile(r'(?:"""|\'\'\')[ \t]*[HML]\d{1,2}(?:/[HML]\d{1,2})*\b[:\-]'),
    ),
    (
        "stale_test_name",
        re.compile(
            r"\bdef[ \t]+test_(?:r\d+|cg\d+|td\d+|ux\d+|xb\d+|ap\d+|p1\d|"
            r"h\d+|m\d+|l\d+|slice\d+|idea\d+|stage\d+|phase\d+|step\d+)(?=[_(])"
        ),
    ),
    (
        "stale_ts_test_title",
        re.compile(
            r"""\b(?:describe|test|it)(?:\.(?:only|skip|todo|concurrent|sequential|fails))*"""
            r"""[ \t]*\(\s*["'`](?:[HML]\d+(?:/[HML]\d+)*)[ \t]*:"""
        ),
    ),
)

FRONTEND_SKIP_ONLY_RE: Final = re.compile(
    r"\b(?:(?:describe|test|it|suite|bench)(?:\.[A-Za-z_]\w*)*\.(?:only|skip|todo)"
    r"|(?:fdescribe|fit|xdescribe|xit))\b[ \t]*\("
)

STALE_FILENAME_RE: Final = re.compile(r"(?<![a-z0-9])(?:wave|sprint)[_-]?\d+", re.IGNORECASE)

ADR_REF_RE: Final = re.compile(r"\bADR-(\d+)\b")
# Match ADR table rows ("| **ADR-N** |") rather than incidental bold mentions in prose.
DOCUMENTED_ADR_RE: Final = re.compile(r"^\|\s*\*\*ADR-(\d+)\*\*\s*\|", re.MULTILINE)


def _build_combined_pattern(
    rules: tuple[tuple[str, re.Pattern[str]], ...],
) -> re.Pattern[str]:
    """Compile a single fast pre-filter regex matching any rule in ``rules``."""
    word_bounded: list[str] = []
    other: list[str] = []
    for rule_name, pattern in rules:
        unsupported = pattern.flags & ~(re.IGNORECASE | re.MULTILINE | re.UNICODE)
        if unsupported:
            raise ValueError(f"Unsupported regex flags for {rule_name}: {unsupported!r}")
        expr = pattern.pattern
        flag_chars = ""
        if pattern.flags & re.IGNORECASE:
            flag_chars += "i"
        if pattern.flags & re.MULTILINE:
            flag_chars += "m"
        if expr.startswith(r"\b"):
            body = expr[2:]
            word_bounded.append(f"(?{flag_chars}:{body})" if flag_chars else f"(?:{body})")
        else:
            other.append(f"(?{flag_chars}:{expr})" if flag_chars else f"(?:{expr})")
    parts: list[str] = []
    if word_bounded:
        parts.append(r"\b(?:" + "|".join(word_bounded) + ")")
    parts.extend(other)
    return re.compile("|".join(parts))


_COMBINED_STALE_ID_PATTERN: Final = _build_combined_pattern(STALE_ID_RULES)


def _is_excluded_dir(path: Path, excluded_dirs: tuple[Path, ...]) -> bool:
    """Return True when ``path`` is inside any excluded directory."""
    return any(path.is_relative_to(excluded) for excluded in excluded_dirs)


def _is_scannable_file(path: Path, self_path: Path | None) -> bool:
    """Return True for non-symlink regular source files other than ``self_path``."""
    if path.is_symlink() or not path.is_file():
        return False
    if path.suffix.lower() not in SOURCE_EXTENSIONS:
        return False
    return self_path is None or path != self_path


def _prune_subdirs(
    current_dir: Path, dirnames: list[str], excluded_dirs: tuple[Path, ...]
) -> list[str]:
    """Filter and sort subdirectory names in place, pruning skipped, excluded, and symlinked dirs."""
    return [
        dirname
        for dirname in sorted(dirnames)
        if not _should_skip_dir(dirname)
        and not (current_dir / dirname).is_symlink()
        and not _is_excluded_dir(current_dir / dirname, excluded_dirs)
    ]


def _iter_source_files(
    *,
    repo_root: Path = REPO_ROOT,
    scan_roots: tuple[str, ...] = SCAN_ROOTS,
    excluded_dirs: tuple[Path, ...] = EXCLUDED_DIRS,
    self_path: Path | None = SELF_PATH,
    include_root_files: bool = True,
) -> Iterator[Path]:
    """Yield all non-generated source and test files under the scanned roots."""
    resolved_root = repo_root.resolve()
    resolved_excluded = tuple(path.resolve() for path in excluded_dirs)
    resolved_self = self_path.resolve() if self_path is not None else None
    seen: set[Path] = set()

    if include_root_files:
        for child in sorted(resolved_root.iterdir()):
            if _is_scannable_file(child, resolved_self):
                seen.add(child)
                yield child

    for rel_root in scan_roots:
        root = resolved_root / rel_root
        if root.is_symlink() or not root.is_dir():
            raise FileNotFoundError(f"Configured scan root does not exist: {rel_root}")
        # Prune in place via os.walk(followlinks=False) so ancestor path segments outside
        # repo_root (e.g. a checkout inside node_modules) never cause false skips.
        for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
            current_dir = Path(dirpath)
            if _is_excluded_dir(current_dir, resolved_excluded):
                dirnames.clear()
                continue
            dirnames[:] = _prune_subdirs(current_dir, dirnames, resolved_excluded)
            for filename in sorted(filenames):
                file_path = current_dir / filename
                if _is_scannable_file(file_path, resolved_self) and file_path not in seen:
                    seen.add(file_path)
                    yield file_path


def _parse_documented_adrs(adrs_text: str) -> set[int]:
    """Extract documented ADR numbers from ``ADRS.md`` table rows and reject duplicates."""
    documented: set[int] = set()
    duplicates: set[int] = set()
    for match in DOCUMENTED_ADR_RE.finditer(adrs_text):
        adr_num = int(match.group(1))
        if adr_num in documented:
            duplicates.add(adr_num)
        documented.add(adr_num)
    if duplicates:
        raise ValueError(f"Duplicate ADR definitions found in ADRS.md: {sorted(duplicates)}")
    return documented


def _scan_text_for_stale_ids(text: str) -> list[tuple[int, str, str]]:
    """Return ``(line_number, rule_name, stripped_line)`` matches for stale tracking IDs."""
    if not _COMBINED_STALE_ID_PATTERN.search(text):
        return []

    lines = text.split("\n")
    raw_findings: list[tuple[int, int, str, str]] = []
    seen: set[tuple[int, str]] = set()
    for rule_idx, (rule_name, pattern) in enumerate(STALE_ID_RULES):
        for match in pattern.finditer(text):
            line_idx = text.count("\n", 0, match.end() - 1)
            line_no = line_idx + 1
            key = (line_no, rule_name)
            if key in seen:
                continue
            seen.add(key)
            raw_findings.append((line_no, rule_idx, rule_name, lines[line_idx].strip()))

    raw_findings.sort(key=lambda item: (item[0], item[1]))
    return [(line_no, rule_name, snippet) for line_no, _, rule_name, snippet in raw_findings]


def _scan_frontend_for_skip_or_only(text: str) -> list[tuple[int, str]]:
    """Return ``(line_number, stripped_line)`` matches for focused or skipped Vitest tests."""
    if not FRONTEND_SKIP_ONLY_RE.search(text):
        return []
    lines = text.split("\n")
    findings: list[tuple[int, str]] = []
    seen_lines: set[int] = set()
    for match in FRONTEND_SKIP_ONLY_RE.finditer(text):
        line_idx = text.count("\n", 0, match.start())
        line_no = line_idx + 1
        if line_no in seen_lines:
            continue
        seen_lines.add(line_no)
        findings.append((line_no, lines[line_idx].strip()))
    return findings


def _dotted_attr_name(node: ast.AST) -> str | None:
    """Resolve an ``ast.Name`` / ``ast.Attribute`` chain to a dotted string."""
    parts: list[str] = []
    current: ast.AST = node
    while isinstance(current, ast.Attribute):
        parts.append(current.attr)
        current = current.value
    if not isinstance(current, ast.Name):
        return None
    parts.append(current.id)
    return ".".join(reversed(parts))


def _has_non_empty_reason_kwarg(call: ast.Call) -> bool:
    """Return True when ``call`` supplies a non-empty literal string ``reason=...`` keyword."""
    for kw in call.keywords:
        if kw.arg == "reason":
            return (
                isinstance(kw.value, ast.Constant)
                and isinstance(kw.value.value, str)
                and bool(kw.value.value.strip())
            )
    return False


def _has_non_empty_first_str_arg(call: ast.Call) -> bool:
    """Return True when ``call`` supplies a non-empty literal string positional arg or ``reason``."""
    if _has_non_empty_reason_kwarg(call):
        return True
    if call.args:
        first = call.args[0]
        return (
            isinstance(first, ast.Constant)
            and isinstance(first.value, str)
            and bool(first.value.strip())
        )
    return False


def _classify_pytest_skip_expr(node: ast.AST, *, allow_runtime_calls: bool) -> str | None:
    """Return a hygiene rule name if ``node`` is a forbidden pytest skip/xfail marker or call."""
    if isinstance(node, ast.Call):
        name = _dotted_attr_name(node.func)
        if name == "pytest.mark.skip" or (allow_runtime_calls and name == "pytest.skip"):
            return "unconditional_skip"
        if name in ("pytest.mark.skipif", "pytest.mark.xfail"):
            return (
                None
                if _has_non_empty_reason_kwarg(node)
                else f"{name.rsplit('.', 1)[-1]}_missing_reason"
            )
        if allow_runtime_calls and name == "pytest.xfail":
            return None if _has_non_empty_first_str_arg(node) else "xfail_missing_reason"
        return None
    name = _dotted_attr_name(node)
    if name == "pytest.mark.skip":
        return "unconditional_skip"
    if name in ("pytest.mark.skipif", "pytest.mark.xfail"):
        return f"{name.rsplit('.', 1)[-1]}_missing_reason"
    return None


def _scan_python_for_skips_and_reasonless_xfail(text: str) -> list[tuple[int, str, str]]:
    """Return ``(line_no, rule, snippet)`` for unconditional skips or reasonless skipif/xfail."""
    tree = ast.parse(text)
    lines = text.splitlines()
    findings: list[tuple[int, str, str]] = []
    seen_calls: set[int] = set()

    def _record(lineno: int, rule: str) -> None:
        snippet = lines[lineno - 1].strip() if 1 <= lineno <= len(lines) else ""
        findings.append((lineno, rule, snippet))

    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            for dec in node.decorator_list:
                if isinstance(dec, ast.Call):
                    seen_calls.add(id(dec))
                if (rule := _classify_pytest_skip_expr(dec, allow_runtime_calls=False)) is not None:
                    _record(dec.lineno, rule)
        elif isinstance(node, ast.Call) and id(node) not in seen_calls:
            if (rule := _classify_pytest_skip_expr(node, allow_runtime_calls=True)) is not None:
                _record(node.lineno, rule)

    findings.sort(key=lambda item: (item[0], item[1]))
    return findings


def _scan_filename_for_stale_label(filename: str) -> str | None:
    """Return the matched sprint/wave label if ``filename`` embeds a stale milestone tag."""
    match = STALE_FILENAME_RE.search(filename)
    return match.group(0) if match is not None else None


def test_scan_roots_and_excluded_dirs_exist() -> None:
    """Keep configured scan roots, excluded generated dirs, and ADR index valid and non-stale."""
    assert ADRS_DOC_PATH.is_file(), f"Missing ADR index document: {ADRS_DOC_PATH}"
    assert FRONTEND_TESTS_DIR.is_dir(), f"Missing frontend tests dir: {FRONTEND_TESTS_DIR}"
    for rel_root in SCAN_ROOTS:
        root = REPO_ROOT / rel_root
        assert root.is_dir() and not root.is_symlink(), f"Invalid scan root: {rel_root}"
    for excluded in EXCLUDED_DIRS:
        assert excluded.is_relative_to(REPO_ROOT), f"Excluded dir outside repo: {excluded}"
        assert excluded.is_dir(), f"Stale excluded dir no longer exists: {excluded}"


def test_no_stale_tracking_ids_in_source_and_tests() -> None:
    """Enforce zero stale review, backlog, or roadmap IDs in source and test files."""
    violations: list[str] = []
    scanned_rel_paths: set[str] = set()
    for path in _iter_source_files():
        rel = path.relative_to(REPO_ROOT).as_posix()
        scanned_rel_paths.add(rel)
        text = path.read_text(encoding="utf-8")
        for line_no, rule_name, snippet in _scan_text_for_stale_ids(text):
            violations.append(f"{rel}:{line_no} [{rule_name}] {snippet}")

    assert len(scanned_rel_paths) > 100, "Expected to scan the full Python and TypeScript codebase"
    for rel_root in SCAN_ROOTS:
        prefix = f"{rel_root}/"
        assert any(rel.startswith(prefix) for rel in scanned_rel_paths), (
            f"Expected at least one scanned file under {rel_root!r}"
        )
    assert "frontend/build.mjs" in scanned_rel_paths
    assert "vitest.config.ts" in scanned_rel_paths
    assert not violations, (
        "Found stale review/backlog/roadmap IDs in code or tests "
        "(remove tracking tags and keep only 'why' comments):\n" + "\n".join(violations)
    )


def test_no_stale_sprint_or_wave_filenames() -> None:
    """Forbid sprint/wave milestone labels (e.g. ``wave1b_*``) in source and test filenames."""
    violations: list[str] = []
    scanned = 0
    for path in _iter_source_files(self_path=None):
        scanned += 1
        if (label := _scan_filename_for_stale_label(path.name)) is not None:
            rel = path.relative_to(REPO_ROOT).as_posix()
            violations.append(f"{rel} [stale_filename_label={label!r}]")

    assert scanned > 100, "Expected to scan the full Python and TypeScript codebase"
    assert not violations, (
        "Found sprint/wave milestone labels in filenames "
        "(use durable domain-based filenames instead):\n" + "\n".join(violations)
    )


def test_no_skipped_or_focused_tests_in_frontend_or_python() -> None:
    """Forbid committed `.skip`/`.only` Vitest calls and unconditional/reasonless pytest skips."""
    ts_violations: list[str] = []
    ts_scanned = 0
    for path in _iter_source_files(
        repo_root=FRONTEND_DIR,
        scan_roots=("tests",),
        excluded_dirs=(),
        self_path=None,
        include_root_files=False,
    ):
        ts_scanned += 1
        rel = path.relative_to(REPO_ROOT).as_posix()
        text = path.read_text(encoding="utf-8")
        for line_no, snippet in _scan_frontend_for_skip_or_only(text):
            ts_violations.append(f"{rel}:{line_no} {snippet}")

    assert ts_scanned > 20, f"Expected > 20 frontend test files, found {ts_scanned}"
    assert not ts_violations, (
        "Found focused or skipped frontend tests (.only/.skip/.todo/fit/xit):\n"
        + "\n".join(ts_violations)
    )

    py_violations: list[str] = []
    py_scanned = 0
    for path in _iter_source_files(
        repo_root=REPO_ROOT,
        scan_roots=("tests",),
        excluded_dirs=(),
        self_path=SELF_PATH,
        include_root_files=False,
    ):
        if path.suffix.lower() != ".py":
            continue
        py_scanned += 1
        rel = path.relative_to(REPO_ROOT).as_posix()
        text = path.read_text(encoding="utf-8")
        for line_no, rule_name, snippet in _scan_python_for_skips_and_reasonless_xfail(text):
            py_violations.append(f"{rel}:{line_no} [{rule_name}] {snippet}")

    assert py_scanned > 50, f"Expected > 50 Python test files, found {py_scanned}"
    assert not py_violations, (
        "Found unconditional pytest skips or reasonless skipif/xfail markers:\n"
        + "\n".join(py_violations)
    )


def test_all_adr_references_exist_in_adrs_doc() -> None:
    """Ensure every ADR-N reference in code/tests resolves to a documented ADR."""
    adrs_text = ADRS_DOC_PATH.read_text(encoding="utf-8")
    documented = _parse_documented_adrs(adrs_text)
    assert documented, f"No documented **ADR-N** table entries found in {ADRS_DOC_PATH}"

    invalid_refs: list[str] = []
    refs_checked = 0
    for path in _iter_source_files():
        rel = path.relative_to(REPO_ROOT).as_posix()
        text = path.read_text(encoding="utf-8")
        for line_no, line in enumerate(text.splitlines(), 1):
            for match in ADR_REF_RE.finditer(line):
                refs_checked += 1
                adr_num = int(match.group(1))
                if adr_num not in documented:
                    invalid_refs.append(f"{rel}:{line_no} references undocumented ADR-{adr_num}")

    assert refs_checked > 0, "Expected at least one ADR-N reference in source or test files"
    assert not invalid_refs, (
        f"Found ADR references missing from {ADRS_DOC_PATH.relative_to(REPO_ROOT).as_posix()}:\n"
        + "\n".join(invalid_refs)
    )


def test_stale_id_scanner_rejects_tracking_tags_and_allows_valid_strings() -> None:
    """Verify every stale-ID rule catches synthetic tags and permits valid literals."""
    rule_names = [name for name, _ in STALE_ID_RULES]
    assert len(rule_names) == len(set(rule_names)), "Duplicate rule names in STALE_ID_RULES"

    synthetic_bad_cases: tuple[tuple[str, str], ...] = (
        ("action_plan_id", "// AP 6 multi-room overview"),
        ("action_plan_id", "// AP-4: Responsive breakpoint sweep"),
        ("roadmap_package_id", 'describe("shared P10 primitives", () => {});'),
        ("roadmap_package_id", "# Follow-up from P15 work package"),
        ("priority_ux_bucket", 'test("card covers P1-P3 UX flows: drill-down", () => {});'),
        ("review_finding_num", "// Minor #11: fallback dash pattern"),
        ("review_finding_num", "// Nit #4: compact badge padding"),
        ("stale_review_phrasing", 'test("card covers review fixes: actuator faults", () => {});'),
        ("stale_review_phrasing", 'test("card review hardening: fail-closed alert", () => {});'),
        ("stale_review_phrasing", "def test_irrigation_review_edge_cases() -> None:"),
        ("stale_review_phrasing", "# Handle review edge case cleanly"),
        ("tech_debt_id", "# Guardrail from TD-12 refactor"),
        ("control_gap_id", "# Latch holds until room settles (CG-04)"),
        ("ux_backlog_id", "// UX-05 formatting check"),
        ("cross_boundary_id", "# XB-03 mode conflict on switched dimmer"),
        ("review_id", "# Regression for R12-06 timeout"),
        ("roadmap_slice", '"""Tests for Slice 2.1 feature."""'),
        ("roadmap_slice", "# Follow-up from Slice-2 cleanup"),
        ("roadmap_slice", "# Covers Slices 1 and 2"),
        ("roadmap_stage", '"""Verify Stage 1 saturation behavior."""'),
        ("roadmap_stage", "# Past Stage-2 transition hold"),
        ("roadmap_stage", "# Stages 1.2 rollout"),
        ("idea_ref", '"""Idea #29 harvest assistant."""'),
        ("paren_backlog_ref", 'test("renders harvest card (#37)", () => {});'),
        ("paren_backlog_ref", '"""Pre-cooling (#8 S1)."""'),
        ("paren_backlog_ref", '"""Settings Hub (#26 Stage 0)."""'),
        ("paren_backlog_ref", '"""Combined refs (#1, #2 & #3 S1)."""'),
        ("hash_stage_ref", 'test("#5 S2: custom VWC override", () => {});'),
        ("hash_stage_ref", 'test("#5 Stage 2: custom VWC override", () => {});'),
        ("audit_comment_marker", "// H1: Untouched timestamp omits field"),
        ("audit_comment_marker", "// 2) M12: Reconcile syncs entryId"),
        ("audit_comment_marker", "// L10: Prototype keys never resolve"),
        ("audit_comment_marker", "# H12/M9: Preserve seconds on inline edit"),
        ("audit_block_comment_marker", "/* H1: Untouched timestamp omits field */"),
        ("audit_block_comment_marker", "/** M12: Reconcile syncs entryId */"),
        ("audit_block_comment_marker", " * L3: Preserve seconds on inline edit"),
        ("audit_paren_marker", "# Prevent stale timer leak (M11)"),
        ("audit_paren_marker", "# Guard duplicate dispatch (H10/L2)"),
        ("audit_docstring_marker", '"""H3: Shared photo unlink guard."""'),
        ("audit_docstring_marker", '"""L10: Reject duplicate snapshot key."""'),
        ("stale_test_name", "def test_cg01_foo() -> None:"),
        ("stale_test_name", "async def test_r10_bar() -> None:"),
        ("stale_test_name", "def test_ap4_qux() -> None:"),
        ("stale_test_name", "def test_p12_baz() -> None:"),
        ("stale_test_name", "def test_h1_guard() -> None:"),
        ("stale_test_name", "def test_m12_reset() -> None:"),
        ("stale_test_name", "def test_l3_bounds() -> None:"),
        ("stale_test_name", "def test_slice2_fallback() -> None:"),
        ("stale_test_name", "def test_idea25_baz() -> None:"),
        ("stale_test_name", "async def test_phase7_security() -> None:"),
        ("stale_test_name", "def test_step1_alerts() -> None:"),
        ("stale_test_name", "def test_cg01() -> None:"),
        ("stale_ts_test_title", 'test("H1/M9/M11: inline edit preserves seconds", () => {});'),
        ("stale_ts_test_title", 'it("M12: resets busy flags on switch", () => {});'),
        ("stale_ts_test_title", 'describe("H3: shared photo unlink", () => {});'),
        ("stale_ts_test_title", 'it.skip("L3: skipped regression title", () => {});'),
        ("stale_ts_test_title", 'describe.only("H2/M4: audit suite", () => {});'),
    )
    covered_rules = {expected_rule for expected_rule, _ in synthetic_bad_cases}
    assert covered_rules == set(rule_names), (
        f"Synthetic test cases must cover every STALE_ID_RULES entry; "
        f"missing={sorted(set(rule_names) - covered_rules)}, "
        f"unknown={sorted(covered_rules - set(rule_names))}"
    )

    for expected_rule, sample in synthetic_bad_cases:
        matched_rules = {rule for _, rule, _ in _scan_text_for_stale_ids(sample)}
        assert expected_rule in matched_rules, (
            f"Rule {expected_rule!r} failed to match {sample!r} (matched: {sorted(matched_rules)})"
        )

    # Confirm hash_stage_ref matches independently without relying on paren/roadmap rules.
    assert [rule for _, rule, _ in _scan_text_for_stale_ids("#5 S2: override")] == [
        "hash_stage_ref"
    ]

    # Verify multiline TypeScript title detection, CRLF handling, and per-line deduplication.
    multiline_sample = (
        'describe("suite", () => {\n'
        "  it(\n"
        '    "H1/M4: wrapped title across lines",\n'
        "    () => {},\n"
        "  );\n"
        "});\n"
        "// TD-1 and TD-2 on the same line\n"
    )
    assert _scan_text_for_stale_ids(multiline_sample) == [
        (3, "stale_ts_test_title", '"H1/M4: wrapped title across lines",'),
        (7, "tech_debt_id", "// TD-1 and TD-2 on the same line"),
    ]
    assert _scan_text_for_stale_ids("ok\r\n// TD-14\r\n") == [
        (2, "tech_debt_id", "// TD-14"),
    ]

    with pytest.raises(ValueError, match="Unsupported regex flags"):
        _build_combined_pattern((("bad", re.compile("abc", re.DOTALL)),))

    valid_lines = [
        "# See ADR-1 and ADR-15 for architecture rationale.",
        "# AGENTS.md Invariant #4: flowering dark-period light-leak guard.",
        "# Enforce min-on/min-off cycle protection on P2-P4 commands (P0/P1 safety bypasses).",
        '"""Serialize controller status, P0-P4 priority, active overrides, and countdown timers."""',
        "# Advisor shadow mode suppresses P1-P4 control yet still emits P0 emergency cutoffs.",
        'priority = "P1"',
        'photo_path = "p1.jpg"',
        'metrics = "pH 6.1, PPFD 850, DLI 38"',
        '<path d="M14 51.5 L16.2 60.5 H30.5" stroke="#755b12"/>',
        'name: "HA Dark (#282828)"',
        "def test_p1_safety_ceiling() -> None:",
        "result = x * H1 - y",
        "/* L2 cache */",
        'name = "Recipe L2 Tent"',
        'run_name = "Winter Run #4"',
        'container_name = "Jar #1"',
        'cultivar = "Northern Lights #5"',
        'question = "Your question #1"',
        'default_name = "Durchgang #4"',
        "# Phase 1: read sensors and build snapshot",
        "# Phase 4b: dispatch room commands",
        "# handle minor\n#1. first step",
        "# consider idea\n#2. follow-up note",
        "# take a Slice\n1 + 1",
    ]
    for sample in valid_lines:
        matches = _scan_text_for_stale_ids(sample)
        assert not matches, f"Scanner falsely flagged valid line {sample!r}: {matches}"

    paren_pattern = dict(STALE_ID_RULES)["paren_backlog_ref"]
    assert paren_pattern.search("(#1" + " S9" * 100 + "!") is None


def test_skip_and_only_scanners_catch_disabled_tests_and_allow_valid_code() -> None:
    """Verify frontend `.skip`/`.only` and Python skip/xfail scanners catch synthetic violations."""
    bad_ts = (
        'describe.only("focused", () => {});\n'
        'it.skip("skipped", () => {});\n'
        'test.concurrent.only("focused concurrent", () => {});\n'
        'test.todo("unfinished");\n'
        'fit("focused alias", () => {});\n'
        'xit("skipped alias", () => {});\n'
    )
    assert [line for line, _ in _scan_frontend_for_skip_or_only(bad_ts)] == [1, 2, 3, 4, 5, 6]

    valid_ts = (
        'describe("normal", () => {\n'
        '  test("runs cleanly", () => {\n'
        '    const cfg = { skip: true, only: ["a"] };\n'
        "    expect(cfg.skip).toBe(true);\n"
        "  });\n"
        "});\n"
    )
    assert _scan_frontend_for_skip_or_only(valid_ts) == []

    bad_py = (
        "import pytest\n"
        "@pytest.mark.skip\n"
        "def test_a(): pass\n"
        '@pytest.mark.skip(reason="still unconditional")\n'
        "def test_b(): pass\n"
        "@pytest.mark.skipif(True)\n"
        "def test_c(): pass\n"
        '@pytest.mark.xfail(reason="   ")\n'
        "def test_d(): pass\n"
        "@pytest.mark.xfail\n"
        "def test_e(): pass\n"
        "def test_f():\n"
        '    pytest.skip("inline")\n'
        "    pytest.xfail()\n"
    )
    assert [
        (line, rule) for line, rule, _ in _scan_python_for_skips_and_reasonless_xfail(bad_py)
    ] == [
        (2, "unconditional_skip"),
        (4, "unconditional_skip"),
        (6, "skipif_missing_reason"),
        (8, "xfail_missing_reason"),
        (10, "xfail_missing_reason"),
        (13, "unconditional_skip"),
        (14, "xfail_missing_reason"),
    ]

    valid_py = (
        "import sys\n"
        "import pytest\n"
        '@pytest.mark.skipif(sys.platform == "win32", reason="requires POSIX symlinks")\n'
        "def test_posix_only(): pass\n"
        '@pytest.mark.xfail(reason="upstream bug #123")\n'
        "def test_documented_xfail(): pass\n"
        "def test_string_mentions():\n"
        '    msg = "@pytest.mark.skip and pytest.skip() in a string"\n'
        "    assert msg\n"
    )
    assert _scan_python_for_skips_and_reasonless_xfail(valid_py) == []


def test_iter_source_files_prunes_skipped_excluded_and_symlinks(tmp_path: Path) -> None:
    """Verify file discovery handles ancestor skip names, pruning, symlinks, and missing roots."""
    # Place the synthetic repo inside a parent named 'node_modules' to verify ancestor
    # path segments outside repo_root never suppress scanning.
    repo = tmp_path / "node_modules" / "repo"
    (repo / "custom_components" / "__pycache__").mkdir(parents=True)
    (repo / "frontend" / "src" / "generated").mkdir(parents=True)
    (repo / "frontend" / "node_modules" / "pkg").mkdir(parents=True)
    outside = tmp_path / "outside.py"
    outside.write_text("# external file\n", encoding="utf-8")

    root_cfg = repo / "vitest.config.ts"
    root_cfg.write_text("export default {};\n", encoding="utf-8")
    (repo / "README.md").write_text("# docs\n", encoding="utf-8")

    app_py = repo / "custom_components" / "app.PY"
    app_py.write_text("x = 1\n", encoding="utf-8")
    self_file = repo / "custom_components" / "self_hygiene.py"
    self_file.write_text("y = 2\n", encoding="utf-8")
    (repo / "custom_components" / "__pycache__" / "cached.py").write_text(
        "z = 3\n", encoding="utf-8"
    )

    build_mjs = repo / "frontend" / "build.mjs"
    build_mjs.write_text("export const v = 1;\n", encoding="utf-8")
    build_dts = repo / "frontend" / "build.d.mts"
    build_dts.write_text("export declare const v: number;\n", encoding="utf-8")
    (repo / "frontend" / "src" / "generated" / "ws_types.ts").write_text(
        "export type X = number;\n", encoding="utf-8"
    )
    (repo / "frontend" / "node_modules" / "pkg" / "index.js").write_text(
        "module.exports = {};\n", encoding="utf-8"
    )

    (repo / "custom_components" / "escape_link.py").symlink_to(outside)
    (repo / "frontend" / "linked_dir").symlink_to(tmp_path, target_is_directory=True)

    discovered = [
        p.relative_to(repo.resolve()).as_posix()
        for p in _iter_source_files(
            repo_root=repo,
            scan_roots=("custom_components", "frontend"),
            excluded_dirs=(repo / "frontend" / "src" / "generated",),
            self_path=self_file,
        )
    ]
    assert discovered == [
        "vitest.config.ts",
        "custom_components/app.PY",
        "frontend/build.d.mts",
        "frontend/build.mjs",
    ]

    with pytest.raises(FileNotFoundError, match="missing_dir"):
        list(
            _iter_source_files(
                repo_root=repo,
                scan_roots=("missing_dir",),
                excluded_dirs=(),
                self_path=None,
                include_root_files=False,
            )
        )


def test_parse_documented_adrs_reads_table_and_rejects_duplicates() -> None:
    """Verify ADR parser reads table definitions, ignores prose mentions, and catches duplicates."""
    sample_doc = (
        "# ADRs\n\n"
        "Prose mentioning **ADR-99** should not count as a documented ADR.\n\n"
        "| ID | Topic | Decision |\n"
        "| --- | --- | --- |\n"
        "| **ADR-1** | **First** | Rationale |\n"
        "| **ADR-12** | **Twelfth** | Rationale |\n"
    )
    assert _parse_documented_adrs(sample_doc) == {1, 12}

    duplicate_doc = (
        "| **ADR-2** | **First** | Rationale |\n| **ADR-2** | **Duplicate** | Rationale |\n"
    )
    with pytest.raises(ValueError, match=r"Duplicate ADR definitions.*\[2\]"):
        _parse_documented_adrs(duplicate_doc)


def test_stale_filename_scanner_rejects_wave_and_sprint_labels() -> None:
    """Verify filename guard catches wave/sprint labels and allows legitimate domain names."""
    for bad in (
        "wave1b_handoffs.test.ts",
        "test_wave2_cleanup.py",
        "wave-3-migration.ts",
        "sprint_14_fixes.py",
        "Sprint4.mjs",
    ):
        assert _scan_filename_for_stale_label(bad) is not None, (
            f"Expected stale filename guard to reject {bad!r}"
        )

    for good in (
        "cross_tab_handoffs.test.ts",
        "wave_guide.py",
        "microwave1_sensor.py",
        "shortwave2.ts",
        "sprint_planner.py",
    ):
        assert _scan_filename_for_stale_label(good) is None, (
            f"Stale filename guard falsely rejected valid filename {good!r}"
        )
