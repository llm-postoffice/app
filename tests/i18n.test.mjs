// Translation (js/i18n.js, po/de.po): the catalogue is complete, generated and used; both languages work.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { LANGUAGES, catalogModule, parsePo } from '../tools/catalog.mjs';

globalThis.APP_LANGUAGE = 'en';   // before the first import of an app module
const { pickLanguage, t } = await import('../js/i18n.js');
const texte = await import('../js/texte.js');

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const placeholders = (text) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();

/** The first argument of every t() and tn() call in the modules that import i18n.js. */
async function usedTexts() {
  const used = new Set();
  for (const name of await readdir(new URL('../js/', import.meta.url))) {
    const source = await read(`js/${name}`);
    if (!source.includes("from './i18n.js'")) continue;
    for (const call of source.matchAll(/(?<![\w.])tn?\(\s*('(?:[^'\\\n]|\\.)*'|[^\s)]*)/g)) {
      assert.ok(call[1].startsWith("'"), `js/${name}: t() and tn() take a single-quoted literal, got ${call[1]}`);
      used.add(call[1].slice(1, -1).replace(/\\(.)/g, '$1'));
    }
  }
  return used;
}

test('every language: all texts translated, none left over, placeholders kept, module generated', async () => {
  const used = await usedTexts();
  assert.ok(used.size > 50, `only ${used.size} texts found`);
  for (const language of LANGUAGES) {
    const source = await read(`po/${language}.po`);
    const entries = parsePo(source);
    const ids = entries.map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length, 'a msgid appears twice');
    assert.deepEqual([...used].filter((u) => !ids.includes(u)), [], `missing in po/${language}.po`);
    assert.deepEqual(ids.filter((id) => !used.has(id)), [], `unused in po/${language}.po`);
    for (const e of entries) {
      assert.equal(e.strings.length, e.plural === null ? 1 : 2, e.id);
      const expected = placeholders(e.plural ?? e.id);
      for (const s of e.strings) {
        assert.ok(s, `empty translation: ${e.id}`);
        assert.deepEqual(placeholders(s).filter((p) => !expected.includes(p)), [], e.id);
      }
      assert.deepEqual(placeholders(e.strings.at(-1)), expected, e.id);
    }
    assert.equal(await read(`js/catalog-${language}.js`), catalogModule(language, source), 'run: make catalog');
  }
});

test('the language follows the first listed one the app ships, else English', () => {
  assert.equal(pickLanguage(['de-DE', 'en-US']), 'de');
  assert.equal(pickLanguage(['en-GB', 'de']), 'en');
  assert.equal(pickLanguage(['fr-FR', 'de-AT']), 'de');
  assert.equal(pickLanguage(['fr']), 'en');
  assert.equal(pickLanguage(), 'en');
});

test('English: placeholders and plural forms', () => {
  assert.equal(t('today at {time}', { time: '14:07' }), 'today at 14:07');
  assert.deepEqual([0, 1, 2].map(texte.dateien), ['no file', '1 file', '2 files']);
  assert.equal(texte.wartendText(['antwort', 'anlegen', 'anlegen']), 'one reply and 2 new entries');
  assert.equal(texte.fehlerAnzeige({ art: 'antwort', status: 500, message: 'm' }, null).satz,
    'GitHub does not respond (status 500). This device has no data yet.');
});

test('German is the translation of the same call', async () => {
  const { MESSAGES } = await import('../js/catalog-de.js');
  assert.equal(MESSAGES['Turn on'], 'Einschalten');
  assert.deepEqual(MESSAGES['1 file'], ['1 Datei', '{n} Dateien']);
});

test('English: view texts, plural forms and ages', async () => {
  const views = await import('../js/ansichtstexte.js');
  const now = Date.UTC(2026, 11, 8, 12);
  assert.deepEqual([1, 2].map(views.eintraege), ['1 entry', '2 entries']);
  assert.equal(views.vor(now - 3 * 3600000, now), '3 hours ago');
  assert.equal(views.kurz(now - 21 * 86400000, now), '3 weeks ago');
  assert.equal(views.sendungText({ art: 'antwort', wahl: 'A' }), 'Reply “A”');
  assert.equal(views.schlangeBand({ netz: 2 }).titel, '2 submissions not sent yet');
});

