"""Unit tests for ``custom_components/kraut_control/frontend/field_guide.py``."""

from __future__ import annotations

import json
import math
from dataclasses import FrozenInstanceError, replace
from types import MappingProxyType
from typing import Any, cast

import pytest

from custom_components.kraut_control.const import (
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
)
from custom_components.kraut_control.docs_links import (
    docs_guide_base_url,
    docs_hardware_recipes_url,
)
from custom_components.kraut_control.engine.models import (
    GeneticsType,
    GrowthPhase,
    ManualTargetMode,
    RangeBand,
    SubstrateType,
)
from custom_components.kraut_control.engine.profiles import (
    PHASE_PROFILES,
    SUBSTRATE_PROFILES,
    resolve_effective_targets,
    resolve_manual_targets,
)
from custom_components.kraut_control.frontend.const import (
    FIELD_GUIDE_VIEW_PATH,
    FRONTEND_FIELD_GUIDE_LOCALE_URL,
)
from custom_components.kraut_control.frontend.field_guide import (
    _CHAPTER_MAP,
    _PHASE_CHAPTER,
    CHAPTERS,
    ChapterMeta,
    PhaseTipContent,
    _fmt_schedule,
    _inline_label,
    _opt_inline_label,
    build_field_guide_card_config,
    build_field_guide_view,
    build_phase_tip_payload,
    chapter_file,
    chapter_title,
    chapter_url,
    cockpit_guide_heading,
    compute_tent_guide_deviations,
    serialize_phase_reference,
    serialize_substrate_reference,
)
from custom_components.kraut_control.frontend.schemas import (
    DeviationRecord,
    FieldGuideConfig,
    PhaseReference,
    SubstrateReference,
)
from custom_components.kraut_control.i18n import available_locales

from ._helpers import assert_matches_typeddict

_HUGE_INT: int = 10**400


def _assert_strict_json(payload: object) -> None:
    """Assert ``payload`` serializes as strict RFC 8259 JSON without NaN/Infinity."""
    encoded = json.dumps(payload, allow_nan=False)
    assert isinstance(encoded, str) and encoded


# ---------------------------------------------------------------------------
# Lookup tables, chapter helpers, and label / schedule normalization
# ---------------------------------------------------------------------------


def test_lookup_tables_are_immutable_and_complete() -> None:
    """Lookup tables use ``MappingProxyType`` and cover every chapter and growth phase."""
    assert isinstance(CHAPTERS, tuple)
    assert len(CHAPTERS) == 16
    assert isinstance(_CHAPTER_MAP, MappingProxyType)
    assert isinstance(_PHASE_CHAPTER, MappingProxyType)

    with pytest.raises(TypeError):
        cast(dict[str, ChapterMeta], _CHAPTER_MAP)["extra"] = ChapterMeta("extra", "99")
    with pytest.raises(TypeError):
        cast(dict[GrowthPhase, str], _PHASE_CHAPTER)[GrowthPhase.SEEDLING] = "planning"
    with pytest.raises(FrozenInstanceError):
        cast(Any, CHAPTERS[0]).key = "mutated"

    assert set(_PHASE_CHAPTER) == set(GrowthPhase)
    assert all(ch_key in _CHAPTER_MAP for ch_key in _PHASE_CHAPTER.values())


