"""Declarative Settings Hub catalog definitions for KrautControl (#26 Stage 1).

Pure metadata registry describing every user-facing setting group, its source
(live CONFIG entity, OptionsFlow, Reconfigure, or ConfigSubentry), expert flag,
reload behavior, and bilingual search synonyms. Stage 2 will expand this catalog
into the shared source of truth for flow schemas, entity descriptions, and docs.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal

INTEGRATION_SETTINGS_URL: Final = "/config/integrations/integration/kraut_control"

type CatalogSourceKind = Literal["live_control", "options", "reconfigure", "subentry"]
type CatalogControlDomain = Literal["number", "switch", "select"]


@dataclass(frozen=True, slots=True)
class SettingGroupSpec:
    """Declarative metadata for a single Settings Hub topic group."""

    key: str
    icon: str
    optional: bool = False


@dataclass(frozen=True, slots=True)
class SettingDefinition:
    """Declarative metadata for one setting row in the Settings Hub."""

    key: str
    group: str
    source: CatalogSourceKind
    menu_key: str
    keywords: str
    is_expert: bool = False
    requires_reload: bool = False
    entity_domain: CatalogControlDomain | None = None
    entity_key: str | None = None
    unit: str | None = None


GLOBAL_GROUP_SPEC: Final = SettingGroupSpec(
    key="global",
    icon="mdi:earth",
    optional=False,
)

GROWBOX_GROUP_SPECS: Final[tuple[SettingGroupSpec, ...]] = (
    SettingGroupSpec(key="sensors_placement", icon="mdi:thermometer-lines", optional=False),
    SettingGroupSpec(key="light_photoperiod", icon="mdi:white-balance-sunny", optional=True),
    SettingGroupSpec(key="exhaust", icon="mdi:fan", optional=True),
    SettingGroupSpec(key="circulation", icon="mdi:weather-windy", optional=True),
    SettingGroupSpec(key="climate_vpd", icon="mdi:thermometer-water", optional=False),
    SettingGroupSpec(key="appliances", icon="mdi:air-humidifier", optional=True),
    SettingGroupSpec(key="quiet_hours", icon="mdi:weather-night", optional=True),
    SettingGroupSpec(key="lung_room", icon="mdi:home-thermometer-outline", optional=True),
    SettingGroupSpec(key="irrigation", icon="mdi:watering-can-outline", optional=True),
    SettingGroupSpec(key="curing", icon="mdi:jar-outline", optional=True),
    SettingGroupSpec(key="device_wiring", icon="mdi:connection", optional=True),
    SettingGroupSpec(key="auxiliary_safety", icon="mdi:shield-check-outline", optional=False),
    SettingGroupSpec(key="camera_export", icon="mdi:camera-outline", optional=True),
)

VALID_GROUP_KEYS: Final[frozenset[str]] = frozenset(spec.key for spec in GROWBOX_GROUP_SPECS)

SETTING_DEFINITIONS: Final[tuple[SettingDefinition, ...]] = (
    # Global tier
    SettingDefinition(
        key="register_sidebar_dashboard",
        group="global",
        source="options",
        menu_key="options_tuning",
        keywords="sidebar dashboard seitenleiste panel register_sidebar_dashboard",
    ),
    SettingDefinition(
        key="show_field_guide",
        group="global",
        source="options",
        menu_key="options_tuning",
        keywords="field guide praxis guide tab handbuch show_field_guide",
    ),
    SettingDefinition(
        key="shared_lung_rooms",
        group="global",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="lung room lungenraum shared raumklima kwl hrv multi tent",
    ),
    SettingDefinition(
        key="ui_language",
        group="global",
        source="options",
        menu_key="ha_profile",
        keywords="language sprache locale deutsch english i18n",
    ),
    # 1. Sensors & placement
    SettingDefinition(
        key="temp_sensors",
        group="sensors_placement",
        source="reconfigure",
        menu_key="reconfigure_sensors",
        keywords="temperature sensor temperatur sonde fühler temp_sensors",
        requires_reload=True,
    ),
    SettingDefinition(
        key="humidity_sensors",
        group="sensors_placement",
        source="reconfigure",
        menu_key="reconfigure_sensors",
        keywords="humidity rh luftfeuchte feuchte sonde humidity_sensors",
        requires_reload=True,
    ),
    SettingDefinition(
        key="sensor_placements",
        group="sensors_placement",
        source="options",
        menu_key="options_placements",
        keywords="placement position canopy upper lower monitor stratification schichtung sensor_placements",
    ),
    SettingDefinition(
        key="fusion_strategy",
        group="sensors_placement",
        source="options",
        menu_key="options_tuning",
        keywords="fusion median average mean outlier sensor_fusion fusion_strategy",
        is_expert=True,
    ),
    # 2. Light & photoperiod
    SettingDefinition(
        key="grow_light",
        group="light_photoperiod",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="grow light lamp lampe led beleuchtung licht grow_light",
        requires_reload=True,
    ),
    SettingDefinition(
        key="genetics_type",
        group="light_photoperiod",
        source="reconfigure",
        menu_key="reconfigure_sensors",
        keywords="genetics photoperiod autoflower genetik 18/6 12/12 genetics_type",
        requires_reload=True,
    ),
    SettingDefinition(
        key="lights_on_time",
        group="light_photoperiod",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="lights on schedule zeitplan photoperiod sonnenaufgang shift lights_on_time",
        requires_reload=True,
    ),
    SettingDefinition(
        key="max_light_intensity",
        group="light_photoperiod",
        source="live_control",
        menu_key="live_device_config",
        keywords="max light intensity dim helligkeit lichtleistung max_light_intensity",
        entity_domain="number",
        entity_key="max_light_intensity",
        unit="%",
    ),
    SettingDefinition(
        key="light_intensity_mode",
        group="light_photoperiod",
        source="live_control",
        menu_key="live_device_config",
        keywords="light mode manual preset ppfd dli helligkeitsmodus light_intensity_mode",
        entity_domain="select",
        entity_key="light_intensity_mode",
    ),
    SettingDefinition(
        key="sunrise_ramp_duration",
        group="light_photoperiod",
        source="live_control",
        menu_key="live_device_config",
        keywords="sunrise sunset ramp sonnenaufgang sonnenuntergang dimmrampe sunrise_ramp_minutes",
        is_expert=True,
        entity_domain="number",
        entity_key="sunrise_ramp_duration",
        unit="min",
    ),
    SettingDefinition(
        key="inspection_dim_enabled",
        group="light_photoperiod",
        source="live_control",
        menu_key="live_device_config",
        keywords="inspection dim tending pflege licht dimmen inspection_dim_enabled",
        entity_domain="switch",
        entity_key="inspection_dim_enabled",
    ),
    SettingDefinition(
        key="autoflower_hours_on",
        group="light_photoperiod",
        source="options",
        menu_key="options_tuning",
        keywords="autoflower hours photoperiod lichtstunden 18 20 autoflower_hours_on",
        unit="h",
    ),
    SettingDefinition(
        key="min_dim_percent",
        group="light_photoperiod",
        source="options",
        menu_key="options_tuning",
        keywords="min dim minimum dimmwert led driver cutoff min_dim_percent",
        is_expert=True,
        unit="%",
    ),
    SettingDefinition(
        key="heat_limited_light_max_cut_pct",
        group="light_photoperiod",
        source="options",
        menu_key="options_tuning",
        keywords="heat limited light cut dimmen hitze sommer heat_limited_light_max_cut_pct",
        is_expert=True,
        unit="%",
    ),
    # 3. Exhaust & carbon filter
    SettingDefinition(
        key="exhaust_fan",
        group="exhaust",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="exhaust fan abluft lüfter rohrlüfter ac infinity uis exhaust_fan",
        requires_reload=True,
    ),
    SettingDefinition(
        key="carbon_filter_installed",
        group="exhaust",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="carbon filter akf aktivkohle geruch 68 rh carbon_filter_installed",
        requires_reload=True,
    ),
    SettingDefinition(
        key="min_exhaust_speed",
        group="exhaust",
        source="live_control",
        menu_key="live_device_config",
        keywords="min exhaust abluft minimum unterdruck geruch min_exhaust_pct",
        entity_domain="number",
        entity_key="min_exhaust_speed",
        unit="%",
    ),
    SettingDefinition(
        key="max_exhaust_speed",
        group="exhaust",
        source="live_control",
        menu_key="live_device_config",
        keywords="max exhaust abluft maximum lautstärke limit max_exhaust_pct",
        entity_domain="number",
        entity_key="max_exhaust_speed",
        unit="%",
    ),
    # 4. Circulation
    SettingDefinition(
        key="circulation_fans",
        group="circulation",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="circulation fan umluft ventilator canopy airflow circulation_fans",
        requires_reload=True,
    ),
    SettingDefinition(
        key="min_circulation_speed",
        group="circulation",
        source="live_control",
        menu_key="live_device_config",
        keywords="min circulation umluft minimum min_circulation_pct",
        entity_domain="number",
        entity_key="min_circulation_speed",
        unit="%",
    ),
    SettingDefinition(
        key="max_circulation_speed",
        group="circulation",
        source="live_control",
        menu_key="live_device_config",
        keywords="max circulation umluft maximum windburn max_circulation_pct",
        entity_domain="number",
        entity_key="max_circulation_speed",
        unit="%",
    ),
    SettingDefinition(
        key="circulation_breeze_variation",
        group="circulation",
        source="live_control",
        menu_key="live_device_config",
        keywords="breeze variation windböen naturwind umluft circulation_breeze_variation",
        entity_domain="switch",
        entity_key="circulation_breeze_variation",
    ),
    # 5. Climate & Leaf VPD
    SettingDefinition(
        key="day_temp_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="day temperature offset tag temperatur korrektur day_temp_offset_c",
        entity_domain="number",
        entity_key="day_temp_offset",
        unit="°C",
    ),
    SettingDefinition(
        key="night_temp_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="night temperature offset nacht temperatur korrektur night_temp_offset_c",
        entity_domain="number",
        entity_key="night_temp_offset",
        unit="°C",
    ),
    SettingDefinition(
        key="vpd_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="vpd offset leaf dampfdruckdefizit kpa vpd_offset_kpa",
        entity_domain="number",
        entity_key="vpd_offset",
        unit="kPa",
    ),
    SettingDefinition(
        key="day_leaf_temp_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="day leaf temperature offset blatt temperatur vpd day_leaf_temp_offset_c",
        is_expert=True,
        entity_domain="number",
        entity_key="day_leaf_temp_offset",
        unit="°C",
    ),
    SettingDefinition(
        key="night_leaf_temp_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="night leaf temperature offset blatt temperatur nacht night_leaf_temp_offset_c",
        is_expert=True,
        entity_domain="number",
        entity_key="night_leaf_temp_offset",
        unit="°C",
    ),
    SettingDefinition(
        key="propagation_dome_used",
        group="climate_vpd",
        source="options",
        menu_key="options_tuning",
        keywords="propagation dome haube anzucht sämling steckling propagation_dome_used",
    ),
    SettingDefinition(
        key="phase_recipe",
        group="climate_vpd",
        source="subentry",
        menu_key="subentry_phase_recipe",
        keywords="custom phase recipe rezept zielband phase_recipe",
    ),
    # 6. Climate appliances
    SettingDefinition(
        key="humidifier",
        group="appliances",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="humidifier befeuchter luftbefeuchter",
        requires_reload=True,
    ),
    SettingDefinition(
        key="dehumidifier",
        group="appliances",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="dehumidifier entfeuchter luftentfeuchter",
        requires_reload=True,
    ),
    SettingDefinition(
        key="heater",
        group="appliances",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="heater heizung heizmatte tubenheizung",
        requires_reload=True,
    ),
    SettingDefinition(
        key="cooler",
        group="appliances",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="cooler klimaanlage kühlung ac",
        requires_reload=True,
    ),
    # 7. Quiet hours
    SettingDefinition(
        key="quiet_hours_enabled",
        group="quiet_hours",
        source="live_control",
        menu_key="live_device_config",
        keywords="quiet hours nachtruhe leise lautstärke schalter quiet_hours_enabled",
        entity_domain="switch",
        entity_key="quiet_hours_enabled",
    ),
    SettingDefinition(
        key="quiet_hours_window",
        group="quiet_hours",
        source="options",
        menu_key="options_tuning",
        keywords="quiet hours window start end nachtruhe zeitfenster quiet_hours_start quiet_hours_end",
    ),
    SettingDefinition(
        key="quiet_max_fan_pct",
        group="quiet_hours",
        source="options",
        menu_key="options_tuning",
        keywords="quiet max fan abluft nachtruhe limit quiet_max_fan_pct",
        unit="%",
    ),
    SettingDefinition(
        key="quiet_max_circulation_pct",
        group="quiet_hours",
        source="options",
        menu_key="options_tuning",
        keywords="quiet max circulation umluft nachtruhe limit quiet_max_circulation_pct",
        unit="%",
    ),
    # 8. Lung Room
    SettingDefinition(
        key="lung_room_identity",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="lung room lungenraum raum sensors aktoren room_name",
    ),
    SettingDefinition(
        key="lung_room_max_rh",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room max rh mold ceiling schimmelgrenze max_room_rh_pct",
        entity_domain="number",
        entity_key="lung_room_max_rh",
        unit="%",
    ),
    SettingDefinition(
        key="lung_room_min_temp",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room min temp komfort temperatur min_room_temp_c",
        entity_domain="number",
        entity_key="lung_room_min_temp",
        unit="°C",
    ),
    SettingDefinition(
        key="lung_room_max_temp",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room max temp komfort temperatur max_room_temp_c",
        entity_domain="number",
        entity_key="lung_room_max_temp",
        unit="°C",
    ),
    SettingDefinition(
        key="lung_room_min_ventilation",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room min ventilation kwl hrv wohnraumlüftung min_room_ventilation_pct",
        entity_domain="number",
        entity_key="lung_room_min_ventilation",
        unit="%",
    ),
    SettingDefinition(
        key="lung_room_max_ventilation",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room max ventilation kwl hrv wohnraumlüftung max_room_ventilation_pct",
        entity_domain="number",
        entity_key="lung_room_max_ventilation",
        unit="%",
    ),
    SettingDefinition(
        key="lung_room_quiet_hours_enabled",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room quiet hours nachtruhe raum lung_room_quiet_hours_enabled",
        entity_domain="switch",
        entity_key="lung_room_quiet_hours_enabled",
    ),
    SettingDefinition(
        key="lung_room_quiet_max_ventilation",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room quiet max ventilation kwl nachtruhe lung_room_quiet_max_ventilation_pct",
        entity_domain="number",
        entity_key="lung_room_quiet_max_ventilation",
        unit="%",
    ),
    SettingDefinition(
        key="lung_room_quiet_window",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="lung room quiet window pause appliances nachtruhe zeitfenster",
    ),
    SettingDefinition(
        key="lung_room_ventilation_physics",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="wrg erv hrv summer bypass sommerbypass odor unterdruck negative pressure",
        is_expert=True,
    ),
    SettingDefinition(
        key="lung_room_standby_policy",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="standby release policy baseline preset lung room",
        is_expert=True,
    ),
    SettingDefinition(
        key="lung_room_windows",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="window fenster kontakt pause delay window_sensors",
    ),
    # 9. Irrigation zones
    SettingDefinition(
        key="irrigation_zone_mode",
        group="irrigation",
        source="subentry",
        menu_key="subentry_irrigation",
        keywords="irrigation bewässerung zone substrate substrat mode ventil pumpe",
    ),
    SettingDefinition(
        key="irrigation_zone_vwc",
        group="irrigation",
        source="subentry",
        menu_key="subentry_irrigation",
        keywords="vwc soil moisture bodenfeuchte custom band dryback crop steering",
    ),
    SettingDefinition(
        key="irrigation_zone_watchdogs",
        group="irrigation",
        source="subentry",
        menu_key="subentry_irrigation",
        keywords="pulse watchdog daily budget interval gießdauer sicherheit",
    ),
    SettingDefinition(
        key="irrigation_zone_reservoir",
        group="irrigation",
        source="subentry",
        menu_key="subentry_irrigation",
        keywords="reservoir tank ec ph water temp wassertemperatur pumpe watt",
    ),
    # 10. Curing containers
    SettingDefinition(
        key="curing_container_sensor",
        group="curing",
        source="subentry",
        menu_key="subentry_curing",
        keywords="curing jar glas grove bag humidity sensor burp",
    ),
    SettingDefinition(
        key="curing_container_burp",
        group="curing",
        source="subentry",
        menu_key="subentry_curing",
        keywords="burp alert rh lüften curing schwelle burp_alert_rh_pct",
        unit="%",
    ),
    # 11. Device wiring
    SettingDefinition(
        key="device_binding_row",
        group="device_wiring",
        source="subentry",
        menu_key="subentry_device_wiring",
        keywords="device binding wiring smart plug steckdose power switch mode select",
    ),
    # 12. Auxiliary sensors, energy & safety
    SettingDefinition(
        key="ir_leaf_temp_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="ir leaf temperature infrarot blatt sensor ir_leaf_temp_sensor",
    ),
    SettingDefinition(
        key="tent_door_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="door tür kontakt zelt tending tent_door_sensor",
    ),
    SettingDefinition(
        key="auto_tending_enabled",
        group="auxiliary_safety",
        source="live_control",
        menu_key="live_device_config",
        keywords="auto tending tür automatik pause pflege auto_tending_enabled",
        entity_domain="switch",
        entity_key="auto_tending_enabled",
    ),
    SettingDefinition(
        key="tent_door_open_delay_seconds",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="door delay debounce entprellung sekunden tent_door_open_delay_seconds",
        is_expert=True,
        unit="s",
    ),
    SettingDefinition(
        key="leak_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="leak water wasserleck notaus p0 sicherheit leak_sensor",
    ),
    SettingDefinition(
        key="ppfd_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="ppfd lux dli par lichtsensor ppfd_sensor",
    ),
    SettingDefinition(
        key="lux_to_ppfd_factor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="lux ppfd factor umrechnung faktor lux_to_ppfd_factor",
        is_expert=True,
    ),
    SettingDefinition(
        key="nominal_ppfd_umol",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="nominal ppfd 100 max lamp spektrum nominal_ppfd_umol",
        is_expert=True,
        unit="µmol/m²/s",
    ),
    SettingDefinition(
        key="co2_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="co2 ppm frischluft kwl co2_sensor",
    ),
    SettingDefinition(
        key="outdoor_sensors",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="outdoor weather außen wetter luftfeuchte outdoor_weather_entity",
    ),
    SettingDefinition(
        key="ai_task_entity",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="ai ki grow check analyse task ai_task_entity",
    ),
    SettingDefinition(
        key="power_sensors",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="power watt strom leistung energie fault tank power_sensor",
    ),
    SettingDefinition(
        key="electricity_price_per_kwh",
        group="auxiliary_safety",
        source="options",
        menu_key="options_tuning",
        keywords="electricity price strompreis kwh kosten tarif electricity_price_per_kwh",
    ),
    SettingDefinition(
        key="manual_hold_minutes",
        group="auxiliary_safety",
        source="options",
        menu_key="options_tuning",
        keywords="manual hold override haltezeit minuten manual_hold_minutes",
        is_expert=True,
        unit="min",
    ),
    # 13. Camera, timelapse & export
    SettingDefinition(
        key="tent_camera",
        group="camera_export",
        source="options",
        menu_key="options_camera",
        keywords="camera kamera bild stream foto tent_camera",
    ),
    SettingDefinition(
        key="camera_view",
        group="camera_export",
        source="options",
        menu_key="options_camera",
        keywords="camera view live auto stream kameraansicht camera_view",
    ),
    SettingDefinition(
        key="camera_snapshots_per_day",
        group="camera_export",
        source="options",
        menu_key="options_camera",
        keywords="snapshots fotos pro tag zeitraffer camera_snapshots_per_day",
    ),
    SettingDefinition(
        key="camera_timelapse_gif",
        group="camera_export",
        source="options",
        menu_key="options_camera",
        keywords="timelapse gif zeitraffer animation camera_timelapse_gif",
    ),
    SettingDefinition(
        key="auto_export_on_finish",
        group="camera_export",
        source="options",
        menu_key="options_tuning",
        keywords="auto export bericht report markdown json zip auto_export_on_finish",
    ),
)

SETTING_DEFINITIONS_BY_KEY: Final[dict[str, SettingDefinition]] = {
    defn.key: defn for defn in SETTING_DEFINITIONS
}
