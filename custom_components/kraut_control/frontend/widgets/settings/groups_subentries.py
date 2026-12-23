"""Subentry-backed Settings Hub group builders (lung room, irrigation, curing, device wiring)."""

from __future__ import annotations

import math
from collections.abc import Mapping

from homeassistant.config_entries import ConfigSubentry

from ....coercion import safe_enum, safe_float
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
    IRRIGATION_MODE_INTERVAL,
)
from ....engine import SubstrateType, get_substrate_profile
from ....i18n import format_number, t, t_or
from ....identifiers import config_entry_unique_id, entry_display_name
from ...schemas import SettingsGroupPayload, SettingsRowItem
from ..common import _friendly_name
from .groups_hardware import GROUP_SPEC_BY_KEY
from .rows_live import (
    EntryHubCtx,
    build_live_number_row,
    build_live_switch_row,
    finalize_group,
    fmt_hhmm_str,
    fmt_num_unit,
    format_entity_list,
    make_row,
    quiet_window_hint,
    read_entity_id_list,
    resolve_switch_control,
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
    room_name = str(d.get(CONF_ROOM_NAME, sub.title))
    room_key = config_entry_unique_id(room_name)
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

    has_vent = bool(d.get(CONF_ROOM_VENTILATION_ENTITY))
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

    lr_quiet_ctrl, _ = resolve_switch_control(ctx, "lung_room_quiet_hours_enabled", subentry_id=sid)
    if lr_quiet_ctrl is not None:
        cfg = coord.build_controller_config()
        lq_hint, lq_tone = quiet_window_hint(
            cfg.lung_room_quiet_hours_enabled,
            cfg.lung_room_quiet_hours_start,
            cfg.lung_room_quiet_hours_end,
            ctx.local_now,
            ctx.hub,
        )
        rows.append(
            build_live_switch_row(
                ctx,
                "lung_room_quiet_hours_enabled",
                source_mapping=d,
                subentry_id=sid,
                effective_hint=lq_hint,
                effective_tone=lq_tone,
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )
        if has_vent:
            rows.append(
                build_live_number_row(
                    ctx,
                    "lung_room_quiet_max_ventilation",
                    source_mapping=d,
                    subentry_id=sid,
                    decimals=0,
                    sub_block_id=sid,
                    sub_block_label=room_name,
                )
            )
        l_start = fmt_hhmm_str(d.get(CONF_LUNG_ROOM_QUIET_HOURS_START), DEFAULT_QUIET_HOURS_START)
        l_end = fmt_hhmm_str(d.get(CONF_LUNG_ROOM_QUIET_HOURS_END), DEFAULT_QUIET_HOURS_END)
        pause_app = bool(d.get(CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES, False))
        def_win = f"{DEFAULT_QUIET_HOURS_START[:5]}–{DEFAULT_QUIET_HOURS_END[:5]}"
        win_val = f"{l_start}–{l_end}"
        if pause_app:
            win_val = f"{win_val} · {ctx.hub['values']['pause_appliances']}"
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="lung_room_quiet_window",
                value_display=win_val,
                default_display=def_win,
                is_modified=(f"{l_start}–{l_end}" != def_win or pause_app),
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    if has_vent:
        rec_raw = str(d.get(CONF_VENTILATION_RECOVERY_TYPE, DEFAULT_VENTILATION_RECOVERY_TYPE))
        rec_labels: Mapping[str, str] = ctx.hub["enums"]["ventilation_recovery_type"]
        bypass = bool(d.get(CONF_VENTILATION_SUMMER_BYPASS, DEFAULT_VENTILATION_SUMMER_BYPASS))
        odor_np = bool(
            d.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED, DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED)
        )
        odor_off = safe_float(
            d.get(CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT),
            DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        )
        parts = [rec_labels.get(rec_raw, rec_raw)]
        if bypass:
            parts.append(str(ctx.hub["values"]["summer_bypass"]))
        if odor_np:
            parts.append(
                str(ctx.hub["values"]["odor_neg_pressure"]).format(
                    pct=format_number(odor_off, ctx.lang, decimals=0)
                )
            )
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="lung_room_ventilation_physics",
                value_display=" · ".join(parts),
                default_display=rec_labels.get(DEFAULT_VENTILATION_RECOVERY_TYPE, "None"),
                is_modified=(rec_raw != DEFAULT_VENTILATION_RECOVERY_TYPE or bypass or odor_np),
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    policy_raw = str(d.get(CONF_STANDBY_RELEASE_POLICY, "release_only"))
    pol_labels: Mapping[str, str] = ctx.hub["enums"]["standby_release_policy"]
    pol_val = pol_labels.get(policy_raw, policy_raw)
    if policy_raw == "apply_baseline_preset":
        preset = str(d.get(CONF_STANDBY_BASELINE_PRESET, DEFAULT_STANDBY_BASELINE_PRESET))
        fan_pct = safe_float(d.get(CONF_STANDBY_BASELINE_FAN_PCT), DEFAULT_STANDBY_BASELINE_FAN_PCT)
        pol_val = f"{pol_val} ({preset} / {fmt_num_unit(fan_pct, '%', ctx.lang, decimals=0)})"
    rows.append(
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="lung_room_standby_policy",
            value_display=pol_val,
            default_display=pol_labels.get("release_only", "Release only"),
            is_modified=policy_raw != "release_only",
            sub_block_id=sid,
            sub_block_label=room_name,
        )
    )

    win_ids = read_entity_id_list(d.get(CONF_WINDOW_SENSORS))
    if win_ids:
        win_delay = safe_float(
            d.get(CONF_WINDOW_OPEN_DELAY_SECONDS), DEFAULT_WINDOW_OPEN_DELAY_SECONDS
        )
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="lung_room_windows",
                value_display=(
                    f"{format_entity_list(ctx.hass, win_ids, ctx.hub)} "
                    f"({format_number(win_delay, ctx.lang, decimals=0)} s)"
                ),
                is_modified=abs(win_delay - DEFAULT_WINDOW_OPEN_DELAY_SECONDS) > 1e-6,
                extra_keywords=" ".join(win_ids),
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    return finalize_group(
        GROUP_SPEC_BY_KEY["lung_room"],
        hub=ctx.hub,
        configured=True,
        rows=rows,
        room_key=room_key,
        shared_tents=peers if len(peers) >= 2 else None,
    )


