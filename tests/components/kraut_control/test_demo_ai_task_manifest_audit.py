"""Schema, Hassfest ordering, and HA loader checks for ``demo_ai_task/manifest.json``."""

from __future__ import annotations

import ast
import json
import re
import shutil
import types
from pathlib import Path
from typing import Final

from awesomeversion import AwesomeVersion, AwesomeVersionStrategy
from homeassistant import loader
from homeassistant.core import HomeAssistant

REPO_ROOT: Final = Path(__file__).resolve().parents[3]
FIXTURE_DIR: Final = REPO_ROOT / "tools" / "demo_config" / "fixtures" / "demo_ai_task"
MANIFEST_PATH: Final = FIXTURE_DIR / "manifest.json"

DOMAIN_RE: Final = re.compile(r"^[a-z0-9_]+$")
SUPPORTED_IOT_CLASSES: Final[frozenset[str]] = frozenset(
    {
        "assumed_state",
        "calculated",
        "cloud_polling",
        "cloud_push",
        "local_polling",
        "local_push",
    }
)
PROHIBITED_DEPENDENCIES: Final[frozenset[str]] = frozenset(
    {"homeassistant", "persistent_notification"}
)
HA_VERSION_STRATEGIES: Final[list[AwesomeVersionStrategy]] = [
    AwesomeVersionStrategy.CALVER,
    AwesomeVersionStrategy.SEMVER,
    AwesomeVersionStrategy.SIMPLEVER,
    AwesomeVersionStrategy.BUILDVER,
    AwesomeVersionStrategy.PEP440,
]


def _load_manifest_strict(path: Path) -> tuple[str, list[str], dict[str, object]]:
    """Read ``manifest.json``, reject duplicate keys, and preserve original key order."""
    raw_text = path.read_text(encoding="utf-8")
    ordered_keys: list[str] = []

    def _no_duplicate_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
        result: dict[str, object] = {}
        for key, value in pairs:
            assert key not in result, f"Duplicate JSON key {key!r} in {path}"
            result[key] = value
        return result

    parsed: object = json.loads(raw_text, object_pairs_hook=_no_duplicate_keys)
    assert isinstance(parsed, dict), f"Expected JSON object in {path}"
    ordered_keys.extend(parsed.keys())
    return raw_text, ordered_keys, parsed


def _extract_module_string_constant(path: Path, name: str) -> str | None:
    """Return top-level string assignment value for ``name`` in ``path`` if present."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for stmt in tree.body:
        if isinstance(stmt, ast.Assign):
            for target in stmt.targets:
                if (
                    isinstance(target, ast.Name)
                    and target.id == name
                    and isinstance(stmt.value, ast.Constant)
                    and isinstance(stmt.value.value, str)
                ):
                    return stmt.value.value
        elif (
            isinstance(stmt, ast.AnnAssign)
            and isinstance(stmt.target, ast.Name)
            and stmt.target.id == name
            and isinstance(stmt.value, ast.Constant)
            and isinstance(stmt.value.value, str)
        ):
            return stmt.value.value
    return None


def _collect_relative_init_imports(tree: ast.Module) -> dict[str, str]:
    """Map local names from ``from . import ...`` to their symbol names in ``__init__.py``."""
    imported: dict[str, str] = {}
    for stmt in tree.body:
        if isinstance(stmt, ast.ImportFrom) and stmt.level == 1 and stmt.module is None:
            for alias in stmt.names:
                if alias.name != "*":
                    imported[alias.asname or alias.name] = alias.name
    return imported


def _resolve_domain_expr(
    expr: ast.expr,
    path: Path,
    init_imports: dict[str, str],
) -> str | None:
    """Resolve a ``domain=...`` keyword from a literal, local constant, or ``from . import``."""
    if isinstance(expr, ast.Constant) and isinstance(expr.value, str):
        return expr.value
    if isinstance(expr, ast.Name):
        local_val = _extract_module_string_constant(path, expr.id)
        if local_val is not None:
            return local_val
        if expr.id in init_imports:
            init_path = path.parent / "__init__.py"
            if init_path.is_file():
                return _extract_module_string_constant(init_path, init_imports[expr.id])
    return None


def _extract_config_flow_domains(path: Path) -> set[str]:
    """Return ``domain=...`` class keyword values declared in ``config_flow.py``."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    init_imports = _collect_relative_init_imports(tree)
    domains: set[str] = set()
    for stmt in tree.body:
        if isinstance(stmt, ast.ClassDef):
            for kw in stmt.keywords:
                if kw.arg == "domain":
                    resolved = _resolve_domain_expr(kw.value, path, init_imports)
                    if resolved is not None:
                        domains.add(resolved)
    return domains


