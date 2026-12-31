"""Shared rich P0/P1/maintenance alert builder for Overview and Cockpit widgets."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from types import MappingProxyType
from typing import TYPE_CHECKING, Final

from ...coercion import opt_str
from ...coordinator.formatting import format_mold_alert_detail
from ...coordinator.read_models import (
    CarbonFilterWear,
    CuringBurpAlertJar,
    GrowboxAlertSnapshot,
    IrrigationLockoutAlert,
    IrrigationZoneAlertRef,
    evaluate_growbox_alerts,
)
from ...i18n import format_int, format_number, format_percent, normalize_language, t_or, t_section
from ...identifiers import friendly_entity_name
from ..schemas import (
    FireShutdownBannerPayload,
    FireShutdownOriginZoneKind,
    OverviewAlertItem,
    OverviewAlertKind,
    OverviewAlertSeverity,
)
from .common import WidgetContext, _non_negative_finite

if TYPE_CHECKING:
    from typing import Protocol

    from ...coordinator import GrowboxCoordinatorData

    class _HasSubentryId(Protocol):
        """Domain alert record carrying a subentry identifier."""

        @property
        def subentry_id(self) -> str: ...


__all__ = [
    "build_active_growbox_alerts",
    "build_fire_shutdown_banner",
    "format_carbon_filter_alert_detail",
]

_DETAIL_SEPARATOR: Final = " · "
_MAX_NAMED_FAULT_DEVICES: Final = 3
_SUMMARY_FAULT_DEVICE_SAMPLE: Final = 2
_UNKNOWN_SEVERITY_RANK: Final = 99
_SEVERITY_ORDER: Final[Mapping[OverviewAlertSeverity, int]] = MappingProxyType(
    {"error": 0, "warning": 1, "info": 2}
)
_SENSOR_DEGRADED_FAULT_REASONS: Final[frozenset[str]] = frozenset(
    {
        "sensor_degraded",
        "sensor_stale",
        "sensor_unavailable",
        "sensor_probe_spread",
        "sensor_implausible",
        "sensor_saturated_rh",
        "sensor_flatline",
        "sensor_implausible_jump",
        "lung_room_sensor_unavailable",
        "lung_room_sensor_stale",
        "lung_room_sensor_implausible",
    }
)


def _label(labels: Mapping[str, str], key: str, *, lang: str, section: str) -> str:
    """Return a trimmed label from ``labels``, falling back to the runtime locale catalog."""
    if (value := opt_str(labels.get(key))) is not None:
        return value
    return t_or(lang, f"{section}.{key}", key)


def _format_label(template: str, /, **params: object) -> str:
    """Format a localized template string, returning ``""`` on malformed placeholders."""
    try:
        return template.format(**params).strip()
    except KeyError, ValueError, IndexError:
        return ""


def _join_parts(parts: Sequence[str | None]) -> str:
    """Join non-empty stripped strings with `` · ``."""
    return _DETAIL_SEPARATOR.join(clean for part in parts if (clean := opt_str(part)) is not None)


def _dedupe_by_subentry[AlertRefT: _HasSubentryId](
    items: Sequence[AlertRefT],
) -> list[tuple[str | None, AlertRefT]]:
    """Deduplicate alert records by normalized ``subentry_id``, preserving order."""
    deduped: list[tuple[str | None, AlertRefT]] = []
    seen_sids: set[str] = set()
    for item in items:
        sid = opt_str(item.subentry_id)
        if sid is not None:
            if sid in seen_sids:
                continue
            seen_sids.add(sid)
        deduped.append((sid, item))
    return deduped


def _first_entity_id(
    ctx: WidgetContext,
    key: str,
    subentry_ids: Sequence[str | None],
) -> str | None:
    """Return the first enabled entity ID resolved across ``subentry_ids``."""
    for sid in subentry_ids:
        if sid is None:
            continue
        if (eid := opt_str(ctx.entity_id(key, subentry_id=sid))) is not None:
            return eid
    return None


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
        "entity_id": opt_str(entity_id),
    }
    if (nav_path := opt_str(navigation_path)) is not None:
        item["navigation_path"] = nav_path
    return item


def _build_fire_shutdown_alert(
    ctx: WidgetContext,
    *,
    lang: str,
    status_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
) -> OverviewAlertItem | None:
    """Format the P0 fire shutdown alert pinned at #1 above all other alerts."""
    if not snapshot.fire_shutdown_active:
        return None
    detail = ", ".join(snapshot.fire_shutdown_detector_names)
    return _make_alert(
        kind="fire_shutdown",
        severity="error",
        title=_label(
            status_labels,
            "alert_fire_shutdown",
            lang=lang,
            section="status_card",
        ),
        detail=detail,
        entity_id=ctx.entity_id("fire_shutdown"),
    )


