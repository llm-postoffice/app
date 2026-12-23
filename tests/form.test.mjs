// The form of claude-form, rebuilt (js/form.js): every line of the format, groups, fields, answers and the way back to text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIELDS, dumpForm, fieldValues, finishedCopy, formAnswers, formQuestions, isLocalOnly, openQuestions, originOf, parseForm,
  questionAnswer, questionKey, setField, testAnswer, withValues,
} from '../js/form.js';
import { MIXED, PICTURE_DUEL, SOUND_DUEL, TEST_FORM } from './hilfen/formdaten.mjs';

const one = (line) => {
  const [node] = parseForm(line);
  const { line: number, ...rest } = node;
  assert.equal(number, 1);
  return rest;
};
const fieldAt = (nodes, text) => nodes.findIndex((n) => n.text === text);

test('one node per line of the format, in the order of the checks', () => {
  assert.deepEqual(one('# Titel'), { kind: 'h1', text: 'Titel' });
  assert.deepEqual(one('## Titel'), { kind: 'h2', text: 'Titel' });
  assert.deepEqual(one('### Titel'), { kind: 'h3', text: 'Titel' });
  assert.deepEqual(one('#### Titel'), { kind: 'p', text: '#### Titel' });
  assert.deepEqual(one('( ) Ja'), { kind: 'radio', text: 'Ja', value: false, group: 1 });
  assert.deepEqual(one('(X) Ja'), { kind: 'radio', text: 'Ja', value: true, group: 1 });
  assert.deepEqual(one('[ ] Ja'), { kind: 'check', text: 'Ja', value: false });
  assert.deepEqual(one('[x] Ja'), { kind: 'check', text: 'Ja', value: true });
  assert.deepEqual(one('? Wahl: A | (B) | (c) (d)'), { kind: 'row', text: 'Wahl', value: 'B', options: ['A', 'B', '(c) (d)'] });
  assert.deepEqual(one('? Wahl: (a (b)) | c'), { kind: 'row', text: 'Wahl', value: 'a (b)', options: ['a (b)', 'c'] });
  assert.deepEqual(one('> Feld: a: b'), { kind: 'text', text: 'Feld', value: 'a: b' });
  assert.deepEqual(one('> a:b:'), { kind: 'text', text: 'a:b', value: '' });
  assert.deepEqual(one('Finished: 2026-12-23 10:00'), { kind: 'done', text: '2026-12-23 10:00' });
  assert.deepEqual(one('Entry: t5k-9wm'), { kind: 'entry', text: 'Entry: t5k-9wm', id: 't5k-9wm' });
  for (const line of ['Local only', '**Local-only** bitte', 'nur lokal', '- LOCAL_ONLY: ja']) assert.equal(one(line).kind, 'local', line);
  assert.equal(one('local onlyx').kind, 'p');
  assert.deepEqual(one('Origin: rechner-a ~/demo/x y.txt'), { kind: 'origin', text: 'Origin: rechner-a ~/demo/x y.txt' });
  assert.deepEqual(one('! a.txt'), { kind: 'file', text: 'a.txt', caption: null, number: 0 });
  assert.deepEqual(one('! a.txt: Text: mehr'), { kind: 'file', text: 'a.txt', caption: 'Text: mehr', number: 0 });
  assert.deepEqual(one('Freier Text'), { kind: 'p', text: 'Freier Text' });
});

test('a continuation line joins the text field before it, anywhere else it is text', () => {
  const nodes = parseForm('> Notiz: eins\n>| zwei\n>|drei\n\n>| vier\n');
  assert.deepEqual(nodes.map((n) => [n.kind, n.value ?? n.text, n.line]), [['text', 'eins\nzwei\ndrei', 1], ['p', '', 4], ['p', '>| vier', 5]]);
});

test('( ) lines without a gap share a group, a blank line starts the next', () => {
  const radios = parseForm('( ) a\n( ) b\n\n( ) c\n( ) d\n').filter((n) => n.kind === 'radio');
  assert.deepEqual(radios.map((n) => n.group), [1, 1, 4, 4]);
});

