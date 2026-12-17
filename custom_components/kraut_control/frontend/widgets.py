"""Live WebSocket payload builders for KrautControl Cockpit widgets (24h Light Cycle & Devices)."""

from __future__ import annotations

import math
from collections.abc import Mapping
from datetime import UTC, datetime, time, timedelta
from typing import Any, Final

from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ..adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HardwareAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    RoomVentilationAdapter,
    SwitchActuatorAdapter,
    ValveActuatorAdapter,
)
from ..const import (
    API_EXPORT_ZIP_BASE_URL,
    API_SNAPSHOTS_BASE_URL,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_ROOM_NAME,
    CONF_TENT_CAMERA,
    CONF_ZONE_NAME,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_NAME,
    DOMAIN,
    JOURNAL_CATEGORIES,
    SNAPSHOTS_SUBDIR_NAME,
)
from ..engine import (
    ActuatorCommand,
    ActuatorRole,
    GrowthPhase,
    PriorityTier,
    compute_next_light_transition_utc,
    evaluate_photoperiod_window,
    time_to_minutes,
)
from ..i18n import normalize_language, t_or, t_section
from ..identifiers import entity_unique_id, friendly_entity_name
from ..logbook import priority_code
from ..models import KrautControlConfigEntry
from ..store import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunSnapshotRecord,
    compute_yield_grams_per_kwh,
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

_FLOWER_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER}
)

_JOURNAL_CATEGORY_ICONS: Final[dict[str, str]] = {
    "note": "mdi:note-text-outline",
    "watering_feeding": "mdi:watering-can-outline",
    "training": "mdi:content-cut",
    "defoliation": "mdi:leaf-off",
    "transplant": "mdi:pot-outline",
    "ipm": "mdi:shield-bug-outline",
    "milestone": "mdi:flag-variant-outline",
}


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


def _build_entry_entity_map(
    entity_reg: er.EntityRegistry,
    entry_id: str,
) -> dict[str, str]:
    return {
        item.unique_id: item.entity_id
        for item in er.async_entries_for_config_entry(entity_reg, entry_id)
        if item.disabled_by is None
    }


def _lookup_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    entity_map: Mapping[str, str] | None = None,
) -> str | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    if entity_map is not None:
        return entity_map.get(uid)
    for item in er.async_entries_for_config_entry(entity_reg, entry_id):
        if item.unique_id == uid and item.disabled_by is None:
            return item.entity_id
    return None


def _friendly_name(hass: HomeAssistant, entity_id: str) -> str:
    return friendly_entity_name(hass, entity_id)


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
    targets = coord.effective_targets()
    cfg = coord.controller_config()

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
    actual_light_is_on: bool | None = None
    current_light_power_w: float | None = None
    light_power_sensor_entity_id: str | None = None
    if grow_light_eid is not None and (light_adapter := coord.adapters.get(grow_light_eid)):
        light_snap = light_adapter.read_snapshot(now_utc=now_utc)
        actual_light_is_on = light_snap.is_on
        if light_snap.is_on:
            current_light_pct = (
                round(light_snap.level_pct, 1) if light_snap.level_pct is not None else 100.0
            )
        else:
            current_light_pct = 0.0
        if light_snap.power_w is not None:
            current_light_power_w = round(light_snap.power_w, 1)
        light_power_sensor_entity_id = light_adapter.power_sensor_entity_id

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
    cur_meta = coord.stored_state.current_run_metadata
    genetics_type = str(cur_meta.genetics_type or entry.data.get(CONF_GENETICS_TYPE, "photoperiod"))

    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "language": resolved_lang,
        "phase": phase_val,
        "phase_label": phase_label,
        "genetics_type": genetics_type,
        "has_grow_light": grow_light_eid is not None,
        "grow_light_entity_id": grow_light_eid,
        "is_dimmable": is_dimmable,
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "phase_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
        ),
        "next_transition_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "next_light_transition", entity_map=entity_map
        ),
        "quiet_hours_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "quiet_hours_enabled", entity_map=entity_map
        ),
        "mode": mode,
        "is_lights_on": photo_win.is_lights_on,
        "actual_light_is_on": actual_light_is_on,
        "current_light_pct": current_light_pct,
        "current_light_power_w": current_light_power_w,
        "light_power_sensor_entity_id": light_power_sensor_entity_id,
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


