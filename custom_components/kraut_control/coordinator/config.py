"""Configuration assembly, target resolution, and paired-slider clamping for KrautControl."""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import time
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Protocol

from homeassistant.config_entries import ConfigEntry, ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.typing import Undefined

from ..coercion import clamp_float, is_finite_number, safe_bool, strict_finite_float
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
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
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
from ..persistence import StoredGrowboxState
from ..settings_catalog import TUNING_BOUNDS

if TYPE_CHECKING:
    from . import KrautControlCoordinator

__all__ = (
    "async_update_lung_room_setting",
    "build_controller_config",
    "build_effective_targets",
    "compute_clamped_lung_room_update",
    "compute_clamped_option_update",
    "parse_time_value",
    "profile_from_recipe_subentry",
    "sanitize_duration_minutes",
    "update_entry_in_place",
    "update_subentry_in_place",
)

_DEFAULT_MIN_DURATION_MINUTES: Final = 1.0
_DEFAULT_MAX_DURATION_MINUTES: Final = 525_600.0
# ~1,900 years: safely below datetime.max even when added to current UTC timestamps.
_MAX_SAFE_TIMEDELTA_MINUTES: Final = 1_000_000_000.0
_FALLBACK_TIME: Final = time(6, 0)
# ASCII-only digits and \Z reject Unicode numerals, signs, underscores, extra colons, and newlines.
_STRICT_TIME_RE: Final = re.compile(r"\A([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\Z", re.ASCII)
_MIN_VPD_KPA: Final = 0.1
_MAX_VPD_KPA: Final = 3.0
_DEFAULT_RECIPE_VPD_BAND: Final = RangeBand(1.0, 1.4)
_RECIPE_RH_HEADROOM_PCT: Final = 4.0
_MAX_RAMP_MINUTES: Final = 1440.0
_MAX_CONTACT_DELAY_SECONDS: Final = 86_400.0
_EMPTY_MAPPING: Final[Mapping[str, object]] = MappingProxyType({})


class _ReloadSuppressible(Protocol):
    def suppress_next_reload(self) -> None: ...
    def consume_reload_suppression(self) -> bool: ...


def _should_suppress_reload[T](entry: ConfigEntry[T]) -> bool:
    return entry.state is ConfigEntryState.LOADED and bool(entry.update_listeners)


def _run_in_place_update[T](
    entry: ConfigEntry[T],
    coordinator: _ReloadSuppressible | None,
    mutate: Callable[[], bool],
) -> bool:
    """Run ``mutate`` with rollback-safe reload suppression for loaded entries."""
    if coordinator is None:
        return mutate()
    # Arm only for LOADED entries with active update listeners and roll back on no-op or
    # unwind so a leftover suppression token can never swallow a subsequent real reload.
    armed = _should_suppress_reload(entry)
    if armed:
        coordinator.suppress_next_reload()
    try:
        changed = mutate()
    except BaseException:
        if armed:
            coordinator.consume_reload_suppression()
        raise
    if not changed:
        if armed:
            coordinator.consume_reload_suppression()
        return False
    bump = getattr(coordinator, "bump_state_revision", None)
    if callable(bump):
        bump()
    return True


def update_entry_in_place[T](
    hass: HomeAssistant,
    entry: ConfigEntry[T],
    *,
    data: Mapping[str, object] | None = None,
    options: Mapping[str, object] | None = None,
    coordinator: _ReloadSuppressible | None = None,
) -> bool:
    """Update ``entry`` data/options in place without triggering a spurious entry reload."""
    if data is None and options is None:
        return False
    return _run_in_place_update(
        entry,
        coordinator,
        # Pass shallow dict copies because HA wraps the mapping directly in MappingProxyType.
        lambda: hass.config_entries.async_update_entry(
            entry,
            data=Undefined if data is None else dict(data),
            options=Undefined if options is None else dict(options),
        ),
    )