def build_fire_shutdown_banner(
    ctx: WidgetContext,
    *,
    is_admin: bool,
) -> FireShutdownBannerPayload | None:
    """Build active P0 fire shutdown banner payload, or ``None`` when inactive."""
    inspect_fn = getattr(ctx.coordinator, "inspect_fire_shutdown_state", None)
    if not callable(inspect_fn):
        return None
    inspection = inspect_fn()
    if not getattr(inspection, "active", False):
        return None
    hass = ctx.hass
    raw_origin = getattr(inspection, "origin_zone", None)
    origin_zone: FireShutdownOriginZoneKind = (
        raw_origin if raw_origin in ("growbox", "lung_room", "sibling_growbox") else "growbox"
    )
    triggered_at = getattr(inspection, "triggered_at_utc", None)
    payload: FireShutdownBannerPayload = {
        "active": True,
        "triggered_at_utc": triggered_at.isoformat() if triggered_at is not None else None,
        "origin_zone": origin_zone,
        "triggered_by_names": [
            friendly_entity_name(hass, eid)
            for raw in (getattr(inspection, "triggered_by_entities", ()) or ())
            if (eid := opt_str(raw)) is not None
        ],
        "active_alarm_names": [
            friendly_entity_name(hass, eid)
            for raw in (getattr(inspection, "active_alarm_entities", ()) or ())
            if (eid := opt_str(raw)) is not None
        ],
        "unavailable_detector_names": [
            friendly_entity_name(hass, eid)
            for raw in (getattr(inspection, "unavailable_detector_entities", ()) or ())
            if (eid := opt_str(raw)) is not None
        ],
        "can_acknowledge": bool(getattr(inspection, "can_acknowledge", False)),
        "requires_unavailable_confirm": bool(
            getattr(inspection, "requires_unavailable_confirm", False)
        ),
        "is_admin": is_admin is True,
    }
    if (fire_eid := opt_str(ctx.entity_id("fire_shutdown"))) is not None:
        payload["entity_id"] = fire_eid
    return payload


def _build_light_leak_alert(
    ctx: WidgetContext,
    *,
    lang: str,
    status_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
    light_entity_id: str | None,
) -> OverviewAlertItem | None:
    """Format the flowering dark-period light-leak alert."""
    if not snapshot.light_leak_codes:
        return None
    detail = (
        t_or(
            lang,
            "light_cycle.alert_light_leak",
            "Lamp is on during flowering dark period!",
        )
        if snapshot.lamp_on_in_guarded_dark
        else ""
    )
    leak_eid = opt_str(ctx.entity_id("dark_period_light_leak"))
    if leak_eid is None and snapshot.lamp_on_in_guarded_dark:
        leak_eid = opt_str(light_entity_id)
    # Omit navigation_path so clicking opens more-info on the binary sensor (or grow light).
    return _make_alert(
        kind="dark_period_light_leak",
        severity="error",
        title=_label(
            status_labels,
            "alert_dark_period_light_leak",
            lang=lang,
            section="status_card",
        ),
        detail=detail,
        entity_id=leak_eid,
    )


def _localize_fault_reasons(reasons: Sequence[str], *, lang: str) -> list[str]:
    """Translate and deduplicate device-fault reason keys in declaration order."""
    labels: list[str] = []
    seen: set[str] = set()
    for raw_reason in reasons:
        reason = opt_str(raw_reason)
        if reason is None:
            continue
        label = t_or(lang, f"logbook.reasons.{reason}", reason).strip()
        if label not in seen:
            seen.add(label)
            labels.append(label)
    return labels


