"""Live growbox context section renderers for AI Grow Check."""

from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...bindings import has_role_binding
from ...calibration import (
    SensorCalibrationMetric,
    is_calibration_due,
    resolve_sensor_calibration,
)
from ...cameras import resolve_configured_cameras
from ...coercion import (
    days_since as _days_since,
)
from ...coercion import (
    dt_to_iso,
    ensure_utc,
    is_strict_int,
    safe_enum,
    safe_float,
    strict_finite_float,
)
from ...coercion import opt_str as _opt_str
from ...const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_TEMP_SENSORS,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_VPD_OFFSET_KPA,
)
from ...engine.models import (
    ActuatorRole,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    RunType,
    UnmetDemandCounters,
    ZoneKind,
    normalize_run_type,
)
from ...engine.psychrometrics import evaluate_ventilation_feasibility
from ...identifiers import custom_recipe_label, entry_display_name, friendly_entity_name
from ...persistence import sort_dedup_journal, sum_journal_cuttings
from ...runs.context import format_climate_triplet
from ...runs.lifecycle import POST_HARVEST_PHASES
from ...runs.repository import merged_active_run_journal, runs_of
from ...telemetry import _iter_entity_ids
from ..capabilities import compute_live_growbox_power_watts, has_energy_data
from ..setup import evaluate_setup_advisor
from .history import (
    AI_SECTION_CAMERA,
    AI_SECTION_ENERGY,
    AI_SECTION_HARDWARE,
    AI_SECTION_IRRIGATION,
    AI_SECTION_JOURNAL,
    AI_SECTION_LIVE_CLIMATE,
    AI_SECTION_LUNG_ROOM,
    AI_SECTION_STATISTICS,
    ALL_AI_SECTIONS,
    sanitize_prompt_block,
    sanitize_prompt_label,
)

if TYPE_CHECKING:
    from ...coordinator import (
        GrowboxCoordinatorData,
        IrrigationZoneRuntime,
        KrautControlCoordinator,
    )
    from ...engine.arbiter import LungRoomArbitrationResult
    from ...engine.models import (
        CuringContainerSnapshot,
        EffectivePhaseTargets,
        PersistentCounters,
        PsychrometricMetrics,
        RangeBand,
        ZoneEnvironment,
    )
    from ...models import KrautControlConfigEntry
    from ...persistence import RunJournalEntry

__all__ = [
    "_active_run_journal_entries",
    "_render_energy_section",
    "_render_irrigation_section",
    "_render_lung_room_section",
    "available_ai_sections",
    "build_live_context_markdown",
    "resolve_selected_ai_sections",
]

_MAX_JOURNAL_NOTES_IN_PROMPT: Final = 12
_MAX_JOURNAL_CONTENT_PREVIEW_CHARS: Final = 400
_TARGET_OFFSET_MIN_ABS: Final = 1e-6


def _effective_counters(coord: KrautControlCoordinator) -> PersistentCounters:
    return coord.data.result.counters if coord.data is not None else coord.stored_state.counters


def _nonneg_finite(raw: object) -> float:
    """Return a finite non-negative float (rejecting bool/NaN/±inf), normalizing ``-0.0``."""
    val = strict_finite_float(raw)
    return val if val is not None and val > 0.0 else 0.0


def _fmt_finite_unit(raw: object, spec: str, unit: str, *, fallback: str = "n/a") -> str:
    """Format a finite numeric value with PEP 682 specifier and unit, or return ``fallback``."""
    val = strict_finite_float(raw)
    return f"{val:{spec}}{unit}" if val is not None else fallback


def _fmt_band(band: RangeBand, spec: str, unit: str) -> str:
    return f"{band.low:{spec}}–{band.high:{spec}}{unit}"


def _bool_option(raw: object, *, default: bool) -> bool:
    return raw if isinstance(raw, bool) else default


def _sanitize_table_cell(value: object) -> str:
    """Escape pipes and prompt wrapper tags so Markdown table cells stay intact."""
    return sanitize_prompt_label(value).replace("|", "\\|")


def _normalize_section_tokens(raw: Sequence[str]) -> frozenset[str]:
    """Normalize a section sequence (or accidental bare string) into stripped lowercase tokens."""
    # Guard bare str so callers passing a scalar section ID never iterate individual characters.
    items: Sequence[object] = (raw,) if isinstance(raw, str) else raw
    return frozenset(
        token for item in items if isinstance(item, str) and (token := item.strip().lower())
    )


def _resolve_genetics_label(raw: object) -> str:
    normalized: object = raw.strip().lower() if isinstance(raw, str) else raw
    return safe_enum(GeneticsType, normalized, GeneticsType.PHOTOPERIOD).value


def _safe_pct_int(raw: object) -> int:
    return min(100, max(0, raw)) if is_strict_int(raw) else 0