def update_subentry_in_place[T](
    hass: HomeAssistant,
    entry: ConfigEntry[T],
    subentry: ConfigSubentry,
    *,
    data: Mapping[str, object],
    coordinator: _ReloadSuppressible | None = None,
) -> bool:
    """Update ``subentry`` data in place without triggering a spurious entry reload."""
    return _run_in_place_update(
        entry,
        coordinator,
        lambda: hass.config_entries.async_update_subentry(entry, subentry, data=dict(data)),
    )


def _clamped_bound_float(raw: object, default: float, key: str) -> float:
    """Parse ``raw`` and clamp it into ``TUNING_BOUNDS[key]``."""
    bound = TUNING_BOUNDS[key]
    return clamp_float(_safe_float(raw, default), bound.minimum, bound.maximum)


def _ordered_pair(
    raw_low: object,
    default_low: float,
    raw_high: object,
    default_high: float,
    *,
    minimum: float,
    maximum: float,
) -> tuple[float, float]:
    """Return a clamped, ascending ``(low, high)`` pair."""
    low = clamp_float(_safe_float(raw_low, default_low), minimum, maximum)
    high = clamp_float(_safe_float(raw_high, default_high), minimum, maximum)
    return (low, high) if low <= high else (high, low)


def _ordered_band(
    raw_low: object,
    raw_high: object,
    fallback: RangeBand,
    *,
    minimum: float,
    maximum: float,
) -> RangeBand:
    """Build a finite, clamped, ascending ``RangeBand``."""
    low, high = _ordered_pair(
        raw_low,
        fallback.low,
        raw_high,
        fallback.high,
        minimum=minimum,
        maximum=maximum,
    )
    return RangeBand(low, high)


def _sanitize_duration_bound(bound: object, fallback: float) -> float:
    """Coerce a duration bound into a finite non-negative float safe for ``timedelta``."""
    if not is_finite_number(bound):
        return fallback
    return min(_MAX_SAFE_TIMEDELTA_MINUTES, max(0.0, float(bound))) + 0.0


def sanitize_duration_minutes(
    value: object,
    *,
    minimum: float = _DEFAULT_MIN_DURATION_MINUTES,
    maximum: float = _DEFAULT_MAX_DURATION_MINUTES,
) -> float:
    """Return a finite clamped minute duration safe for ``timedelta(minutes=...)``."""
    safe_min = _sanitize_duration_bound(minimum, _DEFAULT_MIN_DURATION_MINUTES)
    safe_max = _sanitize_duration_bound(maximum, _DEFAULT_MAX_DURATION_MINUTES)
    if safe_min > safe_max:
        safe_min, safe_max = safe_max, safe_min
    if not is_finite_number(value):
        return safe_min
    return min(safe_max, max(safe_min, float(value))) + 0.0


def _parse_strict_time(raw: object) -> time | None:
    """Parse a ``time`` object or strict ASCII ``HH:MM[:SS]`` string into a naive ``time``."""
    if isinstance(raw, time):
        return raw.replace(tzinfo=None, fold=0)
    if not isinstance(raw, str):
        return None
    match = _STRICT_TIME_RE.match(raw.strip(" \t"))
    if match is None:
        return None
    return time(int(match.group(1)), int(match.group(2)), int(match.group(3) or 0))


def parse_time_value(raw: object, *, default_str: str) -> time:
    """Parse a ``time`` or strict ASCII ``HH:MM[:SS]`` string with a safe fallback."""
    if (parsed := _parse_strict_time(raw)) is not None:
        return parsed
    if (fallback := _parse_strict_time(default_str)) is not None:
        return fallback
    return _FALLBACK_TIME


