"""Unit tests for coordinator Logbook lifecycle, safety, hold, and action-hint activity helpers."""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime, timedelta, timezone
from typing import Any, cast
from unittest.mock import patch

from homeassistant.const import ATTR_DEVICE_ID, ATTR_ENTITY_ID, ATTR_NAME, CONF_NAME
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.activity_log import resolve_device_and_status_entity
from custom_components.kraut_control.adapters import (
    HardwareAdapter,
    ManualOverrideTracker,
    StartupGraceTracker,
    SwitchActuatorAdapter,
)
from custom_components.kraut_control.const import (
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
)
from custom_components.kraut_control.coordinator import (
    IrrigationZoneRuntime,
    KrautControlCoordinator,
    LungRoomDomainCoordinator,
)
from custom_components.kraut_control.coordinator import activity as coord_activity
from custom_components.kraut_control.coordinator.activity import (
    emit_lifecycle_activity,
    emit_safety_and_hold_activities,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerStatus,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    TickResult,
)
from custom_components.kraut_control.engine.models import ActionHint, SafetyEvent
from custom_components.kraut_control.identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)
from custom_components.kraut_control.persistence import KrautControlStore, StoredGrowboxState

_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _make_coordinator(
    hass: HomeAssistant,
    *,
    entry_id: str = "01KRAUTCOORDACT000000001",
    name: str = "Tent Alpha",
    state: StoredGrowboxState | None = None,
    adapters: dict[str, HardwareAdapter] | None = None,
    register_growbox_entities: bool = True,
) -> tuple[KrautControlCoordinator, str | None, str | None]:
    """Construct a real KrautControlCoordinator with optional device/status registry entries."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id=entry_id,
        title=name,
        data={CONF_NAME: name},
    )
    entry.add_to_hass(hass)

    device_id: str | None = None
    status_eid: str | None = None
    if register_growbox_entities and entry_id.strip():
        dev_reg = dr.async_get(hass)
        ent_reg = er.async_get(hass)
        dev = dev_reg.async_get_or_create(
            config_entry_id=entry.entry_id,
            identifiers={growbox_device_identifier(entry.entry_id)},
            name=name,
        )
        ent = ent_reg.async_get_or_create(
            "sensor",
            DOMAIN,
            entity_unique_id(entry.entry_id, "status"),
            config_entry=entry,
            device_id=dev.id,
        )
        device_id = dev.id
        status_eid = ent.entity_id

    stored = state if state is not None else StoredGrowboxState()
    grace = StartupGraceTracker(hass)
    override_tracker = ManualOverrideTracker(hass, startup_grace=grace)
    domain_arbiter = LungRoomDomainCoordinator(hass, startup_grace=grace)
    coord = KrautControlCoordinator(
        hass,
        entry=entry,
        store=KrautControlStore(hass, entry.entry_id),
        state=stored,
        startup_grace=grace,
        override_tracker=override_tracker,
        adapters=adapters if adapters is not None else {},
        domain_arbiter=domain_arbiter,
    )
    return coord, device_id, status_eid


def _register_irrigation_zone_entities(
    hass: HomeAssistant,
    *,
    entry: MockConfigEntry,
    subentry_id: str,
    zone_name: str,
) -> tuple[str, str]:
    """Register device and irrigation_status sensor entity for one irrigation zone subentry."""
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={subentry_device_identifier(entry.entry_id, subentry_id)},
        name=zone_name,
    )
    ent = ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "irrigation_status", subentry_id=subentry_id),
        config_entry=entry,
        device_id=dev.id,
    )
    return dev.id, ent.entity_id


def _tick_result(
    *,
    safety_events: tuple[SafetyEvent, ...] = (),
    action_hints: tuple[ActionHint, ...] = (),
) -> TickResult:
    return TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=safety_events,
        next_wakeup_utc=_NOW + timedelta(seconds=30),
        counters=PersistentCounters(),
        action_hints=action_hints,
    )


def _zone_runtime(
    *,
    zone_id: str,
    name: str,
    safety_events: tuple[SafetyEvent, ...] = (),
) -> IrrigationZoneRuntime:
    cmd = ActuatorCommand(
        actuator_id=f"switch.pump_{zone_id}",
        role=ActuatorRole.IRRIGATION_VALVE,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    return IrrigationZoneRuntime(
        config=IrrigationZoneConfig(
            zone_id=zone_id,
            name=name,
            actuator_id=cmd.actuator_id,
        ),
        telemetry=IrrigationZoneTelemetry(),
        result=IrrigationZoneResult(
            zone_id=zone_id,
            status=IrrigationZoneStatus.IDLE,
            command=cmd,
            state=IrrigationZonePersistentState(),
            target_vwc_band=RangeBand(30.0, 50.0),
            safety_events=safety_events,
        ),
    )


def _listen_activity(
    hass: HomeAssistant,
) -> tuple[list[Event[dict[str, Any]]], CALLBACK_TYPE]:
    """Subscribe synchronously on the event loop so captured event order is deterministic."""
    captured: list[Event[dict[str, Any]]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        captured.append(event)

    return captured, hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)


def test_public_exports() -> None:
    """Module exports only its public coordinator activity helpers."""
    assert coord_activity.__all__ == [
        "emit_lifecycle_activity",
        "emit_safety_and_hold_activities",
    ]
    for export_name in coord_activity.__all__:
        assert callable(getattr(coord_activity, export_name))


async def test_emit_lifecycle_activity_events_resolution_and_sanitization(
    hass: HomeAssistant,
) -> None:
    """Lifecycle events cover shift/harvest/run transitions, blank guards, and JSON safety."""
    coord, dev_id, status_eid = _make_coordinator(hass, name="Tent Alpha")
    captured, unsub = _listen_activity(hass)
    try:
        # 1) Bound coordinator method emits harvest slot open and lights-on shift transitions.
        coord.emit_lifecycle_activity(
            kind="harvest_slot_open",
            reason_key="harvest_slot_open",
        )
        coord.emit_lifecycle_activity(
            kind="lights_on_shift_started",
            reason_key="lights_on_shift_started",
            from_state="06:00",
            to_state="18:00",
            detail="30 min/d",
        )
        coord.emit_lifecycle_activity(
            kind="lights_on_shift_completed",
            reason_key="lights_on_shift_completed",
            to_state="18:00",
        )
        coord.emit_lifecycle_activity(
            kind="lights_on_shift_cancelled",
            reason_key="lights_on_shift_cancelled",
            from_state="18:00",
            to_state="10:00",
        )

        # 2) Blank kind fails closed and emits no event.
        emit_lifecycle_activity(coord, kind="", reason_key="phase_change")
        emit_lifecycle_activity(coord, kind="   ", reason_key="phase_change")

        # 3) Blank reason_key degrades cleanly to stripped kind; non-finite states are omitted
        # and IEEE-754 negative zero collapses to +0.0.
        emit_lifecycle_activity(
            coord,
            kind="  phase_change  ",
            reason_key="   ",
            from_state=float("nan"),
            to_state=float("inf"),
            detail="   ",
        )
        emit_lifecycle_activity(
            coord,
            kind="maintenance",
            reason_key="paused_tending",
            from_state=-0.0,
            to_state=cast(float, True),
            detail="  20  ",
        )

        # 4) Unregistered device/entity omits device_id and entity_id cleanly.
        unreg_coord, unreg_dev, unreg_eid = _make_coordinator(
            hass,
            entry_id="01KRAUTUNREG000000000001",
            name="Unregistered Tent",
            register_growbox_entities=False,
        )
        assert unreg_dev is None and unreg_eid is None
        unreg_coord.emit_lifecycle_activity(kind="resume_autopilot", reason_key="optimal")

        await hass.async_block_till_done()

        assert len(captured) == 7
        assert captured[0].data == {
            ATTR_NAME: "Tent Alpha",
            "kind": "harvest_slot_open",
            "reason_key": "harvest_slot_open",
            ATTR_ENTITY_ID: status_eid,
            ATTR_DEVICE_ID: dev_id,
        }
        assert captured[1].data == {
            ATTR_NAME: "Tent Alpha",
            "kind": "lights_on_shift_started",
            "reason_key": "lights_on_shift_started",
            ATTR_ENTITY_ID: status_eid,
            ATTR_DEVICE_ID: dev_id,
            "from_state": "06:00",
            "to_state": "18:00",
            "detail": "30 min/d",
        }
        assert captured[2].data["kind"] == "lights_on_shift_completed"
        assert captured[2].data["to_state"] == "18:00"
        assert "from_state" not in captured[2].data
        assert captured[3].data["kind"] == "lights_on_shift_cancelled"
        assert captured[3].data["from_state"] == "18:00"
        assert captured[3].data["to_state"] == "10:00"

        # Blank reason_key fell back to stripped kind; non-finite states & blank detail dropped.
        assert captured[4].data == {
            ATTR_NAME: "Tent Alpha",
            "kind": "phase_change",
            "reason_key": "phase_change",
            ATTR_ENTITY_ID: status_eid,
            ATTR_DEVICE_ID: dev_id,
        }

        # -0.0 normalized to +0.0; bool to_state dropped; detail trimmed.
        assert captured[5].data["from_state"] == 0.0
        assert math.copysign(1.0, float(captured[5].data["from_state"])) == 1.0
        assert "to_state" not in captured[5].data
        assert captured[5].data["detail"] == "20"

        # Unregistered growbox omits entity_id/device_id and persists entry_id fallback.
        assert captured[6].data == {
            ATTR_NAME: "Unregistered Tent",
            "kind": "resume_autopilot",
            "reason_key": "optimal",
            "entry_id": "01KRAUTUNREG000000000001",
        }

        for ev in captured:
            json.dumps(ev.data, allow_nan=False)
    finally:
        unsub()


async def test_tent_safety_events_rising_edge_dedup_priority_and_retrigger(
    hass: HomeAssistant,
) -> None:
    """Tent safety emission filters P2-P4, deduplicates within a tick, and re-arms on clear."""
    coord, dev_id, status_eid = _make_coordinator(hass, name="Growbox 1")
    captured, unsub = _listen_activity(hass)
    try:
        # 1) Tick 1: mix of P2/P3/P4 (ignored), blank code (ignored), duplicate P1 curing_burp,
        # and duplicate code escalating P1 -> P0 as well as P0 -> P1.
        res1 = _tick_result(
            safety_events=(
                SafetyEvent(
                    "ppfd_sensor_occluded", PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD, "k"
                ),
                SafetyEvent("curing_jar_too_dry", PriorityTier.P3_AGRONOMIC_TARGET, "k"),
                SafetyEvent("comfort_note", PriorityTier.P4_COMFORT_AND_EFFICIENCY, "k"),
                SafetyEvent("   ", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"),
                SafetyEvent(
                    "curing_burp_needed",
                    PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    "k",
                    target_id="jar_1",
                ),
                SafetyEvent(
                    "curing_burp_needed",
                    PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    "k",
                    target_id="jar_2",
                ),
                SafetyEvent("  escalated_alert  ", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"),
                SafetyEvent("escalated_alert", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"),
                SafetyEvent("water_leak_detected", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"),
                SafetyEvent("water_leak_detected", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"),
            ),
        )
        emit_safety_and_hold_activities(coord, res1, {}, now_utc=_NOW)
        await hass.async_block_till_done()

        assert [(ev.data["reason_key"], ev.data["priority"]) for ev in captured] == [
            ("curing_burp_needed", "P1"),
            ("escalated_alert", "P0"),
            ("water_leak_detected", "P0"),
        ]
        for ev in captured:
            assert ev.data[ATTR_NAME] == "Growbox 1"
            assert ev.data["kind"] == "safety"
            assert ev.data[ATTR_ENTITY_ID] == status_eid
            assert ev.data[ATTR_DEVICE_ID] == dev_id
        assert coord.activity.logged_safety_codes == {
            "curing_burp_needed",
            "escalated_alert",
            "water_leak_detected",
        }

        # 2) Tick 2: standing codes (even with whitespace padding) emit zero duplicates.
        captured.clear()
        res2 = _tick_result(
            safety_events=(
                SafetyEvent("curing_burp_needed", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"),
                SafetyEvent("  escalated_alert ", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"),
                SafetyEvent("water_leak_detected", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"),
            ),
        )
        emit_safety_and_hold_activities(coord, res2, {}, now_utc=_NOW + timedelta(seconds=30))
        await hass.async_block_till_done()
        assert captured == []

        # 3) Tick 3: water_leak_detected clears, escalated_alert drops to P2 (non-safety tier).
        res3 = _tick_result(
            safety_events=(
                SafetyEvent("curing_burp_needed", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"),
                SafetyEvent("escalated_alert", PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD, "k"),
            ),
        )
        emit_safety_and_hold_activities(coord, res3, {}, now_utc=_NOW + timedelta(seconds=60))
        await hass.async_block_till_done()
        assert captured == []
        assert coord.activity.logged_safety_codes == {"curing_burp_needed"}

        # 4) Tick 4: cleared codes re-trigger on rising edge while standing code stays quiet.
        res4 = _tick_result(
            safety_events=(
                SafetyEvent("curing_burp_needed", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"),
                SafetyEvent("escalated_alert", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"),
                SafetyEvent("water_leak_detected", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"),
            ),
        )
        emit_safety_and_hold_activities(coord, res4, {}, now_utc=_NOW + timedelta(seconds=90))
        await hass.async_block_till_done()
        assert [(ev.data["reason_key"], ev.data["priority"]) for ev in captured] == [
            ("escalated_alert", "P1"),
            ("water_leak_detected", "P0"),
        ]
    finally:
        unsub()


async def test_irrigation_safety_events_per_zone_resolution_dedup_and_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Irrigation safety events isolate per zone, skip blanks, and fall back to growbox name."""
    coord, _, _ = _make_coordinator(hass, name="Main Tent")
    entry = cast(MockConfigEntry, coord.entry)
    dev_a, eid_a = _register_irrigation_zone_entities(
        hass, entry=entry, subentry_id="zone_a", zone_name="Bed A"
    )
    dev_b, eid_b = _register_irrigation_zone_entities(
        hass, entry=entry, subentry_id="zone_b", zone_name="Bed B"
    )

    captured, unsub = _listen_activity(hass)
    try:
        # 1) Tick 1:
        # - blank zone_id is skipped
        # - zone_p2 has only P2 nutrient drift (no events emitted, no registry lookup needed)
        # - zone_a has duplicate code escalating P1->P0 plus a second distinct P1 event
        # - zone_b has the SAME code as zone_a and a blank zone name (falls back to "Main Tent")
        runtimes_1 = {
            "   ": _zone_runtime(
                zone_id="   ",
                name="Ignored",
                safety_events=(
                    SafetyEvent("irrigation_leak", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"),
                ),
            ),
            "zone_p2": _zone_runtime(
                zone_id="zone_p2",
                name="Nutrient Drift Only",
                safety_events=(
                    SafetyEvent("ec_drift", PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD, "k"),
                ),
            ),
            "zone_a": _zone_runtime(
                zone_id="zone_a",
                name="Bed A",
                safety_events=(
                    SafetyEvent("   ", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"),
                    SafetyEvent(
                        "irrigation_reservoir_empty", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"
                    ),
                    SafetyEvent(
                        "irrigation_reservoir_empty", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "k"
                    ),
                    SafetyEvent(
                        "irrigation_no_vwc_response", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"
                    ),
                ),
            ),
            "zone_b": _zone_runtime(
                zone_id="zone_b",
                name="   ",
                safety_events=(
                    SafetyEvent(
                        "irrigation_reservoir_empty", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"
                    ),
                ),
            ),
        }

        with patch(
            "custom_components.kraut_control.coordinator.activity.resolve_device_and_status_entity",
            wraps=resolve_device_and_status_entity,
        ) as resolve_spy:
            emit_safety_and_hold_activities(coord, _tick_result(), runtimes_1, now_utc=_NOW)
            await hass.async_block_till_done()
            # 1 growbox status lookup + 1 for zone_a (2 new events) + 1 for zone_b (not zone_p2).
            assert resolve_spy.call_count == 3

        assert len(captured) == 3
        assert captured[0].data == {
            ATTR_NAME: "Bed A",
            "kind": "safety",
            "reason_key": "irrigation_reservoir_empty",
            ATTR_ENTITY_ID: eid_a,
            ATTR_DEVICE_ID: dev_a,
            "priority": "P0",
        }
        assert captured[1].data == {
            ATTR_NAME: "Bed A",
            "kind": "safety",
            "reason_key": "irrigation_no_vwc_response",
            ATTR_ENTITY_ID: eid_a,
            ATTR_DEVICE_ID: dev_a,
            "priority": "P1",
        }
        assert captured[2].data == {
            ATTR_NAME: "Main Tent",
            "kind": "safety",
            "reason_key": "irrigation_reservoir_empty",
            ATTR_ENTITY_ID: eid_b,
            ATTR_DEVICE_ID: dev_b,
            "priority": "P1",
        }
        assert coord.activity.logged_irrigation_safety_codes == {
            ("zone_a", "irrigation_reservoir_empty"),
            ("zone_a", "irrigation_no_vwc_response"),
            ("zone_b", "irrigation_reservoir_empty"),
        }

        # 2) Tick 2: standing alerts emit nothing and skip zone registry resolution.
        captured.clear()
        with patch(
            "custom_components.kraut_control.coordinator.activity.resolve_device_and_status_entity",
            wraps=resolve_device_and_status_entity,
        ) as resolve_spy:
            emit_safety_and_hold_activities(
                coord, _tick_result(), runtimes_1, now_utc=_NOW + timedelta(seconds=30)
            )
            await hass.async_block_till_done()
            assert resolve_spy.call_count == 1
        assert captured == []

        # 3) Tick 3: zone_a clears and zone_b is removed; only active codes remain tracked.
        runtimes_3 = {
            "zone_a": _zone_runtime(zone_id="zone_a", name="Bed A", safety_events=()),
        }
        emit_safety_and_hold_activities(
            coord, _tick_result(), runtimes_3, now_utc=_NOW + timedelta(seconds=60)
        )
        await hass.async_block_till_done()
        assert coord.activity.logged_irrigation_safety_codes == set()

        # 4) Tick 4: zone_a re-triggers -> emits fresh event.
        runtimes_4 = {
            "zone_a": _zone_runtime(
                zone_id="zone_a",
                name="Bed A",
                safety_events=(
                    SafetyEvent(
                        "irrigation_reservoir_empty", PriorityTier.P1_CROP_AND_MOLD_GUARD, "k"
                    ),
                ),
            ),
        }
        emit_safety_and_hold_activities(
            coord, _tick_result(), runtimes_4, now_utc=_NOW + timedelta(seconds=90)
        )
        await hass.async_block_till_done()
        assert len(captured) == 1
        assert captured[0].data["reason_key"] == "irrigation_reservoir_empty"
        assert captured[0].data[ATTR_ENTITY_ID] == eid_a
    finally:
        unsub()


async def test_action_hints_rising_edge_dedup_details_and_snooze_reset(
    hass: HomeAssistant,
) -> None:
    """Action hints emit on rising edge, deduplicate within a tick, and re-arm on clear/snooze."""
    coord, dev_id, status_eid = _make_coordinator(hass, name="Hint Tent")
    captured, unsub = _listen_activity(hass)
    try:
        # 1) Tick 1:
        # - blank hint code is ignored
        # - duplicate refill_or_empty_appliance where first has blank detail and second has "humidifier"
        # - duplicate water_manually where first has "Bed 1" and second has "Bed 2" (keeps first)
        # - open_window_cool has no detail_target
        res1 = _tick_result(
            action_hints=(
                ActionHint(code=cast(Any, "   "), severity="warning"),
                ActionHint(
                    code="refill_or_empty_appliance",
                    severity="warning",
                    detail_target="   ",
                ),
                ActionHint(
                    code="refill_or_empty_appliance",
                    severity="warning",
                    detail_target="humidifier",
                ),
                ActionHint(
                    code="water_manually",
                    severity="warning",
                    detail_target="Bed 1",
                ),
                ActionHint(
                    code="water_manually",
                    severity="warning",
                    detail_target="Bed 2",
                ),
                ActionHint(
                    code="open_window_cool",
                    severity="info",
                    detail_target=None,
                ),
            ),
        )
        emit_safety_and_hold_activities(coord, res1, {}, now_utc=_NOW)
        await hass.async_block_till_done()

        assert len(captured) == 3
        assert captured[0].data == {
            ATTR_NAME: "Hint Tent",
            "kind": "action_hint",
            "reason_key": "refill_or_empty_appliance",
            ATTR_ENTITY_ID: status_eid,
            ATTR_DEVICE_ID: dev_id,
            "detail": "humidifier",
        }
        assert captured[1].data == {
            ATTR_NAME: "Hint Tent",
            "kind": "action_hint",
            "reason_key": "water_manually",
            ATTR_ENTITY_ID: status_eid,
            ATTR_DEVICE_ID: dev_id,
            "detail": "Bed 1",
        }
        assert captured[2].data == {
            ATTR_NAME: "Hint Tent",
            "kind": "action_hint",
            "reason_key": "open_window_cool",
            ATTR_ENTITY_ID: status_eid,
            ATTR_DEVICE_ID: dev_id,
        }
        assert coord.activity.logged_action_hint_codes == {
            "refill_or_empty_appliance",
            "water_manually",
            "open_window_cool",
        }

        # 2) Tick 2: standing hints emit zero duplicates.
        captured.clear()
        emit_safety_and_hold_activities(coord, res1, {}, now_utc=_NOW + timedelta(seconds=30))
        await hass.async_block_till_done()
        assert captured == []

        # 3) Snoozing one code (discard) re-arms only that code when it remains/becomes active.
        coord.activity.logged_action_hint_codes.discard("open_window_cool")
        emit_safety_and_hold_activities(
            coord,
            _tick_result(
                action_hints=(
                    ActionHint(code="water_manually", severity="warning", detail_target="Bed 1"),
                    ActionHint(code="open_window_cool", severity="info"),
                )
            ),
            {},
            now_utc=_NOW + timedelta(seconds=60),
        )
        await hass.async_block_till_done()
        assert [ev.data["reason_key"] for ev in captured] == ["open_window_cool"]
        assert coord.activity.logged_action_hint_codes == {"water_manually", "open_window_cool"}

        # 4) All hints clear -> tracked set empties.
        captured.clear()
        emit_safety_and_hold_activities(
            coord, _tick_result(), {}, now_utc=_NOW + timedelta(seconds=90)
        )
        await hass.async_block_till_done()
        assert captured == []
        assert coord.activity.logged_action_hint_codes == set()
    finally:
        unsub()


async def test_manual_holds_cold_boot_seeding_timezone_and_release_lifecycle(
    hass: HomeAssistant,
) -> None:
    """Manual holds honor cold-boot seeding, UTC normalization, blank guards, and hold release."""
    persisted_until = _NOW + timedelta(minutes=25)
    initial_state = StoredGrowboxState(manual_holds={"fan.exhaust": persisted_until})
    fan_adapter = SwitchActuatorAdapter(
        hass,
        actuator_id="fan.exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.exhaust",
    )
    hum_adapter = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.humidifier",
        role=ActuatorRole.HUMIDIFIER,
        entity_id="switch.humidifier",
    )
    coord, dev_id, status_eid = _make_coordinator(
        hass,
        name="Hold Tent",
        state=initial_state,
        adapters={"fan.exhaust": fan_adapter, "switch.humidifier": hum_adapter},
    )

    captured, unsub = _listen_activity(hass)
    try:
        # 1) Cold-boot first tick must NOT re-emit already-persisted manual holds.
        emit_safety_and_hold_activities(coord, _tick_result(), {}, now_utc=_NOW)
        await hass.async_block_till_done()
        assert captured == []
        assert coord.activity.logged_manual_holds == {"fan.exhaust"}

        # 2) New hold with non-UTC offset-aware now_utc normalizes cleanly to UTC; blank keys skip.
        tz_plus2 = timezone(timedelta(hours=2))
        now_plus2 = datetime(2026, 6, 15, 14, 0, tzinfo=tz_plus2)  # == 12:00 UTC
        coord.stored_state.manual_holds["switch.humidifier"] = _NOW + timedelta(minutes=15)
        coord.stored_state.manual_holds["   "] = _NOW + timedelta(minutes=15)
        emit_safety_and_hold_activities(coord, _tick_result(), {}, now_utc=now_plus2)
        await hass.async_block_till_done()

        assert len(captured) == 1
        assert captured[0].data == {
            ATTR_NAME: "Hold Tent",
            "kind": "manual_hold",
            "reason_key": "manual_hold_active",
            ATTR_ENTITY_ID: status_eid,
            ATTR_DEVICE_ID: dev_id,
            "role": ActuatorRole.HUMIDIFIER.value,
            "target_entity_id": "switch.humidifier",
            "detail": "15",
        }
        assert coord.activity.logged_manual_holds == {"fan.exhaust", "switch.humidifier"}

        # 3) Repeated tick with naive now_utc normalizes to UTC and emits no duplicates.
        captured.clear()
        naive_now = datetime(2026, 6, 15, 12, 1)
        emit_safety_and_hold_activities(coord, _tick_result(), {}, now_utc=naive_now)
        await hass.async_block_till_done()
        assert captured == []

        # 4) Hold expires -> note_hold_releases -> resumed command logs -> post-dispatch
        # emit_safety_and_hold_activities preserves the resumed command in debouncer.
        coord.stored_state.manual_holds = {}
        coord.activity.note_hold_releases(())
        assert coord.activity.resumed_from_hold("fan.exhaust") is True
        resumed_cmd = ActuatorCommand(
            actuator_id="fan.exhaust",
            role=ActuatorRole.EXHAUST_FAN,
            turn_on=True,
            level_pct=42.0,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="passive_exhaust_cooling",
        )
        coord.activity.note_dispatch(resumed_cmd, dispatched=True, coalesced=False, log_full=True)
        emit_safety_and_hold_activities(
            coord,
            _tick_result(),
            {},
            now_utc=_NOW + timedelta(minutes=26),
        )
        await hass.async_block_till_done()
        assert captured == []
        assert coord.activity.logged_manual_holds == set()
        assert (
            coord.activity.debouncer.will_log_command(
                ActuatorCommand(
                    actuator_id="fan.exhaust",
                    role=ActuatorRole.EXHAUST_FAN,
                    turn_on=True,
                    level_pct=44.0,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    reason_key="passive_exhaust_cooling",
                )
            )
            is False
        )

        # 5) Re-triggering a manual hold after expiry emits a fresh event (even without adapter).
        late_now = _NOW + timedelta(minutes=30)
        coord.stored_state.manual_holds = {
            "fan.exhaust": late_now + timedelta(minutes=20),
            "switch.unregistered": late_now + timedelta(minutes=5),
        }
        emit_safety_and_hold_activities(coord, _tick_result(), {}, now_utc=late_now)
        await hass.async_block_till_done()

        assert len(captured) == 2
        by_target = {ev.data["target_entity_id"]: ev.data for ev in captured}
        assert by_target["fan.exhaust"]["role"] == ActuatorRole.EXHAUST_FAN.value
        assert by_target["fan.exhaust"]["detail"] == "20"
        assert "role" not in by_target["switch.unregistered"]
        assert by_target["switch.unregistered"]["detail"] == "5"
    finally:
        unsub()
