"""Unit tests for domain-aware localized coordinator formatters."""

from __future__ import annotations

import string
from datetime import UTC, datetime, timedelta, timezone
from typing import Any, cast

import pytest

from custom_components.kraut_control.coordinator import formatting
from custom_components.kraut_control.coordinator.formatting import (
    FormattedActionHint,
    format_action_hint,
    format_mold_alert_detail,
)
from custom_components.kraut_control.engine.action_hints import ACTION_HINT_CODES
from custom_components.kraut_control.engine.models import (
    ActionHint,
    ActionHintCode,
    ZoneKind,
)
from custom_components.kraut_control.i18n import available_locales, t_section


def _extract_placeholders(template: str) -> set[str]:
    """Return all named replacement field names inside a ``str.format`` template."""
    return {
        field_name
        for _, field_name, _, _ in string.Formatter().parse(template)
        if field_name is not None
    }


def test_module_exports_public_api() -> None:
    """Verify explicit ``__all__`` exposes the public formatting helpers and return schema."""
    assert set(formatting.__all__) == {
        "FormattedActionHint",
        "format_action_hint",
        "format_advisor_recommendation",
        "format_heat_wave_recommendations",
        "format_heat_wave_summary",
        "format_mold_alert_detail",
        "serialize_heat_wave_advisory",
    }
    assert FormattedActionHint is formatting.FormattedActionHint


def test_locale_catalog_keys_and_placeholders_match_formatters() -> None:
    """Verify every template key and placeholder used by ``coordinator.formatting`` exists."""
    expected_benefit_keys = (
        "outdoor_temp_delta_c",
        "outdoor_ah_delta_g_m3",
        "room_temp_delta_c",
        "room_ah_delta_g_m3",
        "filter_wear_pct",
        "vwc_deficit_pct",
    )

    for locale in available_locales():
        status_strings = t_section(locale, "backend_widgets.status")
        assert _extract_placeholders(status_strings["alert_detail_rh_ceiling"]) == {"rh", "max"}
        assert _extract_placeholders(status_strings["alert_detail_dew_spread"]) == {
            "spread",
            "min",
        }

        hint_strings = t_section(locale, "action_hints")
        for code in ACTION_HINT_CODES:
            assert _extract_placeholders(hint_strings[f"{code}_title"]) == set()
            assert _extract_placeholders(hint_strings[f"{code}_detail"]) == set()
        for role in ("humidifier", "dehumidifier"):
            assert _extract_placeholders(hint_strings[f"refill_or_empty_{role}_title"]) == set()
            assert _extract_placeholders(hint_strings[f"refill_or_empty_{role}_detail"]) == set()
        for code in ("open_window_cool", "open_window_dry"):
            assert _extract_placeholders(hint_strings[f"{code}_detail_if_closed"]) == set()
        assert _extract_placeholders(hint_strings["water_manually_detail_zones"]) == {"zones"}
        for benefit_key in expected_benefit_keys:
            assert _extract_placeholders(hint_strings[f"benefit_{benefit_key}"]) == {"delta"}


