"""Runtime activity event emission, debouncing, and actuator hold tracking."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Protocol, Required, TypedDict

from homeassistant.const import ATTR_DEVICE_ID, ATTR_ENTITY_ID, ATTR_NAME
from homeassistant.core import Context, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from .coercion import ensure_utc, is_finite_number, opt_str
from .const import (
    ACTIVITY_CONTINUOUS_MIN_DELTA_PCT,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    EVENT_KRAUT_CONTROL_COMMAND,
)
from .engine import ActuatorCommand, ActuatorRole, ActuatorStateSnapshot, PriorityTier
from .i18n import normalize_language, t
from .identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)

if TYPE_CHECKING:
    from .adapters import AdapterWriteResult, HardwareAdapter

__all__ = [
    "KIND_ICONS",
    "ROLE_ICONS",
    "ActivityDebouncer",
    "ActivityEventPayload",
    "ActuatorActivityTracker",
    "CommandEventPayload",
    "async_fire_activity_event",
    "async_fire_command_event",
    "command_state_transition",
    "format_attribution_name",
    "is_manual_command_reason",
    "priority_code",
    "resolve_device_and_status_entity",
]


class _HasActuatorRole(Protocol):
    @property
    def role(self) -> ActuatorRole: ...


class ActivityEventPayload(TypedDict, total=False):
    """Structured event payload for ``kraut_control_activity`` events."""

    name: Required[str]
    kind: Required[str]
    reason_key: Required[str]
    entity_id: str
    device_id: str
    role: str
    target_entity_id: str
    from_state: str | int | float
    to_state: str | int | float
    priority: str
    detail: str
    from_manual_hold: bool
    manual: bool


class CommandEventPayload(TypedDict, total=False):
    """Structured event payload for ``kraut_control_command`` context-attribution events."""

    name: str
    role: str
    reason_key: str
    target_entity_id: str
    detail: str
    manual: bool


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

_PRIORITY_LABELS: Final[Mapping[PriorityTier, str]] = MappingProxyType(
    {
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY: "P0",
        PriorityTier.P1_CROP_AND_MOLD_GUARD: "P1",
        PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD: "P2",
        PriorityTier.P3_AGRONOMIC_TARGET: "P3",
        PriorityTier.P4_COMFORT_AND_EFFICIENCY: "P4",
    }
)

ROLE_ICONS: Final[Mapping[str, str]] = MappingProxyType(
    {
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
)

KIND_ICONS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "safety": "mdi:alert-octagon-outline",
        "fire_shutdown_acknowledged": "mdi:shield-check",
        "manual_hold": "mdi:hand-back-left-outline",
        "actuator_exclusion": "mdi:pause-circle-outline",
        "phase_change": "mdi:sprout-outline",
        "maintenance": "mdi:wrench-clock",
        "resume_autopilot": "mdi:play-circle-outline",
        "run_started": "mdi:flag-outline",
        "run_finished": "mdi:flag-checkered",
        "carbon_filter_replaced": "mdi:air-filter",
        "setup_recommendations_reset": "mdi:restart",
        "journal_entry": "mdi:notebook-edit-outline",
        "action_hint": "mdi:lightbulb-on-outline",
        "harvest_slot_open": "mdi:weather-sunset-up",
        "lights_on_shift_started": "mdi:sun-clock-outline",
        "lights_on_shift_completed": "mdi:sun-clock-outline",
        "lights_on_shift_cancelled": "mdi:sun-clock-outline",
        "sensor_calibration": "mdi:tune-vertical",
    }
)


def _finite_level(value: float | None) -> float | None:
    """Return finite numeric level with ``-0.0`` normalized to ``0.0``, else ``None``."""
    if not is_finite_number(value):
        return None
    num = float(value)
    return 0.0 if num == 0.0 else num


def _sanitize_event_state(value: str | int | float | None) -> str | int | float | None:
    """Return a JSON/Recorder-safe scalar state value, omitting blank or non-finite values."""
    if isinstance(value, str):
        return opt_str(value)
    if not is_finite_number(value):
        return None
    if isinstance(value, int):
        return value
    # Collapse IEEE-754 negative zero so JSON payloads never emit -0.0.
    return 0.0 if value == 0.0 else value


def _non_blank_id(value: str | None) -> str | None:
    """Return ``value`` unchanged when it is a non-blank string, else ``None``."""
    if isinstance(value, str) and value.strip():
        return value
    return None


@dataclass(frozen=True, slots=True)
class _LoggedActuatorState:
    turn_on: bool
    level_pct: float | None
    reason_key: str


class ActivityDebouncer:
    """Anti-spam gate keeping continuous actuator log entries concise and Recorder-friendly."""

    __slots__ = ("_last_by_actuator", "_min_delta_pct")

    def __init__(
        self,
        *,
        min_delta_pct: float = ACTIVITY_CONTINUOUS_MIN_DELTA_PCT,
    ) -> None:
        # Guard against NaN/Inf/negative thresholds that would silently suppress or flood logs.
        self._min_delta_pct = (
            max(0.0, float(min_delta_pct))
            if is_finite_number(min_delta_pct)
            else float(ACTIVITY_CONTINUOUS_MIN_DELTA_PCT)
        )
        self._last_by_actuator: dict[str, _LoggedActuatorState] = {}

    def copy(self) -> ActivityDebouncer:
        """Return an independent copy preserving tracked actuator history."""
        clone = ActivityDebouncer(min_delta_pct=self._min_delta_pct)
        clone._last_by_actuator = dict(self._last_by_actuator)
        return clone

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

        cmd_level = _finite_level(cmd.level_pct)
        if cmd_level is not None and prev.level_pct is not None:
            return abs(cmd_level - prev.level_pct) >= self._min_delta_pct

        return cmd_level != prev.level_pct

    def record_logged_command(self, cmd: ActuatorCommand) -> None:
        """Record a successfully dispatched command that emitted a full activity entry."""
        self._last_by_actuator[cmd.actuator_id] = _LoggedActuatorState(
            turn_on=cmd.turn_on,
            level_pct=_finite_level(cmd.level_pct),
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
        """Carry hold and debouncer bookkeeping over from a previous tracker."""
        self.debouncer = other.debouncer.copy()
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
        expired = self.logged_manual_holds - active
        for expired_id in expired:
            self.debouncer.forget(expired_id)
            self.pending_hold_release_log.add(expired_id)
        # Drop expired IDs immediately so post-dispatch emit_new_manual_holds does not wipe
        # the resumed command recorded during this tick's dispatch.
        self.logged_manual_holds.difference_update(expired)
        self.pending_hold_release_log.difference_update(active)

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
        resolved_entry_id = _non_blank_id(entry_id)
        # Peek only; debouncer advances after async_apply confirms real hardware dispatch.
        full_entry_id = (
            resolved_entry_id
            if resolved_entry_id is not None and self.debouncer.will_log_command(cmd)
            else None
        )

        # Fire using the service call's Context so HA Logbook attributes the entity state change;
        # debounced ticks still emit the lightweight command event without spamming activity cards.
        def _before_dispatch(ctx: Context) -> None:
            if full_entry_id is not None:
                dev_id, status_eid = resolve_device_and_status_entity(
                    hass,
                    entry_id=full_entry_id,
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
            now_utc=ensure_utc(now_utc),
            before_dispatch=_before_dispatch,
        )
        # Clear pending hold-release tag on coalesced commands too, but advance debouncer only on dispatch.
        self.note_dispatch(
            cmd,
            dispatched=result.dispatched,
            coalesced=result.coalesced,
            log_full=full_entry_id is not None,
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
        adapters: Mapping[str, _HasActuatorRole],
        now_utc: datetime,
        name: str,
        status_eid: str | None,
        device_id: str | None,
        announce: bool = True,
    ) -> None:
        """Fire rising-edge ``manual_hold`` events and record the current holds as logged.

        Forgets debouncer history on hold start so the first autopilot command after a hold
        expires always logs even within the continuous delta threshold, while preserving any
        command already logged on the same tick after ``note_hold_releases`` or a P0/P1 override.
        """
        now = ensure_utc(now_utc)
        active_ids = set(active_holds)
        for new_id in active_ids - self.logged_manual_holds:
            self.debouncer.forget(new_id)
        self.pending_hold_release_log.difference_update(active_ids)
        if announce:
            for act_id, hold_until in active_holds.items():
                if act_id in self.logged_manual_holds:
                    continue
                adapter = adapters.get(act_id)
                hold_until_utc = ensure_utc(hold_until)
                mins = max(1, round((hold_until_utc - now).total_seconds() / 60.0))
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
        self.logged_manual_holds = active_ids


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

    cmd_level = _finite_level(cmd.level_pct)
    if cmd.role in _CONTINUOUS_ROLES and cmd_level is not None:
        to_st = round(cmd_level) if cmd.turn_on else 0
        prev_level = _finite_level(prev_snap.level_pct) if prev_snap is not None else None
        from_st = round(prev_level) if prev_level is not None else None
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
    if _non_blank_id(entry_id) is None:
        return None, None
    # Fail closed on blank subentry IDs instead of falling back to the parent growbox device.
    if subentry_id is not None and _non_blank_id(subentry_id) is None:
        return None, None

    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    ident = (
        subentry_device_identifier(entry_id, subentry_id)
        if subentry_id is not None
        else growbox_device_identifier(entry_id)
    )
    device = dev_reg.async_get_device_by_identifier(ident, entry_id)
    device_id = device.id if device is not None else None
    if _non_blank_id(status_key) is None:
        return device_id, None
    uid = entity_unique_id(entry_id, status_key, subentry_id=subentry_id)
    entity_id = ent_reg.async_get_entity_id("sensor", DOMAIN, uid)
    return device_id, entity_id


def is_manual_command_reason(
    reason_key: str | None,
    *,
    maintenance_pause_active: bool = False,
) -> bool:
    """Return True when ``reason_key`` stems from a user-initiated KrautControl action."""
    cleaned = opt_str(reason_key)
    if cleaned is None:
        return False
    # Strip optional ":detail" qualifiers to match Logbook reason lookups.
    base_key = cleaned.split(":", 1)[0]
    if base_key in _MANUAL_COMMAND_REASONS:
        return True
    return maintenance_pause_active and base_key in _TENDING_REASONS


def format_attribution_name(
    source_name: str | None,
    *,
    manual: bool = False,
    language: str | None = None,
) -> str:
    """Format the Logbook actor label (e.g. ``KrautControl · Zelt 1`` or ``... (Manuell)``)."""
    cleaned = opt_str(source_name)
    if cleaned is None:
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
    payload: ActivityEventPayload = {
        ATTR_NAME: opt_str(name) or "",
        "kind": opt_str(kind) or "",
        "reason_key": opt_str(reason_key) or "",
    }
    if (clean_entity_id := opt_str(entity_id)) is not None:
        payload[ATTR_ENTITY_ID] = clean_entity_id
    if (clean_device_id := opt_str(device_id)) is not None:
        payload[ATTR_DEVICE_ID] = clean_device_id
    if (clean_role := opt_str(role)) is not None:
        payload["role"] = clean_role
    if (clean_target := opt_str(target_entity_id)) is not None:
        payload["target_entity_id"] = clean_target
    if (clean_from := _sanitize_event_state(from_state)) is not None:
        payload["from_state"] = clean_from
    if (clean_to := _sanitize_event_state(to_state)) is not None:
        payload["to_state"] = clean_to
    if (clean_priority := opt_str(priority)) is not None:
        payload["priority"] = clean_priority
    if (clean_detail := opt_str(detail)) is not None:
        payload["detail"] = clean_detail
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
    payload: CommandEventPayload = {}
    if (clean_name := opt_str(name)) is not None:
        payload[ATTR_NAME] = clean_name
    if (clean_role := opt_str(role)) is not None:
        payload["role"] = clean_role
    if (clean_reason := opt_str(reason_key)) is not None:
        payload["reason_key"] = clean_reason
    if (clean_target := opt_str(target_entity_id)) is not None:
        payload["target_entity_id"] = clean_target
    if (clean_detail := opt_str(detail)) is not None:
        payload["detail"] = clean_detail
    if manual:
        payload["manual"] = True
    hass.bus.async_fire(EVENT_KRAUT_CONTROL_COMMAND, payload, context=context)
