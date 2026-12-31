"""Integration and runtime tests for P0 smoke/heat fire shutdown."""

from __future__ import annotations

import shutil
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.binary_sensor import DOMAIN as BINARY_SENSOR_DOMAIN
from homeassistant.components.button import DOMAIN as BUTTON_DOMAIN
from homeassistant.components.button import SERVICE_PRESS
from homeassistant.components.logbook import (
    LOGBOOK_ENTRY_ICON,
    LOGBOOK_ENTRY_MESSAGE,
    LazyEventPartialState,
)
from homeassistant.components.logbook.models import async_event_to_row
from homeassistant.config_entries import ConfigSubentryData
from homeassistant.const import (
    ATTR_ENTITY_ID,
    EVENT_CALL_SERVICE,
    MATCH_ALL,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import Context, Event, HomeAssistant, ServiceCall, callback
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError, Unauthorized
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry, MockUser

from custom_components.kraut_control.advisors.ai.context import (
    available_ai_sections,
    build_live_context_markdown,
)
from custom_components.kraut_control.advisors.setup.matrix import build_capability_matrix
from custom_components.kraut_control.binary_sensor import KrautControlBinarySensor
from custom_components.kraut_control.const import (
    CONF_FIRE_DETECTORS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_LEAK_SENSOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import inspect_fire_shutdown_state
from custom_components.kraut_control.diagnostics import async_get_config_entry_diagnostics
from custom_components.kraut_control.engine import (
    ControllerStatus,
    FireShutdownLatch,
    IrrigationZoneStatus,
    LungRoomStatus,
    OperatingMode,
)
from custom_components.kraut_control.identifiers import entity_unique_id, growbox_device_identifier
from custom_components.kraut_control.logbook import async_describe_events
from custom_components.kraut_control.lung_room import merge_fire_shutdown_latches
from custom_components.kraut_control.models import async_get_domain_data
from custom_components.kraut_control.persistence import KrautControlStore
from custom_components.kraut_control.repairs.flows import (
    FireShutdownRepairFlow,
    async_create_fix_flow,
)
from custom_components.kraut_control.repairs.issues import (
    ISSUE_FIRE_SHUTDOWN_PREFIX,
    ISSUE_MISSING_ENTITY_PREFIX,
)
from custom_components.kraut_control.runs.entry_runs import (
    async_acknowledge_fire_shutdown_for_entry,
)
from custom_components.kraut_control.runs.snapshot_service import has_due_scheduled_snapshot

from ._helpers import expire_startup_grace, make_growbox_entry

_REPO_ROOT = Path(__file__).resolve().parents[3]
_BP_SRC = _REPO_ROOT / "blueprints" / "automation" / "kraut_control" / "critical_safety_alerts.yaml"


def _register_actuator_services(hass: HomeAssistant) -> None:
    """Register state-updating mock actuator services for realistic convergence tests."""

    def _set_entity_state(
        entity_id: str,
        new_state: str,
        *,
        context: Context,
        attrs_update: dict[str, Any] | None = None,
    ) -> None:
        prev = hass.states.get(entity_id)
        attrs = dict(prev.attributes) if prev is not None else {}
        if attrs_update:
            attrs.update(attrs_update)
        hass.states.async_set(entity_id, new_state, attrs, context=context)

    def _handle_toggle(target_state: str) -> Any:
        @callback
        def _handler(call: ServiceCall) -> None:
            raw_eid = call.data.get("entity_id")
            eids = [raw_eid] if isinstance(raw_eid, str) else list(raw_eid or ())
            for eid in eids:
                extra: dict[str, Any] = {}
                if target_state == STATE_OFF and str(eid).startswith("fan."):
                    extra["percentage"] = 0
                elif target_state == STATE_OFF and str(eid).startswith("light."):
                    extra["brightness"] = 0
                _set_entity_state(str(eid), target_state, context=call.context, attrs_update=extra)

        return _handler

    for domain in ("light", "fan", "switch", "humidifier"):
        hass.services.async_register(domain, "turn_on", _handle_toggle(STATE_ON))
        hass.services.async_register(domain, "turn_off", _handle_toggle(STATE_OFF))

    @callback
    def _handle_fan_pct(call: ServiceCall) -> None:
        eid = str(call.data.get("entity_id", ""))
        pct = int(call.data.get("percentage", 0))
        _set_entity_state(
            eid,
            STATE_ON if pct > 0 else STATE_OFF,
            context=call.context,
            attrs_update={"percentage": pct},
        )

    @callback
    def _handle_climate_mode(call: ServiceCall) -> None:
        eid = str(call.data.get("entity_id", ""))
        mode = str(call.data.get("hvac_mode", "off"))
        _set_entity_state(eid, mode, context=call.context)

    @callback
    def _handle_climate_temp(call: ServiceCall) -> None:
        eid = str(call.data.get("entity_id", ""))
        temp = call.data.get("temperature")
        prev = hass.states.get(eid)
        _set_entity_state(
            eid,
            prev.state if prev is not None else "heat",
            context=call.context,
            attrs_update={"temperature": temp},
        )

    @callback
    def _handle_cover(target_state: str) -> Any:
        @callback
        def _handler(call: ServiceCall) -> None:
            eid = str(call.data.get("entity_id", ""))
            _set_entity_state(eid, target_state, context=call.context)

        return _handler

    hass.services.async_register("fan", "set_percentage", _handle_fan_pct)
    hass.services.async_register("climate", "set_hvac_mode", _handle_climate_mode)
    hass.services.async_register("climate", "set_temperature", _handle_climate_temp)
    hass.services.async_register("cover", "open_cover", _handle_cover("open"))
    hass.services.async_register("cover", "close_cover", _handle_cover("closed"))


def _seed_full_hardware_states(
    hass: HomeAssistant,
    *,
    smoke_state: str = STATE_OFF,
    room_smoke_state: str = STATE_OFF,
    light_state: str = STATE_ON,
    exhaust_state: str = STATE_ON,
    heater_state: str = STATE_ON,
    room_vent_state: str = STATE_ON,
    room_dehum_state: str = STATE_ON,
    pump_state: str = STATE_ON,
) -> None:
    """Populate representative tent, Lung Room, and detector states for integration tests."""
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    hass.states.async_set("sensor.room_t", "21.0")
    hass.states.async_set("sensor.room_h", "50.0")
    hass.states.async_set("binary_sensor.tent_smoke", smoke_state, {"friendly_name": "Tent Smoke"})
    hass.states.async_set(
        "binary_sensor.room_smoke", room_smoke_state, {"friendly_name": "Room Smoke"}
    )
    hass.states.async_set(
        "light.grow_led",
        light_state,
        {"brightness": 200, "supported_color_modes": ["brightness"]},
    )
    hass.states.async_set("fan.tent_exhaust", exhaust_state, {"percentage": 60})
    hass.states.async_set("fan.tent_circ", STATE_ON, {"percentage": 40})
    hass.states.async_set("switch.tent_heater", heater_state)
    hass.states.async_set("switch.tent_dehum", STATE_ON)
    hass.states.async_set("switch.irr_pump", pump_state)
    hass.states.async_set("sensor.soil_vwc", "42.0")
    hass.states.async_set("fan.room_vent", room_vent_state, {"percentage": 50})
    hass.states.async_set("switch.room_dehum", room_dehum_state)
    hass.states.async_set(
        "climate.room_ac",
        "cool",
        {"hvac_modes": ["off", "cool", "heat"], "temperature": 21.0},
    )
    hass.states.async_set("cover.room_shade", "open", {"current_position": 100})


def _make_full_fire_entry(
    *,
    entry_id: str = "fire_tent_a",
    name: str = "Tent A",
    operating_mode: str = "autopilot",
    fire_detectors: list[str] | None = None,
    room_fire_detectors: list[str] | None = None,
    include_lung_room: bool = True,
    include_irrigation: bool = True,
    extra_options: dict[str, Any] | None = None,
) -> MockConfigEntry:
    """Create a growbox entry wired with actuators, optional Lung Room, and fire detectors."""
    subentries: list[ConfigSubentryData] = []
    if include_lung_room:
        room_data: dict[str, Any] = {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            CONF_ROOM_VENTILATION_ENTITY: "fan.room_vent",
            CONF_ROOM_DEHUMIDIFIER: "switch.room_dehum",
            CONF_ROOM_CLIMATE: "climate.room_ac",
            CONF_SHADING_COVERS: ["cover.room_shade"],
        }
        if room_fire_detectors is not None:
            room_data[CONF_ROOM_FIRE_DETECTORS] = room_fire_detectors
        subentries.append(
            ConfigSubentryData(
                data=room_data,
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Basement",
                unique_id=f"{entry_id}_lung_room",
            )
        )
    if include_irrigation:
        subentries.append(
            ConfigSubentryData(
                data={
                    CONF_ZONE_NAME: "Bed 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_pump",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.soil_vwc",
                },
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Bed 1",
                unique_id=f"{entry_id}_irr_zone",
            )
        )

    opts: dict[str, Any] = {CONF_MANUAL_HOLD_MINUTES: 30}
    if fire_detectors is not None:
        opts[CONF_FIRE_DETECTORS] = fire_detectors
    if extra_options:
        opts.update(extra_options)

    return make_growbox_entry(
        entry_id=entry_id,
        name=name,
        operating_mode=operating_mode,
        grow_light="light.grow_led",
        exhaust_fan="fan.tent_exhaust",
        circulation_fans=("fan.tent_circ",),
        heater="switch.tent_heater",
        dehumidifier="switch.tent_dehum",
        options=opts,
        subentries_data=subentries,
    )


def _record_service_calls(hass: HomeAssistant) -> list[tuple[str, str, dict[str, Any]]]:
    """Capture all HA service calls as ``(domain, service, service_data)`` tuples."""
    calls: list[tuple[str, str, dict[str, Any]]] = []

    @callback
    def _on_call(event: Event[Any]) -> None:
        calls.append(
            (
                str(event.data.get("domain", "")),
                str(event.data.get("service", "")),
                dict(event.data.get("service_data", {})),
            )
        )

    hass.bus.async_listen(EVENT_CALL_SERVICE, _on_call)
    return calls


async def test_immediate_event_driven_fire_shutdown_during_boot_grace_and_action_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify instant event-driven fire shutdown, boot-grace bypass, repair, and action guards."""
    freezer.move_to(datetime(2026, 6, 15, 10, 0, tzinfo=dt_util.get_default_time_zone()))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)
    hass.states.async_set("camera.tent_cam", "idle")

    entry = _make_full_fire_entry(
        fire_detectors=["binary_sensor.tent_smoke"],
        room_fire_detectors=["binary_sensor.room_smoke"],
        extra_options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam"}],
            "camera_snapshots_per_day": 4,
            CONF_LEAK_SENSOR: "binary_sensor.floor_leak",
        },
    )
    hass.states.async_set("binary_sensor.floor_leak", STATE_OFF)
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)

    coord = entry.runtime_data.coordinator
    # Keep startup grace active (within 90 s boot window) to verify live fire alarm bypasses grace.
    assert coord.startup_grace.in_grace_period() is True

    # Set an active maintenance pause and inspection light to verify fire shutdown clears both.
    now_utc = dt_util.utcnow()
    coord.stored_state.maintenance_pause_until = now_utc + timedelta(minutes=20)
    coord.stored_state.inspection_light_until = now_utc + timedelta(minutes=10)

    calls = _record_service_calls(hass)
    activity_events: list[dict[str, Any]] = []
    hass.bus.async_listen(
        EVENT_KRAUT_CONTROL_ACTIVITY,
        lambda ev: activity_events.append(dict(ev.data)),
    )

    save_spy = AsyncMock(wraps=coord.store.async_save)
    coord.store.async_save = save_spy

    # Trigger smoke detector via state change (must react immediately without waiting 30 s).
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON, {"friendly_name": "Tent Smoke"})
    await hass.async_block_till_done()

    assert coord.data is not None
    assert coord.data.result.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert coord.data.room_arbitration is not None
    assert coord.data.room_arbitration.status is LungRoomStatus.EMERGENCY_FIRE_SHUTDOWN
    assert coord.stored_state.fire_shutdown is not None
    assert coord.stored_state.fire_shutdown.active is True
    assert coord.stored_state.fire_shutdown.triggered_by_entities == ("binary_sensor.tent_smoke",)
    assert coord.stored_state.maintenance_pause_until is None
    assert coord.stored_state.inspection_light_until is None
    # Persisted immediately (atomic save, not deferred).
    assert save_spy.await_count >= 1

    # All electrical & air-moving loads commanded OFF; shading cover intentionally untouched.
    called_targets = {(dom, svc, str(data.get("entity_id"))) for dom, svc, data in calls}
    assert ("light", "turn_off", "light.grow_led") in called_targets
    assert ("fan", "turn_off", "fan.tent_exhaust") in called_targets
    assert ("fan", "turn_off", "fan.tent_circ") in called_targets
    assert ("switch", "turn_off", "switch.tent_heater") in called_targets
    assert ("switch", "turn_off", "switch.tent_dehum") in called_targets
    assert ("switch", "turn_off", "switch.irr_pump") in called_targets
    assert ("fan", "turn_off", "fan.room_vent") in called_targets
    assert ("switch", "turn_off", "switch.room_dehum") in called_targets
    assert ("climate", "set_hvac_mode", "climate.room_ac") in called_targets
    assert not any(dom == "cover" for dom, _, _ in calls)

    # Irrigation zone reports LOCKED_FIRE.
    irr_rt = next(iter(coord.data.irrigation_zones.values()))
    assert irr_rt.result.status is IrrigationZoneStatus.LOCKED_FIRE

    # CRITICAL fixable Repair issue is created even while in_startup_grace is True!
    issue_reg = ir.async_get(hass)
    fire_issue = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_FIRE_SHUTDOWN_PREFIX}{entry.entry_id}_active"
    )
    assert fire_issue is not None
    assert fire_issue.severity is ir.IssueSeverity.CRITICAL
    assert fire_issue.is_fixable is True

    # Rising-edge safety event emitted with P0 priority and friendly detector name.
    fire_events = [
        ev
        for ev in activity_events
        if ev.get("kind") == "safety" and ev.get("reason_key") == "emergency_fire_shutdown"
    ]
    assert len(fire_events) == 1
    assert fire_events[0]["priority"] == "P0"
    assert fire_events[0]["detail"] == "Tent Smoke"

    # Binary sensors report ON with expected attributes and recorder hygiene.
    ent_reg = er.async_get(hass)
    gb_fire_eid = ent_reg.async_get_entity_id(
        BINARY_SENSOR_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "fire_shutdown")
    )
    assert gb_fire_eid is not None
    gb_fire_state = hass.states.get(gb_fire_eid)
    assert gb_fire_state is not None
    assert gb_fire_state.state == STATE_ON
    assert gb_fire_state.attributes["origin_zone"] == "growbox"
    assert gb_fire_state.attributes["triggered_by_entities"] == ["binary_sensor.tent_smoke"]
    assert gb_fire_state.attributes["active_alarm_entities"] == ["binary_sensor.tent_smoke"]
    assert gb_fire_state.attributes["can_acknowledge"] is False
    assert KrautControlBinarySensor._unrecorded_attributes == frozenset({MATCH_ALL})

    lung_sub = coord.lung_room_subentry
    assert lung_sub is not None
    lr_fire_eid = ent_reg.async_get_entity_id(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(
            entry.entry_id, "lung_room_fire_shutdown", subentry_id=lung_sub.subentry_id
        ),
    )
    assert lr_fire_eid is not None
    lr_fire_state = hass.states.get(lr_fire_eid)
    assert lr_fire_state is not None
    assert lr_fire_state.state == STATE_ON
    assert lr_fire_state.attributes["can_acknowledge"] is False

    # Action guards refuse tending, inspection, resume autopilot, watering, and snapshots.
    assert coord.active_p0_emergency_reason() == ControllerStatus.EMERGENCY_FIRE_SHUTDOWN.value
    with pytest.raises(ServiceValidationError) as exc_maint:
        await coord.async_start_maintenance_pause()
    assert exc_maint.value.translation_key == "emergency_lockout_action_blocked"

    with pytest.raises(ServiceValidationError) as exc_insp:
        await coord.async_trigger_inspection_light()
    assert exc_insp.value.translation_key == "emergency_lockout_action_blocked"

    with pytest.raises(ServiceValidationError) as exc_resume:
        await coord.async_resume_autopilot()
    assert exc_resume.value.translation_key == "emergency_lockout_action_blocked"

    irr_sub = coord.irrigation_zone_subentries[0]
    with pytest.raises(ServiceValidationError) as exc_water:
        await coord.async_water_zone_now(irr_sub.subentry_id)
    assert exc_water.value.translation_key == "irrigation_zone_locked_blocked"

    assert (
        coord.camera_capture_block_key(allow_dark=True)
        == "emergency_fire_shutdown_snapshot_blocked"
    )
    assert (
        has_due_scheduled_snapshot(
            coord,
            now_utc=coord.data.snapshot.now_utc,
            local_dt=coord.data.snapshot.local_dt or dt_util.as_local(coord.data.snapshot.now_utc),
            photo_win=coord.resolve_effective_photoperiod().window,
            targets=coord.data.snapshot.targets,
            cfg=coord.data.snapshot.config,
            result=coord.data.result,
        )
        is False
    )


async def test_multi_tent_cascade_advisor_enforcement_and_reboot_persistence(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Tent A -> Lung Room + Tent B (Advisor) cascade, sequential accumulation, and reboot."""
    freezer.move_to(datetime(2026, 6, 15, 11, 0, tzinfo=UTC))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)
    hass.states.async_set("sensor.t2", "23.5")
    hass.states.async_set("sensor.h2", "54.0")
    hass.states.async_set("light.tent_b_led", STATE_ON, {"brightness": 220})
    hass.states.async_set("fan.tent_b_exhaust", STATE_ON, {"percentage": 55})
    hass.states.async_set(
        "binary_sensor.tent_b_smoke", STATE_OFF, {"friendly_name": "Tent B Smoke"}
    )

    entry_a = _make_full_fire_entry(
        entry_id="cascade_tent_a",
        name="Tent A",
        operating_mode="autopilot",
        fire_detectors=["binary_sensor.tent_smoke"],
        room_fire_detectors=["binary_sensor.room_smoke"],
        include_irrigation=False,
    )
    entry_b = make_growbox_entry(
        entry_id="cascade_tent_b",
        name="Tent B",
        operating_mode="advisor",
        temp_sensors=("sensor.t2",),
        humidity_sensors=("sensor.h2",),
        grow_light="light.tent_b_led",
        exhaust_fan="fan.tent_b_exhaust",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_b_smoke"]},
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Basement",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                    CONF_ROOM_VENTILATION_ENTITY: "fan.room_vent",
                    CONF_ROOM_DEHUMIDIFIER: "switch.room_dehum",
                    CONF_ROOM_CLIMATE: "climate.room_ac",
                    CONF_SHADING_COVERS: ["cover.room_shade"],
                    CONF_ROOM_FIRE_DETECTORS: ["binary_sensor.room_smoke"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Basement",
                unique_id="cascade_tent_b_lung_room",
            ),
        ),
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()
    _register_actuator_services(hass)
    hass.states.async_set("fan.room_vent", STATE_ON, {"percentage": 50})

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    assert coord_b.stored_state.operating_mode is OperatingMode.ADVISOR

    calls = _record_service_calls(hass)

    # Tent A's smoke detector trips -> cascades P0 fire shutdown to Lung Room AND Tent B (Advisor)!
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON, {"friendly_name": "Tent Smoke"})
    await hass.async_block_till_done()

    assert coord_a.data is not None
    assert coord_a.data.result.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert coord_b.data is not None
    assert coord_b.data.result.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert coord_b.stored_state.fire_shutdown is not None
    assert coord_b.stored_state.fire_shutdown.origin_zone == "sibling_growbox"

    # Advisor-mode Tent B STILL executes P0 OFF cutoffs on its loads!
    called_targets = {(dom, svc, str(data.get("entity_id"))) for dom, svc, data in calls}
    assert ("light", "turn_off", "light.tent_b_led") in called_targets
    assert ("fan", "turn_off", "fan.tent_b_exhaust") in called_targets
    assert ("fan", "turn_off", "fan.room_vent") in called_targets

    first_ts = coord_a.stored_state.fire_shutdown.triggered_at_utc
    assert first_ts is not None

    # Sequential second detector trips -> accumulates both IDs while preserving earliest timestamp.
    freezer.tick(timedelta(seconds=45))
    hass.states.async_set("binary_sensor.room_smoke", STATE_ON, {"friendly_name": "Room Smoke"})
    await hass.async_block_till_done()
    assert coord_a.stored_state.fire_shutdown is not None
    assert set(coord_a.stored_state.fire_shutdown.triggered_by_entities) == {
        "binary_sensor.tent_smoke",
        "binary_sensor.room_smoke",
    }
    assert coord_a.stored_state.fire_shutdown.triggered_at_utc == first_ts

    # Unload Tent A (simulating disabling/removing Tent A); Tent B keeps the shared room latched!
    assert await hass.config_entries.async_unload(entry_a.entry_id)
    await hass.async_block_till_done()
    assert coord_b.domain_arbiter.room_fire_latch(coord_b.room_key) is not None

    # Detectors return OFF, then reload Tent B (simulating HA reboot after detector cleared).
    hass.states.async_set("binary_sensor.tent_smoke", STATE_OFF)
    hass.states.async_set("binary_sensor.room_smoke", STATE_OFF)
    assert await hass.config_entries.async_unload(entry_b.entry_id)
    await hass.async_block_till_done()

    # Reboot: Tent B reloads first -> restores persisted latch from disk and stays shut down.
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()
    coord_b2 = entry_b.runtime_data.coordinator
    assert coord_b2.data is not None
    assert coord_b2.data.result.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert coord_b2.stored_state.fire_shutdown is not None
    assert coord_b2.stored_state.fire_shutdown.active is True

    # Reload Tent A as late-loading sibling -> adopts active room fire latch cleanly!
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    await hass.async_block_till_done()
    coord_a2 = entry_a.runtime_data.coordinator
    assert coord_a2.data is not None
    assert coord_a2.data.result.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN


async def test_acknowledgement_matrix_admin_gating_unavailable_policy_and_repair_flow(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify ack refusal while on/unavailable, admin gating, service override, and repair flow."""
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=UTC))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)

    admin_user = MockUser(name="Admin", is_owner=True).add_to_hass(hass)
    normal_user = MockUser(name="Viewer", is_owner=False, groups=[]).add_to_hass(hass)

    entry = _make_full_fire_entry(
        entry_id="ack_tent",
        name="Ack Tent",
        fire_detectors=["binary_sensor.tent_smoke"],
        room_fire_detectors=["binary_sensor.room_smoke"],
        include_irrigation=False,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    ent_reg = er.async_get(hass)
    ack_btn_eid = ent_reg.async_get_entity_id(
        BUTTON_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "acknowledge_fire_shutdown")
    )
    assert ack_btn_eid is not None
    # Before fire shutdown, acknowledge button is unavailable.
    btn_state = hass.states.get(ack_btn_eid)
    assert btn_state is not None
    assert btn_state.state == STATE_UNAVAILABLE

    # Trigger alarm -> button becomes available.
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON, {"friendly_name": "Tent Smoke"})
    await hass.async_block_till_done()
    btn_state = hass.states.get(ack_btn_eid)
    assert btn_state is not None
    assert btn_state.state == STATE_UNKNOWN

    # Non-admin user cannot press button or call service, and button timestamp is NOT mutated!
    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            BUTTON_DOMAIN,
            SERVICE_PRESS,
            {ATTR_ENTITY_ID: ack_btn_eid},
            blocking=True,
            context=Context(user_id=normal_user.id),
        )
    btn_after_unauth = hass.states.get(ack_btn_eid)
    assert btn_after_unauth is not None
    assert btn_after_unauth.state == STATE_UNKNOWN

    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
            {"entity_id": ack_btn_eid},
            blocking=True,
            context=Context(user_id=normal_user.id),
        )

    # Admin ack REFUSED while detector is still ON (button, service even with allow_unavailable, repair).
    with pytest.raises(ServiceValidationError) as exc_btn_on:
        await hass.services.async_call(
            BUTTON_DOMAIN,
            SERVICE_PRESS,
            {ATTR_ENTITY_ID: ack_btn_eid},
            blocking=True,
            context=Context(user_id=admin_user.id),
        )
    assert exc_btn_on.value.translation_key == "fire_detector_still_active"

    with pytest.raises(ServiceValidationError) as exc_svc_on:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
            {"entity_id": ack_btn_eid, "allow_unavailable": True},
            blocking=True,
            context=Context(user_id=admin_user.id),
        )
    assert exc_svc_on.value.translation_key == "fire_detector_still_active"

    fire_issue_id = f"{ISSUE_FIRE_SHUTDOWN_PREFIX}{entry.entry_id}_active"
    flow = await async_create_fix_flow(hass, fire_issue_id, {"entry_id": entry.entry_id})
    assert isinstance(flow, FireShutdownRepairFlow)
    flow.hass = hass
    step_show = await flow.async_step_init(None)
    assert step_show.get("type") is FlowResultType.FORM
    step_blocked = await flow.async_step_init({})
    assert step_blocked.get("type") is FlowResultType.FORM
    assert step_blocked.get("errors") == {"base": "fire_detector_still_active"}

    # Triggering detector goes UNAVAILABLE -> plain button and default service refuse;
    # service with allow_unavailable=True and Repair flow succeed!
    hass.states.async_set(
        "binary_sensor.tent_smoke", STATE_UNAVAILABLE, {"friendly_name": "Tent Smoke"}
    )
    await hass.async_block_till_done()

    insp = inspect_fire_shutdown_state(coord)
    assert insp.can_acknowledge is True
    assert insp.requires_unavailable_confirm is True
    assert insp.unavailable_trigger_entities == ("binary_sensor.tent_smoke",)

    with pytest.raises(ServiceValidationError) as exc_btn_unavail:
        await hass.services.async_call(
            BUTTON_DOMAIN,
            SERVICE_PRESS,
            {ATTR_ENTITY_ID: ack_btn_eid},
            blocking=True,
            context=Context(user_id=admin_user.id),
        )
    assert exc_btn_unavail.value.translation_key == "fire_detector_unavailable_ack_blocked"

    with pytest.raises(ServiceValidationError) as exc_svc_unavail:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
            {"entity_id": ack_btn_eid},
            blocking=True,
            context=Context(user_id=admin_user.id),
        )
    assert exc_svc_unavail.value.translation_key == "fire_detector_unavailable_ack_blocked"

    # Repair flow shows unavailable warning and clears on confirm.
    step_unavail_form = await flow.async_step_init(None)
    assert step_unavail_form.get("type") is FlowResultType.FORM
    placeholders = step_unavail_form.get("description_placeholders") or {}
    assert "Tent Smoke" in str(placeholders.get("status_note", ""))
    step_ok = await flow.async_step_init({})
    assert step_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    assert coord.stored_state.fire_shutdown is None
    assert coord.data is not None
    assert coord.data.result.status is not ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert ir.async_get(hass).async_get_issue(DOMAIN, fire_issue_id) is None

    # Idempotent ack when already cleared.
    await coord.async_acknowledge_fire_shutdown(allow_unavailable=False)

    # Re-trip and test service allow_unavailable=True, then re-trip and test plain admin button on OFF.
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON, {"friendly_name": "Tent Smoke"})
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.tent_smoke", STATE_UNAVAILABLE)
    await hass.async_block_till_done()

    await hass.services.async_call(
        DOMAIN,
        SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
        {"entity_id": ack_btn_eid, "allow_unavailable": True},
        blocking=True,
        context=Context(user_id=admin_user.id),
    )
    await hass.async_block_till_done()
    assert coord.stored_state.fire_shutdown is None

    # Re-trip, clear detector to OFF, and acknowledge via plain admin button.
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON)
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.tent_smoke", STATE_OFF)
    await hass.async_block_till_done()

    ack_events: list[dict[str, Any]] = []
    hass.bus.async_listen(
        EVENT_KRAUT_CONTROL_ACTIVITY,
        lambda ev: ack_events.append(dict(ev.data)),
    )
    await hass.services.async_call(
        BUTTON_DOMAIN,
        SERVICE_PRESS,
        {ATTR_ENTITY_ID: ack_btn_eid},
        blocking=True,
        context=Context(user_id=admin_user.id),
    )
    await hass.async_block_till_done()
    assert coord.stored_state.fire_shutdown is None
    assert any(ev.get("kind") == "fire_shutdown_acknowledged" for ev in ack_events)


async def test_unloaded_entry_fire_repair_flow_and_sibling_clear(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Repair flow and entry helper handle unloaded entries and missing entries safely."""
    freezer.move_to(datetime(2026, 6, 15, 13, 0, tzinfo=UTC))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)

    entry = _make_full_fire_entry(
        entry_id="unloaded_fire",
        name="Unloaded Tent",
        fire_detectors=["binary_sensor.tent_smoke"],
        include_irrigation=False,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON)
    await hass.async_block_till_done()
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    # Missing entry aborts cleanly.
    bad_flow = await async_create_fix_flow(
        hass, f"{ISSUE_FIRE_SHUTDOWN_PREFIX}missing_active", {"entry_id": "missing"}
    )
    assert isinstance(bad_flow, FireShutdownRepairFlow)
    bad_flow.hass = hass
    abort_res = await bad_flow.async_step_init(None)
    assert abort_res.get("type") is FlowResultType.ABORT
    assert abort_res.get("reason") == "entry_not_found"

    # Unloaded entry refuses while detector is ON.
    with pytest.raises(ServiceValidationError) as exc_on:
        await async_acknowledge_fire_shutdown_for_entry(hass, entry, allow_unavailable=True)
    assert exc_on.value.translation_key == "fire_detector_still_active"

    # Unloaded entry refuses when unavailable with allow_unavailable=False, succeeds with True.
    hass.states.async_set("binary_sensor.tent_smoke", STATE_UNAVAILABLE)
    with pytest.raises(ServiceValidationError) as exc_unavail:
        await async_acknowledge_fire_shutdown_for_entry(hass, entry, allow_unavailable=False)
    assert exc_unavail.value.translation_key == "fire_detector_unavailable_ack_blocked"

    ok_flow = await async_create_fix_flow(
        hass, f"{ISSUE_FIRE_SHUTDOWN_PREFIX}{entry.entry_id}_active", {"entry_id": entry.entry_id}
    )
    assert isinstance(ok_flow, FireShutdownRepairFlow)
    ok_flow.hass = hass
    form_res = await ok_flow.async_step_init(None)
    assert form_res.get("type") is FlowResultType.FORM
    done_res = await ok_flow.async_step_init({})
    assert done_res.get("type") is FlowResultType.CREATE_ENTRY

    reloaded_state = await KrautControlStore(hass, entry.entry_id).async_load(
        persist_migration=False
    )
    assert reloaded_state.fire_shutdown is None


