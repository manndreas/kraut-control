"""Live drying 60/60 equilibrium & curing containers widget payload builder."""

from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    DASHBOARD_URL_PATH,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT,
    DEFAULT_NAME,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
)
from ...engine import (
    CuringContainerSnapshot,
    GrowthPhase,
    get_phase_profile,
)
from ...i18n import normalize_language, t_or, t_section
from ...store import RunJournalEntry
from ...telemetry import opt_str as _opt_str
from ...telemetry import read_curing_containers
from ..dashboard.common import _loaded_entries
from ..schemas import (
    CuringClimateCheck,
    CuringContainerPayload,
    CuringDryingPayload,
    CuringEquilibriumState,
    CuringJarRhStatus,
    CuringMetricCheckStatus,
    CuringOverviewPayload,
)
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _resolve_entry_for_widget,
)
from .overview import _resolve_navigation_path

_TYPICAL_DRYING_DAYS_BAND: tuple[float, float] = (10.0, 14.0)
_CURING_TOO_DRY_RH_PCT: float = 55.0
_EQUILIBRIUM_RESET_RH_MARGIN_PCT: float = 2.0
_BURP_NOTE_MARKERS: tuple[str, ...] = ("burped", "gelüftet", "burp")
_BURP_NEGATION_PHRASES: tuple[str, ...] = (
    "no need to burp",
    "didn't burp",
    "did not burp",
    "not burped",
    "don't burp",
    "do not burp",
    "nicht gelüftet",
    "nicht lüften",
    "kein lüften",
)


def _find_last_burped_by_container(
    journal: Sequence[RunJournalEntry],
    container_names: Sequence[tuple[str, str]],
) -> dict[str, str]:
    """Return latest burp-journal ISO timestamp per container_id from legacy journal notes."""
    # Match longest container names first with word boundaries so "Jar 1" never matches "Jar 10".
    candidates: list[tuple[str, re.Pattern[str]]] = [
        (cid, re.compile(rf"(?<!\w){re.escape(name.strip().casefold())}(?!\w)"))
        for cid, name in sorted(
            container_names,
            key=lambda item: len(item[1].strip()),
            reverse=True,
        )
        if name.strip()
    ]
    if not journal or not candidates:
        return {}
    remaining = candidates
    found: dict[str, str] = {}
    for entry in reversed(journal):
        iso = entry.timestamp_utc.isoformat()
        if entry.burped_container_ids:
            next_rem: list[tuple[str, re.Pattern[str]]] = []
            for cid, pat in remaining:
                if cid in entry.burped_container_ids:
                    found[cid] = iso
                else:
                    next_rem.append((cid, pat))
            remaining = next_rem
            if not remaining:
                break
            continue
        text_cf = entry.text.casefold()
        if not any(marker in text_cf for marker in _BURP_NOTE_MARKERS):
            continue
        if any(neg in text_cf for neg in _BURP_NEGATION_PHRASES):
            continue
        next_remaining: list[tuple[str, re.Pattern[str]]] = []
        for cid, pat in remaining:
            if pat.search(text_cf) is not None:
                found[cid] = iso
            else:
                next_remaining.append((cid, pat))
        remaining = next_remaining
        if not remaining:
            break
    return found


