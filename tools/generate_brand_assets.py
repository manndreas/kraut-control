"""Generate KrautControl brand SVGs and PNGs from parametric vector source.

Writes editable SVG sources to ``docs/images/brand/``, Retina frameless banners
to ``docs/images/logo-banner*.png``, and Home Assistant local brand icons to
``custom_components/kraut_control/brand/``.

Design system:
    - Icon: Modular Grow Quad (full-bleed 0..256 obsidian squircle with satin-finish
      botanical leaf, DLI sun, VPD/water drop, and mint leaf — zero transparent margin).
    - Banner: Frameless Native Fach-Bento (transparent background, Avenir Next Unified
      600/600 wordmark, and 2x2 visual-first physics tiles — zero transparent padding on
      all four edges).

Requires ``rsvg-convert`` (librsvg) on ``PATH`` and Pillow.

Font note:
    Banner wordmark and subtitle rendering rely on macOS ``Avenir Next`` and ``Menlo``
    font metrics. Running on non-macOS systems falls back to system sans-serif/monospace
    fonts, which may slightly alter kerning.

Usage:
    .venv/bin/python tools/generate_brand_assets.py
    .venv/bin/python tools/generate_brand_assets.py --scale 2  # 2x larger PNG export
    .venv/bin/python tools/generate_brand_assets.py --check    # verify assets without writing
    .venv/bin/python tools/generate_brand_assets.py --check --svg-only
"""

from __future__ import annotations

import argparse
import io
import math
import os
import re
import shutil
import stat
import subprocess
import sys
import xml.etree.ElementTree as ET
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Literal
from xml.sax.saxutils import escape

from PIL import Image

REPO_ROOT: Path = Path(__file__).resolve().parents[1]
if __package__ in {None, ""} and str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from tools._atomic_io import write_bytes_atomic  # noqa: E402

type MiniGlyphKind = Literal["leaf_tl", "sun", "drop", "leaf_br"]

__all__ = (
    "BANNER_H",
    "BANNER_PNG_BASE_SCALE",
    "BANNER_W",
    "BENTO_X0",
    "BENTO_Y0",
    "BRAND_SVG_DIR",
    "DARK_PALETTE",
    "DOCS_IMAGES_DIR",
    "HA_BRAND_DIR",
    "ICON_SIZE_IN_BANNER",
    "ICON_Y_IN_BANNER",
    "LIGHT_PALETTE",
    "MONO_FONT",
    "REPO_ROOT",
    "SANS_FONT",
    "TILE_GAP",
    "TILE_H",
    "TILE_W",
    "WORDMARK_X",
    "BannerPalette",
    "BrandAssetError",
    "GeneratedAsset",
    "MiniGlyphKind",
    "assert_zero_padding",
    "build_all_assets",
    "build_banner_svg",
    "build_bento_tiles",
    "build_grow_quad_inner",
    "build_icon_svg",
    "build_mini_quad_glyph",
    "check_all",
    "generate_all",
    "main",
    "render_svg_to_image",
    "validate_svg",
)

DOCS_IMAGES_DIR: Path = REPO_ROOT / "docs" / "images"
BRAND_SVG_DIR: Path = DOCS_IMAGES_DIR / "brand"
HA_BRAND_DIR: Path = REPO_ROOT / "custom_components" / "kraut_control" / "brand"

# Frameless banner geometry (exact outer bounds [0, 1048] x [0, 192], zero outer padding).
BANNER_W: Final[int] = 1048
BANNER_H: Final[int] = 192
BANNER_PNG_BASE_SCALE: Final[float] = 2.0  # 2096x384 Retina PNG at --scale 1.0

ICON_SIZE_IN_BANNER: Final[float] = 150.0
ICON_Y_IN_BANNER: Final[float] = (BANNER_H - ICON_SIZE_IN_BANNER) / 2.0  # 21.0
WORDMARK_X: Final[float] = 188.0

TILE_W: Final[int] = 180
TILE_H: Final[int] = 90
TILE_GAP: Final[int] = 12
BENTO_X0: Final[int] = BANNER_W - (2 * TILE_W + TILE_GAP)  # 676
BENTO_Y0: Final[int] = 0

SANS_FONT: Final[str] = "Avenir Next, -apple-system, 'Segoe UI', system-ui, sans-serif"
MONO_FONT: Final[str] = "Menlo, ui-monospace, SFMono-Regular, monospace"

_ENCODING: Final[str] = "utf-8"
_EXIT_OK: Final[int] = 0
_EXIT_ERROR: Final[int] = 1
_ICON_SVG_SIZE: Final[int] = 512
_MIN_SCALE: Final[float] = 0.25
_MAX_SCALE: Final[float] = 4.0
_MAX_RASTER_DIM: Final[int] = 16384
_RSVG_BINARY: Final[str] = "rsvg-convert"
_RSVG_TIMEOUT_S: Final[float] = 30.0
_DIR_MODE: Final[int] = 0o755
_O_NOFOLLOW: Final[int] = int(getattr(os, "O_NOFOLLOW", 0))
_O_BINARY: Final[int] = int(getattr(os, "O_BINARY", 0))
_SVG_NS: Final[str] = "http://www.w3.org/2000/svg"
_SVG_URL_REF_RE: Final[re.Pattern[str]] = re.compile(r"url\(#([^)]+)\)")

_SVG_ID_PREFIX_RE: Final[re.Pattern[str]] = re.compile(r"^[A-Za-z][A-Za-z0-9_-]*$")
_HEX_COLOR_RE: Final[re.Pattern[str]] = re.compile(
    r"^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$"
)


