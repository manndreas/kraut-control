"""Unit tests for Setup Advisor data models, constants, and localization serializers."""

from __future__ import annotations

import json
import math
import typing
from types import MappingProxyType
from typing import Any, cast

import pytest

from custom_components.kraut_control.advisors.capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_PASSIVE,
    TIER_STEPPED,
    TIER_VARIABLE,
)
from custom_components.kraut_control.advisors.setup import models as advisor_models
from custom_components.kraut_control.advisors.setup.models import (
    ADVISOR_STATUS_BOTTLENECK,
    ADVISOR_STATUS_NONE,
    ADVISOR_STATUS_NOT_NEEDED,
    ADVISOR_STATUS_ROOM_OK,
    IMPORTANCE_CORE,
    IMPORTANCE_HIGH,
    IMPORTANCE_NOT_NEEDED,
    IMPORTANCE_OPTIONAL,
    IMPORTANCE_ORDER,
    IMPORTANCE_SITUATIONAL,
    STAGE_FULL,
    STAGE_MONITORING,
    STAGE_PRECISION,
    STAGE_STARTER,
    TIER_CODES,
    CapabilityItem,
    DetailSpec,
    HardwareRecommendation,
    SetupAdvisorReport,
    serialize_setup_advisor_reports,
)
from custom_components.kraut_control.const import SETUP_ADVISOR_WARMUP_HOURS
from custom_components.kraut_control.engine.models import GrowthPhase
from custom_components.kraut_control.frontend.schemas.guide import (
    SetupAdvisorReport as FrontendSetupAdvisorReport,
)
from custom_components.kraut_control.frontend.schemas.guide import (
    SetupCapabilityItem as FrontendSetupCapabilityItem,
)
from custom_components.kraut_control.runs.export_schema import (
    ExportGrowthPhase,
    ExportRecommendationPriority,
    ExportSetupAdvisor,
    ExportSetupAdvisorStatus,
    ExportSetupCapability,
    ExportSetupImportance,
    ExportSetupRecommendation,
    ExportSetupStage,
    ExportSetupTier,
    ExportSetupTierCode,
)

from ._helpers import assert_matches_typeddict


def _literal_values(alias: Any) -> set[str]:
    return set(typing.get_args(alias.__value__))


def test_module_constants_are_immutable_and_synced_with_schemas() -> None:
    """Verify public exports, immutable lookup proxies, and exact schema literal parity."""
    for name in advisor_models.__all__:
        assert hasattr(advisor_models, name)

    assert isinstance(TIER_CODES, MappingProxyType)
    assert isinstance(IMPORTANCE_ORDER, MappingProxyType)
    with pytest.raises(TypeError):
        cast(dict[str, str], TIER_CODES)["custom"] = "T9"
    with pytest.raises(TypeError):
        cast(dict[str, int], IMPORTANCE_ORDER)["custom"] = 99

    assert set(TIER_CODES) == _literal_values(ExportSetupTier)
    assert set(TIER_CODES.values()) == _literal_values(ExportSetupTierCode)
    assert set(IMPORTANCE_ORDER) == _literal_values(ExportSetupImportance)
    assert list(IMPORTANCE_ORDER.values()) == [0, 1, 2, 3, 4]

    assert isinstance(advisor_models._TIER_VALUES, MappingProxyType)
    assert isinstance(advisor_models._IMPORTANCE_VALUES, MappingProxyType)
    assert isinstance(advisor_models._ADVISOR_STATUS_VALUES, MappingProxyType)
    assert isinstance(advisor_models._STAGE_VALUES, MappingProxyType)
    assert isinstance(advisor_models._PRIORITY_VALUES, MappingProxyType)
    assert isinstance(advisor_models._GROWTH_PHASE_VALUES, MappingProxyType)

    assert set(advisor_models._TIER_VALUES) == _literal_values(ExportSetupTier)
    assert set(advisor_models._IMPORTANCE_VALUES) == _literal_values(ExportSetupImportance)
    assert set(advisor_models._ADVISOR_STATUS_VALUES) == _literal_values(ExportSetupAdvisorStatus)
    assert set(advisor_models._STAGE_VALUES) == _literal_values(ExportSetupStage)
    assert set(advisor_models._PRIORITY_VALUES) == _literal_values(ExportRecommendationPriority)
    assert set(advisor_models._GROWTH_PHASE_VALUES) == _literal_values(ExportGrowthPhase)
    assert set(advisor_models._GROWTH_PHASE_VALUES) == {phase.value for phase in GrowthPhase}


