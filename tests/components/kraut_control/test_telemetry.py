"""Focused unit tests for stateless Home Assistant telemetry readers."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta, timezone, tzinfo
from enum import Enum
from types import MappingProxyType

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN, UnitOfTemperature
from homeassistant.core import HomeAssistant, State
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM

from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_FUSION_STRATEGY,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WINDOW_SENSORS,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_OUTDOOR_STALENESS_SECONDS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    FusionStrategy,
    SensorPlacement,
    ZoneKind,
)
from custom_components.kraut_control.telemetry import (
    convert_to_celsius,
    fuse_growbox_raw_inputs,
    fuse_lung_room_raw_inputs,
    is_state_stale,
    read_binary,
    read_binary_with_since,
    read_curing_containers,
    read_growbox_raw_inputs,
    read_lung_room_raw_inputs,
    read_numeric,
    read_outdoor_zone,
    read_ppfd_or_lux,
    read_sensor_list,
    read_standalone_power_watts_optional,
    read_temperature_c,
    resolve_sensor_placement,
)

_UNSET = object()


class _LegacyStrEnum(str, Enum):  # noqa: UP042
    """Legacy (str, Enum) whose str() returns 'Cls.MEMBER' instead of its value."""

    FAHRENHEIT = "°F"


class _NullOffsetTz(tzinfo):
    """Minimal tzinfo returning None from utcoffset(), which Python treats as naive."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return None


class _PowerAdapterStub:
    """Minimal adapter stub exposing ``power_sensor_entity_id``."""

    def __init__(self, power_sensor_entity_id: str | None) -> None:
        self._power_sensor_entity_id = power_sensor_entity_id

    @property
    def power_sensor_entity_id(self) -> str | None:
        return self._power_sensor_entity_id


def _make_state(
    entity_id: str = "sensor.probe",
    state: str = "24.0",
    *,
    last_changed: object = _UNSET,
    last_reported: object = _UNSET,
    last_updated: object = _UNSET,
) -> State:
    """Build a real HA State while permitting arbitrary timestamp attributes for edge cases."""
    obj = State(entity_id, state)
    if last_changed is not _UNSET:
        object.__setattr__(obj, "last_changed", last_changed)
    if last_reported is not _UNSET:
        object.__setattr__(obj, "last_reported", last_reported)
    if last_updated is not _UNSET:
        object.__setattr__(obj, "last_updated", last_updated)
    return obj


def _set_state_timestamps(
    hass: HomeAssistant,
    entity_id: str,
    *,
    last_changed: object = _UNSET,
    last_reported: object = _UNSET,
    last_updated: object = _UNSET,
) -> None:
    """Attach deterministic timestamps to an existing state without mutating HA internals."""
    state = hass.states.get(entity_id)
    assert state is not None
    if last_changed is not _UNSET:
        object.__setattr__(state, "last_changed", last_changed)
    if last_reported is not _UNSET:
        object.__setattr__(state, "last_reported", last_reported)
    if last_updated is not _UNSET:
        object.__setattr__(state, "last_updated", last_updated)


def _assert_positive_zero(value: float | None) -> None:
    assert value == 0.0
    assert math.copysign(1.0, value) == 1.0


def test_convert_to_celsius_units_rounding_and_non_finite() -> None:
    """Verify F/K/C conversions, 3-decimal rounding, -0.0 canonicalization, and non-finite inputs."""
    assert convert_to_celsius(77.0, UnitOfTemperature.FAHRENHEIT) == 25.0
    assert convert_to_celsius(77.0, "  f  ") == 25.0
    assert convert_to_celsius(77.0, _LegacyStrEnum.FAHRENHEIT) == 25.0
    assert convert_to_celsius(70.0, UnitOfTemperature.FAHRENHEIT) == 21.111
    assert convert_to_celsius(32.0, UnitOfTemperature.FAHRENHEIT) == 0.0

    assert convert_to_celsius(298.15, UnitOfTemperature.KELVIN) == 25.0
    assert convert_to_celsius(298.15, " °K ") == 25.0
    assert convert_to_celsius(273.15, UnitOfTemperature.KELVIN) == 0.0

    assert convert_to_celsius(24.0, UnitOfTemperature.CELSIUS) == 24.0
    assert convert_to_celsius(24.0, None) == 24.0
    assert convert_to_celsius(24.0, 123) == 24.0

    # Canonicalize -0.0 to +0.0 across °C, °F, and K conversions.
    for raw_val, unit in (
        (-0.0, UnitOfTemperature.CELSIUS),
        (31.9999, UnitOfTemperature.FAHRENHEIT),
        (273.14999, UnitOfTemperature.KELVIN),
    ):
        _assert_positive_zero(convert_to_celsius(raw_val, unit))

    assert math.isnan(convert_to_celsius(float("nan"), UnitOfTemperature.FAHRENHEIT))
    assert convert_to_celsius(float("inf"), UnitOfTemperature.KELVIN) == float("inf")
    assert convert_to_celsius(float("-inf"), UnitOfTemperature.CELSIUS) == float("-inf")


