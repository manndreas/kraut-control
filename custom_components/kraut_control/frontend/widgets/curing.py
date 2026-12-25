"""Live drying 60/60 equilibrium & curing containers widget payload builder."""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...coercion import days_since as _days_since
from ...coercion import opt_str as _opt_str
from ...const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_GENETICS_TYPE,
    DEFAULT_CURING_JAR_MIN_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT,
)
from ...coordinator.read_models import (
    collect_curing_container_states,
    entry_genetics,
    resolve_drying_equilibrium_display,
)
from ...engine import (
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GrowthPhase,
    default_phase_plan_days,
    get_phase_profile,
    resolve_phase_plan_days,
)
from ...engine.counters import drying_equilibrium_state
from ...i18n import t_or
from ..schemas import (
    CuringClimateCheck,
    CuringContainerPayload,
    CuringDryingPayload,
    CuringEquilibriumState,
    CuringJarRhStatus,
    CuringOverviewPayload,
)
from .common import WidgetContext, classify_band_value, resolve_widget_context

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData

_TYPICAL_DRYING_DAYS_BAND: tuple[float, float] = (10.0, 14.0)
_CURING_TOO_DRY_RH_PCT: float = DEFAULT_CURING_JAR_MIN_RH_PCT


def _classify_climate_check(
    *,
    value: float | None,
    low: float,
    high: float,
    unit: str,
    entity_id: str | None,
) -> CuringClimateCheck:
    """Serialize one compact drying 60/60 target-band climate check chip."""
    rounded, low_r, high_r, status = classify_band_value(value, low=low, high=high, decimals=1)
    return {
        "value": rounded,
        "band": (low_r, high_r),
        "unit": unit,
        "status": status,
        "entity_id": entity_id,
    }


def _classify_jar_rh_status(
    *,
    humidity_pct: float | None,
    target_low: float,
    target_high: float,
    burp_needed: bool,
) -> CuringJarRhStatus:
    """Classify curing container humidity with ``burp_needed`` as single burp-alert source."""
    if humidity_pct is None:
        return "unavailable"
    if burp_needed:
        return "burp_needed"
    rounded = round(humidity_pct, 1)
    low_r = round(target_low, 1)
    high_r = round(target_high, 1)
    if rounded > high_r:
        return "elevated"
    if rounded >= low_r:
        return "in_band"
    if rounded >= _CURING_TOO_DRY_RH_PCT:
        return "dry"
    return "too_dry"


def _build_drying_payload(
    ctx: WidgetContext,
    *,
    phase_day: int,
    data: GrowboxCoordinatorData | None,
    stored_eq_hours: float,
    eff_targets: EffectivePhaseTargets,
) -> CuringDryingPayload:
    """Serialize Drying 60/60 equilibrium readiness and live target checks."""
    eq = resolve_drying_equilibrium_display(
        raw_hours=data.result.counters.drying_equilibrium_hours
        if data is not None
        else stored_eq_hours,
        reached=data.result.drying_equilibrium_reached if data is not None else None,
    )

    # Consume the engine's canonical flag so UI status never contradicts equilibrium resets.
    active_moisture_intervention = (
        bool(data.result.active_moisture_intervention) if data is not None else False
    )

    grow_metrics = data.result.growbox_metrics if data is not None else None
    raw_temp_c = grow_metrics.air_temp_c if grow_metrics is not None else None
    raw_rh_pct = grow_metrics.relative_humidity_pct if grow_metrics is not None else None
    canopy_rh_pct = round(raw_rh_pct, 1) if raw_rh_pct is not None else None

    eq_min_rh = float(DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT)
    eq_max_rh = float(DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT)

    # Classify equilibrium against unrounded raw_rh_pct to match engine/tick_status.py exactly.
    eq_state: CuringEquilibriumState = drying_equilibrium_state(
        raw_rh_pct,
        ready=eq.ready,
        active_moisture_intervention=active_moisture_intervention,
    )

    # Drying runs 0/24 dark (is_lights_on=False), so the controller regulates against night_temp_c.
    # If an axis is disabled in Manual mode, compare against the built-in 60/60 drying benchmark.
    drying_ref = get_phase_profile(GrowthPhase.DRYING)
    temp_band = (
        eff_targets.night_temp_c if eff_targets.control_temperature else drying_ref.night_temp_c
    )
    rh_band = eff_targets.target_rh_pct if eff_targets.control_rh else drying_ref.target_rh_pct
    stored = ctx.coordinator.stored_state
    genetics = entry_genetics(
        stored.current_run_metadata.genetics_type or ctx.entry.data.get(CONF_GENETICS_TYPE)
    )
    default_drying_days = default_phase_plan_days(genetics)[GrowthPhase.DRYING]
    planned_drying_days = resolve_phase_plan_days(genetics, stored.current_run_phase_plan)[
        GrowthPhase.DRYING
    ]
    return {
        "drying_day": phase_day,
        "typical_days_band": _TYPICAL_DRYING_DAYS_BAND,
        "planned_drying_days": planned_drying_days,
        "planned_drying_is_custom": planned_drying_days != default_drying_days,
        "equilibrium_hours": eq.hours,
        "equilibrium_target_hours": eq.target_hours,
        "equilibrium_pct": eq.pct,
        "equilibrium_ready": eq.ready,
        "equilibrium_state": eq_state,
        "equilibrium_rh_band": (eq_min_rh, eq_max_rh),
        "canopy_rh_pct": canopy_rh_pct,
        "temp_check": _classify_climate_check(
            value=raw_temp_c,
            low=temp_band.low,
            high=temp_band.high,
            unit="°C",
            entity_id=ctx.entity_id("canopy_temperature"),
        ),
        "rh_check": _classify_climate_check(
            value=raw_rh_pct,
            low=rh_band.low,
            high=rh_band.high,
            unit="%",
            entity_id=ctx.entity_id("canopy_humidity"),
        ),
        "equilibrium_entity_id": ctx.entity_id("drying_equilibrium_ready"),
    }


