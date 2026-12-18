"""Configuration assembly, option clamping, and exclusion mutations for KrautControl."""

from __future__ import annotations

import math
from collections.abc import Mapping
from datetime import datetime, time, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_GENETICS_TYPE,
    CONF_LIGHTS_ON_TIME,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_TARGET_LIGHT_INTENSITY_PCT,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MAX_CIRCULATION_PCT,
    DEFAULT_MAX_EXHAUST_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_CIRCULATION_PCT,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_MIN_ODOR_EXHAUST_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    DOMAIN,
    OPT_AUTO_TENDING_ENABLED,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_INSPECTION_DIM_ENABLED,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MAX_LIGHT_INTENSITY_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_SUNRISE_RAMP_MINUTES,
    OPT_VPD_OFFSET_KPA,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from ..engine import (
    ControllerConfig,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    LightIntensityMode,
    PhaseProfile,
    RangeBand,
    VentilationRecoveryType,
    get_phase_profile,
    resolve_effective_targets,
)
from ..identifiers import config_entry_unique_id, strip_actuator_role_prefix
from ..logbook import async_fire_activity_event, resolve_device_and_status_entity
from ..store import StoredGrowboxState
from ..telemetry import safe_enum as _safe_enum
from ..telemetry import safe_float as _safe_float

if TYPE_CHECKING:
    from . import KrautControlCoordinator


def sanitize_duration_minutes(
    value: float,
    *,
    minimum: float = 1.0,
    maximum: float = 525_600.0,
) -> float:
    """Return a finite clamped minute duration safe for ``timedelta(minutes=...)``."""
    # Reject bool (subclass of int) and non-finite inputs; 525_600 min (~1 yr) caps timedelta.
    if isinstance(value, bool) or not math.isfinite(value):
        return minimum
    return min(maximum, max(minimum, float(value)))


def _ordered_band(raw_low: Any, raw_high: Any, fallback: RangeBand) -> RangeBand:
    low = float(raw_low) if raw_low is not None else fallback.low
    high = float(raw_high) if raw_high is not None else fallback.high
    if not math.isfinite(low):
        low = fallback.low
    if not math.isfinite(high):
        high = fallback.high
    return RangeBand(min(low, high), max(low, high))


def parse_time_value(raw: Any, *, default_str: str) -> time:
    """Parse an HH:MM[:SS] string into ``time`` with a safe fallback."""
    if isinstance(raw, str) and raw:
        parsed = dt_util.parse_time(raw)
        if parsed is not None:
            return parsed
    fallback = dt_util.parse_time(default_str)
    return fallback if fallback is not None else time(6, 0)


def profile_from_recipe_subentry(subentry: ConfigSubentry) -> PhaseProfile:
    """Construct a pure ``PhaseProfile`` from a custom phase-recipe subentry."""
    d: Mapping[str, Any] = subentry.data
    base = get_phase_profile(
        _safe_enum(GrowthPhase, d.get(CONF_BASE_PHASE), GrowthPhase.EARLY_FLOWER)
    )
    rh_band = _ordered_band(
        d.get(CONF_TARGET_RH_LOW_PCT), d.get(CONF_TARGET_RH_HIGH_PCT), base.target_rh_pct
    )
    return PhaseProfile(
        phase=base.phase,
        photoperiod_hours_on=float(d.get(CONF_PHOTOPERIOD_HOURS_ON, base.photoperiod_hours_on)),
        day_temp_c=_ordered_band(
            d.get(CONF_DAY_TEMP_LOW_C), d.get(CONF_DAY_TEMP_HIGH_C), base.day_temp_c
        ),
        night_temp_c=_ordered_band(
            d.get(CONF_NIGHT_TEMP_LOW_C), d.get(CONF_NIGHT_TEMP_HIGH_C), base.night_temp_c
        ),
        target_rh_pct=rh_band,
        # Keep >=4 %RH headroom above custom target so P1 mold guard does not fight the recipe.
        hard_max_rh_pct=max(rh_band.high + 4.0, base.hard_max_rh_pct),
        # Default band is explicit because base.target_leaf_vpd_kpa is None for CURING.
        target_leaf_vpd_kpa=_ordered_band(
            d.get(CONF_TARGET_VPD_LOW_KPA),
            d.get(CONF_TARGET_VPD_HIGH_KPA),
            RangeBand(1.0, 1.4),
        ),
        target_dli_mol_m2_d=base.target_dli_mol_m2_d,
        min_dew_point_spread_c=base.min_dew_point_spread_c,
        lock_light_off=base.lock_light_off,
        dark_period_light_leak_guard=base.dark_period_light_leak_guard,
        allow_circulation_humidity_boost=base.allow_circulation_humidity_boost,
        enforce_odor_negative_pressure=base.enforce_odor_negative_pressure,
        default_light_intensity_pct=float(
            d.get(CONF_TARGET_LIGHT_INTENSITY_PCT, base.default_light_intensity_pct)
        ),
    )


