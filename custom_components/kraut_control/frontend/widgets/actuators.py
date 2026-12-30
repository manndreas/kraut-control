"""Actuator overview widget payload builder for ``kraut_control/actuator_overview``."""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Final

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...activity_log import ROLE_ICONS, priority_code
from ...adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    HardwareAdapter,
    RoomVentilationAdapter,
    SwitchedPowerAdapter,
)
from ...calibration import is_calibration_due, resolve_sensor_calibration
from ...coercion import ensure_utc, opt_float, opt_str, strict_finite_float
from ...const import (
    CONF_IRRIGATION_ACTUATOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_ZONE_NAME,
)
from ...engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    LimitInfo,
    OperatingMode,
    SensorPlacement,
    SensorPlausibilityFault,
    SensorSample,
    ZoneKind,
    deduplicate_commands,
)
from ...engine.capacity import lung_room_role_load_key
from ...entity_state import is_missing_or_unavailable, live_state
from ...i18n import format_percent, format_unit, t_or, t_section
from ...identifiers import entity_unique_id, friendly_entity_name, strip_actuator_role_prefix
from ...telemetry import read_sensor_list
from ..calibration_sensors import format_calibration_offset_label
from ..schemas import (
    ActuatorCapacityState,
    ActuatorControlState,
    ActuatorLimitInfo,
    ActuatorOverviewDevice,
    ActuatorOverviewPayload,
    ActuatorOverviewSensor,
    ActuatorScope,
    CalibrationSensorScope,
    ClimateProbeMetric,
    SensorPlacementKind,
)
from .common import (
    read_tent_climate_probes,
    resolve_limit_setting_key,
    resolve_widget_context,
)

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData, KrautControlCoordinator

__all__ = ["build_actuator_overview_response"]

_VALID_SCOPES: Final[frozenset[str]] = frozenset({"all", "tent", "lung_room"})
_CLIMATE_DRY_MODE: Final = "dry"
_MOISTURE_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER}
)
_THERMAL_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.HEATER, ActuatorRole.COOLER}
)
_VALID_CAPACITY_STATES: Final[Mapping[str, ActuatorCapacityState]] = MappingProxyType(
    {
        "ok": "ok",
        "at_capacity": "at_capacity",
        "user_limited": "user_limited",
        "idle_overshoot": "idle_overshoot",
    }
)


@dataclass(frozen=True, slots=True)
class _CompositeVentilationInfo:
    display_name: str
    extract_entity_id: str
    actual_is_on: bool
    actual_label: str
    target_label: str


@dataclass(frozen=True, slots=True)
class _OverviewRowContext:
    """Shared per-request serialization inputs for tent and lung-room device rows."""

    hass: HomeAssistant
    now_utc: datetime
    lang: str
    labels: Mapping[str, str]
    entity_reg: er.EntityRegistry
    entry_id: str
    lung_subentry_id: str | None
    entity_map: Mapping[str, str]
    relevant_limit_ids: frozenset[str]
    capacity_by_role: Mapping[str, ActuatorCapacityState]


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


def _build_composite_ventilation_info(
    hass: HomeAssistant,
    adapter: RoomVentilationAdapter,
    *,
    extract_entity_id: str,
    cmd: ActuatorCommand | None,
    is_unavailable: bool,
    actual_label: str,
    target_label: str,
    lang: str,
    labels: Mapping[str, str],
) -> _CompositeVentilationInfo:
    display_name = opt_str(adapter.display_name) or labels.get(
        "ventilation_composite_name", "Room ventilation (Supply/Extract)"
    )
    supply_on, supply_level_pct = _read_vent_channel_pct(hass, adapter.primary_entity_id)
    extract_on, extract_level_pct = _read_vent_channel_pct(hass, extract_entity_id)
    actual_is_on = supply_on or extract_on

    if not is_unavailable:
        if not actual_is_on:
            actual_label = labels["state_off"]
        elif supply_level_pct is not None and extract_level_pct is not None:
            actual_label = labels.get("vent_in_out", "In {supply}% · Out {extract}%").format(
                supply=round(supply_level_pct),
                extract=round(extract_level_pct),
            )

    if cmd is not None and cmd.turn_on and opt_str(cmd.preset_mode) is None:
        safe_supply = _clamp_pct(cmd.level_pct)
        if safe_supply is not None:
            safe_extract = _clamp_pct(cmd.secondary_level_pct)
            target_label = _format_composite_vent_target(
                safe_supply,
                safe_extract if safe_extract is not None else safe_supply,
                labels,
                lang=lang,
            )

    return _CompositeVentilationInfo(
        display_name=display_name,
        extract_entity_id=extract_entity_id,
        actual_is_on=actual_is_on,
        actual_label=actual_label,
        target_label=target_label,
    )


