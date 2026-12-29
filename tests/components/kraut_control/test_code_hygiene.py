"""Repository-wide code hygiene guards for stale tracking IDs and ADR links."""

from __future__ import annotations

import os
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Final

import pytest

REPO_ROOT: Final = Path(__file__).resolve().parents[3]
ADRS_DOC_PATH: Final = REPO_ROOT / "docs" / "dev" / "ADRS.md"
SELF_PATH: Final = Path(__file__).resolve()

SCAN_ROOTS: Final[tuple[str, ...]] = (
    "custom_components",
    "frontend",
    "tools",
    "tests",
)
EXCLUDED_DIRS: Final[tuple[Path, ...]] = (
    REPO_ROOT / "custom_components" / "kraut_control" / "frontend" / "bundle",
    REPO_ROOT / "frontend" / "src" / "generated",
)
SKIP_DIR_NAMES: Final[frozenset[str]] = frozenset(
    {"__pycache__", "node_modules", ".git", ".venv", ".mypy_cache", ".pytest_cache", ".ruff_cache"}
)
SOURCE_EXTENSIONS: Final[frozenset[str]] = frozenset(
    {".py", ".ts", ".mts", ".cts", ".mjs", ".cjs", ".js"}
)

STALE_ID_RULES: Final[tuple[tuple[str, re.Pattern[str]], ...]] = (
    ("action_plan_id", re.compile(r"\bAP[- ]?\d+\b")),
    ("roadmap_package_id", re.compile(r"\bP1\d\b")),
    ("priority_ux_bucket", re.compile(r"\bP\d\s*[-–]\s*P\d\s+UX\b", re.IGNORECASE)),
    ("review_finding_num", re.compile(r"\b(?:Minor|Nit)\s*#\d+\b", re.IGNORECASE)),
    (
        "stale_review_phrasing",
        re.compile(
            r"(?<![a-z0-9])review(?:[\s_-]+(?:fixes?|hardening|edge[\s_-]+cases?))(?![a-z0-9])",
            re.IGNORECASE,
        ),
    ),
    ("review_id", re.compile(r"\bR\d{1,2}-\d{2}\b")),
    ("cross_boundary_id", re.compile(r"\bXB-\d+\b")),
    ("tech_debt_id", re.compile(r"\bTD-\d+\b")),
    ("control_gap_id", re.compile(r"\bCG-\d+\b")),
    ("ux_backlog_id", re.compile(r"\bUX-\d+\b")),
    ("roadmap_slice", re.compile(r"\bSlice[- ]+\d+(?:\.\d+)?\b")),
    ("roadmap_stage", re.compile(r"\bStages?[- ]+\d+\b")),
    ("idea_ref", re.compile(r"\bIdea\s*#\d+\b", re.IGNORECASE)),
    # Cap at 1-2 digits so parenthesized 3-/6-digit CSS hex colors like (#282828) stay allowed.
    (
        "paren_backlog_ref",
        re.compile(r"\(\s*#[1-9]\d?(?:\s*[,/&]\s*#[1-9]\d?|\s+(?:S\d+|Stage\s*\d+))*\s*\)"),
    ),
    ("hash_stage_ref", re.compile(r"#\d+\s+(?:Stages?|S\d+)\b")),
    (
        "audit_comment_marker",
        re.compile(r"(?:^|\s)(?:#|//)\s*(?:\d+\)\s*)?[HML]\d{1,2}(?:/[HML]\d{1,2})*\b[:\-\s]"),
    ),
    # Anchor bare '*' to line start so JSDoc continuation lines match without flagging multiplication.
    (
        "audit_block_comment_marker",
        re.compile(r"(?:^\s*\*|/\*\*?)\s*(?:\d+\)\s*)?[HML]\d{1,2}(?:/[HML]\d{1,2})*\b[:\-]"),
    ),
    (
        "audit_paren_marker",
        re.compile(r"\([HML]\d{1,2}(?:\s*[/,&]\s*[HML]\d{1,2})*\)"),
    ),
    (
        "audit_docstring_marker",
        re.compile(r'(?:"""|\'\'\')\s*[HML]\d{1,2}(?:/[HML]\d{1,2})*\b[:\-]'),
    ),
    (
        "stale_test_name",
        re.compile(
            r"\bdef\s+test_(?:r\d+|cg\d+|td\d+|ux\d+|xb\d+|ap\d+|p1\d|"
            r"h\d+|m\d+|l\d+|slice\d+|idea\d+|stage\d+|phase\d+|step\d+)_"
        ),
    ),
    (
        "stale_ts_test_title",
        re.compile(r"""\b(?:describe|test|it)\(\s*["'`](?:[HML]\d+(?:/[HML]\d+)*)\s*:"""),
    ),
)

ADR_REF_RE: Final = re.compile(r"\bADR-(\d+)\b")
# Match ADR table rows ("| **ADR-N** |") rather than incidental bold mentions in prose.
DOCUMENTED_ADR_RE: Final = re.compile(r"^\|\s*\*\*ADR-(\d+)\*\*\s*\|", re.MULTILINE)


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
        if dirname not in SKIP_DIR_NAMES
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
    findings: list[tuple[int, str, str]] = []
    for line_no, line in enumerate(text.splitlines(), 1):
        for rule_name, pattern in STALE_ID_RULES:
            if pattern.search(line):
                findings.append((line_no, rule_name, line.strip()))
    return findings


def test_scan_roots_and_excluded_dirs_exist() -> None:
    """Keep configured scan roots, excluded generated dirs, and ADR index valid and non-stale."""
    assert ADRS_DOC_PATH.is_file(), f"Missing ADR index document: {ADRS_DOC_PATH}"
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
    assert "frontend/build.mjs" in scanned_rel_paths
    assert "vitest.config.ts" in scanned_rel_paths
    assert not violations, (
        "Found stale review/backlog/roadmap IDs in code or tests "
        "(remove tracking tags and keep only 'why' comments):\n" + "\n".join(violations)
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
        ("roadmap_stage", '"""Verify Stage 1 saturation behavior."""'),
        ("roadmap_stage", "# Past Stage-2 transition hold"),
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
        ("stale_ts_test_title", 'test("H1/M9/M11: inline edit preserves seconds", () => {});'),
        ("stale_ts_test_title", 'it("M12: resets busy flags on switch", () => {});'),
        ("stale_ts_test_title", 'describe("H3: shared photo unlink", () => {});'),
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
    ]
    for sample in valid_lines:
        matches = _scan_text_for_stale_ids(sample)
        assert not matches, f"Scanner falsely flagged valid line {sample!r}: {matches}"

    paren_pattern = dict(STALE_ID_RULES)["paren_backlog_ref"]
    assert paren_pattern.search("(#1" + " S9" * 100 + "!") is None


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
