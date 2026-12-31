#!/usr/bin/env node
/**
 * Generate unified Light/Dark-safe botanical & scientific SVG diagrams under
 * docs/images/guide/ for all handbook chapters (Ch. 00–15).
 *
 * Pulls symptom art, psychrometrics, and phase/substrate targets directly from
 * frontend/src/cards/field_guide/ (Single Source of Truth).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  FALLBACK_PHASES,
  FALLBACK_SUBSTRATES,
} from "../frontend/src/cards/field_guide/fallbacks.ts";
import { svpKpa } from "../frontend/src/cards/field_guide/physics.ts";
import { renderSymptomSvg } from "../frontend/src/cards/field_guide/svgs.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const DEFAULT_DOCS_IMAGES_DIR = path.join(repoRoot, "docs/images");
const USAGE = "Usage: node tools/generate_guide_svgs.mjs [--check] [--help]";

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const LAYOUT = Object.freeze({
  padX: 20,
  headerH: 60,
  contentTop: 76,
  footerGap: 24,
  footerPadBottom: 14,
});
const TYPE = Object.freeze({
  title: 16,
  subtitle: 11.5,
  panelTitle: 12.5,
  cardTitle: 11,
  body: 10,
  small: 9.5,
  footer: 10,
});
const C = Object.freeze({
  bg: "#ffffff",
  card: "#f5f9f6",
  header: "#eef5f0",
  border: "#c7d8ca",
  borderSoft: "#dce7de",
  ink: "#1a2d1f",
  muted: "#4d6352",
  subtle: "#6d8272",
  green: "#257a40",
  greenSoft: "#dff0e4",
  greenBright: "#3aa65c",
  teal: "#1a807d",
  tealSoft: "#def2f1",
  blue: "#2274b5",
  blueSoft: "#e1f0fb",
  amber: "#c98212",
  amberSoft: "#fef4de",
  orange: "#d45d1e",
  red: "#c23b3b",
  redSoft: "#fce7e7",
  purple: "#6c4899",
  purpleSoft: "#efe8f8",
});

const SUBSTRATE_BY_KEY = new Map(FALLBACK_SUBSTRATES.map((s) => [s.substrate, s]));

function requireSubstrate(key) {
  const substrate = SUBSTRATE_BY_KEY.get(key);
  if (!substrate) {
    throw new Error(`Missing required fallback substrate profile: ${key}`);
  }
  return substrate;
}

const _NUMERIC_RANGE_RE = /^\s*(-?\d+(?:\.\d+)?)\s*[–-]\s*(-?\d+(?:\.\d+)?)\s*$/;

export function parseNumericRange(rangeStr) {
  if (typeof rangeStr !== "string" && typeof rangeStr !== "number") {
    throw new Error(`Invalid numeric range: ${String(rangeStr)}`);
  }
  const match = _NUMERIC_RANGE_RE.exec(String(rangeStr));
  if (!match) {
    throw new Error(`Invalid numeric range: ${String(rangeStr)}`);
  }
  const lo = Number(match[1]);
  const hi = Number(match[2]);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
    throw new Error(`Invalid numeric range: ${String(rangeStr)}`);
  }
  return [lo, hi];
}

function stripIllegalXmlControls(text) {
  let hasIllegal = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    // XML 1.0 forbids C0 control chars except TAB (0x09), LF (0x0A), and CR (0x0D).
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      hasIllegal = true;
      break;
    }
  }
  if (!hasIllegal) return text;
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
      out += text[i];
    }
  }
  return out;
}

export function escXml(str) {
  if (str === null || str === undefined) return "";
  return stripIllegalXmlControls(String(str))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function arrowMarker(id, fill, { size = 6.5, refX = 8, tipX = 9, reverse = false } = {}) {
  const d = reverse ? `M10 1 L${10 - tipX} 5 L10 9 Z` : `M0 1 L${tipX} 5 L0 9 Z`;
  return `<marker id="${id}" viewBox="0 0 10 10" refX="${refX}" refY="5" markerWidth="${size}" markerHeight="${size}" orient="auto"><path d="${d}" fill="${fill}"/></marker>`;
}

function panelCard({
  x,
  y,
  width,
  height,
  fill = C.card,
  stroke = C.borderSoft,
  title = "",
  titleX,
  titleY,
  titleAnchor = "middle",
}) {
  const rect = `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`;
  if (!title) return rect;
  const tx = titleX ?? x + width / 2;
  const ty = titleY ?? y + 22;
  const anchorAttr = titleAnchor ? ` text-anchor="${titleAnchor}"` : "";
  return `${rect}\n  <text x="${tx}" y="${ty}"${anchorAttr} font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">${title}</text>`;
}

function drawAxes({ x, yTop, yBottom, width, strokeWidth = 1.3 }) {
  return (
    `<line x1="${x}" y1="${yTop}" x2="${x}" y2="${yBottom}" stroke="${C.ink}" stroke-width="${strokeWidth}"/>\n` +
    `  <line x1="${x}" y1="${yBottom}" x2="${x + width}" y2="${yBottom}" stroke="${C.ink}" stroke-width="${strokeWidth}"/>`
  );
}

function wrapDiagram({
  width,
  contentBottom,
  title,
  subtitle,
  footer,
  body,
  defs = "",
  badge = "",
}) {
  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(contentBottom) ||
    contentBottom <= 0
  ) {
    throw new Error(`Invalid diagram dimensions: width=${width}, contentBottom=${contentBottom}`);
  }
  const totalHeight = contentBottom + LAYOUT.footerGap + LAYOUT.footerPadBottom;
  const footerY = totalHeight - LAYOUT.footerPadBottom;
  const foot =
    footer ||
    "KrautControl Field Guide · Open botanical & physics reference (100% local deterministic targets).";
  const badgeMarkup = badge
    ? (() => {
        const bw = Math.max(96, Math.round(badge.length * 6.4 + 22));
        const bx = width - LAYOUT.padX - bw;
        return `\n  <rect x="${bx}" y="17" width="${bw}" height="24" rx="12" fill="${C.greenSoft}" stroke="${C.border}" stroke-width="1.1"/>
  <text x="${bx + bw / 2}" y="32.5" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.green}">${escXml(badge)}</text>`;
      })()
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" width="${width}" height="${totalHeight}" font-family="${FONT}" role="img" aria-label="${escXml(title)}">
  ${defs ? `<defs>${defs}</defs>` : ""}
  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${totalHeight - 1.5}" rx="14" fill="${C.bg}" stroke="${C.border}" stroke-width="1.5"/>
  <path d="M14 1.5 H${width - 14} Q${width - 1.5} 1.5 ${width - 1.5} 14 V${LAYOUT.headerH} H1.5 V14 Q1.5 1.5 14 1.5 Z" fill="${C.header}"/>
  <line x1="1.5" y1="${LAYOUT.headerH}" x2="${width - 1.5}" y2="${LAYOUT.headerH}" stroke="${C.borderSoft}" stroke-width="1"/>
  <text x="${LAYOUT.padX}" y="27" font-size="${TYPE.title}" font-weight="700" fill="${C.ink}">${escXml(title)}</text>
  <text x="${LAYOUT.padX}" y="46" font-size="${TYPE.subtitle}" fill="${C.muted}">${escXml(subtitle)}</text>${badgeMarkup}
${body}
  <text x="${LAYOUT.padX}" y="${footerY}" font-size="${TYPE.footer}" fill="${C.subtle}">${escXml(foot)}</text>
</svg>
`;
}

/** Crisp vector mini-icons (replaces inconsistent cross-platform unicode emoji). */
function iconSun(cx, cy, r = 4.2, color = C.amber) {
  const rays = [0, 45, 90, 135, 180, 225, 270, 315]
    .map((deg) => {
      const a = (deg * Math.PI) / 180;
      const x1 = cx + Math.cos(a) * (r + 1.4);
      const y1 = cy + Math.sin(a) * (r + 1.4);
      const x2 = cx + Math.cos(a) * (r + 3.1);
      const y2 = cy + Math.sin(a) * (r + 3.1);
      return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
    })
    .join("");
  return `<g stroke="${color}" stroke-width="1.2" stroke-linecap="round"><circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="none"/>${rays}</g>`;
}

function iconMoon(cx, cy, r = 4.8, color = "#5b6c82") {
  return `<path d="M${(cx + r * 0.25).toFixed(1)} ${(cy - r).toFixed(1)} A${r} ${r} 0 1 0 ${(cx + r).toFixed(1)} ${(cy + r * 0.25).toFixed(1)} A${(r * 0.78).toFixed(1)} ${(r * 0.78).toFixed(1)} 0 1 1 ${(cx + r * 0.25).toFixed(1)} ${(cy - r).toFixed(1)} Z" fill="${color}"/>`;
}

function iconWarn(cx, cy, color = C.amber) {
  return `<g transform="translate(${cx}, ${cy})">
    <path d="M0 -5.5 L5.8 4.5 H-5.8 Z" fill="none" stroke="${color}" stroke-width="1.4" stroke-linejoin="round"/>
    <line x1="0" y1="-2.2" x2="0" y2="1.2" stroke="${color}" stroke-width="1.4" stroke-linecap="round"/>
    <circle cx="0" cy="3.0" r="0.8" fill="${color}"/>
  </g>`;
}

/** Crisp 3-blade rotor icon for oscillating clip fans and inline EC blowers. */
function iconFanRotor(
  cx,
  cy,
  r = 12,
  { fill = C.tealSoft, stroke = C.teal, blades = C.teal } = {},
) {
  const b = (r * 0.72).toFixed(1);
  const c1 = (r * 0.56).toFixed(1);
  const c2 = (r * 0.24).toFixed(1);
  const blade = `<path d="M0 0 C${c2} -${c1} ${c1} -${b} 0 -${b} C-${c2} -${c1} -${c2} -${c2} 0 0 Z" fill="${blades}"/>`;
  return `<g transform="translate(${cx}, ${cy})">
    <circle cx="0" cy="0" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>
    <circle cx="0" cy="0" r="${(r * 0.82).toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="0.6" stroke-dasharray="2 1.8" opacity="0.55"/>
    ${blade}
    <g transform="rotate(120)">${blade}</g>
    <g transform="rotate(240)">${blade}</g>
    <circle cx="0" cy="0" r="${(r * 0.19).toFixed(1)}" fill="#ffffff" stroke="${stroke}" stroke-width="1.1"/>
  </g>`;
}

/** Crisp water-drop / humidity mini-icon. */
function iconDrop(cx, cy, r = 4.6, color = C.blue) {
  return `<path d="M${cx} ${(cy - r * 1.35).toFixed(1)} C${(cx + r * 0.95).toFixed(1)} ${(cy - r * 0.1).toFixed(1)} ${(cx + r * 0.95).toFixed(1)} ${(cy + r * 0.95).toFixed(1)} ${cx} ${(cy + r * 0.95).toFixed(1)} C${(cx - r * 0.95).toFixed(1)} ${(cy + r * 0.95).toFixed(1)} ${(cx - r * 0.95).toFixed(1)} ${(cy - r * 0.1).toFixed(1)} ${cx} ${(cy - r * 1.35).toFixed(1)} Z" fill="${color}"/>`;
}

/** Crisp thermometer mini-icon. */
function iconThermo(cx, cy, color = C.blue) {
  return `<g transform="translate(${cx}, ${cy})">
    <path d="M-1.8 -5.5 A1.8 1.8 0 0 1 1.8 -5.5 V1.2 A3.2 3.2 0 1 1 -1.8 1.2 Z" fill="none" stroke="${color}" stroke-width="1.25"/>
    <circle cx="0" cy="3.6" r="1.7" fill="${color}"/>
    <line x1="0" y1="-2.2" x2="0" y2="3.2" stroke="${color}" stroke-width="1.25" stroke-linecap="round"/>
  </g>`;
}

function miniSugarLeaf(cx, cy, len, w, rot, fill, stroke) {
  const d = [
    "M0 0",
    `Q${(w * 0.85).toFixed(2)} ${(-len * 0.22).toFixed(2)} ${(w * 1.05).toFixed(2)} ${(-len * 0.38).toFixed(2)}`,
    `L${(w * 0.76).toFixed(2)} ${(-len * 0.42).toFixed(2)}`,
    `Q${(w * 0.95).toFixed(2)} ${(-len * 0.58).toFixed(2)} ${(w * 0.82).toFixed(2)} ${(-len * 0.72).toFixed(2)}`,
    `L${(w * 0.52).toFixed(2)} ${(-len * 0.74).toFixed(2)}`,
    `Q${(w * 0.32).toFixed(2)} ${(-len * 0.88).toFixed(2)} 0 ${(-len).toFixed(2)}`,
    `Q${(-w * 0.32).toFixed(2)} ${(-len * 0.88).toFixed(2)} ${(-w * 0.52).toFixed(2)} ${(-len * 0.74).toFixed(2)}`,
    `L${(-w * 0.82).toFixed(2)} ${(-len * 0.72).toFixed(2)}`,
    `Q${(-w * 0.95).toFixed(2)} ${(-len * 0.58).toFixed(2)} ${(-w * 0.76).toFixed(2)} ${(-len * 0.42).toFixed(2)}`,
    `L${(-w * 1.05).toFixed(2)} ${(-len * 0.38).toFixed(2)}`,
    `Q${(-w * 0.85).toFixed(2)} ${(-len * 0.22).toFixed(2)} 0 0 Z`,
  ].join(" ");
  return `<path d="${d}" transform="translate(${cx}, ${cy}) rotate(${rot})" fill="${fill}" stroke="${stroke}" stroke-width="0.85" stroke-linejoin="round"/>`;
}

const MINI_COLA_PALETTES = Object.freeze(
  Object.assign(Object.create(null), {
    green: Object.freeze({
      leaf1: "#2f7a3b",
      leaf2: "#2a7036",
      leaf3: "#398c46",
      leaf4: "#338240",
      leafStroke: "#194a21",
      bLowL: "#3b8f48",
      bLowR: "#348340",
      bMidL: "#4aa357",
      bMidR: "#41964d",
      bCore: "#4ca658",
      bTop: "#64bf70",
      stroke: "#215c2a",
      pistil: "#d97720",
    }),
    early_amber: Object.freeze({
      leaf1: "#3a7d34",
      leaf2: "#33702e",
      leaf3: "#488f3d",
      leaf4: "#418237",
      leafStroke: "#244f1e",
      bLowL: "#6ea644",
      bLowR: "#62963c",
      bMidL: "#9eb33b",
      bMidR: "#8fa334",
      bCore: "#b8aa35",
      bTop: "#dbac34",
      stroke: "#5e5c1a",
      pistil: "#d9721e",
    }),
    late_amber: Object.freeze({
      leaf1: "#4d782c",
      leaf2: "#426925",
      leaf3: "#5c8734",
      leaf4: "#52782e",
      leafStroke: "#2e4a19",
      bLowL: "#b37c24",
      bLowR: "#9e6c1e",
      bMidL: "#c78826",
      bMidR: "#b57a20",
      bCore: "#c98322",
      bTop: "#db962c",
      stroke: "#6e3f0b",
      pistil: "#a84410",
    }),
    drying_blue: Object.freeze({
      leaf1: "#466e8a",
      leaf2: "#3d627c",
      leaf3: "#527d9c",
      leaf4: "#4a728f",
      leafStroke: "#2a495e",
      bLowL: "#5c88a8",
      bLowR: "#527b99",
      bMidL: "#6b99b8",
      bMidR: "#608cab",
      bCore: "#6e9dbd",
      bTop: "#82b0cf",
      stroke: "#325873",
      pistil: "#9e6b43",
    }),
  }),
);

/**
 * Calm, closed 6-bract nested botanical kraut cola (Variant 1: Nested Bract Cone)
 * for chapter diagrams (Ch. 00, Ch. 01 & Ch. 07).
 */
function miniColaCluster(cx, cy, scale = 1, tone = "green") {
  const P = Object.hasOwn(MINI_COLA_PALETTES, tone)
    ? MINI_COLA_PALETTES[tone]
    : MINI_COLA_PALETTES.green;
  return `<g transform="translate(${cx}, ${cy}) scale(${scale})">
    ${miniSugarLeaf(-3.5, 9.2, 14.5, 2.8, -58, P.leaf1, P.leafStroke)}
    ${miniSugarLeaf(3.5, 9.2, 14.5, 2.8, 58, P.leaf2, P.leafStroke)}
    ${miniSugarLeaf(-4.5, 1.5, 11.5, 2.2, -46, P.leaf3, P.leafStroke)}
    ${miniSugarLeaf(4.5, 1.5, 11.5, 2.2, 46, P.leaf4, P.leafStroke)}
    <g stroke="${P.pistil}" stroke-width="0.95" stroke-linecap="round" fill="none">
      <path d="M0 -16.2 Q-2.0 -19.6 -4.6 -20.3"/>
      <path d="M0 -16.0 Q2.4 -18.8 4.8 -18.4"/>
      <path d="M-4.6 -8.0 Q-7.8 -10.0 -10.0 -9.3"/>
      <path d="M4.8 -7.8 Q8.0 -9.5 10.0 -8.5"/>
      <path d="M-7.2 1.0 Q-10.2 0.2 -11.6 1.5"/>
      <path d="M7.2 1.4 Q10.2 0.6 11.4 1.9"/>
    </g>
    <g stroke="${P.stroke}" stroke-width="0.78" stroke-linejoin="round">
      <path d="M-0.5 11.0 C-7.8 11.0 -10.2 5.6 -8.4 -0.6 C-6.8 -5.4 -2.5 -6.6 0 -3.0 Z" fill="${P.bLowL}"/>
      <path d="M0.5 11.0 C7.8 11.0 10.2 5.6 8.4 -0.6 C6.8 -5.4 2.5 -6.6 0 -3.0 Z" fill="${P.bLowR}"/>
      <path d="M-0.5 3.2 C-6.6 2.4 -8.0 -3.5 -5.8 -9.2 C-4.0 -13.2 -0.8 -13.2 0.8 -8.8 Z" fill="${P.bMidL}"/>
      <path d="M0.5 3.2 C6.6 2.4 8.0 -3.5 5.8 -9.2 C4.0 -13.2 0.8 -13.2 -0.8 -8.8 Z" fill="${P.bMidR}"/>
      <path d="M0 11.2 C-5.0 11.2 -6.0 5.2 -3.6 -0.2 C-1.8 -4.4 1.8 -4.4 3.6 -0.2 C6.0 5.2 5.0 11.2 0 11.2 Z" fill="${P.bCore}"/>
      <path d="M0 -17.6 C3.6 -13.8 4.8 -8.0 3.0 -3.4 C1.4 0.2 -1.4 0.2 -3.0 -3.4 C-4.8 -8.0 -3.6 -13.8 0 -17.6 Z" fill="${P.bTop}"/>
    </g>
  </g>`;
}

function miniFanLeaf(cx, cy, scale = 1, rot = 0, fill = "#429c52", stroke = "#1e5227") {
  return `<g transform="translate(${cx}, ${cy}) rotate(${rot}) scale(${scale})">
    <path d="M0 4 C-4 -2 -5 -10 0 -18 C5 -10 4 -2 0 4 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.05" stroke-linejoin="round"/>
    <path d="M-1 4 C-8 0 -14 -5 -16 -12 C-9 -10 -4 -4 -1 4 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.0" stroke-linejoin="round"/>
    <path d="M1 4 C8 0 14 -5 16 -12 C9 -10 4 -4 1 4 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.0" stroke-linejoin="round"/>
    <path d="M-1 5 C-8 5 -14 3 -18 -2 C-12 -2 -6 0 -1 5 Z" fill="#378544" stroke="${stroke}" stroke-width="0.95" stroke-linejoin="round"/>
    <path d="M1 5 C8 5 14 3 18 -2 C12 -2 6 0 1 5 Z" fill="#378544" stroke="${stroke}" stroke-width="0.95" stroke-linejoin="round"/>
  </g>`;
}

const _SYMPTOM_SEQ_ID_RE = /\bid="(fg-[a-z0-9_]+(?:-[a-z0-9_]+)*)--\d+(-[^"]+)"/gi;
const _SYMPTOM_SEQ_URL_RE = /\burl\(#(fg-[a-z0-9_]+(?:-[a-z0-9_]+)*)--\d+(-[^)]+)\)/gi;
const _SYMPTOM_SURFACE_FILL_RE =
  /\bfill="var\(\s*--(?:kc-surface-recessed|secondary-background-color)(?:\s*,[^"]*)?\s*\)"/g;
const _SYMPTOM_DIVIDER_STROKE_RE =
  /\bstroke="var\(\s*--(?:kc-divider|kc-border-strong|divider-color)(?:\s*,[^"]*)?\s*\)"/g;

// Strip outer <svg>, strip per-process `--<seq>` suffixes emitted by `svgs.ts` on repeat
// renders so in-process rebuilds stay deterministic, and replace card theme tokens with static
// palette colors so standalone handbook SVGs never emit unresolved `var(--...)` references.
export function extractInner(svgMarkup) {
  if (typeof svgMarkup !== "string") {
    throw new Error("Failed to extract inner SVG: expected string input");
  }
  const m = svgMarkup.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
  if (!m) throw new Error("Failed to extract inner SVG");
  return m[1]
    .replace(_SYMPTOM_SEQ_ID_RE, 'id="$1$2"')
    .replace(_SYMPTOM_SEQ_URL_RE, "url(#$1$2)")
    .replace(_SYMPTOM_SURFACE_FILL_RE, `fill="${C.card}"`)
    .replace(_SYMPTOM_DIVIDER_STROKE_RE, `stroke="${C.border}"`);
}

/* -------------------------------------------------------------------------- *
 * Ch. 06 & Ch. 08 Overview Posters (Single Source of Truth from svgs.ts)     *
 * -------------------------------------------------------------------------- */

