"""Focused unit tests for ``adapters/base.py`` invariants, guards, concurrency, and helpers."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound
from homeassistant.helpers import entity_registry as er

import custom_components.kraut_control.adapters.base as adapters_base
from custom_components.kraut_control.adapters.base import (
    DEFAULT_WRITE_GUARD,
    AdapterWriteResult,
    HardwareAdapter,
    SingleEntityAdapter,
    UiCapabilityKind,
    WriteGuardConfig,
    best_effort_step_timeout_seconds,
    variable_if_feature,
)
from custom_components.kraut_control.adapters.override import ManualOverrideTracker
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    PriorityTier,
)

NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


class _StubSingleAdapter(SingleEntityAdapter):
    """Minimal concrete ``SingleEntityAdapter`` for testing base-class behavior."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str = "switch.test_act",
        actuator_id: str | None = None,
        role: ActuatorRole = ActuatorRole.EXHAUST_FAN,
        override_tracker: ManualOverrideTracker | None = None,
        power_sensor_entity_id: str | None = None,
        power_sensor_shared: bool = False,
        display_name: str | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] | None = None,
        dispatch_fn: Callable[[_StubSingleAdapter, ActuatorCommand], Awaitable[AdapterWriteResult]]
        | None = None,
        capability_kind: UiCapabilityKind | None = None,
    ) -> None:
        self._dispatch_fn = dispatch_fn
        self._capability_kind = capability_kind
        self.dispatched_commands: list[ActuatorCommand] = []
        self.dispatched_contexts: list[Context] = []
        kwargs: dict[str, Any] = {
            "entity_id": entity_id,
            "actuator_id": actuator_id or entity_id,
            "role": role,
            "override_tracker": override_tracker,
            "power_sensor_entity_id": power_sensor_entity_id,
            "power_sensor_shared": power_sensor_shared,
            "display_name": display_name,
            "write_guard": write_guard,
        }
        if monotonic_fn is not None:
            kwargs["monotonic_fn"] = monotonic_fn
        super().__init__(hass, **kwargs)

    def ui_capability_kind(self) -> UiCapabilityKind:
        if self._capability_kind is not None:
            return self._capability_kind
        return super().ui_capability_kind()

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        is_on = state.state == STATE_ON
        return is_on, (100.0 if is_on else 0.0), state.last_changed

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        if self._dispatch_fn is not None:
            return await self._dispatch_fn(self, command)
        ctx = self._new_context(expected_state=STATE_ON if command.turn_on else STATE_OFF)
        self.dispatched_commands.append(command)
        self.dispatched_contexts.append(ctx)
        return AdapterWriteResult(dispatched=True)


