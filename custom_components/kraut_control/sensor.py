"""Capability-driven sensor entities (including ENUM status & TIMESTAMP timers)."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import Enum
from typing import Final

from homeassistant.components.sensor import (
    RestoreSensor,
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import (
    MATCH_ALL,
    PERCENTAGE,
    EntityCategory,
    UnitOfConductivity,
    UnitOfEnergy,
    UnitOfPressure,
    UnitOfRatio,
    UnitOfTemperature,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .activity_log import priority_code
from .advisors.capabilities import has_configured_power_telemetry as _has_power_telemetry
from .bindings import has_role_binding
from .coercion import days_since as _days_since
from .coercion import (
    ensure_utc,
    is_finite_number,
    is_strict_int,
    opt_str,
    strict_finite_float,
)
from .coercion import safe_float as _safe_float
from .const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PH_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from .coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
    KrautControlCoordinator,
)
from .coordinator.formatting import (
    format_action_hint,
    format_advisor_recommendation,
    serialize_heat_wave_advisory,
)
from .coordinator.read_models import (
    ReadModelCache,
    RunEnergyProjection,
    collect_override_summary,
    compute_run_energy_projection,
    entry_genetics,
    evaluate_phase_plan_status,
    resolve_stability_summary,
)
from .engine import (
    ActuatorRole,
    ControllerStatus,
    CuringContainerSnapshot,
    GeneticsType,
    IrrigationZoneStatus,
    LightsOnShiftState,
    LungRoomArbitrationResult,
    LungRoomStatus,
    ProjectedRunCost,
    RunType,
    ZoneEnvironment,
    ZoneKind,
    evaluate_ventilation_feasibility,
    is_manual_inspection_light_active,
    normalize_run_type,
)
from .engine.models import PsychrometricMetrics, VentilationFeasibility
from .entity import KrautControlEntity
from .i18n import format_number, normalize_language, t, t_or
from .identifiers import friendly_entity_name, strip_actuator_role_prefix
from .models import KrautControlConfigEntry
from .persistence import LastRunSummary
from .runs.repository import runs_of

__all__ = [
    "CURING_SENSOR_DESCRIPTIONS",
    "GROWBOX_SENSOR_DESCRIPTIONS",
    "IRRIGATION_SENSOR_DESCRIPTIONS",
    "LUNG_ROOM_SENSOR_DESCRIPTIONS",
    "PARALLEL_UPDATES",
    "KrautControlLifetimeEnergySensor",
    "KrautControlProjectedRunCostSensor",
    "KrautControlRunCostSensor",
    "KrautControlSensor",
    "KrautControlSensorDescription",
    "KrautControlSubentrySensor",
    "KrautControlSubentrySensorDescription",
    "async_setup_entry",
]

PARALLEL_UPDATES: Final = 0

_DEFAULT_SUBENTRY_MODEL: Final = "KrautControl Module"
_LUNG_ROOM_SUBENTRY_MODEL: Final = "Coupled Lung Room"
_CURING_SUBENTRY_MODEL: Final = "Curing Container Monitor"
_IRRIGATION_SUBENTRY_MODEL: Final = "Modular Irrigation Zone"
_PRE_COOLING_DISPLAY_DELTA_C: Final = 0.05
_UNSET_SIGNATURE: Final = object()

_CONTROLLER_STATUS_OPTIONS: Final[tuple[str, ...]] = tuple(s.value for s in ControllerStatus)
_CONTROLLER_STATUS_SET: Final[frozenset[str]] = frozenset(_CONTROLLER_STATUS_OPTIONS)
_LUNG_ROOM_STATUS_OPTIONS: Final[tuple[str, ...]] = tuple(s.value for s in LungRoomStatus)
_LUNG_ROOM_STATUS_SET: Final[frozenset[str]] = frozenset(_LUNG_ROOM_STATUS_OPTIONS)
_IRRIGATION_STATUS_OPTIONS: Final[tuple[str, ...]] = tuple(s.value for s in IrrigationZoneStatus)
_IRRIGATION_STATUS_SET: Final[frozenset[str]] = frozenset(_IRRIGATION_STATUS_OPTIONS)


def _always_supported(_coordinator: KrautControlCoordinator) -> bool:
    """Default capability predicate for unconditionally available growbox sensors."""
    return True


def _always_supported_subentry(_subentry_data: Mapping[str, object]) -> bool:
    """Default capability predicate for unconditionally available subentry sensors."""
    return True


def _strict_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _finite_float(raw: object) -> float | None:
    """Return a finite float with ``-0.0`` normalized to ``0.0``, else ``None``."""
    val = strict_finite_float(raw)
    return val + 0.0 if val is not None else None


def _optional_non_negative_finite(raw: object) -> float | None:
    """Return a finite float ``>= 0.0`` (normalizing ``-0.0``), else ``None``."""
    val = strict_finite_float(raw)
    return val + 0.0 if val is not None and val >= 0.0 else None


def _non_negative_finite(raw: object, default: float = 0.0) -> float:
    """Return a finite float ``>= 0.0`` (normalizing ``-0.0``), else ``default``."""
    val = _optional_non_negative_finite(raw)
    return val if val is not None else default


def _round_finite(raw: object, ndigits: int) -> float | None:
    """Round finite ``raw`` to ``ndigits`` without ``-0.0``, returning ``None`` if non-finite."""
    val = strict_finite_float(raw)
    return round(val, ndigits) + 0.0 if val is not None else None


def _round_non_negative_finite(raw: object, ndigits: int) -> float | None:
    """Round finite ``raw >= 0.0`` to ``ndigits`` without ``-0.0``, else ``None``."""
    val = _optional_non_negative_finite(raw)
    return round(val, ndigits) + 0.0 if val is not None else None


def _positive_int(raw: object, default: int = 1) -> int:
    """Return strict integer ``>= 1``, falling back to ``default`` on invalid/bool values."""
    return raw if is_strict_int(raw) and raw >= 1 else default


def _optional_utc(value: datetime | None) -> datetime | None:
    """Return ``value`` normalized to UTC, or ``None``."""
    return ensure_utc(value) if value is not None else None


def _optional_utc_iso(value: datetime | None) -> str | None:
    """Return UTC-normalized ISO-8601 string for ``value``, or ``None``."""
    return ensure_utc(value).isoformat() if value is not None else None


def _valid_enum_value(raw: object, valid_options: frozenset[str]) -> str | None:
    """Return ``raw`` (or its ``Enum.value``) only when it belongs to ``valid_options``."""
    candidate = raw.value if isinstance(raw, Enum) else raw
    if isinstance(candidate, str):
        # Use str.__str__ so legacy (str, Enum) subclasses yield their value string.
        token = str.__str__(candidate)
        if token in valid_options:
            return token
    return None


def _coordinator_language(coord: KrautControlCoordinator) -> str:
    """Resolve and normalize the configured Home Assistant UI language."""
    config = getattr(getattr(coord, "hass", None), "config", None)
    return normalize_language(opt_str(getattr(config, "language", None)))


def _entity_currency(hass: HomeAssistant | None) -> str | None:
    """Return the configured Home Assistant currency code, or ``None`` if unavailable."""
    config = getattr(hass, "config", None)
    return opt_str(getattr(config, "currency", None))


def _is_subentry_active(
    coordinator: KrautControlCoordinator,
    subentry_id: str,
    subentry_type: str,
) -> bool:
    """Return True when ``subentry_id`` is still attached to ``entry`` with ``subentry_type``."""
    sub = coordinator.entry.subentries.get(subentry_id)
    return sub is not None and sub.subentry_type == subentry_type


def _has_option_entity(option_key: str) -> Callable[[KrautControlCoordinator], bool]:
    """Build a growbox capability gate requiring a non-blank entity ID under ``option_key``."""

    def _check(coord: KrautControlCoordinator) -> bool:
        return opt_str(coord.entry.options.get(option_key)) is not None

    return _check


def _has_subentry_entity(key: str) -> Callable[[Mapping[str, object]], bool]:
    """Build a subentry capability gate requiring a non-blank entity ID under ``key``."""

    def _check(subentry_data: Mapping[str, object]) -> bool:
        return opt_str(subentry_data.get(key)) is not None

    return _check


def _growbox_metric(
    getter: Callable[[PsychrometricMetrics], float],
    *,
    decimals: int,
) -> Callable[[GrowboxCoordinatorData], float | None]:
    """Extract a display-quantized growbox psychrometric metric, or ``None`` when absent."""

    def _extract(data: GrowboxCoordinatorData) -> float | None:
        metrics = data.result.growbox_metrics
        return _round_finite(getter(metrics), decimals) if metrics is not None else None

    return _extract


def _lung_room_env(
    getter: Callable[[ZoneEnvironment], float | None],
    *,
    decimals: int,
) -> Callable[[GrowboxCoordinatorData], float | None]:
    """Extract a display-quantized Lung-Room telemetry reading, or ``None`` when unavailable."""

    def _extract(data: GrowboxCoordinatorData) -> float | None:
        lung = data.snapshot.lung_room
        return _round_finite(getter(lung), decimals) if lung is not None else None

    return _extract


def _lung_room_metric(
    getter: Callable[[PsychrometricMetrics], float],
    *,
    decimals: int,
) -> Callable[[GrowboxCoordinatorData], float | None]:
    """Extract a display-quantized Lung-Room psychrometric metric, or ``None`` when absent."""

    def _extract(data: GrowboxCoordinatorData) -> float | None:
        metrics = data.result.lung_room_metrics
        return _round_finite(getter(metrics), decimals) if metrics is not None else None

    return _extract


@dataclass(frozen=True, kw_only=True)
class KrautControlSensorDescription(SensorEntityDescription):
    """Declarative capability-gated sensor description."""

    value_fn: Callable[[GrowboxCoordinatorData], float | int | str | datetime | None]
    capability_fn: Callable[[KrautControlCoordinator], bool] = _always_supported
    extra_attrs_fn: Callable[[GrowboxCoordinatorData], Mapping[str, object] | None] | None = None
    coord_attrs_fn: Callable[[KrautControlCoordinator], Mapping[str, object] | None] | None = None
    last_reset_fn: Callable[[GrowboxCoordinatorData], datetime | None] | None = None
    write_signature_fn: (
        Callable[[KrautControlCoordinator, float | int | str | datetime | None], object] | None
    ) = None


def _active_maintenance_pause_until(data: GrowboxCoordinatorData) -> datetime | None:
    """Return active maintenance-pause end timestamp (UTC) or ``None`` once expired."""
    until = _optional_utc(data.snapshot.maintenance_pause_until)
    if until is None:
        return None
    return until if until > ensure_utc(data.snapshot.now_utc) else None


def _manual_hold_max_until(data: GrowboxCoordinatorData) -> datetime | None:
    """Return the latest active manual-hold deadline (UTC), or ``None``."""
    return _optional_utc(
        collect_override_summary(data, ensure_utc(data.snapshot.now_utc)).latest_hold_until
    )


def _calibrated_nominal_ppfd(coord: KrautControlCoordinator) -> float | None:
    """Return positive finite calibrated nominal PPFD in ``µmol/m²/s``, or ``None``."""
    val = strict_finite_float(coord.entry.options.get(CONF_NOMINAL_PPFD_UMOL))
    return val if val is not None and val > 0.0 else None


def _electricity_price(coord: KrautControlCoordinator) -> float:
    """Return non-negative finite electricity tariff per ``kWh``."""
    return (
        max(
            0.0,
            _safe_float(
                coord.entry.options.get(
                    CONF_ELECTRICITY_PRICE_PER_KWH,
                    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
                ),
                DEFAULT_ELECTRICITY_PRICE_PER_KWH,
            ),
        )
        + 0.0
    )


def _last_run_summary_attrs(summary: LastRunSummary) -> dict[str, object]:
    """Serialize archived run summary metadata into JSON-safe state attributes."""
    return {
        "last_run_id": summary.run_id,
        "last_run_name": summary.metadata.run_name,
        "last_run_finished_at": ensure_utc(summary.finished_at).isoformat(),
        "last_run_total_days": summary.total_days,
        "last_run_flower_days": summary.flower_days,
        "last_run_drying_days": summary.drying_days,
        "last_run_energy_kwh": _optional_non_negative_finite(summary.total_energy_kwh),
        "last_run_stability_score": _finite_float(summary.average_stability_score),
    }


def _has_grow_light(coord: KrautControlCoordinator) -> bool:
    """Return True when the growbox has a bound grow light."""
    return has_role_binding(coord.entry.data, ActuatorRole.GROW_LIGHT)


def _has_ppfd_sensor(coord: KrautControlCoordinator) -> bool:
    """Return True when a non-blank PPFD sensor entity ID is configured."""
    return opt_str(coord.entry.options.get(CONF_PPFD_SENSOR)) is not None


def _format_lights_on_shift_attr(shift: LightsOnShiftState | None) -> dict[str, object] | None:
    """Serialize an active gradual lights-on shift state for status attributes."""
    if shift is None:
        return None
    return {
        "start_time": shift.start_time.strftime("%H:%M"),
        "current_time": shift.current_time.strftime("%H:%M"),
        "target_time": shift.target_time.strftime("%H:%M"),
        "max_minutes_per_day": shift.max_minutes_per_day,
        "direction": "later" if shift.step_direction >= 0 else "earlier",
        "completed_steps": shift.completed_steps,
        "total_steps": shift.total_steps,
        "next_step_at_utc": _optional_utc_iso(shift.next_step_at_utc),
    }


def _next_light_transition_attributes(coord: KrautControlCoordinator) -> dict[str, object]:
    """Build photoperiod transition metadata for the ``next_light_transition`` sensor."""
    if (data := coord.data) is None:
        return {}
    targets = data.snapshot.targets
    shift = data.result.counters.lights_on_shift
    hours_on = _finite_float(targets.hours_on)
    hours_off = _finite_float(targets.hours_off)
    if targets.lock_light_off or hours_on is None or hours_on <= 0.0:
        next_state = "continuous_dark"
    elif hours_on >= 24.0:
        next_state = "continuous_light"
    else:
        # Evaluate the scheduled photoperiod window (not result.is_lights_on, which is True
        # during dark-period standby inspection light) while honoring any active shift.
        photo = coord.resolve_effective_photoperiod(
            ensure_utc(data.snapshot.now_utc),
            data.snapshot.local_dt,
            cfg=data.snapshot.config,
            targets=targets,
            counters=data.result.counters,
        )
        next_state = "off" if photo.window.is_lights_on else "on"
    return {
        "next_state": next_state,
        "hours_on": hours_on,
        "hours_off": hours_off,
        "dark_period_light_leak_guard": bool(targets.dark_period_light_leak_guard),
        "lights_on_shift": _format_lights_on_shift_attr(shift),
    }


def _has_dli_source(coord: KrautControlCoordinator) -> bool:
    """Return True when DLI can be measured via PPFD sensor or estimated from nominal PPFD."""
    if _has_ppfd_sensor(coord):
        return True
    return _has_grow_light(coord) and _calibrated_nominal_ppfd(coord) is not None


def _dli_extra_attributes(coord: KrautControlCoordinator) -> dict[str, object]:
    """Return DLI provenance attributes (measured PPFD sensor vs nominal estimation)."""
    if _has_ppfd_sensor(coord):
        return {"source": "measured"}
    return {
        "source": "estimated",
        "nominal_ppfd_umol": _calibrated_nominal_ppfd(coord),
    }


def _has_akf(coord: KrautControlCoordinator) -> bool:
    """Return True when an exhaust fan is bound and an activated-carbon filter is installed."""
    return has_role_binding(coord.entry.data, ActuatorRole.EXHAUST_FAN) and _strict_bool(
        coord.entry.data.get(CONF_CARBON_FILTER_INSTALLED),
        DEFAULT_CARBON_FILTER_INSTALLED,
    )


def _serialize_limited_actuators(
    data: GrowboxCoordinatorData,
    lang: str,
) -> list[dict[str, object]]:
    """Serialize active actuator limit diagnostics with finite rounded percentages."""
    return [
        {
            "actuator_id": strip_actuator_role_prefix(item.actuator_id),
            "role": item.role.value,
            "role_label": t_or(lang, f"logbook.roles.{item.role.value}", item.role.value),
            "kind": item.kind,
            "unconstrained_pct": _round_finite(item.unconstrained_pct, 1),
            "applied_pct": _round_finite(item.applied_pct, 1),
            "relevant": item.relevant,
            "safety_purge_capped": item.safety_purge_capped,
            "priority": priority_code(item.priority),
        }
        for item in data.result.limited_actuators
    ]


def _friendly_entity_names(hass: HomeAssistant | None, entity_ids: Sequence[str]) -> list[str]:
    """Resolve human-readable names for actuator entity IDs with headless fallback."""
    if hass is None:
        return [strip_actuator_role_prefix(eid.strip()) for eid in entity_ids]
    return [friendly_entity_name(hass, eid) for eid in entity_ids]


def _climate_conflict_attrs(conflict: str | None, lang: str) -> dict[str, str | None]:
    """Build localized climate-conflict code, label, and detail attributes."""
    conflict_key = opt_str(conflict)
    if conflict_key is None:
        return {
            "climate_conflict": None,
            "climate_conflict_label": None,
            "climate_conflict_detail": None,
        }
    return {
        "climate_conflict": conflict_key,
        "climate_conflict_label": t_or(lang, f"status_card.conflict_{conflict_key}", conflict_key),
        "climate_conflict_detail": t_or(lang, f"status_card.conflict_{conflict_key}_detail", ""),
    }


def _status_extra_attributes(coord: KrautControlCoordinator) -> dict[str, object] | None:
    """Build structured diagnostic attributes for the primary controller ``status`` sensor."""
    if (data := coord.data) is None:
        return None
    now_utc = ensure_utc(data.snapshot.now_utc)
    maint_until = _optional_utc(coord.stored_state.maintenance_pause_until)
    maint_active = maint_until is not None and maint_until > now_utc
    insp_until = _optional_utc(coord.stored_state.inspection_light_until)
    insp_active = is_manual_inspection_light_active(
        inspection_until=insp_until,
        now_utc=now_utc,
        operating_mode=data.snapshot.operating_mode,
        dark_period_guard=data.snapshot.targets.dark_period_light_leak_guard,
        photo_is_lights_on=coord.is_currently_lights_on(),
        status=data.result.status,
    )
    overrides = collect_override_summary(data, now_utc)
    held_actuators = list(overrides.held_entity_ids)
    excluded_actuators = list(overrides.excluded_entity_ids)
    lang = _coordinator_language(coord)
    hass = getattr(coord, "hass", None)
    reason_key = data.result.reason_key
    plan_status = evaluate_phase_plan_status(coord)
    heat_wave = getattr(data.result, "heat_wave_advisory", None)
    attrs: dict[str, object] = {
        "reason_key": reason_key,
        "status_reason": t_or(lang, f"logbook.reasons.{reason_key}", reason_key),
        "active_priority": data.result.active_priority.name,
        **_climate_conflict_attrs(data.result.climate_conflict, lang),
        "limited_actuators": _serialize_limited_actuators(data, lang),
        "capacity_diagnostics": dict(data.result.capacity_states),
        "action_hints": [
            format_action_hint(hint, lang=lang, heat_wave=heat_wave)
            for hint in data.result.action_hints
        ],
        "lights_on_shift": _format_lights_on_shift_attr(data.result.counters.lights_on_shift),
        "phase_plan_due": plan_status.due,
        "phase_plan_target_days": plan_status.planned_days,
        "phase_plan_days": plan_status.phase_plan_days,
        "operating_mode": data.snapshot.operating_mode.value,
        "active_phase": data.snapshot.targets.phase.value,
        "is_lights_on": data.result.is_lights_on,
        "dark_period_light_leak_guard": bool(data.snapshot.targets.dark_period_light_leak_guard),
        "advisor_recommendation": format_advisor_recommendation(
            data.result.advisor_recommendation, lang=lang
        ),
        "maintenance_pause_active": maint_active,
        "inspection_light_active": insp_active,
        "inspection_light_ends_at": (
            insp_until.isoformat() if (insp_until is not None and insp_active) else None
        ),
        "manual_override_active": bool(held_actuators),
        "manual_override_actuators": held_actuators,
        "manual_override_names": _friendly_entity_names(hass, held_actuators),
        "excluded_actuators_count": len(excluded_actuators),
        "excluded_actuators": excluded_actuators,
        "excluded_actuator_names": _friendly_entity_names(hass, excluded_actuators),
        "safety_events": [ev.code for ev in data.result.safety_events],
    }
    if heat_wave is not None:
        attrs["heat_wave_advisory"] = serialize_heat_wave_advisory(heat_wave)
    return attrs


def _format_pre_cooling_detail(
    *,
    lang: str,
    room_temp_c: float | None,
    base_temp_c: float | None,
    target_temp_c: float | None,
) -> str | None:
    """Format a calm localized Lung-Room pre-cooling status subtitle."""
    target = strict_finite_float(target_temp_c)
    if target is None:
        return None
    threshold = target + _PRE_COOLING_DISPLAY_DELTA_C
    room_temp = strict_finite_float(room_temp_c)
    base_temp = strict_finite_float(base_temp_c)
    from_temp: float | None = None
    if room_temp is not None and room_temp > threshold:
        from_temp = room_temp
    elif base_temp is not None and base_temp > threshold:
        from_temp = base_temp
    target_str = format_number(target, lang, decimals=1)
    if from_temp is not None:
        return t(
            lang,
            "backend_widgets.status.lung_room_pre_cooling_detail",
            from_temp=format_number(from_temp, lang, decimals=1),
            target_temp=target_str,
        )
    return t(
        lang,
        "backend_widgets.status.lung_room_pre_cooling_target",
        target_temp=target_str,
    )


def _lung_room_ventilation_feasibility(
    grow_env: ZoneEnvironment,
    lung_env: ZoneEnvironment | None,
) -> VentilationFeasibility | None:
    """Evaluate Lung-Room to growbox ventilation feasibility when finite temperatures exist."""
    if lung_env is None:
        return None
    grow_temp = _finite_float(grow_env.temperature_c)
    lung_temp = _finite_float(lung_env.temperature_c)
    if grow_temp is None or lung_temp is None:
        return None
    return evaluate_ventilation_feasibility(
        source_zone=ZoneKind.LUNG_ROOM,
        source_temp_c=lung_temp,
        source_rh_pct=_finite_float(lung_env.relative_humidity_pct),
        target_zone=ZoneKind.GROWBOX,
        target_temp_c=grow_temp,
        target_rh_pct=_finite_float(grow_env.relative_humidity_pct),
    )


def _lung_room_pre_cooling_attrs(
    arb: LungRoomArbitrationResult | None,
    lung_env: ZoneEnvironment | None,
    lang: str,
) -> dict[str, object]:
    """Build Lung-Room pre-cooling attributes and optional localized status subtitle."""
    if arb is None or not arb.pre_cooling_active:
        return {
            "pre_cooling_active": False,
            "pre_cooling_offset_c": 0.0,
            "pre_cooling_target_temp_c": None,
            "pre_cooling_detail": None,
        }
    pre_cool_target = _finite_float(arb.pre_cooling_target_temp_c)
    pre_cool_offset = _finite_float(arb.pre_cooling_offset_c)
    pre_cool_detail = _format_pre_cooling_detail(
        lang=lang,
        room_temp_c=lung_env.temperature_c if lung_env is not None else None,
        base_temp_c=arb.pre_cooling_base_temp_c,
        target_temp_c=pre_cool_target,
    )
    attrs: dict[str, object] = {
        "pre_cooling_active": True,
        "pre_cooling_offset_c": pre_cool_offset if pre_cool_offset is not None else 0.0,
        "pre_cooling_target_temp_c": pre_cool_target,
        "pre_cooling_detail": pre_cool_detail,
    }
    if pre_cool_detail is not None:
        attrs["status_reason"] = pre_cool_detail
    return attrs


def _lung_room_status_attributes(coord: KrautControlCoordinator) -> dict[str, object] | None:
    """Build arbitration, feasibility, and pre-cooling attributes for ``lung_room_status``."""
    if (data := coord.data) is None:
        return None
    arb = data.room_arbitration
    lung_env = data.snapshot.lung_room
    feas = _lung_room_ventilation_feasibility(data.snapshot.growbox, lung_env)
    lang = _coordinator_language(coord)
    effective_max_rh = _finite_float(
        arb.effective_max_room_rh_pct
        if arb is not None
        else data.snapshot.config.lung_room_max_rh_pct
    )
    attrs: dict[str, object] = {
        "winning_growbox_id": arb.winning_growbox_id if arb is not None else None,
        "active_priority": arb.winning_priority.name if arb is not None else None,
        "effective_max_room_rh_pct": effective_max_rh,
        "window_open_paused": bool(arb is not None and arb.window_open_paused),
        "ventilation_throttled": bool(arb is not None and arb.transient_ventilation_throttled),
        "quiet_hours_active": bool(arb is not None and arb.quiet_hours_active),
        "cooling_feasible": (
            feas.can_cool_target if (feas is not None and feas.temp_axis_known) else None
        ),
        "drying_feasible": (
            feas.can_dehumidify_target if (feas is not None and feas.humidity_axis_known) else None
        ),
        "room_to_tent_gain": _round_finite(data.result.counters.climate_loop.room_to_tent_gain, 3),
    }
    attrs.update(_lung_room_pre_cooling_attrs(arb, lung_env, lang))
    return attrs


def _run_day_extra_attributes(coord: KrautControlCoordinator) -> dict[str, object]:
    """Build active-run metadata and latest archived-run summary attributes."""
    state = coord.stored_state
    repo = runs_of(state)
    attrs: dict[str, object] = {
        "run_id": state.current_run_id,
        "run_number": _positive_int(state.run_counter, default=1),
        "run_name": state.current_run_metadata.run_name,
        "run_started_at": _optional_utc_iso(state.counters.run_started_at),
        "phase_history_count": len(state.current_run_phase_history),
        "archived_runs_count": repo.archived_count,
    }
    if (summary := repo.latest_archived) is not None:
        attrs.update(_last_run_summary_attrs(summary))
        attrs["last_run_export_path"] = summary.export_path
    return attrs


def _stability_score_attributes(data: GrowboxCoordinatorData) -> dict[str, object]:
    """Build climate stability score breakdown attributes with finite non-negative penalties."""
    stability = resolve_stability_summary(data.result, data.result.counters)
    breakdown = data.result.stability_breakdown
    return {
        "instant_score": stability.instant_score,
        "run_average_score": stability.run_avg_score,
        "temp_penalty": _non_negative_finite(breakdown.temp_penalty) if breakdown else 0.0,
        "vpd_penalty": _non_negative_finite(breakdown.vpd_penalty) if breakdown else 0.0,
        "mold_penalty": _non_negative_finite(breakdown.mold_penalty) if breakdown else 0.0,
        "limiting_factor": stability.limiting_factor or "optimal",
    }


def _stability_write_signature(
    coord: KrautControlCoordinator,
    value: float | int | str | datetime | None,
) -> tuple[object, ...]:
    """Return low-churn signature so drifting breakdown/run-avg attrs skip redundant DB writes."""
    if (data := coord.data) is None:
        return (value, None)
    limiting = resolve_stability_summary(data.result, data.result.counters).limiting_factor
    return (value, limiting or "optimal")


def _lung_room_moisture_delta(data: GrowboxCoordinatorData) -> float | None:
    """Return display-quantized tent-minus-room absolute humidity delta in ``g/m³``."""
    grow_m = data.result.growbox_metrics
    lung_m = data.result.lung_room_metrics
    if grow_m is None or lung_m is None:
        return None
    grow_ah = strict_finite_float(grow_m.absolute_humidity_g_m3)
    lung_ah = strict_finite_float(lung_m.absolute_humidity_g_m3)
    if grow_ah is None or lung_ah is None:
        return None
    return _round_finite(grow_ah - lung_ah, 1)


def _controller_status_value(data: GrowboxCoordinatorData) -> str | None:
    """Return validated controller ENUM status value, or ``None`` if unrecognized."""
    return _valid_enum_value(data.result.status, _CONTROLLER_STATUS_SET)


def _lung_room_status_value(data: GrowboxCoordinatorData) -> str | None:
    """Return validated Lung-Room ENUM status value (defaulting to ``standby`` if idle)."""
    if data.room_arbitration is None:
        return LungRoomStatus.STANDBY.value
    return _valid_enum_value(data.room_arbitration.status, _LUNG_ROOM_STATUS_SET)


def _irrigation_status_value(rt: IrrigationZoneRuntime) -> str | None:
    """Return validated irrigation zone ENUM status value, or ``None`` if unrecognized."""
    return _valid_enum_value(rt.result.status, _IRRIGATION_STATUS_SET)


GROWBOX_SENSOR_DESCRIPTIONS: Final[tuple[KrautControlSensorDescription, ...]] = (
    # Primary ENUM status (discrete state transitions avoid Recorder churn).
    KrautControlSensorDescription(
        key="status",
        translation_key="status",
        device_class=SensorDeviceClass.ENUM,
        options=list(_CONTROLLER_STATUS_OPTIONS),
        value_fn=_controller_status_value,
        coord_attrs_fn=_status_extra_attributes,
    ),
    KrautControlSensorDescription(
        key="leaf_vpd",
        translation_key="leaf_vpd",
        device_class=SensorDeviceClass.PRESSURE,
        native_unit_of_measurement=UnitOfPressure.KPA,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value_fn=_growbox_metric(lambda m: m.leaf_vpd_kpa, decimals=2),
    ),
    KrautControlSensorDescription(
        key="canopy_temperature",
        translation_key="canopy_temperature",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda d: _round_finite(d.snapshot.growbox.temperature_c, 1),
    ),
    KrautControlSensorDescription(
        key="canopy_humidity",
        translation_key="canopy_humidity",
        device_class=SensorDeviceClass.HUMIDITY,
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda d: _round_finite(d.snapshot.growbox.relative_humidity_pct, 1),
    ),
    KrautControlSensorDescription(
        key="canopy_co2",
        translation_key="canopy_co2",
        device_class=SensorDeviceClass.CO2,
        native_unit_of_measurement=UnitOfRatio.PARTS_PER_MILLION,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=0,
        capability_fn=_has_option_entity(CONF_CO2_SENSOR),
        value_fn=lambda d: _round_finite(d.snapshot.growbox.co2_ppm, 0),
    ),
    # Recorder-clean TIMESTAMP countdowns (zero per-minute DB writes)
    KrautControlSensorDescription(
        key="maintenance_pause_ends_at",
        translation_key="maintenance_pause_ends_at",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=_active_maintenance_pause_until,
    ),
    KrautControlSensorDescription(
        key="manual_hold_ends_at",
        translation_key="manual_hold_ends_at",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=_manual_hold_max_until,
    ),
    KrautControlSensorDescription(
        key="next_light_transition",
        translation_key="next_light_transition",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        capability_fn=_has_grow_light,
        value_fn=lambda d: _optional_utc(d.result.next_light_transition_utc),
        coord_attrs_fn=_next_light_transition_attributes,
    ),
    KrautControlSensorDescription(
        key="phase_day",
        translation_key="phase_day",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: _days_since(d.result.counters.phase_started_at, d.snapshot.now_utc),
    ),
    KrautControlSensorDescription(
        key="run_day",
        translation_key="run_day",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: _days_since(d.result.counters.run_started_at, d.snapshot.now_utc),
        coord_attrs_fn=_run_day_extra_attributes,
    ),
    KrautControlSensorDescription(
        key="dew_point",
        translation_key="dew_point",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=_growbox_metric(lambda m: m.dew_point_c, decimals=1),
    ),
    KrautControlSensorDescription(
        key="absolute_humidity",
        translation_key="absolute_humidity",
        device_class=SensorDeviceClass.ABSOLUTE_HUMIDITY,
        native_unit_of_measurement="g/m³",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        suggested_display_precision=2,
        value_fn=_growbox_metric(lambda m: m.absolute_humidity_g_m3, decimals=2),
    ),
    KrautControlSensorDescription(
        key="dew_point_spread",
        translation_key="dew_point_spread",
        device_class=SensorDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=_growbox_metric(lambda m: m.leaf_dew_point_spread_c, decimals=1),
    ),
    KrautControlSensorDescription(
        key="stability_score",
        translation_key="stability_score",
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=lambda d: resolve_stability_summary(d.result, d.result.counters).current_pct,
        extra_attrs_fn=_stability_score_attributes,
        write_signature_fn=_stability_write_signature,
    ),
    KrautControlSensorDescription(
        key="daily_light_integral",
        translation_key="daily_light_integral",
        native_unit_of_measurement="mol/m²/d",
        state_class=SensorStateClass.TOTAL_INCREASING,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        capability_fn=_has_dli_source,
        value_fn=lambda d: _round_non_negative_finite(
            d.result.counters.accumulated_dli_mol_m2_d, 2
        ),
        coord_attrs_fn=_dli_extra_attributes,
    ),
    KrautControlSensorDescription(
        key="carbon_filter_wear_hours",
        translation_key="carbon_filter_wear_hours",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.HOURS,
        state_class=SensorStateClass.TOTAL_INCREASING,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        suggested_display_precision=1,
        capability_fn=_has_akf,
        value_fn=lambda d: _round_non_negative_finite(
            d.result.counters.carbon_filter_wear_hours, 1
        ),
    ),
    KrautControlSensorDescription(
        key="run_energy",
        translation_key="run_energy",
        device_class=SensorDeviceClass.ENERGY,
        native_unit_of_measurement=UnitOfEnergy.KILO_WATT_HOUR,
        state_class=SensorStateClass.TOTAL,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        capability_fn=_has_power_telemetry,
        value_fn=lambda d: _round_non_negative_finite(
            d.result.counters.energy.energy_kwh_current_run, 2
        ),
        last_reset_fn=lambda d: _optional_utc(d.result.counters.run_started_at),
    ),
)

LUNG_ROOM_SENSOR_DESCRIPTIONS: Final[tuple[KrautControlSensorDescription, ...]] = (
    KrautControlSensorDescription(
        key="lung_room_status",
        translation_key="lung_room_status",
        device_class=SensorDeviceClass.ENUM,
        options=list(_LUNG_ROOM_STATUS_OPTIONS),
        value_fn=_lung_room_status_value,
        coord_attrs_fn=_lung_room_status_attributes,
    ),
    KrautControlSensorDescription(
        key="lung_room_temperature",
        translation_key="lung_room_temperature",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=_lung_room_env(lambda env: env.temperature_c, decimals=1),
    ),
    KrautControlSensorDescription(
        key="lung_room_humidity",
        translation_key="lung_room_humidity",
        device_class=SensorDeviceClass.HUMIDITY,
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=_lung_room_env(lambda env: env.relative_humidity_pct, decimals=1),
    ),
    KrautControlSensorDescription(
        key="lung_room_vpd",
        translation_key="lung_room_vpd",
        device_class=SensorDeviceClass.PRESSURE,
        native_unit_of_measurement=UnitOfPressure.KPA,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        value_fn=_lung_room_metric(lambda m: m.air_vpd_kpa, decimals=2),
    ),
    KrautControlSensorDescription(
        key="lung_room_dew_point",
        translation_key="lung_room_dew_point",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=_lung_room_metric(lambda m: m.dew_point_c, decimals=1),
    ),
    KrautControlSensorDescription(
        key="lung_room_absolute_humidity",
        translation_key="lung_room_absolute_humidity",
        device_class=SensorDeviceClass.ABSOLUTE_HUMIDITY,
        native_unit_of_measurement="g/m³",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        value_fn=_lung_room_metric(lambda m: m.absolute_humidity_g_m3, decimals=2),
    ),
    KrautControlSensorDescription(
        key="lung_room_moisture_delta",
        translation_key="lung_room_moisture_delta",
        native_unit_of_measurement="g/m³",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=_lung_room_moisture_delta,
    ),
)


def _setup_subentry_sensors(
    coordinator: KrautControlCoordinator,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Register Lung-Room, Curing-Container, and Irrigation-Zone subentry sensors."""
    if (lung_sub := coordinator.lung_room_subentry) is not None:
        async_add_entities(
            [
                KrautControlSensor(
                    coordinator,
                    desc,
                    subentry=lung_sub,
                    subentry_model=_LUNG_ROOM_SUBENTRY_MODEL,
                )
                for desc in LUNG_ROOM_SENSOR_DESCRIPTIONS
            ],
            config_subentry_id=lung_sub.subentry_id,
        )

    for jar_sub in coordinator.curing_container_subentries:
        async_add_entities(
            [
                KrautControlSubentrySensor(
                    coordinator,
                    jar_sub,
                    desc,
                    subentry_model=_CURING_SUBENTRY_MODEL,
                    lookup_fn=_lookup_curing_container,
                )
                for desc in CURING_SENSOR_DESCRIPTIONS
                if desc.capability_fn(jar_sub.data)
            ],
            config_subentry_id=jar_sub.subentry_id,
        )

    for irr_sub in coordinator.irrigation_zone_subentries:
        async_add_entities(
            [
                KrautControlSubentrySensor(
                    coordinator,
                    irr_sub,
                    desc,
                    subentry_model=_IRRIGATION_SUBENTRY_MODEL,
                    lookup_fn=_lookup_irrigation_zone,
                )
                for desc in IRRIGATION_SENSOR_DESCRIPTIONS
                if desc.capability_fn(irr_sub.data)
            ],
            config_subentry_id=irr_sub.subentry_id,
        )


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up capability-gated KrautControl sensors for growbox and subentries."""
    del hass
    coordinator = entry.runtime_data.coordinator

    tent_entities: list[SensorEntity] = [
        KrautControlSensor(coordinator, desc)
        for desc in GROWBOX_SENSOR_DESCRIPTIONS
        if desc.capability_fn(coordinator)
    ]
    if _has_power_telemetry(coordinator):
        tent_entities.extend(
            [
                KrautControlLifetimeEnergySensor(coordinator),
                KrautControlRunCostSensor(coordinator),
                KrautControlProjectedRunCostSensor(coordinator),
            ]
        )
    async_add_entities(tent_entities)
    _setup_subentry_sensors(coordinator, async_add_entities)


class KrautControlSensor(KrautControlEntity, SensorEntity):
    """Standard declarative sensor backed by ``KrautControlCoordinator``."""

    entity_description: KrautControlSensorDescription
    # Keep volatile/localized status attributes out of HA Recorder DB writes.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSensorDescription,
        *,
        subentry: ConfigSubentry | None = None,
        subentry_model: str = _DEFAULT_SUBENTRY_MODEL,
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model=subentry_model,
        )
        self.entity_description = description
        self._subentry_ref: tuple[str, str] | None = (
            (subentry.subentry_id, subentry.subentry_type) if subentry is not None else None
        )
        self._last_write_signature: object = _UNSET_SIGNATURE

    def _is_subentry_attached(self) -> bool:
        """Return True for growbox sensors or when the backing subentry is still attached."""
        if self._subentry_ref is None:
            return True
        subentry_id, subentry_type = self._subentry_ref
        return _is_subentry_active(self.coordinator, subentry_id, subentry_type)

    def _write_signature(self) -> tuple[object, ...] | None:
        """Return a low-churn write signature when configured, or ``None`` for default writes."""
        if (sig_fn := self.entity_description.write_signature_fn) is None:
            return None
        if not self.available:
            return (False,)
        return (True, sig_fn(self.coordinator, self.native_value))

    @callback
    def _async_write_ha_state(self) -> None:
        """Record the latest write signature whenever Home Assistant writes entity state."""
        super()._async_write_ha_state()
        if (sig := self._write_signature()) is not None:
            self._last_write_signature = sig

    @callback
    def _handle_coordinator_update(self) -> None:
        """Skip redundant state writes when only volatile unrecorded attributes drifted."""
        # HA Recorder inserts a states row for every EVENT_STATE_CHANGED even when only
        # _unrecorded_attributes changed; gating avoids redundant rows on unchanged values.
        if (sig := self._write_signature()) is not None and sig == self._last_write_signature:
            return
        super()._handle_coordinator_update()

    @property
    def available(self) -> bool:
        """Return True when the coordinator is healthy and any backing subentry exists."""
        return super().available and self._is_subentry_attached()

    @property
    def native_value(self) -> float | int | str | datetime | None:
        """Return the current sensor measurement."""
        if not self._is_subentry_attached() or (data := self.coordinator.data) is None:
            return None
        value = self.entity_description.value_fn(data)
        if isinstance(value, datetime):
            return ensure_utc(value)
        return value

    @property
    def last_reset(self) -> datetime | None:
        """Return cycle start timestamp for resetting ``SensorStateClass.TOTAL`` sensors."""
        if (
            self.entity_description.last_reset_fn is None
            or not self._is_subentry_attached()
            or (data := self.coordinator.data) is None
        ):
            return None
        return _optional_utc(self.entity_description.last_reset_fn(data))

    @property
    def extra_state_attributes(self) -> Mapping[str, object] | None:
        """Return optional structured status attributes."""
        if not self._is_subentry_attached():
            return None
        if self.entity_description.coord_attrs_fn is not None:
            attrs = self.entity_description.coord_attrs_fn(self.coordinator)
            return attrs or None
        if (
            self.entity_description.extra_attrs_fn is None
            or (data := self.coordinator.data) is None
        ):
            return None
        return self.entity_description.extra_attrs_fn(data)


def _read_energy_snapshot(
    data: GrowboxCoordinatorData | None,
) -> tuple[float | None, float | None] | None:
    """Return sanitized ``(lifetime_kwh, current_run_kwh)``, or ``None`` before first tick."""
    if data is None:
        return None
    energy = data.result.counters.energy
    return (
        _optional_non_negative_finite(energy.lifetime_energy_kwh),
        _optional_non_negative_finite(energy.energy_kwh_current_run),
    )


def _advance_lifetime_kwh(
    restored_total_kwh: float,
    last_seen_run_kwh: float | None,
    *,
    lifetime_kwh: float | None,
    current_run_kwh: float | None,
) -> tuple[float, float | None]:
    """Advance monotonic lifetime kWh without dipping on run archival or overflowing."""
    total = restored_total_kwh
    last_run = last_seen_run_kwh
    if current_run_kwh is not None:
        if last_run is None:
            total = max(total, current_run_kwh)
        else:
            # Roll new-run resets (current_run < last_run) into the monotonic total so HA
            # Energy Dashboard TOTAL_INCREASING statistics never dip on run archival.
            delta = current_run_kwh - last_run if current_run_kwh >= last_run else current_run_kwh
            candidate = total + delta
            if is_finite_number(candidate):
                total = candidate
        last_run = current_run_kwh
    if lifetime_kwh is not None:
        total = max(total, lifetime_kwh)
    return total, last_run


class KrautControlLifetimeEnergySensor(KrautControlEntity, RestoreSensor):
    """Monotonic lifetime ``kWh`` ``RestoreSensor`` for the HA Energy Dashboard."""

    _attr_translation_key = "lifetime_energy"
    _attr_device_class = SensorDeviceClass.ENERGY
    _attr_native_unit_of_measurement = UnitOfEnergy.KILO_WATT_HOUR
    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_suggested_display_precision = 2
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "lifetime_energy")
        self._restored_total_kwh = 0.0
        self._last_seen_run_kwh: float | None = None
        if (reading := _read_energy_snapshot(coordinator.data)) is not None:
            lifetime_kwh, current_run = reading
            self._restored_total_kwh = max(lifetime_kwh or 0.0, current_run or 0.0)
            self._last_seen_run_kwh = current_run

    def _sync_accumulated_kwh(self) -> None:
        reading = _read_energy_snapshot(self.coordinator.data)
        if reading is None:
            return
        lifetime_kwh, current_run = reading
        self._restored_total_kwh, self._last_seen_run_kwh = _advance_lifetime_kwh(
            self._restored_total_kwh,
            self._last_seen_run_kwh,
            lifetime_kwh=lifetime_kwh,
            current_run_kwh=current_run,
        )

    async def async_added_to_hass(self) -> None:
        """Restore cumulative lifetime kWh across Home Assistant restarts and run resets."""
        await super().async_added_to_hass()
        last_data = await self.async_get_last_sensor_data()
        restored = (
            _optional_non_negative_finite(last_data.native_value) if last_data is not None else None
        )
        reading = _read_energy_snapshot(self.coordinator.data)
        if reading is None:
            self._restored_total_kwh = restored if restored is not None else 0.0
            self._last_seen_run_kwh = None
            return
        lifetime_kwh, current_run = reading
        base_total = max(lifetime_kwh or 0.0, current_run or 0.0)
        self._restored_total_kwh = max(restored, base_total) if restored is not None else base_total
        self._last_seen_run_kwh = current_run

    @callback
    def _handle_coordinator_update(self) -> None:
        """Advance monotonic lifetime kWh on coordinator updates before writing state."""
        self._sync_accumulated_kwh()
        super()._handle_coordinator_update()

    @property
    def native_value(self) -> float | None:
        """Return monotonically increasing lifetime energy in ``kWh``."""
        reading = _read_energy_snapshot(self.coordinator.data)
        if reading is None:
            return None
        lifetime_kwh = reading[0] or 0.0
        # Keep 4 decimals (0.1 Wh) so RestoreSensor preserves sub-6 W accumulation across restarts.
        return _round_finite(max(self._restored_total_kwh, lifetime_kwh), 4)


def _resolve_archived_cost(
    summary: LastRunSummary,
    coord: KrautControlCoordinator,
) -> float | None:
    """Return finite non-negative archived run cost, recomputing from tariff when unset."""
    if (est := _optional_non_negative_finite(summary.estimated_cost)) is not None:
        return est
    if (kwh := _optional_non_negative_finite(summary.total_energy_kwh)) is None:
        return None
    return _round_finite(kwh * _electricity_price(coord), 2)


class KrautControlRunCostSensor(KrautControlEntity, SensorEntity):
    """Electricity cost of the active grow run plus archived previous-run summary."""

    _attr_translation_key = "run_electricity_cost"
    _attr_device_class = SensorDeviceClass.MONETARY
    _attr_state_class = SensorStateClass.TOTAL
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_suggested_display_precision = 2
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "run_electricity_cost")

    @property
    def native_unit_of_measurement(self) -> str | None:
        """Use the Home Assistant instance's configured currency (e.g. EUR or USD)."""
        return _entity_currency(self.hass)

    @property
    def last_reset(self) -> datetime | None:
        """Return current run start timestamp so HA LTS detects run resets cleanly."""
        if (data := self.coordinator.data) is None:
            return None
        return _optional_utc(data.result.counters.run_started_at)

    @property
    def native_value(self) -> float | None:
        """Return current-run electricity cost."""
        if (data := self.coordinator.data) is None:
            return None
        kwh = _optional_non_negative_finite(data.result.counters.energy.energy_kwh_current_run)
        if kwh is None:
            return None
        return _round_finite(kwh * _electricity_price(self.coordinator), 2)

    @property
    def extra_state_attributes(self) -> Mapping[str, object] | None:
        """Expose archived previous-run summary when available."""
        repo = runs_of(self.coordinator.stored_state)
        if (summary := repo.latest_archived) is None:
            return None
        return {
            **_last_run_summary_attrs(summary),
            "last_run_cost": _resolve_archived_cost(summary, self.coordinator),
            "archived_runs_count": repo.archived_count,
        }


