"""Read-only Run-Plan CalendarEntity for KrautControl growboxes."""

from __future__ import annotations

from datetime import datetime
from typing import Final

from homeassistant.components.calendar import (
    CalendarEntity,
    CalendarEntityFeature,
    CalendarEvent,
)
from homeassistant.core import HomeAssistant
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

    @property
    def event(self) -> CalendarEvent | None:
        """Return the active or next upcoming derived run-plan event."""
        hass = self.hass if self.hass is not None else self.coordinator.hass
        # Reuse the active tick's timestamps so read_model_cache.harvest_key hits with
        # zero redundant evaluate_harvest_readiness calls on coordinator updates.
        data = self.coordinator.data
        if data is not None:
            now_utc = ensure_utc(data.snapshot.now_utc)
            now_local = data.snapshot.local_dt or dt_util.as_local(now_utc)
        else:
            now_local = dt_util.now()
            now_utc = ensure_utc(now_local)
        events = build_run_plan_events(
            hass,
            self.coordinator,
            now_utc=now_utc,
            local_dt=now_local,
        )
        return select_current_or_next_event(events, now_local=now_local)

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
