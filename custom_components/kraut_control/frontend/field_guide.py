"""Bilingual horticultural Field Guide metadata and dashboard cards for KrautControl.

All numeric climate, DLI/PPFD, and substrate targets are derived directly from
``PHASE_PROFILES`` and ``SUBSTRATE_PROFILES`` so dashboard guidance never drifts
from the control engine.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final

from ..const import (
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    FIELD_GUIDE_VIEW_PATH,
)
from ..engine.models import EffectivePhaseTargets, GeneticsType, GrowthPhase, SubstrateType
from ..engine.profiles import (
    PHASE_PROFILES,
    SUBSTRATE_PROFILES,
    ppfd_from_dli,
    resolve_effective_targets,
)

DOCS_GUIDE_BASE_URL: Final = "https://github.com/manndreas/kraut-control/blob/main/docs/guide"


@dataclass(frozen=True, slots=True)
class ChapterMeta:
    """Bilingual handbook chapter metadata and deep-link paths."""

    key: str
    number: str
    en_title: str
    de_title: str
    en_file: str
    de_file: str


CHAPTERS: Final[tuple[ChapterMeta, ...]] = (
    ChapterMeta(
        key="planning",
        number="00",
        en_title="Planning & Setup Basics",
        de_title="Planung & Setup-Basics",
        en_file="00-planning-and-setup-basics.md",
        de_file="00-planung-und-setup-basics.md",
    ),
    ChapterMeta(
        key="genetics",
        number="01",
        en_title="Genetics & Botany",
        de_title="Genetik & Botanik",
        en_file="01-genetics-and-botany.md",
        de_file="01-genetik-und-botanik.md",
    ),
    ChapterMeta(
        key="light",
        number="02",
        en_title="Light & Photosynthesis",
        de_title="Licht & Photosynthese",
        en_file="02-light-and-photosynthesis.md",
        de_file="02-licht-und-photosynthese.md",
    ),
    ChapterMeta(
        key="climate",
        number="03",
        en_title="Climate, VPD & Airflow",
        de_title="Klima, VPD & Luftführung",
        en_file="03-climate-vpd-and-airflow.md",
        de_file="03-klima-vpd-und-luftfuehrung.md",
    ),
    ChapterMeta(
        key="substrates",
        number="04",
        en_title="Substrates & Root Zone",
        de_title="Substrate & Wurzelzone",
        en_file="04-substrates-and-root-zone.md",
        de_file="04-substrate-und-wurzelzone.md",
    ),
    ChapterMeta(
        key="nutrients",
        number="05",
        en_title="Nutrients, pH & EC",
        de_title="Nährstoffe, pH & EC",
        en_file="05-nutrients-ph-and-ec.md",
        de_file="05-naehrstoffe-ph-und-ec.md",
    ),
    ChapterMeta(
        key="training",
        number="06",
        en_title="Training & Canopy",
        de_title="Training & Pflanzenführung",
        en_file="06-training-and-canopy.md",
        de_file="06-training-und-pflanzenfuehrung.md",
    ),
    ChapterMeta(
        key="diagnostics",
        number="07",
        en_title="Diagnostics, Pests & IPM",
        de_title="Diagnose, Schädlinge & IPM",
        en_file="07-diagnostics-pests-and-ipm.md",
        de_file="07-diagnose-schaedlinge-und-ipm.md",
    ),
    ChapterMeta(
        key="harvest",
        number="08",
        en_title="Harvest, Drying & Curing",
        de_title="Ernte, Trocknung & Curing",
        en_file="08-harvest-drying-and-curing.md",
        de_file="08-ernte-trocknung-und-curing.md",
    ),
    ChapterMeta(
        key="science",
        number="09",
        en_title="Science vs. Bro-Science",
        de_title="Wissenschaft vs. Bro-Science",
        en_file="09-science-vs-bro-science.md",
        de_file="09-wissenschaft-vs-bro-science.md",
    ),
)

_CHAPTER_MAP: Final[dict[str, ChapterMeta]] = {ch.key: ch for ch in CHAPTERS}

_PHASE_LABELS: Final[dict[str, dict[GrowthPhase, str]]] = {
    "en": {
        GrowthPhase.SEEDLING: "Seedling / Clone",
        GrowthPhase.EARLY_VEG: "Early Veg",
        GrowthPhase.LATE_VEG: "Late Veg",
        GrowthPhase.STRETCH: "Stretch / Transition",
        GrowthPhase.EARLY_FLOWER: "Early / Mid Flower",
        GrowthPhase.LATE_FLOWER: "Late Flower / Ripening",
        GrowthPhase.DRYING: "Drying (60/60)",
        GrowthPhase.CURING: "Curing / Standby",
    },
    "de": {
        GrowthPhase.SEEDLING: "Sämling / Steckling",
        GrowthPhase.EARLY_VEG: "Frühe Vegi",
        GrowthPhase.LATE_VEG: "Späte Vegi",
        GrowthPhase.STRETCH: "Stretch / Übergang",
        GrowthPhase.EARLY_FLOWER: "Frühe / Mittlere Blüte",
        GrowthPhase.LATE_FLOWER: "Späte Blüte / Reife",
        GrowthPhase.DRYING: "Trocknung (60/60)",
        GrowthPhase.CURING: "Curing / Standby",
    },
}

_SUBSTRATE_INFO: Final[dict[SubstrateType, dict[str, Any]]] = {
    SubstrateType.STANDARD_SOIL: {
        "ph_range": "6.0–6.8",
        "ec_veg": "0.8–1.5",
        "ec_flower": "1.2–2.0",
        "de_ec_veg": "0,8–1,5",
        "de_ec_flower": "1,2–2,0",
        "en_name": "Standard Soil",
        "de_name": "Standard-Erde",
        "en_tip": (
            "Allow rhythmic wet-to-dry cycles for root oxygen; keep feed pH in "
            "`6.0–6.8` and avoid soggy topsoil to deter fungus gnats."
        ),
        "de_tip": (
            "Rhythmische Nass-zu-Trocken-Zyklen liefern Wurzelsauerstoff; "
            "Gieß-pH bei `6,0–6,8` halten und Dauerfeuchte gegen Trauermücken vermeiden."
        ),
    },
    SubstrateType.LIVING_SOIL: {
        "ph_range": "6.2–6.8",
        "ec_veg": "Water / Organic",
        "ec_flower": "Water / Organic",
        "de_ec_veg": "Wasser / Organisch",
        "de_ec_flower": "Wasser / Organisch",
        "en_name": "Living Soil",
        "de_name": "Living Soil",
        "en_tip": (
            "Keep moisture steady without runoff — never let organic topsoil "
            "dry hydrophobic or soil microbes stall."
        ),
        "de_tip": (
            "Feuchte gleichmäßig ohne Drain halten — Oberfläche nie hydrophob "
            "austrocknen lassen, damit das Bodenmikrobiom aktiv bleibt."
        ),
    },
    SubstrateType.COCO_ROCKWOOL: {
        "ph_range": "5.6–6.2",
        "ec_veg": "1.0–1.8",
        "ec_flower": "1.6–2.4",
        "de_ec_veg": "1,0–1,8",
        "de_ec_flower": "1,6–2,4",
        "en_name": "Coco / Rockwool",
        "de_name": "Coco / Steinwolle",
        "en_tip": (
            "Feed balanced nutrients + Cal-Mag at `pH 5.6–6.2` (`10–20%` runoff) "
            "and watch runoff EC so dryback never triggers salt buildup."
        ),
        "de_tip": (
            "Ausgewogene Nährlösung + Cal-Mag bei `pH 5,6–6,2` (`10–20%` Drain) "
            "geben und Drain-EC gegen Salzstau beim Dryback im Blick behalten."
        ),
    },
}

_PHASE_GUIDANCE: Final[dict[GrowthPhase, dict[str, Any]]] = {
    GrowthPhase.SEEDLING: {
        "chapter": "genetics",
        "en": (
            "Use gentle light (`12–18 mol/m²/d`) and high local humidity (or a dome) "
            "while roots establish.",
            "Avoid overwatering tiny roots — wait until the medium lightens before "
            "the next small watering.",
            "Keep root-zone temperature around `21–24 °C` and feed very mild EC "
            "(`0.3–0.6 mS/cm`, water only in pre-fertilized soil).",
        ),
        "de": (
            "Sanftes Licht (`12–18 mol/m²/d`) und hohe lokale Luftfeuchte (oder "
            "Anzuchthaube) nutzen, bis die Wurzeln greifen.",
            "Junge Wurzeln nicht ertränken — erst gießen, wenn das Substrat spürbar leichter wird.",
            "Wurzeltemperatur bei `21–24 °C` halten und nur sehr mild düngen "
            "(`0,3–0,6 mS/cm`; in vorgedüngter Erde nur Wasser).",
        ),
    },
    GrowthPhase.EARLY_VEG: {
        "chapter": "light",
        "en": (
            "Ramp DLI smoothly toward `20–30 mol/m²/d` and keep Leaf VPD in "
            "`0.80–1.00 kPa` for steady calcium flow.",
            "Start gentle Low-Stress Training (LST) once 4–5 nodes form to build "
            "a flat, even canopy.",
            "Introduce balanced vegetative nutrition (`N` + `Ca/Mg`) and verify "
            "feed pH matches your substrate window.",
        ),
        "de": (
            "DLI schrittweise auf `20–30 mol/m²/d` steigern und Blatt-VPD bei "
            "`0,80–1,00 kPa` für stabilen Kalziumtransport halten.",
            "Ab dem 4.–5. Nodium (Blattknoten) mit sanftem Low-Stress Training (LST) für ein "
            "ebenes Blätterdach starten.",
            "Ausgewogene Vegi-Versorgung (`N` + `Ca/Mg`) beginnen und pH sauber "
            "im Substrat-Fenster prüfen.",
        ),
    },
    GrowthPhase.LATE_VEG: {
        "chapter": "training",
        "en": (
            "Finish structural training (Topping, SCROG weaving) `5–7 days` before "
            "flipping photoperiod kraut so shoots recover fully.",
            "Scout leaf undersides with a `30×` loupe now — biological IPM is "
            "easiest before flowers form.",
            "Check tent zippers and glowing device LEDs for dark-period light "
            "leaks prior to `12/12`.",
        ),
        "de": (
            "Struktur-Training (Topping, SCROG-Einflechten) `5–7 Tage` vor der "
            "Umstellung auf `12/12` abschließen.",
            "Blattunterseiten jetzt mit `30×`-Lupe auf Schädlinge prüfen — vor "
            "Blütenbildung ist IPM am effektivsten.",
            "Reißverschlüsse und Geräte-LEDs vor `12/12` auf Störlicht in der "
            "Dunkelphase kontrollieren.",
        ),
    },
    GrowthPhase.STRETCH: {
        "chapter": "climate",
        "en": (
            "Expect `1.5×–2.5×` vertical stretch over 2–3 weeks; keep LED height "
            "calibrated as tops rise.",
            "Keep day/night temperatures close (`~2 °C` DIF) — likely limits excessive "
            "internode elongation and prevents night RH spikes.",
            "Plan final lower-canopy lollipopping around flowering day `18–21` "
            "and add a support net before colas get heavy.",
        ),
        "de": (
            "Plane `1,5×–2,5×` Höhenwachstum über 2–3 Wochen ein und passe den "
            "LED-Abstand laufend an.",
            "Geringe Tag/Nacht-Temperaturdifferenz (`~2 °C` DIF) dämpft vermutlich "
            "übermäßigen Stretch und verhindert Nacht-rF-Spitzen.",
            "Abschließendes Lollipopping um Blütetag `18–21` einplanen und ein "
            "Stütznetz spannen, bevor die Colas schwer werden.",
        ),
    },
    GrowthPhase.EARLY_FLOWER: {
        "chapter": "nutrients",
        "en": (
            "Peak photosynthesis window (`40–50 mol/m²/d` DLI): keep Leaf VPD "
            "in `1.20–1.40 kPa` and circulation steady across colas.",
            "Taper nitrogen slightly after stretch while keeping `Ca`, `Mg`, and "
            "`K` steady — avoid excessive PK mega-doses.",
            "Stop all foliar sprays now; rely strictly on climate control and "
            "beneficial predators if pests appear.",
        ),
        "de": (
            "Haupt-Photosynthesephase (`40–50 mol/m²/d` DLI): Blatt-VPD bei "
            "`1,20–1,40 kPa` und gleichmäßige Umluft sichern.",
            "Stickstoff nach dem Stretch leicht senken, `Ca`, `Mg` und `K` stabil "
            "halten — extreme PK-Überdosen vermeiden.",
            "Ab jetzt keinerlei Blattspritzungen mehr; bei Schädlingen nur "
            "Nützlinge und Klima einsetzen.",
        ),
    },
    GrowthPhase.LATE_FLOWER: {
        "chapter": "harvest",
        "en": (
            "Botrytis protection first: keep RH `42–48%` (`<= 52%` hard max), "
            "dew-point spread `>= 3.5 °C`, and inspect dense tops daily.",
            "Slightly cooler temps (`22–24 °C`) and gentle DLI taper (`35–45`) "
            "plausibly reduce loss of volatile monoterpenes.",
            "Inspect glandular trichomes on flower **bracts** (not sugar leaves) "
            "at `30×–60×` for cloudy + `10–30%` amber ripeness.",
        ),
        "de": (
            "Botrytis-Schutz hat Vorrang: rF bei `42–48%` (hart `<= 52%`), "
            "Taupunktabstand `>= 3,5 °C` und dichte Blüten täglich prüfen.",
            "Leicht kühlere Temperaturen (`22–24 °C`) und sanftes DLI-Tapering "
            "(`35–45`) verringern plausibel den Verlust flüchtiger Monoterpene.",
            "Drüsentrichome auf den **Brakteen** („Kelchen“, nicht Zuckerblättern) mit "
            "`30×–60×` prüfen: milchig + `10–30%` bernstein.",
        ),
    },
    GrowthPhase.DRYING: {
        "chapter": "harvest",
        "en": (
            "Target slow `60/60` drying (`18–20 °C`, `55–60% RH`, `0/24` darkness) "
            "over `10–14 days` for clean chlorophyll breakdown.",
            "Never aim fans directly at hanging branches — gentle indirect airflow "
            "prevents crispy outsides with damp stems (case hardening).",
            "Watch `drying_equilibrium_ready` (`58–62% RH` steady for `24 h`) "
            "and test clean snap on small stems before jarring.",
        ),
        "de": (
            "Langsame `60/60`-Trocknung (`18–20 °C`, `55–60% rF`, `0/24` dunkel) "
            "über `10–14 Tage` für sauberen Chlorophyll-Abbau.",
            "Ventilatoren nie direkt auf Äste richten — nur sanfte indirekte "
            "Umluft verhindert Case Hardening.",
            "`drying_equilibrium_ready` (`58–62% rF` stabil über `24 h`) und "
            "sauberes Knacken kleiner Stängel vor dem Einglasen prüfen.",
        ),
    },
    GrowthPhase.CURING: {
        "chapter": "harvest",
        "en": (
            "Fill airtight jars `70–75%` full and keep in darkness at `17–21 °C` "
            "inside the golden `58–62% RH` (`aw 0.58–0.62`) zone.",
            "Burp jars for `10–15 min` whenever container RH hits `>= 64%` "
            "(spread out briefly if any jar spikes above `68%`).",
            "Flavor and smoothness peak after `2–4 weeks` of stable curing.",
        ),
        "de": (
            "Gläser zu `70–75%` füllen und dunkel bei `17–21 °C` in der goldenen "
            "`58–62% rF`-Zone (`aw 0,58–0,62`) reifen lassen.",
            "Gläser `10–15 Min.` lüften („Burpen“), sobald die Glas-rF `>= 64%` "
            "erreicht (über `68%` kurz offen nachlüften).",
            "Aroma und Milde entfalten sich besonders ab `2–4 Wochen` stabilem Curing.",
        ),
    },
}

_GUIDE_TEXT: Final[dict[str, dict[str, str]]] = {
    "en": {
        "view_title": "Field Guide",
        "cockpit_heading": "Field Guide · Phase Tip",
        "interactive_heading": "Interactive Diagnostics, Calculators & Quick Reference",
        "phase_matrix_heading": "Phase Targets Matrix (Single Source of Truth)",
        "substrate_handbook_heading": "Substrates, pH/EC & Complete Handbook",
        "targets_label": "Targets",
        "substrate_label": "Substrate",
        "read_full": "Read full chapter",
        "open_interactive": "Open interactive diagnostics & calculators → Field Guide tab",
        "handbook_intro": (
            "All 10 science-backed chapters are available in **English** and **Deutsch**:"
        ),
        "switch_lang_label": "Deutsche Version des Handbuchs öffnen",
        "drying_checklist_heading": "### Quick `60/60` Drying & Curing Checklist",
        "drying_checklist": (
            "- **Drying:** `18–20 °C` · `55–60% RH` · `0/24` darkness · indirect airflow only · `10–14 days`\n"
            "- **Ready to jar:** Small stems snap cleanly & tent holds `58–62% RH` for `24 h`\n"
            "- **Curing:** `58–62% RH` (`aw 0.58–0.62`) · burp jars if `>= 64% RH`"
        ),
        "akf_rh_footnote": (
            "*Up to `65–72%` (`75%` max) with a propagation dome or without an "
            "activated carbon filter.*"
        ),
    },
    "de": {
        "view_title": "Kraut-Guide",
        "cockpit_heading": "Kraut-Guide · Phasen-Tipp",
        "interactive_heading": "Interaktive Diagnose, Rechner & Schnellreferenz",
        "phase_matrix_heading": "Phasen-Zielwerte (direkt aus den Profilen)",
        "substrate_handbook_heading": "Substrate, pH/EC & Komplettes Handbuch",
        "targets_label": "Zielwerte",
        "substrate_label": "Substrat",
        "read_full": "Vollständiges Kapitel lesen",
        "open_interactive": "Interaktive Diagnose & Rechner → Tab „Kraut-Guide“ öffnen",
        "handbook_intro": (
            "Alle 10 wissenschaftlich fundierten Kapitel auf **Deutsch** und **Englisch**:"
        ),
        "switch_lang_label": "Open English Handbook on GitHub",
        "drying_checklist_heading": "### Kurz-Checkliste `60/60`-Trocknung & Curing",
        "drying_checklist": (
            "- **Trocknung:** `18–20 °C` · `55–60% rF` · `0/24` dunkel · nur indirekte Umluft · `10–14 Tage`\n"
            "- **Bereit fürs Glas:** Kleine Stängel knacken sauber & Zelt hält `58–62% rF` über `24 h`\n"
            "- **Curing:** `58–62% rF` (`aw 0,58–0,62`) · Gläser lüften ab `>= 64% rF`"
        ),
        "akf_rh_footnote": (
            "*Bis `65–72%` (`75%` Max) mit Anzuchthaube oder ohne Aktivkohlefilter.*"
        ),
    },
}


def _fmt_num(value: float, lang: str, *, decimals: int | None = None) -> str:
    """Format ``value`` without banker's-rounding distortion, localized for ``lang``."""
    if decimals is not None:
        text = f"{value:.{decimals}f}"
    else:
        rounded = round(value, 1)
        text = f"{int(rounded)}" if rounded.is_integer() else f"{rounded:.1f}"
    return text.replace(".", ",") if lang == "de" else text


