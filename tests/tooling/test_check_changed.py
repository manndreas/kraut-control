"""Unit tests for CI/tooling scripts (check_changed, _codegen, ship_pr, ws_types, i18n)."""

from __future__ import annotations

import ast
import io
import json
import os
import subprocess
from pathlib import Path
from typing import Final
from unittest.mock import patch

import pytest

from tools import _codegen, check_changed, generate_ws_types, ship_pr, sync_translations

_ALL_CHECKS: Final[check_changed.ChangeFlags] = {
    "ha_meta": True,
    "python": True,
    "docs_only_py": False,
    "frontend": True,
    "frontend_browser": True,
    "docs": True,
}


def test_classify_changes_covers_global_python_docs_frontend_and_non_pr_events() -> None:
    """Verify CI path classification across PR scopes and push/dispatch events."""
    # Non-PR events or empty diffs always run full checks
    assert check_changed.classify_changes(["README.md"], event_name="push") == _ALL_CHECKS
    assert check_changed.classify_changes([], event_name="pull_request") == _ALL_CHECKS

    # Global files trigger every check (including Makefile and composite actions)
    assert check_changed.classify_changes(["Makefile"]) == _ALL_CHECKS
    assert check_changed.classify_changes([".github/actions/setup/action.yml"]) == _ALL_CHECKS
    assert check_changed.classify_changes([".github/actions/setup/run.sh"]) == _ALL_CHECKS

    # Docs-only PR skips full Python & Frontend but enables docs_only_py and docs
    assert check_changed.classify_changes(["docs/SETUP.md"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": True,
        "frontend": False,
        "frontend_browser": False,
        "docs": True,
    }

    # Root Markdown files also run docs_only_py so relative links and anchors stay verified
    for root_doc in ("AGENTS.md", "CONTRIBUTING.md", "SECURITY.md", "SUPPORT.md"):
        assert check_changed.classify_changes([root_doc]) == {
            "ha_meta": False,
            "python": False,
            "docs_only_py": True,
            "frontend": False,
            "frontend_browser": False,
            "docs": True,
        }

    # ADRS.md backs code hygiene ADR verification, so it triggers full Python + docs checks
    assert check_changed.classify_changes(["docs/dev/ADRS.md"]) == {
        "ha_meta": False,
        "python": True,
        "docs_only_py": False,
        "frontend": False,
        "frontend_browser": False,
        "docs": True,
    }

    # Mixed docs + Python change suppresses docs_only_py because full Python checks run
    assert check_changed.classify_changes(["docs/SETUP.md", "tests/test_example.py"]) == {
        "ha_meta": False,
        "python": True,
        "docs_only_py": False,
        "frontend": False,
        "frontend_browser": False,
        "docs": True,
    }

    # Markdownlint config and PR template trigger docs lint only (not docs_only_py)
    for docs_lint_only in (".markdownlint-cli2.jsonc", ".github/pull_request_template.md"):
        assert check_changed.classify_changes([docs_lint_only]) == {
            "ha_meta": False,
            "python": False,
            "docs_only_py": False,
            "frontend": False,
            "frontend_browser": False,
            "docs": True,
        }

    # Unclassified repo files trigger no scoped CI job flags
    assert check_changed.classify_changes([".gitignore"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": False,
        "frontend": False,
        "frontend_browser": False,
        "docs": False,
    }

    # README.md triggers ha_meta + docs_only_py + docs
    assert check_changed.classify_changes(["README.md"]) == {
        "ha_meta": True,
        "python": False,
        "docs_only_py": True,
        "frontend": False,
        "frontend_browser": False,
        "docs": True,
    }

    # CHANGELOG.md triggers Python + docs lint without docs_only_py
    assert check_changed.classify_changes(["CHANGELOG.md"]) == {
        "ha_meta": False,
        "python": True,
        "docs_only_py": False,
        "frontend": False,
        "frontend_browser": False,
        "docs": True,
    }

    # Non-CI workflow YAML triggers Python checks (YAML duplicate-key test) only
    assert check_changed.classify_changes([".github/workflows/release.yml"]) == {
        "ha_meta": False,
        "python": True,
        "docs_only_py": False,
        "frontend": False,
        "frontend_browser": False,
        "docs": False,
    }

    # Export JSON schema triggers Python + frontend checks without docs_only_py
    assert check_changed.classify_changes(["docs/schemas/run_export.schema.json"]) == {
        "ha_meta": False,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": False,
        "docs": False,
    }

    # Frontend card source and tsconfig.json trigger frontend + frontend_browser only
    for browser_path in ("frontend/src/cards/run/run-card.ts", "tsconfig.json"):
        assert check_changed.classify_changes([browser_path]) == {
            "ha_meta": False,
            "python": False,
            "docs_only_py": False,
            "frontend": True,
            "frontend_browser": True,
            "docs": False,
        }

    # Shared browser-safe TS test fixtures trigger frontend + frontend_browser
    assert check_changed.classify_changes(["frontend/tests/fixtures/payloads.ts"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": True,
        "docs": False,
    }

    # Shared codegen & atomic-io helpers trigger python + frontend; check_changed/ci_helpers are global
    for shared_tool in ("tools/_codegen.py", "tools/_atomic_io.py"):
        assert check_changed.classify_changes([shared_tool]) == {
            "ha_meta": False,
            "python": True,
            "docs_only_py": False,
            "frontend": True,
            "frontend_browser": False,
            "docs": False,
        }
    assert check_changed.classify_changes(["tools/check_changed.py"]) == _ALL_CHECKS
    assert check_changed.classify_changes(["tools/ci_helpers.py"]) == _ALL_CHECKS
    assert check_changed.classify_changes([".\\docs\\SETUP.md"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": True,
        "frontend": False,
        "frontend_browser": False,
        "docs": True,
    }

    # Backend engine module triggers ha_meta + python only
    assert check_changed.classify_changes(
        ["custom_components/kraut_control/engine/controller.py"]
    ) == {
        "ha_meta": True,
        "python": True,
        "docs_only_py": False,
        "frontend": False,
        "frontend_browser": False,
        "docs": False,
    }

    # WS schema and locale files span backend, frontend, and browser test contracts
    for cross_stack_path in (
        "custom_components/kraut_control/frontend/schemas/status.py",
        "custom_components/kraut_control/locale/en.json",
    ):
        assert check_changed.classify_changes([cross_stack_path]) == {
            "ha_meta": True,
            "python": True,
            "docs_only_py": False,
            "frontend": True,
            "frontend_browser": True,
            "docs": False,
        }

    # manifest.json embeds __KC_BUILD_VERSION__ in build.mjs so it must trigger frontend=True
    assert check_changed.classify_changes(["custom_components/kraut_control/manifest.json"]) == {
        "ha_meta": True,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": False,
        "docs": False,
    }

    # vitest.config.ts triggers unit JS checks only; vitest.browser.config.ts also triggers browser
    assert check_changed.classify_changes(["vitest.config.ts"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": False,
        "docs": False,
    }
    assert check_changed.classify_changes(["vitest.browser.config.ts"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": True,
        "docs": False,
    }


def test_select_targets_and_stale_screenshot_triggers() -> None:
    """Verify local target selection and non-blocking screenshot staleness detection."""
    assert check_changed.select_targets([], include_browser=False, quiet=False) == ([], False)
    assert check_changed.select_targets(["Makefile"], include_browser=False, quiet=False) == (
        ["check"],
        False,
    )
    assert check_changed.select_targets(
        [".github/actions/setup/action.yml"], include_browser=False, quiet=True
    ) == (["check-ai"], False)
    assert check_changed.select_targets(["Makefile"], include_browser=True, quiet=True) == (
        ["check-full"],
        False,
    )
    assert check_changed.select_targets(["docs/SETUP.md"], include_browser=True, quiet=False) == (
        ["hygiene", "docs-lint"],
        True,
    )
    assert check_changed.select_targets(
        ["custom_components/kraut_control/engine/controller.py"],
        include_browser=True,
        quiet=False,
    ) == (["hygiene", "lint", "mypy", "simulate", "test"], False)
    assert check_changed.select_targets(
        ["frontend/src/cards/nav/nav-card.ts"], include_browser=False, quiet=False
    ) == (["hygiene", "export-schema-check", "i18n-check", "js-check"], False)
    assert check_changed.select_targets(
        ["frontend/src/cards/nav/nav-card.ts"], include_browser=True, quiet=False
    ) == (["hygiene", "export-schema-check", "i18n-check", "js-check", "test-browser"], False)
    assert check_changed.select_targets(["biome.json"], include_browser=True, quiet=False) == (
        ["hygiene", "export-schema-check", "i18n-check", "js-check"],
        False,
    )
    assert check_changed.select_targets([".gitignore"], include_browser=True, quiet=False) == (
        ["hygiene"],
        False,
    )
    assert check_changed.select_targets(
        [
            "custom_components/kraut_control/engine/controller.py",
            "frontend/src/cards/nav/nav-card.ts",
            "docs/SETUP.md",
        ],
        include_browser=True,
        quiet=False,
    ) == (
        [
            "hygiene",
            "lint",
            "mypy",
            "export-schema-check",
            "i18n-check",
            "js-check",
            "docs-lint",
            "simulate",
            "test",
            "test-browser",
        ],
        False,
    )

    # Screenshot staleness triggers when UI/panel/locale/field-guide changed without screenshots
    ui_triggers = [
        "frontend/src/cards/run/run-card.ts",
        "custom_components/kraut_control/frontend/dashboard/tent.py",
        "custom_components/kraut_control/frontend/widgets/status.py",
        "custom_components/kraut_control/frontend/panel.py",
        "custom_components/kraut_control/frontend/field_guide.py",
        "custom_components/kraut_control/locale/en.json",
        "custom_components/kraut_control/strings.json",
    ]
    assert check_changed.find_stale_screenshot_triggers(ui_triggers) == ui_triggers
    assert check_changed.find_stale_screenshot_triggers([]) == []
    assert (
        check_changed.find_stale_screenshot_triggers(
            [
                "frontend/src/cards/run/run-card.ts",
                "docs/images/screenshots/dashboard-tent-light.webp",
            ]
        )
        == []
    )
    assert (
        check_changed.find_stale_screenshot_triggers(
            ["custom_components/kraut_control/engine/controller.py"]
        )
        == []
    )


def test_check_hygiene_passes_on_live_repo() -> None:
    """Verify repository hygiene invariants currently hold on the live checkout."""
    assert check_changed.check_hygiene() == []
    assert check_changed.main(["--hygiene"]) == 0


def test_check_hygiene_flags_missing_codeql_bad_exec_bits_symlinks_and_git_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify check_hygiene catches missing CodeQL, bad 100755 bits, symlinks, and git errors."""
    repo = tmp_path / "repo"
    repo.mkdir()
    outside = tmp_path / "outside.txt"
    outside.write_bytes(b"external secret without shebang\n")
    outside_dir = tmp_path / "outside_dir"
    outside_dir.mkdir()
    (outside_dir / "nested.txt").write_bytes(b"outside nested\n")

    (repo / "docs").mkdir()
    (repo / "docs" / "übung script.txt").write_bytes(b"plain text without shebang\n")
    (repo / "empty.bin").write_bytes(b"")
    (repo / "big.bin").write_bytes(b"\x00" * 65536)
    (repo / "script.sh").write_bytes(b"#!/usr/bin/env bash\necho ok\n")
    (repo / "link_exec.sh").symlink_to(outside)
    (repo / "linked_dir").symlink_to(outside_dir, target_is_directory=True)

    read_sizes: list[int] = []
    real_fdopen = os.fdopen

    class _CountingReader:
        def __init__(self, inner: io.BufferedReader) -> None:
            self._inner = inner

        def __enter__(self) -> _CountingReader:
            return self

        def __exit__(self, *exc: object) -> None:
            self._inner.close()

        def read(self, size: int = -1) -> bytes:
            read_sizes.append(size)
            return self._inner.read(size)

    def _spy_fdopen(fd: int, mode: str = "r") -> _CountingReader:
        fh = real_fdopen(fd, mode)
        assert mode == "rb"
        assert isinstance(fh, io.BufferedReader)
        return _CountingReader(fh)

    def _fake_run(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        assert cmd == ["git", "-c", "core.quotepath=false", "ls-files", "-z", "-s"]
        stdout = "\0".join(
            [
                "100755 abcdef 0\tdocs/übung script.txt",
                "100755 abcdef 0\tempty.bin",
                "100755 abcdef 0\tbig.bin",
                "100755 abcdef 0\tscript.sh",
                "100755 abcdef 0\tdeleted.sh",
                "100755 abcdef 0\tlink_exec.sh",
                "100755 abcdef 0\tlinked_dir/nested.txt",
                "100755 abcdef 0\t../outside.txt",
                "100755 abcdef 0\t/etc/passwd",
                "100755 abcdef 0\t",
                "100644 abcdef 0\tREADME.md",
                "malformed_record_without_tab",
                "",
            ]
        )
        return subprocess.CompletedProcess(cmd, 0, stdout=stdout, stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_run)
    monkeypatch.setattr(os, "fdopen", _spy_fdopen)
    errors = check_changed.check_hygiene(repo)
    assert read_sizes and all(size == 2 for size in read_sizes)
    assert any("CodeQL" in err for err in errors)
    assert any("Unexpected `git ls-files -z -s` record" in err for err in errors)
    exec_error = next(err for err in errors if "Unexpected executable bit" in err)
    assert "docs/übung script.txt" in exec_error
    assert "empty.bin" in exec_error
    assert "big.bin" in exec_error
    assert "../outside.txt" in exec_error
    assert "/etc/passwd" in exec_error
    assert "''" in exec_error
    assert "script.sh" not in exec_error
    assert "deleted.sh" not in exec_error
    assert "link_exec.sh" not in exec_error
    assert "linked_dir/nested.txt" not in exec_error

    # os.open failure on a regular 100755 file fails closed
    monkeypatch.setattr(os, "fdopen", real_fdopen)
    real_open = os.open

    def _deny_script_open(path: os.PathLike[str] | str, flags: int, *args: int) -> int:
        if Path(path).name == "script.sh":
            raise PermissionError("denied")
        return real_open(path, flags, *args)

    monkeypatch.setattr(os, "open", _deny_script_open)
    errors_denied = check_changed.check_hygiene(repo)
    exec_error_denied = next(err for err in errors_denied if "Unexpected executable bit" in err)
    assert "script.sh" in exec_error_denied
    monkeypatch.setattr(os, "open", real_open)

    # Symlinked codeql.yml does not satisfy the CodeQL workflow invariant
    workflows = repo / ".github" / "workflows"
    workflows.mkdir(parents=True)
    codeql_link = workflows / "codeql.yml"
    codeql_link.symlink_to(outside)

    def _fake_git_clean(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_git_clean)
    assert check_changed.check_hygiene(repo) == [
        "CodeQL workflow is missing (.github/workflows/codeql.yml)"
    ]

    # Real codeql.yml satisfies CodeQL check; non-zero git exit reports explicit hygiene error
    codeql_link.unlink()
    (workflows / "codeql.yml").write_text("name: CodeQL\n", encoding="utf-8")

    def _fake_git_fail(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(
            cmd, 128, stdout="", stderr="fatal: not a git repository"
        )

    monkeypatch.setattr(subprocess, "run", _fake_git_fail)
    assert check_changed.check_hygiene(repo) == [
        "`git ls-files -z -s` failed with exit code 128: fatal: not a git repository"
    ]

    # Missing git binary (OSError) also produces an explicit hygiene error
    def _fake_git_missing(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise FileNotFoundError("git not found")

    monkeypatch.setattr(subprocess, "run", _fake_git_missing)
    missing_errors = check_changed.check_hygiene(repo)
    assert len(missing_errors) == 1
    assert "Failed to execute `git ls-files -z -s`" in missing_errors[0]


def test_check_hygiene_validates_workflow_and_composite_action_sha_pinning(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify SHA pinning checks both .github/workflows and .github/actions safely."""
    repo = tmp_path / "repo"
    outside = tmp_path / "outside.yml"
    outside.write_text("steps:\n  - uses: evil/unpinned@v1\n", encoding="utf-8")
    outside_dir = tmp_path / "outside_actions"
    outside_dir.mkdir()
    (outside_dir / "action.yml").write_text(
        "runs:\n  steps:\n    - uses: evil/dir@v1\n", encoding="utf-8"
    )

    workflows = repo / ".github" / "workflows"
    workflows.mkdir(parents=True)
    (workflows / "nested").mkdir()
    (workflows / "README.md").write_text("uses: actions/checkout@v1\n", encoding="utf-8")
    (workflows / "linked.yml").symlink_to(outside)
    (workflows / "codeql.yml").write_text(
        "steps:\n"
        "  # uses: actions/checkout@v1\n"
        "  - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v7\n"
        "  - uses: ./.github/actions/local-step\n",
        encoding="utf-8",
    )

    actions = repo / ".github" / "actions"
    local_step = actions / "local-step"
    local_step.mkdir(parents=True)
    (local_step / "helper.sh").write_text("uses: not/yaml@v1\n", encoding="utf-8")
    (local_step / "linked.yaml").symlink_to(outside)
    (actions / "linked_sub").symlink_to(outside_dir, target_is_directory=True)
    (local_step / "action.yml").write_text(
        "runs:\n"
        "  using: composite\n"
        "  steps:\n"
        "    - uses: actions/setup-node@abcdef0123456789abcdef0123456789abcdef01\n",
        encoding="utf-8",
    )

    def _fake_git_clean(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_git_clean)
    assert check_changed.check_hygiene(repo) == []

    # Unpinned references in both workflows and nested composite actions are flagged
    (workflows / "ci.yaml").write_text(
        "steps:\n"
        "  - uses: actions/checkout@v7\n"
        "  - uses: 'org/tool@deadbeef'\n"
        "  - uses: ./.github/actions/helper\n"
        "  - uses: actions/setup-python@abcdef0123456789abcdef0123456789abcdef01\n",
        encoding="utf-8",
    )
    (actions / "nested" / "sub").mkdir(parents=True)
    (actions / "nested" / "sub" / "action.yaml").write_text(
        "runs:\n  using: composite\n  steps:\n    - uses: astral-sh/setup-uv@v10\n",
        encoding="utf-8",
    )
    errors = check_changed.check_hygiene(repo)
    assert len(errors) == 1
    assert "Unpinned GitHub Actions" in errors[0]
    assert "ci.yaml:2 (actions/checkout@v7)" in errors[0]
    assert "ci.yaml:3 (org/tool@deadbeef)" in errors[0]
    assert ".github/actions/nested/sub/action.yaml:4 (astral-sh/setup-uv@v10)" in errors[0]
    assert "./.github/actions/helper" not in errors[0]
    assert "actions/setup-python@" not in errors[0]
    assert "evil/unpinned@v1" not in errors[0]
    assert "evil/dir@v1" not in errors[0]

    # Repository with .github/actions only (no .github/workflows) still scans composite actions
    actions_only_repo = tmp_path / "actions_only"
    (actions_only_repo / ".github" / "actions" / "demo").mkdir(parents=True)
    (actions_only_repo / ".github" / "actions" / "demo" / "action.yml").write_text(
        "runs:\n  steps:\n    - uses: foo/bar@main\n", encoding="utf-8"
    )
    actions_only_errors = check_changed.check_hygiene(actions_only_repo)
    assert any("CodeQL" in err for err in actions_only_errors)
    assert any("foo/bar@main" in err for err in actions_only_errors)

    # Unreadable workflow YAML and >10 unpinned refs are reported with (+N more) truncation
    corrupt_wf = workflows / "corrupt.yml"
    corrupt_wf.write_bytes(b"\xff\xfe\x80")
    many_wf = workflows / "many.yml"
    many_wf.write_text(
        "\n".join(f"  - uses: org/action-{i}@v1" for i in range(12)) + "\n",
        encoding="utf-8",
    )
    many_errors = check_changed.check_hygiene(repo)
    assert any("corrupt.yml (unreadable:" in err for err in many_errors)
    assert any("(+6 more)" in err or "more)" in err for err in many_errors)

    # _open_nofollow_text closes fd cleanly if os.fdopen fails
    with (
        patch("tools.check_changed.os.fdopen", side_effect=OSError("fdopen failed")),
        pytest.raises(OSError, match="fdopen failed"),
    ):
        check_changed._read_text_nofollow(workflows / "codeql.yml")


def test_run_git_and_git_nul_paths_preserve_paths_and_fail_closed(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify _run_git enables quotepath=false, preserves verbatim NUL paths, and raises on error."""
    seen: list[tuple[list[str], Path, str | None, str | None]] = []

    def _fake_ok(
        cmd: list[str],
        *,
        cwd: Path,
        encoding: str | None = None,
        errors: str | None = None,
        **_kwargs: object,
    ) -> subprocess.CompletedProcess[str]:
        seen.append((cmd, cwd, encoding, errors))
        return subprocess.CompletedProcess(
            cmd,
            0,
            stdout=" spaced.md \0docs/übung.md\0\0",
            stderr="",
        )

    monkeypatch.setattr(subprocess, "run", _fake_ok)
    assert check_changed._git_nul_paths("diff", "--name-only", "-z", repo_root=tmp_path) == [
        " spaced.md ",
        "docs/übung.md",
    ]
    assert seen == [
        (
            ["git", "-c", "core.quotepath=false", "diff", "--name-only", "-z"],
            tmp_path,
            "utf-8",
            "surrogateescape",
        )
    ]

    # Non-zero exit with stderr and without stderr both raise GitCommandError
    def _fake_fail_stderr(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(cmd, 128, stdout="ignored", stderr="fatal: bad ref\n")

    monkeypatch.setattr(subprocess, "run", _fake_fail_stderr)
    with pytest.raises(check_changed.GitCommandError, match="exit code 128: fatal: bad ref"):
        check_changed._run_git("merge-base", "--", "HEAD", "main", repo_root=tmp_path)

    def _fake_fail_quiet(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_fail_quiet)
    with pytest.raises(check_changed.GitCommandError, match=r"exit code 1$"):
        check_changed._run_git("merge-base", "--", "HEAD", "main", repo_root=tmp_path)

    # Missing git executable raises GitCommandError
    def _fake_missing(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise FileNotFoundError("No such file: git")

    monkeypatch.setattr(subprocess, "run", _fake_missing)
    with pytest.raises(check_changed.GitCommandError, match="Failed to execute `git status`"):
        check_changed._run_git("status", repo_root=tmp_path)


def test_collect_changed_files_merges_and_fails_closed(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify collect_changed_files merges diffs, rejects bad refs, and fails closed on git errors."""
    calls: list[tuple[tuple[str, ...], Path | None]] = []

    def _fake_run_git(*args: str, repo_root: Path | None = None) -> str:
        calls.append((args, repo_root))
        mapping: dict[tuple[str, ...], str] = {
            ("merge-base", "--", "HEAD", "origin/main"): "deadbeef\n",
            (
                "diff",
                "--name-only",
                "--no-renames",
                "-z",
                "--end-of-options",
                "deadbeef..HEAD",
                "--",
            ): "b.py\0a.py\0",
            ("diff", "--name-only", "--no-renames", "-z", "HEAD", "--"): "a.py\0c.md\0",
            ("diff", "--name-only", "--no-renames", "-z", "--cached", "HEAD", "--"): "e.py\0a.py\0",
            ("ls-files", "-z", "--others", "--exclude-standard"): "d.ts\0c.md\0",
        }
        return mapping[args]

    monkeypatch.setattr(check_changed, "_run_git", _fake_run_git)
    assert check_changed.collect_changed_files("origin/main", repo_root=tmp_path) == [
        "a.py",
        "b.py",
        "c.md",
        "d.ts",
        "e.py",
    ]
    assert [args for args, _ in calls] == [
        ("merge-base", "--", "HEAD", "origin/main"),
        ("diff", "--name-only", "--no-renames", "-z", "--end-of-options", "deadbeef..HEAD", "--"),
        ("diff", "--name-only", "--no-renames", "-z", "HEAD", "--"),
        ("diff", "--name-only", "--no-renames", "-z", "--cached", "HEAD", "--"),
        ("ls-files", "-z", "--others", "--exclude-standard"),
    ]
    assert all(root == tmp_path for _, root in calls)

    # Empty merge-base output fails closed instead of silently skipping branch commits
    monkeypatch.setattr(check_changed, "_run_git", lambda *_a, **_kw: "  \n")
    with pytest.raises(check_changed.GitCommandError, match="returned empty output"):
        check_changed.collect_changed_files("main", repo_root=tmp_path)

    # Git failure propagates GitCommandError (never silently returns [])
    def _fail_git(*_a: str, **_kw: object) -> str:
        raise check_changed.GitCommandError("bad base")

    monkeypatch.setattr(check_changed, "_run_git", _fail_git)
    with pytest.raises(check_changed.GitCommandError, match="bad base"):
        check_changed.collect_changed_files("missing-base", repo_root=tmp_path)

    # Option-like, empty, or control-character base refs are rejected before invoking git
    for bad_ref in ("", "--all", "-v", "main\nHEAD", "main\r", "main\0"):
        with pytest.raises(ValueError, match="Invalid git base ref"):
            check_changed.collect_changed_files(bad_ref, repo_root=tmp_path)


def test_collect_pr_changed_files_handles_empty_shas_validation_and_git_failures(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify collect_pr_changed_files short-circuits missing SHAs, validates refs, and sorts."""
    calls: list[tuple[tuple[str, ...], Path | None]] = []

    def _fake_run_git(*args: str, repo_root: Path | None = None) -> str:
        calls.append((args, repo_root))
        return "z.py\0a.py\0z.py\0"

    monkeypatch.setattr(check_changed, "_run_git", _fake_run_git)
    assert check_changed.collect_pr_changed_files("", "bbb", repo_root=tmp_path) == []
    assert check_changed.collect_pr_changed_files("aaa", "", repo_root=tmp_path) == []
    assert calls == []

    assert check_changed.collect_pr_changed_files("aaa", "bbb", repo_root=tmp_path) == [
        "a.py",
        "z.py",
    ]
    assert calls == [
        (
            ("diff", "--name-only", "--no-renames", "-z", "--end-of-options", "aaa...bbb", "--"),
            tmp_path,
        )
    ]

    with pytest.raises(ValueError, match="Invalid git base_sha"):
        check_changed.collect_pr_changed_files("--output=/tmp/x", "bbb", repo_root=tmp_path)
    with pytest.raises(ValueError, match="Invalid git head_sha"):
        check_changed.collect_pr_changed_files("aaa", "-n", repo_root=tmp_path)


def test_real_git_repo_end_to_end_quoting_renames_and_failures(tmp_path: Path) -> None:
    """Verify real git execution handles non-ASCII paths, renames, and missing refs end-to-end."""
    repo = tmp_path / "git_repo"
    repo.mkdir()

    def _git(*args: str) -> str:
        proc = subprocess.run(
            ["git", *args],
            cwd=repo,
            check=True,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        return proc.stdout.strip()

    _git("init", "-b", "main")
    _git("config", "user.email", "ci@example.invalid")
    _git("config", "user.name", "CI Test")
    # Force core.quotepath=true in repo config to prove check_changed overrides it.
    _git("config", "core.quotepath", "true")

    (repo / ".github" / "workflows").mkdir(parents=True)
    (repo / ".github" / "workflows" / "codeql.yml").write_text("name: CodeQL\n", encoding="utf-8")
    (repo / "custom_components").mkdir()
    (repo / "custom_components" / "old.py").write_text("x = 1\n" * 20, encoding="utf-8")
    good_script = repo / "run.sh"
    good_script.write_text("#!/usr/bin/env bash\necho ok\n", encoding="utf-8")
    good_script.chmod(0o755)
    (repo / "docs").mkdir()
    bad_utf8_exec = repo / "docs" / "übung script.txt"
    bad_utf8_exec.write_text("no shebang\n", encoding="utf-8")
    bad_utf8_exec.chmod(0o755)
    _git("add", ".")
    _git("commit", "-m", "initial")
    base_sha = _git("rev-parse", "HEAD")

    # Hygiene catches the non-ASCII 100755 file even with repo core.quotepath=true
    hygiene_errors = check_changed.check_hygiene(repo)
    assert len(hygiene_errors) == 1
    assert "docs/übung script.txt" in hygiene_errors[0]
    assert "run.sh" not in hygiene_errors[0]

    # Branch rename out of custom_components/ still reports both old and new paths (--no-renames)
    _git("checkout", "-b", "feature")
    _git("mv", "custom_components/old.py", "notes.txt")
    _git("commit", "-m", "move python file out of custom_components")
    head_sha = _git("rev-parse", "HEAD")

    assert check_changed.collect_pr_changed_files(base_sha, head_sha, repo_root=repo) == [
        "custom_components/old.py",
        "notes.txt",
    ]

    # Untracked non-ASCII file, staged-only file, and working-tree edit are merged alongside branch commits
    (repo / "docs" / "äöü.md").write_text("# umlaut\n", encoding="utf-8")
    (repo / "staged_only.txt").write_text("staged\n", encoding="utf-8")
    _git("add", "staged_only.txt")
    (repo / "run.sh").write_text("#!/usr/bin/env bash\necho updated\n", encoding="utf-8")
    assert check_changed.collect_changed_files("main", repo_root=repo) == [
        "custom_components/old.py",
        "docs/äöü.md",
        "notes.txt",
        "run.sh",
        "staged_only.txt",
    ]

    # Missing base ref and non-git directories fail closed with GitCommandError
    with pytest.raises(check_changed.GitCommandError):
        check_changed.collect_changed_files("does-not-exist", repo_root=repo)
    with pytest.raises(check_changed.GitCommandError):
        check_changed.collect_pr_changed_files(base_sha, "0" * 40, repo_root=repo)
    non_git = tmp_path / "not_a_repo"
    non_git.mkdir()
    with pytest.raises(check_changed.GitCommandError):
        check_changed.collect_changed_files("main", repo_root=non_git)


def test_emit_github_outputs_writes_flags_and_screenshot_summary(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify --github-output writes GITHUB_OUTPUT safely and fences screenshot summaries."""
    gh_out = tmp_path / "github_output"
    gh_out.write_text("existing=1\n", encoding="utf-8")
    gh_sum = tmp_path / "step_summary"

    monkeypatch.setattr(
        check_changed,
        "collect_pr_changed_files",
        lambda *_a, **_kw: ["frontend/src/cards/status/status-card.ts"],
    )
    flags = check_changed.emit_github_outputs(
        event_name="pull_request",
        base_sha="aaa",
        head_sha="bbb",
        github_output=gh_out,
        step_summary=gh_sum,
    )
    assert flags["frontend"] is True
    assert flags["frontend_browser"] is True
    assert flags["python"] is False
    out_text = gh_out.read_text(encoding="utf-8")
    assert out_text.startswith("existing=1\n")
    assert "frontend=true\n" in out_text
    assert "python=false\n" in out_text
    assert "Screenshots May Be Stale" in gh_sum.read_text(encoding="utf-8")
    assert "::notice title=Screenshots may be stale::" in capsys.readouterr().out

    # Existing GITHUB_OUTPUT without trailing newline gets a separating newline before appending
    gh_out_no_nl = tmp_path / "github_output_no_nl"
    gh_out_no_nl.write_text("existing=1", encoding="utf-8")
    check_changed.emit_github_outputs(
        event_name="pull_request",
        base_sha="aaa",
        head_sha="bbb",
        github_output=gh_out_no_nl,
        step_summary=None,
    )
    no_nl_text = gh_out_no_nl.read_text(encoding="utf-8")
    assert no_nl_text.startswith("existing=1\nha_meta=")
    assert "::notice title=Screenshots may be stale::" in capsys.readouterr().out

    # Existing empty GITHUB_OUTPUT gets no spurious leading blank line
    gh_out_empty = tmp_path / "github_output_empty"
    gh_out_empty.write_text("", encoding="utf-8")
    check_changed.emit_github_outputs(
        event_name="pull_request",
        base_sha="aaa",
        head_sha="bbb",
        github_output=gh_out_empty,
        step_summary=None,
    )
    assert gh_out_empty.read_text(encoding="utf-8").startswith("ha_meta=")
    capsys.readouterr()

    # Paths with backticks or newlines cannot break out of the Markdown fenced code block
    gh_sum_ticks = tmp_path / "step_summary_ticks"
    monkeypatch.setattr(
        check_changed,
        "collect_pr_changed_files",
        lambda *_a, **_kw: ["frontend/src/```inject\nline2\r.ts"],
    )
    check_changed.emit_github_outputs(
        event_name="pull_request",
        base_sha="aaa",
        head_sha="bbb",
        github_output=None,
        step_summary=gh_sum_ticks,
    )
    ticks_summary = gh_sum_ticks.read_text(encoding="utf-8")
    assert "````text\nfrontend/src/```inject\\nline2\\r.ts\n````\n" in ticks_summary
    capsys.readouterr()

    # Symlinked GITHUB_OUTPUT target is rejected without following the symlink
    symlink_target = tmp_path / "real_target"
    symlink_target.write_text("untouched\n", encoding="utf-8")
    gh_out_link = tmp_path / "github_output_link"
    gh_out_link.symlink_to(symlink_target)
    with pytest.raises(OSError):
        check_changed.emit_github_outputs(
            event_name="pull_request",
            base_sha="aaa",
            head_sha="bbb",
            github_output=gh_out_link,
            step_summary=None,
        )
    assert symlink_target.read_text(encoding="utf-8") == "untouched\n"
    capsys.readouterr()

    # Clean PR writes positive summary without notice
    gh_sum_clean = tmp_path / "step_summary_clean"
    monkeypatch.setattr(
        check_changed,
        "collect_pr_changed_files",
        lambda *_a, **_kw: ["custom_components/kraut_control/engine/controller.py"],
    )
    check_changed.emit_github_outputs(
        event_name="pull_request",
        base_sha="aaa",
        head_sha="bbb",
        github_output=None,
        step_summary=gh_sum_clean,
    )
    assert "no unreflected UI/locale changes" in gh_sum_clean.read_text(encoding="utf-8")
    assert "::notice" not in capsys.readouterr().out

    # Non-PR event skips PR diff collection and screenshot summary entirely
    gh_sum_push = tmp_path / "step_summary_push"

    def _should_not_be_called(*_a: object, **_kw: object) -> list[str]:
        raise AssertionError("collect_pr_changed_files must not run on non-PR events")

    monkeypatch.setattr(check_changed, "collect_pr_changed_files", _should_not_be_called)
    push_flags = check_changed.emit_github_outputs(
        event_name="push",
        base_sha="aaa",
        head_sha="bbb",
        github_output=None,
        step_summary=gh_sum_push,
    )
    assert push_flags == _ALL_CHECKS
    assert not gh_sum_push.exists()
    push_stdout = capsys.readouterr().out
    assert "python=true\n" in push_stdout
    assert "docs_only_py=false\n" in push_stdout
    assert "::notice" not in push_stdout


def test_main_hygiene_failure_and_github_output_cli(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify CLI --hygiene failure reporting, mutually exclusive modes, and --github-output."""
    with pytest.raises(SystemExit) as exc_info:
        check_changed.main(["--hygiene", "--github-output"])
    assert exc_info.value.code == 2
    capsys.readouterr()

    monkeypatch.setattr(check_changed, "check_hygiene", lambda: ["err one", "err two"])
    assert check_changed.main(["--hygiene"]) == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "HYGIENE ERROR: err one\nHYGIENE ERROR: err two\n" == captured.err

    recorded: list[dict[str, object]] = []

    def _fake_emit(
        *,
        event_name: str,
        base_sha: str,
        head_sha: str,
        github_output: Path | None,
        step_summary: Path | None,
        repo_root: Path | None = None,
    ) -> check_changed.ChangeFlags:
        recorded.append(
            {
                "event_name": event_name,
                "base_sha": base_sha,
                "head_sha": head_sha,
                "github_output": github_output,
                "step_summary": step_summary,
            }
        )
        return _ALL_CHECKS

    monkeypatch.setattr(check_changed, "emit_github_outputs", _fake_emit)

    gh_out = tmp_path / "out.txt"
    gh_sum = tmp_path / "sum.md"
    monkeypatch.setenv("EVENT_NAME", "pull_request")
    monkeypatch.setenv("BASE_SHA", "111")
    monkeypatch.setenv("HEAD_SHA", "222")
    monkeypatch.setenv("GITHUB_OUTPUT", f"  {gh_out}  ")
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(gh_sum))
    assert check_changed.main(["--github-output"]) == 0
    assert recorded[-1] == {
        "event_name": "pull_request",
        "base_sha": "111",
        "head_sha": "222",
        "github_output": gh_out,
        "step_summary": gh_sum,
    }

    monkeypatch.setenv("EVENT_NAME", "push")
    monkeypatch.delenv("BASE_SHA", raising=False)
    monkeypatch.delenv("HEAD_SHA", raising=False)
    monkeypatch.setenv("GITHUB_OUTPUT", "   ")
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    assert check_changed.main(["--github-output"]) == 0
    assert recorded[-1] == {
        "event_name": "push",
        "base_sha": "",
        "head_sha": "",
        "github_output": None,
        "step_summary": None,
    }

    # Errors during --github-output fail closed with exit code 1 and stderr diagnostics
    def _fail_emit(**_kw: object) -> check_changed.ChangeFlags:
        raise check_changed.GitCommandError("diff failed")

    monkeypatch.setattr(check_changed, "emit_github_outputs", _fail_emit)
    assert check_changed.main(["--github-output"]) == 1
    assert "ERROR: diff failed" in capsys.readouterr().err

    # Explicit --event-name / --base-sha / --head-sha flags override environment variables
    monkeypatch.setattr(check_changed, "emit_github_outputs", _fake_emit)
    monkeypatch.setenv("EVENT_NAME", "push")
    monkeypatch.setenv("BASE_SHA", "old1")
    monkeypatch.setenv("HEAD_SHA", "old2")
    assert (
        check_changed.main(
            [
                "--github-output",
                "--event-name",
                "pull_request",
                "--base-sha",
                "aaa111",
                "--head-sha",
                "bbb222",
            ]
        )
        == 0
    )
    assert recorded[-1]["event_name"] == "pull_request"
    assert recorded[-1]["base_sha"] == "aaa111"
    assert recorded[-1]["head_sha"] == "bbb222"

    # Mismatched single SHA on pull_request fails closed with exit code 2
    assert (
        check_changed.main(
            [
                "--github-output",
                "--event-name",
                "pull_request",
                "--base-sha",
                "aaa",
                "--head-sha",
                "",
            ]
        )
        == 2
    )
    assert "--base-sha and --head-sha" in capsys.readouterr().err

    # --github-outputs emits scope flags without screenshot staleness summary
    monkeypatch.undo()
    gh_out_only = tmp_path / "out_only.txt"
    gh_sum_only = tmp_path / "sum_only.md"
    monkeypatch.setenv("GITHUB_OUTPUT", str(gh_out_only))
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(gh_sum_only))
    monkeypatch.setattr(
        check_changed,
        "collect_pr_changed_files",
        lambda *_a, **_kw: ["frontend/src/cards/status/status-card.ts"],
    )
    assert (
        check_changed.main(
            [
                "--github-outputs",
                "--event-name",
                "pull_request",
                "--base-sha",
                "aaa",
                "--head-sha",
                "bbb",
            ]
        )
        == 0
    )
    assert "frontend=true\n" in gh_out_only.read_text(encoding="utf-8")
    assert not gh_sum_only.exists()
    assert "::notice" not in capsys.readouterr().out

    # --screenshot-staleness emits notice/summary on PR (with SHAs or --base fallback) and is a no-op on push
    assert (
        check_changed.main(
            [
                "--screenshot-staleness",
                "--event-name",
                "pull_request",
                "--base-sha",
                "aaa",
                "--head-sha",
                "bbb",
            ]
        )
        == 0
    )
    assert "Screenshots May Be Stale" in gh_sum_only.read_text(encoding="utf-8")
    assert "::notice title=Screenshots may be stale::" in capsys.readouterr().out

    gh_sum_fallback = tmp_path / "sum_fallback.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(gh_sum_fallback))
    monkeypatch.setattr(check_changed, "collect_changed_files", lambda _b: ["docs/SETUP.md"])
    assert (
        check_changed.main(
            [
                "--screenshot-staleness",
                "--event-name",
                "pull_request",
                "--base-sha",
                "",
                "--head-sha",
                "",
            ]
        )
        == 0
    )
    assert "no unreflected UI/locale changes" in gh_sum_fallback.read_text(encoding="utf-8")

    gh_sum_push = tmp_path / "sum_push.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(gh_sum_push))
    assert check_changed.main(["--screenshot-staleness", "--event-name", "push"]) == 0
    assert not gh_sum_push.exists()


def test_main_local_selective_checks_and_docs_only_pytest(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify default CLI mode handles errors, empty diffs, make targets, and docs pytest."""
    monkeypatch.delenv("QUIET", raising=False)
    monkeypatch.setattr(check_changed, "REPO_ROOT", tmp_path)

    invocations: list[tuple[list[str], Path, dict[str, str]]] = []
    returncodes: list[int] = []

    def _fake_run(
        cmd: list[str], *, cwd: Path, env: dict[str, str], check: bool
    ) -> subprocess.CompletedProcess[str]:
        assert check is False
        invocations.append((cmd, cwd, env))
        rc = returncodes.pop(0) if returncodes else 0
        return subprocess.CompletedProcess(cmd, rc)

    monkeypatch.setattr(subprocess, "run", _fake_run)

    # 0. Git failure in collect_changed_files fails closed with exit code 1 (ValueError -> 2)
    def _collect_fail(_base: str) -> list[str]:
        raise check_changed.GitCommandError("merge-base failed")

    monkeypatch.setattr(check_changed, "collect_changed_files", _collect_fail)
    assert check_changed.main(["--base", "main"]) == 1
    assert invocations == []
    assert "ERROR: merge-base failed" in capsys.readouterr().err

    def _collect_bad_ref(_base: str) -> list[str]:
        raise ValueError("Invalid git base ref")

    monkeypatch.setattr(check_changed, "collect_changed_files", _collect_bad_ref)
    assert check_changed.main(["--base=--bad"]) == 2
    assert invocations == []
    assert "ERROR: Invalid git base ref" in capsys.readouterr().err

    # 1. No changed files relative to custom --base exits 0 without running make
    seen_bases: list[str] = []

    def _collect_empty(base: str) -> list[str]:
        seen_bases.append(base)
        return []

    monkeypatch.setattr(check_changed, "collect_changed_files", _collect_empty)
    assert check_changed.main(["--base", "origin/main"]) == 0
    assert seen_bases == ["origin/main"]
    assert invocations == []
    assert "No changed files relative to origin/main; nothing to check." in capsys.readouterr().out

    # 1b. --dry-run prints selected targets & changed paths without invoking make or pytest
    monkeypatch.setattr(check_changed, "collect_changed_files", lambda _base: ["docs/SETUP.md"])
    assert check_changed.main(["--dry-run"]) == 0
    dry_docs = capsys.readouterr().out
    assert "[dry-run] Changed files (1): would run make hygiene docs-lint && pytest " in dry_docs
    assert "  docs/SETUP.md" in dry_docs
    assert invocations == []

    monkeypatch.setattr(
        check_changed,
        "collect_changed_files",
        lambda _base: ["custom_components/kraut_control/engine/controller.py"],
    )
    assert check_changed.main(["--dry-run", "--quiet"]) == 0
    dry_quiet = capsys.readouterr().out
    assert (
        "[dry-run] Changed files (1): would run QUIET=1 make hygiene lint mypy simulate test"
        in dry_quiet
    )
    assert "  custom_components/kraut_control/engine/controller.py" in dry_quiet
    assert invocations == []

    # 2. Python change runs scoped make targets without forcing QUIET=1
    monkeypatch.setattr(
        check_changed,
        "collect_changed_files",
        lambda _base: ["custom_components/kraut_control/engine/controller.py"],
    )
    assert check_changed.main([]) == 0
    assert len(invocations) == 1
    cmd, cwd, env = invocations[0]
    assert cmd == ["make", "hygiene", "lint", "mypy", "simulate", "test"]
    assert cwd == tmp_path
    assert "QUIET" not in env
    assert (
        "Changed files (1): running make hygiene lint mypy simulate test" in capsys.readouterr().out
    )

    # 3. QUIET=1 env activates quiet mode and --browser includes test-browser
    invocations.clear()
    monkeypatch.setenv("QUIET", "1")
    monkeypatch.setattr(
        check_changed,
        "collect_changed_files",
        lambda _base: ["frontend/src/cards/nav/nav-card.ts"],
    )
    assert check_changed.main(["--browser"]) == 0
    assert invocations[0][0] == [
        "make",
        "hygiene",
        "export-schema-check",
        "i18n-check",
        "js-check",
        "test-browser",
    ]
    assert invocations[0][2]["QUIET"] == "1"

    # 4. Make failure short-circuits before docs-only pytest
    invocations.clear()
    monkeypatch.delenv("QUIET", raising=False)
    monkeypatch.setattr(check_changed, "collect_changed_files", lambda _base: ["docs/SETUP.md"])
    returncodes[:] = [2]
    assert check_changed.main([]) == 2
    assert [c[0] for c in invocations] == [["make", "hygiene", "docs-lint"]]

    # 5. Docs-only change without .venv/bin/pytest falls back to system pytest with -v
    invocations.clear()
    returncodes[:] = [0, 0]
    assert check_changed.main([]) == 0
    assert [c[0] for c in invocations] == [
        ["make", "hygiene", "docs-lint"],
        [
            "pytest",
            "-v",
            "--no-header",
            "--tb=short",
            "tests/components/kraut_control/test_field_guide.py",
            "tests/components/kraut_control/test_strings.py",
        ],
    ]
    assert "Running docs/terminology pytest subset" in capsys.readouterr().out

    # 6. Docs-only change with .venv/bin/pytest and --quiet uses venv pytest with -q & propagates rc
    invocations.clear()
    venv_pytest = tmp_path / ".venv" / "bin" / "pytest"
    venv_pytest.parent.mkdir(parents=True)
    venv_pytest.write_text("#!/bin/sh\n", encoding="utf-8")
    returncodes[:] = [0, 1]
    assert check_changed.main(["--quiet"]) == 1
    assert [c[0] for c in invocations] == [
        ["make", "hygiene", "docs-lint"],
        [
            str(venv_pytest),
            "-q",
            "--no-header",
            "--tb=short",
            "tests/components/kraut_control/test_field_guide.py",
            "tests/components/kraut_control/test_strings.py",
        ],
    ]
    assert invocations[0][2]["QUIET"] == "1"
    assert invocations[1][2]["QUIET"] == "1"

    # 7. OS launch failure (e.g. missing make binary) returns 1 with stderr diagnostic
    def _raise_oserror(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        raise FileNotFoundError("make not found")

    monkeypatch.setattr(subprocess, "run", _raise_oserror)
    assert check_changed.main([]) == 1
    assert "ERROR: Failed to execute `make`" in capsys.readouterr().err


def test_shared_codegen_cli_write_and_check_modes(tmp_path: Path) -> None:
    """Verify shared codegen CLI writes output and detects in-sync vs out-of-sync files."""
    out_file = tmp_path / "gen" / "sample.ts"

    # Out of sync before file exists
    rc_missing = _codegen.run_codegen_cli(
        argv=["--check"],
        description="test",
        check_help="check",
        output_path=out_file,
        repo_root=tmp_path,
        source_label="src.py",
        sync_command="make sync",
        render=lambda: "export type A = string;\n",
    )
    assert rc_missing == 1

    # Write mode creates parent dirs and writes file
    rc_write = _codegen.run_codegen_cli(
        argv=[],
        description="test",
        check_help="check",
        output_path=out_file,
        repo_root=tmp_path,
        source_label="src.py",
        sync_command="make sync",
        render=lambda: "export type A = string;\n",
    )
    assert rc_write == 0
    assert out_file.read_text(encoding="utf-8") == "export type A = string;\n"

    # Check mode now succeeds
    rc_ok = _codegen.run_codegen_cli(
        argv=["--check"],
        description="test",
        check_help="check",
        output_path=out_file,
        repo_root=tmp_path,
        source_label="src.py",
        sync_command="make sync",
        render=lambda: "export type A = string;\n",
    )
    assert rc_ok == 0


class TestShipPrTool:
    @pytest.mark.parametrize("branch", ["main", "master", "HEAD"])
    def test_refuses_default_or_detached_branch(
        self, branch: str, capsys: pytest.CaptureFixture[str]
    ) -> None:
        with patch.object(ship_pr, "_current_branch", return_value=branch):
            assert ship_pr.main([]) == 2
        assert f"Refusing to ship from '{branch}'" in capsys.readouterr().err

    def test_refuses_dirty_tree_without_commit_flag(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        with (
            patch.object(ship_pr, "_current_branch", return_value="feat/demo"),
            patch.object(ship_pr, "_working_tree_dirty", return_value=True),
        ):
            assert ship_pr.main(["--skip-check"]) == 2
        assert "uncommitted changes" in capsys.readouterr().err

    def test_dry_run_sync_full_commit_and_custom_pr_flags(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        with (
            patch.object(ship_pr, "_current_branch", return_value="feat/demo"),
            patch.object(ship_pr, "_working_tree_dirty", return_value=True),
        ):
            rc = ship_pr.main(
                [
                    "--sync",
                    "--full",
                    "--commit",
                    "feat: demo",
                    "--title",
                    "Demo PR",
                    "--body",
                    "Body text",
                    "--no-auto-merge",
                    "--dry-run",
                ]
            )
        assert rc == 0
        out = capsys.readouterr().out
        assert "[dry-run] make sync" in out
        assert "[dry-run] make check-full" in out
        assert "[dry-run] git add -A" in out
        assert "[dry-run] git commit -m 'feat: demo'" in out
        assert "[dry-run] git push -u origin -- refs/heads/feat/demo" in out
        assert "[dry-run] gh pr create --title 'Demo PR' --body 'Body text'" in out
        assert "gh pr merge" not in out

    def test_reuses_existing_open_pr_and_propagates_step_failures(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        cmds: list[list[str]] = []

        def fake_run(
            cmd: list[str],
            *,
            env: dict[str, str] | None = None,
            dry_run: bool = False,
            timeout: float = 0.0,
        ) -> int:
            cmds.append(cmd)
            return 0

        with (
            patch.object(ship_pr, "_current_branch", return_value="feat/demo"),
            patch.object(ship_pr, "_working_tree_dirty", return_value=False),
            patch.object(ship_pr, "_existing_pr_url", return_value="https://example.invalid/pr/1"),
            patch.object(ship_pr, "_run", side_effect=fake_run),
        ):
            assert ship_pr.main([]) == 0
        assert ["make", "check-ai"] in cmds
        assert ["git", "push", "-u", "origin", "--", "refs/heads/feat/demo"] in cmds
        assert ["gh", "pr", "merge", "--auto", "--squash"] in cmds
        assert not any(cmd[:3] == ["gh", "pr", "create"] for cmd in cmds)
        assert "Using existing open PR: https://example.invalid/pr/1" in capsys.readouterr().out

        with (
            patch.object(ship_pr, "_current_branch", return_value="feat/demo"),
            patch.object(ship_pr, "_working_tree_dirty", return_value=False),
            patch.object(ship_pr, "_run", return_value=1),
        ):
            assert ship_pr.main(["--skip-check"]) == 1


class TestCodegenAndTranslationTools:
    def test_generate_ws_types_rejects_unsupported_ast_and_detects_drift(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        assert generate_ws_types.main(["--check"]) == 0

        unsupported_expr = ast.parse("set[str]", mode="eval").body
        with pytest.raises(ValueError, match="Unsupported schema annotation AST"):
            generate_ws_types._convert_annotation(unsupported_expr)

        schemas_dir = tmp_path / "schemas"
        schemas_dir.mkdir()
        (schemas_dir / "bad.py").write_text(
            "from typing import TypedDict\n\nclass Bad(TypedDict):\n    x: set[str]\n",
            encoding="utf-8",
        )
        with pytest.raises(ValueError, match="Unsupported schema annotation AST"):
            generate_ws_types.generate_ts_source(schemas_dir)

        out_file = tmp_path / "ws_types.ts"
        out_file.write_text("// stale\n", encoding="utf-8")
        monkeypatch.setattr(generate_ws_types, "REPO_ROOT", tmp_path)
        monkeypatch.setattr(generate_ws_types, "OUTPUT_PATH", out_file)

        assert generate_ws_types.main(["--check"]) == 1
        assert "out of sync" in capsys.readouterr().out

        assert generate_ws_types.main([]) == 0
        assert out_file.read_text(encoding="utf-8") == generate_ws_types.generate_ts_source()

    def test_sync_translations_reports_counter_multiplicity_and_tree_errors(
        self, tmp_path: Path
    ) -> None:
        base = tmp_path / "en.json"
        bad_root = tmp_path / "bad_root.json"
        bad_tree = tmp_path / "de.json"
        base.write_text(
            json.dumps(
                {
                    "title": "Hello {name}",
                    "repeat": "Compare {x} with {x}",
                    "items": ["{count} rooms", {"nested": "{y}"}],
                    "flag": True,
                }
            ),
            encoding="utf-8",
        )
        bad_root.write_text(json.dumps(["not", "an", "object"]), encoding="utf-8")
        bad_tree.write_text(
            json.dumps(
                {
                    "title": "Hallo '{wrong}'",
                    "repeat": "Vergleiche {x}",
                    "items": ["only-one"],
                    "flag": "wrong-type",
                    "extra": "x",
                }
            ),
            encoding="utf-8",
        )

        root_errors = sync_translations.validate_json_tree_parity(bad_root, [base])
        assert any("root must be a JSON object" in err for err in root_errors)

        parity_errors = sync_translations.validate_json_tree_parity(base, [bad_root, bad_tree])
        assert any("root must be a JSON object" in err for err in parity_errors)
        assert any("extra 1 keys" in err for err in parity_errors)
        assert any(
            "[repeat]: placeholder mismatch" in err and "{'x': 2}" in err and "{'x': 1}" in err
            for err in parity_errors
        )
        assert any("list length mismatch" in err for err in parity_errors)
        assert any("type mismatch" in err for err in parity_errors)

        hassfest_errors = sync_translations.validate_hassfest_strings([bad_tree])
        assert any("quoted placeholder forbidden by Hassfest" in err for err in hassfest_errors)

    def test_sync_translations_check_reports_drift_and_cross_dir_locale_mismatch(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        translations_dir = tmp_path / "translations"
        locale_dir = tmp_path / "locale"
        fg_dir = locale_dir / "field_guide"
        translations_dir.mkdir()
        fg_dir.mkdir(parents=True)

        strings_path = tmp_path / "strings.json"
        strings_path.write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        en_trans = translations_dir / "en.json"
        en_trans.write_text(json.dumps({"a": "stale"}), encoding="utf-8")
        (translations_dir / "de.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (locale_dir / "en.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (locale_dir / "de.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (locale_dir / "fr.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (fg_dir / "en.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (fg_dir / "de.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")

        monkeypatch.setattr(sync_translations, "STRINGS_PATH", strings_path)
        monkeypatch.setattr(sync_translations, "EN_TRANSLATION_PATH", en_trans)
        monkeypatch.setattr(sync_translations, "TRANSLATIONS_DIR", translations_dir)
        monkeypatch.setattr(sync_translations, "LOCALE_DIR", locale_dir)
        monkeypatch.setattr(sync_translations, "FIELD_GUIDE_LOCALE_DIR", fg_dir)
        monkeypatch.setattr(sync_translations, "sync_card_i18n", lambda *, check_only=False: False)

        assert sync_translations.main(["--check"]) == 1
        err_out = capsys.readouterr().err
        assert "translations/en.json is out of sync" in err_out
        assert "frontend/src/generated/i18n/ is out of sync" in err_out
        assert "Locale code mismatch across translations/" in err_out

        # Matching translations/ and locale/ but missing a language in locale/field_guide/ also fails
        en_trans.write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (locale_dir / "fr.json").unlink()
        (fg_dir / "de.json").unlink()
        monkeypatch.setattr(sync_translations, "sync_card_i18n", lambda *, check_only=False: True)
        assert sync_translations.main(["--check"]) == 1
        assert "Locale code mismatch across translations/" in capsys.readouterr().err
