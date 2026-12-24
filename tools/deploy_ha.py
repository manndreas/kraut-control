"""Install, update, rollback, or restore the official KrautControl release on Home Assistant."""

from __future__ import annotations

import sys
from pathlib import Path

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from tools._ha_deploy import DeploySpec
from tools._ha_deploy import main as _run_main

SPEC = DeploySpec(
    domain="kraut_control",
    display_name="KrautControl",
    github_repo="manndreas/kraut-control",
    release_asset_prefix="kraut-control",
    source_relpath="custom_components/kraut_control",
    blueprints_relpath="blueprints/automation/kraut_control",
    bundle_check_cmd=("node", "frontend/build.mjs", "--check"),
    frontend_build_cmd=("node", "frontend/build.mjs"),
    repo_root=Path(__file__).resolve().parent.parent,
)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for deploying KrautControl to Home Assistant."""
    return _run_main(SPEC, argv)


if __name__ == "__main__":
    sys.exit(main())
