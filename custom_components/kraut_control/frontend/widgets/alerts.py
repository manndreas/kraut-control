"""Shared rich P0/P1/maintenance alert builder for Overview and Cockpit widgets."""

from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING

from ...coordinator.formatting import format_mold_alert_detail
from ...coordinator.read_models import GrowboxAlertSnapshot, evaluate_growbox_alerts
from ...i18n import format_int, format_number, format_percent, t_or, t_section
from ..schemas import OverviewAlertItem, OverviewAlertKind, OverviewAlertSeverity
from .common import WidgetContext

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData

_SEVERITY_ORDER: dict[str, int] = {"error": 0, "warning": 1, "info": 2}


def _make_alert(
    *,
    kind: OverviewAlertKind,
    severity: OverviewAlertSeverity,
    title: str,
    detail: str,
    entity_id: str | None,
    navigation_path: str | None = None,
) -> OverviewAlertItem:
    """Build one ``OverviewAlertItem``, omitting ``navigation_path`` when unavailable."""
    item: OverviewAlertItem = {
        "kind": kind,
        "severity": severity,
        "title": title,
        "detail": detail,
        "entity_id": entity_id,
    }
    if navigation_path is not None:
        item["navigation_path"] = navigation_path
    return item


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
    return _make_alert(
        kind=kind,
        severity="warning",
        title=title,
        detail=detail,
        entity_id=z_eid,
        navigation_path=navigation_path,
    )


