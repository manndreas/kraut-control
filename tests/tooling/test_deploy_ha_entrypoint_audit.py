"""Unit tests for the tools/deploy_ha.py CLI wrapper contract and repository parity."""

from __future__ import annotations

import ast
import json
import runpy
import subprocess
import sys
from pathlib import Path
from typing import Final, get_args, get_origin, get_type_hints
from unittest.mock import patch

import pytest

from tools import deploy_ha, release_helpers
from tools._ha_deploy import DeploySpec, models


def test_public_exports_and_spec_typing() -> None:
    """Verify public exports, Final annotation, and runtime immutability of SPEC."""
    assert deploy_ha.__all__ == ["SPEC", "main"]
    for name in deploy_ha.__all__:
        assert hasattr(deploy_ha, name)

    hints = get_type_hints(deploy_ha)
    assert get_origin(hints["SPEC"]) is Final
    assert get_args(hints["SPEC"]) == (DeploySpec,)
    assert isinstance(deploy_ha.SPEC, DeploySpec)

    with pytest.raises(AttributeError):
        setattr(deploy_ha.SPEC, "domain", "other")


def test_spec_matches_repository_configuration() -> None:
    """Keep deploy_ha.SPEC aligned with manifest.json, hacs.json, release workflow, and Makefile."""
    spec = deploy_ha.SPEC
    assert spec.repo_root == models.REPO_ROOT
    assert spec.repo_root.is_dir()
    assert not spec.repo_root.is_symlink()

    source_dir = spec.repo_root / spec.source_relpath
    manifest_path = source_dir / "manifest.json"
    assert manifest_path.is_file()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert spec.domain == manifest["domain"]
    assert spec.display_name == manifest["name"]
    assert f"github.com/{spec.github_repo}" in manifest["documentation"]
    assert f"github.com/{spec.github_repo}" in manifest["issue_tracker"]

    hacs_meta = json.loads((spec.repo_root / "hacs.json").read_text(encoding="utf-8"))
    assert spec.display_name == hacs_meta["name"]

    assert spec.blueprints_relpath is not None
    blueprints_dir = spec.repo_root / spec.blueprints_relpath
    assert blueprints_dir.is_dir()
    assert list(blueprints_dir.glob("*.yaml"))

    assert spec.frontend_build_cmd == ("node", "frontend/build.mjs")
    assert spec.bundle_check_cmd == ("node", "frontend/build.mjs", "--check")
    assert (spec.repo_root / spec.frontend_build_cmd[1]).is_file()

    release_workflow = (spec.repo_root / ".github" / "workflows" / "release.yml").read_text(
        encoding="utf-8"
    )
    assert "python3 -m tools.release_helpers resolve-tag" in release_workflow
    assert release_helpers.RELEASE_ASSET_PREFIX == spec.release_asset_prefix
    assert (
        release_helpers.resolve_release_metadata(tag="v1.0.0").zip_name
        == f"{spec.release_asset_prefix}-v1.0.0.zip"
    )

    makefile_text = (spec.repo_root / "Makefile").read_text(encoding="utf-8")
    assert "$(PYTHON) -m tools.deploy_ha" in makefile_text


def test_main_forwards_sequence_none_empty_and_exit_codes() -> None:
    """Verify main() accepts any Sequence[str] | None, copies inputs, and forwards exit codes."""
    seen_calls: list[tuple[DeploySpec, list[str] | None]] = []

    def _fake_run_main(spec: DeploySpec, argv: list[str] | None = None) -> int:
        seen_calls.append((spec, None if argv is None else list(argv)))
        if argv is not None:
            argv.append("--mutated-downstream")
        return {0: 0, 1: 1, 2: 2, 3: 130}[len(seen_calls) - 1]

    caller_list = ["--offline"]
    with patch.object(deploy_ha, "_run_main", side_effect=_fake_run_main):
        assert deploy_ha.main() == 0
        assert deploy_ha.main(()) == 1
        assert deploy_ha.main(("--offline", "--skip-build-check")) == 2
        assert deploy_ha.main(caller_list) == 130

    assert caller_list == ["--offline"]
    assert seen_calls == [
        (deploy_ha.SPEC, None),
        (deploy_ha.SPEC, []),
        (deploy_ha.SPEC, ["--offline", "--skip-build-check"]),
        (deploy_ha.SPEC, ["--offline"]),
    ]


def test_direct_script_sys_path_bootstrap_inserts_once_and_avoids_duplicates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify direct script execution adds repo_root only when absent from sys.path."""
    script_path = deploy_ha.SPEC.repo_root / "tools" / "deploy_ha.py"
    repo_root_str = str(deploy_ha.SPEC.repo_root)
    monkeypatch.setattr(sys, "argv", [str(script_path), "--help"])

    # Absent from sys.path: inserted at index 0.
    without_repo = [entry for entry in sys.path if entry != repo_root_str]
    monkeypatch.setattr(sys, "path", list(without_repo))
    with pytest.raises(SystemExit) as exc_absent:
        runpy.run_path(str(script_path), run_name="__main__")
    assert exc_absent.value.code == 0
    assert sys.path[0] == repo_root_str
    assert sys.path.count(repo_root_str) == 1

    # Already present in sys.path: kept without inserting a duplicate.
    with_repo = ["/nonexistent-sentinel", repo_root_str, *without_repo]
    monkeypatch.setattr(sys, "path", list(with_repo))
    with pytest.raises(SystemExit) as exc_present:
        runpy.run_path(str(script_path), run_name="__main__")
    assert exc_present.value.code == 0
    assert sys.path == with_repo


def test_direct_isolated_and_module_cli_invocations(tmp_path: Path) -> None:
    """Verify isolated direct script execution, exit-code forwarding, and python -m execution."""
    script_path = deploy_ha.SPEC.repo_root / "tools" / "deploy_ha.py"

    # Isolated mode (-I) omits PYTHONPATH, cwd, and site-packages, proving stdlib purity.
    direct_help = subprocess.run(
        [sys.executable, "-I", str(script_path), "--help"],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
    )
    assert direct_help.returncode == 0
    assert "KrautControl" in direct_help.stdout

    direct_err = subprocess.run(
        [sys.executable, "-I", str(script_path), "--yes"],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
    )
    assert direct_err.returncode == 2
    assert "--yes requires --apply" in direct_err.stderr

    module_help = subprocess.run(
        [sys.executable, "-m", "tools.deploy_ha", "--help"],
        cwd=deploy_ha.SPEC.repo_root,
        capture_output=True,
        text=True,
        check=False,
    )
    assert module_help.returncode == 0
    assert "KrautControl" in module_help.stdout


def test_entrypoint_imports_only_stdlib_and_ha_deploy() -> None:
    """Ensure tools/deploy_ha.py stays strictly stdlib-only outside tools._ha_deploy."""
    script_path = deploy_ha.SPEC.repo_root / "tools" / "deploy_ha.py"
    tree = ast.parse(script_path.read_text(encoding="utf-8"), filename=str(script_path))
    allowed_stdlib = sys.stdlib_module_names | {"__future__"}

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root_pkg = alias.name.split(".", 1)[0]
                assert root_pkg in allowed_stdlib, f"Unexpected non-stdlib import: {alias.name}"
        elif isinstance(node, ast.ImportFrom):
            assert node.level == 0 and node.module is not None
            if node.module == "tools._ha_deploy":
                continue
            root_pkg = node.module.split(".", 1)[0]
            assert root_pkg in allowed_stdlib, f"Unexpected non-stdlib import: {node.module}"
