"""Pure derived Run-Plan calendar event builder for KrautControl growboxes.

All events are read-only projections derived deterministically from persisted run
state, phase plans, harvest readiness, active gradual lights-on shifts, and bound
sensor calibration dates. To preserve Home Assistant Recorder hygiene, event fields
never embed wall-clock timestamps, ticking countdowns, or volatile telemetry.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Final

from homeassistant.components.calendar import CalendarEvent
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ..calibration import (
    SensorCalibrationMetric,
    normalize_calibration_date,
    resolve_sensor_calibration,
)
from ..coercion import ensure_utc, opt_str
from ..const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_TEMP_SENSORS,
    SENSOR_CALIBRATION_REMINDER_DAYS,
)
from ..coordinator.formatting import format_heat_wave_recommendations
from ..coordinator.read_models import (
    entry_genetics,
    evaluate_coordinator_harvest_readiness,
    has_custom_phase_plan,
)
from ..engine import (
    PLAN_PHASES,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    RunType,
    normalize_run_type,
    resolve_phase_plan_days,
)
from ..i18n import format_number, normalize_language, t, t_or
from ..identifiers import entry_display_name, friendly_entity_name
from ..persistence import PhaseRecord
from ..telemetry import _iter_entity_ids
from .metrics import FLOWER_PHASES, compute_run_summary_view, resolve_run_display_name
from .repository import runs_of

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator
    from ..persistence import StoredGrowboxState

__all__ = [
    "build_run_plan_events",
    "filter_events_in_range",
    "select_current_or_next_event",
]

_POST_HARVEST_PHASES: Final = frozenset({GrowthPhase.DRYING, GrowthPhase.CURING})
_PRE_STRETCH_PHASES: Final = frozenset(
    {GrowthPhase.PROPAGATION, GrowthPhase.SEEDLING, GrowthPhase.EARLY_VEG, GrowthPhase.LATE_VEG}
)
_DEFAULT_CURING_SPAN_DAYS: Final = 14
_MOTHER_ACTIVE_SPAN_DAYS: Final = 30


def _event_uid(entry_id: str, run_id: str, kind: str, qualifier: str) -> str:
    """Return a deterministic, stable calendar event UID."""
    return f"{entry_id}:{run_id}:{kind}:{qualifier}"


def _phase_label(
    phase_key: str,
    lang: str,
    *,
    custom_recipe_name: str | None = None,
) -> str:
    """Return a localized growth phase label with optional custom recipe suffix."""
    base = t_or(lang, f"phases.{phase_key}", phase_key)
    recipe = opt_str(custom_recipe_name)
    return f"{base} ({recipe})" if recipe is not None else base


def _collect_closed_phase_records(state: StoredGrowboxState) -> list[PhaseRecord]:
    """Collect deduplicated closed phase records for the active (or post-harvest) run."""
    raw_records: list[PhaseRecord] = []
    repo = runs_of(state)
    latest = (
        repo.require_latest_archived()
        if state.active_phase in _POST_HARVEST_PHASES and repo.current_already_archived
        else None
    )
    if latest is not None:
        raw_records.extend(latest.phase_history)
    raw_records.extend(state.current_run_phase_history)

    seen: set[tuple[str, datetime, datetime]] = set()
    closed: list[PhaseRecord] = []
    for rec in raw_records:
        if rec.ended_at is None:
            continue
        key = (rec.phase, rec.started_at, rec.ended_at)
        if key in seen:
            continue
        seen.add(key)
        closed.append(rec)

    if (
        state.active_phase is GrowthPhase.CURING
        and latest is not None
        and latest.drying_finished_at is not None
        and not any(rec.phase == GrowthPhase.DRYING.value for rec in closed)
    ):
        closed.append(
            PhaseRecord(
                phase=GrowthPhase.DRYING.value,
                started_at=latest.finished_at,
                ended_at=max(latest.finished_at, latest.drying_finished_at),
                duration_days=latest.drying_days,
            )
        )

    closed.sort(key=lambda rec: (rec.started_at, rec.ended_at or rec.started_at, rec.phase))
    return closed


def _append_completed_phase_events(
    events: list[CalendarEvent],
    *,
    state: StoredGrowboxState,
    entry_id: str,
    run_id: str,
    run_label: str,
    location: str,
    lang: str,
) -> None:
    """Append all-day events for closed phases recorded in the active run history."""
    seen_qualifiers: dict[str, int] = defaultdict(int)
    for rec in _collect_closed_phase_records(state):
        assert rec.ended_at is not None
        start_date = dt_util.as_local(ensure_utc(rec.started_at)).date()
        end_local = dt_util.as_local(ensure_utc(rec.ended_at)).date()
        end_date = max(start_date + timedelta(days=1), end_local)
        duration_days = (
            rec.duration_days
            if rec.duration_days is not None and rec.duration_days >= 1
            else (end_date - start_date).days
        )
        base_qualifier = f"{rec.phase}:{start_date.isoformat()}"
        seen_qualifiers[base_qualifier] += 1
        occurrence = seen_qualifiers[base_qualifier]
        qualifier = base_qualifier if occurrence == 1 else f"{base_qualifier}:{occurrence}"
        label = _phase_label(rec.phase, lang, custom_recipe_name=rec.custom_recipe_name)
        events.append(
            CalendarEvent(
                start=start_date,
                end=end_date,
                summary=t(lang, "run_calendar.phase_completed_summary", phase=label),
                description=t(
                    lang,
                    "run_calendar.phase_completed_desc",
                    run=run_label,
                    days=duration_days,
                ),
                location=location,
                uid=_event_uid(entry_id, run_id, "phase_completed", qualifier),
            )
        )


def _append_active_and_upcoming_phase_events(
    events: list[CalendarEvent],
    *,
    active_phase: GrowthPhase,
    counters: PersistentCounters,
    resolved_plan: Mapping[GrowthPhase, int],
    plan_source: str,
    today: date,
    entry_id: str,
    run_id: str,
    run_label: str,
    location: str,
    lang: str,
) -> date | None:
    """Append active phase, planned phase-end milestone, and upcoming phase chain.

    Returns the projected start date of ``GrowthPhase.STRETCH`` when ``active_phase``
    precedes Stretch, otherwise ``None``.
    """
    active_start = (
        dt_util.as_local(ensure_utc(counters.phase_started_at)).date()
        if counters.phase_started_at is not None
        else today
    )

    if active_phase is GrowthPhase.CURING:
        curing_end = max(
            active_start + timedelta(days=_DEFAULT_CURING_SPAN_DAYS),
            today + timedelta(days=1),
        )
        curing_label = _phase_label(GrowthPhase.CURING.value, lang)
        events.append(
            CalendarEvent(
                start=active_start,
                end=curing_end,
                summary=t(lang, "run_calendar.phase_active_summary", phase=curing_label),
                description=t(lang, "run_calendar.curing_active_desc", run=run_label),
                location=location,
                uid=_event_uid(entry_id, run_id, "phase_active", GrowthPhase.CURING.value),
            )
        )
        return None

    planned_days = resolved_plan[active_phase]
    nominal_end = active_start + timedelta(days=planned_days)
    # Extend the active span through today if overdue, while anchoring phase_end to nominal_end.
    active_end = max(nominal_end, today + timedelta(days=1))
    active_label = _phase_label(active_phase.value, lang)

    events.append(
        CalendarEvent(
            start=active_start,
            end=active_end,
            summary=t(lang, "run_calendar.phase_active_summary", phase=active_label),
            description=t(
                lang,
                "run_calendar.phase_active_desc",
                run=run_label,
                planned_days=planned_days,
                source=plan_source,
            ),
            location=location,
            uid=_event_uid(entry_id, run_id, "phase_active", active_phase.value),
        )
    )
    events.append(
        CalendarEvent(
            start=nominal_end,
            end=nominal_end + timedelta(days=1),
            summary=t(lang, "run_calendar.phase_end_summary", phase=active_label),
            description=t(
                lang,
                "run_calendar.phase_end_desc",
                run=run_label,
                phase=active_label,
                planned_days=planned_days,
                source=plan_source,
            ),
            location=location,
            uid=_event_uid(entry_id, run_id, "phase_end", active_phase.value),
        )
    )

    active_idx = PLAN_PHASES.index(active_phase)
    cursor = active_end
    flip_date: date | None = None
    for phase in PLAN_PHASES[active_idx + 1 :]:
        days = resolved_plan[phase]
        phase_end = cursor + timedelta(days=days)
        if phase is GrowthPhase.STRETCH:
            flip_date = cursor
        label = _phase_label(phase.value, lang)
        events.append(
            CalendarEvent(
                start=cursor,
                end=phase_end,
                summary=t(lang, "run_calendar.phase_planned_summary", phase=label),
                description=t(
                    lang,
                    "run_calendar.phase_planned_desc",
                    run=run_label,
                    planned_days=days,
                    source=plan_source,
                ),
                location=location,
                uid=_event_uid(entry_id, run_id, "phase_planned", phase.value),
            )
        )
        cursor = phase_end
    return flip_date


def _append_harvest_events(
    events: list[CalendarEvent],
    *,
    coord: KrautControlCoordinator,
    counters: PersistentCounters,
    active_phase: GrowthPhase,
    flip_date: date | None,
    now_utc: datetime,
    now_local: datetime,
    today: date,
    entry_id: str,
    run_id: str,
    run_label: str,
    location: str,
    lang: str,
) -> None:
    """Append expected harvest window and optional timed end-of-dark harvest slot."""
    ev = evaluate_coordinator_harvest_readiness(
        coord,
        now_utc=now_utc,
        local_dt=now_local,
        counters=counters,
    )
    if ev.reference_basis == "total_day":
        anchor = (
            dt_util.as_local(ensure_utc(counters.run_started_at)).date()
            if counters.run_started_at is not None
            else today
        )
        desc_key = "run_calendar.harvest_window_desc_total"
    else:
        if active_phase in FLOWER_PHASES:
            stored = coord.stored_state
            run_view = compute_run_summary_view(
                now=now_utc,
                counters=counters,
                active_phase=active_phase,
                flower_started_at=stored.flower_started_at,
                completed_flower_days=stored.completed_flower_days,
            )
            anchor = today - timedelta(days=max(0, run_view.flower_days - 1))
        else:
            assert flip_date is not None
            anchor = flip_date
        desc_key = "run_calendar.harvest_window_desc_flower"

    win_start = anchor + timedelta(days=max(0, ev.window_start_day - 1))
    win_end = max(
        win_start + timedelta(days=1),
        anchor + timedelta(days=max(ev.window_start_day, ev.window_end_day)),
    )
    desc_parts = [
        t(
            lang,
            desc_key,
            run=run_label,
            start_day=ev.window_start_day,
            end_day=ev.window_end_day,
        )
    ]
    if ev.expected_harvest_day is not None:
        desc_parts.append(
            t(lang, "run_calendar.harvest_window_target_note", day=ev.expected_harvest_day)
        )
    if ev.harvest_ready_marked:
        desc_parts.append(t(lang, "run_calendar.harvest_window_ready_note"))

    events.append(
        CalendarEvent(
            start=win_start,
            end=win_end,
            summary=t(lang, "run_calendar.harvest_window_summary"),
            description=" · ".join(desc_parts),
            location=location,
            uid=_event_uid(entry_id, run_id, "milestone", "harvest_window"),
        )
    )

    slot = ev.slot_window
    if (
        ev.harvest_ready_marked
        and slot.is_available
        and slot.window_start_utc is not None
        and slot.window_end_utc is not None
        and slot.window_start_utc < slot.window_end_utc
    ):
        slot_start = dt_util.as_local(ensure_utc(slot.window_start_utc))
        slot_end = dt_util.as_local(ensure_utc(slot.window_end_utc))
        events.append(
            CalendarEvent(
                start=slot_start,
                end=slot_end,
                summary=t(lang, "run_calendar.harvest_slot_summary"),
                description=t(lang, "run_calendar.harvest_slot_desc", run=run_label),
                location=location,
                uid=_event_uid(
                    entry_id,
                    run_id,
                    "harvest_slot",
                    slot_start.strftime("%Y%m%dT%H%M"),
                ),
            )
        )


def _append_lights_on_shift_event(
    events: list[CalendarEvent],
    *,
    counters: PersistentCounters,
    today: date,
    entry_id: str,
    run_id: str,
    run_label: str,
    location: str,
    lang: str,
) -> None:
    """Append an all-day span while a gradual lights-on time shift is in progress."""
    shift = counters.lights_on_shift
    if shift is None:
        return
    shift_start = (
        dt_util.as_local(ensure_utc(shift.next_step_at_utc)).date()
        if shift.next_step_at_utc is not None
        else today
    )
    remaining_steps = max(1, shift.total_steps - shift.completed_steps)
    target_hhmm = shift.target_time.strftime("%H:%M")
    current_hhmm = shift.current_time.strftime("%H:%M")
    events.append(
        CalendarEvent(
            start=shift_start,
            end=shift_start + timedelta(days=remaining_steps),
            summary=t(lang, "run_calendar.lights_on_shift_summary", target=target_hhmm),
            description=t(
                lang,
                "run_calendar.lights_on_shift_desc",
                run=run_label,
                current=current_hhmm,
                target=target_hhmm,
                completed=shift.completed_steps,
                total=shift.total_steps,
            ),
            location=location,
            uid=_event_uid(
                entry_id,
                run_id,
                "lights_on_shift",
                target_hhmm.replace(":", ""),
            ),
        )
    )


def _iter_bound_climate_sensors(
    coord: KrautControlCoordinator,
) -> list[tuple[str, SensorCalibrationMetric]]:
    """Return deduplicated ``(entity_id, metric)`` pairs for all bound climate probes."""
    entry = coord.entry
    raw_pairs: list[tuple[str, SensorCalibrationMetric]] = [
        *((eid, "temp") for eid in _iter_entity_ids(entry.data.get(CONF_TEMP_SENSORS))),
        *((eid, "rh") for eid in _iter_entity_ids(entry.data.get(CONF_HUMIDITY_SENSORS))),
    ]
    if (ir_eid := opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR))) is not None:
        raw_pairs.append((ir_eid, "temp"))
    if (lung_sub := coord.lung_room_subentry) is not None:
        raw_pairs.extend(
            (eid, "temp") for eid in _iter_entity_ids(lung_sub.data.get(CONF_ROOM_TEMP_SENSORS))
        )
        raw_pairs.extend(
            (eid, "rh") for eid in _iter_entity_ids(lung_sub.data.get(CONF_ROOM_HUMIDITY_SENSORS))
        )
    for jar_sub in coord.curing_container_subentries:
        if (t_eid := opt_str(jar_sub.data.get(CONF_CONTAINER_TEMP_SENSOR))) is not None:
            raw_pairs.append((t_eid, "temp"))
        if (rh_eid := opt_str(jar_sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))) is not None:
            raw_pairs.append((rh_eid, "rh"))

    seen: set[str] = set()
    unique: list[tuple[str, SensorCalibrationMetric]] = []
    for eid, metric in raw_pairs:
        norm = eid.lower()
        if norm not in seen:
            seen.add(norm)
            unique.append((eid, metric))
    return unique


def _append_heat_wave_event(
    events: list[CalendarEvent],
    *,
    coord: KrautControlCoordinator,
    entry_id: str,
    run_id: str,
    run_label: str,
    location: str,
    lang: str,
) -> None:
    """Append an all-day advisory span when an outdoor heat wave is forecast."""
    if (
        coord.data is None
        or (advisory := getattr(coord.data.result, "heat_wave_advisory", None)) is None
    ):
        return
    # Round peak to whole degrees and omit countdowns to preserve Recorder hygiene.
    peak_whole = round(advisory.peak_temp_c)
    threshold_str = format_number(advisory.threshold_c, lang, decimals=1)
    actions = format_heat_wave_recommendations(advisory, lang=lang)
    if actions is not None:
        description = t(
            lang,
            "run_calendar.heat_wave_desc_with_actions",
            run=run_label,
            peak=peak_whole,
            threshold=threshold_str,
            actions=actions,
        )
    else:
        description = t(
            lang,
            "run_calendar.heat_wave_desc",
            run=run_label,
            peak=peak_whole,
            threshold=threshold_str,
        )
    events.append(
        CalendarEvent(
            start=advisory.start_date,
            end=advisory.end_date + timedelta(days=1),
            summary=t(lang, "run_calendar.heat_wave_summary", peak=peak_whole),
            description=description,
            location=location,
            uid=_event_uid(entry_id, run_id, "heat_wave", advisory.start_date.isoformat()),
        )
    )


def _append_calibration_due_events(
    events: list[CalendarEvent],
    *,
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    entry_id: str,
    run_id: str,
    location: str,
    lang: str,
) -> None:
    """Append 1-day sensor recalibration milestones grouped by due date."""
    raw_cals = coord.entry.options.get(CONF_SENSOR_CALIBRATIONS)
    if not isinstance(raw_cals, Mapping) or not raw_cals:
        return

    grouped: dict[date, list[str]] = defaultdict(list)
    for eid, metric in _iter_bound_climate_sensors(coord):
        cal = resolve_sensor_calibration(raw_cals, eid, metric=metric)
        if cal is None:
            continue
        norm_date = normalize_calibration_date(cal.calibrated_at)
        if norm_date is None:
            continue
        due_date = date.fromisoformat(norm_date) + timedelta(days=SENSOR_CALIBRATION_REMINDER_DAYS)
        grouped[due_date].append(friendly_entity_name(hass, eid))

    for due_date in sorted(grouped):
        sensor_names = sorted(dict.fromkeys(grouped[due_date]))
        sensors_text = ", ".join(sensor_names)
        if len(sensor_names) == 1:
            summary = t(
                lang,
                "run_calendar.sensor_calibration_summary_one",
                sensor=sensor_names[0],
            )
        else:
            summary = t(
                lang,
                "run_calendar.sensor_calibration_summary_many",
                count=len(sensor_names),
            )
        events.append(
            CalendarEvent(
                start=due_date,
                end=due_date + timedelta(days=1),
                summary=summary,
                description=t(
                    lang,
                    "run_calendar.sensor_calibration_desc",
                    sensors=sensors_text,
                    days=SENSOR_CALIBRATION_REMINDER_DAYS,
                ),
                location=location,
                uid=_event_uid(entry_id, run_id, "sensor_calibration", due_date.isoformat()),
            )
        )


def build_run_plan_events(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime | None = None,
    local_dt: datetime | None = None,
) -> list[CalendarEvent]:
    """Build all read-only derived run-plan calendar events for one growbox."""
    stored_state = coord.stored_state
    if stored_state.operating_mode is OperatingMode.STANDBY:
        return []

    resolved_now_utc = ensure_utc(now_utc if now_utc is not None else dt_util.utcnow())
    now_local = local_dt if local_dt is not None else dt_util.as_local(resolved_now_utc)
    today = now_local.date()
    lang = normalize_language(getattr(hass.config, "language", None))

    entry = coord.entry
    entry_id = entry.entry_id
    location = entry_display_name(entry)
    run_id = stored_state.current_run_id
    counters = coord.data.result.counters if coord.data is not None else stored_state.counters
    active_phase = stored_state.active_phase

    meta = stored_state.current_run_metadata
    run_type = normalize_run_type(meta.run_type)
    genetics = entry_genetics(opt_str(meta.genetics_type) or entry.data.get(CONF_GENETICS_TYPE))
    custom_plan = (
        stored_state.current_run_phase_plan
        if isinstance(stored_state.current_run_phase_plan, Mapping)
        else None
    )
    resolved_plan = resolve_phase_plan_days(genetics, custom_plan)
    plan_source = t(
        lang,
        "run_calendar.plan_source_custom"
        if has_custom_phase_plan(custom_plan)
        else "run_calendar.plan_source_default",
    )
    run_label = resolve_run_display_name(
        run_name=meta.run_name,
        cultivar=meta.cultivar,
        started_at=counters.run_started_at,
        run_number=stored_state.run_counter,
        run_id=run_id,
        lang=lang,
    )

    events: list[CalendarEvent] = []
    _append_completed_phase_events(
        events,
        state=stored_state,
        entry_id=entry_id,
        run_id=run_id,
        run_label=run_label,
        location=location,
        lang=lang,
    )
    if run_type is RunType.MOTHER:
        active_start = (
            dt_util.as_local(ensure_utc(counters.phase_started_at)).date()
            if counters.phase_started_at is not None
            else today
        )
        # Always project a rolling 30-day active horizon from today for perpetual mothers.
        mother_end = max(
            active_start + timedelta(days=1),
            today + timedelta(days=_MOTHER_ACTIVE_SPAN_DAYS),
        )
        active_label = _phase_label(active_phase.value, lang)
        events.append(
            CalendarEvent(
                start=active_start,
                end=mother_end,
                summary=t(lang, "run_calendar.mother_active_summary", phase=active_label),
                description=t(lang, "run_calendar.mother_active_desc", run=run_label),
                location=location,
                uid=_event_uid(entry_id, run_id, "phase_active", active_phase.value),
            )
        )
    else:
        flip_date = _append_active_and_upcoming_phase_events(
            events,
            active_phase=active_phase,
            counters=counters,
            resolved_plan=resolved_plan,
            plan_source=plan_source,
            today=today,
            entry_id=entry_id,
            run_id=run_id,
            run_label=run_label,
            location=location,
            lang=lang,
        )

        if (
            genetics is GeneticsType.PHOTOPERIOD
            and active_phase in _PRE_STRETCH_PHASES
            and flip_date is not None
        ):
            events.append(
                CalendarEvent(
                    start=flip_date,
                    end=flip_date + timedelta(days=1),
                    summary=t(lang, "run_calendar.flip_to_flower_summary"),
                    description=t(
                        lang,
                        "run_calendar.flip_to_flower_desc",
                        run=run_label,
                        source=plan_source,
                    ),
                    location=location,
                    uid=_event_uid(entry_id, run_id, "milestone", "flip_to_flower"),
                )
            )

        if active_phase not in _POST_HARVEST_PHASES:
            _append_harvest_events(
                events,
                coord=coord,
                counters=counters,
                active_phase=active_phase,
                flip_date=flip_date,
                now_utc=resolved_now_utc,
                now_local=now_local,
                today=today,
                entry_id=entry_id,
                run_id=run_id,
                run_label=run_label,
                location=location,
                lang=lang,
            )

    _append_lights_on_shift_event(
        events,
        counters=counters,
        today=today,
        entry_id=entry_id,
        run_id=run_id,
        run_label=run_label,
        location=location,
        lang=lang,
    )
    _append_heat_wave_event(
        events,
        coord=coord,
        entry_id=entry_id,
        run_id=run_id,
        run_label=run_label,
        location=location,
        lang=lang,
    )
    _append_calibration_due_events(
        events,
        hass=hass,
        coord=coord,
        entry_id=entry_id,
        run_id=run_id,
        location=location,
        lang=lang,
    )
    return events


def select_current_or_next_event(
    events: Sequence[CalendarEvent],
    *,
    now_local: datetime,
) -> CalendarEvent | None:
    """Select the most specific active event, or else the earliest upcoming event."""
    now_ref = dt_util.as_local(ensure_utc(now_local))

    active = [ev for ev in events if ev.start_datetime_local <= now_ref < ev.end_datetime_local]
    if active:
        return min(
            active,
            key=lambda ev: (
                (ev.end_datetime_local - ev.start_datetime_local).total_seconds(),
                ev.all_day,
                ev.start_datetime_local,
                ev.uid or ev.summary,
            ),
        )

    upcoming = [ev for ev in events if ev.start_datetime_local > now_ref]
    if upcoming:
        return min(
            upcoming,
            key=lambda ev: (
                ev.start_datetime_local,
                (ev.end_datetime_local - ev.start_datetime_local).total_seconds(),
                ev.all_day,
                ev.uid or ev.summary,
            ),
        )

    return None


def filter_events_in_range(
    events: Sequence[CalendarEvent],
    *,
    start_date: datetime,
    end_date: datetime,
) -> list[CalendarEvent]:
    """Return events overlapping the half-open local interval ``[start_date, end_date)``."""
    start_local = dt_util.as_local(ensure_utc(start_date))
    end_local = dt_util.as_local(ensure_utc(end_date))
    if end_local <= start_local:
        return []

    overlapping = [
        ev
        for ev in events
        if ev.end_datetime_local > start_local and ev.start_datetime_local < end_local
    ]
    overlapping.sort(
        key=lambda ev: (ev.start_datetime_local, ev.end_datetime_local, ev.uid or ev.summary)
    )
    return overlapping
