/**
 * Pure HTML tab renderers for the KrautControl Field Guide Lovelace card:
 * Diagnostics triage + optional AI Grow Check, 2x2 Calculators, Phase/Substrate
 * Target Matrix, and Searchable Handbook / Glossary.
 */

const _VERSION_QUERY =
  typeof import.meta !== "undefined" && import.meta.url
    ? new URL(import.meta.url).search
    : "";

const [
  { esc },
  { computeCalculatorState, fmtNum },
  { renderSymptomSvg, renderZoneSilhouetteSvg },
  {
    renderDliChartSvg,
    renderNightSpikeChartSvg,
    renderPhaseProfileChartSvg,
    renderSubstrateVwcChartSvg,
    renderVpdHeatmapSvg,
  },
] = await Promise.all([
  import(`./live.js${_VERSION_QUERY}`),
  import(`./physics.js${_VERSION_QUERY}`),
  import(`./svgs.js${_VERSION_QUERY}`),
  import(`./charts.js${_VERSION_QUERY}`),
]);

export function renderAiCheckHtml(ctx, ai, t) {
  if (!ctx || !ctx.ai_task_entity || !ctx.entities?.status) return "";
  let resultHtml = "";
  if (ai.error) {
    resultHtml = `<p class="hint" style="color: var(--error-color, #d9534f); margin-top: 8px;">${esc(t.ai_error)} ${esc(ai.error)}</p>`;
  } else if (ai.result) {
    const camLabel = ai.result.camera_attached
      ? t.ai_cam_yes
      : ai.result.camera_skipped_reason === "dark_period_guard"
        ? t.ai_cam_dark
        : t.ai_cam_no;
    resultHtml = `
        <div class="ai-result-box">
          <div class="status-row" style="margin-bottom: 6px;">
            <span class="badge badge-soft">${esc(ctx.name)}</span>
            <span class="badge ${ai.result.camera_attached ? "badge-ok" : "badge-soft"}">${esc(camLabel)}</span>
          </div>
          <pre class="ai-pre">${esc(ai.result.analysis || "")}</pre>
        </div>
      `;
  }
  return `
      <div class="panel-card" style="margin-top: 12px;">
        <div class="panel-title">✨ ${esc(t.ai_title)} · ${esc(ctx.name)}</div>
        <form class="ai-input-row" id="form-ai-check">
          <input
            id="in-ai-focus"
            class="search-input"
            style="margin-bottom: 0; flex: 1;"
            type="text"
            aria-label="${esc(t.ai_focus_placeholder)}"
            placeholder="${esc(t.ai_focus_placeholder)}"
            value="${esc(ai.focus)}"
          />
          <button type="submit" class="pill active" id="btn-run-ai" ${ai.busy ? "disabled" : ""}>
            ${esc(ai.busy ? t.ai_running : t.ai_run_btn)}
          </button>
        </form>
        ${resultHtml}
      </div>
    `;
}

export function renderDiagnosticsTab({
  loc,
  zoneId,
  symptomId,
  docsUrl,
  renderDiagLive,
  aiHtml,
}) {
  const t = loc.ui;
  const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
  const zone = zones.find((z) => z.id === zoneId) || zones[0];
  if (!zone) return { html: "", zoneId, symptomId, diagLiveHtml: "" };
  const symptom =
    zone.symptoms.find((s) => s.id === symptomId) || zone.symptoms[0];
  const diagLiveHtml = renderDiagLive(symptom.id);

  const zonePills = zones
    .map(
      (z) =>
        `<button type="button" class="pill ${z.id === zone.id ? "active" : ""}" aria-pressed="${z.id === zone.id ? "true" : "false"}" data-zone="${esc(z.id)}">${esc(z.label)}</button>`,
    )
    .join("");
  const symptomPills = zone.symptoms
    .map(
      (s) =>
        `<button type="button" class="pill pill-sub ${s.id === symptom.id ? "active" : ""}" aria-pressed="${s.id === symptom.id ? "true" : "false"}" data-symptom="${esc(s.id)}">${esc(s.label)}</button>`,
    )
    .join("");
  const checkItems = symptom.check
    .map((item) => `<li>${esc(item)}</li>`)
    .join("");

  const html = `
      <div class="section-block">
        <div class="step-label">${esc(t.diag_step1)}</div>
        <div class="zone-picker-wrap">
          ${renderZoneSilhouetteSvg(zone.id)}
          <div class="pill-row" style="margin-bottom: 0; flex: 1;">${zonePills}</div>
        </div>
        <div class="step-label">${esc(t.diag_step2)}</div>
        <div class="pill-row">${symptomPills}</div>
        <div class="result-box">
          <div class="result-header">
            <div>
              <div class="eyebrow">${esc(t.diag_cause)}</div>
              <div class="result-title">${esc(symptom.cause)}</div>
            </div>
            <span class="badge badge-accent">${esc(symptom.tag)}</span>
          </div>
          <div class="diag-visual-row">
            <div class="symptom-svg-card">
              ${renderSymptomSvg(symptom.id)}
              <div class="symptom-svg-caption">${esc(t.diag_svg_caption)}</div>
            </div>
            <div style="flex: 1; min-width: 210px;">
              <p class="result-text" style="margin-top: 0;"><strong>${esc(t.diag_why)}:</strong> ${esc(symptom.why)}</p>
              <div class="result-subhead">${esc(t.diag_check)}</div>
              <div data-live-slot="diag-live">${diagLiveHtml}</div>
              <ul class="clean-list">${checkItems}</ul>
            </div>
          </div>
          <div class="result-subhead">${esc(t.diag_action)}</div>
          <p class="result-text">${esc(symptom.action)}</p>
          ${
            symptom.confused
              ? `<p class="result-text"><strong>${esc(t.diag_confused)}:</strong> ${esc(symptom.confused)}</p>`
              : ""
          }
          <div class="result-footer">
            <span class="hint">${esc(t.diag_note)}</span>
            <a class="link-btn" href="${esc(docsUrl(symptom.chapter))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
          </div>
        </div>
        ${aiHtml}
      </div>
    `;
  return { html, zoneId: zone.id, symptomId: symptom.id, diagLiveHtml };
}

