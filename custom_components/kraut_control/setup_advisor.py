"""Deterministic setup capability inventory and data-driven hardware upgrade advisor."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final

from homeassistant.components.fan import FanEntityFeature
from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from .adapters import discover_device_power_sensor, discover_uis_mode_select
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
from .i18n import format_number, normalize_language, t

TIER_NONE: Final = "none"
TIER_PASSIVE: Final = "passive"
TIER_ON_OFF: Final = "on_off"
TIER_STEPPED: Final = "stepped"
TIER_VARIABLE: Final = "variable"


@dataclass(frozen=True, slots=True)
class DetailSpec:
    """Language-neutral capability detail fragment resolved via ``i18n.t``."""

    key: str
    params: tuple[tuple[str, Any], ...] = ()
    nested_keys: tuple[tuple[str, str], ...] = ()

    def render(self, lang: str) -> str:
        """Render this detail fragment in ``lang``."""
        kwargs = dict(self.params)
        for param_name, nested_key in self.nested_keys:
            kwargs[param_name] = t(lang, f"advisor.details.{nested_key}")
        return t(lang, f"advisor.details.{self.key}", **kwargs)


@dataclass(frozen=True, slots=True)
class CapabilityItem:
    """One subsystem row in a growbox's hardware capability inventory."""

    key: str
    tier: str
    details: tuple[DetailSpec, ...] = ()

    def format_detail(self, *, lang: str = "en") -> str:
        """Render localized comma-separated capability details."""
        return ", ".join(part.render(lang) for part in self.details)

    def to_dict(self, *, lang: str = "en") -> dict[str, str]:
        """Serialize capability item for JSON exports or frontend display."""
        norm = normalize_language(lang)
        return {
            "subsystem": self.key,
            "label": t(norm, f"advisor.subsystems.{self.key}"),
            "tier": self.tier,
            "tier_label": t(norm, f"advisor.tiers.{self.tier}"),
            "detail": self.format_detail(lang=norm),
        }