def test_chapter_helpers_and_heading_normalization() -> None:
    """Chapter helpers localize across tags, reject unknown keys, and pin docs URLs."""
    for ch in CHAPTERS:
        en_file = chapter_file(ch.key, "en-US")
        de_file = chapter_file(ch.key, "de_AT")
        assert en_file.endswith(".md")
        assert de_file.endswith(".md")
        assert chapter_title(ch.key, "en")
        assert chapter_title(ch.key, "de")
        assert chapter_url(ch.key, None) == f"{docs_guide_base_url()}/en/{en_file}"
        assert chapter_url(ch.key, "fr") == f"{docs_guide_base_url()}/en/{en_file}"
        assert chapter_url(ch.key, "DE-CH") == f"{docs_guide_base_url()}/de/{de_file}"

    for bad_key in ("", "unknown", "../secrets", " planning "):
        with pytest.raises(KeyError):
            chapter_file(bad_key, "en")
        with pytest.raises(KeyError):
            chapter_title(bad_key, "en")
        with pytest.raises(KeyError):
            chapter_url(bad_key, "en")

    assert cockpit_guide_heading("en") == "Field Guide · Phase tip"
    assert cockpit_guide_heading("de-DE") == "Kraut-Guide · Phasentipp"
    assert cockpit_guide_heading(None) == "Field Guide · Phase tip"
    assert cockpit_guide_heading("es") == "Field Guide · Phase tip"


def test_inline_label_and_schedule_formatting_edge_cases() -> None:
    """Labels collapse multiline whitespace; schedules guard non-finite, bool, and bounds."""
    assert _inline_label("  Cool\r\n\tBloom  ") == "Cool Bloom"
    assert _inline_label("   \n\t ") == ""
    assert _opt_inline_label("  Custom\nKush  ") == "Custom Kush"
    assert _opt_inline_label("   \n\t ") is None
    assert _opt_inline_label(None) is None
    assert _opt_inline_label(123) is None

    assert _fmt_schedule(18.0, "en") == "18/6"
    assert _fmt_schedule(12.0, "en") == "12/12"
    assert _fmt_schedule(0.0, "en") == "0/24"
    assert _fmt_schedule(-0.0, "en") == "0/24"
    assert _fmt_schedule(24.0, "en") == "24/0"
    assert _fmt_schedule(18.5, "de") == "18,5/5,5"
    assert _fmt_schedule(-5.0, "en") == "0/24"
    assert _fmt_schedule(30.0, "en") == "24/0"

    for invalid in (
        math.nan,
        math.inf,
        -math.inf,
        cast(float, True),
        cast(float, False),
        cast(float, _HUGE_INT),
    ):
        assert _fmt_schedule(invalid, "en") == "—"


# ---------------------------------------------------------------------------
# Reference serializers (PhaseReference / SubstrateReference)
# ---------------------------------------------------------------------------


def test_serialize_phase_reference_schema_akf_dome_and_isolation() -> None:
    """Phase reference rows satisfy ``PhaseReference``, strict JSON, AKF/dome rules, and isolation."""
    rows_default = serialize_phase_reference()
    assert len(rows_default) == len(PHASE_PROFILES)
    _assert_strict_json(rows_default)
    for row in rows_default:
        assert_matches_typeddict(row, PhaseReference, label=f"phase_ref.{row['phase']}")

    by_phase = {str(row["phase"]): row for row in rows_default}
    assert by_phase["seedling"]["target_rh_pct"] == [65.0, 68.0]
    assert by_phase["seedling"]["unclipped_rh_pct"] == [65.0, 72.0]
    assert by_phase["seedling"]["akf_rh_cap_active"] is True
    assert by_phase["seedling"]["hard_max_rh_pct"] == 68.0
    assert by_phase["seedling"]["unclipped_hard_max_rh_pct"] == 75.0
    assert by_phase["seedling"]["ppfd_12h"] is None
    assert by_phase["early_flower"]["ppfd_12h"] is not None
    assert by_phase["drying"]["dli_mol_m2_d"] is None
    assert by_phase["drying"]["ppfd_18h"] is None
    assert by_phase["drying"]["ppfd_auto"] is None
    assert by_phase["curing"]["leaf_vpd_kpa"] is None

    # Propagation dome relaxes Seedling RH cap while leaving non-seedling phases unchanged.
    rows_dome = serialize_phase_reference(carbon_filter_installed=True, propagation_dome_used=True)
    dome_by_phase = {str(row["phase"]): row for row in rows_dome}
    assert dome_by_phase["seedling"]["target_rh_pct"] == [65.0, 72.0]
    assert dome_by_phase["seedling"]["akf_rh_cap_active"] is False
    assert dome_by_phase["seedling"]["hard_max_rh_pct"] == 75.0
    assert dome_by_phase["late_flower"]["hard_max_rh_pct"] == 52.0

    # Without carbon filter, Seedling is unclipped even without a dome.
    rows_no_akf = serialize_phase_reference(
        carbon_filter_installed=False, propagation_dome_used=False
    )
    no_akf_seedling = {str(row["phase"]): row for row in rows_no_akf}["seedling"]
    assert no_akf_seedling["target_rh_pct"] == [65.0, 72.0]
    assert no_akf_seedling["akf_rh_cap_active"] is False

    # Mutating returned containers never leaks into subsequent calls.
    cast(list[float], by_phase["seedling"]["day_temp_c"]).append(99.0)
    fresh_seedling = {str(row["phase"]): row for row in serialize_phase_reference()}["seedling"]
    assert fresh_seedling["day_temp_c"] == [24.0, 25.0]


