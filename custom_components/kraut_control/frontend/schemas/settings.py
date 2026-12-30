"""TypedDict schemas for Settings Hub WebSocket payloads."""

from typing import Literal, NotRequired, TypedDict

from .actuators import LightsOnShiftPayload
from .common import CalibrationSensorInfo, ClimateProbeMetric, SensorPlacementKind

type SettingsSourceKind = Literal["live_control", "options", "reconfigure", "subentry"]
type SettingsControlDomain = Literal["number", "switch", "select"]
type SettingsHintTone = Literal["info", "warn", "ok"]
type SettingsInactiveGroup = Literal["manual_targets", "phase_offsets", "leaf_temp_offsets"]
type SettingsOptionValueType = Literal["number", "int", "bool", "select", "time"]
type SettingsOptionScope = Literal["growbox", "global"]


class SettingsSelectOption(TypedDict):
    """Single option in an inline ``select`` entity or option control."""

    value: str
    label: str


class SettingsEntityControl(TypedDict):
    """Inline Home Assistant ``EntityCategory.CONFIG`` control metadata."""

    entity_id: str
    domain: SettingsControlDomain
    min: NotRequired[float | None]
    max: NotRequired[float | None]
    step: NotRequired[float | None]
    unit: NotRequired[str | None]
    options: NotRequired[list[SettingsSelectOption]]
    disabled_in_registry: NotRequired[bool]
    default_value: NotRequired[float | bool | str | None]


class SettingsOptionControl(TypedDict):
    """Inline validated ``entry.options`` control metadata."""

    value_type: SettingsOptionValueType
    # PEP 484 treats int as float; omitting int avoids ``number | number`` in ws_types.ts.
    raw_value: float | bool | str
    default_value: float | bool | str
    min: NotRequired[float | None]
    max: NotRequired[float | None]
    step: NotRequired[float | None]
    unit: NotRequired[str | None]
    options: NotRequired[list[SettingsSelectOption]]
    mid_run_risky: bool
    scope: SettingsOptionScope


class SettingsRowItem(TypedDict):
    """Single setting row inside a ``SettingsGroupPayload``."""

    id: str
    key: str
    group: str
    label: str
    description: str
    source: SettingsSourceKind
    source_label: str
    menu_path: str
    deep_link: str
    value_display: str
    default_display: NotRequired[str | None]
    unit: NotRequired[str | None]
    is_modified: bool
    is_expert: bool
    requires_reload: bool
    is_active_limit: NotRequired[bool]
    inactive_group: NotRequired[SettingsInactiveGroup | None]
    effective_hint: NotRequired[str | None]
    effective_tone: NotRequired[SettingsHintTone | None]
    keywords: str
    entry_id: NotRequired[str | None]
    can_reset: NotRequired[bool]
    entity_control: NotRequired[SettingsEntityControl | None]
    option_control: NotRequired[SettingsOptionControl | None]
    sub_block_id: NotRequired[str | None]
    sub_block_label: NotRequired[str | None]


class SettingsGroupPayload(TypedDict):
    """Grouped topic section inside the Settings Hub."""

    key: str
    title: str
    icon: str
    configured: bool
    modified_count: int
    room_key: NotRequired[str | None]
    shared_tents: NotRequired[list[str]]
    add_hint: NotRequired[str | None]
    deep_link: str
    rows: list[SettingsRowItem]


class SettingsWiringBindingItem(TypedDict):
    """Single resolved physical actuator binding in the read-only wiring summary."""

    role: str
    role_label: str
    actuator_id: str
    control_entity_id: str
    control_name: str
    mode_select_entity_id: NotRequired[str | None]
    power_switch_entity_id: NotRequired[str | None]
    power_sensor_entity_id: NotRequired[str | None]
    power_sensor_shared: bool
    cross_device: NotRequired[bool]


class SettingsWiringAmbiguousGroup(TypedDict):
    """Same-device entities that could not be unambiguously auto-grouped."""

    role: str
    role_label: str
    entity_ids: list[str]
    reason: Literal["multiple_controls", "ambiguous_auxiliaries"]


