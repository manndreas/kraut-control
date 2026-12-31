"""Audit tests for ``tools/demo_config/configuration.yaml`` and demo asset parity."""

from __future__ import annotations

import logging
import re
from decimal import Decimal
from pathlib import Path
from typing import Final, cast
from urllib.parse import urlsplit

import pytest
from annotatedyaml.loader import PythonSafeLoader
from homeassistant.components import http, input_boolean, input_number, recorder
from homeassistant.components.binary_sensor import BinarySensorDeviceClass
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.components.sensor.const import (
    DEVICE_CLASS_STATE_CLASSES,
    DEVICE_CLASS_UNITS,
    SensorStateClass,
)
from homeassistant.components.template import config as template_config
from homeassistant.core import HomeAssistant
from homeassistant.core_config import CORE_CONFIG_SCHEMA, async_process_ha_core_config
from homeassistant.helpers import issue_registry as ir
from homeassistant.setup import async_setup_component
from homeassistant.util import slugify
from homeassistant.util.yaml import dump as yaml_dump
from PIL import Image

from custom_components.kraut_control.engine import (
    FusionConfig,
    FusionStrategy,
    SensorPlacement,
    SensorSample,
    ZoneFusionInputs,
    ZoneKind,
    compute_psychrometrics,
    fuse_zone_environment,
)
from tests._paths import TOOLS_DIR
from tools._screenshots import seeding as ss_seeding

DEMO_CONFIG_DIR: Final[Path] = TOOLS_DIR / "demo_config"
DEMO_CONFIG_YAML: Final[Path] = DEMO_CONFIG_DIR / "configuration.yaml"
CAPTURE_SCRIPT_PATH: Final[Path] = TOOLS_DIR / "capture_screenshots.py"
DEMO_AI_TASK_PATH: Final[Path] = DEMO_CONFIG_DIR / "fixtures" / "demo_ai_task" / "ai_task.py"

_LOOPBACK_HOSTS: Final[frozenset[str]] = frozenset({"127.0.0.1", "::1", "localhost"})
_SECRET_LINE_RE: Final[re.Pattern[str]] = re.compile(
    r"(?i)\b(?:password|api_key|access_token|refresh_token|client_secret)\s*:"
)
_QUOTED_ENTITY_ID_RE: Final[re.Pattern[str]] = re.compile(
    r"""["']((?:sensor|binary_sensor|light|fan|switch|input_number|input_boolean)\.[a-z0-9_]+)["']"""
)
_INPUT_NUM_FALLBACK_RE: Final[re.Pattern[str]] = re.compile(
    r"states\('input_number\.([a-z0-9_]+)'\)\s*\|\s*(?:float|int)\(([0-9.]+)\)"
)
_ENTITY_REF_RE: Final[re.Pattern[str]] = re.compile(
    r"\b(input_number|input_boolean)\.([a-z0-9_]+)\b"
)
_HELPER_SERVICES: Final[frozenset[str]] = frozenset(
    {
        "input_number.set_value",
        "input_number.increment",
        "input_number.decrement",
        "input_number.reload",
        "input_boolean.turn_on",
        "input_boolean.turn_off",
        "input_boolean.toggle",
        "input_boolean.reload",
    }
)
_KRAUT_DYNAMIC_PREFIXES: Final[tuple[str, ...]] = (
    "sensor.flower_tent_1_",
    "sensor.drying_tent_60_60_",
    "sensor.coco_drip_zone_",
    "sensor.grow_room_",
)
_DEMO_IMAGE_NAMES: Final[tuple[str, ...]] = (
    "hops_tent.jpg",
    "hops_tent_day12.jpg",
    "hops_tent_day34.jpg",
    "hops_tent_day58.jpg",
    "hops_tent_day80.jpg",
)


class _IncludeMarker:
    """Placeholder object representing a Home Assistant ``!include`` YAML tag."""

    def __init__(self, target: str) -> None:
        self.target = target


def _construct_strict_node(loader: PythonSafeLoader, node: object) -> object:
    """Recursively construct YAML nodes, rejecting duplicate keys and preserving ``!include``."""
    tag = str(getattr(node, "tag", ""))
    if tag == "!include":
        return _IncludeMarker(str(getattr(node, "value", "")))
    if tag == "tag:yaml.org,2002:map":
        pairs = cast(list[tuple[object, object]], getattr(node, "value"))
        mapping: dict[object, object] = {}
        for key_node, value_node in pairs:
            key = _construct_strict_node(loader, key_node)
            if key in mapping:
                mark = getattr(key_node, "start_mark", None)
                line_no = int(getattr(mark, "line", 0)) + 1
                raise ValueError(f"Duplicate YAML key {key!r} at line {line_no}")
            mapping[key] = _construct_strict_node(loader, value_node)
        return mapping
    if tag == "tag:yaml.org,2002:seq":
        items = cast(list[object], getattr(node, "value"))
        return [_construct_strict_node(loader, item) for item in items]
    return cast(object, loader.construct_object(node, deep=True))