class _MultiEntityStubAdapter(HardwareAdapter):
    """Concrete multi-entity ``HardwareAdapter`` with customizable convergence."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_ids: tuple[str, ...],
        actuator_id: str = "fan.multi",
        role: ActuatorRole = ActuatorRole.EXHAUST_FAN,
        override_tracker: ManualOverrideTracker | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] | None = None,
        dispatch_fn: Callable[
            [_MultiEntityStubAdapter, ActuatorCommand], Awaitable[AdapterWriteResult]
        ]
        | None = None,
    ) -> None:
        self._entity_ids = entity_ids
        self._dispatch_fn = dispatch_fn
        self.dispatched: list[ActuatorCommand] = []
        kwargs: dict[str, Any] = {
            "actuator_id": actuator_id,
            "role": role,
            "override_tracker": override_tracker,
            "write_guard": write_guard,
        }
        if monotonic_fn is not None:
            kwargs["monotonic_fn"] = monotonic_fn
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return self._entity_ids

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        first = self._hass.states.get(self._entity_ids[0]) if self._entity_ids else None
        if first is None or first.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
            return False, None, None
        return first.state == STATE_ON, None, first.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        return False

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        if self._dispatch_fn is not None:
            return await self._dispatch_fn(self, command)
        self._new_context()
        self.dispatched.append(command)
        return AdapterWriteResult(dispatched=True)


def test_best_effort_step_timeout_bounds(monkeypatch: pytest.MonkeyPatch) -> None:
    """Timeout helper caps at 3s, tracks short deadlines, and guards negative/non-finite values."""
    assert best_effort_step_timeout_seconds() == pytest.approx(3.0)

    monkeypatch.setattr(adapters_base, "DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS", 0.3)
    assert best_effort_step_timeout_seconds() == pytest.approx(0.1)

    monkeypatch.setattr(adapters_base, "DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS", 0.0)
    assert best_effort_step_timeout_seconds() == 0.0

    monkeypatch.setattr(adapters_base, "DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS", -5.0)
    assert best_effort_step_timeout_seconds() == 0.0

    for bad in (float("nan"), float("inf"), float("-inf")):
        monkeypatch.setattr(adapters_base, "DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS", bad)
        assert best_effort_step_timeout_seconds() == pytest.approx(3.0)


def test_write_guard_config_normalizes_negative_and_non_finite_values() -> None:
    """WriteGuardConfig clamps out-of-range and non-finite inputs safely."""
    cfg = WriteGuardConfig(
        min_command_interval_s=-10.0,
        level_deadband_pct=150.0,
        failure_backoff_base_s=-3.0,
        failure_backoff_max_s=-20.0,
    )
    assert cfg.min_command_interval_s == 0.0
    assert cfg.level_deadband_pct == 100.0
    assert cfg.failure_backoff_base_s == 0.0
    assert cfg.failure_backoff_max_s == 0.0

    nan_cfg = WriteGuardConfig(
        min_command_interval_s=float("nan"),
        level_deadband_pct=float("inf"),
        failure_backoff_base_s=float("inf"),
        failure_backoff_max_s=float("nan"),
    )
    assert nan_cfg.min_command_interval_s == 0.0
    assert nan_cfg.level_deadband_pct == 0.0
    assert nan_cfg.failure_backoff_base_s == 0.0
    assert nan_cfg.failure_backoff_max_s == 0.0

    default_cfg = WriteGuardConfig()
    assert default_cfg.failure_backoff_base_s is None
    assert default_cfg.min_command_interval_s > 0.0
    assert default_cfg.failure_backoff_max_s == pytest.approx(120.0)


def test_variable_if_feature_live_unavailable_and_registry_fallbacks(hass: HomeAssistant) -> None:
    """Feature classification handles live states, unavailable states, attr fallbacks, and ER."""
    reg = er.async_get(hass)

    # 1) Live state with matching / non-matching / invalid supported_features
    hass.states.async_set(
        "fan.speed", "on", {"supported_features": int(FanEntityFeature.SET_SPEED)}
    )
    assert variable_if_feature(hass, "fan.speed", FanEntityFeature.SET_SPEED) == "variable"

    hass.states.async_set("fan.bin", "on", {"supported_features": 0})
    assert variable_if_feature(hass, "fan.bin", FanEntityFeature.SET_SPEED) == "binary"

    hass.states.async_set("fan.neg", "on", {"supported_features": -1})
    assert variable_if_feature(hass, "fan.neg", FanEntityFeature.SET_SPEED) == "binary"

    # 2) Live state omitting supported_features but exposing attr_fallback
    hass.states.async_set("fan.attr_only", "on", {"percentage": 40})
    assert (
        variable_if_feature(
            hass, "fan.attr_only", FanEntityFeature.SET_SPEED, attr_fallback="percentage"
        )
        == "variable"
    )
    assert (
        variable_if_feature(hass, "fan.bin", FanEntityFeature.SET_SPEED, attr_fallback="percentage")
        == "binary"
    )

    # 3) Missing state falls back to entity registry, rejecting negative sentinels
    reg.async_get_or_create(
        "fan",
        "test",
        "uid_reg_var",
        suggested_object_id="reg_var",
        supported_features=int(FanEntityFeature.SET_SPEED),
    )
    reg.async_get_or_create(
        "fan",
        "test",
        "uid_reg_bin",
        suggested_object_id="reg_bin",
        supported_features=0,
    )
    reg.async_get_or_create(
        "fan",
        "test",
        "uid_reg_neg",
        suggested_object_id="reg_neg",
        supported_features=-1,
    )
    assert variable_if_feature(hass, "fan.reg_var", FanEntityFeature.SET_SPEED) == "variable"
    assert variable_if_feature(hass, "fan.reg_bin", FanEntityFeature.SET_SPEED) == "binary"
    assert (
        variable_if_feature(
            hass, "fan.reg_neg", FanEntityFeature.SET_SPEED, missing_default="variable"
        )
        == "variable"
    )
    assert (
        variable_if_feature(
            hass, "fan.totally_missing", FanEntityFeature.SET_SPEED, missing_default="variable"
        )
        == "variable"
    )
    assert variable_if_feature(hass, "fan.totally_missing", FanEntityFeature.SET_SPEED) == "binary"

    # 4) Unavailable state retains explicit attributes or falls back to registry / attr_fallback
    hass.states.async_set(
        "fan.unavail_with_feat",
        STATE_UNAVAILABLE,
        {"supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert (
        variable_if_feature(hass, "fan.unavail_with_feat", FanEntityFeature.SET_SPEED) == "variable"
    )

    hass.states.async_set("fan.reg_var", STATE_UNAVAILABLE, {})
    assert variable_if_feature(hass, "fan.reg_var", FanEntityFeature.SET_SPEED) == "variable"

    hass.states.async_set("fan.unavail_attr", STATE_UNKNOWN, {"percentage": 25})
    assert (
        variable_if_feature(
            hass,
            "fan.unavail_attr",
            FanEntityFeature.SET_SPEED,
            attr_fallback="percentage",
            missing_default="binary",
        )
        == "variable"
    )

    hass.states.async_set("fan.unavail_empty", STATE_UNAVAILABLE, {"supported_features": -1})
    assert (
        variable_if_feature(
            hass, "fan.unavail_empty", FanEntityFeature.SET_SPEED, missing_default="variable"
        )
        == "variable"
    )


def test_hardware_adapter_properties_snapshot_and_single_entity_helpers(
    hass: HomeAssistant,
) -> None:
    """Verify default properties, blank string normalization, read_snapshot, and SingleEntity helpers."""
    reg = er.async_get(hass)
    reg.async_get_or_create(
        "fan",
        "test",
        "uid_single_helper",
        suggested_object_id="single_helper",
        supported_features=int(FanEntityFeature.SET_SPEED),
    )

    hass.states.async_set("sensor.power_kw", "0.25", {"unit_of_measurement": "kW"})
    tracker = ManualOverrideTracker(hass, hold_minutes=30.0)
    tracker.set_exclusion("fan.single_helper", NOW + timedelta(minutes=15))

    adapter = _StubSingleAdapter(
        hass,
        entity_id="fan.single_helper",
        role=ActuatorRole.EXHAUST_FAN,
        override_tracker=tracker,
        power_sensor_entity_id="  sensor.power_kw  ",
        power_sensor_shared=True,
        display_name="  Exhaust Main  ",
        capability_kind="binary",
    )
    assert adapter.actuator_id == "fan.single_helper"
    assert adapter.role is ActuatorRole.EXHAUST_FAN
    assert adapter.power_sensor_entity_id == "sensor.power_kw"
    assert adapter.power_sensor_shared is True
    assert adapter.display_name == "Exhaust Main"
    assert adapter.power_switch_entity_id is None
    assert adapter.mode_entity_id is None
    assert adapter.has_controller_mode_conflict() is False
    assert adapter.last_dispatch_failed is False
    assert adapter.watched_entity_ids == ("fan.single_helper",)
    assert adapter._live_state() is None
    assert adapter._entity_features(None) == int(FanEntityFeature.SET_SPEED)

    # Snapshot when entity is missing, excluded, and has kW power telemetry
    snap_missing = adapter.read_snapshot(now_utc=NOW)
    assert snap_missing.is_on is False
    assert snap_missing.level_pct is None
    assert snap_missing.power_w == pytest.approx(250.0)
    assert snap_missing.excluded is True
    assert snap_missing.excluded_until == NOW + timedelta(minutes=15)
    assert snap_missing.manual_hold_until is None
    assert snap_missing.power_sensor_id == "sensor.power_kw"
    assert snap_missing.power_sensor_shared is True
    assert snap_missing.preset_mode is None
    assert snap_missing.is_binary is True

    # Blank display_name and blank power_sensor normalize to None; default ui_capability_kind is "variable"
    plain = _StubSingleAdapter(
        hass,
        entity_id="switch.plain_unit",
        display_name="   ",
        power_sensor_entity_id="   ",
    )
    assert plain.display_name is None
    assert plain.power_sensor_entity_id is None
    assert plain.ui_capability_kind() == "variable"
    assert plain._entity_features(None) == 0

    hass.states.async_set("switch.plain_unit", STATE_ON, {"supported_features": 4})
    live = plain._live_state()
    assert isinstance(live, State)
    assert plain._entity_features(live) == 4

    snap_plain = plain.read_snapshot(now_utc=NOW)
    assert snap_plain.is_on is True
    assert snap_plain.level_pct == 100.0
    assert snap_plain.power_w is None
    assert snap_plain.excluded is False
    assert snap_plain.manual_hold_until is None
    assert snap_plain.is_binary is False

    # Unavailable entity returns None from _live_state()
    hass.states.async_set("switch.plain_unit", STATE_UNAVAILABLE)
    assert plain._live_state() is None


def test_convergence_helpers_and_sync_sibling_command(hass: HomeAssistant) -> None:
    """Verify binary convergence checks, unavailable gating, and sync_sibling_command."""
    adapter = _StubSingleAdapter(hass, entity_id="switch.conv_target")
    cmd_on = ActuatorCommand("switch.conv_target", ActuatorRole.EXHAUST_FAN, True)
    cmd_off = ActuatorCommand("switch.conv_target", ActuatorRole.EXHAUST_FAN, False)

    assert adapter.is_converged_with_last_command() is False
    assert adapter.is_converged_with(cmd_on) is False

    hass.states.async_set("switch.conv_target", STATE_UNAVAILABLE)
    assert adapter.is_converged_with(cmd_off) is False

    hass.states.async_set("switch.conv_target", STATE_ON)
    assert adapter.is_converged_with(cmd_on) is True
    assert adapter.is_converged_with(cmd_off) is False

    adapter._last_dispatch_failed = True
    adapter.sync_sibling_command(cmd_on)
    assert adapter.is_converged_with_last_command() is True
    # Sibling sync updates convergence command without clearing failure flags.
    assert adapter.last_dispatch_failed is True

    hass.states.async_set("switch.conv_target", STATE_OFF)
    assert adapter.is_converged_with_last_command() is False


async def test_override_gates_exclusions_holds_and_p0_p1_safety_bypasses(
    hass: HomeAssistant,
) -> None:
    """Exclusions block all except P0 OFF; manual holds block P2-P4 and clear on P0/P1 dispatch."""
    hass.states.async_set("switch.safety_test", STATE_ON)
    tracker = ManualOverrideTracker(hass, hold_minutes=30.0)
    adapter = _StubSingleAdapter(
        hass,
        entity_id="switch.safety_test",
        role=ActuatorRole.GROW_LIGHT,
        override_tracker=tracker,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )

    # 1) Active exclusion blocks P3, P1, and P0 ON
    tracker.set_exclusion("switch.safety_test", None)
    for priority, turn_on in (
        (PriorityTier.P3_AGRONOMIC_TARGET, False),
        (PriorityTier.P1_CROP_AND_MOLD_GUARD, False),
        (PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, True),
    ):
        res = await adapter.async_apply(
            ActuatorCommand(
                "switch.safety_test", ActuatorRole.GROW_LIGHT, turn_on, priority=priority
            ),
            now_utc=NOW,
        )
        assert res.dispatched is False
        assert res.skipped_excluded is True
        assert res.reason == "actuator_excluded"

    # P0 OFF (turn_on=False) bypasses exclusion
    res_p0_off = await adapter.async_apply(
        ActuatorCommand(
            "switch.safety_test",
            ActuatorRole.GROW_LIGHT,
            False,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_thermal_cutoff",
        ),
        now_utc=NOW,
    )
    assert res_p0_off.dispatched is True

    # P0 effective OFF (turn_on=True, level_pct=0.0) also bypasses exclusion
    hass.states.async_set("switch.safety_test", STATE_OFF)
    res_p0_zero = await adapter.async_apply(
        ActuatorCommand(
            "switch.safety_test",
            ActuatorRole.GROW_LIGHT,
            True,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        ),
        now_utc=NOW,
    )
    assert res_p0_zero.dispatched is True

    # 2) Clear exclusion, establish manual hold -> blocks P2/P3, allows P1/P0 and clears hold
    tracker.clear_exclusion("switch.safety_test")
    tracker.restore_holds({"switch.safety_test": NOW + timedelta(minutes=20)}, now_utc=NOW)
    assert tracker.is_on_hold("switch.safety_test", now_utc=NOW) is True

    res_p2 = await adapter.async_apply(
        ActuatorCommand(
            "switch.safety_test",
            ActuatorRole.GROW_LIGHT,
            True,
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        ),
        now_utc=NOW,
    )
    assert res_p2.skipped_manual_hold is True
    assert res_p2.reason == "manual_hold_active"

    # P1 already converged does NOT clear manual hold because no override write occurred
    res_p1_conv = await adapter.async_apply(
        ActuatorCommand(
            "switch.safety_test",
            ActuatorRole.GROW_LIGHT,
            False,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        now_utc=NOW,
    )
    assert res_p1_conv.coalesced is True
    assert res_p1_conv.reason == "already_converged"
    assert tracker.is_on_hold("switch.safety_test", now_utc=NOW) is True

    # P1 dispatch overrides and clears manual hold
    res_p1_dispatch = await adapter.async_apply(
        ActuatorCommand(
            "switch.safety_test",
            ActuatorRole.GROW_LIGHT,
            True,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        now_utc=NOW,
    )
    assert res_p1_dispatch.dispatched is True
    assert tracker.is_on_hold("switch.safety_test", now_utc=NOW) is False


async def test_rate_limit_bypasses_completion_timestamp_and_clock_anomalies(
    hass: HomeAssistant,
) -> None:
    """Verify rate-limiting, priority/preset/direction bypasses, slow-write stamping, and clock skew."""
    clock = [100.0]

    async def _slow_dispatch(
        ad: _MultiEntityStubAdapter, cmd: ActuatorCommand
    ) -> AdapterWriteResult:
        # Simulate a slow 12s write: completion timestamp should be stamped at 112.0, not 100.0.
        clock[0] += 12.0
        ad.dispatched.append(cmd)
        return AdapterWriteResult(dispatched=True)

    hass.states.async_set("fan.rl_test", STATE_ON)
    adapter = _MultiEntityStubAdapter(
        hass,
        entity_ids=("fan.rl_test",),
        actuator_id="fan.rl_test",
        write_guard=WriteGuardConfig(min_command_interval_s=30.0),
        monotonic_fn=lambda: clock[0],
        dispatch_fn=_slow_dispatch,
    )

    cmd_p3_a = ActuatorCommand("fan.rl_test", ActuatorRole.EXHAUST_FAN, True, level_pct=40.0)
    assert (await adapter.async_apply(cmd_p3_a, now_utc=NOW)).dispatched is True
    assert clock[0] == 112.0

    # At t=135 (23s after completion at 112.0, even though 35s after start 100.0) -> rate-limited!
    clock[0] = 135.0
    cmd_p3_b = ActuatorCommand("fan.rl_test", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0)
    rl = await adapter.async_apply(cmd_p3_b, now_utc=NOW)
    assert rl.coalesced is True
    assert rl.reason == "rate_limited"

    # Preset shift bypasses rate-limit
    cmd_preset = ActuatorCommand(
        "fan.rl_test", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0, preset_mode="boost"
    )
    assert (await adapter.async_apply(cmd_preset, now_utc=NOW)).dispatched is True

    # P2 priority escalation bypasses rate-limit
    cmd_p2 = ActuatorCommand(
        "fan.rl_test",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=70.0,
        preset_mode="boost",
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
    )
    assert (await adapter.async_apply(cmd_p2, now_utc=NOW)).dispatched is True

    # Steady-state P2->P2 tweak inside interval IS rate-limited
    cmd_p2_again = ActuatorCommand(
        "fan.rl_test",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=75.0,
        preset_mode="boost",
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
    )
    assert (await adapter.async_apply(cmd_p2_again, now_utc=NOW)).reason == "rate_limited"

    # P1 emergency always bypasses rate-limit
    cmd_p1 = ActuatorCommand(
        "fan.rl_test",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=100.0,
        preset_mode="boost",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    assert (await adapter.async_apply(cmd_p1, now_utc=NOW)).dispatched is True

    # Direction flip (ON -> OFF) bypasses rate-limit
    cmd_off = ActuatorCommand(
        "fan.rl_test",
        ActuatorRole.EXHAUST_FAN,
        False,
        preset_mode="boost",
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    assert (await adapter.async_apply(cmd_off, now_utc=NOW)).dispatched is True

    # Backward clock jump does NOT permanently stall rate-limited updates
    clock[0] = 5.0
    cmd_off_again = ActuatorCommand(
        "fan.rl_test",
        ActuatorRole.EXHAUST_FAN,
        False,
        preset_mode="boost",
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    assert (await adapter.async_apply(cmd_off_again, now_utc=NOW)).dispatched is True

    # Non-finite clock fails open without poisoning stored timestamp
    clock[0] = float("nan")
    assert (await adapter.async_apply(cmd_off_again, now_utc=NOW)).dispatched is True
    assert adapter._last_write_monotonic is None


async def test_failure_handling_backoff_timeouts_and_recovery_paths(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify ServiceNotFound, TimeoutError, HomeAssistantError, backoff bypasses, and recovery."""
    clock = [100.0]
    mode: dict[str, str] = {"behavior": "service_not_found"}

    async def _dispatch(_ad: _MultiEntityStubAdapter, _cmd: ActuatorCommand) -> AdapterWriteResult:
        behavior = mode["behavior"]
        if behavior == "service_not_found":
            raise ServiceNotFound("switch", "turn_on")
        if behavior == "ha_err_empty":
            clock[0] += 5.0
            raise HomeAssistantError
        if behavior == "ha_err_msg":
            raise HomeAssistantError("zigbee route failed")
        if behavior == "timeout_hang":
            await asyncio.sleep(5.0)
        if behavior == "timeout_msg":
            raise TimeoutError("gateway timed out")
        if behavior == "inner_coalesced":
            return AdapterWriteResult(dispatched=False, coalesced=True, reason="already_converged")
        if behavior == "inner_coalesced_failed":
            return AdapterWriteResult(
                dispatched=False, coalesced=True, failed=True, reason="upstream_backoff"
            )
        if behavior == "mode_conflict":
            return AdapterWriteResult(dispatched=False, mode_conflict=True, reason="conflict")
        return AdapterWriteResult(dispatched=True)

    hass.states.async_set("fan.err_test", STATE_OFF)
    adapter = _MultiEntityStubAdapter(
        hass,
        entity_ids=("fan.err_test",),
        actuator_id="fan.err_test",
        write_guard=WriteGuardConfig(
            min_command_interval_s=15.0,
            failure_backoff_base_s=10.0,
            failure_backoff_max_s=40.0,
        ),
        monotonic_fn=lambda: clock[0],
        dispatch_fn=_dispatch,
    )
    cmd_on = ActuatorCommand("fan.err_test", ActuatorRole.EXHAUST_FAN, True, reason_key="test_run")

    # 1) ServiceNotFound sets last_dispatch_failed=True without engaging backoff
    r_snf = await adapter.async_apply(cmd_on, now_utc=NOW)
    assert r_snf.failed is True
    assert r_snf.reason == "service_not_ready"
    assert adapter.last_dispatch_failed is True
    assert adapter._consecutive_dispatch_failures == 0

    # 2) HomeAssistantError with empty message logs exception class name and stamps post-await time
    mode["behavior"] = "ha_err_empty"
    with caplog.at_level(logging.WARNING):
        r_empty = await adapter.async_apply(cmd_on, now_utc=NOW)
    assert r_empty.failed is True
    assert r_empty.reason == "service_call_failed"
    assert "HomeAssistantError" in caplog.text
    assert adapter._last_failed_monotonic == 105.0

    # At t=114 (9s after failure at 105.0 < 10s backoff) -> backed off
    clock[0] = 114.0
    r_bo = await adapter.async_apply(cmd_on, now_utc=NOW)
    assert r_bo.coalesced is True
    assert r_bo.failed is True
    assert r_bo.reason == "dispatch_backoff"

    # Preset change bypasses backoff immediately
    mode["behavior"] = "ha_err_msg"
    cmd_preset = ActuatorCommand(
        "fan.err_test", ActuatorRole.EXHAUST_FAN, True, preset_mode="quiet"
    )
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        r_preset_fail = await adapter.async_apply(cmd_preset, now_utc=NOW)
    assert r_preset_fail.reason == "service_call_failed"
    assert "zigbee route failed" in caplog.text

    # Backward clock jump bypasses backoff instead of stalling
    clock[0] = 10.0
    mode["behavior"] = "timeout_msg"
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        r_tmsg = await adapter.async_apply(cmd_preset, now_utc=NOW)
    assert r_tmsg.reason == "service_call_failed"
    assert "gateway timed out" in caplog.text

    # Real asyncio.timeout firing logs TimeoutError with timeout duration
    monkeypatch.setattr(adapters_base, "DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS", 0.05)
    clock[0] = 500.0
    mode["behavior"] = "timeout_hang"
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        r_hang = await adapter.async_apply(cmd_preset, now_utc=NOW)
    assert r_hang.reason == "service_call_failed"
    assert "TimeoutError (0.05s)" in caplog.text

    # Non-dispatched mode_conflict and coalesced+failed do NOT clear failure state
    clock[0] = 1000.0
    mode["behavior"] = "mode_conflict"
    r_mc = await adapter.async_apply(cmd_preset, now_utc=NOW)
    assert r_mc.mode_conflict is True
    assert adapter.last_dispatch_failed is True

    mode["behavior"] = "inner_coalesced_failed"
    r_cf = await adapter.async_apply(cmd_preset, now_utc=NOW)
    assert r_cf.coalesced is True
    assert r_cf.failed is True
    assert adapter.last_dispatch_failed is True

    # Inner-dispatch clean coalescing (e.g. climate already in mode) clears failure & records cmd
    mode["behavior"] = "inner_coalesced"
    r_ic = await adapter.async_apply(cmd_preset, now_utc=NOW)
    assert r_ic.coalesced is True
    assert r_ic.failed is False
    assert adapter.last_dispatch_failed is False
    assert adapter._consecutive_dispatch_failures == 0
    assert adapter._last_applied_command == cmd_preset

    # Zero-interval adapter with failure_backoff_base_s=None disables failure backoff
    no_bo_adapter = _MultiEntityStubAdapter(
        hass,
        entity_ids=("fan.err_test",),
        actuator_id="fan.no_bo",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        monotonic_fn=lambda: clock[0],
        dispatch_fn=_dispatch,
    )
    mode["behavior"] = "ha_err_msg"
    assert (await no_bo_adapter.async_apply(cmd_on, now_utc=NOW)).reason == "service_call_failed"
    # Immediate retry runs without backoff
    mode["behavior"] = "ok"
    assert (await no_bo_adapter.async_apply(cmd_on, now_utc=NOW)).dispatched is True


