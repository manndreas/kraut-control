"""Localized horticultural Field Guide metadata and dashboard cards for KrautControl.

All numeric climate, DLI/PPFD, and substrate targets are derived directly from
``PHASE_PROFILES`` and ``SUBSTRATE_PROFILES`` so dashboard guidance never drifts
from the control engine. All human-readable strings come from ``locale/<lang>.json``
via :mod:`custom_components.kraut_control.i18n`.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from functools import partial
from types import MappingProxyType
from typing import Any, Final, TypedDict

from ..coercion import is_finite_number, opt_str, strict_finite_float
from ..const import (
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
)
from ..docs_links import docs_guide_base_url, docs_hardware_recipes_url
from ..engine.models import (
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    RangeBand,
    SubstrateType,
)
from ..engine.profiles import (
    PHASE_PROFILES,
    SUBSTRATE_PROFILES,
    ppfd_from_dli,
    resolve_effective_targets,
)
from ..i18n import (
    available_locales,
    format_band,
    format_int,
    format_number,
    format_percent,
    format_unit,
    normalize_language,
    t,
    t_list,
)
from .const import FIELD_GUIDE_VIEW_PATH, FRONTEND_FIELD_GUIDE_LOCALE_URL
from .schemas import (
    LiveTelemetrySnapshot,
    PhaseTipDeviation,
    PhaseTipSubstrateNote,
    PhaseTipTarget,
)

__all__ = [
    "CHAPTERS",
    "ChapterMeta",
    "PhaseTipContent",
    "build_field_guide_card_config",
    "build_field_guide_view",
    "build_phase_tip_payload",
    "chapter_file",
    "chapter_title",
    "chapter_url",
    "cockpit_guide_heading",
    "compute_tent_guide_deviations",
    "serialize_phase_reference",
    "serialize_substrate_reference",
]

_AUTOFLOWER_MIN_HOURS_ON: Final = 1.0
_AUTOFLOWER_MAX_HOURS_ON: Final = 24.0
_HOURS_PER_DAY: Final = 24.0
_FLOWER_PHOTOPERIOD_HOURS_ON: Final = 12.0
_MISSING_VALUE_DISPLAY: Final = "—"

_POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)
_FLOWER_VWC_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER}
)
_LIVE_TELEMETRY_KEYS: Final[frozenset[str]] = (
    LiveTelemetrySnapshot.__optional_keys__ | LiveTelemetrySnapshot.__required_keys__
)


def _inline_label(value: str) -> str:
    """Normalize a user-defined display label to a single trimmed Markdown-safe line."""
    return " ".join(value.split())


def _opt_inline_label(value: object) -> str | None:
    """Return a normalized single-line display label, or ``None`` when blank/non-string."""
    text = opt_str(value)
    return _inline_label(text) if text is not None else None


def _finite_or(value: object, default: float) -> float:
    """Return finite ``float`` without ``-0.0``, or ``default`` when non-finite/bool."""
    parsed = strict_finite_float(value)
    return parsed + 0.0 if parsed is not None else default


def _sanitize_autoflower_hours(value: object) -> float:
    """Clamp finite autoflower photoperiod hours into ``[1.0, 24.0]`` with default fallback."""
    parsed = strict_finite_float(value)
    if parsed is None:
        return DEFAULT_AUTOFLOWER_HOURS_ON
    clamped = min(_AUTOFLOWER_MAX_HOURS_ON, max(_AUTOFLOWER_MIN_HOURS_ON, parsed))
    return round(clamped, 1) + 0.0


def _sanitize_live_telemetry(
    live_telemetry: Mapping[str, object] | None,
) -> dict[str, int | float]:
    """Copy schema-declared live telemetry fields with finite numeric values (no ``-0.0``)."""
    if not live_telemetry:
        return {}
    sanitized: dict[str, int | float] = {}
    for key, raw_val in live_telemetry.items():
        if key not in _LIVE_TELEMETRY_KEYS or not is_finite_number(raw_val):
            continue
        # Preserve int values (e.g. rounded RH/PPFD) while normalizing float -0.0 to 0.0.
        sanitized[key] = raw_val if isinstance(raw_val, int) else raw_val + 0.0
    return sanitized


@dataclass(frozen=True, slots=True)
class ChapterMeta:
    """Language-neutral handbook chapter identifier and number."""

    key: str
    number: str


CHAPTERS: Final[tuple[ChapterMeta, ...]] = (
    ChapterMeta(key="planning", number="00"),
    ChapterMeta(key="genetics", number="01"),
    ChapterMeta(key="propagation", number="02"),
    ChapterMeta(key="light", number="03"),
    ChapterMeta(key="climate", number="04"),
    ChapterMeta(key="substrates", number="05"),
    ChapterMeta(key="nutrients", number="06"),
    ChapterMeta(key="training", number="07"),
    ChapterMeta(key="diagnostics", number="08"),
    ChapterMeta(key="harvest", number="09"),
    ChapterMeta(key="terpenes", number="10"),
    ChapterMeta(key="processing", number="11"),
    ChapterMeta(key="ecs", number="12"),
    ChapterMeta(key="history", number="13"),
    ChapterMeta(key="science", number="14"),
    ChapterMeta(key="physics", number="15"),
)

_CHAPTER_MAP: Final[Mapping[str, ChapterMeta]] = MappingProxyType({ch.key: ch for ch in CHAPTERS})

_PHASE_CHAPTER: Final[Mapping[GrowthPhase, str]] = MappingProxyType(
    {
        GrowthPhase.PROPAGATION: "propagation",
        GrowthPhase.SEEDLING: "genetics",
        GrowthPhase.EARLY_VEG: "light",
        GrowthPhase.LATE_VEG: "training",
        GrowthPhase.STRETCH: "climate",
        GrowthPhase.EARLY_FLOWER: "nutrients",
        GrowthPhase.LATE_FLOWER: "harvest",
        GrowthPhase.DRYING: "harvest",
        GrowthPhase.CURING: "harvest",
    }
)


def chapter_file(chapter_key: str, language: str | None) -> str:
    """Return localized Markdown filename for ``chapter_key``."""
    # Validate against CHAPTERS so unknown keys fail fast with KeyError.
    _ = _CHAPTER_MAP[chapter_key]
    return t(language, f"guide.chapters.{chapter_key}.file")


def chapter_title(chapter_key: str, language: str | None) -> str:
    """Return localized chapter title for ``chapter_key``."""
    # Validate against CHAPTERS so unknown keys fail fast with KeyError.
    _ = _CHAPTER_MAP[chapter_key]
    return t(language, f"guide.chapters.{chapter_key}.title")


def chapter_url(chapter_key: str, language: str | None) -> str:
    """Return the GitHub Markdown URL for ``chapter_key`` in ``language``."""
    lang = normalize_language(language)
    return f"{docs_guide_base_url()}/{lang}/{chapter_file(chapter_key, lang)}"


def _round_ppfd_band(dli: RangeBand, hours_on: float) -> list[int]:
    """Convert a DLI ``RangeBand`` at ``hours_on`` into rounded integer PPFD bounds."""
    return [
        round(ppfd_from_dli(dli.low, hours_on)),
        round(ppfd_from_dli(dli.high, hours_on)),
    ]


def serialize_phase_reference(
    *,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
) -> list[dict[str, object]]:
    """Serialize built-in ``PHASE_PROFILES`` (with effective AKF/auto scaling) for frontend cards."""
    locales = available_locales()
    safe_auto_hours = _sanitize_autoflower_hours(autoflower_hours_on)
    akf_installed = bool(carbon_filter_installed)
    dome_used = bool(propagation_dome_used)
    rows: list[dict[str, object]] = []
    for phase, prof in PHASE_PROFILES.items():
        eff_photo = resolve_effective_targets(
            prof,
            genetics=GeneticsType.PHOTOPERIOD,
            carbon_filter_installed=akf_installed,
            propagation_dome_used=dome_used,
        )
        eff_auto = resolve_effective_targets(
            prof,
            genetics=GeneticsType.AUTOFLOWER,
            autoflower_hours_on=safe_auto_hours,
            carbon_filter_installed=akf_installed,
            propagation_dome_used=dome_used,
        )
        dli = prof.target_dli_mol_m2_d
        ppfd_18 = _round_ppfd_band(dli, DEFAULT_AUTOFLOWER_HOURS_ON) if dli is not None else None
        ppfd_auto = (
            [round(eff_auto.target_ppfd_umol.low), round(eff_auto.target_ppfd_umol.high)]
            if eff_auto.target_ppfd_umol is not None
            else None
        )
        ppfd_12 = (
            _round_ppfd_band(dli, _FLOWER_PHOTOPERIOD_HOURS_ON)
            if dli is not None and prof.photoperiod_hours_on == _FLOWER_PHOTOPERIOD_HOURS_ON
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
                "unclipped_hard_max_rh_pct": prof.hard_max_rh_pct,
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
    rows: list[dict[str, object]] = []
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


class _DeviationLocaleFields(TypedDict):
    """Fully populated localized strings for a single deviation record."""

    label: str
    recommended: str
    configured: str
    source: str


class _LocalizedDeviation(TypedDict):
    """Typed deviation record matching ``DeviationRecord`` with required fields."""

    key: str
    i18n: dict[str, _DeviationLocaleFields]


def _fmt_schedule(hours_on: float, lang: str) -> str:
    """Format a ``hours_on/hours_off`` photoperiod schedule in ``lang``."""
    parsed = strict_finite_float(hours_on)
    if parsed is None:
        return _MISSING_VALUE_DISPLAY
    clamped_on = round(min(_HOURS_PER_DAY, max(0.0, parsed)), 1) + 0.0
    hours_off = max(0.0, round(_HOURS_PER_DAY - clamped_on, 1)) + 0.0
    return f"{format_number(clamped_on, lang)}/{format_number(hours_off, lang)}"


def _fmt_seconds(value: float, loc: str) -> str:
    return format_unit(value, "s", loc)


def _fmt_named_deviation(key: str, name: str, loc: str) -> str:
    return t(loc, key, name=name)


def _fmt_locale_key(key: str, loc: str) -> str:
    return t(loc, key)


def _fmt_temp_band(band: RangeBand, loc: str) -> str:
    return f"{format_band(band.low, band.high, loc)}\u00a0°C"


def _fmt_rh_band(band: RangeBand, loc: str) -> str:
    return f"{format_band(band.low, band.high, loc)}{t(loc, 'format.percent_space')}%"


def _fmt_optional_vpd_band(band: RangeBand | None, loc: str) -> str:
    if band is None:
        return _MISSING_VALUE_DISPLAY
    return f"{format_band(band.low, band.high, loc, decimals=2)}\u00a0kPa"


def _fmt_leaf_offsets(day_offset_c: float, night_offset_c: float, loc: str) -> str:
    return (
        f"{format_number(day_offset_c, loc)}\u00a0°C / {format_number(night_offset_c, loc)}\u00a0°C"
    )


def _band_key(band: RangeBand | None) -> tuple[float, float] | None:
    if band is None:
        return None
    return (round(band.low, 2) + 0.0, round(band.high, 2) + 0.0)


def _bands_equal(a: RangeBand, b: RangeBand) -> bool:
    return _band_key(a) == _band_key(b)


def _build_deviation(
    *,
    key: str,
    label_fn: Callable[[str], str],
    recommended_fn: Callable[[str], str],
    configured_fn: Callable[[str], str],
    source_fn: Callable[[str], str],
) -> _LocalizedDeviation:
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


def _append_axis_band_deviation(
    items: list[_LocalizedDeviation],
    *,
    key: str,
    label_key: str,
    enabled: bool,
    configured: RangeBand,
    baseline: RangeBand,
    fmt_band: Callable[[RangeBand, str], str],
    source_fn: Callable[[str], str],
) -> None:
    if not enabled:
        items.append(
            _build_deviation(
                key=key,
                label_fn=partial(_fmt_locale_key, label_key),
                recommended_fn=partial(fmt_band, baseline),
                configured_fn=partial(_fmt_locale_key, "guide.deviations.axis_off"),
                source_fn=source_fn,
            )
        )
    elif not _bands_equal(configured, baseline):
        items.append(
            _build_deviation(
                key=key,
                label_fn=partial(_fmt_locale_key, label_key),
                recommended_fn=partial(fmt_band, baseline),
                configured_fn=partial(fmt_band, configured),
                source_fn=source_fn,
            )
        )


def _append_photoperiod_deviation(
    items: list[_LocalizedDeviation],
    *,
    effective_targets: EffectivePhaseTargets,
    baseline: EffectivePhaseTargets,
    source_fn: Callable[[str], str],
) -> None:
    eff_hours = strict_finite_float(effective_targets.hours_on)
    if eff_hours is None:
        return
    clamped_eff_hours = round(min(_HOURS_PER_DAY, max(0.0, eff_hours)), 1) + 0.0
    if clamped_eff_hours != round(baseline.hours_on, 1) + 0.0:
        items.append(
            _build_deviation(
                key="photoperiod",
                label_fn=partial(_fmt_locale_key, "guide.deviations.photoperiod"),
                recommended_fn=partial(_fmt_schedule, baseline.hours_on),
                configured_fn=partial(_fmt_schedule, clamped_eff_hours),
                source_fn=source_fn,
            )
        )


def _append_vpd_deviation(
    items: list[_LocalizedDeviation],
    *,
    effective_targets: EffectivePhaseTargets,
    baseline: EffectivePhaseTargets,
    source_fn: Callable[[str], str],
) -> None:
    eff_vpd = effective_targets.target_leaf_vpd_kpa
    base_vpd = baseline.target_leaf_vpd_kpa
    if _band_key(eff_vpd) != _band_key(base_vpd):
        items.append(
            _build_deviation(
                key="leaf_vpd",
                label_fn=partial(_fmt_locale_key, "guide.deviations.leaf_vpd"),
                recommended_fn=partial(_fmt_optional_vpd_band, base_vpd),
                configured_fn=partial(_fmt_optional_vpd_band, eff_vpd),
                source_fn=source_fn,
            )
        )


def _append_leaf_offset_deviation(
    items: list[_LocalizedDeviation],
    *,
    day_leaf_offset_c: float,
    night_leaf_offset_c: float,
) -> None:
    safe_day = _finite_or(day_leaf_offset_c, DEFAULT_DAY_LEAF_TEMP_OFFSET_C)
    safe_night = _finite_or(night_leaf_offset_c, DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C)
    if (
        round(safe_day, 2) != DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        or round(safe_night, 2) != DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
    ):
        items.append(
            _build_deviation(
                key="leaf_temp_offset",
                label_fn=partial(_fmt_locale_key, "guide.deviations.leaf_temp_offset"),
                recommended_fn=partial(
                    _fmt_leaf_offsets,
                    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
                    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
                ),
                configured_fn=partial(_fmt_leaf_offsets, safe_day, safe_night),
                source_fn=partial(_fmt_locale_key, "guide.deviations.source_options"),
            )
        )


def _append_irrigation_deviations(
    items: list[_LocalizedDeviation],
    irrigation_pulses: Sequence[tuple[str, SubstrateType, float]],
) -> None:
    # Use functools.partial (not lambdas) inside loops to avoid late-binding capture.
    for zone_name, sub_type, pulse_s in irrigation_pulses:
        safe_pulse = strict_finite_float(pulse_s)
        if safe_pulse is None:
            continue
        std_pulse = float(SUBSTRATE_PROFILES[sub_type].pulse_seconds)
        if round(safe_pulse, 1) + 0.0 != std_pulse:
            safe_zone = _inline_label(zone_name)
            items.append(
                _build_deviation(
                    key="irrigation_pulse",
                    label_fn=partial(
                        _fmt_named_deviation, "guide.deviations.irrigation_pulse", safe_zone
                    ),
                    recommended_fn=partial(_fmt_seconds, std_pulse),
                    configured_fn=partial(_fmt_seconds, safe_pulse + 0.0),
                    source_fn=partial(_fmt_locale_key, "guide.deviations.source_zone"),
                )
            )


def _append_curing_deviations(
    items: list[_LocalizedDeviation],
    curing_burp_thresholds: Sequence[tuple[str, float]],
) -> None:
    for jar_name, burp_rh in curing_burp_thresholds:
        safe_burp = strict_finite_float(burp_rh)
        if safe_burp is None:
            continue
        if round(safe_burp, 1) + 0.0 != DEFAULT_CURING_JAR_BURP_RH_PCT:
            safe_jar = _inline_label(jar_name)
            items.append(
                _build_deviation(
                    key="curing_burp",
                    label_fn=partial(
                        _fmt_named_deviation, "guide.deviations.curing_burp", safe_jar
                    ),
                    recommended_fn=partial(format_percent, DEFAULT_CURING_JAR_BURP_RH_PCT),
                    configured_fn=partial(format_percent, safe_burp + 0.0),
                    source_fn=partial(_fmt_locale_key, "guide.deviations.source_jar"),
                )
            )


def _compute_deviations_typed(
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
) -> list[_LocalizedDeviation]:
    """Compute strictly typed localized deviation records vs built-in recommendations."""
    baseline = resolve_effective_targets(
        phase,
        genetics=genetics,
        autoflower_hours_on=DEFAULT_AUTOFLOWER_HOURS_ON,
        carbon_filter_installed=bool(carbon_filter_installed),
        propagation_dome_used=bool(propagation_dome_used),
    )

    clean_recipe = _opt_inline_label(custom_recipe_name)

    def _target_source(loc: str) -> str:
        if effective_targets.is_manual_targets:
            return t(loc, "guide.deviations.source_manual")
        if clean_recipe:
            return t(loc, "guide.deviations.source_recipe", name=clean_recipe)
        return t(loc, "guide.deviations.source_offset")

    def _photo_source(loc: str) -> str:
        if clean_recipe:
            return t(loc, "guide.deviations.source_recipe", name=clean_recipe)
        return t(loc, "guide.deviations.source_autoflower")

    items: list[_LocalizedDeviation] = []
    _append_photoperiod_deviation(
        items,
        effective_targets=effective_targets,
        baseline=baseline,
        source_fn=_photo_source,
    )
    _append_axis_band_deviation(
        items,
        key="day_temp",
        label_key="guide.deviations.day_temp",
        enabled=effective_targets.control_temperature,
        configured=effective_targets.day_temp_c,
        baseline=baseline.day_temp_c,
        fmt_band=_fmt_temp_band,
        source_fn=_target_source,
    )
    if effective_targets.control_temperature and not _bands_equal(
        effective_targets.night_temp_c, baseline.night_temp_c
    ):
        items.append(
            _build_deviation(
                key="night_temp",
                label_fn=partial(_fmt_locale_key, "guide.deviations.night_temp"),
                recommended_fn=partial(_fmt_temp_band, baseline.night_temp_c),
                configured_fn=partial(_fmt_temp_band, effective_targets.night_temp_c),
                source_fn=_target_source,
            )
        )
    _append_axis_band_deviation(
        items,
        key="target_rh",
        label_key="guide.deviations.target_rh",
        enabled=effective_targets.control_rh,
        configured=effective_targets.target_rh_pct,
        baseline=baseline.target_rh_pct,
        fmt_band=_fmt_rh_band,
        source_fn=_target_source,
    )
    _append_vpd_deviation(
        items,
        effective_targets=effective_targets,
        baseline=baseline,
        source_fn=_target_source,
    )
    _append_leaf_offset_deviation(
        items,
        day_leaf_offset_c=day_leaf_offset_c,
        night_leaf_offset_c=night_leaf_offset_c,
    )
    _append_irrigation_deviations(items, irrigation_pulses)
    _append_curing_deviations(items, curing_burp_thresholds)
    return items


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
    return [
        dict(item)
        for item in _compute_deviations_typed(
            phase,
            genetics=genetics,
            effective_targets=effective_targets,
            custom_recipe_name=custom_recipe_name,
            carbon_filter_installed=carbon_filter_installed,
            propagation_dome_used=propagation_dome_used,
            day_leaf_offset_c=day_leaf_offset_c,
            night_leaf_offset_c=night_leaf_offset_c,
            irrigation_pulses=irrigation_pulses,
            curing_burp_thresholds=curing_burp_thresholds,
        )
    ]


class PhaseTipContent(TypedDict):
    """Structured phase-tip body shared by cockpit and WS responses."""

    language: str
    heading: str
    phase_title: str
    custom_recipe_name: str | None
    targets_label: str
    targets: list[PhaseTipTarget]
    deviates_label: str
    rec_short: str
    deviations: list[PhaseTipDeviation]
    tips: list[str]
    substrate_tips: list[PhaseTipSubstrateNote]
    chapter_label: str
    chapter_url: str
    field_guide_path: str


def _build_temp_target(targets: EffectivePhaseTargets, lang: str) -> PhaseTipTarget:
    """Build the structured temperature target row for ``PhaseTipContent``."""
    temp_target: PhaseTipTarget = {
        "key": "temp",
        "label": t(lang, "guide.ui.target_temp"),
        "value": _fmt_temp_band(targets.day_temp_c, lang),
    }
    if not _bands_equal(targets.night_temp_c, targets.day_temp_c):
        night_band = format_band(targets.night_temp_c.low, targets.night_temp_c.high, lang)
        temp_target["detail"] = f"{t(lang, 'guide.ui.night_prefix')} {night_band}\u00a0°C"
    elif (eff_hours := strict_finite_float(targets.hours_on)) is not None and eff_hours <= 0.0:
        temp_target["detail"] = t(lang, "guide.ui.dark_24h")
    return temp_target


def _build_phase_tip_targets(
    targets: EffectivePhaseTargets,
    lang: str,
) -> list[PhaseTipTarget]:
    """Build ordered temperature, RH, VPD, and DLI target chips for ``PhaseTipContent``."""
    structured_targets: list[PhaseTipTarget] = []
    if targets.control_temperature:
        structured_targets.append(_build_temp_target(targets, lang))

    rh_unit = t(lang, "format.rh_unit")
    safe_max_rh = strict_finite_float(targets.effective_max_rh_pct)
    max_rh_str = (
        f"{t(lang, 'guide.ui.max_prefix')} "
        f"{format_percent(safe_max_rh if safe_max_rh is not None else math.nan, lang)} {rh_unit}"
    )
    if targets.control_rh:
        structured_targets.append(
            {
                "key": "rh",
                "label": t(lang, "guide.ui.target_rh"),
                "value": f"{_fmt_rh_band(targets.target_rh_pct, lang)} {rh_unit}",
                "detail": max_rh_str,
            }
        )
    else:
        structured_targets.append(
            {
                "key": "rh",
                "label": t(lang, "guide.ui.target_rh"),
                "value": max_rh_str,
            }
        )

    if targets.target_leaf_vpd_kpa is not None:
        vpd_band = format_band(
            targets.target_leaf_vpd_kpa.low,
            targets.target_leaf_vpd_kpa.high,
            lang,
            decimals=2,
        )
        structured_targets.append(
            {
                "key": "vpd",
                "label": t(lang, "guide.ui.target_vpd"),
                "value": f"{vpd_band}\u00a0kPa",
            }
        )

    if targets.target_dli_mol_m2_d is not None and targets.target_ppfd_umol is not None:
        dli_band = format_band(
            targets.target_dli_mol_m2_d.low,
            targets.target_dli_mol_m2_d.high,
            lang,
        )
        ppfd_lo = format_int(targets.target_ppfd_umol.low, lang)
        ppfd_hi = format_int(targets.target_ppfd_umol.high, lang)
        structured_targets.append(
            {
                "key": "dli",
                "label": t(lang, "guide.ui.target_dli"),
                "value": f"{dli_band} mol/m²/d",
                "detail": f"{ppfd_lo}–{ppfd_hi}\u00a0µmol/m²/s",
            }
        )
    return structured_targets


def _build_phase_tip_substrate_notes(
    phase: GrowthPhase,
    substrates: Sequence[SubstrateType],
    lang: str,
) -> list[PhaseTipSubstrateNote]:
    """Build deduplicated substrate VWC & care notes for active-growth phases."""
    # Post-harvest drying/curing have no active root-zone irrigation or VWC target band.
    if phase in _POST_HARVEST_PHASES or not substrates:
        return []
    is_flower = phase in _FLOWER_VWC_PHASES
    substrate_label = t(lang, "guide.ui.substrate_label")
    substrate_tips: list[PhaseTipSubstrateNote] = []
    for sub in dict.fromkeys(substrates):
        sub_prof = SUBSTRATE_PROFILES[sub]
        vwc = sub_prof.flower_vwc_pct if is_flower else sub_prof.veg_vwc_pct
        substrate_tips.append(
            {
                "label": substrate_label,
                "name": t(lang, f"guide.substrates.{sub.value}.name"),
                "vwc_band": format_band(vwc.low, vwc.high, lang),
                "tip": t(lang, f"guide.substrates.{sub.value}.tip"),
            }
        )
    return substrate_tips


def build_phase_tip_payload(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType,
    substrates: Sequence[SubstrateType],
    language: str | None,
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
    """Build structured phase & substrate tips for cockpit and live cards."""
    lang = normalize_language(language)
    akf_installed = bool(carbon_filter_installed)
    dome_used = bool(propagation_dome_used)
    targets = (
        effective_targets
        if effective_targets is not None
        else resolve_effective_targets(
            phase,
            genetics=genetics,
            autoflower_hours_on=_sanitize_autoflower_hours(autoflower_hours_on),
            carbon_filter_installed=akf_installed,
            propagation_dome_used=dome_used,
        )
    )
    base_title = t(lang, f"phases.{phase.value}")
    clean_recipe = _opt_inline_label(custom_recipe_name)
    phase_title = f"{base_title} ({clean_recipe})" if clean_recipe else base_title

    deviations_raw = _compute_deviations_typed(
        phase,
        genetics=genetics,
        effective_targets=targets,
        custom_recipe_name=clean_recipe,
        carbon_filter_installed=akf_installed,
        propagation_dome_used=dome_used,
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

    ch_key = _PHASE_CHAPTER[phase]
    ch_meta = _CHAPTER_MAP[ch_key]
    chapter_sep = t(lang, "format.chapter_sep")
    chapter_label = (
        f"{t(lang, 'guide.ui.read_full')}: {ch_meta.number}{chapter_sep}"
        f"{chapter_title(ch_key, lang)}"
    )

    return {
        "language": lang,
        "heading": cockpit_guide_heading(lang),
        "phase_title": phase_title,
        "custom_recipe_name": clean_recipe,
        "targets_label": t(lang, "guide.ui.targets_label"),
        "targets": _build_phase_tip_targets(targets, lang),
        "deviates_label": t(lang, "guide.ui.deviates_label"),
        "rec_short": t(lang, "guide.ui.rec_short"),
        "deviations": deviations,
        "tips": list(t_list(lang, f"guide.phase_guidance.{phase.value}")),
        "substrate_tips": _build_phase_tip_substrate_notes(phase, substrates, lang),
        "chapter_label": chapter_label,
        "chapter_url": chapter_url(ch_key, lang),
        "field_guide_path": FIELD_GUIDE_VIEW_PATH,
    }


def build_field_guide_card_config(
    *,
    language: str | None,
    active_phase: GrowthPhase | None = None,
    active_substrate: SubstrateType | None = None,
    active_genetics: GeneticsType | None = None,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    active_entries: Sequence[Mapping[str, object]] | None = None,
    live_telemetry: Mapping[str, object] | None = None,
    tent_contexts: Sequence[Mapping[str, object]] | None = None,
    setup_advisor: Sequence[Mapping[str, object]] | None = None,
    settings_view_path: str | None = None,
    is_admin: bool | None = None,
) -> dict[str, Any]:
    """Build configuration for ``custom:kraut-control-field-guide-card``."""
    lang = normalize_language(language)
    safe_auto_hours = _sanitize_autoflower_hours(autoflower_hours_on)
    card: dict[str, object] = {
        "type": "custom:kraut-control-field-guide-card",
        "language": lang,
        "available_locales": list(available_locales()),
        "locale_base_url": FRONTEND_FIELD_GUIDE_LOCALE_URL,
        "docs_base_url": docs_guide_base_url(),
        "phases": serialize_phase_reference(
            autoflower_hours_on=safe_auto_hours,
            carbon_filter_installed=carbon_filter_installed,
            propagation_dome_used=propagation_dome_used,
        ),
        "substrates": serialize_substrate_reference(),
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    optional_enums: tuple[tuple[str, GrowthPhase | SubstrateType | GeneticsType | None], ...] = (
        ("active_phase", active_phase),
        ("active_substrate", active_substrate),
        ("active_genetics", active_genetics),
    )
    for key, enum_val in optional_enums:
        if enum_val is not None:
            card[key] = enum_val.value
    if safe_auto_hours != DEFAULT_AUTOFLOWER_HOURS_ON:
        card["autoflower_hours_on"] = safe_auto_hours
    for key, seq in (
        ("active_entries", active_entries),
        ("tent_contexts", tent_contexts),
    ):
        if seq:
            card[key] = [dict(item) for item in seq]
    if clean_telemetry := _sanitize_live_telemetry(live_telemetry):
        card["live_telemetry"] = clean_telemetry
    if setup_advisor:
        card["setup_advisor"] = [dict(item) for item in setup_advisor]
        card["hardware_recipes_url"] = docs_hardware_recipes_url()
    if (clean_settings_path := opt_str(settings_view_path)) is not None:
        card["settings_view_path"] = clean_settings_path
    if is_admin is not None:
        card["is_admin"] = bool(is_admin)
    return card


def build_field_guide_view(
    *,
    language: str | None,
    active_phase: GrowthPhase | None = None,
    active_substrate: SubstrateType | None = None,
    active_genetics: GeneticsType | None = None,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
    active_entries: Sequence[Mapping[str, object]] | None = None,
    live_telemetry: Mapping[str, object] | None = None,
    tent_contexts: Sequence[Mapping[str, object]] | None = None,
    setup_advisor: Sequence[Mapping[str, object]] | None = None,
    settings_view_path: str | None = None,
    show_icon_and_title: bool = True,
) -> dict[str, Any]:
    """Build the dedicated ``Field Guide`` Lovelace sections view."""
    lang = normalize_language(language)
    sections: list[dict[str, object]] = [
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
                    settings_view_path=settings_view_path,
                ),
            ],
        },
    ]
    return {
        "type": "sections",
        "title": t(lang, "guide.ui.view_title"),
        "path": FIELD_GUIDE_VIEW_PATH,
        "icon": "mdi:book-open-variant",
        "show_icon_and_title": bool(show_icon_and_title),
        "max_columns": 2,
        "sections": sections,
    }


def cockpit_guide_heading(language: str | None) -> str:
    """Return localized heading for the contextual cockpit Field Guide section."""
    return t(language, "guide.ui.cockpit_heading")
