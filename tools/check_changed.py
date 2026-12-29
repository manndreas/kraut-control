"""Single source of truth for CI change classification, repo hygiene, and local selective checks."""

from __future__ import annotations

import argparse
import contextlib
import os
import re
import stat
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Final, TextIO, TypedDict

REPO_ROOT: Final[Path] = Path(__file__).resolve().parent.parent
_EXIT_USAGE: Final[int] = 2
_MAX_REPORTED_HYGIENE_ITEMS: Final[int] = 10

_GLOBAL_RE: Final[re.Pattern[str]] = re.compile(
    r"^(?:"
    r"\.github/workflows/ci\.yml"
    r"|\.github/actions/.*"
    r"|pyproject\.toml"
    r"|uv\.lock"
    r"|package\.json"
    r"|package-lock\.json"
    r"|Makefile"
    r"|tools/check_changed\.py"
    r"|tools/ci_helpers\.py"
    r")$"
)
_HA_META_RE: Final[re.Pattern[str]] = re.compile(
    r"^(custom_components/|blueprints/|hacs\.json$|README\.md$)"
)
_PYTHON_RE: Final[re.Pattern[str]] = re.compile(
    r"^(custom_components/|tests/|tools/|blueprints/|\.github/.*\.ya?ml$|"
    r"hacs\.json$|CHANGELOG\.md$|docs/schemas/|docs/dev/ADRS\.md$)"
)
_DOCS_ONLY_PY_RE: Final[re.Pattern[str]] = re.compile(r"^([^/]+\.md$|docs/)")
_FRONTEND_RE: Final[re.Pattern[str]] = re.compile(
    r"^(frontend/|vitest\.(?:browser\.)?config\.ts$|biome\.json$|tsconfig\.json$|"
    r"custom_components/kraut_control/frontend/|"
    r"custom_components/kraut_control/manifest\.json$|"
    r"custom_components/kraut_control/runs/export_schema\.py$|"
    r"custom_components/kraut_control/strings\.json$|"
    r"custom_components/kraut_control/translations/|"
    r"custom_components/kraut_control/locale/|"
    r"tools/_atomic_io\.py$|tools/_codegen\.py$|tools/generate_ws_types\.py$|"
    r"tools/generate_export_schema\.py$|"
    r"tools/sync_translations\.py$|tools/generate_guide_svgs\.mjs$|"
    r"docs/schemas/|docs/images/guide/|docs/images/how-it-works-.*\.svg$)"
)
_BROWSER_RE: Final[re.Pattern[str]] = re.compile(
    r"^(frontend/src/|frontend/tests/browser/|frontend/tests/fixtures/|"
    r"vitest\.browser\.config\.ts$|tsconfig\.json$|"
    r"custom_components/kraut_control/frontend/schemas/|"
    r"custom_components/kraut_control/locale/|"
    r"custom_components/kraut_control/strings\.json$)"
)
_DOCS_RE: Final[re.Pattern[str]] = re.compile(r"(\.md$|^\.markdownlint-cli2\.jsonc$)")
_SCREENSHOT_UI_RE: Final[re.Pattern[str]] = re.compile(
    r"^(frontend/src/|"
    r"custom_components/kraut_control/frontend/dashboard/|"
    r"custom_components/kraut_control/frontend/widgets/|"
    r"custom_components/kraut_control/frontend/panel\.py$|"
    r"custom_components/kraut_control/frontend/field_guide\.py$|"
    r"custom_components/kraut_control/locale/|"
    r"custom_components/kraut_control/strings\.json$)"
)
_SCREENSHOT_DOCS_RE: Final[re.Pattern[str]] = re.compile(r"^docs/images/screenshots/")
_WORKFLOW_USES_RE: Final[re.Pattern[str]] = re.compile(
    r"^\s*(?:-\s*)?uses:\s*['\"]?([^'\"#\s]+)['\"]?"
)
_PINNED_ACTION_RE: Final[re.Pattern[str]] = re.compile(r"^[^@]+@[0-9a-f]{40}$")
_BACKTICK_RUN_RE: Final[re.Pattern[str]] = re.compile(r"`+")
_YAML_SUFFIXES: Final[frozenset[str]] = frozenset({".yml", ".yaml"})
_DOCS_ONLY_PYTEST_TARGETS: Final[tuple[str, ...]] = (
    "tests/components/kraut_control/test_field_guide.py",
    "tests/components/kraut_control/test_strings.py",
)
_O_NOFOLLOW: Final[int] = int(getattr(os, "O_NOFOLLOW", 0))
_O_BINARY: Final[int] = int(getattr(os, "O_BINARY", 0))


