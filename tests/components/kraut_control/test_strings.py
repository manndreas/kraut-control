"""Quality-scale verification of strings.json, data_description coverage, and i18n parity."""

from __future__ import annotations

import ast
import json
import re
import struct
import tomllib
from pathlib import Path
from typing import Any

from homeassistant.util.yaml import load_yaml_dict

from custom_components.kraut_control.binary_sensor import GROWBOX_BINARY_SENSOR_DESCRIPTIONS
from custom_components.kraut_control.button import BUTTON_DESCRIPTIONS
from custom_components.kraut_control.condition import CONDITIONS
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
    StandbyReleasePolicy,
    SubstrateType,
)
from custom_components.kraut_control.number import (
    LUNG_ROOM_NUMBER_DESCRIPTIONS,
    NUMBER_DESCRIPTIONS,
)
from custom_components.kraut_control.sensor import (
    GROWBOX_SENSOR_DESCRIPTIONS,
    IRRIGATION_SENSOR_DESCRIPTIONS,
    LUNG_ROOM_SENSOR_DESCRIPTIONS,
)
from custom_components.kraut_control.switch import (
    LUNG_ROOM_SWITCH_DESCRIPTIONS,
    SWITCH_DESCRIPTIONS,
)
from custom_components.kraut_control.trigger import TRIGGERS

_COMPONENT_DIR = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control"
_STRINGS_PATH = _COMPONENT_DIR / "strings.json"
_EN_PATH = _COMPONENT_DIR / "translations" / "en.json"
_DE_PATH = _COMPONENT_DIR / "translations" / "de.json"


def _load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))  # type: ignore[no-any-return]


def _flatten_keys(payload: object, prefix: str = "") -> set[str]:
    keys: set[str] = set()
    if isinstance(payload, dict):
        for key, value in payload.items():
            path = f"{prefix}/{key}"
            keys.add(path)
            keys |= _flatten_keys(value, path)
    return keys


def test_every_flow_field_has_a_data_description() -> None:
    """Enforce Home Assistant Quality Scale config-flow rule across all steps and subentries."""
    strings = _load_json(_STRINGS_PATH)

    step_groups = (
        *((flow_type, strings[flow_type]["step"]) for flow_type in ("config", "options")),
        *(
            (f"config_subentries.{sub_type}", sub["step"])
            for sub_type, sub in strings.get("config_subentries", {}).items()
        ),
        *(
            (f"issues.{issue_key}.fix_flow", issue["fix_flow"]["step"])
            for issue_key, issue in strings.get("issues", {}).items()
            if "fix_flow" in issue
        ),
    )

    for group_name, steps in step_groups:
        for step_id, step in steps.items():
            fields = set(step.get("data", {}))
            descriptions = set(step.get("data_description", {}))
            assert descriptions == fields, f"Mismatch in {group_name}.{step_id}"
            for sec_id, sec in step.get("sections", {}).items():
                sec_fields = set(sec.get("data", {}))
                sec_descs = set(sec.get("data_description", {}))
                assert sec_descs == sec_fields, (
                    f"Mismatch in {group_name}.{step_id}.sections.{sec_id}"
                )


def _flatten_leaves(payload: object, prefix: str = "") -> dict[str, str]:
    leaves: dict[str, str] = {}
    if isinstance(payload, dict):
        for key, value in payload.items():
            path = f"{prefix}/{key}"
            if isinstance(value, dict):
                leaves.update(_flatten_leaves(value, path))
            else:
                leaves[path] = str(value)
    return leaves


