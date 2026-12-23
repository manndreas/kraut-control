"""Configuration assembly, option clamping, and exclusion mutations for KrautControl."""

from __future__ import annotations

import math
from collections.abc import Mapping
from datetime import datetime, time, timedelta
from typing import TYPE_CHECKING, Any, Protocol

from homeassistant.config_entries import ConfigEntry, ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.typing import Undefined
from homeassistant.util import dt as dt_util

from ..activity_log import async_fire_activity_event, resolve_device_and_status_entity
from ..bindings import TUNING_BOUNDS
from ..coercion import opt_float as _opt_float
from ..coercion import safe_enum as _safe_enum
from ..coercion import safe_float as _safe_float
from ..const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_GENETICS_TYPE,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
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
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CIRCULATION_BREEZE_VARIATION,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
    DEFAULT_MANUAL_TARGET_RH_PCT,
    DEFAULT_MANUAL_TARGET_TEMP_C,
    DEFAULT_MANUAL_TARGET_VPD_KPA,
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
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    DOMAIN,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    OPT_AUTO_TENDING_ENABLED,
    OPT_CIRCULATION_BREEZE_VARIATION,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_INSPECTION_DIM_ENABLED,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_NIGHT_TEMP_DROP_C,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MAX_LIGHT_INTENSITY_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_SUNRISE_RAMP_MINUTES,
    OPT_VPD_OFFSET_KPA,
)
from ..engine import (
    ControllerConfig,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    LightIntensityMode,
    ManualTargetMode,
    OperatingMode,
    PhaseProfile,
    RangeBand,
    VentilationRecoveryType,
    get_phase_profile,
    resolve_effective_targets,
    resolve_manual_targets,
)
from ..frontend.subscriptions import async_notify_frontend_update
from ..identifiers import strip_actuator_role_prefix
from ..persistence import StoredGrowboxState

if TYPE_CHECKING:
    from . import KrautControlCoordinator


class _ReloadSuppressible(Protocol):
    def suppress_next_reload(self) -> None: ...
    def consume_reload_suppression(self) -> bool: ...


def _should_suppress_reload(entry: ConfigEntry[Any]) -> bool:
    return entry.state is ConfigEntryState.LOADED and bool(entry.update_listeners)


def update_entry_in_place(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    data: Mapping[str, Any] | None = None,
    options: Mapping[str, Any] | None = None,
    coordinator: _ReloadSuppressible | None = None,
) -> bool:
    """Update ``entry`` data/options in place without triggering a spurious entry reload."""
    # Arm only for LOADED entries with active update listeners and roll back on no-op or
    # exception so a leftover suppression token can never swallow a subsequent real reload.
    armed = coordinator is not None and _should_suppress_reload(entry)
    if armed and coordinator is not None:
        coordinator.suppress_next_reload()
    try:
        changed = hass.config_entries.async_update_entry(
            entry,
            data=Undefined if data is None else data,
            options=Undefined if options is None else options,
        )
    except Exception:
        if armed and coordinator is not None:
            coordinator.consume_reload_suppression()
        raise
    if armed and coordinator is not None and not changed:
        coordinator.consume_reload_suppression()
    return changed


