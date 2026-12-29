"""WebP encoding, cropping helpers, horizontal-overflow probe, and output-path guardrails."""

from __future__ import annotations

import io
import math
import os
import shutil
import stat
import tempfile
from collections.abc import Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from PIL import Image, UnidentifiedImageError

__all__ = (
    "OUTPUT_DIR",
    "REPO_ROOT",
    "SCREENSHOT_DIR",
    "WEBP_LOSSLESS_METHOD",
    "WEBP_LOSSLESS_QUALITY",
    "_OVERFLOW_CHECK_JS",
    "_SHADOW_DOM_WALK_HELPERS_JS",
    "OverflowCheckResult",
    "_AuditRow",
    "_EncodeResult",
    "_audit_dark_rgb",
    "_compute_card_clip",
    "_compute_dialog_clip",
    "_compute_fitted_height",
    "_copy_file_atomically",
    "_create_image_executor",
    "_encode_rgb_webp_and_audit",
    "_encode_webp_and_audit_worker",
    "_ensure_existing_directory",
    "_ensure_existing_regular_file",
    "_ensure_regular_or_missing",
    "_is_within_screenshot_dir",
    "_list_regular_theme_webps",
    "_optimize_screenshots",
    "_remove_path_safely",
    "_reoptimize_webp_and_audit_worker",
    "_report_optimization_and_audit",
    "_validate_output_paths",
    "_write_bytes_atomically",
    "_write_text_atomically",
    "evaluate_overflow_report",
)

REPO_ROOT: Final[Path] = Path(__file__).resolve().parent.parent.parent
SCREENSHOT_DIR: Final[Path] = REPO_ROOT / "docs" / "images" / "screenshots"
OUTPUT_DIR: Final[Path] = SCREENSHOT_DIR

WEBP_LOSSLESS_QUALITY: Final[int] = 90
WEBP_LOSSLESS_METHOD: Final[int] = 6
_FILE_MODE_PRIVATE: Final[int] = 0o600

type _AuditRow = tuple[str, int, int, int]
type _EncodeResult = tuple[int, int, _AuditRow | None]


# Shared JS helper for walking open Shadow DOM trees in Home Assistant views.
_SHADOW_DOM_WALK_HELPERS_JS: Final[str] = """
    function walkShadow(root, visitor, skipHidden) {
        if (!root) return false;
        if (root.nodeType === 1) {
            if (skipHidden) {
                const style = window.getComputedStyle(root);
                if (style.display === 'none' || style.visibility === 'hidden') return false;
            }
            if (visitor(root) === true) return true;
        }
        if (root.shadowRoot && walkShadow(root.shadowRoot, visitor, skipHidden)) return true;
        if (root.children) {
            for (const child of root.children) {
                if (walkShadow(child, visitor, skipHidden)) return true;
            }
        }
        return false;
    }
"""

# Checks document width and every visible KrautControl card's ha-card against scrollWidth <= clientWidth + 1.
_OVERFLOW_CHECK_JS: Final[str] = (
    """(selectors) => {"""
    + _SHADOW_DOM_WALK_HELPERS_JS
    + """
    const targetTags = new Set(selectors.map((s) => s.toLowerCase()));
    const bad = [];
    let checkedCards = 0;

    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
        bad.push(`document(${document.documentElement.scrollWidth}>${window.innerWidth})`);
    }

    walkShadow(document, (node) => {
        const tag = node.tagName.toLowerCase();
        const r = node.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0 && targetTags.has(tag))) return false;
        checkedCards += 1;
        const impl = node.querySelector(`${tag}-impl`);
        const root = (impl && impl.shadowRoot) || node.shadowRoot;
        if (!root) {
            bad.push(`${tag}(no-shadow-root)`);
            return false;
        }
        const card = root.querySelector('ha-card');
        if (!card) {
            bad.push(`${tag}(no-ha-card)`);
            return false;
        }
        if (card.scrollWidth > card.clientWidth + 1) {
            bad.push(`${tag}(${card.scrollWidth}>${card.clientWidth})`);
        }
        return false;
    }, true);

    return { checkedCards, bad };
}"""
)


@dataclass(frozen=True, slots=True)
class OverflowCheckResult:
    """Structured horizontal-overflow audit outcome for one captured viewport/view."""

    label: str
    checked_cards: int
    offenders: tuple[str, ...]

    @property
    def has_overflow(self) -> bool:
        """Return True when any horizontal overflow or missing card shadow root was reported."""
        return bool(self.offenders)


