"""Unified Grow Journal CRUD facade for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import TYPE_CHECKING

from ..persistence import AiJournalMetadata, RunJournalEntry
from .journal import async_backfill_climate_context as async_backfill_climate_context
from .journal_add import async_add_journal_entry_impl
from .journal_media import (
    _index_run_media_by_path as _index_run_media_by_path,
)
from .journal_media import (
    _normalize_explicit_snapshot_args as _normalize_explicit_snapshot_args,
)
from .journal_media import (
    _validate_and_resolve_media_paths as _validate_and_resolve_media_paths,
)
from .journal_mutations import (
    async_delete_journal_entry as async_delete_journal_entry,
)
from .journal_mutations import (
    async_update_journal_entry_impl,
)
from .journal_validation import (
    _coerce_tags as _coerce_tags,
)
from .journal_validation import (
    _normalize_ai_metadata as _normalize_ai_metadata,
)
from .journal_validation import (
    _normalize_container_ids as _normalize_container_ids,
)
from .journal_validation import (
    _parse_trichome_reading as _parse_trichome_reading,
)
from .journal_validation import (
    _recompute_curing_last_burped as _recompute_curing_last_burped,
)
from .journal_validation import (
    _resolve_initial_tags as _resolve_initial_tags,
)
from .journal_validation import (
    locate_journal_entry as locate_journal_entry,
)
from .lifecycle import UNSET
from .snapshots import (
    async_capture_run_snapshot as async_capture_run_snapshot,
)
from .snapshots import (
    async_save_uploaded_journal_photo as async_save_uploaded_journal_photo,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

__all__ = [
    "_coerce_tags",
    "_index_run_media_by_path",
    "_normalize_ai_metadata",
    "_normalize_container_ids",
    "_normalize_explicit_snapshot_args",
    "_parse_trichome_reading",
    "_recompute_curing_last_burped",
    "_resolve_initial_tags",
    "_validate_and_resolve_media_paths",
    "async_add_journal_entry",
    "async_backfill_climate_context",
    "async_capture_run_snapshot",
    "async_delete_journal_entry",
    "async_save_uploaded_journal_photo",
    "async_update_journal_entry",
    "locate_journal_entry",
]


async def async_add_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    title: str | None = None,
    content: str = "",
    text: str | None = None,
    body: str | None = None,
    tags: object = UNSET,
    category: object = UNSET,
    starred: bool = False,
    ai_metadata: AiJournalMetadata | Mapping[str, object] | None = None,
    trichome_clear_pct: int | None = None,
    trichome_cloudy_pct: int | None = None,
    trichome_amber_pct: int | None = None,
    cuttings_count: int | None = None,
    attach_snapshot: bool = False,
    use_latest_snapshot: bool = False,
    snapshot_paths: Sequence[str] | None = None,
    uploaded_photos: Sequence[bytes] | None = None,
    exclude_from_timelapse: bool = False,
    camera_entity_id: str | None = None,
    timestamp: datetime | str | None = None,
    run_id: str | None = None,
    curing_container_ids: Sequence[str] | None = None,
) -> tuple[RunJournalEntry, str | None, str]:
    """Record a unified dated grow-journal entry with climate context (live or Recorder backfill)."""
    return await async_add_journal_entry_impl(
        coordinator,
        title=title,
        content=content,
        text=text,
        body=body,
        tags=tags,
        category=category,
        starred=starred,
        ai_metadata=ai_metadata,
        trichome_clear_pct=trichome_clear_pct,
        trichome_cloudy_pct=trichome_cloudy_pct,
        trichome_amber_pct=trichome_amber_pct,
        cuttings_count=cuttings_count,
        attach_snapshot=attach_snapshot,
        use_latest_snapshot=use_latest_snapshot,
        snapshot_paths=snapshot_paths,
        uploaded_photos=uploaded_photos,
        exclude_from_timelapse=exclude_from_timelapse,
        camera_entity_id=camera_entity_id,
        timestamp=timestamp,
        run_id=run_id,
        curing_container_ids=curing_container_ids,
        backfill_climate=async_backfill_climate_context,
        capture_snapshot=async_capture_run_snapshot,
        save_uploaded_photo=async_save_uploaded_journal_photo,
    )


async def async_update_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    entry_id: str,
    title: object = UNSET,
    content: object = UNSET,
    text: object = UNSET,
    body: object = UNSET,
    tags: object = UNSET,
    category: object = UNSET,
    starred: object = UNSET,
    trichome_clear_pct: object = UNSET,
    trichome_cloudy_pct: object = UNSET,
    trichome_amber_pct: object = UNSET,
    cuttings_count: object = UNSET,
    timestamp: object = UNSET,
    snapshot_paths: object = UNSET,
    exclude_from_timelapse: object = UNSET,
    media_exclude_from_timelapse: object = UNSET,
    run_id: str | None = None,
) -> tuple[RunJournalEntry, str]:
    """Edit any field of an existing unified grow journal entry on an active or archived run."""
    return await async_update_journal_entry_impl(
        coordinator,
        entry_id=entry_id,
        title=title,
        content=content,
        text=text,
        body=body,
        tags=tags,
        category=category,
        starred=starred,
        trichome_clear_pct=trichome_clear_pct,
        trichome_cloudy_pct=trichome_cloudy_pct,
        trichome_amber_pct=trichome_amber_pct,
        cuttings_count=cuttings_count,
        timestamp=timestamp,
        snapshot_paths=snapshot_paths,
        exclude_from_timelapse=exclude_from_timelapse,
        media_exclude_from_timelapse=media_exclude_from_timelapse,
        run_id=run_id,
        backfill_climate=async_backfill_climate_context,
    )
