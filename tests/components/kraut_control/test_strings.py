"""Quality-scale verification of strings.json, data_description coverage, and i18n parity."""

from __future__ import annotations

import ast
import importlib.machinery
import importlib.util
import json
import re
import struct
import sys
import tomllib
import types
from pathlib import Path
from typing import Any, Final, Protocol, get_args

import homeassistant.components as ha_components
import homeassistant.generated as ha_generated
import pytest
from annotatedyaml.loader import PythonSafeLoader
from homeassistant import loader as ha_loader
from homeassistant.core import HomeAssistant
from homeassistant.generated.entity_platforms import EntityPlatforms
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.entity import Entity
from homeassistant.util.yaml import load_yaml_dict

from custom_components.kraut_control.advisors.ai import AI_CAMERA_SCOPES, ALL_AI_SECTIONS
from custom_components.kraut_control.binary_sensor import (
    CURING_BURP_DESCRIPTION,
    GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
    IRRIGATION_LOCKOUT_DESCRIPTION,
    IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
    LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION,
    LUNG_ROOM_MOLD_RISK_DESCRIPTION,
)
from custom_components.kraut_control.button import (
    BUTTON_DESCRIPTIONS,
    IRRIGATION_BUTTON_DESCRIPTIONS,
)
from custom_components.kraut_control.calendar import KrautControlRunPlanCalendarEntity
from custom_components.kraut_control.climate import KrautControlClimateEntity
from custom_components.kraut_control.condition import CONDITIONS
from custom_components.kraut_control.const import (
    CAMERA_SNAPSHOTS_PER_DAY_OPTIONS,
    CAMERA_VIEW_OPTIONS,
    DOMAIN,
    EXPORT_FORMATS,
    HARVEST_SLOT_PREFERENCES,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    JOURNAL_PRESET_TAGS,
    SHARED_LUNG_ROOM_NEW,
    STATISTICS_RESOLUTIONS,
)
from custom_components.kraut_control.engine import IrrigationZoneStatus
from custom_components.kraut_control.engine.models import (
    ControllerStatus,
    FusionStrategy,
    GeneticsType,
    GrowthPhase,
    LightIntensityMode,
    LungRoomStatus,
    ManualTargetMode,
    OperatingMode,
    RunType,
    SensorPlacement,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
)
from custom_components.kraut_control.number import (
    LUNG_ROOM_NUMBER_DESCRIPTIONS,
    NUMBER_DESCRIPTIONS,
)
from custom_components.kraut_control.runs.digest import ALL_DIGEST_SECTIONS
from custom_components.kraut_control.runs.export import (
    RUN_SELECTION_ALL,
    RUN_SELECTION_CURRENT,
    RUN_SELECTION_LATEST,
)
from custom_components.kraut_control.select import (
    SELECT_DESCRIPTIONS,
    KrautControlGrowthPhaseSelect,
    KrautControlOperatingModeSelect,
)
from custom_components.kraut_control.sensor import (
    CURING_SENSOR_DESCRIPTIONS,
    GROWBOX_SENSOR_DESCRIPTIONS,
    IRRIGATION_SENSOR_DESCRIPTIONS,
    LUNG_ROOM_SENSOR_DESCRIPTIONS,
    KrautControlLifetimeEnergySensor,
    KrautControlProjectedRunCostSensor,
    KrautControlRunCostSensor,
)
from custom_components.kraut_control.services import async_setup_services
from custom_components.kraut_control.switch import (
    LUNG_ROOM_SWITCH_DESCRIPTIONS,
    SWITCH_DESCRIPTIONS,
)
from custom_components.kraut_control.trigger import TRIGGERS
from tests._windows_shims import install_windows_posix_shims
from tools.sync_translations import (
    validate_hassfest_strings,
    validate_json_tree_parity,
    validate_terminology,
)

_REPO_ROOT: Final = Path(__file__).resolve().parents[3]
_COMPONENT_DIR: Final = _REPO_ROOT / "custom_components" / "kraut_control"
_STRINGS_PATH: Final = _COMPONENT_DIR / "strings.json"
_EN_PATH: Final = _COMPONENT_DIR / "translations" / "en.json"

_UPPER_CONST_RE: Final = re.compile(r"^[A-Z][A-Z0-9_]*$")
_MDI_ICON_RE: Final = re.compile(r"^mdi:[a-z0-9]+(?:-[a-z0-9]+)*$")
_CONST_MODULES: Final[tuple[str, ...]] = (
    "const.py",
    "frontend/const.py",
    "services/const.py",
)
_VALID_IOT_CLASSES: Final[frozenset[str]] = frozenset(
    {
        "assumed_state",
        "calculated",
        "cloud_polling",
        "cloud_push",
        "local_polling",
        "local_push",
    }
)
# Always-loaded core/hook components that Hassfest does not expect in manifest dependencies.
_HA_HOOK_COMPONENTS: Final[frozenset[str]] = frozenset(
    {"diagnostics", "homeassistant", "repairs", "system_health"}
)
# Service-only / selector-only integrations (plus entity platforms invoked via services)
# declared in after_dependencies for startup ordering rather than non-platform Python imports.
_RUNTIME_ONLY_AFTER_DEPENDENCIES: Final[frozenset[str]] = frozenset({"ai_task", "weather"})