def _active_run_journal_entries(
    coord: KrautControlCoordinator,
    *,
    include_ai_checks: bool = False,
) -> list[RunJournalEntry]:
    """Return active run journal entries, merged with archived notes during post-harvest.

    Excludes ``ai_check`` entries by default so the AI never re-ingests its own past
    outputs as observed grower facts (feedback-loop guard).
    """
    state = coord.stored_state
    current_entries = list(state.current_run_journal)
    repo = runs_of(state)
    if (
        state.active_phase in (GrowthPhase.DRYING, GrowthPhase.CURING)
        and repo.current_already_archived
    ):
        latest = repo.require_latest_archived()
        if latest.journal:
            # Finishing a run archives cultivation notes to run_history; overlay current_entries
            # on entry_id collisions so post-harvest edits take precedence over archived copies.
            current_entries = [*latest.journal, *current_entries]
    ordered = sort_dedup_journal(current_entries)
    if include_ai_checks:
        return ordered
    # Exclude any entry carrying AI provenance (ADR-14 feedback-loop guard, independent of tags)
    # and skip empty photo/phase-only entries so automated snapshots do not flood LLM prompts.
    return [
        item
        for item in ordered
        if item.ai_metadata is None
        and (
            bool(item.title)
            or bool(item.content.strip())
            or item.trichome_reading is not None
            or item.cuttings_count is not None
        )
    ]


def available_ai_sections(entry: KrautControlConfigEntry) -> list[str]:
    """Return ordered list of AI context data sources available for ``entry``."""
    coord = entry.runtime_data.coordinator
    sections: list[str] = [
        AI_SECTION_LIVE_CLIMATE,
        AI_SECTION_STATISTICS,
        AI_SECTION_HARDWARE,
    ]
    if coord.lung_room_subentry is not None:
        sections.append(AI_SECTION_LUNG_ROOM)
    if coord.irrigation_zone_subentries:
        sections.append(AI_SECTION_IRRIGATION)
    if has_energy_data(coord, _effective_counters(coord)):
        sections.append(AI_SECTION_ENERGY)
    if resolve_configured_cameras(entry.options):
        sections.append(AI_SECTION_CAMERA)
    if _active_run_journal_entries(coord):
        sections.append(AI_SECTION_JOURNAL)
    return sections


def resolve_selected_ai_sections(
    *,
    include_sections: Sequence[str] | None,
    available: Sequence[str],
    is_followup: bool = False,
) -> list[str]:
    """Resolve effective AI context sections from canonical ``include_sections``."""
    avail_set = _normalize_section_tokens(available)
    if include_sections is not None:
        requested = _normalize_section_tokens(include_sections)
        return [sec for sec in ALL_AI_SECTIONS if sec in requested and sec in avail_set]
    return [
        sec
        for sec in ALL_AI_SECTIONS
        if sec in avail_set and not (is_followup and sec == AI_SECTION_CAMERA)
    ]


def _dli_status_line(coord: KrautControlCoordinator) -> str:
    entry = coord.entry
    ppfd_sensor = _opt_str(entry.options.get(CONF_PPFD_SENSOR))
    raw_nom = strict_finite_float(entry.options.get(CONF_NOMINAL_PPFD_UMOL))
    nominal_ppfd = raw_nom if raw_nom is not None and raw_nom > 0.0 else None
    has_light = has_role_binding(entry.data, ActuatorRole.GROW_LIGHT)
    data = coord.data
    accum_dli = _nonneg_finite(_effective_counters(coord).accumulated_dli_mol_m2_d)
    raw_ppfd = strict_finite_float(data.snapshot.growbox.ppfd_umol) if data is not None else None
    live_ppfd = raw_ppfd if raw_ppfd is not None and raw_ppfd >= 0.0 else None
    targets = data.snapshot.targets if data is not None else None
    target_dli = (
        _fmt_band(targets.target_dli_mol_m2_d, "z.0f", " mol/m²/d")
        if targets is not None and targets.target_dli_mol_m2_d is not None
        else "n/a"
    )
    target_ppfd = (
        _fmt_band(targets.target_ppfd_umol, "z.0f", " µmol/m²/s")
        if targets is not None and targets.target_ppfd_umol is not None
        else "n/a"
    )

    if ppfd_sensor is not None:
        live_str = f"{live_ppfd:z.0f} µmol/m²/s" if live_ppfd is not None else "unavailable"
        return (
            f"DLI/PPFD source: **measured** (PPFD sensor) — "
            f"live PPFD {live_str} (target {target_ppfd}), "
            f"accumulated DLI today {accum_dli:z.1f} mol/m²/d (target {target_dli})"
        )
    if has_light and nominal_ppfd is not None:
        return (
            f"DLI/PPFD source: **estimated** (calibrated nominal {nominal_ppfd:z.0f} µmol/m²/s "
            f"× dim %) — accumulated DLI today {accum_dli:z.1f} mol/m²/d "
            f"(target {target_dli}; target PPFD {target_ppfd})"
        )
    return (
        "DLI/PPFD source: **not configured** (no PPFD sensor and no calibrated nominal PPFD — "
        "do **not** estimate or assume PPFD/DLI values)"
    )


