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
const DEFAULT_HARDWARE_RECIPES_URL =
  "https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md";
const DEFAULT_LOCALE_BASE = "/kraut_control_static/field_guide_locale";
const _VERSION_QUERY =
  typeof import.meta !== "undefined" && import.meta.url
    ? new URL(import.meta.url).search
    : "";

const [
  { FALLBACK_PHASES, FALLBACK_SUBSTRATES },
  { calcMetrics, computeCalculatorState, fmtNum },
  { esc, renderDiagLiveHtml, renderTargetsLiveHtml },
  {
    countHandbookMatches,
    renderAiCheckHtml,
    renderCalcResetToolbarHtml,
    renderCalculatorsTab,
    renderChaptersTab,
    renderDiagnosticsTab,
    renderHandbookItemsHtml,
    renderSetupTab,
    renderTargetsTab,
  },
  {
    renderDliChartSvg,
    renderNightSpikeChartSvg,
    renderPhaseProfileChartSvg,
    renderSubstrateVwcChartSvg,
    renderVpdHeatmapSvg,
  },
  { downloadGrowReport },
  { FIELD_GUIDE_STYLES },
] = await Promise.all([
  import(`./field_guide/fallbacks.js${_VERSION_QUERY}`),
  import(`./field_guide/physics.js${_VERSION_QUERY}`),
  import(`./field_guide/live.js${_VERSION_QUERY}`),
  import(`./field_guide/tabs.js${_VERSION_QUERY}`),
  import(`./field_guide/charts.js${_VERSION_QUERY}`),
  import(`./field_guide/report_download.js${_VERSION_QUERY}`),
  import(`./field_guide/styles.js${_VERSION_QUERY}`),
]);