def profile_from_recipe_subentry(subentry: ConfigSubentry) -> PhaseProfile:
    """Construct a pure ``PhaseProfile`` from a custom phase-recipe subentry."""
    d: Mapping[str, object] = subentry.data
    base = get_phase_profile(
        _safe_enum(GrowthPhase, d.get(CONF_BASE_PHASE), GrowthPhase.EARLY_FLOWER)
    )
    rh_band = _ordered_band(
        d.get(CONF_TARGET_RH_LOW_PCT),
        d.get(CONF_TARGET_RH_HIGH_PCT),
        base.target_rh_pct,
        minimum=MIN_VALID_RH_PCT,
        maximum=MAX_VALID_RH_PCT,
    )
    # CURING has no built-in VPD target, so fall back to an explicit band when omitted.
    vpd_fallback = base.target_leaf_vpd_kpa or _DEFAULT_RECIPE_VPD_BAND
    return PhaseProfile(
        phase=base.phase,
        photoperiod_hours_on=clamp_float(
            _safe_float(d.get(CONF_PHOTOPERIOD_HOURS_ON), base.photoperiod_hours_on),
            0.0,
            24.0,
        ),
        day_temp_c=_ordered_band(
            d.get(CONF_DAY_TEMP_LOW_C),
            d.get(CONF_DAY_TEMP_HIGH_C),
            base.day_temp_c,
            minimum=MIN_VALID_TEMP_C,
            maximum=MAX_VALID_TEMP_C,
        ),
        night_temp_c=_ordered_band(
            d.get(CONF_NIGHT_TEMP_LOW_C),
            d.get(CONF_NIGHT_TEMP_HIGH_C),
            base.night_temp_c,
            minimum=MIN_VALID_TEMP_C,
            maximum=MAX_VALID_TEMP_C,
        ),
        target_rh_pct=rh_band,
        # Keep >=4 %RH headroom above custom target so P1 mold guard does not fight the recipe.
        hard_max_rh_pct=min(
            MAX_VALID_RH_PCT,
            max(rh_band.high + _RECIPE_RH_HEADROOM_PCT, base.hard_max_rh_pct),
        ),
        target_leaf_vpd_kpa=_ordered_band(
            d.get(CONF_TARGET_VPD_LOW_KPA),
            d.get(CONF_TARGET_VPD_HIGH_KPA),
            vpd_fallback,
            minimum=_MIN_VPD_KPA,
            maximum=_MAX_VPD_KPA,
        ),
        target_dli_mol_m2_d=base.target_dli_mol_m2_d,
        min_dew_point_spread_c=base.min_dew_point_spread_c,
        lock_light_off=base.lock_light_off,
        dark_period_light_leak_guard=base.dark_period_light_leak_guard,
        allow_circulation_humidity_boost=base.allow_circulation_humidity_boost,
        enforce_odor_negative_pressure=base.enforce_odor_negative_pressure,
        default_light_intensity_pct=clamp_float(
            _safe_float(d.get(CONF_TARGET_LIGHT_INTENSITY_PCT), base.default_light_intensity_pct),
            0.0,
            100.0,
        ),
    )


@dataclass(frozen=True, slots=True)
class _LightingConfigSection:
    """Resolved lighting and photoperiod ramp settings for ``ControllerConfig``."""

    lights_on_time: time
    sunrise_ramp_minutes: float
    sunset_ramp_minutes: float
    min_dim_percent: float
    heat_limited_light_max_cut_pct: float
    max_light_intensity_pct: float
    light_intensity_mode: LightIntensityMode
    nominal_ppfd_umol: float | None


@dataclass(frozen=True, slots=True)
class _TentAirAndQuietConfigSection:
    """Resolved tent airflow, filter, and quiet-hours settings for ``ControllerConfig``."""

    min_exhaust_pct: float
    max_exhaust_pct: float
    carbon_filter_installed: bool
    min_circulation_pct: float
    max_circulation_pct: float
    circulation_breeze_variation: bool
    quiet_hours_enabled: bool
    quiet_hours_start: time
    quiet_hours_end: time
    quiet_max_fan_pct: float
    quiet_max_circulation_pct: float


@dataclass(frozen=True, slots=True)
class _LungRoomConfigSection:
    """Resolved Lung-Room climate, ventilation, quiet-hours, and window-delay settings."""

    max_rh_pct: float
    min_temp_c: float
    max_temp_c: float
    min_ventilation_pct: float
    max_ventilation_pct: float
    ventilation_recovery_type: VentilationRecoveryType
    ventilation_summer_bypass: bool
    has_heater: bool
    quiet_hours_enabled: bool
    quiet_hours_start: time
    quiet_hours_end: time
    quiet_max_ventilation_pct: float
    quiet_pause_appliances: bool
    window_open_delay_seconds: float