def test_translations_match_strings_and_enum_options() -> None:
    """Verify en.json equals strings.json, EN/DE locales match keys/placeholders, and enums."""
    strings = _load_json(_STRINGS_PATH)
    en = _load_json(_EN_PATH)
    de = _load_json(_DE_PATH)

    assert en == strings
    assert _flatten_keys(de) == _flatten_keys(strings)

    string_leaves = _flatten_leaves(strings)
    ph_re = re.compile(r"\{[a-zA-Z0-9_]+\}")
    translation_files = sorted((_COMPONENT_DIR / "translations").glob("*.json"))
    assert {p.stem for p in translation_files} == {"en", "de"}
    for tr_path in translation_files:
        tr_data = _load_json(tr_path)
        tr_leaves = _flatten_leaves(tr_data)
        assert set(tr_leaves) == set(string_leaves), f"Key mismatch in {tr_path.name}"
        for key_path, en_val in string_leaves.items():
            assert set(ph_re.findall(tr_leaves[key_path])) == set(ph_re.findall(en_val)), (
                f"Placeholder mismatch in {tr_path.name}:{key_path}"
            )

    selectors = strings["selector"]
    assert set(selectors["genetics_type"]["options"]) == {e.value for e in GeneticsType}
    assert set(selectors["growth_phase"]["options"]) == {e.value for e in GrowthPhase}
    assert set(selectors["operating_mode"]["options"]) == {e.value for e in OperatingMode}
    assert set(selectors["fusion_strategy"]["options"]) == {e.value for e in FusionStrategy}
    assert set(selectors["standby_release_policy"]["options"]) == {
        e.value for e in StandbyReleasePolicy
    }
    assert set(selectors["substrate_type"]["options"]) == {e.value for e in SubstrateType}
    assert set(selectors["export_format"]["options"]) == {"json", "markdown"}
    assert set(selectors["run_selection"]["options"]) == {"latest", "current", "all"}
    assert set(selectors["camera_snapshots_per_day"]["options"]) == {"0", "1", "2", "4"}
    assert set(selectors["camera_view"]["options"]) == {"auto", "live"}
    assert "camera_card_type" not in selectors

    # Verify growbox, irrigation, and Lung-Room entity translation keys and enum states
    ent = strings["entity"]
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
        "curing_jar_humidity",
        "curing_jar_temperature",
        "lifetime_energy",
        "projected_run_electricity_cost",
        "run_electricity_cost",
    }
    assert set(ent["binary_sensor"]) == {
        *(d.key for d in GROWBOX_BINARY_SENSOR_DESCRIPTIONS),
        "lung_room_mold_risk",
        "curing_burp_needed",
        "irrigation_lockout",
        "reservoir_nutrient_drift",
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
        "water_now",
        "reset_irrigation_lockout",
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
            assert isinstance(str_spec.get("name"), str) and str_spec["name"].strip()
            assert isinstance(str_spec.get("description"), str) and str_spec["description"].strip()
            yaml_fields = set((yaml_spec or {}).get("fields") or {})
            str_fields = set(str_spec.get("fields") or {})
            assert str_fields == yaml_fields, (
                f"Field mismatch for {section}.{item_key}: "
                f"yaml={sorted(yaml_fields)}, strings={sorted(str_fields)}"
            )
            for field_key in str_fields:
                field_meta = str_spec["fields"][field_key]
                assert isinstance(field_meta.get("name"), str) and field_meta["name"].strip()


def test_icons_brand_assets_and_version_metadata_parity() -> None:
    """Verify icons.json coverage, 256x256 PNG brand assets, and version parity."""
    strings = _load_json(_STRINGS_PATH)
    icons = _load_json(_COMPONENT_DIR / "icons.json")
    manifest = _load_json(_COMPONENT_DIR / "manifest.json")
    pyproject = tomllib.loads(
        (_COMPONENT_DIR.parents[1] / "pyproject.toml").read_text(encoding="utf-8")
    )

    package_json = _load_json(_COMPONENT_DIR.parents[1] / "package.json")
    hacs = _load_json(_COMPONENT_DIR.parents[1] / "hacs.json")
    dev_deps: list[str] = pyproject["dependency-groups"]["dev"]

    # manifest.json is the single source of truth for the release version.
    assert re.fullmatch(r"\d+\.\d+\.\d+", manifest["version"])
    assert "version" not in pyproject["project"]
    assert "version" in pyproject["project"]["dynamic"]
    assert "version" not in package_json

    ha_dep = next(dep for dep in dev_deps if dep.startswith("homeassistant=="))
    assert hacs["homeassistant"] == ha_dep.removeprefix("homeassistant==")

    mdi_re = re.compile(r"^mdi:[a-z0-9-]+$")
    assert set(icons["entity"]) == set(strings["entity"])
    for platform, entries in strings["entity"].items():
        assert set(icons["entity"][platform]) == set(entries)
        for key, spec in icons["entity"][platform].items():
            assert mdi_re.match(spec["default"]), f"Invalid icon on {platform}.{key}"
            str_states = set(entries[key].get("state", {}))
            icon_states = set(spec.get("state", {}))
            if str_states or icon_states:
                assert icon_states == str_states, (
                    f"State icon mismatch on {platform}.{key}: "
                    f"icons={sorted(icon_states)}, strings={sorted(str_states)}"
                )
            for st_icon in spec.get("state", {}).values():
                assert mdi_re.match(st_icon)

    assert set(icons["services"]) == set(strings["services"])
    for srv_spec in icons["services"].values():
        assert mdi_re.match(srv_spec["service"])

    for asset_name in ("icon.png", "logo.png"):
        asset = _COMPONENT_DIR / "brand" / asset_name
        raw = asset.read_bytes()
        assert raw.startswith(b"\x89PNG\r\n\x1a\n")
        width, height = struct.unpack(">II", raw[16:24])
        assert (width, height) == (256, 256)


async def test_services_yaml_strings_and_schema_field_parity(hass: Any) -> None:
    """Verify every service's YAML fields, strings.json fields, and Voluptuous schema match."""
    from homeassistant.helpers import config_validation as cv

    from custom_components.kraut_control.const import DOMAIN
    from custom_components.kraut_control.services import async_setup_services

    async_setup_services(hass)
    strings = _load_json(_STRINGS_PATH)
    services_yaml = load_yaml_dict(str(_COMPONENT_DIR / "services.yaml"))
    registered = hass.services.async_services_for_domain(DOMAIN)
    target_keys = {str(getattr(k, "schema", k)) for k in cv.TARGET_SERVICE_FIELDS}

    assert set(registered) == set(services_yaml) == set(strings["services"])

    for service_name, yaml_spec in services_yaml.items():
        yaml_fields = set((yaml_spec or {}).get("fields") or {})
        strings_fields = set(strings["services"][service_name].get("fields") or {})
        schema = registered[service_name].schema
        assert schema is not None, f"Missing schema for service {service_name}"
        raw_schema = getattr(schema, "schema", {})
        schema_fields = {str(getattr(k, "schema", k)) for k in raw_schema} - target_keys
        assert yaml_fields == strings_fields == schema_fields, (
            f"Field mismatch for service {service_name}: "
            f"yaml={sorted(yaml_fields)}, strings={sorted(strings_fields)}, "
            f"schema={sorted(schema_fields)}"
        )

    finish_fields = set(services_yaml["finish_run"]["fields"])
    assert "expected_harvest_day" not in finish_fields
    assert "harvest_slot_preference" not in finish_fields
    assert "harvest_ready_marked" not in finish_fields


def test_every_public_const_is_referenced_in_component() -> None:
    """Guard against dead public UPPER_CASE constants lingering in const.py."""
    const_path = _COMPONENT_DIR / "const.py"
    const_tree = ast.parse(const_path.read_text(encoding="utf-8"))
    upper_re = re.compile(r"^[A-Z][A-Z0-9_]*$")
    defined: set[str] = set()
    for node in const_tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and upper_re.fullmatch(target.id):
                    defined.add(target.id)
        elif (
            isinstance(node, ast.AnnAssign)
            and isinstance(node.target, ast.Name)
            and upper_re.fullmatch(node.target.id)
        ):
            defined.add(node.target.id)

    referenced: set[str] = set()
    for py_path in _COMPONENT_DIR.rglob("*.py"):
        if py_path == const_path:
            continue
        tree = ast.parse(py_path.read_text(encoding="utf-8"))
        for ast_node in ast.walk(tree):
            if isinstance(ast_node, ast.Name):
                referenced.add(ast_node.id)
            elif isinstance(ast_node, ast.Attribute):
                referenced.add(ast_node.attr)
            elif isinstance(ast_node, ast.ImportFrom):
                for alias in ast_node.names:
                    referenced.add(alias.name)

    unused = sorted(defined - referenced)
    assert not unused, f"Unused public constants in const.py: {unused}"


def test_no_german_acronyms_in_english_docs_and_catalogs() -> None:
    """Keep German-only ventilation/filter acronyms out of English user docs and catalogs."""
    repo_root = _COMPONENT_DIR.parents[1]
    targets: list[Path] = [
        repo_root / "README.md",
        *sorted((repo_root / "docs").glob("*.md")),
        *sorted((repo_root / "docs" / "guide" / "en").glob("*.md")),
        _STRINGS_PATH,
        _EN_PATH,
        _COMPONENT_DIR / "locale" / "en.json",
        _COMPONENT_DIR / "locale" / "field_guide" / "en.json",
    ]
    acronym_re = re.compile(r"\b(?:AKF|KWL|WRG)\b")
    brand_model_re = re.compile(r"\bM-WRG-II\b")

    offenders: list[str] = []
    for path in targets:
        text = path.read_text(encoding="utf-8")
        for lineno, line in enumerate(text.splitlines(), start=1):
            # Preserve genuine German brand/model names like Meltem M-WRG-II.
            scrubbed = brand_model_re.sub("", line)
            matches = acronym_re.findall(scrubbed)
            if matches:
                rel = path.relative_to(repo_root).as_posix()
                offenders.append(f"{rel}:{lineno}: {', '.join(matches)}")

    assert not offenders, (
        "German-only acronyms (AKF/KWL/WRG) found in English user docs or catalogs "
        "(use carbon filter / HRV / ERV / room ventilation instead):\n" + "\n".join(offenders)
    )