class BrandAssetError(RuntimeError):
    """Raised when SVG rasterization, padding validation, or safe file I/O fails."""


class _CliArgs(argparse.Namespace):
    """Typed CLI namespace for :func:`main`."""

    scale: float = 1.0
    check: bool = False
    svg_only: bool = False


def _validate_svg_id_prefix(value: str, *, label: str) -> str:
    """Validate an SVG element ``id`` prefix so ``id`` and ``url(#...)`` stay well-formed."""
    if not _SVG_ID_PREFIX_RE.fullmatch(value):
        raise ValueError(f"{label} must match {_SVG_ID_PREFIX_RE.pattern!r}, got {value!r}")
    return value


def _validate_hex_color(value: str, *, label: str) -> str:
    """Validate a CSS/SVG hex color token (``#RGB``, ``#RRGGBB``, or ``#RRGGBBAA``)."""
    if not _HEX_COLOR_RE.fullmatch(value):
        raise ValueError(f"{label} must be a valid hex color token, got {value!r}")
    return value


def _validate_positive_dim(value: int, *, label: str) -> int:
    """Validate a bounded positive integer pixel dimension."""
    if isinstance(value, bool) or not isinstance(value, int) or not (1 <= value <= _MAX_RASTER_DIM):
        raise ValueError(
            f"{label} must be an integer between 1 and {_MAX_RASTER_DIM}, got {value!r}"
        )
    return value


