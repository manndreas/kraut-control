"""Localized horticultural Field Guide metadata and dashboard cards for KrautControl.

All numeric climate, DLI/PPFD, and substrate targets are derived directly from
``PHASE_PROFILES`` and ``SUBSTRATE_PROFILES`` so dashboard guidance never drifts
from the control engine. All human-readable strings come from ``locale/<lang>.json``
via :mod:`custom_components.kraut_control.i18n`.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from functools import partial
from typing import TYPE_CHECKING, Any, Final, TypedDict

if TYPE_CHECKING:
    DOCS_GUIDE_BASE_URL: str

from ..const import (
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    docs_guide_base_url,
    docs_hardware_recipes_url,
)
from ..engine.models import EffectivePhaseTargets, GeneticsType, GrowthPhase, SubstrateType
from ..engine.profiles import (
    PHASE_PROFILES,
    SUBSTRATE_PROFILES,
    ppfd_from_dli,
    resolve_effective_targets,
)
from ..i18n import (
    available_locales,
    format_band,
    format_number,
    normalize_language,
    t,
    t_list,
)
from .const import FIELD_GUIDE_VIEW_PATH, FRONTEND_FIELD_GUIDE_LOCALE_URL
from .schemas import (
    PhaseTipDeviation,
    PhaseTipSubstrateNote,
    PhaseTipTarget,
)


def _inline_label(value: str) -> str:
    """Normalize a user-defined display label to a single trimmed Markdown-safe line."""
    return " ".join(value.splitlines()).strip()


@dataclass(frozen=True, slots=True)
class ChapterMeta:
    """Language-neutral handbook chapter identifier and number."""

    key: str
    number: str


CHAPTERS: Final[tuple[ChapterMeta, ...]] = (
    ChapterMeta(key="planning", number="00"),
    ChapterMeta(key="genetics", number="01"),
    ChapterMeta(key="light", number="02"),
    ChapterMeta(key="climate", number="03"),
    ChapterMeta(key="substrates", number="04"),
    ChapterMeta(key="nutrients", number="05"),
    ChapterMeta(key="training", number="06"),
    ChapterMeta(key="diagnostics", number="07"),
    ChapterMeta(key="harvest", number="08"),
    ChapterMeta(key="science", number="09"),
    ChapterMeta(key="physics", number="10"),
)

_CHAPTER_MAP: Final[dict[str, ChapterMeta]] = {ch.key: ch for ch in CHAPTERS}

_PHASE_CHAPTER: Final[dict[GrowthPhase, str]] = {
    GrowthPhase.SEEDLING: "genetics",
    GrowthPhase.EARLY_VEG: "light",
    GrowthPhase.LATE_VEG: "training",
    GrowthPhase.STRETCH: "climate",
    GrowthPhase.EARLY_FLOWER: "nutrients",
    GrowthPhase.LATE_FLOWER: "harvest",
    GrowthPhase.DRYING: "harvest",
    GrowthPhase.CURING: "harvest",
}


def normalize_guide_language(language: str | None) -> str:
    """Normalize a Home Assistant language code to a supported runtime locale."""
    return normalize_language(language)


def chapter_file(chapter_key: str, language: str) -> str:
    """Return localized Markdown filename for ``chapter_key``."""
    # Validate against CHAPTERS so unknown keys fail fast with KeyError.
    _ = _CHAPTER_MAP[chapter_key]
    return t(language, f"guide.chapters.{chapter_key}.file")


def chapter_title(chapter_key: str, language: str) -> str:
    """Return localized chapter title for ``chapter_key``."""
    # Validate against CHAPTERS so unknown keys fail fast with KeyError.
    _ = _CHAPTER_MAP[chapter_key]
    return t(language, f"guide.chapters.{chapter_key}.title")


def chapter_url(chapter_key: str, language: str) -> str:
    """Return the GitHub Markdown URL for ``chapter_key`` in ``language``."""
    lang = normalize_language(language)
    return f"{docs_guide_base_url()}/{lang}/{chapter_file(chapter_key, lang)}"


def serialize_phase_reference(
    *,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
) -> list[dict[str, Any]]:
    """Serialize built-in ``PHASE_PROFILES`` (with effective AKF/auto scaling) for frontend cards."""
    locales = available_locales()
    rows: list[dict[str, Any]] = []
    for phase, prof in PHASE_PROFILES.items():
        eff_photo = resolve_effective_targets(
            prof,
            genetics=GeneticsType.PHOTOPERIOD,
            carbon_filter_installed=carbon_filter_installed,
            propagation_dome_used=propagation_dome_used,
        )
        eff_auto = resolve_effective_targets(
            prof,
            genetics=GeneticsType.AUTOFLOWER,
            autoflower_hours_on=autoflower_hours_on,
            carbon_filter_installed=carbon_filter_installed,
            propagation_dome_used=propagation_dome_used,
        )
        dli = prof.target_dli_mol_m2_d
        ppfd_18 = (
            [
                round(ppfd_from_dli(dli.low, DEFAULT_AUTOFLOWER_HOURS_ON)),
                round(ppfd_from_dli(dli.high, DEFAULT_AUTOFLOWER_HOURS_ON)),
            ]
            if dli is not None
            else None
        )
        ppfd_auto = (
            [round(eff_auto.target_ppfd_umol.low), round(eff_auto.target_ppfd_umol.high)]
            if eff_auto.target_ppfd_umol is not None
            else None
        )
        ppfd_12 = (
            [round(ppfd_from_dli(dli.low, 12.0)), round(ppfd_from_dli(dli.high, 12.0))]
            if dli is not None and prof.photoperiod_hours_on == 12.0
            else None
        )
        rows.append(
            {
                "phase": phase.value,
                "names": {loc: t(loc, f"phases.{phase.value}") for loc in locales},
                "photoperiod_h": prof.photoperiod_hours_on,
                "autoflower_h": eff_auto.hours_on,
                "day_temp_c": [prof.day_temp_c.low, prof.day_temp_c.high],
                "night_temp_c": [prof.night_temp_c.low, prof.night_temp_c.high],
                # Expose both AKF-clipped and raw profile RH bands so the UI can flag the cap.
                "target_rh_pct": [eff_photo.target_rh_pct.low, eff_photo.target_rh_pct.high],
                "unclipped_rh_pct": [prof.target_rh_pct.low, prof.target_rh_pct.high],
                "akf_rh_cap_active": eff_photo.akf_rh_cap_active,
                "hard_max_rh_pct": eff_photo.effective_max_rh_pct,
                "leaf_vpd_kpa": (
                    [prof.target_leaf_vpd_kpa.low, prof.target_leaf_vpd_kpa.high]
                    if prof.target_leaf_vpd_kpa is not None
                    else None
                ),
                "dli_mol_m2_d": [dli.low, dli.high] if dli is not None else None,
                "ppfd_18h": ppfd_18,
                "ppfd_auto": ppfd_auto,
                "ppfd_12h": ppfd_12,
                "dew_point_spread_c": prof.min_dew_point_spread_c,
                "default_light_pct": prof.default_light_intensity_pct,
            }
        )
    return rows


def serialize_substrate_reference() -> list[dict[str, Any]]:
    """Serialize built-in ``SUBSTRATE_PROFILES`` & pH/EC windows for the frontend card."""
    locales = available_locales()
    rows: list[dict[str, Any]] = []
    for sub_type, prof in SUBSTRATE_PROFILES.items():
        base = f"guide.substrates.{sub_type.value}"
        rows.append(
            {
                "substrate": sub_type.value,
                "names": {loc: t(loc, f"{base}.name") for loc in locales},
                "veg_vwc_pct": [prof.veg_vwc_pct.low, prof.veg_vwc_pct.high],
                "flower_vwc_pct": [prof.flower_vwc_pct.low, prof.flower_vwc_pct.high],
                "pulse_seconds": prof.pulse_seconds,
                "soak_minutes": prof.soak_minutes,
                "lights_on_delay_min": prof.post_lights_on_delay_minutes,
                "lights_off_cutoff_min": prof.pre_lights_off_cutoff_minutes,
                "i18n": {
                    loc: {
                        "ph_range": t(loc, f"{base}.ph_range"),
                        "ec_veg": t(loc, f"{base}.ec_veg"),
                        "ec_flower": t(loc, f"{base}.ec_flower"),
                    }
                    for loc in locales
                },
            }
        )
    return rows


def _fmt_schedule(hours_on: float, lang: str) -> str:
    hours_off = max(0.0, round(24.0 - hours_on, 1))
    return f"{format_number(hours_on, lang)}/{format_number(hours_off, lang)}"


def _fmt_seconds(value: float, loc: str) -> str:
    return f"{format_number(value, loc)} s"


def _fmt_pct(value: float, loc: str) -> str:
    return f"{format_number(value, loc)}%"


def _fmt_named_deviation(key: str, name: str, loc: str) -> str:
    return t(loc, key, name=name)


def _build_deviation(
    *,
    key: str,
    label_fn: Callable[[str], str],
    recommended_fn: Callable[[str], str],
    configured_fn: Callable[[str], str],
    source_fn: Callable[[str], str],
) -> dict[str, Any]:
    return {
        "key": key,
        "i18n": {
            loc: {
                "label": label_fn(loc),
                "recommended": recommended_fn(loc),
                "configured": configured_fn(loc),
                "source": source_fn(loc),
            }
            for loc in available_locales()
        },
    }


def compute_tent_guide_deviations(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType,
    effective_targets: EffectivePhaseTargets,
    custom_recipe_name: str | None = None,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    day_leaf_offset_c: float = DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    night_leaf_offset_c: float = DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    irrigation_pulses: Sequence[tuple[str, SubstrateType, float]] = (),
    curing_burp_thresholds: Sequence[tuple[str, float]] = (),
) -> list[dict[str, Any]]:
    """Return localized deviation records whenever a tent differs from built-in recommendations."""
    baseline = resolve_effective_targets(
        phase,
        genetics=genetics,
        autoflower_hours_on=DEFAULT_AUTOFLOWER_HOURS_ON,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
    )

    clean_recipe = _inline_label(custom_recipe_name) if custom_recipe_name else None

    def _target_source(loc: str) -> str:
        if clean_recipe:
            return t(loc, "guide.deviations.source_recipe", name=clean_recipe)
        return t(loc, "guide.deviations.source_offset")

    def _photo_source(loc: str) -> str:
        if clean_recipe:
            return t(loc, "guide.deviations.source_recipe", name=clean_recipe)
        return t(loc, "guide.deviations.source_autoflower")

    items: list[dict[str, Any]] = []

    if round(effective_targets.hours_on, 1) != round(baseline.hours_on, 1):
        items.append(
            _build_deviation(
                key="photoperiod",
                label_fn=lambda loc: t(loc, "guide.deviations.photoperiod"),
                recommended_fn=lambda loc: _fmt_schedule(baseline.hours_on, loc),
                configured_fn=lambda loc: _fmt_schedule(effective_targets.hours_on, loc),
                source_fn=_photo_source,
            )
        )

    if (
        round(effective_targets.day_temp_c.low, 2),
        round(effective_targets.day_temp_c.high, 2),
    ) != (
        round(baseline.day_temp_c.low, 2),
        round(baseline.day_temp_c.high, 2),
    ):
        items.append(
            _build_deviation(
                key="day_temp",
                label_fn=lambda loc: t(loc, "guide.deviations.day_temp"),
                recommended_fn=lambda loc: (
                    f"{format_band(baseline.day_temp_c.low, baseline.day_temp_c.high, loc)} °C"
                ),
                configured_fn=lambda loc: (
                    f"{format_band(effective_targets.day_temp_c.low, effective_targets.day_temp_c.high, loc)} °C"
                ),
                source_fn=_target_source,
            )
        )

    if (
        round(effective_targets.night_temp_c.low, 2),
        round(effective_targets.night_temp_c.high, 2),
    ) != (
        round(baseline.night_temp_c.low, 2),
        round(baseline.night_temp_c.high, 2),
    ):
        items.append(
            _build_deviation(
                key="night_temp",
                label_fn=lambda loc: t(loc, "guide.deviations.night_temp"),
                recommended_fn=lambda loc: (
                    f"{format_band(baseline.night_temp_c.low, baseline.night_temp_c.high, loc)} °C"
                ),
                configured_fn=lambda loc: (
                    f"{format_band(effective_targets.night_temp_c.low, effective_targets.night_temp_c.high, loc)} °C"
                ),
                source_fn=_target_source,
            )
        )

    if (
        round(effective_targets.target_rh_pct.low, 2),
        round(effective_targets.target_rh_pct.high, 2),
    ) != (
        round(baseline.target_rh_pct.low, 2),
        round(baseline.target_rh_pct.high, 2),
    ):
        items.append(
            _build_deviation(
                key="target_rh",
                label_fn=lambda loc: t(loc, "guide.deviations.target_rh"),
                recommended_fn=lambda loc: (
                    f"{format_band(baseline.target_rh_pct.low, baseline.target_rh_pct.high, loc)}%"
                ),
                configured_fn=lambda loc: (
                    f"{format_band(effective_targets.target_rh_pct.low, effective_targets.target_rh_pct.high, loc)}%"
                ),
                source_fn=_target_source,
            )
        )

    eff_vpd = effective_targets.target_leaf_vpd_kpa
    base_vpd = baseline.target_leaf_vpd_kpa
    eff_vpd_key = (round(eff_vpd.low, 2), round(eff_vpd.high, 2)) if eff_vpd is not None else None
    base_vpd_key = (
        (round(base_vpd.low, 2), round(base_vpd.high, 2)) if base_vpd is not None else None
    )
    if eff_vpd_key != base_vpd_key:
        items.append(
            _build_deviation(
                key="leaf_vpd",
                label_fn=lambda loc: t(loc, "guide.deviations.leaf_vpd"),
                recommended_fn=lambda loc: (
                    f"{format_band(base_vpd.low, base_vpd.high, loc, decimals=2)} kPa"
                    if base_vpd is not None
                    else "—"
                ),
                configured_fn=lambda loc: (
                    f"{format_band(eff_vpd.low, eff_vpd.high, loc, decimals=2)} kPa"
                    if eff_vpd is not None
                    else "—"
                ),
                source_fn=_target_source,
            )
        )

    if (
        round(day_leaf_offset_c, 2) != DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        or round(night_leaf_offset_c, 2) != DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
    ):
        items.append(
            _build_deviation(
                key="leaf_temp_offset",
                label_fn=lambda loc: t(loc, "guide.deviations.leaf_temp_offset"),
                recommended_fn=lambda loc: (
                    f"{format_number(DEFAULT_DAY_LEAF_TEMP_OFFSET_C, loc)}° / "
                    f"{format_number(DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C, loc)} °C"
                ),
                configured_fn=lambda loc: (
                    f"{format_number(day_leaf_offset_c, loc)}° / "
                    f"{format_number(night_leaf_offset_c, loc)} °C"
                ),
                source_fn=lambda loc: t(loc, "guide.deviations.source_options"),
            )
        )

    # Use functools.partial (not lambdas) inside these loops to avoid late-binding capture.
    for zone_name, sub_type, pulse_s in irrigation_pulses:
        std_pulse = float(SUBSTRATE_PROFILES[sub_type].pulse_seconds)
        if round(pulse_s, 1) != std_pulse:
            safe_zone = _inline_label(zone_name)
            items.append(
                _build_deviation(
                    key="irrigation_pulse",
                    label_fn=partial(
                        _fmt_named_deviation, "guide.deviations.irrigation_pulse", safe_zone
                    ),
                    recommended_fn=partial(_fmt_seconds, std_pulse),
                    configured_fn=partial(_fmt_seconds, pulse_s),
                    source_fn=lambda loc: t(loc, "guide.deviations.source_zone"),
                )
            )

    for jar_name, burp_rh in curing_burp_thresholds:
        if round(burp_rh, 1) != DEFAULT_CURING_JAR_BURP_RH_PCT:
            safe_jar = _inline_label(jar_name)
            items.append(
                _build_deviation(
                    key="curing_burp",
                    label_fn=partial(
                        _fmt_named_deviation, "guide.deviations.curing_burp", safe_jar
                    ),
                    recommended_fn=partial(_fmt_pct, DEFAULT_CURING_JAR_BURP_RH_PCT),
                    configured_fn=partial(_fmt_pct, burp_rh),
                    source_fn=lambda loc: t(loc, "guide.deviations.source_jar"),
                )
            )

    return items


class PhaseTipContent(TypedDict):
    """Structured + Markdown phase-tip body shared by cockpit and WS responses."""

    language: str
    heading: str
    phase_title: str
    custom_recipe_name: str | None
    targets_label: str
    targets_summary: str
    targets: list[PhaseTipTarget]
    deviates_label: str
    rec_short: str
    deviations: list[PhaseTipDeviation]
    tips: list[str]
    substrate_tips: list[PhaseTipSubstrateNote]
    chapter_label: str
    chapter_url: str
    field_guide_path: str
    markdown: str


def build_phase_tip_payload(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType,
    substrates: Sequence[SubstrateType],
    language: str,
    effective_targets: EffectivePhaseTargets | None = None,
    custom_recipe_name: str | None = None,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    day_leaf_offset_c: float = DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    night_leaf_offset_c: float = DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    irrigation_pulses: Sequence[tuple[str, SubstrateType, float]] = (),
    curing_burp_thresholds: Sequence[tuple[str, float]] = (),
) -> PhaseTipContent:
    """Build structured + Markdown phase & substrate tips for cockpit and live cards."""
    lang = normalize_language(language)
    targets = effective_targets or resolve_effective_targets(
        phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
    )
    base_title = t(lang, f"phases.{phase.value}")
    clean_recipe = _inline_label(custom_recipe_name) if custom_recipe_name else None
    phase_title = f"{base_title} ({clean_recipe})" if clean_recipe else base_title

    rh_unit = t(lang, "format.rh_unit")
    day_temp_str = f"{format_band(targets.day_temp_c.low, targets.day_temp_c.high, lang)} °C"
    rh_str = (
        f"{format_band(targets.target_rh_pct.low, targets.target_rh_pct.high, lang)}% {rh_unit}"
    )
    target_parts: list[str] = [day_temp_str, rh_str]
    temp_target: PhaseTipTarget = {
        "key": "temp",
        "label": t(lang, "guide.ui.target_temp"),
        "value": day_temp_str,
    }
    if (round(targets.night_temp_c.low, 2), round(targets.night_temp_c.high, 2)) != (
        round(targets.day_temp_c.low, 2),
        round(targets.day_temp_c.high, 2),
    ):
        night_band = format_band(targets.night_temp_c.low, targets.night_temp_c.high, lang)
        temp_target["detail"] = f"{t(lang, 'guide.ui.night_prefix')} {night_band} °C"
    elif targets.hours_on <= 0:
        temp_target["detail"] = t(lang, "guide.ui.dark_24h")
    structured_targets: list[PhaseTipTarget] = [
        temp_target,
        {
            "key": "rh",
            "label": t(lang, "guide.ui.target_rh"),
            "value": rh_str,
            "detail": (
                f"{t(lang, 'guide.ui.max_prefix')} "
                f"{format_number(targets.effective_max_rh_pct, lang)}% {rh_unit}"
            ),
        },
    ]
    if targets.target_leaf_vpd_kpa is not None:
        vpd_band = format_band(
            targets.target_leaf_vpd_kpa.low,
            targets.target_leaf_vpd_kpa.high,
            lang,
            decimals=2,
        )
        target_parts.append(f"VPD {vpd_band} kPa")
        structured_targets.append(
            {
                "key": "vpd",
                "label": t(lang, "guide.ui.target_vpd"),
                "value": f"{vpd_band} kPa",
            }
        )
    if targets.target_dli_mol_m2_d is not None and targets.target_ppfd_umol is not None:
        dli_band = format_band(
            targets.target_dli_mol_m2_d.low,
            targets.target_dli_mol_m2_d.high,
            lang,
        )
        ppfd_lo = round(targets.target_ppfd_umol.low)
        ppfd_hi = round(targets.target_ppfd_umol.high)
        target_parts.append(f"DLI {dli_band} ({ppfd_lo}–{ppfd_hi} µmol/m²/s)")
        structured_targets.append(
            {
                "key": "dli",
                "label": t(lang, "guide.ui.target_dli"),
                "value": f"{dli_band} mol/m²/d",
                "detail": f"{ppfd_lo}–{ppfd_hi} µmol/m²/s",
            }
        )

    deviations_raw = compute_tent_guide_deviations(
        phase,
        genetics=genetics,
        effective_targets=targets,
        custom_recipe_name=custom_recipe_name,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
        day_leaf_offset_c=day_leaf_offset_c,
        night_leaf_offset_c=night_leaf_offset_c,
        irrigation_pulses=irrigation_pulses,
        curing_burp_thresholds=curing_burp_thresholds,
    )
    deviations: list[PhaseTipDeviation] = [
        {
            "label": d["i18n"][lang]["label"],
            "configured": d["i18n"][lang]["configured"],
            "recommended": d["i18n"][lang]["recommended"],
            "source": d["i18n"][lang]["source"],
        }
        for d in deviations_raw
    ]

    tips = list(t_list(lang, f"guide.phase_guidance.{phase.value}"))
    ch_key = _PHASE_CHAPTER[phase]
    ch_meta = _CHAPTER_MAP[ch_key]
    ch_title = chapter_title(ch_key, lang)
    ch_url = chapter_url(ch_key, lang)
    targets_label = t(lang, "guide.ui.targets_label")
    targets_summary = " · ".join(target_parts)
    deviates_label = t(lang, "guide.ui.deviates_label")
    rec_short = t(lang, "guide.ui.rec_short")
    chapter_label = f"{t(lang, 'guide.ui.read_full')}: {ch_meta.number} — {ch_title}"

    lines: list[str] = [
        f"**{phase_title}** · {targets_label}: `{targets_summary}`",
    ]
    if deviations:
        dev_summary = " · ".join(
            f"{d['label']} `{d['configured']}` ({rec_short} `{d['recommended']}`, {d['source']})"
            for d in deviations
        )
        lines.append(f"*{deviates_label}:* {dev_summary}")
    lines.extend(["", *(f"- {tip}" for tip in tips)])

    seen_subs: list[SubstrateType] = []
    for sub in substrates:
        if sub not in seen_subs:
            seen_subs.append(sub)
    substrate_tips: list[PhaseTipSubstrateNote] = []
    substrate_label = t(lang, "guide.ui.substrate_label")
    for sub in seen_subs:
        sub_prof = SUBSTRATE_PROFILES[sub]
        is_flower = phase in (
            GrowthPhase.STRETCH,
            GrowthPhase.EARLY_FLOWER,
            GrowthPhase.LATE_FLOWER,
        )
        vwc = sub_prof.flower_vwc_pct if is_flower else sub_prof.veg_vwc_pct
        sub_name = t(lang, f"guide.substrates.{sub.value}.name")
        sub_tip = t(lang, f"guide.substrates.{sub.value}.tip")
        vwc_band = format_band(vwc.low, vwc.high, lang)
        substrate_tips.append(
            {
                "label": substrate_label,
                "name": sub_name,
                "vwc_band": vwc_band,
                "tip": sub_tip,
            }
        )
        lines.append(f"- **{substrate_label} ({sub_name}, VWC `{vwc_band}%`):** {sub_tip}")

    lines.extend(["", f"[{chapter_label}]({ch_url})"])
    return {
        "language": lang,
        "heading": cockpit_guide_heading(lang),
        "phase_title": phase_title,
        "custom_recipe_name": clean_recipe,
        "targets_label": targets_label,
        "targets_summary": targets_summary,
        "targets": structured_targets,
        "deviates_label": deviates_label,
        "rec_short": rec_short,
        "deviations": deviations,
        "tips": tips,
        "substrate_tips": substrate_tips,
        "chapter_label": chapter_label,
        "chapter_url": ch_url,
        "field_guide_path": FIELD_GUIDE_VIEW_PATH,
        "markdown": "\n".join(lines),
    }


def build_phase_tip_markdown(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType,
    substrates: Sequence[SubstrateType],
    language: str,
    effective_targets: EffectivePhaseTargets | None = None,
    custom_recipe_name: str | None = None,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    day_leaf_offset_c: float = DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    night_leaf_offset_c: float = DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    irrigation_pulses: Sequence[tuple[str, SubstrateType, float]] = (),
    curing_burp_thresholds: Sequence[tuple[str, float]] = (),
) -> str:
    """Build concise phase- & substrate-contextual Markdown tips for a growbox cockpit."""
    payload = build_phase_tip_payload(
        phase,
        genetics=genetics,
        substrates=substrates,
        language=language,
        effective_targets=effective_targets,
        custom_recipe_name=custom_recipe_name,
        autoflower_hours_on=autoflower_hours_on,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
        day_leaf_offset_c=day_leaf_offset_c,
        night_leaf_offset_c=night_leaf_offset_c,
        irrigation_pulses=irrigation_pulses,
        curing_burp_thresholds=curing_burp_thresholds,
    )
    return str(payload["markdown"])


def build_field_guide_card_config(
    *,
    language: str,
    active_phase: GrowthPhase | None = None,
    active_substrate: SubstrateType | None = None,
    active_genetics: GeneticsType | None = None,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    active_entries: Sequence[dict[str, Any]] | None = None,
    live_telemetry: dict[str, float] | None = None,
    tent_contexts: Sequence[dict[str, Any]] | None = None,
    setup_advisor: Sequence[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build configuration for ``custom:kraut-control-field-guide-card``."""
    lang = normalize_language(language)
    card: dict[str, Any] = {
        "type": "custom:kraut-control-field-guide-card",
        "language": lang,
        "available_locales": list(available_locales()),
        "locale_base_url": FRONTEND_FIELD_GUIDE_LOCALE_URL,
        "docs_base_url": docs_guide_base_url(),
        "phases": serialize_phase_reference(
            autoflower_hours_on=autoflower_hours_on,
            carbon_filter_installed=carbon_filter_installed,
            propagation_dome_used=propagation_dome_used,
        ),
        "substrates": serialize_substrate_reference(),
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if active_phase is not None:
        card["active_phase"] = active_phase.value
    if active_substrate is not None:
        card["active_substrate"] = active_substrate.value
    if active_genetics is not None:
        card["active_genetics"] = active_genetics.value
    if round(autoflower_hours_on, 1) != DEFAULT_AUTOFLOWER_HOURS_ON:
        card["autoflower_hours_on"] = round(autoflower_hours_on, 1)
    if active_entries:
        card["active_entries"] = list(active_entries)
    if live_telemetry:
        card["live_telemetry"] = dict(live_telemetry)
    if tent_contexts:
        card["tent_contexts"] = list(tent_contexts)
    if setup_advisor:
        card["setup_advisor"] = list(setup_advisor)
        card["hardware_recipes_url"] = docs_hardware_recipes_url()
    return card


def build_field_guide_view(
    *,
    language: str,
    active_phase: GrowthPhase | None = None,
    active_substrate: SubstrateType | None = None,
    active_genetics: GeneticsType | None = None,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    active_entries: Sequence[dict[str, Any]] | None = None,
    live_telemetry: dict[str, float] | None = None,
    tent_contexts: Sequence[dict[str, Any]] | None = None,
    setup_advisor: Sequence[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build the dedicated ``Field Guide`` Lovelace sections view."""
    lang = normalize_language(language)
    sections: list[dict[str, Any]] = [
        {
            "type": "grid",
            "column_span": 2,
            "cards": [
                build_field_guide_card_config(
                    language=lang,
                    active_phase=active_phase,
                    active_substrate=active_substrate,
                    active_genetics=active_genetics,
                    autoflower_hours_on=autoflower_hours_on,
                    carbon_filter_installed=carbon_filter_installed,
                    propagation_dome_used=propagation_dome_used,
                    active_entries=active_entries,
                    live_telemetry=live_telemetry,
                    tent_contexts=tent_contexts,
                    setup_advisor=setup_advisor,
                ),
            ],
        },
    ]
    return {
        "type": "sections",
        "title": t(lang, "guide.ui.view_title"),
        "path": FIELD_GUIDE_VIEW_PATH,
        "icon": "mdi:book-open-variant",
        "show_icon_and_title": True,
        "max_columns": 2,
        "sections": sections,
    }


if not TYPE_CHECKING:

    def __getattr__(name: str) -> str:
        """Lazily expose release-pinned docs URL constant without import-time disk I/O."""
        if name == "DOCS_GUIDE_BASE_URL":
            return docs_guide_base_url()
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def cockpit_guide_heading(language: str) -> str:
    """Return localized heading for the contextual cockpit Field Guide section."""
    return t(language, "guide.ui.cockpit_heading")
