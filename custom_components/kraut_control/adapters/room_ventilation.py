"""Composite Lung-Room ventilation adapter (KWL / HRV preset, number, or fan pair)."""

from __future__ import annotations

import asyncio
import logging
import math
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any

from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import ATTR_ENTITY_ID, STATE_OFF, STATE_ON
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound

from ..const import (
    DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
)
from ..engine.models import ActuatorCommand, StandbyReleasePolicy
from ..entity_state import is_state_unavailable, live_state
from ._helpers import attr_float, command_wants_off, finite_num, match_option, supported_features
from .base import (
    DEFAULT_WRITE_GUARD,
    AdapterWriteResult,
    HardwareAdapter,
    UiCapabilityKind,
    variable_if_feature,
)
from .entities import FanActuatorAdapter, NumberActuatorAdapter, SelectActuatorAdapter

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


@dataclass(frozen=True, slots=True)
class _RestorePlan:
    """Validated primary restore payload and resulting convergence command."""

    restored_cmd: ActuatorCommand
    dispatch_cmd: ActuatorCommand | None = None
    raw_number_value: float | None = None
    optimistic_fan: bool = False


@dataclass(frozen=True, slots=True)
class _StandbyPlan:
    """Validated primary standby command plus extract-fan baseline level."""

    primary_cmd: ActuatorCommand
    extract_fan_pct: float | None
    record_builder: Callable[[ActuatorCommand | None], ActuatorCommand]


def _build_fan_standby_command(
    hass: HomeAssistant,
    fan_id: str,
    *,
    actuator_id: str,
    role: Any,
    baseline_preset: str,
    baseline_fan_pct: float | None,
) -> ActuatorCommand:
    """Construct the standby ``ActuatorCommand`` matching a fan entity's live capabilities."""
    fan_state = hass.states.get(fan_id)
    features = supported_features(fan_state)
    resolved_preset = (
        match_option(fan_state, "preset_modes", baseline_preset)
        if (features & FanEntityFeature.PRESET_MODE) and baseline_preset
        else None
    )
    if resolved_preset is not None:
        return ActuatorCommand(
            actuator_id=actuator_id,
            role=role,
            turn_on=True,
            preset_mode=resolved_preset,
            reason_key="standby_baseline",
        )
    if baseline_fan_pct is not None and (features & FanEntityFeature.SET_SPEED):
        if baseline_fan_pct <= 0.0:
            return ActuatorCommand(
                actuator_id=actuator_id,
                role=role,
                turn_on=False,
                level_pct=0.0,
                reason_key="standby_baseline",
            )
        clamped_pct = float(round(min(100.0, max(1.0, baseline_fan_pct))))
        return ActuatorCommand(
            actuator_id=actuator_id,
            role=role,
            turn_on=True,
            level_pct=clamped_pct,
            reason_key="standby_baseline",
        )
    return ActuatorCommand(
        actuator_id=actuator_id,
        role=role,
        turn_on=True,
        reason_key="standby_baseline",
    )


def _build_fan_restore_command(
    *,
    actuator_id: str,
    role: Any,
    prior_state: str,
    prior_pct: float | None,
    prior_preset: str | None,
) -> ActuatorCommand:
    """Construct the restore ``ActuatorCommand`` for a single captured fan channel."""
    if prior_state == STATE_OFF:
        return ActuatorCommand(
            actuator_id=actuator_id,
            role=role,
            turn_on=False,
            level_pct=0.0,
            reason_key="restore_transient_snapshot",
        )
    safe_pct = (
        prior_pct
        if prior_pct is not None and math.isfinite(prior_pct) and prior_pct > 0.0
        else None
    )
    return ActuatorCommand(
        actuator_id=actuator_id,
        role=role,
        turn_on=True,
        level_pct=safe_pct,
        preset_mode=prior_preset,
        reason_key="restore_transient_snapshot",
    )


