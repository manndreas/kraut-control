"""Graded equipment-level KrautControl fixtures and responsive viewport matrix."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Final

from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PH_SENSOR,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA_LABEL,
    CONF_TENT_DOOR_SENSOR,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_LIGHTS_ON_TIME,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SECTION_ADVANCED_EXHAUST,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_POWER_AND_LUX,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine.models import (
    ActuatorRole,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    SubstrateType,
    VentilationRecoveryType,
)

__all__ = (
    "DEBUG_FIXTURE_PRESET_NAMES",
    "FIXTURE_PRESETS",
    "FIXTURE_PRESET_NAMES",
    "KRAUT_CONTROL_CARD_TAGS",
    "RESPONSIVE_BREAKPOINTS",
    "RESPONSIVE_VIEW_SLUGS",
    "FixturePreset",
    "GrowboxFixtureSpec",
    "OptionsFlowStepSpec",
    "PostSetupAction",
    "ResponsiveViewSpec",
    "SubentryFlowSpec",
    "get_fixture_preset",
    "resolve_breakpoints",
    "resolve_fixture_presets",
    "resolve_responsive_views",
    "responsive_views_for_preset",
)

# 6 responsive widths covering narrow mobile (1-column HA Sections cell) through desktop.
RESPONSIVE_BREAKPOINTS: Final[tuple[tuple[str, int], ...]] = (
    ("mobile-360", 360),
    ("mobile-412", 412),
    ("mobile-480", 480),
    ("tablet-768", 768),
    ("tablet-1024", 1024),
    ("desktop-1280", 1280),
)

# All KrautControl custom card elements probed during responsive horizontal-overflow checks.
KRAUT_CONTROL_CARD_TAGS: Final[tuple[str, ...]] = (
    "kraut-control-overview-card",
    "kraut-control-status-card",
    "kraut-control-nav-card",
    "kraut-control-climate-chart-card",
    "kraut-control-field-guide-card",
    "kraut-control-phase-tip-card",
    "kraut-control-light-cycle-card",
    "kraut-control-actuators-card",
    "kraut-control-journal-card",
    "kraut-control-irrigation-card",
    "kraut-control-curing-card",
    "kraut-control-run-card",
    "kraut-control-camera-card",
    "kraut-control-settings-card",
    "kraut-control-activity-card",
)

RESPONSIVE_VIEW_SLUGS: Final[tuple[str, ...]] = (
    "overview",
    "tent",
    "secondary-tent",
    "journal",
    "devices",
    "lung-room",
    "field-guide",
    "settings",
)

_VALID_SUBENTRY_TYPES: Final[frozenset[str]] = frozenset(
    {
        SUBENTRY_TYPE_LUNG_ROOM,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        SUBENTRY_TYPE_PHASE_RECIPE,
        SUBENTRY_TYPE_CURING_CONTAINER,
        SUBENTRY_TYPE_DEVICE_BINDING,
    }
)
_VALID_GENETICS: Final[frozenset[str]] = frozenset(m.value for m in GeneticsType)
_VALID_PHASES: Final[frozenset[str]] = frozenset(m.value for m in GrowthPhase)
_VALID_MODES: Final[frozenset[str]] = frozenset(m.value for m in OperatingMode)
_VALID_TIERS: Final[frozenset[str]] = frozenset({"minimal", "basic", "degraded", "full"})
_CAMERA_PLACEHOLDER: Final[str] = "__DEMO_CAMERA__"
_CONF_NAME: Final[str] = "name"
_FORM_PRIMARY_CAMERA: Final[str] = "tent_camera"


def _freeze_mapping(raw: Mapping[str, object]) -> Mapping[str, object]:
    """Return a recursively frozen copy of a JSON-compatible mapping."""
    frozen: dict[str, object] = {}
    for key, value in raw.items():
        if isinstance(value, Mapping):
            frozen[str(key)] = _freeze_mapping({str(k): v for k, v in value.items()})
        elif isinstance(value, list):
            frozen[str(key)] = tuple(value)
        else:
            frozen[str(key)] = value
    return MappingProxyType(frozen)


def _thaw_value(value: object) -> object:
    """Convert frozen mapping/tuple structures back into plain JSON-serializable dicts/lists."""
    if isinstance(value, Mapping):
        return {str(k): _thaw_value(v) for k, v in value.items()}
    if isinstance(value, tuple):
        return [_thaw_value(v) for v in value]
    return value


def _flatten_subentry_payload(payload: Mapping[str, object]) -> dict[str, object]:
    """Flatten collapsible flow sections into the canonical ConfigSubentry.data layout."""
    flat: dict[str, object] = {}
    section_keys = frozenset(
        {
            SECTION_LUNG_ROOM_VENTILATION,
            SECTION_LUNG_ROOM_APPLIANCES,
            SECTION_IRRIGATION_SCHEDULE,
            SECTION_IRRIGATION_SENSORS,
        }
    )
    for key, value in payload.items():
        if key in section_keys and isinstance(value, Mapping):
            for nested_key, nested_val in value.items():
                flat[str(nested_key)] = _thaw_value(nested_val)
        else:
            flat[str(key)] = _thaw_value(value)
    return flat


@dataclass(frozen=True, slots=True)
class ResponsiveViewSpec:
    """One responsive dashboard view to navigate, wait on, overflow-audit, and capture."""

    slug: str
    rel_url: str
    required_tags: tuple[str, ...]
    scope_tags: tuple[str, ...] = ("hui-sections-view", "hui-view")
    wait_for_images: bool = True


@dataclass(frozen=True, slots=True)
class OptionsFlowStepSpec:
    """One menu-selected OptionsFlow step applied to a growbox entry after creation."""

    step_id: str
    payload: Mapping[str, object]

    def __post_init__(self) -> None:
        if not self.step_id:
            raise ValueError("OptionsFlowStepSpec.step_id must be non-empty")

    def build_payload(self, *, camera_entity_id: str | None = None) -> dict[str, object]:
        """Return a fresh mutable payload dict, substituting any camera entity placeholder."""
        raw = _thaw_value(self.payload)
        assert isinstance(raw, dict)
        if raw.get(_FORM_PRIMARY_CAMERA) == _CAMERA_PLACEHOLDER:
            if not camera_entity_id:
                raise ValueError("Camera options step requires a created camera_entity_id")
            raw[_FORM_PRIMARY_CAMERA] = camera_entity_id
        return raw


@dataclass(frozen=True, slots=True)
class SubentryFlowSpec:
    """One ConfigSubentry flow payload attached to a growbox entry."""

    subentry_type: str
    title: str
    payload: Mapping[str, object]

    def __post_init__(self) -> None:
        if self.subentry_type not in _VALID_SUBENTRY_TYPES:
            raise ValueError(f"Unknown KrautControl subentry_type: {self.subentry_type!r}")
        if not self.title:
            raise ValueError("SubentryFlowSpec.title must be non-empty")

    def build_flow_payload(self) -> dict[str, object]:
        """Return a fresh JSON-serializable flow submission payload."""
        raw = _thaw_value(self.payload)
        assert isinstance(raw, dict)
        return raw

    def build_subentry_dict(self) -> dict[str, object]:
        """Return a canonical ``{subentry_type, title, data}`` dict matching HA subentry storage."""
        return {
            "subentry_type": self.subentry_type,
            "title": self.title,
            "data": _flatten_subentry_payload(self.payload),
        }


@dataclass(frozen=True, slots=True)
class GrowboxFixtureSpec:
    """Declarative specification for one KrautControl growbox ConfigEntry in a screenshot fixture."""

    key: str
    name: str
    view_slug: str
    temp_sensors: tuple[str, ...]
    humidity_sensors: tuple[str, ...]
    genetics_type: str = GeneticsType.PHOTOPERIOD.value
    initial_phase: str = GrowthPhase.EARLY_VEG.value
    phase_day: int = 1
    grow_light: str | None = None
    lights_on_time: str = DEFAULT_LIGHTS_ON_TIME
    exhaust_fan: str | None = None
    exhaust_power_sensor: str | None = None
    carbon_filter_installed: bool = True
    circulation_fans: tuple[str, ...] = ()
    humidifier: str | None = None
    dehumidifier: str | None = None
    heater: str | None = None
    cooler: str | None = None
    operating_mode: str = OperatingMode.AUTOPILOT.value
    options_steps: tuple[OptionsFlowStepSpec, ...] = ()
    subentries: tuple[SubentryFlowSpec, ...] = ()
    uses_camera: bool = False
    uses_ai_task: bool = False
    assign_to_grow_room_area: bool = True

    def __post_init__(self) -> None:
        if not self.key or not self.name or not self.view_slug:
            raise ValueError("GrowboxFixtureSpec key, name, and view_slug must be non-empty")
        if not self.temp_sensors:
            raise ValueError(f"Growbox {self.name!r} requires at least one temp_sensor")
        if not self.humidity_sensors:
            raise ValueError(f"Growbox {self.name!r} requires at least one humidity_sensor")
        if self.genetics_type not in _VALID_GENETICS:
            raise ValueError(f"Invalid genetics_type {self.genetics_type!r} for {self.name!r}")
        if self.initial_phase not in _VALID_PHASES:
            raise ValueError(f"Invalid initial_phase {self.initial_phase!r} for {self.name!r}")
        if self.operating_mode not in _VALID_MODES:
            raise ValueError(f"Invalid operating_mode {self.operating_mode!r} for {self.name!r}")
        if not 1 <= self.phase_day <= 365:
            raise ValueError(f"phase_day must be in 1..365, got {self.phase_day}")

    @property
    def has_lung_room(self) -> bool:
        """Return True when this growbox attaches a Lung Room subentry."""
        return any(sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM for sub in self.subentries)

    @property
    def has_irrigation(self) -> bool:
        """Return True when this growbox attaches an Irrigation Zone subentry."""
        return any(sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE for sub in self.subentries)

    @property
    def has_curing(self) -> bool:
        """Return True when this growbox attaches Curing Container subentries."""
        return any(sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER for sub in self.subentries)

    def build_step_user_payload(self) -> dict[str, object]:
        """Build Step 1 (``user``) ConfigFlow payload matching ``build_step_user_schema``."""
        return {
            _CONF_NAME: self.name,
            CONF_TEMP_SENSORS: list(self.temp_sensors),
            CONF_HUMIDITY_SENSORS: list(self.humidity_sensors),
            CONF_GENETICS_TYPE: self.genetics_type,
            CONF_INITIAL_PHASE: self.initial_phase,
            CONF_PHASE_DAY: self.phase_day,
        }

    def build_step_actuators_payload(self) -> dict[str, object]:
        """Build Step 2 (``actuators``) ConfigFlow payload matching ``build_step_actuators_schema``."""
        payload: dict[str, object] = {
            CONF_LIGHTS_ON_TIME: self.lights_on_time,
            CONF_CARBON_FILTER_INSTALLED: self.carbon_filter_installed,
        }
        if self.grow_light is not None:
            payload[CONF_GROW_LIGHT] = self.grow_light
        if self.exhaust_fan is not None:
            payload[CONF_EXHAUST_FAN] = self.exhaust_fan
        if self.circulation_fans:
            payload[CONF_CIRCULATION_FANS] = list(self.circulation_fans)
        if self.exhaust_power_sensor is not None:
            payload[SECTION_ADVANCED_EXHAUST] = {
                CONF_EXHAUST_POWER_SENSOR: self.exhaust_power_sensor,
            }
        return payload

    def build_step_climate_payload(self) -> dict[str, object]:
        """Build Step 3 (``climate``) ConfigFlow payload matching ``build_step_climate_schema``."""
        payload: dict[str, object] = {CONF_OPERATING_MODE: self.operating_mode}
        if self.humidifier is not None:
            payload[CONF_HUMIDIFIER] = self.humidifier
        if self.dehumidifier is not None:
            payload[CONF_DEHUMIDIFIER] = self.dehumidifier
        if self.heater is not None:
            payload[CONF_HEATER] = self.heater
        if self.cooler is not None:
            payload[CONF_COOLER] = self.cooler
        return payload

    def build_config_entry_data(self) -> dict[str, object]:
        """Build canonical stored ``ConfigEntry.data`` using ``CONF_DEVICE_BINDINGS`` records."""
        bindings: list[dict[str, str]] = []
        if self.grow_light is not None:
            bindings.append({"role": ActuatorRole.GROW_LIGHT.value, "control": self.grow_light})
        if self.exhaust_fan is not None:
            exhaust_rec: dict[str, str] = {
                "role": ActuatorRole.EXHAUST_FAN.value,
                "control": self.exhaust_fan,
            }
            if self.exhaust_power_sensor is not None:
                exhaust_rec["power_sensor"] = self.exhaust_power_sensor
            bindings.append(exhaust_rec)
        for fan_eid in self.circulation_fans:
            bindings.append({"role": ActuatorRole.CIRCULATION_FAN.value, "control": fan_eid})
        for role, control in (
            (ActuatorRole.HUMIDIFIER, self.humidifier),
            (ActuatorRole.DEHUMIDIFIER, self.dehumidifier),
            (ActuatorRole.HEATER, self.heater),
            (ActuatorRole.COOLER, self.cooler),
        ):
            if control is not None:
                bindings.append({"role": role.value, "control": control})

        return {
            _CONF_NAME: self.name,
            CONF_TEMP_SENSORS: list(self.temp_sensors),
            CONF_HUMIDITY_SENSORS: list(self.humidity_sensors),
            CONF_GENETICS_TYPE: self.genetics_type,
            CONF_INITIAL_PHASE: self.initial_phase,
            CONF_PHASE_DAY: self.phase_day,
            CONF_LIGHTS_ON_TIME: self.lights_on_time,
            CONF_CARBON_FILTER_INSTALLED: self.carbon_filter_installed,
            CONF_OPERATING_MODE: self.operating_mode,
            CONF_DEVICE_BINDINGS: bindings,
        }

    def build_subentry_dicts(self) -> list[dict[str, object]]:
        """Build canonical ConfigSubentry dicts for every subentry attached to this growbox."""
        return [sub.build_subentry_dict() for sub in self.subentries]

    def referenced_mock_entities(self) -> tuple[str, ...]:
        """Return every mock HA entity ID referenced by this growbox's config and subentries."""
        entities: list[str] = [*self.temp_sensors, *self.humidity_sensors]
        for opt_eid in (
            self.grow_light,
            self.exhaust_fan,
            self.exhaust_power_sensor,
            self.humidifier,
            self.dehumidifier,
            self.heater,
            self.cooler,
        ):
            if opt_eid is not None:
                entities.append(opt_eid)
        entities.extend(self.circulation_fans)

        for opt_step in self.options_steps:
            _collect_entity_strings(opt_step.payload, entities)
        for sub in self.subentries:
            _collect_entity_strings(sub.payload, entities)
        # Filter out placeholders and dynamically created demo entities.
        filtered = [
            eid
            for eid in entities
            if eid != _CAMERA_PLACEHOLDER and not eid.startswith(("camera.", "ai_task."))
        ]
        return tuple(dict.fromkeys(filtered))


