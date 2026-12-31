"""Unit tests for RoomVentilationAdapter (select, number, and paired fan HRV/KWL)."""

from __future__ import annotations

import asyncio
import logging
import math
from datetime import UTC, datetime
from typing import Any

import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound

import custom_components.kraut_control.adapters.room_ventilation as rv_mod
from custom_components.kraut_control.adapters.base import WriteGuardConfig
from custom_components.kraut_control.adapters.override import ManualOverrideTracker
from custom_components.kraut_control.adapters.room_ventilation import (
    RoomVentilationAdapter,
    RoomVentilationSnapshot,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    PriorityTier,
    StandbyReleasePolicy,
)

from ._helpers import register_recording_services

NOW = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
NO_GUARD = WriteGuardConfig(min_command_interval_s=0.0)


def test_init_normalization_and_ui_capability_kind(hass: HomeAssistant) -> None:
    """Verify entity normalization, default IDs, and honest UI capability reporting."""
    # Duplicate extract entity matching primary is ignored to avoid double-dispatch conflicts.
    dup = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.hrv_main",
        extract_fan_entity_id="fan.hrv_main",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    assert dup.actuator_id == "fan.hrv_main"
    assert dup.extract_entity_id is None
    assert dup.watched_entity_ids == ("fan.hrv_main",)

    # Empty preset_options falls back safely to "inactive".
    empty_sel = RoomVentilationAdapter(
        hass,
        primary_entity_id="select.hrv_empty",
        role=ActuatorRole.ROOM_VENTILATION,
        preset_options=(),
    )
    assert empty_sel.ui_capability_kind() == "variable"

    num_rv = RoomVentilationAdapter(
        hass,
        primary_entity_id="number.hrv_flow",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    assert num_rv.ui_capability_kind() == "variable"

    # Missing fan defaults to variable; preset-only fan is variable; binary fan is binary.
    assert dup.ui_capability_kind() == "variable"

    hass.states.async_set(
        "fan.hrv_preset_only",
        STATE_ON,
        {"supported_features": int(FanEntityFeature.PRESET_MODE)},
    )
    preset_rv = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.hrv_preset_only",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    assert preset_rv.ui_capability_kind() == "variable"

    hass.states.async_set("fan.hrv_bin_primary", STATE_OFF, {"supported_features": 0})
    bin_solo = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.hrv_bin_primary",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    assert bin_solo.ui_capability_kind() == "binary"

    # Binary primary paired with missing/binary extract stays binary; variable extract upgrades.
    bin_missing_ext = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.hrv_bin_primary",
        extract_fan_entity_id="fan.hrv_missing_ext",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    assert bin_missing_ext.ui_capability_kind() == "binary"

    hass.states.async_set("fan.hrv_bin_ext", STATE_OFF, {"supported_features": 0})
    bin_pair = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.hrv_bin_primary",
        extract_fan_entity_id="fan.hrv_bin_ext",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    assert bin_pair.ui_capability_kind() == "binary"

    hass.states.async_set(
        "fan.hrv_var_ext",
        STATE_ON,
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 40},
    )
    mixed_pair = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.hrv_bin_primary",
        extract_fan_entity_id="fan.hrv_var_ext",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    assert mixed_pair.ui_capability_kind() == "variable"


def test_capture_adopt_and_clear_transient_snapshot(hass: HomeAssistant) -> None:
    """Snapshot capture ignores unavailable extract attributes and blank preset strings."""
    rv = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.sup",
        extract_fan_entity_id="fan.ext",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    assert rv.capture_transient_snapshot() is None

    # Unavailable extract retains stale attributes in HA; snapshot must not capture them.
    hass.states.async_set("fan.sup", STATE_ON, {"percentage": 45, "preset_mode": "   "})
    hass.states.async_set(
        "fan.ext",
        STATE_UNAVAILABLE,
        {"percentage": 80, "preset_mode": "boost"},
    )
    snap_unavail_ext = rv.capture_transient_snapshot()
    assert snap_unavail_ext is not None
    assert snap_unavail_ext.primary_state == STATE_ON
    assert snap_unavail_ext.primary_percentage == 45.0
    assert snap_unavail_ext.primary_preset is None
    assert snap_unavail_ext.extract_state is None
    assert snap_unavail_ext.extract_percentage is None
    assert snap_unavail_ext.extract_preset is None

    # Live extract with preset captures both channels accurately.
    hass.states.async_set("fan.sup", STATE_ON, {"percentage": 30, "preset_mode": "eco"})
    hass.states.async_set("fan.ext", STATE_ON, {"percentage": 40, "preset_mode": "quiet"})
    snap = rv.capture_transient_snapshot()
    assert snap is not None
    assert snap.primary_preset == "eco"
    assert snap.extract_state == STATE_ON
    assert snap.extract_percentage == 40.0
    assert snap.extract_preset == "quiet"

    rebuilt_same = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.sup",
        extract_fan_entity_id="fan.ext",
        role=ActuatorRole.ROOM_VENTILATION,
    )
    rebuilt_same.adopt_transient_snapshot(rv)
    assert rebuilt_same.has_transient_snapshot is True
    rebuilt_same.clear_transient_snapshot()
    assert rebuilt_same.has_transient_snapshot is False

    # Adopting from an adapter with no snapshot is a safe no-op.
    rebuilt_same.adopt_transient_snapshot(rebuilt_same)
    assert rebuilt_same.has_transient_snapshot is False


