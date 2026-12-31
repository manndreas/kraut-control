"""Validation, normalization, burp-timestamp tracking, and lookup helpers for the grow journal."""

from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping, Sequence
from datetime import datetime
from itertools import chain
from typing import TYPE_CHECKING, Final

from homeassistant.exceptions import ServiceValidationError

from ..advisors.ai import ALL_AI_SECTIONS
from ..coercion import is_strict_int
from ..const import (
    AI_CONVERSATION_MAX_TURNS,
    DOMAIN,
    JOURNAL_TAG_CUTTINGS,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    JOURNAL_TAG_TRICHOME_CHECK,
    MAX_AI_CHECK_ENTRIES_PER_RUN,
    MAX_CUTTINGS_COUNT,
    MAX_JOURNAL_CONTENT_LENGTH,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TITLE_LENGTH,
)
from ..persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
    TrichomeReading,
    normalize_journal_content,
    normalize_journal_tags,
    normalize_journal_title,
)
from ..persistence.codec.runs import (
    ai_metadata_from_dict,
    migrate_legacy_journal_text_body,
    parse_trichome_values,
)
from .lifecycle import UNSET
from .repository import runs_of

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

__all__ = [
    "_coerce_tags",
    "_ensure_ai_check_capacity",
    "_ensure_entry_has_content",
    "_iter_all_journal_entries",
    "_journal_activity_detail",
    "_merge_legacy_into_content",
    "_normalize_ai_metadata",
    "_normalize_container_ids",
    "_parse_cuttings_count",
    "_parse_trichome_reading",
    "_recompute_curing_last_burped",
    "_record_curing_burp_timestamps",
    "_resolve_added_title_and_content",
    "_resolve_initial_tags",
    "_resolve_updated_title_and_content",
    "locate_journal_entry",
]

_MAX_AI_TASK_ENTITY_LENGTH: Final = 128
_MAX_AI_LANGUAGE_LENGTH: Final = 16


def _merge_legacy_into_content(raw_text: object, raw_body: object) -> str:
    """Combine legacy ``text`` and/or ``body`` into a single bounded content string."""
    clean_text = normalize_journal_content(raw_text)
    clean_body = normalize_journal_content(raw_body)
    if clean_text and clean_body:
        return f"{clean_text}\n\n{clean_body}"[:MAX_JOURNAL_CONTENT_LENGTH].rstrip()
    return clean_text or clean_body


def _resolve_added_title_and_content(
    *,
    title: object,
    content: object,
    text: object,
    body: object,
) -> tuple[str | None, str]:
    """Resolve canonical ``(title, content)`` for new entries, supporting legacy ``text``/``body``."""
    clean_title = normalize_journal_title(title)
    clean_content = normalize_journal_content(content)
    if clean_title is not None or clean_content:
        if not clean_content:
            clean_content = _merge_legacy_into_content(text, body)
        return clean_title, clean_content
    return migrate_legacy_journal_text_body(text, body)


def _resolve_updated_title_and_content(
    cur_existing: RunJournalEntry,
    *,
    title: object,
    content: object,
    text: object,
    body: object,
) -> tuple[str | None, str]:
    """Resolve patched ``(title, content)`` preserving UNSET semantics and legacy aliases."""
    next_title = normalize_journal_title(title) if title is not UNSET else cur_existing.title
    if content is not UNSET:
        return next_title, normalize_journal_content(content)
    if text is not UNSET and body is not UNSET:
        clean_text = normalize_journal_content(text)
        clean_body = normalize_journal_content(body)
        if clean_text and clean_body:
            if title is UNSET:
                return migrate_legacy_journal_text_body(clean_text, clean_body)
            return next_title, _merge_legacy_into_content(clean_text, clean_body)
        return next_title, clean_text or clean_body
    if text is not UNSET:
        return next_title, normalize_journal_content(text)
    if body is not UNSET:
        return next_title, normalize_journal_content(body)
    return next_title, cur_existing.content


