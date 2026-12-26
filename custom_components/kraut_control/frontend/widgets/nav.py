"""Navigation summary widget payload builder for ``kraut_control/nav_summary``."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...cameras import resolve_configured_cameras
from ...coercion import clamp_finite_float, days_since, ensure_utc, opt_str
from ...const import CONF_HUMIDITY_SENSORS, CONF_TEMP_SENSORS
from ...coordinator.read_models import compute_carbon_filter_wear
from ...entity_state import is_missing_or_unavailable
from ...identifiers import strip_actuator_role_prefix
from ...runs.snapshots import unique_run_media
from ..schemas import NavSummaryPayload, RunCarbonFilterStatus
from .common import is_note_journal_entry, resolve_widget_context

if TYPE_CHECKING:
    from ...adapters import HardwareAdapter
    from ...engine import ActuatorStateSnapshot


@dataclass(frozen=True, slots=True)
class _ActuatorNavSummary:
    """Aggregated physical device counts and watched entity IDs for the nav card."""

    total: int
    active: int
    paused: int
    fault: int
    entity_ids: list[str]


def _physical_device_id(actuator_id: object) -> str | None:
    """Return normalized lowercase physical entity ID for an actuator, or ``None`` if blank."""
    cleaned = opt_str(actuator_id)
    if cleaned is None:
        return None
    return strip_actuator_role_prefix(cleaned).lower()


def _is_snapshot_paused(snap: ActuatorStateSnapshot, now_utc: datetime) -> bool:
    """Return True when ``snap`` has an active exclusion or manual hold (UTC-safe)."""
    now = ensure_utc(now_utc)
    excluded_active = snap.excluded and (
        snap.excluded_until is None or ensure_utc(snap.excluded_until) > now
    )
    hold_active = snap.manual_hold_until is not None and ensure_utc(snap.manual_hold_until) > now
    return excluded_active or hold_active


def _collect_watched_entity_ids(
    raw_entity_ids: Iterable[object],
    *,
    target: list[str],
    seen: set[str],
) -> tuple[str, ...]:
    """Return normalized watched IDs for one adapter while appending unique IDs to ``target``."""
    adapter_eids: list[str] = []
    adapter_seen: set[str] = set()
    for raw_eid in raw_entity_ids:
        cleaned = opt_str(raw_eid)
        if cleaned is None:
            continue
        eid = cleaned.lower()
        if eid not in adapter_seen:
            adapter_seen.add(eid)
            adapter_eids.append(eid)
        if eid not in seen:
            seen.add(eid)
            target.append(eid)
    return tuple(adapter_eids)


def _collect_actuator_summary(
    hass: HomeAssistant,
    adapters: Iterable[HardwareAdapter],
    *,
    now_utc: datetime,
) -> _ActuatorNavSummary:
    """Deduplicate tent adapters by physical entity and tally active/paused/fault states."""
    total_ids: set[str] = set()
    active_ids: set[str] = set()
    paused_ids: set[str] = set()
    fault_ids: set[str] = set()
    actuator_entity_ids: list[str] = []
    seen_eids: set[str] = set()

    for adapter in adapters:
        phys_id = _physical_device_id(adapter.actuator_id)
        if phys_id is None:
            continue
        total_ids.add(phys_id)
        # Include all watched/aux entities so the nav card's fallback watch-key tracks them.
        watched_eids = _collect_watched_entity_ids(
            adapter.watched_entity_ids,
            target=actuator_entity_ids,
            seen=seen_eids,
        )
        snap = adapter.read_snapshot(now_utc=now_utc)
        is_unavail = any(is_missing_or_unavailable(hass, eid) for eid in watched_eids)
        mode_conflict = adapter.has_controller_mode_conflict()
        # Paused counts independently of fault/active (a held device can still be on or faulted);
        # faults suppress devices_active so unavailable devices are not counted as running.
        if _is_snapshot_paused(snap, now_utc):
            paused_ids.add(phys_id)
        if is_unavail or mode_conflict:
            fault_ids.add(phys_id)
        elif snap.is_on:
            active_ids.add(phys_id)

    active_ids -= fault_ids
    return _ActuatorNavSummary(
        total=len(total_ids),
        active=len(active_ids),
        paused=len(paused_ids),
        fault=len(fault_ids),
        entity_ids=actuator_entity_ids,
    )


def _count_configured_sensors(entry_data: Mapping[str, object]) -> int:
    """Count unique configured tent temperature and humidity sensor entity IDs."""
    sensor_ids: set[str] = set()
    for key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        raw_sensors = entry_data.get(key)
        if isinstance(raw_sensors, str):
            raw_items: Iterable[object] = (raw_sensors,)
        elif isinstance(raw_sensors, Iterable) and not isinstance(
            raw_sensors, (bytes, bytearray, Mapping)
        ):
            raw_items = raw_sensors
        else:
            continue
        for raw_eid in raw_items:
            if (cleaned := opt_str(raw_eid)) is not None:
                sensor_ids.add(cleaned.lower())
    return len(sensor_ids)


def build_nav_summary_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> NavSummaryPayload:
    """Build compact live summary counters for ``custom:kraut-control-nav-card``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass,
        language=opt_str(language),
        growbox=opt_str(growbox),
        entity_id=opt_str(entity_id),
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
    now_utc = ensure_utc(dt_util.utcnow())
    run_day = days_since(counters.run_started_at, now_utc)
    has_camera = bool(resolve_configured_cameras(entry.options))

    actuators = _collect_actuator_summary(hass, coord.adapters.values(), now_utc=now_utc)
    nav = ctx.nav_paths()
    sensors_total = _count_configured_sensors(entry.data)

    akf_wear = compute_carbon_filter_wear(entry, counters)
    if akf_wear is not None:
        akf_status: RunCarbonFilterStatus | None = akf_wear.status
        akf_wear_pct: float | None = clamp_finite_float(akf_wear.wear_pct, minimum=0.0) + 0.0
        akf_entity_id = ctx.entity_id("carbon_filter_wear_hours")
    else:
        akf_status = None
        akf_wear_pct = None
        akf_entity_id = None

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
            1 for item in state.current_run_journal if is_note_journal_entry(item)
        ),
        "has_camera": has_camera,
        "carbon_filter_status": akf_status,
        "carbon_filter_wear_pct": akf_wear_pct,
        "carbon_filter_entity_id": akf_entity_id,
        "devices_total": actuators.total,
        "devices_active": actuators.active,
        "devices_paused": actuators.paused,
        "devices_fault": actuators.fault,
        "sensors_total": sensors_total,
        "actuator_entity_ids": actuators.entity_ids,
    }
