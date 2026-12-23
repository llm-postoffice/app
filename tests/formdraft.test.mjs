// Drafts of half-filled forms (js/formdraft.js): save, read again, a changed form, nothing filled in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aufbau } from './hilfen/schreiber.mjs';
import { IDS, formRepo } from './hilfen/formdaten.mjs';
import { readFormDraft, saveFormDraft } from '../js/formdraft.js';
import { fieldValues, setField } from '../js/form.js';
import { formularVon, ladeWelt } from '../js/welt.js';

async function setup() {
  const a = await aufbau({ daten: formRepo() });
  const welt = await ladeWelt(a.db, a.uhrwerk.jetzt);
  const { nodes } = formularVon(welt, welt.eintraege.get(IDS.open));
  const draft = () => a.db.lies('entwuerfe', `formular/${IDS.open}`);
  return { db: a.db, nodes, draft };
}

const field = (nodes, text) => nodes.findIndex((n) => n.text === text);

test('a half-filled form is read again with its values and the question shown last', async () => {
  const { db, nodes } = await setup();
  assert.deepEqual(await readFormDraft(db, IDS.open, nodes), { nodes, at: 0, stale: false });
  const filled = setField(setField(nodes, field(nodes, 'Schärfer'), 'B'), field(nodes, 'Notiz'), 'halb fertig\nzweite Zeile');
  await saveFormDraft(db, IDS.open, filled, 2, 1234);
  const read = await readFormDraft(db, IDS.open, nodes);
  assert.deepEqual(fieldValues(read.nodes), fieldValues(filled));
  assert.equal(read.at, 2);
  assert.equal(read.stale, false);
});

test('a changed form stays empty and says that the draft is stale', async () => {
  const { db, nodes } = await setup();
  await saveFormDraft(db, IDS.open, setField(nodes, field(nodes, 'Schärfer'), 'B'), 1);
  const changed = nodes.map((n) => (n.text === 'Klarer' ? { ...n, text: 'Lauter' } : n));
  assert.deepEqual(await readFormDraft(db, IDS.open, changed), { nodes: changed, at: 0, stale: true });
});

test('the values of the form from the computer are no draft and delete one', async () => {
  const { db, nodes, draft } = await setup();
  await saveFormDraft(db, IDS.open, nodes, 1);
  assert.equal(await draft(), undefined, 'nothing filled in, although the form has preset values');
  await saveFormDraft(db, IDS.open, setField(nodes, field(nodes, 'Schärfer'), 'A'), 1);
  assert.ok(await draft());
  await saveFormDraft(db, IDS.open, nodes, 3);
  assert.equal(await draft(), undefined);
});
