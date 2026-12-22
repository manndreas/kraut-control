"""Live grow run, energy/cost projection, carbon filter wear & lifecycle widget builder."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...advisors.capabilities import compute_live_growbox_power_watts, has_energy_data
from ...coercion import days_since as _days_since
from ...const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_POWER_SENSOR,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
)
from ...coordinator.read_models import (
    compute_carbon_filter_wear,
    compute_run_energy_projection,
    evaluate_coordinator_harvest_readiness,
    resolve_stability_summary,
)
from ...engine import (
    PLAN_PHASES,
    ActuatorRole,
    GeneticsType,
    GrowthPhase,
    carbon_filter_wear_multiplier,
    default_phase_plan_days,
    is_phase_plan_due,
    resolve_phase_plan_days,
)
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name
from ...runs.metrics import resolve_run_display_name
from ...telemetry import opt_str as _opt_str
from ...telemetry import safe_float
from ..schemas import (
    HarvestSlotPreference,
    RunCarbonFilterPayload,
    RunEnergyPayload,
    RunEnergyPhaseItem,
    RunEnergyRoleItem,
    RunHarvestReadinessPayload,
    RunLatestTrichomeReading,
    RunLimitingFactor,
    RunOverviewPayload,
    RunPhasePlanItem,
    RunPhasePlanPayload,
    RunPhasePlanStatus,
)
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)
from .light_cycle import _serialize_lights_on_shift

_VALID_LIMITING_FACTORS: dict[str, RunLimitingFactor] = {
    "optimal": "optimal",
    "temperature": "temperature",
    "vpd": "vpd",
    "humidity": "humidity",
    "mold_risk": "mold_risk",
    "humidity_ceiling": "humidity_ceiling",
    "sensor_unavailable": "sensor_unavailable",
}


def _resolve_live_power(
    hass: HomeAssistant,
    *,
    coord: Any,
    power_sensor_eid: str | None,
    data: Any,
) -> tuple[float | None, str | None, bool, list[str]]:
    """Return ``(live_power_w, clickable_entity_id, is_unavailable, all_power_sensor_eids)``."""
    live = compute_live_growbox_power_watts(
        hass, coord=coord, power_sensor_eid=power_sensor_eid, data=data
    )
    watts = round(live.total_w, 0) if live.total_w is not None else None
    return watts, live.clickable_entity_id, live.is_unavailable, live.configured_sensor_ids


def _build_role_energy_breakdown(
    role_energy_kwh: tuple[tuple[str, float], ...],
    *,
    lang: str,
) -> list[RunEnergyRoleItem]:
    """Build sorted percentage breakdown of accumulated run energy by device role (#34)."""
    positive = [(role, float(kwh)) for role, kwh in role_energy_kwh if role and kwh > 0.0]
    total = sum(kwh for _, kwh in positive)
    if total <= 0.0:
        return []
    positive.sort(key=lambda item: (-item[1], item[0]))
    other_label = t_or(lang, "run_card.role_other", "Other / shared")
    return [
        {
            "role": role,
            "label": (
                other_label
                if role == "other"
                else t_or(lang, f"logbook.roles.{role}", role.replace("_", " "))
            ),
            "kwh": round(kwh, 2),
            "pct": round((kwh / total) * 100.0, 1),
        }
        for role, kwh in positive
    ]


def _build_energy_payload(
    hass: HomeAssistant,
    *,
    coord: Any,
    entry: Any,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    counters: Any,
    now_utc: datetime,
    active_phase: Any,
    phase_day: int,
    genetics: GeneticsType,
    data: Any,
    lang: str,
) -> RunEnergyPayload:
    """Serialize run/lifetime energy, costs, live wattage, and transparent forecast."""
    price = max(
        0.0,
        safe_float(
            entry.options.get(CONF_ELECTRICITY_PRICE_PER_KWH, DEFAULT_ELECTRICITY_PRICE_PER_KWH),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
    )
    autoflower_h = safe_float(
        entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON),
        DEFAULT_AUTOFLOWER_HOURS_ON,
    )
    raw_run_kwh = max(0.0, counters.energy_kwh_current_run)
    run_kwh = round(raw_run_kwh, 2)
    lifetime_kwh = round(max(run_kwh, counters.lifetime_energy_kwh), 2)
    # Match KrautControlRunCostSensor and project_run_electricity_cost by multiplying unrounded kWh.
    run_cost = round(raw_run_kwh * price, 2)

    targets = getattr(data.snapshot, "targets", None) if data is not None else None
    stored = coord.stored_state
    forecast = compute_run_energy_projection(
        counters=counters,
        now_utc=now_utc,
        active_phase=active_phase,
        genetics=genetics,
        price_per_kwh=price,
        phase_plan=stored.current_run_phase_plan,
        autoflower_hours_on=autoflower_h,
        active_hours_on=getattr(targets, "hours_on", None),
        active_light_intensity_pct=getattr(targets, "default_light_intensity_pct", None),
        phase_history=stored.current_run_phase_history,
        run_history=stored.run_history,
    )
    projection = forecast.projection
    remaining_days = forecast.assumed_remaining_days
    warmup_complete = forecast.warmup_complete
    warmup_remaining_h = forecast.warmup_remaining_hours

    role_breakdown = _build_role_energy_breakdown(counters.role_energy_kwh, lang=lang)
    phase_breakdown: list[RunEnergyPhaseItem] = (
        [
            {
                "phase": seg.phase,
                "label": t_or(lang, f"phases.{seg.phase}", seg.phase),
                "remaining_days": seg.remaining_days,
                "projected_kwh": seg.projected_kwh,
                "projected_cost": seg.projected_cost,
                "source": seg.source,
            }
            for seg in projection.phase_breakdown
        ]
        if projection is not None
        else []
    )

    power_sensor_eid = _opt_str(entry.options.get(CONF_POWER_SENSOR))
    live_power_w, live_power_eid, live_power_unavail, power_sensor_eids = _resolve_live_power(
        hass,
        coord=coord,
        power_sensor_eid=power_sensor_eid,
        data=data,
    )
    currency = str(getattr(hass.config, "currency", "EUR") or "EUR")

    payload: RunEnergyPayload = {
        "live_power_w": live_power_w,
        "live_power_entity_id": live_power_eid,
        "live_power_unavailable": live_power_unavail,
        "power_sensor_entity_ids": power_sensor_eids,
        "run_energy_kwh": run_kwh,
        "lifetime_energy_kwh": lifetime_kwh,
        "run_cost": run_cost,
        "projected_cost": projection.projected_total_cost if projection is not None else None,
        "projected_cost_low": (
            projection.projected_total_cost_low if projection is not None else None
        ),
        "projected_cost_high": (
            projection.projected_total_cost_high if projection is not None else None
        ),
        "projected_total_kwh": projection.projected_total_kwh if projection is not None else None,
        "forecast_method": projection.forecast_method if projection is not None else None,
        "avg_daily_cost": projection.avg_daily_cost if projection is not None else None,
        "assumed_remaining_days": remaining_days,
        "warmup_complete": warmup_complete,
        "warmup_remaining_hours": warmup_remaining_h,
        "currency": currency,
        "tariff_per_kwh": round(price, 4),
        "run_energy_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "run_energy", entity_map=entity_map
        ),
        "lifetime_energy_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "lifetime_energy", entity_map=entity_map
        ),
        "run_cost_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "run_electricity_cost", entity_map=entity_map
        ),
        "projected_cost_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "projected_run_electricity_cost", entity_map=entity_map
        ),
    }
    if role_breakdown:
        payload["role_breakdown"] = role_breakdown
    if phase_breakdown:
        payload["phase_breakdown"] = phase_breakdown
    return payload