def _collect_entity_strings(value: object, out: list[str]) -> None:
    """Recursively collect HA ``domain.object_id`` entity references from nested payloads."""
    if isinstance(value, str):
        if "." in value and not value.endswith(":") and " " not in value:
            domain = value.split(".", 1)[0]
            if domain in {
                "sensor",
                "binary_sensor",
                "light",
                "fan",
                "switch",
                "input_number",
                "input_boolean",
                "camera",
                "ai_task",
            }:
                out.append(value)
        return
    if isinstance(value, Mapping):
        for nested in value.values():
            _collect_entity_strings(nested, out)
        return
    if isinstance(value, (list, tuple)):
        for item in value:
            _collect_entity_strings(item, out)


@dataclass(frozen=True, slots=True)
class PostSetupAction:
    """Post-setup simulated sensor, helper, fault, or override adjustments for debug fixtures."""

    input_numbers: Mapping[str, float] = field(default_factory=lambda: MappingProxyType({}))
    input_booleans: Mapping[str, bool] = field(default_factory=lambda: MappingProxyType({}))
    unavailable_entities: tuple[str, ...] = ()
    service_calls: tuple[tuple[str, str, Mapping[str, object]], ...] = ()

    @property
    def is_empty(self) -> bool:
        """Return True when no post-setup state mutations are configured."""
        return not (
            self.input_numbers
            or self.input_booleans
            or self.unavailable_entities
            or self.service_calls
        )


