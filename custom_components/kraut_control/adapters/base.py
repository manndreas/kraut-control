"""Base hardware adapter with write coalescing, safety override, and power telemetry."""

from __future__ import annotations

import asyncio
import logging
import time
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Literal

from homeassistant.core import Context, HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound

from ..const import (
    DEFAULT_COMMAND_MIN_INTERVAL_SECONDS,
    DEFAULT_LEVEL_DEADBAND_PCT,
    DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS,
)
from ..engine.models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    PriorityTier,
)
from ..entity_state import (
    is_state_unavailable,
    live_state,
    power_watts_from_state,
    supported_features,
)
from ._helpers import command_wants_off
from .override import ManualOverrideTracker

_LOGGER = logging.getLogger(__name__)

_DISPATCH_BACKOFF_BASE_SECONDS: Final = 30.0
_DISPATCH_BACKOFF_MAX_SECONDS: Final = 120.0
_BEST_EFFORT_STEP_MAX_TIMEOUT_SECONDS: Final = 3.0


def best_effort_step_timeout_seconds() -> float:
    """Return a bounded inner timeout strictly shorter than the outer dispatch deadline.

    Python's ``asyncio.timeout`` injects ``CancelledError`` into the inner await when the
    outer deadline fires, bypassing ``except TimeoutError``. Giving best-effort pre-steps
    a shorter inner deadline guarantees a local ``TimeoutError`` and leaves time budget
    for the mandatory safety shutoff (mains relay off / speed 0).
    """
    return min(_BEST_EFFORT_STEP_MAX_TIMEOUT_SECONDS, DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS / 3.0)


type UiCapabilityKind = Literal["binary", "variable", "humidity", "temperature"]


def _registry_supported_features(hass: HomeAssistant, entity_id: str) -> int | None:
    """Read integer ``supported_features`` from the entity registry when available."""
    from homeassistant.helpers import entity_registry as er

    reg_entry = er.async_get(hass).async_get(entity_id)
    if (
        reg_entry is not None
        and isinstance(reg_entry.supported_features, int)
        and not isinstance(reg_entry.supported_features, bool)
    ):
        return reg_entry.supported_features
    return None


def variable_if_feature(
    hass: HomeAssistant,
    entity_id: str,
    feature_flag: int,
    *,
    attr_fallback: str | None = None,
    missing_default: UiCapabilityKind = "binary",
) -> UiCapabilityKind:
    """Classify an entity as ``variable`` when ``feature_flag`` or ``attr_fallback`` is present."""
    state: State | None = hass.states.get(entity_id)
    if state is None:
        reg_features = _registry_supported_features(hass, entity_id)
        if reg_features is not None:
            return "variable" if bool(reg_features & feature_flag) else "binary"
        return missing_default
    features = supported_features(state)
    has_feature = bool(features & feature_flag)
    # Some integrations omit supported_features flags while still reporting position/percentage.
    if attr_fallback is not None:
        has_feature = has_feature or (state.attributes.get(attr_fallback) is not None)
    return "variable" if has_feature else "binary"


@dataclass(frozen=True, slots=True)
class WriteGuardConfig:
    """Rate-limiting and deadband settings protecting relays, meshes, and flash memory."""

    min_command_interval_s: float = DEFAULT_COMMAND_MIN_INTERVAL_SECONDS
    level_deadband_pct: float = DEFAULT_LEVEL_DEADBAND_PCT
    failure_backoff_base_s: float | None = None
    failure_backoff_max_s: float = _DISPATCH_BACKOFF_MAX_SECONDS


DEFAULT_WRITE_GUARD = WriteGuardConfig()


