"""Native Home Assistant Logbook platform for KrautControl activity events."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from homeassistant.components.logbook import (
    LOGBOOK_ENTRY_CONTEXT_ID,
    LOGBOOK_ENTRY_ENTITY_ID,
    LOGBOOK_ENTRY_ICON,
    LOGBOOK_ENTRY_MESSAGE,
    LOGBOOK_ENTRY_NAME,
    LazyEventPartialState,
)
from homeassistant.const import ATTR_ENTITY_ID, ATTR_NAME
from homeassistant.core import HomeAssistant, callback

from .activity_log import (
    _KIND_ICONS,
    _ROLE_ICONS,
)
from .activity_log import (
    ActivityDebouncer as ActivityDebouncer,
)
from .activity_log import (
    ActuatorActivityTracker as ActuatorActivityTracker,
)
from .activity_log import (
    async_fire_activity_event as async_fire_activity_event,
)
from .activity_log import (
    async_fire_command_event as async_fire_command_event,
)
from .activity_log import (
    command_state_transition as command_state_transition,
)
from .activity_log import (
    format_attribution_name as format_attribution_name,
)
from .activity_log import (
    is_manual_command_reason as is_manual_command_reason,
)
from .activity_log import (
    priority_code as priority_code,
)
from .activity_log import (
    resolve_device_and_status_entity as resolve_device_and_status_entity,
)
from .const import DOMAIN, EVENT_KRAUT_CONTROL_ACTIVITY, EVENT_KRAUT_CONTROL_COMMAND
from .engine.models import ActuatorRole
from .i18n import normalize_language, t, t_or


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


def _format_action_hint_message(data: dict[str, Any], *, lang: str, reason_key: str) -> str:
    detail_target = data.get("detail")
    title_key = f"action_hints.{reason_key}_title"
    if reason_key == "refill_or_empty_appliance" and detail_target in (
        "humidifier",
        "dehumidifier",
    ):
        title_key = f"action_hints.refill_or_empty_{detail_target}_title"
    hint_title = t_or(lang, title_key, reason_key.replace("_", " "))
    return t(lang, "logbook.templates.action_hint", hint=hint_title)


def _format_lights_on_shift_message(kind: str, data: dict[str, Any], *, lang: str) -> str:
    if kind == "lights_on_shift_started":
        return t(
            lang,
            "logbook.templates.lights_on_shift_started",
            from_state=str(data.get("from_state") or ""),
            to_state=str(data.get("to_state") or ""),
            detail=str(data.get("detail") or ""),
        )
    if kind == "lights_on_shift_completed":
        return t(
            lang,
            "logbook.templates.lights_on_shift_completed",
            to_state=str(data.get("to_state") or ""),
        )
    return t(
        lang,
        "logbook.templates.lights_on_shift_cancelled",
        from_state=str(data.get("from_state") or ""),
        to_state=str(data.get("to_state") or ""),
    )


def _format_lifecycle_message(
    kind: str, data: dict[str, Any], *, lang: str, reason_key: str
) -> str | None:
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
    if kind == "action_hint":
        return _format_action_hint_message(data, lang=lang, reason_key=reason_key)
    if kind in (
        "lights_on_shift_started",
        "lights_on_shift_completed",
        "lights_on_shift_cancelled",
    ):
        return _format_lights_on_shift_message(kind, data, lang=lang)
    return None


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
    if (
        lifecycle_msg := _format_lifecycle_message(kind, data, lang=lang, reason_key=reason_key)
    ) is not None:
        return lifecycle_msg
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