class _PrimaryVentDriver(ABC):
    """Domain-specific strategy for RoomVentilationAdapter's primary entity."""

    adapter: HardwareAdapter

    @abstractmethod
    def prepare_restore(
        self,
        owner: RoomVentilationAdapter,
        snap: RoomVentilationSnapshot,
        *,
        extract_on: bool,
        secondary_pct: float | None,
    ) -> _RestorePlan | None:
        """Validate ``snap`` and build the restore plan, or ``None`` if invalid."""

    @abstractmethod
    def prepare_standby(
        self,
        owner: RoomVentilationAdapter,
        *,
        baseline_preset: str,
        baseline_fan_pct: float | None,
    ) -> _StandbyPlan | None:
        """Validate standby baseline and build the standby plan, or ``None`` if unsupported."""

    @abstractmethod
    def create_dispatch_context(
        self,
        owner: RoomVentilationAdapter,
        command: ActuatorCommand,
        *,
        extract_off: bool,
    ) -> Context:
        """Allocate the tracked Home Assistant dispatch context for ``command``."""


class _SelectVentDriver(_PrimaryVentDriver):
    """KWL/HRV ``select.*`` strategy using Meltem ``inactive`` semantics."""

    def __init__(self, adapter: SelectActuatorAdapter) -> None:
        self.adapter: SelectActuatorAdapter = adapter

    def prepare_restore(
        self,
        owner: RoomVentilationAdapter,
        snap: RoomVentilationSnapshot,
        *,
        extract_on: bool,
        secondary_pct: float | None,
    ) -> _RestorePlan:
        primary = owner._hass.states.get(snap.primary_entity_id)
        off_opt, _ = self.adapter._resolve_options(primary)
        is_on = snap.primary_state not in (off_opt, STATE_OFF)
        restored_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=is_on or extract_on,
            secondary_level_pct=secondary_pct,
            preset_mode=snap.primary_state if is_on else None,
            reason_key="restore_transient_snapshot",
        )
        dispatch_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=True,
            preset_mode=snap.primary_state,
            reason_key="restore_transient_snapshot",
        )
        return _RestorePlan(restored_cmd=restored_cmd, dispatch_cmd=dispatch_cmd)

    def prepare_standby(
        self,
        owner: RoomVentilationAdapter,
        *,
        baseline_preset: str,
        baseline_fan_pct: float | None,
    ) -> _StandbyPlan | None:
        primary = owner._hass.states.get(owner.primary_entity_id)
        resolved = match_option(primary, "options", baseline_preset)
        if resolved is None:
            return None
        off_opt, _ = self.adapter._resolve_options(primary)
        is_on = resolved not in (off_opt, STATE_OFF)
        primary_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=True,
            preset_mode=resolved,
            reason_key="standby_baseline",
        )

        def _record(ext_cmd: ActuatorCommand | None) -> ActuatorCommand:
            return ActuatorCommand(
                actuator_id=owner.actuator_id,
                role=owner.role,
                turn_on=is_on or bool(ext_cmd and ext_cmd.turn_on),
                secondary_level_pct=ext_cmd.level_pct if ext_cmd is not None else None,
                preset_mode=resolved if is_on else None,
                reason_key="standby_baseline",
            )

        return _StandbyPlan(
            primary_cmd=primary_cmd,
            extract_fan_pct=finite_num(baseline_fan_pct),
            record_builder=_record,
        )

    def create_dispatch_context(
        self,
        owner: RoomVentilationAdapter,
        command: ActuatorCommand,
        *,
        extract_off: bool,
    ) -> Context:
        primary = owner._hass.states.get(owner.primary_entity_id)
        option = self.adapter._target_option(primary, command)
        if owner.extract_entity_id is not None:
            ctx = owner._new_context(
                expected_state=option,
                entity_ids=(owner.primary_entity_id,),
            )
            if owner._override_tracker is not None:
                owner._override_tracker.register_echo_window(
                    (owner.extract_entity_id,),
                    expected_state=STATE_OFF if extract_off else STATE_ON,
                )
            return ctx
        return owner._new_context(expected_state=option)