@dataclass(frozen=True, slots=True)
class AdapterWriteResult:
    """Structured outcome of applying an ``ActuatorCommand`` to Home Assistant."""

    dispatched: bool
    coalesced: bool = False
    skipped_manual_hold: bool = False
    skipped_excluded: bool = False
    mode_conflict: bool = False
    failed: bool = False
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
        power_sensor_shared: bool = False,
        display_name: str | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._hass = hass
        self._actuator_id = actuator_id
        self._role = role
        self._override_tracker = override_tracker
        self._power_sensor_entity_id = power_sensor_entity_id
        self._power_sensor_shared = power_sensor_shared
        self._display_name = display_name.strip() if display_name and display_name.strip() else None
        self._write_guard = write_guard
        self._monotonic = monotonic_fn
        self._last_write_monotonic: float | None = None
        self._last_applied_command: ActuatorCommand | None = None
        self._last_dispatch_failed: bool = False
        self._consecutive_dispatch_failures: int = 0
        self._last_failed_monotonic: float | None = None
        self._last_failed_command: ActuatorCommand | None = None
        self._active_dispatch_context: Context | None = None
        self._in_dispatch: bool = False
        self._pending_before_dispatch: Callable[[Context], None] | None = None

        # Subclasses must assign entity IDs before super().__init__() so watched_entity_ids works.
        if self._override_tracker is not None:
            self._override_tracker.register_actuator(
                self._actuator_id,
                self.watched_entity_ids,
                convergence_check=self.is_converged_with_last_command,
            )

    @property
    def actuator_id(self) -> str:
        """Return the stable logical identifier of this actuator."""
        return self._actuator_id

    @property
    def role(self) -> ActuatorRole:
        """Return the capability role fulfilled by this adapter."""
        return self._role

    @property
    def power_sensor_entity_id(self) -> str | None:
        """Return the optional power-sensor entity bound to this adapter."""
        return self._power_sensor_entity_id

    @property
    def power_sensor_shared(self) -> bool:
        """Return True when the bound power sensor is shared with another actuator."""
        return self._power_sensor_shared

    @property
    def display_name(self) -> str | None:
        """Return optional user-supplied display name from an explicit device binding."""
        return self._display_name

    @property
    def power_switch_entity_id(self) -> str | None:
        """Return optional upstream mains power switch entity ID paired with this adapter."""
        return None

    @property
    def last_dispatch_failed(self) -> bool:
        """Return True if the most recent service dispatch to this actuator failed."""
        return self._last_dispatch_failed

    @property
    def mode_entity_id(self) -> str | None:
        """Return optional external controller mode select entity ID (e.g. AC Infinity UIS)."""
        return None

    def has_controller_mode_conflict(self) -> bool:
        """Return True when an external controller mode blocks KrautControl speed writes."""
        return False

    def ui_capability_kind(self) -> UiCapabilityKind:
        """Return honest UI readout capability (``binary``, ``variable``, ``humidity``, ``temperature``)."""
        return "variable"

    @property
    @abstractmethod
    def watched_entity_ids(self) -> tuple[str, ...]:
        """Return all controllable Home Assistant entity IDs owned by this adapter."""

    @abstractmethod
    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        """Return ``(is_on, level_pct, last_changed_at)`` from ``hass.states``."""

    def _read_preset_mode(self) -> str | None:
        """Return active HVAC/preset mode for dual-mode actuators when applicable."""
        return None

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
        excluded, excluded_until = (
            self._override_tracker.exclusion_state(self._actuator_id, now_utc=now_utc)
            if self._override_tracker is not None
            else (False, None)
        )
        return ActuatorStateSnapshot(
            actuator_id=self._actuator_id,
            role=self._role,
            is_on=is_on,
            level_pct=level_pct,
            power_w=self._read_power_watts(),
            manual_hold_until=hold_until,
            excluded=excluded,
            excluded_until=excluded_until,
            last_changed_at=last_changed,
            power_sensor_id=self._power_sensor_entity_id,
            power_sensor_shared=self._power_sensor_shared,
            preset_mode=self._read_preset_mode(),
            is_binary=self.ui_capability_kind() == "binary",
        )

    async def async_apply(
        self,
        command: ActuatorCommand,
        *,
        now_utc: datetime,
        before_dispatch: Callable[[Context], None] | None = None,
    ) -> AdapterWriteResult:
        """Apply ``command`` while enforcing exclusions, manual holds, safety overrides, and coalescing."""
        effective_on = not command_wants_off(command)
        # Only P0 safety cutoffs (OFF) may bypass actuator exclusions; P1+ emergencies still
        # bypass manual holds below and clear the hold once dispatched.
        is_p0_cutoff = (
            command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not effective_on
        )
        if (
            not is_p0_cutoff
            and self._override_tracker is not None
            and self._override_tracker.is_excluded(self._actuator_id, now_utc=now_utc)
        ):
            return AdapterWriteResult(
                dispatched=False,
                skipped_excluded=True,
                reason="actuator_excluded",
            )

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
            self._last_applied_command = command
            self._clear_dispatch_failure_state()
            return AdapterWriteResult(
                dispatched=False,
                coalesced=True,
                reason="already_converged",
            )

        now_mono = self._monotonic()
        # Exponential backoff throttles repeated failing writes without blocking state reversals
        # or P2+ protective commands; cap shift at 16 to avoid unbounded exponent growth.
        if (
            self._consecutive_dispatch_failures > 0
            and self._last_failed_monotonic is not None
            and self._last_failed_command is not None
            and (base_backoff_s := self._effective_failure_backoff_base_s()) > 0.0
        ):
            shift = min(16, self._consecutive_dispatch_failures - 1)
            backoff_s = min(
                self._write_guard.failure_backoff_max_s,
                base_backoff_s * (2**shift),
            )
            bypass_backoff = effective_on != (
                not command_wants_off(self._last_failed_command)
            ) or command.priority.outranks_or_equals(PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD)
            if not bypass_backoff and (now_mono - self._last_failed_monotonic) < backoff_s:
                return AdapterWriteResult(
                    dispatched=False,
                    coalesced=True,
                    failed=True,
                    reason="dispatch_backoff",
                )

        # Rate-limit only routine same-direction level tweaks; on/off flips, preset changes,
        # and P2+ priority escalations bypass the interval to avoid delaying protection.
        is_mode_or_priority_shift = self._last_applied_command is not None and (
            self._last_applied_command.preset_mode != command.preset_mode
            or (
                command.priority.outranks_or_equals(PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD)
                and command.priority != self._last_applied_command.priority
            )
        )
        if (
            not is_emergency
            and not is_mode_or_priority_shift
            and self._last_write_monotonic is not None
            and self._last_applied_command is not None
            and (not command_wants_off(self._last_applied_command)) == effective_on
            and (now_mono - self._last_write_monotonic) < self._write_guard.min_command_interval_s
        ):
            return AdapterWriteResult(
                dispatched=False,
                coalesced=True,
                reason="rate_limited",
            )

        self._active_dispatch_context = None
        self._in_dispatch = True
        self._pending_before_dispatch = before_dispatch
        try:
            async with asyncio.timeout(DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS):
                result = await self._async_dispatch_command(command)
        except ServiceNotFound:
            # Integration services may still be registering during boot; skip failure backoff so
            # the next tick retries promptly once the service appears.
            self._last_dispatch_failed = True
            return AdapterWriteResult(
                dispatched=False,
                failed=True,
                reason="service_not_ready",
            )
        except (HomeAssistantError, TimeoutError) as err:
            self._last_dispatch_failed = True
            self._consecutive_dispatch_failures += 1
            self._last_failed_monotonic = now_mono
            self._last_failed_command = command
            err_detail = (
                f"{type(err).__name__} ({DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS:g}s)"
                if isinstance(err, TimeoutError) and not str(err)
                else (str(err) or type(err).__name__)
            )
            _LOGGER.warning(
                "Failed to dispatch %s command to %s (%s): %s",
                command.role.value,
                self._actuator_id,
                command.reason_key,
                err_detail,
            )
            return AdapterWriteResult(
                dispatched=False,
                failed=True,
                reason="service_call_failed",
            )
        finally:
            self._active_dispatch_context = None
            self._in_dispatch = False
            self._pending_before_dispatch = None
        if result.dispatched:
            self._last_write_monotonic = now_mono
            self._last_applied_command = command
            self._clear_dispatch_failure_state()
            if is_emergency and self._override_tracker is not None:
                self._override_tracker.clear_hold(self._actuator_id)
        return result

    def _effective_failure_backoff_base_s(self) -> float:
        # Actuators with min_command_interval_s=0 (e.g. irrigation pulses) also disable default
        # failure backoff unless explicitly configured, so short retries are never delayed.
        if self._write_guard.failure_backoff_base_s is not None:
            return max(0.0, self._write_guard.failure_backoff_base_s)
        return (
            _DISPATCH_BACKOFF_BASE_SECONDS
            if self._write_guard.min_command_interval_s > 0.0
            else 0.0
        )

    def _clear_dispatch_failure_state(self) -> None:
        self._last_dispatch_failed = False
        self._consecutive_dispatch_failures = 0
        self._last_failed_monotonic = None
        self._last_failed_command = None

    def _new_context(
        self,
        *,
        expected_state: str | tuple[str, ...] | None = None,
        entity_ids: tuple[str, ...] | None = None,
    ) -> Context:
        """Create (or reuse within one dispatch) a tracked Home Assistant service call context."""
        targets = self.watched_entity_ids if entity_ids is None else entity_ids
        # Multi-step dispatches reuse one Context ID so hooks see a single dispatch while still
        # registering per-step echo windows for each touched entity.
        if self._active_dispatch_context is not None:
            if self._override_tracker is not None:
                self._override_tracker.register_echo_window(
                    targets,
                    expected_state=expected_state,
                )
            return self._active_dispatch_context

        if self._override_tracker is not None:
            ctx = self._override_tracker.create_command_context(
                targets,
                expected_state=expected_state,
            )
        else:
            ctx = Context()

        if self._in_dispatch:
            self._active_dispatch_context = ctx
        if self._pending_before_dispatch is not None:
            hook = self._pending_before_dispatch
            self._pending_before_dispatch = None
            hook(ctx)
        return ctx

    def sync_sibling_command(self, command: ActuatorCommand) -> None:
        """Record a command applied to the same underlying entity by a sibling role adapter."""
        self._last_applied_command = command

    def is_converged_with(self, command: ActuatorCommand) -> bool:
        """Return True if live hardware state already satisfies ``command``."""
        return self._is_already_converged(command)

    def is_converged_with_last_command(self) -> bool:
        """Return True if live hardware state matches the last command KrautControl dispatched."""
        if self._last_applied_command is None:
            return False
        return self._is_already_converged(self._last_applied_command)

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        """Return True if live Home Assistant state already matches binary ``command``."""
        for entity_id in self.watched_entity_ids:
            state = self._hass.states.get(entity_id)
            if is_state_unavailable(state):
                return False

        is_on, _, _ = self._read_hardware_state()
        return is_on == command.turn_on

    def _read_power_watts(self) -> float | None:
        """Read optional smart-plug power consumption normalized to Watts."""
        if self._power_sensor_entity_id is None:
            return None
        return power_watts_from_state(self._hass.states.get(self._power_sensor_entity_id))


class SingleEntityAdapter(HardwareAdapter):
    """Base adapter binding one logical actuator to a single Home Assistant entity."""

    def __init__(self, hass: HomeAssistant, *, entity_id: str, **kwargs: Any) -> None:
        self._entity_id = entity_id
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _live_state(self) -> State | None:
        """Return the entity's ``State`` when present and available, else ``None``."""
        return live_state(self._hass, self._entity_id)

    def _entity_features(self, state: State | None) -> int:
        """Return ``supported_features`` from ``state`` or fall back to entity registry."""
        if state is not None:
            return supported_features(state)
        reg_features = _registry_supported_features(self._hass, self._entity_id)
        return reg_features if reg_features is not None else 0
