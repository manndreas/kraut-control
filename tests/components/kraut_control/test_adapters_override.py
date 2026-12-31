"""Focused unit tests for ``StartupGraceTracker`` and ``ManualOverrideTracker``."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, CoreState, HomeAssistant, State

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    FanActuatorAdapter,
    ManualOverrideTracker,
    StartupGraceTracker,
    SwitchActuatorAdapter,
    WriteGuardConfig,
)
from custom_components.kraut_control.adapters.override import _control_state_changed
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    PriorityTier,
)

from ._helpers import register_recording_services


async def test_startup_grace_tracker_lifecycle_zero_grace_and_restart(
    hass: HomeAssistant,
) -> None:
    """Verify cold-boot gating, zero/non-finite grace, restart reset, and idempotent stop."""
    clock = [100.0]

    # Zero grace still reports in_grace_period=True while HA is not yet running,
    # then becomes False immediately once EVENT_HOMEASSISTANT_STARTED fires.
    hass.set_state(CoreState.not_running)
    try:
        zero_grace = StartupGraceTracker(hass, grace_seconds=0.0, monotonic_fn=lambda: clock[0])
        zero_grace.async_start()
        assert zero_grace.in_grace_period() is True

        hass.bus.async_fire(EVENT_HOMEASSISTANT_STARTED)
        await hass.async_block_till_done()
        # Even if a caller passes a lower timestamp, 0s grace is immediately over after boot.
        assert zero_grace.in_grace_period(now_monotonic=50.0) is False
        assert zero_grace.in_grace_period() is False
        # Stopping before EVENT_HOMEASSISTANT_STARTED unsubscribes pending listener cleanly.
        grace_cancel = StartupGraceTracker(hass, grace_seconds=30.0, monotonic_fn=lambda: clock[0])
        grace_cancel.async_start()
        assert grace_cancel._unsub_started is not None
        grace_cancel.async_stop()
        assert grace_cancel._unsub_started is None
        assert grace_cancel.in_grace_period() is True

        # Repeated async_stop() after one-shot listener fired is safe and idempotent.
        zero_grace.async_stop()
        zero_grace.async_stop()
    finally:
        hass.set_state(CoreState.running)

    # Non-finite and negative grace values clamp safely to 0.0.
    for bad_grace in (float("nan"), float("inf"), float("-inf"), -15.0):
        g = StartupGraceTracker(hass, grace_seconds=bad_grace, monotonic_fn=lambda: clock[0])
        g.async_start()
        assert g.in_grace_period() is False

    # Restarting while HA transitions back to not_running resets _started_monotonic to None.
    grace = StartupGraceTracker(hass, grace_seconds=30.0, monotonic_fn=lambda: clock[0])
    grace.async_start()
    assert grace.in_grace_period(now_monotonic=129.9) is True
    assert grace.in_grace_period(now_monotonic=130.0) is False

    hass.set_state(CoreState.not_running)
    try:
        grace.async_start()
        assert grace.in_grace_period(now_monotonic=500.0) is True
        clock[0] = 500.0
        hass.bus.async_fire(EVENT_HOMEASSISTANT_STARTED)
        await hass.async_block_till_done()
        assert grace.in_grace_period(now_monotonic=520.0) is True
        assert grace.in_grace_period(now_monotonic=530.0) is False
    finally:
        grace.async_stop()
        hass.set_state(CoreState.running)


async def test_context_attribution_ttl_expiry_and_bounded_fifo(
    hass: HomeAssistant,
) -> None:
    """Own and child contexts suppress within TTL/cap, then expire cleanly."""
    clock = [100.0]
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=0.0,
        monotonic_fn=lambda: clock[0],
    )
    tracker.register_actuator("fan.exh", ["fan.exh"])
    hass.states.async_set("fan.exh", "on", {"percentage": 30})
    tracker.async_start()
    try:
        # 1) Direct context and child context (parent_id) suppress edits while within TTL.
        ctx1 = tracker.create_command_context(["fan.exh"])
        hass.states.async_set("fan.exh", "on", {"percentage": 50}, context=ctx1)
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.exh") is False

        child_ctx = Context(parent_id=ctx1.id)
        hass.states.async_set("fan.exh", "on", {"percentage": 55}, context=child_ctx)
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.exh") is False

        # 2) Once TTL (300s) elapses, stale context IDs are pruned and no longer mask edits.
        clock[0] = 401.0
        hass.states.async_set(
            "fan.exh", "on", {"percentage": 70}, context=Context(parent_id=ctx1.id)
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.exh") is True
        tracker.clear_hold()

        # 3) Bounded FIFO eviction: issuing > 256 contexts evicts the oldest from tracking.
        first_ctx = tracker.create_command_context()
        last_ctx = first_ctx
        for _ in range(256):
            last_ctx = tracker.create_command_context()

        hass.states.async_set("fan.exh", "on", {"percentage": 80}, context=last_ctx)
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.exh") is False

        hass.states.async_set("fan.exh", "on", {"percentage": 20}, context=first_ctx)
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.exh") is True
    finally:
        tracker.async_stop()


async def test_echo_window_filtering_unexpected_state_pruning_and_invalidation(
    hass: HomeAssistant,
) -> None:
    """Verify echo suppression, unexpected-state latching, pruning, and post-override clearing."""
    clock = [50.0]

    # 1) echo_suppression_seconds=0 disables echo registration completely.
    no_echo = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=0.0,
        monotonic_fn=lambda: clock[0],
    )
    no_echo.register_actuator("switch.pump", ["switch.pump"])
    hass.states.async_set("switch.pump", "off")
    no_echo.async_start()
    try:
        no_echo.register_echo_window(["switch.pump"], expected_state="on")
        assert no_echo._pending_echo_by_entity == {}
        hass.states.async_set("switch.pump", "on")
        await hass.async_block_till_done()
        assert no_echo.is_on_hold("switch.pump") is True
    finally:
        no_echo.async_stop()

    # 2) Expected vs unexpected states, iterable expected_state, blank entity skipping, pruning.
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=10.0,
        monotonic_fn=lambda: clock[0],
    )
    tracker.register_actuator("valve.zone1", ["valve.zone1", "", "   "])
    tracker.register_actuator("switch.light", ["switch.light"])
    hass.states.async_set("valve.zone1", "closed")
    hass.states.async_set("switch.light", "on")
    tracker.async_start()
    try:
        # Blank entity IDs are skipped safely.
        tracker.register_echo_window(["", "   "], expected_state="on")
        assert tracker._pending_echo_by_entity == {}

        # Iterable expected_state suppresses listed states, but unexpected states latch immediately.
        tracker.register_echo_window(["valve.zone1"], expected_state=("open", "opening"))
        clock[0] = 55.0
        hass.states.async_set("valve.zone1", "opening")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("valve.zone1") is False

        hass.states.async_set("valve.zone1", "closed")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("valve.zone1") is True
        # Latching a hold clears the superseded pending echo for that entity.
        assert "valve.zone1" not in tracker._pending_echo_by_entity
        tracker.clear_hold()

        # expected_state=None suppresses any uncontextualized state within the echo window.
        tracker.register_echo_window(["switch.light"], expected_state=None)
        hass.states.async_set("switch.light", "off")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.light") is False
        hass.states.async_set("switch.light", "on")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.light") is False

        # Expected single-state echo window for switch.light; user UI click clears the stale echo
        # so after clear_hold() an uncontextualized physical toggle still latches a hold.
        tracker.register_echo_window(["switch.light"], expected_state="off")
        hass.states.async_set("switch.light", "off", context=Context(user_id="grower"))
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.light") is True
        assert "switch.light" not in tracker._pending_echo_by_entity
        tracker.clear_hold("switch.light")

        # Still inside original [55..65] window, physical flip back to "on" -> latches hold!
        clock[0] = 58.0
        hass.states.async_set("switch.light", "on")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.light") is True
        tracker.clear_hold()

        # Expired echo entries are pruned both on lookup and when registering new echo windows.
        tracker.register_echo_window(["switch.transient"], expected_state="on")
        tracker.register_echo_window(["switch.light"], expected_state="off")
        assert "switch.transient" in tracker._pending_echo_by_entity
        clock[0] = 80.0
        hass.states.async_set("switch.light", "off")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.light") is True
        assert "switch.light" not in tracker._pending_echo_by_entity

        # Empty-target register_echo_window still prunes stale transient entries.
        tracker.register_echo_window(())
        assert "switch.transient" not in tracker._pending_echo_by_entity
    finally:
        tracker.async_stop()


async def test_availability_add_remove_and_attribute_noise_filtering(
    hass: HomeAssistant,
) -> None:
    """Entity add/remove, unknown/unavailable flaps, empty user_id, and NaN noise never falsely latch."""
    clock = [100.0]
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=10.0,
        settle_seconds=0.0,
        monotonic_fn=lambda: clock[0],
    )
    tracker.register_actuator("light.tent", ["light.tent"])
    tracker.async_start()
    try:
        # 1) Entity first added (old_state=None) -> ignored.
        hass.states.async_set("light.tent", "on", {"brightness": 180})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("light.tent") is False

        # 2) Availability dropout and recovery (unavailable / unknown) -> never latches.
        for state_val in (STATE_UNAVAILABLE, STATE_UNKNOWN, "off", STATE_UNAVAILABLE, "on"):
            hass.states.async_set("light.tent", state_val)
            await hass.async_block_till_done()
            assert tracker.is_on_hold("light.tent") is False

        # 3) Entity removed (new_state=None) -> ignored.
        hass.states.async_remove("light.tent")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("light.tent") is False

        # Re-add entity for attribute and empty-user_id checks.
        hass.states.async_set("light.tent", "on", {"brightness": 180, "power_w": 95.0})
        await hass.async_block_till_done()

        # Non-control attribute noise (e.g. power_w telemetry) never latches a hold.
        hass.states.async_set("light.tent", "on", {"brightness": 180, "power_w": 98.5})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("light.tent") is False

        # Empty-string user_id="" behaves like None (respects echo suppression).
        tracker.register_echo_window(["light.tent"], expected_state="on")
        hass.states.async_set(
            "light.tent", "on", {"brightness": 200, "power_w": 110.0}, context=Context(user_id="")
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("light.tent") is False

        # Control attribute helper edge cases: NaN==NaN unchanged, NaN->float changed, int==float unchanged.
        assert (
            _control_state_changed(
                State("climate.x", "heat", {"temperature": float("nan")}),
                State("climate.x", "heat", {"temperature": float("nan")}),
            )
            is False
        )
        assert (
            _control_state_changed(
                State("climate.x", "heat", {"temperature": float("nan")}),
                State("climate.x", "heat", {"temperature": 22.0}),
            )
            is True
        )
        assert (
            _control_state_changed(
                State("climate.x", "heat", {"temperature": 22, "power_w": 10}),
                State("climate.x", "heat", {"temperature": 22.0, "power_w": 45}),
            )
            is False
        )
    finally:
        tracker.async_stop()


async def test_clock_skew_ntp_backward_jump_and_naive_aware_utc_normalization(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """NTP backward wall-clock jumps never extend holds; naive/non-UTC datetimes normalize safely."""
    clock = [1000.0]
    freezer.move_to("2026-12-10T12:00:00+00:00")
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=0.0,
        monotonic_fn=lambda: clock[0],
    )
    tracker.register_actuator("fan.exh", ["fan.exh"])
    tracker.register_actuator("fan.circ", ["fan.circ"])
    hass.states.async_set("fan.exh", "on", {"percentage": 30})
    hass.states.async_set("fan.circ", "on", {"percentage": 30})
    tracker.async_start()
    try:
        # Latch a 30-minute hold on both fans at 12:00:00Z (mono=1000..2800).
        hass.states.async_set("fan.exh", "on", {"percentage": 80}, context=Context(user_id="u1"))
        hass.states.async_set("fan.circ", "on", {"percentage": 80}, context=Context(user_id="u1"))
        await hass.async_block_till_done()
        expected_initial = datetime(2026, 12, 10, 12, 30, 0, tzinfo=UTC)
        assert tracker.hold_until("fan.exh") == expected_initial

        # Sub-tolerance clock jitter (0.4s) keeps exact stored timestamp (zero store/recorder churn).
        freezer.move_to("2026-12-10T12:01:00+00:00")
        clock[0] = 1060.4
        assert tracker.hold_until("fan.exh") == expected_initial

        # Synthetic historical now_utc far from wall clock does NOT mutate stored hold.
        synthetic_past = datetime(2026, 12, 9, 12, 0, 0, tzinfo=UTC)
        capped_past = tracker.hold_until("fan.exh", now_utc=synthetic_past)
        assert capped_past is not None
        assert capped_past == synthetic_past + timedelta(seconds=2800.0 - 1060.4)
        assert tracker.hold_until("fan.exh") == expected_initial

        # Real NTP backward jump of 3 hours (12:01 -> 09:01, mono=1060 -> 29m left):
        # 1) Default now_utc=None re-anchors fan.exh to 09:30:00Z.
        freezer.move_to("2026-12-10T09:01:00+00:00")
        clock[0] = 1060.0
        assert tracker.hold_until("fan.exh") == datetime(2026, 12, 10, 9, 30, 0, tzinfo=UTC)
        # 2) Explicit live now_utc=dt_util.utcnow() (as coordinator ticks pass) re-anchors fan.circ.
        live_now = datetime(2026, 12, 10, 9, 1, 0, tzinfo=UTC)
        assert tracker.hold_until("fan.circ", now_utc=live_now) == datetime(
            2026, 12, 10, 9, 30, 0, tzinfo=UTC
        )

        # Even if wall clock stays frozen at 09:01, monotonic expiration (30m) clears the hold.
        clock[0] = 2800.0
        assert tracker.hold_until("fan.exh") is None
        assert tracker.is_on_hold("fan.circ") is False
    finally:
        tracker.async_stop()

    # Naive and non-UTC timezone-aware datetimes normalize cleanly without TypeError.
    cest = timezone(timedelta(hours=2))
    now_naive = datetime(2026, 6, 15, 12, 0, 0)
    future_naive = datetime(2026, 6, 15, 12, 20, 0)
    past_naive = datetime(2026, 6, 15, 11, 50, 0)
    future_cest = datetime(2026, 6, 15, 14, 25, 0, tzinfo=cest)  # 12:25 UTC

    tracker.restore_holds(
        {"fan.naive": future_naive, "fan.cest": future_cest, "fan.expired": past_naive},
        now_utc=now_naive,
    )
    holds = tracker.active_holds(now_utc=now_naive)
    assert holds == {
        "fan.naive": datetime(2026, 6, 15, 12, 20, 0, tzinfo=UTC),
        "fan.cest": datetime(2026, 6, 15, 12, 25, 0, tzinfo=UTC),
    }

    tracker.set_exclusion("fan.excl_naive", future_naive)
    tracker.set_exclusion("fan.excl_cest", future_cest)
    excl = tracker.active_exclusions(now_utc=now_naive)
    assert excl == {
        "fan.excl_naive": datetime(2026, 6, 15, 12, 20, 0, tzinfo=UTC),
        "fan.excl_cest": datetime(2026, 6, 15, 12, 25, 0, tzinfo=UTC),
    }
    assert tracker.exclusion_state("fan.excl_naive", now_utc=datetime(2026, 6, 15, 12, 20, 0)) == (
        False,
        None,
    )


async def test_grace_settle_disabled_hold_and_callback_hooks(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify HA-not-running, startup grace, settle window, UTC expiry, and disabled hold mode."""
    clock = [1000.0]
    freezer.move_to("2026-12-10T10:00:00+00:00")
    grace = StartupGraceTracker(hass, grace_seconds=30.0, monotonic_fn=lambda: clock[0])
    grace.async_start()
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=15.0,
        echo_suppression_seconds=0.0,
        settle_seconds=10.0,
        startup_grace=grace,
        monotonic_fn=lambda: clock[0],
    )
    assert tracker.hold_minutes == 15.0
    assert tracker.settle_seconds == 10.0
    callback_hits: list[int] = []
    tracker.set_on_hold_changed(lambda: callback_hits.append(1))
    tracker.register_actuator("switch.guarded", ["switch.guarded"])
    hass.states.async_set("switch.guarded", "off")
    tracker.async_start()
    try:
        # HA not running -> non-user edit ignored.
        hass.set_state(CoreState.not_running)
        hass.states.async_set("switch.guarded", "on")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.guarded") is False

        # Running inside startup grace [1000..1030) -> non-user edit ignored.
        hass.set_state(CoreState.running)
        clock[0] = 1010.0
        hass.states.async_set("switch.guarded", "off")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.guarded") is False

        # Past startup grace, restart tracker and verify settle_seconds [1050..1060) suppresses.
        clock[0] = 1050.0
        tracker.async_start()
        clock[0] = 1055.0
        hass.states.async_set("switch.guarded", "on")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.guarded") is False

        # Past settle window: hold latches, fires callback, and expires via UTC wall clock.
        clock[0] = 1065.0
        hass.states.async_set("switch.guarded", "off")
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.guarded") is True
        assert callback_hits == [1]
        assert tracker.active_holds(now_utc=datetime(2026, 12, 10, 10, 15, 0, tzinfo=UTC)) == {}

        # Setting hold_minutes=0 disables latching even for authenticated UI clicks.
        tracker.set_hold_minutes(0.0)
        assert tracker.hold_minutes == 0.0
        hass.states.async_set("switch.guarded", "on", context=Context(user_id="grower"))
        await hass.async_block_till_done()
        assert tracker.is_on_hold("switch.guarded") is False
    finally:
        hass.set_state(CoreState.running)
        tracker.async_stop()
        grace.async_stop()


