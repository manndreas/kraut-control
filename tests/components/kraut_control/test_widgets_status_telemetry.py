"""Tests for ``kraut_control/status_telemetry`` cockpit widget payload builder."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from homeassistant import config_entries
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CONF_CO2_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_ROOM_RH_PCT,
    CONF_POWER_SENSOR,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_DOOR_SENSOR,
    CONF_ZONE_NAME,
    SECTION_LUNG_ROOM_LIMITS,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    LimitInfo,
    PriorityTier,
)
from custom_components.kraut_control.engine.models import LimitedActuatorSummary
from custom_components.kraut_control.frontend import build_status_telemetry_response

from ._helpers import create_tent, make_growbox_entry


async def test_status_telemetry_not_found_and_minimal_tent(hass: HomeAssistant) -> None:
    """Not-found returns clean payload; minimal tent omits unconfigured optional blocks."""
    nf = build_status_telemetry_response(hass, growbox="Missing Tent", language="de")
    assert nf["found"] is False
    assert nf["language"] == "de"
    assert nf["empty_message"]

    hass.states.async_set("sensor.min_t", "23.5")
    hass.states.async_set("sensor.min_h", "52.0")
    hass.states.async_set("light.min_lamp", "on")
    entry = make_growbox_entry(
        name="Minimal Tent",
        temp_sensors=("sensor.min_t",),
        humidity_sensors=("sensor.min_h",),
        grow_light="light.min_lamp",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    payload = build_status_telemetry_response(hass, growbox="Minimal Tent", language="en")
    assert payload["found"] is True
    assert payload["growbox"] == "Minimal Tent"
    assert payload["quiet_hours_active"] is False
    assert payload["quiet_hours_entity_id"] is None
    assert payload["devices_path"] == "/kraut-control/minimal_tent-devices"
    assert payload["journal_path"] == "/kraut-control/minimal_tent-journal"
    assert payload["settings_path"] == "/kraut-control/settings"
    assert "carbon_filter_replace" not in payload
    # Grow light is shown in Column 3 Lighting, so tent climate actuator strip is empty.
    assert payload["actuators"] == []
    assert "co2_ppm" not in payload
    assert "live_power_w" not in payload
    assert "door_open" not in payload
    assert "lung_room" not in payload

    # Fanless tent suppresses ghost quiet_hours_active even if quiet_hours_enabled option is True
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "00:00",
            CONF_QUIET_HOURS_END: "23:59",
        },
    )
    await hass.async_block_till_done()
    fanless_qh = build_status_telemetry_response(hass, growbox="Minimal Tent", language="en")
    assert fanless_qh["quiet_hours_active"] is False
    assert fanless_qh["quiet_hours_entity_id"] is None

    # Graceful fallback when coordinator.data is None
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    coord.data = None
    try:
        fallback = build_status_telemetry_response(hass, growbox="Minimal Tent", language="en")
        assert fallback["found"] is True
        assert fallback["limiting_factor"] == "optimal"
        assert fallback["actuators"] == []
    finally:
        coord.data = orig_data


async def test_status_telemetry_full_tent_actuators_lung_room_and_unavailable_sensors(
    hass: HomeAssistant,
) -> None:
    """Full tent exposes stability, CO2, power, door, quiet hours, Lung Room, and climate chips."""
    hass.states.async_set("sensor.st_t", "24.5")
    hass.states.async_set("sensor.st_h", "60.0")
    hass.states.async_set("sensor.st_co2", "680.4")
    hass.states.async_set("sensor.st_power", "341.7")
    hass.states.async_set("binary_sensor.st_door", "on")
    hass.states.async_set("light.st_lamp", "on")
    hass.states.async_set("fan.st_exhaust", "on", {"percentage": 45})
    hass.states.async_set("fan.st_circ_b", "on", {"percentage": 30})
    hass.states.async_set("fan.st_circ_a", "on", {"percentage": 25})
    hass.states.async_set("switch.st_hum", "off")
    hass.states.async_set("switch.st_dehum", "on")
    hass.states.async_set("valve.st_irr", "off")
    hass.states.async_set("sensor.st_room_t", "20.4")
    hass.states.async_set("sensor.st_room_h", "46.5")

    entry = make_growbox_entry(
        name="Full Cockpit Tent",
        temp_sensors=("sensor.st_t",),
        humidity_sensors=("sensor.st_h",),
        grow_light="light.st_lamp",
        exhaust_fan="fan.st_exhaust",
        circulation_fans=("fan.st_circ_b", "fan.st_circ_a"),
        humidifier="switch.st_hum",
        dehumidifier="switch.st_dehum",
        options={
            CONF_CO2_SENSOR: "sensor.st_co2",
            CONF_POWER_SENSOR: "sensor.st_power",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.st_door",
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00",
            CONF_QUIET_HOURS_END: "07:00",
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Attach Lung Room and Irrigation Zone subentries (irrigation must be excluded from climate strip)
    lr_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_flow["flow_id"]),
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.st_room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.st_room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    iz_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(iz_flow["flow_id"]),
        {
            CONF_ZONE_NAME: "Drip Zone",
            CONF_IRRIGATION_ACTUATOR: "valve.st_irr",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: "interval",
        },
    )
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    # Seed explicit limit + safety_purge_capped + capacity flags for full chip coverage
    ex_cmd = ActuatorCommand(
        actuator_id="fan.st_exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        turn_on=True,
        level_pct=45.0,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="vpd_high",
        limit=LimitInfo(
            kind="quiet_hours",
            unconstrained_pct=70.0,
            applied_pct=45.0,
            safety_purge_capped=True,
        ),
    )
    dehum_cmd = ActuatorCommand(
        actuator_id="switch.st_dehum",
        role=ActuatorRole.DEHUMIDIFIER,
        turn_on=True,
        level_pct=100.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="rh_high",
    )
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            planned_commands=(ex_cmd, dehum_cmd),
            limited_actuators=(
                LimitedActuatorSummary(
                    actuator_id="fan.st_exhaust",
                    role=ActuatorRole.EXHAUST_FAN,
                    kind="quiet_hours",
                    unconstrained_pct=70.0,
                    applied_pct=45.0,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    relevant=True,
                ),
            ),
            capacity_states=(("dehumidifier", "at_capacity"),),
        ),
    )

    night_utc = datetime(2026, 6, 15, 23, 30, tzinfo=UTC)
    with (
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.utcnow",
            return_value=night_utc,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.as_local",
            return_value=night_utc.replace(hour=23, minute=30),
        ),
    ):
        payload = build_status_telemetry_response(hass, growbox="Full Cockpit Tent", language="en")

    assert payload["found"] is True
    assert payload["co2_ppm"] == 680
    assert payload["co2_unavailable"] is False
    assert payload["co2_entity_id"] is not None
    assert payload["live_power_w"] == 342.0
    assert payload["live_power_unavailable"] is False
    assert payload["live_power_entity_id"] == "sensor.st_power"
    assert payload["door_open"] is True
    assert payload["door_entity_id"] == "binary_sensor.st_door"
    assert payload["quiet_hours_active"] is True
    assert payload["quiet_hours_entity_id"] is not None
    assert payload["devices_path"] == "/kraut-control/full_cockpit_tent-devices"
    assert payload["journal_path"] == "/kraut-control/full_cockpit_tent-journal"
    assert payload["settings_path"] == "/kraut-control/settings"
    assert "carbon_filter_replace" not in payload

    lr = payload["lung_room"]
    assert lr is not None
    assert lr["room_name"] == "Grow Room"
    assert lr["temp_c"] == 20.4
    assert lr["rh_pct"] == 46.5
    assert lr["moisture_delta_g_m3"] is not None and lr["moisture_delta_g_m3"] > 0
    assert lr["cooling_feasible"] is True
    assert lr["drying_feasible"] is True
    assert lr["navigation_path"] == "/kraut-control/lung-rooms"

    chips = payload["actuators"]
    roles = [c["role"] for c in chips]
    # Sorted by role priority: exhaust -> circulation (sorted by name) -> humidifier -> dehumidifier
    assert roles == [
        "exhaust_fan",
        "circulation_fan",
        "circulation_fan",
        "humidifier",
        "dehumidifier",
    ]
    assert "grow_light" not in roles
    assert "irrigation_valve" not in roles
    assert [c["entity_id"] for c in chips[1:3]] == ["fan.st_circ_a", "fan.st_circ_b"]
    assert chips[0]["is_limited"] is True
    assert chips[0]["safety_purge_capped"] is True
    assert chips[0]["at_capacity"] is False
    assert chips[4]["at_capacity"] is True
    assert chips[4]["safety_purge_capped"] is False

    # Partial Lung-Room outage (temp online, RH offline): cooling axis known, drying axis None
    hass.states.async_set("sensor.st_room_h", "unavailable")
    await coord.async_request_refresh()
    await hass.async_block_till_done()
    partial_lr = build_status_telemetry_response(hass, growbox="Full Cockpit Tent", language="en")
    assert partial_lr["lung_room"] is not None
    assert partial_lr["lung_room"]["temp_c"] == 20.4
    assert partial_lr["lung_room"]["rh_pct"] is None
    assert partial_lr["lung_room"]["moisture_delta_g_m3"] is None
    assert partial_lr["lung_room"]["cooling_feasible"] is True
    assert partial_lr["lung_room"]["drying_feasible"] is None

    # Stale (>60 min) CO2 sensor reports co2_unavailable=True instead of silently vanishing
    stale_future = datetime.now(UTC) + timedelta(hours=2)
    with patch(
        "homeassistant.util.dt.utcnow",
        return_value=stale_future,
    ):
        await coord.async_refresh()
        await hass.async_block_till_done()
    stale_payload = build_status_telemetry_response(
        hass, growbox="Full Cockpit Tent", language="en"
    )
    assert stale_payload["co2_ppm"] is None
    assert stale_payload["co2_unavailable"] is True

    # Missing-from-states CO2 sensor also reports co2_unavailable=True
    hass.states.async_remove("sensor.st_co2")
    await coord.async_refresh()
    await hass.async_block_till_done()
    missing_co2 = build_status_telemetry_response(hass, growbox="Full Cockpit Tent", language="en")
    assert missing_co2["co2_ppm"] is None
    assert missing_co2["co2_unavailable"] is True

    # Sidebar disabled omits lung_room navigation_path
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
    )
    await hass.async_block_till_done()
    no_sidebar = build_status_telemetry_response(hass, growbox="Full Cockpit Tent", language="en")
    assert no_sidebar["lung_room"] is not None
    assert no_sidebar["lung_room"]["navigation_path"] is None
    assert no_sidebar["devices_path"] is None
    assert no_sidebar["journal_path"] is None
    assert no_sidebar["settings_path"] is None

    # Restore CO2 + sidebar for degraded + cold-boot checks
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: True},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # Offline CO2 + power + room sensors report unavailable honestly without crashing
    hass.states.async_set("sensor.st_co2", "unavailable")
    hass.states.async_set("sensor.st_power", "unavailable")
    hass.states.async_set("sensor.st_room_t", "unavailable")
    hass.states.async_set("sensor.st_room_h", "unavailable")
    hass.states.async_set("binary_sensor.st_door", "off")
    await coord.async_request_refresh()
    await hass.async_block_till_done()

    day_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    with (
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.utcnow",
            return_value=day_utc,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.as_local",
            return_value=day_utc.replace(hour=12, minute=0),
        ),
    ):
        degraded = build_status_telemetry_response(hass, growbox="Full Cockpit Tent", language="de")

    assert degraded["co2_ppm"] is None
    assert degraded["co2_unavailable"] is True
    assert degraded["live_power_w"] is None
    assert degraded["live_power_unavailable"] is True
    assert degraded["door_open"] is False
    assert degraded["quiet_hours_active"] is False
    assert degraded["lung_room"] is not None
    assert degraded["lung_room"]["temp_c"] is None
    assert degraded["lung_room"]["rh_pct"] is None
    assert degraded["lung_room"]["cooling_feasible"] is None
    assert degraded["lung_room"]["drying_feasible"] is None


async def test_status_telemetry_resolves_by_entity_id(hass: HomeAssistant) -> None:
    """Widget resolves a growbox when queried by entity_id (for standalone status cards)."""
    entry = await create_tent(hass, "Entity Tent")
    status_eid = f"sensor.{entry.title.lower().replace(' ', '_')}_controller_status"
    payload = build_status_telemetry_response(hass, entity_id=status_eid, language="en")
    assert payload["found"] is True
    assert payload["entry_id"] == entry.entry_id


async def test_status_telemetry_dual_role_climate_and_cold_boot_fallback(
    hass: HomeAssistant,
) -> None:
    """Dual-role tent climate.* collapses to one chip; cold-boot reads live door/CO2/adapter power."""
    hass.states.async_set("sensor.dual_t", "24.0")
    hass.states.async_set("sensor.dual_h", "55.0")
    hass.states.async_set("sensor.dual_co2", "720")
    hass.states.async_set("sensor.dual_fan_pwr", "48.0")
    hass.states.async_set("binary_sensor.dual_door", "on")
    hass.states.async_set("fan.dual_exhaust", "on", {"percentage": 35})
    hass.states.async_set(
        "climate.dual_split",
        "off",
        {
            "hvac_modes": ["off", "heat", "cool"],
            "min_temp": 16,
            "max_temp": 30,
            "current_temperature": 24.0,
        },
    )
    entry = make_growbox_entry(
        name="Dual Climate Tent",
        temp_sensors=("sensor.dual_t",),
        humidity_sensors=("sensor.dual_h",),
        options={
            CONF_CO2_SENSOR: "sensor.dual_co2",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.dual_door",
        },
    )
    entry.add_to_hass(hass)
    # Bind one climate.* unit to both heater & cooler plus a power-metered exhaust fan
    hass.config_entries.async_update_entry(
        entry,
        data={
            **entry.data,
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "exhaust_fan",
                    "control": "fan.dual_exhaust",
                    "power_sensor": "sensor.dual_fan_pwr",
                },
                {"role": "heater", "control": "climate.dual_split"},
                {"role": "cooler", "control": "climate.dual_split"},
            ],
        },
    )
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert "climate.dual_split" in coord.adapters
    assert "cooler:climate.dual_split" in coord.adapters

    # 1) Idle dual-role climate.* collapses into a single neutral "room_climate" chip
    idle_payload = build_status_telemetry_response(hass, growbox="Dual Climate Tent", language="en")
    climate_chips = [c for c in idle_payload["actuators"] if c["entity_id"] == "climate.dual_split"]
    assert len(climate_chips) == 1
    assert climate_chips[0]["role"] == "room_climate"
    assert climate_chips[0]["icon"] == "mdi:thermostat"

    # 2) Live HA state "cool" without an active turn_on command resolves to cooler role
    hass.states.async_set(
        "climate.dual_split",
        "cool",
        {
            "hvac_modes": ["off", "heat", "cool"],
            "min_temp": 16,
            "max_temp": 30,
            "temperature": 22.0,
            "current_temperature": 24.0,
        },
    )
    cool_live = build_status_telemetry_response(hass, growbox="Dual Climate Tent", language="en")
    cool_chips = [c for c in cool_live["actuators"] if c["entity_id"] == "climate.dual_split"]
    assert len(cool_chips) == 1
    assert cool_chips[0]["role"] == "cooler"

    # 3) Active heater turn_on command wins over live state and produces one heater chip
    heat_cmd = ActuatorCommand(
        actuator_id="climate.dual_split",
        role=ActuatorRole.HEATER,
        turn_on=True,
        level_pct=100.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="temp_low",
    )
    orig_data = coord.data
    coord.data = replace(orig_data, result=replace(orig_data.result, planned_commands=(heat_cmd,)))
    try:
        heat_payload = build_status_telemetry_response(
            hass, growbox="Dual Climate Tent", language="en"
        )
        heat_chips = [
            c for c in heat_payload["actuators"] if c["entity_id"] == "climate.dual_split"
        ]
        assert len(heat_chips) == 1
        assert heat_chips[0]["role"] == "heater"
    finally:
        coord.data = orig_data

    # 4) Cold-boot (coord.data is None) reads live door, CO2, and adapter power sensors directly
    hass.states.async_set(
        "climate.dual_split",
        "heat",
        {
            "hvac_modes": ["off", "heat", "cool"],
            "min_temp": 16,
            "max_temp": 30,
            "temperature": 25.0,
        },
    )
    coord.data = None
    try:
        cold = build_status_telemetry_response(hass, growbox="Dual Climate Tent", language="en")
        assert cold["door_open"] is True
        assert cold["co2_ppm"] == 720
        assert cold["co2_unavailable"] is False
        assert cold["live_power_w"] == 48.0
        assert cold["live_power_unavailable"] is False
        assert cold["live_power_entity_id"] == "sensor.dual_fan_pwr"
        cold_climate = [c for c in cold["actuators"] if c["entity_id"] == "climate.dual_split"]
        assert len(cold_climate) == 1
        assert cold_climate[0]["role"] == "heater"
    finally:
        coord.data = orig_data


async def test_status_telemetry_akf_default_install_and_unavailable_climate_stability(
    hass: HomeAssistant,
) -> None:
    """AKF alert emits at >= 95% even with disabled ER sensor; climate unavailability matches overview."""
    from custom_components.kraut_control.frontend import (
        build_growbox_overview_response,
        build_run_overview_response,
    )

    hass.states.async_set("sensor.akf_t", "24.0")
    hass.states.async_set("sensor.akf_h", "55.0")
    hass.states.async_set("fan.akf_ex", "on", {"percentage": 40})
    entry = make_growbox_entry(
        name="AKF Telemetry Tent",
        temp_sensors=("sensor.akf_t",),
        humidity_sensors=("sensor.akf_h",),
        exhaust_fan="fan.akf_ex",
        carbon_filter_installed=True,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    assert orig_data is not None

    # 1) 99.6% wear (7968 / 8000 h) -> warning (amber), floored 99% (never premature 100%),
    #    even while carbon_filter_wear_hours stays disabled in Entity Registry (default install).
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            counters=replace(orig_data.result.counters, carbon_filter_wear_hours=7968.0),
        ),
    )
    try:
        tel_warn = build_status_telemetry_response(
            hass, growbox="AKF Telemetry Tent", language="en"
        )
        akf_warn = tel_warn.get("carbon_filter_replace")
        assert akf_warn is not None
        assert akf_warn["status"] == "replace"
        assert akf_warn["severity"] == "warning"
        assert akf_warn["entity_id"] is None
        assert akf_warn["navigation_path"] == "/kraut-control/akf_telemetry_tent-journal"
        assert "(99%)" in akf_warn["detail"]

        ov_warn = build_growbox_overview_response(hass, growbox="AKF Telemetry Tent", language="en")
        ov_akf_warn = next(a for a in ov_warn["alerts"] if a["kind"] == "carbon_filter_replace")
        assert ov_akf_warn["severity"] == "warning"
        assert "(99%)" in ov_akf_warn["detail"]

        run_warn = build_run_overview_response(hass, growbox="AKF Telemetry Tent", language="en")
        assert run_warn["carbon_filter"] is not None
        assert run_warn["carbon_filter"]["status"] == "replace"
        assert run_warn["carbon_filter"]["severity"] == "warning"

        # 2) >= 100% overdue (8160 / 8000 h -> 102%) escalates to error (red) across all 3 widgets
        coord.data = replace(
            orig_data,
            result=replace(
                orig_data.result,
                counters=replace(orig_data.result.counters, carbon_filter_wear_hours=8160.0),
            ),
        )
        tel_err = build_status_telemetry_response(hass, growbox="AKF Telemetry Tent", language="de")
        akf_err = tel_err.get("carbon_filter_replace")
        assert akf_err is not None
        assert akf_err["severity"] == "error"
        assert "(102\u00a0%)" in akf_err["detail"]

        ov_err = build_growbox_overview_response(hass, growbox="AKF Telemetry Tent", language="de")
        ov_akf_err = next(a for a in ov_err["alerts"] if a["kind"] == "carbon_filter_replace")
        assert ov_akf_err["severity"] == "error"
        assert "(102\u00a0%)" in ov_akf_err["detail"]

        run_err = build_run_overview_response(hass, growbox="AKF Telemetry Tent", language="de")
        assert run_err["carbon_filter"] is not None
        assert run_err["carbon_filter"]["severity"] == "error"
    finally:
        coord.data = orig_data

    # 3) Unavailable canopy temp + RH entities produce identical stability across Overview, Cockpit, Run
    hass.states.async_set("sensor.akf_telemetry_tent_canopy_temperature", "unavailable")
    hass.states.async_set("sensor.akf_telemetry_tent_canopy_humidity", "unavailable")
    ov_unavail = build_growbox_overview_response(hass, growbox="AKF Telemetry Tent", language="en")
    tel_unavail = build_status_telemetry_response(hass, growbox="AKF Telemetry Tent", language="en")
    run_unavail = build_run_overview_response(hass, growbox="AKF Telemetry Tent", language="en")
    assert ov_unavail["stability_current_pct"] is None
    assert tel_unavail["stability_current_pct"] is None
    assert run_unavail["stability_current_pct"] is None
    assert tel_unavail["stability_level"] == "poor"
    assert run_unavail["stability_level"] == "poor"


async def test_status_telemetry_rich_alerts_grouping_and_cockpit_nav_paths(
    hass: HomeAssistant,
) -> None:
    """Cockpit status_telemetry emits rich grouped alerts with Cockpit-local navigation paths."""
    from custom_components.kraut_control.const import (
        CONF_BURP_ALERT_RH_PCT,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_EC_SENSOR,
        CONF_LEAK_SENSOR,
        SECTION_IRRIGATION_SENSORS,
        SUBENTRY_TYPE_CURING_CONTAINER,
    )
    from custom_components.kraut_control.engine.irrigation import (
        IrrigationZoneStatus,
    )
    from custom_components.kraut_control.engine.models import SafetyEvent

    hass.states.async_set("sensor.al_t", "24.0")
    hass.states.async_set("sensor.al_h", "76.0")
    hass.states.async_set("light.al_led", "on")
    hass.states.async_set("fan.al_ex", "on", {"percentage": 40})
    hass.states.async_set("sensor.al_room_t", "21.0")
    hass.states.async_set("sensor.al_room_h", "72.0")
    hass.states.async_set("binary_sensor.al_leak", "unavailable")
    hass.states.async_set("switch.al_pump1", "off")
    hass.states.async_set("switch.al_pump2", "off")
    hass.states.async_set("sensor.al_ec1", "3.8")
    hass.states.async_set("sensor.al_ec2", "3.9")
    hass.states.async_set("sensor.al_jar1", "66.2")
    hass.states.async_set("sensor.al_jar2", "65.4")

    entry = make_growbox_entry(
        name="Rich Alerts Tent",
        temp_sensors=("sensor.al_t",),
        humidity_sensors=("sensor.al_h",),
        grow_light="light.al_led",
        exhaust_fan="fan.al_ex",
        carbon_filter_installed=True,
        initial_phase="early_flower",
        operating_mode="autopilot",
        options={CONF_LEAK_SENSOR: "binary_sensor.al_leak"},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Add Lung Room, 2 Irrigation Zones, and 2 Curing Jars
    lr_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_flow["flow_id"]),
        {
            CONF_ROOM_NAME: "Alert Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.al_room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.al_room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    for z_name, pump, ec in (
        ("Zone A", "switch.al_pump1", "sensor.al_ec1"),
        ("Zone B", "switch.al_pump2", "sensor.al_ec2"),
    ):
        iz_flow = await hass.config_entries.subentries.async_init(
            (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.config_entries.subentries.async_configure(
            str(iz_flow["flow_id"]),
            {
                CONF_ZONE_NAME: z_name,
                CONF_IRRIGATION_ACTUATOR: pump,
                CONF_SUBSTRATE_TYPE: "coco_rockwool",
                CONF_IRRIGATION_MODE: "interval",
                SECTION_IRRIGATION_SENSORS: {CONF_EC_SENSOR: ec},
            },
        )
    for j_name, rh_eid in (("Jar 1", "sensor.al_jar1"), ("Jar 2", "sensor.al_jar2")):
        jar_flow = await hass.config_entries.subentries.async_init(
            (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.config_entries.subentries.async_configure(
            str(jar_flow["flow_id"]),
            {
                CONF_CONTAINER_NAME: j_name,
                CONF_CONTAINER_HUMIDITY_SENSOR: rh_eid,
                CONF_BURP_ALERT_RH_PCT: 64.0,
            },
        )
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    assert orig_data is not None

    # Lock Zone A so lockout + leak-sensor-unavailable + drift + burp + mold + fault + AKF all fire
    zone_ids = [sub.subentry_id for sub in coord.irrigation_zone_subentries]
    patched_zones = dict(orig_data.irrigation_zones)
    z_a = patched_zones[zone_ids[0]]
    patched_zones[zone_ids[0]] = replace(
        z_a,
        result=replace(
            z_a.result,
            state=replace(z_a.result.state, locked_status=IrrigationZoneStatus.LOCKED_LEAK),
            nutrient_drift_detected=True,
        ),
    )
    z_b = patched_zones[zone_ids[1]]
    patched_zones[zone_ids[1]] = replace(
        z_b,
        telemetry=replace(z_b.telemetry, leak_sensor_unavailable=True),
        result=replace(z_b.result, nutrient_drift_detected=True),
    )

    coord.data = replace(
        orig_data,
        in_startup_grace=False,
        sensor_degraded=True,
        device_fault_reasons=("actuator_unavailable",),
        irrigation_zones=patched_zones,
        result=replace(
            orig_data.result,
            safety_events=(
                *orig_data.result.safety_events,
                SafetyEvent(
                    code="flowering_dark_period_light_on",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="flowering_dark_period_light_on",
                ),
            ),
            counters=replace(orig_data.result.counters, carbon_filter_wear_hours=8100.0),
        ),
    )
    try:
        payload = build_status_telemetry_response(hass, growbox="Rich Alerts Tent", language="en")
        alerts = payload.get("alerts")
        assert alerts is not None
        by_kind = {a["kind"]: a for a in alerts}

        # Off-view navigation alerts route to Devices, Lung Rooms, and Journal respectively
        assert (
            by_kind["device_fault"]["navigation_path"] == "/kraut-control/rich_alerts_tent-devices"
        )
        assert by_kind["device_fault"]["detail"]
        assert (
            by_kind["sensor_degraded"]["navigation_path"]
            == "/kraut-control/rich_alerts_tent-devices"
        )
        assert by_kind["lung_room_mold_risk"]["navigation_path"] == "/kraut-control/lung-rooms"
        assert "%" in by_kind["lung_room_mold_risk"]["detail"]
        assert (
            by_kind["carbon_filter_replace"]["navigation_path"]
            == "/kraut-control/rich_alerts_tent-journal"
        )
        assert payload.get("carbon_filter_replace") is not None

        # On-view Cockpit alerts omit navigation_path (open more-info on entity_id) with rich detail
        for local_kind in (
            "dark_period_light_leak",
            "condensation_risk",
            "irrigation_lockout",
            "leak_sensor_unavailable",
            "reservoir_nutrient_drift",
            "curing_burp_needed",
        ):
            assert local_kind in by_kind
            assert "navigation_path" not in by_kind[local_kind]
            assert by_kind[local_kind]["entity_id"] is not None
            assert by_kind[local_kind]["detail"]

        # Multi-zone drift & multi-jar burp are cleanly grouped in Cockpit alerts
        assert "Zone A" in by_kind["reservoir_nutrient_drift"]["detail"]
        assert "Zone B" in by_kind["reservoir_nutrient_drift"]["detail"]
        assert "Jar 1 (66.2%)" in by_kind["curing_burp_needed"]["detail"]
        assert "Jar 2 (65.4%)" in by_kind["curing_burp_needed"]["detail"]

        # Disabling dark_period_light_leak binary sensor falls back to grow_light entity_id
        from homeassistant.helpers import entity_registry as er

        ent_reg = er.async_get(hass)
        leak_eid = by_kind["dark_period_light_leak"]["entity_id"]
        assert leak_eid is not None
        ent_reg.async_update_entity(leak_eid, disabled_by=er.RegistryEntryDisabler.USER)
        payload_fallback = build_status_telemetry_response(
            hass, growbox="Rich Alerts Tent", language="en"
        )
        fb_leak = next(
            a for a in payload_fallback["alerts"] if a["kind"] == "dark_period_light_leak"
        )
        assert fb_leak["entity_id"] == "light.al_led"
        ent_reg.async_update_entity(leak_eid, disabled_by=None)
    finally:
        coord.data = orig_data


async def test_stability_limiting_factor_reports_sensor_unavailable_between_ticks(
    hass: HomeAssistant,
) -> None:
    """When canopy sensors go unavailable mid-tick, status & run cards report sensor_unavailable."""
    from homeassistant.const import STATE_UNAVAILABLE

    from custom_components.kraut_control.frontend.widgets import build_run_overview_response

    hass.states.async_set("sensor.st_unav_t", "24.0")
    hass.states.async_set("sensor.st_unav_h", "55.0")
    entry = make_growbox_entry(
        name="Sensor Loss Tent",
        temp_sensors=("sensor.st_unav_t",),
        humidity_sensors=("sensor.st_unav_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Simulate both canopy sensors flipping unavailable before the next coordinator tick fires
    hass.states.async_set("sensor.sensor_loss_tent_canopy_temperature", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.sensor_loss_tent_canopy_humidity", STATE_UNAVAILABLE)

    tel = build_status_telemetry_response(hass, growbox="Sensor Loss Tent", language="en")
    assert tel["found"] is True
    assert tel["stability_current_pct"] is None
    assert tel["stability_level"] == "poor"
    assert tel["limiting_factor"] == "sensor_unavailable"

    run = build_run_overview_response(hass, growbox="Sensor Loss Tent", language="en")
    assert run["found"] is True
    assert run["stability_current_pct"] is None
    assert run["stability_level"] == "poor"
    assert run["limiting_factor"] == "sensor_unavailable"

    assert await hass.config_entries.async_unload(entry.entry_id)
