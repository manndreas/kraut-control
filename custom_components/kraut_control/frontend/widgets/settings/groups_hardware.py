"""Hardware, sensors, climate, safety, and camera/export Settings Hub group builders."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final

from ....advisors.capabilities import (
    has_dimmable_grow_light,
    has_variable_circulation_fan,
    has_variable_exhaust_fan,
)
from ....bindings import (
    get_role_binding,
    get_role_controls,
    get_role_power_sensor,
    has_role_binding,
    iter_stored_device_bindings,
)
from ....cameras import camera_display_label, resolve_configured_cameras
from ....coercion import opt_float, opt_str, safe_float
from ....const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BINDING_POWER_SENSOR,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_RECIPE_NAME,
    CONF_SENSOR_PLACEMENTS,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_LIGHTS_ON_TIME,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_TARGET_MODE,
)
from ....engine import (
    ActuatorRole,
    GeneticsType,
    LightIntensityMode,
    ManualTargetMode,
    OperatingMode,
    SensorPlacement,
)
from ....i18n import format_number, t, t_or, t_section
from ....identifiers import entity_unique_id
from ....settings_catalog import GROWBOX_GROUP_SPECS, SettingGroupSpec
from ...schemas import (
    SettingsEntityControl,
    SettingsGroupPayload,
    SettingsInactiveGroup,
    SettingsRowItem,
    SettingsSelectOption,
)
from ..common import _friendly_name
from .rows_live import (
    EntryHubCtx,
    build_catalog_scalar_row,
    build_live_number_row,
    build_live_switch_row,
    finalize_group,
    fmt_bool,
    fmt_hhmm_str,
    format_entity_list,
    make_row,
    quiet_window_hint,
    read_entity_id_list,
)

GROUP_SPEC_BY_KEY: Final[dict[str, SettingGroupSpec]] = {
    spec.key: spec for spec in GROWBOX_GROUP_SPECS
}


def build_sensors_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Sensors & Placement Settings Hub group."""
    entry = ctx.entry
    temp_ids = read_entity_id_list(entry.data.get(CONF_TEMP_SENSORS))
    rh_ids = read_entity_id_list(entry.data.get(CONF_HUMIDITY_SENSORS))
    placements_raw = entry.options.get(CONF_SENSOR_PLACEMENTS)
    placements = placements_raw if isinstance(placements_raw, Mapping) else {}
    placement_labels: Mapping[str, str] = t_section(ctx.lang, "sensor_placements")

    non_canopy: list[str] = []
    for eid, raw_p in placements.items():
        if isinstance(raw_p, str) and raw_p != SensorPlacement.CANOPY.value:
            p_label = placement_labels.get(raw_p, raw_p)
            non_canopy.append(f"{_friendly_name(ctx.hass, str(eid))}: {p_label}")

    rows = [
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="temp_sensors",
            value_display=format_entity_list(ctx.hass, temp_ids, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(temp_ids),
        ),
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="humidity_sensors",
            value_display=format_entity_list(ctx.hass, rh_ids, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(rh_ids),
        ),
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="sensor_placements",
            value_display=(
                "; ".join(non_canopy) if non_canopy else str(ctx.hub["values"]["all_canopy"])
            ),
            default_display=str(ctx.hub["values"]["all_canopy"]),
            is_modified=bool(non_canopy),
            extra_keywords=" ".join(str(k) for k in placements),
        ),
        build_catalog_scalar_row(ctx, "fusion_strategy"),
    ]
    return finalize_group(
        GROUP_SPEC_BY_KEY["sensors_placement"], hub=ctx.hub, configured=True, rows=rows
    )


