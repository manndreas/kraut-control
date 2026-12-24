"""Release-pinned GitHub documentation and JSON Schema URL helpers."""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Final

_REPO_BLOB_BASE_URL: Final = "https://github.com/manndreas/kraut-control/blob"
_REPO_RAW_BASE_URL: Final = "https://raw.githubusercontent.com/manndreas/kraut-control"
_SEMVER_RELEASE_RE: Final = re.compile(r"^\d+\.\d+\.\d+(?:[-.][0-9A-Za-z]+)*$")


def resolve_docs_ref(version: str | None) -> str:
    """Return the GitHub ref (``v<version>`` or ``main``) used for docs links."""
    cleaned = (version or "").strip()
    if (
        not cleaned
        or cleaned.startswith("0.0.0")
        or "dev" in cleaned.lower()
        or not _SEMVER_RELEASE_RE.fullmatch(cleaned)
    ):
        return "main"
    return f"v{cleaned}"


def _read_manifest_version(manifest_path: Path | None = None) -> str | None:
    """Read integration ``version`` from ``manifest.json`` on demand."""
    path = manifest_path or (Path(__file__).resolve().parent / "manifest.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return None
    version = data.get("version") if isinstance(data, dict) else None
    return version if isinstance(version, str) else None


@lru_cache(maxsize=1)
def docs_git_ref() -> str:
    """Return the GitHub ref pinning docs links to the installed release tag lazily."""
    return resolve_docs_ref(_read_manifest_version())


def docs_guide_base_url() -> str:
    """Return the release-pinned GitHub base URL for the Kraut Field Guide."""
    return f"{_REPO_BLOB_BASE_URL}/{docs_git_ref()}/docs/guide"


def docs_hardware_recipes_url() -> str:
    """Return the release-pinned GitHub URL for ``docs/HARDWARE_RECIPES.md``."""
    return f"{_REPO_BLOB_BASE_URL}/{docs_git_ref()}/docs/HARDWARE_RECIPES.md"


def export_schema_url(schema_version: int = 1) -> str:
    """Return the release-pinned raw GitHub URL for the grow-report JSON Schema."""
    return f"{_REPO_RAW_BASE_URL}/{docs_git_ref()}/docs/schemas/grow-report.v{schema_version}.schema.json"
