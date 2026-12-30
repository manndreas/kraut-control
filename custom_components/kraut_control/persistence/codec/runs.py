"""Run metadata, phase history, unified journal (with v1.1 migration), and run summary codec."""

from __future__ import annotations

import hashlib
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Literal

from ...coercion import days_since, ensure_utc, is_finite_number, opt_str
from ...const import (
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    MAX_CAMERA_LABEL_LENGTH,
    MAX_JOURNAL_CONTENT_LENGTH,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TEXT_LENGTH,
    MAX_JOURNAL_TITLE_LENGTH,
    MAX_LINEAGE_TEXT_LENGTH,
    MAX_RUN_HISTORY,
)
from ...engine.models import RunType, normalize_run_type
from ...engine.profiles import PLAN_PHASES
from ..store import (
    MAX_PHASE_CHANGE_ENTRIES_PER_RUN,
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    TrichomeReading,
    bound_run_journal,
    is_migrated_legacy_snapshot,
    normalize_cuttings_count,
    normalize_journal_content,
    normalize_journal_tags,
    normalize_journal_title,
    sort_dedup_journal,
)
from .counters import parse_role_energy_pairs
from .primitives import (
    dt_to_iso,
    finite_optional_round,
    finite_round,
    harvest_slot_pref,
    iso_to_dt,
    non_negative_float,
    non_negative_int,
    optional_float,
    optional_harvest_day,
    optional_non_negative_float,
    optional_non_negative_int,
    optional_positive_float,
    optional_positive_int,
)


@dataclass(frozen=True, slots=True)
class _LegacySnapshot:
    """In-memory representation of a v1.1 ``RunSnapshotRecord`` during v1.1 -> v1.2 migration."""

    captured_at: datetime
    file_path: str
    run_day: int
    phase: str
    phase_day: int
    slot_key: str | None
    canopy_temp_c: float | None
    canopy_rh_pct: float | None
    leaf_vpd_kpa: float | None
    camera_id: str | None
    camera_label: str | None
    note: str | None
    starred: bool
    exclude_from_timelapse: bool
    source: Literal["camera", "upload"]

    def to_journal_media(self) -> JournalMedia:
        return JournalMedia(
            file_path=self.file_path,
            captured_at=self.captured_at,
            source=self.source,
            camera_id=self.camera_id,
            camera_label=self.camera_label,
            slot_key=self.slot_key,
            exclude_from_timelapse=self.exclude_from_timelapse,
        )


_PLAN_PHASE_KEYS: Final[frozenset[str]] = frozenset(phase.value for phase in PLAN_PHASES)
_UPLOAD_SLOT_KEYS: Final[frozenset[str]] = frozenset({"ai_upload", "journal_upload"})
_JOURNAL_OWNED_LEGACY_SLOT_KEYS: Final[frozenset[str]] = frozenset(
    {"journal", "journal_upload", "ai_upload"}
)


def _opt_bounded_str(val: object, max_len: int | None) -> str | None:
    """Return a stripped non-empty string bounded to ``max_len`` characters, or ``None``."""
    text = opt_str(val)
    if text is None or max_len is None:
        return text
    return text[:max_len].rstrip()


def _resolve_media_source(
    raw_source: str | None,
    slot_key: str | None,
) -> Literal["camera", "upload"]:
    """Resolve media provenance, inferring ``upload`` for legacy upload slot keys."""
    if raw_source == "upload" or (raw_source is None and slot_key in _UPLOAD_SLOT_KEYS):
        return "upload"
    return "camera"


def _deterministic_migrated_id(prefix: str, key: str) -> str:
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:8]
    return f"{prefix}-{digest}"


def migrate_legacy_journal_text_body(
    raw_text: object,
    raw_body: object,
) -> tuple[str | None, str]:
    """Losslessly convert legacy ``(text, body)`` fields into ``(title, content)``."""
    clean_text = normalize_journal_content(raw_text)
    clean_body = normalize_journal_content(raw_body)
    if clean_text and clean_body:
        if (
            "\n" not in clean_text
            and "\r" not in clean_text
            and len(clean_text) <= MAX_JOURNAL_TITLE_LENGTH
        ):
            return normalize_journal_title(clean_text), clean_body
        combined = f"{clean_text}\n\n{clean_body}"[:MAX_JOURNAL_CONTENT_LENGTH].rstrip()
        return None, combined
    if clean_text:
        return None, clean_text
    if clean_body:
        return None, clean_body
    return None, ""


def needs_v1_2_journal_migration(raw: Mapping[str, Any]) -> bool:
    """Return True when a persisted payload still carries legacy v1.1 snapshot lists."""
    if "current_run_snapshots" in raw:
        return True
    raw_history = raw.get("run_history")
    return isinstance(raw_history, list) and any(
        isinstance(item, Mapping) and "snapshots" in item for item in raw_history
    )


