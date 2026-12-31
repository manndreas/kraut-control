"""Domain-aware localized formatters shared across entities and frontend widgets."""

from __future__ import annotations

import re
from typing import Final, NotRequired, TypedDict

from ..coercion import ensure_utc, opt_float, opt_str, strict_finite_float
from ..engine.models import (
    ActionHint,
    ActionHintSeverity,
    ControllerStatus,
    HeatWaveAdvisory,
)
from ..i18n import format_number, format_percent, format_unit, normalize_language, t, t_or

__all__ = [
    "FormattedActionHint",
    "format_action_hint",
    "format_advisor_recommendation",
    "format_heat_wave_recommendations",
    "format_heat_wave_summary",
    "format_mold_alert_detail",
    "serialize_heat_wave_advisory",
]

_DETAIL_SEPARATOR: Final = " · "
_MOLD_GUARD_RELEASE_HYSTERESIS_RH_PCT: Final = 1.5
_ADVISOR_HEADER_RE: Final = re.compile(r"\A([a-z0-9_]+)\s+\(([^()]+)\)(?:\s+·\s+(.+))?\Z")
_ADVISOR_CMD_RE: Final = re.compile(r"\A([a-z0-9_]+)=(.+)\Z")
_VALID_CONTROLLER_STATUSES: Final[frozenset[str]] = frozenset(s.value for s in ControllerStatus)
_TANK_DETAIL_TARGETS: Final[frozenset[str]] = frozenset({"humidifier", "dehumidifier"})
_WINDOW_CONTACT_HINT_CODES: Final[frozenset[str]] = frozenset(
    {"open_window_cool", "open_window_dry"}
)
_INTEGER_BENEFIT_KEYS: Final[frozenset[str]] = frozenset({"filter_wear_pct"})


class FormattedActionHint(TypedDict):
    """Localized UI and entity-attribute representation of an engine ``ActionHint``."""

    code: str
    severity: ActionHintSeverity
    target_zone: str
    title: str
    detail: str
    expected_benefit: NotRequired[str]
    since: NotRequired[str]


def _format_template(lang: str, key: str, /, **params: object) -> str | None:
    """Resolve and format a localized template, returning ``None`` on missing or invalid keys."""
    try:
        return t(lang, key, **params)
    except KeyError, ValueError, IndexError:
        return None


def _format_expected_benefit(hint: ActionHint, *, lang: str) -> str | None:
    """Format an optional localized benefit suffix for ``hint``, or ``None`` if unavailable."""
    benefit_key = opt_str(hint.expected_benefit_key)
    delta = strict_finite_float(hint.expected_delta)
    if benefit_key is None or delta is None:
        return None
    decimals = 0 if benefit_key in _INTEGER_BENEFIT_KEYS else 1
    # Omit non-positive or rounds-to-zero deltas so benefit copy never claims "0 °C cooler".
    if not (delta > 0.0 and round(delta, decimals) > 0.0):
        return None
    delta_str = format_number(delta, lang, decimals=decimals)
    return _format_template(lang, f"action_hints.benefit_{benefit_key}", delta=delta_str)


def format_mold_alert_detail(
    *,
    lang: str | None,
    rh_pct: float,
    max_rh_pct: float,
    condensation_risk: bool,
    dew_point_spread_c: float,
    min_dew_point_spread_c: float,
    latched: bool = False,
) -> str:
    """Format localized RH ceiling / dew-point spread detail shared by sensors and overview."""
    resolved_lang = normalize_language(lang)
    parts: list[str] = []

    rh_val = strict_finite_float(rh_pct)
    max_rh_val = strict_finite_float(max_rh_pct)
    if (
        rh_val is not None
        and max_rh_val is not None
        and rh_val > max_rh_val
        and (
            rh_detail := _format_template(
                resolved_lang,
                "backend_widgets.status.alert_detail_rh_ceiling",
                rh=format_number(rh_val, resolved_lang, decimals=1),
                max=format_number(max_rh_val, resolved_lang),
            )
        )
    ):
        parts.append(rh_detail)

    if condensation_risk:
        spread_val = strict_finite_float(dew_point_spread_c)
        min_spread_val = strict_finite_float(min_dew_point_spread_c)
        if (
            spread_val is not None
            and min_spread_val is not None
            and (
                dew_detail := _format_template(
                    resolved_lang,
                    "backend_widgets.status.alert_detail_dew_spread",
                    spread=format_number(spread_val, resolved_lang, decimals=1),
                    min=format_number(min_spread_val, resolved_lang, decimals=1),
                )
            )
        ):
            parts.append(dew_detail)

    if (
        latched
        and not parts
        and rh_val is not None
        and max_rh_val is not None
        and (
            clearing_detail := _format_template(
                resolved_lang,
                "backend_widgets.status.alert_detail_mold_guard_clearing",
                rh=format_number(rh_val, resolved_lang, decimals=1),
                release=format_number(
                    max(0.0, max_rh_val - _MOLD_GUARD_RELEASE_HYSTERESIS_RH_PCT),
                    resolved_lang,
                    decimals=1,
                ),
            )
        )
    ):
        parts.append(clearing_detail)

    return _DETAIL_SEPARATOR.join(parts)


