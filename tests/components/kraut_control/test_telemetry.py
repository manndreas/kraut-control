"""Focused unit tests for stateless Home Assistant telemetry readers."""

from __future__ import annotations

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN, UnitOfTemperature
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.coercion import opt_str, safe_enum
from custom_components.kraut_control.const import (
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
)
from custom_components.kraut_control.engine import GrowthPhase
from custom_components.kraut_control.telemetry import (
    convert_to_celsius,
    is_binary_unavailable,
    read_binary,
    read_binary_with_since,
    read_numeric,
    read_outdoor_zone,
    read_ppfd_or_lux,
    read_sensor_list,
    read_standalone_power_watts_optional,
    read_temperature_c,
)


def test_opt_str_safe_enum_and_temperature_conversion() -> None:
    """Verify string normalization, enum fallback, and F/K -> C unit conversions."""
    assert opt_str("  sensor.a  ") == "sensor.a"
    assert opt_str("   ") is None
    assert opt_str(123) is None

    assert safe_enum(GrowthPhase, "early_flower", GrowthPhase.SEEDLING) is GrowthPhase.EARLY_FLOWER
    assert safe_enum(GrowthPhase, "invalid_phase", GrowthPhase.SEEDLING) is GrowthPhase.SEEDLING
    assert safe_enum(GrowthPhase, None, GrowthPhase.SEEDLING) is GrowthPhase.SEEDLING

    assert convert_to_celsius(77.0, UnitOfTemperature.FAHRENHEIT) == 25.0
    assert convert_to_celsius(298.15, UnitOfTemperature.KELVIN) == 25.0
    assert convert_to_celsius(24.0, UnitOfTemperature.CELSIUS) == 24.0


def test_numeric_binary_ppfd_power_and_outdoor_readers(hass: HomeAssistant) -> None:
    """Verify edge cases across numeric, binary, lux/PPFD, power-unit, and outdoor readers."""
    hass.states.async_set("sensor.bad_num", "not_a_number")
    hass.states.async_set("sensor.nan_num", "nan")
    hass.states.async_set("sensor.unavail_num", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.ok_temp_k", "298.15", {"unit_of_measurement": "K"})
    hass.states.async_set(
        "sensor.lux", "20000", {"device_class": "illuminance", "unit_of_measurement": "lx"}
    )
    hass.states.async_set("sensor.ppfd_direct", "650", {"unit_of_measurement": "µmol/m²/s"})
    hass.states.async_set("sensor.pwr_kw", "0.25", {"unit_of_measurement": "kW"})
    hass.states.async_set("sensor.pwr_mw", "500", {"unit_of_measurement": "mW"})
    hass.states.async_set("sensor.pwr_neg", "-5", {"unit_of_measurement": "W"})
    hass.states.async_set("binary_sensor.door_on", "on")
    hass.states.async_set("binary_sensor.door_off", "off")
    hass.states.async_set("binary_sensor.door_unknown", STATE_UNKNOWN)
    hass.states.async_set("sensor.out_rh", "48.5", {"device_class": "humidity"})
    hass.states.async_set("sensor.out_temp", "12.0", {"device_class": "temperature"})
    hass.states.async_set("input_text.unsupported", "hello")

    assert read_numeric(hass, None) is None
    assert read_numeric(hass, "sensor.missing") is None
    assert read_numeric(hass, "sensor.bad_num") is None
    assert read_numeric(hass, "sensor.nan_num") is None
    assert read_numeric(hass, "sensor.unavail_num") is None
    assert read_temperature_c(hass, "sensor.ok_temp_k") == 25.0
    assert read_temperature_c(hass, None) is None

    assert read_ppfd_or_lux(hass, None, {}) is None
    assert read_ppfd_or_lux(hass, "sensor.lux", {CONF_LUX_TO_PPFD_FACTOR: 0.015}) == 300.0
    assert read_ppfd_or_lux(hass, "sensor.ppfd_direct", {}) == 650.0

    assert read_binary(hass, None) is False
    assert read_binary(hass, "binary_sensor.door_on") is True
    assert read_binary(hass, "binary_sensor.door_off") is False
    assert is_binary_unavailable(hass, None) is False
    assert is_binary_unavailable(hass, "binary_sensor.door_unknown") is True
    assert is_binary_unavailable(hass, "binary_sensor.door_off") is False
    assert read_binary_with_since(hass, None) == (False, None)
    assert read_binary_with_since(hass, "binary_sensor.door_off") == (False, None)
    is_on, since = read_binary_with_since(hass, "binary_sensor.door_on")
    assert is_on is True and since is not None

    # Non-string / empty entries in sensor lists are skipped cleanly
    samples = read_sensor_list(hass, ["sensor.ok_temp_k", "", 42], is_temperature=True)
    assert len(samples) == 1 and samples[0].value == 25.0

    assert read_standalone_power_watts_optional(hass, {}, {}) is None
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_kw"}, {})
        == 250.0
    )
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_mw"}, {}) == 0.5
    )
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_neg"}, {})
        is None
    )

    out_rh = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.out_rh"})
    assert out_rh is not None and out_rh.relative_humidity_pct == 48.5
    out_temp = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.out_temp"})
    assert out_temp is not None and out_temp.temperature_c == 12.0
    assert read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "input_text.unsupported"}) is None


