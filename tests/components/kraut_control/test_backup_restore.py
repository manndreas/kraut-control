"""End-to-end Home Assistant backup, restore, and missing-media resilience tests."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import shutil
import tarfile
import zipfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Literal, cast
from unittest.mock import AsyncMock, patch

import pytest
from aiohttp import web
from homeassistant import backup_restore
from homeassistant.components.backup.manager import BackupManager, CoreBackupReaderWriter
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import __version__ as HA_VERSION
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from custom_components.kraut_control import backup as kc_backup
from custom_components.kraut_control.const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_TENT_CAMERAS,
    DOMAIN,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
)
from custom_components.kraut_control.diagnostics import async_get_config_entry_diagnostics
from custom_components.kraut_control.engine import EnergyCounters, GrowthPhase, PersistentCounters
from custom_components.kraut_control.frontend.snapshots_view import KrautControlSnapshotView
from custom_components.kraut_control.frontend.widgets.camera import (
    build_camera_overview_response,
)
from custom_components.kraut_control.frontend.widgets.journal import build_journal_response
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)
from custom_components.kraut_control.persistence import (
    JournalMedia,
    KrautControlStore,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    TrichomeReading,
)
from custom_components.kraut_control.runs.snapshots import timelapse_rel_path_for_run

from ._helpers import (
    CaptureStreamRequest,
    invoke_zip_view,
    make_growbox_entry,
    make_jpeg_bytes,
)

_GIF_BYTES = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;"
_NOW = datetime(2026, 8, 10, 12, 0, tzinfo=UTC)


@pytest.fixture
def hass_storage() -> dict[str, Any]:
    """Use real on-disk ``.storage/`` files so HA Core backup & restore exercise real storage."""
    return {}


def _seed_sensors(hass: HomeAssistant) -> None:
    hass.states.async_set(
        "sensor.t1",
        "24.5",
        {"device_class": "temperature", "unit_of_measurement": "°C"},
    )
    hass.states.async_set(
        "sensor.h1",
        "55.0",
        {"device_class": "humidity", "unit_of_measurement": "%"},
    )
    hass.states.async_set("camera.tent_cam", "idle", {"friendly_name": "Tent Cam"})


def _write_export_file(config_dir: Path, rel_path: str, data: bytes) -> Path:
    target = config_dir / EXPORT_DIR_NAME / rel_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return target


def _read_json_file(path: Path) -> dict[str, Any]:
    return cast(dict[str, Any], json.loads(path.read_text(encoding="utf-8")))


def _wipe_directory(directory: Path) -> None:
    for child in list(directory.iterdir()):
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()
    assert list(directory.iterdir()) == []


def _build_rich_state(growbox_name: str) -> tuple[StoredGrowboxState, dict[str, str]]:
    """Build a realistic multi-run state with active run-002 and archived run-001."""
    archived_jpg = f"{SNAPSHOTS_SUBDIR_NAME}/backup_tent/run_001/arch_01.jpg"
    archived_jpg_2 = f"{SNAPSHOTS_SUBDIR_NAME}/backup_tent/run_001/arch_02.jpg"
    archived_tl = timelapse_rel_path_for_run(
        growbox_name, "run-001", camera_id="camera.tent_cam", is_primary=True
    )
    active_cam_jpg = f"{SNAPSHOTS_SUBDIR_NAME}/backup_tent/run_002/cam_01.jpg"
    active_cam_jpg_2 = f"{SNAPSHOTS_SUBDIR_NAME}/backup_tent/run_002/cam_02.jpg"
    active_upload_jpg = f"{SNAPSHOTS_SUBDIR_NAME}/backup_tent/run_002/upload_01.jpg"

    archived_run = LastRunSummary(
        finished_at=_NOW - timedelta(days=5),
        started_at=_NOW - timedelta(days=75),
        total_days=70,
        flower_days=45,
        total_energy_kwh=142.5,
        average_stability_score=91.2,
        run_id="run-001",
        run_number=1,
        metadata=RunMetadata(
            run_name="Spring Harvest",
            cultivar="Northern Lights",
            breeder="Sensi",
            plant_count=2,
            dry_yield_grams=165.0,
        ),
        phase_history=(
            PhaseRecord(
                phase=GrowthPhase.EARLY_FLOWER.value,
                started_at=_NOW - timedelta(days=50),
                ended_at=_NOW - timedelta(days=5),
                duration_days=45,
            ),
        ),
        notes="Smooth harvest",
        timelapse_paths=(("camera.tent_cam", archived_tl),),
        journal=(
            RunJournalEntry(
                entry_id="je-arch-1",
                timestamp_utc=_NOW - timedelta(days=10),
                run_day=65,
                phase=GrowthPhase.LATE_FLOWER.value,
                phase_day=40,
                tags=("trichome_check", "snapshot"),
                content="Archived trichome photo",
                trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=75, amber_pct=15),
                media=(
                    JournalMedia(
                        file_path=archived_jpg,
                        captured_at=_NOW - timedelta(days=10),
                        source="camera",
                        camera_id="camera.tent_cam",
                    ),
                ),
            ),
            RunJournalEntry(
                entry_id="je-arch-2",
                timestamp_utc=_NOW - timedelta(days=7),
                run_day=68,
                phase=GrowthPhase.LATE_FLOWER.value,
                phase_day=43,
                tags=("snapshot",),
                content="Archived pre-harvest photo",
                media=(
                    JournalMedia(
                        file_path=archived_jpg_2,
                        captured_at=_NOW - timedelta(days=7),
                        source="camera",
                        camera_id="camera.tent_cam",
                    ),
                ),
            ),
        ),
    )

    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        run_counter=2,
        counters=PersistentCounters(
            run_started_at=_NOW - timedelta(days=12),
            phase_started_at=_NOW - timedelta(days=4),
            accumulated_dli_mol_m2_d=32.4,
            carbon_filter_wear_hours=123.5,
            energy=EnergyCounters(energy_kwh_current_run=18.75),
        ),
        current_run_metadata=RunMetadata(
            run_name="Summer Run",
            cultivar="Blue Dream",
            plant_count=3,
        ),
        current_run_phase_history=[
            PhaseRecord(
                phase=GrowthPhase.EARLY_FLOWER.value,
                started_at=_NOW - timedelta(days=4),
            )
        ],
        current_run_journal=[
            RunJournalEntry(
                entry_id="je-act-note",
                timestamp_utc=_NOW - timedelta(days=2),
                run_day=10,
                phase=GrowthPhase.EARLY_FLOWER.value,
                phase_day=2,
                tags=("note", "trichome_check"),
                title="Early flower check-in",
                content="Canopy looks even; trichomes starting to frost.",
                trichome_reading=TrichomeReading(clear_pct=85, cloudy_pct=15, amber_pct=0),
                canopy_temp_c=24.4,
                canopy_rh_pct=53.0,
                leaf_vpd_kpa=1.18,
            ),
            RunJournalEntry(
                entry_id="je-act-cam",
                timestamp_utc=_NOW - timedelta(days=1),
                run_day=11,
                phase=GrowthPhase.EARLY_FLOWER.value,
                phase_day=3,
                tags=("snapshot",),
                content="Canopy snapshot 1",
                media=(
                    JournalMedia(
                        file_path=active_cam_jpg,
                        captured_at=_NOW - timedelta(days=1),
                        source="camera",
                        camera_id="camera.tent_cam",
                    ),
                ),
            ),
            RunJournalEntry(
                entry_id="je-act-cam2",
                timestamp_utc=_NOW - timedelta(hours=6),
                run_day=12,
                phase=GrowthPhase.EARLY_FLOWER.value,
                phase_day=4,
                tags=("snapshot",),
                content="Canopy snapshot 2",
                media=(
                    JournalMedia(
                        file_path=active_cam_jpg_2,
                        captured_at=_NOW - timedelta(hours=6),
                        source="camera",
                        camera_id="camera.tent_cam",
                    ),
                ),
            ),
            RunJournalEntry(
                entry_id="je-act-upload",
                timestamp_utc=_NOW - timedelta(hours=2),
                run_day=12,
                phase=GrowthPhase.EARLY_FLOWER.value,
                phase_day=4,
                tags=("milestone",),
                content="Close-up upload",
                media=(
                    JournalMedia(
                        file_path=active_upload_jpg,
                        captured_at=_NOW - timedelta(hours=2),
                        source="upload",
                    ),
                ),
            ),
        ],
        run_history=[archived_run],
    )
    paths = {
        "archived_jpg": archived_jpg,
        "archived_jpg_2": archived_jpg_2,
        "archived_tl": archived_tl,
        "active_cam_jpg": active_cam_jpg,
        "active_cam_jpg_2": active_cam_jpg_2,
        "active_upload_jpg": active_upload_jpg,
    }
    return state, paths


def _create_core_backup_archive(
    hass: HomeAssistant,
    *,
    slug: str,
    include_database: bool,
    output_dir: Path,
) -> Path:
    """Create a real HA Core backup tar archive using ``CoreBackupReaderWriter``."""
    reader_writer = CoreBackupReaderWriter(hass)
    backup_data: dict[str, Any] = {
        "slug": slug,
        "name": f"Test backup {slug}",
        "date": dt_util.utcnow().isoformat(),
        "type": "full" if include_database else "partial",
        "protected": False,
        "compressed": True,
        "homeassistant": {
            "version": HA_VERSION,
            "exclude_database": not include_database,
        },
        "extra": {},
    }
    tar_path = output_dir / f"{slug}.tar"
    created_path, size = reader_writer._mkdir_and_generate_backup_contents(
        backup_data=backup_data,
        database_included=include_database,
        password=None,
        tar_file_path=tar_path,
    )
    assert size > 0
    return created_path


def _inspect_inner_tar_members(tar_path: Path) -> set[str]:
    """Return normalized member names inside ``homeassistant.tar.gz`` of a Core backup."""
    with tarfile.open(tar_path, "r:") as outer:
        inner_member = next(
            m for m in outer.getmembers() if m.name.endswith("homeassistant.tar.gz")
        )
        inner_fh = outer.extractfile(inner_member)
        assert inner_fh is not None
        with tarfile.open(fileobj=inner_fh, mode="r:gz") as inner:
            return {m.name.lstrip("./") for m in inner.getmembers()}


def _run_ha_restore(
    config_dir: Path,
    *,
    backup_tar: Path,
    restore_homeassistant: bool,
    restore_database: bool,
) -> bool:
    """Write HA's ``.HA_RESTORE`` instruction file and invoke real ``restore_backup()``."""
    instruction = {
        "path": str(backup_tar),
        "password": None,
        "remove_after_restore": False,
        "restore_database": restore_database,
        "restore_homeassistant": restore_homeassistant,
    }
    (config_dir / backup_restore.RESTORE_BACKUP_FILE).write_text(
        json.dumps(instruction),
        encoding="utf-8",
    )
    return backup_restore.restore_backup(str(config_dir))