def _append_psychrometric_metrics(
    metrics_parts: list[str],
    entry: KrautControlConfigEntry,
    gm: PsychrometricMetrics,
) -> None:
    if (leaf_temp := strict_finite_float(gm.leaf_temp_c)) is not None:
        leaf_src = (
            "IR sensor" if _opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR)) else "offset"
        )
        metrics_parts.append(f"Leaf {leaf_temp:z.1f} °C ({leaf_src})")
    if (leaf_vpd := strict_finite_float(gm.leaf_vpd_kpa)) is not None:
        metrics_parts.append(f"Leaf VPD {leaf_vpd:z.2f} kPa")
    if (dew_point := strict_finite_float(gm.dew_point_c)) is not None:
        if (leaf_spread := strict_finite_float(gm.leaf_dew_point_spread_c)) is not None:
            metrics_parts.append(
                f"Dew point {dew_point:z.1f} °C (leaf spread {leaf_spread:z.1f} °C)"
            )
        else:
            metrics_parts.append(f"Dew point {dew_point:z.1f} °C")
    if (ah := strict_finite_float(gm.absolute_humidity_g_m3)) is not None:
        metrics_parts.append(f"AH {ah:z.2f} g/m³")


def _format_live_canopy_metrics_line(
    entry: KrautControlConfigEntry,
    gb: ZoneEnvironment,
    gm: PsychrometricMetrics | None,
    stability_ema: float,
) -> str:
    metrics_parts: list[str] = []
    if (temp_c := strict_finite_float(gb.temperature_c)) is not None:
        metrics_parts.append(f"Air {temp_c:z.1f} °C")
    if (rh_pct := strict_finite_float(gb.relative_humidity_pct)) is not None:
        metrics_parts.append(f"RH {rh_pct:z.1f}%")
    if gm is not None:
        _append_psychrometric_metrics(metrics_parts, entry, gm)
    if (co2 := strict_finite_float(gb.co2_ppm)) is not None:
        metrics_parts.append(f"CO₂ {co2:z.0f} ppm")
    if (ema := strict_finite_float(stability_ema)) is not None:
        metrics_parts.append(f"Stability EMA {ema:z.1f}%")
    return f"- **Live canopy metrics:** {' | '.join(metrics_parts) if metrics_parts else 'n/a'}"


def _resolve_sanitized_entity_labels(hass: HomeAssistant, entity_ids: Iterable[str]) -> list[str]:
    return sorted(
        {
            label
            for eid in entity_ids
            if (label := sanitize_prompt_label(friendly_entity_name(hass, eid)))
        }
    )


def _format_active_warnings_line(hass: HomeAssistant, data: GrowboxCoordinatorData) -> str:
    snap = data.snapshot
    res = data.result
    gm = res.growbox_metrics
    now_utc = ensure_utc(snap.now_utc)
    warnings: list[str] = []
    if gm is not None and gm.condensation_risk:
        warnings.append("condensation_risk")
    if data.sensor_degraded:
        warnings.append("sensor_fusion_degraded")
    fault_reasons = tuple(
        dict.fromkeys(
            clean
            for reason in data.device_fault_reasons
            if (clean := sanitize_prompt_label(reason))
        )
    )
    if fault_reasons:
        warnings.append(f"device_fault({', '.join(fault_reasons)})")
    held_ids = {
        a.actuator_id
        for a in snap.actuators
        if a.manual_hold_until is not None and ensure_utc(a.manual_hold_until) > now_utc
    } | {eid for eid, until in data.room_manual_holds.items() if ensure_utc(until) > now_utc}
    if held := _resolve_sanitized_entity_labels(hass, held_ids):
        warnings.append(f"manual_override({', '.join(held)})")
    excluded_ids = {
        a.actuator_id
        for a in snap.actuators
        if a.excluded and (a.excluded_until is None or ensure_utc(a.excluded_until) > now_utc)
    } | {
        eid
        for eid, until in data.room_exclusions.items()
        if until is None or ensure_utc(until) > now_utc
    }
    if excluded := _resolve_sanitized_entity_labels(hass, excluded_ids):
        warnings.append(f"excluded_actuators({', '.join(excluded)})")
    for ev in res.safety_events:
        if (code := sanitize_prompt_label(ev.code)) and code not in warnings:
            warnings.append(code)
    return f"- **Active warnings/flags:** {', '.join(warnings) if warnings else 'none'}"


