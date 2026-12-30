"""Unit tests for low-level flow selector, section, catalog, and reconfigure helpers."""

from __future__ import annotations

import math
from types import MappingProxyType
from typing import Any, cast

import probatio as vol
import pytest
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentry,
    ConfigSubentryFlow,
    SubentryFlowResult,
)
from homeassistant.data_entry_flow import FlowResultType, section
from homeassistant.helpers import selector
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.flows import selectors as sel
from custom_components.kraut_control.flows.selectors import (
    catalog_bool_field,
    catalog_number_field,
    catalog_select_field,
    catalog_time_field,
    finish_reconfigure,
    flatten_sections,
    has_custom_catalog_values,
    number_field,
    opt_entities,
    opt_entity,
    req_entities,
    schema_from_fields,
    section_defaults,
    section_entry,
    select_field,
)

from ._helpers import async_noop_listener


def _default_value(marker: vol.Required | vol.Optional) -> Any:
    """Return the evaluated default of a Probatio marker."""
    assert callable(marker.default)
    return marker.default()


def test_dunder_all_is_sorted_and_complete() -> None:
    """Exported symbols in ``__all__`` stay sorted and resolve cleanly."""
    assert sel.__all__ == sorted(sel.__all__)
    assert set(sel.__all__) == {
        "catalog_bool_field",
        "catalog_number_field",
        "catalog_select_field",
        "catalog_time_field",
        "finish_reconfigure",
        "flatten_sections",
        "has_custom_catalog_values",
        "number_field",
        "opt_entities",
        "opt_entity",
        "req_entities",
        "schema_from_fields",
        "section_defaults",
        "section_entry",
        "select_field",
    }
    for name in sel.__all__:
        assert hasattr(sel, name)


def test_schema_from_fields_and_section_entry() -> None:
    """Schema builders assemble Probatio schemas and collapsible HA sections."""
    empty_schema = schema_from_fields()
    assert empty_schema({}) == {}

    sec_marker, sec_val = section_entry(
        "advanced",
        (number_field(key, 10, min_value=0, max_value=20, step=1) for key in ("a", "b")),
        collapsed=True,
    )
    assert isinstance(sec_marker, vol.Optional)
    assert sec_marker.schema == "advanced"
    assert isinstance(sec_val, section)
    assert sec_val.options == {"collapsed": True}
    assert sec_val.schema({}) == {"a": 10.0, "b": 10.0}

    expanded_marker, expanded_val = section_entry("open", (), collapsed=False)
    assert expanded_marker.schema == "open"
    assert expanded_val.options == {"collapsed": False}

    built = schema_from_fields(
        number_field("x", 5, min_value=1, max_value=10, step=1),
        (sec_marker, sec_val),
    )
    assert built({"x": 7}) == {"x": 7.0}


def test_section_defaults_handles_nested_empty_missing_and_non_mapping() -> None:
    """Nested mappings win (even when empty); absent or non-mapping values fall back."""
    nested = {"quiet_hours_enabled": True}
    assert section_defaults({"quiet": nested, "quiet_hours_enabled": False}, "quiet") is nested

    empty_nested: dict[str, object] = {}
    assert section_defaults({"quiet": empty_nested, "other": 1}, "quiet") is empty_nested

    flat = {"quiet_hours_enabled": True}
    assert section_defaults(flat, "quiet") is flat

    for non_mapping in (None, "quiet", 42, ["a"]):
        data: dict[str, object] = {"quiet": non_mapping, "quiet_hours_enabled": True}
        assert section_defaults(data, "quiet") is data


def test_flatten_sections_flattens_mappings_and_guards_bare_strings() -> None:
    """Flattening merges section mappings, strips non-mappings, and rejects bare string keys."""
    original: dict[str, Any] = {
        "top": "keep",
        "sec_a": {"a": 1, "shared": "from_a"},
        "sec_b": {"b": 2, "shared": "from_b"},
        "sec_none": None,
        "sec_str": "not_a_mapping",
        "sec_list": ["x"],
    }
    flat = flatten_sections(
        original,
        ("sec_a", "sec_b", "sec_missing", "sec_none", "sec_str", "sec_list"),
    )
    assert flat == {"top": "keep", "a": 1, "b": 2, "shared": "from_b"}
    assert list(flat) == ["top", "a", "shared", "b"]
    assert "sec_a" in original
    assert original["sec_a"] == {"a": 1, "shared": "from_a"}

    with pytest.raises(TypeError, match="not a bare string"):
        flatten_sections({"a": 1, "quiet": {"k": "v"}}, "quiet")
    with pytest.raises(TypeError, match="not a bare string"):
        flatten_sections({"a": 1}, cast(Any, b"quiet"))


