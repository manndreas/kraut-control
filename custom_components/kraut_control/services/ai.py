"""Read-only AI Grow Check service handler (``kraut_control.analyze_growbox``)."""

from __future__ import annotations

import io
import logging
import time
from typing import Any, Final

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey
from PIL import Image, ImageOps

from ..advisors.ai import (
    AI_CAMERA_MAX_TOTAL_BYTES,
    AI_CAMERA_SCOPE_ALL,
    AI_CAMERA_SCOPE_PRIMARY,
    AI_CAMERA_SCOPES,
    AI_FOCUS_MAX_LENGTH,
    AI_SECTION_CAMERA,
    AI_SECTION_ENERGY,
    AI_SECTION_IRRIGATION,
    AI_SECTION_LUNG_ROOM,
    AI_SECTION_STATISTICS,
    AI_UPLOAD_MAX_PHOTOS,
    AI_UPLOAD_MEDIA_SOURCE_PREFIX,
    ALL_AI_SECTIONS,
    available_ai_sections,
    build_ai_grow_check_instructions,
    build_live_context_markdown,
    is_ai_max_tokens_error,
    resolve_selected_ai_sections,
    sanitize_prompt_block,
    validate_and_normalize_ai_history,
)
from ..cameras import camera_display_label, resolve_configured_cameras
from ..const import (
    AI_CONVERSATION_MAX_TURNS,
    AI_FROZEN_CONTEXT_MAX_CHARS,
    AI_MIN_REQUEST_INTERVAL_SECONDS,
    CONF_AI_TASK_ENTITY,
    DOMAIN,
)
from ..coordinator import KrautControlCoordinator
from ..i18n import normalize_language
from ..identifiers import entry_display_name
from ..media_source import (
    delete_ephemeral_ai_photo,
    is_ephemeral_ai_photo_owned_by,
    store_ephemeral_ai_photo,
)
from ..runs.export import (
    RUN_SELECTION_CURRENT,
    async_build_growbox_export,
    build_ai_export_view,
    format_export_markdown,
)
from ..runs.snapshots import MAX_CAMERA_SNAPSHOT_BYTES, async_fetch_camera_bytes
from .const import (
    ATTR_AI_TASK_ENTITY,
    ATTR_ATTACHMENTS,
    ATTR_CAMERA_SCOPE,
    ATTR_FOCUS,
    ATTR_FROZEN_CONTEXT,
    ATTR_HISTORY,
    ATTR_INCLUDE_SECTIONS,
    ATTR_REFRESH_CONTEXT,
)
from .targeting import _resolve_target_coordinators

_LOGGER = logging.getLogger(__name__)

_AI_ATTACHMENT_SCHEMA: Final = vol.Schema(
    {
        vol.Required("media_content_id"): cv.string,
        vol.Optional("media_content_type", default="image/jpeg"): cv.string,
    },
    extra=vol.ALLOW_EXTRA,
)

_AI_HISTORY_ITEM_SCHEMA: Final = vol.Schema(
    {
        vol.Required("role"): vol.In(["user", "assistant"]),
        vol.Required("content"): cv.string,
    },
    extra=vol.ALLOW_EXTRA,
)

_ANALYZE_GROWBOX_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_AI_TASK_ENTITY): cv.entity_domain("ai_task"),
    vol.Optional(ATTR_FOCUS): cv.string,
    vol.Optional(ATTR_CAMERA_SCOPE, default=AI_CAMERA_SCOPE_PRIMARY): vol.In(
        list(AI_CAMERA_SCOPES)
    ),
    vol.Optional(ATTR_INCLUDE_SECTIONS): vol.All(
        cv.ensure_list,
        [vol.In(list(ALL_AI_SECTIONS))],
    ),
    vol.Optional(ATTR_ATTACHMENTS): vol.All(
        cv.ensure_list,
        vol.Length(max=AI_UPLOAD_MAX_PHOTOS),
        [_AI_ATTACHMENT_SCHEMA],
    ),
    vol.Optional(ATTR_HISTORY): vol.All(
        cv.ensure_list,
        [_AI_HISTORY_ITEM_SCHEMA],
    ),
    vol.Optional(ATTR_FROZEN_CONTEXT): cv.string,
    vol.Optional(ATTR_REFRESH_CONTEXT, default=False): cv.boolean,
}
ANALYZE_GROWBOX_SCHEMA: Final = vol.Schema(_ANALYZE_GROWBOX_FIELDS)