def _collect_active_target_modifiers(
    coord: KrautControlCoordinator,
    *,
    phase: GrowthPhase,
    targets: EffectivePhaseTargets,
) -> list[str]:
    entry = coord.entry
    modifiers: list[str] = []
    if targets.is_manual_targets:
        mode_val = (
            targets.manual_target_mode.value if targets.manual_target_mode is not None else "manual"
        )
        modifiers.append(f"manual target mode `{mode_val}`")
    else:
        recipe_id = coord.stored_state.custom_recipe_subentry_id
        if recipe_id is not None and (sub := coord.custom_recipe_subentries.get(recipe_id)):
            recipe_label = sanitize_prompt_label(custom_recipe_label(sub)) or "custom"
            modifiers.append(f"custom recipe `{recipe_label}`")
    if targets.akf_rh_cap_active:
        max_rh_txt = _fmt_finite_unit(targets.effective_max_rh_pct, "z.0f", "%")
        modifiers.append(f"carbon filter RH cap <= {max_rh_txt}")
    elif not _bool_option(
        entry.data.get(CONF_CARBON_FILTER_INSTALLED),
        default=DEFAULT_CARBON_FILTER_INSTALLED,
    ):
        modifiers.append("no carbon filter installed")
    if _bool_option(entry.options.get(CONF_PROPAGATION_DOME_USED), default=False) and phase in (
        GrowthPhase.PROPAGATION,
        GrowthPhase.SEEDLING,
    ):
        modifiers.append("propagation dome active")
    if not targets.is_manual_targets:
        for opt_key, label, unit in (
            (OPT_DAY_TEMP_OFFSET_C, "day temp offset", "°C"),
            (OPT_NIGHT_TEMP_OFFSET_C, "night temp offset", "°C"),
            (OPT_VPD_OFFSET_KPA, "VPD offset", "kPa"),
        ):
            if (off_val := strict_finite_float(entry.options.get(opt_key))) is not None and abs(
                off_val
            ) > _TARGET_OFFSET_MIN_ABS:
                modifiers.append(f"{label} {off_val:+z.2g} {unit}")
    return modifiers


def _format_active_target_bands_line(
    targets: EffectivePhaseTargets,
    modifiers: Sequence[str],
) -> str:
    vpd_target = (
        _fmt_band(targets.target_leaf_vpd_kpa, "z.2f", " kPa")
        if targets.target_leaf_vpd_kpa is not None
        else "n/a"
    )
    temp_target_txt = (
        f"Day {_fmt_band(targets.day_temp_c, 'z.1f', ' °C')} "
        f"| Night {_fmt_band(targets.night_temp_c, 'z.1f', ' °C')}"
        if targets.control_temperature
        else "Temp disabled (ambient; P0/P1 safety active)"
    )
    hard_max_txt = _fmt_finite_unit(targets.effective_max_rh_pct, "z.0f", "%")
    rh_target_txt = (
        f"RH {_fmt_band(targets.target_rh_pct, 'z.0f', '%')} (hard max {hard_max_txt})"
        if targets.control_rh
        else f"RH disabled (hard max {hard_max_txt})"
    )
    spread_txt = _fmt_finite_unit(targets.min_dew_point_spread_c, "z.1f", " °C")
    target_line = (
        f"- **Active target bands:** {temp_target_txt} "
        f"| {rh_target_txt} "
        f"| Leaf VPD {vpd_target} | Min dew-point spread {spread_txt}"
    )
    if modifiers:
        target_line += f" | Modifiers: {', '.join(modifiers)}"
    return target_line


def _format_curing_container_item(container: CuringContainerSnapshot) -> str:
    name = (
        sanitize_prompt_label(container.name)
        or sanitize_prompt_label(container.container_id)
        or "container"
    )
    rh_pct = strict_finite_float(container.humidity_pct)
    if rh_pct is None:
        return f"{name}: unavailable"
    burp_txt = _fmt_finite_unit(container.burp_alert_rh_pct, "z.0f", "%")
    return f"{name}: {rh_pct:z.1f}% RH (burp >= {burp_txt})"


def _collect_calibration_candidates(
    coord: KrautControlCoordinator,
) -> list[tuple[str, SensorCalibrationMetric]]:
    """Collect deduplicated ``(entity_id, metric)`` climate sensors bound to ``coord``."""
    entry = coord.entry
    raw_pairs: list[tuple[str, SensorCalibrationMetric]] = [
        *((eid, "temp") for eid in _iter_entity_ids(entry.data.get(CONF_TEMP_SENSORS))),
        *((eid, "rh") for eid in _iter_entity_ids(entry.data.get(CONF_HUMIDITY_SENSORS))),
    ]
    if (ir_eid := _opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR))) is not None:
        raw_pairs.append((ir_eid, "temp"))
    if (lung_sub := coord.lung_room_subentry) is not None:
        raw_pairs.extend(
            (eid, "temp") for eid in _iter_entity_ids(lung_sub.data.get(CONF_ROOM_TEMP_SENSORS))
        )
        raw_pairs.extend(
            (eid, "rh") for eid in _iter_entity_ids(lung_sub.data.get(CONF_ROOM_HUMIDITY_SENSORS))
        )
    jar_fields: tuple[tuple[str, SensorCalibrationMetric], ...] = (
        (CONF_CONTAINER_TEMP_SENSOR, "temp"),
        (CONF_CONTAINER_HUMIDITY_SENSOR, "rh"),
    )
    for jar_sub in coord.curing_container_subentries:
        for key, metric in jar_fields:
            if (jar_eid := _opt_str(jar_sub.data.get(key))) is not None:
                raw_pairs.append((jar_eid, metric))
    seen: set[str] = set()
    unique: list[tuple[str, SensorCalibrationMetric]] = []
    for eid, metric in raw_pairs:
        norm = eid.lower()
        if norm not in seen:
            seen.add(norm)
            unique.append((eid, metric))
    return unique