def _lung_float(lung_sub: ConfigSubentry | None, key: str, default: float) -> float:
    return (
        _safe_float(lung_sub.data.get(key, default), default) if lung_sub is not None else default
    )


def _lung_bool(lung_sub: ConfigSubentry | None, key: str, default: bool = False) -> bool:
    return bool(lung_sub.data.get(key, default)) if lung_sub is not None else default


def build_controller_config(
    entry: ConfigEntry[Any],
    lung_sub: ConfigSubentry | None,
    *,
    room_has_heater: bool,
) -> ControllerConfig:
    """Assemble immutable ``ControllerConfig`` from config entry data, options, and lung room."""
    data = entry.data
    opts = entry.options
    raw_nominal = opts.get(CONF_NOMINAL_PPFD_UMOL)
    nominal_ppfd = (
        float(raw_nominal)
        if isinstance(raw_nominal, (int, float))
        and not isinstance(raw_nominal, bool)
        and float(raw_nominal) > 0.0
        else None
    )
    return ControllerConfig(
        lights_on_time=parse_time_value(
            data.get(CONF_LIGHTS_ON_TIME),
            default_str=DEFAULT_LIGHTS_ON_TIME,
        ),
        sunrise_ramp_minutes=float(
            opts.get(OPT_SUNRISE_RAMP_MINUTES, DEFAULT_SUNRISE_RAMP_MINUTES)
        ),
        # Single ramp duration option intentionally drives both sunrise and sunset ramps.
        sunset_ramp_minutes=float(opts.get(OPT_SUNRISE_RAMP_MINUTES, DEFAULT_SUNRISE_RAMP_MINUTES)),
        min_dim_percent=float(opts.get(CONF_MIN_DIM_PERCENT, DEFAULT_MIN_DIM_PERCENT)),
        max_light_intensity_pct=float(
            opts.get(OPT_MAX_LIGHT_INTENSITY_PCT, DEFAULT_MAX_LIGHT_INTENSITY_PCT)
        ),
        light_intensity_mode=_safe_enum(
            LightIntensityMode,
            opts.get(OPT_LIGHT_INTENSITY_MODE),
            LightIntensityMode.MANUAL_PERCENT,
        ),
        nominal_ppfd_umol=nominal_ppfd,
        min_exhaust_pct=float(opts.get(OPT_MIN_EXHAUST_PCT, DEFAULT_MIN_ODOR_EXHAUST_PCT)),
        max_exhaust_pct=float(opts.get(OPT_MAX_EXHAUST_PCT, DEFAULT_MAX_EXHAUST_PCT)),
        carbon_filter_installed=bool(
            data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
        ),
        min_circulation_pct=float(opts.get(OPT_MIN_CIRCULATION_PCT, DEFAULT_MIN_CIRCULATION_PCT)),
        max_circulation_pct=float(opts.get(OPT_MAX_CIRCULATION_PCT, DEFAULT_MAX_CIRCULATION_PCT)),
        quiet_hours_enabled=bool(opts.get(CONF_QUIET_HOURS_ENABLED, False)),
        quiet_hours_start=parse_time_value(
            opts.get(CONF_QUIET_HOURS_START),
            default_str=DEFAULT_QUIET_HOURS_START,
        ),
        quiet_hours_end=parse_time_value(
            opts.get(CONF_QUIET_HOURS_END),
            default_str=DEFAULT_QUIET_HOURS_END,
        ),
        quiet_max_fan_pct=float(opts.get(CONF_QUIET_MAX_FAN_PCT, DEFAULT_QUIET_MAX_FAN_PCT)),
        quiet_max_circulation_pct=float(
            opts.get(CONF_QUIET_MAX_CIRCULATION_PCT, DEFAULT_QUIET_MAX_CIRCULATION_PCT)
        ),
        lung_room_max_rh_pct=_lung_float(
            lung_sub, CONF_MAX_ROOM_RH_PCT, DEFAULT_LUNG_ROOM_MAX_RH_PCT
        ),
        lung_room_min_temp_c=_lung_float(
            lung_sub, CONF_MIN_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MIN_TEMP_C
        ),
        lung_room_max_temp_c=_lung_float(
            lung_sub, CONF_MAX_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MAX_TEMP_C
        ),
        min_room_ventilation_pct=_lung_float(
            lung_sub, CONF_MIN_ROOM_VENTILATION_PCT, DEFAULT_MIN_ROOM_VENTILATION_PCT
        ),
        max_room_ventilation_pct=_lung_float(
            lung_sub, CONF_MAX_ROOM_VENTILATION_PCT, DEFAULT_MAX_ROOM_VENTILATION_PCT
        ),
        lung_room_ventilation_recovery_type=_safe_enum(
            VentilationRecoveryType,
            lung_sub.data.get(CONF_VENTILATION_RECOVERY_TYPE) if lung_sub is not None else None,
            VentilationRecoveryType.NONE,
        ),
        lung_room_has_heater=room_has_heater,
        lung_room_quiet_hours_enabled=_lung_bool(lung_sub, CONF_LUNG_ROOM_QUIET_HOURS_ENABLED),
        lung_room_quiet_hours_start=parse_time_value(
            lung_sub.data.get(CONF_LUNG_ROOM_QUIET_HOURS_START) if lung_sub is not None else None,
            default_str=DEFAULT_QUIET_HOURS_START,
        ),
        lung_room_quiet_hours_end=parse_time_value(
            lung_sub.data.get(CONF_LUNG_ROOM_QUIET_HOURS_END) if lung_sub is not None else None,
            default_str=DEFAULT_QUIET_HOURS_END,
        ),
        lung_room_quiet_max_ventilation_pct=_lung_float(
            lung_sub,
            CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
            DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        ),
        lung_room_quiet_pause_appliances=_lung_bool(
            lung_sub, CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES
        ),
        window_open_delay_seconds=_lung_float(
            lung_sub, CONF_WINDOW_OPEN_DELAY_SECONDS, DEFAULT_WINDOW_OPEN_DELAY_SECONDS
        ),
        auto_tending_enabled=bool(opts.get(OPT_AUTO_TENDING_ENABLED, False)),
        tent_door_open_delay_seconds=float(
            opts.get(CONF_TENT_DOOR_OPEN_DELAY_SECONDS, DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS)
        ),
        inspection_dim_enabled=bool(opts.get(OPT_INSPECTION_DIM_ENABLED, True)),
    )


