"""Actuator overview widget payload builder for ``kraut_control/actuator_overview``."""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...activity_log import priority_code
from ...adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    HardwareAdapter,
    RoomVentilationAdapter,
    SwitchedPowerAdapter,
)
from ...const import (
    CONF_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    CONF_ZONE_NAME,
)
from ...engine import (
    ActuatorCommand,
    ActuatorRole,
    LimitInfo,
    OperatingMode,
    SensorPlacement,
    command_rank,
)
from ...entity_state import is_state_unavailable
from ...i18n import format_number, normalize_language, t_or, t_section
from ...identifiers import entry_display_name
from ...telemetry import read_sensor_list
from ..schemas import (
    ActuatorCapabilityKind,
    ActuatorCapacityState,
    ActuatorControlState,
    ActuatorLimitInfo,
    ActuatorOverviewDevice,
    ActuatorOverviewPayload,
    ActuatorOverviewSensor,
    ActuatorScope,
    ClimateProbeMetric,
    SensorPlacementKind,
)
from .common import (
    _build_entry_entity_map,
    _friendly_name,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)

_ROLE_ICONS: Final[dict[ActuatorRole, str]] = {
    ActuatorRole.GROW_LIGHT: "mdi:white-balance-sunny",
    ActuatorRole.EXHAUST_FAN: "mdi:fan",
    ActuatorRole.CIRCULATION_FAN: "mdi:weather-windy",
    ActuatorRole.HUMIDIFIER: "mdi:air-humidifier",
    ActuatorRole.DEHUMIDIFIER: "mdi:air-humidifier-off",
    ActuatorRole.HEATER: "mdi:radiator",
    ActuatorRole.COOLER: "mdi:snowflake",
    ActuatorRole.ROOM_VENTILATION: "mdi:air-filter",
    ActuatorRole.SHADING_COVER: "mdi:blinds-horizontal-closed",
    ActuatorRole.CO2_VALVE: "mdi:molecule-co2",
    ActuatorRole.IRRIGATION_VALVE: "mdi:watering-can-outline",
}

_VALID_SCOPES: Final[frozenset[str]] = frozenset({"all", "tent", "lung_room"})


@dataclass(slots=True)
class _CompositeVentilationInfo:
    display_name: str
    extract_entity_id: str | None
    actual_is_on: bool
    actual_label: str
    target_label: str
    supply_level_pct: float | None
    extract_level_pct: float | None
    target_supply_pct: float | None
    target_extract_pct: float | None


def _uis_speed_entity_id(adapter: HardwareAdapter) -> str | None:
    """Return the UIS speed number entity ID for direct or switched-power UIS adapters."""
    if isinstance(adapter, AcInfinityUisAdapter):
        return adapter.actuator_id
    if isinstance(adapter, SwitchedPowerAdapter) and isinstance(
        adapter.control_adapter, AcInfinityUisAdapter
    ):
        return adapter.control_adapter.actuator_id
    return None


def _adapter_capability_kind(
    hass: HomeAssistant, adapter: HardwareAdapter
) -> ActuatorCapabilityKind:
    """Classify an adapter's honest UI readout capability (``binary``, ``variable``, ``humidity``, ``temperature``)."""
    del hass
    return adapter.ui_capability_kind()


def _read_vent_channel_pct(hass: HomeAssistant, entity_id: str) -> tuple[bool, float | None]:
    """Read ``(is_on, level_pct)`` for a single ventilation supply/extract entity."""
    st = hass.states.get(entity_id)
    if st is None or is_state_unavailable(st):
        return False, None
    if entity_id.startswith("number."):
        try:
            val = float(st.state)
        except ValueError:
            return False, None
        if not math.isfinite(val):
            return False, None
        raw_min = st.attributes.get("min", 0.0)
        raw_max = st.attributes.get("max", 100.0)
        min_v = (
            float(raw_min)
            if isinstance(raw_min, (int, float))
            and not isinstance(raw_min, bool)
            and math.isfinite(raw_min)
            else 0.0
        )
        max_v = (
            float(raw_max)
            if isinstance(raw_max, (int, float))
            and not isinstance(raw_max, bool)
            and math.isfinite(raw_max)
            else 100.0
        )
        span = max(1e-6, max_v - min_v)
        pct = min(100.0, max(0.0, round(((val - min_v) / span) * 100.0, 1)))
        return pct > 0.0, pct
    is_on = st.state == STATE_ON
    raw_pct = st.attributes.get("percentage")
    if (
        isinstance(raw_pct, (int, float))
        and not isinstance(raw_pct, bool)
        and math.isfinite(raw_pct)
    ):
        return is_on, round(float(raw_pct), 1)
    if not is_on:
        return False, 0.0
    return True, None


