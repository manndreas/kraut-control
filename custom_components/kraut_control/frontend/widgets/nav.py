"""Navigation summary widget payload builder for ``kraut_control/nav_summary``."""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...cameras import resolve_configured_cameras
from ...coercion import days_since
from ...const import CONF_HUMIDITY_SENSORS, CONF_TEMP_SENSORS
from ...coordinator.read_models import compute_carbon_filter_wear
from ...identifiers import strip_actuator_role_prefix
from ...persistence import RunJournalEntry
from ...runs.snapshots import unique_run_media
from ..schemas import NavSummaryPayload
from .actuators import _is_adapter_unavailable
from .common import resolve_widget_context


def _is_note_journal_entry(entry: RunJournalEntry) -> bool:
    """Return True for entries that should count toward the nav-card 'notes' summary.

    Excludes bare captionless photo-only snapshots so automated camera frames are not
    double-counted as both photos and notes (matching ``timeline.ts`` ``noteCount``).
    """
    return bool(
        entry.text.strip()
        or (entry.body is not None and entry.body.strip())
        or entry.trichome_reading is not None
        or entry.ai_metadata is not None
        or entry.burped_container_ids
        or not entry.media
    )


def build_nav_summary_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> NavSummaryPayload:
    """Build compact live summary counters for ``custom:kraut-control-nav-card``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
        }

    entry = ctx.entry
    coord = ctx.coordinator
    state = coord.stored_state
    counters = coord.data.result.counters if coord.data is not None else state.counters
    now_utc = dt_util.utcnow()
    run_day = days_since(counters.run_started_at, now_utc)
    has_camera = bool(resolve_configured_cameras(entry.options))

    total_ids: set[str] = set()
    active_ids: set[str] = set()
    paused_ids: set[str] = set()
    fault_ids: set[str] = set()
    actuator_entity_ids: list[str] = []
    seen_eids: set[str] = set()
    for adapter in coord.adapters.values():
        phys_id = strip_actuator_role_prefix(adapter.actuator_id)
        total_ids.add(phys_id)
        # Include all watched/aux entities so the nav card's fallback watch-key tracks them.
        for eid in adapter.watched_entity_ids:
            if eid not in seen_eids:
                seen_eids.add(eid)
                actuator_entity_ids.append(eid)
        snap = adapter.read_snapshot(now_utc=now_utc)
        is_unavail = _is_adapter_unavailable(hass, adapter)
        mode_conflict = adapter.has_controller_mode_conflict()
        # Paused counts independently of fault/active (a held device can still be on or faulted);
        # faults suppress devices_active so unavailable devices are not counted as running.
        if snap.is_held_or_excluded(now_utc):
            paused_ids.add(phys_id)
        if is_unavail or mode_conflict:
            fault_ids.add(phys_id)
        elif snap.is_on:
            active_ids.add(phys_id)

    active_ids -= fault_ids

    nav = ctx.nav_paths()

    sensor_ids: set[str] = set()
    for key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        raw_sensors = entry.data.get(key)
        raw_items = (raw_sensors,) if isinstance(raw_sensors, str) else (raw_sensors or ())
        for raw_eid in raw_items:
            if isinstance(raw_eid, str) and raw_eid.strip():
                sensor_ids.add(raw_eid.strip())

    akf_wear = compute_carbon_filter_wear(entry, counters)
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "language": resolved_lang,
        "journal_path": nav.journal_path,
        "devices_path": nav.devices_path,
        "status_entity_id": ctx.entity_id("status"),
        "run_day_entity_id": ctx.entity_id("run_day"),
        "phase_entity_id": ctx.entity_id("growth_phase"),
        "run_day": run_day,
        "snapshot_count": len(unique_run_media(state.current_run_journal)),
        "journal_count": sum(
            1 for item in state.current_run_journal if _is_note_journal_entry(item)
        ),
        "has_camera": has_camera,
        "carbon_filter_status": akf_wear.status if akf_wear is not None else None,
        "carbon_filter_wear_pct": akf_wear.wear_pct if akf_wear is not None else None,
        "carbon_filter_entity_id": (
            ctx.entity_id("carbon_filter_wear_hours") if akf_wear is not None else None
        ),
        "devices_total": len(total_ids),
        "devices_active": len(active_ids),
        "devices_paused": len(paused_ids),
        "devices_fault": len(fault_ids),
        "sensors_total": len(sensor_ids),
        "actuator_entity_ids": actuator_entity_ids,
    }