def _positive_role_energy(role_energy_kwh: Iterable[tuple[str, object]]) -> dict[str, float]:
    """Return rounded positive finite per-role energy totals in ``kWh``."""
    totals: dict[str, float] = {}
    for role, raw_kwh in role_energy_kwh:
        kwh = strict_finite_float(raw_kwh)
        if kwh is not None and kwh > 0.0:
            totals[role] = round(kwh, 4) + 0.0
    return totals


def _format_projected_cost_attributes(
    *,
    projection: ProjectedRunCost,
    phase: str,
    genetics: str,
    role_energy: dict[str, float],
    run_type: RunType = RunType.STANDARD,
) -> dict[str, object]:
    """Format completed phase-aware cost projection attributes."""
    attrs: dict[str, object] = {
        "warmup_complete": True,
        "avg_daily_kwh": projection.avg_daily_kwh,
        "avg_daily_cost": projection.avg_daily_cost,
        "projected_total_kwh": projection.projected_total_kwh,
        "projected_total_cost_low": projection.projected_total_cost_low,
        "projected_total_cost_high": projection.projected_total_cost_high,
        "forecast_method": projection.forecast_method,
        "phase_breakdown": [
            {
                "phase": seg.phase,
                "remaining_days": seg.remaining_days,
                "projected_daily_kwh": seg.projected_daily_kwh,
                "projected_kwh": seg.projected_kwh,
                "projected_cost": seg.projected_cost,
                "source": seg.source,
            }
            for seg in projection.phase_breakdown
        ],
        "role_energy_kwh": role_energy,
        "assumed_remaining_days": projection.assumed_remaining_days,
        "elapsed_days": projection.elapsed_days,
        "phase": phase,
        "genetics": genetics,
    }
    if run_type is RunType.MOTHER:
        attrs["run_type"] = RunType.MOTHER.value
    return attrs


