"""Read-only Run-Plan CalendarEntity for KrautControl growboxes."""

from __future__ import annotations

from datetime import datetime
from typing import Final

from homeassistant.components.calendar import (
    CalendarEntity,
    CalendarEntityFeature,
    CalendarEvent,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .coercion import ensure_utc
from .coordinator import KrautControlCoordinator
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry
from .runs.calendar_plan import (
    build_run_plan_events,
    filter_events_in_range,
    select_current_or_next_event,
)

__all__ = [
    "PARALLEL_UPDATES",
    "KrautControlRunPlanCalendarEntity",
    "async_setup_entry",
]

PARALLEL_UPDATES: Final = 0

_ENTITY_KEY: Final = "run_plan"


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up the KrautControl read-only Run-Plan calendar entity for one growbox."""
    del hass
    coordinator = entry.runtime_data.coordinator
    async_add_entities([KrautControlRunPlanCalendarEntity(coordinator)])


class KrautControlRunPlanCalendarEntity(KrautControlEntity, CalendarEntity):
    """Read-only calendar exposing derived phases, milestones, and due dates for a growbox."""

    _attr_translation_key = _ENTITY_KEY
    _attr_supported_features = CalendarEntityFeature(0)

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        """Bind the calendar entity to the growbox coordinator."""
        super().__init__(coordinator, _ENTITY_KEY)
        self._last_update_signature: tuple[object, ...] | None = None
        self._skip_sig_refresh = False

    def _resolve_calendar_snapshot(
        self,
    ) -> tuple[list[CalendarEvent], CalendarEvent | None, datetime]:
        """Resolve derived events and active/next event while staying fresh across boundaries."""
        hass = self.hass if self.hass is not None else self.coordinator.hass
        now_wall = dt_util.now()
        data = self.coordinator.data
        if data is None:
            now_utc = ensure_utc(now_wall)
            events = build_run_plan_events(
                hass,
                self.coordinator,
                now_utc=now_utc,
                local_dt=now_wall,
            )
            return events, select_current_or_next_event(events, now_local=now_wall), now_wall

        # Reuse the active tick's timestamps on intra-day reads so read_model_cache.harvest_key
        # hits with zero redundant evaluate_harvest_readiness calls; re-evaluate with wall time
        # whenever midnight or an event start/end boundary was crossed before the next tick.
        tick_utc = ensure_utc(data.snapshot.now_utc)
        tick_local = data.snapshot.local_dt or dt_util.as_local(tick_utc)
        tick_local_wall_tz = dt_util.as_local(tick_local)
        if now_wall.date() != tick_local_wall_tz.date():
            now_utc = ensure_utc(now_wall)
            events = build_run_plan_events(
                hass,
                self.coordinator,
                now_utc=now_utc,
                local_dt=now_wall,
            )
            return events, select_current_or_next_event(events, now_local=now_wall), now_wall

        events = build_run_plan_events(
            hass,
            self.coordinator,
            now_utc=tick_utc,
            local_dt=tick_local,
        )
        selected_at_tick = select_current_or_next_event(events, now_local=tick_local)
        selected_at_wall = select_current_or_next_event(events, now_local=now_wall)
        boundary_crossed = selected_at_wall != selected_at_tick
        if not boundary_crossed and selected_at_tick is not None:
            end_passed = selected_at_tick.end_datetime_local <= now_wall
            was_active = (
                selected_at_tick.start_datetime_local
                <= tick_local_wall_tz
                < selected_at_tick.end_datetime_local
            )
            is_active = (
                selected_at_tick.start_datetime_local
                <= now_wall
                < selected_at_tick.end_datetime_local
            )
            boundary_crossed = end_passed or (was_active != is_active)

        if boundary_crossed:
            now_utc = ensure_utc(now_wall)
            events = build_run_plan_events(
                hass,
                self.coordinator,
                now_utc=now_utc,
                local_dt=now_wall,
            )
            return events, select_current_or_next_event(events, now_local=now_wall), now_wall

        return events, selected_at_tick, now_wall

    def _calendar_update_signature(self) -> tuple[object, ...]:
        """Build a lightweight signature covering availability, state, and derived events."""
        if not self.available:
            return (False,)
        events, selected, now_ref = self._resolve_calendar_snapshot()
        is_on = (
            selected is not None
            and selected.start_datetime_local <= now_ref < selected.end_datetime_local
        )
        selected_key = (
            (
                selected.uid,
                selected.start,
                selected.end,
                selected.summary,
                selected.description,
                selected.location,
            )
            if selected is not None
            else None
        )
        events_key = tuple(
            (ev.uid, ev.start, ev.end, ev.summary, ev.description, ev.location) for ev in events
        )
        return (True, is_on, selected_key, events_key)

    @callback
    def _handle_coordinator_update(self) -> None:
        """Skip redundant state writes and WS listener refreshes on unchanged ticks."""
        sig = self._calendar_update_signature()
        if sig == self._last_update_signature:
            return
        self._last_update_signature = sig
        self._skip_sig_refresh = True
        try:
            self.async_write_ha_state()
        finally:
            self._skip_sig_refresh = False

    @callback
    def _async_write_ha_state(self) -> None:
        """Sync signature on non-coordinator writes (initial add, point-in-time alarms)."""
        if not self._skip_sig_refresh:
            self._last_update_signature = self._calendar_update_signature()
        super()._async_write_ha_state()

    @property
    def event(self) -> CalendarEvent | None:
        """Return the active or next upcoming derived run-plan event."""
        _, selected, _ = self._resolve_calendar_snapshot()
        return selected

    async def async_get_events(
        self,
        hass: HomeAssistant,
        start_date: datetime,
        end_date: datetime,
    ) -> list[CalendarEvent]:
        """Return derived run-plan events overlapping ``[start_date, end_date)``."""
        events = build_run_plan_events(hass, self.coordinator)
        return filter_events_in_range(
            events,
            start_date=start_date,
            end_date=end_date,
        )