@pytest.mark.parametrize(
    ("raw_hours", "expected_hours"),
    [
        (20.0, 20.0),
        (18.5, 18.5),
        (20.24, 20.2),
        (0.0, 1.0),
        (-0.0, 1.0),
        (-10.0, 1.0),
        (30.0, 24.0),
        (math.nan, DEFAULT_AUTOFLOWER_HOURS_ON),
        (math.inf, DEFAULT_AUTOFLOWER_HOURS_ON),
        (-math.inf, DEFAULT_AUTOFLOWER_HOURS_ON),
        (cast(float, True), DEFAULT_AUTOFLOWER_HOURS_ON),
        (cast(float, False), DEFAULT_AUTOFLOWER_HOURS_ON),
        (cast(float, _HUGE_INT), DEFAULT_AUTOFLOWER_HOURS_ON),
    ],
)
def test_serialize_phase_reference_sanitizes_autoflower_hours(
    raw_hours: float,
    expected_hours: float,
) -> None:
    """Non-finite, bool, overflow, and out-of-range autoflower hours clamp or fall back safely."""
    rows = serialize_phase_reference(autoflower_hours_on=raw_hours)
    _assert_strict_json(rows)
    by_phase = {str(row["phase"]): row for row in rows}
    assert by_phase["early_flower"]["autoflower_h"] == expected_hours
    assert by_phase["drying"]["autoflower_h"] == 0.0
    for row in rows:
        assert_matches_typeddict(row, PhaseReference, label=f"phase_ref.{row['phase']}")


def test_serialize_substrate_reference_schema_and_locales() -> None:
    """Substrate reference rows satisfy ``SubstrateReference``, strict JSON, and locale parity."""
    rows = serialize_substrate_reference()
    assert len(rows) == len(SUBSTRATE_PROFILES)
    _assert_strict_json(rows)
    locales = set(available_locales())
    for row in rows:
        assert_matches_typeddict(row, SubstrateReference, label=f"sub_ref.{row['substrate']}")
        assert set(row["names"]) == locales
        assert set(row["i18n"]) == locales
        for loc in locales:
            assert row["i18n"][loc]["ph_range"]
            assert row["i18n"][loc]["ec_veg"]
            assert row["i18n"][loc]["ec_flower"]


# ---------------------------------------------------------------------------
# Deviation computation (compute_tent_guide_deviations)
# ---------------------------------------------------------------------------