def test_mold_alert_detail_locales_and_combinations() -> None:
    """Verify EN/DE mold detail formatting for RH ceiling, dew-point spread, both, or neither."""
    # RH ceiling only (whole max omits decimals; fractional max keeps 1 decimal)
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=56.2,
            max_rh_pct=52.0,
            condensation_risk=False,
            dew_point_spread_c=5.0,
            min_dew_point_spread_c=2.5,
        )
        == "56.2% RH > max 52%"
    )
    assert (
        format_mold_alert_detail(
            lang="de",
            rh_pct=56.2,
            max_rh_pct=52.5,
            condensation_risk=False,
            dew_point_spread_c=5.0,
            min_dew_point_spread_c=2.5,
        )
        == "56,2\u00a0% rF > max.\u00a052,5\u00a0%"
    )

    # Condensation risk only (including negative spread with typographic minus U+2212)
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=48.0,
            max_rh_pct=52.0,
            condensation_risk=True,
            dew_point_spread_c=1.8,
            min_dew_point_spread_c=2.5,
        )
        == "Dew-point spread 1.8 °C < 2.5 °C"
    )
    assert (
        format_mold_alert_detail(
            lang="de",
            rh_pct=48.0,
            max_rh_pct=52.0,
            condensation_risk=True,
            dew_point_spread_c=-0.5,
            min_dew_point_spread_c=2.5,
        )
        == "Taupunktabstand −0,5\u00a0°C < 2,5\u00a0°C"
    )

    # Combined RH ceiling + dew-point spread
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=56.2,
            max_rh_pct=52.0,
            condensation_risk=True,
            dew_point_spread_c=1.8,
            min_dew_point_spread_c=2.5,
        )
        == "56.2% RH > max 52% · Dew-point spread 1.8 °C < 2.5 °C"
    )
    assert (
        format_mold_alert_detail(
            lang="de",
            rh_pct=56.2,
            max_rh_pct=52.0,
            condensation_risk=True,
            dew_point_spread_c=1.8,
            min_dew_point_spread_c=2.5,
        )
        == "56,2\u00a0% rF > max.\u00a052\u00a0% · Taupunktabstand 1,8\u00a0°C < 2,5\u00a0°C"
    )

    # Neither condition active (including exact ceiling equality)
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=52.0,
            max_rh_pct=52.0,
            condensation_risk=False,
            dew_point_spread_c=4.0,
            min_dew_point_spread_c=2.5,
        )
        == ""
    )


def test_mold_alert_detail_negative_zero_and_language_normalization() -> None:
    """Verify ``-0.0`` normalization and regional/missing language tag handling."""
    assert (
        format_mold_alert_detail(
            lang="de-AT",
            rh_pct=55.0,
            max_rh_pct=-0.0,
            condensation_risk=True,
            dew_point_spread_c=-0.0,
            min_dew_point_spread_c=2.5,
        )
        == "55,0\u00a0% rF > max.\u00a00\u00a0% · Taupunktabstand 0,0\u00a0°C < 2,5\u00a0°C"
    )
    assert (
        format_mold_alert_detail(
            lang="DE_CH",
            rh_pct=45.0,
            max_rh_pct=52.0,
            condensation_risk=True,
            dew_point_spread_c=-0.04,
            min_dew_point_spread_c=-0.0,
        )
        == "Taupunktabstand 0,0\u00a0°C < 0,0\u00a0°C"
    )
    for fallback_lang in (None, "", "   ", "fr", "en-GB"):
        assert (
            format_mold_alert_detail(
                lang=fallback_lang,
                rh_pct=60.0,
                max_rh_pct=55.0,
                condensation_risk=False,
                dew_point_spread_c=5.0,
                min_dew_point_spread_c=2.5,
            )
            == "60.0% RH > max 55%"
        )


@pytest.mark.parametrize(
    "bad_num",
    [
        float("nan"),
        float("inf"),
        float("-inf"),
        True,
        False,
        10**400,
        -(10**400),
        cast(Any, None),
        cast(Any, "60.0"),
    ],
)
def test_mold_alert_detail_ignores_non_finite_bool_and_overflow_params(bad_num: Any) -> None:
    """Non-finite, bool, missing, and overflow inputs are ignored without crashing."""
    # Invalid rh_pct skips RH clause while keeping a valid condensation clause
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=bad_num,
            max_rh_pct=50.0,
            condensation_risk=True,
            dew_point_spread_c=1.2,
            min_dew_point_spread_c=2.5,
        )
        == "Dew-point spread 1.2 °C < 2.5 °C"
    )
    # Invalid max_rh_pct skips RH clause cleanly
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=60.0,
            max_rh_pct=bad_num,
            condensation_risk=False,
            dew_point_spread_c=4.0,
            min_dew_point_spread_c=2.5,
        )
        == ""
    )
    # Invalid dew_point_spread_c skips dew clause while keeping a valid RH clause
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=60.0,
            max_rh_pct=50.0,
            condensation_risk=True,
            dew_point_spread_c=bad_num,
            min_dew_point_spread_c=2.5,
        )
        == "60.0% RH > max 50%"
    )
    # Invalid min_dew_point_spread_c skips dew clause cleanly
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=45.0,
            max_rh_pct=50.0,
            condensation_risk=True,
            dew_point_spread_c=1.2,
            min_dew_point_spread_c=bad_num,
        )
        == ""
    )


