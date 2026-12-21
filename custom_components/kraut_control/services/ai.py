"""Read-only AI Grow Check service handler (``kraut_control.analyze_growbox``)."""

from __future__ import annotations

import logging
from typing import Any, Final

from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError

from ..advisors.ai import (
    AI_SECTION_CAMERA,
    AI_SECTION_ENERGY,
    AI_SECTION_IRRIGATION,
    AI_SECTION_LUNG_ROOM,
    AI_SECTION_STATISTICS,
    AI_UPLOAD_MEDIA_SOURCE_PREFIX,
    available_ai_sections,
    build_ai_grow_check_instructions,
    build_live_context_markdown,
    is_ai_max_tokens_error,
    resolve_selected_ai_sections,
)
from ..const import CONF_AI_TASK_ENTITY, CONF_TENT_CAMERA, DOMAIN
from ..coordinator import KrautControlCoordinator
from ..identifiers import entry_display_name
from ..media_source import delete_ephemeral_ai_photo
from ..runs.export import (
    RUN_SELECTION_CURRENT,
    async_build_growbox_export,
    build_ai_export_view,
    format_export_markdown,
)
from .targeting import _resolve_target_coordinators

_LOGGER = logging.getLogger(__name__)
ATTR_AI_TASK_ENTITY: Final = "ai_task_entity"
ATTR_ATTACHMENTS: Final = "attachments"
ATTR_FOCUS: Final = "focus"
ATTR_INCLUDE_CAMERA: Final = "include_camera"
ATTR_INCLUDE_SECTIONS: Final = "include_sections"
ATTR_INCLUDE_STATISTICS: Final = "include_statistics"
ATTR_LANGUAGE: Final = "language"


async def _async_build_ai_statistics_markdown(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    selected: list[str],
) -> str:
    if AI_SECTION_STATISTICS not in selected:
        return ""
    gb_payload = await async_build_growbox_export(
        hass,
        coord.entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=True,
        include_timelapse=False,
        include_setup_advisor=False,
    )
    # Allowlist view keeps section opt-outs airtight: hardware, journal, snapshots, notes,
    # energy, lung room, and irrigation are only sent when explicitly enabled via their sections.
    ai_view = build_ai_export_view(
        gb_payload,
        include_energy=AI_SECTION_ENERGY in selected,
        include_lung_room=AI_SECTION_LUNG_ROOM in selected,
        include_irrigation=AI_SECTION_IRRIGATION in selected,
    )
    return format_export_markdown([ai_view])


def _resolve_ai_attachments(
    coord: KrautControlCoordinator,
    *,
    gb_name: str,
    want_camera: bool,
    user_attachments: list[dict[str, str]],
) -> tuple[list[dict[str, str]], bool, str | None]:
    # Fail-closed dark-period camera guard: require BOTH live photoperiod clock and last tick
    # lights-on (plus non-standby/non-shutoff) so a dark transition never triggers camera IR.
    cam_raw = coord.entry.options.get(CONF_TENT_CAMERA)
    cam_entity = (
        cam_raw.strip()
        if isinstance(cam_raw, str) and cam_raw.strip().startswith("camera.")
        else None
    )
    # The tick-level lights-on flag stays an extra fail-closed check on top of the shared guard.
    is_lights_on = coord.camera_capture_block_key() is None and bool(
        coord.data is not None and coord.data.result.is_lights_on
    )
    # Block caller-supplied camera media-source URIs during dark periods to prevent bypass.
    if not is_lights_on and any(
        att["media_content_id"].lower().startswith("media-source://camera/")
        for att in user_attachments
    ):
        targets = coord.build_effective_targets()
        err_key = (
            "dark_period_flowering_snapshot_blocked"
            if targets.dark_period_light_leak_guard
            else "dark_period_snapshot_blocked"
        )
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key=err_key,
            translation_placeholders={"growbox": gb_name},
        )
    camera_attached = False
    camera_skipped_reason: str | None = None
    attachments: list[dict[str, str]] = []
    if not want_camera:
        camera_skipped_reason = "disabled"
    elif cam_entity is None:
        camera_skipped_reason = "no_camera"
    elif not is_lights_on:
        camera_skipped_reason = "dark_period_guard"
    else:
        camera_attached = True
        attachments.append(
            {
                "media_content_id": f"media-source://camera/{cam_entity}",
                "media_content_type": "image/jpeg",
            }
        )
    # User-uploaded photos are always independent of the tent camera dark-period guard.
    attachments.extend(user_attachments)
    return attachments, camera_attached, camera_skipped_reason


