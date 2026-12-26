"""Domain-aware localized formatters shared across entities and frontend widgets."""

from __future__ import annotations

from typing import Final, NotRequired, TypedDict

from ..coercion import ensure_utc, opt_str, strict_finite_float
from ..engine.models import ActionHint, ActionHintSeverity
from ..i18n import format_number, normalize_language, t, t_or

__all__ = [
    "FormattedActionHint",
    "format_action_hint",
    "format_mold_alert_detail",
]

_DETAIL_SEPARATOR: Final = " · "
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

    return _DETAIL_SEPARATOR.join(parts)


def format_action_hint(hint: ActionHint, *, lang: str | None) -> FormattedActionHint:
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
    if code == "water_manually" and detail_target is not None:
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