def _days_since(start: datetime | None, now: datetime) -> int:
    """Return 1-indexed elapsed whole days matching ``phase_day`` sensor semantics."""
    if start is None:
        return 1
    return max(1, int((now - start).total_seconds() // 86400) + 1)


def _classify_climate_check(
    *,
    value: float | None,
    low: float,
    high: float,
    unit: str,
    entity_id: str | None,
) -> CuringClimateCheck:
    """Serialize one compact drying 60/60 target-band climate check chip."""
    status: CuringMetricCheckStatus
    if value is None:
        status = "unavailable"
        rounded: float | None = None
    else:
        rounded = round(value, 1)
        if value < low:
            status = "low"
        elif value > high:
            status = "high"
        else:
            status = "ok"
    return {
        "value": rounded,
        "band": (round(low, 1), round(high, 1)),
        "unit": unit,
        "status": status,
        "entity_id": entity_id,
    }


def _classify_jar_rh_status(
    *,
    humidity_pct: float | None,
    target_low: float,
    target_high: float,
    burp_alert_rh_pct: float,
    burp_needed: bool,
) -> CuringJarRhStatus:
    """Classify curing container humidity with ``burp_needed`` as single burp-alert source."""
    del burp_alert_rh_pct
    if humidity_pct is None:
        return "unavailable"
    if burp_needed:
        return "burp_needed"
    if humidity_pct > target_high:
        return "elevated"
    if humidity_pct >= target_low:
        return "in_band"
    if humidity_pct >= _CURING_TOO_DRY_RH_PCT:
        return "dry"
    return "too_dry"


def _build_drying_payload(
    *,
    entity_reg: er.EntityRegistry,
    entry_id: str,
    entity_map: dict[str, str],
    phase_day: int,
    data: Any,
    stored_eq_hours: float,
    eff_targets: Any,
) -> CuringDryingPayload:
    """Serialize Drying 60/60 equilibrium readiness and live target checks."""
    eq_hours = round(
        max(
            0.0,
            data.result.counters.drying_equilibrium_hours if data is not None else stored_eq_hours,
        ),
        1,
    )
    eq_target = float(DEFAULT_DRYING_EQUILIBRIUM_HOURS)
    eq_pct = round(min(100.0, (eq_hours / eq_target) * 100.0), 1) if eq_target > 0.0 else 0.0
    eq_ready = (
        bool(data.result.drying_equilibrium_reached)
        if data is not None
        else (eq_hours >= eq_target)
    )

    # Consume the engine's canonical flag so UI status never contradicts equilibrium resets.
    active_moisture_intervention = (
        bool(data.result.active_moisture_intervention) if data is not None else False
    )

    grow_metrics = data.result.growbox_metrics if data is not None else None
    raw_temp_c = grow_metrics.air_temp_c if grow_metrics is not None else None
    raw_rh_pct = grow_metrics.relative_humidity_pct if grow_metrics is not None else None
    canopy_rh_pct = round(raw_rh_pct, 1) if raw_rh_pct is not None else None

    eq_min_rh = float(DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT)
    eq_max_rh = float(DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT)

    # Classify equilibrium against unrounded raw_rh_pct to match engine/tick_status.py exactly.
    eq_state: CuringEquilibriumState
    if eq_ready:
        eq_state = "ready"
    elif raw_rh_pct is None:
        eq_state = "unavailable"
    elif active_moisture_intervention:
        eq_state = "paused_intervention"
    elif raw_rh_pct > eq_max_rh + _EQUILIBRIUM_RESET_RH_MARGIN_PCT:
        eq_state = "reset_high_rh"
    elif eq_min_rh <= raw_rh_pct <= eq_max_rh:
        eq_state = "holding"
    else:
        eq_state = "waiting_rh"

    canopy_temp_eid = _lookup_entity_id(
        entity_reg, entry_id, "canopy_temperature", entity_map=entity_map
    )
    canopy_rh_eid = _lookup_entity_id(
        entity_reg, entry_id, "canopy_humidity", entity_map=entity_map
    )
    eq_eid = _lookup_entity_id(
        entity_reg, entry_id, "drying_equilibrium_ready", entity_map=entity_map
    )

    # Drying runs 0/24 dark (is_lights_on=False), so the controller regulates against night_temp_c.
    return {
        "is_drying_phase": True,
        "drying_day": phase_day,
        "typical_days_band": _TYPICAL_DRYING_DAYS_BAND,
        "equilibrium_hours": eq_hours,
        "equilibrium_target_hours": eq_target,
        "equilibrium_pct": eq_pct,
        "equilibrium_ready": eq_ready,
        "equilibrium_state": eq_state,
        "equilibrium_rh_band": (eq_min_rh, eq_max_rh),
        "active_moisture_intervention": active_moisture_intervention,
        "canopy_rh_pct": canopy_rh_pct,
        "temp_check": _classify_climate_check(
            value=raw_temp_c,
            low=eff_targets.night_temp_c.low,
            high=eff_targets.night_temp_c.high,
            unit="°C",
            entity_id=canopy_temp_eid,
        ),
        "rh_check": _classify_climate_check(
            value=raw_rh_pct,
            low=eff_targets.target_rh_pct.low,
            high=eff_targets.target_rh_pct.high,
            unit="%",
            entity_id=canopy_rh_eid,
        ),
        "equilibrium_entity_id": eq_eid,
    }


def _serialize_container(
    *,
    entity_reg: er.EntityRegistry,
    entry_id: str,
    entity_map: dict[str, str],
    sub: Any,
    snap: CuringContainerSnapshot,
    burp_needed: bool,
    target_low: float,
    target_high: float,
    last_burped_at: str | None,
) -> CuringContainerPayload:
    """Serialize one curing jar or Grove Bag subentry row."""
    sid = sub.subentry_id
    raw_hum = snap.humidity_pct
    hum = round(raw_hum, 1) if raw_hum is not None else None
    temp = round(snap.temperature_c, 1) if snap.temperature_c is not None else None
    burp_threshold = round(snap.burp_alert_rh_pct, 1)
    has_temp_sensor = _opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR)) is not None

    # Classify from raw_hum and canonical burp_needed so pill status never contradicts burp_needed.
    rh_status = _classify_jar_rh_status(
        humidity_pct=raw_hum,
        target_low=target_low,
        target_high=target_high,
        burp_alert_rh_pct=burp_threshold,
        burp_needed=burp_needed,
    )

    hum_eid = _lookup_entity_id(
        entity_reg, entry_id, "curing_jar_humidity", subentry_id=sid, entity_map=entity_map
    ) or _opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))
    burp_eid = _lookup_entity_id(
        entity_reg, entry_id, "curing_burp_needed", subentry_id=sid, entity_map=entity_map
    )
    temp_eid = _opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR))

    return {
        "container_id": sid,
        "name": snap.name,
        "humidity_pct": hum,
        "temperature_c": temp,
        "has_temp_sensor": has_temp_sensor,
        "target_rh_band": (round(target_low, 1), round(target_high, 1)),
        "burp_alert_rh_pct": burp_threshold,
        "burp_needed": burp_needed,
        "rh_status": rh_status,
        "last_burped_at": last_burped_at,
        "entities": {
            "humidity": hum_eid,
            "burp_needed": burp_eid,
            "temperature": temp_eid,
        },
    }