def test_deviations_empty_on_defaults_and_handles_negative_zero() -> None:
    """Exact defaults (including ``-0.0`` offsets/hours) produce zero deviations."""
    default_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    assert (
        compute_tent_guide_deviations(
            GrowthPhase.EARLY_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            effective_targets=default_targets,
            day_leaf_offset_c=DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
            night_leaf_offset_c=-0.0,
            irrigation_pulses=[
                ("Soil", SubstrateType.STANDARD_SOIL, 20.0),
                ("Living", SubstrateType.LIVING_SOIL, 15.0),
                ("Coco", SubstrateType.COCO_ROCKWOOL, 12.0),
            ],
            curing_burp_thresholds=[("Jar 1", DEFAULT_CURING_JAR_BURP_RH_PCT)],
        )
        == []
    )

    drying_neg_zero = replace(resolve_effective_targets(GrowthPhase.DRYING), hours_on=-0.0)
    assert (
        compute_tent_guide_deviations(
            GrowthPhase.DRYING,
            genetics=GeneticsType.PHOTOPERIOD,
            effective_targets=drying_neg_zero,
        )
        == []
    )


def test_deviations_cover_all_sources_manual_axes_and_vpd_transitions() -> None:
    """All deviation categories, source labels, disabled manual axes, and VPD transitions match."""
    # 1) Manual VPD-only mode disables both temperature and RH axes and uses source_manual.
    base_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    manual_vpd_only = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.VPD_ONLY,
        target_vpd_kpa=1.1,
    )
    devs_manual = compute_tent_guide_deviations(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=manual_vpd_only,
        custom_recipe_name="Ignored In Manual",
    )
    _assert_strict_json(devs_manual)
    by_key = {d["key"]: d for d in devs_manual}
    assert set(by_key) == {"day_temp", "target_rh", "leaf_vpd"}
    assert "night_temp" not in by_key
    assert by_key["day_temp"]["i18n"]["en"]["configured"] == "Not controlled"
    assert by_key["day_temp"]["i18n"]["de"]["configured"] == "Nicht geregelt"
    assert by_key["day_temp"]["i18n"]["en"]["source"] == "Manual mode"
    assert by_key["target_rh"]["i18n"]["en"]["configured"] == "Not controlled"
    for item in devs_manual:
        assert_matches_typeddict(item, DeviationRecord, label=f"dev.{item['key']}")

    # 2) Manual TEMP_RH sets VPD to None against non-None baseline -> configured shows "—".
    manual_temp_rh = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_RH,
        target_temp_c=23.0,
        target_rh_pct=50.0,
    )
    devs_no_vpd = compute_tent_guide_deviations(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=manual_temp_rh,
    )
    vpd_dev = next(d for d in devs_no_vpd if d["key"] == "leaf_vpd")
    assert vpd_dev["i18n"]["en"]["configured"] == "—"
    assert "kPa" in vpd_dev["i18n"]["en"]["recommended"]

    # 3) Curing baseline has VPD=None; setting VPD emits recommended="—", configured in kPa.
    curing_custom_vpd = replace(
        resolve_effective_targets(GrowthPhase.CURING),
        target_leaf_vpd_kpa=RangeBand(0.7, 0.9),
    )
    devs_curing = compute_tent_guide_deviations(
        GrowthPhase.CURING,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=curing_custom_vpd,
        custom_recipe_name="  Slow\nCure  ",
    )
    curing_vpd = next(d for d in devs_curing if d["key"] == "leaf_vpd")
    assert curing_vpd["i18n"]["en"]["recommended"] == "—"
    assert curing_vpd["i18n"]["en"]["configured"] == "0.70–0.90\u00a0kPa"
    assert curing_vpd["i18n"]["en"]["source"] == "Recipe: Slow Cure"

    # 4) Custom recipe photoperiod uses source_recipe; whitespace-only recipe falls back.
    custom_photo = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=20.0,
        day_temp_offset_c=1.0,
    )
    devs_recipe = compute_tent_guide_deviations(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        effective_targets=custom_photo,
        custom_recipe_name="  Auto\tBoost ",
    )
    photo_recipe = next(d for d in devs_recipe if d["key"] == "photoperiod")
    assert photo_recipe["i18n"]["en"]["source"] == "Recipe: Auto Boost"
    assert photo_recipe["i18n"]["en"]["recommended"] == "18/6"
    assert photo_recipe["i18n"]["en"]["configured"] == "20/4"

    devs_blank_recipe = compute_tent_guide_deviations(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        effective_targets=custom_photo,
        custom_recipe_name="   \n\t  ",
    )
    photo_blank = next(d for d in devs_blank_recipe if d["key"] == "photoperiod")
    temp_blank = next(d for d in devs_blank_recipe if d["key"] == "day_temp")
    assert photo_blank["i18n"]["en"]["source"] == "Autoflower"
    assert temp_blank["i18n"]["en"]["source"] == "Offset"