def _format_sensor_calibrations_line(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    now_utc: datetime,
) -> str | None:
    """Return a compact factual line for active or overdue sensor calibrations, else ``None``."""
    raw_cals = coord.entry.options.get(CONF_SENSOR_CALIBRATIONS)
    if not raw_cals:
        return None
    local_today = dt_util.as_local(ensure_utc(now_utc)).date()
    parts: list[str] = []
    for eid, metric in _collect_calibration_candidates(coord):
        cal = resolve_sensor_calibration(raw_cals, eid, metric=metric)
        if cal is None:
            continue
        due = is_calibration_due(cal.calibrated_at, today=local_today)
        if cal.offset == 0.0 and not due:
            continue
        label = sanitize_prompt_label(friendly_entity_name(hass, eid)) or eid
        unit = " °C" if metric == "temp" else "%"
        offset_txt = f"{cal.offset:+z.1f}{unit}"
        meta: list[str] = []
        if cal.calibrated_at is not None:
            meta.append(f"cal. {cal.calibrated_at}")
        if due:
            meta.append("recalibration due")
        suffix = f" ({', '.join(meta)})" if meta else ""
        parts.append(f"{label} {offset_txt}{suffix}")
    if not parts:
        return None
    return f"- **Sensor calibration offsets:** {', '.join(parts)}"


def _format_sensor_plausibility_line(
    hass: HomeAssistant,
    data: GrowboxCoordinatorData,
) -> str | None:
    """Return a compact factual line for active sensor plausibility faults, else ``None``."""
    faults = getattr(data, "sensor_plausibility_faults", ())
    if not faults:
        return None
    parts: list[str] = []
    for fault in faults:
        label = (
            sanitize_prompt_label(friendly_entity_name(hass, fault.sensor_id))
            or sanitize_prompt_label(fault.sensor_id)
            or "sensor"
        )
        zone_prefix = "Lung Room " if fault.zone is ZoneKind.LUNG_ROOM else ""
        kind_label = sanitize_prompt_label(fault.kind) or "implausible"
        metric_label = sanitize_prompt_label(fault.metric) or "sensor"
        raw_val = strict_finite_float(fault.raw_value)
        if raw_val is not None:
            unit = " °C" if fault.metric == "temp" else "%"
            parts.append(
                f"{zone_prefix}{label} ({metric_label}: {kind_label}, raw {raw_val:z.1f}{unit})"
            )
        else:
            parts.append(f"{zone_prefix}{label} ({metric_label}: {kind_label})")
    return f"- **Sensor plausibility alerts:** {', '.join(parts)}"


def _render_live_climate_section(hass: HomeAssistant, coord: KrautControlCoordinator) -> list[str]:
    entry = coord.entry
    gb_name = sanitize_prompt_label(entry_display_name(entry))
    state = coord.stored_state
    data = coord.data
    lines = ["### Live Telemetry & Active Targets", ""]

    genetics = _resolve_genetics_label(entry.data.get(CONF_GENETICS_TYPE))
    phase = state.active_phase
    # Fall back to current UTC on cold boot so active run/phase days remain accurate before tick 1.
    now_utc = data.snapshot.now_utc if data is not None else dt_util.utcnow()
    counters = _effective_counters(coord)
    run_day = _days_since(counters.run_started_at, now_utc)
    phase_day = _days_since(counters.phase_started_at, now_utc)
    run_type = normalize_run_type(state.current_run_metadata.run_type)
    cuttings_journal = (
        state.current_run_journal
        if state.active_phase in POST_HARVEST_PHASES
        else merged_active_run_journal(state)
    )
    total_cuttings = sum_journal_cuttings(cuttings_journal)
    run_header = (
        f"- **Growbox:** {gb_name} | **Phase:** `{phase.value}` (day {phase_day}, run day {run_day}) "
        f"| **Genetics:** `{genetics}` | **Mode:** `{state.operating_mode.value}`"
    )
    if run_type is RunType.MOTHER:
        run_header += " | **Run type:** `mother` (perpetual vegetative mother plant)"
    if total_cuttings > 0:
        run_header += f" | **Cuttings taken:** {total_cuttings}"
    lines.append(run_header)

    if data is None:
        lines.append("- **Live telemetry:** unavailable (controller has not completed a tick yet).")
        lines.append(f"- {_dli_status_line(coord)}")
        return lines

    snap = data.snapshot
    res = data.result
    targets = snap.targets
    lights_label = "ON" if res.is_lights_on else "OFF (dark period)"
    reason_key = sanitize_prompt_label(res.reason_key) or "unknown"
    hours_on_txt = _fmt_finite_unit(targets.hours_on, "zg", " h")
    hours_off_txt = _fmt_finite_unit(targets.hours_off, "zg", " h")
    lines.append(
        f"- **Controller status:** `{res.status.value}` (reason: `{reason_key}`, "
        f"priority: `{res.active_priority.name}`) | **Lights:** {lights_label} "
        f"({hours_on_txt} on / {hours_off_txt} off)"
    )
    fire_latch = res.fire_shutdown_latch or coord.stored_state.fire_shutdown
    if res.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN or (
        fire_latch is not None and fire_latch.active
    ):
        det_ids = fire_latch.triggered_by_entities if fire_latch is not None else ()
        det_labels = _resolve_sanitized_entity_labels(hass, det_ids)
        det_txt = ", ".join(det_labels) if det_labels else "bound fire detector"
        origin_txt = (
            sanitize_prompt_label(fire_latch.origin_zone)
            if (fire_latch is not None and fire_latch.origin_zone is not None)
            else "growbox"
        )
        ts_txt = (
            dt_to_iso(fire_latch.triggered_at_utc)
            if (fire_latch is not None and fire_latch.triggered_at_utc is not None)
            else None
        )
        when_part = f" at {ts_txt}" if ts_txt else ""
        lines.append(
            f"- **P0 EMERGENCY FIRE SHUTDOWN ACTIVE:** Triggered by {det_txt} "
            f"(origin: `{origin_txt}`{when_part}). All tent and coupled Lung Room electrical and "
            "air-moving loads are commanded OFF. Prioritize immediate physical fire and electrical "
            "safety inspection; do NOT recommend resuming climate control until the cause is "
            "resolved and an administrator manually acknowledges the shutdown."
        )
    lines.append(
        _format_live_canopy_metrics_line(
            entry,
            snap.growbox,
            res.growbox_metrics,
            res.counters.stability_score_ema,
        )
    )
    lines.append(_format_active_warnings_line(hass, data))
    if (plausibility_line := _format_sensor_plausibility_line(hass, data)) is not None:
        lines.append(plausibility_line)
    modifiers = _collect_active_target_modifiers(coord, phase=phase, targets=targets)
    lines.append(_format_active_target_bands_line(targets, modifiers))
    if (cal_line := _format_sensor_calibrations_line(hass, coord, now_utc)) is not None:
        lines.append(cal_line)
    lines.append(f"- {_dli_status_line(coord)}")

    if phase is GrowthPhase.DRYING:
        eq_hours = _nonneg_finite(res.counters.drying_equilibrium_hours)
        lines.append(
            f"- **Drying equilibrium:** {eq_hours:z.1f} h stable "
            f"(ready: {'yes' if res.drying_equilibrium_reached else 'no'})"
        )
    if snap.curing_containers:
        jars = [_format_curing_container_item(c) for c in snap.curing_containers]
        lines.append(f"- **Curing containers:** {'; '.join(jars)}")

    return lines


