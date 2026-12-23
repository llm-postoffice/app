// Shared blocks for the files of a form: a shelf that loads each file once, recordings to compare, pictures on the whole
// screen and a row for everything else. No assumption about the page around them. Sounds and films play from blob:
// addresses the page makes itself (media-src blob: in index.html), pictures show as data: addresses. No Web Audio:
// decoding two recordings completely can take hundreds of MiB.
import { bytesZuBasis, dataAdresse, groessenWort, textVon } from './anhaenge.js';
import { speichereAnhang, TEXT_ANZEIGE_MAX } from './anhaengeansicht.js';
import { el, ico } from './dom.js';
import { loadFormFile } from './formfiles.js';
import { LANGUAGE, t } from './i18n.js';
import { knopf } from './karten.js';

/** Loads the files of a form, each once, keeps their addresses and the players. release() lets go of all of it. */
export class MediaShelf {
  #loaded = new Map();
  #urls = [];
  #players = new Set();
  #round = 0;

  constructor({ holder, createUrl = (blob) => URL.createObjectURL(blob), revokeUrl = (url) => URL.revokeObjectURL(url) }) {
    Object.assign(this, { holder, createUrl, revokeUrl });
  }

  /**
   * { ok: true, bytes, type, url? } or { ok: false, art } as anhangholer.js names it (and 'missing'). Pictures get a data:
   * address, sounds and films a blob: address. A failure is not kept, so the next call tries again.
   */
  load(file) {
    const key = JSON.stringify([file.name, file.parts.map((p) => p.sha)]);
    let known = this.#loaded.get(key);
    if (!known) {
      known = this.#fetch(file, this.#round);
      this.#loaded.set(key, known);
      known.then((r) => { if (!r.ok && this.#loaded.get(key) === known) this.#loaded.delete(key); });
    }
    return known;
  }

  async #fetch(file, round) {
    if (!file.missing && !this.holder) return { ok: false, art: 'netz' };
    let r;
    // The holder answers the expected failures; anything else (storage) ends as one sentence too
    try { r = await loadFormFile(this.holder, file); } catch { return { ok: false, art: 'other' }; }
    if (!r.ok) return r;
    if (round !== this.#round) return { ok: false, art: 'other' };   // released meanwhile: make no address
    if (file.kind === 'image') return { ...r, url: dataAdresse(r.type, bytesZuBasis(r.bytes)) };
    if (file.kind !== 'audio' && file.kind !== 'video') return r;
    const url = this.createUrl(new Blob([r.bytes], { type: r.type }));
    this.#urls.push(url);
    return { ...r, url };
  }

  /** Takes an audio or video element into care: only one of them plays at a time, and release() stops it. */
  adopt(player) {
    this.#players.add(player);
    // The event of a player that was stopped again in the meantime counts for nothing
    player.addEventListener('play', () => { if (!player.paused) this.silence(player); });
  }

  /** Pauses every player but `except`. */
  silence(except = null) {
    for (const player of this.#players) if (player !== except && !player.paused) player.pause();
  }

  release() {
    this.#round += 1;
    this.silence();
    for (const url of this.#urls) this.revokeUrl(url);
    this.#urls = [];
    this.#loaded.clear();
    this.#players.clear();
  }
}

const SENTENCES = {
  netz: () => t('Offline. What you answer stays saved.'),
  local: () => t('This file stayed on the computer the form comes from.'),
  missing: () => t('This file is not with the entry.'),
  token: () => t('Without a valid token the app cannot load the file. Enter a new one under More.'),
  anmeldung: () => t('You are not signed in on this device.'),
  limit: () => t('GitHub takes no more requests right now. Try again in a few minutes.'),
  verboten: () => t('GitHub does not let your token read this file.'),
  'nicht-gefunden': () => t('GitHub cannot find the file. Sync under More, then try again.'),
  'zu-gross': () => t('The file is too large for the app. Open it on the computer.'),
  antwort: (r) => t('GitHub answers with status {status}. Try again later.', { status: r.status ?? '?' }),
  play: () => t('This file cannot be played here.'),
  picture: () => t('This picture cannot be shown.'),
  other: () => t('The file could not be loaded.'),
};

/** One sentence in the place of the file, with Retry; `named` puts the file name above it. */
function failure(file, result, retry, named = true) {
  const art = result.art === 'missing' && file.missing === 'local' ? 'local' : result.art;
  return el('div', { class: 'media-error', role: 'status' }, named ? el('p', { class: 'media-name' }, file.name) : null,
    el('p', {}, (SENTENCES[art] ?? SENTENCES.other)(result)), knopf(t('Retry'), { an: retry }));
}

const loading = (file) => el('p', { class: 'neben', role: 'status' }, t('Loading {name}', { name: file.name }));

const captionOf = (file) => (file.node.caption ?? '').trim();
/** A or B where the form names its files so, else their place: 1, 2. */
const markOf = (file, i) => file.node.mark ?? (/^[A-Z]$/.test(captionOf(file)) ? captionOf(file) : String(i + 1));

const next = (target, name) => new Promise((resolve) => { target.addEventListener(name, resolve, { once: true }); });

const clock = (seconds) => {
  const s = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * One line per recording: mark, Play or Pause, time and slider. A tap on another recording while one plays goes on there at
 * the same position; with nothing playing it starts where the last one was, from the start if it is shorter than that.
 */
export function audioGroup(files, shelf) {
  let last = null;     // the recording heard last
  let wanted = null;   // the recording a start is under way for
  let turn = 0;        // every tap overtakes the one before
  const tracks = [];
  const playing = () => tracks.find((x) => x.audio.paused === false);

  async function press(track) {
    const mine = ++turn;
    const again = wanted === track;
    wanted = null;
    const { audio } = track;
    if (audio.paused === false) { audio.pause(); return; }
    if (again) return;   // a second tap before it started takes the first one back
    const from = playing() ?? last;
    const position = from ? from.audio.currentTime : 0;
    wanted = track;
    if (audio.readyState < 1) await next(audio, 'loadedmetadata');
    if (mine !== turn) return;
    const sought = next(audio, 'seeked');
    audio.currentTime = position < audio.duration ? position : 0;
    await sought;
    if (mine !== turn) return;
    wanted = null;
    last = track;
    const started = audio.play();
    shelf.silence(audio);   // the other one stops only now, so there is no gap
    try { await started; } catch { track.paint(); }   // the browser refused: the button says Play again
  }

  const rows = files.map((file, i) => {
    const mark = markOf(file, i);
    const audio = el('audio', { preload: 'auto' });
    const button = el('button', { type: 'button', class: 'sound-button', disabled: true }, ico('play_arrow-f', 'when-paused'), ico('pause-f', 'when-playing'));
    const slider = el('input', { type: 'range', name: `position-${file.name}`, min: '0', max: '0', step: '0.01', value: '0', disabled: true, 'aria-label': t('Position in {mark}', { mark }) });
    const time = el('span', { class: 'sound-time' }, '');
    const line = el('div', { class: 'sound-line' }, el('span', { class: 'buchstabe' }, mark), button, el('div', { class: 'sound-course' }, slider, time));
    const caption = captionOf(file) && captionOf(file) !== mark ? el('p', { class: 'neben' }, captionOf(file)) : null;
    const note = el('div', {});
    const track = { audio };
    track.paint = () => {
      const on = audio.paused === false;
      button.className = on ? 'sound-button playing' : 'sound-button';
      button.setAttribute('aria-label', on ? t('Pause {mark}', { mark }) : t('Play {mark}', { mark }));
      const length = Number.isFinite(audio.duration) ? audio.duration : 0;
      slider.setAttribute('max', String(length));
      slider.value = String(audio.currentTime || 0);
      time.textContent = `${clock(audio.currentTime)} / ${clock(length)}`;
      slider.setAttribute('aria-valuetext', time.textContent);
    };
    const load = async () => {
      line.hidden = false;
      note.replaceChildren();
      button.disabled = true;
      const r = await shelf.load(file);
      if (!r.ok) {
        line.hidden = true;
        note.replaceChildren(failure(file, r, load));
        return;
      }
      audio.setAttribute('src', r.url);
      button.disabled = false;
      slider.disabled = false;
    };
    tracks.push(track);
    shelf.adopt(audio);
    for (const name of ['play', 'pause', 'ended', 'timeupdate', 'seeked', 'loadedmetadata', 'durationchange']) audio.addEventListener(name, track.paint);
    audio.addEventListener('error', () => {
      line.hidden = true;
      note.replaceChildren(failure(file, { art: 'play' }, load));
    });
    button.addEventListener('click', () => press(track));
    slider.addEventListener('input', () => {
      audio.currentTime = Number(slider.value);
      if (!playing()) last = track;
    });
    track.paint();
    load();
    return el('div', { class: 'sound' }, line, caption, note, audio);
  });
  return el('div', { class: 'sounds' }, rows);
}

/**
 * A dialog over the whole screen with one picture at a time, its mark and one button per picture; a tap on the picture
 * shows the next one in the same place, and in original size the part in view stays. The caller appends it and calls
 * showModal(). Back closes it: on `close` it removes itself and calls onClose.
 */
export function pictureViewer({ files, shelf, start = 0, onClose }) {
  let at = start;
  const marks = files.map(markOf);
  const mark = el('span', { class: 'buchstabe' });
  const caption = el('span', { class: 'picture-caption' });
  // All pictures lie on top of each other, so a switch needs no loading and the scroll position stays
  const slots = files.map(() => el('div', {}));
  const stage = el('div', { class: 'picture-stage' }, slots);
  const picks = marks.map((m) => el('button', { type: 'button', class: 'tonal', 'aria-label': t('Picture {mark}', { mark: m }) }, m));
  const show = (i) => {
    at = i;
    slots.forEach((slot, n) => { slot.className = n === at ? 'picture-slot shown' : 'picture-slot'; });
    picks.forEach((pick, n) => pick.setAttribute('aria-pressed', String(n === at)));
    mark.textContent = marks[at];
    caption.textContent = captionOf(files[at]) === marks[at] ? '' : captionOf(files[at]);
  };
  files.forEach((file, i) => {
    const load = async () => {
      slots[i].replaceChildren(loading(file));
      const r = await shelf.load(file);
      if (!r.ok) { slots[i].replaceChildren(failure(file, r, load)); return; }
      const picture = el('img', { src: r.url, alt: t('Picture {mark}', { mark: marks[i] }) });
      picture.addEventListener('click', () => show((i + 1) % files.length));
      picture.addEventListener('error', () => slots[i].replaceChildren(failure(file, { art: 'picture' }, load)));
      slots[i].replaceChildren(picture);
    };
    picks[i].addEventListener('click', () => show(i));
    load();
  });
  const full = knopf(t('Original size'), { klasse: 'text picture-full' });
  full.setAttribute('aria-pressed', 'false');
  full.addEventListener('click', () => {
    const on = full.getAttribute('aria-pressed') !== 'true';
    full.setAttribute('aria-pressed', String(on));
    stage.className = on ? 'picture-stage full' : 'picture-stage';
  });
  const close = el('button', { type: 'button', class: 'symbol', 'aria-label': t('Close') }, ico('arrow_back'));
  const dialog = el('dialog', { class: 'picture-view', 'aria-label': t('Pictures') },
    el('div', { class: 'picture-head' }, close, mark, caption), stage,
    el('div', { class: 'picture-foot' }, el('div', { class: 'picture-picks' }, picks), full));
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose?.();
  });
  show(at);
  return dialog;
}

/** Text and film of a loaded file; nothing for the other kinds, they can only be saved. */
function contentOf(file, result, shelf, retry) {
  if (file.kind === 'video') {
    const video = el('video', { src: result.url, controls: true, playsinline: true, preload: 'metadata' });
    video.addEventListener('error', () => video.replaceWith(failure(file, { art: 'play' }, retry, false)));
    shelf.adopt(video);
    return [video];
  }
  if (file.kind !== 'text') return [];
  const text = textVon(result.bytes);
  if (text === null) return [el('p', { class: 'neben' }, t('This file is not text. Save it to open it.'))];
  const shown = text.length > TEXT_ANZEIGE_MAX ? text.slice(0, TEXT_ANZEIGE_MAX) : text;
  return [el('pre', { class: 'anhang-text' }, shown),
    shown === text ? null : el('p', { class: 'neben' }, t('Shortened: the first {count} characters. Save the file for the rest.', { count: TEXT_ANZEIGE_MAX.toLocaleString(LANGUAGE) }))];
}

/** A file that is neither picture nor recording: name, size and Save; text and films show right away. */
export function fileRow(file, shelf) {
  const content = el('div', { class: 'file-content' });
  const message = el('p', { class: 'neben', role: 'status' }, '');
  const eager = Boolean(file.missing) || file.kind === 'text' || file.kind === 'video';
  const show = async () => {
    content.replaceChildren(loading(file));
    const r = await shelf.load(file);
    content.replaceChildren(...(r.ok ? contentOf(file, r, shelf, show).filter(Boolean) : [failure(file, r, show, false)]));
  };
  const save = async () => {
    message.textContent = '';
    const r = await shelf.load(file);
    if (!r.ok) { content.replaceChildren(failure(file, r, eager ? show : save, false)); return; }
    if (!eager) content.replaceChildren();
    const saved = await speichereAnhang(null, { name: file.name, typ: r.type }, bytesZuBasis(r.bytes));
    message.textContent = saved === 'ok' ? t('Saved.') : t('Saving did not work. Try again.');
  };
  const row = el('div', { class: 'file-row' },
    el('p', { class: 'media-name' }, file.name), file.missing ? null : el('p', { class: 'neben' }, groessenWort(file.size)),
    content, file.missing ? null : knopf(t('Save'), { symbol: 'download', an: save }), message);
  if (eager) show();
  return row;
}