test('English: rejections of the write layer and of the checks', async () => {
  const { SENDEN_FEHLT } = await import('../js/schreiben.js');
  const { pruefeNeu, verwerfenDateien } = await import('../js/dateien.js');
  const { pruefungSatz } = await import('../js/absenden.js');
  assert.equal(SENDEN_FEHLT, 'Sending is not set up here. Your input stays on this device.');
  assert.deepEqual(pruefeNeu({ art: 'task', titel: '', text: '' }), { titel: 'Enter a title.' });
  assert.throws(() => verwerfenDateien({}, {}, ' '), { message: 'The reason is missing' });
  const hit = { wo: 'in the text', zeile: 2, art: 'x' };
  assert.equal(pruefungSatz({ geheimnisse: [hit, hit] }).satz,
    'The app finds two secrets: in the text, line 2 (x); in the text, line 2 (x). It does not send them. Remove them and send again.');
});

test('English: the entry view and its sheets', async () => {
  const { installiereFakeDom, suche, textVon } = await import('./hilfen/fakedom.mjs');
  const { JETZT, dateien } = await import('./hilfen/beispieldaten.mjs');
  const aufraeumen = installiereFakeDom();
  try {
    const { baueWelt } = await import('../js/welt.js');
    const { antwortBlatt, eintragAnsicht, planAbschnitt } = await import('../js/eintrag.js');
    const welt = baueWelt({ pfade: dateien(), jetzt: JETZT });
    const k = { db: null, schreiben: null, jetzt: () => JETZT };
    const missing = await antwortBlatt(welt, k, { id: 'zzzzzz' }, () => {});
    assert.deepEqual([...missing.koerper, ...missing.knoepfe].map((n) => textVon(n)), ['The entry is not on this device.', 'Close']);
    const gone = eintragAnsicht(welt, { fertig: true }, k, { id: 'zzzzzz' }).inhalt.map((n) => textVon(n)).join(' ');
    assert.match(gone, /Entry not found.*Even after the sync there is no entry .*It may have been moved or deleted\..*Go to Waiting/s);
    assert.equal(textVon(suche(planAbschnitt({ plan: 'a\n'.repeat(31) }), 'summary')[0]), 'Show 31 lines');
  } finally {
    aufraeumen();
  }
});

test('English: card states, thread heads and open steps', async () => {
  const { JETZT, dateien } = await import('./hilfen/beispieldaten.mjs');
  const { baueWelt, fadenVon, karteVon } = await import('../js/welt.js');
  const welt = baueWelt({ pfade: dateien(), jetzt: JETZT });
  const heads = new Set();
  const states = [];
  for (const e of welt.eintraege.values()) {
    states.push(karteVon(welt, { e, st: welt.buch.zustand(e) }).zustand.text);
    for (const p of fadenVon(welt, e)) heads.add(p.kopf.split(' ')[0]);
  }
  assert.ok(states.some((s) => s.startsWith('waiting for your answer since ')), states.join('\n'));
  assert.deepEqual([...heads].filter((h) => !['Addendum', 'Done', 'Dropped', 'Remark', 'Follow-up'].includes(h)), []);
});