class ChangeFlags(TypedDict):
    """CI job trigger flags produced by path classification."""

    ha_meta: bool
    python: bool
    docs_only_py: bool
    frontend: bool
    frontend_browser: bool
    docs: bool


class GitCommandError(RuntimeError):
    """Raised when a required git subprocess cannot execute or exits non-zero."""


class _CliArgs(argparse.Namespace):
    """Typed argparse namespace for ``tools.check_changed``."""

    base: str = "main"
    quiet: bool = False
    browser: bool = False
    dry_run: bool = False
    hygiene: bool = False
    github_output: bool = False
    github_outputs: bool = False
    screenshot_staleness: bool = False
    event_name: str | None = None
    base_sha: str | None = None
    head_sha: str | None = None


def _normalize_path(path: str) -> str:
    """Normalize repo-relative paths to forward slashes without leading ``./``."""
    normalized = path.replace("\\", "/")
    while normalized.startswith("./"):
        normalized = normalized[2:]
    return normalized


def _format_sample(items: Sequence[str], *, limit: int = _MAX_REPORTED_HYGIENE_ITEMS) -> str:
    shown = list(items[:limit])
    extra = len(items) - len(shown)
    if extra > 0:
        return f"{shown} (+{extra} more)"
    return str(shown)


def _open_nofollow_text(path: Path) -> TextIO:
    """Open ``path`` for UTF-8 reading without following symlinks."""
    fd = os.open(path, os.O_RDONLY | _O_NOFOLLOW | _O_BINARY)
    try:
        return os.fdopen(fd, "r", encoding="utf-8")
    except BaseException:
        with contextlib.suppress(OSError):
            os.close(fd)
        raise


def _read_text_nofollow(path: Path) -> str:
    """Read UTF-8 text from ``path`` without following symlinks."""
    with _open_nofollow_text(path) as fh:
        return fh.read()


def _resolve_repo_root(repo_root: Path | None) -> Path:
    return REPO_ROOT if repo_root is None else repo_root


def _is_regular_file(path: Path) -> bool:
    """Return True when ``path`` exists as a regular file without following symlinks."""
    try:
        return stat.S_ISREG(os.lstat(path).st_mode)
    except OSError:
        return False


def _is_regular_dir(path: Path) -> bool:
    """Return True when ``path`` exists as a real directory without following symlinks."""
    try:
        return stat.S_ISDIR(os.lstat(path).st_mode)
    except OSError:
        return False


def _has_regular_repo_file(repo_root: Path, parts: Sequence[str]) -> bool:
    """Return True when every intermediate segment is a real dir and leaf is a regular file."""
    current = repo_root
    for segment in parts[:-1]:
        current = current / segment
        if not _is_regular_dir(current):
            return False
    return _is_regular_file(current / parts[-1])


def _starts_with_shebang(path: Path) -> bool:
    """Read at most 2 bytes without following symlinks and report whether ``path`` starts with ``#!``."""
    flags = os.O_RDONLY | _O_NOFOLLOW | _O_BINARY
    try:
        fd = os.open(path, flags)
    except OSError:
        return False
    with os.fdopen(fd, "rb") as fh:
        return fh.read(2) == b"#!"


def _validate_git_ref(ref: str, *, label: str) -> str:
    """Reject empty, control-char, or option-like git ref arguments."""
    if not ref or ref.startswith("-") or "\0" in ref or "\n" in ref or "\r" in ref:
        raise ValueError(f"Invalid git {label}: {ref!r}")
    return ref


def _run_git(*args: str, repo_root: Path | None = None) -> str:
    """Run git with unquoted paths enabled and return stdout, failing closed on errors."""
    root = _resolve_repo_root(repo_root)
    # Disable core.quotepath so non-ASCII paths never get C-escaped regardless of git config.
    cmd = ["git", "-c", "core.quotepath=false", *args]
    try:
        proc = subprocess.run(
            cmd,
            cwd=root,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="surrogateescape",
            check=False,
        )
    except OSError as exc:
        raise GitCommandError(f"Failed to execute `git {' '.join(args)}`: {exc}") from exc
    if proc.returncode != 0:
        detail = proc.stderr.strip()
        suffix = f": {detail}" if detail else ""
        raise GitCommandError(
            f"`git {' '.join(args)}` failed with exit code {proc.returncode}{suffix}"
        )
    return proc.stdout