def evaluate_overflow_report(raw: object, *, label: str) -> OverflowCheckResult:
    """Validate and narrow the JS object returned by :data:`_OVERFLOW_CHECK_JS`."""
    if not isinstance(raw, Mapping):
        raise RuntimeError(f"Expected overflow probe object for {label}, got {type(raw).__name__}")
    raw_count = raw.get("checkedCards", 0)
    if isinstance(raw_count, bool) or not isinstance(raw_count, int) or raw_count < 0:
        raise RuntimeError(f"Invalid checkedCards count for {label}: {raw_count!r}")
    raw_bad = raw.get("bad", [])
    if not isinstance(raw_bad, list) or not all(isinstance(item, str) for item in raw_bad):
        raise RuntimeError(f"Invalid overflow offenders list for {label}: {raw_bad!r}")
    return OverflowCheckResult(
        label=label,
        checked_cards=raw_count,
        offenders=tuple(raw_bad),
    )


def _ensure_regular_or_missing(path: Path) -> os.stat_result | None:
    """Verify ``path`` is either absent or a non-symlink regular file using ``lstat()``."""
    try:
        st = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(st.st_mode):
        raise ValueError(f"Refusing to follow symlink: {path}")
    if not stat.S_ISREG(st.st_mode):
        raise ValueError(f"Expected regular file: {path}")
    return st


def _ensure_existing_regular_file(path: Path) -> os.stat_result:
    """Verify ``path`` exists and is a non-symlink regular file using ``lstat()``."""
    st = path.lstat()
    if stat.S_ISLNK(st.st_mode):
        raise ValueError(f"Refusing to follow symlink: {path}")
    if not stat.S_ISREG(st.st_mode):
        raise ValueError(f"Expected regular file: {path}")
    return st


def _ensure_existing_directory(path: Path) -> os.stat_result:
    """Verify ``path`` exists and is a non-symlink directory using ``lstat()``."""
    st = path.lstat()
    if stat.S_ISLNK(st.st_mode):
        raise ValueError(f"Refusing to follow symlink directory: {path}")
    if not stat.S_ISDIR(st.st_mode):
        raise ValueError(f"Expected directory: {path}")
    return st


def _remove_path_safely(target: Path) -> None:
    """Remove a file, symlink, or real directory without traversing symlinks."""
    try:
        st = target.lstat()
    except FileNotFoundError:
        return
    # lstat() marks symlinks to directories as S_ISLNK, never S_ISDIR, so rmtree never traverses.
    if stat.S_ISDIR(st.st_mode):
        shutil.rmtree(target, ignore_errors=True)
    else:
        target.unlink(missing_ok=True)


