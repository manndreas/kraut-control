"""Base hardware adapter with write coalescing, safety override, and power telemetry."""

from __future__ import annotations

import math
import time
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, HomeAssistant, State
from homeassistant.exceptions import ServiceNotFound

from ..const import (
    DEFAULT_COMMAND_MIN_INTERVAL_SECONDS,
    DEFAULT_LEVEL_DEADBAND_PCT,
)
from ..engine.models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    PriorityTier,
)
from .override import ManualOverrideTracker


@dataclass(frozen=True, slots=True)
class WriteGuardConfig:
    """Rate-limiting and deadband settings protecting relays, meshes, and flash memory."""

    min_command_interval_s: float = DEFAULT_COMMAND_MIN_INTERVAL_SECONDS
    level_deadband_pct: float = DEFAULT_LEVEL_DEADBAND_PCT


DEFAULT_WRITE_GUARD = WriteGuardConfig()


@dataclass(frozen=True, slots=True)
class AdapterWriteResult:
    """Structured outcome of applying an ``ActuatorCommand`` to Home Assistant."""

    dispatched: bool
    coalesced: bool = False
    skipped_manual_hold: bool = False
    mode_conflict: bool = False
    reason: str = "dispatched"


class HardwareAdapter(ABC):
    """Abstract adapter binding one logical ``ActuatorRole`` to Home Assistant entities."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        actuator_id: str,
        role: ActuatorRole,
        override_tracker: ManualOverrideTracker | None = None,
        power_sensor_entity_id: str | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._hass = hass
        self._actuator_id = actuator_id
        self._role = role
        self._override_tracker = override_tracker
        self._power_sensor_entity_id = power_sensor_entity_id
        self._write_guard = write_guard
        self._monotonic = monotonic_fn
        self._last_write_monotonic: float | None = None
        self._last_applied_command: ActuatorCommand | None = None

        if self._override_tracker is not None:
            self._override_tracker.register_actuator(self._actuator_id, self.watched_entity_ids)

    @property
    def actuator_id(self) -> str:
        """Return the stable logical identifier of this actuator."""
        return self._actuator_id

    @property
    def role(self) -> ActuatorRole:
        """Return the capability role fulfilled by this adapter."""
        return self._role

    @property
    @abstractmethod
    def watched_entity_ids(self) -> tuple[str, ...]:
        """Return all controllable Home Assistant entity IDs owned by this adapter."""

    @abstractmethod
    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        """Return ``(is_on, level_pct, last_changed_at)`` from ``hass.states``."""

    @abstractmethod
    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        """Execute the concrete Home Assistant service calls for ``command``."""

    def read_snapshot(self, *, now_utc: datetime) -> ActuatorStateSnapshot:
        """Read a pure ``ActuatorStateSnapshot`` suitable for ``TickSnapshot``."""
        is_on, level_pct, last_changed = self._read_hardware_state()
        hold_until = (
            self._override_tracker.hold_until(self._actuator_id, now_utc=now_utc)
            if self._override_tracker is not None
            else None
        )
        return ActuatorStateSnapshot(
            actuator_id=self._actuator_id,
            role=self._role,
            is_on=is_on,
            level_pct=level_pct,
            power_w=self._read_power_watts(),
            manual_hold_until=hold_until,
            last_changed_at=last_changed,
        )

    async def async_apply(
        self,
        command: ActuatorCommand,
        *,
        now_utc: datetime,
    ) -> AdapterWriteResult:
        """Apply ``command`` while enforcing manual holds, safety overrides, and coalescing."""
        is_emergency = command.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)

        if (
            not is_emergency
            and self._override_tracker is not None
            and self._override_tracker.is_on_hold(self._actuator_id, now_utc=now_utc)
        ):
            return AdapterWriteResult(
                dispatched=False,
                skipped_manual_hold=True,
                reason="manual_hold_active",
            )

        if self._is_already_converged(command):
            return AdapterWriteResult(
                dispatched=False,
                coalesced=True,
                reason="already_converged",
            )

        now_mono = self._monotonic()
        if (
            not is_emergency
            and self._last_write_monotonic is not None
            and self._last_applied_command is not None
            and self._last_applied_command.turn_on == command.turn_on
            and (now_mono - self._last_write_monotonic) < self._write_guard.min_command_interval_s
        ):
            return AdapterWriteResult(
                dispatched=False,
                coalesced=True,
                reason="rate_limited",
            )

        try:
            result = await self._async_dispatch_command(command)
        except ServiceNotFound:
            return AdapterWriteResult(
                dispatched=False,
                reason="service_not_ready",
            )
        if result.dispatched:
            self._last_write_monotonic = now_mono
            self._last_applied_command = command
            if is_emergency and self._override_tracker is not None:
                self._override_tracker.clear_hold(self._actuator_id)
        return result

    def _new_context(self, *, expected_state: str | None = None) -> Context:
        """Create a tracked Home Assistant service call context."""
        if self._override_tracker is not None:
            return self._override_tracker.create_command_context(
                self.watched_entity_ids,
                expected_state=expected_state,
            )
        return Context()

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        """Return True if live Home Assistant state already matches ``command`` within deadband."""
        for entity_id in self.watched_entity_ids:
            state = self._hass.states.get(entity_id)
            if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                return False

        is_on, current_level, _ = self._read_hardware_state()
        if not command.turn_on:
            return not is_on

        if not is_on:
            return False

        if command.preset_mode is not None:
            primary = self._hass.states.get(self.watched_entity_ids[0])
            if primary is None:
                return False
            current_preset = primary.attributes.get("preset_mode") or primary.state
            return str(current_preset) == command.preset_mode

        if command.level_pct is not None and current_level is not None:
            return abs(current_level - command.level_pct) <= self._write_guard.level_deadband_pct

        return True

    def _read_power_watts(self) -> float | None:
        """Read optional smart-plug power consumption in Watts."""
        if self._power_sensor_entity_id is None:
            return None
        state: State | None = self._hass.states.get(self._power_sensor_entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return None
        try:
            watts = float(state.state)
        except ValueError:
            return None
        return round(watts, 2) if math.isfinite(watts) and watts >= 0.0 else None