def _render_hardware_section(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
) -> list[str]:
    counters = _effective_counters(coord)
    unmet = counters.unmet_demand
    if not isinstance(unmet, UnmetDemandCounters):
        unmet = UnmetDemandCounters()
    report = evaluate_setup_advisor(
        hass,
        coord.entry,
        unmet_demand=unmet,
        role_load=counters.role_load,
        action_hint_counts=counters.action_hints.counts,
        active_phase=coord.stored_state.active_phase,
    )
    stage_label = sanitize_prompt_label(report.setup_stage) or "monitoring"
    observed_h = _nonneg_finite(report.observed_hours)
    warmup_h = _nonneg_finite(report.warmup_hours)
    lines = [
        "### Installed Hardware Capability Matrix",
        "",
        f"- **Setup stage:** `{stage_label}` (observed {observed_h:z.1f} h / "
        f"warmup {warmup_h:z.0f} h). `T0` = not installed, `T1` = monitor-only, "
        "`T2` = on/off only, `T3` = stepped, `T4` = variable.",
        "",
        "| Subsystem | Tier | Details |",
        "| --- | --- | --- |",
    ]
    for cap in report.capabilities:
        key_cell = _sanitize_table_cell(cap.key)
        tier_cell = _sanitize_table_cell(f"{cap.tier_code} ({cap.tier})")
        detail_cell = _sanitize_table_cell(cap.format_detail(lang="en"))
        lines.append(f"| {key_cell} | `{tier_cell}` | {detail_cell} |")
    if report.recommendations:
        lines.append("")
        lines.append("**Telemetry-backed hardware bottlenecks:**")
        for rec in report.recommendations:
            prio = sanitize_prompt_label(rec.priority)
            title = sanitize_prompt_label(rec.title(lang="en"))
            reason = sanitize_prompt_label(rec.reason(lang="en"))
            lines.append(f"- [{prio}] {title}: {reason}")
    return lines