def _fmt_band(low: float, high: float, lang: str, *, decimals: int | None = None) -> str:
    """Format a ``[low, high]`` numeric corridor for ``lang``."""
    return f"{_fmt_num(low, lang, decimals=decimals)}–{_fmt_num(high, lang, decimals=decimals)}"


def normalize_guide_language(language: str | None) -> str:
    """Normalize a Home Assistant language code to ``'de'`` or ``'en'``."""
    base = str(language or "en").split("-", maxsplit=1)[0].lower()
    return "de" if base == "de" else "en"


def chapter_url(chapter_key: str, language: str) -> str:
    """Return the GitHub Markdown URL for ``chapter_key`` in ``language``."""
    lang = normalize_guide_language(language)
    meta = _CHAPTER_MAP[chapter_key]
    filename = meta.de_file if lang == "de" else meta.en_file
    return f"{DOCS_GUIDE_BASE_URL}/{lang}/{filename}"


def serialize_phase_reference(
    *,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
) -> list[dict[str, Any]]:
    """Serialize built-in ``PHASE_PROFILES`` (with effective AKF/auto scaling) for frontend cards."""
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
                "en_name": _PHASE_LABELS["en"][phase],
                "de_name": _PHASE_LABELS["de"][phase],
                "photoperiod_h": prof.photoperiod_hours_on,
                "autoflower_h": eff_auto.hours_on,
                "day_temp_c": [prof.day_temp_c.low, prof.day_temp_c.high],
                "night_temp_c": [prof.night_temp_c.low, prof.night_temp_c.high],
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
    rows: list[dict[str, Any]] = []
    for sub_type, prof in SUBSTRATE_PROFILES.items():
        meta = _SUBSTRATE_INFO[sub_type]
        rows.append(
            {
                "substrate": sub_type.value,
                "en_name": meta["en_name"],
                "de_name": meta["de_name"],
                "veg_vwc_pct": [prof.veg_vwc_pct.low, prof.veg_vwc_pct.high],
                "flower_vwc_pct": [prof.flower_vwc_pct.low, prof.flower_vwc_pct.high],
                "pulse_seconds": prof.pulse_seconds,
                "soak_minutes": prof.soak_minutes,
                "lights_on_delay_min": prof.post_lights_on_delay_minutes,
                "lights_off_cutoff_min": prof.pre_lights_off_cutoff_minutes,
                "ph_range": meta["ph_range"],
                "de_ph_range": str(meta["ph_range"]).replace(".", ","),
                "ec_veg": meta["ec_veg"],
                "ec_flower": meta["ec_flower"],
                "de_ec_veg": meta["de_ec_veg"],
                "de_ec_flower": meta["de_ec_flower"],
            }
        )
    return rows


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
) -> str:
    """Build concise phase- & substrate-contextual Markdown tips for a growbox cockpit."""
    lang = normalize_guide_language(language)
    txt = _GUIDE_TEXT[lang]
    targets = effective_targets or resolve_effective_targets(
        phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
    )
    base_title = _PHASE_LABELS[lang][phase]
    phase_title = f"{base_title} ({custom_recipe_name})" if custom_recipe_name else base_title

    rh_unit = "RH" if lang == "en" else "rF"
    target_parts: list[str] = [
        f"{_fmt_band(targets.day_temp_c.low, targets.day_temp_c.high, lang)} °C",
        f"{_fmt_band(targets.target_rh_pct.low, targets.target_rh_pct.high, lang)}% {rh_unit}",
    ]
    if targets.target_leaf_vpd_kpa is not None:
        vpd_band = _fmt_band(
            targets.target_leaf_vpd_kpa.low,
            targets.target_leaf_vpd_kpa.high,
            lang,
            decimals=2,
        )
        target_parts.append(f"VPD {vpd_band} kPa")
    if targets.target_dli_mol_m2_d is not None and targets.target_ppfd_umol is not None:
        dli_band = _fmt_band(
            targets.target_dli_mol_m2_d.low,
            targets.target_dli_mol_m2_d.high,
            lang,
        )
        ppfd_lo = round(targets.target_ppfd_umol.low)
        ppfd_hi = round(targets.target_ppfd_umol.high)
        target_parts.append(f"DLI {dli_band} ({ppfd_lo}–{ppfd_hi} µmol/m²/s)")

    guidance = _PHASE_GUIDANCE[phase]
    tips: tuple[str, ...] = guidance[lang]
    ch_key: str = guidance["chapter"]
    ch_meta = _CHAPTER_MAP[ch_key]
    ch_title = ch_meta.de_title if lang == "de" else ch_meta.en_title

    lines: list[str] = [
        f"**{phase_title}** · {txt['targets_label']}: `{' · '.join(target_parts)}`",
        "",
        *(f"- {tip}" for tip in tips),
    ]

    seen_subs: list[SubstrateType] = []
    for sub in substrates:
        if sub not in seen_subs:
            seen_subs.append(sub)
    for sub in seen_subs:
        sub_meta = _SUBSTRATE_INFO[sub]
        sub_prof = SUBSTRATE_PROFILES[sub]
        is_flower = phase in (
            GrowthPhase.STRETCH,
            GrowthPhase.EARLY_FLOWER,
            GrowthPhase.LATE_FLOWER,
        )
        vwc = sub_prof.flower_vwc_pct if is_flower else sub_prof.veg_vwc_pct
        sub_name = sub_meta["de_name"] if lang == "de" else sub_meta["en_name"]
        sub_tip = sub_meta["de_tip"] if lang == "de" else sub_meta["en_tip"]
        vwc_band = _fmt_band(vwc.low, vwc.high, lang)
        lines.append(f"- **{txt['substrate_label']} ({sub_name}, VWC `{vwc_band}%`):** {sub_tip}")

    lines.extend(
        [
            "",
            f"[{txt['read_full']}: {ch_meta.number} — {ch_title}]({chapter_url(ch_key, lang)})",
        ]
    )
    return "\n".join(lines)


