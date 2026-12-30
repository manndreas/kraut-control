"""Comprehensive offline unit tests for ``tools/ship_pr.py``."""

from __future__ import annotations

import json
import os
import runpy
import subprocess
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Final

import pytest

from tools import ship_pr

_DEMO_BRANCH: Final[str] = "feat/demo"
_DEMO_PR_URL: Final[str] = "https://github.com/example/repo/pull/42"


def _completed(
    cmd: Sequence[str],
    *,
    returncode: int = 0,
    stdout: str = "",
    stderr: str = "",
) -> subprocess.CompletedProcess[str]:
    """Build a synthetic ``CompletedProcess`` for mocked subprocess calls."""
    return subprocess.CompletedProcess(
        args=list(cmd),
        returncode=returncode,
        stdout=stdout,
        stderr=stderr,
    )


def _patch_clean_repo(
    monkeypatch: pytest.MonkeyPatch,
    *,
    branch: str = _DEMO_BRANCH,
    default_branch: str | None = "main",
    dirty: bool = False,
    active_op: str | None = None,
    existing_pr: str | None = None,
) -> None:
    """Stub local git/gh query helpers for deterministic end-to-end tests."""
    monkeypatch.setattr(ship_pr, "_current_branch", lambda: branch)
    monkeypatch.setattr(ship_pr, "_origin_default_branch", lambda: default_branch)
    monkeypatch.setattr(ship_pr, "_in_progress_git_operation", lambda: active_op)
    monkeypatch.setattr(ship_pr, "_working_tree_dirty", lambda: dirty)
    monkeypatch.setattr(ship_pr, "_existing_pr_url", lambda: existing_pr)


def test_public_exports_and_error_exit_codes() -> None:
    """Public module exports and structured exception exit codes are explicit."""
    assert ship_pr.__all__ == (
        "REPO_ROOT",
        "ShipCommandError",
        "ShipError",
        "ShipValidationError",
        "main",
    )
    assert (ship_pr.REPO_ROOT / "tools" / "ship_pr.py").is_file()
    assert ship_pr.ShipError("boom").exit_code == 1
    assert ship_pr.ShipValidationError("bad flag").exit_code == 2
    assert ship_pr.ShipCommandError("timed out", exit_code=124).exit_code == 124