def _git_nul_paths(*args: str, repo_root: Path | None = None) -> list[str]:
    """Run a NUL-delimited (``-z``) git command and return non-empty entries verbatim."""
    stdout = _run_git(*args, repo_root=repo_root)
    return [entry for entry in stdout.split("\0") if entry]


def _iter_action_yaml_files(repo_root: Path) -> list[Path]:
    """Return sorted regular YAML files under ``.github/workflows`` and ``.github/actions``."""
    github_dir = repo_root / ".github"
    if not _is_regular_dir(github_dir):
        return []

    files: list[Path] = []
    workflows_dir = github_dir / "workflows"
    if _is_regular_dir(workflows_dir):
        for child in sorted(workflows_dir.iterdir()):
            if _is_regular_file(child) and child.suffix.lower() in _YAML_SUFFIXES:
                files.append(child)

    actions_dir = github_dir / "actions"
    if _is_regular_dir(actions_dir):
        for dirpath, dirnames, filenames in os.walk(actions_dir, followlinks=False):
            current = Path(dirpath)
            dirnames[:] = sorted(d for d in dirnames if _is_regular_dir(current / d))
            for name in sorted(filenames):
                candidate = current / name
                if _is_regular_file(candidate) and candidate.suffix.lower() in _YAML_SUFFIXES:
                    files.append(candidate)
    return files


def _check_unpinned_actions(repo_root: Path) -> list[str]:
    """Return workflow or composite-action references not pinned to a 40-char commit SHA."""
    unpinned: list[str] = []
    for yaml_file in _iter_action_yaml_files(repo_root):
        rel = yaml_file.relative_to(repo_root).as_posix()
        try:
            content = _read_text_nofollow(yaml_file)
        except (OSError, UnicodeDecodeError) as exc:
            unpinned.append(f"{rel} (unreadable: {exc})")
            continue
        for lineno, line in enumerate(content.splitlines(), start=1):
            match = _WORKFLOW_USES_RE.match(line)
            if not match:
                continue
            ref = match.group(1)
            if ref.startswith("./"):
                continue
            if not _PINNED_ACTION_RE.match(ref):
                unpinned.append(f"{rel}:{lineno} ({ref})")
    return unpinned


def _check_tracked_exec_bits(repo_root: Path) -> list[str]:
    """Verify tracked ``100755`` files are regular scripts starting with a ``#!`` shebang."""
    try:
        entries = _git_nul_paths("ls-files", "-z", "-s", repo_root=repo_root)
    except GitCommandError as exc:
        return [str(exc)]

    errors: list[str] = []
    bad_exec: list[str] = []
    for entry in entries:
        meta, sep, rel_path = entry.partition("\t")
        if not sep:
            errors.append(f"Unexpected `git ls-files -z -s` record: {entry!r}")
            continue
        mode = meta.split(" ", 1)[0]
        if mode != "100755":
            continue
        rel = Path(rel_path)
        if not rel.parts or rel.is_absolute() or ".." in rel.parts:
            bad_exec.append(rel_path)
            continue
        if _has_regular_repo_file(repo_root, rel.parts) and not _starts_with_shebang(
            repo_root / rel
        ):
            bad_exec.append(rel_path)
    if bad_exec:
        errors.append(f"Unexpected executable bit on tracked files: {_format_sample(bad_exec)}")
    return errors


def check_hygiene(repo_root: Path | None = None) -> list[str]:
    """Verify repository hygiene invariants (CodeQL, action SHA pins, tracked exec bits)."""
    root = _resolve_repo_root(repo_root)
    errors: list[str] = []
    if not _has_regular_repo_file(root, (".github", "workflows", "codeql.yml")):
        errors.append("CodeQL workflow is missing (.github/workflows/codeql.yml)")

    unpinned = _check_unpinned_actions(root)
    if unpinned:
        errors.append(
            f"Unpinned GitHub Actions (pin to a 40-char commit SHA): {_format_sample(unpinned)}"
        )

    errors.extend(_check_tracked_exec_bits(root))
    return errors


