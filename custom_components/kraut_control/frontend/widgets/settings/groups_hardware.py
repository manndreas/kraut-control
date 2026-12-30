"""Hardware, sensors, climate, safety, and camera/export Settings Hub group builders."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from types import MappingProxyType
from typing import Final

from homeassistant.config_entries import ConfigSubentry

from ....advisors.capabilities import (
    has_dimmable_grow_light,
    has_variable_circulation_fan,
    has_variable_exhaust_fan,
)
from ....bindings import (
    DeviceBinding,
    collect_entry_power_sensors,
    get_role_binding,
    get_role_power_sensor,
    has_role_binding,
)
from ....cameras import camera_display_label, resolve_configured_cameras
from ....coercion import opt_float, opt_str, safe_enum, safe_float
from ....const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_FIRE_DETECTORS,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PPFD_SENSOR,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_LIGHTS_ON_TIME,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_TARGET_MODE,
)
from ....coordinator.config import profile_from_recipe_subentry
from ....engine import (
    ActuatorRole,
    GeneticsType,
    LightIntensityMode,
    ManualTargetMode,
    OperatingMode,
    SensorPlacement,
)
from ....i18n import format_band, t, t_or, t_section
from ....identifiers import custom_recipe_label, entity_unique_id, friendly_entity_name
from ....settings_catalog import GROWBOX_GROUP_SPECS, SettingGroupSpec, get_setting_spec
from ...schemas import (
    SettingsGroupPayload,
    SettingsHintTone,
    SettingsInactiveGroup,
    SettingsRowItem,
)
from .rows_live import (
    EntryHubCtx,
    build_catalog_scalar_row,
    build_entity_ref_row,
    build_live_number_row,
    build_live_select_row,
    build_live_switch_row,
    finalize_group,
    fmt_bool,
    fmt_hhmm_str,
    make_row,
    quiet_window_hint,
    read_entity_id_list,
)

__all__ = [
    "GROUP_SPEC_BY_KEY",
    "build_appliances_group",
    "build_auxiliary_safety_group",
    "build_camera_export_group",
    "build_circulation_group",
    "build_climate_vpd_group",
    "build_exhaust_group",
    "build_light_group",
    "build_quiet_hours_group",
    "build_sensors_group",
]

GROUP_SPEC_BY_KEY: Final[Mapping[str, SettingGroupSpec]] = MappingProxyType(
    {spec.key: spec for spec in GROWBOX_GROUP_SPECS}
)

_APPLIANCE_ROLE_ROWS: Final[tuple[tuple[ActuatorRole, str], ...]] = (
    (ActuatorRole.HUMIDIFIER, "humidifier"),
    (ActuatorRole.DEHUMIDIFIER, "dehumidifier"),
    (ActuatorRole.HEATER, "heater"),
    (ActuatorRole.COOLER, "cooler"),
)

_OUTDOOR_OPTION_KEYS: Final[tuple[str, ...]] = (
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
)


def _strict_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _build_bool_scalar_row(ctx: EntryHubCtx, key: str) -> SettingsRowItem:
    """Build a boolean catalog scalar row with strict-bool option coercion."""
    spec = get_setting_spec(key)
    # Match coordinator/config.py strict-bool parsing so strings like "false" never render On.
    val = _strict_bool(ctx.entry.options.get(spec.option_key), bool(spec.default))
    return build_catalog_scalar_row(ctx, key, source_mapping={spec.option_key: val})


def _build_strict_switch_row(
    ctx: EntryHubCtx,
    key: str,
    *,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
) -> SettingsRowItem:
    """Build a live switch row with strict-bool option coercion."""
    spec = get_setting_spec(key)
    val = _strict_bool(ctx.entry.options.get(spec.option_key), bool(spec.default))
    return build_live_switch_row(
        ctx,
        key,
        source_mapping={spec.option_key: val},
        effective_hint=effective_hint,
        effective_tone=effective_tone,
    )


def _dedup_entity_ids(raw_ids: Iterable[object]) -> list[str]:
    """Return stripped non-empty entity IDs deduplicated case-insensitively in order."""
    ids: list[str] = []
    seen: set[str] = set()
    for raw in raw_ids:
        eid = opt_str(raw)
        if eid is None or (norm := eid.lower()) in seen:
            continue
        seen.add(norm)
        ids.append(eid)
    return ids


def _resolved_role_binding(ctx: EntryHubCtx, role: ActuatorRole) -> DeviceBinding | None:
    """Return the resolved ``DeviceBinding`` for ``role``, falling back to stored data."""
    for binding in ctx.resolved_bindings().bindings:
        if binding.role is role:
            return binding
    return get_role_binding(ctx.entry.data, role)


def _binding_entity_ids(
    binding: DeviceBinding,
    *,
    extra_entity_id: object = None,
) -> list[str]:
    return _dedup_entity_ids(
        (
            binding.control,
            binding.mode_select,
            binding.power_switch,
            binding.power_sensor,
            extra_entity_id,
        )
    )


def _summarize_sensor_placements(
    ctx: EntryHubCtx,
    raw_placements: object,
) -> tuple[list[str], list[str]]:
    """Collect non-canopy placement labels and valid entity-ID keywords."""
    if not isinstance(raw_placements, Mapping):
        return [], []
    placement_labels: Mapping[str, str] = t_section(ctx.lang, "sensor_placements")
    non_canopy: list[str] = []
    keywords: list[str] = []
    for raw_eid, raw_p in raw_placements.items():
        eid = opt_str(raw_eid)
        if eid is None:
            continue
        keywords.append(eid)
        placement = opt_str(raw_p)
        if placement is None:
            continue
        norm_p = placement.lower()
        if norm_p != SensorPlacement.CANOPY.value:
            p_label = placement_labels.get(norm_p, placement)
            non_canopy.append(f"{friendly_entity_name(ctx.hass, eid)}: {p_label}")
    return non_canopy, keywords


def build_sensors_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Sensors & Placement Settings Hub group."""
    entry = ctx.entry
    temp_ids = _dedup_entity_ids(read_entity_id_list(entry.data.get(CONF_TEMP_SENSORS)))
    rh_ids = _dedup_entity_ids(read_entity_id_list(entry.data.get(CONF_HUMIDITY_SENSORS)))
    non_canopy, placement_keywords = _summarize_sensor_placements(
        ctx, entry.options.get(CONF_SENSOR_PLACEMENTS)
    )

    rows = [
        build_entity_ref_row(ctx, "temp_sensors", temp_ids, is_modified=False),
        build_entity_ref_row(ctx, "humidity_sensors", rh_ids, is_modified=False),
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
            extra_keywords=" ".join(placement_keywords),
        ),
        build_catalog_scalar_row(ctx, "fusion_strategy"),
    ]
    if fire_ids := _dedup_entity_ids(read_entity_id_list(entry.options.get(CONF_FIRE_DETECTORS))):
        rows.append(build_entity_ref_row(ctx, "fire_detectors", fire_ids))
    return finalize_group(
        GROUP_SPEC_BY_KEY["sensors_placement"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_dimmable_light_rows(ctx: EntryHubCtx) -> list[SettingsRowItem]:
    """Build live dimmer controls for a dimmable or stepped grow light."""
    avail_modes = [
        LightIntensityMode.MANUAL_PERCENT.value,
        LightIntensityMode.PHASE_PRESET.value,
    ]
    if opt_str(ctx.entry.options.get(CONF_PPFD_SENSOR)) is not None:
        avail_modes.append(LightIntensityMode.PPFD_TARGET.value)
    mode_row, _ = build_live_select_row(
        ctx,
        "light_intensity_mode",
        option_key=OPT_LIGHT_INTENSITY_MODE,
        default_value=LightIntensityMode.MANUAL_PERCENT.value,
        available_options=avail_modes,
    )
    return [
        build_live_number_row(ctx, "max_light_intensity", decimals=0),
        mode_row,
        build_live_number_row(ctx, "sunrise_ramp_duration", decimals=0),
        _build_strict_switch_row(ctx, "inspection_dim_enabled"),
    ]


def build_light_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Grow Light & Photoperiod Settings Hub group."""
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    light_binding = _resolved_role_binding(ctx, ActuatorRole.GROW_LIGHT)
    if light_binding is None:
        return finalize_group(
            GROUP_SPEC_BY_KEY["light_photoperiod"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="light_photoperiod",
        )

    genetics = safe_enum(
        GeneticsType,
        opt_str(entry.data.get(CONF_GENETICS_TYPE)),
        GeneticsType.PHOTOPERIOD,
    )

    lights_on = fmt_hhmm_str(entry.data.get(CONF_LIGHTS_ON_TIME), DEFAULT_LIGHTS_ON_TIME)
    default_lights_on = fmt_hhmm_str(DEFAULT_LIGHTS_ON_TIME, DEFAULT_LIGHTS_ON_TIME)
    shift = coord.resolve_effective_photoperiod(ctx.now_utc, fresh_config=True).active_shift
    shift_hint = (
        str(ctx.hub["hints"]["lights_on_shift_active"]).format(
            current=shift.current_time.strftime("%H:%M"),
            target=shift.target_time.strftime("%H:%M"),
        )
        if shift is not None
        else None
    )

    rows: list[SettingsRowItem] = [
        build_entity_ref_row(
            ctx,
            "grow_light",
            _binding_entity_ids(light_binding),
            is_modified=False,
            label_override=light_binding.name,
        ),
        build_catalog_scalar_row(
            ctx,
            "genetics_type",
            source_mapping={CONF_GENETICS_TYPE: genetics.value},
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
        ),
    ]

    dimmable = has_dimmable_grow_light(coord)
    if dimmable:
        rows.extend(_build_dimmable_light_rows(ctx))

    auto_h = safe_float(entry.options.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON)
    if genetics is GeneticsType.AUTOFLOWER or abs(auto_h - DEFAULT_AUTOFLOWER_HOURS_ON) > 1e-6:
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
    exh_binding = _resolved_role_binding(ctx, ActuatorRole.EXHAUST_FAN)
    if exh_binding is None:
        return finalize_group(
            GROUP_SPEC_BY_KEY["exhaust"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="exhaust",
        )

    akf = _strict_bool(
        entry.data.get(CONF_CARBON_FILTER_INSTALLED), DEFAULT_CARBON_FILTER_INSTALLED
    )
    eff_targets = coord.build_effective_targets()
    akf_hint = str(ctx.hub["hints"]["akf_cap_active"]) if eff_targets.akf_rh_cap_active else None

    rows: list[SettingsRowItem] = [
        build_entity_ref_row(
            ctx,
            "exhaust_fan",
            _binding_entity_ids(exh_binding),
            is_modified=False,
            label_override=exh_binding.name,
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
        ),
    ]
    if has_variable_exhaust_fan(coord):
        rows.append(build_live_number_row(ctx, "min_exhaust_speed", decimals=0))
        rows.append(build_live_number_row(ctx, "max_exhaust_speed", decimals=0))
    return finalize_group(GROUP_SPEC_BY_KEY["exhaust"], hub=ctx.hub, configured=True, rows=rows)


def build_circulation_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Circulation Fans Settings Hub group."""
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    resolution = ctx.resolved_bindings()
    circ_bindings = [b for b in resolution.bindings if b.role is ActuatorRole.CIRCULATION_FAN]
    if not circ_bindings:
        return finalize_group(
            GROUP_SPEC_BY_KEY["circulation"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="circulation",
        )

    circ_ambig_eids = list(
        dict.fromkeys(
            eid
            for grp in resolution.ambiguous_groups
            if grp.role is ActuatorRole.CIRCULATION_FAN
            for eid in grp.entity_ids
        )
    )
    ambig_hint: str | None = (
        str(ctx.hub["hints"]["wiring_ambiguous_circulation"]).format(count=len(circ_ambig_eids))
        if circ_ambig_eids
        else None
    )
    ambig_tone: SettingsHintTone | None = "warn" if ambig_hint is not None else None

    has_rich_fan = any(
        b.name is not None
        or b.mode_select is not None
        or b.power_switch is not None
        or b.power_sensor is not None
        for b in circ_bindings
    )
    rows: list[SettingsRowItem] = []
    if has_rich_fan:
        ambig_lower = {eid.lower() for eid in circ_ambig_eids}
        hint_target_idx = next(
            (i for i, b in enumerate(circ_bindings) if b.control.lower() in ambig_lower),
            0,
        )
        for idx, binding in enumerate(circ_bindings):
            rows.append(
                build_entity_ref_row(
                    ctx,
                    "circulation_fans",
                    _binding_entity_ids(binding),
                    is_modified=False,
                    row_id=f"{entry.entry_id}:circulation_fan:{idx}",
                    label_override=opt_str(binding.name)
                    or friendly_entity_name(ctx.hass, binding.control),
                    effective_hint=ambig_hint if idx == hint_target_idx else None,
                    effective_tone=ambig_tone if idx == hint_target_idx else None,
                )
            )
    else:
        rows.append(
            build_entity_ref_row(
                ctx,
                "circulation_fans",
                [b.control for b in circ_bindings],
                is_modified=False,
                effective_hint=ambig_hint,
                effective_tone=ambig_tone,
            )
        )
    if has_variable_circulation_fan(coord):
        rows.extend(
            (
                build_live_number_row(ctx, "min_circulation_speed", decimals=0),
                build_live_number_row(ctx, "max_circulation_speed", decimals=0),
                _build_strict_switch_row(ctx, "circulation_breeze_variation"),
            )
        )
    return finalize_group(GROUP_SPEC_BY_KEY["circulation"], hub=ctx.hub, configured=True, rows=rows)


def _manual_axis_hint(
    *,
    is_manual: bool,
    axis_enabled: bool,
    manual_inactive_hint: str | None,
    axis_disabled_hint: str,
) -> str | None:
    if not is_manual:
        return manual_inactive_hint
    return None if axis_enabled else axis_disabled_hint


def _build_phase_recipe_row(
    ctx: EntryHubCtx,
    rec_id: str,
    sub: ConfigSubentry,
    *,
    active_recipe_id: str | None,
    pct_suffix: str,
) -> SettingsRowItem:
    """Build one custom phase-recipe summary row using the controller's resolved bands."""
    profile = profile_from_recipe_subentry(sub)
    rec_name = custom_recipe_label(sub)
    base_label = t_or(ctx.lang, f"phases.{profile.phase.value}", profile.phase.value)
    day_band = format_band(profile.day_temp_c.low, profile.day_temp_c.high, ctx.lang, decimals=1)
    night_band = format_band(
        profile.night_temp_c.low, profile.night_temp_c.high, ctx.lang, decimals=1
    )
    rh_band = format_band(
        profile.target_rh_pct.low, profile.target_rh_pct.high, ctx.lang, decimals=0
    )
    is_active = rec_id == active_recipe_id
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key="phase_recipe",
        row_id=f"{ctx.entry.entry_id}:phase_recipe:{rec_id}",
        label_override=rec_name,
        value_display=f"{base_label} · {day_band} °C / {night_band} °C · {rh_band}{pct_suffix}",
        is_modified=True,
        effective_hint=str(ctx.hub["hints"]["recipe_active"]) if is_active else None,
        effective_tone="ok" if is_active else None,
        sub_block_id=rec_id,
        sub_block_label=rec_name,
    )


def build_climate_vpd_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Climate, Leaf-VPD & Custom Phase Recipes Settings Hub group."""
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    has_ir = opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR)) is not None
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

    mode_row, mode_val = build_live_select_row(
        ctx,
        "manual_target_mode",
        option_key=OPT_MANUAL_TARGET_MODE,
        default_value=ManualTargetMode.TEMP_VPD.value,
        available_options=[m.value for m in ManualTargetMode],
        effective_hint=manual_inactive_hint,
        inactive_group=manual_inactive_group,
    )
    active_manual_mode = ManualTargetMode(mode_val)
    temp_manual_hint = _manual_axis_hint(
        is_manual=is_manual,
        axis_enabled=active_manual_mode.controls_temperature,
        manual_inactive_hint=manual_inactive_hint,
        axis_disabled_hint=axis_disabled_hint,
    )
    rh_manual_hint = _manual_axis_hint(
        is_manual=is_manual,
        axis_enabled=active_manual_mode.controls_rh,
        manual_inactive_hint=manual_inactive_hint,
        axis_disabled_hint=axis_disabled_hint,
    )
    vpd_manual_hint = _manual_axis_hint(
        is_manual=is_manual,
        axis_enabled=active_manual_mode.controls_vpd,
        manual_inactive_hint=manual_inactive_hint,
        axis_disabled_hint=axis_disabled_hint,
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
            decimals=1,
            effective_hint=phase_offsets_overridden_hint,
            inactive_group=phase_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "night_temp_offset",
            decimals=1,
            effective_hint=phase_offsets_overridden_hint,
            inactive_group=phase_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "vpd_offset",
            decimals=2,
            effective_hint=phase_offsets_overridden_hint,
            inactive_group=phase_inactive_group,
        ),
        mode_row,
        build_live_number_row(
            ctx,
            "manual_target_temp",
            decimals=1,
            effective_hint=temp_manual_hint,
            inactive_group=manual_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "manual_target_rh",
            decimals=0,
            effective_hint=rh_manual_hint,
            inactive_group=manual_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "manual_target_vpd",
            decimals=2,
            effective_hint=vpd_manual_hint,
            inactive_group=manual_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "manual_night_temp_drop",
            decimals=1,
            effective_hint=night_drop_hint,
            inactive_group=manual_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "day_leaf_temp_offset",
            decimals=1,
            effective_hint=ir_hint,
            inactive_group=leaf_inactive_group,
        ),
        build_live_number_row(
            ctx,
            "night_leaf_temp_offset",
            decimals=1,
            effective_hint=ir_hint,
            inactive_group=leaf_inactive_group,
        ),
        _build_bool_scalar_row(ctx, "propagation_dome_used"),
    ]

    active_recipe_id = coord.stored_state.custom_recipe_subentry_id
    pct_suffix = f"{t(ctx.lang, 'format.percent_space')}%"
    for rec_id, sub in coord.custom_recipe_subentries.items():
        rows.append(
            _build_phase_recipe_row(
                ctx,
                rec_id,
                sub,
                active_recipe_id=active_recipe_id,
                pct_suffix=pct_suffix,
            )
        )

    return finalize_group(GROUP_SPEC_BY_KEY["climate_vpd"], hub=ctx.hub, configured=True, rows=rows)


def build_appliances_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Tent Climate Appliances Settings Hub group."""
    entry = ctx.entry
    rows: list[SettingsRowItem] = []
    for role, row_key in _APPLIANCE_ROLE_ROWS:
        binding = _resolved_role_binding(ctx, role)
        if binding is None:
            continue
        linked = _binding_entity_ids(
            binding,
            extra_entity_id=get_role_power_sensor(entry.data, role, entry.options),
        )
        rows.append(
            build_entity_ref_row(
                ctx,
                row_key,
                linked,
                is_modified=False,
                label_override=binding.name,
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
        _build_strict_switch_row(
            ctx,
            "quiet_hours_enabled",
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


def _append_optional_entity_row(
    ctx: EntryHubCtx,
    rows: list[SettingsRowItem],
    option_key: str,
    row_key: str,
) -> str | None:
    """Append an entity-reference row when ``option_key`` holds a non-blank entity ID."""
    eid = opt_str(ctx.entry.options.get(option_key))
    if eid is not None:
        rows.append(build_entity_ref_row(ctx, row_key, eid))
    return eid


def build_auxiliary_safety_group(ctx: EntryHubCtx) -> SettingsGroupPayload:
    """Build the Auxiliary Sensors, Power, Tariff & Safety Settings Hub group."""
    opts = ctx.entry.options
    rows: list[SettingsRowItem] = []

    _append_optional_entity_row(ctx, rows, CONF_IR_LEAF_TEMP_SENSOR, "ir_leaf_temp_sensor")

    if _append_optional_entity_row(ctx, rows, CONF_TENT_DOOR_SENSOR, "tent_door_sensor"):
        rows.extend(
            (
                _build_strict_switch_row(ctx, "auto_tending_enabled"),
                build_catalog_scalar_row(ctx, "tent_door_open_delay_seconds"),
            )
        )

    _append_optional_entity_row(ctx, rows, CONF_LEAK_SENSOR, "leak_sensor")

    ppfd_eid = _append_optional_entity_row(ctx, rows, CONF_PPFD_SENSOR, "ppfd_sensor")
    if ppfd_eid is not None:
        rows.append(build_catalog_scalar_row(ctx, "lux_to_ppfd_factor"))

    # Show nominal_ppfd_umol alongside a PPFD sensor or when calibrated standalone (>0).
    nominal_ppfd = opt_float(opts.get(CONF_NOMINAL_PPFD_UMOL))
    if ppfd_eid is not None or (nominal_ppfd is not None and nominal_ppfd > 0.0):
        rows.append(build_catalog_scalar_row(ctx, "nominal_ppfd_umol"))

    _append_optional_entity_row(ctx, rows, CONF_CO2_SENSOR, "co2_sensor")

    if outdoor_eids := _dedup_entity_ids(opts.get(k) for k in _OUTDOOR_OPTION_KEYS):
        rows.append(build_entity_ref_row(ctx, "outdoor_sensors", outdoor_eids))

    _append_optional_entity_row(ctx, rows, CONF_AI_TASK_ENTITY, "ai_task_entity")

    if power_eids := collect_entry_power_sensors(ctx.entry):
        rows.append(build_entity_ref_row(ctx, "power_sensors", power_eids))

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
            dict.fromkeys(
                part
                for cam, lbl in zip(cameras, cam_labels, strict=True)
                for part in (cam.entity_id, lbl)
            )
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
                _build_bool_scalar_row(ctx, "camera_timelapse_gif"),
            )
        )

    rows.extend(
        (
            _build_bool_scalar_row(ctx, "auto_export_on_finish"),
            build_catalog_scalar_row(ctx, "auto_export_format"),
        )
    )
    return finalize_group(
        GROUP_SPEC_BY_KEY["camera_export"], hub=ctx.hub, configured=True, rows=rows
    )