async def test_select_driver_restore_standby_convergence_and_channel_echoes(
    hass: HomeAssistant,
) -> None:
    """Verify select.* validation, asymmetric restore/standby convergence, and echo windows."""
    calls = register_recording_services(
        hass,
        {
            "select": ("select_option",),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
        },
    )
    clock = [100.0]
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=10.0,
        monotonic_fn=lambda: clock[0],
    )
    hass.states.async_set(
        "select.kwl_mode",
        "inactive",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    hass.states.async_set(
        "fan.kwl_ext",
        STATE_ON,
        {
            "percentage": 40,
            "preset_modes": ["eco", "boost"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        },
    )
    rv = RoomVentilationAdapter(
        hass,
        actuator_id="select.kwl_mode",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.kwl_mode",
        extract_fan_entity_id="fan.kwl_ext",
        override_tracker=tracker,
        write_guard=NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    tracker.async_start()
    try:
        # 1) Capture inactive + extract=40%, boost, then restore -> converges with inactive + 40%!
        assert rv.capture_transient_snapshot() is not None
        boost_cmd = ActuatorCommand(
            actuator_id="select.kwl_mode",
            role=ActuatorRole.ROOM_VENTILATION,
            turn_on=True,
            preset_mode="high",
            secondary_level_pct=70.0,
        )
        res = await rv.async_apply(boost_cmd, now_utc=NOW)
        assert res.dispatched is True
        # _extract_command must clear preset_mode so extract runs set_percentage(70), not preset!
        assert [(c.domain, c.service, c.data) for c in calls] == [
            ("select", "select_option", {"entity_id": "select.kwl_mode", "option": "high"}),
            ("fan", "set_percentage", {"entity_id": "fan.kwl_ext", "percentage": 70}),
        ]

        # Within echo window, an unexpected extract OFF flip (local button) latches manual hold!
        clock[0] = 102.0
        fan_attrs = {
            "preset_modes": ["eco", "boost"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        }
        hass.states.async_set("fan.kwl_ext", STATE_OFF, {"percentage": 0, **fan_attrs})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("select.kwl_mode", now_utc=NOW) is True
        tracker.clear_hold()

        # Restore back to inactive + extract 40%
        calls.clear()
        assert await rv.async_restore_transient_snapshot() is True

        # Late uncontextualized hardware report past echo window must NOT trigger a manual hold.
        clock[0] = 150.0
        hass.states.async_set(
            "select.kwl_mode",
            "inactive",
            {"options": ["inactive", "low", "medium", "high"]},
        )
        hass.states.async_set("fan.kwl_ext", STATE_ON, {"percentage": 40, **fan_attrs})
        await hass.async_block_till_done()
        assert rv.is_converged_with_last_command() is True
        assert tracker.is_on_hold("select.kwl_mode", now_utc=NOW) is False

        # 2) Removed/blank option in snapshot fails cleanly before calling before_dispatch.
        hook_calls: list[Context] = []
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="select.kwl_mode",
            primary_state="deleted_option",
        )
        assert await rv.async_restore_transient_snapshot(before_dispatch=hook_calls.append) is False
        assert hook_calls == []

        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="select.kwl_mode",
            primary_state="   ",
        )
        assert await rv.async_restore_transient_snapshot(before_dispatch=hook_calls.append) is False
        assert hook_calls == []

        # 3) Blank or unknown baseline_preset returns False (blank fails even when entity missing!).
        rv_missing = RoomVentilationAdapter(
            hass,
            primary_entity_id="select.kwl_missing",
            role=ActuatorRole.ROOM_VENTILATION,
            write_guard=NO_GUARD,
        )
        calls.clear()
        assert (
            await rv_missing.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_preset="   ",
            )
            is False
        )
        assert (
            await rv.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_preset="nonexistent_preset",
            )
            is False
        )
        assert calls == []

        # Solo select dispatch and convergence exercise the single-channel context & check paths.
        hass.states.async_set(
            "select.kwl_solo",
            "low",
            {"options": ["inactive", "low", "medium", "high"]},
        )
        rv_solo_sel = RoomVentilationAdapter(
            hass,
            primary_entity_id="select.kwl_solo",
            role=ActuatorRole.ROOM_VENTILATION,
            write_guard=NO_GUARD,
        )
        solo_cmd = ActuatorCommand(
            "select.kwl_solo", ActuatorRole.ROOM_VENTILATION, True, preset_mode="high"
        )
        assert (await rv_solo_sel.async_apply(solo_cmd, now_utc=NOW)).dispatched is True
        hass.states.async_set(
            "select.kwl_solo",
            "high",
            {"options": ["inactive", "low", "medium", "high"]},
        )
        assert rv_solo_sel.is_converged_with_last_command() is True
        assert await rv_solo_sel.async_restore_transient_snapshot() is False

        # 4) Standby with inactive + extract=25% dispatches both and converges cleanly!
        calls.clear()
        assert (
            await rv.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_preset="inactive",
                baseline_fan_pct=25.0,
            )
            is True
        )
        assert [(c.domain, c.service, c.data) for c in calls] == [
            ("select", "select_option", {"entity_id": "select.kwl_mode", "option": "inactive"}),
            ("fan", "set_percentage", {"entity_id": "fan.kwl_ext", "percentage": 25}),
        ]
        hass.states.async_set(
            "fan.kwl_ext",
            STATE_ON,
            {
                "percentage": 25,
                "preset_modes": ["eco", "boost"],
                "supported_features": int(
                    FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE
                ),
            },
        )
        assert rv.is_converged_with_last_command() is True
    finally:
        tracker.async_stop()