def test_r4_telemetry_canopy_placement_and_non_finite_lux_factor(hass: HomeAssistant) -> None:
    """R4-09: leading blank sensor keeps CANOPY placement and NaN lux factor stays safe."""
    from custom_components.kraut_control.engine import SensorPlacement

    hass.states.async_set("sensor.canopy_t", "24.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.lower_t", "22.0", {"unit_of_measurement": "°C"})
    samples = read_sensor_list(
        hass, ["", "  sensor.canopy_t  ", "sensor.lower_t"], is_temperature=True
    )
    assert len(samples) == 2
    assert samples[0].sensor_id == "sensor.canopy_t"
    assert samples[0].placement is SensorPlacement.CANOPY
    assert samples[1].placement is SensorPlacement.LOWER

    hass.states.async_set(
        "sensor.lux_nan", "20000", {"device_class": "illuminance", "unit_of_measurement": "lx"}
    )
    ppfd = read_ppfd_or_lux(hass, "sensor.lux_nan", {CONF_LUX_TO_PPFD_FACTOR: float("nan")})
    assert ppfd is not None and ppfd > 0.0


def test_cg13_sensor_staleness_detection(hass: HomeAssistant) -> None:
    """CG-13: states without updates past staleness timeout are marked stale."""
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace

    from custom_components.kraut_control.telemetry import is_state_stale

    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    assert is_state_stale(None, now_utc=now) is False
    assert is_state_stale(SimpleNamespace(last_reported=now), now_utc=None) is False  # type: ignore[arg-type]
    assert (
        is_state_stale(
            SimpleNamespace(last_reported=now - timedelta(hours=2)),  # type: ignore[arg-type]
            now_utc=now,
            max_staleness_seconds=0.0,
        )
        is False
    )
    assert (
        is_state_stale(
            SimpleNamespace(last_reported=None, last_updated=None),  # type: ignore[arg-type]
            now_utc=now,
        )
        is False
    )
    assert (
        is_state_stale(
            SimpleNamespace(last_reported=datetime(2026, 12, 10, 10, 0)),  # type: ignore[arg-type]
            now_utc=now,
        )
        is False
    )
    assert (
        is_state_stale(
            SimpleNamespace(last_reported=None, last_updated=now - timedelta(minutes=61)),  # type: ignore[arg-type]
            now_utc=now,
        )
        is True
    )

    hass.states.async_set("sensor.fresh_t", "24.0", {"unit_of_measurement": "°C"})
    fresh_state = hass.states.get("sensor.fresh_t")
    assert fresh_state is not None
    reported = getattr(fresh_state, "last_reported", fresh_state.last_updated)

    # Fresh at +59 min, stale at +61 min
    fresh_samples = read_sensor_list(
        hass,
        ["sensor.fresh_t"],
        is_temperature=True,
        now_utc=reported + timedelta(minutes=59),
    )
    assert fresh_samples[0].is_available is True
    assert fresh_samples[0].is_stale is False
    assert fresh_samples[0].value == 24.0

    stale_samples = read_sensor_list(
        hass,
        ["sensor.fresh_t"],
        is_temperature=True,
        now_utc=reported + timedelta(minutes=61),
    )
    assert stale_samples[0].is_available is False
    assert stale_samples[0].is_stale is True
    assert stale_samples[0].value is None


