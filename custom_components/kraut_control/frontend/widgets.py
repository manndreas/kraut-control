"""Live WebSocket payload builders for KrautControl Cockpit widgets (24h Light Cycle & Devices)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ..adapters import AcInfinityUisAdapter, HardwareAdapter
from ..const import (
    CONF_GROW_LIGHT,
    CONF_ROOM_NAME,
    CONF_ZONE_NAME,
    DEFAULT_NAME,
    DOMAIN,
)
from ..engine import (
    ActuatorCommand,
    ActuatorRole,
    PriorityTier,
    compute_next_light_transition_utc,
    evaluate_photoperiod_window,
    time_to_minutes,
)
from ..i18n import normalize_language, t_or, t_section
from ..identifiers import entity_unique_id
from ..logbook import priority_code
from ..models import KrautControlConfigEntry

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


def _loaded_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    return [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED
        and entry.disabled_by is None
        and getattr(entry, "runtime_data", None) is not None
    ]


def _resolve_entry_for_widget(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> KrautControlConfigEntry | None:
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    entity_reg = er.async_get(hass)
    if entity_id and (ent_entry := entity_reg.async_get(entity_id.strip())) is not None:
        matched = next(
            (item for item in loaded if item.entry_id == ent_entry.config_entry_id),
            None,
        )
        if matched is not None:
            return matched

    if not growbox or not growbox.strip():
        return loaded[0]

    needle = growbox.strip()
    needle_lower = needle.lower()
    needle_slug = slugify(needle)
    for entry in loaded:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        if entry.entry_id == needle or name.lower() == needle_lower or slugify(name) == needle_slug:
            return entry
    return None


def _lookup_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> str | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    for item in er.async_entries_for_config_entry(entity_reg, entry_id):
        if item.unique_id == uid and item.disabled_by is None:
            return item.entity_id
    return None


def _friendly_name(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    if state is not None:
        friendly = state.attributes.get("friendly_name")
        if isinstance(friendly, str) and friendly.strip():
            return friendly.strip()
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is not None:
        label = reg_entry.name or reg_entry.original_name
        if isinstance(label, str) and label.strip():
            return label.strip()
    return entity_id


def _is_grow_light_dimmable(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return True when a configured grow-light entity supports dimming or steps."""
    if not entity_id:
        return False
    if entity_id.startswith("switch."):
        return False
    if entity_id.startswith(("number.", "select.")):
        return True
    if entity_id.startswith("light."):
        state = hass.states.get(entity_id)
        if state is None:
            return True
        raw_modes = state.attributes.get("supported_color_modes")
        if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
            return any(mode not in ("onoff", "unknown") for mode in raw_modes)
        return True
    return False


def _format_hhmm(minutes_value: float) -> str:
    total = int(round(minutes_value)) % 1440
    return f"{total // 60:02d}:{total % 60:02d}"