def _build_lighting_config(
    data: Mapping[str, object],
    opts: Mapping[str, object],
) -> _LightingConfigSection:
    """Parse lighting schedule, ramp, dim, and PPFD settings."""
    raw_nominal = _opt_float(opts.get(CONF_NOMINAL_PPFD_UMOL))
    nominal_ppfd = raw_nominal if raw_nominal is not None and raw_nominal > 0.0 else None
    ramp_minutes = clamp_float(
        _safe_float(opts.get(OPT_SUNRISE_RAMP_MINUTES), DEFAULT_SUNRISE_RAMP_MINUTES),
        0.0,
        _MAX_RAMP_MINUTES,
    )
    return _LightingConfigSection(
        lights_on_time=parse_time_value(
            data.get(CONF_LIGHTS_ON_TIME),
            default_str=DEFAULT_LIGHTS_ON_TIME,
        ),
        sunrise_ramp_minutes=ramp_minutes,
        # Single ramp duration option intentionally drives both sunrise and sunset ramps.
        sunset_ramp_minutes=ramp_minutes,
        min_dim_percent=clamp_float(
            _safe_float(opts.get(CONF_MIN_DIM_PERCENT), DEFAULT_MIN_DIM_PERCENT),
            0.0,
            100.0,
        ),
        heat_limited_light_max_cut_pct=clamp_float(
            _safe_float(
                opts.get(CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT),
                DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
            ),
            0.0,
            MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        ),
        max_light_intensity_pct=clamp_float(
            _safe_float(opts.get(OPT_MAX_LIGHT_INTENSITY_PCT), DEFAULT_MAX_LIGHT_INTENSITY_PCT),
            0.0,
            100.0,
        ),
        light_intensity_mode=_safe_enum(
            LightIntensityMode,
            opts.get(OPT_LIGHT_INTENSITY_MODE),
            LightIntensityMode.MANUAL_PERCENT,
        ),
        nominal_ppfd_umol=nominal_ppfd,
    )


def _build_tent_air_and_quiet_config(
    data: Mapping[str, object],
    opts: Mapping[str, object],
) -> _TentAirAndQuietConfigSection:
    """Parse tent exhaust, circulation, carbon-filter, and quiet-hours settings."""
    min_exhaust_pct, max_exhaust_pct = _ordered_pair(
        opts.get(OPT_MIN_EXHAUST_PCT),
        DEFAULT_MIN_ODOR_EXHAUST_PCT,
        opts.get(OPT_MAX_EXHAUST_PCT),
        DEFAULT_MAX_EXHAUST_PCT,
        minimum=0.0,
        maximum=100.0,
    )
    min_circulation_pct, max_circulation_pct = _ordered_pair(
        opts.get(OPT_MIN_CIRCULATION_PCT),
        DEFAULT_MIN_CIRCULATION_PCT,
        opts.get(OPT_MAX_CIRCULATION_PCT),
        DEFAULT_MAX_CIRCULATION_PCT,
        minimum=0.0,
        maximum=100.0,
    )
    return _TentAirAndQuietConfigSection(
        min_exhaust_pct=min_exhaust_pct,
        max_exhaust_pct=max_exhaust_pct,
        carbon_filter_installed=safe_bool(
            data.get(CONF_CARBON_FILTER_INSTALLED),
            DEFAULT_CARBON_FILTER_INSTALLED,
        ),
        min_circulation_pct=min_circulation_pct,
        max_circulation_pct=max_circulation_pct,
        circulation_breeze_variation=safe_bool(
            opts.get(OPT_CIRCULATION_BREEZE_VARIATION),
            DEFAULT_CIRCULATION_BREEZE_VARIATION,
        ),
        quiet_hours_enabled=safe_bool(opts.get(CONF_QUIET_HOURS_ENABLED), False),
        quiet_hours_start=parse_time_value(
            opts.get(CONF_QUIET_HOURS_START),
            default_str=DEFAULT_QUIET_HOURS_START,
        ),
        quiet_hours_end=parse_time_value(
            opts.get(CONF_QUIET_HOURS_END),
            default_str=DEFAULT_QUIET_HOURS_END,
        ),
        quiet_max_fan_pct=clamp_float(
            _safe_float(opts.get(CONF_QUIET_MAX_FAN_PCT), DEFAULT_QUIET_MAX_FAN_PCT),
            0.0,
            100.0,
        ),
        quiet_max_circulation_pct=clamp_float(
            _safe_float(
                opts.get(CONF_QUIET_MAX_CIRCULATION_PCT),
                DEFAULT_QUIET_MAX_CIRCULATION_PCT,
            ),
            0.0,
            100.0,
        ),
    )


