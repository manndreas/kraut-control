"""Validate, push, open a PR, and arm GitHub auto-merge for the current topic branch."""

from __future__ import annotations

import argparse
import json
import os
import shlex
import subprocess
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Final

__all__ = (
    "REPO_ROOT",
    "ShipCommandError",
    "ShipError",
    "ShipValidationError",
    "main",
)

REPO_ROOT: Final[Path] = Path(__file__).resolve().parent.parent

_EXIT_OK: Final[int] = 0
_EXIT_ERROR: Final[int] = 1
_EXIT_USAGE: Final[int] = 2
_EXIT_TIMEOUT: Final[int] = 124
_EXIT_NOT_FOUND: Final[int] = 127
_EXIT_INTERRUPT: Final[int] = 130

# GitHub CLI documents exit code 4 specifically for missing/expired authentication.
_GH_AUTH_EXIT_CODE: Final[int] = 4

_GIT_QUERY_TIMEOUT_SECONDS: Final[float] = 30.0
_GIT_WRITE_TIMEOUT_SECONDS: Final[float] = 120.0
_GH_QUERY_TIMEOUT_SECONDS: Final[float] = 30.0
_GH_WRITE_TIMEOUT_SECONDS: Final[float] = 120.0
_MAKE_TIMEOUT_SECONDS: Final[float] = 1800.0

_REMOTE_NAME: Final[str] = "origin"
_REFS_HEADS_PREFIX: Final[str] = "refs/heads/"
_PROTECTED_BRANCHES_LOWER: Final[frozenset[str]] = frozenset({"main", "master"})

# Porcelain v1 XY status codes that indicate unresolved merge conflicts.
_UNMERGED_STATUS_CODES: Final[frozenset[str]] = frozenset(
    {"DD", "AU", "UD", "UA", "DU", "AA", "UU"}
)

# Per-worktree git-dir markers for interrupted multi-step repository operations.
# Note: ``REBASE_HEAD`` is intentionally omitted because Git leaves it behind as
# a historical ref after ``git rebase --continue`` completes; ``rebase-merge`` and
# ``rebase-apply`` are the authoritative in-progress rebase directories.
_GIT_STATE_MARKERS: Final[tuple[tuple[str, str], ...]] = (
    ("MERGE_HEAD", "merge"),
    ("rebase-merge", "rebase"),
    ("rebase-apply", "rebase"),
    ("CHERRY_PICK_HEAD", "cherry-pick"),
    ("REVERT_HEAD", "revert"),
    ("BISECT_LOG", "bisect"),
)

# Characters forbidden in git branch ref names per git-check-ref-format(1).
_FORBIDDEN_BRANCH_CHARS: Final[frozenset[str]] = frozenset(" ~^:?*[\\")


class ShipError(RuntimeError):
    """Base error raised by ``tools.ship_pr`` with a structured CLI exit code."""

    def __init__(self, message: str, *, exit_code: int = _EXIT_ERROR) -> None:
        super().__init__(message)
        self.exit_code: Final[int] = exit_code


class ShipValidationError(ShipError):
    """Raised when CLI options or local repository state are unsafe to ship."""

    def __init__(self, message: str) -> None:
        super().__init__(message, exit_code=_EXIT_USAGE)


class ShipCommandError(ShipError):
    """Raised when an external command cannot execute, times out, or fails."""


class _CliArgs(argparse.Namespace):
    """Typed argparse namespace for :func:`main`."""

    sync: bool = False
    full: bool = False
    skip_check: bool = False
    commit: str | None = None
    title: str | None = None
    body: str | None = None
    no_auto_merge: bool = False
    dry_run: bool = False


def _normalize_exit_code(returncode: int) -> int:
    """Convert negative POSIX signal return codes to ``128 + signal``."""
    if returncode < 0:
        return 128 + (-returncode)
    return returncode


def _render_cmd(cmd: Sequence[str]) -> str:
    """Render a command vector using POSIX shell quoting for progress and dry-run logs."""
    return shlex.join(cmd)


def _gh_env() -> dict[str, str]:
    """Return environment with GitHub CLI interactive prompts disabled."""
    env = os.environ.copy()
    env["GH_PROMPT_DISABLED"] = "1"
    return env