class SettingsWiringSensorItem(TypedDict):
    """Single configured tent sensor and its resolved placement."""

    entity_id: str
    name: str
    metric: Literal["temperature", "humidity", "fire_detector"]
    placement: SensorPlacementKind
    placement_label: str


class SettingsWiringSubentryItem(TypedDict):
    """Single attached ConfigSubentry summary in the read-only wiring summary."""

    subentry_id: str
    subentry_type: str
    subentry_type_label: str
    title: str
    entity_ids: list[str]


class SettingsHardwareWiringSummary(TypedDict):
    """Read-only hardware wiring overview for one growbox (editing stays in HA flows)."""

    bindings: list[SettingsWiringBindingItem]
    sensors: list[SettingsWiringSensorItem]
    subentries: list[SettingsWiringSubentryItem]
    ambiguous_group_count: int
    ambiguous_groups: NotRequired[list[SettingsWiringAmbiguousGroup]]
    deep_link: str


class SettingsGrowboxPayload(TypedDict):
    """All topic groups for a single loaded growbox in ``SettingsCatalogPayload``."""

    entry_id: str
    name: str
    phase: str
    phase_label: str
    operating_mode: str
    operating_mode_label: str
    status_entity_id: NotRequired[str | None]
    active_lights_on_shift: NotRequired[LightsOnShiftPayload | None]
    view_path: NotRequired[str | None]
    devices_path: NotRequired[str | None]
    journal_path: NotRequired[str | None]
    modified_count: int
    groups: list[SettingsGroupPayload]
    hardware_wiring: NotRequired[SettingsHardwareWiringSummary]
    sensor_calibrations: NotRequired[list[CalibrationSensorInfo]]


class SettingsCatalogPayload(TypedDict):
    """Admin-only payload for ``kraut_control/settings_catalog``."""

    found: bool
    language: str
    scope: str
    integration_url: str
    lung_rooms_path: NotRequired[str | None]
    settings_path: NotRequired[str | None]
    global_group: NotRequired[SettingsGroupPayload | None]
    growboxes: list[SettingsGrowboxPayload]
    server_now_utc: NotRequired[str]
    empty_message: NotRequired[str]


class SettingsUpdateResultPayload(TypedDict):
    """Admin-only response for ``kraut_control/update_setting``."""

    ok: bool
    entry_id: str
    key: str
    value: float | bool | str
    reloaded: bool


class SensorCalibrationUpdatePayload(TypedDict):
    """Admin-only response for ``kraut_control/set_sensor_calibration``."""

    ok: bool
    entry_id: str
    entity_id: str
    metric: ClimateProbeMetric
    offset: float | None
    calibrated_at: str | None
    synced_entries: int


class SettingsExportPayload(TypedDict):
    """Admin-only scalar settings export payload for ``kraut_control/export_settings``."""

    schema_version: int
    exported_at_utc: str
    growbox: str
    entry_id: str
    diff_count: int
    diff: dict[str, float | bool | str]
    all_settings: dict[str, float | bool | str]


class SettingsImportDiffItem(TypedDict):
    """Single previewed or applied change inside ``SettingsImportResultPayload``."""

    key: str
    label: str
    current_display: str
    next_display: str
    mid_run_risky: bool
    requires_reload: bool


class SettingsImportResultPayload(TypedDict):
    """Admin-only response for ``kraut_control/import_settings``."""

    ok: bool
    dry_run: bool
    entry_id: str
    applied_count: int
    skipped_keys: list[str]
    invalid_keys: dict[str, str]
    changes: list[SettingsImportDiffItem]
    requires_reload: bool
    has_mid_run_risky: bool


class ResetSetupRecommendationsPayload(TypedDict):
    """Admin-only response for ``kraut_control/reset_setup_recommendations``."""

    ok: bool
    entry_id: str
    cleared_roles: int


class IssueReportPayload(TypedDict):
    """Admin-only redacted GitHub issue-report URL for ``kraut_control/issue_report``."""

    url: str
    growbox_count: int