def _format_lung_room_climate_line(
    lr: ZoneEnvironment,
    lm: PsychrometricMetrics | None,
    gm: PsychrometricMetrics | None,
) -> str:
    parts: list[str] = []
    lr_temp = strict_finite_float(lr.temperature_c)
    lr_rh = strict_finite_float(lr.relative_humidity_pct)
    lm_ah = strict_finite_float(lm.absolute_humidity_g_m3) if lm is not None else None
    if lr_temp is not None:
        parts.append(f"Temp {lr_temp:z.1f} °C")
    if lr_rh is not None:
        parts.append(f"RH {lr_rh:z.1f}%")
    if lm_ah is not None:
        parts.append(f"AH {lm_ah:z.2f} g/m³")
    if gm is not None and lr_temp is not None:
        feas = evaluate_ventilation_feasibility(
            source_zone=ZoneKind.LUNG_ROOM,
            source_temp_c=lr_temp,
            source_rh_pct=lr_rh,
            target_zone=ZoneKind.GROWBOX,
            target_temp_c=strict_finite_float(gm.air_temp_c),
            target_rh_pct=strict_finite_float(gm.relative_humidity_pct),
        )
        gm_ah = strict_finite_float(gm.absolute_humidity_g_m3)
        if lm_ah is not None and gm_ah is not None:
            delta_ah = gm_ah - lm_ah
            if math.isfinite(delta_ah):
                parts.append(f"ΔAH (tent − room) {delta_ah:+z.2f} g/m³")
        if feas.temp_axis_known:
            parts.append(
                f"Passive exhaust cooling: {'feasible' if feas.can_cool_target else 'not feasible'}"
            )
        if feas.humidity_axis_known:
            parts.append(
                f"Passive exhaust drying: "
                f"{'feasible' if feas.can_dehumidify_target else 'not feasible'}"
            )
    return f"- **Room climate:** {' | '.join(parts) if parts else 'n/a'}"


def _format_lung_room_control_line(
    hass: HomeAssistant,
    lr: ZoneEnvironment,
    arb: LungRoomArbitrationResult | None,
) -> str:
    status_parts = [f"Window: {'open' if lr.contact_open else 'closed'}"]
    if arb is not None:
        status_parts.append(f"Arbiter status: `{arb.status.value}`")
        max_rh_txt = _fmt_finite_unit(arb.effective_max_room_rh_pct, "z.0f", "%")
        status_parts.append(f"Max room RH limit: {max_rh_txt}")
        status_parts.append(f"Quiet hours: {'active' if arb.quiet_hours_active else 'inactive'}")
        if (win_id := _opt_str(arb.winning_growbox_id)) is not None:
            win_entry = hass.config_entries.async_get_entry(win_id)
            win_label = (
                sanitize_prompt_label(entry_display_name(win_entry))
                if win_entry is not None
                else "shared tent"
            )
            status_parts.append(f"Winning growbox: {win_label}")
    return f"- **Room control:** {' | '.join(status_parts)}"


def _render_lung_room_section(hass: HomeAssistant, coord: KrautControlCoordinator) -> list[str]:
    lung_sub = coord.lung_room_subentry
    if lung_sub is None:
        return []
    raw_room = (
        _opt_str(lung_sub.data.get(CONF_ROOM_NAME)) or _opt_str(lung_sub.title) or "Lung Room"
    )
    room_name = sanitize_prompt_label(raw_room) or "Lung Room"
    lines = [f"### Coupled Lung Room ({room_name})", ""]
    data = coord.data
    if data is None or data.snapshot.lung_room is None:
        lines.append("- Lung Room telemetry currently unavailable.")
        return lines

    lr = data.snapshot.lung_room
    lines.append(
        _format_lung_room_climate_line(
            lr,
            data.result.lung_room_metrics,
            data.result.growbox_metrics,
        )
    )
    lines.append(_format_lung_room_control_line(hass, lr, data.room_arbitration))
    return lines


def _format_irrigation_zone_line(zone: IrrigationZoneRuntime) -> str:
    cfg = zone.config
    tel = zone.telemetry
    res = zone.result
    daily_s = _nonneg_finite(res.state.daily_runtime_seconds)
    daily_max_s = _nonneg_finite(cfg.daily_max_seconds)
    parts = [
        f"substrate `{cfg.substrate.value}`",
        f"mode `{cfg.mode.value}`",
        f"status `{res.status.value}`",
        f"daily pulse {daily_s:z.0f} s / {daily_max_s:z.0f} s",
    ]
    if (vwc := strict_finite_float(tel.soil_moisture_vwc_pct)) is not None:
        parts.append(f"VWC {vwc:z.1f}% (target {_fmt_band(res.target_vwc_band, 'z.0f', '%')})")
    if (ec := strict_finite_float(tel.ec_ms_cm)) is not None:
        parts.append(f"EC {ec:z.2f} mS/cm")
    if (ph := strict_finite_float(tel.ph)) is not None:
        parts.append(f"pH {ph:z.2f}")
    if (water_c := strict_finite_float(tel.water_temp_c)) is not None:
        parts.append(f"Water {water_c:z.1f} °C")
    if res.nutrient_drift_detected:
        parts.append("**nutrient_drift_detected**")
    zone_label = sanitize_prompt_label(cfg.name) or sanitize_prompt_label(cfg.zone_id) or "zone"
    return f"- **{zone_label}:** {' | '.join(parts)}"


def _render_irrigation_section(coord: KrautControlCoordinator) -> list[str]:
    if not coord.irrigation_zone_subentries:
        return []
    lines = ["### Irrigation & Root Zone", ""]
    data = coord.data
    if data is None or not data.irrigation_zones:
        lines.append(
            f"- {len(coord.irrigation_zone_subentries)} zone(s) configured; "
            "live runtime not evaluated yet."
        )
        return lines

    lines.extend(_format_irrigation_zone_line(zone) for zone in data.irrigation_zones.values())
    return lines