def _has_legacy_text_body_entry(raw_journal: object) -> bool:
    """Return True when any raw journal dict still carries legacy ``text``/``body`` without ``content``."""
    return isinstance(raw_journal, list) and any(
        isinstance(item, Mapping) and "content" not in item and ("text" in item or "body" in item)
        for item in raw_journal
    )


def needs_v1_5_journal_migration(raw: Mapping[str, Any]) -> bool:
    """Return True when persisted journal entries still use legacy v1.1–v1.4 ``text``/``body``."""
    if _has_legacy_text_body_entry(raw.get("current_run_journal")):
        return True
    raw_history = raw.get("run_history")
    return isinstance(raw_history, list) and any(
        isinstance(item, Mapping) and _has_legacy_text_body_entry(item.get("journal"))
        for item in raw_history
    )


def parse_phase_plan(raw: object) -> dict[str, int]:
    """Parse a mapping of planned phase durations in days."""
    if not isinstance(raw, dict):
        return {}
    plan: dict[str, int] = {}
    for key, val in raw.items():
        if (
            isinstance(key, str)
            and key in _PLAN_PHASE_KEYS
            and (num := optional_float(val)) is not None
            and 1.0 <= num <= 365.0
        ):
            plan[key] = int(num)
    return plan


def phase_record_to_dict(rec: PhaseRecord) -> dict[str, Any]:
    """Serialize a ``PhaseRecord``."""
    payload: dict[str, Any] = {
        "phase": rec.phase,
        "started_at": dt_to_iso(rec.started_at),
        "ended_at": dt_to_iso(rec.ended_at),
        "duration_days": rec.duration_days,
        "custom_recipe_name": rec.custom_recipe_name,
    }
    if is_finite_number(rec.energy_kwh) and rec.energy_kwh >= 0.0:
        payload["energy_kwh"] = round(rec.energy_kwh, 4)
    return payload


def phase_record_from_dict(raw: object) -> PhaseRecord | None:
    """Deserialize a ``PhaseRecord``."""
    if not isinstance(raw, dict):
        return None
    phase = opt_str(raw.get("phase"))
    started_at = iso_to_dt(raw.get("started_at"))
    if phase is None or started_at is None:
        return None
    return PhaseRecord(
        phase=phase,
        started_at=started_at,
        ended_at=iso_to_dt(raw.get("ended_at")),
        duration_days=optional_non_negative_int(raw.get("duration_days")),
        custom_recipe_name=opt_str(raw.get("custom_recipe_name")),
        energy_kwh=optional_non_negative_float(raw.get("energy_kwh")),
    )


def journal_media_to_dict(
    media: JournalMedia,
    *,
    always_include_source: bool = False,
) -> dict[str, Any]:
    """Serialize a ``JournalMedia`` attachment."""
    payload: dict[str, Any] = {
        "file_path": media.file_path,
        "captured_at": dt_to_iso(media.captured_at),
    }
    if always_include_source or media.source != "camera":
        payload["source"] = media.source
    if media.camera_id is not None:
        payload["camera_id"] = media.camera_id
    if media.camera_label is not None:
        payload["camera_label"] = media.camera_label
    if media.slot_key is not None:
        payload["slot_key"] = media.slot_key
    if media.exclude_from_timelapse:
        payload["exclude_from_timelapse"] = True
    return payload


def journal_media_from_dict(
    raw: object,
    *,
    fallback_captured_at: datetime | None = None,
) -> JournalMedia | None:
    """Deserialize a ``JournalMedia`` attachment."""
    if not isinstance(raw, dict):
        return None
    file_path = opt_str(raw.get("file_path"))
    captured_at = iso_to_dt(raw.get("captured_at"))
    if captured_at is None and fallback_captured_at is not None:
        captured_at = ensure_utc(fallback_captured_at)
    if file_path is None or captured_at is None:
        return None
    slot_key = opt_str(raw.get("slot_key"))
    return JournalMedia(
        file_path=file_path,
        captured_at=captured_at,
        source=_resolve_media_source(opt_str(raw.get("source")), slot_key),
        camera_id=opt_str(raw.get("camera_id")),
        camera_label=_opt_bounded_str(raw.get("camera_label"), MAX_CAMERA_LABEL_LENGTH),
        slot_key=slot_key,
        exclude_from_timelapse=raw.get("exclude_from_timelapse") is True,
    )