class _StubConfigFlow(ConfigFlow):
    """Minimal ConfigFlow double recording reconfigure finish calls."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []

    def async_update_and_abort(self, *args: Any, **kwargs: Any) -> ConfigFlowResult:
        self.calls.append(("update_and_abort", args, kwargs))
        return cast(
            ConfigFlowResult,
            {"type": FlowResultType.ABORT, "reason": kwargs["reason"]},
        )

    def async_update_reload_and_abort(self, *args: Any, **kwargs: Any) -> ConfigFlowResult:
        self.calls.append(("update_reload_and_abort", args, kwargs))
        return cast(
            ConfigFlowResult,
            {"type": FlowResultType.ABORT, "reason": kwargs["reason"]},
        )


class _StubSubentryFlow(ConfigSubentryFlow):
    """Minimal ConfigSubentryFlow double recording reconfigure finish calls."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []

    def async_update_and_abort(self, *args: Any, **kwargs: Any) -> SubentryFlowResult:
        self.calls.append(("update_and_abort", args, kwargs))
        return cast(
            SubentryFlowResult,
            {"type": FlowResultType.ABORT, "reason": kwargs["reason"]},
        )

    def async_update_reload_and_abort(self, *args: Any, **kwargs: Any) -> SubentryFlowResult:
        self.calls.append(("update_reload_and_abort", args, kwargs))
        return cast(
            SubentryFlowResult,
            {"type": FlowResultType.ABORT, "reason": kwargs["reason"]},
        )


def test_finish_reconfigure_for_config_flow_loaded_and_unloaded() -> None:
    """ConfigFlow reconfigure avoids double reload when listeners are registered."""
    entry: ConfigEntry[Any] = MockConfigEntry(domain=DOMAIN, title="Tent A", data={})
    flow = _StubConfigFlow()

    res_unloaded = finish_reconfigure(
        flow,
        entry,
        title="Tent B",
        data={"name": "Tent B"},
        unique_id="tent_b",
    )
    assert res_unloaded["reason"] == "reconfigure_successful"
    assert flow.calls[-1] == (
        "update_reload_and_abort",
        (entry,),
        {
            "title": "Tent B",
            "data": {"name": "Tent B"},
            "unique_id": "tent_b",
            "reason": "reconfigure_successful",
            "reload_even_if_entry_is_unchanged": False,
        },
    )

    entry.add_update_listener(async_noop_listener)
    res_loaded = finish_reconfigure(
        flow,
        entry,
        title="Tent C",
        data={"name": "Tent C"},
        unique_id="tent_c",
        reason="custom_reason",
    )
    assert res_loaded["reason"] == "custom_reason"
    assert flow.calls[-1] == (
        "update_and_abort",
        (entry,),
        {
            "title": "Tent C",
            "data": {"name": "Tent C"},
            "unique_id": "tent_c",
            "reason": "custom_reason",
        },
    )

    res_with_opts = finish_reconfigure(
        flow,
        entry,
        title="Tent D",
        data={"name": "Tent D"},
        unique_id="tent_d",
        options={"sensor_calibrations": {"sensor.t": {"offset": 0.5}}},
    )
    assert res_with_opts["reason"] == "reconfigure_successful"
    assert flow.calls[-1][2]["options"] == {"sensor_calibrations": {"sensor.t": {"offset": 0.5}}}


