"""Cross-codebase contract checks for ``strings.json`` and ``translations/de.json``."""

from __future__ import annotations

import ast
import json
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import probatio as vol
from homeassistant.data_entry_flow import section as ha_section
from homeassistant.util.yaml import load_yaml_dict

from custom_components.kraut_control.flows.helpers import (
    build_step_actuators_schema,
    build_step_climate_schema,
    build_step_user_schema,
)
from custom_components.kraut_control.flows.options_schemas import (
    build_options_auxiliary_sensors_schema,
    build_options_camera_schema,
    build_options_tuning_schema,
)
from custom_components.kraut_control.flows.subentry_schemas import (
    build_curing_container_schema,
    build_irrigation_zone_schema,
    build_lung_room_schema,
    build_phase_recipe_schema,
)
from custom_components.kraut_control.settings_catalog.specs import SETTING_DEFINITIONS

_COMPONENT_DIR = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control"
_CATALOG_PATHS = (
    _COMPONENT_DIR / "strings.json",
    _COMPONENT_DIR / "translations" / "en.json",
    _COMPONENT_DIR / "translations" / "de.json",
)
_PLACEHOLDER_RE = re.compile(r"\{([a-zA-Z0-9_]+)\}")

# Dynamic translation_key helpers whose allowlisted keys cannot be read from a single call literal.
_DYNAMIC_EXCEPTION_PLACEHOLDERS: Mapping[str, frozenset[str]] = {
    "dark_period_flowering_snapshot_blocked": frozenset({"growbox"}),
    "dark_period_snapshot_blocked": frozenset({"growbox"}),
    "emergency_fire_shutdown_snapshot_blocked": frozenset({"growbox"}),
    "invalid_light_intensity_mode": frozenset({"growbox", "option"}),
    "invalid_manual_target_mode": frozenset({"growbox", "option"}),
    "invalid_operating_mode": frozenset({"growbox", "option"}),
}

# Selectors referenced dynamically by flow builders rather than services.yaml or options specs.
_FLOW_SELECTOR_KEYS: frozenset[str] = frozenset(
    {
        "genetics_type",
        "growth_phase",
        "irrigation_mode",
        "operating_mode",
        "sensor_placement",
        "shared_lung_room",
        "standby_release_policy",
        "substrate_type",
        "ventilation_recovery_type",
    }
)


