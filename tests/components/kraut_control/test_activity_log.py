"""Unit tests for KrautControl runtime activity logging, debouncing, and hold tracking."""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from datetime import UTC, datetime, timedelta, timezone
from typing import Any, cast

import pytest
from homeassistant.const import ATTR_DEVICE_ID, ATTR_ENTITY_ID, ATTR_NAME
from homeassistant.core import Context, Event, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import activity_log
from custom_components.kraut_control.activity_log import (
    KIND_ICONS,
    ROLE_ICONS,
    ActivityDebouncer,
    ActuatorActivityTracker,
    async_fire_activity_event,
    async_fire_command_event,
    canonicalize_context_id,
    clear_activity_buffer,
    command_state_transition,
    format_attribution_name,
    get_recent_activity_events,
    is_manual_command_reason,
    priority_code,
    resolve_device_and_status_entity,
)
from custom_components.kraut_control.adapters import AdapterWriteResult, HardwareAdapter
from custom_components.kraut_control.const import (
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    EVENT_KRAUT_CONTROL_COMMAND,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    PriorityTier,
)
from custom_components.kraut_control.identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)


def _cmd(
    *,
    actuator_id: str = "fan.exhaust",
    role: ActuatorRole = ActuatorRole.EXHAUST_FAN,
    turn_on: bool = True,
    level_pct: float | None = 40.0,
    priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    reason_key: str = "passive_exhaust_cooling",
) -> ActuatorCommand:
    return ActuatorCommand(
        actuator_id=actuator_id,
        role=role,
        turn_on=turn_on,
        level_pct=level_pct,
        priority=priority,
        reason_key=reason_key,
    )


class _RoleStub:
    """Minimal adapter stub exposing only ``role`` for hold-event attribution tests."""

    def __init__(self, role: ActuatorRole) -> None:
        self._role = role

    @property
    def role(self) -> ActuatorRole:
        return self._role


class _FakeAdapter:
    """Async adapter stub recording ``async_apply`` arguments and driving ``before_dispatch``."""

    def __init__(
        self,
        *,
        result: AdapterWriteResult,
        invoke_hook: bool = True,
        context: Context | None = None,
    ) -> None:
        self.result = result
        self.invoke_hook = invoke_hook
        self.context = context or Context()
        self.calls: list[tuple[ActuatorCommand, datetime]] = []

    async def async_apply(
        self,
        command: ActuatorCommand,
        *,
        now_utc: datetime,
        before_dispatch: Callable[[Context], None] | None = None,
    ) -> AdapterWriteResult:
        self.calls.append((command, now_utc))
        if self.invoke_hook and before_dispatch is not None:
            before_dispatch(self.context)
        return self.result


def test_public_exports_and_immutable_icon_tables() -> None:
    """Module exports are explicit and icon/priority lookup mappings are read-only."""
    for name in activity_log.__all__:
        assert hasattr(activity_log, name)

    assert set(ROLE_ICONS) == {role.value for role in ActuatorRole}
    assert all(icon.startswith("mdi:") for icon in ROLE_ICONS.values())
    assert all(icon.startswith("mdi:") for icon in KIND_ICONS.values())

    with pytest.raises(TypeError):
        cast(dict[str, str], ROLE_ICONS)["extra"] = "mdi:alert"
    with pytest.raises(TypeError):
        cast(dict[str, str], KIND_ICONS)["extra"] = "mdi:alert"

    assert {priority_code(tier) for tier in PriorityTier} == {"P0", "P1", "P2", "P3", "P4"}
    assert priority_code(PriorityTier.P0_LIFE_AND_FLOOD_SAFETY) == "P0"
    assert priority_code(PriorityTier.P4_COMFORT_AND_EFFICIENCY) == "P4"


def test_debouncer_threshold_sanitization_and_independent_copy() -> None:
    """Non-finite/negative thresholds normalize safely and copy() isolates history."""
    for bad_delta in (float("nan"), float("inf"), float("-inf"), cast(float, True)):
        deb = ActivityDebouncer(min_delta_pct=bad_delta)
        deb.record_logged_command(_cmd(level_pct=40.0))
        # Falls back to default 10% threshold instead of suppressing or flooding everything.
        assert deb.will_log_command(_cmd(level_pct=45.0)) is False
        assert deb.will_log_command(_cmd(level_pct=50.0)) is True

    # Negative or -0.0 threshold clamps to 0.0 (logs even zero-delta commands).
    zero_deb = ActivityDebouncer(min_delta_pct=-5.0)
    zero_deb.record_logged_command(_cmd(level_pct=40.0))
    assert zero_deb.will_log_command(_cmd(level_pct=40.0)) is True

    neg_zero_deb = ActivityDebouncer(min_delta_pct=-0.0)
    neg_zero_deb.record_logged_command(_cmd(level_pct=40.0))
    assert neg_zero_deb.will_log_command(_cmd(level_pct=40.0)) is True

    original = ActivityDebouncer(min_delta_pct=10.0)
    original.record_logged_command(_cmd(actuator_id="fan.a", level_pct=40.0))
    cloned = original.copy()
    assert cloned.will_log_command(_cmd(actuator_id="fan.a", level_pct=44.0)) is False

    # Mutating the clone leaves the original untouched and vice versa.
    cloned.forget("fan.a")
    assert cloned.will_log_command(_cmd(actuator_id="fan.a", level_pct=44.0)) is True
    assert original.will_log_command(_cmd(actuator_id="fan.a", level_pct=44.0)) is False
    original.clear()
    assert original.will_log_command(_cmd(actuator_id="fan.a", level_pct=44.0)) is True


