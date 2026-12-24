"""Repository-wide code hygiene guards for stale tracking IDs and ADR links."""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path
from typing import Final

REPO_ROOT: Final = Path(__file__).resolve().parents[3]
ADRS_DOC_PATH: Final = REPO_ROOT / "docs" / "dev" / "ADRS.md"
SELF_PATH: Final = Path(__file__).resolve()

SCAN_ROOTS: Final[tuple[str, ...]] = (
    "custom_components",
    "frontend/src",
    "tools",
    "tests",
    "frontend/tests",
)
EXCLUDED_DIRS: Final[tuple[Path, ...]] = (
    REPO_ROOT / "custom_components" / "kraut_control" / "frontend" / "bundle",
    REPO_ROOT / "frontend" / "src" / "generated",
)
SKIP_DIR_NAMES: Final[frozenset[str]] = frozenset({"__pycache__", "node_modules"})
SOURCE_EXTENSIONS: Final[frozenset[str]] = frozenset({".py", ".ts", ".mjs", ".js"})

STALE_ID_RULES: Final[tuple[tuple[str, re.Pattern[str]], ...]] = (
    ("review_id", re.compile(r"\bR\d{1,2}-\d{2}\b")),
    ("cross_boundary_id", re.compile(r"\bXB-\d+\b")),
    ("tech_debt_id", re.compile(r"\bTD-\d+\b")),
    ("control_gap_id", re.compile(r"\bCG-\d+\b")),
    ("ux_backlog_id", re.compile(r"\bUX-\d+\b")),
    ("roadmap_slice", re.compile(r"\bSlice\s+\d+(?:\.\d+)?\b")),
    ("roadmap_stage", re.compile(r"\bStage[s]?[- ]+\d+\b")),
    ("idea_ref", re.compile(r"\bIdea\s*#\d+\b", re.IGNORECASE)),
    (
        "paren_backlog_ref",
        re.compile(r"\(\s*#[1-9]\d?(?:\s*[,/&]\s*#[1-9]\d?|\s+(?:S\d+|Stage\s*\d+))*\s*\)"),
    ),
    ("hash_stage_ref", re.compile(r"#\d+\s+(?:Stage[s]?|S\d+)\b")),
    (
        "stale_test_name",
        re.compile(
            r"\bdef\s+test_(?:r\d+|cg\d+|td\d+|ux\d+|xb\d+|idea\d+|stage\d+|phase\d+|step\d+)_"
        ),
    ),
    (
        "stale_ts_test_title",
        re.compile(r"""\b(?:test|it)\(\s*["'`](?:[HML]\d+(?:/[HML]\d+)*)\s*:"""),
    ),
)

ADR_REF_RE: Final = re.compile(r"\bADR-(\d+)\b")
DOCUMENTED_ADR_RE: Final = re.compile(r"\*\*ADR-(\d+)\*\*")


def _iter_source_files() -> Iterator[Path]:
    """Yield all non-generated source and test files under the scanned roots."""
    for rel_root in SCAN_ROOTS:
        root = REPO_ROOT / rel_root
        if not root.exists():
            continue
        for path in sorted(root.rglob("*")):
            if not path.is_file() or path.suffix not in SOURCE_EXTENSIONS:
                continue
            if any(part in SKIP_DIR_NAMES for part in path.parts):
                continue
            resolved = path.resolve()
            if resolved == SELF_PATH:
                continue
            if any(resolved.is_relative_to(excluded) for excluded in EXCLUDED_DIRS):
                continue
            yield resolved


def _scan_text_for_stale_ids(text: str) -> list[tuple[int, str, str]]:
    """Return ``(line_number, rule_name, stripped_line)`` matches for stale tracking IDs."""
    findings: list[tuple[int, str, str]] = []
    for line_no, line in enumerate(text.splitlines(), 1):
        for rule_name, pattern in STALE_ID_RULES:
            if pattern.search(line):
                findings.append((line_no, rule_name, line.strip()))
    return findings


def test_no_stale_tracking_ids_in_source_and_tests() -> None:
    """Enforce zero stale review, backlog, or roadmap IDs in source and test files."""
    violations: list[str] = []
    scanned_count = 0
    for path in _iter_source_files():
        scanned_count += 1
        rel = path.relative_to(REPO_ROOT).as_posix()
        text = path.read_text(encoding="utf-8")
        for line_no, rule_name, snippet in _scan_text_for_stale_ids(text):
            violations.append(f"{rel}:{line_no} [{rule_name}] {snippet}")

    assert scanned_count > 100, "Expected to scan the full Python and TypeScript codebase"
    assert not violations, (
        "Found stale review/backlog/roadmap IDs in code or tests "
        "(remove tracking tags and keep only 'why' comments):\n" + "\n".join(violations)
    )


def test_all_adr_references_exist_in_adrs_doc() -> None:
    """Ensure every ADR-N reference in code/tests resolves to a documented ADR."""
    adrs_text = ADRS_DOC_PATH.read_text(encoding="utf-8")
    documented = {int(match.group(1)) for match in DOCUMENTED_ADR_RE.finditer(adrs_text)}
    assert documented, f"No documented **ADR-N** entries found in {ADRS_DOC_PATH}"

    invalid_refs: list[str] = []
    for path in _iter_source_files():
        rel = path.relative_to(REPO_ROOT).as_posix()
        text = path.read_text(encoding="utf-8")
        for line_no, line in enumerate(text.splitlines(), 1):
            for match in ADR_REF_RE.finditer(line):
                adr_num = int(match.group(1))
                if adr_num not in documented:
                    invalid_refs.append(f"{rel}:{line_no} references undocumented ADR-{adr_num}")

    assert not invalid_refs, (
        f"Found ADR references missing from {ADRS_DOC_PATH.relative_to(REPO_ROOT).as_posix()}:\n"
        + "\n".join(invalid_refs)
    )


def test_stale_id_scanner_rejects_tracking_tags_and_allows_valid_strings() -> None:
    """Verify the stale-ID scanner catches synthetic tracking tags and permits valid literals."""
    synthetic_bad_lines = [
        "# Guardrail from TD-12 refactor",
        "# Latch holds until room settles (CG-04)",
        "// UX-05 formatting check",
        "# XB-03 mode conflict on switched dimmer",
        "# Regression for R12-06 timeout",
        '"""Tests for Slice 2.1 feature."""',
        '"""Verify Stage 1 saturation behavior."""',
        "# Past Stage-2 transition hold",
        '"""Idea #29 harvest assistant."""',
        'test("renders harvest card (#37)", () => {});',
        '"""Pre-cooling (#8 S1)."""',
        '"""Settings Hub (#26 Stage 0)."""',
        '"""Combined refs (#1, #2 & #3 S1)."""',
        'test("#5 Stage 2: custom VWC override", () => {});',
        "def test_cg01_foo() -> None:",
        "async def test_r10_bar() -> None:",
        "def test_idea25_baz() -> None:",
        "async def test_phase7_security() -> None:",
        "def test_step1_alerts() -> None:",
        'test("H1/M9/M11: inline edit preserves seconds", () => {});',
        'it("M12: resets busy flags on switch", () => {});',
    ]
    for sample in synthetic_bad_lines:
        assert _scan_text_for_stale_ids(sample), f"Scanner failed to catch stale ID in: {sample!r}"

    valid_lines = [
        "# See ADR-1 and ADR-15 for architecture rationale.",
        "# AGENTS.md Invariant #4: flowering dark-period light-leak guard.",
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
