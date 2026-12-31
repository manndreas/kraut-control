"""Base hardware adapter with write coalescing, safety override, and power telemetry."""

from __future__ import annotations

import asyncio
import logging
import time
from abc import ABC, abstractmethod
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal

from homeassistant.core import Context, HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound
from homeassistant.helpers import entity_registry as er

from ..coercion import clamp_finite_float, is_finite_number, is_strict_int, opt_str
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
    is_missing_or_unavailable,
    is_state_unavailable,
    live_state,
    power_watts_from_state,
    supported_features,
)
from ._helpers import command_wants_off, format_adapter_error
from .override import ManualOverrideTracker

_LOGGER = logging.getLogger(__name__)

_DEFAULT_DISPATCH_TIMEOUT_FALLBACK_SECONDS: Final = 15.0
_DISPATCH_BACKOFF_BASE_SECONDS: Final = 30.0
_DISPATCH_BACKOFF_MAX_SECONDS: Final = 120.0
_BEST_EFFORT_STEP_MAX_TIMEOUT_SECONDS: Final = 3.0


def _service_call_timeout_seconds() -> float:
    """Return a non-negative finite outer dispatch timeout derived from module config."""
    raw = DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS
    if not is_finite_number(raw):
        return _DEFAULT_DISPATCH_TIMEOUT_FALLBACK_SECONDS
    return max(0.0, float(raw))


def best_effort_step_timeout_seconds() -> float:
    """Return a bounded inner timeout strictly shorter than the outer dispatch deadline.

    Python's ``asyncio.timeout`` injects ``CancelledError`` into the inner await when the
    outer deadline fires, bypassing ``except TimeoutError``. Giving best-effort pre-steps
    a shorter inner deadline guarantees a local ``TimeoutError`` and leaves time budget
    for the mandatory safety shutoff (mains relay off / speed 0).
    """
    return min(_BEST_EFFORT_STEP_MAX_TIMEOUT_SECONDS, _service_call_timeout_seconds() / 3.0)


type UiCapabilityKind = Literal["binary", "variable", "humidity", "temperature"]


def _registry_supported_features(hass: HomeAssistant, entity_id: str) -> int | None:
    """Read non-negative ``supported_features`` from the entity registry when available."""
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is not None:
        raw = reg_entry.supported_features
        # Reject negative sentinels (e.g. -1) whose two's-complement bits match every flag.
        if is_strict_int(raw) and raw >= 0:
            return int(raw)
    return None


def _resolve_supported_features(
    hass: HomeAssistant,
    entity_id: str,
    state: State | None,
) -> int | None:
    """Return non-negative ``supported_features`` from ``state`` or entity registry."""
    if state is not None and not is_state_unavailable(state):
        return supported_features(state)
    if state is not None:
        raw = state.attributes.get("supported_features")
        if is_strict_int(raw) and raw >= 0:
            return int(raw)
    return _registry_supported_features(hass, entity_id)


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
    has_attr = (
        state is not None
        and attr_fallback is not None
        and state.attributes.get(attr_fallback) is not None
    )
    features = _resolve_supported_features(hass, entity_id, state)
    if features is None:
        return "variable" if has_attr else missing_default
    # Some integrations omit supported_features flags while still reporting position/percentage.
    return "variable" if (bool(features & feature_flag) or has_attr) else "binary"