def test_extract_config_flow_domains_supports_literals_and_imported_constants(
    tmp_path: Path,
) -> None:
    """Verify domain extraction handles string literals, local constants, and sibling imports."""
    pkg = tmp_path / "demo_pkg"
    pkg.mkdir()
    (pkg / "__init__.py").write_text('DOMAIN: str = "demo_ai_task"\n', encoding="utf-8")

    literal_flow = pkg / "literal_flow.py"
    literal_flow.write_text(
        'class LiteralFlow(ConfigFlow, domain="demo_ai_task"):\n    pass\n',
        encoding="utf-8",
    )
    assert _extract_config_flow_domains(literal_flow) == {"demo_ai_task"}

    imported_flow = pkg / "imported_flow.py"
    imported_flow.write_text(
        "from . import DOMAIN\n\nclass ImportedFlow(ConfigFlow, domain=DOMAIN):\n    pass\n",
        encoding="utf-8",
    )
    assert _extract_config_flow_domains(imported_flow) == {"demo_ai_task"}

    aliased_flow = pkg / "aliased_flow.py"
    aliased_flow.write_text(
        "from . import DOMAIN as FLOW_DOMAIN\n\n"
        "class AliasedFlow(ConfigFlow, domain=FLOW_DOMAIN):\n    pass\n",
        encoding="utf-8",
    )
    assert _extract_config_flow_domains(aliased_flow) == {"demo_ai_task"}

    local_flow = pkg / "local_flow.py"
    local_flow.write_text(
        'LOCAL_DOMAIN = "local_demo"\n\n'
        "class LocalFlow(ConfigFlow, domain=LOCAL_DOMAIN):\n    pass\n",
        encoding="utf-8",
    )
    assert _extract_config_flow_domains(local_flow) == {"local_demo"}


def test_demo_ai_task_manifest_formatting_and_hassfest_key_order() -> None:
    """Keep UTF-8/LF 2-space JSON formatting, trailing newline, and Hassfest key order."""
    raw_bytes = MANIFEST_PATH.read_bytes()
    assert b"\r" not in raw_bytes, "manifest.json must use LF line endings"
    assert raw_bytes.endswith(b"\n"), "manifest.json must end with a trailing newline"

    raw_text, keys, manifest = _load_manifest_strict(MANIFEST_PATH)
    assert keys[:2] == ["domain", "name"], (
        f"Hassfest requires 'domain' then 'name' first; got {keys[:2]}"
    )
    remaining = keys[2:]
    assert remaining == sorted(remaining), (
        f"Hassfest requires keys after 'domain'/'name' in alphabetical order; got {remaining}"
    )
    assert raw_text == f"{json.dumps(manifest, indent=2)}\n"


def test_demo_ai_task_manifest_schema_and_fixture_consistency() -> None:
    """Validate keys, types, values, and cross-file domain agreement against HA 2026.12."""
    _, _, manifest = _load_manifest_strict(MANIFEST_PATH)

    allowed_keys = frozenset(loader.Manifest.__annotations__.keys())
    unknown_keys = sorted(set(manifest) - allowed_keys)
    assert not unknown_keys, f"Unknown manifest keys not in HA Manifest schema: {unknown_keys}"
    assert all(value is not None for value in manifest.values()), (
        "HA manifest keys must not have null values"
    )

    domain = manifest.get("domain")
    assert isinstance(domain, str) and DOMAIN_RE.fullmatch(domain) is not None
    assert domain == FIXTURE_DIR.name == "demo_ai_task"
    assert _extract_module_string_constant(FIXTURE_DIR / "__init__.py", "DOMAIN") == domain
    assert domain in _extract_config_flow_domains(FIXTURE_DIR / "config_flow.py")

    name = manifest.get("name")
    assert isinstance(name, str) and bool(name.strip())

    config_flow = manifest.get("config_flow")
    assert config_flow is True
    assert (FIXTURE_DIR / "config_flow.py").is_file()

    dependencies = manifest.get("dependencies")
    assert isinstance(dependencies, list) and dependencies
    assert all(isinstance(dep, str) and DOMAIN_RE.fullmatch(dep) for dep in dependencies)
    assert len(dependencies) == len(set(dependencies)), "Duplicate entries in dependencies"
    assert "ai_task" in dependencies
    assert not (set(dependencies) & PROHIBITED_DEPENDENCIES)

    iot_class = manifest.get("iot_class")
    assert isinstance(iot_class, str) and iot_class in SUPPORTED_IOT_CLASSES

    assert manifest["single_config_entry"] is True

    version = manifest.get("version")
    assert isinstance(version, str) and bool(version.strip())
    parsed_version = AwesomeVersion(version, ensure_strategy=HA_VERSION_STRATEGIES)
    assert parsed_version.valid


async def test_demo_ai_task_manifest_loads_via_ha_loader(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    """Verify HA 2026.12's loader accepts the custom integration manifest and resolves deps."""
    custom_root = tmp_path / "custom_components"
    shutil.copytree(FIXTURE_DIR, custom_root / "demo_ai_task")

    fake_pkg = types.ModuleType("custom_components")
    fake_pkg.__path__ = [str(custom_root)]

    integration = loader.Integration.resolve_from_root(hass, fake_pkg, "demo_ai_task")
    assert integration is not None
    assert integration.is_built_in is False
    assert integration.domain == "demo_ai_task"
    assert integration.name == "Demo AI Task (Offline)"
    assert integration.config_flow is True
    assert integration.iot_class == "calculated"
    assert integration.single_config_entry is True
    assert integration.dependencies == ["ai_task"]
    assert integration.version == AwesomeVersion("1.0.0")

    resolved_deps = await integration.resolve_dependencies()
    assert resolved_deps is not None
    assert {"ai_task", "conversation"} <= resolved_deps
