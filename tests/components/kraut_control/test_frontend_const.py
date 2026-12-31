"""Contract and parity tests for ``custom_components.kraut_control.frontend.const``."""

from __future__ import annotations

import ast
import re
from pathlib import Path, PurePosixPath
from typing import Final

from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.frontend import const as frontend_const
from custom_components.kraut_control.frontend import panel as frontend_panel
from custom_components.kraut_control.frontend import ws_api
from custom_components.kraut_control.frontend.const import (
    API_EXPORT_ZIP_BASE_URL,
    API_SNAPSHOTS_BASE_URL,
    DASHBOARD_URL_PATH,
    FIELD_GUIDE_VIEW_PATH,
    FRONTEND_CHUNKS_STATIC_URL,
    FRONTEND_FIELD_GUIDE_LOCALE_URL,
    FRONTEND_STATIC_URL,
    LUNG_ROOMS_VIEW_PATH,
    SETTINGS_VIEW_PATH,
    SIGNAL_FRONTEND_UPDATE,
)
from custom_components.kraut_control.frontend.export_zip_view import KrautControlExportZipView
from custom_components.kraut_control.frontend.snapshots_view import KrautControlSnapshotView

_REPO_ROOT: Final = Path(__file__).resolve().parents[3]
_CONST_PATH: Final = _REPO_ROOT / "custom_components" / "kraut_control" / "frontend" / "const.py"
_FRONTEND_SRC_DIR: Final = _REPO_ROOT / "frontend" / "src"
_FRONTEND_GENERATED_DIR: Final = _FRONTEND_SRC_DIR / "generated"
_FRONTEND_BUILD_PATH: Final = _REPO_ROOT / "frontend" / "build.mjs"

_TS_TOKEN_RE: Final = re.compile(
    r'"(?:\\.|[^"\\\r\n])*"'
    r"|'(?:\\.|[^'\\\r\n])*'"
    r"|//[^\r\n]*"
    r"|/\*[\s\S]*?\*/"
)
_TS_WS_LITERAL_RE: Final = re.compile(rf"""['"]({re.escape(DOMAIN)}/[a-z0-9_]+)['"]""")
_TS_WIDGET_SUB_PAIR_RE: Final = re.compile(
    r"""subscribeType\s*:\s*['"]([^'"]+)['"]\s*,\s*fallbackType\s*:\s*['"]([^'"]+)['"]""",
    re.DOTALL,
)
_URL_SLUG_RE: Final = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def _strip_ts_comments(source: str) -> str:
    """Strip ``//`` and ``/* ... */`` comments while preserving quoted string literals."""
    return _TS_TOKEN_RE.sub(
        lambda match: " " if match.group(0).startswith(("//", "/*")) else match.group(0),
        source,
    )


def _iter_frontend_ts_files() -> list[Path]:
    """Return all non-generated TypeScript source files under ``frontend/src/``."""
    return [
        path
        for path in sorted(_FRONTEND_SRC_DIR.rglob("*.ts"))
        if not path.is_relative_to(_FRONTEND_GENERATED_DIR)
    ]


def _exported_constants() -> dict[str, object]:
    """Return every module-level UPPER_CASE constant defined in ``frontend.const``."""
    return {
        name: value
        for name, value in vars(frontend_const).items()
        if name.isupper() and not name.startswith("_") and name != "DOMAIN"
    }


def _ws_type_constants() -> dict[str, str]:
    """Return all ``WS_TYPE_*`` constants from ``frontend.const``."""
    return {
        name: value
        for name, value in _exported_constants().items()
        if name.startswith("WS_TYPE_") and isinstance(value, str)
    }


def _annotation_is_final(annotation: ast.expr) -> bool:
    """Return True when an AST type annotation is ``Final`` or ``Final[...]``."""
    if isinstance(annotation, ast.Name):
        return annotation.id == "Final"
    if isinstance(annotation, ast.Subscript) and isinstance(annotation.value, ast.Name):
        return annotation.value.id == "Final"
    return False


