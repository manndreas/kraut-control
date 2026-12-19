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
    GeneticsType,
    carbon_filter_wear_multiplier,
    estimate_remaining_run_days,
    project_run_electricity_cost,
)
from ...i18n import normalize_language, t_or, t_section
from ...telemetry import opt_str as _opt_str
from ...telemetry import read_numeric, safe_float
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


def _enabled_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    entity_map: dict[str, str],
) -> str | None:
    """Return entity_id only when registered and enabled (avoid clicking disabled sensors)."""
    eid = _lookup_entity_id(entity_reg, entry_id, key, entity_map=entity_map)
    if eid is None:
        return None
    ent = entity_reg.async_get(eid)
    return eid if ent is not None and ent.disabled_by is None else None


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


def _resolve_live_power_w(
    hass: HomeAssistant,
    *,
    power_sensor_eid: str | None,
    data: Any,
) -> float | None:
    """Read live growbox power (W) from primary power sensor or deduplicated actuators."""
    if power_sensor_eid is not None:
        val = read_numeric(hass, power_sensor_eid)
        if val is not None and math.isfinite(val):
            return round(max(0.0, val), 0)
    if data is None:
        return None
    seen_sensors: set[str] = set()
    total = 0.0
    found_any = False
    for act in data.snapshot.actuators:
        if act.power_w is None or not math.isfinite(act.power_w):
            continue
        if act.power_sensor_id is not None:
            if act.power_sensor_id in seen_sensors:
                continue
            seen_sensors.add(act.power_sensor_id)
        total += max(0.0, act.power_w)
        found_any = True
    return round(total, 0) if found_any else None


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
    run_kwh = round(max(0.0, counters.energy_kwh_current_run), 2)
    lifetime_kwh = round(max(run_kwh, counters.lifetime_energy_kwh), 2)
    run_cost = round(run_kwh * price, 2)

    elapsed_hours = (
        max(0.0, (now_utc - counters.run_started_at).total_seconds() / 3600.0)
        if counters.run_started_at is not None
        else 0.0
    )
    projection = project_run_electricity_cost(
        current_energy_kwh=counters.energy_kwh_current_run,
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
    live_power_w = _resolve_live_power_w(hass, power_sensor_eid=power_sensor_eid, data=data)
    currency = str(getattr(hass.config, "currency", "EUR") or "EUR")

    return {
        "live_power_w": live_power_w,
        "live_power_entity_id": power_sensor_eid,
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
    wear_pct = round(min(100.0, (wear_hours / max_hours) * 100.0), 1) if max_hours > 0.0 else 0.0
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
    multiplier = (
        round(carbon_filter_wear_multiplier(canopy_rh), 2) if canopy_rh is not None else 1.0
    )

    return {
        "wear_hours": wear_hours,
        "max_hours": max_hours,
        "wear_pct": wear_pct,
        "status": status,
        "current_multiplier": multiplier,
        "canopy_rh_pct": canopy_rh,
        "entity_id": _enabled_entity_id(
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
    run_name = (
        stored.current_run_name.strip()
        if isinstance(stored.current_run_name, str) and stored.current_run_name.strip()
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

    stability_current = round(max(0.0, min(100.0, counters.stability_score_ema)), 1)
    stability_run_avg = (
        round(
            max(0.0, min(100.0, counters.run_stability_sum_hours / counters.run_stability_hours)),
            1,
        )
        if counters.run_stability_hours > 0.0
        else None
    )
    raw_limiting = (
        data.result.stability_breakdown.limiting_factor
        if data is not None and data.result.stability_breakdown is not None
        else "optimal"
    )
    limiting_factor = raw_limiting if raw_limiting in _VALID_LIMITING_FACTORS else "optimal"

    energy_payload = (
        _build_energy_payload(
            hass,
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
        "stability_level": _classify_stability_level(stability_current),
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