def test_finish_reconfigure_for_subentry_flow_loaded_and_unloaded() -> None:
    """ConfigSubentryFlow reconfigure passes ``(entry, subentry)`` in both states."""
    entry: ConfigEntry[Any] = MockConfigEntry(domain=DOMAIN, title="Tent A", data={})
    subentry = ConfigSubentry(
        data=MappingProxyType({"zone_name": "Zone 1"}),
        subentry_type="irrigation_zone",
        title="Zone 1",
        unique_id="irrigation_zone:zone_1",
    )
    flow = _StubSubentryFlow()

    res_unloaded = finish_reconfigure(
        flow,
        entry,
        subentry,
        title="Zone 1 Updated",
        data={"zone_name": "Zone 1 Updated"},
        unique_id="irrigation_zone:zone_1_updated",
    )
    assert res_unloaded["reason"] == "reconfigure_successful"
    assert flow.calls[-1] == (
        "update_reload_and_abort",
        (entry, subentry),
        {
            "title": "Zone 1 Updated",
            "data": {"zone_name": "Zone 1 Updated"},
            "unique_id": "irrigation_zone:zone_1_updated",
            "reason": "reconfigure_successful",
            "reload_even_if_entry_is_unchanged": False,
        },
    )

    entry.add_update_listener(async_noop_listener)
    res_loaded = finish_reconfigure(
        flow,
        entry,
        subentry,
        title="Zone 1 Final",
        data={"zone_name": "Zone 1 Final"},
        unique_id="irrigation_zone:zone_1_final",
    )
    assert res_loaded["reason"] == "reconfigure_successful"
    assert flow.calls[-1] == (
        "update_and_abort",
        (entry, subentry),
        {
            "title": "Zone 1 Final",
            "data": {"zone_name": "Zone 1 Final"},
            "unique_id": "irrigation_zone:zone_1_final",
            "reason": "reconfigure_successful",
        },
    )


@pytest.mark.parametrize(
    ("defaults", "keys", "expected"),
    [
        ({}, (), False),
        ({}, ("quiet_hours_enabled", "manual_hold_minutes"), False),
        ({"register_sidebar_dashboard": None}, ("register_sidebar_dashboard",), False),
        # Falsy custom values must be detected when defaults are truthy / non-zero.
        ({"register_sidebar_dashboard": False}, ("register_sidebar_dashboard",), True),
        ({"manual_hold_minutes": 0}, ("manual_hold_minutes",), True),
        ({"electricity_price_per_kwh": 0.0}, ("electricity_price_per_kwh",), True),
        ({"electricity_price_per_kwh": -0.0}, ("electricity_price_per_kwh",), True),
        ({"day_leaf_temp_offset_c": 0}, ("day_leaf_temp_offset",), True),
        # Falsy defaults match defaults.
        ({"quiet_hours_enabled": False}, ("quiet_hours_enabled",), False),
        ({"heat_limited_light_max_cut_pct": 0.0}, ("heat_limited_light_max_cut_pct",), False),
        ({"camera_snapshots_per_day": 0}, ("camera_snapshots_per_day",), False),
        # Non-bool values must not flip bool settings via Python truthiness.
        ({"quiet_hours_enabled": "false"}, ("quiet_hours_enabled",), False),
        ({"quiet_hours_enabled": 1}, ("quiet_hours_enabled",), False),
        ({"register_sidebar_dashboard": ""}, ("register_sidebar_dashboard",), False),
        ({"register_sidebar_dashboard": 0}, ("register_sidebar_dashboard",), False),
        ({"quiet_hours_enabled": True}, ("quiet_hours_enabled",), True),
        # Numeric parsing, float tolerance, clamping, and invalid fallbacks.
        ({"day_leaf_temp_offset_c": "-1.5"}, ("day_leaf_temp_offset",), False),
        ({"day_leaf_temp_offset_c": -1.5000001}, ("day_leaf_temp_offset",), False),
        ({"day_leaf_temp_offset_c": -2.0}, ("day_leaf_temp_offset",), True),
        ({"heat_limited_light_max_cut_pct": -5.0}, ("heat_limited_light_max_cut_pct",), False),
        ({"min_dim_percent": 0.0}, ("min_dim_percent",), True),
        ({"manual_hold_minutes": True}, ("manual_hold_minutes",), False),
        ({"manual_hold_minutes": float("nan")}, ("manual_hold_minutes",), False),
        ({"manual_hold_minutes": "bad"}, ("manual_hold_minutes",), False),
        # Time normalization and corrupt time fallback.
        ({"quiet_hours_start": "22:00"}, ("quiet_hours_start",), False),
        ({"quiet_hours_start": "22:00:00"}, ("quiet_hours_start",), False),
        ({"quiet_hours_start": "21:30"}, ("quiet_hours_start",), True),
        ({"quiet_hours_start": ""}, ("quiet_hours_start",), False),
        ({"quiet_hours_start": "25:99"}, ("quiet_hours_start",), False),
        ({"quiet_hours_start": 123}, ("quiet_hours_start",), False),
        # String select and int-stored select handling.
        ({"auto_export_format": "markdown"}, ("auto_export_format",), False),
        ({"auto_export_format": "json"}, ("auto_export_format",), True),
        ({"auto_export_format": "xml"}, ("auto_export_format",), False),
        ({"auto_export_format": ""}, ("auto_export_format",), False),
        ({"camera_snapshots_per_day": "0"}, ("camera_snapshots_per_day",), False),
        ({"camera_snapshots_per_day": 0.0}, ("camera_snapshots_per_day",), False),
        ({"camera_snapshots_per_day": 2}, ("camera_snapshots_per_day",), True),
        ({"camera_snapshots_per_day": "2"}, ("camera_snapshots_per_day",), True),
        ({"camera_snapshots_per_day": 2.0}, ("camera_snapshots_per_day",), True),
        ({"camera_snapshots_per_day": "02"}, ("camera_snapshots_per_day",), True),
        ({"camera_snapshots_per_day": True}, ("camera_snapshots_per_day",), False),
        ({"camera_snapshots_per_day": 99}, ("camera_snapshots_per_day",), False),
        ({"camera_snapshots_per_day": "invalid"}, ("camera_snapshots_per_day",), False),
        # Multiple keys stop on the first customized entry.
        (
            {"register_sidebar_dashboard": True, "auto_export_format": "json"},
            ("register_sidebar_dashboard", "auto_export_format"),
            True,
        ),
    ],
)
def test_has_custom_catalog_values(
    defaults: dict[str, object],
    keys: tuple[str, ...],
    expected: bool,
) -> None:
    """Verify catalog customization detection across all scalar value types."""
    assert has_custom_catalog_values(defaults, keys) is expected