@dataclass(frozen=True, slots=True)
class FixturePreset:
    """Complete graded equipment-level KrautControl screenshot fixture definition."""

    name: str
    description: str
    equipment_tier: str
    growboxes: tuple[GrowboxFixtureSpec, ...]
    post_setup: PostSetupAction = field(default_factory=PostSetupAction)
    seed_full_demo_history: bool = False
    seed_recorder_history: bool = True

    def __post_init__(self) -> None:
        if not self.name:
            raise ValueError("FixturePreset.name must be non-empty")
        if self.equipment_tier not in _VALID_TIERS:
            raise ValueError(f"Invalid equipment_tier {self.equipment_tier!r} for {self.name!r}")
        if not self.growboxes:
            raise ValueError(f"FixturePreset {self.name!r} must define at least one growbox")
        slugs = [box.view_slug for box in self.growboxes]
        if len(set(slugs)) != len(slugs):
            raise ValueError(f"FixturePreset {self.name!r} has duplicate growbox view slugs")

    @property
    def primary_growbox(self) -> GrowboxFixtureSpec:
        """Return the primary growbox entry for tent, journal, devices, and settings views."""
        return self.growboxes[0]

    @property
    def secondary_growbox(self) -> GrowboxFixtureSpec | None:
        """Return the second growbox entry when this fixture is multi-tent."""
        return self.growboxes[1] if len(self.growboxes) >= 2 else None

    @property
    def has_multi_tent(self) -> bool:
        """Return True when the dashboard mounts the multi-tent Overview tab."""
        return len(self.growboxes) >= 2

    @property
    def has_lung_room(self) -> bool:
        """Return True when any growbox attaches a Lung Room subentry."""
        return any(box.has_lung_room for box in self.growboxes)

    @property
    def has_irrigation(self) -> bool:
        """Return True when any growbox attaches an Irrigation Zone subentry."""
        return any(box.has_irrigation for box in self.growboxes)

    @property
    def has_camera(self) -> bool:
        """Return True when any growbox attaches the demo camera."""
        return any(box.uses_camera for box in self.growboxes)

    @property
    def has_ai_task(self) -> bool:
        """Return True when any growbox attaches the offline AI advisor."""
        return any(box.uses_ai_task for box in self.growboxes)

    @property
    def has_curing(self) -> bool:
        """Return True when any growbox attaches Curing Container subentries."""
        return any(box.has_curing for box in self.growboxes)

    @property
    def required_mock_entities(self) -> tuple[str, ...]:
        """Return all mock HA entities that must exist before configuring this fixture."""
        collected: list[str] = []
        for box in self.growboxes:
            collected.extend(box.referenced_mock_entities())
        return tuple(dict.fromkeys(collected))

    @property
    def device_area_names(self) -> frozenset[str]:
        """Return device names assigned to the demo Grow Room area."""
        names: set[str] = set()
        for box in self.growboxes:
            if box.assign_to_grow_room_area:
                names.add(box.name)
            for sub in box.subentries:
                if sub.subentry_type in {SUBENTRY_TYPE_LUNG_ROOM, SUBENTRY_TYPE_IRRIGATION_ZONE}:
                    names.add(sub.title)
        return frozenset(names)