def _format_actual_state(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    is_on: bool,
    level_pct: float | None,
    is_unavailable: bool,
    labels: dict[str, str],
    capability: str | None = None,
) -> str:
    if is_unavailable:
        return labels["state_unavailable"]
    cap = capability if capability is not None else _adapter_capability_kind(hass, adapter)
    # Engine models shading engagement as on=closed / off=open.
    if adapter.role is ActuatorRole.SHADING_COVER:
        base = labels["state_closed"] if is_on else labels["state_open"]
        if cap == "variable" and is_on and level_pct is not None:
            return f"{base} ({round(level_pct)}%)"
        return base
    if not is_on:
        return labels["state_off"]
    if cap == "binary":
        return labels["state_on"]
    if cap == "humidity":
        if level_pct is not None:
            return labels.get("state_rh", "{pct}% RH").format(pct=round(level_pct))
        return labels["state_on"]
    if cap == "temperature":
        if level_pct is not None:
            return f"{round(level_pct, 1):g} °C"
        return labels["state_on"]
    # AC Infinity UIS uses 0-10 discrete steps; prefer the raw entity step over pct / 10.
    if (uis_speed_eid := _uis_speed_entity_id(adapter)) is not None and level_pct is not None:
        st = hass.states.get(uis_speed_eid)
        if st is not None:
            try:
                parsed_step = float(st.state)
            except ValueError:
                parsed_step = float("nan")
            raw_step = round(parsed_step) if math.isfinite(parsed_step) else round(level_pct / 10.0)
            return labels["state_step"].format(step=raw_step, pct=round(level_pct))
    if level_pct is not None:
        return f"{round(level_pct)}%"
    return labels["state_on"]


def _format_target_state(
    cmd: ActuatorCommand | None,
    *,
    role: ActuatorRole,
    labels: dict[str, str],
    capability: str = "variable",
) -> str:
    if cmd is None:
        return "—"
    if role is ActuatorRole.SHADING_COVER:
        if cmd.turn_on and capability == "variable" and cmd.level_pct is not None:
            return f"{labels['state_closed']} ({round(cmd.level_pct)}%)"
        return labels["state_closed"] if cmd.turn_on else labels["state_open"]
    if cmd.preset_mode and capability != "binary":
        return cmd.preset_mode
    if not cmd.turn_on:
        return labels["state_off"]
    if capability == "binary":
        return labels["state_on"]
    if capability == "humidity":
        if cmd.level_pct is not None:
            return labels.get("state_rh", "{pct}% RH").format(pct=round(cmd.level_pct))
        return labels["state_on"]
    if capability == "temperature":
        if cmd.level_pct is not None:
            return f"{round(cmd.level_pct, 1):g} °C"
        return labels["state_on"]
    if cmd.level_pct is not None:
        return f"{round(cmd.level_pct)}%"
    return labels["state_on"]


def _is_adapter_unavailable(hass: HomeAssistant, adapter: HardwareAdapter) -> bool:
    for eid in adapter.watched_entity_ids:
        st = hass.states.get(eid)
        if st is None or is_state_unavailable(st):
            return True
    return False


