"""Domain-aware localized formatters shared across entities and frontend widgets."""

from __future__ import annotations

from typing import Any

from ..engine.models import ActionHint
from ..i18n import format_number, t


def format_mold_alert_detail(
    *,
    lang: str,
    rh_pct: float,
    max_rh_pct: float,
    condensation_risk: bool,
    dew_point_spread_c: float,
    min_dew_point_spread_c: float,
) -> str:
    """Format localized RH ceiling / dew-point spread detail shared by sensors and overview."""
    parts: list[str] = []
    if rh_pct > max_rh_pct:
        parts.append(
            t(
                lang,
                "backend_widgets.status.alert_detail_rh_ceiling",
                rh=format_number(rh_pct, lang, decimals=1),
                max=format_number(max_rh_pct, lang),
            )
        )
    if condensation_risk:
        parts.append(
            t(
                lang,
                "backend_widgets.status.alert_detail_dew_spread",
                spread=format_number(dew_point_spread_c, lang, decimals=1),
                min=format_number(min_dew_point_spread_c, lang, decimals=1),
            )
        )
    return " · ".join(parts)


def format_action_hint(hint: ActionHint, *, lang: str) -> dict[str, Any]:
    """Format an engine ``ActionHint`` into a localized UI/attribute dict."""
    code: str = hint.code
    title_key = f"action_hints.{code}_title"
    detail_key = f"action_hints.{code}_detail"

    # Specialize tank role title/detail when only one appliance tank is empty/full.
    if code == "refill_or_empty_appliance" and hint.detail_target in ("humidifier", "dehumidifier"):
        title_key = f"action_hints.refill_or_empty_{hint.detail_target}_title"
        detail_key = f"action_hints.refill_or_empty_{hint.detail_target}_detail"
    elif code in ("open_window_cool", "open_window_dry") and not hint.window_contact_known:
        detail_key = f"action_hints.{code}_detail_if_closed"

    title = t(lang, title_key)
    if code == "water_manually" and hint.detail_target:
        detail = t(lang, "action_hints.water_manually_detail_zones", zones=hint.detail_target)
    else:
        detail = t(lang, detail_key)

    expected_benefit: str | None = None
    if hint.expected_benefit_key and hint.expected_delta is not None:
        decimals = 0 if hint.expected_benefit_key == "filter_wear_pct" else 1
        delta_str = format_number(float(hint.expected_delta), lang, decimals=decimals)
        expected_benefit = t(
            lang, f"action_hints.benefit_{hint.expected_benefit_key}", delta=delta_str
        )

    full_detail = f"{detail} · {expected_benefit}" if expected_benefit else detail
    payload: dict[str, Any] = {
        "code": code,
        "severity": hint.severity,
        "target_zone": hint.target_zone.value,
        "title": title,
        "detail": full_detail,
    }
    if expected_benefit is not None:
        payload["expected_benefit"] = expected_benefit
    if hint.since_utc is not None:
        payload["since"] = hint.since_utc.isoformat()
    return payload