def build_phase_matrix_markdown(
    language: str,
    *,
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED,
    propagation_dome_used: bool = False,
) -> str:
    """Build a compact native Markdown phase target matrix from ``PHASE_PROFILES``."""
    lang = normalize_guide_language(language)
    if lang == "de":
        header = "| Phase | Licht | Tag / Nacht | rF | Blatt-VPD | DLI |\n| --- | --- | --- | --- | --- | --- |"
    else:
        header = "| Phase | Light | Day / Night | RH | Leaf VPD | DLI |\n| --- | --- | --- | --- | --- | --- |"

    rows: list[str] = [header]
    any_akf_capped = False
    for phase, prof in PHASE_PROFILES.items():
        eff = resolve_effective_targets(
            prof,
            carbon_filter_installed=carbon_filter_installed,
            propagation_dome_used=propagation_dome_used,
        )
        name = _PHASE_LABELS[lang][phase]
        light = (
            "0/24"
            if prof.lock_light_off
            else f"{int(prof.photoperiod_hours_on)}/{int(24 - prof.photoperiod_hours_on)}"
        )
        day_str = _fmt_band(eff.day_temp_c.low, eff.day_temp_c.high, lang)
        night_str = _fmt_band(eff.night_temp_c.low, eff.night_temp_c.high, lang)
        temps = f"{day_str}° / {night_str}°C"
        rh_band = _fmt_band(eff.target_rh_pct.low, eff.target_rh_pct.high, lang)
        if eff.akf_rh_cap_active:
            any_akf_capped = True
            rh_cell = f"`{rh_band}%`*"
        else:
            rh_cell = f"`{rh_band}%`"
        vpd = (
            _fmt_band(
                eff.target_leaf_vpd_kpa.low,
                eff.target_leaf_vpd_kpa.high,
                lang,
                decimals=2,
            )
            if eff.target_leaf_vpd_kpa is not None
            else "—"
        )
        dli = (
            _fmt_band(
                eff.target_dli_mol_m2_d.low,
                eff.target_dli_mol_m2_d.high,
                lang,
            )
            if eff.target_dli_mol_m2_d is not None
            else "—"
        )
        vpd_cell = f"`{vpd}`" if eff.target_leaf_vpd_kpa is not None else "—"
        dli_cell = f"`{dli}`" if eff.target_dli_mol_m2_d is not None else "—"
        rows.append(f"| **{name}** | `{light}` | `{temps}` | {rh_cell} | {vpd_cell} | {dli_cell} |")
    if any_akf_capped:
        rows.extend(["", _GUIDE_TEXT[lang]["akf_rh_footnote"]])
    return "\n".join(rows)