def _build_phase_plan_payload(
    *,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    stored: Any,
    active_phase: GrowthPhase,
    phase_day: int,
    genetics: GeneticsType,
    lang: str,
) -> RunPhasePlanPayload:
    """Serialize editable per-run phase-duration timeline and advisory due indicator (#37)."""
    defaults = default_phase_plan_days(genetics)
    custom_map = stored.current_run_phase_plan
    resolved = resolve_phase_plan_days(genetics, custom_map)
    active_due, active_planned = is_phase_plan_due(
        active_phase=active_phase,
        phase_day=phase_day,
        genetics=genetics,
        custom_plan=custom_map,
    )

    completed_days_by_phase: dict[str, int] = {}
    for rec in stored.current_run_phase_history:
        if rec.ended_at is not None and rec.duration_days is not None:
            completed_days_by_phase[rec.phase] = completed_days_by_phase.get(rec.phase, 0) + max(
                1, int(rec.duration_days)
            )

    active_idx = (
        PLAN_PHASES.index(active_phase) if active_phase in PLAN_PHASES else len(PLAN_PHASES)
    )
    items: list[RunPhasePlanItem] = []
    for idx, phase in enumerate(PLAN_PHASES):
        planned = resolved[phase]
        is_custom = planned != defaults[phase]
        status: RunPhasePlanStatus
        actual_days: int | None
        if phase is active_phase:
            status = "active"
            actual_days = phase_day
        elif idx < active_idx:
            status = "completed"
            actual_days = completed_days_by_phase.get(phase.value)
        else:
            status = "upcoming"
            actual_days = None
        items.append(
            {
                "phase": phase.value,
                "label": t_or(lang, f"phases.{phase.value}", phase.value),
                "planned_days": planned,
                "actual_days": actual_days,
                "status": status,
                "is_custom": is_custom,
                "due": phase is active_phase and active_due,
            }
        )

    overdue = (
        max(0, phase_day - active_planned) if (active_due and active_planned is not None) else 0
    )
    return {
        "items": items,
        "total_planned_days": sum(resolved[p] for p in PLAN_PHASES),
        "is_custom": any(item["is_custom"] for item in items),
        "active_phase_due": active_due,
        "active_planned_days": active_planned,
        "overdue_days": overdue,
        "phase_plan_due_entity_id": _lookup_entity_id(
            entity_reg, entry_id, "phase_plan_due", entity_map=entity_map
        ),
    }