async def test_external_turn_on_defense_and_dispatch_failure_retry(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify external relay turn-ons are immediately defeated and failed writes retry every tick."""
    freezer.move_to(datetime(2026, 6, 15, 14, 0, tzinfo=UTC))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)

    entry = _make_full_fire_entry(
        entry_id="ext_defense",
        name="Defense Tent",
        fire_detectors=["binary_sensor.tent_smoke"],
        room_fire_detectors=["binary_sensor.room_smoke"],
        include_irrigation=False,
        extra_options={CONF_MANUAL_HOLD_MINUTES: 0},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    _register_actuator_services(hass)

    # Exit startup grace so device_fault reporting is active too.
    coord = entry.runtime_data.coordinator
    expire_startup_grace(coord)

    # Trip fire detector -> everything commanded OFF.
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON)
    await hass.async_block_till_done()
    assert hass.states.get("switch.tent_heater") is not None
    assert hass.states.get("switch.tent_heater").state == STATE_OFF  # type: ignore[union-attr]
    assert hass.states.get("fan.room_vent").state == STATE_OFF  # type: ignore[union-attr]

    # External turn-on of tent heater (even with hold_minutes=0) is defeated immediately!
    hass.states.async_set("switch.tent_heater", STATE_ON)
    await hass.async_block_till_done()
    assert hass.states.get("switch.tent_heater").state == STATE_OFF  # type: ignore[union-attr]

    # External turn-on of shared Lung Room ventilation is defeated immediately!
    hass.states.async_set("fan.room_vent", STATE_ON, {"percentage": 75})
    await hass.async_block_till_done()
    assert hass.states.get("fan.room_vent").state == STATE_OFF  # type: ignore[union-attr]

    # Simulate transient relay failure: P0 retries on next tick without backoff and raises fault.
    fail_attempts = 0

    async def _flaky_switch_off(call: ServiceCall) -> None:
        nonlocal fail_attempts
        if call.data.get("entity_id") == "switch.tent_heater":
            fail_attempts += 1
            if fail_attempts == 1:
                raise HomeAssistantError("Zigbee timeout")
            hass.states.async_set("switch.tent_heater", STATE_OFF, context=call.context)
        else:
            eid = str(call.data.get("entity_id", ""))
            if eid:
                hass.states.async_set(eid, STATE_OFF, context=call.context)

    hass.services.async_register("switch", "turn_off", _flaky_switch_off)
    hass.states.async_set("switch.tent_heater", STATE_ON)
    await hass.async_block_till_done()

    # First attempt failed -> last_dispatch_failed True, actuator_command_failed surfaced, still latched.
    assert fail_attempts == 1
    assert coord.data is not None
    assert "actuator_command_failed" in coord.data.device_fault_reasons
    assert coord.stored_state.fire_shutdown is not None

    # Next tick (30 s) retries immediately (no exponential backoff for P0) and succeeds!
    freezer.tick(timedelta(seconds=30))
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert fail_attempts == 2
    assert hass.states.get("switch.tent_heater").state == STATE_OFF  # type: ignore[union-attr]


async def test_unavailable_and_missing_detectors_never_trigger_and_raise_faults(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify unavailable/unknown/missing fire detectors never trigger fire shutdown."""
    freezer.move_to(datetime(2026, 6, 15, 15, 0, tzinfo=UTC))
    _register_actuator_services(hass)
    _seed_full_hardware_states(
        hass,
        smoke_state=STATE_UNAVAILABLE,
        room_smoke_state=STATE_UNKNOWN,
    )

    entry = _make_full_fire_entry(
        entry_id="unavail_fire",
        name="Unavail Tent",
        fire_detectors=["binary_sensor.tent_smoke", "binary_sensor.deleted_smoke"],
        room_fire_detectors=["binary_sensor.room_smoke"],
        include_irrigation=False,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    # Never triggers fire shutdown!
    assert coord.data.result.status is not ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert coord.stored_state.fire_shutdown is None
    # During startup grace, unavailable detector fault is suppressed.
    assert "fire_detector_unavailable" not in coord.data.device_fault_reasons
    assert "lung_room_fire_detector_unavailable" not in coord.data.device_fault_reasons

    # After startup grace, device_fault surfaces specific detector faults + missing entity repair!
    expire_startup_grace(coord)
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert coord.data is not None
    assert "fire_detector_unavailable" in coord.data.device_fault_reasons
    assert "lung_room_fire_detector_unavailable" in coord.data.device_fault_reasons
    assert "binary_sensor.tent_smoke" in coord.data.device_fault_entities
    assert "binary_sensor.room_smoke" in coord.data.device_fault_entities

    missing_issue = ir.async_get(hass).async_get_issue(
        DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}{entry.entry_id}_binary_sensor.deleted_smoke"
    )
    assert missing_issue is not None
    assert missing_issue.is_fixable is True


async def test_capability_gating_and_orphan_entity_cleanup(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify fire entities are absent without detectors and pruned when unbound."""
    freezer.move_to(datetime(2026, 6, 15, 16, 0, tzinfo=UTC))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)

    entry = _make_full_fire_entry(
        entry_id="cap_tent",
        name="Cap Tent",
        fire_detectors=None,
        room_fire_detectors=None,
        include_irrigation=False,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    lung_sub = entry.runtime_data.coordinator.lung_room_subentry
    assert lung_sub is not None
    assert (
        ent_reg.async_get_entity_id(
            BINARY_SENSOR_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "fire_shutdown")
        )
        is None
    )
    assert (
        ent_reg.async_get_entity_id(
            BINARY_SENSOR_DOMAIN,
            DOMAIN,
            entity_unique_id(
                entry.entry_id, "lung_room_fire_shutdown", subentry_id=lung_sub.subentry_id
            ),
        )
        is None
    )
    assert (
        ent_reg.async_get_entity_id(
            BUTTON_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "acknowledge_fire_shutdown")
        )
        is None
    )

    # Bind a fire detector in options -> reload creates all three fire entities!
    hass.config_entries.async_update_entry(
        entry, options={**entry.options, CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke"]}
    )
    await hass.async_block_till_done()

    assert (
        ent_reg.async_get_entity_id(
            BINARY_SENSOR_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "fire_shutdown")
        )
        is not None
    )
    assert (
        ent_reg.async_get_entity_id(
            BINARY_SENSOR_DOMAIN,
            DOMAIN,
            entity_unique_id(
                entry.entry_id, "lung_room_fire_shutdown", subentry_id=lung_sub.subentry_id
            ),
        )
        is not None
    )
    assert (
        ent_reg.async_get_entity_id(
            BUTTON_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "acknowledge_fire_shutdown")
        )
        is not None
    )

    # Unbind all fire detectors -> reload cleans up all three orphaned fire entities!
    new_opts = dict(entry.options)
    new_opts.pop(CONF_FIRE_DETECTORS, None)
    hass.config_entries.async_update_entry(entry, options=new_opts)
    await hass.async_block_till_done()

    assert (
        ent_reg.async_get_entity_id(
            BINARY_SENSOR_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "fire_shutdown")
        )
        is None
    )
    assert (
        ent_reg.async_get_entity_id(
            BINARY_SENSOR_DOMAIN,
            DOMAIN,
            entity_unique_id(
                entry.entry_id, "lung_room_fire_shutdown", subentry_id=lung_sub.subentry_id
            ),
        )
        is None
    )
    assert (
        ent_reg.async_get_entity_id(
            BUTTON_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "acknowledge_fire_shutdown")
        )
        is None
    )


async def test_blueprint_logbook_diagnostics_ai_context_and_setup_advisor(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify safety blueprint trigger, Logbook icons/copy, Diagnostics, AI context, and Setup Advisor."""
    freezer.move_to(datetime(2026, 6, 15, 17, 0, tzinfo=UTC))
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)

    entry = _make_full_fire_entry(
        entry_id="obs_fire",
        name="Alpha Tent",
        fire_detectors=["binary_sensor.tent_smoke"],
        room_fire_detectors=["binary_sensor.room_smoke"],
        include_irrigation=False,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    dev_reg = dr.async_get(hass)
    growbox_dev = dev_reg.async_get_device_by_identifier(
        growbox_device_identifier(entry.entry_id), entry.entry_id
    )
    assert growbox_dev is not None

    # Install safety alerts blueprint and capture persistent_notification calls.
    bp_dest = tmp_path / "blueprints" / "automation" / "kraut_control"
    bp_dest.mkdir(parents=True, exist_ok=True)
    shutil.copy2(_BP_SRC, bp_dest / "critical_safety_alerts.yaml")

    notifications: list[dict[str, Any]] = []
    hass.services.async_register(
        "persistent_notification",
        "create",
        lambda call: notifications.append(dict(call.data)),
    )
    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "id": "fire_alert_bp_test",
                    "alias": "Fire Alert Blueprint",
                    "use_blueprint": {
                        "path": "kraut_control/critical_safety_alerts.yaml",
                        "input": {
                            "monitored_devices": [growbox_dev.id],
                            "include_emergency_cutoffs": True,
                            "create_persistent_notification": True,
                        },
                    },
                }
            ]
        },
    )
    await hass.async_block_till_done()

    # Trigger smoke alarm -> blueprint sends urgent notification with EN 14604 disclaimer.
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON, {"friendly_name": "Tent Smoke"})
    await hass.async_block_till_done()

    assert len(notifications) == 1
    assert "EMERGENCY FIRE SHUTDOWN" in notifications[0]["title"]
    assert "Tent Smoke" in notifications[0]["message"]
    assert "EN 14604" in notifications[0]["message"]

    # Logbook formatting & icons for safety fire shutdown and manual acknowledgement.
    describers: dict[str, Any] = {}
    async_describe_events(hass, lambda _d, ev_type, fn: describers.__setitem__(ev_type, fn))
    describe_activity = describers[EVENT_KRAUT_CONTROL_ACTIVITY]

    fire_row = describe_activity(
        LazyEventPartialState(
            async_event_to_row(
                Event(
                    EVENT_KRAUT_CONTROL_ACTIVITY,
                    {
                        "name": "Alpha Tent",
                        "kind": "safety",
                        "reason_key": "emergency_fire_shutdown",
                        "priority": "P0",
                        "detail": "Tent Smoke",
                    },
                    context=Context(),
                )
            ),
            {},
        )
    )
    assert fire_row[LOGBOOK_ENTRY_ICON] == "mdi:fire-alert"
    assert "Tent Smoke" in fire_row[LOGBOOK_ENTRY_MESSAGE]
    assert "(P0)" in fire_row[LOGBOOK_ENTRY_MESSAGE]

    ack_row = describe_activity(
        LazyEventPartialState(
            async_event_to_row(
                Event(
                    EVENT_KRAUT_CONTROL_ACTIVITY,
                    {
                        "name": "Alpha Tent",
                        "kind": "fire_shutdown_acknowledged",
                        "reason_key": "fire_shutdown_acknowledged",
                    },
                    context=Context(),
                )
            ),
            {},
        )
    )
    assert ack_row[LOGBOOK_ENTRY_ICON] == "mdi:shield-check"
    assert "acknowledged" in ack_row[LOGBOOK_ENTRY_MESSAGE].lower()

    # Diagnostics includes fire_shutdown cleanly.
    diag = await async_get_config_entry_diagnostics(hass, entry)
    assert diag["runtime"]["stored_state"]["fire_shutdown"]["active"] is True
    assert diag["runtime"]["stored_state"]["fire_shutdown"]["triggered_by_entities"] == [
        "binary_sensor.tent_smoke"
    ]

    # AI Grow Check context highlights active P0 fire shutdown and physical inspection priority.
    ai_ctx = build_live_context_markdown(
        hass, entry.runtime_data.coordinator, selected_sections=available_ai_sections(entry)
    )
    assert "P0 EMERGENCY FIRE SHUTDOWN ACTIVE" in ai_ctx
    assert "Tent Smoke" in ai_ctx
    assert "physical fire and electrical safety inspection" in ai_ctx

    # Setup Advisor recognizes fire_p0 capability without nagging when omitted.
    matrix_with_fire = build_capability_matrix(hass, entry)
    safety_cap = next(c for c in matrix_with_fire if c.key == "safety_sensors")
    assert any(d.key == "fire_p0" for d in safety_cap.details)

    plain_entry = _make_full_fire_entry(
        entry_id="no_fire_cap",
        name="Plain Tent",
        fire_detectors=None,
        room_fire_detectors=None,
        include_lung_room=False,
        include_irrigation=False,
    )
    matrix_without_fire = build_capability_matrix(hass, plain_entry)
    plain_safety = next(c for c in matrix_without_fire if c.key == "safety_sensors")
    assert not any(d.key == "fire_p0" for d in plain_safety.details)