def test_detail_spec_render_localization_params_and_nested_keys() -> None:
    """Verify DetailSpec renders plain, parameterized, and nested-key fragments in EN/DE."""
    simple = DetailSpec("zero_watt_relay")
    assert simple.render() == "0 W power relay"
    assert simple.render("en") == "0 W power relay"
    assert simple.render("de") == "0-W-Trennschalter"
    assert simple.render("de-AT") == "0-W-Trennschalter"
    assert simple.render("fr") == "0 W power relay"
    assert simple.render(None) == "0 W power relay"

    counted = DetailSpec("cameras_count_unavailable", params=(("count", 3), ("unavailable", 1)))
    assert counted.render("en") == "3 cameras (1 unavailable)"
    assert counted.render("de_CH") == "3 Kameras (1 nicht verfügbar)"

    nested = DetailSpec(
        "irrigation_summary_ec_ph",
        params=(("count", 2), ("mode", "ignored_raw_fallback")),
        nested_keys=(("mode", "irrigation_mode_vwc"),),
    )
    assert nested.render("en") == "2 zones · Pulse & soak VWC · EC/pH"
    assert nested.render("de") == "2 Zonen · Pulse & Soak VWC · EC/pH"

    with pytest.raises(KeyError):
        DetailSpec("nonexistent_detail_key").render("en")
    with pytest.raises(KeyError):
        DetailSpec(
            "irrigation_summary_one",
            nested_keys=(("mode", "nonexistent_nested_key"),),
        ).render("en")


def test_capability_item_tier_codes_formatting_and_serialization() -> None:
    """Verify CapabilityItem tier badges, detail joins, schema parity, and invalid fallbacks."""
    expected_codes = (
        (TIER_NONE, "T0"),
        (TIER_PASSIVE, "T1"),
        (TIER_ON_OFF, "T2"),
        (TIER_STEPPED, "T3"),
        (TIER_VARIABLE, "T4"),
    )
    for tier, expected_code in expected_codes:
        item = CapabilityItem(key="light", tier=tier)
        assert item.tier_code == expected_code
        payload = item.to_dict(lang="en")
        assert payload["tier"] == tier
        assert payload["tier_code"] == expected_code
        assert payload["detail"] == ""
        assert "recommendation_code" not in payload
        assert_matches_typeddict(payload, ExportSetupCapability, label=f"cap.{tier}")
        assert_matches_typeddict(payload, FrontendSetupCapabilityItem, label=f"fe_cap.{tier}")

    detailed = CapabilityItem(
        key="exhaust",
        tier=TIER_STEPPED,
        details=(DetailSpec("akf_cap"), DetailSpec("controller_guard")),
        importance=IMPORTANCE_CORE,
        advisor_status=ADVISOR_STATUS_BOTTLENECK,
        recommendation_code="  raise_exhaust_limit  ",
    )
    assert detailed.format_detail() == "Carbon-filter guard, External controller guard"
    assert detailed.format_detail(lang="de-DE") == "AKF-Schutz, Controller-Konfliktschutz"
    assert detailed.format_detail(lang=None) == "Carbon-filter guard, External controller guard"

    de_dict = detailed.to_dict(lang="de-AT")
    assert de_dict == {
        "subsystem": "exhaust",
        "label": "Abluft",
        "tier": TIER_STEPPED,
        "tier_code": "T3",
        "tier_label": "Mehrstufig",
        "importance": IMPORTANCE_CORE,
        "importance_label": "Kern",
        "advisor_status": ADVISOR_STATUS_BOTTLENECK,
        "advisor_status_label": "Engpass erkannt – siehe Empfehlung",
        "detail": "AKF-Schutz, Controller-Konfliktschutz",
        "recommendation_code": "raise_exhaust_limit",
    }
    assert_matches_typeddict(de_dict, ExportSetupCapability, label="cap.detailed.de")

    for status in (ADVISOR_STATUS_NONE, ADVISOR_STATUS_NOT_NEEDED, ADVISOR_STATUS_ROOM_OK):
        row = CapabilityItem(
            key="heating",
            tier=TIER_NONE,
            importance=IMPORTANCE_SITUATIONAL,
            advisor_status=status,
            recommendation_code="   ",
        ).to_dict(lang="en")
        assert row["advisor_status"] == status
        assert (row["advisor_status_label"] == "") is (status == ADVISOR_STATUS_NONE)
        assert "recommendation_code" not in row

    # Unrecognized tier, importance, and status values normalize to schema-valid defaults.
    malformed = CapabilityItem(
        key="cooling",
        tier="bogus_tier",
        importance="bogus_importance",
        advisor_status="bogus_status",
        recommendation_code="",
    )
    assert malformed.tier_code == "T0"
    malformed_dict = malformed.to_dict(lang=None)
    assert malformed_dict["tier"] == TIER_NONE
    assert malformed_dict["tier_code"] == "T0"
    assert malformed_dict["tier_label"] == "Not configured"
    assert malformed_dict["importance"] == IMPORTANCE_OPTIONAL
    assert malformed_dict["importance_label"] == "Optional"
    assert malformed_dict["advisor_status"] == ADVISOR_STATUS_NONE
    assert malformed_dict["advisor_status_label"] == ""
    assert "recommendation_code" not in malformed_dict
    assert_matches_typeddict(malformed_dict, ExportSetupCapability, label="cap.malformed")

    with pytest.raises(KeyError):
        CapabilityItem(key="unknown_subsystem", tier=TIER_NONE).to_dict()