def _format_composite_vent_target(
    target_supply_pct: float,
    target_extract_pct: float,
    labels: dict[str, str],
) -> str:
    """Format composite supply/extract ventilation target (symmetric or negative-pressure)."""
    if round(target_supply_pct) != round(target_extract_pct):
        return labels.get("vent_in_out", "In {supply}% · Out {extract}%").format(
            supply=round(target_supply_pct),
            extract=round(target_extract_pct),
        )
    return f"{round(target_supply_pct)}%"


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
    if mode_conflict:
        return t_or(lang, "logbook.reasons.controller_mode_conflict", "controller_mode_conflict")
    if is_unavailable:
        return t_or(lang, "logbook.reasons.actuator_unavailable", "actuator_unavailable")
    if reason_key:
        # Engine reason keys may append ":<detail>" suffixes; translate only the base key.
        base_reason = reason_key.split(":", 1)[0]
        return t_or(lang, f"logbook.reasons.{base_reason}", base_reason.replace("_", " "))
    if operating_mode == "standby":
        return t_or(lang, "logbook.reasons.standby_monitoring", "Standby")
    return t_or(lang, "logbook.reasons.idle", "Idle")


def _resolve_display_role(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    cmd: ActuatorCommand | None,
    lang: str,
) -> tuple[str, str, str]:
    if isinstance(adapter, ClimateActuatorAdapter) and adapter.is_dual_mode:
        live_st = hass.states.get(adapter.actuator_id)
        live_mode = live_st.state if live_st is not None else None
        if (cmd is not None and cmd.turn_on and cmd.role is ActuatorRole.HEATER) or (
            live_mode == "heat"
        ):
            return (
                ActuatorRole.HEATER.value,
                t_or(lang, "logbook.roles.heater", "Heater"),
                _ROLE_ICONS[ActuatorRole.HEATER],
            )
        if (cmd is not None and cmd.turn_on and cmd.role is ActuatorRole.COOLER) or (
            live_mode == "cool"
        ):
            return (
                ActuatorRole.COOLER.value,
                t_or(lang, "logbook.roles.cooler", "Cooler"),
                _ROLE_ICONS[ActuatorRole.COOLER],
            )
        return (
            "room_climate",
            t_or(lang, "logbook.roles.room_climate", "Room climate"),
            "mdi:thermostat",
        )
    return (
        adapter.role.value,
        t_or(lang, f"logbook.roles.{adapter.role.value}", adapter.role.value),
        _ROLE_ICONS.get(adapter.role, "mdi:cog-outline"),
    )


def _build_composite_ventilation_info(
    hass: HomeAssistant,
    adapter: RoomVentilationAdapter,
    *,
    cmd: ActuatorCommand | None,
    is_unavailable: bool,
    actual_label: str,
    target_label: str,
    labels: dict[str, str],
) -> _CompositeVentilationInfo:
    extract_eid = adapter.extract_entity_id
    display_name = labels.get("ventilation_composite_name", "Room ventilation (Supply/Extract)")
    supply_on, supply_level_pct = _read_vent_channel_pct(hass, adapter.primary_entity_id)
    extract_on, extract_level_pct = (
        _read_vent_channel_pct(hass, extract_eid) if extract_eid is not None else (False, None)
    )
    actual_is_on = supply_on or extract_on

    target_supply_pct: float | None = None
    target_extract_pct: float | None = None
    if cmd is not None:
        if not cmd.turn_on:
            target_supply_pct = 0.0
            target_extract_pct = 0.0
        elif cmd.level_pct is not None:
            target_supply_pct = round(cmd.level_pct, 1)
            target_extract_pct = round(
                cmd.secondary_level_pct if cmd.secondary_level_pct is not None else cmd.level_pct,
                1,
            )

    if not is_unavailable:
        if not actual_is_on:
            actual_label = labels["state_off"]
        elif supply_level_pct is not None and extract_level_pct is not None:
            actual_label = labels.get("vent_in_out", "In {supply}% · Out {extract}%").format(
                supply=round(supply_level_pct),
                extract=round(extract_level_pct),
            )

    if (
        cmd is not None
        and cmd.turn_on
        and not cmd.preset_mode
        and target_supply_pct is not None
        and target_extract_pct is not None
    ):
        target_label = _format_composite_vent_target(
            target_supply_pct,
            target_extract_pct,
            labels,
        )

    return _CompositeVentilationInfo(
        display_name=display_name,
        extract_entity_id=extract_eid,
        actual_is_on=actual_is_on,
        actual_label=actual_label,
        target_label=target_label,
        supply_level_pct=supply_level_pct,
        extract_level_pct=extract_level_pct,
        target_supply_pct=target_supply_pct,
        target_extract_pct=target_extract_pct,
    )


