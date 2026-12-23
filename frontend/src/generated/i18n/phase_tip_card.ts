/**
 * AUTO-GENERATED from `custom_components/kraut_control/locale/*.json`.
 *
 * Do NOT edit by hand — run `python3 tools/sync_translations.py` (or `make i18n-sync`).
 */

export const PHASE_TIP_CARD_I18N = {
  "en": {
    "loading": "Loading KrautControl phase tip…",
    "waiting": "Waiting for KrautControl…",
    "empty_growbox": "No active KrautControl growbox found.",
    "retry": "Retry",
    "open_field_guide": "Open Field Guide",
    "open_phase_details": "Change growth phase",
    "change_phase": "Phase",
    "advance_heading": "When to advance"
  },
  "de": {
    "loading": "KrautControl-Phasentipp wird geladen…",
    "waiting": "Warte auf KrautControl…",
    "empty_growbox": "Keine aktive KrautControl-Growbox gefunden.",
    "retry": "Erneut versuchen",
    "open_field_guide": "Kraut-Guide öffnen",
    "open_phase_details": "Wachstumsphase wechseln",
    "change_phase": "Phase",
    "advance_heading": "Wann weiter"
  }
} as const;
export type PhaseTipCardI18nKey = keyof typeof PHASE_TIP_CARD_I18N.en;
export type PhaseTipCardLabels = Readonly<Record<PhaseTipCardI18nKey, string>>;