const _LOCALE_CACHE = new Map();
const _LOCALE_INFLIGHT = new Map();
const _SESSION_STATE_KEY = "kraut_control_field_guide_state_v1";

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
    this._phaseChartMetric = "vpd";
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
    this._calcDirty = false;
    this._aiStateByTent = {};
    this._reportStateByEntity = {};
    this._lastTargetsLiveHtml = null;
    this._lastDiagLiveHtml = null;
    this._lastPhaseChartHtml = null;
    this._lastVwcChartHtml = null;
    this._appEl = null;

    this._restoreSessionState();
    this._initShadowShell();
    this._bindDelegatedEvents();
  }

  _restoreSessionState() {
    try {
      const storage = typeof window !== "undefined" ? window.sessionStorage : null;
      const raw = storage?.getItem?.(_SESSION_STATE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return;
      if (["diagnostics", "calculators", "targets", "chapters", "setup"].includes(saved.tab)) {
        this._tab = saved.tab;
      }
      if (saved.handbookMode === "chapters" || saved.handbookMode === "glossary") {
        this._handbookMode = saved.handbookMode;
      }
      if (Number.isInteger(saved.selectedTentIdx) && saved.selectedTentIdx >= 0) {
        this._selectedTentIdx = saved.selectedTentIdx;
      }
      if (typeof saved.zoneId === "string" && saved.zoneId) this._zoneId = saved.zoneId;
      if (typeof saved.symptomId === "string" && saved.symptomId) {
        this._symptomId = saved.symptomId;
      }
      if (typeof saved.search === "string") this._search = saved.search;
      if (saved.langManual && typeof saved.lang === "string" && saved.lang) {
        this._lang = saved.lang;
        this._langManual = true;
      }
      if (
        saved.geneticsManual &&
        (saved.genetics === "photoperiod" || saved.genetics === "autoflower")
      ) {
        this._genetics = saved.genetics;
        this._geneticsManual = true;
      }
      if (saved.dliMode === "ppfd_to_dli" || saved.dliMode === "dli_to_ppfd") {
        this._dliMode = saved.dliMode;
      }
      if (["vpd", "temp", "rh", "dli"].includes(saved.phaseChartMetric)) {
        this._phaseChartMetric = saved.phaseChartMetric;
      }
      if (typeof saved.calcDirty === "boolean") {
        this._calcDirty = saved.calcDirty;
      }
      if (this._calcDirty) {
        for (const prop of Object.values(_CALC_SLIDER_STATE_KEYS)) {
          if (Number.isFinite(saved[prop])) this[prop] = saved[prop];
        }
      }
      if (saved.aiStateByTent && typeof saved.aiStateByTent === "object") {
        for (const [k, v] of Object.entries(saved.aiStateByTent)) {
          if (v && typeof v === "object") {
            this._aiStateByTent[k] = {
              focus: typeof v.focus === "string" ? v.focus : "",
              busy: false,
              result: v.result ?? null,
              error: typeof v.error === "string" ? v.error : null,
            };
          }
        }
      }
    } catch {
      // Ignore storage access or malformed JSON errors in restricted environments.
    }
  }

  _persistSessionState() {
    try {
      const storage = typeof window !== "undefined" ? window.sessionStorage : null;
      if (!storage?.setItem) return;
      const aiSafe = {};
      for (const [k, v] of Object.entries(this._aiStateByTent)) {
        aiSafe[k] = {
          focus: v.focus || "",
          result: v.result ?? null,
          error: v.error ?? null,
        };
      }
      const payload = {
        tab: this._tab,
        handbookMode: this._handbookMode,
        selectedTentIdx: this._selectedTentIdx,
        zoneId: this._zoneId,
        symptomId: this._symptomId,
        search: this._search,
        lang: this._lang,
        langManual: this._langManual,
        genetics: this._genetics,
        geneticsManual: this._geneticsManual,
        phaseChartMetric: this._phaseChartMetric,
        dliMode: this._dliMode,
        calcDirty: this._calcDirty,
        aiStateByTent: aiSafe,
      };
      for (const prop of Object.values(_CALC_SLIDER_STATE_KEYS)) {
        payload[prop] = this[prop];
      }
      storage.setItem(_SESSION_STATE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private-browsing exceptions.
    }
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
    if (!this._calcDirty) {
      this._syncLiveIntoCalculators();
    }
    this._ensureLocale(this._lang);
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._langManual && hass) {
      const raw = hass.locale?.language || hass.language;
      if (raw) {
        const detected = this._normalizeLang(raw);
        if (detected !== this._lang) {
          this._lang = detected;
          if (!this._calcDirty) {
            this._syncLiveIntoCalculators();
          }
          this._ensureLocale(this._lang);
          this._render();
          return;
        }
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
    const effectiveDpSpread =
      dpSpread !== null
        ? dpSpread
        : temp !== null && rh !== null && rh > 0
          ? calcMetrics(temp, rh, leafOffset).spreadC
          : null;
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
      dpSpread: effectiveDpSpread,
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

  _renderTargetsLiveHtml(t, sep) {
    const ctx = this._activeTent();
    return renderTargetsLiveHtml(ctx, this._readLive(ctx), t, sep);
  }

  _renderDiagLiveHtml(symptomId, t, sep) {
    const ctx = this._activeTent();
    return renderDiagLiveHtml(ctx, this._readLive(ctx), symptomId, t, sep);
  }

  _allLiveEntries() {
    return this._tentContexts().map((ctx) => ({
      name: ctx.name,
      phase: ctx.phase,
      live: this._readLive(ctx),
    }));
  }

  _allLiveZones() {
    const contexts = this._tentContexts();
    const multi = contexts.length >= 2;
    const out = [];
    for (const ctx of contexts) {
      const live = this._readLive(ctx);
      for (const z of live?.zones || []) {
        out.push({
          ...z,
          label: multi && ctx.name ? `${ctx.name} · ${z.name}` : z.name,
        });
      }
    }
    return out;
  }

  _updateLiveDom() {
    const root = this.shadowRoot;
    const loc = this._localeData();
    if (!this._calcDirty) {
      const changed = this._syncLiveIntoCalculators();
      if (changed && root && loc && this._tab === "calculators") {
        this._syncSliderInputsDom();
        this._updateCalcDom();
      }
    }
    if (!root || !loc) return;
    const t = loc.ui;
    const sep = loc.decimal_sep || ".";
    const targetSlot = root.querySelector('[data-live-slot="targets-bar"]');
    if (targetSlot) {
      const nextHtml = this._renderTargetsLiveHtml(t, sep);
      if (nextHtml !== this._lastTargetsLiveHtml) {
        this._lastTargetsLiveHtml = nextHtml;
        targetSlot.innerHTML = nextHtml;
      }
    }
    const phaseChartSlot = root.querySelector('[data-chart-slot="phase-profile"]');
    if (phaseChartSlot) {
      const activeCtx = this._activeTent();
      const nextPhaseHtml = renderPhaseProfileChartSvg({
        phases: this._phases(),
        metric: this._phaseChartMetric,
        lang: this._lang,
        sep,
        activePhase: activeCtx?.phase || this._config.active_phase || null,
        activeEntries: Array.isArray(this._config.active_entries)
          ? this._config.active_entries
          : null,
        live: activeCtx ? this._readLive(activeCtx) : null,
        liveEntries: this._allLiveEntries(),
        t,
      });
      if (nextPhaseHtml !== this._lastPhaseChartHtml) {
        this._lastPhaseChartHtml = nextPhaseHtml;
        phaseChartSlot.innerHTML = nextPhaseHtml;
      }
    }
    const vwcChartSlot = root.querySelector('[data-chart-slot="substrate-vwc"]');
    if (vwcChartSlot) {
      const nextVwcHtml = renderSubstrateVwcChartSvg({
        substrates: this._substrates(),
        lang: this._lang,
        sep,
        activeSub: this._config.active_substrate || null,
        activeEntries: Array.isArray(this._config.active_entries)
          ? this._config.active_entries
          : null,
        liveZones: this._allLiveZones(),
        t,
      });
      if (nextVwcHtml !== this._lastVwcChartHtml) {
        this._lastVwcChartHtml = nextVwcHtml;
        vwcChartSlot.innerHTML = nextVwcHtml;
      }
    }
    const diagSlot = root.querySelector('[data-live-slot="diag-live"]');
    if (diagSlot) {
      const nextHtml = this._renderDiagLiveHtml(this._symptomId, t, sep);
      if (nextHtml !== this._lastDiagLiveHtml) {
        this._lastDiagLiveHtml = nextHtml;
        diagSlot.innerHTML = nextHtml;
      }
    }
  }

  _renderDiagnostics(loc) {
    const t = loc.ui;
    const sep = loc.decimal_sep || ".";
    const ctx = this._activeTent();
    const res = renderDiagnosticsTab({
      loc,
      zoneId: this._zoneId,
      symptomId: this._symptomId,
      docsUrl: (file) => this._docsUrl(file),
      renderDiagLive: (symId) => this._renderDiagLiveHtml(symId, t, sep),
      aiHtml: renderAiCheckHtml(ctx, ctx ? this._aiState(ctx) : null, t),
    });
    this._zoneId = res.zoneId;
    this._symptomId = res.symptomId;
    this._lastDiagLiveHtml = res.diagLiveHtml;
    return res.html;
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
    if (!this._calcDirty) {
      this._syncLiveIntoCalculators();
    }
    const activeCtx = this._activeTent();
    return renderCalculatorsTab({
      loc,
      inputs: this._calcInputs(),
      activeCtx,
      hasLive: this._hasReadableLiveValues(activeCtx),
      calcDirty: this._calcDirty,
      live: activeCtx ? this._readLive(activeCtx) : null,
    });
  }

  _syncSliderInputsDom() {
    const root = this.shadowRoot;
    if (!root) return;
    for (const [inputId, prop] of Object.entries(_CALC_SLIDER_STATE_KEYS)) {
      const input = root.getElementById(inputId);
      if (input && "value" in input) {
        input.value = String(this[prop]);
      }
    }
  }

  _updateCalcToolbarDom() {
    const root = this.shadowRoot;
    const loc = this._localeData();
    if (!root || !loc) return;
    const toolbarSlot = root.querySelector("[data-calc-toolbar]");
    if (!toolbarSlot) return;
    const activeCtx = this._activeTent();
    toolbarSlot.innerHTML = renderCalcResetToolbarHtml({
      loc,
      activeCtx,
      hasLive: this._hasReadableLiveValues(activeCtx),
      calcDirty: this._calcDirty,
    });
  }

  _updateCalcDom() {
    const root = this.shadowRoot;
    const loc = this._localeData();
    if (!root || !loc) return;
    const activeCtx = this._activeTent();
    const inputs = this._calcInputs();
    const live = activeCtx ? this._readLive(activeCtx) : null;
    const st = computeCalculatorState(inputs, loc, activeCtx);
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
      const isActive = Number(btn.getAttribute("data-hours")) === this._hours;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    });

    const tentName = activeCtx?.name || null;
    const dliSlot = root.querySelector('[data-chart-slot="dli"]');
    if (dliSlot) {
      dliSlot.innerHTML = renderDliChartSvg({
        dli: st.dli,
        targetBand: activeCtx?.targets?.dli,
        liveDli: live?.dli,
        tentName,
        sep,
        t: loc.ui,
      });
    }
    const vpdSlot = root.querySelector('[data-chart-slot="vpd"]');
    if (vpdSlot) {
      vpdSlot.innerHTML = renderVpdHeatmapSvg({
        airTemp: inputs.airTemp,
        rh: inputs.rh,
        leafOffset: inputs.leafOffset,
        sep,
        live,
        tentName,
        t: loc.ui,
      });
    }
    const nightSlot = root.querySelector('[data-chart-slot="night"]');
    if (nightSlot) {
      nightSlot.innerHTML = renderNightSpikeChartSvg({
        dayRh: inputs.rh,
        nightRh: st.nightRh,
        tentAh: st.tentAh,
        roomAh: st.roomAh,
        sep,
        t: loc.ui,
      });
    }
  }

  _renderTargets(loc, lang) {
    const targetsLiveHtml = this._renderTargetsLiveHtml(
      loc.ui,
      loc.decimal_sep || ".",
    );
    this._lastTargetsLiveHtml = targetsLiveHtml;
    const activeCtx = this._activeTent();
    return renderTargetsTab({
      loc,
      lang,
      config: this._config,
      genetics: this._genetics,
      phaseMetric: this._phaseChartMetric,
      phases: this._phases(),
      substrates: this._substrates(),
      live: activeCtx ? this._readLive(activeCtx) : null,
      liveEntries: this._allLiveEntries(),
      allLiveZones: this._allLiveZones(),
      activePhaseOverride: activeCtx?.phase || null,
      targetsLiveHtml,
    });
  }

  _renderHandbookItemsHtml(loc) {
    return renderHandbookItemsHtml({
      loc,
      handbookMode: this._handbookMode,
      search: this._search,
      docsUrl: (file) => this._docsUrl(file),
    });
  }

  _renderChapters(loc) {
    return renderChaptersTab({
      loc,
      handbookMode: this._handbookMode,
      search: this._search,
      docsUrl: (file) => this._docsUrl(file),
    });
  }

  _hasSetupAdvisor() {
    return (
      Array.isArray(this._config.setup_advisor) &&
      this._config.setup_advisor.length > 0
    );
  }

  _tabKeys() {
    return this._hasSetupAdvisor()
      ? ["diagnostics", "calculators", "targets", "setup", "chapters"]
      : ["diagnostics", "calculators", "targets", "chapters"];
  }

  _reportState(entityId) {
    if (!this._reportStateByEntity[entityId]) {
      this._reportStateByEntity[entityId] = {
        scope: "current",
        busy: false,
        statusText: "",
        statusKind: "",
      };
    }
    return this._reportStateByEntity[entityId];
  }

  _renderSetup(loc, lang) {
    const recipesUrl =
      this._config.hardware_recipes_url || DEFAULT_HARDWARE_RECIPES_URL;
    return renderSetupTab({
      loc,
      lang,
      reports: this._config.setup_advisor,
      recipesUrl,
      docsUrl: (file) => this._docsUrl(file),
      reportStateByEntity: this._reportStateByEntity,
    });
  }

  _render() {
    if (!this._appEl) return;
    this._lastTargetsLiveHtml = null;
    this._lastDiagLiveHtml = null;
    this._lastPhaseChartHtml = null;
    this._lastVwcChartHtml = null;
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
    const tabKeys = this._tabKeys();
    if (!tabKeys.includes(this._tab)) {
      this._tab = "diagnostics";
    }

    let body = "";
    if (this._tab === "diagnostics") {
      body = this._renderDiagnostics(loc);
    } else if (this._tab === "calculators") {
      body = this._renderCalculators(loc);
    } else if (this._tab === "targets") {
      body = this._renderTargets(loc, lang);
    } else if (this._tab === "setup") {
      body = this._renderSetup(loc, lang);
    } else {
      body = this._renderChapters(loc);
    }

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
                    `<button type="button" class="lang-btn ${lang === code ? "active" : ""}" aria-pressed="${lang === code ? "true" : "false"}" data-lang="${esc(code)}">${esc(code.toUpperCase())}</button>`,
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

  _syncLiveIntoCalculators() {
    const ctx = this._activeTent();
    const live = ctx ? this._readLive(ctx) : null;
    const fallback = this._config.live_telemetry || {};
    const clamp = (v, lo, hi, step) => {
      const snapped = Math.round(v / step) * step;
      return Math.min(hi, Math.max(lo, Number(snapped.toFixed(2))));
    };
    const next = {
      _airTemp: live?.temp ?? fallback.air_temp_c,
      _rh: live?.rh ?? fallback.rh_pct,
      _leafOffset: live?.leafOffset ?? fallback.leaf_offset_c,
      _ppfd: live?.ppfd ?? fallback.ppfd,
      _hours: live?.hoursOn ?? fallback.hours_on,
      _roomTemp: live?.roomTemp ?? fallback.room_temp_c,
      _roomRh: live?.roomRh ?? fallback.room_rh_pct,
    };
    const bounds = {
      _airTemp: [14, 34, 0.5],
      _rh: [30, 85, 1],
      _leafOffset: [-3, 1, 0.5],
      _ppfd: [100, 1400, 10],
      _hours: [6, 24, 1],
      _roomTemp: [12, 30, 0.5],
      _roomRh: [25, 85, 1],
    };
    let changed = false;
    for (const [prop, rawVal] of Object.entries(next)) {
      if (!Number.isFinite(rawVal)) continue;
      const [lo, hi, step] = bounds[prop];
      const clamped = clamp(rawVal, lo, hi, step);
      if (this[prop] !== clamped) {
        this[prop] = clamped;
        changed = true;
      }
    }
    return changed;
  }

  _resetCalculatorsToLive() {
    this._calcDirty = false;
    this._syncLiveIntoCalculators();
    this._persistSessionState();
    this._render();
  }

  async _downloadSetupReport(entityId, growboxName, format) {
    if (!entityId || !this._hass) return;
    const state = this._reportState(entityId);
    if (state.busy) return;
    const t = this._localeData()?.ui || {};
    state.busy = true;
    state.statusText = t.setup_report_busy || "Preparing report…";
    state.statusKind = "";
    this._render();
    try {
      const res = await downloadGrowReport(this._hass, {
        entityId,
        growboxName: growboxName || "Growbox",
        runSelection: state.scope || "current",
        format,
      });
      state.statusText = (t.setup_report_done || "Downloaded {filename}").replace(
        "{filename}",
        res.filename,
      );
      state.statusKind = "is-ok";
    } catch (err) {
      state.statusText = `${t.setup_report_error || "Download failed:"} ${err?.message || String(err)}`;
      state.statusKind = "is-error";
    } finally {
      state.busy = false;
      this._render();
    }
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
      this._persistSessionState();
      this._render();
    }
  }

  _bindDelegatedEvents() {
    const root = this.shadowRoot;
    if (!root) return;

    root.addEventListener("keydown", (ev) => {
      const tabBtn = ev.target?.closest?.('button[role="tab"]');
      if (!tabBtn) return;
      const keys = this._tabKeys();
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
      this._persistSessionState();
      this._render();
      root.getElementById(`tab-${keys[nextIdx]}`)?.focus();
    });

    const renderAndRestoreFocus = (selector) => {
      this._persistSessionState();
      this._render();
      if (selector) {
        root.querySelector(selector)?.focus?.();
      }
    };

    root.addEventListener("click", (ev) => {
      const target = ev.target?.closest?.("button");
      if (!target) return;

      const lang = target.getAttribute("data-lang");
      if (lang && this._availableLocales().includes(lang)) {
        this._lang = lang;
        this._langManual = true;
        this._ensureLocale(lang);
        renderAndRestoreFocus(`[data-lang="${lang}"]`);
        return;
      }

      const tab = target.getAttribute("data-tab");
      if (tab) {
        this._tab = tab;
        renderAndRestoreFocus(`#tab-${tab}`);
        return;
      }

      const hbMode = target.getAttribute("data-hbmode");
      if (hbMode === "chapters" || hbMode === "glossary") {
        this._handbookMode = hbMode;
        renderAndRestoreFocus(`[data-hbmode="${hbMode}"]`);
        return;
      }

      const zoneId = target.getAttribute("data-zone");
      if (zoneId) {
        const zones = this._localeData()?.triage_zones || [];
        const found = zones.find((z) => z.id === zoneId);
        if (found) {
          this._zoneId = found.id;
          this._symptomId = found.symptoms[0].id;
          renderAndRestoreFocus(`[data-zone="${found.id}"]`);
        }
        return;
      }

      const symId = target.getAttribute("data-symptom");
      if (symId) {
        this._symptomId = symId;
        renderAndRestoreFocus(`[data-symptom="${symId}"]`);
        return;
      }

      const gen = target.getAttribute("data-genetics");
      if (gen === "photoperiod" || gen === "autoflower") {
        this._genetics = gen;
        this._geneticsManual = true;
        renderAndRestoreFocus(`[data-genetics="${gen}"]`);
        return;
      }

      const chartMetric = target.getAttribute("data-chart-metric");
      if (["vpd", "temp", "rh", "dli"].includes(chartMetric)) {
        this._phaseChartMetric = chartMetric;
        renderAndRestoreFocus(`[data-chart-metric="${chartMetric}"]`);
        return;
      }

      const dliMode = target.getAttribute("data-dlimode");
      if (dliMode === "ppfd_to_dli" || dliMode === "dli_to_ppfd") {
        this._dliMode = dliMode;
        renderAndRestoreFocus(`[data-dlimode="${dliMode}"]`);
        return;
      }

      const hrsAttr = target.getAttribute("data-hours");
      if (hrsAttr !== null) {
        const hrs = Number(hrsAttr);
        if (Number.isFinite(hrs)) {
          this._hours = hrs;
          this._calcDirty = true;
          const hoursInput = root.getElementById("in-hours");
          if (hoursInput) hoursInput.value = String(hrs);
          this._persistSessionState();
          this._updateCalcToolbarDom();
          this._updateCalcDom();
        }
        return;
      }

      if (target.id === "btn-reset-live") {
        this._resetCalculatorsToLive();
        return;
      }

      const scrollRecId = target.getAttribute("data-scroll-rec");
      if (scrollRecId) {
        root.getElementById(scrollRecId)?.scrollIntoView?.({
          behavior: "smooth",
          block: "center",
        });
        return;
      }

      const setupRepFmt = target.getAttribute("data-setup-report-format");
      if (setupRepFmt) {
        const entId = target.getAttribute("data-setup-report-entity");
        const gbName = target.getAttribute("data-setup-report-name");
        this._downloadSetupReport(entId, gbName, setupRepFmt);
        return;
      }

      if (target.id === "btn-run-ai") {
        ev.preventDefault();
        this._runAiCheck();
      }
    });

    root.addEventListener("submit", (ev) => {
      if (ev.target?.id === "form-ai-check") {
        ev.preventDefault();
        this._runAiCheck();
      }
    });

    root.addEventListener("change", (ev) => {
      const target = ev.target;
      if (target?.id === "sel-tent") {
        const idx = Number(target.value);
        if (Number.isInteger(idx) && idx >= 0) {
          this._selectedTentIdx = idx;
          this._calcDirty = false;
          const nextCtx = this._activeTent();
          if (!this._geneticsManual && nextCtx?.genetics) {
            this._genetics =
              nextCtx.genetics === "autoflower" ? "autoflower" : "photoperiod";
          }
          this._syncLiveIntoCalculators();
          this._persistSessionState();
          this._render();
        }
        return;
      }
      const scopeEntity = target?.getAttribute?.("data-setup-report-scope");
      if (scopeEntity) {
        this._reportState(scopeEntity).scope = target.value;
      }
    });

    root.addEventListener("input", (ev) => {
      const target = ev.target;
      if (!target || !target.id) return;

      const calcProp = _CALC_SLIDER_STATE_KEYS[target.id];
      if (calcProp) {
        this[calcProp] = Number(target.value);
        if (!this._calcDirty) {
          this._calcDirty = true;
          this._updateCalcToolbarDom();
        }
        this._persistSessionState();
        this._updateCalcDom();
        return;
      }

      if (target.id === "in-ai-focus") {
        const ctx = this._activeTent();
        if (ctx) {
          this._aiState(ctx).focus = target.value;
          this._persistSessionState();
        }
        return;
      }

      if (target.id === "in-search") {
        this._search = target.value;
        this._persistSessionState();
        const loc = this._localeData();
        const container = root.querySelector("[data-search-results]");
        if (loc && container) {
          container.innerHTML = this._renderHandbookItemsHtml(loc);
          const countEl = root.querySelector("[data-search-count]");
          if (countEl) {
            const counts = countHandbookMatches({
              loc,
              handbookMode: this._handbookMode,
              search: this._search,
            });
            countEl.textContent = `${counts.matched} / ${counts.total}`;
          }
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