def _build_lung_room_config(
    lung: Mapping[str, object],
    *,
    room_has_heater: bool,
) -> _LungRoomConfigSection:
    """Parse Lung-Room climate bands, ventilation limits, quiet hours, and window delay."""
    lung_min_temp_c, lung_max_temp_c = _ordered_pair(
        lung.get(CONF_MIN_ROOM_TEMP_C),
        DEFAULT_LUNG_ROOM_MIN_TEMP_C,
        lung.get(CONF_MAX_ROOM_TEMP_C),
        DEFAULT_LUNG_ROOM_MAX_TEMP_C,
        minimum=MIN_VALID_TEMP_C,
        maximum=MAX_VALID_TEMP_C,
    )
    min_room_vent_pct, max_room_vent_pct = _ordered_pair(
        lung.get(CONF_MIN_ROOM_VENTILATION_PCT),
        DEFAULT_MIN_ROOM_VENTILATION_PCT,
        lung.get(CONF_MAX_ROOM_VENTILATION_PCT),
        DEFAULT_MAX_ROOM_VENTILATION_PCT,
        minimum=0.0,
        maximum=100.0,
    )
    return _LungRoomConfigSection(
        max_rh_pct=clamp_float(
            _safe_float(lung.get(CONF_MAX_ROOM_RH_PCT), DEFAULT_LUNG_ROOM_MAX_RH_PCT),
            MIN_VALID_RH_PCT,
            MAX_VALID_RH_PCT,
        ),
        min_temp_c=lung_min_temp_c,
        max_temp_c=lung_max_temp_c,
        min_ventilation_pct=min_room_vent_pct,
        max_ventilation_pct=max_room_vent_pct,
        ventilation_recovery_type=_safe_enum(
            VentilationRecoveryType,
            lung.get(CONF_VENTILATION_RECOVERY_TYPE),
            VentilationRecoveryType.NONE,
        ),
        ventilation_summer_bypass=safe_bool(
            lung.get(CONF_VENTILATION_SUMMER_BYPASS),
            DEFAULT_VENTILATION_SUMMER_BYPASS,
        ),
        has_heater=room_has_heater,
        quiet_hours_enabled=safe_bool(lung.get(CONF_LUNG_ROOM_QUIET_HOURS_ENABLED), False),
        quiet_hours_start=parse_time_value(
            lung.get(CONF_LUNG_ROOM_QUIET_HOURS_START),
            default_str=DEFAULT_QUIET_HOURS_START,
        ),
        quiet_hours_end=parse_time_value(
            lung.get(CONF_LUNG_ROOM_QUIET_HOURS_END),
            default_str=DEFAULT_QUIET_HOURS_END,
        ),
        quiet_max_ventilation_pct=clamp_float(
            _safe_float(
                lung.get(CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT),
                DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
            ),
            0.0,
            100.0,
        ),
        quiet_pause_appliances=safe_bool(lung.get(CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES), False),
        window_open_delay_seconds=clamp_float(
            _safe_float(
                lung.get(CONF_WINDOW_OPEN_DELAY_SECONDS),
                DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
            ),
            0.0,
            _MAX_CONTACT_DELAY_SECONDS,
        ),
    )