test('English: the lists, their empty states and the search', async () => {
  const { installiereFakeDom, textVon } = await import('./hilfen/fakedom.mjs');
  const aufraeumen = installiereFakeDom();
  try {
    const { JETZT, dateien } = await import('./hilfen/beispieldaten.mjs');
    const { baueWelt } = await import('../js/welt.js');
    const views = await import('../js/ansichten.js');
    const welt = baueWelt({ pfade: dateien(), jetzt: JETZT });
    const empty = baueWelt({ pfade: new Map([['projects.md', '# Projects\n']]), jetzt: JETZT });
    const z = { phase: 'bereit', fehler: null, ohneNetz: false, letzter: { geprueft: JETZT - 5 * 60000 }, naechster: null };
    const text = (nodes) => nodes.filter(Boolean).map((n) => textVon(n)).join(' ');
    assert.match(text(views.wartet(welt, z, {})), /for you.*Synced at 14:02.*Inbox.*2 entries to file/s);
    assert.match(text(views.wartet(empty, z, {})), /Nothing for you.*New questions, approvals/s);
    assert.match(text(views.abnahmen(welt, z, {})), /acceptance test.*open, the oldest waiting since/s);
    assert.match(text(views.eingang(welt, z, {})), /to file.*Tap an entry to read and file it\./s);
    assert.match(text(views.ideen(empty, z, {})), /No ideas.*Capture an idea/s);
    assert.match(text(views.sucheAnsicht(welt, z, {}, 'zzzzzz')), /Nothing found.*No entry with “zzzzzz”/s);
  } finally {
    aufraeumen();
  }
});

test('English: sign-in, clock offset and the overview', async () => {
  const { installiereFakeDom, textVon } = await import('./hilfen/fakedom.mjs');
  const aufraeumen = installiereFakeDom();
  try {
    const { JETZT, dateien } = await import('./hilfen/beispieldaten.mjs');
    const { baueWelt } = await import('../js/welt.js');
    const { pruefeToken, ablaufAnzeige } = await import('../js/anmeldung.js');
    const { abweichungText } = await import('../js/erzeugen.js');
    const { alleAnsicht } = await import('../js/uebersicht.js');
    assert.equal(pruefeToken('').fehler, 'Paste the token.');
    assert.equal(ablaufAnzeige('2000-01-01', JETZT).text, 'It expired on 2000-01-01.');
    assert.equal(abweichungText(-2 * 3600_000), '2 hours fast');
    const welt = baueWelt({ pfade: dateien(), jetzt: JETZT });
    const z = { phase: 'bereit', fehler: null, ohneNetz: false, letzter: { geprueft: JETZT }, naechster: null };
    const text = alleAnsicht(welt, z, {}).filter(Boolean).map((n) => textVon(n)).join(' ');
    assert.match(text, /\d+ open · \d+ for you.*Sort/s);
  } finally {
    aufraeumen();
  }
});

test('English: titles and the acceptance test step by step', async () => {
  const { parse, titelVon, blattTitelVon } = await import('../js/adressen.js');
  assert.equal(titelVon(parse('#suche')), 'Search entries');
  assert.equal(blattTitelVon(parse('#eintrag/abc/schritt/2/fail')), 'FAIL for step 2');
  for (const hash of ['wartet', 'alle', 'abnahmen', 'erfassen', 'mehr', 'eingang', 'schlange', 'ideen', 'suche', 'anmelden']) {
    assert.ok(titelVon(parse(`#${hash}`)).length <= 20, hash);
  }
  const { installiereFakeDom, textVon } = await import('./hilfen/fakedom.mjs');
  const aufraeumen = installiereFakeDom();
  try {
    const { JETZT, dateien } = await import('./hilfen/beispieldaten.mjs');
    const { baueWelt } = await import('../js/welt.js');
    const { speicherDatenbank } = await import('../js/speicher.js');
    const { schrittAnsicht } = await import('../js/ablauf.js');
    const welt = baueWelt({ pfade: dateien(), jetzt: JETZT });
    const e = [...welt.eintraege.values()].find((x) => x.head.get('Kind') === 'test');
    const z = { phase: 'bereit', fehler: null, ohneNetz: false, letzter: { geprueft: JETZT }, naechster: null };
    const r = await schrittAnsicht(welt, z, { db: speicherDatenbank() }, { id: e.id, schritt: 99 });
    assert.match(r.inhalt.map((n) => textVon(n)).join(' '), /Step not found.*has steps 1 to \d+\./s);
  } finally {
    aufraeumen();
  }
});