def test_read_numeric_and_temperature_c_bounds_and_staleness(hass: HomeAssistant) -> None:
    """Verify numeric parsing, plausibility bounds, unit conversion, and staleness cutoffs."""
    base_utc = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    hass.states.async_set("sensor.bad_num", "not_a_number")
    hass.states.async_set("sensor.nan_num", "nan")
    hass.states.async_set("sensor.inf_num", "inf")
    hass.states.async_set("sensor.neg_inf_num", "-inf")
    hass.states.async_set("sensor.neg_zero", "-0.0")
    hass.states.async_set("sensor.unavail_num", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.unknown_num", STATE_UNKNOWN)
    hass.states.async_set("sensor.ok_temp_k", "298.15", {"unit_of_measurement": "K"})
    hass.states.async_set("sensor.ok_temp_f", "77.0", {"unit_of_measurement": "°F"})
    hass.states.async_set("sensor.temp_neg_zero", "-0.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.temp_zero_k", "0", {"unit_of_measurement": "K"})
    hass.states.async_set("sensor.temp_ds18b20_err", "85.0", {"unit_of_measurement": "°C"})
    hass.states.async_set(
        "sensor.temp_min_edge", str(MIN_VALID_TEMP_C), {"unit_of_measurement": "°C"}
    )
    hass.states.async_set(
        "sensor.temp_max_edge", str(MAX_VALID_TEMP_C), {"unit_of_measurement": "°C"}
    )
    hass.states.async_set(
        "sensor.temp_below_min", str(MIN_VALID_TEMP_C - 0.01), {"unit_of_measurement": "°C"}
    )
    hass.states.async_set(
        "sensor.temp_above_max", str(MAX_VALID_TEMP_C + 0.01), {"unit_of_measurement": "°C"}
    )
    _set_state_timestamps(hass, "sensor.ok_temp_k", last_reported=base_utc)

    assert read_numeric(hass, None) is None
    assert read_numeric(hass, "   ") is None
    assert read_numeric(hass, "sensor.missing") is None
    assert read_numeric(hass, "sensor.bad_num") is None
    assert read_numeric(hass, "sensor.nan_num") is None
    assert read_numeric(hass, "sensor.inf_num") is None
    assert read_numeric(hass, "sensor.neg_inf_num") is None
    assert read_numeric(hass, "sensor.unavail_num") is None
    assert read_numeric(hass, "sensor.unknown_num") is None
    _assert_positive_zero(read_numeric(hass, "  sensor.neg_zero  "))

    assert read_temperature_c(hass, "sensor.ok_temp_k") == 25.0
    assert read_temperature_c(hass, "sensor.ok_temp_f") == 25.0
    _assert_positive_zero(read_temperature_c(hass, "sensor.temp_neg_zero"))
    assert read_temperature_c(hass, "sensor.temp_min_edge") == MIN_VALID_TEMP_C
    assert read_temperature_c(hass, "sensor.temp_max_edge") == MAX_VALID_TEMP_C
    assert read_temperature_c(hass, "sensor.temp_below_min") is None
    assert read_temperature_c(hass, "sensor.temp_above_max") is None
    assert read_temperature_c(hass, "sensor.temp_zero_k") is None
    assert read_temperature_c(hass, "sensor.temp_ds18b20_err") is None
    assert read_temperature_c(hass, None) is None

    # Staleness guard applies consistently to both read_numeric and read_temperature_c.
    fresh_now = base_utc + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS)
    stale_now = base_utc + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 1)
    assert read_numeric(hass, "sensor.ok_temp_k", now_utc=fresh_now) == 298.15
    assert read_numeric(hass, "sensor.ok_temp_k", now_utc=stale_now) is None
    assert read_temperature_c(hass, "sensor.ok_temp_k", now_utc=fresh_now) == 25.0
    assert read_temperature_c(hass, "sensor.ok_temp_k", now_utc=stale_now) is None


def test_read_ppfd_or_lux_conversion_factors_and_guards(hass: HomeAssistant) -> None:
    """Verify direct PPFD, lux conversion, factor clamping/fallbacks, darkness, and overflow."""
    base_utc = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    hass.states.async_set(
        "sensor.lux", "20000", {"device_class": "illuminance", "unit_of_measurement": "lx"}
    )
    hass.states.async_set("sensor.lux_class_only", "10000", {"device_class": "illuminance"})
    hass.states.async_set("sensor.lux_unit_only", "10000", {"unit_of_measurement": " LUX "})
    hass.states.async_set("sensor.lux_zero", "-0.0", {"unit_of_measurement": "lx"})
    hass.states.async_set("sensor.lux_neg", "-5", {"unit_of_measurement": "lx"})
    hass.states.async_set("sensor.lux_huge", "1e308", {"unit_of_measurement": "lx"})
    hass.states.async_set("sensor.ppfd_direct", "650", {"unit_of_measurement": "µmol/m²/s"})
    hass.states.async_set("sensor.ppfd_zero", "-0.0", {"unit_of_measurement": "µmol/m²/s"})
    hass.states.async_set("sensor.ppfd_neg", "-2.5", {"unit_of_measurement": "µmol/m²/s"})
    _set_state_timestamps(hass, "sensor.ppfd_direct", last_reported=base_utc)

    assert read_ppfd_or_lux(hass, None, {}) is None
    assert read_ppfd_or_lux(hass, "sensor.lux", {CONF_LUX_TO_PPFD_FACTOR: 0.015}) == 300.0
    assert read_ppfd_or_lux(hass, "sensor.lux_class_only", {CONF_LUX_TO_PPFD_FACTOR: 0.02}) == 200.0
    assert read_ppfd_or_lux(hass, "sensor.lux_unit_only", {CONF_LUX_TO_PPFD_FACTOR: 1e-6}) == 1.0

    expected_default_10k = round(10000.0 * DEFAULT_LUX_TO_PPFD_FACTOR, 2)
    for bad_factor in (-0.02, 0.0, float("nan"), float("inf"), float("-inf"), True, "bad", None):
        assert read_ppfd_or_lux(
            hass, "sensor.lux_unit_only", {CONF_LUX_TO_PPFD_FACTOR: bad_factor}
        ) == pytest.approx(expected_default_10k)

    _assert_positive_zero(read_ppfd_or_lux(hass, "sensor.lux_zero", {}))
    assert read_ppfd_or_lux(hass, "sensor.lux_neg", {}) is None
    assert read_ppfd_or_lux(hass, "sensor.lux_huge", {CONF_LUX_TO_PPFD_FACTOR: 1e10}) is None
    assert read_ppfd_or_lux(hass, "sensor.ppfd_direct", {}) == 650.0
    _assert_positive_zero(read_ppfd_or_lux(hass, "sensor.ppfd_zero", {}))
    assert read_ppfd_or_lux(hass, "sensor.ppfd_neg", {}) is None

    assert (
        read_ppfd_or_lux(
            hass,
            "sensor.ppfd_direct",
            {},
            now_utc=base_utc + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 1),
        )
        is None
    )


def test_read_binary_and_read_binary_with_since(hass: HomeAssistant) -> None:
    """Verify binary state normalization, UTC timestamp coercion, and overflow fallback."""
    naive_changed = datetime(2026, 12, 10, 9, 15)
    overflow_dt = datetime(1, 1, 1, 0, 0, tzinfo=timezone(timedelta(hours=2)))

    hass.states.async_set("binary_sensor.door_on", "on")
    hass.states.async_set("binary_sensor.door_naive", "on")
    hass.states.async_set("binary_sensor.door_overflow", "on")
    hass.states.async_set("binary_sensor.door_off", "off")
    hass.states.async_set("binary_sensor.door_unknown", STATE_UNKNOWN)
    hass.states.async_set("binary_sensor.door_unavail", STATE_UNAVAILABLE)
    _set_state_timestamps(hass, "binary_sensor.door_naive", last_changed=naive_changed)
    _set_state_timestamps(hass, "binary_sensor.door_overflow", last_changed=overflow_dt)

    assert read_binary(hass, None) is False
    assert read_binary(hass, "   ") is False
    assert read_binary(hass, "binary_sensor.missing") is False
    assert read_binary(hass, "binary_sensor.door_off") is False
    assert read_binary(hass, "binary_sensor.door_unknown") is False
    assert read_binary(hass, "binary_sensor.door_unavail") is False
    assert read_binary(hass, "  binary_sensor.door_on  ") is True
    assert read_binary(hass, "Binary_Sensor.Door_On") is True

    assert read_binary_with_since(hass, None) == (False, None)
    assert read_binary_with_since(hass, "   ") == (False, None)
    assert read_binary_with_since(hass, "binary_sensor.missing") == (False, None)
    assert read_binary_with_since(hass, "binary_sensor.door_off") == (False, None)
    assert read_binary_with_since(hass, "binary_sensor.door_unknown") == (False, None)

    is_on, since = read_binary_with_since(hass, "  binary_sensor.door_on  ")
    assert is_on is True and since is not None and since.tzinfo is UTC

    assert read_binary_with_since(hass, "binary_sensor.door_naive") == (
        True,
        datetime(2026, 12, 10, 9, 15, tzinfo=UTC),
    )
    assert read_binary_with_since(hass, "binary_sensor.door_overflow") == (True, None)