def test_debouncer_edges_ramps_p0_and_non_finite_levels() -> None:
    """Continuous debouncing handles binary roles, P0 cutoffs, ramps, -0.0, and NaN/Inf."""
    deb = ActivityDebouncer(min_delta_pct=10.0)

    # Binary roles always log on every command.
    hum_cmd = _cmd(actuator_id="switch.hum", role=ActuatorRole.HUMIDIFIER, level_pct=None)
    assert deb.will_log_command(hum_cmd) is True
    deb.record_logged_command(hum_cmd)
    assert deb.will_log_command(hum_cmd) is True

    # First continuous command logs; same reason within delta suppresses; >= delta logs.
    first = _cmd(level_pct=40.0)
    assert deb.will_log_command(first) is True
    deb.record_logged_command(first)
    assert deb.will_log_command(_cmd(level_pct=49.9)) is False
    assert deb.will_log_command(_cmd(level_pct=50.0)) is True

    # Reason change logs even at identical level; on/off edge logs even within delta.
    assert deb.will_log_command(_cmd(level_pct=40.0, reason_key="pre_dark_purge")) is True
    assert deb.will_log_command(_cmd(turn_on=False, level_pct=40.0)) is True

    # Sunrise / sunset ramps suppress intermediate steps, but P0 safety always logs.
    ramp_start = _cmd(
        actuator_id="light.led",
        role=ActuatorRole.GROW_LIGHT,
        level_pct=10.0,
        reason_key="sunrise_ramp",
    )
    assert deb.will_log_command(ramp_start) is True
    deb.record_logged_command(ramp_start)
    assert (
        deb.will_log_command(
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=80.0,
                reason_key="sunrise_ramp",
            )
        )
        is False
    )
    assert (
        deb.will_log_command(
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=80.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="sunrise_ramp",
            )
        )
        is True
    )
    assert (
        deb.will_log_command(
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=100.0,
                reason_key="photoperiod_day",
            )
        )
        is True
    )

    # Non-finite level_pct normalizes to None and never wedges subsequent finite commands.
    deb.record_logged_command(_cmd(actuator_id="fan.nan", level_pct=40.0))
    nan_cmd = _cmd(actuator_id="fan.nan", level_pct=float("nan"))
    assert deb.will_log_command(nan_cmd) is True
    deb.record_logged_command(nan_cmd)
    assert deb.will_log_command(_cmd(actuator_id="fan.nan", level_pct=float("inf"))) is False
    assert deb.will_log_command(_cmd(actuator_id="fan.nan", level_pct=None)) is False
    assert deb.will_log_command(_cmd(actuator_id="fan.nan", level_pct=45.0)) is True

    # -0.0 and +0.0 normalize identically.
    deb.record_logged_command(_cmd(actuator_id="fan.zero", level_pct=-0.0))
    assert deb.will_log_command(_cmd(actuator_id="fan.zero", level_pct=0.0)) is False
    assert deb.will_log_command(_cmd(actuator_id="fan.zero", level_pct=10.0)) is True


