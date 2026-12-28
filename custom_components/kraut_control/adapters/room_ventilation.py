"""Composite Lung-Room ventilation adapter (KWL / HRV preset, number, or fan pair)."""

from __future__ import annotations

import asyncio
import logging
import math
import time
from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
from datetime import datetime

from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import ATTR_ENTITY_ID, STATE_OFF, STATE_ON
from homeassistant.core import Context, HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound

from ..coercion import opt_str
from ..const import (
    DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
)
from ..engine.models import ActuatorCommand, ActuatorRole, PriorityTier, StandbyReleasePolicy
from ..entity_state import is_missing_or_unavailable, live_state
from ._helpers import attr_float, command_wants_off, finite_num, match_option, supported_features
from .base import (
    DEFAULT_WRITE_GUARD,
    AdapterWriteResult,
    HardwareAdapter,
    UiCapabilityKind,
    WriteGuardConfig,
    best_effort_step_timeout_seconds,
    variable_if_feature,
)
from .entities import FanActuatorAdapter, NumberActuatorAdapter, SelectActuatorAdapter
from .override import ManualOverrideTracker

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


@dataclass(frozen=True, slots=True)
class _RestorePlan:
    """Validated primary restore payload and resulting convergence commands."""

    restored_cmd: ActuatorCommand
    primary_convergence_cmd: ActuatorCommand
    primary_payload: float | ActuatorCommand
    optimistic_fan: bool = False


@dataclass(frozen=True, slots=True)
class _StandbyPlan:
    """Validated primary standby command plus extract-fan baseline level."""

    primary_cmd: ActuatorCommand
    extract_fan_pct: float | None
    record_builder: Callable[[ActuatorCommand | None], ActuatorCommand]


def _format_dispatch_error(err: Exception) -> str:
    """Format a service-call error without trailing blanks on empty-message exceptions."""
    if isinstance(err, TimeoutError) and not str(err):
        return f"{type(err).__name__} ({DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS:g}s)"
    return str(err) or type(err).__name__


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


def _merge_standby_extract(
    primary_cmd: ActuatorCommand,
    ext_cmd: ActuatorCommand | None,
) -> ActuatorCommand:
    """Merge an extract-fan standby command into the primary standby convergence record."""
    if ext_cmd is None:
        return primary_cmd
    return replace(
        primary_cmd,
        turn_on=primary_cmd.turn_on or ext_cmd.turn_on,
        secondary_level_pct=ext_cmd.level_pct,
    )


