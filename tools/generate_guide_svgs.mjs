#!/usr/bin/env node
/**
 * Generate static Light/Dark-safe schematic SVG overview sheets under
 * docs/images/guide/ directly from kraut-control-field-guide-card.js
 * (Single Source of Truth for all symptom illustrations).
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const repoRoot = path.resolve(import.meta.dirname, "..");
const cardPath = path.join(
  repoRoot,
  "custom_components/kraut_control/frontend/kraut-control-field-guide-card.js",
);
const outDir = path.join(repoRoot, "docs/images/guide");
fs.mkdirSync(outDir, { recursive: true });

const cardSrc = fs.readFileSync(cardPath, "utf8");
const startIdx = cardSrc.indexOf("const _LEAF_PATHS = [");
const endIdx = cardSrc.indexOf("\nfunction esc(val)");
if (startIdx === -1 || endIdx === -1) {
  throw new Error("Could not locate SVG helper functions in field guide card");
}
const snippet = `${cardSrc.slice(startIdx, endIdx)}\n({ renderSymptomSvg });`;
const { renderSymptomSvg } = vm.runInNewContext(snippet);

function extractInner(svgMarkup) {
  const m = svgMarkup.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
  if (!m) throw new Error("Failed to extract inner SVG");
  return m[1]
    .replace(
      'fill="var(--secondary-background-color, rgba(127,127,127,0.08))"',
      'fill="#f5f8f5"',
    )
    .replace(
      'stroke="var(--divider-color, rgba(127,127,127,0.28))"',
      'stroke="#b8cbb9"',
    );
}

function buildSheet({ title, subtitle, cols, items }) {
  const cellW = 160;
  const cellH = 148;
  const pad = 16;
  const headerH = 54;
  const rows = Math.ceil(items.length / cols);
  const width = pad * 2 + cols * cellW;
  const height = headerH + pad + rows * cellH + 20;

  const cells = items
    .map((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * cellW;
      const y = headerH + row * cellH;
      const inner = extractInner(renderSymptomSvg(item.id));
      return `
  <g transform="translate(${x + 20}, ${y + 6})">
    ${inner}
  </g>
  <text x="${x + cellW / 2}" y="${y + 118}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12.5" font-weight="700" fill="#1d2b1f">${item.title}</text>
  <text x="${x + cellW / 2}" y="${y + 134}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" fill="#4b6050">${item.sub}</text>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${title}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="14" fill="#ffffff" stroke="#c8d8c9" stroke-width="1.5"/>
  <text x="${pad}" y="28" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700" fill="#1b301f">${title}</text>
  <text x="${pad}" y="45" font-family="system-ui, -apple-system, sans-serif" font-size="11.5" fill="#4b6050">${subtitle}</text>
${cells}
  <text x="${pad}" y="${height - 8}" font-family="system-ui, -apple-system, sans-serif" font-size="10" fill="#6b7f70">Schematic botanical reference — real symptoms vary by cultivar and stage (KrautControl Field Guide).</text>
</svg>
`;
}

const ch05Svg = buildSheet({
  title: "Nutrient & Salt-Stress Leaf Patterns (Ch. 05)",
  subtitle: "Mobile deficiencies start on lower leaves (N, Mg, K); immobile deficiencies start on upper shoots (Ca, Fe).",
  cols: 3,
  items: [
    { id: "n_def", title: "Nitrogen (N)", sub: "Lower · uniform yellow" },
    { id: "mg_def", title: "Magnesium (Mg)", sub: "Lower · green veins" },
    { id: "k_def", title: "Potassium (K)", sub: "Lower · burnt margins" },
    { id: "ca_def", title: "Calcium (Ca)", sub: "Upper · rust spots" },
    { id: "fe_lock", title: "Iron Lockout (Fe)", sub: "Upper · crisp veins" },
    { id: "ec_burn", title: "High EC Burn", sub: "Canopy · 1–3 mm tips" },
  ],
});

const ch07Svg = buildSheet({
  title: "Common Indoor Stress, Pest & Mold Patterns (Ch. 07)",
  subtitle: "Check posture, leaf undersides (30x/60x loupe), and bud cores before adjusting fertilizer.",
  cols: 4,
  items: [
    { id: "light_stress", title: "Light / Tacoing", sub: "Upward curl + pale tip" },
    { id: "n_tox", title: "N Toxicity (Claw)", sub: "Dark glossy · hooked" },
    { id: "overwater", title: "Overwatering", sub: "Heavy droop · wet pot" },
    { id: "underwater", title: "Underwatering", sub: "Limp · dry light pot" },
    { id: "pm", title: "Powdery Mildew", sub: "White flour patches" },
    { id: "mites", title: "Spider Mites", sub: "Stippling + webbing" },
    { id: "thrips", title: "Thrips", sub: "Silvery trails + dots" },
    { id: "botrytis", title: "Botrytis (Bud Rot)", sub: "Grey core · loose leaf" },
  ],
});

fs.writeFileSync(path.join(outDir, "nutrient-deficiencies-overview.svg"), ch05Svg, "utf8");
fs.writeFileSync(path.join(outDir, "diagnostics-patterns-overview.svg"), ch07Svg, "utf8");
console.log("Generated docs/images/guide/*.svg successfully.");