export function renderCalcResetToolbarHtml({ loc, activeCtx, hasLive, calcDirty }) {
  if (!hasLive || !calcDirty) return "";
  const t = loc.ui;
  const tentSuffix = activeCtx?.name ? ` (${activeCtx.name})` : "";
  return `
      <div class="calc-toolbar">
        <button type="button" class="mini-btn" id="btn-reset-live">↺ ${esc(t.calc_reset_live || "Reset to live values")}${esc(tentSuffix)}</button>
      </div>
    `;
}

export function renderCalculatorsTab({
  loc,
  inputs,
  activeCtx,
  hasLive,
  calcDirty = false,
  live = null,
}) {
  const t = loc.ui;
  const st = computeCalculatorState(inputs, loc, activeCtx);
  const { sep, isRev, metrics: m, mix } = st;
  const tentName = activeCtx?.name || null;
  const dliChartHtml = renderDliChartSvg({
    dli: st.dli,
    targetBand: activeCtx?.targets?.dli,
    liveDli: live?.dli,
    tentName,
    sep,
    t,
  });
  const vpdChartHtml = renderVpdHeatmapSvg({
    airTemp: inputs.airTemp,
    rh: inputs.rh,
    leafOffset: inputs.leafOffset,
    sep,
    live,
    tentName,
    t,
  });
  const nightChartHtml = renderNightSpikeChartSvg({
    dayRh: inputs.rh,
    nightRh: st.nightRh,
    tentAh: st.tentAh,
    roomAh: st.roomAh,
    sep,
    t,
  });
  const liveToolbar = renderCalcResetToolbarHtml({ loc, activeCtx, hasLive, calcDirty });

  return `
      <div data-calc-toolbar>${liveToolbar}</div>
      <div class="calc-grid">
        <div class="panel-card">
          <div class="targets-bar">
            <div class="panel-title" style="margin-bottom: 0;">${esc(t.calc_dli_title)}</div>
            <div class="preset-row" style="margin-bottom: 0;">
              <button type="button" class="mini-btn ${!isRev ? "active" : ""}" aria-pressed="${!isRev ? "true" : "false"}" data-dlimode="ppfd_to_dli">${esc(t.calc_mode_ppfd)}</button>
              <button type="button" class="mini-btn ${isRev ? "active" : ""}" aria-pressed="${isRev ? "true" : "false"}" data-dlimode="dli_to_ppfd">${esc(t.calc_mode_dli)}</button>
            </div>
          </div>
          <div class="preset-row">
            <button type="button" class="mini-btn ${inputs.hours === 12 ? "active" : ""}" aria-pressed="${inputs.hours === 12 ? "true" : "false"}" data-hours="12">${esc(t.calc_preset_12)}</button>
            <button type="button" class="mini-btn ${inputs.hours === 18 ? "active" : ""}" aria-pressed="${inputs.hours === 18 ? "true" : "false"}" data-hours="18">${esc(t.calc_preset_18)}</button>
            <button type="button" class="mini-btn ${inputs.hours === 20 ? "active" : ""}" aria-pressed="${inputs.hours === 20 ? "true" : "false"}" data-hours="20">${esc(t.calc_preset_20)}</button>
          </div>
          ${
            isRev
              ? `
                <label class="slider-row" for="in-target-dli">
                  <span>${esc(t.calc_target_dli)}</span>
                  <strong id="out-target-dli">${fmtNum(inputs.targetDli, sep, 0)} mol/m²/d</strong>
                </label>
                <input id="in-target-dli" type="range" min="10" max="60" step="1" value="${inputs.targetDli}" />
              `
              : `
                <label class="slider-row" for="in-ppfd">
                  <span>${esc(t.calc_ppfd)}</span>
                  <strong id="out-ppfd">${inputs.ppfd}</strong>
                </label>
                <input id="in-ppfd" type="range" min="100" max="1400" step="10" value="${inputs.ppfd}" />
              `
          }
          <label class="slider-row" for="in-hours">
            <span>${esc(t.calc_hours)}</span>
            <strong id="out-hours">${fmtNum(inputs.hours, sep)} h</strong>
          </label>
          <input id="in-hours" type="range" min="6" max="24" step="1" value="${inputs.hours}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(isRev ? t.calc_req_ppfd : t.calc_dli_out)}</div>
              <div class="metric-value" id="out-dli">${
                isRev
                  ? `${st.effPpfd} <small>µmol/m²/s</small>`
                  : `${fmtNum(st.dli, sep, 1)} <small>mol/m²/d</small>`
              }</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_lux_est)}</div>
              <div class="metric-value" id="out-lux">${st.luxStr} <small>lx</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-dli-badge" class="badge ${st.dliState.cls}">${esc(st.dliState.text)}</span>
            ${
              st.dliTentBadge
                ? `<span id="out-dli-tent-badge" class="badge ${st.dliTentBadge.cls}">${esc(st.dliTentBadge.text)}</span>`
                : ""
            }
          </div>
          <div data-chart-slot="dli">${dliChartHtml}</div>
        </div>

        <div class="panel-card">
          <div class="panel-title">${esc(t.calc_vpd_title)}</div>
          <label class="slider-row" for="in-air-temp">
            <span>${esc(t.calc_air_temp)}</span>
            <strong id="out-air-temp">${fmtNum(inputs.airTemp, sep, 1)} °C</strong>
          </label>
          <input id="in-air-temp" type="range" min="14" max="34" step="0.5" value="${inputs.airTemp}" />
          <label class="slider-row" for="in-rh">
            <span>${esc(t.calc_rh)}</span>
            <strong id="out-rh">${inputs.rh}%</strong>
          </label>
          <input id="in-rh" type="range" min="30" max="85" step="1" value="${inputs.rh}" />
          <label class="slider-row" for="in-leaf-offset">
            <span>${esc(t.calc_leaf_offset)}</span>
            <strong id="out-leaf-offset">${inputs.leafOffset > 0 ? "+" : ""}${fmtNum(inputs.leafOffset, sep, 1)} °C</strong>
          </label>
          <input id="in-leaf-offset" type="range" min="-3" max="1" step="0.5" value="${inputs.leafOffset}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_leaf_vpd)}</div>
              <div class="metric-value" id="out-vpd">${fmtNum(m.leafVpd, sep, 2)} <small>kPa</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_leaf_temp)}</div>
              <div class="metric-value" id="out-leaf-temp">${fmtNum(m.leafTempC, sep, 1)} <small>°C</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_dew_point)}</div>
              <div class="metric-value" id="out-dp">${fmtNum(m.dewPointC, sep, 1)} <small>°C</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_dp_spread)}</div>
              <div class="metric-value" id="out-spread">${fmtNum(m.spreadC, sep, 1)} <small>°C</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-vpd-badge" class="badge ${st.vpdState.cls}">${esc(st.vpdState.text)}</span>
            <span id="out-mold-badge" class="badge ${st.moldState.cls}">${esc(st.moldState.text)}</span>
            ${
              st.vpdTentBadge
                ? `<span id="out-vpd-tent-badge" class="badge ${st.vpdTentBadge.cls}">${esc(st.vpdTentBadge.text)}</span>`
                : ""
            }
          </div>
          <div data-chart-slot="vpd">${vpdChartHtml}</div>
        </div>

        <div class="panel-card">
          <div class="panel-title">${esc(t.calc_night_title)}</div>
          <label class="slider-row" for="in-night-temp">
            <span>${esc(t.calc_night_temp)}</span>
            <strong id="out-night-temp">${fmtNum(inputs.nightTemp, sep, 1)} °C</strong>
          </label>
          <input id="in-night-temp" type="range" min="14" max="26" step="0.5" value="${inputs.nightTemp}" />
          <label class="slider-row" for="in-room-temp">
            <span>${esc(t.calc_room_temp)}</span>
            <strong id="out-room-temp">${fmtNum(inputs.roomTemp, sep, 1)} °C</strong>
          </label>
          <input id="in-room-temp" type="range" min="12" max="30" step="0.5" value="${inputs.roomTemp}" />
          <label class="slider-row" for="in-room-rh">
            <span>${esc(t.calc_room_rh)}</span>
            <strong id="out-room-rh">${inputs.roomRh}%</strong>
          </label>
          <input id="in-room-rh" type="range" min="25" max="85" step="1" value="${inputs.roomRh}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_night_rh_out)}</div>
              <div class="metric-value" id="out-night-rh">${fmtNum(st.nightRh, sep, 1)} <small>%</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_delta_ah)}</div>
              <div class="metric-value" id="out-delta-ah">${st.deltaAh >= 0 ? "+" : ""}${fmtNum(st.deltaAh, sep, 1)} <small>g/m³</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_tent_ah)}</div>
              <div class="metric-value" id="out-tent-ah">${fmtNum(st.tentAh, sep, 1)} <small>g/m³</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_room_ah)}</div>
              <div class="metric-value" id="out-room-ah">${fmtNum(st.roomAh, sep, 1)} <small>g/m³</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-night-badge" class="badge ${st.nightState.cls}">${esc(st.nightState.text)}</span>
            <span id="out-intake-badge" class="badge ${st.intakeState.cls}">${esc(st.intakeState.text)}</span>
          </div>
          <div data-chart-slot="night">${nightChartHtml}</div>
        </div>

        <div class="panel-card">
          <div class="panel-title">${esc(t.calc_ec_title)}</div>
          <label class="slider-row" for="in-ec">
            <span>${esc(t.calc_ec_in)}</span>
            <strong id="out-ec">${fmtNum(inputs.ecVal, sep, 2)} mS/cm</strong>
          </label>
          <input id="in-ec" type="range" min="0" max="3.2" step="0.05" value="${inputs.ecVal}" />
          <div class="metric-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr));">
            <div class="metric-tile">
              <div class="metric-label">PPM 500</div>
              <div class="metric-value" id="out-ppm-500">${st.ppm500}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">PPM 640</div>
              <div class="metric-value" id="out-ppm-640">${st.ppm640}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">PPM 700</div>
              <div class="metric-value" id="out-ppm-700">${st.ppm700}</div>
            </div>
          </div>
          <label class="slider-row" for="in-tap-ec">
            <span>${esc(t.calc_tap_ec)}</span>
            <strong id="out-tap-ec">${fmtNum(inputs.tapEc, sep, 2)} mS/cm</strong>
          </label>
          <input id="in-tap-ec" type="range" min="0.1" max="1.5" step="0.05" value="${inputs.tapEc}" />
          <label class="slider-row" for="in-base-ec">
            <span>${esc(t.calc_base_ec)}</span>
            <strong id="out-base-ec">${fmtNum(inputs.baseEc, sep, 2)} mS/cm</strong>
          </label>
          <input id="in-base-ec" type="range" min="0.05" max="0.8" step="0.05" value="${inputs.baseEc}" />
          <label class="slider-row" for="in-mix-l">
            <span>${esc(t.calc_volume_l)}</span>
            <strong id="out-mix-l">${inputs.mixLiters} L</strong>
          </label>
          <input id="in-mix-l" type="range" min="1" max="100" step="1" value="${inputs.mixLiters}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_tap_out)}</div>
              <div class="metric-value" id="out-tap-l">${fmtNum(mix.tapL, sep, 1)} <small>L</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_ro_out)}</div>
              <div class="metric-value" id="out-ro-l">${fmtNum(mix.roL, sep, 1)} <small>L</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-mix-badge" class="badge badge-ok">${esc(st.mixNote)}</span>
          </div>
        </div>
      </div>
    `;
}

