"""Adapter state, target, capability, and role formatting helpers for actuator widgets."""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Final

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant, State

from ...activity_log import ROLE_ICONS
from ...adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    HardwareAdapter,
    SwitchedPowerAdapter,
)
from ...coercion import opt_float, opt_str, strict_finite_float
from ...engine import ActuatorCommand, ActuatorRole
from ...entity_state import is_missing_or_unavailable, live_state
from ...i18n import format_percent, format_unit, t_or
from ..schemas import ActuatorControlState

__all__ = [
    "_clamp_pct",
    "_first_watched_entity_id",
    "_format_active_level_label",
    "_format_active_target_label",
    "_format_actual_state",
    "_format_composite_vent_target",
    "_format_target_hint",
    "_format_target_state",
    "_format_uis_step_label",
    "_is_adapter_unavailable",
    "_is_climate_dry_actual",
    "_live_hvac_mode",
    "_read_number_channel_pct",
    "_read_vent_channel_pct",
    "_resolve_climate_display_role",
    "_resolve_control_state",
    "_resolve_display_role",
    "_resolve_reason_label",
    "_resolve_target_capability",
    "_role_display",
    "_round_non_negative_float",
    "_uis_speed_entity_id",
]

_CLIMATE_DRY_MODE: Final = "dry"
_MOISTURE_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER}
)
_THERMAL_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.HEATER, ActuatorRole.COOLER}
)


def _clamp_pct(value: object) -> float | None:
    """Return finite percentage clamped to ``[0.0, 100.0]`` without ``-0.0``, else ``None``."""
    parsed = strict_finite_float(value)
    if parsed is None:
        return None
    return min(100.0, max(0.0, parsed)) + 0.0


def _round_non_negative_float(value: object, ndigits: int) -> float | None:
    """Round a finite non-negative number to ``ndigits`` decimals (no ``-0.0``), else ``None``."""
    parsed = strict_finite_float(value)
    if parsed is None or parsed < 0.0:
        return None
    return round(parsed, ndigits) + 0.0


def _first_watched_entity_id(adapter: HardwareAdapter) -> str | None:
    """Return the first normalized lowercase entity ID in ``adapter.watched_entity_ids``."""
    for raw_eid in adapter.watched_entity_ids:
        if (eid := opt_str(raw_eid)) is not None:
            return eid.lower()
    return None


def _uis_speed_entity_id(adapter: HardwareAdapter) -> str | None:
    """Return the underlying UIS speed ``number.*`` entity ID for direct or switched UIS adapters."""
    uis_adapter: AcInfinityUisAdapter | None = None
    if isinstance(adapter, AcInfinityUisAdapter):
        uis_adapter = adapter
    elif isinstance(adapter, SwitchedPowerAdapter) and isinstance(
        adapter.control_adapter, AcInfinityUisAdapter
    ):
        uis_adapter = adapter.control_adapter
    if uis_adapter is None:
        return None
    # Read from the inner NumberActuatorAdapter so role-prefixed actuator_ids still resolve in HA.
    return _first_watched_entity_id(uis_adapter.control_adapter)


def _live_hvac_mode(hass: HomeAssistant, adapter: ClimateActuatorAdapter) -> str | None:
    """Return the normalized lowercase live HVAC mode for a ``ClimateActuatorAdapter``."""
    entity_id = _first_watched_entity_id(adapter)
    if entity_id is None:
        return None
    st = live_state(hass, entity_id)
    if st is None:
        return None
    mode = opt_str(st.state)
    return mode.lower() if mode is not None else None


def _read_number_channel_pct(state: State) -> tuple[bool, float | None]:
    """Normalize a ``number.*`` ventilation channel state into ``(is_on, level_pct)``."""
    val = opt_float(state.state)
    if val is None:
        return False, None
    raw_min = strict_finite_float(state.attributes.get("min"))
    raw_max = strict_finite_float(state.attributes.get("max"))
    min_v = raw_min if raw_min is not None else 0.0
    max_v = raw_max if raw_max is not None else 100.0
    if max_v < min_v:
        min_v, max_v = 0.0, 100.0
    span = max_v - min_v
    if not math.isfinite(span) or span <= 0.0:
        return False, None
    ratio = (val - min_v) / span
    if not math.isfinite(ratio):
        return False, None
    # Clamp ratio to [0, 1] before scaling so extreme finite ratios never overflow round().
    pct = round(min(1.0, max(0.0, ratio)) * 100.0, 1) + 0.0
    return pct > 0.0, pct