async def test_number_driver_bounds_neg_zero_overflow_and_paired_preset_standby(
    hass: HomeAssistant,
) -> None:
    """Verify number.* restore clamping, -0.0 normalization, and paired preset convergence."""
    calls = register_recording_services(
        hass,
        {
            "number": ("set_value",),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
        },
    )
    clock = [200.0]
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=10.0,
        monotonic_fn=lambda: clock[0],
    )
    hass.states.async_set("number.kwl_vol", "2", {"min": 0, "max": 4, "step": 1})
    hass.states.async_set(
        "fan.kwl_num_ext",
        STATE_ON,
        {
            "percentage": 15,
            "preset_mode": "low",
            "preset_modes": ["low", "high"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        },
    )
    rv = RoomVentilationAdapter(
        hass,
        actuator_id="number.kwl_vol",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="number.kwl_vol",
        extract_fan_entity_id="fan.kwl_num_ext",
        override_tracker=tracker,
        write_guard=NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    tracker.async_start()
    try:
        # 0) Non-numeric or non-finite number snapshots are rejected before before_dispatch.
        num_hooks: list[Context] = []
        for bad_num in ("bad", "nan", "inf", "-inf"):
            rv._transient_snapshot = RoomVentilationSnapshot(
                primary_entity_id="number.kwl_vol",
                primary_state=bad_num,
            )
            assert (
                await rv.async_restore_transient_snapshot(before_dispatch=num_hooks.append) is False
            )
        assert num_hooks == []

        # 1) Restore "-0.0" sends positive +0.0 (never negative zero).
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="number.kwl_vol",
            primary_state="-0.0",
        )
        assert await rv.async_restore_transient_snapshot() is True
        sent_val = calls[-1].data["value"]
        assert sent_val == 0.0
        assert math.copysign(1.0, sent_val) > 0.0

        # 2) Out-of-bounds snapshot values clamp to explicit min/max attributes.
        calls.clear()
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="number.kwl_vol",
            primary_state="99",
        )
        assert await rv.async_restore_transient_snapshot() is True
        assert calls[-1].data["value"] == 4.0

        calls.clear()
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="number.kwl_vol",
            primary_state="-5",
        )
        assert await rv.async_restore_transient_snapshot() is True
        assert calls[-1].data["value"] == 0.0

        # 3) Missing bounds do not truncate valid airflow values; float-overflow span is safe.
        hass.states.async_set("number.kwl_vol", "150", {})
        calls.clear()
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="number.kwl_vol",
            primary_state="150",
        )
        assert await rv.async_restore_transient_snapshot() is True
        assert calls[-1].data["value"] == 150.0

        hass.states.async_set("number.kwl_vol", "0", {"min": -1e308, "max": 1e308, "step": 1})
        calls.clear()
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="number.kwl_vol",
            primary_state="9e307",
        )
        assert await rv.async_restore_transient_snapshot() is True
        assert calls[-1].data["value"] == 9e307

        # 4) Paired standby: primary number=25% (1/4) while extract fan enters preset "low" (15%).
        hass.states.async_set("number.kwl_vol", "1", {"min": 0, "max": 4, "step": 1})
        calls.clear()
        assert (
            await rv.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_preset="low",
                baseline_fan_pct=25.0,
            )
            is True
        )
        assert [(c.domain, c.service, c.data) for c in calls] == [
            ("number", "set_value", {"entity_id": "number.kwl_vol", "value": 1.0}),
            ("fan", "set_preset_mode", {"entity_id": "fan.kwl_num_ext", "preset_mode": "low"}),
        ]
        # Convergence checks each channel against its own standby command (1/4 and preset "low").
        assert rv.is_converged_with_last_command() is True

        # 5) Number dispatch registers expected_state on paired extract fan (catches local flip).
        await rv.async_apply(
            ActuatorCommand(
                "number.kwl_vol",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=50.0,
                secondary_level_pct=60.0,
            ),
            now_utc=NOW,
        )
        clock[0] = 202.0
        hass.states.async_set("fan.kwl_num_ext", STATE_OFF, {"percentage": 0})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("number.kwl_vol", now_utc=NOW) is True
        tracker.clear_hold()

        # 6) Number solo standby handles NaN/Inf/-0.0/negative/over-100 baseline_fan_pct safely.
        hass.states.async_set("number.kwl_solo_n", "2", {"min": 0, "max": 100, "step": 1})
        rv_solo = RoomVentilationAdapter(
            hass,
            primary_entity_id="number.kwl_solo_n",
            role=ActuatorRole.ROOM_VENTILATION,
            write_guard=NO_GUARD,
        )
        calls.clear()
        assert (
            await rv_solo.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_fan_pct=float("nan"),
            )
            is True
        )
        assert calls[-1].data["value"] == 25.0
        assert (
            await rv_solo.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_fan_pct=-0.0,
            )
            is True
        )
        assert calls[-1].data["value"] == 0.0
        assert (
            await rv_solo.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_fan_pct=150.0,
            )
            is True
        )
        assert calls[-1].data["value"] == 100.0
    finally:
        tracker.async_stop()


