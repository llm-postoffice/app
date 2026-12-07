// Turns po/LANG.po into js/catalog-LANG.js, because the app has no build step and loads ES modules only.
// Usage: node tools/catalog.mjs (make catalog). The result is committed; tests/i18n.test.mjs checks that it matches.
// Supports what the project uses: msgid, msgid_plural, msgstr, msgstr[N], continued strings and comments.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const LANGUAGES = ['de'];

/** Entries of a .po file as [{ id, plural, strings }]; the header (empty msgid) is left out. */
export function parsePo(source) {
  const entries = [];
  let entry = null;
  let key = null;
  for (const [index, raw] of source.split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:(msgid_plural|msgid|msgstr(?:\[[0-9]\])?) )?(".*")$/.exec(line);
    if (!m) throw new Error(`line ${index + 1}: cannot read: ${line}`);
    const value = JSON.parse(m[2]);   // the escapes of .po used here (\" \\ \n) read the same as JSON
    if (m[1] === 'msgid') {
      entry = { msgid: '', msgid_plural: null, strings: [] };
      entries.push(entry);
    }
    key = m[1] ?? key;
    if (key.startsWith('msgstr')) {
      const n = Number(/[0-9]/.exec(key)?.[0] ?? 0);
      entry.strings[n] = (entry.strings[n] ?? '') + value;
    } else entry[key] = (entry[key] ?? '') + value;
  }
  return entries.filter((e) => e.msgid).map((e) => ({ id: e.msgid, plural: e.msgid_plural, strings: e.strings }));
}

/** Source of the module for one language. */
export function catalogModule(language, source) {
  const lines = parsePo(source).map((e) => `  ${JSON.stringify(e.id)}: ${JSON.stringify(e.plural === null ? e.strings[0] : e.strings)},`);
  return `// Generated from po/${language}.po by tools/catalog.mjs (make catalog). Do not edit.\nexport const MESSAGES = {\n${lines.join('\n')}\n};\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url);
  for (const language of LANGUAGES) {
    const source = await readFile(new URL(`po/${language}.po`, root), 'utf8');
    await writeFile(new URL(`js/catalog-${language}.js`, root), catalogModule(language, source));
  }
}
