"""Subentry-backed Settings Hub group builders (lung room, irrigation, curing, device wiring)."""

from __future__ import annotations

from collections.abc import Mapping
from enum import StrEnum
from typing import Final

from homeassistant.config_entries import ConfigSubentry

from ....coercion import clamp_finite_float, opt_float, opt_str, safe_enum, safe_float
from ....const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_PH_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_PUMP_POWER_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_NAME,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DEFAULT_VENTILATION_RECOVERY_TYPE,
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    MAX_VALID_RH_PCT,
    MIN_VALID_RH_PCT,
)
from ....engine import (
    IrrigationMode,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
    get_substrate_profile,
    has_custom_vwc_band,
)
from ....engine.models import SubstrateProfile
from ....i18n import format_band, format_number, format_unit, t, t_or
from ....identifiers import entry_display_name, friendly_entity_name
from ....lung_room_siblings import lung_room_key
from ...schemas import SettingsGroupPayload, SettingsRowItem
from .groups_hardware import GROUP_SPEC_BY_KEY
from .rows_live import (
    EntryHubCtx,
    build_entity_ref_row,
    build_live_number_row,
    build_live_switch_row,
    finalize_group,
    fmt_hhmm_str,
    format_entity_list,
    make_row,
    quiet_window_hint,
    read_entity_id_list,
    resolve_switch_control,
)

__all__ = (
    "build_curing_group",
    "build_device_wiring_group",
    "build_irrigation_group",
    "build_lung_room_group",
)

# Mirror runtime clamps in coordinator/config.py and coordinator/irrigation.py so corrupt
# stored values cannot render negative durations or multi-hundred-digit formatted strings.
_MAX_DURATION_SECONDS: Final = 86_400.0
_MAX_INTERVAL_HOURS: Final = 8760.0

_IRRIGATION_RESERVOIR_KEYS: Final[tuple[str, ...]] = (
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)
_CURING_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
)
_BINDING_ENTITY_KEYS: Final[tuple[str, ...]] = (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
    CONF_BINDING_POWER_SENSOR,
)


def _strict_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _safe_str_enum[EnumT: StrEnum](
    cls: type[EnumT],
    raw: object,
    fallback: EnumT,
) -> EnumT:
    """Parse ``raw`` (case- and whitespace-insensitively) into ``cls``, else ``fallback``."""
    if isinstance(raw, cls):
        return raw
    if (token := opt_str(raw)) is not None:
        return safe_enum(cls, token.lower(), fallback)
    return fallback


def _subentry_display_name(sub: ConfigSubentry, name_key: str) -> str:
    """Return a non-blank subentry label (data field > subentry title > subentry ID)."""
    return opt_str(sub.data.get(name_key)) or opt_str(sub.title) or sub.subentry_id


def _collect_opt_entity_ids(
    data: Mapping[str, object],
    keys: tuple[str, ...],
) -> list[str]:
    """Extract stripped non-empty string entity IDs for ``keys`` in declaration order."""
    return [eid for key in keys if (eid := opt_str(data.get(key))) is not None]


def _bounded_duration_s(raw: object, default: float) -> float:
    """Parse a finite duration in seconds clamped to ``[0, 86400]``."""
    return clamp_finite_float(
        safe_float(raw, default),
        minimum=0.0,
        maximum=_MAX_DURATION_SECONDS,
    )


def _positive_interval_hours(raw: object, default: float) -> float:
    """Parse positive finite interval hours capped at 1 year, falling back when <= 0."""
    parsed = opt_float(raw)
    if parsed is None or parsed <= 0.0:
        return default + 0.0
    return min(_MAX_INTERVAL_HOURS, parsed) + 0.0


def _plausible_burp_rh(raw: object) -> float:
    """Return a finite burp alert RH threshold within ``[1, 100]``, else default."""
    parsed = opt_float(raw)
    if parsed is not None and MIN_VALID_RH_PCT <= parsed <= MAX_VALID_RH_PCT:
        return parsed + 0.0
    return DEFAULT_CURING_JAR_BURP_RH_PCT