def _resolve_journal_path(hass: HomeAssistant, entry_id: str) -> str | None:
    """Return the built-in KrautControl Grow Journal subview URL when sidebar dashboard is active."""
    loaded = _loaded_entries(hass)
    sidebar_enabled = any(
        bool(
            item.options.get(
                CONF_REGISTER_SIDEBAR_DASHBOARD,
                DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
            )
        )
        for item in loaded
    )
    if not sidebar_enabled:
        return None
    base_path = _resolve_navigation_path(hass, entry_id)
    if base_path == f"/{DASHBOARD_URL_PATH}":
        return None
    return f"{base_path}-journal"


def build_curing_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> CuringOverviewPayload:
    """Build live drying 60/60 & curing containers payload for ``curing-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    curing_labels: dict[str, str] = t_section(resolved_lang, "curing_card")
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
            "labels": curing_labels,
            "containers": [],
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))

    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    operating_mode = stored.operating_mode
    now_utc = data.snapshot.now_utc if data is not None else dt_util.utcnow()
    counters = data.result.counters if data is not None else stored.counters
    phase_day = _days_since(counters.phase_started_at, now_utc)

    drying_payload: CuringDryingPayload | None = None
    if active_phase is GrowthPhase.DRYING:
        drying_payload = _build_drying_payload(
            entity_reg=entity_reg,
            entry_id=entry.entry_id,
            entity_map=entity_map,
            phase_day=phase_day,
            data=data,
            stored_eq_hours=stored.counters.drying_equilibrium_hours,
            eff_targets=coord.effective_targets(),
        )

    curing_target_band = (
        coord.effective_targets().target_rh_pct
        if active_phase is GrowthPhase.CURING
        else get_phase_profile(GrowthPhase.CURING).target_rh_pct
    )
    jar_subentries = coord.curing_container_subentries
    snap_by_id: dict[str, CuringContainerSnapshot] = {}
    if data is not None:
        snap_by_id = {c.container_id: c for c in data.snapshot.curing_containers}
    burp_ids = set(data.result.curing_burp_container_ids) if data is not None else set()

    container_rows: list[tuple[Any, CuringContainerSnapshot, bool]] = []
    for sub in jar_subentries:
        snap = snap_by_id.get(sub.subentry_id)
        if snap is None:
            snap = read_curing_containers(hass, (sub,))[0]
            burp_needed = (
                snap.humidity_pct is not None and snap.humidity_pct >= snap.burp_alert_rh_pct
            )
        else:
            burp_needed = (
                sub.subentry_id in burp_ids
                if data is not None
                else (snap.humidity_pct is not None and snap.humidity_pct >= snap.burp_alert_rh_pct)
            )
        container_rows.append((sub, snap, burp_needed))

    # Prefer immutable subentry_id timestamps persisted in Store; fall back to legacy journal notes
    # across both current and archived runs so timestamps survive run rollovers.
    last_burped_by_id: dict[str, str] = {}
    missing_for_fallback: list[tuple[str, str]] = []
    for sub, snap, _ in container_rows:
        if (stored_ts := stored.curing_last_burped.get(sub.subentry_id)) is not None:
            last_burped_by_id[sub.subentry_id] = stored_ts.isoformat()
        else:
            missing_for_fallback.append((sub.subentry_id, snap.name))

    if missing_for_fallback:
        fallback_entries: list[RunJournalEntry] = []
        for arch_run in stored.run_history:
            fallback_entries.extend(arch_run.journal)
        fallback_entries.extend(stored.current_run_journal)
        last_burped_by_id.update(
            _find_last_burped_by_container(fallback_entries, missing_for_fallback)
        )

    containers: list[CuringContainerPayload] = [
        _serialize_container(
            entity_reg=entity_reg,
            entry_id=entry.entry_id,
            entity_map=entity_map,
            sub=sub,
            snap=snap,
            burp_needed=burp_needed,
            target_low=curing_target_band.low,
            target_high=curing_target_band.high,
            last_burped_at=last_burped_by_id.get(sub.subentry_id),
        )
        for sub, snap, burp_needed in container_rows
    ]

    status_eid = _lookup_entity_id(entity_reg, entry.entry_id, "status", entity_map=entity_map)
    journal_path = _resolve_journal_path(hass, entry.entry_id)

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": name,
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": phase_day,
        "operating_mode": operating_mode.value,
        "status_entity_id": status_eid,
        "journal_path": journal_path,
        "server_now_utc": now_utc.isoformat(),
        "drying": drying_payload,
        "containers": containers,
        "burp_needed_count": sum(1 for c in containers if c["burp_needed"]),
        "labels": curing_labels,
    }
