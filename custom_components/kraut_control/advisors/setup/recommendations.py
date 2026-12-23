"""Evidence-based hardware upgrade recommendations and Setup Advisor report builder."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any, Final

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from ...adapters import resolve_tent_bindings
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


def _safe_nonneg(val: float) -> float:
    return max(0.0, float(val)) if math.isfinite(val) else 0.0


def _bounded_pct(hours: float, observed: float) -> float:
    if not (math.isfinite(hours) and math.isfinite(observed) and observed > 0.0):
        return 0.0
    return min(100.0, max(0.0, round((hours / observed) * 100.0, 1)))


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


def _role_saturated_hours(
    role_load_map: Mapping[str, RoleLoadCounters],
    role: ActuatorRole,
) -> float:
    """Return worst-case saturated hours across tent and dedicated Lung-Room appliances."""
    tent_sat = role_load_map.get(role.value, RoleLoadCounters()).saturated_hours
    room_sat = role_load_map.get(lung_room_role_load_key(role), RoleLoadCounters()).saturated_hours
    return max(tent_sat, room_sat)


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
    """Append per-role saturation and 7-day oversizing diagnostics."""
    sat_dehum_pct = _bounded_pct(
        _role_saturated_hours(role_load_map, ActuatorRole.DEHUMIDIFIER), observed
    )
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

    sat_heat_pct = _bounded_pct(_role_saturated_hours(role_load_map, ActuatorRole.HEATER), observed)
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

    # Emit calm P4 info-only oversizing hints once >= 168 h (7 days) of telemetry accrue.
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
    sat_hum_pct = _bounded_pct(
        _role_saturated_hours(role_load_map, ActuatorRole.HUMIDIFIER),
        observed,
    )
    sat_cool_pct = _bounded_pct(
        _role_saturated_hours(role_load_map, ActuatorRole.COOLER),
        observed,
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

    # Immediate P0 safety & configuration checks (never wait for 72 h climate warmup).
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
        entry_id=entry.entry_id,
    )