def build_effective_targets(
    entry: ConfigEntry[Any],
    stored_state: StoredGrowboxState,
    custom_recipe_subentries: Mapping[str, ConfigSubentry],
) -> EffectivePhaseTargets:
    """Resolve effective phase targets incorporating custom recipes and user fine offsets."""
    data = entry.data
    opts = entry.options
    genetics = _safe_enum(
        GeneticsType,
        data.get(CONF_GENETICS_TYPE),
        GeneticsType.PHOTOPERIOD,
    )

    phase_or_profile: GrowthPhase | PhaseProfile = stored_state.active_phase
    hours_override: float | None = None
    recipe_id = stored_state.custom_recipe_subentry_id
    if recipe_id is not None and (sub := custom_recipe_subentries.get(recipe_id)):
        phase_or_profile = profile_from_recipe_subentry(sub)
        # Pass recipe hours as explicit override so it wins over autoflower_hours_on.
        if CONF_PHOTOPERIOD_HOURS_ON in sub.data:
            hours_override = float(sub.data[CONF_PHOTOPERIOD_HOURS_ON])

    return resolve_effective_targets(
        phase_or_profile,
        genetics=genetics,
        autoflower_hours_on=_safe_float(
            opts.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON
        ),
        hours_on_override=hours_override,
        carbon_filter_installed=bool(
            data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
        ),
        propagation_dome_used=bool(opts.get(CONF_PROPAGATION_DOME_USED, False)),
        day_temp_offset_c=_safe_float(opts.get(OPT_DAY_TEMP_OFFSET_C, 0.0), 0.0),
        night_temp_offset_c=_safe_float(opts.get(OPT_NIGHT_TEMP_OFFSET_C, 0.0), 0.0),
        vpd_offset_kpa=_safe_float(opts.get(OPT_VPD_OFFSET_KPA, 0.0), 0.0),
    )