def _resolve_limit_setting_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    *,
    role: ActuatorRole,
    limit: LimitInfo,
    lung_subentry_id: str | None,
    entity_map: Mapping[str, str],
) -> str | None:
    """Resolve the CONFIG number/switch entity ID governing ``limit`` for one-tap more-info."""
    del entity_reg
    clean_entry_id = opt_str(entry_id)
    key = resolve_limit_setting_key(role, limit, for_entity=True)
    if clean_entry_id is None or key is None:
        return None
    subentry_id: str | None = None
    if role is ActuatorRole.ROOM_VENTILATION:
        subentry_id = opt_str(lung_subentry_id)
        if subentry_id is None:
            return None
    return opt_str(entity_map.get(entity_unique_id(clean_entry_id, key, subentry_id=subentry_id)))


def _build_limit_payload(
    *,
    adapter: HardwareAdapter,
    clean_actuator_id: str,
    cmd: ActuatorCommand | None,
    blocked: bool,
    entity_reg: er.EntityRegistry | None,
    entry_id: str | None,
    lung_subentry_id: str | None,
    entity_map: Mapping[str, str] | None,
    relevant_limit_ids: frozenset[str],
) -> ActuatorLimitInfo | None:
    """Build sanitized ``ActuatorLimitInfo`` when a finite user limit constrains ``cmd``."""
    if blocked or cmd is None or cmd.limit is None:
        return None
    unconstrained = _clamp_pct(cmd.limit.unconstrained_pct)
    applied = _clamp_pct(cmd.limit.applied_pct)
    if unconstrained is None or applied is None:
        return None
    setting_eid = (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry_id,
            role=adapter.role,
            limit=cmd.limit,
            lung_subentry_id=lung_subentry_id,
            entity_map=entity_map,
        )
        if entity_reg is not None and entry_id is not None and entity_map is not None
        else None
    )
    purge_capped = bool(cmd.limit.safety_purge_capped)
    return {
        "kind": cmd.limit.kind,
        "unconstrained_pct": round(unconstrained, 1) + 0.0,
        "applied_pct": round(applied, 1) + 0.0,
        "safety_purge_capped": purge_capped,
        "relevant": purge_capped or clean_actuator_id in relevant_limit_ids,
        "setting_entity_id": setting_eid,
    }


def _lookup_capacity_state(
    capacity_by_role: Mapping[str, ActuatorCapacityState],
    *,
    role: ActuatorRole,
    scope: ActuatorScope,
) -> ActuatorCapacityState:
    """Look up and validate the capacity state for ``role`` in ``scope``."""
    raw: object = None
    if scope == "lung_room":
        raw = capacity_by_role.get(lung_room_role_load_key(role))
    if raw is None:
        raw = capacity_by_role.get(role.value)
    return _VALID_CAPACITY_STATES.get(raw, "ok") if isinstance(raw, str) else "ok"


def _resolve_capacity_state(
    *,
    role: ActuatorRole,
    scope: ActuatorScope,
    cmd: ActuatorCommand | None,
    blocked: bool,
    limit_payload: ActuatorLimitInfo | None,
    capacity_by_role: Mapping[str, ActuatorCapacityState] | None,
) -> ActuatorCapacityState:
    """Resolve per-row capacity state with strict Literal validation."""
    if blocked:
        return "ok"
    if limit_payload is not None and limit_payload.get("relevant"):
        return "user_limited"
    if capacity_by_role is None:
        return "ok"
    effective_role = cmd.role if (cmd is not None and cmd.turn_on) else role
    validated = _lookup_capacity_state(capacity_by_role, role=effective_role, scope=scope)
    if validated == "at_capacity":
        return "at_capacity" if (cmd is not None and cmd.turn_on) else "ok"
    if validated == "idle_overshoot":
        return "idle_overshoot"
    if validated == "user_limited" and limit_payload is not None:
        return "user_limited"
    return "ok"


