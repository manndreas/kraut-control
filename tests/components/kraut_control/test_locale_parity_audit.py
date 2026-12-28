"""Cross-codebase locale contract, placeholder, enum, and typography guards."""

from __future__ import annotations

import ast
import json
import re
import typing
from pathlib import Path
from typing import Any, Final

from custom_components.kraut_control.const import JOURNAL_PRESET_TAGS
from custom_components.kraut_control.engine.irrigation import IrrigationZoneStatus
from custom_components.kraut_control.engine.models import (
    ActionHintCode,
    ClimateConflict,
    ControllerStatus,
    LimitKind,
    LungRoomStatus,
    OperatingMode,
    SensorPlacement,
)
from custom_components.kraut_control.frontend.schemas import (
    ActuatorControlState,
    OverviewAlertKind,
    RunForecastMethod,
    RunLimitingFactor,
)
from custom_components.kraut_control.settings_catalog.specs import (
    GLOBAL_GROUP_SPEC,
    GROWBOX_GROUP_SPECS,
    SETTING_DEFINITIONS,
)

_REPO_ROOT: Final = Path(__file__).resolve().parents[3]
_COMPONENT_DIR: Final = _REPO_ROOT / "custom_components" / "kraut_control"
_LOCALE_DIR: Final = _COMPONENT_DIR / "locale"
_PLACEHOLDER_RE: Final = re.compile(r"\{([a-zA-Z0-9_]+)(?::[^}]+)?\}")
_DE_UNIT_REGULAR_SPACE_RE: Final = re.compile(
    r"\d (?:%|°C|kPa|mol/m²/d|mS/cm|g/m³|µmol/m²/s|Min\.|Std\.|T\.|s\b|g\b|W\b|KB\b|MB\b|V\b)"
)


def _load_locale(code: str) -> dict[str, Any]:
    raw: Any = json.loads((_LOCALE_DIR / f"{code}.json").read_text(encoding="utf-8"))
    assert isinstance(raw, dict)
    return raw


def _flatten_strings(obj: Any, prefix: str = "") -> dict[str, str]:
    out: dict[str, str] = {}
    if isinstance(obj, dict):
        for key, value in obj.items():
            dotted = f"{prefix}.{key}" if prefix else str(key)
            out.update(_flatten_strings(value, dotted))
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            out.update(_flatten_strings(item, f"{prefix}[{idx}]"))
    elif isinstance(obj, str):
        out[prefix] = obj
    return out


def _literal_values(type_alias: Any) -> set[str]:
    target = getattr(type_alias, "__value__", type_alias)
    return {arg for arg in typing.get_args(target) if isinstance(arg, str)}


def _resolve_node(catalog: dict[str, Any], dotted_key: str) -> Any:
    cur: Any = catalog
    for part in dotted_key.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


_I18N_HELPERS: Final[frozenset[str]] = frozenset({"t", "t_or", "t_list", "t_section"})


def _collect_i18n_imports(tree: ast.AST) -> set[str]:
    imported: set[str] = set()
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.ImportFrom)
            and node.module is not None
            and node.module.endswith("i18n")
        ):
            for alias in node.names:
                imported.add(alias.asname or alias.name)
    return imported & _I18N_HELPERS


def _call_helper_name(node: ast.Call, imported_helpers: set[str]) -> str | None:
    if isinstance(node.func, ast.Name):
        fname = node.func.id
    elif isinstance(node.func, ast.Attribute):
        fname = node.func.attr
    else:
        return None
    return fname if fname in imported_helpers else None


def _validate_static_i18n_call(
    *,
    rel: str,
    node: ast.Call,
    fname: str,
    en_data: dict[str, Any],
    de_data: dict[str, Any],
) -> list[str]:
    if len(node.args) < 2:
        return []
    key_arg = node.args[1]
    if not (isinstance(key_arg, ast.Constant) and isinstance(key_arg.value, str)):
        return []
    key = key_arg.value
    en_val = _resolve_node(en_data, key)
    de_val = _resolve_node(de_data, key)
    if fname == "t_section":
        if not isinstance(en_val, dict) or not isinstance(de_val, dict):
            return [f"{rel}:{node.lineno}: missing section {key!r}"]
        return []
    if fname == "t_list":
        if not isinstance(en_val, list) or not isinstance(de_val, list):
            return [f"{rel}:{node.lineno}: missing list {key!r}"]
        return []
    if not isinstance(en_val, str) or not isinstance(de_val, str):
        return [f"{rel}:{node.lineno}: missing string {key!r}"]
    if any(kw.arg is None for kw in node.keywords):
        return []
    passed = {kw.arg for kw in node.keywords if kw.arg is not None}
    expected = set(_PLACEHOLDER_RE.findall(en_val))
    issues: list[str] = []
    if expected - passed:
        issues.append(f"{rel}:{node.lineno}: {key!r} missing kwargs {sorted(expected - passed)}")
    if passed - expected:
        issues.append(f"{rel}:{node.lineno}: {key!r} extra kwargs {sorted(passed - expected)}")
    return issues


