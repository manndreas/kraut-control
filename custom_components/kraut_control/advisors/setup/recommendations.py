"""Evidence-based hardware upgrade recommendations and Setup Advisor report builder."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any, Final

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from ...adapters import resolve_tent_bindings
from ...bindings import TentBindingsResolution
from ...coercion import is_finite_number, is_strict_int
from ...coercion import opt_str as _opt_str
from ...const import (
    CONF_HUMIDITY_SENSORS,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PROPAGATION_DOME_USED,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    DEFAULT_STRATIFICATION_ADVISOR_PCT,
    SETUP_ADVISOR_WARMUP_HOURS,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from ...engine.action_hints import count_climate_action_hints
from ...engine.capacity import (
    is_appliance_oversized,
    is_exhaust_oversized,
    lung_room_role_load_key,
)
from ...engine.models import (
    ActuatorRole,
    GrowthPhase,
    RoleLoadCounters,
    SensorPlacement,
    UnmetDemandCounters,
)
from ...identifiers import entry_display_name
from ...runs.export_schema import ExportRecommendationPriority
from ...telemetry import resolve_sensor_placement
from ..capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_STEPPED,
    TIER_VARIABLE,
)
from .matrix import build_capability_matrix, subentries_of
from .models import (
    ADVISOR_STATUS_BOTTLENECK,
    ADVISOR_STATUS_NONE,
    ADVISOR_STATUS_NOT_NEEDED,
    ADVISOR_STATUS_ROOM_OK,
    IMPORTANCE_HIGH,
    IMPORTANCE_NOT_NEEDED,
    IMPORTANCE_SITUATIONAL,
    STAGE_FULL,
    STAGE_MONITORING,
    STAGE_PRECISION,
    STAGE_STARTER,
    CapabilityItem,
    HardwareRecommendation,
    SetupAdvisorReport,
)

__all__ = ["evaluate_setup_advisor"]

_BOTTLENECK_PCT_THRESHOLD: Final = 10.0
_COOLING_BOTTLENECK_PCT_THRESHOLD: Final = 8.0
_USER_CAP_PRECEDENCE_PCT: Final = 5.0
_FREQUENT_ACTION_HINTS_THRESHOLD: Final = 5
_OVERSIZING_CYCLES_INDEX_SCALE: Final = 10.0
_OVERSIZING_MAX_CYCLES_RATE: Final = 100.0 / _OVERSIZING_CYCLES_INDEX_SCALE
_EMPTY_ROLE_LOAD: Final = RoleLoadCounters()

_ACTIVE_TIERS: Final[frozenset[str]] = frozenset({TIER_ON_OFF, TIER_STEPPED, TIER_VARIABLE})
_PRECISION_TIERS: Final[frozenset[str]] = frozenset({TIER_STEPPED, TIER_VARIABLE})

_BINARY_APPLIANCE_SUBSYSTEMS: Final[tuple[tuple[ActuatorRole, str], ...]] = (
    (ActuatorRole.DEHUMIDIFIER, "dehumidification"),
    (ActuatorRole.HUMIDIFIER, "humidification"),
    (ActuatorRole.HEATER, "heating"),
    (ActuatorRole.COOLER, "cooling"),
)

_PRIORITY_ORDER: Final[Mapping[str, int]] = MappingProxyType(
    {
        "P0": 0,
        "P1": 1,
        "P2": 2,
        "P3": 3,
        "P4": 4,
    }
)

# P4 info-only hints (oversized_*, frequent_manual_action_hints) are intentionally omitted
# so calm efficiency tips never paint capability matrix rows as bottlenecks.
_RECOMMENDATION_SUBSYSTEM: Final[Mapping[str, str]] = MappingProxyType(
    {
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
)


def _safe_nonneg(val: object) -> float:
    """Return finite non-negative float (normalizing ``-0.0`` and rejecting ``bool``)."""
    if not is_finite_number(val):
        return 0.0
    num = float(val)
    return num if num > 0.0 else 0.0


def _safe_nonneg_int(val: object) -> int:
    """Return non-negative ``int`` within IEEE-754 float range, rejecting ``bool``/non-ints."""
    return val if (is_strict_int(val) and is_finite_number(val) and val > 0) else 0


def _safe_warmup_hours(val: object) -> float:
    """Return finite non-negative warmup hours, failing closed to default on invalid input."""
    if not is_finite_number(val):
        return float(SETUP_ADVISOR_WARMUP_HOURS)
    num = float(val)
    if num < 0.0:
        return float(SETUP_ADVISOR_WARMUP_HOURS)
    return num + 0.0


def _bounded_pct(hours: object, observed: object) -> float:
    """Compute percentage ``hours / observed * 100`` clamped to ``[0.0, 100.0]`` without overflow."""
    safe_hours = _safe_nonneg(hours)
    safe_observed = _safe_nonneg(observed)
    if safe_observed <= 0.0 or safe_hours <= 0.0:
        return 0.0
    # Guard before dividing so extreme magnitudes (e.g. 1e308 / 1e-10) never overflow to Inf.
    if safe_hours >= safe_observed:
        return 100.0
    return min(100.0, max(0.0, round((safe_hours / safe_observed) * 100.0, 1)))


def _extract_sensor_ids(raw: object) -> list[str]:
    """Normalize a bare entity ID string or sequence into stripped non-empty IDs."""
    if isinstance(raw, str):
        cleaned = raw.strip()
        return [cleaned] if cleaned else []
    if isinstance(raw, Sequence) and not isinstance(raw, (bytes, bytearray)):
        return [item.strip() for item in raw if isinstance(item, str) and item.strip()]
    return []


def _resolve_setup_stage(
    cap_by_key: Mapping[str, CapabilityItem],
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
        1 for _, key in _BINARY_APPLIANCE_SUBSYSTEMS if cap_by_key[key].tier in _ACTIVE_TIERS
    )
    has_irrigation = cap_by_key["irrigation"].tier in _ACTIVE_TIERS

    if is_post_harvest:
        has_any_core = exh != TIER_NONE or dehum != TIER_NONE
        has_precision_core = exh in _PRECISION_TIERS and (dehum != TIER_NONE or lung != TIER_NONE)
    else:
        has_any_core = light != TIER_NONE or exh != TIER_NONE
        has_precision_core = light in _PRECISION_TIERS and exh in _PRECISION_TIERS

    if not has_any_core:
        return STAGE_MONITORING
    if not has_precision_core:
        return STAGE_STARTER
    # Active P0 safety gaps (e.g. irrigation without a leak sensor) cap stage at precision.
    if not has_p0_rec and lung != TIER_NONE and (active_climate_count >= 1 or has_irrigation):
        return STAGE_FULL
    return STAGE_PRECISION


@dataclass(slots=True)
class _ClimateContext:
    """Shared metrics and emission state for post-warmup climate recommendation rules."""

    cap_by_key: Mapping[str, CapabilityItem]
    role_load_map: Mapping[str, RoleLoadCounters]
    observed: float
    is_post_harvest: bool
    exhaust_is_variable: bool
    dehum_pct: float
    hum_pct: float
    heat_pct: float
    cool_pct: float
    sat_hum_pct: float
    sat_cool_pct: float
    conflict_pct: float
    cap_exh_pct: float
    cap_circ_pct: float
    cap_light_pct: float
    cap_lung_vent_pct: float
    recs: list[HardwareRecommendation] = field(default_factory=list)
    suppressed_room_ok: set[str] = field(default_factory=set)

    @property
    def exhaust_limit_recommended(self) -> bool:
        return any(r.code == "raise_exhaust_limit" for r in self.recs)

    def emit(
        self,
        code: str,
        priority: ExportRecommendationPriority,
        *,
        pct: float | None = None,
        suppress: tuple[str, ...] = (),
    ) -> None:
        self.suppressed_room_ok.update(suppress)
        self.recs.append(
            HardwareRecommendation(
                code=code,
                priority=priority,
                observed_pct=pct,
                observed_hours=self.observed if pct is not None else None,
            )
        )


def _append_cooling_recommendations(ctx: _ClimateContext) -> None:
    """Append cooling or exhaust-limit recommendations based on heat-stress telemetry."""
    if ctx.cool_pct >= _COOLING_BOTTLENECK_PCT_THRESHOLD:
        # Suppress "room_ok" on cooling/lung_room even when the bottleneck routes to light/exhaust.
        ctx.suppressed_room_ok.update(("cooling", "lung_room"))
        if ctx.exhaust_is_variable and ctx.cap_exh_pct >= _USER_CAP_PRECEDENCE_PCT:
            if not ctx.exhaust_limit_recommended:
                ctx.emit("raise_exhaust_limit", "P2", pct=ctx.cap_exh_pct)
            return
        if not ctx.is_post_harvest and ctx.cap_by_key["light"].tier == TIER_ON_OFF:
            ctx.emit("upgrade_dimmable_light", "P2", pct=ctx.cool_pct)
        elif ctx.cap_by_key["exhaust"].tier in (TIER_NONE, TIER_ON_OFF):
            ctx.emit("upgrade_ec_exhaust", "P2", pct=ctx.cool_pct)
        elif ctx.cap_by_key["cooling"].tier == TIER_NONE:
            ctx.emit("add_cooling_or_shading", "P3", pct=ctx.cool_pct)
        elif ctx.sat_cool_pct >= _BOTTLENECK_PCT_THRESHOLD:
            ctx.emit("cooling_at_capacity", "P3", pct=ctx.sat_cool_pct)
        return
    if (
        ctx.cap_by_key["cooling"].tier != TIER_NONE
        and ctx.sat_cool_pct >= _BOTTLENECK_PCT_THRESHOLD
    ):
        ctx.emit("cooling_at_capacity", "P3", pct=ctx.sat_cool_pct, suppress=("lung_room",))


def _append_user_cap_recommendations(ctx: _ClimateContext) -> None:
    """Append standalone P3 setting-adjustment recommendations when user caps bind >= 10%."""
    if ctx.cap_exh_pct >= _BOTTLENECK_PCT_THRESHOLD and not ctx.exhaust_limit_recommended:
        ctx.emit("raise_exhaust_limit", "P3", pct=ctx.cap_exh_pct, suppress=("lung_room",))
    if ctx.cap_circ_pct >= _BOTTLENECK_PCT_THRESHOLD:
        ctx.emit("raise_circulation_limit", "P3", pct=ctx.cap_circ_pct)
    if not ctx.is_post_harvest and ctx.cap_light_pct >= _BOTTLENECK_PCT_THRESHOLD:
        ctx.emit("raise_light_limit", "P3", pct=ctx.cap_light_pct)
    if ctx.cap_lung_vent_pct >= _BOTTLENECK_PCT_THRESHOLD:
        ctx.emit(
            "raise_lung_ventilation_limit",
            "P3",
            pct=ctx.cap_lung_vent_pct,
            suppress=("lung_room",),
        )


def _role_saturated_hours(
    role_load_map: Mapping[str, RoleLoadCounters],
    role: ActuatorRole,
) -> float:
    """Return worst-case finite saturated hours across tent and dedicated Lung-Room appliances."""
    tent_rl = role_load_map.get(role.value)
    room_rl = role_load_map.get(lung_room_role_load_key(role))
    # Sanitize each side before max() so a non-finite tent counter cannot mask room saturation.
    tent_sat = _safe_nonneg(tent_rl.saturated_hours) if tent_rl is not None else 0.0
    room_sat = _safe_nonneg(room_rl.saturated_hours) if room_rl is not None else 0.0
    return max(tent_sat, room_sat)


def _sanitize_appliance_role_load(rl: RoleLoadCounters) -> RoleLoadCounters:
    """Return a non-negative finite slice of ``rl`` for binary-appliance oversizing checks."""
    return RoleLoadCounters(
        demand_hours=_safe_nonneg(rl.demand_hours),
        idle_overshoot_hours=_safe_nonneg(rl.idle_overshoot_hours),
        cycles=_safe_nonneg_int(rl.cycles),
        cycle_guard_hits=_safe_nonneg_int(rl.cycle_guard_hits),
    )


def _append_capacity_recommendations(ctx: _ClimateContext) -> None:
    """Append per-role hardware saturation and thermal light-dimming recommendations."""
    sat_dehum_pct = _bounded_pct(
        _role_saturated_hours(ctx.role_load_map, ActuatorRole.DEHUMIDIFIER), ctx.observed
    )
    if (
        ctx.cap_by_key["dehumidification"].tier != TIER_NONE
        and sat_dehum_pct >= _BOTTLENECK_PCT_THRESHOLD
    ):
        ctx.emit("dehumidifier_at_capacity", "P2", pct=sat_dehum_pct, suppress=("lung_room",))

    sat_heat_pct = _bounded_pct(
        _role_saturated_hours(ctx.role_load_map, ActuatorRole.HEATER), ctx.observed
    )
    if ctx.cap_by_key["heating"].tier != TIER_NONE and sat_heat_pct >= _BOTTLENECK_PCT_THRESHOLD:
        ctx.emit("heater_at_capacity", "P3", pct=sat_heat_pct, suppress=("lung_room",))

    exh_rl = ctx.role_load_map.get(ActuatorRole.EXHAUST_FAN.value, _EMPTY_ROLE_LOAD)
    sat_exh_pct = _bounded_pct(exh_rl.saturated_hours, ctx.observed)
    if (
        ctx.cap_by_key["exhaust"].tier != TIER_NONE
        and sat_exh_pct >= _BOTTLENECK_PCT_THRESHOLD
        and not ctx.exhaust_limit_recommended
        and ctx.cap_exh_pct < _USER_CAP_PRECEDENCE_PCT
    ):
        ctx.emit("exhaust_at_capacity", "P2", pct=sat_exh_pct, suppress=("lung_room",))

    light_rl = ctx.role_load_map.get(ActuatorRole.GROW_LIGHT.value, _EMPTY_ROLE_LOAD)
    if not ctx.is_post_harvest and ctx.cap_by_key["light"].tier != TIER_NONE:
        sat_light_pct = _bounded_pct(light_rl.saturated_hours, ctx.observed)
        if (
            sat_light_pct >= _BOTTLENECK_PCT_THRESHOLD
            and ctx.cap_light_pct < _USER_CAP_PRECEDENCE_PCT
        ):
            ctx.emit("light_too_weak", "P3", pct=sat_light_pct)
        thermal_dim_pct = _bounded_pct(light_rl.thermal_dimming_hours, ctx.observed)
        if thermal_dim_pct >= _BOTTLENECK_PCT_THRESHOLD:
            ctx.emit("light_thermally_limited", "P2", pct=thermal_dim_pct)


def _append_oversizing_recommendations(ctx: _ClimateContext) -> None:
    """Emit calm P4 info-only oversizing hints once >= 168 h (7 days) of telemetry accrue."""
    oversized_pct: float | None = None
    for role, subsystem_key in _BINARY_APPLIANCE_SUBSYSTEMS:
        if ctx.cap_by_key[subsystem_key].tier == TIER_NONE:
            continue
        rl = ctx.role_load_map.get(role.value)
        if rl is None:
            continue
        safe_rl = _sanitize_appliance_role_load(rl)
        if not is_appliance_oversized(safe_rl, observed_hours=ctx.observed):
            continue
        cycles_rate = safe_rl.cycles / max(1.0, safe_rl.demand_hours)
        cycles_index = (
            100.0
            if cycles_rate >= _OVERSIZING_MAX_CYCLES_RATE
            else min(100.0, max(0.0, round(cycles_rate * _OVERSIZING_CYCLES_INDEX_SCALE, 1)))
        )
        candidate_pct = max(
            _bounded_pct(safe_rl.idle_overshoot_hours, ctx.observed),
            cycles_index,
        )
        oversized_pct = (
            candidate_pct if oversized_pct is None else max(oversized_pct, candidate_pct)
        )
    if oversized_pct is not None:
        ctx.emit("oversized_appliance_short_cycling", "P4", pct=oversized_pct)

    exh_rl = ctx.role_load_map.get(ActuatorRole.EXHAUST_FAN.value, _EMPTY_ROLE_LOAD)
    if (
        ctx.cap_by_key["exhaust"].tier in _PRECISION_TIERS
        and is_finite_number(exh_rl.lights_on_hours)
        and is_finite_number(exh_rl.lights_on_min_hours)
        and is_finite_number(exh_rl.saturated_hours)
        and is_exhaust_oversized(
            exh_rl,
            observed_hours=ctx.observed,
            unmet_cool_pct=ctx.cool_pct,
            unmet_dehum_pct=ctx.dehum_pct,
        )
    ):
        pinned_pct = _bounded_pct(exh_rl.lights_on_min_hours, exh_rl.lights_on_hours)
        ctx.emit("oversized_exhaust_fan", "P4", pct=pinned_pct)


def _collect_climate_recommendations(
    entry: ConfigEntry[Any],
    cap_by_key: Mapping[str, CapabilityItem],
    *,
    unmet_demand: UnmetDemandCounters,
    role_load: Sequence[tuple[str, RoleLoadCounters]],
    active_phase: GrowthPhase,
    observed: float,
) -> tuple[list[HardwareRecommendation], set[str]]:
    role_load_map = dict(role_load)
    ctx = _ClimateContext(
        cap_by_key=cap_by_key,
        role_load_map=role_load_map,
        observed=observed,
        is_post_harvest=active_phase in (GrowthPhase.DRYING, GrowthPhase.CURING),
        exhaust_is_variable=cap_by_key["exhaust"].tier in _PRECISION_TIERS,
        dehum_pct=_bounded_pct(unmet_demand.unmet_dehumidify_hours, observed),
        hum_pct=_bounded_pct(unmet_demand.unmet_humidify_hours, observed),
        heat_pct=_bounded_pct(unmet_demand.unmet_heating_hours, observed),
        cool_pct=_bounded_pct(unmet_demand.unmet_cooling_hours, observed),
        sat_hum_pct=_bounded_pct(
            _role_saturated_hours(role_load_map, ActuatorRole.HUMIDIFIER), observed
        ),
        sat_cool_pct=_bounded_pct(
            _role_saturated_hours(role_load_map, ActuatorRole.COOLER), observed
        ),
        conflict_pct=_bounded_pct(unmet_demand.heat_humidity_conflict_hours, observed),
        cap_exh_pct=_bounded_pct(unmet_demand.user_capped_exhaust_hours, observed),
        cap_circ_pct=_bounded_pct(unmet_demand.user_capped_circulation_hours, observed),
        cap_light_pct=_bounded_pct(unmet_demand.user_capped_light_hours, observed),
        cap_lung_vent_pct=_bounded_pct(unmet_demand.user_capped_lung_ventilation_hours, observed),
    )

    if (
        ctx.dehum_pct >= _BOTTLENECK_PCT_THRESHOLD
        and cap_by_key["dehumidification"].tier == TIER_NONE
    ):
        # Suggest raising user exhaust limits before recommending dedicated dehumidifier hardware.
        if ctx.exhaust_is_variable and ctx.cap_exh_pct >= _USER_CAP_PRECEDENCE_PCT:
            ctx.emit(
                "raise_exhaust_limit",
                "P2",
                pct=ctx.cap_exh_pct,
                suppress=("dehumidification",),
            )
        else:
            ctx.emit("add_dehumidifier", "P1", pct=ctx.dehum_pct)
    if ctx.hum_pct >= _BOTTLENECK_PCT_THRESHOLD and cap_by_key["humidification"].tier == TIER_NONE:
        hum_code = (
            "add_dome_or_humidifier"
            if active_phase in (GrowthPhase.PROPAGATION, GrowthPhase.SEEDLING)
            and not bool(entry.options.get(CONF_PROPAGATION_DOME_USED, False))
            else "add_humidifier"
        )
        ctx.emit(hum_code, "P3", pct=ctx.hum_pct)
    elif cap_by_key["humidification"].tier != TIER_NONE:
        hum_bottleneck_pct = max(ctx.hum_pct, ctx.sat_hum_pct, ctx.conflict_pct)
        if hum_bottleneck_pct >= _BOTTLENECK_PCT_THRESHOLD:
            ctx.emit(
                "humidifier_at_capacity_or_heat_conflict",
                "P3",
                pct=hum_bottleneck_pct,
                suppress=("lung_room",),
            )
    if ctx.heat_pct >= _BOTTLENECK_PCT_THRESHOLD and cap_by_key["heating"].tier == TIER_NONE:
        ctx.emit("add_heater", "P3", pct=ctx.heat_pct)
    # Heat stress uses a tighter 8% threshold and prefers cheaper fixes (raising user exhaust
    # limits, dimmable light, then EC exhaust) before recommending dedicated AC/shading hardware.
    _append_cooling_recommendations(ctx)
    _append_capacity_recommendations(ctx)
    _append_oversizing_recommendations(ctx)
    _append_user_cap_recommendations(ctx)
    if (
        max(ctx.dehum_pct, ctx.hum_pct, ctx.heat_pct, ctx.sat_hum_pct, ctx.conflict_pct)
        >= _BOTTLENECK_PCT_THRESHOLD
    ):
        ctx.suppressed_room_ok.add("lung_room")
    if (
        cap_by_key["lung_room"].tier == TIER_NONE
        and max(ctx.dehum_pct, ctx.hum_pct, ctx.cool_pct, ctx.sat_hum_pct, ctx.conflict_pct)
        >= _BOTTLENECK_PCT_THRESHOLD
    ):
        ctx.emit("add_lung_room_sensors", "P3")
    strat_pct = _bounded_pct(unmet_demand.stratification_hours, observed)
    if strat_pct >= DEFAULT_STRATIFICATION_ADVISOR_PCT:
        ctx.emit("vertical_stratification_detected", "P3", pct=strat_pct)
    return ctx.recs, ctx.suppressed_room_ok


def _is_missing_canopy_probe_assignment(entry: ConfigEntry[Any]) -> bool:
    """Return True when explicit sensor placements leave no canopy temp/RH probe assigned."""
    raw_placements = entry.options.get(CONF_SENSOR_PLACEMENTS)
    if not isinstance(raw_placements, Mapping) or not raw_placements:
        return False
    has_climate_probes = False
    for list_key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        for idx, eid in enumerate(_extract_sensor_ids(entry.data.get(list_key))):
            has_climate_probes = True
            if (
                resolve_sensor_placement(eid, index=idx, sensor_placements=raw_placements)
                is SensorPlacement.CANOPY
            ):
                return False
    return has_climate_probes


def _collect_immediate_recommendations(
    entry: ConfigEntry[Any],
    cap_by_key: Mapping[str, CapabilityItem],
    binding_resolution: TentBindingsResolution,
) -> list[HardwareRecommendation]:
    """Collect safety and configuration recommendations that do not wait for 72 h warmup."""
    recs: list[HardwareRecommendation] = []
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
        for sub in subentries_of(entry, SUBENTRY_TYPE_LUNG_ROOM)
    )
    if (
        has_room_vent
        and outdoor_eid is not None
        and outdoor_eid.startswith("sensor.")
        and outdoor_hum_eid is None
    ):
        recs.append(HardwareRecommendation(code="add_outdoor_humidity_sensor", priority="P3"))
    return recs


def _finalize_recommendations(
    recs: Sequence[HardwareRecommendation],
) -> tuple[HardwareRecommendation, ...]:
    """Sort recommendations stably by urgency (P0–P4) and keep one entry per code."""
    ordered = sorted(recs, key=lambda rec: _PRIORITY_ORDER.get(rec.priority, 99))
    deduped: dict[str, HardwareRecommendation] = {}
    for rec in ordered:
        deduped.setdefault(rec.code, rec)
    return tuple(deduped.values())


def _annotate_capabilities(
    capabilities: Sequence[CapabilityItem],
    recommendations: Sequence[HardwareRecommendation],
    *,
    warmup_complete: bool,
    suppressed_room_ok: set[str],
) -> tuple[CapabilityItem, ...]:
    """Attach bottleneck, room_ok, or not_needed advisor statuses to capability matrix rows."""
    # Recommendations arrive priority-sorted so each subsystem links its most urgent bottleneck.
    rec_by_subsystem: dict[str, HardwareRecommendation] = {}
    for rec in recommendations:
        if (target_sub := _RECOMMENDATION_SUBSYSTEM.get(rec.code)) is not None:
            rec_by_subsystem.setdefault(target_sub, rec)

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
    return tuple(annotated_caps)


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
    recs = _collect_immediate_recommendations(entry, cap_by_key, binding_resolution)
    suppressed_room_ok: set[str] = set()

    observed = _safe_nonneg(unmet_demand.observed_hours)
    safe_warmup = _safe_warmup_hours(warmup_hours)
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
        if climate_hint_total >= _FREQUENT_ACTION_HINTS_THRESHOLD and not any(
            r.priority != "P4" for r in climate_recs
        ):
            recs.append(
                HardwareRecommendation(
                    code="frequent_manual_action_hints",
                    priority="P4",
                    observed_hours=observed,
                    event_count=climate_hint_total,
                )
            )

    final_recs = _finalize_recommendations(recs)
    annotated_caps = _annotate_capabilities(
        capabilities,
        final_recs,
        warmup_complete=warmup_complete,
        suppressed_room_ok=suppressed_room_ok,
    )
    setup_stage = _resolve_setup_stage(
        cap_by_key,
        active_phase=active_phase,
        has_p0_rec=any(r.priority == "P0" for r in final_recs),
    )
    growbox_name = entry_display_name(entry)
    return SetupAdvisorReport(
        growbox_name=growbox_name,
        capabilities=annotated_caps,
        recommendations=final_recs,
        observed_hours=observed,
        warmup_hours=safe_warmup,
        setup_stage=setup_stage,
        active_phase=active_phase.value,
        status_entity_id=status_entity_id,
        entry_id=entry.entry_id,
    )
