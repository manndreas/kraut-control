"""Strict parity tests between services.yaml, registered schemas, strings.json, and HA."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any, Final, cast

import probatio as vol
import pytest
from homeassistant.core import HomeAssistant, SupportsResponse
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import selector
from homeassistant.helpers import service as ha_service
from homeassistant.util.yaml import load_yaml_dict

from custom_components.kraut_control.advisors.ai import AI_CAMERA_SCOPES, ALL_AI_SECTIONS
from custom_components.kraut_control.const import (
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DOMAIN,
    EXPORT_FORMATS,
    HARVEST_SLOT_PREFERENCES,
    JOURNAL_PRESET_TAGS,
    MAX_EXPECTED_HARVEST_DAY,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_EXPECTED_HARVEST_DAY,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
    STATISTICS_RESOLUTIONS,
)
from custom_components.kraut_control.engine import (
    PLAN_PHASES,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    RunType,
)
from custom_components.kraut_control.runs.digest import ALL_DIGEST_SECTIONS
from custom_components.kraut_control.services import _SERVICE_REGISTRATIONS, async_setup_services
from tools.sync_translations import validate_terminology

_COMPONENT_DIR: Final = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control"
_SERVICES_YAML_PATH: Final = _COMPONENT_DIR / "services.yaml"
_STRINGS_JSON_PATH: Final = _COMPONENT_DIR / "strings.json"
_ALLOWED_SERVICE_KEYS: Final[frozenset[str]] = frozenset({"target", "fields"})
_ALLOWED_FIELD_KEYS: Final[frozenset[str]] = frozenset(
    {"required", "default", "example", "filter", "selector"}
)
_OPTIONAL_EMPTY_TEXT_FIELDS: Final[frozenset[tuple[str, str]]] = frozenset(
    {
        ("capture_snapshot", "text"),
        ("add_journal_entry", "content"),
    }
)
_LEGACY_HIDDEN_SCHEMA_FIELDS: Final[dict[str, frozenset[str]]] = {
    "add_journal_entry": frozenset({"text", "body"}),
    "update_journal_entry": frozenset({"text", "body"}),
}
_REQUIRED_WITH_UI_DEFAULT_FIELDS: Final[dict[tuple[str, str], object]] = {
    ("set_phase_day", "phase_day"): 1,
}
_GERMAN_ACRONYM_RE: Final = re.compile(r"\b(?:AKF|KWL|WRG)\b")


def _load_services_yaml() -> dict[str, dict[str, Any]]:
    raw = load_yaml_dict(str(_SERVICES_YAML_PATH))
    assert isinstance(raw, dict)
    return raw


def _load_strings_json() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(_STRINGS_JSON_PATH.read_text(encoding="utf-8"))
    return data


def _base_valid_payload(service_name: str, *, targeted: bool) -> dict[str, object]:
    """Return a minimal valid payload for exercising one field against a service schema."""
    payload: dict[str, object] = {"entity_id": "sensor.growbox_status"} if targeted else {}
    if service_name == "set_actuator_exclusion":
        payload["actuator_entity_id"] = "fan.growbox_exhaust"
    elif service_name in ("update_journal_entry", "delete_journal_entry"):
        payload["entry_id"] = "entry_123"
    return payload


def _schema_field_specs(
    schema: vol.Schema,
    target_keys: frozenset[str],
) -> tuple[bool, dict[str, tuple[bool, object]]]:
    """Extract ``(has_target, {field_name: (is_required, default_or_undefined)})``."""
    raw_schema = getattr(schema, "schema", {})
    assert isinstance(raw_schema, dict)
    has_target = False
    fields: dict[str, tuple[bool, object]] = {}
    for key in raw_schema:
        name = str(getattr(key, "schema", key))
        if name in target_keys:
            has_target = True
            continue
        is_required = isinstance(key, vol.Required)
        raw_default = getattr(key, "default", vol.UNDEFINED)
        if raw_default is vol.UNDEFINED:
            default_val: object = vol.UNDEFINED
        else:
            default_val = raw_default() if callable(raw_default) else raw_default
        fields[name] = (is_required, default_val)
    return has_target, fields


def test_services_yaml_hassfest_structure_and_terminology() -> None:
    """Validate services.yaml against HA's loader schema, Hassfest rules, and terminology."""
    yaml_services = _load_services_yaml()
    strings = _load_strings_json()

    validated = ha_service._SERVICES_SCHEMA(yaml_services)
    assert set(validated) == set(yaml_services)

    assert validate_terminology([_SERVICES_YAML_PATH]) == []
    raw_text = _SERVICES_YAML_PATH.read_text(encoding="utf-8")
    assert _GERMAN_ACRONYM_RE.search(raw_text) is None

    for service_name, spec in yaml_services.items():
        assert isinstance(spec, dict), f"{service_name} spec must be a mapping"
        extra_service_keys = set(spec) - _ALLOWED_SERVICE_KEYS
        assert not extra_service_keys, (
            f"{service_name} defines unexpected top-level keys {sorted(extra_service_keys)} "
            "(name/description belong in strings.json and response comes from SupportsResponse)"
        )
        if "target" in spec:
            target = spec["target"]
            assert isinstance(target, dict)
            assert "device" not in target, f"{service_name} must not define target.device"
            assert target == {"entity": [{"integration": DOMAIN}]}

        str_service = strings["services"][service_name]
        assert isinstance(str_service.get("name"), str) and str_service["name"].strip()
        assert (
            isinstance(str_service.get("description"), str) and str_service["description"].strip()
        )

        fields = spec.get("fields") or {}
        assert isinstance(fields, dict)
        for field_name, field_spec in fields.items():
            assert isinstance(field_spec, dict)
            extra_field_keys = set(field_spec) - _ALLOWED_FIELD_KEYS
            assert not extra_field_keys, (
                f"{service_name}.{field_name} defines unexpected keys {sorted(extra_field_keys)}"
            )
            assert "selector" in field_spec, f"{service_name}.{field_name} missing selector"
            selector.selector(field_spec["selector"])

            str_field = str_service["fields"][field_name]
            assert isinstance(str_field.get("name"), str) and str_field["name"].strip()
            assert (
                isinstance(str_field.get("description"), str) and str_field["description"].strip()
            )


