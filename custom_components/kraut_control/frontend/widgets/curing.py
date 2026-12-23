"""Live drying 60/60 equilibrium & curing containers widget payload builder."""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...coercion import days_since as _days_since
from ...coercion import opt_str as _opt_str
from ...const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    DEFAULT_CURING_JAR_MIN_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT,
)
from ...engine import (
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GrowthPhase,
    get_phase_profile,
)
from ...engine.counters import drying_equilibrium_state
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name
from ...telemetry import read_curing_containers
from ..dashboard.common import (
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _subview_paths_for,
)
from ..schemas import (
    CuringClimateCheck,
    CuringContainerPayload,
    CuringDryingPayload,
    CuringEquilibriumState,
    CuringJarRhStatus,
    CuringMetricCheckStatus,
    CuringOverviewPayload,
)
from .common import (
    _build_entry_entity_map,
    _loaded_entries,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)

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
    low_r = round(low, 1)
    high_r = round(high, 1)
    status: CuringMetricCheckStatus
    if value is None:
        status = "unavailable"
        rounded: float | None = None
    else:
        rounded = round(value, 1)
        if rounded < low_r:
            status = "low"
        elif rounded > high_r:
            status = "high"
        else:
            status = "ok"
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
    *,
    entity_reg: er.EntityRegistry,
    entry_id: str,
    entity_map: dict[str, str],
    phase_day: int,
    data: GrowboxCoordinatorData | None,
    stored_eq_hours: float,
    eff_targets: EffectivePhaseTargets,
) -> CuringDryingPayload:
    """Serialize Drying 60/60 equilibrium readiness and live target checks."""
    raw_eq_hours = max(
        0.0,
        data.result.counters.drying_equilibrium_hours if data is not None else stored_eq_hours,
    )
    eq_target = float(DEFAULT_DRYING_EQUILIBRIUM_HOURS)
    eq_ready = (
        bool(data.result.drying_equilibrium_reached)
        if data is not None
        else (raw_eq_hours >= eq_target)
    )
    eq_hours = round(raw_eq_hours, 1)
    # Never display 24.0 / 24 h (100%) while the unrounded engine counter has not reached readiness.
    if not eq_ready and eq_hours >= eq_target:
        eq_hours = round(max(0.0, eq_target - 0.1), 1)
    eq_pct = 100.0 if eq_ready else min(99.9, round((raw_eq_hours / eq_target) * 100.0, 1))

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
        ready=eq_ready,
        active_moisture_intervention=active_moisture_intervention,
    )

    canopy_temp_eid = _lookup_entity_id(
        entity_reg, entry_id, "canopy_temperature", entity_map=entity_map
    )
    canopy_rh_eid = _lookup_entity_id(
        entity_reg, entry_id, "canopy_humidity", entity_map=entity_map
    )
    eq_eid = _lookup_entity_id(
        entity_reg, entry_id, "drying_equilibrium_ready", entity_map=entity_map
    )

    # Drying runs 0/24 dark (is_lights_on=False), so the controller regulates against night_temp_c.
    # If an axis is disabled in Manual mode, compare against the built-in 60/60 drying benchmark.
    drying_ref = get_phase_profile(GrowthPhase.DRYING)
    temp_band = (
        eff_targets.night_temp_c if eff_targets.control_temperature else drying_ref.night_temp_c
    )
    rh_band = eff_targets.target_rh_pct if eff_targets.control_rh else drying_ref.target_rh_pct
    return {
        "drying_day": phase_day,
        "typical_days_band": _TYPICAL_DRYING_DAYS_BAND,
        "equilibrium_hours": eq_hours,
        "equilibrium_target_hours": eq_target,
        "equilibrium_pct": eq_pct,
        "equilibrium_ready": eq_ready,
        "equilibrium_state": eq_state,
        "equilibrium_rh_band": (eq_min_rh, eq_max_rh),
        "canopy_rh_pct": canopy_rh_pct,
        "temp_check": _classify_climate_check(
            value=raw_temp_c,
            low=temp_band.low,
            high=temp_band.high,
            unit="°C",
            entity_id=canopy_temp_eid,
        ),
        "rh_check": _classify_climate_check(
            value=raw_rh_pct,
            low=rh_band.low,
            high=rh_band.high,
            unit="%",
            entity_id=canopy_rh_eid,
        ),
        "equilibrium_entity_id": eq_eid,
    }