async def test_context_reuse_echo_windows_and_before_dispatch_hook(hass: HomeAssistant) -> None:
    """Multi-step dispatches reuse one Context ID, invoke before_dispatch once, and refresh echoes."""
    tracker = ManualOverrideTracker(hass, hold_minutes=30.0, echo_suppression_seconds=5.0)
    created_ctxs: list[Context] = []
    hook_ctxs: list[Context] = []

    async def _multi_step(ad: _MultiEntityStubAdapter, _cmd: ActuatorCommand) -> AdapterWriteResult:
        c1 = ad._new_context(expected_state=STATE_ON, entity_ids=("fan.step_a",))
        c2 = ad._new_context(expected_state=STATE_OFF, entity_ids=("fan.step_b",))
        created_ctxs.extend([c1, c2])
        return AdapterWriteResult(dispatched=True)

    hass.states.async_set("fan.step_a", STATE_OFF)
    hass.states.async_set("fan.step_b", STATE_ON)
    adapter = _MultiEntityStubAdapter(
        hass,
        entity_ids=("fan.step_a", "fan.step_b"),
        actuator_id="fan.step_a",
        override_tracker=tracker,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        dispatch_fn=_multi_step,
    )
    res = await adapter.async_apply(
        ActuatorCommand("fan.step_a", ActuatorRole.EXHAUST_FAN, True),
        now_utc=NOW,
        before_dispatch=hook_ctxs.append,
    )
    assert res.dispatched is True
    assert len(created_ctxs) == 2
    assert created_ctxs[0].id == created_ctxs[1].id
    assert len(hook_ctxs) == 1
    assert hook_ctxs[0].id == created_ctxs[0].id
    assert "fan.step_a" in tracker._pending_echo_by_entity
    assert "fan.step_b" in tracker._pending_echo_by_entity

    # Calling _new_context() outside async_apply allocates a fresh Context each time
    direct_1 = adapter._new_context()
    direct_2 = adapter._new_context()
    assert direct_1.id != direct_2.id

    # Without override_tracker, _new_context() still reuses active context within one dispatch
    no_tracker_ctxs: list[Context] = []

    async def _multi_no_tracker(
        ad: _MultiEntityStubAdapter, _cmd: ActuatorCommand
    ) -> AdapterWriteResult:
        no_tracker_ctxs.append(ad._new_context())
        no_tracker_ctxs.append(ad._new_context())
        return AdapterWriteResult(dispatched=True)

    untracked = _MultiEntityStubAdapter(
        hass,
        entity_ids=("fan.step_a",),
        actuator_id="fan.untracked",
        override_tracker=None,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        dispatch_fn=_multi_no_tracker,
    )
    assert (
        await untracked.async_apply(
            ActuatorCommand("fan.untracked", ActuatorRole.EXHAUST_FAN, True),
            now_utc=NOW,
        )
    ).dispatched is True
    assert len(no_tracker_ctxs) == 2
    assert no_tracker_ctxs[0].id == no_tracker_ctxs[1].id