def test_services_yaml_target_required_and_default_parity() -> None:
    """Verify targets, field order, required flags, and defaults match every registered schema."""
    yaml_services = _load_services_yaml()
    target_keys = frozenset(str(getattr(k, "schema", k)) for k in cv.TARGET_SERVICE_FIELDS)

    for reg in _SERVICE_REGISTRATIONS:
        service_name = reg.service
        spec = yaml_services[service_name]
        has_target_schema, schema_fields = _schema_field_specs(reg.schema, target_keys)
        assert ("target" in spec) is has_target_schema, (
            f"Target mismatch on {service_name}: yaml={'target' in spec}, "
            f"schema={has_target_schema}"
        )

        yaml_fields = spec.get("fields") or {}
        base_payload = _base_valid_payload(service_name, targeted=has_target_schema)
        hidden_legacy = _LEGACY_HIDDEN_SCHEMA_FIELDS.get(service_name, frozenset())
        public_schema_fields = [name for name in schema_fields if name not in hidden_legacy]
        assert list(yaml_fields) == public_schema_fields, (
            f"Field order/set mismatch on {service_name}: "
            f"yaml={list(yaml_fields)}, schema={public_schema_fields}"
        )
        for legacy_field in sorted(hidden_legacy):
            assert legacy_field in schema_fields, (
                f"Expected hidden legacy alias {service_name}.{legacy_field} in schema"
            )
            assert legacy_field not in yaml_fields, (
                f"Hidden legacy alias {service_name}.{legacy_field} must not appear in services.yaml"
            )
            legacy_required, legacy_default = schema_fields[legacy_field]
            assert not legacy_required
            assert legacy_default is vol.UNDEFINED
            reg.schema({**base_payload, legacy_field: "legacy value"})

        for field_name, field_spec in yaml_fields.items():
            schema_required, schema_default = schema_fields[field_name]
            assert bool(field_spec.get("required", False)) is schema_required, (
                f"Required mismatch on {service_name}.{field_name}"
            )

            pair = (service_name, field_name)
            has_yaml_default = "default" in field_spec
            if pair in _OPTIONAL_EMPTY_TEXT_FIELDS:
                assert not has_yaml_default
                assert schema_default == ""
            elif pair in _REQUIRED_WITH_UI_DEFAULT_FIELDS:
                assert has_yaml_default
                assert field_spec["default"] == _REQUIRED_WITH_UI_DEFAULT_FIELDS[pair]
                assert schema_default is vol.UNDEFINED
            else:
                assert has_yaml_default is (schema_default is not vol.UNDEFINED), (
                    f"Default presence mismatch on {service_name}.{field_name}: "
                    f"yaml={field_spec.get('default', vol.UNDEFINED)!r}, schema={schema_default!r}"
                )
                if has_yaml_default:
                    assert field_spec["default"] == schema_default, (
                        f"Default value mismatch on {service_name}.{field_name}"
                    )

            if has_yaml_default:
                default_val = field_spec["default"]
                validator = cast(
                    Callable[[object], object], selector.selector(field_spec["selector"])
                )
                validator(default_val)
                reg.schema({**base_payload, field_name: default_val})

    # Nullable/patch booleans must stay default-free so omitted UI fields preserve UNSET semantics.
    for service_name, field_name in (
        ("finish_run", "save_export"),
        ("update_run_metadata", "harvest_ready_marked"),
        ("update_journal_entry", "starred"),
        ("update_journal_entry", "exclude_from_timelapse"),
    ):
        assert "default" not in yaml_services[service_name]["fields"][field_name]


