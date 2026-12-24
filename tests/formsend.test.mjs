// A filled form as answer (Schreiber.formularSenden) against the mock source: one commit with form.txt, waiting without
// network, never over an answer that is there, never for an approval. Nothing goes to the network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aufbau } from './hilfen/schreiber.mjs';
import { IDS, TEST_FORM, folder, formRepo } from './hilfen/formdaten.mjs';
import { JETZT, ulid } from './hilfen/beispieldaten.mjs';
import { fieldValues, finishedCopy, parseForm, questionKey, setField } from '../js/form.js';
import { formClosedAt, formularVon, ladeWelt } from '../js/welt.js';
import { datumZeit, schlangeZeile, sendungText, sendungZustand } from '../js/ansichtstexte.js';
import { personenTreffer } from '../js/pruefen.js';

const formPath = (id) => `${folder(id)}/attachments/form.txt`;
const own = (a) => a.q.commits.filter((c) => !c.fremd);
const queue = (a) => a.db.alle('schlange');
const newPaths = (a, before) => [...a.q.dateien.keys()].filter((p) => !before.has(p));
const setup = (repo = formRepo(), options = {}) => aufbau({ daten: repo, ...options });

/** The values of the form of entry `id` with these fields set, by the text of the field and its position among equals. */
function values(a, id, ...fields) {
  let nodes = parseForm(a.q.dateien.get(formPath(id)));
  for (const [text, value, nth = 0] of fields) {
    const at = nodes.flatMap((n, i) => (n.text === text ? [i] : []))[nth];
    nodes = setField(nodes, at, value);
  }
  return fieldValues(nodes);
}

const QUESTION = [['Schärfer', 'B'], ['2 Minuten (Vorschlag)', true], ['Notiz', 'passt so']];
const passing = (a) => values(a, IDS.test, ['PASS', true, 0], ['PASS', true, 1]);
const failing = (a) => values(a, IDS.test, ['PASS', true, 0], ['FAIL', true, 1], ['Satz', 'Der Text fehlt.', 1]);
/** Another device or session writes into the repo while the sending waits. */
const status = (a, id, word) => a.q.dateien.set(`${folder(id)}/${ulid(JETZT + 5000, 9)}-status.md`, `- By: user, handy-b, 2026-11-14T13:10Z\n- Status: ${word}\n- Result: anderswo\n`);

