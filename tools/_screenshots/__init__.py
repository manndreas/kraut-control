"""Modular helpers for deterministic KrautControl Home Assistant screenshot capture.

Package-level re-exports resolve lazily via PEP 562 so spawned
``ProcessPoolExecutor`` workers importing ``tools._screenshots.imaging`` do not
eagerly load ``aiohttp``, ``sqlite3``, or fixture/seeding dependencies.
"""

from __future__ import annotations

import importlib
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from tools._screenshots.fixtures import DEBUG_FIXTURE_PRESET_NAMES as DEBUG_FIXTURE_PRESET_NAMES
    from tools._screenshots.fixtures import FIXTURE_PRESET_NAMES as FIXTURE_PRESET_NAMES
    from tools._screenshots.fixtures import FIXTURE_PRESETS as FIXTURE_PRESETS
    from tools._screenshots.fixtures import KRAUT_CONTROL_CARD_TAGS as KRAUT_CONTROL_CARD_TAGS
    from tools._screenshots.fixtures import RESPONSIVE_BREAKPOINTS as RESPONSIVE_BREAKPOINTS
    from tools._screenshots.fixtures import RESPONSIVE_VIEW_SLUGS as RESPONSIVE_VIEW_SLUGS
    from tools._screenshots.fixtures import FixturePreset as FixturePreset
    from tools._screenshots.fixtures import GrowboxFixtureSpec as GrowboxFixtureSpec
    from tools._screenshots.fixtures import OptionsFlowStepSpec as OptionsFlowStepSpec
    from tools._screenshots.fixtures import PostSetupAction as PostSetupAction
    from tools._screenshots.fixtures import ResponsiveViewSpec as ResponsiveViewSpec
    from tools._screenshots.fixtures import SubentryFlowSpec as SubentryFlowSpec
    from tools._screenshots.fixtures import get_fixture_preset as get_fixture_preset
    from tools._screenshots.fixtures import resolve_breakpoints as resolve_breakpoints
    from tools._screenshots.fixtures import resolve_fixture_presets as resolve_fixture_presets
    from tools._screenshots.fixtures import resolve_responsive_views as resolve_responsive_views
    from tools._screenshots.fixtures import (
        responsive_views_for_preset as responsive_views_for_preset,
    )
    from tools._screenshots.imaging import _OVERFLOW_CHECK_JS as _OVERFLOW_CHECK_JS
    from tools._screenshots.imaging import (
        _SHADOW_DOM_WALK_HELPERS_JS as _SHADOW_DOM_WALK_HELPERS_JS,
    )
    from tools._screenshots.imaging import OUTPUT_DIR as OUTPUT_DIR
    from tools._screenshots.imaging import REPO_ROOT as REPO_ROOT
    from tools._screenshots.imaging import SCREENSHOT_DIR as SCREENSHOT_DIR
    from tools._screenshots.imaging import WEBP_LOSSLESS_METHOD as WEBP_LOSSLESS_METHOD
    from tools._screenshots.imaging import WEBP_LOSSLESS_QUALITY as WEBP_LOSSLESS_QUALITY
    from tools._screenshots.imaging import OverflowCheckResult as OverflowCheckResult
    from tools._screenshots.imaging import _audit_dark_rgb as _audit_dark_rgb
    from tools._screenshots.imaging import _AuditRow as _AuditRow
    from tools._screenshots.imaging import _compute_card_clip as _compute_card_clip
    from tools._screenshots.imaging import _compute_dialog_clip as _compute_dialog_clip
    from tools._screenshots.imaging import _compute_fitted_height as _compute_fitted_height
    from tools._screenshots.imaging import _copy_file_atomically as _copy_file_atomically
    from tools._screenshots.imaging import _create_image_executor as _create_image_executor
    from tools._screenshots.imaging import _encode_rgb_webp_and_audit as _encode_rgb_webp_and_audit
    from tools._screenshots.imaging import (
        _encode_webp_and_audit_worker as _encode_webp_and_audit_worker,
    )
    from tools._screenshots.imaging import _EncodeResult as _EncodeResult
    from tools._screenshots.imaging import _ensure_existing_directory as _ensure_existing_directory
    from tools._screenshots.imaging import (
        _ensure_existing_regular_file as _ensure_existing_regular_file,
    )
    from tools._screenshots.imaging import _ensure_regular_or_missing as _ensure_regular_or_missing
    from tools._screenshots.imaging import _is_within_screenshot_dir as _is_within_screenshot_dir
    from tools._screenshots.imaging import _list_regular_theme_webps as _list_regular_theme_webps
    from tools._screenshots.imaging import _optimize_screenshots as _optimize_screenshots
    from tools._screenshots.imaging import _remove_path_safely as _remove_path_safely
    from tools._screenshots.imaging import (
        _reoptimize_webp_and_audit_worker as _reoptimize_webp_and_audit_worker,
    )
    from tools._screenshots.imaging import (
        _report_optimization_and_audit as _report_optimization_and_audit,
    )
    from tools._screenshots.imaging import _validate_output_paths as _validate_output_paths
    from tools._screenshots.imaging import _write_bytes_atomically as _write_bytes_atomically
    from tools._screenshots.imaging import _write_text_atomically as _write_text_atomically
    from tools._screenshots.imaging import evaluate_overflow_report as evaluate_overflow_report
    from tools._screenshots.seeding import _MAX_ERROR_SNIPPET_CHARS as _MAX_ERROR_SNIPPET_CHARS
    from tools._screenshots.seeding import _MAX_HTTP_RESPONSE_BYTES as _MAX_HTTP_RESPONSE_BYTES
    from tools._screenshots.seeding import _MAX_LOG_TAIL_BYTES as _MAX_LOG_TAIL_BYTES
    from tools._screenshots.seeding import _MAX_WS_MESSAGE_BYTES as _MAX_WS_MESSAGE_BYTES
    from tools._screenshots.seeding import _SEEDED_JOURNAL_SPECS as _SEEDED_JOURNAL_SPECS
    from tools._screenshots.seeding import _WS_COMMAND_TIMEOUT_S as _WS_COMMAND_TIMEOUT_S
    from tools._screenshots.seeding import BASE_URL as BASE_URL
    from tools._screenshots.seeding import CLIENT_ID as CLIENT_ID
    from tools._screenshots.seeding import DEMO_AI_TASK_FIXTURE_DIR as DEMO_AI_TASK_FIXTURE_DIR
    from tools._screenshots.seeding import DEMO_CONFIG_DIR as DEMO_CONFIG_DIR
    from tools._screenshots.seeding import DEMO_FIXED_NOW as DEMO_FIXED_NOW
    from tools._screenshots.seeding import DEMO_FIXED_NOW_UTC as DEMO_FIXED_NOW_UTC
    from tools._screenshots.seeding import DEMO_TIMEZONE as DEMO_TIMEZONE
    from tools._screenshots.seeding import (
        FAST_RELOAD_AFTER_UPDATE_DELAY as FAST_RELOAD_AFTER_UPDATE_DELAY,
    )
    from tools._screenshots.seeding import _apply_post_setup_actions as _apply_post_setup_actions
    from tools._screenshots.seeding import _as_json_object as _as_json_object
    from tools._screenshots.seeding import _as_json_object_list as _as_json_object_list
    from tools._screenshots.seeding import _build_demo_automations as _build_demo_automations
    from tools._screenshots.seeding import (
        _build_journal_entry_payloads as _build_journal_entry_payloads,
    )
    from tools._screenshots.seeding import _build_recorder_curves as _build_recorder_curves
    from tools._screenshots.seeding import (
        _build_recorder_curves_for_preset as _build_recorder_curves_for_preset,
    )
    from tools._screenshots.seeding import (
        _build_tent_1_phase_schedule as _build_tent_1_phase_schedule,
    )
    from tools._screenshots.seeding import _cleanup_demo_dir as _cleanup_demo_dir
    from tools._screenshots.seeding import _complete_onboarding as _complete_onboarding
    from tools._screenshots.seeding import _create_demo_ai_task as _create_demo_ai_task
    from tools._screenshots.seeding import _create_demo_automations as _create_demo_automations
    from tools._screenshots.seeding import _create_demo_camera as _create_demo_camera
    from tools._screenshots.seeding import _create_growbox_from_spec as _create_growbox_from_spec
    from tools._screenshots.seeding import _create_tent_1_entry as _create_tent_1_entry
    from tools._screenshots.seeding import _create_tent_2_entry as _create_tent_2_entry
    from tools._screenshots.seeding import _CurveFn as _CurveFn
    from tools._screenshots.seeding import _DemoClient as _DemoClient
    from tools._screenshots.seeding import _ensure_dict_section as _ensure_dict_section
    from tools._screenshots.seeding import (
        _ensure_grow_room_area_and_device_map as _ensure_grow_room_area_and_device_map,
    )
    from tools._screenshots.seeding import _fast_ha_reload_delay as _fast_ha_reload_delay
    from tools._screenshots.seeding import _JournalEntrySpec as _JournalEntrySpec
    from tools._screenshots.seeding import _JsonObject as _JsonObject
    from tools._screenshots.seeding import _JsonPayload as _JsonPayload
    from tools._screenshots.seeding import _load_store_document as _load_store_document
    from tools._screenshots.seeding import _make_diurnal_curve as _make_diurnal_curve
    from tools._screenshots.seeding import _open_log_file_safely as _open_log_file_safely
    from tools._screenshots.seeding import _optional_finite_float as _optional_finite_float
    from tools._screenshots.seeding import _parse_bounding_box as _parse_bounding_box
    from tools._screenshots.seeding import _patch_drying_tent_store as _patch_drying_tent_store
    from tools._screenshots.seeding import _patch_entry_store as _patch_entry_store
    from tools._screenshots.seeding import _patch_tent_1_store as _patch_tent_1_store
    from tools._screenshots.seeding import _prepare_demo_dir as _prepare_demo_dir
    from tools._screenshots.seeding import _read_log_tail as _read_log_tail
    from tools._screenshots.seeding import _recorder_entities_ready as _recorder_entities_ready
    from tools._screenshots.seeding import _redact_secrets as _redact_secrets
    from tools._screenshots.seeding import _remaining_poll_sleep as _remaining_poll_sleep
    from tools._screenshots.seeding import _require_str as _require_str
    from tools._screenshots.seeding import (
        _required_recorder_entities_for_preset as _required_recorder_entities_for_preset,
    )
    from tools._screenshots.seeding import (
        _run_bounded_irrigation_pulse as _run_bounded_irrigation_pulse,
    )
    from tools._screenshots.seeding import _run_demo_hass as _run_demo_hass
    from tools._screenshots.seeding import _run_overlapped_demo_setup as _run_overlapped_demo_setup
    from tools._screenshots.seeding import _run_tending_buttons as _run_tending_buttons
    from tools._screenshots.seeding import _seed_curve_entity_history as _seed_curve_entity_history
    from tools._screenshots.seeding import (
        _seed_demo_journal_and_metadata as _seed_demo_journal_and_metadata,
    )
    from tools._screenshots.seeding import _seed_drying_tent_state as _seed_drying_tent_state
    from tools._screenshots.seeding import _seed_fixture_entries as _seed_fixture_entries
    from tools._screenshots.seeding import _seed_logbook_chain as _seed_logbook_chain
    from tools._screenshots.seeding import (
        _seed_multi_phase_run_history as _seed_multi_phase_run_history,
    )
    from tools._screenshots.seeding import _seed_recorder_history as _seed_recorder_history
    from tools._screenshots.seeding import (
        _seed_snapshot_journal_entries as _seed_snapshot_journal_entries,
    )
    from tools._screenshots.seeding import _stage_demo_config_dir as _stage_demo_config_dir
    from tools._screenshots.seeding import _store_path_for_entry as _store_path_for_entry
    from tools._screenshots.seeding import _submit_flow as _submit_flow
    from tools._screenshots.seeding import _terminate_process as _terminate_process
    from tools._screenshots.seeding import _TokenBundle as _TokenBundle
    from tools._screenshots.seeding import _validate_api_path as _validate_api_path
    from tools._screenshots.seeding import _validate_base_url as _validate_base_url
    from tools._screenshots.seeding import _validate_entry_id as _validate_entry_id
    from tools._screenshots.seeding import _wait_for_entities as _wait_for_entities
    from tools._screenshots.seeding import _wait_for_ha as _wait_for_ha
    from tools._screenshots.seeding import _wait_for_populated_states as _wait_for_populated_states
    from tools._screenshots.seeding import _wait_for_recorder_ready as _wait_for_recorder_ready
    from tools._screenshots.seeding import _wait_for_store_file as _wait_for_store_file
    from tools._screenshots.seeding import _wait_for_store_file_sync as _wait_for_store_file_sync
    from tools._screenshots.seeding import _ws_url_for as _ws_url_for
    from tools._screenshots.seeding import staged_demo_config_dir as staged_demo_config_dir

