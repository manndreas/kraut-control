"""Composite hardware adapters (AC Infinity UIS, Mode Guard, Room Ventilation, Switched Power)."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime
from typing import Any, Final

from homeassistant.const import (
    ATTR_ENTITY_ID,
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound

from ..engine.models import ActuatorCommand, PriorityTier
from ._helpers import finite_num, match_option
from .base import (
    DEFAULT_WRITE_GUARD,
    AdapterWriteResult,
    HardwareAdapter,
    UiCapabilityKind,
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


class ModeGuardedAdapter(HardwareAdapter):
    """Wrap any domain adapter with an external controller mode ``select.*`` conflict guard."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        control_adapter: HardwareAdapter,
        mode_select_entity_id: str | None,
        on_mode_option: str = "On",
        off_mode_option: str = "Off",
        auto_takeover_mode: bool = False,
        **kwargs: Any,
    ) -> None:
        self._control_adapter = control_adapter
        self._mode_entity_id = mode_select_entity_id
        self._on_mode_option = on_mode_option
        self._off_mode_option = off_mode_option
        self._auto_takeover_mode = auto_takeover_mode
        super().__init__(hass, **kwargs)
        # Share tracker after super().__init__() so inner writes emit echo windows cleanly.
        self._propagate_override_tracker(self._override_tracker)

    def _propagate_override_tracker(self, tracker: ManualOverrideTracker | None) -> None:
        """Share the parent override tracker with the wrapped control adapter."""
        self._override_tracker = tracker
        if isinstance(self._control_adapter, ModeGuardedAdapter):
            self._control_adapter._propagate_override_tracker(tracker)
        else:
            self._control_adapter._override_tracker = tracker

    @property
    def control_adapter(self) -> HardwareAdapter:
        """Return the inner domain control adapter."""
        return self._control_adapter

    @property
    def mode_entity_id(self) -> str | None:
        """Return the optional external controller mode select entity ID."""
        return self._mode_entity_id

    @property
    def auto_takeover_mode(self) -> bool:
        """Return True when autonomous external mode takeover is enabled."""
        return self._auto_takeover_mode

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        if self._mode_entity_id is not None:
            return (*self._control_adapter.watched_entity_ids, self._mode_entity_id)
        return self._control_adapter.watched_entity_ids

    def ui_capability_kind(self) -> UiCapabilityKind:
        return self._control_adapter.ui_capability_kind()

    def _read_preset_mode(self) -> str | None:
        return self._control_adapter._read_preset_mode()

    def has_controller_mode_conflict(self) -> bool:
        """Return True when the controller port is locked in an autonomous internal mode."""
        if self._mode_entity_id is None:
            return False
        mode_state = self._hass.states.get(self._mode_entity_id)
        if mode_state is None or mode_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        return mode_state.state.strip().lower() in UIS_CONFLICTING_MODES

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
            mode_state = self._hass.states.get(self._mode_entity_id)
            if (
                mode_state is not None
                and mode_state.state.strip().lower() == self._off_mode_option.lower()
            ):
                return False, 0.0, mode_state.last_changed
        return inner_on, inner_pct, inner_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        if self._mode_entity_id is not None:
            mode_state = self._hass.states.get(self._mode_entity_id)
            if mode_state is None or mode_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                return False
            level = finite_num(command.level_pct)
            want_off = not command.turn_on or (level is not None and level <= 0.0)
            expected_mode = self._off_mode_option if want_off else self._on_mode_option
            if mode_state.state.strip().lower() != expected_mode.lower():
                return False
        return self._control_adapter._is_already_converged(command)

    def sync_sibling_command(self, command: ActuatorCommand) -> None:
        super().sync_sibling_command(command)
        self._control_adapter.sync_sibling_command(command)

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        level = finite_num(command.level_pct)
        want_off = not command.turn_on or (level is not None and level <= 0.0)
        is_p0_cutoff = command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and want_off
        # Refuse to fight an autonomous controller loop unless takeover is enabled,
        # except for P0 life/flood safety cutoffs which always force shutdown.
        if (
            self.has_controller_mode_conflict()
            and not self._auto_takeover_mode
            and not is_p0_cutoff
        ):
            return AdapterWriteResult(
                dispatched=False,
                mode_conflict=True,
                reason="ac_infinity_autonomous_mode_conflict",
            )

        ctx = self._new_context()
        self._control_adapter._active_dispatch_context = ctx
        try:
            mode_state = (
                self._hass.states.get(self._mode_entity_id)
                if self._mode_entity_id is not None
                else None
            )
            if want_off:
                mode_err: Exception | None = None
                # Best-effort mode=Off before shutting down inner control: use a shorter inner
                # timeout so a hung select call raises TimeoutError and inner shutoff still runs.
                if self._mode_entity_id is not None:
                    off_opt = self._resolve_mode_option(mode_state, self._off_mode_option)
                    try:
                        async with asyncio.timeout(best_effort_step_timeout_seconds()):
                            await self._hass.services.async_call(
                                "select",
                                "select_option",
                                {ATTR_ENTITY_ID: self._mode_entity_id, "option": off_opt},
                                blocking=True,
                                context=ctx,
                            )
                    except (HomeAssistantError, TimeoutError, ServiceNotFound) as err:
                        mode_err = err
                res = await self._control_adapter._async_dispatch_command(command)
                if mode_err is not None:
                    _LOGGER.warning(
                        "Controller mode select off failed for %s (%s), but control command ran",
                        self._actuator_id,
                        mode_err,
                    )
                return res

            # Switch mode to On before writing speed so the controller applies the new level.
            if self._mode_entity_id is not None and (
                mode_state is None
                or mode_state.state.strip().lower() != self._on_mode_option.lower()
            ):
                on_opt = self._resolve_mode_option(mode_state, self._on_mode_option)
                await self._hass.services.async_call(
                    "select",
                    "select_option",
                    {ATTR_ENTITY_ID: self._mode_entity_id, "option": on_opt},
                    blocking=True,
                    context=ctx,
                )
            return await self._control_adapter._async_dispatch_command(command)
        finally:
            self._control_adapter._active_dispatch_context = None