def test_standalone_power_units_and_adapter_deduplication(hass: HomeAssistant) -> None:
    """Verify unit scaling, availability guards, and case/whitespace adapter deduplication."""
    hass.states.async_set("sensor.tent_power", "180.5", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.pwr_kw", "0.25", {"unit_of_measurement": "kW"})
    hass.states.async_set("sensor.pwr_mw", "500", {"unit_of_measurement": "mW"})
    hass.states.async_set("sensor.pwr_megawatt", "0.001", {"unit_of_measurement": "MW"})
    hass.states.async_set("sensor.pwr_neg_zero", "-0.0", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.pwr_neg", "-5", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.pwr_unavail", STATE_UNAVAILABLE, {"unit_of_measurement": "W"})

    assert read_standalone_power_watts_optional(hass, {}, {}) is None
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.missing"}, {})
        is None
    )
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_unavail"}, {})
        is None
    )
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_kw"}, {})
        == 250.0
    )
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_mw"}, {}) == 0.5
    )
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_megawatt"}, {})
        == 1000.0
    )
    _assert_positive_zero(
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_neg_zero"}, {})
    )
    assert (
        read_standalone_power_watts_optional(hass, {CONF_POWER_SENSOR: "sensor.pwr_neg"}, {})
        is None
    )

    # Case and whitespace differences must still match the owning adapter to prevent double-counting.
    adapters_lower = {"light.led": _PowerAdapterStub("sensor.tent_power")}
    assert (
        read_standalone_power_watts_optional(
            hass,
            {CONF_POWER_SENSOR: "  Sensor.Tent_Power  "},
            adapters_lower,
        )
        is None
    )

    adapters_mixed = {"light.led": _PowerAdapterStub("  SENSOR.TENT_POWER ")}
    assert (
        read_standalone_power_watts_optional(
            hass,
            {CONF_POWER_SENSOR: "sensor.tent_power"},
            adapters_mixed,
        )
        is None
    )

    # Unrelated or unconfigured adapters do not suppress standalone power reading.
    adapters_other = {
        "fan.exhaust": _PowerAdapterStub(None),
        "light.led": _PowerAdapterStub("sensor.other_power"),
    }
    assert (
        read_standalone_power_watts_optional(
            hass,
            {CONF_POWER_SENSOR: "Sensor.Tent_Power"},
            adapters_other,
        )
        == 180.5
    )