@dataclass(frozen=True, slots=True)
class WriteGuardConfig:
    """Rate-limiting and deadband settings protecting relays, meshes, and flash memory."""

    min_command_interval_s: float = DEFAULT_COMMAND_MIN_INTERVAL_SECONDS
    level_deadband_pct: float = DEFAULT_LEVEL_DEADBAND_PCT
    failure_backoff_base_s: float | None = None
    failure_backoff_max_s: float = _DISPATCH_BACKOFF_MAX_SECONDS

    def __post_init__(self) -> None:
        # Normalize non-finite or out-of-range settings so guards never NaN-bypass or freeze.
        object.__setattr__(
            self,
            "min_command_interval_s",
            clamp_finite_float(self.min_command_interval_s, minimum=0.0),
        )
        object.__setattr__(
            self,
            "level_deadband_pct",
            clamp_finite_float(self.level_deadband_pct, minimum=0.0, maximum=100.0),
        )
        if self.failure_backoff_base_s is not None:
            object.__setattr__(
                self,
                "failure_backoff_base_s",
                clamp_finite_float(self.failure_backoff_base_s, minimum=0.0),
            )
        object.__setattr__(
            self,
            "failure_backoff_max_s",
            clamp_finite_float(self.failure_backoff_max_s, minimum=0.0),
        )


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
        self._power_sensor_entity_id = opt_str(power_sensor_entity_id)
        self._power_sensor_shared = power_sensor_shared
        self._display_name = opt_str(display_name)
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
        self._dispatch_lock = asyncio.Lock()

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
    def override_tracker(self) -> ManualOverrideTracker | None:
        """Return the manual-override tracker bound to this adapter, if any."""
        return self._override_tracker

    def bind_override_tracker(self, tracker: ManualOverrideTracker | None) -> None:
        """Share an outer composite's override tracker without re-registering convergence checks."""
        self._override_tracker = tracker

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

    def unavailable_entity_ids(self) -> tuple[str, ...]:
        """Return watched entity IDs that represent a genuine availability fault."""
        out: list[str] = []
        seen: set[str] = set()
        for raw_eid in self.watched_entity_ids:
            eid = opt_str(raw_eid)
            if eid is None:
                continue
            norm = eid.lower()
            if norm in seen:
                continue
            seen.add(norm)
            if is_missing_or_unavailable(self._hass, norm):
                out.append(norm)
        return tuple(out)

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

    def _now_monotonic(self) -> float | None:
        """Return current monotonic seconds, or ``None`` if non-finite."""
        now = self._monotonic()
        return float(now) if is_finite_number(now) else None

    def _check_override_gates(
        self,
        command: ActuatorCommand,
        *,
        effective_on: bool,
        is_emergency: bool,
        now_utc: datetime,
    ) -> AdapterWriteResult | None:
        """Enforce actuator exclusions and manual holds with P0/P1 safety bypasses."""
        if self._override_tracker is None:
            return None
        # Only P0 safety cutoffs (OFF) may bypass actuator exclusions; P1+ emergencies still
        # bypass manual holds below and clear the hold once dispatched.
        is_p0_cutoff = (
            command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not effective_on
        )
        if not is_p0_cutoff and self._override_tracker.is_excluded(
            self._actuator_id, now_utc=now_utc
        ):
            return AdapterWriteResult(
                dispatched=False,
                skipped_excluded=True,
                reason="actuator_excluded",
            )
        if not is_emergency and self._override_tracker.is_on_hold(
            self._actuator_id, now_utc=now_utc
        ):
            return AdapterWriteResult(
                dispatched=False,
                skipped_manual_hold=True,
                reason="manual_hold_active",
            )
        return None

    def _is_in_dispatch_backoff(
        self,
        command: ActuatorCommand,
        *,
        effective_on: bool,
        now_mono: float | None,
    ) -> bool:
        """Return True while repeated failing writes are throttled by exponential backoff."""
        # Exponential backoff throttles repeated failing writes without blocking state reversals,
        # preset shifts, or P2+ protective commands; cap shift at 16 to avoid unbounded exponents.
        if (
            now_mono is None
            or self._consecutive_dispatch_failures <= 0
            or self._last_failed_monotonic is None
            or self._last_failed_command is None
        ):
            return False
        base_backoff_s = self._effective_failure_backoff_base_s()
        if base_backoff_s <= 0.0:
            return False
        bypass_backoff = (
            effective_on != (not command_wants_off(self._last_failed_command))
            or command.preset_mode != self._last_failed_command.preset_mode
            or command.priority.outranks_or_equals(PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD)
        )
        if bypass_backoff:
            return False
        shift = min(16, self._consecutive_dispatch_failures - 1)
        backoff_s = min(
            self._write_guard.failure_backoff_max_s,
            base_backoff_s * (2**shift),
        )
        elapsed = now_mono - self._last_failed_monotonic
        return 0.0 <= elapsed < backoff_s

    def _is_rate_limited(
        self,
        command: ActuatorCommand,
        *,
        effective_on: bool,
        is_emergency: bool,
        now_mono: float | None,
    ) -> bool:
        """Return True when a routine same-direction tweak is inside ``min_command_interval_s``."""
        # Rate-limit only routine same-direction level tweaks; on/off flips, preset changes,
        # P0/P1 emergencies, and P2+ priority escalations bypass the interval.
        if (
            is_emergency
            or now_mono is None
            or self._last_write_monotonic is None
            or self._last_applied_command is None
            or self._write_guard.min_command_interval_s <= 0.0
        ):
            return False
        if (not command_wants_off(self._last_applied_command)) != effective_on:
            return False
        if self._last_applied_command.preset_mode != command.preset_mode:
            return False
        if (
            command.priority.outranks_or_equals(PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD)
            and command.priority != self._last_applied_command.priority
        ):
            return False
        elapsed = now_mono - self._last_write_monotonic
        return 0.0 <= elapsed < self._write_guard.min_command_interval_s

    def _record_dispatch_failure(
        self,
        command: ActuatorCommand,
        err: HomeAssistantError | TimeoutError,
        *,
        timeout_s: float,
    ) -> AdapterWriteResult:
        """Update failure backoff state, log the error, and return a structured failure result."""
        self._last_dispatch_failed = True
        self._consecutive_dispatch_failures += 1
        self._last_failed_monotonic = self._now_monotonic()
        self._last_failed_command = command
        err_detail = format_adapter_error(err, timeout_s=timeout_s)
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

    async def async_apply(
        self,
        command: ActuatorCommand,
        *,
        now_utc: datetime,
        before_dispatch: Callable[[Context], None] | None = None,
    ) -> AdapterWriteResult:
        """Apply ``command`` while enforcing exclusions, manual holds, safety overrides, and coalescing."""
        # Serialize per-adapter applies so concurrent callers cannot clobber per-dispatch context
        # state or race out of order (e.g. a slow P3 turn-on finishing after a P0 shutoff).
        async with self._dispatch_lock:
            effective_on = not command_wants_off(command)
            is_emergency = command.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
            if (
                gated := self._check_override_gates(
                    command,
                    effective_on=effective_on,
                    is_emergency=is_emergency,
                    now_utc=now_utc,
                )
            ) is not None:
                return gated

            if self._is_already_converged(command):
                self._last_applied_command = command
                self._clear_dispatch_failure_state()
                return AdapterWriteResult(
                    dispatched=False,
                    coalesced=True,
                    reason="already_converged",
                )

            now_mono = self._now_monotonic()
            if self._is_in_dispatch_backoff(
                command,
                effective_on=effective_on,
                now_mono=now_mono,
            ):
                return AdapterWriteResult(
                    dispatched=False,
                    coalesced=True,
                    failed=True,
                    reason="dispatch_backoff",
                )

            if self._should_coalesce_step_hysteresis(
                command,
                effective_on=effective_on,
                is_emergency=is_emergency,
            ):
                return AdapterWriteResult(
                    dispatched=False,
                    coalesced=True,
                    reason="step_hysteresis",
                )

            if self._is_rate_limited(
                command,
                effective_on=effective_on,
                is_emergency=is_emergency,
                now_mono=now_mono,
            ):
                return AdapterWriteResult(
                    dispatched=False,
                    coalesced=True,
                    reason="rate_limited",
                )

            timeout_s = _service_call_timeout_seconds()
            self._active_dispatch_context = None
            self._in_dispatch = True
            self._pending_before_dispatch = before_dispatch
            try:
                async with asyncio.timeout(timeout_s):
                    result = await self._async_dispatch_command(command)
            except ServiceNotFound:
                # Integration services may still be registering during boot; skip failure backoff
                # so the next tick retries promptly once the service appears.
                self._last_dispatch_failed = True
                return AdapterWriteResult(
                    dispatched=False,
                    failed=True,
                    reason="service_not_ready",
                )
            except (HomeAssistantError, TimeoutError) as err:
                return self._record_dispatch_failure(command, err, timeout_s=timeout_s)
            finally:
                self._active_dispatch_context = None
                self._in_dispatch = False
                self._pending_before_dispatch = None

            if result.dispatched:
                # Stamp completion time so slow writes do not eat into min_command_interval_s.
                self._last_write_monotonic = self._now_monotonic()
                self._last_applied_command = command
                self._clear_dispatch_failure_state()
                if is_emergency and self._override_tracker is not None:
                    self._override_tracker.clear_hold(self._actuator_id)
            elif (
                result.coalesced
                and not result.failed
                and result.reason not in ("rate_limited", "step_hysteresis")
            ):
                self._last_applied_command = command
                self._clear_dispatch_failure_state()
            return result

    def _effective_failure_backoff_base_s(self) -> float:
        # Actuators with min_command_interval_s=0 (e.g. irrigation pulses) also disable default
        # failure backoff unless explicitly configured, so short retries are never delayed.
        if self._write_guard.failure_backoff_base_s is not None:
            return self._write_guard.failure_backoff_base_s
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

        # Only cache ctx during async_apply so direct callers (e.g. standby/snapshot restores)
        # still allocate a fresh Context on each invocation.
        if self._in_dispatch:
            self._active_dispatch_context = ctx
        if self._pending_before_dispatch is not None:
            hook = self._pending_before_dispatch
            self._pending_before_dispatch = None
            hook(ctx)
        return ctx

    @contextmanager
    def _delegate_dispatch_to(
        self,
        child: HardwareAdapter,
        *,
        ctx: Context | None = None,
    ) -> Iterator[None]:
        """Share this adapter's dispatch context and hook with ``child`` for one inner call."""
        prev_ctx = child._active_dispatch_context
        prev_in_dispatch = child._in_dispatch
        prev_hook = child._pending_before_dispatch
        child._active_dispatch_context = ctx if ctx is not None else self._active_dispatch_context
        child._in_dispatch = self._in_dispatch
        child._pending_before_dispatch = self._pending_before_dispatch
        try:
            yield
        finally:
            # Preserve lazy context allocation and hook consumption when outer skipped its own step.
            if self._active_dispatch_context is None and self._in_dispatch:
                self._active_dispatch_context = child._active_dispatch_context
            self._pending_before_dispatch = child._pending_before_dispatch
            child._active_dispatch_context = prev_ctx
            child._in_dispatch = prev_in_dispatch
            child._pending_before_dispatch = prev_hook

    async def _async_dispatch_child(
        self,
        child: HardwareAdapter,
        command: ActuatorCommand,
        *,
        ctx: Context | None = None,
    ) -> AdapterWriteResult:
        """Delegate ``_async_dispatch_command`` to ``child`` sharing context and dispatch hook."""
        with self._delegate_dispatch_to(child, ctx=ctx):
            return await child._async_dispatch_command(command)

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

    def requires_p0_cutoff(self) -> bool:
        """Return True when live hardware state is not converged with a P0 OFF cutoff."""
        if self._role is ActuatorRole.SHADING_COVER:
            return False
        # Do not wake immediate re-assertion loops when every watched entity is unavailable.
        if not any(live_state(self._hass, eid) is not None for eid in self.watched_entity_ids):
            return False
        p0_off = ActuatorCommand(
            actuator_id=self._actuator_id,
            role=self._role,
            turn_on=False,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_fire_shutdown",
            allow_full_off=True,
        )
        return not self._is_already_converged(p0_off)

    def _is_within_step_hysteresis(self, command: ActuatorCommand) -> bool:
        """Return True when a coarse-stepped actuator should hold its current step near a boundary."""
        del command
        return False

    def _should_coalesce_step_hysteresis(
        self,
        command: ActuatorCommand,
        *,
        effective_on: bool,
        is_emergency: bool,
    ) -> bool:
        """Return True when a routine command falls inside a coarse actuator's hysteresis band."""
        # Never suppress emergencies, OFF transitions, recovery after a failed dispatch, or
        # dropped packets where hardware has not converged with the last applied command.
        if (
            is_emergency
            or not effective_on
            or self._last_dispatch_failed
            or (
                self._last_applied_command is not None and not self.is_converged_with_last_command()
            )
        ):
            return False
        return self._is_within_step_hysteresis(command)

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        """Return True if live Home Assistant state already matches binary ``command``."""
        if any(is_missing_or_unavailable(self._hass, eid) for eid in self.watched_entity_ids):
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

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        actuator_id: str,
        role: ActuatorRole,
        override_tracker: ManualOverrideTracker | None = None,
        power_sensor_entity_id: str | None = None,
        power_sensor_shared: bool = False,
        display_name: str | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._entity_id = entity_id
        super().__init__(
            hass,
            actuator_id=actuator_id,
            role=role,
            override_tracker=override_tracker,
            power_sensor_entity_id=power_sensor_entity_id,
            power_sensor_shared=power_sensor_shared,
            display_name=display_name,
            write_guard=write_guard,
            monotonic_fn=monotonic_fn,
        )

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _live_state(self) -> State | None:
        """Return the entity's ``State`` when present and available, else ``None``."""
        return live_state(self._hass, self._entity_id)

    def _entity_features(self, state: State | None) -> int:
        """Return ``supported_features`` from ``state`` or fall back to entity registry."""
        features = _resolve_supported_features(self._hass, self._entity_id, state)
        return features if features is not None else 0