@dataclass(frozen=True, slots=True)
class HardwareRecommendation:
    """One brand-neutral, telemetry-backed hardware upgrade recommendation."""

    code: str
    priority: str
    observed_pct: float | None = None
    observed_hours: float | None = None

    def title(self, *, lang: str = "en") -> str:
        """Return localized recommendation title."""
        return t(lang, f"advisor.recommendations.{self.code}.title")

    def reason(self, *, lang: str = "en") -> str:
        """Return localized recommendation rationale."""
        return t(
            lang,
            f"advisor.recommendations.{self.code}.reason",
            pct=format_number(
                self.observed_pct if self.observed_pct is not None else 0.0,
                lang,
                decimals=1,
            ),
            observed=format_number(
                self.observed_hours if self.observed_hours is not None else 0.0,
                lang,
                decimals=0,
            ),
        )

    def to_dict(self, *, lang: str = "en") -> dict[str, Any]:
        """Serialize recommendation for JSON exports."""
        norm = normalize_language(lang)
        payload: dict[str, Any] = {
            "code": self.code,
            "priority": self.priority,
            "title": self.title(lang=norm),
            "reason": self.reason(lang=norm),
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


def _climate_supports_mode(hass: HomeAssistant, entity_id: str | None, mode: str) -> bool:
    """Return True if ``climate.*`` entity supports ``mode`` (or modes are unavailable)."""
    if not entity_id:
        return False
    state = hass.states.get(entity_id)
    if state is None:
        return True
    raw_modes = state.attributes.get("hvac_modes")
    if not isinstance(raw_modes, (list, tuple, set, frozenset)) or not raw_modes:
        return True
    normalized = {str(m).strip().lower() for m in raw_modes}
    return mode in normalized or "heat_cool" in normalized


def _location_details(tent_eid: str | None, room_eid: str | None) -> tuple[DetailSpec, ...]:
    if tent_eid and room_eid:
        return (DetailSpec("location_both"),)
    if room_eid:
        return (DetailSpec("location_room"),)
    if tent_eid:
        return (DetailSpec("location_tent"),)
    return ()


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
    light_details: list[DetailSpec] = []
    if _opt_str(data.get(CONF_GROW_LIGHT_POWER_SWITCH)):
        light_details.append(DetailSpec("zero_watt_relay"))
    if _opt_str(opts.get(CONF_PPFD_SENSOR)):
        light_details.append(DetailSpec("ppfd_sensor"))

    # 2. Exhaust
    exh_eid = _opt_str(data.get(CONF_EXHAUST_FAN))
    exh_tier = _entity_control_tier(hass, exh_eid)
    exh_details: list[DetailSpec] = []
    if exh_eid and bool(data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)):
        exh_details.append(DetailSpec("akf_cap"))
    if _opt_str(data.get(CONF_EXHAUST_MODE_SELECT)) or (
        exh_eid is not None and discover_uis_mode_select(hass, exh_eid) is not None
    ):
        exh_details.append(DetailSpec("controller_guard"))

    # 3. Circulation
    raw_circ = data.get(CONF_CIRCULATION_FANS)
    circ_eids = (
        [e.strip() for e in raw_circ if isinstance(e, str) and e.strip()]
        if isinstance(raw_circ, (list, tuple))
        else []
    )
    circ_tier = _best_tier([_entity_control_tier(hass, e) for e in circ_eids])
    circ_details_list: list[DetailSpec] = []
    if circ_eids:
        circ_details_list.append(DetailSpec("fans_count", params=(("count", len(circ_eids)),)))
        if any(discover_uis_mode_select(hass, e) is not None for e in circ_eids):
            circ_details_list.append(DetailSpec("controller_guard"))
    circ_details = tuple(circ_details_list)

    # 4. Dehumidification (tent + Lung Room)
    tent_dehum = _opt_str(data.get(CONF_DEHUMIDIFIER))
    room_dehum = _opt_str(lung_sub.data.get(CONF_ROOM_DEHUMIDIFIER)) if lung_sub else None
    dehum_tier = _best_tier(
        [_entity_control_tier(hass, tent_dehum), _entity_control_tier(hass, room_dehum)]
    )

    # 5. Humidification (tent + Lung Room)
    tent_hum = _opt_str(data.get(CONF_HUMIDIFIER))
    room_hum = _opt_str(lung_sub.data.get(CONF_ROOM_HUMIDIFIER)) if lung_sub else None
    hum_tier = _best_tier(
        [_entity_control_tier(hass, tent_hum), _entity_control_tier(hass, room_hum)]
    )

    # 6. Cooling (tent + Lung Room climate / shading)
    tent_cool = _opt_str(data.get(CONF_COOLER))
    room_clim = _opt_str(lung_sub.data.get(CONF_ROOM_CLIMATE)) if lung_sub else None
    room_clim_cool = room_clim if _climate_supports_mode(hass, room_clim, "cool") else None
    room_clim_heat = room_clim if _climate_supports_mode(hass, room_clim, "heat") else None
    raw_shades = lung_sub.data.get(CONF_SHADING_COVERS) if lung_sub else None
    has_shades = isinstance(raw_shades, (list, tuple)) and any(
        isinstance(c, str) and c.strip() for c in raw_shades
    )
    cool_tier = _best_tier(
        [
            _entity_control_tier(hass, tent_cool),
            _entity_control_tier(hass, room_clim_cool),
            TIER_ON_OFF if has_shades else TIER_NONE,
        ]
    )
    cool_details: list[DetailSpec] = []
    if tent_cool:
        cool_details.append(DetailSpec("tent_ac"))
    if room_clim_cool:
        cool_details.append(DetailSpec("room_ac"))
    if has_shades:
        cool_details.append(DetailSpec("shading_covers"))

    # 7. Heating (tent + Lung Room climate)
    tent_heat = _opt_str(data.get(CONF_HEATER))
    heat_tier = _best_tier(
        [_entity_control_tier(hass, tent_heat), _entity_control_tier(hass, room_clim_heat)]
    )

    # 8. Irrigation
    if not irr_subs:
        irr_tier = TIER_NONE
        irr_details: tuple[DetailSpec, ...] = ()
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
        irr_details = (
            DetailSpec(
                "irrigation_summary_ec_ph" if has_ec_ph else "irrigation_summary",
                params=(("count", len(irr_subs)),),
                nested_keys=(
                    ("mode", "irrigation_mode_vwc" if has_vwc else "irrigation_mode_schedule"),
                ),
            ),
        )

    # 9. Lung Room
    if lung_sub is None:
        lr_tier = TIER_NONE
        lr_details: tuple[DetailSpec, ...] = ()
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
        lr_details = (DetailSpec("kwl_linked" if vent_eid else "room_sensors_gm3"),)

    # 10. Safety & Auxiliary Sensors
    sec_details: list[DetailSpec] = []
    if _opt_str(opts.get(CONF_LEAK_SENSOR)):
        sec_details.append(DetailSpec("leak_p0"))
    if _opt_str(opts.get(CONF_TENT_DOOR_SENSOR)):
        sec_details.append(DetailSpec("door_guard"))
    if _opt_str(opts.get(CONF_IR_LEAF_TEMP_SENSOR)):
        sec_details.append(DetailSpec("ir_leaf"))
    tent_power_candidates = [
        eid
        for eid in (
            light_eid,
            _opt_str(data.get(CONF_GROW_LIGHT_POWER_SWITCH)),
            exh_eid,
            *circ_eids,
            tent_hum,
            tent_dehum,
            tent_heat,
            tent_cool,
        )
        if eid is not None
    ]
    if (
        _opt_str(opts.get(CONF_POWER_SENSOR))
        or _opt_str(data.get(CONF_EXHAUST_POWER_SENSOR))
        or _opt_str(opts.get(CONF_HUMIDIFIER_POWER_SENSOR))
        or _opt_str(opts.get(CONF_DEHUMIDIFIER_POWER_SENSOR))
        or any(discover_device_power_sensor(hass, eid) is not None for eid in tent_power_candidates)
    ):
        sec_details.append(DetailSpec("power_kwh"))
    if _opt_str(opts.get(CONF_CO2_SENSOR)):
        sec_details.append(DetailSpec("co2"))
    if _opt_str(opts.get(CONF_OUTDOOR_WEATHER_ENTITY)):
        sec_details.append(DetailSpec("outdoor"))
    if _opt_str(opts.get(CONF_TENT_CAMERA)):
        sec_details.append(DetailSpec("camera"))

    return (
        CapabilityItem("light", light_tier, tuple(light_details)),
        CapabilityItem("exhaust", exh_tier, tuple(exh_details)),
        CapabilityItem("circulation", circ_tier, circ_details),
        CapabilityItem("dehumidification", dehum_tier, _location_details(tent_dehum, room_dehum)),
        CapabilityItem("humidification", hum_tier, _location_details(tent_hum, room_hum)),
        CapabilityItem("cooling", cool_tier, tuple(cool_details)),
        CapabilityItem("heating", heat_tier, _location_details(tent_heat, room_clim_heat)),
        CapabilityItem("irrigation", irr_tier, irr_details),
        CapabilityItem("lung_room", lr_tier, lr_details),
        CapabilityItem(
            "safety_sensors",
            TIER_PASSIVE,
            tuple(sec_details) if sec_details else (DetailSpec("default_canopy"),),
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
        recs.append(HardwareRecommendation(code="add_leak_sensor", priority="P0"))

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
                    observed_pct=dehum_pct,
                    observed_hours=observed,
                )
            )

        if hum_pct >= 10.0 and cap_by_key["humidification"].tier == TIER_NONE:
            hum_code = (
                "add_dome_or_humidifier"
                if active_phase is GrowthPhase.SEEDLING
                and not bool(entry.options.get(CONF_PROPAGATION_DOME_USED, False))
                else "add_humidifier"
            )
            recs.append(
                HardwareRecommendation(
                    code=hum_code,
                    priority="P3",
                    observed_pct=hum_pct,
                    observed_hours=observed,
                )
            )

        if heat_pct >= 10.0 and cap_by_key["heating"].tier == TIER_NONE:
            recs.append(
                HardwareRecommendation(
                    code="add_heater",
                    priority="P3",
                    observed_pct=heat_pct,
                    observed_hours=observed,
                )
            )

        if cool_pct >= 8.0:
            if cap_by_key["light"].tier == TIER_ON_OFF:
                recs.append(
                    HardwareRecommendation(
                        code="upgrade_dimmable_light",
                        priority="P2",
                        observed_pct=cool_pct,
                        observed_hours=observed,
                    )
                )
            elif cap_by_key["exhaust"].tier in (TIER_NONE, TIER_ON_OFF):
                recs.append(
                    HardwareRecommendation(
                        code="upgrade_ec_exhaust",
                        priority="P2",
                        observed_pct=cool_pct,
                        observed_hours=observed,
                    )
                )
            elif cap_by_key["cooling"].tier == TIER_NONE:
                recs.append(
                    HardwareRecommendation(
                        code="add_cooling_or_shading",
                        priority="P3",
                        observed_pct=cool_pct,
                        observed_hours=observed,
                    )
                )

        if cap_by_key["lung_room"].tier == TIER_NONE and max(dehum_pct, hum_pct, cool_pct) >= 10.0:
            recs.append(HardwareRecommendation(code="add_lung_room_sensors", priority="P3"))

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
    lang = normalize_language(language)
    ch00_file = t(lang, "guide.chapters.planning.file")
    ch00_url = f"{DOCS_GUIDE_BASE_URL}/{lang}/{ch00_file}"
    lines: list[str] = []

    for rep in reports:
        if len(reports) > 1:
            lines.append(f"### {rep.growbox_name}")
            lines.append("")
        lines.append(
            f"| {t(lang, 'advisor.ui.col_subsystem')} "
            f"| {t(lang, 'advisor.ui.col_tier')} "
            f"| {t(lang, 'advisor.ui.col_details')} |"
        )
        lines.append("| --- | --- | --- |")
        for cap in rep.capabilities:
            item = cap.to_dict(lang=lang)
            lines.append(f"| **{item['label']}** | `{item['tier_label']}` | {item['detail']} |")
        lines.append("")

        if rep.recommendations:
            lines.append(f"**{t(lang, 'advisor.ui.rec_heading')}:**")
            for rec in rep.recommendations:
                lines.append(
                    f"- **[{rec.priority}] {rec.title(lang=lang)}:** {rec.reason(lang=lang)}"
                )
            lines.append("")

        if not rep.warmup_complete:
            lines.append(
                "*"
                + t(
                    lang,
                    "advisor.ui.warmup_note",
                    observed=format_number(rep.observed_hours, lang, decimals=1),
                    warmup=format_number(rep.warmup_hours, lang, decimals=0),
                )
                + "*"
            )
            lines.append("")
        elif not rep.recommendations:
            lines.append(
                "**"
                + t(
                    lang,
                    "advisor.ui.all_good",
                    observed=format_number(rep.observed_hours, lang, decimals=0),
                )
                + "**"
            )
            lines.append("")

    lines.append(
        f"[{t(lang, 'advisor.ui.recipes_link')}]({DOCS_HARDWARE_RECIPES_URL}) · "
        f"[{t(lang, 'advisor.ui.ch00_link')}]({ch00_url})"
    )
    return "\n".join(lines).strip()


def serialize_setup_advisor_reports(
    reports: Sequence[SetupAdvisorReport],
    *,
    locales: Sequence[str] = ("en", "de"),
) -> list[dict[str, Any]]:
    """Serialize setup advisor reports with per-locale strings for frontend cards."""
    norm_locales = tuple(dict.fromkeys(normalize_language(loc) for loc in locales)) or ("en",)
    serialized: list[dict[str, Any]] = []
    for rep in reports:
        serialized.append(
            {
                "growbox": rep.growbox_name,
                "observed_hours": round(rep.observed_hours, 1),
                "warmup_hours": rep.warmup_hours,
                "warmup_complete": rep.warmup_complete,
                "i18n": {
                    loc: {
                        "capabilities": [cap.to_dict(lang=loc) for cap in rep.capabilities],
                        "recommendations": [rec.to_dict(lang=loc) for rec in rep.recommendations],
                    }
                    for loc in norm_locales
                },
            }
        )
    return serialized
