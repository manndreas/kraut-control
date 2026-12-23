"""OptionsFlow selector schemas for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final

import probatio as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import UnitOfTemperature, UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector

from ..bindings import binding_domains
from ..cameras import resolve_configured_cameras
from ..coercion import safe_float as _safe_float
from ..const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_CO2_SENSOR,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_EXTRA_CAMERA_2,
    CONF_EXTRA_CAMERA_2_LABEL,
    CONF_EXTRA_CAMERA_3,
    CONF_EXTRA_CAMERA_3_LABEL,
    CONF_EXTRA_CAMERA_4,
    CONF_EXTRA_CAMERA_4_LABEL,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MIN_DIM_PERCENT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_QUIET_HOURS_ENABLED,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA_LABEL,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
    SECTION_ADDITIONAL_CAMERAS,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
)
from ..engine.models import GeneticsType, SensorPlacement
from ..identifiers import friendly_entity_name
from ..settings_catalog import get_numeric_bounds
from ..telemetry import resolve_sensor_placement
from .selectors import (
    catalog_bool_field,
    catalog_number_field,
    catalog_select_field,
    catalog_time_field,
    opt_entity,
    section_defaults,
)

FORM_PRIMARY_CAMERA: Final = "tent_camera"


@dataclass(frozen=True, slots=True)
class SensorPlacementGroup:
    """One physical probe device (or unpaired sensor) in the Sensor Placement options form."""

    field_key: str
    entity_ids: tuple[str, ...]
    default_placement: SensorPlacement


def _clean_sensor_ids(raw: Any) -> list[str]:
    if not isinstance(raw, (list, tuple)):
        return []
    out: list[str] = []
    for item in raw:
        if isinstance(item, str) and (cleaned := item.strip()) and cleaned not in out:
            out.append(cleaned)
    return out


def build_sensor_placement_groups(
    hass: HomeAssistant,
    data: Mapping[str, Any],
    options: Mapping[str, Any],
) -> tuple[SensorPlacementGroup, ...]:
    """Group configured temp/RH sensors by physical HA device for placement assignment."""
    raw_placements = options.get(CONF_SENSOR_PLACEMENTS)
    existing: Mapping[str, Any] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    temp_ids = _clean_sensor_ids(data.get(CONF_TEMP_SENSORS))
    rh_ids = _clean_sensor_ids(data.get(CONF_HUMIDITY_SENSORS))

    defaults_by_entity: dict[str, SensorPlacement] = {}
    for seq in (temp_ids, rh_ids):
        for idx, eid in enumerate(seq):
            defaults_by_entity.setdefault(
                eid,
                resolve_sensor_placement(eid, index=idx, sensor_placements=existing),
            )

    entity_reg = er.async_get(hass)
    device_reg = dr.async_get(hass)
    grouped_ids: dict[tuple[str, str], list[str]] = {}
    group_labels: dict[tuple[str, str], str] = {}

    for eid in (*temp_ids, *rh_ids):
        ent_entry = entity_reg.async_get(eid)
        device_id = ent_entry.device_id if ent_entry is not None else None
        if device_id:
            gkey = ("device", device_id)
            if gkey not in grouped_ids:
                dev_entry = device_reg.async_get(device_id)
                dev_label = (
                    (dev_entry.name_by_user or dev_entry.name) if dev_entry is not None else None
                )
                group_labels[gkey] = (
                    dev_label.strip()
                    if isinstance(dev_label, str) and dev_label.strip()
                    else friendly_entity_name(hass, eid)
                )
                grouped_ids[gkey] = []
        else:
            gkey = ("entity", eid)
            if gkey not in grouped_ids:
                group_labels[gkey] = friendly_entity_name(hass, eid)
                grouped_ids[gkey] = []
        if eid not in grouped_ids[gkey]:
            grouped_ids[gkey].append(eid)

    used_field_keys: set[str] = set()
    groups: list[SensorPlacementGroup] = []
    for gkey, eids in grouped_ids.items():
        base_label = group_labels[gkey]
        if base_label not in used_field_keys:
            field_key = base_label
        else:
            suffix = 2
            while f"{base_label} ({suffix})" in used_field_keys:
                suffix += 1
            field_key = f"{base_label} ({suffix})"
        used_field_keys.add(field_key)
        groups.append(
            SensorPlacementGroup(
                field_key=field_key,
                entity_ids=tuple(eids),
                default_placement=defaults_by_entity[eids[0]],
            )
        )
    return tuple(groups)


def build_options_sensor_placements_schema(
    groups: tuple[SensorPlacementGroup, ...],
) -> vol.Schema:
    """Build dynamic per-device sensor placement selector schema."""
    return vol.Schema(
        {
            vol.Required(
                group.field_key,
                default=group.default_placement.value,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[p.value for p in SensorPlacement],
                    translation_key="sensor_placement",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            )
            for group in groups
        }
    )


def _has_custom_expert_offsets(expert_defaults: Mapping[str, Any]) -> bool:
    return (
        _safe_float(
            expert_defaults.get(CONF_DAY_LEAF_TEMP_OFFSET_C), DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        )
        != DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        or _safe_float(
            expert_defaults.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C), DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        )
        != DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        or _safe_float(expert_defaults.get(CONF_MIN_DIM_PERCENT), DEFAULT_MIN_DIM_PERCENT)
        != DEFAULT_MIN_DIM_PERCENT
        or _safe_float(
            expert_defaults.get(CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT),
            DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        )
        != DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT
    )


def _has_custom_dashboard_export(dash_defaults: Mapping[str, Any]) -> bool:
    return (
        bool(
            dash_defaults.get(
                CONF_REGISTER_SIDEBAR_DASHBOARD,
                DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
            )
        )
        != DEFAULT_REGISTER_SIDEBAR_DASHBOARD
        or bool(dash_defaults.get(CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE))
        != DEFAULT_SHOW_FIELD_GUIDE
        or bool(
            dash_defaults.get(
                CONF_AUTO_EXPORT_ON_FINISH,
                DEFAULT_AUTO_EXPORT_ON_FINISH,
            )
        )
        != DEFAULT_AUTO_EXPORT_ON_FINISH
        or str(dash_defaults.get(CONF_AUTO_EXPORT_FORMAT, DEFAULT_AUTO_EXPORT_FORMAT))
        != DEFAULT_AUTO_EXPORT_FORMAT
    )


def build_options_tuning_schema(
    defaults: Mapping[str, Any],
    *,
    genetics_type: str | None = None,
) -> vol.Schema:
    """Options form 1: Core tuning plus collapsible quiet hours, expert offsets, and dashboard."""
    quiet_defaults = section_defaults(defaults, SECTION_QUIET_HOURS)
    quiet_enabled = bool(quiet_defaults.get(CONF_QUIET_HOURS_ENABLED, False))
    expert_defaults = section_defaults(defaults, SECTION_EXPERT_OFFSETS)
    dash_defaults = section_defaults(defaults, SECTION_DASHBOARD_EXPORT)

    fields: dict[Any, Any] = dict(
        [catalog_select_field("fusion_strategy", defaults, translation_key="fusion_strategy")]
    )
    # Photoperiod tents derive light hours from the active phase; hide the autoflower knob.
    if genetics_type != GeneticsType.PHOTOPERIOD.value:
        fields.update(
            dict([catalog_number_field("autoflower_hours_on", defaults, unit=UnitOfTime.HOURS)])
        )
    fields.update(
        dict(
            [
                catalog_bool_field("propagation_dome_used", defaults),
                catalog_number_field("manual_hold_minutes", defaults, unit=UnitOfTime.MINUTES),
                catalog_number_field("electricity_price_per_kwh", defaults),
            ]
        )
    )
    fields[vol.Optional(SECTION_QUIET_HOURS)] = section(
        vol.Schema(
            dict(
                [
                    catalog_bool_field("quiet_hours_enabled", quiet_defaults),
                    catalog_time_field("quiet_hours_start", quiet_defaults),
                    catalog_time_field("quiet_hours_end", quiet_defaults),
                    catalog_number_field("quiet_max_fan_pct", quiet_defaults, unit="%"),
                    catalog_number_field("quiet_max_circulation_pct", quiet_defaults, unit="%"),
                ]
            )
        ),
        {"collapsed": not quiet_enabled},
    )
    fields[vol.Optional(SECTION_EXPERT_OFFSETS)] = section(
        vol.Schema(
            dict(
                [
                    catalog_number_field(
                        "day_leaf_temp_offset",
                        expert_defaults,
                        unit=UnitOfTemperature.CELSIUS,
                    ),
                    catalog_number_field(
                        "night_leaf_temp_offset",
                        expert_defaults,
                        unit=UnitOfTemperature.CELSIUS,
                    ),
                    catalog_number_field("min_dim_percent", expert_defaults, unit="%"),
                    catalog_number_field(
                        "heat_limited_light_max_cut_pct", expert_defaults, unit="%"
                    ),
                ]
            )
        ),
        {"collapsed": not _has_custom_expert_offsets(expert_defaults)},
    )
    fields[vol.Optional(SECTION_DASHBOARD_EXPORT)] = section(
        vol.Schema(
            dict(
                [
                    catalog_bool_field("register_sidebar_dashboard", dash_defaults),
                    catalog_bool_field("show_field_guide", dash_defaults),
                    catalog_bool_field("auto_export_on_finish", dash_defaults),
                    catalog_select_field(
                        "auto_export_format",
                        dash_defaults,
                        translation_key="export_format",
                    ),
                ]
            )
        ),
        {"collapsed": not _has_custom_dashboard_export(dash_defaults)},
    )
    return vol.Schema(fields)


def build_options_auxiliary_sensors_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Options form 2: Optional IR leaf, door, leak, PPFD, CO2, outdoor, and power sensors."""
    fields: dict[Any, Any] = dict(
        [
            opt_entity(
                CONF_IR_LEAF_TEMP_SENSOR,
                defaults,
                domain="sensor",
                device_class=SensorDeviceClass.TEMPERATURE,
            ),
            opt_entity(CONF_TENT_DOOR_SENSOR, defaults, domain="binary_sensor"),
            catalog_number_field("tent_door_open_delay_seconds", defaults, unit=UnitOfTime.SECONDS),
            opt_entity(CONF_LEAK_SENSOR, defaults, domain="binary_sensor"),
            opt_entity(CONF_PPFD_SENSOR, defaults, domain="sensor"),
            opt_entity(
                CONF_CO2_SENSOR,
                defaults,
                domain="sensor",
                device_class=SensorDeviceClass.CO2,
            ),
            opt_entity(
                CONF_OUTDOOR_WEATHER_ENTITY,
                defaults,
                domain=binding_domains(CONF_OUTDOOR_WEATHER_ENTITY),
            ),
            opt_entity(
                CONF_OUTDOOR_HUMIDITY_SENSOR,
                defaults,
                domain=binding_domains(CONF_OUTDOOR_HUMIDITY_SENSOR),
                device_class=SensorDeviceClass.HUMIDITY,
            ),
            opt_entity(CONF_AI_TASK_ENTITY, defaults, domain="ai_task"),
        ]
    )

    power_defaults = section_defaults(defaults, SECTION_POWER_AND_LUX)
    lux_factor = _safe_float(
        power_defaults.get(CONF_LUX_TO_PPFD_FACTOR),
        DEFAULT_LUX_TO_PPFD_FACTOR,
    )
    nominal_val = _safe_float(power_defaults.get(CONF_NOMINAL_PPFD_UMOL), 0.0)
    has_power_or_lux = bool(
        power_defaults.get(CONF_POWER_SENSOR)
        or nominal_val > 0.0
        or lux_factor != DEFAULT_LUX_TO_PPFD_FACTOR
    )
    power_fields: dict[Any, Any] = dict(
        [
            opt_entity(
                CONF_POWER_SENSOR,
                power_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
            catalog_number_field("lux_to_ppfd_factor", power_defaults),
        ]
    )
    nom_min, nom_max, nom_step = get_numeric_bounds("nominal_ppfd_umol")
    # Use suggested_value instead of default so clearing the box unsets nominal PPFD.
    nom_key = (
        vol.Optional(
            CONF_NOMINAL_PPFD_UMOL,
            description={"suggested_value": nominal_val},
        )
        if nominal_val > 0.0
        else vol.Optional(CONF_NOMINAL_PPFD_UMOL)
    )
    power_fields[nom_key] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=nom_min,
            max=nom_max,
            step=nom_step,
            unit_of_measurement="µmol/m²/s",
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    fields[vol.Optional(SECTION_POWER_AND_LUX)] = section(
        vol.Schema(power_fields),
        {"collapsed": not has_power_or_lux},
    )
    return vol.Schema(fields)


def _opt_label_field(key: str, value: Any) -> tuple[Any, Any]:
    cleaned = value.strip() if isinstance(value, str) else ""
    vol_key = (
        vol.Optional(key, description={"suggested_value": cleaned})
        if cleaned
        else vol.Optional(key)
    )
    return vol_key, selector.TextSelector()


def build_options_camera_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Options form 3: Dedicated native Home Assistant Camera & Timelapse settings."""
    cam_domains = binding_domains(CONF_TENT_CAMERAS)
    raw_extra = defaults.get(SECTION_ADDITIONAL_CAMERAS)
    if isinstance(raw_extra, Mapping):
        primary_defaults: Mapping[str, Any] = defaults
        extra_defaults: Mapping[str, Any] = raw_extra
        primary_label = defaults.get(CONF_TENT_CAMERA_LABEL)
        has_extra = any(
            bool(raw_extra.get(k))
            for k in (CONF_EXTRA_CAMERA_2, CONF_EXTRA_CAMERA_3, CONF_EXTRA_CAMERA_4)
        )
    else:
        cameras = resolve_configured_cameras(defaults)
        primary_defaults = {FORM_PRIMARY_CAMERA: cameras[0].entity_id} if cameras else {}
        primary_label = cameras[0].label if cameras else None
        extra_map: dict[str, Any] = {}
        extra_slots = (
            (CONF_EXTRA_CAMERA_2, CONF_EXTRA_CAMERA_2_LABEL),
            (CONF_EXTRA_CAMERA_3, CONF_EXTRA_CAMERA_3_LABEL),
            (CONF_EXTRA_CAMERA_4, CONF_EXTRA_CAMERA_4_LABEL),
        )
        for cam, (cam_key, lbl_key) in zip(cameras[1:], extra_slots, strict=False):
            extra_map[cam_key] = cam.entity_id
            if cam.label:
                extra_map[lbl_key] = cam.label
        extra_defaults = extra_map
        has_extra = len(cameras) > 1

    fields: dict[Any, Any] = dict(
        [
            opt_entity(FORM_PRIMARY_CAMERA, primary_defaults, domain=cam_domains),
            _opt_label_field(CONF_TENT_CAMERA_LABEL, primary_label),
        ]
    )
    extra_fields: dict[Any, Any] = dict(
        [
            opt_entity(CONF_EXTRA_CAMERA_2, extra_defaults, domain=cam_domains),
            _opt_label_field(
                CONF_EXTRA_CAMERA_2_LABEL, extra_defaults.get(CONF_EXTRA_CAMERA_2_LABEL)
            ),
            opt_entity(CONF_EXTRA_CAMERA_3, extra_defaults, domain=cam_domains),
            _opt_label_field(
                CONF_EXTRA_CAMERA_3_LABEL, extra_defaults.get(CONF_EXTRA_CAMERA_3_LABEL)
            ),
            opt_entity(CONF_EXTRA_CAMERA_4, extra_defaults, domain=cam_domains),
            _opt_label_field(
                CONF_EXTRA_CAMERA_4_LABEL, extra_defaults.get(CONF_EXTRA_CAMERA_4_LABEL)
            ),
        ]
    )
    fields[vol.Optional(SECTION_ADDITIONAL_CAMERAS)] = section(
        vol.Schema(extra_fields),
        {"collapsed": not has_extra},
    )
    fields.update(
        dict(
            [
                catalog_select_field("camera_view", defaults, translation_key="camera_view"),
                catalog_select_field(
                    "camera_snapshots_per_day",
                    defaults,
                    translation_key="camera_snapshots_per_day",
                ),
                catalog_bool_field("camera_timelapse_gif", defaults),
            ]
        )
    )
    return vol.Schema(fields)
