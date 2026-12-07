// Translation of UI texts in gettext style: the English text is the key, other languages come from po/*.po
// (tools/catalog.mjs turns them into the modules next to this one). Values go in as {name}. Calls take plain
// single-quoted literals so that tests/i18n.test.mjs finds every text.
import { MESSAGES as de } from './catalog-de.js';

const CATALOGS = { de };

/** The language for a list such as navigator.languages: the first entry we ship, else English. */
export function pickLanguage(languages = []) {
  for (const tag of languages) {
    const base = String(tag).toLowerCase().split('-')[0];
    if (base === 'en' || Object.hasOwn(CATALOGS, base)) return base;
  }
  return 'en';
}

// Fixed to German until every text of the app is in the catalogue, so that no screen mixes two languages
// (docs/entwicklung/translating.md). APP_LANGUAGE lets a test pick the language before the first import.
export const LANGUAGE = globalThis.APP_LANGUAGE ?? 'de';

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, name) => (Object.hasOwn(values, name) ? String(values[name]) : all));

/** The text in the current language; without a translation the English text. */
export function t(text, values = {}) {
  return fill(CATALOGS[LANGUAGE]?.[text] ?? text, values);
}

/** Singular or plural by n (English and German share the rule n != 1); {n} is filled in. */
export function tn(one, many, n, values = {}) {
  const forms = CATALOGS[LANGUAGE]?.[one] ?? [one, many];
  return fill(forms[n === 1 ? 0 : 1], { n, ...values });
}
