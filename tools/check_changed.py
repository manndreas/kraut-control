"""Single source of truth for CI change classification, repo hygiene, and local selective checks."""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

_GLOBAL_RE = re.compile(
    r"^(\.github/workflows/ci\.yml|pyproject\.toml|uv\.lock|package\.json|package-lock\.json|Makefile|tools/check_changed\.py)$"
)
_HA_META_RE = re.compile(r"^(custom_components/|blueprints/|hacs\.json$|README\.md$)")
_PYTHON_RE = re.compile(
    r"^(custom_components/|tests/|tools/|blueprints/|\.github/.*\.ya?ml$|hacs\.json$|CHANGELOG\.md$|docs/schemas/)"
)
_DOCS_ONLY_PY_RE = re.compile(r"^(README\.md$|docs/)")
_FRONTEND_RE = re.compile(
    r"^(frontend/|vitest\.(?:browser\.)?config\.ts$|biome\.json$|tsconfig\.json$|"
    r"custom_components/kraut_control/frontend/|"
    r"custom_components/kraut_control/manifest\.json$|"
    r"custom_components/kraut_control/runs/export_schema\.py$|"
    r"custom_components/kraut_control/strings\.json$|"
    r"custom_components/kraut_control/translations/|"
    r"custom_components/kraut_control/locale/|"
    r"tools/_codegen\.py$|tools/generate_ws_types\.py$|tools/generate_export_schema\.py$|"
    r"tools/sync_translations\.py$|tools/generate_guide_svgs\.mjs$|"
    r"docs/schemas/|docs/images/guide/|docs/images/how-it-works-.*\.svg$)"
)
_BROWSER_RE = re.compile(
    r"^(frontend/src/|frontend/tests/browser/|frontend/tests/fixtures/|vitest\.browser\.config\.ts$|"
    r"custom_components/kraut_control/frontend/schemas/|"
    r"custom_components/kraut_control/locale/|"
    r"custom_components/kraut_control/strings\.json$)"
)
_DOCS_RE = re.compile(r"(\.md$|^\.markdownlint-cli2\.jsonc$)")
_SCREENSHOT_UI_RE = re.compile(
    r"^(frontend/src/|"
    r"custom_components/kraut_control/frontend/dashboard/|"
    r"custom_components/kraut_control/frontend/widgets/|"
    r"custom_components/kraut_control/frontend/panel\.py$|"
    r"custom_components/kraut_control/frontend/field_guide\.py$|"
    r"custom_components/kraut_control/locale/|"
    r"custom_components/kraut_control/strings\.json$)"
)
_SCREENSHOT_DOCS_RE = re.compile(r"^docs/images/screenshots/")
_WORKFLOW_USES_RE = re.compile(r"^\s*(?:-\s*)?uses:\s*['\"]?([^'\"#\s]+)['\"]?")
_PINNED_ACTION_RE = re.compile(r"^[^@]+@[0-9a-f]{40}$")