def _resolve_override_state(
    snap: ActuatorStateSnapshot,
    utc_now: datetime,
) -> tuple[bool, str | None, bool, str | None]:
    """Return ``(excluded_active, excluded_until_iso, hold_active, hold_until_iso)`` in UTC."""
    excluded_until = ensure_utc(snap.excluded_until) if snap.excluded_until is not None else None
    excluded_active = bool(snap.excluded) and (excluded_until is None or excluded_until > utc_now)
    excluded_iso = (
        excluded_until.isoformat() if (excluded_active and excluded_until is not None) else None
    )
    hold_until = ensure_utc(snap.manual_hold_until) if snap.manual_hold_until is not None else None
    hold_active = hold_until is not None and hold_until > utc_now
    hold_iso = hold_until.isoformat() if (hold_active and hold_until is not None) else None
    return excluded_active, excluded_iso, hold_active, hold_iso


def _serialize_device_row(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    scope: ActuatorScope,
    scope_label: str,
    cmd: ActuatorCommand | None,
    operating_mode: str,
    now_utc: datetime,
    lang: str,
    labels: Mapping[str, str],
    entity_reg: er.EntityRegistry | None = None,
    entry_id: str | None = None,
    lung_subentry_id: str | None = None,
    entity_map: Mapping[str, str] | None = None,
    relevant_limit_ids: frozenset[str] = frozenset(),
    capacity_by_role: Mapping[str, ActuatorCapacityState] | None = None,
) -> ActuatorOverviewDevice:
    utc_now = ensure_utc(now_utc)
    snap = adapter.read_snapshot(now_utc=utc_now)
    is_unavail = _is_adapter_unavailable(hass, adapter)
    mode_conflict = adapter.has_controller_mode_conflict()
    excluded_active, excluded_until_iso, hold_active, hold_until_iso = _resolve_override_state(
        snap, utc_now
    )

    control_state = _resolve_control_state(
        excluded=excluded_active,
        hold_active=hold_active,
        is_unavailable=is_unavail,
        mode_conflict=mode_conflict,
        operating_mode=operating_mode,
    )
    reason_key = opt_str(cmd.reason_key) if cmd is not None else None
    reason_label = _resolve_reason_label(
        lang=lang,
        mode_conflict=mode_conflict,
        is_unavailable=is_unavail,
        reason_key=reason_key,
        operating_mode=operating_mode,
    )
    display_role, display_role_label, display_icon = _resolve_display_role(
        hass, adapter, cmd=cmd, lang=lang
    )

    clean_actuator_id = opt_str(adapter.actuator_id) or adapter.actuator_id
    display_name = opt_str(adapter.display_name) or friendly_entity_name(hass, clean_actuator_id)
    base_capability = adapter.ui_capability_kind()
    actual_capability = (
        "binary"
        if _is_climate_dry_actual(hass, adapter, preset_mode=snap.preset_mode)
        else base_capability
    )
    actual_is_on = bool(snap.is_on)
    actual_label = _format_actual_state(
        hass,
        adapter,
        is_on=actual_is_on,
        level_pct=snap.level_pct,
        is_unavailable=is_unavail,
        lang=lang,
        labels=labels,
        capability=actual_capability,
    )
    target_label = _format_target_state(
        cmd,
        role=adapter.role,
        lang=lang,
        labels=labels,
        capability=base_capability,
    )
    target_hint = _format_target_hint(
        cmd,
        adapter_role=adapter.role,
        base_capability=base_capability,
        labels=labels,
    )

    extract_eid: str | None = None
    if (
        isinstance(adapter, RoomVentilationAdapter)
        and (clean_extract := opt_str(adapter.extract_entity_id)) is not None
    ):
        vent_info = _build_composite_ventilation_info(
            hass,
            adapter,
            extract_entity_id=clean_extract.lower(),
            cmd=cmd,
            is_unavailable=is_unavail,
            actual_label=actual_label,
            target_label=target_label,
            lang=lang,
            labels=labels,
        )
        display_name = vent_info.display_name
        extract_eid = vent_info.extract_entity_id
        actual_is_on = vent_info.actual_is_on
        actual_label = vent_info.actual_label
        target_label = vent_info.target_label

    # Avoid showing a "diverged" indicator when idle or already flagged unavailable.
    is_converged = True if (cmd is None or is_unavail) else bool(adapter.is_converged_with(cmd))
    blocked = is_unavail or excluded_active or hold_active
    limit_payload = _build_limit_payload(
        adapter=adapter,
        clean_actuator_id=clean_actuator_id,
        cmd=cmd,
        blocked=blocked,
        entity_reg=entity_reg,
        entry_id=entry_id,
        lung_subentry_id=lung_subentry_id,
        entity_map=entity_map,
        relevant_limit_ids=relevant_limit_ids,
    )
    capacity_state = _resolve_capacity_state(
        role=adapter.role,
        scope=scope,
        cmd=cmd,
        blocked=blocked,
        limit_payload=limit_payload,
        capacity_by_role=capacity_by_role,
    )

    row: ActuatorOverviewDevice = {
        "actuator_id": clean_actuator_id,
        "entity_id": strip_actuator_role_prefix(clean_actuator_id).lower(),
        "name": display_name,
        "scope": scope,
        "scope_label": scope_label,
        "role": display_role,
        "role_label": display_role_label,
        "icon": display_icon,
        "actual_is_on": actual_is_on,
        "actual_label": actual_label,
        "is_unavailable": is_unavail,
        "has_command": cmd is not None,
        "is_converged": is_converged,
        "target_turn_on": cmd.turn_on if cmd is not None else None,
        "target_label": target_label,
        "target_hint": target_hint,
        "priority": priority_code(cmd.priority) if cmd is not None else None,
        "reason_key": reason_key,
        "reason_label": reason_label,
        "control_state": control_state,
        "control_state_label": labels.get(f"ctrl_{control_state}", control_state),
        "excluded": excluded_active,
        "excluded_until": excluded_until_iso,
        "manual_hold_until": hold_until_iso,
        "power_w": _round_non_negative_float(snap.power_w, 1),
        "power_sensor_entity_id": opt_str(adapter.power_sensor_entity_id),
        "extract_entity_id": extract_eid,
        "capacity_state": capacity_state,
    }
    if (mode_eid := opt_str(getattr(adapter, "mode_entity_id", None))) is not None:
        row["mode_select_entity_id"] = mode_eid.lower()
    if (power_sw_eid := opt_str(getattr(adapter, "power_switch_entity_id", None))) is not None:
        norm_sw_eid = power_sw_eid.lower()
        row["power_switch_entity_id"] = norm_sw_eid
        sw_state = live_state(hass, norm_sw_eid)
        row["power_switch_is_on"] = sw_state.state == STATE_ON if sw_state is not None else None
    if limit_payload is not None:
        row["limit"] = limit_payload
    return row


