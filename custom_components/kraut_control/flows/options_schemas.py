"""OptionsFlow selector schemas for KrautControl."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Final

import probatio as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector

from ..bindings import binding_domains
from ..cameras import resolve_configured_cameras
from ..coercion import opt_float, opt_str, safe_enum
from ..const import (
    CONF_AI_TASK_ENTITY,
    CONF_CO2_SENSOR,
    CONF_EXTRA_CAMERA_2,
    CONF_EXTRA_CAMERA_2_LABEL,
    CONF_EXTRA_CAMERA_3,
    CONF_EXTRA_CAMERA_3_LABEL,
    CONF_EXTRA_CAMERA_4,
    CONF_EXTRA_CAMERA_4_LABEL,
    CONF_FIRE_DETECTORS,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA_LABEL,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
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
    has_custom_catalog_values,
    opt_entities,
    opt_entity,
    schema_from_fields,
    section_defaults,
    section_entry,
    select_field,
)

__all__ = [
    "FORM_PRIMARY_CAMERA",
    "SensorPlacementGroup",
    "build_options_auxiliary_sensors_schema",
    "build_options_camera_schema",
    "build_options_sensor_placements_schema",
    "build_options_tuning_schema",
    "build_sensor_placement_groups",
]

type _SchemaField = tuple[vol.Marker | str, object]

FORM_PRIMARY_CAMERA: Final = "tent_camera"

_SENSOR_PLACEMENT_OPTIONS: Final[tuple[str, ...]] = tuple(p.value for p in SensorPlacement)
_QUIET_HOURS_TOGGLE_KEYS: Final[tuple[str, ...]] = ("quiet_hours_enabled",)
_EXPERT_OFFSET_KEYS: Final[tuple[str, ...]] = (
    "day_leaf_temp_offset",
    "night_leaf_temp_offset",
    "min_dim_percent",
    "heat_limited_light_max_cut_pct",
)
_DASHBOARD_EXPORT_KEYS: Final[tuple[str, ...]] = (
    "register_sidebar_dashboard",
    "show_field_guide",
    "auto_export_on_finish",
    "auto_export_format",
)
_POWER_AND_LUX_CATALOG_KEYS: Final[tuple[str, ...]] = ("lux_to_ppfd_factor",)
_EXTRA_CAMERA_SLOTS: Final[tuple[tuple[str, str], ...]] = (
    (CONF_EXTRA_CAMERA_2, CONF_EXTRA_CAMERA_2_LABEL),
    (CONF_EXTRA_CAMERA_3, CONF_EXTRA_CAMERA_3_LABEL),
    (CONF_EXTRA_CAMERA_4, CONF_EXTRA_CAMERA_4_LABEL),
)
_CAMERA_FORM_KEYS: Final[frozenset[str]] = frozenset(
    {
        FORM_PRIMARY_CAMERA,
        CONF_TENT_CAMERA_LABEL,
        *(key for slot in _EXTRA_CAMERA_SLOTS for key in slot),
    }
)


@dataclass(frozen=True, slots=True)
class SensorPlacementGroup:
    """One physical probe device (or unpaired sensor) in the Sensor Placement options form."""

    field_key: str
    entity_ids: tuple[str, ...]
    default_placement: SensorPlacement


def _dedupe_case_insensitive(items: Iterable[str]) -> list[str]:
    out: list[str] = []
    seen_lower: set[str] = set()
    for item in items:
        key = item.lower()
        if key not in seen_lower:
            seen_lower.add(key)
            out.append(item)
    return out


def _clean_sensor_ids(raw: object) -> list[str]:
    if isinstance(raw, str):
        cleaned = opt_str(raw)
        return [cleaned] if cleaned is not None else []
    if not isinstance(raw, (list, tuple, set, frozenset)):
        return []
    cleaned_items = [cleaned for item in raw if (cleaned := opt_str(item)) is not None]
    if isinstance(raw, (set, frozenset)):
        cleaned_items.sort(key=lambda item: (item.lower(), item))
    return _dedupe_case_insensitive(cleaned_items)


def _build_entity_defaults(
    temp_ids: Sequence[str],
    rh_ids: Sequence[str],
    existing: Mapping[str, object] | None,
) -> dict[str, SensorPlacement]:
    defaults_by_entity: dict[str, SensorPlacement] = {}
    for seq in (temp_ids, rh_ids):
        for idx, eid in enumerate(seq):
            defaults_by_entity.setdefault(
                eid.lower(),
                resolve_sensor_placement(eid, index=idx, sensor_placements=existing),
            )
    return defaults_by_entity


def _device_display_label(
    hass: HomeAssistant,
    device_reg: dr.DeviceRegistry,
    device_id: str,
    fallback_entity_id: str,
) -> str:
    dev_entry = device_reg.async_get(device_id)
    if dev_entry is not None and (
        dev_label := opt_str(dev_entry.name_by_user) or opt_str(dev_entry.name)
    ):
        return dev_label
    return friendly_entity_name(hass, fallback_entity_id)


def _group_sensor_entities(
    hass: HomeAssistant,
    entity_ids: Sequence[str],
) -> tuple[dict[tuple[str, str], list[str]], dict[tuple[str, str], str]]:
    entity_reg = er.async_get(hass)
    device_reg = dr.async_get(hass)
    grouped_ids: dict[tuple[str, str], list[str]] = {}
    group_labels: dict[tuple[str, str], str] = {}

    for eid in entity_ids:
        ent_entry = entity_reg.async_get(eid.lower())
        device_id = opt_str(ent_entry.device_id) if ent_entry is not None else None
        if device_id is not None:
            gkey = ("device", device_id)
            if gkey not in grouped_ids:
                group_labels[gkey] = _device_display_label(hass, device_reg, device_id, eid)
                grouped_ids[gkey] = []
        else:
            gkey = ("entity", eid.lower())
            group_labels[gkey] = friendly_entity_name(hass, eid)
            grouped_ids[gkey] = []
        grouped_ids[gkey].append(eid)

    return grouped_ids, group_labels


def _allocate_unique_field_key(base_label: str, used_field_keys: set[str]) -> str:
    if base_label not in used_field_keys:
        used_field_keys.add(base_label)
        return base_label
    suffix = 2
    while (candidate := f"{base_label} ({suffix})") in used_field_keys:
        suffix += 1
    used_field_keys.add(candidate)
    return candidate


def _resolve_group_default_placement(
    eids: Sequence[str],
    defaults_by_entity: Mapping[str, SensorPlacement],
    existing: Mapping[str, object] | None,
) -> SensorPlacement:
    if existing is not None:
        for eid in eids:
            # Explicit placements override both index-0 (canopy) and index-1 (lower) fallbacks.
            probe_first = resolve_sensor_placement(eid, index=0, sensor_placements=existing)
            probe_rest = resolve_sensor_placement(eid, index=1, sensor_placements=existing)
            if probe_first is probe_rest:
                return probe_first
    return defaults_by_entity[eids[0].lower()]


def build_sensor_placement_groups(
    hass: HomeAssistant,
    data: Mapping[str, object],
    options: Mapping[str, object],
) -> tuple[SensorPlacementGroup, ...]:
    """Group configured temp/RH sensors by physical HA device for placement assignment."""
    raw_placements = options.get(CONF_SENSOR_PLACEMENTS)
    existing: Mapping[str, object] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    temp_ids = _clean_sensor_ids(data.get(CONF_TEMP_SENSORS))
    rh_ids = _clean_sensor_ids(data.get(CONF_HUMIDITY_SENSORS))
    defaults_by_entity = _build_entity_defaults(temp_ids, rh_ids, existing)
    all_ids = _dedupe_case_insensitive((*temp_ids, *rh_ids))
    grouped_ids, group_labels = _group_sensor_entities(hass, all_ids)

    used_field_keys: set[str] = set()
    return tuple(
        SensorPlacementGroup(
            field_key=_allocate_unique_field_key(group_labels[gkey], used_field_keys),
            entity_ids=tuple(eids),
            default_placement=_resolve_group_default_placement(eids, defaults_by_entity, existing),
        )
        for gkey, eids in grouped_ids.items()
    )


def build_options_sensor_placements_schema(
    groups: Sequence[SensorPlacementGroup],
) -> vol.Schema:
    """Build dynamic per-device sensor placement selector schema."""
    return schema_from_fields(
        *(
            select_field(
                group.field_key,
                safe_enum(SensorPlacement, group.default_placement, SensorPlacement.CANOPY).value,
                _SENSOR_PLACEMENT_OPTIONS,
                translation_key="sensor_placement",
            )
            for group in groups
        )
    )


def _is_photoperiod(genetics_type: GeneticsType | str | None) -> bool:
    return (
        isinstance(genetics_type, str)
        and str.__str__(genetics_type).strip().lower() == GeneticsType.PHOTOPERIOD.value
    )


def build_options_tuning_schema(
    defaults: Mapping[str, object],
    *,
    genetics_type: GeneticsType | str | None = None,
) -> vol.Schema:
    """Options form 1: Core tuning plus collapsible quiet hours, expert offsets, and dashboard."""
    quiet_defaults = section_defaults(defaults, SECTION_QUIET_HOURS)
    expert_defaults = section_defaults(defaults, SECTION_EXPERT_OFFSETS)
    dash_defaults = section_defaults(defaults, SECTION_DASHBOARD_EXPORT)

    fields: list[_SchemaField] = [catalog_select_field("fusion_strategy", defaults)]
    # Photoperiod tents derive light hours from the active phase; hide the autoflower knob.
    if not _is_photoperiod(genetics_type):
        fields.append(catalog_number_field("autoflower_hours_on", defaults))
    fields.extend(
        (
            catalog_bool_field("propagation_dome_used", defaults),
            catalog_number_field("manual_hold_minutes", defaults),
            catalog_number_field("electricity_price_per_kwh", defaults),
            section_entry(
                SECTION_QUIET_HOURS,
                (
                    catalog_bool_field("quiet_hours_enabled", quiet_defaults),
                    catalog_time_field("quiet_hours_start", quiet_defaults),
                    catalog_time_field("quiet_hours_end", quiet_defaults),
                    catalog_number_field("quiet_max_fan_pct", quiet_defaults),
                    catalog_number_field("quiet_max_circulation_pct", quiet_defaults),
                ),
                collapsed=not has_custom_catalog_values(quiet_defaults, _QUIET_HOURS_TOGGLE_KEYS),
            ),
            section_entry(
                SECTION_EXPERT_OFFSETS,
                (
                    catalog_number_field("day_leaf_temp_offset", expert_defaults),
                    catalog_number_field("night_leaf_temp_offset", expert_defaults),
                    catalog_number_field("min_dim_percent", expert_defaults),
                    catalog_number_field("heat_limited_light_max_cut_pct", expert_defaults),
                ),
                collapsed=not has_custom_catalog_values(expert_defaults, _EXPERT_OFFSET_KEYS),
            ),
            section_entry(
                SECTION_DASHBOARD_EXPORT,
                (
                    catalog_bool_field("register_sidebar_dashboard", dash_defaults),
                    catalog_bool_field("show_field_guide", dash_defaults),
                    catalog_bool_field("auto_export_on_finish", dash_defaults),
                    catalog_select_field("auto_export_format", dash_defaults),
                ),
                collapsed=not has_custom_catalog_values(dash_defaults, _DASHBOARD_EXPORT_KEYS),
            ),
        )
    )
    return schema_from_fields(*fields)


def _suggested_nominal_ppfd(raw: object) -> float | None:
    parsed = opt_float(raw)
    if parsed is None or parsed <= 0.0:
        return None
    nom_min, nom_max, _ = get_numeric_bounds("nominal_ppfd_umol")
    return min(max(parsed, nom_min), nom_max) + 0.0


def build_options_auxiliary_sensors_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Options form 2: Optional IR leaf, door, leak, PPFD, CO2, outdoor, and power sensors."""
    power_defaults = section_defaults(defaults, SECTION_POWER_AND_LUX)
    nominal_suggested = _suggested_nominal_ppfd(power_defaults.get(CONF_NOMINAL_PPFD_UMOL))
    has_power_or_lux = (
        opt_str(power_defaults.get(CONF_POWER_SENSOR)) is not None
        or nominal_suggested is not None
        or has_custom_catalog_values(power_defaults, _POWER_AND_LUX_CATALOG_KEYS)
    )
    # Use suggested_value instead of default so clearing the box unsets nominal PPFD.
    nom_key = (
        vol.Optional(
            CONF_NOMINAL_PPFD_UMOL,
            description={"suggested_value": nominal_suggested},
        )
        if nominal_suggested is not None
        else vol.Optional(CONF_NOMINAL_PPFD_UMOL)
    )
    _, nom_selector = catalog_number_field("nominal_ppfd_umol", {})
    return schema_from_fields(
        opt_entity(
            CONF_IR_LEAF_TEMP_SENSOR,
            defaults,
            domain="sensor",
            device_class=SensorDeviceClass.TEMPERATURE,
        ),
        opt_entity(CONF_TENT_DOOR_SENSOR, defaults, domain="binary_sensor"),
        catalog_number_field("tent_door_open_delay_seconds", defaults),
        opt_entity(CONF_LEAK_SENSOR, defaults, domain="binary_sensor"),
        opt_entities(CONF_FIRE_DETECTORS, defaults, domain="binary_sensor"),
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
        section_entry(
            SECTION_POWER_AND_LUX,
            (
                opt_entity(
                    CONF_POWER_SENSOR,
                    power_defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.POWER,
                ),
                catalog_number_field("lux_to_ppfd_factor", power_defaults),
                (nom_key, nom_selector),
            ),
            collapsed=not has_power_or_lux,
        ),
    )


