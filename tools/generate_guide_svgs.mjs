#!/usr/bin/env node
/**
 * Generate unified Light/Dark-safe botanical & scientific SVG diagrams under
 * docs/images/guide/ for all handbook chapters (Ch. 00–10).
 *
 * Pulls symptom art, psychrometrics, and phase/substrate targets directly from
 * frontend/src/field_guide/ (Single Source of Truth).
 */

import fs from "node:fs";
import path from "node:path";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../frontend/src/field_guide/fallbacks.ts";
import { svpKpa } from "../frontend/src/field_guide/physics.ts";
import { renderSymptomSvg } from "../frontend/src/field_guide/svgs.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const outDir = path.join(repoRoot, "docs/images/guide");
fs.mkdirSync(outDir, { recursive: true });

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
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

function wrapDiagram({ width, height, title, subtitle, footer, body, defs = "" }) {
  const foot =
    footer ||
    "KrautControl Field Guide · Open botanical & physics reference (100% local deterministic targets).";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}" role="img" aria-label="${escXml(title)}">
  ${defs ? `<defs>${defs}</defs>` : ""}
  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="14" fill="${C.bg}" stroke="${C.border}" stroke-width="1.5"/>
  <path d="M14 1.5 H${width - 14} Q${width - 1.5} 1.5 ${width - 1.5} 14 V58 H1.5 V14 Q1.5 1.5 14 1.5 Z" fill="${C.header}"/>
  <line x1="1.5" y1="58" x2="${width - 1.5}" y2="58" stroke="${C.borderSoft}" stroke-width="1"/>
  <text x="20" y="28" font-size="16" font-weight="700" fill="${C.ink}">${escXml(title)}</text>
  <text x="20" y="47" font-size="11.5" fill="${C.muted}">${escXml(subtitle)}</text>
${body}
  <text x="20" y="${height - 11}" font-size="10" fill="${C.subtle}">${escXml(foot)}</text>
