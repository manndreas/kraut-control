"""Pure-Python lookup, validation, and normalization helpers for the Settings Hub catalog."""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from typing import Any, Final

from .specs import (
    SETTING_DEFINITIONS_BY_KEY,
    SETTING_DEFINITIONS_BY_OPTION_KEY,
    SettingDefinition,
    SettingScalarValue,
    SettingValueSpec,
)

_TIME_RE: Final = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$")


class SettingValidationError(ValueError):
    """Typed validation failure carrying a stable machine-readable error code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def get_setting_definition(key: str) -> SettingDefinition:
    """Return the ``SettingDefinition`` for ``key``."""
    return SETTING_DEFINITIONS_BY_KEY[key]


def get_setting_spec(key: str) -> SettingValueSpec:
    """Return the shared ``SettingValueSpec`` for ``key`` (used by entities, flows & WS)."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    if defn.value_spec is None:
        raise KeyError(f"Setting '{key}' has no scalar value_spec")
    return defn.value_spec


def get_numeric_bounds(key: str) -> tuple[float, float, float]:
    """Return ``(min, max, step)`` floats for a numeric catalog setting."""
    spec = get_setting_spec(key)
    if spec.min_value is None or spec.max_value is None or spec.step is None:
        raise KeyError(f"Setting '{key}' has no numeric bounds")
    return (spec.min_value, spec.max_value, spec.step)


def normalize_time_str(raw: Any) -> str:
    """Validate an ``HH:MM`` or ``HH:MM:SS`` string and normalize to ``HH:MM:SS``."""
    if not isinstance(raw, str):
        raise SettingValidationError("invalid_time", "Time value must be an HH:MM string.")
    match = _TIME_RE.match(raw.strip())
    if match is None:
        raise SettingValidationError("invalid_time", f"Invalid time string '{raw}'.")
    hh, mm, ss = match.group(1), match.group(2), match.group(3) or "00"
    return f"{hh}:{mm}:{ss}"


def _validate_select_value(key: str, spec: SettingValueSpec, raw_value: Any) -> int | str:
    if spec.store_as_int:
        if isinstance(raw_value, bool):
            raise SettingValidationError(
                "invalid_type", f"Setting '{key}' expects an integer option."
            )
        if isinstance(raw_value, int):
            candidate = str(raw_value)
        elif isinstance(raw_value, float) and math.isfinite(raw_value) and raw_value.is_integer():
            candidate = str(int(raw_value))
        elif isinstance(raw_value, str) and raw_value.strip().isdigit():
            candidate = str(int(raw_value.strip()))
        else:
            raise SettingValidationError(
                "invalid_option", f"Invalid option '{raw_value}' for '{key}'."
            )
        if candidate not in spec.options:
            raise SettingValidationError(
                "invalid_option", f"Option '{candidate}' not allowed for '{key}'."
            )
        return int(candidate)
    if not isinstance(raw_value, str) or raw_value not in spec.options:
        raise SettingValidationError(
            "invalid_option", f"Option '{raw_value}' not allowed for '{key}'."
        )
    return raw_value


def _validate_numeric_value(key: str, spec: SettingValueSpec, raw_value: Any) -> float | int:
    if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
        raise SettingValidationError("invalid_type", f"Setting '{key}' expects a numeric value.")
    val_f = float(raw_value)
    if not math.isfinite(val_f):
        raise SettingValidationError("invalid_type", f"Setting '{key}' must be finite.")
    if spec.min_value is not None and val_f < spec.min_value - 1e-9:
        raise SettingValidationError(
            "out_of_range",
            f"Setting '{key}' must be >= {spec.min_value}.",
        )
    if spec.max_value is not None and val_f > spec.max_value + 1e-9:
        raise SettingValidationError(
            "out_of_range",
            f"Setting '{key}' must be <= {spec.max_value}.",
        )
    if spec.value_type == "int":
        return int(round(val_f))
    if spec.step is not None and spec.step > 0:
        step_str = f"{spec.step:.10f}".rstrip("0")
        decimals = len(step_str.split(".")[1]) if "." in step_str else 0
        return round(val_f, max(decimals, 4) if decimals >= 3 else decimals)
    return val_f


def validate_setting_value(key: str, raw_value: Any) -> SettingScalarValue:
    """Validate and coerce ``raw_value`` against the catalog's ``SettingValueSpec``."""
    defn = SETTING_DEFINITIONS_BY_KEY.get(key)
    if defn is None:
        raise SettingValidationError("unknown_setting", f"Unknown setting '{key}'.")
    spec = defn.value_spec
    if spec is None:
        raise SettingValidationError(
            "not_editable", f"Setting '{key}' cannot be edited inline via update_setting."
        )
    if spec.value_type == "bool":
        if not isinstance(raw_value, bool):
            raise SettingValidationError("invalid_type", f"Setting '{key}' expects a boolean.")
        return raw_value
    if spec.value_type == "time":
        return normalize_time_str(raw_value)
    if spec.value_type == "select":
        return _validate_select_value(key, spec, raw_value)
    return _validate_numeric_value(key, spec, raw_value)


def normalize_options_mapping(values: Mapping[str, Any]) -> dict[str, Any]:
    """Normalize option-keyed scalar values to canonical catalog types (e.g. ``int`` vs ``float``)."""
    normalized: dict[str, Any] = {}
    for option_key, raw_value in values.items():
        defn = SETTING_DEFINITIONS_BY_OPTION_KEY.get(option_key)
        if defn is not None and defn.value_spec is not None:
            normalized[option_key] = validate_setting_value(defn.key, raw_value)
        else:
            normalized[option_key] = raw_value
    return normalized


def is_setting_equal(
    spec: SettingValueSpec, current: SettingScalarValue, other: SettingScalarValue
) -> bool:
    """Compare two validated scalar values for ``spec`` with float tolerance & time normalization."""
    if spec.value_type == "bool":
        return bool(current) is bool(other)
    if spec.value_type == "time":
        return normalize_time_str(str(current)) == normalize_time_str(str(other))
    if spec.value_type == "select":
        return str(current) == str(other)
    if (
        isinstance(current, (int, float))
        and not isinstance(current, bool)
        and isinstance(other, (int, float))
        and not isinstance(other, bool)
    ):
        return abs(float(current) - float(other)) <= 1e-6
    return current == other
