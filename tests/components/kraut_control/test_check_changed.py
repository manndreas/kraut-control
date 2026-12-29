"""Unit tests for CI/tooling scripts (check_changed, _codegen, ship_pr, ws_types, i18n)."""

from __future__ import annotations

import ast
import json
import subprocess
from pathlib import Path
from typing import Final
from unittest.mock import patch

import pytest

from tools import _codegen, check_changed, generate_ws_types, ship_pr, sync_translations

_ALL_CHECKS: Final[dict[str, bool]] = {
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

    # Global files trigger every check (including Makefile)
    assert check_changed.classify_changes(["Makefile"]) == _ALL_CHECKS

    # Docs-only PR skips full Python & Frontend but enables docs_only_py and docs
    assert check_changed.classify_changes(["docs/SETUP.md"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": True,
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

    # Markdownlint config triggers docs lint only (not docs_only_py)
    assert check_changed.classify_changes([".markdownlint-cli2.jsonc"]) == {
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

    # Export JSON schema triggers Python + frontend checks without docs_only_py
    assert check_changed.classify_changes(["docs/schemas/run_export.schema.json"]) == {
        "ha_meta": False,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": False,
        "docs": False,
    }

    # Frontend card source triggers frontend + frontend_browser only
    assert check_changed.classify_changes(["frontend/src/cards/run/run-card.ts"]) == {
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

    # Shared codegen helper triggers python + frontend; check_changed.py itself is global
    assert check_changed.classify_changes(["tools/_codegen.py"]) == {
        "ha_meta": False,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": False,
        "docs": False,
    }
    assert check_changed.classify_changes(["tools/check_changed.py"]) == _ALL_CHECKS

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
    assert check_changed.select_targets(["Makefile"], include_browser=False, quiet=True) == (
        ["check-ai"],
        False,
    )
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


def test_check_hygiene_flags_missing_codeql_bad_exec_bits_and_git_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify check_hygiene catches missing CodeQL, bad 100755 bits, and git errors."""
    # Synthetic repo missing codeql.yml, with non-shebang exec, valid shebang, and deleted exec
    (tmp_path / "data.txt").write_bytes(b"plain text without shebang\n")
    (tmp_path / "script.sh").write_bytes(b"#!/usr/bin/env bash\necho ok\n")

    def _fake_run(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        stdout = (
            "100755 abcdef 0\tdata.txt\n"
            "100755 abcdef 0\tscript.sh\n"
            "100755 abcdef 0\tdeleted.sh\n"
            "100644 abcdef 0\tREADME.md\n"
        )
        return subprocess.CompletedProcess(["git", "ls-files", "-s"], 0, stdout=stdout, stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_run)
    errors = check_changed.check_hygiene(tmp_path)
    assert any("CodeQL" in err for err in errors)
    assert any("data.txt" in err for err in errors)
    assert not any("script.sh" in err for err in errors)
    assert not any("deleted.sh" in err for err in errors)

    # Non-zero git ls-files exit reports an explicit hygiene error
    workflows = tmp_path / ".github" / "workflows"
    workflows.mkdir(parents=True)
    (workflows / "codeql.yml").write_text("name: CodeQL\n", encoding="utf-8")

    def _fake_git_fail(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(
            ["git", "ls-files", "-s"], 128, stdout="", stderr="fatal: not a git repository"
        )

    monkeypatch.setattr(subprocess, "run", _fake_git_fail)
    assert check_changed.check_hygiene(tmp_path) == ["git ls-files -s failed with exit code 128"]


def test_check_hygiene_validates_github_action_sha_pinning(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify check_hygiene accepts 40-char SHAs and ./ local actions, and flags unpinned refs."""
    workflows = tmp_path / ".github" / "workflows"
    workflows.mkdir(parents=True)
    (workflows / "nested").mkdir()
    (workflows / "README.md").write_text("uses: actions/checkout@v1\n", encoding="utf-8")
    (workflows / "codeql.yml").write_text(
        "steps:\n"
        "  # uses: actions/checkout@v1\n"
        "  - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v7\n"
        "  - uses: ./.github/actions/local-step\n",
        encoding="utf-8",
    )

    def _fake_git_clean(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(["git", "ls-files", "-s"], 0, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_git_clean)
    assert check_changed.check_hygiene(tmp_path) == []

    (workflows / "ci.yaml").write_text(
        "steps:\n"
        "  - uses: actions/checkout@v7\n"
        "  - uses: 'org/tool@deadbeef'\n"
        "  - uses: ./.github/actions/helper\n"
        "  - uses: actions/setup-python@abcdef0123456789abcdef0123456789abcdef01\n",
        encoding="utf-8",
    )
    errors = check_changed.check_hygiene(tmp_path)
    assert len(errors) == 1
    assert "Unpinned GitHub Actions" in errors[0]
    assert "ci.yaml:2 (actions/checkout@v7)" in errors[0]
    assert "ci.yaml:3 (org/tool@deadbeef)" in errors[0]
    assert "./.github/actions/helper" not in errors[0]
    assert "actions/setup-python@" not in errors[0]


def test_git_lines_handles_success_blank_lines_and_nonzero_exit(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify _git_lines trims non-empty lines on success and returns [] on git failure."""
    seen: list[tuple[list[str], Path]] = []

    def _fake_ok(
        cmd: list[str], *, cwd: Path, **_kwargs: object
    ) -> subprocess.CompletedProcess[str]:
        seen.append((cmd, cwd))
        return subprocess.CompletedProcess(
            cmd, 0, stdout="  README.md \n\n  docs/SETUP.md\n   \n", stderr=""
        )

    monkeypatch.setattr(subprocess, "run", _fake_ok)
    assert check_changed._git_lines("diff", "--name-only", repo_root=tmp_path) == [
        "README.md",
        "docs/SETUP.md",
    ]
    assert seen == [(["git", "diff", "--name-only"], tmp_path)]

    def _fake_fail(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(cmd, 128, stdout="ignored\n", stderr="error")

    monkeypatch.setattr(subprocess, "run", _fake_fail)
    assert check_changed._git_lines("merge-base", "HEAD", "main", repo_root=tmp_path) == []


def test_collect_changed_files_merges_branch_working_tree_and_untracked(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify collect_changed_files deduplicates across branch, worktree, and untracked files."""
    calls: list[tuple[tuple[str, ...], Path]] = []

    def _fake_git_lines(*args: str, repo_root: Path = check_changed.REPO_ROOT) -> list[str]:
        calls.append((args, repo_root))
        mapping: dict[tuple[str, ...], list[str]] = {
            ("merge-base", "HEAD", "origin/main"): ["deadbeef"],
            ("diff", "--name-only", "deadbeef...HEAD"): ["b.py", "a.py"],
            ("diff", "--name-only", "HEAD"): ["a.py", "c.md"],
            ("ls-files", "--others", "--exclude-standard"): ["d.ts", "c.md"],
        }
        return mapping[args]

    monkeypatch.setattr(check_changed, "_git_lines", _fake_git_lines)
    assert check_changed.collect_changed_files("origin/main", repo_root=tmp_path) == [
        "a.py",
        "b.py",
        "c.md",
        "d.ts",
    ]
    assert [args for args, _ in calls] == [
        ("merge-base", "HEAD", "origin/main"),
        ("diff", "--name-only", "deadbeef...HEAD"),
        ("diff", "--name-only", "HEAD"),
        ("ls-files", "--others", "--exclude-standard"),
    ]
    assert all(root == tmp_path for _, root in calls)

    # When merge-base is unavailable, branch diff is skipped while local changes are still returned
    calls.clear()

    def _fake_no_merge_base(*args: str, repo_root: Path = check_changed.REPO_ROOT) -> list[str]:
        calls.append((args, repo_root))
        if args[0] == "merge-base":
            return []
        if args == ("diff", "--name-only", "HEAD"):
            return ["modified.py"]
        return ["untracked.md"]

    monkeypatch.setattr(check_changed, "_git_lines", _fake_no_merge_base)
    assert check_changed.collect_changed_files("missing-base", repo_root=tmp_path) == [
        "modified.py",
        "untracked.md",
    ]
    assert [args for args, _ in calls] == [
        ("merge-base", "HEAD", "missing-base"),
        ("diff", "--name-only", "HEAD"),
        ("ls-files", "--others", "--exclude-standard"),
    ]


def test_collect_pr_changed_files_handles_empty_shas_and_sorts_unique_paths(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify collect_pr_changed_files short-circuits missing SHAs and deduplicates diff output."""
    calls: list[tuple[tuple[str, ...], Path]] = []

    def _fake_git_lines(*args: str, repo_root: Path = check_changed.REPO_ROOT) -> list[str]:
        calls.append((args, repo_root))
        return ["z.py", "a.py", "z.py"]

    monkeypatch.setattr(check_changed, "_git_lines", _fake_git_lines)
    assert check_changed.collect_pr_changed_files("", "bbb", repo_root=tmp_path) == []
    assert check_changed.collect_pr_changed_files("aaa", "", repo_root=tmp_path) == []
    assert calls == []

    assert check_changed.collect_pr_changed_files("aaa", "bbb", repo_root=tmp_path) == [
        "a.py",
        "z.py",
    ]
    assert calls == [(("diff", "--name-only", "aaa...bbb"), tmp_path)]


def test_emit_github_outputs_writes_flags_and_screenshot_summary(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify --github-output writes GITHUB_OUTPUT flags and screenshot staleness summary."""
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

    # Stale UI PR with no GITHUB_STEP_SUMMARY still prints notice without writing a summary file
    check_changed.emit_github_outputs(
        event_name="pull_request",
        base_sha="aaa",
        head_sha="bbb",
        github_output=None,
        step_summary=None,
    )
    assert "::notice title=Screenshots may be stale::" in capsys.readouterr().out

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
    """Verify CLI --hygiene failure reporting and --github-output env forwarding."""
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
        repo_root: Path = check_changed.REPO_ROOT,
    ) -> dict[str, bool]:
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


def test_main_local_selective_checks_and_docs_only_pytest(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify default CLI mode handles empty diffs, make targets, quiet/browser, and docs pytest."""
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
        assert "[dry-run] git commit -m feat: demo" in out
        assert "[dry-run] git push -u origin feat/demo" in out
        assert "[dry-run] gh pr create --title Demo PR --body Body text" in out
        assert "gh pr merge" not in out

    def test_reuses_existing_open_pr_and_propagates_step_failures(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        cmds: list[list[str]] = []

        def fake_run(
            cmd: list[str], *, env: dict[str, str] | None = None, dry_run: bool = False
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
        assert ["git", "push", "-u", "origin", "feat/demo"] in cmds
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
