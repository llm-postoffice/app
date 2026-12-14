// A field that gets the focus while an automatic redraw is waiting must not be replaced (anzeigen.js). The focus is set
// between the start of the redraw and the moment it writes to the page, in the view and in the sheet.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Knoten, installiereFakeDom, textVon } from './hilfen/fakedom.mjs';
import { JETZT } from './hilfen/beispieldaten.mjs';

const field = { matches: () => true, closest: () => ({}) };
const nodes = new Map();
let cleanUp;
let show;
let address;
let login;   // what the next redraws wait for first
let k;

const node = (id) => nodes.get(id) ?? nodes.set(id, new Knoten('div')).get(id);

before(async () => {
  cleanUp = installiereFakeDom();
  globalThis.history ??= { state: null };   // the sign-in view asks how deep the history is
  Object.assign(document, { getElementById: node, querySelectorAll: () => [], activeElement: null });
  node('plakette').parentElement = { parentElement: new Knoten('a') };
  const sheet = node('blatt');
  Object.assign(sheet, { open: false, showModal() { this.open = true; }, close() { this.open = false; } });
  const anzeigen = await import('../js/anzeigen.js');
  const { parse } = await import('../js/adressen.js');
  const { speicherDatenbank } = await import('../js/speicher.js');
  k = { db: speicherDatenbank(), jetzt: () => JETZT, gehe() {}, ersetze() {}, neuZeichnen() {},
    steuerung: { anmeldung: () => login, zustand: { phase: 'bereit', fortschritt: null, fehler: null, ohneNetz: false, letzter: null, naechster: null } } };
  anzeigen.setzeKontext(k);
  show = anzeigen.anzeigen;
  address = parse;
});
after(() => cleanUp());
beforeEach(() => { document.activeElement = null; login = Promise.resolve({}); });

/** Starts an automatic redraw of `hash`, runs `meanwhile` while it waits, and lets it finish. */
async function redraw(hash, meanwhile) {
  let go;
  login = new Promise((ok) => { go = () => ok({}); });
  const running = show(address(hash), { automatisch: true });
  meanwhile();
  go();
  await running;
}
const mark = (id) => { const m = new Knoten('span'); m.textContent = 'typed here'; node(id).replaceChildren(m); };
const marked = (id) => textVon(node(id)) === 'typed here';
const focus = () => { document.activeElement = field; };

test('an automatic redraw leaves the view alone when a field got the focus meanwhile', async () => {
  await show(address('#erfassen'));
  mark('inhalt');
  await redraw('#erfassen', focus);
  assert.ok(marked('inhalt'));
  document.activeElement = null;
  await redraw('#erfassen', () => {});
  assert.ok(!marked('inhalt'), 'without focus the view is drawn again');
});

test('a field of the sheet that got the focus after the view was drawn stays too', async () => {
  await show(address('#eintrag/zzzzzz/bearbeiten'));
  mark('blatt-koerper');
  const view = node('inhalt');
  const replace = view.replaceChildren;
  view.replaceChildren = (...children) => { replace.apply(view, children); focus(); };
  try { await redraw('#eintrag/zzzzzz/bearbeiten', () => {}); } finally { view.replaceChildren = replace; }
  assert.equal(document.activeElement, field);
  assert.ok(marked('blatt-koerper'));
});

test('a navigation overtaken by an automatic redraw still appears', async () => {
  await show(address('#erfassen'));
  mark('inhalt');
  let go;
  login = new Promise((ok) => { go = () => ok({}); });
  const navigation = show(address('#wartet'));
  const automatic = show(address('#wartet'), { automatisch: true });
  focus();   // a field of the old view, still on screen
  go();
  await Promise.all([navigation, automatic]);
  assert.ok(!marked('inhalt'));
});

const token = () => node('inhalt').querySelector('input[name="token"]');

test('a redraw of the view keeps typed values and leaves its sections open or closed', async () => {
  await show(address('#anmelden'));
  token().value = 'only typed';
  for (const open of [false, true]) {
    node('inhalt').querySelector('details').open = open;
    const before = token();
    await redraw('#anmelden', () => {});
    assert.notEqual(token(), before, 'the view was drawn again');
    assert.equal(token().value, 'only typed');
    assert.equal(node('inhalt').querySelector('details').open, open);
  }
  await show(address('#wartet'));
  await show(address('#anmelden'));
  assert.equal(token().value, '', 'a newly opened view starts fresh');
});

test('a view with a draft restores itself: a discarded draft does not come back', async () => {
  await show(address('#erfassen'));
  const title = () => node('inhalt').querySelector('input[name="titel"]');
  title().value = 'discarded meanwhile';
  await redraw('#erfassen', () => {});
  assert.equal(title().value, '');
});