def serialize_heat_wave_advisory(advisory: HeatWaveAdvisory) -> dict[str, object]:
    """Serialize a ``HeatWaveAdvisory`` into a clean JSON-safe dictionary."""
    return {
        "severity": advisory.severity,
        "start_date": advisory.start_date.isoformat(),
        "end_date": advisory.end_date.isoformat(),
        "peak_date": advisory.peak_date.isoformat(),
        "peak_temp_c": round(advisory.peak_temp_c, 1) + 0.0,
        "threshold_c": round(advisory.threshold_c, 1) + 0.0,
        "excess_c": round(advisory.excess_c, 1) + 0.0,
        "hot_days_count": advisory.hot_days_count,
        "days_until_start": advisory.days_until_start,
        "cooling_limited": advisory.cooling_limited,
        "recommendations": list(advisory.recommendations),
        "suggested_lights_on_time": (
            advisory.suggested_lights_on_time.strftime("%H:%M")
            if advisory.suggested_lights_on_time is not None
            else None
        ),
        "source_entity_id": advisory.source_entity_id,
    }


def format_heat_wave_recommendations(
    advisory: HeatWaveAdvisory,
    *,
    lang: str | None,
) -> str | None:
    """Format localized heat-wave action recommendations, or ``None`` when empty."""
    if not advisory.recommendations:
        return None
    resolved_lang = normalize_language(lang)
    items: list[str] = []
    for rec in advisory.recommendations:
        if rec == "shift_lights_to_night" and advisory.suggested_lights_on_time is not None:
            rendered = _format_template(
                resolved_lang,
                "heat_wave.rec_shift_lights_to_night_with_time",
                time=advisory.suggested_lights_on_time.strftime("%H:%M"),
            )
        else:
            rendered = _format_template(resolved_lang, f"heat_wave.rec_{rec}")
        items.append(rendered or rec.replace("_", " "))
    joined = ", ".join(items)
    return _format_template(resolved_lang, "heat_wave.recommendations_clause", items=joined) or (
        joined
    )


def format_heat_wave_summary(
    advisory: HeatWaveAdvisory,
    *,
    lang: str | None,
) -> str:
    """Format a localized human-readable heat-wave advisory summary."""
    resolved_lang = normalize_language(lang)
    if advisory.days_until_start <= 0:
        timing = t_or(resolved_lang, "heat_wave.timing_today", "starting today")
    elif advisory.days_until_start == 1:
        timing = t_or(resolved_lang, "heat_wave.timing_tomorrow", "starting tomorrow")
    else:
        timing = (
            _format_template(
                resolved_lang,
                "heat_wave.timing_in_days",
                days=advisory.days_until_start,
            )
            or f"in {advisory.days_until_start} days"
        )

    peak_str = format_number(advisory.peak_temp_c, resolved_lang, decimals=1)
    threshold_str = format_number(advisory.threshold_c, resolved_lang, decimals=1)
    if advisory.hot_days_count <= 1:
        headline = (
            _format_template(
                resolved_lang,
                "heat_wave.summary_single_day",
                peak=peak_str,
                timing=timing,
                threshold=threshold_str,
            )
            or f"Peak {peak_str} °C {timing}"
        )
    else:
        headline = (
            _format_template(
                resolved_lang,
                "heat_wave.summary_multi_day",
                days=advisory.hot_days_count,
                peak=peak_str,
                timing=timing,
                threshold=threshold_str,
            )
            or f"{advisory.hot_days_count} hot days up to {peak_str} °C {timing}"
        )

    lead_parts = [headline]
    if advisory.cooling_limited:
        lead_parts.append(
            t_or(resolved_lang, "heat_wave.cooling_limited_note", "cooling capacity limited")
        )
    lead = _DETAIL_SEPARATOR.join(lead_parts)
    if recs_clause := format_heat_wave_recommendations(advisory, lang=resolved_lang):
        return f"{lead}\n{recs_clause}"
    return lead


