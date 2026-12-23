// The fields of a form as things to tap (js/fields.js): every kind, taking a choice back, keyboard, locked, proposals,
// foreign text stays text.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fieldList } from '../js/fields.js';
import { FIELDS, fieldValues, parseForm, setField } from '../js/form.js';
import { installiereFakeDom, suche } from './hilfen/fakedom.mjs';
import { MIXED } from './hilfen/formdaten.mjs';

after(installiereFakeDom());

const positions = (nodes) => nodes.flatMap((n, i) => (FIELDS.includes(n.kind) ? [i] : []));

/** The list for a form; `state()` are the values setField() gives for everything reported so far. */
function list(text, options = {}) {
  let nodes = parseForm(text);
  const reported = [];
  const tree = fieldList(nodes, positions(nodes), { onChange: (i, value) => { reported.push([i, value]); nodes = setField(nodes, i, value); }, ...options });
  return { tree, reported, state: () => fieldValues(nodes) };
}

const roles = (tree, role) => suche(tree, `[role="${role}"]`);
const marked = (items) => items.map((x) => x.getAttribute('aria-checked'));
const tabs = (items) => items.map((x) => x.getAttribute('tabindex'));
function key(node, name) {
  let prevented = false;
  for (const f of node.horcher.keydown ?? []) f({ key: name, preventDefault: () => { prevented = true; } });
  return prevented;
}

const TAKT = '( ) eins\n( ) zwei\n( ) drei\n';

test('radio buttons of one group are one radio group; a second tap takes the choice back', async () => {
  const f = list(TAKT);
  assert.equal(roles(f.tree, 'radiogroup').length, 1);
  const rows = roles(f.tree, 'radio');
  assert.equal(rows.length, 3);
  await rows[1].klick();
  assert.deepEqual(marked(rows), ['false', 'true', 'false']);
  assert.deepEqual(f.state(), [false, true, false]);
  await rows[2].klick();
  assert.deepEqual(f.state(), [false, false, true]);
  await rows[2].klick();
  assert.deepEqual(marked(rows), ['false', 'false', 'false']);
  assert.deepEqual(f.state(), [false, false, false]);
});

test('two groups of radio buttons stay apart', () => {
  const f = list('( ) a\n( ) b\n\nText\n( ) c\n( ) d\n');
  assert.deepEqual(roles(f.tree, 'radiogroup').map((g) => roles(g, 'radio').length), [2, 2]);
});

test('check boxes are rows of their own with a box and a tick', async () => {
  const f = list('[ ] eins\n[x] zwei\n');
  const rows = roles(f.tree, 'checkbox');
  assert.deepEqual(marked(rows), ['false', 'true']);
  assert.equal(suche(rows, '.box').length, 2);
  await rows[0].klick();
  await rows[1].klick();
  assert.deepEqual(marked(rows), ['true', 'false']);
  assert.deepEqual(f.state(), [true, false]);
});

test('a choice is a row of buttons that reports the option itself; a second tap takes it back', async () => {
  const f = list('? Klarer: A | B (Vorschlag) | kein Unterschied\n');
  const buttons = roles(f.tree, 'radio');
  assert.deepEqual(buttons.map((b) => b.tag), ['button', 'button', 'button']);
  assert.equal(buttons[1].textContent, 'BVorschlag');
  await buttons[1].klick();
  assert.deepEqual(f.state(), ['B (Vorschlag)']);
  await buttons[1].klick();
  assert.deepEqual(f.state(), ['']);
});

test('a text field has its label, a name for the redraw, and reports what is typed', () => {
  const f = list('> Notiz: erste\n>| zweite\n');
  const [area] = suche(f.tree, 'textarea');
  assert.match(area.getAttribute('name'), /^field-[0-9]+$/);
  assert.equal(area.textContent, 'erste\nzweite');
  assert.equal(suche(f.tree, 'label')[0].textContent.startsWith('Notiz'), true);
  area.value = 'neu';
  area.dispatchEvent(new Event('input'));
  assert.deepEqual(f.state(), ['neu']);
});