def _entity_features(state: State | None) -> int:
    if state is None:
        return 0
    raw = state.attributes.get("supported_features", 0)
    return int(raw) if isinstance(raw, int) else 0


def _adapter_capability_kind(hass: HomeAssistant, adapter: HardwareAdapter) -> str:
    """Classify an adapter's honest UI readout capability (``binary``, ``variable``, ``humidity``, ``temperature``)."""
    if isinstance(adapter, SwitchActuatorAdapter):
        return "binary"
    if isinstance(adapter, HumidifierActuatorAdapter):
        return "humidity"
    if isinstance(adapter, ClimateActuatorAdapter):
        return "temperature"
    if isinstance(adapter, LightActuatorAdapter):
        return "variable" if _is_grow_light_dimmable(hass, adapter.actuator_id) else "binary"
    if isinstance(adapter, FanActuatorAdapter):
        state = hass.states.get(adapter.actuator_id)
        if state is None:
            return "binary"
        return (
            "variable" if bool(_entity_features(state) & FanEntityFeature.SET_SPEED) else "binary"
        )
    if isinstance(adapter, ValveActuatorAdapter):
        state = hass.states.get(adapter.actuator_id)
        if state is None:
            return "binary"
        return (
            "variable"
            if bool(_entity_features(state) & ValveEntityFeature.SET_POSITION)
            else "binary"
        )
    if isinstance(adapter, CoverActuatorAdapter):
        state = hass.states.get(adapter.actuator_id)
        if state is None:
            return "binary"
        has_pos = bool(_entity_features(state) & CoverEntityFeature.SET_POSITION) or (
            state.attributes.get("current_position") is not None
        )
        return "variable" if has_pos else "binary"
    if isinstance(adapter, RoomVentilationAdapter):
        if adapter.primary_entity_id.startswith(("select.", "number.")):
            return "variable"
        state = hass.states.get(adapter.primary_entity_id)
        if state is None:
            return "variable"
        has_speed = bool(_entity_features(state) & FanEntityFeature.SET_SPEED) or (
            state.attributes.get("percentage") is not None
        )
        return "variable" if has_speed else "binary"
    return "variable"


def _read_vent_channel_pct(hass: HomeAssistant, entity_id: str) -> tuple[bool, float | None]:
    """Read ``(is_on, level_pct)`` for a single ventilation supply/extract entity."""
    st = hass.states.get(entity_id)
    if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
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
        min_v = float(raw_min) if isinstance(raw_min, (int, float)) else 0.0
        max_v = float(raw_max) if isinstance(raw_max, (int, float)) else 100.0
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
    if isinstance(adapter, AcInfinityUisAdapter) and level_pct is not None:
        st = hass.states.get(adapter.actuator_id)
        if st is not None:
            try:
                raw_step = round(float(st.state))
            except ValueError:
                raw_step = round(level_pct / 10.0)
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
        if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return True
    return False


def _command_rank(cmd: ActuatorCommand) -> tuple[int, int, int]:
    is_emerg = cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return (int(cmd.priority) if is_emerg else 10, 0 if cmd.turn_on else 1, int(cmd.priority))