def test_python_static_i18n_calls_exist_and_match_placeholders() -> None:
    """Every static Python i18n lookup must exist with matching format placeholders."""
    en_data = _load_locale("en")
    de_data = _load_locale("de")
    errors: list[str] = []

    for py_path in sorted(_COMPONENT_DIR.rglob("*.py")):
        tree = ast.parse(py_path.read_text(encoding="utf-8"))
        imported_helpers = _collect_i18n_imports(tree)
        if not imported_helpers:
            continue
        rel = py_path.relative_to(_COMPONENT_DIR).as_posix()
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            fname = _call_helper_name(node, imported_helpers)
            if fname is not None:
                errors.extend(
                    _validate_static_i18n_call(
                        rel=rel,
                        node=node,
                        fname=fname,
                        en_data=en_data,
                        de_data=de_data,
                    )
                )

    assert not errors, "Static Python i18n lookup mismatches:\n" + "\n".join(errors)


def test_locale_covers_all_domain_unions_and_settings_catalog() -> None:
    """Every engine/schema union member and Settings Hub catalog entry must be localized."""
    en_data = _load_locale("en")

    # ControllerStatus + LungRoomStatus + unknown/unavailable -> status_card.state_*
    expected_states = (
        {s.value for s in ControllerStatus}
        | {s.value for s in LungRoomStatus}
        | {"unknown", "unavailable"}
    )
    actual_states = {
        k.removeprefix("state_") for k in en_data["status_card"] if k.startswith("state_")
    }
    assert actual_states == expected_states

    # ClimateConflict -> status_card.conflict_* & conflict_*_detail
    expected_conflicts = _literal_values(ClimateConflict)
    conflict_titles = {
        k.removeprefix("conflict_")
        for k in en_data["status_card"]
        if k.startswith("conflict_") and not k.endswith("_detail")
    }
    conflict_details = {
        k.removeprefix("conflict_").removesuffix("_detail")
        for k in en_data["status_card"]
        if k.startswith("conflict_") and k.endswith("_detail")
    }
    assert conflict_titles == expected_conflicts
    assert conflict_details == expected_conflicts

    # LimitKind -> status_card.limited_kind_* & actuators_card.limit_*
    expected_limits = _literal_values(LimitKind)
    status_limits = {
        k.removeprefix("limited_kind_")
        for k in en_data["status_card"]
        if k.startswith("limited_kind_")
    }
    actuator_limits = {
        k.removeprefix("limit_")
        for k in en_data["actuators_card"]
        if k.startswith("limit_")
        and k not in {"limit_tooltip", "limit_safety_purge_tooltip", "limit_open_setting"}
    }
    assert status_limits == expected_limits
    assert actuator_limits == expected_limits

    # OverviewAlertKind -> status_card.alert_*
    expected_alerts = _literal_values(OverviewAlertKind)
    status_alerts = {
        k.removeprefix("alert_") for k in en_data["status_card"] if k.startswith("alert_")
    }
    assert status_alerts == expected_alerts

    # RunLimitingFactor (excluding optimal) -> status_card.factor_* & run_card.factor_*
    expected_factors = _literal_values(RunLimitingFactor) - {"optimal"}
    status_factors = {
        k.removeprefix("factor_") for k in en_data["status_card"] if k.startswith("factor_")
    }
    run_factors = {
        k.removeprefix("factor_") for k in en_data["run_card"] if k.startswith("factor_")
    }
    assert status_factors == expected_factors
    assert run_factors == expected_factors

    # RunForecastMethod -> run_card.forecast_method_*
    forecast_methods = {
        k.removeprefix("forecast_method_")
        for k in en_data["run_card"]
        if k.startswith("forecast_method_")
    }
    assert forecast_methods == _literal_values(RunForecastMethod)

    # ActuatorControlState -> backend_widgets.actuators.ctrl_*
    ctrl_states = {
        k.removeprefix("ctrl_")
        for k in en_data["backend_widgets"]["actuators"]
        if k.startswith("ctrl_")
    }
    assert ctrl_states == _literal_values(ActuatorControlState)

    # IrrigationZoneStatus -> backend_widgets.irrigation.status_* & repairs.lockout_reasons
    irr_statuses = {s.value for s in IrrigationZoneStatus}
    bw_irr_statuses = {
        k.removeprefix("status_")
        for k in en_data["backend_widgets"]["irrigation"]
        if k.startswith("status_")
    }
    assert bw_irr_statuses == irr_statuses
    assert set(en_data["repairs"]["lockout_reasons"]) == {
        s for s in irr_statuses if s.startswith("locked_")
    }

    # Journal tags, operating modes, sensor placements, action hints
    journal_cats = {
        k.removeprefix("cat_")
        for k in en_data["backend_widgets"]["journal"]
        if k.startswith("cat_")
    }
    assert journal_cats == set(JOURNAL_PRESET_TAGS)

    overview_modes = {
        k.removeprefix("mode_")
        for k in en_data["backend_widgets"]["overview"]
        if k.startswith("mode_")
    }
    assert overview_modes == {m.value for m in OperatingMode}
    assert set(en_data["sensor_placements"]) == {p.value for p in SensorPlacement}

    hint_codes = _literal_values(ActionHintCode)
    hint_titles = {
        k.removesuffix("_title") for k in en_data["action_hints"] if k.endswith("_title")
    }
    hint_details = {
        k.removesuffix("_detail") for k in en_data["action_hints"] if k.endswith("_detail")
    }
    assert hint_codes <= hint_titles
    assert hint_codes <= hint_details

    # Settings Hub catalog parity
    hub = en_data["settings_hub"]
    expected_groups = {GLOBAL_GROUP_SPEC.key} | {g.key for g in GROWBOX_GROUP_SPECS}
    assert set(hub["groups"]) == expected_groups
    assert set(hub["items"]) == {d.key for d in SETTING_DEFINITIONS}
    assert set(hub["menus"]) == {d.menu_key for d in SETTING_DEFINITIONS}
    assert set(hub["sources"]) == {d.source for d in SETTING_DEFINITIONS}
    assert set(hub["add_hints"]) == {g.key for g in GROWBOX_GROUP_SPECS if g.optional}


