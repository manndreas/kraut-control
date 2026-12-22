"""Contract tests verifying Python WS payload builders match ``schemas.py`` and generated TS."""

from __future__ import annotations

import typing
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant

from custom_components.kraut_control.frontend import (
    build_actuator_overview_response,
    build_climate_targets_response,
    build_curing_overview_response,
    build_field_guide_payload,
    build_growbox_overview_response,
    build_irrigation_overview_response,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
    build_phase_tip_response,
    build_run_overview_response,
    build_settings_catalog_response,
)
from custom_components.kraut_control.frontend.schemas import (
    ActiveEntrySummary,
    ActuatorOverviewDevice,
    ActuatorOverviewPayload,
    AiUploadPhotoPayload,
    ClimateTargetsBandConfig,
    ClimateTargetsEntities,
    ClimateTargetsLive,
    ClimateTargetsPayload,
    ClimateTargetsPhotoperiod,
    CuringOverviewPayload,
    DeviationLocaleItem,
    DeviationRecord,
    FieldGuideConfig,
    GrowboxOverviewPayload,
    IrrigationOverviewPayload,
    JournalCategoryMeta,
    JournalPayload,
    JournalPhaseSegment,
    JournalRunSummary,
    JournalSnapshotItem,
    JournalTimelineItem,
    LightCyclePayload,
    LiveTelemetrySnapshot,
    NavSummaryPayload,
    OverviewAlertItem,
    OverviewCuringPayload,
    OverviewDryingPayload,
    OverviewEntitiesPayload,
    OverviewLightPayload,
    OverviewMetricPayload,
    OverviewMetricsPayload,
    OverviewStatusPayload,
    OverviewTimerItem,
    PhaseReference,
    PhaseTipDeviation,
    PhaseTipPayload,
    PhaseTipSubstrateNote,
    PhaseTipTarget,
    RunOverviewPayload,
    SettingsCatalogPayload,
    SettingsEntityControl,
    SettingsExportPayload,
    SettingsGroupPayload,
    SettingsGrowboxPayload,
    SettingsImportDiffItem,
    SettingsImportResultPayload,
    SettingsOptionControl,
    SettingsRowItem,
    SettingsSelectOption,
    SettingsUpdateResultPayload,
    SetupAdvisorLocaleData,
    SetupAdvisorReport,
    SetupCapabilityItem,
    SetupRecommendationItem,
    SubstrateLocaleFields,
    SubstrateReference,
    TentContext,
    TentEntities,
    TentJarEntityRef,
    TentTargets,
    TentZoneEntityRef,
)
from tools import generate_ws_types as ws_gen
from tools.generate_ws_types import OUTPUT_PATH, generate_ts_source

from ._helpers import create_tent

REPO_ROOT = Path(__file__).resolve().parents[3]


def _assert_matches_typeddict(payload: Mapping[str, Any], schema: type[Any], *, label: str) -> None:
    """Assert that every required key exists and no undeclared keys exist on a TypedDict."""
    required = set(getattr(schema, "__required_keys__", ()))
    optional = set(getattr(schema, "__optional_keys__", ()))
    allowed = required | optional
    keys = set(payload.keys())
    missing = required - keys
    extra = keys - allowed
    assert not missing, f"{label}: missing required keys {sorted(missing)}"
    assert not extra, f"{label}: undeclared extra keys {sorted(extra)}"


