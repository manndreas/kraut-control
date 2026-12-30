"""Composite hardware adapters (AC Infinity UIS, Mode Guard, Room Ventilation, Switched Power)."""

from __future__ import annotations

import asyncio
import logging
import time
import unicodedata
from collections.abc import Callable, Iterable
from datetime import datetime
from typing import Final

from homeassistant.const import (
    ATTR_ENTITY_ID,
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
    STATE_OFF,
    STATE_ON,
)
from homeassistant.core import Context, HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound

from ..coercion import clamp_finite_float, ensure_utc, opt_str
from ..engine.models import ActuatorCommand, ActuatorRole, PriorityTier
from ..entity_state import live_state
from ._helpers import command_wants_off, match_option
from .base import (
    DEFAULT_WRITE_GUARD,
    AdapterWriteResult,
    HardwareAdapter,
    UiCapabilityKind,
    WriteGuardConfig,
    best_effort_step_timeout_seconds,
)
from .entities import NumberActuatorAdapter
from .override import ManualOverrideTracker
from .room_ventilation import RoomVentilationAdapter, RoomVentilationSnapshot

__all__ = [
    "UIS_CONFLICTING_MODES",
    "AcInfinityUisAdapter",
    "ModeGuardedAdapter",
    "RoomVentilationAdapter",
    "RoomVentilationSnapshot",
    "SwitchedPowerAdapter",
]

_LOGGER = logging.getLogger(__name__)

UIS_CONFLICTING_MODES: Final[frozenset[str]] = frozenset(
    {
        "auto",
        "vpd",
        "timer to on",
        "timer to off",
        "cycle",
        "schedule",
    }
)


def _normalize_mode_token(value: str) -> str:
    """Normalize a controller mode string for Unicode case-insensitive comparison."""
    return unicodedata.normalize("NFC", value.strip()).casefold()


def _dedupe_entity_ids(entity_ids: Iterable[str]) -> tuple[str, ...]:
    """Return stripped, non-empty entity IDs deduplicated in first-seen order."""
    seen: set[str] = set()
    unique: list[str] = []
    for raw in entity_ids:
        cleaned = opt_str(raw)
        if cleaned is None:
            continue
        key = cleaned.lower()
        if key not in seen:
            seen.add(key)
            unique.append(cleaned)
    return tuple(unique)


def _format_error(err: Exception) -> str:
    """Format an exception cleanly without empty parentheses on message-less ``TimeoutError``."""
    return str(err) or type(err).__name__


def _latest_timestamp(first: datetime | None, second: datetime) -> datetime:
    """Return the more recent of ``first`` and ``second``, comparing safely in UTC."""
    if first is None:
        return second
    return first if ensure_utc(first) >= ensure_utc(second) else second


def _propagate_override_tracker(
    adapter: HardwareAdapter,
    tracker: ManualOverrideTracker | None,
) -> None:
    """Share the parent override tracker across arbitrarily nested composite adapters."""
    adapter._override_tracker = tracker
    if isinstance(adapter, (ModeGuardedAdapter, SwitchedPowerAdapter)):
        _propagate_override_tracker(adapter._control_adapter, tracker)


async def _dispatch_inner(
    parent: HardwareAdapter,
    inner: HardwareAdapter,
    command: ActuatorCommand,
    *,
    ctx: Context | None = None,
) -> AdapterWriteResult:
    """Delegate dispatch to ``inner`` while sharing the parent's context and dispatch hook."""
    prev_ctx = inner._active_dispatch_context
    prev_in_dispatch = inner._in_dispatch
    prev_hook = inner._pending_before_dispatch
    effective_ctx = ctx if ctx is not None else parent._active_dispatch_context
    inner._active_dispatch_context = effective_ctx
    inner._in_dispatch = parent._in_dispatch
    inner._pending_before_dispatch = parent._pending_before_dispatch
    try:
        return await inner._async_dispatch_command(command)
    finally:
        # Preserve lazy context allocation and hook consumption when outer skipped its own step.
        if parent._active_dispatch_context is None and parent._in_dispatch:
            parent._active_dispatch_context = inner._active_dispatch_context
        parent._pending_before_dispatch = inner._pending_before_dispatch
        inner._active_dispatch_context = prev_ctx
        inner._in_dispatch = prev_in_dispatch
        inner._pending_before_dispatch = prev_hook