def _build_lung_room_quiet_rows(
    ctx: EntryHubCtx,
    data: Mapping[str, object],
    *,
    sid: str,
    room_name: str,
    has_vent: bool,
) -> list[SettingsRowItem]:
    """Build Lung-Room quiet-hours switch, cap, and window rows when the switch exists."""
    lr_quiet_ctrl, _ = resolve_switch_control(ctx, "lung_room_quiet_hours_enabled", subentry_id=sid)
    if lr_quiet_ctrl is None:
        return []

    cfg = ctx.entry.runtime_data.coordinator.build_controller_config()
    lq_hint, lq_tone = quiet_window_hint(
        cfg.lung_room_quiet_hours_enabled,
        cfg.lung_room_quiet_hours_start,
        cfg.lung_room_quiet_hours_end,
        ctx.local_now,
        ctx.hub,
    )
    rows: list[SettingsRowItem] = [
        build_live_switch_row(
            ctx,
            "lung_room_quiet_hours_enabled",
            source_mapping=data,
            subentry_id=sid,
            effective_hint=lq_hint,
            effective_tone=lq_tone,
            sub_block_id=sid,
            sub_block_label=room_name,
        )
    ]
    if has_vent:
        rows.append(
            build_live_number_row(
                ctx,
                "lung_room_quiet_max_ventilation",
                source_mapping=data,
                subentry_id=sid,
                decimals=0,
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    l_start = fmt_hhmm_str(data.get(CONF_LUNG_ROOM_QUIET_HOURS_START), DEFAULT_QUIET_HOURS_START)
    l_end = fmt_hhmm_str(data.get(CONF_LUNG_ROOM_QUIET_HOURS_END), DEFAULT_QUIET_HOURS_END)
    pause_app = _strict_bool(data.get(CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES), False)
    def_win = f"{DEFAULT_QUIET_HOURS_START[:5]}–{DEFAULT_QUIET_HOURS_END[:5]}"
    base_win = f"{l_start}–{l_end}"
    win_val = f"{base_win} · {ctx.hub['values']['pause_appliances']}" if pause_app else base_win
    rows.append(
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="lung_room_quiet_window",
            value_display=win_val,
            default_display=def_win,
            is_modified=(base_win != def_win or pause_app),
            sub_block_id=sid,
            sub_block_label=room_name,
        )
    )
    return rows


def _build_lung_room_ventilation_physics_row(
    ctx: EntryHubCtx,
    data: Mapping[str, object],
    *,
    sid: str,
    room_name: str,
) -> SettingsRowItem:
    """Build the HRV/ERV recovery, summer-bypass, and negative-pressure summary row."""
    rec_enum = _safe_str_enum(
        VentilationRecoveryType,
        data.get(CONF_VENTILATION_RECOVERY_TYPE),
        VentilationRecoveryType.NONE,
    )
    rec_val = rec_enum.value
    rec_labels: Mapping[str, str] = ctx.hub["enums"]["ventilation_recovery_type"]
    bypass = _strict_bool(
        data.get(CONF_VENTILATION_SUMMER_BYPASS),
        DEFAULT_VENTILATION_SUMMER_BYPASS,
    )
    odor_np = _strict_bool(
        data.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED),
        DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    )
    odor_off = clamp_finite_float(
        safe_float(
            data.get(CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT),
            DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        ),
        minimum=0.0,
        maximum=MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    )
    parts = [rec_labels.get(rec_val, rec_val)]
    if bypass:
        parts.append(str(ctx.hub["values"]["summer_bypass"]))
    if odor_np:
        parts.append(
            str(ctx.hub["values"]["odor_neg_pressure"]).format(
                pct=format_number(odor_off, ctx.lang, decimals=0)
            )
        )
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="lung_room_ventilation_physics",
        value_display=" · ".join(parts),
        default_display=rec_labels.get(DEFAULT_VENTILATION_RECOVERY_TYPE, "None"),
        is_modified=(
            rec_val != DEFAULT_VENTILATION_RECOVERY_TYPE
            or bypass != DEFAULT_VENTILATION_SUMMER_BYPASS
            or odor_np != DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED
        ),
        sub_block_id=sid,
        sub_block_label=room_name,
    )