def test_has_custom_catalog_values_rejects_bare_string_and_unknown_key() -> None:
    """Reject bare strings for ``keys`` and surface missing catalog keys."""
    with pytest.raises(TypeError, match="not a bare string"):
        has_custom_catalog_values({}, "quiet_hours_enabled")
    with pytest.raises(TypeError, match="not a bare string"):
        has_custom_catalog_values({}, cast(Any, b"quiet_hours_enabled"))
    with pytest.raises(KeyError):
        has_custom_catalog_values({}, ("unknown_setting",))


def test_number_field_clamps_and_sanitizes_defaults() -> None:
    """Clamp numeric defaults to ``[min, max]`` and sanitize bool/non-finite inputs."""
    marker_int, num_sel = number_field(
        "days",
        5,
        min_value=1,
        max_value=365,
        step=1,
        unit="d",
        mode=selector.NumberSelectorMode.SLIDER,
    )
    assert isinstance(marker_int, vol.Required)
    assert _default_value(marker_int) == 5
    assert type(_default_value(marker_int)) is int
    assert num_sel.config == {
        "min": 1,
        "max": 365,
        "step": 1,
        "unit_of_measurement": "d",
        "mode": selector.NumberSelectorMode.SLIDER,
    }
    assert schema_from_fields((marker_int, num_sel))({}) == {"days": 5.0}

    marker_hi, _ = number_field("hi", 999, min_value=1, max_value=10, step=1)
    assert _default_value(marker_hi) == 10
    assert type(_default_value(marker_hi)) is int

    marker_lo_frac, _ = number_field("frac", 0, min_value=0.5, max_value=10.5, step=0.5)
    assert _default_value(marker_lo_frac) == 0.5
    assert type(_default_value(marker_lo_frac)) is float

    marker_neg_zero, _ = number_field("zero", -0.0, min_value=-1.0, max_value=1.0, step=0.1)
    assert _default_value(marker_neg_zero) == 0.0
    assert math.copysign(1.0, _default_value(marker_neg_zero)) == 1.0

    for bad_default in (True, False, float("nan"), float("inf"), float("-inf"), 10**400):
        marker_bad, sel_bad = number_field("bad", bad_default, min_value=2.0, max_value=8.0, step=1)
        assert _default_value(marker_bad) == 2.0
        assert "unit_of_measurement" not in sel_bad.config

    _, sel_empty_unit = number_field(
        "empty_unit", 3.0, min_value=0.0, max_value=10.0, step=1, unit=""
    )
    assert "unit_of_measurement" not in sel_empty_unit.config


