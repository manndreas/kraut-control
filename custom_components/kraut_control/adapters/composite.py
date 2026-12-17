"""Composite hardware adapters (AC Infinity UIS, Room Ventilation, and Switched Dimmer)."""

from __future__ import annotations

import asyncio
import logging
import math
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from homeassistant.components.fan import FanEntityFeature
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

from ..const import (
    DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
)
from ..engine.models import ActuatorCommand, PriorityTier, StandbyReleasePolicy
from .base import AdapterWriteResult, HardwareAdapter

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


class AcInfinityUisAdapter(HardwareAdapter):
    """Composite adapter for AC Infinity UIS ports (``number`` 0-10 + ``select`` mode + power).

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
        self._speed_entity_id = speed_number_entity_id
        self._mode_entity_id = mode_select_entity_id
        self._on_mode_option = on_mode_option
        self._off_mode_option = off_mode_option
        self._auto_takeover_mode = auto_takeover_mode
        self._min_dim_percent = max(0.0, min(95.0, float(min_dim_percent)))
        super().__init__(hass, **kwargs)

    @property
    def mode_entity_id(self) -> str | None:
        """Return the optional external UIS controller mode select entity ID."""
        return self._mode_entity_id

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        if self._mode_entity_id is not None:
            return (self._speed_entity_id, self._mode_entity_id)
        return (self._speed_entity_id,)

    def has_controller_mode_conflict(self) -> bool:
        """Return True when the UIS port is locked in an autonomous internal mode."""
        if self._mode_entity_id is None:
            return False
        mode_state = self._hass.states.get(self._mode_entity_id)
        if mode_state is None or mode_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        return mode_state.state.strip().lower() in UIS_CONFLICTING_MODES

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        speed_state = self._hass.states.get(self._speed_entity_id)
        if speed_state is None or speed_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None

        try:
            raw_level = float(speed_state.state)
        except ValueError:
            return False, None, None
        if not math.isfinite(raw_level):
            return False, None, None

        max_level = max(1.0, _attr_float(speed_state, "max", 10.0))
        pct = round(min(100.0, max(0.0, (raw_level / max_level) * 100.0)), 1)

        if self._mode_entity_id is not None:
            mode_state = self._hass.states.get(self._mode_entity_id)
            if (
                mode_state is not None
                and mode_state.state.strip().lower() == self._off_mode_option.lower()
            ):
                return False, 0.0, mode_state.last_changed

        return pct > 0.0, pct, speed_state.last_changed

    def _resolve_mode_option(self, mode_state: State | None, preferred: str) -> str:
        if mode_state is not None:
            raw_opts = mode_state.attributes.get("options")
            if isinstance(raw_opts, (list, tuple)):
                wanted = preferred.strip().lower()
                for opt in raw_opts:
                    if str(opt).strip().lower() == wanted:
                        return str(opt)
        return preferred

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        for entity_id in self.watched_entity_ids:
            st = self._hass.states.get(entity_id)
            if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                return False

        speed_state = self._hass.states.get(self._speed_entity_id)
        assert speed_state is not None
        try:
            raw_level = float(speed_state.state)
        except ValueError:
            return False
        if not math.isfinite(raw_level):
            return False

        min_level = max(0.0, _attr_float(speed_state, "min", 0.0))
        max_level = max(1.0, _attr_float(speed_state, "max", 10.0))
        mode_state = (
            self._hass.states.get(self._mode_entity_id)
            if self._mode_entity_id is not None
            else None
        )

        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
            mode_ok = mode_state is None or (
                mode_state.state.strip().lower() == self._off_mode_option.lower()
            )
            return mode_ok and round(raw_level) == round(min_level)

        raw_pct = 100.0 if command.level_pct is None else min(100.0, max(1.0, command.level_pct))
        pct = max(self._min_dim_percent, raw_pct)
        step_level = max(1, min(round(max_level), round((pct / 100.0) * max_level)))
        mode_ok = mode_state is None or (
            mode_state.state.strip().lower() == self._on_mode_option.lower()
        )
        return mode_ok and round(raw_level) == step_level

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        is_p0_cutoff = (
            command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not command.turn_on
        )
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

        speed_state = self._hass.states.get(self._speed_entity_id)
        min_level = max(0.0, _attr_float(speed_state, "min", 0.0))
        max_level = max(1.0, _attr_float(speed_state, "max", 10.0))

        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
            ctx = self._new_context()
            if self._mode_entity_id is not None:
                mode_state = self._hass.states.get(self._mode_entity_id)
                off_opt = self._resolve_mode_option(mode_state, self._off_mode_option)
                await self._hass.services.async_call(
                    "select",
                    "select_option",
                    {ATTR_ENTITY_ID: self._mode_entity_id, "option": off_opt},
                    blocking=True,
                    context=ctx,
                )
            await self._hass.services.async_call(
                "number",
                "set_value",
                {ATTR_ENTITY_ID: self._speed_entity_id, "value": round(min_level)},
                blocking=True,
                context=ctx,
            )
            return AdapterWriteResult(dispatched=True)

        raw_pct = 100.0 if command.level_pct is None else min(100.0, max(1.0, command.level_pct))
        pct = max(self._min_dim_percent, raw_pct)
        step_level = max(1, min(round(max_level), round((pct / 100.0) * max_level)))
        ctx = self._new_context()

        if self._mode_entity_id is not None:
            mode_state = self._hass.states.get(self._mode_entity_id)
            if mode_state is None or (
                mode_state.state.strip().lower() != self._on_mode_option.lower()
            ):
                on_opt = self._resolve_mode_option(mode_state, self._on_mode_option)
                await self._hass.services.async_call(
                    "select",
                    "select_option",
                    {ATTR_ENTITY_ID: self._mode_entity_id, "option": on_opt},
                    blocking=True,
                    context=ctx,
                )

        await self._hass.services.async_call(
            "number",
            "set_value",
            {ATTR_ENTITY_ID: self._speed_entity_id, "value": step_level},
            blocking=True,
            context=ctx,
        )
        return AdapterWriteResult(dispatched=True)


class RoomVentilationAdapter(HardwareAdapter):
    """Composite Lung-Room ventilation adapter (Meltem preset ``select`` or HRV ``fan`` pair).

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
        self._preset_options = preset_options
        self._transient_snapshot: RoomVentilationSnapshot | None = None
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

    @property
    def has_transient_snapshot(self) -> bool:
        """Return True if a short-term pre-override snapshot is currently stored."""
        return self._transient_snapshot is not None

    def clear_transient_snapshot(self) -> None:
        """Discard any stored transient snapshot (e.g. after a manual user takeover)."""
        self._transient_snapshot = None

    def capture_transient_snapshot(self) -> RoomVentilationSnapshot | None:
        """Capture current room ventilation state before applying a temporary override."""
        primary = self._hass.states.get(self._primary_entity_id)
        if primary is None or primary.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return None

        extract = (
            self._hass.states.get(self._extract_entity_id)
            if self._extract_entity_id is not None
            else None
        )
        raw_p_pct = _finite_num(primary.attributes.get("percentage"))
        raw_e_pct = (
            _finite_num(extract.attributes.get("percentage")) if extract is not None else None
        )
        raw_preset = primary.attributes.get("preset_mode")

        snap = RoomVentilationSnapshot(
            primary_entity_id=self._primary_entity_id,
            primary_state=primary.state,
            primary_percentage=raw_p_pct,
            primary_preset=str(raw_preset) if isinstance(raw_preset, str) else None,
            extract_entity_id=self._extract_entity_id,
            extract_state=(
                extract.state
                if extract is not None and extract.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE)
                else None
            ),
            extract_percentage=raw_e_pct,
        )
        self._transient_snapshot = snap
        return snap

    async def async_restore_transient_snapshot(self) -> bool:
        """Restore the previously captured transient room ventilation state and clear it."""
        snap = self._transient_snapshot
        if snap is None:
            return False
        ctx = self._new_context()

        try:
            async with asyncio.timeout(DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS):
                if snap.primary_entity_id.startswith("select."):
                    await self._hass.services.async_call(
                        "select",
                        "select_option",
                        {ATTR_ENTITY_ID: snap.primary_entity_id, "option": snap.primary_state},
                        blocking=True,
                        context=ctx,
                    )
                    primary = self._hass.states.get(snap.primary_entity_id)
                    off_opt, _ = self._resolve_select_options(primary)
                    is_on = snap.primary_state not in (off_opt, STATE_OFF)
                    self._last_applied_command = ActuatorCommand(
                        actuator_id=self._actuator_id,
                        role=self._role,
                        turn_on=is_on,
                        preset_mode=snap.primary_state if is_on else None,
                        reason_key="restore_transient_snapshot",
                    )
                elif snap.primary_entity_id.startswith("number."):
                    try:
                        restored_val = float(snap.primary_state)
                    except ValueError:
                        return False
                    if not math.isfinite(restored_val):
                        return False
                    await self._hass.services.async_call(
                        "number",
                        "set_value",
                        {ATTR_ENTITY_ID: snap.primary_entity_id, "value": restored_val},
                        blocking=True,
                        context=ctx,
                    )
                    if snap.extract_entity_id is not None and snap.extract_state is not None:
                        await self._async_restore_single_fan(
                            snap.extract_entity_id,
                            snap.extract_state,
                            snap.extract_percentage,
                            None,
                            ctx=ctx,
                        )
                    primary = self._hass.states.get(snap.primary_entity_id)
                    min_v, max_v, _ = _number_bounds(primary)
                    pct = min(
                        100.0,
                        max(0.0, round(((restored_val - min_v) / (max_v - min_v)) * 100.0, 1)),
                    )
                    self._last_applied_command = ActuatorCommand(
                        actuator_id=self._actuator_id,
                        role=self._role,
                        turn_on=pct > 0.0,
                        level_pct=pct,
                        reason_key="restore_transient_snapshot",
                    )
                else:
                    await self._async_restore_single_fan(
                        snap.primary_entity_id,
                        snap.primary_state,
                        snap.primary_percentage,
                        snap.primary_preset,
                        ctx=ctx,
                    )
                    if snap.extract_entity_id is not None and snap.extract_state is not None:
                        await self._async_restore_single_fan(
                            snap.extract_entity_id,
                            snap.extract_state,
                            snap.extract_percentage,
                            None,
                            ctx=ctx,
                        )
                    is_on = snap.primary_state == STATE_ON
                    self._last_applied_command = ActuatorCommand(
                        actuator_id=self._actuator_id,
                        role=self._role,
                        turn_on=is_on,
                        level_pct=snap.primary_percentage if is_on else 0.0,
                        preset_mode=snap.primary_preset if is_on else None,
                        reason_key="restore_transient_snapshot",
                    )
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

        self._last_dispatch_failed = False
        self._transient_snapshot = None
        return True

    async def async_apply_standby(
        self,
        policy: StandbyReleasePolicy,
        *,
        baseline_preset: str = DEFAULT_STANDBY_BASELINE_PRESET,
        baseline_fan_pct: float | None = None,
    ) -> bool:
        """Execute ADR-2 standby behavior when no active growbox claims the lung room."""
        if policy is StandbyReleasePolicy.RELEASE_ONLY:
            if self._transient_snapshot is not None:
                return await self.async_restore_transient_snapshot()
            return False

        self._transient_snapshot = None
        ctx = self._new_context()
        try:
            async with asyncio.timeout(DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS):
                if self._primary_entity_id.startswith("select."):
                    primary = self._hass.states.get(self._primary_entity_id)
                    resolved = _match_option(primary, "options", baseline_preset)
                    if resolved is None:
                        return False
                    await self._hass.services.async_call(
                        "select",
                        "select_option",
                        {ATTR_ENTITY_ID: self._primary_entity_id, "option": resolved},
                        blocking=True,
                        context=ctx,
                    )
                    off_opt, _ = self._resolve_select_options(primary)
                    is_on = resolved not in (off_opt, STATE_OFF)
                    self._last_applied_command = ActuatorCommand(
                        actuator_id=self._actuator_id,
                        role=self._role,
                        turn_on=is_on,
                        preset_mode=resolved if is_on else None,
                        reason_key="standby_baseline",
                    )
                    self._last_dispatch_failed = False
                    return True

                if self._primary_entity_id.startswith("number."):
                    primary = self._hass.states.get(self._primary_entity_id)
                    pct = (
                        DEFAULT_STANDBY_BASELINE_FAN_PCT
                        if baseline_fan_pct is None
                        else min(100.0, max(0.0, baseline_fan_pct))
                    )
                    target_val = _compute_number_value(primary, pct)
                    await self._hass.services.async_call(
                        "number",
                        "set_value",
                        {ATTR_ENTITY_ID: self._primary_entity_id, "value": target_val},
                        blocking=True,
                        context=ctx,
                    )
                    if self._extract_entity_id is not None:
                        await self._async_apply_standby_fan(
                            self._extract_entity_id,
                            baseline_preset=baseline_preset,
                            baseline_fan_pct=baseline_fan_pct,
                            ctx=ctx,
                        )
                    self._last_applied_command = ActuatorCommand(
                        actuator_id=self._actuator_id,
                        role=self._role,
                        turn_on=pct > 0.0,
                        level_pct=pct,
                        reason_key="standby_baseline",
                    )
                    self._last_dispatch_failed = False
                    return True

                applied_cmd: ActuatorCommand | None = None
                for fan_id in self.watched_entity_ids:
                    cmd = await self._async_apply_standby_fan(
                        fan_id,
                        baseline_preset=baseline_preset,
                        baseline_fan_pct=baseline_fan_pct,
                        ctx=ctx,
                    )
                    if fan_id == self._primary_entity_id:
                        applied_cmd = cmd
                if applied_cmd is not None:
                    self._last_applied_command = applied_cmd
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
        self._last_dispatch_failed = False
        return True

    async def _async_apply_standby_fan(
        self,
        fan_id: str,
        *,
        baseline_preset: str,
        baseline_fan_pct: float | None,
        ctx: Any,
    ) -> ActuatorCommand:
        fan_state = self._hass.states.get(fan_id)
        features = int(fan_state.attributes.get("supported_features", 0)) if fan_state else 0
        resolved_preset = (
            _match_option(fan_state, "preset_modes", baseline_preset)
            if (features & FanEntityFeature.PRESET_MODE) and baseline_preset
            else None
        )
        if resolved_preset is not None:
            await self._hass.services.async_call(
                "fan",
                "set_preset_mode",
                {ATTR_ENTITY_ID: fan_id, "preset_mode": resolved_preset},
                blocking=True,
                context=ctx,
            )
            return ActuatorCommand(
                actuator_id=self._actuator_id,
                role=self._role,
                turn_on=True,
                preset_mode=resolved_preset,
                reason_key="standby_baseline",
            )
        if baseline_fan_pct is not None and (features & FanEntityFeature.SET_SPEED):
            if baseline_fan_pct <= 0.0:
                await self._hass.services.async_call(
                    "fan",
                    SERVICE_TURN_OFF,
                    {ATTR_ENTITY_ID: fan_id},
                    blocking=True,
                    context=ctx,
                )
                return ActuatorCommand(
                    actuator_id=self._actuator_id,
                    role=self._role,
                    turn_on=False,
                    level_pct=0.0,
                    reason_key="standby_baseline",
                )
            clamped_pct = float(round(min(100.0, max(1.0, baseline_fan_pct))))
            await self._hass.services.async_call(
                "fan",
                "set_percentage",
                {
                    ATTR_ENTITY_ID: fan_id,
                    "percentage": int(clamped_pct),
                },
                blocking=True,
                context=ctx,
            )
            return ActuatorCommand(
                actuator_id=self._actuator_id,
                role=self._role,
                turn_on=True,
                level_pct=clamped_pct,
                reason_key="standby_baseline",
            )
        await self._hass.services.async_call(
            "fan",
            SERVICE_TURN_ON,
            {ATTR_ENTITY_ID: fan_id},
            blocking=True,
            context=ctx,
        )
        return ActuatorCommand(
            actuator_id=self._actuator_id,
            role=self._role,
            turn_on=True,
            reason_key="standby_baseline",
        )

    def _resolve_select_options(self, primary: State | None) -> tuple[str, tuple[str, ...]]:
        default_off = self._preset_options[0] if self._preset_options else "inactive"
        default_active = self._preset_options[1:]
        if primary is not None:
            raw_opts = primary.attributes.get("options")
            if isinstance(raw_opts, (list, tuple)) and len(raw_opts) >= 2:
                opts = [str(o) for o in raw_opts]
                if default_off in opts:
                    active = tuple(o for o in default_active if o in opts) or tuple(
                        o for o in opts if o != default_off
                    )
                    return default_off, active
                return opts[0], tuple(opts[1:])
        return default_off, default_active

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        primary = self._hass.states.get(self._primary_entity_id)
        if primary is None or primary.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None

        if self._primary_entity_id.startswith("select."):
            off_opt, active = self._resolve_select_options(primary)
            if primary.state in (off_opt, STATE_OFF):
                if primary.state == off_opt and off_opt.strip().lower() == "inactive":
                    return False, None, primary.last_changed
                return False, 0.0, primary.last_changed
            if primary.state in active and active:
                idx = active.index(primary.state) + 1
                return True, round((idx / len(active)) * 100.0, 1), primary.last_changed
            return True, 100.0, primary.last_changed

        if self._primary_entity_id.startswith("number."):
            try:
                raw_val = float(primary.state)
            except ValueError:
                return False, None, None
            if not math.isfinite(raw_val):
                return False, None, None
            min_v, max_v, _ = _number_bounds(primary)
            pct = min(100.0, max(0.0, round(((raw_val - min_v) / (max_v - min_v)) * 100.0, 1)))
            return pct > 0.0, pct, primary.last_changed

        is_on = primary.state == STATE_ON
        raw_pct = _finite_num(primary.attributes.get("percentage"))
        pct = raw_pct if raw_pct is not None else (100.0 if is_on else 0.0)
        return is_on, pct, primary.last_changed

    def _select_target_option(self, primary: State | None, command: ActuatorCommand) -> str:
        off_opt, active = self._resolve_select_options(primary)
        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
            if (
                command.reason_key == "arbiter_throttle_for_humidification"
                and off_opt.strip().lower() == "inactive"
                and active
            ):
                return active[0]
            return off_opt
        if command.preset_mode is not None:
            return command.preset_mode
        if command.level_pct is not None and active:
            scaled = min(1.0, max(0.01, command.level_pct / 100.0))
            idx = min(len(active) - 1, math.ceil(scaled * len(active)) - 1)
            return active[idx]
        return active[0] if active else STATE_ON

    def _is_fan_converged(
        self,
        fan_state: State,
        command: ActuatorCommand,
        *,
        level_override: float | None = None,
    ) -> bool:
        eff_level = level_override if level_override is not None else command.level_pct
        if not command.turn_on or (eff_level is not None and eff_level <= 0.0):
            return fan_state.state != STATE_ON
        if fan_state.state != STATE_ON:
            return False
        features = int(fan_state.attributes.get("supported_features", 0))
        if command.preset_mode is not None and (features & FanEntityFeature.PRESET_MODE):
            return str(fan_state.attributes.get("preset_mode")) == command.preset_mode
        if eff_level is not None and (features & FanEntityFeature.SET_SPEED):
            raw_pct = _finite_num(fan_state.attributes.get("percentage"))
            target_pct = round(min(100.0, max(1.0, eff_level)))
            step = _finite_num(fan_state.attributes.get("percentage_step"))
            deadband = self._write_guard.level_deadband_pct
            if step is not None and step > 0.0:
                deadband = max(deadband, step / 2.0)
            return raw_pct is not None and abs(raw_pct - target_pct) <= deadband
        return True

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        states: list[State] = []
        for entity_id in self.watched_entity_ids:
            st = self._hass.states.get(entity_id)
            if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                return False
            states.append(st)
        primary = states[0]
        extract_level = (
            command.secondary_level_pct
            if command.secondary_level_pct is not None
            else command.level_pct
        )
        if self._primary_entity_id.startswith("select."):
            return primary.state == self._select_target_option(primary, command)
        if self._primary_entity_id.startswith("number."):
            try:
                raw_val = float(primary.state)
            except ValueError:
                return False
            if not math.isfinite(raw_val):
                return False
            _, _, step = _number_bounds(primary)
            eff_pct = (
                0.0
                if (
                    not command.turn_on
                    or (command.level_pct is not None and command.level_pct <= 0.0)
                )
                else (100.0 if command.level_pct is None else command.level_pct)
            )
            target_val = _compute_number_value(primary, eff_pct)
            num_ok = abs(raw_val - target_val) <= max(step * 0.5, 1e-6)
            return num_ok and all(
                self._is_fan_converged(st, command, level_override=extract_level)
                for st in states[1:]
            )
        return self._is_fan_converged(primary, command) and all(
            self._is_fan_converged(st, command, level_override=extract_level) for st in states[1:]
        )

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        if self._primary_entity_id.startswith("select."):
            primary = self._hass.states.get(self._primary_entity_id)
            option = self._select_target_option(primary, command)
            ctx = self._new_context(expected_state=option)

            await self._hass.services.async_call(
                "select",
                "select_option",
                {ATTR_ENTITY_ID: self._primary_entity_id, "option": option},
                blocking=True,
                context=ctx,
            )
            return AdapterWriteResult(dispatched=True)

        if self._primary_entity_id.startswith("number."):
            primary = self._hass.states.get(self._primary_entity_id)
            eff_pct = (
                0.0
                if (
                    not command.turn_on
                    or (command.level_pct is not None and command.level_pct <= 0.0)
                )
                else (100.0 if command.level_pct is None else command.level_pct)
            )
            target_val = _compute_number_value(primary, eff_pct)
            ctx = self._new_context()
            await self._hass.services.async_call(
                "number",
                "set_value",
                {ATTR_ENTITY_ID: self._primary_entity_id, "value": target_val},
                blocking=True,
                context=ctx,
            )
            if self._extract_entity_id is not None:
                await self._async_drive_fan(
                    self._extract_entity_id,
                    command,
                    ctx=ctx,
                    level_override=command.secondary_level_pct,
                )
            return AdapterWriteResult(dispatched=True)

        primary_off = not command.turn_on or (
            command.level_pct is not None and command.level_pct <= 0.0
        )
        extract_level = (
            command.secondary_level_pct
            if command.secondary_level_pct is not None
            else command.level_pct
        )
        extract_off = not command.turn_on or (extract_level is not None and extract_level <= 0.0)
        expected_state: str | None
        if self._extract_entity_id is not None and primary_off != extract_off:
            expected_state = None
        else:
            expected_state = STATE_OFF if primary_off else STATE_ON
        ctx = self._new_context(expected_state=expected_state)
        await self._async_drive_fan(self._primary_entity_id, command, ctx=ctx)
        if self._extract_entity_id is not None:
            await self._async_drive_fan(
                self._extract_entity_id,
                command,
                ctx=ctx,
                level_override=command.secondary_level_pct,
            )
        return AdapterWriteResult(dispatched=True)

    async def _async_drive_fan(
        self,
        fan_id: str,
        command: ActuatorCommand,
        *,
        ctx: Any,
        level_override: float | None = None,
    ) -> None:
        eff_level = level_override if level_override is not None else command.level_pct
        if not command.turn_on or (eff_level is not None and eff_level <= 0.0):
            await self._hass.services.async_call(
                "fan",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: fan_id},
                blocking=True,
                context=ctx,
            )
            return

        state = self._hass.states.get(fan_id)
        features = int(state.attributes.get("supported_features", 0)) if state else 0
        if command.preset_mode is not None and (features & FanEntityFeature.PRESET_MODE):
            await self._hass.services.async_call(
                "fan",
                "set_preset_mode",
                {ATTR_ENTITY_ID: fan_id, "preset_mode": command.preset_mode},
                blocking=True,
                context=ctx,
            )
        elif eff_level is not None and (features & FanEntityFeature.SET_SPEED):
            await self._hass.services.async_call(
                "fan",
                "set_percentage",
                {
                    ATTR_ENTITY_ID: fan_id,
                    "percentage": round(min(100.0, max(1.0, eff_level))),
                },
                blocking=True,
                context=ctx,
            )
        else:
            await self._hass.services.async_call(
                "fan",
                SERVICE_TURN_ON,
                {ATTR_ENTITY_ID: fan_id},
                blocking=True,
                context=ctx,
            )

    async def _async_restore_single_fan(
        self,
        fan_id: str,
        prior_state: str,
        prior_pct: float | None,
        prior_preset: str | None,
        *,
        ctx: Any,
    ) -> None:
        if prior_state == STATE_OFF:
            await self._hass.services.async_call(
                "fan",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: fan_id},
                blocking=True,
                context=ctx,
            )
            return

        state = self._hass.states.get(fan_id)
        features = int(state.attributes.get("supported_features", 0)) if state else 0
        has_attrs = state is not None and "supported_features" in state.attributes
        can_preset = not has_attrs or bool(features & FanEntityFeature.PRESET_MODE)
        can_speed = not has_attrs or bool(features & FanEntityFeature.SET_SPEED)

        if prior_preset is not None and can_preset:
            await self._hass.services.async_call(
                "fan",
                "set_preset_mode",
                {ATTR_ENTITY_ID: fan_id, "preset_mode": prior_preset},
                blocking=True,
                context=ctx,
            )
        elif prior_pct is not None and prior_pct > 0.0 and can_speed:
            await self._hass.services.async_call(
                "fan",
                "set_percentage",
                {ATTR_ENTITY_ID: fan_id, "percentage": round(prior_pct)},
                blocking=True,
                context=ctx,
            )
        else:
            await self._hass.services.async_call(
                "fan",
                SERVICE_TURN_ON,
                {ATTR_ENTITY_ID: fan_id},
                blocking=True,
                context=ctx,
            )