def _collect_ranked_commands(
    commands: Iterable[ActuatorCommand],
    target: dict[str, ActuatorCommand] | None = None,
) -> dict[str, ActuatorCommand]:
    deduped = deduplicate_commands(commands, existing=target)
    if target is not None:
        target.clear()
        target.update((cmd.actuator_id, cmd) for cmd in deduped)
        return target
    return {cmd.actuator_id: cmd for cmd in deduped}


def _collect_overview_commands(
    data: GrowboxCoordinatorData | None,
) -> tuple[dict[str, ActuatorCommand], dict[str, ActuatorCommand]]:
    """Collect deduplicated tent and shared lung-room commands from the latest tick."""
    tent_cmds: dict[str, ActuatorCommand] = {}
    room_cmds: dict[str, ActuatorCommand] = {}
    if data is None:
        return tent_cmds, room_cmds
    # Prefer planned_commands so Advisor/Standby rows still display intended targets.
    _collect_ranked_commands(data.result.planned_commands or data.result.commands, tent_cmds)
    _collect_ranked_commands(
        (rt.result.command for rt in data.irrigation_zones.values()),
        tent_cmds,
    )
    if data.room_arbitration is not None:
        _collect_ranked_commands(data.room_arbitration.commands, room_cmds)
    return tent_cmds, room_cmds