class AcInfinityUisAdapter(ModeGuardedAdapter):
    """Composite adapter for AC Infinity UIS ports (``number`` 0-10 + ``select`` mode).

    Prevents control wars by checking whether the UIS port is still running an
    autonomous internal ``Auto`` / ``VPD`` / ``Schedule`` loop.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        speed_number_entity_id: str,
        mode_select_entity_id: str | None = None,
        on_mode_option: str = "On",
        off_mode_option: str = "Off",
        auto_takeover_mode: bool = False,
        min_dim_percent: float = 0.0,
        **kwargs: Any,
    ) -> None:
        clamped_dim = max(0.0, min(95.0, float(min_dim_percent)))
        self._speed_entity_id = speed_number_entity_id
        self._min_dim_percent = clamped_dim
        speed_adapter = NumberActuatorAdapter(
            hass,
            entity_id=speed_number_entity_id,
            actuator_id=kwargs.get("actuator_id", speed_number_entity_id),
            role=kwargs["role"],
            override_tracker=None,
            min_dim_percent=clamped_dim,
            default_max=10.0,
            integer_steps=True,
            write_guard=kwargs.get("write_guard", DEFAULT_WRITE_GUARD),
        )
        super().__init__(
            hass,
            control_adapter=speed_adapter,
            mode_select_entity_id=mode_select_entity_id,
            on_mode_option=on_mode_option,
            off_mode_option=off_mode_option,
            auto_takeover_mode=auto_takeover_mode,
            **kwargs,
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
        power_switch_entity_id: str,
        control_adapter: HardwareAdapter,
        **kwargs: Any,
    ) -> None:
        self._power_switch_entity_id = power_switch_entity_id
        self._control_adapter = control_adapter
        super().__init__(hass, **kwargs)
        # Share tracker after super().__init__() so inner_control emits echo windows without
        # double-registering its own convergence check (factory passes override_tracker=None).
        if isinstance(self._control_adapter, ModeGuardedAdapter):
            self._control_adapter._propagate_override_tracker(self._override_tracker)
        else:
            self._control_adapter._override_tracker = self._override_tracker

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
        return (self._power_switch_entity_id, *self._control_adapter.watched_entity_ids)

    @property
    def mode_entity_id(self) -> str | None:
        """Return the inner controller mode select entity ID when present."""
        return self._control_adapter.mode_entity_id

    @property
    def auto_takeover_mode(self) -> bool:
        """Delegate autonomous mode takeover status to the inner control adapter."""
        return self._control_adapter.auto_takeover_mode

    def ui_capability_kind(self) -> UiCapabilityKind:
        """Delegate UI capability classification to the inner control adapter."""
        return self._control_adapter.ui_capability_kind()

    def _read_preset_mode(self) -> str | None:
        return self._control_adapter._read_preset_mode()

    def has_controller_mode_conflict(self) -> bool:
        """Delegate external controller mode conflict detection to the inner control adapter."""
        return self._control_adapter.has_controller_mode_conflict()

    def sync_sibling_command(self, command: ActuatorCommand) -> None:
        super().sync_sibling_command(command)
        self._control_adapter.sync_sibling_command(command)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        sw_state = self._hass.states.get(self._power_switch_entity_id)
        if sw_state is None or sw_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        if sw_state.state != STATE_ON:
            return False, 0.0, sw_state.last_changed
        inner_on, inner_pct, inner_changed = self._control_adapter._read_hardware_state()
        if not inner_on and inner_pct is None and inner_changed is None:
            # Mains switch is energized while the inner controller is still booting/unavailable;
            # honestly report ON with unknown level rather than falsely reporting OFF.
            return True, None, sw_state.last_changed
        return inner_on, inner_pct, inner_changed or sw_state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        sw_state = self._hass.states.get(self._power_switch_entity_id)
        if sw_state is None or sw_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        level = finite_num(command.level_pct)
        want_off = not command.turn_on or (level is not None and level <= 0.0)
        # When off, relay state is authoritative; the unpowered device may cache old levels.
        if want_off:
            return sw_state.state != STATE_ON
        if sw_state.state != STATE_ON:
            return False
        return self._control_adapter._is_already_converged(command)

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        level = finite_num(command.level_pct)
        want_off = not command.turn_on or (level is not None and level <= 0.0)
        is_p0_cutoff = command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and want_off
        # Check inner controller mode conflict before toggling the mains relay (except P0 cutoffs).
        if (
            self._control_adapter.has_controller_mode_conflict()
            and not self._control_adapter.auto_takeover_mode
            and not is_p0_cutoff
        ):
            return AdapterWriteResult(
                dispatched=False,
                mode_conflict=True,
                reason="ac_infinity_autonomous_mode_conflict",
            )
        # Track expected on/off only on the relay; the inner control reports numeric/mode states
        # and may emit uncontextualized echoes when power-cycled, so suppress any state briefly.
        ctx = self._new_context(
            expected_state=STATE_OFF if want_off else STATE_ON,
            entity_ids=(self._power_switch_entity_id,),
        )
        if self._override_tracker is not None:
            self._override_tracker.register_echo_window(
                self._control_adapter.watched_entity_ids,
                expected_state=None,
            )
        self._control_adapter._active_dispatch_context = ctx
        try:
            if want_off:
                # Best-effort inner control off with a shorter inner timeout so a hung dimmer/UIS
                # call never triggers outer CancelledError and skips opening the mains relay.
                inner_err: Exception | None = None
                inner_on, inner_pct, _ = self._control_adapter._read_hardware_state()
                if inner_on or (inner_pct is not None and inner_pct > 0.0):
                    try:
                        async with asyncio.timeout(best_effort_step_timeout_seconds()):
                            await self._control_adapter._async_dispatch_command(command)
                    except (HomeAssistantError, TimeoutError, ServiceNotFound) as err:
                        inner_err = err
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
                        inner_err,
                        self._power_switch_entity_id,
                    )
                return AdapterWriteResult(dispatched=True)

            sw_state = self._hass.states.get(self._power_switch_entity_id)
            if sw_state is None or sw_state.state != STATE_ON:
                await self._hass.services.async_call(
                    "switch",
                    SERVICE_TURN_ON,
                    {ATTR_ENTITY_ID: self._power_switch_entity_id},
                    blocking=True,
                    context=ctx,
                )
            return await self._control_adapter._async_dispatch_command(command)
        finally:
            self._control_adapter._active_dispatch_context = None