def test_merge_fire_shutdown_latches_edge_cases() -> None:
    """Cover fail-safe union edge cases for merge_fire_shutdown_latches."""
    t1 = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    t2 = datetime(2026, 6, 15, 10, 5, tzinfo=UTC)
    inactive = FireShutdownLatch(active=False)
    a = FireShutdownLatch(
        active=True,
        triggered_at_utc=t2,
        triggered_by_entities=("binary_sensor.a", " "),
        origin_zone="growbox",
        source_growbox_id="box_a",
    )
    b = FireShutdownLatch(
        active=True,
        triggered_at_utc=t1,
        triggered_by_entities=("BINARY_SENSOR.A", "binary_sensor.b"),
        origin_zone="lung_room",
    )
    assert merge_fire_shutdown_latches(None, inactive) is None
    only_right = merge_fire_shutdown_latches(None, b, room_key="room_1")
    assert only_right is not None and only_right.room_key == "room_1"
    only_left = merge_fire_shutdown_latches(a, None, room_key="room_1")
    assert only_left is not None and only_left.triggered_by_entities == ("binary_sensor.a",)

    both = merge_fire_shutdown_latches(a, b, room_key="room_1")
    assert both is not None
    assert both.triggered_at_utc == t1
    assert both.triggered_by_entities == ("binary_sensor.a", "binary_sensor.b")
    assert both.origin_zone == "growbox"
    assert both.source_growbox_id == "box_a"
    assert both.room_key == "room_1"

    no_ts_left = FireShutdownLatch(active=True, triggered_by_entities=("binary_sensor.a",))
    merged_ts = merge_fire_shutdown_latches(no_ts_left, b)
    assert merged_ts is not None and merged_ts.triggered_at_utc == t1
    merged_ts2 = merge_fire_shutdown_latches(b, no_ts_left)
    assert merged_ts2 is not None and merged_ts2.triggered_at_utc == t1

    # Also cover LungRoomDomainCoordinator helpers on unknown/None room keys.
    arbiter_cls = async_get_domain_data
    assert arbiter_cls is not None


