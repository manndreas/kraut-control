"""Unit tests for atomic, symlink-safe run export file writing."""

from __future__ import annotations

import errno
import json
import os
import tempfile
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from types import MappingProxyType
from typing import Any
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    EXPORT_DIR_NAME,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
)
from custom_components.kraut_control.runs.export import writer as writer_mod
from custom_components.kraut_control.runs.export.writer import (
    _FORMAT_EXTENSIONS,
    _safe_path_slug,
    _write_unique_text_file,
    async_save_export_file,
)


def _sample_payload(
    *, growbox_name: str = "Main Tent", note: str = "24.5 °C · Größe 🌱"
) -> dict[str, Any]:
    return {
        "schema_version": 1,
        "exported_at": "2026-07-01T12:00:00+00:00",
        "growbox": {
            "entry_id": "entry-1",
            "name": growbox_name,
            "genetics_type": "photoperiod",
            "active_phase": "early_flower",
            "operating_mode": "autopilot",
        },
        "runs": [
            {
                "run_id": "run-001",
                "run_number": 1,
                "display_name": "Run #1",
                "status": "active",
                "started_at": "2026-06-01T00:00:00+00:00",
                "finished_at": None,
                "total_days": 30,
                "flower_days": 10,
                "total_energy_kwh": 42.5,
                "notes": note,
                "statistics": {},
                "snapshots": [],
            }
        ],
    }


def test_module_exports_and_immutable_format_extensions() -> None:
    """Public API is explicit and the format extension map is read-only."""
    assert writer_mod.__all__ == ["async_save_export_file"]
    assert isinstance(_FORMAT_EXTENSIONS, MappingProxyType)
    assert _FORMAT_EXTENSIONS[EXPORT_FORMAT_JSON] == "json"
    assert _FORMAT_EXTENSIONS[EXPORT_FORMAT_MARKDOWN] == "md"
    with pytest.raises(TypeError):
        _FORMAT_EXTENSIONS["csv"] = "csv"  # type: ignore[index]


def test_safe_path_slug_handles_ha_unknown_sentinel() -> None:
    """Symbol-only names collapse to the fallback while literal 'unknown' is preserved."""
    assert _safe_path_slug("", fallback="growbox") == "growbox"
    assert _safe_path_slug("   ", fallback="growbox") == "growbox"
    assert _safe_path_slug("🌱🔥", fallback="growbox") == "growbox"
    assert _safe_path_slug("!!!", fallback="run") == "run"
    assert _safe_path_slug("___", fallback="run") == "run"
    assert _safe_path_slug("..", fallback="run") == "run"
    assert _safe_path_slug("unknown", fallback="growbox") == "unknown"
    assert _safe_path_slug("Unknown", fallback="run") == "unknown"
    assert _safe_path_slug("  UNKNOWN  ", fallback="run") == "unknown"
    assert _safe_path_slug("Tent #1", fallback="growbox") == "tent_1"
    assert _safe_path_slug("Ümlaut Box", fallback="growbox") == "umlaut_box"


@pytest.mark.parametrize(
    "bad_base",
    ["", "   ", ".", "..", "../escape", "a/b", "a\\b", "a\x00b", " lead", "trail "],
)
def test_write_unique_text_file_rejects_invalid_base_name(tmp_path: Path, bad_base: str) -> None:
    """Invalid base names are rejected before touching the filesystem."""
    out_dir = tmp_path / "exports"
    with pytest.raises(ValueError, match="outside export directory"):
        _write_unique_text_file(out_dir, bad_base, "json", "{}\n")
    assert not out_dir.exists()


@pytest.mark.parametrize(
    "bad_ext",
    ["", " ", ".json", "..", "../evil", "a/b", "a\\b", "json\x00", "json ", "jsön"],
)
def test_write_unique_text_file_rejects_invalid_extension(tmp_path: Path, bad_ext: str) -> None:
    """Invalid extensions are rejected before creating directories or temp files."""
    out_dir = tmp_path / "exports"
    with pytest.raises(ValueError, match="invalid extension"):
        _write_unique_text_file(out_dir, "report", bad_ext, "{}\n")
    assert not out_dir.exists()