_EXPORTS: Final[dict[str, str]] = {
    # fixtures
    "DEBUG_FIXTURE_PRESET_NAMES": "fixtures",
    "FIXTURE_PRESETS": "fixtures",
    "FIXTURE_PRESET_NAMES": "fixtures",
    "FixturePreset": "fixtures",
    "GrowboxFixtureSpec": "fixtures",
    "KRAUT_CONTROL_CARD_TAGS": "fixtures",
    "OptionsFlowStepSpec": "fixtures",
    "PostSetupAction": "fixtures",
    "RESPONSIVE_BREAKPOINTS": "fixtures",
    "RESPONSIVE_VIEW_SLUGS": "fixtures",
    "ResponsiveViewSpec": "fixtures",
    "SubentryFlowSpec": "fixtures",
    "get_fixture_preset": "fixtures",
    "resolve_breakpoints": "fixtures",
    "resolve_fixture_presets": "fixtures",
    "resolve_responsive_views": "fixtures",
    "responsive_views_for_preset": "fixtures",
    # imaging
    "OUTPUT_DIR": "imaging",
    "OverflowCheckResult": "imaging",
    "REPO_ROOT": "imaging",
    "SCREENSHOT_DIR": "imaging",
    "WEBP_LOSSLESS_METHOD": "imaging",
    "WEBP_LOSSLESS_QUALITY": "imaging",
    "_AuditRow": "imaging",
    "_EncodeResult": "imaging",
    "_OVERFLOW_CHECK_JS": "imaging",
    "_SHADOW_DOM_WALK_HELPERS_JS": "imaging",
    "_audit_dark_rgb": "imaging",
    "_compute_card_clip": "imaging",
    "_compute_dialog_clip": "imaging",
    "_compute_fitted_height": "imaging",
    "_copy_file_atomically": "imaging",
    "_create_image_executor": "imaging",
    "_encode_rgb_webp_and_audit": "imaging",
    "_encode_webp_and_audit_worker": "imaging",
    "_ensure_existing_directory": "imaging",
    "_ensure_existing_regular_file": "imaging",
    "_ensure_regular_or_missing": "imaging",
    "_is_within_screenshot_dir": "imaging",
    "_list_regular_theme_webps": "imaging",
    "_optimize_screenshots": "imaging",
    "_remove_path_safely": "imaging",
    "_reoptimize_webp_and_audit_worker": "imaging",
    "_report_optimization_and_audit": "imaging",
    "_validate_output_paths": "imaging",
    "_write_bytes_atomically": "imaging",
    "_write_text_atomically": "imaging",
    "evaluate_overflow_report": "imaging",
    # seeding
    "BASE_URL": "seeding",
    "CLIENT_ID": "seeding",
    "DEMO_AI_TASK_FIXTURE_DIR": "seeding",
    "DEMO_CONFIG_DIR": "seeding",
    "DEMO_FIXED_NOW": "seeding",
    "DEMO_FIXED_NOW_UTC": "seeding",
    "DEMO_TIMEZONE": "seeding",
    "FAST_RELOAD_AFTER_UPDATE_DELAY": "seeding",
    "_CurveFn": "seeding",
    "_DemoClient": "seeding",
    "_JournalEntrySpec": "seeding",
    "_JsonObject": "seeding",
    "_JsonPayload": "seeding",
    "_MAX_ERROR_SNIPPET_CHARS": "seeding",
    "_MAX_HTTP_RESPONSE_BYTES": "seeding",
    "_MAX_LOG_TAIL_BYTES": "seeding",
    "_MAX_WS_MESSAGE_BYTES": "seeding",
    "_SEEDED_JOURNAL_SPECS": "seeding",
    "_TokenBundle": "seeding",
    "_WS_COMMAND_TIMEOUT_S": "seeding",
    "_apply_post_setup_actions": "seeding",
    "_as_json_object": "seeding",
    "_as_json_object_list": "seeding",
    "_build_demo_automations": "seeding",
    "_build_journal_entry_payloads": "seeding",
    "_build_recorder_curves": "seeding",
    "_build_recorder_curves_for_preset": "seeding",
    "_build_tent_1_phase_schedule": "seeding",
    "_cleanup_demo_dir": "seeding",
    "_complete_onboarding": "seeding",
    "_create_demo_ai_task": "seeding",
    "_create_demo_automations": "seeding",
    "_create_demo_camera": "seeding",
    "_create_growbox_from_spec": "seeding",
    "_create_tent_1_entry": "seeding",
    "_create_tent_2_entry": "seeding",
    "_ensure_dict_section": "seeding",
    "_ensure_grow_room_area_and_device_map": "seeding",
    "_fast_ha_reload_delay": "seeding",
    "_load_store_document": "seeding",
    "_make_diurnal_curve": "seeding",
    "_open_log_file_safely": "seeding",
    "_optional_finite_float": "seeding",
    "_parse_bounding_box": "seeding",
    "_patch_drying_tent_store": "seeding",
    "_patch_entry_store": "seeding",
    "_patch_tent_1_store": "seeding",
    "_prepare_demo_dir": "seeding",
    "_read_log_tail": "seeding",
    "_recorder_entities_ready": "seeding",
    "_redact_secrets": "seeding",
    "_remaining_poll_sleep": "seeding",
    "_require_str": "seeding",
    "_required_recorder_entities_for_preset": "seeding",
    "_run_bounded_irrigation_pulse": "seeding",
    "_run_demo_hass": "seeding",
    "_run_overlapped_demo_setup": "seeding",
    "_run_tending_buttons": "seeding",
    "_seed_curve_entity_history": "seeding",
    "_seed_demo_journal_and_metadata": "seeding",
    "_seed_drying_tent_state": "seeding",
    "_seed_fixture_entries": "seeding",
    "_seed_logbook_chain": "seeding",
    "_seed_multi_phase_run_history": "seeding",
    "_seed_recorder_history": "seeding",
    "_seed_snapshot_journal_entries": "seeding",
    "_stage_demo_config_dir": "seeding",
    "_store_path_for_entry": "seeding",
    "_submit_flow": "seeding",
    "_terminate_process": "seeding",
    "_validate_api_path": "seeding",
    "_validate_base_url": "seeding",
    "_validate_entry_id": "seeding",
    "_wait_for_entities": "seeding",
    "_wait_for_ha": "seeding",
    "_wait_for_populated_states": "seeding",
    "_wait_for_recorder_ready": "seeding",
    "_wait_for_store_file": "seeding",
    "_wait_for_store_file_sync": "seeding",
    "_ws_url_for": "seeding",
    "staged_demo_config_dir": "seeding",
}