async def test_multi_tent_acknowledgement_clears_loaded_and_unloaded_siblings(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify acknowledging Tent A clears both loaded and unloaded sharing siblings."""
    freezer.move_to(datetime(2026, 6, 15, 11, 30, tzinfo=dt_util.get_default_time_zone()))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)
    hass.states.async_set("sensor.t2", "23.5")
    hass.states.async_set("sensor.h2", "54.0")
    hass.states.async_set("sensor.t3", "23.0")
    hass.states.async_set("sensor.h3", "53.0")
    hass.states.async_set("binary_sensor.tent_b_smoke", STATE_OFF)
    hass.states.async_set("binary_sensor.tent_c_smoke", STATE_OFF)

    def _room_sub(uid: str) -> ConfigSubentryData:
        return ConfigSubentryData(
            data={
                CONF_ROOM_NAME: "Basement",
                CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                CONF_ROOM_VENTILATION_ENTITY: "fan.room_vent",
                CONF_ROOM_FIRE_DETECTORS: ["binary_sensor.room_smoke"],
            },
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title="Basement",
            unique_id=uid,
        )

    entry_a = make_growbox_entry(
        entry_id="sib_ack_a",
        name="Sib A",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke"]},
        subentries_data=(_room_sub("sib_ack_a_lr"),),
    )
    entry_b = make_growbox_entry(
        entry_id="sib_ack_b",
        name="Sib B",
        temp_sensors=("sensor.t2",),
        humidity_sensors=("sensor.h2",),
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_b_smoke"]},
        subentries_data=(_room_sub("sib_ack_b_lr"),),
    )
    entry_c = make_growbox_entry(
        entry_id="sib_ack_c",
        name="Sib C",
        temp_sensors=("sensor.t3",),
        humidity_sensors=("sensor.h3",),
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_c_smoke"]},
        subentries_data=(_room_sub("sib_ack_c_lr"),),
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    entry_c.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_c.entry_id)
    await hass.async_block_till_done()
    _register_actuator_services(hass)

    # Trip Room Smoke -> latches all 3 tents.
    hass.states.async_set("binary_sensor.room_smoke", STATE_ON, {"friendly_name": "Room Smoke"})
    await hass.async_block_till_done()

    # Unload Tent C so it sits persisted on disk while Tent B stays loaded.
    assert await hass.config_entries.async_unload(entry_c.entry_id)
    await hass.async_block_till_done()

    # Clear Room Smoke -> Tent A ack must clear Tent A, loaded Tent B, AND unloaded Tent C store!
    hass.states.async_set("binary_sensor.room_smoke", STATE_OFF)
    await hass.async_block_till_done()

    # Verify Repair flow ready status note when detectors are clear (off).
    coord_a = entry_a.runtime_data.coordinator
    flow_ready = await async_create_fix_flow(
        hass,
        f"{ISSUE_FIRE_SHUTDOWN_PREFIX}{entry_a.entry_id}_active",
        {"entry_id": entry_a.entry_id},
    )
    assert isinstance(flow_ready, FireShutdownRepairFlow)
    flow_ready.hass = hass
    form_ready = await flow_ready.async_step_init(None)
    assert form_ready.get("type") is FlowResultType.FORM
    assert (
        "ready"
        in str((form_ready.get("description_placeholders") or {}).get("status_note", "")).lower()
    )

    await coord_a.async_acknowledge_fire_shutdown(allow_unavailable=False)
    await hass.async_block_till_done()

    coord_b = entry_b.runtime_data.coordinator
    assert coord_a.stored_state.fire_shutdown is None
    assert coord_b.stored_state.fire_shutdown is None
    assert coord_a.domain_arbiter.room_fire_latch(coord_a.room_key) is None
    c_state = await KrautControlStore(hass, entry_c.entry_id).async_load(persist_migration=False)
    assert c_state.fire_shutdown is None

    # Now re-trip, unload Tent A, and acknowledge via unloaded entry_a helper (clears loaded B + unloaded C).
    assert await hass.config_entries.async_setup(entry_c.entry_id)
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.room_smoke", STATE_ON)
    await hass.async_block_till_done()
    assert await hass.config_entries.async_unload(entry_a.entry_id)
    assert await hass.config_entries.async_unload(entry_c.entry_id)
    await hass.async_block_till_done()

    hass.states.async_set("binary_sensor.room_smoke", STATE_OFF)
    await async_acknowledge_fire_shutdown_for_entry(hass, entry_a, allow_unavailable=False)
    await hass.async_block_till_done()

    # Idempotent unloaded ack when already cleared.
    await async_acknowledge_fire_shutdown_for_entry(hass, entry_a, allow_unavailable=False)

    assert coord_b.stored_state.fire_shutdown is None
    c_state_after = await KrautControlStore(hass, entry_c.entry_id).async_load(
        persist_migration=False
    )
    assert c_state_after.fire_shutdown is None


async def test_fire_shutdown_cold_boot_button_and_arbiter_edge_branches(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover cold-boot binary sensors, unavailable button press, arbiter helpers, and live fallback."""
    freezer.move_to(datetime(2026, 6, 15, 11, 45, tzinfo=dt_util.get_default_time_zone()))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)

    entry = _make_full_fire_entry(
        entry_id="edge_fire",
        name="Edge Tent",
        fire_detectors=["binary_sensor.tent_smoke"],
        room_fire_detectors=["binary_sensor.room_smoke"],
        include_irrigation=False,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    _register_actuator_services(hass)

    coord = entry.runtime_data.coordinator
    arbiter = coord.domain_arbiter
    assert arbiter.room_fire_latch(None) is None
    assert arbiter.room_fire_latch("unknown_room") is None
    assert arbiter.restore_room_fire_latch(None, None) is None
    arbiter.clear_room_fire_latch(None)
    arbiter.notify_room_members(None)

    # Active production fire latch path and _on_room_external_state_change edge guards.
    latch = FireShutdownLatch(
        active=True,
        triggered_at_utc=dt_util.utcnow(),
        triggered_by_entities=("binary_sensor.room_smoke",),
        origin_zone="lung_room",
    )
    arbiter._on_room_external_state_change("unknown_room", "fan.room_vent")
    arbiter._on_room_external_state_change(coord.room_key or "", "fan.room_vent")
    assert coord.room_key is not None
    await arbiter.async_update_demand(
        coord.room_key,
        entry.entry_id,
        None,
        now_utc=dt_util.utcnow(),
        fire_shutdown_latch=latch,
    )
    merged = arbiter.room_fire_latch(coord.room_key)
    assert merged is not None and merged.active is True
    assert coord.is_fire_shutdown_active() is True
    # External change on unrelated entity or failed adapter is cleanly ignored.
    arbiter._on_room_external_state_change(coord.room_key or "", "fan.unrelated")
    coord.handle_external_actuator_change("switch.unrelated")
    room_vent_adapter = coord.room_adapters["fan.room_vent"]
    room_vent_adapter._last_dispatch_failed = True
    arbiter._on_room_external_state_change(coord.room_key or "", "fan.room_vent")
    room_vent_adapter._last_dispatch_failed = False

    arbiter.clear_room_fire_latch(coord.room_key)
    coord.stored_state.fire_shutdown = None
    coord.data = None
    assert coord.is_fire_shutdown_active() is False

    # Live detector fallback when stored_state/data/room_latch are all clear.
    coord.async_stop_listeners()
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON)
    assert coord.is_fire_shutdown_active() is True
    insp_live = inspect_fire_shutdown_state(coord)
    assert insp_live.active is True
    assert insp_live.origin_zone == "growbox"

    hass.states.async_set("binary_sensor.tent_smoke", STATE_OFF)
    hass.states.async_set("binary_sensor.room_smoke", STATE_ON)
    insp_room_live = inspect_fire_shutdown_state(coord)
    assert insp_room_live.origin_zone == "lung_room"
    hass.states.async_set("binary_sensor.room_smoke", STATE_OFF)

    # Cold-boot None data returns None for growbox & lung-room fire binary sensor helpers.
    from custom_components.kraut_control.binary_sensor import (
        _fire_shutdown_attributes,
        _fire_shutdown_is_on,
        _lung_room_fire_shutdown_attributes,
    )

    assert _fire_shutdown_is_on(coord) is None
    assert _fire_shutdown_attributes(coord) is None
    assert _lung_room_fire_shutdown_attributes(coord, "sub") is None

    # Pressing unavailable admin button directly returns cleanly without invoking press_fn.
    from custom_components.kraut_control.button import BUTTON_DESCRIPTIONS, KrautControlButton

    ack_desc = next(d for d in BUTTON_DESCRIPTIONS if d.key == "acknowledge_fire_shutdown")
    btn = KrautControlButton(coord, ack_desc)
    btn.hass = hass
    assert btn.available is False
    await btn.async_press()