def test_sensor_placement_and_sensor_list_input_normalization(hass: HomeAssistant) -> None:
    """Verify placement matching, deduplication, unavailable probes, and input guards."""
    hass.states.async_set("sensor.canopy_t", "24.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.lower_t", "71.6", {"unit_of_measurement": "°F"})
    hass.states.async_set("sensor.hot_spike", "95.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.unavail_t", STATE_UNAVAILABLE, {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.bad_t", "not_a_float", {"unit_of_measurement": "°C"})

    # Blank/non-string/case-duplicate entries are skipped; unavailable probes retain placement index.
    samples = read_sensor_list(
        hass,
        [
            "",
            42,
            "  sensor.canopy_t  ",
            "SENSOR.CANOPY_T",
            "sensor.unavail_t",
            "sensor.missing_t",
            "sensor.bad_t",
            "sensor.lower_t",
        ],
        is_temperature=True,
    )
    assert len(samples) == 5
    assert samples[0].sensor_id == "sensor.canopy_t"
    assert samples[0].value == 24.0
    assert samples[0].placement is SensorPlacement.CANOPY
    assert samples[0].is_available is True and samples[0].is_stale is False

    for idx, expected_id in ((1, "sensor.unavail_t"), (2, "sensor.missing_t"), (3, "sensor.bad_t")):
        assert samples[idx].sensor_id == expected_id
        assert samples[idx].value is None
        assert samples[idx].placement is SensorPlacement.LOWER
        assert samples[idx].is_available is False
        assert samples[idx].is_stale is False

    assert samples[4].sensor_id == "sensor.lower_t"
    assert samples[4].value == 22.0
    assert samples[4].placement is SensorPlacement.LOWER
    assert samples[4].is_available is True

    # Non-temperature channels never convert °F values to Celsius.
    non_temp = read_sensor_list(hass, ["sensor.lower_t"], is_temperature=False)
    assert len(non_temp) == 1 and non_temp[0].value == 71.6

    # Bare string works; blank strings, bytes, bytearray, mappings, and non-iterables yield ().
    bare = read_sensor_list(hass, "  sensor.canopy_t  ", is_temperature=True)
    assert len(bare) == 1 and bare[0].value == 24.0
    assert read_sensor_list(hass, "   ") == ()
    assert read_sensor_list(hass, None) == ()
    assert read_sensor_list(hass, 42) == ()
    assert read_sensor_list(hass, b"sensor.canopy_t") == ()
    assert read_sensor_list(hass, bytearray(b"sensor.canopy_t")) == ()
    assert read_sensor_list(hass, {"sensor.canopy_t": "canopy"}) == ()

    # Out-of-range finite probes stay intact so fuse_sensor_samples records rejected_outlier_ids.
    spike_samples = read_sensor_list(hass, ["sensor.hot_spike"], is_temperature=True)
    assert len(spike_samples) == 1
    assert spike_samples[0].is_available is True
    assert spike_samples[0].value == 95.0

    # resolve_sensor_placement handles exact, case-insensitive, enum, whitespace, and invalid values.
    assert resolve_sensor_placement("sensor.a", index=0, sensor_placements=None) is (
        SensorPlacement.CANOPY
    )
    assert resolve_sensor_placement("sensor.b", index=1, sensor_placements=None) is (
        SensorPlacement.LOWER
    )
    placements: dict[str, object] = {
        "sensor.exact": SensorPlacement.UPPER,
        "  Sensor.Mixed  ": " MONITOR_ONLY ",
        "sensor.bad": "invalid_place",
    }
    assert (
        resolve_sensor_placement("sensor.exact", index=1, sensor_placements=placements)
        is SensorPlacement.UPPER
    )
    assert (
        resolve_sensor_placement("sensor.mixed", index=0, sensor_placements=placements)
        is SensorPlacement.MONITOR_ONLY
    )
    assert (
        resolve_sensor_placement("sensor.bad", index=0, sensor_placements=placements)
        is SensorPlacement.CANOPY
    )
    assert (
        resolve_sensor_placement("sensor.unlisted", index=1, sensor_placements=placements)
        is SensorPlacement.LOWER
    )
    assert (
        resolve_sensor_placement("   ", index=0, sensor_placements=placements)
        is SensorPlacement.CANOPY
    )

    placed_samples = read_sensor_list(
        hass,
        ["sensor.canopy_t", "sensor.lower_t"],
        is_temperature=True,
        sensor_placements={"SENSOR.LOWER_T": SensorPlacement.UPPER},
    )
    assert placed_samples[0].placement is SensorPlacement.CANOPY
    assert placed_samples[1].placement is SensorPlacement.UPPER


def test_sensor_staleness_detection(hass: HomeAssistant) -> None:
    """Verify staleness timeouts, UTC normalization, fallback timestamps, and clock skew."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    utc_plus_2 = timezone(timedelta(hours=2))
    overflow_dt = datetime(1, 1, 1, 0, 0, tzinfo=utc_plus_2)

    assert is_state_stale(None, now_utc=now) is False
    assert is_state_stale(_make_state(last_reported=now), now_utc=None) is False
    assert is_state_stale(_make_state(last_reported=now), now_utc=overflow_dt) is False

    # Non-positive, non-finite, None, and bool timeouts disable staleness detection cleanly.
    old_state = _make_state(last_reported=now - timedelta(hours=2))
    for timeout in (None, 0.0, -30.0, float("nan"), float("inf"), float("-inf"), True, False):
        assert is_state_stale(old_state, now_utc=now, max_staleness_seconds=timeout) is False

    assert is_state_stale(_make_state(last_reported=None, last_updated=None), now_utc=now) is False

    # Naive timestamps, null-offset tzinfo, and non-UTC offsets normalize accurately to UTC.
    assert is_state_stale(_make_state(last_reported=datetime(2026, 12, 10, 10, 0)), now_utc=now)
    assert not is_state_stale(
        _make_state(last_reported=datetime(2026, 12, 10, 11, 30)), now_utc=now
    )
    assert is_state_stale(
        _make_state(last_reported=datetime(2026, 12, 10, 10, 0, tzinfo=_NullOffsetTz())),
        now_utc=now,
    )
    assert is_state_stale(
        _make_state(last_reported=datetime(2026, 12, 10, 12, 30, tzinfo=utc_plus_2)),
        now_utc=now,
    )
    # Naive and non-UTC now_utc arguments also normalize cleanly.
    assert is_state_stale(old_state, now_utc=datetime(2026, 12, 10, 12, 0)) is True
    assert is_state_stale(old_state, now_utc=datetime(2026, 12, 10, 14, 0, tzinfo=utc_plus_2))

    # Missing, non-datetime, or overflowing last_reported falls back to last_updated.
    assert is_state_stale(
        _make_state(last_reported=None, last_updated=now - timedelta(minutes=61)),
        now_utc=now,
    )
    assert not is_state_stale(
        _make_state(last_reported=None, last_updated=now - timedelta(minutes=59)),
        now_utc=now,
    )
    assert is_state_stale(
        _make_state(last_reported="bad", last_updated=now - timedelta(minutes=61)),
        now_utc=now,
    )
    assert is_state_stale(
        _make_state(last_reported=overflow_dt, last_updated=now - timedelta(minutes=61)),
        now_utc=now,
    )

    # Backward clock skew and exact boundary are fresh; strictly past boundary is stale.
    assert not is_state_stale(_make_state(last_reported=now + timedelta(minutes=5)), now_utc=now)
    assert not is_state_stale(
        _make_state(last_reported=now - timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS)),
        now_utc=now,
    )
    assert is_state_stale(
        _make_state(
            last_reported=now - timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 0.001)
        ),
        now_utc=now,
    )

    hass.states.async_set("sensor.fresh_t", "24.0", {"unit_of_measurement": "°C"})
    _set_state_timestamps(hass, "sensor.fresh_t", last_reported=now)

    fresh_samples = read_sensor_list(
        hass,
        ["sensor.fresh_t"],
        is_temperature=True,
        now_utc=now + timedelta(minutes=59),
    )
    assert fresh_samples[0].is_available is True
    assert fresh_samples[0].is_stale is False
    assert fresh_samples[0].value == 24.0

    stale_samples = read_sensor_list(
        hass,
        ["sensor.fresh_t"],
        is_temperature=True,
        now_utc=now + timedelta(minutes=61),
    )
    assert stale_samples[0].is_available is False
    assert stale_samples[0].is_stale is True
    assert stale_samples[0].value is None


def test_read_growbox_zone_fusion_contacts_and_defaults(hass: HomeAssistant) -> None:
    """Verify full Growbox zone assembly, outlier classification, and fallback defaults."""
    hass.states.async_set("sensor.gb_t1", "25.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.gb_t_bad", "95.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.gb_rh1", "55.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.gb_ir", "23.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.gb_co2", "850")
    hass.states.async_set("sensor.gb_ppfd", "700")
    hass.states.async_set("binary_sensor.gb_door", "on")
    hass.states.async_set("binary_sensor.gb_leak", "on")

    gb_raw = read_growbox_raw_inputs(
        hass,
        data={
            CONF_TEMP_SENSORS: ["sensor.gb_t1", "sensor.gb_t_bad"],
            CONF_HUMIDITY_SENSORS: ["sensor.gb_rh1"],
        },
        options={
            CONF_FUSION_STRATEGY: " CANOPY_PRIORITY ",
            CONF_SENSOR_PLACEMENTS: {"sensor.gb_t1": "canopy"},
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.gb_ir",
            CONF_DAY_LEAF_TEMP_OFFSET_C: -1.5,
            CONF_NIGHT_LEAF_TEMP_OFFSET_C: 0.0,
            CONF_CO2_SENSOR: "sensor.gb_co2",
            CONF_PPFD_SENSOR: "sensor.gb_ppfd",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.gb_door",
            CONF_LEAK_SENSOR: "binary_sensor.gb_leak",
        },
    )
    gb_env, temp_res, rh_res = fuse_growbox_raw_inputs(
        gb_raw,
        is_lights_on=True,
        minutes_into_period=30.0,
    )
    assert gb_env.zone is ZoneKind.GROWBOX
    assert gb_env.temperature_c == 25.0
    assert gb_env.relative_humidity_pct == 55.0
    assert gb_env.leaf_temperature_c == 23.5
    assert gb_env.co2_ppm == 850.0
    assert gb_env.ppfd_umol == 700.0
    assert gb_env.contact_configured is True
    assert gb_env.contact_open is True
    assert gb_env.contact_open_since_utc is not None
    assert gb_env.leak_detected is True
    assert temp_res.rejected_outlier_ids == ("sensor.gb_t_bad",)
    assert rh_res.degraded is False

    # Minimal options: enum fusion strategy, invalid placements/offsets fall back cleanly, night offset applies.
    night_raw = read_growbox_raw_inputs(
        hass,
        data={
            CONF_TEMP_SENSORS: ["sensor.gb_t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.gb_rh1"],
        },
        options={
            CONF_FUSION_STRATEGY: FusionStrategy.AVERAGE,
            CONF_SENSOR_PLACEMENTS: "not_a_mapping",
            CONF_DAY_LEAF_TEMP_OFFSET_C: float("nan"),
            CONF_NIGHT_LEAF_TEMP_OFFSET_C: "bad",
        },
    )
    night_env, _, _ = fuse_growbox_raw_inputs(
        night_raw,
        is_lights_on=False,
        minutes_into_period=60.0,
    )
    assert night_env.temperature_c == 25.0
    assert night_env.leaf_temperature_c == pytest.approx(25.0 + DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C)
    assert night_env.contact_configured is False
    assert night_env.contact_open is False
    assert night_env.contact_open_since_utc is None
    assert night_env.leak_detected is False


def test_read_lung_room_zone_contacts_and_staleness(hass: HomeAssistant) -> None:
    """Verify Lung-Room zone assembly, earliest open window timestamp, and staleness handling."""
    base_utc = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    t_early = datetime(2026, 12, 10, 10, 0, tzinfo=UTC)
    t_late_naive = datetime(2026, 12, 10, 11, 0)

    hass.states.async_set("sensor.lr_temp", "68.0", {"unit_of_measurement": "°F"})
    hass.states.async_set("sensor.lr_rh", "48.0", {"unit_of_measurement": "%"})
    hass.states.async_set("binary_sensor.win_closed", "off")
    hass.states.async_set("binary_sensor.win_early", "on")
    hass.states.async_set("binary_sensor.win_late", "on")
    hass.states.async_set("binary_sensor.win_no_ts", "on")
    _set_state_timestamps(hass, "sensor.lr_temp", last_reported=base_utc)
    _set_state_timestamps(hass, "sensor.lr_rh", last_reported=base_utc)
    _set_state_timestamps(hass, "binary_sensor.win_early", last_changed=t_early)
    _set_state_timestamps(hass, "binary_sensor.win_late", last_changed=t_late_naive)
    _set_state_timestamps(hass, "binary_sensor.win_no_ts", last_changed=None)

    lung_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        unique_id="lung_test_1",
        title="Room A",
        data=MappingProxyType(
            {
                CONF_ROOM_TEMP_SENSORS: ["sensor.lr_temp"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                CONF_WINDOW_SENSORS: [
                    "binary_sensor.win_closed",
                    "  binary_sensor.win_late  ",
                    "binary_sensor.win_no_ts",
                    "binary_sensor.win_early",
                ],
            }
        ),
    )
    lung_env, _, _ = fuse_lung_room_raw_inputs(
        read_lung_room_raw_inputs(hass, lung_sub, now_utc=base_utc + timedelta(minutes=30))
    )
    assert lung_env.zone is ZoneKind.LUNG_ROOM
    assert lung_env.temperature_c == 20.0
    assert lung_env.relative_humidity_pct == 48.0
    assert lung_env.contact_configured is True
    assert lung_env.contact_open is True
    assert lung_env.contact_open_since_utc == t_early

    # Stale Lung-Room temp/RH probes drop to None while window contact remains live.
    stale_lung, _, _ = fuse_lung_room_raw_inputs(
        read_lung_room_raw_inputs(
            hass,
            lung_sub,
            now_utc=base_utc + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 1),
        )
    )
    assert stale_lung.temperature_c is None
    assert stale_lung.relative_humidity_pct is None
    assert stale_lung.contact_open is True

    # Bare-string CONF_WINDOW_SENSORS reads the full entity ID instead of iterating characters.
    bare_win_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        unique_id="lung_test_bare",
        title="Room B",
        data=MappingProxyType(
            {
                CONF_ROOM_TEMP_SENSORS: ["sensor.lr_temp"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                CONF_WINDOW_SENSORS: "  binary_sensor.win_early  ",
            }
        ),
    )
    bare_env, _, _ = fuse_lung_room_raw_inputs(read_lung_room_raw_inputs(hass, bare_win_sub))
    assert bare_env.contact_configured is True
    assert bare_env.contact_open is True
    assert bare_env.contact_open_since_utc == t_early

    # Configured closed window reports contact_configured=True with contact_open=False.
    closed_win_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        unique_id="lung_test_closed",
        title="Room Closed",
        data=MappingProxyType(
            {
                CONF_ROOM_TEMP_SENSORS: ["sensor.lr_temp"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                CONF_WINDOW_SENSORS: ["binary_sensor.win_closed"],
            }
        ),
    )
    closed_env, _, _ = fuse_lung_room_raw_inputs(read_lung_room_raw_inputs(hass, closed_win_sub))
    assert closed_env.contact_configured is True
    assert closed_env.contact_open is False
    assert closed_env.contact_open_since_utc is None

    # Open window without a valid timestamp keeps contact_open=True and contact_open_since_utc=None.
    no_ts_win_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        unique_id="lung_test_no_ts",
        title="Room No TS",
        data=MappingProxyType(
            {
                CONF_ROOM_TEMP_SENSORS: ["sensor.lr_temp"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                CONF_WINDOW_SENSORS: ["binary_sensor.win_no_ts"],
            }
        ),
    )
    no_ts_env, _, _ = fuse_lung_room_raw_inputs(read_lung_room_raw_inputs(hass, no_ts_win_sub))
    assert no_ts_env.contact_configured is True
    assert no_ts_env.contact_open is True
    assert no_ts_env.contact_open_since_utc is None

    # Non-iterable CONF_WINDOW_SENSORS degrades cleanly to unconfigured contact.
    no_win_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        unique_id="lung_test_none",
        title="Room C",
        data=MappingProxyType(
            {
                CONF_ROOM_TEMP_SENSORS: ["sensor.lr_temp"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                CONF_WINDOW_SENSORS: None,
            }
        ),
    )
    no_win_env, _, _ = fuse_lung_room_raw_inputs(read_lung_room_raw_inputs(hass, no_win_sub))
    assert no_win_env.contact_configured is False
    assert no_win_env.contact_open is False


def test_outdoor_zone_plausibility_case_and_unit_fallbacks(hass: HomeAssistant) -> None:
    """Verify outdoor plausibility bounds, mixed-case IDs, unit fallback, and RH merging."""
    assert read_outdoor_zone(hass, {}) is None

    # Mixed-case weather.* with °F attribute and numeric string humidity.
    hass.states.async_set(
        "weather.mixed_f",
        "sunny",
        {"temperature": "77.0", "temperature_unit": "°F", "humidity": "52"},
    )
    out_f = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "Weather.Mixed_F"})
    assert out_f is not None
    assert out_f.zone is ZoneKind.OUTDOOR
    assert out_f.temperature_c == 25.0
    assert out_f.relative_humidity_pct == 52.0

    # Blank temperature_unit falls back to hass.config.units.temperature_unit.
    orig_units = hass.config.units
    hass.config.units = US_CUSTOMARY_SYSTEM
    try:
        hass.states.async_set(
            "weather.blank_unit",
            "cloudy",
            {"temperature": 68.0, "temperature_unit": "   ", "humidity": 40.0},
        )
        out_blank_unit = read_outdoor_zone(
            hass, {CONF_OUTDOOR_WEATHER_ENTITY: "weather.blank_unit"}
        )
        assert out_blank_unit is not None
        assert out_blank_unit.temperature_c == 20.0
        assert out_blank_unit.relative_humidity_pct == 40.0
    finally:
        hass.config.units = orig_units

    # Weather with missing temperature but valid humidity still reports humidity.
    hass.states.async_set("weather.rh_only", "rainy", {"humidity": 82.0})
    out_w_rh = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "weather.rh_only"})
    assert out_w_rh is not None
    assert out_w_rh.temperature_c is None
    assert out_w_rh.relative_humidity_pct == 82.0

    # Out-of-bounds weather spikes (below Magnus pole / > 70 °C / RH outside [1, 100]%) are rejected.
    hass.states.async_set(
        "weather.bad_temp",
        "cloudy",
        {"temperature": -273.15, "temperature_unit": "°C", "humidity": 55.0},
    )
    out_bad_t = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "weather.bad_temp"})
    assert out_bad_t is not None
    assert out_bad_t.temperature_c is None
    assert out_bad_t.relative_humidity_pct == 55.0

    hass.states.async_set(
        "weather.all_bad",
        "sunny",
        {"temperature": 999.0, "temperature_unit": "°F", "humidity": 150.0},
    )
    assert read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "weather.all_bad"}) is None

    hass.states.async_set(
        "weather.zero_rh",
        "sunny",
        {"temperature": 20.0, "temperature_unit": "°C", "humidity": 0.0},
    )
    out_zero_rh = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "weather.zero_rh"})
    assert out_zero_rh is not None
    assert out_zero_rh.temperature_c == 20.0
    assert out_zero_rh.relative_humidity_pct is None

    # sensor.* temp (°C and °F), humidity (device_class and unit-only "%"), RH edges, and unsupported domains.
    hass.states.async_set(
        "sensor.balcony_temp",
        "14.5",
        {"device_class": "temperature", "unit_of_measurement": "°C"},
    )
    hass.states.async_set(
        "sensor.balcony_temp_f",
        "59.0",
        {"device_class": "temperature", "unit_of_measurement": "°F"},
    )
    hass.states.async_set("sensor.balcony_bad", "not_numeric")
    hass.states.async_set("sensor.out_rh_class", "48.5", {"device_class": "humidity"})
    hass.states.async_set("sensor.balcony_rh_unit", "61.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "sensor.balcony_rh_min", str(MIN_VALID_RH_PCT), {"unit_of_measurement": "%"}
    )
    hass.states.async_set(
        "sensor.balcony_rh_max", str(MAX_VALID_RH_PCT), {"unit_of_measurement": "%"}
    )
    hass.states.async_set("sensor.balcony_rh_low", "0.9", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.balcony_rh_spike", "100.1", {"unit_of_measurement": "%"})
    hass.states.async_set("weather.unavail_out", STATE_UNAVAILABLE)
    hass.states.async_set("input_text.unsupported", "hello")

    out_balcony = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "Sensor.Balcony_Temp"})
    assert out_balcony is not None and out_balcony.temperature_c == 14.5
    out_balcony_f = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.balcony_temp_f"})
    assert out_balcony_f is not None and out_balcony_f.temperature_c == 15.0
    assert read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.balcony_bad"}) is None
    assert read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "input_text.unsupported"}) is None

    out_rh_class = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.out_rh_class"})
    assert out_rh_class is not None
    assert out_rh_class.temperature_c is None
    assert out_rh_class.relative_humidity_pct == 48.5

    out_rh_unit = read_outdoor_zone(hass, {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.balcony_rh_unit"})
    assert out_rh_unit is not None
    assert out_rh_unit.temperature_c is None
    assert out_rh_unit.relative_humidity_pct == 61.0

    out_rh_min = read_outdoor_zone(hass, {CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh_min"})
    assert out_rh_min is not None and out_rh_min.relative_humidity_pct == MIN_VALID_RH_PCT
    out_rh_max = read_outdoor_zone(hass, {CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh_max"})
    assert out_rh_max is not None and out_rh_max.relative_humidity_pct == MAX_VALID_RH_PCT
    assert read_outdoor_zone(hass, {CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh_low"}) is None

    # Implausible dedicated humidity sensor does not overwrite valid weather.* humidity.
    out_guarded = read_outdoor_zone(
        hass,
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.mixed_f",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh_spike",
        },
    )
    assert out_guarded is not None
    assert out_guarded.temperature_c == 25.0
    assert out_guarded.relative_humidity_pct == 52.0

    # Dedicated outdoor humidity sensor works when primary weather.* is unavailable or omitted.
    out_unavail_primary = read_outdoor_zone(
        hass,
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.unavail_out",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh_unit",
        },
    )
    assert out_unavail_primary is not None
    assert out_unavail_primary.temperature_c is None
    assert out_unavail_primary.relative_humidity_pct == 61.0

    out_hum_only = read_outdoor_zone(
        hass,
        {CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh_unit"},
    )
    assert out_hum_only is not None
    assert out_hum_only.temperature_c is None
    assert out_hum_only.relative_humidity_pct == 61.0

    # Valid dedicated humidity sensor complements temp-only sensor.*.
    out_merged = read_outdoor_zone(
        hass,
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "Sensor.Balcony_Temp",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh_unit",
        },
    )
    assert out_merged is not None
    assert out_merged.temperature_c == 14.5
    assert out_merged.relative_humidity_pct == 61.0


def test_optional_probe_staleness_guards_growbox_outdoor_and_curing_jars(
    hass: HomeAssistant,
) -> None:
    """Stale or implausible tent probes, outdoor sensors, and BLE curing jars degrade to None."""
    base_utc = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    hass.states.async_set("sensor.st_temp", "24.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.st_rh", "55.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.st_ir", "22.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.st_co2", "900")
    hass.states.async_set("sensor.st_ppfd", "650")
    hass.states.async_set("weather.st_out", "sunny", {"temperature": 18.0, "humidity": 50.0})
    hass.states.async_set("sensor.st_out_t", "19.0", {"unit_of_measurement": "°C"})
    hass.states.async_set(
        "sensor.st_out_rh", "48.0", {"device_class": "humidity", "unit_of_measurement": "%"}
    )
    hass.states.async_set("sensor.st_jar_rh", "62.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.st_jar_t", "68.0", {"unit_of_measurement": "°F"})
    hass.states.async_set("sensor.bad_jar_rh", "255.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.bad_jar_t", "-127.0", {"unit_of_measurement": "°C"})

    for eid in (
        "sensor.st_temp",
        "sensor.st_rh",
        "sensor.st_ir",
        "sensor.st_co2",
        "sensor.st_ppfd",
        "weather.st_out",
        "sensor.st_out_t",
        "sensor.st_out_rh",
        "sensor.st_jar_rh",
        "sensor.st_jar_t",
        "sensor.bad_jar_rh",
        "sensor.bad_jar_t",
    ):
        _set_state_timestamps(hass, eid, last_reported=base_utc)

    # Fresh tent readings within 1h succeed.
    fresh_now = base_utc + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS - 60)
    gb_fresh, temp_fresh, rh_fresh = fuse_growbox_raw_inputs(
        read_growbox_raw_inputs(
            hass,
            data={CONF_TEMP_SENSORS: ["sensor.st_temp"], CONF_HUMIDITY_SENSORS: ["sensor.st_rh"]},
            options={
                CONF_IR_LEAF_TEMP_SENSOR: "sensor.st_ir",
                CONF_CO2_SENSOR: "sensor.st_co2",
                CONF_PPFD_SENSOR: "sensor.st_ppfd",
            },
            now_utc=fresh_now,
        ),
        is_lights_on=True,
        minutes_into_period=30.0,
    )
    assert gb_fresh.temperature_c == 24.0
    assert gb_fresh.relative_humidity_pct == 55.0
    assert gb_fresh.leaf_temperature_c == 22.0
    assert gb_fresh.co2_ppm == 900.0
    assert gb_fresh.ppfd_umol == 650.0
    assert temp_fresh.stale_sensor_ids == ()
    assert rh_fresh.stale_sensor_ids == ()

    # Stale tent probes past 1h return None and report stale sensor IDs.
    stale_tent_now = base_utc + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 60)
    gb_stale, temp_stale, rh_stale = fuse_growbox_raw_inputs(
        read_growbox_raw_inputs(
            hass,
            data={CONF_TEMP_SENSORS: ["sensor.st_temp"], CONF_HUMIDITY_SENSORS: ["sensor.st_rh"]},
            options={
                CONF_IR_LEAF_TEMP_SENSOR: "sensor.st_ir",
                CONF_CO2_SENSOR: "sensor.st_co2",
                CONF_PPFD_SENSOR: "sensor.st_ppfd",
            },
            now_utc=stale_tent_now,
        ),
        is_lights_on=True,
        minutes_into_period=30.0,
    )
    assert gb_stale.temperature_c is None
    assert gb_stale.relative_humidity_pct is None
    assert gb_stale.leaf_temperature_c is None
    assert gb_stale.co2_ppm is None
    assert gb_stale.ppfd_umol is None
    assert temp_stale.stale_sensor_ids == ("sensor.st_temp",)
    assert rh_stale.stale_sensor_ids == ("sensor.st_rh",)

    # Curing jar BLE hygrometers: empty tuple, fresh within 2h, None past 2h, implausible/out-of-range rejected.
    assert read_curing_containers(hass, (), now_utc=base_utc) == ()

    jar_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        unique_id="jar_stale_test",
        title="Jar A",
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "Jar A",
                CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.st_jar_rh",
                CONF_CONTAINER_TEMP_SENSOR: "sensor.st_jar_t",
                CONF_BURP_ALERT_RH_PCT: 63.0,
            }
        ),
    )
    jar_bad = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        unique_id="jar_bad_test",
        title="Fallback Title",
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "   ",
                CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.bad_jar_rh",
                CONF_CONTAINER_TEMP_SENSOR: "sensor.bad_jar_t",
                CONF_BURP_ALERT_RH_PCT: 0.0,
            }
        ),
    )
    jar_high_burp = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        unique_id="jar_high_burp",
        title="Jar High Burp",
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "Jar High",
                CONF_BURP_ALERT_RH_PCT: 105.0,
            }
        ),
    )
    jar_fresh = read_curing_containers(
        hass,
        (jar_sub, jar_bad, jar_high_burp),
        now_utc=base_utc + timedelta(seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS - 60),
    )
    assert jar_fresh[0].container_id == jar_sub.subentry_id
    assert jar_fresh[0].name == "Jar A"
    assert jar_fresh[0].humidity_pct == 62.0
    assert jar_fresh[0].temperature_c == 20.0
    assert jar_fresh[0].burp_alert_rh_pct == 63.0

    assert jar_fresh[1].container_id == jar_bad.subentry_id
    assert jar_fresh[1].name == "Fallback Title"
    assert jar_fresh[1].humidity_pct is None
    assert jar_fresh[1].temperature_c is None
    assert jar_fresh[1].burp_alert_rh_pct == DEFAULT_CURING_JAR_BURP_RH_PCT

    assert jar_fresh[2].humidity_pct is None
    assert jar_fresh[2].temperature_c is None
    assert jar_fresh[2].burp_alert_rh_pct == DEFAULT_CURING_JAR_BURP_RH_PCT

    jar_stale = read_curing_containers(
        hass,
        (jar_sub,),
        now_utc=base_utc + timedelta(seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS + 60),
    )
    assert jar_stale[0].humidity_pct is None
    assert jar_stale[0].temperature_c is None

    # Outdoor weather.* & sensor.*: fresh within 3h returns values, stale past 3h drops to None.
    out_fresh_now = base_utc + timedelta(seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS - 60)
    out_stale_now = base_utc + timedelta(seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS + 60)
    out_weather_fresh = read_outdoor_zone(
        hass,
        {CONF_OUTDOOR_WEATHER_ENTITY: "weather.st_out"},
        now_utc=out_fresh_now,
    )
    assert out_weather_fresh is not None
    assert out_weather_fresh.zone is ZoneKind.OUTDOOR
    assert out_weather_fresh.temperature_c == 18.0
    assert out_weather_fresh.relative_humidity_pct == 50.0

    out_sensor_fresh = read_outdoor_zone(
        hass,
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "sensor.st_out_t",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.st_out_rh",
        },
        now_utc=out_fresh_now,
    )
    assert out_sensor_fresh is not None
    assert out_sensor_fresh.temperature_c == 19.0
    assert out_sensor_fresh.relative_humidity_pct == 48.0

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

    # Fresh dedicated humidity sensor still supplies outdoor RH when primary weather.* is stale.
    _set_state_timestamps(hass, "sensor.st_out_rh", last_reported=out_stale_now)
    out_partial = read_outdoor_zone(
        hass,
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.st_out",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.st_out_rh",
        },
        now_utc=out_stale_now,
    )
    assert out_partial is not None
    assert out_partial.temperature_c is None
    assert out_partial.relative_humidity_pct == 48.0


def test_sensor_calibration_offsets_in_telemetry_pipeline(hass: HomeAssistant) -> None:
    """Verify calibration offsets preserve raw_value and never rehabilitate out-of-range faults."""
    hass.states.async_set("sensor.cal_t_c", "24.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.cal_t_f", "77.0", {"unit_of_measurement": "°F"})
    hass.states.async_set("sensor.cal_rh_ok", "60.0")
    hass.states.async_set("sensor.cal_rh_zero", "55.0")
    hass.states.async_set("sensor.cal_rh_oob", "105.0")
    hass.states.async_set("sensor.cal_ir", "23.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.cal_lr_t", "20.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.cal_lr_h", "50.0")
    hass.states.async_set("sensor.cal_jar_h", "62.0")
    hass.states.async_set("sensor.cal_jar_t", "68.0", {"unit_of_measurement": "°F"})
    hass.states.async_set("sensor.cal_jar_oob", "104.0")

    calibrations = {
        "sensor.cal_t_c": {"offset": 0.6, "calibrated_at": "2026-06-01"},
        "sensor.cal_t_f": {"offset": -1.0, "calibrated_at": "2026-06-01"},
        "sensor.cal_rh_ok": {"offset": -3.0, "calibrated_at": "2026-06-01"},
        "sensor.cal_rh_zero": {"offset": 0.0, "calibrated_at": "2026-06-01"},
        "sensor.cal_rh_oob": {"offset": -10.0, "calibrated_at": "2026-06-01"},
        "sensor.cal_ir": {"offset": -0.5, "calibrated_at": "2026-06-01"},
        "sensor.cal_lr_t": {"offset": 0.4, "calibrated_at": "2026-06-01"},
        "sensor.cal_lr_h": {"offset": 2.5, "calibrated_at": "2026-06-01"},
        "sensor.cal_jar_h": {"offset": -2.0, "calibrated_at": "2026-06-01"},
        "sensor.cal_jar_t": {"offset": 0.5, "calibrated_at": "2026-06-01"},
        "sensor.cal_jar_oob": {"offset": -10.0, "calibrated_at": "2026-06-01"},
    }

    # read_sensor_list converts °F -> °C BEFORE applying offset and retains raw_value.
    temp_samples = read_sensor_list(
        hass,
        ["sensor.cal_t_c", "sensor.cal_t_f"],
        is_temperature=True,
        sensor_calibrations=calibrations,
    )
    assert temp_samples[0].raw_value == 24.0
    assert temp_samples[0].value == 24.6
    assert temp_samples[0].calibration_offset == 0.6
    assert temp_samples[1].raw_value == 25.0
    assert temp_samples[1].value == 24.0
    assert temp_samples[1].calibration_offset == -1.0

    # Zero-offset verified sensor preserves calibration_offset=0.0; out-of-range raw stays 105.0.
    rh_samples = read_sensor_list(
        hass,
        ["sensor.cal_rh_ok", "sensor.cal_rh_zero", "sensor.cal_rh_oob"],
        sensor_calibrations=calibrations,
    )
    assert rh_samples[0].raw_value == 60.0
    assert rh_samples[0].value == 57.0
    assert rh_samples[0].calibration_offset == -3.0
    assert rh_samples[1].raw_value == 55.0
    assert rh_samples[1].value == 55.0
    assert rh_samples[1].calibration_offset == 0.0
    assert rh_samples[2].raw_value == 105.0
    assert rh_samples[2].value == 105.0
    assert rh_samples[2].calibration_offset == -10.0

    # Raw-input reader + fusion applies calibrations to tent temp/RH and IR leaf, rejecting 105% outlier.
    gb_env, _t_res, rh_res = fuse_growbox_raw_inputs(
        read_growbox_raw_inputs(
            hass,
            data={
                CONF_TEMP_SENSORS: ["sensor.cal_t_c", "sensor.cal_t_f"],
                CONF_HUMIDITY_SENSORS: ["sensor.cal_rh_ok", "sensor.cal_rh_oob"],
            },
            options={
                CONF_IR_LEAF_TEMP_SENSOR: "sensor.cal_ir",
                CONF_SENSOR_CALIBRATIONS: calibrations,
            },
        ),
        is_lights_on=True,
        minutes_into_period=60.0,
    )
    assert gb_env.temperature_c == 24.3
    assert gb_env.relative_humidity_pct == 57.0
    assert gb_env.leaf_temperature_c == 22.5
    assert "sensor.cal_rh_oob" in rh_res.rejected_outlier_ids

    # Lung-room raw-input reader + fusion applies calibrations to room temp & RH.
    lr_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        unique_id="lr_cal",
        title="Cal Room",
        data=MappingProxyType(
            {
                CONF_ROOM_TEMP_SENSORS: ["sensor.cal_lr_t"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.cal_lr_h"],
            }
        ),
    )
    lr_env, _, _ = fuse_lung_room_raw_inputs(
        read_lung_room_raw_inputs(hass, lr_sub, sensor_calibrations=calibrations)
    )
    assert lr_env.temperature_c == 20.4
    assert lr_env.relative_humidity_pct == 52.5

    # read_curing_containers applies calibrations to plausible readings and rejects OOB raw RH.
    jar_ok = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        unique_id="jar_cal_ok",
        title="Cal Jar",
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "Cal Jar",
                CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cal_jar_h",
                CONF_CONTAINER_TEMP_SENSOR: "sensor.cal_jar_t",
            }
        ),
    )
    jar_oob = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        unique_id="jar_cal_oob",
        title="OOB Jar",
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "OOB Jar",
                CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cal_jar_oob",
            }
        ),
    )
    jars = read_curing_containers(hass, (jar_ok, jar_oob), sensor_calibrations=calibrations)
    assert jars[0].humidity_pct == 60.0
    assert jars[0].temperature_c == 20.5
    assert jars[1].humidity_pct is None