def build_controller_config[T](
    entry: ConfigEntry[T],
    lung_sub: ConfigSubentry | None,
    *,
    room_has_heater: bool,
) -> ControllerConfig:
    """Assemble immutable ``ControllerConfig`` from config entry data, options, and lung room."""
    data: Mapping[str, object] = entry.data
    opts: Mapping[str, object] = entry.options
    lung: Mapping[str, object] = lung_sub.data if lung_sub is not None else _EMPTY_MAPPING

    lighting = _build_lighting_config(data, opts)
    tent_air = _build_tent_air_and_quiet_config(data, opts)
    lung_cfg = _build_lung_room_config(lung, room_has_heater=room_has_heater)

    return ControllerConfig(
        lights_on_time=lighting.lights_on_time,
        sunrise_ramp_minutes=lighting.sunrise_ramp_minutes,
        sunset_ramp_minutes=lighting.sunset_ramp_minutes,
        min_dim_percent=lighting.min_dim_percent,
        heat_limited_light_max_cut_pct=lighting.heat_limited_light_max_cut_pct,
        max_light_intensity_pct=lighting.max_light_intensity_pct,
        light_intensity_mode=lighting.light_intensity_mode,
        nominal_ppfd_umol=lighting.nominal_ppfd_umol,
        min_exhaust_pct=tent_air.min_exhaust_pct,
        max_exhaust_pct=tent_air.max_exhaust_pct,
        carbon_filter_installed=tent_air.carbon_filter_installed,
        min_circulation_pct=tent_air.min_circulation_pct,
        max_circulation_pct=tent_air.max_circulation_pct,
        circulation_breeze_variation=tent_air.circulation_breeze_variation,
        quiet_hours_enabled=tent_air.quiet_hours_enabled,
        quiet_hours_start=tent_air.quiet_hours_start,
        quiet_hours_end=tent_air.quiet_hours_end,
        quiet_max_fan_pct=tent_air.quiet_max_fan_pct,
        quiet_max_circulation_pct=tent_air.quiet_max_circulation_pct,
        lung_room_max_rh_pct=lung_cfg.max_rh_pct,
        lung_room_min_temp_c=lung_cfg.min_temp_c,
        lung_room_max_temp_c=lung_cfg.max_temp_c,
        min_room_ventilation_pct=lung_cfg.min_ventilation_pct,
        max_room_ventilation_pct=lung_cfg.max_ventilation_pct,
        lung_room_ventilation_recovery_type=lung_cfg.ventilation_recovery_type,
        lung_room_ventilation_summer_bypass=lung_cfg.ventilation_summer_bypass,
        lung_room_has_heater=lung_cfg.has_heater,
        lung_room_quiet_hours_enabled=lung_cfg.quiet_hours_enabled,
        lung_room_quiet_hours_start=lung_cfg.quiet_hours_start,
        lung_room_quiet_hours_end=lung_cfg.quiet_hours_end,
        lung_room_quiet_max_ventilation_pct=lung_cfg.quiet_max_ventilation_pct,
        lung_room_quiet_pause_appliances=lung_cfg.quiet_pause_appliances,
        window_open_delay_seconds=lung_cfg.window_open_delay_seconds,
        auto_tending_enabled=safe_bool(opts.get(OPT_AUTO_TENDING_ENABLED), False),
        tent_door_open_delay_seconds=clamp_float(
            _safe_float(
                opts.get(CONF_TENT_DOOR_OPEN_DELAY_SECONDS),
                DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
            ),
            0.0,
            _MAX_CONTACT_DELAY_SECONDS,
        ),
        inspection_dim_enabled=safe_bool(opts.get(OPT_INSPECTION_DIM_ENABLED), True),
    )