@pytest.mark.parametrize(
    ("min_value", "max_value", "step"),
    [
        (float("nan"), 10.0, 1.0),
        (0.0, float("inf"), 1.0),
        (0.0, 10.0, float("nan")),
        (False, 10.0, 1.0),
        (0.0, True, 1.0),
        (0.0, 10.0, True),
        (10.0, 5.0, 1.0),
        (0.0, 10.0, 0.0),
        (0.0, 10.0, -1.0),
    ],
)
def test_number_field_rejects_invalid_bounds(
    min_value: float,
    max_value: float,
    step: float,
) -> None:
    """Reject non-finite, boolean, inverted, or non-positive numeric bounds."""
    with pytest.raises(ValueError):
        number_field("x", 5.0, min_value=min_value, max_value=max_value, step=step)


def test_select_field_sanitizes_defaults_deduplicates_and_guards_bare_strings() -> None:
    """Deduplicate options, omit unknown non-custom defaults, and support custom values."""
    marker, sel_obj = select_field(
        "mode",
        "auto",
        ("auto", "live", "auto"),
        translation_key="camera_view",
    )
    assert _default_value(marker) == "auto"
    assert sel_obj.config["options"] == ["auto", "live"]
    assert sel_obj.config["mode"] == selector.SelectSelectorMode.DROPDOWN
    assert sel_obj.config["translation_key"] == "camera_view"
    assert sel_obj.config["custom_value"] is False
    assert schema_from_fields((marker, sel_obj))({}) == {"mode": "auto"}

    # Unknown default without custom_value omits default instead of injecting an invalid one.
    bad_marker, bad_sel = select_field("mode", "unknown", ("auto", "live"), translation_key="")
    assert bad_marker.default is vol.UNDEFINED
    assert "translation_key" not in bad_sel.config
    assert bad_sel.config["custom_value"] is False
    assert schema_from_fields((bad_marker, bad_sel))({"mode": "live"}) == {"mode": "live"}
    with pytest.raises(vol.Invalid):
        schema_from_fields((bad_marker, bad_sel))({})

    # Custom value mode allows non-blank custom defaults but omits whitespace-only defaults.
    custom_marker, custom_sel = select_field(
        "preset", "eco_night", ("low", "high"), custom_value=True
    )
    assert _default_value(custom_marker) == "eco_night"
    assert custom_sel.config["custom_value"] is True
    assert schema_from_fields((custom_marker, custom_sel))({}) == {"preset": "eco_night"}

    blank_custom, _ = select_field("preset", "   ", ("low", "high"), custom_value=True)
    assert blank_custom.default is vol.UNDEFINED

    non_str_default, _ = select_field("mode", cast(Any, None), ("auto", "live"))
    assert non_str_default.default is vol.UNDEFINED

    with pytest.raises(TypeError, match="not a bare string"):
        select_field("mode", "a", "abc")
    with pytest.raises(TypeError, match="not a bare string"):
        select_field("mode", "a", cast(Any, b"abc"))


def test_catalog_number_field_coerces_clamps_and_validates() -> None:
    """Build catalog-derived numeric selectors for both int and float settings."""
    marker_int, sel_int = catalog_number_field("manual_hold_minutes", {})
    assert marker_int.schema == "manual_hold_minutes"
    assert _default_value(marker_int) == 30
    assert type(_default_value(marker_int)) is int
    assert sel_int.config["unit_of_measurement"] == "min"
    assert sel_int.config["min"] == 0.0
    assert sel_int.config["max"] == 240.0

    # Falsy custom zero, rounding, clamping, and invalid-input fallbacks.
    m_zero, _ = catalog_number_field("manual_hold_minutes", {"manual_hold_minutes": 0})
    assert _default_value(m_zero) == 0
    m_round, _ = catalog_number_field("manual_hold_minutes", {"manual_hold_minutes": "44.6"})
    assert _default_value(m_round) == 45
    assert type(_default_value(m_round)) is int
    m_clamp, _ = catalog_number_field("manual_hold_minutes", {"manual_hold_minutes": 999})
    assert _default_value(m_clamp) == 240
    m_bad_int, _ = catalog_number_field("manual_hold_minutes", {"manual_hold_minutes": True})
    assert _default_value(m_bad_int) == 30

    # Float setting without unit and with custom mode.
    m_float, sel_float = catalog_number_field(
        "lux_to_ppfd_factor",
        {"lux_to_ppfd_factor": None},
        mode=selector.NumberSelectorMode.SLIDER,
    )
    assert _default_value(m_float) == 0.0185
    assert "unit_of_measurement" not in sel_float.config
    assert sel_float.config["mode"] == selector.NumberSelectorMode.SLIDER

    m_float_clamp, _ = catalog_number_field("day_leaf_temp_offset", {"day_leaf_temp_offset_c": -99})
    assert _default_value(m_float_clamp) == -5.0
    m_float_zero, _ = catalog_number_field("day_leaf_temp_offset", {"day_leaf_temp_offset_c": -0.0})
    assert _default_value(m_float_zero) == 0.0
    assert math.copysign(1.0, _default_value(m_float_zero)) == 1.0

    with pytest.raises(KeyError):
        catalog_number_field("fusion_strategy", {})