def _resolve_limit_setting_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    *,
    role: ActuatorRole,
    limit: LimitInfo,
    lung_subentry_id: str | None,
    entity_map: dict[str, str],
) -> str | None:
    """Resolve the CONFIG number/switch entity ID governing ``limit`` for one-tap more-info."""
    key: str | None = None
    subentry_id: str | None = None
    if role is ActuatorRole.EXHAUST_FAN:
        key = {
            "user_max": "max_exhaust_speed",
            "user_min": "min_exhaust_speed",
            "quiet_hours": "quiet_hours_enabled",
        }.get(limit.kind)
    elif role is ActuatorRole.CIRCULATION_FAN:
        key = {
            "user_max": "max_circulation_speed",
            "user_min": "min_circulation_speed",
            "quiet_hours": "quiet_hours_enabled",
        }.get(limit.kind)
    elif role is ActuatorRole.GROW_LIGHT:
        key = "max_light_intensity" if limit.kind == "light_max" else None
    elif role is ActuatorRole.ROOM_VENTILATION and lung_subentry_id is not None:
        subentry_id = lung_subentry_id
        if limit.kind == "quiet_hours":
            key = "lung_room_quiet_max_ventilation"
        elif limit.kind == "lung_room_cap":
            key = (
                "lung_room_min_ventilation"
                if limit.unconstrained_pct < limit.applied_pct
                else "lung_room_max_ventilation"
            )
    if key is None:
        return None
    return _lookup_entity_id(
        entity_reg,
        entry_id,
        key,
        subentry_id=subentry_id,
        entity_map=entity_map,
    )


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
    labels: dict[str, str],
    entity_reg: er.EntityRegistry | None = None,
    entry_id: str | None = None,
    lung_subentry_id: str | None = None,
    entity_map: dict[str, str] | None = None,
    relevant_limit_ids: frozenset[str] = frozenset(),
    capacity_by_role: dict[str, ActuatorCapacityState] | None = None,
) -> ActuatorOverviewDevice:
    snap = adapter.read_snapshot(now_utc=now_utc)
    is_unavail = _is_adapter_unavailable(hass, adapter)
    mode_conflict = adapter.has_controller_mode_conflict()
    hold_active = snap.manual_hold_until is not None and snap.manual_hold_until > now_utc

    control_state = _resolve_control_state(
        excluded=snap.excluded,
        hold_active=hold_active,
        is_unavailable=is_unavail,
        mode_conflict=mode_conflict,
        operating_mode=operating_mode,
    )
    reason_key: str | None = cmd.reason_key if cmd is not None else None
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

    capability = _adapter_capability_kind(hass, adapter)
    display_name = adapter.display_name or _friendly_name(hass, adapter.actuator_id)
    actual_is_on = snap.is_on
    actual_level_pct: float | None = (
        None
        if capability == "binary"
        else (round(snap.level_pct, 1) if snap.level_pct is not None else None)
    )
    actual_label = _format_actual_state(
        hass,
        adapter,
        is_on=snap.is_on,
        level_pct=snap.level_pct,
        is_unavailable=is_unavail,
        labels=labels,
        capability=capability,
    )
    target_label = _format_target_state(
        cmd,
        role=adapter.role,
        labels=labels,
        capability=capability,
    )
    target_hint: str | None = None
    # For on/off (de)humidifiers, surface the engine's RH target as a hint alongside "On".
    if (
        capability == "binary"
        and cmd is not None
        and cmd.turn_on
        and adapter.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER)
        and cmd.level_pct is not None
    ):
        target_hint = labels.get("state_target_rh", "(Target {pct}% RH)").format(
            pct=round(cmd.level_pct)
        )

    is_composite_vent = (
        isinstance(adapter, RoomVentilationAdapter) and adapter.extract_entity_id is not None
    )
    extract_eid: str | None = None
    supply_level_pct: float | None = None
    extract_level_pct: float | None = None
    target_supply_pct: float | None = None
    target_extract_pct: float | None = None
    if is_composite_vent and isinstance(adapter, RoomVentilationAdapter):
        vent_info = _build_composite_ventilation_info(
            hass,
            adapter,
            cmd=cmd,
            is_unavailable=is_unavail,
            actual_label=actual_label,
            target_label=target_label,
            labels=labels,
        )
        display_name = vent_info.display_name
        extract_eid = vent_info.extract_entity_id
        actual_is_on = vent_info.actual_is_on
        actual_label = vent_info.actual_label
        target_label = vent_info.target_label
        supply_level_pct = vent_info.supply_level_pct
        extract_level_pct = vent_info.extract_level_pct
        target_supply_pct = vent_info.target_supply_pct
        target_extract_pct = vent_info.target_extract_pct

    # Avoid showing a "diverged" indicator when idle or already flagged unavailable.
    is_converged = True if (cmd is None or is_unavail) else adapter.is_converged_with(cmd)

    limit_payload: ActuatorLimitInfo | None = None
    if (
        cmd is not None
        and cmd.limit is not None
        and not is_unavail
        and not snap.excluded
        and not hold_active
    ):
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
        limit_payload = {
            "kind": cmd.limit.kind,
            "unconstrained_pct": round(cmd.limit.unconstrained_pct, 1),
            "applied_pct": round(cmd.limit.applied_pct, 1),
            "safety_purge_capped": cmd.limit.safety_purge_capped,
            "relevant": (
                cmd.limit.safety_purge_capped or adapter.actuator_id in relevant_limit_ids
            ),
            "setting_entity_id": setting_eid,
        }

    row: ActuatorOverviewDevice = {
        "actuator_id": adapter.actuator_id,
        "name": display_name,
        "scope": scope,
        "scope_label": scope_label,
        "role": display_role,
        "role_label": display_role_label,
        "icon": display_icon,
        "capability_kind": capability,
        "actual_is_on": actual_is_on,
        "actual_level_pct": actual_level_pct,
        "actual_label": actual_label,
        "is_unavailable": is_unavail,
        "has_command": cmd is not None,
        "is_converged": is_converged,
        "target_turn_on": cmd.turn_on if cmd is not None else None,
        "target_level_pct": (
            None
            if (capability == "binary" or cmd is None or cmd.level_pct is None)
            else round(cmd.level_pct, 1)
        ),
        "target_preset_mode": cmd.preset_mode if cmd is not None else None,
        "target_label": target_label,
        "target_hint": target_hint,
        "priority": priority_code(cmd.priority) if cmd is not None else None,
        "reason_key": reason_key,
        "reason_label": reason_label,
        "control_state": control_state,
        "control_state_label": labels.get(f"ctrl_{control_state}", control_state),
        "excluded": snap.excluded,
        "excluded_until": snap.excluded_until.isoformat() if snap.excluded_until else None,
        "manual_hold_until": (
            snap.manual_hold_until.isoformat()
            if (hold_active and snap.manual_hold_until is not None)
            else None
        ),
        "power_w": round(snap.power_w, 1) if snap.power_w is not None else None,
        "power_sensor_entity_id": adapter.power_sensor_entity_id,
        "is_composite_ventilation": is_composite_vent,
        "extract_entity_id": extract_eid,
        "supply_level_pct": supply_level_pct,
        "extract_level_pct": extract_level_pct,
        "target_supply_pct": target_supply_pct,
        "target_extract_pct": target_extract_pct,
    }
    if limit_payload is not None:
        row["limit"] = limit_payload
    capacity_state: ActuatorCapacityState = "ok"
    if not is_unavail and not snap.excluded and not hold_active:
        if limit_payload is not None and limit_payload.get("relevant"):
            capacity_state = "user_limited"
        elif capacity_by_role is not None:
            raw_cap = capacity_by_role.get(adapter.role.value, "ok")
            if raw_cap == "at_capacity":
                if cmd is not None and cmd.turn_on:
                    capacity_state = "at_capacity"
            elif raw_cap == "idle_overshoot":
                capacity_state = "idle_overshoot"
            elif raw_cap == "user_limited" and limit_payload is not None:
                capacity_state = "user_limited"
    row["capacity_state"] = capacity_state
    return row