test('pictures that stand together: one has no number, two and three are numbered, capital captions name them', () => {
  const pictures = (text) => parseForm(text).filter((n) => n.kind === 'file').map((n) => [n.number, n.mark ?? null]);
  assert.deepEqual(pictures('! a.png\n'), [[0, null]]);
  assert.deepEqual(pictures('! a.png: A\n'), [[0, null]]);
  assert.deepEqual(pictures('! a.png\n! b.JPG\n'), [[1, null], [2, null]]);
  assert.deepEqual(pictures('! a.png: A\n! b.svg: B\n'), [[1, 'A'], [2, 'B']]);
  assert.deepEqual(pictures('! a.png: A\n! b.webp: A\n'), [[1, null], [2, null]]);
  assert.deepEqual(pictures('! a.png: eins\n! b.png: B\n! c.png: C\n'), [[1, null], [2, null], [3, null]]);
  assert.deepEqual(pictures('! a.png: A\n\n! b.png: B\n'), [[0, null], [0, null]]);
  assert.deepEqual(pictures('! a.png\n! ton.wav\n! b.png\n'), [[0, null], [0, null], [0, null]]);
});

test('dumpForm gives the text of three forms back', () => {
  for (const text of [PICTURE_DUEL, SOUND_DUEL, MIXED]) assert.equal(dumpForm(parseForm(text)), text);
});

test('dumpForm drops space at the end of the lines of a text field and ends with one line break', () => {
  const nodes = parseForm('> Notiz:\n');
  assert.equal(dumpForm(withValues(nodes, ['a  \n'])), '> Notiz: a\n>|\n');
  assert.equal(dumpForm(nodes), '> Notiz:\n');
});

test('questions are the headings with fields; open ones have no answer', () => {
  const nodes = parseForm(MIXED);
  assert.deepEqual(formQuestions(nodes).map((q) => q.title), ['Bild-Duell', 'Ton-Duell', 'Aufräumen', 'Takt', 'Anmerkung']);
  assert.ok(formQuestions(nodes).every((q) => q.fields.every((i) => FIELDS.includes(nodes[i].kind))));
  assert.deepEqual(openQuestions(nodes), ['Bild-Duell', 'Takt']);
  const bare = parseForm('[ ] Ohne Überschrift\n## Leer\n');
  assert.deepEqual(formQuestions(bare), [{ title: '', fields: [0] }]);
  assert.deepEqual(openQuestions(bare), ['Ohne Überschrift']);
});

test('setField copies the nodes and keeps the rules of each field', () => {
  const nodes = parseForm(MIXED);
  const two = fieldAt(nodes, '2 Minuten (Vorschlag)');
  const five = fieldAt(nodes, '5 Minuten');
  const chosen = setField(setField(nodes, two, true), five, true);
  assert.deepEqual([chosen[two].value, chosen[five].value], [false, true]);
  assert.equal(setField(chosen, five, false)[five].value, false);
  assert.equal(nodes[five].value, false, 'the original stays');
  const row = fieldAt(nodes, 'Schärfer');
  assert.equal(setField(nodes, row, 'B')[row].value, 'B');
  assert.equal(setField(nodes, row, 'C')[row].value, '');
  const box = fieldAt(nodes, 'Protokoll behalten');
  assert.equal(setField(nodes, box, true)[box].value, true);
  const text = fieldAt(nodes, 'Notiz');
  assert.equal(setField(nodes, text, '  eins\r\nzwei\rdrei \r\n')[text].value, 'eins\nzwei\ndrei');
  assert.throws(() => setField(nodes, 0, true));
});

test('fieldValues and withValues read and set all fields in order', () => {
  const nodes = parseForm(MIXED);
  const values = fieldValues(nodes);
  assert.deepEqual(values, ['', 'B', false, true, false, false, 'erste Zeile\nzweite Zeile']);
  const next = withValues(parseForm(MIXED.replace('(B)', 'B').replace('[x]', '[ ]')), values);
  assert.equal(dumpForm(next), MIXED);
  assert.throws(() => withValues(nodes, values.slice(1)));
});