def build_light_cycle_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> dict[str, Any]:
    """Build structured 24-hour light-cycle payload for ``kraut_control/light_cycle``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    lc_labels: dict[str, str] = t_section(resolved_lang, "light_cycle")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        empty_msg = (
            dash_labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
            if growbox and growbox.strip()
            else dash_labels["empty_md"]
        )
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "labels": lc_labels,
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)

    data = coord.data
    targets = data.snapshot.targets if data is not None else coord._build_effective_targets()
    cfg = data.snapshot.config if data is not None else coord._build_controller_config()

    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
        local_dt=local_dt,
    )
    next_transition_utc = compute_next_light_transition_utc(
        now_utc=now_utc,
        local_time=local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        local_dt=local_dt,
    )

    if targets.lock_light_off or targets.hours_on <= 0.0:
        mode = "continuous_dark"
        next_action: str | None = None
    elif targets.hours_on >= 24.0:
        mode = "continuous_light"
        next_action = None
    else:
        mode = "normal"
        next_action = "off" if photo_win.is_lights_on else "on"

    grow_light_eid_raw = entry.data.get(CONF_GROW_LIGHT)
    grow_light_eid = (
        grow_light_eid_raw.strip()
        if isinstance(grow_light_eid_raw, str) and grow_light_eid_raw.strip()
        else None
    )
    is_dimmable = _is_grow_light_dimmable(hass, grow_light_eid)
    current_light_pct: float | None = None
    if grow_light_eid is not None and (light_adapter := coord.adapters.get(grow_light_eid)):
        light_snap = light_adapter.read_snapshot(now_utc=now_utc)
        if light_snap.is_on:
            current_light_pct = (
                round(light_snap.level_pct, 1) if light_snap.level_pct is not None else 100.0
            )
        else:
            current_light_pct = 0.0

    lights_on_min = round(time_to_minutes(cfg.lights_on_time), 2)
    lights_off_min = (
        round((lights_on_min + targets.hours_on * 60.0) % 1440.0, 2) if mode == "normal" else None
    )
    quiet_start_min = round(time_to_minutes(cfg.quiet_hours_start), 2)
    quiet_end_min = round(time_to_minutes(cfg.quiet_hours_end), 2)

    insp_until = coord.stored_state.inspection_light_until
    inspection_active = bool(insp_until is not None and insp_until > now_utc)
    safety_codes = {ev.code for ev in data.result.safety_events} if data is not None else set()

    phase_val = coord.stored_state.active_phase.value
    phase_label = t_or(resolved_lang, f"phases.{phase_val}", phase_val)

    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "language": resolved_lang,
        "phase": phase_val,
        "phase_label": phase_label,
        "has_grow_light": grow_light_eid is not None,
        "grow_light_entity_id": grow_light_eid,
        "is_dimmable": is_dimmable,
        "status_entity_id": _lookup_entity_id(entity_reg, entry.entry_id, "status"),
        "phase_entity_id": _lookup_entity_id(entity_reg, entry.entry_id, "growth_phase"),
        "next_transition_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "next_light_transition"
        ),
        "quiet_hours_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "quiet_hours_enabled"
        ),
        "mode": mode,
        "is_lights_on": photo_win.is_lights_on,
        "current_light_pct": current_light_pct,
        "lights_on_time": _format_hhmm(lights_on_min),
        "lights_off_time": _format_hhmm(lights_off_min) if lights_off_min is not None else None,
        "lights_on_minutes": lights_on_min,
        "lights_off_minutes": lights_off_min,
        "hours_on": round(targets.hours_on, 2),
        "hours_off": round(targets.hours_off, 2),
        "lock_light_off": targets.lock_light_off,
        "next_transition_utc": (
            next_transition_utc.isoformat() if next_transition_utc is not None else None
        ),
        "next_transition_local": (
            dt_util.as_local(next_transition_utc).strftime("%H:%M")
            if next_transition_utc is not None
            else None
        ),
        "next_transition_action": next_action,
        "minutes_until_transition": (
            round(photo_win.minutes_until_transition, 2) if mode == "normal" else None
        ),
        "sunrise_ramp_minutes": (
            round(cfg.sunrise_ramp_minutes, 1) if (is_dimmable and mode == "normal") else 0.0
        ),
        "sunset_ramp_minutes": (
            round(cfg.sunset_ramp_minutes, 1) if (is_dimmable and mode == "normal") else 0.0
        ),
        "pre_dark_purge_minutes": (
            round(cfg.pre_dark_purge_minutes, 1) if mode == "normal" else 0.0
        ),
        "in_pre_dark_purge": photo_win.in_pre_dark_purge,
        "quiet_hours_enabled": cfg.quiet_hours_enabled,
        "quiet_hours_start": _format_hhmm(quiet_start_min),
        "quiet_hours_end": _format_hhmm(quiet_end_min),
        "quiet_hours_start_minutes": quiet_start_min,
        "quiet_hours_end_minutes": quiet_end_min,
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "inspection_light_active": inspection_active,
        "thermal_dimming_active": "high_temperature_dimming" in safety_codes,
        "thermal_shutoff_active": "critical_over_temperature" in safety_codes,
        "server_now_utc": now_utc.isoformat(),
        "server_local_minutes": round(time_to_minutes(local_dt.time()), 2),
        "labels": lc_labels,
    }


def _format_actual_state(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    is_on: bool,
    level_pct: float | None,
    is_unavailable: bool,
    labels: dict[str, str],
) -> str:
    if is_unavailable:
        return labels["state_unavailable"]
    if adapter.role is ActuatorRole.SHADING_COVER:
        base = labels["state_closed"] if is_on else labels["state_open"]
        if level_pct is not None:
            return f"{base} ({round(level_pct)}%)"
        return base
    if not is_on:
        return labels["state_off"]
    if isinstance(adapter, AcInfinityUisAdapter) and level_pct is not None:
        st = hass.states.get(adapter.actuator_id)
        if st is not None:
            try:
                raw_step = round(float(st.state))
            except ValueError:
                raw_step = round(level_pct / 10.0)
            return labels["state_step"].format(step=raw_step, pct=round(level_pct))
    if level_pct is not None:
        return f"{labels['state_on']} · {round(level_pct)}%"
    return labels["state_on"]


def _format_target_state(
    cmd: ActuatorCommand | None,
    *,
    role: ActuatorRole,
    labels: dict[str, str],
) -> str:
    if cmd is None:
        return "—"
    if role is ActuatorRole.SHADING_COVER:
        return labels["state_closed"] if cmd.turn_on else labels["state_open"]
    if cmd.preset_mode:
        return cmd.preset_mode
    if not cmd.turn_on:
        return labels["state_off"]
    if cmd.level_pct is not None:
        return f"{round(cmd.level_pct)}%"
    return labels["state_on"]


def _is_adapter_unavailable(hass: HomeAssistant, adapter: HardwareAdapter) -> bool:
    for eid in adapter.watched_entity_ids:
        st = hass.states.get(eid)
        if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return True
    return False


def _command_rank(cmd: ActuatorCommand) -> tuple[int, int, int]:
    is_emerg = cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return (int(cmd.priority) if is_emerg else 10, 0 if cmd.turn_on else 1, int(cmd.priority))


def _serialize_device_row(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    scope: str,
    scope_label: str,
    cmd: ActuatorCommand | None,
    operating_mode: str,
    now_utc: datetime,
    lang: str,
    labels: dict[str, str],
) -> dict[str, Any]:
    snap = adapter.read_snapshot(now_utc=now_utc)
    is_unavail = _is_adapter_unavailable(hass, adapter)
    mode_conflict = (
        isinstance(adapter, AcInfinityUisAdapter) and adapter.has_controller_mode_conflict()
    )
    hold_active = snap.manual_hold_until is not None and snap.manual_hold_until > now_utc

    if snap.excluded:
        control_state = "excluded"
    elif hold_active:
        control_state = "manual_hold"
    elif is_unavail:
        control_state = "unavailable"
    elif mode_conflict:
        control_state = "mode_conflict"
    elif operating_mode == "standby":
        control_state = "standby"
    elif operating_mode == "advisor":
        control_state = "advisor"
    else:
        control_state = "active"

    reason_key: str | None = cmd.reason_key if cmd is not None else None
    if mode_conflict:
        reason_label = t_or(
            lang, "logbook.reasons.controller_mode_conflict", "controller_mode_conflict"
        )
    elif is_unavail:
        reason_label = t_or(lang, "logbook.reasons.actuator_unavailable", "actuator_unavailable")
    elif reason_key:
        base_reason = reason_key.split(":", 1)[0]
        reason_label = t_or(lang, f"logbook.reasons.{base_reason}", base_reason.replace("_", " "))
    elif operating_mode == "standby":
        reason_label = t_or(lang, "logbook.reasons.standby_monitoring", "Standby")
    else:
        reason_label = t_or(lang, "logbook.reasons.idle", "Idle")

    return {
        "actuator_id": adapter.actuator_id,
        "name": _friendly_name(hass, adapter.actuator_id),
        "scope": scope,
        "scope_label": scope_label,
        "role": adapter.role.value,
        "role_label": t_or(lang, f"logbook.roles.{adapter.role.value}", adapter.role.value),
        "icon": _ROLE_ICONS.get(adapter.role, "mdi:cog-outline"),
        "actual_is_on": snap.is_on,
        "actual_level_pct": round(snap.level_pct, 1) if snap.level_pct is not None else None,
        "actual_label": _format_actual_state(
            hass,
            adapter,
            is_on=snap.is_on,
            level_pct=snap.level_pct,
            is_unavailable=is_unavail,
            labels=labels,
        ),
        "is_unavailable": is_unavail,
        "has_command": cmd is not None,
        "target_turn_on": cmd.turn_on if cmd is not None else None,
        "target_level_pct": (
            round(cmd.level_pct, 1) if (cmd is not None and cmd.level_pct is not None) else None
        ),
        "target_preset_mode": cmd.preset_mode if cmd is not None else None,
        "target_label": _format_target_state(cmd, role=adapter.role, labels=labels),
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
    }


def build_actuator_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    scope: str = "all",
) -> dict[str, Any]:
    """Build live regulated-device overview & exclusion state for ``kraut_control/actuator_overview``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    card_labels: dict[str, str] = t_section(resolved_lang, "actuators_card")
    clean_scope = scope.strip().lower() if isinstance(scope, str) else "all"
    if clean_scope not in _VALID_SCOPES:
        clean_scope = "all"

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        empty_msg = (
            dash_labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
            if growbox and growbox.strip()
            else dash_labels["empty_md"]
        )
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "labels": card_labels,
            "devices": [],
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    data = coord.data
    operating_mode = coord.stored_state.operating_mode.value

    tent_cmds: dict[str, ActuatorCommand] = {}
    if data is not None:
        source_cmds = data.result.planned_commands or data.result.commands
        for cmd in source_cmds:
            prev = tent_cmds.get(cmd.actuator_id)
            if prev is None or _command_rank(cmd) < _command_rank(prev):
                tent_cmds[cmd.actuator_id] = cmd
        for rt in data.irrigation_zones.values():
            irr_cmd = rt.result.command
            prev_irr = tent_cmds.get(irr_cmd.actuator_id)
            if prev_irr is None or _command_rank(irr_cmd) < _command_rank(prev_irr):
                tent_cmds[irr_cmd.actuator_id] = irr_cmd

    room_cmds: dict[str, ActuatorCommand] = {}
    if data is not None and data.room_arbitration is not None:
        for rcmd in data.room_arbitration.commands:
            prev_r = room_cmds.get(rcmd.actuator_id)
            if prev_r is None or _command_rank(rcmd) < _command_rank(prev_r):
                room_cmds[rcmd.actuator_id] = rcmd

    irr_zone_names: dict[str, str] = {}
    for irr_sub in coord.irrigation_zone_subentries:
        act_id = str(irr_sub.data.get("irrigation_actuator", "")).strip()
        if act_id:
            irr_zone_names[act_id] = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title))

    devices: list[dict[str, Any]] = []
    if clean_scope in ("all", "tent"):
        for act_id, adapter in coord.adapters.items():
            if adapter.role is ActuatorRole.IRRIGATION_VALVE or act_id in irr_zone_names:
                dev_scope = "irrigation"
                dev_scope_label = irr_zone_names.get(act_id, card_labels["scope_irrigation"])
            else:
                dev_scope = "tent"
                dev_scope_label = card_labels["scope_tent"]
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
                )
            )

    lung_sub = coord.lung_room_subentry
    lung_room_name = (
        str(lung_sub.data.get(CONF_ROOM_NAME, lung_sub.title)) if lung_sub is not None else None
    )
    lung_room_status_eid = (
        _lookup_entity_id(
            entity_reg, entry.entry_id, "lung_room_status", subentry_id=lung_sub.subentry_id
        )
        if lung_sub is not None
        else None
    )
    if clean_scope in ("all", "lung_room"):
        room_scope_label = lung_room_name or card_labels["scope_lung_room"]
        for act_id, adapter in coord.room_adapters.items():
            devices.append(
                _serialize_device_row(
                    hass,
                    adapter,
                    scope="lung_room",
                    scope_label=room_scope_label,
                    cmd=room_cmds.get(act_id),
                    operating_mode=operating_mode,
                    now_utc=now_utc,
                    lang=resolved_lang,
                    labels=card_labels,
                )
            )

    excluded_count = sum(1 for d in devices if d["excluded"])
    manual_hold_count = sum(1 for d in devices if d["control_state"] == "manual_hold")

    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "language": resolved_lang,
        "operating_mode": operating_mode,
        "status_entity_id": _lookup_entity_id(entity_reg, entry.entry_id, "status"),
        "lung_room_name": lung_room_name,
        "lung_room_status_entity_id": lung_room_status_eid,
        "excluded_count": excluded_count,
        "manual_hold_count": manual_hold_count,
        "server_now_utc": now_utc.isoformat(),
        "devices": devices,
        "labels": card_labels,
    }