def _git_lines(*args: str, repo_root: Path = REPO_ROOT) -> list[str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=repo_root,
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        return []
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def _check_unpinned_actions(repo_root: Path) -> list[str]:
    """Return workflow action references that are not pinned to a 40-char commit SHA."""
    workflows_dir = repo_root / ".github" / "workflows"
    unpinned: list[str] = []
    if not workflows_dir.is_dir():
        return unpinned
    for wf in sorted(
        p for p in workflows_dir.iterdir() if p.is_file() and p.suffix in {".yml", ".yaml"}
    ):
        rel = wf.relative_to(repo_root).as_posix()
        for lineno, line in enumerate(wf.read_text(encoding="utf-8").splitlines(), start=1):
            match = _WORKFLOW_USES_RE.match(line)
            if not match:
                continue
            ref = match.group(1)
            if ref.startswith("./"):
                continue
            if not _PINNED_ACTION_RE.match(ref):
                unpinned.append(f"{rel}:{lineno} ({ref})")
    return unpinned


def check_hygiene(repo_root: Path = REPO_ROOT) -> list[str]:
    """Verify repository hygiene invariants (CodeQL, workflow SHA pins, tracked exec bits)."""
    errors: list[str] = []
    if not (repo_root / ".github" / "workflows" / "codeql.yml").is_file():
        errors.append("CodeQL workflow is missing (.github/workflows/codeql.yml)")

    unpinned = _check_unpinned_actions(repo_root)
    if unpinned:
        errors.append(f"Unpinned GitHub Actions (pin to a 40-char commit SHA): {unpinned[:10]}")

    proc = subprocess.run(
        ["git", "ls-files", "-s"],
        cwd=repo_root,
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        errors.append(f"git ls-files -s failed with exit code {proc.returncode}")
        return errors

    bad_exec: list[str] = []
    for line in proc.stdout.splitlines():
        mode, _oid, rest = line.split(" ", 2)
        _stage, rel_path = rest.split("\t", 1)
        if mode == "100755":
            full_path = repo_root / rel_path
            if full_path.is_file() and not full_path.read_bytes().startswith(b"#!"):
                bad_exec.append(rel_path)
    if bad_exec:
        errors.append(f"Unexpected executable bit on tracked files: {bad_exec[:10]}")
    return errors


def collect_changed_files(base: str, *, repo_root: Path = REPO_ROOT) -> list[str]:
    """Return sorted unique changed paths across branch commits and working tree."""
    files: set[str] = set()
    merge_base = _git_lines("merge-base", "HEAD", base, repo_root=repo_root)
    if merge_base:
        files.update(
            _git_lines("diff", "--name-only", f"{merge_base[0]}...HEAD", repo_root=repo_root)
        )
    files.update(_git_lines("diff", "--name-only", "HEAD", repo_root=repo_root))
    files.update(_git_lines("ls-files", "--others", "--exclude-standard", repo_root=repo_root))
    return sorted(files)


def collect_pr_changed_files(
    base_sha: str, head_sha: str, *, repo_root: Path = REPO_ROOT
) -> list[str]:
    """Return sorted unique paths changed between ``base_sha`` and ``head_sha``."""
    if not base_sha or not head_sha:
        return []
    return sorted(
        set(_git_lines("diff", "--name-only", f"{base_sha}...{head_sha}", repo_root=repo_root))
    )


def classify_changes(
    changed: Sequence[str], *, event_name: str = "pull_request"
) -> dict[str, bool]:
    """Classify changed paths into CI job trigger booleans."""
    if event_name != "pull_request" or not changed or any(_GLOBAL_RE.search(p) for p in changed):
        return {
            "ha_meta": True,
            "python": True,
            "docs_only_py": False,
            "frontend": True,
            "frontend_browser": True,
            "docs": True,
        }

    has_python = any(_PYTHON_RE.search(p) for p in changed)
    docs_only_py = not has_python and any(_DOCS_ONLY_PY_RE.search(p) for p in changed)
    return {
        "ha_meta": any(_HA_META_RE.search(p) for p in changed),
        "python": has_python,
        "docs_only_py": docs_only_py,
        "frontend": any(_FRONTEND_RE.search(p) for p in changed),
        "frontend_browser": any(_BROWSER_RE.search(p) for p in changed),
        "docs": any(_DOCS_RE.search(p) for p in changed),
    }


def find_stale_screenshot_triggers(changed: Sequence[str]) -> list[str]:
    """Return changed UI/locale paths when README screenshots were not updated alongside them."""
    if any(_SCREENSHOT_DOCS_RE.search(p) for p in changed):
        return []
    return [p for p in changed if _SCREENSHOT_UI_RE.search(p)]


def select_targets(
    changed: list[str], *, include_browser: bool, quiet: bool
) -> tuple[list[str], bool]:
    """Map changed file paths to ``(make_targets, run_docs_only_pytest)``."""
    if not changed:
        return [], False
    if any(_GLOBAL_RE.search(path) for path in changed):
        if include_browser:
            return ["check-full"], False
        return ["check-ai" if quiet else "check"], False

    flags = classify_changes(changed, event_name="pull_request")
    targets: list[str] = ["hygiene"]
    if flags["python"]:
        targets.extend(["lint", "mypy"])
    if flags["frontend"]:
        targets.extend(["export-schema-check", "i18n-check", "js-check"])
    if flags["docs"]:
        targets.append("docs-lint")
    if flags["python"]:
        targets.extend(["simulate", "test"])
    if include_browser and flags["frontend_browser"]:
        targets.append("test-browser")
    return targets, flags["docs_only_py"]


def emit_github_outputs(
    *,
    event_name: str,
    base_sha: str,
    head_sha: str,
    github_output: Path | None,
    step_summary: Path | None,
    repo_root: Path = REPO_ROOT,
) -> dict[str, bool]:
    """Compute CI path flags + non-blocking screenshot staleness hint for GitHub Actions."""
    changed = (
        collect_pr_changed_files(base_sha, head_sha, repo_root=repo_root)
        if event_name == "pull_request"
        else []
    )
    flags = classify_changes(changed, event_name=event_name)
    lines = [f"{k}={'true' if v else 'false'}" for k, v in flags.items()]
    for line in lines:
        print(line)
    if github_output is not None:
        with github_output.open("a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")

    if event_name == "pull_request":
        ui_changed = find_stale_screenshot_triggers(changed)
        if ui_changed:
            print(
                "::notice title=Screenshots may be stale::UI, dashboard, or locale files "
                "changed without updating docs/images/screenshots/. Run `make screenshots` "
                "if visible UI changed."
            )
            summary = (
                "### Screenshots May Be Stale (Non-Blocking Hint)\n\n"
                "This PR modifies frontend, dashboard, or locale files without touching "
                "`docs/images/screenshots/`.\n"
                "If the visible UI changed noticeably, refresh the light/dark screenshots "
                "with `make screenshots`.\n\n"
                "<details><summary>Changed UI / locale files</summary>\n\n"
                "```text\n" + "\n".join(ui_changed) + "\n```\n</details>\n"
            )
        else:
            summary = "Screenshot staleness check: no unreflected UI/locale changes detected.\n"
        if step_summary is not None:
            with step_summary.open("a", encoding="utf-8") as fh:
                fh.write(summary)

    return flags


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="main", help="Base ref to diff against (default: main)")
    parser.add_argument("--quiet", action="store_true", help="Enable compact AI-friendly output")
    parser.add_argument("--browser", action="store_true", help="Include Chromium browser tests")
    parser.add_argument(
        "--hygiene",
        action="store_true",
        help=(
            "Run repository hygiene checks (CodeQL workflow, workflow SHA pins, "
            "and tracked executable bits)."
        ),
    )
    parser.add_argument(
        "--github-output",
        action="store_true",
        help="Emit CI path-filter outputs to GITHUB_OUTPUT and screenshot-staleness summary.",
    )
    args = parser.parse_args(argv)

    if args.hygiene:
        errors = check_hygiene()
        if errors:
            for err in errors:
                print(f"HYGIENE ERROR: {err}", file=sys.stderr)
            return 1
        return 0

    if args.github_output:
        out_env = os.environ.get("GITHUB_OUTPUT", "").strip()
        sum_env = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
        emit_github_outputs(
            event_name=os.environ.get("EVENT_NAME", ""),
            base_sha=os.environ.get("BASE_SHA", ""),
            head_sha=os.environ.get("HEAD_SHA", ""),
            github_output=Path(out_env) if out_env else None,
            step_summary=Path(sum_env) if sum_env else None,
        )
        return 0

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