def _legacy_snapshot_from_dict(raw: object) -> _LegacySnapshot | None:
    if not isinstance(raw, dict):
        return None
    captured_at = iso_to_dt(raw.get("captured_at"))
    file_path = opt_str(raw.get("file_path"))
    phase = opt_str(raw.get("phase"))
    if captured_at is None or file_path is None or phase is None:
        return None
    slot_key = opt_str(raw.get("slot_key"))
    return _LegacySnapshot(
        captured_at=captured_at,
        file_path=file_path,
        run_day=max(1, non_negative_int(raw.get("run_day"))),
        phase=phase,
        phase_day=max(1, non_negative_int(raw.get("phase_day"))),
        slot_key=slot_key,
        canopy_temp_c=optional_float(raw.get("canopy_temp_c")),
        canopy_rh_pct=optional_float(raw.get("canopy_rh_pct")),
        leaf_vpd_kpa=optional_float(raw.get("leaf_vpd_kpa")),
        camera_id=opt_str(raw.get("camera_id")),
        camera_label=_opt_bounded_str(raw.get("camera_label"), MAX_CAMERA_LABEL_LENGTH),
        note=_opt_bounded_str(raw.get("note"), MAX_JOURNAL_TEXT_LENGTH),
        starred=raw.get("starred") is True,
        exclude_from_timelapse=raw.get("exclude_from_timelapse") is True,
        source=_resolve_media_source(opt_str(raw.get("source")), slot_key),
    )


def ai_metadata_to_dict(meta: AiJournalMetadata) -> dict[str, Any]:
    """Serialize ``AiJournalMetadata``."""
    payload: dict[str, Any] = {
        "source": "ai",
        "camera_attached": bool(meta.camera_attached),
        "user_photos_attached": max(0, int(meta.user_photos_attached)),
        "turn_count": max(1, int(meta.turn_count)),
    }
    if meta.ai_task_entity is not None:
        payload["ai_task_entity"] = meta.ai_task_entity
    if meta.language is not None:
        payload["language"] = meta.language
    if meta.focus is not None:
        payload["focus"] = meta.focus
    if meta.included_sections:
        payload["included_sections"] = list(meta.included_sections)
    return payload


def ai_metadata_from_dict(
    raw: object,
    *,
    allowed_sections: frozenset[str] | None = None,
    max_task_entity_length: int | None = None,
    max_language_length: int | None = None,
    max_user_photos: int | None = None,
    max_turns: int | None = None,
) -> AiJournalMetadata | None:
    """Deserialize ``AiJournalMetadata`` with optional strict service bounds."""
    if not isinstance(raw, Mapping):
        return None
    raw_sections = raw.get("included_sections")
    sections: tuple[str, ...] = (
        tuple(
            dict.fromkeys(
                sec
                for item in raw_sections
                if (sec := opt_str(item)) is not None
                and (allowed_sections is None or sec in allowed_sections)
            )
        )
        if isinstance(raw_sections, (list, tuple))
        else ()
    )
    user_photos = non_negative_int(raw.get("user_photos_attached"))
    if max_user_photos is not None:
        user_photos = min(max_user_photos, user_photos)
    turns = max(1, non_negative_int(raw.get("turn_count")))
    if max_turns is not None:
        turns = min(max_turns, turns)
    return AiJournalMetadata(
        source="ai",
        ai_task_entity=_opt_bounded_str(raw.get("ai_task_entity"), max_task_entity_length),
        language=_opt_bounded_str(raw.get("language"), max_language_length),
        focus=_opt_bounded_str(raw.get("focus"), MAX_JOURNAL_TEXT_LENGTH),
        included_sections=sections,
        camera_attached=raw.get("camera_attached") is True,
        user_photos_attached=user_photos,
        turn_count=turns,
    )


def trichome_reading_to_dict(reading: TrichomeReading) -> dict[str, int]:
    """Serialize a ``TrichomeReading``."""
    return {
        "clear_pct": max(0, min(100, int(reading.clear_pct))),
        "cloudy_pct": max(0, min(100, int(reading.cloudy_pct))),
        "amber_pct": max(0, min(100, int(reading.amber_pct))),
    }


def parse_trichome_values(
    clear_pct: object,
    cloudy_pct: object,
    amber_pct: object,
    *,
    require_exact_int: bool = False,
) -> TrichomeReading | None:
    """Validate three trichome percentages (0..100 summing to 100)."""
    vals: list[int] = []
    for raw_v in (clear_pct, cloudy_pct, amber_pct):
        num = optional_float(raw_v)
        if num is None or num < 0.0 or num > 100.0 or (require_exact_int and not num.is_integer()):
            return None
        vals.append(int(round(num)))
    if sum(vals) != 100:
        return None
    return TrichomeReading(clear_pct=vals[0], cloudy_pct=vals[1], amber_pct=vals[2])