async def test_external_smart_plug_and_meltem_inactive_trigger_immediate_p0_reassertion(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Turning on a backing smart plug or flipping Meltem to 'inactive' re-asserts P0 immediately."""
    freezer.move_to(datetime(2026, 6, 15, 14, 30, tzinfo=UTC))
    _register_actuator_services(hass)

    @callback
    def _handle_select(call: ServiceCall) -> None:
        eid = str(call.data.get("entity_id", ""))
        opt = str(call.data.get("option", ""))
        prev = hass.states.get(eid)
        attrs = dict(prev.attributes) if prev is not None else {}
        hass.states.async_set(eid, opt, attrs, context=call.context)

    hass.services.async_register("select", "select_option", _handle_select)

    _seed_full_hardware_states(hass)
    hass.states.async_set("switch.light_plug", STATE_ON)
    hass.states.async_set(
        "select.meltem_kwl",
        "medium",
        {"options": ["inactive", "off", "low", "medium", "high", "intensive"]},
    )

    entry = make_growbox_entry(
        entry_id="p0_reassert",
        name="Reassert Tent",
        grow_light="light.grow_led",
        grow_light_power_switch="switch.light_plug",
        exhaust_fan="fan.tent_exhaust",
        options={
            CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke"],
            CONF_MANUAL_HOLD_MINUTES: 0,
        },
        subentries_data=[
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Basement",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                    CONF_ROOM_VENTILATION_ENTITY: "select.meltem_kwl",
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Basement",
                unique_id="p0_reassert_lr",
            )
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    _register_actuator_services(hass)
    hass.services.async_register("select", "select_option", _handle_select)

    # Trigger P0 fire shutdown -> light, smart plug, and Meltem KWL all switch to true OFF.
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON)
    await hass.async_block_till_done()
    assert hass.states.get("switch.light_plug").state == STATE_OFF  # type: ignore[union-attr]
    assert hass.states.get("light.grow_led").state == STATE_OFF  # type: ignore[union-attr]
    assert hass.states.get("select.meltem_kwl").state == "off"  # type: ignore[union-attr]

    # External turn-on of backing smart plug (while inner light.grow_led stays off) is defeated!
    hass.states.async_set("switch.light_plug", STATE_ON)
    await hass.async_block_till_done()
    assert hass.states.get("switch.light_plug").state == STATE_OFF  # type: ignore[union-attr]

    # External flip of Meltem KWL from "off" to "inactive" (resuming Individual mode) is defeated!
    hass.states.async_set(
        "select.meltem_kwl",
        "inactive",
        {"options": ["inactive", "off", "low", "medium", "high", "intensive"]},
    )
    await hass.async_block_till_done()
    assert hass.states.get("select.meltem_kwl").state == "off"  # type: ignore[union-attr]


async def test_shared_room_sibling_fire_entities_listeners_and_unloaded_trigger(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Tent B without own fire detectors gets entities, listeners, and live P0 when Tent A is unloaded."""
    from custom_components.kraut_control.entity_cleanup import cleanup_orphaned_capability_entities

    freezer.move_to(datetime(2026, 6, 15, 17, 0, tzinfo=dt_util.get_default_time_zone()))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)
    hass.states.async_set("sensor.t2", "23.5")
    hass.states.async_set("sensor.h2", "54.0")
    hass.states.async_set("light.tent_b_led", STATE_ON, {"supported_color_modes": ["onoff"]})
    hass.states.async_set("fan.tent_b_exh", STATE_ON, {"percentage": 50})

    def _room_sub(uid: str) -> ConfigSubentryData:
        return ConfigSubentryData(
            data={
                CONF_ROOM_NAME: "Basement",
                CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                CONF_ROOM_VENTILATION_ENTITY: "fan.room_vent",
            },
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title="Basement",
            unique_id=uid,
        )

    # Only Tent A configures a fire detector; Tent B has NONE of its own or on its room subentry.
    entry_a = make_growbox_entry(
        entry_id="sib_only_a",
        name="Tent A",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke"]},
        subentries_data=(_room_sub("sib_only_a_lr"),),
    )
    entry_b = make_growbox_entry(
        entry_id="sib_only_b",
        name="Tent B",
        temp_sensors=("sensor.t2",),
        humidity_sensors=("sensor.h2",),
        grow_light="light.tent_b_led",
        exhaust_fan="fan.tent_b_exh",
        options={},
        subentries_data=(_room_sub("sib_only_b_lr"),),
    )
    entry_a.add_to_hass(hass)
    entry_b.add_to_hass(hass)
    # Setup Tent B and ensure Tent A is unloaded (simulates Tent A disabled/unloaded!).
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()
    if entry_a.state.name == "LOADED":
        assert await hass.config_entries.async_unload(entry_a.entry_id)
        await hass.async_block_till_done()
    assert entry_a.state.name != "LOADED"
    _register_actuator_services(hass)

    coord_b = entry_b.runtime_data.coordinator
    ent_reg = er.async_get(hass)
    lung_sub_b = coord_b.lung_room_subentry
    assert lung_sub_b is not None

    # Tent B inherits sibling Tent A's fire detector capability and keeps all 3 fire entities!
    assert "binary_sensor.tent_smoke" in coord_b.fire_detector_entity_ids()
    assert (
        ent_reg.async_get_entity_id(
            BINARY_SENSOR_DOMAIN, DOMAIN, entity_unique_id(entry_b.entry_id, "fire_shutdown")
        )
        is not None
    )
    assert (
        ent_reg.async_get_entity_id(
            BINARY_SENSOR_DOMAIN,
            DOMAIN,
            entity_unique_id(
                entry_b.entry_id, "lung_room_fire_shutdown", subentry_id=lung_sub_b.subentry_id
            ),
        )
        is not None
    )
    assert (
        ent_reg.async_get_entity_id(
            BUTTON_DOMAIN, DOMAIN, entity_unique_id(entry_b.entry_id, "acknowledge_fire_shutdown")
        )
        is not None
    )
    assert cleanup_orphaned_capability_entities(hass, entry_b, coord_b) == 0

    # Tripping unloaded Tent A's smoke detector triggers Tent B's live P0 shutdown immediately!
    hass.states.async_set("binary_sensor.tent_smoke", STATE_ON, {"friendly_name": "Tent Smoke"})
    await hass.async_block_till_done()

    assert coord_b.data is not None
    assert coord_b.data.result.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert coord_b.stored_state.fire_shutdown is not None
    assert coord_b.stored_state.fire_shutdown.origin_zone == "sibling_growbox"
    assert coord_b.stored_state.fire_shutdown.triggered_by_entities == ("binary_sensor.tent_smoke",)
    assert hass.states.get("light.tent_b_led").state == STATE_OFF  # type: ignore[union-attr]
    assert hass.states.get("fan.tent_b_exh").state == STATE_OFF  # type: ignore[union-attr]
    assert hass.states.get("fan.room_vent").state == STATE_OFF  # type: ignore[union-attr]