def collect_changed_files(base: str, *, repo_root: Path | None = None) -> list[str]:
    """Return sorted unique changed paths across branch commits, index, and working tree."""
    _validate_git_ref(base, label="base ref")
    root = _resolve_repo_root(repo_root)
    merge_base_lines = [
        line.strip()
        for line in _run_git("merge-base", "--", "HEAD", base, repo_root=root).splitlines()
        if line.strip()
    ]
    if not merge_base_lines:
        raise GitCommandError(f"`git merge-base -- HEAD {base}` returned empty output")
    merge_base = _validate_git_ref(merge_base_lines[0], label="merge-base")

    files: set[str] = set()
    # Use --no-renames so moves out of a watched tree still trigger that tree's checks.
    files.update(
        _git_nul_paths(
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            "--end-of-options",
            f"{merge_base}..HEAD",
            "--",
            repo_root=root,
        )
    )
    files.update(
        _git_nul_paths(
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            "HEAD",
            "--",
            repo_root=root,
        )
    )
    files.update(
        _git_nul_paths(
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            "--cached",
            "HEAD",
            "--",
            repo_root=root,
        )
    )
    files.update(_git_nul_paths("ls-files", "-z", "--others", "--exclude-standard", repo_root=root))
    return sorted(files)


def collect_pr_changed_files(
    base_sha: str, head_sha: str, *, repo_root: Path | None = None
) -> list[str]:
    """Return sorted unique paths changed between ``base_sha`` and ``head_sha``."""
    if not base_sha or not head_sha:
        return []
    _validate_git_ref(base_sha, label="base_sha")
    _validate_git_ref(head_sha, label="head_sha")
    root = _resolve_repo_root(repo_root)
    return sorted(
        set(
            _git_nul_paths(
                "diff",
                "--name-only",
                "--no-renames",
                "-z",
                "--end-of-options",
                f"{base_sha}...{head_sha}",
                "--",
                repo_root=root,
            )
        )
    )


def classify_changes(changed: Sequence[str], *, event_name: str = "pull_request") -> ChangeFlags:
    """Classify changed paths into CI job trigger booleans."""
    normalized = [_normalize_path(p) for p in changed]
    if (
        event_name != "pull_request"
        or not normalized
        or any(_GLOBAL_RE.search(p) for p in normalized)
    ):
        return {
            "ha_meta": True,
            "python": True,
            "docs_only_py": False,
            "frontend": True,
            "frontend_browser": True,
            "docs": True,
        }

    has_python = any(_PYTHON_RE.search(p) for p in normalized)
    docs_only_py = not has_python and any(_DOCS_ONLY_PY_RE.search(p) for p in normalized)
    return {
        "ha_meta": any(_HA_META_RE.search(p) for p in normalized),
        "python": has_python,
        "docs_only_py": docs_only_py,
        "frontend": any(_FRONTEND_RE.search(p) for p in normalized),
        "frontend_browser": any(_BROWSER_RE.search(p) for p in normalized),
        "docs": any(_DOCS_RE.search(p) for p in normalized),
    }


def find_stale_screenshot_triggers(changed: Sequence[str]) -> list[str]:
    """Return changed UI/locale paths when README screenshots were not updated alongside them."""
    normalized = [_normalize_path(p) for p in changed]
    if any(_SCREENSHOT_DOCS_RE.search(p) for p in normalized):
        return []
    return [p for p in normalized if _SCREENSHOT_UI_RE.search(p)]


def select_targets(
    changed: Sequence[str], *, include_browser: bool, quiet: bool
) -> tuple[list[str], bool]:
    """Map changed file paths to ``(make_targets, run_docs_only_pytest)``."""
    normalized = [_normalize_path(p) for p in changed]
    if not normalized:
        return [], False
    if any(_GLOBAL_RE.search(path) for path in normalized):
        if include_browser:
            return ["check-full"], False
        return ["check-ai" if quiet else "check"], False

    flags = classify_changes(normalized, event_name="pull_request")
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


