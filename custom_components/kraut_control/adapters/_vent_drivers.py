"""Primary-entity strategy drivers for ``RoomVentilationAdapter`` (select, number, and fan)."""

from __future__ import annotations

import math
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING

from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import Context, HomeAssistant, State

from ..coercion import opt_str, strict_finite_float
from ..const import DEFAULT_STANDBY_BASELINE_FAN_PCT
from ..engine.models import ActuatorCommand, ActuatorRole
from ._helpers import attr_float, command_wants_off, match_option, supported_features
from .base import HardwareAdapter, WriteGuardConfig
from .entities import FanActuatorAdapter, NumberActuatorAdapter, SelectActuatorAdapter

if TYPE_CHECKING:
    from .room_ventilation import RoomVentilationAdapter, RoomVentilationSnapshot


@dataclass(frozen=True, slots=True)
class RestorePlan:
    """Validated primary restore payload and resulting convergence commands."""

    restored_cmd: ActuatorCommand
    primary_convergence_cmd: ActuatorCommand
    primary_payload: float | ActuatorCommand
    optimistic_fan: bool = False


@dataclass(frozen=True, slots=True)
class StandbyPlan:
    """Validated primary standby command plus extract-fan baseline level."""

    primary_cmd: ActuatorCommand
    extract_fan_pct: float | None
    record_builder: Callable[[ActuatorCommand | None], ActuatorCommand]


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


def build_fan_standby_command(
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
    safe_pct = strict_finite_float(baseline_fan_pct)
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


def build_fan_restore_command(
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
    raw_pct = strict_finite_float(prior_pct)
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


class PrimaryVentDriver(ABC):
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
    ) -> RestorePlan | None:
        """Validate ``snap`` and build the restore plan, or ``None`` if invalid."""

    @abstractmethod
    def prepare_standby(
        self,
        owner: RoomVentilationAdapter,
        *,
        baseline_preset: str,
        baseline_fan_pct: float | None,
    ) -> StandbyPlan | None:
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


class SelectVentDriver(PrimaryVentDriver):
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
    ) -> RestorePlan | None:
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
        return RestorePlan(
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
    ) -> StandbyPlan | None:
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

        return StandbyPlan(
            primary_cmd=primary_cmd,
            extract_fan_pct=strict_finite_float(baseline_fan_pct),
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


class NumberVentDriver(PrimaryVentDriver):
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
    ) -> RestorePlan | None:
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
        return RestorePlan(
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
    ) -> StandbyPlan:
        del baseline_preset
        safe_fan_pct = strict_finite_float(baseline_fan_pct)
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
        return StandbyPlan(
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


class FanVentDriver(PrimaryVentDriver):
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
    ) -> RestorePlan | None:
        if snap.primary_state not in (STATE_ON, STATE_OFF):
            return None
        primary_on = snap.primary_state == STATE_ON
        dispatch_cmd = build_fan_restore_command(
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
        return RestorePlan(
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
    ) -> StandbyPlan:
        safe_pct = strict_finite_float(baseline_fan_pct)
        primary_cmd = build_fan_standby_command(
            owner._hass,
            owner.primary_entity_id,
            actuator_id=owner.actuator_id,
            role=owner.role,
            baseline_preset=baseline_preset,
            baseline_fan_pct=safe_pct,
        )
        return StandbyPlan(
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


def build_primary_vent_driver(
    hass: HomeAssistant,
    *,
    primary_entity_id: str,
    actuator_id: str,
    role: ActuatorRole,
    preset_options: tuple[str, ...],
    write_guard: WriteGuardConfig,
) -> PrimaryVentDriver:
    """Instantiate the domain-appropriate primary ventilation strategy driver."""
    if primary_entity_id.startswith("select."):
        return SelectVentDriver(
            SelectActuatorAdapter(
                hass,
                entity_id=primary_entity_id,
                off_option=preset_options[0] if preset_options else "inactive",
                active_options=preset_options[1:],
                meltem_inactive_semantics=True,
                actuator_id=actuator_id,
                role=role,
                override_tracker=None,
                write_guard=write_guard,
            )
        )
    if primary_entity_id.startswith("number."):
        return NumberVentDriver(
            NumberActuatorAdapter(
                hass,
                entity_id=primary_entity_id,
                actuator_id=actuator_id,
                role=role,
                override_tracker=None,
                write_guard=write_guard,
            )
        )
    return FanVentDriver(
        FanActuatorAdapter(
            hass,
            entity_id=primary_entity_id,
            actuator_id=actuator_id,
            role=role,
            override_tracker=None,
            write_guard=write_guard,
        )
    )