def test_normalize_exit_code_render_cmd_and_gh_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Exit normalization, POSIX shell quoting, and non-interactive gh env behave cleanly."""
    assert ship_pr._normalize_exit_code(0) == 0
    assert ship_pr._normalize_exit_code(2) == 2
    assert ship_pr._normalize_exit_code(-15) == 143
    assert ship_pr._normalize_exit_code(-2) == 130

    assert ship_pr._render_cmd(["git", "commit", "-m", "feat: it's clean"]) == (
        """git commit -m 'feat: it'"'"'s clean'"""
    )

    monkeypatch.delenv("GH_PROMPT_DISABLED", raising=False)
    gh_env = ship_pr._gh_env()
    assert gh_env["GH_PROMPT_DISABLED"] == "1"
    assert "GH_PROMPT_DISABLED" not in os.environ


def test_run_dry_run_executes_nothing_and_quotes_arguments(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Dry-run mode prints shell-quoted commands and never spawns a subprocess."""

    def forbid_run(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise AssertionError("subprocess.run must not be called in dry-run mode")

    monkeypatch.setattr(subprocess, "run", forbid_run)
    rc = ship_pr._run(["git", "commit", "-m", "feat: demo change"], dry_run=True)
    assert rc == 0
    assert capsys.readouterr().out.strip() == "[dry-run] git commit -m 'feat: demo change'"


def test_run_rejects_empty_command_and_passes_safe_subprocess_kwargs(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``_run`` rejects empty argv, avoids ``shell=True``, enforces timeouts, and normalizes signals."""
    with pytest.raises(ValueError, match="Command sequence must not be empty"):
        ship_pr._run([])

    recorded: list[tuple[list[str], dict[str, object]]] = []

    def fake_run(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        recorded.append((cmd, kwargs))
        return _completed(cmd, returncode=-9 if cmd[0] == "sig" else 0)

    monkeypatch.setattr(subprocess, "run", fake_run)

    assert ship_pr._run(("make", "check-ai"), env={"QUIET": "1"}, timeout=45.0) == 0
    assert ship_pr._run(("sig", "test"), timeout=10.0) == 137

    assert len(recorded) == 2
    first_cmd, first_kwargs = recorded[0]
    assert first_cmd == ["make", "check-ai"]
    assert "shell" not in first_kwargs
    assert first_kwargs["cwd"] == ship_pr.REPO_ROOT
    assert first_kwargs["env"] == {"QUIET": "1"}
    assert first_kwargs["check"] is False
    assert first_kwargs["timeout"] == 45.0

    _, second_kwargs = recorded[1]
    assert second_kwargs["env"] is None
    assert second_kwargs["timeout"] == 10.0

    out = capsys.readouterr().out
    assert "==> make check-ai" in out
    assert "==> sig test" in out


def test_run_handles_missing_binary_timeout_and_oserror(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``_run`` converts missing binaries, timeouts, and OS launch failures into clean exit codes."""

    def raise_not_found(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise FileNotFoundError(2, "No such file or directory", "gh")

    monkeypatch.setattr(subprocess, "run", raise_not_found)
    assert ship_pr._run(["gh", "pr", "create"], timeout=30.0) == 127
    assert "Required command 'gh' was not found on PATH." in capsys.readouterr().err

    def raise_timeout(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise subprocess.TimeoutExpired(cmd=["git", "push"], timeout=120.0)

    monkeypatch.setattr(subprocess, "run", raise_timeout)
    assert ship_pr._run(["git", "push", "-u", "--", "origin", _DEMO_BRANCH], timeout=120.0) == 124
    err = capsys.readouterr().err
    assert "Command timed out after 120s" in err
    assert "git push -u -- origin feat/demo" in err

    def raise_perm(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise PermissionError("Permission denied")

    monkeypatch.setattr(subprocess, "run", raise_perm)
    assert ship_pr._run(["make", "sync"], timeout=60.0) == 1
    assert "Failed to execute `make sync`" in capsys.readouterr().err

    # gh exit code 4 emits an explicit authentication hint.
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda cmd, **_kw: _completed(cmd, returncode=4),
    )
    assert ship_pr._run(["gh", "pr", "create", "--fill"], timeout=30.0) == 4
    assert "GitHub CLI authentication required" in capsys.readouterr().err


def test_capture_passes_safe_kwargs_and_wraps_subprocess_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``_capture`` disables stdin, forces UTF-8, sets timeouts, and wraps launch/timeout errors."""
    with pytest.raises(ValueError, match="Command sequence must not be empty"):
        ship_pr._capture([])

    captured_kwargs: dict[str, object] = {}

    def fake_run(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        captured_kwargs.update(kwargs)
        return _completed(cmd, stdout="ok\n")

    monkeypatch.setattr(subprocess, "run", fake_run)
    proc = ship_pr._capture(("git", "status"), env={"LC_ALL": "C"}, timeout=15.0)
    assert proc.stdout == "ok\n"
    assert "shell" not in captured_kwargs
    assert captured_kwargs["cwd"] == ship_pr.REPO_ROOT
    assert captured_kwargs["env"] == {"LC_ALL": "C"}
    assert captured_kwargs["stdin"] is subprocess.DEVNULL
    assert captured_kwargs["capture_output"] is True
    assert captured_kwargs["text"] is True
    assert captured_kwargs["encoding"] == "utf-8"
    assert captured_kwargs["errors"] == "replace"
    assert captured_kwargs["check"] is False
    assert captured_kwargs["timeout"] == 15.0

    def raise_not_found(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise FileNotFoundError(2, "No such file", "git")

    monkeypatch.setattr(subprocess, "run", raise_not_found)
    with pytest.raises(ship_pr.ShipCommandError, match="not found on PATH") as not_found_exc:
        ship_pr._capture(["git", "rev-parse", "HEAD"])
    assert not_found_exc.value.exit_code == 127

    def raise_timeout(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise subprocess.TimeoutExpired(cmd=["gh", "pr", "view"], timeout=30.0)

    monkeypatch.setattr(subprocess, "run", raise_timeout)
    with pytest.raises(ship_pr.ShipCommandError, match="timed out after 30s") as timeout_exc:
        ship_pr._capture(["gh", "pr", "view"], timeout=30.0)
    assert timeout_exc.value.exit_code == 124

    def raise_oserror(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise OSError("exec format error")

    monkeypatch.setattr(subprocess, "run", raise_oserror)
    with pytest.raises(ship_pr.ShipCommandError, match="Failed to execute") as os_exc:
        ship_pr._capture(["git", "status"])
    assert os_exc.value.exit_code == 1


@pytest.mark.parametrize(
    "branch",
    [
        "feat/demo",
        "fix/issue-123_v2.1",
        "chore/release-0.14.0",
        "simple",
        "user/topic/sub-item",
    ],
)
def test_validate_branch_name_accepts_valid_topic_branches(branch: str) -> None:
    """Standard topic branch names pass validation unchanged."""
    assert ship_pr._validate_branch_name(branch) == branch


@pytest.mark.parametrize("branch", ["main", "master", "Main", "MAIN", "Master", "HEAD"])
def test_validate_branch_name_rejects_protected_and_detached_branches(branch: str) -> None:
    """Default branches (including case variants) and detached HEAD are refused."""
    with pytest.raises(
        ship_pr.ShipValidationError, match=f"Refusing to ship from '{branch}'"
    ) as exc:
        ship_pr._validate_branch_name(branch)
    assert exc.value.exit_code == 2


@pytest.mark.parametrize(
    "branch",
    [
        "",
        "@",
        "-f",
        "--delete",
        "--all",
        "feat.",
        "feat..bar",
        "feat@{0}",
        "feat bar",
        "feat\nbar",
        "feat\x00bar",
        "feat\x7fbar",
        "feat~1",
        "feat^2",
        "feat:ref",
        "feat?glob",
        "feat*glob",
        "feat[0]",
        "feat\\slash",
        "/feat",
        "feat/",
        "feat//bar",
        ".hidden",
        "feat/.hidden",
        "feat.lock",
        "feat/sub.lock",
    ],
)
def test_validate_branch_name_rejects_malformed_and_option_like_names(branch: str) -> None:
    """Option-like, control-char, or ref-format-violating branch names are rejected."""
    with pytest.raises(ship_pr.ShipValidationError, match="invalid branch name") as exc:
        ship_pr._validate_branch_name(branch)
    assert exc.value.exit_code == 2


def test_current_branch_uses_symbolic_full_name_and_fails_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``_current_branch`` resolves unambiguous ``refs/heads/`` refs, detached HEAD, and errors."""
    seen_cmds: list[list[str]] = []

    def stub_capture(stdout: str = "", stderr: str = "", returncode: int = 0) -> None:
        def _fake(
            cmd: Sequence[str],
            *,
            env: Mapping[str, str] | None = None,
            timeout: float = 0.0,
        ) -> subprocess.CompletedProcess[str]:
            seen_cmds.append(list(cmd))
            return _completed(cmd, returncode=returncode, stdout=stdout, stderr=stderr)

        monkeypatch.setattr(ship_pr, "_capture", _fake)

    stub_capture(stdout="refs/heads/feat/demo\n")
    assert ship_pr._current_branch() == "feat/demo"
    assert seen_cmds[-1] == ["git", "rev-parse", "--symbolic-full-name", "HEAD"]

    # Even if a tag named 'main' exists, --symbolic-full-name returns refs/heads/main -> 'main'.
    stub_capture(stdout="refs/heads/main\n")
    assert ship_pr._current_branch() == "main"

    stub_capture(stdout="HEAD\n")
    assert ship_pr._current_branch() == "HEAD"

    stub_capture(returncode=128, stderr="fatal: not a git repository\n")
    with pytest.raises(ship_pr.ShipCommandError, match="fatal: not a git repository"):
        ship_pr._current_branch()

    stub_capture(returncode=128, stderr="  \n")
    with pytest.raises(ship_pr.ShipCommandError, match="Failed to determine git branch"):
        ship_pr._current_branch()

    stub_capture(stdout="refs/tags/v1.0.0\n")
    with pytest.raises(ship_pr.ShipCommandError, match="Unexpected symbolic ref for HEAD"):
        ship_pr._current_branch()


def test_origin_default_branch_and_custom_default_refusal(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``_origin_default_branch`` detects remote HEAD and blocks shipping from it."""

    def set_symref(stdout: str = "", returncode: int = 0) -> None:
        monkeypatch.setattr(
            ship_pr,
            "_capture",
            lambda cmd, **_kw: _completed(cmd, returncode=returncode, stdout=stdout),
        )

    set_symref(stdout="origin/trunk\n")
    assert ship_pr._origin_default_branch() == "trunk"

    set_symref(stdout="origin/\n")
    assert ship_pr._origin_default_branch() is None

    set_symref(stdout="develop\n")
    assert ship_pr._origin_default_branch() == "develop"

    set_symref(stdout="   \n")
    assert ship_pr._origin_default_branch() is None

    set_symref(returncode=1)
    assert ship_pr._origin_default_branch() is None

    # Shipping from a branch matching origin/HEAD is refused with exit code 2.
    _patch_clean_repo(monkeypatch, branch="trunk", default_branch="trunk", dirty=False)
    assert ship_pr.main(["--skip-check"]) == 2
    assert "Refusing to ship from 'trunk'" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("marker", "is_dir", "expected_op"),
    [
        ("MERGE_HEAD", False, "merge"),
        ("rebase-merge", True, "rebase"),
        ("rebase-apply", True, "rebase"),
        ("CHERRY_PICK_HEAD", False, "cherry-pick"),
        ("REVERT_HEAD", False, "revert"),
        ("BISECT_LOG", False, "bisect"),
    ],
)
def test_in_progress_git_operation_detects_all_markers(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    marker: str,
    is_dir: bool,
    expected_op: str,
) -> None:
    """Every in-progress git state marker is detected under the resolved git dir."""
    git_dir = tmp_path / ".git"
    git_dir.mkdir()
    # A leftover REBASE_HEAD file after a completed rebase must not block shipping.
    (git_dir / "REBASE_HEAD").write_text("deadbeef\n", encoding="utf-8")
    target = git_dir / marker
    if is_dir:
        target.mkdir()
    else:
        target.write_text("deadbeef\n", encoding="utf-8")

    monkeypatch.setattr(ship_pr, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(
        ship_pr,
        "_capture",
        lambda cmd, **_kwargs: _completed(cmd, stdout=".git\n"),
    )
    assert ship_pr._in_progress_git_operation() == expected_op


def test_in_progress_git_operation_handles_clean_worktree_and_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Linked worktree absolute git dirs, clean repos, and git-dir errors are handled cleanly."""
    worktree_git_dir = tmp_path / "linked-worktree-git"
    worktree_git_dir.mkdir()

    monkeypatch.setattr(
        ship_pr,
        "_capture",
        lambda cmd, **_kwargs: _completed(cmd, stdout=f"{worktree_git_dir}\n"),
    )
    assert ship_pr._in_progress_git_operation() is None

    monkeypatch.setattr(
        ship_pr,
        "_capture",
        lambda cmd, **_kwargs: _completed(cmd, returncode=128, stderr="not a git repo\n"),
    )
    with pytest.raises(ship_pr.ShipCommandError, match="not a git repo"):
        ship_pr._in_progress_git_operation()

    monkeypatch.setattr(
        ship_pr,
        "_capture",
        lambda cmd, **_kwargs: _completed(cmd, returncode=128, stderr=""),
    )
    with pytest.raises(ship_pr.ShipCommandError, match="Failed to locate git metadata directory"):
        ship_pr._in_progress_git_operation()

    monkeypatch.setattr(
        ship_pr,
        "_capture",
        lambda cmd, **_kwargs: _completed(cmd, returncode=0, stdout="   \n"),
    )
    with pytest.raises(ship_pr.ShipCommandError, match="Failed to locate git metadata directory"):
        ship_pr._in_progress_git_operation()


@pytest.mark.parametrize("code", ["DD", "AU", "UD", "UA", "DU", "AA", "UU"])
def test_working_tree_dirty_rejects_all_unmerged_conflict_codes(
    monkeypatch: pytest.MonkeyPatch,
    code: str,
) -> None:
    """Unresolved merge conflicts fail closed even when mixed with regular changes."""
    monkeypatch.setattr(
        ship_pr,
        "_capture",
        lambda cmd, **_kwargs: _completed(cmd, stdout=f" M clean_mod.py\n{code} conflicted.py\n"),
    )
    with pytest.raises(ship_pr.ShipValidationError, match="unresolved merge conflicts") as exc:
        ship_pr._working_tree_dirty()
    assert exc.value.exit_code == 2


def test_working_tree_dirty_detects_changes_and_fails_closed_on_git_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Working tree detection checks untracked files, preserves leading XY spaces, and fails closed."""
    seen_cmds: list[list[str]] = []

    def make_capture(stdout: str = "", stderr: str = "", returncode: int = 0) -> None:
        def _fake(
            cmd: Sequence[str],
            *,
            env: Mapping[str, str] | None = None,
            timeout: float = 0.0,
        ) -> subprocess.CompletedProcess[str]:
            seen_cmds.append(list(cmd))
            return _completed(cmd, returncode=returncode, stdout=stdout, stderr=stderr)

        monkeypatch.setattr(ship_pr, "_capture", _fake)

    make_capture(stdout="\n")
    assert ship_pr._working_tree_dirty() is False
    assert seen_cmds[-1] == ["git", "status", "--porcelain", "--untracked-files=normal"]

    # Leading space in ' M' must stay aligned rather than being stripped before XY inspection.
    make_capture(stdout=" M tools/ship_pr.py\n")
    assert ship_pr._working_tree_dirty() is True

    make_capture(stdout="?? untracked.txt\n")
    assert ship_pr._working_tree_dirty() is True

    make_capture(returncode=128, stderr="index.lock exists\n")
    with pytest.raises(ship_pr.ShipCommandError, match="index.lock exists"):
        ship_pr._working_tree_dirty()

    make_capture(returncode=1, stderr="")
    with pytest.raises(ship_pr.ShipCommandError, match="Failed to inspect git working tree status"):
        ship_pr._working_tree_dirty()


def test_existing_pr_url_parses_open_closed_auth_and_malformed_responses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``_existing_pr_url`` handles open/closed PRs, gh auth failure, and corrupt JSON safely."""
    seen_calls: list[tuple[list[str], Mapping[str, str] | None, float]] = []

    def set_response(stdout: str = "", stderr: str = "", returncode: int = 0) -> None:
        def _fake(
            cmd: Sequence[str],
            *,
            env: Mapping[str, str] | None = None,
            timeout: float = 0.0,
        ) -> subprocess.CompletedProcess[str]:
            seen_calls.append((list(cmd), env, timeout))
            return _completed(cmd, returncode=returncode, stdout=stdout, stderr=stderr)

        monkeypatch.setattr(ship_pr, "_capture", _fake)

    set_response(stdout=json.dumps({"state": "OPEN", "url": f"  {_DEMO_PR_URL}  "}))
    assert ship_pr._existing_pr_url() == _DEMO_PR_URL
    cmd, env, timeout = seen_calls[-1]
    assert cmd == ["gh", "pr", "view", "--json", "url,state"]
    assert env is not None and env["GH_PROMPT_DISABLED"] == "1"
    assert timeout == ship_pr._GH_QUERY_TIMEOUT_SECONDS

    set_response(stdout=json.dumps({"state": "MERGED", "url": _DEMO_PR_URL}))
    assert ship_pr._existing_pr_url() is None

    set_response(returncode=1, stderr='no pull requests found for branch "feat/demo"\n')
    assert ship_pr._existing_pr_url() is None

    set_response(returncode=4, stderr="To get started with GitHub CLI, run gh auth login\n")
    with pytest.raises(ship_pr.ShipCommandError, match="gh auth login") as auth_exc:
        ship_pr._existing_pr_url()
    assert auth_exc.value.exit_code == 4

    set_response(returncode=4, stderr="")
    with pytest.raises(ship_pr.ShipCommandError, match="GitHub CLI authentication required"):
        ship_pr._existing_pr_url()

    set_response(stdout="not-json")
    with pytest.raises(ship_pr.ShipCommandError, match="Failed to parse JSON"):
        ship_pr._existing_pr_url()

    set_response(stdout=json.dumps(["not", "an", "object"]))
    with pytest.raises(ship_pr.ShipCommandError, match="expected an object"):
        ship_pr._existing_pr_url()

    set_response(stdout=json.dumps({"state": "OPEN", "url": "   "}))
    with pytest.raises(ship_pr.ShipCommandError, match="missing PR URL"):
        ship_pr._existing_pr_url()

    set_response(stdout=json.dumps({"state": "OPEN", "url": 123}))
    with pytest.raises(ship_pr.ShipCommandError, match="missing PR URL"):
        ship_pr._existing_pr_url()


@pytest.mark.parametrize(
    ("argv", "expected_err"),
    [
        (["--full", "--skip-check"], "--full cannot be combined with --skip-check"),
        (["--commit", ""], "--commit message must be non-empty"),
        (["--commit", "   \t  "], "--commit message must be non-empty"),
        (["--commit", "feat:\x00bad"], "--commit message must be non-empty"),
        (["--title", ""], "--title must be a single non-empty line"),
        (["--title", "   "], "--title must be a single non-empty line"),
        (["--title", "line1\nline2"], "--title must be a single non-empty line"),
        (["--title", "line1\rline2"], "--title must be a single non-empty line"),
        (["--title", "bad\x00title"], "--title must be a single non-empty line"),
        (["--body", "bad\x00body"], "--body must not contain NUL bytes"),
    ],
)
def test_main_rejects_invalid_cli_option_combinations_and_values(
    argv: list[str],
    expected_err: str,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Invalid flag combinations and control/empty values fail fast with exit code 2."""
    assert ship_pr.main(argv) == 2
    assert expected_err in capsys.readouterr().err


@pytest.mark.parametrize("bad_argv", [["--dry"], ["--com", "msg"], ["--skip"], ["--unknown"]])
def test_parser_disallows_abbreviations_and_unknown_flags(bad_argv: list[str]) -> None:
    """Strict argparse rejects abbreviated and unknown flags with exit code 2."""
    with pytest.raises(SystemExit) as exc:
        ship_pr.main(bad_argv)
    assert exc.value.code == 2


def test_main_happy_path_default_flow_with_tuple_argv(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Default flow runs ``check-ai``, pushes with ``--``, creates PR with ``--fill``, and arms merge."""
    _patch_clean_repo(monkeypatch, dirty=False, existing_pr=None)
    calls: list[tuple[list[str], Mapping[str, str] | None, bool, float]] = []

    def fake_run(
        cmd: Sequence[str],
        *,
        env: Mapping[str, str] | None = None,
        dry_run: bool = False,
        timeout: float = 0.0,
    ) -> int:
        calls.append((list(cmd), env, dry_run, timeout))
        return 0

    monkeypatch.setattr(ship_pr, "_run", fake_run)
    assert ship_pr.main(()) == 0

    assert [c[0] for c in calls] == [
        ["make", "check-ai"],
        ["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"],
        ["gh", "pr", "create", "--fill"],
        ["gh", "pr", "merge", "--auto", "--squash"],
    ]
    assert calls[0][1] is not None and calls[0][1]["QUIET"] == "1"
    assert calls[0][3] == ship_pr._MAKE_TIMEOUT_SECONDS
    assert calls[1][3] == ship_pr._GIT_WRITE_TIMEOUT_SECONDS
    assert calls[2][1] is not None and calls[2][1]["GH_PROMPT_DISABLED"] == "1"
    assert calls[2][3] == ship_pr._GH_WRITE_TIMEOUT_SECONDS
    assert calls[3][1] is not None and calls[3][1]["GH_PROMPT_DISABLED"] == "1"
    assert calls[3][3] == ship_pr._GH_WRITE_TIMEOUT_SECONDS


def test_main_supports_body_without_title_title_without_body_and_clean_commit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``--body`` alone augments ``--fill``; ``--title`` alone sets empty body; clean ``--commit`` skips git add/commit."""
    _patch_clean_repo(monkeypatch, dirty=False, existing_pr=None)
    cmds: list[list[str]] = []

    def fake_run(
        cmd: Sequence[str],
        *,
        env: Mapping[str, str] | None = None,
        dry_run: bool = False,
        timeout: float = 0.0,
    ) -> int:
        cmds.append(list(cmd))
        return 0

    monkeypatch.setattr(ship_pr, "_run", fake_run)

    assert (
        ship_pr.main(
            ["--skip-check", "--commit", "feat: noop", "--body", "Details", "--no-auto-merge"]
        )
        == 0
    )
    assert cmds == [
        ["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"],
        ["gh", "pr", "create", "--fill", "--body", "Details"],
    ]

    cmds.clear()
    assert ship_pr.main(["--skip-check", "--title", "Custom title", "--no-auto-merge"]) == 0
    assert cmds == [
        ["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"],
        ["gh", "pr", "create", "--title", "Custom title", "--body", ""],
    ]

    cmds.clear()
    assert (
        ship_pr.main(["--skip-check", "--title", "Custom title", "--body", "", "--no-auto-merge"])
        == 0
    )
    assert cmds == [
        ["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"],
        ["gh", "pr", "create", "--title", "Custom title", "--body", ""],
    ]


def test_main_reuses_and_edits_existing_pr_and_supports_dry_run_on_dirty_tree(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Existing open PR skips create, edits when title/body passed, and dry-run skips gh view."""
    _patch_clean_repo(monkeypatch, dirty=False, existing_pr=_DEMO_PR_URL)
    cmds: list[list[str]] = []

    def fake_run(
        cmd: Sequence[str],
        *,
        env: Mapping[str, str] | None = None,
        dry_run: bool = False,
        timeout: float = 0.0,
    ) -> int:
        cmds.append(list(cmd))
        return 0

    monkeypatch.setattr(ship_pr, "_run", fake_run)
    assert ship_pr.main(["--skip-check"]) == 0
    assert cmds == [
        ["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"],
        ["gh", "pr", "merge", "--auto", "--squash"],
    ]
    assert f"Using existing open PR: {_DEMO_PR_URL}" in capsys.readouterr().out

    # Passing --title / --body with an existing open PR runs `gh pr edit`.
    cmds.clear()
    assert (
        ship_pr.main(
            [
                "--skip-check",
                "--title",
                "Updated title",
                "--body",
                "Updated body",
                "--no-auto-merge",
            ]
        )
        == 0
    )
    assert cmds == [
        ["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"],
        [
            "gh",
            "pr",
            "edit",
            _DEMO_PR_URL,
            "--title",
            "Updated title",
            "--body",
            "Updated body",
        ],
    ]
    assert f"Using existing open PR: {_DEMO_PR_URL}" in capsys.readouterr().out

    # Dry-run without --commit on a dirty tree previews commands without hitting gh pr view.
    monkeypatch.undo()
    _patch_clean_repo(monkeypatch, dirty=True)

    def forbid_existing_pr() -> str | None:
        raise AssertionError("_existing_pr_url must not run during --dry-run")

    monkeypatch.setattr(ship_pr, "_existing_pr_url", forbid_existing_pr)
    assert ship_pr.main(["--dry-run", "--full", "--no-auto-merge"]) == 0
    out = capsys.readouterr().out
    assert "[dry-run] make check-full" in out
    assert f"[dry-run] git push -u origin -- refs/heads/{_DEMO_BRANCH}" in out
    assert "[dry-run] gh pr create --fill" in out


def test_main_blocks_in_progress_git_op_and_fails_fast_on_dirty_tree(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """In-progress rebase/merge and pre-existing dirty trees fail fast before running Make targets."""
    ran: list[list[str]] = []

    def fake_run(
        cmd: Sequence[str],
        *,
        env: Mapping[str, str] | None = None,
        dry_run: bool = False,
        timeout: float = 0.0,
    ) -> int:
        ran.append(list(cmd))
        return 0

    monkeypatch.setattr(ship_pr, "_run", fake_run)

    _patch_clean_repo(monkeypatch, active_op="rebase")
    assert ship_pr.main([]) == 2
    assert "Git rebase is currently in progress." in capsys.readouterr().err
    assert ran == []

    # Dirty tree without --commit/--sync fails fast before invoking make check-ai.
    _patch_clean_repo(monkeypatch, dirty=True, active_op=None)
    assert ship_pr.main([]) == 2
    assert "Working tree has uncommitted changes." in capsys.readouterr().err
    assert ran == []

    # --sync dirtying a previously clean tree fails fast before make check-ai runs.
    dirty_states = iter([False, True])
    monkeypatch.setattr(ship_pr, "_working_tree_dirty", lambda: next(dirty_states))
    assert ship_pr.main(["--sync"]) == 2
    assert "Working tree has uncommitted changes." in capsys.readouterr().err
    assert ran == [["make", "sync"]]

    # Pre-set QUIET env value (e.g. "0") is preserved when running local checks.
    ran.clear()
    seen_envs: list[Mapping[str, str] | None] = []

    def capture_env_run(
        cmd: Sequence[str],
        *,
        env: Mapping[str, str] | None = None,
        dry_run: bool = False,
        timeout: float = 0.0,
    ) -> int:
        seen_envs.append(env)
        return 0

    monkeypatch.setenv("QUIET", "0")
    monkeypatch.setattr(ship_pr, "_working_tree_dirty", lambda: False)
    monkeypatch.setattr(ship_pr, "_run", capture_env_run)
    assert ship_pr.main(["--no-auto-merge"]) == 0
    assert seen_envs[0] is not None and seen_envs[0]["QUIET"] == "0"


@pytest.mark.parametrize(
    ("argv", "dirty", "fail_prefix", "fail_rc", "expected_cmds"),
    [
        (
            ["--sync", "--commit", "feat: x"],
            True,
            ["make", "sync"],
            1,
            [["make", "sync"]],
        ),
        (
            ["--sync", "--full", "--commit", "feat: x"],
            True,
            ["make", "check-full"],
            2,
            [["make", "sync"], ["make", "check-full"]],
        ),
        (
            ["--skip-check", "--commit", "feat: x"],
            True,
            ["git", "add"],
            1,
            [["git", "add", "-A"]],
        ),
        (
            ["--skip-check", "--commit", "feat: x"],
            True,
            ["git", "commit"],
            124,
            [["git", "add", "-A"], ["git", "commit", "-m", "feat: x"]],
        ),
        (
            ["--skip-check"],
            False,
            ["git", "push"],
            127,
            [["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"]],
        ),
        (
            ["--skip-check"],
            False,
            ["gh", "pr", "create"],
            1,
            [
                ["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"],
                ["gh", "pr", "create", "--fill"],
            ],
        ),
        (
            ["--skip-check"],
            False,
            ["gh", "pr", "merge"],
            1,
            [
                ["git", "push", "-u", "origin", "--", f"refs/heads/{_DEMO_BRANCH}"],
                ["gh", "pr", "create", "--fill"],
                ["gh", "pr", "merge", "--auto", "--squash"],
            ],
        ),
    ],
)
def test_main_short_circuits_and_propagates_step_exit_codes(
    monkeypatch: pytest.MonkeyPatch,
    argv: list[str],
    dirty: bool,
    fail_prefix: list[str],
    fail_rc: int,
    expected_cmds: list[list[str]],
) -> None:
    """Every failing stage halts subsequent stages and returns its exact exit code."""
    _patch_clean_repo(monkeypatch, dirty=dirty, existing_pr=None)
    executed: list[list[str]] = []

    def fake_run(
        cmd: Sequence[str],
        *,
        env: Mapping[str, str] | None = None,
        dry_run: bool = False,
        timeout: float = 0.0,
    ) -> int:
        cmd_list = list(cmd)
        executed.append(cmd_list)
        if cmd_list[: len(fail_prefix)] == fail_prefix:
            return fail_rc
        return 0

    monkeypatch.setattr(ship_pr, "_run", fake_run)
    assert ship_pr.main(argv) == fail_rc
    assert executed == expected_cmds


def test_main_handles_keyboard_interrupt_and_command_errors(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``KeyboardInterrupt`` returns 130 and ``ShipCommandError`` propagates its exit code cleanly."""

    def raise_interrupt() -> str:
        raise KeyboardInterrupt

    monkeypatch.setattr(ship_pr, "_current_branch", raise_interrupt)
    assert ship_pr.main([]) == 130
    assert "Aborted." in capsys.readouterr().err

    def raise_missing_git() -> str:
        raise ship_pr.ShipCommandError(
            "Required command 'git' was not found on PATH.", exit_code=127
        )

    monkeypatch.setattr(ship_pr, "_current_branch", raise_missing_git)
    assert ship_pr.main([]) == 127
    assert "ERROR: Required command 'git' was not found on PATH." in capsys.readouterr().err


def test_script_main_entrypoint_executes_cleanly_offline(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Running ``tools/ship_pr.py`` as ``__main__`` invokes ``main()`` and exits with its code."""
    script_path = Path(ship_pr.__file__).resolve()

    def fake_subprocess_run(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        if cmd[:3] == ["git", "rev-parse", "--symbolic-full-name"]:
            return _completed(cmd, stdout="refs/heads/main\n")
        raise AssertionError(f"Unexpected subprocess command in offline entrypoint test: {cmd}")

    monkeypatch.setattr(subprocess, "run", fake_subprocess_run)
    monkeypatch.setattr(sys, "argv", [str(script_path), "--dry-run"])

    with pytest.raises(SystemExit) as exc:
        runpy.run_path(str(script_path), run_name="__main__")

    assert exc.value.code == 2
    assert "Refusing to ship from 'main'" in capsys.readouterr().err