def _build_irrigation_zone_rows(
    ctx: EntryHubCtx,
    sub: ConfigSubentry,
) -> list[SettingsRowItem]:
    d = sub.data
    sid = sub.subentry_id
    zone_name = str(d.get(CONF_ZONE_NAME, sub.title))
    act_eid = str(d.get(CONF_IRRIGATION_ACTUATOR) or "").strip()
    sub_enum = safe_enum(SubstrateType, d.get(CONF_SUBSTRATE_TYPE), SubstrateType.STANDARD_SOIL)
    sub_prof = get_substrate_profile(sub_enum)
    sub_label = t_or(ctx.lang, f"guide.substrates.{sub_enum.value}.name", sub_enum.value)
    mode_raw = str(d.get(CONF_IRRIGATION_MODE, IRRIGATION_MODE_INTERVAL))
    mode_labels: Mapping[str, str] = ctx.hub["enums"]["irrigation_mode"]
    mode_label = mode_labels.get(mode_raw, mode_raw)

    rows: list[SettingsRowItem] = [
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="irrigation_zone_mode",
            row_id=f"{ctx.entry.entry_id}:irr:{sid}:mode",
            value_display=(
                f"{_friendly_name(ctx.hass, act_eid) if act_eid else ctx.hub['values']['not_set']}"
                f" · {sub_label} · {mode_label}"
            ),
            is_modified=False,
            extra_keywords=f"{act_eid} {sub_enum.value} {mode_raw}",
            sub_block_id=sid,
            sub_block_label=zone_name,
        )
    ]

    vwc_eid = str(d.get(CONF_SOIL_MOISTURE_SENSOR) or "").strip()
    custom_lo = d.get(CONF_CUSTOM_VWC_LOW_PCT)
    custom_hi = d.get(CONF_CUSTOM_VWC_HIGH_PCT)
    custom_band: tuple[float, float] | None = None
    if (
        isinstance(custom_lo, (int, float))
        and not isinstance(custom_lo, bool)
        and isinstance(custom_hi, (int, float))
        and not isinstance(custom_hi, bool)
        and math.isfinite(float(custom_lo))
        and math.isfinite(float(custom_hi))
    ):
        custom_band = (float(custom_lo), float(custom_hi))
    if vwc_eid or custom_band is not None:
        pct_suffix = f"{t(ctx.lang, 'format.percent_space')}%"
        band_lo = custom_band[0] if custom_band is not None else sub_prof.veg_vwc_pct.low
        band_hi = custom_band[1] if custom_band is not None else sub_prof.veg_vwc_pct.high
        band_str = (
            f"{format_number(band_lo, ctx.lang, decimals=0)}–"
            f"{format_number(band_hi, ctx.lang, decimals=0)}{pct_suffix}"
        )
        vwc_val = f"{_friendly_name(ctx.hass, vwc_eid)} · {band_str}" if vwc_eid else band_str
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="irrigation_zone_vwc",
                row_id=f"{ctx.entry.entry_id}:irr:{sid}:vwc",
                value_display=vwc_val,
                default_display=(
                    f"{format_number(sub_prof.veg_vwc_pct.low, ctx.lang, decimals=0)}–"
                    f"{format_number(sub_prof.veg_vwc_pct.high, ctx.lang, decimals=0)}{pct_suffix}"
                ),
                is_modified=custom_band is not None,
                effective_hint=(
                    str(ctx.hub["hints"]["custom_vwc_active"]) if custom_band is not None else None
                ),
                effective_tone="info" if custom_band is not None else None,
                extra_keywords=vwc_eid,
                sub_block_id=sid,
                sub_block_label=zone_name,
            )
        )

    # Compare against the substrate's recommended pulse duration so Coco/Rockwool defaults
    # are not falsely flagged as modified against the global soil fallback.
    default_pulse_s = float(sub_prof.pulse_seconds)
    pulse_s = safe_float(d.get(CONF_PULSE_SECONDS), default_pulse_s)
    wd_s = safe_float(
        d.get(CONF_MAX_PULSE_WATCHDOG_SECONDS), float(DEFAULT_MAX_PULSE_WATCHDOG_SECONDS)
    )
    daily_s = safe_float(d.get(CONF_DAILY_MAX_SECONDS), float(DEFAULT_DAILY_MAX_SECONDS))
    interval_h = safe_float(d.get(CONF_INTERVAL_HOURS), float(DEFAULT_INTERVAL_HOURS))
    is_wd_mod = (
        abs(pulse_s - default_pulse_s) > 1e-6
        or abs(wd_s - DEFAULT_MAX_PULSE_WATCHDOG_SECONDS) > 1e-6
        or abs(daily_s - DEFAULT_DAILY_MAX_SECONDS) > 1e-6
        or abs(interval_h - DEFAULT_INTERVAL_HOURS) > 1e-6
    )
    max_prefix = "max.\u00a0" if ctx.lang == "de" else "max "
    rows.append(
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="irrigation_zone_watchdogs",
            row_id=f"{ctx.entry.entry_id}:irr:{sid}:watchdogs",
            value_display=(
                f"{format_number(pulse_s, ctx.lang, decimals=0)} s · "
                f"{max_prefix}{format_number(wd_s, ctx.lang, decimals=0)} s / "
                f"{format_number(daily_s, ctx.lang, decimals=0)} s/d · "
                f"{format_number(interval_h, ctx.lang, decimals=0)} h"
            ),
            default_display=(
                f"{format_number(default_pulse_s, ctx.lang, decimals=0)} s · "
                f"{max_prefix}{DEFAULT_MAX_PULSE_WATCHDOG_SECONDS} s / "
                f"{DEFAULT_DAILY_MAX_SECONDS} s/d · {DEFAULT_INTERVAL_HOURS} h"
            ),
            is_modified=is_wd_mod,
            sub_block_id=sid,
            sub_block_label=zone_name,
        )
    )

    res_eids = [
        str(d.get(k) or "").strip()
        for k in (
            CONF_RESERVOIR_EMPTY_SENSOR,
            CONF_PUMP_POWER_SENSOR,
            CONF_EC_SENSOR,
            CONF_PH_SENSOR,
            CONF_WATER_TEMP_SENSOR,
        )
        if str(d.get(k) or "").strip()
    ]
    if res_eids:
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="irrigation_zone_reservoir",
                row_id=f"{ctx.entry.entry_id}:irr:{sid}:reservoir",
                value_display=format_entity_list(ctx.hass, res_eids, ctx.hub),
                is_modified=False,
                extra_keywords=" ".join(res_eids),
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
        name = str(d.get(CONF_CONTAINER_NAME, sub.title))
        eids = [
            str(d.get(k) or "").strip()
            for k in (CONF_CONTAINER_HUMIDITY_SENSOR, CONF_CONTAINER_TEMP_SENSOR)
            if str(d.get(k) or "").strip()
        ]
        burp_rh = safe_float(d.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT)
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="curing_container_sensor",
                row_id=f"{ctx.entry.entry_id}:jar:{sid}:sensor",
                value_display=format_entity_list(ctx.hass, eids, ctx.hub),
                is_modified=False,
                extra_keywords=" ".join(eids),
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
                value_display=fmt_num_unit(burp_rh, "%", ctx.lang, decimals=0),
                default_display=fmt_num_unit(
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
        name = str(d.get(CONF_BINDING_NAME, sub.title))
        linked = [
            str(d.get(k) or "").strip()
            for k in (
                CONF_BINDING_CONTROL_ENTITY,
                CONF_BINDING_MODE_SELECT,
                CONF_BINDING_POWER_SWITCH,
                CONF_BINDING_POWER_SENSOR,
            )
            if str(d.get(k) or "").strip()
        ]
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="device_binding_row",
                row_id=f"{ctx.entry.entry_id}:binding:{sid}",
                label_override=name,
                value_display=format_entity_list(ctx.hass, linked, ctx.hub),
                is_modified=True,
                extra_keywords=" ".join(linked),
                sub_block_id=sid,
                sub_block_label=name,
            )
        )
    return finalize_group(
        GROUP_SPEC_BY_KEY["device_wiring"], hub=ctx.hub, configured=True, rows=rows
    )