def _run(
    cmd: Sequence[str],
    *,
    env: Mapping[str, str] | None = None,
    dry_run: bool = False,
    timeout: float = _GIT_WRITE_TIMEOUT_SECONDS,
) -> int:
    if not cmd:
        raise ValueError("Command sequence must not be empty")
    argv = list(cmd)
    rendered = _render_cmd(argv)
    if dry_run:
        print(f"[dry-run] {rendered}")
        return _EXIT_OK
    print(f"==> {rendered}", flush=True)
    try:
        proc = subprocess.run(
            argv,
            cwd=REPO_ROOT,
            env=dict(env) if env is not None else None,
            check=False,
            timeout=timeout,
        )
    except FileNotFoundError:
        print(f"ERROR: Required command '{argv[0]}' was not found on PATH.", file=sys.stderr)
        return _EXIT_NOT_FOUND
    except subprocess.TimeoutExpired:
        print(
            f"ERROR: Command timed out after {timeout:g}s: {rendered}",
            file=sys.stderr,
        )
        return _EXIT_TIMEOUT
    except OSError as exc:
        print(f"ERROR: Failed to execute `{rendered}`: {exc}", file=sys.stderr)
        return _EXIT_ERROR
    rc = _normalize_exit_code(proc.returncode)
    if argv[0] == "gh" and rc == _GH_AUTH_EXIT_CODE:
        print(
            "ERROR: GitHub CLI authentication required (run `gh auth login`).",
            file=sys.stderr,
        )
    return rc


def _capture(
    cmd: Sequence[str],
    *,
    env: Mapping[str, str] | None = None,
    timeout: float = _GIT_QUERY_TIMEOUT_SECONDS,
) -> subprocess.CompletedProcess[str]:
    if not cmd:
        raise ValueError("Command sequence must not be empty")
    argv = list(cmd)
    rendered = _render_cmd(argv)
    try:
        return subprocess.run(
            argv,
            cwd=REPO_ROOT,
            env=dict(env) if env is not None else None,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
            timeout=timeout,
        )
    except FileNotFoundError as exc:
        raise ShipCommandError(
            f"Required command '{argv[0]}' was not found on PATH.",
            exit_code=_EXIT_NOT_FOUND,
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise ShipCommandError(
            f"Command timed out after {timeout:g}s: {rendered}",
            exit_code=_EXIT_TIMEOUT,
        ) from exc
    except OSError as exc:
        raise ShipCommandError(f"Failed to execute `{rendered}`: {exc}") from exc


def _is_valid_branch_name(branch: str) -> bool:
    """Return True when ``branch`` satisfies ``git-check-ref-format --branch`` rules."""
    if not branch or branch == "@" or branch.startswith("-") or branch.endswith("."):
        return False
    if ".." in branch or "@{" in branch:
        return False
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F or ch in _FORBIDDEN_BRANCH_CHARS for ch in branch):
        return False
    return all(
        seg and not seg.startswith(".") and not seg.endswith(".lock") for seg in branch.split("/")
    )


def _validate_branch_name(branch: str, *, default_branch: str | None = None) -> str:
    """Reject protected default branches, detached HEAD, or malformed git branch names."""
    if (
        branch == "HEAD"
        or branch.lower() in _PROTECTED_BRANCHES_LOWER
        or (default_branch is not None and branch == default_branch)
    ):
        raise ShipValidationError(f"Refusing to ship from '{branch}'. Create a topic branch first.")
    if not _is_valid_branch_name(branch):
        raise ShipValidationError(f"Refusing to ship from invalid branch name: {branch!r}.")
    return branch


def _origin_default_branch() -> str | None:
    """Return the remote default branch name from ``refs/remotes/origin/HEAD``, or ``None``."""
    proc = _capture(
        ["git", "symbolic-ref", "--quiet", "--short", f"refs/remotes/{_REMOTE_NAME}/HEAD"],
        timeout=_GIT_QUERY_TIMEOUT_SECONDS,
    )
    if proc.returncode != 0:
        return None
    ref = proc.stdout.strip()
    prefix = f"{_REMOTE_NAME}/"
    if ref.startswith(prefix):
        return ref.removeprefix(prefix) or None
    return ref or None


def _current_branch() -> str:
    # --symbolic-full-name avoids tag/branch ambiguity (e.g. a 'main' tag making
    # --abbrev-ref return 'heads/main' and bypassing the protected-branch check).
    proc = _capture(["git", "rev-parse", "--symbolic-full-name", "HEAD"])
    if proc.returncode != 0:
        raise ShipCommandError(proc.stderr.strip() or "Failed to determine git branch")
    ref = proc.stdout.strip()
    if ref == "HEAD":
        return "HEAD"
    if ref.startswith(_REFS_HEADS_PREFIX):
        return ref.removeprefix(_REFS_HEADS_PREFIX)
    raise ShipCommandError(f"Unexpected symbolic ref for HEAD: {ref!r}")