def build_light_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Grow Light & Photoperiod Settings Hub group."""
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    light_binding = get_role_binding(entry.data, ActuatorRole.GROW_LIGHT)
    if light_binding is None:
        return finalize_group(
            GROUP_SPEC_BY_KEY["light_photoperiod"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="light_photoperiod",
        )

    linked_eids = [
        e
        for e in (
            light_binding.control,
            light_binding.mode_select,
            light_binding.power_switch,
            light_binding.power_sensor,
        )
        if e
    ]
    genetics_raw = str(entry.data.get(CONF_GENETICS_TYPE, GeneticsType.PHOTOPERIOD.value))
    gen_labels: Mapping[str, str] = ctx.hub["enums"]["genetics_type"]

    lights_on = fmt_hhmm_str(entry.data.get(CONF_LIGHTS_ON_TIME), DEFAULT_LIGHTS_ON_TIME)
    default_lights_on = fmt_hhmm_str(DEFAULT_LIGHTS_ON_TIME, DEFAULT_LIGHTS_ON_TIME)
    shift = coord.resolve_effective_photoperiod().active_shift
    shift_hint: str | None = None
    if shift is not None:
        shift_hint = str(ctx.hub["hints"]["lights_on_shift_active"]).format(
            current=shift.current_time.strftime("%H:%M"),
            target=shift.target_time.strftime("%H:%M"),
        )

    rows: list[SettingsRowItem] = [
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="grow_light",
            value_display=format_entity_list(ctx.hass, linked_eids, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(linked_eids),
        ),
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="genetics_type",
            value_display=gen_labels.get(genetics_raw, genetics_raw),
            default_display=gen_labels.get(GeneticsType.PHOTOPERIOD.value, "Photoperiod"),
            is_modified=genetics_raw != GeneticsType.PHOTOPERIOD.value,
        ),
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="lights_on_time",
            value_display=lights_on,
            default_display=default_lights_on,
            is_modified=lights_on != default_lights_on,
            effective_hint=shift_hint,
            effective_tone="info" if shift_hint else None,
        ),
    ]

    dimmable = has_dimmable_grow_light(coord)
    if dimmable:
        rows.append(
            build_live_number_row(
                ctx, "max_light_intensity", source_mapping=entry.options, decimals=0
            )
        )
        mode_labels: Mapping[str, str] = ctx.hub["enums"]["light_intensity_mode"]
        mode_val = str(
            entry.options.get(OPT_LIGHT_INTENSITY_MODE, LightIntensityMode.MANUAL_PERCENT.value)
        )
        avail_modes = [
            LightIntensityMode.MANUAL_PERCENT.value,
            LightIntensityMode.PHASE_PRESET.value,
        ]
        if entry.options.get(CONF_PPFD_SENSOR):
            avail_modes.append(LightIntensityMode.PPFD_TARGET.value)
        if mode_val not in avail_modes:
            mode_val = LightIntensityMode.MANUAL_PERCENT.value

        mode_uid = entity_unique_id(entry.entry_id, "light_intensity_mode")
        mode_reg = ctx.reg_by_uid.get(mode_uid)
        mode_ctrl: SettingsEntityControl | None = None
        mode_disabled_hint: str | None = None
        if mode_reg is not None:
            mode_disabled = mode_reg.disabled_by is not None
            opts: list[SettingsSelectOption] = [
                {"value": m, "label": mode_labels.get(m, m)} for m in avail_modes
            ]
            mode_ctrl = {
                "entity_id": mode_reg.entity_id,
                "domain": "select",
                "options": opts,
                "disabled_in_registry": mode_disabled,
                "default_value": LightIntensityMode.MANUAL_PERCENT.value,
            }
            if mode_disabled:
                mode_disabled_hint = str(ctx.hub["hints"]["entity_disabled_default"])
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="light_intensity_mode",
                value_display=mode_labels.get(mode_val, mode_val),
                default_display=mode_labels.get(
                    LightIntensityMode.MANUAL_PERCENT.value, "Manual %"
                ),
                is_modified=mode_val != LightIntensityMode.MANUAL_PERCENT.value,
                effective_hint=mode_disabled_hint,
                effective_tone="info" if mode_disabled_hint else None,
                entity_control=mode_ctrl,
            )
        )
        rows.append(
            build_live_number_row(
                ctx, "sunrise_ramp_duration", source_mapping=entry.options, decimals=0
            )
        )
        rows.append(
            build_live_switch_row(ctx, "inspection_dim_enabled", source_mapping=entry.options)
        )

    auto_h = safe_float(entry.options.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON)
    if (
        genetics_raw == GeneticsType.AUTOFLOWER.value
        or abs(auto_h - DEFAULT_AUTOFLOWER_HOURS_ON) > 1e-6
    ):
        rows.append(build_catalog_scalar_row(ctx, "autoflower_hours_on"))

    if dimmable:
        rows.append(build_catalog_scalar_row(ctx, "min_dim_percent"))
        rows.append(build_catalog_scalar_row(ctx, "heat_limited_light_max_cut_pct"))

    return finalize_group(
        GROUP_SPEC_BY_KEY["light_photoperiod"], hub=ctx.hub, configured=True, rows=rows
    )


def build_exhaust_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Exhaust & Carbon Filter Settings Hub group."""
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    exh_binding = get_role_binding(entry.data, ActuatorRole.EXHAUST_FAN)
    if exh_binding is None:
        return finalize_group(
            GROUP_SPEC_BY_KEY["exhaust"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="exhaust",
        )

    linked = [
        e
        for e in (
            exh_binding.control,
            exh_binding.mode_select,
            exh_binding.power_switch,
            exh_binding.power_sensor,
        )
        if e
    ]
    akf = bool(entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED))
    eff_targets = coord.build_effective_targets()
    akf_hint = str(ctx.hub["hints"]["akf_cap_active"]) if eff_targets.akf_rh_cap_active else None

    rows: list[SettingsRowItem] = [
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="exhaust_fan",
            value_display=format_entity_list(ctx.hass, linked, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(linked),
        ),
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="carbon_filter_installed",
            value_display=fmt_bool(akf, ctx.hub),
            default_display=fmt_bool(DEFAULT_CARBON_FILTER_INSTALLED, ctx.hub),
            is_modified=akf != DEFAULT_CARBON_FILTER_INSTALLED,
            effective_hint=akf_hint,
            effective_tone="info" if akf_hint else None,
        ),
    ]
    if has_variable_exhaust_fan(coord):
        rows.append(
            build_live_number_row(
                ctx, "min_exhaust_speed", source_mapping=entry.options, decimals=0
            )
        )
        rows.append(
            build_live_number_row(
                ctx, "max_exhaust_speed", source_mapping=entry.options, decimals=0
            )
        )
    return finalize_group(GROUP_SPEC_BY_KEY["exhaust"], hub=ctx.hub, configured=True, rows=rows)