def _validate_finite_coord(value: float, *, label: str) -> float:
    """Validate a finite numeric SVG coordinate and normalize ``-0.0`` to ``0.0``."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite number, got {value!r}")
    return float(value) + 0.0


def _validate_scale(scale: float) -> float:
    """Validate that banner export scale is finite and within supported bounds."""
    if (
        isinstance(scale, bool)
        or not isinstance(scale, (int, float))
        or not math.isfinite(scale)
        or not (_MIN_SCALE <= scale <= _MAX_SCALE)
    ):
        raise ValueError(
            f"scale must be a finite number between {_MIN_SCALE} and {_MAX_SCALE}, got {scale!r}"
        )
    return float(scale)


def _escape_xml_attr(value: str) -> str:
    """Escape text for a double-quoted XML attribute (preserves single quotes in font stacks)."""
    return escape(value, {'"': "&quot;"})


def _escape_xml_text(value: str) -> str:
    """Escape text for XML element body content."""
    return escape(value)


def _encode_utf8_lf(text: str, *, label: str) -> bytes:
    """Encode SVG text as UTF-8 bytes after asserting strict LF-only line endings."""
    if "\r" in text:
        raise BrandAssetError(f"{label} must use LF-only line endings")
    return text.encode(_ENCODING)


def validate_svg(svg: str, label: str) -> None:
    """Verify an SVG document is well-formed XML with unique IDs and resolved ``url(#...)`` refs."""
    try:
        root = ET.fromstring(svg)
    except ET.ParseError as exc:
        raise BrandAssetError(f"{label} is not valid SVG XML: {exc}") from exc
    if root.tag != f"{{{_SVG_NS}}}svg":
        raise BrandAssetError(f"{label} has unexpected root element {root.tag!r}")

    seen_ids: set[str] = set()
    referenced_ids: set[str] = set()
    for elem in root.iter():
        elem_id = elem.attrib.get("id")
        if elem_id is not None:
            if elem_id in seen_ids:
                raise BrandAssetError(f"{label} contains duplicate SVG id {elem_id!r}")
            seen_ids.add(elem_id)
        for value in elem.attrib.values():
            referenced_ids.update(_SVG_URL_REF_RE.findall(value))

    missing_refs = sorted(referenced_ids - seen_ids)
    if missing_refs:
        raise BrandAssetError(f"{label} references undefined SVG id(s): {', '.join(missing_refs)}")


def _encode_png_bytes(im: Image.Image) -> bytes:
    """Serialize an RGBA Pillow image into deterministic optimized PNG bytes."""
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def _display_path(path: Path, repo_root: Path) -> str:
    """Return a POSIX path relative to ``repo_root`` when possible, else ``path``."""
    try:
        return path.relative_to(repo_root).as_posix()
    except ValueError:
        return path.as_posix()


@dataclass(frozen=True, slots=True)
class BannerPalette:
    """Color tokens for Light or Dark frameless banner rendering."""

    ink: str
    accent: str
    subtitle: str
    kicker: str
    tile_bg: str
    tile_border: str
    tile_title: str
    tile_unit: str
    grid_line: str

    def __post_init__(self) -> None:
        """Reject malformed or non-hex color tokens at construction time."""
        for token_name, color in (
            ("ink", self.ink),
            ("accent", self.accent),
            ("subtitle", self.subtitle),
            ("kicker", self.kicker),
            ("tile_bg", self.tile_bg),
            ("tile_border", self.tile_border),
            ("tile_title", self.tile_title),
            ("tile_unit", self.tile_unit),
            ("grid_line", self.grid_line),
        ):
            _validate_hex_color(color, label=token_name)


@dataclass(frozen=True, slots=True)
class GeneratedAsset:
    """A deterministic generated brand asset ready to check or write atomically."""

    path: Path
    content: bytes
    detail: str | None = None


LIGHT_PALETTE: Final[BannerPalette] = BannerPalette(
    ink="#0F1A14",
    accent="#16803C",
    subtitle="#4F6559",
    kicker="#5B7366",
    tile_bg="#F7FAF8",
    tile_border="#D5E2DB",
    tile_title="#132019",
    tile_unit="#647A6E",
    grid_line="#E1ECE6",
)

DARK_PALETTE: Final[BannerPalette] = BannerPalette(
    ink="#F2F7F4",
    accent="#4ADE80",
    subtitle="#8BA295",
    kicker="#7D9487",
    tile_bg="#141B18",
    tile_border="#26352E",
    tile_title="#EAF3EE",
    tile_unit="#738A7D",
    grid_line="#202E27",
)


def _run_rsvg_convert(svg: str, *, width: int | None, height: int | None) -> bytes:
    """Invoke ``rsvg-convert`` via stdin/stdout and return raw PNG bytes."""
    rsvg_bin = shutil.which(_RSVG_BINARY)
    if rsvg_bin is None:
        raise BrandAssetError(
            "Required tool 'rsvg-convert' (librsvg) was not found on PATH. "
            "Install librsvg (e.g. `brew install librsvg` or `apt install librsvg2-bin`)."
        )

    cmd = [rsvg_bin, "-f", "png"]
    if width is not None:
        cmd.extend(["-w", str(width)])
    if height is not None:
        cmd.extend(["-h", str(height)])

    try:
        proc = subprocess.run(
            cmd,
            input=svg.encode(_ENCODING),
            capture_output=True,
            timeout=_RSVG_TIMEOUT_S,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise BrandAssetError(f"rsvg-convert timed out after {_RSVG_TIMEOUT_S:.0f}s") from exc
    except OSError as exc:
        raise BrandAssetError(f"Failed to execute rsvg-convert: {exc}") from exc

    if proc.returncode != 0:
        stderr_text = proc.stderr.decode(_ENCODING, errors="replace").strip()
        detail = f": {stderr_text}" if stderr_text else ""
        raise BrandAssetError(f"rsvg-convert exited with status {proc.returncode}{detail}")
    if not proc.stdout:
        raise BrandAssetError("rsvg-convert produced empty PNG output")
    return proc.stdout


def render_svg_to_image(
    svg: str,
    width: int | None = None,
    height: int | None = None,
) -> Image.Image:
    """Rasterize an SVG string to an RGBA Pillow image via ``rsvg-convert``."""
    if not svg.strip():
        raise ValueError("svg input must not be empty")
    valid_w = _validate_positive_dim(width, label="width") if width is not None else None
    valid_h = _validate_positive_dim(height, label="height") if height is not None else None

    png_bytes = _run_rsvg_convert(svg, width=valid_w, height=valid_h)
    try:
        with Image.open(io.BytesIO(png_bytes)) as opened:
            rgba = opened.convert("RGBA")
    except (Image.DecompressionBombError, OSError, ValueError) as exc:
        raise BrandAssetError(f"Failed to decode PNG from rsvg-convert: {exc}") from exc

    expected_w = valid_w if valid_w is not None else rgba.width
    expected_h = valid_h if valid_h is not None else rgba.height
    if rgba.size != (expected_w, expected_h):
        actual_w, actual_h = rgba.size
        rgba.close()
        raise BrandAssetError(
            f"rsvg-convert returned {actual_w}x{actual_h}, expected {expected_w}x{expected_h}"
        )
    return rgba


def assert_zero_padding(im: Image.Image, label: str) -> None:
    """Verify the rendered RGBA image touches all four outer edges with no transparent border."""
    if im.mode != "RGBA":
        raise BrandAssetError(f"{label} must be RGBA, got {im.mode!r}")
    bbox = im.getbbox(alpha_only=True)
    expected = (0, 0, im.width, im.height)
    if bbox != expected:
        raise BrandAssetError(
            f"{label} has unexpected transparent margin: bbox={bbox}, expected={expected}"
        )


def build_grow_quad_inner(prefix: str = "kc") -> str:
    """Build the full-bleed Modular Grow Quad icon (exact 0..256 space, zero outer padding).

    Four balanced geometric primitives inside a continuous dark obsidian squircle:
      - Top-Left: emerald botanical leaf (climate / plant canopy)
      - Top-Right: warm amber sun circle (lighting / DLI)
      - Bottom-Left: sky-cyan droplet (substrate / irrigation / VPD moisture)
      - Bottom-Right: mint botanical leaf (60/60 drying & curing)
    """
    safe_prefix = _validate_svg_id_prefix(prefix, label="prefix")
    return f"""  <defs>
    <linearGradient id="{safe_prefix}-bg" x1="15%" y1="0%" x2="85%" y2="100%">
      <stop offset="0%" stop-color="#161E19"/>
      <stop offset="55%" stop-color="#0E1310"/>
      <stop offset="100%" stop-color="#080B09"/>
    </linearGradient>
    <radialGradient id="{safe_prefix}-gtl" cx="32%" cy="32%" r="34%">
      <stop offset="0%" stop-color="#22C55E" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#22C55E" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="{safe_prefix}-gtr" cx="68%" cy="32%" r="32%">
      <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.11"/>
      <stop offset="100%" stop-color="#F59E0B" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="{safe_prefix}-gbl" cx="32%" cy="68%" r="32%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="{safe_prefix}-gbr" cx="68%" cy="68%" r="34%">
      <stop offset="0%" stop-color="#10B981" stop-opacity="0.11"/>
      <stop offset="100%" stop-color="#10B981" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="{safe_prefix}-rim" x1="25%" y1="0%" x2="75%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.28"/>
      <stop offset="35%" stop-color="#6EE7B7" stop-opacity="0.18"/>
      <stop offset="75%" stop-color="#2A3931" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0.20"/>
    </linearGradient>
    <linearGradient id="{safe_prefix}-tl" x1="10%" y1="10%" x2="90%" y2="90%">
      <stop offset="0%" stop-color="#6EE7B7"/>
      <stop offset="45%" stop-color="#22C55E"/>
      <stop offset="100%" stop-color="#15803D"/>
    </linearGradient>
    <linearGradient id="{safe_prefix}-br" x1="10%" y1="10%" x2="90%" y2="90%">
      <stop offset="0%" stop-color="#A7F3D0"/>
      <stop offset="48%" stop-color="#34D399"/>
      <stop offset="100%" stop-color="#059669"/>
    </linearGradient>
    <linearGradient id="{safe_prefix}-sn" x1="15%" y1="10%" x2="85%" y2="90%">
      <stop offset="0%" stop-color="#FDE68A"/>
      <stop offset="42%" stop-color="#FBBF24"/>
      <stop offset="100%" stop-color="#D97706"/>
    </linearGradient>
    <linearGradient id="{safe_prefix}-vp" x1="15%" y1="10%" x2="85%" y2="90%">
      <stop offset="0%" stop-color="#BAE6FD"/>
      <stop offset="44%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#0284C7"/>
    </linearGradient>
    <linearGradient id="{safe_prefix}-hi" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.42"/>
      <stop offset="48%" stop-color="#FFFFFF" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.16"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{safe_prefix}-bg)"/>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{safe_prefix}-gtl)"/>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{safe_prefix}-gtr)"/>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{safe_prefix}-gbl)"/>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{safe_prefix}-gbr)"/>
  <rect x="5.5" y="5.5" width="245" height="245" rx="54.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.045" stroke-width="1.1"/>
  <rect x="0.9" y="0.9" width="254.2" height="254.2" rx="59.1" fill="none" stroke="url(#{safe_prefix}-rim)" stroke-width="1.8"/>
  <path d="M 46.5 37.5 L 67.5 37.5 C 98 37.5, 122.5 62, 122.5 92.5 L 122.5 113.5 C 122.5 118.5, 118.5 122.5, 113.5 122.5 L 92.5 122.5 C 62 122.5, 37.5 98, 37.5 67.5 L 37.5 46.5 C 37.5 41.5, 41.5 37.5, 46.5 37.5 Z" fill="url(#{safe_prefix}-tl)" stroke="url(#{safe_prefix}-hi)" stroke-width="1.2"/>
  <path d="M 40.2 40.2 C 41.8 38.6, 44.1 37.5, 46.5 37.5 L 67.5 37.5 C 98 37.5, 122.5 62, 122.5 92.5 L 122.5 113.5 C 122.5 115.9, 121.4 118.2, 119.8 119.8 Z" fill="#FFFFFF" fill-opacity="0.11"/>
  <circle cx="176" cy="80" r="42" fill="url(#{safe_prefix}-sn)" stroke="url(#{safe_prefix}-hi)" stroke-width="1.2"/>
  <path d="M 151.2 62.9 A 28.7 28.7 0 0 1 178.8 50.8" fill="none" stroke="#FFFFFF" stroke-opacity="0.38" stroke-width="3.1" stroke-linecap="round"/>
  <path d="M 114.8 133.5 C 119.1 133.5, 122.5 136.9, 122.5 141.2 L 122.5 176.0 C 122.5 199.5, 103.5 218.5, 80.0 218.5 C 56.5 218.5, 37.5 199.5, 37.5 176.0 C 37.5 152.5, 56.5 133.5, 80.0 133.5 Z" fill="url(#{safe_prefix}-vp)" stroke="url(#{safe_prefix}-hi)" stroke-width="1.2"/>
  <path d="M 56.3 178.8 A 24.3 24.3 0 0 0 80.6 201.9" fill="none" stroke="#FFFFFF" stroke-opacity="0.46" stroke-width="4.0" stroke-linecap="round"/>
  <path d="M 142.5 133.5 L 163.5 133.5 C 194 133.5, 218.5 158, 218.5 188.5 L 218.5 209.5 C 218.5 214.5, 214.5 218.5, 209.5 218.5 L 188.5 218.5 C 158 218.5, 133.5 194, 133.5 163.5 L 133.5 142.5 C 133.5 137.5, 137.5 133.5, 142.5 133.5 Z" fill="url(#{safe_prefix}-br)" stroke="url(#{safe_prefix}-hi)" stroke-width="1.2"/>
  <path d="M 136.2 136.2 C 137.8 134.6, 140.1 133.5, 142.5 133.5 L 163.5 133.5 C 194 133.5, 218.5 158, 218.5 188.5 L 218.5 209.5 C 218.5 211.9, 217.4 214.2, 215.8 215.8 Z" fill="#FFFFFF" fill-opacity="0.11"/>"""


def build_icon_svg(size: int = _ICON_SVG_SIZE) -> str:
    """Build standalone editable SVG for the KrautControl Grow Quad icon."""
    valid_size = _validate_positive_dim(size, label="size")
    inner = build_grow_quad_inner("kc-icon")
    aria_label = _escape_xml_attr("KrautControl icon")
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{valid_size}" height="{valid_size}" '
        f'viewBox="0 0 256 256" role="img" aria-label="{aria_label}">\n'
        f"{inner}\n"
        "</svg>\n"
    )


def _build_mini_leaf_path(x: float, y: float, *, fill: str) -> str:
    """Build a 12x12 miniature botanical leaf path anchored at ``(x, y)``."""
    return (
        f'<path d="M {x + 1.5:.1f} {y:.1f} H {x + 4.5:.1f} '
        f"C {x + 8.6:.1f} {y:.1f}, {x + 12:.1f} {y + 3.4:.1f}, {x + 12:.1f} {y + 7.5:.1f} "
        f"V {y + 10.5:.1f} C {x + 12:.1f} {y + 11.3:.1f}, {x + 11.3:.1f} {y + 12:.1f}, "
        f"{x + 10.5:.1f} {y + 12:.1f} H {x + 7.5:.1f} C {x + 3.4:.1f} {y + 12:.1f}, "
        f"{x:.1f} {y + 8.6:.1f}, {x:.1f} {y + 4.5:.1f} V {y + 1.5:.1f} "
        f'C {x:.1f} {y + 0.7:.1f}, {x + 0.7:.1f} {y:.1f}, {x + 1.5:.1f} {y:.1f} Z" '
        f'fill="{fill}"/>'
    )


def build_mini_quad_glyph(kind: MiniGlyphKind, x: float, y: float) -> str:
    """Build a 12x12 miniature Grow-Quad primitive anchored at ``(x, y)``."""
    fx = _validate_finite_coord(x, label="x")
    fy = _validate_finite_coord(y, label="y")
    if kind == "leaf_tl":
        return _build_mini_leaf_path(fx, fy, fill="#22C55E")
    if kind == "sun":
        return f'<circle cx="{fx + 6:.1f}" cy="{fy + 6:.1f}" r="5.8" fill="#F59E0B"/>'
    if kind == "drop":
        return (
            f'<path d="M {fx + 10.5:.1f} {fy:.1f} C {fx + 11.3:.1f} {fy:.1f}, '
            f"{fx + 12:.1f} {fy + 0.7:.1f}, {fx + 12:.1f} {fy + 1.5:.1f} V {fy + 6:.1f} "
            f"C {fx + 12:.1f} {fy + 9.3:.1f}, {fx + 9.3:.1f} {fy + 12:.1f}, "
            f"{fx + 6:.1f} {fy + 12:.1f} C {fx + 2.7:.1f} {fy + 12:.1f}, "
            f"{fx:.1f} {fy + 9.3:.1f}, {fx:.1f} {fy + 6:.1f} "
            f'C {fx:.1f} {fy + 2.7:.1f}, {fx + 2.7:.1f} {fy:.1f}, {fx + 6:.1f} {fy:.1f} Z" '
            'fill="#38BDF8"/>'
        )
    if kind == "leaf_br":
        return _build_mini_leaf_path(fx, fy, fill="#34D399")
    raise ValueError(f"Unsupported mini glyph kind: {kind!r}")


def _render_bento_tile(
    *,
    x: int,
    y: int,
    glyph: MiniGlyphKind,
    title: str,
    unit: str,
    palette: BannerPalette,
    chart_lines: tuple[str, ...],
) -> str:
    """Render a single framed Bento physics tile anchored at ``(x, y)``."""
    w = TILE_W
    h = TILE_H
    sans = _escape_xml_attr(SANS_FONT)
    mono = _escape_xml_attr(MONO_FONT)
    # Inset stroke by half stroke-width (0.6px) so outer edges sit strictly on [0, w] x [0, h].
    tile_rect = (
        f'<rect x="0.6" y="0.6" width="{w - 1.2:.1f}" height="{h - 1.2:.1f}" '
        f'rx="13.4" fill="{palette.tile_bg}" stroke="{palette.tile_border}" stroke-width="1.2"/>'
    )
    body = "\n".join(f"    {line}" for line in chart_lines)
    return (
        f'  <g transform="translate({x}, {y})">\n'
        f"    {tile_rect}\n"
        f"    {build_mini_quad_glyph(glyph, 14, 15)}\n"
        f'    <text x="32" y="26.5" font-family="{sans}" font-weight="600" '
        f'font-size="16.5" letter-spacing="-0.2" fill="{palette.tile_title}">'
        f"{_escape_xml_text(title)}</text>\n"
        f'    <text x="{w - 15}" y="25.5" text-anchor="end" font-family="{mono}" '
        f'font-size="10.5" fill="{palette.tile_unit}">{_escape_xml_text(unit)}</text>\n'
        f"{body}\n"
        "  </g>"
    )


def build_bento_tiles(pid: str, palette: BannerPalette) -> str:
    """Build the 2x2 visual-first physics Bento tiles flush to the top, right, and bottom edges."""
    safe_pid = _validate_svg_id_prefix(pid, label="pid")
    x0 = BENTO_X0
    x1 = BENTO_X0 + TILE_W + TILE_GAP
    y0 = BENTO_Y0
    y1 = BENTO_Y0 + TILE_H + TILE_GAP
    w = TILE_W
    cw = w - 28
    now_x = round(w * 0.52)

    defs = f"""  <defs>
    <linearGradient id="{safe_pid}-va" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#22C55E" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#22C55E" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="{safe_pid}-da" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#F59E0B" stop-opacity="0.02"/>
    </linearGradient>
    <linearGradient id="{safe_pid}-ia" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="{safe_pid}-ha" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#34D399" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#34D399" stop-opacity="0"/>
    </linearGradient>
  </defs>"""

    tiles = (
        _render_bento_tile(
            x=x0,
            y=y0,
            glyph="leaf_tl",
            title="Leaf VPD",
            unit="kPa",
            palette=palette,
            chart_lines=(
                f'<rect x="14" y="49" width="{cw}" height="18" rx="3" '
                'fill="#22C55E" fill-opacity="0.11"/>',
                f'<path d="M 16 64 C 42 62, 58 52, 84 55 C 110 58, 128 63, {w - 19} 56 '
                f'L {w - 19} 78 L 16 78 Z" fill="url(#{safe_pid}-va)"/>',
                f'<path d="M 16 64 C 42 62, 58 52, 84 55 C 110 58, 128 63, {w - 19} 56" '
                'fill="none" stroke="#22C55E" stroke-width="2.2" stroke-linecap="round"/>',
                f'<circle cx="{w - 19}" cy="56" r="3.2" fill="#4ADE80"/>',
            ),
        ),
        _render_bento_tile(
            x=x1,
            y=y0,
            glyph="sun",
            title="Lighting",
            unit="DLI",
            palette=palette,
            chart_lines=(
                f'<line x1="14" y1="76" x2="{w - 14}" y2="76" '
                f'stroke="{palette.grid_line}" stroke-width="1.2"/>',
                f'<path d="M 16 76 L 38 76 L 52 48 L {w - 53} 48 L {w - 39} 76 '
                f'L {w - 16} 76 Z" fill="url(#{safe_pid}-da)"/>',
                f'<path d="M 16 76 L 38 76 L 52 48 L {w - 53} 48 L {w - 39} 76 L {w - 16} 76" '
                'fill="none" stroke="#F59E0B" stroke-width="2.2" '
                'stroke-linecap="round" stroke-linejoin="round"/>',
                f'<line x1="{now_x}" y1="43" x2="{now_x}" y2="78" '
                f'stroke="{palette.tile_title}" stroke-opacity="0.4" '
                'stroke-width="1.2" stroke-dasharray="2 2"/>',
                f'<circle cx="{now_x}" cy="48" r="3.2" fill="#FBBF24"/>',
            ),
        ),
        _render_bento_tile(
            x=x0,
            y=y1,
            glyph="drop",
            title="Irrigation",
            unit="VWC",
            palette=palette,
            chart_lines=(
                f'<line x1="14" y1="76" x2="{w - 14}" y2="76" '
                f'stroke="{palette.grid_line}" stroke-width="1.2"/>',
                f'<path d="M 16 71 L 34 62 L 48 64 L 54 53 L 68 55 L 75 47 '
                f'C 100 52, 130 63, {w - 19} 68 L {w - 19} 76 L 16 76 Z" '
                f'fill="url(#{safe_pid}-ia)"/>',
                f'<path d="M 16 71 L 34 62 L 48 64 L 54 53 L 68 55 L 75 47 '
                f'C 100 52, 130 63, {w - 19} 68" fill="none" stroke="#38BDF8" '
                'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
                f'<circle cx="{w - 19}" cy="68" r="3.2" fill="#38BDF8"/>',
            ),
        ),
        _render_bento_tile(
            x=x1,
            y=y1,
            glyph="leaf_br",
            title="60/60 Drying",
            unit="RH",
            palette=palette,
            chart_lines=(
                f'<line x1="14" y1="66" x2="{w - 14}" y2="66" stroke="#34D399" '
                'stroke-opacity="0.38" stroke-width="1.2" stroke-dasharray="3 4"/>',
                f'<path d="M 16 46 C 46 48, 74 64, 114 65.5 C 134 66, 146 66, {w - 19} 66 '
                f'L {w - 19} 78 L 16 78 Z" fill="url(#{safe_pid}-ha)"/>',
                f'<path d="M 16 46 C 46 48, 74 64, 114 65.5 C 134 66, 146 66, {w - 19} 66" '
                'fill="none" stroke="#34D399" stroke-width="2.2" stroke-linecap="round"/>',
                f'<circle cx="{w - 19}" cy="66" r="3.2" fill="#34D399"/>',
            ),
        ),
    )
    return "\n".join((defs, *tiles))


def build_banner_svg(*, dark: bool) -> str:
    """Build editable SVG for the zero-padding frameless KrautControl banner."""
    palette = DARK_PALETTE if dark else LIGHT_PALETTE
    pid = "kc-d" if dark else "kc-l"
    icon_scale = ICON_SIZE_IN_BANNER / 256.0
    icon_inner = build_grow_quad_inner(f"{pid}-ico")
    tiles_svg = build_bento_tiles(pid, palette)
    sans = _escape_xml_attr(SANS_FONT)
    mono = _escape_xml_attr(MONO_FONT)
    aria_label = _escape_xml_attr("KrautControl banner")
    kicker = _escape_xml_text("HOME ASSISTANT INTEGRATION")
    subtitle = _escape_xml_text("Physics-aware growbox control from seedling to jar.")

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{BANNER_W}" height="{BANNER_H}" '
        f'viewBox="0 0 {BANNER_W} {BANNER_H}" role="img" aria-label="{aria_label}">\n'
        f'  <g transform="translate(0, {ICON_Y_IN_BANNER:.1f}) scale({icon_scale:.6f})">\n'
        f"{icon_inner}\n"
        "  </g>\n"
        f'  <text x="{WORDMARK_X:.1f}" y="44" font-family="{mono}" font-weight="700" '
        f'font-size="11" letter-spacing="1.5" fill="{palette.kicker}">{kicker}</text>\n'
        f'  <text x="{WORDMARK_X - 2:.1f}" y="114" font-family="{sans}" font-weight="600" '
        f'font-size="72" letter-spacing="-1.8"><tspan fill="{palette.ink}">Kraut</tspan>'
        f'<tspan fill="{palette.accent}">Control</tspan></text>\n'
        f'  <text x="{WORDMARK_X:.1f}" y="153" font-family="{sans}" font-weight="500" '
        f'font-size="18.5" fill="{palette.subtitle}">{subtitle}</text>\n'
        f"{tiles_svg}\n"
        "</svg>\n"
    )