def _format_composite_vent_target(
    target_supply_pct: float,
    target_extract_pct: float,
    labels: dict[str, str],
) -> str:
    """Format composite supply/extract ventilation target (symmetric or P8 negative-pressure)."""
    if round(target_supply_pct) != round(target_extract_pct):
        return labels.get("vent_in_out", "In {supply}% · Out {extract}%").format(
            supply=round(target_supply_pct),
            extract=round(target_extract_pct),
        )
    return f"{round(target_supply_pct)}%"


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

    display_role = adapter.role.value
    display_role_label = t_or(lang, f"logbook.roles.{adapter.role.value}", adapter.role.value)
    display_icon = _ROLE_ICONS.get(adapter.role, "mdi:cog-outline")
    if isinstance(adapter, ClimateActuatorAdapter) and adapter.is_dual_mode:
        live_st = hass.states.get(adapter.actuator_id)
        live_mode = live_st.state if live_st is not None else None
        if (cmd is not None and cmd.turn_on and cmd.role is ActuatorRole.HEATER) or (
            live_mode == "heat"
        ):
            display_role = ActuatorRole.HEATER.value
            display_role_label = t_or(lang, "logbook.roles.heater", "Heater")
            display_icon = _ROLE_ICONS[ActuatorRole.HEATER]
        elif (cmd is not None and cmd.turn_on and cmd.role is ActuatorRole.COOLER) or (
            live_mode == "cool"
        ):
            display_role = ActuatorRole.COOLER.value
            display_role_label = t_or(lang, "logbook.roles.cooler", "Cooler")
            display_icon = _ROLE_ICONS[ActuatorRole.COOLER]
        else:
            display_role = "room_climate"
            display_role_label = t_or(lang, "logbook.roles.room_climate", "Room climate")
            display_icon = "mdi:thermostat"

    capability = _adapter_capability_kind(hass, adapter)
    display_name = _friendly_name(hass, adapter.actuator_id)
    is_composite_vent = (
        isinstance(adapter, RoomVentilationAdapter) and adapter.extract_entity_id is not None
    )
    extract_eid: str | None = None
    supply_level_pct: float | None = None
    extract_level_pct: float | None = None
    target_supply_pct: float | None = None
    target_extract_pct: float | None = None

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

    if is_composite_vent and isinstance(adapter, RoomVentilationAdapter):
        extract_eid = adapter.extract_entity_id
        display_name = labels.get("ventilation_composite_name", "Room ventilation (Supply/Extract)")
        supply_on, supply_level_pct = _read_vent_channel_pct(hass, adapter.primary_entity_id)
        extract_on, extract_level_pct = (
            _read_vent_channel_pct(hass, extract_eid) if extract_eid is not None else (False, None)
        )
        actual_is_on = supply_on or extract_on
        if cmd is not None:
            if not cmd.turn_on:
                target_supply_pct = 0.0
                target_extract_pct = 0.0
            elif cmd.level_pct is not None:
                target_supply_pct = round(cmd.level_pct, 1)
                target_extract_pct = round(
                    cmd.secondary_level_pct
                    if cmd.secondary_level_pct is not None
                    else cmd.level_pct,
                    1,
                )
        if not is_unavail:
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

    is_converged = True if (cmd is None or is_unavail) else adapter.is_converged_with(cmd)

    return {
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

    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    lung_sub = coord.lung_room_subentry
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


def _snapshot_api_url(entry_id: str, rel_path: str | None) -> str | None:
    if not rel_path or not rel_path.strip():
        return None
    cleaned = rel_path.strip().lstrip("/")
    return f"{API_SNAPSHOTS_BASE_URL}/{entry_id}/{cleaned}"


def _serialize_snapshot_item(
    entry_id: str,
    rec: RunSnapshotRecord,
    *,
    lang: str,
) -> dict[str, Any]:
    return {
        "captured_at": rec.captured_at.isoformat(),
        "file_path": rec.file_path,
        "image_url": _snapshot_api_url(entry_id, rec.file_path),
        "run_day": rec.run_day,
        "phase": rec.phase,
        "phase_label": t_or(lang, f"phases.{rec.phase}", rec.phase),
        "phase_day": rec.phase_day,
        "slot_key": rec.slot_key,
        "canopy_temp_c": rec.canopy_temp_c,
        "canopy_rh_pct": rec.canopy_rh_pct,
        "leaf_vpd_kpa": rec.leaf_vpd_kpa,
    }


def _serialize_timeline_items(
    *,
    entry_id: str,
    phases: list[PhaseRecord] | tuple[PhaseRecord, ...],
    journal: list[RunJournalEntry] | tuple[RunJournalEntry, ...],
    snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...],
    lang: str,
    labels: dict[str, str],
) -> list[dict[str, Any]]:
    """Merge phase milestones, journal notes, and standalone snapshots chronologically."""
    items: list[dict[str, Any]] = []
    linked_snapshot_paths = {j.snapshot_path for j in journal if j.snapshot_path}

    for idx, ph in enumerate(phases):
        items.append(
            {
                "id": f"phase-{idx}-{int(ph.started_at.timestamp())}",
                "kind": "phase",
                "timestamp_utc": ph.started_at.isoformat(),
                "phase": ph.phase,
                "phase_label": t_or(lang, f"phases.{ph.phase}", ph.phase),
                "duration_days": ph.duration_days,
                "ended_at": ph.ended_at.isoformat() if ph.ended_at is not None else None,
                "custom_recipe_name": ph.custom_recipe_name,
            }
        )

    for j_entry in journal:
        items.append(
            {
                "id": f"journal-{j_entry.entry_id}",
                "entry_id": j_entry.entry_id,
                "kind": "journal",
                "timestamp_utc": j_entry.timestamp_utc.isoformat(),
                "run_day": j_entry.run_day,
                "phase": j_entry.phase,
                "phase_label": t_or(lang, f"phases.{j_entry.phase}", j_entry.phase),
                "phase_day": j_entry.phase_day,
                "category": j_entry.category,
                "category_label": labels.get(f"cat_{j_entry.category}", j_entry.category),
                "category_icon": _JOURNAL_CATEGORY_ICONS.get(
                    j_entry.category, "mdi:note-text-outline"
                ),
                "text": j_entry.text,
                "canopy_temp_c": j_entry.canopy_temp_c,
                "canopy_rh_pct": j_entry.canopy_rh_pct,
                "leaf_vpd_kpa": j_entry.leaf_vpd_kpa,
                "snapshot_path": j_entry.snapshot_path,
                "image_url": _snapshot_api_url(entry_id, j_entry.snapshot_path),
            }
        )

    for idx, snap in enumerate(snapshots):
        if snap.file_path in linked_snapshot_paths:
            continue
        items.append(
            {
                "id": f"snap-{idx}-{int(snap.captured_at.timestamp())}",
                "kind": "snapshot",
                "timestamp_utc": snap.captured_at.isoformat(),
                "run_day": snap.run_day,
                "phase": snap.phase,
                "phase_label": t_or(lang, f"phases.{snap.phase}", snap.phase),
                "phase_day": snap.phase_day,
                "slot_key": snap.slot_key,
                "canopy_temp_c": snap.canopy_temp_c,
                "canopy_rh_pct": snap.canopy_rh_pct,
                "leaf_vpd_kpa": snap.leaf_vpd_kpa,
                "file_path": snap.file_path,
                "image_url": _snapshot_api_url(entry_id, snap.file_path),
            }
        )

    items.sort(key=_timeline_sort_key, reverse=True)
    return items


