"""Runtime activity event emission, debouncing, and actuator hold tracking."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Final

from homeassistant.const import ATTR_DEVICE_ID, ATTR_ENTITY_ID, ATTR_NAME
from homeassistant.core import Context, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from .const import (
    ACTIVITY_CONTINUOUS_MIN_DELTA_PCT,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    EVENT_KRAUT_CONTROL_COMMAND,
)
from .engine.models import ActuatorCommand, ActuatorRole, ActuatorStateSnapshot, PriorityTier
from .i18n import normalize_language, t
from .identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)

if TYPE_CHECKING:
    from .adapters.base import AdapterWriteResult, HardwareAdapter

# Continuous roles debounced by delta and reason change to avoid Recorder spam
_CONTINUOUS_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {
        ActuatorRole.EXHAUST_FAN,
        ActuatorRole.CIRCULATION_FAN,
        ActuatorRole.GROW_LIGHT,
        ActuatorRole.ROOM_VENTILATION,
    }
)

_RAMP_REASONS: Final[frozenset[str]] = frozenset({"sunrise_ramp", "sunset_ramp"})

_MANUAL_COMMAND_REASONS: Final[frozenset[str]] = frozenset(
    {
        "manual_water_now_pulse",
        "inspection_light_dim",
        "ac_infinity_mode_takeover",
    }
)

_TENDING_REASONS: Final[frozenset[str]] = frozenset(
    {
        "paused_tending",
        "tending_gentle_exhaust",
        "tending_gentle_breeze",
    }
)

_PRIORITY_LABELS: Final[dict[PriorityTier, str]] = {
    PriorityTier.P0_LIFE_AND_FLOOD_SAFETY: "P0",
    PriorityTier.P1_CROP_AND_MOLD_GUARD: "P1",
    PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD: "P2",
    PriorityTier.P3_AGRONOMIC_TARGET: "P3",
    PriorityTier.P4_COMFORT_AND_EFFICIENCY: "P4",
}

ROLE_ICONS: Final[dict[str, str]] = {
    ActuatorRole.GROW_LIGHT.value: "mdi:white-balance-sunny",
    ActuatorRole.EXHAUST_FAN.value: "mdi:fan",
    ActuatorRole.CIRCULATION_FAN.value: "mdi:weather-windy",
    ActuatorRole.HUMIDIFIER.value: "mdi:air-humidifier",
    ActuatorRole.DEHUMIDIFIER.value: "mdi:air-humidifier-off",
    ActuatorRole.HEATER.value: "mdi:radiator",
    ActuatorRole.COOLER.value: "mdi:snowflake",
    ActuatorRole.IRRIGATION_VALVE.value: "mdi:watering-can-outline",
    ActuatorRole.ROOM_VENTILATION.value: "mdi:air-filter",
    ActuatorRole.SHADING_COVER.value: "mdi:blinds-horizontal-closed",
}

KIND_ICONS: Final[dict[str, str]] = {
    "safety": "mdi:alert-octagon-outline",
    "manual_hold": "mdi:hand-back-left-outline",
    "actuator_exclusion": "mdi:pause-circle-outline",
    "phase_change": "mdi:sprout-outline",
    "maintenance": "mdi:wrench-clock",
    "resume_autopilot": "mdi:play-circle-outline",
    "run_started": "mdi:flag-outline",
    "run_finished": "mdi:flag-checkered",
    "carbon_filter_replaced": "mdi:air-filter",
    "journal_entry": "mdi:notebook-edit-outline",
    "action_hint": "mdi:lightbulb-on-outline",
    "harvest_slot_open": "mdi:weather-sunset-up",
    "lights_on_shift_started": "mdi:sun-clock-outline",
    "lights_on_shift_completed": "mdi:sun-clock-outline",
    "lights_on_shift_cancelled": "mdi:sun-clock-outline",
}


@dataclass(frozen=True, slots=True)
class _LoggedActuatorState:
    turn_on: bool
    level_pct: float | None
    reason_key: str


class ActivityDebouncer:
    """Anti-spam gate keeping continuous actuator log entries concise and Recorder-friendly."""

    def __init__(
        self,
        *,
        min_delta_pct: float = ACTIVITY_CONTINUOUS_MIN_DELTA_PCT,
    ) -> None:
        self._min_delta_pct = min_delta_pct
        self._last_by_actuator: dict[str, _LoggedActuatorState] = {}

    def will_log_command(self, cmd: ActuatorCommand) -> bool:
        """Return True if a command deserves a full Logbook entry without mutating history."""
        prev = self._last_by_actuator.get(cmd.actuator_id)

        # Always log binary actuators, P0 safety cutoffs, first observation, or on/off edges
        if (
            cmd.role not in _CONTINUOUS_ROLES
            or cmd.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
            or prev is None
            or prev.turn_on != cmd.turn_on
        ):
            return True

        # Sunrise / sunset ramps log only their start and their completion (reason_key change)
        if cmd.reason_key in _RAMP_REASONS and prev.reason_key == cmd.reason_key:
            return False

        # Reason change always logs (including ramp end, quiet-hours cap, thermal dimming, etc.)
        if cmd.reason_key != prev.reason_key:
            return True

        if cmd.level_pct is not None and prev.level_pct is not None:
            return abs(cmd.level_pct - prev.level_pct) >= self._min_delta_pct

        return cmd.level_pct != prev.level_pct

    def record_logged_command(self, cmd: ActuatorCommand) -> None:
        """Record a successfully dispatched command that emitted a full activity entry."""
        self._last_by_actuator[cmd.actuator_id] = _LoggedActuatorState(
            turn_on=cmd.turn_on,
            level_pct=cmd.level_pct,
            reason_key=cmd.reason_key,
        )

    def forget(self, actuator_id: str) -> None:
        """Forget tracked state for one actuator after external/manual/standby changes."""
        self._last_by_actuator.pop(actuator_id, None)

    def clear(self) -> None:
        """Reset tracked actuator history."""
        self._last_by_actuator.clear()


class ActuatorActivityTracker:
    """Per-scope (tent or shared room) logbook bookkeeping for actuator and hold activity.

    Owns the debouncer plus the rising-edge sets for manual holds and safety events, so the
    coordinator, dispatch helpers and the Lung-Room arbiter never poke at private fields.
    """

    __slots__ = (
        "debouncer",
        "logged_action_hint_codes",
        "logged_irrigation_safety_codes",
        "logged_manual_holds",
        "logged_safety_codes",
        "pending_hold_release_log",
    )

    def __init__(self, *, logged_manual_holds: Iterable[str] = ()) -> None:
        self.debouncer = ActivityDebouncer()
        self.logged_manual_holds: set[str] = set(logged_manual_holds)
        self.pending_hold_release_log: set[str] = set()
        self.logged_safety_codes: set[str] = set()
        self.logged_irrigation_safety_codes: set[tuple[str, str]] = set()
        self.logged_action_hint_codes: set[str] = set()

    def copy_hold_state_from(self, other: ActuatorActivityTracker) -> None:
        """Carry hold bookkeeping over from a previous tracker (shared room rebuild)."""
        self.debouncer = other.debouncer
        self.logged_manual_holds = set(other.logged_manual_holds)
        self.pending_hold_release_log = set(other.pending_hold_release_log)

    def reset(self) -> None:
        """Forget all hold and debouncer history (resume autopilot)."""
        self.logged_manual_holds.clear()
        self.pending_hold_release_log.clear()
        self.debouncer.clear()

    def forget_actuator(self, actuator_id: str) -> None:
        """Forget hold and debouncer history for one actuator (exclusion set or cleared)."""
        self.debouncer.forget(actuator_id)
        self.logged_manual_holds.discard(actuator_id)
        self.pending_hold_release_log.discard(actuator_id)

    def resumed_from_hold(self, actuator_id: str) -> bool:
        """Peek whether the next command on ``actuator_id`` resumes from a manual hold."""
        return actuator_id in self.pending_hold_release_log

    def note_hold_releases(self, active_holds: Iterable[str]) -> None:
        """Tag actuators whose hold just expired so their next command logs as resumed."""
        active = set(active_holds)
        for expired_id in self.logged_manual_holds - active:
            self.debouncer.forget(expired_id)
            self.pending_hold_release_log.add(expired_id)
        for held_id in active:
            self.pending_hold_release_log.discard(held_id)

    def note_dispatch(
        self,
        cmd: ActuatorCommand,
        *,
        dispatched: bool,
        coalesced: bool,
        log_full: bool,
    ) -> None:
        """Update bookkeeping after ``async_apply``: clear hold tag, advance the debouncer."""
        if dispatched or coalesced:
            self.pending_hold_release_log.discard(cmd.actuator_id)
        if dispatched and log_full:
            self.debouncer.record_logged_command(cmd)

    async def async_apply_tracked_command(
        self,
        hass: HomeAssistant,
        adapter: HardwareAdapter,
        cmd: ActuatorCommand,
        prev_snap: ActuatorStateSnapshot | None,
        *,
        now_utc: datetime,
        name: str | None,
        entry_id: str | None,
        status_key: str = "status",
        subentry_id: str | None = None,
        detail: str | None = None,
        manual: bool = False,
    ) -> AdapterWriteResult:
        """Apply ``cmd`` to ``adapter`` with debounced Logbook attribution and bookkeeping."""
        # Peek only; debouncer advances after async_apply confirms real hardware dispatch.
        log_full = entry_id is not None and self.debouncer.will_log_command(cmd)

        # Fire using the service call's Context so HA Logbook attributes the entity state change;
        # debounced ticks still emit the lightweight command event without spamming activity cards.
        def _before_dispatch(ctx: Context) -> None:
            if log_full and entry_id is not None:
                dev_id, status_eid = resolve_device_and_status_entity(
                    hass,
                    entry_id=entry_id,
                    status_key=status_key,
                    subentry_id=subentry_id,
                )
                from_st, to_st = command_state_transition(cmd, prev_snap)
                async_fire_activity_event(
                    hass,
                    name=name or "",
                    kind="actuator",
                    reason_key=cmd.reason_key,
                    entity_id=status_eid,
                    device_id=dev_id,
                    role=cmd.role.value,
                    target_entity_id=cmd.actuator_id,
                    from_state=from_st,
                    to_state=to_st,
                    priority=priority_code(cmd.priority),
                    detail=detail,
                    from_manual_hold=self.resumed_from_hold(cmd.actuator_id),
                    manual=manual,
                    context=ctx,
                )
            else:
                async_fire_command_event(
                    hass,
                    name=name,
                    role=cmd.role.value,
                    reason_key=cmd.reason_key,
                    target_entity_id=cmd.actuator_id,
                    detail=detail,
                    manual=manual,
                    context=ctx,
                )

        result = await adapter.async_apply(
            cmd,
            now_utc=now_utc,
            before_dispatch=_before_dispatch,
        )
        # Clear pending hold-release tag on coalesced commands too, but advance debouncer only on dispatch.
        self.note_dispatch(
            cmd,
            dispatched=result.dispatched,
            coalesced=result.coalesced,
            log_full=log_full,
        )
        return result

    def retain_holds(self, active_holds: Iterable[str]) -> None:
        """Drop logged holds that a P0/P1 command cleared mid-tick."""
        self.logged_manual_holds &= set(active_holds)

    def emit_new_manual_holds(
        self,
        hass: HomeAssistant,
        *,
        active_holds: Mapping[str, datetime],
        adapters: Mapping[str, Any],
        now_utc: datetime,
        name: str,
        status_eid: str | None,
        device_id: str | None,
        announce: bool = True,
    ) -> None:
        """Fire rising-edge ``manual_hold`` events and record the current holds as logged.

        Resets debouncer history on hold start/end so the first autopilot command after a
        manual hold expires always logs even within the continuous delta threshold.
        """
        for changed_id in self.logged_manual_holds ^ set(active_holds):
            self.debouncer.forget(changed_id)
        if announce:
            for act_id, hold_until in active_holds.items():
                if act_id in self.logged_manual_holds:
                    continue
                adapter = adapters.get(act_id)
                mins = max(1, round((hold_until - now_utc).total_seconds() / 60.0))
                async_fire_activity_event(
                    hass,
                    name=name,
                    kind="manual_hold",
                    reason_key="manual_hold_active",
                    entity_id=status_eid,
                    device_id=device_id,
                    role=adapter.role.value if adapter is not None else None,
                    target_entity_id=act_id,
                    detail=str(mins),
                )
        self.logged_manual_holds = set(active_holds)


def priority_code(priority: PriorityTier) -> str:
    """Return compact P0..P4 label for a ``PriorityTier``."""
    return _PRIORITY_LABELS[priority]


def command_state_transition(
    cmd: ActuatorCommand,
    prev_snap: ActuatorStateSnapshot | None,
) -> tuple[str | int | None, str | int]:
    """Compute compact ``(from_state, to_state)`` values for an actuator command."""
    # Shading covers invert on/off semantics: active (turn_on=True) deploys/closes the shade.
    if cmd.role is ActuatorRole.SHADING_COVER:
        to_st: str | int = "closed" if cmd.turn_on else "opened"
        from_st: str | int | None = (
            ("closed" if prev_snap.is_on else "opened") if prev_snap is not None else None
        )
        return from_st, to_st

    if cmd.role in _CONTINUOUS_ROLES and cmd.level_pct is not None:
        to_st = round(cmd.level_pct) if cmd.turn_on else 0
        if prev_snap is not None and prev_snap.level_pct is not None:
            from_st = round(prev_snap.level_pct)
        else:
            from_st = None
        return from_st, to_st

    to_st = "on" if cmd.turn_on else "off"
    from_st = ("on" if prev_snap.is_on else "off") if prev_snap is not None else None
    return from_st, to_st


@callback
def resolve_device_and_status_entity(
    hass: HomeAssistant,
    *,
    entry_id: str,
    status_key: str,
    subentry_id: str | None = None,
) -> tuple[str | None, str | None]:
    """Resolve Home Assistant ``(device_id, status_entity_id)`` for a growbox or subentry."""
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    ident = (
        subentry_device_identifier(entry_id, subentry_id)
        if subentry_id is not None
        else growbox_device_identifier(entry_id)
    )
    device = dev_reg.async_get_device_by_identifier(ident, entry_id)
    device_id = device.id if device is not None else None
    uid = entity_unique_id(entry_id, status_key, subentry_id=subentry_id)
    entity_id = ent_reg.async_get_entity_id("sensor", DOMAIN, uid)
    return device_id, entity_id


def is_manual_command_reason(
    reason_key: str,
    *,
    maintenance_pause_active: bool = False,
) -> bool:
    """Return True when ``reason_key`` stems from a user-initiated KrautControl action."""
    if reason_key in _MANUAL_COMMAND_REASONS:
        return True
    return maintenance_pause_active and reason_key in _TENDING_REASONS


def format_attribution_name(
    source_name: str | None,
    *,
    manual: bool = False,
    language: str | None = None,
) -> str:
    """Format the Logbook actor label (e.g. ``KrautControl · Zelt 1`` or ``... (Manuell)``)."""
    cleaned = source_name.strip() if isinstance(source_name, str) else ""
    if not cleaned:
        base = "KrautControl"
    elif cleaned.startswith("KrautControl"):
        base = cleaned
    else:
        base = f"KrautControl · {cleaned}"
    if manual:
        lang = normalize_language(language)
        suffix = t(lang, "logbook.manual_suffix")
        return f"{base} ({suffix})"
    return base


@callback
def async_fire_activity_event(
    hass: HomeAssistant,
    *,
    name: str,
    kind: str,
    reason_key: str,
    entity_id: str | None = None,
    device_id: str | None = None,
    role: str | None = None,
    target_entity_id: str | None = None,
    from_state: str | int | float | None = None,
    to_state: str | int | float | None = None,
    priority: str | None = None,
    detail: str | None = None,
    from_manual_hold: bool = False,
    manual: bool = False,
    context: Context | None = None,
) -> None:
    """Fire a compact ``kraut_control_activity`` event for the native HA Logbook."""
    payload: dict[str, Any] = {
        ATTR_NAME: name,
        "kind": kind,
        "reason_key": reason_key,
    }
    if entity_id is not None:
        payload[ATTR_ENTITY_ID] = entity_id
    if device_id is not None:
        payload[ATTR_DEVICE_ID] = device_id
    if role is not None:
        payload["role"] = role
    if target_entity_id is not None:
        payload["target_entity_id"] = target_entity_id
    if from_state is not None:
        payload["from_state"] = from_state
    if to_state is not None:
        payload["to_state"] = to_state
    if priority is not None:
        payload["priority"] = priority
    if detail is not None:
        payload["detail"] = detail
    if from_manual_hold:
        payload["from_manual_hold"] = True
    if manual:
        payload["manual"] = True
    hass.bus.async_fire(EVENT_KRAUT_CONTROL_ACTIVITY, payload, context=context)


@callback
def async_fire_command_event(
    hass: HomeAssistant,
    *,
    name: str | None,
    role: str | None = None,
    reason_key: str | None = None,
    target_entity_id: str | None = None,
    detail: str | None = None,
    manual: bool = False,
    context: Context | None = None,
) -> None:
    """Fire a lightweight ``kraut_control_command`` context-attribution event.

    Intentionally omits ``entity_id`` and ``device_id`` so it never spams Growbox
    or target-device Activity cards while still letting Home Assistant's
    ``ContextAugmenter`` label the target state change as ``Via KrautControl``.
    """
    payload: dict[str, Any] = {}
    if name:
        payload[ATTR_NAME] = name
    if role is not None:
        payload["role"] = role
    if reason_key:
        payload["reason_key"] = reason_key
    if target_entity_id is not None:
        payload["target_entity_id"] = target_entity_id
    if detail is not None:
        payload["detail"] = detail
    if manual:
        payload["manual"] = True
    hass.bus.async_fire(EVENT_KRAUT_CONTROL_COMMAND, payload, context=context)