async def test_concurrent_async_apply_is_serialized_preserving_final_p0_cutoff(
    hass: HomeAssistant,
) -> None:
    """Concurrent applies serialize cleanly so a slow P3 ON never overtakes a P0 OFF or mixes hooks."""
    p3_started = asyncio.Event()
    release_p3 = asyncio.Event()
    order: list[str] = []
    hook_calls: list[tuple[str, str]] = []

    async def _dispatch(ad: _MultiEntityStubAdapter, cmd: ActuatorCommand) -> AdapterWriteResult:
        ctx = ad._new_context()
        order.append(f"start:{cmd.reason_key}:{ctx.id}")
        if cmd.reason_key == "slow_p3":
            p3_started.set()
            await release_p3.wait()
        order.append(f"end:{cmd.reason_key}:{ctx.id}")
        return AdapterWriteResult(dispatched=True)

    hass.states.async_set("light.tent", STATE_OFF)
    adapter = _MultiEntityStubAdapter(
        hass,
        entity_ids=("light.tent",),
        actuator_id="light.tent",
        role=ActuatorRole.GROW_LIGHT,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        dispatch_fn=_dispatch,
    )

    cmd_p3 = ActuatorCommand(
        "light.tent",
        ActuatorRole.GROW_LIGHT,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="slow_p3",
    )
    cmd_p0 = ActuatorCommand(
        "light.tent",
        ActuatorRole.GROW_LIGHT,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="p0_cutoff",
    )

    task_p3 = asyncio.create_task(
        adapter.async_apply(
            cmd_p3,
            now_utc=NOW,
            before_dispatch=lambda ctx: hook_calls.append(("p3", ctx.id)),
        )
    )
    await p3_started.wait()
    task_p0 = asyncio.create_task(
        adapter.async_apply(
            cmd_p0,
            now_utc=NOW,
            before_dispatch=lambda ctx: hook_calls.append(("p0", ctx.id)),
        )
    )
    await asyncio.sleep(0)
    # P0 waits until P3 finishes rather than interleaving dispatch contexts.
    assert len(order) == 1
    release_p3.set()

    res_p3, res_p0 = await asyncio.gather(task_p3, task_p0)
    assert res_p3.dispatched is True
    assert res_p0.dispatched is True
    assert [entry.split(":")[0] + ":" + entry.split(":")[1] for entry in order] == [
        "start:slow_p3",
        "end:slow_p3",
        "start:p0_cutoff",
        "end:p0_cutoff",
    ]
    assert len(hook_calls) == 2
    assert hook_calls[0][0] == "p3"
    assert hook_calls[1][0] == "p0"
    assert hook_calls[0][1] != hook_calls[1][1]
    assert adapter._last_applied_command == cmd_p0