def _render_energy_section(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
) -> list[str]:
    counters = _effective_counters(coord)
    if not has_energy_data(coord, counters):
        return []
    lines = ["### Energy & Power", ""]
    data = coord.data

    live = compute_live_growbox_power_watts(
        hass,
        coord=coord,
        power_sensor_eid=_opt_str(coord.entry.options.get(CONF_POWER_SENSOR)),
        data=data,
    )
    live_w = strict_finite_float(live.total_w)
    live_w_str = f"{live_w:z.1f} W" if live_w is not None and live_w >= 0.0 else "n/a"

    price = max(
        0.0,
        safe_float(
            coord.entry.options.get(CONF_ELECTRICITY_PRICE_PER_KWH),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
    )
    raw_currency = _opt_str(getattr(hass.config, "currency", None)) or "EUR"
    currency = sanitize_prompt_label(raw_currency) or "EUR"
    run_kwh = _nonneg_finite(counters.energy.energy_kwh_current_run)
    lifetime_kwh = _nonneg_finite(counters.energy.lifetime_energy_kwh)
    est_cost = run_kwh * price
    cost_txt = (
        f"est. {est_cost:z.2f} {currency} @ {price:z.2f} {currency}/kWh"
        if math.isfinite(est_cost)
        else f"est. n/a @ {price:z.2f} {currency}/kWh"
    )
    lines.append(
        f"- **Live power:** {live_w_str} | **Current run:** {run_kwh:z.2f} kWh "
        f"({cost_txt}) | **Lifetime:** {lifetime_kwh:z.2f} kWh"
    )
    return lines


def _format_journal_note_line(item: RunJournalEntry) -> str:
    run_day = max(1, item.run_day) if is_strict_int(item.run_day) else 1
    phase_label = sanitize_prompt_label(item.phase) or "unknown"
    meta = [f"Day {run_day}", f"`{phase_label}`"]
    clean_tags = [
        f"`{clean_tag}`" for tag in item.tags if (clean_tag := sanitize_prompt_label(tag))
    ]
    if clean_tags:
        meta.append(", ".join(clean_tags))
    if item.cuttings_count is not None:
        meta.append(f"{item.cuttings_count} cuttings")
    if item.trichome_reading is not None:
        tr = item.trichome_reading
        meta.append(
            f"Trichomes {_safe_pct_int(tr.clear_pct)}% clear / "
            f"{_safe_pct_int(tr.cloudy_pct)}% cloudy / "
            f"{_safe_pct_int(tr.amber_pct)}% amber"
        )
    if (
        climate := format_climate_triplet(
            item.canopy_temp_c,
            item.canopy_rh_pct,
            item.leaf_vpd_kpa,
            rounded=True,
        )
    ) is not None:
        meta.append(climate)
    clean_title = sanitize_prompt_label(item.title) if item.title else ""
    raw_content = " ".join(item.content.split())[:_MAX_JOURNAL_CONTENT_PREVIEW_CHARS].rstrip()
    clean_content = sanitize_prompt_block(raw_content) if raw_content else ""
    summary = (
        f"{clean_title}: {clean_content}"
        if clean_title and clean_content
        else (clean_title or clean_content)
    )
    if summary:
        return f"- **{' · '.join(meta)}:** {summary}"
    return f"- **{' · '.join(meta)}**"


def _render_journal_section(coord: KrautControlCoordinator) -> list[str]:
    entries = _active_run_journal_entries(coord)
    if not entries:
        return []
    # Cap at 12 recent notes to keep prompt size within AI Task context/token budgets.
    recent = entries[-_MAX_JOURNAL_NOTES_IN_PROMPT:]
    lines = [
        f"### Recent Grow Journal Notes ({len(recent)} of {len(entries)})",
        "",
        "<journal_notes>",
    ]
    lines.extend(_format_journal_note_line(item) for item in recent)
    lines.append("</journal_notes>")
    return lines


def build_live_context_markdown(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    selected_sections: Sequence[str],
) -> str:
    """Assemble structured Markdown covering the selected live telemetry sections."""
    sec_set = _normalize_section_tokens(selected_sections)
    blocks: list[str] = []

    if AI_SECTION_LIVE_CLIMATE in sec_set:
        blocks.append("\n".join(_render_live_climate_section(hass, coord)))
    if AI_SECTION_HARDWARE in sec_set:
        blocks.append("\n".join(_render_hardware_section(hass, coord)))
    if AI_SECTION_LUNG_ROOM in sec_set and (lr := _render_lung_room_section(hass, coord)):
        blocks.append("\n".join(lr))
    if AI_SECTION_IRRIGATION in sec_set and (irr := _render_irrigation_section(coord)):
        blocks.append("\n".join(irr))
    if AI_SECTION_ENERGY in sec_set and (eng := _render_energy_section(hass, coord)):
        blocks.append("\n".join(eng))
    if AI_SECTION_JOURNAL in sec_set and (jrn := _render_journal_section(coord)):
        blocks.append("\n".join(jrn))

    return "\n\n".join(blocks).strip()