def _check_directory_chain(directory: Path, *, repo_root: Path) -> None:
    """Reject symlinked or non-directory path segments under ``repo_root`` (or at ``directory``)."""
    try:
        rel_parts = directory.relative_to(repo_root).parts
    except ValueError:
        rel_parts = ()

    candidates = (
        tuple(repo_root.joinpath(*rel_parts[: idx + 1]) for idx in range(len(rel_parts)))
        if rel_parts
        else (directory,)
    )
    for candidate in candidates:
        try:
            st = candidate.lstat()
        except FileNotFoundError:
            return
        except OSError as exc:
            raise BrandAssetError(
                f"Cannot inspect directory {_display_path(candidate, repo_root)}: {exc}"
            ) from exc
        if stat.S_ISLNK(st.st_mode):
            raise BrandAssetError(
                f"{_display_path(candidate, repo_root)} is a symlink; expected a directory"
            )
        if not stat.S_ISDIR(st.st_mode):
            raise BrandAssetError(f"{_display_path(candidate, repo_root)} is not a directory")


def _ensure_safe_directory(directory: Path, *, repo_root: Path) -> None:
    """Validate target directory segments without following symlinks and create missing dirs."""
    _check_directory_chain(directory, repo_root=repo_root)
    try:
        directory.mkdir(mode=_DIR_MODE, parents=True, exist_ok=True)
    except OSError as exc:
        raise BrandAssetError(
            f"Failed to create directory {_display_path(directory, repo_root)}: {exc}"
        ) from exc