async def test_backup_platform_discovery_flush_skips_and_error_isolation(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """HA BackupManager discovers our hook; pre_backup flushes delayed saves & isolates errors."""
    assert kc_backup.__all__ == ["async_post_backup", "async_pre_backup"]
    _seed_sensors(hass)

    entry = make_growbox_entry(entry_id="backup_hook_main", name="Backup Hook Tent")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # 1) Real HA BackupManager platform discovery registers kraut_control.backup.
    manager = BackupManager(hass, CoreBackupReaderWriter(hass))
    await manager.load_platforms()
    assert DOMAIN in manager.platforms
    discovered = manager.platforms[DOMAIN]
    assert discovered.async_pre_backup is kc_backup.async_pre_backup
    assert discovered.async_post_backup is kc_backup.async_post_backup

    # 2) Pending debounced async_delay_save mutation is flushed immediately by async_pre_backup.
    runtime_data = entry.runtime_data
    runtime_data.state.counters = PersistentCounters(
        run_started_at=_NOW - timedelta(days=5),
        phase_started_at=_NOW - timedelta(days=2),
        carbon_filter_wear_hours=42.25,
        energy=EnergyCounters(energy_kwh_current_run=42.25),
    )
    runtime_data.store.async_delay_save(runtime_data.state, delay=300.0)

    store_file = Path(hass.config.path(".storage", f"{DOMAIN}.{entry.entry_id}"))
    before_raw = _read_json_file(store_file)
    assert before_raw["data"]["counters"]["carbon_filter_wear_hours"] != 42.25

    await discovered.async_pre_backup(hass)
    after_raw = _read_json_file(store_file)
    assert after_raw["data"]["counters"]["carbon_filter_wear_hours"] == 42.25
    reloaded = await KrautControlStore(hass, entry.entry_id).async_load()
    assert reloaded.counters.energy.energy_kwh_current_run == 42.25

    # 3) async_post_backup runs cleanly and logs a debug line.
    with caplog.at_level(logging.DEBUG, logger=kc_backup.__name__):
        await discovered.async_post_backup(hass)
    assert "Completed Home Assistant backup hook" in caplog.text

    # 4) Skip entries without KrautControlRuntimeData, unloading entries, closed stores,
    #    and entries that become unloading/closed while awaiting tick_lock.
    entry_no_rt = make_growbox_entry(entry_id="backup_no_rt", name="No Runtime")
    entry_no_rt.add_to_hass(hass)
    entry_no_rt.mock_state(hass, ConfigEntryState.LOADED)

    entry_unloading = make_growbox_entry(entry_id="backup_unloading", name="Unloading")
    entry_unloading.add_to_hass(hass)
    entry_unloading.mock_state(hass, ConfigEntryState.LOADED)
    unloading_save = AsyncMock()
    entry_unloading.runtime_data = KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace(is_closed=False, async_save=unloading_save)),
        state=StoredGrowboxState(),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, SimpleNamespace(is_unloading=True, tick_lock=asyncio.Lock())),
    )

    entry_closed = make_growbox_entry(entry_id="backup_closed", name="Closed Store")
    entry_closed.add_to_hass(hass)
    entry_closed.mock_state(hass, ConfigEntryState.LOADED)
    closed_save = AsyncMock()
    entry_closed.runtime_data = KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace(is_closed=True, async_save=closed_save)),
        state=StoredGrowboxState(),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, SimpleNamespace(is_unloading=False, tick_lock=asyncio.Lock())),
    )

    # Entry that flips to unloading/closed while deterministically parked on tick_lock
    class _SignalingLock(asyncio.Lock):
        def __init__(self) -> None:
            super().__init__()
            self.waiting = asyncio.Event()

        async def acquire(self) -> Literal[True]:
            if self.locked():
                self.waiting.set()
            return await super().acquire()

    race_lock = _SignalingLock()
    race_coord = SimpleNamespace(is_unloading=False, tick_lock=race_lock)
    race_save = AsyncMock()
    race_store = SimpleNamespace(is_closed=False, async_save=race_save)
    entry_race = make_growbox_entry(entry_id="backup_race", name="Race Unload")
    entry_race.add_to_hass(hass)
    entry_race.mock_state(hass, ConfigEntryState.LOADED)
    entry_race.runtime_data = KrautControlRuntimeData(
        store=cast(Any, race_store),
        state=StoredGrowboxState(),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, race_coord),
    )

    await race_lock.acquire()
    pre_task = asyncio.create_task(kc_backup.async_pre_backup(hass))
    await race_lock.waiting.wait()
    race_coord.is_unloading = True
    race_lock.release()
    await pre_task
    assert unloading_save.await_count == 0
    assert closed_save.await_count == 0
    assert race_save.await_count == 0

    # Same in-lock guard for store.is_closed flipping while waiting on tick_lock
    race_coord.is_unloading = False
    race_lock.waiting.clear()
    await race_lock.acquire()
    pre_task_closed = asyncio.create_task(kc_backup.async_pre_backup(hass))
    await race_lock.waiting.wait()
    race_store.is_closed = True
    race_lock.release()
    await pre_task_closed
    assert race_save.await_count == 0

    # 5) Per-entry OSError, HomeAssistantError, and TimeoutError are caught & logged with warning
    #    without preventing healthy sibling entries from flushing.
    err_os = make_growbox_entry(entry_id="backup_err_os", name="Err OS")
    err_os.add_to_hass(hass)
    err_os.mock_state(hass, ConfigEntryState.LOADED)
    err_os.runtime_data = KrautControlRuntimeData(
        store=cast(
            Any,
            SimpleNamespace(
                is_closed=False, async_save=AsyncMock(side_effect=OSError("disk full"))
            ),
        ),
        state=StoredGrowboxState(),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, SimpleNamespace(is_unloading=False, tick_lock=asyncio.Lock())),
    )

    err_ha = make_growbox_entry(entry_id="backup_err_ha", name="Err HA")
    err_ha.add_to_hass(hass)
    err_ha.mock_state(hass, ConfigEntryState.LOADED)
    err_ha.runtime_data = KrautControlRuntimeData(
        store=cast(
            Any,
            SimpleNamespace(
                is_closed=False,
                async_save=AsyncMock(side_effect=HomeAssistantError("store locked")),
            ),
        ),
        state=StoredGrowboxState(),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, SimpleNamespace(is_unloading=False, tick_lock=asyncio.Lock())),
    )

    held_lock = asyncio.Lock()
    await held_lock.acquire()
    err_timeout = make_growbox_entry(entry_id="backup_err_timeout", name="Err Timeout")
    err_timeout.add_to_hass(hass)
    err_timeout.mock_state(hass, ConfigEntryState.LOADED)
    err_timeout.runtime_data = KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace(is_closed=False, async_save=AsyncMock())),
        state=StoredGrowboxState(),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, SimpleNamespace(is_unloading=False, tick_lock=held_lock)),
    )

    healthy_save = AsyncMock()
    entry_healthy = make_growbox_entry(entry_id="backup_healthy_after", name="Healthy Sibling")
    entry_healthy.add_to_hass(hass)
    entry_healthy.mock_state(hass, ConfigEntryState.LOADED)
    entry_healthy.runtime_data = KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace(is_closed=False, async_save=healthy_save)),
        state=StoredGrowboxState(),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, SimpleNamespace(is_unloading=False, tick_lock=asyncio.Lock())),
    )

    monkeypatch.setattr(kc_backup, "_BACKUP_LOCK_TIMEOUT_SECONDS", 0.02)
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger=kc_backup.__name__):
        await kc_backup.async_pre_backup(hass)
    held_lock.release()

    assert "backup_err_os" in caplog.text
    assert "backup_err_ha" in caplog.text
    assert "backup_err_timeout" in caplog.text
    assert healthy_save.await_count == 1

    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