def _collect_irrigation_zone_names(
    coord: KrautControlCoordinator,
    *,
    fallback_label: str,
) -> dict[str, str]:
    """Map normalized irrigation actuator physical entity IDs to localized zone labels."""
    irr_zone_names: dict[str, str] = {}
    for irr_sub in coord.irrigation_zone_subentries:
        act_id = opt_str(irr_sub.data.get(CONF_IRRIGATION_ACTUATOR))
        if act_id is None:
            continue
        zone_name = (
            opt_str(irr_sub.data.get(CONF_ZONE_NAME)) or opt_str(irr_sub.title) or fallback_label
        )
        irr_zone_names[strip_actuator_role_prefix(act_id).lower()] = zone_name
    return irr_zone_names


def _resolve_room_operating_mode(
    data: GrowboxCoordinatorData | None,
    operating_mode: str,
) -> str:
    """Resolve truthful operating mode for shared Lung-Room actuators."""
    # Shared lung-room actuators stay active if any linked tent is in autopilot;
    # only fall back to advisor/standby when arbitration reports all tents idle.
    if data is None or data.room_arbitration is None:
        return operating_mode
    if not data.room_arbitration.all_standby:
        return OperatingMode.AUTOPILOT.value
    if operating_mode == OperatingMode.ADVISOR.value:
        return OperatingMode.ADVISOR.value
    return OperatingMode.STANDBY.value


def _build_tent_device_rows(
    row_ctx: _OverviewRowContext,
    *,
    coord: KrautControlCoordinator,
    tent_cmds: Mapping[str, ActuatorCommand],
    operating_mode: str,
) -> list[ActuatorOverviewDevice]:
    """Serialize configured tent and irrigation-zone actuator rows."""
    irr_zone_names = _collect_irrigation_zone_names(
        coord, fallback_label=row_ctx.labels["scope_irrigation"]
    )
    rows: list[ActuatorOverviewDevice] = []
    for act_id, adapter in coord.adapters.items():
        phys_key = strip_actuator_role_prefix(act_id.strip()).lower()
        is_irrigation = adapter.role is ActuatorRole.IRRIGATION_VALVE or phys_key in irr_zone_names
        dev_scope: ActuatorScope = "irrigation" if is_irrigation else "tent"
        dev_scope_label = (
            irr_zone_names.get(phys_key, row_ctx.labels["scope_irrigation"])
            if is_irrigation
            else row_ctx.labels["scope_tent"]
        )
        rows.append(
            _serialize_device_row(
                row_ctx.hass,
                adapter,
                scope=dev_scope,
                scope_label=dev_scope_label,
                cmd=tent_cmds.get(act_id),
                operating_mode=operating_mode,
                now_utc=row_ctx.now_utc,
                lang=row_ctx.lang,
                labels=row_ctx.labels,
                entity_reg=row_ctx.entity_reg,
                entry_id=row_ctx.entry_id,
                lung_subentry_id=row_ctx.lung_subentry_id,
                entity_map=row_ctx.entity_map,
                relevant_limit_ids=row_ctx.relevant_limit_ids,
                capacity_by_role=row_ctx.capacity_by_role,
            )
        )
    return rows


def _build_room_device_rows(
    row_ctx: _OverviewRowContext,
    *,
    coord: KrautControlCoordinator,
    room_cmds: Mapping[str, ActuatorCommand],
    room_scope_label: str,
    room_operating_mode: str,
) -> list[ActuatorOverviewDevice]:
    """Serialize configured shared Lung-Room actuator rows."""
    return [
        _serialize_device_row(
            row_ctx.hass,
            adapter,
            scope="lung_room",
            scope_label=room_scope_label,
            cmd=room_cmds.get(act_id),
            operating_mode=room_operating_mode,
            now_utc=row_ctx.now_utc,
            lang=row_ctx.lang,
            labels=row_ctx.labels,
            entity_reg=row_ctx.entity_reg,
            entry_id=row_ctx.entry_id,
            lung_subentry_id=row_ctx.lung_subentry_id,
            entity_map=row_ctx.entity_map,
            relevant_limit_ids=row_ctx.relevant_limit_ids,
            capacity_by_role=row_ctx.capacity_by_role,
        )
        for act_id, adapter in coord.room_adapters.items()
    ]


