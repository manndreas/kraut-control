"""Full Home Assistant E2E failure-mode, restart, and outage recovery tests."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.light import ColorMode
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import EVENT_CALL_SERVICE
from homeassistant.core import Context, Event, HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.const import (
    CONF_DAILY_MAX_SECONDS,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_POWER_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine import (
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    IrrigationZoneStatus,
    OperatingMode,
    PriorityTier,
    SubstrateType,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.runs.context import run_and_phase_days

from ._helpers import (
    expire_startup_grace,
    make_growbox_entry,
    require_state,
)


class _VirtualHardwareBus:
    """Stateful ``EVENT_CALL_SERVICE`` harness mirroring real actuator state updates.

    Listening on ``EVENT_CALL_SERVICE`` keeps capturing ``switch`` / ``climate`` calls even after
    Home Assistant loads its built-in entity platforms during ``async_forward_entry_setups``.
    """

    def __init__(self, hass: HomeAssistant) -> None:
        self._hass = hass
        self.calls: list[dict[str, Any]] = []
        self.frozen_entities: set[str] = set()
        self._register_noop_services()
        hass.bus.async_listen(EVENT_CALL_SERVICE, self._on_call_service)

    def _register_noop_services(self) -> None:
        async def _noop(_call: ServiceCall) -> None:
            return None

        for domain, services in (
            ("switch", ("turn_on", "turn_off")),
            ("light", ("turn_on", "turn_off")),
            ("fan", ("turn_on", "turn_off", "set_percentage")),
            ("humidifier", ("turn_on", "turn_off", "set_humidity")),
        ):
            for service in services:
                if not self._hass.services.has_service(domain, service):
                    self._hass.services.async_register(domain, service, _noop)

    @callback
    def _on_call_service(self, event: Event[dict[str, Any]]) -> None:
        domain = str(event.data.get("domain", ""))
        service = str(event.data.get("service", ""))
        raw_data = event.data.get("service_data")
        service_data: dict[str, Any] = dict(raw_data) if isinstance(raw_data, dict) else {}
        self.calls.append(
            {
                "domain": domain,
                "service": service,
                "data": service_data,
                "context": event.context,
            }
        )
        for eid in self._entity_ids(service_data):
            self._apply_virtual_state(domain, service, eid, service_data, event.context)

    def _apply_virtual_state(
        self,
        domain: str,
        service: str,
        eid: str,
        service_data: dict[str, Any],
        context: Context,
    ) -> None:
        if domain == "switch" and service in ("turn_on", "turn_off"):
            self._set_if_not_frozen(eid, "on" if service == "turn_on" else "off", {}, context)
        elif domain == "light" and service == "turn_on":
            attrs = dict(self._existing_attrs(eid))
            if "brightness_pct" in service_data:
                attrs["brightness"] = round((float(service_data["brightness_pct"]) / 100.0) * 255.0)
            elif "brightness" in service_data:
                attrs["brightness"] = int(service_data["brightness"])
            else:
                attrs.setdefault("brightness", 255)
            self._set_if_not_frozen(eid, "on", attrs, context)
        elif domain == "light" and service == "turn_off":
            attrs = dict(self._existing_attrs(eid))
            attrs["brightness"] = 0
            self._set_if_not_frozen(eid, "off", attrs, context)
        elif domain == "fan" and service == "turn_on":
            attrs = dict(self._existing_attrs(eid))
            if "percentage" in service_data:
                attrs["percentage"] = int(service_data["percentage"])
            self._set_if_not_frozen(eid, "on", attrs, context)
        elif domain == "fan" and service == "turn_off":
            attrs = dict(self._existing_attrs(eid))
            attrs["percentage"] = 0
            self._set_if_not_frozen(eid, "off", attrs, context)
        elif domain == "fan" and service == "set_percentage":
            attrs = dict(self._existing_attrs(eid))
            pct = int(service_data.get("percentage", 0))
            attrs["percentage"] = pct
            self._set_if_not_frozen(eid, "on" if pct > 0 else "off", attrs, context)
        elif domain == "humidifier" and service in ("turn_on", "turn_off"):
            self._set_if_not_frozen(
                eid,
                "on" if service == "turn_on" else "off",
                dict(self._existing_attrs(eid)),
                context,
            )
        elif domain == "humidifier" and service == "set_humidity":
            attrs = dict(self._existing_attrs(eid))
            attrs["humidity"] = service_data.get("humidity")
            cur = self._hass.states.get(eid)
            self._set_if_not_frozen(eid, cur.state if cur is not None else "on", attrs, context)

    @staticmethod
    def _entity_ids(service_data: dict[str, Any]) -> list[str]:
        raw = service_data.get("entity_id")
        if isinstance(raw, str):
            return [raw]
        if isinstance(raw, list):
            return [str(eid) for eid in raw]
        return []

    def _existing_attrs(self, entity_id: str) -> dict[str, Any]:
        cur = self._hass.states.get(entity_id)
        return dict(cur.attributes) if cur is not None else {}

    def _set_if_not_frozen(
        self,
        entity_id: str,
        state: str,
        attrs: dict[str, Any],
        context: Context,
    ) -> None:
        if entity_id in self.frozen_entities:
            return
        cur = self._hass.states.get(entity_id)
        if cur is not None and cur.state in ("unavailable", "unknown"):
            return
        self._hass.states.async_set(entity_id, state, attrs, context=context)

    def calls_for(
        self,
        entity_id: str,
        *,
        service: str | None = None,
    ) -> list[dict[str, Any]]:
        """Return recorded service calls targeting ``entity_id``."""
        matched: list[dict[str, Any]] = []
        for item in self.calls:
            if service is not None and item["service"] != service:
                continue
            target = item["data"].get("entity_id")
            if target == entity_id or (isinstance(target, list) and entity_id in target):
                matched.append(item)
        return matched


def _binary_sensor_eid(
    hass: HomeAssistant,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> str:
    """Resolve a KrautControl binary sensor entity ID from the entity registry."""
    eid = er.async_get(hass).async_get_entity_id(
        "binary_sensor",
        DOMAIN,
        entity_unique_id(entry_id, key, subentry_id=subentry_id),
    )
    assert eid is not None, f"Missing binary_sensor for {entry_id} / {subentry_id} / {key}"
    return eid


async def _async_setup_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> None:
    """Load ``entry`` and assert it reached ``ConfigEntryState.LOADED``."""
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED


async def _async_unload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> None:
    """Unload ``entry`` cleanly and assert it reached ``ConfigEntryState.NOT_LOADED``."""
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.NOT_LOADED


async def test_e2e_ha_restart_during_flowering_dark_period_cuts_light_and_blocks_user_actions(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Reloading into a flowering dark period cuts a left-on light and blocks light/camera calls."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T17:45:00+00:00")
    hw = _VirtualHardwareBus(hass)

    hass.states.async_set("sensor.dark_t", "23.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.dark_rh", "46.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "light.dark_led",
        "on",
        {"supported_color_modes": [ColorMode.BRIGHTNESS], "brightness": 255},
    )
    hass.states.async_set("switch.dark_led_plug", "on")
    hass.states.async_set("camera.dark_cam", "idle")

    entry = make_growbox_entry(
        name="Dark Guard Tent",
        temp_sensors=("sensor.dark_t",),
        humidity_sensors=("sensor.dark_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        lights_on_time="06:00:00",
        grow_light="light.dark_led",
        grow_light_power_switch="switch.dark_led_plug",
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.dark_cam"}]},
    )
    entry.add_to_hass(hass)
    await _async_setup_entry(hass, entry)

    coord = entry.runtime_data.coordinator
    assert coord.data.result.is_lights_on is True
    # Trigger a 30-min inspection light while lights are still on (expires 18:15, inside dark).
    await coord.async_trigger_inspection_light(minutes=30)
    assert coord.stored_state.inspection_light_until is not None

    # Simulate HA shutdown at 17:50 before the 18:00 lights-off boundary.
    freezer.move_to("2026-06-15T17:50:00+00:00")
    await _async_unload_entry(hass, entry)

    # Simulate 20-min HA downtime crossing lights-off while the smart plug held ON state.
    freezer.move_to("2026-06-15T18:10:00+00:00")
    hass.states.async_set("sensor.dark_t", "20.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.dark_rh", "47.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "light.dark_led",
        "on",
        {"supported_color_modes": [ColorMode.BRIGHTNESS], "brightness": 255},
    )
    hass.states.async_set("switch.dark_led_plug", "on")
    hw.calls.clear()

    # Reload into the guarded flowering dark period (still prior to inspection expiry 18:15).
    await _async_setup_entry(hass, entry)
    reloaded = entry.runtime_data.coordinator

    assert reloaded.data.result.is_lights_on is False
    # Persisted inspection light timer must be auto-cancelled upon entering guarded dark.
    assert reloaded.stored_state.inspection_light_until is None
    # First tick observes the left-on lamp past 2m grace -> P1 dark-period leak alert + cutoff.
    assert any(
        ev.code == "flowering_dark_period_light_on" for ev in reloaded.data.result.safety_events
    )
    leak_bs_eid = _binary_sensor_eid(hass, entry.entry_id, "dark_period_light_leak")
    assert require_state(hass, leak_bs_eid).state == "on"
    assert hw.calls_for("light.dark_led", service="turn_off")
    assert hw.calls_for("switch.dark_led_plug", service="turn_off")
    assert hw.calls_for("light.dark_led", service="turn_on") == []
    assert hw.calls_for("switch.dark_led_plug", service="turn_on") == []
    assert require_state(hass, "light.dark_led").state == "off"
    assert require_state(hass, "switch.dark_led_plug").state == "off"

    # Next tick confirms lamp is now off and clears the dark-period light-leak alert.
    freezer.move_to("2026-06-15T18:11:00+00:00")
    await reloaded.async_refresh()
    assert require_state(hass, leak_bs_eid).state == "off"

    # Manual inspection light and camera snapshot (even allow_dark=True) remain strictly refused.
    with pytest.raises(ServiceValidationError) as insp_err:
        await reloaded.async_trigger_inspection_light(minutes=5)
    assert insp_err.value.translation_key == "dark_period_inspection_blocked"

    with pytest.raises(PermissionError, match="dark_period_flowering_snapshot_blocked"):
        await reloaded.async_capture_snapshot(allow_dark=True)

    assert hw.calls_for("light.dark_led", service="turn_on") == []
    assert hw.calls_for("switch.dark_led_plug", service="turn_on") == []


async def test_e2e_ha_restart_mid_irrigation_pulse_soak_and_vwc_lockout_persist(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Reloading mid-pulse shuts the pump cleanly, preserves soak/budget, and keeps ΔVWC lockout."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T10:00:00+00:00")
    hw = _VirtualHardwareBus(hass)

    hass.states.async_set("sensor.irr_t", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.irr_rh", "50.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.irr_vwc", "28.0", {"unit_of_measurement": "%"})
    hass.states.async_set("switch.irr_pump", "off")

    zone_sub_id = "zone_coco_1"
    entry = make_growbox_entry(
        name="Irrigation Recovery Tent",
        temp_sensors=("sensor.irr_t",),
        humidity_sensors=("sensor.irr_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="06:00:00",
        operating_mode=OperatingMode.AUTOPILOT.value,
        subentries_data=(
            {
                "subentry_id": zone_sub_id,
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "irrigation_zone:zone_1",
                "data": {
                    CONF_ZONE_NAME: "Zone 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_pump",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.irr_vwc",
                    CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL.value,
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                    CONF_INTERVAL_HOURS: 24.0,
                    CONF_PULSE_SECONDS: 30.0,
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: 60.0,
                    CONF_DAILY_MAX_SECONDS: 180.0,
                },
            },
        ),
    )
    entry.add_to_hass(hass)
    await _async_setup_entry(hass, entry)

    coord = entry.runtime_data.coordinator
    zone_rt = coord.data.irrigation_zones[zone_sub_id]
    assert zone_rt.result.status is IrrigationZoneStatus.PULSING
    assert zone_rt.result.state.pulse_started_at == dt_util.utcnow()
    assert require_state(hass, "switch.irr_pump").state == "on"

    # Unload mid-pulse (pump remains physically ON while HA is offline).
    freezer.move_to("2026-06-15T10:00:10+00:00")
    await _async_unload_entry(hass, entry)
    assert require_state(hass, "switch.irr_pump").state == "on"

    # Reload 35s after pulse start (>= 30s pulse duration, < 60s watchdog).
    freezer.move_to("2026-06-15T10:00:35+00:00")
    hw.calls.clear()
    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator

    zone_after_reload = coord.data.irrigation_zones[zone_sub_id]
    assert zone_after_reload.result.status is IrrigationZoneStatus.SOAKING
    assert require_state(hass, "switch.irr_pump").state == "off"
    assert hw.calls_for("switch.irr_pump", service="turn_off")
    saved_daily_s = zone_after_reload.result.state.daily_runtime_seconds
    saved_soak_until = zone_after_reload.result.state.soak_until
    assert saved_daily_s == pytest.approx(35.0, abs=1.0)
    assert saved_soak_until is not None
    assert zone_after_reload.result.state.pulses_in_current_cycle == 1

    # Unload & reload again inside the 4-min soak cooldown -> no re-flooding.
    freezer.move_to("2026-06-15T10:01:30+00:00")
    await _async_unload_entry(hass, entry)
    freezer.move_to("2026-06-15T10:02:00+00:00")
    hw.calls.clear()
    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator

    zone_mid_soak = coord.data.irrigation_zones[zone_sub_id]
    assert zone_mid_soak.result.status is IrrigationZoneStatus.SOAKING
    assert zone_mid_soak.result.state.daily_runtime_seconds == pytest.approx(saved_daily_s, abs=0.1)
    assert zone_mid_soak.result.state.soak_until == saved_soak_until
    assert hw.calls_for("switch.irr_pump", service="turn_on") == []

    # Advance past soak #1 with VWC unchanged (28.0%) -> pulse #2 starts, completes, soaks,
    # then trips Layer 5 ΔVWC lockout (COCO_ROCKWOOL max_unresponsive_pulses == 2).
    freezer.move_to("2026-06-15T10:05:00+00:00")
    hass.states.async_set("sensor.irr_vwc", "28.0", {"unit_of_measurement": "%"})
    await coord.async_refresh()
    assert coord.data.irrigation_zones[zone_sub_id].result.status is IrrigationZoneStatus.PULSING

    freezer.move_to("2026-06-15T10:05:35+00:00")
    await coord.async_refresh()
    assert coord.data.irrigation_zones[zone_sub_id].result.status is IrrigationZoneStatus.SOAKING
    assert coord.data.irrigation_zones[zone_sub_id].result.state.pulses_in_current_cycle == 2

    freezer.move_to("2026-06-15T10:10:00+00:00")
    hass.states.async_set("sensor.irr_vwc", "28.0", {"unit_of_measurement": "%"})
    await coord.async_refresh()
    assert (
        coord.data.irrigation_zones[zone_sub_id].result.status
        is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE
    )

    # Unload & reload 30 min later -> ΔVWC lockout survives reload and blocks manual watering.
    await _async_unload_entry(hass, entry)
    freezer.move_to("2026-06-15T10:40:00+00:00")
    hass.states.async_set("sensor.irr_vwc", "28.0", {"unit_of_measurement": "%"})
    hw.calls.clear()
    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator

    locked_rt = coord.data.irrigation_zones[zone_sub_id]
    assert locked_rt.result.status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE
    assert locked_rt.result.state.locked_status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE
    assert require_state(hass, "switch.irr_pump").state == "off"
    assert hw.calls_for("switch.irr_pump", service="turn_on") == []
    lockout_bs_eid = _binary_sensor_eid(
        hass,
        entry.entry_id,
        "irrigation_lockout",
        subentry_id=zone_sub_id,
    )
    assert require_state(hass, lockout_bs_eid).state == "on"

    with pytest.raises(ServiceValidationError) as water_err:
        await coord.async_water_zone_now(zone_sub_id)
    assert water_err.value.translation_key == "irrigation_zone_locked_blocked"


async def test_e2e_ha_restart_long_outage_mid_pulse_trips_p0_watchdog(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """HA downtime exceeding max_pulse_watchdog_seconds mid-pulse trips P0 cutoff and persists."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T10:00:00+00:00")
    hw = _VirtualHardwareBus(hass)

    hass.states.async_set("sensor.wd_t", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.wd_rh", "50.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.wd_vwc", "28.0", {"unit_of_measurement": "%"})
    hass.states.async_set("switch.wd_pump", "off")

    zone_sub_id = "zone_wd_1"
    entry = make_growbox_entry(
        name="Watchdog Tent",
        temp_sensors=("sensor.wd_t",),
        humidity_sensors=("sensor.wd_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="06:00:00",
        operating_mode=OperatingMode.AUTOPILOT.value,
        subentries_data=(
            {
                "subentry_id": zone_sub_id,
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone Watchdog",
                "unique_id": "irrigation_zone:zone_wd",
                "data": {
                    CONF_ZONE_NAME: "Zone Watchdog",
                    CONF_IRRIGATION_ACTUATOR: "switch.wd_pump",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.wd_vwc",
                    CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                    CONF_INTERVAL_HOURS: 24.0,
                    CONF_PULSE_SECONDS: 25.0,
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: 60.0,
                    CONF_DAILY_MAX_SECONDS: 180.0,
                },
            },
        ),
    )
    entry.add_to_hass(hass)
    await _async_setup_entry(hass, entry)
    assert require_state(hass, "switch.wd_pump").state == "on"

    # Unload mid-pulse and keep HA offline for 90s (past the 60s P0 pulse watchdog).
    await _async_unload_entry(hass, entry)
    freezer.move_to("2026-06-15T10:01:30+00:00")
    hw.calls.clear()

    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator
    wd_rt = coord.data.irrigation_zones[zone_sub_id]
    assert wd_rt.result.status is IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
    assert any(ev.code == "irrigation_pulse_watchdog" for ev in wd_rt.result.safety_events)
    assert require_state(hass, "switch.wd_pump").state == "off"
    assert hw.calls_for("switch.wd_pump", service="turn_off")

    # Lockout survives a second reload without re-energizing the pump.
    await _async_unload_entry(hass, entry)
    freezer.move_to("2026-06-15T10:05:00+00:00")
    hw.calls.clear()
    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator
    assert (
        coord.data.irrigation_zones[zone_sub_id].result.status
        is IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
    )
    assert hw.calls_for("switch.wd_pump", service="turn_on") == []


async def test_e2e_ha_restart_with_unavailable_and_stale_climate_sensors_grace_and_recovery(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Unavailable/stale sensors engage P1 fail-safe during grace and recover cleanly to AUTOPILOT."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T10:00:00+00:00")
    hw = _VirtualHardwareBus(hass)

    hass.states.async_set("sensor.zig_t", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.zig_rh", "50.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "light.zig_led",
        "on",
        {"supported_color_modes": [ColorMode.BRIGHTNESS], "brightness": 255},
    )
    hass.states.async_set(
        "fan.zig_exhaust",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 25},
    )
    hass.states.async_set("switch.zig_heater", "off")
    hass.states.async_set("humidifier.zig_hum", "off")

    entry = make_growbox_entry(
        name="Radio Outage Tent",
        temp_sensors=("sensor.zig_t",),
        humidity_sensors=("sensor.zig_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="06:00:00",
        grow_light="light.zig_led",
        exhaust_fan="fan.zig_exhaust",
        heater="switch.zig_heater",
        humidifier="humidifier.zig_hum",
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    entry.add_to_hass(hass)
    await _async_setup_entry(hass, entry)

    coord = entry.runtime_data.coordinator
    assert coord.data.result.status is ControllerStatus.OPTIMAL

    # Unload and simulate a Zigbee/radio outage during restart (canopy temp unavailable).
    await _async_unload_entry(hass, entry)
    freezer.move_to("2026-06-15T10:02:00+00:00")
    hass.states.async_set("sensor.zig_t", "unavailable")
    hass.states.async_set("sensor.zig_rh", "42.0", {"unit_of_measurement": "%"})
    hw.calls.clear()

    # Re-arm startup grace to mirror a fresh Home Assistant boot and record activity events.
    grace_activities: list[Event[Any]] = []
    unsub_act = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, grace_activities.append)
    try:
        coord.startup_grace.async_start()
        await _async_setup_entry(hass, entry)
        coord = entry.runtime_data.coordinator

        fault_bs_eid = _binary_sensor_eid(hass, entry.entry_id, "device_fault")
        # During startup grace: fault alarms and missing-temp P1 fail-safes are suppressed so cold
        # boots produce zero false alerts or light/exhaust glitches while blind appliances stay OFF.
        assert coord.data.in_startup_grace is True
        assert coord.data.device_fault_reasons == ()
        assert require_state(hass, fault_bs_eid).state == "off"
        assert not any(
            ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events
        )
        assert coord.data.result.status is ControllerStatus.OUT_OF_RANGE
        assert coord.data.result.active_priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
        led_state = require_state(hass, "light.zig_led")
        assert led_state.state == "on"
        assert int(led_state.attributes["brightness"]) == 255
        assert int(require_state(hass, "fan.zig_exhaust").attributes["percentage"]) == 25
        assert require_state(hass, "switch.zig_heater").state == "off"
        assert require_state(hass, "humidifier.zig_hum").state == "off"
        assert hw.calls_for("switch.zig_heater", service="turn_on") == []
        assert hw.calls_for("humidifier.zig_hum", service="turn_on") == []
        assert grace_activities == []
    finally:
        unsub_act()

    # Once startup grace expires (after >= 60 s elapsed), missing-temp P1 fail-safes and
    # sensor_degraded fire immediately on the very first post-grace tick.
    expire_startup_grace(coord)
    freezer.move_to("2026-06-15T10:04:00+00:00")
    await coord.async_refresh()
    assert coord.data.in_startup_grace is False
    assert "sensor_degraded" in coord.data.device_fault_reasons
    assert require_state(hass, fault_bs_eid).state == "on"
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events)
    assert coord.data.result.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert int(require_state(hass, "light.zig_led").attributes["brightness"]) <= round(0.72 * 255)
    assert int(require_state(hass, "fan.zig_exhaust").attributes["percentage"]) >= 40
    assert require_state(hass, "switch.zig_heater").state == "off"
    assert require_state(hass, "humidifier.zig_hum").state == "off"

    # Now simulate a frozen/stale sensor exceeding DEFAULT_SENSOR_STALENESS_SECONDS across reload.
    hass.states.async_set("sensor.zig_t", "24.5", {"unit_of_measurement": "°C"})
    await _async_unload_entry(hass, entry)
    freezer.move_to(dt_util.utcnow() + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 120))
    hass.states.async_set("sensor.zig_rh", "48.0", {"unit_of_measurement": "%"})
    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator
    assert coord.data.in_startup_grace is False
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events)
    assert "sensor_stale" in coord.data.device_fault_reasons
    assert require_state(hass, "switch.zig_heater").state == "off"

    # Radio telemetry recovers with fresh in-band readings -> clean return to AUTOPILOT OPTIMAL.
    freezer.move_to(dt_util.utcnow() + timedelta(minutes=1))
    hass.states.async_set("sensor.zig_t", "24.4", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.zig_rh", "50.0", {"unit_of_measurement": "%"})
    await coord.async_refresh()

    assert coord.data.device_fault_reasons == ()
    assert require_state(hass, fault_bs_eid).state == "off"
    assert not any(
        ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events
    )
    assert coord.stored_state.operating_mode is OperatingMode.AUTOPILOT
    assert coord.data.result.status is ControllerStatus.OPTIMAL
    assert int(require_state(hass, "light.zig_led").attributes["brightness"]) == 255


async def test_e2e_ha_restart_preserves_manual_holds_exclusions_and_recovers_actuator_fault(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Manual holds, exclusions, and unavailable-actuator faults survive reload and recover."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T10:00:00+00:00")
    hw = _VirtualHardwareBus(hass)

    hass.states.async_set("sensor.ov_t", "21.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.ov_rh", "25.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "fan.ov_exhaust",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 20},
    )
    hass.states.async_set("switch.ov_heater", "off")
    hass.states.async_set("humidifier.ov_hum", "off")

    entry = make_growbox_entry(
        name="Override Recovery Tent",
        temp_sensors=("sensor.ov_t",),
        humidity_sensors=("sensor.ov_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="06:00:00",
        exhaust_fan="fan.ov_exhaust",
        heater="switch.ov_heater",
        humidifier="humidifier.ov_hum",
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    entry.add_to_hass(hass)
    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator
    expire_startup_grace(coord, include_override_settle=True, clear_pending_echoes=True)

    # 1) Human manually adjusts fan.ov_exhaust -> latches 30-min hold (until 10:30).
    hass.states.async_set(
        "fan.ov_exhaust",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 75},
        context=Context(user_id="grower_1"),
    )
    await hass.async_block_till_done()
    assert coord.override_tracker.is_on_hold("fan.ov_exhaust")

    # 2) Grower excludes switch.ov_heater for 45 min (until 10:45).
    await coord.async_set_actuator_exclusion(
        "switch.ov_heater",
        excluded=True,
        duration_minutes=45,
    )
    assert coord.override_tracker.is_excluded("switch.ov_heater")

    # 3) Humidifier drops offline (must NOT latch a manual hold; surfaces actuator_unavailable).
    hass.states.async_set("humidifier.ov_hum", "unavailable")
    await hass.async_block_till_done()
    assert not coord.override_tracker.is_on_hold("humidifier.ov_hum")
    await coord.async_refresh()
    assert "actuator_unavailable" in coord.data.device_fault_reasons
    assert "humidifier.ov_hum" in coord.data.device_fault_entities

    # Unload at 10:05 and reload at 10:15 (both hold & exclusion still unexpired).
    freezer.move_to("2026-06-15T10:05:00+00:00")
    await _async_unload_entry(hass, entry)
    freezer.move_to("2026-06-15T10:15:00+00:00")
    hass.states.async_set("sensor.ov_t", "21.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.ov_rh", "25.0", {"unit_of_measurement": "%"})
    hass.states.async_set("switch.ov_heater", "off")
    hw.calls.clear()

    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator

    assert coord.override_tracker.is_on_hold("fan.ov_exhaust")
    assert coord.override_tracker.is_excluded("switch.ov_heater")
    assert not coord.override_tracker.is_on_hold("humidifier.ov_hum")
    # Routine P3 commands must not override the held fan or excluded heater on reload.
    assert hw.calls_for("fan.ov_exhaust") == []
    assert hw.calls_for("switch.ov_heater") == []
    assert "actuator_unavailable" in coord.data.device_fault_reasons
    assert "humidifier.ov_hum" in coord.data.device_fault_entities

    # Bring humidifier back online -> actuator_unavailable clears immediately; once the 180s
    # min-off cycle guard from state recovery elapses, humidification resumes automatically.
    hass.states.async_set("humidifier.ov_hum", "off")
    freezer.move_to("2026-06-15T10:19:00+00:00")
    # HardwareAdapter rate-limiting uses real time.monotonic (unaffected by freezegun),
    # so backdate the adapter's write timestamp to mirror the 4-min wall-clock step.
    hum_adapter = coord.adapters["humidifier.ov_hum"]
    if hum_adapter._last_write_monotonic is not None:
        hum_adapter._last_write_monotonic -= 240.0
    hw.calls.clear()
    await coord.async_refresh()
    assert "actuator_unavailable" not in coord.data.device_fault_reasons
    assert hw.calls_for("humidifier.ov_hum", service="turn_on")
    assert require_state(hass, "humidifier.ov_hum").state == "on"

    # Advance past both hold (10:30) and exclusion (10:45) expiry -> autopilot resumes control.
    freezer.move_to("2026-06-15T10:50:00+00:00")
    hass.states.async_set("sensor.ov_t", "21.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.ov_rh", "25.0", {"unit_of_measurement": "%"})
    hw.calls.clear()
    await coord.async_refresh()

    assert not coord.override_tracker.is_on_hold("fan.ov_exhaust")
    assert not coord.override_tracker.is_excluded("switch.ov_heater")
    assert hw.calls_for("fan.ov_exhaust")
    assert hw.calls_for("switch.ov_heater", service="turn_on")
    assert require_state(hass, "switch.ov_heater").state == "on"


async def test_e2e_ha_power_loss_prolonged_downtime_catches_up_schedule_without_corrupting_counters(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Multi-hour power loss across lights-off and lights-on catches up cleanly without spikes."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T10:00:00+00:00")
    hw = _VirtualHardwareBus(hass)

    hass.states.async_set("sensor.pl_t", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.pl_rh", "50.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "light.pl_led",
        "on",
        {"supported_color_modes": [ColorMode.BRIGHTNESS], "brightness": 255},
    )
    hass.states.async_set(
        "sensor.pl_power_w",
        "250.0",
        {"unit_of_measurement": "W", "device_class": "power"},
    )

    entry = make_growbox_entry(
        name="Power Loss Tent",
        temp_sensors=("sensor.pl_t",),
        humidity_sensors=("sensor.pl_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        phase_day=5,
        lights_on_time="06:00:00",
        grow_light="light.pl_led",
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={
            CONF_POWER_SENSOR: "sensor.pl_power_w",
            CONF_NOMINAL_PPFD_UMOL: 800.0,
        },
    )
    entry.add_to_hass(hass)
    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator

    # Run normal daytime ticks to accumulate DLI and run energy on Day 5.
    for minute in (5, 10):
        freezer.move_to(f"2026-06-15T10:{minute:02d}:00+00:00")
        hass.states.async_set("sensor.pl_t", "24.5", {"unit_of_measurement": "°C"})
        hass.states.async_set("sensor.pl_rh", "50.0", {"unit_of_measurement": "%"})
        await coord.async_refresh()

    dli_before = coord.stored_state.counters.accumulated_dli_mol_m2_d
    energy_before = coord.stored_state.counters.energy.energy_kwh_current_run
    phase_started_at = coord.stored_state.counters.phase_started_at
    run_started_at = coord.stored_state.counters.run_started_at
    assert dli_before > 0.0
    assert energy_before > 0.0
    assert run_and_phase_days(coord.stored_state, dt_util.utcnow()) == (5, 5)

    # Outage 1: 9h40m downtime spanning the 18:00 lights-off transition (light stayed ON).
    await _async_unload_entry(hass, entry)
    freezer.move_to("2026-06-15T19:50:00+00:00")
    hass.states.async_set("sensor.pl_t", "20.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.pl_rh", "48.0", {"unit_of_measurement": "%"})
    hw.calls.clear()

    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator
    assert coord.data.result.is_lights_on is False
    assert hw.calls_for("light.pl_led", service="turn_off")
    assert require_state(hass, "light.pl_led").state == "off"
    # Capped dt (<= 600s) prevents multi-hour energy/DLI spikes during prolonged outages.
    assert coord.stored_state.counters.accumulated_dli_mol_m2_d == pytest.approx(dli_before)
    assert coord.stored_state.counters.energy.energy_kwh_current_run <= energy_before + 0.05
    assert coord.stored_state.counters.phase_started_at == phase_started_at
    assert coord.stored_state.counters.run_started_at == run_started_at
    assert run_and_phase_days(coord.stored_state, dt_util.utcnow()) == (5, 5)

    # Outage 2: 14h40m overnight downtime spanning next morning's 06:00 lights-on & Day 6 rollover.
    hass.states.async_set("sensor.pl_power_w", "0.0", {"unit_of_measurement": "W"})
    freezer.move_to("2026-06-15T19:55:00+00:00")
    await _async_unload_entry(hass, entry)

    freezer.move_to("2026-06-16T10:35:00+00:00")
    hass.states.async_set("sensor.pl_t", "24.2", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.pl_rh", "50.0", {"unit_of_measurement": "%"})
    hw.calls.clear()

    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator
    assert coord.data.result.is_lights_on is True
    assert hw.calls_for("light.pl_led", service="turn_on")
    assert require_state(hass, "light.pl_led").state == "on"
    # Crossing lights-on resets yesterday's DLI and credits at most the capped 10-min tick.
    new_dli = coord.stored_state.counters.accumulated_dli_mol_m2_d
    assert 0.0 < new_dli < 1.0
    assert coord.stored_state.counters.phase_started_at == phase_started_at
    assert coord.stored_state.counters.run_started_at == run_started_at
    assert run_and_phase_days(coord.stored_state, dt_util.utcnow()) == (6, 6)


async def test_e2e_cold_boot_late_sensors_and_runtime_brief_glitch_zero_false_activity(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cold boot with late sensors and 30 s runtime unavailable glitches produce zero false P1/activity."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T10:00:00+00:00")
    hw = _VirtualHardwareBus(hass)

    # Start with all temp sensors unavailable (mimicking HA boot before integrations load).
    hass.states.async_set("sensor.cb_t", "unavailable")
    hass.states.async_set("sensor.cb_rh", "unavailable")
    hass.states.async_set(
        "light.cb_led",
        "on",
        {"supported_color_modes": [ColorMode.BRIGHTNESS], "brightness": 255},
    )
    hass.states.async_set(
        "fan.cb_exhaust",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 25},
    )

    activities: list[Event[Any]] = []
    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, activities.append)
    try:
        entry = make_growbox_entry(
            name="Cold Boot Tent",
            temp_sensors=("sensor.cb_t",),
            humidity_sensors=("sensor.cb_rh",),
            genetics_type=GeneticsType.PHOTOPERIOD.value,
            initial_phase=GrowthPhase.EARLY_FLOWER.value,
            lights_on_time="06:00:00",
            grow_light="light.cb_led",
            exhaust_fan="fan.cb_exhaust",
            operating_mode=OperatingMode.AUTOPILOT.value,
        )
        entry.add_to_hass(hass)
        await _async_setup_entry(hass, entry)
        coord = entry.runtime_data.coordinator

        # Cold boot tick during startup grace: zero P1 events, zero activity events, no derating.
        assert coord.data.in_startup_grace is True
        assert not any(
            ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events
        )
        assert int(require_state(hass, "light.cb_led").attributes["brightness"]) == 255
        assert int(require_state(hass, "fan.cb_exhaust").attributes["percentage"]) == 25
        assert activities == []

        # Sensors arrive 15 s later while still in grace -> OPTIMAL with zero activity noise.
        freezer.move_to("2026-06-15T10:00:15+00:00")
        hass.states.async_set("sensor.cb_t", "24.5", {"unit_of_measurement": "°C"})
        hass.states.async_set("sensor.cb_rh", "50.0", {"unit_of_measurement": "%"})
        await coord.async_refresh()
        assert coord.data.result.status is ControllerStatus.OPTIMAL
        assert activities == []

        # Leave startup grace, drive warm cooling so exhaust settles above odor baseline (e.g. > 35%).
        expire_startup_grace(coord)
        freezer.move_to("2026-06-15T10:02:00+00:00")
        hass.states.async_set("sensor.cb_t", "26.5", {"unit_of_measurement": "°C"})
        hass.states.async_set("sensor.cb_rh", "50.0", {"unit_of_measurement": "%"})
        await coord.async_refresh()
        active_exh_pct = int(require_state(hass, "fan.cb_exhaust").attributes["percentage"])
        assert active_exh_pct > 30
        activities.clear()
        hw.calls.clear()

        # Brief 30 s unavailable glitch in normal runtime: held smoothly, zero activity/writes.
        freezer.move_to("2026-06-15T10:02:30+00:00")
        hass.states.async_set("sensor.cb_t", "unavailable")
        await coord.async_refresh()
        assert not any(
            ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events
        )
        assert int(require_state(hass, "light.cb_led").attributes["brightness"]) == 255
        assert int(require_state(hass, "fan.cb_exhaust").attributes["percentage"]) == active_exh_pct
        assert activities == []
        assert hw.calls == []

        # Sensor recovers before 60 s -> clean return, still zero false P1 alerts.
        freezer.move_to("2026-06-15T10:03:00+00:00")
        hass.states.async_set("sensor.cb_t", "24.5", {"unit_of_measurement": "°C"})
        await coord.async_refresh()
        assert coord.data.result.status is ControllerStatus.OPTIMAL
        assert coord.stored_state.counters.climate_loop.missing_temp_since_utc is None
        assert not any(
            ev.data.get("reason_key") == "canopy_temp_sensor_missing" for ev in activities
        )
    finally:
        unsub()


async def test_e2e_mixed_stale_and_unavailable_temp_probes_still_debounces_60s(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """When one spare temp probe is stale and the primary probe briefly drops unavailable, 60 s debounce applies."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T10:00:00+00:00")
    _VirtualHardwareBus(hass)

    hass.states.async_set("sensor.mix_primary_t", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.mix_spare_t", "24.2", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.mix_rh", "50.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "light.mix_led",
        "on",
        {"supported_color_modes": [ColorMode.BRIGHTNESS], "brightness": 255},
    )
    hass.states.async_set(
        "fan.mix_exhaust",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 35},
    )

    entry = make_growbox_entry(
        name="Mixed Probe Tent",
        temp_sensors=("sensor.mix_primary_t", "sensor.mix_spare_t"),
        humidity_sensors=("sensor.mix_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="06:00:00",
        grow_light="light.mix_led",
        exhaust_fan="fan.mix_exhaust",
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    entry.add_to_hass(hass)
    await _async_setup_entry(hass, entry)
    coord = entry.runtime_data.coordinator
    expire_startup_grace(coord)

    # Advance > 60 min while keeping primary fresh so spare becomes stale.
    freezer.move_to("2026-06-15T11:05:00+00:00")
    hass.states.async_set("sensor.mix_primary_t", "24.6", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.mix_rh", "50.5", {"unit_of_measurement": "%"})
    await coord.async_refresh()
    assert coord.data.result.status is ControllerStatus.OPTIMAL

    # Primary probe briefly drops to unavailable -> NOT all probes stale/implausible -> 60 s debounce applies!
    freezer.move_to("2026-06-15T11:05:30+00:00")
    hass.states.async_set("sensor.mix_primary_t", "unavailable")
    await coord.async_refresh()
    assert not any(
        ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events
    )
    assert int(require_state(hass, "light.mix_led").attributes["brightness"]) == 255

    # After 60 s without recovery -> P1 failsafe engages cleanly.
    freezer.move_to("2026-06-15T11:06:30+00:00")
    await coord.async_refresh()
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events)
    assert int(require_state(hass, "light.mix_led").attributes["brightness"]) <= round(0.72 * 255)
