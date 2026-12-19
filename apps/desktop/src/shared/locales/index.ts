/**
 * Translations of the app's own text, one catalog per language, keyed by the
 * English source (shared/i18n.ts). A language without a catalog shows English.
 * `node scripts/i18n.mjs` lists the strings in the code and what each catalog
 * is missing.
 */

import type { Messages } from '../i18n.ts';
import zh from './zh.ts';

const CATALOGS: Record<string, Messages> = { zh };

export function catalogFor(lang: string): Messages | null {
  return CATALOGS[lang] ?? null;
}

export const TRANSLATED_LANGUAGES: readonly string[] = Object.keys(CATALOGS);
