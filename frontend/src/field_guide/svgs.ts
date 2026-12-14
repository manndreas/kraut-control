/**
 * Parametric schematic SVG illustrations for the KrautControl Field Guide.
 *
 * Single Source of Truth shared by the Lit Lovelace card and tools/generate_guide_svgs.mjs.
 */

const _LEAF_PATHS = [
  "M60 76 C53 56 54 32 60 14 C66 32 67 56 60 76 Z",
  "M58 76 C42 62 31 44 26 26 C40 38 51 54 58 76 Z",
  "M62 76 C78 62 89 44 94 26 C80 38 69 54 62 76 Z",
  "M57 77 C39 74 23 64 14 52 C28 56 44 64 57 77 Z",
  "M63 77 C81 74 97 64 106 52 C92 56 76 64 63 77 Z",
];

const _LEAF_VEINS = [
  "M60 76 L60 18",
  "M58 75 L30 30",
  "M62 75 L90 30",
  "M57 76 L19 54",
  "M63 76 L101 54",
];

function _leafBaseSvg(
  fill: string,
  stroke: string,
  veinColor: string,
  veinWidth: number,
  extra = "",
): string {
  const blades = _LEAF_PATHS.map(
    (d) =>
      `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`,
  ).join("");
  const veins = _LEAF_VEINS.map(
    (d) =>
      `<path d="${d}" stroke="${veinColor}" stroke-width="${veinWidth}" stroke-linecap="round" fill="none"/>`,
  ).join("");
  return `${blades}${veins}<path d="M60 76 L60 92" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>${extra}`;
}

export function renderZoneSilhouetteSvg(zoneId: string): string {
  const hi = "#2e9e5b";
  const dim = "#7b8d81";
  const lowerC = zoneId === "lower" || zoneId === "whole" ? hi : dim;
  const upperC = zoneId === "upper" || zoneId === "whole" ? hi : dim;
  const budC = zoneId === "flowers" || zoneId === "whole" ? "#d99b26" : dim;
  const pestRing =
    zoneId === "pests"
      ? `<circle cx="28" cy="36" r="11" fill="none" stroke="#d9534f" stroke-width="1.6" stroke-dasharray="3 2"/><circle cx="33" cy="32" r="1.7" fill="#d9534f"/><circle cx="25" cy="39" r="1.5" fill="#d9534f"/>`
      : "";
  return `
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      <rect x="13" y="51" width="22" height="10" rx="2" fill="none" stroke="${dim}" stroke-width="1.6"/>
      <path d="M24 51 L24 14" stroke="${zoneId === "whole" ? hi : dim}" stroke-width="2" stroke-linecap="round"/>
      <ellipse cx="24" cy="11" rx="5" ry="7" fill="${budC}" opacity="0.9"/>
      <path d="M24 23 C14 19 9 20 7 24 C13 26 19 26 24 23 Z" fill="${upperC}"/>
      <path d="M24 23 C34 19 39 20 41 24 C35 26 29 26 24 23 Z" fill="${upperC}"/>
      <path d="M24 38 C12 34 7 37 5 42 C12 43 19 42 24 38 Z" fill="${lowerC}"/>
      <path d="M24 38 C36 34 41 37 43 42 C36 43 29 42 24 38 Z" fill="${lowerC}"/>
      ${pestRing}
    </svg>
  `;
}

