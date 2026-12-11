"""Deterministic setup capability inventory and data-driven hardware upgrade advisor."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Final

from homeassistant.components.fan import FanEntityFeature
from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from .const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_TENT_CAMERA,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_NAME,
    DOCS_GUIDE_BASE_URL,
    DOCS_HARDWARE_RECIPES_URL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SETUP_ADVISOR_WARMUP_HOURS,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from .engine.models import GrowthPhase, UnmetDemandCounters

TIER_NONE: Final = "none"
TIER_PASSIVE: Final = "passive"
TIER_ON_OFF: Final = "on_off"
TIER_STEPPED: Final = "stepped"
TIER_VARIABLE: Final = "variable"

_TIER_LABELS: Final[dict[str, dict[str, str]]] = {
    "en": {
        TIER_NONE: "Not configured",
        TIER_PASSIVE: "Passive / Monitor only",
        TIER_ON_OFF: "On / Off",
        TIER_STEPPED: "Stepped",
        TIER_VARIABLE: "Variable / Dimmable",
    },
    "de": {
        TIER_NONE: "Nicht vorhanden",
        TIER_PASSIVE: "Passiv / Nur Messung",
        TIER_ON_OFF: "An / Aus",
        TIER_STEPPED: "Stufen",
        TIER_VARIABLE: "Stufenlos dimmbar",
    },
}

_SUBSYSTEM_LABELS: Final[dict[str, dict[str, str]]] = {
    "en": {
        "light": "Grow light",
        "exhaust": "Exhaust",
        "circulation": "Circulation",
        "dehumidification": "Dehumidification",
        "humidification": "Humidification",
        "cooling": "Cooling",
        "heating": "Heating",
        "irrigation": "Irrigation",
        "lung_room": "Lung Room",
        "safety_sensors": "Safety & Sensors",
    },
    "de": {
        "light": "Beleuchtung",
        "exhaust": "Abluft",
        "circulation": "Umluft",
        "dehumidification": "Entfeuchtung",
        "humidification": "Befeuchtung",
        "cooling": "Kühlung",
        "heating": "Heizung",
        "irrigation": "Bewässerung",
        "lung_room": "Lung Room",
        "safety_sensors": "Sicherheit & Sensoren",
    },
}

_ADVISOR_TEXT: Final[dict[str, dict[str, str]]] = {
    "en": {
        "section_heading": "My Setup & Hardware Advisor",
        "col_subsystem": "Subsystem",
        "col_tier": "Control tier",
        "col_details": "Details",
        "rec_heading": "Evidence-based upgrade recommendations",
        "warmup_note": (
            "Climate analysis warming up: `{observed:.1f} / {warmup:.0f} h` observed "
            "(excluding tending/door-open periods) — climate-driven hardware recommendations "
            "unlock once `{warmup:.0f} h` of telemetry are collected."
        ),
        "all_good": (
            "Your current setup covers your room environment well "
            "(`{observed:.0f} h` observed) — no hardware upgrade needed ✓"
        ),
        "recipes_link": "Brand-neutral Hardware Recipes",
        "ch00_link": "Chapter 00 — Planning & Setup Basics",
    },
    "de": {
        "section_heading": "Mein Setup & Hardware-Empfehlungen",
        "col_subsystem": "Fähigkeit",
        "col_tier": "Regelungsstufe",
        "col_details": "Details",
        "rec_heading": "Datengetriebene Anschaffungs-Empfehlungen",
        "warmup_note": (
            "Klimaanalyse in der Lernphase: `{observed:.1f} / {warmup:.0f} h` beobachtet "
            "(ohne Wartungs-/Tür-offen-Zeiten) — klimabasierte Hardware-Empfehlungen "
            "erscheinen ab `{warmup:.0f} h` Betriebsdaten."
        ),
        "all_good": (
            "Deine aktuelle Hardware deckt deine Umgebung gut ab "
            "(`{observed:.0f} h` beobachtet) — kein Upgrade nötig ✓"
        ),
        "recipes_link": "Markenneutrale Hardware-Rezepte",
        "ch00_link": "Kapitel 00 — Planung & Setup-Basics",
    },
}


@dataclass(frozen=True, slots=True)
class CapabilityItem:
    """One subsystem row in a growbox's hardware capability inventory."""

    key: str
    tier: str
    en_detail: str = ""
    de_detail: str = ""

    def to_dict(self, *, lang: str = "en") -> dict[str, str]:
        """Serialize capability item for JSON exports or frontend display."""
        norm = "de" if lang == "de" else "en"
        return {
            "subsystem": self.key,
            "label": _SUBSYSTEM_LABELS[norm][self.key],
            "tier": self.tier,
            "tier_label": _TIER_LABELS[norm][self.tier],
            "detail": self.de_detail if norm == "de" else self.en_detail,
        }