def _append_text(path: Path, content: str) -> None:
    """Append UTF-8 text to ``path`` without following symlinks, preserving line boundaries."""
    if path.is_symlink():
        raise OSError(f"Refusing to write through symlink: {path}")
    flags = os.O_RDWR | os.O_CREAT | os.O_APPEND | _O_NOFOLLOW | _O_BINARY
    fd = os.open(path, flags, 0o600)
    payload = content.encode("utf-8", errors="replace")
    with os.fdopen(fd, "r+b") as fh:
        fh.seek(0, os.SEEK_END)
        if fh.tell() > 0:
            fh.seek(-1, os.SEEK_END)
            if fh.read(1) != b"\n":
                payload = b"\n" + payload
        fh.write(payload)


def _format_stale_screenshot_summary(ui_changed: Sequence[str]) -> str:
    """Build a fenced Markdown details block safe against backticks or newlines in paths."""
    safe_paths = [p.replace("\r", "\\r").replace("\n", "\\n") for p in ui_changed]
    rendered = "\n".join(safe_paths)
    max_ticks = max((len(m.group(0)) for m in _BACKTICK_RUN_RE.finditer(rendered)), default=0)
    fence = "`" * max(3, max_ticks + 1)
    return (
        "### Screenshots May Be Stale (Non-Blocking Hint)\n\n"
        "This PR modifies frontend, dashboard, or locale files without touching "
        "`docs/images/screenshots/`.\n"
        "If the visible UI changed noticeably, refresh the light/dark screenshots "
        "with `make screenshots`.\n\n"
        "<details><summary>Changed UI / locale files</summary>\n\n"
        f"{fence}text\n{rendered}\n{fence}\n</details>\n"
    )


def _emit_screenshot_staleness(changed: Sequence[str], *, step_summary: Path | None) -> None:
    ui_changed = find_stale_screenshot_triggers(changed)
    if ui_changed:
        print(
            "::notice title=Screenshots may be stale::UI, dashboard, or locale files "
            "changed without updating docs/images/screenshots/. Run `make screenshots` "
            "if visible UI changed."
        )
        summary = _format_stale_screenshot_summary(ui_changed)
    else:
        summary = "Screenshot staleness check: no unreflected UI/locale changes detected.\n"
    if step_summary is not None:
        _append_text(step_summary, summary)


def emit_github_outputs(
    *,
    event_name: str,
    base_sha: str,
    head_sha: str,
    github_output: Path | None,
    step_summary: Path | None,
    repo_root: Path | None = None,
    include_screenshot_staleness: bool = True,
) -> ChangeFlags:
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
        _append_text(github_output, "\n".join(lines) + "\n")

    if event_name == "pull_request" and include_screenshot_staleness:
        _emit_screenshot_staleness(changed, step_summary=step_summary)

    return flags


def _build_parser() -> argparse.ArgumentParser:
    # Disable prefix abbreviation so `--github-output` vs `--github-outputs` stay unambiguous.
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--base", default="main", help="Base ref to diff against (default: main)")
    parser.add_argument("--quiet", action="store_true", help="Enable compact AI-friendly output")
    parser.add_argument("--browser", action="store_true", help="Include Chromium browser tests")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print detected changed files and selected make targets without running make.",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--hygiene",
        action="store_true",
        help=(
            "Run repository hygiene checks (CodeQL workflow, workflow/action SHA pins, "
            "and tracked executable bits)."
        ),
    )
    mode.add_argument(
        "--github-output",
        action="store_true",
        help=(
            "Single-pass CI mode: emit CI path-filter outputs to GITHUB_OUTPUT and "
            "screenshot-staleness summary in one git diff pass."
        ),
    )
    mode.add_argument(
        "--github-outputs",
        action="store_true",
        help="Emit CI path-filter outputs to GITHUB_OUTPUT without screenshot staleness output.",
    )
    mode.add_argument(
        "--screenshot-staleness",
        action="store_true",
        help="Emit a non-blocking GitHub notice/summary when UI/locale changed without screenshots.",
    )
    parser.add_argument(
        "--event-name",
        default=None,
        help="GitHub Actions event name (defaults to $EVENT_NAME).",
    )
    parser.add_argument(
        "--base-sha",
        default=None,
        help="Pull request base commit SHA (defaults to $BASE_SHA).",
    )
    parser.add_argument(
        "--head-sha",
        default=None,
        help="Pull request head commit SHA (defaults to $HEAD_SHA).",
    )
    return parser


