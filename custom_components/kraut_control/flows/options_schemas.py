"""OptionsFlow selector schemas for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

import probatio as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import UnitOfTemperature, UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector

from ..bindings import TUNING_BOUNDS, binding_domains
from ..cameras import resolve_configured_cameras
from ..coercion import safe_float as _safe_float
from ..coercion import safe_int as _safe_int
from ..const import (
    CAMERA_SNAPSHOTS_PER_DAY_OPTIONS,
    CAMERA_VIEW_OPTIONS,
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CO2_SENSOR,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_DRY_YIELD_GRAMS,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXTRA_CAMERA_2,
    CONF_EXTRA_CAMERA_2_LABEL,
    CONF_EXTRA_CAMERA_3,
    CONF_EXTRA_CAMERA_3_LABEL,
    CONF_EXTRA_CAMERA_4,
    CONF_EXTRA_CAMERA_4_LABEL,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MIN_DIM_PERCENT,
    CONF_NEXT_PHASE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONF_TENT_CAMERA_LABEL,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_PHASE_DAY,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    EXPORT_FORMATS,
    SECTION_ADDITIONAL_CAMERAS,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
)
from ..engine.models import (
    FusionStrategy,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    SensorPlacement,
)
from ..identifiers import friendly_entity_name
from ..settings_catalog import get_numeric_bounds, get_setting_spec
from ..telemetry import resolve_sensor_placement
from .selectors import opt_entity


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
    """Group configured temp/RH sensors by physical HA device for placement assignment (#23)."""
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

    used_labels: dict[str, int] = {}
    groups: list[SensorPlacementGroup] = []
    for gkey, eids in grouped_ids.items():
        base_label = group_labels[gkey]
        seen_count = used_labels.get(base_label, 0) + 1
        used_labels[base_label] = seen_count
        field_key = base_label if seen_count == 1 else f"{base_label} ({seen_count})"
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
    """Build dynamic per-device sensor placement selector schema (#23)."""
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


def build_options_tuning_schema(
    defaults: Mapping[str, Any],
    *,
    genetics_type: str | None = None,
) -> vol.Schema:
    """Options form 1: Core tuning plus collapsible quiet hours, expert offsets, and dashboard."""
    raw_quiet = defaults.get(SECTION_QUIET_HOURS)
    quiet_defaults: Mapping[str, Any] = raw_quiet if isinstance(raw_quiet, Mapping) else defaults
    quiet_enabled = bool(quiet_defaults.get(CONF_QUIET_HOURS_ENABLED, False))

    raw_expert = defaults.get(SECTION_EXPERT_OFFSETS)
    expert_defaults: Mapping[str, Any] = raw_expert if isinstance(raw_expert, Mapping) else defaults
    has_custom_expert = (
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

    raw_dash = defaults.get(SECTION_DASHBOARD_EXPORT)
    dash_defaults: Mapping[str, Any] = raw_dash if isinstance(raw_dash, Mapping) else defaults
    has_custom_dash = (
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
        or str(
            dash_defaults.get(
                CONF_AUTO_EXPORT_FORMAT,
                DEFAULT_AUTO_EXPORT_FORMAT,
            )
        )
        != DEFAULT_AUTO_EXPORT_FORMAT
    )

    auto_min, auto_max, auto_step = get_numeric_bounds("autoflower_hours_on")
    hold_min, hold_max, hold_step = get_numeric_bounds("manual_hold_minutes")
    price_min, price_max, price_step = get_numeric_bounds("electricity_price_per_kwh")
    qfan_min, qfan_max, qfan_step = get_numeric_bounds("quiet_max_fan_pct")
    qcirc_min, qcirc_max, qcirc_step = get_numeric_bounds("quiet_max_circulation_pct")
    dim_min, dim_max, dim_step = get_numeric_bounds("min_dim_percent")
    hcut_min, hcut_max, hcut_step = get_numeric_bounds("heat_limited_light_max_cut_pct")

    fields: dict[Any, Any] = {
        vol.Required(
            CONF_FUSION_STRATEGY,
            default=defaults.get(CONF_FUSION_STRATEGY, FusionStrategy.AVERAGE.value),
        ): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=list(get_setting_spec("fusion_strategy").options),
                translation_key="fusion_strategy",
                mode=selector.SelectSelectorMode.DROPDOWN,
            )
        ),
    }
    # Photoperiod tents derive light hours from the active phase; hide the autoflower knob.
    if genetics_type != GeneticsType.PHOTOPERIOD.value:
        fields[
            vol.Required(
                CONF_AUTOFLOWER_HOURS_ON,
                default=_safe_float(
                    defaults.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON
                ),
            )
        ] = selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=auto_min,
                max=auto_max,
                step=auto_step,
                unit_of_measurement=UnitOfTime.HOURS,
                mode=selector.NumberSelectorMode.BOX,
            )
        )
    fields.update(
        {
            vol.Required(
                CONF_PROPAGATION_DOME_USED,
                default=bool(defaults.get(CONF_PROPAGATION_DOME_USED, False)),
            ): selector.BooleanSelector(),
            vol.Required(
                CONF_MANUAL_HOLD_MINUTES,
                default=_safe_int(
                    defaults.get(CONF_MANUAL_HOLD_MINUTES), DEFAULT_MANUAL_HOLD_MINUTES
                ),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=hold_min,
                    max=hold_max,
                    step=hold_step,
                    unit_of_measurement=UnitOfTime.MINUTES,
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Required(
                CONF_ELECTRICITY_PRICE_PER_KWH,
                default=_safe_float(
                    defaults.get(CONF_ELECTRICITY_PRICE_PER_KWH),
                    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
                ),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=price_min,
                    max=price_max,
                    step=price_step,
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Optional(SECTION_QUIET_HOURS): section(
                vol.Schema(
                    {
                        vol.Required(
                            CONF_QUIET_HOURS_ENABLED,
                            default=quiet_enabled,
                        ): selector.BooleanSelector(),
                        vol.Required(
                            CONF_QUIET_HOURS_START,
                            default=quiet_defaults.get(
                                CONF_QUIET_HOURS_START,
                                DEFAULT_QUIET_HOURS_START,
                            ),
                        ): selector.TimeSelector(),
                        vol.Required(
                            CONF_QUIET_HOURS_END,
                            default=quiet_defaults.get(
                                CONF_QUIET_HOURS_END,
                                DEFAULT_QUIET_HOURS_END,
                            ),
                        ): selector.TimeSelector(),
                        vol.Required(
                            CONF_QUIET_MAX_FAN_PCT,
                            default=_safe_float(
                                quiet_defaults.get(CONF_QUIET_MAX_FAN_PCT),
                                DEFAULT_QUIET_MAX_FAN_PCT,
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=qfan_min,
                                max=qfan_max,
                                step=qfan_step,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_QUIET_MAX_CIRCULATION_PCT,
                            default=_safe_float(
                                quiet_defaults.get(CONF_QUIET_MAX_CIRCULATION_PCT),
                                DEFAULT_QUIET_MAX_CIRCULATION_PCT,
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=qcirc_min,
                                max=qcirc_max,
                                step=qcirc_step,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                    }
                ),
                {"collapsed": not quiet_enabled},
            ),
            vol.Optional(SECTION_EXPERT_OFFSETS): section(
                vol.Schema(
                    {
                        vol.Required(
                            CONF_DAY_LEAF_TEMP_OFFSET_C,
                            default=_safe_float(
                                expert_defaults.get(CONF_DAY_LEAF_TEMP_OFFSET_C),
                                DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=TUNING_BOUNDS[CONF_DAY_LEAF_TEMP_OFFSET_C].minimum,
                                max=TUNING_BOUNDS[CONF_DAY_LEAF_TEMP_OFFSET_C].maximum,
                                step=0.1,
                                unit_of_measurement=UnitOfTemperature.CELSIUS,
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_NIGHT_LEAF_TEMP_OFFSET_C,
                            default=_safe_float(
                                expert_defaults.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C),
                                DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=TUNING_BOUNDS[CONF_NIGHT_LEAF_TEMP_OFFSET_C].minimum,
                                max=TUNING_BOUNDS[CONF_NIGHT_LEAF_TEMP_OFFSET_C].maximum,
                                step=0.1,
                                unit_of_measurement=UnitOfTemperature.CELSIUS,
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_MIN_DIM_PERCENT,
                            default=_safe_float(
                                expert_defaults.get(CONF_MIN_DIM_PERCENT),
                                DEFAULT_MIN_DIM_PERCENT,
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=dim_min,
                                max=dim_max,
                                step=dim_step,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
                            default=_safe_float(
                                expert_defaults.get(CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT),
                                DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=hcut_min,
                                max=hcut_max,
                                step=hcut_step,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                    }
                ),
                {"collapsed": not has_custom_expert},
            ),
            vol.Optional(SECTION_DASHBOARD_EXPORT): section(
                vol.Schema(
                    {
                        vol.Required(
                            CONF_REGISTER_SIDEBAR_DASHBOARD,
                            default=bool(
                                dash_defaults.get(
                                    CONF_REGISTER_SIDEBAR_DASHBOARD,
                                    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
                                )
                            ),
                        ): selector.BooleanSelector(),
                        vol.Required(
                            CONF_SHOW_FIELD_GUIDE,
                            default=bool(
                                dash_defaults.get(
                                    CONF_SHOW_FIELD_GUIDE,
                                    DEFAULT_SHOW_FIELD_GUIDE,
                                )
                            ),
                        ): selector.BooleanSelector(),
                        vol.Required(
                            CONF_AUTO_EXPORT_ON_FINISH,
                            default=bool(
                                dash_defaults.get(
                                    CONF_AUTO_EXPORT_ON_FINISH,
                                    DEFAULT_AUTO_EXPORT_ON_FINISH,
                                )
                            ),
                        ): selector.BooleanSelector(),
                        vol.Required(
                            CONF_AUTO_EXPORT_FORMAT,
                            default=(
                                str(dash_defaults.get(CONF_AUTO_EXPORT_FORMAT))
                                if str(dash_defaults.get(CONF_AUTO_EXPORT_FORMAT, ""))
                                in EXPORT_FORMATS
                                else DEFAULT_AUTO_EXPORT_FORMAT
                            ),
                        ): selector.SelectSelector(
                            selector.SelectSelectorConfig(
                                options=list(EXPORT_FORMATS),
                                translation_key="export_format",
                                mode=selector.SelectSelectorMode.DROPDOWN,
                            )
                        ),
                    }
                ),
                {"collapsed": not has_custom_dash},
            ),
        }
    )
    return vol.Schema(fields)


def build_options_start_new_run_schema(
    *,
    default_mode: str = OperatingMode.AUTOPILOT.value,
    default_genetics: str = GeneticsType.PHOTOPERIOD.value,
) -> vol.Schema:
    """Interactive OptionsFlow form to archive the current run and start a fresh grow."""
    safe_genetics = (
        default_genetics
        if default_genetics in {g.value for g in GeneticsType}
        else GeneticsType.PHOTOPERIOD.value
    )
    return vol.Schema(
        {
            vol.Optional(CONF_RUN_NAME): selector.TextSelector(),
            vol.Required(
                CONF_GENETICS_TYPE,
                default=safe_genetics,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[g.value for g in GeneticsType],
                    translation_key="genetics_type",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Required(
                CONF_INITIAL_PHASE,
                default=GrowthPhase.SEEDLING.value,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[p.value for p in GrowthPhase],
                    translation_key="growth_phase",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Required(
                CONF_PHASE_DAY,
                default=DEFAULT_PHASE_DAY,
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=1,
                    max=365,
                    step=1,
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Required(
                CONF_OPERATING_MODE,
                default=default_mode,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[m.value for m in OperatingMode],
                    translation_key="operating_mode",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
        }
    )


def build_options_finish_run_schema(*, default_save_export: bool = False) -> vol.Schema:
    """Interactive OptionsFlow form to finish a run and transition to Drying or Curing."""
    return vol.Schema(
        {
            vol.Required(
                CONF_NEXT_PHASE,
                default=GrowthPhase.DRYING.value,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[GrowthPhase.DRYING.value, GrowthPhase.CURING.value],
                    translation_key="growth_phase",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Optional(CONF_DRY_YIELD_GRAMS): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=0.0,
                    max=10000.0,
                    step=0.1,
                    unit_of_measurement="g",
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Optional(CONF_RUN_NOTES): selector.TextSelector(
                selector.TextSelectorConfig(multiline=True)
            ),
            vol.Required(
                CONF_SAVE_EXPORT,
                default=default_save_export,
            ): selector.BooleanSelector(),
        }
    )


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
        ]
    )
    door_min, door_max, door_step = get_numeric_bounds("tent_door_open_delay_seconds")
    fields[
        vol.Required(
            CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
            default=_safe_int(
                defaults.get(CONF_TENT_DOOR_OPEN_DELAY_SECONDS),
                int(DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS),
            ),
        )
    ] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=door_min,
            max=door_max,
            step=door_step,
            unit_of_measurement=UnitOfTime.SECONDS,
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    fields.update(
        dict(
            [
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
    )

    raw_power = defaults.get(SECTION_POWER_AND_LUX)
    power_defaults: Mapping[str, Any] = raw_power if isinstance(raw_power, Mapping) else defaults
    lux_factor = _safe_float(
        power_defaults.get(CONF_LUX_TO_PPFD_FACTOR),
        DEFAULT_LUX_TO_PPFD_FACTOR,
    )
    nominal_val = _safe_float(power_defaults.get(CONF_NOMINAL_PPFD_UMOL), 0.0)
    has_power_or_lux = bool(
        power_defaults.get(CONF_POWER_SENSOR)
        or power_defaults.get(CONF_HUMIDIFIER_POWER_SENSOR)
        or power_defaults.get(CONF_DEHUMIDIFIER_POWER_SENSOR)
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
            opt_entity(
                CONF_HUMIDIFIER_POWER_SENSOR,
                power_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
            opt_entity(
                CONF_DEHUMIDIFIER_POWER_SENSOR,
                power_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
        ]
    )
    lux_min, lux_max, _lux_step = get_numeric_bounds("lux_to_ppfd_factor")
    nom_min, nom_max, nom_step = get_numeric_bounds("nominal_ppfd_umol")
    power_fields[
        vol.Required(
            CONF_LUX_TO_PPFD_FACTOR,
            default=lux_factor,
        )
    ] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=lux_min,
            max=lux_max,
            step="any",
            mode=selector.NumberSelectorMode.BOX,
        )
    )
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
    cam_domains = binding_domains(CONF_TENT_CAMERA)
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
        primary_defaults = {CONF_TENT_CAMERA: cameras[0].entity_id} if cameras else {}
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
            opt_entity(CONF_TENT_CAMERA, primary_defaults, domain=cam_domains),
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

    raw_view = str(defaults.get(CONF_CAMERA_VIEW) or "")
    safe_view = raw_view if raw_view in CAMERA_VIEW_OPTIONS else DEFAULT_CAMERA_VIEW
    # SelectSelector requires string option keys, while options store this count as int.
    raw_per_day = str(
        defaults.get(CONF_CAMERA_SNAPSHOTS_PER_DAY)
        if defaults.get(CONF_CAMERA_SNAPSHOTS_PER_DAY) is not None
        else DEFAULT_CAMERA_SNAPSHOTS_PER_DAY
    )
    safe_per_day = (
        raw_per_day
        if raw_per_day in CAMERA_SNAPSHOTS_PER_DAY_OPTIONS
        else str(DEFAULT_CAMERA_SNAPSHOTS_PER_DAY)
    )
    fields[
        vol.Required(
            CONF_CAMERA_VIEW,
            default=safe_view,
        )
    ] = selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=list(CAMERA_VIEW_OPTIONS),
            mode=selector.SelectSelectorMode.DROPDOWN,
            translation_key="camera_view",
        )
    )
    fields[
        vol.Required(
            CONF_CAMERA_SNAPSHOTS_PER_DAY,
            default=safe_per_day,
        )
    ] = selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=list(CAMERA_SNAPSHOTS_PER_DAY_OPTIONS),
            mode=selector.SelectSelectorMode.DROPDOWN,
            translation_key="camera_snapshots_per_day",
        )
    )
    fields[
        vol.Required(
            CONF_CAMERA_TIMELAPSE_GIF,
            default=bool(
                defaults.get(
                    CONF_CAMERA_TIMELAPSE_GIF,
                    DEFAULT_CAMERA_TIMELAPSE_GIF,
                )
            ),
        )
    ] = selector.BooleanSelector()
    return vol.Schema(fields)