def trichome_reading_from_dict(raw: object) -> TrichomeReading | None:
    """Deserialize a ``TrichomeReading``, requiring percentages to sum to 100."""
    if not isinstance(raw, dict):
        return None
    return parse_trichome_values(
        raw.get("clear_pct"),
        raw.get("cloudy_pct"),
        raw.get("amber_pct"),
    )


def journal_entry_to_dict(entry: RunJournalEntry) -> dict[str, Any]:
    """Serialize a unified ``RunJournalEntry``."""
    payload: dict[str, Any] = {
        "entry_id": entry.entry_id,
        "timestamp_utc": dt_to_iso(entry.timestamp_utc),
        "run_day": max(1, int(entry.run_day)),
        "phase": entry.phase,
        "phase_day": max(1, int(entry.phase_day)),
        "tags": list(entry.tags),
        "content": entry.content,
        "canopy_temp_c": finite_optional_round(entry.canopy_temp_c, 2),
        "canopy_rh_pct": finite_optional_round(entry.canopy_rh_pct, 1),
        "leaf_vpd_kpa": finite_optional_round(entry.leaf_vpd_kpa, 2),
    }
    if entry.title is not None:
        payload["title"] = entry.title
    if entry.starred:
        payload["starred"] = True
    if entry.media:
        payload["media"] = [journal_media_to_dict(m) for m in entry.media]
    if entry.ai_metadata is not None:
        payload["ai_metadata"] = ai_metadata_to_dict(entry.ai_metadata)
    if entry.trichome_reading is not None:
        payload["trichome_reading"] = trichome_reading_to_dict(entry.trichome_reading)
    if entry.burped_container_ids:
        payload["burped_container_ids"] = list(entry.burped_container_ids)
    if entry.cuttings_count is not None:
        payload["cuttings_count"] = entry.cuttings_count
    return payload


def _parse_entry_tags(raw: Mapping[str, Any]) -> tuple[str, ...]:
    if "tags" in raw:
        raw_tags = raw.get("tags")
        if isinstance(raw_tags, list):
            return normalize_journal_tags([item for item in raw_tags if isinstance(item, str)])
        if isinstance(raw_tags, str):
            return normalize_journal_tags(raw_tags)
        return ()
    # Legacy v1.1 payloads carried a single `category` field.
    return normalize_journal_tags(opt_str(raw.get("category")))


def _is_journal_owned_legacy_snapshot(legacy: _LegacySnapshot) -> bool:
    """Return True when a v1.1 snapshot was captured solely as a journal attachment."""
    return legacy.source == "upload" or legacy.slot_key in _JOURNAL_OWNED_LEGACY_SLOT_KEYS


def _absorb_legacy_snapshot(
    path: str,
    *,
    legacy_snaps: Mapping[str, _LegacySnapshot] | None,
    consumed_paths: set[str] | None,
) -> tuple[_LegacySnapshot | None, bool, str | None]:
    """Look up ``path`` in v1.1 snapshots and consume it if journal-owned.

    Independent scheduled/manual snapshots remain unconsumed so they keep their
    own timeline entry with original timestamp, phase, climate, and caption.
    """
    legacy = legacy_snaps.get(path) if legacy_snaps else None
    if legacy is None:
        if consumed_paths is not None:
            consumed_paths.add(path)
        return None, False, None
    if not _is_journal_owned_legacy_snapshot(legacy):
        return legacy, False, None
    already_consumed = consumed_paths is not None and path in consumed_paths
    if consumed_paths is not None:
        consumed_paths.add(path)
    if already_consumed:
        return legacy, False, None
    return legacy, legacy.starred, legacy.note


def _absorb_legacy_attachments(
    items: Iterable[tuple[str, JournalMedia | None]],
    *,
    entry_ts: datetime,
    legacy_snaps: Mapping[str, _LegacySnapshot] | None,
    consumed_paths: set[str] | None,
) -> tuple[tuple[JournalMedia, ...], bool, list[str]]:
    """Deduplicate, bound, and fold legacy v1.1 attachments into ``JournalMedia``."""
    media_items: list[JournalMedia] = []
    seen_paths: set[str] = set()
    inherited_starred = False
    inherited_notes: list[str] = []
    for path, explicit_media in items:
        if path in seen_paths:
            continue
        seen_paths.add(path)
        legacy, snap_starred, snap_note = _absorb_legacy_snapshot(
            path,
            legacy_snaps=legacy_snaps,
            consumed_paths=consumed_paths,
        )
        if explicit_media is not None:
            media_items.append(explicit_media)
        elif legacy is not None:
            media_items.append(legacy.to_journal_media())
        else:
            media_items.append(JournalMedia(file_path=path, captured_at=entry_ts))
        inherited_starred = inherited_starred or snap_starred
        if snap_note:
            inherited_notes.append(snap_note)
        if len(media_items) >= MAX_JOURNAL_SNAPSHOT_PATHS:
            break
    return tuple(media_items), inherited_starred, inherited_notes