def _timeline_sort_key(item: dict[str, Any]) -> float:
    raw_ts = item.get("timestamp_utc")
    if isinstance(raw_ts, str) and raw_ts:
        parsed = dt_util.parse_datetime(raw_ts)
        if parsed is not None:
            return parsed.timestamp()
    return 0.0


def resolve_active_timelapse_rel_path(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> str | None:
    """Return the relative export path of the active run's ``timelapse.gif``, if resolved."""
    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return None
    gb_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    gb_slug = slugify(gb_name) or "growbox"
    cur_run_slug = slugify(entry.runtime_data.coordinator.stored_state.current_run_id) or "run"
    return f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{cur_run_slug}/timelapse.gif"


def build_journal_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    run_id: str | None = None,
    active_timelapse_exists: bool = False,
) -> dict[str, Any]:
    """Build grow-journal, photo-timeline, and run-history payload for ``kraut_control/journal``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    card_labels: dict[str, str] = t_section(resolved_lang, "journal_card")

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
            "runs": [],
            "timeline": [],
            "snapshots": [],
        }

    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    gb_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    gb_slug = slugify(gb_name) or "growbox"

    counters = state.counters
    active_total_days = (
        max(1, int((now_utc - counters.run_started_at).total_seconds() // 86400) + 1)
        if counters.run_started_at is not None
        else 1
    )
    active_flower_days = 0
    if state.active_phase in _FLOWER_PHASES:
        anchor = state.flower_started_at or counters.phase_started_at
        if anchor is not None:
            active_flower_days = max(1, int((now_utc - anchor).total_seconds() // 86400) + 1)
    total_active_flower_days = max(0, state.completed_flower_days) + active_flower_days
    price = max(
        0.0,
        float(
            entry.options.get(
                CONF_ELECTRICITY_PRICE_PER_KWH,
                DEFAULT_ELECTRICITY_PRICE_PER_KWH,
            )
        ),
    )
    active_kwh = round(counters.energy_kwh_current_run, 2)
    currency = str(getattr(hass.config, "currency", None) or "EUR")

    cur_run_slug = slugify(state.current_run_id) or "run"
    cur_tl_rel = f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{cur_run_slug}/timelapse.gif"
    cur_has_tl = bool(active_timelapse_exists)

    cur_meta = state.current_run_metadata
    active_summary = {
        "run_id": state.current_run_id,
        "run_number": max(1, state.run_counter),
        "run_name": state.current_run_name or cur_meta.run_name,
        "status": "active",
        "active_phase": state.active_phase.value,
        "active_phase_label": t_or(
            resolved_lang, f"phases.{state.active_phase.value}", state.active_phase.value
        ),
        "genetics_type": str(
            cur_meta.genetics_type or entry.data.get(CONF_GENETICS_TYPE, "photoperiod")
        ),
        "cultivar": cur_meta.cultivar,
        "breeder": cur_meta.breeder,
        "plant_count": cur_meta.plant_count,
        "substrate_note": cur_meta.substrate_note,
        "dry_yield_grams": cur_meta.dry_yield_grams,
        "yield_grams_per_kwh": compute_yield_grams_per_kwh(
            cur_meta.dry_yield_grams, counters.energy_kwh_current_run
        ),
        "started_at": (
            counters.run_started_at.isoformat() if counters.run_started_at is not None else None
        ),
        "finished_at": None,
        "total_days": active_total_days,
        "flower_days": total_active_flower_days,
        "total_energy_kwh": active_kwh,
        "estimated_cost": round(active_kwh * price, 2),
        "currency": currency,
        "average_stability_score": (
            round(counters.run_stability_sum_hours / counters.run_stability_hours, 1)
            if counters.run_stability_hours > 0.0
            else round(counters.stability_score_ema, 1)
        ),
        "journal_count": len(state.current_run_journal),
        "snapshot_count": len(state.current_run_snapshots),
        "has_timelapse": cur_has_tl,
        "timelapse_url": _snapshot_api_url(entry.entry_id, cur_tl_rel) if cur_has_tl else None,
        "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/{state.current_run_id}",
        "notes": None,
    }

    archived_list: list[LastRunSummary] = list(state.run_history)
    if not archived_list and state.last_run_summary is not None:
        archived_list = [state.last_run_summary]

    archived_summaries: list[dict[str, Any]] = []
    archived_by_id: dict[str, LastRunSummary] = {}
    for run in reversed(archived_list):
        archived_by_id[run.run_id.lower()] = run
        tl_rel = run.timelapse_path
        has_tl = bool(tl_rel)
        archived_summaries.append(
            {
                "run_id": run.run_id,
                "run_number": run.run_number,
                "run_name": run.run_name,
                "status": "completed",
                "active_phase": None,
                "active_phase_label": None,
                "genetics_type": run.genetics_type,
                "cultivar": run.cultivar,
                "breeder": run.breeder,
                "plant_count": run.plant_count,
                "substrate_note": run.substrate_note,
                "dry_yield_grams": run.dry_yield_grams,
                "yield_grams_per_kwh": run.yield_grams_per_kwh,
                "started_at": run.started_at.isoformat() if run.started_at is not None else None,
                "finished_at": run.finished_at.isoformat(),
                "total_days": run.total_days,
                "flower_days": run.flower_days,
                "drying_days": run.drying_days,
                "total_energy_kwh": round(run.total_energy_kwh, 2),
                "estimated_cost": run.estimated_cost,
                "currency": run.currency or currency,
                "average_stability_score": run.average_stability_score,
                "journal_count": len(run.journal),
                "snapshot_count": len(run.snapshots),
                "has_timelapse": has_tl,
                "timelapse_url": _snapshot_api_url(entry.entry_id, tl_rel) if has_tl else None,
                "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/{run.run_id}",
                "notes": run.notes,
            }
        )

    runs = [active_summary, *archived_summaries]

    requested_id = run_id.strip().lower() if isinstance(run_id, str) and run_id.strip() else None
    if requested_id is not None and requested_id in archived_by_id:
        chosen_archived = archived_by_id[requested_id]
        selected_summary = next(
            item for item in archived_summaries if item["run_id"].lower() == requested_id
        )
        selected_phases: list[PhaseRecord] | tuple[PhaseRecord, ...] = chosen_archived.phase_history
        selected_journal: list[RunJournalEntry] | tuple[RunJournalEntry, ...] = (
            chosen_archived.journal
        )
        selected_snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...] = (
            chosen_archived.snapshots
        )
    else:
        selected_summary = active_summary
        selected_phases = state.current_run_phase_history
        if not selected_phases and counters.phase_started_at is not None:
            selected_phases = [
                PhaseRecord(phase=state.active_phase.value, started_at=counters.phase_started_at)
            ]
        selected_journal = state.current_run_journal
        selected_snapshots = state.current_run_snapshots

    raw_cam = entry.options.get(CONF_TENT_CAMERA)
    has_camera = isinstance(raw_cam, str) and bool(raw_cam.strip())
    targets = coord.effective_targets()
    cfg = coord.controller_config()
    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        local_dt=local_dt,
    )

    categories = [
        {
            "id": cat,
            "label": card_labels.get(f"cat_{cat}", cat),
            "icon": _JOURNAL_CATEGORY_ICONS.get(cat, "mdi:note-text-outline"),
        }
        for cat in JOURNAL_CATEGORIES
    ]

    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": gb_name,
        "language": resolved_lang,
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "phase_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
        ),
        "has_camera": has_camera,
        "is_lights_on": photo_win.is_lights_on,
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "can_capture_snapshot_now": has_camera and photo_win.is_lights_on,
        "has_latest_snapshot": bool(state.current_run_snapshots),
        "runs": runs,
        "selected_run": selected_summary,
        "export_zip_url": selected_summary["export_zip_url"],
        "export_zip_all_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/all",
        "phases": [
            {
                "phase": ph.phase,
                "phase_label": t_or(resolved_lang, f"phases.{ph.phase}", ph.phase),
                "started_at": ph.started_at.isoformat(),
                "ended_at": ph.ended_at.isoformat() if ph.ended_at is not None else None,
                "duration_days": ph.duration_days,
                "custom_recipe_name": ph.custom_recipe_name,
            }
            for ph in selected_phases
        ],
        "snapshots": [
            _serialize_snapshot_item(entry.entry_id, snap, lang=resolved_lang)
            for snap in selected_snapshots
        ],
        "timeline": _serialize_timeline_items(
            entry_id=entry.entry_id,
            phases=selected_phases,
            journal=selected_journal,
            snapshots=selected_snapshots,
            lang=resolved_lang,
            labels=card_labels,
        ),
        "categories": categories,
        "labels": card_labels,
    }


def build_nav_summary_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> dict[str, Any]:
    """Build compact live summary counters for ``custom:kraut-control-nav-card`` (W-51)."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    nav_labels: dict[str, str] = t_section(resolved_lang, "nav_card")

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
            "labels": nav_labels,
        }

    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    counters = coord.data.result.counters if coord.data is not None else state.counters
    now_utc = dt_util.utcnow()
    run_day = (
        max(1, int((now_utc - counters.run_started_at).total_seconds() // 86400) + 1)
        if counters.run_started_at is not None
        else 1
    )
    raw_cam = entry.options.get(CONF_TENT_CAMERA)
    has_camera = isinstance(raw_cam, str) and bool(raw_cam.strip())

    devices_total = 0
    devices_active = 0
    devices_paused = 0
    devices_fault = 0
    actuator_entity_ids: list[str] = []
    for adapter in coord.adapters.values():
        devices_total += 1
        actuator_entity_ids.append(adapter.actuator_id)
        snap = adapter.read_snapshot(now_utc=now_utc)
        is_unavail = _is_adapter_unavailable(hass, adapter)
        mode_conflict = (
            isinstance(adapter, AcInfinityUisAdapter) and adapter.has_controller_mode_conflict()
        )
        hold_active = snap.manual_hold_until is not None and snap.manual_hold_until > now_utc
        if snap.excluded or hold_active:
            devices_paused += 1
        if is_unavail or mode_conflict:
            devices_fault += 1
        elif snap.is_on:
            devices_active += 1

    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "language": resolved_lang,
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "run_day_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "run_day", entity_map=entity_map
        ),
        "phase_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
        ),
        "run_day": run_day,
        "snapshot_count": len(state.current_run_snapshots),
        "journal_count": len(state.current_run_journal),
        "has_camera": has_camera,
        "devices_total": devices_total,
        "devices_active": devices_active,
        "devices_paused": devices_paused,
        "devices_fault": devices_fault,
        "actuator_entity_ids": actuator_entity_ids,
        "labels": nav_labels,
    }