def _finalize_composite_result(
    *,
    control_adapter: HardwareAdapter,
    command: ActuatorCommand,
    outer_dispatched: bool,
    inner_result: AdapterWriteResult,
) -> AdapterWriteResult:
    """Promote ``dispatched=True`` when an outer step ran and inner converged; sync command state."""
    result = inner_result
    # Outer service calls (relay on / mode switch) must count as dispatched even when the inner
    # adapter converges without a write so base.py stamps write timing and clears emergency holds.
    if (
        outer_dispatched
        and not inner_result.dispatched
        and inner_result.coalesced
        and not (
            inner_result.failed
            or inner_result.mode_conflict
            or inner_result.skipped_manual_hold
            or inner_result.skipped_excluded
        )
    ):
        result = AdapterWriteResult(dispatched=True)
    if result.dispatched or (result.coalesced and not result.failed):
        control_adapter.sync_sibling_command(command)
    return result


class ModeGuardedAdapter(HardwareAdapter):
    """Wrap any domain adapter with an external controller mode ``select.*`` conflict guard."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        actuator_id: str,
        role: ActuatorRole,
        control_adapter: HardwareAdapter,
        mode_select_entity_id: str | None,
        on_mode_option: str = "On",
        off_mode_option: str = "Off",
        override_tracker: ManualOverrideTracker | None = None,
        power_sensor_entity_id: str | None = None,
        power_sensor_shared: bool = False,
        display_name: str | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        clean_mode = opt_str(mode_select_entity_id)
        inner_watched = {eid.lower() for eid in control_adapter.watched_entity_ids}
        self._control_adapter = control_adapter
        # Ignore a self-referencing mode entity to prevent conflicting double-dispatch writes.
        self._mode_entity_id = (
            clean_mode
            if clean_mode is not None and clean_mode.lower() not in inner_watched
            else None
        )
        self._on_mode_option = opt_str(on_mode_option) or "On"
        self._off_mode_option = opt_str(off_mode_option) or "Off"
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
        # Share tracker after super().__init__() so inner writes emit echo windows cleanly.
        _propagate_override_tracker(self, self._override_tracker)

    @property
    def control_adapter(self) -> HardwareAdapter:
        """Return the inner domain control adapter."""
        return self._control_adapter

    @property
    def mode_entity_id(self) -> str | None:
        """Return the optional external controller mode select entity ID."""
        return (
            self._mode_entity_id
            if self._mode_entity_id is not None
            else self._control_adapter.mode_entity_id
        )

    @property
    def off_mode_option(self) -> str:
        """Return the configured off-mode option for the active mode select entity."""
        if self._mode_entity_id is not None:
            return self._off_mode_option
        inner_off = getattr(self._control_adapter, "off_mode_option", None)
        return inner_off if isinstance(inner_off, str) else self._off_mode_option

    @property
    def power_switch_entity_id(self) -> str | None:
        """Delegate upstream mains power switch identity to the inner control adapter."""
        return self._control_adapter.power_switch_entity_id

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        if self._mode_entity_id is not None:
            return _dedupe_entity_ids(
                (*self._control_adapter.watched_entity_ids, self._mode_entity_id)
            )
        return _dedupe_entity_ids(self._control_adapter.watched_entity_ids)

    def ui_capability_kind(self) -> UiCapabilityKind:
        return self._control_adapter.ui_capability_kind()

    @staticmethod
    def _mode_matches(mode_state: State, preferred: str) -> bool:
        return _normalize_mode_token(mode_state.state) == _normalize_mode_token(preferred)

    def _read_preset_mode(self) -> str | None:
        if self._mode_entity_id is not None:
            mode_state = live_state(self._hass, self._mode_entity_id)
            if mode_state is not None and self._mode_matches(mode_state, self._off_mode_option):
                return None
        return self._control_adapter._read_preset_mode()

    def has_controller_mode_conflict(self) -> bool:
        """Return True when the controller port is locked in an autonomous internal mode."""
        if self._mode_entity_id is not None:
            mode_state = live_state(self._hass, self._mode_entity_id)
            if (
                mode_state is not None
                and _normalize_mode_token(mode_state.state) in UIS_CONFLICTING_MODES
            ):
                return True
        return self._control_adapter.has_controller_mode_conflict()

    def _resolve_mode_option(self, mode_state: State | None, preferred: str) -> str:
        """Match ``preferred`` case-insensitively against the entity's live ``options`` list."""
        return match_option(mode_state, "options", preferred) or preferred

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        inner_on, inner_pct, inner_changed = self._control_adapter._read_hardware_state()
        if not inner_on and inner_pct is None and inner_changed is None:
            return False, None, None
        # Controllers retain their last numeric setpoint even when mode is Off,
        # so mode=Off overrides the inner reading as 0% output.
        if self._mode_entity_id is not None:
            mode_state = live_state(self._hass, self._mode_entity_id)
            if mode_state is not None:
                if self._mode_matches(mode_state, self._off_mode_option):
                    return False, 0.0, mode_state.last_changed
                return (
                    inner_on,
                    inner_pct,
                    _latest_timestamp(inner_changed, mode_state.last_changed),
                )
        return inner_on, inner_pct, inner_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        if self._mode_entity_id is not None:
            mode_state = live_state(self._hass, self._mode_entity_id)
            if mode_state is None:
                return False
            expected_mode = (
                self._off_mode_option if command_wants_off(command) else self._on_mode_option
            )
            if not self._mode_matches(mode_state, expected_mode):
                return False
        return self._control_adapter._is_already_converged(command)

    def sync_sibling_command(self, command: ActuatorCommand) -> None:
        super().sync_sibling_command(command)
        self._control_adapter.sync_sibling_command(command)

    async def _async_dispatch_off(
        self,
        command: ActuatorCommand,
        mode_state: State | None,
    ) -> AdapterWriteResult:
        mode_dispatched = False
        mode_err: Exception | None = None
        ctx: Context | None = None
        # Best-effort mode=Off before shutting down inner control: use a shorter inner
        # timeout so a hung select call raises TimeoutError and inner shutoff still runs.
        if self._mode_entity_id is not None:
            off_opt = self._resolve_mode_option(mode_state, self._off_mode_option)
            ctx = self._new_context(
                expected_state=off_opt,
                entity_ids=(self._mode_entity_id,),
            )
            try:
                async with asyncio.timeout(best_effort_step_timeout_seconds()):
                    await self._hass.services.async_call(
                        "select",
                        "select_option",
                        {ATTR_ENTITY_ID: self._mode_entity_id, "option": off_opt},
                        blocking=True,
                        context=ctx,
                    )
                mode_dispatched = True
            except (HomeAssistantError, TimeoutError, ServiceNotFound) as err:
                mode_err = err
        res = await _dispatch_inner(self, self._control_adapter, command, ctx=ctx)
        if mode_err is not None:
            if not res.dispatched and not res.coalesced:
                # Neither mode-select off nor inner control shutoff took effect; surface the fault.
                raise mode_err
            _LOGGER.warning(
                "Controller mode select off failed for %s (%s), but control command ran",
                self._actuator_id,
                _format_error(mode_err),
            )
        return _finalize_composite_result(
            control_adapter=self._control_adapter,
            command=command,
            outer_dispatched=mode_dispatched,
            inner_result=res,
        )

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        want_off = command_wants_off(command)
        is_p0_cutoff = command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and want_off
        # Refuse to fight an autonomous controller loop,
        # except for P0 life/flood safety cutoffs which always force shutdown.
        if self.has_controller_mode_conflict() and not is_p0_cutoff:
            return AdapterWriteResult(
                dispatched=False,
                mode_conflict=True,
                reason="ac_infinity_autonomous_mode_conflict",
            )

        mode_state = (
            self._hass.states.get(self._mode_entity_id)
            if self._mode_entity_id is not None
            else None
        )
        if want_off:
            return await self._async_dispatch_off(command, mode_state)

        mode_dispatched = False
        ctx: Context | None = None
        live_mode = live_state(self._hass, self._mode_entity_id)
        # Switch mode to On before writing speed so the controller applies the new level.
        if self._mode_entity_id is not None and (
            live_mode is None or not self._mode_matches(live_mode, self._on_mode_option)
        ):
            on_opt = self._resolve_mode_option(mode_state, self._on_mode_option)
            ctx = self._new_context(
                expected_state=on_opt,
                entity_ids=(self._mode_entity_id,),
            )
            await self._hass.services.async_call(
                "select",
                "select_option",
                {ATTR_ENTITY_ID: self._mode_entity_id, "option": on_opt},
                blocking=True,
                context=ctx,
            )
            mode_dispatched = True
        res = await _dispatch_inner(self, self._control_adapter, command, ctx=ctx)
        return _finalize_composite_result(
            control_adapter=self._control_adapter,
            command=command,
            outer_dispatched=mode_dispatched,
            inner_result=res,
        )