def format_action_hint(
    hint: ActionHint,
    *,
    lang: str | None,
    heat_wave: HeatWaveAdvisory | None = None,
) -> FormattedActionHint:
    """Format an engine ``ActionHint`` into a localized UI/attribute dict."""
    resolved_lang = normalize_language(lang)
    code = opt_str(hint.code) or ""
    detail_target = opt_str(hint.detail_target)

    title_key = f"action_hints.{code}_title"
    detail_key = f"action_hints.{code}_detail"

    # Specialize tank role title/detail when only one appliance tank is empty/full.
    if code == "refill_or_empty_appliance" and detail_target in _TANK_DETAIL_TARGETS:
        title_key = f"action_hints.refill_or_empty_{detail_target}_title"
        detail_key = f"action_hints.refill_or_empty_{detail_target}_detail"
    elif code in _WINDOW_CONTACT_HINT_CODES and not hint.window_contact_known:
        detail_key = f"action_hints.{code}_detail_if_closed"

    title = t_or(resolved_lang, title_key, code.replace("_", " "))
    if code == "prepare_heat_wave" and heat_wave is not None:
        detail = format_heat_wave_summary(heat_wave, lang=resolved_lang)
    elif code == "water_manually" and detail_target is not None:
        detail = _format_template(
            resolved_lang,
            "action_hints.water_manually_detail_zones",
            zones=detail_target,
        ) or t_or(resolved_lang, detail_key, "")
    else:
        detail = t_or(resolved_lang, detail_key, "")

    expected_benefit = _format_expected_benefit(hint, lang=resolved_lang)
    full_detail = _DETAIL_SEPARATOR.join(part for part in (detail, expected_benefit) if part)
    payload: FormattedActionHint = {
        "code": code,
        "severity": hint.severity,
        "target_zone": hint.target_zone.value,
        "title": title,
        "detail": full_detail,
    }
    if expected_benefit:
        payload["expected_benefit"] = expected_benefit
    if hint.since_utc is not None:
        payload["since"] = ensure_utc(hint.since_utc).isoformat()
    return payload


def _format_advisor_command_value(raw_val: str, *, lang: str) -> str:
    """Localize one actuator value token emitted by ``format_advisor_summary``."""
    token = raw_val.strip()
    if token == "ON":
        return t_or(lang, "backend_widgets.actuators.state_on", "On")
    if token == "OFF":
        return t_or(lang, "backend_widgets.actuators.state_off", "Off")
    if token.endswith("%") and (pct := opt_float(token[:-1].strip())) is not None:
        return format_percent(pct, lang, decimals=0)
    if token.endswith("°C") and (temp := opt_float(token[:-2].strip())) is not None:
        return format_unit(temp, "°C", lang, decimals=1)
    return token


def _format_advisor_command(token: str, *, lang: str) -> str:
    """Localize one ``role=value`` segment in a structured advisor summary."""
    cleaned = token.strip()
    match = _ADVISOR_CMD_RE.match(cleaned)
    if match is None:
        return cleaned
    role_key, raw_val = match.group(1), match.group(2)
    role_label = t_or(lang, f"logbook.roles.{role_key}", role_key.replace("_", " "))
    val_label = _format_advisor_command_value(raw_val, lang=lang)
    return f"{role_label}: {val_label}"


def format_advisor_recommendation(
    raw_summary: str | None,
    *,
    lang: str | None,
) -> str | None:
    """Localize a structured engine advisor summary while passing custom strings through."""
    cleaned = opt_str(raw_summary)
    if cleaned is None:
        return None
    match = _ADVISOR_HEADER_RE.match(cleaned)
    if match is None or (status_key := match.group(1)) not in _VALID_CONTROLLER_STATUSES:
        return cleaned
    resolved_lang = normalize_language(lang)
    status_label = t_or(resolved_lang, f"status_card.state_{status_key}", status_key)
    base_reason = match.group(2).split(":", 1)[0].strip()
    reason_label = (
        t_or(resolved_lang, f"logbook.reasons.{base_reason}", base_reason.replace("_", " "))
        if base_reason
        else ""
    )
    header = (
        f"{status_label} ({reason_label})"
        if reason_label and reason_label.casefold() != status_label.casefold()
        else status_label
    )
    raw_cmds = opt_str(match.group(3))
    if raw_cmds is None:
        return header
    formatted_cmds = [
        _format_advisor_command(part, lang=resolved_lang)
        for part in raw_cmds.split(",")
        if part.strip()
    ]
    return f"{header}{_DETAIL_SEPARATOR}{', '.join(formatted_cmds)}" if formatted_cmds else header