def _inspect_target_file(path: Path, *, repo_root: Path) -> os.stat_result | None:
    """Inspect ``path`` with ``lstat()``; reject symlinks and non-regular files."""
    rel = _display_path(path, repo_root)
    try:
        st = path.lstat()
    except FileNotFoundError:
        return None
    except OSError as exc:
        raise BrandAssetError(f"Cannot inspect {rel}: {exc}") from exc
    if stat.S_ISLNK(st.st_mode):
        raise BrandAssetError(f"{rel} is a symlink; expected a regular file")
    if not stat.S_ISREG(st.st_mode):
        raise BrandAssetError(f"{rel} is not a regular file")
    return st


def _write_bytes_atomically(output_path: Path, content: bytes, *, repo_root: Path) -> None:
    """Atomically write ``content`` to a regular file via ``tools._atomic_io.write_bytes_atomic``."""
    _ensure_safe_directory(output_path.parent, repo_root=repo_root)
    _inspect_target_file(output_path, repo_root=repo_root)
    rel = _display_path(output_path, repo_root)
    try:
        write_bytes_atomic(output_path, content)
    except OSError as exc:
        raise BrandAssetError(f"Failed to write {rel}: {exc}") from exc


def _read_bytes_nofollow(path: Path) -> bytes:
    """Read raw bytes without following symlinks on platforms supporting ``O_NOFOLLOW``."""
    with os.fdopen(os.open(path, os.O_RDONLY | _O_NOFOLLOW | _O_BINARY), "rb") as fh:
        return fh.read()