def test_dashboard_locale_keys_have_no_orphans() -> None:
    """Every key in ``dashboard`` must be referenced by the integration Python source."""
    en_data = _load_locale("en")
    py_literals: set[str] = set()
    for py_path in _COMPONENT_DIR.rglob("*.py"):
        tree = ast.parse(py_path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                py_literals.add(node.value)

    orphaned = [
        key
        for key in en_data["dashboard"]
        if key not in py_literals and f"dashboard.{key}" not in py_literals
    ]
    assert not orphaned, f"Orphaned dashboard locale keys: {orphaned}"


def test_locale_typography_delimiters_and_lights_on_shift_guidance() -> None:
    """Enforce balanced delimiters, EN/DE symbol parity, German NBSP units, and accurate copy."""
    en_flat = _flatten_strings(_load_locale("en"))
    de_flat = _flatten_strings(_load_locale("de"))

    for key, en_val in en_flat.items():
        de_val = de_flat[key]
        assert en_val.count("→") == de_val.count("→"), f"Arrow mismatch at {key}"
        assert en_val.count("↔") == de_val.count("↔"), f"Bi-arrow mismatch at {key}"
        assert en_val.count("·") == de_val.count("·"), f"Middot mismatch at {key}"
        assert "—" not in de_val, f"German locale must use en-dash, not em-dash: {key}"
        for lang, text in (("en", en_val), ("de", de_val)):
            assert "  " not in text, f"Double space in {lang} at {key}: {text!r}"
            assert text.count("(") == text.count(")"), f"Unbalanced parens in {lang} at {key}"
            assert text.count("{") == text.count("}"), f"Unbalanced braces in {lang} at {key}"
            assert text.count("`") % 2 == 0, f"Unbalanced backticks in {lang} at {key}"
            assert text.count("**") % 2 == 0, f"Unbalanced bold markers in {lang} at {key}"

        if not key.startswith("format."):
            bad_unit = _DE_UNIT_REGULAR_SPACE_RE.search(de_val)
            assert bad_unit is None, (
                f"Use NBSP before German unit in {key}: matched {bad_unit.group(0)!r} in {de_val!r}"
            )

    # Gradual lights-on shift is initiated inline in Settings Hub (not on the Run card).
    assert "Run card" not in en_flat["settings_hub.items.lights_on_time.desc"]
    assert "Durchgangs-Karte" not in de_flat["settings_hub.items.lights_on_time.desc"]
    assert "(P3)" in en_flat["settings_hub.items.heat_limited_light_max_cut_pct.label"]
    assert "(P3)" in de_flat["settings_hub.items.heat_limited_light_max_cut_pct.label"]
