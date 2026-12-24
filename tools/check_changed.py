"""Run only the local CI checks affected by branch and working-tree changes."""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

_GLOBAL_RE = re.compile(
    r"^(\.github/workflows/ci\.yml|pyproject\.toml|uv\.lock|package\.json|package-lock\.json|Makefile)$"
)
_PYTHON_RE = re.compile(
    r"^(custom_components/|tests/|tools/|blueprints/|\.github/.*\.ya?ml$|hacs\.json$|CHANGELOG\.md$|docs/schemas/)"
)
_DOCS_ONLY_PY_RE = re.compile(r"^(README\.md$|docs/)")
_FRONTEND_RE = re.compile(
    r"^(frontend/|vitest\.config\.ts$|biome\.json$|tsconfig\.json$|"
    r"custom_components/kraut_control/frontend/|"
    r"custom_components/kraut_control/runs/export_schema\.py$|"
    r"custom_components/kraut_control/strings\.json$|"
    r"custom_components/kraut_control/translations/|"
    r"custom_components/kraut_control/locale/|"
    r"tools/generate_ws_types\.py$|tools/generate_export_schema\.py$|"
    r"tools/sync_translations\.py$|tools/generate_guide_svgs\.mjs$|"
    r"docs/schemas/|docs/images/guide/|docs/images/how-it-works-.*\.svg$)"
)
_BROWSER_RE = re.compile(
    r"^(frontend/src/|frontend/tests/browser/|vitest\.browser\.config\.ts$|"
    r"custom_components/kraut_control/frontend/schemas/|"
    r"custom_components/kraut_control/locale/|"
    r"custom_components/kraut_control/strings\.json$)"
)
_DOCS_RE = re.compile(r"(\.md$|^\.markdownlint-cli2\.jsonc$)")


def _git_lines(*args: str) -> list[str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        return []
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def collect_changed_files(base: str) -> list[str]:
    """Return sorted unique changed paths across branch commits and working tree."""
    files: set[str] = set()
    merge_base = _git_lines("merge-base", "HEAD", base)
    if merge_base:
        files.update(_git_lines("diff", "--name-only", f"{merge_base[0]}...HEAD"))
    files.update(_git_lines("diff", "--name-only", "HEAD"))
    files.update(_git_lines("ls-files", "--others", "--exclude-standard"))
    return sorted(files)


def select_targets(
    changed: list[str], *, include_browser: bool, quiet: bool
) -> tuple[list[str], bool]:
    """Map changed file paths to (make_targets, run_docs_only_pytest)."""
    if not changed:
        return [], False
    if any(_GLOBAL_RE.search(path) for path in changed):
        if include_browser:
            return ["check-full"], False
        return ["check-ai" if quiet else "check"], False

    targets: list[str] = ["hygiene"]
    has_python = any(_PYTHON_RE.search(path) for path in changed)
    docs_only_py = not has_python and any(_DOCS_ONLY_PY_RE.search(path) for path in changed)
    has_frontend = any(_FRONTEND_RE.search(path) for path in changed)
    has_browser = include_browser and any(_BROWSER_RE.search(path) for path in changed)
    has_docs = any(_DOCS_RE.search(path) for path in changed)

    if has_python:
        targets.extend(["lint", "mypy"])
    if has_frontend:
        targets.extend(["export-schema-check", "i18n-check", "js-check"])
    if has_docs:
        targets.append("docs-lint")
    if has_python:
        targets.extend(["simulate", "test"])
    if has_browser:
        targets.append("test-browser")
    return targets, docs_only_py


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="main", help="Base ref to diff against (default: main)")
    parser.add_argument("--quiet", action="store_true", help="Enable compact AI-friendly output")
    parser.add_argument("--browser", action="store_true", help="Include Chromium browser tests")
    args = parser.parse_args(argv)

    quiet = args.quiet or os.environ.get("QUIET") == "1"
    changed = collect_changed_files(args.base)
    targets, docs_only_py = select_targets(changed, include_browser=args.browser, quiet=quiet)
    if not targets and not docs_only_py:
        print(f"No changed files relative to {args.base}; nothing to check.")
        return 0

    env = os.environ.copy()
    if quiet:
        env["QUIET"] = "1"

    if targets:
        print(f"Changed files ({len(changed)}): running make {' '.join(targets)}")
        proc = subprocess.run(["make", *targets], cwd=REPO_ROOT, env=env, check=False)
        if proc.returncode != 0:
            return proc.returncode

    if docs_only_py:
        pytest_bin = REPO_ROOT / ".venv" / "bin" / "pytest"
        cmd = [
            str(pytest_bin) if pytest_bin.is_file() else "pytest",
            "-q" if quiet else "-v",
            "--no-header",
            "--tb=short",
            "tests/components/kraut_control/test_field_guide.py",
            "tests/components/kraut_control/test_strings.py",
        ]
        print("Running docs/terminology pytest subset for docs-only changes...")
        proc = subprocess.run(cmd, cwd=REPO_ROOT, env=env, check=False)
        return proc.returncode

    return 0


if __name__ == "__main__":
    sys.exit(main())