def _serialize_container(
    ctx: WidgetContext,
    *,
    sub: ConfigSubentry,
    snap: CuringContainerSnapshot,
    burp_needed: bool,
    target_low: float,
    target_high: float,
    last_burped_at: str | None,
) -> CuringContainerPayload:
    """Serialize one curing jar or Grove Bag subentry row."""
    sid = sub.subentry_id
    raw_hum = snap.humidity_pct
    hum = round(raw_hum, 1) if raw_hum is not None else None
    temp = round(snap.temperature_c, 1) if snap.temperature_c is not None else None
    burp_threshold = round(snap.burp_alert_rh_pct, 1)
    temp_eid = _opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR))

    # Classify from raw_hum and canonical burp_needed so pill status never contradicts burp_needed.
    rh_status = _classify_jar_rh_status(
        humidity_pct=raw_hum,
        target_low=target_low,
        target_high=target_high,
        burp_needed=burp_needed,
    )

    hum_eid = ctx.entity_id("curing_jar_humidity", subentry_id=sid) or _opt_str(
        sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR)
    )
    return {
        "container_id": sid,
        "name": snap.name,
        "humidity_pct": hum,
        "temperature_c": temp,
        "has_temp_sensor": temp_eid is not None,
        "target_rh_band": (round(target_low, 1), round(target_high, 1)),
        "burp_alert_rh_pct": burp_threshold,
        "burp_needed": burp_needed,
        "rh_status": rh_status,
        "last_burped_at": last_burped_at,
        "entities": {
            "humidity": hum_eid,
            "burp_needed": ctx.entity_id("curing_burp_needed", subentry_id=sid),
            "temperature": temp_eid,
        },
    }


def build_curing_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> CuringOverviewPayload:
    """Build live drying 60/60 & curing containers payload for ``curing-card``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "containers": [],
        }

    coord = ctx.coordinator
    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    operating_mode = stored.operating_mode
    now_utc = data.snapshot.now_utc if data is not None else dt_util.utcnow()
    counters = data.result.counters if data is not None else stored.counters
    phase_day = _days_since(counters.phase_started_at, now_utc)

    eff_targets = coord.effective_targets()
    drying_payload: CuringDryingPayload | None = None
    if active_phase is GrowthPhase.DRYING:
        drying_payload = _build_drying_payload(
            ctx,
            phase_day=phase_day,
            data=data,
            stored_eq_hours=stored.counters.drying_equilibrium_hours,
            eff_targets=eff_targets,
        )

    # Sealed jars/Grove Bags always use the built-in curing jar band (58-62%) when Manual mode
    # overrides tent climate so a manual tent RH setpoint never misclassifies curing containers.
    curing_target_band = (
        eff_targets.target_rh_pct
        if (active_phase is GrowthPhase.CURING and not eff_targets.is_manual_targets)
        else get_phase_profile(GrowthPhase.CURING).target_rh_pct
    )
    container_rows = collect_curing_container_states(hass, coord, data, now_utc)
    containers: list[CuringContainerPayload] = [
        _serialize_container(
            ctx,
            sub=sub,
            snap=snap,
            burp_needed=burp_needed,
            target_low=curing_target_band.low,
            target_high=curing_target_band.high,
            last_burped_at=(
                stored_ts.isoformat()
                if (stored_ts := stored.curing_last_burped.get(sub.subentry_id)) is not None
                else None
            ),
        )
        for sub, snap, burp_needed in container_rows
    ]

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": ctx.entry.entry_id,
        "growbox": ctx.growbox,
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": phase_day,
        "operating_mode": operating_mode.value,
        "status_entity_id": ctx.entity_id("status"),
        "journal_path": ctx.nav_paths().journal_path,
        "server_now_utc": now_utc.isoformat(),
        "drying": drying_payload,
        "containers": containers,
        "burp_needed_count": sum(1 for c in containers if c["burp_needed"]),
    }
