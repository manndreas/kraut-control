"""Contract tests verifying Python WS payload builders match ``schemas.py`` and generated TS."""

from __future__ import annotations

import typing
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant

from custom_components.kraut_control.frontend import (
    build_actuator_overview_response,
    build_climate_targets_response,
    build_field_guide_payload,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
    build_phase_tip_response,
)
from custom_components.kraut_control.frontend.schemas import (
    ActuatorOverviewDevice,
    ActuatorOverviewPayload,
    ClimateTargetsBandConfig,
    ClimateTargetsEntities,
    ClimateTargetsLive,
    ClimateTargetsPayload,
    ClimateTargetsPhotoperiod,
    FieldGuideConfig,
    JournalPayload,
    JournalRunSummary,
    JournalTimelineItem,
    LightCyclePayload,
    NavSummaryPayload,
    PhaseTipPayload,
)
from tools.generate_ws_types import OUTPUT_PATH, generate_ts_source

from ._helpers import create_tent

REPO_ROOT = Path(__file__).resolve().parents[3]


def _assert_matches_typeddict(payload: dict[str, Any], schema: type[Any], *, label: str) -> None:
    """Assert that every required key exists and no undeclared keys exist on a TypedDict."""
    required = set(getattr(schema, "__required_keys__", ()))
    optional = set(getattr(schema, "__optional_keys__", ()))
    allowed = required | optional
    keys = set(payload.keys())
    missing = required - keys
    extra = keys - allowed
    assert not missing, f"{label}: missing required keys {sorted(missing)}"
    assert not extra, f"{label}: undeclared extra keys {sorted(extra)}"


def test_generated_ws_types_are_in_sync() -> None:
    """Generated ``frontend/src/generated/ws_types.ts`` must match ``schemas.py`` byte-for-byte."""
    expected = generate_ts_source()
    actual = OUTPUT_PATH.read_text(encoding="utf-8")
    assert actual == expected, (
        "frontend/src/generated/ws_types.ts is out of sync with schemas.py — run `make ws-types`"
    )
    # Ensure schemas.py exposes clean runtime type hints for all payload TypedDicts
    for td in (
        ActuatorOverviewPayload,
        ClimateTargetsPayload,
        FieldGuideConfig,
        JournalPayload,
        LightCyclePayload,
        NavSummaryPayload,
        PhaseTipPayload,
    ):
        hints = typing.get_type_hints(td, include_extras=True)
        assert hints, f"Expected annotations on {td.__name__}"


async def test_live_ws_builders_conform_to_typed_schemas(hass: HomeAssistant) -> None:
    """Real backend WS payload builders must strictly satisfy their TypedDict contracts."""
    entry = await create_tent(hass, "Contract Tent", with_uis=True)
    name = entry.title

    nav = build_nav_summary_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(nav, NavSummaryPayload, label="nav_summary")

    climate = build_climate_targets_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(climate, ClimateTargetsPayload, label="climate_targets")
    _assert_matches_typeddict(
        climate["entities"], ClimateTargetsEntities, label="climate_targets.entities"
    )
    _assert_matches_typeddict(climate["live"], ClimateTargetsLive, label="climate_targets.live")
    _assert_matches_typeddict(
        climate["targets"], ClimateTargetsBandConfig, label="climate_targets.targets"
    )
    _assert_matches_typeddict(
        climate["photoperiod"], ClimateTargetsPhotoperiod, label="climate_targets.photoperiod"
    )

    light = build_light_cycle_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(light, LightCyclePayload, label="light_cycle")

    actuators = build_actuator_overview_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(actuators, ActuatorOverviewPayload, label="actuator_overview")
    assert actuators["devices"]
    for dev in actuators["devices"]:
        _assert_matches_typeddict(dev, ActuatorOverviewDevice, label="actuator_overview.device")

    journal = build_journal_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(journal, JournalPayload, label="journal")
    for run in journal["runs"]:
        _assert_matches_typeddict(run, JournalRunSummary, label="journal.run")
    for item in journal["timeline"]:
        _assert_matches_typeddict(item, JournalTimelineItem, label="journal.timeline")

    tip = build_phase_tip_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(tip, PhaseTipPayload, label="phase_tip")

    guide = build_field_guide_payload(hass, language="en")
    _assert_matches_typeddict(guide, FieldGuideConfig, label="field_guide_config")

    # Verify not-found responses also satisfy their TypedDict contracts
    for fn, td, label in (
        (build_nav_summary_response, NavSummaryPayload, "nav_summary(not_found)"),
        (build_climate_targets_response, ClimateTargetsPayload, "climate_targets(not_found)"),
        (build_light_cycle_response, LightCyclePayload, "light_cycle(not_found)"),
        (build_actuator_overview_response, ActuatorOverviewPayload, "actuator_overview(not_found)"),
        (build_journal_response, JournalPayload, "journal(not_found)"),
        (build_phase_tip_response, PhaseTipPayload, "phase_tip(not_found)"),
    ):
        nf = fn(hass, growbox="Nonexistent Box", language="en")
        assert nf["found"] is False
        _assert_matches_typeddict(nf, td, label=label)