def _resolve_ci_event_and_shas(args: _CliArgs) -> tuple[str, str, str]:
    """Resolve CI event name and base/head SHAs from explicit CLI flags or environment variables."""
    event_name = os.environ.get("EVENT_NAME", "") if args.event_name is None else args.event_name
    base_sha = (os.environ.get("BASE_SHA", "") if args.base_sha is None else args.base_sha).strip()
    head_sha = (os.environ.get("HEAD_SHA", "") if args.head_sha is None else args.head_sha).strip()
    if event_name == "pull_request" and bool(base_sha) != bool(head_sha):
        raise ValueError("--base-sha and --head-sha must either both be provided or both omitted")
    return event_name, base_sha, head_sha


def _run_tool(cmd: Sequence[str], *, cwd: Path, env: dict[str, str]) -> int:
    """Execute a local check command and return its exit code (1 on OS launch failure)."""
    try:
        proc = subprocess.run(list(cmd), cwd=cwd, env=env, check=False)
    except OSError as exc:
        print(f"ERROR: Failed to execute `{cmd[0]}`: {exc}", file=sys.stderr)
        return 1
    return proc.returncode


def _dispatch_ci_mode(args: _CliArgs) -> int:
    out_env = os.environ.get("GITHUB_OUTPUT", "").strip()
    sum_env = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    github_output = Path(out_env) if out_env else None
    step_summary = Path(sum_env) if sum_env else None
    try:
        event_name, base_sha, head_sha = _resolve_ci_event_and_shas(args)
        if args.github_output:
            emit_github_outputs(
                event_name=event_name,
                base_sha=base_sha,
                head_sha=head_sha,
                github_output=github_output,
                step_summary=step_summary,
            )
            return 0
        if args.github_outputs:
            emit_github_outputs(
                event_name=event_name,
                base_sha=base_sha,
                head_sha=head_sha,
                github_output=github_output,
                step_summary=None,
                include_screenshot_staleness=False,
            )
            return 0
        if event_name == "pull_request":
            changed = (
                collect_pr_changed_files(base_sha, head_sha)
                if base_sha and head_sha
                else collect_changed_files(args.base)
            )
            _emit_screenshot_staleness(changed, step_summary=step_summary)
        return 0
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return _EXIT_USAGE
    except (GitCommandError, OSError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


def _run_local_checks(args: _CliArgs) -> int:
    quiet = args.quiet or os.environ.get("QUIET") == "1"
    try:
        changed = collect_changed_files(args.base)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return _EXIT_USAGE
    except GitCommandError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    targets, docs_only_py = select_targets(changed, include_browser=args.browser, quiet=quiet)
    if not targets:
        print(f"No changed files relative to {args.base}; nothing to check.")
        return 0

    if args.dry_run:
        quiet_prefix = "QUIET=1 " if quiet else ""
        extra = f" && pytest {' '.join(_DOCS_ONLY_PYTEST_TARGETS)}" if docs_only_py else ""
        print(
            f"[dry-run] Changed files ({len(changed)}): "
            f"would run {quiet_prefix}make {' '.join(targets)}{extra}"
        )
        for path in changed:
            print(f"  {path}")
        return 0

    env = os.environ.copy()
    if quiet:
        env["QUIET"] = "1"

    print(f"Changed files ({len(changed)}): running make {' '.join(targets)}", flush=True)
    rc = _run_tool(["make", *targets], cwd=REPO_ROOT, env=env)
    if rc != 0:
        return rc

    if docs_only_py:
        pytest_bin = REPO_ROOT / ".venv" / "bin" / "pytest"
        cmd = [
            str(pytest_bin) if pytest_bin.is_file() else "pytest",
            "-q" if quiet else "-v",
            "--no-header",
            "--tb=short",
            *_DOCS_ONLY_PYTEST_TARGETS,
        ]
        print("Running docs/terminology pytest subset for docs-only changes...", flush=True)
        return _run_tool(cmd, cwd=REPO_ROOT, env=env)

    return 0


def main(argv: Sequence[str] | None = None) -> int:
    args = _build_parser().parse_args(argv, namespace=_CliArgs())

    if args.hygiene:
        errors = check_hygiene()
        if errors:
            for err in errors:
                print(f"HYGIENE ERROR: {err}", file=sys.stderr)
            return 1
        return 0

    if args.github_output or args.github_outputs or args.screenshot_staleness:
        return _dispatch_ci_mode(args)

    return _run_local_checks(args)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
