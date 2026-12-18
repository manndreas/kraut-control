"""Startup grace-period and ``event.context`` manual-override tracking."""

from __future__ import annotations

import math
import time
from collections import deque
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from homeassistant.const import (
    EVENT_HOMEASSISTANT_STARTED,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import CALLBACK_TYPE, Context, Event, HomeAssistant, State, callback
from homeassistant.helpers.event import EventStateChangedData, async_track_state_change_event
from homeassistant.util import dt as dt_util

from ..const import (
    DEFAULT_ECHO_SUPPRESSION_SECONDS,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_STARTUP_GRACE_SECONDS,
)

_MAX_TRACKED_CONTEXT_IDS = 256
# Cap hold duration at 1 year (365d) to prevent timedelta overflow from extreme config values.
_MAX_HOLD_MINUTES = 525_600.0
_CONTROL_ATTRIBUTES = (
    "brightness",
    "percentage",
    "preset_mode",
    "temperature",
    "target_temp_low",
    "target_temp_high",
    "humidity",
    "mode",
    "current_position",
    "current_valve_position",
)


@dataclass(frozen=True, slots=True)
class _PendingEcho:
    """Short window suppressing expected hardware echo updates lacking HA context."""

    expected_states: frozenset[str] | None
    expires_monotonic: float


class StartupGraceTracker:
    """Suppress false sensor/repair alarms while Zigbee/ESPHome/BLE entities settle on boot."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        grace_seconds: float = DEFAULT_STARTUP_GRACE_SECONDS,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._hass = hass
        self._grace_seconds = _sanitize_duration(grace_seconds)
        self._monotonic = monotonic_fn
        self._started_monotonic: float | None = None
        self._unsub_started: CALLBACK_TYPE | None = None

    def async_start(self) -> None:
        """Start tracking Home Assistant startup or entry-reload stabilization."""
        self.async_stop()
        # On entry reload HA is already running; on cold boot wait for HA_STARTED so the grace
        # window starts only after core/integration startup completes.
        if self._hass.is_running:
            self._started_monotonic = self._monotonic()
            return

        @callback
        def _on_ha_started(_event: Event[Any]) -> None:
            self._unsub_started = None
            self._started_monotonic = self._monotonic()

        self._unsub_started = self._hass.bus.async_listen_once(
            EVENT_HOMEASSISTANT_STARTED,
            _on_ha_started,
        )

    def async_stop(self) -> None:
        """Unsubscribe any pending startup listener."""
        if self._unsub_started is not None:
            self._unsub_started()
            self._unsub_started = None

    def in_grace_period(self, *, now_monotonic: float | None = None) -> bool:
        """Return True while Home Assistant is still starting or inside the grace window."""
        if self._started_monotonic is None:
            return True
        now = self._monotonic() if now_monotonic is None else now_monotonic
        return (now - self._started_monotonic) < self._grace_seconds


class ManualOverrideTracker:
    """Track KrautControl ``Context`` IDs so external user edits pause only that actuator."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        hold_minutes: float = DEFAULT_MANUAL_HOLD_MINUTES,
        echo_suppression_seconds: float = DEFAULT_ECHO_SUPPRESSION_SECONDS,
        settle_seconds: float = 0.0,
        startup_grace: StartupGraceTracker | None = None,
        on_hold_changed: Callable[[], Any] | None = None,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._hass = hass
        self._hold_minutes = _sanitize_duration(hold_minutes, maximum=_MAX_HOLD_MINUTES)
        self._echo_suppression_s = _sanitize_duration(echo_suppression_seconds)
        self._settle_seconds = _sanitize_duration(settle_seconds)
        self._startup_grace = startup_grace
        self._on_hold_changed = on_hold_changed
        self._monotonic = monotonic_fn

        self._issued_context_queue: deque[str] = deque(maxlen=_MAX_TRACKED_CONTEXT_IDS)
        self._issued_context_set: set[str] = set()
        self._entity_to_actuators: dict[str, set[str]] = {}
        self._convergence_checks: dict[str, Callable[[], bool]] = {}
        self._pending_echo_by_entity: dict[str, _PendingEcho] = {}
        self._holds_until_utc: dict[str, datetime] = {}
        self._excluded_until_utc: dict[str, datetime | None] = {}
        self._started_monotonic: float | None = None
        self._unsub_state: CALLBACK_TYPE | None = None

    @property
    def hold_minutes(self) -> float:
        """Return the configured manual hold duration in minutes."""
        return self._hold_minutes

    @property
    def settle_seconds(self) -> float:
        """Return the post-start stabilization duration for uncontextualized updates."""
        return self._settle_seconds

    @property
    def startup_grace(self) -> StartupGraceTracker | None:
        """Return the optional StartupGraceTracker bound to this override tracker."""
        return self._startup_grace

    def set_hold_minutes(self, hold_minutes: float) -> None:
        """Update the manual hold duration for subsequent overrides."""
        self._hold_minutes = _sanitize_duration(hold_minutes, maximum=_MAX_HOLD_MINUTES)

    def register_actuator(
        self,
        actuator_id: str,
        entity_ids: Iterable[str],
        *,
        convergence_check: Callable[[], bool] | None = None,
    ) -> None:
        """Map one logical actuator to the underlying Home Assistant entity IDs it controls."""
        for entity_id in entity_ids:
            self._entity_to_actuators.setdefault(entity_id, set()).add(actuator_id)
        if convergence_check is not None:
            self._convergence_checks[actuator_id] = convergence_check

    def reset_registrations(self) -> None:
        """Clear watched entity-to-actuator mappings before rebuilding a shared room."""
        self._entity_to_actuators.clear()
        self._convergence_checks.clear()

    def async_start(self) -> None:
        """Start listening for state changes on all registered actuator entities."""
        self.async_stop()
        self._started_monotonic = self._monotonic()
        watched = sorted(self._entity_to_actuators)
        if not watched:
            return
        self._unsub_state = async_track_state_change_event(
            self._hass,
            watched,
            self._async_handle_state_change,
        )

    def async_stop(self) -> None:
        """Stop listening for state changes."""
        if self._unsub_state is not None:
            self._unsub_state()
            self._unsub_state = None

    def create_command_context(
        self,
        entity_ids: Iterable[str] = (),
        *,
        expected_state: str | Iterable[str] | None = None,
    ) -> Context:
        """Create and register a ``Context`` for an outgoing KrautControl service call."""
        ctx = Context()
        # Pop manually before append so _issued_context_set stays in sync with the bounded deque.
        if len(self._issued_context_queue) == _MAX_TRACKED_CONTEXT_IDS:
            evicted = self._issued_context_queue.popleft()
            self._issued_context_set.discard(evicted)
        self._issued_context_queue.append(ctx.id)
        self._issued_context_set.add(ctx.id)

        self.register_echo_window(entity_ids, expected_state=expected_state)
        return ctx

    def register_echo_window(
        self,
        entity_ids: Iterable[str],
        *,
        expected_state: str | Iterable[str] | None = None,
    ) -> None:
        """Refresh the short echo-suppression window for entities touched by a command."""
        if self._echo_suppression_s <= 0.0:
            return
        expires = self._monotonic() + self._echo_suppression_s
        expected_states: frozenset[str] | None
        if expected_state is None:
            expected_states = None
        elif isinstance(expected_state, str):
            expected_states = frozenset({expected_state})
        else:
            expected_states = frozenset(expected_state)
        echo = _PendingEcho(expected_states=expected_states, expires_monotonic=expires)
        for entity_id in entity_ids:
            self._pending_echo_by_entity[entity_id] = echo

    def hold_until(self, actuator_id: str, *, now_utc: datetime | None = None) -> datetime | None:
        """Return the active UTC hold expiration for ``actuator_id``, pruning expired holds."""
        until = self._holds_until_utc.get(actuator_id)
        if until is None:
            return None
        current = dt_util.utcnow() if now_utc is None else now_utc
        if until <= current:
            self._holds_until_utc.pop(actuator_id, None)
            return None
        return until

    def is_on_hold(self, actuator_id: str, *, now_utc: datetime | None = None) -> bool:
        """Return True if ``actuator_id`` is currently under a manual override hold."""
        return self.hold_until(actuator_id, now_utc=now_utc) is not None

    def active_holds(self, *, now_utc: datetime | None = None) -> dict[str, datetime]:
        """Return all active ``{actuator_id: until_utc}`` holds, pruning expired ones."""
        current = dt_util.utcnow() if now_utc is None else now_utc
        active: dict[str, datetime] = {}
        for actuator_id in list(self._holds_until_utc):
            until = self.hold_until(actuator_id, now_utc=current)
            if until is not None:
                active[actuator_id] = until
        return active

    def set_on_hold_changed(self, callback_fn: Callable[[], Any] | None) -> None:
        """Register or clear a callback invoked whenever an external manual hold latches."""
        self._on_hold_changed = callback_fn

    def restore_holds(
        self,
        holds: Mapping[str, datetime],
        *,
        now_utc: datetime | None = None,
    ) -> None:
        """Restore unexpired manual override holds from persisted growbox storage."""
        current = dt_util.utcnow() if now_utc is None else now_utc
        for actuator_id, until in holds.items():
            if until > current:
                self._holds_until_utc[actuator_id] = until

    def clear_hold(self, actuator_id: str | None = None) -> None:
        """Clear manual override hold for one actuator or all actuators (*Resume Autopilot*)."""
        if actuator_id is None:
            self._holds_until_utc.clear()
        else:
            self._holds_until_utc.pop(actuator_id, None)

    def set_exclusion(self, actuator_id: str, until_utc: datetime | None) -> None:
        """Exclude ``actuator_id`` from routine control until ``until_utc`` (or indefinitely)."""
        self._excluded_until_utc[actuator_id] = until_utc
        self._holds_until_utc.pop(actuator_id, None)

    def clear_exclusion(self, actuator_id: str | None = None) -> None:
        """Remove explicit exclusion for one actuator or all actuators."""
        if actuator_id is None:
            self._excluded_until_utc.clear()
        else:
            self._excluded_until_utc.pop(actuator_id, None)

    def exclusion_state(
        self,
        actuator_id: str,
        *,
        now_utc: datetime | None = None,
    ) -> tuple[bool, datetime | None]:
        """Return ``(is_excluded, until_utc_or_none)`` while pruning expired exclusions."""
        if actuator_id not in self._excluded_until_utc:
            return False, None
        until = self._excluded_until_utc[actuator_id]
        if until is None:
            return True, None
        current = dt_util.utcnow() if now_utc is None else now_utc
        if until <= current:
            self._excluded_until_utc.pop(actuator_id, None)
            return False, None
        return True, until

    def is_excluded(self, actuator_id: str, *, now_utc: datetime | None = None) -> bool:
        """Return True if ``actuator_id`` is explicitly excluded from routine control."""
        excluded, _ = self.exclusion_state(actuator_id, now_utc=now_utc)
        return excluded

    def active_exclusions(
        self,
        *,
        now_utc: datetime | None = None,
    ) -> dict[str, datetime | None]:
        """Return all active ``{actuator_id: until_utc | None}`` exclusions, pruning expired ones."""
        current = dt_util.utcnow() if now_utc is None else now_utc
        active: dict[str, datetime | None] = {}
        for actuator_id in list(self._excluded_until_utc):
            excluded, until = self.exclusion_state(actuator_id, now_utc=current)
            if excluded:
                active[actuator_id] = until
        return active

    def restore_exclusions(
        self,
        exclusions: Mapping[str, datetime | None],
        *,
        now_utc: datetime | None = None,
    ) -> None:
        """Restore indefinite and unexpired timed exclusions from persisted storage."""
        current = dt_util.utcnow() if now_utc is None else now_utc
        for actuator_id, until in exclusions.items():
            if until is None or until > current:
                self._excluded_until_utc[actuator_id] = until

    def _should_ignore_non_user_event(
        self,
        entity_id: str,
        new_state: State,
        *,
        now_mono: float,
    ) -> bool:
        if not self._hass.is_running:
            return True
        if self._startup_grace is not None and self._startup_grace.in_grace_period(
            now_monotonic=now_mono
        ):
            return True
        if (
            self._settle_seconds > 0.0
            and self._started_monotonic is not None
            and (now_mono - self._started_monotonic) < self._settle_seconds
        ):
            return True
        pending = self._pending_echo_by_entity.get(entity_id)
        if pending is not None and now_mono <= pending.expires_monotonic:
            if pending.expected_states is None or new_state.state in pending.expected_states:
                return True
        return False

    @callback
    def _async_handle_state_change(self, event: Event[EventStateChangedData]) -> None:
        """Inspect state transitions to detect genuine human or external overrides."""
        if self._hold_minutes <= 0.0:
            return

        ctx = event.context
        # Check parent_id too: child events from integrations/templates link our context as parent.
        if ctx.id in self._issued_context_set or (
            ctx.parent_id is not None and ctx.parent_id in self._issued_context_set
        ):
            return

        data = event.data
        old_state: State | None = data.get("old_state")
        new_state: State | None = data.get("new_state")
        if old_state is None or new_state is None:
            return
        # Ignore offline/recovery flaps (unknown/unavailable) so radio dropouts don't latch holds.
        if old_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE) or new_state.state in (
            STATE_UNKNOWN,
            STATE_UNAVAILABLE,
        ):
            return
        if not _control_state_changed(old_state, new_state):
            return

        entity_id = data["entity_id"]
        # Authentic UI user actions (user_id set) always latch holds immediately; only hardware
        # or integration events without user_id are subject to startup/echo suppression.
        if ctx.user_id is None and self._should_ignore_non_user_event(
            entity_id, new_state, now_mono=self._monotonic()
        ):
            return

        now_utc = dt_util.utcnow()
        until = now_utc + timedelta(minutes=self._hold_minutes)
        recorded = False
        for actuator_id in self._entity_to_actuators.get(entity_id, ()):
            if self.is_excluded(actuator_id, now_utc=now_utc):
                continue
            # Late hardware echoes outside the echo window still match our last commanded state;
            # skip latching a hold when the actuator is already converged (unless user_id is set).
            if ctx.user_id is None:
                check_fn = self._convergence_checks.get(actuator_id)
                if check_fn is not None and check_fn():
                    continue
            self._holds_until_utc[actuator_id] = until
            recorded = True
        if recorded and self._on_hold_changed is not None:
            self._on_hold_changed()


def _sanitize_duration(value: float, *, maximum: float | None = None) -> float:
    if not math.isfinite(value):
        return 0.0
    clamped = max(0.0, float(value))
    return min(clamped, maximum) if maximum is not None else clamped


def _attr_equal(old_val: Any, new_val: Any) -> bool:
    # Treat NaN == NaN so repeated NaN attributes do not trigger spurious manual holds.
    if (
        isinstance(old_val, float)
        and isinstance(new_val, float)
        and math.isnan(old_val)
        and math.isnan(new_val)
    ):
        return True
    return bool(old_val == new_val)


def _control_state_changed(old_state: State, new_state: State) -> bool:
    """Return True only if primary state or control setpoints changed (ignoring power noise)."""
    if old_state.state != new_state.state:
        return True
    old_attrs = old_state.attributes
    new_attrs = new_state.attributes
    return any(
        not _attr_equal(old_attrs.get(attr), new_attrs.get(attr)) for attr in _CONTROL_ATTRIBUTES
    )