def test_catalog_bool_field_coerces_strictly_and_validates_type() -> None:
    """Preserve True/False defaults on None/corrupt values and reject non-bool keys."""
    m_def, b_sel = catalog_bool_field("register_sidebar_dashboard", {})
    assert _default_value(m_def) is True
    assert isinstance(b_sel, selector.BooleanSelector)

    m_none, _ = catalog_bool_field(
        "register_sidebar_dashboard", {"register_sidebar_dashboard": None}
    )
    assert _default_value(m_none) is True

    m_false, _ = catalog_bool_field(
        "register_sidebar_dashboard", {"register_sidebar_dashboard": False}
    )
    assert _default_value(m_false) is False

    m_corrupt_str, _ = catalog_bool_field("quiet_hours_enabled", {"quiet_hours_enabled": "false"})
    assert _default_value(m_corrupt_str) is False

    m_true, _ = catalog_bool_field("quiet_hours_enabled", {"quiet_hours_enabled": True})
    assert _default_value(m_true) is True

    with pytest.raises(ValueError, match="not a boolean setting"):
        catalog_bool_field("fusion_strategy", {})


def test_catalog_time_field_normalizes_and_falls_back() -> None:
    """Normalize HH:MM to HH:MM:SS, fall back on invalid values, and reject non-time keys."""
    m_def, t_sel = catalog_time_field("quiet_hours_start", {})
    assert _default_value(m_def) == "22:00:00"
    assert isinstance(t_sel, selector.TimeSelector)
    assert schema_from_fields((m_def, t_sel))({}) == {"quiet_hours_start": "22:00:00"}

    m_short, _ = catalog_time_field("quiet_hours_start", {"quiet_hours_start": "23:15"})
    assert _default_value(m_short) == "23:15:00"

    for invalid in (None, "", "25:99", 123):
        m_bad, t_bad = catalog_time_field("quiet_hours_start", {"quiet_hours_start": invalid})
        assert _default_value(m_bad) == "22:00:00"
        assert schema_from_fields((m_bad, t_bad))({}) == {"quiet_hours_start": "22:00:00"}

    with pytest.raises(ValueError, match="not a time setting"):
        catalog_time_field("quiet_hours_enabled", {})


def test_catalog_select_field_handles_string_and_int_selects() -> None:
    """Align select defaults with catalog validation for both string and int-stored selects."""
    m_fmt, s_fmt = catalog_select_field("auto_export_format", {})
    assert _default_value(m_fmt) == "markdown"
    assert s_fmt.config["translation_key"] == "export_format"

    m_json, _ = catalog_select_field("auto_export_format", {"auto_export_format": "json"})
    assert _default_value(m_json) == "json"

    m_bad_fmt, _ = catalog_select_field("auto_export_format", {"auto_export_format": "yaml"})
    assert _default_value(m_bad_fmt) == "markdown"

    # Int-stored select (enum_section is None -> falls back to setting key as translation_key).
    m_cam_def, s_cam = catalog_select_field("camera_snapshots_per_day", {})
    assert _default_value(m_cam_def) == "0"
    assert s_cam.config["translation_key"] == "camera_snapshots_per_day"

    for raw_two in (2, "2", 2.0, "02"):
        m_two, _ = catalog_select_field(
            "camera_snapshots_per_day", {"camera_snapshots_per_day": raw_two}
        )
        assert _default_value(m_two) == "2"

    for bad_cam in (None, True, 99, "bad", 2.5):
        m_bad_cam, _ = catalog_select_field(
            "camera_snapshots_per_day", {"camera_snapshots_per_day": bad_cam}
        )
        assert _default_value(m_bad_cam) == "0"

    with pytest.raises(ValueError, match="not a select setting"):
        catalog_select_field("quiet_hours_enabled", {})