def test_hardware_recommendation_localization_sanitization_and_export() -> None:
    """Verify HardwareRecommendation formats EN/DE values and sanitizes invalid numerics."""
    rec = HardwareRecommendation(
        code="add_dehumidifier",
        priority=" p1 ",
        observed_pct=12.56,
        observed_hours=80.6,
    )
    assert rec.title(lang=None) == "Dehumidifier (ideally placed in the Lung Room)"
    assert "Luftentfeuchter" in rec.title(lang="de-AT")
    assert "12.6% of the last 81 h" in rec.reason(lang="en")
    assert "12,6\u00a0% der letzten 81\u00a0Std." in rec.reason(lang="de")
    assert "12.6% of the last 81 h" in rec.reason(lang="fr")

    exported = rec.to_dict(lang="en")
    assert exported["priority"] == "P1"
    assert exported["observed_pct"] == 12.6
    assert_matches_typeddict(exported, ExportSetupRecommendation, label="rec.valid")
    json.dumps(exported, allow_nan=False)

    # Boundary clamping and -0.0 normalization for finite observed_pct values.
    low_rec = HardwareRecommendation(code="add_heater", priority="P3", observed_pct=-5.0)
    assert low_rec.to_dict()["observed_pct"] == 0.0
    assert math.copysign(1.0, low_rec.to_dict()["observed_pct"]) == 1.0
    assert "0.0%" in low_rec.reason(lang="en")
    assert "0,0\u00a0%" in low_rec.reason(lang="de")

    neg_zero_rec = HardwareRecommendation(code="add_heater", priority="P3", observed_pct=-0.0)
    assert neg_zero_rec.to_dict()["observed_pct"] == 0.0
    assert math.copysign(1.0, neg_zero_rec.to_dict()["observed_pct"]) == 1.0

    high_rec = HardwareRecommendation(code="add_heater", priority="P3", observed_pct=145.4)
    assert high_rec.to_dict()["observed_pct"] == 100.0
    assert "100.0%" in high_rec.reason(lang="en")

    int_pct_rec = HardwareRecommendation(
        code="add_heater",
        priority="invalid_priority",
        observed_pct=cast(float, 25),
    )
    int_dict = int_pct_rec.to_dict()
    assert int_dict["priority"] == "P3"
    assert int_dict["observed_pct"] == 25.0
    assert type(int_dict["observed_pct"]) is float

    # Non-finite, None, and boolean observed_pct omit the JSON field and render 0.0 in reason.
    bad_numbers: tuple[Any, ...] = (
        None,
        float("nan"),
        float("inf"),
        float("-inf"),
        True,
        False,
    )
    for bad_val in bad_numbers:
        bad_rec = HardwareRecommendation(
            code="add_dehumidifier",
            priority="P1",
            observed_pct=bad_val,
            observed_hours=bad_val,
        )
        bad_dict = bad_rec.to_dict(lang="en")
        assert "observed_pct" not in bad_dict
        assert "0.0% of the last 0 h" in bad_dict["reason"]
        assert "0,0\u00a0% der letzten 0\u00a0Std." in bad_rec.reason(lang="de")
        assert_matches_typeddict(bad_dict, ExportSetupRecommendation, label="rec.bad_num")
        json.dumps(bad_dict, allow_nan=False)

    neg_hours_rec = HardwareRecommendation(
        code="add_dehumidifier",
        priority="P1",
        observed_pct=15.0,
        observed_hours=-12.0,
    )
    assert "15.0% of the last 0 h" in neg_hours_rec.reason(lang="en")

    # event_count rejects bools and clamps negatives to 0.
    assert "3 device(s)" in HardwareRecommendation(
        code="ambiguous_device_binding",
        priority="P3",
        event_count=3,
    ).reason(lang="en")
    for bad_count in (None, -4, True, False):
        reason = HardwareRecommendation(
            code="frequent_manual_action_hints",
            priority="P4",
            observed_hours=96.0,
            event_count=bad_count,
        ).reason(lang="en")
        assert "triggered 0 times over the last 96 h" in reason