class _NumberVentDriver(_PrimaryVentDriver):
    """Continuous ``number.*`` KWL/HRV airflow strategy."""

    def __init__(self, adapter: NumberActuatorAdapter) -> None:
        self.adapter: NumberActuatorAdapter = adapter

    def prepare_restore(
        self,
        owner: RoomVentilationAdapter,
        snap: RoomVentilationSnapshot,
        *,
        extract_on: bool,
        secondary_pct: float | None,
    ) -> _RestorePlan | None:
        try:
            restored_num_val = float(snap.primary_state)
        except ValueError:
            return None
        if not math.isfinite(restored_num_val):
            return None
        primary = owner._hass.states.get(snap.primary_entity_id)
        min_v, max_v, _ = self.adapter._bounds(primary)
        pct = min(
            100.0,
            max(0.0, round(((restored_num_val - min_v) / (max_v - min_v)) * 100.0, 1)),
        )
        restored_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=(pct > 0.0) or extract_on,
            level_pct=pct,
            secondary_level_pct=secondary_pct,
            reason_key="restore_transient_snapshot",
        )
        return _RestorePlan(restored_cmd=restored_cmd, raw_number_value=restored_num_val)

    def prepare_standby(
        self,
        owner: RoomVentilationAdapter,
        *,
        baseline_preset: str,
        baseline_fan_pct: float | None,
    ) -> _StandbyPlan:
        del baseline_preset
        safe_fan_pct = finite_num(baseline_fan_pct)
        pct = (
            DEFAULT_STANDBY_BASELINE_FAN_PCT
            if safe_fan_pct is None
            else min(100.0, max(0.0, safe_fan_pct))
        )
        standby_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=pct > 0.0,
            level_pct=pct,
            reason_key="standby_baseline",
        )
        return _StandbyPlan(
            primary_cmd=standby_cmd,
            extract_fan_pct=pct,
            record_builder=lambda _ext: standby_cmd,
        )

    def create_dispatch_context(
        self,
        owner: RoomVentilationAdapter,
        command: ActuatorCommand,
        *,
        extract_off: bool,
    ) -> Context:
        del command, extract_off
        return owner._new_context()