def test_write_unique_text_file_rejects_symlink_directory_and_targets(tmp_path: Path) -> None:
    """Symlinked export directories and symlinked target candidates (live or dangling) are refused."""
    outside_dir = tmp_path / "outside_dir"
    outside_dir.mkdir()
    sym_dir = tmp_path / "sym_exports"
    sym_dir.symlink_to(outside_dir, target_is_directory=True)
    with pytest.raises(ValueError, match="symlink directory"):
        _write_unique_text_file(sym_dir, "report", "json", "{}\n")
    assert list(outside_dir.iterdir()) == []

    dangling_dir = tmp_path / "dangling_exports"
    dangling_dir.symlink_to(tmp_path / "nonexistent_dir", target_is_directory=True)
    with pytest.raises(ValueError, match="symlink directory"):
        _write_unique_text_file(dangling_dir, "report", "json", "{}\n")

    out_dir = tmp_path / "exports"
    out_dir.mkdir()
    outside_file = tmp_path / "outside.txt"
    outside_file.write_text("keep", encoding="utf-8")

    # Live symlink at suffix 1
    (out_dir / "live.json").symlink_to(outside_file)
    with pytest.raises(ValueError, match="symlink"):
        _write_unique_text_file(out_dir, "live", "json", "overwrite")
    assert outside_file.read_text(encoding="utf-8") == "keep"
    assert not list(out_dir.glob(".export_*.tmp"))

    # Dangling symlink at suffix 1
    (out_dir / "dangling.json").symlink_to(tmp_path / "never_created.txt")
    with pytest.raises(ValueError, match="symlink"):
        _write_unique_text_file(out_dir, "dangling", "json", "overwrite")
    assert not (tmp_path / "never_created.txt").exists()
    assert not list(out_dir.glob(".export_*.tmp"))

    # Regular file at suffix 1, symlink at suffix 2
    first = _write_unique_text_file(out_dir, "coll", "json", '{"v": 1}\n')
    assert first.name == "coll.json"
    (out_dir / "coll_2.json").symlink_to(outside_file)
    with pytest.raises(ValueError, match="symlink"):
        _write_unique_text_file(out_dir, "coll", "json", '{"v": 2}\n')
    assert first.read_text(encoding="utf-8") == '{"v": 1}\n'
    assert outside_file.read_text(encoding="utf-8") == "keep"
    assert not list(out_dir.glob(".export_*.tmp"))


def test_write_unique_text_file_concurrent_collision_fallback_and_cleanup(tmp_path: Path) -> None:
    """Exclusive publishing prevents concurrent overwrites, handles non-hardlink mounts, and cleans up."""
    out_dir = tmp_path / "exports"

    # Concurrent race on os.link: another writer wins report.json right before link().
    real_link = os.link
    raced = False

    def _racing_link(src: os.PathLike[str] | str, dst: os.PathLike[str] | str) -> None:
        nonlocal raced
        dst_path = Path(dst)
        if not raced and dst_path.name == "report.json":
            raced = True
            dst_path.write_text("concurrent-winner\n", encoding="utf-8")
        real_link(src, dst)

    with patch(
        "custom_components.kraut_control.runs.export.writer.os.link", side_effect=_racing_link
    ):
        written = _write_unique_text_file(out_dir, "report", "json", "second-writer\n")

    assert written.name == "report_2.json"
    assert (out_dir / "report.json").read_text(encoding="utf-8") == "concurrent-winner\n"
    assert written.read_bytes() == b"second-writer\n"
    assert not list(out_dir.glob(".export_*.tmp"))

    # Existing colliding directory at report_3.json bumps cleanly to report_4.json.
    (out_dir / "report_3.json").mkdir()
    fourth = _write_unique_text_file(out_dir, "report", "json", "fourth\n")
    assert fourth.name == "report_4.json"
    assert fourth.read_text(encoding="utf-8") == "fourth\n"

    # Hard-link-unsupported mount fallback (os.link -> ENOTSUP) skips existing files and publishes.
    with patch(
        "custom_components.kraut_control.runs.export.writer.os.link",
        side_effect=OSError(errno.ENOTSUP, "hard links unsupported"),
    ):
        fifth = _write_unique_text_file(out_dir, "report", "json", "fallback-fifth\n")
    assert fifth.name == "report_5.json"
    assert fifth.read_text(encoding="utf-8") == "fallback-fifth\n"
    assert not list(out_dir.glob(".export_*.tmp"))

    # Fallback removes placeholder and temp file if os.replace fails.
    with (
        patch(
            "custom_components.kraut_control.runs.export.writer.os.link",
            side_effect=OSError(errno.ENOTSUP, "hard links unsupported"),
        ),
        patch(
            "custom_components.kraut_control.runs.export.writer.os.replace",
            side_effect=OSError("replace failed"),
        ),
        pytest.raises(OSError, match="replace failed"),
    ):
        _write_unique_text_file(out_dir, "report", "json", "should-clean\n")
    assert not (out_dir / "report_6.json").exists()
    assert not list(out_dir.glob(".export_*.tmp"))

    # Bounded retry exhaustion raises OSError and cleans up the staged temp file.
    with (
        patch.object(writer_mod, "_MAX_UNIQUE_FILENAME_ATTEMPTS", 2),
        pytest.raises(OSError, match="Exhausted unique export filename attempts"),
    ):
        _write_unique_text_file(out_dir, "report", "json", "exhausted\n")
    assert not list(out_dir.glob(".export_*.tmp"))


