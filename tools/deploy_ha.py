"""Install, update, rollback, or restore the official KrautControl release on Home Assistant."""

from __future__ import annotations

import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Final

_REPO_ROOT: Final[Path] = Path(__file__).resolve().parent.parent

# Allow direct script execution (`python tools/deploy_ha.py`) without duplicating sys.path entries.
if __package__ in {None, ""} and str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from tools._ha_deploy import DeploySpec  # noqa: E402
from tools._ha_deploy import main as _run_main  # noqa: E402

__all__ = ["SPEC", "main"]

SPEC: Final[DeploySpec] = DeploySpec(
    domain="kraut_control",
    display_name="KrautControl",
    github_repo="manndreas/kraut-control",
    release_asset_prefix="kraut-control",
    source_relpath="custom_components/kraut_control",
    blueprints_relpath="blueprints/automation/kraut_control",
    bundle_check_cmd=("node", "frontend/build.mjs", "--check"),
    frontend_build_cmd=("node", "frontend/build.mjs"),
    repo_root=_REPO_ROOT,
)


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for deploying KrautControl to Home Assistant."""
    return _run_main(SPEC, None if argv is None else list(argv))


if __name__ == "__main__":
    raise SystemExit(main())