class KrautControlProjectedRunCostSensor(KrautControlEntity, SensorEntity):
    """Projected total electricity cost for the active grow run."""

    _attr_translation_key = "projected_run_electricity_cost"
    _attr_device_class = SensorDeviceClass.MONETARY
    # HA restricts MONETARY state_class to TOTAL or None; fluctuating forecasts cannot be TOTAL.
    _attr_state_class = None
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_suggested_display_precision = 2
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "projected_run_electricity_cost")
        self._fallback_cache = ReadModelCache()
        self._last_write_signature: object = _UNSET_SIGNATURE

    def _write_signature(self) -> tuple[object, ...]:
        """Return low-churn signature so ticking elapsed/role-energy attrs skip redundant writes."""
        if not self.available:
            return (False,)
        currency = _entity_currency(self.hass)
        if (data := self.coordinator.data) is None:
            return (True, currency, None)
        phase = self.coordinator.stored_state.active_phase
        genetics = self._resolve_genetics()
        run_type = self._resolve_run_type()
        forecast = self._compute_projection_for_data(data, genetics=genetics, run_type=run_type)
        if (proj := forecast.projection) is None:
            return (
                True,
                currency,
                None,
                False,
                phase.value,
                genetics.value,
                run_type.value,
                forecast.assumed_remaining_days,
            )
        return (
            True,
            currency,
            _round_non_negative_finite(proj.projected_total_cost, 2),
            True,
            phase.value,
            genetics.value,
            run_type.value,
            proj.forecast_method,
            proj.assumed_remaining_days,
        )

    @callback
    def _async_write_ha_state(self) -> None:
        """Record the latest write signature whenever Home Assistant writes entity state."""
        super()._async_write_ha_state()
        self._last_write_signature = self._write_signature()

    @callback
    def _handle_coordinator_update(self) -> None:
        """Skip redundant state writes when only volatile unrecorded forecast attrs drifted."""
        if self._write_signature() == self._last_write_signature:
            return
        super()._handle_coordinator_update()

    def _resolve_genetics(self) -> GeneticsType:
        meta = getattr(self.coordinator.stored_state, "current_run_metadata", None)
        raw_meta: object = getattr(meta, "genetics_type", None)
        meta_val: object = raw_meta if isinstance(raw_meta, GeneticsType) else opt_str(raw_meta)
        return entry_genetics(meta_val or self.coordinator.entry.data.get(CONF_GENETICS_TYPE))

    def _resolve_run_type(self) -> RunType:
        meta = getattr(self.coordinator.stored_state, "current_run_metadata", None)
        return normalize_run_type(getattr(meta, "run_type", None))

    def _compute_projection_for_data(
        self,
        data: GrowboxCoordinatorData,
        *,
        genetics: GeneticsType | None = None,
        run_type: RunType | None = None,
    ) -> RunEnergyProjection:
        autoflower_h = _safe_float(
            self.coordinator.entry.options.get(
                CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON
            ),
            DEFAULT_AUTOFLOWER_HOURS_ON,
        )
        stored = self.coordinator.stored_state
        targets = getattr(data.snapshot, "targets", None)
        cache: ReadModelCache = getattr(self.coordinator, "read_model_cache", self._fallback_cache)
        return compute_run_energy_projection(
            counters=data.result.counters,
            now_utc=ensure_utc(data.snapshot.now_utc),
            active_phase=stored.active_phase,
            genetics=genetics or self._resolve_genetics(),
            price_per_kwh=_electricity_price(self.coordinator),
            phase_plan=getattr(stored, "current_run_phase_plan", None) or {},
            autoflower_hours_on=autoflower_h,
            active_hours_on=getattr(targets, "hours_on", None),
            active_light_intensity_pct=getattr(targets, "default_light_intensity_pct", None),
            phase_history=getattr(stored, "current_run_phase_history", None) or (),
            run_history=getattr(stored, "run_history", None) or (),
            cache=cache,
            state_revision=getattr(self.coordinator, "state_revision", None),
            run_type=run_type if run_type is not None else self._resolve_run_type(),
        )

    def _compute_projection(self, *, genetics: GeneticsType | None = None) -> RunEnergyProjection:
        if (data := self.coordinator.data) is None:
            return RunEnergyProjection(
                projection=None,
                elapsed_hours=0.0,
                phase_day=1,
                assumed_remaining_days=0,
            )
        return self._compute_projection_for_data(data, genetics=genetics)

    @property
    def native_unit_of_measurement(self) -> str | None:
        """Use the Home Assistant instance's configured currency."""
        return _entity_currency(self.hass)

    @property
    def native_value(self) -> float | None:
        """Return projected total electricity cost once >= 24 h elapsed (or in Curing)."""
        if (data := self.coordinator.data) is None:
            return None
        projection = self._compute_projection_for_data(data).projection
        if projection is None:
            return None
        return _round_non_negative_finite(projection.projected_total_cost, 2)

    @property
    def extra_state_attributes(self) -> Mapping[str, object] | None:
        """Expose transparent phase-aware forecast assumptions, range, and role energy split."""
        if (data := self.coordinator.data) is None:
            return None
        phase = self.coordinator.stored_state.active_phase
        genetics = self._resolve_genetics()
        run_type = self._resolve_run_type()
        forecast = self._compute_projection_for_data(data, genetics=genetics, run_type=run_type)
        role_energy = _positive_role_energy(data.result.counters.energy.role_energy_kwh)
        if forecast.projection is None:
            warmup_attrs: dict[str, object] = {
                "warmup_complete": False,
                "elapsed_hours": round(_non_negative_finite(forecast.elapsed_hours), 1) + 0.0,
                "assumed_remaining_days": forecast.assumed_remaining_days,
                "phase": phase.value,
                "genetics": genetics.value,
                "role_energy_kwh": role_energy,
            }
            if run_type is RunType.MOTHER:
                warmup_attrs["run_type"] = RunType.MOTHER.value
            return warmup_attrs
        return _format_projected_cost_attributes(
            projection=forecast.projection,
            phase=phase.value,
            genetics=genetics.value,
            role_energy=role_energy,
            run_type=run_type,
        )