def test_frontend_const_annotations_and_purity() -> None:
    """Enforce ``Final`` annotations and HA-/asyncio-free imports in ``frontend/const.py``."""
    tree = ast.parse(_CONST_PATH.read_text(encoding="utf-8"), filename=str(_CONST_PATH))

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert not alias.name.startswith(("homeassistant", "asyncio")), (
                    f"frontend/const.py must stay HA- and asyncio-free (found {alias.name})"
                )
        elif isinstance(node, ast.ImportFrom) and node.module:
            assert not node.module.startswith(("homeassistant", "asyncio")), (
                f"frontend/const.py must stay HA- and asyncio-free (found {node.module})"
            )

    annotated_names: set[str] = set()
    for node in tree.body:
        if isinstance(node, ast.Assign):
            raise AssertionError(
                f"Unannotated top-level assignment on line {node.lineno}; annotate with Final"
            )
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            assert _annotation_is_final(node.annotation), (
                f"{node.target.id} on line {node.lineno} must be annotated with Final"
            )
            annotated_names.add(node.target.id)

    assert set(_exported_constants()) == annotated_names


def test_frontend_const_values_uniqueness_and_ws_naming() -> None:
    """Enforce unique non-empty values and canonical ``WS_TYPE_*`` naming/fallback pairing."""
    consts = _exported_constants()
    assert consts, "Expected constants in frontend/const.py"
    for name, value in consts.items():
        assert isinstance(value, str) and value.strip() == value and value, (
            f"{name} must be a non-empty trimmed string, got {value!r}"
        )

    values = list(consts.values())
    assert len(values) == len(set(values)), "Duplicate constant values in frontend/const.py"

    ws_consts = _ws_type_constants()
    assert ws_consts
    for name, value in ws_consts.items():
        suffix = name.removeprefix("WS_TYPE_").lower()
        assert value == f"{DOMAIN}/{suffix}", f"{name} value {value!r} mismatches symbol name"
        if name.startswith("WS_TYPE_SUBSCRIBE_"):
            oneshot_name = f"WS_TYPE_{name.removeprefix('WS_TYPE_SUBSCRIBE_')}"
            assert oneshot_name in ws_consts, (
                f"{name} must have a paired one-shot fallback constant {oneshot_name}"
            )


async def test_ws_type_constants_match_registered_ws_commands(hass: HomeAssistant) -> None:
    """Every ``WS_TYPE_*`` constant must match the exact commands registered by ``ws_api``."""
    ws_api.register_ws_commands(hass)

    registered = {
        cmd
        for cmd in hass.data["websocket_api"]
        if isinstance(cmd, str) and cmd.startswith(f"{DOMAIN}/")
    }
    const_ws_types = set(_ws_type_constants().values())
    assert registered == const_ws_types

    for spec in ws_api.WIDGET_COMMAND_SPECS:
        assert spec.ws_type in const_ws_types
        if spec.subscribe_type is not None:
            cmd_name = spec.ws_type.removeprefix(f"{DOMAIN}/")
            assert spec.subscribe_type == f"{DOMAIN}/subscribe_{cmd_name}"


_BACKEND_ONLY_WS_TYPES: Final[frozenset[str]] = frozenset(
    {
        # Registered for admin clients ahead of upcoming UI button wiring.
        frontend_const.WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
    }
)


def test_ws_type_constants_match_typescript_frontend_usage() -> None:
    """Every ``WS_TYPE_*`` command must stay in strict bidirectional sync with ``frontend/src/``."""
    ts_ws_types: set[str] = set()
    ts_sub_pairs: set[tuple[str, str]] = set()

    for path in _iter_frontend_ts_files():
        stripped = _strip_ts_comments(path.read_text(encoding="utf-8"))
        ts_ws_types.update(_TS_WS_LITERAL_RE.findall(stripped))
        ts_sub_pairs.update(_TS_WIDGET_SUB_PAIR_RE.findall(stripped))

    const_ws_types = set(_ws_type_constants().values())
    assert ts_ws_types <= const_ws_types
    assert (const_ws_types - ts_ws_types) <= _BACKEND_ONLY_WS_TYPES

    backend_sub_pairs = {
        (spec.subscribe_type, spec.ws_type)
        for spec in ws_api.WIDGET_COMMAND_SPECS
        if spec.subscribe_type is not None
    } | {
        # Registered via dedicated async handlers in ws_api.py (Recorder executor query).
        (
            frontend_const.WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
            frontend_const.WS_TYPE_ACTIVITY_HISTORY,
        ),
    }
    assert ts_sub_pairs == backend_sub_pairs


