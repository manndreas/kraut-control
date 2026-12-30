"""Startup grace-period and ``event.context`` manual-override tracking."""

from __future__ import annotations

import math
import time
from collections import deque
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final, Never

from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import CALLBACK_TYPE, Context, Event, HomeAssistant, State, callback
from homeassistant.helpers.event import EventStateChangedData, async_track_state_change_event
from homeassistant.util import dt as dt_util

from ..coercion import clamp_finite_float, ensure_utc
from ..const import (
    DEFAULT_ECHO_SUPPRESSION_SECONDS,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_STARTUP_GRACE_SECONDS,
)
from ..entity_state import is_state_unavailable

_MAX_TRACKED_CONTEXT_IDS: Final = 256
# Expire tracked command contexts after 5 minutes so stale ULIDs cannot mask later external edits.
_CONTEXT_TTL_SECONDS: Final = 300.0
# Cap hold duration at 1 year (365d) to prevent timedelta overflow from extreme config values.
_MAX_HOLD_MINUTES: Final = 525_600.0
# Re-anchor UTC hold expiry against monotonic time only on >5s wall-clock step-backs (NTP) so
# sub-second clock jitter never causes spurious store saves or recorder writes on routine ticks.
_CLOCK_SKEW_TOLERANCE: Final = timedelta(seconds=5)
_CONTROL_ATTRIBUTES: Final[tuple[str, ...]] = (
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


def _resolve_utc(now_utc: datetime | None) -> datetime:
    """Return ``now_utc`` normalized to UTC, or current UTC wall clock when omitted."""
    return ensure_utc(dt_util.utcnow()) if now_utc is None else ensure_utc(now_utc)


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
        self._grace_seconds = clamp_finite_float(grace_seconds)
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

        self._started_monotonic = None

        @callback
        def _on_ha_started(_event: Event[Mapping[str, Never]]) -> None:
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
        if self._grace_seconds <= 0.0:
            return False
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
        on_hold_changed: Callable[[], object] | None = None,
        on_external_state_change: Callable[[str], object] | None = None,
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._hass = hass
        self._hold_minutes = clamp_finite_float(hold_minutes, maximum=_MAX_HOLD_MINUTES)
        self._echo_suppression_s = clamp_finite_float(echo_suppression_seconds)
        self._settle_seconds = clamp_finite_float(settle_seconds)
        self._startup_grace = startup_grace
        self._on_hold_changed = on_hold_changed
        self._on_external_state_change = on_external_state_change
        self._monotonic = monotonic_fn

        self._issued_context_queue: deque[tuple[str, float]] = deque()
        self._issued_context_set: set[str] = set()
        self._entity_to_actuators: dict[str, set[str]] = {}
        self._convergence_checks: dict[str, Callable[[], bool]] = {}
        self._pending_echo_by_entity: dict[str, _PendingEcho] = {}
        self._holds_until_utc: dict[str, datetime] = {}
        self._hold_expires_monotonic: dict[str, float] = {}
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

    def set_hold_minutes(self, hold_minutes: float) -> None:
        """Update the manual hold duration for subsequent overrides."""
        self._hold_minutes = clamp_finite_float(hold_minutes, maximum=_MAX_HOLD_MINUTES)

    def register_actuator(
        self,
        actuator_id: str,
        entity_ids: Iterable[str],
        *,
        convergence_check: Callable[[], bool] | None = None,
    ) -> None:
        """Map one logical actuator to the underlying Home Assistant entity IDs it controls."""
        for raw_entity_id in entity_ids:
            if entity_id := raw_entity_id.strip():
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

    def _drop_hold(self, actuator_id: str) -> None:
        """Remove both UTC and monotonic hold entries for ``actuator_id``."""
        self._holds_until_utc.pop(actuator_id, None)
        self._hold_expires_monotonic.pop(actuator_id, None)

    def _prune_expired_contexts(self, now_mono: float) -> None:
        """Evict tracked KrautControl context IDs whose TTL has elapsed."""
        while self._issued_context_queue and self._issued_context_queue[0][1] < now_mono:
            evicted_id, _ = self._issued_context_queue.popleft()
            self._issued_context_set.discard(evicted_id)

    def _prune_expired_echoes(self, now_mono: float) -> None:
        """Drop expired echo-suppression windows so transient entities cannot leak memory."""
        expired = [
            eid
            for eid, echo in self._pending_echo_by_entity.items()
            if now_mono > echo.expires_monotonic
        ]
        for eid in expired:
            self._pending_echo_by_entity.pop(eid, None)

    def _is_own_context(self, ctx: Context, *, now_mono: float) -> bool:
        """Return True when ``ctx`` or its parent matches a live KrautControl command context."""
        self._prune_expired_contexts(now_mono)
        # Check parent_id too: child events from integrations/templates link our context as parent.
        return ctx.id in self._issued_context_set or (
            ctx.parent_id is not None and ctx.parent_id in self._issued_context_set
        )

    def create_command_context(
        self,
        entity_ids: Iterable[str] = (),
        *,
        expected_state: str | Iterable[str] | None = None,
    ) -> Context:
        """Create and register a ``Context`` for an outgoing KrautControl service call."""
        now_mono = self._monotonic()
        self._prune_expired_contexts(now_mono)
        ctx = Context()
        # Evict oldest entry before append so _issued_context_set stays strictly bounded.
        if len(self._issued_context_queue) >= _MAX_TRACKED_CONTEXT_IDS:
            evicted_id, _ = self._issued_context_queue.popleft()
            self._issued_context_set.discard(evicted_id)
        self._issued_context_queue.append((ctx.id, now_mono + _CONTEXT_TTL_SECONDS))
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
        now_mono = self._monotonic()
        self._prune_expired_echoes(now_mono)
        targets = tuple(stripped for raw in entity_ids if (stripped := raw.strip()))
        if not targets:
            return
        expires = now_mono + self._echo_suppression_s
        expected_states: frozenset[str] | None
        if expected_state is None:
            expected_states = None
        elif isinstance(expected_state, str):
            expected_states = frozenset({expected_state})
        else:
            expected_states = frozenset(expected_state)
        echo = _PendingEcho(expected_states=expected_states, expires_monotonic=expires)
        for entity_id in targets:
            self._pending_echo_by_entity[entity_id] = echo

    def hold_until(self, actuator_id: str, *, now_utc: datetime | None = None) -> datetime | None:
        """Return the active UTC hold expiration for ``actuator_id``, pruning expired holds."""
        until = self._holds_until_utc.get(actuator_id)
        if until is None:
            return None
        current = _resolve_utc(now_utc)
        if until <= current:
            self._drop_hold(actuator_id)
            return None
        expires_mono = self._hold_expires_monotonic.get(actuator_id)
        if expires_mono is not None:
            remaining_s = expires_mono - self._monotonic()
            if remaining_s <= 0.0:
                self._drop_hold(actuator_id)
                return None
            monotonic_cap = current + timedelta(seconds=remaining_s)
            if until - monotonic_cap > _CLOCK_SKEW_TOLERANCE:
                # Only persist the re-anchored UTC expiry when ``current`` tracks live wall time,
                # so callers querying with synthetic past timestamps cannot mutate stored holds.
                if (
                    now_utc is None
                    or abs((ensure_utc(dt_util.utcnow()) - current).total_seconds())
                    <= _CLOCK_SKEW_TOLERANCE.total_seconds()
                ):
                    self._holds_until_utc[actuator_id] = monotonic_cap
                return monotonic_cap
        return until

    def is_on_hold(self, actuator_id: str, *, now_utc: datetime | None = None) -> bool:
        """Return True if ``actuator_id`` is currently under a manual override hold."""
        return self.hold_until(actuator_id, now_utc=now_utc) is not None

    def active_holds(self, *, now_utc: datetime | None = None) -> dict[str, datetime]:
        """Return all active ``{actuator_id: until_utc}`` holds, pruning expired ones."""
        current = _resolve_utc(now_utc)
        active: dict[str, datetime] = {}
        for actuator_id in list(self._holds_until_utc):
            until = self.hold_until(actuator_id, now_utc=current)
            if until is not None:
                active[actuator_id] = until
        return active

    def set_on_hold_changed(self, callback_fn: Callable[[], object] | None) -> None:
        """Register or clear a callback invoked whenever an external manual hold latches."""
        self._on_hold_changed = callback_fn

    def set_on_external_state_change(
        self,
        callback_fn: Callable[[str], object] | None,
    ) -> None:
        """Register or clear a callback invoked on any non-echo external actuator change."""
        self._on_external_state_change = callback_fn

    def restore_holds(
        self,
        holds: Mapping[str, datetime],
        *,
        now_utc: datetime | None = None,
    ) -> None:
        """Restore unexpired manual override holds from persisted growbox storage."""
        current = _resolve_utc(now_utc)
        for actuator_id, raw_until in holds.items():
            until = ensure_utc(raw_until)
            if until > current and not self.is_excluded(actuator_id, now_utc=current):
                self._holds_until_utc[actuator_id] = until
                self._hold_expires_monotonic.pop(actuator_id, None)

    def clear_hold(self, actuator_id: str | None = None) -> None:
        """Clear manual override hold for one actuator or all actuators (*Resume Autopilot*)."""
        if actuator_id is None:
            self._holds_until_utc.clear()
            self._hold_expires_monotonic.clear()
        else:
            self._drop_hold(actuator_id)

    def set_exclusion(self, actuator_id: str, until_utc: datetime | None) -> None:
        """Exclude ``actuator_id`` from routine control until ``until_utc`` (or indefinitely)."""
        self._excluded_until_utc[actuator_id] = (
            ensure_utc(until_utc) if until_utc is not None else None
        )
        self._drop_hold(actuator_id)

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
        current = _resolve_utc(now_utc)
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
        current = _resolve_utc(now_utc)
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
        current = _resolve_utc(now_utc)
        for actuator_id, raw_until in exclusions.items():
            until = ensure_utc(raw_until) if raw_until is not None else None
            if until is None or until > current:
                self._excluded_until_utc[actuator_id] = until
                self._drop_hold(actuator_id)

    def _is_matching_pending_echo(
        self,
        entity_id: str,
        new_state: State,
        *,
        now_mono: float,
    ) -> bool:
        pending = self._pending_echo_by_entity.get(entity_id)
        if pending is None:
            return False
        if now_mono <= pending.expires_monotonic:
            return pending.expected_states is None or new_state.state in pending.expected_states
        self._pending_echo_by_entity.pop(entity_id, None)
        return False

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
        return self._is_matching_pending_echo(entity_id, new_state, now_mono=now_mono)

    def _latch_holds_for_entity(
        self,
        entity_id: str,
        *,
        has_user: bool,
        now_mono: float,
    ) -> bool:
        """Record manual holds for eligible actuators bound to ``entity_id``."""
        now_utc = ensure_utc(dt_util.utcnow())
        until = now_utc + timedelta(minutes=self._hold_minutes)
        expires_mono = now_mono + self._hold_minutes * 60.0
        recorded = False
        for actuator_id in self._entity_to_actuators.get(entity_id, ()):
            if self.is_excluded(actuator_id, now_utc=now_utc):
                continue
            # Late hardware echoes outside the echo window still match our last commanded state;
            # skip latching a hold when the actuator is already converged (unless user_id is set).
            if not has_user:
                check_fn = self._convergence_checks.get(actuator_id)
                if check_fn is not None and check_fn():
                    continue
            self._holds_until_utc[actuator_id] = until
            self._hold_expires_monotonic[actuator_id] = expires_mono
            recorded = True
        return recorded

    @callback
    def _async_handle_state_change(self, event: Event[EventStateChangedData]) -> None:
        """Inspect state transitions to detect genuine human or external overrides."""
        if self._hold_minutes <= 0.0 and self._on_external_state_change is None:
            return

        now_mono = self._monotonic()
        ctx = event.context
        if self._is_own_context(ctx, now_mono=now_mono):
            return

        data = event.data
        old_state: State | None = data.get("old_state")
        new_state: State | None = data.get("new_state")
        if old_state is None or new_state is None:
            return
        # Ignore offline/recovery flaps (unknown/unavailable) so radio dropouts don't latch holds.
        if is_state_unavailable(old_state) or is_state_unavailable(new_state):
            return
        if not _control_state_changed(old_state, new_state):
            return

        entity_id = data["entity_id"]
        has_user = bool(ctx.user_id)
        if self._on_external_state_change is not None and (
            has_user or not self._is_matching_pending_echo(entity_id, new_state, now_mono=now_mono)
        ):
            self._on_external_state_change(entity_id)

        if self._hold_minutes <= 0.0:
            return

        # Authentic UI user actions (user_id set) always latch holds immediately; only hardware
        # or integration events without user_id are subject to startup/echo suppression.
        if not has_user and self._should_ignore_non_user_event(
            entity_id, new_state, now_mono=now_mono
        ):
            return

        if self._latch_holds_for_entity(entity_id, has_user=has_user, now_mono=now_mono):
            # Drop any superseded command echo window once a manual override latches.
            self._pending_echo_by_entity.pop(entity_id, None)
            if self._on_hold_changed is not None:
                self._on_hold_changed()


def _attr_equal(old_val: object, new_val: object) -> bool:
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
