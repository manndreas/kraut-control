"""Live Mission-Control growbox overview widget payload builder."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...adapters import SwitchedDimmerAdapter
from ...const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_GROW_LIGHT,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TENT_CAMERA,
    CONF_ZONE_NAME,
    DASHBOARD_URL_PATH,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_NAME,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
    LUNG_ROOMS_VIEW_PATH,
)
from ...engine import (
    ControllerStatus,
    CuringContainerSnapshot,
    GrowthPhase,
    OperatingMode,
    evaluate_photoperiod_window,
)
from ...i18n import (
    format_mold_alert_detail,
    format_number,
    normalize_language,
    t_or,
    t_section,
)
from ...identifiers import friendly_entity_name, strip_actuator_role_prefix
from ...models import KrautControlConfigEntry
from ...telemetry import opt_str as _opt_str
from ...telemetry import read_curing_containers, safe_float
from ..dashboard.common import _build_entry_paths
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
from .run_overview import _classify_stability_level, _days_since, compute_carbon_filter_wear

_SEVERITY_ORDER: dict[str, int] = {"error": 0, "warning": 1, "info": 2}


def _classify_overview_metric(
    *,
    value: float | None,
    unavailable: bool,
    band: tuple[float, float] | None,
    hard_max: float | None = None,
    raw_value: float | None = None,
) -> str:
    """Classify a live climate reading against its active target band and optional hard ceiling."""
    if unavailable or value is None:
        return "unavailable"
    ceiling_val = raw_value if raw_value is not None else value
    if hard_max is not None and ceiling_val > hard_max:
        return "above_ceiling"
    if band is None:
        return "neutral"
    low, high = band
    if value < low:
        return "below"
    if value > high:
        return "above"
    return "in_range"


def _has_sidebar_dashboard(loaded: list[KrautControlConfigEntry]) -> bool:
    """Return True when at least one loaded growbox enables the built-in sidebar dashboard."""
    return any(
        bool(
            item.options.get(
                CONF_REGISTER_SIDEBAR_DASHBOARD,
                DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
            )
        )
        for item in loaded
    )


def _resolve_navigation_path(hass: HomeAssistant, entry_id: str) -> str:
    """Compute the canonical KrautControl dashboard URL path via ``_build_entry_paths``."""
    loaded = _loaded_entries(hass)
    has_lung_rooms = any(
        item.runtime_data.coordinator.lung_room_subentry is not None for item in loaded
    )
    show_guide_tab = any(
        bool(item.options.get(CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE)) for item in loaded
    )
    entry_paths = _build_entry_paths(
        loaded,
        has_lung_rooms=has_lung_rooms,
        show_guide_tab=show_guide_tab,
    )
    if (view_path := entry_paths.get(entry_id)) is not None:
        return f"/{DASHBOARD_URL_PATH}/{view_path}"
    return f"/{DASHBOARD_URL_PATH}"


def _build_grouped_zone_alert(
    *,
    kind: str,
    base_title: str,
    base_detail: str,
    zones: list[tuple[str, str | None]],
    navigation_path: str | None,
) -> dict[str, Any]:
    """Format a single- or multi-zone grouped warning alert."""
    if len(zones) == 1:
        z_name, z_eid = zones[0]
        title = f"{base_title} · {z_name}" if z_name else base_title
        detail = base_detail
    else:
        names = [n for n, _ in zones if n]
        title = base_title
        detail = f"{', '.join(names)} · {base_detail}" if names else base_detail
        z_eid = zones[0][1]
    alert: dict[str, Any] = {
        "kind": kind,
        "severity": "warning",
        "title": title,
        "detail": detail,
        "entity_id": z_eid,
    }
    if navigation_path is not None:
        alert["navigation_path"] = navigation_path
    return alert


def _collect_irrigation_alerts(
    *,
    resolved_lang: str,
    status_labels: dict[str, str],
    overview_labels: dict[str, str],
    coord: Any,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    navigation_path: str | None,
    data: Any,
) -> list[dict[str, Any]]:
    """Collect irrigation lockout errors, grouped leak-offline, and reservoir drift warnings."""
    alerts: list[dict[str, Any]] = []
    leak_unavail_zones: list[tuple[str, str | None]] = []
    drift_zones: list[tuple[str, str | None]] = []
    for irr_sub in coord.irrigation_zone_subentries:
        sid = irr_sub.subentry_id
        rt = data.irrigation_zones.get(sid)
        if rt is None:
            continue
        zone_name = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title)).strip()
        if rt.result.state.locked_status is not None:
            base_title = status_labels["alert_irrigation_lockout"]
            lock_key = rt.result.state.locked_status.value
            lock_alert: dict[str, Any] = {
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
            if navigation_path is not None:
                # Route to the tent view where the guarded Reset lockout action lives.
                lock_alert["navigation_path"] = navigation_path
            alerts.append(lock_alert)
        elif rt.telemetry.leak_sensor_unavailable:
            leak_unavail_zones.append(
                (
                    zone_name,
                    _lookup_entity_id(
                        entity_reg,
                        entry_id,
                        "irrigation_status",
                        subentry_id=sid,
                        entity_map=entity_map,
                    ),
                )
            )
        tel = rt.telemetry
        has_reservoir_reading = (
            tel.ec_ms_cm is not None or tel.ph is not None or tel.water_temp_c is not None
        )
        if has_reservoir_reading and rt.result.nutrient_drift_detected:
            drift_zones.append(
                (
                    zone_name,
                    _lookup_entity_id(
                        entity_reg,
                        entry_id,
                        "reservoir_nutrient_drift",
                        subentry_id=sid,
                        entity_map=entity_map,
                    ),
                )
            )

    if leak_unavail_zones:
        alerts.append(
            _build_grouped_zone_alert(
                kind="leak_sensor_unavailable",
                base_title=overview_labels["alert_leak_sensor_unavailable"],
                base_detail=overview_labels["alert_detail_leak_sensor_unavailable"],
                zones=leak_unavail_zones,
                navigation_path=navigation_path,
            )
        )
    if drift_zones:
        alerts.append(
            _build_grouped_zone_alert(
                kind="reservoir_nutrient_drift",
                base_title=overview_labels["alert_reservoir_nutrient_drift"],
                base_detail=overview_labels["alert_detail_reservoir_nutrient_drift"],
                zones=drift_zones,
                navigation_path=navigation_path,
            )
        )
    return alerts


def _fmt_int(value: float, lang: str) -> str:
    """Format a rounded integer with locale thousands separator (`7,680` EN / `7.680` DE)."""
    grouped = f"{round(value):,}"
    return grouped.replace(",", ".") if lang == "de" else grouped


def _collect_carbon_filter_alerts(
    *,
    resolved_lang: str,
    overview_labels: dict[str, str],
    entry: Any,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    navigation_path: str | None,
    counters: Any,
) -> list[dict[str, Any]]:
    """Collect a maintenance warning when the activated-carbon filter reaches replacement wear."""
    wear = compute_carbon_filter_wear(entry, counters)
    if wear is None or wear[3] != "replace":
        return []
    wear_hours, max_hours, wear_pct, _ = wear
    alert: dict[str, Any] = {
        "kind": "carbon_filter_replace",
        "severity": "warning",
        "title": overview_labels["alert_carbon_filter_replace"],
        "detail": overview_labels["alert_detail_carbon_filter_replace"].format(
            used=_fmt_int(wear_hours, resolved_lang),
            max=_fmt_int(max_hours, resolved_lang),
            pct=round(wear_pct),
        ),
        "entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "carbon_filter_wear_hours", entity_map=entity_map
        ),
    }
    if navigation_path is not None:
        # Route directly to Run & Journal where the Run & Maintenance reset control lives.
        alert["navigation_path"] = (
            f"{navigation_path}-journal"
            if navigation_path != f"/{DASHBOARD_URL_PATH}"
            else navigation_path
        )
    return [alert]


def _collect_curing_burp_alert(
    *,
    resolved_lang: str,
    overview_labels: dict[str, str],
    coord: Any,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    navigation_path: str | None,
    data: Any,
) -> dict[str, Any] | None:
    """Collect a single or grouped curing-jar burp warning alert."""
    burp_ids = set(data.result.curing_burp_container_ids)
    if not burp_ids:
        return None
    jar_by_id = {jar.container_id: jar for jar in data.snapshot.curing_containers}
    burp_entries: list[tuple[str, float | None, float, str | None]] = []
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
        jar_rh = jar_snap.humidity_pct if jar_snap is not None else None
        burp_eid = _lookup_entity_id(
            entity_reg,
            entry_id,
            "curing_burp_needed",
            subentry_id=sid,
            entity_map=entity_map,
        )
        burp_entries.append((jar_name, jar_rh, threshold, burp_eid))

    if not burp_entries:
        return None
    base_title = overview_labels["alert_curing_burp_needed"]
    if len(burp_entries) == 1:
        jar_name, jar_rh, threshold, burp_eid = burp_entries[0]
        detail = (
            overview_labels["alert_detail_curing_burp"].format(
                rh=format_number(jar_rh, resolved_lang, decimals=1),
                threshold=format_number(threshold, resolved_lang),
            )
            if jar_rh is not None
            else ""
        )
        title = f"{base_title} · {jar_name}" if jar_name else base_title
    else:
        pct_suffix = " %" if resolved_lang == "de" else "%"
        jar_parts = [
            f"{name} ({format_number(rh, resolved_lang, decimals=1)}{pct_suffix})"
            if name and rh is not None
            else (
                f"{format_number(rh, resolved_lang, decimals=1)}{pct_suffix}"
                if rh is not None
                else name
            )
            for name, rh, _, _ in burp_entries
        ]
        detail = " · ".join(p for p in jar_parts if p)
        plural = overview_labels["alert_curing_burp_plural"].format(count=len(burp_entries))
        title = f"{base_title} · {plural}"
        burp_eid = burp_entries[0][3]
    alert: dict[str, Any] = {
        "kind": "curing_burp_needed",
        "severity": "warning",
        "title": title,
        "detail": detail,
        "entity_id": burp_eid,
    }
    if navigation_path is not None:
        # Route to the tent view where the Curing card & 1-tap Log burp live.
        alert["navigation_path"] = navigation_path
    return alert


def _collect_manual_holds(data: Any, now_utc: datetime) -> tuple[datetime | None, list[str]]:
    """Collect the latest active manual hold deadline and deduplicated held actuator IDs."""
    latest_hold: datetime | None = None
    held_ids: list[str] = []
    for act in data.snapshot.actuators:
        if act.manual_hold_until is not None and act.manual_hold_until > now_utc:
            if latest_hold is None or act.manual_hold_until > latest_hold:
                latest_hold = act.manual_hold_until
            eid = strip_actuator_role_prefix(act.actuator_id)
            if eid not in held_ids:
                held_ids.append(eid)
    for room_act_id, room_until in sorted(data.room_manual_holds.items()):
        if room_until > now_utc:
            if latest_hold is None or room_until > latest_hold:
                latest_hold = room_until
            if room_act_id not in held_ids:
                held_ids.append(room_act_id)
    return latest_hold, held_ids


def _collect_excluded_actuators(data: Any) -> list[str]:
    """Collect deduplicated tent and room actuator IDs currently excluded from autopilot."""
    excluded_ids: list[str] = []
    for act in data.snapshot.actuators:
        if act.excluded:
            eid = strip_actuator_role_prefix(act.actuator_id)
            if eid not in excluded_ids:
                excluded_ids.append(eid)
    for room_act_id in sorted(data.room_exclusions):
        if room_act_id not in excluded_ids:
            excluded_ids.append(room_act_id)
    return excluded_ids


def _build_active_alerts(
    *,
    resolved_lang: str,
    status_labels: dict[str, str],
    overview_labels: dict[str, str],
    coord: Any,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    navigation_path: str | None,
    light_payload: dict[str, Any] | None,
    targets: Any,
    data: Any,
) -> list[dict[str, Any]]:
    """Collect active P0/P1 growbox alerts sorted by severity."""
    alerts: list[dict[str, Any]] = []
    lamp_on_in_guarded_dark = bool(
        light_payload is not None
        and not light_payload["unavailable"]
        and light_payload["is_on"]
        and not light_payload["scheduled_is_on"]
        and targets.dark_period_light_leak_guard
    )
    door_light_leak = data is not None and any(
        ev.code == "flowering_dark_period_door_open" for ev in data.result.safety_events
    )
    if door_light_leak or lamp_on_in_guarded_dark:
        light_leak_detail = (
            t_or(
                resolved_lang,
                "light_cycle.alert_light_leak",
                "Lamp is ON during flowering dark period!",
            )
            if lamp_on_in_guarded_dark
            else ""
        )
        leak_eid = _lookup_entity_id(
            entity_reg, entry_id, "dark_period_light_leak", entity_map=entity_map
        )
        if leak_eid is None and lamp_on_in_guarded_dark and light_payload is not None:
            leak_eid = light_payload.get("entity_id")
        alerts.append(
            {
                "kind": "dark_period_light_leak",
                "severity": "error",
                "title": status_labels["alert_dark_period_light_leak"],
                "detail": light_leak_detail,
                "entity_id": leak_eid,
            }
        )

    if data is None:
        return alerts

    grow_metrics = data.result.growbox_metrics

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
        detail = format_mold_alert_detail(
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
            room_detail = format_mold_alert_detail(
                lang=resolved_lang,
                rh_pct=lung_metrics.relative_humidity_pct,
                max_rh_pct=max_room_rh,
                condensation_risk=lung_metrics.condensation_risk,
                dew_point_spread_c=lung_metrics.leaf_dew_point_spread_c,
                min_dew_point_spread_c=targets.min_dew_point_spread_c,
            )
            lung_alert: dict[str, Any] = {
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
            }
            if navigation_path is not None:
                # Absolute dashboard URL so standalone overview cards navigate cleanly.
                lung_alert["navigation_path"] = f"/{DASHBOARD_URL_PATH}/{LUNG_ROOMS_VIEW_PATH}"
            alerts.append(lung_alert)

    alerts.extend(
        _collect_irrigation_alerts(
            resolved_lang=resolved_lang,
            status_labels=status_labels,
            overview_labels=overview_labels,
            coord=coord,
            entry_id=entry_id,
            entity_reg=entity_reg,
            entity_map=entity_map,
            navigation_path=navigation_path,
            data=data,
        )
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

    if (
        burp_alert := _collect_curing_burp_alert(
            resolved_lang=resolved_lang,
            overview_labels=overview_labels,
            coord=coord,
            entry_id=entry_id,
            entity_reg=entity_reg,
            entity_map=entity_map,
            navigation_path=navigation_path,
            data=data,
        )
    ) is not None:
        alerts.append(burp_alert)

    alerts.extend(
        _collect_carbon_filter_alerts(
            resolved_lang=resolved_lang,
            overview_labels=overview_labels,
            entry=coord.entry,
            entity_reg=entity_reg,
            entity_map=entity_map,
            navigation_path=navigation_path,
            counters=data.result.counters,
        )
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
    targets: Any,
    photo_is_lights_on: bool,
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
            "manual_override_names": [],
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

    latest_hold, held_ids = _collect_manual_holds(data, now_utc)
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
    # Mirror engine & light-cycle suppression: no inspection light in Advisor/Standby,
    # P0 emergencies, or guarded flowering dark periods.
    insp_active = (
        insp_until is not None
        and insp_until > now_utc
        and data.snapshot.operating_mode not in (OperatingMode.ADVISOR, OperatingMode.STANDBY)
        and not (targets.dark_period_light_leak_guard and not photo_is_lights_on)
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

    excluded_ids = _collect_excluded_actuators(data)

    return {
        "state": status_val,
        "label": status_label,
        "reason": reason_text,
        "priority": priority,
        "advisor_recommendation": data.result.advisor_recommendation,
        "manual_override_names": [friendly_entity_name(hass, eid) for eid in held_ids],
        "excluded_actuators_count": len(excluded_ids),
        "excluded_actuator_names": [friendly_entity_name(hass, eid) for eid in excluded_ids],
        "timers": timers,
    }


def _build_light_summary(
    hass: HomeAssistant,
    *,
    entry: Any,
    coord: Any,
    photo_is_lights_on: bool,
    now_utc: datetime,
) -> dict[str, Any] | None:
    """Serialize compact grow-light photoperiod summary when a grow light is configured."""
    grow_light_eid = _opt_str(entry.data.get(CONF_GROW_LIGHT))
    if grow_light_eid is None:
        return None

    light_adapter = coord.adapters.get(grow_light_eid)
    is_dimmable = isinstance(light_adapter, SwitchedDimmerAdapter) or _is_grow_light_dimmable(
        hass, grow_light_eid
    )
    actual_is_on, is_unavailable, level_pct, _, _ = _read_light_telemetry(
        hass, coord.adapters, grow_light_eid, now_utc
    )
    # Never silently substitute scheduled state when actual hardware state could not be read.
    if actual_is_on is None:
        is_unavailable = True
    return {
        "is_on": bool(actual_is_on) if actual_is_on is not None else False,
        "scheduled_is_on": bool(photo_is_lights_on),
        "unavailable": is_unavailable,
        "is_dimmable": is_dimmable,
        "level_pct": level_pct,
        "entity_id": grow_light_eid,
    }


def _build_curing_summary(
    hass: HomeAssistant,
    *,
    coord: Any,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    data: Any,
) -> dict[str, Any] | None:
    """Serialize compact curing jar humidity range for the meta footer when jars exist."""
    jar_subentries = coord.curing_container_subentries
    if not jar_subentries:
        return None

    snap_by_id: dict[str, CuringContainerSnapshot] = {}
    if data is not None:
        snap_by_id = {c.container_id: c for c in data.snapshot.curing_containers}
    burp_ids = set(data.result.curing_burp_container_ids) if data is not None else set()

    humidities: list[float] = []
    burp_count = 0
    first_eid: str | None = None
    first_burp_eid: str | None = None
    for sub in jar_subentries:
        sid = sub.subentry_id
        snap = snap_by_id.get(sid)
        if snap is None:
            snap = read_curing_containers(hass, (sub,))[0]
            jar_burp = snap.humidity_pct is not None and snap.humidity_pct >= snap.burp_alert_rh_pct
        else:
            jar_burp = sid in burp_ids
        if snap.humidity_pct is not None:
            humidities.append(round(snap.humidity_pct, 1))
        jar_eid = _lookup_entity_id(
            entity_reg, entry_id, "curing_jar_humidity", subentry_id=sid, entity_map=entity_map
        ) or _opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))
        if first_eid is None and jar_eid is not None:
            first_eid = jar_eid
        if jar_burp:
            burp_count += 1
            if first_burp_eid is None and jar_eid is not None:
                first_burp_eid = jar_eid

    return {
        "container_count": len(jar_subentries),
        "burp_needed_count": burp_count,
        "min_rh_pct": min(humidities) if humidities else None,
        "max_rh_pct": max(humidities) if humidities else None,
        "entity_id": first_burp_eid or first_eid,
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
    raw_rh_val: float | None = None
    vpd_val: float | None = None
    if data is not None:
        gb = data.snapshot.growbox
        metrics = data.result.growbox_metrics
        if gb.temperature_c is not None and not temp_unavail:
            temp_val = round(gb.temperature_c, 1)
        if gb.relative_humidity_pct is not None and not rh_unavail:
            raw_rh_val = gb.relative_humidity_pct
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
                value=rh_val,
                unavailable=rh_unavail,
                band=rh_band,
                hard_max=targets.effective_max_rh_pct,
                raw_value=raw_rh_val,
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
                entity_reg, entry.entry_id, "drying_equilibrium_ready", entity_map=entity_map
            ),
        }

    curing_payload = _build_curing_summary(
        hass,
        coord=coord,
        entry_id=entry.entry_id,
        entity_reg=entity_reg,
        entity_map=entity_map,
        data=data,
    )

    sidebar_enabled = _has_sidebar_dashboard(_loaded_entries(hass))
    navigation_path = _resolve_navigation_path(hass, entry.entry_id) if sidebar_enabled else None

    breakdown = data.result.stability_breakdown if data is not None else None
    stability_unavailable = (
        data is None
        or data.result.growbox_metrics is None
        or (temp_unavail and rh_unavail)
        or (breakdown is not None and breakdown.limiting_factor == "sensor_unavailable")
    )
    stability_current: float | None = (
        None
        if stability_unavailable
        else round(max(0.0, min(100.0, counters.stability_score_ema)), 1)
    )
    stability_level: str | None = (
        None if stability_current is None else _classify_stability_level(stability_current)
    )
    camera_eid = _opt_str(entry.options.get(CONF_TENT_CAMERA))
    mode_val = operating_mode.value
    mode_label = overview_labels.get(f"mode_{mode_val}", mode_val)

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": name,
        "navigation_path": navigation_path,
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": _days_since(counters.phase_started_at, now_utc),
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
            targets=targets,
            photo_is_lights_on=photo_win.is_lights_on,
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
            navigation_path=navigation_path,
            light_payload=light_payload,
            targets=targets,
            data=data,
        ),
        "metrics": metrics_payload,
        "light": light_payload,
        "drying": drying_payload,
        "curing": curing_payload,
        "is_dark_period": not photo_win.is_lights_on,
        "dark_period_light_leak_guard": bool(targets.dark_period_light_leak_guard),
        "stability_current_pct": stability_current,
        "stability_level": stability_level,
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
        },
        "server_now_utc": now_utc.isoformat(),
        "labels": overview_labels,
    }