test('a question: one commit with addendum, form.txt and status done', async () => {
  const repo = formRepo();
  repo.set(formPath(IDS.open), `Entry: t5k-9wm\n${repo.get(formPath(IDS.open))}`);
  // The clock of the server is one hour ahead: the line Finished takes the corrected time
  const a = await setup(repo, { quelle: { serverzeit: () => JETZT + 3_600_000 } });
  const before = new Set(a.q.dateien.keys());
  const original = parseForm(a.q.dateien.get(formPath(IDS.open)));
  const r = await a.schreiber.formularSenden(IDS.open, { values: values(a, IDS.open, ...QUESTION) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(a.hinweise[0].text, 'Formular zu t5k-9wm gespeichert');
  const [waiting] = await queue(a);
  assert.equal(sendungText(waiting), 'Formular');
  assert.equal(schlangeZeile(waiting).text, 'Formular noch nicht gesendet');
  const finished = datumZeit(a.uhrwerk.jetzt + 3_600_000).slice(0, 16);
  await a.sende();
  assert.equal(own(a).length, 1);
  assert.equal(own(a)[0].message, `post: answer ${IDS.open}`);
  const paths = newPaths(a, before);
  assert.equal(paths.length, 3);
  const addendum = paths.find((p) => p.endsWith('-addendum.md'));
  const id = addendum.slice(folder(IDS.open).length + 1, -'-addendum.md'.length);
  assert.match(a.q.dateien.get(addendum), /- Attachments: form\.txt\n/);
  assert.match(a.q.dateien.get(addendum), /\nBild-Duell: Schärfer: B\n/);
  assert.match(a.q.dateien.get(paths.find((p) => p.endsWith('-status.md'))), /- Status: done\n/);
  const sent = Buffer.from(a.q.dateien.get(`${folder(IDS.open)}/attachments/${id}/form.txt`)).toString('utf8');
  assert.equal(questionKey(parseForm(sent)), questionKey(original));
  assert.ok(sent.endsWith(`\nFinished: ${finished}\n`), sent);
  assert.doesNotMatch(sent, /^Entry:/m);
  assert.deepEqual(await queue(a), []);
});

test('a test with PASS closes the entry, with FAIL the follow-up task is in the same commit', async () => {
  for (const [fill, verdict, files] of [[passing, 'PASS', 3], [failing, 'FAIL', 4]]) {
    const a = await setup();
    const before = new Set(a.q.dateien.keys());
    const r = await a.schreiber.formularSenden(IDS.test, { values: fill(a) });
    assert.equal(r.ok, true, JSON.stringify(r));
    const [waiting] = await queue(a);
    assert.equal(sendungText(waiting), `Formular, ${verdict}`);
    assert.equal(schlangeZeile(waiting, { ohneNetz: true }).text, `Formular, ${verdict} noch nicht gesendet, wartet auf Netz`);
    await a.sende();
    assert.equal(own(a).length, 1, verdict);
    const paths = newPaths(a, before);
    assert.equal(paths.length, files, verdict);
    assert.ok(paths.some((p) => /\/attachments\/[0-9A-Z]{26}\/form\.txt$/.test(p)), verdict);
    const addendum = a.q.dateien.get(paths.find((p) => p.endsWith('-addendum.md')));
    assert.match(addendum, new RegExp(`- Verdict: ${verdict}\n(.*\n)*- Attachments: form\\.txt\n`));
    assert.equal(paths.some((p) => p.endsWith('0-entry.md')), verdict === 'FAIL');
  }
});

test('after FAIL a test takes no second verdict until the follow-up task is done', async () => {
  const bySteps = (a) => a.schreiber.urteilSenden(IDS.test, { text: '1: PASS\n2: FAIL Der Text fehlt.' });
  const byForm = (a) => a.schreiber.formularSenden(IDS.test, { values: failing(a) });
  for (const [name, send] of [['form', byForm], ['steps', bySteps]]) {
    const a = await setup();
    const before = new Set(a.q.dateien.keys());
    assert.equal((await send(a)).ok, true, name);
    await a.sende();
    await a.abgleich();
    const formState = async () => {
      const w = await ladeWelt(a.db, a.uhrwerk.jetzt);
      const entry = w.eintraege.get(IDS.test);
      const { state } = formularVon(w, entry);
      // The band of a locked form names a date
      if (state === 'answered') assert.ok(formClosedAt(entry), name);
      return state;
    };
    assert.equal(await formState(), 'answered', name);
    const again = await a.schreiber.formularSenden(IDS.test, { values: passing(a) });
    assert.deepEqual(again, { ok: false, fehler: 'Schon beantwortet. Nichts gesendet.' }, name);
    assert.equal(own(a).length, 1, name);
    const followUp = newPaths(a, before).find((p) => p.endsWith('0-entry.md'));
    a.q.dateien.set(`${followUp.slice(0, -'0-entry.md'.length)}${ulid(JETZT + 9000, 9)}-status.md`, '- By: user\n- Status: done\n- Result: behoben\n');
    await a.abgleich();
    assert.equal(await formState(), 'open', name);
    const next = await a.schreiber.formularSenden(IDS.test, { values: values(a, IDS.test, ['PASS', true, 1]) });
    assert.equal(next.ok, true, `${name}: ${JSON.stringify(next)}`);
  }
});

test('a test with a step without verdict sends nothing and names the step', async () => {
  const a = await setup();
  const r = await a.schreiber.formularSenden(IDS.test, { values: values(a, IDS.test, ['PASS', true, 0]) });
  assert.deepEqual(r, { ok: false, fehler: 'Für Schritt 2 fehlt noch ein Urteil. Nichts gesendet.' });
  assert.deepEqual(await queue(a), []);
});

test('without network the form waits and goes out with the next run', async () => {
  let online = false;
  const a = await setup(formRepo(), { schreiber: { amNetz: () => online } });
  await a.schreiber.formularSenden(IDS.open, { values: values(a, IDS.open, ...QUESTION) });
  await a.sende();
  const [s] = await queue(a);
  assert.equal(s.zustand, 'liegt');
  assert.equal(own(a).length, 0);
  assert.match(a.meldungen[0], /^Formular wartet auf Netz/);
  online = true;
  await a.schreiber.weckeNetz();
  await a.schreiber.nachlauf;
  assert.equal(own(a).length, 1);
  assert.deepEqual(await queue(a), []);
});

test('answered while the sending waits: a conflict, and as addendum only without form.txt', async () => {
  const a = await setup();
  await a.schreiber.formularSenden(IDS.open, { values: values(a, IDS.open, ...QUESTION) });
  status(a, IDS.open, 'done');
  await a.sende();
  const [s] = await queue(a);
  assert.equal(s.zustand, 'konflikt');
  assert.equal(s.titel, 'Schon beantwortet');
  assert.equal(sendungZustand(s).text, 'Nicht gesendet: schon beantwortet');
  assert.equal(schlangeZeile(s).text, 'nicht gesendet: schon beantwortet');
  assert.equal(own(a).length, 0);
  const before = new Set(a.q.dateien.keys());
  assert.equal(await a.schreiber.senden(s.id), true);
  await a.sende();
  const paths = newPaths(a, before);
  assert.equal(paths.length, 1);
  assert.match(paths[0], /-addendum\.md$/);
  assert.doesNotMatch(a.q.dateien.get(paths[0]), /Attachments|Answer:/);
  assert.match(a.q.dateien.get(paths[0]), /Schärfer: B/);
});

test('a returned form that arrives while the sending waits is a conflict even without status done', async () => {
  const a = await setup();
  await a.schreiber.formularSenden(IDS.open, { values: values(a, IDS.open, ...QUESTION) });
  const other = ulid(JETZT + 5000, 9);
  a.q.dateien.set(`${folder(IDS.open)}/${other}-addendum.md`, '- By: user, handy-b, 2026-11-14T13:10Z\n- Attachments: form.txt\n\nSchärfer: A\n');
  a.q.dateien.set(`${folder(IDS.open)}/attachments/${other}/form.txt`, finishedCopy(parseForm(a.q.dateien.get(formPath(IDS.open))), '2026-11-14 12:30'));
  await a.sende();
  const [s] = await queue(a);
  assert.equal(s.zustand, 'konflikt');
  assert.equal(s.grund, 'Ein ausgefülltes Formular ist schon da. Deine Antwort wurde nicht gesendet.');
  assert.equal(own(a).length, 0);
});

test('done, dropped, answered, an approval or no form: nothing is queued', async () => {
  const closed = { ok: false, fehler: 'Schon beantwortet. Nichts gesendet.' };
  const none = { ok: false, fehler: 'Zu diesem Eintrag gibt es kein Formular.' };
  const a = await setup();
  const full = values(a, IDS.open, ...QUESTION);
  assert.deepEqual(await a.schreiber.formularSenden(IDS.answered, { values: full }), closed);
  status(a, IDS.open, 'dropped');
  status(a, IDS.test, 'done');
  await a.abgleich();
  assert.deepEqual(await a.schreiber.formularSenden(IDS.open, { values: full }), closed);
  assert.deepEqual(await a.schreiber.formularSenden(IDS.test, { values: passing(a) }), closed);
  assert.deepEqual(await a.schreiber.formularSenden(IDS.approval, { values: ['A'] }), none);
  assert.deepEqual(await queue(a), []);
});

test('values for another form than the one on the device send nothing', async () => {
  const a = await setup();
  const changed = { ok: false, fehler: 'Das Formular hat sich inzwischen geändert. Nichts gesendet.' };
  assert.deepEqual(await a.schreiber.formularSenden(IDS.open, { values: ['A'] }), changed);
  const entwurf = { schluessel: `formular/${IDS.open}`, wert: { key: 'other', values: [], at: 0 } };
  assert.deepEqual(await a.schreiber.formularSenden(IDS.open, { values: values(a, IDS.open, ...QUESTION), entwurf }), changed);
  assert.deepEqual(await queue(a), []);
});

test('a secret in a text field blocks, also outside the steps of a test', async () => {
  const token = ['gh', 'p_', 'D'.repeat(36)].join('');
  const repo = formRepo();
  repo.set(formPath(IDS.test), repo.get(formPath(IDS.test)).replace(TEST_FORM, `${TEST_FORM}\n## Sonstiges\n> Anmerkung:\n`));
  const a = await setup(repo);
  for (const [id, fill] of [
    [IDS.open, values(a, IDS.open, ...QUESTION, ['Notiz', `hier ${token}`])],
    [IDS.test, values(a, IDS.test, ['PASS', true, 0], ['PASS', true, 1], ['Anmerkung', `hier ${token}`])],
  ]) {
    const r = await a.schreiber.formularSenden(id, { values: fill });
    assert.equal(r.ok, false, id);
    assert.ok(r.pruefung.geheimnisse.length, id);
    assert.ok(!JSON.stringify(r).includes(token), 'never the value');
  }
  assert.deepEqual(await queue(a), []);
});

test('the path of the line Origin raises no hint on personal data', async () => {
  const address = ['anna', 'alpha-post.de'].join('@');
  const repo = formRepo();
  repo.set(formPath(IDS.open), repo.get(formPath(IDS.open)).replace('~/demo/probe.txt', `~/demo/${address}.txt`));
  assert.ok(personenTreffer(repo.get(formPath(IDS.open))).length, 'the path alone would raise one');
  const a = await setup(repo);
  const r = await a.schreiber.formularSenden(IDS.open, { values: values(a, IDS.open, ...QUESTION) });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('Undo puts the draft back and leaves no draft of attachments', async () => {
  const a = await setup();
  const full = values(a, IDS.open, ...QUESTION);
  await a.schreiber.formularSenden(IDS.open, { values: full });
  await a.hinweise[0].rueckgaengig();
  assert.deepEqual(await queue(a), []);
  const draft = await a.db.lies('entwuerfe', `formular/${IDS.open}`);
  assert.deepEqual(draft.values, full);
  assert.equal(draft.key, questionKey(parseForm(a.q.dateien.get(formPath(IDS.open)))));
  assert.equal(await a.db.lies('entwuerfe', `anhaenge/formular/${IDS.open}`), undefined);
  // The draft of the view, with the question shown last, comes back as it was; sending it clears it first
  const entwurf = { schluessel: `formular/${IDS.open}`, wert: { key: draft.key, values: full, at: 2 } };
  const r = await a.schreiber.formularSenden(IDS.open, { values: full, entwurf });
  assert.equal(await a.db.lies('entwuerfe', `formular/${IDS.open}`), undefined);
  assert.equal(await a.schreiber.verwerfen(r.id), true);
  assert.equal((await a.db.lies('entwuerfe', `formular/${IDS.open}`)).at, 2);
  await a.sende();
  assert.equal(own(a).length, 0);
});
