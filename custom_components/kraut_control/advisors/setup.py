"""Deterministic setup capability inventory and data-driven hardware upgrade advisor."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final, cast

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant

from ..adapters import discover_device_power_sensor, resolve_tent_bindings
from ..bindings import TentBindingsResolution, get_role_binding, get_role_control
from ..cameras import resolve_configured_cameras
from ..coercion import opt_str as _opt_str
from ..const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_EC_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHADING_COVERS,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_STRATIFICATION_ADVISOR_PCT,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SETUP_ADVISOR_WARMUP_HOURS,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    docs_guide_base_url,
    docs_hardware_recipes_url,
)
from ..engine.action_hints import count_climate_action_hints
from ..engine.capacity import is_appliance_oversized, is_exhaust_oversized
from ..engine.models import (
    ActuatorRole,
    GrowthPhase,
    RoleLoadCounters,
    SensorPlacement,
    UnmetDemandCounters,
)
from ..i18n import format_number, normalize_language, t
from ..identifiers import entry_display_name
from ..runs.export_schema import (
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
from ..telemetry import resolve_sensor_placement
from .capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_PASSIVE,
    TIER_STEPPED,
    TIER_VARIABLE,
    has_configured_power_sensors,
)
from .capabilities import inspect_entity_control_tier as _entity_control_tier
from .capabilities import (
    registry_capability as _registry_capability,
)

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
    "raise_exhaust_limit": "exhaust",
    "raise_circulation_limit": "circulation",
    "raise_light_limit": "light",
    "raise_lung_ventilation_limit": "lung_room",
    "add_dehumidifier": "dehumidification",
    "dehumidifier_at_capacity": "dehumidification",
    "add_dome_or_humidifier": "humidification",
    "add_humidifier": "humidification",
    "humidifier_at_capacity_or_heat_conflict": "humidification",
    "add_heater": "heating",
    "heater_at_capacity": "heating",
    "exhaust_at_capacity": "exhaust",
    "light_too_weak": "light",
    "light_thermally_limited": "light",
    "upgrade_dimmable_light": "light",
    "upgrade_ec_exhaust": "exhaust",
    "add_cooling_or_shading": "cooling",
    "cooling_at_capacity": "cooling",
    "add_lung_room_sensors": "lung_room",
    "add_outdoor_humidity_sensor": "safety_sensors",
    "ambiguous_device_binding": "circulation",
    "no_canopy_probe_assigned": "safety_sensors",
    "vertical_stratification_detected": "circulation",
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

    def to_dict(self, *, lang: str = "en") -> ExportSetupCapability:
        """Serialize capability item for JSON exports or frontend display."""
        norm = normalize_language(lang)
        payload: ExportSetupCapability = {
            "subsystem": self.key,
            "label": t(norm, f"advisor.subsystems.{self.key}"),
            "tier": cast(ExportSetupTier, self.tier),
            "tier_code": cast(ExportSetupTierCode, self.tier_code),
            "tier_label": t(norm, f"advisor.tiers.{self.tier}"),
            "importance": cast(ExportSetupImportance, self.importance),
            "importance_label": t(norm, f"advisor.importance.{self.importance}"),
            "advisor_status": cast(ExportSetupAdvisorStatus, self.advisor_status),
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
    event_count: int | None = None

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
            count=self.event_count if self.event_count is not None else 0,
        )

    def to_dict(self, *, lang: str = "en") -> ExportSetupRecommendation:
        """Serialize recommendation for JSON exports."""
        norm = normalize_language(lang)
        payload: ExportSetupRecommendation = {
            "code": self.code,
            "priority": cast(ExportRecommendationPriority, self.priority),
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

    def to_dict(self, *, lang: str = "en") -> ExportSetupAdvisor:
        """Serialize full report for JSON grow-run exports."""
        norm = normalize_language(lang)
        payload: ExportSetupAdvisor = {
            "growbox": self.growbox_name,
            "setup_stage": cast(ExportSetupStage, self.setup_stage),
            "setup_stage_label": t(norm, f"advisor.stages.{self.setup_stage}"),
            "observed_hours": round(self.observed_hours, 1),
            "warmup_hours": self.warmup_hours,
            "warmup_complete": self.warmup_complete,
            "capabilities": [c.to_dict(lang=norm) for c in self.capabilities],
            "recommendations": [r.to_dict(lang=norm) for r in self.recommendations],
        }
        if self.active_phase:
            payload["active_phase"] = cast(ExportGrowthPhase, self.active_phase)
        return payload


def _safe_nonneg(val: float) -> float:
    return max(0.0, float(val)) if math.isfinite(val) else 0.0


def _bounded_pct(hours: float, observed: float) -> float:
    if not (math.isfinite(hours) and math.isfinite(observed) and observed > 0.0):
        return 0.0
    return min(100.0, max(0.0, round((hours / observed) * 100.0, 1)))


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
    binding_subs: Sequence[ConfigSubentry] = (),
    has_binding_power_sensor: bool = False,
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
        has_binding_power_sensor
        or has_configured_power_sensors(data, opts, irr_subs, binding_subs)
        or any(discover_device_power_sensor(hass, eid) is not None for eid in tent_power_candidates)
    ):
        sec_details.append(DetailSpec("power_kwh"))
    if _opt_str(opts.get(CONF_CO2_SENSOR)):
        sec_details.append(DetailSpec("co2"))
    outdoor_eid = _opt_str(opts.get(CONF_OUTDOOR_WEATHER_ENTITY))
    outdoor_hum_eid = _opt_str(opts.get(CONF_OUTDOOR_HUMIDITY_SENSOR))
    if outdoor_eid is not None:
        if outdoor_eid.startswith("sensor.") and outdoor_hum_eid is None:
            sec_details.append(DetailSpec("outdoor_single_sensor"))
        else:
            sec_details.append(DetailSpec("outdoor"))
    elif outdoor_hum_eid is not None:
        sec_details.append(DetailSpec("outdoor_single_sensor"))
    cameras = resolve_configured_cameras(opts)
    if cameras:
        unavail_count = sum(
            1
            for cam in cameras
            if (st := hass.states.get(cam.entity_id)) is not None
            and st.state in (STATE_UNAVAILABLE, STATE_UNKNOWN)
        )
        if len(cameras) == 1:
            sec_details.append(DetailSpec("camera_unavailable" if unavail_count else "camera"))
        elif unavail_count > 0:
            sec_details.append(
                DetailSpec(
                    "cameras_count_unavailable",
                    params=(("count", len(cameras)), ("unavailable", unavail_count)),
                )
            )
        else:
            sec_details.append(DetailSpec("cameras_count", params=(("count", len(cameras)),)))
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
    binding_resolution: TentBindingsResolution | None = None,
) -> tuple[CapabilityItem, ...]:
    """Derive a deterministic, importance-sorted 10-subsystem hardware inventory."""
    data = entry.data
    opts = entry.options
    lung_subs = _subentries_of(entry, SUBENTRY_TYPE_LUNG_ROOM)
    lung_sub = lung_subs[0] if lung_subs else None
    irr_subs = _subentries_of(entry, SUBENTRY_TYPE_IRRIGATION_ZONE)
    binding_subs = _subentries_of(entry, SUBENTRY_TYPE_DEVICE_BINDING)
    resolution = (
        binding_resolution
        if binding_resolution is not None
        else resolve_tent_bindings(
            hass,
            data=data,
            options=opts,
            subentries=entry.subentries.values(),
        )
    )

    # 1. Grow light
    light_binding = next(
        (b for b in resolution.bindings if b.role is ActuatorRole.GROW_LIGHT),
        None,
    )
    stored_light = get_role_binding(data, ActuatorRole.GROW_LIGHT)
    light_eid = (
        light_binding.control
        if light_binding is not None
        else (stored_light.control if stored_light is not None else None)
    )
    light_power_switch = (
        light_binding.power_switch
        if light_binding is not None and light_binding.power_switch is not None
        else (stored_light.power_switch if stored_light is not None else None)
    )
    light_tier = _entity_control_tier(hass, light_eid)
    light_details: list[DetailSpec] = []
    if light_power_switch:
        light_details.append(DetailSpec("zero_watt_relay"))
    if _opt_str(opts.get(CONF_PPFD_SENSOR)):
        light_details.append(DetailSpec("ppfd_sensor"))
    if light_binding is not None and light_binding.mode_select is not None:
        light_details.append(DetailSpec("controller_guard"))

    # 2. Exhaust
    exhaust_binding = next(
        (b for b in resolution.bindings if b.role is ActuatorRole.EXHAUST_FAN),
        None,
    )
    exh_eid = (
        exhaust_binding.control
        if exhaust_binding is not None
        else get_role_control(data, ActuatorRole.EXHAUST_FAN)
    )
    exh_tier = _entity_control_tier(hass, exh_eid)
    exh_details: list[DetailSpec] = []
    if exh_eid and bool(data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)):
        exh_details.append(DetailSpec("akf_cap"))
    if exhaust_binding is not None and exhaust_binding.mode_select is not None:
        exh_details.append(DetailSpec("controller_guard"))
    if exhaust_binding is not None and exhaust_binding.power_switch is not None:
        exh_details.append(DetailSpec("zero_watt_relay"))

    # 3. Circulation (count resolved physical devices, not raw grouped sub-entities)
    circ_bindings = [b for b in resolution.bindings if b.role is ActuatorRole.CIRCULATION_FAN]
    circ_eids = [b.control for b in circ_bindings]
    circ_tier = _best_tier([_entity_control_tier(hass, e) for e in circ_eids])
    circ_details_list: list[DetailSpec] = []
    if circ_bindings:
        circ_details_list.append(DetailSpec("fans_count", params=(("count", len(circ_bindings)),)))
        if any(b.mode_select is not None for b in circ_bindings):
            circ_details_list.append(DetailSpec("controller_guard"))
    circ_details = tuple(circ_details_list)

    # 4-7. Climate actuators (tent + Lung Room)
    tent_dehum = get_role_control(data, ActuatorRole.DEHUMIDIFIER)
    room_dehum = _opt_str(lung_sub.data.get(CONF_ROOM_DEHUMIDIFIER)) if lung_sub else None
    dehum_tier = _best_tier(
        [_entity_control_tier(hass, tent_dehum), _entity_control_tier(hass, room_dehum)]
    )

    tent_hum = get_role_control(data, ActuatorRole.HUMIDIFIER)
    room_hum = _opt_str(lung_sub.data.get(CONF_ROOM_HUMIDIFIER)) if lung_sub else None
    hum_tier = _best_tier(
        [_entity_control_tier(hass, tent_hum), _entity_control_tier(hass, room_hum)]
    )

    tent_cool = get_role_control(data, ActuatorRole.COOLER)
    room_clim = _opt_str(lung_sub.data.get(CONF_ROOM_CLIMATE)) if lung_sub else None
    room_clim_cool = room_clim if _climate_supports_mode(hass, room_clim, "cool") else None
    room_clim_heat = room_clim if _climate_supports_mode(hass, room_clim, "heat") else None
    cool_tier, cool_details = _build_cooling_capability(
        hass,
        tent_cool=tent_cool,
        room_clim_cool=room_clim_cool,
        lung_sub=lung_sub,
    )

    tent_heat = get_role_control(data, ActuatorRole.HEATER)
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
            light_power_switch,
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
        binding_subs=binding_subs,
        has_binding_power_sensor=any(b.power_sensor is not None for b in resolution.bindings),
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


def _append_cooling_recommendations(
    recs: list[HardwareRecommendation],
    suppressed_room_ok: set[str],
    cap_by_key: dict[str, CapabilityItem],
    *,
    cool_pct: float,
    sat_cool_pct: float,
    cap_exh_pct: float,
    observed: float,
    is_post_harvest: bool,
    exhaust_is_variable: bool,
    exhaust_limit_recommended: bool,
) -> bool:
    """Append cooling or exhaust-limit recommendations; return updated exhaust_limit_recommended."""
    if cool_pct >= 8.0:
        # Suppress "room_ok" on cooling/lung_room even when the bottleneck routes to light/exhaust.
        suppressed_room_ok.add("cooling")
        suppressed_room_ok.add("lung_room")
        if exhaust_is_variable and cap_exh_pct >= 5.0:
            if not exhaust_limit_recommended:
                recs.append(
                    HardwareRecommendation(
                        code="raise_exhaust_limit",
                        priority="P2",
                        observed_pct=cap_exh_pct,
                        observed_hours=observed,
                    )
                )
            return True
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
        elif sat_cool_pct >= 10.0:
            recs.append(
                HardwareRecommendation(
                    code="cooling_at_capacity",
                    priority="P3",
                    observed_pct=sat_cool_pct,
                    observed_hours=observed,
                )
            )
        return exhaust_limit_recommended
    if cap_by_key["cooling"].tier != TIER_NONE and sat_cool_pct >= 10.0:
        suppressed_room_ok.add("lung_room")
        recs.append(
            HardwareRecommendation(
                code="cooling_at_capacity",
                priority="P3",
                observed_pct=sat_cool_pct,
                observed_hours=observed,
            )
        )
    return exhaust_limit_recommended


def _append_user_cap_recommendations(
    recs: list[HardwareRecommendation],
    suppressed_room_ok: set[str],
    *,
    cap_exh_pct: float,
    cap_circ_pct: float,
    cap_light_pct: float,
    cap_lung_vent_pct: float,
    observed: float,
    is_post_harvest: bool,
    exhaust_limit_recommended: bool,
) -> None:
    """Append standalone P3 setting-adjustment recommendations when user caps bind >= 10%."""
    if cap_exh_pct >= 10.0 and not exhaust_limit_recommended:
        suppressed_room_ok.add("lung_room")
        recs.append(
            HardwareRecommendation(
                code="raise_exhaust_limit",
                priority="P3",
                observed_pct=cap_exh_pct,
                observed_hours=observed,
            )
        )
    if cap_circ_pct >= 10.0:
        recs.append(
            HardwareRecommendation(
                code="raise_circulation_limit",
                priority="P3",
                observed_pct=cap_circ_pct,
                observed_hours=observed,
            )
        )
    if not is_post_harvest and cap_light_pct >= 10.0:
        recs.append(
            HardwareRecommendation(
                code="raise_light_limit",
                priority="P3",
                observed_pct=cap_light_pct,
                observed_hours=observed,
            )
        )
    if cap_lung_vent_pct >= 10.0:
        suppressed_room_ok.add("lung_room")
        recs.append(
            HardwareRecommendation(
                code="raise_lung_ventilation_limit",
                priority="P3",
                observed_pct=cap_lung_vent_pct,
                observed_hours=observed,
            )
        )


def _append_capacity_and_oversizing_recommendations(
    recs: list[HardwareRecommendation],
    suppressed_room_ok: set[str],
    cap_by_key: dict[str, CapabilityItem],
    *,
    role_load_map: Mapping[str, RoleLoadCounters],
    observed: float,
    is_post_harvest: bool,
    cap_exh_pct: float,
    cap_light_pct: float,
    cool_pct: float,
    dehum_pct: float,
    exhaust_limit_recommended: bool,
) -> None:
    """Append generalized per-role saturation (Stage 1) and 7-day oversizing (Stage 2) advice."""
    dehum_rl = role_load_map.get(ActuatorRole.DEHUMIDIFIER.value, RoleLoadCounters())
    sat_dehum_pct = _bounded_pct(dehum_rl.saturated_hours, observed)
    if cap_by_key["dehumidification"].tier != TIER_NONE and sat_dehum_pct >= 10.0:
        suppressed_room_ok.add("lung_room")
        recs.append(
            HardwareRecommendation(
                code="dehumidifier_at_capacity",
                priority="P2",
                observed_pct=sat_dehum_pct,
                observed_hours=observed,
            )
        )

    heat_rl = role_load_map.get(ActuatorRole.HEATER.value, RoleLoadCounters())
    sat_heat_pct = _bounded_pct(heat_rl.saturated_hours, observed)
    if cap_by_key["heating"].tier != TIER_NONE and sat_heat_pct >= 10.0:
        suppressed_room_ok.add("lung_room")
        recs.append(
            HardwareRecommendation(
                code="heater_at_capacity",
                priority="P3",
                observed_pct=sat_heat_pct,
                observed_hours=observed,
            )
        )

    exh_rl = role_load_map.get(ActuatorRole.EXHAUST_FAN.value, RoleLoadCounters())
    sat_exh_pct = _bounded_pct(exh_rl.saturated_hours, observed)
    if (
        cap_by_key["exhaust"].tier != TIER_NONE
        and sat_exh_pct >= 10.0
        and not exhaust_limit_recommended
        and cap_exh_pct < 5.0
    ):
        suppressed_room_ok.add("lung_room")
        recs.append(
            HardwareRecommendation(
                code="exhaust_at_capacity",
                priority="P2",
                observed_pct=sat_exh_pct,
                observed_hours=observed,
            )
        )

    light_rl = role_load_map.get(ActuatorRole.GROW_LIGHT.value, RoleLoadCounters())
    if not is_post_harvest and cap_by_key["light"].tier != TIER_NONE:
        sat_light_pct = _bounded_pct(light_rl.saturated_hours, observed)
        if sat_light_pct >= 10.0 and cap_light_pct < 5.0:
            recs.append(
                HardwareRecommendation(
                    code="light_too_weak",
                    priority="P3",
                    observed_pct=sat_light_pct,
                    observed_hours=observed,
                )
            )
        thermal_dim_pct = _bounded_pct(light_rl.thermal_dimming_hours, observed)
        if thermal_dim_pct >= 10.0:
            recs.append(
                HardwareRecommendation(
                    code="light_thermally_limited",
                    priority="P2",
                    observed_pct=thermal_dim_pct,
                    observed_hours=observed,
                )
            )

    # Stage 2: calm P4 info-only oversizing hints after >= 168 h (7 days) of telemetry.
    oversized_pct: float | None = None
    for role in (
        ActuatorRole.DEHUMIDIFIER,
        ActuatorRole.HUMIDIFIER,
        ActuatorRole.HEATER,
        ActuatorRole.COOLER,
    ):
        rl = role_load_map.get(role.value)
        if rl is not None and is_appliance_oversized(rl, observed_hours=observed):
            candidate_pct = max(
                _bounded_pct(rl.idle_overshoot_hours, observed),
                round(min(100.0, (rl.cycles / max(1.0, rl.demand_hours)) * 10.0), 1),
            )
            oversized_pct = (
                candidate_pct if oversized_pct is None else max(oversized_pct, candidate_pct)
            )
    if oversized_pct is not None:
        recs.append(
            HardwareRecommendation(
                code="oversized_appliance_short_cycling",
                priority="P4",
                observed_pct=oversized_pct,
                observed_hours=observed,
            )
        )

    if cap_by_key["exhaust"].tier in (TIER_STEPPED, TIER_VARIABLE) and is_exhaust_oversized(
        exh_rl,
        observed_hours=observed,
        unmet_cool_pct=cool_pct,
        unmet_dehum_pct=dehum_pct,
    ):
        pinned_pct = _bounded_pct(exh_rl.lights_on_min_hours, exh_rl.lights_on_hours)
        recs.append(
            HardwareRecommendation(
                code="oversized_exhaust_fan",
                priority="P4",
                observed_pct=pinned_pct,
                observed_hours=observed,
            )
        )


def _collect_climate_recommendations(
    entry: ConfigEntry[Any],
    cap_by_key: dict[str, CapabilityItem],
    *,
    unmet_demand: UnmetDemandCounters,
    role_load: Sequence[tuple[str, RoleLoadCounters]],
    active_phase: GrowthPhase,
    observed: float,
) -> tuple[list[HardwareRecommendation], set[str]]:
    recs: list[HardwareRecommendation] = []
    suppressed_room_ok: set[str] = set()
    role_load_map = dict(role_load)
    dehum_pct = _bounded_pct(unmet_demand.unmet_dehumidify_hours, observed)
    hum_pct = _bounded_pct(unmet_demand.unmet_humidify_hours, observed)
    heat_pct = _bounded_pct(unmet_demand.unmet_heating_hours, observed)
    cool_pct = _bounded_pct(unmet_demand.unmet_cooling_hours, observed)
    sat_hum_pct = max(
        _bounded_pct(unmet_demand.saturated_humidify_hours, observed),
        _bounded_pct(
            role_load_map.get(ActuatorRole.HUMIDIFIER.value, RoleLoadCounters()).saturated_hours,
            observed,
        ),
    )
    sat_cool_pct = max(
        _bounded_pct(unmet_demand.saturated_cooling_hours, observed),
        _bounded_pct(
            role_load_map.get(ActuatorRole.COOLER.value, RoleLoadCounters()).saturated_hours,
            observed,
        ),
    )
    conflict_pct = _bounded_pct(unmet_demand.heat_humidity_conflict_hours, observed)
    cap_exh_pct = _bounded_pct(unmet_demand.user_capped_exhaust_hours, observed)
    cap_circ_pct = _bounded_pct(unmet_demand.user_capped_circulation_hours, observed)
    cap_light_pct = _bounded_pct(unmet_demand.user_capped_light_hours, observed)
    cap_lung_vent_pct = _bounded_pct(unmet_demand.user_capped_lung_ventilation_hours, observed)
    is_post_harvest = active_phase in (GrowthPhase.DRYING, GrowthPhase.CURING)
    exhaust_is_variable = cap_by_key["exhaust"].tier in (TIER_STEPPED, TIER_VARIABLE)
    exhaust_limit_recommended = False

    if dehum_pct >= 10.0 and cap_by_key["dehumidification"].tier == TIER_NONE:
        # Suggest raising user exhaust limits before recommending dedicated dehumidifier hardware.
        if exhaust_is_variable and cap_exh_pct >= 5.0:
            suppressed_room_ok.add("dehumidification")
            recs.append(
                HardwareRecommendation(
                    code="raise_exhaust_limit",
                    priority="P2",
                    observed_pct=cap_exh_pct,
                    observed_hours=observed,
                )
            )
            exhaust_limit_recommended = True
        else:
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
    elif cap_by_key["humidification"].tier != TIER_NONE:
        hum_bottleneck_pct = max(hum_pct, sat_hum_pct, conflict_pct)
        if hum_bottleneck_pct >= 10.0:
            suppressed_room_ok.add("lung_room")
            recs.append(
                HardwareRecommendation(
                    code="humidifier_at_capacity_or_heat_conflict",
                    priority="P3",
                    observed_pct=hum_bottleneck_pct,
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
    # Heat stress uses a tighter 8% threshold and prefers cheaper fixes (raising user exhaust
    # limits, dimmable light, then EC exhaust) before recommending dedicated AC/shading hardware.
    exhaust_limit_recommended = _append_cooling_recommendations(
        recs,
        suppressed_room_ok,
        cap_by_key,
        cool_pct=cool_pct,
        sat_cool_pct=sat_cool_pct,
        cap_exh_pct=cap_exh_pct,
        observed=observed,
        is_post_harvest=is_post_harvest,
        exhaust_is_variable=exhaust_is_variable,
        exhaust_limit_recommended=exhaust_limit_recommended,
    )
    _append_capacity_and_oversizing_recommendations(
        recs,
        suppressed_room_ok,
        cap_by_key,
        role_load_map=role_load_map,
        observed=observed,
        is_post_harvest=is_post_harvest,
        cap_exh_pct=cap_exh_pct,
        cap_light_pct=cap_light_pct,
        cool_pct=cool_pct,
        dehum_pct=dehum_pct,
        exhaust_limit_recommended=exhaust_limit_recommended,
    )
    _append_user_cap_recommendations(
        recs,
        suppressed_room_ok,
        cap_exh_pct=cap_exh_pct,
        cap_circ_pct=cap_circ_pct,
        cap_light_pct=cap_light_pct,
        cap_lung_vent_pct=cap_lung_vent_pct,
        observed=observed,
        is_post_harvest=is_post_harvest,
        exhaust_limit_recommended=exhaust_limit_recommended,
    )
    if max(dehum_pct, hum_pct, heat_pct, sat_hum_pct, conflict_pct) >= 10.0:
        suppressed_room_ok.add("lung_room")
    if (
        cap_by_key["lung_room"].tier == TIER_NONE
        and max(dehum_pct, hum_pct, cool_pct, sat_hum_pct, conflict_pct) >= 10.0
    ):
        recs.append(HardwareRecommendation(code="add_lung_room_sensors", priority="P3"))
    strat_pct = _bounded_pct(unmet_demand.stratification_hours, observed)
    if strat_pct >= DEFAULT_STRATIFICATION_ADVISOR_PCT:
        recs.append(
            HardwareRecommendation(
                code="vertical_stratification_detected",
                priority="P3",
                observed_pct=strat_pct,
                observed_hours=observed,
            )
        )
    return recs, suppressed_room_ok


def _is_missing_canopy_probe_assignment(entry: ConfigEntry[Any]) -> bool:
    """Return True when explicit sensor placements leave no canopy temp/RH probe assigned."""
    raw_placements = entry.options.get(CONF_SENSOR_PLACEMENTS)
    if not isinstance(raw_placements, Mapping) or not raw_placements:
        return False
    has_climate_probes = False
    for list_key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        raw_list = entry.data.get(list_key, ())
        valid_ids = [
            eid.strip() for eid in (raw_list or ()) if isinstance(eid, str) and eid.strip()
        ]
        for idx, eid in enumerate(valid_ids):
            has_climate_probes = True
            if (
                resolve_sensor_placement(eid, index=idx, sensor_placements=raw_placements)
                is SensorPlacement.CANOPY
            ):
                return False
    return has_climate_probes


def evaluate_setup_advisor(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    unmet_demand: UnmetDemandCounters,
    active_phase: GrowthPhase,
    role_load: Sequence[tuple[str, RoleLoadCounters]] = (),
    action_hint_counts: Sequence[tuple[str, int]] = (),
    warmup_hours: float = SETUP_ADVISOR_WARMUP_HOURS,
    status_entity_id: str | None = None,
) -> SetupAdvisorReport:
    """Build capability matrix and evidence-based, brand-neutral hardware recommendations."""
    binding_resolution = resolve_tent_bindings(
        hass,
        data=entry.data,
        options=entry.options,
        subentries=entry.subentries.values(),
    )
    capabilities = build_capability_matrix(
        hass,
        entry,
        active_phase=active_phase,
        binding_resolution=binding_resolution,
    )
    cap_by_key = {c.key: c for c in capabilities}
    recs: list[HardwareRecommendation] = []
    suppressed_room_ok: set[str] = set()

    # 1) Immediate P0 safety & configuration checks (never wait for 72 h climate warmup)
    if cap_by_key["irrigation"].tier != TIER_NONE and not _opt_str(
        entry.options.get(CONF_LEAK_SENSOR)
    ):
        recs.append(HardwareRecommendation(code="add_leak_sensor", priority="P0"))

    if binding_resolution.ambiguous_groups:
        recs.append(
            HardwareRecommendation(
                code="ambiguous_device_binding",
                priority="P3",
                event_count=len(binding_resolution.ambiguous_groups),
            )
        )

    # Immediate hint when explicit placements leave no canopy probe for P3/P1/P0 control.
    if _is_missing_canopy_probe_assignment(entry):
        recs.append(HardwareRecommendation(code="no_canopy_probe_assigned", priority="P3"))

    outdoor_eid = _opt_str(entry.options.get(CONF_OUTDOOR_WEATHER_ENTITY))
    outdoor_hum_eid = _opt_str(entry.options.get(CONF_OUTDOOR_HUMIDITY_SENSOR))
    has_room_vent = any(
        _opt_str(sub.data.get(CONF_ROOM_VENTILATION_ENTITY))
        or _opt_str(sub.data.get(CONF_ROOM_EXTRACT_FAN))
        for sub in _subentries_of(entry, SUBENTRY_TYPE_LUNG_ROOM)
    )
    if (
        has_room_vent
        and outdoor_eid is not None
        and outdoor_eid.startswith("sensor.")
        and outdoor_hum_eid is None
    ):
        recs.append(HardwareRecommendation(code="add_outdoor_humidity_sensor", priority="P3"))

    observed = _safe_nonneg(unmet_demand.observed_hours)
    safe_warmup = _safe_nonneg(warmup_hours)
    warmup_complete = observed > 0.0 and observed >= safe_warmup
    if warmup_complete:
        climate_recs, suppressed_room_ok = _collect_climate_recommendations(
            entry,
            cap_by_key,
            unmet_demand=unmet_demand,
            role_load=role_load,
            active_phase=active_phase,
            observed=observed,
        )
        recs.extend(climate_recs)
        climate_hint_total = count_climate_action_hints(action_hint_counts)
        if climate_hint_total >= 5 and not any(r.priority != "P4" for r in climate_recs):
            recs.append(
                HardwareRecommendation(
                    code="frequent_manual_action_hints",
                    priority="P4",
                    observed_hours=observed,
                    event_count=climate_hint_total,
                )
            )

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
    growbox_name = entry_display_name(entry)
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
    ch00_url = f"{docs_guide_base_url()}/{lang}/{ch00_file}"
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
        f"[{t(lang, 'advisor.ui.recipes_link')}]({docs_hardware_recipes_url()}) · "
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
                    "recommendations": [
                        {
                            "code": rec.code,
                            "priority": rec.priority,
                            "title": rec.title(lang=loc),
                            "reason": rec.reason(lang=loc),
                        }
                        for rec in rep.recommendations
                    ],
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