function buildSymptomSheet({ title, subtitle, cols, items }) {
  if (!Number.isInteger(cols) || cols <= 0) {
    throw new Error(`Invalid symptom sheet column count: ${cols}`);
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Symptom sheet requires at least one item");
  }
  const seenIds = new Set();
  for (const item of items) {
    if (seenIds.has(item.id)) {
      throw new Error(`Duplicate symptom ID in sheet "${title}": ${item.id}`);
    }
    seenIds.add(item.id);
  }
  const cellW = cols <= 3 ? 196 : 166;
  const cellH = 148;
  const pad = LAYOUT.padX;
  const topY = LAYOUT.contentTop;
  const rows = Math.ceil(items.length / cols);
  const width = pad * 2 + cols * cellW;
  const contentBottom = topY + rows * cellH - 8;

  const cells = items
    .map((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * cellW;
      const y = topY + row * cellH;
      const cardOffsetX = Math.round((cellW - 120) / 2);
      const inner = extractInner(renderSymptomSvg(item.id));
      const badgeColor = item.badgeColor || C.green;
      const badgeBg = item.badgeBg || C.greenSoft;
      const badge = item.badge
        ? `<rect x="${x + cardOffsetX - 6}" y="${y}" width="46" height="16" rx="8" fill="${badgeBg}"/><text x="${x + cardOffsetX + 17}" y="${y + 11}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${badgeColor}">${escXml(item.badge)}</text>`
        : "";
      return `
  <g transform="translate(${x + cardOffsetX}, ${y + 4})">
    ${inner}
  </g>
  ${badge}
  <text x="${x + cellW / 2}" y="${y + 118}" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">${escXml(item.title)}</text>
  <text x="${x + cellW / 2}" y="${y + 134}" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">${escXml(item.sub)}</text>`;
    })
    .join("\n");

  return wrapDiagram({
    width,
    contentBottom,
    title,
    subtitle,
    body: cells,
    footer:
      "Schematic botanical reference — verify pH, EC, VPD & 30×/60× loupe before correcting (KrautControl).",
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 00 — Tent Architecture, Coupled Airflow & Vertical Height Budget       *
 * -------------------------------------------------------------------------- */

function buildCh00TentAirflow() {
  const defs = `
    ${arrowMarker("arr-b", C.blue, { size: 6.5 })}
    ${arrowMarker("arr-t", C.teal, { size: 5.8 })}
    ${arrowMarker("arr-o", C.orange, { size: 6.5 })}
    <linearGradient id="tent-wall" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#eaf1ec"/>
      <stop offset="10%" stop-color="#f8fbf9"/>
      <stop offset="90%" stop-color="#f8fbf9"/>
      <stop offset="100%" stop-color="#eaf1ec"/>
    </linearGradient>
    <linearGradient id="led-beam" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f6cc44" stop-opacity="0.32"/>
      <stop offset="55%" stop-color="#f6cc44" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#f6cc44" stop-opacity="0.01"/>
    </linearGradient>
    <linearGradient id="pot-grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#6e533e"/>
      <stop offset="100%" stop-color="#473426"/>
    </linearGradient>
    <linearGradient id="akf-grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#58665e"/>
      <stop offset="45%" stop-color="#3f4d45"/>
      <stop offset="100%" stop-color="#2c3831"/>
    </linearGradient>
    <pattern id="akf-mesh" width="6" height="6" patternUnits="userSpaceOnUse">
      <circle cx="3" cy="3" r="1.05" fill="#d9e4dd" opacity="0.28"/>
    </pattern>
  `;

  // Height budget bands aligned 1:1 with the 180 cm tent cutaway (y = 108..404)
  const heightBands = [
    { y1: 108, y2: 154, cm: "~25 cm", label: "Filter & duct", color: "#526358", bg: "#eef2ef" },
    { y1: 154, y2: 190, cm: "~15 cm", label: "LED fixture", color: C.amber, bg: "#fef8ea" },
    { y1: 190, y2: 244, cm: "30–40 cm", label: "Safe LED gap", color: C.orange, bg: "#fdf1e8" },
    {
      y1: 244,
      y2: 348,
      cm: "~75 cm",
      label: "Usable plant",
      sub: "1.5–2.5× stretch",
      color: C.green,
      bg: C.greenSoft,
      highlight: true,
    },
    { y1: 348, y2: 404, cm: "~30 cm", label: "Pot & tray", color: "#73543d", bg: "#f4ede7" },
  ];

  const rulerX = 556;
  const rulerW = 100;
  const heightRulerMarkup = heightBands
    .map((b) => {
      const midY = (b.y1 + b.y2) / 2;
      const h = b.y2 - b.y1;
      const guideLine = `<line x1="546" y1="${b.y1}" x2="${rulerX}" y2="${b.y1}" stroke="${C.border}" stroke-width="0.9" stroke-dasharray="2.5 2"/>`;
      const textBlock = b.highlight
        ? `<text x="${rulerX + 12}" y="${midY - 8}" font-size="12" font-weight="800" fill="${b.color}">${escXml(b.cm)}</text>
           <text x="${rulerX + 12}" y="${midY + 7}" font-size="10.2" font-weight="700" fill="${C.ink}">${escXml(b.label)}</text>
           <text x="${rulerX + 12}" y="${midY + 21}" font-size="9.2" fill="${C.muted}">${escXml(b.sub)}</text>`
        : `<text x="${rulerX + 12}" y="${midY - 1.5}" font-size="10.5" font-weight="700" fill="${b.color}">${escXml(b.cm)}</text>
           <text x="${rulerX + 12}" y="${midY + 11.5}" font-size="9.5" fill="${C.muted}">${escXml(b.label)}</text>`;
      return `
  ${guideLine}
  <rect x="${rulerX}" y="${b.y1 + 1.5}" width="${rulerW}" height="${h - 3}" rx="5" fill="${b.bg}" stroke="${b.highlight ? C.green : C.borderSoft}" stroke-width="${b.highlight ? 1.3 : 0.9}"/>
  <rect x="${rulerX}" y="${b.y1 + 1.5}" width="4.5" height="${h - 3}" rx="2" fill="${b.color}"/>
  ${textBlock}`;
    })
    .join("");

  // LED diode accents along bar bottom (warm white + 660 nm red dots)
  const ledDots = Array.from({ length: 13 }, (_, i) => {
    const dx = 286 + i * 17;
    const isRed = i % 3 === 1;
    return `<circle cx="${dx}" cy="189.2" r="${isRed ? 1.6 : 1.35}" fill="${isRed ? "#e0483e" : "#ffe27a"}"/>`;
  }).join("");

  // Flexible exhaust duct ribs from top tent port (x=496,y=108) over ruler to exhaust card (x=674,y=84)
  const ductRibs = [518, 536, 554, 572, 590, 608, 626, 644]
    .map(
      (rx) =>
        `<line x1="${rx}" y1="78.5" x2="${rx}" y2="89.5" stroke="#b84d14" stroke-width="1" opacity="0.45"/>`,
    )
    .join("");

  const body = `
  <!-- ==================== ZONE 1: LUNG ROOM (LEFT) ==================== -->
  <rect x="20" y="74" width="178" height="356" rx="12" fill="${C.blueSoft}" stroke="#9ec5e3" stroke-width="1.4" stroke-dasharray="5 3"/>
  <text x="109" y="97" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.blue}">Lung Room</text>
  <text x="109" y="113" text-anchor="middle" font-size="9.8" fill="${C.muted}">Supplies all intake air</text>

  <!-- Card 1: Baseline Climate -->
  <rect x="31" y="126" width="156" height="72" rx="8" fill="#ffffff" stroke="#b5d3eb" stroke-width="1.1"/>
  ${iconThermo(45, 145, C.blue)}
  <text x="56" y="148" font-size="10.8" font-weight="700" fill="${C.ink}">Room Climate</text>
  <text x="41" y="167" font-size="9.8" fill="${C.muted}">19–23 °C · 45–55% RH</text>
  <text x="41" y="184" font-size="9.6" font-weight="600" fill="${C.blue}">Dehumidifier ≤ 62% RH</text>

  <!-- Card 2: Room Sensor -->
  <rect x="31" y="210" width="156" height="68" rx="8" fill="#ffffff" stroke="#b5d3eb" stroke-width="1.1"/>
  ${iconDrop(45, 229, 4.3, C.teal)}
  <text x="56" y="232" font-size="10.8" font-weight="700" fill="${C.ink}">Room Sensor</text>
  <text x="41" y="250" font-size="9.8" fill="${C.muted}">Measures intake T &amp; RH</text>
  <text x="41" y="266" font-size="9.5" fill="${C.subtle}">Guides exhaust &amp; venting</text>

  <!-- Card 3: Passive Intake Info -->
  <rect x="31" y="290" width="156" height="60" rx="8" fill="#ffffff" stroke="#9ec5e3" stroke-width="1.2"/>
  <text x="109" y="311" text-anchor="middle" font-size="10.8" font-weight="700" fill="${C.blue}">Passive Intake</text>
  <text x="109" y="328" text-anchor="middle" font-size="9.6" fill="${C.muted}">Light-trapped bottom vent</text>
  <text x="109" y="342" text-anchor="middle" font-size="9.3" fill="${C.subtle}">1.5–2× exhaust duct area</text>

  <!-- Cool Intake Air Label & Blue Arrow -->
  <text x="109" y="399" text-anchor="middle" font-size="10" font-weight="700" fill="${C.blue}">Cool intake air</text>
  <text x="109" y="414" text-anchor="middle" font-size="9.2" fill="${C.muted}">Pulled in by exhaust (−ΔP)</text>

  <!-- ==================== ZONE 2: GROWBOX CUTAWAY (CENTER) ==================== -->
  <text x="234" y="100" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Growbox Cutaway</text>
  <text x="348" y="100" font-size="10" font-weight="600" fill="${C.blue}">(Negative Pressure)</text>

  <!-- Tent Outer Shell + Reflective Mylar Interior + Frame Poles -->
  <rect x="232" y="108" width="314" height="298" rx="9" fill="url(#tent-wall)" stroke="#243829" stroke-width="2.5"/>
  <rect x="237" y="113" width="304" height="288" rx="6" fill="none" stroke="#c8d8cd" stroke-width="1"/>
  <circle cx="239" cy="115" r="2.6" fill="#5b6e61"/>
  <circle cx="539" cy="115" r="2.6" fill="#5b6e61"/>
  <circle cx="239" cy="399" r="2.6" fill="#5b6e61"/>
  <circle cx="539" cy="399" r="2.6" fill="#5b6e61"/>

  <!-- LED Hanger Ropes anchored to top frame pole (rendered behind filter/duct) -->
  <line x1="280" y1="110" x2="280" y2="178" stroke="#6c7d71" stroke-width="1.3" stroke-dasharray="3 2"/>
  <line x1="494" y1="110" x2="494" y2="178" stroke="#6c7d71" stroke-width="1.3" stroke-dasharray="3 2"/>

  <!-- TOP LAYER: Carbon Filter + Collar + Inline EC Fan -->
  <line x1="270" y1="110" x2="270" y2="120" stroke="#5b6e61" stroke-width="1.6"/>
  <line x1="336" y1="110" x2="336" y2="120" stroke="#5b6e61" stroke-width="1.6"/>
  <rect x="248" y="120" width="108" height="32" rx="7" fill="url(#akf-grad)" stroke="#1e2922" stroke-width="1.3"/>
  <rect x="256" y="122" width="92" height="28" rx="4" fill="url(#akf-mesh)"/>
  <rect x="248" y="120" width="8" height="32" rx="3" fill="#707f76" stroke="#1e2922" stroke-width="1"/>
  <rect x="348" y="120" width="8" height="32" rx="3" fill="#707f76" stroke="#1e2922" stroke-width="1"/>
  <text x="302" y="134" text-anchor="middle" font-size="10.2" font-weight="700" fill="#ffffff">Carbon Filter</text>
  <text x="302" y="146" text-anchor="middle" font-size="8.8" fill="#d9ece0">Keep ≤ 68% RH</text>

  <!-- Sealed duct clamp -->
  <rect x="356" y="128" width="13" height="16" rx="2" fill="#88998e" stroke="#243829" stroke-width="1.1"/>
  <line x1="362.5" y1="128" x2="362.5" y2="144" stroke="#243829" stroke-width="1"/>

  <!-- Inline EC Exhaust Fan -->
  <path d="M369 129 L379 119 H452 L462 129 V143 L452 153 H379 L369 143 Z" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.4" stroke-linejoin="round"/>
  ${iconFanRotor(385, 136, 9.2, { fill: "#ffffff", stroke: C.green, blades: C.green })}
  <text x="426" y="133" text-anchor="middle" font-size="10.2" font-weight="700" fill="${C.green}">EC Exhaust</text>
  <text x="426" y="145.5" text-anchor="middle" font-size="8.6" fill="${C.muted}">25–50% quiet</text>

  <!-- Overhead Flex Exhaust Duct -->
  <path d="M462 136 H486 Q496 136 496 126 V94 Q496 84 506 84 H660" fill="none" stroke="${C.amberSoft}" stroke-width="11" stroke-linecap="round"/>
  <path d="M462 136 H486 Q496 136 496 126 V94 Q496 84 506 84 H660" fill="none" stroke="${C.orange}" stroke-width="11" stroke-linecap="round" opacity="0.18"/>
  ${ductRibs}
  <path d="M464 136 H486 Q496 136 496 126 V94 Q496 84 506 84 H662" fill="none" stroke="${C.orange}" stroke-width="2.5" marker-end="url(#arr-o)"/>
  <rect x="486" y="104" width="20" height="8" rx="2" fill="#e8ddd0" stroke="#7d4a1e" stroke-width="1.1"/>

  <!-- LED LAYER: Ratchet Pulleys + Bar LED + PAR Cone -->
  <circle cx="280" cy="166" r="2.7" fill="#ffffff" stroke="#526358" stroke-width="1.1"/>
  <circle cx="494" cy="166" r="2.7" fill="#ffffff" stroke="#526358" stroke-width="1.1"/>
  <polygon points="280,191 496,191 532,326 244,326" fill="url(#led-beam)"/>

  <rect x="274" y="178" width="228" height="10" rx="3.5" fill="#323e47" stroke="#1b2329" stroke-width="1.2"/>
  <rect x="278" y="187" width="220" height="4.5" rx="1.5" fill="#525f69"/>
  ${ledDots}
  <rect x="294" y="158" width="186" height="16.5" rx="8.2" fill="#ffffff" stroke="#e5c878" stroke-width="1"/>
  <text x="387" y="169.5" text-anchor="middle" font-size="9.6" font-weight="700" fill="${C.amber}">Dimmable LED · 30–40 cm gap</text>

  <!-- Upward Warm Convection Arrows -->
  <path d="M273 246 Q264 206 265 162" stroke="${C.orange}" stroke-width="1.9" stroke-dasharray="3.5 2.5" fill="none" marker-end="url(#arr-o)"/>
  <path d="M521 206 Q532 178 511 156" stroke="${C.orange}" stroke-width="1.9" stroke-dasharray="3.5 2.5" fill="none" marker-end="url(#arr-o)"/>

  <!-- Shaded Canopy Sensor with Radiation Shield -->
  <line x1="494" y1="191" x2="494" y2="213" stroke="#6c7d71" stroke-width="1" stroke-dasharray="2 2"/>
  <path d="M479 221 Q494 210 509 221 Z" fill="#ffffff" stroke="${C.green}" stroke-width="1.2"/>
  <rect x="451" y="221" width="86" height="33" rx="6" fill="#ffffff" stroke="${C.green}" stroke-width="1.25"/>
  <text x="494" y="235" text-anchor="middle" font-size="9.6" font-weight="700" fill="${C.green}">Canopy Sensor</text>
  <text x="494" y="248" text-anchor="middle" font-size="8.8" fill="${C.muted}">Shaded · Leaf VPD</text>

  <!-- BOTTOM LAYER: Drain Tray + Leak Sensor + Pot -->
  <path d="M312 387 L317 397 H520 L525 387" fill="#e6f0ec" stroke="#5d786a" stroke-width="1.3" stroke-linejoin="round"/>

  <!-- Leak Sensor in Drain Tray -->
  <rect x="454" y="370" width="74" height="19" rx="5" fill="${C.redSoft}" stroke="${C.red}" stroke-width="1.2"/>
  <circle cx="462.5" cy="379.5" r="2.5" fill="${C.red}"/>
  <text x="469.5" y="382.5" font-size="8.6" font-weight="700" fill="${C.red}">Leak Sensor</text>
  <line x1="478" y1="389" x2="478" y2="395" stroke="${C.red}" stroke-width="1.3"/>
  <line x1="496" y1="389" x2="496" y2="395" stroke="${C.red}" stroke-width="1.3"/>

  <!-- Tapered Pot -->
  <path d="M325 349 L333 394 Q334 396 337 396 H439 Q442 396 443 394 L451 349 Z" fill="url(#pot-grad)" stroke="#38281c" stroke-width="1.4" stroke-linejoin="round"/>
  <rect x="321" y="344" width="134" height="6.5" rx="2.5" fill="#7d5e47" stroke="#38281c" stroke-width="1.2"/>
  <text x="388" y="376" text-anchor="middle" font-size="10.5" font-weight="700" fill="#faf4ee">Pot &amp; Root Zone</text>

  <!-- Botanical Canopy Plant (aligned to ~75 cm usable zone y=244..348) -->
  <path d="M388 344 V266 M388 324 L348 292 M388 324 L428 292 M388 304 L365 278 M388 304 L411 278" stroke="#225c2b" stroke-width="2.7" stroke-linecap="round"/>
  <path d="M388 332 Q370 326 351 317 M388 332 Q406 326 425 317" stroke="#225c2b" stroke-width="1.9" stroke-linecap="round" fill="none"/>
  ${miniFanLeaf(349, 315, 0.88, -34, "#398a47")}
  ${miniFanLeaf(427, 315, 0.88, 34, "#398a47")}
  ${miniFanLeaf(388, 302, 0.94, 0, "#439951")}
  ${miniColaCluster(346, 287, 0.82)}
  ${miniColaCluster(430, 287, 0.82)}
  ${miniColaCluster(365, 271, 0.78)}
  ${miniColaCluster(411, 271, 0.78)}
  ${miniColaCluster(388, 258, 0.95)}

  <!-- Oscillating Circulation Fans -->
  ${iconFanRotor(258, 274, 12.5)}
  <path d="M249 258 A17 17 0 0 1 267 258" fill="none" stroke="${C.teal}" stroke-width="1.1" stroke-dasharray="2 1.5"/>
  <path d="M275 274 Q309 264 342 273" stroke="${C.teal}" stroke-width="1.9" stroke-dasharray="4 3" fill="none" marker-end="url(#arr-t)"/>

  ${iconFanRotor(520, 320, 12.5)}
  <path d="M511 304 A17 17 0 0 1 529 304" fill="none" stroke="${C.teal}" stroke-width="1.1" stroke-dasharray="2 1.5"/>
  <path d="M503 320 Q478 329 452 321" stroke="${C.teal}" stroke-width="1.9" stroke-dasharray="4 3" fill="none" marker-end="url(#arr-t)"/>

  <!-- Passive Intake Light-Trap S-Baffle & Cool Intake Arrow -->
  <rect x="218" y="362" width="22" height="28" rx="4" fill="#d9ecfa" stroke="${C.blue}" stroke-width="1.3"/>
  <path d="M224 364 V375 M233 377 V388" stroke="${C.blue}" stroke-width="1.5" stroke-linecap="round"/>
  <path d="M168 376 H298" stroke="${C.blue}" stroke-width="2.9" fill="none" marker-end="url(#arr-b)"/>

  <!-- ==================== ZONE 2B: VERTICAL HEIGHT BUDGET ==================== -->
  <text x="${rulerX + rulerW / 2}" y="101" text-anchor="middle" font-size="9.8" font-weight="700" fill="${C.ink}">Height Budget</text>
  ${heightRulerMarkup}
  <line x1="546" y1="404" x2="${rulerX}" y2="404" stroke="${C.border}" stroke-width="0.9" stroke-dasharray="2.5 2"/>
  <rect x="232" y="411" width="424" height="20" rx="6" fill="${C.header}" stroke="${C.borderSoft}" stroke-width="1"/>
  <text x="444" y="424.5" text-anchor="middle" font-size="9.8" font-weight="700" fill="${C.ink}">180 cm tent → ~75 cm usable plant height  <tspan font-weight="500" fill="${C.muted}">(160 cm tent → ~55 cm)</tspan></text>

  <!-- ==================== ZONE 3: EXHAUST & SIMPLE KEY (RIGHT) ==================== -->
  <rect x="674" y="74" width="186" height="78" rx="10" fill="${C.amberSoft}" stroke="#e3b768" stroke-width="1.3"/>
  <text x="767" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.orange}">Warm / Humid Exhaust</text>
  <text x="767" y="118" text-anchor="middle" font-size="10" fill="${C.muted}">Vent outdoors or to HRV</text>
  <text x="767" y="135" text-anchor="middle" font-size="10" fill="${C.muted}">Route away from intake</text>

  <!-- Combined Airflow & Setup Key (4 crisp, spacious points — zero duplication) -->
  ${panelCard({ x: 674, y: 164, width: 186, height: 266, stroke: C.border, title: "How It Works", titleX: 688, titleY: 188, titleAnchor: "" })}

  <!-- 1. Cool Intake -->
  <line x1="688" y1="214" x2="714" y2="214" stroke="${C.blue}" stroke-width="2.6" marker-end="url(#arr-b)"/>
  <text x="723" y="217" font-size="10.5" font-weight="700" fill="${C.ink}">Cool bottom intake</text>
  <text x="688" y="233" font-size="9.5" fill="${C.muted}">Light-trapped vent pulls in</text>
  <text x="688" y="246" font-size="9.5" fill="${C.muted}">fresh room air via −ΔP</text>

  <!-- 2. Gentle Mixing -->
  <line x1="688" y1="274" x2="714" y2="274" stroke="${C.teal}" stroke-width="2" stroke-dasharray="4 2.5" marker-end="url(#arr-t)"/>
  <text x="723" y="277" font-size="10.5" font-weight="700" fill="${C.ink}">Gentle air mixing</text>
  <text x="688" y="293" font-size="9.5" fill="${C.muted}">Oscillating fans break up</text>
  <text x="688" y="306" font-size="9.5" fill="${C.muted}">humid pockets in canopy</text>

  <!-- 3. Warm Exhaust -->
  <line x1="688" y1="334" x2="714" y2="334" stroke="${C.orange}" stroke-width="2.4" stroke-dasharray="3.5 2" marker-end="url(#arr-o)"/>
  <text x="723" y="337" font-size="10.5" font-weight="700" fill="${C.ink}">Warm top exhaust</text>
  <text x="688" y="353" font-size="9.5" fill="${C.muted}">Warm air rises through</text>
  <text x="688" y="366" font-size="9.5" fill="${C.muted}">carbon filter (≤ 68% RH)</text>

  <!-- 4. Sensors & Safety -->
  <circle cx="696" cy="393" r="4" fill="${C.green}"/>
  <circle cx="708" cy="393" r="4" fill="${C.red}"/>
  <text x="723" y="396" font-size="10.5" font-weight="700" fill="${C.ink}">Sensors &amp; safety</text>
  <text x="688" y="412" font-size="9.5" fill="${C.muted}">Shaded VPD probe + RCD,</text>
  <text x="688" y="425" font-size="9.5" fill="${C.muted}">drip loop &amp; leak cutoff</text>
  `;

  return wrapDiagram({
    width: 880,
    contentBottom: 438,
    title: "Growbox Setup, Airflow & Height Budget",
    subtitle:
      "Cool intake at the bottom, gentle mixing at canopy level, warm exhaust through the top filter, and 180 cm clearance.",
    badge: "Ch. 00 · Setup",
    defs,
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 01 — Lifecycle Timeline: Photoperiod vs. Autoflower                    *
 * -------------------------------------------------------------------------- */

function phaseStageGlyph(phase, cx, baseY) {
  switch (phase) {
    case "seedling":
      return `<line x1="${cx - 14}" y1="${baseY}" x2="${cx + 14}" y2="${baseY}" stroke="#8c745e" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M${cx} ${baseY} V${baseY - 12}" stroke="#44995a" stroke-width="1.8" stroke-linecap="round"/>
        <ellipse cx="${cx - 5}" cy="${baseY - 13}" rx="5" ry="2.6" transform="rotate(-20 ${cx - 5} ${baseY - 13})" fill="#5db87a" stroke="#2c7042" stroke-width="0.9"/>
        <ellipse cx="${cx + 5}" cy="${baseY - 13}" rx="5" ry="2.6" transform="rotate(20 ${cx + 5} ${baseY - 13})" fill="#5db87a" stroke="#2c7042" stroke-width="0.9"/>`;
    case "early_veg":
      return `<line x1="${cx - 14}" y1="${baseY}" x2="${cx + 14}" y2="${baseY}" stroke="#8c745e" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M${cx} ${baseY} V${baseY - 18} M${cx} ${baseY - 5} L${cx - 7} ${baseY - 8} M${cx} ${baseY - 5} L${cx + 7} ${baseY - 8}" stroke="#2f7d47" stroke-width="1.6" stroke-linecap="round"/>
        ${miniFanLeaf(cx, baseY - 14, 0.55, 0, "#4eb36b", "#246638")}
        ${miniFanLeaf(cx - 8, baseY - 8, 0.36, -35, "#3ea35f", "#246638")}
        ${miniFanLeaf(cx + 8, baseY - 8, 0.36, 35, "#3ea35f", "#246638")}`;
    case "late_veg":
      return `<line x1="${cx - 14}" y1="${baseY}" x2="${cx + 14}" y2="${baseY}" stroke="#8c745e" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M${cx} ${baseY} V${baseY - 24} M${cx} ${baseY - 10} L${cx - 10} ${baseY - 16} M${cx} ${baseY - 10} L${cx + 10} ${baseY - 16}" stroke="#236b3a" stroke-width="1.9" stroke-linecap="round"/>
        ${miniFanLeaf(cx - 11, baseY - 16, 0.48, -32, "#349454", "#1d5730")}
        ${miniFanLeaf(cx + 11, baseY - 16, 0.48, 32, "#349454", "#1d5730")}
        ${miniFanLeaf(cx, baseY - 22, 0.62, 0, "#2b8a4b", "#1d5730")}`;
    case "stretch":
      return `<line x1="${cx - 14}" y1="${baseY}" x2="${cx + 14}" y2="${baseY}" stroke="#8c745e" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M${cx} ${baseY} V${baseY - 30} M${cx} ${baseY - 12} L${cx - 11} ${baseY - 22} M${cx} ${baseY - 12} L${cx + 11} ${baseY - 22}" stroke="#356e22" stroke-width="2.0" stroke-linecap="round"/>
        ${miniFanLeaf(cx - 11, baseY - 21, 0.46, -28, "#4d9132", "#264f17")}
        ${miniFanLeaf(cx + 11, baseY - 21, 0.46, 28, "#4d9132", "#264f17")}
        ${miniColaCluster(cx, baseY - 28, 0.44, "green")}`;
    case "early_flower":
      return `<line x1="${cx - 14}" y1="${baseY}" x2="${cx + 14}" y2="${baseY}" stroke="#8c745e" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M${cx} ${baseY} V${baseY - 29} M${cx} ${baseY - 10} L${cx - 11} ${baseY - 20} M${cx} ${baseY - 10} L${cx + 11} ${baseY - 20}" stroke="#285c2d" stroke-width="2.0" stroke-linecap="round"/>
        ${miniColaCluster(cx - 11, baseY - 21, 0.42, "green")}
        ${miniColaCluster(cx + 11, baseY - 21, 0.42, "green")}
        ${miniColaCluster(cx, baseY - 28, 0.54, "early_amber")}`;
    case "late_flower":
      return `<line x1="${cx - 14}" y1="${baseY}" x2="${cx + 14}" y2="${baseY}" stroke="#8c745e" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M${cx} ${baseY} V${baseY - 28} M${cx} ${baseY - 10} L${cx - 12} ${baseY - 19} M${cx} ${baseY - 10} L${cx + 12} ${baseY - 19}" stroke="#285c2d" stroke-width="2.1" stroke-linecap="round"/>
        ${miniColaCluster(cx - 12, baseY - 20, 0.48, "late_amber")}
        ${miniColaCluster(cx + 12, baseY - 20, 0.48, "late_amber")}
        ${miniColaCluster(cx, baseY - 27, 0.62, "late_amber")}`;
    case "drying":
      return `<line x1="${cx - 18}" y1="${baseY - 30}" x2="${cx + 18}" y2="${baseY - 30}" stroke="#4e7c9e" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M${cx} ${baseY - 30} V${baseY - 19}" stroke="#4e7c9e" stroke-width="1.8" stroke-linecap="round"/>
        <g transform="translate(${cx}, ${baseY - 14}) rotate(180)">
          ${miniColaCluster(0, 0, 0.54, "drying_blue")}
        </g>`;
    case "curing":
      return `<rect x="${cx - 12}" y="${baseY - 26}" width="24" height="25" rx="5" fill="#efe8f8" stroke="#6c4899" stroke-width="1.4"/>
        <rect x="${cx - 9}" y="${baseY - 31}" width="18" height="5.5" rx="2" fill="#8b6ab5" stroke="#533478" stroke-width="1.1"/>
        ${miniColaCluster(cx - 4.5, baseY - 9, 0.3, "green")}
        ${miniColaCluster(cx + 4.5, baseY - 9.5, 0.3, "green")}
        ${miniColaCluster(cx, baseY - 15.5, 0.32, "early_amber")}`;
    default:
      return "";
  }
}

const PHASE_VISUALS = Object.freeze(
  Object.assign(Object.create(null), {
    seedling: Object.freeze({ name: "Seedling", dur: "1–2 w", color: "#5db87a" }),
    early_veg: Object.freeze({ name: "Early Veg", dur: "2–3 w", color: "#3ea35f" }),
    late_veg: Object.freeze({ name: "Late Veg", dur: "2–3 w", color: "#2b8a4b" }),
    stretch: Object.freeze({ name: "Stretch", dur: "2–3 w", color: "#4d9132" }),
    early_flower: Object.freeze({ name: "Early Flower", dur: "3–4 w", color: "#c98b1e" }),
    late_flower: Object.freeze({ name: "Late Flower", dur: "2–3 w", color: "#b86b1a" }),
    drying: Object.freeze({ name: "Drying 60/60", dur: "10–14 d", color: "#4e7c9e" }),
    curing: Object.freeze({ name: "Curing", dur: "3–8 w+", color: "#6c4899" }),
  }),
);

function buildCh01Lifecycle() {
  const stages = FALLBACK_PHASES.map((p) => {
    const vis = Object.hasOwn(PHASE_VISUALS, p.phase)
      ? PHASE_VISUALS[p.phase]
      : { name: p.phase, dur: "", color: C.green };
    return {
      phase: p.phase,
      name: vis.name,
      dur: vis.dur,
      vpd: p.leaf_vpd_kpa ? `${p.leaf_vpd_kpa[0]}–${p.leaf_vpd_kpa[1]}` : "—",
      rh: `${p.target_rh_pct[0]}–${p.target_rh_pct[1]}%`,
      dli: p.dli_mol_m2_d ? `${p.dli_mol_m2_d[0]}–${p.dli_mol_m2_d[1]}` : "0",
      color: vis.color,
    };
  });

  const startX = LAYOUT.padX;
  const cardW = 93;
  const colGap = 8;
  const stepX = cardW + colGap;
  const stageCols = stages
    .map((st, i) => {
      const x = startX + i * stepX;
      const cx = x + cardW / 2;
      return `
  <rect x="${x}" y="76" width="${cardW}" height="160" rx="9" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.1"/>
  <path d="M${x + 9} 76 H${x + cardW - 9} Q${x + cardW} 76 ${x + cardW} 85 V100 H${x} V85 Q${x} 76 ${x + 9} 76 Z" fill="${st.color}"/>
  <text x="${cx}" y="92" text-anchor="middle" font-size="10.5" font-weight="700" fill="#ffffff">${escXml(st.name)}</text>
  ${phaseStageGlyph(st.phase, cx, 151)}
  <text x="${cx}" y="172" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.ink}">${escXml(st.dur)}</text>
  <text x="${cx}" y="190" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">VPD ${escXml(st.vpd)}</text>
  <text x="${cx}" y="205" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">RH ${escXml(st.rh)}</text>
  <text x="${cx}" y="220" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">DLI ${escXml(st.dli)}</text>`;
    })
    .join("");

  const vegW = cardW * 3 + colGap * 2;
  const flwX = startX + stepX * 3;
  const flwW = cardW * 3 + colGap * 2;
  const dryX = startX + stepX * 6;
  const dryW = cardW * 2 + colGap;

  const body = `
  ${stageCols}

  <!-- Photoperiod Schedule Bar -->
  <text x="${startX}" y="262" font-size="12" font-weight="700" fill="${C.ink}">Photoperiod (12/12 bloom trigger · dark-period light-leak guard armed)</text>
  <rect x="${startX}" y="272" width="${vegW}" height="28" rx="6" fill="#f7d559" stroke="#c99c18" stroke-width="1.2"/>
  <text x="${startX + vegW / 2}" y="290" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="#4f3b05">18h ON / 6h OFF — Flexible Veg Duration</text>
  <rect x="${flwX}" y="272" width="${flwW}" height="28" rx="6" fill="#444e7a" stroke="#283054" stroke-width="1.2"/>
  <text x="${flwX + flwW / 2}" y="290" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="#ffffff">12h ON / 12h DARK — Strict Dark Guard</text>
  <rect x="${dryX}" y="272" width="${dryW}" height="28" rx="6" fill="#dce5ec" stroke="#8aa0b0" stroke-width="1.2"/>
  <text x="${dryX + dryW / 2}" y="290" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="#2e414f">0h / 24h Dark</text>

  <!-- Autoflower Schedule Bar -->
  <text x="${startX}" y="326" font-size="12" font-weight="700" fill="${C.ink}">Autoflower (age-triggered bloom · constant light schedule across flowering)</text>
  <rect x="${startX}" y="336" width="${vegW + colGap + flwW}" height="28" rx="6" fill="#e8f5e9" stroke="${C.green}" stroke-width="1.3"/>
  <text x="${startX + (vegW + colGap + flwW) / 2}" y="354" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">Constant 18/6 or 20/4 from Seedling through Late Flower (~10–13 weeks total)</text>
  <rect x="${dryX}" y="336" width="${dryW}" height="28" rx="6" fill="#dce5ec" stroke="#8aa0b0" stroke-width="1.2"/>
  <text x="${dryX + dryW / 2}" y="354" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="#2e414f">0h / 24h Dark</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 364,
    title: "Lifecycle Phases & Photoperiod vs. Autoflower Schedules (Ch. 01)",
    subtitle:
      "Target Leaf VPD (kPa), RH ceiling, DLI (mol/m²/d), and light-cycle contrast across all 8 KrautControl phases.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 02 — Clones, Rooting Microclimate & Breeding Generations               *
 * -------------------------------------------------------------------------- */

function buildCh02Propagation() {
  const stages = [
    {
      days: "Days 1–4",
      title: "Closed Humidity Dome",
      detail: "24–25 °C · 75–85% RH · 100–180 µmol/m²/s (6.5–12 DLI)",
      col: C.teal,
      bg: C.tealSoft,
    },
    {
      days: "Days 5–9",
      title: "Gradual Venting & Daily Wipe",
      detail: "Crack vents to stimulate root pull · wipe lid moisture",
      col: C.blue,
      bg: C.blueSoft,
    },
    {
      days: "Days 10–14",
      title: "White Roots → Harden Off",
      detail: "Remove dome · 1–2 d veg acclimation · transplant",
      col: C.green,
      bg: C.greenSoft,
    },
  ];

  const stagesSvg = stages
    .map((s, i) => {
      const y = 114 + i * 52;
      return `
  <rect x="34" y="${y}" width="374" height="44" rx="8" fill="${C.bg}" stroke="${C.borderSoft}" stroke-width="1"/>
  <rect x="44" y="${y + 10}" width="72" height="24" rx="6" fill="${s.bg}" stroke="${s.col}" stroke-width="1.1"/>
  <text x="80" y="${y + 25.5}" text-anchor="middle" font-size="9.2" font-weight="700" fill="${s.col}">${escXml(s.days)}</text>
  <text x="126" y="${y + 18.5}" font-size="${TYPE.body}" font-weight="700" fill="${C.ink}">${escXml(s.title)}</text>
  <text x="126" y="${y + 33.5}" font-size="8.6" fill="${C.muted}">${escXml(s.detail)}</text>`;
    })
    .join("");

  const gens = [
    {
      code: "P",
      text: "Parent lines — stable parents yield predictable crosses",
      col: C.subtle,
      bg: C.card,
    },
    {
      code: "F1",
      text: "1st cross (A × B) — uniform + hybrid vigor if P is stable",
      col: C.green,
      bg: C.greenSoft,
    },
    {
      code: "F2",
      text: "F1 × F1 — peak phenotype spread; ideal for pheno-hunting",
      col: C.amber,
      bg: C.amberSoft,
    },
    {
      code: "IBL",
      text: "Inbred line (≥ F5–F7) — true-breeding seed consistency",
      col: C.teal,
      bg: C.tealSoft,
    },
    {
      code: "S1",
      text: "Selfed female (A × A) — all female, yet NOT exact clones",
      col: C.purple,
      bg: C.purpleSoft,
    },
    {
      code: "BX",
      text: "Backcross to parent — reinforces target mother genetics",
      col: C.blue,
      bg: C.blueSoft,
    },
  ];

  const gensSvg = gens
    .map((g, i) => {
      const y = 114 + i * 38;
      return `
  <rect x="454" y="${y}" width="350" height="32" rx="7" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1"/>
  <rect x="462" y="${y + 5}" width="38" height="22" rx="5" fill="${g.bg}" stroke="${g.col}" stroke-width="1.1"/>
  <text x="481" y="${y + 19.5}" text-anchor="middle" font-size="9.2" font-weight="700" fill="${g.col}">${escXml(g.code)}</text>
  <text x="510" y="${y + 19.5}" font-size="8.8" fill="${C.ink}">${escXml(g.text)}</text>`;
    })
    .join("");

  const body = `
  <!-- Left Panel: Clone Microclimate & Rooting Timeline -->
  ${panelCard({ x: 20, y: 76, width: 402, height: 308, title: "Clone Rooting Timeline &amp; Microclimate" })}
  ${stagesSvg}

  <rect x="34" y="274" width="374" height="98" rx="8" fill="${C.bg}" stroke="${C.borderSoft}"/>
  <text x="48" y="292" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">Evidence-Backed Cloning &amp; Hygiene Rules</text>
  <text x="48" y="309" font-size="8.8" fill="${C.muted}">• Keep 3 intact leaves — clipping cuts rooting 71% → 53% (Caplan et al., 2018)</text>
  <text x="48" y="324" font-size="8.8" fill="${C.muted}">• 0.2% IBA gel beats 0.2% willow extract (2.1× rate · 1.6× root quality)</text>
  <text x="48" y="339" font-size="8.8" fill="${C.red}">• Sanitize blades in 0.5–1.0% NaOCl bleach (alcohol fails vs. HLVd)</text>
  <line x1="48" y1="348" x2="394" y2="348" stroke="${C.borderSoft}" stroke-width="1"/>
  <text x="48" y="362" font-size="8.5" fill="${C.subtle}">Seeds: dry (4–8%) · dark · 4–8 °C · warm sealed before opening.</text>

  <!-- Right Panel: Breeding Shorthand -->
  ${panelCard({ x: 438, y: 76, width: 382, height: 308, fill: "#ffffff", title: "Breeding Generations &amp; Shorthand" })}
  ${gensSvg}
  <text x="629" y="357" text-anchor="middle" font-size="8.8" fill="${C.muted}">Feminized seeds (3 mM STS) reverse XX females to produce X-only pollen.</text>
  <text x="629" y="371" text-anchor="middle" font-size="8.8" fill="${C.red}">Never consume silver-treated plants — reserve strictly for seeds.</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 384,
    title: "Propagation, Clones & Breeding Basics (Ch. 02)",
    subtitle:
      "Controlled rooting timeline, HLVd blade hygiene, and what F1, F2, IBL, S1, and BX mean in practice.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 03 — PPFD Footprint, Hanging Distance & DLI Curves                     *
 * -------------------------------------------------------------------------- */

function buildCh03PpfdDli() {
  const px0 = 426;
  const py0 = 334;
  const pw = 374;
  const ph = 222;
  const maxPpfd = 1100;
  const maxDli = 65;

  const xOf = (ppfd) => px0 + (ppfd / maxPpfd) * pw;
  const yOf = (dli) => py0 - (dli / maxDli) * ph;

  // 0.0036 = 3600 s/h * 1e-6 mol/µmol converts PPFD * hours into DLI (mol/m²/d).
  const line18End = Math.min(maxDli, maxPpfd * 18 * 0.0036);
  const line18Ppfd = line18End / (18 * 0.0036);
  const line12End = maxPpfd * 12 * 0.0036;

  const defs = `
    <linearGradient id="c2-glow" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f7c948" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#f7c948" stop-opacity="0.02"/>
    </linearGradient>
  `;

  const gridVals = [
    [620, 780, 620],
    [790, 950, 790],
    [630, 780, 630],
  ];
  const gridCells = gridVals
    .flatMap((row, r) =>
      row.map((val, c) => {
        const cx = 44 + c * 94;
        const cy = 194 + r * 46;
        const fill = val >= 900 ? "#f7c948" : val >= 750 ? "#fae184" : "#fdf0ba";
        return `<rect x="${cx}" y="${cy}" width="88" height="40" rx="6" fill="${fill}" stroke="#d9b13b" stroke-width="1"/>
        <text x="${cx + 44}" y="${cy + 24.5}" text-anchor="middle" font-size="12" font-weight="700" fill="#4f3905">${val}</text>`;
      }),
    )
    .join("");

  const vegPtX = xOf(500);
  const vegPtY = yOf(500 * 18 * 0.0036); // 32.4 DLI
  const flwPtX = xOf(950);
  const flwPtY = yOf(950 * 12 * 0.0036); // 41.04 DLI

  const body = `
  <!-- Left Panel: LED Height & Canopy PPFD Map -->
  ${panelCard({ x: 20, y: 76, width: 324, height: 300, title: "LED Hanging Height &amp; PPFD Map" })}
  <text x="182" y="114" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">µmol/m²/s at canopy · center hotspot vs. edges</text>

  <polygon points="84,144 280,144 312,194 52,194" fill="url(#c2-glow)"/>
  <rect x="72" y="130" width="220" height="14" rx="4" fill="#3a454d"/>
  <rect x="84" y="141" width="196" height="3.5" rx="1" fill="#f7c948"/>
  <path d="M182 148 V188" stroke="${C.amber}" stroke-width="1.8" stroke-dasharray="3 2"/>
  <text x="196" y="171" font-size="${TYPE.body}" font-weight="700" fill="${C.amber}">30–45 cm</text>
  <text x="116" y="171" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Closer = higher peak</text>

  ${gridCells}

  <text x="182" y="348" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Flat canopy + calibrated 100% PPFD or PAR sensor</text>
  <text x="182" y="363" text-anchor="middle" font-size="${TYPE.body}" font-weight="600" fill="${C.green}">KrautControl auto-dims above 31 °C (P1 thermal guard)</text>

  <!-- Right Panel: DLI vs PPFD Chart -->
  ${panelCard({ x: 360, y: 76, width: 460, height: 300, fill: "#ffffff", title: "DLI = PPFD × Hours × 0.0036" })}

  <!-- Shaded Target Bands -->
  <rect x="${px0}" y="${yOf(18).toFixed(1)}" width="${pw}" height="${(yOf(12) - yOf(18)).toFixed(1)}" fill="#e3f3e6"/>
  <rect x="${px0}" y="${yOf(40).toFixed(1)}" width="${pw}" height="${(yOf(20) - yOf(40)).toFixed(1)}" fill="#d3edd9"/>
  <rect x="${px0}" y="${yOf(50).toFixed(1)}" width="${pw}" height="${(yOf(40) - yOf(50)).toFixed(1)}" fill="#fef2d6"/>
  <rect x="${px0}" y="${yOf(65).toFixed(1)}" width="${pw}" height="${(yOf(50) - yOf(65)).toFixed(1)}" fill="#fce8e6"/>

  <!-- Band labels placed cleanly in uncluttered zones -->
  <text x="${px0 + pw - 8}" y="${yOf(14.3).toFixed(1)}" text-anchor="end" font-size="${TYPE.small}" font-weight="600" fill="${C.green}">Seedling 12–18</text>
  <text x="${px0 + pw - 8}" y="${yOf(23.2).toFixed(1)}" text-anchor="end" font-size="${TYPE.small}" font-weight="600" fill="${C.green}">Veg 20–40</text>
  <text x="${px0 + 8}" y="${yOf(43.8).toFixed(1)}" text-anchor="start" font-size="${TYPE.small}" font-weight="700" fill="${C.amber}">Peak Flower 40–50</text>
  <text x="${px0 + 8}" y="${yOf(56.5).toFixed(1)}" text-anchor="start" font-size="${TYPE.small}" font-weight="600" fill="${C.red}">&gt; 50 (CO₂ / stress)</text>

  <!-- Axes -->
  ${drawAxes({ x: px0, yTop: py0 - ph, yBottom: py0, width: pw })}

  <!-- X ticks -->
  ${[0, 200, 400, 600, 800, 1000]
    .map(
      (v) =>
        `<line x1="${xOf(v).toFixed(1)}" y1="${py0}" x2="${xOf(v).toFixed(1)}" y2="${py0 + 4}" stroke="${C.ink}" stroke-width="1"/>
         <text x="${xOf(v).toFixed(1)}" y="${py0 + 16}" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">${v}</text>`,
    )
    .join("")}
  <text x="${px0 + pw / 2}" y="${py0 + 32}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${C.ink}">Canopy PPFD (µmol/m²/s)</text>

  <!-- Y ticks -->
  ${[0, 15, 30, 45, 60]
    .map(
      (v) =>
        `<line x1="${px0 - 4}" y1="${yOf(v).toFixed(1)}" x2="${px0}" y2="${yOf(v).toFixed(1)}" stroke="${C.ink}" stroke-width="1"/>
         <text x="${px0 - 8}" y="${(yOf(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="${TYPE.body}" fill="${C.muted}">${v}</text>`,
    )
    .join("")}
  <text x="382" y="${py0 - ph / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${C.ink}" transform="rotate(-90 382 ${py0 - ph / 2})">DLI (mol/m²/d)</text>

  <!-- 18h & 12h lines -->
  <line x1="${xOf(0)}" y1="${yOf(0)}" x2="${xOf(line18Ppfd).toFixed(1)}" y2="${yOf(line18End).toFixed(1)}" stroke="${C.green}" stroke-width="2.6"/>
  <rect x="${(xOf(600) - 4).toFixed(1)}" y="${(yOf(56.2) - 10).toFixed(1)}" width="118" height="16" rx="4" fill="#ffffff" fill-opacity="0.92" stroke="${C.green}" stroke-width="0.8"/>
  <text x="${(xOf(600) + 55).toFixed(1)}" y="${(yOf(56.2) + 1.2).toFixed(1)}" text-anchor="middle" font-size="${TYPE.small}" font-weight="700" fill="${C.green}">18 h/d (Veg / Auto)</text>

  <line x1="${xOf(0)}" y1="${yOf(0)}" x2="${xOf(maxPpfd).toFixed(1)}" y2="${yOf(line12End).toFixed(1)}" stroke="${C.purple}" stroke-width="2.6"/>
  <rect x="${(xOf(615) - 4).toFixed(1)}" y="${(yOf(20.6) - 10).toFixed(1)}" width="96" height="16" rx="4" fill="#ffffff" fill-opacity="0.92" stroke="${C.purple}" stroke-width="0.8"/>
  <text x="${(xOf(615) + 44).toFixed(1)}" y="${(yOf(20.6) + 1.2).toFixed(1)}" text-anchor="middle" font-size="${TYPE.small}" font-weight="700" fill="${C.purple}">12 h/d (Flower)</text>

  <!-- Matching annotated operating-point examples on BOTH curves -->
  <circle cx="${vegPtX.toFixed(1)}" cy="${vegPtY.toFixed(1)}" r="4.3" fill="${C.green}" stroke="#ffffff" stroke-width="1.6"/>
  <text x="${(vegPtX - 9).toFixed(1)}" y="${(vegPtY - 6).toFixed(1)}" text-anchor="end" font-size="9.2" font-weight="700" fill="${C.green}">500 → 32 DLI</text>

  <circle cx="${flwPtX.toFixed(1)}" cy="${flwPtY.toFixed(1)}" r="4.3" fill="${C.purple}" stroke="#ffffff" stroke-width="1.6"/>
  <text x="${(flwPtX - 8).toFixed(1)}" y="${(flwPtY - 7).toFixed(1)}" text-anchor="end" font-size="9.2" font-weight="700" fill="${C.purple}">950 → 41 DLI</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 376,
    title: "PPFD Distribution, LED Distance & Daily Light Integral (Ch. 03)",
    subtitle:
      "Matching instantaneous canopy PPFD (µmol/m²/s) and photoperiod (18 h vs. 12 h) to daily photon budget (DLI).",
    defs,
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 04 — Leaf VPD Heatmap & Coupled 3-Zone Air Mass Transfer (g/m³)        *
 * -------------------------------------------------------------------------- */

function buildCh04VpdCoupled() {
  const temps = [18, 20, 22, 24, 26, 28, 30];
  const rhs = [80, 70, 60, 50, 40];
  const leafOffset = -1.5;

  // Single source of truth: Alduchov-Eskridge (1996) Magnus formulation from physics.ts
  const svp = svpKpa;
  const vpdColor = (v) => {
    if (v < 0.4) return { bg: "#d9eaf9", fg: "#1b4f7a" };
    if (v < 0.8) return { bg: "#daf2e3", fg: "#1c5e34" };
    if (v <= 1.2) return { bg: "#b5e6c5", fg: "#144d28" };
    if (v <= 1.6) return { bg: "#fbe7b5", fg: "#704a06" };
    return { bg: "#f9d6d2", fg: "#7d2222" };
  };

  const gx = 62;
  const gy = 124;
  const cw = 48;
  const ch = 35;

  const cells = rhs
    .flatMap((rh, ri) =>
      temps.map((t, ci) => {
        const vpd = Math.max(0, svp(t + leafOffset) - svp(t) * (rh / 100));
        const col = vpdColor(vpd);
        const x = gx + ci * cw;
        const y = gy + ri * ch;
        return `<rect x="${x}" y="${y}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="${col.bg}"/>
        <text x="${x + (cw - 2) / 2}" y="${y + 20.5}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${col.fg}">${vpd.toFixed(2)}</text>`;
      }),
    )
    .join("");

  const tempLabels = temps
    .map(
      (t, ci) =>
        `<text x="${gx + ci * cw + (cw - 2) / 2}" y="${gy - 7}" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.muted}">${t}°</text>`,
    )
    .join("");
  const rhLabels = rhs
    .map(
      (rh, ri) =>
        `<text x="${gx - 8}" y="${gy + ri * ch + 20.5}" text-anchor="end" font-size="${TYPE.body}" font-weight="700" fill="${C.muted}">${rh}%</text>`,
    )
    .join("");

  const defs = `
    ${arrowMarker("v3-arr", C.green)}
  `;

  const body = `
  <!-- Left Panel: Leaf VPD Heatmap -->
  ${panelCard({ x: 20, y: 76, width: 392, height: 306, title: "Leaf VPD Map (kPa · T_leaf = T_air − 1.5 °C)" })}
  ${tempLabels}
  ${rhLabels}
  ${cells}

  <!-- VPD Legend -->
  <g transform="translate(33, 313)">
    <rect x="0" y="0" width="66" height="20" rx="5" fill="#d9eaf9"/><text x="33" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#1b4f7a">&lt;0.4 Mold</text>
    <rect x="72" y="0" width="74" height="20" rx="5" fill="#daf2e3"/><text x="109" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#1c5e34">0.4–0.8 Seed</text>
    <rect x="152" y="0" width="66" height="20" rx="5" fill="#b5e6c5"/><text x="185" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#144d28">0.8–1.2 Veg</text>
    <rect x="224" y="0" width="72" height="20" rx="5" fill="#fbe7b5"/><text x="260" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#704a06">1.2–1.6 Flw</text>
    <rect x="302" y="0" width="64" height="20" rx="5" fill="#f9d6d2"/><text x="334" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#7d2222">&gt;1.6 Dry</text>
  </g>
  <text x="216" y="355" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Always combine Leaf VPD with Dew-Point Spread ≥ 2.5–3.5 °C</text>
  <text x="216" y="370" text-anchor="middle" font-size="${TYPE.body}" fill="${C.subtle}">(IR leaf probe or dynamic day/night offset)</text>

  <!-- Right Panel: Coupled 3-Zone g/m3 Exchange -->
  ${panelCard({ x: 428, y: 76, width: 392, height: 306, fill: "#ffffff", title: "Coupled 3-Zone Air Exchange (g/m³ Check)" })}

  <!-- Outdoor -->
  <rect x="446" y="114" width="356" height="60" rx="9" fill="${C.blueSoft}" stroke="#9ec5e3" stroke-width="1.2"/>
  <text x="462" y="138" font-size="11.5" font-weight="700" fill="${C.blue}">Outdoor Air (Weather)</text>
  <text x="462" y="157" font-size="${TYPE.body}" fill="${C.muted}">16 °C · 60% RH → 8.2 g/m³ abs. humidity</text>
  <text x="786" y="148" text-anchor="end" font-size="${TYPE.body}" font-weight="700" fill="${C.blue}">HRV / Window</text>

  <line x1="624" y1="175" x2="624" y2="198" stroke="${C.green}" stroke-width="2.2" marker-end="url(#v3-arr)"/>

  <!-- Lung Room -->
  <rect x="446" y="202" width="356" height="64" rx="9" fill="${C.tealSoft}" stroke="#8cc9c7" stroke-width="1.3"/>
  <text x="462" y="223" font-size="11.5" font-weight="700" fill="${C.teal}">Lung Room (Arbiter · ≤ 62% RH)</text>
  <text x="462" y="241" font-size="${TYPE.body}" fill="${C.muted}">21 °C · 50% RH → 9.2 g/m³ abs. humidity</text>
  <text x="462" y="256" font-size="${TYPE.body}" fill="${C.teal}">Dehumidifier / HRV / AC / Shading</text>

  <line x1="624" y1="267" x2="624" y2="290" stroke="${C.green}" stroke-width="2.2" marker-end="url(#v3-arr)"/>

  <!-- Growbox -->
  <rect x="446" y="294" width="356" height="68" rx="9" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.5"/>
  <text x="462" y="316" font-size="11.5" font-weight="700" fill="${C.green}">Growbox Canopy</text>
  <text x="462" y="334" font-size="${TYPE.body}" fill="${C.ink}">25 °C · 52% RH → 12.0 g/m³ (ΔAH = +2.8 g/m³)</text>
  <text x="462" y="350" font-size="${TYPE.body}" font-weight="700" fill="${C.green}">✓ Room air is cooler &amp; drier → passive exhaust works!</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 382,
    title: "Leaf VPD Map & Coupled 3-Zone Psychrometrics (Ch. 04)",
    subtitle:
      "Fans only ramp for drying or cooling when intake air actually carries less water vapor (g/m³) or heat.",
    defs,
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 05 — Substrate Dryback Curves (Soil vs. Living Soil vs. Coco/Rockwool) *
 * -------------------------------------------------------------------------- */

function buildCh05Dryback() {
  const x0 = 66;
  const yTop = 78;
  const h = 212;
  const y0 = yTop + h; // 290
  const w = 742; // 66..808 so the 48 h tick label stays flush inside x=820
  const xOf = (hr) => x0 + (hr / 48) * w;
  const yOf = (vwc) => y0 - ((vwc - 20) / 55) * h; // 20%..75%

  const fmtVwc = (s) =>
    `${s.veg_vwc_pct[0]}–${s.veg_vwc_pct[1]}% veg / ${s.flower_vwc_pct[0]}–${s.flower_vwc_pct[1]}% flw`;
  const cocoLabel = escXml(fmtVwc(requireSubstrate("coco_rockwool")));
  const livingLabel = escXml(fmtVwc(requireSubstrate("living_soil")));
  const soilLabel = escXml(fmtVwc(requireSubstrate("standard_soil")));

  const p = (hr, vwc) => `${xOf(hr).toFixed(1)} ${yOf(vwc).toFixed(1)}`;

  // Smooth exponential dryback curves + consistent P1 ramp & P2 maintenance pulses on both days
  const cocoPath = [
    `M${p(0, 48)}`,
    `Q${p(0.8, 46.8)} ${p(1.5, 46)}`,
    // Day 1 P1 ramp (3 gentle rounded shots)
    `C${p(1.75, 46.5)} ${p(1.9, 53.6)} ${p(2.2, 53.6)}`,
    `Q${p(2.7, 52.8)} ${p(3.1, 52.3)}`,
    `C${p(3.35, 52.8)} ${p(3.5, 59.5)} ${p(3.8, 59.5)}`,
    `Q${p(4.3, 58.6)} ${p(4.7, 58.1)}`,
    `C${p(4.95, 58.6)} ${p(5.1, 63.5)} ${p(5.5, 63.2)}`,
    // Midday dryback -> P2 maintenance shot
    `Q${p(7.6, 59.0)} ${p(9.4, 56.5)}`,
    `C${p(9.65, 57.0)} ${p(9.8, 60.8)} ${p(10.2, 60.5)}`,
    // Smooth overnight dryback (Night 1)
    `C${p(13.5, 56.5)} ${p(19.0, 50.8)} ${p(24.0, 47.6)}`,
    `Q${p(24.8, 46.8)} ${p(25.5, 46.2)}`,
    // Day 2 P1 ramp (consistent 3 shots)
    `C${p(25.75, 46.7)} ${p(25.9, 53.6)} ${p(26.2, 53.6)}`,
    `Q${p(26.7, 52.8)} ${p(27.1, 52.3)}`,
    `C${p(27.35, 52.8)} ${p(27.5, 59.2)} ${p(27.8, 59.2)}`,
    `Q${p(28.3, 58.4)} ${p(28.7, 57.9)}`,
    `C${p(28.95, 58.4)} ${p(29.1, 63.0)} ${p(29.5, 62.7)}`,
    // Midday dryback -> Day 2 P2 maintenance shot
    `Q${p(31.6, 58.8)} ${p(33.4, 56.4)}`,
    `C${p(33.65, 56.9)} ${p(33.8, 60.6)} ${p(34.2, 60.3)}`,
    // Smooth overnight dryback (Night 2)
    `C${p(37.5, 56.3)} ${p(43.0, 50.6)} ${p(48.0, 47.2)}`,
  ].join(" ");

  const livingPath = [
    `M${p(0, 52)}`,
    `C${p(8, 49.4)} ${p(16, 47.5)} ${p(24.6, 46.2)}`,
    `C${p(25.2, 46.5)} ${p(25.6, 54.8)} ${p(26.4, 54.8)}`,
    `C${p(33, 52.4)} ${p(41, 49.3)} ${p(48, 47.0)}`,
  ].join(" ");

  const soilPath = [
    `M${p(0, 56)}`,
    `C${p(9, 48.2)} ${p(18, 39.2)} ${p(26.8, 33.2)}`,
    `C${p(27.4, 33.8)} ${p(28.0, 55.8)} ${p(29.0, 55.8)}`,
    `C${p(35.5, 49.2)} ${p(42, 42.4)} ${p(48, 38.0)}`,
  ].join(" ");

  const body = `
  <!-- Lights-on / dark background shading across 48h (two 12/12 cycles) -->
  <rect x="${xOf(0).toFixed(1)}" y="${yTop}" width="${(xOf(12) - xOf(0)).toFixed(1)}" height="${h}" fill="#fffbea"/>
  <rect x="${xOf(12).toFixed(1)}" y="${yTop}" width="${(xOf(24) - xOf(12)).toFixed(1)}" height="${h}" fill="#f1f4f9"/>
  <rect x="${xOf(24).toFixed(1)}" y="${yTop}" width="${(xOf(36) - xOf(24)).toFixed(1)}" height="${h}" fill="#fffbea"/>
  <rect x="${xOf(36).toFixed(1)}" y="${yTop}" width="${(xOf(48) - xOf(36)).toFixed(1)}" height="${h}" fill="#f1f4f9"/>

  ${iconSun(xOf(6) - 70, yTop + 13, 3.3, C.amber)}
  <text x="${(xOf(6) + 6).toFixed(1)}" y="${yTop + 16.5}" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.amber}">Day 1 (Steering Window)</text>
  ${iconMoon(xOf(18) - 74, yTop + 13, 4.1, C.subtle)}
  <text x="${(xOf(18) + 6).toFixed(1)}" y="${yTop + 16.5}" text-anchor="middle" font-size="${TYPE.body}" font-weight="600" fill="${C.subtle}">Night 1 (Overnight Dryback)</text>
  ${iconSun(xOf(30) - 70, yTop + 13, 3.3, C.amber)}
  <text x="${(xOf(30) + 6).toFixed(1)}" y="${yTop + 16.5}" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.amber}">Day 2 (Steering Window)</text>
  ${iconMoon(xOf(42) - 74, yTop + 13, 4.1, C.subtle)}
  <text x="${(xOf(42) + 6).toFixed(1)}" y="${yTop + 16.5}" text-anchor="middle" font-size="${TYPE.body}" font-weight="600" fill="${C.subtle}">Night 2 (Overnight Dryback)</text>

  <!-- Gridlines -->
  ${[25, 35, 45, 55, 65]
    .map(
      (v) =>
        `<line x1="${x0}" y1="${yOf(v).toFixed(1)}" x2="${x0 + w}" y2="${yOf(v).toFixed(1)}" stroke="${C.borderSoft}" stroke-width="1"/>
         <text x="${x0 - 8}" y="${(yOf(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="${TYPE.body}" fill="${C.muted}">${v}%</text>`,
    )
    .join("")}
  ${drawAxes({ x: x0, yTop, yBottom: y0, width: w })}

  ${[0, 6, 12, 18, 24, 30, 36, 42, 48]
    .map(
      (hr) =>
        `<line x1="${xOf(hr).toFixed(1)}" y1="${y0}" x2="${xOf(hr).toFixed(1)}" y2="${y0 + 4}" stroke="${C.ink}" stroke-width="1"/>
         <text x="${xOf(hr).toFixed(1)}" y="${y0 + 17}" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">${hr} h</text>`,
    )
    .join("")}
  <text x="22" y="${yTop + h / 2}" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}" transform="rotate(-90 22 ${yTop + h / 2})">Substrate VWC (%)</text>

  <!-- Subtle P1 / P2 pulse callouts explaining the stepped Coco/Rockwool curve -->
  <text x="${xOf(4.8).toFixed(1)}" y="${yOf(66.9).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="${C.blue}">P1 ramp</text>
  <text x="${xOf(10.2).toFixed(1)}" y="${yOf(63.4).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="${C.blue}">P2</text>

  <!-- Curve 1: Coco / Rockwool (Pulse & Soak Crop Steering, 45–65%) -->
  <path d="${cocoPath}" stroke="${C.blue}" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>

  <!-- Curve 2: Living Soil (Narrow Gentle Band, 45–56% Flower) -->
  <path d="${livingPath}" stroke="${C.green}" stroke-width="2.5" fill="none" stroke-linecap="round"/>

  <!-- Curve 3: Standard Soil (Wide Wet/Dry Cycle, 32–58% Flower) -->
  <path d="${soilPath}" stroke="${C.orange}" stroke-width="2.5" stroke-dasharray="7 4" fill="none" stroke-linecap="round"/>

  <!-- Framed Legend Strip with generous breathing room below axis -->
  <rect x="20" y="324" width="800" height="58" rx="9" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.1"/>
  <g transform="translate(38, 336)">
    <line x1="0" y1="8" x2="22" y2="8" stroke="${C.blue}" stroke-width="2.8" stroke-linecap="round"/>
    <text x="30" y="12" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Coco / Rockwool</text>
    <text x="132" y="12" font-size="${TYPE.body}" fill="${C.muted}">${cocoLabel} · P1/P2 drip pulses</text>

    <line x1="398" y1="8" x2="420" y2="8" stroke="${C.green}" stroke-width="2.8" stroke-linecap="round"/>
    <text x="428" y="12" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Living Soil</text>
    <text x="494" y="12" font-size="${TYPE.body}" fill="${C.muted}">${livingLabel} · steady microbes</text>

    <line x1="0" y1="30" x2="22" y2="30" stroke="${C.orange}" stroke-width="2.8" stroke-dasharray="6 3" stroke-linecap="round"/>
    <text x="30" y="34" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Standard Soil</text>
    <text x="118" y="34" font-size="${TYPE.body}" fill="${C.muted}">${soilLabel} · deeper dryback · no pulses in dark period</text>
  </g>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 382,
    title: "Substrate VWC Dryback & Pulse-and-Soak Profiles (Ch. 05)",
    subtitle:
      "48-hour moisture steering comparison — pulses run only inside the daytime window (post lights-on delay to pre lights-off cutoff).",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 06 — pH Nutrient Availability Chart                                    *
 * -------------------------------------------------------------------------- */

function buildCh06PhChart() {
  const x0 = 152;
  const w = 652;
  const phMin = 4.5;
  const phMax = 8.0;
  const xOf = (ph) => x0 + ((ph - phMin) / (phMax - phMin)) * w;

  // [symbol/name, idealLow, idealHigh, fadeLow, fadeHigh, color]
  const nutrients = [
    ["Nitrogen (N)", 5.8, 7.6, 4.9, 8.0, "#2f8f4e"],
    ["Phosphorus (P)", 6.1, 7.3, 5.2, 7.9, "#5e548e"],
    ["Potassium (K)", 5.8, 7.8, 5.0, 8.0, "#c76c22"],
    ["Sulfur (S)", 5.8, 7.9, 5.0, 8.0, "#9ab32e"],
    ["Calcium (Ca)", 6.2, 7.9, 5.4, 8.0, "#2b7a78"],
    ["Magnesium (Mg)", 6.1, 7.8, 5.4, 8.0, "#3b8f6b"],
    ["Iron (Fe)", 4.6, 6.4, 4.5, 7.3, "#b84528"],
    ["Manganese (Mn)", 4.9, 6.5, 4.5, 7.2, "#9c5928"],
    ["Boron (B)", 5.1, 6.8, 4.6, 7.5, "#3d7cb8"],
    ["Copper & Zinc", 5.0, 6.8, 4.6, 7.5, "#5c7a8c"],
    ["Molybdenum (Mo)", 6.5, 8.0, 5.6, 8.0, "#7c678f"],
  ];

  const topY = 104;
  const rowH = 25.5;
  const chartBottom = topY + nutrients.length * rowH;

  const bars = nutrients
    .map(([label, iLo, iHi, fLo, fHi, color], idx) => {
      const cy = topY + idx * rowH + 13;
      const halfMax = 6.5;
      const halfMin = 1.6;
      const p1 = `${xOf(fLo).toFixed(1)},${(cy - halfMin).toFixed(1)}`;
      const p2 = `${xOf(iLo).toFixed(1)},${(cy - halfMax).toFixed(1)}`;
      const p3 = `${xOf(iHi).toFixed(1)},${(cy - halfMax).toFixed(1)}`;
      const p4 = `${xOf(fHi).toFixed(1)},${(cy - halfMin).toFixed(1)}`;
      const p5 = `${xOf(fHi).toFixed(1)},${(cy + halfMin).toFixed(1)}`;
      const p6 = `${xOf(iHi).toFixed(1)},${(cy + halfMax).toFixed(1)}`;
      const p7 = `${xOf(iLo).toFixed(1)},${(cy + halfMax).toFixed(1)}`;
      const p8 = `${xOf(fLo).toFixed(1)},${(cy + halfMin).toFixed(1)}`;
      return `
  <line x1="${x0}" y1="${cy}" x2="${x0 + w}" y2="${cy}" stroke="${C.borderSoft}" stroke-width="0.8"/>
  <text x="${x0 - 12}" y="${cy + 4}" text-anchor="end" font-size="${TYPE.cardTitle}" font-weight="600" fill="${C.ink}">${escXml(label)}</text>
  <polygon points="${p1} ${p2} ${p3} ${p4} ${p5} ${p6} ${p7} ${p8}" fill="${color}" opacity="0.86"/>`;
    })
    .join("");

  const phTicks = [4.5, 5.0, 5.5, 6.0, 6.5, 7.0, 7.5, 8.0]
    .map(
      (ph) => `
  <line x1="${xOf(ph).toFixed(1)}" y1="${topY - 6}" x2="${xOf(ph).toFixed(1)}" y2="${chartBottom + 4}" stroke="${C.border}" stroke-width="1" stroke-dasharray="3 3"/>
  <text x="${xOf(ph).toFixed(1)}" y="${chartBottom + 19}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.muted}">${ph.toFixed(1)}</text>`,
    )
    .join("");

  const cocoPhRange = requireSubstrate("coco_rockwool").i18n.en.ph_range;
  const soilPhRange = requireSubstrate("standard_soil").i18n.en.ph_range;
  const [cocoPhLo, cocoPhHi] = parseNumericRange(cocoPhRange);
  const [soilPhLo, soilPhHi] = parseNumericRange(soilPhRange);

  const body = `
  <!-- Target Corridors (matching SUBSTRATE_PROFILES / FALLBACK_SUBSTRATES) -->
  <rect x="${xOf(cocoPhLo).toFixed(1)}" y="${topY - 12}" width="${(xOf(cocoPhHi) - xOf(cocoPhLo)).toFixed(1)}" height="${chartBottom - topY + 14}" rx="5" fill="${C.blueSoft}" opacity="0.72" stroke="${C.blue}" stroke-width="1.2"/>
  <rect x="${xOf(soilPhLo).toFixed(1)}" y="${topY - 12}" width="${(xOf(soilPhHi) - xOf(soilPhLo)).toFixed(1)}" height="${chartBottom - topY + 14}" rx="5" fill="${C.greenSoft}" opacity="0.62" stroke="${C.green}" stroke-width="1.2"/>

  <text x="${xOf(5.65).toFixed(1)}" y="84" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.blue}">Coco / Hydro (${escXml(cocoPhRange)})</text>
  <text x="${xOf(6.55).toFixed(1)}" y="84" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.green}">Soil (${escXml(soilPhRange)})</text>

  ${phTicks}
  ${bars}
  <text x="${x0 + w / 2}" y="${chartBottom + 38}" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Root-Zone pH (wider bar = higher plant uptake availability)</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: Math.round(chartBottom + 42),
    title: "pH Nutrient Availability Chart — Soil vs. Coco / Hydro (Ch. 06)",
    subtitle:
      "Gentle natural pH drift inside the target corridor unlocks all macro- and micronutrients without lockout.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 07 — Canopy Training Methods (LST, Topping, SCROG, Lollipopping)       *
 * -------------------------------------------------------------------------- */

function buildCh07Training() {
  // 4 equal cards across x=20..820: 4*191 + 3*12 = 800
  const cardW = 191;
  const cx = 95.5;
  const pot = `
    <path d="M53.5 190 L59.5 222 Q60 224 62.5 224 H128.5 Q131 224 131.5 222 L137.5 190 Z" fill="#6e533e" stroke="#423023" stroke-width="1.3" stroke-linejoin="round"/>
    <rect x="49.5" y="186" width="92" height="5.5" rx="2.2" fill="#82644c" stroke="#423023" stroke-width="1.15"/>`;

  // Exact point B(t) on LST main curved stem Q(95.5,186 -> 95.5,152 -> 146,138) so every shoot starts strictly ON the stem
  const lstPt = (t) => {
    const u = 1 - t;
    const x = u * u * 95.5 + 2 * u * t * 95.5 + t * t * 146;
    const y = u * u * 186 + 2 * u * t * 152 + t * t * 138;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  };
  const [l1x, l1y] = lstPt(0.36);
  const [l2x, l2y] = lstPt(0.56);
  const [l3x, l3y] = lstPt(0.78);
  const [l4x, l4y] = lstPt(1.0);
  const [tiex, tiey] = lstPt(0.84);

  const cards = [
    {
      x: 20,
      title: "1. LST (Low-Stress)",
      sub1: "Bend main stem gently",
      sub2: "to break apical dominance",
      svg: `
        ${pot}
        <path d="M95.5 186 Q95.5 152 146 138" stroke="#225c2b" stroke-width="3.0" fill="none" stroke-linecap="round"/>
        <!-- Even lateral shoots anchored mathematically on main stem right up into each cola -->
        <path d="M${l1x} ${l1y} L58 114 M${l2x} ${l2y} L92 111 M${l3x} ${l3y} L126 111 M${l4x} ${l4y} L158 114" stroke="#2a7536" stroke-width="2.2" stroke-linecap="round"/>
        <!-- Soft plant tie anchored from exact curve point to pot rim -->
        <line x1="${tiex}" y1="${tiey}" x2="136" y2="186" stroke="${C.amber}" stroke-width="1.8" stroke-dasharray="3.5 2.5"/>
        <circle cx="${tiex}" cy="${tiey}" r="2.7" fill="${C.amber}"/>
        ${miniColaCluster(58, 113, 0.68)}
        ${miniColaCluster(92, 110, 0.7)}
        ${miniColaCluster(126, 110, 0.7)}
        ${miniColaCluster(158, 113, 0.66)}
        <line x1="30" y1="89" x2="174" y2="89" stroke="${C.amber}" stroke-width="1.5" stroke-dasharray="4 3"/>
        <text x="${cx}" y="82" text-anchor="middle" font-size="${TYPE.small}" font-weight="700" fill="${C.amber}">Even PPFD Canopy</text>`,
    },
    {
      x: 223,
      title: "2. Topping (Mainline)",
      sub1: "Clean cut above 4th–6th node",
      sub2: "for symmetrical twin colas",
      svg: `
        ${pot}
        <path d="M${cx} 186 V144" stroke="#225c2b" stroke-width="3.0" stroke-linecap="round"/>
        <path d="M${cx} 170 Q85 166 76 160 M${cx} 170 Q106 166 115 160" stroke="#225c2b" stroke-width="1.7" stroke-linecap="round" fill="none"/>
        <path d="M${cx} 145 Q70 133 60 102 M${cx} 145 Q121 133 131 102" stroke="#2a7536" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        <line x1="86.5" y1="141" x2="104.5" y2="141" stroke="${C.red}" stroke-width="2" stroke-dasharray="3 2"/>
        ${miniFanLeaf(75, 160, 0.55, -36, "#3c8f4a")}
        ${miniFanLeaf(116, 160, 0.55, 36, "#3c8f4a")}
        ${miniColaCluster(60, 100, 0.88)}
        ${miniColaCluster(131, 100, 0.88)}
        <rect x="77.5" y="114" width="36" height="17" rx="4.5" fill="${C.redSoft}" stroke="${C.red}" stroke-width="0.9"/>
        <text x="${cx}" y="126" text-anchor="middle" font-size="${TYPE.small}" font-weight="700" fill="${C.red}">Cut</text>`,
    },
    {
      x: 426,
      title: "3. SCROG (Trellis Net)",
      sub1: "Tuck stretch shoots flat",
      sub2: "under horizontal mesh grid",
      svg: `
        ${pot}
        <!-- Main stem and tucked branches curving under trellis net then straight up into every cola -->
        <path d="M${cx} 186 V148 M${cx} 148 Q64 143 41.5 133 V111 M${cx} 148 Q80 142 68.5 133 V109 M${cx} 148 V108 M${cx} 148 Q111 142 122.5 133 V109 M${cx} 148 Q127 143 149.5 133 V111" stroke="#225c2b" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <line x1="20" y1="133" x2="171" y2="133" stroke="${C.blue}" stroke-width="2.2"/>
        <g stroke="${C.blue}" stroke-width="1.1" opacity="0.65">
          <line x1="28" y1="128" x2="28" y2="138"/><line x1="55" y1="128" x2="55" y2="138"/><line x1="82" y1="128" x2="82" y2="138"/><line x1="109" y1="128" x2="109" y2="138"/><line x1="136" y1="128" x2="136" y2="138"/><line x1="163" y1="128" x2="163" y2="138"/>
        </g>
        ${miniColaCluster(41.5, 110, 0.64)}
        ${miniColaCluster(68.5, 108, 0.68)}
        ${miniColaCluster(cx, 107, 0.72)}
        ${miniColaCluster(122.5, 108, 0.68)}
        ${miniColaCluster(149.5, 110, 0.64)}
        <text x="${cx}" y="82" text-anchor="middle" font-size="${TYPE.small}" font-weight="700" fill="${C.blue}">Uniform Colas Above Net</text>`,
    },
    {
      x: 629,
      title: "4. Lollipopping",
      sub1: "Clear shaded bottom 1/3",
      sub2: "around Week 3 of Flower",
      svg: `
        ${pot}
        <!-- Center stem extends cleanly all the way into center cola core (zero gap) -->
        <path d="M${cx} 186 V101 M${cx} 133 L58 109 M${cx} 133 L133 109" stroke="#225c2b" stroke-width="2.8" stroke-linecap="round"/>
        ${miniFanLeaf(76, 121, 0.6, -28, "#398a47")}
        ${miniFanLeaf(115, 121, 0.6, 28, "#398a47")}
        ${miniColaCluster(58, 107, 0.76)}
        ${miniColaCluster(133, 107, 0.76)}
        ${miniColaCluster(cx, 99, 0.9)}
        <line x1="22" y1="143" x2="169" y2="143" stroke="${C.teal}" stroke-width="1.5" stroke-dasharray="4 3"/>
        <path d="M26 155 Q46 151 66 155 M125 155 Q145 151 165 155" stroke="${C.teal}" stroke-width="1.8" stroke-linecap="round" fill="none"/>
        <rect x="18.5" y="164" width="154" height="17" rx="8.5" fill="${C.tealSoft}" stroke="#8cc9c7" stroke-width="0.9"/>
        <text x="${cx}" y="175.5" text-anchor="middle" font-size="9.2" font-weight="700" fill="${C.teal}">Clean Airflow Zone (No Mold)</text>`,
    },
  ];

  const panels = cards
    .map(
      (c) => `
  <g transform="translate(${c.x}, 76)">
    <rect x="0" y="0" width="${cardW}" height="248" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
    <text x="${cx}" y="24" text-anchor="middle" font-size="12" font-weight="700" fill="${C.ink}">${escXml(c.title)}</text>
    <text x="${cx}" y="40" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">${escXml(c.sub1)}</text>
    <text x="${cx}" y="53" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">${escXml(c.sub2)}</text>
    ${c.svg}
  </g>`,
    )
    .join("");

  return wrapDiagram({
    width: 840,
    contentBottom: 324,
    title: "Canopy Management & Plant Training Methods (Ch. 07)",
    subtitle:
      "Flat canopies equalize PPFD across every cola and maximize under-canopy airflow to prevent Botrytis.",
    body: panels,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 09 — Trichome Maturity & 60/60 Drying / Curing Window                  *
 * -------------------------------------------------------------------------- */

function buildCh09TrichomesDrying() {
  const defs = `
    <radialGradient id="tr-clear" cx="38%" cy="32%" r="65%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="52%" stop-color="#e3f3fe"/>
      <stop offset="100%" stop-color="#a2cbe8"/>
    </radialGradient>
    <radialGradient id="tr-cloudy" cx="38%" cy="32%" r="65%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="#edf3ee"/>
      <stop offset="100%" stop-color="#c3d2c6"/>
    </radialGradient>
    <radialGradient id="tr-amber" cx="36%" cy="30%" r="68%">
      <stop offset="0%" stop-color="#f7c86a"/>
      <stop offset="52%" stop-color="#d9822b"/>
      <stop offset="100%" stop-color="#8c440c"/>
    </radialGradient>
    <linearGradient id="tr-stalk-clear" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#d3e9fa"/>
      <stop offset="45%" stop-color="#f5faff"/>
      <stop offset="100%" stop-color="#c4dff4"/>
    </linearGradient>
    <linearGradient id="tr-stalk-cloudy" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#d8e3da"/>
      <stop offset="45%" stop-color="#f6faf7"/>
      <stop offset="100%" stop-color="#cddad0"/>
    </linearGradient>
    <linearGradient id="tr-stalk-amber" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#e6c89e"/>
      <stop offset="45%" stop-color="#f7e8d2"/>
      <stop offset="100%" stop-color="#d9b280"/>
    </linearGradient>
    <linearGradient id="tr-calyx" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#60b567"/>
      <stop offset="55%" stop-color="#418c4a"/>
      <stop offset="100%" stop-color="#2c6934"/>
    </linearGradient>
  `;

  // 3 cards centered evenly inside Left Panel (x=20..412, w=392; 3*114 + 2*10 = 362 -> pad 15 each side)
  const trichomes = [
    {
      x: 35,
      label: "Clear",
      sub: "Immature — wait",
      headFill: "url(#tr-clear)",
      headStroke: "#6b9cc4",
      stalkFill: "url(#tr-stalk-clear)",
      rimGlow: "#ffffff",
      badge: "Too early",
      badgeColor: C.blue,
      badgeBg: C.blueSoft,
    },
    {
      x: 159,
      label: "Cloudy / Milky",
      sub: "Peak potency",
      headFill: "url(#tr-cloudy)",
      headStroke: "#637a69",
      stalkFill: "url(#tr-stalk-cloudy)",
      rimGlow: "#ffffff",
      badge: "Peak Window",
      badgeColor: C.green,
      badgeBg: C.greenSoft,
    },
    {
      x: 283,
      label: "10–30% Amber",
      sub: "Balanced / full ripeness",
      headFill: "url(#tr-amber)",
      headStroke: "#85420b",
      stalkFill: "url(#tr-stalk-amber)",
      rimGlow: "#ffe2a8",
      badge: "Harvest Cue",
      badgeColor: C.amber,
      badgeBg: C.amberSoft,
    },
  ];

  const trichSvg = trichomes
    .map(
      (tr) => `
  <g transform="translate(${tr.x}, 110)">
    <rect x="0" y="0" width="114" height="176" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.1"/>
    <rect x="17" y="10" width="80" height="18" rx="9" fill="${tr.badgeBg}"/>
    <text x="57" y="22.5" text-anchor="middle" font-size="9.2" font-weight="700" fill="${tr.badgeColor}">${tr.badge}</text>

    <!-- Organic calyx epidermis mound with rounded botanical contour + highlight rim -->
    <path d="M13 124 Q57 109 101 124 Q101 132 91 133 Q57 128 23 133 Q13 132 13 124 Z" fill="url(#tr-calyx)" stroke="#23572a" stroke-width="0.9" stroke-linejoin="round"/>
    <path d="M19 122.5 Q57 111.5 95 122.5" stroke="#8ad48f" stroke-width="1.2" stroke-linecap="round" fill="none" opacity="0.55"/>

    <!-- Glandular trichome stalk flaring smoothly into basal pedestal & ending cleanly AT sphere neck (zero show-through) -->
    <path d="M44.5 119.5 C48.5 116 50.2 103 52.8 68.2 Q57 69.8 61.2 68.2 C63.8 103 65.5 116 69.5 119.5 Q57 121.8 44.5 119.5 Z" fill="${tr.stalkFill}"/>
    <path d="M44.5 119.5 C48.5 116 50.2 103 52.8 68.2 M69.5 119.5 C65.5 116 63.8 103 61.2 68.2" stroke="${tr.headStroke}" stroke-width="1.15" stroke-linecap="round" fill="none"/>
    <!-- Subtle epidermal collar embracing the flared base -->
    <path d="M42 120.2 Q57 117.2 72 120.2" stroke="#2e6e36" stroke-width="1.4" stroke-linecap="round" fill="none" opacity="0.65"/>

    <!-- Spherical glandular resin head -->
    <circle cx="57" cy="52" r="17.5" fill="${tr.headFill}" stroke="${tr.headStroke}" stroke-width="1.5"/>
    <ellipse cx="50.5" cy="44.5" rx="4.8" ry="3.1" transform="rotate(-28 50.5 44.5)" fill="#ffffff" opacity="0.86"/>
    <path d="M47.5 63.5 Q57 68.2 66.5 63.5" stroke="${tr.rimGlow}" stroke-width="1.3" stroke-linecap="round" fill="none" opacity="0.62"/>

    <text x="57" y="151" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">${tr.label}</text>
    <text x="57" y="166" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">${tr.sub}</text>
  </g>`,
    )
    .join("");

  const body = `
  <!-- Left Panel: Trichome Maturity -->
  ${panelCard({ x: 20, y: 76, width: 392, height: 302, title: "Trichome Maturity (60× Loupe on Calyx/Bract)" })}
  ${trichSvg}
  <rect x="35" y="298" width="362" height="64" rx="8" fill="${C.amberSoft}" stroke="#e3bc68" stroke-width="1.1"/>
  ${iconWarn(72, 315, C.amber)}
  <text x="226" y="319" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.amber}">Always inspect flower calyxes — not sugar leaves!</text>
  <text x="216" y="336" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Sugar-leaf trichomes oxidize to amber 1–2 weeks earlier</text>
  <text x="216" y="351" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">and mislead growers into harvesting prematurely.</text>

  <!-- Right Panel: 60/60 Drying & Curing Target Zone -->
  ${panelCard({ x: 428, y: 76, width: 392, height: 302, fill: "#ffffff", title: "60/60 Drying &amp; Jar Curing Target Zone" })}

  <!-- RH Scale Bar 45% -> 75% -->
  <text x="446" y="128" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Relative Humidity Corridor (% RH @ 18–20 °C · Dark 0/24)</text>
  <rect x="446" y="138" width="90" height="38" rx="6" fill="${C.amberSoft}" stroke="#e3b768"/>
  <text x="491" y="154" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.amber}">&lt; 55% RH</text>
  <text x="491" y="168" text-anchor="middle" font-size="9" fill="${C.muted}">Too dry / hay</text>

  <rect x="541" y="138" width="136" height="38" rx="6" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.8"/>
  <text x="609" y="154" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">55–60% RH ✓</text>
  <text x="609" y="168" text-anchor="middle" font-size="9" fill="${C.green}">60/60 Dry (Cure 58–62%)</text>

  <rect x="682" y="138" width="120" height="38" rx="6" fill="${C.redSoft}" stroke="#e09898"/>
  <text x="742" y="154" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.red}">≥ 64% RH !</text>
  <text x="742" y="168" text-anchor="middle" font-size="9" fill="${C.red}">Burp / Mold Risk</text>

  <!-- Drying Milestones (proper hanging bullet indentation) -->
  <rect x="446" y="192" width="356" height="76" rx="8" fill="${C.card}" stroke="${C.borderSoft}"/>
  <text x="460" y="213" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Drying Equilibrium (KrautControl Sensor)</text>
  <text x="460" y="231" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="231" font-size="${TYPE.body}" fill="${C.muted}">10–14 days slow dry · gentle indirect circulation (25%)</text>
  <text x="460" y="246" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="246" font-size="${TYPE.body}" fill="${C.muted}">Equilibrium ready = 24 h steady inside 55–62% RH</text>
  <text x="470" y="260" font-size="${TYPE.small}" fill="${C.green}">with zero active humidification / dehumidification</text>

  <rect x="446" y="280" width="356" height="82" rx="8" fill="${C.purpleSoft}" stroke="#cbb8e3"/>
  <text x="460" y="301" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.purple}">Jar / Grove-Bag Curing (BLE Hygrometer)</text>
  <text x="460" y="319" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="319" font-size="${TYPE.body}" fill="${C.muted}">Target jar RH: 58–62% (water activity a_w ≈ 0.58–0.62)</text>
  <text x="460" y="335" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="335" font-size="${TYPE.body}" fill="${C.muted}">Automatic Burp Alert fires at ≥ 64% RH</text>
  <text x="460" y="351" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="351" font-size="${TYPE.body}" fill="${C.muted}">3–8 weeks cool &amp; dark preserves terpenes cleanly</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 378,
    title: "Trichome Harvest Cues & 60/60 Drying / Curing Window (Ch. 09)",
    subtitle:
      "Checking calyx trichomes under 60× magnification and stabilizing buds at 18–20 °C / 55–60% RH.",
    defs,
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 10 — Terpenes, Aroma Volatility & Vaporization Corridor                *
 * -------------------------------------------------------------------------- */

function buildCh10Terpenes() {
  const compounds = [
    {
      name: "3MBT (Prenylthiol)",
      cls: "VSC (Sulfur)",
      note: "Skunk / Gas",
      bp: "~126 °C",
      barW: 118,
      col: C.red,
    },
    {
      name: "α-Pinene",
      cls: "Monoterpene",
      note: "Pine / Resin",
      bp: "~155 °C",
      barW: 102,
      col: C.orange,
    },
    {
      name: "β-Myrcene",
      cls: "Monoterpene",
      note: "Earthy / Mango",
      bp: "~167 °C",
      barW: 94,
      col: C.amber,
    },
    {
      name: "D-Limonene",
      cls: "Monoterpene",
      note: "Citrus Zest",
      bp: "~176 °C",
      barW: 84,
      col: C.teal,
    },
    {
      name: "Linalool",
      cls: "Monoterpene alcohol",
      note: "Lavender",
      bp: "~198 °C",
      barW: 66,
      col: C.blue,
    },
    {
      name: "β-Caryophyllene",
      cls: "Sesquiterpene",
      note: "Pepper / Clove",
      bp: "~263 °C",
      barW: 36,
      col: C.purple,
    },
  ];

  const rowsSvg = compounds
    .map((item, i) => {
      const y = 121 + i * 36;
      return `
  <rect x="34" y="${y}" width="374" height="31" rx="7" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1"/>
  <text x="44" y="${y + 13.5}" font-size="${TYPE.body}" font-weight="700" fill="${C.ink}">${escXml(item.name)}</text>
  <text x="44" y="${y + 25.5}" font-size="8.6" fill="${C.muted}">${escXml(item.cls)} · ${escXml(item.note)}</text>
  <rect x="218" y="${y + 10.5}" width="124" height="10" rx="5" fill="${C.borderSoft}"/>
  <rect x="218" y="${y + 10.5}" width="${item.barW}" height="10" rx="5" fill="${item.col}"/>
  <text x="398" y="${y + 19}" text-anchor="end" font-size="${TYPE.small}" font-weight="700" fill="${item.col}">${escXml(item.bp)}</text>`;
    })
    .join("");

  const tempBands = [
    {
      temp: "160–175 °C",
      desc: "Top notes lift off first (VSCs &amp; monoterpenes)",
      col: C.teal,
      bg: C.tealSoft,
    },
    {
      temp: "180–195 °C",
      desc: "Balanced sweet spot (THCA → THC + full aroma)",
      col: C.green,
      bg: C.greenSoft,
    },
    {
      temp: "200–215 °C",
      desc: "Full extraction + sesquiterpenes (spicy/dense)",
      col: C.amber,
      bg: C.amberSoft,
    },
    {
      temp: "> 230 °C",
      desc: "Charring (&gt; 230 °C) &amp; combustion (&gt; 600 °C)",
      col: C.red,
      bg: C.redSoft,
    },
  ];

  const bandsSvg = tempBands
    .map((b, i) => {
      const y = 123 + i * 34;
      return `
  <rect x="454" y="${y}" width="76" height="24" rx="6" fill="${b.bg}" stroke="${b.col}" stroke-width="1.1"/>
  <text x="492" y="${y + 15.5}" text-anchor="middle" font-size="9.2" font-weight="700" fill="${b.col}">${escXml(b.temp)}</text>
  <text x="540" y="${y + 15.5}" font-size="${TYPE.small}" fill="${C.ink}">${b.desc}</text>`;
    })
    .join("");

  const body = `
  <!-- Left Panel: Aroma Volatility & 1 atm Boiling Points -->
  ${panelCard({ x: 20, y: 76, width: 402, height: 308, title: "Aroma Volatility &amp; Boiling Points (1 atm)" })}
  <text x="218" y="113" font-size="8.6" font-weight="600" fill="${C.subtle}">Evaporation / Loss Risk</text>
  <text x="398" y="113" text-anchor="end" font-size="8.6" font-weight="600" fill="${C.subtle}">1 atm BP</text>
  ${rowsSvg}
  <text x="221" y="357" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">Light top notes (VSCs &amp; monoterpenes) escape first in warm rooms.</text>
  <text x="221" y="371" text-anchor="middle" font-size="${TYPE.small}" fill="${C.subtle}">True 1 atm values — not vacuum distillation shortcuts (e.g. 119 °C).</text>

  <!-- Right Panel: Temperature Windows & Aroma Protection -->
  ${panelCard({ x: 438, y: 76, width: 382, height: 308, fill: "#ffffff", title: "Vaporization Windows &amp; Aroma Protection" })}
  ${bandsSvg}

  <rect x="454" y="269" width="350" height="101" rx="8" fill="${C.card}" stroke="${C.borderSoft}"/>
  <text x="468" y="289" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">Protecting Aroma from Late Flower to Jar</text>
  <text x="468" y="308" font-size="${TYPE.small}" fill="${C.muted}">•</text>
  <text x="478" y="308" font-size="${TYPE.small}" fill="${C.muted}">Late flower: 22–24 °C day / 18–20 °C night · moderate DLI</text>
  <text x="468" y="325" font-size="${TYPE.small}" fill="${C.muted}">•</text>
  <text x="478" y="325" font-size="${TYPE.small}" fill="${C.muted}">Slow 60/60 dry: 18–20 °C · 55–60% RH · 0/24 dark · 10–14 d</text>
  <text x="468" y="342" font-size="${TYPE.small}" fill="${C.muted}">•</text>
  <text x="478" y="342" font-size="${TYPE.small}" fill="${C.muted}">Storage: whole buds · 58–62% RH (a<tspan dy="2" font-size="6.8">w</tspan><tspan dy="-2"> 0.58–0.62) · 15–20 °C</tspan></text>
  <text x="468" y="358" font-size="8.6" fill="${C.subtle}">Vaporizers work at 175–210 °C via vapor pressure below boiling.</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 384,
    title: "Terpenes, Sulfur Aromatics & Flavor Physics (Ch. 10)",
    subtitle:
      "Why light VSCs and monoterpenes vanish first, and how cool late flower, 60/60 drying, and temperature protect flavor.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 11 — Solventless Processing (Hash, Rosin) & Edible Onset               *
 * -------------------------------------------------------------------------- */

function buildCh11Processing() {
  const screens = [
    {
      um: "220 / 160 µm",
      role: "Work / coarse screens (> 160 µm)",
      desc: "Traps leaf &amp; stem debris",
      col: C.subtle,
      bg: C.card,
    },
    {
      um: "120 / 90 / 73 µm",
      role: "Prime mature heads (73–120 µm)",
      desc: "Cleanest aromatic hash / pale rosin",
      col: C.green,
      bg: C.greenSoft,
    },
    {
      um: "45 µm",
      role: "Smaller mature heads (45–73 µm)",
      desc: "Strong yield &amp; all-round rosin input",
      col: C.teal,
      bg: C.tealSoft,
    },
    {
      um: "25 µm",
      role: "Fine heads / stalks (25–45 µm)",
      desc: "Best for culinary infusions",
      col: C.amber,
      bg: C.amberSoft,
    },
  ];

  const screensSvg = screens
    .map((s, i) => {
      const y = 114 + i * 39;
      return `
  <rect x="34" y="${y}" width="374" height="33" rx="7" fill="${C.bg}" stroke="${C.borderSoft}" stroke-width="1"/>
  <rect x="42" y="${y + 5}" width="88" height="23" rx="5" fill="${s.bg}" stroke="${s.col}" stroke-width="1.1"/>
  <text x="86" y="${y + 19.5}" text-anchor="middle" font-size="8.6" font-weight="700" fill="${s.col}">${escXml(s.um)}</text>
  <text x="140" y="${y + 15}" font-size="9.2" font-weight="700" fill="${C.ink}">${escXml(s.role)}</text>
  <text x="140" y="${y + 27}" font-size="8.5" fill="${C.muted}">${s.desc}</text>`;
    })
    .join("");

  // Exact timeline scale: x=456 (0 h) to x=802 (8 h+) => 43.25 px per hour
  const routes = [
    {
      label: "Vaporizing",
      meta: "Onset 1–5 min · Peak 15–30 min · 2–4 h",
      xStart: 457,
      wTotal: 172,
      xPeak: 467,
      wPeak: 12,
      col: C.teal,
      bg: C.tealSoft,
    },
    {
      label: "Sublingual (Ch. 12)",
      meta: "Onset 15–45 min · Peak 1–2 h · 3–6 h",
      xStart: 467,
      wTotal: 249,
      xPeak: 499,
      wPeak: 43,
      col: C.blue,
      bg: C.blueSoft,
    },
    {
      label: "Edibles (Oral)",
      meta: "Onset 30–90 min · Peak 2–4 h · 4–8+ h",
      xStart: 478,
      wTotal: 324,
      xPeak: 542,
      wPeak: 87,
      col: C.purple,
      bg: C.purpleSoft,
    },
  ];

  const routesSvg = routes
    .map((r, i) => {
      const y = 122 + i * 44;
      return `
  <text x="456" y="${y}" font-size="9.4" font-weight="700" fill="${C.ink}">${escXml(r.label)}</text>
  <text x="802" y="${y}" text-anchor="end" font-size="8.2" fill="${C.muted}">${escXml(r.meta)}</text>
  <rect x="456" y="${y + 7}" width="346" height="14" rx="7" fill="${C.borderSoft}"/>
  <rect x="${r.xStart}" y="${y + 7}" width="${r.wTotal}" height="14" rx="7" fill="${r.bg}" stroke="${r.col}" stroke-width="1"/>
  <rect x="${r.xPeak}" y="${y + 9}" width="${r.wPeak}" height="10" rx="5" fill="${r.col}"/>`;
    })
    .join("");

  const body = `
  <!-- Left Panel: Solventless Trichome Screens & Rosin -->
  ${panelCard({ x: 20, y: 76, width: 402, height: 308, title: "Trichome Micron Screens &amp; Rosin Physics" })}
  ${screensSvg}

  <rect x="34" y="276" width="374" height="94" rx="8" fill="${C.bg}" stroke="${C.borderSoft}"/>
  <text x="48" y="295" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">Rosin &amp; Solventless Corridors</text>
  <text x="48" y="313" font-size="9" fill="${C.muted}">• Input humidity: 58–62% RH (dry buds soak resin back up)</text>
  <text x="48" y="329" font-size="9" fill="${C.muted}">• Hash rosin: 70–85 °C (25–37 µm) · Flower: 85–100 °C (90–120 µm)</text>
  <text x="48" y="345" font-size="9" fill="${C.muted}">• Dry bubble hash thin for 5–10 d (15–18 °C) until a<tspan dy="2" font-size="6.8">w</tspan><tspan dy="-2" dx="2">&lt; 0.60</tspan></text>
  <text x="48" y="361" font-size="8.6" fill="${C.red}">• Strictly solventless — never use butane/propane (BHO) indoors.</text>

  <!-- Right Panel: Route Onset & Edible Safety -->
  ${panelCard({ x: 438, y: 76, width: 382, height: 308, fill: "#ffffff", title: "Onset &amp; Duration by Route (Ch. 11 &amp; 12)" })}
  ${routesSvg}
  <text x="456" y="246" font-size="8.3" fill="${C.subtle}">0 h</text>
  <text x="542" y="246" text-anchor="middle" font-size="8.3" fill="${C.subtle}">2 h</text>
  <text x="629" y="246" text-anchor="middle" font-size="8.3" fill="${C.subtle}">4 h</text>
  <text x="716" y="246" text-anchor="middle" font-size="8.3" fill="${C.subtle}">6 h</text>
  <text x="802" y="246" text-anchor="end" font-size="8.3" fill="${C.subtle}">8 h+</text>
  <text x="629" y="259" text-anchor="middle" font-size="8" fill="${C.subtle}">Light bar = total duration · Dark bar = peak window</text>

  <rect x="454" y="268" width="350" height="102" rx="8" fill="${C.card}" stroke="${C.borderSoft}"/>
  <text x="468" y="287" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.purple}">Edible Activation &amp; Safe Dosing</text>
  <text x="468" y="305" font-size="9" fill="${C.muted}">• Decarb first: 110–120 °C · 30–45 min · infuse into fat/oil</text>
  <text x="468" y="321" font-size="9" fill="${C.muted}">• Slow gut uptake delays onset; liver 11-OH-THC intensifies effect</text>
  <text x="468" y="337" font-size="9" fill="${C.muted}">• Start low (2.5–5 mg) · wait ≥ 2 h before taking more</text>
  <text x="468" y="353" font-size="8.8" fill="${C.red}">• Label mg/serving · refrigerate oil · lock from kids &amp; pets</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 384,
    title: "Solventless Processing & Edible Pharmacokinetics (Ch. 11)",
    subtitle:
      "Trichome micron separation, rosin temperature corridors, and why gut absorption & liver 11-OH-THC reshape edibles.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 12 — ECS, Active Compounds & Biphasic Curve                             *
 * -------------------------------------------------------------------------- */

function buildCh12Ecs() {
  const actives = [
    {
      name: "Δ⁹-THC",
      badge: "Intoxicating",
      desc: "Partial CB1/CB2 agonist · euphoria, appetite, altered perception",
      col: C.purple,
      bg: C.purpleSoft,
    },
    {
      name: "CBD",
      badge: "Non-intox.",
      desc: "CB1 negative allosteric modulator · 5-HT₁A / TRPV1 targets",
      col: C.green,
      bg: C.greenSoft,
    },
    {
      name: "CBG",
      badge: "Non-intox.",
      desc: "From CBGA precursor · α₂-adrenergic &amp; 5-HT₁A (early research)",
      col: C.teal,
      bg: C.tealSoft,
    },
    {
      name: "CBN",
      badge: "Very mild",
      desc: "Oxidative THC aging product · weak CB1 activity (thin sleep data)",
      col: C.amber,
      bg: C.amberSoft,
    },
  ];

  const activesSvg = actives
    .map((c, i) => {
      const y = 178 + i * 48;
      return `
  <rect x="34" y="${y}" width="374" height="41" rx="7" fill="${C.bg}" stroke="${C.borderSoft}" stroke-width="1"/>
  <text x="44" y="${y + 16.5}" font-size="10.2" font-weight="700" fill="${c.col}">${escXml(c.name)}</text>
  <rect x="316" y="${y + 6}" width="82" height="17" rx="8.5" fill="${c.bg}" stroke="${c.col}" stroke-width="0.9"/>
  <text x="357" y="${y + 17.5}" text-anchor="middle" font-size="8.2" font-weight="700" fill="${c.col}">${escXml(c.badge)}</text>
  <text x="44" y="${y + 32.5}" font-size="8.6" fill="${C.muted}">${c.desc}</text>`;
    })
    .join("");

  const body = `
  <!-- Left Panel: ECS Receptors & Major Plant Actives -->
  ${panelCard({ x: 20, y: 76, width: 402, height: 308, title: "ECS Receptors &amp; Major Active Compounds" })}

  <rect x="34" y="114" width="181" height="52" rx="8" fill="${C.blueSoft}" stroke="${C.blue}" stroke-width="1.1"/>
  <text x="46" y="132" font-size="10" font-weight="700" fill="${C.blue}">CB1 Receptors (CNS)</text>
  <text x="46" y="146" font-size="8.4" fill="${C.ink}">Brain: memory, mood, motor</text>
  <text x="46" y="158" font-size="8.2" fill="${C.muted}">Retrograde brake (AEA / 2-AG)</text>

  <rect x="227" y="114" width="181" height="52" rx="8" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.1"/>
  <text x="239" y="132" font-size="10" font-weight="700" fill="${C.green}">CB2 Receptors (Immune)</text>
  <text x="239" y="146" font-size="8.4" fill="${C.ink}">Immune &amp; peripheral tissue</text>
  <text x="239" y="158" font-size="8.2" fill="${C.muted}">Inflammatory modulation</text>

  ${activesSvg}

  <!-- Right Panel: Biphasic Curve & Harm Reduction -->
  ${panelCard({ x: 438, y: 76, width: 382, height: 308, fill: "#ffffff", title: "Biphasic THC Curve &amp; CB1 Recovery" })}

  <!-- Axes for Biphasic Dose-Response -->
  <rect x="454" y="114" width="350" height="136" rx="8" fill="${C.card}" stroke="${C.borderSoft}"/>
  <line x1="484" y1="224" x2="788" y2="224" stroke="${C.subtle}" stroke-width="1.2"/>
  <line x1="484" y1="128" x2="484" y2="224" stroke="${C.subtle}" stroke-width="1.2"/>
  <line x1="484" y1="186" x2="788" y2="186" stroke="${C.border}" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="476" y="140" text-anchor="end" font-size="8" fill="${C.green}">Calm</text>
  <text x="476" y="189" text-anchor="end" font-size="8" fill="${C.subtle}">0</text>
  <text x="476" y="220" text-anchor="end" font-size="8" fill="${C.red}">Anx.</text>
  <path d="M 488 186 C 525 130, 585 128, 635 160 C 680 188, 725 218, 780 220" fill="none" stroke="${C.purple}" stroke-width="2.6" stroke-linecap="round"/>
  <circle cx="566" cy="138" r="5" fill="${C.green}"/>
  <text x="566" y="128" text-anchor="middle" font-size="8.5" font-weight="700" fill="${C.green}">Low–Mod. Sweet Spot</text>
  <circle cx="742" cy="215" r="5" fill="${C.red}"/>
  <text x="748" y="196" text-anchor="middle" font-size="8.5" font-weight="700" fill="${C.red}">High Dose Flip</text>
  <text x="530" y="241" text-anchor="middle" font-size="8.3" fill="${C.muted}">Low Dose</text>
  <text x="635" y="241" text-anchor="middle" font-size="8.3" fill="${C.muted}">Moderate</text>
  <text x="748" y="241" text-anchor="middle" font-size="8.3" fill="${C.muted}">High THC Dose →</text>

  <rect x="454" y="264" width="350" height="106" rx="8" fill="${C.card}" stroke="${C.borderSoft}"/>
  <text x="468" y="283" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Tolerance &amp; Lower-Risk Principles</text>
  <text x="468" y="301" font-size="8.9" fill="${C.muted}">• Daily heavy use: ~20% cortical CB1 dip → recovers in ~4 wk break</text>
  <text x="468" y="317" font-size="8.9" fill="${C.muted}">• Vaporize smoke-free (no tobacco) · avoid high-potency daily use</text>
  <text x="468" y="333" font-size="8.9" fill="${C.muted}">• Check CYP450 interactions (oral CBD inhibits liver enzymes)</text>
  <text x="468" y="349" font-size="8.9" fill="${C.red}">• Never drive impaired · abstain in youth, pregnancy &amp; psychosis risk</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 384,
    title: "The ECS, Active Compounds & Responsible Use (Ch. 12)",
    subtitle:
      "How CB1/CB2 receptors, major active compounds, biphasic dosing, and reversible tolerance work in the human body.",
    footer: "KrautControl Field Guide · Open biological & lower-risk scientific reference.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 13 — Cultural History, Domestication & Utility Plant Timeline          *
 * -------------------------------------------------------------------------- */

function buildCh13History() {
  const eras = [
    {
      date: "~10,000 BCE",
      title: "East Asian Domestication",
      l1: "Single Neolithic origin",
      l2: "~12,000 BP · fiber &amp; resin",
      l3: "(Ren et al., 2021)",
      col: C.green,
      bg: C.greenSoft,
    },
    {
      date: "~2,000–500 BCE",
      title: "Split &amp; Pamir Rituals",
      l1: "Hemp vs. resin (~4,000 BP)",
      l2: "Jirzankal (~500 BCE)",
      l3: "(Ren et al., 2019)",
      col: C.teal,
      bg: C.tealSoft,
    },
    {
      date: "16th–19th c.",
      title: "Sail &amp; Apothecary",
      l1: "Ship ropes &amp; sailcloth",
      l2: "O'Shaughnessy (1839)",
      l3: "Western pharmacopoeias",
      col: C.blue,
      bg: C.blueSoft,
    },
    {
      date: "1925–1964",
      title: "Prohibition → THC",
      l1: "Prohibitions (1925–61)",
      l2: "Hemp &amp; research stalled",
      l3: "Δ⁹-THC isolated (1964)",
      col: C.amber,
      bg: C.amberSoft,
    },
    {
      date: "1970s–Today",
      title: "ECS &amp; Modern Science",
      l1: "Landrace hybrids",
      l2: "Anandamide &amp; 2-AG (92/95)",
      l3: "Genomics &amp; chemotypes",
      col: C.purple,
      bg: C.purpleSoft,
    },
  ];

  const cardsSvg = eras
    .map((e, i) => {
      const x = 34 + i * 156;
      const cx = x + 72;
      return `
  <circle cx="${cx}" cy="126" r="6" fill="${e.col}" stroke="#ffffff" stroke-width="2"/>
  <rect x="${x}" y="140" width="144" height="118" rx="8" fill="${C.bg}" stroke="${e.col}" stroke-width="1.1"/>
  <rect x="${x + 8}" y="148" width="128" height="20" rx="5" fill="${e.bg}"/>
  <text x="${cx}" y="161.5" text-anchor="middle" font-size="8.8" font-weight="700" fill="${e.col}">${escXml(e.date)}</text>
  <text x="${cx}" y="184" text-anchor="middle" font-size="9.0" font-weight="700" fill="${C.ink}">${e.title}</text>
  <text x="${cx}" y="204" text-anchor="middle" font-size="8.5" fill="${C.muted}">${e.l1}</text>
  <text x="${cx}" y="220" text-anchor="middle" font-size="8.5" fill="${C.muted}">${e.l2}</text>
  <text x="${cx}" y="238" text-anchor="middle" font-size="8.2" fill="${C.subtle}">${e.l3}</text>`;
    })
    .join("");

  const body = `
  <!-- Full-Width Historical Timeline Panel -->
  ${panelCard({ x: 20, y: 76, width: 800, height: 308, title: '12,000 Years of <tspan font-style="italic">Ca…is sativa</tspan> — From East Asian Steppe to Modern Science' })}
  <line x1="70" y1="126" x2="770" y2="126" stroke="${C.border}" stroke-width="2.5" stroke-linecap="round"/>
  ${cardsSvg}

  <!-- Bottom Two-Path Comparison Strip -->
  <rect x="34" y="274" width="380" height="94" rx="8" fill="${C.bg}" stroke="${C.green}" stroke-width="1.1"/>
  <text x="48" y="294" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">Fiber &amp; Seed Hemp (Utility Lineage)</text>
  <text x="48" y="313" font-size="9" fill="${C.muted}">• Selected for tall stalks, bast fibers, large oil-rich seeds &amp; low THC</text>
  <text x="48" y="330" font-size="9" fill="${C.muted}">• Historical ropes, sails, Han-era paper &amp; durable woven cloth</text>
  <text x="48" y="347" font-size="9" fill="${C.muted}">• Today: hempcrete, insulation, bio-composites &amp; omega-3 food</text>

  <rect x="426" y="274" width="380" height="94" rx="8" fill="${C.bg}" stroke="${C.purple}" stroke-width="1.1"/>
  <text x="440" y="294" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.purple}">Resin &amp; Indoor Cultivars (Secondary-Metabolite Lineage)</text>
  <text x="440" y="313" font-size="9" fill="${C.muted}">• Selected for branchy habit, dense flowers &amp; glandular trichomes</text>
  <text x="440" y="330" font-size="9" fill="${C.muted}">• Global landrace crosses created modern indoor hybrid diversity</text>
  <text x="440" y="347" font-size="9" fill="${C.muted}">• Historical “Indica/Sativa” labels reflect geography, not fixed chemistry</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 384,
    title: "Cultural History, Domestication & Utility Plant (Ch. 13)",
    subtitle:
      "Archaeobotany, whole-genome domestication history, seafaring utility, and the path to modern ECS & plant science.",
    footer: "KrautControl Field Guide · Open botanical, archaeobotanical & scientific reference.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 14 — Scientific Evidence Scale & Myth Check Overview                   *
 * -------------------------------------------------------------------------- */

function buildCh14Evidence() {
  const myths = [
    {
      name: "48h Dark Period",
      verdict: "No gain",
      col: C.red,
      bg: C.redSoft,
      line1: "Zero verified THC boost;",
      line2: "raises mold & Botrytis risk",
    },
    {
      name: "Ice Water Shock",
      verdict: "No gain",
      col: C.red,
      bg: C.redSoft,
      line1: "Cold shock hurts root uptake;",
      line2: "color is genetics + night temp",
    },
    {
      name: "2-Week Starve Flush",
      verdict: "Mixed / Myth",
      col: C.amber,
      bg: C.amberSoft,
      line1: "Blind trials show no flavor gain;",
      line2: "mild late EC taper saves salts",
    },
    {
      name: "Strip All Fan Leaves",
      verdict: "Context only",
      col: C.amber,
      bg: C.amberSoft,
      line1: "Targeted airflow thinning ✓;",
      line2: "heavy stripping reduces yield",
    },
    {
      name: "Leaf VPD + g/m³",
      verdict: "Proven ✓",
      col: C.green,
      bg: C.greenSoft,
      line1: "Direct physical driver of leaf",
      line2: "transpiration & condensation",
    },
    {
      name: "60/60 Dry & Cure",
      verdict: "Proven ✓",
      col: C.green,
      bg: C.greenSoft,
      line1: "Preserves volatile terpenes",
      line2: "and prevents jar mold cleanly",
    },
  ];

  // Strictly collinear pyramid edges from apex (181, 114) to base y=354 (halfW=144)
  const pyrCx = 181;
  const yApex = 114;
  const yBase = 354;
  const baseHalfW = 144;
  const hw = (y) => ((y - yApex) / (yBase - yApex)) * baseHalfW;
  const tierPoly = (yTop, yBot) => {
    const wT = hw(yTop);
    const wB = hw(yBot);
    if (wT <= 0.1) {
      return `${pyrCx},${yTop} ${(pyrCx + wB).toFixed(1)},${yBot} ${(pyrCx - wB).toFixed(1)},${yBot}`;
    }
    return `${(pyrCx - wT).toFixed(1)},${yTop} ${(pyrCx + wT).toFixed(1)},${yTop} ${(pyrCx + wB).toFixed(1)},${yBot} ${(pyrCx - wB).toFixed(1)},${yBot}`;
  };

  const mythCards = myths
    .map((m, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 372 + col * 223;
      const y = 114 + row * 82;
      return `
  <rect x="${x}" y="${y}" width="211" height="72" rx="9" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.1"/>
  <rect x="${x + 132}" y="${y + 9}" width="69" height="18" rx="9" fill="${m.bg}"/>
  <text x="${x + 166.5}" y="${y + 21.2}" text-anchor="middle" font-size="8.8" font-weight="700" fill="${m.col}">${escXml(m.verdict)}</text>
  <text x="${x + 11}" y="${y + 22}" font-size="10.2" font-weight="700" fill="${C.ink}">${escXml(m.name)}</text>
  <text x="${x + 11}" y="${y + 43}" font-size="${TYPE.small}" fill="${C.muted}">${escXml(m.line1)}</text>
  <text x="${x + 11}" y="${y + 57}" font-size="${TYPE.small}" fill="${C.muted}">${escXml(m.line2)}</text>`;
    })
    .join("");

  const body = `
  <!-- Left Panel: Mathematically Flush Collinear Evidence Pyramid -->
  ${panelCard({ x: 20, y: 76, width: 322, height: 294, title: "Horticultural Evidence Hierarchy", titleX: pyrCx })}

  <!-- Tier 1: Scientific / Peer-Reviewed -->
  <polygon points="${tierPoly(114, 196)}" fill="${C.green}"/>
  <text x="${pyrCx}" y="172" text-anchor="middle" font-size="${TYPE.small}" font-weight="700" fill="#dff0e4">Scientific</text>
  <text x="${pyrCx}" y="186" text-anchor="middle" font-size="9.2" font-weight="700" fill="#ffffff">Peer-Reviewed</text>

  <!-- Tier 2: Controlled Split-Clone Trials -->
  <polygon points="${tierPoly(202, 248)}" fill="${C.teal}"/>
  <text x="${pyrCx}" y="222" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="#ffffff">Controlled</text>
  <text x="${pyrCx}" y="236" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="#ffffff">Split-Clone Trials</text>

  <!-- Tier 3: Measured Telemetry -->
  <polygon points="${tierPoly(254, 300)}" fill="${C.amber}"/>
  <text x="${pyrCx}" y="281" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="#ffffff">Measured Telemetry / Journals</text>

  <!-- Tier 4: Anecdotes -->
  <polygon points="${tierPoly(306, 354)}" fill="#8f9ca6"/>
  <text x="${pyrCx}" y="334" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="#ffffff">Forum Lore &amp; Single Anecdotes</text>

  <!-- Right Panel: Myth Verdicts (top/bottom flush with Left Panel) -->
  ${panelCard({ x: 358, y: 76, width: 462, height: 294, fill: "#ffffff", title: "Common Growing Claims — Evidence Check" })}
  ${mythCards}
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 370,
    title: "Evidence Hierarchy & Common Growing Myths (Ch. 14)",
    subtitle:
      "Separating reproducible plant physiology and controlled split-tent data from unverified bro-science.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 15 — 5-Tier Safety Priority Stack (P0–P4) & Night-Spike Dew Point      *
 * -------------------------------------------------------------------------- */

function buildCh15ControlTheory() {
  const tiers = [
    {
      code: "P0",
      name: "Life, Fire & Flood Safety",
      ex: "Fire shutdown · leak lockout · ≥43 °C cutoff · watchdog",
      col: "#b82d2d",
      bg: "#fde6e6",
    },
    {
      code: "P1",
      name: "Crop & Mold Guard",
      ex: "Flowering dark guard · dew-point/mold & ΔVWC guard",
      col: "#cc5a16",
      bg: "#feede2",
    },
    {
      code: "P2",
      name: "Equipment & Filter Guard",
      ex: "Compressor min-cycle · empty tank · dry-run guard",
      col: "#b5810e",
      bg: "#fef5dd",
    },
    {
      code: "P3",
      name: "Agronomic Targets",
      ex: "Leaf VPD · Day/Night Temp · DLI · VWC steering",
      col: "#257a40",
      bg: "#e2f3e7",
    },
    {
      code: "P4",
      name: "Comfort & Efficiency",
      ex: "Quiet hours · passive g/m³ exhaust before AC/dehu",
      col: "#2274b5",
      bg: "#e1f0fb",
    },
  ];

  const stackSvg = tiers
    .map((t, i) => {
      const y = 110 + i * 51;
      return `
  <rect x="34" y="${y}" width="364" height="43" rx="8" fill="${t.bg}" stroke="${t.col}" stroke-width="1.4"/>
  <rect x="42" y="${y + 7.5}" width="36" height="28" rx="6" fill="${t.col}"/>
  <text x="60" y="${y + 25.5}" text-anchor="middle" font-size="12" font-weight="800" fill="#ffffff">${t.code}</text>
  <text x="90" y="${y + 19.5}" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">${escXml(t.name)}</text>
  <text x="90" y="${y + 34.5}" font-size="${TYPE.small}" fill="${C.muted}">${escXml(t.ex)}</text>`;
    })
    .join("");

  const gx = 472;
  const gy = 318;
  const gw = 330;
  const gh = 196;
  const tx = (u) => gx + u * gw;
  const ty = (deg) => gy - ((deg - 10) / 20) * gh; // 10..30 °C

  const body = `
  <!-- Left Panel: P0-P4 Stack -->
  ${panelCard({ x: 20, y: 76, width: 392, height: 300, title: "Deterministic Priority Preemption (P0 &gt; P4)" })}
  ${stackSvg}

  <!-- Right Panel: Pre-Dark Purge & Dew-Point Margin -->
  ${panelCard({ x: 428, y: 76, width: 392, height: 300, fill: "#ffffff", title: "Lights-Off Dew-Point Margin &amp; Pre-Dark Purge" })}

  <!-- Lights-On, Purge Ribbon & Dark Region -->
  <rect x="${tx(0).toFixed(1)}" y="${gy - gh}" width="${(tx(0.32) - tx(0)).toFixed(1)}" height="${gh}" fill="#fffcf0"/>
  <rect x="${tx(0.32).toFixed(1)}" y="${gy - gh}" width="${(tx(0.46) - tx(0.32)).toFixed(1)}" height="${gh}" fill="#e6f5f4"/>
  <rect x="${tx(0.46).toFixed(1)}" y="${gy - gh}" width="${(tx(1.0) - tx(0.46)).toFixed(1)}" height="${gh}" fill="#f1f3f8"/>
  ${iconSun(tx(0.16) - 29, gy - gh + 11, 2.9, C.amber)}
  <text x="${(tx(0.16) + 5).toFixed(1)}" y="${gy - gh + 14.2}" text-anchor="middle" font-size="9" font-weight="700" fill="${C.amber}">Lights On</text>
  <text x="${tx(0.39).toFixed(1)}" y="${gy - gh + 14.2}" text-anchor="middle" font-size="9" font-weight="700" fill="${C.teal}">Purge</text>
  ${iconMoon(tx(0.73) - 37, gy - gh + 11, 4.0, C.subtle)}
  <text x="${(tx(0.73) + 5).toFixed(1)}" y="${gy - gh + 14.5}" text-anchor="middle" font-size="${TYPE.small}" font-weight="700" fill="${C.subtle}">Dark Period</text>

  <!-- Subtle safe condensation margin ribbon during dark period -->
  <path d="M${tx(0.46).toFixed(1)} ${ty(23.5).toFixed(1)} Q${tx(0.58).toFixed(1)} ${ty(20.0).toFixed(1)} ${tx(1).toFixed(1)} ${ty(19.2).toFixed(1)} L${tx(1).toFixed(1)} ${ty(13.8).toFixed(1)} H${tx(0.5).toFixed(1)} L${tx(0.46).toFixed(1)} ${ty(13.9).toFixed(1)} Z" fill="#dff0e4" opacity="0.52"/>

  <!-- Axes & Y Ticks -->
  ${drawAxes({ x: gx, yTop: gy - gh, yBottom: gy, width: gw, strokeWidth: 1.2 })}
  ${[12, 16, 20, 24, 28]
    .map(
      (deg) =>
        `<line x1="${gx}" y1="${ty(deg).toFixed(1)}" x2="${gx + gw}" y2="${ty(deg).toFixed(1)}" stroke="${C.borderSoft}" stroke-width="0.9"/>
         <text x="${gx - 6}" y="${(ty(deg) + 3.5).toFixed(1)}" text-anchor="end" font-size="${TYPE.body}" fill="${C.muted}">${deg}°</text>`,
    )
    .join("")}

  <!-- Air Temp (25 -> 19.5) -->
  <path d="M${tx(0).toFixed(1)} ${ty(25).toFixed(1)} H${tx(0.46).toFixed(1)} Q${tx(0.58).toFixed(1)} ${ty(20.5).toFixed(1)} ${tx(1).toFixed(1)} ${ty(19.5).toFixed(1)}"
        stroke="${C.orange}" stroke-width="2.4" fill="none"/>
  <text x="${tx(0.06).toFixed(1)}" y="${(ty(25) - 6).toFixed(1)}" font-size="${TYPE.small}" font-weight="700" fill="${C.orange}">T_air</text>

  <!-- Leaf Temp (23.5 -> 19.2) -->
  <path d="M${tx(0).toFixed(1)} ${ty(23.5).toFixed(1)} H${tx(0.46).toFixed(1)} Q${tx(0.58).toFixed(1)} ${ty(20.0).toFixed(1)} ${tx(1).toFixed(1)} ${ty(19.2).toFixed(1)}"
        stroke="${C.green}" stroke-width="2.4" fill="none"/>
  <text x="${tx(0.06).toFixed(1)}" y="${(ty(23.5) + 12).toFixed(1)}" font-size="${TYPE.small}" font-weight="700" fill="${C.green}">T_leaf</text>

  <!-- Dew Point (dipped by Pre-Dark Purge from 15.8 -> 13.8) -->
  <path d="M${tx(0).toFixed(1)} ${ty(15.8).toFixed(1)} H${tx(0.32).toFixed(1)} Q${tx(0.42).toFixed(1)} ${ty(14.0).toFixed(1)} ${tx(0.5).toFixed(1)} ${ty(13.8).toFixed(1)} H${tx(1).toFixed(1)}"
        stroke="${C.blue}" stroke-width="2.4" stroke-dasharray="6 3" fill="none"/>
  <text x="${tx(0.06).toFixed(1)}" y="${(ty(15.8) - 6).toFixed(1)}" font-size="${TYPE.small}" font-weight="700" fill="${C.blue}">T_dew</text>

  <!-- Safe Spread Bracket -->
  <line x1="${tx(0.84).toFixed(1)}" y1="${ty(19.2).toFixed(1)}" x2="${tx(0.84).toFixed(1)}" y2="${ty(13.8).toFixed(1)}" stroke="${C.green}" stroke-width="2"/>
  <line x1="${(tx(0.84) - 4).toFixed(1)}" y1="${ty(19.2).toFixed(1)}" x2="${(tx(0.84) + 4).toFixed(1)}" y2="${ty(19.2).toFixed(1)}" stroke="${C.green}" stroke-width="1.6"/>
  <line x1="${(tx(0.84) - 4).toFixed(1)}" y1="${ty(13.8).toFixed(1)}" x2="${(tx(0.84) + 4).toFixed(1)}" y2="${ty(13.8).toFixed(1)}" stroke="${C.green}" stroke-width="1.6"/>
  <text x="${(tx(0.84) - 8).toFixed(1)}" y="${ty(16.2).toFixed(1)}" text-anchor="end" font-size="${TYPE.small}" font-weight="700" fill="${C.green}">ΔT ≥ 3.5 °C ✓</text>

  <text x="624" y="347" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Pre-Dark Purge lowers T_dew before lights-off,</text>
  <text x="624" y="362" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">keeping leaves safely above condensation all night.</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 376,
    title: "Safety Priority Stack (P0–P4) & Dew-Point Margin Control (Ch. 15)",
    subtitle:
      "Lower tiers can never override higher safety tiers — 100% deterministic physics with zero AI in the control loop.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * README Architecture Diagram (Light & Dark parity)                          *
 * -------------------------------------------------------------------------- */

export function buildHowItWorks(theme) {
  if (theme !== "light" && theme !== "dark") {
    throw new Error(`Invalid architecture diagram theme: ${String(theme)}`);
  }
  const dark = theme === "dark";
  // Colors match the KrautControl brand banner palette (docs/images/brand/logo-banner*.svg).
  const palette = dark
    ? {
        card: "#141B18",
        inner: "#0E1310",
        border: "#26352E",
        borderHi: "#3C5448",
        divider: "#202E27",
        ink: "#EAF3EE",
        muted: "#8BA295",
        subtle: "#738A7D",
        leaf: "#4ADE80",
        leafLine: "#22C55E",
        leafTintOpacity: "0.09",
        sun: "#FBBF24",
        sunLine: "#F59E0B",
        sunTintOpacity: "0.12",
        water: "#38BDF8",
        waterTintOpacity: "0.12",
        mint: "#34D399",
      }
    : {
        card: "#F7FAF8",
        inner: "#FFFFFF",
        border: "#D5E2DB",
        borderHi: "#A9C2B4",
        divider: "#E1ECE6",
        ink: "#132019",
        muted: "#4F6559",
        subtle: "#647A6E",
        leaf: "#16803C",
        leafLine: "#16A34A",
        leafTintOpacity: "0.07",
        sun: "#D97706",
        sunLine: "#D97706",
        sunTintOpacity: "0.08",
        water: "#0284C7",
        waterTintOpacity: "0.08",
        mint: "#059669",
      };

  const pfx = `hiw-${theme}`;
  const brandFont = "Avenir Next, -apple-system, 'Segoe UI', system-ui, sans-serif";
  const monoFont = "Menlo, ui-monospace, SFMono-Regular, monospace";

  const fanGlyph = (cx, cy, r) => `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${palette.inner}" stroke="${palette.borderHi}" stroke-width="1.4"/>
    <circle cx="${cx}" cy="${cy}" r="1.7" fill="${palette.ink}"/>
    <path d="M${cx} ${cy - 1.7} C${cx + 3.2} ${cy - 5.6} ${cx + 5.2} ${cy - 2.8} ${cx + 1.4} ${cy - 0.5} M${cx + 1.4} ${cy + 0.8} C${cx + 3.2} ${cy + 5.4} ${cx - 0.4} ${cy + 5.6} ${cx - 0.7} ${cy + 1.4} M${cx - 1.5} ${cy + 0.5} C${cx - 5.6} ${cy - 0.5} ${cx - 4.2} ${cy - 4.2} ${cx - 0.5} ${cy - 1.4}" fill="none" stroke="${palette.ink}" stroke-width="1.25" stroke-linecap="round"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 348" width="680" height="394" font-family="${brandFont}" role="img" aria-label="KrautControl architecture showing Outdoor air, Lung Room, Growbox 1..N, Control Engine P0 to P4, Dashboard, and Manual Hold">
  <defs>
    <pattern id="${pfx}-hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
      <line x1="0" y1="0" x2="0" y2="6" stroke="${palette.border}" stroke-width="1.3"/>
    </pattern>
    <linearGradient id="${pfx}-light" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="${palette.sunLine}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${palette.sunLine}" stop-opacity="0"/>
    </linearGradient>
    <marker id="${pfx}-m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.2" markerHeight="5.2" orient="auto">
      <path d="M1 1.6 L8.4 5 L1 8.4 Z" fill="${palette.muted}"/>
    </marker>
    <marker id="${pfx}-mt" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.2" markerHeight="5.2" orient="auto">
      <path d="M1 1.6 L8.4 5 L1 8.4 Z" fill="${palette.mint}"/>
    </marker>
    <marker id="${pfx}-lf" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.2" markerHeight="5.2" orient="auto">
      <path d="M1 1.6 L8.4 5 L1 8.4 Z" fill="${palette.leafLine}"/>
    </marker>
    <marker id="${pfx}-sn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.2" markerHeight="5.2" orient="auto">
      <path d="M1 1.6 L8.4 5 L1 8.4 Z" fill="${palette.sunLine}"/>
    </marker>
  </defs>

  <!-- Zone Headers -->
  <text x="56" y="24" text-anchor="middle" font-size="14.5" font-weight="600" letter-spacing="-0.1" fill="${palette.muted}">Outdoor</text>
  <text x="218" y="24" text-anchor="middle" font-size="14.5" font-weight="600" letter-spacing="-0.1" fill="${palette.ink}">Lung Room</text>
  <text x="444" y="24" text-anchor="middle" font-size="14.5" font-weight="600" letter-spacing="-0.1" fill="${palette.leaf}">Growbox 1..N</text>

  <!-- Ground Datum -->
  <line x1="16" y1="202" x2="584" y2="202" stroke="${palette.divider}" stroke-width="1.2"/>

  <!-- Lung Room Architectural Enclosure + Hatched Exterior Wall -->
  <path d="M118 40 H570 Q578 40 578 48 V202 H118 Z" fill="${palette.card}" stroke="${palette.border}" stroke-width="1.4"/>
  <rect x="104" y="40" width="14" height="162" fill="url(#${pfx}-hatch)" stroke="${palette.borderHi}" stroke-width="1.4"/>
  <rect x="102" y="70" width="18" height="36" rx="3" fill="${palette.inner}" stroke="${palette.mint}" stroke-width="1.5"/>

  <!-- Outdoor Air Intake -->
  <g fill="none" stroke="${palette.muted}" stroke-width="1.7" stroke-linecap="round">
    <path d="M20 80 Q38 74 56 80 T92 80" marker-end="url(#${pfx}-m)"/>
    <path d="M20 96 Q38 90 56 96 T92 96" marker-end="url(#${pfx}-m)"/>
  </g>
  <text x="56" y="123" text-anchor="middle" font-size="12.5" font-weight="500" fill="${palette.subtle}">Temp · RH</text>

  <!-- Lung Room Appliances (HRV & Climate share y=125 typographic baseline) -->
  <rect x="138" y="66" width="44" height="42" rx="8" fill="${palette.inner}" stroke="${palette.borderHi}" stroke-width="1.4"/>
  <path d="M149 77 L171 97 M171 77 L149 97" stroke="${palette.mint}" stroke-width="1.8" stroke-linecap="round"/>
  <text x="160" y="125" text-anchor="middle" font-size="12.5" font-weight="600" fill="${palette.muted}">HRV</text>

  <text x="242" y="125" text-anchor="middle" font-size="12.5" font-weight="600" fill="${palette.muted}">Climate</text>
  <rect x="218" y="134" width="48" height="68" rx="8" fill="${palette.inner}" stroke="${palette.borderHi}" stroke-width="1.4"/>
  <line x1="230" y1="148" x2="254" y2="148" stroke="${palette.muted}" stroke-width="1.5" stroke-linecap="round"/>
  <line x1="230" y1="156" x2="254" y2="156" stroke="${palette.muted}" stroke-width="1.5" stroke-linecap="round"/>
  <path d="M242 167 C242 167 249 177 249 181 A7 7 0 0 1 235 181 C235 177 242 167 242 167 Z" fill="none" stroke="${palette.mint}" stroke-width="1.6"/>

  <!-- Conditioned Intake Air Into Growbox -->
  <line x1="274" y1="172" x2="318" y2="172" stroke="${palette.mint}" stroke-width="1.9" stroke-dasharray="4 3" marker-end="url(#${pfx}-mt)"/>

  <!-- Stacked Offset Frame Behind Growbox (1..N) -->
  <path d="M342 58 V48 H554 V192 H542" fill="none" stroke="${palette.borderHi}" stroke-width="1.4" stroke-dasharray="4 3" stroke-linejoin="round"/>

  <!-- Primary Growbox -->
  <rect x="328" y="58" width="214" height="144" rx="10" fill="${palette.leafLine}" fill-opacity="${palette.leafTintOpacity}" stroke="${palette.leafLine}" stroke-width="1.6"/>
  <rect x="324" y="162" width="8" height="20" rx="2.5" fill="${palette.inner}" stroke="${palette.mint}" stroke-width="1.4"/>

  <!-- Carbon Filter + Fan Impeller + Exhaust -->
  <rect x="440" y="67" width="34" height="13" rx="3.5" fill="${palette.inner}" stroke="${palette.borderHi}" stroke-width="1.3"/>
  <line x1="448" y1="70" x2="448" y2="77" stroke="${palette.border}" stroke-width="1.2"/>
  <line x1="457" y1="70" x2="457" y2="77" stroke="${palette.border}" stroke-width="1.2"/>
  <line x1="466" y1="70" x2="466" y2="77" stroke="${palette.border}" stroke-width="1.2"/>
  <line x1="474" y1="73.5" x2="564" y2="73.5" stroke="${palette.muted}" stroke-width="1.7" stroke-linecap="round" marker-end="url(#${pfx}-m)"/>
  ${fanGlyph(496, 73.5, 8.5)}

  <!-- LED Bar + Light Cone -->
  <polygon points="388,92 468,92 484,126 372,126" fill="url(#${pfx}-light)"/>
  <line x1="386" y1="90" x2="470" y2="90" stroke="${palette.sunLine}" stroke-width="3" stroke-linecap="round"/>

  <!-- Plant & Pot + Irrigation -->
  <g transform="translate(428, 158)" fill="none" stroke="${palette.leaf}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M0 14 V-20"/>
    <path d="M0 -3 C-15 -7 -22 -16 -18 -25 C-8 -24 0 -15 0 -3 Z"/>
    <path d="M0 -9 C15 -13 22 -22 18 -31 C8 -30 0 -21 0 -9 Z"/>
    <path d="M-19 14 H19 L14 44 H-14 Z" stroke="${palette.borderHi}" stroke-width="1.5" fill="${palette.inner}" fill-opacity="0.55"/>
  </g>
  <rect x="492" y="179" width="18" height="23" rx="3.5" fill="${palette.water}" fill-opacity="${palette.waterTintOpacity}" stroke="${palette.water}" stroke-width="1.3"/>
  <path d="M501 179 V164 H441 V172" fill="none" stroke="${palette.water}" stroke-width="1.5" stroke-dasharray="3 2" stroke-linejoin="round"/>
  <circle cx="428" cy="186" r="2.8" fill="${palette.water}"/>

  <!-- Canopy & Lower Probes -->
  <line x1="328" y1="114" x2="348" y2="114" stroke="${palette.ink}" stroke-width="1.5"/>
  <circle cx="350" cy="114" r="3.2" fill="${palette.ink}"/>
  <line x1="328" y1="140" x2="348" y2="140" stroke="${palette.muted}" stroke-width="1.5"/>
  <circle cx="350" cy="140" r="3.2" fill="${palette.muted}"/>

  <!-- Control Loop Wiring -->
  <path d="M56 134 V297 H96" fill="none" stroke="${palette.muted}" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#${pfx}-m)"/>

  <line x1="176" y1="202" x2="176" y2="252" stroke="${palette.muted}" stroke-width="1.7" stroke-dasharray="4 3" marker-end="url(#${pfx}-m)"/>
  <text x="164" y="234" text-anchor="end" font-size="13.5" font-weight="500" fill="${palette.muted}">Sensors</text>

  <line x1="302" y1="260" x2="302" y2="221" stroke="${palette.leafLine}" stroke-width="1.9"/>
  <path d="M242 208 V221 H428 V208" fill="none" stroke="${palette.leafLine}" stroke-width="1.7"/>
  <line x1="242" y1="217" x2="242" y2="208" stroke="${palette.leafLine}" stroke-width="1.7" marker-end="url(#${pfx}-lf)"/>
  <line x1="428" y1="217" x2="428" y2="208" stroke="${palette.leafLine}" stroke-width="1.7" marker-end="url(#${pfx}-lf)"/>
  <circle cx="302" cy="221" r="2.7" fill="${palette.leafLine}"/>
  <text x="314" y="242" text-anchor="start" font-size="13.5" font-weight="600" fill="${palette.leaf}">Devices</text>

  <!-- Control Engine Card -->
  <rect x="104" y="260" width="248" height="74" rx="12" fill="${palette.card}" stroke="${palette.leafLine}" stroke-width="1.5"/>
  <text x="228" y="285" text-anchor="middle" font-size="15" font-weight="600" letter-spacing="-0.2" fill="${palette.ink}">Control Engine</text>
  <g transform="translate(118, 297)">
    <rect x="0" y="0" width="40" height="25" rx="6" fill="${palette.sunLine}" fill-opacity="${palette.sunTintOpacity}" stroke="${palette.sunLine}" stroke-width="1.3"/>
    <text x="20" y="17" text-anchor="middle" font-size="12.5" font-weight="700" font-family="${monoFont}" fill="${palette.sun}">P0</text>
    <rect x="45" y="0" width="40" height="25" rx="6" fill="${palette.sunLine}" fill-opacity="${palette.sunTintOpacity}" stroke="${palette.sunLine}" stroke-width="1.2" opacity="0.82"/>
    <text x="65" y="17" text-anchor="middle" font-size="12.5" font-weight="700" font-family="${monoFont}" fill="${palette.sun}">P1</text>
    <rect x="90" y="0" width="40" height="25" rx="6" fill="${palette.leafLine}" fill-opacity="${palette.leafTintOpacity}" stroke="${palette.leafLine}" stroke-width="1.3"/>
    <text x="110" y="17" text-anchor="middle" font-size="12.5" font-weight="700" font-family="${monoFont}" fill="${palette.leaf}">P2</text>
    <rect x="135" y="0" width="40" height="25" rx="6" fill="${palette.leafLine}" fill-opacity="${palette.leafTintOpacity}" stroke="${palette.leafLine}" stroke-width="1.3"/>
    <text x="155" y="17" text-anchor="middle" font-size="12.5" font-weight="700" font-family="${monoFont}" fill="${palette.leaf}">P3</text>
    <rect x="180" y="0" width="40" height="25" rx="6" fill="${palette.inner}" stroke="${palette.border}" stroke-width="1.2"/>
    <text x="200" y="17" text-anchor="middle" font-size="12.5" font-weight="700" font-family="${monoFont}" fill="${palette.muted}">P4</text>
  </g>

  <!-- Manual Hold & Dashboard -->
  <line x1="358" y1="284" x2="442" y2="284" stroke="${palette.muted}" stroke-width="1.6" marker-end="url(#${pfx}-m)"/>
  <line x1="442" y1="306" x2="358" y2="306" stroke="${palette.sunLine}" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#${pfx}-sn)"/>
  <text x="400" y="328" text-anchor="middle" font-size="12.5" font-weight="600" fill="${palette.sun}">Manual Hold</text>

  <rect x="448" y="260" width="130" height="74" rx="12" fill="${palette.card}" stroke="${palette.border}" stroke-width="1.4"/>
  <g transform="translate(472, 297)" fill="none" stroke="${palette.ink}" stroke-width="1.5" stroke-linejoin="round">
    <rect x="-9.5" y="-9.5" width="8" height="19" rx="2"/>
    <rect x="1" y="-9.5" width="9.5" height="8" rx="2"/>
    <rect x="1" y="1.5" width="9.5" height="8" rx="2"/>
  </g>
  <text x="529" y="302" text-anchor="middle" font-size="14.5" font-weight="600" letter-spacing="-0.2" fill="${palette.ink}">Dashboard</text>
</svg>
`;
}

/* -------------------------------------------------------------------------- *
 * SVG Invariant Verification, Output Planning & Atomic/Symlink-Safe I/O      *
 * -------------------------------------------------------------------------- */

const _VALID_XML_ENTITY_RE = /^&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/;
const _NON_FINITE_TOKEN_RE = /(?:\b|[MLHVCSQTAZ])(?:NaN|Infinity)\b|\bundefined\b/;
const _UNRESOLVED_CSS_VAR_RE = /\bvar\(\s*--/i;
const _SAFE_SVG_FILENAME_RE = /^[a-z0-9][a-z0-9._-]*\.svg$/i;

function _scanXmlTagEnd(svg, attrStart, tagName, label) {
  /** @type {string | null} */
  let quote = null;
  let lastNonWs = "";
  let pos = attrStart;
  const n = svg.length;

  while (pos < n) {
    const c = svg[pos];
    if (quote !== null) {
      if (c === quote) {
        quote = null;
      } else if (c === "&" && !_VALID_XML_ENTITY_RE.test(svg.slice(pos, pos + 16))) {
        throw new Error(`${label}: unescaped '&' in attribute at offset ${pos}`);
      } else if (c === "<") {
        throw new Error(`${label}: unescaped '<' in attribute at offset ${pos}`);
      }
      pos += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      lastNonWs = c;
      pos += 1;
      continue;
    }
    if (c === "<") {
      throw new Error(`${label}: unexpected '<' inside tag <${tagName}> at offset ${pos}`);
    }
    if (c === ">") {
      return { endPos: pos, lastNonWs };
    }
    if (!/\s/.test(c)) {
      lastNonWs = c;
    }
    pos += 1;
  }

  throw new Error(`${label}: unclosed tag <${tagName}> at offset ${attrStart}`);
}

/** Verify standalone SVG XML well-formedness, LF/no-BOM hygiene, unique IDs, and url(#...) refs. */
export function validateSvgMarkup(svg, label = "SVG") {
  if (typeof svg !== "string" || svg.length === 0) {
    throw new Error(`${label}: expected non-empty SVG string`);
  }
  if (svg.startsWith("\uFEFF")) {
    throw new Error(`${label}: unexpected UTF-8 BOM`);
  }
  if (svg.includes("\r")) {
    throw new Error(`${label}: expected LF-only line endings (found CR)`);
  }
  if (!svg.startsWith("<svg ") || !svg.endsWith("</svg>\n")) {
    throw new Error(`${label}: expected standalone <svg ...>...</svg> with trailing LF`);
  }
  if (_NON_FINITE_TOKEN_RE.test(svg)) {
    throw new Error(`${label}: contains non-finite or undefined value`);
  }
  if (_UNRESOLVED_CSS_VAR_RE.test(svg)) {
    throw new Error(`${label}: contains unresolved CSS custom property var(--...)`);
  }

  /** @type {string[]} */
  const tagStack = [];
  const ids = new Set();
  /** @type {string[]} */
  const urlRefs = [];
  let rootElements = 0;

  let i = 0;
  const n = svg.length;
  while (i < n) {
    const ch = svg[i];
    if (ch === "&") {
      if (!_VALID_XML_ENTITY_RE.test(svg.slice(i, i + 16))) {
        throw new Error(`${label}: unescaped '&' or invalid XML entity at offset ${i}`);
      }
      i += 1;
      continue;
    }
    if (ch !== "<") {
      i += 1;
      continue;
    }
    if (svg.startsWith("<!--", i)) {
      const end = svg.indexOf("-->", i + 4);
      if (end === -1) {
        throw new Error(`${label}: unclosed XML comment at offset ${i}`);
      }
      if (svg.slice(i + 4, end).includes("--")) {
        throw new Error(`${label}: illegal '--' inside XML comment at offset ${i}`);
      }
      i = end + 3;
      continue;
    }

    const isClose = svg[i + 1] === "/";
    let pos = isClose ? i + 2 : i + 1;
    const nameStart = pos;
    while (pos < n && /[A-Za-z0-9_:-]/.test(svg[pos])) pos += 1;
    const tagName = svg.slice(nameStart, pos);
    if (!tagName || !/^[A-Za-z_]/.test(tagName)) {
      throw new Error(`${label}: malformed tag or unescaped '<' at offset ${i}`);
    }

    const { endPos, lastNonWs } = _scanXmlTagEnd(svg, pos, tagName, label);
    const attrText = svg.slice(pos, endPos);

    if (isClose) {
      if (attrText.trim().length > 0) {
        throw new Error(`${label}: closing tag </${tagName}> cannot carry attributes`);
      }
      const expected = tagStack.pop();
      if (expected !== tagName) {
        throw new Error(
          `${label}: mismatched closing tag </${tagName}> (expected </${expected ?? "none"}>)`,
        );
      }
    } else {
      if (tagStack.length === 0) {
        rootElements += 1;
        if (rootElements > 1) {
          throw new Error(`${label}: multiple root XML elements`);
        }
      }
      for (const m of attrText.matchAll(/\bid=(?:"([^"]+)"|'([^']+)')/g)) {
        const idVal = m[1] ?? m[2];
        if (ids.has(idVal)) {
          throw new Error(`${label}: duplicate SVG id "${idVal}"`);
        }
        ids.add(idVal);
      }
      for (const m of attrText.matchAll(/\burl\(#([^)]+)\)/g)) {
        urlRefs.push(m[1]);
      }
      if (lastNonWs !== "/") {
        tagStack.push(tagName);
      }
    }
    i = endPos + 1;
  }

  if (tagStack.length > 0) {
    throw new Error(`${label}: unclosed XML tag(s): ${tagStack.join(", ")}`);
  }
  for (const ref of urlRefs) {
    if (!ids.has(ref)) {
      throw new Error(`${label}: dangling SVG reference url(#${ref})`);
    }
  }
}

export function buildGuideOutputs() {
  return [
    ["ch00-tent-airflow-setup.svg", buildCh00TentAirflow()],
    ["ch01-lifecycle-photoperiod.svg", buildCh01Lifecycle()],
    ["ch02-propagation-clones-breeding.svg", buildCh02Propagation()],
    ["ch03-ppfd-dli-distance.svg", buildCh03PpfdDli()],
    ["ch04-vpd-coupled-climate.svg", buildCh04VpdCoupled()],
    ["ch05-substrate-dryback-curves.svg", buildCh05Dryback()],
    ["ch06-ph-nutrient-availability.svg", buildCh06PhChart()],
    [
      "nutrient-deficiencies-overview.svg",
      buildSymptomSheet({
        title: "Nutrient & Salt-Stress Leaf Patterns (Ch. 06)",
        subtitle:
          "Mobile deficiencies start on lower leaves (N, Mg, K); immobile ones on upper shoots (Ca, Fe).",
        cols: 3,
        items: [
          { id: "n_def", title: "Nitrogen (N)", sub: "Lower · uniform yellow", badge: "Mobile" },
          { id: "mg_def", title: "Magnesium (Mg)", sub: "Lower · green veins", badge: "Mobile" },
          { id: "k_def", title: "Potassium (K)", sub: "Lower · burnt margins", badge: "Mobile" },
          {
            id: "ca_def",
            title: "Calcium (Ca)",
            sub: "Upper · rust spots",
            badge: "Immob.",
            badgeColor: C.amber,
            badgeBg: C.amberSoft,
          },
          {
            id: "fe_lock",
            title: "Iron Lockout (Fe)",
            sub: "Upper · crisp veins",
            badge: "Immob.",
            badgeColor: C.amber,
            badgeBg: C.amberSoft,
          },
          {
            id: "ec_burn",
            title: "High EC Burn",
            sub: "Canopy · 1–3 mm tips",
            badge: "Salt EC",
            badgeColor: C.red,
            badgeBg: C.redSoft,
          },
        ],
      }),
    ],
    ["ch07-canopy-training-methods.svg", buildCh07Training()],
    [
      "diagnostics-patterns-overview.svg",
      buildSymptomSheet({
        title: "Common Indoor Stress, Pest & Mold Patterns (Ch. 08)",
        subtitle:
          "Check leaf posture, undersides (30×/60× loupe), and dense bud cores before adjusting fertilizer.",
        cols: 4,
        items: [
          { id: "light_stress", title: "Light / Tacoing", sub: "Upward curl + pale tip" },
          { id: "n_tox", title: "N Toxicity (Claw)", sub: "Dark glossy · hooked" },
          { id: "overwater", title: "Overwatering", sub: "Heavy droop · wet pot" },
          { id: "underwater", title: "Underwatering", sub: "Limp · dry light pot" },
          { id: "pm", title: "Powdery Mildew", sub: "White flour patches" },
          { id: "mites", title: "Spider Mites", sub: "Stippling + webbing" },
          { id: "thrips", title: "Thrips", sub: "Silvery trails + frass" },
          { id: "botrytis", title: "Botrytis (Bud Rot)", sub: "Grey core · loose leaf" },
        ],
      }),
    ],
    ["ch09-trichomes-and-6060-drying.svg", buildCh09TrichomesDrying()],
    ["ch10-terpenes-aroma-volatility.svg", buildCh10Terpenes()],
    ["ch11-solventless-processing-edibles.svg", buildCh11Processing()],
    ["ch12-ecs-actives-and-onset.svg", buildCh12Ecs()],
    ["ch13-history-domestication-timeline.svg", buildCh13History()],
    ["ch14-evidence-hierarchy.svg", buildCh14Evidence()],
    ["ch15-priority-stack-and-dewpoint.svg", buildCh15ControlTheory()],
  ];
}

export function buildExpectedOutputs({
  docsImagesDir = DEFAULT_DOCS_IMAGES_DIR,
  guideDir = path.join(path.resolve(docsImagesDir), "guide"),
} = {}) {
  const resolvedDocsImagesDir = path.resolve(docsImagesDir);
  const resolvedGuideDir = path.resolve(guideDir);
  const guideOutputs = buildGuideOutputs();
  const readmeOutputs = [
    ["how-it-works-light.svg", buildHowItWorks("light")],
    ["how-it-works-dark.svg", buildHowItWorks("dark")],
  ];

  /** @type {Array<{ targetPath: string, filename: string, svg: string, kind: "guide" | "readme" }>} */
  const entries = [];
  const seenTargets = new Set();

  const register = (dir, filename, svg, kind) => {
    if (
      typeof filename !== "string" ||
      !_SAFE_SVG_FILENAME_RE.test(filename) ||
      path.basename(filename) !== filename
    ) {
      throw new Error(`Unsafe generated SVG filename: ${String(filename)}`);
    }
    validateSvgMarkup(svg, filename);
    const targetPath = path.join(dir, filename);
    if (seenTargets.has(targetPath)) {
      throw new Error(`Duplicate generated SVG target path: ${targetPath}`);
    }
    seenTargets.add(targetPath);
    entries.push({ targetPath, filename, svg, kind });
  };

  for (const [filename, svg] of guideOutputs) {
    register(resolvedGuideDir, filename, svg, "guide");
  }
  for (const [filename, svg] of readmeOutputs) {
    register(resolvedDocsImagesDir, filename, svg, "readme");
  }

  return { guideOutputs, readmeOutputs, entries };
}

function displayPath(targetPath, baseRoot = repoRoot) {
  const rel = path.relative(baseRoot, targetPath);
  if (!rel) return ".";
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    return rel.split(path.sep).join("/");
  }
  return targetPath;
}

function formatErrorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}

function inspectPathNoFollow(targetPath) {
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) return { kind: "symlink", error: null };
    if (st.isDirectory()) return { kind: "dir", error: null };
    if (st.isFile()) return { kind: "file", error: null };
    return { kind: "other", error: null };
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return { kind: "missing", error: null };
    }
    return { kind: "error", error: err };
  }
}