def test_command_state_transition_all_roles_and_non_finite_guards() -> None:
    """State transitions handle covers, continuous levels, binary roles, and non-finite inputs."""
    # Shading cover inverts on/off to closed/opened.
    assert command_state_transition(
        _cmd(role=ActuatorRole.SHADING_COVER, turn_on=True, level_pct=None),
        None,
    ) == (None, "closed")
    assert command_state_transition(
        _cmd(role=ActuatorRole.SHADING_COVER, turn_on=False, level_pct=None),
        ActuatorStateSnapshot("cover.s", ActuatorRole.SHADING_COVER, True),
    ) == ("closed", "opened")
    assert command_state_transition(
        _cmd(role=ActuatorRole.SHADING_COVER, turn_on=True, level_pct=None),
        ActuatorStateSnapshot("cover.s", ActuatorRole.SHADING_COVER, False),
    ) == ("opened", "closed")

    # Continuous role with finite target levels.
    assert command_state_transition(
        _cmd(level_pct=55.6),
        ActuatorStateSnapshot("fan.e", ActuatorRole.EXHAUST_FAN, True, 39.4),
    ) == (39, 56)
    assert command_state_transition(
        _cmd(turn_on=False, level_pct=50.0),
        ActuatorStateSnapshot("fan.e", ActuatorRole.EXHAUST_FAN, True, 40.0),
    ) == (40, 0)
    assert command_state_transition(_cmd(level_pct=-0.0), None) == (None, 0)

    # Non-finite or bool previous snapshot level becomes None rather than crashing round().
    for bad_prev in (float("nan"), float("inf"), float("-inf"), cast(float, True)):
        assert command_state_transition(
            _cmd(level_pct=50.0),
            ActuatorStateSnapshot("fan.e", ActuatorRole.EXHAUST_FAN, True, bad_prev),
        ) == (None, 50)

    # Continuous role with None or non-finite command level falls back to binary on/off.
    for bad_cmd_level in (None, float("nan"), float("inf"), float("-inf"), cast(float, False)):
        assert command_state_transition(
            _cmd(turn_on=True, level_pct=bad_cmd_level),
            ActuatorStateSnapshot("fan.e", ActuatorRole.EXHAUST_FAN, False, 0.0),
        ) == ("off", "on")
        assert command_state_transition(
            _cmd(turn_on=False, level_pct=bad_cmd_level),
            None,
        ) == (None, "off")

    # Binary actuator roles always use on/off transitions.
    assert command_state_transition(
        _cmd(role=ActuatorRole.HUMIDIFIER, turn_on=True, level_pct=60.0),
        ActuatorStateSnapshot("switch.h", ActuatorRole.HUMIDIFIER, False),
    ) == ("off", "on")
    assert command_state_transition(
        _cmd(role=ActuatorRole.IRRIGATION_VALVE, turn_on=False, level_pct=None),
        ActuatorStateSnapshot("switch.v", ActuatorRole.IRRIGATION_VALVE, True),
    ) == ("on", "off")


def test_is_manual_command_reason_and_format_attribution_name() -> None:
    """Manual reason detection supports qualifiers/blanks and attribution formats cleanly."""
    assert is_manual_command_reason("manual_water_now_pulse") is True
    assert is_manual_command_reason("manual_water_now_pulse:zone_1") is True
    assert is_manual_command_reason("  inspection_light_dim  ") is True
    assert is_manual_command_reason("ac_infinity_mode_takeover") is True

    assert is_manual_command_reason("paused_tending", maintenance_pause_active=False) is False
    assert is_manual_command_reason("paused_tending", maintenance_pause_active=True) is True
    assert (
        is_manual_command_reason("tending_gentle_exhaust:50", maintenance_pause_active=True) is True
    )
    assert is_manual_command_reason("tending_gentle_breeze", maintenance_pause_active=True) is True
    assert (
        is_manual_command_reason("passive_exhaust_cooling", maintenance_pause_active=True) is False
    )
    assert is_manual_command_reason("") is False
    assert is_manual_command_reason("   ") is False
    assert is_manual_command_reason(None) is False

    assert format_attribution_name(None) == "KrautControl"
    assert format_attribution_name("") == "KrautControl"
    assert format_attribution_name("   ") == "KrautControl"
    assert format_attribution_name(cast(str | None, 42)) == "KrautControl"
    assert format_attribution_name("  Zelt 1  ") == "KrautControl · Zelt 1"
    assert format_attribution_name("KrautControl") == "KrautControl"
    assert format_attribution_name("KrautControl · Zelt 1") == "KrautControl · Zelt 1"
    assert (
        format_attribution_name("Zelt 1", manual=True, language="de-AT")
        == "KrautControl · Zelt 1 (Manuell)"
    )
    assert (
        format_attribution_name("Tent 1", manual=True, language="en")
        == "KrautControl · Tent 1 (Manual)"
    )
    assert (
        format_attribution_name(None, manual=True, language="xx-UNKNOWN") == "KrautControl (Manual)"
    )


def test_tracker_bookkeeping_copy_reset_forget_and_retain() -> None:
    """Tracker copy/reset/forget/retain isolate mutable state and preserve safety latches."""
    src = ActuatorActivityTracker(logged_manual_holds=("fan.a", "fan.b"))
    src.debouncer.record_logged_command(_cmd(actuator_id="fan.a", level_pct=50.0))
    src.pending_hold_release_log.add("fan.c")
    src.logged_safety_codes.add("water_leak_detected")
    src.logged_irrigation_safety_codes.add(("z1", "no_vwc"))
    src.logged_action_hint_codes.add("open_window_dry")

    dst = ActuatorActivityTracker()
    dst.copy_hold_state_from(src)
    assert dst.logged_manual_holds == {"fan.a", "fan.b"}
    assert dst.pending_hold_release_log == {"fan.c"}
    assert dst.debouncer is not src.debouncer
    assert dst.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=52.0)) is False

    # Mutating dst does not affect src.
    dst.forget_actuator("fan.a")
    assert "fan.a" not in dst.logged_manual_holds
    assert dst.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=52.0)) is True
    assert "fan.a" in src.logged_manual_holds
    assert src.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=52.0)) is False

    # retain_holds drops cleared holds only.
    src.retain_holds(("fan.b",))
    assert src.logged_manual_holds == {"fan.b"}

    # reset() clears holds/pending/debouncer but leaves safety & action-hint latches intact.
    src.reset()
    assert src.logged_manual_holds == set()
    assert src.pending_hold_release_log == set()
    assert src.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=52.0)) is True
    assert src.logged_safety_codes == {"water_leak_detected"}
    assert src.logged_irrigation_safety_codes == {("z1", "no_vwc")}
    assert src.logged_action_hint_codes == {"open_window_dry"}