def _parse_entry_media(
    raw: Mapping[str, Any],
    *,
    entry_ts: datetime,
    legacy_snaps: Mapping[str, _LegacySnapshot] | None,
    consumed_paths: set[str] | None,
) -> tuple[tuple[JournalMedia, ...], bool, list[str]]:
    raw_media = raw.get("media")
    if isinstance(raw_media, list):
        media_result = _absorb_legacy_attachments(
            (
                (parsed_m.file_path, parsed_m)
                for item in raw_media
                if (parsed_m := journal_media_from_dict(item, fallback_captured_at=entry_ts))
                is not None
            ),
            entry_ts=entry_ts,
            legacy_snaps=legacy_snaps,
            consumed_paths=consumed_paths,
        )
        if media_result[0]:
            return media_result
    raw_paths = raw.get("snapshot_paths")
    if raw_paths is None and isinstance(raw.get("snapshot_path"), str):
        raw_paths = [raw.get("snapshot_path")]
    if not isinstance(raw_paths, list):
        return (), False, []
    return _absorb_legacy_attachments(
        ((clean_p, None) for raw_p in raw_paths if (clean_p := opt_str(raw_p)) is not None),
        entry_ts=entry_ts,
        legacy_snaps=legacy_snaps,
        consumed_paths=consumed_paths,
    )


def journal_entry_from_dict(
    raw: object,
    *,
    fallback_idx: int,
    legacy_snaps: Mapping[str, _LegacySnapshot] | None = None,
    consumed_paths: set[str] | None = None,
) -> RunJournalEntry | None:
    """Deserialize a ``RunJournalEntry`` (v1.5 title/content or legacy v1.1–v1.4 format)."""
    if not isinstance(raw, dict):
        return None
    ts = iso_to_dt(raw.get("timestamp_utc"))
    phase = opt_str(raw.get("phase"))
    if ts is None or phase is None:
        return None
    tags = _parse_entry_tags(raw)
    if "content" in raw or "title" in raw:
        title = normalize_journal_title(raw.get("title"))
        content = normalize_journal_content(raw.get("content"))
        if "content" not in raw and ("text" in raw or "body" in raw):
            legacy_title, legacy_content = migrate_legacy_journal_text_body(
                raw.get("text"),
                raw.get("body"),
            )
            if title is None:
                title = legacy_title
                content = legacy_content
            elif legacy_title and legacy_content:
                content = f"{legacy_title}\n\n{legacy_content}"[
                    :MAX_JOURNAL_CONTENT_LENGTH
                ].rstrip()
            else:
                content = legacy_content or legacy_title or ""
    else:
        title, content = migrate_legacy_journal_text_body(raw.get("text"), raw.get("body"))
    ai_metadata = ai_metadata_from_dict(raw.get("ai_metadata"))
    trichome_reading = trichome_reading_from_dict(raw.get("trichome_reading"))
    cuttings_count = normalize_cuttings_count(raw.get("cuttings_count"))
    raw_cids = raw.get("burped_container_ids")
    burped_ids: tuple[str, ...] = (
        tuple(dict.fromkeys(cid for item in raw_cids if (cid := opt_str(item)) is not None))
        if isinstance(raw_cids, list)
        else ()
    )
    media, inherited_starred, inherited_notes = _parse_entry_media(
        raw,
        entry_ts=ts,
        legacy_snaps=legacy_snaps,
        consumed_paths=consumed_paths,
    )
    starred = (raw.get("starred") is True) or inherited_starred

    # Preserve distinct legacy snapshot captions when folding snapshots into their linked note.
    for snap_note in inherited_notes:
        if snap_note != title and snap_note not in content:
            merged_content = f"{content}\n\n{snap_note}" if content else snap_note
            content = merged_content[:MAX_JOURNAL_CONTENT_LENGTH].rstrip()

    has_content = bool(
        title
        or content
        or media
        or trichome_reading is not None
        or burped_ids
        or cuttings_count is not None
        or JOURNAL_TAG_PHASE_CHANGE in tags
    )
    if not has_content:
        return None

    entry_id = opt_str(raw.get("entry_id")) or f"j-{int(ts.timestamp())}-{fallback_idx}"
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=ts,
        run_day=max(1, non_negative_int(raw.get("run_day"))),
        phase=phase,
        phase_day=max(1, non_negative_int(raw.get("phase_day"))),
        tags=tags,
        title=title,
        content=content,
        starred=starred,
        media=media,
        ai_metadata=ai_metadata,
        trichome_reading=trichome_reading,
        canopy_temp_c=optional_float(raw.get("canopy_temp_c")),
        canopy_rh_pct=optional_float(raw.get("canopy_rh_pct")),
        leaf_vpd_kpa=optional_float(raw.get("leaf_vpd_kpa")),
        burped_container_ids=burped_ids,
        cuttings_count=cuttings_count,
    )