def _read_vent_channel_pct(hass: HomeAssistant, entity_id: str) -> tuple[bool, float | None]:
    """Read ``(is_on, level_pct)`` for a single ventilation supply/extract entity."""
    clean_eid = opt_str(entity_id)
    if clean_eid is None:
        return False, None
    lowered = clean_eid.lower()
    st = live_state(hass, lowered)
    if st is None:
        return False, None
    if lowered.startswith("number."):
        return _read_number_channel_pct(st)
    if st.state != STATE_ON:
        return False, 0.0
    clamped_pct = _clamp_pct(st.attributes.get("percentage"))
    if clamped_pct is not None:
        return True, round(clamped_pct, 1) + 0.0
    return True, None


def _format_uis_step_label(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    clamped_pct: float,
    labels: Mapping[str, str],
) -> str | None:
    """Format AC Infinity UIS 0-10 step readout when the underlying ``number.*`` is live."""
    uis_speed_eid = _uis_speed_entity_id(adapter)
    if uis_speed_eid is None:
        return None
    st = live_state(hass, uis_speed_eid)
    if st is None:
        return None
    # AC Infinity UIS uses 0-10 discrete steps; prefer the raw entity step over pct / 10.
    parsed_step = opt_float(st.state)
    raw_step = (
        round(max(0.0, parsed_step)) if parsed_step is not None else round(clamped_pct / 10.0)
    )
    return labels["state_step"].format(step=raw_step, pct=round(clamped_pct))


def _is_climate_dry_actual(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    preset_mode: str | None = None,
) -> bool:
    """Return True when a dry-capable ``ClimateActuatorAdapter`` is currently in dry mode."""
    if not isinstance(adapter, ClimateActuatorAdapter) or not adapter.supports_dry:
        return False
    norm_preset = opt_str(preset_mode)
    if norm_preset is not None and norm_preset.lower() == _CLIMATE_DRY_MODE:
        return True
    return _live_hvac_mode(hass, adapter) == _CLIMATE_DRY_MODE


def _format_active_level_label(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    capability: str,
    safe_level: float | None,
    labels: Mapping[str, str],
    lang: str,
) -> str:
    """Format an active (ON) actuator reading according to its UI capability."""
    if capability == "binary" or safe_level is None:
        return labels["state_on"]
    if capability == "temperature":
        return format_unit(safe_level + 0.0, "°C", lang)
    clamped_pct = min(100.0, max(0.0, safe_level)) + 0.0
    if capability == "humidity":
        return labels.get("state_rh", "{pct}% RH").format(pct=round(clamped_pct))
    if (
        uis_label := _format_uis_step_label(hass, adapter, clamped_pct=clamped_pct, labels=labels)
    ) is not None:
        return uis_label
    return format_percent(round(clamped_pct), lang, decimals=0)


def _format_actual_state(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    is_on: bool,
    level_pct: float | None,
    is_unavailable: bool,
    labels: Mapping[str, str],
    lang: str = "en",
    capability: str | None = None,
) -> str:
    if is_unavailable:
        return labels["state_unavailable"]
    cap = (
        capability
        if capability is not None
        else ("binary" if _is_climate_dry_actual(hass, adapter) else adapter.ui_capability_kind())
    )
    safe_level = strict_finite_float(level_pct)
    # Engine models shading engagement as on=closed / off=open.
    if adapter.role is ActuatorRole.SHADING_COVER:
        base = labels["state_closed"] if is_on else labels["state_open"]
        if cap == "variable" and is_on and safe_level is not None:
            clamped_pct = min(100.0, max(0.0, safe_level)) + 0.0
            return f"{base} ({format_percent(round(clamped_pct), lang, decimals=0)})"
        return base
    if not is_on:
        return labels["state_off"]
    return _format_active_level_label(
        hass,
        adapter,
        capability=cap,
        safe_level=safe_level,
        labels=labels,
        lang=lang,
    )