@pytest.mark.parametrize("exc", [KeyError("missing"), ValueError("bad spec"), IndexError("pos")])
def test_mold_alert_detail_survives_template_errors(
    monkeypatch: pytest.MonkeyPatch,
    exc: Exception,
) -> None:
    """Missing or malformed i18n templates degrade gracefully to an empty string."""

    def _broken_t(*_args: object, **_kwargs: object) -> str:
        raise exc

    monkeypatch.setattr(formatting, "t", _broken_t)
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=65.0,
            max_rh_pct=55.0,
            condensation_risk=True,
            dew_point_spread_c=1.0,
            min_dew_point_spread_c=2.5,
        )
        == ""
    )


def test_format_mold_alert_detail_clearing_hysteresis_text() -> None:
    """Truthful clearing detail renders when latched=True in the -1.5 %RH release band."""
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=67.2,
            max_rh_pct=68.0,
            condensation_risk=False,
            dew_point_spread_c=4.0,
            min_dew_point_spread_c=2.0,
            latched=True,
        )
        == "67.2% RH (mold guard clearing ≤ 66.5%)"
    )
    assert (
        format_mold_alert_detail(
            lang="de",
            rh_pct=67.2,
            max_rh_pct=68.0,
            condensation_risk=False,
            dew_point_spread_c=4.0,
            min_dew_point_spread_c=2.0,
            latched=True,
        )
        == "67,2\u00a0% rF (Schimmelschutz klingt ab ≤\u00a066,5\u00a0%)"
    )
    # Active RH breach still reports the direct ceiling message rather than clearing text.
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=69.0,
            max_rh_pct=68.0,
            condensation_risk=False,
            dew_point_spread_c=4.0,
            min_dew_point_spread_c=2.0,
            latched=True,
        )
        == "69.0% RH > max 68%"
    )
    # Non-finite values with latched=True degrade cleanly to "".
    assert (
        format_mold_alert_detail(
            lang="en",
            rh_pct=float("nan"),
            max_rh_pct=68.0,
            condensation_risk=False,
            dew_point_spread_c=4.0,
            min_dew_point_spread_c=2.0,
            latched=True,
        )
        == ""
    )


def test_format_action_hint_all_known_codes_and_locales() -> None:
    """Every canonical action hint code formats cleanly across all supported locales."""
    for locale in available_locales():
        for code in ACTION_HINT_CODES:
            hint = ActionHint(code=code, severity="info")
            formatted = format_action_hint(hint, lang=locale)
            assert formatted["code"] == code
            assert formatted["severity"] == "info"
            assert formatted["target_zone"] == "growbox"
            assert formatted["title"].strip() != ""
            assert formatted["detail"].strip() != ""
            assert "expected_benefit" not in formatted
            assert "since" not in formatted


def test_format_action_hint_tank_window_and_zone_specializations() -> None:
    """Verify tank-role, unknown-window-contact, and water-zone detail specializations."""
    # Tank role specialization: humidifier (with whitespace trimming), dehumidifier, and generic
    hum_en = format_action_hint(
        ActionHint(
            code="refill_or_empty_appliance",
            severity="warning",
            detail_target=" humidifier ",
        ),
        lang="en",
    )
    assert hum_en["title"] == "Refill humidifier tank"
    assert "empty" in hum_en["detail"]

    dehum_de = format_action_hint(
        ActionHint(
            code="refill_or_empty_appliance",
            severity="warning",
            detail_target="dehumidifier",
        ),
        lang="de-AT",
    )
    assert dehum_de["title"] == "Entfeuchter-Tank leeren"
    assert "Auffangbehälter" in dehum_de["detail"]

    for generic_target in ("both", None, "", "   ", "other"):
        generic = format_action_hint(
            ActionHint(
                code="refill_or_empty_appliance",
                severity="warning",
                detail_target=generic_target,
            ),
            lang="en",
        )
        assert generic["title"] == "Check humidifier / dehumidifier tank"

    # Window contact known vs unknown on open_window_cool / open_window_dry
    cool_known = format_action_hint(
        ActionHint(
            code="open_window_cool",
            severity="info",
            target_zone=ZoneKind.LUNG_ROOM,
            window_contact_known=True,
        ),
        lang="en",
    )
    assert cool_known["target_zone"] == "lung_room"
    assert cool_known["detail"].startswith("Outdoor air is cooler")

    cool_unknown = format_action_hint(
        ActionHint(
            code="open_window_cool",
            severity="warning",
            target_zone=ZoneKind.LUNG_ROOM,
            window_contact_known=False,
        ),
        lang="en",
    )
    assert cool_unknown["detail"].startswith("If the window is still closed")

    dry_unknown_de = format_action_hint(
        ActionHint(
            code="open_window_dry",
            severity="warning",
            window_contact_known=False,
        ),
        lang="de",
    )
    assert dry_unknown_de["detail"].startswith("Falls das Fenster noch geschlossen ist")

    # close_window_heat always uses standard detail even if window_contact_known is False
    close_heat = format_action_hint(
        ActionHint(
            code="close_window_heat",
            severity="info",
            window_contact_known=False,
        ),
        lang="en",
    )
    assert close_heat["title"] == "Close window to retain heat"
    assert close_heat["detail"].startswith("Window is open")

    # water_manually with zone names, trimmed whitespace, literal braces, and blank fallback
    zones_ok = format_action_hint(
        ActionHint(
            code="water_manually",
            severity="warning",
            detail_target="  Pot A, Pot {1}  ",
        ),
        lang="en",
    )
    assert zones_ok["detail"].startswith("Pot A, Pot {1}: soil moisture")

    for empty_target in (None, "", "   "):
        zones_blank = format_action_hint(
            ActionHint(
                code="water_manually",
                severity="info",
                detail_target=empty_target,
            ),
            lang="en",
        )
        assert zones_blank["detail"].startswith("Soil moisture is below")