@dataclass(frozen=True, slots=True)
class HardwareRecommendation:
    """One brand-neutral, telemetry-backed hardware upgrade recommendation."""

    code: str
    priority: str
    en_title: str
    de_title: str
    en_reason: str
    de_reason: str
    observed_pct: float | None = None

    def to_dict(self, *, lang: str = "en") -> dict[str, Any]:
        """Serialize recommendation for JSON exports."""
        norm = "de" if lang == "de" else "en"
        payload: dict[str, Any] = {
            "code": self.code,
            "priority": self.priority,
            "title": self.de_title if norm == "de" else self.en_title,
            "reason": self.de_reason if norm == "de" else self.en_reason,
        }
        if self.observed_pct is not None:
            payload["observed_pct"] = self.observed_pct
        return payload


@dataclass(frozen=True, slots=True)
class SetupAdvisorReport:
    """Complete capability matrix plus warmup-gated hardware upgrade recommendations."""

    growbox_name: str
    capabilities: tuple[CapabilityItem, ...]
    recommendations: tuple[HardwareRecommendation, ...]
    observed_hours: float
    warmup_hours: float = SETUP_ADVISOR_WARMUP_HOURS

    @property
    def warmup_complete(self) -> bool:
        """Return True once enough tending-free runtime has accumulated for climate advice."""
        return self.observed_hours >= self.warmup_hours

    def to_dict(self, *, lang: str = "en") -> dict[str, Any]:
        """Serialize full report for JSON grow-run exports."""
        return {
            "growbox": self.growbox_name,
            "observed_hours": round(self.observed_hours, 1),
            "warmup_hours": self.warmup_hours,
            "warmup_complete": self.warmup_complete,
            "capabilities": [c.to_dict(lang=lang) for c in self.capabilities],
            "recommendations": [r.to_dict(lang=lang) for r in self.recommendations],
        }


def _opt_str(val: Any) -> str | None:
    if isinstance(val, str) and val.strip():
        return val.strip()
    return None


def _entity_control_tier(hass: HomeAssistant, entity_id: str | None) -> str:
    """Classify a Home Assistant actuator entity into none/on_off/stepped/variable."""
    if not entity_id:
        return TIER_NONE
    if entity_id.startswith("switch."):
        return TIER_ON_OFF
    if entity_id.startswith("select."):
        return TIER_STEPPED
    if entity_id.startswith(("number.", "climate.", "humidifier.")):
        return TIER_VARIABLE
    if entity_id.startswith("light."):
        state = hass.states.get(entity_id)
        if state is not None:
            raw_modes = state.attributes.get("supported_color_modes")
            if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
                if not any(m not in ("onoff", "unknown") for m in raw_modes):
                    return TIER_ON_OFF
        return TIER_VARIABLE
    if entity_id.startswith("fan."):
        state = hass.states.get(entity_id)
        if state is not None and "supported_features" in state.attributes:
            feats = int(state.attributes["supported_features"])
            if feats & FanEntityFeature.SET_SPEED:
                return TIER_VARIABLE
            if feats & FanEntityFeature.PRESET_MODE:
                return TIER_STEPPED
            return TIER_ON_OFF
        return TIER_VARIABLE
    return TIER_ON_OFF


def _best_tier(tiers: list[str]) -> str:
    rank = {TIER_NONE: 0, TIER_PASSIVE: 1, TIER_ON_OFF: 2, TIER_STEPPED: 3, TIER_VARIABLE: 4}
    return max(tiers, key=lambda t: rank.get(t, 0), default=TIER_NONE)