def _parse_yaml_strict(raw_text: str) -> object:
    """Parse YAML text via HA's SafeLoader while rejecting duplicate mapping keys."""
    loader = PythonSafeLoader(raw_text)
    try:
        root = loader.get_single_node()
        if root is None:
            return None
        return _construct_strict_node(loader, root)
    finally:
        loader.dispose()


def _load_demo_config() -> dict[str, object]:
    """Parse ``tools/demo_config/configuration.yaml`` strictly, rejecting duplicate keys."""
    raw_text = DEMO_CONFIG_YAML.read_text(encoding="utf-8")
    parsed = _parse_yaml_strict(raw_text)
    assert isinstance(parsed, dict)
    return {str(k): v for k, v in parsed.items()}


def _declared_entities(cfg: dict[str, object]) -> set[str]:
    """Return every entity ID declared by ``input_number``, ``input_boolean``, and ``template``."""
    declared: set[str] = set()
    for domain in ("input_number", "input_boolean"):
        section = cast(dict[str, object], cfg[domain])
        for key in section:
            declared.add(f"{domain}.{key}")
    for block in cast(list[dict[str, list[dict[str, object]]]], cfg["template"]):
        for domain, items in block.items():
            for item in items:
                declared.add(f"{domain}.{slugify(str(item['name']))}")
    return declared


def _input_number_initials(cfg: dict[str, object]) -> dict[str, float]:
    """Return ``{object_id: initial_float}`` for all declared ``input_number`` helpers."""
    section = cast(dict[str, dict[str, object]], cfg["input_number"])
    return {key: float(str(spec["initial"])) for key, spec in section.items()}


def test_demo_config_yaml_syntax_formatting_and_duplicate_key_guard() -> None:
    """Parse YAML strictly with duplicate-key rejection, clean formatting, and zero secrets."""
    raw_text = DEMO_CONFIG_YAML.read_text(encoding="utf-8")
    assert "\r" not in raw_text, "configuration.yaml must use LF line endings"
    assert "\t" not in raw_text, "configuration.yaml must not contain tab indentation"
    assert raw_text.endswith("\n"), "configuration.yaml must end with a trailing newline"
    trailing_ws = [
        line_no for line_no, line in enumerate(raw_text.splitlines(), 1) if line != line.rstrip(" ")
    ]
    assert not trailing_ws, f"Trailing whitespace on lines: {trailing_ws}"
    assert not _SECRET_LINE_RE.search(raw_text), "Demo config must not embed secrets or passwords"

    cfg = _load_demo_config()
    include_target = cfg.get("automation")
    assert isinstance(include_target, _IncludeMarker)
    assert include_target.target == "automations.yaml"

    with pytest.raises(ValueError, match="Duplicate YAML key"):
        _parse_yaml_strict("a: 1\na: 2\n")


def test_demo_config_ha_schemas_loopback_http_and_core_metadata() -> None:
    """Validate core, HTTP loopback binding, recorder, and helper schemas against HA 2026.12."""
    cfg = _load_demo_config()

    core = CORE_CONFIG_SCHEMA(cfg["homeassistant"])
    assert core["unit_system"] == "metric"
    assert core["time_zone"] == ss_seeding.DEMO_TIMEZONE
    assert core["currency"] == "EUR"
    assert core.get("country") == "DE"

    validated_http = http.CONFIG_SCHEMA({"http": cfg["http"]})["http"]
    expected_port = urlsplit(ss_seeding.BASE_URL).port
    assert validated_http["server_port"] == expected_port
    hosts = validated_http.get("server_host")
    assert hosts, "Demo HTTP config must explicitly bind to loopback via server_host"
    assert all(host in _LOOPBACK_HOSTS for host in hosts), (
        f"Demo HTTP server_host must stay loopback-only, got {hosts!r}"
    )

    recorder.CONFIG_SCHEMA({"recorder": cfg["recorder"]})
    input_number.CONFIG_SCHEMA({"input_number": cfg["input_number"]})
    input_boolean.CONFIG_SCHEMA({"input_boolean": cfg["input_boolean"]})