class AcInfinityUisAdapter(ModeGuardedAdapter):
    """Composite adapter for AC Infinity UIS ports (``number`` 0-10 + ``select`` mode).

    Prevents control wars by checking whether the UIS port is still running an
    autonomous internal ``Auto`` / ``VPD`` / ``Schedule`` loop.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        role: ActuatorRole,
        speed_number_entity_id: str,
        actuator_id: str | None = None,
        mode_select_entity_id: str | None = None,
        on_mode_option: str = "On",
        off_mode_option: str = "Off",
        min_dim_percent: float = 0.0,
        override_tracker: ManualOverrideTracker | None = None,
        power_sensor_entity_id: str | None = None,
        power_sensor_shared: bool = False,
        display_name: str | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        clean_speed_id = opt_str(speed_number_entity_id)
        if clean_speed_id is None:
            msg = "speed_number_entity_id must be a non-empty entity ID"
            raise ValueError(msg)
        resolved_actuator_id = opt_str(actuator_id) or clean_speed_id
        clamped_dim = clamp_finite_float(min_dim_percent, minimum=0.0, maximum=95.0)
        speed_adapter = NumberActuatorAdapter(
            hass,
            entity_id=clean_speed_id,
            actuator_id=resolved_actuator_id,
            role=role,
            override_tracker=None,
            min_dim_percent=clamped_dim,
            default_max=10.0,
            integer_steps=True,
            write_guard=write_guard,
            monotonic_fn=monotonic_fn,
        )
        super().__init__(
            hass,
            actuator_id=resolved_actuator_id,
            role=role,
            control_adapter=speed_adapter,
            mode_select_entity_id=mode_select_entity_id,
            on_mode_option=on_mode_option,
            off_mode_option=off_mode_option,
            override_tracker=override_tracker,
            power_sensor_entity_id=power_sensor_entity_id,
            power_sensor_shared=power_sensor_shared,
            display_name=display_name,
            write_guard=write_guard,
            monotonic_fn=monotonic_fn,
        )


class SwitchedPowerAdapter(HardwareAdapter):
    """Composite adapter pairing an upstream mains power ``switch.*`` with a control adapter.

    Turning off (or commanding ``0%``) powers down the upstream relay completely after
    best-effort inner control shutoff, preventing standby draw or faint LED glow during
    flowering dark periods. Turning on energizes the relay first and then applies the
    control command.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        actuator_id: str,
        role: ActuatorRole,
        power_switch_entity_id: str,
        control_adapter: HardwareAdapter,
        override_tracker: ManualOverrideTracker | None = None,
        power_sensor_entity_id: str | None = None,
        power_sensor_shared: bool = False,
        display_name: str | None = None,
        write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        clean_switch_id = opt_str(power_switch_entity_id)
        if clean_switch_id is None:
            msg = "power_switch_entity_id must be a non-empty entity ID"
            raise ValueError(msg)
        self._power_switch_entity_id = clean_switch_id
        self._control_adapter = control_adapter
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
        # Share tracker after super().__init__() so inner_control emits echo windows without
        # double-registering its own convergence check (factory passes override_tracker=None).
        _propagate_override_tracker(self, self._override_tracker)

    @property
    def control_adapter(self) -> HardwareAdapter:
        """Return the inner control adapter paired with the mains power switch."""
        return self._control_adapter

    @property
    def power_switch_entity_id(self) -> str:
        """Return the upstream mains power switch entity ID."""
        return self._power_switch_entity_id

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return _dedupe_entity_ids(
            (self._power_switch_entity_id, *self._control_adapter.watched_entity_ids)
        )

    def unavailable_entity_ids(self) -> tuple[str, ...]:
        """Suppress expected downstream offline states while the upstream smart plug is cleanly OFF."""
        sw_state = live_state(self._hass, self._power_switch_entity_id)
        if sw_state is not None and sw_state.state != STATE_ON:
            return ()
        return super().unavailable_entity_ids()

    @property
    def mode_entity_id(self) -> str | None:
        """Return the inner controller mode select entity ID when present."""
        return self._control_adapter.mode_entity_id

    def ui_capability_kind(self) -> UiCapabilityKind:
        """Delegate UI capability classification to the inner control adapter."""
        return self._control_adapter.ui_capability_kind()

    def _read_preset_mode(self) -> str | None:
        sw_state = live_state(self._hass, self._power_switch_entity_id)
        if sw_state is None or sw_state.state != STATE_ON:
            return None
        return self._control_adapter._read_preset_mode()

    def has_controller_mode_conflict(self) -> bool:
        """Delegate external controller mode conflict detection to the inner control adapter."""
        return self._control_adapter.has_controller_mode_conflict()

    def sync_sibling_command(self, command: ActuatorCommand) -> None:
        super().sync_sibling_command(command)
        self._control_adapter.sync_sibling_command(command)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        sw_state = live_state(self._hass, self._power_switch_entity_id)
        if sw_state is None:
            inner_on, inner_pct, inner_changed = self._control_adapter._read_hardware_state()
            if inner_on:
                return True, inner_pct, inner_changed
            return False, None, None
        if sw_state.state != STATE_ON:
            return False, 0.0, sw_state.last_changed
        inner_on, inner_pct, inner_changed = self._control_adapter._read_hardware_state()
        if not inner_on and inner_pct is None and inner_changed is None:
            # Mains switch is energized while the inner controller is still booting/unavailable;
            # honestly report ON with unknown level rather than falsely reporting OFF.
            return True, None, sw_state.last_changed
        return inner_on, inner_pct, _latest_timestamp(inner_changed, sw_state.last_changed)

    def _inner_watched_entity_ids(self) -> tuple[str, ...]:
        """Return downstream control watched entity IDs excluding the upstream relay switch."""
        relay_key = self._power_switch_entity_id.lower()
        return tuple(
            eid for eid in self._control_adapter.watched_entity_ids if eid.lower() != relay_key
        )

    def _mode_entity_requires_off(self) -> bool:
        """Return True when an inner mode select entity is live and not in its off option."""
        mode_eid = self.mode_entity_id
        if mode_eid is None:
            return False
        mode_state = live_state(self._hass, mode_eid)
        if mode_state is None:
            return False
        off_option = getattr(self._control_adapter, "off_mode_option", "Off")
        resolved_off = off_option if isinstance(off_option, str) else "Off"
        return not ModeGuardedAdapter._mode_matches(mode_state, resolved_off)

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        sw_state = live_state(self._hass, self._power_switch_entity_id)
        if sw_state is None:
            return False
        # When off, relay state is authoritative for routine ticks; for P0 cutoffs also require
        # any live downstream controller (e.g. separately powered UIS hub) to converge to OFF.
        if command_wants_off(command):
            if sw_state.state == STATE_ON:
                return False
            if command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY:
                inner_eids = self._inner_watched_entity_ids()
                if inner_eids and all(live_state(self._hass, eid) is None for eid in inner_eids):
                    return True
                return self._control_adapter._is_already_converged(command)
            return True
        if sw_state.state != STATE_ON:
            return False
        return self._control_adapter._is_already_converged(command)

    def _register_inner_power_echo_window(self) -> None:
        """Suppress uncontextualized power-cycle echoes on downstream entities without masking relay."""
        if self._override_tracker is None:
            return
        self._override_tracker.register_echo_window(
            self._inner_watched_entity_ids(),
            expected_state=None,
        )

    async def _async_dispatch_off(self, command: ActuatorCommand) -> AdapterWriteResult:
        ctx = self._new_context(
            expected_state=STATE_OFF,
            entity_ids=(self._power_switch_entity_id,),
        )
        # Best-effort inner control off with a shorter inner timeout so a hung dimmer/UIS
        # call never triggers outer CancelledError and skips opening the mains relay.
        inner_err: Exception | None = None
        inner_on, inner_pct, _ = self._control_adapter._read_hardware_state()
        should_dispatch_inner = (
            inner_on
            or (inner_pct is not None and inner_pct > 0.0)
            or command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
            or self._control_adapter.has_controller_mode_conflict()
            or self._mode_entity_requires_off()
        )
        if should_dispatch_inner:
            try:
                async with asyncio.timeout(best_effort_step_timeout_seconds()):
                    await _dispatch_inner(self, self._control_adapter, command, ctx=ctx)
            except (HomeAssistantError, TimeoutError, ServiceNotFound) as err:
                inner_err = err
        # Refresh downstream echo window right before opening the relay so power-down transients
        # cannot latch false manual holds (even if the inner adapter registered a narrower state).
        self._register_inner_power_echo_window()
        await self._hass.services.async_call(
            "switch",
            SERVICE_TURN_OFF,
            {ATTR_ENTITY_ID: self._power_switch_entity_id},
            blocking=True,
            context=ctx,
        )
        if inner_err is not None:
            _LOGGER.warning(
                "Inner control off call failed for %s (%s), but power relay %s was turned off",
                self._actuator_id,
                _format_error(inner_err),
                self._power_switch_entity_id,
            )
        self._control_adapter.sync_sibling_command(command)
        return AdapterWriteResult(dispatched=True)

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        want_off = command_wants_off(command)
        is_p0_cutoff = command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and want_off
        # Check inner controller mode conflict before toggling the mains relay (except P0 cutoffs).
        if self._control_adapter.has_controller_mode_conflict() and not is_p0_cutoff:
            return AdapterWriteResult(
                dispatched=False,
                mode_conflict=True,
                reason="ac_infinity_autonomous_mode_conflict",
            )
        if want_off:
            return await self._async_dispatch_off(command)

        relay_dispatched = False
        ctx: Context | None = None
        live_sw = live_state(self._hass, self._power_switch_entity_id)
        if live_sw is None or live_sw.state != STATE_ON:
            ctx = self._new_context(
                expected_state=STATE_ON,
                entity_ids=(self._power_switch_entity_id,),
            )
            self._register_inner_power_echo_window()
            await self._hass.services.async_call(
                "switch",
                SERVICE_TURN_ON,
                {ATTR_ENTITY_ID: self._power_switch_entity_id},
                blocking=True,
                context=ctx,
            )
            relay_dispatched = True
        res = await _dispatch_inner(self, self._control_adapter, command, ctx=ctx)
        return _finalize_composite_result(
            control_adapter=self._control_adapter,
            command=command,
            outer_dispatched=relay_dispatched,
            inner_result=res,
        )
