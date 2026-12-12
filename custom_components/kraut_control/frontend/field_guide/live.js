/**
 * HTML escaping and live Home Assistant tent telemetry chip renderers for the
 * KrautControl Field Guide card.
 */

const _VERSION_QUERY =
  typeof import.meta !== "undefined" && import.meta.url
    ? new URL(import.meta.url).search
    : "";

const [{ SYMPTOM_LIVE_GROUPS }, { bandClass, fmtNum }] = await Promise.all([
  import(`./fallbacks.js${_VERSION_QUERY}`),
  import(`./physics.js${_VERSION_QUERY}`),
]);

export function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderLiveChip(label, valStr, targetStr, cls) {
  return `
      <div class="live-chip">
        <div class="live-chip-head">
          <span>${esc(label)}</span>
          <span class="badge ${cls}">${esc(valStr)}</span>
        </div>
        ${targetStr ? `<div class="hint">${esc(targetStr)}</div>` : ""}
      </div>
    `;
}

function dliLiveBadgeClass(val, band) {
  if (!Array.isArray(band) || band.length < 2 || !Number.isFinite(val)) {
    return "badge-soft";
  }
  if (val > band[1] + 5) return "badge-danger";
  if (val > band[1]) return "badge-warn";
  if (val >= band[0]) return "badge-ok";
  // DLI accumulates over the light period; values below end-of-day target are normal progress.
  return "badge-soft";
}