export function renderTargetsTab({
  loc,
  lang,
  config,
  genetics,
  phaseMetric = "vpd",
  phases,
  substrates,
  live = null,
  liveEntries = null,
  allLiveZones = null,
  activePhaseOverride = null,
  targetsLiveHtml,
}) {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const activePhase = activePhaseOverride || config.active_phase || null;
  const activeSub = config.active_substrate || null;
  const activeEntries = Array.isArray(config.active_entries)
    ? config.active_entries
    : null;
  const isMultiTent = Boolean(activeEntries && activeEntries.length >= 2);
  const deviatingEntries = activeEntries
    ? activeEntries.filter(
        (e) => Array.isArray(e.deviations) && e.deviations.length > 0,
      )
    : [];
  const deviationsHtml =
    deviatingEntries.length > 0
      ? `
          <div class="deviations-box">
            <div class="panel-title" style="margin-bottom: 6px;">${esc(t.deviations_title)}</div>
            ${deviatingEntries
              .map((entry) => {
                const devItems = entry.deviations
                  .map((d) => {
                    const locDev = d.i18n?.[lang] || d.i18n?.en || {};
                    return `<li><strong>${esc(locDev.label || "")}:</strong> <code>${esc(locDev.configured || "")}</code> <span class="hint">(${esc(t.deviations_rec)} ${esc(locDev.recommended || "")} · ${esc(locDev.source || "")})</span></li>`;
                  })
                  .join("");
                return `
                  <div class="deviation-group">
                    <div class="deviation-tent">${esc(entry.name)}</div>
                    <ul class="clean-list">${devItems}</ul>
                  </div>
                `;
              })
              .join("")}
          </div>
        `
      : "";
  const isAuto = genetics === "autoflower";
  const autoHrs = Number(config.autoflower_hours_on) || 18;
  const autoOff = Math.max(0, Math.round((24 - autoHrs) * 10) / 10);
  const autoSchedule = `${fmtNum(autoHrs, sep)}/${fmtNum(autoOff, sep)}`;
  const autoBtnLabel = t.targets_genetics_auto.replace("{sched}", autoSchedule);

  let anyAkfCap = false;
  const phaseRows = phases
    .map((p) => {
      const matchedTents = activeEntries
        ? activeEntries.filter((e) => e.phase === p.phase).map((e) => e.name)
        : [];
      const isAct = activeEntries
        ? matchedTents.length > 0
        : p.phase === activePhase;
      const badgeText =
        isMultiTent && matchedTents.length > 0
          ? `${t.active_badge} · ${matchedTents.join(", ")}`
          : t.active_badge;
      const name = p.names?.[lang] || p.names?.en || p.phase;
      const light =
        p.photoperiod_h === 0
          ? "0/24"
          : isAuto
            ? autoSchedule
            : `${fmtNum(p.photoperiod_h, sep)}/${fmtNum(24 - p.photoperiod_h, sep)}`;
      const temp = `${fmtNum(p.day_temp_c[0], sep)}–${fmtNum(p.day_temp_c[1], sep)}° / ${fmtNum(p.night_temp_c[0], sep)}–${fmtNum(p.night_temp_c[1], sep)}°`;
      if (p.akf_rh_cap_active) anyAkfCap = true;
      const rh = `${fmtNum(p.target_rh_pct[0], sep)}–${fmtNum(p.target_rh_pct[1], sep)}%${p.akf_rh_cap_active ? "*" : ""}`;
      const vpd = p.leaf_vpd_kpa
        ? `${fmtNum(p.leaf_vpd_kpa[0], sep, 2)}–${fmtNum(p.leaf_vpd_kpa[1], sep, 2)}`
        : "—";
      const dli = p.dli_mol_m2_d
        ? `${fmtNum(p.dli_mol_m2_d[0], sep)}–${fmtNum(p.dli_mol_m2_d[1], sep)}`
        : "—";
      const ppfdPair = isAuto
        ? p.ppfd_auto || p.ppfd_18h
        : p.ppfd_12h || p.ppfd_18h;
      const ppfd = ppfdPair ? `${ppfdPair[0]}–${ppfdPair[1]}` : "—";
      return `
          <tr class="${isAct ? "row-active" : ""}">
            <td><strong>${esc(name)}</strong>${isAct ? ` <span class="badge badge-ok">${esc(badgeText)}</span>` : ""}</td>
            <td><code>${esc(light)}</code></td>
            <td>${esc(temp)}</td>
            <td>${esc(rh)}</td>
            <td>${esc(vpd)}</td>
            <td>${esc(dli)}</td>
            <td>${esc(ppfd)}</td>
          </tr>
        `;
    })
    .join("");

  const subRows = substrates
    .map((s) => {
      const matchedTents = activeEntries
        ? activeEntries
            .filter(
              (e) =>
                Array.isArray(e.substrates) &&
                e.substrates.includes(s.substrate),
            )
            .map((e) => e.name)
        : [];
      const isAct = activeEntries
        ? matchedTents.length > 0
        : s.substrate === activeSub;
      const badgeText =
        isMultiTent && matchedTents.length > 0
          ? `${t.active_badge} · ${matchedTents.join(", ")}`
          : t.active_badge;
      const name = s.names?.[lang] || s.names?.en || s.substrate;
      const sLoc = s.i18n?.[lang] || s.i18n?.en || {};
      const ecVeg = sLoc.ec_veg || "";
      const ecFlw = sLoc.ec_flower || "";
      const ec = ecVeg === ecFlw ? ecVeg : `${ecVeg} / ${ecFlw}`;
      return `
          <tr class="${isAct ? "row-active" : ""}">
            <td><strong>${esc(name)}</strong>${isAct ? ` <span class="badge badge-ok">${esc(badgeText)}</span>` : ""}</td>
            <td>${fmtNum(s.veg_vwc_pct[0], sep)}–${fmtNum(s.veg_vwc_pct[1], sep)}% / ${fmtNum(s.flower_vwc_pct[0], sep)}–${fmtNum(s.flower_vwc_pct[1], sep)}%</td>
            <td>${s.pulse_seconds}s / ${s.soak_minutes}m</td>
            <td><code>${esc(sLoc.ph_range || "")}</code></td>
            <td><code>${esc(ec)}</code></td>
          </tr>
        `;
    })
    .join("");

  const akfNoteHtml = anyAkfCap
    ? `<div class="hint" style="margin-top: 6px;">${esc(t.targets_akf_note)}</div>`
    : "";

  const metricPills = [
    { key: "vpd", label: t.chart_metric_vpd || "Leaf VPD" },
    { key: "temp", label: t.chart_metric_temp || "Temp °C" },
    { key: "rh", label: t.chart_metric_rh || "RH %" },
    { key: "dli", label: t.chart_metric_dli || "DLI" },
  ]
    .map(
      (m) =>
        `<button type="button" class="mini-btn ${phaseMetric === m.key ? "active" : ""}" aria-pressed="${phaseMetric === m.key ? "true" : "false"}" data-chart-metric="${m.key}">${esc(m.label)}</button>`,
    )
    .join("");

  const phaseChartHtml = renderPhaseProfileChartSvg({
    phases,
    metric: phaseMetric,
    lang,
    sep,
    activePhase,
    activeEntries,
    live,
    liveEntries,
    t,
  });

  const substrateChartHtml = renderSubstrateVwcChartSvg({
    substrates,
    lang,
    sep,
    activeSub,
    activeEntries,
    liveZones: allLiveZones ?? live?.zones,
    t,
  });

  return `
      <div class="section-block">
        <div data-live-slot="targets-bar">${targetsLiveHtml}</div>
        ${deviationsHtml}
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${esc(t.chart_phase_title || t.targets_phases)}</div>
          <div class="preset-row" style="margin-bottom: 0;">${metricPills}</div>
        </div>
        <div data-chart-slot="phase-profile">${phaseChartHtml}</div>

        <div class="targets-bar" style="margin-top: 14px;">
          <div class="panel-title">${esc(t.targets_phases)}</div>
          <div class="preset-row">
            <button type="button" class="mini-btn ${!isAuto ? "active" : ""}" aria-pressed="${!isAuto ? "true" : "false"}" data-genetics="photoperiod">${esc(t.targets_genetics_photo)}</button>
            <button type="button" class="mini-btn ${isAuto ? "active" : ""}" aria-pressed="${isAuto ? "true" : "false"}" data-genetics="autoflower">${esc(autoBtnLabel)}</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${esc(t.col_phase)}</th>
                <th>${esc(t.col_light)}</th>
                <th>${esc(t.col_temp)}</th>
                <th>${esc(t.col_rh)}</th>
                <th>${esc(t.col_vpd)}</th>
                <th>${esc(t.col_dli)}</th>
                <th>${esc(t.col_ppfd)}</th>
              </tr>
            </thead>
            <tbody>${phaseRows}</tbody>
          </table>
        </div>
        ${akfNoteHtml}

        <div class="panel-title" style="margin-top: 16px;">${esc(t.targets_substrates)}</div>
        <div data-chart-slot="substrate-vwc">${substrateChartHtml}</div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${esc(t.col_sub)}</th>
                <th>${esc(t.col_vwc)}</th>
                <th>${esc(t.col_pulse)}</th>
                <th>${esc(t.col_ph)}</th>
                <th>${esc(t.col_ec)}</th>
              </tr>
            </thead>
            <tbody>${subRows}</tbody>
          </table>
        </div>

        <div class="checklist-box">
          <div class="panel-title" style="margin-bottom: 4px;">${esc(t.drying_checklist_title)}</div>
          <div class="hint" style="margin-bottom: 6px;">${esc(t.drying_checklist_note)}</div>
          <ul class="clean-list">
            ${t.drying_checklist_items.map((item) => `<li>${esc(item)}</li>`).join("")}
          </ul>
        </div>
      </div>
    `;
}