def test_opt_entity_sanitizes_suggested_value_and_config() -> None:
    """Use trimmed non-empty ``suggested_value`` and omit blanks or non-string values."""
    marker, e_sel = opt_entity(
        "temp",
        {"temp": "  sensor.tent_temp  "},
        domain="sensor",
        device_class=SensorDeviceClass.TEMPERATURE,
    )
    assert isinstance(marker, vol.Optional)
    assert marker.default is vol.UNDEFINED
    assert marker.description == {"suggested_value": "sensor.tent_temp"}
    assert e_sel.config["domain"] == ["sensor"]
    assert e_sel.config["device_class"] == [SensorDeviceClass.TEMPERATURE]
    assert e_sel.config["multiple"] is False

    for empty_val in (None, "", "   ", ["sensor.a"], 123, True):
        m_empty, sel_empty = opt_entity("temp", {"temp": empty_val}, domain=["sensor", "number"])
        assert m_empty.description is None
        assert sel_empty.config["domain"] == ["sensor", "number"]
        assert "device_class" not in sel_empty.config
        assert sel_empty.config["multiple"] is False


def test_opt_entities_and_req_entities_sanitize_multi_entity_defaults() -> None:
    """Handle bare strings, whitespace, duplicates, sets, and invalid types cleanly."""
    # Order-preserving dedupe and whitespace stripping for list/tuple.
    m_opt, s_opt = opt_entities(
        "fans",
        {"fans": [" fan.a ", "   ", "", 42, None, "fan.a", "fan.b"]},
        domain=["fan", "switch"],
    )
    assert isinstance(m_opt, vol.Optional)
    assert m_opt.default is vol.UNDEFINED
    assert m_opt.description == {"suggested_value": ["fan.a", "fan.b"]}
    assert s_opt.config["domain"] == ["fan", "switch"]
    assert s_opt.config["multiple"] is True
    assert "device_class" not in s_opt.config

    # Bare string is wrapped rather than dropped or split into characters.
    m_bare, _ = opt_entities("fans", {"fans": "  fan.solo  "}, domain="fan")
    assert m_bare.description == {"suggested_value": ["fan.solo"]}

    m_blank_str, _ = opt_entities("fans", {"fans": "   "}, domain="fan")
    assert m_blank_str.description is None

    # Sets and frozensets produce deterministic sorted lists.
    m_set, _ = opt_entities("fans", {"fans": {"fan.b", " fan.a ", "  "}}, domain="fan")
    assert m_set.description == {"suggested_value": ["fan.a", "fan.b"]}

    m_fset, _ = req_entities(
        "temps",
        {"temps": frozenset({"sensor.t2", "sensor.t1"})},
        domain="sensor",
        device_class=SensorDeviceClass.TEMPERATURE,
    )
    assert isinstance(m_fset, vol.Required)
    assert m_fset.default is vol.UNDEFINED
    assert m_fset.description == {"suggested_value": ["sensor.t1", "sensor.t2"]}
    assert m_fset.schema == "temps"

    # Required multi-entity omits description when empty or non-sequence and still enforces required.
    for empty_raw in (None, [], ["  ", 99], 123, {"a": "b"}):
        m_req_empty, s_req_empty = req_entities(
            "temps",
            {"temps": empty_raw},
            domain="sensor",
            device_class=SensorDeviceClass.TEMPERATURE,
        )
        assert m_req_empty.description is None
        assert s_req_empty.config["domain"] == ["sensor"]
        assert s_req_empty.config["device_class"] == [SensorDeviceClass.TEMPERATURE]
        assert s_req_empty.config["multiple"] is True
        with pytest.raises(vol.Invalid):
            schema_from_fields((m_req_empty, s_req_empty))({})

    # Optional multi-entity with device_class and valid tuple input.
    m_opt_dc, s_opt_dc = opt_entities(
        "temps",
        {"temps": ("sensor.t1",)},
        domain="sensor",
        device_class=SensorDeviceClass.TEMPERATURE,
    )
    assert m_opt_dc.description == {"suggested_value": ["sensor.t1"]}
    assert s_opt_dc.config["device_class"] == [SensorDeviceClass.TEMPERATURE]
