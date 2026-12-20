"""Native Home Assistant Logbook platform and anti-spam activity event helpers."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from homeassistant.components.logbook import (
    LOGBOOK_ENTRY_CONTEXT_ID,
    LOGBOOK_ENTRY_ENTITY_ID,
    LOGBOOK_ENTRY_ICON,
    LOGBOOK_ENTRY_MESSAGE,
    LOGBOOK_ENTRY_NAME,
    LazyEventPartialState,
)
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
from .i18n import normalize_language, t, t_or
from .identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)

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

_ROLE_ICONS: Final[dict[str, str]] = {
    ActuatorRole.GROW_LIGHT.value: "mdi:lightbulb-outline",
    ActuatorRole.EXHAUST_FAN.value: "mdi:fan",
    ActuatorRole.CIRCULATION_FAN.value: "mdi:weather-windy",
    ActuatorRole.HUMIDIFIER.value: "mdi:air-humidifier",
    ActuatorRole.DEHUMIDIFIER.value: "mdi:air-humidifier-off",
    ActuatorRole.HEATER.value: "mdi:radiator",
    ActuatorRole.COOLER.value: "mdi:snowflake",
    ActuatorRole.IRRIGATION_VALVE.value: "mdi:water",
    ActuatorRole.CO2_VALVE.value: "mdi:molecule-co2",
    ActuatorRole.ROOM_VENTILATION.value: "mdi:air-filter",
    ActuatorRole.SHADING_COVER.value: "mdi:blinds-horizontal-closed",
}

_KIND_ICONS: Final[dict[str, str]] = {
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

    def should_log_command(self, cmd: ActuatorCommand) -> bool:
        """Return True if a dispatched command deserves a Logbook entry and record it."""
        if not self.will_log_command(cmd):
            return False
        self.record_logged_command(cmd)
        return True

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


def _role_label(lang: str, role: str | None) -> str:
    if not role:
        return t(lang, "logbook.fallback_actuator")
    return t_or(lang, f"logbook.roles.{role}", role)


def _reason_label(lang: str, reason_key: str) -> str:
    # Strip optional ":detail" qualifiers; translations are keyed only by the base prefix.
    base_key = reason_key.split(":", 1)[0]
    return t_or(lang, f"logbook.reasons.{base_key}", base_key.replace("_", " "))


def _phase_label(lang: str, phase_key: str) -> str:
    return t_or(lang, f"phases.{phase_key}", phase_key.replace("_", " "))


def _format_level(val: float | int) -> str:
    return f"{round(float(val))}%"


def _format_actuator_message(data: dict[str, Any], *, lang: str) -> str:
    role = str(data.get("role", ""))
    role_text = _role_label(lang, role)
    detail = data.get("detail")
    subject = f"{role_text} {detail}" if detail else role_text
    from_state = data.get("from_state")
    to_state = data.get("to_state")
    from_manual_hold = bool(data.get("from_manual_hold"))
    annotate_after_hold = from_manual_hold

    if role == ActuatorRole.SHADING_COVER.value:
        action = t(
            lang,
            "logbook.templates.cover_closed"
            if to_state == "closed"
            else "logbook.templates.cover_opened",
        )
        base = f"{subject} {action}"
    elif role == ActuatorRole.IRRIGATION_VALVE.value:
        action = t(
            lang,
            "logbook.templates.irr_started"
            if to_state == "on"
            else "logbook.templates.irr_stopped",
        )
        base = f"{subject}: {action}"
    elif isinstance(to_state, (int, float)) and not isinstance(to_state, bool):
        if isinstance(from_state, (int, float)) and not isinstance(from_state, bool):
            base = f"{subject} {_format_level(from_state)} → {_format_level(to_state)}"
        elif from_manual_hold:
            held_label = t(lang, "logbook.templates.manually_held")
            base = f"{subject} ({held_label}) → {_format_level(to_state)}"
            # Avoid repeating "after manual hold" in the trailing parenthetical below.
            annotate_after_hold = False
        else:
            base = f"{subject} → {_format_level(to_state)}"
    else:
        action = t(
            lang,
            "logbook.templates.on" if to_state == "on" else "logbook.templates.off",
        )
        base = f"{subject} {action}"

    reason_key = str(data.get("reason_key", ""))
    priority = data.get("priority")
    reason_text = _reason_label(lang, reason_key) if reason_key else ""
    parts: list[str] = []
    if annotate_after_hold:
        parts.append(t(lang, "logbook.templates.after_manual_hold"))
    if reason_text:
        parts.append(reason_text)
    if priority:
        parts.append(str(priority))
    if parts:
        return f"{base} ({' · '.join(parts)})"
    return base


def format_activity_message(data: dict[str, Any], *, language: str | None) -> str:
    """Format a ``kraut_control_activity`` payload into a localized human-readable sentence."""
    lang = normalize_language(language)
    kind = str(data.get("kind", "actuator"))
    reason_key = str(data.get("reason_key", ""))
    priority = data.get("priority")

    if kind == "actuator":
        return _format_actuator_message(data, lang=lang)
    if kind == "manual_hold":
        target = (
            _role_label(lang, data.get("role"))
            if data.get("role")
            else str(data.get("target_entity_id", "actuator"))
        )
        return t(
            lang, "logbook.templates.manual_hold", target=target, detail=data.get("detail", "")
        )
    if kind == "actuator_exclusion":
        target = (
            _role_label(lang, data.get("role"))
            if data.get("role")
            else str(data.get("target_entity_id", "actuator"))
        )
        if reason_key == "actuator_resumed":
            return t(lang, "logbook.templates.actuator_resumed", target=target)
        detail = str(data.get("detail") or "")
        if detail and detail != "indefinite":
            return t(
                lang, "logbook.templates.actuator_excluded_timed", target=target, detail=detail
            )
        return t(lang, "logbook.templates.actuator_excluded_indefinite", target=target)
    if kind == "safety":
        reason_text = _reason_label(lang, reason_key)
        base = t(lang, "logbook.templates.safety", reason=reason_text)
        return f"{base} ({priority})" if priority else base
    if kind == "phase_change":
        return t(
            lang,
            "logbook.templates.phase_change",
            from_state=_phase_label(lang, str(data.get("from_state", ""))),
            to_state=_phase_label(lang, str(data.get("to_state", ""))),
        )
    if kind == "maintenance":
        return t(lang, "logbook.templates.maintenance", detail=data.get("detail", ""))
    if kind == "resume_autopilot":
        return t(lang, "logbook.templates.resume_autopilot")
    if kind == "run_started":
        return t(
            lang,
            "logbook.templates.run_started",
            to_state=_phase_label(lang, str(data.get("to_state", ""))),
        )
    if kind == "run_finished":
        return t(
            lang,
            "logbook.templates.run_finished",
            to_state=_phase_label(lang, str(data.get("to_state", ""))),
        )
    if kind == "carbon_filter_replaced":
        return t(
            lang,
            "logbook.templates.carbon_filter_replaced",
            detail=str(data.get("detail") or "0"),
        )
    if kind == "journal_entry":
        category = t_or(lang, f"journal_card.cat_{reason_key}", reason_key.replace("_", " "))
        return t(
            lang,
            "logbook.templates.journal_entry",
            category=category,
            detail=str(data.get("detail") or ""),
        )
    return _reason_label(lang, reason_key or kind)


def format_command_message(data: dict[str, Any], *, language: str | None) -> str:
    """Format a lightweight ``kraut_control_command`` payload for the global Logbook."""
    lang = normalize_language(language)
    role = data.get("role")
    detail = data.get("detail")
    reason_key = str(data.get("reason_key") or "")
    reason_text = _reason_label(lang, reason_key) if reason_key else ""
    if role:
        role_text = _role_label(lang, str(role))
        subject = f"{role_text} {detail}" if detail else role_text
        if reason_text:
            return t(
                lang,
                "logbook.templates.command_adjusted_reason",
                subject=subject,
                reason=reason_text,
            )
        return t(lang, "logbook.templates.command_adjusted", subject=subject)
    if reason_text:
        return reason_text
    return t(lang, "logbook.templates.command_sent")


@callback
def async_describe_events(
    hass: HomeAssistant,
    async_describe_event: Callable[
        [str, str, Callable[[LazyEventPartialState], dict[str, Any]]], None
    ],
) -> None:
    """Describe KrautControl activity & command events for the Home Assistant Logbook."""

    @callback
    def async_describe_activity_event(event: LazyEventPartialState) -> dict[str, Any]:
        """Convert a ``kraut_control_activity`` event into a Logbook row."""
        data = dict(event.data)
        lang = getattr(hass.config, "language", "en")
        kind = str(data.get("kind", "actuator"))
        role = data.get("role")
        icon = (
            _ROLE_ICONS.get(str(role), "mdi:greenhouse")
            if kind == "actuator" and role is not None
            else _KIND_ICONS.get(kind, "mdi:greenhouse")
        )
        described: dict[str, Any] = {
            LOGBOOK_ENTRY_NAME: format_attribution_name(
                data.get(ATTR_NAME),
                manual=bool(data.get("manual")),
                language=lang,
            ),
            LOGBOOK_ENTRY_MESSAGE: format_activity_message(
                data,
                language=lang,
            ),
            LOGBOOK_ENTRY_ICON: icon,
            LOGBOOK_ENTRY_CONTEXT_ID: event.context_id,
        }
        if (entity_id := data.get(ATTR_ENTITY_ID)) is not None:
            described[LOGBOOK_ENTRY_ENTITY_ID] = entity_id
        return described

    @callback
    def async_describe_command_event(event: LazyEventPartialState) -> dict[str, Any]:
        """Convert a ``kraut_control_command`` event into a Logbook attribution entry."""
        data = dict(event.data)
        lang = getattr(hass.config, "language", "en")
        role = data.get("role")
        icon = (
            _ROLE_ICONS.get(str(role), "mdi:greenhouse") if role is not None else "mdi:greenhouse"
        )
        return {
            LOGBOOK_ENTRY_NAME: format_attribution_name(
                data.get(ATTR_NAME),
                manual=bool(data.get("manual")),
                language=lang,
            ),
            LOGBOOK_ENTRY_MESSAGE: format_command_message(data, language=lang),
            LOGBOOK_ENTRY_ICON: icon,
            LOGBOOK_ENTRY_CONTEXT_ID: event.context_id,
        }

    async_describe_event(
        DOMAIN,
        EVENT_KRAUT_CONTROL_ACTIVITY,
        async_describe_activity_event,
    )
    async_describe_event(
        DOMAIN,
        EVENT_KRAUT_CONTROL_COMMAND,
        async_describe_command_event,
    )