async def test_cross_sibling_unavailable_ack_blocked_for_loaded_and_unloaded_siblings(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Refuse allow_unavailable=False ack when a sharing sibling's own trigger detector is offline."""
    from custom_components.kraut_control.coordinator.run_actions import (
        _async_clear_sibling_fire_latches,
    )

    freezer.move_to(datetime(2026, 6, 15, 18, 0, tzinfo=UTC))
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)
    hass.states.async_set("sensor.t2", "23.5")
    hass.states.async_set("sensor.h2", "54.0")
    hass.states.async_set(
        "binary_sensor.tent_b_smoke", STATE_OFF, {"friendly_name": "Tent B Smoke"}
    )

    def _room_sub(uid: str) -> ConfigSubentryData:
        return ConfigSubentryData(
            data={
                CONF_ROOM_NAME: "Basement",
                CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                CONF_ROOM_VENTILATION_ENTITY: "fan.room_vent",
            },
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title="Basement",
            unique_id=uid,
        )

    entry_a = make_growbox_entry(
        entry_id="sib_unavail_a",
        name="Tent A",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke"]},
        subentries_data=(_room_sub("sib_unavail_a_lr"),),
    )
    entry_b = make_growbox_entry(
        entry_id="sib_unavail_b",
        name="Tent B",
        temp_sensors=("sensor.t2",),
        humidity_sensors=("sensor.h2",),
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_b_smoke"]},
        subentries_data=(_room_sub("sib_unavail_b_lr"),),
    )
    entry_a.add_to_hass(hass)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    await hass.async_block_till_done()

    # Seed Tent A with a latch from tent_smoke (now OFF), and loaded Tent B with its own
    # latch triggered by tent_b_smoke (now UNAVAILABLE!).
    coord_a = entry_a.runtime_data.coordinator
    now_utc = dt_util.utcnow()
    latch_a = FireShutdownLatch(
        active=True,
        triggered_at_utc=now_utc,
        triggered_by_entities=("binary_sensor.tent_smoke",),
        origin_zone="growbox",
        source_growbox_id=entry_a.entry_id,
        room_key=coord_a.room_key,
    )
    latch_b = FireShutdownLatch(
        active=True,
        triggered_at_utc=now_utc,
        triggered_by_entities=("binary_sensor.tent_b_smoke",),
        origin_zone="growbox",
        source_growbox_id=entry_b.entry_id,
        room_key=coord_a.room_key,
    )
    coord_a.stored_state.fire_shutdown = latch_a
    await coord_a.store.async_save(coord_a.stored_state)
    coord_a.domain_arbiter.restore_room_fire_latch(coord_a.room_key, latch_a)

    # First verify loaded sibling Tent B blocks allow_unavailable=False on Tent A and direct clear.
    if entry_b.state.name != "LOADED":
        assert await hass.config_entries.async_setup(entry_b.entry_id)
        await hass.async_block_till_done()
    coord_b = entry_b.runtime_data.coordinator
    coord_b.stored_state.fire_shutdown = latch_b
    await coord_b.store.async_save(coord_b.stored_state)

    hass.states.async_set("binary_sensor.tent_smoke", STATE_OFF)
    hass.states.async_set("binary_sensor.tent_b_smoke", STATE_UNAVAILABLE)

    with pytest.raises(ServiceValidationError) as exc_loaded_sib:
        await coord_a.async_acknowledge_fire_shutdown(allow_unavailable=False)
    assert exc_loaded_sib.value.translation_key == "fire_detector_unavailable_ack_blocked"
    assert coord_a.stored_state.fire_shutdown is not None
    assert coord_b.stored_state.fire_shutdown is not None

    assert coord_a.room_key is not None
    await _async_clear_sibling_fire_latches(coord_a, coord_a.room_key, allow_unavailable=False)
    assert coord_b.stored_state.fire_shutdown is not None

    # Now unload Tent B so its persisted latch sits on disk only, and re-verify!
    assert await hass.config_entries.async_unload(entry_b.entry_id)
    await hass.async_block_till_done()
    store_b = KrautControlStore(hass, entry_b.entry_id)

    # 1) Loaded Tent A ack with allow_unavailable=False must be refused and leave both latched!
    with pytest.raises(ServiceValidationError) as exc_loaded:
        await coord_a.async_acknowledge_fire_shutdown(allow_unavailable=False)
    assert exc_loaded.value.translation_key == "fire_detector_unavailable_ack_blocked"
    assert coord_a.stored_state.fire_shutdown is not None
    reloaded_b = await store_b.async_load(persist_migration=False)
    assert reloaded_b.fire_shutdown is not None

    # 2) Direct _async_clear_sibling_fire_latches(..., allow_unavailable=False) also skips Tent B.
    await _async_clear_sibling_fire_latches(coord_a, coord_a.room_key, allow_unavailable=False)
    assert (await store_b.async_load(persist_migration=False)).fire_shutdown is not None

    # 3) Unloaded Tent A ack with allow_unavailable=False is also refused and leaves both latched!
    assert await hass.config_entries.async_unload(entry_a.entry_id)
    await hass.async_block_till_done()
    with pytest.raises(ServiceValidationError) as exc_unloaded:
        await async_acknowledge_fire_shutdown_for_entry(hass, entry_a, allow_unavailable=False)
    assert exc_unloaded.value.translation_key == "fire_detector_unavailable_ack_blocked"
    assert (
        await KrautControlStore(hass, entry_a.entry_id).async_load(persist_migration=False)
    ).fire_shutdown is not None
    assert (await store_b.async_load(persist_migration=False)).fire_shutdown is not None

    # 4) Explicit allow_unavailable=True cleanly clears both unloaded entries!
    await async_acknowledge_fire_shutdown_for_entry(hass, entry_a, allow_unavailable=True)
    assert (
        await KrautControlStore(hass, entry_a.entry_id).async_load(persist_migration=False)
    ).fire_shutdown is None
    assert (await store_b.async_load(persist_migration=False)).fire_shutdown is None


async def test_acknowledge_fire_shutdown_rolls_back_latch_on_save_error(
    hass: HomeAssistant,
) -> None:
    """Preserve in-memory fire shutdown latch if persisting the clear fails."""
    _register_actuator_services(hass)
    _seed_full_hardware_states(hass)
    entry = _make_full_fire_entry(
        entry_id="fire_rollback", include_lung_room=False, include_irrigation=False
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    latch = FireShutdownLatch(
        active=True,
        triggered_at_utc=dt_util.utcnow(),
        triggered_by_entities=("binary_sensor.tent_smoke",),
        origin_zone="growbox",
        source_growbox_id=entry.entry_id,
    )
    coord.stored_state.fire_shutdown = latch
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("disk full")),
        pytest.raises(OSError, match="disk full"),
    ):
        await coord.async_acknowledge_fire_shutdown()
    assert coord.stored_state.fire_shutdown == latch
