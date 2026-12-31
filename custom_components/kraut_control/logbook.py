"""Native Home Assistant Logbook platform for KrautControl activity events."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from types import MappingProxyType
from typing import Final, Protocol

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
    ROLE_ICONS,
    format_attribution_name,
    normalize_base_reason_key,
    resolve_activity_icon,
)
from .coercion import is_finite_number, opt_str, strict_finite_float
from .const import DOMAIN, EVENT_KRAUT_CONTROL_ACTIVITY, EVENT_KRAUT_CONTROL_COMMAND
from .engine.models import ActuatorRole
from .i18n import (
    format_number,
    format_percent,
    format_unit,
    normalize_language,
    resolve_hass_language,
    t,
    t_or,
)
from .identifiers import strip_actuator_role_prefix

__all__ = [
    "async_describe_events",
    "format_activity_message",
    "format_command_message",
]

_DEFAULT_ACTIVITY_KIND: Final = "actuator"
_DEFAULT_ICON: Final = "mdi:greenhouse"
_DETAIL_SEPARATOR: Final = " · "
_INDEFINITE_DETAIL: Final = "indefinite"
_MISSING_VALUE: Final = "—"
_SHIFT_RATE_SUFFIX: Final = " min/d"
_TANK_DETAIL_TARGETS: Final[frozenset[str]] = frozenset({"humidifier", "dehumidifier"})
_WINDOW_OPEN_REASONS: Final[frozenset[str]] = frozenset(
    {"paused_window_open", "window_open_pause", "lung_room_window_open"}
)


class _ActivityFormatter(Protocol):
    def __call__(
        self,
        data: Mapping[str, object],
        *,
        lang: str,
        reason_key: str,
    ) -> str: ...


def _resolve_language(language: object) -> str:
    """Normalize a Home Assistant language tag safely, ignoring non-string values."""
    return normalize_language(opt_str(language))


def _safe_t(lang: str, key: str, fallback: str, /, **params: object) -> str:
    """Resolve and format a localized template, returning ``fallback`` on lookup/format errors."""
    try:
        return t(lang, key, **params)
    except KeyError, ValueError, IndexError:
        return fallback


def _opt_scalar_text(value: object) -> str | None:
    """Return trimmed text for strings and finite numbers, rejecting bools/non-finites/containers."""
    if (text := opt_str(value)) is not None:
        return text
    numeric = strict_finite_float(value)
    if numeric is None:
        return None
    normalized = 0.0 if numeric == 0.0 else numeric
    return str(int(normalized)) if normalized.is_integer() else str(normalized)


def _resolve_activity_kind(data: Mapping[str, object]) -> str:
    """Return normalized activity ``kind`` with ``actuator`` as default."""
    return opt_str(data.get("kind")) or _DEFAULT_ACTIVITY_KIND


def _role_label(lang: str, role: str | None) -> str:
    if not role:
        return _safe_t(lang, "logbook.fallback_actuator", "Actuator")
    return t_or(lang, f"logbook.roles.{role}", role)


def _resolve_target_label(data: Mapping[str, object], *, lang: str) -> str:
    """Resolve localized target label from ``role``, ``target_entity_id``, or generic actuator."""
    if (role := opt_str(data.get("role"))) is not None:
        return _role_label(lang, role)
    if (target_entity_id := opt_str(data.get("target_entity_id"))) is not None:
        return strip_actuator_role_prefix(target_entity_id)
    return _role_label(lang, None)


def _reason_label(lang: str, reason_key: str) -> str:
    # Strip optional ":detail" qualifiers; translations are keyed only by the base prefix.
    base_key = reason_key.split(":", 1)[0].strip()
    if not base_key:
        return ""
    return t_or(lang, f"logbook.reasons.{base_key}", base_key.replace("_", " "))


def _phase_label(lang: str, phase_key: str | None) -> str:
    if not phase_key:
        return _MISSING_VALUE
    return t_or(lang, f"phases.{phase_key}", phase_key.replace("_", " "))


def _format_level(val: float, lang: str) -> str:
    return format_percent(val, lang, decimals=0)


def _format_numeric_actuator_action(
    subject: str,
    from_state: object,
    to_level: float,
    *,
    from_manual_hold: bool,
    lang: str,
) -> tuple[str, bool]:
    """Format numeric level transitions, avoiding duplicate manual-hold wording."""
    if (from_level := strict_finite_float(from_state)) is not None:
        return (
            f"{subject} {_format_level(from_level, lang)} → {_format_level(to_level, lang)}",
            from_manual_hold,
        )
    if from_manual_hold:
        held_label = _safe_t(lang, "logbook.templates.manually_held", "manually held")
        # Avoid repeating "after manual hold" in the trailing parenthetical.
        return f"{subject} ({held_label}) → {_format_level(to_level, lang)}", False
    return f"{subject} → {_format_level(to_level, lang)}", False


def _format_actuator_action(
    role: str | None,
    subject: str,
    data: Mapping[str, object],
    *,
    lang: str,
) -> tuple[str, bool]:
    """Format the primary actuator action clause and whether to append after-hold wording."""
    from_manual_hold = data.get("from_manual_hold") is True
    to_state = data.get("to_state")
    to_state_str = opt_str(to_state)

    if role == ActuatorRole.SHADING_COVER.value:
        action = (
            _safe_t(lang, "logbook.templates.cover_closed", "closed")
            if to_state_str == "closed"
            else _safe_t(lang, "logbook.templates.cover_opened", "opened")
        )
        return f"{subject} {action}", from_manual_hold

    if role == ActuatorRole.IRRIGATION_VALVE.value:
        action = (
            _safe_t(lang, "logbook.templates.irr_started", "started")
            if to_state_str == "on"
            else _safe_t(lang, "logbook.templates.irr_stopped", "stopped")
        )
        return f"{subject}: {action}", from_manual_hold

    if (to_level := strict_finite_float(to_state)) is not None:
        return _format_numeric_actuator_action(
            subject,
            data.get("from_state"),
            to_level,
            from_manual_hold=from_manual_hold,
            lang=lang,
        )

    action = (
        _safe_t(lang, "logbook.templates.on", "turned on")
        if to_state_str == "on"
        else _safe_t(lang, "logbook.templates.off", "turned off")
    )
    return f"{subject} {action}", from_manual_hold


def _format_actuator_message(
    data: Mapping[str, object],
    *,
    lang: str,
    reason_key: str,
    include_priority: bool = True,
) -> str:
    role = opt_str(data.get("role"))
    role_text = _role_label(lang, role)
    detail = _opt_scalar_text(data.get("detail"))
    subject = f"{role_text} {detail}" if detail else role_text
    base, annotate_after_hold = _format_actuator_action(role, subject, data, lang=lang)

    parts: list[str] = []
    if annotate_after_hold:
        parts.append(_safe_t(lang, "logbook.templates.after_manual_hold", "after manual hold"))
    if reason_text := _reason_label(lang, reason_key):
        parts.append(reason_text)
    if include_priority and (priority := opt_str(data.get("priority"))):
        parts.append(priority)
    return f"{base} ({_DETAIL_SEPARATOR.join(parts)})" if parts else base


def _format_manual_hold_message(data: Mapping[str, object], *, lang: str, reason_key: str) -> str:
    target = _resolve_target_label(data, lang=lang)
    detail = _opt_scalar_text(data.get("detail")) or _MISSING_VALUE
    return _safe_t(
        lang,
        "logbook.templates.manual_hold",
        f"{target} ({detail})",
        target=target,
        detail=detail,
    )


def _format_actuator_exclusion_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    target = _resolve_target_label(data, lang=lang)
    if reason_key == "actuator_resumed":
        return _safe_t(
            lang,
            "logbook.templates.actuator_resumed",
            f"{target} resumed",
            target=target,
        )
    detail = _opt_scalar_text(data.get("detail"))
    if detail is not None and detail != _INDEFINITE_DETAIL:
        return _safe_t(
            lang,
            "logbook.templates.actuator_excluded_timed",
            f"{target} ({detail})",
            target=target,
            detail=detail,
        )
    return _safe_t(
        lang,
        "logbook.templates.actuator_excluded_indefinite",
        f"{target} paused",
        target=target,
    )


def _format_safety_message(
    data: Mapping[str, object],
    *,
    lang: str,
    reason_key: str,
    include_priority: bool = True,
) -> str:
    reason_text = _reason_label(lang, reason_key)
    if reason_text:
        base = _safe_t(
            lang,
            "logbook.templates.safety",
            f"Safety alert: {reason_text}",
            reason=reason_text,
        )
    else:
        base = _safe_t(lang, "logbook.templates.safety", "Safety alert", reason="").rstrip(": ")
    if (detail := _opt_scalar_text(data.get("detail"))) is not None:
        base = f"{base} — {detail}"
    priority = opt_str(data.get("priority")) if include_priority else None
    return f"{base} ({priority})" if priority else base


def _format_fire_shutdown_acknowledged_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    return _safe_t(
        lang,
        "logbook.templates.fire_shutdown_acknowledged",
        "Fire shutdown manually acknowledged",
    )


def _format_action_hint_message(data: Mapping[str, object], *, lang: str, reason_key: str) -> str:
    detail_target = opt_str(data.get("detail"))
    if reason_key:
        title_key = f"action_hints.{reason_key}_title"
        # Match coordinator/formatting.py: specialize tank copy when a single appliance is named.
        if reason_key == "refill_or_empty_appliance" and detail_target in _TANK_DETAIL_TARGETS:
            title_key = f"action_hints.refill_or_empty_{detail_target}_title"
        hint_title = t_or(lang, title_key, reason_key.replace("_", " "))
    else:
        hint_title = _MISSING_VALUE
    return _safe_t(lang, "logbook.templates.action_hint", hint_title, hint=hint_title)


def _format_shift_rate_detail(raw_detail: str, lang: str) -> str:
    """Localize canonical ``'<N> min/d'`` shift rate details for the Logbook."""
    stripped = raw_detail.strip()
    if (
        stripped.endswith(_SHIFT_RATE_SUFFIX)
        and (num_part := stripped[: -len(_SHIFT_RATE_SUFFIX)].strip()).isascii()
        and num_part.isdigit()
    ):
        try:
            num_val = int(num_part)
        except ValueError:
            return raw_detail
        # Guard format_unit against huge ints that overflow IEEE-754 float conversion.
        if is_finite_number(num_val):
            return format_unit(num_val, "min/d", lang, decimals=0)
    return raw_detail


def _format_lights_on_shift_started_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    from_state = _opt_scalar_text(data.get("from_state")) or _MISSING_VALUE
    to_state = _opt_scalar_text(data.get("to_state")) or _MISSING_VALUE
    raw_detail = _opt_scalar_text(data.get("detail"))
    detail = _format_shift_rate_detail(raw_detail, lang) if raw_detail else _MISSING_VALUE
    return _safe_t(
        lang,
        "logbook.templates.lights_on_shift_started",
        f"{from_state} → {to_state} ({detail})",
        from_state=from_state,
        to_state=to_state,
        detail=detail,
    )


def _format_lights_on_shift_completed_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    to_state = _opt_scalar_text(data.get("to_state")) or _MISSING_VALUE
    return _safe_t(
        lang,
        "logbook.templates.lights_on_shift_completed",
        to_state,
        to_state=to_state,
    )


def _format_lights_on_shift_cancelled_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    from_state = _opt_scalar_text(data.get("from_state")) or _MISSING_VALUE
    to_state = _opt_scalar_text(data.get("to_state")) or _MISSING_VALUE
    return _safe_t(
        lang,
        "logbook.templates.lights_on_shift_cancelled",
        f"{to_state} ({from_state})",
        from_state=from_state,
        to_state=to_state,
    )


def _format_phase_change_message(data: Mapping[str, object], *, lang: str, reason_key: str) -> str:
    from_label = _phase_label(lang, opt_str(data.get("from_state")))
    to_label = _phase_label(lang, opt_str(data.get("to_state")))
    return _safe_t(
        lang,
        "logbook.templates.phase_change",
        f"{from_label} → {to_label}",
        from_state=from_label,
        to_state=to_label,
    )


def _format_maintenance_message(data: Mapping[str, object], *, lang: str, reason_key: str) -> str:
    base_reason = normalize_base_reason_key(reason_key)
    if base_reason in _WINDOW_OPEN_REASONS:
        window_title = _reason_label(lang, "lung_room_window_open")
        if base_reason == "lung_room_window_open":
            return window_title
        pause_text = _reason_label(lang, base_reason)
        return f"{window_title}{_DETAIL_SEPARATOR}{pause_text}"
    detail = _opt_scalar_text(data.get("detail")) or _MISSING_VALUE
    return _safe_t(
        lang,
        "logbook.templates.maintenance",
        f"Maintenance pause ({detail})",
        detail=detail,
    )


def _format_resume_autopilot_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    return _safe_t(lang, "logbook.templates.resume_autopilot", "Autopilot resumed")


def _format_run_started_message(data: Mapping[str, object], *, lang: str, reason_key: str) -> str:
    to_label = _phase_label(lang, opt_str(data.get("to_state")))
    return _safe_t(
        lang,
        "logbook.templates.run_started",
        f"Run started ({to_label})",
        to_state=to_label,
    )


def _format_run_finished_message(data: Mapping[str, object], *, lang: str, reason_key: str) -> str:
    to_label = _phase_label(lang, opt_str(data.get("to_state")))
    return _safe_t(
        lang,
        "logbook.templates.run_finished",
        f"Run finished → {to_label}",
        to_state=to_label,
    )


def _format_carbon_filter_detail(raw_detail: object, lang: str) -> str:
    """Format filter reset hours, rejecting non-finite, bool, and overflow values."""
    numeric = strict_finite_float(raw_detail)
    if numeric is not None:
        return format_number(numeric, lang, decimals=0 if numeric.is_integer() else 1)
    text = opt_str(raw_detail)
    if text is None:
        return "0"
    try:
        parsed = float(text)
    except ValueError:
        return text
    if not math.isfinite(parsed):
        return "0"
    decimals = 1 if ("." in text or not parsed.is_integer()) else 0
    return format_number(parsed, lang, decimals=decimals)


def _format_carbon_filter_replaced_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    detail_fmt = _format_carbon_filter_detail(data.get("detail"), lang)
    return _safe_t(
        lang,
        "logbook.templates.carbon_filter_replaced",
        f"Carbon filter replaced ({detail_fmt})",
        detail=detail_fmt,
    )


def _format_setup_recommendations_reset_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    return _safe_t(
        lang,
        "logbook.templates.setup_recommendations_reset",
        "Setup advisor observation counters reset",
    )


def _format_journal_entry_message(data: Mapping[str, object], *, lang: str, reason_key: str) -> str:
    category = (
        t_or(lang, f"backend_widgets.journal.cat_{reason_key}", reason_key.replace("_", " "))
        if reason_key
        else t_or(lang, "backend_widgets.journal.cat_note", "Note")
    )
    detail = _opt_scalar_text(data.get("detail"))
    if detail is None:
        return _safe_t(
            lang,
            "logbook.templates.journal_entry_no_detail",
            f"Journal ({category})",
            category=category,
        )
    return _safe_t(
        lang,
        "logbook.templates.journal_entry",
        f"Journal ({category}): {detail}",
        category=category,
        detail=detail,
    )


def _format_sensor_calibration_message(
    data: Mapping[str, object], *, lang: str, reason_key: str
) -> str:
    detail = _opt_scalar_text(data.get("detail"))
    target = _opt_scalar_text(data.get("target_entity_id")) or _MISSING_VALUE
    if reason_key == "sensor_calibration_cleared":
        subject = detail or target
        return _safe_t(
            lang,
            "logbook.templates.sensor_calibration_cleared",
            f"Sensor calibration cleared: {subject}",
            detail=subject,
        )
    if detail is not None:
        return _safe_t(
            lang,
            "logbook.templates.sensor_calibration_updated",
            f"Sensor calibration updated: {detail}",
            detail=detail,
        )
    to_state = _opt_scalar_text(data.get("to_state"))
    fallback_detail = f"{target} ({to_state})" if to_state is not None else target
    return _safe_t(
        lang,
        "logbook.templates.sensor_calibration_updated",
        f"Sensor calibration updated: {fallback_detail}",
        detail=fallback_detail,
    )


_ACTIVITY_FORMATTERS: Final[Mapping[str, _ActivityFormatter]] = MappingProxyType(
    {
        "actuator": _format_actuator_message,
        "manual_hold": _format_manual_hold_message,
        "actuator_exclusion": _format_actuator_exclusion_message,
        "safety": _format_safety_message,
        "fire_shutdown_acknowledged": _format_fire_shutdown_acknowledged_message,
        "phase_change": _format_phase_change_message,
        "maintenance": _format_maintenance_message,
        "resume_autopilot": _format_resume_autopilot_message,
        "run_started": _format_run_started_message,
        "run_finished": _format_run_finished_message,
        "carbon_filter_replaced": _format_carbon_filter_replaced_message,
        "setup_recommendations_reset": _format_setup_recommendations_reset_message,
        "journal_entry": _format_journal_entry_message,
        "action_hint": _format_action_hint_message,
        "lights_on_shift_started": _format_lights_on_shift_started_message,
        "lights_on_shift_completed": _format_lights_on_shift_completed_message,
        "lights_on_shift_cancelled": _format_lights_on_shift_cancelled_message,
        "sensor_calibration": _format_sensor_calibration_message,
    }
)


def format_activity_message(
    data: Mapping[str, object],
    *,
    language: str | None,
    include_priority: bool = True,
) -> str:
    """Format a ``kraut_control_activity`` payload into a localized human-readable sentence."""
    lang = _resolve_language(language)
    kind = _resolve_activity_kind(data)
    reason_key = opt_str(data.get("reason_key")) or ""

    if kind == "actuator":
        return _format_actuator_message(
            data,
            lang=lang,
            reason_key=reason_key,
            include_priority=include_priority,
        )
    if kind == "safety":
        return _format_safety_message(
            data,
            lang=lang,
            reason_key=reason_key,
            include_priority=include_priority,
        )
    if (formatter := _ACTIVITY_FORMATTERS.get(kind)) is not None:
        return formatter(data, lang=lang, reason_key=reason_key)
    return _reason_label(lang, reason_key) or _reason_label(lang, kind) or kind


def format_command_message(data: Mapping[str, object], *, language: str | None) -> str:
    """Format a lightweight ``kraut_control_command`` payload for the global Logbook."""
    lang = _resolve_language(language)
    role = opt_str(data.get("role"))
    detail = _opt_scalar_text(data.get("detail"))
    reason_key = opt_str(data.get("reason_key")) or ""
    reason_text = _reason_label(lang, reason_key)

    if role is not None:
        role_text = _role_label(lang, role)
        subject = f"{role_text} {detail}" if detail else role_text
        if reason_text:
            return _safe_t(
                lang,
                "logbook.templates.command_adjusted_reason",
                f"{subject} ({reason_text})",
                subject=subject,
                reason=reason_text,
            )
        return _safe_t(
            lang,
            "logbook.templates.command_adjusted",
            f"{subject} adjusted",
            subject=subject,
        )
    if reason_text:
        return reason_text
    return _safe_t(lang, "logbook.templates.command_sent", "command sent")


def _event_payload(event: LazyEventPartialState) -> Mapping[str, object]:
    """Return event data as a mapping, falling back safely on corrupt Recorder payloads."""
    raw: object = getattr(event, "data", None)
    return raw if isinstance(raw, Mapping) else {}


def _activity_icon(kind: str, role: str | None, *, reason_key: str | None = None) -> str:
    """Resolve the MDI icon for an activity event."""
    return resolve_activity_icon(kind, role, reason_key=reason_key)


@callback
def async_describe_events(
    hass: HomeAssistant,
    async_describe_event: Callable[
        [str, str, Callable[[LazyEventPartialState], dict[str, object]]], None
    ],
) -> None:
    """Describe KrautControl activity & command events for the Home Assistant Logbook."""

    @callback
    def async_describe_activity_event(event: LazyEventPartialState) -> dict[str, object]:
        """Convert a ``kraut_control_activity`` event into a Logbook row."""
        data = _event_payload(event)
        lang = resolve_hass_language(hass)
        kind = _resolve_activity_kind(data)
        role = opt_str(data.get("role"))
        reason_key = opt_str(data.get("reason_key"))
        described: dict[str, object] = {
            LOGBOOK_ENTRY_NAME: format_attribution_name(
                opt_str(data.get(ATTR_NAME)),
                manual=data.get("manual") is True,
                language=lang,
            ),
            LOGBOOK_ENTRY_MESSAGE: format_activity_message(
                data,
                language=lang,
            ),
            LOGBOOK_ENTRY_ICON: _activity_icon(kind, role, reason_key=reason_key),
            LOGBOOK_ENTRY_CONTEXT_ID: event.context_id,
        }
        if (entity_id := opt_str(data.get(ATTR_ENTITY_ID))) is not None:
            described[LOGBOOK_ENTRY_ENTITY_ID] = entity_id
        return described

    @callback
    def async_describe_command_event(event: LazyEventPartialState) -> dict[str, object]:
        """Convert a ``kraut_control_command`` event into a Logbook attribution entry."""
        data = _event_payload(event)
        lang = resolve_hass_language(hass)
        role = opt_str(data.get("role"))
        return {
            LOGBOOK_ENTRY_NAME: format_attribution_name(
                opt_str(data.get(ATTR_NAME)),
                manual=data.get("manual") is True,
                language=lang,
            ),
            LOGBOOK_ENTRY_MESSAGE: format_command_message(data, language=lang),
            LOGBOOK_ENTRY_ICON: ROLE_ICONS.get(role, _DEFAULT_ICON)
            if role is not None
            else _DEFAULT_ICON,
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