function assertNotFilesystemRoot(resolvedDir, label) {
  if (resolvedDir === path.dirname(resolvedDir)) {
    throw new Error(`Refusing to use filesystem root as ${label}: ${resolvedDir}`);
  }
}

function isNestedPath(parentDir, childPath) {
  const rel = path.relative(parentDir, childPath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function _inspectDirSegment(dirPath, displayRoot) {
  const check = inspectPathNoFollow(dirPath);
  if (check.kind === "symlink") {
    return {
      status: "invalid",
      error: `Symlink at output directory: ${displayPath(dirPath, displayRoot)}`,
    };
  }
  if (check.kind === "file" || check.kind === "other") {
    return {
      status: "invalid",
      error: `Non-directory at output directory: ${displayPath(dirPath, displayRoot)}`,
    };
  }
  if (check.kind === "error") {
    return {
      status: "invalid",
      error: `Cannot inspect output directory ${displayPath(dirPath, displayRoot)}: ${formatErrorMessage(check.error)}`,
    };
  }
  return { status: check.kind === "missing" ? "missing" : "dir", error: null };
}

/** Inspect a directory and optional nested chain via `lstatSync` without following symlinks. */
function inspectDirectoryChain(baseDir, targetDir, displayRoot) {
  const baseResult = _inspectDirSegment(baseDir, displayRoot);
  if (baseResult.status !== "dir" || targetDir === baseDir) {
    return baseResult;
  }

  // Walk every relative segment inside `baseDir` so intermediate symlinks cannot be traversed.
  const relParts = path.relative(baseDir, targetDir).split(path.sep);
  let cursor = baseDir;
  for (const part of relParts) {
    cursor = path.join(cursor, part);
    const segmentResult = _inspectDirSegment(cursor, displayRoot);
    if (segmentResult.status !== "dir") {
      return segmentResult;
    }
  }
  return { status: "dir", error: null };
}

/** Write UTF-8 LF text atomically via a same-directory exclusive temp file and rename. */
export function writeFileAtomically(targetPath, content) {
  if (typeof content !== "string") {
    throw new Error(`Expected string content for atomic write: ${targetPath}`);
  }
  if (content.startsWith("\uFEFF")) {
    throw new Error(`Refusing to write UTF-8 BOM to: ${targetPath}`);
  }
  if (content.includes("\r")) {
    throw new Error(`Refusing to write non-LF line endings to: ${targetPath}`);
  }
  const resolvedTarget = path.resolve(targetPath);
  const dir = path.dirname(resolvedTarget);
  const dirState = inspectPathNoFollow(dir);
  if (dirState.kind === "symlink") {
    throw new Error(`Refusing to write into symlinked directory: ${dir}`);
  }
  if (dirState.kind !== "dir") {
    throw new Error(`Output directory does not exist or is not a directory: ${dir}`);
  }
  const targetState = inspectPathNoFollow(resolvedTarget);
  if (targetState.kind === "symlink") {
    throw new Error(`Refusing to overwrite symlink: ${resolvedTarget}`);
  }
  if (targetState.kind !== "missing" && targetState.kind !== "file") {
    throw new Error(`Refusing to overwrite non-regular file: ${resolvedTarget}`);
  }

  const base = path.basename(resolvedTarget);
  const tmpPath = path.join(
    dir,
    `.${base}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  const buf = Buffer.from(content, "utf8");
  let created = false;
  try {
    // O_EXCL prevents following a pre-existing symlink at tmpPath; 0o644 keeps normal file perms.
    const fd = fs.openSync(
      tmpPath,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
      0o644,
    );
    created = true;
    try {
      let offset = 0;
      while (offset < buf.length) {
        offset += fs.writeSync(fd, buf, offset, buf.length - offset);
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, resolvedTarget);
    created = false;
  } finally {
    if (created) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Preserve the original write/rename failure as the primary error.
      }
    }
  }
}

/** Verify all generated handbook and README SVGs without creating or mutating any files. */
export function checkGeneratedSvgs({
  docsImagesDir = DEFAULT_DOCS_IMAGES_DIR,
  guideDir = path.join(path.resolve(docsImagesDir), "guide"),
  displayRoot = repoRoot,
  outputs,
} = {}) {
  const resolvedDocsImagesDir = path.resolve(docsImagesDir);
  const resolvedGuideDir = path.resolve(guideDir);
  assertNotFilesystemRoot(resolvedDocsImagesDir, "output directory");
  assertNotFilesystemRoot(resolvedGuideDir, "guide directory");

  const planned =
    outputs ??
    buildExpectedOutputs({
      docsImagesDir: resolvedDocsImagesDir,
      guideDir: resolvedGuideDir,
    });
  /** @type {string[]} */
  const errors = [];

  const docsDirState = inspectDirectoryChain(
    resolvedDocsImagesDir,
    resolvedDocsImagesDir,
    displayRoot,
  );
  const guideNested =
    resolvedGuideDir === resolvedDocsImagesDir ||
    isNestedPath(resolvedDocsImagesDir, resolvedGuideDir);
  const guideDirState =
    guideNested && docsDirState.status === "invalid"
      ? { status: "invalid", error: null }
      : guideNested
        ? inspectDirectoryChain(resolvedDocsImagesDir, resolvedGuideDir, displayRoot)
        : inspectDirectoryChain(resolvedGuideDir, resolvedGuideDir, displayRoot);

  if (docsDirState.error) errors.push(docsDirState.error);
  if (guideDirState.error) errors.push(guideDirState.error);

  for (const entry of planned.entries) {
    const parentState = entry.kind === "guide" ? guideDirState : docsDirState;
    if (parentState.status === "invalid") {
      continue;
    }
    const rel = displayPath(entry.targetPath, displayRoot);
    if (parentState.status === "missing") {
      errors.push(`Missing generated SVG: ${rel}`);
      continue;
    }
    const fileState = inspectPathNoFollow(entry.targetPath);
    if (fileState.kind === "missing") {
      errors.push(`Missing generated SVG: ${rel}`);
      continue;
    }
    if (fileState.kind === "symlink") {
      errors.push(`Symlink at generated SVG path: ${rel}`);
      continue;
    }
    if (fileState.kind !== "file") {
      errors.push(`Non-regular file at generated SVG path: ${rel}`);
      continue;
    }
    let actualBuf;
    try {
      actualBuf = fs.readFileSync(entry.targetPath);
    } catch (err) {
      errors.push(`Cannot read generated SVG ${rel}: ${formatErrorMessage(err)}`);
      continue;
    }
    const expectedBuf = Buffer.from(entry.svg, "utf8");
    if (Buffer.compare(actualBuf, expectedBuf) !== 0) {
      errors.push(`Out-of-sync generated SVG: ${rel}`);
    }
  }

  const expectedGuideNames = new Set(planned.guideOutputs.map(([filename]) => filename));
  if (guideDirState.status === "dir") {
    let dirEntries;
    try {
      dirEntries = fs
        .readdirSync(resolvedGuideDir, { withFileTypes: true })
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } catch (err) {
      errors.push(
        `Cannot read guide output directory ${displayPath(resolvedGuideDir, displayRoot)}: ${formatErrorMessage(err)}`,
      );
      dirEntries = [];
    }
    const guideDisplay = displayPath(resolvedGuideDir, displayRoot);
    for (const entry of dirEntries) {
      if (expectedGuideNames.has(entry.name)) {
        continue;
      }
      if (entry.isSymbolicLink()) {
        errors.push(`Unexpected symlink in ${guideDisplay}/: ${entry.name}`);
      } else if (entry.name.toLowerCase().endsWith(".svg")) {
        errors.push(`Unexpected extra SVG in ${guideDisplay}/: ${entry.name}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    guideCount: planned.guideOutputs.length,
    readmeCount: planned.readmeOutputs.length,
  };
}

/** Pre-flight validate target paths and write all generated SVGs atomically. */
export function writeGeneratedSvgs({
  docsImagesDir = DEFAULT_DOCS_IMAGES_DIR,
  guideDir = path.join(path.resolve(docsImagesDir), "guide"),
  displayRoot = repoRoot,
  outputs,
} = {}) {
  const resolvedDocsImagesDir = path.resolve(docsImagesDir);
  const resolvedGuideDir = path.resolve(guideDir);
  assertNotFilesystemRoot(resolvedDocsImagesDir, "output directory");
  assertNotFilesystemRoot(resolvedGuideDir, "guide directory");

  const planned =
    outputs ??
    buildExpectedOutputs({
      docsImagesDir: resolvedDocsImagesDir,
      guideDir: resolvedGuideDir,
    });

  const docsDirState = inspectDirectoryChain(
    resolvedDocsImagesDir,
    resolvedDocsImagesDir,
    displayRoot,
  );
  if (docsDirState.error) {
    throw new Error(`Refusing to write: ${docsDirState.error}`);
  }
  const guideNested =
    resolvedGuideDir === resolvedDocsImagesDir ||
    isNestedPath(resolvedDocsImagesDir, resolvedGuideDir);
  const guideDirState = guideNested
    ? inspectDirectoryChain(resolvedDocsImagesDir, resolvedGuideDir, displayRoot)
    : inspectDirectoryChain(resolvedGuideDir, resolvedGuideDir, displayRoot);
  if (guideDirState.error) {
    throw new Error(`Refusing to write: ${guideDirState.error}`);
  }

  // Pre-flight inspect every planned file path before creating or modifying any files on disk.
  for (const entry of planned.entries) {
    const parentState = entry.kind === "guide" ? guideDirState : docsDirState;
    if (parentState.status === "missing") {
      continue;
    }
    const fileState = inspectPathNoFollow(entry.targetPath);
    const rel = displayPath(entry.targetPath, displayRoot);
    if (fileState.kind === "symlink") {
      throw new Error(`Refusing to write through symlink: ${rel}`);
    }
    if (fileState.kind === "dir" || fileState.kind === "other") {
      throw new Error(`Refusing to overwrite non-regular file: ${rel}`);
    }
    if (fileState.kind === "error") {
      throw new Error(`Cannot inspect target SVG ${rel}: ${formatErrorMessage(fileState.error)}`);
    }
  }

  fs.mkdirSync(resolvedDocsImagesDir, { recursive: true });
  fs.mkdirSync(resolvedGuideDir, { recursive: true });
  for (const entry of planned.entries) {
    writeFileAtomically(entry.targetPath, entry.svg);
  }

  return {
    ok: true,
    errors: [],
    guideCount: planned.guideOutputs.length,
    readmeCount: planned.readmeOutputs.length,
  };
}

/** Parse CLI flags accepted by `tools/generate_guide_svgs.mjs`. */
export function parseCliArgs(argv) {
  let check = false;
  let help = false;
  /** @type {string[]} */
  const unknownArgs = [];

  for (const arg of argv) {
    if (arg === "--check") {
      check = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      unknownArgs.push(arg);
    }
  }

  return { check, help, unknownArgs };
}

export function runGuideSvgGenerator({
  check = false,
  docsImagesDir = DEFAULT_DOCS_IMAGES_DIR,
  guideDir = path.join(path.resolve(docsImagesDir), "guide"),
  displayRoot = repoRoot,
  log = console.log,
  error = console.error,
} = {}) {
  const resolvedDocsImagesDir = path.resolve(docsImagesDir);
  const resolvedGuideDir = path.resolve(guideDir);
  const outputs = buildExpectedOutputs({
    docsImagesDir: resolvedDocsImagesDir,
    guideDir: resolvedGuideDir,
  });

  if (check) {
    const result = checkGeneratedSvgs({
      docsImagesDir: resolvedDocsImagesDir,
      guideDir: resolvedGuideDir,
      displayRoot,
      outputs,
    });
    if (!result.ok) {
      for (const err of result.errors) {
        error(`ERROR: ${err}`);
      }
      error("Run `make svg-gen` to regenerate SVG assets.");
      return result;
    }
    log(
      `Verified ${result.guideCount} handbook SVG diagrams and ${result.readmeCount} README architecture SVGs are in sync.`,
    );
    return result;
  }

  const result = writeGeneratedSvgs({
    docsImagesDir: resolvedDocsImagesDir,
    guideDir: resolvedGuideDir,
    displayRoot,
    outputs,
  });
  log(
    `Generated ${result.guideCount} handbook SVG diagrams under ${displayPath(resolvedGuideDir, displayRoot)}/ and ${result.readmeCount} README architecture SVGs under ${displayPath(resolvedDocsImagesDir, displayRoot)}/.`,
  );
  return result;
}

function _isDirectExecution() {
  if (!process.argv[1]) return false;
  const resolved = path.resolve(process.argv[1]);
  let canonical = resolved;
  try {
    // Resolve symlinks (e.g. /tmp -> /private/tmp on macOS) to match Node's canonical import.meta.url.
    canonical = fs.realpathSync(resolved);
  } catch {
    // Fall back to lexical resolution when argv[1] does not refer to an on-disk path.
  }
  return import.meta.url === pathToFileURL(canonical).href;
}

// Only auto-run when invoked as CLI; unit tests import functions directly.
if (_isDirectExecution()) {
  const { check, help, unknownArgs } = parseCliArgs(process.argv.slice(2));
  if (unknownArgs.length > 0) {
    console.error(`ERROR: Unknown argument(s): ${unknownArgs.join(", ")}\n${USAGE}`);
    process.exitCode = 2;
  } else if (help) {
    console.log(USAGE);
  } else {
    try {
      const result = runGuideSvgGenerator({ check });
      if (!result.ok) {
        process.exitCode = 1;
      }
    } catch (err) {
      console.error(`ERROR: ${formatErrorMessage(err)}`);
      process.exitCode = 1;
    }
  }
}
