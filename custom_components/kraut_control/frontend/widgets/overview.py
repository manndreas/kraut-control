"""Live Mission-Control growbox overview widget payload builder."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...advisors.capabilities import is_grow_light_dimmable
from ...bindings import get_role_control
from ...cameras import primary_camera_entity_id, resolve_configured_cameras
from ...coercion import days_since as _days_since
from ...coercion import opt_str as _opt_str
from ...const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SHOW_FIELD_GUIDE,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
)
from ...coordinator.formatting import format_action_hint, format_mold_alert_detail
from ...coordinator.read_models import (
    GrowboxAlertSnapshot,
    collect_override_summary,
    evaluate_growbox_alerts,
    resolve_stability_summary,
)
from ...engine import (
    ActuatorRole,
    ControllerStatus,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GrowthPhase,
    is_manual_inspection_light_active,
)
from ...entity_state import is_present_but_unavailable
from ...i18n import (
    format_number,
    normalize_language,
    t,
    t_or,
    t_section,
)
from ...identifiers import entry_display_name, friendly_entity_name, strip_actuator_role_prefix
from ...models import KrautControlConfigEntry
from ...runs.snapshots import group_snapshots_by_camera
from ...telemetry import read_curing_containers
from ..const import DASHBOARD_URL_PATH, LUNG_ROOMS_VIEW_PATH
from ..dashboard.common import _build_entry_paths
from ..schemas import (
    GrowboxOverviewPayload,
    OverviewActionHintItem,
    OverviewAlertItem,
    OverviewAlertKind,
    OverviewCuringPayload,
    OverviewDryingPayload,
    OverviewLightPayload,
    OverviewLimitedActuatorItem,
    OverviewMetricsPayload,
    OverviewMetricStatus,
    OverviewStatusPayload,
    OverviewTimerItem,
    RunStabilityLevel,
)
from .common import (
    _build_entry_entity_map,
    _loaded_entries,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_in_list,
)
from .journal import _snapshot_api_url
from .light_cycle import _read_light_telemetry

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData, KrautControlCoordinator

_SEVERITY_ORDER: dict[str, int] = {"error": 0, "warning": 1, "info": 2}


def _classify_overview_metric(
    *,
    value: float | None,
    unavailable: bool,
    band: tuple[float, float] | None,
    hard_max: float | None = None,
    raw_value: float | None = None,
) -> OverviewMetricStatus:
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


def _resolve_navigation_path(
    hass: HomeAssistant,
    entry_id: str,
    *,
    loaded: list[KrautControlConfigEntry] | None = None,
) -> str:
    """Compute the canonical KrautControl dashboard URL path via ``_build_entry_paths``."""
    entries = loaded if loaded is not None else _loaded_entries(hass)
    has_lung_rooms = any(
        item.runtime_data.coordinator.lung_room_subentry is not None for item in entries
    )
    show_guide_tab = any(
        bool(item.options.get(CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE)) for item in entries
    )
    entry_paths = _build_entry_paths(
        entries,
        has_lung_rooms=has_lung_rooms,
        show_guide_tab=show_guide_tab,
    )
    if (view_path := entry_paths.get(entry_id)) is not None:
        return f"/{DASHBOARD_URL_PATH}/{view_path}"
    return f"/{DASHBOARD_URL_PATH}"


def _build_grouped_zone_alert(
    *,
    kind: OverviewAlertKind,
    base_title: str,
    base_detail: str,
    zones: list[tuple[str, str | None]],
    navigation_path: str | None,
) -> OverviewAlertItem:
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
    alert: OverviewAlertItem = {
        "kind": kind,
        "severity": "warning",
        "title": title,
        "detail": detail,
        "entity_id": z_eid,
    }
    if navigation_path is not None:
        alert["navigation_path"] = navigation_path
    return alert


def _fmt_int(value: float, lang: str) -> str:
    """Format a rounded integer with locale thousands separator (`7,680` EN / `7.680` DE)."""
    grouped = f"{round(value):,}"
    sep = t(lang, "format.thousands_sep")
    return grouped.replace(",", sep) if sep != "," else grouped


def _format_curing_burp_alert(
    *,
    resolved_lang: str,
    overview_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    navigation_path: str | None,
) -> OverviewAlertItem | None:
    """Format a single or grouped curing-jar burp warning alert from the domain snapshot."""
    if not snapshot.curing_burp_jars:
        return None
    base_title = overview_labels["alert_curing_burp_needed"]
    if len(snapshot.curing_burp_jars) == 1:
        jar = snapshot.curing_burp_jars[0]
        detail = (
            overview_labels["alert_detail_curing_burp"].format(
                rh=format_number(jar.rh_pct, resolved_lang, decimals=1),
                threshold=format_number(jar.threshold_rh_pct, resolved_lang),
            )
            if jar.rh_pct is not None
            else ""
        )
        title = f"{base_title} · {jar.jar_name}" if jar.jar_name else base_title
        burp_sid = jar.subentry_id
    else:
        pct_suffix = f"{t(resolved_lang, 'format.percent_space')}%"
        jar_parts = [
            f"{jar.jar_name} ({format_number(jar.rh_pct, resolved_lang, decimals=1)}{pct_suffix})"
            if jar.jar_name and jar.rh_pct is not None
            else (
                f"{format_number(jar.rh_pct, resolved_lang, decimals=1)}{pct_suffix}"
                if jar.rh_pct is not None
                else jar.jar_name
            )
            for jar in snapshot.curing_burp_jars
        ]
        detail = " · ".join(p for p in jar_parts if p)
        plural = overview_labels["alert_curing_burp_plural"].format(
            count=len(snapshot.curing_burp_jars)
        )
        title = f"{base_title} · {plural}"
        burp_sid = snapshot.curing_burp_jars[0].subentry_id
    alert: OverviewAlertItem = {
        "kind": "curing_burp_needed",
        "severity": "warning",
        "title": title,
        "detail": detail,
        "entity_id": _lookup_entity_id(
            entity_reg,
            entry_id,
            "curing_burp_needed",
            subentry_id=burp_sid,
            entity_map=entity_map,
        ),
    }
    if navigation_path is not None:
        # Route to the tent view where the Curing card & 1-tap Log burp live.
        alert["navigation_path"] = navigation_path
    return alert


def _build_active_alerts(
    *,
    resolved_lang: str,
    status_labels: Mapping[str, str],
    overview_labels: Mapping[str, str],
    coord: KrautControlCoordinator,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    navigation_path: str | None,
    light_payload: OverviewLightPayload | None,
    data: GrowboxCoordinatorData | None,
) -> list[OverviewAlertItem]:
    """Format active P0/P1 growbox alerts from :func:`evaluate_growbox_alerts`."""
    snapshot = evaluate_growbox_alerts(coord, data)
    alerts: list[OverviewAlertItem] = []

    if snapshot.light_leak_codes:
        light_leak_detail = (
            t_or(
                resolved_lang,
                "light_cycle.alert_light_leak",
                "Lamp is ON during flowering dark period!",
            )
            if snapshot.lamp_on_in_guarded_dark
            else ""
        )
        leak_eid = _lookup_entity_id(
            entity_reg, entry_id, "dark_period_light_leak", entity_map=entity_map
        )
        if leak_eid is None and snapshot.lamp_on_in_guarded_dark and light_payload is not None:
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

    if snapshot.device_fault_reasons:
        summary = ", ".join(
            t_or(resolved_lang, f"logbook.reasons.{reason}", reason)
            for reason in snapshot.device_fault_reasons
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

    if (mold := snapshot.growbox_mold) is not None:
        alerts.append(
            {
                "kind": "condensation_risk",
                "severity": "error",
                "title": status_labels["alert_condensation_risk"],
                "detail": format_mold_alert_detail(
                    lang=resolved_lang,
                    rh_pct=mold.rh_pct,
                    max_rh_pct=mold.max_rh_pct,
                    condensation_risk=mold.condensation_risk,
                    dew_point_spread_c=mold.dew_point_spread_c,
                    min_dew_point_spread_c=mold.min_dew_point_spread_c,
                ),
                "entity_id": _lookup_entity_id(
                    entity_reg, entry_id, "condensation_risk", entity_map=entity_map
                ),
            }
        )

    if (room_mold := snapshot.lung_room_mold) is not None and (
        lung_sid := snapshot.lung_room_subentry_id
    ) is not None:
        lung_alert: OverviewAlertItem = {
            "kind": "lung_room_mold_risk",
            "severity": "error",
            "title": status_labels["alert_lung_room_mold_risk"],
            "detail": format_mold_alert_detail(
                lang=resolved_lang,
                rh_pct=room_mold.rh_pct,
                max_rh_pct=room_mold.max_rh_pct,
                condensation_risk=room_mold.condensation_risk,
                dew_point_spread_c=room_mold.dew_point_spread_c,
                min_dew_point_spread_c=room_mold.min_dew_point_spread_c,
            ),
            "entity_id": _lookup_entity_id(
                entity_reg,
                entry_id,
                "lung_room_mold_risk",
                subentry_id=lung_sid,
                entity_map=entity_map,
            ),
        }
        if navigation_path is not None:
            # Absolute dashboard URL so standalone overview cards navigate cleanly.
            lung_alert["navigation_path"] = f"/{DASHBOARD_URL_PATH}/{LUNG_ROOMS_VIEW_PATH}"
        alerts.append(lung_alert)

    for lock in snapshot.irrigation_lockouts:
        base_title = status_labels["alert_irrigation_lockout"]
        lock_alert: OverviewAlertItem = {
            "kind": "irrigation_lockout",
            "severity": "error",
            "title": f"{base_title} · {lock.zone_name}" if lock.zone_name else base_title,
            "detail": t_or(
                resolved_lang, f"repairs.lockout_reasons.{lock.lockout_key}", lock.lockout_key
            ),
            "entity_id": _lookup_entity_id(
                entity_reg,
                entry_id,
                "irrigation_lockout",
                subentry_id=lock.subentry_id,
                entity_map=entity_map,
            ),
        }
        if navigation_path is not None:
            # Route to the tent view where the guarded Reset lockout action lives.
            lock_alert["navigation_path"] = navigation_path
        alerts.append(lock_alert)

    if snapshot.leak_sensor_unavailable_zones:
        alerts.append(
            _build_grouped_zone_alert(
                kind="leak_sensor_unavailable",
                base_title=overview_labels["alert_leak_sensor_unavailable"],
                base_detail=overview_labels["alert_detail_leak_sensor_unavailable"],
                zones=[
                    (
                        z.zone_name,
                        _lookup_entity_id(
                            entity_reg,
                            entry_id,
                            "irrigation_status",
                            subentry_id=z.subentry_id,
                            entity_map=entity_map,
                        ),
                    )
                    for z in snapshot.leak_sensor_unavailable_zones
                ],
                navigation_path=navigation_path,
            )
        )

    if snapshot.reservoir_drift_zones:
        alerts.append(
            _build_grouped_zone_alert(
                kind="reservoir_nutrient_drift",
                base_title=overview_labels["alert_reservoir_nutrient_drift"],
                base_detail=overview_labels["alert_detail_reservoir_nutrient_drift"],
                zones=[
                    (
                        z.zone_name,
                        _lookup_entity_id(
                            entity_reg,
                            entry_id,
                            "reservoir_nutrient_drift",
                            subentry_id=z.subentry_id,
                            entity_map=entity_map,
                        ),
                    )
                    for z in snapshot.reservoir_drift_zones
                ],
                navigation_path=navigation_path,
            )
        )

    if snapshot.sensor_degraded:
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
        burp_alert := _format_curing_burp_alert(
            resolved_lang=resolved_lang,
            overview_labels=overview_labels,
            snapshot=snapshot,
            entry_id=entry_id,
            entity_reg=entity_reg,
            entity_map=entity_map,
            navigation_path=navigation_path,
        )
    ) is not None:
        alerts.append(burp_alert)

    if (wear := snapshot.carbon_filter_replace) is not None:
        akf_alert: OverviewAlertItem = {
            "kind": "carbon_filter_replace",
            "severity": "warning",
            "title": overview_labels["alert_carbon_filter_replace"],
            "detail": overview_labels["alert_detail_carbon_filter_replace"].format(
                used=_fmt_int(wear.wear_hours, resolved_lang),
                max=_fmt_int(wear.max_hours, resolved_lang),
                pct=round(wear.wear_pct),
            ),
            "entity_id": _lookup_entity_id(
                entity_reg, entry_id, "carbon_filter_wear_hours", entity_map=entity_map
            ),
        }
        if navigation_path is not None:
            # Route directly to Run & Journal where the Run & Maintenance reset control lives.
            akf_alert["navigation_path"] = (
                f"{navigation_path}-journal"
                if navigation_path != f"/{DASHBOARD_URL_PATH}"
                else navigation_path
            )
        alerts.append(akf_alert)

    alerts.sort(key=lambda item: _SEVERITY_ORDER.get(item["severity"], 99))
    return alerts


def _build_status_payload(
    hass: HomeAssistant,
    *,
    resolved_lang: str,
    status_labels: Mapping[str, str],
    coord: KrautControlCoordinator,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    now_utc: datetime,
    targets: EffectivePhaseTargets,
    photo_is_lights_on: bool,
    data: GrowboxCoordinatorData | None,
) -> OverviewStatusPayload:
    """Serialize controller status, P0-P4 priority, active overrides, and countdown timers."""
    stored = coord.stored_state
    timers: list[OverviewTimerItem] = []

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
            "climate_conflict": None,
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

    overrides = collect_override_summary(data, now_utc)
    latest_hold = overrides.latest_hold_until
    held_ids = overrides.held_entity_ids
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
    insp_active = is_manual_inspection_light_active(
        inspection_until=insp_until,
        now_utc=now_utc,
        operating_mode=data.snapshot.operating_mode,
        dark_period_guard=targets.dark_period_light_leak_guard,
        photo_is_lights_on=photo_is_lights_on,
        status=data.result.status,
    )
    if insp_active and insp_until is not None:
        timers.append(
            {
                "kind": "inspection_light",
                "ends_at_utc": insp_until.isoformat(),
            }
        )

    excluded_ids = overrides.excluded_entity_ids
    relevant_limits: list[OverviewLimitedActuatorItem] = [
        {
            "actuator_id": strip_actuator_role_prefix(item.actuator_id),
            "role": item.role.value,
            "role_label": t_or(resolved_lang, f"logbook.roles.{item.role.value}", item.role.value),
            "kind": item.kind,
            "unconstrained_pct": round(item.unconstrained_pct, 1),
            "applied_pct": round(item.applied_pct, 1),
            "safety_purge_capped": item.safety_purge_capped,
        }
        for item in data.result.limited_actuators
        if item.relevant
    ]

    status_payload: OverviewStatusPayload = {
        "state": status_val,
        "label": status_label,
        "reason": reason_text,
        "priority": priority,
        "climate_conflict": data.result.climate_conflict,
        "advisor_recommendation": data.result.advisor_recommendation,
        "manual_override_names": [friendly_entity_name(hass, eid) for eid in held_ids],
        "excluded_actuators_count": len(excluded_ids),
        "excluded_actuator_names": [friendly_entity_name(hass, eid) for eid in excluded_ids],
        "timers": timers,
    }
    if relevant_limits:
        status_payload["limited_actuators"] = relevant_limits
    if data.result.action_hints:
        action_hint_items: list[OverviewActionHintItem] = []
        for hint in data.result.action_hints:
            formatted = format_action_hint(hint, lang=resolved_lang)
            item: OverviewActionHintItem = {
                "code": formatted["code"],
                "severity": formatted["severity"],
                "title": formatted["title"],
                "detail": formatted["detail"],
            }
            if "since" in formatted:
                item["since"] = formatted["since"]
            action_hint_items.append(item)
        status_payload["action_hints"] = action_hint_items
    return status_payload


def _build_light_summary(
    hass: HomeAssistant,
    *,
    entry: KrautControlConfigEntry,
    coord: KrautControlCoordinator,
    photo_is_lights_on: bool,
    now_utc: datetime,
) -> OverviewLightPayload | None:
    """Serialize compact grow-light photoperiod summary when a grow light is configured."""
    grow_light_eid = get_role_control(entry.data, ActuatorRole.GROW_LIGHT)
    if grow_light_eid is None:
        return None

    light_adapter = coord.adapters.get(grow_light_eid)
    is_dimmable = (
        light_adapter.ui_capability_kind() == "variable"
        if light_adapter is not None
        else is_grow_light_dimmable(hass, grow_light_eid)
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
    coord: KrautControlCoordinator,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    data: GrowboxCoordinatorData | None,
    now_utc: datetime,
) -> OverviewCuringPayload | None:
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
            snap = read_curing_containers(hass, (sub,), now_utc=now_utc)[0]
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
) -> GrowboxOverviewPayload:
    """Build compact Mission-Control overview payload for ``overview-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels = t_section(resolved_lang, "dashboard")
    status_labels = t_section(resolved_lang, "status_card")
    overview_labels = t_section(resolved_lang, "backend_widgets.overview")

    loaded = _loaded_entries(hass)
    entity_reg = er.async_get(hass)
    entry = _resolve_entry_in_list(
        loaded,
        growbox=growbox,
        entity_id=entity_id,
        entity_reg=entity_reg,
    )
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
        }

    coord = entry.runtime_data.coordinator
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    name = entry_display_name(entry)

    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    operating_mode = stored.operating_mode
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    counters = data.result.counters if data is not None else stored.counters

    targets = data.snapshot.targets if data is not None else coord.effective_targets()
    cfg = data.snapshot.config if data is not None else coord.controller_config()
    photo_win = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=cfg,
        targets=targets,
        counters=counters,
    ).window

    temp_eid = _lookup_entity_id(
        entity_reg, entry.entry_id, "canopy_temperature", entity_map=entity_map
    )
    rh_eid = _lookup_entity_id(entity_reg, entry.entry_id, "canopy_humidity", entity_map=entity_map)
    vpd_eid = _lookup_entity_id(entity_reg, entry.entry_id, "leaf_vpd", entity_map=entity_map)

    temp_unavail = is_present_but_unavailable(hass, temp_eid)
    rh_unavail = is_present_but_unavailable(hass, rh_eid)
    vpd_unavail = is_present_but_unavailable(hass, vpd_eid)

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

    metrics_payload: OverviewMetricsPayload = {
        "temp": {
            "value": temp_val,
            "unit": "°C",
            "target_band": temp_band,
            "status": _classify_overview_metric(
                value=temp_val, unavailable=temp_unavail, band=temp_band
            ),
            "entity_id": temp_eid,
        },
        "rh": {
            "value": rh_val,
            "unit": "%",
            "target_band": rh_band,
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
            "target_band": vpd_band,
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

    drying_payload: OverviewDryingPayload | None = None
    if active_phase is GrowthPhase.DRYING:
        raw_eq_hours = max(0.0, counters.drying_equilibrium_hours)
        eq_target = float(DEFAULT_DRYING_EQUILIBRIUM_HOURS)
        eq_ready = (
            bool(data.result.drying_equilibrium_reached)
            if data is not None
            else (raw_eq_hours >= eq_target)
        )
        eq_hours = round(raw_eq_hours, 1)
        # Never display 24/24 h while the unrounded engine counter has not reached readiness.
        if not eq_ready and eq_hours >= eq_target:
            eq_hours = round(max(0.0, eq_target - 0.1), 1)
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
        now_utc=now_utc,
    )

    sidebar_enabled = _has_sidebar_dashboard(loaded)
    navigation_path = (
        _resolve_navigation_path(hass, entry.entry_id, loaded=loaded) if sidebar_enabled else None
    )

    stability = resolve_stability_summary(
        data.result if data is not None else None,
        counters,
        climate_sensors_unavailable=temp_unavail and rh_unavail,
    )
    stability_current = stability.current_pct
    stability_level: RunStabilityLevel | None = (
        stability.level if stability_current is not None else None
    )
    camera_eid = primary_camera_entity_id(entry.options)
    last_snapshot_url: str | None = None
    if camera_eid is not None:
        camera_snapshots = [rec for rec in stored.current_run_snapshots if rec.source == "camera"]
        if camera_snapshots:
            buckets = group_snapshots_by_camera(
                camera_snapshots,
                configured_cameras=resolve_configured_cameras(entry.options),
            )
            primary_bucket = next(
                (bucket for bucket in buckets if bucket.camera_id == camera_eid),
                None,
            )
            if primary_bucket is not None and primary_bucket.snapshots:
                newest = max(primary_bucket.snapshots, key=lambda rec: rec.captured_at)
                last_snapshot_url = _snapshot_api_url(entry.entry_id, newest.file_path)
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
        "last_snapshot_url": last_snapshot_url,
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
    }