def _in_progress_git_operation() -> str | None:
    """Return the active multi-step git operation name (merge/rebase/...) or ``None``."""
    proc = _capture(["git", "rev-parse", "--git-dir"])
    if proc.returncode != 0:
        raise ShipCommandError(proc.stderr.strip() or "Failed to locate git metadata directory")
    raw_git_dir = proc.stdout.strip()
    if not raw_git_dir:
        raise ShipCommandError("Failed to locate git metadata directory")
    git_dir = Path(raw_git_dir)
    if not git_dir.is_absolute():
        git_dir = REPO_ROOT / git_dir
    for marker, operation in _GIT_STATE_MARKERS:
        if (git_dir / marker).exists():
            return operation
    return None


def _working_tree_dirty() -> bool:
    """Return True if tracked or untracked changes exist; fail closed on conflicts or git error."""
    # Force --untracked-files=normal so status agrees with `git add -A` regardless of git config.
    proc = _capture(["git", "status", "--porcelain", "--untracked-files=normal"])
    if proc.returncode != 0:
        raise ShipCommandError(proc.stderr.strip() or "Failed to inspect git working tree status")
    # Preserve leading spaces on each line so the 2-column XY porcelain status stays aligned.
    lines = [line for line in proc.stdout.splitlines() if line]
    if any(len(line) >= 2 and line[:2] in _UNMERGED_STATUS_CODES for line in lines):
        raise ShipValidationError(
            "Working tree has unresolved merge conflicts. Resolve them before shipping."
        )
    return bool(lines)


def _existing_pr_url() -> str | None:
    """Return the URL of an open PR for the current branch, or ``None`` if none exists."""
    proc = _capture(
        ["gh", "pr", "view", "--json", "url,state"],
        env=_gh_env(),
        timeout=_GH_QUERY_TIMEOUT_SECONDS,
    )
    if proc.returncode == _GH_AUTH_EXIT_CODE:
        raise ShipCommandError(
            proc.stderr.strip() or "GitHub CLI authentication required (run `gh auth login`).",
            exit_code=_GH_AUTH_EXIT_CODE,
        )
    if proc.returncode != 0:
        return None
    try:
        raw: object = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ShipCommandError(f"Failed to parse JSON output from `gh pr view`: {exc}") from exc
    if not isinstance(raw, dict):
        raise ShipCommandError("Unexpected JSON output from `gh pr view`: expected an object.")
    state: object = raw.get("state")
    if state != "OPEN":
        return None
    url: object = raw.get("url")
    if not isinstance(url, str) or not url.strip():
        raise ShipCommandError("Unexpected JSON output from `gh pr view`: missing PR URL.")
    return url.strip()


def _build_parser() -> argparse.ArgumentParser:
    # Disable prefix abbreviation so partial flags like `--com` or `--dry` fail explicitly.
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--sync", action="store_true", help="Run `make sync` before checks")
    parser.add_argument(
        "--full", action="store_true", help="Run `make check-full` instead of `make check-ai`"
    )
    parser.add_argument("--skip-check", action="store_true", help="Skip local validation checks")
    parser.add_argument("--commit", metavar="MSG", help="Stage all changes and commit with MSG")
    parser.add_argument(
        "--title",
        help="Pull request title (defaults to commit subject via --fill; updates an existing PR)",
    )
    parser.add_argument(
        "--body",
        help="Pull request body (defaults to commit body via --fill; updates an existing PR)",
    )
    parser.add_argument(
        "--no-auto-merge", action="store_true", help="Do not arm `gh pr merge --auto --squash`"
    )
    parser.add_argument("--dry-run", action="store_true", help="Print commands without executing")
    return parser


def _parse_args(argv: Sequence[str] | None) -> _CliArgs:
    return _build_parser().parse_args(argv, namespace=_CliArgs())


def _validate_args(args: _CliArgs) -> None:
    if args.full and args.skip_check:
        raise ShipValidationError("--full cannot be combined with --skip-check.")
    if args.commit is not None and ("\x00" in args.commit or not args.commit.strip()):
        raise ShipValidationError("--commit message must be non-empty and contain no NUL bytes.")
    if args.title is not None and (
        "\x00" in args.title or "\n" in args.title or "\r" in args.title or not args.title.strip()
    ):
        raise ShipValidationError("--title must be a single non-empty line without NUL bytes.")
    if args.body is not None and "\x00" in args.body:
        raise ShipValidationError("--body must not contain NUL bytes.")


def _run_local_checks(args: _CliArgs) -> int:
    """Run requested local sync and validation Make targets with ``QUIET=1``."""
    make_env = os.environ.copy()
    if not make_env.get("QUIET"):
        make_env["QUIET"] = "1"
    if args.sync:
        sync_rc = _run(
            ["make", "sync"], env=make_env, dry_run=args.dry_run, timeout=_MAKE_TIMEOUT_SECONDS
        )
        if sync_rc != _EXIT_OK:
            return sync_rc
        if args.commit is None and not args.dry_run and _working_tree_dirty():
            raise ShipValidationError(
                "Working tree has uncommitted changes. Commit them or pass --commit MSG."
            )
    if not args.skip_check:
        check_target = "check-full" if args.full else "check-ai"
        return _run(
            ["make", check_target],
            env=make_env,
            dry_run=args.dry_run,
            timeout=_MAKE_TIMEOUT_SECONDS,
        )
    return _EXIT_OK


