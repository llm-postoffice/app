// The files of a form (js/media.js): loaded once, addresses given back, recordings switch at the same position and never
// two at once, pictures on the whole screen, one row for the rest, every kind of failure. The players are rebuilt; the test
// fires their events itself and waits for nothing but the microtasks.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { TEXT_ANZEIGE_MAX } from '../js/anhaengeansicht.js';
import { bytesZuBasis } from '../js/anhaenge.js';
import { parseForm } from '../js/form.js';
import { formFiles } from '../js/formfiles.js';
import { MediaShelf, audioGroup, fileRow, pictureViewer } from '../js/media.js';
import { Knoten, installiereFakeDom, suche } from './hilfen/fakedom.mjs';
import { MEDIA } from './hilfen/formdaten.mjs';

/** An audio or video element: play and pause fire their events later, a seek ends when the test says so. */
class Player extends Knoten {
  paused = true;
  readyState = 1;
  duration = 10;
  position = 0;
  seeks = 0;

  get currentTime() { return this.position; }
  set currentTime(value) { this.position = value; this.seeks += 1; }
  fire(name) { for (const f of this.horcher[name] ?? []) f({ target: this }); }
  play() { this.paused = false; log.push(`play ${this.name}`); queueMicrotask(() => this.fire('play')); return Promise.resolve(); }
  pause() { this.paused = true; log.push(`pause ${this.name}`); queueMicrotask(() => this.fire('pause')); }
}

let log = [];
const saved = [];
after(installiereFakeDom());
const make = document.createElement;
document.createElement = (tag) => {
  if (tag === 'audio' || tag === 'video') return new Player(tag);
  const node = make(tag);
  if (tag === 'a') Object.assign(node, { click: () => saved.push(node.getAttribute('download')), remove: () => {} });
  return node;
};
document.body = new Knoten('body');

const settle = () => new Promise((ok) => { setImmediate(ok); });

const BYTES = { ...MEDIA, 'notiz.txt': new TextEncoder().encode('<b>Zeile 1</b>\nZeile 2\n'), 'daten.bin': Uint8Array.from([0, 1, 2]) };
const attachmentsOf = (bytes) => Object.entries(bytes).map(([name, b]) => ({ name, sha: name, groesse: b.length }));
const filesOf = (names, bytes = BYTES, head = '') => formFiles(parseForm(`${head}${names.map((n) => `! ${n}`).join('\n')}\n`), attachmentsOf(bytes));

/** A holder like anhangholer.js; `fail` names the kind of failure for every file while it is set. */
function holder(bytes = BYTES) {
  const h = {
    calls: [],
    fail: null,
    async inhalt(part) {
      h.calls.push(part.sha);
      return h.fail ? { ok: false, art: h.fail, status: 500 } : { ok: true, daten: bytesZuBasis(bytes[part.sha]) };
    },
  };
  return h;
}

function shelfWith(h = holder()) {
  const made = [];
  const revoked = [];
  const shelf = new MediaShelf({ holder: h, createUrl: (blob) => { made.push(blob); return `blob:${made.length}`; }, revokeUrl: (url) => revoked.push(url) });
  return { shelf, h, made, revoked };
}

test('each file is loaded once; pictures get data: addresses, sounds blob: addresses', async () => {
  const { shelf, h, made } = shelfWith();
  const [picture, sound] = filesOf(['bild-a.png', 'ton-a.wav']);
  const [first, second] = await Promise.all([shelf.load(picture), shelf.load(picture)]);
  assert.equal(first, second);
  assert.match(first.url, /^data:image\/png;base64,/);
  const audio = await shelf.load(sound);
  await shelf.load(sound);
  assert.equal(audio.url, 'blob:1');
  assert.equal(made.length, 1);
  assert.equal(made[0].type, 'audio/wav');
  assert.deepEqual(h.calls, ['bild-a.png', 'ton-a.wav']);
});