def test_deviations_night_temp_leaf_offsets_and_multi_zone_loops() -> None:
    """Night-only temp, leaf-offset branches, and multi-zone/jar loops bind per-item cleanly."""
    night_only = resolve_effective_targets(
        GrowthPhase.EARLY_VEG,
        night_temp_offset_c=-1.5,
    )
    devs = compute_tent_guide_deviations(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=night_only,
        day_leaf_offset_c=DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
        night_leaf_offset_c=-0.5,
        irrigation_pulses=[
            ("Zone\nA", SubstrateType.COCO_ROCKWOOL, 25.0),
            ("Zone\nB", SubstrateType.STANDARD_SOIL, 30.0),
            ("Zero", SubstrateType.LIVING_SOIL, -0.0),
        ],
        curing_burp_thresholds=[
            ("Jar\n1", 62.0),
            ("Jar\n2", 66.0),
        ],
    )
    _assert_strict_json(devs)
    for item in devs:
        assert_matches_typeddict(item, DeviationRecord, label=f"dev.{item['key']}")

    keys = [d["key"] for d in devs]
    assert keys == [
        "night_temp",
        "leaf_temp_offset",
        "irrigation_pulse",
        "irrigation_pulse",
        "irrigation_pulse",
        "curing_burp",
        "curing_burp",
    ]
    irr_devs = [d for d in devs if d["key"] == "irrigation_pulse"]
    assert [d["i18n"]["en"]["label"] for d in irr_devs] == [
        "Irrigation pulse (Zone A)",
        "Irrigation pulse (Zone B)",
        "Irrigation pulse (Zero)",
    ]
    assert [d["i18n"]["en"]["configured"] for d in irr_devs] == ["25 s", "30 s", "0 s"]
    assert [d["i18n"]["en"]["recommended"] for d in irr_devs] == ["12 s", "20 s", "15 s"]

    jar_devs = [d for d in devs if d["key"] == "curing_burp"]
    assert [d["i18n"]["en"]["label"] for d in jar_devs] == [
        "Curing burp (Jar 1)",
        "Curing burp (Jar 2)",
    ]
    assert [d["i18n"]["de"]["configured"] for d in jar_devs] == ["62\u00a0%", "66\u00a0%"]


def test_deviations_guard_non_finite_bool_and_overflow_numerics() -> None:
    """Non-finite, bool, and overflow numerics never crash or emit bogus ``—`` deviations."""
    base = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    for bad_hours in (
        math.nan,
        math.inf,
        -math.inf,
        cast(float, True),
        cast(float, _HUGE_INT),
    ):
        corrupt = replace(base, hours_on=bad_hours)
        assert (
            compute_tent_guide_deviations(
                GrowthPhase.EARLY_FLOWER,
                genetics=GeneticsType.PHOTOPERIOD,
                effective_targets=corrupt,
                day_leaf_offset_c=bad_hours,
                night_leaf_offset_c=bad_hours,
                irrigation_pulses=[("Zone Bad", SubstrateType.STANDARD_SOIL, bad_hours)],
                curing_burp_thresholds=[("Jar Bad", bad_hours)],
            )
            == []
        )

    # Out-of-range finite hours_on clamps to [0, 24] when formatting photoperiod deviation.
    over_hours = replace(base, hours_on=30.0)
    devs_over = compute_tent_guide_deviations(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=over_hours,
    )
    assert len(devs_over) == 1
    assert devs_over[0]["i18n"]["en"]["configured"] == "24/0"