async def test_optional_probe_staleness_guards_co2_ppfd_outdoor_and_curing_jars(
    hass: HomeAssistant,
) -> None:
    """Stale CO2, PPFD, outdoor weather/sensors, and BLE curing jars return None."""
    from datetime import timedelta
    from types import MappingProxyType

    from homeassistant.config_entries import ConfigSubentry

    from custom_components.kraut_control.const import (
        CONF_CO2_SENSOR,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_CONTAINER_TEMP_SENSOR,
        CONF_HUMIDITY_SENSORS,
        CONF_OUTDOOR_HUMIDITY_SENSOR,
        CONF_OUTDOOR_WEATHER_ENTITY,
        CONF_PPFD_SENSOR,
        CONF_TEMP_SENSORS,
        DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
        DEFAULT_OUTDOOR_STALENESS_SECONDS,
        DEFAULT_SENSOR_STALENESS_SECONDS,
        SUBENTRY_TYPE_CURING_CONTAINER,
    )
    from custom_components.kraut_control.telemetry import (
        read_curing_containers,
        read_growbox_zone,
    )

    hass.states.async_set("sensor.st_temp", "24.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.st_rh", "55.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.st_co2", "900")
    hass.states.async_set("sensor.st_ppfd", "650")
    hass.states.async_set("weather.st_out", "sunny", {"temperature": 18.0, "humidity": 50.0})
    hass.states.async_set("sensor.st_out_t", "19.0", {"unit_of_measurement": "°C"})
    hass.states.async_set(
        "sensor.st_out_rh", "48.0", {"device_class": "humidity", "unit_of_measurement": "%"}
    )
    hass.states.async_set("sensor.st_jar_rh", "62.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.st_jar_t", "20.0", {"unit_of_measurement": "°C"})

    ref_state = hass.states.get("sensor.st_co2")
    assert ref_state is not None
    reported = getattr(ref_state, "last_reported", ref_state.last_updated)

    # Fresh readings within threshold succeed.
    fresh_now = reported + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS - 60)
    gb_fresh, _, _ = read_growbox_zone(
        hass,
        data={CONF_TEMP_SENSORS: ["sensor.st_temp"], CONF_HUMIDITY_SENSORS: ["sensor.st_rh"]},
        options={CONF_CO2_SENSOR: "sensor.st_co2", CONF_PPFD_SENSOR: "sensor.st_ppfd"},
        is_lights_on=True,
        minutes_into_period=30.0,
        now_utc=fresh_now,
    )
    assert gb_fresh.co2_ppm == 900.0
    assert gb_fresh.ppfd_umol == 650.0

    # Stale CO2 & PPFD past 1h return None.
    stale_tent_now = reported + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 60)
    gb_stale, _, _ = read_growbox_zone(
        hass,
        data={CONF_TEMP_SENSORS: ["sensor.st_temp"], CONF_HUMIDITY_SENSORS: ["sensor.st_rh"]},
        options={CONF_CO2_SENSOR: "sensor.st_co2", CONF_PPFD_SENSOR: "sensor.st_ppfd"},
        is_lights_on=True,
        minutes_into_period=30.0,
        now_utc=stale_tent_now,
    )
    assert gb_stale.co2_ppm is None
    assert gb_stale.ppfd_umol is None

    # Curing jar BLE hygrometers: fresh within 2h, None past 2h.
    jar_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        unique_id="jar_stale_test",
        title="Jar A",
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "Jar A",
                CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.st_jar_rh",
                CONF_CONTAINER_TEMP_SENSOR: "sensor.st_jar_t",
            }
        ),
    )
    jar_fresh = read_curing_containers(
        hass,
        (jar_sub,),
        now_utc=reported + timedelta(seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS - 60),
    )
    assert jar_fresh[0].humidity_pct == 62.0
    assert jar_fresh[0].temperature_c == 20.0

    jar_stale = read_curing_containers(
        hass,
        (jar_sub,),
        now_utc=reported + timedelta(seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS + 60),
    )
    assert jar_stale[0].humidity_pct is None
    assert jar_stale[0].temperature_c is None

    # Outdoor weather.* & sensor.*: fresh within 3h, None past 3h.
    out_fresh_now = reported + timedelta(seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS - 60)
    out_stale_now = reported + timedelta(seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS + 60)
    assert (
        read_outdoor_zone(
            hass,
            {CONF_OUTDOOR_WEATHER_ENTITY: "weather.st_out"},
            now_utc=out_fresh_now,
        )
        is not None
    )
    assert (
        read_outdoor_zone(
            hass,
            {CONF_OUTDOOR_WEATHER_ENTITY: "weather.st_out"},
            now_utc=out_stale_now,
        )
        is None
    )
    assert (
        read_outdoor_zone(
            hass,
            {
                CONF_OUTDOOR_WEATHER_ENTITY: "sensor.st_out_t",
                CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.st_out_rh",
            },
            now_utc=out_stale_now,
        )
        is None
    )