def test_write_unique_text_file_temp_creation_and_write_error_cleanup(tmp_path: Path) -> None:
    """Failures during temp-file creation or write leave zero orphaned temp files."""
    out_dir = tmp_path / "exports"

    with (
        patch(
            "custom_components.kraut_control.runs.export.writer.tempfile.NamedTemporaryFile",
            side_effect=OSError("no tmp space"),
        ),
        pytest.raises(OSError, match="no tmp space"),
    ):
        _write_unique_text_file(out_dir, "fail_open", "json", "{}\n")
    assert not list(out_dir.glob(".export_*.tmp"))

    real_ntf = tempfile.NamedTemporaryFile

    class _FailingTempWrapper:
        def __init__(self, inner: Any) -> None:
            self._inner = inner
            self.name = inner.name

        def __enter__(self) -> _FailingTempWrapper:
            self._inner.__enter__()
            return self

        def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
            self._inner.__exit__(exc_type, exc, tb)

        def write(self, _data: str) -> int:
            raise OSError("disk full during write")

    def _failing_ntf(*args: Any, **kwargs: Any) -> _FailingTempWrapper:
        return _FailingTempWrapper(real_ntf(*args, **kwargs))

    with (
        patch(
            "custom_components.kraut_control.runs.export.writer.tempfile.NamedTemporaryFile",
            side_effect=_failing_ntf,
        ),
        pytest.raises(OSError, match="disk full during write"),
    ):
        _write_unique_text_file(out_dir, "fail_write", "json", "{}\n")
    assert not (out_dir / "fail_write.json").exists()
    assert not list(out_dir.glob(".export_*.tmp"))


async def test_async_save_export_file_formats_slugs_utc_and_json_validation(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """async_save_export_file normalizes timestamps/formats/slugs and enforces RFC 8259 JSON."""
    hass.config.config_dir = str(tmp_path)
    payload = _sample_payload()

    # 1) Non-UTC aware datetime is converted to UTC for the filename timestamp.
    plus_two = timezone(timedelta(hours=2))
    local_ts = datetime(2026, 7, 2, 0, 30, 15, tzinfo=plus_two)  # 2026-07-01 22:30:15 UTC
    saved_json = Path(
        await async_save_export_file(
            hass,
            growbox_name="🌱🔥",
            run_label="!!!",
            export_format=" JSON ",
            payload=payload,
            now_utc=local_ts,
        )
    )
    assert saved_json.parent == (tmp_path / EXPORT_DIR_NAME).resolve()
    assert saved_json.name == "growbox_run_20260701_223015.json"
    raw_bytes = await hass.async_add_executor_job(saved_json.read_bytes)
    assert b"\r\n" not in raw_bytes
    assert raw_bytes.endswith(b"\n")
    parsed = json.loads(raw_bytes.decode("utf-8"))
    assert parsed["runs"][0]["notes"] == "24.5 °C · Größe 🌱"

    # 2) Literal "Unknown" names are preserved rather than replaced by fallbacks,
    #    and naive datetimes are anchored to UTC.
    naive_ts = datetime(2026, 7, 1, 12, 34, 56)
    saved_md = Path(
        await async_save_export_file(
            hass,
            growbox_name="Unknown",
            run_label="unknown",
            export_format=" MARKDOWN ",
            payload=payload,
            now_utc=naive_ts,
        )
    )
    assert saved_md.name == "unknown_unknown_20260701_123456.md"
    md_text = await hass.async_add_executor_job(saved_md.read_text, "utf-8")
    assert "# KrautControl Grow Run Report" in md_text
    assert "## Main Tent" in md_text

    # 3) Omitted now_utc uses dt_util.utcnow(), and unknown format falls back to JSON.
    freezer.move_to(datetime(2026, 8, 15, 9, 5, 4, tzinfo=UTC))
    saved_default = Path(
        await async_save_export_file(
            hass,
            growbox_name="Bloom Box",
            run_label="Summer #1",
            export_format="unexpected",
            payload=payload,
        )
    )
    assert saved_default.name == "bloom_box_summer_1_20260815_090504.json"
    default_text = await hass.async_add_executor_job(saved_default.read_text, "utf-8")
    assert json.loads(default_text)["schema_version"] == 1

    # 4) Non-finite floats are rejected before creating any file (strict RFC 8259 JSON).
    export_dir = tmp_path / EXPORT_DIR_NAME
    for bad_val in (float("nan"), float("inf"), float("-inf")):
        bad_payload = _sample_payload()
        bad_payload["runs"][0]["total_energy_kwh"] = bad_val
        before_files = set(await hass.async_add_executor_job(lambda: list(export_dir.iterdir())))
        with pytest.raises(ValueError, match="Out of range float values"):
            await async_save_export_file(
                hass,
                growbox_name="Bad Tent",
                run_label="nan-run",
                export_format=EXPORT_FORMAT_JSON,
                payload=bad_payload,
                now_utc=datetime(2026, 7, 1, 12, 0, 0, tzinfo=UTC),
            )
        after_files = set(await hass.async_add_executor_job(lambda: list(export_dir.iterdir())))
        assert after_files == before_files