def _finite_num(raw: Any) -> float | None:
    if isinstance(raw, (int, float)) and not isinstance(raw, bool) and math.isfinite(raw):
        return float(raw)
    return None


def _match_option(state: State | None, attr_key: str, desired: str) -> str | None:
    """Resolve ``desired`` case-insensitively against a state's option list when present."""
    if state is None:
        return desired
    raw_opts = state.attributes.get(attr_key)
    if not isinstance(raw_opts, (list, tuple)) or not raw_opts:
        return desired
    wanted = desired.strip().lower()
    for opt in raw_opts:
        if str(opt).strip().lower() == wanted:
            return str(opt)
    return None


def _attr_float(state: State | None, key: str, default: float) -> float:
    if state is None:
        return default
    val = _finite_num(state.attributes.get(key))
    return val if val is not None else default


def _number_bounds(state: State | None) -> tuple[float, float, float]:
    if state is None:
        return 0.0, 100.0, 1.0
    min_v = _attr_float(state, "min", 0.0)
    max_v = _attr_float(state, "max", 100.0)
    step = _attr_float(state, "step", 1.0)
    return min_v, max(min_v + 1e-6, max_v), max(1e-6, step)


def _compute_number_value(state: State | None, pct: float) -> float:
    min_v, max_v, step = _number_bounds(state)
    clamped_pct = min(100.0, max(0.0, pct))
    if clamped_pct <= 0.0:
        return min_v
    raw_target = min_v + (clamped_pct / 100.0) * (max_v - min_v)
    steps = round((raw_target - min_v) / step)
    return min(max_v, max(min_v, round(min_v + steps * step, 4)))