_LIVE_CAMERA_MEDIA_SOURCE_PREFIXES: Final = (
    "media-source://camera/",
    "media-source://image/",
)

_AI_RATE_LIMIT_KEY: HassKey[dict[str, dict[str, Any]]] = HassKey(f"{DOMAIN}_ai_rate_limit")

_AI_CAMERA_MAX_WIDTH: Final = 1024
_AI_CAMERA_JPEG_QUALITY: Final = 78
_AI_CAMERA_COMPACT_MAX_WIDTH: Final = 640
_AI_CAMERA_COMPACT_JPEG_QUALITY: Final = 65


def _monotonic() -> float:
    return time.monotonic()


def _ai_rate_limit_table(hass: HomeAssistant) -> dict[str, dict[str, Any]]:
    table: dict[str, dict[str, Any]] | None = hass.data.get(_AI_RATE_LIMIT_KEY)
    if table is None:
        table = {}
        hass.data[_AI_RATE_LIMIT_KEY] = table
    return table


def _acquire_ai_request_slot(hass: HomeAssistant, entry_id: str, gb_name: str) -> None:
    """Enforce 1 in-flight AI request per growbox and minimum cooldown interval."""
    table = _ai_rate_limit_table(hass)
    slot = table.setdefault(entry_id, {"in_flight": False, "last_started": 0.0})
    if slot["in_flight"]:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="ai_request_in_progress",
            translation_placeholders={"growbox": gb_name},
        )
    now_mono = _monotonic()
    last_started = float(slot.get("last_started", 0.0))
    if last_started > 0.0 and (now_mono - last_started) < AI_MIN_REQUEST_INTERVAL_SECONDS:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="ai_rate_limited",
            translation_placeholders={"growbox": gb_name},
        )
    slot["in_flight"] = True
    slot["last_started"] = now_mono


def _release_ai_request_slot(hass: HomeAssistant, entry_id: str) -> None:
    slot = _ai_rate_limit_table(hass).get(entry_id)
    if slot is not None:
        slot["in_flight"] = False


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
    return sanitize_prompt_block(format_export_markdown([ai_view]))


def _encode_ai_camera_frame(raw_bytes: bytes, max_width: int, quality: int) -> bytes:
    """EXIF-orient and downscale a camera frame to RGB JPEG for Vision LLM attachment."""
    if not raw_bytes or len(raw_bytes) > MAX_CAMERA_SNAPSHOT_BYTES:
        msg = "Camera snapshot payload exceeds maximum allowed size"
        raise ValueError(msg)
    with Image.open(io.BytesIO(raw_bytes)) as opened:
        oriented = ImageOps.exif_transpose(opened)
        rgb: Image.Image | None = None
        resized: Image.Image | None = None
        try:
            rgb = oriented if oriented.mode == "RGB" else oriented.convert("RGB")
            w, h = rgb.size
            if w > max_width:
                scale = max_width / float(w)
                resized = rgb.resize(
                    (max_width, max(1, round(h * scale))), Image.Resampling.LANCZOS
                )
            else:
                resized = rgb
            out = io.BytesIO()
            resized.save(out, format="JPEG", quality=quality, optimize=True)
            return out.getvalue()
        finally:
            if resized is not None and resized is not rgb and resized is not oriented:
                resized.close()
            if rgb is not None and rgb is not oriented and rgb is not opened:
                rgb.close()
            if oriented is not opened:
                oriented.close()


async def _async_encode_within_budget(
    hass: HomeAssistant,
    raw_bytes: bytes,
    *,
    remaining_bytes: int,
) -> bytes | None:
    """Encode ``raw_bytes`` to JPEG under ``remaining_bytes``, retrying compactly once."""
    if remaining_bytes <= 0:
        return None
    jpeg = await hass.async_add_executor_job(
        _encode_ai_camera_frame,
        raw_bytes,
        _AI_CAMERA_MAX_WIDTH,
        _AI_CAMERA_JPEG_QUALITY,
    )
    if len(jpeg) <= remaining_bytes:
        return jpeg
    compact = await hass.async_add_executor_job(
        _encode_ai_camera_frame,
        raw_bytes,
        _AI_CAMERA_COMPACT_MAX_WIDTH,
        _AI_CAMERA_COMPACT_JPEG_QUALITY,
    )
    return compact if len(compact) <= remaining_bytes else None