@dataclass(frozen=True, kw_only=True)
class KrautControlSubentrySensorDescription[ItemT](SensorEntityDescription):
    """Declarative sensor description scoped to a subentry runtime item."""

    value_fn: Callable[[ItemT], float | int | str | None]
    capability_fn: Callable[[Mapping[str, object]], bool] = _always_supported_subentry
    subentry_type: str | None = None


def _lookup_curing_container(
    data: GrowboxCoordinatorData,
    subentry_id: str,
) -> CuringContainerSnapshot | None:
    """Return the latest curing container snapshot matching ``subentry_id``, or ``None``."""
    return next(
        (jar for jar in data.snapshot.curing_containers if jar.container_id == subentry_id),
        None,
    )


def _lookup_irrigation_zone(
    data: GrowboxCoordinatorData,
    subentry_id: str,
) -> IrrigationZoneRuntime | None:
    """Return the latest irrigation zone runtime matching ``subentry_id``, or ``None``."""
    return data.irrigation_zones.get(subentry_id)


CURING_SENSOR_DESCRIPTIONS: Final[
    tuple[KrautControlSubentrySensorDescription[CuringContainerSnapshot], ...]
] = (
    KrautControlSubentrySensorDescription(
        key="curing_jar_humidity",
        translation_key="curing_jar_humidity",
        device_class=SensorDeviceClass.HUMIDITY,
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda jar: _round_finite(jar.humidity_pct, 1),
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
    ),
    KrautControlSubentrySensorDescription(
        key="curing_jar_temperature",
        translation_key="curing_jar_temperature",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda jar: _round_finite(jar.temperature_c, 1),
        capability_fn=_has_subentry_entity(CONF_CONTAINER_TEMP_SENSOR),
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
    ),
)