def _build_lung_room_standby_policy_row(
    ctx: EntryHubCtx,
    data: Mapping[str, object],
    *,
    sid: str,
    room_name: str,
) -> SettingsRowItem:
    """Build the Lung-Room standby release policy summary row."""
    policy = _safe_str_enum(
        StandbyReleasePolicy,
        data.get(CONF_STANDBY_RELEASE_POLICY),
        StandbyReleasePolicy.RELEASE_ONLY,
    )
    pol_labels: Mapping[str, str] = ctx.hub["enums"]["standby_release_policy"]
    pol_val = pol_labels.get(policy.value, policy.value)
    if policy is StandbyReleasePolicy.APPLY_BASELINE_PRESET:
        preset = opt_str(data.get(CONF_STANDBY_BASELINE_PRESET)) or DEFAULT_STANDBY_BASELINE_PRESET
        fan_pct = clamp_finite_float(
            safe_float(
                data.get(CONF_STANDBY_BASELINE_FAN_PCT),
                DEFAULT_STANDBY_BASELINE_FAN_PCT,
            ),
            minimum=0.0,
            maximum=100.0,
        )
        pol_val = f"{pol_val} ({preset} / {format_unit(fan_pct, '%', ctx.lang, decimals=0)})"
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="lung_room_standby_policy",
        value_display=pol_val,
        default_display=pol_labels.get(StandbyReleasePolicy.RELEASE_ONLY.value, "Release only"),
        is_modified=policy is not StandbyReleasePolicy.RELEASE_ONLY,
        sub_block_id=sid,
        sub_block_label=room_name,
    )


def _build_lung_room_windows_row(
    ctx: EntryHubCtx,
    data: Mapping[str, object],
    *,
    sid: str,
    room_name: str,
) -> SettingsRowItem | None:
    """Build the window contacts and open-delay row when window sensors are configured."""
    win_ids = read_entity_id_list(data.get(CONF_WINDOW_SENSORS))
    if not win_ids:
        return None
    win_delay = _bounded_duration_s(
        data.get(CONF_WINDOW_OPEN_DELAY_SECONDS),
        DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    )
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="lung_room_windows",
        value_display=(
            f"{format_entity_list(ctx.hass, win_ids, ctx.hub)} "
            f"({format_unit(win_delay, 's', ctx.lang, decimals=0)})"
        ),
        is_modified=abs(win_delay - DEFAULT_WINDOW_OPEN_DELAY_SECONDS) > 1e-6,
        extra_keywords=" ".join(win_ids),
        sub_block_id=sid,
        sub_block_label=room_name,
    )


def _build_lung_room_fire_detectors_row(
    ctx: EntryHubCtx,
    data: Mapping[str, object],
    *,
    sid: str,
    room_name: str,
) -> SettingsRowItem | None:
    """Build the Lung-Room smoke/heat detectors row when detectors are configured."""
    fire_ids = read_entity_id_list(data.get(CONF_ROOM_FIRE_DETECTORS))
    if not fire_ids:
        return None
    return build_entity_ref_row(
        ctx,
        "lung_room_fire_detectors",
        fire_ids,
        sub_block_id=sid,
        sub_block_label=room_name,
    )