def _opt_label_field(key: str, value: object) -> tuple[vol.Optional, selector.TextSelector]:
    cleaned = opt_str(value)
    vol_key = (
        vol.Optional(key, description={"suggested_value": cleaned})
        if cleaned is not None
        else vol.Optional(key)
    )
    return vol_key, selector.TextSelector()


def _camera_draft_defaults(
    defaults: Mapping[str, object],
) -> tuple[Mapping[str, object], object, Mapping[str, object], bool]:
    extra_defaults = section_defaults(defaults, SECTION_ADDITIONAL_CAMERAS)
    has_extra = any(
        opt_str(extra_defaults.get(key)) is not None for slot in _EXTRA_CAMERA_SLOTS for key in slot
    )
    return defaults, defaults.get(CONF_TENT_CAMERA_LABEL), extra_defaults, has_extra


def _stored_camera_defaults(
    defaults: Mapping[str, object],
) -> tuple[Mapping[str, object], object, Mapping[str, object], bool]:
    cameras = resolve_configured_cameras(defaults)
    primary_defaults: Mapping[str, object] = (
        {FORM_PRIMARY_CAMERA: cameras[0].entity_id} if cameras else {}
    )
    primary_label = cameras[0].label if cameras else None
    extra_map: dict[str, str] = {}
    for cam, (cam_key, lbl_key) in zip(cameras[1:], _EXTRA_CAMERA_SLOTS, strict=False):
        extra_map[cam_key] = cam.entity_id
        if cam.label:
            extra_map[lbl_key] = cam.label
    return primary_defaults, primary_label, extra_map, len(cameras) > 1