def _collect_ranked_commands(
    commands: Iterable[ActuatorCommand],
    target: dict[str, ActuatorCommand] | None = None,
) -> dict[str, ActuatorCommand]:
    ranked: dict[str, ActuatorCommand] = target if target is not None else {}
    for cmd in commands:
        prev = ranked.get(cmd.actuator_id)
        if prev is None or command_rank(cmd) < command_rank(prev):
            ranked[cmd.actuator_id] = cmd
    return ranked


def _build_tent_sensor_rows(
    hass: HomeAssistant,
    *,
    entry_data: Mapping[str, Any],
    entry_options: Mapping[str, Any],
    now_utc: datetime,
    lang: str,
    labels: dict[str, str],
) -> list[ActuatorOverviewSensor]:
    """Serialize configured tent climate probes with placement badges for Devices & Control."""
    raw_placements = entry_options.get(CONF_SENSOR_PLACEMENTS)
    placements: Mapping[str, Any] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    temp_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=now_utc,
        sensor_placements=placements,
    )
    rh_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_HUMIDITY_SENSORS, ()),
        now_utc=now_utc,
        sensor_placements=placements,
    )
    rows: list[ActuatorOverviewSensor] = []
    metric_batches: tuple[tuple[ClimateProbeMetric, tuple[Any, ...]], ...] = (
        ("temp", temp_samples),
        ("rh", rh_samples),
    )
    for metric, samples in metric_batches:
        for sample in samples:
            p_val: SensorPlacementKind = sample.placement.value
            if sample.is_stale:
                val_label = labels.get("state_stale", labels["state_unavailable"])
            elif not sample.is_available or sample.value is None:
                val_label = labels["state_unavailable"]
            elif metric == "temp":
                val_label = f"{format_number(sample.value, lang, decimals=1)} °C"
            else:
                val_label = f"{format_number(sample.value, lang, decimals=0)} %"
            rows.append(
                {
                    "entity_id": sample.sensor_id,
                    "name": _friendly_name(hass, sample.sensor_id),
                    "metric": metric,
                    "placement": p_val,
                    "placement_label": t_or(lang, f"sensor_placements.{p_val}", p_val),
                    "is_control": sample.placement is not SensorPlacement.MONITOR_ONLY,
                    "value_label": val_label,
                    "is_unavailable": not sample.is_available,
                    "is_stale": sample.is_stale,
                }
            )
    return rows