def compute_clamped_option_update(
    options: Mapping[str, Any],
    key: str,
    value: Any,
) -> dict[str, Any]:
    """Return updated options dict keeping paired min/max fan sliders ordered."""
    new_opts = {**options, key: value}
    # (partner_key, partner_default, is_min, partner_min_floor): floors match
    # max_exhaust_speed (20%) and max_circulation_speed (10%) slider minimums in number.py.
    pair_rules: dict[str, tuple[str, float, bool, float]] = {
        OPT_MIN_EXHAUST_PCT: (OPT_MAX_EXHAUST_PCT, DEFAULT_MAX_EXHAUST_PCT, True, 20.0),
        OPT_MAX_EXHAUST_PCT: (OPT_MIN_EXHAUST_PCT, DEFAULT_MIN_ODOR_EXHAUST_PCT, False, 0.0),
        OPT_MIN_CIRCULATION_PCT: (
            OPT_MAX_CIRCULATION_PCT,
            DEFAULT_MAX_CIRCULATION_PCT,
            True,
            10.0,
        ),
        OPT_MAX_CIRCULATION_PCT: (
            OPT_MIN_CIRCULATION_PCT,
            DEFAULT_MIN_CIRCULATION_PCT,
            False,
            0.0,
        ),
    }
    rule = pair_rules.get(key)
    if rule is None:
        return new_opts
    other_key, other_default, is_min_key, min_upper_floor = rule
    val_f = float(value)
    other_f = float(new_opts.get(other_key, other_default))
    if is_min_key and val_f > other_f:
        new_opts[other_key] = max(min_upper_floor, val_f)
    elif not is_min_key and val_f < other_f:
        new_opts[other_key] = val_f
    return new_opts


