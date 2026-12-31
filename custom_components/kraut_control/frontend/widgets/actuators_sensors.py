"""Climate sensor row builders for ``kraut_control/actuator_overview``."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...calibration import is_calibration_due, resolve_sensor_calibration
from ...coercion import ensure_utc, opt_str, strict_finite_float
from ...const import (
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
)
from ...engine import SensorPlacement, SensorPlausibilityFault, SensorSample, ZoneKind
from ...i18n import format_percent, format_unit, t_or
from ...identifiers import friendly_entity_name
from ...telemetry import read_sensor_list
from ..calibration_sensors import format_calibration_offset_label
from ..schemas import (
    ActuatorOverviewSensor,
    CalibrationSensorScope,
    ClimateProbeMetric,
    SensorPlacementKind,
)
from .common import read_tent_climate_probes

__all__ = [
    "_build_lung_room_sensor_rows",
    "_build_tent_sensor_rows",
    "_serialize_climate_sensor_rows",
]


def _serialize_climate_sensor_rows(
    hass: HomeAssistant,
    *,
    temp_samples: tuple[SensorSample, ...],
    rh_samples: tuple[SensorSample, ...],
    calibrations: Mapping[str, object] | None,
    zone: ZoneKind,
    sensor_scope: CalibrationSensorScope,
    sensor_scope_label: str,
    now_utc: datetime,
    lang: str,
    labels: Mapping[str, str],
    plausibility_faults: Sequence[SensorPlausibilityFault] = (),
    override_placement_label: str | None = None,
    always_include_scope: bool = False,
) -> list[ActuatorOverviewSensor]:
    """Serialize climate probe rows with plausibility & calibration metadata for one zone."""
    utc_now = ensure_utc(now_utc)
    today = dt_util.as_local(utc_now).date()
    fault_by_key: dict[tuple[str, str], SensorPlausibilityFault] = {}
    for plaus_fault in plausibility_faults:
        if plaus_fault.zone is not zone:
            continue
        clean_fid = opt_str(plaus_fault.sensor_id)
        if clean_fid is None:
            continue
        fault_by_key.setdefault((plaus_fault.metric, clean_fid.lower()), plaus_fault)
    rows: list[ActuatorOverviewSensor] = []
    metric_batches: tuple[tuple[ClimateProbeMetric, tuple[SensorSample, ...]], ...] = (
        ("temp", temp_samples),
        ("rh", rh_samples),
    )
    for metric, samples in metric_batches:
        for sample in samples:
            sensor_id = opt_str(sample.sensor_id)
            if sensor_id is None:
                continue
            p_val: SensorPlacementKind = sample.placement.value
            safe_val = strict_finite_float(sample.value)
            fault = fault_by_key.get((metric, sensor_id.lower()))
            if sample.is_stale:
                is_unavail = not sample.is_available
                val_label = labels.get("state_stale", labels["state_unavailable"])
            elif not sample.is_available or safe_val is None:
                is_unavail = True
                val_label = (
                    labels.get("state_implausible", labels["state_unavailable"])
                    if fault is not None
                    else labels["state_unavailable"]
                )
            elif metric == "temp":
                is_unavail = False
                val_label = format_unit(safe_val + 0.0, "°C", lang, decimals=1)
            else:
                is_unavail = False
                val_label = format_percent(safe_val + 0.0, lang, decimals=0)
            placement_label = (
                override_placement_label
                if override_placement_label is not None
                else t_or(lang, f"sensor_placements.{p_val}", p_val)
            )
            row: ActuatorOverviewSensor = {
                "entity_id": sensor_id,
                "name": friendly_entity_name(hass, sensor_id),
                "metric": metric,
                "placement": p_val,
                "placement_label": placement_label,
                "is_control": sample.placement is not SensorPlacement.MONITOR_ONLY,
                "value_label": val_label,
                "is_unavailable": is_unavail,
                "is_stale": bool(sample.is_stale),
            }
            if always_include_scope:
                row["scope"] = sensor_scope
                row["scope_label"] = sensor_scope_label
            if fault is not None:
                row["is_implausible"] = True
                row["plausibility_reason"] = fault.kind
                row["plausibility_reason_label"] = labels.get(
                    f"plausibility_{fault.kind}",
                    labels.get("state_implausible", fault.kind),
                )
            cal = resolve_sensor_calibration(calibrations, sensor_id, metric=metric)
            if cal is not None:
                safe_raw = strict_finite_float(sample.raw_value)
                raw_label: str | None
                if is_unavail or sample.is_stale or safe_raw is None:
                    raw_label = None
                elif metric == "temp":
                    raw_label = format_unit(safe_raw + 0.0, "°C", lang, decimals=1)
                else:
                    raw_label = format_percent(safe_raw + 0.0, lang, decimals=0)
                row["raw_value_label"] = raw_label
                row["calibration_offset_label"] = format_calibration_offset_label(
                    cal.offset, metric=metric, lang=lang
                )
                row["calibrated_at"] = cal.calibrated_at
                row["calibration_due"] = is_calibration_due(cal.calibrated_at, today=today)
                row["scope"] = sensor_scope
                row["scope_label"] = sensor_scope_label
            rows.append(row)
    return rows


def _build_tent_sensor_rows(
    hass: HomeAssistant,
    *,
    entry_data: Mapping[str, object],
    entry_options: Mapping[str, object],
    now_utc: datetime,
    lang: str,
    labels: Mapping[str, str],
    plausibility_faults: Sequence[SensorPlausibilityFault] = (),
) -> list[ActuatorOverviewSensor]:
    """Serialize configured tent climate probes with placement badges for Devices & Control."""
    utc_now = ensure_utc(now_utc)
    raw_cals = entry_options.get(CONF_SENSOR_CALIBRATIONS)
    calibrations: Mapping[str, object] | None = raw_cals if isinstance(raw_cals, Mapping) else None
    temp_samples, rh_samples = read_tent_climate_probes(
        hass,
        entry_data=entry_data,
        entry_options=entry_options,
        now_utc=utc_now,
    )
    return _serialize_climate_sensor_rows(
        hass,
        temp_samples=temp_samples,
        rh_samples=rh_samples,
        calibrations=calibrations,
        zone=ZoneKind.GROWBOX,
        sensor_scope="tent",
        sensor_scope_label=labels["scope_tent"],
        now_utc=utc_now,
        lang=lang,
        labels=labels,
        plausibility_faults=plausibility_faults,
    )


def _build_lung_room_sensor_rows(
    hass: HomeAssistant,
    *,
    subentry_data: Mapping[str, object],
    entry_options: Mapping[str, object],
    room_scope_label: str,
    now_utc: datetime,
    lang: str,
    labels: Mapping[str, str],
    plausibility_faults: Sequence[SensorPlausibilityFault] = (),
) -> list[ActuatorOverviewSensor]:
    """Serialize linked Lung Room climate probes with plausibility & calibration info."""
    utc_now = ensure_utc(now_utc)
    raw_cals = entry_options.get(CONF_SENSOR_CALIBRATIONS)
    calibrations: Mapping[str, object] | None = raw_cals if isinstance(raw_cals, Mapping) else None
    temp_samples = read_sensor_list(
        hass,
        subentry_data.get(CONF_ROOM_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=utc_now,
        sensor_calibrations=calibrations,
    )
    rh_samples = read_sensor_list(
        hass,
        subentry_data.get(CONF_ROOM_HUMIDITY_SENSORS, ()),
        now_utc=utc_now,
        sensor_calibrations=calibrations,
    )
    return _serialize_climate_sensor_rows(
        hass,
        temp_samples=temp_samples,
        rh_samples=rh_samples,
        calibrations=calibrations,
        zone=ZoneKind.LUNG_ROOM,
        sensor_scope="lung_room",
        sensor_scope_label=room_scope_label,
        now_utc=utc_now,
        lang=lang,
        labels=labels,
        plausibility_faults=plausibility_faults,
        override_placement_label=room_scope_label,
        always_include_scope=True,
    )
