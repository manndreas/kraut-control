"""Bound climate sensor discovery and calibration payload serialization."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ..calibration import (
    SensorCalibrationMetric,
    calibration_age_days,
    calibration_offset_bounds,
    is_calibration_due,
    resolve_sensor_calibration,
)
from ..coercion import ensure_utc, opt_str, strict_finite_float
from ..const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_TEMP_SENSORS,
    DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
)
from ..engine import SensorPlausibilityFault
from ..i18n import format_unit, t, t_section
from ..identifiers import entry_display_name, friendly_entity_name
from ..lung_room_siblings import iter_lung_room_siblings, lung_room_key
from ..models import KrautControlConfigEntry, KrautControlRuntimeData
from ..telemetry import read_sensor_list
from .schemas import CalibrationSensorInfo, CalibrationSensorScope

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

__all__ = [
    "BoundCalibrationSensor",
    "build_calibration_sensor_infos",
    "collect_bound_calibration_sensors",
    "format_calibration_offset_label",
]

_TEMP_UNIT: Final = "°C"
_RH_UNIT: Final = "%"


@dataclass(frozen=True, slots=True)
class BoundCalibrationSensor:
    """Metadata for one climate sensor bound to a growbox or its subentries."""

    entity_id: str
    metric: SensorCalibrationMetric
    scope: CalibrationSensorScope
    scope_label: str
    is_shared_lung_room: bool = False
    shared_tents: tuple[str, ...] = ()
    max_staleness_seconds: float = DEFAULT_SENSOR_STALENESS_SECONDS


def iter_clean_sensor_ids(raw: object) -> tuple[str, ...]:
    """Extract stripped non-empty entity IDs from a string or iterable."""
    if isinstance(raw, str):
        cleaned = raw.strip()
        return (cleaned,) if cleaned else ()
    if not isinstance(raw, Iterable) or isinstance(raw, (bytes, bytearray, Mapping)):
        return ()
    out: list[str] = []
    for item in raw:
        if (cleaned_item := opt_str(item)) is not None:
            out.append(cleaned_item)
    return tuple(out)


def live_entry_coordinator(entry: KrautControlConfigEntry) -> KrautControlCoordinator | None:
    """Return active coordinator for a loaded, non-unloading entry, or ``None``."""
    runtime: object = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData):
        return None
    coord = runtime.coordinator
    return None if coord.is_unloading else coord


def _resolve_shared_room_tents(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    *,
    room_key: str,
    shared_room_tents: Mapping[str, list[str]] | None,
) -> tuple[str, ...]:
    """Return all growbox display names sharing ``room_key`` (including ``entry``)."""
    if shared_room_tents is not None and (cached := shared_room_tents.get(room_key)):
        return tuple(cached)
    names = [entry_display_name(entry)]
    for other_entry, _other_sub in iter_lung_room_siblings(
        hass,
        exclude_entry_id=entry.entry_id,
        room_keys={room_key},
        allowed_states={ConfigEntryState.LOADED},
    ):
        names.append(entry_display_name(other_entry))
    return tuple(names)


def format_calibration_offset_label(
    offset: float,
    *,
    metric: SensorCalibrationMetric,
    lang: str,
) -> str:
    """Format a signed calibration offset (e.g. ``+0.5 °C``, ``−2%``, ``+1,5 °C``)."""
    unit = _TEMP_UNIT if metric == "temp" else _RH_UNIT
    decimals = 1 if metric == "temp" else (0 if float(offset).is_integer() else 1)
    formatted = format_unit(offset + 0.0, unit, lang, decimals=decimals)
    if offset > 0.0:
        return f"+{formatted}"
    return formatted


def collect_bound_calibration_sensors(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    *,
    lang: str,
    shared_room_tents: Mapping[str, list[str]] | None = None,
) -> list[BoundCalibrationSensor]:
    """Resolve all bindable climate sensors of ``entry`` in deterministic deduplicated order."""
    coord = live_entry_coordinator(entry)
    seen: set[str] = set()
    out: list[BoundCalibrationSensor] = []

    def _add(
        eid: str,
        *,
        metric: SensorCalibrationMetric,
        scope: CalibrationSensorScope,
        scope_label: str,
        is_shared_lung_room: bool = False,
        shared_tents: tuple[str, ...] = (),
        max_staleness_seconds: float = DEFAULT_SENSOR_STALENESS_SECONDS,
    ) -> None:
        key = eid.lower()
        if key in seen:
            return
        seen.add(key)
        out.append(
            BoundCalibrationSensor(
                entity_id=eid,
                metric=metric,
                scope=scope,
                scope_label=scope_label,
                is_shared_lung_room=is_shared_lung_room,
                shared_tents=shared_tents,
                max_staleness_seconds=max_staleness_seconds,
            )
        )

    tent_label = t(lang, "settings_hub.calibration.scope_tent")
    for eid in iter_clean_sensor_ids(entry.data.get(CONF_TEMP_SENSORS)):
        _add(eid, metric="temp", scope="tent", scope_label=tent_label)
    for eid in iter_clean_sensor_ids(entry.data.get(CONF_HUMIDITY_SENSORS)):
        _add(eid, metric="rh", scope="tent", scope_label=tent_label)

    if (ir_eid := opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR))) is not None:
        _add(
            ir_eid,
            metric="temp",
            scope="ir_leaf",
            scope_label=t(lang, "settings_hub.calibration.scope_ir_leaf"),
        )

    if coord is not None and (lung_sub := coord.lung_room_subentry) is not None:
        r_key = opt_str(coord.room_key) or lung_room_key(lung_sub)
        room_tents = _resolve_shared_room_tents(
            hass,
            entry,
            room_key=r_key,
            shared_room_tents=shared_room_tents,
        )
        is_shared = len(room_tents) >= 2
        room_label = (
            opt_str(lung_sub.data.get(CONF_ROOM_NAME))
            or opt_str(lung_sub.title)
            or t(lang, "settings_hub.calibration.scope_lung_room")
        )
        for eid in iter_clean_sensor_ids(lung_sub.data.get(CONF_ROOM_TEMP_SENSORS)):
            _add(
                eid,
                metric="temp",
                scope="lung_room",
                scope_label=room_label,
                is_shared_lung_room=is_shared,
                shared_tents=room_tents if is_shared else (),
            )
        for eid in iter_clean_sensor_ids(lung_sub.data.get(CONF_ROOM_HUMIDITY_SENSORS)):
            _add(
                eid,
                metric="rh",
                scope="lung_room",
                scope_label=room_label,
                is_shared_lung_room=is_shared,
                shared_tents=room_tents if is_shared else (),
            )

    if coord is not None:
        curing_fallback = t(lang, "settings_hub.calibration.scope_curing")
        for jar_sub in coord.curing_container_subentries:
            jar_label = (
                opt_str(jar_sub.data.get(CONF_CONTAINER_NAME))
                or opt_str(jar_sub.title)
                or curing_fallback
            )
            if (jar_t := opt_str(jar_sub.data.get(CONF_CONTAINER_TEMP_SENSOR))) is not None:
                _add(
                    jar_t,
                    metric="temp",
                    scope="curing",
                    scope_label=jar_label,
                    max_staleness_seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
                )
            if (jar_h := opt_str(jar_sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))) is not None:
                _add(
                    jar_h,
                    metric="rh",
                    scope="curing",
                    scope_label=jar_label,
                    max_staleness_seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
                )

    return out


def _opt_round1(value: float | None) -> float | None:
    """Round an optional finite float to 1 decimal place without ``-0.0``."""
    parsed = strict_finite_float(value)
    if parsed is None:
        return None
    rounded = round(parsed, 1)
    return 0.0 if rounded == 0.0 else rounded


def build_calibration_sensor_infos(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    *,
    now_utc: datetime,
    lang: str,
    shared_room_tents: Mapping[str, list[str]] | None = None,
) -> list[CalibrationSensorInfo]:
    """Serialize all bound climate sensors of ``entry`` with live raw/calibrated readings."""
    utc_now = ensure_utc(now_utc)
    today = dt_util.as_local(utc_now).date()
    raw_calibrations = entry.options.get(CONF_SENSOR_CALIBRATIONS)
    calibrations: Mapping[str, object] | None = (
        raw_calibrations if isinstance(raw_calibrations, Mapping) else None
    )
    bound_sensors = collect_bound_calibration_sensors(
        hass,
        entry,
        lang=lang,
        shared_room_tents=shared_room_tents,
    )
    coord = live_entry_coordinator(entry)
    data = coord.data if coord is not None else None
    raw_faults = getattr(data, "sensor_plausibility_faults", ()) if data is not None else ()
    fault_by_key: dict[tuple[str, str], SensorPlausibilityFault] = {}
    for plaus_fault in raw_faults:
        if (clean_fid := opt_str(plaus_fault.sensor_id)) is not None:
            fault_by_key.setdefault((plaus_fault.metric, clean_fid.lower()), plaus_fault)
    act_labels: Mapping[str, str] = (
        t_section(lang, "backend_widgets.actuators") if fault_by_key else {}
    )
    infos: list[CalibrationSensorInfo] = []
    for bound in bound_sensors:
        samples = read_sensor_list(
            hass,
            (bound.entity_id,),
            is_temperature=bound.metric == "temp",
            now_utc=utc_now,
            max_staleness_seconds=bound.max_staleness_seconds,
            sensor_calibrations=calibrations,
        )
        sample = samples[0] if samples else None
        cal = resolve_sensor_calibration(calibrations, bound.entity_id, metric=bound.metric)
        cal_at = cal.calibrated_at if cal is not None else None
        min_off, max_off = calibration_offset_bounds(bound.metric)
        info: CalibrationSensorInfo = {
            "entity_id": bound.entity_id,
            "name": friendly_entity_name(hass, bound.entity_id),
            "metric": bound.metric,
            "scope": bound.scope,
            "scope_label": bound.scope_label,
            "raw_value": _opt_round1(sample.raw_value) if sample is not None else None,
            "calibrated_value": _opt_round1(sample.value) if sample is not None else None,
            "offset": cal.offset if cal is not None else None,
            "calibrated_at": cal_at,
            "calibration_due": is_calibration_due(cal_at, today=today),
            "age_days": calibration_age_days(cal_at, today=today),
            "is_unavailable": sample is None or not sample.is_available,
            "is_stale": bool(sample is not None and sample.is_stale),
            "unit": _TEMP_UNIT if bound.metric == "temp" else _RH_UNIT,
            "min_offset": min_off,
            "max_offset": max_off,
        }
        if (fault := fault_by_key.get((bound.metric, bound.entity_id.lower()))) is not None:
            info["is_implausible"] = True
            info["plausibility_reason_label"] = act_labels.get(
                f"plausibility_{fault.kind}",
                act_labels.get("state_implausible", fault.kind),
            )
        if bound.is_shared_lung_room and bound.shared_tents:
            info["shared_tents"] = list(bound.shared_tents)
        infos.append(info)
    return infos