def build_options_camera_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Options form 3: Dedicated native Home Assistant Camera & Timelapse settings."""
    cam_domains = binding_domains(CONF_TENT_CAMERAS)
    is_draft = isinstance(defaults.get(SECTION_ADDITIONAL_CAMERAS), Mapping) or any(
        key in defaults for key in _CAMERA_FORM_KEYS
    )
    primary_defaults, primary_label, extra_defaults, has_extra = (
        _camera_draft_defaults(defaults) if is_draft else _stored_camera_defaults(defaults)
    )
    extra_fields = tuple(
        field
        for cam_key, lbl_key in _EXTRA_CAMERA_SLOTS
        for field in (
            opt_entity(cam_key, extra_defaults, domain=cam_domains),
            _opt_label_field(lbl_key, extra_defaults.get(lbl_key)),
        )
    )
    return schema_from_fields(
        opt_entity(FORM_PRIMARY_CAMERA, primary_defaults, domain=cam_domains),
        _opt_label_field(CONF_TENT_CAMERA_LABEL, primary_label),
        section_entry(
            SECTION_ADDITIONAL_CAMERAS,
            extra_fields,
            collapsed=not has_extra,
        ),
        catalog_select_field("camera_view", defaults),
        catalog_select_field("camera_snapshots_per_day", defaults),
        catalog_bool_field("camera_timelapse_gif", defaults),
    )