async def test_fan_driver_invalid_snapshot_presets_binary_standby_and_asymmetric_echoes(
    hass: HomeAssistant,
) -> None:
    """Verify fan.* restore/standby sanitization, extract presets, and asymmetric echo guards."""
    calls = register_recording_services(
        hass,
        {"fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode")},
    )
    clock = [300.0]
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=10.0,
        monotonic_fn=lambda: clock[0],
    )
    hass.states.async_set(
        "fan.sup_f",
        STATE_ON,
        {
            "percentage": 50,
            "preset_modes": ["low", "high"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        },
    )
    hass.states.async_set(
        "fan.ext_f",
        STATE_ON,
        {
            "percentage": 35,
            "preset_mode": "quiet",
            "preset_modes": ["quiet", "turbo"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        },
    )
    rv = RoomVentilationAdapter(
        hass,
        actuator_id="fan.sup_f",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.sup_f",
        extract_fan_entity_id="fan.ext_f",
        override_tracker=tracker,
        write_guard=NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    tracker.async_start()
    try:
        # 1) Invalid primary_state in snapshot returns False before invoking before_dispatch.
        hooks: list[Context] = []
        for bad_state in (STATE_UNAVAILABLE, STATE_UNKNOWN, "corrupt"):
            rv._transient_snapshot = RoomVentilationSnapshot(
                primary_entity_id="fan.sup_f",
                primary_state=bad_state,
            )
            assert await rv.async_restore_transient_snapshot(before_dispatch=hooks.append) is False
        assert hooks == []

        # 2) Removed primary preset falls back cleanly to percentage; extract restores its preset.
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="fan.sup_f",
            primary_state=STATE_ON,
            primary_percentage=50.0,
            primary_preset="obsolete_mode",
            extract_entity_id="fan.ext_f",
            extract_state=STATE_ON,
            extract_percentage=35.0,
            extract_preset="quiet",
        )
        calls.clear()
        assert await rv.async_restore_transient_snapshot() is True
        assert [(c.service, c.data) for c in calls] == [
            ("set_percentage", {"entity_id": "fan.sup_f", "percentage": 50}),
            ("set_preset_mode", {"entity_id": "fan.ext_f", "preset_mode": "quiet"}),
        ]
        assert rv.is_converged_with_last_command() is True

        # 3) ON snapshot with 0%/NaN percentage + no valid preset restores turn_on (not turn_off)
        #    and converges with ON state; uncaptured extract leaves convergence False (safe).
        hass.states.async_set("fan.sup_f", STATE_ON, {"supported_features": 0})
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="fan.sup_f",
            primary_state=STATE_ON,
            primary_percentage=0.0,
            primary_preset="   ",
            extract_entity_id="fan.ext_f",
            extract_state=None,
        )
        calls.clear()
        assert await rv.async_restore_transient_snapshot() is True
        assert [(c.service, c.data) for c in calls] == [("turn_on", {"entity_id": "fan.sup_f"})]
        assert rv._last_applied_command is not None
        assert rv._last_applied_command.level_pct is None
        # Extract was not restored (extract_cmd=None) -> never suppress overrides on extract.
        assert rv.is_converged_with_last_command() is False

        # 4) ON snapshot with extract_percentage=None / >100 clamps cleanly; OFF pair restores OFF.
        hass.states.async_set(
            "fan.sup_f",
            STATE_ON,
            {"percentage": 100, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        hass.states.async_set("fan.ext_f", STATE_ON, {"supported_features": 0})
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="fan.sup_f",
            primary_state=STATE_ON,
            primary_percentage=150.0,
            extract_entity_id="fan.ext_f",
            extract_state=STATE_ON,
            extract_percentage=None,
        )
        calls.clear()
        assert await rv.async_restore_transient_snapshot() is True
        assert [(c.service, c.data) for c in calls] == [
            ("set_percentage", {"entity_id": "fan.sup_f", "percentage": 100}),
            ("turn_on", {"entity_id": "fan.ext_f"}),
        ]
        assert rv.is_converged_with_last_command() is True

        hass.states.async_set(
            "fan.sup_f",
            STATE_OFF,
            {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        hass.states.async_set(
            "fan.ext_f",
            STATE_OFF,
            {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        rv._transient_snapshot = RoomVentilationSnapshot(
            primary_entity_id="fan.sup_f",
            primary_state=STATE_OFF,
            primary_percentage=0.0,
            extract_entity_id="fan.ext_f",
            extract_state=STATE_OFF,
            extract_percentage=0.0,
        )
        calls.clear()
        assert await rv.async_restore_transient_snapshot() is True
        assert [(c.service, c.data) for c in calls] == [
            ("turn_off", {"entity_id": "fan.sup_f"}),
            ("turn_off", {"entity_id": "fan.ext_f"}),
        ]
        assert rv.is_converged_with_last_command() is True

        # 5) Standby with baseline_fan_pct=0.0 turns off a binary fan (no SET_SPEED) and
        #    notifies before_dispatch with the dispatch context!
        hass.states.async_set("fan.bin_only", STATE_ON, {"supported_features": 0})
        rv_bin = RoomVentilationAdapter(
            hass,
            primary_entity_id="fan.bin_only",
            role=ActuatorRole.ROOM_VENTILATION,
            write_guard=NO_GUARD,
        )
        standby_hooks: list[str] = []
        calls.clear()
        assert (
            await rv_bin.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_preset="",
                baseline_fan_pct=0.0,
                before_dispatch=lambda ctx: standby_hooks.append(ctx.id),
            )
            is True
        )
        assert [(c.service, c.data) for c in calls] == [("turn_off", {"entity_id": "fan.bin_only"})]
        assert standby_hooks == [calls[-1].context.id]

        # Positive or omitted baseline_fan_pct on binary fan (no SET_SPEED) turns on cleanly.
        calls.clear()
        assert (
            await rv_bin.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_preset="   ",
                baseline_fan_pct=30.0,
            )
            is True
        )
        assert (
            await rv_bin.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_preset="",
                baseline_fan_pct=None,
            )
            is True
        )
        assert [(c.service, c.data) for c in calls] == [
            ("turn_on", {"entity_id": "fan.bin_only"}),
            ("turn_on", {"entity_id": "fan.bin_only"}),
        ]

        # 6) Paired fan standby: primary matches preset "low", extract uses SET_SPEED 25%.
        hass.states.async_set(
            "fan.sup_f",
            STATE_ON,
            {
                "preset_mode": "low",
                "preset_modes": ["low", "high"],
                "supported_features": int(FanEntityFeature.PRESET_MODE),
            },
        )
        hass.states.async_set(
            "fan.ext_f",
            STATE_ON,
            {"percentage": 25, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        calls.clear()
        assert (
            await rv.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_preset="low",
                baseline_fan_pct=25.0,
            )
            is True
        )
        assert [(c.service, c.data) for c in calls] == [
            ("set_preset_mode", {"entity_id": "fan.sup_f", "preset_mode": "low"}),
            ("set_percentage", {"entity_id": "fan.ext_f", "percentage": 25}),
        ]
        assert rv.is_converged_with_last_command() is True

        # 7) Asymmetric fan dispatch (supply=0% OFF, extract=10% ON) registers independent
        #    expected states per channel so a local button flip on supply latches a hold!
        hass.states.async_set(
            "fan.sup_f",
            STATE_ON,
            {"percentage": 20, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        hass.states.async_set(
            "fan.ext_f",
            STATE_ON,
            {"percentage": 20, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        await rv.async_apply(
            ActuatorCommand(
                "fan.sup_f",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=0.0,
                secondary_level_pct=10.0,
            ),
            now_utc=NOW,
        )
        # Expected OFF echo on supply does not latch a hold.
        clock[0] = 301.0
        hass.states.async_set(
            "fan.sup_f",
            STATE_OFF,
            {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.sup_f", now_utc=NOW) is False

        # Unexpected ON flip on supply (local switch) inside echo window DOES latch a hold!
        clock[0] = 302.0
        hass.states.async_set(
            "fan.sup_f",
            STATE_ON,
            {"percentage": 60, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("fan.sup_f", now_utc=NOW) is True
        tracker.clear_hold()

        # 8) RELEASE_ONLY forwards before_dispatch when snapshot exists, and skips when empty.
        hook_ids: list[str] = []
        assert (
            await rv_bin.async_apply_standby(
                StandbyReleasePolicy.RELEASE_ONLY,
                before_dispatch=lambda ctx: hook_ids.append(ctx.id),
            )
            is False
        )
        assert hook_ids == []
        rv_bin.capture_transient_snapshot()
        assert (
            await rv_bin.async_apply_standby(
                StandbyReleasePolicy.RELEASE_ONLY,
                before_dispatch=lambda ctx: hook_ids.append(ctx.id),
            )
            is True
        )
        assert len(hook_ids) == 1
    finally:
        tracker.async_stop()


async def test_paired_partial_failures_error_precedence_and_timeout_isolation(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Paired channel faults still dispatch sibling channel, preserve snapshots, and log details."""
    monkeypatch.setattr(rv_mod, "DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS", 0.5)
    recorded: list[tuple[str, str, dict[str, Any]]] = []
    faults: dict[str, str] = {}

    async def _fan_handler(call: ServiceCall) -> None:
        eid = str(call.data["entity_id"])
        mode = faults.get(eid, "ok")
        if mode == "ha":
            raise HomeAssistantError(f"{eid} bus error")
        if mode == "empty_ha":
            raise HomeAssistantError
        if mode == "snf":
            raise ServiceNotFound("fan", call.service)
        if mode == "timeout":
            raise TimeoutError
        if mode == "hang":
            await asyncio.sleep(5.0)
        recorded.append((call.domain, call.service, dict(call.data)))

    for svc in ("turn_on", "turn_off", "set_percentage", "set_preset_mode"):
        hass.services.async_register("fan", svc, _fan_handler)

    hass.states.async_set(
        "fan.p_sup",
        STATE_ON,
        {"percentage": 60, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.p_ext",
        STATE_ON,
        {"percentage": 60, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv = RoomVentilationAdapter(
        hass,
        actuator_id="fan.p_sup",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.p_sup",
        extract_fan_entity_id="fan.p_ext",
        write_guard=NO_GUARD,
    )

    # 1) Supply succeeds, extract raises HomeAssistantError -> failed=True, last_dispatch_failed.
    faults.clear()
    faults["fan.p_ext"] = "ha"
    recorded.clear()
    res_ext_fail = await rv.async_apply(
        ActuatorCommand("fan.p_sup", ActuatorRole.ROOM_VENTILATION, True, level_pct=40.0),
        now_utc=NOW,
    )
    assert res_ext_fail.failed is True
    assert res_ext_fail.reason == "service_call_failed"
    assert rv.last_dispatch_failed is True
    assert recorded == [("fan", "set_percentage", {"entity_id": "fan.p_sup", "percentage": 40})]

    # 2) Supply raises HomeAssistantError -> extract STILL executes, result still failed=True!
    faults.clear()
    faults["fan.p_sup"] = "ha"
    recorded.clear()
    res_sup_fail = await rv.async_apply(
        ActuatorCommand("fan.p_sup", ActuatorRole.ROOM_VENTILATION, True, level_pct=80.0),
        now_utc=NOW,
    )
    assert res_sup_fail.failed is True
    assert res_sup_fail.reason == "service_call_failed"
    assert recorded == [("fan", "set_percentage", {"entity_id": "fan.p_ext", "percentage": 80})]

    # 3) Supply raises ServiceNotFound, extract raises HomeAssistantError -> HA error wins!
    faults.clear()
    faults["fan.p_sup"] = "snf"
    faults["fan.p_ext"] = "ha"
    res_mixed_err = await rv.async_apply(
        ActuatorCommand("fan.p_sup", ActuatorRole.ROOM_VENTILATION, True, level_pct=50.0),
        now_utc=NOW,
    )
    assert res_mixed_err.failed is True
    assert res_mixed_err.reason == "service_call_failed"

    # 4) Supply raises HomeAssistantError, extract raises ServiceNotFound -> HA error wins!
    faults.clear()
    faults["fan.p_sup"] = "ha"
    faults["fan.p_ext"] = "snf"
    res_mixed_rev = await rv.async_apply(
        ActuatorCommand("fan.p_sup", ActuatorRole.ROOM_VENTILATION, True, level_pct=50.0),
        now_utc=NOW,
    )
    assert res_mixed_rev.failed is True
    assert res_mixed_rev.reason == "service_call_failed"

    # 5) Supply hangs on OFF command -> bounded inner timeout lets extract STILL turn off!
    faults.clear()
    faults["fan.p_sup"] = "hang"
    recorded.clear()
    res_hang_off = await rv.async_apply(
        ActuatorCommand("fan.p_sup", ActuatorRole.ROOM_VENTILATION, False),
        now_utc=NOW,
    )
    assert res_hang_off.failed is True
    assert res_hang_off.reason == "service_call_failed"
    assert recorded == [("fan", "turn_off", {"entity_id": "fan.p_ext"})]

    # 6) Supply hangs on P1 mold boost -> extract STILL boosts to 100%!
    recorded.clear()
    res_hang_p1 = await rv.async_apply(
        ActuatorCommand(
            "fan.p_sup",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=100.0,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        now_utc=NOW,
    )
    assert res_hang_p1.failed is True
    assert recorded == [("fan", "set_percentage", {"entity_id": "fan.p_ext", "percentage": 100})]

    # 7) Restore transient snapshot: hanging primary still restores extract, preserves snapshot,
    #    and logs clean TimeoutError detail (no trailing blank).
    rv.capture_transient_snapshot()
    recorded.clear()
    with caplog.at_level(logging.WARNING):
        caplog.clear()
        assert await rv.async_restore_transient_snapshot() is False
    assert rv.has_transient_snapshot is True
    assert rv.last_dispatch_failed is True
    assert recorded == [("fan", "set_percentage", {"entity_id": "fan.p_ext", "percentage": 60})]
    assert "TimeoutError (0.5s)" in caplog.text

    # Empty-message HomeAssistantError on restore logs class name cleanly.
    faults.clear()
    faults["fan.p_ext"] = "empty_ha"
    with caplog.at_level(logging.WARNING):
        caplog.clear()
        assert await rv.async_restore_transient_snapshot() is False
    assert "HomeAssistantError" in caplog.text
    assert rv.has_transient_snapshot is True

    # ServiceNotFound on extract during restore is non-fatal (does not set last_dispatch_failed).
    rv._clear_dispatch_failure_state()
    faults.clear()
    faults["fan.p_ext"] = "snf"
    assert await rv.async_restore_transient_snapshot() is False
    assert rv.last_dispatch_failed is False
    assert rv.has_transient_snapshot is True

    # 8) Standby baseline: hanging primary still applies standby to extract and logs TimeoutError.
    faults.clear()
    faults["fan.p_sup"] = "hang"
    recorded.clear()
    with caplog.at_level(logging.WARNING):
        caplog.clear()
        assert (
            await rv.async_apply_standby(
                StandbyReleasePolicy.APPLY_BASELINE_PRESET,
                baseline_fan_pct=25.0,
            )
            is False
        )
    assert rv.has_transient_snapshot is True
    assert rv.last_dispatch_failed is True
    assert recorded == [("fan", "set_percentage", {"entity_id": "fan.p_ext", "percentage": 25})]
    assert "TimeoutError (0.5s)" in caplog.text

    # ServiceNotFound on standby (primary only) leaves last_dispatch_failed False.
    rv._clear_dispatch_failure_state()
    faults.clear()
    faults["fan.p_sup"] = "snf"
    assert (
        await rv.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_fan_pct=25.0,
        )
        is False
    )
    assert rv.last_dispatch_failed is False
    assert rv.has_transient_snapshot is True

    # Single-entity primary raising ServiceNotFound during standby also returns False cleanly.
    rv_solo = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.p_sup",
        role=ActuatorRole.ROOM_VENTILATION,
        write_guard=NO_GUARD,
    )
    assert (
        await rv_solo.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_fan_pct=25.0,
        )
        is False
    )
    assert rv_solo.last_dispatch_failed is False


async def test_cancellation_propagates_and_cleans_context_across_all_paths(
    hass: HomeAssistant,
) -> None:
    """External task cancellation must never be swallowed and must reset dispatch state."""
    entered = asyncio.Event()
    gate = asyncio.Event()

    async def _blocking_fan(_call: ServiceCall) -> None:
        entered.set()
        await gate.wait()

    for svc in ("turn_on", "turn_off", "set_percentage", "set_preset_mode"):
        hass.services.async_register("fan", svc, _blocking_fan)

    hass.states.async_set(
        "fan.cancel_sup",
        STATE_ON,
        {"percentage": 50, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.cancel_ext",
        STATE_ON,
        {"percentage": 50, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv = RoomVentilationAdapter(
        hass,
        actuator_id="fan.cancel_sup",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.cancel_sup",
        extract_fan_entity_id="fan.cancel_ext",
        write_guard=NO_GUARD,
    )
    rv.capture_transient_snapshot()

    async def _run_and_cancel(coro: Any) -> None:
        entered.clear()
        task = asyncio.create_task(coro)
        await entered.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert rv._primary_adapter._active_dispatch_context is None
        assert rv._extract_adapter is not None
        assert rv._extract_adapter._active_dispatch_context is None
        assert rv.last_dispatch_failed is False
        assert rv.has_transient_snapshot is True

    await _run_and_cancel(
        rv.async_apply(
            ActuatorCommand("fan.cancel_sup", ActuatorRole.ROOM_VENTILATION, True, level_pct=70.0),
            now_utc=NOW,
        )
    )
    await _run_and_cancel(rv.async_restore_transient_snapshot())
    await _run_and_cancel(
        rv.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_fan_pct=25.0,
        )
    )


async def test_read_state_unavailable_convergence_and_write_guard(
    hass: HomeAssistant,
) -> None:
    """Verify hardware state reads, unavailable convergence checks, and write-guard behavior."""
    calls = register_recording_services(
        hass,
        {"fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode")},
    )
    clock = [500.0]
    guard = WriteGuardConfig(min_command_interval_s=30.0)
    hass.states.async_set(
        "fan.wg_sup",
        STATE_ON,
        {"percentage": 30, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.wg_ext",
        STATE_ON,
        {"percentage": 30, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv = RoomVentilationAdapter(
        hass,
        actuator_id="fan.wg_sup",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.wg_sup",
        extract_fan_entity_id="fan.wg_ext",
        write_guard=guard,
        monotonic_fn=lambda: clock[0],
    )
    assert rv.is_converged_with_last_command() is False

    # First dispatch succeeds; routine tweak within 30s is rate-limited.
    res1 = await rv.async_apply(
        ActuatorCommand(
            "fan.wg_sup",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=40.0,
            secondary_level_pct=50.0,
        ),
        now_utc=NOW,
    )
    assert res1.dispatched is True
    assert rv.is_converged_with_last_command() is False

    clock[0] = 505.0
    res_rl = await rv.async_apply(
        ActuatorCommand(
            "fan.wg_sup",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=45.0,
            secondary_level_pct=55.0,
        ),
        now_utc=NOW,
    )
    assert res_rl.coalesced is True
    assert res_rl.reason == "rate_limited"

    # Negative-zero secondary_level_pct normalizes to 0.0 and turns off extract fan.
    clock[0] = 540.0
    calls.clear()
    res_neg0 = await rv.async_apply(
        ActuatorCommand(
            "fan.wg_sup",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=40.0,
            secondary_level_pct=-0.0,
        ),
        now_utc=NOW,
    )
    assert res_neg0.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_percentage", {"entity_id": "fan.wg_sup", "percentage": 40}),
        ("turn_off", {"entity_id": "fan.wg_ext"}),
    ]

    # Once live states match, is_converged_with_last_command() is True; unavailable makes it False.
    hass.states.async_set(
        "fan.wg_sup",
        STATE_ON,
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.wg_ext",
        STATE_OFF,
        {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert rv.is_converged_with_last_command() is True

    hass.states.async_set("fan.wg_ext", STATE_UNAVAILABLE)
    assert rv.is_converged_with_last_command() is False
    assert (
        rv.is_converged_with(ActuatorCommand("fan.wg_sup", ActuatorRole.ROOM_VENTILATION, False))
        is False
    )

    # Primary ON reports primary level; primary OFF + extract ON reports asymmetric extract;
    # primary OFF + extract OFF reports OFF; primary unavailable reports offline even if extract on.
    snap_primary_on = rv.read_snapshot(now_utc=NOW)
    assert snap_primary_on.is_on is True
    assert snap_primary_on.level_pct == 40.0

    hass.states.async_set(
        "fan.wg_sup",
        STATE_OFF,
        {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.wg_ext",
        STATE_ON,
        {"percentage": 60, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    snap_asym = rv.read_snapshot(now_utc=NOW)
    assert snap_asym.is_on is True
    assert snap_asym.level_pct == 60.0

    hass.states.async_set(
        "fan.wg_ext",
        STATE_OFF,
        {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    snap_both_off = rv.read_snapshot(now_utc=NOW)
    assert snap_both_off.is_on is False
    assert snap_both_off.level_pct == 0.0

    hass.states.async_set("fan.wg_sup", STATE_UNAVAILABLE)
    hass.states.async_set(
        "fan.wg_ext",
        STATE_ON,
        {"percentage": 60, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    snap_off = rv.read_snapshot(now_utc=NOW)
    assert snap_off.is_on is False
    assert snap_off.level_pct is None

    # Solo adapter off reports is_on=False with 0% cleanly.
    hass.states.async_set("fan.wg_solo", STATE_OFF, {"percentage": 0})
    rv_solo = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.wg_solo",
        role=ActuatorRole.ROOM_VENTILATION,
        write_guard=NO_GUARD,
    )
    snap_solo_off = rv_solo.read_snapshot(now_utc=NOW)
    assert snap_solo_off.is_on is False
    assert snap_solo_off.level_pct == 0.0


async def test_room_ventilation_step_hysteresis_single_and_paired_channels(
    hass: HomeAssistant,
) -> None:
    """Verify RoomVentilationAdapter step hysteresis across single and paired channels."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("set_percentage", "turn_on", "turn_off"),
            "select": ("select_option",),
        },
    )
    speed_feat = int(FanEntityFeature.SET_SPEED)

    # 1) Single coarse-stepped fan channel.
    hass.states.async_set(
        "fan.hrv_solo_hyst",
        STATE_ON,
        {"percentage": 10, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    rv_solo = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.hrv_solo_hyst",
        role=ActuatorRole.ROOM_VENTILATION,
        write_guard=NO_GUARD,
    )
    cmd_16 = ActuatorCommand(
        "fan.hrv_solo_hyst", ActuatorRole.ROOM_VENTILATION, True, level_pct=16.0
    )
    res_solo = await rv_solo.async_apply(cmd_16, now_utc=NOW)
    assert res_solo.coalesced is True
    assert res_solo.reason == "step_hysteresis"
    assert calls == []

    # Direct OFF and unavailable checks.
    assert (
        rv_solo._is_within_step_hysteresis(
            ActuatorCommand("fan.hrv_solo_hyst", ActuatorRole.ROOM_VENTILATION, False)
        )
        is False
    )
    hass.states.async_set("fan.hrv_solo_hyst", STATE_UNAVAILABLE)
    assert rv_solo._is_within_step_hysteresis(cmd_16) is False

    # 2) Paired coarse fans: both converged/in-hysteresis coalesces; real step on either dispatches.
    hass.states.async_set(
        "fan.hrv_sup_hyst",
        STATE_ON,
        {"percentage": 10, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    hass.states.async_set(
        "fan.hrv_ext_hyst",
        STATE_ON,
        {"percentage": 40, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    rv_pair = RoomVentilationAdapter(
        hass,
        primary_entity_id="fan.hrv_sup_hyst",
        extract_fan_entity_id="fan.hrv_ext_hyst",
        role=ActuatorRole.ROOM_VENTILATION,
        write_guard=NO_GUARD,
    )

    # Primary in hysteresis (16% vs 10%), extract already converged (40% vs 40%) -> coalesces!
    res_pair_hyst = await rv_pair.async_apply(
        ActuatorCommand(
            "fan.hrv_sup_hyst",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=16.0,
            secondary_level_pct=40.0,
        ),
        now_utc=NOW,
    )
    assert res_pair_hyst.coalesced is True
    assert res_pair_hyst.reason == "step_hysteresis"
    assert calls == []

    # Primary in hysteresis (16% vs 10%), extract needs a real jump (70% vs 40%) -> dispatches!
    res_ext_jump = await rv_pair.async_apply(
        ActuatorCommand(
            "fan.hrv_sup_hyst",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=16.0,
            secondary_level_pct=70.0,
        ),
        now_utc=NOW,
    )
    assert res_ext_jump.dispatched is True
    assert len(calls) == 2

    # Primary needs a real jump (30% vs 10%), extract in hysteresis (46% vs 40%) -> dispatches!
    calls.clear()
    rv_pair._last_applied_command = None
    res_prim_jump = await rv_pair.async_apply(
        ActuatorCommand(
            "fan.hrv_sup_hyst",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=30.0,
            secondary_level_pct=46.0,
        ),
        now_utc=NOW,
    )
    assert res_prim_jump.dispatched is True
    assert len(calls) == 2

    # Extract unavailable bypasses step hysteresis even when primary is in hysteresis.
    hass.states.async_set("fan.hrv_ext_hyst", STATE_UNAVAILABLE)
    assert (
        rv_pair._is_within_step_hysteresis(
            ActuatorCommand(
                "fan.hrv_sup_hyst",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=16.0,
                secondary_level_pct=40.0,
            )
        )
        is False
    )

    # Select primary (converged at "low") + extract fan (in hysteresis 46% vs 40%) -> coalesces;
    # when both are converged with neither in hysteresis (select + fine 1% fan), returns False.
    hass.states.async_set(
        "select.hrv_mode_hyst",
        "low",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    hass.states.async_set(
        "fan.hrv_ext_sel",
        STATE_ON,
        {"percentage": 40, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    rv_sel_pair = RoomVentilationAdapter(
        hass,
        primary_entity_id="select.hrv_mode_hyst",
        extract_fan_entity_id="fan.hrv_ext_sel",
        role=ActuatorRole.ROOM_VENTILATION,
        write_guard=NO_GUARD,
    )
    res_sel_hyst = await rv_sel_pair.async_apply(
        ActuatorCommand(
            "select.hrv_mode_hyst",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=20.0,
            secondary_level_pct=46.0,
        ),
        now_utc=NOW,
    )
    assert res_sel_hyst.coalesced is True
    assert res_sel_hyst.reason == "step_hysteresis"

    hass.states.async_set(
        "fan.hrv_ext_sel",
        STATE_ON,
        {"percentage": 40, "percentage_step": 1.0, "supported_features": speed_feat},
    )
    assert (
        rv_sel_pair._is_within_step_hysteresis(
            ActuatorCommand(
                "select.hrv_mode_hyst",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=20.0,
                secondary_level_pct=40.0,
            )
        )
        is False
    )