export function renderTargetsLiveHtml(ctx, live, t, sep) {
  if (!ctx || !live) return "";
  const tgt = ctx.targets || {};
  const tempBand =
    live.isLightsOn === false && tgt.night_temp_c
      ? tgt.night_temp_c
      : tgt.day_temp_c;
  const chips = [];
  if (live.temp !== null) {
    const tStr = tempBand
      ? `${t.live_target_prefix}: ${fmtNum(tempBand[0], sep, 1)}–${fmtNum(tempBand[1], sep, 1)} °C`
      : "";
    chips.push(
      renderLiveChip(
        t.calc_air_temp.replace(" (°C)", ""),
        `${fmtNum(live.temp, sep, 1)} °C`,
        tStr,
        bandClass(live.temp, tempBand, 1.5),
      ),
    );
  }
  if (live.rh !== null) {
    const band = tgt.rh_pct;
    const cls =
      Number.isFinite(tgt.max_rh_pct) && live.rh > tgt.max_rh_pct
        ? "badge-danger"
        : bandClass(live.rh, band, 5);
    const tStr = band
      ? `${t.live_target_prefix}: ${fmtNum(band[0], sep, 0)}–${fmtNum(band[1], sep, 0)}%`
      : "";
    chips.push(
      renderLiveChip(t.col_rh, `${fmtNum(live.rh, sep, 0)}%`, tStr, cls),
    );
  }
  if (live.vpd !== null) {
    const band = tgt.vpd_kpa;
    const tStr = band
      ? `${t.live_target_prefix}: ${fmtNum(band[0], sep, 2)}–${fmtNum(band[1], sep, 2)} kPa`
      : "";
    chips.push(
      renderLiveChip(
        t.col_vpd,
        `${fmtNum(live.vpd, sep, 2)} kPa`,
        tStr,
        bandClass(live.vpd, band, 0.2),
      ),
    );
  }
  if (live.dpSpread !== null) {
    const minSp = tgt.dp_spread_c ?? 2.5;
    const cls =
      live.dpSpread >= minSp
        ? "badge-ok"
        : live.dpSpread >= minSp - 0.8
          ? "badge-warn"
          : "badge-danger";
    chips.push(
      renderLiveChip(
        t.calc_dp_spread,
        `${fmtNum(live.dpSpread, sep, 1)} °C`,
        `${t.live_target_prefix}: ≥ ${fmtNum(minSp, sep, 1)} °C`,
        cls,
      ),
    );
  }
  if (live.dli !== null) {
    const band = tgt.dli;
    const tStr = band
      ? `${t.live_target_prefix}: ${fmtNum(band[0], sep, 0)}–${fmtNum(band[1], sep, 0)}`
      : "";
    chips.push(
      renderLiveChip(
        t.col_dli,
        `${fmtNum(live.dli, sep, 1)} mol/m²/d`,
        tStr,
        dliLiveBadgeClass(live.dli, band),
      ),
    );
  }
  if (live.ppfd !== null) {
    const band = tgt.ppfd;
    const tStr = band ? `${t.live_target_prefix}: ${band[0]}–${band[1]}` : "";
    chips.push(
      renderLiveChip(
        t.col_ppfd,
        `${Math.round(live.ppfd)} µmol`,
        tStr,
        bandClass(live.ppfd, band, 100),
      ),
    );
  }

  const subChips = [];
  for (const z of live.zones) {
    if (z.vwc !== null) {
      subChips.push(
        renderLiveChip(
          `${z.name} · VWC`,
          `${fmtNum(z.vwc, sep, 1)}%`,
          "",
          "badge-soft",
        ),
      );
    }
    if (z.ph !== null) {
      const phBand = z.substrate === "coco_rockwool" ? [5.6, 6.2] : [6.0, 6.8];
      subChips.push(
        renderLiveChip(
          `${z.name} · pH`,
          fmtNum(z.ph, sep, 2),
          `${t.live_target_prefix}: ${fmtNum(phBand[0], sep, 1)}–${fmtNum(phBand[1], sep, 1)}`,
          bandClass(z.ph, phBand, 0.3),
        ),
      );
    }
    if (z.ec !== null) {
      subChips.push(
        renderLiveChip(
          `${z.name} · EC`,
          `${fmtNum(z.ec, sep, 2)} mS/cm`,
          "",
          "badge-soft",
        ),
      );
    }
    if (z.waterTemp !== null) {
      subChips.push(
        renderLiveChip(
          `${z.name} · H₂O`,
          `${fmtNum(z.waterTemp, sep, 1)} °C`,
          `${t.live_target_prefix}: 18–22 °C`,
          bandClass(z.waterTemp, [18, 22], 2),
        ),
      );
    }
  }

  const postChips = [];
  if (ctx.phase === "drying" && live.dryingEq !== null) {
    postChips.push(
      renderLiveChip(
        "60/60",
        live.dryingEq ? t.live_eq_ready : t.live_eq_pending,
        "",
        live.dryingEq ? "badge-ok" : "badge-soft",
      ),
    );
  }
  for (const j of live.jars) {
    if (j.rh !== null) {
      const cls =
        j.rh >= j.burpThreshold
          ? "badge-danger"
          : bandClass(j.rh, [58, 62], 2);
      const note = j.rh >= j.burpThreshold ? t.live_burp_due : t.live_jar_ok;
      postChips.push(
        renderLiveChip(j.name, `${fmtNum(j.rh, sep, 1)}%`, note, cls),
      );
    }
  }

  if (!chips.length && !subChips.length && !postChips.length) return "";
  return `
      <div class="live-box">
        <div class="panel-title" style="margin-bottom: 8px;">⚡ ${esc(t.live_now_title.replace("{tent}", ctx.name))}</div>
        ${chips.length ? `<div class="live-grid">${chips.join("")}</div>` : ""}
        ${subChips.length ? `<div class="hint" style="margin: 8px 0 4px; font-weight: 600;">${esc(t.live_substrate_title)}</div><div class="live-grid">${subChips.join("")}</div>` : ""}
        ${postChips.length ? `<div class="hint" style="margin: 8px 0 4px; font-weight: 600;">${esc(t.live_postharvest_title)}</div><div class="live-grid">${postChips.join("")}</div>` : ""}
      </div>
    `;
}