async def test_exclusions_restore_precedence_and_multi_actuator_attribution(
    hass: HomeAssistant,
) -> None:
    """Verify exclusions, restore precedence, dual-role sibling attribution, and reset/stop."""
    clock = [200.0]
    now = datetime(2026, 12, 10, 12, 0, 0, tzinfo=UTC)
    hold_events: list[int] = []
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=0.0,
        on_hold_changed=lambda: hold_events.append(1),
        monotonic_fn=lambda: clock[0],
    )

    # 1) Exclusions supersede manual holds in both directions (set_exclusion and restore_*).
    tracker.restore_holds({"fan.a": now + timedelta(minutes=20)}, now_utc=now)
    tracker.set_exclusion("fan.a", now + timedelta(minutes=10))
    assert tracker.is_on_hold("fan.a", now_utc=now) is False
    assert tracker.exclusion_state("fan.a", now_utc=now) == (True, now + timedelta(minutes=10))

    # Restoring a hold on an already-excluded actuator is ignored.
    tracker.restore_holds({"fan.a": now + timedelta(minutes=25)}, now_utc=now)
    assert tracker.is_on_hold("fan.a", now_utc=now) is False

    # restore_exclusions keeps indefinite + unexpired timed, drops expired, and clears overlapping holds.
    tracker.restore_holds({"fan.b": now + timedelta(minutes=20)}, now_utc=now)
    tracker.restore_exclusions(
        {
            "fan.b": None,
            "fan.c": now + timedelta(minutes=15),
            "fan.expired": now - timedelta(minutes=1),
        },
        now_utc=now,
    )
    assert tracker.is_on_hold("fan.b", now_utc=now) is False
    assert tracker.active_exclusions(now_utc=now) == {
        "fan.a": now + timedelta(minutes=10),
        "fan.b": None,
        "fan.c": now + timedelta(minutes=15),
    }

    # Advancing past fan.a's expiry prunes only fan.a; fan.b (indefinite) and fan.c remain.
    later = now + timedelta(minutes=11)
    assert tracker.active_exclusions(now_utc=later) == {
        "fan.b": None,
        "fan.c": now + timedelta(minutes=15),
    }

    # clear_exclusion(single) vs clear_exclusion(None)
    tracker.clear_exclusion("fan.c")
    assert tracker.is_excluded("fan.c", now_utc=later) is False
    assert tracker.is_excluded("fan.b", now_utc=later) is True
    tracker.clear_exclusion()
    assert tracker.active_exclusions(now_utc=later) == {}

    # 2) Multi-actuator / dual-role shared entity attribution & callback coalescing.
    converged_heat = [False]
    converged_cool = [True]
    tracker.register_actuator(
        "climate.split",
        ["climate.split"],
        convergence_check=lambda: converged_heat[0],
    )
    tracker.register_actuator(
        "cooler:climate.split",
        ["climate.split"],
        convergence_check=lambda: converged_cool[0],
    )
    hass.states.async_set("climate.split", "heat", {"temperature": 22.0})
    tracker.async_start()
    try:
        # Uncontextualized event: converged cooler sibling skipped, diverged heater sibling latches.
        hass.states.async_set("climate.split", "heat", {"temperature": 25.0})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("climate.split") is True
        assert tracker.is_on_hold("cooler:climate.split") is False
        assert len(hold_events) == 1

        # Authenticated user click latches BOTH non-excluded siblings and fires on_hold_changed ONCE.
        tracker.clear_hold()
        hold_events.clear()
        hass.states.async_set(
            "climate.split", "cool", {"temperature": 19.0}, context=Context(user_id="grower")
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("climate.split") is True
        assert tracker.is_on_hold("cooler:climate.split") is True
        assert len(hold_events) == 1

        # Excluded actuator is skipped when external edit arrives; callback only fires if any latched.
        tracker.clear_hold()
        hold_events.clear()
        tracker.set_exclusion("climate.split", None)
        tracker.set_exclusion("cooler:climate.split", None)
        hass.states.async_set(
            "climate.split", "heat", {"temperature": 23.0}, context=Context(user_id="grower")
        )
        await hass.async_block_till_done()
        assert tracker.active_holds() == {}
        assert hold_events == []

        # reset_registrations + async_start with no entities unsubscribes cleanly.
        tracker.clear_exclusion()
        tracker.reset_registrations()
        tracker.async_start()
        hass.states.async_set("climate.split", "off", {}, context=Context(user_id="grower"))
        await hass.async_block_till_done()
        assert tracker.active_holds() == {}
    finally:
        tracker.async_stop()
        tracker.async_stop()


async def test_p0_p1_safety_bypass_and_hold_clearing_semantics(
    hass: HomeAssistant,
) -> None:
    """P1 bypasses hold and keeps its fresh echo window; P0 cutoff bypasses hard exclusion."""
    clock = [100.0]
    now = datetime(2026, 12, 10, 12, 0, 0, tzinfo=UTC)
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage"),
            "switch": ("turn_on", "turn_off"),
        },
    )
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=10.0,
        monotonic_fn=lambda: clock[0],
    )
    hass.states.async_set(
        "fan.exh",
        "on",
        {"percentage": 20, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set("switch.pump", "on")

    no_guard = WriteGuardConfig(min_command_interval_s=0.0)
    fan_ad = FanActuatorAdapter(
        hass,
        actuator_id="fan.exh",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.exh",
        override_tracker=tracker,
        write_guard=no_guard,
        monotonic_fn=lambda: clock[0],
    )
    pump_ad = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.pump",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="switch.pump",
        override_tracker=tracker,
        write_guard=no_guard,
        monotonic_fn=lambda: clock[0],
    )
    tracker.async_start()
    try:
        # 1) External user lowers fan -> hold blocks P3, P1 bypasses & clears hold.
        hass.states.async_set(
            "fan.exh",
            "on",
            {"percentage": 15, "supported_features": int(FanEntityFeature.SET_SPEED)},
            context=Context(user_id="grower"),
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.exh") is True

        p3_res = await fan_ad.async_apply(
            ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
            now_utc=now,
        )
        assert p3_res.skipped_manual_hold is True

        p1_res = await fan_ad.async_apply(
            ActuatorCommand(
                "fan.exh",
                ActuatorRole.EXHAUST_FAN,
                True,
                level_pct=100.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            ),
            now_utc=now,
        )
        assert p1_res.dispatched is True
        assert tracker.is_on_hold("fan.exh") is False

        # Hardware echo from the P1 command arriving 2s later without context must NOT re-latch hold!
        clock[0] = 102.0
        hass.states.async_set(
            "fan.exh",
            "on",
            {"percentage": 95, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.exh") is False

        # 2) Excluded irrigation pump blocks P1/P3, but P0 flood-safety cutoff still turns it OFF.
        tracker.set_exclusion("switch.pump", None)
        p1_pump = await pump_ad.async_apply(
            ActuatorCommand(
                "switch.pump",
                ActuatorRole.IRRIGATION_VALVE,
                False,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            ),
            now_utc=now,
        )
        assert p1_pump.skipped_excluded is True

        p0_pump = await pump_ad.async_apply(
            ActuatorCommand(
                "switch.pump",
                ActuatorRole.IRRIGATION_VALVE,
                False,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            ),
            now_utc=now,
        )
        assert p0_pump.dispatched is True
        assert calls[-1].domain == "switch"
        assert calls[-1].service == "turn_off"
        assert calls[-1].data["entity_id"] == "switch.pump"
    finally:
        tracker.async_stop()


async def test_manual_override_still_detected_while_step_hysteresis_holds_step(
    hass: HomeAssistant,
) -> None:
    """Manual hardware bumps latch holds immediately even while step_hysteresis holds a boundary step."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    clock = [100.0]
    register_recording_services(hass, {"number": ("set_value",), "select": ("select_option",)})
    hass.states.async_set("select.uis_ov_mode", "On", {"options": ["Off", "On", "Auto"]})
    hass.states.async_set("number.uis_ov_speed", "3", {"min": 0, "max": 10, "step": 1})

    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=5.0,
        monotonic_fn=lambda: clock[0],
    )
    uis = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_ov_speed",
        mode_select_entity_id="select.uis_ov_mode",
        override_tracker=tracker,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        monotonic_fn=lambda: clock[0],
    )
    tracker.async_start()
    try:
        # 1) KrautControl dispatches 10% (step 1) and hardware echoes step 1.
        cmd_10 = ActuatorCommand(
            "number.uis_ov_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=10.0
        )
        assert (await uis.async_apply(cmd_10, now_utc=now)).dispatched is True
        hass.states.async_set("number.uis_ov_speed", "1", {"min": 0, "max": 10, "step": 1})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("number.uis_ov_speed") is False

        # 2) After echo window, 16% command is held at step 1 via step_hysteresis without
        #    overwriting _last_applied_command (stays at 10% / step 1).
        clock[0] = 120.0
        cmd_16 = ActuatorCommand(
            "number.uis_ov_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=16.0
        )
        res_hyst = await uis.async_apply(cmd_16, now_utc=now)
        assert res_hyst.coalesced is True
        assert res_hyst.reason == "step_hysteresis"
        assert uis._last_applied_command == cmd_10

        # 3) User manually bumps physical controller knob to step 4 (no HA user_id):
        #    convergence check compares against step 1 -> detects override immediately!
        hass.states.async_set("number.uis_ov_speed", "4", {"min": 0, "max": 10, "step": 1})
        await hass.async_block_till_done()
        assert uis.is_converged_with_last_command() is False
        assert tracker.is_on_hold("number.uis_ov_speed") is True

        # 4) Even a 1-step manual bump to step 2 (the unsent 16% target) still latches a hold
        #    because step_hysteresis never overwrote _last_applied_command to 16%!
        tracker.clear_hold("number.uis_ov_speed")
        hass.states.async_set("number.uis_ov_speed", "1", {"min": 0, "max": 10, "step": 1})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("number.uis_ov_speed") is False

        hass.states.async_set("number.uis_ov_speed", "2", {"min": 0, "max": 10, "step": 1})
        await hass.async_block_till_done()
        assert uis.is_converged_with_last_command() is False
        assert tracker.is_on_hold("number.uis_ov_speed") is True
    finally:
        tracker.async_stop()