export function renderSymptomSvg(symptomId: string): string {
  let inner = "";
  switch (symptomId) {
    case "n_def":
      inner = _leafBaseSvg("#d9d157", "#8f8a2c", "#b8b03e", 1.2);
      break;
    case "mg_def":
      inner = _leafBaseSvg("#e6c949", "#2c6b36", "#1f6a30", 2.2);
      break;
    case "k_def":
      inner = _leafBaseSvg(
        "#4c9a57",
        "#a84a1e",
        "#2d6b37",
        1.2,
        `<path d="M60 14 C65 24 66 36 64 48 M26 26 C34 34 41 44 46 54 M94 26 C86 34 79 44 74 54 M14 52 C24 56 34 61 42 66 M106 52 C96 56 86 61 78 66" stroke="#c85c22" stroke-width="3.2" stroke-linecap="round" fill="none"/>`,
      );
      break;
    case "p_def":
      inner = _leafBaseSvg(
        "#2a5c4d",
        "#1a3c32",
        "#1d4237",
        1.2,
        `<ellipse cx="58" cy="40" rx="5" ry="7" fill="#7c4b7d" opacity="0.82"/><ellipse cx="42" cy="52" rx="4.5" ry="3.5" fill="#8b5536" opacity="0.82"/><ellipse cx="76" cy="49" rx="5" ry="3.5" fill="#7c4b7d" opacity="0.8"/>`,
      );
      break;
    case "ca_def":
      inner = _leafBaseSvg(
        "#489652",
        "#275d30",
        "#2e6d38",
        1.2,
        `<circle cx="57" cy="34" r="3" fill="#9c421d"/><circle cx="63" cy="46" r="2.6" fill="#8c3917"/><circle cx="43" cy="47" r="2.8" fill="#a44820"/><circle cx="77" cy="42" r="2.5" fill="#9c421d"/><circle cx="31" cy="60" r="2.4" fill="#8c3917"/><circle cx="88" cy="58" r="2.3" fill="#9c421d"/>`,
      );
      break;
    case "fe_lock":
      inner = _leafBaseSvg("#f2e04b", "#1e6e2f", "#186b2b", 2.3);
      break;
    case "s_def":
      inner = _leafBaseSvg("#cde368", "#7e9b2f", "#a9c44b", 1.1);
      break;
    case "ph_fluct":
      inner = _leafBaseSvg(
        "#589956",
        "#326334",
        "#2e6334",
        1.2,
        `<path d="M56 26 Q64 31 61 42 Q54 37 56 26 Z" fill="#d9a52e" opacity="0.88"/><circle cx="44" cy="45" r="4" fill="#9c4b23" opacity="0.85"/><path d="M72 44 Q83 41 81 52 Q71 53 72 44 Z" fill="#d9a52e" opacity="0.85"/><circle cx="63" cy="54" r="3.2" fill="#8a3e1c" opacity="0.85"/>`,
      );
      break;
    case "ec_burn":
      inner = _leafBaseSvg(
        "#43944e",
        "#245c2c",
        "#2b6b34",
        1.2,
        `<path d="M58 20 L60 13 L62 20 Z M25 25 L31 32 L27 33 Z M95 25 L89 32 L93 33 Z M13 51 L21 55 L19 58 Z M107 51 L99 55 L101 58 Z" fill="#7d3414"/>`,
      );
      break;
    case "pm":
      inner = _leafBaseSvg(
        "#468f50",
        "#25592d",
        "#2b6935",
        1.2,
        `<ellipse cx="59" cy="36" rx="7" ry="5" fill="#f3f5f3" opacity="0.9"/><ellipse cx="44" cy="50" rx="6" ry="4" fill="#eef2ee" opacity="0.88"/><ellipse cx="77" cy="47" rx="6.5" ry="4" fill="#f3f5f3" opacity="0.88"/><circle cx="59" cy="36" r="2" fill="#d4ddd4"/>`,
      );
      break;
    case "mites":
      inner = _leafBaseSvg(
        "#4a9152",
        "#275c2e",
        "#2e6a36",
        1.1,
        `<g fill="#f5e373"><circle cx="57" cy="30" r="1.2"/><circle cx="62" cy="34" r="1.2"/><circle cx="59" cy="42" r="1.2"/><circle cx="45" cy="46" r="1.2"/><circle cx="49" cy="51" r="1.2"/><circle cx="74" cy="45" r="1.2"/><circle cx="78" cy="50" r="1.2"/><circle cx="34" cy="58" r="1.2"/></g><path d="M48 64 L72 64 M51 60 L69 68 M69 60 L51 68" stroke="#e4ece6" stroke-width="0.9" opacity="0.85"/>`,
      );
      break;
    case "thrips":
      inner = _leafBaseSvg(
        "#469150",
        "#24582b",
        "#2c6834",
        1.1,
        `<path d="M56 30 Q62 35 58 44 Q64 48 60 55 M38 46 Q46 50 49 57 M76 42 Q81 48 74 56" stroke="#dde6ec" stroke-width="3.2" stroke-linecap="round" fill="none" opacity="0.9"/><g fill="#1d2224"><circle cx="59" cy="36" r="1.1"/><circle cx="61" cy="48" r="1.1"/><circle cx="44" cy="51" r="1.1"/><circle cx="77" cy="49" r="1.1"/></g>`,
      );
      break;
    case "aphids":
      inner = _leafBaseSvg(
        "#4b9453",
        "#275c2e",
        "#2e6a36",
        1.1,
        `<g fill="#b5e048" stroke="#3e6b1e" stroke-width="0.8"><ellipse cx="59" cy="64" rx="2.6" ry="3.5"/><ellipse cx="64" cy="68" rx="2.4" ry="3.2"/><ellipse cx="55" cy="70" rx="2.4" ry="3.2"/><ellipse cx="61" cy="57" rx="2.2" ry="3"/></g><circle cx="74" cy="54" r="2.2" fill="#e6f2ff" opacity="0.85"/>`,
      );
      break;
    case "whiteflies":
      inner = _leafBaseSvg(
        "#489151",
        "#275c2e",
        "#2e6a36",
        1.1,
        `<g fill="#ffffff" stroke="#8a9ba8" stroke-width="0.8"><path d="M84 22 L92 17 L90 25 Z M84 22 L92 27 L90 19 Z"/><path d="M26 24 L18 19 L20 27 Z M26 24 L18 29 L20 21 Z"/><path d="M96 42 L104 38 L102 46 Z"/></g>`,
      );
      break;
    case "broad_mites":
      inner = `<path d="M56 78 C46 58 48 34 61 18 C67 34 73 48 64 78 Z" fill="#3a8a49" stroke="#1e592a" stroke-width="1.6"/><path d="M55 74 C36 68 25 52 33 42 C41 48 49 58 55 74 Z" fill="#469955" stroke="#1e592a" stroke-width="1.5"/><circle cx="78" cy="34" r="14" fill="#edf4ef" stroke="#2c6b36" stroke-width="2"/><line x1="88" y1="44" x2="100" y2="56" stroke="#2c6b36" stroke-width="3.2" stroke-linecap="round"/><text x="78" y="38" text-anchor="middle" font-size="10" font-weight="700" fill="#1e592a">60×</text>`;
      break;
    case "light_stress":
      inner = `<path d="M60 88 L60 54" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M60 58 C42 64 26 52 20 34 C32 48 46 52 60 50 Z" fill="#529e5a" stroke="#265c2d" stroke-width="1.6"/><path d="M60 58 C78 64 94 52 100 34 C88 48 74 52 60 50 Z" fill="#e6e68a" stroke="#8a8224" stroke-width="1.6"/><g stroke="#f0b429" stroke-width="2" stroke-linecap="round"><line x1="42" y1="12" x2="46" y2="24"/><line x1="60" y1="8" x2="60" y2="22"/><line x1="78" y1="12" x2="74" y2="24"/></g>`;
      break;
    case "n_tox":
      inner = `<path d="M60 88 L60 40" stroke="#174723" stroke-width="3" stroke-linecap="round"/><path d="M60 46 C44 40 24 44 20 68 C27 56 42 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/><path d="M60 46 C76 40 96 44 100 68 C93 56 78 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/>`;
      break;
    case "wind_burn":
      inner = `<path d="M64 88 L64 36" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M64 46 C82 40 96 42 102 48 C90 52 78 52 64 52 Z" fill="#4c9956" stroke="#265c2d" stroke-width="1.5"/><path d="M64 46 C48 40 38 52 44 68 C48 56 54 54 64 54 Z" fill="#3a7c43" stroke="#1d4d24" stroke-width="1.6"/><g stroke="#3498db" stroke-width="2" stroke-linecap="round" fill="none"><path d="M10 38 H32 L27 33"/><path d="M8 50 H30 L25 45"/><path d="M12 62 H32 L27 57"/></g>`;
      break;
    case "overwater":
      inner = `<rect x="34" y="68" width="52" height="22" rx="4" fill="#3b5f7a" stroke="#244259" stroke-width="1.6"/><path d="M60 68 L60 32" stroke="#2b6b34" stroke-width="3"/><path d="M60 38 C42 28 24 42 26 64 C34 50 46 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M60 38 C78 28 96 42 94 64 C86 50 74 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M44 79 Q52 75 60 79 T76 79" stroke="#8fd3ff" stroke-width="2" fill="none"/>`;
      break;
    case "underwater":
      inner = `<rect x="34" y="68" width="52" height="22" rx="4" fill="#b59268" stroke="#7d5f3c" stroke-width="1.6"/><path d="M60 68 L60 34" stroke="#5b8248" stroke-width="2.4"/><path d="M60 40 C48 46 38 56 34 66 C42 58 50 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M60 40 C72 46 82 56 86 66 C78 58 70 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M44 74 L50 82 L56 76 M68 74 L74 83" stroke="#6e4f2c" stroke-width="1.3" fill="none"/>`;
      break;
    case "pythium":
      inner = `<rect x="30" y="54" width="60" height="36" rx="4" fill="#5e4736" stroke="#3d2c20" stroke-width="1.6"/><path d="M60 54 L60 22" stroke="#5d854c" stroke-width="2.6"/><path d="M60 28 C44 34 36 44 34 50 C44 44 52 38 60 35 Z" fill="#82ab62"/><path d="M60 28 C76 34 84 44 86 50 C76 44 68 38 60 35 Z" fill="#82ab62"/><path d="M60 56 C52 66 46 76 42 86 M60 56 C58 68 62 78 58 88 M60 56 C68 66 74 74 78 86" stroke="#7a431d" stroke-width="2.8" stroke-linecap="round" fill="none"/>`;
      break;
    case "damping_off":
      inner = `<rect x="26" y="66" width="68" height="24" rx="4" fill="#3f5d70" stroke="#274050" stroke-width="1.6"/><path d="M60 66 L60 58" stroke="#6e3a1c" stroke-width="1.8"/><path d="M60 58 Q74 44 88 48" stroke="#559e58" stroke-width="2.6" fill="none" stroke-linecap="round"/><ellipse cx="90" cy="44" rx="8" ry="4" fill="#6ab86d"/><ellipse cx="92" cy="52" rx="7" ry="3.5" fill="#6ab86d"/>`;
      break;
    case "botrytis":
      inner = `<path d="M60 14 C76 24 82 52 74 78 L46 78 C38 52 44 24 60 14 Z" fill="#4a8c4e" stroke="#255429" stroke-width="1.6"/><ellipse cx="60" cy="48" rx="11" ry="15" fill="#7d6e60" opacity="0.95"/><path d="M74 44 L98 34 L94 42 L76 48 Z" fill="#e5cc4e" stroke="#998422" stroke-width="1.2"/><path d="M60 78 L60 92" stroke="#2b6330" stroke-width="3"/>`;
      break;
    case "hermie":
      inner = `<path d="M60 16 C74 26 78 52 72 76 L48 76 C42 52 46 26 60 16 Z" fill="#468c4d" stroke="#245429" stroke-width="1.6"/><path d="M55 34 Q60 24 64 34" stroke="#f5d536" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M64 46 Q72 38 71 49" stroke="#f5d536" stroke-width="3.6" stroke-linecap="round" fill="none"/><circle cx="48" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/><circle cx="72" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/>`;
      break;
    case "foxtailing":
      inner = `<path d="M60 28 C74 36 78 56 72 78 L48 78 C42 56 46 36 60 28 Z" fill="#488f4f" stroke="#245429" stroke-width="1.6"/><path d="M58 34 L54 14 L62 28 L68 12 L70 34 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.4" stroke-linejoin="round"/><path d="M46 46 L36 30 L50 40 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.3"/><line x1="48" y1="8" x2="72" y2="8" stroke="#f0b429" stroke-width="2.5" stroke-linecap="round"/>`;
      break;
    case "hlvd":
      inner = `<path d="M46 88 L46 46 L72 64" stroke="#6c7d55" stroke-width="2.6" stroke-linecap="round" fill="none"/><circle cx="46" cy="36" r="6" fill="#7ca368"/><circle cx="74" cy="64" r="5" fill="#7ca368"/><rect x="66" y="18" width="38" height="22" rx="6" fill="#edf4ef" stroke="#2c6b36" stroke-width="1.5"/><text x="85" y="33" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1e592a">PCR</text>`;
      break;
    case "gnats":
      inner = `<rect x="20" y="62" width="80" height="28" rx="4" fill="#4e3d2f" stroke="#30241b" stroke-width="1.6"/><rect x="78" y="22" width="18" height="26" rx="2" fill="#f5d536" stroke="#a68c16" stroke-width="1.4"/><g fill="#1c1f22"><circle cx="38" cy="40" r="2.6"/><circle cx="56" cy="32" r="2.6"/><circle cx="48" cy="50" r="2.4"/><circle cx="86" cy="33" r="2"/></g><g stroke="#667" stroke-width="1"><line x1="34" y1="37" x2="42" y2="37"/><line x1="52" y1="29" x2="60" y2="29"/></g>`;
      break;
    default:
      inner = _leafBaseSvg("#4b9453", "#275c2e", "#2e6a36", 1.2);
  }
  return `<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${inner}</svg>`;
}
