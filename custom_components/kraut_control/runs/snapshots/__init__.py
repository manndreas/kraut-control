"""Camera JPEG snapshot capture, lights-on scheduling, and timelapse GIF generation."""

from __future__ import annotations

import asyncio as asyncio
import os as os

from PIL import Image as Image

from .io import (
    _MAX_UNIQUE_FILENAME_ATTEMPTS as _MAX_UNIQUE_FILENAME_ATTEMPTS,
)
from .io import (
    CAMERA_FETCH_TIMEOUT_SECONDS as CAMERA_FETCH_TIMEOUT_SECONDS,
)
from .io import (
    MAX_CAMERA_SNAPSHOT_BYTES as MAX_CAMERA_SNAPSHOT_BYTES,
)
from .io import (
    MAX_SNAPSHOT_IMAGE_PIXELS as MAX_SNAPSHOT_IMAGE_PIXELS,
)
from .io import (
    _encode_and_write_unique_jpeg as _encode_and_write_unique_jpeg,
)
from .io import (
    _publish_unique_temp_file as _publish_unique_temp_file,
)
from .io import (
    _resolve_verified_snapshot_target as _resolve_verified_snapshot_target,
)
from .io import (
    _safe_path_slug as _safe_path_slug,
)
from .io import (
    _snapshot_file_exists_safe as _snapshot_file_exists_safe,
)
from .io import (
    async_capture_run_snapshot as async_capture_run_snapshot,
)
from .io import (
    async_delete_snapshot_file as async_delete_snapshot_file,
)
from .io import (
    async_fetch_camera_bytes as async_fetch_camera_bytes,
)
from .io import (
    async_save_uploaded_journal_photo as async_save_uploaded_journal_photo,
)
from .io import (
    async_snapshot_file_exists as async_snapshot_file_exists,
)
from .io import (
    delete_snapshot_file_safe as delete_snapshot_file_safe,
)
from .io import (
    encode_snapshot_jpeg as encode_snapshot_jpeg,
)
from .io import (
    timelapse_rel_path_for_run as timelapse_rel_path_for_run,
)
from .projection import (
    CameraMediaBucket as CameraMediaBucket,
)
from .projection import (
    ProjectedRunMedia as ProjectedRunMedia,
)
from .projection import (
    _iter_ordered_camera_groups as _iter_ordered_camera_groups,
)
from .projection import (
    filter_timelapse_frames as filter_timelapse_frames,
)
from .projection import (
    filter_timelapse_media as filter_timelapse_media,
)
from .projection import (
    group_media_by_camera as group_media_by_camera,
)
from .projection import (
    group_snapshot_frames_by_camera as group_snapshot_frames_by_camera,
)
from .projection import (
    group_snapshot_paths_by_camera as group_snapshot_paths_by_camera,
)
from .projection import (
    iter_run_media as iter_run_media,
)
from .projection import (
    unique_run_media as unique_run_media,
)
from .projection import (
    unreferenced_media_paths as unreferenced_media_paths,
)
from .projection import (
    unreferenced_state_evicted_paths as unreferenced_state_evicted_paths,
)
from .projection import (
    unreferenced_state_media_paths as unreferenced_state_media_paths,
)
from .schedule import (
    _resolve_cycle_slot_date as _resolve_cycle_slot_date,
)
from .schedule import (
    _select_24h_snapshot_slot as _select_24h_snapshot_slot,
)
from .schedule import (
    select_due_snapshot_slot as select_due_snapshot_slot,
)
from .timelapse import (
    TIMELAPSE_BUILD_TIMEOUT_SECONDS as TIMELAPSE_BUILD_TIMEOUT_SECONDS,
)
from .timelapse import (
    PlannedTimelapseFrame as PlannedTimelapseFrame,
)
from .timelapse import (
    TimelapseFrameInput as TimelapseFrameInput,
)
from .timelapse import (
    TimelapseInput as TimelapseInput,
)
from .timelapse import (
    _save_gif_atomically as _save_gif_atomically,
)
from .timelapse import (
    async_ensure_run_timelapse as async_ensure_run_timelapse,
)
from .timelapse import (
    async_generate_run_timelapse as async_generate_run_timelapse,
)
from .timelapse import (
    async_generate_run_timelapses_by_camera as async_generate_run_timelapses_by_camera,
)
from .timelapse import (
    build_timelapse_gif as build_timelapse_gif,
)
from .timelapse import (
    ensure_run_timelapse_sync as ensure_run_timelapse_sync,
)
from .timelapse import (
    is_timelapse_fresh as is_timelapse_fresh,
)
from .timelapse import (
    plan_timelapse_frames as plan_timelapse_frames,
)

__all__ = [
    "CAMERA_FETCH_TIMEOUT_SECONDS",
    "MAX_CAMERA_SNAPSHOT_BYTES",
    "MAX_SNAPSHOT_IMAGE_PIXELS",
    "TIMELAPSE_BUILD_TIMEOUT_SECONDS",
    "_MAX_UNIQUE_FILENAME_ATTEMPTS",
    "CameraMediaBucket",
    "Image",
    "PlannedTimelapseFrame",
    "ProjectedRunMedia",
    "TimelapseFrameInput",
    "TimelapseInput",
    "_encode_and_write_unique_jpeg",
    "_iter_ordered_camera_groups",
    "_publish_unique_temp_file",
    "_resolve_cycle_slot_date",
    "_resolve_verified_snapshot_target",
    "_safe_path_slug",
    "_save_gif_atomically",
    "_select_24h_snapshot_slot",
    "_snapshot_file_exists_safe",
    "async_capture_run_snapshot",
    "async_delete_snapshot_file",
    "async_ensure_run_timelapse",
    "async_fetch_camera_bytes",
    "async_generate_run_timelapse",
    "async_generate_run_timelapses_by_camera",
    "async_save_uploaded_journal_photo",
    "async_snapshot_file_exists",
    "asyncio",
    "build_timelapse_gif",
    "delete_snapshot_file_safe",
    "encode_snapshot_jpeg",
    "ensure_run_timelapse_sync",
    "filter_timelapse_frames",
    "filter_timelapse_media",
    "group_media_by_camera",
    "group_snapshot_frames_by_camera",
    "group_snapshot_paths_by_camera",
    "is_timelapse_fresh",
    "iter_run_media",
    "os",
    "plan_timelapse_frames",
    "select_due_snapshot_slot",
    "timelapse_rel_path_for_run",
    "unique_run_media",
    "unreferenced_media_paths",
    "unreferenced_state_evicted_paths",
    "unreferenced_state_media_paths",
]