def test_input_numbers_and_template_sensor_metadata_and_fallbacks() -> None:
    """Verify input_number step alignment, valid HA device/state classes, and fallback parity."""
    cfg = _load_demo_config()
    in_nums = cast(dict[str, dict[str, object]], cfg["input_number"])
    in_bools = cast(dict[str, dict[str, object]], cfg["input_boolean"])

    for key, spec in in_nums.items():
        mn = Decimal(str(spec["min"]))
        mx = Decimal(str(spec["max"]))
        st = Decimal(str(spec["step"]))
        init = Decimal(str(spec["initial"]))
        assert st > 0, f"input_number.{key} step must be > 0"
        assert mn <= init <= mx, f"input_number.{key} initial {init} out of [{mn}, {mx}]"
        assert (init - mn) % st == 0, (
            f"input_number.{key} initial {init} is not aligned to min={mn}, step={st}"
        )

    seen_uids: set[str] = set()
    seen_eids: set[str] = set()
    referenced_helpers: set[str] = set()
    sensors_by_eid: dict[str, dict[str, object]] = {}

    for block in cast(list[dict[str, list[dict[str, object]]]], cfg["template"]):
        for domain, items in block.items():
            for item in items:
                uid = str(item.get("unique_id") or "")
                assert uid, f"Missing unique_id on template {domain}: {item.get('name')!r}"
                assert uid not in seen_uids, f"Duplicate template unique_id: {uid!r}"
                seen_uids.add(uid)

                eid = f"{domain}.{slugify(str(item['name']))}"
                assert eid not in seen_eids, f"Duplicate template entity_id: {eid!r}"
                seen_eids.add(eid)

                serialized = yaml_dump(item)
                for match in _INPUT_NUM_FALLBACK_RE.finditer(serialized):
                    num_key, fallback = match.group(1), float(match.group(2))
                    assert num_key in in_nums, f"{eid} references undeclared input_number.{num_key}"
                    assert fallback == float(str(in_nums[num_key]["initial"])), (
                        f"{eid} fallback {fallback} != input_number.{num_key} initial"
                    )

                for match in _ENTITY_REF_RE.finditer(serialized):
                    helper_id = f"{match.group(1)}.{match.group(2)}"
                    if helper_id in _HELPER_SERVICES:
                        continue
                    if match.group(1) == "input_number":
                        assert match.group(2) in in_nums, f"{eid} references missing {helper_id}"
                    else:
                        assert match.group(2) in in_bools, f"{eid} references missing {helper_id}"
                    referenced_helpers.add(helper_id)

                if domain == "sensor":
                    sensors_by_eid[eid] = item
                    dc_raw = item.get("device_class")
                    unit = item.get("unit_of_measurement")
                    sc_raw = item.get("state_class")
                    assert sc_raw == SensorStateClass.MEASUREMENT.value, (
                        f"{eid} must set state_class: measurement"
                    )
                    if dc_raw is not None:
                        dc = SensorDeviceClass(str(dc_raw))
                        allowed_units = DEVICE_CLASS_UNITS.get(dc)
                        if allowed_units is not None:
                            assert unit in allowed_units, (
                                f"{eid} unit {unit!r} invalid for device_class {dc_raw!r} "
                                f"(allowed: {sorted(str(u) for u in allowed_units)})"
                            )
                        allowed_sc = DEVICE_CLASS_STATE_CLASSES.get(dc)
                        if allowed_sc is not None:
                            assert SensorStateClass(str(sc_raw)) in allowed_sc
                elif domain == "binary_sensor":
                    BinarySensorDeviceClass(str(item["device_class"]))

    assert sensors_by_eid["sensor.tent_1_reservoir_ec"].get("device_class") == "conductivity"
    assert sensors_by_eid["sensor.tent_1_ppfd"].get("device_class") is None
    assert sensors_by_eid["sensor.tent_1_ppfd"].get("unit_of_measurement") == "µmol/m²/s"

    all_helpers = {f"input_number.{k}" for k in in_nums} | {f"input_boolean.{k}" for k in in_bools}
    assert referenced_helpers == all_helpers, (
        f"Unused demo helper entities: {sorted(all_helpers - referenced_helpers)}"
    )


def test_entity_id_parity_with_capture_screenshots_and_demo_images() -> None:
    """Ensure every mock entity ID expected by ``capture_screenshots.py`` and every JPEG exists."""
    cfg = _load_demo_config()
    declared = _declared_entities(cfg)
    capture_src = CAPTURE_SCRIPT_PATH.read_text(encoding="utf-8")

    expected_from_script = {
        eid
        for eid in _QUOTED_ENTITY_ID_RE.findall(capture_src)
        if not eid.startswith(_KRAUT_DYNAMIC_PREFIXES)
    }
    assert expected_from_script, "Expected to extract demo entity IDs from capture_screenshots.py"
    missing = sorted(expected_from_script - declared)
    assert not missing, f"Entities expected by capture_screenshots.py missing from YAML: {missing}"

    for image_name in _DEMO_IMAGE_NAMES:
        img_path = DEMO_CONFIG_DIR / image_name
        assert img_path.is_file() and not img_path.is_symlink(), f"Missing demo image: {img_path}"
        with Image.open(img_path) as img:
            assert img.format == "JPEG"
            assert img.size[0] > 0 and img.size[1] > 0
            img.verify()