test('release gives all addresses back and pauses; a later load starts anew', async () => {
  const { shelf, h, revoked } = shelfWith();
  const [sound] = filesOf(['ton-a.wav']);
  await shelf.load(sound);
  const player = new Player('audio');
  player.name = 'A';
  shelf.adopt(player);
  player.paused = false;
  shelf.release();
  assert.deepEqual(revoked, ['blob:1']);
  assert.equal(player.paused, true);
  assert.equal((await shelf.load(sound)).url, 'blob:2');
  assert.equal(h.calls.length, 2);
});

test('a load that ends after release makes no address', async () => {
  const { shelf, made } = shelfWith();
  const pending = shelf.load(filesOf(['ton-a.wav'])[0]);
  shelf.release();
  assert.equal((await pending).ok, false);
  assert.equal(made.length, 0);
});

/** Two recordings on a page, loaded; `audio[0]` is A. */
async function sounds(shelf = shelfWith().shelf, names = ['ton-a.wav: A', 'ton-b.wav: B']) {
  const tree = audioGroup(filesOf(names), shelf);
  await settle();
  const audio = suche(tree, 'audio');
  const buttons = suche(tree, 'button.sound-button');
  audio.forEach((a, i) => { a.name = names[i].at(-1); });
  log = [];
  const tap = async (i) => { buttons[i].klick(); await settle(); };
  const arrive = async (i) => { audio[i].fire('seeked'); await settle(); };
  const start = async (i) => { await tap(i); await arrive(i); };
  const on = () => audio.filter((a) => !a.paused).map((a) => a.name);
  return { tree, audio, buttons, tap, arrive, start, on };
}

test('each recording has its mark, a button with a name, a slider and its own player', async () => {
  const s = await sounds();
  assert.deepEqual(suche(s.tree, '.buchstabe').map((n) => n.textContent), ['A', 'B']);
  assert.deepEqual(s.buttons.map((b) => b.getAttribute('aria-label')), ['A abspielen', 'B abspielen']);
  assert.deepEqual(s.audio.map((a) => a.getAttribute('preload')), ['auto', 'auto']);
  assert.equal(suche(s.tree, 'input[type="range"]').length, 2);
  assert.deepEqual(s.audio.map((a) => a.getAttribute('src')), ['blob:1', 'blob:2']);
  const bare = audioGroup(filesOf(['ton-a.wav', 'ton-b.wav']), shelfWith().shelf);
  assert.deepEqual(suche(bare, '.buchstabe').map((n) => n.textContent), ['1', '2']);
});

test('switching goes on at the same position: seek, wait, start, then stop the first', async () => {
  const s = await sounds();
  await s.start(0);
  assert.deepEqual(s.on(), ['A']);
  assert.equal(s.buttons[0].getAttribute('aria-label'), 'A anhalten');
  s.audio[0].position = 3.2;
  await s.tap(1);
  assert.equal(s.audio[1].currentTime, 3.2);
  assert.deepEqual(s.on(), ['A'], 'A plays until B has arrived');
  log = [];
  await s.arrive(1);
  assert.deepEqual(log, ['play B', 'pause A']);
  assert.deepEqual(s.on(), ['B']);
  assert.deepEqual(s.buttons.map((b) => b.getAttribute('aria-label')), ['A abspielen', 'B anhalten']);
});

test('with nothing playing the next one starts where the last was, from the start if it is shorter', async () => {
  const s = await sounds();
  await s.start(1);
  s.audio[1].position = 4;
  await s.tap(1);
  assert.deepEqual(s.on(), []);
  await s.start(0);
  assert.equal(s.audio[0].currentTime, 4);
  await s.tap(0);
  s.audio[1].duration = 2;
  await s.start(1);
  assert.equal(s.audio[1].currentTime, 0);
});

test('quick taps: the last one counts, a second tap on a pending one takes it back, never two at once', async () => {
  const s = await sounds();
  await s.tap(0);
  await s.tap(1);
  await s.arrive(0);
  assert.deepEqual(s.on(), []);
  await s.arrive(1);
  assert.deepEqual(s.on(), ['B']);
  await s.tap(0);
  await s.tap(0);
  await s.arrive(0);
  assert.deepEqual(s.on(), ['B']);
});

