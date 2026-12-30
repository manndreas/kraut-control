"""Pure-Python lookup, validation, and normalization helpers for the Settings Hub catalog."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Final

from ..coercion import strict_finite_float
from ..i18n import t
from .specs import (
    SETTING_DEFINITIONS_BY_KEY,
    SETTING_DEFINITIONS_BY_OPTION_KEY,
    SettingScalarValue,
    SettingValueSpec,
)

# ASCII-only digits and \Z reject Unicode numerals (e.g. Arabic-Indic) and trailing newlines.
_TIME_RE: Final = re.compile(r"\A([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\Z", re.ASCII)
_NUMERIC_BOUND_EPSILON: Final = 1e-9
_FLOAT_EQUALITY_TOLERANCE: Final = 1e-6


class SettingValidationError(ValueError):
    """Typed validation failure carrying a stable machine-readable error code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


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


def normalize_time_str(raw: object, *, language: str | None = None) -> str:
    """Validate an ``HH:MM`` or ``HH:MM:SS`` string and normalize to ``HH:MM:SS``."""
    match = _TIME_RE.match(raw.strip(" \t")) if isinstance(raw, str) else None
    if match is None:
        raise SettingValidationError(
            "invalid_time", t(language, "backend_widgets.errors.invalid_time_hhmm")
        )
    hh, mm, ss = match.group(1), match.group(2), match.group(3) or "00"
    return f"{hh}:{mm}:{ss}"


def _parse_int_select_option(raw: object, options: tuple[str, ...]) -> int | None:
    """Coerce an int, whole float, or ASCII-digit string into an allowed ``int`` option."""
    if isinstance(raw, bool):
        return None
    if isinstance(raw, str):
        stripped = raw.strip(" \t")
        if not (stripped.isascii() and stripped.isdigit()):
            return None
        canonical = stripped.lstrip("0") or "0"
        return int(canonical) if canonical in options else None
    if isinstance(raw, int):
        candidate = int(raw)
    elif (val_f := strict_finite_float(raw)) is not None and val_f.is_integer():
        candidate = int(val_f)
    else:
        return None
    # Compare as Python ints so huge integers never hit int_max_str_digits via str().
    return candidate if candidate in {int(opt) for opt in options} else None


def _validate_select_value(key: str, spec: SettingValueSpec, raw_value: object) -> int | str:
    if spec.store_as_int:
        if isinstance(raw_value, bool):
            raise SettingValidationError(
                "invalid_type", f"Setting '{key}' expects an integer option."
            )
        parsed = _parse_int_select_option(raw_value, spec.options)
        if parsed is None:
            raise SettingValidationError(
                "invalid_option",
                f"Option not allowed for '{key}' (allowed: {', '.join(spec.options)}).",
            )
        return parsed
    if not isinstance(raw_value, str) or raw_value not in spec.options:
        raise SettingValidationError(
            "invalid_option",
            f"Option not allowed for '{key}' (allowed: {', '.join(spec.options)}).",
        )
    return str(raw_value)


def _validate_numeric_value(
    key: str,
    spec: SettingValueSpec,
    raw_value: object,
    *,
    language: str | None = None,
) -> float | int:
    val_f = strict_finite_float(raw_value)
    if val_f is None:
        raise SettingValidationError(
            "invalid_type", f"Setting '{key}' expects a finite numeric value."
        )
    if spec.min_value is not None:
        if val_f < spec.min_value - _NUMERIC_BOUND_EPSILON:
            raise SettingValidationError(
                "out_of_range",
                t(
                    language,
                    "backend_widgets.errors.setting_out_of_min",
                    key=key,
                    min=spec.min_value,
                ),
            )
        val_f = max(val_f, spec.min_value)
    if spec.max_value is not None:
        if val_f > spec.max_value + _NUMERIC_BOUND_EPSILON:
            raise SettingValidationError(
                "out_of_range",
                t(
                    language,
                    "backend_widgets.errors.setting_out_of_max",
                    key=key,
                    max=spec.max_value,
                ),
            )
        val_f = min(val_f, spec.max_value)
    if spec.value_type == "int":
        return int(round(val_f))
    if spec.step is not None and spec.step > 0:
        decimals = len(f"{spec.step:.10f}".rstrip("0").partition(".")[2])
        # Preserve 4 decimals for fine steps (e.g. lux_to_ppfd_factor step 0.001, default 0.0185).
        precision = max(decimals, 4) if decimals >= 3 else decimals
        val_f = round(val_f, precision)
    # Canonicalize IEEE-754 negative zero (-0.0 -> 0.0) without altering other finite floats.
    return val_f + 0.0


def validate_setting_value(
    key: str,
    raw_value: object,
    *,
    language: str | None = None,
) -> SettingScalarValue:
    """Validate and coerce ``raw_value`` against the catalog's ``SettingValueSpec``."""
    defn = SETTING_DEFINITIONS_BY_KEY.get(key)
    if defn is None:
        raise SettingValidationError(
            "unknown_setting",
            t(language, "backend_widgets.errors.unknown_setting", key=key),
        )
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
        return normalize_time_str(raw_value, language=language)
    if spec.value_type == "select":
        return _validate_select_value(key, spec, raw_value)
    return _validate_numeric_value(key, spec, raw_value, language=language)


def normalize_options_mapping(values: Mapping[str, object]) -> dict[str, object]:
    """Normalize option-keyed scalar values to canonical catalog types (e.g. ``int`` vs ``float``)."""
    normalized: dict[str, object] = {}
    for option_key, raw_value in values.items():
        defn = SETTING_DEFINITIONS_BY_OPTION_KEY.get(option_key)
        if defn is not None:
            normalized[option_key] = validate_setting_value(defn.key, raw_value)
        else:
            normalized[option_key] = raw_value
    return normalized


def is_setting_equal(spec: SettingValueSpec, current: object, other: object) -> bool:
    """Compare two scalar values for ``spec`` with float tolerance & time normalization."""
    if spec.value_type == "bool":
        return isinstance(current, bool) and isinstance(other, bool) and current is other
    if spec.value_type == "time":
        try:
            return normalize_time_str(current) == normalize_time_str(other)
        except SettingValidationError:
            return False
    if spec.value_type == "select":
        if spec.store_as_int:
            cur_i = _parse_int_select_option(current, spec.options)
            oth_i = _parse_int_select_option(other, spec.options)
            return cur_i is not None and cur_i == oth_i
        return isinstance(current, str) and isinstance(other, str) and current == other
    cur_f = strict_finite_float(current)
    oth_f = strict_finite_float(other)
    return (
        cur_f is not None and oth_f is not None and abs(cur_f - oth_f) <= _FLOAT_EQUALITY_TOLERANCE
    )