def test_tracker_note_hold_releases_and_note_dispatch_matrix() -> None:
    """Hold release tagging and post-dispatch bookkeeping cover all dispatch outcomes."""
    tracker = ActuatorActivityTracker(logged_manual_holds=("fan.a", "fan.b"))
    tracker.debouncer.record_logged_command(_cmd(actuator_id="fan.a", level_pct=40.0))
    tracker.pending_hold_release_log.add("fan.b")

    # fan.a expires (forgets debouncer, tagged resumed, dropped from logged_manual_holds);
    # fan.b remains active (cleared from pending_hold_release_log).
    tracker.note_hold_releases(("fan.b",))
    assert tracker.resumed_from_hold("fan.a") is True
    assert tracker.resumed_from_hold("fan.b") is False
    assert tracker.logged_manual_holds == {"fan.b"}
    assert tracker.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=42.0)) is True

    # Skipped/failed dispatch keeps pending tag and does not advance debouncer.
    cmd_a = _cmd(actuator_id="fan.a", level_pct=42.0)
    tracker.note_dispatch(cmd_a, dispatched=False, coalesced=False, log_full=True)
    assert tracker.resumed_from_hold("fan.a") is True
    assert tracker.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=42.0)) is True

    # Coalesced dispatch clears pending tag but does not advance debouncer.
    tracker.note_dispatch(cmd_a, dispatched=False, coalesced=True, log_full=True)
    assert tracker.resumed_from_hold("fan.a") is False
    assert tracker.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=42.0)) is True

    # Dispatched with log_full=False clears pending tag without recording in debouncer.
    tracker.pending_hold_release_log.add("fan.a")
    tracker.note_dispatch(cmd_a, dispatched=True, coalesced=False, log_full=False)
    assert tracker.resumed_from_hold("fan.a") is False
    assert tracker.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=42.0)) is True

    # Dispatched with log_full=True advances debouncer.
    tracker.note_dispatch(cmd_a, dispatched=True, coalesced=False, log_full=True)
    assert tracker.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=44.0)) is False