IRRIGATION_SENSOR_DESCRIPTIONS: Final[
    tuple[KrautControlSubentrySensorDescription[IrrigationZoneRuntime], ...]
] = (
    KrautControlSubentrySensorDescription(
        key="irrigation_status",
        translation_key="irrigation_status",
        device_class=SensorDeviceClass.ENUM,
        options=list(_IRRIGATION_STATUS_OPTIONS),
        value_fn=_irrigation_status_value,
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
    ),
    KrautControlSubentrySensorDescription(
        key="irrigation_daily_runtime",
        translation_key="irrigation_daily_runtime",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.SECONDS,
        state_class=SensorStateClass.TOTAL_INCREASING,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=0,
        value_fn=lambda rt: _round_non_negative_finite(rt.result.state.daily_runtime_seconds, 0),
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
    ),
    KrautControlSubentrySensorDescription(
        key="soil_moisture",
        translation_key="soil_moisture",
        device_class=SensorDeviceClass.MOISTURE,
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda rt: _round_finite(rt.telemetry.soil_moisture_vwc_pct, 1),
        capability_fn=_has_subentry_entity(CONF_SOIL_MOISTURE_SENSOR),
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
    ),
    KrautControlSubentrySensorDescription(
        key="reservoir_ec",
        translation_key="reservoir_ec",
        device_class=SensorDeviceClass.CONDUCTIVITY,
        native_unit_of_measurement=UnitOfConductivity.MILLISIEMENS_PER_CM,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value_fn=lambda rt: _round_finite(rt.telemetry.ec_ms_cm, 2),
        capability_fn=_has_subentry_entity(CONF_EC_SENSOR),
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
    ),
    KrautControlSubentrySensorDescription(
        key="reservoir_ph",
        translation_key="reservoir_ph",
        device_class=SensorDeviceClass.PH,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value_fn=lambda rt: _round_finite(rt.telemetry.ph, 2),
        capability_fn=_has_subentry_entity(CONF_PH_SENSOR),
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
    ),
    KrautControlSubentrySensorDescription(
        key="reservoir_water_temperature",
        translation_key="reservoir_water_temperature",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda rt: _round_finite(rt.telemetry.water_temp_c, 1),
        capability_fn=_has_subentry_entity(CONF_WATER_TEMP_SENSOR),
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
    ),
)