def build_lung_room_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Lung Room subentry Settings Hub group."""
    coord = ctx.entry.runtime_data.coordinator
    sub = coord.lung_room_subentry
    if sub is None:
        return finalize_group(
            GROUP_SPEC_BY_KEY["lung_room"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="lung_room",
        )

    d = sub.data
    sid = sub.subentry_id
    room_name = _subentry_display_name(sub, CONF_ROOM_NAME)
    room_key = opt_str(coord.room_key) or lung_room_key(sub)
    peers = ctx.shared_room_tents.get(room_key, [entry_display_name(ctx.entry)])
    shared_hint: str | None = None
    if len(peers) >= 2:
        shared_hint = str(ctx.hub["hints"]["lung_room_shared"]).format(
            count=len(peers),
            tents=", ".join(peers),
        )

    rows: list[SettingsRowItem] = [
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="lung_room_identity",
            value_display=room_name,
            is_modified=False,
            effective_hint=shared_hint,
            effective_tone="info" if shared_hint else None,
            sub_block_id=sid,
            sub_block_label=room_name,
        ),
        build_live_number_row(
            ctx,
            "lung_room_max_rh",
            source_mapping=d,
            subentry_id=sid,
            decimals=0,
            sub_block_id=sid,
            sub_block_label=room_name,
        ),
        build_live_number_row(
            ctx,
            "lung_room_min_temp",
            source_mapping=d,
            subentry_id=sid,
            decimals=1,
            sub_block_id=sid,
            sub_block_label=room_name,
        ),
        build_live_number_row(
            ctx,
            "lung_room_max_temp",
            source_mapping=d,
            subentry_id=sid,
            decimals=1,
            sub_block_id=sid,
            sub_block_label=room_name,
        ),
    ]

    # Match number.py's ventilation capability gate via opt_str so whitespace/non-strings never pass.
    has_vent = opt_str(d.get(CONF_ROOM_VENTILATION_ENTITY)) is not None
    if has_vent:
        rows.append(
            build_live_number_row(
                ctx,
                "lung_room_min_ventilation",
                source_mapping=d,
                subentry_id=sid,
                decimals=0,
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )
        rows.append(
            build_live_number_row(
                ctx,
                "lung_room_max_ventilation",
                source_mapping=d,
                subentry_id=sid,
                decimals=0,
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    rows.extend(
        _build_lung_room_quiet_rows(ctx, d, sid=sid, room_name=room_name, has_vent=has_vent)
    )

    if has_vent:
        rows.append(_build_lung_room_ventilation_physics_row(ctx, d, sid=sid, room_name=room_name))

    rows.append(_build_lung_room_standby_policy_row(ctx, d, sid=sid, room_name=room_name))

    if (win_row := _build_lung_room_windows_row(ctx, d, sid=sid, room_name=room_name)) is not None:
        rows.append(win_row)

    if (
        fire_row := _build_lung_room_fire_detectors_row(ctx, d, sid=sid, room_name=room_name)
    ) is not None:
        rows.append(fire_row)

    return finalize_group(
        GROUP_SPEC_BY_KEY["lung_room"],
        hub=ctx.hub,
        configured=True,
        rows=rows,
        room_key=room_key,
        shared_tents=peers if len(peers) >= 2 else None,
    )


def _build_irrigation_vwc_row(
    ctx: EntryHubCtx,
    data: Mapping[str, object],
    *,
    sid: str,
    zone_name: str,
    sub_prof: SubstrateProfile,
) -> SettingsRowItem | None:
    """Build the VWC sensor and dryback corridor row when a probe or valid custom band exists."""
    vwc_eid = opt_str(data.get(CONF_SOIL_MOISTURE_SENSOR))
    custom_lo = opt_float(data.get(CONF_CUSTOM_VWC_LOW_PCT))
    custom_hi = opt_float(data.get(CONF_CUSTOM_VWC_HIGH_PCT))
    # Validate custom bounds against engine rules so inverted/out-of-range pairs never show active.
    custom_band = (
        (custom_lo + 0.0, custom_hi + 0.0)
        if (
            custom_lo is not None
            and custom_hi is not None
            and has_custom_vwc_band(custom_lo, custom_hi)
        )
        else None
    )
    if vwc_eid is None and custom_band is None:
        return None

    pct_suffix = f"{t(ctx.lang, 'format.percent_space')}%"
    band_lo, band_hi = (
        custom_band
        if custom_band is not None
        else (sub_prof.veg_vwc_pct.low, sub_prof.veg_vwc_pct.high)
    )
    band_str = f"{format_band(band_lo, band_hi, ctx.lang, decimals=0)}{pct_suffix}"
    vwc_val = (
        f"{friendly_entity_name(ctx.hass, vwc_eid)} · {band_str}"
        if vwc_eid is not None
        else band_str
    )
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="irrigation_zone_vwc",
        row_id=f"{ctx.entry.entry_id}:irr:{sid}:vwc",
        value_display=vwc_val,
        default_display=(
            f"{format_band(sub_prof.veg_vwc_pct.low, sub_prof.veg_vwc_pct.high, ctx.lang, decimals=0)}"
            f"{pct_suffix}"
        ),
        is_modified=custom_band is not None,
        effective_hint=(
            str(ctx.hub["hints"]["custom_vwc_active"]) if custom_band is not None else None
        ),
        extra_keywords=vwc_eid or "",
        sub_block_id=sid,
        sub_block_label=zone_name,
    )


def _build_irrigation_watchdogs_row(
    ctx: EntryHubCtx,
    data: Mapping[str, object],
    *,
    sid: str,
    zone_name: str,
    sub_prof: SubstrateProfile,
) -> SettingsRowItem:
    """Build the pulse duration, P0 watchdog, daily cap, and interval summary row."""
    # Compare against the substrate's recommended pulse duration so Coco/Rockwool defaults
    # are not falsely flagged as modified against the global soil fallback.
    default_pulse_s = float(sub_prof.pulse_seconds)
    pulse_s = _bounded_duration_s(data.get(CONF_PULSE_SECONDS), default_pulse_s)
    wd_s = _bounded_duration_s(
        data.get(CONF_MAX_PULSE_WATCHDOG_SECONDS),
        float(DEFAULT_MAX_PULSE_WATCHDOG_SECONDS),
    )
    daily_s = _bounded_duration_s(
        data.get(CONF_DAILY_MAX_SECONDS),
        float(DEFAULT_DAILY_MAX_SECONDS),
    )
    interval_h = _positive_interval_hours(
        data.get(CONF_INTERVAL_HOURS),
        float(DEFAULT_INTERVAL_HOURS),
    )
    is_wd_mod = (
        abs(pulse_s - default_pulse_s) > 1e-6
        or abs(wd_s - DEFAULT_MAX_PULSE_WATCHDOG_SECONDS) > 1e-6
        or abs(daily_s - DEFAULT_DAILY_MAX_SECONDS) > 1e-6
        or abs(interval_h - DEFAULT_INTERVAL_HOURS) > 1e-6
    )
    max_prefix = t(ctx.lang, "format.max_prefix")
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="irrigation_zone_watchdogs",
        row_id=f"{ctx.entry.entry_id}:irr:{sid}:watchdogs",
        value_display=(
            f"{format_unit(pulse_s, 's', ctx.lang, decimals=0)} · "
            f"{max_prefix}{format_unit(wd_s, 's', ctx.lang, decimals=0)} / "
            f"{format_unit(daily_s, 's/d', ctx.lang, decimals=0)} · "
            f"{format_unit(interval_h, 'h', ctx.lang, decimals=0)}"
        ),
        default_display=(
            f"{format_unit(default_pulse_s, 's', ctx.lang, decimals=0)} · "
            f"{max_prefix}{format_unit(DEFAULT_MAX_PULSE_WATCHDOG_SECONDS, 's', ctx.lang, decimals=0)} / "
            f"{format_unit(DEFAULT_DAILY_MAX_SECONDS, 's/d', ctx.lang, decimals=0)} · "
            f"{format_unit(DEFAULT_INTERVAL_HOURS, 'h', ctx.lang, decimals=0)}"
        ),
        is_modified=is_wd_mod,
        sub_block_id=sid,
        sub_block_label=zone_name,
    )


def _build_irrigation_zone_rows(
    ctx: EntryHubCtx,
    sub: ConfigSubentry,
) -> list[SettingsRowItem]:
    """Build all Settings Hub rows for a single Irrigation Zone subentry."""
    d = sub.data
    sid = sub.subentry_id
    zone_name = _subentry_display_name(sub, CONF_ZONE_NAME)
    act_eid = opt_str(d.get(CONF_IRRIGATION_ACTUATOR))
    sub_enum = _safe_str_enum(
        SubstrateType,
        d.get(CONF_SUBSTRATE_TYPE),
        SubstrateType.STANDARD_SOIL,
    )
    sub_prof = get_substrate_profile(sub_enum)
    sub_label = t_or(ctx.lang, f"guide.substrates.{sub_enum.value}.name", sub_enum.value)
    mode_enum = _safe_str_enum(
        IrrigationMode,
        d.get(CONF_IRRIGATION_MODE),
        IrrigationMode.INTERVAL,
    )
    mode_labels: Mapping[str, str] = ctx.hub["enums"]["irrigation_mode"]
    mode_label = mode_labels.get(mode_enum.value, mode_enum.value)
    act_display = (
        friendly_entity_name(ctx.hass, act_eid)
        if act_eid is not None
        else str(ctx.hub["values"]["not_set"])
    )

    rows: list[SettingsRowItem] = [
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="irrigation_zone_mode",
            row_id=f"{ctx.entry.entry_id}:irr:{sid}:mode",
            value_display=f"{act_display} · {sub_label} · {mode_label}",
            is_modified=False,
            extra_keywords=f"{act_eid or ''} {sub_enum.value} {mode_enum.value}".strip(),
            sub_block_id=sid,
            sub_block_label=zone_name,
        )
    ]

    if (
        vwc_row := _build_irrigation_vwc_row(
            ctx, d, sid=sid, zone_name=zone_name, sub_prof=sub_prof
        )
    ) is not None:
        rows.append(vwc_row)

    rows.append(
        _build_irrigation_watchdogs_row(ctx, d, sid=sid, zone_name=zone_name, sub_prof=sub_prof)
    )

    res_eids = _collect_opt_entity_ids(d, _IRRIGATION_RESERVOIR_KEYS)
    if res_eids:
        rows.append(
            build_entity_ref_row(
                ctx,
                "irrigation_zone_reservoir",
                res_eids,
                is_modified=False,
                row_id=f"{ctx.entry.entry_id}:irr:{sid}:reservoir",
                sub_block_id=sid,
                sub_block_label=zone_name,
            )
        )
    return rows


def build_irrigation_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Irrigation Zones subentry Settings Hub group."""
    zones = ctx.entry.runtime_data.coordinator.irrigation_zone_subentries
    if not zones:
        return finalize_group(
            GROUP_SPEC_BY_KEY["irrigation"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="irrigation",
        )
    rows: list[SettingsRowItem] = []
    for sub in zones:
        rows.extend(_build_irrigation_zone_rows(ctx, sub))
    return finalize_group(GROUP_SPEC_BY_KEY["irrigation"], hub=ctx.hub, configured=True, rows=rows)


def build_curing_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Curing Containers subentry Settings Hub group."""
    containers = ctx.entry.runtime_data.coordinator.curing_container_subentries
    if not containers:
        return finalize_group(
            GROUP_SPEC_BY_KEY["curing"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="curing",
        )
    rows: list[SettingsRowItem] = []
    for sub in containers:
        d = sub.data
        sid = sub.subentry_id
        name = _subentry_display_name(sub, CONF_CONTAINER_NAME)
        eids = _collect_opt_entity_ids(d, _CURING_SENSOR_KEYS)
        burp_rh = _plausible_burp_rh(d.get(CONF_BURP_ALERT_RH_PCT))
        rows.append(
            build_entity_ref_row(
                ctx,
                "curing_container_sensor",
                eids,
                is_modified=False,
                row_id=f"{ctx.entry.entry_id}:jar:{sid}:sensor",
                sub_block_id=sid,
                sub_block_label=name,
            )
        )
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="curing_container_burp",
                row_id=f"{ctx.entry.entry_id}:jar:{sid}:burp",
                value_display=format_unit(burp_rh, "%", ctx.lang, decimals=0),
                default_display=format_unit(
                    DEFAULT_CURING_JAR_BURP_RH_PCT, "%", ctx.lang, decimals=0
                ),
                is_modified=abs(burp_rh - DEFAULT_CURING_JAR_BURP_RH_PCT) > 1e-6,
                sub_block_id=sid,
                sub_block_label=name,
            )
        )
    return finalize_group(GROUP_SPEC_BY_KEY["curing"], hub=ctx.hub, configured=True, rows=rows)


def build_device_wiring_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Device Bindings subentry Settings Hub group."""
    bindings = ctx.entry.runtime_data.coordinator.device_binding_subentries
    if not bindings:
        return finalize_group(
            GROUP_SPEC_BY_KEY["device_wiring"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="device_wiring",
        )
    rows: list[SettingsRowItem] = []
    for sub in bindings:
        d = sub.data
        sid = sub.subentry_id
        name = _subentry_display_name(sub, CONF_BINDING_NAME)
        linked = _collect_opt_entity_ids(d, _BINDING_ENTITY_KEYS)
        rows.append(
            build_entity_ref_row(
                ctx,
                "device_binding_row",
                linked,
                is_modified=True,
                row_id=f"{ctx.entry.entry_id}:binding:{sid}",
                label_override=name,
                sub_block_id=sid,
                sub_block_label=name,
            )
        )
    return finalize_group(
        GROUP_SPEC_BY_KEY["device_wiring"], hub=ctx.hub, configured=True, rows=rows
    )