def _serialize_container(
    *,
    entity_reg: er.EntityRegistry,
    entry_id: str,
    entity_map: dict[str, str],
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
    has_temp_sensor = _opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR)) is not None

    # Classify from raw_hum and canonical burp_needed so pill status never contradicts burp_needed.
    rh_status = _classify_jar_rh_status(
        humidity_pct=raw_hum,
        target_low=target_low,
        target_high=target_high,
        burp_needed=burp_needed,
    )

    hum_eid = _lookup_entity_id(
        entity_reg, entry_id, "curing_jar_humidity", subentry_id=sid, entity_map=entity_map
    ) or _opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))
    burp_eid = _lookup_entity_id(
        entity_reg, entry_id, "curing_burp_needed", subentry_id=sid, entity_map=entity_map
    )
    temp_eid = _opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR))

    return {
        "container_id": sid,
        "name": snap.name,
        "humidity_pct": hum,
        "temperature_c": temp,
        "has_temp_sensor": has_temp_sensor,
        "target_rh_band": (round(target_low, 1), round(target_high, 1)),
        "burp_alert_rh_pct": burp_threshold,
        "burp_needed": burp_needed,
        "rh_status": rh_status,
        "last_burped_at": last_burped_at,
        "entities": {
            "humidity": hum_eid,
            "burp_needed": burp_eid,
            "temperature": temp_eid,
        },
    }


def _resolve_journal_path(hass: HomeAssistant, entry_id: str) -> str | None:
    """Return the built-in KrautControl Grow Journal subview URL when sidebar dashboard is active."""
    loaded = _loaded_entries(hass)
    sidebar_enabled, _show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(loaded)
    if not sidebar_enabled or (view_path := entry_paths.get(entry_id)) is None:
        return None
    raw_journal_path, _ = _subview_paths_for(view_path)
    return _resolve_dashboard_nav_path(
        raw_journal_path,
        standalone=True,
        sidebar_enabled=sidebar_enabled,
    )


def build_curing_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> CuringOverviewPayload:
    """Build live drying 60/60 & curing containers payload for ``curing-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels = t_section(resolved_lang, "dashboard")
    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "containers": [],
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    name = entry_display_name(entry)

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
            entity_reg=entity_reg,
            entry_id=entry.entry_id,
            entity_map=entity_map,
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
    jar_subentries = coord.curing_container_subentries
    snap_by_id: dict[str, CuringContainerSnapshot] = {}
    if data is not None:
        snap_by_id = {c.container_id: c for c in data.snapshot.curing_containers}
    burp_ids = set(data.result.curing_burp_container_ids) if data is not None else set()

    container_rows: list[tuple[ConfigSubentry, CuringContainerSnapshot, bool]] = []
    for sub in jar_subentries:
        snap = snap_by_id.get(sub.subentry_id)
        if snap is None:
            snap = read_curing_containers(hass, (sub,), now_utc=now_utc)[0]
            burp_needed = (
                snap.humidity_pct is not None and snap.humidity_pct >= snap.burp_alert_rh_pct
            )
        else:
            burp_needed = (
                sub.subentry_id in burp_ids
                if data is not None
                else (snap.humidity_pct is not None and snap.humidity_pct >= snap.burp_alert_rh_pct)
            )
        container_rows.append((sub, snap, burp_needed))

    last_burped_by_id: dict[str, str] = {
        sub.subentry_id: stored_ts.isoformat()
        for sub, _, _ in container_rows
        if (stored_ts := stored.curing_last_burped.get(sub.subentry_id)) is not None
    }

    containers: list[CuringContainerPayload] = [
        _serialize_container(
            entity_reg=entity_reg,
            entry_id=entry.entry_id,
            entity_map=entity_map,
            sub=sub,
            snap=snap,
            burp_needed=burp_needed,
            target_low=curing_target_band.low,
            target_high=curing_target_band.high,
            last_burped_at=last_burped_by_id.get(sub.subentry_id),
        )
        for sub, snap, burp_needed in container_rows
    ]

    status_eid = _lookup_entity_id(entity_reg, entry.entry_id, "status", entity_map=entity_map)
    journal_path = _resolve_journal_path(hass, entry.entry_id)

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": name,
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": phase_day,
        "operating_mode": operating_mode.value,
        "status_entity_id": status_eid,
        "journal_path": journal_path,
        "server_now_utc": now_utc.isoformat(),
        "drying": drying_payload,
        "containers": containers,
        "burp_needed_count": sum(1 for c in containers if c["burp_needed"]),
    }