def _check_asset(asset: GeneratedAsset, *, repo_root: Path) -> str | None:
    """Return an error string if ``asset`` is missing, unsafe, unreadable, or out of sync."""
    rel = _display_path(asset.path, repo_root)
    try:
        _check_directory_chain(asset.path.parent, repo_root=repo_root)
        st = _inspect_target_file(asset.path, repo_root=repo_root)
    except BrandAssetError as exc:
        return str(exc)
    if st is None:
        return f"{rel} is missing (run `make brand-assets`)"
    try:
        current = _read_bytes_nofollow(asset.path)
    except OSError as exc:
        return f"Failed to read {rel}: {exc}"
    if current != asset.content:
        return f"{rel} is out of sync (run `make brand-assets`)"
    return None


def _warn_if_non_macos() -> None:
    """Warn on non-macOS hosts where banner font metrics may differ from Avenir Next / Menlo."""
    if sys.platform != "darwin":
        print(
            "WARNING: generate_brand_assets.py targets macOS 'Avenir Next' and 'Menlo' "
            "font metrics; fallback fonts on this platform may shift banner text spacing.",
            file=sys.stderr,
        )


def build_all_assets(scale: float = 1.0, *, svg_only: bool = False) -> tuple[GeneratedAsset, ...]:
    """Build, validate, and optionally rasterize all brand SVG and PNG assets in memory."""
    validated_scale = _validate_scale(scale)
    assets: list[GeneratedAsset] = []

    # 1. Standalone full-bleed Grow Quad icon SVG + Home Assistant 256/512 PNGs
    icon_svg = build_icon_svg(_ICON_SVG_SIZE)
    validate_svg(icon_svg, "logo-icon.svg")
    assets.append(
        GeneratedAsset(
            path=BRAND_SVG_DIR / "logo-icon.svg",
            content=_encode_utf8_lf(icon_svg, label="logo-icon.svg"),
        )
    )

    if not svg_only:
        with render_svg_to_image(icon_svg, width=256, height=256) as im_256:
            assert_zero_padding(im_256, "icon.png")
            png_256 = _encode_png_bytes(im_256)
            size_256 = im_256.size
        with render_svg_to_image(icon_svg, width=512, height=512) as im_512:
            assert_zero_padding(im_512, "icon@2x.png")
            png_512 = _encode_png_bytes(im_512)
            size_512 = im_512.size

        for name, payload, dims in (
            ("icon.png", png_256, size_256),
            ("icon@2x.png", png_512, size_512),
            ("logo.png", png_256, size_256),
            ("logo@2x.png", png_512, size_512),
        ):
            assets.append(
                GeneratedAsset(
                    path=HA_BRAND_DIR / name,
                    content=payload,
                    detail=f"{dims[0]}x{dims[1]}, RGBA",
                )
            )

    # 2. Frameless Light & Dark README banners — exact zero-padding SVG viewBox + Retina PNGs
    png_w = round(BANNER_W * BANNER_PNG_BASE_SCALE * validated_scale)
    png_h = round(BANNER_H * BANNER_PNG_BASE_SCALE * validated_scale)

    for stem, is_dark in (
        ("logo-banner", False),
        ("logo-banner-dark", True),
    ):
        banner_svg = build_banner_svg(dark=is_dark)
        validate_svg(banner_svg, f"{stem}.svg")
        assets.append(
            GeneratedAsset(
                path=BRAND_SVG_DIR / f"{stem}.svg",
                content=_encode_utf8_lf(banner_svg, label=f"{stem}.svg"),
            )
        )

        if not svg_only:
            with render_svg_to_image(banner_svg, width=BANNER_W, height=BANNER_H) as png_1x:
                assert_zero_padding(png_1x, f"{stem}.svg (1x)")

            with render_svg_to_image(banner_svg, width=png_w, height=png_h) as png_im:
                assert_zero_padding(png_im, f"{stem}.png")
                banner_png = _encode_png_bytes(png_im)
                banner_dims = png_im.size

            assets.append(
                GeneratedAsset(
                    path=DOCS_IMAGES_DIR / f"{stem}.png",
                    content=banner_png,
                    detail=f"{banner_dims[0]}x{banner_dims[1]}, RGBA",
                )
            )

    return tuple(assets)