def test_services_yaml_select_options_and_translation_keys_parity() -> None:
    """Verify every select option list matches its Python enum/constants and strings.json."""
    yaml_services = _load_services_yaml()
    strings = _load_strings_json()
    reg_by_name = {reg.service: reg for reg in _SERVICE_REGISTRATIONS}
    target_keys = frozenset(str(getattr(k, "schema", k)) for k in cv.TARGET_SERVICE_FIELDS)

    expected_options: dict[tuple[str, str], list[str]] = {
        ("start_new_run", "run_type"): [rt.value for rt in RunType],
        ("start_new_run", "initial_phase"): [phase.value for phase in GrowthPhase],
        ("start_new_run", "genetics_type"): [gen.value for gen in GeneticsType],
        ("start_new_run", "operating_mode"): [mode.value for mode in OperatingMode],
        ("finish_run", "next_phase"): [GrowthPhase.DRYING.value, GrowthPhase.CURING.value],
        ("update_run_metadata", "genetics_type"): [gen.value for gen in GeneticsType],
        ("update_run_metadata", "harvest_slot_preference"): list(HARVEST_SLOT_PREFERENCES),
        ("update_run_metadata", "run_type"): [rt.value for rt in RunType],
        ("export_dashboard_config", "format"): ["yaml", "json"],
        ("export_dashboard_config", "language"): ["en", "de"],
        ("export_run_data", "run_selection"): ["latest", "current", "all"],
        ("export_run_data", "format"): list(EXPORT_FORMATS),
        ("export_run_data", "statistics_resolution"): list(STATISTICS_RESOLUTIONS),
        ("analyze_growbox", "camera_scope"): list(AI_CAMERA_SCOPES),
        ("analyze_growbox", "include_sections"): list(ALL_AI_SECTIONS),
        ("add_journal_entry", "category"): list(JOURNAL_PRESET_TAGS),
        ("update_journal_entry", "category"): list(JOURNAL_PRESET_TAGS),
        ("get_daily_digest", "include_sections"): list(ALL_DIGEST_SECTIONS),
        ("get_daily_digest", "language"): ["en", "de"],
    }

    seen_select_fields: set[tuple[str, str]] = set()
    for service_name, spec in yaml_services.items():
        reg = reg_by_name[service_name]
        has_target, _ = _schema_field_specs(reg.schema, target_keys)
        base_payload = _base_valid_payload(service_name, targeted=has_target)
        for field_name, field_spec in (spec.get("fields") or {}).items():
            sel = field_spec["selector"]
            if "select" not in sel:
                continue
            select_cfg = sel["select"]
            pair = (service_name, field_name)
            seen_select_fields.add(pair)
            options = select_cfg["options"]
            assert options == expected_options[pair], f"Option drift on {service_name}.{field_name}"

            if translation_key := select_cfg.get("translation_key"):
                assert translation_key in strings["selector"], (
                    f"Unknown selector translation_key {translation_key!r} on "
                    f"{service_name}.{field_name}"
                )
                translated_opts = set(strings["selector"][translation_key]["options"])
                assert set(options) <= translated_opts, (
                    f"Missing translations for {service_name}.{field_name}: "
                    f"{sorted(set(options) - translated_opts)}"
                )

            multiple = bool(select_cfg.get("multiple", False))
            for option in options:
                reg.schema({**base_payload, field_name: [option] if multiple else option})

            if select_cfg.get("custom_value"):
                custom_val: object = ["custom_id"] if multiple else "custom_id"
                reg.schema({**base_payload, field_name: custom_val})

    assert seen_select_fields == set(expected_options)