def test_static_api_and_view_path_constants_match_python_and_typescript() -> None:
    """Verify signal, HTTP API, static asset, and Lovelace view paths stay aligned end-to-end."""
    assert SIGNAL_FRONTEND_UPDATE == f"{DOMAIN}_frontend_update"

    for api_url in (API_SNAPSHOTS_BASE_URL, API_EXPORT_ZIP_BASE_URL):
        assert api_url.startswith(f"/api/{DOMAIN}/")
        assert not api_url.endswith("/")
    assert KrautControlSnapshotView.url.startswith(f"{API_SNAPSHOTS_BASE_URL}/")
    assert KrautControlExportZipView.url.startswith(f"{API_EXPORT_ZIP_BASE_URL}/")

    for static_url in (
        FRONTEND_STATIC_URL,
        FRONTEND_CHUNKS_STATIC_URL,
        FRONTEND_FIELD_GUIDE_LOCALE_URL,
    ):
        assert static_url.startswith(f"/{DOMAIN}_static/")
        assert not static_url.endswith("/")

    # Entry JS imports lazy chunks via relative `./chunks/...` ESM paths, so both URLs
    # must share the same static directory prefix and match panel/esbuild output names.
    static_entry_path = PurePosixPath(FRONTEND_STATIC_URL)
    static_chunks_path = PurePosixPath(FRONTEND_CHUNKS_STATIC_URL)
    assert static_entry_path.parent == static_chunks_path.parent
    assert static_chunks_path.name == "chunks"
    assert static_entry_path.name == frontend_panel._JS_FILE.name
    assert static_chunks_path.name == frontend_panel._CHUNKS_DIR.name

    build_src = _FRONTEND_BUILD_PATH.read_text(encoding="utf-8")
    assert f'"{static_entry_path.stem}"' in build_src
    assert f'"{static_chunks_path.name}/[name]-[hash]"' in build_src

    locale_ctrl_src = _strip_ts_comments(
        (_FRONTEND_SRC_DIR / "cards" / "field_guide" / "locale_controller.ts").read_text(
            encoding="utf-8"
        )
    )
    assert f'DEFAULT_LOCALE_BASE = "{FRONTEND_FIELD_GUIDE_LOCALE_URL}"' in locale_ctrl_src

    for slug in (
        DASHBOARD_URL_PATH,
        LUNG_ROOMS_VIEW_PATH,
        FIELD_GUIDE_VIEW_PATH,
        SETTINGS_VIEW_PATH,
    ):
        assert _URL_SLUG_RE.match(slug), f"Invalid Lovelace URL slug: {slug!r}"

    strategy_src = _strip_ts_comments(
        (_FRONTEND_SRC_DIR / "strategy.ts").read_text(encoding="utf-8")
    )
    for kind in ("dashboard", "view", "section"):
        assert f'"ll-strategy-{kind}-{DASHBOARD_URL_PATH}"' in strategy_src
    assert f'"{SETTINGS_VIEW_PATH}"' in strategy_src

    overview_helpers_src = _strip_ts_comments(
        (_FRONTEND_SRC_DIR / "cards" / "overview" / "helpers.ts").read_text(encoding="utf-8")
    )
    assert f'"/{DASHBOARD_URL_PATH}/"' in overview_helpers_src
    assert f'"{LUNG_ROOMS_VIEW_PATH}"' in overview_helpers_src

    priority_badge_src = _strip_ts_comments(
        (_FRONTEND_SRC_DIR / "components" / "priority_badge.ts").read_text(encoding="utf-8")
    )
    assert f'"/{DASHBOARD_URL_PATH}/{FIELD_GUIDE_VIEW_PATH}"' in priority_badge_src