def _write_bytes_atomically(path: Path, data: bytes) -> None:
    """Write bytes atomically via a same-directory temporary file with owner-only ``0o600`` mode."""
    _ensure_regular_or_missing(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(data)
            tmp.flush()
        os.chmod(tmp_path, _FILE_MODE_PRIVATE)
        os.replace(tmp_path, path)
    except BaseException:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def _write_text_atomically(path: Path, content: str) -> None:
    """Write UTF-8 text atomically via :func:`_write_bytes_atomically`."""
    _write_bytes_atomically(path, content.encode("utf-8"))


def _copy_file_atomically(src: Path, dst: Path) -> None:
    """Copy a regular file atomically without following symlinks on source or destination."""
    _ensure_existing_regular_file(src)
    _write_bytes_atomically(dst, src.read_bytes())


def _is_within_screenshot_dir(path: Path, protected_dir: Path = SCREENSHOT_DIR) -> bool:
    """Return True if ``path`` resolves to ``protected_dir`` or any descendant inside it.

    Combines lexical resolution (for non-existent subtrees and symlink targets) with
    ``os.path.samefile`` across existing ancestors (blocking case-insensitive aliases
    such as ``DOCS/images/screenshots`` on macOS/Windows).
    """
    expanded = path.expanduser()
    resolved_path = expanded.resolve()
    resolved_protected = protected_dir.expanduser().resolve()
    if resolved_path == resolved_protected or resolved_path.is_relative_to(resolved_protected):
        return True
    if resolved_protected.exists():
        candidates = (expanded, *expanded.parents, resolved_path, *resolved_path.parents)
        for candidate in candidates:
            try:
                if candidate.exists() and os.path.samefile(candidate, resolved_protected):
                    return True
            except OSError:
                continue
    return False


def _validate_output_paths(
    *,
    fixtures: Sequence[str],
    out_dir_arg: Path | None,
    responsive_dir_arg: Path | None,
    responsive_only: bool,
    protected_dir: Path = SCREENSHOT_DIR,
) -> tuple[Path | None, Path | None]:
    """Validate CLI output directories and protect ``docs/images/screenshots/`` from debug writes."""
    if not fixtures:
        raise ValueError("At least one fixture preset is required")

    responsive_dir = (
        responsive_dir_arg.expanduser().resolve() if responsive_dir_arg is not None else None
    )
    if responsive_dir is not None:
        if responsive_dir.exists() and not responsive_dir.is_dir():
            raise ValueError(f"--responsive-dir is not a directory: {responsive_dir}")
        if _is_within_screenshot_dir(responsive_dir_arg or responsive_dir, protected_dir):
            raise ValueError(
                f"Refusing to write responsive screenshots into protected directory "
                f"{protected_dir}; choose a --responsive-dir outside docs/images/screenshots/."
            )

    if responsive_only:
        if responsive_dir is None:
            raise ValueError("--responsive-only requires --responsive-dir <dir>")
        if out_dir_arg is not None:
            raise ValueError("--responsive-only cannot be combined with --out-dir")
        out_dir: Path | None = None
    else:
        out_dir = (
            out_dir_arg.expanduser().resolve()
            if out_dir_arg is not None
            else protected_dir.expanduser().resolve()
        )
        if out_dir.exists() and not out_dir.is_dir():
            raise ValueError(f"--out-dir is not a directory: {out_dir}")

    has_non_default = any(name != "default" for name in fixtures)
    is_multi_fixture = len(fixtures) > 1
    if (
        (has_non_default or is_multi_fixture)
        and out_dir is not None
        and _is_within_screenshot_dir(out_dir_arg or out_dir, protected_dir)
    ):
        fixture_label = ", ".join(fixtures)
        raise ValueError(
            f"Fixture selection ({fixture_label}) cannot write into protected directory "
            f"{protected_dir}; pass --responsive-only --responsive-dir <dir> or "
            "--out-dir <dir> outside docs/images/screenshots/."
        )

    return out_dir, responsive_dir


def _compute_fitted_height(
    bottom: float,
    *,
    pad_bottom: int,
    min_height: int,
    max_height: int,
) -> int:
    """Compute a clamped pixel capture height from a measured content bottom."""
    return max(min_height, min(max_height, math.ceil(bottom) + pad_bottom))


def _compute_card_clip(
    box: Mapping[str, float],
    *,
    width: int,
    max_height: int,
    pad: int = 8,
    shot_name: str = "card",
) -> dict[str, float]:
    """Build a bounded Playwright clip rectangle for a single card or section crop."""
    clip_y = max(0.0, box["y"] - float(pad))
    clip_h = min(float(max_height) - clip_y, box["height"] + float(pad) * 2.0)
    if clip_h <= 0.0:
        raise RuntimeError(f"Degenerate card crop height ({clip_h}) for {shot_name}: {box}")
    return {
        "x": 0.0,
        "y": clip_y,
        "width": float(width),
        "height": clip_h,
    }


def _compute_dialog_clip(
    box: Mapping[str, float],
    *,
    width: int,
    dialog_vh: int = 1400,
    margin: float = 20.0,
) -> dict[str, float] | None:
    """Build a tight dialog clip rectangle or return ``None`` when the box lies outside viewport."""
    clip_x = max(0.0, box["x"] - margin)
    clip_y = max(0.0, box["y"] - margin)
    clip_w = min(float(width) - clip_x, box["width"] + margin * 2.0)
    clip_h = min(float(dialog_vh) - clip_y, box["height"] + margin * 2.0)
    if clip_w <= 0.0 or clip_h <= 0.0:
        return None
    return {
        "x": clip_x,
        "y": clip_y,
        "width": clip_w,
        "height": clip_h,
    }


def _audit_dark_rgb(name: str, rgb: Image.Image) -> _AuditRow | None:
    """Measure trailing uniform-color rows at the bottom of a dark-mode image using row bytes."""
    if not name.endswith("-dark.webp"):
        return None
    w, h = rgb.size
    if w <= 0 or h <= 0:
        return None
    raw = rgb.tobytes()
    stride = w * 3
    bg = raw[(h * stride) - 3 : h * stride]
    step = max(1, w // 40)
    sample_offsets = tuple(x * 3 for x in range(0, w, step))
    empty_bottom = 0
    for y in range(h - 1, -1, -1):
        row_start = y * stride
        if all(raw[row_start + off : row_start + off + 3] == bg for off in sample_offsets):
            empty_bottom += 1
        else:
            break
    return (name, w, h, empty_bottom)


def _encode_rgb_webp_and_audit(img: Image.Image, name: str) -> tuple[bytes, _AuditRow | None]:
    """Encode an open Pillow image to lossless RGB WebP bytes and run the dark framing audit."""
    rgb = img.convert("RGB")
    buf = io.BytesIO()
    rgb.save(
        buf,
        format="WEBP",
        lossless=True,
        quality=WEBP_LOSSLESS_QUALITY,
        method=WEBP_LOSSLESS_METHOD,
    )
    return buf.getvalue(), _audit_dark_rgb(name, rgb)


def _encode_webp_and_audit_worker(png_bytes: bytes, path_str: str) -> _EncodeResult:
    """Top-level picklable worker: encode raw PNG bytes to lossless RGB WebP and audit framing."""
    path = Path(path_str)
    if not png_bytes:
        raise ValueError(f"Empty PNG payload for {path.name}")
    _ensure_regular_or_missing(path)
    try:
        with Image.open(io.BytesIO(png_bytes)) as img:
            data, audit = _encode_rgb_webp_and_audit(img, path.name)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise RuntimeError(f"Failed to encode WebP {path.name}: {exc}") from exc
    _write_bytes_atomically(path, data)
    return len(png_bytes), len(data), audit


def _reoptimize_webp_and_audit_worker(path_str: str) -> _EncodeResult:
    """Top-level picklable worker: re-encode an existing WebP losslessly and audit dark framing."""
    path = Path(path_str)
    before = _ensure_existing_regular_file(path).st_size
    try:
        with Image.open(path) as img:
            data, audit = _encode_rgb_webp_and_audit(img, path.name)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise RuntimeError(f"Failed to re-optimize WebP {path.name}: {exc}") from exc
    if len(data) < before:
        _write_bytes_atomically(path, data)
        return before, len(data), audit
    return before, before, audit


def _create_image_executor(max_tasks: int | None = None) -> ProcessPoolExecutor:
    """Use a process pool to encode lossless WebP across CPU cores without GIL contention."""
    max_workers = max(1, min(os.cpu_count() or 4, 8))
    if max_tasks is not None:
        max_workers = max(1, min(max_workers, max_tasks))
    return ProcessPoolExecutor(max_workers=max_workers)


def _report_optimization_and_audit(results: Sequence[_EncodeResult]) -> None:
    """Print lossless WebP compression savings and dark-mode bottom-margin audit results."""
    if not results:
        return
    total_before = sum(b for b, _, _ in results)
    total_after = sum(a for _, a, _ in results)
    saved_pct = (100.0 * (total_before - total_after) / total_before) if total_before else 0.0
    print(
        f"Encoded {len(results)} WebPs (lossless RGB): "
        f"{total_before / 1024:.0f} KB -> {total_after / 1024:.0f} KB (-{saved_pct:.0f}%)"
    )
    audits = sorted((a for _, _, a in results if a is not None), key=lambda item: item[0])
    if audits:
        print("Screenshot framing audit (dark mode):")
        for name, w, h, empty_bottom in audits:
            flag = " [WARN: >80px blank bottom]" if empty_bottom > 80 else ""
            print(f"  {name:<39} {w:4d}x{h:<4d} (bottom margin ~{empty_bottom:3d}px){flag}")


def _list_regular_theme_webps(directory: Path) -> list[Path]:
    """Return sorted regular light/dark WebP files in ``directory``, ignoring symlinks."""
    _ensure_existing_directory(directory)
    targets: list[Path] = []
    for candidate in sorted(directory.glob("*.webp")):
        if not candidate.name.endswith(("-light.webp", "-dark.webp")):
            continue
        try:
            _ensure_existing_regular_file(candidate)
        except OSError, ValueError:
            continue
        targets.append(candidate)
    return targets


def _optimize_screenshots(directory: Path | None = None) -> None:
    """Losslessly re-optimize and audit all generated light/dark WebP screenshots in parallel."""
    target_dir = OUTPUT_DIR if directory is None else directory
    targets = _list_regular_theme_webps(target_dir)
    if not targets:
        return
    with _create_image_executor(max_tasks=len(targets)) as executor:
        results = list(executor.map(_reoptimize_webp_and_audit_worker, (str(p) for p in targets)))
    _report_optimization_and_audit(results)