async def test_full_and_partial_ha_backup_and_restore_roundtrip(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify full, partial (no-DB), and DB-only HA Core backup & restore roundtrips."""
    config_dir = Path(hass.config.config_dir)
    backup_out_dir = tmp_path / "external_backups"
    backup_out_dir.mkdir()

    _seed_sensors(hass)
    entry = make_growbox_entry(
        entry_id="backup_rt_entry",
        name="Backup Tent",
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam", "label": "Canopy"}],
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    entry.add_to_hass(hass)
    # Seed rich active run-002 + archived run-001 state & media files on disk BEFORE setup.
    rich_state, media_paths = _build_rich_state("Backup Tent")
    await KrautControlStore(hass, entry.entry_id).async_save(rich_state)
    jpeg_bytes = make_jpeg_bytes()
    _write_export_file(config_dir, media_paths["archived_jpg"], jpeg_bytes)
    _write_export_file(config_dir, media_paths["archived_jpg_2"], jpeg_bytes)
    _write_export_file(config_dir, media_paths["archived_tl"], _GIF_BYTES)
    _write_export_file(config_dir, media_paths["active_cam_jpg"], jpeg_bytes)
    _write_export_file(config_dir, media_paths["active_cam_jpg_2"], jpeg_bytes)
    _write_export_file(config_dir, media_paths["active_upload_jpg"], jpeg_bytes)

    # Plant synthetic Recorder DB + WAL files to distinguish full vs. partial backups.
    db_file = config_dir / "home-assistant_v2.db"
    db_wal_file = config_dir / "home-assistant_v2.db-wal"
    db_file.write_bytes(b"ORIGINAL_DB_V1")
    db_wal_file.write_bytes(b"ORIGINAL_WAL_V1")

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Mutate in-memory counters and schedule a debounced delayed save (not yet written to disk!).
    runtime = entry.runtime_data
    runtime.state.counters = PersistentCounters(
        run_started_at=_NOW - timedelta(days=12),
        phase_started_at=_NOW - timedelta(days=4),
        accumulated_dli_mol_m2_d=35.5,
        carbon_filter_wear_hours=128.25,
        energy=EnergyCounters(energy_kwh_current_run=24.5),
    )
    runtime.store.async_delay_save(runtime.state, delay=300.0)

    # Trigger HA pre-backup hook to flush pending delayed save before archiving.
    await kc_backup.async_pre_backup(hass)
    await kc_backup.async_post_backup(hass)

    # 1) Create FULL backup (include_database=True) & PARTIAL backup (include_database=False).
    full_tar = _create_core_backup_archive(
        hass, slug="full_backup", include_database=True, output_dir=backup_out_dir
    )
    partial_tar = _create_core_backup_archive(
        hass, slug="partial_backup", include_database=False, output_dir=backup_out_dir
    )

    full_members = _inspect_inner_tar_members(full_tar)
    partial_members = _inspect_inner_tar_members(partial_tar)

    expected_store_member = f"data/.storage/{DOMAIN}.{entry.entry_id}"
    assert expected_store_member in full_members
    assert expected_store_member in partial_members
    for rel in media_paths.values():
        member = f"data/{EXPORT_DIR_NAME}/{rel}"
        assert member in full_members
        assert member in partial_members
    assert "data/home-assistant_v2.db" in full_members
    assert "data/home-assistant_v2.db-wal" in full_members
    assert "data/home-assistant_v2.db" not in partial_members
    assert "data/home-assistant_v2.db-wal" not in partial_members

    # Unload entry and wipe config directory (simulating clean rebuild / SD card loss).
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    _wipe_directory(config_dir)

    # 2) Restore from PARTIAL backup (no DB) and verify full KrautControl state & media return.
    assert _run_ha_restore(
        config_dir,
        backup_tar=partial_tar,
        restore_homeassistant=True,
        restore_database=False,
    )
    assert not db_file.exists()
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    restored_state = entry.runtime_data.state
    assert restored_state.current_run_id == "run-002"
    assert restored_state.current_run_metadata.run_name == "Summer Run"
    assert restored_state.counters.energy.energy_kwh_current_run == 24.5
    assert restored_state.counters.carbon_filter_wear_hours == 128.25
    assert len(restored_state.current_run_journal) == 4
    assert len(restored_state.run_history) == 1
    assert restored_state.run_history[0].run_id == "run-001"
    assert restored_state.run_history[0].metadata.cultivar == "Northern Lights"
    assert restored_state.run_history[0].timelapse_paths == (
        ("camera.tent_cam", media_paths["archived_tl"]),
    )

    # Verify Snapshot HTTP view serves restored JPEGs & archived timelapse GIF with HTTP 200.
    snap_view = KrautControlSnapshotView()
    req = cast(web.Request, CaptureStreamRequest(hass))
    for rel_key, expected_mime in (
        ("active_cam_jpg", "image/jpeg"),
        ("active_upload_jpg", "image/jpeg"),
        ("archived_jpg", "image/jpeg"),
        ("archived_tl", "image/gif"),
    ):
        resp = await snap_view.get(req, entry.entry_id, media_paths[rel_key])
        assert resp.status == 200
        assert resp.headers["Content-Type"] == expected_mime

    # Verify Export ZIP view packs restored photos & archived timelapse cleanly.
    status, _headers, zip_bytes = await invoke_zip_view(
        hass, entry.entry_id, "all", query={"resolution": "day"}
    )
    assert status == 200
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        names = set(zf.namelist())
        assert "report.json" in names
        assert "report.md" in names
        assert any(name.endswith("cam_01.jpg") for name in names)
        assert any(name.endswith("upload_01.jpg") for name in names)
        assert any(name.endswith("arch_01.jpg") for name in names)
        assert "run_001/timelapse.gif" in names

    # 3) Mutate store & export on disk, then run a DB-only restore from FULL backup
    #    (restore_homeassistant=False, restore_database=True) and confirm store & exports survive.
    marker_file = config_dir / EXPORT_DIR_NAME / "post_restore_marker.txt"
    marker_file.write_text("KEEP_ME", encoding="utf-8")
    entry.runtime_data.state.counters = PersistentCounters(
        run_started_at=_NOW - timedelta(days=12),
        phase_started_at=_NOW - timedelta(days=4),
        energy=EnergyCounters(energy_kwh_current_run=99.5),
    )
    await entry.runtime_data.store.async_save(entry.runtime_data.state)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    assert _run_ha_restore(
        config_dir,
        backup_tar=full_tar,
        restore_homeassistant=False,
        restore_database=True,
    )
    assert db_file.read_bytes() == b"ORIGINAL_DB_V1"
    assert db_wal_file.read_bytes() == b"ORIGINAL_WAL_V1"
    assert marker_file.read_text(encoding="utf-8") == "KEEP_ME"
    reloaded_store = await KrautControlStore(hass, entry.entry_id).async_load()
    assert reloaded_store.counters.energy.energy_kwh_current_run == 99.5


async def test_store_only_restore_missing_photos_graceful_degradation(
    hass: HomeAssistant,
) -> None:
    """Restoring .storage without kraut_control_exports/ degrades cleanly across all surfaces."""
    config_dir = Path(hass.config.config_dir)
    _seed_sensors(hass)

    entry = make_growbox_entry(
        entry_id="store_only_entry",
        name="Backup Tent",
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam", "label": "Canopy"}],
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    entry.add_to_hass(hass)

    # Persist rich state into .storage ONLY (do NOT create kraut_control_exports/).
    rich_state, media_paths = _build_rich_state("Backup Tent")
    await KrautControlStore(hass, entry.entry_id).async_save(rich_state)
    assert not (config_dir / EXPORT_DIR_NAME).exists()

    # 1) Setup succeeds cleanly with active & archived runs, journal, and trichomes intact.
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    loaded_entry = cast(KrautControlConfigEntry, entry)
    state = loaded_entry.runtime_data.state
    assert state.current_run_id == "run-002"
    assert len(state.current_run_journal) == 4
    assert state.current_run_journal[0].trichome_reading == TrichomeReading(
        clear_pct=85, cloudy_pct=15, amber_pct=0
    )
    assert len(state.run_history) == 1
    assert state.run_history[0].metadata.run_name == "Spring Harvest"

    # 2) Snapshot HTTP view returns clean 404 (never 500) for missing JPEG & timelapse GIF.
    snap_view = KrautControlSnapshotView()
    req = cast(web.Request, CaptureStreamRequest(hass))
    for missing_rel in (
        media_paths["active_cam_jpg"],
        media_paths["active_upload_jpg"],
        media_paths["archived_jpg"],
        media_paths["archived_tl"],
    ):
        resp = await snap_view.get(req, entry.entry_id, missing_rel)
        assert resp.status == 404

    # 3) Journal & Camera widget builders succeed cleanly; active has_timelapse is False.
    journal_payload = build_journal_response(
        hass, growbox="Backup Tent", active_timelapse_rel_paths=()
    )
    assert journal_payload["found"] is True
    assert len(journal_payload["timeline"]) == 4

    camera_payload = build_camera_overview_response(
        hass, growbox="Backup Tent", active_timelapse_rel_paths=()
    )
    assert camera_payload["found"] is True
    assert len(camera_payload["cameras"]) == 1
    assert camera_payload["cameras"][0]["has_timelapse"] is False

    # 4) Diagnostics before ZIP staging reports export_dir_exists=False, missing_media_count > 0,
    #    and leaks zero paths or filenames.
    diag = await async_get_config_entry_diagnostics(hass, loaded_entry)
    assert diag["storage"]["export_dir_exists"] is False
    assert diag["storage"]["referenced_media_count"] == 6
    assert diag["storage"]["missing_media_count"] == 6
    diag_json = json.dumps(diag, allow_nan=False)
    assert str(config_dir) not in diag_json
    assert "cam_01.jpg" not in diag_json
    assert "timelapse.gif" not in diag_json

    # 5) Export ZIP produces valid report.json + report.md with zero broken ./snapshots/ links.
    status, _headers, zip_bytes = await invoke_zip_view(
        hass, entry.entry_id, "all", query={"resolution": "day"}
    )
    assert status == 200
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert {"report.md", "report.json"} == set(zf.namelist())
        md_text = zf.read("report.md").decode("utf-8")
        assert "./snapshots/" not in md_text
        assert "#### Grow Photos" not in md_text
        assert "#### Timelapse" not in md_text
        assert "Early flower check-in" in md_text
        assert "Canopy looks even; trichomes starting to frost." in md_text
        assert "Archived trichome photo" in md_text
        parsed_json = json.loads(zf.read("report.json").decode("utf-8"))
        assert len(parsed_json["runs"]) == 2

    # 6) Deleting a journal entry whose photo file is missing on disk succeeds cleanly.
    (
        deleted_run_id,
        removed_files,
    ) = await loaded_entry.runtime_data.coordinator.async_delete_journal_entry(
        entry_id="je-act-cam"
    )
    assert deleted_run_id == "run-002"
    assert removed_files == []
    assert all(
        item.entry_id != "je-act-cam"
        for item in loaded_entry.runtime_data.state.current_run_journal
    )

    # Ensure no dangling timers/tasks remain on unload.
    with patch.object(
        KrautControlStore, "async_save", wraps=loaded_entry.runtime_data.store.async_save
    ):
        assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
