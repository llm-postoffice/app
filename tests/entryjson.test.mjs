// The JSON fields the post tool adds beyond the state (effective_status, moved, progress, body), edits of an entry and
// the probe rule, with invented entries. The same fields are compared with the tool itself in datenklon.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eintragJson } from '../js/entryjson.js';
import { parseZeit } from '../js/format.js';
import { Hauptbuch, ladeEintraege } from '../js/zustand.js';

// The first ten characters of a ULID are its time: 01M7CVDMW0 lies before 01M7D...
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ulid = (iso) => {
  let ms = parseZeit(iso);
  let out = '';
  for (let i = 0; i < 10; i++) { out = ALPHABET[ms % 32] + out; ms = Math.floor(ms / 32); }
  return `${out}0000000000000001`;
};
const head = (fields, body = 'Text.') => `# Title\n\n${fields}\n- From: session:aaaa0000, host-a, 2026-11-14T08:00Z\n\n${body}\n`;
const task = (extra = '', body) => head(`- Kind: task\n- To: project:demo${extra}`, body);

function json(files, at = '2026-11-14T12:00Z', id = 'k7m2qa') {
  const entries = ladeEintraege(files);
  return eintragJson(entries.get(id), new Hauptbuch(entries, parseZeit(at)));
}
const status = (iso, fields) => ({ [`${ulid(iso)}-status.md`]: `- By: session:bbbb1111, host-b, ${iso}\n${fields}\n` });
const note = (iso, body) => ({ [`${ulid(iso)}-addendum.md`]: `- By: session:bbbb1111, host-b, ${iso}\n\n${body}\n` });

test('a new entry: body, moved is its creation, no progress', () => {
  const e = json({ k7m2qa: { '0-entry.md': task() } });
  assert.equal(e.body, 'Text.');
  assert.equal(e.effective_status, 'open');
  assert.equal(e.moved, '2026-11-14T08:00:00+00:00');
  assert.equal(e.progress, null);
});

test('a waiting entry whose condition is met counts as open', () => {
  const e = json({ k7m2qa: { '0-entry.md': task('\n- Condition: date:2026-11-01') } });
  assert.equal(e.status, 'waiting');
  assert.equal(e.effective_status, 'open');
});

test('the newest edit is the wording; an edit from outside makes the entry external', () => {
  const edit = `# New title\n\n- By: session:bbbb1111, host-b, 2026-11-14T09:00Z\n- Trust: external\n\nNew text.\n`;
  const e = json({ k7m2qa: { '0-entry.md': task(), [`${ulid('2026-11-14T09:00Z')}-edit.md`]: edit } });
  assert.deepEqual([e.title, e.body, e.trust], ['New title', 'New text.', 'external']);
  assert.equal(e.moved, '2026-11-14T09:00:00+00:00');
});

test('a probe is dropped 24 hours after its creation', () => {
  const files = { k7m2qa: { '0-entry.md': task('\n- Labels: probe') } };
  assert.equal(json(files, '2026-11-15T07:59Z').status, 'open');
  assert.equal(json(files, '2026-11-15T08:01Z').status, 'dropped');
});

test('progress of a running claim names the host', () => {
  const claim = status('2026-11-14T11:00Z', '- Status: in_progress\n- Holder: session:bbbb1111\n- Until: 2026-11-14T23:00Z');
  const { progress } = json({ k7m2qa: { '0-entry.md': task(), ...claim } });
  assert.equal(progress.state, 'running');
  assert.match(progress.text, /^in Arbeit auf host-b seit \d\d:\d\d$/);
});

test('progress of an entry that waits for an answer of the user', () => {
  const question = head('- Kind: question\n- To: user');
  const e = json({ k7m2qa: { '0-entry.md': task('\n- Condition: answered:k7m2qb') }, k7m2qb: { '0-entry.md': question } });
  assert.deepEqual(e.progress, { state: 'answer', short: 'auf dich', text: 'wartet auf deine Antwort zu k7m-2qb', mine: true });
});

test('progress follows the trace of claude-afk and a queued job', () => {
  const verdict = note('2026-11-14T10:00Z', 'Wächter (Modell, claude-afk): PASS\n\nOrt: keine Commits.');
  const entry = { '0-entry.md': task(), ...verdict };
  assert.equal(json({ k7m2qa: entry }).progress.state, 'no_commit');
  const job = head('- Kind: task\n- To: project:demo\n- Labels: afk\n- Parent: k7m2qa', 'Rechner: host-c')
    .replace('08:00Z', '11:00Z');
  const e = json({ k7m2qa: entry, k7m2qb: { '0-entry.md': job } });
  assert.deepEqual([e.progress.state, e.progress.text], ['queued', 'eingereiht für host-c']);
  assert.equal(e.moved, '2026-11-14T11:00:00+00:00');
});