def _subentries_of(entry: ConfigEntry[Any], sub_type: str) -> list[ConfigSubentry]:
    return [sub for sub in entry.subentries.values() if sub.subentry_type == sub_type]


def build_capability_matrix(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
) -> tuple[CapabilityItem, ...]:
    """Derive a deterministic 10-subsystem hardware capability inventory for a growbox."""
    data = entry.data
    opts = entry.options
    lung_subs = _subentries_of(entry, SUBENTRY_TYPE_LUNG_ROOM)
    lung_sub = lung_subs[0] if lung_subs else None
    irr_subs = _subentries_of(entry, SUBENTRY_TYPE_IRRIGATION_ZONE)

    # 1. Grow light
    light_eid = _opt_str(data.get(CONF_GROW_LIGHT))
    light_tier = _entity_control_tier(hass, light_eid)
    light_en: list[str] = []
    light_de: list[str] = []
    if _opt_str(data.get(CONF_GROW_LIGHT_POWER_SWITCH)):
        light_en.append("0 W power relay")
        light_de.append("0 W-Trennschalter")
    if _opt_str(opts.get(CONF_PPFD_SENSOR)):
        light_en.append("PPFD/Lux sensor")
        light_de.append("PPFD-/Lux-Sensor")

    # 2. Exhaust
    exh_eid = _opt_str(data.get(CONF_EXHAUST_FAN))
    exh_tier = _entity_control_tier(hass, exh_eid)
    exh_en: list[str] = []
    exh_de: list[str] = []
    if exh_eid and bool(data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)):
        exh_en.append("AKF cap")
        exh_de.append("AKF-Schutz")
    if _opt_str(data.get(CONF_EXHAUST_MODE_SELECT)):
        exh_en.append("external controller guard")
        exh_de.append("Controller-Konfliktschutz")

    # 3. Circulation
    raw_circ = data.get(CONF_CIRCULATION_FANS)
    circ_eids = (
        [e.strip() for e in raw_circ if isinstance(e, str) and e.strip()]
        if isinstance(raw_circ, (list, tuple))
        else []
    )
    circ_tier = _best_tier([_entity_control_tier(hass, e) for e in circ_eids])
    circ_en = f"{len(circ_eids)} fan(s)" if circ_eids else ""
    circ_de = f"{len(circ_eids)} Lüfter" if circ_eids else ""

    # 4. Dehumidification (tent + Lung Room)
    tent_dehum = _opt_str(data.get(CONF_DEHUMIDIFIER))
    room_dehum = _opt_str(lung_sub.data.get(CONF_ROOM_DEHUMIDIFIER)) if lung_sub else None
    dehum_tier = _best_tier(
        [_entity_control_tier(hass, tent_dehum), _entity_control_tier(hass, room_dehum)]
    )
    dehum_en = (
        "Tent + Lung Room"
        if (tent_dehum and room_dehum)
        else ("Lung Room" if room_dehum else ("Tent" if tent_dehum else ""))
    )
    dehum_de = (
        "Zelt + Lung Room"
        if (tent_dehum and room_dehum)
        else ("Lung Room" if room_dehum else ("Zelt" if tent_dehum else ""))
    )

    # 5. Humidification (tent + Lung Room)
    tent_hum = _opt_str(data.get(CONF_HUMIDIFIER))
    room_hum = _opt_str(lung_sub.data.get(CONF_ROOM_HUMIDIFIER)) if lung_sub else None
    hum_tier = _best_tier(
        [_entity_control_tier(hass, tent_hum), _entity_control_tier(hass, room_hum)]
    )
    hum_en = (
        "Tent + Lung Room"
        if (tent_hum and room_hum)
        else ("Lung Room" if room_hum else ("Tent" if tent_hum else ""))
    )
    hum_de = (
        "Zelt + Lung Room"
        if (tent_hum and room_hum)
        else ("Lung Room" if room_hum else ("Zelt" if tent_hum else ""))
    )

    # 6. Cooling (tent + Lung Room climate / shading)
    tent_cool = _opt_str(data.get(CONF_COOLER))
    room_clim = _opt_str(lung_sub.data.get(CONF_ROOM_CLIMATE)) if lung_sub else None
    raw_shades = lung_sub.data.get(CONF_SHADING_COVERS) if lung_sub else None
    has_shades = isinstance(raw_shades, (list, tuple)) and any(
        isinstance(c, str) and c.strip() for c in raw_shades
    )
    cool_tier = _best_tier(
        [
            _entity_control_tier(hass, tent_cool),
            _entity_control_tier(hass, room_clim),
            TIER_ON_OFF if has_shades else TIER_NONE,
        ]
    )
    cool_en_parts: list[str] = []
    cool_de_parts: list[str] = []
    if tent_cool:
        cool_en_parts.append("Tent AC")
        cool_de_parts.append("Zelt-Kühlung")
    if room_clim:
        cool_en_parts.append("Lung Room AC")
        cool_de_parts.append("Raum-Klima")
    if has_shades:
        cool_en_parts.append("Shading covers")
        cool_de_parts.append("Sonnenschutz-Rollos")

    # 7. Heating (tent + Lung Room climate)
    tent_heat = _opt_str(data.get(CONF_HEATER))
    heat_tier = _best_tier(
        [_entity_control_tier(hass, tent_heat), _entity_control_tier(hass, room_clim)]
    )
    heat_en = (
        "Tent + Lung Room"
        if (tent_heat and room_clim)
        else ("Lung Room" if room_clim else ("Tent" if tent_heat else ""))
    )
    heat_de = (
        "Zelt + Lung Room"
        if (tent_heat and room_clim)
        else ("Lung Room" if room_clim else ("Zelt" if tent_heat else ""))
    )

    # 8. Irrigation
    if not irr_subs:
        irr_tier = TIER_NONE
        irr_en = ""
        irr_de = ""
    else:
        has_vwc = any(
            str(s.data.get(CONF_IRRIGATION_MODE, "")) == IRRIGATION_MODE_MOISTURE_AUTOPILOT
            for s in irr_subs
        )
        has_ec_ph = any(
            _opt_str(s.data.get(CONF_EC_SENSOR)) or _opt_str(s.data.get(CONF_PH_SENSOR))
            for s in irr_subs
        )
        irr_tier = TIER_VARIABLE if has_vwc else TIER_ON_OFF
        en_mode = "Pulse & Soak VWC" if has_vwc else "Schedule"
        de_mode = "Pulse & Soak VWC" if has_vwc else "Intervall"
        irr_en = f"{len(irr_subs)} zone(s) · {en_mode}" + (" · EC/pH" if has_ec_ph else "")
        irr_de = f"{len(irr_subs)} Zone(n) · {de_mode}" + (" · EC/pH" if has_ec_ph else "")

    # 9. Lung Room
    if lung_sub is None:
        lr_tier = TIER_NONE
        lr_en = ""
        lr_de = ""
    else:
        vent_eid = _opt_str(lung_sub.data.get(CONF_ROOM_VENTILATION_ENTITY))
        lr_tier = _best_tier(
            [
                TIER_PASSIVE,
                _entity_control_tier(hass, vent_eid),
                _entity_control_tier(hass, room_dehum),
                _entity_control_tier(hass, room_hum),
                _entity_control_tier(hass, room_clim),
            ]
        )
        lr_en = "KWL / HRV linked" if vent_eid else "Room sensors & g/m³ check"
        lr_de = "KWL / Raumlüftung aktiv" if vent_eid else "Raumsensoren & g/m³-Check"

    # 10. Safety & Auxiliary Sensors
    sec_en: list[str] = []
    sec_de: list[str] = []
    if _opt_str(opts.get(CONF_LEAK_SENSOR)):
        sec_en.append("Leak P0")
        sec_de.append("Leck P0")
    if _opt_str(opts.get(CONF_TENT_DOOR_SENSOR)):
        sec_en.append("Door guard")
        sec_de.append("Türkontakt")
    if _opt_str(opts.get(CONF_IR_LEAF_TEMP_SENSOR)):
        sec_en.append("IR leaf")
        sec_de.append("IR-Blatt")
    if (
        _opt_str(opts.get(CONF_POWER_SENSOR))
        or _opt_str(data.get(CONF_EXHAUST_POWER_SENSOR))
        or _opt_str(opts.get(CONF_HUMIDIFIER_POWER_SENSOR))
        or _opt_str(opts.get(CONF_DEHUMIDIFIER_POWER_SENSOR))
    ):
        sec_en.append("Power / kWh")
        sec_de.append("Leistung / kWh")
    if _opt_str(opts.get(CONF_CO2_SENSOR)):
        sec_en.append("CO2")
        sec_de.append("CO2")
    if _opt_str(opts.get(CONF_OUTDOOR_WEATHER_ENTITY)):
        sec_en.append("Outdoor")
        sec_de.append("Außenwetter")
    if _opt_str(opts.get(CONF_TENT_CAMERA)):
        sec_en.append("Camera")
        sec_de.append("Kamera")

    return (
        CapabilityItem("light", light_tier, ", ".join(light_en), ", ".join(light_de)),
        CapabilityItem("exhaust", exh_tier, ", ".join(exh_en), ", ".join(exh_de)),
        CapabilityItem("circulation", circ_tier, circ_en, circ_de),
        CapabilityItem("dehumidification", dehum_tier, dehum_en, dehum_de),
        CapabilityItem("humidification", hum_tier, hum_en, hum_de),
        CapabilityItem("cooling", cool_tier, ", ".join(cool_en_parts), ", ".join(cool_de_parts)),
        CapabilityItem("heating", heat_tier, heat_en, heat_de),
        CapabilityItem("irrigation", irr_tier, irr_en, irr_de),
        CapabilityItem("lung_room", lr_tier, lr_en, lr_de),
        CapabilityItem(
            "safety_sensors",
            TIER_PASSIVE,
            ", ".join(sec_en) if sec_en else "Canopy Temp & RH",
            ", ".join(sec_de) if sec_de else "Zelt-Temp. & rF",
        ),
    )