def _resolve_target_capability(
    cmd: ActuatorCommand,
    *,
    role: ActuatorRole,
    capability: str,
) -> str:
    """Resolve effective target capability (climate dry/moisture commands never format RH% as °C)."""
    if capability != "temperature":
        return capability
    clean_preset = opt_str(cmd.preset_mode)
    if (
        cmd.role in _MOISTURE_ROLES
        or role in _MOISTURE_ROLES
        or (clean_preset is not None and clean_preset.lower() == _CLIMATE_DRY_MODE)
    ):
        # Climate entities in dry mode operate as on/off dehumidifiers; never format RH% as °C.
        return "binary"
    return capability


def _format_active_target_label(
    cmd: ActuatorCommand,
    *,
    capability: str,
    safe_level: float | None,
    labels: Mapping[str, str],
    lang: str,
) -> str:
    """Format an active (``turn_on=True``) non-cover target label according to capability."""
    if capability == "binary":
        return labels["state_on"]
    if capability == "humidity":
        if safe_level is None:
            return labels["state_on"]
        clamped_pct = min(100.0, max(0.0, safe_level)) + 0.0
        return labels.get("state_rh", "{pct}% RH").format(pct=round(clamped_pct))
    if capability == "temperature":
        if safe_level is None:
            return labels["state_on"]
        return format_unit(safe_level + 0.0, "°C", lang)
    if (clean_preset := opt_str(cmd.preset_mode)) is not None:
        return clean_preset
    if safe_level is not None:
        clamped_pct = min(100.0, max(0.0, safe_level)) + 0.0
        return format_percent(round(clamped_pct), lang, decimals=0)
    return labels["state_on"]


def _format_target_state(
    cmd: ActuatorCommand | None,
    *,
    role: ActuatorRole,
    labels: Mapping[str, str],
    lang: str = "en",
    capability: str = "variable",
) -> str:
    if cmd is None:
        return "—"
    safe_level = strict_finite_float(cmd.level_pct)
    if role is ActuatorRole.SHADING_COVER:
        if cmd.turn_on and capability == "variable" and safe_level is not None:
            clamped_pct = min(100.0, max(0.0, safe_level)) + 0.0
            return (
                f"{labels['state_closed']} ({format_percent(round(clamped_pct), lang, decimals=0)})"
            )
        return labels["state_closed"] if cmd.turn_on else labels["state_open"]
    if not cmd.turn_on:
        return labels["state_off"]
    effective_cap = _resolve_target_capability(cmd, role=role, capability=capability)
    return _format_active_target_label(
        cmd,
        capability=effective_cap,
        safe_level=safe_level,
        labels=labels,
        lang=lang,
    )


def _format_target_hint(
    cmd: ActuatorCommand | None,
    *,
    adapter_role: ActuatorRole,
    base_capability: str,
    labels: Mapping[str, str],
) -> str | None:
    """Surface the engine's RH target alongside ``On`` for binary (de)humidifiers."""
    if cmd is None or not cmd.turn_on or cmd.role not in _MOISTURE_ROLES:
        return None
    if _resolve_target_capability(cmd, role=adapter_role, capability=base_capability) != "binary":
        return None
    safe_rh = _clamp_pct(cmd.level_pct)
    if safe_rh is None:
        return None
    return labels.get("state_target_rh", "(Target {pct}% RH)").format(pct=round(safe_rh))


def _is_adapter_unavailable(hass: HomeAssistant, adapter: HardwareAdapter) -> bool:
    unavail_fn = getattr(adapter, "unavailable_entity_ids", None)
    if callable(unavail_fn):
        return bool(unavail_fn())
    for raw_eid in adapter.watched_entity_ids:
        eid = opt_str(raw_eid)
        if eid is None:
            continue
        if is_missing_or_unavailable(hass, eid.lower()):
            return True
    return False


def _format_composite_vent_target(
    target_supply_pct: float,
    target_extract_pct: float,
    labels: Mapping[str, str],
    *,
    lang: str = "en",
) -> str:
    """Format composite supply/extract ventilation target (symmetric or negative-pressure)."""
    supply_val = _clamp_pct(target_supply_pct)
    extract_val = _clamp_pct(target_extract_pct)
    if supply_val is None or extract_val is None:
        return "—"
    supply_pct = round(supply_val)
    extract_pct = round(extract_val)
    if supply_pct != extract_pct:
        return labels.get("vent_in_out", "In {supply}% · Out {extract}%").format(
            supply=supply_pct,
            extract=extract_pct,
        )
    return format_percent(supply_pct, lang, decimals=0)