def _load_catalog(path: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


def _extract_setting_validation_error_codes() -> set[str]:
    """Extract all ``SettingValidationError`` error codes raised in ``settings_catalog``."""
    validation_path = _COMPONENT_DIR / "settings_catalog" / "validation.py"
    tree = ast.parse(validation_path.read_text(encoding="utf-8"))
    codes: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            fn = node.func
            name = (
                fn.id
                if isinstance(fn, ast.Name)
                else fn.attr
                if isinstance(fn, ast.Attribute)
                else ""
            )
            if (
                name == "SettingValidationError"
                and node.args
                and isinstance(node.args[0], ast.Constant)
                and isinstance(node.args[0].value, str)
            ):
                codes.add(node.args[0].value)
    return codes


def _collect_domain_exception_calls() -> dict[str, list[frozenset[str]]]:
    """Collect literal ``translation_key`` and placeholder key sets from domain exceptions."""
    collected: dict[str, list[frozenset[str]]] = {}
    for py_path in sorted(_COMPONENT_DIR.rglob("*.py")):
        tree = ast.parse(py_path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            fn = node.func
            name = (
                fn.id
                if isinstance(fn, ast.Name)
                else fn.attr
                if isinstance(fn, ast.Attribute)
                else ""
            )
            if name not in {"ServiceValidationError", "HomeAssistantError"}:
                continue
            kws = {kw.arg: kw.value for kw in node.keywords}
            td_node = kws.get("translation_domain")
            if not (isinstance(td_node, ast.Name) and td_node.id == "DOMAIN"):
                continue
            tk_node = kws.get("translation_key")
            if not (isinstance(tk_node, ast.Constant) and isinstance(tk_node.value, str)):
                continue
            tp_node = kws.get("translation_placeholders")
            placeholders: set[str] = set()
            if isinstance(tp_node, ast.Dict):
                for key_node in tp_node.keys:
                    if isinstance(key_node, ast.Constant) and isinstance(key_node.value, str):
                        placeholders.add(key_node.value)
            collected.setdefault(tk_node.value, []).append(frozenset(placeholders))
    return collected


def _inspect_flow_schema(schema: vol.Schema) -> tuple[set[str], dict[str, set[str]]]:
    """Return top-level field keys and per-section field keys for a flow Voluptuous schema."""
    top_fields: set[str] = set()
    sections: dict[str, set[str]] = {}
    for marker, validator in schema.schema.items():
        key = str(getattr(marker, "schema", marker))
        if isinstance(validator, ha_section):
            sections[key] = {str(getattr(sub, "schema", sub)) for sub in validator.schema.schema}
        else:
            top_fields.add(key)
    return top_fields, sections


def _assert_key_order_parity(base: Any, target: Any, path: str = "") -> None:
    """Assert identical key order across nested translation mappings."""
    if isinstance(base, dict) and isinstance(target, dict):
        assert list(target.keys()) == list(base.keys()), (
            f"Key order mismatch at {path or '<root>'}: "
            f"expected={list(base.keys())}, got={list(target.keys())}"
        )
        for key in base:
            child_path = f"{path}.{key}" if path else str(key)
            _assert_key_order_parity(base[key], target[key], child_path)


def test_options_error_covers_all_setting_validation_error_codes() -> None:
    """Every ``SettingValidationError`` code surfaced by OptionsFlow has EN/DE translations."""
    validation_codes = _extract_setting_validation_error_codes()
    assert validation_codes == {
        "invalid_option",
        "invalid_time",
        "invalid_type",
        "not_editable",
        "out_of_range",
        "unknown_setting",
    }

    for catalog_path in _CATALOG_PATHS:
        catalog = _load_catalog(catalog_path)
        options_errors: dict[str, str] = catalog["options"]["error"]
        missing = sorted(validation_codes - set(options_errors))
        assert not missing, f"{catalog_path.name} missing options.error codes: {missing}"
        for code in validation_codes:
            assert isinstance(options_errors[code], str) and options_errors[code].strip(), (
                f"{catalog_path.name} has empty options.error.{code}"
            )


def test_exceptions_keys_and_placeholders_match_codebase() -> None:
    """Every domain exception key and placeholder matches ``strings.json`` and ``de.json``."""
    literal_calls = _collect_domain_exception_calls()
    expected_keys = set(literal_calls) | set(_DYNAMIC_EXCEPTION_PLACEHOLDERS)

    for catalog_path in _CATALOG_PATHS:
        catalog = _load_catalog(catalog_path)
        exceptions: dict[str, dict[str, str]] = catalog["exceptions"]
        assert set(exceptions) == expected_keys, (
            f"{catalog_path.name} exceptions mismatch: "
            f"missing={sorted(expected_keys - set(exceptions))}, "
            f"extra={sorted(set(exceptions) - expected_keys)}"
        )
        for key, placeholder_sets in literal_calls.items():
            msg = exceptions[key]["message"]
            msg_placeholders = frozenset(_PLACEHOLDER_RE.findall(msg))
            for emitted in placeholder_sets:
                assert msg_placeholders == emitted, (
                    f"{catalog_path.name} exceptions.{key} placeholder mismatch: "
                    f"message={sorted(msg_placeholders)}, emitted={sorted(emitted)}"
                )
        for key, expected_ph in _DYNAMIC_EXCEPTION_PLACEHOLDERS.items():
            msg_placeholders = frozenset(_PLACEHOLDER_RE.findall(exceptions[key]["message"]))
            assert msg_placeholders == expected_ph, (
                f"{catalog_path.name} dynamic exceptions.{key} placeholder mismatch: "
                f"message={sorted(msg_placeholders)}, expected={sorted(expected_ph)}"
            )


def test_repair_issues_and_fix_flow_keys_match_codebase() -> None:
    """All Repair issue translation keys and placeholder sets match ``repairs/issues.py``."""
    issues_path = _COMPONENT_DIR / "repairs" / "issues.py"
    tree = ast.parse(issues_path.read_text(encoding="utf-8"))
    emitted_issues: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        fn = node.func
        name = (
            fn.id if isinstance(fn, ast.Name) else fn.attr if isinstance(fn, ast.Attribute) else ""
        )
        if name != "async_create_issue":
            continue
        kws = {kw.arg: kw.value for kw in node.keywords}
        tk_node = kws.get("translation_key")
        tp_node = kws.get("translation_placeholders")
        if isinstance(tk_node, ast.Constant) and isinstance(tk_node.value, str):
            placeholders: set[str] = set()
            if isinstance(tp_node, ast.Dict):
                for key_node in tp_node.keys:
                    if isinstance(key_node, ast.Constant) and isinstance(key_node.value, str):
                        placeholders.add(key_node.value)
            emitted_issues[tk_node.value] = placeholders

    for catalog_path in _CATALOG_PATHS:
        catalog = _load_catalog(catalog_path)
        issues: dict[str, dict[str, Any]] = catalog["issues"]
        assert set(issues) == set(emitted_issues)
        for issue_key, emitted_ph in emitted_issues.items():
            issue_entry = issues[issue_key]
            title_ph = set(_PLACEHOLDER_RE.findall(issue_entry["title"]))
            assert title_ph <= emitted_ph, (
                f"{catalog_path.name} issues.{issue_key}.title unknown placeholders: "
                f"{sorted(title_ph - emitted_ph)}"
            )
            if "description" in issue_entry:
                desc_ph = set(_PLACEHOLDER_RE.findall(issue_entry["description"]))
                assert desc_ph <= emitted_ph, (
                    f"{catalog_path.name} issues.{issue_key}.description unknown placeholders: "
                    f"{sorted(desc_ph - emitted_ph)}"
                )
        expected_fix_flow_errors: Mapping[str, set[str]] = {
            "missing_source_entity": {
                "replacement_or_remove_required",
                "invalid_replacement_entity",
                "actuator_already_assigned",
            },
            "ac_infinity_mode_conflict": {
                "mode_switch_failed",
                "dark_period_light_blocked",
            },
            "irrigation_zone_lockout": {
                "lockout_condition_active",
            },
        }
        for issue_key, expected_errors in expected_fix_flow_errors.items():
            fix_flow = issues[issue_key]["fix_flow"]
            assert set(fix_flow["error"]) == expected_errors
            assert "entry_not_found" in fix_flow["abort"]


def test_flow_schemas_match_translation_fields_and_sections() -> None:
    """All static ConfigFlow, OptionsFlow, and SubentryFlow schemas match translation fields."""
    strings = _load_catalog(_COMPONENT_DIR / "strings.json")
    schema_checks: tuple[tuple[str, vol.Schema, dict[str, Any]], ...] = (
        ("config.user", build_step_user_schema({}), strings["config"]["step"]["user"]),
        (
            "config.reconfigure",
            build_step_user_schema({}),
            strings["config"]["step"]["reconfigure"],
        ),
        (
            "config.actuators",
            build_step_actuators_schema({}),
            strings["config"]["step"]["actuators"],
        ),
        ("config.climate", build_step_climate_schema({}), strings["config"]["step"]["climate"]),
        (
            "options.tuning",
            build_options_tuning_schema({}, genetics_type="autoflower"),
            strings["options"]["step"]["tuning"],
        ),
        (
            "options.auxiliary_sensors",
            build_options_auxiliary_sensors_schema({}),
            strings["options"]["step"]["auxiliary_sensors"],
        ),
        (
            "options.camera",
            build_options_camera_schema({}),
            strings["options"]["step"]["camera"],
        ),
        (
            "subentry.lung_room.details",
            build_lung_room_schema({}),
            strings["config_subentries"]["lung_room"]["step"]["details"],
        ),
        (
            "subentry.lung_room.reconfigure",
            build_lung_room_schema({}),
            strings["config_subentries"]["lung_room"]["step"]["reconfigure"],
        ),
        (
            "subentry.irrigation_zone.user",
            build_irrigation_zone_schema({}),
            strings["config_subentries"]["irrigation_zone"]["step"]["user"],
        ),
        (
            "subentry.irrigation_zone.reconfigure",
            build_irrigation_zone_schema({}),
            strings["config_subentries"]["irrigation_zone"]["step"]["reconfigure"],
        ),
        (
            "subentry.phase_recipe.user",
            build_phase_recipe_schema({}),
            strings["config_subentries"]["phase_recipe"]["step"]["user"],
        ),
        (
            "subentry.phase_recipe.reconfigure",
            build_phase_recipe_schema({}),
            strings["config_subentries"]["phase_recipe"]["step"]["reconfigure"],
        ),
        (
            "subentry.curing_container.user",
            build_curing_container_schema({}),
            strings["config_subentries"]["curing_container"]["step"]["user"],
        ),
        (
            "subentry.curing_container.reconfigure",
            build_curing_container_schema({}),
            strings["config_subentries"]["curing_container"]["step"]["reconfigure"],
        ),
    )

    for label, schema, step_strings in schema_checks:
        top_fields, sections = _inspect_flow_schema(schema)
        assert top_fields == set(step_strings.get("data", {})), f"Top field mismatch in {label}"
        str_sections = {
            sec_key: set(sec_val.get("data", {}))
            for sec_key, sec_val in step_strings.get("sections", {}).items()
        }
        assert sections == str_sections, f"Section field mismatch in {label}"


def test_selectors_coverage_and_translation_key_order_parity() -> None:
    """Every selector key is actively referenced and ``de.json`` mirrors ``strings.json`` order."""
    strings = _load_catalog(_COMPONENT_DIR / "strings.json")
    de = _load_catalog(_COMPONENT_DIR / "translations" / "de.json")
    _assert_key_order_parity(strings, de)

    used_selectors: set[str] = set(_FLOW_SELECTOR_KEYS)
    services_yaml = load_yaml_dict(str(_COMPONENT_DIR / "services.yaml"))
    for service_spec in services_yaml.values():
        for field_spec in ((service_spec or {}).get("fields") or {}).values():
            select_cfg = ((field_spec or {}).get("selector") or {}).get("select")
            if not isinstance(select_cfg, dict):
                continue
            tk = select_cfg.get("translation_key")
            if isinstance(tk, str):
                used_selectors.add(tk)
                assert tk in strings["selector"]
                assert set(select_cfg.get("options") or ()) <= set(
                    strings["selector"][tk]["options"]
                )

    for defn in SETTING_DEFINITIONS:
        if defn.source == "options" and defn.value_spec and defn.value_spec.value_type == "select":
            tk = defn.enum_section or defn.key
            used_selectors.add(tk)
            assert tk in strings["selector"]
            assert set(defn.value_spec.options) <= set(strings["selector"][tk]["options"])

    assert set(strings["selector"]) == used_selectors