def evaluate_setup_advisor(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    unmet_demand: UnmetDemandCounters,
    active_phase: GrowthPhase,
    warmup_hours: float = SETUP_ADVISOR_WARMUP_HOURS,
) -> SetupAdvisorReport:
    """Build capability matrix and evidence-based, brand-neutral hardware recommendations."""
    capabilities = build_capability_matrix(hass, entry)
    cap_by_key = {c.key: c for c in capabilities}
    recs: list[HardwareRecommendation] = []

    # 1) Immediate P0 safety check (never waits for 72 h climate warmup)
    if cap_by_key["irrigation"].tier != TIER_NONE and not _opt_str(
        entry.options.get(CONF_LEAK_SENSOR)
    ):
        recs.append(
            HardwareRecommendation(
                code="add_leak_sensor",
                priority="P0",
                en_title="Floor water-leak sensor (P0 flood safety)",
                de_title="Boden-Wasserlecksensor (P0-Flutschutz)",
                en_reason=(
                    "Active irrigation is configured without a linked leak sensor — "
                    "adding an inexpensive floor moisture probe unlocks instant P0 pump/valve cutoffs."
                ),
                de_reason=(
                    "Aktive Bewässerung läuft ohne verknüpften Wasserlecksensor — "
                    "ein günstiger Bodensensor schaltet sofortigen P0-Pumpen-/Ventilstopp frei."
                ),
            )
        )

    observed = max(0.0, unmet_demand.observed_hours)
    if observed >= warmup_hours:
        dehum_pct = round((unmet_demand.unmet_dehumidify_hours / observed) * 100.0, 1)
        hum_pct = round((unmet_demand.unmet_humidify_hours / observed) * 100.0, 1)
        heat_pct = round((unmet_demand.unmet_heating_hours / observed) * 100.0, 1)
        cool_pct = round((unmet_demand.unmet_cooling_hours / observed) * 100.0, 1)

        if dehum_pct >= 10.0 and cap_by_key["dehumidification"].tier == TIER_NONE:
            recs.append(
                HardwareRecommendation(
                    code="add_dehumidifier",
                    priority="P1",
                    en_title="Dehumidifier (ideally placed in the Lung Room)",
                    de_title="Luftentfeuchter (ideal im Lung Room gegen Wärmestau)",
                    en_reason=(
                        f"Canopy humidity exceeded target or exhaust drying saturated for "
                        f"{dehum_pct:.1f}% of the last {observed:.0f} h without an active dehumidifier."
                    ),
                    de_reason=(
                        f"Die Zeltfeuchte lag {dehum_pct:.1f} % der letzten {observed:.0f} h "
                        f"trotz Abluft im Sättigungs- oder Schimmelbereich ohne aktiven Entfeuchter."
                    ),
                    observed_pct=dehum_pct,
                )
            )

        if hum_pct >= 10.0 and cap_by_key["humidification"].tier == TIER_NONE:
            if active_phase is GrowthPhase.SEEDLING and not bool(
                entry.options.get(CONF_PROPAGATION_DOME_USED, False)
            ):
                recs.append(
                    HardwareRecommendation(
                        code="add_dome_or_humidifier",
                        priority="P3",
                        en_title="Propagation dome or ultrasonic/evaporative humidifier",
                        de_title="Anzuchthaube (Dome) oder Luftbefeuchter",
                        en_reason=(
                            f"Seedling air was too dry for {hum_pct:.1f}% of the last "
                            f"{observed:.0f} h — a simple dome or humidifier stabilizes early VPD."
                        ),
                        de_reason=(
                            f"Die Sämlingsluft war {hum_pct:.1f} % der letzten {observed:.0f} h "
                            f"zu trocken — eine günstige Anzuchthaube oder ein Befeuchter hilft sofort."
                        ),
                        observed_pct=hum_pct,
                    )
                )
            else:
                recs.append(
                    HardwareRecommendation(
                        code="add_humidifier",
                        priority="P3",
                        en_title="Humidifier",
                        de_title="Luftbefeuchter",
                        en_reason=(
                            f"Leaf VPD was too dry for {hum_pct:.1f}% of the last "
                            f"{observed:.0f} h without an active humidifier."
                        ),
                        de_reason=(
                            f"Der Blatt-VPD lag {hum_pct:.1f} % der letzten {observed:.0f} h "
                            f"zu trocken ohne aktiven Luftbefeuchter."
                        ),
                        observed_pct=hum_pct,
                    )
                )

        if heat_pct >= 10.0 and cap_by_key["heating"].tier == TIER_NONE:
            recs.append(
                HardwareRecommendation(
                    code="add_heater",
                    priority="P3",
                    en_title="Tent heater or root-zone heat mat",
                    de_title="Zeltheizung oder Heizmatte",
                    en_reason=(
                        f"Canopy temperature fell below the target band for {heat_pct:.1f}% "
                        f"of the last {observed:.0f} h without an active heater."
                    ),
                    de_reason=(
                        f"Die Zelt-Temperatur lag {heat_pct:.1f} % der letzten {observed:.0f} h "
                        f"unter dem Zielband ohne aktive Heizung."
                    ),
                    observed_pct=heat_pct,
                )
            )

        if cool_pct >= 8.0:
            if cap_by_key["light"].tier == TIER_ON_OFF:
                recs.append(
                    HardwareRecommendation(
                        code="upgrade_dimmable_light",
                        priority="P2",
                        en_title="Dimmable grow LED (0–10 V / PWM)",
                        de_title="Dimmbare Grow-LED (0–10 V / PWM)",
                        en_reason=(
                            f"Cooling saturated or canopy overheated for {cool_pct:.1f}% of "
                            f"{observed:.0f} h — a dimmable LED unlocks automatic thermal dimming."
                        ),
                        de_reason=(
                            f"Kühlung war {cool_pct:.1f} % von {observed:.0f} h am Limit — "
                            f"eine dimmbare LED schaltet automatisches thermisches Dimmen frei."
                        ),
                        observed_pct=cool_pct,
                    )
                )
            elif cap_by_key["exhaust"].tier in (TIER_NONE, TIER_ON_OFF):
                recs.append(
                    HardwareRecommendation(
                        code="upgrade_ec_exhaust",
                        priority="P2",
                        en_title="Variable-speed EC inline exhaust fan",
                        de_title="Stufenlose EC-Abluft",
                        en_reason=(
                            f"Heat exceeded passive capacity for {cool_pct:.1f}% of "
                            f"{observed:.0f} h — variable EC airflow smooths temperature and noise."
                        ),
                        de_reason=(
                            f"Die Wärme lag {cool_pct:.1f} % von {observed:.0f} h über der "
                            f"Grenze — stufenlose EC-Abluft regelt Temperatur und Lautstärke sauber."
                        ),
                        observed_pct=cool_pct,
                    )
                )
            elif cap_by_key["cooling"].tier == TIER_NONE:
                recs.append(
                    HardwareRecommendation(
                        code="add_cooling_or_shading",
                        priority="P3",
                        en_title="Window shading covers or Lung-Room cooling",
                        de_title="Sonnenschutz-Rollos oder Raumkühlung",
                        en_reason=(
                            f"Cooling saturated or thermal dimming triggered for {cool_pct:.1f}% "
                            f"of {observed:.0f} h despite variable exhaust."
                        ),
                        de_reason=(
                            f"Kühlsättigung oder thermisches Dimmen trat {cool_pct:.1f} % von "
                            f"{observed:.0f} h trotz variabler Abluft auf."
                        ),
                        observed_pct=cool_pct,
                    )
                )

        if cap_by_key["lung_room"].tier == TIER_NONE and max(dehum_pct, hum_pct, cool_pct) >= 10.0:
            recs.append(
                HardwareRecommendation(
                    code="add_lung_room_sensors",
                    priority="P3",
                    en_title="Lung-Room temperature & humidity sensor",
                    de_title="Temperatur- & Feuchtesensor im Lung Room",
                    en_reason=(
                        "Recurring climate bottlenecks occurred without Lung-Room telemetry — "
                        "adding one room sensor enables exact g/m³ air-exchange feasibility checks."
                    ),
                    de_reason=(
                        "Wiederkehrende Klimaengpässe traten ohne Lung-Room-Sensoren auf — "
                        "ein Raumsensor aktiviert die exakte g/m³-Zuluft-Machbarkeitsprüfung."
                    ),
                )
            )

    growbox_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    return SetupAdvisorReport(
        growbox_name=growbox_name,
        capabilities=capabilities,
        recommendations=tuple(recs),
        observed_hours=observed,
        warmup_hours=warmup_hours,
    )