@pytest.mark.parametrize(
    ("benefit_key", "delta", "expected_en", "expected_de"),
    [
        ("outdoor_temp_delta_c", 9.0, "Outdoors 9.0 °C cooler", "Draußen 9,0\u00a0°C kühler"),
        (
            "outdoor_ah_delta_g_m3",
            2.4,
            "Outdoors 2.4 g/m³ drier",
            "Draußen 2,4\u00a0g/m³ trockener",
        ),
        ("room_temp_delta_c", 3.5, "Room 3.5 °C cooler", "Raum 3,5\u00a0°C kühler"),
        ("room_ah_delta_g_m3", 1.8, "Room 1.8 g/m³ drier", "Raum 1,8\u00a0g/m³ trockener"),
        ("vwc_deficit_pct", 5.5, "5.5% below dryback", "5,5\u00a0% unter Dryback"),
        ("filter_wear_pct", 89.0, "89% wear", "89\u00a0% Verschleiß"),
        (" outdoor_temp_delta_c ", 0.05, "Outdoors 0.1 °C cooler", "Draußen 0,1\u00a0°C kühler"),
        ("filter_wear_pct", 0.6, "1% wear", "1\u00a0% Verschleiß"),
    ],
)
def test_format_action_hint_expected_benefits_en_and_de(
    benefit_key: str,
    delta: float,
    expected_en: str,
    expected_de: str,
) -> None:
    """All localized benefit suffixes format decimals/units properly and join cleanly."""
    hint = ActionHint(
        code="open_window_cool",
        severity="info",
        expected_benefit_key=benefit_key,
        expected_delta=delta,
    )
    en = format_action_hint(hint, lang="en-US")
    assert en["expected_benefit"] == expected_en
    assert en["detail"].endswith(f" · {expected_en}")

    de = format_action_hint(hint, lang="de_DE")
    assert de["expected_benefit"] == expected_de
    assert de["detail"].endswith(f" · {expected_de}")


@pytest.mark.parametrize(
    ("benefit_key", "delta"),
    [
        (None, 5.0),
        ("", 5.0),
        ("   ", 5.0),
        ("unknown_benefit_metric", 5.0),
        ("outdoor_temp_delta_c", None),
        ("outdoor_temp_delta_c", True),
        ("outdoor_temp_delta_c", False),
        ("outdoor_temp_delta_c", float("nan")),
        ("outdoor_temp_delta_c", float("inf")),
        ("outdoor_temp_delta_c", float("-inf")),
        ("outdoor_temp_delta_c", 10**400),
        ("outdoor_temp_delta_c", -(10**400)),
        ("outdoor_temp_delta_c", -3.5),
        ("outdoor_temp_delta_c", -0.0),
        ("outdoor_temp_delta_c", 0.0),
        ("outdoor_temp_delta_c", 0.04),
        ("filter_wear_pct", 0.4),
        ("filter_wear_pct", -10.0),
    ],
)
def test_format_action_hint_omits_unusable_expected_benefits(
    benefit_key: str | None,
    delta: Any,
) -> None:
    """Missing, unknown, bool, non-finite, overflow, negative, or zero deltas omit benefit."""
    hint = ActionHint(
        code="open_window_cool",
        severity="info",
        expected_benefit_key=benefit_key,
        expected_delta=delta,
    )
    formatted = format_action_hint(hint, lang="en")
    assert "expected_benefit" not in formatted
    assert " · " not in formatted["detail"]
    assert formatted["detail"].startswith("Outdoor air is cooler")