# ---------------------------------------------------------------------------
# Phase-tip payload builder (build_phase_tip_payload)
# ---------------------------------------------------------------------------


def test_phase_tip_payload_all_phases_substrates_and_schema() -> None:
    """All phases and substrate stages emit valid ``PhaseTipContent`` in EN and DE."""
    for lang in ("en", "de"):
        for phase in GrowthPhase:
            payload = build_phase_tip_payload(
                phase,
                genetics=GeneticsType.PHOTOPERIOD,
                substrates=(
                    SubstrateType.COCO_ROCKWOOL,
                    SubstrateType.LIVING_SOIL,
                    SubstrateType.COCO_ROCKWOOL,
                ),
                language=lang,
            )
            _assert_strict_json(payload)
            assert_matches_typeddict(payload, PhaseTipContent, label=f"tip.{lang}.{phase.value}")
            assert payload["language"] == lang
            assert payload["field_guide_path"] == FIELD_GUIDE_VIEW_PATH
            assert payload["chapter_url"].startswith(f"{docs_guide_base_url()}/{lang}/")
            assert payload["tips"]

            if phase in (GrowthPhase.DRYING, GrowthPhase.CURING):
                assert payload["substrate_tips"] == []
            else:
                assert len(payload["substrate_tips"]) == 2
                # Verify first-seen order preserved and veg vs flower VWC band chosen.
                sub_prof = SUBSTRATE_PROFILES[SubstrateType.COCO_ROCKWOOL]
                is_flower = phase in (
                    GrowthPhase.STRETCH,
                    GrowthPhase.EARLY_FLOWER,
                    GrowthPhase.LATE_FLOWER,
                )
                expected_vwc = sub_prof.flower_vwc_pct if is_flower else sub_prof.veg_vwc_pct
                assert str(int(expected_vwc.low)) in payload["substrate_tips"][0]["vwc_band"]