def _coerce_tags(raw: object) -> tuple[str, ...]:
    """Normalize arbitrary caller-supplied tag input without relying on loose ``Any``."""
    if isinstance(raw, str):
        return normalize_journal_tags(raw)
    if isinstance(raw, Sequence) and not isinstance(raw, (bytes, bytearray)):
        return normalize_journal_tags([item for item in raw if isinstance(item, str)])
    return ()


def _parse_trichome_reading(
    clear_pct: object,
    cloudy_pct: object,
    amber_pct: object,
) -> TrichomeReading | None:
    """Validate optional trichome percentage split (0..100 integers summing to 100)."""
    raw_vals = (clear_pct, cloudy_pct, amber_pct)
    # Require all three to be None (explicit clear) or all three UNSET; partial mixes fail.
    if all(v is None for v in raw_vals) or all(v is UNSET for v in raw_vals):
        return None
    parsed = parse_trichome_values(*raw_vals, require_exact_int=True)
    if parsed is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_trichome_reading",
        )
    return parsed


def _normalize_ai_metadata(
    raw: AiJournalMetadata | Mapping[str, object] | None,
) -> AiJournalMetadata | None:
    """Normalize explicit AI provenance metadata (never inferred from mutable tags)."""
    if isinstance(raw, AiJournalMetadata):
        return raw
    return ai_metadata_from_dict(
        raw,
        allowed_sections=frozenset(ALL_AI_SECTIONS),
        max_task_entity_length=_MAX_AI_TASK_ENTITY_LENGTH,
        max_language_length=_MAX_AI_LANGUAGE_LENGTH,
        max_user_photos=MAX_JOURNAL_SNAPSHOT_PATHS,
        max_turns=AI_CONVERSATION_MAX_TURNS,
    )


def _ensure_ai_check_capacity(
    entries: Sequence[RunJournalEntry],
    *,
    has_ai_metadata: bool,
) -> None:
    """Enforce per-run cap on AI-generated entries (keyed by ``ai_metadata``, not mutable tags)."""
    if not has_ai_metadata:
        return
    count = sum(1 for item in entries if item.ai_metadata is not None)
    if count >= MAX_AI_CHECK_ENTRIES_PER_RUN:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="journal_ai_check_limit_reached",
            translation_placeholders={"limit": str(MAX_AI_CHECK_ENTRIES_PER_RUN)},
        )


def _parse_cuttings_count(raw: object) -> int | None:
    """Validate optional cuttings count as a strict integer in ``1..MAX_CUTTINGS_COUNT``."""
    if raw is None or raw is UNSET:
        return None
    if is_strict_int(raw) and 1 <= raw <= MAX_CUTTINGS_COUNT:
        return raw
    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="invalid_cuttings_count",
        translation_placeholders={"max": str(MAX_CUTTINGS_COUNT)},
    )


def _resolve_initial_tags(
    *,
    tags: object,
    category: object,
    has_title_or_content: bool,
    has_media: bool,
    has_trichomes: bool,
    has_cuttings: bool = False,
) -> tuple[str, ...]:
    if tags is not UNSET:
        resolved = _coerce_tags(tags)
    elif category is not UNSET and category is not None:
        resolved = normalize_journal_tags(str(category))
    elif has_cuttings and not has_media and not has_trichomes:
        resolved = (JOURNAL_TAG_CUTTINGS,)
    elif not has_title_or_content:
        if has_media:
            resolved = (JOURNAL_TAG_SNAPSHOT,)
        elif has_trichomes:
            resolved = (JOURNAL_TAG_TRICHOME_CHECK,)
        else:
            resolved = (JOURNAL_TAG_NOTE,)
    else:
        resolved = (JOURNAL_TAG_NOTE,)
    if has_cuttings and JOURNAL_TAG_CUTTINGS not in resolved:
        return normalize_journal_tags([JOURNAL_TAG_CUTTINGS, *resolved])
    return resolved