def compute_clamped_lung_room_update(
    lung_data: Mapping[str, Any],
    key: str,
    value: float | bool,
) -> tuple[dict[str, Any], dict[str, float | bool]]:
    """Return updated lung-room data and changed keys keeping min/max pairs ordered."""
    if isinstance(value, bool):
        return {**lung_data, key: value}, {key: value}

    val_f = float(value)
    if not math.isfinite(val_f):
        return dict(lung_data), {}

    new_data: dict[str, Any] = {**lung_data, key: val_f}
    changed_keys: dict[str, float | bool] = {key: val_f}

    # Keep room temp within 12.0..32.0 C with >=0.5 C separation so min/max never collide.
    if key == CONF_MIN_ROOM_TEMP_C:
        val_f = round(min(31.5, max(12.0, val_f)), 1)
        new_data[key] = changed_keys[key] = val_f
        cur_max = float(new_data.get(CONF_MAX_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MAX_TEMP_C))
        if val_f >= cur_max:
            clamped = min(32.0, round(val_f + 0.5, 1))
            new_data[CONF_MAX_ROOM_TEMP_C] = changed_keys[CONF_MAX_ROOM_TEMP_C] = clamped
    elif key == CONF_MAX_ROOM_TEMP_C:
        val_f = round(min(32.0, max(12.5, val_f)), 1)
        new_data[key] = changed_keys[key] = val_f
        cur_min = float(new_data.get(CONF_MIN_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MIN_TEMP_C))
        if val_f <= cur_min:
            clamped = max(12.0, round(val_f - 0.5, 1))
            new_data[CONF_MIN_ROOM_TEMP_C] = changed_keys[CONF_MIN_ROOM_TEMP_C] = clamped
    elif key == CONF_MIN_ROOM_VENTILATION_PCT:
        val_f = min(100.0, max(0.0, val_f))
        new_data[key] = changed_keys[key] = val_f
        cur_max_v = float(
            new_data.get(CONF_MAX_ROOM_VENTILATION_PCT, DEFAULT_MAX_ROOM_VENTILATION_PCT)
        )
        if val_f > cur_max_v:
            # 10% floor matches lung_room_max_ventilation slider minimum in number.py.
            clamped_v = max(10.0, val_f)
            new_data[CONF_MAX_ROOM_VENTILATION_PCT] = clamped_v
            changed_keys[CONF_MAX_ROOM_VENTILATION_PCT] = clamped_v
    elif key == CONF_MAX_ROOM_VENTILATION_PCT:
        val_f = min(100.0, max(10.0, val_f))
        new_data[key] = changed_keys[key] = val_f
        cur_min_v = float(
            new_data.get(CONF_MIN_ROOM_VENTILATION_PCT, DEFAULT_MIN_ROOM_VENTILATION_PCT)
        )
        if val_f < cur_min_v:
            new_data[CONF_MIN_ROOM_VENTILATION_PCT] = val_f
            changed_keys[CONF_MIN_ROOM_VENTILATION_PCT] = val_f
    return new_data, changed_keys


def _sync_lung_room_setting_to_siblings(
    coordinator: KrautControlCoordinator,
    *,
    room_key: str,
    changed_keys: Mapping[str, float | bool],
) -> list[KrautControlCoordinator]:
    """Propagate updated lung-room setting keys into sibling growbox subentries."""
    siblings_to_refresh: list[KrautControlCoordinator] = []
    for other_entry in coordinator.hass.config_entries.async_entries(DOMAIN):
        if other_entry.entry_id == coordinator.entry.entry_id:
            continue
        other_runtime = getattr(other_entry, "runtime_data", None)
        other_coord: KrautControlCoordinator | None = (
            other_runtime.coordinator if other_runtime is not None else None
        )
        for other_sub in list(other_entry.subentries.values()):
            if other_sub.subentry_type != SUBENTRY_TYPE_LUNG_ROOM:
                continue
            other_key = config_entry_unique_id(
                str(other_sub.data.get("room_name", other_sub.title))
            )
            if other_key != room_key:
                continue
            # Suppress sibling reload on in-place sync; roll back if HA treats update as no-op.
            if other_coord is not None:
                other_coord.suppress_next_reload()
            sib_updated = coordinator.hass.config_entries.async_update_subentry(
                other_entry,
                other_sub,
                data={**other_sub.data, **changed_keys},
            )
            if not sib_updated and other_coord is not None:
                other_coord.consume_reload_suppression()
            if other_coord is not None:
                siblings_to_refresh.append(other_coord)
    return siblings_to_refresh