def build_actuator_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    scope: str = "all",
) -> ActuatorOverviewPayload:
    """Build live regulated-device overview & exclusion state for ``kraut_control/actuator_overview``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    card_labels: dict[str, str] = t_section(resolved_lang, "actuators_card")
    clean_scope = scope.strip().lower() if isinstance(scope, str) else "all"
    if clean_scope not in _VALID_SCOPES:
        clean_scope = "all"

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "labels": card_labels,
            "devices": [],
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    data = coord.data
    operating_mode = coord.stored_state.operating_mode.value

    tent_cmds: dict[str, ActuatorCommand] = {}
    room_cmds: dict[str, ActuatorCommand] = {}
    if data is not None:
        # Prefer planned_commands so Advisor/Standby rows still display intended targets.
        _collect_ranked_commands(data.result.planned_commands or data.result.commands, tent_cmds)
        _collect_ranked_commands(
            (rt.result.command for rt in data.irrigation_zones.values()),
            tent_cmds,
        )
        if data.room_arbitration is not None:
            _collect_ranked_commands(data.room_arbitration.commands, room_cmds)

    irr_zone_names: dict[str, str] = {}
    for irr_sub in coord.irrigation_zone_subentries:
        act_id = str(irr_sub.data.get("irrigation_actuator", "")).strip()
        if act_id:
            irr_zone_names[act_id] = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title))

    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    lung_sub = coord.lung_room_subentry
    lung_subentry_id = lung_sub.subentry_id if lung_sub is not None else None
    relevant_limit_ids = (
        frozenset(item.actuator_id for item in data.result.limited_actuators if item.relevant)
        if data is not None
        else frozenset()
    )
    capacity_by_role: dict[str, ActuatorCapacityState] = (
        dict(data.result.capacity_states) if data is not None else {}
    )

    devices: list[ActuatorOverviewDevice] = []
    if clean_scope in ("all", "tent"):
        for act_id, adapter in coord.adapters.items():
            is_irrigation = (
                adapter.role is ActuatorRole.IRRIGATION_VALVE or act_id in irr_zone_names
            )
            dev_scope: ActuatorScope = "irrigation" if is_irrigation else "tent"
            dev_scope_label = (
                irr_zone_names.get(act_id, card_labels["scope_irrigation"])
                if is_irrigation
                else card_labels["scope_tent"]
            )
            devices.append(
                _serialize_device_row(
                    hass,
                    adapter,
                    scope=dev_scope,
                    scope_label=dev_scope_label,
                    cmd=tent_cmds.get(act_id),
                    operating_mode=operating_mode,
                    now_utc=now_utc,
                    lang=resolved_lang,
                    labels=card_labels,
                    entity_reg=entity_reg,
                    entry_id=entry.entry_id,
                    lung_subentry_id=lung_subentry_id,
                    entity_map=entity_map,
                    relevant_limit_ids=relevant_limit_ids,
                    capacity_by_role=capacity_by_role,
                )
            )

    lung_room_name = (
        str(lung_sub.data.get(CONF_ROOM_NAME, lung_sub.title)) if lung_sub is not None else None
    )
    lung_room_status_eid = (
        _lookup_entity_id(
            entity_reg,
            entry.entry_id,
            "lung_room_status",
            subentry_id=lung_sub.subentry_id,
            entity_map=entity_map,
        )
        if lung_sub is not None
        else None
    )
    if clean_scope in ("all", "lung_room"):
        room_scope_label = lung_room_name or card_labels["scope_lung_room"]
        # Shared lung-room actuators stay active if any linked tent is in autopilot;
        # only fall back to advisor/standby when arbitration reports all tents idle.
        if data is not None and data.room_arbitration is not None:
            room_operating_mode = (
                OperatingMode.AUTOPILOT.value
                if not data.room_arbitration.all_standby
                else (
                    OperatingMode.ADVISOR.value
                    if operating_mode == OperatingMode.ADVISOR.value
                    else OperatingMode.STANDBY.value
                )
            )
        else:
            room_operating_mode = operating_mode
        for act_id, adapter in coord.room_adapters.items():
            devices.append(
                _serialize_device_row(
                    hass,
                    adapter,
                    scope="lung_room",
                    scope_label=room_scope_label,
                    cmd=room_cmds.get(act_id),
                    operating_mode=room_operating_mode,
                    now_utc=now_utc,
                    lang=resolved_lang,
                    labels=card_labels,
                    entity_reg=entity_reg,
                    entry_id=entry.entry_id,
                    lung_subentry_id=lung_subentry_id,
                    entity_map=entity_map,
                    relevant_limit_ids=relevant_limit_ids,
                    capacity_by_role=capacity_by_role,
                )
            )

    excluded_count = sum(1 for d in devices if d["excluded"])
    manual_hold_count = sum(1 for d in devices if d["control_state"] == "manual_hold")
    sensors = (
        _build_tent_sensor_rows(
            hass,
            entry_data=entry.data,
            entry_options=entry.options,
            now_utc=now_utc,
            lang=resolved_lang,
            labels=card_labels,
        )
        if clean_scope in ("all", "tent")
        else []
    )

    payload: ActuatorOverviewPayload = {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": entry_display_name(entry),
        "language": resolved_lang,
        "operating_mode": operating_mode,
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "lung_room_name": lung_room_name,
        "lung_room_status_entity_id": lung_room_status_eid,
        "excluded_count": excluded_count,
        "manual_hold_count": manual_hold_count,
        "server_now_utc": now_utc.isoformat(),
        "devices": devices,
        "labels": card_labels,
    }
    if sensors:
        payload["sensors"] = sensors
    return payload