def _load_json(path: Path) -> dict[str, Any]:
    """Parse a JSON object while rejecting duplicate keys in any nested mapping."""

    def _reject_duplicates(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result: dict[str, Any] = {}
        for key, value in pairs:
            assert key not in result, f"Duplicate JSON key {key!r} in {path.name}"
            result[key] = value
        return result

    data: object = json.loads(
        path.read_text(encoding="utf-8"),
        object_pairs_hook=_reject_duplicates,
    )
    assert isinstance(data, dict), f"Expected JSON object in {path}"
    return data


def _assert_non_empty_str(value: object, context: str) -> None:
    """Assert that a localized label or description is a non-empty string."""
    assert isinstance(value, str) and value.strip(), f"Missing or blank string at {context}"


def _assert_flow_fields_have_descriptions(
    container: dict[str, Any],
    context: str,
) -> None:
    """Verify field labels and data_description keys match and are non-empty strings."""
    data = container.get("data", {})
    descriptions = container.get("data_description", {})
    assert set(descriptions) == set(data), f"Mismatch in {context}"
    for key in data:
        _assert_non_empty_str(data[key], f"{context}.data.{key}")
        _assert_non_empty_str(descriptions[key], f"{context}.data_description.{key}")


def _entity_translation_key(entity_cls: type[Entity]) -> str:
    """Resolve the class-level ``translation_key`` on a standalone ``Entity`` subclass."""
    probe = object.__new__(entity_cls)
    key = probe.translation_key
    assert isinstance(key, str) and key, f"Missing translation_key on {entity_cls.__name__}"
    return key


def _collect_public_const_names(tree: ast.Module) -> set[str]:
    """Collect module-level public ``UPPER_CASE`` constant names from an AST."""
    defined: set[str] = set()
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and _UPPER_CONST_RE.fullmatch(target.id):
                    defined.add(target.id)
        elif (
            isinstance(node, ast.AnnAssign)
            and isinstance(node.target, ast.Name)
            and _UPPER_CONST_RE.fullmatch(node.target.id)
        ):
            defined.add(node.target.id)
    return defined


def _collect_ast_references(tree: ast.Module) -> set[str]:
    """Collect all identifier, attribute, and imported symbol names referenced in an AST."""
    referenced: set[str] = set()
    for ast_node in ast.walk(tree):
        if isinstance(ast_node, ast.Name):
            referenced.add(ast_node.id)
        elif isinstance(ast_node, ast.Attribute):
            referenced.add(ast_node.attr)
        elif isinstance(ast_node, ast.ImportFrom):
            for alias in ast_node.names:
                referenced.add(alias.name)
    return referenced


class _YamlMark(Protocol):
    line: int


class _YamlNode(Protocol):
    id: str
    value: object
    start_mark: _YamlMark


def _check_yaml_node(node: _YamlNode, rel: str) -> None:
    """Recursively reject duplicate mapping keys in a YAML AST."""
    if node.id == "mapping" and isinstance(node.value, list):
        seen: set[str] = set()
        for key_node, val_node in node.value:
            key = str(key_node.value) if key_node.id == "scalar" else str(key_node)
            assert key not in seen, (
                f"Duplicate YAML key {key!r} in {rel}:{key_node.start_mark.line + 1}"
            )
            seen.add(key)
            _check_yaml_node(val_node, rel)
    elif node.id == "sequence" and isinstance(node.value, list):
        for item in node.value:
            _check_yaml_node(item, rel)


def test_every_flow_field_has_a_data_description() -> None:
    """Enforce Home Assistant Quality Scale config-flow rule across all steps and subentries."""
    strings = _load_json(_STRINGS_PATH)
    subentries = strings.get("config_subentries", {})
    fix_flow_issues = {
        issue_key: issue["fix_flow"]["step"]
        for issue_key, issue in strings.get("issues", {}).items()
        if "fix_flow" in issue
    }
    assert subentries
    assert fix_flow_issues

    step_groups = (
        *((flow_type, strings[flow_type]["step"]) for flow_type in ("config", "options")),
        *((f"config_subentries.{sub_type}", sub["step"]) for sub_type, sub in subentries.items()),
        *((f"issues.{issue_key}.fix_flow", steps) for issue_key, steps in fix_flow_issues.items()),
    )

    for group_name, steps in step_groups:
        assert steps, f"Expected at least one step in {group_name}"
        for step_id, step in steps.items():
            _assert_flow_fields_have_descriptions(step, f"{group_name}.{step_id}")
            for sec_id, sec in step.get("sections", {}).items():
                _assert_flow_fields_have_descriptions(
                    sec, f"{group_name}.{step_id}.sections.{sec_id}"
                )


def test_translations_match_strings_and_enum_options() -> None:
    """Verify en.json equals strings.json, EN/DE locales match keys/placeholders, and enums."""
    strings = _load_json(_STRINGS_PATH)
    en = _load_json(_EN_PATH)

    assert en == strings
    assert _EN_PATH.read_text(encoding="utf-8") == _STRINGS_PATH.read_text(encoding="utf-8")
    translation_files = sorted((_COMPONENT_DIR / "translations").glob("*.json"))
    assert {p.stem for p in translation_files} == {"en", "de"}
    for path in translation_files:
        _load_json(path)
    assert validate_json_tree_parity(_STRINGS_PATH, translation_files) == []
    assert validate_hassfest_strings([_STRINGS_PATH, *translation_files]) == []
    assert validate_terminology([_STRINGS_PATH, *translation_files]) == []

    selectors = strings["selector"]
    expected_selectors: dict[str, set[str]] = {
        "genetics_type": {e.value for e in GeneticsType},
        "growth_phase": {e.value for e in GrowthPhase},
        "operating_mode": {e.value for e in OperatingMode},
        "fusion_strategy": {e.value for e in FusionStrategy},
        "sensor_placement": {e.value for e in SensorPlacement},
        "standby_release_policy": {e.value for e in StandbyReleasePolicy},
        "ventilation_recovery_type": {e.value for e in VentilationRecoveryType},
        "substrate_type": {e.value for e in SubstrateType},
        "irrigation_mode": {IRRIGATION_MODE_INTERVAL, IRRIGATION_MODE_MOISTURE_AUTOPILOT},
        "shared_lung_room": {SHARED_LUNG_ROOM_NEW},
        "export_format": set(EXPORT_FORMATS),
        "statistics_resolution": set(STATISTICS_RESOLUTIONS),
        "run_selection": {RUN_SELECTION_LATEST, RUN_SELECTION_CURRENT, RUN_SELECTION_ALL},
        "camera_snapshots_per_day": set(CAMERA_SNAPSHOTS_PER_DAY_OPTIONS),
        "camera_view": set(CAMERA_VIEW_OPTIONS),
        "ai_camera_scope": set(AI_CAMERA_SCOPES),
        "ai_section": set(ALL_AI_SECTIONS),
        "journal_category": set(JOURNAL_PRESET_TAGS),
        "harvest_slot_preference": set(HARVEST_SLOT_PREFERENCES),
        "digest_section": set(ALL_DIGEST_SECTIONS),
        "run_type": {e.value for e in RunType},
    }
    assert set(selectors) == set(expected_selectors)
    assert "camera_card_type" not in selectors
    for selector_key, expected_options in expected_selectors.items():
        options = selectors[selector_key]["options"]
        assert set(options) == expected_options, f"Selector options mismatch for {selector_key}"
        for opt_key, opt_label in options.items():
            _assert_non_empty_str(opt_label, f"selector.{selector_key}.options.{opt_key}")

    # Verify growbox, irrigation, curing, and Lung-Room entity translation keys and enum states.
    ent = strings["entity"]
    assert set(ent) == {
        "binary_sensor",
        "button",
        "calendar",
        "climate",
        "number",
        "select",
        "sensor",
        "switch",
    }
    assert set(ent["calendar"]) == {_entity_translation_key(KrautControlRunPlanCalendarEntity)}
    assert set(ent["climate"]) == {_entity_translation_key(KrautControlClimateEntity)}
    assert set(ent["select"]) == {
        *(d.key for d in SELECT_DESCRIPTIONS),
        _entity_translation_key(KrautControlGrowthPhaseSelect),
        _entity_translation_key(KrautControlOperatingModeSelect),
    }
    assert set(ent["select"]["growth_phase"]["state"]) == {p.value for p in GrowthPhase}
    assert set(ent["select"]["operating_mode"]["state"]) == {m.value for m in OperatingMode}
    assert set(ent["select"]["manual_target_mode"]["state"]) == {m.value for m in ManualTargetMode}
    assert set(ent["select"]["light_intensity_mode"]["state"]) == {
        m.value for m in LightIntensityMode
    }
    assert set(ent["sensor"]["status"]["state"]) == {s.value for s in ControllerStatus}
    assert set(ent["sensor"]["lung_room_status"]["state"]) == {s.value for s in LungRoomStatus}
    assert set(ent["sensor"]["irrigation_status"]["state"]) == {
        s.value for s in IrrigationZoneStatus
    }
    assert set(ent["sensor"]) == {
        *(d.key for d in GROWBOX_SENSOR_DESCRIPTIONS),
        *(d.key for d in IRRIGATION_SENSOR_DESCRIPTIONS),
        *(d.key for d in LUNG_ROOM_SENSOR_DESCRIPTIONS),
        *(d.key for d in CURING_SENSOR_DESCRIPTIONS),
        _entity_translation_key(KrautControlLifetimeEnergySensor),
        _entity_translation_key(KrautControlProjectedRunCostSensor),
        _entity_translation_key(KrautControlRunCostSensor),
    }
    assert set(ent["binary_sensor"]) == {
        *(d.key for d in GROWBOX_BINARY_SENSOR_DESCRIPTIONS),
        LUNG_ROOM_MOLD_RISK_DESCRIPTION.key,
        LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION.key,
        CURING_BURP_DESCRIPTION.key,
        IRRIGATION_LOCKOUT_DESCRIPTION.key,
        IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.key,
    }
    assert set(ent["number"]) == {
        *(d.key for d in NUMBER_DESCRIPTIONS),
        *(d.key for d in LUNG_ROOM_NUMBER_DESCRIPTIONS),
    }
    assert set(ent["switch"]) == {
        *(d.key for d in SWITCH_DESCRIPTIONS),
        *(d.key for d in LUNG_ROOM_SWITCH_DESCRIPTIONS),
    }
    assert set(ent["button"]) == {
        *(d.key for d in BUTTON_DESCRIPTIONS),
        *(d.key for d in IRRIGATION_BUTTON_DESCRIPTIONS),
    }

    services_yaml = load_yaml_dict(str(_COMPONENT_DIR / "services.yaml"))
    triggers_yaml = load_yaml_dict(str(_COMPONENT_DIR / "triggers.yaml"))
    conditions_yaml = load_yaml_dict(str(_COMPONENT_DIR / "conditions.yaml"))
    assert set(strings["services"]) == set(services_yaml)
    assert set(strings["triggers"]) == set(triggers_yaml) == set(TRIGGERS)
    assert set(strings["conditions"]) == set(conditions_yaml) == set(CONDITIONS)

    for section, yaml_map in (("triggers", triggers_yaml), ("conditions", conditions_yaml)):
        for item_key, yaml_spec in yaml_map.items():
            str_spec = strings[section][item_key]
            _assert_non_empty_str(str_spec.get("name"), f"{section}.{item_key}.name")
            _assert_non_empty_str(str_spec.get("description"), f"{section}.{item_key}.description")
            yaml_fields = set((yaml_spec or {}).get("fields") or {})
            str_fields = set(str_spec.get("fields") or {})
            assert str_fields == yaml_fields, (
                f"Field mismatch for {section}.{item_key}: "
                f"yaml={sorted(yaml_fields)}, strings={sorted(str_fields)}"
            )
            for field_key in str_fields:
                _assert_non_empty_str(
                    str_spec["fields"][field_key].get("name"),
                    f"{section}.{item_key}.fields.{field_key}.name",
                )


def test_icons_brand_assets_and_version_metadata_parity() -> None:
    """Verify icons.json coverage, 256x256 PNG brand assets, and version parity."""
    strings = _load_json(_STRINGS_PATH)
    icons = _load_json(_COMPONENT_DIR / "icons.json")
    manifest = _load_json(_COMPONENT_DIR / "manifest.json")
    pyproject = tomllib.loads((_REPO_ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    package_json = _load_json(_REPO_ROOT / "package.json")
    hacs = _load_json(_REPO_ROOT / "hacs.json")
    dev_deps: list[str] = pyproject["dependency-groups"]["dev"]

    # manifest.json is the single source of truth for the release version and follows Hassfest order.
    manifest_keys = list(manifest)
    assert manifest_keys[:2] == ["domain", "name"]
    assert manifest_keys[2:] == sorted(manifest_keys[2:])
    assert manifest["domain"] == _COMPONENT_DIR.name == DOMAIN
    assert manifest["codeowners"] and all(owner.startswith("@") for owner in manifest["codeowners"])
    after_deps: list[str] = manifest["after_dependencies"]
    assert after_deps == sorted(set(after_deps))
    assert re.fullmatch(r"\d+\.\d+\.\d+", manifest["version"])
    assert "version" not in pyproject["project"]
    assert "version" in pyproject["project"]["dynamic"]
    assert "version" not in package_json

    changelog = (_REPO_ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    heading_match = re.search(r"^## \[?(\S+?)\]?\s+-\s+\d{4}-\d{2}-\d{2}$", changelog, re.MULTILINE)
    assert heading_match is not None
    assert heading_match.group(1) == manifest["version"]

    ha_dep = next(dep for dep in dev_deps if dep.startswith("homeassistant=="))
    assert hacs["homeassistant"] == ha_dep.removeprefix("homeassistant==")

    assert set(icons["entity"]) == set(strings["entity"])
    for platform, entries in strings["entity"].items():
        assert set(icons["entity"][platform]) == set(entries)
        for key, spec in icons["entity"][platform].items():
            assert _MDI_ICON_RE.fullmatch(spec["default"]), f"Invalid icon on {platform}.{key}"
            str_states = set(entries[key].get("state", {}))
            icon_states = set(spec.get("state", {}))
            if str_states or icon_states:
                assert icon_states == str_states, (
                    f"State icon mismatch on {platform}.{key}: "
                    f"icons={sorted(icon_states)}, strings={sorted(str_states)}"
                )
            for st_key, st_icon in spec.get("state", {}).items():
                assert _MDI_ICON_RE.fullmatch(st_icon), (
                    f"Invalid state icon on {platform}.{key}.{st_key}: {st_icon!r}"
                )

    for section, icon_key in (
        ("services", "service"),
        ("triggers", "trigger"),
        ("conditions", "condition"),
    ):
        assert set(icons[section]) == set(strings[section])
        for item_key, item_spec in icons[section].items():
            assert _MDI_ICON_RE.fullmatch(item_spec[icon_key]), (
                f"Invalid icon on {section}.{item_key}: {item_spec[icon_key]!r}"
            )

    brand_dir = _COMPONENT_DIR / "brand"
    expected_assets: dict[str, tuple[int, int]] = {
        "icon.png": (256, 256),
        "icon@2x.png": (512, 512),
        "logo.png": (256, 256),
        "logo@2x.png": (512, 512),
    }
    assert sorted(p.name for p in brand_dir.glob("*.png")) == sorted(expected_assets)
    dimensions: dict[str, tuple[int, int]] = {}
    for asset_name, expected_size in expected_assets.items():
        asset = brand_dir / asset_name
        assert asset.is_file(), f"Missing brand asset: {asset}"
        raw = asset.read_bytes()
        assert len(raw) >= 24, f"Truncated PNG header: {asset_name}"
        assert raw.startswith(b"\x89PNG\r\n\x1a\n"), f"Invalid PNG signature: {asset_name}"
        assert raw[12:16] == b"IHDR", f"Missing IHDR chunk: {asset_name}"
        width, height = struct.unpack(">II", raw[16:24])
        assert (width, height) == expected_size, (
            f"Expected {expected_size[0]}x{expected_size[1]} for {asset_name}, got {width}x{height}"
        )
        dimensions[asset_name] = (width, height)
    for stem in ("icon", "logo"):
        w1, h1 = dimensions[f"{stem}.png"]
        w2, h2 = dimensions[f"{stem}@2x.png"]
        assert (w2, h2) == (w1 * 2, h1 * 2), f"{stem}@2x.png must be exact 2x of {stem}.png"


def _imported_ha_components() -> set[str]:
    """Collect every ``homeassistant.components.<domain>`` imported in the integration ASTs."""
    imported: set[str] = set()
    for py_path in sorted(_COMPONENT_DIR.rglob("*.py")):
        tree = ast.parse(py_path.read_text(encoding="utf-8"), filename=str(py_path))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                if node.module == "homeassistant.components":
                    imported.update(alias.name for alias in node.names)
                elif node.module.startswith("homeassistant.components."):
                    imported.add(node.module.split(".")[2])
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.startswith("homeassistant.components."):
                        imported.add(alias.name.split(".")[2])
    return imported


def test_manifest_generated_metadata_and_ast_after_dependencies() -> None:
    """Validate manifest.json against HA generated catalogs and AST component imports."""
    manifest = _load_json(_COMPONENT_DIR / "manifest.json")
    gen_dir = Path(ha_generated.__file__).parent

    # Multi-tent freedom requires omitting single_config_entry.
    assert "single_config_entry" not in manifest
    assert manifest["config_flow"] is True
    assert manifest["requirements"] == sorted(manifest["requirements"])

    # Validate integration_type, iot_class, categories, and domain against HA metadata catalogs.
    valid_integration_types = set(get_args(ha_loader.Manifest.__annotations__["integration_type"]))
    assert manifest["integration_type"] in valid_integration_types
    assert manifest["integration_type"] == "service"
    assert manifest["iot_class"] in _VALID_IOT_CLASSES
    assert manifest["iot_class"] == "calculated"

    categories_catalog: list[dict[str, Any]] = json.loads(
        (gen_dir / "integration_categories.json").read_text(encoding="utf-8")
    )
    valid_categories = {
        slug
        for item in categories_catalog
        for slug in (
            item["slug"],
            *(f"{item['slug']}.{sub['slug']}" for sub in item.get("subcategories", ())),
        )
    }
    manifest_categories: list[str] = manifest["categories"]
    assert manifest_categories and len(manifest_categories) == len(set(manifest_categories))
    assert set(manifest_categories) <= valid_categories

    core_integrations = json.loads((gen_dir / "integrations.json").read_text(encoding="utf-8"))
    core_domains = set(core_integrations["integration"]) | set(core_integrations["helper"])
    assert manifest["domain"] not in core_domains

    # Validate dependencies and after_dependencies stay sorted, disjoint, real HA components,
    # and declare every non-platform / non-hook homeassistant.components.* import in code.
    deps: list[str] = manifest.get("dependencies", [])
    after_deps: list[str] = manifest.get("after_dependencies", [])
    assert deps == sorted(set(deps))
    assert after_deps == sorted(set(after_deps))
    assert set(deps).isdisjoint(after_deps)

    declared = set(deps) | set(after_deps)
    ha_comp_dir = Path(ha_components.__file__).parent
    for dep in sorted(declared):
        assert (ha_comp_dir / dep / "manifest.json").is_file(), (
            f"Declared HA dependency {dep!r} not found in homeassistant.components"
        )

    platform_and_hook_components = {platform.value for platform in EntityPlatforms} | (
        _HA_HOOK_COMPONENTS
    )
    imported_non_platform = _imported_ha_components() - platform_and_hook_components
    missing = sorted(imported_non_platform - declared)
    assert not missing, (
        f"Imported HA components missing from manifest dependencies/after_dependencies: {missing}"
    )
    assert declared - imported_non_platform == _RUNTIME_ONLY_AFTER_DEPENDENCIES


async def test_services_yaml_strings_and_schema_field_parity(hass: HomeAssistant) -> None:
    """Verify every service's YAML fields, strings.json fields, and Voluptuous schema match."""
    async_setup_services(hass)
    strings = _load_json(_STRINGS_PATH)
    services_yaml = load_yaml_dict(str(_COMPONENT_DIR / "services.yaml"))
    registered = hass.services.async_services_for_domain(DOMAIN)
    target_keys = {str(getattr(k, "schema", k)) for k in cv.TARGET_SERVICE_FIELDS}

    assert set(registered) == set(services_yaml) == set(strings["services"])

    legacy_hidden_schema_fields: dict[str, set[str]] = {
        "add_journal_entry": {"text", "body"},
        "update_journal_entry": {"text", "body"},
    }
    for service_name, yaml_spec in services_yaml.items():
        str_service = strings["services"][service_name]
        _assert_non_empty_str(str_service.get("name"), f"services.{service_name}.name")
        _assert_non_empty_str(
            str_service.get("description"), f"services.{service_name}.description"
        )
        target = (yaml_spec or {}).get("target")
        if isinstance(target, dict):
            assert "device" not in target, (
                f"Hassfest forbids target.device on service {service_name!r}; use target.entity"
            )
        yaml_fields = set((yaml_spec or {}).get("fields") or {})
        strings_fields_map = str_service.get("fields") or {}
        strings_fields = set(strings_fields_map)
        schema = registered[service_name].schema
        assert schema is not None, f"Missing schema for service {service_name}"
        raw_schema = getattr(schema, "schema", {})
        hidden_aliases = legacy_hidden_schema_fields.get(service_name, set())
        schema_fields = (
            {str(getattr(k, "schema", k)) for k in raw_schema} - target_keys - hidden_aliases
        )
        assert yaml_fields == strings_fields == schema_fields, (
            f"Field mismatch for service {service_name}: "
            f"yaml={sorted(yaml_fields)}, strings={sorted(strings_fields)}, "
            f"schema={sorted(schema_fields)}"
        )
        for field_key, field_meta in strings_fields_map.items():
            _assert_non_empty_str(
                field_meta.get("name"), f"services.{service_name}.fields.{field_key}.name"
            )
            _assert_non_empty_str(
                field_meta.get("description"),
                f"services.{service_name}.fields.{field_key}.description",
            )

    finish_fields = set(services_yaml["finish_run"]["fields"])
    assert "expected_harvest_day" not in finish_fields
    assert "harvest_slot_preference" not in finish_fields
    assert "harvest_ready_marked" not in finish_fields


def test_every_public_const_is_referenced_in_component() -> None:
    """Guard against dead public UPPER_CASE constants lingering in any const module."""
    discovered_const_modules = tuple(
        sorted(p.relative_to(_COMPONENT_DIR).as_posix() for p in _COMPONENT_DIR.rglob("*const*.py"))
    )
    assert discovered_const_modules == _CONST_MODULES

    # Parse every component Python file once, then check each const module against all others.
    ast_by_path: dict[Path, ast.Module] = {
        py_path: ast.parse(py_path.read_text(encoding="utf-8"))
        for py_path in sorted(_COMPONENT_DIR.rglob("*.py"))
    }
    refs_by_path: dict[Path, set[str]] = {
        py_path: _collect_ast_references(tree) for py_path, tree in ast_by_path.items()
    }

    unused_by_module: dict[str, list[str]] = {}
    for rel_module in _CONST_MODULES:
        const_path = _COMPONENT_DIR / rel_module
        defined = _collect_public_const_names(ast_by_path[const_path])
        assert defined, f"Expected public constants in {rel_module}"
        referenced: set[str] = set()
        for py_path, refs in refs_by_path.items():
            if py_path != const_path:
                referenced.update(refs)
        unused = sorted(defined - referenced)
        if unused:
            unused_by_module[rel_module] = unused

    assert not unused_by_module, f"Unused public constants: {unused_by_module}"


def test_no_german_acronyms_in_english_docs_and_catalogs() -> None:
    """Keep German-only ventilation/filter acronyms out of English user docs and catalogs."""
    root_docs = sorted((_REPO_ROOT / "docs").glob("*.md"))
    en_guide_docs = sorted((_REPO_ROOT / "docs" / "guide" / "en").glob("*.md"))
    assert root_docs
    assert en_guide_docs

    targets: list[Path] = [
        _REPO_ROOT / "README.md",
        *root_docs,
        *en_guide_docs,
        _STRINGS_PATH,
        _EN_PATH,
        _COMPONENT_DIR / "locale" / "en.json",
        _COMPONENT_DIR / "locale" / "field_guide" / "en.json",
    ]
    acronym_re = re.compile(r"\b(?:AKF|KWL|WRG)\b")
    brand_model_re = re.compile(r"\bM-WRG-II\b")

    offenders: list[str] = []
    for path in targets:
        assert path.is_file(), f"Expected English doc/catalog file to exist: {path}"
        text = path.read_text(encoding="utf-8")
        for lineno, line in enumerate(text.splitlines(), start=1):
            # Preserve genuine German brand/model names like Meltem M-WRG-II.
            scrubbed = brand_model_re.sub("", line)
            matches = acronym_re.findall(scrubbed)
            if matches:
                rel = path.relative_to(_REPO_ROOT).as_posix()
                offenders.append(f"{rel}:{lineno}: {', '.join(matches)}")

    assert not offenders, (
        "German-only acronyms (AKF/KWL/WRG) found in English user docs or catalogs "
        "(use carbon filter / HRV / ERV / room ventilation instead):\n" + "\n".join(offenders)
    )


def test_yaml_files_have_no_duplicate_keys() -> None:
    """Fail on duplicate YAML mapping keys across workflows, integration metadata, and blueprints."""
    yaml_groups = (
        sorted((_REPO_ROOT / ".github").rglob("*.y*ml")),
        sorted(_COMPONENT_DIR.glob("*.y*ml")),
        sorted((_REPO_ROOT / "blueprints").rglob("*.y*ml")),
    )
    for group in yaml_groups:
        assert group

    yaml_files = [path for group in yaml_groups for path in group]
    for path in yaml_files:
        rel = path.relative_to(_REPO_ROOT).as_posix()
        loader = PythonSafeLoader(path.read_text(encoding="utf-8"))
        try:
            while loader.check_node():
                doc = loader.get_node()
                if doc is not None:
                    _check_yaml_node(doc, rel)
        finally:
            loader.dispose()


def test_issues_define_either_description_or_fix_flow() -> None:
    """Verify Hassfest rule that each repair issue defines either description or fix_flow."""
    strings = _load_json(_STRINGS_PATH)
    issues = strings.get("issues", {})
    assert issues
    for issue_key, issue in issues.items():
        _assert_non_empty_str(issue.get("title"), f"issues.{issue_key}.title")
        assert ("description" in issue) ^ ("fix_flow" in issue), issue_key
        if "description" in issue:
            _assert_non_empty_str(issue["description"], f"issues.{issue_key}.description")


def test_abort_reasons_set_by_home_assistant_are_translated() -> None:
    """Verify core HA config-flow abort reasons are shipped in strings.json."""
    strings = _load_json(_STRINGS_PATH)
    abort_reasons = strings["config"]["abort"]
    assert {"already_in_progress", "reconfigure_successful"} <= set(abort_reasons)
    for reason_key, message in abort_reasons.items():
        _assert_non_empty_str(message, f"config.abort.{reason_key}")


def test_system_health_info_keys_match_strings() -> None:
    """Verify system_health.py returned info keys match strings.json system_health.info."""
    strings = _load_json(_STRINGS_PATH)
    sh_tree = ast.parse((_COMPONENT_DIR / "system_health.py").read_text(encoding="utf-8"))
    sh_keys: set[str] = set()
    for node in ast.walk(sh_tree):
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef) and (
            node.name == "system_health_info"
        ):
            for child in ast.walk(node):
                if isinstance(child, ast.Return) and isinstance(child.value, ast.Dict):
                    for key_node in child.value.keys:
                        if isinstance(key_node, ast.Constant) and isinstance(key_node.value, str):
                            sh_keys.add(key_node.value)
    assert sh_keys
    info_labels = strings["system_health"]["info"]
    assert set(info_labels) == sh_keys
    for key, label in info_labels.items():
        _assert_non_empty_str(label, f"system_health.info.{key}")


def test_windows_posix_shims_install_only_on_win32(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify Windows POSIX shims honor sys.platform, expose valid ModuleSpec, and preserve reals."""
    fake_modules: dict[str, object] = {}
    monkeypatch.setattr(sys, "modules", fake_modules)

    # Default platform=None reads sys.platform directly.
    monkeypatch.setattr(sys, "platform", "linux")
    install_windows_posix_shims()
    assert fake_modules == {}

    # Explicit platform="linux" stays a no-op even when sys.platform is win32.
    monkeypatch.setattr(sys, "platform", "win32")
    install_windows_posix_shims(platform="linux")
    assert fake_modules == {}

    # Default platform=None installs both shims when sys.platform is win32.
    install_windows_posix_shims()
    fcntl_shim = fake_modules["fcntl"]
    resource_shim = fake_modules["resource"]
    assert isinstance(fcntl_shim, types.ModuleType)
    assert isinstance(resource_shim, types.ModuleType)

    # importlib.util.find_spec() requires a non-None __spec__ on synthetic sys.modules entries.
    fcntl_spec = importlib.util.find_spec("fcntl")
    resource_spec = importlib.util.find_spec("resource")
    assert isinstance(fcntl_spec, importlib.machinery.ModuleSpec)
    assert fcntl_spec is fcntl_shim.__spec__
    assert fcntl_spec.name == "fcntl"
    assert fcntl_spec.loader is None
    assert isinstance(resource_spec, importlib.machinery.ModuleSpec)
    assert resource_spec is resource_shim.__spec__
    assert resource_spec.name == "resource"
    assert resource_spec.loader is None

    assert getattr(fcntl_shim, "LOCK_SH") == 1
    assert getattr(fcntl_shim, "LOCK_EX") == 2
    assert getattr(fcntl_shim, "LOCK_NB") == 4
    assert getattr(fcntl_shim, "LOCK_UN") == 8
    assert getattr(fcntl_shim, "flock")(0, 2) is None
    assert getattr(resource_shim, "RLIMIT_NOFILE") == 7
    assert getattr(resource_shim, "getrlimit")(7) == (8192, 8192)
    assert getattr(resource_shim, "setrlimit")(7, (1024, 1024)) is None

    # Explicit platform="win32" installs only missing modules even when sys.platform is non-Windows.
    monkeypatch.setattr(sys, "platform", "linux")
    fcntl_sentinel = object()
    fake_modules.clear()
    fake_modules["fcntl"] = fcntl_sentinel
    install_windows_posix_shims(platform="win32")
    assert fake_modules["fcntl"] is fcntl_sentinel
    assert isinstance(fake_modules["resource"], types.ModuleType)

    resource_sentinel = object()
    fake_modules.clear()
    fake_modules["resource"] = resource_sentinel
    install_windows_posix_shims(platform="win32")
    assert isinstance(fake_modules["fcntl"], types.ModuleType)
    assert fake_modules["resource"] is resource_sentinel

    fake_modules["fcntl"] = fcntl_sentinel
    fake_modules["resource"] = resource_sentinel
    install_windows_posix_shims(platform="win32")
    assert fake_modules["fcntl"] is fcntl_sentinel
    assert fake_modules["resource"] is resource_sentinel


_INVALID_MDI_ICON_DENYLIST: Final[frozenset[str]] = frozenset(
    {
        "mdi:jar",
        "mdi:jar-outline",
    }
)
_MDI_LITERAL_RE: Final = re.compile(r'"(mdi:[a-z0-9-]+)"|\'(mdi:[a-z0-9-]+)\'')


def _load_installed_hass_frontend_mdi_names() -> set[str] | None:
    """Load the official Material Design Icons index from ``hass_frontend`` when installed."""
    spec = importlib.util.find_spec("hass_frontend")
    if spec is None or not spec.submodule_search_locations:
        return None
    mdi_dir = Path(next(iter(spec.submodule_search_locations))) / "static" / "mdi"
    if not mdi_dir.is_dir():
        return None
    icon_names: set[str] = set()
    for shard in sorted(mdi_dir.glob("*.json")):
        payload: object = json.loads(shard.read_text(encoding="utf-8"))
        if isinstance(payload, dict):
            icon_names.update(f"mdi:{key}" for key in payload if isinstance(key, str))
    return icon_names or None


def test_all_backend_mdi_icons_are_valid() -> None:
    """Every backend MDI icon literal must match syntax, skip known-missing icons, and exist."""
    collected: list[tuple[str, str]] = []

    icons_data = _load_json(_COMPONENT_DIR / "icons.json")

    def _walk_icons(node: object, path_prefix: str) -> None:
        if isinstance(node, dict):
            for key, val in node.items():
                _walk_icons(val, f"{path_prefix}.{key}")
        elif isinstance(node, str) and node.startswith("mdi:"):
            collected.append((f"icons.json:{path_prefix}", node))

    _walk_icons(icons_data, "root")

    for py_path in sorted(_COMPONENT_DIR.rglob("*.py")):
        rel = py_path.relative_to(_COMPONENT_DIR).as_posix()
        text = py_path.read_text(encoding="utf-8")
        for match in _MDI_LITERAL_RE.finditer(text):
            icon = match.group(1) or match.group(2)
            collected.append((rel, icon))

    assert collected, "Expected at least one MDI icon in backend sources"

    for origin, icon in collected:
        assert _MDI_ICON_RE.match(icon), f"Malformed MDI icon {icon!r} in {origin}"
        assert icon not in _INVALID_MDI_ICON_DENYLIST, (
            f"Known-missing MDI icon {icon!r} in {origin}"
        )

    installed_mdi = _load_installed_hass_frontend_mdi_names()
    if installed_mdi is not None:
        unknown = sorted(
            {f"{icon} ({origin})" for origin, icon in collected if icon not in installed_mdi}
        )
        assert not unknown, f"Unknown MDI icons not in hass_frontend registry: {unknown}"