def _build_device_fault_alert(
    ctx: WidgetContext,
    *,
    lang: str,
    status_labels: Mapping[str, str],
    overview_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
    devices_path: str | None,
) -> OverviewAlertItem | None:
    """Format the active device/sensor fault alert naming affected devices cleanly."""
    if not snapshot.device_fault_reasons:
        return None
    all_reason_labels = _localize_fault_reasons(snapshot.device_fault_reasons, lang=lang)
    reasons_text = ", ".join(all_reason_labels)
    items = snapshot.device_fault_items
    if not items:
        detail = reasons_text
    elif len(items) > _MAX_NAMED_FAULT_DEVICES:
        if snapshot.device_fault_all_affected:
            tpl = _label(
                overview_labels,
                "alert_detail_device_fault_all",
                lang=lang,
                section="backend_widgets.overview",
            )
            detail = _format_label(tpl, count=len(items), reasons=reasons_text) or reasons_text
        else:
            sample_names = ", ".join(item.name for item in items[:_SUMMARY_FAULT_DEVICE_SAMPLE])
            more_count = len(items) - _SUMMARY_FAULT_DEVICE_SAMPLE
            tpl = _label(
                overview_labels,
                "alert_detail_device_fault_many",
                lang=lang,
                section="backend_widgets.overview",
            )
            detail = (
                _format_label(tpl, names=sample_names, more=more_count, reasons=reasons_text)
                or reasons_text
            )
    else:
        item_tpl = _label(
            overview_labels,
            "alert_detail_device_fault_item",
            lang=lang,
            section="backend_widgets.overview",
        )
        named_parts: list[str] = []
        covered_reasons: set[str] = set()
        for item in items:
            item_reason_labels = _localize_fault_reasons(item.reasons, lang=lang)
            covered_reasons.update(item_reason_labels)
            if item_reason_labels:
                formatted_item = _format_label(
                    item_tpl,
                    name=item.name,
                    reasons=", ".join(item_reason_labels),
                )
                named_parts.append(
                    formatted_item or f"{item.name}: {', '.join(item_reason_labels)}"
                )
            else:
                named_parts.append(item.name)
        unattached = [lbl for lbl in all_reason_labels if lbl not in covered_reasons]
        if unattached and any(item.reasons for item in items):
            superseded_labels = {
                t_or(lang, "logbook.reasons.sensor_degraded", "sensor_degraded").strip(),
                t_or(lang, "logbook.reasons.sensor_implausible", "sensor_implausible").strip(),
            }
            unattached = [lbl for lbl in unattached if lbl not in superseded_labels]
        if unattached:
            named_parts.append(", ".join(unattached))
        detail = _join_parts(named_parts)
    return _make_alert(
        kind="device_fault",
        severity="error",
        title=_label(status_labels, "alert_device_fault", lang=lang, section="status_card"),
        detail=detail,
        entity_id=ctx.entity_id("device_fault"),
        navigation_path=devices_path,
    )


def _build_mold_alerts(
    ctx: WidgetContext,
    *,
    lang: str,
    status_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
    lung_room_path: str | None,
) -> list[OverviewAlertItem]:
    """Format tent condensation/mold and linked Lung-Room mold alerts."""
    alerts: list[OverviewAlertItem] = []
    if (mold := snapshot.growbox_mold) is not None:
        # Omit navigation_path so clicking opens more-info directly on the tent mold sensor.
        alerts.append(
            _make_alert(
                kind="condensation_risk",
                severity="error",
                title=_label(
                    status_labels, "alert_condensation_risk", lang=lang, section="status_card"
                ),
                detail=format_mold_alert_detail(
                    lang=lang,
                    rh_pct=mold.rh_pct,
                    max_rh_pct=mold.max_rh_pct,
                    condensation_risk=mold.condensation_risk,
                    dew_point_spread_c=mold.dew_point_spread_c,
                    min_dew_point_spread_c=mold.min_dew_point_spread_c,
                    latched=mold.latched,
                ),
                entity_id=ctx.entity_id("condensation_risk"),
            )
        )
    if (room_mold := snapshot.lung_room_mold) is not None and (
        lung_sid := opt_str(snapshot.lung_room_subentry_id)
    ) is not None:
        alerts.append(
            _make_alert(
                kind="lung_room_mold_risk",
                severity="error",
                title=_label(
                    status_labels,
                    "alert_lung_room_mold_risk",
                    lang=lang,
                    section="status_card",
                ),
                detail=format_mold_alert_detail(
                    lang=lang,
                    rh_pct=room_mold.rh_pct,
                    max_rh_pct=room_mold.max_rh_pct,
                    condensation_risk=room_mold.condensation_risk,
                    dew_point_spread_c=room_mold.dew_point_spread_c,
                    min_dew_point_spread_c=room_mold.min_dew_point_spread_c,
                    latched=room_mold.latched,
                ),
                entity_id=ctx.entity_id("lung_room_mold_risk", subentry_id=lung_sid),
                navigation_path=lung_room_path,
            )
        )
    return alerts