def test_setup_advisor_report_warmup_sanitization_and_export() -> None:
    """Verify warmup_complete boundaries, numeric sanitization, and ExportSetupAdvisor parity."""
    cap = CapabilityItem(
        key="light",
        tier=TIER_VARIABLE,
        details=(DetailSpec("ppfd_sensor"),),
        importance=IMPORTANCE_CORE,
    )
    rec = HardwareRecommendation(
        code="add_dehumidifier",
        priority="P1",
        observed_pct=20.0,
        observed_hours=96.0,
    )

    # Standard warmup thresholds and exact boundaries.
    assert (
        SetupAdvisorReport("Tent", (), (), observed_hours=0.0, warmup_hours=72.0).warmup_complete
        is False
    )
    assert (
        SetupAdvisorReport("Tent", (), (), observed_hours=0.0, warmup_hours=0.0).warmup_complete
        is False
    )
    assert (
        SetupAdvisorReport("Tent", (), (), observed_hours=0.1, warmup_hours=0.0).warmup_complete
        is True
    )
    assert (
        SetupAdvisorReport("Tent", (), (), observed_hours=71.99, warmup_hours=72.0).warmup_complete
        is False
    )
    assert (
        SetupAdvisorReport("Tent", (), (), observed_hours=72.0, warmup_hours=72.0).warmup_complete
        is True
    )

    # Full valid report across all stages and EN/DE export.
    for stage in (STAGE_MONITORING, STAGE_STARTER, STAGE_PRECISION, STAGE_FULL):
        rep = SetupAdvisorReport(
            growbox_name="Main Tent",
            capabilities=(cap,),
            recommendations=(rec,),
            observed_hours=96.36,
            warmup_hours=72.0,
            setup_stage=stage,
            active_phase=" EARLY_FLOWER ",
            status_entity_id="sensor.main_tent_status",
            entry_id="entry_1",
        )
        en_export = rep.to_dict(lang=None)
        assert en_export["setup_stage"] == stage
        assert en_export["observed_hours"] == 96.4
        assert en_export["warmup_hours"] == 72.0
        assert en_export["warmup_complete"] is True
        assert en_export["active_phase"] == "early_flower"
        assert_matches_typeddict(en_export, ExportSetupAdvisor, label=f"export.{stage}")
        json.dumps(en_export, allow_nan=False)

    # Enum active_phase is normalized to plain str; invalid/empty phases are omitted.
    enum_phase_export = SetupAdvisorReport(
        growbox_name="Dry Tent",
        capabilities=(),
        recommendations=(),
        observed_hours=10.0,
        active_phase=GrowthPhase.DRYING,
    ).to_dict(lang="de")
    assert enum_phase_export["active_phase"] == "drying"
    assert type(enum_phase_export["active_phase"]) is str

    for invalid_phase in (None, "", "   ", "not_a_real_phase"):
        rep_no_phase = SetupAdvisorReport(
            growbox_name="Tent",
            capabilities=(),
            recommendations=(),
            observed_hours=10.0,
            setup_stage="unknown_stage",
            active_phase=invalid_phase,
        )
        exported = rep_no_phase.to_dict(lang="en")
        assert "active_phase" not in exported
        assert exported["setup_stage"] == STAGE_MONITORING
        assert exported["setup_stage_label"] == "Basic monitoring"
        assert_matches_typeddict(exported, ExportSetupAdvisor, label="export.no_phase")

    # Corrupted observed_hours (NaN/Inf/negative/-0.0/bool/overflow) never complete warmup.
    for bad_obs in (
        float("nan"),
        float("inf"),
        float("-inf"),
        -5.0,
        -0.0,
        True,
        False,
        10**400,
    ):
        rep_bad_obs = SetupAdvisorReport(
            growbox_name="Corrupt Obs",
            capabilities=(),
            recommendations=(),
            observed_hours=cast(float, bad_obs),
            warmup_hours=0.0,
        )
        assert rep_bad_obs.warmup_complete is False
        exported = rep_bad_obs.to_dict()
        assert exported["observed_hours"] == 0.0
        assert type(exported["observed_hours"]) is float
        assert math.copysign(1.0, exported["observed_hours"]) == 1.0
        assert exported["warmup_complete"] is False
        assert_matches_typeddict(exported, ExportSetupAdvisor, label="export.bad_obs")
        json.dumps(exported, allow_nan=False)

    # Non-finite/bool/overflow warmup_hours fall back to SETUP_ADVISOR_WARMUP_HOURS (fail-safe).
    for bad_warmup in (float("nan"), float("inf"), float("-inf"), True, False, 10**400):
        rep_bad_warm = SetupAdvisorReport(
            growbox_name="Corrupt Warmup",
            capabilities=(),
            recommendations=(),
            observed_hours=10.0,
            warmup_hours=cast(float, bad_warmup),
        )
        assert rep_bad_warm.warmup_complete is False
        exported = rep_bad_warm.to_dict()
        assert exported["warmup_hours"] == SETUP_ADVISOR_WARMUP_HOURS
        assert exported["warmup_complete"] is False
        assert_matches_typeddict(exported, ExportSetupAdvisor, label="export.bad_warmup")
        json.dumps(exported, allow_nan=False)

    # Negative and -0.0 warmup_hours clamp cleanly to +0.0; fractional warmups stay exact.
    for neg_warmup in (-10.0, -0.0):
        rep_neg_warm = SetupAdvisorReport(
            growbox_name="Neg Warmup",
            capabilities=(),
            recommendations=(),
            observed_hours=cast(float, 10),
            warmup_hours=neg_warmup,
        )
        assert rep_neg_warm.warmup_complete is True
        exported = rep_neg_warm.to_dict()
        assert exported["observed_hours"] == 10.0
        assert type(exported["observed_hours"]) is float
        assert exported["warmup_hours"] == 0.0
        assert math.copysign(1.0, exported["warmup_hours"]) == 1.0

    rep_frac_warm = SetupAdvisorReport(
        growbox_name="Frac Warmup",
        capabilities=(),
        recommendations=(),
        observed_hours=0.2,
        warmup_hours=0.25,
    )
    assert rep_frac_warm.warmup_complete is False
    assert rep_frac_warm.to_dict()["warmup_hours"] == 0.25