def test_resolve_device_and_status_entity_registry_and_blank_guards(
    hass: HomeAssistant,
) -> None:
    """Registry resolution works for growbox/subentries and fails closed on blank IDs."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_abc", title="Tent Alpha")
    entry.add_to_hass(hass)

    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    # Unregistered growbox returns (None, None).
    assert resolve_device_and_status_entity(hass, entry_id=entry.entry_id, status_key="status") == (
        None,
        None,
    )

    parent_dev = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={growbox_device_identifier(entry.entry_id)},
        name="Tent Alpha",
    )
    # Device registered without sensor yet.
    assert resolve_device_and_status_entity(hass, entry_id=entry.entry_id, status_key="status") == (
        parent_dev.id,
        None,
    )

    parent_ent = ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "status"),
        config_entry=entry,
        device_id=parent_dev.id,
    )
    assert resolve_device_and_status_entity(hass, entry_id=entry.entry_id, status_key="status") == (
        parent_dev.id,
        parent_ent.entity_id,
    )

    # Subentry device and status entity resolution.
    sub_id = "sub_irr_1"
    sub_dev = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={subentry_device_identifier(entry.entry_id, sub_id)},
        via_device_id=parent_dev.id,
        name="Bed 1",
    )
    sub_ent = ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "irrigation_status", subentry_id=sub_id),
        config_entry=entry,
        device_id=sub_dev.id,
    )
    assert resolve_device_and_status_entity(
        hass,
        entry_id=entry.entry_id,
        status_key="irrigation_status",
        subentry_id=sub_id,
    ) == (sub_dev.id, sub_ent.entity_id)

    # Blank entry_id fails closed; blank subentry_id never falls back to parent growbox.
    assert resolve_device_and_status_entity(hass, entry_id="", status_key="status") == (None, None)
    assert resolve_device_and_status_entity(hass, entry_id="   ", status_key="status") == (
        None,
        None,
    )
    assert resolve_device_and_status_entity(
        hass, entry_id=entry.entry_id, status_key="status", subentry_id=""
    ) == (None, None)
    assert resolve_device_and_status_entity(
        hass, entry_id=entry.entry_id, status_key="status", subentry_id="   "
    ) == (None, None)

    # Blank status_key still returns resolved device_id without raising ValueError.
    assert resolve_device_and_status_entity(hass, entry_id=entry.entry_id, status_key="  ") == (
        parent_dev.id,
        None,
    )


async def test_fire_activity_and_command_events_sanitization_and_json_safety(
    hass: HomeAssistant,
) -> None:
    """Fired activity and command events strip blanks, drop non-finite/bool, and emit valid JSON."""
    activity_events: list[Event[dict[str, Any]]] = []
    command_events: list[Event[dict[str, Any]]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        activity_events.append(event)

    @callback
    def _on_command(event: Event[dict[str, Any]]) -> None:
        command_events.append(event)

    unsub_act = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    unsub_cmd = hass.bus.async_listen(EVENT_KRAUT_CONTROL_COMMAND, _on_command)
    try:
        # 1) Minimal activity event omits all optional fields and boolean flags when False.
        async_fire_activity_event(
            hass,
            name="  Tent 1  ",
            kind="  safety  ",
            reason_key="  water_leak_detected  ",
        )
        # 2) Full activity event populates every optional field and preserves shared Context.
        ctx = Context()
        async_fire_activity_event(
            hass,
            name="Tent 1",
            kind="actuator",
            reason_key="passive_exhaust_cooling",
            entity_id="sensor.tent_1_status",
            device_id="dev_1",
            role="exhaust_fan",
            target_entity_id="fan.exhaust",
            from_state=40,
            to_state=60.5,
            priority="P3",
            detail="Zone A",
            from_manual_hold=True,
            manual=True,
            context=ctx,
        )
        # 3) Non-finite floats, bools, oversized ints, and blank strings are dropped; -0.0 -> 0.0.
        for bad_state in (
            "",
            "   ",
            True,
            False,
            float("nan"),
            float("inf"),
            float("-inf"),
            10**400,
        ):
            async_fire_activity_event(
                hass,
                name="Tent 1",
                kind="actuator",
                reason_key="optimal",
                entity_id="   ",
                device_id="",
                role=" ",
                target_entity_id=" ",
                from_state=bad_state,
                to_state=bad_state,
                priority="",
                detail="   ",
            )
        async_fire_activity_event(
            hass,
            name="",
            kind="actuator",
            reason_key="optimal",
            from_state=-0.0,
            to_state="  closed  ",
        )

        # 4) Command events: empty/blank vs fully populated (always omitting entity_id/device_id).
        cmd_ctx = Context()
        async_fire_command_event(
            hass,
            name="   ",
            role="",
            reason_key="  ",
            target_entity_id=" ",
            detail="",
            manual=False,
        )
        async_fire_command_event(
            hass,
            name="  Tent 1  ",
            role="exhaust_fan",
            reason_key="passive_exhaust_cooling",
            target_entity_id="fan.exhaust",
            detail="Zone A",
            manual=True,
            context=cmd_ctx,
        )
        await hass.async_block_till_done()

        assert activity_events[0].data == {
            ATTR_NAME: "Tent 1",
            "kind": "safety",
            "reason_key": "water_leak_detected",
        }
        assert activity_events[1].context.id == ctx.id
        assert activity_events[1].data == {
            ATTR_NAME: "Tent 1",
            "kind": "actuator",
            "reason_key": "passive_exhaust_cooling",
            ATTR_ENTITY_ID: "sensor.tent_1_status",
            ATTR_DEVICE_ID: "dev_1",
            "role": "exhaust_fan",
            "target_entity_id": "fan.exhaust",
            "from_state": 40,
            "to_state": 60.5,
            "priority": "P3",
            "detail": "Zone A",
            "from_manual_hold": True,
            "manual": True,
        }
        assert type(activity_events[1].data["from_state"]) is int

        # All 8 invalid-state events omitted optional keys and rejected non-finite/bool states.
        for ev in activity_events[2:10]:
            assert ev.data == {
                ATTR_NAME: "Tent 1",
                "kind": "actuator",
                "reason_key": "optimal",
            }
            json.dumps(ev.data, allow_nan=False)

        neg_zero_ev = activity_events[10]
        assert neg_zero_ev.data["from_state"] == 0.0
        assert type(neg_zero_ev.data["from_state"]) is float
        assert math.copysign(1.0, neg_zero_ev.data["from_state"]) == 1.0
        assert neg_zero_ev.data["to_state"] == "closed"
        assert neg_zero_ev.data[ATTR_NAME] == ""

        for ev in activity_events:
            json.dumps(ev.data, allow_nan=False)

        assert command_events[0].data == {}
        assert command_events[1].context.id == cmd_ctx.id
        assert command_events[1].data == {
            ATTR_NAME: "Tent 1",
            "role": "exhaust_fan",
            "reason_key": "passive_exhaust_cooling",
            "target_entity_id": "fan.exhaust",
            "detail": "Zone A",
            "manual": True,
        }
        assert ATTR_ENTITY_ID not in command_events[1].data
        assert ATTR_DEVICE_ID not in command_events[1].data
    finally:
        unsub_act()
        unsub_cmd()


async def test_async_apply_tracked_command_paths_and_timezone_normalization(
    hass: HomeAssistant,
) -> None:
    """Tracked command application routes full vs lightweight events and normalizes now_utc."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_track", title="Growbox")
    entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={growbox_device_identifier(entry.entry_id)},
        name="Growbox",
    )
    status_ent = ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "status"),
        config_entry=entry,
        device_id=dev.id,
    )

    activity_events: list[Event[dict[str, Any]]] = []
    command_events: list[Event[dict[str, Any]]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        activity_events.append(event)

    @callback
    def _on_command(event: Event[dict[str, Any]]) -> None:
        command_events.append(event)

    unsub_act = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    unsub_cmd = hass.bus.async_listen(EVENT_KRAUT_CONTROL_COMMAND, _on_command)
    try:
        tracker = ActuatorActivityTracker()
        tracker.pending_hold_release_log.add("fan.exhaust")

        # 1) Full activity path with naive timestamp (normalized to UTC) and resumed-from-hold tag.
        ctx1 = Context()
        adapter1 = _FakeAdapter(result=AdapterWriteResult(dispatched=True), context=ctx1)
        naive_now = datetime(2026, 6, 15, 12, 0)
        res1 = await tracker.async_apply_tracked_command(
            hass,
            cast(HardwareAdapter, adapter1),
            _cmd(level_pct=50.0),
            ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0),
            now_utc=naive_now,
            name="Growbox",
            entry_id=entry.entry_id,
            manual=True,
        )
        await hass.async_block_till_done()

        assert res1.dispatched is True
        assert adapter1.calls[0][1] == datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
        assert tracker.resumed_from_hold("fan.exhaust") is False
        assert len(activity_events) == 1
        assert activity_events[0].context.id == ctx1.id
        assert activity_events[0].data == {
            ATTR_NAME: "Growbox",
            "kind": "actuator",
            "reason_key": "passive_exhaust_cooling",
            ATTR_ENTITY_ID: status_ent.entity_id,
            ATTR_DEVICE_ID: dev.id,
            "role": "exhaust_fan",
            "target_entity_id": "fan.exhaust",
            "from_state": 30,
            "to_state": 50,
            "priority": "P3",
            "from_manual_hold": True,
            "manual": True,
        }

        # 2) Debounced small nudge emits lightweight command event without activity spam.
        ctx2 = Context()
        adapter2 = _FakeAdapter(result=AdapterWriteResult(dispatched=True), context=ctx2)
        await tracker.async_apply_tracked_command(
            hass,
            cast(HardwareAdapter, adapter2),
            _cmd(level_pct=53.0),
            ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 50.0),
            now_utc=datetime(2026, 6, 15, 12, 1, tzinfo=UTC),
            name="Growbox",
            entry_id=entry.entry_id,
        )
        await hass.async_block_till_done()

        assert len(activity_events) == 1
        assert len(command_events) == 1
        assert command_events[0].context.id == ctx2.id
        assert ATTR_ENTITY_ID not in command_events[0].data
        assert ATTR_DEVICE_ID not in command_events[0].data

        # 3) Blank or None entry_id uses lightweight command path and never advances debouncer.
        adapter3 = _FakeAdapter(result=AdapterWriteResult(dispatched=True))
        await tracker.async_apply_tracked_command(
            hass,
            cast(HardwareAdapter, adapter3),
            _cmd(actuator_id="fan.room", level_pct=60.0),
            None,
            now_utc=datetime(2026, 6, 15, 12, 2, tzinfo=UTC),
            name=None,
            entry_id="   ",
        )
        await hass.async_block_till_done()
        assert len(activity_events) == 1
        assert len(command_events) == 2
        assert tracker.debouncer.will_log_command(_cmd(actuator_id="fan.room", level_pct=61.0))

        # 4) Coalesced command (hook not invoked) clears hold tag without advancing debouncer.
        tracker.pending_hold_release_log.add("fan.room")
        adapter4 = _FakeAdapter(
            result=AdapterWriteResult(dispatched=False, coalesced=True),
            invoke_hook=False,
        )
        await tracker.async_apply_tracked_command(
            hass,
            cast(HardwareAdapter, adapter4),
            _cmd(actuator_id="fan.room", level_pct=60.0),
            None,
            now_utc=datetime(2026, 6, 15, 12, 3, tzinfo=UTC),
            name="Growbox",
            entry_id=entry.entry_id,
        )
        await hass.async_block_till_done()
        assert tracker.resumed_from_hold("fan.room") is False
        assert len(activity_events) == 1
        assert tracker.debouncer.will_log_command(_cmd(actuator_id="fan.room", level_pct=61.0))
    finally:
        unsub_act()
        unsub_cmd()