async def test_cancellation_and_hook_error_clean_up_dispatch_state(hass: HomeAssistant) -> None:
    """External task cancellation and hook errors leave dispatch state and locks clean."""
    started = asyncio.Event()

    async def _hang_forever(
        ad: _MultiEntityStubAdapter, _cmd: ActuatorCommand
    ) -> AdapterWriteResult:
        ad._new_context()
        started.set()
        await asyncio.sleep(30.0)
        return AdapterWriteResult(dispatched=True)

    hass.states.async_set("switch.cancel_test", STATE_OFF)
    adapter = _MultiEntityStubAdapter(
        hass,
        entity_ids=("switch.cancel_test",),
        actuator_id="switch.cancel_test",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        dispatch_fn=_hang_forever,
    )
    cmd = ActuatorCommand("switch.cancel_test", ActuatorRole.EXHAUST_FAN, True)

    task = asyncio.create_task(adapter.async_apply(cmd, now_utc=NOW))
    await started.wait()
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert adapter._in_dispatch is False
    assert adapter._active_dispatch_context is None
    assert adapter._pending_before_dispatch is None
    assert adapter.last_dispatch_failed is False
    assert adapter._consecutive_dispatch_failures == 0
    assert adapter._dispatch_lock.locked() is False

    # Exception in before_dispatch propagates cleanly and resets dispatch state/lock
    def _boom(_ctx: Context) -> None:
        raise RuntimeError("hook failure")

    with pytest.raises(RuntimeError, match="hook failure"):
        await adapter.async_apply(cmd, now_utc=NOW, before_dispatch=_boom)
    assert adapter._in_dispatch is False
    assert adapter._active_dispatch_context is None
    assert adapter._pending_before_dispatch is None
    assert adapter._dispatch_lock.locked() is False