def format_setup_advisor_markdown(
    reports: list[SetupAdvisorReport],
    *,
    language: str = "en",
) -> str:
    """Render capability matrices and hardware recommendations as clean Markdown."""
    lang = "de" if str(language).lower().startswith("de") else "en"
    txt = _ADVISOR_TEXT[lang]
    ch00_url = (
        f"{DOCS_GUIDE_BASE_URL}/de/00-planung-und-setup-basics.md"
        if lang == "de"
        else f"{DOCS_GUIDE_BASE_URL}/en/00-planning-and-setup-basics.md"
    )
    lines: list[str] = []

    for rep in reports:
        if len(reports) > 1:
            lines.append(f"### {rep.growbox_name}")
            lines.append("")
        lines.append(f"| {txt['col_subsystem']} | {txt['col_tier']} | {txt['col_details']} |")
        lines.append("| --- | --- | --- |")
        for cap in rep.capabilities:
            item = cap.to_dict(lang=lang)
            lines.append(f"| **{item['label']}** | `{item['tier_label']}` | {item['detail']} |")
        lines.append("")

        if rep.recommendations:
            lines.append(f"**{txt['rec_heading']}:**")
            for rec in rep.recommendations:
                title = rec.de_title if lang == "de" else rec.en_title
                reason = rec.de_reason if lang == "de" else rec.en_reason
                lines.append(f"- **[{rec.priority}] {title}:** {reason}")
            lines.append("")

        if not rep.warmup_complete:
            lines.append(
                "*"
                + txt["warmup_note"].format(
                    observed=rep.observed_hours,
                    warmup=rep.warmup_hours,
                )
                + "*"
            )
            lines.append("")
        elif not rep.recommendations:
            lines.append("**" + txt["all_good"].format(observed=rep.observed_hours) + "**")
            lines.append("")

    lines.append(
        f"[{txt['recipes_link']}]({DOCS_HARDWARE_RECIPES_URL}) · [{txt['ch00_link']}]({ch00_url})"
    )
    return "\n".join(lines).strip()