def test_demo_psychrometrics_sync_with_recorder_curves_and_ai_fixture() -> None:
    """Verify demo sensor initials match psychrometrics, 24h recorder curves, and AI fixture."""
    cfg = _load_demo_config()
    vals = _input_number_initials(cfg)

    tent1_env, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=(
                SensorSample(
                    "sensor.tent_1_temperature",
                    vals["tent_1_temp_sim"],
                    SensorPlacement.CANOPY,
                    True,
                ),
                SensorSample(
                    "sensor.tent_1_lower_temperature",
                    vals["tent_1_lower_temp_sim"],
                    SensorPlacement.LOWER,
                    True,
                ),
            ),
            humidity_samples=(
                SensorSample(
                    "sensor.tent_1_humidity", vals["tent_1_rh_sim"], SensorPlacement.CANOPY, True
                ),
                SensorSample(
                    "sensor.tent_1_lower_humidity",
                    vals["tent_1_lower_rh_sim"],
                    SensorPlacement.LOWER,
                    True,
                ),
            ),
            is_lights_on=True,
            ir_leaf_samples=(
                SensorSample(
                    "sensor.tent_1_leaf_temperature",
                    vals["tent_1_leaf_temp_sim"],
                    SensorPlacement.CANOPY,
                    True,
                ),
            ),
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    assert tent1_env.temperature_c is not None
    assert tent1_env.relative_humidity_pct is not None
    assert tent1_env.leaf_temperature_c is not None
    tent1_psy = compute_psychrometrics(
        tent1_env.temperature_c,
        tent1_env.relative_humidity_pct,
        leaf_temp_c=tent1_env.leaf_temperature_c,
    )
    tent2_psy = compute_psychrometrics(
        vals["tent_2_temp_sim"], vals["tent_2_rh_sim"], leaf_temp_c=vals["tent_2_temp_sim"]
    )
    lung_psy = compute_psychrometrics(vals["lung_room_temp_sim"], vals["lung_room_rh_sim"])

    assert lung_psy.absolute_humidity_g_m3 < tent1_psy.absolute_humidity_g_m3

    curves = ss_seeding._build_recorder_curves(49)
    assert curves["sensor.flower_tent_1_canopy_temperature"](48) == round(
        tent1_env.temperature_c, 1
    )
    assert curves["sensor.flower_tent_1_canopy_humidity"](48) == round(
        tent1_env.relative_humidity_pct, 1
    )
    assert curves["sensor.flower_tent_1_leaf_vpd"](48) == round(tent1_psy.leaf_vpd_kpa, 2)
    assert curves["sensor.drying_tent_60_60_canopy_temperature"](48) == vals["tent_2_temp_sim"]
    assert curves["sensor.drying_tent_60_60_canopy_humidity"](48) == vals["tent_2_rh_sim"]
    assert curves["sensor.drying_tent_60_60_leaf_vpd"](48) == round(tent2_psy.leaf_vpd_kpa, 2)
    assert curves["sensor.grow_room_temperature"](48) == vals["lung_room_temp_sim"]
    assert curves["sensor.grow_room_humidity"](48) == vals["lung_room_rh_sim"]
    assert curves["sensor.grow_room_air_vpd"](48) == round(lung_psy.air_vpd_kpa, 2)

    ai_text = DEMO_AI_TASK_PATH.read_text(encoding="utf-8")
    expected_snippets = (
        f"{tent1_env.temperature_c:.1f} °C",
        f"{vals['tent_1_temp_sim']:.1f} °C",
        f"{vals['tent_1_lower_temp_sim']:.1f} °C",
        f"{vals['tent_1_leaf_temp_sim']:.1f} °C",
        f"{tent1_env.relative_humidity_pct:.1f}%",
        f"{tent1_psy.leaf_vpd_kpa:.2f} kPa",
        f"{tent1_psy.leaf_dew_point_spread_c:.1f} °C",
        f"{int(vals['tent_1_ppfd_sim'])} µmol/m²/s",
        f"{int(vals['tent_1_co2_sim'])} ppm",
        f"{vals['lung_room_temp_sim']:.1f} °C / {vals['lung_room_rh_sim']:.1f}% RH",
        f"{vals['tent_2_temp_sim']:.1f} °C / {vals['tent_2_rh_sim']:.1f}% RH",
        f"{vals['jar_2_rh_sim']:.1f}% RH",
    )
    for snippet in expected_snippets:
        assert snippet in ai_text, f"AI demo fixture out of sync with YAML value {snippet!r}"