async def test_emit_new_manual_holds_timezone_announce_and_debouncer_preservation(
    hass: HomeAssistant,
) -> None:
    """Manual hold emission normalizes timezones, deduplicates, and preserves post-resume history."""
    captured: list[Event[dict[str, Any]]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        captured.append(event)

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    try:
        tracker = ActuatorActivityTracker()
        tracker.debouncer.record_logged_command(_cmd(actuator_id="fan.exhaust", level_pct=40.0))
        tracker.pending_hold_release_log.add("fan.exhaust")

        adapters = {"fan.exhaust": _RoleStub(ActuatorRole.EXHAUST_FAN)}
        now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
        tz_plus2 = timezone(timedelta(hours=2))

        # 1) Rising edge with mixed tz/naive/past hold expiries and unknown adapter role.
        tracker.emit_new_manual_holds(
            hass,
            active_holds={
                "fan.exhaust": datetime(2026, 6, 15, 14, 30, tzinfo=tz_plus2),  # +30 min
                "switch.unknown": datetime(2026, 6, 15, 11, 55),  # naive past -> clamps to 1 min
            },
            adapters=adapters,
            now_utc=now_utc,
            name="Tent 1",
            status_eid="sensor.tent_1_status",
            device_id="dev_1",
        )
        await hass.async_block_till_done()

        assert len(captured) == 2
        by_target = {ev.data["target_entity_id"]: ev.data for ev in captured}
        assert by_target["fan.exhaust"]["role"] == "exhaust_fan"
        assert by_target["fan.exhaust"]["detail"] == "30"
        assert "role" not in by_target["switch.unknown"]
        assert by_target["switch.unknown"]["detail"] == "1"
        # Entering a hold forgot debouncer history and cleared any stale hold-release flag.
        assert tracker.resumed_from_hold("fan.exhaust") is False
        assert tracker.debouncer.will_log_command(_cmd(level_pct=41.0)) is True

        # 2) Repeated tick with same active holds emits no duplicate manual_hold events.
        captured.clear()
        tracker.emit_new_manual_holds(
            hass,
            active_holds={
                "fan.exhaust": datetime(2026, 6, 15, 12, 29, tzinfo=UTC),
            },
            adapters=adapters,
            now_utc=now_utc,
            name="Tent 1",
            status_eid="sensor.tent_1_status",
            device_id="dev_1",
        )
        await hass.async_block_till_done()
        assert captured == []
        assert tracker.logged_manual_holds == {"fan.exhaust"}

        # 3) Hold expires -> note_hold_releases -> resumed command logs -> post-dispatch
        # emit_new_manual_holds MUST NOT wipe the resumed command from the debouncer.
        tracker.note_hold_releases(())
        assert tracker.resumed_from_hold("fan.exhaust") is True
        adapter = _FakeAdapter(result=AdapterWriteResult(dispatched=True))
        await tracker.async_apply_tracked_command(
            hass,
            cast(HardwareAdapter, adapter),
            _cmd(actuator_id="fan.exhaust", level_pct=42.0),
            ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 70.0),
            now_utc=datetime(2026, 6, 15, 12, 31, tzinfo=UTC),
            name="Tent 1",
            entry_id="entry_1",
        )
        tracker.emit_new_manual_holds(
            hass,
            active_holds={},
            adapters=adapters,
            now_utc=datetime(2026, 6, 15, 12, 31, tzinfo=UTC),
            name="Tent 1",
            status_eid="sensor.tent_1_status",
            device_id="dev_1",
        )
        await hass.async_block_till_done()
        # Next tick's tiny 2% nudge stays properly debounced instead of spamming Logbook.
        assert (
            tracker.debouncer.will_log_command(_cmd(actuator_id="fan.exhaust", level_pct=44.0))
            is False
        )

        # 4) P1 emergency clears a hold mid-tick: post-dispatch emit_new_manual_holds preserves
        # the P1 command recorded in debouncer.
        tracker.emit_new_manual_holds(
            hass,
            active_holds={"fan.exhaust": datetime(2026, 6, 15, 13, 0, tzinfo=UTC)},
            adapters=adapters,
            now_utc=datetime(2026, 6, 15, 12, 32, tzinfo=UTC),
            name="Tent 1",
            status_eid="sensor.tent_1_status",
            device_id="dev_1",
            announce=False,
        )
        p1_cmd = _cmd(
            actuator_id="fan.exhaust",
            level_pct=80.0,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            reason_key="mold_guard_purge",
        )
        tracker.note_dispatch(p1_cmd, dispatched=True, coalesced=False, log_full=True)
        tracker.emit_new_manual_holds(
            hass,
            active_holds={},
            adapters=adapters,
            now_utc=datetime(2026, 6, 15, 12, 33, tzinfo=UTC),
            name="Tent 1",
            status_eid="sensor.tent_1_status",
            device_id="dev_1",
            announce=True,
        )
        assert (
            tracker.debouncer.will_log_command(
                _cmd(
                    actuator_id="fan.exhaust",
                    level_pct=82.0,
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    reason_key="mold_guard_purge",
                )
            )
            is False
        )
    finally:
        unsub()


