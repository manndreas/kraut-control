"""End-to-end parity and Hassfest schema checks for icons.json."""

from __future__ import annotations

import json
import re
from enum import StrEnum
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import Entity, EntityDescription
from homeassistant.helpers.icon import async_get_icons
from homeassistant.util.yaml import load_yaml_dict

from custom_components.kraut_control import PLATFORMS
from custom_components.kraut_control.automation import AUTOMATION_SPECS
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
from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.engine import (
    ControllerStatus,
    GrowthPhase,
    IrrigationZoneStatus,
    LightIntensityMode,
    LungRoomStatus,
    ManualTargetMode,
    OperatingMode,
)
from custom_components.kraut_control.number import (
    LUNG_ROOM_NUMBER_DESCRIPTIONS,
    NUMBER_DESCRIPTIONS,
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
from custom_components.kraut_control.services import _SERVICE_REGISTRATIONS
from custom_components.kraut_control.switch import (
    LUNG_ROOM_SWITCH_DESCRIPTIONS,
    SWITCH_DESCRIPTIONS,
)
from custom_components.kraut_control.trigger import TRIGGERS

_COMPONENT_DIR = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control"
_ICONS_PATH = _COMPONENT_DIR / "icons.json"
_STRINGS_PATH = _COMPONENT_DIR / "strings.json"

_MDI_ICON_RE = re.compile(r"^mdi:[a-z0-9]+(?:-[a-z0-9]+)*$")
_TRANSLATION_KEY_RE = re.compile(r"^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$")
_UNDERSCORE_SLUG_RE = re.compile(r"^[a-z0-9]+(?:_[a-z0-9]+)*$")
_ALLOWED_TOP_LEVEL_KEYS = frozenset(
    {"conditions", "config", "entity", "issues", "options", "services", "triggers"}
)
_ALLOWED_ENTITY_KEYS = frozenset({"default", "state", "range", "state_attributes"})
_ALLOWED_SERVICE_KEYS = frozenset({"service", "sections"})


def _load_json_no_duplicates(path: Path) -> dict[str, Any]:
    """Parse JSON while failing immediately if any object contains duplicate keys."""

    def _reject_duplicates(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result: dict[str, Any] = {}
        for key, value in pairs:
            assert key not in result, f"Duplicate JSON key {key!r} in {path.name}"
            result[key] = value
        return result

    loaded: dict[str, Any] = json.loads(
        path.read_text(encoding="utf-8"),
        object_pairs_hook=_reject_duplicates,
    )
    return loaded


def _entity_class_translation_key(entity_cls: type[Entity]) -> str:
    """Resolve the class-level ``translation_key`` on a standalone ``Entity`` subclass."""
    probe = object.__new__(entity_cls)
    translation_key = probe.translation_key
    assert isinstance(translation_key, str) and translation_key
    assert probe.icon is None, f"{entity_cls.__name__} should use icons.json, not _attr_icon"
    return translation_key


def _validate_entity_icons(entity_icons: dict[str, Any]) -> None:
    """Validate Hassfest entity-icon structure, key slugs, and distinct state icons."""
    for platform, entries in entity_icons.items():
        assert _UNDERSCORE_SLUG_RE.fullmatch(platform), f"Invalid platform slug: {platform!r}"
        assert isinstance(entries, dict) and entries
        for key, spec in entries.items():
            assert _TRANSLATION_KEY_RE.fullmatch(key), f"Invalid translation key: {platform}.{key}"
            assert isinstance(spec, dict)
            assert set(spec) <= _ALLOWED_ENTITY_KEYS, f"Unexpected keys on {platform}.{key}"
            default_icon = spec.get("default")
            assert isinstance(default_icon, str) and _MDI_ICON_RE.fullmatch(default_icon), (
                f"Invalid default icon on {platform}.{key}: {default_icon!r}"
            )
            if "state" in spec:
                states = spec["state"]
                assert isinstance(states, dict) and states
                for state_key, state_icon in states.items():
                    assert _TRANSLATION_KEY_RE.fullmatch(state_key), (
                        f"Invalid state key on {platform}.{key}: {state_key!r}"
                    )
                    assert isinstance(state_icon, str) and _MDI_ICON_RE.fullmatch(state_icon), (
                        f"Invalid state icon on {platform}.{key}.{state_key}: {state_icon!r}"
                    )
                    assert state_icon != default_icon, (
                        f"State icon for {platform}.{key}.{state_key} duplicates default "
                        f"({default_icon}); Hassfest requires distinct state icons"
                    )


def test_icons_json_formatting_structure_and_hassfest_schema() -> None:
    """Verify canonical JSON formatting, Hassfest schema rules, and valid MDI identifiers."""
    raw_bytes = _ICONS_PATH.read_bytes()
    assert b"\r\n" not in raw_bytes, "icons.json must use LF line endings"
    assert raw_bytes.endswith(b"\n"), "icons.json must end with a trailing newline"

    raw_text = raw_bytes.decode("utf-8")
    icons = _load_json_no_duplicates(_ICONS_PATH)
    assert raw_text == json.dumps(icons, indent=2, sort_keys=True) + "\n", (
        "icons.json must use 2-space indentation, alphabetically sorted keys, and a single newline"
    )

    assert set(icons) <= _ALLOWED_TOP_LEVEL_KEYS
    assert {"conditions", "entity", "services", "triggers"} <= set(icons)

    _validate_entity_icons(icons["entity"])

    # Guard against the non-existent MDI identifier mdi:sensor-off on sensor_degraded.
    assert icons["entity"]["binary_sensor"]["sensor_degraded"]["default"] != "mdi:sensor-off"

    for service_key, service_spec in icons["services"].items():
        assert _TRANSLATION_KEY_RE.fullmatch(service_key), f"Invalid service key: {service_key!r}"
        assert isinstance(service_spec, dict)
        assert set(service_spec) <= _ALLOWED_SERVICE_KEYS
        service_icon = service_spec.get("service")
        assert isinstance(service_icon, str) and _MDI_ICON_RE.fullmatch(service_icon), (
            f"Invalid service icon for {service_key}: {service_icon!r}"
        )

    for section, field in (("triggers", "trigger"), ("conditions", "condition")):
        for item_key, item_spec in icons[section].items():
            assert _UNDERSCORE_SLUG_RE.fullmatch(item_key), f"Invalid {section} slug: {item_key!r}"
            assert isinstance(item_spec, dict) and set(item_spec) == {field}
            icon_val = item_spec[field]
            assert isinstance(icon_val, str) and _MDI_ICON_RE.fullmatch(icon_val), (
                f"Invalid {field} icon for {item_key}: {icon_val!r}"
            )


def test_icons_entity_platforms_and_descriptions_parity() -> None:
    """Verify 1:1 parity between icons.json entity keys and every platform module."""
    icons = _load_json_no_duplicates(_ICONS_PATH)
    entity_icons: dict[str, dict[str, Any]] = icons["entity"]

    assert set(entity_icons) == {platform.value for platform in PLATFORMS}

    descriptions_by_platform: dict[str, tuple[EntityDescription, ...]] = {
        "binary_sensor": (
            *GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
            LUNG_ROOM_MOLD_RISK_DESCRIPTION,
            LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION,
            CURING_BURP_DESCRIPTION,
            IRRIGATION_LOCKOUT_DESCRIPTION,
            IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
        ),
        "button": (*BUTTON_DESCRIPTIONS, *IRRIGATION_BUTTON_DESCRIPTIONS),
        "calendar": (),
        "climate": (),
        "number": (*NUMBER_DESCRIPTIONS, *LUNG_ROOM_NUMBER_DESCRIPTIONS),
        "select": SELECT_DESCRIPTIONS,
        "sensor": (
            *GROWBOX_SENSOR_DESCRIPTIONS,
            *LUNG_ROOM_SENSOR_DESCRIPTIONS,
            *CURING_SENSOR_DESCRIPTIONS,
            *IRRIGATION_SENSOR_DESCRIPTIONS,
        ),
        "switch": (*SWITCH_DESCRIPTIONS, *LUNG_ROOM_SWITCH_DESCRIPTIONS),
    }
    standalone_classes_by_platform: dict[str, tuple[type[Entity], ...]] = {
        "calendar": (KrautControlRunPlanCalendarEntity,),
        "climate": (KrautControlClimateEntity,),
        "select": (KrautControlOperatingModeSelect, KrautControlGrowthPhaseSelect),
        "sensor": (
            KrautControlLifetimeEnergySensor,
            KrautControlRunCostSensor,
            KrautControlProjectedRunCostSensor,
        ),
    }

    for platform, descriptions in descriptions_by_platform.items():
        expected_keys: set[str] = set()
        for desc in descriptions:
            assert desc.translation_key == desc.key, (
                f"Expected translation_key == key on {platform}.{desc.key}"
            )
            assert desc.icon is None, f"{platform}.{desc.key} should use icons.json, not desc.icon"
            expected_keys.add(desc.key)

        for entity_cls in standalone_classes_by_platform.get(platform, ()):
            expected_keys.add(_entity_class_translation_key(entity_cls))

        assert set(entity_icons[platform]) == expected_keys, (
            f"Icon key mismatch on platform {platform}: "
            f"missing={sorted(expected_keys - set(entity_icons[platform]))}, "
            f"extra={sorted(set(entity_icons[platform]) - expected_keys)}"
        )


def test_icons_enum_and_select_state_parity() -> None:
    """Verify every ENUM sensor and select entity maps all enum states 1:1 in icons.json."""
    icons = _load_json_no_duplicates(_ICONS_PATH)
    strings = _load_json_no_duplicates(_STRINGS_PATH)

    expected_state_enums: dict[tuple[str, str], type[StrEnum]] = {
        ("select", "growth_phase"): GrowthPhase,
        ("select", "light_intensity_mode"): LightIntensityMode,
        ("select", "manual_target_mode"): ManualTargetMode,
        ("select", "operating_mode"): OperatingMode,
        ("sensor", "status"): ControllerStatus,
        ("sensor", "lung_room_status"): LungRoomStatus,
        ("sensor", "irrigation_status"): IrrigationZoneStatus,
    }

    for (platform, key), enum_cls in expected_state_enums.items():
        expected_states = {member.value for member in enum_cls}
        icon_states = set(icons["entity"][platform][key].get("state", {}))
        string_states = set(strings["entity"][platform][key].get("state", {}))
        assert icon_states == expected_states == string_states, (
            f"State parity mismatch for {platform}.{key}"
        )

    for platform, entries in icons["entity"].items():
        for key, spec in entries.items():
            if (platform, key) not in expected_state_enums:
                assert "state" not in spec, (
                    f"Unexpected state icon mapping on non-enum entity {platform}.{key}"
                )


def test_icons_services_triggers_and_conditions_parity() -> None:
    """Verify 1:1 parity of services, triggers, and conditions icons against code and YAML."""
    icons = _load_json_no_duplicates(_ICONS_PATH)
    strings = _load_json_no_duplicates(_STRINGS_PATH)
    services_yaml = load_yaml_dict(str(_COMPONENT_DIR / "services.yaml"))
    triggers_yaml = load_yaml_dict(str(_COMPONENT_DIR / "triggers.yaml"))
    conditions_yaml = load_yaml_dict(str(_COMPONENT_DIR / "conditions.yaml"))

    registered_services = {reg.service for reg in _SERVICE_REGISTRATIONS}
    assert (
        set(icons["services"])
        == registered_services
        == set(services_yaml)
        == set(strings["services"])
    )
    assert set(icons["triggers"]) == set(TRIGGERS) == set(triggers_yaml) == set(strings["triggers"])
    assert (
        set(icons["conditions"])
        == set(CONDITIONS)
        == set(conditions_yaml)
        == set(strings["conditions"])
    )

    binary_sensor_icons = icons["entity"]["binary_sensor"]
    for spec in AUTOMATION_SPECS:
        primary_suffix = (
            spec.unique_id_suffix[0]
            if isinstance(spec.unique_id_suffix, tuple)
            else spec.unique_id_suffix
        )
        sensor_key = primary_suffix.removeprefix("_")
        expected_icon = binary_sensor_icons[sensor_key]["default"]
        assert icons["triggers"][spec.key]["trigger"] == expected_icon
        assert icons["conditions"][spec.key]["condition"] == expected_icon


async def test_home_assistant_async_get_icons_loads_all_categories(hass: HomeAssistant) -> None:
    """Verify Home Assistant's icon loader resolves entity, services, triggers, and conditions."""
    icons = _load_json_no_duplicates(_ICONS_PATH)

    for category in ("entity", "services", "triggers", "conditions"):
        loaded = await async_get_icons(hass, category, {DOMAIN})
        assert loaded.get(DOMAIN) == icons[category], (
            f"Home Assistant icon loader mismatch for category {category!r}"
        )
