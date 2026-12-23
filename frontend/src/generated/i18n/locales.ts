/**
 * AUTO-GENERATED from `custom_components/kraut_control/locale/*.json`.
 *
 * Do NOT edit by hand — run `python3 tools/sync_translations.py` (or `make i18n-sync`).
 */

export const SUPPORTED_CARD_LOCALES = ["en", "de"] as const;

export type CardLocale = (typeof SUPPORTED_CARD_LOCALES)[number];

export type CardI18nCatalog<K extends string> = Readonly<
  Record<CardLocale, Readonly<Record<K, string>>>
>;