def _build_fan_standby_command(
    hass: HomeAssistant,
    fan_id: str,
    *,
    actuator_id: str,
    role: ActuatorRole,
    baseline_preset: str,
    baseline_fan_pct: float | None,
) -> ActuatorCommand:
    """Construct the standby ``ActuatorCommand`` matching a fan entity's live capabilities."""
    fan_state = hass.states.get(fan_id)
    features = supported_features(fan_state)
    preset = baseline_preset.strip()
    resolved_preset = (
        match_option(fan_state, "preset_modes", preset)
        if (features & FanEntityFeature.PRESET_MODE) and preset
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
    safe_pct = finite_num(baseline_fan_pct)
    if safe_pct is not None:
        if safe_pct <= 0.0:
            return ActuatorCommand(
                actuator_id=actuator_id,
                role=role,
                turn_on=False,
                level_pct=0.0,
                reason_key="standby_baseline",
            )
        if features & FanEntityFeature.SET_SPEED:
            clamped_pct = float(round(min(100.0, max(1.0, safe_pct))))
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
    role: ActuatorRole,
    prior_state: str,
    prior_pct: float | None,
    prior_preset: str | None,
    live_fan_state: State | None = None,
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
    raw_pct = finite_num(prior_pct)
    safe_pct = min(100.0, raw_pct) if raw_pct is not None and raw_pct > 0.0 else None
    clean_preset = opt_str(prior_preset)
    safe_preset = (
        match_option(live_fan_state, "preset_modes", clean_preset)
        if clean_preset is not None
        else None
    )
    return ActuatorCommand(
        actuator_id=actuator_id,
        role=role,
        turn_on=True,
        level_pct=safe_pct,
        preset_mode=safe_preset,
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
    ) -> _RestorePlan | None:
        prior_opt = opt_str(snap.primary_state)
        if prior_opt is None:
            return None
        primary = owner._hass.states.get(snap.primary_entity_id)
        resolved = match_option(primary, "options", prior_opt)
        if resolved is None:
            return None
        off_opt, _ = self.adapter._resolve_options(primary)
        is_on = resolved not in (off_opt, STATE_OFF)
        restored_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=is_on or extract_on,
            level_pct=None if is_on else 0.0,
            secondary_level_pct=secondary_pct,
            preset_mode=resolved if is_on else None,
            reason_key="restore_transient_snapshot",
        )
        dispatch_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=True,
            preset_mode=resolved,
            reason_key="restore_transient_snapshot",
        )
        return _RestorePlan(
            restored_cmd=restored_cmd,
            primary_convergence_cmd=dispatch_cmd,
            primary_payload=dispatch_cmd,
        )

    def prepare_standby(
        self,
        owner: RoomVentilationAdapter,
        *,
        baseline_preset: str,
        baseline_fan_pct: float | None,
    ) -> _StandbyPlan | None:
        preset = opt_str(baseline_preset)
        if preset is None:
            return None
        primary = owner._hass.states.get(owner.primary_entity_id)
        resolved = match_option(primary, "options", preset)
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
                level_pct=None if is_on else 0.0,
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
        return owner._create_channel_context(
            primary_expected=option,
            extract_expected=STATE_OFF if extract_off else STATE_ON,
        )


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
        # Normalize -0.0 so HA number.set_value never receives negative zero.
        restored_num_val += 0.0
        primary = owner._hass.states.get(snap.primary_entity_id)
        min_attr = attr_float(primary, "min")
        max_attr = attr_float(primary, "max")
        if min_attr is not None and max_attr is not None and max_attr > min_attr:
            restored_num_val = min(max_attr, max(min_attr, restored_num_val))
        min_v, max_v, _ = self.adapter._bounds(primary)
        if restored_num_val <= min_v:
            pct = 0.0
        elif restored_num_val >= max_v:
            pct = 100.0
        else:
            ratio = (restored_num_val - min_v) / (max_v - min_v)
            pct = min(100.0, max(0.0, round(ratio * 100.0, 1))) if math.isfinite(ratio) else 0.0
        restored_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=(pct > 0.0) or extract_on,
            level_pct=pct,
            secondary_level_pct=secondary_pct,
            reason_key="restore_transient_snapshot",
        )
        return _RestorePlan(
            restored_cmd=restored_cmd,
            primary_convergence_cmd=restored_cmd,
            primary_payload=restored_num_val,
        )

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
            else min(100.0, max(0.0, safe_fan_pct + 0.0))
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
            record_builder=lambda ext: _merge_standby_extract(standby_cmd, ext),
        )

    def create_dispatch_context(
        self,
        owner: RoomVentilationAdapter,
        command: ActuatorCommand,
        *,
        extract_off: bool,
    ) -> Context:
        del command
        return owner._create_channel_context(
            primary_expected=None,
            extract_expected=STATE_OFF if extract_off else STATE_ON,
        )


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
    ) -> _RestorePlan | None:
        if snap.primary_state not in (STATE_ON, STATE_OFF):
            return None
        primary_on = snap.primary_state == STATE_ON
        dispatch_cmd = _build_fan_restore_command(
            actuator_id=owner.actuator_id,
            role=owner.role,
            prior_state=snap.primary_state,
            prior_pct=snap.primary_percentage,
            prior_preset=snap.primary_preset,
            live_fan_state=owner._hass.states.get(snap.primary_entity_id),
        )
        restored_cmd = ActuatorCommand(
            actuator_id=owner.actuator_id,
            role=owner.role,
            turn_on=primary_on or extract_on,
            level_pct=dispatch_cmd.level_pct if primary_on else 0.0,
            secondary_level_pct=secondary_pct,
            preset_mode=dispatch_cmd.preset_mode if primary_on else None,
            reason_key="restore_transient_snapshot",
        )
        return _RestorePlan(
            restored_cmd=restored_cmd,
            primary_convergence_cmd=dispatch_cmd,
            primary_payload=dispatch_cmd,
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
            record_builder=lambda ext: _merge_standby_extract(primary_cmd, ext),
        )

    def create_dispatch_context(
        self,
        owner: RoomVentilationAdapter,
        command: ActuatorCommand,
        *,
        extract_off: bool,
    ) -> Context:
        primary_off = command_wants_off(command)
        return owner._create_channel_context(
            primary_expected=STATE_OFF if primary_off else STATE_ON,
            extract_expected=STATE_OFF if extract_off else STATE_ON,
        )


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
        self._driver: _PrimaryVentDriver
        if primary_entity_id.startswith("select."):
            self._driver = _SelectVentDriver(
                SelectActuatorAdapter(
                    hass,
                    entity_id=primary_entity_id,
                    off_option=preset_options[0] if preset_options else "inactive",
                    active_options=preset_options[1:],
                    meltem_inactive_semantics=True,
                    actuator_id=resolved_actuator_id,
                    role=role,
                    override_tracker=None,
                    write_guard=write_guard,
                )
            )
        elif primary_entity_id.startswith("number."):
            self._driver = _NumberVentDriver(
                NumberActuatorAdapter(
                    hass,
                    entity_id=primary_entity_id,
                    actuator_id=resolved_actuator_id,
                    role=role,
                    override_tracker=None,
                    write_guard=write_guard,
                )
            )
        else:
            self._driver = _FanVentDriver(
                FanActuatorAdapter(
                    hass,
                    entity_id=primary_entity_id,
                    actuator_id=resolved_actuator_id,
                    role=role,
                    override_tracker=None,
                    write_guard=write_guard,
                )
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
            raw_pct = finite_num(snap.extract_percentage)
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
        adapter._active_dispatch_context = ctx
        try:
            if optimistic_fan and isinstance(adapter, FanActuatorAdapter):
                return await adapter._async_dispatch_command(command, optimistic_features=True)
            return await adapter._async_dispatch_command(command)
        finally:
            adapter._active_dispatch_context = None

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
        sec_level = finite_num(command.secondary_level_pct)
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
            extract_cmd = _build_fan_restore_command(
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
                _format_dispatch_error(err),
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
            _build_fan_standby_command(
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
                _format_dispatch_error(err),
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