export function countHandbookMatches({ loc, handbookMode, search }) {
  const q = search.trim().toLowerCase();
  if (handbookMode === "glossary") {
    const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
    const matched = q
      ? glossary.filter((item) =>
          [item.term, item.def, item.cat].join(" ").toLowerCase().includes(q),
        )
      : glossary;
    return { matched: matched.length, total: glossary.length };
  }
  const chapters = Array.isArray(loc.chapters) ? loc.chapters : [];
  const matched = q
    ? chapters.filter((ch) =>
        [ch.num, ch.title, ch.keywords, ...(ch.points || [])]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : chapters;
  return { matched: matched.length, total: chapters.length };
}

export function renderHandbookItemsHtml({ loc, handbookMode, search, docsUrl }) {
  const t = loc.ui;
  const q = search.trim().toLowerCase();
  if (handbookMode === "glossary") {
    const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
    const matchedTerms = glossary.filter((item) => {
      if (!q) return true;
      return [item.term, item.def, item.cat].join(" ").toLowerCase().includes(q);
    });
    return matchedTerms.length > 0
      ? matchedTerms
          .map(
            (item) => `
                <div class="chapter-card">
                  <div class="chapter-head">
                    <strong>${esc(item.term)}</strong>
                    <span class="badge badge-soft">${esc(item.cat)}</span>
                  </div>
                  <p class="hint" style="margin: 4px 0 6px;">${esc(item.def)}</p>
                  <a class="link-btn" href="${esc(docsUrl(item.file))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
                </div>
              `,
          )
          .join("")
      : `<p class="hint">${esc(t.no_glossary_matches)}</p>`;
  }

  const chapters = Array.isArray(loc.chapters) ? loc.chapters : [];
  const matched = chapters.filter((ch) => {
    if (!q) return true;
    return [ch.num, ch.title, ch.keywords, ...(ch.points || [])]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  return matched.length > 0
    ? matched
        .map((ch) => {
          const points = (ch.points || [])
            .map((pt) => `<li>${esc(pt)}</li>`)
            .join("");
          return `
              <div class="chapter-card">
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${esc(ch.num)}</span>
                    <strong>${esc(ch.title)}</strong>
                  </span>
                </div>
                <ul class="clean-list">${points}</ul>
                <a class="link-btn" href="${esc(docsUrl(ch.file))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
              </div>
            `;
        })
        .join("")
    : `<p class="hint">${esc(t.no_matches)}</p>`;
}

export function renderChaptersTab({ loc, handbookMode, search, docsUrl }) {
  const t = loc.ui;
  const isGlossary = handbookMode === "glossary";
  const placeholder = isGlossary
    ? t.glossary_search_placeholder
    : t.search_placeholder;
  const glossFile = loc.glossary_file || "glossary.md";
  const counts = countHandbookMatches({ loc, handbookMode, search });

  return `
      <div class="section-block">
        <div class="pill-row" style="margin-bottom: 10px;">
          <button type="button" class="pill ${!isGlossary ? "active" : ""}" aria-pressed="${!isGlossary ? "true" : "false"}" data-hbmode="chapters">${esc(t.hb_chapters)}</button>
          <button type="button" class="pill ${isGlossary ? "active" : ""}" aria-pressed="${isGlossary ? "true" : "false"}" data-hbmode="glossary">${esc(t.hb_glossary)}</button>
        </div>
        <div class="search-bar-row">
          <input
            id="in-search"
            class="search-input"
            type="search"
            aria-label="${esc(placeholder)}"
            placeholder="${esc(placeholder)}"
            value="${esc(search)}"
          />
          <span class="search-count" data-search-count aria-live="polite">${counts.matched} / ${counts.total}</span>
        </div>
        <div class="chapter-grid" data-search-results>${renderHandbookItemsHtml({ loc, handbookMode, search, docsUrl })}</div>
        ${
          isGlossary
            ? `<p class="hint" style="margin-top: 10px;"><a class="link-btn" href="${esc(docsUrl(glossFile))}" target="_blank" rel="noopener noreferrer">${esc(t.open_glossary)} ↗</a></p>`
            : ""
        }
      </div>
    `;
}

function _setupTierBadgeClass(tier) {
  if (tier === "variable") return "badge-ok";
  if (tier === "stepped" || tier === "on_off") return "badge-info";
  if (tier === "passive") return "badge-accent";
  return "badge-soft";
}

function _setupPriorityBadgeClass(priority) {
  if (priority === "P0") return "badge-danger";
  if (priority === "P1") return "badge-warn";
  if (priority === "P2") return "badge-info";
  return "badge-soft";
}

function _setupImportanceClass(importance) {
  if (importance === "core") return "imp-core";
  if (importance === "high") return "imp-high";
  if (importance === "situational") return "imp-situational";
  if (importance === "not_needed") return "imp-not-needed";
  return "imp-optional";
}

function _setupStageBadgeClass(stage) {
  if (stage === "full") return "badge-ok";
  if (stage === "precision") return "badge-info";
  if (stage === "starter") return "badge-accent";
  return "badge-soft";
}

export function renderSetupTab({
  loc,
  lang,
  reports,
  recipesUrl,
  docsUrl,
  reportStateByEntity = {},
}) {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const list = Array.isArray(reports) ? reports : [];
  const multi = list.length > 1;
  const ch00File =
    (Array.isArray(loc.chapters) && loc.chapters[0]?.file) ||
    "00-planning-and-setup-basics.md";

  const tierLabels = t.setup_tiers || {};
  const tierLegendItems = [
    { code: "T0", tier: "none", label: tierLabels.none || "Not configured" },
    { code: "T1", tier: "passive", label: tierLabels.passive || "Monitor only" },
    { code: "T2", tier: "on_off", label: tierLabels.on_off || "On / Off" },
    { code: "T3", tier: "stepped", label: tierLabels.stepped || "Stepped" },
    { code: "T4", tier: "variable", label: tierLabels.variable || "Variable / Loop" },
  ];
  const legendHtml = `
    <div class="tier-legend" aria-label="${esc(t.setup_legend_title || "Control tiers")}">
      <span class="tier-legend-title">${esc(t.setup_legend_title || "Control tiers:")}</span>
      ${tierLegendItems
        .map(
          (item) =>
            `<span class="tier-legend-item"><span class="badge ${_setupTierBadgeClass(item.tier)}">${esc(item.code)}</span> ${esc(item.label)}</span>`,
        )
        .join("")}
    </div>
  `;

  const blocks = list
    .map((rep, repIdx) => {
      const i18nData = rep.i18n?.[lang] || rep.i18n?.en || rep;
      const caps = Array.isArray(i18nData.capabilities)
        ? i18nData.capabilities
        : [];
      const recs = Array.isArray(i18nData.recommendations)
        ? i18nData.recommendations
        : [];
      const obsStr = fmtNum(Number(rep.observed_hours || 0), sep, 1);
      const obsIntStr = fmtNum(Number(rep.observed_hours || 0), sep, 0);
      const warmStr = fmtNum(Number(rep.warmup_hours || 72), sep, 0);

      let statusBadge = "";
      if (recs.length > 0) {
        statusBadge = `<span class="badge badge-warn">${esc(t.setup_status_recs.replace("{count}", String(recs.length)))}</span>`;
      } else if (!rep.warmup_complete) {
        statusBadge = `<span class="badge badge-soft">${esc(t.setup_status_warmup.replace("{observed}", obsStr).replace("{warmup}", warmStr))}</span>`;
      } else {
        statusBadge = `<span class="badge badge-ok">${esc(t.setup_status_ok)}</span>`;
      }

      const stageBadge = i18nData.setup_stage_label
        ? `<span class="badge ${_setupStageBadgeClass(rep.setup_stage)}">${esc(i18nData.setup_stage_label)}</span>`
        : "";

      const headingText = multi ? rep.growbox : t.setup_title;

      const rows = caps
        .map((c) => {
          const isConfigured = c.tier && c.tier !== "none";
          const isNotNeeded = c.importance === "not_needed" && !isConfigured;
          const tierPrefix = c.tier_code ? `${c.tier_code} · ` : "";
          const tierBadge = isNotNeeded
            ? `<span class="badge badge-soft">${esc(c.importance_label || "—")}</span>`
            : `<span class="badge ${_setupTierBadgeClass(c.tier)}">${esc(`${tierPrefix}${c.tier_label || c.tier || ""}`)}</span>`;

          let rowStatusHtml = "";
          if (c.advisor_status === "bottleneck" && c.recommendation_code) {
            const targetId = `rec-${repIdx}-${c.recommendation_code}`;
            rowStatusHtml = `<button type="button" class="setup-rec-link" data-scroll-rec="${esc(targetId)}">${esc(t.setup_row_see_rec || "See recommendation ↓")}</button>`;
          } else if (c.advisor_status === "room_ok" && c.advisor_status_label) {
            rowStatusHtml = `<span class="setup-row-status setup-row-ok">${esc(c.advisor_status_label)}</span>`;
          } else if (c.advisor_status === "not_needed" && c.advisor_status_label) {
            rowStatusHtml = `<span class="hint">${esc(c.advisor_status_label)}</span>`;
          }

          const detailBase = c.detail ? esc(c.detail) : "";
          const detailCell =
            detailBase || rowStatusHtml
              ? `${detailBase}${rowStatusHtml}`
              : '<span class="hint">—</span>';

          const impCell = c.importance_label
            ? `<td class="setup-imp-cell ${_setupImportanceClass(c.importance)}">${esc(c.importance_label)}</td>`
            : '<td class="setup-imp-cell imp-optional">—</td>';

          return `
            <tr class="${isConfigured ? "" : "setup-row-muted"}">
              ${impCell}
              <td><strong>${esc(c.label || c.subsystem || "")}</strong></td>
              <td>${tierBadge}</td>
              <td class="setup-detail-cell">${detailCell}</td>
            </tr>
          `;
        })
        .join("");

      const recsHtml =
        recs.length > 0
          ? `
            <div class="panel-card" style="margin-top: 12px;">
              <div class="panel-title">${esc(t.setup_rec_heading)}</div>
              <ul class="setup-rec-list">
                ${recs
                  .map(
                    (r) => `
                      <li class="setup-rec-item" id="rec-${repIdx}-${esc(r.code || "")}">
                        <span class="badge ${_setupPriorityBadgeClass(r.priority)}">${esc(r.priority || "")}</span>
                        <div>
                          <strong>${esc(r.title || "")}:</strong>
                          <span>${esc(r.reason || "")}</span>
                        </div>
                      </li>
                    `,
                  )
                  .join("")}
              </ul>
            </div>
          `
          : "";

      let noteHtml = "";
      if (!rep.warmup_complete) {
        const msg = t.setup_warmup_note
          .replace("{observed}", obsStr)
          .replaceAll("{warmup}", warmStr);
        noteHtml = `<div class="checklist-box"><span class="hint">${esc(msg)}</span></div>`;
      } else if (recs.length === 0) {
        const msg = t.setup_all_good.replace("{observed}", obsIntStr);
        noteHtml = `<div class="checklist-box"><span class="badge badge-ok">${esc(msg)}</span></div>`;
      }

      let downloadHtml = "";
      if (rep.status_entity_id) {
        const dlState = reportStateByEntity[rep.status_entity_id] || {
          scope: "current",
          busy: false,
          statusText: "",
          statusKind: "",
        };
        const dis = dlState.busy ? "disabled" : "";
        downloadHtml = `
          <div class="setup-download-bar">
            <div class="panel-title" style="margin-bottom: 8px;">⬇ ${esc(t.setup_report_title || "Download grow report")}</div>
            <div class="setup-download-controls">
              <select class="setup-download-select" data-setup-report-scope="${esc(rep.status_entity_id)}" aria-label="${esc(t.setup_report_scope_label || "Run scope")}" ${dis}>
                <option value="current" ${dlState.scope === "current" ? "selected" : ""}>${esc(t.setup_report_scope_current || "Current run (interim)")}</option>
                <option value="latest" ${dlState.scope === "latest" ? "selected" : ""}>${esc(t.setup_report_scope_latest || "Latest finished")}</option>
                <option value="all" ${dlState.scope === "all" ? "selected" : ""}>${esc(t.setup_report_scope_all || "All runs")}</option>
              </select>
              <button type="button" class="mini-btn" data-setup-report-format="markdown" data-setup-report-entity="${esc(rep.status_entity_id)}" data-setup-report-name="${esc(rep.growbox)}" ${dis}>⬇ Markdown</button>
              <button type="button" class="mini-btn" data-setup-report-format="json" data-setup-report-entity="${esc(rep.status_entity_id)}" data-setup-report-name="${esc(rep.growbox)}" ${dis}>⬇ JSON</button>
              <button type="button" class="mini-btn" data-setup-report-format="csv" data-setup-report-entity="${esc(rep.status_entity_id)}" data-setup-report-name="${esc(rep.growbox)}" ${dis}>⬇ CSV</button>
            </div>
            ${dlState.statusText ? `<div class="setup-download-status ${esc(dlState.statusKind)}" role="status">${esc(dlState.statusText)}</div>` : ""}
          </div>
        `;
      }

      return `
        <div class="setup-report">
          <div class="targets-bar">
            <div class="panel-title" style="margin-bottom: 0;">${esc(headingText)}</div>
            <div class="setup-header-badges">${stageBadge}${statusBadge}</div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>${esc(t.setup_col_importance || "Importance")}</th>
                  <th>${esc(t.setup_col_subsystem)}</th>
                  <th>${esc(t.setup_col_tier)}</th>
                  <th>${esc(t.setup_col_details)}</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
          ${recsHtml}
          ${noteHtml}
          ${downloadHtml}
        </div>
      `;
    })
    .join("");

  return `
    <div class="section-block">
      ${multi ? `<div class="panel-title">${esc(t.setup_title)}</div>` : ""}
      ${legendHtml}
      ${blocks}
      <div class="result-footer">
        <a class="link-btn" href="${esc(recipesUrl)}" target="_blank" rel="noopener noreferrer">${esc(t.setup_recipes_link)} ↗</a>
        <a class="link-btn" href="${esc(docsUrl(ch00File))}" target="_blank" rel="noopener noreferrer">${esc(t.setup_ch00_link)} ↗</a>
      </div>
    </div>
  `;
}