def _serialize_climate_sensor_rows(
    hass: HomeAssistant,
    *,
    temp_samples: tuple[SensorSample, ...],
    rh_samples: tuple[SensorSample, ...],
    calibrations: Mapping[str, object] | None,
    zone: ZoneKind,
    sensor_scope: CalibrationSensorScope,
    sensor_scope_label: str,
    now_utc: datetime,
    lang: str,
    labels: Mapping[str, str],
    plausibility_faults: Sequence[SensorPlausibilityFault] = (),
    override_placement_label: str | None = None,
    always_include_scope: bool = False,
) -> list[ActuatorOverviewSensor]:
    """Serialize climate probe rows with plausibility & calibration metadata for one zone."""
    utc_now = ensure_utc(now_utc)
    today = dt_util.as_local(utc_now).date()
    fault_by_key: dict[tuple[str, str], SensorPlausibilityFault] = {}
    for plaus_fault in plausibility_faults:
        if plaus_fault.zone is not zone:
            continue
        clean_fid = opt_str(plaus_fault.sensor_id)
        if clean_fid is None:
            continue
        fault_by_key.setdefault((plaus_fault.metric, clean_fid.lower()), plaus_fault)
    rows: list[ActuatorOverviewSensor] = []
    metric_batches: tuple[tuple[ClimateProbeMetric, tuple[SensorSample, ...]], ...] = (
        ("temp", temp_samples),
        ("rh", rh_samples),
    )
    for metric, samples in metric_batches:
        for sample in samples:
            sensor_id = opt_str(sample.sensor_id)
            if sensor_id is None:
                continue
            p_val: SensorPlacementKind = sample.placement.value
            safe_val = strict_finite_float(sample.value)
            fault = fault_by_key.get((metric, sensor_id.lower()))
            if sample.is_stale:
                is_unavail = not sample.is_available
                val_label = labels.get("state_stale", labels["state_unavailable"])
            elif not sample.is_available or safe_val is None:
                is_unavail = True
                val_label = (
                    labels.get("state_implausible", labels["state_unavailable"])
                    if fault is not None
                    else labels["state_unavailable"]
                )
            elif metric == "temp":
                is_unavail = False
                val_label = format_unit(safe_val + 0.0, "°C", lang, decimals=1)
            else:
                is_unavail = False
                val_label = format_percent(safe_val + 0.0, lang, decimals=0)
            placement_label = (
                override_placement_label
                if override_placement_label is not None
                else t_or(lang, f"sensor_placements.{p_val}", p_val)
            )
            row: ActuatorOverviewSensor = {
                "entity_id": sensor_id,
                "name": friendly_entity_name(hass, sensor_id),
                "metric": metric,
                "placement": p_val,
                "placement_label": placement_label,
                "is_control": sample.placement is not SensorPlacement.MONITOR_ONLY,
                "value_label": val_label,
                "is_unavailable": is_unavail,
                "is_stale": bool(sample.is_stale),
            }
            if always_include_scope:
                row["scope"] = sensor_scope
                row["scope_label"] = sensor_scope_label
            if fault is not None:
                row["is_implausible"] = True
                row["plausibility_reason"] = fault.kind
                row["plausibility_reason_label"] = labels.get(
                    f"plausibility_{fault.kind}",
                    labels.get("state_implausible", fault.kind),
                )
            cal = resolve_sensor_calibration(calibrations, sensor_id, metric=metric)
            if cal is not None:
                safe_raw = strict_finite_float(sample.raw_value)
                raw_label: str | None
                if is_unavail or sample.is_stale or safe_raw is None:
                    raw_label = None
                elif metric == "temp":
                    raw_label = format_unit(safe_raw + 0.0, "°C", lang, decimals=1)
                else:
                    raw_label = format_percent(safe_raw + 0.0, lang, decimals=0)
                row["raw_value_label"] = raw_label
                row["calibration_offset_label"] = format_calibration_offset_label(
                    cal.offset, metric=metric, lang=lang
                )
                row["calibrated_at"] = cal.calibrated_at
                row["calibration_due"] = is_calibration_due(cal.calibrated_at, today=today)
                row["scope"] = sensor_scope
                row["scope_label"] = sensor_scope_label
            rows.append(row)
    return rows