async def test_override_tracker_binding_and_child_dispatch_delegation(
    hass: HomeAssistant,
) -> None:
    """Expose override_tracker, bind_override_tracker, and clean child dispatch delegation."""
    hass.states.async_set("switch.parent_del", STATE_OFF)
    hass.states.async_set("switch.child_del", STATE_OFF)
    tracker = ManualOverrideTracker(hass)

    child_contexts: list[Context] = []

    async def _child_dispatch(ad: _StubSingleAdapter, _cmd: ActuatorCommand) -> AdapterWriteResult:
        child_contexts.append(ad._new_context())
        return AdapterWriteResult(dispatched=True)

    child = _StubSingleAdapter(
        hass,
        entity_id="switch.child_del",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        dispatch_fn=_child_dispatch,
    )
    assert child.override_tracker is None
    child.bind_override_tracker(tracker)
    assert child.override_tracker is tracker

    async def _parent_dispatch(ad: _StubSingleAdapter, cmd: ActuatorCommand) -> AdapterWriteResult:
        # Delegate without creating an outer context so child lazily allocates and fires hook.
        return await ad._async_dispatch_child(child, cmd)

    parent = _StubSingleAdapter(
        hass,
        entity_id="switch.parent_del",
        override_tracker=tracker,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        dispatch_fn=_parent_dispatch,
    )
    assert parent.override_tracker is tracker

    seen_hooks: list[Context] = []
    cmd = ActuatorCommand("switch.parent_del", ActuatorRole.EXHAUST_FAN, True)
    res = await parent.async_apply(cmd, now_utc=NOW, before_dispatch=seen_hooks.append)
    assert res.dispatched is True
    assert len(child_contexts) == 1
    assert seen_hooks == child_contexts
    assert child._active_dispatch_context is None
    assert child._in_dispatch is False
    assert child._pending_before_dispatch is None

    # Passing an explicit ctx outside async_apply restores child state without leaking to parent.
    explicit_ctx = Context()
    res_direct = await parent._async_dispatch_child(child, cmd, ctx=explicit_ctx)
    assert res_direct.dispatched is True
    assert child_contexts[-1] is explicit_ctx
    assert parent._active_dispatch_context is None
    assert child._active_dispatch_context is None