def _build_full_growboxes() -> tuple[GrowboxFixtureSpec, ...]:
    """Build the full Flower Tent 1 + Drying Tent 60/60 equipment specs shared by default & full."""
    flower_tent_1 = GrowboxFixtureSpec(
        key="flower_tent_1",
        name="Flower Tent 1",
        view_slug="flower_tent_1",
        temp_sensors=("sensor.tent_1_temperature", "sensor.tent_1_lower_temperature"),
        humidity_sensors=("sensor.tent_1_humidity", "sensor.tent_1_lower_humidity"),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        phase_day=10,
        grow_light="light.grow_light",
        lights_on_time=DEFAULT_LIGHTS_ON_TIME,
        exhaust_fan="fan.exhaust_fan",
        exhaust_power_sensor="sensor.tent_1_power",
        carbon_filter_installed=True,
        circulation_fans=("fan.circulation_fan",),
        humidifier="switch.humidifier",
        dehumidifier="switch.dehumidifier",
        operating_mode=OperatingMode.AUTOPILOT.value,
        options_steps=(
            OptionsFlowStepSpec(
                step_id="auxiliary_sensors",
                payload=_freeze_mapping(
                    {
                        CONF_IR_LEAF_TEMP_SENSOR: "sensor.tent_1_leaf_temperature",
                        CONF_PPFD_SENSOR: "sensor.tent_1_ppfd",
                        CONF_CO2_SENSOR: "sensor.tent_1_co2",
                        CONF_TENT_DOOR_SENSOR: "binary_sensor.tent_1_door",
                        CONF_LEAK_SENSOR: "binary_sensor.tent_1_leak",
                        CONF_AI_TASK_ENTITY: "ai_task.demo_advisor",
                        SECTION_POWER_AND_LUX: {
                            CONF_POWER_SENSOR: "sensor.tent_1_power",
                        },
                    }
                ),
            ),
            OptionsFlowStepSpec(
                step_id="camera",
                payload=_freeze_mapping(
                    {
                        _FORM_PRIMARY_CAMERA: _CAMERA_PLACEHOLDER,
                        CONF_TENT_CAMERA_LABEL: "Canopy Cam",
                    }
                ),
            ),
        ),
        subentries=(
            SubentryFlowSpec(
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Grow Room",
                payload=_freeze_mapping(
                    {
                        CONF_ROOM_NAME: "Grow Room",
                        CONF_ROOM_TEMP_SENSORS: ("sensor.lung_room_temperature",),
                        CONF_ROOM_HUMIDITY_SENSORS: ("sensor.lung_room_humidity",),
                        SECTION_LUNG_ROOM_VENTILATION: {
                            CONF_WINDOW_SENSORS: ("binary_sensor.window",),
                            CONF_ROOM_VENTILATION_ENTITY: "fan.room_ventilation",
                            CONF_VENTILATION_RECOVERY_TYPE: (
                                VentilationRecoveryType.HEAT_RECOVERY.value
                            ),
                        },
                        SECTION_LUNG_ROOM_APPLIANCES: {
                            CONF_ROOM_DEHUMIDIFIER: "switch.room_dehumidifier",
                        },
                    }
                ),
            ),
            SubentryFlowSpec(
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Coco Drip Zone",
                payload=_freeze_mapping(
                    {
                        CONF_ZONE_NAME: "Coco Drip Zone",
                        CONF_IRRIGATION_ACTUATOR: "switch.irrigation_pump",
                        CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL.value,
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.tent_1_soil_moisture",
                        SECTION_IRRIGATION_SCHEDULE: {
                            CONF_PULSE_SECONDS: 12,
                        },
                        SECTION_IRRIGATION_SENSORS: {
                            CONF_EC_SENSOR: "sensor.tent_1_reservoir_ec",
                            CONF_PH_SENSOR: "sensor.tent_1_reservoir_ph",
                            CONF_WATER_TEMP_SENSOR: "sensor.tent_1_reservoir_water_temp",
                        },
                    }
                ),
            ),
        ),
        uses_camera=True,
        uses_ai_task=True,
    )

    drying_tent = GrowboxFixtureSpec(
        key="drying_tent_60_60",
        name="Drying Tent 60/60",
        view_slug="drying_tent_60_60",
        temp_sensors=("sensor.tent_2_temperature",),
        humidity_sensors=("sensor.tent_2_humidity",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.DRYING.value,
        phase_day=4,
        lights_on_time=DEFAULT_LIGHTS_ON_TIME,
        exhaust_fan="fan.tent_2_exhaust_fan",
        carbon_filter_installed=True,
        operating_mode=OperatingMode.AUTOPILOT.value,
        subentries=(
            SubentryFlowSpec(
                subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
                title="Jar #1 · Main Colas",
                payload=_freeze_mapping(
                    {
                        CONF_CONTAINER_NAME: "Jar #1 · Main Colas",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_1_humidity",
                        CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_1_temperature",
                        CONF_BURP_ALERT_RH_PCT: 64.0,
                    }
                ),
            ),
            SubentryFlowSpec(
                subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
                title="Jar #2 · Lower Buds",
                payload=_freeze_mapping(
                    {
                        CONF_CONTAINER_NAME: "Jar #2 · Lower Buds",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_2_humidity",
                        CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_2_temperature",
                        CONF_BURP_ALERT_RH_PCT: 64.0,
                    }
                ),
            ),
        ),
    )
    return (flower_tent_1, drying_tent)


def _build_default_preset() -> FixturePreset:
    return FixturePreset(
        name="default",
        description=(
            "Standard README and documentation demo: Flower Tent 1 + Drying Tent 60/60, "
            "Lung Room, Coco Drip irrigation, Canopy Cam, Curing Jars, and offline AI advisor."
        ),
        equipment_tier="full",
        growboxes=_build_full_growboxes(),
        seed_full_demo_history=True,
    )


def _build_minimal_preset() -> FixturePreset:
    minimal_tent = GrowboxFixtureSpec(
        key="minimal_tent",
        name="Minimal Tent",
        view_slug="minimal_tent",
        temp_sensors=("sensor.tent_1_temperature",),
        humidity_sensors=("sensor.tent_1_humidity",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_VEG.value,
        phase_day=14,
        grow_light="light.grow_light",
        lights_on_time=DEFAULT_LIGHTS_ON_TIME,
        exhaust_fan="fan.exhaust_fan",
        carbon_filter_installed=False,
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    return FixturePreset(
        name="minimal",
        description=(
            "Minimal single-tent setup: one temp/humidity probe, exhaust fan, and grow light "
            "only (no climate appliances, auxiliary sensors, Lung Room, camera, or irrigation)."
        ),
        equipment_tier="minimal",
        growboxes=(minimal_tent,),
        post_setup=PostSetupAction(
            input_numbers=MappingProxyType(
                {
                    "input_number.tent_1_temp_sim": 24.4,
                    "input_number.tent_1_rh_sim": 62.0,
                }
            ),
        ),
    )


def _build_basic_preset() -> FixturePreset:
    veg_tent = GrowboxFixtureSpec(
        key="veg_tent",
        name="Veg Tent",
        view_slug="veg_tent",
        temp_sensors=("sensor.tent_1_temperature", "sensor.tent_1_lower_temperature"),
        humidity_sensors=("sensor.tent_1_humidity", "sensor.tent_1_lower_humidity"),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.LATE_VEG.value,
        phase_day=12,
        grow_light="light.grow_light",
        lights_on_time=DEFAULT_LIGHTS_ON_TIME,
        exhaust_fan="fan.exhaust_fan",
        carbon_filter_installed=True,
        circulation_fans=("fan.circulation_fan",),
        humidifier="switch.humidifier",
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    return FixturePreset(
        name="basic",
        description=(
            "Mid-level vegetative single-tent setup: dual canopy/lower probes, grow light, "
            "exhaust fan with carbon filter, circulation fan, and humidifier."
        ),
        equipment_tier="basic",
        growboxes=(veg_tent,),
        post_setup=PostSetupAction(
            input_numbers=MappingProxyType(
                {
                    "input_number.tent_1_temp_sim": 25.0,
                    "input_number.tent_1_lower_temp_sim": 23.6,
                    "input_number.tent_1_rh_sim": 60.0,
                    "input_number.tent_1_lower_rh_sim": 63.0,
                }
            ),
            input_booleans=MappingProxyType({"input_boolean.tent_1_humidifier_on": True}),
        ),
    )


def _build_degraded_preset() -> FixturePreset:
    degraded_tent = GrowboxFixtureSpec(
        key="degraded_tent",
        name="Degraded Tent",
        view_slug="degraded_tent",
        temp_sensors=("sensor.tent_1_temperature", "sensor.tent_1_lower_temperature"),
        humidity_sensors=("sensor.tent_1_humidity", "sensor.tent_1_lower_humidity"),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        phase_day=18,
        grow_light="light.grow_light",
        lights_on_time=DEFAULT_LIGHTS_ON_TIME,
        exhaust_fan="fan.exhaust_fan",
        carbon_filter_installed=True,
        circulation_fans=("fan.circulation_fan",),
        dehumidifier="switch.dehumidifier",
        operating_mode=OperatingMode.AUTOPILOT.value,
        options_steps=(
            OptionsFlowStepSpec(
                step_id="auxiliary_sensors",
                payload=_freeze_mapping(
                    {
                        CONF_TENT_DOOR_SENSOR: "binary_sensor.tent_1_door",
                        CONF_LEAK_SENSOR: "binary_sensor.tent_1_leak",
                    }
                ),
            ),
        ),
    )
    standby_tent = GrowboxFixtureSpec(
        key="standby_tent",
        name="Standby Tent",
        view_slug="standby_tent",
        temp_sensors=("sensor.tent_2_temperature",),
        humidity_sensors=("sensor.tent_2_humidity",),
        genetics_type=GeneticsType.AUTOFLOWER.value,
        initial_phase=GrowthPhase.EARLY_VEG.value,
        phase_day=6,
        lights_on_time=DEFAULT_LIGHTS_ON_TIME,
        exhaust_fan="fan.tent_2_exhaust_fan",
        carbon_filter_installed=True,
        operating_mode=OperatingMode.ADVISOR.value,
    )
    return FixturePreset(
        name="degraded",
        description=(
            "Operational stress & fault fixture: unavailable lower probe, open tent door alert, "
            "active manual exhaust override hold, plus a second tent in advisor mode."
        ),
        equipment_tier="degraded",
        growboxes=(degraded_tent, standby_tent),
        post_setup=PostSetupAction(
            input_numbers=MappingProxyType(
                {
                    "input_number.tent_1_temp_sim": 27.6,
                    "input_number.tent_1_rh_sim": 61.5,
                }
            ),
            input_booleans=MappingProxyType(
                {
                    "input_boolean.tent_1_door_open": True,
                }
            ),
            unavailable_entities=(
                "sensor.tent_1_lower_temperature",
                "sensor.tent_1_lower_humidity",
            ),
            service_calls=(
                (
                    "fan",
                    "set_percentage",
                    MappingProxyType({"entity_id": "fan.exhaust_fan", "percentage": 85}),
                ),
            ),
        ),
    )


def _build_full_preset() -> FixturePreset:
    return FixturePreset(
        name="full",
        description=(
            "Full multi-tent debug fixture mirroring the complete Flower Tent 1 + "
            "Drying Tent 60/60 + Lung Room + Irrigation + Camera + Curing + AI setup."
        ),
        equipment_tier="full",
        growboxes=_build_full_growboxes(),
        seed_full_demo_history=True,
    )


FIXTURE_PRESETS: Final[Mapping[str, FixturePreset]] = MappingProxyType(
    {
        preset.name: preset
        for preset in (
            _build_default_preset(),
            _build_minimal_preset(),
            _build_basic_preset(),
            _build_degraded_preset(),
            _build_full_preset(),
        )
    }
)
FIXTURE_PRESET_NAMES: Final[tuple[str, ...]] = tuple(FIXTURE_PRESETS)
DEBUG_FIXTURE_PRESET_NAMES: Final[tuple[str, ...]] = ("minimal", "basic", "degraded", "full")


def get_fixture_preset(preset_name: str) -> FixturePreset:
    """Look up a named screenshot fixture preset or raise ``ValueError``."""
    preset = FIXTURE_PRESETS.get(preset_name)
    if preset is None:
        raise ValueError(
            f"Unknown fixture preset {preset_name!r}. "
            f"Valid presets: {', '.join(FIXTURE_PRESET_NAMES)}"
        )
    return preset


def resolve_fixture_presets(raw_names: Sequence[str]) -> tuple[FixturePreset, ...]:
    """Parse one or more fixture preset names (supporting comma-separated items) in order."""
    tokens = [part.strip() for raw in raw_names for part in raw.split(",") if part.strip()]
    if not tokens:
        raise ValueError(
            "Fixture list must specify at least one preset. "
            f"Valid presets: {', '.join(FIXTURE_PRESET_NAMES)}"
        )
    return tuple(get_fixture_preset(name) for name in dict.fromkeys(tokens))


def resolve_breakpoints(raw: str | None) -> tuple[tuple[str, int], ...]:
    """Parse a comma-separated breakpoint list of labels or pixel widths."""
    if raw is None:
        return RESPONSIVE_BREAKPOINTS
    by_label = dict(RESPONSIVE_BREAKPOINTS)
    by_width = {str(width): label for label, width in RESPONSIVE_BREAKPOINTS}
    parts = [part.strip() for part in raw.split(",") if part.strip()]
    if not parts:
        valid = ", ".join(by_label)
        raise ValueError(
            f"--breakpoints must specify at least one breakpoint. Valid breakpoints: {valid}"
        )
    resolved_labels: list[str] = []
    unknown: list[str] = []
    for part in parts:
        if part in by_label:
            resolved_labels.append(part)
        elif part in by_width:
            resolved_labels.append(by_width[part])
        else:
            unknown.append(part)
    if unknown:
        valid = ", ".join(by_label)
        raise ValueError(
            f"Unknown --breakpoints value(s): {', '.join(unknown)}. Valid breakpoints: {valid}"
        )
    return tuple((label, by_label[label]) for label in dict.fromkeys(resolved_labels))


def _tent_required_tags(box: GrowboxFixtureSpec) -> tuple[str, ...]:
    """Return custom card tags reliably rendered on ``box``'s main cockpit view."""
    tags: list[str] = ["kraut-control-status-card"]
    if box.uses_camera:
        tags.append("kraut-control-camera-card")
    if box.has_irrigation:
        tags.append("kraut-control-irrigation-card")
    if box.has_curing:
        tags.append("kraut-control-curing-card")
    return tuple(tags)


def responsive_views_for_preset(preset: FixturePreset) -> tuple[ResponsiveViewSpec, ...]:
    """Return the responsive KrautControl dashboard views that exist for ``preset``."""
    primary = preset.primary_growbox
    views: list[ResponsiveViewSpec] = []
    if preset.has_multi_tent:
        views.append(
            ResponsiveViewSpec(
                slug="overview",
                rel_url="/kraut-control/overview",
                required_tags=("kraut-control-overview-card",),
                wait_for_images=preset.has_camera,
            )
        )

    views.append(
        ResponsiveViewSpec(
            slug="tent",
            rel_url=f"/kraut-control/{primary.view_slug}",
            required_tags=_tent_required_tags(primary),
            wait_for_images=primary.uses_camera,
        )
    )

    if (secondary := preset.secondary_growbox) is not None:
        views.append(
            ResponsiveViewSpec(
                slug="secondary-tent",
                rel_url=f"/kraut-control/{secondary.view_slug}",
                required_tags=_tent_required_tags(secondary),
                wait_for_images=secondary.uses_camera,
            )
        )

    views.append(
        ResponsiveViewSpec(
            slug="journal",
            rel_url=f"/kraut-control/{primary.view_slug}-journal",
            required_tags=("kraut-control-journal-card", "kraut-control-run-card"),
            wait_for_images=primary.uses_camera,
        )
    )
    views.append(
        ResponsiveViewSpec(
            slug="devices",
            rel_url=f"/kraut-control/{primary.view_slug}-devices",
            required_tags=("kraut-control-actuators-card",),
            wait_for_images=False,
        )
    )

    if preset.has_lung_room:
        views.append(
            ResponsiveViewSpec(
                slug="lung-room",
                rel_url="/kraut-control/lung-rooms",
                required_tags=(
                    "kraut-control-status-card",
                    "kraut-control-actuators-card",
                    "kraut-control-climate-chart-card",
                ),
                wait_for_images=False,
            )
        )

    views.append(
        ResponsiveViewSpec(
            slug="field-guide",
            rel_url="/kraut-control/field-guide",
            required_tags=("kraut-control-field-guide-card",),
            wait_for_images=False,
        )
    )
    views.append(
        ResponsiveViewSpec(
            slug="settings",
            rel_url="/kraut-control/settings",
            required_tags=("kraut-control-settings-card",),
            scope_tags=("kraut-control-settings-card",),
            wait_for_images=False,
        )
    )
    return tuple(views)


def resolve_responsive_views(
    preset: FixturePreset,
    view_filters: Sequence[str],
) -> tuple[ResponsiveViewSpec, ...]:
    """Filter responsive views for ``preset`` by optional ``--views`` slugs."""
    available = responsive_views_for_preset(preset)
    if not view_filters:
        return available
    tokens = [part.strip() for raw in view_filters for part in raw.split(",") if part.strip()]
    if not tokens:
        return available
    known = set(RESPONSIVE_VIEW_SLUGS)
    unknown = [tok for tok in tokens if tok not in known]
    if unknown:
        raise ValueError(
            f"Unknown --views value(s): {', '.join(unknown)}. "
            f"Valid views: {', '.join(RESPONSIVE_VIEW_SLUGS)}"
        )
    wanted = set(tokens)
    matched = tuple(view for view in available if view.slug in wanted)
    if not matched:
        available_slugs = ", ".join(view.slug for view in available)
        raise ValueError(
            f"--views {tokens!r} matched no views for fixture {preset.name!r}. "
            f"Available views for this fixture: {available_slugs}"
        )
    return matched