async def async_update_lung_room_setting(
    coordinator: KrautControlCoordinator,
    key: str,
    value: float | bool,
) -> None:
    """Persist a Lung-Room ``CONFIG`` number/switch setting and sync shared sibling growboxes."""
    lung_sub = coordinator.lung_room_subentry
    if lung_sub is None:
        return
    new_data, changed_keys = compute_clamped_lung_room_update(lung_sub.data, key, value)
    # Arm reload suppression before async_update_subentry; roll it back on no-op so
    # the counter does not swallow a later genuine config-entry reload.
    coordinator.suppress_next_reload()
    updated = coordinator.hass.config_entries.async_update_subentry(
        coordinator.entry,
        lung_sub,
        data=new_data,
    )
    if not updated:
        coordinator.consume_reload_suppression()

    room_key = coordinator.room_key or config_entry_unique_id(
        str(lung_sub.data.get("room_name", lung_sub.title))
    )
    siblings_to_refresh = _sync_lung_room_setting_to_siblings(
        coordinator,
        room_key=room_key,
        changed_keys=changed_keys,
    )
    await coordinator.async_refresh()
    for sibling_coord in siblings_to_refresh:
        await sibling_coord.async_refresh()


def _resolve_exclusion_until(
    coordinator: KrautControlCoordinator,
    *,
    is_tent_act: bool,
    matching_tent_ids: list[str],
    target_id: str,
    now_utc: datetime,
    duration_minutes: float | None,
    extend: bool,
) -> datetime | None:
    """Calculate the expiry timestamp for a new or extended actuator exclusion."""
    if duration_minutes is None:
        return None
    add_delta = timedelta(minutes=sanitize_duration_minutes(duration_minutes))
    if not extend:
        return now_utc + add_delta

    # Extend from the latest active exclusion or manual hold so "+N min" stacks naturally.
    existing_until: datetime | None = None
    if is_tent_act:
        for act_id in matching_tent_ids:
            _, excl_until = coordinator.override_tracker.exclusion_state(act_id, now_utc=now_utc)
            hold_until = coordinator.override_tracker.hold_until(act_id, now_utc=now_utc)
            cand = excl_until or hold_until
            if cand is not None and (existing_until is None or cand > existing_until):
                existing_until = cand
    else:
        room_excl = coordinator.domain_arbiter.active_room_exclusions(
            coordinator.room_key, now_utc=now_utc
        ).get(target_id)
        room_hold = coordinator.domain_arbiter.active_room_holds(
            coordinator.room_key, now_utc=now_utc
        ).get(target_id)
        existing_until = room_excl or room_hold

    base_utc = (
        existing_until if existing_until is not None and existing_until > now_utc else now_utc
    )
    return base_utc + add_delta


async def async_sync_room_exclusions_to_siblings(
    coordinator: KrautControlCoordinator,
    *,
    actuator_id: str | None = None,
    excluded: bool = False,
    until_utc: datetime | None = None,
    cleared_all_room: bool = False,
) -> list[KrautControlCoordinator]:
    """Mirror shared Lung-Room actuator exclusions into sibling growbox stores."""
    if coordinator.room_key is None:
        return []
    room_adapter_ids = set(coordinator.room_adapters)
    siblings: list[KrautControlCoordinator] = []
    for other_entry in coordinator.hass.config_entries.async_entries(DOMAIN):
        if other_entry.entry_id == coordinator.entry.entry_id:
            continue
        other_runtime = getattr(other_entry, "runtime_data", None)
        other_coord: KrautControlCoordinator | None = (
            other_runtime.coordinator if other_runtime is not None else None
        )
        if other_coord is None or other_coord.room_key != coordinator.room_key:
            continue
        async with other_coord.tick_lock:
            changed = _apply_sibling_room_exclusion_delta(
                other_coord.stored_state.excluded_actuators,
                room_adapter_ids=room_adapter_ids,
                actuator_id=actuator_id,
                excluded=excluded,
                until_utc=until_utc,
                cleared_all_room=cleared_all_room,
            )
            if changed:
                await other_coord.store.async_save(other_coord.stored_state)
        if changed:
            siblings.append(other_coord)
    return siblings