async def _async_resolve_ai_attachments(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    gb_name: str,
    want_camera: bool,
    camera_scope: str,
    user_attachments: list[dict[str, str]],
    ephemeral_ids: list[str],
) -> tuple[list[dict[str, str]], bool, str | None, list[str]]:
    # Fail-closed dark-period camera guard: require BOTH live photoperiod clock and last tick
    # lights-on (plus non-standby/non-shutoff) so a dark transition never triggers camera IR.
    cameras = resolve_configured_cameras(coord.entry.options)
    # The tick-level lights-on flag stays an extra fail-closed check on top of the shared guard.
    is_lights_on = coord.camera_capture_block_key() is None and bool(
        coord.data is not None and coord.data.result.is_lights_on
    )
    # Block caller-supplied camera/image media-source URIs during dark periods to prevent bypass.
    if not is_lights_on and any(
        att["media_content_id"].lower().startswith(_LIVE_CAMERA_MEDIA_SOURCE_PREFIXES)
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
    attachments: list[dict[str, str]] = []
    attached_labels: list[str] = []
    camera_skipped_reason: str | None = None
    if not want_camera:
        camera_skipped_reason = "disabled"
    elif not cameras:
        camera_skipped_reason = "no_camera"
    elif not is_lights_on:
        camera_skipped_reason = "dark_period_guard"
    else:
        selected_cameras = cameras if camera_scope == AI_CAMERA_SCOPE_ALL else cameras[:1]
        if len(selected_cameras) == 1 and selected_cameras[0].entity_id.startswith("camera."):
            cam = selected_cameras[0]
            attachments.append(
                {
                    "media_content_id": f"media-source://camera/{cam.entity_id}",
                    "media_content_type": "image/jpeg",
                }
            )
            attached_labels.append(camera_display_label(hass, cam))
        else:
            # Multi-view (or image.* entities) fetch and downscale into ephemeral attachments
            # capped at AI_CAMERA_MAX_TOTAL_BYTES so vision prompts stay fast and bounded.
            total_bytes = 0
            dark_blocked = False
            for cam in selected_cameras:
                # Re-verify dark-period guard before each fetch in case camera 1 straddled sunset.
                if coord.camera_capture_block_key() is not None:
                    dark_blocked = True
                    break
                raw_bytes = await async_fetch_camera_bytes(hass, cam.entity_id)
                if not raw_bytes:
                    continue
                remaining = AI_CAMERA_MAX_TOTAL_BYTES - total_bytes
                try:
                    jpeg_bytes = await _async_encode_within_budget(
                        hass,
                        raw_bytes,
                        remaining_bytes=remaining,
                    )
                except Exception as err:  # noqa: BLE001
                    _LOGGER.debug("Skipping AI camera frame %s: %s", cam.entity_id, err)
                    continue
                if jpeg_bytes is None:
                    _LOGGER.debug(
                        "Skipping AI camera frame %s: exceeds %d B multi-view budget",
                        cam.entity_id,
                        AI_CAMERA_MAX_TOTAL_BYTES,
                    )
                    continue
                media_id, mime_type = store_ephemeral_ai_photo(hass, jpeg_bytes)
                ephemeral_ids.append(media_id)
                total_bytes += len(jpeg_bytes)
                attachments.append(
                    {
                        "media_content_id": media_id,
                        "media_content_type": mime_type,
                    }
                )
                attached_labels.append(camera_display_label(hass, cam))
            if not attached_labels:
                camera_skipped_reason = (
                    "dark_period_guard" if dark_blocked else "camera_unavailable"
                )
    camera_attached = bool(attached_labels)
    # User-uploaded photos are always independent of the tent camera dark-period guard.
    attachments.extend(user_attachments)
    return attachments, camera_attached, camera_skipped_reason, attached_labels


async def _handle_analyze_growbox(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    override_ai = call.data.get(ATTR_AI_TASK_ENTITY)
    raw_focus = call.data.get(ATTR_FOCUS)
    focus = str(raw_focus).strip()[:AI_FOCUS_MAX_LENGTH] if isinstance(raw_focus, str) else ""
    camera_scope = str(call.data.get(ATTR_CAMERA_SCOPE, AI_CAMERA_SCOPE_PRIMARY))
    raw_sections: list[str] | None = call.data.get(ATTR_INCLUDE_SECTIONS)
    raw_history = call.data.get(ATTR_HISTORY)
    raw_frozen_ctx = call.data.get(ATTR_FROZEN_CONTEXT)
    refresh_context = bool(call.data.get(ATTR_REFRESH_CONTEXT, False))
    raw_user_attachments: list[dict[str, Any]] = list(call.data.get(ATTR_ATTACHMENTS) or ())
    caller_user_id = call.context.user_id
    user_attachments: list[dict[str, str]] = [
        {
            "media_content_id": str(item["media_content_id"]).strip(),
            "media_content_type": str(item.get("media_content_type") or "image/jpeg").strip(),
        }
        for item in raw_user_attachments
        if str(item.get("media_content_id") or "").strip()
        and (
            not str(item["media_content_id"])
            .strip()
            .lower()
            .startswith(AI_UPLOAD_MEDIA_SOURCE_PREFIX)
            or caller_user_id is None
            or is_ephemeral_ai_photo_owned_by(
                hass, str(item["media_content_id"]).strip(), caller_user_id
            )
        )
    ]
    ephemeral_ids = [
        item["media_content_id"]
        for item in user_attachments
        if item["media_content_id"].lower().startswith(AI_UPLOAD_MEDIA_SOURCE_PREFIX)
    ]

    # Wrap even early validation so ephemeral uploaded photos are always deleted on exit.
    try:
        if not hass.services.has_service("ai_task", "generate_data"):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_task_unavailable",
            )

        history = validate_and_normalize_ai_history(raw_history)
        is_followup = bool(history)
        frozen_context = (
            sanitize_prompt_block(raw_frozen_ctx.strip())[:AI_FROZEN_CONTEXT_MAX_CHARS]
            if isinstance(raw_frozen_ctx, str) and raw_frozen_ctx.strip() and not refresh_context
            else ""
        )
        turn_number = sum(1 for item in history if item.role == "assistant") + 1
        resolved_lang = normalize_language(hass.config.language)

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

            _acquire_ai_request_slot(hass, coord.entry.entry_id, gb_name)
            try:
                available = available_ai_sections(coord.entry)
                selected = resolve_selected_ai_sections(
                    include_sections=raw_sections,
                    available=available,
                    is_followup=is_followup,
                )

                if frozen_context and is_followup:
                    live_context_md = frozen_context
                    statistics_md = ""
                    context_markdown = frozen_context
                    context_refreshed = False
                else:
                    live_context_md = build_live_context_markdown(
                        hass,
                        coord,
                        selected_sections=selected,
                    )
                    statistics_md = await _async_build_ai_statistics_markdown(hass, coord, selected)
                    combined_ctx = "\n\n".join(
                        part for part in (live_context_md, statistics_md.strip()) if part
                    )
                    context_markdown = combined_ctx[:AI_FROZEN_CONTEXT_MAX_CHARS]
                    context_refreshed = True

                # Turn 1 attaches camera by default when include_sections is omitted; follow-ups
                # omit camera unless explicitly requested in include_sections (dark guard still applies).
                want_camera = (
                    AI_SECTION_CAMERA in raw_sections
                    if raw_sections is not None
                    else not is_followup
                )
                (
                    attachments,
                    camera_attached,
                    camera_skipped_reason,
                    attached_labels,
                ) = await _async_resolve_ai_attachments(
                    hass,
                    coord,
                    gb_name=gb_name,
                    want_camera=want_camera,
                    camera_scope=camera_scope,
                    user_attachments=user_attachments,
                    ephemeral_ids=ephemeral_ids,
                )

                instructions = build_ai_grow_check_instructions(
                    language=hass.config.language,
                    focus=focus,
                    live_context_md=live_context_md,
                    statistics_md=statistics_md,
                    camera_attached=camera_attached,
                    camera_labels=attached_labels,
                    user_photo_count=len(user_attachments),
                    history=history,
                    context_is_frozen=not context_refreshed,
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
                        "language": resolved_lang,
                        "focus": focus,
                        "generated_at": dt_util.utcnow().isoformat(),
                        "turn_number": turn_number,
                        "max_turns": AI_CONVERSATION_MAX_TURNS,
                        "context_refreshed": context_refreshed,
                        "context_markdown": context_markdown,
                        "camera_attached": camera_attached,
                        "camera_count_attached": len(attached_labels),
                        "camera_scope": camera_scope,
                        "camera_skipped_reason": camera_skipped_reason,
                        "user_photos_attached": len(user_attachments),
                        "included_sections": effective_sections,
                        "analysis": analysis_text,
                    }
                )
            finally:
                _release_ai_request_slot(hass, coord.entry.entry_id)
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
