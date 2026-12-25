import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LESART, abgleichen } from '../js/abgleich.js';
import { DeadlineError, TRIES, fetchWithDeadline, withRetries } from '../js/deadline.js';
import { schlangeZeile, sendungZustand } from '../js/ansichtstexte.js';
import { ladeWelt, zustandVon } from '../js/welt.js';
import { finde } from '../js/zustand.js';
import { aufbau } from './hilfen/schreiber.mjs';

const hang = () => new Promise(() => {});
const method = (init) => init?.method ?? 'GET';
const queue = (a) => a.db.alle('schlange');
const commits = (a) => a.q.protokoll.filter((p) => p.url.endsWith('/git/commits') && p.methode === 'POST');

/**
 * A send setup whose requests can be made to hang: `lose(url, init)` returns 'hang' (never reaches GitHub), 'lost' (GitHub
 * does it, the answer never comes) or null. The answer to an entry that a test judges is the question r2d4vn.
 */
async function setup({ schreiber = {}, lose = () => null } = {}) {
  let inner;
  const fetch = async (url, init) => {
    const how = lose(url, init);
    if (how === 'hang') return hang();
    if (how === 'lost') { await inner(url, init); return hang(); }
    return inner(url, init);
  };
  const a = await aufbau({ schreiber: { fetch, ms: 20, ...schreiber } });
  inner = a.q.fetch;
  return a;
}

test('a request without an answer is aborted after the deadline, and only that is tried again', async () => {
  let aborted = false;
  const silent = (url, init) => { init.signal.addEventListener('abort', () => { aborted = true; }); return hang(); };
  await assert.rejects(fetchWithDeadline(silent, 'u', {}, { ms: 5 }), DeadlineError);
  assert.ok(aborted);
  const body = async () => ({ ok: true, status: 200, headers: new Headers(), json: hang });
  await assert.rejects(fetchWithDeadline(body, 'u', {}, { ms: 5 }), DeadlineError, 'headers alone are no answer');

  let calls = 0;
  await assert.rejects(withRetries(async () => { calls++; throw new DeadlineError(5); }), DeadlineError);
  assert.equal(calls, TRIES);
  calls = 0;
  await assert.rejects(withRetries(async () => { calls++; throw new TypeError('offline'); }), TypeError);
  assert.equal(calls, 1);
});

test('a sync whose request hangs once goes on with the next try', async () => {
  const a = await aufbau();
  let hung = false;
  const fetch = (url, init) => { if (!hung) { hung = true; return hang(); } return a.q.fetch(url, init); };
  const r = await abgleichen({ fetch, db: a.db, quelle: a.quelle, ms: 20 });
  assert.equal(r.art, 'unveraendert');
});

test('with a state read by an older rule an answer does not wait for the sync', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  let syncs = 0;
  const a = await aufbau({ schreiber: { abgleich: async () => { syncs++; await slow; return { ok: true }; } } });
  const state = await a.db.lies('baum', 'stand');
  await a.db.schreibe('baum', { ...state, lesart: LESART - 1 });
  const before = a.q.zaehler.graphql;
  await a.schreiber.antworten('r2d4vn', { wahl: 'B' });
  a.uhrwerk.jetzt += 10_001;
  await a.schreiber.lauf();   // returns although the sync never ended
  assert.equal(commits(a).length, 1);
  assert.equal((await queue(a))[0].zustand, 'gesendet');
  assert.equal(syncs, 1, 'the sync runs beside it');
  assert.equal(a.q.zaehler.graphql, before, 'only the sync of the setup: the check loads no batch');
  const world = await ladeWelt(a.db, a.uhrwerk.jetzt);
  const entry = finde(world.eintraege, 'r2d4vn');
  assert.match(zustandVon(world, entry, world.buch.zustand(entry)).text, /^Gesendet um /, 'not “waiting for your answer” while the sync runs');
  release();
  await a.schreiber.nachlauf;
});

test('a hanging check of the entry ends with a reason in the line and goes out with the next attempt', async () => {
  let dead = true;
  const a = await setup({ lose: (url) => (dead && url.includes('/git/trees/') ? 'hang' : null) });
  await a.schreiber.antworten('r2d4vn', { wahl: 'B' });
  await a.sende();
  const [s] = await queue(a);
  assert.equal(s.zustand, 'liegt');
  assert.match(s.grund, /GitHub/);
  assert.ok(s.nichtVor > a.uhrwerk.jetzt);
  assert.equal(s.schritt, undefined);
  assert.equal(commits(a).length, 0);
  dead = false;
  await a.sende(60_000);
  assert.equal(commits(a).length, 1);
  assert.deepEqual(await queue(a), []);
});

test('a lost answer to the move of the branch writes nothing twice', async () => {
  let once = true;
  const a = await setup({ lose: (url, init) => (once && method(init) === 'PATCH' ? (once = false, 'lost') : null) });
  await a.schreiber.antworten('r2d4vn', { wahl: 'B' });
  await a.sende();
  assert.equal(commits(a).length, 1);
  assert.deepEqual(await queue(a), []);
});

test('a move of the branch that never arrived is made again', async () => {
  let once = true;
  const a = await setup({ lose: (url, init) => (once && method(init) === 'PATCH' ? (once = false, 'hang') : null) });
  await a.schreiber.antworten('r2d4vn', { wahl: 'B' });
  await a.sende();
  assert.deepEqual(await queue(a), []);
});

test('the line of a submission names its step and how far it is', async () => {
  const seen = [];
  let a;
  a = await aufbau({ schreiber: { beiAenderung: () => { if (a) void queue(a).then(([s]) => { if (s?.zustand === 'sendet') seen.push(sendungZustand(s).text, schlangeZeile(s).text); }); } } });
  await a.schreiber.antworten('r2d4vn', { wahl: 'B' });
  await a.sende();
  const all = seen.join('\n');
  assert.match(all, /Schritt 1 von 3: Eintrag prüfen/);
  assert.match(all, /Schritt 2 von 3: Datei 1 von 2 hochladen/);
  assert.match(all, /Schritt 3 von 3: speichern/);
  assert.match(all, /Antwort „B“ · Senden, Schritt 1 von 3/, 'the line on the card in a list');
});

test('after a conflict the sync runs once', async () => {
  let syncs = 0;
  const a = await aufbau({ schreiber: { abgleich: async () => { syncs++; return { ok: true }; } } });
  await a.schreiber.antworten('r2d4vn', { wahl: 'B' });
  await a.sende();
  syncs = 0;
  await a.schreiber.antworten('r2d4vn', { wahl: 'A' });   // the stored state still shows the question as open
  await a.sende();
  assert.ok((await queue(a)).some((s) => s.zustand === 'konflikt'));
  assert.equal(syncs, 1);
});