async def test_step_hysteresis_gates_packet_drop_failure_emergency_and_inner_guard(
    hass: HomeAssistant,
) -> None:
    """Verify base step-hysteresis bypasses on emergency, OFF, failure, packet drop, and inner guard."""

    class _HystStubAdapter(_StubSingleAdapter):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            super().__init__(*args, **kwargs)
            self.hyst_active = True
            self.converged = False

        def _is_already_converged(self, command: ActuatorCommand) -> bool:
            del command
            return self.converged

        def _is_within_step_hysteresis(self, command: ActuatorCommand) -> bool:
            del command
            return self.hyst_active

    hass.states.async_set("fan.hyst_base", STATE_ON)
    mode = {"behavior": "dispatch"}

    async def _dispatch(ad: _StubSingleAdapter, cmd: ActuatorCommand) -> AdapterWriteResult:
        del ad, cmd
        if mode["behavior"] == "fail":
            raise ServiceNotFound("fan", "set_percentage")
        if mode["behavior"] == "inner_hyst":
            return AdapterWriteResult(dispatched=False, coalesced=True, reason="step_hysteresis")
        return AdapterWriteResult(dispatched=True)

    adapter = _HystStubAdapter(
        hass,
        entity_id="fan.hyst_base",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        dispatch_fn=_dispatch,
    )

    # First apply with no _last_applied_command coalesces via step_hysteresis without setting it.
    cmd_16 = ActuatorCommand("fan.hyst_base", ActuatorRole.EXHAUST_FAN, True, level_pct=16.0)
    res_hyst = await adapter.async_apply(cmd_16, now_utc=NOW)
    assert res_hyst.dispatched is False
    assert res_hyst.coalesced is True
    assert res_hyst.reason == "step_hysteresis"
    assert adapter._last_applied_command is None

    # Dispatch a real command so _last_applied_command is recorded.
    adapter.hyst_active = False
    cmd_10 = ActuatorCommand("fan.hyst_base", ActuatorRole.EXHAUST_FAN, True, level_pct=10.0)
    assert (await adapter.async_apply(cmd_10, now_utc=NOW)).dispatched is True
    assert adapter._last_applied_command == cmd_10

    # Packet-drop guard: when hardware has NOT converged with _last_applied_command,
    # step hysteresis is bypassed so the dropped command is retried immediately.
    adapter.hyst_active = True
    adapter.converged = False
    res_retry = await adapter.async_apply(cmd_16, now_utc=NOW)
    assert res_retry.dispatched is True
    assert adapter._last_applied_command == cmd_16

    # Once hardware converges with _last_applied_command (simulated via separate convergence
    # for last command vs new command), step_hysteresis coalesces and keeps _last_applied_command.
    class _SelectiveHystStub(_HystStubAdapter):
        def _is_already_converged(self, command: ActuatorCommand) -> bool:
            return command == cmd_10

    sel_adapter = _SelectiveHystStub(
        hass,
        entity_id="fan.hyst_base",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        dispatch_fn=_dispatch,
    )
    sel_adapter.hyst_active = False
    assert (await sel_adapter.async_apply(cmd_10, now_utc=NOW)).coalesced is True
    assert sel_adapter._last_applied_command == cmd_10

    sel_adapter.hyst_active = True
    res_hold = await sel_adapter.async_apply(cmd_16, now_utc=NOW)
    assert res_hold.coalesced is True
    assert res_hold.reason == "step_hysteresis"
    assert sel_adapter._last_applied_command == cmd_10

    # P1 emergency bypasses step hysteresis.
    cmd_p1 = ActuatorCommand(
        "fan.hyst_base",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=16.0,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    assert (await sel_adapter.async_apply(cmd_p1, now_utc=NOW)).dispatched is True

    # OFF command bypasses step hysteresis.
    sel_adapter._last_applied_command = cmd_10
    cmd_off = ActuatorCommand("fan.hyst_base", ActuatorRole.EXHAUST_FAN, False, level_pct=0.0)
    assert (await sel_adapter.async_apply(cmd_off, now_utc=NOW)).dispatched is True

    # Failed prior dispatch bypasses step hysteresis on retry.
    sel_adapter._last_applied_command = cmd_10
    sel_adapter.hyst_active = False
    mode["behavior"] = "fail"
    assert (await sel_adapter.async_apply(cmd_16, now_utc=NOW)).failed is True
    assert sel_adapter.last_dispatch_failed is True

    sel_adapter.hyst_active = True
    mode["behavior"] = "dispatch"
    assert (await sel_adapter.async_apply(cmd_16, now_utc=NOW)).dispatched is True
    assert sel_adapter.last_dispatch_failed is False

    # Defense-in-depth: an inner dispatch returning coalesced reason="step_hysteresis"
    # must NOT overwrite _last_applied_command.
    sel_adapter._last_applied_command = cmd_10
    sel_adapter.hyst_active = False
    mode["behavior"] = "inner_hyst"
    res_inner = await sel_adapter.async_apply(cmd_16, now_utc=NOW)
    assert res_inner.coalesced is True
    assert res_inner.reason == "step_hysteresis"
    assert sel_adapter._last_applied_command == cmd_10

    # Base HardwareAdapter default _is_within_step_hysteresis returns False.
    plain = _StubSingleAdapter(
        hass,
        entity_id="fan.hyst_base",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    assert plain._is_within_step_hysteresis(cmd_16) is False
