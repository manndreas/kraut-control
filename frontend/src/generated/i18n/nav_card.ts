/**
 * AUTO-GENERATED from `custom_components/kraut_control/locale/*.json`.
 *
 * Do NOT edit by hand — run `python3 tools/sync_translations.py` (or `make i18n-sync`).
 */

export const NAV_CARD_I18N = {
  "en": {
    "journal_title": "Run & journal",
    "devices_title": "Devices & control",
    "day_count": "Day {count}",
    "photo_singular": "{count} photo",
    "photo_plural": "{count} photos",
    "note_singular": "{count} note",
    "note_plural": "{count} notes",
    "akf_replace_badge": "Filter due",
    "akf_warning_badge": "Filter {pct}%",
    "active_of_total": "{active} / {total} active",
    "paused_count": "{count} paused",
    "paused_badge": "{count} paused",
    "fault_badge_singular": "{count} fault",
    "fault_badge_plural": "{count} faults",
    "no_devices": "Climate sensors",
    "no_devices_or_sensors": "No devices",
    "loading": "Loading…",
    "retry": "Retry",
    "refresh": "Refresh",
    "counters_unavailable": "Live counters unavailable",
    "nav_aria_label": "Growbox navigation",
    "no_links": "No subview links configured.",
    "empty_growbox": "No active KrautControl growbox found."
  },
  "de": {
    "journal_title": "Durchgang & Tagebuch",
    "devices_title": "Geräte & Regelung",
    "day_count": "Tag {count}",
    "photo_singular": "{count} Foto",
    "photo_plural": "{count} Fotos",
    "note_singular": "{count} Notiz",
    "note_plural": "{count} Notizen",
    "akf_replace_badge": "AKF fällig",
    "akf_warning_badge": "AKF {pct} %",
    "active_of_total": "{active} / {total} aktiv",
    "paused_count": "{count} pausiert",
    "paused_badge": "{count} pausiert",
    "fault_badge_singular": "{count} Störung",
    "fault_badge_plural": "{count} Störungen",
    "no_devices": "Klimasensoren",
    "no_devices_or_sensors": "Keine Geräte",
    "loading": "Wird geladen…",
    "retry": "Erneut versuchen",
    "refresh": "Aktualisieren",
    "counters_unavailable": "Live-Zähler nicht verfügbar",
    "nav_aria_label": "Growbox-Navigation",
    "no_links": "Keine Unteransichten konfiguriert.",
    "empty_growbox": "Keine aktive KrautControl-Growbox gefunden."
  }
} as const;
export type NavCardI18nKey = keyof typeof NAV_CARD_I18N.en;
export type NavCardLabels = Readonly<Record<NavCardI18nKey, string>>;