test('questionKey names the questions without the answers', () => {
  const nodes = parseForm(MIXED);
  assert.equal(questionKey(setField(nodes, fieldAt(nodes, 'Schärfer'), 'A')), questionKey(nodes));
  assert.notEqual(questionKey(parseForm(MIXED.replace('5 Minuten', '6 Minuten'))), questionKey(nodes));
  assert.notEqual(questionKey(parseForm(MIXED.replace('kein Unterschied', 'gleich'))), questionKey(nodes));
});

test('the answer to a question, with and without a proposal', () => {
  const nodes = parseForm(MIXED);
  assert.equal(questionAnswer(nodes), [
    'Bild-Duell: nicht beantwortet', 'Ton-Duell: Klarer: B', 'Aufräumen: Proben behalten',
    'Takt: 2 Minuten (nicht beantwortet, Vorschlag gilt)', 'Anmerkung: erste Zeile zweite Zeile', '',
  ].join('\n'));
  const chosen = setField(nodes, fieldAt(nodes, '2 Minuten (Vorschlag)'), true);
  assert.deepEqual(formAnswers(chosen)[3], { title: 'Takt', chosen: '2 Minuten', proposed: '2 Minuten', note: '' });
  assert.match(questionAnswer(chosen), /^Takt: 2 Minuten$/m);
  const both = parseForm('## Farbe\n( ) Rot (proposal)\n( ) Blau\n> Warum: egal\n');
  assert.equal(questionAnswer(both), 'Farbe: egal\n', 'a note alone stands for itself');
  assert.equal(questionAnswer(setField(both, 2, true)), 'Farbe: Blau · egal\n');
});

test('the answer to a test: proposal, sentence and a missing step', () => {
  const nodes = parseForm(TEST_FORM.replace('( ) PASS', '( ) PASS (Vorschlag)'));
  assert.deepEqual(testAnswer(nodes, [1, 2]), { missing: [2] });
  assert.deepEqual(testAnswer(nodes, [1]), { text: '1: PASS (nicht beantwortet, Vorschlag gilt)\n' });
  const second = nodes.findIndex((n, i) => i > 6 && n.text === 'FAIL');
  const failed = setField(nodes, second, true);
  assert.deepEqual(testAnswer(failed, [1, 2]), { text: '1: PASS (nicht beantwortet, Vorschlag gilt)\n2: FAIL im Formular ohne Satz\n' });
  const sentence = setField(failed, second + 1, 'Exit 1 statt 2');
  assert.deepEqual(testAnswer(sentence, [2]), { text: '2: FAIL Exit 1 statt 2\n' });
  const passed = setField(nodes, nodes.findIndex((n, i) => i > 6 && n.text === 'PASS'), true);
  assert.deepEqual(testAnswer(passed, [2]), { text: '2: PASS\n' });
});

test('typed text with CRLF comes back as continuation lines', () => {
  const nodes = parseForm('## Notiz\r\n> Text:\r\n');
  const typed = setField(nodes, 1, 'eins\r\nzwei');
  assert.equal(dumpForm(typed), '## Notiz\n> Text: eins\n>| zwei\n');
  assert.equal(fieldValues(parseForm(dumpForm(typed)))[0], 'eins\nzwei');
});

test('the copy that goes back: no Entry, files by name, one Finished line at the end', () => {
  const nodes = parseForm('## F\n! proben/a.png: A\n[x] ja\nEntry: t5k9wm\nFinished: 2026-01-01 00:00\nOrigin: rechner-a ~/demo/f.txt\n');
  assert.equal(finishedCopy(nodes, '2026-12-23 17:00'), '## F\n! a.png: A\n[x] ja\nOrigin: rechner-a ~/demo/f.txt\nFinished: 2026-12-23 17:00\n');
});

test('Local only and Origin', () => {
  const nodes = parseForm('Local only\nOrigin: rechner-a ~/demo/probe.txt\n');
  assert.equal(isLocalOnly(nodes), true);
  assert.deepEqual(originOf(nodes), { host: 'rechner-a', path: '~/demo/probe.txt' });
  assert.equal(isLocalOnly(parseForm(MIXED)), false);
  assert.equal(originOf(parseForm(MIXED)), null);
});