def _parse_legacy_snapshots(raw_legacy_snapshots: object) -> dict[str, _LegacySnapshot]:
    """Parse deduplicated v1.1 snapshots in insertion order keyed by ``file_path``."""
    legacy_by_path: dict[str, _LegacySnapshot] = {}
    if not isinstance(raw_legacy_snapshots, list):
        return legacy_by_path
    for item in raw_legacy_snapshots:
        snap = _legacy_snapshot_from_dict(item)
        if snap is not None and snap.file_path not in legacy_by_path:
            legacy_by_path[snap.file_path] = snap
    return legacy_by_path


def _append_migrated_v1_1_entries(
    entries: list[RunJournalEntry],
    *,
    legacy_by_path: Mapping[str, _LegacySnapshot],
    consumed_paths: set[str],
    phases: Sequence[PhaseRecord],
    run_started_at: datetime | None,
) -> None:
    """Fold unconsumed v1.1 snapshots and phase rows into ``entries`` without overwriting edits."""
    existing_ids = {item.entry_id for item in entries}

    # Fold standalone v1.1 snapshots into full editable/deletable journal entries.
    for path, snap in legacy_by_path.items():
        if path in consumed_paths:
            continue
        snap_id = _deterministic_migrated_id("snap", path)
        if snap_id in existing_ids:
            continue
        existing_ids.add(snap_id)
        entries.append(
            RunJournalEntry(
                entry_id=snap_id,
                timestamp_utc=snap.captured_at,
                run_day=snap.run_day,
                phase=snap.phase,
                phase_day=snap.phase_day,
                tags=(JOURNAL_TAG_SNAPSHOT,),
                content=snap.note or "",
                starred=snap.starred,
                media=(snap.to_journal_media(),),
                canopy_temp_c=snap.canopy_temp_c,
                canopy_rh_pct=snap.canopy_rh_pct,
                leaf_vpd_kpa=snap.leaf_vpd_kpa,
            )
        )

    # One-time migration of legacy v1.1 phase_history rows into editable phase_change entries.
    if not phases:
        return
    anchor = run_started_at or phases[0].started_at
    for ph in phases:
        ph_id = _deterministic_migrated_id("ph", f"{ph.phase}:{ph.started_at.isoformat()}")
        if ph_id in existing_ids:
            continue
        existing_ids.add(ph_id)
        entries.append(
            RunJournalEntry(
                entry_id=ph_id,
                timestamp_utc=ph.started_at,
                run_day=days_since(anchor, ph.started_at),
                phase=ph.phase,
                phase_day=1,
                tags=(JOURNAL_TAG_PHASE_CHANGE,),
                content=ph.custom_recipe_name or "",
            )
        )


def _deserialize_and_migrate_run_journal(
    *,
    raw_journal: object,
    raw_legacy_snapshots: object,
    has_legacy_snapshots_key: bool,
    phases: Sequence[PhaseRecord],
    run_started_at: datetime | None,
) -> list[RunJournalEntry]:
    """Deserialize journal entries and losslessly fold v1.1 snapshots and phase rows."""
    legacy_by_path = (
        _parse_legacy_snapshots(raw_legacy_snapshots) if has_legacy_snapshots_key else {}
    )
    consumed_paths: set[str] | None = set() if has_legacy_snapshots_key else None
    entries: list[RunJournalEntry] = []
    if isinstance(raw_journal, list):
        for idx, item in enumerate(raw_journal, start=1):
            parsed = journal_entry_from_dict(
                item,
                fallback_idx=idx,
                legacy_snaps=legacy_by_path or None,
                consumed_paths=consumed_paths,
            )
            if parsed is not None:
                entries.append(parsed)

    if consumed_paths is None:
        return bound_run_journal(entries)

    _append_migrated_v1_1_entries(
        entries,
        legacy_by_path=legacy_by_path,
        consumed_paths=consumed_paths,
        phases=phases,
        run_started_at=run_started_at,
    )
    migrated_user_count = sum(
        1
        for entry in entries
        if not entry.is_bare_scheduled_snapshot()
        and JOURNAL_TAG_PHASE_CHANGE not in entry.tags
        and not is_migrated_legacy_snapshot(entry)
    )
    migrated_phase_count = sum(1 for entry in entries if JOURNAL_TAG_PHASE_CHANGE in entry.tags)
    return bound_run_journal(
        entries,
        max_user_entries=max(MAX_JOURNAL_ENTRIES_PER_RUN, migrated_user_count),
        max_phase_entries=max(MAX_PHASE_CHANGE_ENTRIES_PER_RUN, migrated_phase_count),
    )