def test_format_action_hint_unknown_codes_and_braces_never_raise() -> None:
    """Unknown, blank, or brace-containing codes degrade safely without dangling separators."""
    unknown = format_action_hint(
        ActionHint(
            code=cast(ActionHintCode, "custom_future_hint"),
            severity="info",
            target_zone=ZoneKind.OUTDOOR,
        ),
        lang="fr",
    )
    assert unknown == {
        "code": "custom_future_hint",
        "severity": "info",
        "target_zone": "outdoor",
        "title": "custom future hint",
        "detail": "",
    }

    # Unknown code with a valid benefit emits benefit alone without a leading separator
    unknown_with_benefit = format_action_hint(
        ActionHint(
            code=cast(ActionHintCode, "custom_future_hint"),
            severity="warning",
            expected_benefit_key="outdoor_temp_delta_c",
            expected_delta=4.0,
        ),
        lang=None,
    )
    assert unknown_with_benefit["title"] == "custom future hint"
    assert unknown_with_benefit["expected_benefit"] == "Outdoors 4.0 °C cooler"
    assert unknown_with_benefit["detail"] == "Outdoors 4.0 °C cooler"

    # Literal braces in unknown code never trigger str.format KeyError/ValueError
    braced = format_action_hint(
        ActionHint(code=cast(ActionHintCode, "weird_{hint}_}"), severity="info"),
        lang="en",
    )
    assert braced["title"] == "weird {hint} }"
    assert braced["detail"] == ""

    # Blank or non-string runtime code degrades to empty strings
    for empty_code in ("", "   ", None):
        blank = format_action_hint(
            ActionHint(code=cast(ActionHintCode, empty_code), severity="info"),
            lang="en",
        )
        assert blank["code"] == ""
        assert blank["title"] == ""
        assert blank["detail"] == ""


def test_format_action_hint_normalizes_since_utc_timestamps() -> None:
    """Verify ``since`` omits when ``None`` and normalizes naive/offset datetimes to UTC ISO."""
    utc_dt = datetime(2026, 7, 1, 14, 30, tzinfo=UTC)
    naive_dt = datetime(2026, 7, 1, 14, 30)
    plus_two_dt = datetime(2026, 7, 1, 16, 30, tzinfo=timezone(timedelta(hours=2)))

    for dt_val in (utc_dt, naive_dt, plus_two_dt):
        formatted = format_action_hint(
            ActionHint(code="raise_light", severity="warning", since_utc=dt_val),
            lang="en",
        )
        assert formatted["since"] == "2026-07-01T14:30:00+00:00"

    no_since = format_action_hint(ActionHint(code="raise_light", severity="warning"), lang="en")
    assert "since" not in no_since


def test_format_action_hint_survives_broken_templates(monkeypatch: pytest.MonkeyPatch) -> None:
    """Broken ``water_manually_detail_zones`` and ``benefit_*`` templates fall back cleanly."""

    def _broken_t(_lang: str, _key: str, /, **_params: object) -> str:
        raise ValueError("malformed placeholder")

    monkeypatch.setattr(formatting, "t", _broken_t)
    formatted = format_action_hint(
        ActionHint(
            code="water_manually",
            severity="warning",
            detail_target="Pot A",
            expected_benefit_key="vwc_deficit_pct",
            expected_delta=6.0,
        ),
        lang="en",
    )
    assert formatted["title"] == "Water substrate manually"
    assert formatted["detail"].startswith("Soil moisture is below")
    assert "expected_benefit" not in formatted