export function renderDiagLiveHtml(ctx, live, symptomId, t, sep) {
  if (!ctx || !live) return "";
  const grp = SYMPTOM_LIVE_GROUPS[symptomId] || "light_heat";
  const tgt = ctx.targets || {};
  const tempBand =
    live.isLightsOn === false && tgt.night_temp_c
      ? tgt.night_temp_c
      : tgt.day_temp_c;
  const chips = [];

  if (grp === "light_heat") {
    if (live.temp !== null) {
      chips.push(
        renderLiveChip(
          t.calc_air_temp.replace(" (°C)", ""),
          `${fmtNum(live.temp, sep, 1)} °C`,
          "",
          bandClass(live.temp, tempBand, 1.5),
        ),
      );
    }
    if (live.vpd !== null) {
      chips.push(
        renderLiveChip(
          t.col_vpd,
          `${fmtNum(live.vpd, sep, 2)} kPa`,
          "",
          bandClass(live.vpd, tgt.vpd_kpa, 0.2),
        ),
      );
    }
    if (live.ppfd !== null) {
      chips.push(
        renderLiveChip(
          t.col_ppfd,
          `${Math.round(live.ppfd)} µmol`,
          "",
          bandClass(live.ppfd, tgt.ppfd, 100),
        ),
      );
    } else if (live.dli !== null) {
      chips.push(
        renderLiveChip(
          t.col_dli,
          `${fmtNum(live.dli, sep, 1)} mol/m²/d`,
          "",
          bandClass(live.dli, tgt.dli, 5),
        ),
      );
    }
  } else if (grp === "nutrients_vpd") {
    if (live.vpd !== null) {
      chips.push(
        renderLiveChip(
          t.col_vpd,
          `${fmtNum(live.vpd, sep, 2)} kPa`,
          "",
          bandClass(live.vpd, tgt.vpd_kpa, 0.2),
        ),
      );
    }
    for (const z of live.zones) {
      if (z.ph !== null) {
        const phBand = z.substrate === "coco_rockwool" ? [5.6, 6.2] : [6.0, 6.8];
        chips.push(
          renderLiveChip(
            `${z.name} · pH`,
            fmtNum(z.ph, sep, 2),
            "",
            bandClass(z.ph, phBand, 0.3),
          ),
        );
      }
      if (z.ec !== null) {
        chips.push(
          renderLiveChip(
            `${z.name} · EC`,
            `${fmtNum(z.ec, sep, 2)} mS/cm`,
            "",
            "badge-soft",
          ),
        );
      }
    }
  } else if (grp === "mold") {
    if (live.rh !== null) {
      const cls =
        Number.isFinite(tgt.max_rh_pct) && live.rh > tgt.max_rh_pct
          ? "badge-danger"
          : bandClass(live.rh, tgt.rh_pct, 5);
      chips.push(
        renderLiveChip(t.col_rh, `${fmtNum(live.rh, sep, 0)}%`, "", cls),
      );
    }
    if (live.dpSpread !== null) {
      const minSp = tgt.dp_spread_c ?? 2.5;
      chips.push(
        renderLiveChip(
          t.calc_dp_spread,
          `${fmtNum(live.dpSpread, sep, 1)} °C`,
          "",
          live.dpSpread >= minSp ? "badge-ok" : "badge-danger",
        ),
      );
    }
    if (live.condRisk !== null) {
      chips.push(
        renderLiveChip(
          "Dew / Mold",
          live.condRisk ? t.condensation_on : t.condensation_off,
          "",
          live.condRisk ? "badge-danger" : "badge-ok",
        ),
      );
    }
  } else if (grp === "roots") {
    for (const z of live.zones) {
      if (z.vwc !== null) {
        chips.push(
          renderLiveChip(
            `${z.name} · VWC`,
            `${fmtNum(z.vwc, sep, 1)}%`,
            "",
            "badge-soft",
          ),
        );
      }
      if (z.waterTemp !== null) {
        chips.push(
          renderLiveChip(
            `${z.name} · H₂O`,
            `${fmtNum(z.waterTemp, sep, 1)} °C`,
            "",
            bandClass(z.waterTemp, [18, 22], 2),
          ),
        );
      }
    }
    if (!chips.length && live.temp !== null) {
      chips.push(
        renderLiveChip(
          t.calc_air_temp.replace(" (°C)", ""),
          `${fmtNum(live.temp, sep, 1)} °C`,
          "",
          bandClass(live.temp, tempBand, 1.5),
        ),
      );
    }
  } else if (grp === "pests") {
    if (live.temp !== null) {
      chips.push(
        renderLiveChip(
          t.calc_air_temp.replace(" (°C)", ""),
          `${fmtNum(live.temp, sep, 1)} °C`,
          "",
          bandClass(live.temp, tempBand, 1.5),
        ),
      );
    }
    if (live.rh !== null) {
      chips.push(
        renderLiveChip(
          t.col_rh,
          `${fmtNum(live.rh, sep, 0)}%`,
          "",
          bandClass(live.rh, tgt.rh_pct, 5),
        ),
      );
    }
  }

  if (!chips.length) return "";
  return `
      <div class="live-diag-box">
        <div class="hint" style="font-weight: 600; margin-bottom: 6px;">⚡ ${esc(t.live_diag_title.replace("{tent}", ctx.name))}</div>
        <div class="live-grid">${chips.join("")}</div>
      </div>
    `;
}