</svg>
`;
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
  const cellW = 166;
  const cellH = 152;
  const pad = 18;
  const headerH = 66;
  const rows = Math.ceil(items.length / cols);
  const width = pad * 2 + cols * cellW;
  const height = headerH + rows * cellH + 26;

  const cells = items
    .map((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * cellW;
      const y = headerH + row * cellH;
      const inner = extractInner(renderSymptomSvg(item.id));
      const badgeColor = item.badgeColor || C.green;
      const badgeBg = item.badgeBg || C.greenSoft;
      const badge = item.badge
        ? `<rect x="${x + 12}" y="${y + 4}" width="44" height="15" rx="7.5" fill="${badgeBg}"/><text x="${x + 34}" y="${y + 14.5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${badgeColor}">${escXml(item.badge)}</text>`
        : "";
      return `
  <g transform="translate(${x + 23}, ${y + 6})">
    ${inner}
  </g>
  ${badge}
  <text x="${x + cellW / 2}" y="${y + 120}" text-anchor="middle" font-size="12.5" font-weight="700" fill="${C.ink}">${escXml(item.title)}</text>
  <text x="${x + cellW / 2}" y="${y + 136}" text-anchor="middle" font-size="10.5" fill="${C.muted}">${escXml(item.sub)}</text>`;
    })
    .join("\n");

  return wrapDiagram({
    width,
    height,
    title,
    subtitle,
    body: cells,
    footer:
      "Schematic botanical reference — verify pH, EC, VPD, and 30x/60x loupe before correcting (KrautControl Field Guide).",
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 00 — Tent Architecture & Coupled Lung-Room Airflow                     *
 * -------------------------------------------------------------------------- */

function buildCh00TentAirflow() {
  const defs = `
    <marker id="arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="${C.blue}"/></marker>
    <marker id="arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="${C.green}"/></marker>
    <marker id="arr-o" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="${C.orange}"/></marker>
    <linearGradient id="led-beam" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f7d154" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#f7d154" stop-opacity="0.02"/>
    </linearGradient>
  `;

  const body = `
  <!-- Lung Room Left -->
  <rect x="20" y="76" width="196" height="314" rx="12" fill="${C.blueSoft}" stroke="#9ec5e3" stroke-width="1.4" stroke-dasharray="5 3"/>
  <text x="118" y="99" text-anchor="middle" font-size="13" font-weight="700" fill="${C.blue}">Lung Room (Intake)</text>
  <text x="118" y="116" text-anchor="middle" font-size="10.5" fill="${C.muted}">T_room · RH_room · AH (g/m³)</text>

  <rect x="38" y="138" width="160" height="58" rx="8" fill="#ffffff" stroke="#b5d3eb" stroke-width="1.1"/>
  <text x="118" y="158" text-anchor="middle" font-size="11" font-weight="700" fill="${C.ink}">Dehumidifier / KWL</text>
  <text x="118" y="174" text-anchor="middle" font-size="10" fill="${C.muted}">RH ≤ 62% mold ceiling</text>
  <text x="118" y="188" text-anchor="middle" font-size="10" fill="${C.blue}">Pre-conditions intake air</text>

  <rect x="38" y="214" width="160" height="46" rx="8" fill="#ffffff" stroke="#b5d3eb" stroke-width="1.1"/>
  <text x="118" y="233" text-anchor="middle" font-size="11" font-weight="700" fill="${C.ink}">Room Sensor + Window</text>
  <text x="118" y="249" text-anchor="middle" font-size="10" fill="${C.muted}">ΔAH = AH_tent − AH_room</text>

  <!-- Passive Intake Arrow -->
  <path d="M134 344 H270" stroke="${C.blue}" stroke-width="2.8" fill="none" marker-end="url(#arr-b)"/>
  <text x="118" y="330" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.blue}">Passive Intake</text>
  <text x="118" y="346" text-anchor="middle" font-size="9.5" fill="${C.muted}">Light-trapped bottom vent</text>
  <text x="118" y="362" text-anchor="middle" font-size="9.5" fill="${C.muted}">Negative pressure (−ΔP)</text>

  <!-- Growbox Cross-Section Center -->
  <rect x="252" y="76" width="330" height="314" rx="10" fill="#fafcfa" stroke="#2d4433" stroke-width="2.6"/>
  <text x="417" y="96" text-anchor="middle" font-size="12.5" font-weight="700" fill="${C.ink}">Growbox (Negative Pressure)</text>

  <!-- Top AKF + Inline EC Fan -->
  <rect x="274" y="108" width="104" height="34" rx="8" fill="#44524a" stroke="#243029" stroke-width="1.3"/>
  <text x="326" y="129" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">AKF (Carbon)</text>
  <rect x="394" y="106" width="84" height="38" rx="8" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.5"/>
  <text x="436" y="123" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.green}">EC Exhaust</text>
  <text x="436" y="137" text-anchor="middle" font-size="9.5" fill="${C.muted}">25–100% PWM</text>
  <line x1="378" y1="125" x2="392" y2="125" stroke="#2d4433" stroke-width="3"/>

  <!-- Exhaust Duct Out Right -->
  <path d="M478 125 H626" stroke="${C.orange}" stroke-width="3" fill="none" marker-end="url(#arr-o)"/>
  <rect x="634" y="96" width="186" height="60" rx="10" fill="${C.amberSoft}" stroke="#e3b768" stroke-width="1.3"/>
  <text x="727" y="118" text-anchor="middle" font-size="12" font-weight="700" fill="${C.orange}">Warm / Humid Exhaust</text>
  <text x="727" y="134" text-anchor="middle" font-size="10" fill="${C.muted}">Vented outside or to</text>
  <text x="727" y="147" text-anchor="middle" font-size="10" fill="${C.muted}">filtered room extraction</text>

  <!-- LED Light Bar + Cone -->
  <polygon points="312,174 522,174 560,290 274,290" fill="url(#led-beam)"/>
  <rect x="308" y="162" width="218" height="13" rx="4" fill="#3a454d" stroke="#1e272e" stroke-width="1.2"/>
  <rect x="318" y="172" width="198" height="3" fill="#f5c43d"/>
  <text x="417" y="156" text-anchor="middle" font-size="10" font-weight="700" fill="${C.amber}">Dimmable LED · 30–50 cm · PPFD / DLI</text>

  <!-- Circulation Fans (2 levels) -->
  <circle cx="278" cy="240" r="13" fill="${C.tealSoft}" stroke="${C.teal}" stroke-width="1.4"/>
  <text x="278" y="243.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="${C.teal}">FAN</text>
  <path d="M294 240 Q355 228 410 242" stroke="${C.teal}" stroke-width="1.8" stroke-dasharray="4 3" fill="none" marker-end="url(#arr-g)"/>

  <circle cx="554" cy="282" r="13" fill="${C.tealSoft}" stroke="${C.teal}" stroke-width="1.4"/>
  <text x="554" y="285.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="${C.teal}">FAN</text>
  <path d="M538 282 Q475 294 420 282" stroke="${C.teal}" stroke-width="1.8" stroke-dasharray="4 3" fill="none" marker-end="url(#arr-g)"/>

  <!-- Canopy Plant Silhouette -->
  <path d="M352 332 L360 384 H474 L482 332 Z" fill="#6b513e" stroke="#423023" stroke-width="1.5"/>
  <text x="417" y="363" text-anchor="middle" font-size="10.5" font-weight="700" fill="#f5efe9">Root Zone · VWC / Drip</text>
  <path d="M417 332 L417 260 M417 310 L368 272 M417 310 L466 272" stroke="#225e2c" stroke-width="3" stroke-linecap="round"/>
  <g fill="#398c4a" stroke="#1e5428" stroke-width="1.2">
    <ellipse cx="417" cy="248" rx="22" ry="18"/>
    <ellipse cx="364" cy="264" rx="24" ry="15"/>
    <ellipse cx="470" cy="264" rx="24" ry="15"/>
    <ellipse cx="390" cy="286" rx="24" ry="13"/>
    <ellipse cx="444" cy="286" rx="24" ry="13"/>
  </g>

  <!-- Shaded Canopy Sensor Badge -->
  <rect x="488" y="206" width="84" height="32" rx="6" fill="#ffffff" stroke="${C.green}" stroke-width="1.3"/>
  <text x="530" y="220" text-anchor="middle" font-size="9.5" font-weight="700" fill="${C.green}">Canopy Sensor</text>
  <text x="530" y="232" text-anchor="middle" font-size="8.5" fill="${C.muted}">Shaded · Leaf VPD</text>

  <!-- Upward Thermal/Moisture Convection Arrows -->
  <path d="M336 226 Q332 186 326 150" stroke="${C.orange}" stroke-width="1.9" stroke-dasharray="3 2.5" fill="none" marker-end="url(#arr-o)"/>
  <path d="M492 226 Q470 186 446 150" stroke="${C.orange}" stroke-width="1.9" stroke-dasharray="3 2.5" fill="none" marker-end="url(#arr-o)"/>

  <!-- Right Side Safety & Sensor Legend Card -->
  <rect x="634" y="178" width="186" height="212" rx="10" fill="${C.card}" stroke="${C.border}" stroke-width="1.2"/>
  <text x="648" y="201" font-size="12" font-weight="700" fill="${C.ink}">Key Setup Principles</text>
  <text x="648" y="223" font-size="10.5" fill="${C.muted}">1. Bottom intake → top AKF</text>
  <text x="648" y="237" font-size="9.5" fill="${C.subtle}">   follows natural warm air rise</text>
  <text x="648" y="259" font-size="10.5" fill="${C.muted}">2. Gentle oscillating airflow</text>
  <text x="648" y="273" font-size="9.5" fill="${C.subtle}">   breaks humid leaf micro-layer</text>
  <text x="648" y="295" font-size="10.5" fill="${C.muted}">3. Shaded canopy sensor</text>
  <text x="648" y="309" font-size="9.5" fill="${C.subtle}">   no direct LED radiation bias</text>
  <text x="648" y="331" font-size="10.5" fill="${C.muted}">4. AKF cap ≤ 68% RH</text>
  <text x="648" y="345" font-size="9.5" fill="${C.subtle}">   preserves activated carbon</text>
  <text x="648" y="367" font-size="10.5" fill="${C.muted}">5. Floor leak sensor (P0)</text>
  <text x="648" y="381" font-size="9.5" fill="${C.subtle}">   instant pump cutoff on spill</text>
  `;

  return wrapDiagram({
    width: 840,
    height: 416,
    title: "Growbox Architecture & Coupled Lung-Room Airflow (Ch. 00)",
    subtitle:
      "Passive bottom intake, shaded canopy probes, oscillating air mixing, and top-mounted AKF + EC exhaust.",
    defs,
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 01 — Lifecycle Timeline: Photoperiod vs. Autoflower                    *
 * -------------------------------------------------------------------------- */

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
      name: vis.name,
      dur: vis.dur,
      vpd: p.leaf_vpd_kpa ? `${p.leaf_vpd_kpa[0]}–${p.leaf_vpd_kpa[1]}` : "—",
      rh: `${p.target_rh_pct[0]}–${p.target_rh_pct[1]}%`,
      dli: p.dli_mol_m2_d ? `${p.dli_mol_m2_d[0]}–${p.dli_mol_m2_d[1]}` : "0",
      color: vis.color,
    };
  });

  const startX = 24;
  const colW = 99;
  const stageCols = stages
    .map((st, i) => {
      const x = startX + i * colW;
      const barH = 14 + Math.min(i, 5) * 8 - (i >= 6 ? 20 : 0);
      const barY = 160 - barH;
      return `
  <rect x="${x}" y="82" width="${colW - 6}" height="156" rx="9" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.1"/>
  <rect x="${x}" y="82" width="${colW - 6}" height="24" rx="9" fill="${st.color}"/>
  <text x="${x + (colW - 6) / 2}" y="98" text-anchor="middle" font-size="10.5" font-weight="700" fill="#ffffff">${st.name}</text>
  <rect x="${x + 28}" y="${barY}" width="37" height="${barH}" rx="4" fill="${st.color}" opacity="0.24"/>
  <text x="${x + (colW - 6) / 2}" y="176" text-anchor="middle" font-size="10" font-weight="700" fill="${C.ink}">${st.dur}</text>
  <text x="${x + (colW - 6) / 2}" y="194" text-anchor="middle" font-size="9.5" fill="${C.muted}">VPD ${st.vpd}</text>
  <text x="${x + (colW - 6) / 2}" y="209" text-anchor="middle" font-size="9.5" fill="${C.muted}">RH ${st.rh}</text>
  <text x="${x + (colW - 6) / 2}" y="224" text-anchor="middle" font-size="9.5" fill="${C.muted}">DLI ${st.dli}</text>`;
    })
    .join("");

  const body = `
  ${stageCols}

  <!-- Photoperiod Schedule Bar -->
  <text x="24" y="264" font-size="12" font-weight="700" fill="${C.ink}">Photoperiod (12/12 bloom trigger · dark-period light-leak guard armed)</text>
  <rect x="24" y="274" width="291" height="28" rx="6" fill="#f7d559" stroke="#c99c18" stroke-width="1.2"/>
  <text x="169" y="292" text-anchor="middle" font-size="11" font-weight="700" fill="#4f3b05">18h ON / 6h OFF — Flexible Veg Duration</text>
  <rect x="321" y="274" width="291" height="28" rx="6" fill="#444e7a" stroke="#283054" stroke-width="1.2"/>
  <text x="466" y="292" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">12h ON / 12h DARK — Strict Dark Guard</text>
  <rect x="618" y="274" width="192" height="28" rx="6" fill="#dce5ec" stroke="#8aa0b0" stroke-width="1.2"/>
  <text x="714" y="292" text-anchor="middle" font-size="11" font-weight="700" fill="#2e414f">0h / 24h Dark</text>

  <!-- Autoflower Schedule Bar -->
  <text x="24" y="328" font-size="12" font-weight="700" fill="${C.ink}">Autoflower (age-triggered bloom · constant light schedule across flowering)</text>
  <rect x="24" y="338" width="588" height="28" rx="6" fill="#e8f5e9" stroke="${C.green}" stroke-width="1.3"/>
  <text x="318" y="356" text-anchor="middle" font-size="11" font-weight="700" fill="${C.green}">Constant 18/6 or 20/4 from Seedling through Late Flower (~10–12 weeks total)</text>
  <rect x="618" y="338" width="192" height="28" rx="6" fill="#dce5ec" stroke="#8aa0b0" stroke-width="1.2"/>
  <text x="714" y="356" text-anchor="middle" font-size="11" font-weight="700" fill="#2e414f">0h / 24h Dark</text>
  `;

  return wrapDiagram({
    width: 840,
    height: 398,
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
  const px0 = 438;
  const py0 = 330;
  const pw = 360;
  const ph = 230;
  const maxPpfd = 1100;
  const maxDli = 65;

  const xOf = (ppfd) => px0 + (ppfd / maxPpfd) * pw;
  const yOf = (dli) => py0 - (dli / maxDli) * ph;

  // 0.0036 = 3600 s/h * 1e-6 mol/µmol converts PPFD * hours into DLI (mol/m²/d).
  const line18End = Math.min(maxDli, maxPpfd * 18 * 0.0036);
  const line18Ppfd = line18End / (18 * 0.0036);
  const line12End = maxPpfd * 12 * 0.0036;

  const gridVals = [
    [620, 780, 620],
    [790, 950, 790],
    [630, 780, 630],
  ];
  const gridCells = gridVals
    .flatMap((row, r) =>
      row.map((val, c) => {
        const cx = 44 + c * 92;
        const cy = 192 + r * 46;
        const fill = val >= 900 ? "#f7c948" : val >= 750 ? "#fae184" : "#fdf0ba";
        return `<rect x="${cx}" y="${cy}" width="86" height="40" rx="6" fill="${fill}" stroke="#d9b13b" stroke-width="1"/>
        <text x="${cx + 43}" y="${cy + 24}" text-anchor="middle" font-size="12" font-weight="700" fill="#4f3905">${val}</text>`;
      }),
    )
    .join("");

  const body = `
  <!-- Left Panel: LED Height & Canopy PPFD Map -->
  <rect x="24" y="76" width="320" height="296" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="184" y="98" text-anchor="middle" font-size="12.5" font-weight="700" fill="${C.ink}">LED Hanging Height &amp; PPFD Map</text>
  <text x="184" y="114" text-anchor="middle" font-size="10" fill="${C.muted}">µmol/m²/s at canopy · center hotspot vs. edges</text>

  <rect x="74" y="128" width="220" height="14" rx="4" fill="#3a454d"/>
  <rect x="86" y="139" width="196" height="3.5" fill="#f7c948"/>
  <path d="M184 146 V184" stroke="${C.amber}" stroke-width="1.8" stroke-dasharray="3 2"/>
  <text x="242" y="169" font-size="10.5" font-weight="700" fill="${C.amber}">30–45 cm</text>
  <text x="122" y="169" text-anchor="middle" font-size="9.5" fill="${C.muted}">Closer = higher peak</text>

  ${gridCells}

  <text x="184" y="346" text-anchor="middle" font-size="10" fill="${C.muted}">Flat canopy + calibrated 100% PPFD or PAR sensor</text>
  <text x="184" y="361" text-anchor="middle" font-size="10" fill="${C.green}">KrautControl auto-dims at ≥ 31 °C (P1 thermal guard)</text>

  <!-- Right Panel: DLI vs PPFD Chart -->
  <rect x="372" y="76" width="446" height="296" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="595" y="96" text-anchor="middle" font-size="12.5" font-weight="700" fill="${C.ink}">DLI = PPFD × Hours × 0.0036</text>

  <!-- Shaded Target Bands -->
  <rect x="${px0}" y="${yOf(18).toFixed(1)}" width="${pw}" height="${(yOf(12) - yOf(18)).toFixed(1)}" fill="#e3f3e6"/>
  <rect x="${px0}" y="${yOf(40).toFixed(1)}" width="${pw}" height="${(yOf(20) - yOf(40)).toFixed(1)}" fill="#d3edd9"/>
  <rect x="${px0}" y="${yOf(50).toFixed(1)}" width="${pw}" height="${(yOf(40) - yOf(50)).toFixed(1)}" fill="#fef2d6"/>
  <rect x="${px0}" y="${yOf(65).toFixed(1)}" width="${pw}" height="${(yOf(50) - yOf(65)).toFixed(1)}" fill="#fce8e6"/>

  <!-- Band labels right side -->
  <text x="${px0 + pw - 6}" y="${yOf(14.5).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="${C.green}">Seedling 12–18</text>
  <text x="${px0 + pw - 6}" y="${yOf(29).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="${C.green}">Veg 20–40</text>
  <text x="${px0 + pw - 6}" y="${yOf(44).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="700" fill="${C.amber}">Peak Flower 40–50</text>
  <text x="${px0 + pw - 6}" y="${yOf(57).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="${C.red}">&gt; 50 (CO₂ / stress)</text>

  <!-- Axes -->
  <line x1="${px0}" y1="${py0 - ph}" x2="${px0}" y2="${py0}" stroke="${C.ink}" stroke-width="1.3"/>
  <line x1="${px0}" y1="${py0}" x2="${px0 + pw}" y2="${py0}" stroke="${C.ink}" stroke-width="1.3"/>

  <!-- X ticks -->
  ${[0, 200, 400, 600, 800, 1000]
    .map(
      (v) =>
        `<line x1="${xOf(v).toFixed(1)}" y1="${py0}" x2="${xOf(v).toFixed(1)}" y2="${py0 + 4}" stroke="${C.ink}" stroke-width="1"/>
         <text x="${xOf(v).toFixed(1)}" y="${py0 + 16}" text-anchor="middle" font-size="9.5" fill="${C.muted}">${v}</text>`,
    )
    .join("")}
  <text x="${px0 + pw / 2}" y="${py0 + 32}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${C.ink}">Canopy PPFD (µmol/m²/s)</text>

  <!-- Y ticks -->
  ${[0, 15, 30, 45, 60]
    .map(
      (v) =>
        `<line x1="${px0 - 4}" y1="${yOf(v).toFixed(1)}" x2="${px0}" y2="${yOf(v).toFixed(1)}" stroke="${C.ink}" stroke-width="1"/>
         <text x="${px0 - 8}" y="${(yOf(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${C.muted}">${v}</text>`,
    )
    .join("")}
  <text x="394" y="${py0 - ph / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${C.ink}" transform="rotate(-90 394 ${py0 - ph / 2})">DLI (mol/m²/d)</text>

  <!-- 18h & 12h lines -->
  <line x1="${xOf(0)}" y1="${yOf(0)}" x2="${xOf(line18Ppfd).toFixed(1)}" y2="${yOf(line18End).toFixed(1)}" stroke="${C.green}" stroke-width="2.6"/>
  <text x="${xOf(540).toFixed(1)}" y="${(yOf(540 * 18 * 0.0036) - 8).toFixed(1)}" font-size="10.5" font-weight="700" fill="${C.green}">18 h/d (Veg / Auto)</text>

  <line x1="${xOf(0)}" y1="${yOf(0)}" x2="${xOf(maxPpfd).toFixed(1)}" y2="${yOf(line12End).toFixed(1)}" stroke="${C.purple}" stroke-width="2.6"/>
  <text x="${xOf(810).toFixed(1)}" y="${(yOf(810 * 12 * 0.0036) + 15).toFixed(1)}" font-size="10.5" font-weight="700" fill="${C.purple}">12 h/d (Flower)</text>

  <!-- Highlight example: 950 PPFD @ 12h = 41 DLI -->
  <circle cx="${xOf(950).toFixed(1)}" cy="${yOf(41.04).toFixed(1)}" r="4.5" fill="${C.purple}" stroke="#fff" stroke-width="1.5"/>
  `;

  return wrapDiagram({
    width: 840,
    height: 398,
    title: "PPFD Distribution, LED Distance & Daily Light Integral (Ch. 02)",
    subtitle:
      "Matching instantaneous canopy PPFD (µmol/m²/s) and photoperiod (18 h vs. 12 h) to daily photon budget (DLI).",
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

  const gx = 64;
  const gy = 114;
  const cw = 48;
  const ch = 36;

  const cells = rhs
    .flatMap((rh, ri) =>
      temps.map((t, ci) => {
        const vpd = Math.max(0, svp(t + leafOffset) - svp(t) * (rh / 100));
        const col = vpdColor(vpd);
        const x = gx + ci * cw;
        const y = gy + ri * ch;
        return `<rect x="${x}" y="${y}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="${col.bg}"/>
        <text x="${x + (cw - 2) / 2}" y="${y + 21}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${col.fg}">${vpd.toFixed(2)}</text>`;
      }),
    )
    .join("");

  const tempLabels = temps
    .map(
      (t, ci) =>
        `<text x="${gx + ci * cw + (cw - 2) / 2}" y="${gy - 8}" text-anchor="middle" font-size="10" font-weight="700" fill="${C.muted}">${t}°</text>`,
    )
    .join("");
  const rhLabels = rhs
    .map(
      (rh, ri) =>
        `<text x="${gx - 8}" y="${gy + ri * ch + 21}" text-anchor="end" font-size="10" font-weight="700" fill="${C.muted}">${rh}%</text>`,
    )
    .join("");

  const defs = `
    <marker id="v3-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="${C.green}"/></marker>
  `;

  const body = `
  <!-- Left Panel: Leaf VPD Heatmap -->
  <rect x="20" y="74" width="394" height="304" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="217" y="94" text-anchor="middle" font-size="12" font-weight="700" fill="${C.ink}">Leaf VPD Map (kPa · T_leaf = T_air − 1.5 °C)</text>
  ${tempLabels}
  ${rhLabels}
  ${cells}

  <!-- VPD Legend -->
  <g transform="translate(34, 308)">
    <rect x="0" y="0" width="66" height="20" rx="5" fill="#d9eaf9"/><text x="33" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#1b4f7a">&lt;0.4 Mold</text>
    <rect x="72" y="0" width="74" height="20" rx="5" fill="#daf2e3"/><text x="109" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#1c5e34">0.4–0.8 Seed</text>
    <rect x="152" y="0" width="66" height="20" rx="5" fill="#b5e6c5"/><text x="185" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#144d28">0.8–1.2 Veg</text>
    <rect x="224" y="0" width="72" height="20" rx="5" fill="#fbe7b5"/><text x="260" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#704a06">1.2–1.6 Flw</text>
    <rect x="302" y="0" width="64" height="20" rx="5" fill="#f9d6d2"/><text x="334" y="13.5" text-anchor="middle" font-size="9" font-weight="700" fill="#7d2222">&gt;1.6 Dry</text>
  </g>
  <text x="217" y="352" text-anchor="middle" font-size="10" fill="${C.muted}">Always combine Leaf VPD with Dew-Point Spread ≥ 2.5–3.5 °C</text>
  <text x="217" y="367" text-anchor="middle" font-size="10" fill="${C.subtle}">(IR leaf probe or dynamic day/night offset)</text>

  <!-- Right Panel: Coupled 3-Zone g/m3 Exchange -->
  <rect x="430" y="74" width="390" height="304" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="625" y="96" text-anchor="middle" font-size="12" font-weight="700" fill="${C.ink}">Coupled 3-Zone Air Exchange (g/m³ Check)</text>

  <!-- Outdoor -->
  <rect x="454" y="114" width="342" height="58" rx="9" fill="${C.blueSoft}" stroke="#9ec5e3" stroke-width="1.2"/>
  <text x="470" y="136" font-size="11.5" font-weight="700" fill="${C.blue}">Outdoor Air (Weather)</text>
  <text x="470" y="155" font-size="10.5" fill="${C.muted}">16 °C · 60% RH → 8.2 g/m³ abs. humidity</text>
  <text x="782" y="144" text-anchor="end" font-size="10" font-weight="700" fill="${C.blue}">KWL / Window</text>

  <line x1="625" y1="173" x2="625" y2="198" stroke="${C.green}" stroke-width="2.2" marker-end="url(#v3-arr)"/>

  <!-- Lung Room -->
  <rect x="454" y="202" width="342" height="62" rx="9" fill="${C.tealSoft}" stroke="#8cc9c7" stroke-width="1.3"/>
  <text x="470" y="224" font-size="11.5" font-weight="700" fill="${C.teal}">Lung Room (Arbiter · ≤ 62% RH)</text>
  <text x="470" y="242" font-size="10.5" fill="${C.muted}">21 °C · 50% RH → 9.2 g/m³ abs. humidity</text>
  <text x="470" y="256" font-size="9.5" fill="${C.teal}">Dehumidifier / KWL / AC / Shading</text>

  <line x1="625" y1="265" x2="625" y2="290" stroke="${C.green}" stroke-width="2.2" marker-end="url(#v3-arr)"/>

  <!-- Growbox -->
  <rect x="454" y="294" width="342" height="68" rx="9" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.5"/>
  <text x="470" y="316" font-size="11.5" font-weight="700" fill="${C.green}">Growbox Canopy</text>
  <text x="470" y="334" font-size="10.5" fill="${C.ink}">25 °C · 52% RH → 12.0 g/m³ (ΔAH = +2.8 g/m³)</text>
  <text x="470" y="350" font-size="10" font-weight="700" fill="${C.green}">✓ Room air is cooler &amp; drier → passive exhaust works!</text>
  `;

  return wrapDiagram({
    width: 840,
    height: 400,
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
  const y0 = 316;
  const w = 730;
  const h = 216;
  const xOf = (hr) => x0 + (hr / 48) * w;
  const yOf = (vwc) => y0 - ((vwc - 20) / 55) * h; // 20%..75%

  const subByKey = Object.fromEntries(FALLBACK_SUBSTRATES.map((s) => [s.substrate, s]));
  const fmtVwc = (s) =>
    `${s.veg_vwc_pct[0]}–${s.veg_vwc_pct[1]}% veg / ${s.flower_vwc_pct[0]}–${s.flower_vwc_pct[1]}% flw`;
  const cocoLabel = fmtVwc(subByKey.coco_rockwool);
  const livingLabel = fmtVwc(subByKey.living_soil);
  const soilLabel = fmtVwc(subByKey.standard_soil);

  const body = `
  <!-- Lights-on / dark background shading across 48h (two 12/12 cycles) -->
  <rect x="${xOf(0).toFixed(1)}" y="${y0 - h}" width="${(xOf(12) - xOf(0)).toFixed(1)}" height="${h}" fill="#fffbea"/>
  <rect x="${xOf(12).toFixed(1)}" y="${y0 - h}" width="${(xOf(24) - xOf(12)).toFixed(1)}" height="${h}" fill="#f1f4f9"/>
  <rect x="${xOf(24).toFixed(1)}" y="${y0 - h}" width="${(xOf(36) - xOf(24)).toFixed(1)}" height="${h}" fill="#fffbea"/>
  <rect x="${xOf(36).toFixed(1)}" y="${y0 - h}" width="${(xOf(48) - xOf(36)).toFixed(1)}" height="${h}" fill="#f1f4f9"/>

  <text x="${xOf(6).toFixed(1)}" y="${y0 - h + 16}" text-anchor="middle" font-size="10" font-weight="700" fill="${C.amber}">☀ Day 1 (Steering Window)</text>
  <text x="${xOf(18).toFixed(1)}" y="${y0 - h + 16}" text-anchor="middle" font-size="10" font-weight="600" fill="${C.subtle}">🌙 Night 1 (Overnight Dryback)</text>
  <text x="${xOf(30).toFixed(1)}" y="${y0 - h + 16}" text-anchor="middle" font-size="10" font-weight="700" fill="${C.amber}">☀ Day 2 (Steering Window)</text>
  <text x="${xOf(42).toFixed(1)}" y="${y0 - h + 16}" text-anchor="middle" font-size="10" font-weight="600" fill="${C.subtle}">🌙 Night 2 (Overnight Dryback)</text>

  <!-- Gridlines -->
  ${[25, 35, 45, 55, 65]
    .map(
      (v) =>
        `<line x1="${x0}" y1="${yOf(v).toFixed(1)}" x2="${x0 + w}" y2="${yOf(v).toFixed(1)}" stroke="${C.borderSoft}" stroke-width="1"/>
         <text x="${x0 - 8}" y="${(yOf(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="${C.muted}">${v}%</text>`,
    )
    .join("")}
  <line x1="${x0}" y1="${y0 - h}" x2="${x0}" y2="${y0}" stroke="${C.ink}" stroke-width="1.3"/>
  <line x1="${x0}" y1="${y0}" x2="${x0 + w}" y2="${y0}" stroke="${C.ink}" stroke-width="1.3"/>

  ${[0, 6, 12, 18, 24, 30, 36, 42, 48]
    .map(
      (hr) =>
        `<line x1="${xOf(hr).toFixed(1)}" y1="${y0}" x2="${xOf(hr).toFixed(1)}" y2="${y0 + 4}" stroke="${C.ink}" stroke-width="1"/>
         <text x="${xOf(hr).toFixed(1)}" y="${y0 + 16}" text-anchor="middle" font-size="10" fill="${C.muted}">${hr} h</text>`,
    )
    .join("")}
  <text x="24" y="${y0 - h / 2}" text-anchor="middle" font-size="11" font-weight="700" fill="${C.ink}" transform="rotate(-90 24 ${y0 - h / 2})">Substrate VWC (%)</text>

  <!-- Curve 1: Coco / Rockwool (Pulse & Soak Crop Steering, 45–65%) -->
  <path d="M${xOf(0).toFixed(1)} ${yOf(48).toFixed(1)} L${xOf(1.5).toFixed(1)} ${yOf(46).toFixed(1)} L${xOf(2).toFixed(1)} ${yOf(54).toFixed(1)} L${xOf(3).toFixed(1)} ${yOf(53).toFixed(1)} L${xOf(3.5).toFixed(1)} ${yOf(60).toFixed(1)} L${xOf(4.5).toFixed(1)} ${yOf(59).toFixed(1)} L${xOf(5).toFixed(1)} ${yOf(64).toFixed(1)} L${xOf(9.5).toFixed(1)} ${yOf(57).toFixed(1)} L${xOf(10).toFixed(1)} ${yOf(61).toFixed(1)} L${xOf(24).toFixed(1)} ${yOf(48).toFixed(1)} L${xOf(25.5).toFixed(1)} ${yOf(46).toFixed(1)} L${xOf(26).toFixed(1)} ${yOf(55).toFixed(1)} L${xOf(27.5).toFixed(1)} ${yOf(62).toFixed(1)} L${xOf(33.5).toFixed(1)} ${yOf(58).toFixed(1)} L${xOf(34).toFixed(1)} ${yOf(62).toFixed(1)} L${xOf(48).toFixed(1)} ${yOf(47).toFixed(1)}"
        stroke="${C.blue}" stroke-width="2.6" fill="none" stroke-linejoin="round"/>

  <!-- Curve 2: Living Soil (Narrow Gentle Band, 45–56% Flower) -->
  <path d="M${xOf(0).toFixed(1)} ${yOf(52).toFixed(1)} Q${xOf(12).toFixed(1)} ${yOf(48).toFixed(1)} ${xOf(24).toFixed(1)} ${yOf(46).toFixed(1)} L${xOf(26).toFixed(1)} ${yOf(55).toFixed(1)} Q${xOf(36).toFixed(1)} ${yOf(51).toFixed(1)} ${xOf(48).toFixed(1)} ${yOf(47).toFixed(1)}"
        stroke="${C.green}" stroke-width="2.6" fill="none"/>

  <!-- Curve 3: Standard Soil (Wide Wet/Dry Cycle, 32–58% Flower) -->
  <path d="M${xOf(0).toFixed(1)} ${yOf(56).toFixed(1)} Q${xOf(14).toFixed(1)} ${yOf(44).toFixed(1)} ${xOf(27).toFixed(1)} ${yOf(33).toFixed(1)} L${xOf(28.5).toFixed(1)} ${yOf(56).toFixed(1)} Q${xOf(39).toFixed(1)} ${yOf(45).toFixed(1)} ${xOf(48).toFixed(1)} ${yOf(38).toFixed(1)}"
        stroke="${C.orange}" stroke-width="2.6" stroke-dasharray="7 4" fill="none"/>

  <!-- Legend Strip -->
  <g transform="translate(66, 344)">
    <line x1="0" y1="8" x2="22" y2="8" stroke="${C.blue}" stroke-width="3"/>
    <text x="28" y="12" font-size="11" font-weight="700" fill="${C.ink}">Coco / Rockwool</text>
    <text x="130" y="12" font-size="10" fill="${C.muted}">${cocoLabel} · P1/P2 pulses</text>

    <line x1="376" y1="8" x2="398" y2="8" stroke="${C.green}" stroke-width="3"/>
    <text x="404" y="12" font-size="11" font-weight="700" fill="${C.ink}">Living Soil</text>
    <text x="470" y="12" font-size="10" fill="${C.muted}">${livingLabel} · steady microbes</text>

    <line x1="0" y1="28" x2="22" y2="28" stroke="${C.orange}" stroke-width="3" stroke-dasharray="6 3"/>
    <text x="28" y="32" font-size="11" font-weight="700" fill="${C.ink}">Standard Soil</text>
    <text x="116" y="32" font-size="10" fill="${C.muted}">${soilLabel} · deeper dryback · no pulses in dark period</text>
  </g>
  `;

  return wrapDiagram({
    width: 840,
    height: 404,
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
  const w = 640;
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

  const topY = 92;
  const rowH = 26;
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
  <text x="${x0 - 12}" y="${cy + 4}" text-anchor="end" font-size="11" font-weight="600" fill="${C.ink}">${escXml(label)}</text>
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

  <text x="${xOf(5.84).toFixed(1)}" y="74" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.blue}">Coco / Hydro (5.6–6.2)</text>
  <text x="${xOf(6.48).toFixed(1)}" y="74" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.green}">Soil (6.0–6.8)</text>

  ${phTicks}
  ${bars}
  <text x="${x0 + w / 2}" y="${chartBottom + 38}" text-anchor="middle" font-size="11" font-weight="700" fill="${C.ink}">Root-Zone pH (wider bar = higher plant uptake availability)</text>
  `;

  return wrapDiagram({
    width: 840,
    height: 446,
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
  const cards = [
    {
      x: 20,
      title: "1. LST (Low-Stress)",
      sub: "Bend main stem → break apical dominance",
      svg: `
        <path d="M52 174 L58 206 H134 L140 174 Z" fill="#6b513e" stroke="#423023" stroke-width="1.3"/>
        <path d="M96 174 Q96 142 138 128" stroke="#235c2c" stroke-width="3.2" fill="none" stroke-linecap="round"/>
        <line x1="126" y1="132" x2="136" y2="174" stroke="${C.amber}" stroke-width="1.8" stroke-dasharray="3 2"/>
        <path d="M96 150 L72 114 M109 140 L102 110 M124 133 L132 110 M138 128 L156 112" stroke="#2b7537" stroke-width="2.2" stroke-linecap="round"/>
        <g fill="#429e53" stroke="#1e5428" stroke-width="1.1">
          <ellipse cx="70" cy="108" rx="13" ry="9"/><ellipse cx="102" cy="104" rx="13" ry="9"/><ellipse cx="132" cy="104" rx="13" ry="9"/><ellipse cx="158" cy="106" rx="12" ry="8"/>
        </g>
        <line x1="44" y1="92" x2="174" y2="92" stroke="${C.amber}" stroke-width="1.4" stroke-dasharray="4 3"/>
        <text x="109" y="86" text-anchor="middle" font-size="9.5" font-weight="700" fill="${C.amber}">Even PPFD Canopy</text>`,
    },
    {
      x: 222,
      title: "2. Topping (FIM / Mainline)",
      sub: "Clean cut above 4th–6th node → twin colas",
      svg: `
        <path d="M52 174 L58 206 H134 L140 174 Z" fill="#6b513e" stroke="#423023" stroke-width="1.3"/>
        <path d="M96 174 V134" stroke="#235c2c" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="86" y1="131" x2="106" y2="131" stroke="${C.red}" stroke-width="2" stroke-dasharray="3 2"/>
        <path d="M96 135 Q76 122 66 96 M96 135 Q116 122 126 96" stroke="#2b7537" stroke-width="2.6" fill="none" stroke-linecap="round"/>
        <g fill="#429e53" stroke="#1e5428" stroke-width="1.1">
          <ellipse cx="64" cy="88" rx="16" ry="11"/><ellipse cx="128" cy="88" rx="16" ry="11"/>
          <ellipse cx="76" cy="148" rx="12" ry="6"/><ellipse cx="116" cy="148" rx="12" ry="6"/>
        </g>
        <text x="96" y="122" text-anchor="middle" font-size="9.5" font-weight="700" fill="${C.red}">✂ Cut</text>`,
    },
    {
      x: 424,
      title: "3. SCROG (Trellis Net)",
      sub: "Tuck stretch shoots horizontally under net",
      svg: `
        <path d="M52 174 L58 206 H134 L140 174 Z" fill="#6b513e" stroke="#423023" stroke-width="1.3"/>
        <path d="M96 174 V132 M96 138 L52 122 M96 138 L140 122" stroke="#235c2c" stroke-width="2.6" stroke-linecap="round"/>
        <line x1="26" y1="122" x2="166" y2="122" stroke="${C.blue}" stroke-width="2.2"/>
        <g stroke="${C.blue}" stroke-width="1" opacity="0.65">
          <line x1="46" y1="116" x2="46" y2="128"/><line x1="72" y1="116" x2="72" y2="128"/><line x1="96" y1="116" x2="96" y2="128"/><line x1="120" y1="116" x2="120" y2="128"/><line x1="146" y1="116" x2="146" y2="128"/>
        </g>
        <g fill="#429e53" stroke="#1e5428" stroke-width="1.1">
          <ellipse cx="46" cy="102" rx="12" ry="14"/><ellipse cx="72" cy="100" rx="12" ry="15"/><ellipse cx="96" cy="99" rx="12" ry="16"/><ellipse cx="120" cy="100" rx="12" ry="15"/><ellipse cx="146" cy="102" rx="12" ry="14"/>
        </g>
        <text x="96" y="80" text-anchor="middle" font-size="9.5" font-weight="700" fill="${C.blue}">Uniform Colas Above Net</text>`,
    },
    {
      x: 626,
      title: "4. Lollipopping",
      sub: "Clear shaded bottom 1/3 at Week 3 Flower",
      svg: `
        <path d="M52 174 L58 206 H134 L140 174 Z" fill="#6b513e" stroke="#423023" stroke-width="1.3"/>
        <path d="M96 174 V112 M96 126 L62 104 M96 126 L130 104" stroke="#235c2c" stroke-width="2.8" stroke-linecap="round"/>
        <g fill="#3f994f" stroke="#1e5428" stroke-width="1.1">
          <ellipse cx="96" cy="94" rx="22" ry="16"/><ellipse cx="60" cy="100" rx="18" ry="13"/><ellipse cx="132" cy="100" rx="18" ry="13"/>
        </g>
        <line x1="28" y1="136" x2="164" y2="136" stroke="${C.teal}" stroke-width="1.6" stroke-dasharray="4 3"/>
        <path d="M36 154 H82 M110 154 H156" stroke="${C.teal}" stroke-width="1.8" stroke-linecap="round"/>
        <text x="96" y="167" text-anchor="middle" font-size="9.5" font-weight="700" fill="${C.teal}">Clean Airflow Zone (No Mold)</text>`,
    },
  ];

  const panels = cards
    .map(
      (c) => `
  <g transform="translate(${c.x}, 76)">
    <rect x="0" y="0" width="192" height="270" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
    <text x="96" y="24" text-anchor="middle" font-size="12" font-weight="700" fill="${C.ink}">${escXml(c.title)}</text>
    <text x="96" y="40" text-anchor="middle" font-size="9.5" fill="${C.muted}">${escXml(c.sub)}</text>
    ${c.svg}
  </g>`,
    )
    .join("");

  return wrapDiagram({
    width: 840,
    height: 374,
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
  const trichomes = [
    {
      x: 56,
      label: "Clear",
      sub: "Immature — wait",
      headFill: "#eef6fc",
      headStroke: "#8bb4d4",
      stalkFill: "#d9ecf9",
      badge: "Too early",
      badgeColor: C.blue,
      badgeBg: C.blueSoft,
    },
    {
      x: 176,
      label: "Cloudy / Milky",
      sub: "Peak cannabinoid",
      headFill: "#f2f5f2",
      headStroke: "#6d8573",
      stalkFill: "#e4ebe5",
      badge: "Peak Window",
      badgeColor: C.green,
      badgeBg: C.greenSoft,
    },
    {
      x: 296,
      label: "10–30% Amber",
      sub: "Relaxing / ripe",
      headFill: "#d9822b",
      headStroke: "#8f4a0d",
      stalkFill: "#e8d2b0",
      badge: "Harvest Cue",
      badgeColor: C.amber,
      badgeBg: C.amberSoft,
    },
  ];

  const trichSvg = trichomes
    .map(
      (tr) => `
  <g transform="translate(${tr.x}, 118)">
    <rect x="-40" y="-12" width="104" height="174" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.1"/>
    <!-- Calyx epidermis base -->
    <path d="M-26 112 Q12 104 50 112 V122 H-26 Z" fill="#4f9957"/>
    <!-- Glandular trichome stalk + spherical resin head -->
    <path d="M6 110 Q8 78 10 52 L16 52 Q18 78 20 110 Z" fill="${tr.stalkFill}" stroke="${tr.headStroke}" stroke-width="1.2"/>
    <circle cx="13" cy="40" r="18" fill="${tr.headFill}" stroke="${tr.headStroke}" stroke-width="1.8"/>
    <circle cx="7" cy="33" r="4.5" fill="#ffffff" opacity="0.72"/>
    <rect x="-26" y="-4" width="76" height="17" rx="8.5" fill="${tr.badgeBg}"/>
    <text x="12" y="8" text-anchor="middle" font-size="9" font-weight="700" fill="${tr.badgeColor}">${tr.badge}</text>
    <text x="12" y="138" text-anchor="middle" font-size="11.5" font-weight="700" fill="${C.ink}">${tr.label}</text>
    <text x="12" y="153" text-anchor="middle" font-size="9.5" fill="${C.muted}">${tr.sub}</text>
  </g>`,
    )
    .join("");

  const body = `
  <!-- Left Panel: Trichome Maturity -->
  <rect x="20" y="74" width="386" height="296" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="213" y="96" text-anchor="middle" font-size="12.5" font-weight="700" fill="${C.ink}">Trichome Maturity (60× Loupe on Calyx/Bract)</text>
  ${trichSvg}
  <rect x="34" y="294" width="358" height="62" rx="8" fill="${C.amberSoft}" stroke="#e3bc68" stroke-width="1.1"/>
  <text x="213" y="314" text-anchor="middle" font-size="11" font-weight="700" fill="${C.amber}">⚠ Always inspect flower calyxes — NOT sugar leaves!</text>
  <text x="213" y="331" text-anchor="middle" font-size="10" fill="${C.muted}">Sugar-leaf trichomes oxidize to amber 1–2 weeks earlier</text>
  <text x="213" y="346" text-anchor="middle" font-size="10" fill="${C.muted}">and mislead growers into harvesting prematurely.</text>

  <!-- Right Panel: 60/60 Drying & Curing Target Zone -->
  <rect x="422" y="74" width="398" height="296" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="621" y="96" text-anchor="middle" font-size="12.5" font-weight="700" fill="${C.ink}">60/60 Drying &amp; Jar Curing Target Zone</text>

  <!-- RH Scale Bar 45% -> 75% -->
  <text x="444" y="128" font-size="11" font-weight="700" fill="${C.ink}">Relative Humidity Corridor (% RH @ 16–20 °C · Dark 0/24)</text>
  <rect x="444" y="138" width="90" height="36" rx="6" fill="${C.amberSoft}" stroke="#e3b768"/>
  <text x="489" y="154" text-anchor="middle" font-size="10" font-weight="700" fill="${C.amber}">&lt; 55% RH</text>
  <text x="489" y="167" text-anchor="middle" font-size="9" fill="${C.muted}">Too dry / hay</text>

  <rect x="538" y="138" width="136" height="36" rx="6" fill="${C.greenSoft}" stroke="${C.green}" stroke-width="1.8"/>
  <text x="606" y="154" text-anchor="middle" font-size="11" font-weight="700" fill="${C.green}">58–62% RH ✓</text>
  <text x="606" y="167" text-anchor="middle" font-size="9" fill="${C.green}">60/60 &amp; Cure Sweet Spot</text>

  <rect x="678" y="138" width="120" height="36" rx="6" fill="${C.redSoft}" stroke="#e09898"/>
  <text x="738" y="154" text-anchor="middle" font-size="10" font-weight="700" fill="${C.red}">&gt; 64% RH ⚠</text>
  <text x="738" y="167" text-anchor="middle" font-size="9" fill="${C.red}">Burp / Mold Risk</text>

  <!-- Drying Milestones -->
  <rect x="444" y="192" width="354" height="72" rx="8" fill="${C.card}" stroke="${C.borderSoft}"/>
  <text x="458" y="213" font-size="11" font-weight="700" fill="${C.ink}">Drying Equilibrium (KrautControl Sensor)</text>
  <text x="458" y="231" font-size="10" fill="${C.muted}">• 10–14 days slow dry · gentle indirect circulation (25%)</text>
  <text x="458" y="246" font-size="10" fill="${C.muted}">• Equilibrium ready = 24 h steady inside 58–62% RH</text>
  <text x="458" y="259" font-size="9.5" fill="${C.green}">  with zero active humidification / dehumidification</text>

  <rect x="444" y="276" width="354" height="78" rx="8" fill="${C.purpleSoft}" stroke="#cbb8e3"/>
  <text x="458" y="297" font-size="11" font-weight="700" fill="${C.purple}">Jar / Grove-Bag Curing (BLE Hygrometer)</text>
  <text x="458" y="315" font-size="10" fill="${C.muted}">• Target jar RH: 58–62% (water activity a_w ≈ 0.58–0.62)</text>
  <text x="458" y="330" font-size="10" fill="${C.muted}">• Automatic Burp Alert fires above 64% RH</text>
  <text x="458" y="345" font-size="10" fill="${C.muted}">• 3–8 weeks cool &amp; dark preserves terpenes cleanly</text>
  `;

  return wrapDiagram({
    width: 840,
    height: 394,
    title: "Trichome Harvest Cues & 60/60 Drying / Curing Window (Ch. 08)",
    subtitle:
      "Checking calyx trichomes under 60× magnification and stabilizing buds at 16–20 °C / 58–62% RH.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Ch. 09 — Scientific Evidence Scale & Myth Check Overview                   *
 * -------------------------------------------------------------------------- */

function buildCh09Evidence() {
  const myths = [
    {
      name: "48h Pre-Harvest Darkness",
      verdict: "No gain",
      col: C.red,
      bg: C.redSoft,
      note: "Zero verified THC boost; raises mold risk",
    },
    {
      name: "Ice Water Root Shock",
      verdict: "No gain",
      col: C.red,
      bg: C.redSoft,
      note: "Stress reduces uptake; color is genetics/temp",
    },
    {
      name: "2-Week Starve Flush",
      verdict: "Mixed / Myth",
      col: C.amber,
      bg: C.amberSoft,
      note: "Blind trials show no ash/flavor gain; mild taper saves salts",
    },
    {
      name: "Defoliate Everything",
      verdict: "Context only",
      col: C.amber,
      bg: C.amberSoft,
      note: "Targeted airflow thinning ✓; stripping fans hurts yield",
    },
    {
      name: "Leaf VPD + g/m³ Physics",
      verdict: "Proven ✓",
      col: C.green,
      bg: C.greenSoft,
      note: "Direct driver of transpiration & condensation",
    },
    {
      name: "Slow 60/60 Dry & Cure",
      verdict: "Proven ✓",
      col: C.green,
      bg: C.greenSoft,
      note: "Protects volatile monoterpenes & prevents Botrytis",
    },
  ];

  const mythCards = myths
    .map((m, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 356 + col * 234;
      const y = 96 + row * 86;
      return `
  <rect x="${x}" y="${y}" width="222" height="74" rx="9" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <rect x="${x + 132}" y="${y + 10}" width="78" height="18" rx="9" fill="${m.bg}"/>
  <text x="${x + 171}" y="${y + 22.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${m.col}">${escXml(m.verdict)}</text>
  <text x="${x + 12}" y="${y + 23}" font-size="11" font-weight="700" fill="${C.ink}">${escXml(m.name)}</text>
  <text x="${x + 12}" y="${y + 44}" font-size="9.5" fill="${C.muted}">${escXml(m.note.slice(0, 36))}</text>
  <text x="${x + 12}" y="${y + 58}" font-size="9.5" fill="${C.muted}">${escXml(m.note.slice(36).trim())}</text>`;
    })
    .join("");

  const body = `
  <!-- Left Panel: Evidence Pyramid -->
  <rect x="20" y="74" width="316" height="290" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="178" y="96" text-anchor="middle" font-size="12.5" font-weight="700" fill="${C.ink}">Horticultural Evidence Hierarchy</text>

  <polygon points="178,112 224,166 132,166" fill="${C.green}"/>
  <text x="178" y="152" text-anchor="middle" font-size="9.5" font-weight="700" fill="#ffffff">Peer-Reviewed</text>

  <polygon points="128,172 228,172 260,224 96,224" fill="${C.teal}"/>
  <text x="178" y="202" text-anchor="middle" font-size="10.5" font-weight="700" fill="#ffffff">Controlled Split-Clone Trials</text>

  <polygon points="92,230 264,230 296,282 60,282" fill="${C.amber}"/>
  <text x="178" y="260" text-anchor="middle" font-size="10.5" font-weight="700" fill="#ffffff">Measured Telemetry / Journals</text>

  <polygon points="56,288 300,288 322,340 34,340" fill="#9eaab2"/>
  <text x="178" y="318" text-anchor="middle" font-size="10.5" font-weight="700" fill="#ffffff">Forum Lore &amp; Single-Plant Anecdotes</text>

  <!-- Right Panel: Myth Verdicts -->
  <text x="356" y="88" font-size="12.5" font-weight="700" fill="${C.ink}">Common Growing Claims — Evidence Check</text>
  ${mythCards}
  `;

  return wrapDiagram({
    width: 840,
    height: 390,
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
      ex: "Flowering dark guard · dew-point & AKF/room RH cap",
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
      const y = 104 + i * 52;
      return `
  <rect x="34" y="${y}" width="374" height="44" rx="8" fill="${t.bg}" stroke="${t.col}" stroke-width="1.4"/>
  <rect x="42" y="${y + 8}" width="36" height="28" rx="6" fill="${t.col}"/>
  <text x="60" y="${y + 26}" text-anchor="middle" font-size="12" font-weight="800" fill="#ffffff">${t.code}</text>
  <text x="90" y="${y + 20}" font-size="11.5" font-weight="700" fill="${C.ink}">${escXml(t.name)}</text>
  <text x="90" y="${y + 35}" font-size="9.5" fill="${C.muted}">${escXml(t.ex)}</text>`;
    })
    .join("");

  const gx = 468;
  const gy = 316;
  const gw = 330;
  const gh = 196;
  const tx = (u) => gx + u * gw;
  const ty = (deg) => gy - ((deg - 10) / 20) * gh; // 10..30 °C

  const body = `
  <!-- Left Panel: P0-P4 Stack -->
  <rect x="20" y="74" width="402" height="298" rx="10" fill="${C.card}" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="221" y="94" text-anchor="middle" font-size="12" font-weight="700" fill="${C.ink}">Deterministic Priority Preemption (P0 &gt; P4)</text>
  ${stackSvg}

  <!-- Right Panel: Pre-Dark Purge & Dew-Point Margin -->
  <rect x="436" y="74" width="384" height="298" rx="10" fill="#ffffff" stroke="${C.borderSoft}" stroke-width="1.2"/>
  <text x="628" y="95" text-anchor="middle" font-size="12" font-weight="700" fill="${C.ink}">Lights-Off Dew-Point Margin &amp; Pre-Dark Purge</text>

  <!-- Purge Ribbon & Dark Region -->
  <rect x="${tx(0.32).toFixed(1)}" y="${gy - gh}" width="${(tx(0.46) - tx(0.32)).toFixed(1)}" height="${gh}" fill="#e6f5f4"/>
  <rect x="${tx(0.46).toFixed(1)}" y="${gy - gh}" width="${(tx(1.0) - tx(0.46)).toFixed(1)}" height="${gh}" fill="#f1f3f8"/>
  <text x="${tx(0.39).toFixed(1)}" y="${gy - gh + 14}" text-anchor="middle" font-size="9" font-weight="700" fill="${C.teal}">Purge</text>
  <text x="${tx(0.73).toFixed(1)}" y="${gy - gh + 14}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${C.subtle}">🌙 Dark Period</text>

  <!-- Axes & Y Ticks -->
  <line x1="${gx}" y1="${gy - gh}" x2="${gx}" y2="${gy}" stroke="${C.ink}" stroke-width="1.2"/>
  <line x1="${gx}" y1="${gy}" x2="${gx + gw}" y2="${gy}" stroke="${C.ink}" stroke-width="1.2"/>
  ${[12, 16, 20, 24, 28]
    .map(
      (deg) =>
        `<line x1="${gx}" y1="${ty(deg).toFixed(1)}" x2="${gx + gw}" y2="${ty(deg).toFixed(1)}" stroke="${C.borderSoft}" stroke-width="0.9"/>
         <text x="${gx - 6}" y="${(ty(deg) + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${C.muted}">${deg}°</text>`,
    )
    .join("")}

  <!-- Air Temp (25 -> 19.5) -->
  <path d="M${tx(0).toFixed(1)} ${ty(25).toFixed(1)} H${tx(0.46).toFixed(1)} Q${tx(0.58).toFixed(1)} ${ty(20.5).toFixed(1)} ${tx(1).toFixed(1)} ${ty(19.5).toFixed(1)}"
        stroke="${C.orange}" stroke-width="2.4" fill="none"/>
  <text x="${tx(0.06).toFixed(1)}" y="${(ty(25) - 6).toFixed(1)}" font-size="9.5" font-weight="700" fill="${C.orange}">T_air</text>

  <!-- Leaf Temp (23.5 -> 19.5) -->
  <path d="M${tx(0).toFixed(1)} ${ty(23.5).toFixed(1)} H${tx(0.46).toFixed(1)} Q${tx(0.58).toFixed(1)} ${ty(20.0).toFixed(1)} ${tx(1).toFixed(1)} ${ty(19.2).toFixed(1)}"
        stroke="${C.green}" stroke-width="2.4" fill="none"/>
  <text x="${tx(0.06).toFixed(1)}" y="${(ty(23.5) + 12).toFixed(1)}" font-size="9.5" font-weight="700" fill="${C.green}">T_leaf</text>

  <!-- Dew Point (dipped by Pre-Dark Purge from 15.8 -> 13.8) -->
  <path d="M${tx(0).toFixed(1)} ${ty(15.8).toFixed(1)} H${tx(0.32).toFixed(1)} Q${tx(0.42).toFixed(1)} ${ty(14.0).toFixed(1)} ${tx(0.5).toFixed(1)} ${ty(13.8).toFixed(1)} H${tx(1).toFixed(1)}"
        stroke="${C.blue}" stroke-width="2.4" stroke-dasharray="6 3" fill="none"/>
  <text x="${tx(0.06).toFixed(1)}" y="${(ty(15.8) - 6).toFixed(1)}" font-size="9.5" font-weight="700" fill="${C.blue}">T_dew</text>

  <!-- Safe Spread Bracket -->
  <line x1="${tx(0.84).toFixed(1)}" y1="${ty(19.2).toFixed(1)}" x2="${tx(0.84).toFixed(1)}" y2="${ty(13.8).toFixed(1)}" stroke="${C.green}" stroke-width="2"/>
  <text x="${(tx(0.84) - 6).toFixed(1)}" y="${ty(16.4).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="700" fill="${C.green}">ΔT ≥ 3.5 °C ✓</text>

  <text x="628" y="346" text-anchor="middle" font-size="10" fill="${C.muted}">Pre-Dark Purge lowers T_dew before lights-off,</text>
  <text x="628" y="360" text-anchor="middle" font-size="10" fill="${C.muted}">keeping leaves safely above condensation all night.</text>
  `;

  return wrapDiagram({
    width: 840,
    height: 396,
    title: "Safety Priority Stack (P0–P4) & Dew-Point Margin Control (Ch. 10)",
    subtitle:
      "Lower tiers can never override higher safety tiers — 100% deterministic physics with zero AI in the control loop.",
    body,
  });
}

/* -------------------------------------------------------------------------- *
 * Write All 12 Guide SVGs                                                    *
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
        "Mobile deficiencies appear on lower leaves (N, Mg, K); immobile deficiencies start on upper shoots (Ca, Fe).",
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
        "Check leaf posture, undersides (30x/60x loupe), and dense bud cores before adjusting fertilizer.",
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

for (const [filename, svg] of outputs) {
  fs.writeFileSync(path.join(outDir, filename), svg, "utf8");
}

console.log(`Generated ${outputs.length} handbook SVG diagrams under docs/images/guide/.`);
