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
"""

from __future__ import annotations

import argparse
import io
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[1]
DOCS_IMAGES_DIR = REPO_ROOT / "docs" / "images"
BRAND_SVG_DIR = DOCS_IMAGES_DIR / "brand"
HA_BRAND_DIR = REPO_ROOT / "custom_components" / "kraut_control" / "brand"

# Frameless banner geometry (exact outer bounds [0, 1048] x [0, 192], zero outer padding).
BANNER_W = 1048
BANNER_H = 192
BANNER_PNG_BASE_SCALE = 2.0  # 2096x384 Retina PNG at --scale 1.0

ICON_SIZE_IN_BANNER = 150.0
ICON_Y_IN_BANNER = (BANNER_H - ICON_SIZE_IN_BANNER) / 2.0  # 21.0
WORDMARK_X = 188.0

TILE_W = 180
TILE_H = 90
TILE_GAP = 12
BENTO_X0 = BANNER_W - (2 * TILE_W + TILE_GAP)  # 676
BENTO_Y0 = 0

SANS_FONT = "Avenir Next, -apple-system, 'Segoe UI', system-ui, sans-serif"
MONO_FONT = "Menlo, ui-monospace, SFMono-Regular, monospace"


@dataclass(frozen=True)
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


LIGHT_PALETTE = BannerPalette(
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

DARK_PALETTE = BannerPalette(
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


def render_svg_to_image(
    svg: str,
    width: int | None = None,
    height: int | None = None,
) -> Image.Image:
    """Rasterize an SVG string to an RGBA Pillow image via ``rsvg-convert``."""
    cmd = ["rsvg-convert", "-f", "png"]
    if width is not None:
        cmd.extend(["-w", str(width)])
    if height is not None:
        cmd.extend(["-h", str(height)])
    proc = subprocess.run(cmd, input=svg.encode("utf-8"), capture_output=True, check=True)
    return Image.open(io.BytesIO(proc.stdout)).convert("RGBA")


def assert_zero_padding(im: Image.Image, label: str) -> None:
    """Verify the rendered RGBA image touches all four outer edges with no transparent border."""
    bbox = im.getbbox()
    expected = (0, 0, im.width, im.height)
    if bbox != expected:
        msg = f"{label} has unexpected transparent margin: bbox={bbox}, expected={expected}"
        raise RuntimeError(msg)


def build_grow_quad_inner(prefix: str = "kc") -> str:
    """Build the full-bleed Modular Grow Quad icon (exact 0..256 space, zero outer padding).

    Four balanced geometric primitives inside a continuous dark obsidian squircle:
      - Top-Left: emerald botanical leaf (climate / plant canopy)
      - Top-Right: warm amber sun circle (lighting / DLI)
      - Bottom-Left: sky-cyan droplet (substrate / irrigation / VPD moisture)
      - Bottom-Right: mint botanical leaf (60/60 drying & curing)
    """
    return f"""  <defs>
    <linearGradient id="{prefix}-bg" x1="15%" y1="0%" x2="85%" y2="100%">
      <stop offset="0%" stop-color="#161E19"/>
      <stop offset="55%" stop-color="#0E1310"/>
      <stop offset="100%" stop-color="#080B09"/>
    </linearGradient>
    <radialGradient id="{prefix}-gtl" cx="32%" cy="32%" r="34%">
      <stop offset="0%" stop-color="#22C55E" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#22C55E" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="{prefix}-gtr" cx="68%" cy="32%" r="32%">
      <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.11"/>
      <stop offset="100%" stop-color="#F59E0B" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="{prefix}-gbl" cx="32%" cy="68%" r="32%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="{prefix}-gbr" cx="68%" cy="68%" r="34%">
      <stop offset="0%" stop-color="#10B981" stop-opacity="0.11"/>
      <stop offset="100%" stop-color="#10B981" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="{prefix}-rim" x1="25%" y1="0%" x2="75%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.28"/>
      <stop offset="35%" stop-color="#6EE7B7" stop-opacity="0.18"/>
      <stop offset="75%" stop-color="#2A3931" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0.20"/>
    </linearGradient>
    <linearGradient id="{prefix}-tl" x1="10%" y1="10%" x2="90%" y2="90%">
      <stop offset="0%" stop-color="#6EE7B7"/>
      <stop offset="45%" stop-color="#22C55E"/>
      <stop offset="100%" stop-color="#15803D"/>
    </linearGradient>
    <linearGradient id="{prefix}-br" x1="10%" y1="10%" x2="90%" y2="90%">
      <stop offset="0%" stop-color="#A7F3D0"/>
      <stop offset="48%" stop-color="#34D399"/>
      <stop offset="100%" stop-color="#059669"/>
    </linearGradient>
    <linearGradient id="{prefix}-sn" x1="15%" y1="10%" x2="85%" y2="90%">
      <stop offset="0%" stop-color="#FDE68A"/>
      <stop offset="42%" stop-color="#FBBF24"/>
      <stop offset="100%" stop-color="#D97706"/>
    </linearGradient>
    <linearGradient id="{prefix}-vp" x1="15%" y1="10%" x2="85%" y2="90%">
      <stop offset="0%" stop-color="#BAE6FD"/>
      <stop offset="44%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#0284C7"/>
    </linearGradient>
    <linearGradient id="{prefix}-hi" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.42"/>
      <stop offset="48%" stop-color="#FFFFFF" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.16"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{prefix}-bg)"/>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{prefix}-gtl)"/>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{prefix}-gtr)"/>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{prefix}-gbl)"/>
  <rect x="0" y="0" width="256" height="256" rx="60" fill="url(#{prefix}-gbr)"/>
  <rect x="5.5" y="5.5" width="245" height="245" rx="54.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.045" stroke-width="1.1"/>
  <rect x="0.9" y="0.9" width="254.2" height="254.2" rx="59.1" fill="none" stroke="url(#{prefix}-rim)" stroke-width="1.8"/>
  <path d="M 46.5 37.5 L 67.5 37.5 C 98 37.5, 122.5 62, 122.5 92.5 L 122.5 113.5 C 122.5 118.5, 118.5 122.5, 113.5 122.5 L 92.5 122.5 C 62 122.5, 37.5 98, 37.5 67.5 L 37.5 46.5 C 37.5 41.5, 41.5 37.5, 46.5 37.5 Z" fill="url(#{prefix}-tl)" stroke="url(#{prefix}-hi)" stroke-width="1.2"/>
  <path d="M 40.2 40.2 C 41.8 38.6, 44.1 37.5, 46.5 37.5 L 67.5 37.5 C 98 37.5, 122.5 62, 122.5 92.5 L 122.5 113.5 C 122.5 115.9, 121.4 118.2, 119.8 119.8 Z" fill="#FFFFFF" fill-opacity="0.11"/>
  <circle cx="176" cy="80" r="42" fill="url(#{prefix}-sn)" stroke="url(#{prefix}-hi)" stroke-width="1.2"/>
  <path d="M 151.2 62.9 A 28.7 28.7 0 0 1 178.8 50.8" fill="none" stroke="#FFFFFF" stroke-opacity="0.38" stroke-width="3.1" stroke-linecap="round"/>
  <path d="M 114.8 133.5 C 119.1 133.5, 122.5 136.9, 122.5 141.2 L 122.5 176.0 C 122.5 199.5, 103.5 218.5, 80.0 218.5 C 56.5 218.5, 37.5 199.5, 37.5 176.0 C 37.5 152.5, 56.5 133.5, 80.0 133.5 Z" fill="url(#{prefix}-vp)" stroke="url(#{prefix}-hi)" stroke-width="1.2"/>
  <path d="M 56.3 178.8 A 24.3 24.3 0 0 0 80.6 201.9" fill="none" stroke="#FFFFFF" stroke-opacity="0.46" stroke-width="4.0" stroke-linecap="round"/>
  <path d="M 142.5 133.5 L 163.5 133.5 C 194 133.5, 218.5 158, 218.5 188.5 L 218.5 209.5 C 218.5 214.5, 214.5 218.5, 209.5 218.5 L 188.5 218.5 C 158 218.5, 133.5 194, 133.5 163.5 L 133.5 142.5 C 133.5 137.5, 137.5 133.5, 142.5 133.5 Z" fill="url(#{prefix}-br)" stroke="url(#{prefix}-hi)" stroke-width="1.2"/>
  <path d="M 136.2 136.2 C 137.8 134.6, 140.1 133.5, 142.5 133.5 L 163.5 133.5 C 194 133.5, 218.5 158, 218.5 188.5 L 218.5 209.5 C 218.5 211.9, 217.4 214.2, 215.8 215.8 Z" fill="#FFFFFF" fill-opacity="0.11"/>"""


def build_icon_svg(size: int = 512) -> str:
    """Build standalone editable SVG for the KrautControl Grow Quad icon."""
    inner = build_grow_quad_inner("kc-icon")
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" '
        'viewBox="0 0 256 256" role="img" aria-label="KrautControl icon">\n'
        f"{inner}\n"
        "</svg>\n"
    )


def build_mini_quad_glyph(kind: str, x: float, y: float) -> str:
    """Build a 12x12 miniature Grow-Quad primitive anchored at (x, y)."""
    if kind == "leaf_tl":
        return (
            f'<path d="M {x + 1.5:.1f} {y:.1f} H {x + 4.5:.1f} '
            f"C {x + 8.6:.1f} {y:.1f}, {x + 12:.1f} {y + 3.4:.1f}, {x + 12:.1f} {y + 7.5:.1f} "
            f"V {y + 10.5:.1f} C {x + 12:.1f} {y + 11.3:.1f}, {x + 11.3:.1f} {y + 12:.1f}, "
            f"{x + 10.5:.1f} {y + 12:.1f} H {x + 7.5:.1f} C {x + 3.4:.1f} {y + 12:.1f}, "
            f"{x:.1f} {y + 8.6:.1f}, {x:.1f} {y + 4.5:.1f} V {y + 1.5:.1f} "
            f'C {x:.1f} {y + 0.7:.1f}, {x + 0.7:.1f} {y:.1f}, {x + 1.5:.1f} {y:.1f} Z" '
            'fill="#22C55E"/>'
        )
    if kind == "sun":
        return f'<circle cx="{x + 6:.1f}" cy="{y + 6:.1f}" r="5.8" fill="#F59E0B"/>'
    if kind == "drop":
        return (
            f'<path d="M {x + 10.5:.1f} {y:.1f} C {x + 11.3:.1f} {y:.1f}, '
            f"{x + 12:.1f} {y + 0.7:.1f}, {x + 12:.1f} {y + 1.5:.1f} V {y + 6:.1f} "
            f"C {x + 12:.1f} {y + 9.3:.1f}, {x + 9.3:.1f} {y + 12:.1f}, {x + 6:.1f} {y + 12:.1f} "
            f"C {x + 2.7:.1f} {y + 12:.1f}, {x:.1f} {y + 9.3:.1f}, {x:.1f} {y + 6:.1f} "
            f'C {x:.1f} {y + 2.7:.1f}, {x + 2.7:.1f} {y:.1f}, {x + 6:.1f} {y:.1f} Z" '
            'fill="#38BDF8"/>'
        )
    return (
        f'<path d="M {x + 1.5:.1f} {y:.1f} H {x + 4.5:.1f} '
        f"C {x + 8.6:.1f} {y:.1f}, {x + 12:.1f} {y + 3.4:.1f}, {x + 12:.1f} {y + 7.5:.1f} "
        f"V {y + 10.5:.1f} C {x + 12:.1f} {y + 11.3:.1f}, {x + 11.3:.1f} {y + 12:.1f}, "
        f"{x + 10.5:.1f} {y + 12:.1f} H {x + 7.5:.1f} C {x + 3.4:.1f} {y + 12:.1f}, "
        f"{x:.1f} {y + 8.6:.1f}, {x:.1f} {y + 4.5:.1f} V {y + 1.5:.1f} "
        f'C {x:.1f} {y + 0.7:.1f}, {x + 0.7:.1f} {y:.1f}, {x + 1.5:.1f} {y:.1f} Z" '
        'fill="#34D399"/>'
    )


def build_bento_tiles(pid: str, palette: BannerPalette) -> str:
    """Build the 2x2 visual-first physics Bento tiles flush to the top, right, and bottom edges.

    Each tile uses an inset stroke (``x=0.6, y=0.6, width=w-1.2, height=h-1.2``) so its
    rendered outer stroke sits strictly on ``[0, TILE_W] x [0, TILE_H]`` without overhang.
    """
    x0 = BENTO_X0
    x1 = BENTO_X0 + TILE_W + TILE_GAP
    y0 = BENTO_Y0
    y1 = BENTO_Y0 + TILE_H + TILE_GAP
    w = TILE_W
    h = TILE_H
    cw = w - 28
    now_x = round(w * 0.52)

    tile_rect = (
        f'<rect x="0.6" y="0.6" width="{w - 1.2:.1f}" height="{h - 1.2:.1f}" '
        f'rx="13.4" fill="{palette.tile_bg}" stroke="{palette.tile_border}" stroke-width="1.2"/>'
    )

    return f"""  <defs>
    <linearGradient id="{pid}-va" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#22C55E" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#22C55E" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="{pid}-da" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#F59E0B" stop-opacity="0.02"/>
    </linearGradient>
    <linearGradient id="{pid}-ia" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="{pid}-ha" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#34D399" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#34D399" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <g transform="translate({x0}, {y0})">
    {tile_rect}
    {build_mini_quad_glyph("leaf_tl", 14, 15)}
    <text x="32" y="26.5" font-family="{SANS_FONT}" font-weight="600" font-size="16.5" letter-spacing="-0.2" fill="{palette.tile_title}">Leaf VPD</text>
    <text x="{w - 15}" y="25.5" text-anchor="end" font-family="{MONO_FONT}" font-size="10.5" fill="{palette.tile_unit}">kPa</text>
    <rect x="14" y="49" width="{cw}" height="18" rx="3" fill="#22C55E" fill-opacity="0.11"/>
    <path d="M 16 64 C 42 62, 58 52, 84 55 C 110 58, 128 63, {w - 19} 56 L {w - 19} 78 L 16 78 Z" fill="url(#{pid}-va)"/>
    <path d="M 16 64 C 42 62, 58 52, 84 55 C 110 58, 128 63, {w - 19} 56" fill="none" stroke="#22C55E" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="{w - 19}" cy="56" r="3.2" fill="#4ADE80"/>
  </g>
  <g transform="translate({x1}, {y0})">
    {tile_rect}
    {build_mini_quad_glyph("sun", 14, 15)}
    <text x="32" y="26.5" font-family="{SANS_FONT}" font-weight="600" font-size="16.5" letter-spacing="-0.2" fill="{palette.tile_title}">Lighting</text>
    <text x="{w - 15}" y="25.5" text-anchor="end" font-family="{MONO_FONT}" font-size="10.5" fill="{palette.tile_unit}">DLI</text>
    <line x1="14" y1="76" x2="{w - 14}" y2="76" stroke="{palette.grid_line}" stroke-width="1.2"/>
    <path d="M 16 76 L 38 76 L 52 48 L {w - 53} 48 L {w - 39} 76 L {w - 16} 76 Z" fill="url(#{pid}-da)"/>
    <path d="M 16 76 L 38 76 L 52 48 L {w - 53} 48 L {w - 39} 76 L {w - 16} 76" fill="none" stroke="#F59E0B" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    <line x1="{now_x}" y1="43" x2="{now_x}" y2="78" stroke="{palette.tile_title}" stroke-opacity="0.4" stroke-width="1.2" stroke-dasharray="2 2"/>
    <circle cx="{now_x}" cy="48" r="3.2" fill="#FBBF24"/>
  </g>
  <g transform="translate({x0}, {y1})">
    {tile_rect}
    {build_mini_quad_glyph("drop", 14, 15)}
    <text x="32" y="26.5" font-family="{SANS_FONT}" font-weight="600" font-size="16.5" letter-spacing="-0.2" fill="{palette.tile_title}">Irrigation</text>
    <text x="{w - 15}" y="25.5" text-anchor="end" font-family="{MONO_FONT}" font-size="10.5" fill="{palette.tile_unit}">VWC</text>
    <line x1="14" y1="76" x2="{w - 14}" y2="76" stroke="{palette.grid_line}" stroke-width="1.2"/>
    <path d="M 16 71 L 34 62 L 48 64 L 54 53 L 68 55 L 75 47 C 100 52, 130 63, {w - 19} 68 L {w - 19} 76 L 16 76 Z" fill="url(#{pid}-ia)"/>
    <path d="M 16 71 L 34 62 L 48 64 L 54 53 L 68 55 L 75 47 C 100 52, 130 63, {w - 19} 68" fill="none" stroke="#38BDF8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="{w - 19}" cy="68" r="3.2" fill="#38BDF8"/>
  </g>
  <g transform="translate({x1}, {y1})">
    {tile_rect}
    {build_mini_quad_glyph("leaf_br", 14, 15)}
    <text x="32" y="26.5" font-family="{SANS_FONT}" font-weight="600" font-size="16.5" letter-spacing="-0.2" fill="{palette.tile_title}">60/60 Drying</text>
    <text x="{w - 15}" y="25.5" text-anchor="end" font-family="{MONO_FONT}" font-size="10.5" fill="{palette.tile_unit}">RH</text>
    <line x1="14" y1="66" x2="{w - 14}" y2="66" stroke="#34D399" stroke-opacity="0.38" stroke-width="1.2" stroke-dasharray="3 4"/>
    <path d="M 16 46 C 46 48, 74 64, 114 65.5 C 134 66, 146 66, {w - 19} 66 L {w - 19} 78 L 16 78 Z" fill="url(#{pid}-ha)"/>
    <path d="M 16 46 C 46 48, 74 64, 114 65.5 C 134 66, 146 66, {w - 19} 66" fill="none" stroke="#34D399" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="{w - 19}" cy="66" r="3.2" fill="#34D399"/>
  </g>"""


def build_banner_svg(*, dark: bool) -> str:
    """Build editable SVG for the zero-padding frameless KrautControl banner."""
    palette = DARK_PALETTE if dark else LIGHT_PALETTE
    pid = f"kc-{'d' if dark else 'l'}"
    icon_scale = ICON_SIZE_IN_BANNER / 256.0
    icon_inner = build_grow_quad_inner(f"{pid}-ico")
    tiles_svg = build_bento_tiles(pid, palette)

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{BANNER_W}" height="{BANNER_H}" '
        f'viewBox="0 0 {BANNER_W} {BANNER_H}" role="img" aria-label="KrautControl banner">\n'
        f'  <g transform="translate(0, {ICON_Y_IN_BANNER:.1f}) scale({icon_scale:.6f})">\n'
        f"{icon_inner}\n"
        "  </g>\n"
        f'  <text x="{WORDMARK_X:.1f}" y="44" font-family="{MONO_FONT}" font-weight="700" '
        f'font-size="11" letter-spacing="1.5" fill="{palette.kicker}">HOME ASSISTANT INTEGRATION</text>\n'
        f'  <text x="{WORDMARK_X - 2:.1f}" y="114" font-family="{SANS_FONT}" font-weight="600" '
        f'font-size="72" letter-spacing="-1.8"><tspan fill="{palette.ink}">Kraut</tspan>'
        f'<tspan fill="{palette.accent}">Control</tspan></text>\n'
        f'  <text x="{WORDMARK_X:.1f}" y="153" font-family="{SANS_FONT}" font-weight="500" '
        f'font-size="18.5" fill="{palette.subtitle}">Physics-aware growbox control from seedling to jar.</text>\n'
        f"{tiles_svg}\n"
        "</svg>\n"
    )


def generate_all(scale: float = 1.0) -> None:
    """Write all SVG source files and rasterize all brand/banner PNG assets."""
    if sys.platform != "darwin":
        print(
            "WARNING: generate_brand_assets.py targets macOS 'Avenir Next' and 'Menlo' "
            "font metrics; fallback fonts on this platform may shift banner text spacing.",
            file=sys.stderr,
        )
    BRAND_SVG_DIR.mkdir(parents=True, exist_ok=True)
    HA_BRAND_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Standalone full-bleed Grow Quad icon SVG + Home Assistant 256/512 PNGs
    icon_svg = build_icon_svg(512)
    icon_svg_path = BRAND_SVG_DIR / "logo-icon.svg"
    icon_svg_path.write_text(icon_svg, encoding="utf-8")
    print(f"Wrote {icon_svg_path.relative_to(REPO_ROOT)}")

    im_256 = render_svg_to_image(icon_svg, width=256, height=256)
    im_512 = render_svg_to_image(icon_svg, width=512, height=512)
    assert_zero_padding(im_256, "icon.png")
    assert_zero_padding(im_512, "icon@2x.png")
    for name, im in (
        ("icon.png", im_256),
        ("icon@2x.png", im_512),
        ("logo.png", im_256),
        ("logo@2x.png", im_512),
    ):
        out_path = HA_BRAND_DIR / name
        im.save(out_path, format="PNG", optimize=True)
        print(f"Wrote {out_path.relative_to(REPO_ROOT)} ({im.size[0]}x{im.size[1]}, RGBA)")

    # 2. Frameless Light & Dark README banners — exact zero-padding SVG viewBox + Retina PNGs
    png_w = int(round(BANNER_W * BANNER_PNG_BASE_SCALE * scale))
    png_h = int(round(BANNER_H * BANNER_PNG_BASE_SCALE * scale))

    for stem, is_dark in (
        ("logo-banner", False),
        ("logo-banner-dark", True),
    ):
        banner_svg = build_banner_svg(dark=is_dark)
        svg_path = BRAND_SVG_DIR / f"{stem}.svg"
        svg_path.write_text(banner_svg, encoding="utf-8")
        print(f"Wrote {svg_path.relative_to(REPO_ROOT)}")

        png_1x = render_svg_to_image(banner_svg, width=BANNER_W, height=BANNER_H)
        assert_zero_padding(png_1x, f"{stem}.svg (1x)")

        png_im = render_svg_to_image(banner_svg, width=png_w, height=png_h)
        assert_zero_padding(png_im, f"{stem}.png")
        png_path = DOCS_IMAGES_DIR / f"{stem}.png"
        png_im.save(png_path, format="PNG", optimize=True)
        print(f"Wrote {png_path.relative_to(REPO_ROOT)} ({png_im.size[0]}x{png_im.size[1]}, RGBA)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate KrautControl brand SVGs and PNGs.")
    parser.add_argument(
        "--scale",
        type=float,
        default=1.0,
        help="Banner PNG export multiplier (default: 1.0 -> 2096x384 Retina; e.g. 2.0 for 4K).",
    )
    args = parser.parse_args()
    generate_all(scale=args.scale)


if __name__ == "__main__":
    main()