def test_phase_tip_payload_target_branches_and_edge_cases() -> None:
    """Cover disabled temp/RH axes, flat day/night temps, missing PPFD, and non-finite guards."""
    # 1) Blank custom_recipe_name collapses to None and non-finite autoflower hours fall back.
    tip_blank = build_phase_tip_payload(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.AUTOFLOWER,
        substrates=(),
        language=None,
        custom_recipe_name="   \n\t ",
        autoflower_hours_on=math.nan,
    )
    _assert_strict_json(tip_blank)
    assert tip_blank["language"] == "en"
    assert tip_blank["custom_recipe_name"] is None
    assert "(" not in tip_blank["phase_title"]
    assert tip_blank["substrate_tips"] == []

    # 2) Non-blank multiline custom_recipe_name appears normalized in title & field.
    tip_named = build_phase_tip_payload(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=(),
        language="de-AT",
        custom_recipe_name="  Veg\nBoost  ",
    )
    assert tip_named["language"] == "de"
    assert tip_named["custom_recipe_name"] == "Veg Boost"
    assert tip_named["phase_title"].endswith("(Veg Boost)")

    # 3) Manual VPD-only disables temp & RH target band; RH chip displays Max only.
    manual_vpd = resolve_manual_targets(
        resolve_effective_targets(GrowthPhase.EARLY_FLOWER),
        target_mode=ManualTargetMode.VPD_ONLY,
        target_vpd_kpa=1.2,
    )
    tip_manual = build_phase_tip_payload(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=(),
        language="en",
        effective_targets=manual_vpd,
    )
    _assert_strict_json(tip_manual)
    assert_matches_typeddict(tip_manual, PhaseTipContent, label="tip.manual_vpd")
    by_key = {item["key"]: item for item in tip_manual["targets"]}
    assert "temp" not in by_key
    assert "rh" in by_key and "detail" not in by_key["rh"]
    assert by_key["rh"]["value"].startswith("Max ")
    assert "vpd" in by_key
    assert "dli" in by_key

    # 4) Equal day/night temp with dark hours -> 0/24 dark; lit hours -> no detail; NaN -> no detail.
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    tip_dark = build_phase_tip_payload(
        GrowthPhase.DRYING,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=(),
        language="en",
        effective_targets=drying,
    )
    assert tip_dark["targets"][0]["detail"] == "0/24 dark"

    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    flat_lit = replace(veg, night_temp_c=veg.day_temp_c)
    tip_flat_lit = build_phase_tip_payload(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=(),
        language="en",
        effective_targets=flat_lit,
    )
    assert "detail" not in tip_flat_lit["targets"][0]

    # Non-finite hours_on, overflow effective_max_rh_pct, and DLI without PPFD stay safe.
    corrupt_targets = replace(
        veg,
        night_temp_c=veg.day_temp_c,
        hours_on=math.nan,
        effective_max_rh_pct=cast(float, _HUGE_INT),
        target_ppfd_umol=None,
    )
    tip_corrupt = build_phase_tip_payload(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=(),
        language="en",
        effective_targets=corrupt_targets,
    )
    _assert_strict_json(tip_corrupt)
    assert_matches_typeddict(tip_corrupt, PhaseTipContent, label="tip.corrupt")
    corrupt_by_key = {item["key"]: item for item in tip_corrupt["targets"]}
    assert "detail" not in corrupt_by_key["temp"]
    assert "—" in corrupt_by_key["rh"]["detail"]
    assert "dli" not in corrupt_by_key


# ---------------------------------------------------------------------------
# Field Guide card config and Lovelace view builders
# ---------------------------------------------------------------------------