def build_effective_targets[T](
    entry: ConfigEntry[T],
    stored_state: StoredGrowboxState,
    custom_recipe_subentries: Mapping[str, ConfigSubentry],
    *,
    ignore_manual: bool = False,
) -> EffectivePhaseTargets:
    """Resolve effective phase targets incorporating custom recipes and user fine offsets."""
    data: Mapping[str, object] = entry.data
    opts: Mapping[str, object] = entry.options
    genetics = _safe_enum(
        GeneticsType,
        data.get(CONF_GENETICS_TYPE),
        GeneticsType.PHOTOPERIOD,
    )

    phase_or_profile: GrowthPhase | PhaseProfile = stored_state.active_phase
    hours_override: float | None = None
    recipe_id = stored_state.custom_recipe_subentry_id
    if recipe_id is not None and (sub := custom_recipe_subentries.get(recipe_id)) is not None:
        phase_or_profile = profile_from_recipe_subentry(sub)
        # Pass recipe hours as explicit override so it wins over autoflower_hours_on.
        hours_override = _opt_float(sub.data.get(CONF_PHOTOPERIOD_HOURS_ON))

    carbon_filter_installed = safe_bool(
        data.get(CONF_CARBON_FILTER_INSTALLED),
        DEFAULT_CARBON_FILTER_INSTALLED,
    )
    propagation_dome_used = safe_bool(opts.get(CONF_PROPAGATION_DOME_USED), False)
    base_targets = resolve_effective_targets(
        phase_or_profile,
        genetics=genetics,
        autoflower_hours_on=_safe_float(
            opts.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON
        ),
        hours_on_override=hours_override,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
        day_temp_offset_c=_clamped_bound_float(
            opts.get(OPT_DAY_TEMP_OFFSET_C), 0.0, OPT_DAY_TEMP_OFFSET_C
        ),
        night_temp_offset_c=_clamped_bound_float(
            opts.get(OPT_NIGHT_TEMP_OFFSET_C), 0.0, OPT_NIGHT_TEMP_OFFSET_C
        ),
        vpd_offset_kpa=_clamped_bound_float(opts.get(OPT_VPD_OFFSET_KPA), 0.0, OPT_VPD_OFFSET_KPA),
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


@dataclass(frozen=True, slots=True)
class _PairClampSpec:
    """Declarative paired min/max slider clamping rule backed by ``TUNING_BOUNDS``."""

    partner_key: str
    partner_default: float
    is_min: bool
    min_gap: float = 0.0
    decimals: int | None = None


_OPTION_PAIR_SPECS: Final[Mapping[str, _PairClampSpec]] = MappingProxyType(
    {
        OPT_MIN_EXHAUST_PCT: _PairClampSpec(
            OPT_MAX_EXHAUST_PCT, DEFAULT_MAX_EXHAUST_PCT, is_min=True
        ),
        OPT_MAX_EXHAUST_PCT: _PairClampSpec(
            OPT_MIN_EXHAUST_PCT, DEFAULT_MIN_ODOR_EXHAUST_PCT, is_min=False
        ),
        OPT_MIN_CIRCULATION_PCT: _PairClampSpec(
            OPT_MAX_CIRCULATION_PCT, DEFAULT_MAX_CIRCULATION_PCT, is_min=True
        ),
        OPT_MAX_CIRCULATION_PCT: _PairClampSpec(
            OPT_MIN_CIRCULATION_PCT, DEFAULT_MIN_CIRCULATION_PCT, is_min=False
        ),
    }
)

_LUNG_ROOM_PAIR_SPECS: Final[Mapping[str, _PairClampSpec]] = MappingProxyType(
    {
        CONF_MIN_ROOM_TEMP_C: _PairClampSpec(
            CONF_MAX_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MAX_TEMP_C, is_min=True, min_gap=0.5, decimals=1
        ),
        CONF_MAX_ROOM_TEMP_C: _PairClampSpec(
            CONF_MIN_ROOM_TEMP_C,
            DEFAULT_LUNG_ROOM_MIN_TEMP_C,
            is_min=False,
            min_gap=0.5,
            decimals=1,
        ),
        CONF_MIN_ROOM_VENTILATION_PCT: _PairClampSpec(
            CONF_MAX_ROOM_VENTILATION_PCT, DEFAULT_MAX_ROOM_VENTILATION_PCT, is_min=True
        ),
        CONF_MAX_ROOM_VENTILATION_PCT: _PairClampSpec(
            CONF_MIN_ROOM_VENTILATION_PCT, DEFAULT_MIN_ROOM_VENTILATION_PCT, is_min=False
        ),
    }
)


def _round_opt(value: float, decimals: int | None) -> float:
    return (round(value, decimals) if decimals is not None else value) + 0.0


def _clamp_to_bound(value: float, key: str, decimals: int | None) -> float:
    bound = TUNING_BOUNDS[key]
    rounded = _round_opt(value, decimals)
    clamped = min(bound.maximum, max(bound.minimum, rounded))
    return _round_opt(clamped, decimals)


def _compute_pair_updates(
    mapping: Mapping[str, object],
    key: str,
    val_f: float,
    spec: _PairClampSpec,
) -> dict[str, float]:
    """Compute bound-clamped updates for ``key`` and its paired partner if they collide."""
    clamped_val = _clamp_to_bound(val_f, key, spec.decimals)
    updates: dict[str, float] = {key: clamped_val}
    other_f = _safe_float(mapping.get(spec.partner_key), spec.partner_default)
    if spec.is_min:
        threshold = _round_opt(clamped_val + spec.min_gap, spec.decimals)
        if other_f < threshold:
            updates[spec.partner_key] = _clamp_to_bound(threshold, spec.partner_key, spec.decimals)
    else:
        threshold = _round_opt(clamped_val - spec.min_gap, spec.decimals)
        if other_f > threshold:
            updates[spec.partner_key] = _clamp_to_bound(threshold, spec.partner_key, spec.decimals)
    return updates


def _is_non_finite_numeric(value: object) -> bool:
    """Return True for non-bool ``int``/``float`` values that are NaN, infinite, or overflow."""
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and not is_finite_number(value)
    )