async def test_first_boot_entry_fallback_ulid_context_and_role_prefix_stripping(
    hass: HomeAssistant,
) -> None:
    """Verify entry/subentry fallback, strict ULID canonicalization, and target prefix stripping."""
    from homeassistant.util.ulid import ulid_now

    clear_activity_buffer(hass)

    # Strict ULID canonicalization: valid ULIDs canonicalize; non-ULID strings return None.
    valid_ulid = ulid_now()
    assert canonicalize_context_id(valid_ulid) == valid_ulid
    assert canonicalize_context_id(valid_ulid.lower()) == valid_ulid
    assert canonicalize_context_id("a" * 32) is None
    assert canonicalize_context_id("custom-ctx-id") is None
    assert canonicalize_context_id("   ") is None
    assert canonicalize_context_id(None) is None

    activity_events: list[Event[dict[str, Any]]] = []
    command_events: list[Event[dict[str, Any]]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        activity_events.append(event)

    @callback
    def _on_command(event: Event[dict[str, Any]]) -> None:
        command_events.append(event)

    unsub_act = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    unsub_cmd = hass.bus.async_listen(EVENT_KRAUT_CONTROL_COMMAND, _on_command)
    try:
        # 1) First-boot event (no entity_id/device_id) writes entry_id + subentry_id into payload.
        async_fire_activity_event(
            hass,
            name="Basement",
            kind="safety",
            reason_key="lung_room_mold_ceiling",
            target_entity_id="heater:climate.dual_unit",
            entry_id="entry_boot_1",
            subentry_id="sub_lr_1",
            context=Context(id="a" * 32),
        )
        # 2) First-boot event with entry_id only (no subentry_id) omits subentry_id.
        async_fire_activity_event(
            hass,
            name="Tent 1",
            kind="phase_change",
            reason_key="phase_change",
            entry_id="entry_boot_1",
        )
        # 3) Normal event with device_id does NOT enlarge payload with entry_id/subentry_id.
        async_fire_activity_event(
            hass,
            name="Tent 1",
            kind="actuator",
            reason_key="optimal",
            device_id="dev_normal",
            target_entity_id="cooler:climate.dual_unit",
            entry_id="entry_boot_1",
            subentry_id="sub_lr_1",
        )
        # 4) Command event strips actuator role prefix too.
        async_fire_command_event(
            hass,
            name="Tent 1",
            role="heater",
            reason_key="active_heating",
            target_entity_id="heater:climate.dual_unit",
        )
        # 5) Tracked command and manual hold propagate entry_id/subentry_id when unregistered.
        tracker = ActuatorActivityTracker()
        adapter = _FakeAdapter(result=AdapterWriteResult(dispatched=True))
        await tracker.async_apply_tracked_command(
            hass,
            cast(HardwareAdapter, adapter),
            _cmd(actuator_id="heater:climate.dual_unit", level_pct=60.0),
            None,
            now_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            name="Basement",
            entry_id="entry_unreg_cmd",
            status_key="lung_room_status",
            subentry_id="sub_lr_unreg",
        )
        tracker.emit_new_manual_holds(
            hass,
            active_holds={"heater:climate.dual_unit": datetime(2026, 6, 15, 12, 30, tzinfo=UTC)},
            adapters={"heater:climate.dual_unit": _RoleStub(ActuatorRole.HEATER)},
            now_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            name="Basement",
            status_eid=None,
            device_id=None,
            entry_id="entry_unreg_hold",
            subentry_id="sub_lr_hold",
        )
        await hass.async_block_till_done()

        assert activity_events[0].data == {
            ATTR_NAME: "Basement",
            "kind": "safety",
            "reason_key": "lung_room_mold_ceiling",
            "target_entity_id": "climate.dual_unit",
            "entry_id": "entry_boot_1",
            "subentry_id": "sub_lr_1",
        }
        assert activity_events[1].data == {
            ATTR_NAME: "Tent 1",
            "kind": "phase_change",
            "reason_key": "phase_change",
            "entry_id": "entry_boot_1",
        }
        assert activity_events[2].data == {
            ATTR_NAME: "Tent 1",
            "kind": "actuator",
            "reason_key": "optimal",
            ATTR_DEVICE_ID: "dev_normal",
            "target_entity_id": "climate.dual_unit",
        }
        assert command_events[0].data["target_entity_id"] == "climate.dual_unit"

        assert activity_events[3].data["entry_id"] == "entry_unreg_cmd"
        assert activity_events[3].data["subentry_id"] == "sub_lr_unreg"
        assert activity_events[3].data["target_entity_id"] == "climate.dual_unit"
        assert activity_events[4].data["entry_id"] == "entry_unreg_hold"
        assert activity_events[4].data["subentry_id"] == "sub_lr_hold"
        assert activity_events[4].data["target_entity_id"] == "climate.dual_unit"

        buffered = get_recent_activity_events(hass)
        assert buffered[0].entry_id == "entry_boot_1"
        assert buffered[0].context_id is None
        assert buffered[2].entry_id == "entry_boot_1"
    finally:
        unsub_act()
        unsub_cmd()