def build_circulation_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Circulation Fans Settings Hub group."""
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    circ_ids = list(get_role_controls(entry.data, ActuatorRole.CIRCULATION_FAN))
    if not circ_ids:
        return finalize_group(
            GROUP_SPEC_BY_KEY["circulation"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="circulation",
        )
    rows: list[SettingsRowItem] = [
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="circulation_fans",
            value_display=format_entity_list(ctx.hass, circ_ids, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(circ_ids),
        )
    ]
    if has_variable_circulation_fan(coord):
        rows.append(
            build_live_number_row(
                ctx, "min_circulation_speed", source_mapping=entry.options, decimals=0
            )
        )
        rows.append(
            build_live_number_row(
                ctx, "max_circulation_speed", source_mapping=entry.options, decimals=0
            )
        )
        rows.append(
            build_live_switch_row(ctx, "circulation_breeze_variation", source_mapping=entry.options)
        )
    return finalize_group(GROUP_SPEC_BY_KEY["circulation"], hub=ctx.hub, configured=True, rows=rows)


def _build_manual_target_mode_row(
    ctx: EntryHubCtx,
    *,
    inactive_hint: str | None = None,
    inactive_group: SettingsInactiveGroup | None = None,
) -> tuple[SettingsRowItem, ManualTargetMode]:
    """Build the live ``select`` Settings Hub row for ``manual_target_mode``."""
    entry = ctx.entry
    mode_labels: Mapping[str, str] = ctx.hub["enums"]["manual_target_mode"]
    avail_modes = [m.value for m in ManualTargetMode]
    default_mode = ManualTargetMode.TEMP_VPD.value
    mode_val = str(entry.options.get(OPT_MANUAL_TARGET_MODE, default_mode))
    if mode_val not in avail_modes:
        mode_val = default_mode
    active_mode = ManualTargetMode(mode_val)

    mode_uid = entity_unique_id(entry.entry_id, "manual_target_mode")
    mode_reg = ctx.reg_by_uid.get(mode_uid)
    mode_ctrl: SettingsEntityControl | None = None
    mode_disabled_hint: str | None = None
    if mode_reg is not None:
        mode_disabled = mode_reg.disabled_by is not None
        opts: list[SettingsSelectOption] = [
            {"value": m, "label": mode_labels.get(m, m)} for m in avail_modes
        ]
        mode_ctrl = {
            "entity_id": mode_reg.entity_id,
            "domain": "select",
            "options": opts,
            "disabled_in_registry": mode_disabled,
            "default_value": default_mode,
        }
        if mode_disabled:
            mode_disabled_hint = str(ctx.hub["hints"]["entity_disabled_default"])
    hint = mode_disabled_hint or inactive_hint
    return (
        make_row(
            ctx,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="manual_target_mode",
            value_display=mode_labels.get(mode_val, mode_val),
            default_display=mode_labels.get(default_mode, default_mode),
            is_modified=mode_val != default_mode,
            effective_hint=hint,
            effective_tone="info" if hint else None,
            inactive_group=inactive_group,
            entity_control=mode_ctrl,
        ),
        active_mode,
    )


def build_climate_vpd_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Climate, Leaf-VPD & Custom Phase Recipes Settings Hub group."""
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    has_ir = bool(opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR)))
    ir_hint = str(ctx.hub["hints"]["ir_leaf_overrides_offset"]) if has_ir else None
    is_manual = coord.stored_state.operating_mode is OperatingMode.MANUAL
    manual_inactive_hint = (
        None if is_manual else str(ctx.hub["hints"]["manual_targets_only_in_manual_mode"])
    )
    axis_disabled_hint = str(ctx.hub["hints"]["manual_axis_disabled_by_mode"])
    phase_offsets_overridden_hint = (
        str(ctx.hub["hints"]["offsets_overridden_by_manual_mode"]) if is_manual else None
    )
    manual_inactive_group: SettingsInactiveGroup | None = None if is_manual else "manual_targets"
    phase_inactive_group: SettingsInactiveGroup | None = "phase_offsets" if is_manual else None
    leaf_inactive_group: SettingsInactiveGroup | None = "leaf_temp_offsets" if has_ir else None

    mode_row, active_manual_mode = _build_manual_target_mode_row(
        ctx,
        inactive_hint=manual_inactive_hint,
        inactive_group=manual_inactive_group,
    )
    temp_manual_hint = (
        manual_inactive_hint
        if not is_manual
        else (None if active_manual_mode.controls_temperature else axis_disabled_hint)
    )
    rh_manual_hint = (
        manual_inactive_hint
        if not is_manual
        else (None if active_manual_mode.controls_rh else axis_disabled_hint)
    )
    vpd_manual_hint = (
        manual_inactive_hint
        if not is_manual
        else (None if active_manual_mode.controls_vpd else axis_disabled_hint)
    )
    # Only attach mode/axis hints to manual_night_temp_drop when enabled in registry so
    # the default-disabled entity keeps its "disabled in HA" guidance hint.
    night_drop_reg = ctx.reg_by_uid.get(entity_unique_id(entry.entry_id, "manual_night_temp_drop"))
    night_drop_hint = (
        temp_manual_hint
        if (night_drop_reg is not None and night_drop_reg.disabled_by is None)
        else None
    )

    rows: list[SettingsRowItem] = [
        build_live_number_row(
            ctx,
            "day_temp_offset",
            source_mapping=entry.options,
            decimals=1,
            effective_hint=phase_offsets_overridden_hint,
            effective_tone="info" if phase_offsets_overridden_hint else None,
            inactive_group=phase_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "night_temp_offset",
            source_mapping=entry.options,
            decimals=1,
            effective_hint=phase_offsets_overridden_hint,
            effective_tone="info" if phase_offsets_overridden_hint else None,
            inactive_group=phase_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "vpd_offset",
            source_mapping=entry.options,
            decimals=2,
            effective_hint=phase_offsets_overridden_hint,
            effective_tone="info" if phase_offsets_overridden_hint else None,
            inactive_group=phase_inactive_group,
        ),
        mode_row,
        build_live_number_row(
            ctx,
            "manual_target_temp",
            source_mapping=entry.options,
            decimals=1,
            effective_hint=temp_manual_hint,
            effective_tone="info" if temp_manual_hint else None,
            inactive_group=manual_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "manual_target_rh",
            source_mapping=entry.options,
            decimals=0,
            effective_hint=rh_manual_hint,
            effective_tone="info" if rh_manual_hint else None,
            inactive_group=manual_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "manual_target_vpd",
            source_mapping=entry.options,
            decimals=2,
            effective_hint=vpd_manual_hint,
            effective_tone="info" if vpd_manual_hint else None,
            inactive_group=manual_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "manual_night_temp_drop",
            source_mapping=entry.options,
            decimals=1,
            effective_hint=night_drop_hint,
            effective_tone="info" if night_drop_hint else None,
            inactive_group=manual_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "day_leaf_temp_offset",
            source_mapping=entry.options,
            decimals=1,
            effective_hint=ir_hint,
            effective_tone="info" if ir_hint else None,
            inactive_group=leaf_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "night_leaf_temp_offset",
            source_mapping=entry.options,
            decimals=1,
            effective_hint=ir_hint,
            effective_tone="info" if ir_hint else None,
            inactive_group=leaf_inactive_group,
        ),
        build_catalog_scalar_row(ctx, "propagation_dome_used"),
    ]

    active_recipe_id = coord.stored_state.custom_recipe_subentry_id
    for rec_id, sub in coord.custom_recipe_subentries.items():
        d = sub.data
        rec_name = str(d.get(CONF_RECIPE_NAME, sub.title))
        base_phase = str(d.get(CONF_BASE_PHASE, "early_flower"))
        base_label = t_or(ctx.lang, f"phases.{base_phase}", base_phase)
        day_lo = safe_float(d.get(CONF_DAY_TEMP_LOW_C), 22.0)
        day_hi = safe_float(d.get(CONF_DAY_TEMP_HIGH_C), 26.0)
        night_lo = safe_float(d.get(CONF_NIGHT_TEMP_LOW_C), 18.0)
        night_hi = safe_float(d.get(CONF_NIGHT_TEMP_HIGH_C), 21.0)
        rh_lo = safe_float(d.get(CONF_TARGET_RH_LOW_PCT), 45.0)
        rh_hi = safe_float(d.get(CONF_TARGET_RH_HIGH_PCT), 55.0)
        pct_suffix = f"{t(ctx.lang, 'format.percent_space')}%"
        summary = (
            f"{base_label} · {format_number(day_lo, ctx.lang, decimals=1)}–"
            f"{format_number(day_hi, ctx.lang, decimals=1)} °C / "
            f"{format_number(night_lo, ctx.lang, decimals=1)}–"
            f"{format_number(night_hi, ctx.lang, decimals=1)} °C · "
            f"{format_number(rh_lo, ctx.lang, decimals=0)}–"
            f"{format_number(rh_hi, ctx.lang, decimals=0)}{pct_suffix}"
        )
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="phase_recipe",
                row_id=f"{entry.entry_id}:phase_recipe:{rec_id}",
                label_override=rec_name,
                value_display=summary,
                is_modified=True,
                effective_hint=(
                    str(ctx.hub["hints"]["recipe_active"]) if rec_id == active_recipe_id else None
                ),
                effective_tone="ok" if rec_id == active_recipe_id else None,
                sub_block_id=rec_id,
                sub_block_label=rec_name,
            )
        )

    return finalize_group(GROUP_SPEC_BY_KEY["climate_vpd"], hub=ctx.hub, configured=True, rows=rows)