def test_serialize_setup_advisor_reports_locales_and_frontend_contract() -> None:
    """Verify multi-locale frontend serialization, locale normalization, and schema parity."""
    assert serialize_setup_advisor_reports([]) == []

    cap_ok = CapabilityItem(
        key="heating",
        tier=TIER_NONE,
        importance=IMPORTANCE_HIGH,
        advisor_status=ADVISOR_STATUS_ROOM_OK,
    )
    cap_not_needed = CapabilityItem(
        key="irrigation",
        tier=TIER_NONE,
        importance=IMPORTANCE_NOT_NEEDED,
        advisor_status=ADVISOR_STATUS_NOT_NEEDED,
    )
    rec = HardwareRecommendation(
        code="add_dehumidifier",
        priority="p1",
        observed_pct=25.0,
        observed_hours=96.0,
    )
    rep_full = SetupAdvisorReport(
        growbox_name="Pro Tent",
        capabilities=(cap_ok, cap_not_needed),
        recommendations=(rec,),
        observed_hours=96.44,
        warmup_hours=72.0,
        setup_stage=STAGE_PRECISION,
        active_phase="late_flower",
        status_entity_id="  sensor.pro_tent_status  ",
        entry_id="entry_pro",
    )
    rep_minimal = SetupAdvisorReport(
        growbox_name="Bare Tent",
        capabilities=(),
        recommendations=(),
        observed_hours=float("nan"),
        warmup_hours=float("-inf"),
        setup_stage="invalid_stage",
        active_phase="invalid_phase",
        status_entity_id="   ",
        entry_id="",
    )

    # Deduplicated regional locales + fallback handling.
    serialized = serialize_setup_advisor_reports(
        [rep_full, rep_minimal],
        locales=("de-AT", "DE_CH", "fr", None),
    )
    assert len(serialized) == 2

    first = serialized[0]
    assert list(first["i18n"]) == ["de", "en"]
    assert first["entry_id"] == "entry_pro"
    assert first["setup_stage"] == STAGE_PRECISION
    assert first["observed_hours"] == 96.4
    assert first["warmup_hours"] == 72.0
    assert first["warmup_complete"] is True
    assert first["active_phase"] == "late_flower"
    assert first["status_entity_id"] == "sensor.pro_tent_status"
    assert first["i18n"]["de"]["setup_stage_label"] == "Präzisions-Autopilot"
    assert first["i18n"]["en"]["setup_stage_label"] == "Precision Autopilot"
    # Frontend recommendation payload omits observed_pct to stay aligned with SetupRecommendationItem.
    de_rec = first["i18n"]["de"]["recommendations"][0]
    assert de_rec["code"] == "add_dehumidifier"
    assert de_rec["priority"] == "P1"
    assert "observed_pct" not in de_rec
    assert "25,0\u00a0%" in de_rec["reason"]

    second = serialized[1]
    assert second["setup_stage"] == STAGE_MONITORING
    assert second["observed_hours"] == 0.0
    assert second["warmup_hours"] == SETUP_ADVISOR_WARMUP_HOURS
    assert second["warmup_complete"] is False
    assert "active_phase" not in second
    assert "status_entity_id" not in second
    assert second["i18n"]["en"]["setup_stage_label"] == "Basic monitoring"

    for item in serialized:
        assert_matches_typeddict(item, FrontendSetupAdvisorReport, label="fe.report")
    json.dumps(serialized, allow_nan=False)

    # Empty locales sequence falls back to DEFAULT_LOCALE ("en"); bare string is treated as one tag.
    empty_loc_out = serialize_setup_advisor_reports([rep_full], locales=())
    assert list(empty_loc_out[0]["i18n"]) == ["en"]

    str_loc_out = serialize_setup_advisor_reports([rep_full], locales="de-DE")
    assert list(str_loc_out[0]["i18n"]) == ["de"]