def run_metadata_to_dict(meta: RunMetadata) -> dict[str, Any]:
    """Serialize ``RunMetadata``."""
    dry_yield = (
        round(meta.dry_yield_grams, 2)
        if is_finite_number(meta.dry_yield_grams) and meta.dry_yield_grams > 0.0
        else None
    )
    payload: dict[str, Any] = {
        "run_name": meta.run_name,
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "genetics_type": meta.genetics_type,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": dry_yield,
        "expected_harvest_day": meta.expected_harvest_day,
        "harvest_slot_preference": harvest_slot_pref(meta.harvest_slot_preference),
    }
    # Omit default standard run_type and unset mother lineage to keep persisted payloads compact.
    normalized_run_type = normalize_run_type(meta.run_type)
    if normalized_run_type is not RunType.STANDARD:
        payload["run_type"] = normalized_run_type.value
    if (
        mother_entry_id := _opt_bounded_str(meta.source_mother_entry_id, MAX_LINEAGE_TEXT_LENGTH)
    ) is not None:
        payload["source_mother_entry_id"] = mother_entry_id
    if (
        mother_run_id := _opt_bounded_str(meta.source_mother_run_id, MAX_LINEAGE_TEXT_LENGTH)
    ) is not None:
        payload["source_mother_run_id"] = mother_run_id
    if (
        mother_label := _opt_bounded_str(meta.source_mother_label, MAX_LINEAGE_TEXT_LENGTH)
    ) is not None:
        payload["source_mother_label"] = mother_label
    return payload


def run_metadata_from_dict(raw: object) -> RunMetadata:
    """Deserialize ``RunMetadata``."""
    if not isinstance(raw, dict):
        return RunMetadata()
    return RunMetadata(
        run_name=opt_str(raw.get("run_name")),
        cultivar=opt_str(raw.get("cultivar")),
        breeder=opt_str(raw.get("breeder")),
        genetics_type=opt_str(raw.get("genetics_type")),
        plant_count=optional_positive_int(raw.get("plant_count")),
        substrate_note=opt_str(raw.get("substrate_note")),
        dry_yield_grams=optional_positive_float(raw.get("dry_yield_grams")),
        expected_harvest_day=optional_harvest_day(raw.get("expected_harvest_day")),
        harvest_slot_preference=harvest_slot_pref(raw.get("harvest_slot_preference")),
        run_type=normalize_run_type(raw.get("run_type")).value,
        source_mother_entry_id=_opt_bounded_str(
            raw.get("source_mother_entry_id"), MAX_LINEAGE_TEXT_LENGTH
        ),
        source_mother_run_id=_opt_bounded_str(
            raw.get("source_mother_run_id"), MAX_LINEAGE_TEXT_LENGTH
        ),
        source_mother_label=_opt_bounded_str(
            raw.get("source_mother_label"), MAX_LINEAGE_TEXT_LENGTH
        ),
    )


def _parse_phase_history(raw: object) -> list[PhaseRecord]:
    if not isinstance(raw, list):
        return []
    return [rec for item in raw if (rec := phase_record_from_dict(item)) is not None]


def _parse_timelapse_paths(raw: object) -> tuple[tuple[str, str], ...]:
    if not isinstance(raw, dict):
        return ()
    cleaned: dict[str, str] = {}
    for raw_k, raw_v in raw.items():
        if (k_clean := opt_str(raw_k)) is not None and (v_clean := opt_str(raw_v)) is not None:
            cleaned[k_clean] = v_clean
    return tuple(sorted(cleaned.items()))


def run_summary_to_dict(summary: LastRunSummary) -> dict[str, Any]:
    """Serialize an archived ``LastRunSummary`` into a fresh JSON-compatible dictionary."""
    role_energy = {
        role: round(kwh, 4)
        for role, kwh in summary.role_energy_kwh
        if role and is_finite_number(kwh) and kwh > 0.0
    }
    timelapse_paths = {
        cam_id: rel_path for cam_id, rel_path in summary.timelapse_paths if cam_id and rel_path
    }
    return {
        "run_id": summary.run_id,
        "run_number": max(1, int(summary.run_number)),
        "metadata": run_metadata_to_dict(summary.metadata),
        "started_at": dt_to_iso(summary.started_at),
        "finished_at": dt_to_iso(summary.finished_at),
        "total_days": max(0, int(summary.total_days)),
        "flower_days": max(0, int(summary.flower_days)),
        "total_energy_kwh": max(0.0, finite_round(summary.total_energy_kwh, 4)),
        "electricity_price_per_kwh": finite_optional_round(summary.electricity_price_per_kwh, 4),
        "estimated_cost": finite_optional_round(summary.estimated_cost, 2),
        "currency": summary.currency,
        "average_stability_score": finite_optional_round(summary.average_stability_score, 2),
        "phase_history": [phase_record_to_dict(rec) for rec in summary.phase_history],
        **({"role_energy_kwh": role_energy} if role_energy else {}),
        "drying_days": summary.drying_days,
        "drying_energy_kwh": finite_optional_round(summary.drying_energy_kwh, 4),
        "drying_finished_at": dt_to_iso(summary.drying_finished_at),
        "notes": summary.notes,
        "export_path": summary.export_path,
        **({"timelapse_paths": timelapse_paths} if timelapse_paths else {}),
        "journal": [journal_entry_to_dict(item) for item in sort_dedup_journal(summary.journal)],
    }