def test_generated_ws_types_are_in_sync(tmp_path: Path) -> None:
    """Generated ``frontend/src/generated/ws_types.ts`` must match ``schemas.py`` byte-for-byte."""
    expected = generate_ts_source()
    actual = OUTPUT_PATH.read_text(encoding="utf-8")
    assert actual == expected, (
        "frontend/src/generated/ws_types.ts is out of sync with schemas.py — run `make ws-types`"
    )
    assert ws_gen.main(["--check"]) == 0
    # Verify --check returns non-zero when output drifts without mutating the file
    stale_out = tmp_path / "ws_types.ts"
    stale_out.write_text("// stale\n", encoding="utf-8")
    orig_out = ws_gen.OUTPUT_PATH
    orig_root = ws_gen.REPO_ROOT
    try:
        ws_gen.OUTPUT_PATH = stale_out
        ws_gen.REPO_ROOT = tmp_path
        assert ws_gen.main(["--check"]) == 1
        assert stale_out.read_text(encoding="utf-8") == "// stale\n"
    finally:
        ws_gen.OUTPUT_PATH = orig_out
        ws_gen.REPO_ROOT = orig_root
    # Ensure schemas.py exposes clean runtime type hints for all payload TypedDicts
    for td in (
        ActuatorOverviewPayload,
        ClimateTargetsPayload,
        CuringOverviewPayload,
        FieldGuideConfig,
        GrowboxOverviewPayload,
        IrrigationOverviewPayload,
        JournalPayload,
        LightCyclePayload,
        NavSummaryPayload,
        PhaseTipPayload,
        RunOverviewPayload,
        SettingsCatalogPayload,
        SettingsUpdateResultPayload,
        SettingsExportPayload,
        SettingsImportResultPayload,
    ):
        hints = typing.get_type_hints(td, include_extras=True)
        assert hints, f"Expected annotations on {td.__name__}"


def _assert_tent_context_matches(ctx: dict[str, Any]) -> None:
    _assert_matches_typeddict(ctx, TentContext, label="field_guide.tent_context")
    if "targets" in ctx:
        _assert_matches_typeddict(ctx["targets"], TentTargets, label="tent_context.targets")
    if "entities" in ctx:
        _assert_matches_typeddict(ctx["entities"], TentEntities, label="tent_context.entities")
        for z in ctx["entities"].get("zones", ()):
            _assert_matches_typeddict(z, TentZoneEntityRef, label="tent_context.entities.zone")
        for j in ctx["entities"].get("jars", ()):
            _assert_matches_typeddict(j, TentJarEntityRef, label="tent_context.entities.jar")
    if "snapshot" in ctx:
        _assert_matches_typeddict(
            ctx["snapshot"], LiveTelemetrySnapshot, label="tent_context.snapshot"
        )


def _assert_setup_advisor_matches(rep: dict[str, Any]) -> None:
    _assert_matches_typeddict(rep, SetupAdvisorReport, label="field_guide.setup_advisor")
    for loc, loc_data in rep.get("i18n", {}).items():
        _assert_matches_typeddict(
            loc_data, SetupAdvisorLocaleData, label=f"setup_advisor.i18n.{loc}"
        )
        for cap in loc_data.get("capabilities", ()):
            _assert_matches_typeddict(cap, SetupCapabilityItem, label=f"setup_advisor.{loc}.cap")
        for rec in loc_data.get("recommendations", ()):
            _assert_matches_typeddict(
                rec, SetupRecommendationItem, label=f"setup_advisor.{loc}.rec"
            )


def _assert_field_guide_matches(guide: dict[str, Any]) -> None:
    """Recursively assert every nested Field Guide payload structure matches schemas.py."""
    _assert_matches_typeddict(guide, FieldGuideConfig, label="field_guide_config")
    for ctx in guide.get("tent_contexts", ()):
        _assert_tent_context_matches(ctx)
    for rep in guide.get("setup_advisor", ()):
        _assert_setup_advisor_matches(rep)
    for ph_ref in guide.get("phases", ()):
        _assert_matches_typeddict(ph_ref, PhaseReference, label="field_guide.phase_ref")
    for sub_ref in guide.get("substrates", ()):
        _assert_matches_typeddict(sub_ref, SubstrateReference, label="field_guide.substrate_ref")
        for loc, loc_sub in sub_ref.get("i18n", {}).items():
            _assert_matches_typeddict(
                loc_sub, SubstrateLocaleFields, label=f"substrate_ref.i18n.{loc}"
            )
    for ae in guide.get("active_entries", ()):
        _assert_matches_typeddict(ae, ActiveEntrySummary, label="field_guide.active_entry")
        for dev in ae.get("deviations", ()):
            _assert_matches_typeddict(dev, DeviationRecord, label="active_entry.deviation")
            for loc, loc_dev in dev.get("i18n", {}).items():
                _assert_matches_typeddict(
                    loc_dev, DeviationLocaleItem, label=f"deviation.i18n.{loc}"
                )