def _commit_if_requested(commit_msg: str | None, *, dry_run: bool) -> int:
    dirty = _working_tree_dirty()
    if commit_msg is not None:
        if not dirty:
            print("Working tree is clean; skipping commit.")
            return _EXIT_OK
        add_rc = _run(["git", "add", "-A"], dry_run=dry_run, timeout=_GIT_WRITE_TIMEOUT_SECONDS)
        if add_rc != _EXIT_OK:
            return add_rc
        return _run(
            ["git", "commit", "-m", commit_msg],
            dry_run=dry_run,
            timeout=_GIT_WRITE_TIMEOUT_SECONDS,
        )
    if dirty and not dry_run:
        raise ShipValidationError(
            "Working tree has uncommitted changes. Commit them or pass --commit MSG."
        )
    return _EXIT_OK


def _pr_metadata_flags(title: str | None, body: str | None) -> list[str]:
    flags: list[str] = []
    if title is not None:
        flags.extend(["--title", title])
    if body is not None:
        flags.extend(["--body", body])
    return flags


def _ensure_pr(title: str | None, body: str | None, *, dry_run: bool) -> int:
    metadata_flags = _pr_metadata_flags(title, body)
    pr_url = None if dry_run else _existing_pr_url()
    if pr_url is not None:
        print(f"Using existing open PR: {pr_url}")
        if not metadata_flags:
            return _EXIT_OK
        return _run(
            ["gh", "pr", "edit", pr_url, *metadata_flags],
            env=_gh_env(),
            dry_run=dry_run,
            timeout=_GH_WRITE_TIMEOUT_SECONDS,
        )
    create_cmd = ["gh", "pr", "create"]
    if title is not None:
        create_cmd.extend(["--title", title, "--body", body if body is not None else ""])
    elif body is not None:
        create_cmd.extend(["--fill", "--body", body])
    else:
        create_cmd.append("--fill")
    return _run(create_cmd, env=_gh_env(), dry_run=dry_run, timeout=_GH_WRITE_TIMEOUT_SECONDS)


def _run_ship(args: _CliArgs) -> int:
    _validate_args(args)
    raw_branch = _current_branch()
    default_branch = (
        None
        if raw_branch == "HEAD" or raw_branch.lower() in _PROTECTED_BRANCHES_LOWER
        else _origin_default_branch()
    )
    branch = _validate_branch_name(raw_branch, default_branch=default_branch)

    active_op = _in_progress_git_operation()
    if active_op is not None:
        raise ShipValidationError(
            f"Git {active_op} is currently in progress. Finish or abort it before shipping."
        )

    # Check conflicts and already-dirty trees before spending minutes on local Make targets.
    if args.sync or not args.skip_check:
        initial_dirty = _working_tree_dirty()
        if initial_dirty and args.commit is None and not args.sync and not args.dry_run:
            raise ShipValidationError(
                "Working tree has uncommitted changes. Commit them or pass --commit MSG."
            )

    checks_rc = _run_local_checks(args)
    if checks_rc != _EXIT_OK:
        return checks_rc

    commit_rc = _commit_if_requested(args.commit, dry_run=args.dry_run)
    if commit_rc != _EXIT_OK:
        return commit_rc

    # Explicit refs/heads/<branch> + `--` avoids tag/branch ambiguity and option injection.
    push_rc = _run(
        ["git", "push", "-u", _REMOTE_NAME, "--", f"{_REFS_HEADS_PREFIX}{branch}"],
        dry_run=args.dry_run,
        timeout=_GIT_WRITE_TIMEOUT_SECONDS,
    )
    if push_rc != _EXIT_OK:
        return push_rc

    pr_rc = _ensure_pr(args.title, args.body, dry_run=args.dry_run)
    if pr_rc != _EXIT_OK:
        return pr_rc

    if not args.no_auto_merge:
        return _run(
            ["gh", "pr", "merge", "--auto", "--squash"],
            env=_gh_env(),
            dry_run=args.dry_run,
            timeout=_GH_WRITE_TIMEOUT_SECONDS,
        )
    return _EXIT_OK


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for validating, pushing, opening a PR, and arming auto-merge."""
    args = _parse_args(argv)
    try:
        return _run_ship(args)
    except KeyboardInterrupt:
        print("\nAborted.", file=sys.stderr)
        return _EXIT_INTERRUPT
    except ShipError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return exc.exit_code


if __name__ == "__main__":
    raise SystemExit(main())
