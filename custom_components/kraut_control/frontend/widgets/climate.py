"""Climate target-band and photoperiod shading widget payload builder."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, time, timedelta
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...coercion import ensure_utc, opt_str, safe_int, strict_finite_float
from ...const import (
    CONF_ROOM_NAME,
    DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_RH_PCT,
    DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
    DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
    DEFAULT_STRATIFICATION_RH_DELTA_PCT,
    DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
)
from ...engine import (
    ControllerConfig,
    EffectivePhaseTargets,
    SensorPlacement,
    SensorSample,
    ZoneEnvironment,
    fuse_sensor_samples,
    time_to_minutes,
)
from ...entity_state import is_present_but_unavailable
from ...i18n import t_or, t_section
from ...identifiers import entity_unique_id, entry_display_name, friendly_entity_name
from ...lung_room_siblings import lung_room_key
from ...models import KrautControlConfigEntry, KrautControlRuntimeData
from ..schemas import (
    ClimateProbeInfo,
    ClimateProbeMetric,
    ClimateRoomDiagnostics,
    ClimateStratificationInfo,
    ClimateTargetsBandConfig,
    ClimateTargetsLive,
    ClimateTargetsPayload,
    ClimateTargetsPhotoperiod,
    ClimateTargetsScope,
    ClimateTargetsUnavailable,
    LightCycleMode,
    LungRoomMoistureDeltaItem,
    NumberBand,
    SensorPlacementKind,
)
from .common import (
    WidgetContext,
    _build_entry_entity_map,
    read_tent_climate_probes,
    resolve_widget_context,
)

if TYPE_CHECKING:
    from ...coordinator import KrautControlCoordinator

_DEFAULT_LOOKBACK_DAYS: Final = 8
_HOURS_PER_DAY: Final = 24.0
_SNAPSHOT_DELTA_EPS: Final = 1e-3


def _round_clean(value: float, ndigits: int) -> float:
    """Round a finite float to ``ndigits`` decimals and normalize ``-0.0`` to ``0.0``."""
    rounded = round(value, ndigits)
    return 0.0 if rounded == 0.0 else rounded


def _round_finite_opt(value: object, ndigits: int) -> float | None:
    """Round a finite number without ``-0.0``, or return ``None`` when non-finite."""
    num = strict_finite_float(value)
    return _round_clean(num, ndigits) if num is not None else None


def _round_finite_band(low: object, high: object, *, ndigits: int) -> NumberBand | None:
    """Return a finite, ordered ``(low, high)`` band or ``None`` if either bound is invalid."""
    lo = strict_finite_float(low)
    hi = strict_finite_float(high)
    if lo is None or hi is None:
        return None
    if lo > hi:
        lo, hi = hi, lo
    return _round_clean(lo, ndigits), _round_clean(hi, ndigits)


def _finite_diff_round(a: object, b: object, ndigits: int) -> float | None:
    """Return ``round(a - b, ndigits)`` without ``-0.0``, or ``None`` on invalid/overflow."""
    fa = strict_finite_float(a)
    fb = strict_finite_float(b)
    if fa is None or fb is None:
        return None
    return _round_finite_opt(fa - fb, ndigits)


def _resolve_hard_max_rh(*candidates: object, fallback: float) -> float:
    """Return the first finite RH ceiling in ``candidates`` clamped to ``[0, 100]``."""
    for raw in candidates:
        val = strict_finite_float(raw)
        if val is not None:
            return _round_clean(min(MAX_VALID_RH_PCT, max(0.0, val)), 1)
    return fallback


def _resolve_photoperiod_mode_and_hours(
    *,
    raw_effective_hours_on: object,
    lock_light_off: bool,
) -> tuple[LightCycleMode, float]:
    """Resolve consistent photoperiod mode and bounded ``effective_hours_on`` in ``[0, 24]``."""
    # Non-finite effective_hours_on fails closed to 0.0 (continuous_dark), matching photoperiod.py.
    safe_hours_on = strict_finite_float(raw_effective_hours_on)
    if lock_light_off or safe_hours_on is None or safe_hours_on <= 0.0:
        return "continuous_dark", 0.0
    if safe_hours_on >= _HOURS_PER_DAY:
        return "continuous_light", _HOURS_PER_DAY
    return "normal", safe_hours_on


def _compute_dark_intervals_utc(
    *,
    now_utc: datetime,
    local_dt: datetime,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool,
    lookback_days: int = _DEFAULT_LOOKBACK_DAYS,
) -> list[tuple[str, str]]:
    """Compute DST-exact UTC ``(start, end)`` dark-period intervals for the lookback window."""
    safe_now_utc = ensure_utc(now_utc)
    days = safe_int(lookback_days, _DEFAULT_LOOKBACK_DAYS)
    if days <= 0:
        return []
    window_start = safe_now_utc - timedelta(days=days)
    mode, bounded_hours_on = _resolve_photoperiod_mode_and_hours(
        raw_effective_hours_on=hours_on,
        lock_light_off=lock_light_off,
    )
    if mode == "continuous_dark":
        return [(window_start.isoformat(), safe_now_utc.isoformat())]
    if mode == "continuous_light":
        return []

    tz = (
        local_dt.tzinfo if local_dt.tzinfo is not None and local_dt.utcoffset() is not None else UTC
    )
    base_date = local_dt.date()
    # Anchor with PEP-495 fold=0 and stripped tzinfo, matching engine/photoperiod.py.
    clean_on_time = lights_on_time.replace(tzinfo=None, fold=0)
    intervals: list[tuple[str, str]] = []
    # Pad by 1 day on each end to catch dark spans crossing local/UTC midnight boundaries.
    for day_offset in range(-days - 1, 2):
        day = base_date + timedelta(days=day_offset)
        on_utc = datetime.combine(day, clean_on_time, tzinfo=tz).astimezone(UTC)
        off_utc = on_utc + timedelta(hours=bounded_hours_on)
        next_on_utc = datetime.combine(
            day + timedelta(days=1), clean_on_time, tzinfo=tz
        ).astimezone(UTC)
        # On a 23h spring-forward DST day, elapsed hours_on can meet or pass next lights-on.
        if next_on_utc <= off_utc:
            continue
        clipped_start = max(off_utc, window_start)
        clipped_end = min(next_on_utc, safe_now_utc)
        if clipped_end > clipped_start:
            intervals.append((clipped_start.isoformat(), clipped_end.isoformat()))
    return intervals


def _resolve_vertical_tier_values(
    samples: Sequence[SensorSample],
    *,
    min_valid: float,
    max_valid: float,
) -> tuple[float | None, float | None]:
    """Return average ``(top_value, bottom_value)`` across valid vertical probe tiers."""
    by_tier: dict[SensorPlacement, list[float]] = {}
    for sample in samples:
        val = strict_finite_float(sample.value)
        if (
            sample.placement is SensorPlacement.MONITOR_ONLY
            or not sample.is_available
            or sample.is_stale
            or val is None
            or not (min_valid <= val <= max_valid)
        ):
            continue
        by_tier.setdefault(sample.placement, []).append(val)
    upper = by_tier.get(SensorPlacement.UPPER)
    canopy = by_tier.get(SensorPlacement.CANOPY)
    lower = by_tier.get(SensorPlacement.LOWER)
    if upper and lower:
        top_vals, bottom_vals = upper, lower
    elif upper and canopy:
        top_vals, bottom_vals = upper, canopy
    elif canopy and lower:
        top_vals, bottom_vals = canopy, lower
    else:
        return None, None
    return (
        _round_finite_opt(sum(top_vals) / len(top_vals), 3),
        _round_finite_opt(sum(bottom_vals) / len(bottom_vals), 3),
    )


def _resolve_channel_stratification(
    samples: Sequence[SensorSample],
    *,
    snapshot_delta: float | None,
    min_valid: float,
    max_valid: float,
    max_outlier_deviation: float,
    cross_placement_max_outlier_deviation: float | None = None,
) -> tuple[float | None, float | None, float | None]:
    """Return ``(delta, top_val, bottom_val)``, reusing snapshot delta when live probes match."""
    top_val, bottom_val = _resolve_vertical_tier_values(
        samples, min_valid=min_valid, max_valid=max_valid
    )
    if top_val is None or bottom_val is None:
        return None, None, None
    live_delta = _finite_diff_round(top_val, bottom_val, 3)
    if live_delta is None:
        return None, None, None
    safe_snapshot = strict_finite_float(snapshot_delta)
    if safe_snapshot is not None and abs(live_delta - safe_snapshot) <= _SNAPSHOT_DELTA_EPS:
        return (0.0 if safe_snapshot == 0.0 else safe_snapshot), top_val, bottom_val
    res = fuse_sensor_samples(
        samples,
        min_valid=min_valid,
        max_valid=max_valid,
        max_outlier_deviation=max_outlier_deviation,
        cross_placement_max_outlier_deviation=cross_placement_max_outlier_deviation,
    )
    return res.stratification_delta, res.top_value, res.bottom_value


def _build_stratification_info(
    *,
    temp_samples: Sequence[SensorSample],
    rh_samples: Sequence[SensorSample],
    growbox_env: ZoneEnvironment | None,
) -> ClimateStratificationInfo | None:
    """Compute live top-vs-bottom stratification readout for temp and RH channels."""
    t_delta, t_top, t_bottom = _resolve_channel_stratification(
        temp_samples,
        snapshot_delta=(
            growbox_env.stratification_temp_delta_c if growbox_env is not None else None
        ),
        min_valid=MIN_VALID_TEMP_C,
        max_valid=MAX_VALID_TEMP_C,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
        cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C,
    )
    rh_delta, rh_top, rh_bottom = _resolve_channel_stratification(
        rh_samples,
        snapshot_delta=(
            growbox_env.stratification_rh_delta_pct if growbox_env is not None else None
        ),
        min_valid=MIN_VALID_RH_PCT,
        max_valid=MAX_VALID_RH_PCT,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
        cross_placement_max_outlier_deviation=DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_RH_PCT,
    )
    if t_delta is None and rh_delta is None:
        return None
    is_stratified = (
        t_delta is not None and abs(t_delta) > DEFAULT_STRATIFICATION_TEMP_DELTA_C
    ) or (rh_delta is not None and abs(rh_delta) > DEFAULT_STRATIFICATION_RH_DELTA_PCT)
    return {
        "temp_delta_c": _round_finite_opt(t_delta, 1),
        "rh_delta_pct": _round_finite_opt(rh_delta, 1),
        "temp_top_c": _round_finite_opt(t_top, 1),
        "temp_bottom_c": _round_finite_opt(t_bottom, 1),
        "rh_top_pct": _round_finite_opt(rh_top, 1),
        "rh_bottom_pct": _round_finite_opt(rh_bottom, 1),
        "is_stratified": is_stratified,
    }


def _build_probes_and_stratification(
    hass: HomeAssistant,
    *,
    entry_data: Mapping[str, object],
    entry_options: Mapping[str, object],
    now_utc: datetime,
    lang: str,
    growbox_env: ZoneEnvironment | None = None,
) -> tuple[list[ClimateProbeInfo], ClimateStratificationInfo | None]:
    """Collect configured temp/RH probe metadata and live vertical stratification."""
    temp_samples, rh_samples = read_tent_climate_probes(
        hass,
        entry_data=entry_data,
        entry_options=entry_options,
        now_utc=ensure_utc(now_utc),
    )

    probes: list[ClimateProbeInfo] = []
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
            probes.append(
                {
                    "entity_id": sensor_id,
                    "name": friendly_entity_name(hass, sensor_id),
                    "metric": metric,
                    "placement": p_val,
                    "placement_label": t_or(lang, f"sensor_placements.{p_val}", p_val),
                    "is_control": sample.placement is not SensorPlacement.MONITOR_ONLY,
                    "value": (
                        _round_finite_opt(sample.value, 1)
                        if sample.is_available and not sample.is_stale
                        else None
                    ),
                    "unavailable": not sample.is_available,
                    "stale": sample.is_stale,
                }
            )

    strat = _build_stratification_info(
        temp_samples=temp_samples,
        rh_samples=rh_samples,
        growbox_env=growbox_env,
    )
    return probes, strat


def _ready_lung_room_entry(
    entry: KrautControlConfigEntry,
) -> tuple[KrautControlCoordinator, ConfigSubentry] | None:
    """Return ``(coordinator, lung_room_subentry)`` for a live, non-unloading growbox."""
    runtime: object = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData):
        return None
    coord = runtime.coordinator
    if coord.is_unloading or (lung_sub := coord.lung_room_subentry) is None:
        return None
    return coord, lung_sub


def resolve_default_lung_room_entry(
    loaded: Sequence[KrautControlConfigEntry],
) -> KrautControlConfigEntry | None:
    """Return the first loaded growbox with a Lung Room, preferring active control."""
    lung_entries: list[tuple[KrautControlConfigEntry, KrautControlCoordinator]] = []
    for item in loaded:
        ready = _ready_lung_room_entry(item)
        if ready is not None:
            lung_entries.append((item, ready[0]))
    if not lung_entries:
        return None
    for item, coord in lung_entries:
        if coord.stored_state.operating_mode.is_active_control:
            return item
    return lung_entries[0][0]


def _build_zone_live_metrics(
    *,
    env: ZoneEnvironment | None,
    vpd_kpa: float | None,
    unavailable: ClimateTargetsUnavailable,
) -> ClimateTargetsLive:
    """Round finite live climate readings while masking unavailable entities to ``None``."""
    return {
        "vpd_kpa": None if unavailable.get("vpd") else _round_finite_opt(vpd_kpa, 2),
        "temp_c": (
            None
            if unavailable.get("temp") or env is None
            else _round_finite_opt(env.temperature_c, 1)
        ),
        "rh_pct": (
            None
            if unavailable.get("rh") or env is None
            else _round_finite_opt(env.relative_humidity_pct, 1)
        ),
    }


def _collect_lung_room_moisture_deltas(
    ctx: WidgetContext,
    *,
    target_room_key: str,
) -> list[LungRoomMoistureDeltaItem]:
    """Collect per-tent absolute-humidity deltas for every growbox sharing ``target_room_key``."""
    hass = ctx.hass
    primary_entry_id = ctx.entry.entry_id
    moisture_deltas: list[LungRoomMoistureDeltaItem] = []
    for member_entry in ctx.loaded_entries:
        ready = _ready_lung_room_entry(member_entry)
        if ready is None:
            continue
        member_coord, member_sub = ready
        member_key = opt_str(member_coord.room_key) or lung_room_key(member_sub)
        if member_key != target_room_key:
            continue
        member_map = (
            ctx.entity_map
            if member_entry.entry_id == primary_entry_id
            else _build_entry_entity_map(ctx.entity_reg, member_entry.entry_id)
        )
        delta_eid = member_map.get(
            entity_unique_id(
                member_entry.entry_id,
                "lung_room_moisture_delta",
                subentry_id=member_sub.subentry_id,
            )
        )
        delta_val: float | None = None
        if (
            (member_data := member_coord.data) is not None
            and (member_grow_m := member_data.result.growbox_metrics) is not None
            and (member_lung_m := member_data.result.lung_room_metrics) is not None
            and not is_present_but_unavailable(hass, delta_eid)
        ):
            delta_val = _finite_diff_round(
                member_grow_m.absolute_humidity_g_m3,
                member_lung_m.absolute_humidity_g_m3,
                1,
            )
        moisture_deltas.append(
            {
                "growbox": entry_display_name(member_entry),
                "delta_g_m3": delta_val,
                "entity_id": delta_eid,
            }
        )
    return moisture_deltas


def _build_lung_room_climate_targets(
    ctx: WidgetContext,
    *,
    now_utc: datetime,
) -> ClimateTargetsPayload:
    """Build Lung Room target bands, live metrics, and per-tent moisture diagnostics."""
    hass = ctx.hass
    entry = ctx.entry
    coord = ctx.coordinator
    resolved_lang = ctx.language
    safe_now_utc = ensure_utc(now_utc)
    if coord.is_unloading or (lung_sub := coord.lung_room_subentry) is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": t_section(resolved_lang, "dashboard")["strategy_no_lung_rooms"],
        }

    psid = lung_sub.subentry_id
    room_name = opt_str(lung_sub.data.get(CONF_ROOM_NAME)) or opt_str(lung_sub.title) or psid
    target_room_key = opt_str(coord.room_key) or lung_room_key(lung_sub)

    vpd_eid = ctx.entity_id("lung_room_vpd", subentry_id=psid)
    temp_eid = ctx.entity_id("lung_room_temperature", subentry_id=psid)
    rh_eid = ctx.entity_id("lung_room_humidity", subentry_id=psid)
    status_eid = ctx.entity_id("lung_room_status", subentry_id=psid)
    dew_point_eid = ctx.entity_id("lung_room_dew_point", subentry_id=psid)
    abs_hum_eid = ctx.entity_id("lung_room_absolute_humidity", subentry_id=psid)

    unavailable: ClimateTargetsUnavailable = {
        "vpd": is_present_but_unavailable(hass, vpd_eid),
        "temp": is_present_but_unavailable(hass, temp_eid),
        "rh": is_present_but_unavailable(hass, rh_eid),
    }

    data = coord.data
    if data is not None:
        lung_env = data.snapshot.lung_room
        lung_m = data.result.lung_room_metrics
        cfg = data.snapshot.config
        arb_max_rh: float | None = (
            data.room_arbitration.effective_max_room_rh_pct
            if data.room_arbitration is not None
            else None
        )
    else:
        lung_env = None
        lung_m = None
        cfg = coord.controller_config()
        arb_max_rh = None

    live = _build_zone_live_metrics(
        env=lung_env,
        vpd_kpa=lung_m.air_vpd_kpa if lung_m is not None else None,
        unavailable=unavailable,
    )
    temp_band = _round_finite_band(
        cfg.lung_room_min_temp_c,
        cfg.lung_room_max_temp_c,
        ndigits=1,
    )
    hard_max_rh = _resolve_hard_max_rh(
        arb_max_rh,
        cfg.lung_room_max_rh_pct,
        fallback=DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    )

    room_diagnostics: ClimateRoomDiagnostics = {
        "dew_point_c": (
            _round_finite_opt(lung_m.dew_point_c, 1)
            if (lung_m is not None and not is_present_but_unavailable(hass, dew_point_eid))
            else None
        ),
        "dew_point_entity_id": dew_point_eid,
        "abs_humidity_g_m3": (
            _round_finite_opt(lung_m.absolute_humidity_g_m3, 1)
            if (lung_m is not None and not is_present_but_unavailable(hass, abs_hum_eid))
            else None
        ),
        "abs_humidity_entity_id": abs_hum_eid,
        "moisture_deltas": _collect_lung_room_moisture_deltas(ctx, target_room_key=target_room_key),
    }

    return {
        "found": True,
        "scope": "lung_room",
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "room_name": room_name,
        "language": resolved_lang,
        "entities": {
            "vpd": vpd_eid,
            "temp": temp_eid,
            "rh": rh_eid,
            "status": status_eid,
            "phase": None,
        },
        "live": live,
        "unavailable": unavailable,
        "targets": {
            "vpd_kpa": None,
            "day_temp_c": temp_band,
            "night_temp_c": temp_band,
            "rh_pct": None,
            "hard_max_rh_pct": hard_max_rh,
            "akf_cap_active": False,
        },
        "dark_intervals": [],
        "room_diagnostics": room_diagnostics,
        "server_now_utc": safe_now_utc.isoformat(),
    }


def _build_growbox_targets_band_config(
    targets: EffectivePhaseTargets,
) -> ClimateTargetsBandConfig:
    """Build finite target bands and hard RH ceiling for a growbox."""
    vpd_band = (
        _round_finite_band(
            targets.target_leaf_vpd_kpa.low,
            targets.target_leaf_vpd_kpa.high,
            ndigits=2,
        )
        if targets.target_leaf_vpd_kpa is not None
        else None
    )
    day_temp_band = (
        _round_finite_band(targets.day_temp_c.low, targets.day_temp_c.high, ndigits=1)
        if targets.control_temperature
        else None
    )
    night_temp_band = (
        _round_finite_band(targets.night_temp_c.low, targets.night_temp_c.high, ndigits=1)
        if targets.control_temperature
        else None
    )
    rh_band = (
        _round_finite_band(targets.target_rh_pct.low, targets.target_rh_pct.high, ndigits=1)
        if targets.control_rh
        else None
    )
    return {
        "vpd_kpa": vpd_band,
        "day_temp_c": day_temp_band,
        "night_temp_c": night_temp_band,
        "rh_pct": rh_band,
        "hard_max_rh_pct": _resolve_hard_max_rh(
            targets.effective_max_rh_pct,
            fallback=MAX_VALID_RH_PCT,
        ),
        "akf_cap_active": bool(targets.akf_rh_cap_active),
    }


def _build_photoperiod_shading(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
    cfg: ControllerConfig,
    targets: EffectivePhaseTargets,
) -> tuple[ClimateTargetsPhotoperiod, list[tuple[str, str]]]:
    """Build consistent photoperiod geometry and DST-exact UTC dark-period intervals."""
    resolved_photo = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=cfg,
        targets=targets,
    )
    photo_win = resolved_photo.window
    effective_on = resolved_photo.effective_lights_on_time
    # Derive mode, hours_on, and dark_intervals from the same effective_hours_on value.
    mode, bounded_hours_on = _resolve_photoperiod_mode_and_hours(
        raw_effective_hours_on=resolved_photo.effective_hours_on,
        lock_light_off=targets.lock_light_off,
    )
    is_lights_on = (
        False
        if mode == "continuous_dark"
        else True
        if mode == "continuous_light"
        else bool(photo_win.is_lights_on)
    )
    dark_intervals = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=local_dt,
        lights_on_time=effective_on,
        hours_on=bounded_hours_on,
        lock_light_off=targets.lock_light_off,
    )
    utc_offset = local_dt.utcoffset()
    tz_offset_minutes = int(utc_offset.total_seconds() // 60) if utc_offset is not None else 0
    photoperiod: ClimateTargetsPhotoperiod = {
        "mode": mode,
        "is_lights_on": is_lights_on,
        "lights_on_minutes": _round_clean(time_to_minutes(effective_on), 2),
        "hours_on": _round_clean(bounded_hours_on, 2),
        "tz_offset_minutes": tz_offset_minutes,
    }
    return photoperiod, dark_intervals


def _build_growbox_climate_targets(
    ctx: WidgetContext,
    *,
    now_utc: datetime,
) -> ClimateTargetsPayload:
    """Build growbox target bands, live metrics, photoperiod shading, and probe metadata."""
    hass = ctx.hass
    entry = ctx.entry
    coord = ctx.coordinator
    resolved_lang = ctx.language
    safe_now_utc = ensure_utc(now_utc)
    local_dt = dt_util.as_local(safe_now_utc)
    targets = coord.effective_targets()
    cfg = coord.controller_config()

    photoperiod, dark_intervals = _build_photoperiod_shading(
        coord,
        now_utc=safe_now_utc,
        local_dt=local_dt,
        cfg=cfg,
        targets=targets,
    )

    phase_val = coord.stored_state.active_phase.value
    phase_label = t_or(resolved_lang, f"phases.{phase_val}", phase_val)

    vpd_eid = ctx.entity_id("leaf_vpd")
    temp_eid = ctx.entity_id("canopy_temperature")
    rh_eid = ctx.entity_id("canopy_humidity")
    unavailable: ClimateTargetsUnavailable = {
        "vpd": is_present_but_unavailable(hass, vpd_eid),
        "temp": is_present_but_unavailable(hass, temp_eid),
        "rh": is_present_but_unavailable(hass, rh_eid),
    }

    data = coord.data
    if data is not None:
        gb: ZoneEnvironment | None = data.snapshot.growbox
        metrics = data.result.growbox_metrics
    else:
        gb = None
        metrics = None

    live = _build_zone_live_metrics(
        env=gb,
        vpd_kpa=metrics.leaf_vpd_kpa if metrics is not None else None,
        unavailable=unavailable,
    )

    probes, stratification = _build_probes_and_stratification(
        hass,
        entry_data=entry.data,
        entry_options=entry.options,
        now_utc=safe_now_utc,
        lang=resolved_lang,
        growbox_env=gb,
    )

    payload: ClimateTargetsPayload = {
        "found": True,
        "scope": "growbox",
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "language": resolved_lang,
        "phase": phase_val,
        "phase_label": phase_label,
        "entities": {
            "vpd": vpd_eid,
            "temp": temp_eid,
            "rh": rh_eid,
            "status": ctx.entity_id("status"),
            "phase": ctx.entity_id("growth_phase"),
        },
        "live": live,
        "unavailable": unavailable,
        "targets": _build_growbox_targets_band_config(targets),
        "photoperiod": photoperiod,
        "dark_intervals": dark_intervals,
        "server_now_utc": safe_now_utc.isoformat(),
    }
    if probes:
        payload["probes"] = probes
    if stratification is not None:
        payload["stratification"] = stratification
    return payload


def _normalize_scope(raw_scope: object) -> ClimateTargetsScope:
    """Normalize widget scope string to ``'lung_room'`` or ``'growbox'``."""
    cleaned = opt_str(raw_scope)
    if cleaned is not None and cleaned.lower().replace("-", "_") == "lung_room":
        return "lung_room"
    return "growbox"


def build_climate_targets_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    scope: str = "growbox",
) -> ClimateTargetsPayload:
    """Build target bands, entity IDs, and photoperiod shading for ``climate-chart-card``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
        }

    now_utc = ensure_utc(dt_util.utcnow())
    if _normalize_scope(scope) == "lung_room":
        if (
            ctx.coordinator.lung_room_subentry is None
            and opt_str(growbox) is None
            and opt_str(entity_id) is None
            and (fallback_entry := resolve_default_lung_room_entry(ctx.loaded_entries)) is not None
        ):
            ctx = WidgetContext(
                hass=ctx.hass,
                language=ctx.language,
                entry=fallback_entry,
                coordinator=fallback_entry.runtime_data.coordinator,
                growbox=entry_display_name(fallback_entry),
                loaded_entries=ctx.loaded_entries,
                entity_reg=ctx.entity_reg,
                entity_map=_build_entry_entity_map(ctx.entity_reg, fallback_entry.entry_id),
            )
        return _build_lung_room_climate_targets(ctx, now_utc=now_utc)

    return _build_growbox_climate_targets(ctx, now_utc=now_utc)