__all__ = (
    "BASE_URL",
    "CLIENT_ID",
    "DEBUG_FIXTURE_PRESET_NAMES",
    "DEMO_AI_TASK_FIXTURE_DIR",
    "DEMO_CONFIG_DIR",
    "DEMO_FIXED_NOW",
    "DEMO_FIXED_NOW_UTC",
    "DEMO_TIMEZONE",
    "FAST_RELOAD_AFTER_UPDATE_DELAY",
    "FIXTURE_PRESETS",
    "FIXTURE_PRESET_NAMES",
    "KRAUT_CONTROL_CARD_TAGS",
    "OUTPUT_DIR",
    "REPO_ROOT",
    "RESPONSIVE_BREAKPOINTS",
    "RESPONSIVE_VIEW_SLUGS",
    "SCREENSHOT_DIR",
    "WEBP_LOSSLESS_METHOD",
    "WEBP_LOSSLESS_QUALITY",
    "_MAX_ERROR_SNIPPET_CHARS",
    "_MAX_HTTP_RESPONSE_BYTES",
    "_MAX_LOG_TAIL_BYTES",
    "_MAX_WS_MESSAGE_BYTES",
    "_OVERFLOW_CHECK_JS",
    "_SEEDED_JOURNAL_SPECS",
    "_SHADOW_DOM_WALK_HELPERS_JS",
    "_WS_COMMAND_TIMEOUT_S",
    "FixturePreset",
    "GrowboxFixtureSpec",
    "OptionsFlowStepSpec",
    "OverflowCheckResult",
    "PostSetupAction",
    "ResponsiveViewSpec",
    "SubentryFlowSpec",
    "_AuditRow",
    "_CurveFn",
    "_DemoClient",
    "_EncodeResult",
    "_JournalEntrySpec",
    "_JsonObject",
    "_JsonPayload",
    "_TokenBundle",
    "_apply_post_setup_actions",
    "_as_json_object",
    "_as_json_object_list",
    "_audit_dark_rgb",
    "_build_demo_automations",
    "_build_journal_entry_payloads",
    "_build_recorder_curves",
    "_build_recorder_curves_for_preset",
    "_build_tent_1_phase_schedule",
    "_cleanup_demo_dir",
    "_complete_onboarding",
    "_compute_card_clip",
    "_compute_dialog_clip",
    "_compute_fitted_height",
    "_copy_file_atomically",
    "_create_demo_ai_task",
    "_create_demo_automations",
    "_create_demo_camera",
    "_create_growbox_from_spec",
    "_create_image_executor",
    "_create_tent_1_entry",
    "_create_tent_2_entry",
    "_encode_rgb_webp_and_audit",
    "_encode_webp_and_audit_worker",
    "_ensure_dict_section",
    "_ensure_existing_directory",
    "_ensure_existing_regular_file",
    "_ensure_grow_room_area_and_device_map",
    "_ensure_regular_or_missing",
    "_fast_ha_reload_delay",
    "_is_within_screenshot_dir",
    "_list_regular_theme_webps",
    "_load_store_document",
    "_make_diurnal_curve",
    "_open_log_file_safely",
    "_optimize_screenshots",
    "_optional_finite_float",
    "_parse_bounding_box",
    "_patch_drying_tent_store",
    "_patch_entry_store",
    "_patch_tent_1_store",
    "_prepare_demo_dir",
    "_read_log_tail",
    "_recorder_entities_ready",
    "_redact_secrets",
    "_remaining_poll_sleep",
    "_remove_path_safely",
    "_reoptimize_webp_and_audit_worker",
    "_report_optimization_and_audit",
    "_require_str",
    "_required_recorder_entities_for_preset",
    "_run_bounded_irrigation_pulse",
    "_run_demo_hass",
    "_run_overlapped_demo_setup",
    "_run_tending_buttons",
    "_seed_curve_entity_history",
    "_seed_demo_journal_and_metadata",
    "_seed_drying_tent_state",
    "_seed_fixture_entries",
    "_seed_logbook_chain",
    "_seed_multi_phase_run_history",
    "_seed_recorder_history",
    "_seed_snapshot_journal_entries",
    "_stage_demo_config_dir",
    "_store_path_for_entry",
    "_submit_flow",
    "_terminate_process",
    "_validate_api_path",
    "_validate_base_url",
    "_validate_entry_id",
    "_validate_output_paths",
    "_wait_for_entities",
    "_wait_for_ha",
    "_wait_for_populated_states",
    "_wait_for_recorder_ready",
    "_wait_for_store_file",
    "_wait_for_store_file_sync",
    "_write_bytes_atomically",
    "_write_text_atomically",
    "_ws_url_for",
    "evaluate_overflow_report",
    "get_fixture_preset",
    "resolve_breakpoints",
    "resolve_fixture_presets",
    "resolve_responsive_views",
    "responsive_views_for_preset",
    "staged_demo_config_dir",
)


def __getattr__(name: str) -> object:
    submodule_name = _EXPORTS.get(name)
    if submodule_name is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module = importlib.import_module(f"{__name__}.{submodule_name}")
    value: object = getattr(module, name)
    globals()[name] = value
    return value


def __dir__() -> list[str]:
    return sorted(set(globals()) | set(_EXPORTS))