def _apply_sibling_room_exclusion_delta(
    excluded_map: dict[str, datetime | None],
    *,
    room_adapter_ids: set[str],
    actuator_id: str | None,
    excluded: bool,
    until_utc: datetime | None,
    cleared_all_room: bool,
) -> bool:
    if cleared_all_room:
        changed = False
        for rid in room_adapter_ids:
            if rid in excluded_map:
                excluded_map.pop(rid, None)
                changed = True
        return changed
    if actuator_id is None:
        return False
    if excluded:
        excluded_map[actuator_id] = until_utc
        return True
    if actuator_id in excluded_map:
        excluded_map.pop(actuator_id, None)
        return True
    return False


async def async_set_actuator_exclusion(
    coordinator: KrautControlCoordinator,
    actuator_entity_id: str,
    *,
    excluded: bool = True,
    duration_minutes: float | None = None,
    extend: bool = False,
) -> None:
    """Temporarily or indefinitely exclude one managed actuator (P0 cutoffs remain active)."""
    target_id = actuator_entity_id.strip()
    # Match both exact adapter keys and stripped raw entity IDs so multi-role entities
    # (e.g. climate.* registered as both heater and cooler) are excluded together.
    matching_tent_ids = [
        aid
        for aid in coordinator.adapters
        if aid == target_id or strip_actuator_role_prefix(aid) == target_id
    ]
    is_tent_act = bool(matching_tent_ids)
    room_adapters = coordinator.room_adapters
    is_room_act = not is_tent_act and target_id in room_adapters
    if not is_tent_act and not is_room_act:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="actuator_not_managed",
            translation_placeholders={
                "actuator": target_id,
                "growbox": coordinator.growbox_display_name(),
            },
        )

    now_utc = dt_util.utcnow()
    adapter = (
        coordinator.adapters[matching_tent_ids[0]] if is_tent_act else room_adapters[target_id]
    )
    until_utc = (
        _resolve_exclusion_until(
            coordinator,
            is_tent_act=is_tent_act,
            matching_tent_ids=matching_tent_ids,
            target_id=target_id,
            now_utc=now_utc,
            duration_minutes=duration_minutes,
            extend=extend,
        )
        if excluded
        else None
    )

    siblings_to_refresh: list[KrautControlCoordinator] = []
    async with coordinator.tick_lock:
        if is_tent_act:
            coordinator.apply_tent_actuator_exclusion(
                matching_tent_ids,
                excluded=excluded,
                until_utc=until_utc,
            )
        else:
            if excluded:
                coordinator.domain_arbiter.set_room_exclusion(
                    coordinator.room_key, target_id, until_utc
                )
                coordinator.stored_state.excluded_actuators[target_id] = until_utc
            else:
                coordinator.domain_arbiter.clear_room_exclusion(coordinator.room_key, target_id)
                coordinator.stored_state.excluded_actuators.pop(target_id, None)
        await coordinator.store.async_save(coordinator.stored_state)

    # Sync siblings outside coordinator.tick_lock to avoid AB-BA deadlocks when two
    # growboxes sharing a lung room mutate exclusions concurrently.
    if not is_tent_act:
        siblings_to_refresh = await async_sync_room_exclusions_to_siblings(
            coordinator,
            actuator_id=target_id,
            excluded=excluded,
            until_utc=until_utc,
        )

    detail: str | None = None
    if excluded:
        detail = (
            str(max(1, round((until_utc - now_utc).total_seconds() / 60.0)))
            if until_utc is not None
            else "indefinite"
        )
    device_id, status_eid = resolve_device_and_status_entity(
        coordinator.hass,
        entry_id=coordinator.entry.entry_id,
        status_key="status",
    )
    async_fire_activity_event(
        coordinator.hass,
        name=coordinator.growbox_display_name(),
        kind="actuator_exclusion",
        reason_key="actuator_excluded" if excluded else "actuator_resumed",
        entity_id=status_eid,
        device_id=device_id,
        role=adapter.role.value,
        target_entity_id=target_id,
        detail=detail,
    )
    await coordinator.async_refresh()
    for sibling_coord in siblings_to_refresh:
        await sibling_coord.async_refresh()