class _FanVentDriver(_PrimaryVentDriver):
    """Single or paired ``fan.*`` room ventilation strategy."""

    def __init__(self, adapter: FanActuatorAdapter) -> None:
        self.adapter: FanActuatorAdapter = adapter

    def prepare_restore(
        self,
        owner: RoomVentilationAdapter,
        snap: RoomVentilationSnapshot,
        *,
        extract_on: bool,
        secondary_pct: float | None,
    ) -> _RestorePlan:
        primary_on = snap.primary_state == STATE_ON
        restored_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=primary_on or extract_on,
            level_pct=snap.primary_percentage if primary_on else 0.0,
            secondary_level_pct=secondary_pct,
            preset_mode=snap.primary_preset if primary_on else None,
            reason_key="restore_transient_snapshot",
        )
        dispatch_cmd = _build_fan_restore_command(
            actuator_id=owner.actuator_id,
            role=owner.role,
            prior_state=snap.primary_state,
            prior_pct=snap.primary_percentage,
            prior_preset=snap.primary_preset,
        )
        return _RestorePlan(
            restored_cmd=restored_cmd,
            dispatch_cmd=dispatch_cmd,
            optimistic_fan=True,
        )

    def prepare_standby(
        self,
        owner: RoomVentilationAdapter,
        *,
        baseline_preset: str,
        baseline_fan_pct: float | None,
    ) -> _StandbyPlan:
        safe_pct = finite_num(baseline_fan_pct)
        primary_cmd = _build_fan_standby_command(
            owner._hass,
            owner.primary_entity_id,
            actuator_id=owner.actuator_id,
            role=owner.role,
            baseline_preset=baseline_preset,
            baseline_fan_pct=safe_pct,
        )
        return _StandbyPlan(
            primary_cmd=primary_cmd,
            extract_fan_pct=safe_pct,
            record_builder=lambda _ext: primary_cmd,
        )

    def create_dispatch_context(
        self,
        owner: RoomVentilationAdapter,
        command: ActuatorCommand,
        *,
        extract_off: bool,
    ) -> Context:
        primary_off = command_wants_off(command)
        # _new_context applies one expected_state across all watched entities; omit it when
        # supply and extract target opposite on/off states to avoid false manual-override holds.
        expected_state: str | None = (
            None
            if (owner.extract_entity_id is not None and primary_off != extract_off)
            else (STATE_OFF if primary_off else STATE_ON)
        )
        return owner._new_context(expected_state=expected_state)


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
        extract_fan_entity_id: str | None = None,
        preset_options: tuple[str, ...] = ("inactive", "low", "medium", "high", "intensive"),
        **kwargs: Any,
    ) -> None:
        self._primary_entity_id = primary_entity_id
        self._extract_entity_id = extract_fan_entity_id
        self._transient_snapshot: RoomVentilationSnapshot | None = None
        inner_common: dict[str, Any] = {
            "actuator_id": kwargs.get("actuator_id", primary_entity_id),
            "role": kwargs["role"],
            "override_tracker": None,
            "write_guard": kwargs.get("write_guard", DEFAULT_WRITE_GUARD),
        }
        self._driver: _PrimaryVentDriver
        if primary_entity_id.startswith("select."):
            self._driver = _SelectVentDriver(
                SelectActuatorAdapter(
                    hass,
                    entity_id=primary_entity_id,
                    off_option=preset_options[0] if preset_options else "inactive",
                    active_options=preset_options[1:],
                    meltem_inactive_semantics=True,
                    **inner_common,
                )
            )
        elif primary_entity_id.startswith("number."):
            self._driver = _NumberVentDriver(
                NumberActuatorAdapter(hass, entity_id=primary_entity_id, **inner_common)
            )
        else:
            self._driver = _FanVentDriver(
                FanActuatorAdapter(hass, entity_id=primary_entity_id, **inner_common)
            )
        self._primary_adapter: HardwareAdapter = self._driver.adapter
        self._extract_adapter: FanActuatorAdapter | None = (
            FanActuatorAdapter(hass, entity_id=extract_fan_entity_id, **inner_common)
            if extract_fan_entity_id is not None
            else None
        )
        super().__init__(hass, **kwargs)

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
        return variable_if_feature(
            self._hass,
            self._primary_entity_id,
            FanEntityFeature.SET_SPEED,
            attr_fallback="percentage",
            missing_default="variable",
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

        extract = (
            self._hass.states.get(self._extract_entity_id)
            if self._extract_entity_id is not None
            else None
        )
        raw_preset = primary.attributes.get("preset_mode")
        snap = RoomVentilationSnapshot(
            primary_entity_id=self._primary_entity_id,
            primary_state=primary.state,
            primary_percentage=attr_float(primary, "percentage"),
            primary_preset=str(raw_preset) if isinstance(raw_preset, str) else None,
            extract_entity_id=self._extract_entity_id,
            extract_state=(
                extract.state if extract is not None and not is_state_unavailable(extract) else None
            ),
            extract_percentage=attr_float(extract, "percentage"),
        )
        self._transient_snapshot = snap
        return snap

    def _restored_extract_level(self, snap: RoomVentilationSnapshot) -> tuple[bool, float | None]:
        """Return ``(extract_is_on, secondary_level_pct)`` from a captured snapshot."""
        if snap.extract_entity_id is None or snap.extract_state is None:
            return False, None
        if snap.extract_state == STATE_ON:
            return True, snap.extract_percentage if snap.extract_percentage is not None else 100.0
        return False, 0.0

    async def _dispatch_inner(
        self,
        adapter: HardwareAdapter,
        command: ActuatorCommand,
        *,
        ctx: Context,
        optimistic_fan: bool = False,
    ) -> AdapterWriteResult:
        adapter._active_dispatch_context = ctx
        try:
            if optimistic_fan and isinstance(adapter, FanActuatorAdapter):
                return await adapter._async_dispatch_command(command, optimistic_features=True)
            return await adapter._async_dispatch_command(command)
        finally:
            adapter._active_dispatch_context = None

    def _extract_command(self, command: ActuatorCommand) -> ActuatorCommand:
        sec_level = finite_num(command.secondary_level_pct)
        if sec_level is None:
            return command
        return replace(command, level_pct=sec_level)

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

        try:
            async with asyncio.timeout(DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS):
                if plan.raw_number_value is not None:
                    await self._hass.services.async_call(
                        "number",
                        "set_value",
                        {
                            ATTR_ENTITY_ID: snap.primary_entity_id,
                            "value": plan.raw_number_value,
                        },
                        blocking=True,
                        context=ctx,
                    )
                elif plan.dispatch_cmd is not None:
                    await self._dispatch_inner(
                        self._primary_adapter,
                        plan.dispatch_cmd,
                        ctx=ctx,
                        optimistic_fan=plan.optimistic_fan,
                    )
                if (
                    self._extract_adapter is not None
                    and snap.extract_entity_id == self._extract_entity_id
                    and snap.extract_state is not None
                ):
                    extract_cmd = _build_fan_restore_command(
                        actuator_id=self._actuator_id,
                        role=self._role,
                        prior_state=snap.extract_state,
                        prior_pct=snap.extract_percentage,
                        prior_preset=None,
                    )
                    await self._dispatch_inner(
                        self._extract_adapter,
                        extract_cmd,
                        ctx=ctx,
                        optimistic_fan=True,
                    )
                # Sync _last_applied_command with restored state so ManualOverrideTracker
                # convergence checks do not treat restored echoes as a manual takeover.
                self._last_applied_command = plan.restored_cmd
        # Leave _transient_snapshot intact on failure for retry; ServiceNotFound during startup
        # is non-fatal and does not trip the dispatch-failure flag.
        except ServiceNotFound:
            return False
        except (HomeAssistantError, TimeoutError) as err:
            self._last_dispatch_failed = True
            _LOGGER.warning(
                "Failed to restore room ventilation snapshot on %s: %s",
                self._actuator_id,
                err,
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
        try:
            async with asyncio.timeout(DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS):
                await self._dispatch_inner(self._primary_adapter, plan.primary_cmd, ctx=ctx)
                ext_cmd: ActuatorCommand | None = None
                if self._extract_adapter is not None and self._extract_entity_id is not None:
                    ext_cmd = _build_fan_standby_command(
                        self._hass,
                        self._extract_entity_id,
                        actuator_id=self._actuator_id,
                        role=self._role,
                        baseline_preset=baseline_preset,
                        baseline_fan_pct=plan.extract_fan_pct,
                    )
                    await self._dispatch_inner(self._extract_adapter, ext_cmd, ctx=ctx)
                self._last_applied_command = plan.record_builder(ext_cmd)
        except ServiceNotFound:
            return False
        except (HomeAssistantError, TimeoutError) as err:
            self._last_dispatch_failed = True
            _LOGGER.warning(
                "Failed to apply standby baseline to room ventilation %s: %s",
                self._actuator_id,
                err,
            )
            return False
        self._clear_dispatch_failure_state()
        self._transient_snapshot = None
        return True

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        if live_state(self._hass, self._primary_entity_id) is None:
            return False, None, None
        primary_on, primary_pct, primary_changed = self._primary_adapter._read_hardware_state()
        if primary_on:
            return True, primary_pct, primary_changed
        # Malformed/non-finite numeric state reports (False, None, None) -> unavailable.
        if primary_pct is None and primary_changed is None:
            return False, None, None
        # Asymmetric HRV operation: still active while the paired extract fan is running.
        if self._extract_adapter is not None:
            ext_on, ext_pct, ext_changed = self._extract_adapter._read_hardware_state()
            if ext_on:
                return True, ext_pct, ext_changed or primary_changed
        return False, primary_pct, primary_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        for entity_id in self.watched_entity_ids:
            if is_state_unavailable(self._hass.states.get(entity_id)):
                return False
        if not self._primary_adapter._is_already_converged(command):
            return False
        if self._extract_adapter is not None:
            return self._extract_adapter._is_already_converged(self._extract_command(command))
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        extract_cmd = self._extract_command(command)
        ctx = self._driver.create_dispatch_context(
            self,
            command,
            extract_off=command_wants_off(extract_cmd),
        )
        await self._dispatch_inner(self._primary_adapter, command, ctx=ctx)
        if self._extract_adapter is not None:
            await self._dispatch_inner(self._extract_adapter, extract_cmd, ctx=ctx)
        return AdapterWriteResult(dispatched=True)
