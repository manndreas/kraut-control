#!/usr/bin/env node
/**
 * Generate unified Light/Dark-safe botanical & scientific SVG diagrams under
 * docs/images/guide/ for all handbook chapters (Ch. 00–10).
 *
 * Pulls symptom art, psychrometrics, and phase/substrate targets directly from
 * frontend/src/cards/field_guide/ (Single Source of Truth).
 */

import fs from "node:fs";
import path from "node:path";
import {
  FALLBACK_PHASES,
  FALLBACK_SUBSTRATES,
} from "../frontend/src/cards/field_guide/fallbacks.ts";
import { svpKpa } from "../frontend/src/cards/field_guide/physics.ts";
import {
  renderBotanicalLeafEmblem,
  renderSymptomSvg,
} from "../frontend/src/cards/field_guide/svgs.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const outDir = path.join(repoRoot, "docs/images/guide");
const checkOnly = process.argv.includes("--check");

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const LAYOUT = {
  padX: 20,
  headerH: 60,
  contentTop: 76,
  footerGap: 24,
  footerPadBottom: 14,
};
const TYPE = {
  title: 16,
  subtitle: 11.5,
  panelTitle: 12.5,
  cardTitle: 11,
  body: 10,
  small: 9.5,
  footer: 10,
};
const C = {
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
};

function escXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapDiagram({ width, contentBottom, height, title, subtitle, footer, body, defs = "" }) {
  const totalHeight =
    contentBottom !== undefined
      ? contentBottom + LAYOUT.footerGap + LAYOUT.footerPadBottom
      : height;
  const footerY = totalHeight - LAYOUT.footerPadBottom;
  const foot =
    footer ||
    "KrautControl Field Guide · Open botanical & physics reference (100% local deterministic targets).";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" width="${width}" height="${totalHeight}" font-family="${FONT}" role="img" aria-label="${escXml(title)}">
  ${defs ? `<defs>${defs}</defs>` : ""}
  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${totalHeight - 1.5}" rx="14" fill="${C.bg}" stroke="${C.border}" stroke-width="1.5"/>
  <path d="M14 1.5 H${width - 14} Q${width - 1.5} 1.5 ${width - 1.5} 14 V${LAYOUT.headerH} H1.5 V14 Q1.5 1.5 14 1.5 Z" fill="${C.header}"/>
  <line x1="1.5" y1="${LAYOUT.headerH}" x2="${width - 1.5}" y2="${LAYOUT.headerH}" stroke="${C.borderSoft}" stroke-width="1"/>
  <text x="${LAYOUT.padX}" y="27" font-size="${TYPE.title}" font-weight="700" fill="${C.ink}">${escXml(title)}</text>
  <text x="${LAYOUT.padX}" y="46" font-size="${TYPE.subtitle}" fill="${C.muted}">${escXml(subtitle)}</text>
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

/**
 * Calm, closed 6-bract nested botanical cannabis cola (Variant 1: Nested Bract Cone)
 * for chapter diagrams (Ch. 00, Ch. 01 & Ch. 06).
 */
function miniColaCluster(cx, cy, scale = 1, tone = "green") {
  const palettes = {
    green: {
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
    },
    early_amber: {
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
    },
    late_amber: {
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
    },
    drying_blue: {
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
    },
  };
  const P = palettes[tone] || palettes.green;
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

// Strip outer <svg> and substitute exact HA CSS-var strings from `svgs.ts` with static colors;
// standalone SVG <img> embeds cannot resolve Lovelace custom properties.
function extractInner(svgMarkup) {
  const m = svgMarkup.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
  if (!m) throw new Error("Failed to extract inner SVG");
  return m[1]
    .replace('fill="var(--secondary-background-color, rgba(127,127,127,0.08))"', `fill="${C.card}"`)
    .replace('stroke="var(--divider-color, rgba(127,127,127,0.28))"', `stroke="${C.border}"`);
}

/* -------------------------------------------------------------------------- *
 * Ch. 05 & Ch. 07 Overview Posters (Single Source of Truth from svgs.ts)     *
 * -------------------------------------------------------------------------- */

function buildSymptomSheet({ title, subtitle, cols, items }) {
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
 * Ch. 00 — Tent Architecture & Coupled Lung-Room Airflow                     *
 * -------------------------------------------------------------------------- */

function buildCh00TentAirflow() {
  const defs = `
    <marker id="arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="${C.blue}"/></marker>
    <marker id="arr-t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="${C.teal}"/></marker>
    <marker id="arr-o" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="${C.orange}"/></marker>
    <linearGradient id="led-beam" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f7d154" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#f7d154" stop-opacity="0.02"/>
    </linearGradient>
    <linearGradient id="pot-grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#785b45"/>
      <stop offset="100%" stop-color="#523d2d"/>
    </linearGradient>
  `;

  const principles = [
    ["1.", "Bottom intake → top filter", "follows natural warm air rise"],
    ["2.", "Gentle oscillating airflow", "breaks humid leaf micro-layer"],
    ["3.", "Shaded canopy sensor", "no direct LED radiation bias"],
    ["4.", "Carbon cap ≤ 68% RH", "preserves activated carbon"],
    ["5.", "Floor leak sensor (P0)", "instant pump cutoff on spill"],
  ]
    .map(([num, head, desc], i) => {
      const y = 216 + i * 38;
      return `
  <text x="638" y="${y}" font-size="10.5" font-weight="700" fill="${C.ink}">${num}</text>
  <text x="653" y="${y}" font-size="10.5" font-weight="600" fill="${C.ink}">${escXml(head)}</text>
  <text x="653" y="${y + 14}" font-size="${TYPE.small}" fill="${C.subtle}">${escXml(desc)}</text>`;
    })
    .join("");

  const body = `
  <!-- Lung Room Left -->
  <rect x="20" y="76" width="196" height="318" rx="12" fill="${C.blueSoft}" stroke="#9ec5e3" stroke-width="1.4" stroke-dasharray="5 3"/>
  <text x="118" y="99" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.blue}">Lung Room (Intake)</text>
  <text x="118" y="116" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">T_room · RH_room · AH (g/m³)</text>

  <rect x="34" y="132" width="168" height="60" rx="8" fill="#ffffff" stroke="#b5d3eb" stroke-width="1.1"/>
  <text x="118" y="152" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Dehumidifier / HRV</text>
  <text x="118" y="168" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">RH ≤ 62% mold ceiling</text>
  <text x="118" y="183" text-anchor="middle" font-size="${TYPE.body}" fill="${C.blue}">Pre-conditions intake air</text>

  <rect x="34" y="204" width="168" height="48" rx="8" fill="#ffffff" stroke="#b5d3eb" stroke-width="1.1"/>
  <text x="118" y="224" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Room Sensor + Window</text>
  <text x="118" y="240" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">ΔAH = AH_tent − AH_room</text>

  <rect x="34" y="264" width="168" height="60" rx="8" fill="#ffffff" stroke="#9ec5e3" stroke-width="1.1"/>
  <text x="118" y="284" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.blue}">Passive Intake</text>
  <text x="118" y="300" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Light-trapped bottom vent</text>
  <text x="118" y="315" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Negative pressure (−ΔP)</text>

  <!-- Growbox Cross-Section Center -->
  <rect x="248" y="76" width="328" height="318" rx="10" fill="#fafcfa" stroke="#2d4433" stroke-width="2.4"/>
  <text x="412" y="97" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Growbox (Negative Pressure)</text>

  <!-- Passive Intake Arrow cleanly at bottom vent below text -->
  <rect x="243" y="347" width="10" height="22" rx="2" fill="#e1f0fb" stroke="${C.blue}" stroke-width="1.2"/>
  <path d="M192 358 H292" stroke="${C.blue}" stroke-width="2.6" fill="none" marker-end="url(#arr-b)"/>

  <!-- Top Carbon Filter + Inline EC Fan -->
  <rect x="266" y="104" width="104" height="34" rx="8" fill="#3f4d45" stroke="#243029" stroke-width="1.3"/>
  <text x="318" y="125" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="#ffffff">Carbon Filter</text>
  <rect x="384" y="102" width="92" height="38" rx="8" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.4"/>
  <text x="430" y="119" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">EC Exhaust</text>
  <text x="430" y="133" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">25–100% PWM</text>
  <line x1="370" y1="121" x2="383" y2="121" stroke="#2d4433" stroke-width="3"/>

  <!-- Exhaust Duct Out Right -->
  <path d="M476 121 H614" stroke="${C.orange}" stroke-width="2.8" fill="none" marker-end="url(#arr-o)"/>
  <rect x="624" y="76" width="196" height="76" rx="10" fill="${C.amberSoft}" stroke="#e3b768" stroke-width="1.3"/>
  <text x="722" y="101" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.orange}">Warm / Humid Exhaust</text>
  <text x="722" y="120" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Vented outside or to</text>
  <text x="722" y="135" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">filtered room extraction</text>

  <!-- LED Light Bar + Cone -->
  <polygon points="311,180 513,180 551,296 273,296" fill="url(#led-beam)"/>
  <rect x="307" y="168" width="210" height="12" rx="4" fill="#3a454d" stroke="#1e272e" stroke-width="1.2"/>
  <rect x="317" y="177" width="190" height="3" rx="1" fill="#f5c43d"/>
  <rect x="309" y="149" width="206" height="15" rx="4" fill="#fafcfa" opacity="0.92"/>
  <text x="412" y="160" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.amber}">Dimmable LED · 30–50 cm · PPFD / DLI</text>

  <!-- Upward Thermal/Moisture Convection Arrows routed cleanly around LED bar -->
  <path d="M289 226 Q280 186 291 148" stroke="${C.orange}" stroke-width="1.8" stroke-dasharray="3 2.5" fill="none" marker-end="url(#arr-o)"/>
  <path d="M538 198 Q549 162 484 136" stroke="${C.orange}" stroke-width="1.8" stroke-dasharray="3 2.5" fill="none" marker-end="url(#arr-o)"/>

  <!-- Botanical Canopy Plant + Tapered Pot -->
  <path d="M343 336 L351 384 Q352 386 355 386 H469 Q472 386 473 384 L481 336 Z" fill="url(#pot-grad)" stroke="#3d2c20" stroke-width="1.4" stroke-linejoin="round"/>
  <rect x="339" y="332" width="146" height="6" rx="2.5" fill="#82634b" stroke="#3d2c20" stroke-width="1.2"/>
  <text x="412" y="366" text-anchor="middle" font-size="10.5" font-weight="700" fill="#f7f1eb">Root Zone · VWC / Drip</text>

  <!-- Main stem, branches & lower fan-leaf petioles -->
  <path d="M412 332 V254 M412 314 L369 282 M412 314 L455 282 M412 296 L389 270 M412 296 L435 270" stroke="#225c2b" stroke-width="2.8" stroke-linecap="round"/>
  <path d="M412 322 Q393 316 373 306 M412 322 Q431 316 451 306" stroke="#225c2b" stroke-width="1.9" stroke-linecap="round" fill="none"/>
  ${miniFanLeaf(371, 304, 0.95, -34, "#398a47")}
  ${miniFanLeaf(453, 304, 0.95, 34, "#398a47")}
  ${miniFanLeaf(412, 292, 1.02, 0, "#439951")}
  ${miniColaCluster(367, 277, 0.88)}
  ${miniColaCluster(457, 277, 0.88)}
  ${miniColaCluster(389, 261, 0.82)}
  ${miniColaCluster(435, 261, 0.82)}
  ${miniColaCluster(412, 247, 1.0)}

  <!-- Circulation Fans rendered AFTER plant so both arrowheads stay 100% unobstructed -->
  <circle cx="274" cy="252" r="13" fill="${C.tealSoft}" stroke="${C.teal}" stroke-width="1.4"/>
  <text x="274" y="255.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="${C.teal}">FAN</text>
  <path d="M290 252 Q332 243 370 252" stroke="${C.teal}" stroke-width="1.7" stroke-dasharray="4 3" fill="none" marker-end="url(#arr-t)"/>

  <circle cx="550" cy="308" r="13" fill="${C.tealSoft}" stroke="${C.teal}" stroke-width="1.4"/>
  <text x="550" y="311.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="${C.teal}">FAN</text>
  <path d="M534 308 Q506 316 476 309" stroke="${C.teal}" stroke-width="1.7" stroke-dasharray="4 3" fill="none" marker-end="url(#arr-t)"/>

  <!-- Shaded Canopy Sensor Badge (cleanly right of canopy) -->
  <rect x="478" y="206" width="88" height="36" rx="6" fill="#ffffff" stroke="${C.green}" stroke-width="1.3"/>
  <text x="522" y="222" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.green}">Canopy Sensor</text>
  <text x="522" y="235" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">Shaded · Leaf VPD</text>

  <!-- Right Side Safety & Sensor Legend Card -->
  <rect x="624" y="166" width="196" height="228" rx="10" fill="${C.card}" stroke="${C.border}" stroke-width="1.2"/>
  <text x="638" y="191" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Key Setup Principles</text>
  ${principles}
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 394,
    title: "Growbox Architecture & Coupled Lung-Room Airflow (Ch. 00)",
    subtitle:
      "Passive bottom intake, shaded canopy probes, oscillating air mixing, and top-mounted carbon filter + EC exhaust.",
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

function buildCh01Lifecycle() {
  const phaseVisuals = {
    seedling: { name: "Seedling", dur: "1–2 w", color: "#5db87a" },
    early_veg: { name: "Early Veg", dur: "2–3 w", color: "#3ea35f" },
    late_veg: { name: "Late Veg", dur: "2–3 w", color: "#2b8a4b" },
    stretch: { name: "Stretch", dur: "2–3 w", color: "#4d9132" },
    early_flower: { name: "Early Flower", dur: "3–4 w", color: "#c98b1e" },
    late_flower: { name: "Late Flower", dur: "2–3 w", color: "#b86b1a" },
    drying: { name: "Drying 60/60", dur: "10–14 d", color: "#4e7c9e" },
    curing: { name: "Curing", dur: "3–8 w+", color: "#6c4899" },
  };
  const stages = FALLBACK_PHASES.map((p) => {
    const vis = phaseVisuals[p.phase] || { name: p.phase, dur: "", color: C.green };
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
  <text x="${cx}" y="92" text-anchor="middle" font-size="10.5" font-weight="700" fill="#ffffff">${st.name}</text>
  ${phaseStageGlyph(st.phase, cx, 151)}
  <text x="${cx}" y="172" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.ink}">${st.dur}</text>
  <text x="${cx}" y="190" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">VPD ${st.vpd}</text>
  <text x="${cx}" y="205" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">RH ${st.rh}</text>
  <text x="${cx}" y="220" text-anchor="middle" font-size="${TYPE.small}" fill="${C.muted}">DLI ${st.dli}</text>`;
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
  <text x="${startX + (vegW + colGap + flwW) / 2}" y="354" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">Constant 18/6 or 20/4 from Seedling through Late Flower (~10–12 weeks total)</text>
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
 * Ch. 02 — PPFD Footprint, Hanging Distance & DLI Curves                     *
 * -------------------------------------------------------------------------- */

function buildCh02PpfdDli() {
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
  <rect x="20" y="76" width="324" height="300" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="182" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">LED Hanging Height &amp; PPFD Map</text>
  <text x="182" y="114" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">µmol/m²/s at canopy · center hotspot vs. edges</text>

  <polygon points="84,144 280,144 312,194 52,194" fill="url(#c2-glow)"/>
  <rect x="72" y="130" width="220" height="14" rx="4" fill="#3a454d"/>
  <rect x="84" y="141" width="196" height="3.5" rx="1" fill="#f7c948"/>
  <path d="M182 148 V188" stroke="${C.amber}" stroke-width="1.8" stroke-dasharray="3 2"/>
  <text x="196" y="171" font-size="${TYPE.body}" font-weight="700" fill="${C.amber}">30–45 cm</text>
  <text x="116" y="171" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Closer = higher peak</text>

  ${gridCells}

  <text x="182" y="348" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Flat canopy + calibrated 100% PPFD or PAR sensor</text>
  <text x="182" y="363" text-anchor="middle" font-size="${TYPE.body}" font-weight="600" fill="${C.green}">KrautControl auto-dims at ≥ 31 °C (P1 thermal guard)</text>

  <!-- Right Panel: DLI vs PPFD Chart -->
  <rect x="360" y="76" width="460" height="300" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="590" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">DLI = PPFD × Hours × 0.0036</text>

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
  <line x1="${px0}" y1="${py0 - ph}" x2="${px0}" y2="${py0}" stroke="${C.ink}" stroke-width="1.3"/>
  <line x1="${px0}" y1="${py0}" x2="${px0 + pw}" y2="${py0}" stroke="${C.ink}" stroke-width="1.3"/>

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
    title: "PPFD Distribution, LED Distance & Daily Light Integral (Ch. 02)",
    subtitle:
      "Matching instantaneous canopy PPFD (µmol/m²/s) and photoperiod (18 h vs. 12 h) to daily photon budget (DLI).",
    defs,
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 03 — Leaf VPD Heatmap & Coupled 3-Zone Air Mass Transfer (g/m³)        *
 * -------------------------------------------------------------------------- */

function buildCh03VpdCoupled() {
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
    <marker id="v3-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="${C.green}"/></marker>
  `;

  const body = `
  <!-- Left Panel: Leaf VPD Heatmap -->
  <rect x="20" y="76" width="392" height="306" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="216" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Leaf VPD Map (kPa · T_leaf = T_air − 1.5 °C)</text>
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
  <rect x="428" y="76" width="392" height="306" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="624" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Coupled 3-Zone Air Exchange (g/m³ Check)</text>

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
    title: "Leaf VPD Map & Coupled 3-Zone Psychrometrics (Ch. 03)",
    subtitle:
      "Fans only ramp for drying or cooling when intake air actually carries less water vapor (g/m³) or heat.",
    defs,
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 04 — Substrate Dryback Curves (Soil vs. Living Soil vs. Coco/Rockwool) *
 * -------------------------------------------------------------------------- */

function buildCh04Dryback() {
  const x0 = 66;
  const yTop = 78;
  const h = 212;
  const y0 = yTop + h; // 290
  const w = 742; // 66..808 so the 48 h tick label stays flush inside x=820
  const xOf = (hr) => x0 + (hr / 48) * w;
  const yOf = (vwc) => y0 - ((vwc - 20) / 55) * h; // 20%..75%

  const subByKey = Object.fromEntries(FALLBACK_SUBSTRATES.map((s) => [s.substrate, s]));
  const fmtVwc = (s) =>
    `${s.veg_vwc_pct[0]}–${s.veg_vwc_pct[1]}% veg / ${s.flower_vwc_pct[0]}–${s.flower_vwc_pct[1]}% flw`;
  const cocoLabel = fmtVwc(subByKey.coco_rockwool);
  const livingLabel = fmtVwc(subByKey.living_soil);
  const soilLabel = fmtVwc(subByKey.standard_soil);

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
  <line x1="${x0}" y1="${yTop}" x2="${x0}" y2="${y0}" stroke="${C.ink}" stroke-width="1.3"/>
  <line x1="${x0}" y1="${y0}" x2="${x0 + w}" y2="${y0}" stroke="${C.ink}" stroke-width="1.3"/>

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
    title: "Substrate VWC Dryback & Pulse-and-Soak Profiles (Ch. 04)",
    subtitle:
      "48-hour moisture steering comparison — pulses run only inside the daytime window (post lights-on delay to pre lights-off cutoff).",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 05 — pH Nutrient Availability Chart                                    *
 * -------------------------------------------------------------------------- */

function buildCh05PhChart() {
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

  const body = `
  <!-- Target Corridors (matching SUBSTRATE_PROFILES / FALLBACK_SUBSTRATES) -->
  <rect x="${xOf(5.6).toFixed(1)}" y="${topY - 12}" width="${(xOf(6.2) - xOf(5.6)).toFixed(1)}" height="${chartBottom - topY + 14}" rx="5" fill="${C.blueSoft}" opacity="0.72" stroke="${C.blue}" stroke-width="1.2"/>
  <rect x="${xOf(6.0).toFixed(1)}" y="${topY - 12}" width="${(xOf(6.8) - xOf(6.0)).toFixed(1)}" height="${chartBottom - topY + 14}" rx="5" fill="${C.greenSoft}" opacity="0.62" stroke="${C.green}" stroke-width="1.2"/>

  <text x="${xOf(5.65).toFixed(1)}" y="84" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.blue}">Coco / Hydro (5.6–6.2)</text>
  <text x="${xOf(6.55).toFixed(1)}" y="84" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.green}">Soil (6.0–6.8)</text>

  ${phTicks}
  ${bars}
  <text x="${x0 + w / 2}" y="${chartBottom + 38}" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Root-Zone pH (wider bar = higher plant uptake availability)</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: Math.round(chartBottom + 42),
    title: "pH Nutrient Availability Chart — Soil vs. Coco / Hydro (Ch. 05)",
    subtitle:
      "Gentle natural pH drift inside the target corridor unlocks all macro- and micronutrients without lockout.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 06 — Canopy Training Methods (LST, Topping, SCROG, Lollipopping)       *
 * -------------------------------------------------------------------------- */

function buildCh06Training() {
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
    title: "Canopy Management & Plant Training Methods (Ch. 06)",
    subtitle:
      "Flat canopies equalize PPFD across every cola and maximize under-canopy airflow to prevent Botrytis.",
    body: panels,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 08 — Trichome Maturity & 60/60 Drying / Curing Window                  *
 * -------------------------------------------------------------------------- */

function buildCh08TrichomesDrying() {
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
      sub: "Peak cannabinoid",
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
      sub: "Relaxing / ripe",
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
  <rect x="20" y="76" width="392" height="302" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="216" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Trichome Maturity (60× Loupe on Calyx/Bract)</text>
  ${trichSvg}
  <rect x="35" y="298" width="362" height="64" rx="8" fill="${C.amberSoft}" stroke="#e3bc68" stroke-width="1.1"/>
  ${iconWarn(72, 315, C.amber)}
  <text x="226" y="319" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.amber}">Always inspect flower calyxes — NOT sugar leaves!</text>
  <text x="216" y="336" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">Sugar-leaf trichomes oxidize to amber 1–2 weeks earlier</text>
  <text x="216" y="351" text-anchor="middle" font-size="${TYPE.body}" fill="${C.muted}">and mislead growers into harvesting prematurely.</text>

  <!-- Right Panel: 60/60 Drying & Curing Target Zone -->
  <rect x="428" y="76" width="392" height="302" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="624" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">60/60 Drying &amp; Jar Curing Target Zone</text>

  <!-- RH Scale Bar 45% -> 75% -->
  <text x="446" y="128" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Relative Humidity Corridor (% RH @ 16–20 °C · Dark 0/24)</text>
  <rect x="446" y="138" width="90" height="38" rx="6" fill="${C.amberSoft}" stroke="#e3b768"/>
  <text x="491" y="154" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.amber}">&lt; 55% RH</text>
  <text x="491" y="168" text-anchor="middle" font-size="9" fill="${C.muted}">Too dry / hay</text>

  <rect x="541" y="138" width="136" height="38" rx="6" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.8"/>
  <text x="609" y="154" text-anchor="middle" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.green}">58–62% RH ✓</text>
  <text x="609" y="168" text-anchor="middle" font-size="9" fill="${C.green}">60/60 &amp; Cure Sweet Spot</text>

  <rect x="682" y="138" width="120" height="38" rx="6" fill="${C.redSoft}" stroke="#e09898"/>
  <text x="742" y="154" text-anchor="middle" font-size="${TYPE.body}" font-weight="700" fill="${C.red}">&gt; 64% RH !</text>
  <text x="742" y="168" text-anchor="middle" font-size="9" fill="${C.red}">Burp / Mold Risk</text>

  <!-- Drying Milestones (proper hanging bullet indentation) -->
  <rect x="446" y="192" width="356" height="76" rx="8" fill="${C.card}" stroke="${C.borderSoft}"/>
  <text x="460" y="213" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.ink}">Drying Equilibrium (KrautControl Sensor)</text>
  <text x="460" y="231" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="231" font-size="${TYPE.body}" fill="${C.muted}">10–14 days slow dry · gentle indirect circulation (25%)</text>
  <text x="460" y="246" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="246" font-size="${TYPE.body}" fill="${C.muted}">Equilibrium ready = 24 h steady inside 58–62% RH</text>
  <text x="470" y="260" font-size="${TYPE.small}" fill="${C.green}">with zero active humidification / dehumidification</text>

  <rect x="446" y="280" width="356" height="82" rx="8" fill="${C.purpleSoft}" stroke="#cbb8e3"/>
  <text x="460" y="301" font-size="${TYPE.cardTitle}" font-weight="700" fill="${C.purple}">Jar / Grove-Bag Curing (BLE Hygrometer)</text>
  <text x="460" y="319" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="319" font-size="${TYPE.body}" fill="${C.muted}">Target jar RH: 58–62% (water activity a_w ≈ 0.58–0.62)</text>
  <text x="460" y="335" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="335" font-size="${TYPE.body}" fill="${C.muted}">Automatic Burp Alert fires above 64% RH</text>
  <text x="460" y="351" font-size="${TYPE.body}" fill="${C.muted}">•</text>
  <text x="470" y="351" font-size="${TYPE.body}" fill="${C.muted}">3–8 weeks cool &amp; dark preserves terpenes cleanly</text>
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 378,
    title: "Trichome Harvest Cues & 60/60 Drying / Curing Window (Ch. 08)",
    subtitle:
      "Checking calyx trichomes under 60× magnification and stabilizing buds at 16–20 °C / 58–62% RH.",
    defs,
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 09 — Scientific Evidence Scale & Myth Check Overview                   *
 * -------------------------------------------------------------------------- */

function buildCh09Evidence() {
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
  <rect x="20" y="76" width="322" height="294" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="${pyrCx}" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Horticultural Evidence Hierarchy</text>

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
  <rect x="358" y="76" width="462" height="294" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="589" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Common Growing Claims — Evidence Check</text>
  ${mythCards}
  `;

  return wrapDiagram({
    width: 840,
    contentBottom: 370,
    title: "Evidence Hierarchy & Common Growing Myths (Ch. 09)",
    subtitle:
      "Separating reproducible plant physiology and controlled split-tent data from unverified bro-science.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 10 — 5-Tier Safety Priority Stack (P0–P4) & Night-Spike Dew Point      *
 * -------------------------------------------------------------------------- */

function buildCh10ControlTheory() {
  const tiers = [
    {
      code: "P0",
      name: "Life, Fire & Flood Safety",
      ex: "Leak lockout · ≥43 °C cutoff · pulse watchdog",
      col: "#b82d2d",
      bg: "#fde6e6",
    },
    {
      code: "P1",
      name: "Crop & Mold Guard",
      ex: "Flowering dark guard · dew-point & carbon/room RH cap",
      col: "#cc5a16",
      bg: "#feede2",
    },
    {
      code: "P2",
      name: "Equipment & Filter Guard",
      ex: "Compressor min-cycle · empty tank · ΔVWC guard",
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
  <rect x="20" y="76" width="392" height="300" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="216" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Deterministic Priority Preemption (P0 &gt; P4)</text>
  ${stackSvg}

  <!-- Right Panel: Pre-Dark Purge & Dew-Point Margin -->
  <rect x="428" y="76" width="392" height="300" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="624" y="98" text-anchor="middle" font-size="${TYPE.panelTitle}" font-weight="700" fill="${C.ink}">Lights-Off Dew-Point Margin &amp; Pre-Dark Purge</text>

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
  <line x1="${gx}" y1="${gy - gh}" x2="${gx}" y2="${gy}" stroke="${C.ink}" stroke-width="1.2"/>
  <line x1="${gx}" y1="${gy}" x2="${gx + gw}" y2="${gy}" stroke="${C.ink}" stroke-width="1.2"/>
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
    title: "Safety Priority Stack (P0–P4) & Dew-Point Margin Control (Ch. 10)",
    subtitle:
      "Lower tiers can never override higher safety tiers — 100% deterministic physics with zero AI in the control loop.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * README Architecture Diagram (Light & Dark parity)                          *
 * -------------------------------------------------------------------------- */

function buildHowItWorks(theme) {
  const dark = theme === "dark";
  const T = dark
    ? {
        cardBg1: "#1c2620",
        cardBg2: "#161f1a",
        cardBorder: "#32473a",
        engineBg1: "#183823",
        engineBg2: "#102718",
        engineBorder: "#4caf50",
        pillBg: "#1e472b",
        emblemBg: "#235232",
        pillBorder: "#38784b",
        pillText: "#b8e6c2",
        iconBg: "#23362b",
        accent: "#5ac46b",
        ink: "#e8f2eb",
        muted: "#9bb3a3",
        sub: "#7d9685",
        leafTop: "#6cd47b",
        leafMid: "#49ad59",
        leafBot: "#2e7d3d",
        leafStroke: "#0c2913",
        leafVein: "#1a5226",
        leafPetiole: "#07170b",
      }
    : {
        cardBg1: "#ffffff",
        cardBg2: "#f3f8f4",
        cardBorder: "#c8d9cd",
        engineBg1: "#e8f5eb",
        engineBg2: "#d8eedd",
        engineBorder: "#257a40",
        pillBg: "#ffffff",
        emblemBg: "#ffffff",
        pillBorder: "#b4d4bd",
        pillText: "#1f6134",
        iconBg: "#e3f1e7",
        accent: "#257a40",
        ink: "#1a2e20",
        muted: "#4a6151",
        sub: "#637a6a",
        leafTop: "#58ad61",
        leafMid: "#43934c",
        leafBot: "#2c6e35",
        leafStroke: "#1c4a24",
        leafVein: "#245c2d",
        leafPetiole: "#1c4a24",
      };

  const pfx = `hiw-${theme}`;
  const cardW = 308;
  const cardH = 108;

  // Unified card builder: EVERY box uses identical icon placement, title/subtitle typography,
  // and body lines aligned cleanly to the subtitle indent (x + 62).
  const renderCard = ({ x, y, title, sub, line1, line2, iconSvg }) => `
  <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="14" fill="url(#${pfx}-card)" stroke="${T.cardBorder}" stroke-width="1.5"/>
  <rect x="${x + 18}" y="${y + 18}" width="32" height="32" rx="8" fill="${T.iconBg}"/>
  <g transform="translate(${x + 34}, ${y + 34})">${iconSvg}</g>
  <text x="${x + 62}" y="${y + 32}" font-size="16" font-weight="700" fill="${T.ink}">${escXml(title)}</text>
  <text x="${x + 62}" y="${y + 49}" font-size="11.5" fill="${T.sub}">${escXml(sub)}</text>
  <text x="${x + 62}" y="${y + 73}" font-size="12.5" fill="${T.muted}">${escXml(line1)}</text>
  <text x="${x + 62}" y="${y + 92}" font-size="12.5" fill="${T.muted}">${escXml(line2)}</text>`;

  const leafEmblem = renderBotanicalLeafEmblem({
    idPrefix: `${pfx}-leaf`,
    topColor: T.leafTop,
    midColor: T.leafMid,
    botColor: T.leafBot,
    stroke: T.leafStroke,
    veinColor: T.leafVein,
    petioleColor: T.leafPetiole,
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1020 388" width="1020" height="388" font-family="${FONT}" role="img" aria-label="KrautControl data flow">
  <defs>
    <linearGradient id="${pfx}-card" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${T.cardBg1}"/>
      <stop offset="100%" stop-color="${T.cardBg2}"/>
    </linearGradient>
    <linearGradient id="${pfx}-eng" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${T.engineBg1}"/>
      <stop offset="100%" stop-color="${T.engineBg2}"/>
    </linearGradient>
    <marker id="${pfx}-head" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
      <path d="M0 1 L9.5 5 L0 9 Z" fill="${T.accent}"/>
    </marker>
    <marker id="${pfx}-head-rev" viewBox="0 0 10 10" refX="1.5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
      <path d="M10 1 L0.5 5 L10 9 Z" fill="${T.accent}"/>
    </marker>
  </defs>

  <!-- Left Column: Inputs (3 uniform aligned cards, y=18, 140, 262 -> 18..370) -->
  ${renderCard({
    x: 16,
    y: 18,
    title: "Your sensors",
    sub: "Live canopy & root-zone inputs",
    line1: "temp · RH · CO₂ · PPFD",
    line2: "VWC · power · doors",
    iconSvg: `<g stroke="${T.accent}" stroke-width="1.8" stroke-linecap="round" fill="none">
      <path d="M0 -8 V4"/><circle cx="0" cy="6" r="2.6" fill="${T.accent}" stroke="none"/>
      <path d="M-7 -4 Q-10 0 -7 4 M7 -4 Q10 0 7 4"/>
    </g>`,
  })}

  ${renderCard({
    x: 16,
    y: 140,
    title: "Weather / Lung Room",
    sub: "Outdoor & intake air reference",
    line1: "intake temp · RH · forecast",
    line2: "abs. humidity check (g/m³)",
    iconSvg: `<g stroke="${T.accent}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M-8 6 H8 C10.5 6 12 4 12 2 C12 -0.2 10.2 -2 8 -2 C7.4 -5.5 4.3 -8 0.6 -8 C-2.8 -8 -5.6 -5.7 -6.4 -2.6 C-8.8 -2.2 -10.5 -0.2 -10.5 2 C-10.5 4.2 -9.2 6 -8 6 Z"/>
    </g>`,
  })}

  ${renderCard({
    x: 16,
    y: 262,
    title: "Lung-Room arbiter",
    sub: "Shared pre-conditioning loop",
    line1: "multi-tent dehumidifier / AC",
    line2: "HRV / ERV & window ventilation",
    iconSvg: `<g stroke="${T.accent}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M-9 -4 H9 L5 -8 M9 4 H-9 L-5 8"/>
    </g>`,
  })}

  <!-- Center Hero Card: KrautControl engine (aligned top & bottom with left column: y=18..370) -->
  <rect x="376" y="18" width="268" height="352" rx="18" fill="url(#${pfx}-eng)" stroke="${T.engineBorder}" stroke-width="2.2"/>
  <!-- New 7-leaflet serrated botanical leaf emblem from svgs.ts -->
  <circle cx="510" cy="88" r="34" fill="${T.emblemBg}" stroke="${T.pillBorder}" stroke-width="1.3"/>
  <g transform="translate(510, 88) scale(0.58) translate(-60, -49)">
    ${leafEmblem}
  </g>
  <text x="510" y="154" text-anchor="middle" font-size="20" font-weight="700" fill="${T.accent}">KrautControl engine</text>
  <text x="510" y="176" text-anchor="middle" font-size="12" fill="${T.muted}">100% local · deterministic physics</text>

  <!-- Feature Pills inside Engine -->
  <rect x="400" y="200" width="220" height="34" rx="9" fill="${T.pillBg}" stroke="${T.pillBorder}" stroke-width="1.1"/>
  <text x="510" y="221.5" text-anchor="middle" font-size="12.5" font-weight="600" fill="${T.pillText}">Psychrometrics (VPD · g/m³)</text>

  <rect x="400" y="246" width="220" height="34" rx="9" fill="${T.pillBg}" stroke="${T.pillBorder}" stroke-width="1.1"/>
  <text x="510" y="267.5" text-anchor="middle" font-size="12.5" font-weight="600" fill="${T.pillText}">Phase &amp; substrate profiles</text>

  <rect x="400" y="292" width="220" height="34" rx="9" fill="${T.pillBg}" stroke="${T.pillBorder}" stroke-width="1.1"/>
  <text x="510" y="313.5" text-anchor="middle" font-size="12.5" font-weight="600" fill="${T.pillText}">5-tier safety priorities (P0–P4)</text>

  <!-- Right Column: Outputs (2 uniform aligned cards, symmetrically centered vertically) -->
  ${renderCard({
    x: 696,
    y: 66,
    title: "Your devices",
    sub: "Deterministic actuator control",
    line1: "light · EC fans · (de)humidifiers",
    line2: "heat / AC · irrigation valves",
    iconSvg: `<g stroke="${T.accent}" stroke-width="1.8" stroke-linecap="round" fill="none">
      <line x1="-8" y1="-5" x2="8" y2="-5"/><circle cx="-3" cy="-5" r="2.2" fill="${T.accent}"/>
      <line x1="-8" y1="5" x2="8" y2="5"/><circle cx="4" cy="5" r="2.2" fill="${T.accent}"/>
    </g>`,
  })}

  ${renderCard({
    x: 696,
    y: 214,
    title: "Dashboard",
    sub: "Native Home Assistant Lovelace",
    line1: "live climate charts · field guide",
    line2: "alerts · explainable run reports",
    iconSvg: `<g stroke="${T.accent}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M-8 6 V0 M-2 6 V-6 M4 6 V-3 M8 6 H-9"/>
    </g>`,
  })}

  <!-- Connectors aligned to exact vertical centers of each card -->
  <line x1="326" y1="72" x2="370" y2="72" stroke="${T.accent}" stroke-width="2.4" marker-end="url(#${pfx}-head)"/>
  <line x1="326" y1="194" x2="370" y2="194" stroke="${T.accent}" stroke-width="2.4" marker-end="url(#${pfx}-head)"/>
  <line x1="330" y1="316" x2="370" y2="316" stroke="${T.accent}" stroke-width="2.4" marker-start="url(#${pfx}-head-rev)" marker-end="url(#${pfx}-head)"/>
  <line x1="646" y1="120" x2="690" y2="120" stroke="${T.accent}" stroke-width="2.4" marker-end="url(#${pfx}-head)"/>
  <line x1="646" y1="268" x2="690" y2="268" stroke="${T.accent}" stroke-width="2.4" marker-end="url(#${pfx}-head)"/>
</svg>
`;
}

/* -------------------------------------------------------------------------- *
 * Write All 12 Guide SVGs + README Light/Dark Architecture Diagrams          *
 * -------------------------------------------------------------------------- */

const outputs = [
  ["ch00-tent-airflow-setup.svg", buildCh00TentAirflow()],
  ["ch01-lifecycle-photoperiod.svg", buildCh01Lifecycle()],
  ["ch02-ppfd-dli-distance.svg", buildCh02PpfdDli()],
  ["ch03-vpd-coupled-climate.svg", buildCh03VpdCoupled()],
  ["ch04-substrate-dryback-curves.svg", buildCh04Dryback()],
  ["ch05-ph-nutrient-availability.svg", buildCh05PhChart()],
  [
    "nutrient-deficiencies-overview.svg",
    buildSymptomSheet({
      title: "Nutrient & Salt-Stress Leaf Patterns (Ch. 05)",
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
  ["ch06-canopy-training-methods.svg", buildCh06Training()],
  [
    "diagnostics-patterns-overview.svg",
    buildSymptomSheet({
      title: "Common Indoor Stress, Pest & Mold Patterns (Ch. 07)",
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
  ["ch08-trichomes-and-6060-drying.svg", buildCh08TrichomesDrying()],
  ["ch09-evidence-hierarchy.svg", buildCh09Evidence()],
  ["ch10-priority-stack-and-dewpoint.svg", buildCh10ControlTheory()],
];

const docsImagesDir = path.join(repoRoot, "docs/images");
const allExpected = [
  ...outputs.map(([filename, svg]) => [path.join(outDir, filename), svg]),
  [path.join(docsImagesDir, "how-it-works-light.svg"), buildHowItWorks("light")],
  [path.join(docsImagesDir, "how-it-works-dark.svg"), buildHowItWorks("dark")],
];

if (checkOnly) {
  const errors = [];
  for (const [targetPath, expectedSvg] of allExpected) {
    const rel = path.relative(repoRoot, targetPath);
    if (!fs.existsSync(targetPath)) {
      errors.push(`Missing generated SVG: ${rel}`);
      continue;
    }
    const actualSvg = fs.readFileSync(targetPath, "utf8");
    if (actualSvg !== expectedSvg) {
      errors.push(`Out-of-sync generated SVG: ${rel}`);
    }
  }
  const expectedGuideNames = new Set(outputs.map(([filename]) => filename));
  if (fs.existsSync(outDir)) {
    for (const entry of fs.readdirSync(outDir)) {
      if (entry.endsWith(".svg") && !expectedGuideNames.has(entry)) {
        errors.push(`Unexpected extra SVG in docs/images/guide/: ${entry}`);
      }
    }
  }
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`ERROR: ${err}`);
    }
    console.error("Run `make svg-gen` to regenerate SVG assets.");
    process.exit(1);
  }
  console.log(
    `Verified ${outputs.length} handbook SVG diagrams and 2 README architecture SVGs are in sync.`,
  );
} else {
  fs.mkdirSync(outDir, { recursive: true });
  for (const [targetPath, svg] of allExpected) {
    fs.writeFileSync(targetPath, svg, "utf8");
  }
  console.log(
    `Generated ${outputs.length} handbook SVG diagrams under docs/images/guide/ and 2 README architecture SVGs under docs/images/.`,
  );
}
