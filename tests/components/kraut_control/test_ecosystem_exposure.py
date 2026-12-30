"""Bridge exposure and safety metadata audit across all KrautControl platforms."""

from __future__ import annotations

from types import MappingProxyType
from typing import Final

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.binary_sensor import BinarySensorDeviceClass
from homeassistant.components.climate import HVACMode
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import (
    PERCENTAGE,
    EntityCategory,
    UnitOfConductivity,
    UnitOfPressure,
    UnitOfRatio,
    UnitOfTemperature,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.button import (
    BUTTON_DESCRIPTIONS,
    IRRIGATION_BUTTON_DESCRIPTIONS,
)
from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_FIRE_DETECTORS,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.select import SELECT_DESCRIPTIONS

from ._helpers import async_noop_service, make_growbox_entry

_FROZEN_NOW: Final = "2026-12-09T12:00:00+00:00"

# Expected native bridge mapping metadata (device_class, unit) for primary climate sensors.
_EXPECTED_CLIMATE_SENSOR_METADATA: Final[dict[str, tuple[str, str | None]]] = {
    "canopy_temperature": (SensorDeviceClass.TEMPERATURE, UnitOfTemperature.CELSIUS),
    "canopy_humidity": (SensorDeviceClass.HUMIDITY, PERCENTAGE),
    "canopy_co2": (SensorDeviceClass.CO2, UnitOfRatio.PARTS_PER_MILLION),
    "leaf_vpd": (SensorDeviceClass.PRESSURE, UnitOfPressure.KPA),
    "lung_room_temperature": (SensorDeviceClass.TEMPERATURE, UnitOfTemperature.CELSIUS),
    "lung_room_humidity": (SensorDeviceClass.HUMIDITY, PERCENTAGE),
    "curing_jar_temperature": (SensorDeviceClass.TEMPERATURE, UnitOfTemperature.CELSIUS),
    "curing_jar_humidity": (SensorDeviceClass.HUMIDITY, PERCENTAGE),
    "soil_moisture": (SensorDeviceClass.MOISTURE, PERCENTAGE),
    "reservoir_ec": (SensorDeviceClass.CONDUCTIVITY, UnitOfConductivity.MILLISIEMENS_PER_CM),
    "reservoir_ph": (SensorDeviceClass.PH, None),
    "reservoir_water_temperature": (SensorDeviceClass.TEMPERATURE, UnitOfTemperature.CELSIUS),
}


async def _setup_full_reference_growbox(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> str:
    """Load a full-capability growbox spanning all 8 KrautControl entity platforms."""
    freezer.move_to(_FROZEN_NOW)

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("valve", ("open_valve", "close_valve")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, async_noop_service)

    hass.states.async_set("sensor.eco_tent_t", "24.2")
    hass.states.async_set("sensor.eco_tent_h", "52.0")
    hass.states.async_set("sensor.eco_co2", "620")
    hass.states.async_set("sensor.eco_power", "210.0")
    hass.states.async_set("binary_sensor.eco_fire", "off")
    hass.states.async_set("binary_sensor.eco_room_fire", "off")
    hass.states.async_set("binary_sensor.eco_door", "off")
    hass.states.async_set("binary_sensor.eco_leak", "off")
    hass.states.async_set("binary_sensor.eco_res_empty", "off")
    hass.states.async_set("camera.eco_tent", "idle")
    hass.states.async_set(
        "light.eco_led",
        "on",
        {"brightness": 220, "supported_color_modes": ["brightness"]},
    )
    hass.states.async_set("fan.eco_exhaust", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("fan.eco_circ", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("fan.eco_room_vent", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set("sensor.eco_room_t", "21.0")
    hass.states.async_set("sensor.eco_room_h", "48.0")
    hass.states.async_set("valve.eco_pot1", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.eco_vwc", "49.0")
    hass.states.async_set("sensor.eco_ec", "1.45")
    hass.states.async_set("sensor.eco_ph", "6.10")
    hass.states.async_set("sensor.eco_water_t", "20.2")
    hass.states.async_set("sensor.eco_jar_rh", "60.5")
    hass.states.async_set("sensor.eco_jar_t", "19.5")

    entry = make_growbox_entry(
        entry_id="01KRAUTECOSYSTEMAUDIT0001",
        unique_id="ecosystem_audit_tent",
        name="Audit Growbox",
        temp_sensors=("sensor.eco_tent_t",),
        humidity_sensors=("sensor.eco_tent_h",),
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=14,
        grow_light="light.eco_led",
        lights_on_time="06:00:00",
        exhaust_fan="fan.eco_exhaust",
        circulation_fans=("fan.eco_circ",),
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={
            CONF_CO2_SENSOR: "sensor.eco_co2",
            CONF_POWER_SENSOR: "sensor.eco_power",
            CONF_FIRE_DETECTORS: ["binary_sensor.eco_fire"],
            CONF_TENT_DOOR_SENSOR: "binary_sensor.eco_door",
            CONF_LEAK_SENSOR: "binary_sensor.eco_leak",
            CONF_TENT_CAMERAS: ["camera.eco_tent"],
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTECOSUBLUNG00000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Lung Room",
                "unique_id": "eco_lung_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Lung Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.eco_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.eco_room_h"],
                        CONF_ROOM_VENTILATION_ENTITY: "fan.eco_room_vent",
                        CONF_ROOM_FIRE_DETECTORS: ["binary_sensor.eco_room_fire"],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                        CONF_STANDBY_RELEASE_POLICY: "release_only",
                        CONF_STANDBY_BASELINE_PRESET: "low",
                    }
                ),
            },
            {
                "subentry_id": "01KRAUTECOSUBIRR000000001",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Main Bed",
                "unique_id": "eco_irr_zone",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Main Bed",
                        CONF_IRRIGATION_ACTUATOR: "valve.eco_pot1",
                        CONF_SUBSTRATE_TYPE: "coco_rockwool",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.eco_vwc",
                        CONF_EC_SENSOR: "sensor.eco_ec",
                        CONF_PH_SENSOR: "sensor.eco_ph",
                        CONF_WATER_TEMP_SENSOR: "sensor.eco_water_t",
                        CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.eco_res_empty",
                        CONF_INTERVAL_HOURS: 24,
                        CONF_PULSE_SECONDS: 12,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                        CONF_DAILY_MAX_SECONDS: 180,
                    }
                ),
            },
            {
                "subentry_id": "01KRAUTECOSUBJAR000000001",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Cure Jar 1",
                "unique_id": "eco_cure_jar",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Cure Jar 1",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.eco_jar_rh",
                        CONF_CONTAINER_TEMP_SENSOR: "sensor.eco_jar_t",
                        CONF_BURP_ALERT_RH_PCT: 64.0,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return str(entry.entry_id)


async def test_ecosystem_bridge_exposure_safety_and_metadata_invariants(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Audit all 8 platforms for safe HomeKit / Google / Alexa / Matter bridge semantics."""
    entry_id = await _setup_full_reference_growbox(hass, freezer)
    ent_reg = er.async_get(hass)
    entries = er.async_entries_for_config_entry(ent_reg, entry_id)

    by_domain: dict[str, list[er.RegistryEntry]] = {}
    for item in entries:
        by_domain.setdefault(item.domain, []).append(item)

    # Confirm all 8 platforms produced entities on the full reference growbox.
    assert set(by_domain) == {
        "binary_sensor",
        "button",
        "calendar",
        "climate",
        "number",
        "select",
        "sensor",
        "switch",
    }

    # 1. Admin-required safety recovery buttons MUST carry EntityCategory.CONFIG + require_admin.
    admin_button_keys = {desc.key for desc in BUTTON_DESCRIPTIONS if desc.require_admin} | {
        desc.key for desc in IRRIGATION_BUTTON_DESCRIPTIONS if desc.require_admin
    }
    assert admin_button_keys == {"acknowledge_fire_shutdown", "reset_irrigation_lockout"}
    for button_entry in by_domain["button"]:
        if button_entry.translation_key in admin_button_keys:
            assert button_entry.entity_category is EntityCategory.CONFIG, (
                f"Admin button {button_entry.entity_id} must be EntityCategory.CONFIG"
            )

    # 2. Every number.* and switch.* entity MUST carry EntityCategory.CONFIG.
    assert by_domain["number"]
    for number_entry in by_domain["number"]:
        assert number_entry.entity_category is EntityCategory.CONFIG, (
            f"Tuning number {number_entry.entity_id} must be EntityCategory.CONFIG"
        )
    assert by_domain["switch"]
    for switch_entry in by_domain["switch"]:
        assert switch_entry.entity_category is EntityCategory.CONFIG, (
            f"Tuning switch {switch_entry.entity_id} must be EntityCategory.CONFIG"
        )

    # 3. CONFIG select entities carry EntityCategory.CONFIG; primary selects stay primary.
    config_select_keys = {desc.key for desc in SELECT_DESCRIPTIONS}
    for select_entry in by_domain["select"]:
        if select_entry.translation_key in config_select_keys:
            assert select_entry.entity_category is EntityCategory.CONFIG
        else:
            assert select_entry.translation_key in {"operating_mode", "growth_phase"}
            assert select_entry.entity_category is None

    # 4. Primary climate sensors expose bridge-native device_class and unit_of_measurement.
    sensors_by_key = {item.translation_key: item for item in by_domain["sensor"]}
    for key, (expected_dc, expected_unit) in _EXPECTED_CLIMATE_SENSOR_METADATA.items():
        sensor_entry = sensors_by_key.get(key)
        assert sensor_entry is not None, f"Expected sensor {key!r} on full reference growbox"
        assert sensor_entry.original_device_class == expected_dc, (
            f"Sensor {key!r} device_class={sensor_entry.original_device_class!r}, "
            f"expected {expected_dc!r}"
        )
        assert sensor_entry.unit_of_measurement == expected_unit, (
            f"Sensor {key!r} unit={sensor_entry.unit_of_measurement!r}, expected {expected_unit!r}"
        )

    # 5. Primary climate.* entity exposes bounded temperature range and AUTO/OFF modes only.
    assert len(by_domain["climate"]) == 1
    climate_entry = by_domain["climate"][0]
    assert climate_entry.entity_category is None
    climate_state = hass.states.get(climate_entry.entity_id)
    assert climate_state is not None
    attrs = climate_state.attributes
    assert set(attrs["hvac_modes"]) == {HVACMode.AUTO, HVACMode.OFF}
    assert 10.0 <= float(attrs["min_temp"]) <= 15.0
    assert 30.0 <= float(attrs["max_temp"]) <= 38.0
    assert float(attrs["current_temperature"]) == 24.2
    assert float(attrs["current_humidity"]) == 52.0

    # 6. Safety binary sensors carry BinarySensorDeviceClass.SAFETY and stay primary alerts.
    binary_by_key = {item.translation_key: item for item in by_domain["binary_sensor"]}
    for safety_key in ("fire_shutdown", "lung_room_fire_shutdown"):
        safety_entry = binary_by_key.get(safety_key)
        assert safety_entry is not None, f"Expected safety binary sensor {safety_key!r}"
        assert safety_entry.original_device_class == BinarySensorDeviceClass.SAFETY
        assert safety_entry.entity_category is None

    # 7. Calendar entity is strictly read-only (no write features exposed to voice/bridges).
    assert len(by_domain["calendar"]) == 1
    cal_state = hass.states.get(by_domain["calendar"][0].entity_id)
    assert cal_state is not None
    assert cal_state.attributes.get("supported_features", 0) == 0