def _format_curing_burp_alert(
    ctx: WidgetContext,
    *,
    status_labels: Mapping[str, str],
    overview_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
    navigation_path: str | None,
) -> OverviewAlertItem | None:
    """Format a single or grouped curing-jar burp warning alert from the domain snapshot."""
    if not snapshot.curing_burp_jars:
        return None
    resolved_lang = ctx.language
    base_title = status_labels["alert_curing_burp_needed"]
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
        jar_parts = [
            f"{jar.jar_name} ({format_percent(jar.rh_pct, resolved_lang, decimals=1)})"
            if jar.jar_name and jar.rh_pct is not None
            else (
                format_percent(jar.rh_pct, resolved_lang, decimals=1)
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
    return _make_alert(
        kind="curing_burp_needed",
        severity="warning",
        title=title,
        detail=detail,
        entity_id=ctx.entity_id("curing_burp_needed", subentry_id=burp_sid),
        navigation_path=navigation_path,
    )


def build_active_growbox_alerts(
    ctx: WidgetContext,
    *,
    data: GrowboxCoordinatorData | None,
    tent_nav_path: str | None,
    devices_path: str | None,
    journal_path: str | None,
    lung_room_path: str | None,
    light_entity_id: str | None = None,
    status_labels: Mapping[str, str] | None = None,
    overview_labels: Mapping[str, str] | None = None,
) -> list[OverviewAlertItem]:
    """Format active P0/P1/maintenance alerts from :func:`evaluate_growbox_alerts`.

    Pass ``tent_nav_path`` on cross-tent views (Overview) so local tent alerts navigate
    to the tent view, and ``tent_nav_path=None`` on the Growbox Cockpit itself so local
    alerts omit ``navigation_path`` and open ``more-info`` on ``entity_id``.
    """
    resolved_lang = ctx.language
    resolved_status = (
        status_labels if status_labels is not None else t_section(resolved_lang, "status_card")
    )
    resolved_overview = (
        overview_labels
        if overview_labels is not None
        else t_section(resolved_lang, "backend_widgets.overview")
    )
    snapshot = evaluate_growbox_alerts(ctx.coordinator, data)
    alerts: list[OverviewAlertItem] = []

    if snapshot.light_leak_codes:
        light_leak_detail = (
            t_or(
                resolved_lang,
                "light_cycle.alert_light_leak",
                "Lamp is on during flowering dark period!",
            )
            if snapshot.lamp_on_in_guarded_dark
            else ""
        )
        leak_eid = ctx.entity_id("dark_period_light_leak")
        if leak_eid is None and snapshot.lamp_on_in_guarded_dark and light_entity_id is not None:
            leak_eid = light_entity_id
        alerts.append(
            _make_alert(
                kind="dark_period_light_leak",
                severity="error",
                title=resolved_status["alert_dark_period_light_leak"],
                detail=light_leak_detail,
                entity_id=leak_eid,
            )
        )

    if snapshot.device_fault_reasons:
        summary = ", ".join(
            t_or(resolved_lang, f"logbook.reasons.{reason}", reason)
            for reason in snapshot.device_fault_reasons
        )
        alerts.append(
            _make_alert(
                kind="device_fault",
                severity="error",
                title=resolved_status["alert_device_fault"],
                detail=summary,
                entity_id=ctx.entity_id("device_fault"),
                navigation_path=devices_path,
            )
        )

    if (mold := snapshot.growbox_mold) is not None:
        alerts.append(
            _make_alert(
                kind="condensation_risk",
                severity="error",
                title=resolved_status["alert_condensation_risk"],
                detail=format_mold_alert_detail(
                    lang=resolved_lang,
                    rh_pct=mold.rh_pct,
                    max_rh_pct=mold.max_rh_pct,
                    condensation_risk=mold.condensation_risk,
                    dew_point_spread_c=mold.dew_point_spread_c,
                    min_dew_point_spread_c=mold.min_dew_point_spread_c,
                ),
                entity_id=ctx.entity_id("condensation_risk"),
            )
        )

    if (room_mold := snapshot.lung_room_mold) is not None and (
        lung_sid := snapshot.lung_room_subentry_id
    ) is not None:
        alerts.append(
            _make_alert(
                kind="lung_room_mold_risk",
                severity="error",
                title=resolved_status["alert_lung_room_mold_risk"],
                detail=format_mold_alert_detail(
                    lang=resolved_lang,
                    rh_pct=room_mold.rh_pct,
                    max_rh_pct=room_mold.max_rh_pct,
                    condensation_risk=room_mold.condensation_risk,
                    dew_point_spread_c=room_mold.dew_point_spread_c,
                    min_dew_point_spread_c=room_mold.min_dew_point_spread_c,
                ),
                entity_id=ctx.entity_id("lung_room_mold_risk", subentry_id=lung_sid),
                navigation_path=lung_room_path,
            )
        )

    for lock in snapshot.irrigation_lockouts:
        base_title = resolved_status["alert_irrigation_lockout"]
        alerts.append(
            _make_alert(
                kind="irrigation_lockout",
                severity="error",
                title=f"{base_title} · {lock.zone_name}" if lock.zone_name else base_title,
                detail=t_or(
                    resolved_lang, f"repairs.lockout_reasons.{lock.lockout_key}", lock.lockout_key
                ),
                entity_id=ctx.entity_id("irrigation_lockout", subentry_id=lock.subentry_id),
                navigation_path=tent_nav_path,
            )
        )

    if snapshot.leak_sensor_unavailable_zones:
        alerts.append(
            _build_grouped_zone_alert(
                kind="leak_sensor_unavailable",
                base_title=resolved_status["alert_leak_sensor_unavailable"],
                base_detail=resolved_overview["alert_detail_leak_sensor_unavailable"],
                zones=[
                    (
                        z.zone_name,
                        ctx.entity_id("irrigation_status", subentry_id=z.subentry_id),
                    )
                    for z in snapshot.leak_sensor_unavailable_zones
                ],
                navigation_path=tent_nav_path,
            )
        )

    if snapshot.reservoir_drift_zones:
        alerts.append(
            _build_grouped_zone_alert(
                kind="reservoir_nutrient_drift",
                base_title=resolved_status["alert_reservoir_nutrient_drift"],
                base_detail=resolved_overview["alert_detail_reservoir_nutrient_drift"],
                zones=[
                    (
                        z.zone_name,
                        ctx.entity_id("reservoir_nutrient_drift", subentry_id=z.subentry_id),
                    )
                    for z in snapshot.reservoir_drift_zones
                ],
                navigation_path=tent_nav_path,
            )
        )

    if snapshot.sensor_degraded:
        alerts.append(
            _make_alert(
                kind="sensor_degraded",
                severity="warning",
                title=resolved_status["alert_sensor_degraded"],
                detail="",
                entity_id=ctx.entity_id("sensor_degraded"),
                navigation_path=devices_path,
            )
        )

    if (
        burp_alert := _format_curing_burp_alert(
            ctx,
            status_labels=resolved_status,
            overview_labels=resolved_overview,
            snapshot=snapshot,
            navigation_path=tent_nav_path,
        )
    ) is not None:
        alerts.append(burp_alert)

    if (wear := snapshot.carbon_filter_replace) is not None:
        alerts.append(
            _make_alert(
                kind="carbon_filter_replace",
                severity=wear.alert_severity,
                title=resolved_status["alert_carbon_filter_replace"],
                detail=resolved_overview["alert_detail_carbon_filter_replace"].format(
                    used=format_int(wear.wear_hours, resolved_lang),
                    max=format_int(wear.max_hours, resolved_lang),
                    pct=wear.display_pct,
                ),
                entity_id=ctx.entity_id("carbon_filter_wear_hours"),
                navigation_path=journal_path,
            )
        )

    alerts.sort(key=lambda item: _SEVERITY_ORDER.get(item["severity"], 99))
    return alerts