test('keyboard: Tab reaches one row, arrows choose the neighbour, Space and Enter act like a tap', () => {
  const f = list(TAKT);
  const rows = roles(f.tree, 'radio');
  assert.deepEqual(tabs(rows), ['0', '-1', '-1']);
  assert.equal(key(rows[0], 'ArrowDown'), true);
  assert.deepEqual(marked(rows), ['false', 'true', 'false']);
  assert.deepEqual(tabs(rows), ['-1', '0', '-1']);
  key(rows[1], 'ArrowUp');
  key(rows[0], 'ArrowUp');
  assert.deepEqual(f.state(), [false, false, true]);
  key(rows[2], ' ');
  assert.deepEqual(f.state(), [false, false, false]);
  key(rows[1], 'Enter');
  assert.deepEqual(f.state(), [false, true, false]);
  assert.equal(key(rows[1], 'Tab'), false);
});

test('keyboard: check boxes toggle with Space; buttons of a choice leave Space to the browser', () => {
  const f = list('[ ] eins\n? Wahl: A | B\n');
  const [box] = roles(f.tree, 'checkbox');
  key(box, ' ');
  assert.deepEqual(f.state(), [true, '']);
  const [a, b] = roles(f.tree, 'radio');
  assert.equal(key(a, ' '), false);
  key(a, 'ArrowRight');
  assert.deepEqual(f.state(), [true, 'B']);
  assert.deepEqual(tabs([a, b]), ['-1', '0']);
});

test('locked: everything says aria-disabled and nothing is reported', async () => {
  const f = list(MIXED, { locked: true });
  const items = [...roles(f.tree, 'radio'), ...roles(f.tree, 'checkbox'), ...suche(f.tree, 'textarea')];
  assert.ok(items.length > 6);
  for (const item of items) {
    assert.equal(item.getAttribute('aria-disabled'), 'true');
    await item.klick();
    key(item, ' ');
    key(item, 'ArrowDown');
    item.dispatchEvent(new Event('input'));
  }
  assert.deepEqual(f.reported, []);
  assert.equal(suche(f.tree, 'textarea')[0].hasAttribute('readonly'), true);
  // the saved answer still shows
  assert.equal(marked(roles(f.tree, 'checkbox')).join(), 'false,true');
});

test('a marker of a proposal at the end is shown as the chip Vorschlag', () => {
  for (const marker of ['proposal', 'recommended', 'Vorschlag', 'Empfehlung']) {
    const f = list(`( ) fünf Minuten (${marker})\n`);
    const [row] = roles(f.tree, 'radio');
    assert.equal(suche(row, '.chip-rat')[0]?.textContent, 'Vorschlag', marker);
    assert.equal(row.textContent, 'fünf MinutenVorschlag', marker);
  }
  const [plain] = roles(list('( ) der (Vorschlag) in der Mitte\n').tree, 'radio');
  assert.equal(plain.textContent, 'der (Vorschlag) in der Mitte');
  assert.equal(suche(plain, '.chip-rat').length, 0);
});

test('foreign text stays text', () => {
  const f = list('( ) <b>fett</b>\n[ ] <b>x</b>\n? <b>frage</b>: <b>a</b> | b\n> <b>feld</b>: <b>wert</b>\n');
  assert.equal(suche(f.tree, 'b').length, 0);
  assert.equal(roles(f.tree, 'radio')[0].textContent, '<b>fett</b>');
  assert.equal(suche(f.tree, 'textarea')[0].textContent, '<b>wert</b>');
});

test('the groups carry the given name', () => {
  const f = list(TAKT, { label: 'Takt' });
  assert.equal(roles(f.tree, 'radiogroup')[0].getAttribute('aria-label'), 'Takt');
});
