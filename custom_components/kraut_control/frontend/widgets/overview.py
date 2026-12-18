"""Live Mission-Control growbox overview widget payload builder."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ...adapters import SwitchedDimmerAdapter
from ...const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_NAME,
    CONF_GROW_LIGHT,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TENT_CAMERA,
    CONF_ZONE_NAME,
    DASHBOARD_URL_PATH,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_NAME,
    DEFAULT_SHOW_FIELD_GUIDE,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
)
from ...engine import (
    ControllerStatus,
    GrowthPhase,
    OperatingMode,
    evaluate_photoperiod_window,
)
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import friendly_entity_name, strip_actuator_role_prefix
from ...telemetry import opt_str as _opt_str
from ...telemetry import safe_float
from .climate import _is_entity_unavailable
from .common import (
    _build_entry_entity_map,
    _is_grow_light_dimmable,
    _loaded_entries,
    _lookup_entity_id,
    _not_found_payload,
    _resolve_entry_for_widget,
)
from .light_cycle import _read_light_telemetry
from .run_overview import _classify_stability_level, _days_since

_SEVERITY_ORDER: dict[str, int] = {"error": 0, "warning": 1, "info": 2}


def _format_mold_alert_detail(
    *,
    lang: str,
    rh_pct: float,
    max_rh_pct: float,
    condensation_risk: bool,
    dew_point_spread_c: float,
    min_dew_point_spread_c: float,
) -> str:
    """Format concise RH ceiling / dew-point margin detail matching ``binary_sensor.py``."""
    parts: list[str] = []
    if rh_pct > max_rh_pct:
        parts.append(
            t_or(
                lang,
                "status_card.alert_detail_rh_ceiling",
                "{rh}% RH > max {max}%",
            ).format(rh=f"{rh_pct:.1f}", max=f"{max_rh_pct:.0f}")
        )
    if condensation_risk:
        parts.append(
            t_or(
                lang,
                "status_card.alert_detail_dew_spread",
                "Dew-point spread {spread} °C < {min} °C",
            ).format(spread=f"{dew_point_spread_c:.1f}", min=f"{min_dew_point_spread_c:.1f}")
        )
    return " · ".join(parts)


def _classify_overview_metric(
    *,
    value: float | None,
    unavailable: bool,
    band: tuple[float, float] | None,
    hard_max: float | None = None,
) -> str:
    """Classify a live climate reading against its active target band and optional hard ceiling."""
    if unavailable or value is None:
        return "unavailable"
    if hard_max is not None and value > hard_max:
        return "above_ceiling"
    if band is None:
        return "neutral"
    low, high = band
    if value < low:
        return "below"
    if value > high:
        return "above"
    return "in_range"


def _resolve_navigation_path(hass: HomeAssistant, entry_id: str) -> str:
    """Compute the canonical KrautControl dashboard URL path matching ``_build_entry_paths``."""
    loaded = _loaded_entries(hass)
    used_paths: set[str] = set()
    if len(loaded) >= 2:
        used_paths.add("overview")
    if any(item.runtime_data.coordinator.lung_room_subentry is not None for item in loaded):
        used_paths.add(LUNG_ROOMS_VIEW_PATH)
    if any(
        bool(item.options.get(CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE)) for item in loaded
    ):
        used_paths.add(FIELD_GUIDE_VIEW_PATH)

    def _triple_free(base: str) -> bool:
        return (
            base not in used_paths
            and f"{base}-journal" not in used_paths
            and f"{base}-devices" not in used_paths
        )

    for item in loaded:
        item_name = str(item.data.get(CONF_NAME, item.title or DEFAULT_NAME))
        base = slugify(item_name) or item.entry_id.lower()
        if _triple_free(base):
            view_path = base
        else:
            cand = f"{base}-{item.entry_id[-6:].lower()}"
            view_path = cand if _triple_free(cand) else f"{base}-{item.entry_id.lower()}"
        used_paths.update((view_path, f"{view_path}-journal", f"{view_path}-devices"))
        if item.entry_id == entry_id:
            return f"/{DASHBOARD_URL_PATH}/{view_path}"
    return f"/{DASHBOARD_URL_PATH}"


def _build_active_alerts(
    *,
    resolved_lang: str,
    status_labels: dict[str, str],
    overview_labels: dict[str, str],
    coord: Any,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    data: Any,
) -> list[dict[str, Any]]:
    """Collect active P0/P1 growbox alerts sorted by severity."""
    if data is None:
        return []

    alerts: list[dict[str, Any]] = []
    targets = data.snapshot.targets
    grow_metrics = data.result.growbox_metrics

    if any(ev.code == "flowering_dark_period_door_open" for ev in data.result.safety_events):
        alerts.append(
            {
                "kind": "dark_period_light_leak",
                "severity": "error",
                "title": status_labels["alert_dark_period_light_leak"],
                "detail": "",
                "entity_id": _lookup_entity_id(
                    entity_reg, entry_id, "dark_period_light_leak", entity_map=entity_map
                ),
            }
        )

    if not data.in_startup_grace and data.device_fault_reasons:
        summary = ", ".join(
            t_or(resolved_lang, f"logbook.reasons.{reason}", reason)
            for reason in data.device_fault_reasons
        )
        alerts.append(
            {
                "kind": "device_fault",
                "severity": "error",
                "title": status_labels["alert_device_fault"],
                "detail": summary,
                "entity_id": _lookup_entity_id(
                    entity_reg, entry_id, "device_fault", entity_map=entity_map
                ),
            }
        )

    if grow_metrics is not None and (
        grow_metrics.condensation_risk
        or grow_metrics.relative_humidity_pct > targets.effective_max_rh_pct
    ):
        detail = _format_mold_alert_detail(
            lang=resolved_lang,
            rh_pct=grow_metrics.relative_humidity_pct,
            max_rh_pct=targets.effective_max_rh_pct,
            condensation_risk=grow_metrics.condensation_risk,
            dew_point_spread_c=grow_metrics.leaf_dew_point_spread_c,
            min_dew_point_spread_c=targets.min_dew_point_spread_c,
        )
        alerts.append(
            {
                "kind": "condensation_risk",
                "severity": "error",
                "title": status_labels["alert_condensation_risk"],
                "detail": detail,
                "entity_id": _lookup_entity_id(
                    entity_reg, entry_id, "condensation_risk", entity_map=entity_map
                ),
            }
        )

    lung_sub = coord.lung_room_subentry
    lung_metrics = data.result.lung_room_metrics
    if lung_sub is not None and lung_metrics is not None:
        max_room_rh = (
            data.room_arbitration.effective_max_room_rh_pct
            if data.room_arbitration is not None
            else data.snapshot.config.lung_room_max_rh_pct
        )
        if lung_metrics.condensation_risk or lung_metrics.relative_humidity_pct > max_room_rh:
            room_detail = _format_mold_alert_detail(
                lang=resolved_lang,
                rh_pct=lung_metrics.relative_humidity_pct,
                max_rh_pct=max_room_rh,
                condensation_risk=lung_metrics.condensation_risk,
                dew_point_spread_c=lung_metrics.leaf_dew_point_spread_c,
                min_dew_point_spread_c=targets.min_dew_point_spread_c,
            )
            alerts.append(
                {
                    "kind": "lung_room_mold_risk",
                    "severity": "error",
                    "title": status_labels["alert_lung_room_mold_risk"],
                    "detail": room_detail,
                    "entity_id": _lookup_entity_id(
                        entity_reg,
                        entry_id,
                        "lung_room_mold_risk",
                        subentry_id=lung_sub.subentry_id,
                        entity_map=entity_map,
                    ),
                    "navigation_path": LUNG_ROOMS_VIEW_PATH,
                }
            )

    for irr_sub in coord.irrigation_zone_subentries:
        sid = irr_sub.subentry_id
        rt = data.irrigation_zones.get(sid)
        if rt is None or rt.result.state.locked_status is None:
            continue
        zone_name = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title)).strip()
        base_title = status_labels["alert_irrigation_lockout"]
        lock_key = rt.result.state.locked_status.value
        alerts.append(
            {
                "kind": "irrigation_lockout",
                "severity": "error",
                "title": f"{base_title} · {zone_name}" if zone_name else base_title,
                "detail": t_or(resolved_lang, f"repairs.lockout_reasons.{lock_key}", lock_key),
                "entity_id": _lookup_entity_id(
                    entity_reg,
                    entry_id,
                    "irrigation_lockout",
                    subentry_id=sid,
                    entity_map=entity_map,
                ),
            }
        )

    if data.sensor_degraded and not data.in_startup_grace:
        alerts.append(
            {
                "kind": "sensor_degraded",
                "severity": "warning",
                "title": status_labels["alert_sensor_degraded"],
                "detail": "",
                "entity_id": _lookup_entity_id(
                    entity_reg, entry_id, "sensor_degraded", entity_map=entity_map
                ),
            }
        )

    burp_ids = set(data.result.curing_burp_container_ids)
    if burp_ids:
        jar_by_id = {jar.container_id: jar for jar in data.snapshot.curing_containers}
        for jar_sub in coord.curing_container_subentries:
            sid = jar_sub.subentry_id
            if sid not in burp_ids:
                continue
            jar_name = str(jar_sub.data.get(CONF_CONTAINER_NAME, jar_sub.title)).strip()
            jar_snap = jar_by_id.get(sid)
            threshold = safe_float(
                jar_sub.data.get(CONF_BURP_ALERT_RH_PCT, DEFAULT_CURING_JAR_BURP_RH_PCT),
                DEFAULT_CURING_JAR_BURP_RH_PCT,
            )
            detail = (
                overview_labels["alert_detail_curing_burp"].format(
                    rh=f"{jar_snap.humidity_pct:.1f}",
                    threshold=f"{threshold:.0f}",
                )
                if jar_snap is not None and jar_snap.humidity_pct is not None
                else ""
            )
            base_title = overview_labels["alert_curing_burp_needed"]
            alerts.append(
                {
                    "kind": "curing_burp_needed",
                    "severity": "warning",
                    "title": f"{base_title} · {jar_name}" if jar_name else base_title,
                    "detail": detail,
                    "entity_id": _lookup_entity_id(
                        entity_reg,
                        entry_id,
                        "curing_burp_needed",
                        subentry_id=sid,
                        entity_map=entity_map,
                    ),
                }
            )

    alerts.sort(key=lambda item: _SEVERITY_ORDER.get(item["severity"], 99))
    return alerts


def _build_status_payload(
    hass: HomeAssistant,
    *,
    resolved_lang: str,
    status_labels: dict[str, str],
    coord: Any,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    now_utc: datetime,
    data: Any,
) -> dict[str, Any]:
    """Serialize controller status, P0-P4 priority, active overrides, and countdown timers."""
    stored = coord.stored_state
    timers: list[dict[str, Any]] = []

    maint_until = stored.maintenance_pause_until
    if maint_until is not None and maint_until > now_utc:
        timers.append(
            {
                "kind": "maintenance_pause",
                "ends_at_utc": maint_until.isoformat(),
                "entity_id": _lookup_entity_id(
                    entity_reg, entry_id, "maintenance_pause_ends_at", entity_map=entity_map
                ),
            }
        )

    if data is None:
        return {
            "state": ControllerStatus.STANDBY.value,
            "label": status_labels["state_standby"],
            "reason": "",
            "priority": None,
            "advisor_recommendation": None,
            "excluded_actuators_count": 0,
            "excluded_actuator_names": [],
            "timers": timers,
        }

    status_val = data.result.status.value
    status_label = status_labels.get(f"state_{status_val}", status_val)
    reason_key = data.result.reason_key
    reason_text = t_or(resolved_lang, f"logbook.reasons.{reason_key}", reason_key)
    raw_prio = data.result.active_priority.name
    priority = raw_prio[:2] if len(raw_prio) >= 2 and raw_prio[0] == "P" else raw_prio

    latest_hold: datetime | None = None
    for act in data.snapshot.actuators:
        if act.manual_hold_until is not None and act.manual_hold_until > now_utc:
            if latest_hold is None or act.manual_hold_until > latest_hold:
                latest_hold = act.manual_hold_until
    for room_until in data.room_manual_holds.values():
        if room_until > now_utc and (latest_hold is None or room_until > latest_hold):
            latest_hold = room_until
    if latest_hold is not None:
        timers.append(
            {
                "kind": "manual_hold",
                "ends_at_utc": latest_hold.isoformat(),
                "entity_id": _lookup_entity_id(
                    entity_reg, entry_id, "manual_hold_ends_at", entity_map=entity_map
                ),
            }
        )

    insp_until = stored.inspection_light_until
    insp_active = (
        insp_until is not None
        and insp_until > now_utc
        and data.snapshot.operating_mode is not OperatingMode.ADVISOR
        and data.result.status
        not in (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        )
    )
    if insp_active and insp_until is not None:
        timers.append(
            {
                "kind": "inspection_light",
                "ends_at_utc": insp_until.isoformat(),
            }
        )

    excluded_ids: list[str] = []
    for act in data.snapshot.actuators:
        if act.excluded:
            eid = strip_actuator_role_prefix(act.actuator_id)
            if eid not in excluded_ids:
                excluded_ids.append(eid)
    for room_act_id in sorted(data.room_exclusions):
        if room_act_id not in excluded_ids:
            excluded_ids.append(room_act_id)

    return {
        "state": status_val,
        "label": status_label,
        "reason": reason_text,
        "priority": priority,
        "advisor_recommendation": data.result.advisor_recommendation,
        "excluded_actuators_count": len(excluded_ids),
        "excluded_actuator_names": [friendly_entity_name(hass, eid) for eid in excluded_ids],
        "timers": timers,
    }


def _build_light_summary(
    hass: HomeAssistant,
    *,
    entry: Any,
    coord: Any,
    targets: Any,
    photo_is_lights_on: bool,
    now_utc: datetime,
) -> dict[str, Any] | None:
    """Serialize compact grow-light photoperiod summary when a grow light is configured."""
    grow_light_eid = _opt_str(entry.data.get(CONF_GROW_LIGHT))
    if grow_light_eid is None:
        return None

    if targets.lock_light_off or targets.hours_on <= 0.0:
        mode = "continuous_dark"
    elif targets.hours_on >= 24.0:
        mode = "continuous_light"
    else:
        mode = "normal"

    light_adapter = coord.adapters.get(grow_light_eid)
    is_dimmable = isinstance(light_adapter, SwitchedDimmerAdapter) or _is_grow_light_dimmable(
        hass, grow_light_eid
    )
    actual_is_on, is_unavailable, level_pct, _, _ = _read_light_telemetry(
        hass, coord.adapters, grow_light_eid, now_utc
    )
    return {
        "is_on": bool(actual_is_on) if actual_is_on is not None else bool(photo_is_lights_on),
        "unavailable": is_unavailable,
        "is_dimmable": is_dimmable,
        "level_pct": level_pct,
        "mode": mode,
        "entity_id": grow_light_eid,
    }


def build_growbox_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> dict[str, Any]:
    """Build compact Mission-Control overview payload for ``overview-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    status_labels: dict[str, str] = t_section(resolved_lang, "status_card")
    overview_labels: dict[str, str] = t_section(resolved_lang, "overview_card")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return _not_found_payload(
            resolved_lang=resolved_lang,
            growbox=growbox,
            dash_labels=dash_labels,
            widget_labels=overview_labels,
        )

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))

    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    operating_mode = stored.operating_mode
    now_utc = data.snapshot.now_utc if data is not None else dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    counters = data.result.counters if data is not None else stored.counters

    targets = data.snapshot.targets if data is not None else coord.effective_targets()
    cfg = data.snapshot.config if data is not None else coord.controller_config()
    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
        local_dt=local_dt,
    )

    temp_eid = _lookup_entity_id(
        entity_reg, entry.entry_id, "canopy_temperature", entity_map=entity_map
    )
    rh_eid = _lookup_entity_id(entity_reg, entry.entry_id, "canopy_humidity", entity_map=entity_map)
    vpd_eid = _lookup_entity_id(entity_reg, entry.entry_id, "leaf_vpd", entity_map=entity_map)

    temp_unavail = _is_entity_unavailable(hass, temp_eid)
    rh_unavail = _is_entity_unavailable(hass, rh_eid)
    vpd_unavail = _is_entity_unavailable(hass, vpd_eid)

    temp_val: float | None = None
    rh_val: float | None = None
    vpd_val: float | None = None
    if data is not None:
        gb = data.snapshot.growbox
        metrics = data.result.growbox_metrics
        if gb.temperature_c is not None and not temp_unavail:
            temp_val = round(gb.temperature_c, 1)
        if gb.relative_humidity_pct is not None and not rh_unavail:
            rh_val = round(gb.relative_humidity_pct, 1)
        if metrics is not None and not vpd_unavail:
            vpd_val = round(metrics.leaf_vpd_kpa, 2)

    active_temp_band = targets.day_temp_c if photo_win.is_lights_on else targets.night_temp_c
    temp_band = (round(active_temp_band.low, 1), round(active_temp_band.high, 1))
    rh_band = (round(targets.target_rh_pct.low, 1), round(targets.target_rh_pct.high, 1))
    hard_max_rh = round(targets.effective_max_rh_pct, 1)
    vpd_band = (
        (round(targets.target_leaf_vpd_kpa.low, 2), round(targets.target_leaf_vpd_kpa.high, 2))
        if targets.target_leaf_vpd_kpa is not None
        else None
    )

    metrics_payload = {
        "temp": {
            "value": temp_val,
            "unit": "°C",
            "target_band": [temp_band[0], temp_band[1]],
            "status": _classify_overview_metric(
                value=temp_val, unavailable=temp_unavail, band=temp_band
            ),
            "entity_id": temp_eid,
        },
        "rh": {
            "value": rh_val,
            "unit": "%",
            "target_band": [rh_band[0], rh_band[1]],
            "hard_max": hard_max_rh,
            "status": _classify_overview_metric(
                value=rh_val, unavailable=rh_unavail, band=rh_band, hard_max=hard_max_rh
            ),
            "entity_id": rh_eid,
        },
        "vpd": {
            "value": vpd_val,
            "unit": "kPa",
            "target_band": [vpd_band[0], vpd_band[1]] if vpd_band is not None else None,
            "status": _classify_overview_metric(
                value=vpd_val, unavailable=vpd_unavail, band=vpd_band
            ),
            "entity_id": vpd_eid,
        },
    }

    light_payload = _build_light_summary(
        hass,
        entry=entry,
        coord=coord,
        targets=targets,
        photo_is_lights_on=photo_win.is_lights_on,
        now_utc=now_utc,
    )

    drying_payload: dict[str, Any] | None = None
    if active_phase is GrowthPhase.DRYING:
        eq_hours = round(max(0.0, counters.drying_equilibrium_hours), 1)
        eq_target = float(DEFAULT_DRYING_EQUILIBRIUM_HOURS)
        eq_ready = (
            bool(data.result.drying_equilibrium_reached)
            if data is not None
            else (eq_hours >= eq_target)
        )
        drying_payload = {
            "equilibrium_hours": eq_hours,
            "equilibrium_target_hours": eq_target,
            "equilibrium_ready": eq_ready,
            "entity_id": _lookup_entity_id(
                entity_reg, entry.entry_id, "drying_equilibrium_hours", entity_map=entity_map
            ),
        }

    stability_current = round(max(0.0, min(100.0, counters.stability_score_ema)), 1)
    camera_eid = _opt_str(entry.options.get(CONF_TENT_CAMERA))
    mode_val = operating_mode.value
    mode_label = overview_labels.get(f"mode_{mode_val}", mode_val)

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": name,
        "navigation_path": _resolve_navigation_path(hass, entry.entry_id),
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": _days_since(counters.phase_started_at, now_utc),
        "run_day": _days_since(counters.run_started_at, now_utc),
        "operating_mode": mode_val,
        "operating_mode_label": mode_label,
        "status": _build_status_payload(
            hass,
            resolved_lang=resolved_lang,
            status_labels=status_labels,
            coord=coord,
            entry_id=entry.entry_id,
            entity_reg=entity_reg,
            entity_map=entity_map,
            now_utc=now_utc,
            data=data,
        ),
        "alerts": _build_active_alerts(
            resolved_lang=resolved_lang,
            status_labels=status_labels,
            overview_labels=overview_labels,
            coord=coord,
            entry_id=entry.entry_id,
            entity_reg=entity_reg,
            entity_map=entity_map,
            data=data,
        ),
        "metrics": metrics_payload,
        "light": light_payload,
        "drying": drying_payload,
        "stability_current_pct": stability_current,
        "stability_level": _classify_stability_level(stability_current),
        "camera_entity_id": camera_eid,
        "entities": {
            "status": _lookup_entity_id(
                entity_reg, entry.entry_id, "status", entity_map=entity_map
            ),
            "temp": temp_eid,
            "rh": rh_eid,
            "vpd": vpd_eid,
            "operating_mode": _lookup_entity_id(
                entity_reg, entry.entry_id, "operating_mode", entity_map=entity_map
            ),
            "growth_phase": _lookup_entity_id(
                entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
            ),
            "stability_score": _lookup_entity_id(
                entity_reg, entry.entry_id, "stability_score", entity_map=entity_map
            ),
            "camera": camera_eid,
        },
        "server_now_utc": now_utc.isoformat(),
        "labels": overview_labels,
    }