def _journal_activity_detail(clean_title: str | None, clean_content: str) -> str:
    """Return a concise single-line activity summary from title or first line of content."""
    if clean_title:
        return clean_title[:MAX_JOURNAL_TITLE_LENGTH]
    if clean_content:
        # normalize_journal_content strips leading whitespace, so line 0 is always non-empty.
        return clean_content.splitlines()[0].strip()[:MAX_JOURNAL_TITLE_LENGTH]
    return ""


def _ensure_entry_has_content(
    *,
    title: str | None,
    content: str,
    media: Sequence[JournalMedia],
    trichome_reading: TrichomeReading | None,
    burped_container_ids: Sequence[str],
    tags: Sequence[str],
    cuttings_count: int | None = None,
) -> None:
    if (
        title
        or content
        or media
        or trichome_reading is not None
        or cuttings_count is not None
        or burped_container_ids
        or JOURNAL_TAG_PHASE_CHANGE in tags
    ):
        return
    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="journal_text_empty",
    )


def _normalize_container_ids(container_ids: Sequence[str] | None) -> tuple[str, ...]:
    """Return deduplicated, stripped non-empty curing container IDs."""
    if not container_ids or isinstance(container_ids, (bytes, bytearray)):
        return ()
    items: Sequence[str] = (container_ids,) if isinstance(container_ids, str) else container_ids
    return tuple(
        dict.fromkeys(cid.strip() for cid in items if isinstance(cid, str) and cid.strip())
    )


def _iter_all_journal_entries(stored_state: StoredGrowboxState) -> Iterator[RunJournalEntry]:
    """Yield every journal entry across the active run and all archived runs."""
    return chain(
        stored_state.current_run_journal,
        *(run.journal for run in runs_of(stored_state).archived),
    )


def _record_curing_burp_timestamps(
    stored_state: StoredGrowboxState,
    container_ids: Iterable[str],
    timestamp_utc: datetime,
) -> None:
    """Advance persisted per-container last-burped timestamps monotonically."""
    for cid in container_ids:
        prev = stored_state.curing_last_burped.get(cid)
        if prev is None or timestamp_utc >= prev:
            stored_state.curing_last_burped[cid] = timestamp_utc


def _recompute_curing_last_burped(
    stored_state: StoredGrowboxState,
    affected_ids: Iterable[str],
) -> None:
    """Recompute persisted last-burped timestamps after editing or deleting a burp note."""
    target_ids = set(affected_ids)
    if not target_ids:
        return
    latest: dict[str, datetime] = {}
    for entry in _iter_all_journal_entries(stored_state):
        for cid in entry.burped_container_ids:
            if cid in target_ids:
                prev = latest.get(cid)
                if prev is None or entry.timestamp_utc > prev:
                    latest[cid] = entry.timestamp_utc
    for cid in target_ids:
        if cid in latest:
            stored_state.curing_last_burped[cid] = latest[cid]
        else:
            stored_state.curing_last_burped.pop(cid, None)


def locate_journal_entry(
    coordinator: KrautControlCoordinator,
    entry_id: str,
    *,
    run_id: str | None = None,
) -> tuple[bool, LastRunSummary | None, int, RunJournalEntry]:
    """Locate ``entry_id`` in the active run or archived runs."""
    try:
        search_active, archived_candidates = runs_of(coordinator.stored_state).resolve_search_order(
            run_id
        )
    except KeyError as err:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="run_not_found",
            translation_placeholders={"run_id": (run_id or "").strip()},
        ) from err

    if search_active:
        for idx, item in enumerate(coordinator.stored_state.current_run_journal):
            if item.entry_id == entry_id:
                return True, None, idx, item

    for arch in archived_candidates:
        for idx, item in enumerate(arch.journal):
            if item.entry_id == entry_id:
                return False, arch, idx, item

    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="journal_entry_not_found",
        translation_placeholders={"entry_id": entry_id},
    )