def build_substrate_and_handbook_markdown(language: str) -> str:
    """Build native Markdown substrate pH/EC reference and full bilingual chapter links."""
    lang = normalize_guide_language(language)
    txt = _GUIDE_TEXT[lang]
    if lang == "de":
        sub_header = (
            "| Substrat | Vegi VWC | Blüte VWC | pH | EC (mS/cm) |\n| --- | --- | --- | --- | --- |"
        )
    else:
        sub_header = "| Substrate | Veg VWC | Flower VWC | pH | EC (mS/cm) |\n| --- | --- | --- | --- | --- |"

    lines: list[str] = [sub_header]
    for sub_type, prof in SUBSTRATE_PROFILES.items():
        meta = _SUBSTRATE_INFO[sub_type]
        name = meta["de_name"] if lang == "de" else meta["en_name"]
        ec_veg = meta["de_ec_veg"] if lang == "de" else meta["ec_veg"]
        ec_flower = meta["de_ec_flower"] if lang == "de" else meta["ec_flower"]
        ec_span = ec_veg if ec_veg == ec_flower else f"{ec_veg} / {ec_flower}"
        ph_str = str(meta["ph_range"]).replace(".", ",") if lang == "de" else meta["ph_range"]
        veg_vwc = _fmt_band(prof.veg_vwc_pct.low, prof.veg_vwc_pct.high, lang)
        flw_vwc = _fmt_band(prof.flower_vwc_pct.low, prof.flower_vwc_pct.high, lang)
        lines.append(f"| **{name}** | `{veg_vwc}%` | `{flw_vwc}%` | `{ph_str}` | `{ec_span}` |")

    other_lang = "en" if lang == "de" else "de"
    lines.extend(
        [
            "",
            txt["drying_checklist_heading"],
            "",
            txt["drying_checklist"],
            "",
            txt["handbook_intro"],
            "",
            *(
                f"- [{ch.number} — {ch.de_title if lang == 'de' else ch.en_title}]"
                f"({chapter_url(ch.key, lang)})"
                for ch in CHAPTERS
            ),
            "",
            f"[{txt['switch_lang_label']}]({DOCS_GUIDE_BASE_URL}/{other_lang}/README.md)",
        ]
    )
    return "\n".join(lines)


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
) -> dict[str, Any]:
    """Build configuration for ``custom:kraut-control-field-guide-card``."""
    lang = normalize_guide_language(language)
    card: dict[str, Any] = {
        "type": "custom:kraut-control-field-guide-card",
        "language": lang,
        "docs_base_url": DOCS_GUIDE_BASE_URL,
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
) -> dict[str, Any]:
    """Build the dedicated bilingual ``Field Guide`` Lovelace sections view."""
    lang = normalize_guide_language(language)
    txt = _GUIDE_TEXT[lang]
    return {
        "type": "sections",
        "title": txt["view_title"],
        "path": FIELD_GUIDE_VIEW_PATH,
        "icon": "mdi:book-open-variant",
        "max_columns": 2,
        "sections": [
            {
                "type": "grid",
                "column_span": 2,
                "cards": [
                    {
                        "type": "heading",
                        "heading": txt["interactive_heading"],
                        "heading_style": "title",
                        "icon": "mdi:sprout-outline",
                    },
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
                    ),
                ],
            },
            {
                "type": "grid",
                "cards": [
                    {
                        "type": "heading",
                        "heading": txt["phase_matrix_heading"],
                        "heading_style": "title",
                        "icon": "mdi:table-large",
                    },
                    {
                        "type": "markdown",
                        "content": build_phase_matrix_markdown(
                            lang,
                            carbon_filter_installed=carbon_filter_installed,
                            propagation_dome_used=propagation_dome_used,
                        ),
                    },
                ],
            },
            {
                "type": "grid",
                "cards": [
                    {
                        "type": "heading",
                        "heading": txt["substrate_handbook_heading"],
                        "heading_style": "title",
                        "icon": "mdi:book-open-page-variant-outline",
                    },
                    {
                        "type": "markdown",
                        "content": build_substrate_and_handbook_markdown(lang),
                    },
                ],
            },
        ],
    }


def cockpit_guide_heading(language: str) -> str:
    """Return localized heading for the contextual cockpit Field Guide section."""
    return _GUIDE_TEXT[normalize_guide_language(language)]["cockpit_heading"]
