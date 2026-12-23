// The files of a form (js/formfiles.js): type, parts, what is missing and loading; once through the whole way from the repo.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abgleichen, leseStand } from '../js/abgleich.js';
import { anhaengeVon, bytesZuBasis } from '../js/anhaenge.js';
import { Anhangholer } from '../js/anhangholer.js';
import { parseForm } from '../js/form.js';
import { FORM_MAX_BYTES, formFiles, loadFormFile } from '../js/formfiles.js';
import { speicherDatenbank } from '../js/speicher.js';
import { baueWelt, formularVon } from '../js/welt.js';
import { IDS, MEDIA, formRepo } from './hilfen/formdaten.mjs';
import { mockQuelle } from './hilfen/mockquelle.mjs';

const attachment = (name, groesse = 3) => ({ name, groesse, sha: name, ulid: null });
const files = (text, names) => formFiles(parseForm(text), names.map((n) => (typeof n === 'string' ? attachment(n) : n)));

test('type and kind by the extension; SVG is a plain file, never a picture', () => {
  const names = ['a.png', 'b.JPEG', 'c.avif', 'd.bmp', 'e.svg', 'f.mp3', 'g.opus', 'h.m4v', 'i.mkv', 'j.log', 'k.json', 'l.pdf', 'm'];
  const got = files(names.map((n) => `! ${n}\n`).join(''), names);
  assert.deepEqual(got.map((f) => [f.kind, f.type]), [
    ['image', 'image/png'], ['image', 'image/jpeg'], ['image', 'image/avif'], ['image', 'image/bmp'], ['file', 'application/octet-stream'],
    ['audio', 'audio/mpeg'], ['audio', 'audio/ogg'], ['video', 'video/mp4'], ['video', 'video/x-matroska'], ['text', 'text/plain'],
    ['text', 'application/json'], ['file', 'application/pdf'], ['file', 'application/octet-stream']]);
  assert.ok(got.every((f) => f.missing === null && f.parts.length === 1 && f.size === 3));
});

test('a file goes by its name without folders, one entry per line of the form', () => {
  const [file] = files('! proben/ton.wav: A\n', ['ton.wav', 'anderes.wav']);
  assert.equal(file.name, 'ton.wav');
  assert.equal(file.node.caption, 'A');
  assert.deepEqual(file.parts.map((p) => p.name), ['ton.wav']);
});

test('parts come in their order, part 10 after part 9', () => {
  const names = Array.from({ length: 12 }, (_, i) => `gross.wav.part${i + 1}of12`);
  const [file] = files('! gross.wav\n', [...names].reverse());
  assert.deepEqual(file.parts.map((p) => p.name), names);
  assert.equal(file.size, 36);
  assert.equal(file.missing, null);
});

test('gone: no attachment, a missing part, parts that do not fit, more than 16 MiB', () => {
  const gone = (names) => {
    const [file] = files('! a.wav\n', names);
    assert.deepEqual([file.missing, file.parts, file.size], ['gone', [], 0], JSON.stringify(names));
  };
  gone([]);
  gone(['b.wav']);
  gone(['a.wav.part1of3', 'a.wav.part3of3']);
  gone(['a.wav.part1of2', 'a.wav.part2of3']);
  gone(['a.wav.part1of2', 'a.wav.part1of2']);
  gone([attachment('a.wav.part1of2', FORM_MAX_BYTES), attachment('a.wav.part2of2', 1)]);
});

test('Local only: no file is looked for', () => {
  const [file] = files('Local only\n! a.wav\n', ['a.wav']);
  assert.deepEqual([file.missing, file.parts], ['local', []]);
});

test('loadFormFile joins the parts, stops at the first failure and says what is missing', async () => {
  const calls = [];
  const holder = (fail) => ({
    async inhalt(part) {
      calls.push(part.name);
      return part.name === fail ? { ok: false, art: 'netz' } : { ok: true, daten: bytesZuBasis(new TextEncoder().encode(part.name.at(-4))) };
    },
  });
  const [file] = files('! a.wav\n', ['a.wav.part3of3', 'a.wav.part1of3', 'a.wav.part2of3']);
  const loaded = await loadFormFile(holder(null), file);
  assert.deepEqual([loaded.ok, loaded.type, new TextDecoder().decode(loaded.bytes)], [true, 'audio/wav', '123']);
  calls.length = 0;
  assert.deepEqual(await loadFormFile(holder('a.wav.part2of3'), file), { ok: false, art: 'netz' });
  assert.deepEqual(calls, ['a.wav.part1of3', 'a.wav.part2of3']);
  const [missing] = files('! a.wav\n', []);
  assert.deepEqual(await loadFormFile(holder(null), missing), { ok: false, art: 'missing' });
});

test('from the repo: the sync brings form.txt, the files load in parts and are byte for byte the same', async () => {
  const q = mockQuelle({ dateien: formRepo(['open']) });
  const db = speicherDatenbank();
  await abgleichen({ fetch: q.fetch, db, quelle: { repo: 'org/daten', token: 'TESTTOKEN' } });
  const { pfade, baum } = await leseStand(db);
  const world = baueWelt({ pfade, baum });
  const entry = world.eintraege.get(IDS.open);
  const got = formFiles(formularVon(world, entry).nodes, anhaengeVon(baum, entry).filter((a) => !a.ulid));
  assert.deepEqual(got.map((f) => [f.name, f.kind, f.parts.length, f.missing]), [
    ['bild-a.png', 'image', 1, null], ['bild-b.png', 'image', 1, null], ['ton-a.wav', 'audio', 1, null], ['ton-b.wav', 'audio', 2, null]]);
  const holder = new Anhangholer({ db, fetch: q.fetch, anmeldung: async () => ({ repo: 'org/daten', token: 'TESTTOKEN' }) });
  for (const file of got) {
    const loaded = await loadFormFile(holder, file);
    assert.equal(loaded.ok, true, file.name);
    assert.deepEqual(loaded.bytes, new Uint8Array(MEDIA[file.name]), file.name);
  }
});