def _build_irrigation_lockout_alerts(
    ctx: WidgetContext,
    *,
    lang: str,
    status_labels: Mapping[str, str],
    lockouts: Sequence[IrrigationLockoutAlert],
    tent_nav_path: str | None,
) -> list[OverviewAlertItem]:
    """Format one error alert per latched irrigation safety lockout, deduplicated by zone."""
    base_title = _label(status_labels, "alert_irrigation_lockout", lang=lang, section="status_card")
    alerts: list[OverviewAlertItem] = []
    for sid, lock in _dedupe_by_subentry(lockouts):
        lockout_key = opt_str(lock.lockout_key)
        detail = (
            t_or(lang, f"repairs.lockout_reasons.{lockout_key}", lockout_key)
            if lockout_key is not None
            else ""
        )
        alerts.append(
            _make_alert(
                kind="irrigation_lockout",
                severity="error",
                title=_join_parts((base_title, lock.zone_name)),
                detail=detail,
                entity_id=(
                    ctx.entity_id("irrigation_lockout", subentry_id=sid)
                    if sid is not None
                    else None
                ),
                navigation_path=tent_nav_path,
            )
        )
    return alerts


def _build_grouped_zone_alert(
    ctx: WidgetContext,
    *,
    kind: OverviewAlertKind,
    entity_key: str,
    base_title: str,
    base_detail: str,
    zones: Sequence[IrrigationZoneAlertRef],
    navigation_path: str | None,
) -> OverviewAlertItem | None:
    """Format a single- or multi-zone grouped warning alert."""
    deduped = _dedupe_by_subentry(zones)
    if not deduped:
        return None
    entity_id = _first_entity_id(ctx, entity_key, [sid for sid, _ in deduped])
    if len(deduped) == 1:
        title = _join_parts((base_title, deduped[0][1].zone_name))
        detail = base_detail.strip()
    else:
        names = list(
            dict.fromkeys(
                name for _, zone in deduped if (name := opt_str(zone.zone_name)) is not None
            )
        )
        title = base_title
        detail = _join_parts((", ".join(names), base_detail))
    return _make_alert(
        kind=kind,
        severity="warning",
        title=title,
        detail=detail,
        entity_id=entity_id,
        navigation_path=navigation_path,
    )


def _format_sensor_degraded_detail(
    ctx: WidgetContext,
    *,
    data: GrowboxCoordinatorData | None,
    lang: str,
    overview_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
) -> str:
    """Format affected sensor names and localized degraded/plausibility reasons."""
    item_tpl = _label(
        overview_labels,
        "alert_detail_device_fault_item",
        lang=lang,
        section="backend_widgets.overview",
    )
    parts: list[str] = []
    covered_entities: set[str] = set()

    plaus_faults = getattr(data, "sensor_plausibility_faults", ()) if data is not None else ()
    if plaus_faults:
        act_labels = t_section(lang, "backend_widgets.actuators")
        reasons_by_sid: dict[str, tuple[str, list[str]]] = {}
        for fault in plaus_faults:
            if (clean_sid := opt_str(getattr(fault, "sensor_id", None))) is None:
                continue
            key = clean_sid.lower()
            covered_entities.add(key)
            reason_label = act_labels.get(
                f"plausibility_{fault.kind}",
                act_labels.get("state_implausible", str(fault.kind)),
            ).strip()
            name = friendly_entity_name(ctx.hass, clean_sid)
            _, bucket = reasons_by_sid.setdefault(key, (name, []))
            if reason_label not in bucket:
                bucket.append(reason_label)
        for name, reason_labels in reasons_by_sid.values():
            reasons_str = ", ".join(reason_labels)
            parts.append(
                _format_label(item_tpl, name=name, reasons=reasons_str) or f"{name}: {reasons_str}"
            )

    for item in snapshot.device_fault_items:
        norm_eid = opt_str(item.entity_id)
        if norm_eid is None or norm_eid.lower() in covered_entities:
            continue
        sensor_reasons = [r for r in item.reasons if r in _SENSOR_DEGRADED_FAULT_REASONS]
        if not sensor_reasons:
            continue
        covered_entities.add(norm_eid.lower())
        reasons_str = ", ".join(_localize_fault_reasons(sensor_reasons, lang=lang))
        parts.append(
            _format_label(item_tpl, name=item.name, reasons=reasons_str)
            or f"{item.name}: {reasons_str}"
        )

    return _join_parts(parts)


