"""Live grow run, energy/cost projection, carbon filter wear & lifecycle widget builder."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_NAME,
)
from ...engine import (
    ActuatorRole,
    GeneticsType,
    carbon_filter_wear_multiplier,
    estimate_remaining_run_days,
    project_run_electricity_cost,
)
from ...i18n import normalize_language, t_or, t_section
from ...telemetry import opt_str as _opt_str
from ...telemetry import read_power_watts, safe_float
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_payload,
    _resolve_entry_for_widget,
)

_VALID_LIMITING_FACTORS: frozenset[str] = frozenset(
    {
        "optimal",
        "temperature",
        "vpd",
        "humidity",
        "mold_risk",
        "humidity_ceiling",
        "sensor_unavailable",
    }
)


def _days_since(start: datetime | None, now: datetime) -> int:
    """Return 1-indexed elapsed whole days matching ``phase_day``/``run_day`` sensors."""
    if start is None:
        return 1
    return max(1, int((now - start).total_seconds() // 86400) + 1)


def _has_energy_data(coord: Any, counters: Any) -> bool:
    """Return True when the growbox exposes power telemetry or recorded energy."""
    entry = coord.entry
    if counters.energy_kwh_current_run > 0.0 or counters.lifetime_energy_kwh > 0.0:
        return True
    return bool(
        entry.options.get(CONF_POWER_SENSOR)
        or entry.options.get(CONF_HUMIDIFIER_POWER_SENSOR)
        or entry.options.get(CONF_DEHUMIDIFIER_POWER_SENSOR)
        or entry.data.get(CONF_EXHAUST_POWER_SENSOR)
        or any(sub.data.get(CONF_PUMP_POWER_SENSOR) for sub in coord.irrigation_zone_subentries)
        or any(adapter.power_sensor_entity_id is not None for adapter in coord.adapters.values())
    )


def _resolve_live_power(
    hass: HomeAssistant,
    *,
    coord: Any,
    power_sensor_eid: str | None,
    data: Any,
) -> tuple[float | None, str | None, bool, list[str]]:
    """Sum deduplicated live growbox power (W) across standalone and actuator power sensors.

    Returns ``(live_power_w, clickable_entity_id, is_unavailable, all_power_sensor_eids)``.
    Matches ``coordinator`` energy integration and ``ai_advisor`` live wattage semantics.
    """
    configured_sensors: set[str] = set()
    if power_sensor_eid is not None:
        configured_sensors.add(power_sensor_eid)
    for adapter in coord.adapters.values():
        if adapter.power_sensor_entity_id is not None:
            configured_sensors.add(adapter.power_sensor_entity_id)

    seen_sensors: set[str] = set()
    contributing_sensors: list[str] = []
    total = 0.0
    found_any = False

    owned_by_adapter = power_sensor_eid is not None and any(
        adapter.power_sensor_entity_id == power_sensor_eid for adapter in coord.adapters.values()
    )
    if power_sensor_eid is not None and (not owned_by_adapter or data is None):
        val = read_power_watts(hass, power_sensor_eid)
        if val is not None:
            total += val
            found_any = True
            seen_sensors.add(power_sensor_eid)
            contributing_sensors.append(power_sensor_eid)

    if data is not None:
        for act in data.snapshot.actuators:
            if act.power_sensor_id is not None:
                configured_sensors.add(act.power_sensor_id)
            if act.power_w is None or not math.isfinite(act.power_w):
                continue
            if act.power_sensor_id is not None:
                if act.power_sensor_id in seen_sensors:
                    continue
                seen_sensors.add(act.power_sensor_id)
                contributing_sensors.append(act.power_sensor_id)
            total += max(0.0, act.power_w)
            found_any = True

    live_power_w = round(total, 0) if found_any else None
    is_unavailable = bool(configured_sensors) and not found_any
    # Only expose a clickable entity_id when a single sensor backs the pill (avoid opening
    # one plug when displaying a multi-sensor sum, or linking an unrelated offline sensor).
    if found_any and len(contributing_sensors) == 1 and len(configured_sensors) <= 1:
        clickable_eid: str | None = contributing_sensors[0]
    elif is_unavailable and len(configured_sensors) == 1:
        clickable_eid = next(iter(configured_sensors))
    else:
        clickable_eid = None

    return live_power_w, clickable_eid, is_unavailable, sorted(configured_sensors)


def _classify_stability_level(score: float) -> str:
    if score >= 85.0:
        return "good"
    if score >= 70.0:
        return "warn"
    return "poor"


def _classify_akf_status(wear_pct: float) -> str:
    if wear_pct >= 95.0:
        return "replace"
    if wear_pct >= 80.0:
        return "warning"
    return "ok"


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
) -> dict[str, Any]:
    """Serialize run/lifetime energy, costs, live wattage, and transparent forecast."""
    price = max(
        0.0,
        safe_float(
            entry.options.get(CONF_ELECTRICITY_PRICE_PER_KWH, DEFAULT_ELECTRICITY_PRICE_PER_KWH),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
    )
    raw_run_kwh = max(0.0, counters.energy_kwh_current_run)
    run_kwh = round(raw_run_kwh, 2)
    lifetime_kwh = round(max(run_kwh, counters.lifetime_energy_kwh), 2)
    # Match KrautControlRunCostSensor and project_run_electricity_cost by multiplying unrounded kWh.
    run_cost = round(raw_run_kwh * price, 2)

    elapsed_hours = (
        max(0.0, (now_utc - counters.run_started_at).total_seconds() / 3600.0)
        if counters.run_started_at is not None
        else 0.0
    )
    projection = project_run_electricity_cost(
        current_energy_kwh=raw_run_kwh,
        elapsed_hours=elapsed_hours,
        price_per_kwh=price,
        phase=active_phase,
        genetics=genetics,
        phase_day=phase_day,
    )
    remaining_days = (
        projection.assumed_remaining_days
        if projection is not None
        else estimate_remaining_run_days(active_phase, genetics, phase_day=phase_day)
    )
    warmup_complete = projection is not None
    warmup_remaining_h = 0.0 if warmup_complete else round(max(0.0, 24.0 - elapsed_hours), 1)

    power_sensor_eid = _opt_str(entry.options.get(CONF_POWER_SENSOR))
    live_power_w, live_power_eid, live_power_unavail, power_sensor_eids = _resolve_live_power(
        hass,
        coord=coord,
        power_sensor_eid=power_sensor_eid,
        data=data,
    )
    currency = str(getattr(hass.config, "currency", "EUR") or "EUR")

    return {
        "live_power_w": live_power_w,
        "live_power_entity_id": live_power_eid,
        "live_power_unavailable": live_power_unavail,
        "power_sensor_entity_ids": power_sensor_eids,
        "run_energy_kwh": run_kwh,
        "lifetime_energy_kwh": lifetime_kwh,
        "run_cost": run_cost,
        "projected_cost": projection.projected_total_cost if projection is not None else None,
        "projected_total_kwh": projection.projected_total_kwh if projection is not None else None,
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


def compute_carbon_filter_wear(
    entry: Any,
    counters: Any,
) -> tuple[float, float, float, str] | None:
    """Return ``(wear_hours, max_hours, wear_pct, status)`` when exhaust + AKF are enabled."""
    has_akf = bool(entry.data.get(CONF_EXHAUST_FAN)) and bool(
        entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    )
    if not has_akf:
        return None
    wear_hours = round(max(0.0, counters.carbon_filter_wear_hours), 1)
    max_hours = float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS)
    wear_pct = round((wear_hours / max_hours) * 100.0, 1) if max_hours > 0.0 else 0.0
    return wear_hours, max_hours, wear_pct, _classify_akf_status(wear_pct)


def _build_carbon_filter_payload(
    *,
    entry: Any,
    entity_reg: er.EntityRegistry,
    entity_map: dict[str, str],
    counters: Any,
    data: Any,
) -> dict[str, Any] | None:
    """Serialize humidity-weighted carbon filter wear bar when exhaust + AKF are enabled."""
    wear = compute_carbon_filter_wear(entry, counters)
    if wear is None:
        return None

    wear_hours, max_hours, wear_pct, status = wear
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
) -> dict[str, Any]:
    """Build live run, stability, energy/cost, and carbon-filter payload for ``run-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    run_labels: dict[str, str] = t_section(resolved_lang, "run_card")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return _not_found_payload(
            resolved_lang=resolved_lang,
            growbox=growbox,
            dash_labels=dash_labels,
            widget_labels=run_labels,
        )

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))

    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    now_utc = data.snapshot.now_utc if data is not None else dt_util.utcnow()
    counters = data.result.counters if data is not None else stored.counters

    run_number = max(1, stored.run_counter)
    raw_run_name = stored.current_run_name or stored.current_run_metadata.run_name
    run_name = (
        raw_run_name.strip()
        if isinstance(raw_run_name, str) and raw_run_name.strip()
        else run_labels["default_run_name"].format(num=run_number)
    )
    phase_day = _days_since(counters.phase_started_at, now_utc)
    run_day = _days_since(counters.run_started_at, now_utc)

    raw_gen = entry.data.get(CONF_GENETICS_TYPE)
    genetics = (
        GeneticsType.AUTOFLOWER
        if raw_gen == GeneticsType.AUTOFLOWER.value
        else GeneticsType.PHOTOPERIOD
    )

    breakdown = data.result.stability_breakdown if data is not None else None
    raw_limiting = breakdown.limiting_factor if breakdown is not None else "optimal"
    limiting_factor = raw_limiting if raw_limiting in _VALID_LIMITING_FACTORS else "optimal"

    # Avoid displaying the default 100.0% EMA before any valid climate tick has run.
    if breakdown is None:
        stability_current: float | None = None
        stability_level = "unknown"
    elif limiting_factor == "sensor_unavailable" and counters.run_stability_hours <= 0.0:
        stability_current = None
        stability_level = "poor"
    else:
        stability_current = round(max(0.0, min(100.0, counters.stability_score_ema)), 1)
        stability_level = _classify_stability_level(stability_current)

    stability_run_avg = (
        round(
            max(0.0, min(100.0, counters.run_stability_sum_hours / counters.run_stability_hours)),
            1,
        )
        if counters.run_stability_hours > 0.0
        else None
    )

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
        )
        if _has_energy_data(coord, counters)
        else None
    )

    carbon_filter_payload = _build_carbon_filter_payload(
        entry=entry,
        entity_reg=entity_reg,
        entity_map=entity_map,
        counters=counters,
        data=data,
    )

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": name,
        "run_id": stored.current_run_id,
        "run_number": run_number,
        "run_name": run_name,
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