class KrautControlSubentrySensor[ItemT](KrautControlEntity, SensorEntity):
    """Declarative sensor backed by a per-subentry runtime item (curing jar or irrigation zone)."""

    entity_description: KrautControlSubentrySensorDescription[ItemT]
    # Exclude ENUM options lists and any future extra attributes from HA Recorder state_attributes.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        subentry: ConfigSubentry,
        description: KrautControlSubentrySensorDescription[ItemT],
        *,
        subentry_model: str,
        lookup_fn: Callable[[GrowboxCoordinatorData, str], ItemT | None],
    ) -> None:
        if (
            description.subentry_type is not None
            and subentry.subentry_type != description.subentry_type
        ):
            msg = (
                f"Sensor {description.key!r} requires a {description.subentry_type!r} "
                f"subentry, got {subentry.subentry_type!r}"
            )
            raise ValueError(msg)
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model=subentry_model,
        )
        self.entity_description = description
        self._subentry_id = subentry.subentry_id
        self._subentry_type = subentry.subentry_type
        self._lookup_fn = lookup_fn

    def _is_subentry_attached(self) -> bool:
        """Return True when the backing subentry is still attached with the same type."""
        return _is_subentry_active(self.coordinator, self._subentry_id, self._subentry_type)

    @property
    def available(self) -> bool:
        """Return True when the coordinator is healthy and the backing subentry still exists."""
        return super().available and self._is_subentry_attached()

    @property
    def native_value(self) -> float | int | str | None:
        """Return the evaluated subentry sensor value."""
        if not self._is_subentry_attached() or (data := self.coordinator.data) is None:
            return None
        item = self._lookup_fn(data, self._subentry_id)
        if item is None:
            return None
        return self.entity_description.value_fn(item)