def test_services_yaml_number_bounds_and_mode_parity() -> None:
    """Verify every numeric selector's min/max/step bounds and box/slider mode match Python."""
    yaml_services = _load_services_yaml()
    reg_by_name = {reg.service: reg for reg in _SERVICE_REGISTRATIONS}
    target_keys = frozenset(str(getattr(k, "schema", k)) for k in cv.TARGET_SERVICE_FIELDS)

    for service_name, spec in yaml_services.items():
        reg = reg_by_name[service_name]
        has_target, _ = _schema_field_specs(reg.schema, target_keys)
        base_payload = _base_valid_payload(service_name, targeted=has_target)
        for field_name, field_spec in (spec.get("fields") or {}).items():
            sel = field_spec["selector"]
            if "number" not in sel:
                continue
            num_cfg = sel["number"]
            min_val = num_cfg["min"]
            max_val = num_cfg["max"]
            step = num_cfg.get("step", 1)

            reg.schema({**base_payload, field_name: min_val})
            reg.schema({**base_payload, field_name: max_val})
            with pytest.raises(vol.Invalid):
                reg.schema({**base_payload, field_name: min_val - step})
            with pytest.raises(vol.Invalid):
                reg.schema({**base_payload, field_name: max_val + step})

            # Wide ranges must use box mode so HA does not render unusable high-step sliders.
            step_count = (max_val - min_val) / step
            if step_count > 100:
                assert num_cfg.get("mode") == "box", (
                    f"{service_name}.{field_name} has {step_count:.0f} steps and must set mode: box"
                )

    harvest_cfg = yaml_services["update_run_metadata"]["fields"]["expected_harvest_day"][
        "selector"
    ]["number"]
    assert harvest_cfg == {
        "min": 0,
        "max": MAX_EXPECTED_HARVEST_DAY,
        "step": 1,
        "unit_of_measurement": "d",
        "mode": "box",
    }
    update_schema = reg_by_name["update_run_metadata"].schema
    for valid_day in (0, MIN_EXPECTED_HARVEST_DAY, MAX_EXPECTED_HARVEST_DAY):
        update_schema({"entity_id": "sensor.growbox_status", "expected_harvest_day": valid_day})
    for invalid_day in (1, MIN_EXPECTED_HARVEST_DAY - 1, MAX_EXPECTED_HARVEST_DAY + 1):
        with pytest.raises(vol.Invalid):
            update_schema(
                {"entity_id": "sensor.growbox_status", "expected_harvest_day": invalid_day}
            )

    shift_field = yaml_services["shift_lights_on_time"]["fields"]["max_minutes_per_day"]
    assert shift_field["default"] == DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES
    assert shift_field["selector"]["number"]["min"] == MIN_LIGHTS_ON_SHIFT_STEP_MINUTES
    assert shift_field["selector"]["number"]["max"] == MAX_LIGHTS_ON_SHIFT_STEP_MINUTES

    plan_fields = yaml_services["set_phase_plan"]["fields"]
    plan_phase_names = [name for name in plan_fields if name != "reset_to_defaults"]
    assert plan_phase_names == [phase.value for phase in PLAN_PHASES]
    for phase_name in plan_phase_names:
        assert plan_fields[phase_name]["selector"]["number"] == {
            "min": 1,
            "max": 365,
            "step": 1,
            "unit_of_measurement": "d",
            "mode": "box",
        }


async def test_async_get_all_descriptions_loads_services_yaml_and_response_modes(
    hass: HomeAssistant,
) -> None:
    """Verify Home Assistant loads services.yaml cleanly and attaches response metadata."""
    async_setup_services(hass)
    descriptions = await ha_service.async_get_all_descriptions(hass)
    domain_descs = descriptions[DOMAIN]
    yaml_services = _load_services_yaml()

    assert set(domain_descs) == {reg.service for reg in _SERVICE_REGISTRATIONS}
    for reg in _SERVICE_REGISTRATIONS:
        desc = domain_descs[reg.service]
        yaml_fields = yaml_services[reg.service].get("fields") or {}
        assert set(desc["fields"]) == set(yaml_fields)

        if reg.supports_response is SupportsResponse.NONE:
            assert "response" not in desc
        else:
            assert desc["response"] == {
                "optional": reg.supports_response is SupportsResponse.OPTIONAL,
            }
