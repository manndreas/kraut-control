"""Composite Lung-Room ventilation adapter (KWL / HRV preset, number, or fan pair)."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
from datetime import datetime

from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import ATTR_ENTITY_ID, STATE_OFF, STATE_ON
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound

from ..coercion import opt_str, strict_finite_float
from ..const import (
    DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS,
    DEFAULT_STANDBY_BASELINE_PRESET,
)
from ..engine.models import ActuatorCommand, ActuatorRole, PriorityTier, StandbyReleasePolicy
from ..entity_state import is_missing_or_unavailable, live_state
from ._helpers import (
    attr_float,
    command_wants_off,
    format_adapter_error,
)
from ._vent_drivers import (
    PrimaryVentDriver,
    build_fan_restore_command,
    build_fan_standby_command,
    build_primary_vent_driver,
)
from .base import (
    DEFAULT_WRITE_GUARD,
    AdapterWriteResult,
    HardwareAdapter,
    UiCapabilityKind,
    WriteGuardConfig,
    best_effort_step_timeout_seconds,
    variable_if_feature,
)
from .entities import FanActuatorAdapter
from .override import ManualOverrideTracker

__all__ = [
    "RoomVentilationAdapter",
    "RoomVentilationSnapshot",
]

_LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class RoomVentilationSnapshot:
    """Captured transient state of a room ventilation unit prior to a temporary override."""

    primary_entity_id: str
    primary_state: str
    primary_percentage: float | None = None
    primary_preset: str | None = None
    extract_entity_id: str | None = None
    extract_state: str | None = None
    extract_percentage: float | None = None
    extract_preset: str | None = None


def _select_paired_error(
    primary_err: Exception | None,
    extract_err: Exception | None,
) -> Exception | None:
    """Choose the more severe failure from a paired primary+extract dispatch.

    Prefer hardware/timeout faults over ``ServiceNotFound`` so a broken channel is never
    masked by a still-loading integration on the sibling channel.
    """
    if primary_err is None:
        return extract_err
    if extract_err is None:
        return primary_err
    if isinstance(primary_err, ServiceNotFound) and not isinstance(extract_err, ServiceNotFound):
        return extract_err
    return primary_err


def _paired_primary_timeout_seconds() -> float:
    """Return a bounded primary timeout leaving budget to dispatch the paired extract fan."""
    return min(best_effort_step_timeout_seconds(), DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS / 3.0)


class RoomVentilationAdapter(HardwareAdapter):
    """Composite Lung-Room ventilation adapter (Meltem ``select``, ``number``, or ``fan`` pair).

    Implements ADR-2 two-tier state handling:
    - ``capture_transient_snapshot()`` / ``async_restore_transient_snapshot()`` for short
      mid-run throttling overrides.
    - ``async_apply_standby()`` for clean release or baseline preset restoration when all
      sharing growboxes enter standby.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        primary_entity_id: str,
        role: ActuatorRole,
        actuator_id: str | None = None,
        extract_fan_entity_id: str | None = None,
        preset_options: tuple[str, ...] = ("inactive", "low", "medium", "high", "intensive"),
        override_tracker: ManualOverrideTracker | None = None,
        power_sensor_entity_id: str | None = None,
        power_sensor_shared: bool = False,
        display_name: str | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        resolved_actuator_id = actuator_id or primary_entity_id
        # Ignore a misconfigured duplicate extract entity to prevent double-dispatch conflicts.
        normalized_extract = (
            extract_fan_entity_id
            if extract_fan_entity_id and extract_fan_entity_id != primary_entity_id
            else None
        )
        self._primary_entity_id = primary_entity_id
        self._extract_entity_id = normalized_extract
        self._transient_snapshot: RoomVentilationSnapshot | None = None
        self._last_override_pair: (
            tuple[ActuatorCommand, ActuatorCommand, ActuatorCommand | None] | None
        ) = None
        self._driver: PrimaryVentDriver = build_primary_vent_driver(
            hass,
            primary_entity_id=primary_entity_id,
            actuator_id=resolved_actuator_id,
            role=role,
            preset_options=preset_options,
            write_guard=write_guard,
        )
        self._primary_adapter: HardwareAdapter = self._driver.adapter
        self._extract_adapter: FanActuatorAdapter | None = (
            FanActuatorAdapter(
                hass,
                entity_id=normalized_extract,
                actuator_id=resolved_actuator_id,
                role=role,
                override_tracker=None,
                write_guard=write_guard,
            )
            if normalized_extract is not None
            else None
        )
        super().__init__(
            hass,
            actuator_id=resolved_actuator_id,
            role=role,
            override_tracker=override_tracker,
            power_sensor_entity_id=power_sensor_entity_id,
            power_sensor_shared=power_sensor_shared,
            display_name=display_name,
            write_guard=write_guard,
            monotonic_fn=monotonic_fn,
        )

    @property
    def primary_entity_id(self) -> str:
        """Return the primary room ventilation entity ID."""
        return self._primary_entity_id

    @property
    def extract_entity_id(self) -> str | None:
        """Return the optional secondary extract fan entity ID."""
        return self._extract_entity_id

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        if self._extract_entity_id is not None:
            return (self._primary_entity_id, self._extract_entity_id)
        return (self._primary_entity_id,)

    def ui_capability_kind(self) -> UiCapabilityKind:
        if self._primary_entity_id.startswith(("select.", "number.")):
            return "variable"
        fan_variable_features = FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE
        kind = variable_if_feature(
            self._hass,
            self._primary_entity_id,
            fan_variable_features,
            attr_fallback="percentage",
            missing_default="variable",
        )
        if kind == "variable" or self._extract_entity_id is None:
            return kind
        return variable_if_feature(
            self._hass,
            self._extract_entity_id,
            fan_variable_features,
            attr_fallback="percentage",
            missing_default="binary",
        )

    @property
    def has_transient_snapshot(self) -> bool:
        """Return True if a short-term pre-override snapshot is currently stored."""
        return self._transient_snapshot is not None

    def adopt_transient_snapshot(self, previous: RoomVentilationAdapter) -> None:
        """Carry over ``previous``'s pre-override snapshot when the adapter is rebuilt."""
        snap = previous._transient_snapshot
        if (
            snap is not None
            and snap.primary_entity_id == self._primary_entity_id
            and snap.extract_entity_id == self._extract_entity_id
        ):
            self._transient_snapshot = snap

    def clear_transient_snapshot(self) -> None:
        """Discard any stored transient snapshot (e.g. after a manual user takeover)."""
        self._transient_snapshot = None

    def capture_transient_snapshot(self) -> RoomVentilationSnapshot | None:
        """Capture current room ventilation state before applying a temporary override."""
        primary = live_state(self._hass, self._primary_entity_id)
        if primary is None:
            return None

        extract = live_state(self._hass, self._extract_entity_id)
        snap = RoomVentilationSnapshot(
            primary_entity_id=self._primary_entity_id,
            primary_state=primary.state,
            primary_percentage=attr_float(primary, "percentage"),
            primary_preset=opt_str(primary.attributes.get("preset_mode")),
            extract_entity_id=self._extract_entity_id,
            extract_state=extract.state if extract is not None else None,
            extract_percentage=attr_float(extract, "percentage"),
            extract_preset=opt_str(extract.attributes.get("preset_mode"))
            if extract is not None
            else None,
        )
        self._transient_snapshot = snap
        return snap

    def _create_channel_context(
        self,
        *,
        primary_expected: str | None,
        extract_expected: str | None,
    ) -> Context:
        """Register independent per-channel expected states so asymmetric echoes stay accurate."""
        if self._extract_entity_id is None:
            return self._new_context(expected_state=primary_expected)
        ctx = self._new_context(
            expected_state=primary_expected,
            entity_ids=(self._primary_entity_id,),
        )
        if self._override_tracker is not None:
            self._override_tracker.register_echo_window(
                (self._extract_entity_id,),
                expected_state=extract_expected,
            )
        return ctx

    def _restored_extract_level(self, snap: RoomVentilationSnapshot) -> tuple[bool, float | None]:
        """Return ``(extract_is_on, secondary_level_pct)`` from a captured snapshot."""
        if (
            self._extract_entity_id is None
            or snap.extract_entity_id != self._extract_entity_id
            or snap.extract_state not in (STATE_ON, STATE_OFF)
        ):
            return False, None
        if snap.extract_state == STATE_ON:
            raw_pct = strict_finite_float(snap.extract_percentage)
            safe_pct = min(100.0, raw_pct) if raw_pct is not None and raw_pct > 0.0 else 100.0
            return True, safe_pct
        return False, 0.0

    async def _dispatch_inner(
        self,
        adapter: HardwareAdapter,
        command: ActuatorCommand,
        *,
        ctx: Context,
        optimistic_fan: bool = False,
    ) -> AdapterWriteResult:
        with self._delegate_dispatch_to(adapter, ctx=ctx):
            if optimistic_fan and isinstance(adapter, FanActuatorAdapter):
                return await adapter._async_dispatch_command(command, optimistic_features=True)
            return await adapter._async_dispatch_command(command)

    async def _async_dispatch_channels(
        self,
        *,
        run_primary: Callable[[], Awaitable[AdapterWriteResult | None]],
        extract_cmd: ActuatorCommand | None,
        ctx: Context,
        optimistic_extract: bool = False,
        isolate_primary_timeout: bool = False,
    ) -> AdapterWriteResult:
        """Run primary then optional extract dispatch, always attempting extract on primary fault."""
        has_extract = self._extract_adapter is not None and extract_cmd is not None
        primary_err: Exception | None = None
        primary_result: AdapterWriteResult | None = None
        try:
            if isolate_primary_timeout and has_extract:
                # Cap the primary step below the outer deadline so a hung primary still leaves
                # budget for the paired extract fan (shutoffs, P1 boosts, and releases).
                async with asyncio.timeout(_paired_primary_timeout_seconds()):
                    primary_result = await run_primary()
            else:
                primary_result = await run_primary()
        except (HomeAssistantError, ServiceNotFound, TimeoutError) as err:
            if not has_extract:
                raise
            primary_err = err

        extract_err: Exception | None = None
        if self._extract_adapter is not None and extract_cmd is not None:
            try:
                await self._dispatch_inner(
                    self._extract_adapter,
                    extract_cmd,
                    ctx=ctx,
                    optimistic_fan=optimistic_extract,
                )
            except (HomeAssistantError, ServiceNotFound, TimeoutError) as err:
                extract_err = err

        combined_err = _select_paired_error(primary_err, extract_err)
        if combined_err is not None:
            raise combined_err
        return primary_result if primary_result is not None else AdapterWriteResult(dispatched=True)

    def _extract_command(self, command: ActuatorCommand) -> ActuatorCommand:
        sec_level = strict_finite_float(command.secondary_level_pct)
        if sec_level is None:
            return command
        # Clear primary preset_mode so an extract fan with PRESET_MODE applies secondary_level_pct.
        return replace(command, level_pct=sec_level + 0.0, preset_mode=None)

    async def async_restore_transient_snapshot(
        self,
        *,
        before_dispatch: Callable[[Context], None] | None = None,
    ) -> bool:
        """Restore the previously captured transient room ventilation state and clear it."""
        snap = self._transient_snapshot
        if snap is None:
            return False

        # Validate snapshot before registering context/hooks so corrupt state never opens a
        # bogus echo window.
        extract_on, secondary_pct = self._restored_extract_level(snap)
        plan = self._driver.prepare_restore(
            self,
            snap,
            extract_on=extract_on,
            secondary_pct=secondary_pct,
        )
        if plan is None:
            return False

        # Notify caller before dispatch so the override tracker sees ctx before HA state events.
        ctx = self._new_context()
        if before_dispatch is not None:
            before_dispatch(ctx)

        async def _run_primary() -> AdapterWriteResult | None:
            if isinstance(plan.primary_payload, float):
                await self._hass.services.async_call(
                    "number",
                    "set_value",
                    {
                        ATTR_ENTITY_ID: snap.primary_entity_id,
                        "value": plan.primary_payload,
                    },
                    blocking=True,
                    context=ctx,
                )
                return None
            return await self._dispatch_inner(
                self._primary_adapter,
                plan.primary_payload,
                ctx=ctx,
                optimistic_fan=plan.optimistic_fan,
            )

        extract_cmd: ActuatorCommand | None = None
        if (
            self._extract_entity_id is not None
            and snap.extract_entity_id == self._extract_entity_id
            and snap.extract_state in (STATE_ON, STATE_OFF)
        ):
            extract_cmd = build_fan_restore_command(
                actuator_id=self._actuator_id,
                role=self._role,
                prior_state=snap.extract_state,
                prior_pct=snap.extract_percentage,
                prior_preset=snap.extract_preset,
                live_fan_state=self._hass.states.get(self._extract_entity_id),
            )

        try:
            async with asyncio.timeout(DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS):
                await self._async_dispatch_channels(
                    run_primary=_run_primary,
                    extract_cmd=extract_cmd,
                    ctx=ctx,
                    optimistic_extract=True,
                    isolate_primary_timeout=extract_cmd is not None,
                )
                # Sync _last_applied_command with restored state so ManualOverrideTracker
                # convergence checks do not treat restored echoes as a manual takeover.
                self._last_applied_command = plan.restored_cmd
                self._last_override_pair = (
                    plan.restored_cmd,
                    plan.primary_convergence_cmd,
                    extract_cmd,
                )
        # Leave _transient_snapshot intact on failure for retry; ServiceNotFound during startup
        # is non-fatal and does not trip the dispatch-failure flag.
        except ServiceNotFound:
            return False
        except (HomeAssistantError, TimeoutError) as err:
            self._last_dispatch_failed = True
            _LOGGER.warning(
                "Failed to restore room ventilation snapshot on %s: %s",
                self._actuator_id,
                format_adapter_error(err, timeout_s=DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS),
            )
            return False

        self._clear_dispatch_failure_state()
        self._transient_snapshot = None
        return True

    async def async_apply_standby(
        self,
        policy: StandbyReleasePolicy,
        *,
        baseline_preset: str = DEFAULT_STANDBY_BASELINE_PRESET,
        baseline_fan_pct: float | None = None,
        before_dispatch: Callable[[Context], None] | None = None,
    ) -> bool:
        """Execute ADR-2 standby behavior when no active growbox claims the lung room."""
        if policy is StandbyReleasePolicy.RELEASE_ONLY:
            if self._transient_snapshot is not None:
                return await self.async_restore_transient_snapshot(before_dispatch=before_dispatch)
            return False

        # Pre-validate baseline before allocating ctx/hooks so a missing preset never opens an
        # echo window; clear _transient_snapshot only after dispatch succeeds.
        plan = self._driver.prepare_standby(
            self,
            baseline_preset=baseline_preset,
            baseline_fan_pct=baseline_fan_pct,
        )
        if plan is None:
            return False

        ctx = self._new_context()
        if before_dispatch is not None:
            before_dispatch(ctx)

        async def _run_primary() -> AdapterWriteResult:
            return await self._dispatch_inner(self._primary_adapter, plan.primary_cmd, ctx=ctx)

        ext_cmd = (
            build_fan_standby_command(
                self._hass,
                self._extract_entity_id,
                actuator_id=self._actuator_id,
                role=self._role,
                baseline_preset=baseline_preset,
                baseline_fan_pct=plan.extract_fan_pct,
            )
            if self._extract_entity_id is not None
            else None
        )

        try:
            async with asyncio.timeout(DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS):
                await self._async_dispatch_channels(
                    run_primary=_run_primary,
                    extract_cmd=ext_cmd,
                    ctx=ctx,
                    isolate_primary_timeout=ext_cmd is not None,
                )
                recorded_cmd = plan.record_builder(ext_cmd)
                self._last_applied_command = recorded_cmd
                self._last_override_pair = (recorded_cmd, plan.primary_cmd, ext_cmd)
        except ServiceNotFound:
            return False
        except (HomeAssistantError, TimeoutError) as err:
            self._last_dispatch_failed = True
            _LOGGER.warning(
                "Failed to apply standby baseline to room ventilation %s: %s",
                self._actuator_id,
                format_adapter_error(err, timeout_s=DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS),
            )
            return False
        self._clear_dispatch_failure_state()
        self._transient_snapshot = None
        return True

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        primary_on, primary_pct, primary_changed = self._primary_adapter._read_hardware_state()
        if primary_on:
            return True, primary_pct, primary_changed
        # Unavailable or malformed/non-finite numeric state reports (False, None, None).
        if primary_pct is None and primary_changed is None:
            return False, None, None
        # Asymmetric HRV operation: still active while the paired extract fan is running.
        if self._extract_adapter is not None:
            ext_on, ext_pct, ext_changed = self._extract_adapter._read_hardware_state()
            if ext_on:
                return True, ext_pct, ext_changed or primary_changed
        return False, primary_pct, primary_changed

    def _channels_converged(
        self,
        primary_cmd: ActuatorCommand,
        extract_cmd: ActuatorCommand | None,
    ) -> bool:
        if any(is_missing_or_unavailable(self._hass, eid) for eid in self.watched_entity_ids):
            return False
        if not self._primary_adapter._is_already_converged(primary_cmd):
            return False
        if self._extract_adapter is not None:
            return extract_cmd is not None and self._extract_adapter._is_already_converged(
                extract_cmd
            )
        return True

    def is_converged_with_last_command(self) -> bool:
        """Return True if live hardware state matches the last command KrautControl dispatched."""
        if self._last_applied_command is None:
            return False
        if (
            self._last_override_pair is not None
            and self._last_override_pair[0] is self._last_applied_command
        ):
            _, primary_cmd, extract_cmd = self._last_override_pair
            return self._channels_converged(primary_cmd, extract_cmd)
        return self._is_already_converged(self._last_applied_command)

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        extract_cmd = self._extract_command(command) if self._extract_adapter is not None else None
        return self._channels_converged(command, extract_cmd)

    def _is_within_step_hysteresis(self, command: ActuatorCommand) -> bool:
        if command_wants_off(command):
            return False
        if any(is_missing_or_unavailable(self._hass, eid) for eid in self.watched_entity_ids):
            return False
        primary_hyst = self._primary_adapter._is_within_step_hysteresis(command)
        if not (primary_hyst or self._primary_adapter._is_already_converged(command)):
            return False
        if self._extract_adapter is None:
            return primary_hyst
        extract_cmd = self._extract_command(command)
        extract_hyst = self._extract_adapter._is_within_step_hysteresis(extract_cmd)
        if not (extract_hyst or self._extract_adapter._is_already_converged(extract_cmd)):
            return False
        return primary_hyst or extract_hyst

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        extract_cmd = self._extract_command(command)
        ctx = self._driver.create_dispatch_context(
            self,
            command,
            extract_off=command_wants_off(extract_cmd),
        )

        async def _run_primary() -> AdapterWriteResult:
            return await self._dispatch_inner(self._primary_adapter, command, ctx=ctx)

        isolate_timeout = command_wants_off(extract_cmd) or command.priority.outranks_or_equals(
            PriorityTier.P1_CROP_AND_MOLD_GUARD
        )
        return await self._async_dispatch_channels(
            run_primary=_run_primary,
            extract_cmd=extract_cmd if self._extract_adapter is not None else None,
            ctx=ctx,
            isolate_primary_timeout=isolate_timeout,
        )