def _compute_dark_intervals_utc(
    *,
    now_utc: datetime,
    local_dt: datetime,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool,
    lookback_days: int = 8,
) -> list[list[str]]:
    """Compute DST-exact UTC ``[start, end]`` dark-period intervals for the lookback window."""
    window_start = now_utc - timedelta(days=lookback_days)
    if lock_light_off or hours_on <= 0.0:
        return [[window_start.isoformat(), now_utc.isoformat()]]
    if hours_on >= 24.0:
        return []

    tz = local_dt.tzinfo or UTC
    base_date = local_dt.date()
    intervals: list[list[str]] = []
    for day_offset in range(-lookback_days - 1, 2):
        day = base_date + timedelta(days=day_offset)
        on_utc = datetime.combine(day, lights_on_time, tzinfo=tz).astimezone(UTC)
        off_utc = on_utc + timedelta(hours=hours_on)
        next_on_utc = datetime.combine(
            day + timedelta(days=1), lights_on_time, tzinfo=tz
        ).astimezone(UTC)
        if next_on_utc <= off_utc:
            continue
        clipped_start = max(off_utc, window_start)
        clipped_end = min(next_on_utc, now_utc)
        if clipped_end > clipped_start:
            intervals.append([clipped_start.isoformat(), clipped_end.isoformat()])
    return intervals