def build_appliances_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Tent Climate Appliances Settings Hub group."""
    entry = ctx.entry
    rows: list[SettingsRowItem] = []
    for role, row_key in (
        (ActuatorRole.HUMIDIFIER, "humidifier"),
        (ActuatorRole.DEHUMIDIFIER, "dehumidifier"),
        (ActuatorRole.HEATER, "heater"),
        (ActuatorRole.COOLER, "cooler"),
    ):
        binding = get_role_binding(entry.data, role)
        if binding is None:
            continue
        linked = [binding.control]
        if (pw := get_role_power_sensor(entry.data, role, entry.options)) is not None:
            linked.append(pw)
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key=row_key,
                value_display=format_entity_list(ctx.hass, linked, ctx.hub),
                is_modified=False,
                extra_keywords=" ".join(linked),
            )
        )
    if not rows:
        return finalize_group(
            GROUP_SPEC_BY_KEY["appliances"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="appliances",
        )
    return finalize_group(GROUP_SPEC_BY_KEY["appliances"], hub=ctx.hub, configured=True, rows=rows)


def build_quiet_hours_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Quiet Hours Settings Hub group."""
    entry = ctx.entry
    has_exhaust = has_role_binding(entry.data, ActuatorRole.EXHAUST_FAN)
    has_circ = has_role_binding(entry.data, ActuatorRole.CIRCULATION_FAN)
    if not (has_exhaust or has_circ):
        return finalize_group(
            GROUP_SPEC_BY_KEY["quiet_hours"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="quiet_hours",
        )

    cfg = entry.runtime_data.coordinator.build_controller_config()
    q_hint, q_tone = quiet_window_hint(
        cfg.quiet_hours_enabled,
        cfg.quiet_hours_start,
        cfg.quiet_hours_end,
        ctx.local_now,
        ctx.hub,
    )

    rows: list[SettingsRowItem] = [
        build_live_switch_row(
            ctx,
            "quiet_hours_enabled",
            source_mapping=entry.options,
            effective_hint=q_hint,
            effective_tone=q_tone,
        ),
        build_catalog_scalar_row(ctx, "quiet_hours_start"),
        build_catalog_scalar_row(ctx, "quiet_hours_end"),
    ]
    if has_exhaust:
        rows.append(build_catalog_scalar_row(ctx, "quiet_max_fan_pct"))
    if has_circ:
        rows.append(build_catalog_scalar_row(ctx, "quiet_max_circulation_pct"))
    return finalize_group(GROUP_SPEC_BY_KEY["quiet_hours"], hub=ctx.hub, configured=True, rows=rows)


def build_auxiliary_safety_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Auxiliary Sensors, Power, Tariff & Safety Settings Hub group."""
    opts = ctx.entry.options
    rows: list[SettingsRowItem] = []

    if ir_eid := opt_str(opts.get(CONF_IR_LEAF_TEMP_SENSOR)):
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="ir_leaf_temp_sensor",
                value_display=_friendly_name(ctx.hass, ir_eid),
                is_modified=True,
                extra_keywords=ir_eid,
            )
        )

    if door_eid := opt_str(opts.get(CONF_TENT_DOOR_SENSOR)):
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="tent_door_sensor",
                value_display=_friendly_name(ctx.hass, door_eid),
                is_modified=True,
                extra_keywords=door_eid,
            )
        )
        rows.append(build_live_switch_row(ctx, "auto_tending_enabled", source_mapping=opts))
        rows.append(build_catalog_scalar_row(ctx, "tent_door_open_delay_seconds"))

    if leak_eid := opt_str(opts.get(CONF_LEAK_SENSOR)):
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="leak_sensor",
                value_display=_friendly_name(ctx.hass, leak_eid),
                is_modified=True,
                extra_keywords=leak_eid,
            )
        )

    if ppfd_eid := opt_str(opts.get(CONF_PPFD_SENSOR)):
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="ppfd_sensor",
                value_display=_friendly_name(ctx.hass, ppfd_eid),
                is_modified=True,
                extra_keywords=ppfd_eid,
            )
        )
        rows.append(build_catalog_scalar_row(ctx, "lux_to_ppfd_factor"))

    # Show nominal_ppfd_umol both alongside a PPFD sensor and when calibrated standalone without one.
    if ppfd_eid is not None or opt_float(opts.get(CONF_NOMINAL_PPFD_UMOL)) is not None:
        rows.append(build_catalog_scalar_row(ctx, "nominal_ppfd_umol"))

    if co2_eid := opt_str(opts.get(CONF_CO2_SENSOR)):
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="co2_sensor",
                value_display=_friendly_name(ctx.hass, co2_eid),
                is_modified=True,
                extra_keywords=co2_eid,
            )
        )

    outdoor_eids = [
        eid
        for k in (CONF_OUTDOOR_WEATHER_ENTITY, CONF_OUTDOOR_HUMIDITY_SENSOR)
        if (eid := opt_str(opts.get(k))) is not None
    ]
    if outdoor_eids:
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="outdoor_sensors",
                value_display=format_entity_list(ctx.hass, outdoor_eids, ctx.hub),
                is_modified=True,
                extra_keywords=" ".join(outdoor_eids),
            )
        )

    if ai_eid := opt_str(opts.get(CONF_AI_TASK_ENTITY)):
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="ai_task_entity",
                value_display=_friendly_name(ctx.hass, ai_eid),
                is_modified=True,
                extra_keywords=ai_eid,
            )
        )

    # Collect main tent power meter plus per-device binding power sensors (stored & subentries).
    power_eids: list[str] = []
    if main_pw := opt_str(opts.get(CONF_POWER_SENSOR)):
        power_eids.append(main_pw)
    for binding in iter_stored_device_bindings(ctx.entry.data):
        if binding.power_sensor and binding.power_sensor not in power_eids:
            power_eids.append(binding.power_sensor)
    for sub in ctx.entry.runtime_data.coordinator.device_binding_subentries:
        if (
            sub_pw := opt_str(sub.data.get(CONF_BINDING_POWER_SENSOR))
        ) is not None and sub_pw not in power_eids:
            power_eids.append(sub_pw)
    if power_eids:
        rows.append(
            make_row(
                ctx,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="power_sensors",
                value_display=format_entity_list(ctx.hass, power_eids, ctx.hub),
                is_modified=True,
                extra_keywords=" ".join(power_eids),
            )
        )

    rows.append(build_catalog_scalar_row(ctx, "electricity_price_per_kwh"))
    rows.append(build_catalog_scalar_row(ctx, "manual_hold_minutes"))
    return finalize_group(
        GROUP_SPEC_BY_KEY["auxiliary_safety"], hub=ctx.hub, configured=True, rows=rows
    )


def build_camera_export_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Camera & Run Export Settings Hub group (always exposing auto-export controls)."""
    opts = ctx.entry.options
    cameras = resolve_configured_cameras(opts)
    rows: list[SettingsRowItem] = []

    if cameras:
        cam_labels = [camera_display_label(ctx.hass, cam) for cam in cameras]
        cam_display = (
            cam_labels[0]
            if len(cameras) == 1
            else str(ctx.hub["values"]["cameras_count"]).format(
                count=len(cameras),
                names=", ".join(cam_labels),
            )
        )
        cam_keywords = " ".join(
            part
            for cam, lbl in zip(cameras, cam_labels, strict=True)
            for part in (cam.entity_id, lbl)
        )
        rows.extend(
            (
                make_row(
                    ctx,
                    hub=ctx.hub,
                    en_hub=ctx.en_hub,
                    key="tent_camera",
                    value_display=cam_display,
                    is_modified=True,
                    extra_keywords=cam_keywords,
                ),
                build_catalog_scalar_row(ctx, "camera_view"),
                build_catalog_scalar_row(ctx, "camera_snapshots_per_day"),
                build_catalog_scalar_row(ctx, "camera_timelapse_gif"),
            )
        )

    rows.extend(
        (
            build_catalog_scalar_row(ctx, "auto_export_on_finish"),
            build_catalog_scalar_row(ctx, "auto_export_format"),
        )
    )
    return finalize_group(
        GROUP_SPEC_BY_KEY["camera_export"], hub=ctx.hub, configured=True, rows=rows
    )