def _build_sensor_degraded_alert(
    ctx: WidgetContext,
    *,
    data: GrowboxCoordinatorData | None,
    lang: str,
    status_labels: Mapping[str, str],
    overview_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
    devices_path: str | None,
) -> OverviewAlertItem | None:
    """Format the sensor-fusion degraded warning alert."""
    if not snapshot.sensor_degraded:
        return None
    detail = _format_sensor_degraded_detail(
        ctx,
        data=data,
        lang=lang,
        overview_labels=overview_labels,
        snapshot=snapshot,
    )
    return _make_alert(
        kind="sensor_degraded",
        severity="warning",
        title=_label(status_labels, "alert_sensor_degraded", lang=lang, section="status_card"),
        detail=detail,
        entity_id=ctx.entity_id("sensor_degraded"),
        navigation_path=devices_path,
    )


def _format_burp_jar_part(jar: CuringBurpAlertJar, *, lang: str) -> str:
    """Format one curing jar entry for the grouped multi-jar burp detail string."""
    jar_name = opt_str(jar.jar_name)
    rh = _non_negative_finite(jar.rh_pct)
    rh_text = format_percent(rh, lang, decimals=1) if rh is not None else None
    if jar_name is not None and rh_text is not None:
        return f"{jar_name} ({rh_text})"
    if rh_text is not None:
        return rh_text
    return jar_name or ""


def _format_single_burp_detail(
    jar: CuringBurpAlertJar,
    *,
    lang: str,
    overview_labels: Mapping[str, str],
) -> str:
    """Format the single-jar curing burp RH vs threshold detail string."""
    rh = _non_negative_finite(jar.rh_pct)
    if rh is None:
        return ""
    threshold = _non_negative_finite(jar.threshold_rh_pct)
    if threshold is None:
        return format_percent(rh, lang, decimals=1)
    template = _label(
        overview_labels,
        "alert_detail_curing_burp",
        lang=lang,
        section="backend_widgets.overview",
    )
    return _format_label(
        template,
        rh=format_number(rh, lang, decimals=1),
        threshold=format_number(threshold, lang),
    )


def _format_curing_burp_alert(
    ctx: WidgetContext,
    *,
    lang: str,
    status_labels: Mapping[str, str],
    overview_labels: Mapping[str, str],
    snapshot: GrowboxAlertSnapshot,
    navigation_path: str | None,
) -> OverviewAlertItem | None:
    """Format a single or grouped curing-jar burp warning alert from the domain snapshot."""
    deduped = _dedupe_by_subentry(snapshot.curing_burp_jars)
    if not deduped:
        return None
    base_title = _label(status_labels, "alert_curing_burp_needed", lang=lang, section="status_card")
    entity_id = _first_entity_id(ctx, "curing_burp_needed", [sid for sid, _ in deduped])
    if len(deduped) == 1:
        jar = deduped[0][1]
        title = _join_parts((base_title, jar.jar_name))
        detail = _format_single_burp_detail(jar, lang=lang, overview_labels=overview_labels)
    else:
        detail = _join_parts([_format_burp_jar_part(jar, lang=lang) for _, jar in deduped])
        plural_tpl = _label(
            overview_labels,
            "alert_curing_burp_plural",
            lang=lang,
            section="backend_widgets.overview",
        )
        plural = _format_label(plural_tpl, count=len(deduped))
        title = _join_parts((base_title, plural))
    return _make_alert(
        kind="curing_burp_needed",
        severity="warning",
        title=title,
        detail=detail,
        entity_id=entity_id,
        navigation_path=navigation_path,
    )


def format_carbon_filter_alert_detail(
    wear: CarbonFilterWear,
    *,
    lang: str,
    overview_labels: Mapping[str, str] | None = None,
) -> str:
    """Format localized wear-hours detail for an active carbon-filter replacement alert."""
    used = _non_negative_finite(wear.wear_hours)
    max_hours = _non_negative_finite(wear.max_hours)
    wear_pct = _non_negative_finite(wear.wear_pct)
    if used is None or max_hours is None or max_hours <= 0.0 or wear_pct is None:
        return ""
    resolved_labels = (
        overview_labels
        if overview_labels is not None
        else t_section(lang, "backend_widgets.overview")
    )
    template = _label(
        resolved_labels,
        "alert_detail_carbon_filter_replace",
        lang=lang,
        section="backend_widgets.overview",
    )
    return _format_label(
        template,
        used=format_int(used, lang),
        max=format_int(max_hours, lang),
        pct=wear.display_pct,
    )