def _build_harvest_readiness_payload(
    *,
    coord: Any,
    entry_id: str,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    now_utc: datetime,
) -> RunHarvestReadinessPayload | None:
    """Serialize advisory harvest readiness section during flowering (or when checks exist)."""
    local_dt = dt_util.as_local(now_utc)
    ev = evaluate_coordinator_harvest_readiness(coord, now_utc=now_utc, local_dt=local_dt)
    if not ev.is_relevant:
        return None
    tr = ev.trichome_trend
    latest: RunLatestTrichomeReading | None = None
    if (
        tr.latest_clear_pct is not None
        and tr.latest_cloudy_pct is not None
        and tr.latest_amber_pct is not None
        and tr.latest_timestamp_utc is not None
        and tr.latest_run_day is not None
    ):
        latest = {
            "clear_pct": tr.latest_clear_pct,
            "cloudy_pct": tr.latest_cloudy_pct,
            "amber_pct": tr.latest_amber_pct,
            "timestamp_utc": tr.latest_timestamp_utc.isoformat(),
            "run_day": tr.latest_run_day,
        }
    slot_pref: HarvestSlotPreference = (
        "end_of_dark_period" if ev.slot_window.preference == "end_of_dark_period" else "any_time"
    )
    return {
        "reference_basis": ev.reference_basis,
        "current_day": ev.current_day,
        "window_start_day": ev.window_start_day,
        "window_end_day": ev.window_end_day,
        "expected_harvest_day": ev.expected_harvest_day,
        "window_status": ev.window_status,
        "progress_pct": ev.progress_pct,
        "trichome_count": tr.sample_count,
        "latest_trichomes": latest,
        "trichome_stage": tr.stage,
        "estimated_days_to_target": tr.estimated_days_to_target,
        "harvest_slot_preference": slot_pref,
        "harvest_ready_marked": ev.harvest_ready_marked,
        "slot_available": ev.slot_window.is_available,
        "slot_open_now": ev.slot_window.is_open_now,
        "slot_start_utc": (
            ev.slot_window.window_start_utc.isoformat()
            if ev.slot_window.window_start_utc is not None
            else None
        ),
        "slot_end_utc": (
            ev.slot_window.window_end_utc.isoformat()
            if ev.slot_window.window_end_utc is not None
            else None
        ),
        "drying_readiness_status": ev.drying_readiness.status,
        "drying_room_temp_c": ev.drying_readiness.temp_c,
        "drying_room_rh_pct": ev.drying_readiness.rh_pct,
        "harvest_slot_entity_id": _lookup_entity_id(
            entity_reg, entry_id, "harvest_slot_open", entity_map=entity_map
        ),
    }


def _build_carbon_filter_payload(
    *,
    entry: Any,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    counters: Any,
    data: Any,
) -> RunCarbonFilterPayload | None:
    """Serialize humidity-weighted carbon filter wear bar when exhaust + AKF are enabled."""
    wear = compute_carbon_filter_wear(entry, counters)
    if wear is None:
        return None

    wear_hours, max_hours, wear_pct, status = (
        wear.wear_hours,
        wear.max_hours,
        wear.wear_pct,
        wear.status,
    )
    grow_metrics = data.result.growbox_metrics if data is not None else None
    canopy_rh = round(grow_metrics.relative_humidity_pct, 1) if grow_metrics is not None else None
    # Wear only accumulates while exhaust runs; avoid warning of active high-RH wear in Standby/off.
    exhaust_on = data is not None and any(
        act.role is ActuatorRole.EXHAUST_FAN and act.is_on for act in data.snapshot.actuators
    )
    multiplier = (
        round(carbon_filter_wear_multiplier(canopy_rh), 2)
        if exhaust_on and canopy_rh is not None
        else 1.0
    )

    return {
        "wear_hours": wear_hours,
        "max_hours": max_hours,
        "wear_pct": wear_pct,
        "status": status,
        "current_multiplier": multiplier,
        "canopy_rh_pct": canopy_rh,
        "entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "carbon_filter_wear_hours", entity_map=entity_map
        ),
    }


