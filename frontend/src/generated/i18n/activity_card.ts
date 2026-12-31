/**
 * AUTO-GENERATED from `custom_components/kraut_control/locale/*.json`.
 *
 * Do NOT edit by hand — run `python3 tools/sync_translations.py` (or `make i18n-sync`).
 */

export const ACTIVITY_CARD_I18N = {
  "en": {
    "title": "Control Activity",
    "subtitle_all": "All growboxes & Lung Rooms",
    "range_6h": "6h",
    "range_24h": "24h",
    "range_7d": "7d",
    "range_aria": "Activity time range",
    "filter_all": "All",
    "filter_safety": "Safety",
    "filter_climate": "Climate",
    "filter_irrigation": "Irrigation",
    "filter_manual": "Manual & Phases",
    "filter_aria": "Filter activity by category",
    "zone_label": "Zone",
    "zone_all": "All zones",
    "zone_tent_only": "Tent only",
    "zone_tent_plus_room": "Tent + Lung Room",
    "day_today": "Today",
    "day_yesterday": "Yesterday",
    "empty_all": "No control activity recorded in this time window.",
    "empty_filtered": "No events match the active filter.",
    "recorder_unavailable": "Home Assistant Recorder is unavailable — showing events since last restart only.",
    "truncated_hint": "Showing the latest {count} events.",
    "load_more": "Show more ({remaining})",
    "new_events_singular": "Show 1 new event",
    "new_events_plural": "Show {count} new events",
    "loading": "Loading control activity…",
    "error_title": "Could not load control activity.",
    "retry": "Retry",
    "open_entity_details": "Open entity details",
    "priority_legend_label": "Priority levels"
  },
  "de": {
    "title": "Regelungsprotokoll",
    "subtitle_all": "Alle Growboxen & Lung Rooms",
    "range_6h": "6 Std.",
    "range_24h": "24 Std.",
    "range_7d": "7 Tage",
    "range_aria": "Zeitraum für Regelungsprotokoll",
    "filter_all": "Alle",
    "filter_safety": "Sicherheit",
    "filter_climate": "Klima",
    "filter_irrigation": "Bewässerung",
    "filter_manual": "Manuell & Phasen",
    "filter_aria": "Protokoll nach Kategorie filtern",
    "zone_label": "Bereich",
    "zone_all": "Alle Bereiche",
    "zone_tent_only": "Nur Zelt",
    "zone_tent_plus_room": "Zelt + Lung Room",
    "day_today": "Heute",
    "day_yesterday": "Gestern",
    "empty_all": "Keine Regelungsereignisse in diesem Zeitraum.",
    "empty_filtered": "Keine Ereignisse für diesen Filter.",
    "recorder_unavailable": "Home Assistant Recorder nicht verfügbar – es werden nur Ereignisse seit dem letzten Neustart angezeigt.",
    "truncated_hint": "Es werden die neuesten {count} Ereignisse angezeigt.",
    "load_more": "Weitere anzeigen ({remaining})",
    "new_events_singular": "1 neues Ereignis anzeigen",
    "new_events_plural": "{count} neue Ereignisse anzeigen",
    "loading": "Regelungsprotokoll wird geladen…",
    "error_title": "Regelungsprotokoll konnte nicht geladen werden.",
    "retry": "Erneut versuchen",
    "open_entity_details": "Gerätedetails öffnen",
    "priority_legend_label": "Prioritätsstufen"
  }
} as const;
export type ActivityCardI18nKey = keyof typeof ACTIVITY_CARD_I18N.en;
export type ActivityCardLabels = Readonly<Record<ActivityCardI18nKey, string>>;