def _build_carbon_filter_alert(
    ctx: WidgetContext,
    *,
    lang: str,
    status_labels: Mapping[str, str],
    overview_labels: Mapping[str, str],
    wear: CarbonFilterWear | None,
    journal_path: str | None,
) -> OverviewAlertItem | None:
    """Format the carbon-filter replacement alert when wear reaches threshold."""
    if wear is None:
        return None
    detail = format_carbon_filter_alert_detail(
        wear,
        lang=lang,
        overview_labels=overview_labels,
    )
    return _make_alert(
        kind="carbon_filter_replace",
        severity=wear.alert_severity,
        title=_label(
            status_labels, "alert_carbon_filter_replace", lang=lang, section="status_card"
        ),
        detail=detail,
        entity_id=ctx.entity_id("carbon_filter_wear_hours"),
        navigation_path=journal_path,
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
    resolved_lang = normalize_language(ctx.language)
    resolved_status = (
        status_labels if status_labels is not None else t_section(resolved_lang, "status_card")
    )
    resolved_overview = (
        overview_labels
        if overview_labels is not None
        else t_section(resolved_lang, "backend_widgets.overview")
    )
    snapshot = evaluate_growbox_alerts(ctx.coordinator, data)

    candidates: list[OverviewAlertItem | None] = [
        _build_fire_shutdown_alert(
            ctx,
            lang=resolved_lang,
            status_labels=resolved_status,
            snapshot=snapshot,
        ),
        _build_light_leak_alert(
            ctx,
            lang=resolved_lang,
            status_labels=resolved_status,
            snapshot=snapshot,
            light_entity_id=light_entity_id,
        ),
        _build_device_fault_alert(
            ctx,
            lang=resolved_lang,
            status_labels=resolved_status,
            overview_labels=resolved_overview,
            snapshot=snapshot,
            devices_path=devices_path,
        ),
        *_build_mold_alerts(
            ctx,
            lang=resolved_lang,
            status_labels=resolved_status,
            snapshot=snapshot,
            lung_room_path=lung_room_path,
        ),
        *_build_irrigation_lockout_alerts(
            ctx,
            lang=resolved_lang,
            status_labels=resolved_status,
            lockouts=snapshot.irrigation_lockouts,
            tent_nav_path=tent_nav_path,
        ),
        _build_grouped_zone_alert(
            ctx,
            kind="leak_sensor_unavailable",
            entity_key="irrigation_status",
            base_title=_label(
                resolved_status,
                "alert_leak_sensor_unavailable",
                lang=resolved_lang,
                section="status_card",
            ),
            base_detail=_label(
                resolved_overview,
                "alert_detail_leak_sensor_unavailable",
                lang=resolved_lang,
                section="backend_widgets.overview",
            ),
            zones=snapshot.leak_sensor_unavailable_zones,
            navigation_path=tent_nav_path,
        ),
        _build_grouped_zone_alert(
            ctx,
            kind="reservoir_nutrient_drift",
            entity_key="reservoir_nutrient_drift",
            base_title=_label(
                resolved_status,
                "alert_reservoir_nutrient_drift",
                lang=resolved_lang,
                section="status_card",
            ),
            base_detail=_label(
                resolved_overview,
                "alert_detail_reservoir_nutrient_drift",
                lang=resolved_lang,
                section="backend_widgets.overview",
            ),
            zones=snapshot.reservoir_drift_zones,
            navigation_path=tent_nav_path,
        ),
        _build_sensor_degraded_alert(
            ctx,
            data=data,
            lang=resolved_lang,
            status_labels=resolved_status,
            overview_labels=resolved_overview,
            snapshot=snapshot,
            devices_path=devices_path,
        ),
        _format_curing_burp_alert(
            ctx,
            lang=resolved_lang,
            status_labels=resolved_status,
            overview_labels=resolved_overview,
            snapshot=snapshot,
            navigation_path=tent_nav_path,
        ),
        _build_carbon_filter_alert(
            ctx,
            lang=resolved_lang,
            status_labels=resolved_status,
            overview_labels=resolved_overview,
            wear=snapshot.carbon_filter_replace,
            journal_path=journal_path,
        ),
    ]
    alerts = [item for item in candidates if item is not None]
    alerts.sort(key=lambda item: _SEVERITY_ORDER.get(item["severity"], _UNKNOWN_SEVERITY_RANK))
    return alerts