def _assert_growbox_overview_matches(overview: Mapping[str, Any]) -> None:
    """Assert ``GrowboxOverviewPayload`` and every nested sub-payload conform to ``schemas.py``."""
    _assert_matches_typeddict(overview, GrowboxOverviewPayload, label="growbox_overview")
    _assert_matches_typeddict(
        overview["status"], OverviewStatusPayload, label="growbox_overview.status"
    )
    for timer in overview["status"]["timers"]:
        _assert_matches_typeddict(timer, OverviewTimerItem, label="growbox_overview.status.timer")
    for alert in overview["alerts"]:
        _assert_matches_typeddict(alert, OverviewAlertItem, label="growbox_overview.alert")
    _assert_matches_typeddict(
        overview["metrics"], OverviewMetricsPayload, label="growbox_overview.metrics"
    )
    for mkey in ("temp", "rh", "vpd"):
        _assert_matches_typeddict(
            overview["metrics"][mkey],
            OverviewMetricPayload,
            label=f"growbox_overview.metrics.{mkey}",
        )
    if overview.get("light") is not None:
        _assert_matches_typeddict(
            overview["light"], OverviewLightPayload, label="growbox_overview.light"
        )
    if overview.get("drying") is not None:
        _assert_matches_typeddict(
            overview["drying"], OverviewDryingPayload, label="growbox_overview.drying"
        )
    if overview.get("curing") is not None:
        _assert_matches_typeddict(
            overview["curing"], OverviewCuringPayload, label="growbox_overview.curing"
        )
    _assert_matches_typeddict(
        overview["entities"], OverviewEntitiesPayload, label="growbox_overview.entities"
    )


def _assert_settings_row_matches(row: Mapping[str, Any], *, label: str) -> None:
    _assert_matches_typeddict(row, SettingsRowItem, label=label)
    if (ctrl := row.get("entity_control")) is not None:
        _assert_matches_typeddict(ctrl, SettingsEntityControl, label=f"{label}.entity_control")
        for opt in ctrl.get("options", ()):
            _assert_matches_typeddict(opt, SettingsSelectOption, label=f"{label}.ctrl.opt")
    if (opt_ctrl := row.get("option_control")) is not None:
        _assert_matches_typeddict(opt_ctrl, SettingsOptionControl, label=f"{label}.option_control")
        for opt in opt_ctrl.get("options", ()):
            _assert_matches_typeddict(opt, SettingsSelectOption, label=f"{label}.opt_ctrl.opt")