def generate_all(scale: float = 1.0, *, svg_only: bool = False) -> None:
    """Write SVG source files and optionally rasterize brand/banner PNG assets atomically."""
    if not svg_only:
        _warn_if_non_macos()
    assets = build_all_assets(scale=scale, svg_only=svg_only)

    # Pre-validate all targets before mutating disk so an unsafe path aborts with zero writes.
    for asset in assets:
        _check_directory_chain(asset.path.parent, repo_root=REPO_ROOT)
        _inspect_target_file(asset.path, repo_root=REPO_ROOT)

    for asset in assets:
        _write_bytes_atomically(asset.path, asset.content, repo_root=REPO_ROOT)
        rel = _display_path(asset.path, REPO_ROOT)
        if asset.detail is not None:
            print(f"Wrote {rel} ({asset.detail})")
        else:
            print(f"Wrote {rel}")


def check_all(scale: float = 1.0, *, svg_only: bool = False) -> list[str]:
    """Verify every generated brand SVG (and PNG unless ``svg_only``) matches disk byte-for-byte."""
    if not svg_only:
        _warn_if_non_macos()
    assets = build_all_assets(scale=scale, svg_only=svg_only)
    errors: list[str] = []
    for asset in assets:
        err = _check_asset(asset, repo_root=REPO_ROOT)
        if err is not None:
            errors.append(err)
    return errors


