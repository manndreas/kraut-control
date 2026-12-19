"""Navigation summary widget payload builder for ``kraut_control/nav_summary``."""

from __future__ import annotations

from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...adapters import AcInfinityUisAdapter, SwitchedDimmerAdapter
from ...const import CONF_TENT_CAMERA, DEFAULT_NAME
from ...i18n import normalize_language, t_section
from .actuators import _is_adapter_unavailable
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_payload,
    _resolve_entry_for_widget,
)
from .run_overview import compute_carbon_filter_wear


def build_nav_summary_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> dict[str, Any]:
    """Build compact live summary counters for ``custom:kraut-control-nav-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    nav_labels: dict[str, str] = t_section(resolved_lang, "nav_card")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return _not_found_payload(
            resolved_lang=resolved_lang,
            growbox=growbox,
            dash_labels=dash_labels,
            widget_labels=nav_labels,
        )

    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    counters = coord.data.result.counters if coord.data is not None else state.counters
    now_utc = dt_util.utcnow()
    run_day = (
        max(1, int((now_utc - counters.run_started_at).total_seconds() // 86400) + 1)
        if counters.run_started_at is not None
        else 1
    )
    raw_cam = entry.options.get(CONF_TENT_CAMERA)
    has_camera = isinstance(raw_cam, str) and bool(raw_cam.strip())

    devices_total = 0
    devices_active = 0
    devices_paused = 0
    devices_fault = 0
    actuator_entity_ids: list[str] = []
    seen_eids: set[str] = set()
    for adapter in coord.adapters.values():
        devices_total += 1
        # Include all watched/aux entities so the nav card's fallback watch-key tracks them.
        for eid in adapter.watched_entity_ids:
            if eid not in seen_eids:
                seen_eids.add(eid)
                actuator_entity_ids.append(eid)
        snap = adapter.read_snapshot(now_utc=now_utc)
        is_unavail = _is_adapter_unavailable(hass, adapter)
        mode_conflict = (
            isinstance(adapter, (AcInfinityUisAdapter, SwitchedDimmerAdapter))
            and adapter.has_controller_mode_conflict()
        )
        hold_active = snap.manual_hold_until is not None and snap.manual_hold_until > now_utc
        # Paused counts independently of fault/active (a held device can still be on or faulted);
        # faults suppress devices_active so unavailable devices are not counted as running.
        if snap.excluded or hold_active:
            devices_paused += 1
        if is_unavail or mode_conflict:
            devices_fault += 1
        elif snap.is_on:
            devices_active += 1

    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    akf_wear = compute_carbon_filter_wear(entry, counters)
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "language": resolved_lang,
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "run_day_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "run_day", entity_map=entity_map
        ),
        "phase_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
        ),
        "run_day": run_day,
        "snapshot_count": len(state.current_run_snapshots),
        "journal_count": len(state.current_run_journal),
        "has_camera": has_camera,
        "carbon_filter_status": akf_wear[3] if akf_wear is not None else None,
        "carbon_filter_wear_pct": akf_wear[2] if akf_wear is not None else None,
        "carbon_filter_entity_id": (
            _lookup_entity_id(
                entity_reg, entry.entry_id, "carbon_filter_wear_hours", entity_map=entity_map
            )
            if akf_wear is not None
            else None
        ),
        "devices_total": devices_total,
        "devices_active": devices_active,
        "devices_paused": devices_paused,
        "devices_fault": devices_fault,
        "actuator_entity_ids": actuator_entity_ids,
        "labels": nav_labels,
    }
