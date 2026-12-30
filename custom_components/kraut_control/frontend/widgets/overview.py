"""Live Mission-Control growbox overview widget payload builder."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...activity_log import priority_code
from ...advisors.capabilities import is_grow_light_dimmable
from ...bindings import get_role_control
from ...cameras import ConfiguredCamera, resolve_configured_cameras
from ...coercion import days_since, ensure_utc, opt_str, strict_finite_float
from ...const import CONF_CONTAINER_HUMIDITY_SENSOR
from ...coordinator.formatting import (
    format_action_hint,
    format_advisor_recommendation,
    format_heat_wave_summary,
)
from ...coordinator.read_models import (
    collect_curing_container_states,
    collect_override_summary,
    resolve_drying_equilibrium_display,
    resolve_stability_summary,
)
from ...engine import (
    ActuatorRole,
    ControllerStatus,
    EffectivePhaseTargets,
    GrowthPhase,
    OperatingMode,
    RunType,
    is_manual_inspection_light_active,
    normalize_run_type,
)
from ...entity_state import is_present_but_unavailable
from ...i18n import t_or, t_section
from ...identifiers import friendly_entity_name, strip_actuator_role_prefix
from ...runs.snapshots import group_media_by_camera
from ..schemas import (
    GrowboxOverviewPayload,
    HeatWaveAdvisoryPayload,
    NumberBand,
    OverviewActionHintItem,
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
from .alerts import build_active_growbox_alerts, build_fire_shutdown_banner
from .common import WidgetContext, resolve_widget_context
from .journal import _snapshot_api_url
from .light_cycle import _read_light_telemetry, _resolve_light_adapter

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData, KrautControlCoordinator
    from ...engine import HeatWaveAdvisory, PersistentCounters
    from ...engine.models import ActionHint, LimitedActuatorSummary
    from ...persistence import RunJournalEntry, StoredGrowboxState

__all__ = ["build_growbox_overview_response", "build_heat_wave_advisory_payload"]

_SAFETY_THERMAL_SHUTOFF: Final = "critical_over_temperature"


def _round_finite(value: object, decimals: int) -> float | None:
    """Round a finite non-bool number to ``decimals`` without ``-0.0``, else ``None``."""
    parsed = strict_finite_float(value)
    return round(parsed, decimals) + 0.0 if parsed is not None else None


def _finite_band(
    low: object,
    high: object,
    *,
    decimals: int | None = None,
) -> NumberBand | None:
    """Return an ordered finite ``(low, high)`` pair (optionally rounded), else ``None``."""
    lo = strict_finite_float(low)
    hi = strict_finite_float(high)
    if lo is None or hi is None:
        return None
    if lo > hi:
        lo, hi = hi, lo
    if decimals is not None:
        return round(lo, decimals) + 0.0, round(hi, decimals) + 0.0
    return lo + 0.0, hi + 0.0


def _classify_overview_metric(
    *,
    value: float | None,
    unavailable: bool,
    band: tuple[float, float] | None,
    hard_max: float | None = None,
    raw_value: float | None = None,
) -> OverviewMetricStatus:
    """Classify a live climate reading against its active target band and optional hard ceiling."""
    safe_val = strict_finite_float(value)
    if unavailable or safe_val is None:
        return "unavailable"
    safe_raw = strict_finite_float(raw_value)
    ceiling_val = safe_raw if safe_raw is not None else safe_val
    safe_hard_max = strict_finite_float(hard_max)
    if safe_hard_max is not None and ceiling_val > safe_hard_max:
        return "above_ceiling"
    norm_band = _finite_band(band[0], band[1]) if band is not None else None
    if norm_band is None:
        return "neutral"
    low, high = norm_band
    if safe_val < low:
        return "below"
    if safe_val > high:
        return "above"
    return "in_range"


def _resolve_effective_targets(
    coord: KrautControlCoordinator,
    *,
    active_phase: GrowthPhase,
    operating_mode: OperatingMode,
) -> EffectivePhaseTargets:
    """Return active phase targets, rebuilding if stored phase or mode moved ahead of last tick."""
    targets = coord.effective_targets()
    if targets.phase is not active_phase or targets.is_manual_targets != (
        operating_mode is OperatingMode.MANUAL
    ):
        return coord.build_effective_targets()
    return targets


def _is_inspection_timer_active(
    *,
    stored: StoredGrowboxState,
    data: GrowboxCoordinatorData | None,
    now_utc: datetime,
    dark_period_guard: bool,
    photo_is_lights_on: bool,
) -> bool:
    """Return True while the manual inspection timer is active and not safety-suppressed."""
    thermal_shutoff_latched = bool(
        data.result.counters.thermal_shutoff_latched
        if data is not None
        else stored.counters.thermal_shutoff_latched
    )
    safety_codes = (
        {ev.code for ev in data.result.safety_events} if data is not None else frozenset()
    )
    # P0 thermal shutoff (including a persisted cold-boot latch) always suppresses inspection light.
    if thermal_shutoff_latched or _SAFETY_THERMAL_SHUTOFF in safety_codes:
        return False
    return is_manual_inspection_light_active(
        inspection_until=stored.inspection_light_until,
        now_utc=now_utc,
        operating_mode=stored.operating_mode,
        dark_period_guard=dark_period_guard,
        photo_is_lights_on=photo_is_lights_on,
        status=data.result.status if data is not None else None,
    )


def _collect_status_timers(
    ctx: WidgetContext,
    *,
    now_utc: datetime,
    targets: EffectivePhaseTargets,
    photo_is_lights_on: bool,
    data: GrowboxCoordinatorData | None,
    latest_hold: datetime | None,
) -> list[OverviewTimerItem]:
    """Collect active UTC-normalized maintenance, hold, and inspection countdown timers."""
    stored = ctx.coordinator.stored_state
    timers: list[OverviewTimerItem] = []

    if stored.maintenance_pause_until is not None:
        maint_until = ensure_utc(stored.maintenance_pause_until)
        if maint_until > now_utc:
            timers.append(
                {
                    "kind": "maintenance_pause",
                    "ends_at_utc": maint_until.isoformat(),
                    "entity_id": opt_str(ctx.entity_id("maintenance_pause_ends_at")),
                }
            )

    if latest_hold is not None:
        timers.append(
            {
                "kind": "manual_hold",
                "ends_at_utc": ensure_utc(latest_hold).isoformat(),
                "entity_id": opt_str(ctx.entity_id("manual_hold_ends_at")),
            }
        )

    insp_until = stored.inspection_light_until
    if insp_until is not None and _is_inspection_timer_active(
        stored=stored,
        data=data,
        now_utc=now_utc,
        dark_period_guard=targets.dark_period_light_leak_guard,
        photo_is_lights_on=photo_is_lights_on,
    ):
        timers.append(
            {
                "kind": "inspection_light",
                "ends_at_utc": ensure_utc(insp_until).isoformat(),
            }
        )
    return timers


def _serialize_limited_actuators(
    items: Sequence[LimitedActuatorSummary],
    *,
    lang: str,
) -> list[OverviewLimitedActuatorItem]:
    """Serialize relevant active actuator limits with finite, bounded percentages."""
    result: list[OverviewLimitedActuatorItem] = []
    for item in items:
        if not item.relevant:
            continue
        raw_unconstrained = strict_finite_float(item.unconstrained_pct)
        raw_applied = strict_finite_float(item.applied_pct)
        if raw_unconstrained is None or raw_applied is None:
            continue
        actuator_id = strip_actuator_role_prefix(item.actuator_id.strip())
        if not actuator_id:
            continue
        result.append(
            {
                "actuator_id": actuator_id,
                "role": item.role.value,
                "role_label": t_or(lang, f"logbook.roles.{item.role.value}", item.role.value),
                "kind": item.kind,
                "unconstrained_pct": round(min(100.0, max(0.0, raw_unconstrained)), 1) + 0.0,
                "applied_pct": round(min(100.0, max(0.0, raw_applied)), 1) + 0.0,
                "safety_purge_capped": bool(item.safety_purge_capped),
            }
        )
    return result


def build_heat_wave_advisory_payload(
    advisory: HeatWaveAdvisory,
    *,
    lang: str,
) -> HeatWaveAdvisoryPayload:
    """Serialize a ``HeatWaveAdvisory`` into a typed WebSocket payload with localized summary."""
    return {
        "severity": advisory.severity,
        "start_date": advisory.start_date.isoformat(),
        "end_date": advisory.end_date.isoformat(),
        "peak_date": advisory.peak_date.isoformat(),
        "peak_temp_c": round(advisory.peak_temp_c, 1) + 0.0,
        "threshold_c": round(advisory.threshold_c, 1) + 0.0,
        "excess_c": round(advisory.excess_c, 1) + 0.0,
        "hot_days_count": advisory.hot_days_count,
        "days_until_start": advisory.days_until_start,
        "cooling_limited": advisory.cooling_limited,
        "recommendations": list(advisory.recommendations),
        "suggested_lights_on_time": (
            advisory.suggested_lights_on_time.strftime("%H:%M")
            if advisory.suggested_lights_on_time is not None
            else None
        ),
        "source_entity_id": advisory.source_entity_id,
        "summary": format_heat_wave_summary(advisory, lang=lang),
    }


def _serialize_action_hints(
    hints: Sequence[ActionHint],
    *,
    lang: str,
    heat_wave: HeatWaveAdvisory | None = None,
) -> list[OverviewActionHintItem]:
    """Serialize advisory live action hints for the overview status chip."""
    items: list[OverviewActionHintItem] = []
    for hint in hints:
        formatted = format_action_hint(hint, lang=lang, heat_wave=heat_wave)
        item: OverviewActionHintItem = {
            "code": formatted["code"],
            "severity": formatted["severity"],
            "title": formatted["title"],
            "detail": formatted["detail"],
        }
        if "since" in formatted:
            item["since"] = formatted["since"]
        items.append(item)
    return items


def _build_status_payload(
    ctx: WidgetContext,
    *,
    status_labels: Mapping[str, str],
    now_utc: datetime,
    targets: EffectivePhaseTargets,
    photo_is_lights_on: bool,
    data: GrowboxCoordinatorData | None,
) -> OverviewStatusPayload:
    """Serialize controller status, P0-P4 priority, active overrides, and countdown timers."""
    safe_now_utc = ensure_utc(now_utc)
    if data is None:
        timers = _collect_status_timers(
            ctx,
            now_utc=safe_now_utc,
            targets=targets,
            photo_is_lights_on=photo_is_lights_on,
            data=None,
            latest_hold=None,
        )
        standby = ControllerStatus.STANDBY.value
        grace_tracker = getattr(ctx.coordinator, "startup_grace", None)
        return {
            "state": standby,
            "label": opt_str(status_labels.get("state_standby")) or standby,
            "reason": "",
            "priority": None,
            "climate_conflict": None,
            "advisor_recommendation": None,
            "startup_grace_active": (
                bool(grace_tracker.in_grace_period()) if grace_tracker is not None else False
            ),
            "manual_override_names": [],
            "excluded_actuators_count": 0,
            "excluded_actuator_names": [],
            "timers": timers,
        }

    hass = ctx.hass
    resolved_lang = ctx.language
    status_val = data.result.status.value
    status_label = opt_str(status_labels.get(f"state_{status_val}")) or status_val
    reason_key = opt_str(data.result.reason_key)
    reason_text = (
        t_or(resolved_lang, f"logbook.reasons.{reason_key}", reason_key)
        if reason_key is not None
        else ""
    )

    overrides = collect_override_summary(data, safe_now_utc)
    timers = _collect_status_timers(
        ctx,
        now_utc=safe_now_utc,
        targets=targets,
        photo_is_lights_on=photo_is_lights_on,
        data=data,
        latest_hold=overrides.latest_hold_until,
    )
    excluded_ids = overrides.excluded_entity_ids

    status_payload: OverviewStatusPayload = {
        "state": status_val,
        "label": status_label,
        "reason": reason_text,
        "priority": priority_code(data.result.active_priority),
        "climate_conflict": data.result.climate_conflict,
        "advisor_recommendation": format_advisor_recommendation(
            getattr(data.result, "advisor_recommendation", None), lang=resolved_lang
        ),
        "startup_grace_active": bool(getattr(data, "in_startup_grace", False)),
        "manual_override_names": [
            friendly_entity_name(hass, eid) for eid in overrides.held_entity_ids
        ],
        "excluded_actuators_count": len(excluded_ids),
        "excluded_actuator_names": [friendly_entity_name(hass, eid) for eid in excluded_ids],
        "timers": timers,
    }
    if relevant_limits := _serialize_limited_actuators(
        data.result.limited_actuators, lang=resolved_lang
    ):
        status_payload["limited_actuators"] = relevant_limits
    advisory = getattr(data.result, "heat_wave_advisory", None)
    if action_hint_items := _serialize_action_hints(
        data.result.action_hints,
        lang=resolved_lang,
        heat_wave=advisory,
    ):
        status_payload["action_hints"] = action_hint_items
    if advisory is not None:
        status_payload["heat_wave_advisory"] = build_heat_wave_advisory_payload(
            advisory, lang=resolved_lang
        )
    return status_payload


def _extract_live_climate_readings(
    data: GrowboxCoordinatorData | None,
    *,
    temp_unavail: bool,
    rh_unavail: bool,
    vpd_unavail: bool,
) -> tuple[float | None, float | None, float | None, float | None]:
    """Return finite ``(temp_val, rh_val, raw_rh_val, vpd_val)`` from the latest tick."""
    if data is None:
        return None, None, None, None
    gb = data.snapshot.growbox
    metrics = data.result.growbox_metrics
    temp_val = None if temp_unavail else _round_finite(gb.temperature_c, 1)
    raw_rh_val = None if rh_unavail else strict_finite_float(gb.relative_humidity_pct)
    rh_val = _round_finite(raw_rh_val, 1)
    vpd_val = None if vpd_unavail or metrics is None else _round_finite(metrics.leaf_vpd_kpa, 2)
    return temp_val, rh_val, raw_rh_val, vpd_val


def _build_metrics_payload(
    *,
    data: GrowboxCoordinatorData | None,
    targets: EffectivePhaseTargets,
    photo_is_lights_on: bool,
    temp_eid: str | None,
    rh_eid: str | None,
    vpd_eid: str | None,
    temp_unavail: bool,
    rh_unavail: bool,
    vpd_unavail: bool,
) -> OverviewMetricsPayload:
    """Build target-band classified temperature, humidity, and leaf-VPD KPI payloads."""
    temp_val, rh_val, raw_rh_val, vpd_val = _extract_live_climate_readings(
        data,
        temp_unavail=temp_unavail,
        rh_unavail=rh_unavail,
        vpd_unavail=vpd_unavail,
    )
    active_temp_band = targets.day_temp_c if photo_is_lights_on else targets.night_temp_c
    temp_band = (
        _finite_band(active_temp_band.low, active_temp_band.high, decimals=1)
        if targets.control_temperature
        else None
    )
    rh_band = (
        _finite_band(targets.target_rh_pct.low, targets.target_rh_pct.high, decimals=1)
        if targets.control_rh
        else None
    )
    raw_hard_max_rh = strict_finite_float(targets.effective_max_rh_pct)
    hard_max_rh = _round_finite(raw_hard_max_rh, 1)
    vpd_band = (
        _finite_band(
            targets.target_leaf_vpd_kpa.low,
            targets.target_leaf_vpd_kpa.high,
            decimals=2,
        )
        if targets.target_leaf_vpd_kpa is not None
        else None
    )

    return {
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
                hard_max=raw_hard_max_rh,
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


def _build_light_summary(
    ctx: WidgetContext,
    *,
    photo_is_lights_on: bool,
    now_utc: datetime,
) -> OverviewLightPayload | None:
    """Serialize compact grow-light photoperiod summary when a grow light is configured."""
    grow_light_eid = opt_str(get_role_control(ctx.entry.data, ActuatorRole.GROW_LIGHT))
    if grow_light_eid is None:
        return None

    coord = ctx.coordinator
    light_adapter = _resolve_light_adapter(coord.adapters, grow_light_eid)
    is_dimmable = (
        light_adapter.ui_capability_kind() == "variable"
        if light_adapter is not None
        else is_grow_light_dimmable(ctx.hass, grow_light_eid)
    )
    actual_is_on, is_unavailable, level_pct, _, _ = _read_light_telemetry(
        ctx.hass, coord.adapters, grow_light_eid, now_utc
    )
    # Never silently substitute scheduled state when actual hardware state could not be read.
    unavailable = is_unavailable or actual_is_on is None
    return {
        "is_on": False if unavailable else bool(actual_is_on),
        "scheduled_is_on": bool(photo_is_lights_on),
        "unavailable": unavailable,
        "is_dimmable": is_dimmable,
        "level_pct": None if unavailable else level_pct,
        "entity_id": grow_light_eid,
    }


def _build_drying_summary(
    ctx: WidgetContext,
    *,
    active_phase: GrowthPhase,
    counters: PersistentCounters,
    data: GrowboxCoordinatorData | None,
) -> OverviewDryingPayload | None:
    """Serialize compact Drying 60/60 equilibrium progress for drying-phase growboxes."""
    if active_phase is not GrowthPhase.DRYING:
        return None
    eq = resolve_drying_equilibrium_display(
        raw_hours=counters.drying_equilibrium_hours,
        reached=data.result.drying_equilibrium_reached if data is not None else None,
    )
    return {
        "equilibrium_hours": eq.hours,
        "equilibrium_target_hours": eq.target_hours,
        "equilibrium_ready": eq.ready,
        "entity_id": opt_str(ctx.entity_id("drying_equilibrium_ready")),
    }


def _build_curing_summary(
    ctx: WidgetContext,
    *,
    data: GrowboxCoordinatorData | None,
    now_utc: datetime,
) -> OverviewCuringPayload | None:
    """Serialize compact curing jar humidity range for the meta footer when jars exist."""
    container_rows = collect_curing_container_states(ctx.hass, ctx.coordinator, data, now_utc)
    if not container_rows:
        return None

    humidities: list[float] = []
    burp_count = 0
    first_eid: str | None = None
    first_burp_eid: str | None = None
    for sub, snap, jar_burp in container_rows:
        if (rh_pct := _round_finite(snap.humidity_pct, 1)) is not None:
            humidities.append(rh_pct)
        jar_eid = opt_str(
            ctx.entity_id("curing_jar_humidity", subentry_id=sub.subentry_id)
        ) or opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))
        if first_eid is None and jar_eid is not None:
            first_eid = jar_eid
        if jar_burp:
            burp_count += 1
            if first_burp_eid is None and jar_eid is not None:
                first_burp_eid = jar_eid

    return {
        "container_count": len(container_rows),
        "burp_needed_count": burp_count,
        "min_rh_pct": min(humidities) if humidities else None,
        "max_rh_pct": max(humidities) if humidities else None,
        "entity_id": first_burp_eid or first_eid,
    }


def _resolve_last_snapshot_url(
    entry_id: str,
    journal: Sequence[RunJournalEntry],
    configured_cameras: Sequence[ConfiguredCamera],
) -> str | None:
    """Return the latest stored primary-camera snapshot URL (excluding user uploads)."""
    if not configured_cameras:
        return None
    primary_id = configured_cameras[0].entity_id
    primary_media: list[tuple[datetime, str]] = []
    for bucket in group_media_by_camera(journal, configured_cameras=configured_cameras):
        cleaned_cam = opt_str(bucket.camera_id)
        # Fold legacy blank/mixed-case camera IDs into the canonical primary camera.
        if cleaned_cam is None or cleaned_cam.lower() == primary_id:
            primary_media.extend(
                (ensure_utc(rec.captured_at), file_path)
                for rec in bucket.media
                if (file_path := opt_str(rec.file_path)) is not None and file_path.lstrip("/")
            )
    if not primary_media:
        return None
    _, newest_path = max(primary_media)
    return _snapshot_api_url(entry_id, newest_path)


def build_growbox_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    is_admin: bool = True,
) -> GrowboxOverviewPayload:
    """Build compact Mission-Control overview payload for ``overview-card``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
        }

    status_labels = t_section(resolved_lang, "status_card")
    overview_labels = t_section(resolved_lang, "backend_widgets.overview")
    entry = ctx.entry
    coord = ctx.coordinator
    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    operating_mode = stored.operating_mode
    now_utc = ensure_utc(dt_util.utcnow())
    local_dt = dt_util.as_local(now_utc)
    counters = data.result.counters if data is not None else stored.counters

    targets = _resolve_effective_targets(
        coord,
        active_phase=active_phase,
        operating_mode=operating_mode,
    )
    cfg = coord.controller_config()
    photo_win = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=cfg,
        targets=targets,
        counters=counters,
    ).window

    temp_eid = opt_str(ctx.entity_id("canopy_temperature"))
    rh_eid = opt_str(ctx.entity_id("canopy_humidity"))
    vpd_eid = opt_str(ctx.entity_id("leaf_vpd"))

    temp_unavail = is_present_but_unavailable(hass, temp_eid)
    rh_unavail = is_present_but_unavailable(hass, rh_eid)
    vpd_unavail = is_present_but_unavailable(hass, vpd_eid)

    metrics_payload = _build_metrics_payload(
        data=data,
        targets=targets,
        photo_is_lights_on=photo_win.is_lights_on,
        temp_eid=temp_eid,
        rh_eid=rh_eid,
        vpd_eid=vpd_eid,
        temp_unavail=temp_unavail,
        rh_unavail=rh_unavail,
        vpd_unavail=vpd_unavail,
    )
    light_payload = _build_light_summary(
        ctx,
        photo_is_lights_on=photo_win.is_lights_on,
        now_utc=now_utc,
    )
    drying_payload = _build_drying_summary(
        ctx,
        active_phase=active_phase,
        counters=counters,
        data=data,
    )
    curing_payload = _build_curing_summary(ctx, data=data, now_utc=now_utc)
    nav = ctx.nav_paths()

    stability = resolve_stability_summary(
        data.result if data is not None else None,
        counters,
        climate_sensors_unavailable=temp_unavail and rh_unavail,
    )
    stability_current = stability.current_pct
    stability_level: RunStabilityLevel | None = (
        stability.level if stability_current is not None else None
    )
    configured_cameras = resolve_configured_cameras(entry.options)
    camera_eid = configured_cameras[0].entity_id if configured_cameras else None
    last_snapshot_url = _resolve_last_snapshot_url(
        entry.entry_id,
        stored.current_run_journal,
        configured_cameras,
    )
    mode_val = operating_mode.value
    mode_label = opt_str(overview_labels.get(f"mode_{mode_val}")) or mode_val

    payload: GrowboxOverviewPayload = {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "navigation_path": nav.view_path,
        "devices_path": nav.devices_path,
        "journal_path": nav.journal_path,
        "settings_path": nav.settings_path if is_admin is True else None,
        "field_guide_path": nav.field_guide_path,
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": days_since(counters.phase_started_at, now_utc),
        "operating_mode": mode_val,
        "operating_mode_label": mode_label,
        "status": _build_status_payload(
            ctx,
            status_labels=status_labels,
            now_utc=now_utc,
            targets=targets,
            photo_is_lights_on=photo_win.is_lights_on,
            data=data,
        ),
        "alerts": build_active_growbox_alerts(
            ctx,
            data=data,
            tent_nav_path=nav.view_path,
            devices_path=nav.devices_path,
            journal_path=nav.journal_path,
            lung_room_path=nav.lung_rooms_path,
            light_entity_id=light_payload.get("entity_id") if light_payload is not None else None,
            status_labels=status_labels,
            overview_labels=overview_labels,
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
            "status": opt_str(ctx.entity_id("status")),
            "temp": temp_eid,
            "rh": rh_eid,
            "vpd": vpd_eid,
            "operating_mode": opt_str(ctx.entity_id("operating_mode")),
            "growth_phase": opt_str(ctx.entity_id("growth_phase")),
            "stability_score": opt_str(ctx.entity_id("stability_score")),
        },
        "server_now_utc": now_utc.isoformat(),
    }
    if normalize_run_type(stored.current_run_metadata.run_type) is RunType.MOTHER:
        payload["run_type"] = "mother"
    if (fire_banner := build_fire_shutdown_banner(ctx, is_admin=is_admin)) is not None:
        payload["fire_shutdown"] = fire_banner
    return payload