def _assert_settings_catalog_matches(payload: Mapping[str, Any]) -> None:
    _assert_matches_typeddict(payload, SettingsCatalogPayload, label="settings_catalog")
    if (global_grp := payload.get("global_group")) is not None:
        _assert_matches_typeddict(global_grp, SettingsGroupPayload, label="settings.global_group")
        for row in global_grp["rows"]:
            _assert_settings_row_matches(row, label="settings.global.row")
    for box in payload["growboxes"]:
        _assert_matches_typeddict(box, SettingsGrowboxPayload, label="settings.growbox")
        for grp in box["groups"]:
            _assert_matches_typeddict(grp, SettingsGroupPayload, label="settings.group")
            for row in grp["rows"]:
                _assert_settings_row_matches(row, label="settings.row")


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
    for target in tip.get("targets", ()):
        _assert_matches_typeddict(target, PhaseTipTarget, label="phase_tip.target")
    for deviation in tip.get("deviations", ()):
        _assert_matches_typeddict(deviation, PhaseTipDeviation, label="phase_tip.deviation")
    for st in tip.get("substrate_tips", ()):
        _assert_matches_typeddict(st, PhaseTipSubstrateNote, label="phase_tip.substrate_tip")

    for ph in journal.get("phases", ()):
        _assert_matches_typeddict(ph, JournalPhaseSegment, label="journal.phase")
    for snap in journal.get("snapshots", ()):
        _assert_matches_typeddict(snap, JournalSnapshotItem, label="journal.snapshot")
    for cat in journal.get("categories", ()):
        _assert_matches_typeddict(cat, JournalCategoryMeta, label="journal.category")

    guide = build_field_guide_payload(hass, language="en")
    _assert_field_guide_matches(guide)

    overview = build_growbox_overview_response(hass, growbox=name, language="en")
    _assert_growbox_overview_matches(overview)

    irrigation = build_irrigation_overview_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(irrigation, IrrigationOverviewPayload, label="irrigation_overview")

    curing = build_curing_overview_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(curing, CuringOverviewPayload, label="curing_overview")

    run_overview = build_run_overview_response(hass, growbox=name, language="en")
    _assert_matches_typeddict(run_overview, RunOverviewPayload, label="run_overview")

    settings_cat = build_settings_catalog_response(hass, growbox=name, language="en")
    _assert_settings_catalog_matches(settings_cat)

    from custom_components.kraut_control.frontend.widgets import (
        async_import_settings_action,
        async_update_setting_action,
        build_export_settings_response,
    )

    upd_res = await async_update_setting_action(
        hass, growbox=name, key="electricity_price_per_kwh", value=0.38
    )
    _assert_matches_typeddict(upd_res, SettingsUpdateResultPayload, label="update_setting")
    exp_res = build_export_settings_response(hass, growbox=name)
    _assert_matches_typeddict(exp_res, SettingsExportPayload, label="export_settings")
    imp_res = await async_import_settings_action(
        hass,
        growbox=name,
        settings={"electricity_price_per_kwh": 0.41},
        dry_run=True,
        language="en",
    )
    _assert_matches_typeddict(imp_res, SettingsImportResultPayload, label="import_settings")
    for ch in imp_res["changes"]:
        _assert_matches_typeddict(ch, SettingsImportDiffItem, label="import_settings.change")

    # Validate AiUploadPhotoPayload against real kraut_control/ai_upload_photo WS response
    import base64
    from unittest.mock import MagicMock

    from custom_components.kraut_control.frontend.const import WS_TYPE_AI_UPLOAD_PHOTO

    png_1x1 = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
        b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    upload_handler, upload_schema = hass.data["websocket_api"][WS_TYPE_AI_UPLOAD_PHOTO]
    upload_conn = MagicMock()
    upload_conn.user = MagicMock(id="contract-user")
    upload_handler(
        hass,
        upload_conn,
        upload_schema(
            {
                "id": 77,
                "type": WS_TYPE_AI_UPLOAD_PHOTO,
                "data": base64.b64encode(png_1x1).decode("ascii"),
            }
        ),
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    upload_conn.send_result.assert_called_once()
    upload_payload = upload_conn.send_result.call_args[0][1]
    _assert_matches_typeddict(upload_payload, AiUploadPhotoPayload, label="ai_upload_photo")

    # Verify not-found responses also satisfy their TypedDict contracts
    for fn, td, label in (
        (build_nav_summary_response, NavSummaryPayload, "nav_summary(not_found)"),
        (build_climate_targets_response, ClimateTargetsPayload, "climate_targets(not_found)"),
        (build_light_cycle_response, LightCyclePayload, "light_cycle(not_found)"),
        (build_actuator_overview_response, ActuatorOverviewPayload, "actuator_overview(not_found)"),
        (build_journal_response, JournalPayload, "journal(not_found)"),
        (build_phase_tip_response, PhaseTipPayload, "phase_tip(not_found)"),
        (build_growbox_overview_response, GrowboxOverviewPayload, "growbox_overview(not_found)"),
        (
            build_irrigation_overview_response,
            IrrigationOverviewPayload,
            "irrigation_overview(not_found)",
        ),
        (build_curing_overview_response, CuringOverviewPayload, "curing_overview(not_found)"),
        (build_run_overview_response, RunOverviewPayload, "run_overview(not_found)"),
        (build_settings_catalog_response, SettingsCatalogPayload, "settings_catalog(not_found)"),
    ):
        nf = fn(hass, growbox="Nonexistent Box", language="en")
        assert nf["found"] is False
        _assert_matches_typeddict(nf, td, label=label)