def _resolve_control_state(
    *,
    excluded: bool,
    hold_active: bool,
    is_unavailable: bool,
    mode_conflict: bool,
    operating_mode: str,
) -> ActuatorControlState:
    # Precedence: user overrides (excluded/hold) > hardware faults > operating mode.
    if excluded:
        return "excluded"
    if hold_active:
        return "manual_hold"
    if is_unavailable:
        return "unavailable"
    if mode_conflict:
        return "mode_conflict"
    if operating_mode == "standby":
        return "standby"
    if operating_mode == "advisor":
        return "advisor"
    return "active"


def _resolve_reason_label(
    *,
    lang: str,
    mode_conflict: bool,
    is_unavailable: bool,
    reason_key: str | None,
    operating_mode: str,
) -> str:
    clean_reason = opt_str(reason_key)
    base_reason = opt_str(clean_reason.split(":", 1)[0]) if clean_reason is not None else None
    if base_reason == "emergency_fire_shutdown" and not is_unavailable:
        # P0 fire shutdown overrides mode conflicts, standby, advisor, and exclusions.
        return t_or(
            lang,
            "backend_widgets.actuators.reason_emergency_fire_shutdown",
            "Emergency fire shutdown (P0)",
        )
    if mode_conflict:
        return t_or(lang, "logbook.reasons.controller_mode_conflict", "controller_mode_conflict")
    if is_unavailable:
        return t_or(lang, "logbook.reasons.actuator_unavailable", "actuator_unavailable")
    if base_reason is not None:
        return t_or(lang, f"logbook.reasons.{base_reason}", base_reason.replace("_", " "))
    if operating_mode == "standby":
        return t_or(lang, "logbook.reasons.standby_monitoring", "Standby")
    return t_or(lang, "logbook.reasons.idle", "Idle")


def _role_display(role: ActuatorRole, lang: str) -> tuple[str, str, str]:
    """Return ``(role_value, localized_role_label, mdi_icon)`` for an ``ActuatorRole``."""
    return (
        role.value,
        t_or(lang, f"logbook.roles.{role.value}", role.value),
        ROLE_ICONS.get(role.value, "mdi:cog-outline"),
    )


def _resolve_climate_display_role(
    hass: HomeAssistant,
    adapter: ClimateActuatorAdapter,
    *,
    cmd: ActuatorCommand | None,
    lang: str,
) -> tuple[str, str, str]:
    """Resolve dynamic role/icon for dual-mode or dry-capable ``climate.*`` adapters."""
    # Check active commands before live HVAC state so heat -> cool/dry transitions display
    # the commanded direction immediately instead of the stale previous mode.
    if cmd is not None and cmd.turn_on:
        clean_preset = opt_str(cmd.preset_mode)
        if cmd.role is ActuatorRole.DEHUMIDIFIER or (
            clean_preset is not None and clean_preset.lower() == _CLIMATE_DRY_MODE
        ):
            return _role_display(ActuatorRole.DEHUMIDIFIER, lang)
        if cmd.role in _THERMAL_ROLES and (adapter.is_dual_mode or cmd.role is adapter.role):
            return _role_display(cmd.role, lang)

    live_mode = _live_hvac_mode(hass, adapter)
    if live_mode == _CLIMATE_DRY_MODE and adapter.supports_dry:
        return _role_display(ActuatorRole.DEHUMIDIFIER, lang)
    if adapter.is_dual_mode:
        if live_mode == "heat":
            return _role_display(ActuatorRole.HEATER, lang)
        if live_mode == "cool":
            return _role_display(ActuatorRole.COOLER, lang)
        return (
            "room_climate",
            t_or(lang, "logbook.roles.room_climate", "Room climate"),
            "mdi:thermostat",
        )
    return _role_display(adapter.role, lang)


def _resolve_display_role(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    cmd: ActuatorCommand | None,
    lang: str,
) -> tuple[str, str, str]:
    if isinstance(adapter, ClimateActuatorAdapter) and (
        adapter.is_dual_mode or adapter.supports_dry
    ):
        return _resolve_climate_display_role(hass, adapter, cmd=cmd, lang=lang)
    return _role_display(adapter.role, lang)
