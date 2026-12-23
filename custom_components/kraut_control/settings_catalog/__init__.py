"""Declarative Settings Hub catalog & shared scalar value specs for KrautControl.

Single source of truth for user-facing setting groups, scalar option bounds/defaults,
display metadata, validation rules, expert flags, mid-run risk markers, reload behavior,
and bilingual search keywords.
"""

from __future__ import annotations

from .specs import (
    EXPORTABLE_SETTING_KEYS,
    GLOBAL_GROUP_SPEC,
    GROWBOX_GROUP_SPECS,
    INTEGRATION_SETTINGS_URL,
    SETTING_DEFINITIONS,
    SETTING_DEFINITIONS_BY_KEY,
    SETTING_DEFINITIONS_BY_OPTION_KEY,
    SETTINGS_EXPORT_SCHEMA_VERSION,
    TUNING_BOUNDS,
    VALID_GROUP_KEYS,
    CatalogControlDomain,
    CatalogSourceKind,
    SettingDefinition,
    SettingGroupSpec,
    SettingScalarValue,
    SettingScopeKind,
    SettingValueSpec,
    SettingValueType,
    TuningBound,
)
from .validation import (
    SettingValidationError,
    get_numeric_bounds,
    get_setting_definition,
    get_setting_spec,
    is_setting_equal,
    normalize_options_mapping,
    normalize_time_str,
    validate_setting_value,
)

__all__ = [
    "EXPORTABLE_SETTING_KEYS",
    "GLOBAL_GROUP_SPEC",
    "GROWBOX_GROUP_SPECS",
    "INTEGRATION_SETTINGS_URL",
    "SETTINGS_EXPORT_SCHEMA_VERSION",
    "SETTING_DEFINITIONS",
    "SETTING_DEFINITIONS_BY_KEY",
    "SETTING_DEFINITIONS_BY_OPTION_KEY",
    "TUNING_BOUNDS",
    "VALID_GROUP_KEYS",
    "CatalogControlDomain",
    "CatalogSourceKind",
    "SettingDefinition",
    "SettingGroupSpec",
    "SettingScalarValue",
    "SettingScopeKind",
    "SettingValidationError",
    "SettingValueSpec",
    "SettingValueType",
    "TuningBound",
    "get_numeric_bounds",
    "get_setting_definition",
    "get_setting_spec",
    "is_setting_equal",
    "normalize_options_mapping",
    "normalize_time_str",
    "validate_setting_value",
]
