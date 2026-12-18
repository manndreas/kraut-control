"""Deterministic setup capability inventory and data-driven hardware upgrade advisor."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from homeassistant.components.fan import FanEntityFeature
from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import CONF_NAME, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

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
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PUMP_POWER_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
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

TIER_CODES: Final[dict[str, str]] = {
    TIER_NONE: "T0",
    TIER_PASSIVE: "T1",
    TIER_ON_OFF: "T2",
    TIER_STEPPED: "T3",
    TIER_VARIABLE: "T4",
}

IMPORTANCE_CORE: Final = "core"
IMPORTANCE_HIGH: Final = "high"
IMPORTANCE_SITUATIONAL: Final = "situational"
IMPORTANCE_OPTIONAL: Final = "optional"
IMPORTANCE_NOT_NEEDED: Final = "not_needed"

_IMPORTANCE_ORDER: Final[dict[str, int]] = {
    IMPORTANCE_CORE: 0,
    IMPORTANCE_HIGH: 1,
    IMPORTANCE_SITUATIONAL: 2,
    IMPORTANCE_OPTIONAL: 3,
    IMPORTANCE_NOT_NEEDED: 4,
}

STAGE_MONITORING: Final = "monitoring"
STAGE_STARTER: Final = "starter"
STAGE_PRECISION: Final = "precision"
STAGE_FULL: Final = "full"

ADVISOR_STATUS_NONE: Final = ""
ADVISOR_STATUS_NOT_NEEDED: Final = "not_needed"
ADVISOR_STATUS_ROOM_OK: Final = "room_ok"
ADVISOR_STATUS_BOTTLENECK: Final = "bottleneck"

_RECOMMENDATION_SUBSYSTEM: Final[dict[str, str]] = {
    "add_leak_sensor": "safety_sensors",
    "add_dehumidifier": "dehumidification",
    "add_dome_or_humidifier": "humidification",
    "add_humidifier": "humidification",
    "add_heater": "heating",
    "upgrade_dimmable_light": "light",
    "upgrade_ec_exhaust": "exhaust",
    "add_cooling_or_shading": "cooling",
    "add_lung_room_sensors": "lung_room",
}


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
    importance: str = IMPORTANCE_CORE
    advisor_status: str = ADVISOR_STATUS_NONE
    recommendation_code: str | None = None

    @property
    def tier_code(self) -> str:
        """Return compact control tier badge code (``T0``–``T4``)."""
        return TIER_CODES.get(self.tier, "T0")

    def format_detail(self, *, lang: str = "en") -> str:
        """Render localized comma-separated capability details."""
        return ", ".join(part.render(lang) for part in self.details)

    def to_dict(self, *, lang: str = "en") -> dict[str, str]:
        """Serialize capability item for JSON exports or frontend display."""
        norm = normalize_language(lang)
        payload: dict[str, str] = {
            "subsystem": self.key,
            "label": t(norm, f"advisor.subsystems.{self.key}"),
            "tier": self.tier,
            "tier_code": self.tier_code,
            "tier_label": t(norm, f"advisor.tiers.{self.tier}"),
            "importance": self.importance,
            "importance_label": t(norm, f"advisor.importance.{self.importance}"),
            "advisor_status": self.advisor_status,
            "advisor_status_label": (
                t(norm, f"advisor.row_status.{self.advisor_status}") if self.advisor_status else ""
            ),
            "detail": self.format_detail(lang=norm),
        }
        if self.recommendation_code:
            payload["recommendation_code"] = self.recommendation_code
        return payload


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
    setup_stage: str = STAGE_STARTER
    active_phase: str | None = None
    status_entity_id: str | None = None

    @property
    def warmup_complete(self) -> bool:
        """Return True once enough tending-free runtime has accumulated for climate advice."""
        return self.observed_hours > 0.0 and self.observed_hours >= self.warmup_hours

    def to_dict(self, *, lang: str = "en") -> dict[str, Any]:
        """Serialize full report for JSON grow-run exports."""
        norm = normalize_language(lang)
        payload: dict[str, Any] = {
            "growbox": self.growbox_name,
            "setup_stage": self.setup_stage,
            "setup_stage_label": t(norm, f"advisor.stages.{self.setup_stage}"),
            "observed_hours": round(self.observed_hours, 1),
            "warmup_hours": self.warmup_hours,
            "warmup_complete": self.warmup_complete,
            "capabilities": [c.to_dict(lang=norm) for c in self.capabilities],
            "recommendations": [r.to_dict(lang=norm) for r in self.recommendations],
        }
        if self.active_phase:
            payload["active_phase"] = self.active_phase
        return payload


def _opt_str(val: Any) -> str | None:
    if isinstance(val, str) and val.strip():
        return val.strip()
    return None


def _safe_nonneg(val: float) -> float:
    return max(0.0, float(val)) if math.isfinite(val) else 0.0


def _bounded_pct(hours: float, observed: float) -> float:
    if not (math.isfinite(hours) and math.isfinite(observed) and observed > 0.0):
        return 0.0
    return min(100.0, max(0.0, round((hours / observed) * 100.0, 1)))


def _registry_capability(hass: HomeAssistant, entity_id: str, key: str) -> Any:
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
        return reg_entry.capabilities.get(key)
    return None


def _number_control_tier(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        try:
            n_min = float(state.attributes.get("min", 0.0))
            n_max = float(state.attributes.get("max", 100.0))
            n_step = float(state.attributes.get("step", 1.0))
        except TypeError, ValueError:
            return TIER_VARIABLE
        # Treat discrete low-step controls (e.g. UIS 0-10 fan levels, <= 12 steps) as
        # stepped rather than continuous variable control.
        if (
            math.isfinite(n_min)
            and math.isfinite(n_max)
            and math.isfinite(n_step)
            and n_step >= 1.0
            and 0.0 < (n_max - n_min) / n_step <= 12.0
        ):
            return TIER_STEPPED
    return TIER_VARIABLE


def _light_control_tier(hass: HomeAssistant, entity_id: str) -> str:
    raw_modes: Any = None
    state = hass.states.get(entity_id)
    if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        raw_modes = state.attributes.get("supported_color_modes")
    # Fall back to entity-registry capabilities on cold boot before the state loads.
    if not (isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes):
        raw_modes = _registry_capability(hass, entity_id, "supported_color_modes")
    if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
        if not any(m not in ("onoff", "unknown") for m in raw_modes):
            return TIER_ON_OFF
    return TIER_VARIABLE


def _fan_control_tier(hass: HomeAssistant, entity_id: str) -> str:
    raw_feats: Any = None
    state = hass.states.get(entity_id)
    if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        raw_feats = state.attributes.get("supported_features")
    # Fall back to entity-registry features on cold boot before the state loads.
    if raw_feats is None:
        reg_entry = er.async_get(hass).async_get(entity_id)
        if reg_entry is not None:
            raw_feats = reg_entry.supported_features
    if raw_feats is not None and not isinstance(raw_feats, bool):
        try:
            feats = int(raw_feats)
        except TypeError, ValueError:
            return TIER_VARIABLE
        if feats & FanEntityFeature.SET_SPEED:
            return TIER_VARIABLE
        if feats & FanEntityFeature.PRESET_MODE:
            return TIER_STEPPED
        return TIER_ON_OFF
    return TIER_VARIABLE


def _entity_control_tier(hass: HomeAssistant, entity_id: str | None) -> str:
    """Classify a Home Assistant actuator entity into none/on_off/stepped/variable."""
    if not entity_id:
        return TIER_NONE
    if entity_id.startswith("switch."):
        return TIER_ON_OFF
    if entity_id.startswith("select."):
        return TIER_STEPPED
    if entity_id.startswith("number."):
        return _number_control_tier(hass, entity_id)
    if entity_id.startswith(("climate.", "humidifier.")):
        return TIER_VARIABLE
    if entity_id.startswith("light."):
        return _light_control_tier(hass, entity_id)
    if entity_id.startswith("fan."):
        return _fan_control_tier(hass, entity_id)
    return TIER_ON_OFF


def _best_tier(tiers: list[str]) -> str:
    rank = {TIER_NONE: 0, TIER_PASSIVE: 1, TIER_ON_OFF: 2, TIER_STEPPED: 3, TIER_VARIABLE: 4}
    return max(tiers, key=lambda t: rank.get(t, 0), default=TIER_NONE)


def _subentries_of(entry: ConfigEntry[Any], sub_type: str) -> list[ConfigSubentry]:
    return [sub for sub in entry.subentries.values() if sub.subentry_type == sub_type]


def _climate_supports_mode(hass: HomeAssistant, entity_id: str | None, mode: str) -> bool:
    """Return True if ``climate.*`` entity supports ``mode`` (cold-boot-safe via registry)."""
    if not entity_id:
        return False
    raw_modes: Any = None
    state = hass.states.get(entity_id)
    if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        raw_modes = state.attributes.get("hvac_modes")
    if not (isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes):
        raw_modes = _registry_capability(hass, entity_id, "hvac_modes")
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


def _resolve_subsystem_importance(
    subsystem: str,
    *,
    active_phase: GrowthPhase | None,
) -> str:
    """Return phase-aware importance tier for ``subsystem``."""
    is_post_harvest = active_phase in (GrowthPhase.DRYING, GrowthPhase.CURING)
    if is_post_harvest and subsystem in ("light", "irrigation"):
        return IMPORTANCE_NOT_NEEDED
    if subsystem in ("light", "exhaust", "circulation", "safety_sensors"):
        return IMPORTANCE_CORE
    if subsystem in ("lung_room", "dehumidification"):
        return IMPORTANCE_HIGH
    if subsystem in ("humidification", "heating", "cooling"):
        return IMPORTANCE_SITUATIONAL
    return IMPORTANCE_OPTIONAL


def _resolve_setup_stage(
    cap_by_key: dict[str, CapabilityItem],
    *,
    active_phase: GrowthPhase,
    has_p0_rec: bool,
) -> str:
    """Derive an honest qualitative automation stage without penalizing unneeded hardware."""
    is_post_harvest = active_phase in (GrowthPhase.DRYING, GrowthPhase.CURING)
    exh = cap_by_key["exhaust"].tier
    light = cap_by_key["light"].tier
    dehum = cap_by_key["dehumidification"].tier
    lung = cap_by_key["lung_room"].tier
    active_climate_count = sum(
        1
        for key in ("dehumidification", "humidification", "heating", "cooling")
        if cap_by_key[key].tier in (TIER_ON_OFF, TIER_STEPPED, TIER_VARIABLE)
    )
    has_irrigation = cap_by_key["irrigation"].tier in (TIER_ON_OFF, TIER_STEPPED, TIER_VARIABLE)

    if is_post_harvest:
        has_any_core = exh != TIER_NONE or dehum != TIER_NONE
        has_precision_core = exh in (TIER_STEPPED, TIER_VARIABLE) and (
            dehum != TIER_NONE or lung != TIER_NONE
        )
    else:
        has_any_core = light != TIER_NONE or exh != TIER_NONE
        has_precision_core = light in (TIER_STEPPED, TIER_VARIABLE) and exh in (
            TIER_STEPPED,
            TIER_VARIABLE,
        )

    if not has_any_core:
        return STAGE_MONITORING
    if not has_precision_core:
        return STAGE_STARTER
    # Active P0 safety gaps (e.g. irrigation without a leak sensor) cap stage at precision.
    if not has_p0_rec and lung != TIER_NONE and (active_climate_count >= 1 or has_irrigation):
        return STAGE_FULL
    return STAGE_PRECISION


def _build_safety_sensor_details(
    hass: HomeAssistant,
    data: Mapping[str, Any],
    opts: Mapping[str, Any],
    *,
    tent_power_candidates: list[str],
    irr_subs: Sequence[ConfigSubentry] = (),
) -> tuple[DetailSpec, ...]:
    sec_details: list[DetailSpec] = []
    for opt_key, spec_key in (
        (CONF_LEAK_SENSOR, "leak_p0"),
        (CONF_TENT_DOOR_SENSOR, "door_guard"),
        (CONF_IR_LEAF_TEMP_SENSOR, "ir_leaf"),
    ):
        if _opt_str(opts.get(opt_key)):
            sec_details.append(DetailSpec(spec_key))
    if (
        _opt_str(opts.get(CONF_POWER_SENSOR))
        or _opt_str(data.get(CONF_EXHAUST_POWER_SENSOR))
        or _opt_str(opts.get(CONF_HUMIDIFIER_POWER_SENSOR))
        or _opt_str(opts.get(CONF_DEHUMIDIFIER_POWER_SENSOR))
        or any(_opt_str(sub.data.get(CONF_PUMP_POWER_SENSOR)) for sub in irr_subs)
        or any(discover_device_power_sensor(hass, eid) is not None for eid in tent_power_candidates)
    ):
        sec_details.append(DetailSpec("power_kwh"))
    for opt_key, spec_key in (
        (CONF_CO2_SENSOR, "co2"),
        (CONF_OUTDOOR_WEATHER_ENTITY, "outdoor"),
        (CONF_TENT_CAMERA, "camera"),
    ):
        if _opt_str(opts.get(opt_key)):
            sec_details.append(DetailSpec(spec_key))
    return tuple(sec_details) if sec_details else (DetailSpec("default_canopy"),)


def _build_irrigation_capability(
    irr_subs: list[ConfigSubentry],
) -> tuple[str, tuple[DetailSpec, ...]]:
    if not irr_subs:
        return TIER_NONE, ()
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
    return irr_tier, irr_details


def _build_cooling_capability(
    hass: HomeAssistant,
    *,
    tent_cool: str | None,
    room_clim_cool: str | None,
    lung_sub: ConfigSubentry | None,
) -> tuple[str, tuple[DetailSpec, ...]]:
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
    return cool_tier, tuple(cool_details)


def build_capability_matrix(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    active_phase: GrowthPhase | None = None,
) -> tuple[CapabilityItem, ...]:
    """Derive a deterministic, importance-sorted 10-subsystem hardware inventory."""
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
    if light_eid is not None and discover_uis_mode_select(hass, light_eid) is not None:
        light_details.append(DetailSpec("controller_guard"))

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

    # 4-7. Climate actuators (tent + Lung Room)
    tent_dehum = _opt_str(data.get(CONF_DEHUMIDIFIER))
    room_dehum = _opt_str(lung_sub.data.get(CONF_ROOM_DEHUMIDIFIER)) if lung_sub else None
    dehum_tier = _best_tier(
        [_entity_control_tier(hass, tent_dehum), _entity_control_tier(hass, room_dehum)]
    )

    tent_hum = _opt_str(data.get(CONF_HUMIDIFIER))
    room_hum = _opt_str(lung_sub.data.get(CONF_ROOM_HUMIDIFIER)) if lung_sub else None
    hum_tier = _best_tier(
        [_entity_control_tier(hass, tent_hum), _entity_control_tier(hass, room_hum)]
    )

    tent_cool = _opt_str(data.get(CONF_COOLER))
    room_clim = _opt_str(lung_sub.data.get(CONF_ROOM_CLIMATE)) if lung_sub else None
    room_clim_cool = room_clim if _climate_supports_mode(hass, room_clim, "cool") else None
    room_clim_heat = room_clim if _climate_supports_mode(hass, room_clim, "heat") else None
    cool_tier, cool_details = _build_cooling_capability(
        hass,
        tent_cool=tent_cool,
        room_clim_cool=room_clim_cool,
        lung_sub=lung_sub,
    )

    tent_heat = _opt_str(data.get(CONF_HEATER))
    heat_tier = _best_tier(
        [_entity_control_tier(hass, tent_heat), _entity_control_tier(hass, room_clim_heat)]
    )

    # 8. Irrigation & 9. Lung Room
    irr_tier, irr_details = _build_irrigation_capability(irr_subs)
    if lung_sub is None:
        lr_tier = TIER_NONE
        lr_details: tuple[DetailSpec, ...] = ()
    else:
        vent_eid = _opt_str(lung_sub.data.get(CONF_ROOM_VENTILATION_ENTITY))
        extract_eid = _opt_str(lung_sub.data.get(CONF_ROOM_EXTRACT_FAN))
        raw_shades = lung_sub.data.get(CONF_SHADING_COVERS)
        has_room_shades = isinstance(raw_shades, (list, tuple)) and any(
            isinstance(c, str) and c.strip() for c in raw_shades
        )
        # Any linked lung room provides passive sensors (delta-AH checks) as a T1 floor.
        lr_tier = _best_tier(
            [
                TIER_PASSIVE,
                _entity_control_tier(hass, vent_eid),
                _entity_control_tier(hass, extract_eid),
                _entity_control_tier(hass, room_dehum),
                _entity_control_tier(hass, room_hum),
                _entity_control_tier(hass, room_clim),
                TIER_ON_OFF if has_room_shades else TIER_NONE,
            ]
        )
        lr_details = (
            DetailSpec("kwl_linked" if (vent_eid or extract_eid) else "room_sensors_gm3"),
        )

    # 10. Safety & Auxiliary Sensors
    irr_actuators = [
        act_id
        for sub in irr_subs
        if (act_id := _opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None
    ]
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
            *irr_actuators,
        )
        if eid is not None
    ]
    sec_details = _build_safety_sensor_details(
        hass,
        data,
        opts,
        tent_power_candidates=tent_power_candidates,
        irr_subs=irr_subs,
    )

    raw_items = (
        CapabilityItem(
            "light",
            light_tier,
            tuple(light_details),
            importance=_resolve_subsystem_importance("light", active_phase=active_phase),
        ),
        CapabilityItem(
            "exhaust",
            exh_tier,
            tuple(exh_details),
            importance=_resolve_subsystem_importance("exhaust", active_phase=active_phase),
        ),
        CapabilityItem(
            "circulation",
            circ_tier,
            circ_details,
            importance=_resolve_subsystem_importance("circulation", active_phase=active_phase),
        ),
        CapabilityItem(
            "safety_sensors",
            TIER_PASSIVE,
            sec_details,
            importance=_resolve_subsystem_importance("safety_sensors", active_phase=active_phase),
        ),
        CapabilityItem(
            "lung_room",
            lr_tier,
            lr_details,
            importance=_resolve_subsystem_importance("lung_room", active_phase=active_phase),
        ),
        CapabilityItem(
            "dehumidification",
            dehum_tier,
            _location_details(tent_dehum, room_dehum),
            importance=_resolve_subsystem_importance("dehumidification", active_phase=active_phase),
        ),
        CapabilityItem(
            "humidification",
            hum_tier,
            _location_details(tent_hum, room_hum),
            importance=_resolve_subsystem_importance("humidification", active_phase=active_phase),
        ),
        CapabilityItem(
            "heating",
            heat_tier,
            _location_details(tent_heat, room_clim_heat),
            importance=_resolve_subsystem_importance("heating", active_phase=active_phase),
        ),
        CapabilityItem(
            "cooling",
            cool_tier,
            cool_details,
            importance=_resolve_subsystem_importance("cooling", active_phase=active_phase),
        ),
        CapabilityItem(
            "irrigation",
            irr_tier,
            irr_details,
            importance=_resolve_subsystem_importance("irrigation", active_phase=active_phase),
        ),
    )
    return tuple(sorted(raw_items, key=lambda item: _IMPORTANCE_ORDER.get(item.importance, 99)))


def _collect_climate_recommendations(
    entry: ConfigEntry[Any],
    cap_by_key: dict[str, CapabilityItem],
    *,
    unmet_demand: UnmetDemandCounters,
    active_phase: GrowthPhase,
    observed: float,
) -> tuple[list[HardwareRecommendation], set[str]]:
    recs: list[HardwareRecommendation] = []
    suppressed_room_ok: set[str] = set()
    dehum_pct = _bounded_pct(unmet_demand.unmet_dehumidify_hours, observed)
    hum_pct = _bounded_pct(unmet_demand.unmet_humidify_hours, observed)
    heat_pct = _bounded_pct(unmet_demand.unmet_heating_hours, observed)
    cool_pct = _bounded_pct(unmet_demand.unmet_cooling_hours, observed)
    is_post_harvest = active_phase in (GrowthPhase.DRYING, GrowthPhase.CURING)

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
    # Heat stress uses a tighter 8% threshold and prefers cheaper fixes (dimmable light,
    # then EC exhaust) before recommending dedicated AC/shading hardware.
    if cool_pct >= 8.0:
        # Suppress "room_ok" on cooling/lung_room even when the bottleneck routes to light.
        suppressed_room_ok.add("cooling")
        suppressed_room_ok.add("lung_room")
        if not is_post_harvest and cap_by_key["light"].tier == TIER_ON_OFF:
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
    if max(dehum_pct, hum_pct, heat_pct) >= 10.0:
        suppressed_room_ok.add("lung_room")
    if cap_by_key["lung_room"].tier == TIER_NONE and max(dehum_pct, hum_pct, cool_pct) >= 10.0:
        recs.append(HardwareRecommendation(code="add_lung_room_sensors", priority="P3"))
    return recs, suppressed_room_ok


def evaluate_setup_advisor(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    unmet_demand: UnmetDemandCounters,
    active_phase: GrowthPhase,
    warmup_hours: float = SETUP_ADVISOR_WARMUP_HOURS,
    status_entity_id: str | None = None,
) -> SetupAdvisorReport:
    """Build capability matrix and evidence-based, brand-neutral hardware recommendations."""
    capabilities = build_capability_matrix(hass, entry, active_phase=active_phase)
    cap_by_key = {c.key: c for c in capabilities}
    recs: list[HardwareRecommendation] = []
    suppressed_room_ok: set[str] = set()

    # 1) Immediate P0 safety check (never waits for 72 h climate warmup)
    if cap_by_key["irrigation"].tier != TIER_NONE and not _opt_str(
        entry.options.get(CONF_LEAK_SENSOR)
    ):
        recs.append(HardwareRecommendation(code="add_leak_sensor", priority="P0"))

    observed = _safe_nonneg(unmet_demand.observed_hours)
    safe_warmup = _safe_nonneg(warmup_hours)
    warmup_complete = observed > 0.0 and observed >= safe_warmup
    if warmup_complete:
        climate_recs, suppressed_room_ok = _collect_climate_recommendations(
            entry,
            cap_by_key,
            unmet_demand=unmet_demand,
            active_phase=active_phase,
            observed=observed,
        )
        recs.extend(climate_recs)

    rec_by_subsystem: dict[str, HardwareRecommendation] = {}
    for rec in recs:
        target_sub = _RECOMMENDATION_SUBSYSTEM.get(rec.code)
        if target_sub and target_sub not in rec_by_subsystem:
            rec_by_subsystem[target_sub] = rec

    annotated_caps: list[CapabilityItem] = []
    for cap in capabilities:
        linked_rec = rec_by_subsystem.get(cap.key)
        row_status = ADVISOR_STATUS_NONE
        rec_code: str | None = None
        if linked_rec is not None:
            row_status = ADVISOR_STATUS_BOTTLENECK
            rec_code = linked_rec.code
        elif cap.importance == IMPORTANCE_NOT_NEEDED and cap.tier == TIER_NONE:
            row_status = ADVISOR_STATUS_NOT_NEEDED
        # Post-warmup with no unmet demand: mark unconfigured optional climate gear room_ok.
        elif (
            warmup_complete
            and cap.tier == TIER_NONE
            and cap.importance in (IMPORTANCE_SITUATIONAL, IMPORTANCE_HIGH)
            and cap.key not in suppressed_room_ok
        ):
            row_status = ADVISOR_STATUS_ROOM_OK
        annotated_caps.append(
            CapabilityItem(
                key=cap.key,
                tier=cap.tier,
                details=cap.details,
                importance=cap.importance,
                advisor_status=row_status,
                recommendation_code=rec_code,
            )
        )

    setup_stage = _resolve_setup_stage(
        cap_by_key,
        active_phase=active_phase,
        has_p0_rec=any(r.priority == "P0" for r in recs),
    )
    growbox_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    return SetupAdvisorReport(
        growbox_name=growbox_name,
        capabilities=tuple(annotated_caps),
        recommendations=tuple(recs),
        observed_hours=observed,
        warmup_hours=safe_warmup,
        setup_stage=setup_stage,
        active_phase=active_phase.value,
        status_entity_id=status_entity_id,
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
        stage_label = t(lang, f"advisor.stages.{rep.setup_stage}")
        if len(reports) > 1:
            safe_name = " ".join(rep.growbox_name.splitlines()).strip()
            lines.append(f"### {safe_name} — {stage_label}")
            lines.append("")
        else:
            lines.append(f"**{t(lang, 'advisor.ui.stage_label')}:** `{stage_label}`")
            lines.append("")
        lines.append(
            f"| {t(lang, 'advisor.ui.col_importance')} "
            f"| {t(lang, 'advisor.ui.col_subsystem')} "
            f"| {t(lang, 'advisor.ui.col_tier')} "
            f"| {t(lang, 'advisor.ui.col_details')} |"
        )
        lines.append("| --- | --- | --- | --- |")
        for cap in rep.capabilities:
            item = cap.to_dict(lang=lang)
            detail_parts = [p for p in (item["detail"], item["advisor_status_label"]) if p]
            detail_text = " · ".join(detail_parts)
            lines.append(
                f"| {item['importance_label']} "
                f"| **{item['label']}** "
                f"| `{item['tier_code']} · {item['tier_label']}` "
                f"| {detail_text} |"
            )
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
        entry_payload: dict[str, Any] = {
            "growbox": rep.growbox_name,
            "setup_stage": rep.setup_stage,
            "observed_hours": round(rep.observed_hours, 1),
            "warmup_hours": rep.warmup_hours,
            "warmup_complete": rep.warmup_complete,
            "i18n": {
                loc: {
                    "setup_stage_label": t(loc, f"advisor.stages.{rep.setup_stage}"),
                    "capabilities": [cap.to_dict(lang=loc) for cap in rep.capabilities],
                    "recommendations": [rec.to_dict(lang=loc) for rec in rep.recommendations],
                }
                for loc in norm_locales
            },
        }
        if rep.active_phase:
            entry_payload["active_phase"] = rep.active_phase
        if rep.status_entity_id:
            entry_payload["status_entity_id"] = rep.status_entity_id
        serialized.append(entry_payload)
    return serialized