def test_build_field_guide_card_config_minimal_full_and_sanitization() -> None:
    """Card config enforces ``FieldGuideConfig`` parity, strict JSON, and telemetry sanitization."""
    minimal = build_field_guide_card_config(language=None)
    _assert_strict_json(minimal)
    assert_matches_typeddict(minimal, FieldGuideConfig, label="fg_card.minimal")
    assert minimal["type"] == "custom:kraut-control-field-guide-card"
    assert minimal["language"] == "en"
    assert minimal["available_locales"] == list(available_locales())
    assert minimal["locale_base_url"] == FRONTEND_FIELD_GUIDE_LOCALE_URL
    assert minimal["docs_base_url"] == docs_guide_base_url()
    assert minimal["grid_options"] == {"columns": "full", "rows": "auto"}
    for omitted in (
        "active_phase",
        "active_substrate",
        "active_genetics",
        "autoflower_hours_on",
        "active_entries",
        "live_telemetry",
        "tent_contexts",
        "setup_advisor",
        "hardware_recipes_url",
        "settings_view_path",
    ):
        assert omitted not in minimal

    # Non-finite / bool / overflow autoflower hours & all-invalid telemetry & blank settings path
    # are cleanly normalized or omitted without emitting NaN/Inf.
    sanitized_empty = build_field_guide_card_config(
        language="de-AT",
        autoflower_hours_on=math.nan,
        active_entries=[],
        live_telemetry={
            "air_temp_c": math.nan,
            "rh_pct": math.inf,
            "leaf_offset_c": -math.inf,
            "ppfd": True,
            "hours_on": _HUGE_INT,
            "room_temp_c": "22.0",
            "undeclared_key": 42.0,
        },
        tent_contexts=[],
        setup_advisor=[],
        settings_view_path="   \t\n ",
    )
    _assert_strict_json(sanitized_empty)
    assert_matches_typeddict(sanitized_empty, FieldGuideConfig, label="fg_card.sanitized_empty")
    assert sanitized_empty["language"] == "de"
    assert "autoflower_hours_on" not in sanitized_empty
    assert "live_telemetry" not in sanitized_empty
    assert "settings_view_path" not in sanitized_empty
    assert "hardware_recipes_url" not in sanitized_empty

    # Full config with MappingProxyType inputs, mixed valid/invalid telemetry, and trimmed path.
    entry_proxy = MappingProxyType({"name": "Tent A", "phase": "late_flower"})
    ctx_proxy = MappingProxyType({"name": "Tent A", "phase": "late_flower"})
    advisor_proxy = MappingProxyType({"growbox": "Tent A", "setup_stage": "ready"})
    full = build_field_guide_card_config(
        language="de-CH",
        active_phase=GrowthPhase.LATE_FLOWER,
        active_substrate=SubstrateType.COCO_ROCKWOOL,
        active_genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=30.0,
        carbon_filter_installed=False,
        propagation_dome_used=True,
        active_entries=(entry_proxy,),
        live_telemetry={
            "air_temp_c": 24.5,
            "rh_pct": 50,
            "leaf_offset_c": -0.0,
            "ppfd": math.nan,
            "extra_ignored": 99.0,
        },
        tent_contexts=(ctx_proxy,),
        setup_advisor=(advisor_proxy,),
        settings_view_path="  /kraut-control/settings  ",
    )
    _assert_strict_json(full)
    assert_matches_typeddict(full, FieldGuideConfig, label="fg_card.full")
    assert full["language"] == "de"
    assert full["active_phase"] == "late_flower"
    assert full["active_substrate"] == "coco_rockwool"
    assert full["active_genetics"] == "autoflower"
    assert full["autoflower_hours_on"] == 24.0
    assert full["phases"][0]["autoflower_h"] == 24.0
    assert full["live_telemetry"] == {"air_temp_c": 24.5, "rh_pct": 50, "leaf_offset_c": 0.0}
    assert type(full["live_telemetry"]["rh_pct"]) is int
    assert math.copysign(1.0, full["live_telemetry"]["leaf_offset_c"]) == 1.0
    assert full["hardware_recipes_url"] == docs_hardware_recipes_url()
    assert full["settings_view_path"] == "/kraut-control/settings"
    assert isinstance(full["active_entries"][0], dict)
    assert isinstance(full["tent_contexts"][0], dict)
    assert isinstance(full["setup_advisor"][0], dict)


def test_build_field_guide_view_layout_and_forwarding() -> None:
    """View builder produces a valid Lovelace sections view forwarding card options cleanly."""
    view_en = build_field_guide_view(
        language=None,
        active_phase=GrowthPhase.SEEDLING,
        active_substrate=SubstrateType.STANDARD_SOIL,
        active_genetics=GeneticsType.PHOTOPERIOD,
        autoflower_hours_on=20.0,
        settings_view_path=" /kraut-control/settings ",
        show_icon_and_title=False,
    )
    _assert_strict_json(view_en)
    assert view_en["type"] == "sections"
    assert view_en["title"] == "Field Guide"
    assert view_en["path"] == FIELD_GUIDE_VIEW_PATH
    assert view_en["icon"] == "mdi:book-open-variant"
    assert view_en["show_icon_and_title"] is False
    assert view_en["max_columns"] == 2
    assert len(view_en["sections"]) == 1
    grid = view_en["sections"][0]
    assert grid["type"] == "grid"
    assert grid["column_span"] == 2
    assert len(grid["cards"]) == 1
    card = grid["cards"][0]
    assert_matches_typeddict(card, FieldGuideConfig, label="fg_view.card")
    assert card["autoflower_hours_on"] == 20.0
    assert card["settings_view_path"] == "/kraut-control/settings"

    view_de = build_field_guide_view(language="de", show_icon_and_title=True)
    assert view_de["title"] == "Kraut-Guide"
    assert view_de["show_icon_and_title"] is True
