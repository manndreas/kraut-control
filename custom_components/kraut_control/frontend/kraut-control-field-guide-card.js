/**
 * KrautControl Interactive Field Guide Lovelace Card (`custom:kraut-control-field-guide-card`).
 *
 * Zero-build, zero-dependency localized custom card providing:
 * 1. Interactive Leaf-Symptom & Pest Triage (27 schematic-illustrated cases + optional read-only AI check)
 * 2. Four Live Calculators (PPFD <-> DLI, Leaf VPD / Dew-Point, Night-Spike / g/m3, EC / PPM / RO Mix)
 * 3. Phase & Substrate Target Matrix with live Actual-vs.-Target tent comparisons
 * 4. Searchable 11-Chapter Handbook & 54-Term Glossary
 */

const DEFAULT_DOCS_BASE =
  "https://github.com/manndreas/kraut-control/blob/main/docs/guide";
const DEFAULT_LOCALE_BASE = "/kraut_control_static/field_guide_locale";
const _VERSION_QUERY =
  typeof import.meta !== "undefined" && import.meta.url
    ? new URL(import.meta.url).search
    : "";

const [
  { FALLBACK_PHASES, FALLBACK_SUBSTRATES, SYMPTOM_LIVE_GROUPS },
  { bandClass, computeCalculatorState, fmtNum },
  { renderSymptomSvg, renderZoneSilhouetteSvg },
  { FIELD_GUIDE_STYLES },
] = await Promise.all([
  import(`./field_guide/fallbacks.js${_VERSION_QUERY}`),
  import(`./field_guide/physics.js${_VERSION_QUERY}`),
  import(`./field_guide/svgs.js${_VERSION_QUERY}`),
  import(`./field_guide/styles.js${_VERSION_QUERY}`),
]);

const _LOCALE_CACHE = new Map();
const _LOCALE_INFLIGHT = new Map();

const _CALC_SLIDER_STATE_KEYS = {
  "in-ppfd": "_ppfd",
  "in-target-dli": "_targetDli",
  "in-hours": "_hours",
  "in-air-temp": "_airTemp",
  "in-rh": "_rh",
  "in-leaf-offset": "_leafOffset",
  "in-night-temp": "_nightTemp",
  "in-room-temp": "_roomTemp",
  "in-room-rh": "_roomRh",
  "in-ec": "_ecVal",
  "in-tap-ec": "_tapEc",
  "in-base-ec": "_baseEc",
  "in-mix-l": "_mixLiters",
};

function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

class KrautControlFieldGuideCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._lang = "en";
    this._loadedLang = null;
    this._localeError = null;
    this._langManual = false;
    this._geneticsManual = false;
    this._tab = "diagnostics";
    this._handbookMode = "chapters";
    this._selectedTentIdx = 0;
    this._zoneId = "lower";
    this._symptomId = "n_def";
    this._genetics = "photoperiod";
    this._search = "";
    this._ppfd = 750;
    this._dliMode = "ppfd_to_dli";
    this._targetDli = 35;
    this._hours = 12;
    this._airTemp = 24.5;
    this._rh = 52;
    this._leafOffset = -1.5;
    this._nightTemp = 19.0;
    this._roomTemp = 21.0;
    this._roomRh = 48;
    this._ecVal = 1.4;
    this._tapEc = 0.75;
    this._baseEc = 0.35;
    this._mixLiters = 10;
    this._aiStateByTent = {};
    this._appEl = null;

    this._initShadowShell();
    this._bindDelegatedEvents();
  }

  _initShadowShell() {
    if (!this.shadowRoot) return;
    this.shadowRoot.innerHTML = `<style>${FIELD_GUIDE_STYLES}</style><div id="app"></div>`;
    this._appEl = this.shadowRoot.getElementById("app");
  }

  _aiState(ctx) {
    const key = ctx?.entry_id || ctx?.name || "default";
    if (!this._aiStateByTent[key]) {
      this._aiStateByTent[key] = {
        focus: "",
        busy: false,
        result: null,
        error: null,
      };
    }
    return this._aiStateByTent[key];
  }

  _availableLocales() {
    if (
      Array.isArray(this._config.available_locales) &&
      this._config.available_locales.length > 0
    ) {
      return this._config.available_locales.map((code) =>
        String(code).trim().toLowerCase(),
      );
    }
    return ["en", "de"];
  }

  _normalizeLang(raw) {
    const avail = this._availableLocales();
    const base = String(raw || "en")
      .trim()
      .toLowerCase()
      .replace("_", "-")
      .split("-")[0];
    return avail.includes(base) ? base : avail[0] || "en";
  }

  _localeBaseUrl() {
    return String(
      this._config.locale_base_url || DEFAULT_LOCALE_BASE,
    ).replace(/\/+$/, "");
  }

  _localeCacheKey(lang) {
    return `${this._localeBaseUrl()}|${lang}`;
  }

  _localeData() {
    return (
      _LOCALE_CACHE.get(this._localeCacheKey(this._lang)) ||
      (this._loadedLang
        ? _LOCALE_CACHE.get(this._localeCacheKey(this._loadedLang))
        : null) ||
      _LOCALE_CACHE.get(this._localeCacheKey("en")) ||
      null
    );
  }

  _ensureLocale(lang) {
    const key = this._localeCacheKey(lang);
    if (_LOCALE_CACHE.has(key)) {
      this._loadedLang = lang;
      this._localeError = null;
      return;
    }
    let promise = _LOCALE_INFLIGHT.get(key);
    if (!promise) {
      const base = this._localeBaseUrl();
      const fetchJson = async (code) => {
        const url = `${base}/${encodeURIComponent(code)}.json${_VERSION_QUERY}`;
        const resp = await fetch(url);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} (${code}.json)`);
        }
        return resp.json();
      };
      promise = (async () => {
        try {
          const data = await fetchJson(lang);
          _LOCALE_CACHE.set(key, data);
          return data;
        } catch (err) {
          if (lang !== "en") {
            const fallback = await fetchJson("en");
            _LOCALE_CACHE.set(this._localeCacheKey("en"), fallback);
            _LOCALE_CACHE.set(key, fallback);
            return fallback;
          }
          throw err;
        } finally {
          _LOCALE_INFLIGHT.delete(key);
        }
      })();
      _LOCALE_INFLIGHT.set(key, promise);
    }
    promise
      .then(() => {
        this._localeError = null;
        if (this._lang === lang) {
          this._loadedLang = lang;
        }
        this._render();
      })
      .catch((err) => {
        this._localeError = err?.message || String(err);
        this._render();
      });
  }

  setConfig(config) {
    this._config = config || {};
    if (!this._langManual && this._config.language) {
      this._lang = this._normalizeLang(this._config.language);
    }
    if (!this._geneticsManual && this._config.active_genetics) {
      this._genetics =
        this._config.active_genetics === "autoflower"
          ? "autoflower"
          : "photoperiod";
    }
    this._ensureLocale(this._lang);
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._langManual && !this._config.language && hass) {
      const raw = hass.locale?.language || hass.language || "en";
      const detected = this._normalizeLang(raw);
      if (detected !== this._lang) {
        this._lang = detected;
        this._ensureLocale(this._lang);
        this._render();
        return;
      }
    }
    this._updateLiveDom();
  }

  getCardSize() {
    return 7;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  _tentContexts() {
    return Array.isArray(this._config.tent_contexts)
      ? this._config.tent_contexts
      : [];
  }

  _activeTent() {
    const list = this._tentContexts();
    if (!list.length) return null;
    if (this._selectedTentIdx >= list.length || this._selectedTentIdx < 0) {
      this._selectedTentIdx = 0;
    }
    return list[this._selectedTentIdx];
  }

  _readNumEntity(entityId) {
    if (!entityId || !this._hass || !this._hass.states) return null;
    const st = this._hass.states[entityId];
    if (!st || st.state === "unavailable" || st.state === "unknown") return null;
    const n = Number(st.state);
    return Number.isFinite(n) ? n : null;
  }

  _readBoolEntity(entityId) {
    if (!entityId || !this._hass || !this._hass.states) return null;
    const st = this._hass.states[entityId];
    if (!st || st.state === "unavailable" || st.state === "unknown") return null;
    return st.state === "on";
  }

  _readLive(ctx) {
    if (!ctx) return null;
    const e = ctx.entities || {};
    const snap = ctx.snapshot || {};
    const temp =
      this._readNumEntity(e.temp) ??
      (Number.isFinite(snap.air_temp_c) ? snap.air_temp_c : null);
    const rh =
      this._readNumEntity(e.rh) ??
      (Number.isFinite(snap.rh_pct) ? snap.rh_pct : null);
    const vpd = this._readNumEntity(e.vpd);
    const dpSpread = this._readNumEntity(e.dp_spread);
    const condRisk = this._readBoolEntity(e.condensation_risk);
    const dli = this._readNumEntity(e.dli);
    const ppfd =
      this._readNumEntity(e.ppfd) ??
      (Number.isFinite(snap.ppfd) ? snap.ppfd : null);
    const dryingEq = this._readBoolEntity(e.drying_eq);
    const roomTemp =
      this._readNumEntity(e.room_temp) ??
      (Number.isFinite(snap.room_temp_c) ? snap.room_temp_c : null);
    const roomRh =
      this._readNumEntity(e.room_rh) ??
      (Number.isFinite(snap.room_rh_pct) ? snap.room_rh_pct : null);
    const statusSt =
      e.status && this._hass?.states ? this._hass.states[e.status] : null;
    const attrLightsOn = statusSt?.attributes?.is_lights_on;
    const isLightsOn =
      typeof attrLightsOn === "boolean"
        ? attrLightsOn
        : typeof ctx.is_lights_on === "boolean"
          ? ctx.is_lights_on
          : true;
    const cfgLeafOffset = isLightsOn
      ? Number.isFinite(ctx.day_leaf_offset_c)
        ? ctx.day_leaf_offset_c
        : -1.5
      : Number.isFinite(ctx.night_leaf_offset_c)
        ? ctx.night_leaf_offset_c
        : 0.0;
    const leafOffset = Number.isFinite(snap.leaf_offset_c)
      ? snap.leaf_offset_c
      : cfgLeafOffset;
    const zones = (Array.isArray(e.zones) ? e.zones : []).map((z) => ({
      name: z.name,
      substrate: z.substrate,
      vwc: this._readNumEntity(z.vwc),
      ec: this._readNumEntity(z.ec),
      ph: this._readNumEntity(z.ph),
      waterTemp: this._readNumEntity(z.water_temp),
    }));
    const jars = (Array.isArray(e.jars) ? e.jars : []).map((j) => ({
      name: j.name,
      rh: this._readNumEntity(j.rh),
      burpThreshold: j.burp_threshold ?? 64,
    }));
    return {
      temp,
      rh,
      vpd,
      dpSpread,
      condRisk,
      dli,
      ppfd,
      dryingEq,
      roomTemp,
      roomRh,
      isLightsOn,
      leafOffset,
      hoursOn: ctx.targets?.hours_on ?? snap.hours_on ?? null,
      zones,
      jars,
    };
  }

  _docsUrl(file) {
    const loc = this._localeData();
    const docsLang = loc?.docs_lang || this._lang;
    const base = String(this._config.docs_base_url || DEFAULT_DOCS_BASE).replace(
      /\/+$/,
      "",
    );
    return `${base}/${docsLang}/${file}`;
  }

  _phases() {
    return Array.isArray(this._config.phases) && this._config.phases.length > 0
      ? this._config.phases
      : FALLBACK_PHASES;
  }

  _substrates() {
    return Array.isArray(this._config.substrates) &&
      this._config.substrates.length > 0
      ? this._config.substrates
      : FALLBACK_SUBSTRATES;
  }

  _calcInputs() {
    return {
      dliMode: this._dliMode,
      ppfd: this._ppfd,
      targetDli: this._targetDli,
      hours: this._hours,
      airTemp: this._airTemp,
      rh: this._rh,
      leafOffset: this._leafOffset,
      nightTemp: this._nightTemp,
      roomTemp: this._roomTemp,
      roomRh: this._roomRh,
      ecVal: this._ecVal,
      tapEc: this._tapEc,
      baseEc: this._baseEc,
      mixLiters: this._mixLiters,
    };
  }

  _renderLiveChip(label, valStr, targetStr, cls) {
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

  _renderTargetsLiveHtml(t, sep) {
    const ctx = this._activeTent();
    if (!ctx) return "";
    const live = this._readLive(ctx);
    if (!live) return "";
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
        this._renderLiveChip(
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
        this._renderLiveChip(t.col_rh, `${fmtNum(live.rh, sep, 0)}%`, tStr, cls),
      );
    }
    if (live.vpd !== null) {
      const band = tgt.vpd_kpa;
      const tStr = band
        ? `${t.live_target_prefix}: ${fmtNum(band[0], sep, 2)}–${fmtNum(band[1], sep, 2)} kPa`
        : "";
      chips.push(
        this._renderLiveChip(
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
        this._renderLiveChip(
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
        this._renderLiveChip(
          t.col_dli,
          `${fmtNum(live.dli, sep, 1)} mol/m²/d`,
          tStr,
          bandClass(live.dli, band, 5),
        ),
      );
    }
    if (live.ppfd !== null) {
      const band = tgt.ppfd;
      const tStr = band ? `${t.live_target_prefix}: ${band[0]}–${band[1]}` : "";
      chips.push(
        this._renderLiveChip(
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
          this._renderLiveChip(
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
          this._renderLiveChip(
            `${z.name} · pH`,
            fmtNum(z.ph, sep, 2),
            `${t.live_target_prefix}: ${fmtNum(phBand[0], sep, 1)}–${fmtNum(phBand[1], sep, 1)}`,
            bandClass(z.ph, phBand, 0.3),
          ),
        );
      }
      if (z.ec !== null) {
        subChips.push(
          this._renderLiveChip(
            `${z.name} · EC`,
            `${fmtNum(z.ec, sep, 2)} mS/cm`,
            "",
            "badge-soft",
          ),
        );
      }
      if (z.waterTemp !== null) {
        subChips.push(
          this._renderLiveChip(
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
        this._renderLiveChip(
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
          this._renderLiveChip(j.name, `${fmtNum(j.rh, sep, 1)}%`, note, cls),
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

  _renderDiagLiveHtml(symptomId, t, sep) {
    const ctx = this._activeTent();
    if (!ctx) return "";
    const live = this._readLive(ctx);
    if (!live) return "";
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
          this._renderLiveChip(
            t.calc_air_temp.replace(" (°C)", ""),
            `${fmtNum(live.temp, sep, 1)} °C`,
            "",
            bandClass(live.temp, tempBand, 1.5),
          ),
        );
      }
      if (live.vpd !== null) {
        chips.push(
          this._renderLiveChip(
            t.col_vpd,
            `${fmtNum(live.vpd, sep, 2)} kPa`,
            "",
            bandClass(live.vpd, tgt.vpd_kpa, 0.2),
          ),
        );
      }
      if (live.ppfd !== null) {
        chips.push(
          this._renderLiveChip(
            t.col_ppfd,
            `${Math.round(live.ppfd)} µmol`,
            "",
            bandClass(live.ppfd, tgt.ppfd, 100),
          ),
        );
      } else if (live.dli !== null) {
        chips.push(
          this._renderLiveChip(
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
          this._renderLiveChip(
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
            this._renderLiveChip(
              `${z.name} · pH`,
              fmtNum(z.ph, sep, 2),
              "",
              bandClass(z.ph, phBand, 0.3),
            ),
          );
        }
        if (z.ec !== null) {
          chips.push(
            this._renderLiveChip(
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
          this._renderLiveChip(t.col_rh, `${fmtNum(live.rh, sep, 0)}%`, "", cls),
        );
      }
      if (live.dpSpread !== null) {
        const minSp = tgt.dp_spread_c ?? 2.5;
        chips.push(
          this._renderLiveChip(
            t.calc_dp_spread,
            `${fmtNum(live.dpSpread, sep, 1)} °C`,
            "",
            live.dpSpread >= minSp ? "badge-ok" : "badge-danger",
          ),
        );
      }
      if (live.condRisk !== null) {
        chips.push(
          this._renderLiveChip(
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
            this._renderLiveChip(
              `${z.name} · VWC`,
              `${fmtNum(z.vwc, sep, 1)}%`,
              "",
              "badge-soft",
            ),
          );
        }
        if (z.waterTemp !== null) {
          chips.push(
            this._renderLiveChip(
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
          this._renderLiveChip(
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
          this._renderLiveChip(
            t.calc_air_temp.replace(" (°C)", ""),
            `${fmtNum(live.temp, sep, 1)} °C`,
            "",
            bandClass(live.temp, tempBand, 1.5),
          ),
        );
      }
      if (live.rh !== null) {
        chips.push(
          this._renderLiveChip(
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

  _updateLiveDom() {
    const root = this.shadowRoot;
    const loc = this._localeData();
    if (!root || !loc) return;
    const t = loc.ui;
    const sep = loc.decimal_sep || ".";
    const targetSlot = root.querySelector('[data-live-slot="targets-bar"]');
    if (targetSlot) {
      targetSlot.innerHTML = this._renderTargetsLiveHtml(t, sep);
    }
    const diagSlot = root.querySelector('[data-live-slot="diag-live"]');
    if (diagSlot) {
      diagSlot.innerHTML = this._renderDiagLiveHtml(this._symptomId, t, sep);
    }
  }

  _renderDiagnostics(loc) {
    const t = loc.ui;
    const sep = loc.decimal_sep || ".";
    const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
    const zone = zones.find((z) => z.id === this._zoneId) || zones[0];
    if (!zone) return "";
    const symptom =
      zone.symptoms.find((s) => s.id === this._symptomId) || zone.symptoms[0];
    this._zoneId = zone.id;
    this._symptomId = symptom.id;

    const zonePills = zones
      .map(
        (z) =>
          `<button class="pill ${z.id === zone.id ? "active" : ""}" data-zone="${esc(z.id)}">${esc(z.label)}</button>`,
      )
      .join("");
    const symptomPills = zone.symptoms
      .map(
        (s) =>
          `<button class="pill pill-sub ${s.id === symptom.id ? "active" : ""}" data-symptom="${esc(s.id)}">${esc(s.label)}</button>`,
      )
      .join("");
    const checkItems = symptom.check
      .map((item) => `<li>${esc(item)}</li>`)
      .join("");

    return `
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
              <div data-live-slot="diag-live">${this._renderDiagLiveHtml(symptom.id, t, sep)}</div>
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
            <a class="link-btn" href="${esc(this._docsUrl(symptom.chapter))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
          </div>
        </div>
        ${this._renderAiCheckHtml(t)}
      </div>
    `;
  }

  _renderAiCheckHtml(t) {
    const ctx = this._activeTent();
    if (!ctx || !ctx.ai_task_entity || !ctx.entities?.status) return "";
    const ai = this._aiState(ctx);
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
        <div class="ai-input-row">
          <input
            id="in-ai-focus"
            class="search-input"
            style="margin-bottom: 0; flex: 1;"
            type="text"
            aria-label="${esc(t.ai_focus_placeholder)}"
            placeholder="${esc(t.ai_focus_placeholder)}"
            value="${esc(ai.focus)}"
          />
          <button class="pill active" id="btn-run-ai" ${ai.busy ? "disabled" : ""}>
            ${esc(ai.busy ? t.ai_running : t.ai_run_btn)}
          </button>
        </div>
        ${resultHtml}
      </div>
    `;
  }

  _hasReadableLiveValues(activeCtx) {
    const live = activeCtx ? this._readLive(activeCtx) : null;
    const fallback = this._config.live_telemetry || {};
    const candidates = [
      live?.temp ?? fallback.air_temp_c,
      live?.rh ?? fallback.rh_pct,
      live?.ppfd ?? fallback.ppfd,
      live?.roomTemp ?? fallback.room_temp_c,
      live?.roomRh ?? fallback.room_rh_pct,
    ];
    return candidates.some((val) => Number.isFinite(val));
  }

  _renderCalculators(loc) {
    const t = loc.ui;
    const activeCtx = this._activeTent();
    const st = computeCalculatorState(this._calcInputs(), loc, activeCtx);
    const { sep, isRev, metrics: m, mix } = st;
    const hasLive = this._hasReadableLiveValues(activeCtx);
    const liveBtn = hasLive
      ? `<button class="mini-btn" id="btn-load-live">⚡ ${esc(t.calc_load_live)}</button>`
      : "";

    return `
      <div class="calc-grid">
        <div class="panel-card">
          <div class="targets-bar">
            <div class="panel-title" style="margin-bottom: 0;">${esc(t.calc_dli_title)}</div>
            <div class="preset-row" style="margin-bottom: 0;">
              <button class="mini-btn ${!isRev ? "active" : ""}" data-dlimode="ppfd_to_dli">${esc(t.calc_mode_ppfd)}</button>
              <button class="mini-btn ${isRev ? "active" : ""}" data-dlimode="dli_to_ppfd">${esc(t.calc_mode_dli)}</button>
            </div>
          </div>
          <div class="preset-row">
            <button class="mini-btn ${this._hours === 12 ? "active" : ""}" data-hours="12">${esc(t.calc_preset_12)}</button>
            <button class="mini-btn ${this._hours === 18 ? "active" : ""}" data-hours="18">${esc(t.calc_preset_18)}</button>
            <button class="mini-btn ${this._hours === 20 ? "active" : ""}" data-hours="20">${esc(t.calc_preset_20)}</button>
          </div>
          ${
            isRev
              ? `
                <label class="slider-row" for="in-target-dli">
                  <span>${esc(t.calc_target_dli)}</span>
                  <strong id="out-target-dli">${fmtNum(this._targetDli, sep, 0)} mol/m²/d</strong>
                </label>
                <input id="in-target-dli" type="range" min="10" max="60" step="1" value="${this._targetDli}" />
              `
              : `
                <label class="slider-row" for="in-ppfd">
                  <span>${esc(t.calc_ppfd)}</span>
                  <strong id="out-ppfd">${this._ppfd}</strong>
                </label>
                <input id="in-ppfd" type="range" min="100" max="1400" step="10" value="${this._ppfd}" />
              `
          }
          <label class="slider-row" for="in-hours">
            <span>${esc(t.calc_hours)}</span>
            <strong id="out-hours">${fmtNum(this._hours, sep)} h</strong>
          </label>
          <input id="in-hours" type="range" min="6" max="24" step="1" value="${this._hours}" />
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
        </div>

        <div class="panel-card">
          <div class="targets-bar">
            <div class="panel-title" style="margin-bottom: 0;">${esc(t.calc_vpd_title)}</div>
            ${liveBtn}
          </div>
          <label class="slider-row" for="in-air-temp">
            <span>${esc(t.calc_air_temp)}</span>
            <strong id="out-air-temp">${fmtNum(this._airTemp, sep, 1)} °C</strong>
          </label>
          <input id="in-air-temp" type="range" min="14" max="34" step="0.5" value="${this._airTemp}" />
          <label class="slider-row" for="in-rh">
            <span>${esc(t.calc_rh)}</span>
            <strong id="out-rh">${this._rh}%</strong>
          </label>
          <input id="in-rh" type="range" min="30" max="85" step="1" value="${this._rh}" />
          <label class="slider-row" for="in-leaf-offset">
            <span>${esc(t.calc_leaf_offset)}</span>
            <strong id="out-leaf-offset">${this._leafOffset > 0 ? "+" : ""}${fmtNum(this._leafOffset, sep, 1)} °C</strong>
          </label>
          <input id="in-leaf-offset" type="range" min="-3" max="1" step="0.5" value="${this._leafOffset}" />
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
        </div>

        <div class="panel-card">
          <div class="panel-title">${esc(t.calc_night_title)}</div>
          <label class="slider-row" for="in-night-temp">
            <span>${esc(t.calc_night_temp)}</span>
            <strong id="out-night-temp">${fmtNum(this._nightTemp, sep, 1)} °C</strong>
          </label>
          <input id="in-night-temp" type="range" min="14" max="26" step="0.5" value="${this._nightTemp}" />
          <label class="slider-row" for="in-room-temp">
            <span>${esc(t.calc_room_temp)}</span>
            <strong id="out-room-temp">${fmtNum(this._roomTemp, sep, 1)} °C</strong>
          </label>
          <input id="in-room-temp" type="range" min="12" max="30" step="0.5" value="${this._roomTemp}" />
          <label class="slider-row" for="in-room-rh">
            <span>${esc(t.calc_room_rh)}</span>
            <strong id="out-room-rh">${this._roomRh}%</strong>
          </label>
          <input id="in-room-rh" type="range" min="25" max="85" step="1" value="${this._roomRh}" />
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
        </div>

        <div class="panel-card">
          <div class="panel-title">${esc(t.calc_ec_title)}</div>
          <label class="slider-row" for="in-ec">
            <span>${esc(t.calc_ec_in)}</span>
            <strong id="out-ec">${fmtNum(this._ecVal, sep, 2)} mS/cm</strong>
          </label>
          <input id="in-ec" type="range" min="0" max="3.2" step="0.05" value="${this._ecVal}" />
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
            <strong id="out-tap-ec">${fmtNum(this._tapEc, sep, 2)} mS/cm</strong>
          </label>
          <input id="in-tap-ec" type="range" min="0.1" max="1.5" step="0.05" value="${this._tapEc}" />
          <label class="slider-row" for="in-base-ec">
            <span>${esc(t.calc_base_ec)}</span>
            <strong id="out-base-ec">${fmtNum(this._baseEc, sep, 2)} mS/cm</strong>
          </label>
          <input id="in-base-ec" type="range" min="0.05" max="0.8" step="0.05" value="${this._baseEc}" />
          <label class="slider-row" for="in-mix-l">
            <span>${esc(t.calc_volume_l)}</span>
            <strong id="out-mix-l">${this._mixLiters} L</strong>
          </label>
          <input id="in-mix-l" type="range" min="1" max="100" step="1" value="${this._mixLiters}" />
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

  _updateCalcDom() {
    const root = this.shadowRoot;
    const loc = this._localeData();
    if (!root || !loc) return;
    const st = computeCalculatorState(this._calcInputs(), loc, this._activeTent());
    const { sep, isRev, metrics: m, mix } = st;

    const setText = (id, text) => {
      const el = root.getElementById(id);
      if (el) el.textContent = text;
    };
    const setHtml = (id, html) => {
      const el = root.getElementById(id);
      if (el) el.innerHTML = html;
    };
    const setBadge = (id, badge) => {
      const el = root.getElementById(id);
      if (el && badge) {
        el.className = `badge ${badge.cls}`;
        el.textContent = badge.text;
      }
    };

    setText("out-ppfd", `${this._ppfd}`);
    setText("out-target-dli", `${fmtNum(this._targetDli, sep, 0)} mol/m²/d`);
    setText("out-hours", `${fmtNum(this._hours, sep)} h`);
    setHtml(
      "out-dli",
      isRev
        ? `${st.effPpfd} <small>µmol/m²/s</small>`
        : `${fmtNum(st.dli, sep, 1)} <small>mol/m²/d</small>`,
    );
    setHtml("out-lux", `${st.luxStr} <small>lx</small>`);
    setBadge("out-dli-badge", st.dliState);
    setBadge("out-dli-tent-badge", st.dliTentBadge);

    setText("out-air-temp", `${fmtNum(this._airTemp, sep, 1)} °C`);
    setText("out-rh", `${this._rh}%`);
    setText(
      "out-leaf-offset",
      `${this._leafOffset > 0 ? "+" : ""}${fmtNum(this._leafOffset, sep, 1)} °C`,
    );
    setHtml("out-vpd", `${fmtNum(m.leafVpd, sep, 2)} <small>kPa</small>`);
    setHtml("out-leaf-temp", `${fmtNum(m.leafTempC, sep, 1)} <small>°C</small>`);
    setHtml("out-dp", `${fmtNum(m.dewPointC, sep, 1)} <small>°C</small>`);
    setHtml("out-spread", `${fmtNum(m.spreadC, sep, 1)} <small>°C</small>`);
    setBadge("out-vpd-badge", st.vpdState);
    setBadge("out-mold-badge", st.moldState);
    setBadge("out-vpd-tent-badge", st.vpdTentBadge);

    setText("out-night-temp", `${fmtNum(this._nightTemp, sep, 1)} °C`);
    setText("out-room-temp", `${fmtNum(this._roomTemp, sep, 1)} °C`);
    setText("out-room-rh", `${this._roomRh}%`);
    setHtml("out-night-rh", `${fmtNum(st.nightRh, sep, 1)} <small>%</small>`);
    setHtml(
      "out-delta-ah",
      `${st.deltaAh >= 0 ? "+" : ""}${fmtNum(st.deltaAh, sep, 1)} <small>g/m³</small>`,
    );
    setHtml("out-tent-ah", `${fmtNum(st.tentAh, sep, 1)} <small>g/m³</small>`);
    setHtml("out-room-ah", `${fmtNum(st.roomAh, sep, 1)} <small>g/m³</small>`);
    setBadge("out-night-badge", st.nightState);
    setBadge("out-intake-badge", st.intakeState);

    setText("out-ec", `${fmtNum(this._ecVal, sep, 2)} mS/cm`);
    setText("out-ppm-500", `${st.ppm500}`);
    setText("out-ppm-640", `${st.ppm640}`);
    setText("out-ppm-700", `${st.ppm700}`);
    setText("out-tap-ec", `${fmtNum(this._tapEc, sep, 2)} mS/cm`);
    setText("out-base-ec", `${fmtNum(this._baseEc, sep, 2)} mS/cm`);
    setText("out-mix-l", `${this._mixLiters} L`);
    setHtml("out-tap-l", `${fmtNum(mix.tapL, sep, 1)} <small>L</small>`);
    setHtml("out-ro-l", `${fmtNum(mix.roL, sep, 1)} <small>L</small>`);
    setText("out-mix-badge", st.mixNote);

    root.querySelectorAll("[data-hours]").forEach((btn) => {
      btn.classList.toggle(
        "active",
        Number(btn.getAttribute("data-hours")) === this._hours,
      );
    });
  }

  _renderTargets(loc, lang) {
    const t = loc.ui;
    const sep = loc.decimal_sep || ".";
    const activePhase = this._config.active_phase || null;
    const activeSub = this._config.active_substrate || null;
    const activeEntries = Array.isArray(this._config.active_entries)
      ? this._config.active_entries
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
    const isAuto = this._genetics === "autoflower";
    const autoHrs = Number(this._config.autoflower_hours_on) || 18;
    const autoOff = Math.max(0, Math.round((24 - autoHrs) * 10) / 10);
    const autoSchedule = `${fmtNum(autoHrs, sep)}/${fmtNum(autoOff, sep)}`;
    const autoBtnLabel = t.targets_genetics_auto.replace("{sched}", autoSchedule);

    let anyAkfCap = false;
    const phaseRows = this._phases()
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

    const subRows = this._substrates()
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

    return `
      <div class="section-block">
        <div data-live-slot="targets-bar">${this._renderTargetsLiveHtml(t, sep)}</div>
        ${deviationsHtml}
        <div class="targets-bar">
          <div class="panel-title">${esc(t.targets_phases)}</div>
          <div class="preset-row">
            <button class="mini-btn ${!isAuto ? "active" : ""}" data-genetics="photoperiod">${esc(t.targets_genetics_photo)}</button>
            <button class="mini-btn ${isAuto ? "active" : ""}" data-genetics="autoflower">${esc(autoBtnLabel)}</button>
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

  _renderHandbookItemsHtml(loc) {
    const t = loc.ui;
    const q = this._search.trim().toLowerCase();
    if (this._handbookMode === "glossary") {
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
                    <span class="badge-soft">${esc(item.cat)}</span>
                  </div>
                  <p class="hint" style="margin: 4px 0 6px;">${esc(item.def)}</p>
                  <a class="link-btn" href="${esc(this._docsUrl(item.file))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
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
                  <span class="chapter-num">${esc(ch.num)}</span>
                  <strong>${esc(ch.title)}</strong>
                </div>
                <ul class="clean-list">${points}</ul>
                <a class="link-btn" href="${esc(this._docsUrl(ch.file))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
              </div>
            `;
          })
          .join("")
      : `<p class="hint">${esc(t.no_matches)}</p>`;
  }

  _renderChapters(loc) {
    const t = loc.ui;
    const isGlossary = this._handbookMode === "glossary";
    const placeholder = isGlossary
      ? t.glossary_search_placeholder
      : t.search_placeholder;
    const glossFile = loc.glossary_file || "glossary.md";

    return `
      <div class="section-block">
        <div class="pill-row" style="margin-bottom: 10px;">
          <button class="pill ${!isGlossary ? "active" : ""}" data-hbmode="chapters">${esc(t.hb_chapters)}</button>
          <button class="pill ${isGlossary ? "active" : ""}" data-hbmode="glossary">${esc(t.hb_glossary)}</button>
        </div>
        <input
          id="in-search"
          class="search-input"
          type="search"
          aria-label="${esc(placeholder)}"
          placeholder="${esc(placeholder)}"
          value="${esc(this._search)}"
        />
        <div class="chapter-grid" data-search-results>${this._renderHandbookItemsHtml(loc)}</div>
        ${
          isGlossary
            ? `<p class="hint" style="margin-top: 10px;"><a class="link-btn" href="${esc(this._docsUrl(glossFile))}" target="_blank" rel="noopener noreferrer">${esc(t.open_glossary)} ↗</a></p>`
            : ""
        }
      </div>
    `;
  }

  _render() {
    if (!this._appEl) return;
    const loc = this._localeData();
    if (!loc) {
      this._ensureLocale(this._lang);
      const msg = this._localeError
        ? `Failed to load Field Guide translations (${esc(this._localeError)}).`
        : "Loading Kraut Field Guide…";
      this._appEl.innerHTML = `<ha-card><div class="hint">${msg}</div></ha-card>`;
      return;
    }

    const lang = this._lang;
    const t = loc.ui;

    let body = "";
    if (this._tab === "diagnostics") {
      body = this._renderDiagnostics(loc);
    } else if (this._tab === "calculators") {
      body = this._renderCalculators(loc);
    } else if (this._tab === "targets") {
      body = this._renderTargets(loc, lang);
    } else {
      body = this._renderChapters(loc);
    }

    const tabKeys = ["diagnostics", "calculators", "targets", "chapters"];
    const tabsHtml = tabKeys
      .map((key) => {
        const active = this._tab === key;
        return `<button class="tab-btn ${active ? "active" : ""}" id="tab-${key}" role="tab" aria-selected="${active ? "true" : "false"}" aria-controls="panel-${key}" tabindex="${active ? "0" : "-1"}" data-tab="${key}">${esc(t.tabs[key])}</button>`;
      })
      .join("");

    this._appEl.innerHTML = `
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${esc(t.title)}</div>
            <div class="subtitle">${esc(t.subtitle)}</div>
          </div>
          <div class="header-controls">
            ${
              this._tentContexts().length >= 2
                ? `<select id="sel-tent" class="tent-select" aria-label="${esc(t.tent_selector_label)}">${this._tentContexts()
                    .map(
                      (c, idx) =>
                        `<option value="${idx}" ${idx === this._selectedTentIdx ? "selected" : ""}>${esc(c.name)}</option>`,
                    )
                    .join("")}</select>`
                : ""
            }
            <div class="lang-switch" role="group" aria-label="${esc(t.lang_selector_label || "Language")}">
              ${this._availableLocales()
                .map(
                  (code) =>
                    `<button class="lang-btn ${lang === code ? "active" : ""}" data-lang="${esc(code)}">${esc(code.toUpperCase())}</button>`,
                )
                .join("")}
            </div>
          </div>
        </div>
        <div class="tab-bar" role="tablist">${tabsHtml}</div>
        <div id="panel-${esc(this._tab)}" role="tabpanel" aria-labelledby="tab-${esc(this._tab)}">${body}</div>
        <div class="card-footer">
          <span>${esc(t.footer_prefix)}</span>
          <a class="footer-link" href="https://github.com/sponsors/manndreas" target="_blank" rel="noopener noreferrer">${esc(t.footer_sponsors)}</a>
          <span>·</span>
          <a class="footer-link" href="https://ko-fi.com/manndreas" target="_blank" rel="noopener noreferrer">${esc(t.footer_kofi)}</a>
        </div>
      </ha-card>
    `;
  }

  _loadLiveIntoCalculators() {
    const ctx = this._activeTent();
    const live = ctx ? this._readLive(ctx) : null;
    const fallback = this._config.live_telemetry || {};
    const clamp = (v, lo, hi, step) => {
      const snapped = Math.round(v / step) * step;
      return Math.min(hi, Math.max(lo, Number(snapped.toFixed(2))));
    };
    const airTemp = live?.temp ?? fallback.air_temp_c;
    const rhPct = live?.rh ?? fallback.rh_pct;
    const leafOffset = live?.leafOffset ?? fallback.leaf_offset_c;
    const ppfd = live?.ppfd ?? fallback.ppfd;
    const hoursOn = live?.hoursOn ?? fallback.hours_on;
    const roomTemp = live?.roomTemp ?? fallback.room_temp_c;
    const roomRh = live?.roomRh ?? fallback.room_rh_pct;
    if (Number.isFinite(airTemp)) this._airTemp = clamp(airTemp, 14, 34, 0.5);
    if (Number.isFinite(rhPct)) this._rh = clamp(rhPct, 30, 85, 1);
    if (Number.isFinite(leafOffset)) this._leafOffset = clamp(leafOffset, -3, 1, 0.5);
    if (Number.isFinite(ppfd)) this._ppfd = clamp(ppfd, 100, 1400, 10);
    if (Number.isFinite(hoursOn)) this._hours = clamp(hoursOn, 6, 24, 1);
    if (Number.isFinite(roomTemp)) this._roomTemp = clamp(roomTemp, 12, 30, 0.5);
    if (Number.isFinite(roomRh)) this._roomRh = clamp(roomRh, 25, 85, 1);
    this._render();
  }

  async _runAiCheck() {
    const ctx = this._activeTent();
    if (!ctx || !ctx.entities?.status || !this._hass) return;
    const ai = this._aiState(ctx);
    if (ai.busy) return;
    ai.busy = true;
    ai.error = null;
    this._render();
    try {
      const svcData = {};
      if (ai.focus.trim()) {
        svcData.focus = ai.focus.trim();
      }
      const resp = await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "analyze_growbox",
        target: { entity_id: ctx.entities.status },
        service_data: svcData,
        return_response: true,
      });
      ai.result = resp?.response || resp || null;
    } catch (err) {
      ai.error = err?.message || String(err);
    } finally {
      ai.busy = false;
      this._render();
    }
  }

  _bindDelegatedEvents() {
    const root = this.shadowRoot;
    if (!root) return;

    root.addEventListener("keydown", (ev) => {
      const tabBtn = ev.target?.closest?.('button[role="tab"]');
      if (!tabBtn) return;
      const keys = ["diagnostics", "calculators", "targets", "chapters"];
      const idx = keys.indexOf(tabBtn.getAttribute("data-tab") || "");
      if (idx < 0) return;
      let nextIdx = -1;
      if (ev.key === "ArrowRight") nextIdx = (idx + 1) % keys.length;
      else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + keys.length) % keys.length;
      else if (ev.key === "Home") nextIdx = 0;
      else if (ev.key === "End") nextIdx = keys.length - 1;
      if (nextIdx < 0) return;
      ev.preventDefault();
      this._tab = keys[nextIdx];
      this._render();
      root.getElementById(`tab-${keys[nextIdx]}`)?.focus();
    });

    root.addEventListener("click", (ev) => {
      const target = ev.target?.closest?.("button");
      if (!target) return;

      const lang = target.getAttribute("data-lang");
      if (lang && this._availableLocales().includes(lang)) {
        this._lang = lang;
        this._langManual = true;
        this._ensureLocale(lang);
        this._render();
        return;
      }

      const tab = target.getAttribute("data-tab");
      if (tab) {
        this._tab = tab;
        this._render();
        return;
      }

      const hbMode = target.getAttribute("data-hbmode");
      if (hbMode === "chapters" || hbMode === "glossary") {
        this._handbookMode = hbMode;
        this._render();
        return;
      }

      const zoneId = target.getAttribute("data-zone");
      if (zoneId) {
        const zones = this._localeData()?.triage_zones || [];
        const found = zones.find((z) => z.id === zoneId);
        if (found) {
          this._zoneId = found.id;
          this._symptomId = found.symptoms[0].id;
          this._render();
        }
        return;
      }

      const symId = target.getAttribute("data-symptom");
      if (symId) {
        this._symptomId = symId;
        this._render();
        return;
      }

      const gen = target.getAttribute("data-genetics");
      if (gen === "photoperiod" || gen === "autoflower") {
        this._genetics = gen;
        this._geneticsManual = true;
        this._render();
        return;
      }

      const dliMode = target.getAttribute("data-dlimode");
      if (dliMode === "ppfd_to_dli" || dliMode === "dli_to_ppfd") {
        this._dliMode = dliMode;
        this._render();
        return;
      }

      const hrsAttr = target.getAttribute("data-hours");
      if (hrsAttr !== null) {
        const hrs = Number(hrsAttr);
        if (Number.isFinite(hrs)) {
          this._hours = hrs;
          const hoursInput = root.getElementById("in-hours");
          if (hoursInput) hoursInput.value = String(hrs);
          this._updateCalcDom();
        }
        return;
      }

      if (target.id === "btn-load-live") {
        this._loadLiveIntoCalculators();
        return;
      }

      if (target.id === "btn-run-ai") {
        this._runAiCheck();
      }
    });

    root.addEventListener("change", (ev) => {
      const target = ev.target;
      if (target?.id === "sel-tent") {
        const idx = Number(target.value);
        if (Number.isInteger(idx) && idx >= 0) {
          this._selectedTentIdx = idx;
          const nextCtx = this._activeTent();
          if (!this._geneticsManual && nextCtx?.genetics) {
            this._genetics =
              nextCtx.genetics === "autoflower" ? "autoflower" : "photoperiod";
          }
          this._render();
        }
      }
    });

    root.addEventListener("input", (ev) => {
      const target = ev.target;
      if (!target || !target.id) return;

      const calcProp = _CALC_SLIDER_STATE_KEYS[target.id];
      if (calcProp) {
        this[calcProp] = Number(target.value);
        this._updateCalcDom();
        return;
      }

      if (target.id === "in-ai-focus") {
        const ctx = this._activeTent();
        if (ctx) this._aiState(ctx).focus = target.value;
        return;
      }

      if (target.id === "in-search") {
        this._search = target.value;
        const loc = this._localeData();
        const container = root.querySelector("[data-search-results]");
        if (loc && container) {
          container.innerHTML = this._renderHandbookItemsHtml(loc);
        }
      }
    });
  }
}

if (!customElements.get("kraut-control-field-guide-card")) {
  customElements.define(
    "kraut-control-field-guide-card",
    KrautControlFieldGuideCard,
  );
}

window.customCards = window.customCards || [];
if (
  !window.customCards.some((c) => c.type === "kraut-control-field-guide-card")
) {
  window.customCards.push({
    type: "kraut-control-field-guide-card",
    name: "KrautControl Field Guide",
    description:
      "Bilingual (EN/DE) interactive leaf-symptom triage, PPFD/DLI & Leaf-VPD calculators, and growing reference.",
  });
}