def _build_tent_sensor_rows(
    hass: HomeAssistant,
    *,
    entry_data: Mapping[str, object],
    entry_options: Mapping[str, object],
    now_utc: datetime,
    lang: str,
    labels: Mapping[str, str],
    plausibility_faults: Sequence[SensorPlausibilityFault] = (),
) -> list[ActuatorOverviewSensor]:
    """Serialize configured tent climate probes with placement badges for Devices & Control."""
    utc_now = ensure_utc(now_utc)
    raw_cals = entry_options.get(CONF_SENSOR_CALIBRATIONS)
    calibrations: Mapping[str, object] | None = raw_cals if isinstance(raw_cals, Mapping) else None
    temp_samples, rh_samples = read_tent_climate_probes(
        hass,
        entry_data=entry_data,
        entry_options=entry_options,
        now_utc=utc_now,
    )
    return _serialize_climate_sensor_rows(
        hass,
        temp_samples=temp_samples,
        rh_samples=rh_samples,
        calibrations=calibrations,
        zone=ZoneKind.GROWBOX,
        sensor_scope="tent",
        sensor_scope_label=labels["scope_tent"],
        now_utc=utc_now,
        lang=lang,
        labels=labels,
        plausibility_faults=plausibility_faults,
    )


def _build_lung_room_sensor_rows(
    hass: HomeAssistant,
    *,
    subentry_data: Mapping[str, object],
    entry_options: Mapping[str, object],
    room_scope_label: str,
    now_utc: datetime,
    lang: str,
    labels: Mapping[str, str],
    plausibility_faults: Sequence[SensorPlausibilityFault] = (),
) -> list[ActuatorOverviewSensor]:
    """Serialize linked Lung Room climate probes with plausibility & calibration info."""
    utc_now = ensure_utc(now_utc)
    raw_cals = entry_options.get(CONF_SENSOR_CALIBRATIONS)
    calibrations: Mapping[str, object] | None = raw_cals if isinstance(raw_cals, Mapping) else None
    temp_samples = read_sensor_list(
        hass,
        subentry_data.get(CONF_ROOM_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=utc_now,
        sensor_calibrations=calibrations,
    )
    rh_samples = read_sensor_list(
        hass,
        subentry_data.get(CONF_ROOM_HUMIDITY_SENSORS, ()),
        now_utc=utc_now,
        sensor_calibrations=calibrations,
    )
    return _serialize_climate_sensor_rows(
        hass,
        temp_samples=temp_samples,
        rh_samples=rh_samples,
        calibrations=calibrations,
        zone=ZoneKind.LUNG_ROOM,
        sensor_scope="lung_room",
        sensor_scope_label=room_scope_label,
        now_utc=utc_now,
        lang=lang,
        labels=labels,
        plausibility_faults=plausibility_faults,
        override_placement_label=room_scope_label,
        always_include_scope=True,
    )


def build_actuator_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    scope: str = "all",
    is_admin: bool = True,
) -> ActuatorOverviewPayload:
    """Build live regulated-device overview & exclusion state for ``kraut_control/actuator_overview``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass,
        language=opt_str(language),
        growbox=opt_str(growbox),
        entity_id=opt_str(entity_id),
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "devices": [],
        }

    card_labels = t_section(resolved_lang, "backend_widgets.actuators")
    raw_scope = opt_str(scope)
    clean_scope = raw_scope.lower() if raw_scope is not None else "all"
    if clean_scope not in _VALID_SCOPES:
        clean_scope = "all"

    entry = ctx.entry
    coord = ctx.coordinator
    now_utc = ensure_utc(dt_util.utcnow())
    data = coord.data
    operating_mode = coord.stored_state.operating_mode.value

    tent_cmds, room_cmds = _collect_overview_commands(data)
    lung_sub = coord.lung_room_subentry
    lung_subentry_id = opt_str(lung_sub.subentry_id) if lung_sub is not None else None
    relevant_limit_ids = (
        frozenset(
            cleaned
            for item in data.result.limited_actuators
            if item.relevant and (cleaned := opt_str(item.actuator_id)) is not None
        )
        if data is not None
        else frozenset()
    )
    capacity_by_role: dict[str, ActuatorCapacityState] = (
        dict(data.result.capacity_states) if data is not None else {}
    )
    row_ctx = _OverviewRowContext(
        hass=hass,
        now_utc=now_utc,
        lang=resolved_lang,
        labels=card_labels,
        entity_reg=ctx.entity_reg,
        entry_id=entry.entry_id,
        lung_subentry_id=lung_subentry_id,
        entity_map=ctx.entity_map,
        relevant_limit_ids=relevant_limit_ids,
        capacity_by_role=capacity_by_role,
    )

    devices: list[ActuatorOverviewDevice] = []
    if clean_scope in ("all", "tent"):
        devices.extend(
            _build_tent_device_rows(
                row_ctx,
                coord=coord,
                tent_cmds=tent_cmds,
                operating_mode=operating_mode,
            )
        )

    lung_room_name = (
        (opt_str(lung_sub.data.get(CONF_ROOM_NAME)) or opt_str(lung_sub.title))
        if lung_sub is not None
        else None
    )
    lung_room_status_eid = (
        opt_str(ctx.entity_id("lung_room_status", subentry_id=lung_subentry_id))
        if lung_subentry_id is not None
        else None
    )
    if clean_scope in ("all", "lung_room"):
        devices.extend(
            _build_room_device_rows(
                row_ctx,
                coord=coord,
                room_cmds=room_cmds,
                room_scope_label=lung_room_name or card_labels["scope_lung_room"],
                room_operating_mode=_resolve_room_operating_mode(data, operating_mode),
            )
        )

    # Deduplicate by stripped entity_id so dual-role bindings match read_models.collect_override_summary.
    excluded_count = len(
        {
            strip_actuator_role_prefix(d["actuator_id"].strip()).lower()
            for d in devices
            if d["excluded"]
        }
    )
    manual_hold_count = len(
        {
            strip_actuator_role_prefix(d["actuator_id"].strip()).lower()
            for d in devices
            if d["control_state"] == "manual_hold"
        }
    )
    plaus_faults = getattr(data, "sensor_plausibility_faults", ()) if data is not None else ()
    room_scope_label = lung_room_name or card_labels["scope_lung_room"]
    if clean_scope in ("all", "tent"):
        sensors = _build_tent_sensor_rows(
            hass,
            entry_data=entry.data,
            entry_options=entry.options,
            now_utc=now_utc,
            lang=resolved_lang,
            labels=card_labels,
            plausibility_faults=plaus_faults,
        )
    elif clean_scope == "lung_room" and lung_sub is not None:
        sensors = _build_lung_room_sensor_rows(
            hass,
            subentry_data=lung_sub.data,
            entry_options=entry.options,
            room_scope_label=room_scope_label,
            now_utc=now_utc,
            lang=resolved_lang,
            labels=card_labels,
            plausibility_faults=plaus_faults,
        )
    else:
        sensors = []

    nav = ctx.nav_paths()
    payload: ActuatorOverviewPayload = {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "language": resolved_lang,
        "operating_mode": operating_mode,
        "status_entity_id": opt_str(ctx.entity_id("status")),
        "lung_room_status_entity_id": lung_room_status_eid,
        "devices_path": nav.devices_path,
        "settings_path": nav.settings_path if is_admin is True else None,
        "field_guide_path": nav.field_guide_path,
        "excluded_count": excluded_count,
        "manual_hold_count": manual_hold_count,
        "server_now_utc": now_utc.isoformat(),
        "devices": devices,
    }
    if sensors:
        payload["sensors"] = sensors
    return payload