class SwitchedDimmerAdapter(HardwareAdapter):
    """Composite adapter pairing a mains power ``switch.*`` with a dimmable ``light``/``number``/``select``.

    Solves the common 0-10V / PWM LED driver quirk where dimming to 0% leaves
    standby draw or faint LED glow during flowering dark periods: turning off
    powers down the relay completely, while turning on energizes the relay first
    and then applies the dimmer level.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        power_switch_entity_id: str,
        dimmer_adapter: HardwareAdapter,
        **kwargs: Any,
    ) -> None:
        self._power_switch_entity_id = power_switch_entity_id
        self._dimmer_adapter = dimmer_adapter
        super().__init__(hass, **kwargs)
        self._dimmer_adapter._override_tracker = self._override_tracker

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._power_switch_entity_id, *self._dimmer_adapter.watched_entity_ids)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        sw_state = self._hass.states.get(self._power_switch_entity_id)
        if sw_state is None or sw_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        if sw_state.state != STATE_ON:
            return False, 0.0, sw_state.last_changed
        dim_on, dim_pct, dim_changed = self._dimmer_adapter._read_hardware_state()
        return dim_on, dim_pct, dim_changed or sw_state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        sw_state = self._hass.states.get(self._power_switch_entity_id)
        if sw_state is None or sw_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        want_off = not command.turn_on or (
            command.level_pct is not None and command.level_pct <= 0.0
        )
        if want_off:
            return sw_state.state != STATE_ON
        if sw_state.state != STATE_ON:
            return False
        return self._dimmer_adapter._is_already_converged(command)

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        want_off = not command.turn_on or (
            command.level_pct is not None and command.level_pct <= 0.0
        )
        if want_off:
            dim_err: Exception | None = None
            dim_on, dim_pct, _ = self._dimmer_adapter._read_hardware_state()
            if dim_on or (dim_pct is not None and dim_pct > 0.0):
                try:
                    await self._dimmer_adapter._async_dispatch_command(command)
                except (HomeAssistantError, TimeoutError, ServiceNotFound) as err:
                    dim_err = err
            await self._hass.services.async_call(
                "switch",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: self._power_switch_entity_id},
                blocking=True,
                context=self._new_context(expected_state=STATE_OFF),
            )
            if dim_err is not None:
                _LOGGER.warning(
                    "Dimmer off call failed for %s (%s), but power relay %s was turned off",
                    self._actuator_id,
                    dim_err,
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
                context=self._new_context(expected_state=STATE_ON),
            )
        return await self._dimmer_adapter._async_dispatch_command(command)