def build_climate_targets_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> dict[str, Any]:
    """Build target bands, entity IDs, and photoperiod shading for ``climate-chart-card`` (W-06)."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    chart_labels: dict[str, str] = t_section(resolved_lang, "climate_chart")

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
            "labels": chart_labels,
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)

    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    targets = coord.effective_targets()
    cfg = coord.controller_config()

    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
        local_dt=local_dt,
    )
    if targets.lock_light_off or targets.hours_on <= 0.0:
        mode = "continuous_dark"
    elif targets.hours_on >= 24.0:
        mode = "continuous_light"
    else:
        mode = "normal"

    dark_intervals = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=local_dt,
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
    )
    utc_offset = local_dt.utcoffset()
    tz_offset_minutes = int(utc_offset.total_seconds() // 60) if utc_offset is not None else 0

    phase_val = coord.stored_state.active_phase.value
    phase_label = t_or(resolved_lang, f"phases.{phase_val}", phase_val)

    live: dict[str, float | None] = {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    if coord.data is not None:
        gb = coord.data.snapshot.growbox
        metrics = coord.data.result.growbox_metrics
        if metrics is not None:
            live["vpd_kpa"] = round(metrics.leaf_vpd_kpa, 2)
        if gb.temperature_c is not None:
            live["temp_c"] = round(gb.temperature_c, 1)
        if gb.relative_humidity_pct is not None:
            live["rh_pct"] = round(gb.relative_humidity_pct, 1)

    vpd_band = (
        [round(targets.target_leaf_vpd_kpa.low, 2), round(targets.target_leaf_vpd_kpa.high, 2)]
        if targets.target_leaf_vpd_kpa is not None
        else None
    )

    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "language": resolved_lang,
        "phase": phase_val,
        "phase_label": phase_label,
        "entities": {
            "vpd": _lookup_entity_id(entity_reg, entry.entry_id, "leaf_vpd", entity_map=entity_map),
            "temp": _lookup_entity_id(
                entity_reg, entry.entry_id, "canopy_temperature", entity_map=entity_map
            ),
            "rh": _lookup_entity_id(
                entity_reg, entry.entry_id, "canopy_humidity", entity_map=entity_map
            ),
            "status": _lookup_entity_id(
                entity_reg, entry.entry_id, "status", entity_map=entity_map
            ),
            "phase": _lookup_entity_id(
                entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
            ),
        },
        "live": live,
        "targets": {
            "vpd_kpa": vpd_band,
            "day_temp_c": [round(targets.day_temp_c.low, 1), round(targets.day_temp_c.high, 1)],
            "night_temp_c": [
                round(targets.night_temp_c.low, 1),
                round(targets.night_temp_c.high, 1),
            ],
            "rh_pct": [round(targets.target_rh_pct.low, 1), round(targets.target_rh_pct.high, 1)],
            "hard_max_rh_pct": round(targets.effective_max_rh_pct, 1),
            "akf_cap_active": bool(targets.akf_rh_cap_active),
        },
        "photoperiod": {
            "mode": mode,
            "is_lights_on": photo_win.is_lights_on,
            "lights_on_minutes": round(time_to_minutes(cfg.lights_on_time), 2),
            "hours_on": round(targets.hours_on, 2),
            "tz_offset_minutes": tz_offset_minutes,
        },
        "dark_intervals": dark_intervals,
        "server_now_utc": now_utc.isoformat(),
        "labels": chart_labels,
    }