async def test_demo_config_loads_cleanly_in_ha_without_warnings(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Boot demo helpers and templates in HA 2026.12 with zero warnings and safe actuator edges."""
    # Isolate config_dir in tmp_path so template setup never writes blueprints into tests/.
    hass.config.config_dir = str(tmp_path)
    cfg = _load_demo_config()
    await async_process_ha_core_config(hass, cast(dict[str, object], cfg["homeassistant"]))
    assert ("homeassistant", "country_not_configured") not in ir.async_get(hass).issues

    await template_config.async_validate_config(hass, {"template": cfg["template"]})

    with caplog.at_level(logging.WARNING):
        for domain in ("input_number", "input_boolean", "template"):
            assert await async_setup_component(hass, domain, {domain: cfg[domain]})
        await hass.async_block_till_done()

    sensor_or_template_warnings = [
        rec.getMessage()
        for rec in caplog.records
        if rec.levelno >= logging.WARNING
        and rec.name.startswith(
            ("homeassistant.components.sensor", "homeassistant.components.template")
        )
    ]
    assert not sensor_or_template_warnings, (
        f"Unexpected HA sensor/template warnings: {sensor_or_template_warnings}"
    )

    ppfd_state = hass.states.get("sensor.tent_1_ppfd")
    assert ppfd_state is not None and ppfd_state.state == "900.0"
    assert ppfd_state.attributes.get("device_class") is None
    assert ppfd_state.attributes.get("unit_of_measurement") == "µmol/m²/s"

    ec_state = hass.states.get("sensor.tent_1_reservoir_ec")
    assert ec_state is not None and ec_state.state == "1.8"
    assert ec_state.attributes.get("device_class") == "conductivity"
    assert ec_state.attributes.get("unit_of_measurement") == "mS/cm"

    # Low brightness clamps to >= 1% (never rounds down to 0 while ON), and brightness=0
    # turns the light OFF while preserving the saved dim level for a subsequent plain turn_on.
    await hass.services.async_call(
        "light", "turn_on", {"entity_id": "light.grow_light", "brightness": 1}, blocking=True
    )
    await hass.async_block_till_done()
    low_light = hass.states.get("light.grow_light")
    assert low_light is not None and low_light.state == "on"
    assert int(low_light.attributes["brightness"]) >= 1

    await hass.services.async_call(
        "light", "turn_on", {"entity_id": "light.grow_light", "brightness": 128}, blocking=True
    )
    await hass.async_block_till_done()
    await hass.services.async_call(
        "light", "turn_on", {"entity_id": "light.grow_light", "brightness": 0}, blocking=True
    )
    await hass.async_block_till_done()
    off_light = hass.states.get("light.grow_light")
    assert off_light is not None and off_light.state == "off"

    await hass.services.async_call(
        "light", "turn_on", {"entity_id": "light.grow_light"}, blocking=True
    )
    await hass.async_block_till_done()
    resumed_light = hass.states.get("light.grow_light")
    assert resumed_light is not None and resumed_light.state == "on"
    assert int(resumed_light.attributes["brightness"]) == 127

    # Every template fan preserves its last non-zero percentage when set_percentage=0 turns it OFF.
    for fan_eid in (
        "fan.exhaust_fan",
        "fan.circulation_fan",
        "fan.tent_2_exhaust_fan",
        "fan.room_ventilation",
    ):
        await hass.services.async_call(
            "fan", "set_percentage", {"entity_id": fan_eid, "percentage": 75}, blocking=True
        )
        await hass.async_block_till_done()
        await hass.services.async_call(
            "fan", "set_percentage", {"entity_id": fan_eid, "percentage": 0}, blocking=True
        )
        await hass.async_block_till_done()
        off_fan = hass.states.get(fan_eid)
        assert off_fan is not None and off_fan.state == "off"
        assert float(off_fan.attributes["percentage"]) == 0.0

        await hass.services.async_call("fan", "turn_on", {"entity_id": fan_eid}, blocking=True)
        await hass.async_block_till_done()
        resumed_fan = hass.states.get(fan_eid)
        assert resumed_fan is not None and resumed_fan.state == "on"
        assert float(resumed_fan.attributes["percentage"]) == 75.0