test('a player started from outside stops the others, also across two groups of one shelf', async () => {
  const { shelf } = shelfWith();
  const one = await sounds(shelf);
  const two = await sounds(shelf);
  await one.start(0);
  await two.start(1);
  assert.deepEqual([...one.on(), ...two.on()], ['B']);
  await one.audio[1].play();
  await settle();
  assert.deepEqual([...one.on(), ...two.on()], ['B']);
  assert.equal(two.audio[1].paused, true);
});

test('the slider seeks and sets the position the next one starts at', async () => {
  const s = await sounds();
  const [, slider] = suche(s.tree, 'input[type="range"]');
  slider.value = '6';
  slider.dispatchEvent(new Event('input'));
  assert.equal(s.audio[1].currentTime, 6);
  await s.start(0);
  assert.equal(s.audio[0].currentTime, 6);
});

const FAILURES = {
  netz: 'Ohne Netz. Was du beantwortest, bleibt gespeichert.',
  token: 'Ohne gültiges Token',
  anmeldung: 'nicht angemeldet',
  limit: 'keine Anfragen',
  verboten: 'erlaubt deinem Token nicht',
  'nicht-gefunden': 'findet die Datei nicht',
  antwort: 'Status 500',
  'zu-gross': 'zu groß',
};

test('every failure of the holder is one sentence with Noch einmal in the place of the file; retry loads it', async () => {
  for (const [art, words] of Object.entries(FAILURES)) {
    const { shelf, h } = shelfWith();
    h.fail = art;
    const tree = audioGroup(filesOf(['ton-a.wav']), shelf);
    await settle();
    const [error] = suche(tree, '.media-error');
    assert.ok(error.textContent.includes(words), `${art}: ${error.textContent}`);
    assert.equal(suche(tree, '.sound-line')[0].hidden, true);
    const [retry] = suche(error, 'button');
    assert.equal(retry.textContent, 'Noch einmal');
    h.fail = null;
    await retry.klick();
    await settle();
    assert.equal(suche(tree, '.media-error').length, 0, art);
    assert.equal(suche(tree, '.sound-line')[0].hidden, false, art);
  }
});

test('a file that is missing or stayed at the computer says so', async () => {
  for (const [head, words] of [['', 'fehlt am Eintrag'], ['Local only\n', 'nur auf dem Rechner']]) {
    const files = filesOf(['weg.wav'], BYTES, head);
    const tree = audioGroup(files, shelfWith().shelf);
    await settle();
    assert.ok(suche(tree, '.media-error')[0].textContent.includes(words), words);
    const row = fileRow(files[0], shelfWith().shelf);
    await settle();
    assert.ok(row.textContent.includes(words), words);
    assert.equal(suche(row, 'button').filter((b) => b.textContent === 'Speichern').length, 0);
  }
});

test('storage that fails ends as a sentence, and a recording the browser cannot play too', async () => {
  const broken = new MediaShelf({ holder: { inhalt: async () => { throw new Error('quota'); } } });
  const tree = audioGroup(filesOf(['ton-a.wav']), broken);
  await settle();
  assert.match(suche(tree, '.media-error')[0].textContent, /ließ sich nicht laden/);
  const s = await sounds();
  s.audio[0].fire('error');
  assert.match(suche(s.tree, '.media-error')[0].textContent, /nicht abspielen/);
});

/** A viewer over the two pictures, loaded. */
async function viewer(options = {}) {
  const dialog = pictureViewer({ files: filesOf(['bild-a.png: A', 'bild-b.png: B']), shelf: shelfWith().shelf, ...options });
  await settle();
  const slots = () => suche(dialog, '.picture-slot');
  const shown = () => slots().findIndex((s) => s.className.includes('shown'));
  const picks = suche(dialog, '.picture-picks')[0].querySelectorAll('button');
  return { dialog, slots, shown, picks, pictures: suche(dialog, 'img') };
}