def compute_clamped_option_update(
    options: Mapping[str, object],
    key: str,
    value: object,
) -> dict[str, object]:
    """Return updated options dict keeping paired min/max fan sliders ordered."""
    if _is_non_finite_numeric(value):
        return dict(options)
    spec = _OPTION_PAIR_SPECS.get(key)
    if spec is not None and (val_f := _opt_float(value)) is not None:
        return {**options, **_compute_pair_updates(options, key, val_f, spec)}
    normalized = 0.0 if type(value) is float and value == 0.0 else value
    return {**options, key: normalized}


def compute_clamped_lung_room_update[V](
    lung_data: Mapping[str, V],
    key: str,
    value: float | bool,
) -> tuple[dict[str, V | float | bool], dict[str, float | bool]]:
    """Return updated lung-room data and changed keys keeping min/max pairs ordered."""
    if isinstance(value, bool):
        return {**lung_data, key: value}, {key: value}

    parsed = strict_finite_float(value)
    if parsed is None:
        return dict(lung_data), {}

    val_f = parsed + 0.0
    if (spec := _LUNG_ROOM_PAIR_SPECS.get(key)) is not None:
        updates = _compute_pair_updates(lung_data, key, val_f, spec)
        changed: dict[str, float | bool] = dict(updates)
        return {**lung_data, **updates}, changed

    if key in TUNING_BOUNDS:
        val_f = _clamp_to_bound(val_f, key, None)
    return {**lung_data, key: val_f}, {key: val_f}


async def async_update_lung_room_setting(
    coordinator: KrautControlCoordinator,
    key: str,
    value: float | bool,
) -> None:
    """Persist a Lung-Room ``CONFIG`` number/switch setting and sync shared sibling growboxes."""
    if coordinator.entry.state is not ConfigEntryState.LOADED:
        return
    lung_sub = coordinator.lung_room_subentry
    if lung_sub is None:
        return
    new_data, changed_keys = compute_clamped_lung_room_update(lung_sub.data, key, value)
    if not changed_keys:
        return
    siblings_to_refresh = coordinator.domain_arbiter.write_shared_room_settings(
        coordinator, lung_sub, new_data, changed_keys
    )
    for target in (coordinator, *siblings_to_refresh):
        if target.entry.state is not ConfigEntryState.LOADED:
            continue
        await target.async_refresh()
        async_notify_frontend_update(target.hass, entry_id=target.entry.entry_id, topic="config")