def build_run_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> RunOverviewPayload:
    """Build live run, stability, energy/cost, and carbon-filter payload for ``run-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    run_labels: dict[str, str] = t_section(resolved_lang, "run_card")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "labels": run_labels,
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    name = entry_display_name(entry)

    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    now_utc = data.snapshot.now_utc if data is not None else dt_util.utcnow()
    counters = data.result.counters if data is not None else stored.counters

    run_number = max(1, stored.run_counter)
    raw_run_name = stored.current_run_name or stored.current_run_metadata.run_name
    display_name = resolve_run_display_name(
        run_name=raw_run_name,
        cultivar=stored.current_run_metadata.cultivar,
        started_at=counters.run_started_at,
        run_number=run_number,
        run_id=stored.current_run_id,
        lang=resolved_lang,
    )
    run_name = display_name
    phase_day = _days_since(counters.phase_started_at, now_utc)
    run_day = _days_since(counters.run_started_at, now_utc)

    raw_gen = stored.current_run_metadata.genetics_type or entry.data.get(CONF_GENETICS_TYPE)
    genetics = (
        GeneticsType.AUTOFLOWER
        if raw_gen == GeneticsType.AUTOFLOWER.value
        else GeneticsType.PHOTOPERIOD
    )

    breakdown = data.result.stability_breakdown if data is not None else None
    raw_limiting = breakdown.limiting_factor if breakdown is not None else "optimal"
    limiting_factor: RunLimitingFactor = _VALID_LIMITING_FACTORS.get(raw_limiting, "optimal")

    stability = resolve_stability_summary(data.result if data is not None else None, counters)
    stability_current = stability.current_pct
    stability_level = stability.level
    stability_run_avg = stability.run_avg_pct

    energy_payload = (
        _build_energy_payload(
            hass,
            coord=coord,
            entry=entry,
            entity_reg=entity_reg,
            entity_map=entity_map,
            counters=counters,
            now_utc=now_utc,
            active_phase=active_phase,
            phase_day=phase_day,
            genetics=genetics,
            data=data,
            lang=resolved_lang,
        )
        if has_energy_data(coord, counters)
        else None
    )

    carbon_filter_payload = _build_carbon_filter_payload(
        entry=entry,
        entity_reg=entity_reg,
        entity_map=entity_map,
        counters=counters,
        data=data,
    )
    phase_plan_payload = _build_phase_plan_payload(
        entry_id=entry.entry_id,
        entity_reg=entity_reg,
        entity_map=entity_map,
        stored=stored,
        active_phase=active_phase,
        phase_day=phase_day,
        genetics=genetics,
        lang=resolved_lang,
    )
    harvest_readiness_payload = _build_harvest_readiness_payload(
        coord=coord,
        entry_id=entry.entry_id,
        entity_reg=entity_reg,
        entity_map=entity_map,
        now_utc=now_utc,
    )
    # Use live wall-clock time so a shift that just finished clears before the next 30s tick.
    active_shift = coord.resolve_effective_photoperiod(counters=counters).active_shift
    lights_on_shift_payload = _serialize_lights_on_shift(active_shift)

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": name,
        "run_id": stored.current_run_id,
        "run_number": run_number,
        "run_name": run_name,
        "display_name": display_name,
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": phase_day,
        "run_day": run_day,
        "genetics_type": genetics.value,
        "stability_current_pct": stability_current,
        "stability_run_avg_pct": stability_run_avg,
        "stability_level": stability_level,
        "limiting_factor": limiting_factor,
        "energy": energy_payload,
        "carbon_filter": carbon_filter_payload,
        "phase_plan": phase_plan_payload,
        "harvest_readiness": harvest_readiness_payload,
        "lights_on_shift": lights_on_shift_payload,
        "entities": {
            "status": _lookup_entity_id(
                entity_reg, entry.entry_id, "status", entity_map=entity_map
            ),
            "growth_phase": _lookup_entity_id(
                entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
            ),
            "phase_day": _lookup_entity_id(
                entity_reg, entry.entry_id, "phase_day", entity_map=entity_map
            ),
            "run_day": _lookup_entity_id(
                entity_reg, entry.entry_id, "run_day", entity_map=entity_map
            ),
            "stability_score": _lookup_entity_id(
                entity_reg, entry.entry_id, "stability_score", entity_map=entity_map
            ),
        },
        "server_now_utc": now_utc.isoformat(),
        "labels": run_labels,
    }