test('the picture view shows one picture with its mark; a tap on it or on a mark switches', async () => {
  const v = await viewer({ start: 1 });
  assert.equal(v.dialog.tag, 'dialog');
  assert.equal(v.pictures.length, 2);
  assert.equal(v.shown(), 1);
  assert.equal(suche(v.dialog, '.buchstabe')[0].textContent, 'B');
  await v.pictures[1].klick();
  assert.equal(v.shown(), 0);
  assert.equal(suche(v.dialog, '.buchstabe')[0].textContent, 'A');
  await v.picks[1].klick();
  assert.equal(v.shown(), 1);
  assert.deepEqual(v.picks.map((p) => p.getAttribute('aria-pressed')), ['false', 'true']);
});

test('original size is a switch that keeps the pictures in place', async () => {
  const v = await viewer();
  const [full] = suche(v.dialog, '.picture-full');
  const stage = () => suche(v.dialog, '.picture-stage')[0];
  await full.klick();
  assert.equal(full.getAttribute('aria-pressed'), 'true');
  assert.match(stage().className, /\bfull\b/);
  await v.pictures[0].klick();
  assert.match(stage().className, /\bfull\b/);
  assert.equal(suche(v.dialog, 'img')[0], v.pictures[0], 'the same elements, so the scroll position stays');
  await full.klick();
  assert.doesNotMatch(stage().className, /\bfull\b/);
});

test('closing the picture view removes it and tells the caller', async () => {
  let closed = 0;
  const v = await viewer({ onClose: () => { closed += 1; } });
  let removed = 0;
  v.dialog.remove = () => { removed += 1; };
  v.dialog.close = () => v.dialog.dispatchEvent(new Event('close'));   // what the browser does, also on Back
  await suche(v.dialog, 'button[aria-label="Schließen"]')[0].klick();
  assert.deepEqual([closed, removed], [1, 1]);
});

const saveButton = (row) => suche(row, 'button').find((b) => b.textContent === 'Speichern');

test('a text file shows as text, cut after TEXT_ANZEIGE_MAX characters', async () => {
  const row = fileRow(filesOf(['notiz.txt'])[0], shelfWith().shelf);
  await settle();
  assert.equal(suche(row, 'pre')[0].textContent, '<b>Zeile 1</b>\nZeile 2\n');
  assert.equal(suche(row, 'b').length, 0);
  const long = { 'lang.log': new TextEncoder().encode('x'.repeat(TEXT_ANZEIGE_MAX + 5)) };
  const cut = fileRow(filesOf(['lang.log'], long)[0], shelfWith(holder(long)).shelf);
  await settle();
  assert.equal(suche(cut, 'pre')[0].textContent.length, TEXT_ANZEIGE_MAX);
  assert.match(cut.textContent, /Gekürzt: die ersten 100\.000 Zeichen/);
});

test('any other file loads only for Save, and Save downloads it', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });   // the address of the download is revoked after ten seconds
  const { shelf, h } = shelfWith();
  const row = fileRow(filesOf(['daten.bin'])[0], shelf);
  await settle();
  assert.match(row.textContent, /daten\.bin3 B/);
  assert.equal(h.calls.length, 0);
  h.fail = 'netz';
  await saveButton(row).klick();
  assert.match(row.textContent, /Ohne Netz\. Was du beantwortest/);
  h.fail = null;
  await suche(row, '.media-error')[0].querySelector('button').klick();
  await settle();
  assert.deepEqual(saved, ['daten.bin']);
  assert.match(row.textContent, /Gespeichert\./);
  assert.equal(suche(row, '.media-error').length, 0);
});

test('a film is a video with controls from a blob: address', async () => {
  const film = { 'lauf.mp4': Uint8Array.from([0, 0, 0, 1]) };
  const { shelf } = shelfWith(holder(film));
  const row = fileRow(filesOf(['lauf.mp4'], film)[0], shelf);
  await settle();
  const [video] = suche(row, 'video');
  assert.equal(video.getAttribute('src'), 'blob:1');
  assert.equal(video.hasAttribute('controls'), true);
});