def _parse_scale_arg(raw: str) -> float:
    """Argparse type converter enforcing finite, bounded ``--scale`` multipliers."""
    try:
        return _validate_scale(float(raw))
    except ValueError as exc:
        raise argparse.ArgumentTypeError(str(exc)) from exc


def _build_parser() -> argparse.ArgumentParser:
    """Build a strict CLI parser supporting ``--scale``, ``--check``, ``--svg-only``, and ``--help``."""
    # Disable prefix abbreviation so partial flags like ``--sc`` or ``--ch`` fail explicitly.
    parser = argparse.ArgumentParser(
        description="Generate KrautControl brand SVGs and PNGs.",
        allow_abbrev=False,
    )
    parser.add_argument(
        "--scale",
        type=_parse_scale_arg,
        default=1.0,
        help=(
            "Banner PNG export multiplier between "
            f"{_MIN_SCALE} and {_MAX_SCALE} (default: 1.0 -> 2096x384 Retina; e.g. 2.0 for 4K)."
        ),
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify generated brand SVGs and PNGs are in sync without modifying any files.",
    )
    parser.add_argument(
        "--svg-only",
        action="store_true",
        help="Generate or check only editable SVG sources (skips rsvg-convert PNG rasterization).",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint to generate or verify KrautControl brand SVGs and PNGs."""
    args = _build_parser().parse_args(argv, namespace=_CliArgs())
    try:
        if args.check:
            errors = check_all(scale=args.scale, svg_only=args.svg_only)
            if errors:
                for err in errors:
                    print(f"ERROR: {err}", file=sys.stderr)
                return _EXIT_ERROR
            scope = "SVG" if args.svg_only else "brand"
            print(f"OK: all {scope} assets are in sync.")
            return _EXIT_OK
        generate_all(scale=args.scale, svg_only=args.svg_only)
    except BrandAssetError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return _EXIT_ERROR
    return _EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