def update_subentry_in_place(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    subentry: ConfigSubentry,
    *,
    data: Mapping[str, Any],
    coordinator: _ReloadSuppressible | None = None,
) -> bool:
    """Update ``subentry`` data in place without triggering a spurious entry reload."""
    armed = coordinator is not None and _should_suppress_reload(entry)
    if armed and coordinator is not None:
        coordinator.suppress_next_reload()
    try:
        updated = hass.config_entries.async_update_subentry(entry, subentry, data=dict(data))
    except Exception:
        if armed and coordinator is not None:
            coordinator.consume_reload_suppression()
        raise
    if armed and coordinator is not None and not updated:
        coordinator.consume_reload_suppression()
    return updated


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
    low = _safe_float(raw_low, fallback.low)
    high = _safe_float(raw_high, fallback.high)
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
        photoperiod_hours_on=_safe_float(
            d.get(CONF_PHOTOPERIOD_HOURS_ON), base.photoperiod_hours_on
        ),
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
        default_light_intensity_pct=_safe_float(
            d.get(CONF_TARGET_LIGHT_INTENSITY_PCT), base.default_light_intensity_pct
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
    raw_nominal = _opt_float(opts.get(CONF_NOMINAL_PPFD_UMOL))
    nominal_ppfd = raw_nominal if raw_nominal is not None and raw_nominal > 0.0 else None
    ramp_minutes = _safe_float(opts.get(OPT_SUNRISE_RAMP_MINUTES), DEFAULT_SUNRISE_RAMP_MINUTES)
    return ControllerConfig(
        lights_on_time=parse_time_value(
            data.get(CONF_LIGHTS_ON_TIME),
            default_str=DEFAULT_LIGHTS_ON_TIME,
        ),
        sunrise_ramp_minutes=ramp_minutes,
        # Single ramp duration option intentionally drives both sunrise and sunset ramps.
        sunset_ramp_minutes=ramp_minutes,
        min_dim_percent=_safe_float(opts.get(CONF_MIN_DIM_PERCENT), DEFAULT_MIN_DIM_PERCENT),
        heat_limited_light_max_cut_pct=max(
            0.0,
            min(
                MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
                _safe_float(
                    opts.get(CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT),
                    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
                ),
            ),
        ),
        max_light_intensity_pct=_safe_float(
            opts.get(OPT_MAX_LIGHT_INTENSITY_PCT), DEFAULT_MAX_LIGHT_INTENSITY_PCT
        ),
        light_intensity_mode=_safe_enum(
            LightIntensityMode,
            opts.get(OPT_LIGHT_INTENSITY_MODE),
            LightIntensityMode.MANUAL_PERCENT,
        ),
        nominal_ppfd_umol=nominal_ppfd,
        min_exhaust_pct=_safe_float(opts.get(OPT_MIN_EXHAUST_PCT), DEFAULT_MIN_ODOR_EXHAUST_PCT),
        max_exhaust_pct=_safe_float(opts.get(OPT_MAX_EXHAUST_PCT), DEFAULT_MAX_EXHAUST_PCT),
        carbon_filter_installed=bool(
            data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
        ),
        min_circulation_pct=_safe_float(
            opts.get(OPT_MIN_CIRCULATION_PCT), DEFAULT_MIN_CIRCULATION_PCT
        ),
        max_circulation_pct=_safe_float(
            opts.get(OPT_MAX_CIRCULATION_PCT), DEFAULT_MAX_CIRCULATION_PCT
        ),
        circulation_breeze_variation=bool(
            opts.get(OPT_CIRCULATION_BREEZE_VARIATION, DEFAULT_CIRCULATION_BREEZE_VARIATION)
        ),
        quiet_hours_enabled=bool(opts.get(CONF_QUIET_HOURS_ENABLED, False)),
        quiet_hours_start=parse_time_value(
            opts.get(CONF_QUIET_HOURS_START),
            default_str=DEFAULT_QUIET_HOURS_START,
        ),
        quiet_hours_end=parse_time_value(
            opts.get(CONF_QUIET_HOURS_END),
            default_str=DEFAULT_QUIET_HOURS_END,
        ),
        quiet_max_fan_pct=_safe_float(opts.get(CONF_QUIET_MAX_FAN_PCT), DEFAULT_QUIET_MAX_FAN_PCT),
        quiet_max_circulation_pct=_safe_float(
            opts.get(CONF_QUIET_MAX_CIRCULATION_PCT), DEFAULT_QUIET_MAX_CIRCULATION_PCT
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
        lung_room_ventilation_summer_bypass=_lung_bool(
            lung_sub,
            CONF_VENTILATION_SUMMER_BYPASS,
            DEFAULT_VENTILATION_SUMMER_BYPASS,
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
        tent_door_open_delay_seconds=_safe_float(
            opts.get(CONF_TENT_DOOR_OPEN_DELAY_SECONDS), DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS
        ),
        inspection_dim_enabled=bool(opts.get(OPT_INSPECTION_DIM_ENABLED, True)),
    )


def build_effective_targets(
    entry: ConfigEntry[Any],
    stored_state: StoredGrowboxState,
    custom_recipe_subentries: Mapping[str, ConfigSubentry],
    *,
    ignore_manual: bool = False,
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
            hours_override = _opt_float(sub.data[CONF_PHOTOPERIOD_HOURS_ON])

    carbon_filter_installed = bool(
        data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    )
    propagation_dome_used = bool(opts.get(CONF_PROPAGATION_DOME_USED, False))
    base_targets = resolve_effective_targets(
        phase_or_profile,
        genetics=genetics,
        autoflower_hours_on=_safe_float(
            opts.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON
        ),
        hours_on_override=hours_override,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
        day_temp_offset_c=_safe_float(opts.get(OPT_DAY_TEMP_OFFSET_C, 0.0), 0.0),
        night_temp_offset_c=_safe_float(opts.get(OPT_NIGHT_TEMP_OFFSET_C, 0.0), 0.0),
        vpd_offset_kpa=_safe_float(opts.get(OPT_VPD_OFFSET_KPA, 0.0), 0.0),
    )
    if ignore_manual or stored_state.operating_mode is not OperatingMode.MANUAL:
        return base_targets

    target_mode = _safe_enum(
        ManualTargetMode,
        opts.get(OPT_MANUAL_TARGET_MODE),
        ManualTargetMode.TEMP_VPD,
    )
    return resolve_manual_targets(
        base_targets,
        target_mode=target_mode,
        target_temp_c=_safe_float(opts.get(OPT_MANUAL_TARGET_TEMP_C), DEFAULT_MANUAL_TARGET_TEMP_C),
        target_rh_pct=_safe_float(opts.get(OPT_MANUAL_TARGET_RH_PCT), DEFAULT_MANUAL_TARGET_RH_PCT),
        target_vpd_kpa=_safe_float(
            opts.get(OPT_MANUAL_TARGET_VPD_KPA), DEFAULT_MANUAL_TARGET_VPD_KPA
        ),
        night_temp_drop_c=_safe_float(
            opts.get(OPT_MANUAL_NIGHT_TEMP_DROP_C), DEFAULT_MANUAL_NIGHT_TEMP_DROP_C
        ),
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
    )


def compute_clamped_option_update(
    options: Mapping[str, Any],
    key: str,
    value: Any,
) -> dict[str, Any]:
    """Return updated options dict keeping paired min/max fan sliders ordered."""
    new_opts = {**options, key: value}
    # (partner_key, partner_default, is_min, partner_min_floor) derived from TUNING_BOUNDS.
    pair_rules: dict[str, tuple[str, float, bool, float]] = {
        OPT_MIN_EXHAUST_PCT: (
            OPT_MAX_EXHAUST_PCT,
            DEFAULT_MAX_EXHAUST_PCT,
            True,
            TUNING_BOUNDS[OPT_MAX_EXHAUST_PCT].minimum,
        ),
        OPT_MAX_EXHAUST_PCT: (
            OPT_MIN_EXHAUST_PCT,
            DEFAULT_MIN_ODOR_EXHAUST_PCT,
            False,
            TUNING_BOUNDS[OPT_MIN_EXHAUST_PCT].minimum,
        ),
        OPT_MIN_CIRCULATION_PCT: (
            OPT_MAX_CIRCULATION_PCT,
            DEFAULT_MAX_CIRCULATION_PCT,
            True,
            TUNING_BOUNDS[OPT_MAX_CIRCULATION_PCT].minimum,
        ),
        OPT_MAX_CIRCULATION_PCT: (
            OPT_MIN_CIRCULATION_PCT,
            DEFAULT_MIN_CIRCULATION_PCT,
            False,
            TUNING_BOUNDS[OPT_MIN_CIRCULATION_PCT].minimum,
        ),
    }
    rule = pair_rules.get(key)
    if rule is None:
        return new_opts
    other_key, other_default, is_min_key, min_upper_floor = rule
    val_f = _opt_float(value)
    if val_f is None:
        return new_opts
    other_f = _safe_float(new_opts.get(other_key), other_default)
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

    # Keep room temp within TUNING_BOUNDS with >=0.5 C separation so min/max never collide.
    min_temp_bound = TUNING_BOUNDS[CONF_MIN_ROOM_TEMP_C]
    max_temp_bound = TUNING_BOUNDS[CONF_MAX_ROOM_TEMP_C]
    if key == CONF_MIN_ROOM_TEMP_C:
        val_f = round(min(min_temp_bound.maximum, max(min_temp_bound.minimum, val_f)), 1)
        new_data[key] = changed_keys[key] = val_f
        cur_max = _safe_float(new_data.get(CONF_MAX_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MAX_TEMP_C)
        if val_f >= cur_max:
            clamped = min(
                max_temp_bound.maximum, max(max_temp_bound.minimum, round(val_f + 0.5, 1))
            )
            new_data[CONF_MAX_ROOM_TEMP_C] = changed_keys[CONF_MAX_ROOM_TEMP_C] = clamped
    elif key == CONF_MAX_ROOM_TEMP_C:
        val_f = round(min(max_temp_bound.maximum, max(max_temp_bound.minimum, val_f)), 1)
        new_data[key] = changed_keys[key] = val_f
        cur_min = _safe_float(new_data.get(CONF_MIN_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MIN_TEMP_C)
        if val_f <= cur_min:
            clamped = min(
                min_temp_bound.maximum, max(min_temp_bound.minimum, round(val_f - 0.5, 1))
            )
            new_data[CONF_MIN_ROOM_TEMP_C] = changed_keys[CONF_MIN_ROOM_TEMP_C] = clamped
    elif key == CONF_MIN_ROOM_VENTILATION_PCT:
        min_v_bound = TUNING_BOUNDS[CONF_MIN_ROOM_VENTILATION_PCT]
        max_v_bound = TUNING_BOUNDS[CONF_MAX_ROOM_VENTILATION_PCT]
        val_f = min(min_v_bound.maximum, max(min_v_bound.minimum, val_f))
        new_data[key] = changed_keys[key] = val_f
        cur_max_v = _safe_float(
            new_data.get(CONF_MAX_ROOM_VENTILATION_PCT), DEFAULT_MAX_ROOM_VENTILATION_PCT
        )
        if val_f > cur_max_v:
            clamped_v = max(max_v_bound.minimum, val_f)
            new_data[CONF_MAX_ROOM_VENTILATION_PCT] = clamped_v
            changed_keys[CONF_MAX_ROOM_VENTILATION_PCT] = clamped_v
    elif key == CONF_MAX_ROOM_VENTILATION_PCT:
        max_v_bound = TUNING_BOUNDS[CONF_MAX_ROOM_VENTILATION_PCT]
        val_f = min(max_v_bound.maximum, max(max_v_bound.minimum, val_f))
        new_data[key] = changed_keys[key] = val_f
        cur_min_v = _safe_float(
            new_data.get(CONF_MIN_ROOM_VENTILATION_PCT), DEFAULT_MIN_ROOM_VENTILATION_PCT
        )
        if val_f < cur_min_v:
            new_data[CONF_MIN_ROOM_VENTILATION_PCT] = val_f
            changed_keys[CONF_MIN_ROOM_VENTILATION_PCT] = val_f
    return new_data, changed_keys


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
    siblings_to_refresh = coordinator.domain_arbiter.write_shared_room_settings(
        coordinator, lung_sub, new_data, changed_keys
    )
    await coordinator.async_refresh()
    async_notify_frontend_update(
        coordinator.hass, entry_id=coordinator.entry.entry_id, topic="config"
    )
    for sibling_coord in siblings_to_refresh:
        await sibling_coord.async_refresh()
        async_notify_frontend_update(
            sibling_coord.hass, entry_id=sibling_coord.entry.entry_id, topic="config"
        )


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