def run_summary_from_dict(raw: object, *, fallback_number: int) -> LastRunSummary | None:
    """Deserialize an archived ``LastRunSummary`` (migrating legacy v1.1 snapshots if present)."""
    if not isinstance(raw, dict):
        return None
    finished_at = iso_to_dt(raw.get("finished_at"))
    if finished_at is None:
        return None
    raw_num = optional_positive_int(raw.get("run_number"))
    run_number = raw_num if raw_num is not None else max(1, fallback_number)
    run_id = opt_str(raw.get("run_id")) or f"run-{run_number:03d}"
    started_at = iso_to_dt(raw.get("started_at"))
    phases = _parse_phase_history(raw.get("phase_history"))
    raw_stability = optional_float(raw.get("average_stability_score"))
    avg_stability = min(100.0, max(0.0, raw_stability)) if raw_stability is not None else None
    journal_entries = _deserialize_and_migrate_run_journal(
        raw_journal=raw.get("journal"),
        raw_legacy_snapshots=raw.get("snapshots"),
        has_legacy_snapshots_key="snapshots" in raw,
        phases=phases,
        run_started_at=started_at,
    )
    return LastRunSummary(
        finished_at=finished_at,
        total_days=non_negative_int(raw.get("total_days")),
        flower_days=non_negative_int(raw.get("flower_days")),
        total_energy_kwh=non_negative_float(raw.get("total_energy_kwh")),
        average_stability_score=avg_stability,
        run_id=run_id,
        run_number=run_number,
        metadata=run_metadata_from_dict(raw.get("metadata")),
        started_at=started_at,
        electricity_price_per_kwh=optional_non_negative_float(raw.get("electricity_price_per_kwh")),
        estimated_cost=optional_non_negative_float(raw.get("estimated_cost")),
        currency=opt_str(raw.get("currency")),
        phase_history=tuple(phases),
        role_energy_kwh=parse_role_energy_pairs(raw.get("role_energy_kwh")),
        drying_days=optional_non_negative_int(raw.get("drying_days")),
        drying_energy_kwh=optional_non_negative_float(raw.get("drying_energy_kwh")),
        drying_finished_at=iso_to_dt(raw.get("drying_finished_at")),
        notes=opt_str(raw.get("notes")),
        export_path=opt_str(raw.get("export_path")),
        timelapse_paths=_parse_timelapse_paths(raw.get("timelapse_paths")),
        journal=tuple(journal_entries),
    )


def parse_run_collections(
    raw: Mapping[str, Any],
    *,
    run_started_at: datetime | None = None,
) -> tuple[
    list[LastRunSummary],
    list[PhaseRecord],
    list[RunJournalEntry],
]:
    """Deserialize run history, phase history, and unified journal entries."""
    run_history: list[LastRunSummary] = []
    raw_history = raw.get("run_history")
    if isinstance(raw_history, list):
        for idx, item in enumerate(raw_history, start=1):
            if (parsed := run_summary_from_dict(item, fallback_number=idx)) is not None:
                run_history.append(parsed)
        if len(run_history) > MAX_RUN_HISTORY:
            run_history = run_history[-MAX_RUN_HISTORY:]

    phase_history = _parse_phase_history(raw.get("current_run_phase_history"))
    current_journal = _deserialize_and_migrate_run_journal(
        raw_journal=raw.get("current_run_journal"),
        raw_legacy_snapshots=raw.get("current_run_snapshots"),
        has_legacy_snapshots_key="current_run_snapshots" in raw,
        phases=phase_history,
        run_started_at=run_started_at,
    )

    return run_history, phase_history, current_journal


def parse_run_counter(raw_counter: object, run_history: Sequence[LastRunSummary]) -> int:
    """Deserialize the monotonic run counter, falling back above archived runs."""
    if (num := optional_float(raw_counter)) is not None:
        return max(1, int(num))
    return max(1, max((r.run_number for r in run_history), default=0) + 1)
