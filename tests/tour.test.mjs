// Introduction tour (GTO-1, GTO-4): once by itself, again on request, after an update only what is new; every step
// finds its element and keeps to the limits of GTO-2.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const { TOUR_KEY, tourState } = await import('../js/tourstate.js');
const { tourSteps } = await import('../js/toursteps.js');
const { parsePo } = await import('../tools/catalog.mjs');

const store = (values = new Map()) => ({ values, getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) });
const steps = tourSteps();
const ids = (tour) => tour.steps.map((s) => s.id);
const open = (s, list = steps) => tourState(s, TOUR_KEY, list);

test('the first start shows the whole tour once', () => {
  const s = store();
  const first = open(s).automatic();
  assert.equal(first.kind, 'first');
  assert.deepEqual(ids(first), ids({ steps }));
  open(s).finish();
  assert.equal(open(s).automatic().kind, 'none');
});

test('a tour that was not finished goes on where it stopped', () => {
  const s = store();
  const state = open(s);
  state.automatic();
  state.mark(steps[0]);
  const next = open(s).automatic();
  assert.equal(next.kind, 'first');
  assert.equal(next.start, 1);
});

test('Help shows the whole tour again', () => {
  const s = store();
  open(s).finish();
  assert.deepEqual(ids(open(s).replay()), ids({ steps }));
  assert.equal(open(s).automatic().kind, 'none');
});

test('after an update only the new steps show, at most three', () => {
  const s = store();
  open(s).finish();
  const added = ['a', 'b', 'c', 'd'].map((id) => ({ id, target: 'main', title: id, body: id }));
  const one = open(s, [...steps, added[0]]).automatic();
  assert.equal(one.kind, 'new');
  assert.deepEqual(ids(one), ['a']);
  assert.deepEqual(ids(open(s, [...steps, ...added]).automatic()), ['b', 'c', 'd']);
});

test('not allowed, unreadable or unwritable state: no tour by itself', () => {
  assert.equal(open(store()).automatic(false).kind, 'none');
  assert.equal(open(store(new Map([[TOUR_KEY, '{broken']]))).automatic().kind, 'none');
  assert.equal(open({ getItem: () => null, setItem: () => { throw new Error('full'); } }).automatic().kind, 'none');
  assert.equal(open(null).automatic().kind, 'none');
});

test('at most five steps with short sentences, each pointing at an element of the page', async () => {
  assert.ok(steps.length <= 5);
  assert.equal(new Set(ids({ steps })).size, steps.length);
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const step of steps) {
    const area = /data-bereich="(\w+)"/.exec(step.target)?.[1];
    assert.ok(area && html.includes(`data-bereich="${area}"`), step.target);
  }
  const german = new Map(parsePo(await readFile(new URL('../po/de.po', import.meta.url), 'utf8')).map((e) => [e.id, e.strings[0]]));
  const english = (await readFile(new URL('../js/toursteps.js', import.meta.url), 'utf8')).matchAll(/body: t\('([^']+)'\)/g);
  const bodies = [...english].map((m) => m[1]);
  assert.equal(bodies.length, steps.length);
  for (const body of bodies.flatMap((b) => [b, german.get(b)])) {
    assert.ok(body.length <= 130, body);
    for (const sentence of body.split(/(?<=[.!?]) /)) assert.ok(sentence.split(/\s+/).length <= 15, sentence);
  }
});