async def _handle_analyze_growbox(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    override_ai = call.data.get(ATTR_AI_TASK_ENTITY)
    raw_focus = call.data.get(ATTR_FOCUS)
    focus = str(raw_focus).strip() if isinstance(raw_focus, str) else ""
    include_camera = bool(call.data.get(ATTR_INCLUDE_CAMERA, True))
    include_stats = bool(call.data.get(ATTR_INCLUDE_STATISTICS, True))
    raw_sections: list[str] | None = call.data.get(ATTR_INCLUDE_SECTIONS)
    raw_user_attachments: list[dict[str, Any]] = list(call.data.get(ATTR_ATTACHMENTS) or ())
    user_attachments: list[dict[str, str]] = [
        {
            "media_content_id": str(item["media_content_id"]).strip(),
            "media_content_type": str(item.get("media_content_type") or "image/jpeg").strip(),
        }
        for item in raw_user_attachments
        if str(item.get("media_content_id") or "").strip()
    ]
    ephemeral_ids = [
        item["media_content_id"]
        for item in user_attachments
        if item["media_content_id"].startswith(AI_UPLOAD_MEDIA_SOURCE_PREFIX)
    ]

    # Wrap even early validation so ephemeral uploaded photos are always deleted on exit.
    try:
        if not hass.services.has_service("ai_task", "generate_data"):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_task_unavailable",
            )

        coords = _resolve_target_coordinators(hass, call)
        results: list[dict[str, Any]] = []

        for coord in coords:
            gb_name = entry_display_name(coord.entry)
            ai_entity = (
                str(override_ai).strip()
                if isinstance(override_ai, str) and override_ai.strip()
                else str(coord.entry.options.get(CONF_AI_TASK_ENTITY) or "").strip()
            )
            if not ai_entity:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="no_ai_task_configured",
                    translation_placeholders={"growbox": gb_name},
                )
            if not ai_entity.startswith("ai_task."):
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="invalid_ai_task_entity",
                    translation_placeholders={"ai_entity": ai_entity},
                )

            available = available_ai_sections(coord.entry)
            selected = resolve_selected_ai_sections(
                include_sections=raw_sections,
                include_statistics=include_stats,
                include_camera=include_camera,
                available=available,
            )

            live_context_md = build_live_context_markdown(
                hass,
                coord,
                selected_sections=selected,
            )
            statistics_md = await _async_build_ai_statistics_markdown(hass, coord, selected)
            # Check raw_sections (not selected) so _resolve_ai_attachments can distinguish
            # "no_camera" from "disabled" when the user requested camera but none is configured.
            want_camera = (
                (AI_SECTION_CAMERA in raw_sections) if raw_sections is not None else include_camera
            )
            attachments, camera_attached, camera_skipped_reason = _resolve_ai_attachments(
                coord,
                gb_name=gb_name,
                want_camera=want_camera,
                user_attachments=user_attachments,
            )

            instructions = build_ai_grow_check_instructions(
                language=hass.config.language,
                focus=focus,
                live_context_md=live_context_md,
                statistics_md=statistics_md,
                camera_attached=camera_attached,
                user_photo_count=len(user_attachments),
            )
            svc_data: dict[str, Any] = {
                "entity_id": ai_entity,
                "task_name": f"KrautControl AI Grow Check — {gb_name}",
                "instructions": instructions,
            }
            if attachments:
                svc_data["attachments"] = attachments

            try:
                ai_resp = await hass.services.async_call(
                    "ai_task",
                    "generate_data",
                    svc_data,
                    blocking=True,
                    return_response=True,
                    context=call.context,
                )
            except HomeAssistantError as err:
                if is_ai_max_tokens_error(err):
                    raise HomeAssistantError(
                        translation_domain=DOMAIN,
                        translation_key="ai_max_output_tokens_reached",
                        translation_placeholders={"ai_entity": ai_entity},
                    ) from err
                raise
            raw_data = ai_resp.get("data") if isinstance(ai_resp, dict) else None
            analysis_text = (
                str(raw_data).strip() if raw_data is not None else "No AI response returned."
            )
            # Drop camera from reported sections if dark-period guard or missing cam skipped it.
            effective_sections = [
                sec for sec in selected if sec != AI_SECTION_CAMERA or camera_attached
            ]
            results.append(
                {
                    "growbox": gb_name,
                    "ai_task_entity": ai_entity,
                    "camera_attached": camera_attached,
                    "camera_skipped_reason": camera_skipped_reason,
                    "user_photos_attached": len(user_attachments),
                    "included_sections": effective_sections,
                    "analysis": analysis_text,
                }
            )
    finally:
        for media_id in ephemeral_ids:
            delete_ephemeral_ai_photo(hass, media_id)

    if len(results) == 1:
        return results[0]
    multi_resp: dict[str, Any] = {
        "results": results,
        "analysis": results[0]["analysis"],
    }
    return multi_resp
