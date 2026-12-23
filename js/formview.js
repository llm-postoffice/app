// The view of a claude-form form, variant B (docs/entwicklung/ansichten/formular): one question per screen with a stroke per
// question as progress, after the last one the page "All questions" with the answers and Send. Every change goes into the
// draft at once (formdraft.js), so the form can be left and taken up again, also without network. What is built for a
// question stays while the form is on screen: a redraw after a sync never stops a recording or switches a picture back.
import { el, ico } from './dom.js';
import { t, tn } from './i18n.js';
import { FIELDS, fieldValues, formAnswers, formQuestions, originOf, isLocalOnly, questionKey, setField, testAnswer, withValues } from './form.js';
import { fieldList } from './fields.js';
import { MediaShelf, audioGroup, fileRow, pictureViewer } from './media.js';
import { readFormDraft, saveFormDraft } from './formdraft.js';
import { abnahmeSchritte, formClosedAt, formDateien, formSendung, formularVon, sendungHaengt } from './welt.js';
import { band, knopf, linkKnopf, platz, idSpan } from './karten.js';
import { ohneStand } from './ansichten.js';
import { fehltEintrag } from './eintrag.js';
import { datumZeit } from './ansichtstexte.js';
import { schluessel } from './entwuerfe.js';
import { idMitStrich } from './format.js';
import { sichtbar } from './urteil.js';
import { kannSenden, SENDEN_FEHLT } from './schreiben.js';
import { absender } from './absenden.js';

const STEP_RE = /^(?:Step|Schritt) ([0-9]+)(?![\p{L}\p{N}_])/u;
const HEADINGS = new Set(['h1', 'h2', 'h3']);

let session = null;   // the form on screen: its files, what was typed and what is already built

/** Lets go of the form on screen: recordings stop, their addresses are freed, a picture over the whole screen closes. */
export function leaveForm() {
  if (!session) return;
  session.shelf.release();
  session.viewer?.close?.();
  session = null;
}

/**
 * The questions of a form as pages: { title, from, to, fields }. The nodes from `from` up to `to` belong to the question;
 * text before the first question goes to the first page.
 */
export function formPages(nodes) {
  const questions = formQuestions(nodes);
  const starts = questions.map((q, i) => {
    if (!i) return 0;
    let at = questions[i - 1].fields.at(-1) + 1;
    while (!HEADINGS.has(nodes[at].kind)) at += 1;
    return at;
  });
  return questions.map((q, i) => ({
    title: q.title || nodes[q.fields[0]].text, heading: q.title ? nodes.findLastIndex((n, j) => j < q.fields[0] && HEADINGS.has(n.kind)) : -1,
    from: starts[i], to: starts[i + 1] ?? nodes.length, fields: q.fields,
  }));
}

const isOpen = (nodes, page) => !page.fields.some((i) => nodes[i].value);

/** What the summary says below the title of a question. */
function answerLine(nodes, page, answer, locked) {
  const proposal = answer.proposed ? t('Without an answer the proposal applies: {proposal}', { proposal: answer.proposed }) : '';
  const textOnly = page.fields.every((i) => nodes[i].kind === 'text');
  // A note alone leaves the choice open: the row says what holds for it
  if (!isOpen(nodes, page)) return [answer.chosen || (textOnly ? '' : proposal), answer.note].filter(Boolean).join(' · ');
  if (proposal) return proposal;
  if (textOnly) return t('optional');
  // Without a form that can be filled in there is no chip, so the line says it
  return locked ? t('not answered') : '';
}

// ---- One question

/** A picture with the switch A and B in the same place: the parts of the full screen viewer, placed in the page. */
function pictureStage(files, s) {
  const parts = pictureViewer({ files, shelf: s.shelf });
  const picks = parts.querySelector('.picture-picks');
  const open = el('button', { type: 'button', class: 'symbol picture-open', 'aria-label': t('Whole screen') }, ico('fullscreen'));
  open.addEventListener('click', () => {
    const start = [...picks.querySelectorAll('button')].findIndex((b) => b.getAttribute('aria-pressed') === 'true');
    const viewer = pictureViewer({ files, shelf: s.shelf, start, onClose: () => { if (s.viewer === viewer) s.viewer = null; } });
    s.viewer = viewer;
    document.body.append(viewer);
    viewer.showModal();
  });
  const many = files.length > 1;
  return el('div', { class: 'form-pictures' },
    el('div', { class: 'picture-frame' }, parts.querySelector('.picture-stage'), many ? parts.querySelector('.buchstabe') : null, open),
    parts.querySelector('.picture-caption'),
    // The switch only shows a picture; the caption keeps it from reading as the answer
    many ? el('p', { class: 'neben picture-look' }, t('View picture')) : null, many ? picks : null);
}

/** A file that is not here: where it is, and no Retry, which could not help. */
function goneFile(file) {
  return el('div', { class: 'file-row' }, el('p', { class: 'media-name' }, file.name),
    el('p', {}, file.missing === 'local' ? t('This file stayed on the computer the form comes from.') : t('This file is not with the entry.')));
}

/** Text, files and fields of one question in the order of the form. */
function questionBody(s, page, locked, onChange) {
  const { nodes } = s;
  const out = [];
  const inside = nodes.slice(page.from, page.to);
  const fileOf = (node) => s.files.get(node.line);
  const sounds = inside.filter((n) => n.kind === 'file' && fileOf(n)?.kind === 'audio' && !fileOf(n).missing).map(fileOf);
  const title = nodes.findIndex((n) => n.kind === 'h1');
  let paragraph = [];
  let pictures = [];
  let fields = [];
  let soundsShown = false;
  const flush = (but) => {
    if (but !== 'text' && paragraph.length) { out.push(el('p', {}, sichtbar(paragraph.join(' '), true))); paragraph = []; }
    if (but !== 'picture' && pictures.length) { out.push(pictureStage(pictures, s)); pictures = []; }
    if (but !== 'field' && fields.length) { out.push(...fieldList(s.nodes, fields, { onChange, locked, label: page.title })); fields = []; }
  };
  inside.forEach((node, n) => {
    const at = page.from + n;
    if (FIELDS.includes(node.kind)) { flush('field'); fields.push(at); return; }
    if (node.kind === 'file') {
      const file = fileOf(node);
      // A file that is not here has no place on the stage or among the players: its row says why, in the flow of the page
      if (file.missing) { flush(); out.push(goneFile(file)); return; }
      if (file.kind === 'image') { flush('picture'); pictures.push(file); return; }
      flush();
      if (file.kind !== 'audio') out.push(fileRow(file, s.shelf));
      else if (!soundsShown) {
        soundsShown = true;
        out.push(audioGroup(sounds, s.shelf), sounds.length > 1 ? el('p', { class: 'neben' }, t('A tap on another recording plays on at the same position.')) : null);
      }
      return;
    }
    if (node.kind === 'p' && node.text.trim()) { flush('text'); paragraph.push(node.text); return; }
    flush();
    // The title of the form repeats the one of the entry; the heading of the question stands above all of it
    if (HEADINGS.has(node.kind) && at !== page.heading && at !== title) out.push(el('h3', {}, sichtbar(node.text, true)));
  });
  flush();
  return out.filter(Boolean);
}

/** The strokes above a question: the one shown, the answered and the open ones. */
function strokes(nodes, pages, at) {
  const answered = pages.filter((p) => !isOpen(nodes, p)).length;
  return el('div', { class: 'form-steps', role: 'img', 'aria-label': t('{n} of {total} questions answered', { n: answered, total: pages.length }) },
    pages.map((p, i) => el('span', { class: i === at ? 'now' : isOpen(nodes, p) ? '' : 'done' })));
}

// ---- What stands above

function copyButton(k, command) {
  return knopf(t('Copy command'), { klasse: 'text', an: async () => {
    try { await navigator.clipboard.writeText(command); k.meldung?.(t('Command copied.')); } catch { k.meldung?.(t('Copying did not work. Select the command and copy it.')); }
  } });
}

// A path goes into the command as it is; only one the shell would split gets quotes, and ~ stays outside them
const quoted = (path) => (/^[\w~./+-]+$/.test(path) ? path : path.replace(/^(~\/)?(.*)$/s, (all, home = '', rest) => `${home}'${rest.replaceAll("'", "'\\''")}'`));

function localBand(k, nodes) {
  const origin = originOf(nodes);
  if (!origin) return band({ ton: 'info', symbol: 'info-f', satz: t('The files stayed on the computer the form comes from.') });
  const command = `claude-form ${quoted(sichtbar(origin.path, true))}`;
  return band({ ton: 'info', symbol: 'info-f', satz: [t('The files are only on {host}.', { host: sichtbar(origin.host, true) }), el('code', { class: 'befehl' }, command)],
    knoepfe: [copyButton(k, command)] });
}

/** Where a form stands that can no longer be filled in; `below` on the page that lists the answers. */
function lockedBand(s, below = false) {
  const { form, send, e } = s;
  const link = () => [knopf(t('To the entry'), { klasse: 'text', an: () => s.k.schliesseUndGehe(`#eintrag/${e.id}`) })];
  if (send && form.state === 'open') {
    if (sendungHaengt(send)) return band({ ton: 'warn', symbol: 'warning-f', satz: t('Your answers could not be sent. The entry says why.'), knoepfe: link() });
    return send.zustand === 'gesendet' ? band({ ton: 'ok', symbol: 'check_circle-f', satz: below ? t('Your answers are sent, answers below.') : t('Your answers are sent.') })
      : band({ ton: 'info', symbol: 'schedule', satz: below ? t('Your answers are not sent yet, answers below.') : t('Your answers are not sent yet.') });
  }
  const done = form.sent?.find((n) => n.kind === 'done')?.text;
  const closed = formClosedAt(e);
  const when = done ?? (closed ? datumZeit(closed).slice(0, 16) : '');
  const dropped = form.state === 'dropped';
  const values = { when };
  const satz = s.nodes && below
    ? (dropped ? t('Dropped {when}, answers below.', values) : t('Answered {when}, answers below.', values))
    : (dropped ? t('Dropped {when}.', values) : t('Answered {when}.', values));
  return band({ ton: dropped ? 'info' : 'ok', symbol: dropped ? 'info-f' : 'check_circle-f', satz, knoepfe: s.nodes ? [] : link() });
}

// ---- The session

/** The values of a locked form: what waits in the queue, else the returned form; null when this device has neither. */
function lockedValues(form, send) {
  const queued = send?.entwurf?.wert;
  if (queued?.key === questionKey(form.nodes)) return withValues(form.nodes, queued.values);
  return form.sent ? withValues(form.nodes, fieldValues(form.sent)) : null;
}

async function open(s, k) {
  if (s.locked) {
    s.nodes = lockedValues(s.form, s.send);
    s.at = null;
    return;
  }
  const draft = await readFormDraft(k.db, s.e.id, s.form.nodes);
  Object.assign(s, { nodes: draft.nodes, at: draft.at, saved: draft.at, stale: draft.stale });
}

/** Saves one after the other, so that an older state never lands on top of a newer one. */
function save(s, k) {
  const { nodes, at } = s;
  s.saved = at;
  s.chain = s.chain.then(() => saveFormDraft(k.db, s.e.id, nodes, at, k.jetzt())).catch(() => k.meldung?.(t('The app could not save your input.')));
}

/** Loads pictures and recordings of all questions one after the other, those of the question on screen first. */
async function preload(s, page) {
  const wanted = [...s.files.values()].filter((f) => !f.missing && (f.kind === 'image' || f.kind === 'audio'));
  const lines = new Set(page ? s.nodes.slice(page.from, page.to).map((n) => n.line) : []);
  const here = (f) => (lines.has(f.node.line) ? 0 : 1);
  for (const file of wanted.sort((a, b) => here(a) - here(b))) {
    if (session !== s) return;
    await s.shelf.load(file);
  }
}

function sessionFor(welt, k, e, form) {
  const send = formSendung(welt, e.id);
  const files = formDateien(welt, e, form.nodes);
  const signature = JSON.stringify([e.id, questionKey(form.nodes), form.state, send?.id, send?.zustand, files.map((f) => [f.name, f.missing, f.parts.map((p) => p.sha)])]);
  if (session?.signature !== signature) {
    leaveForm();
    session = { signature, e, form, send, k, shelf: new MediaShelf({ holder: k.anhaenge }), files: new Map(files.map((f) => [f.node.line, f])),
      locked: form.state !== 'open' || Boolean(send), pages: new Map(), chain: Promise.resolve(), asked: false, stale: false, viewer: null, preloaded: false };
    session.ready = open(session, k);
  }
  session.e = e;
  session.form = form;
  return session;
}

// ---- The pages

const notFound = (id, title, satz) => ({ inhalt: [platz({ bild: 'blau', symbol: 'search_off-f', titel: title, saetze: [satz],
  knoepfe: [linkKnopf(t('To the entry'), `#eintrag/${id}`, { klasse: 'gefuellt' })] })], titel: t('Form') });

function questionPage(s, k, pages, at) {
  const { e, nodes, locked } = s;
  const page = pages[at];
  if (!s.pages.has(at)) {
    const onChange = (index, value) => {
      s.nodes = setField(s.nodes, index, value);
      s.stale = false;
      save(s, k);
    };
    s.pages.set(at, questionBody(s, page, locked, onChange));
  }
  const hasFiles = nodes.slice(page.from, page.to).some((n) => n.kind === 'file');
  const inhalt = [
    locked ? lockedBand(s) : null,
    s.stale ? band({ ton: 'warn', symbol: 'warning-f', satz: t('The form has changed. Please answer it again.') }) : null,
    isLocalOnly(nodes) && (at === 0 || hasFiles) ? localBand(k, nodes) : null,
    pages.length > 1 ? strokes(nodes, pages, at) : null,
    el('h2', { class: 'titel-gross' }, sichtbar(page.title, true)),
    el('div', { class: 'form-question' }, s.pages.get(at)),
  ].filter(Boolean);
  const go = (to) => () => k.ersetze(`#eintrag/${e.id}/formular/${to}`);
  const buttons = () => [
    at ? knopf(t('Back'), { klasse: 'text', an: go(at) }) : knopf(t('All questions'), { klasse: 'text', an: go('alle') }),
    knopf(t('Next'), { klasse: 'gefuellt', an: go(at + 1 < pages.length ? at + 2 : 'alle') }),
  ];
  // With large text or on a short screen the bar would cover the answers: app.css then shows these after the question instead
  inhalt.push(el('div', { class: 'form-nav' }, buttons()));
  return { inhalt, aktion: buttons(), titel: t('Question {n} of {total}', { n: at + 1, total: pages.length }) };
}

/** The sentence and buttons before sending with open questions; a test with a step without verdict cannot be sent at all. */
function askBand(s, k, pages, open, missing, send) {
  const step = missing ? pages.findIndex((p) => Number(STEP_RE.exec(p.title)?.[1]) === missing[0]) : -1;
  const at = step >= 0 ? step : open[0];
  const show = at === undefined ? null : knopf(t('Show open question'), { klasse: 'tonal', an: () => k.ersetze(`#eintrag/${s.e.id}/formular/${at + 1}`) });
  if (missing) {
    const steps = missing.join(', ');
    return band({ ton: 'fehler', symbol: 'error-f', satz: tn('Step {steps} has no verdict yet. Nothing was sent.', 'Steps {steps} have no verdict yet. Nothing was sent.', missing.length, { steps }), knoepfe: show ? [show] : [] });
  }
  return band({ ton: 'warn', symbol: 'warning-f', knoepfe: [knopf(t('Send anyway'), { klasse: 'text', an: (ev) => send(ev.currentTarget) }), show],
    satz: tn('One question is open. Without an answer the proposal applies; where there is none, it counts as not answered.',
      '{n} questions are open. Without an answer the proposal applies; where there is none, they count as not answered.', open.length) });
}

function summaryPage(s, k, pages) {
  const { e, nodes, locked } = s;
  const test = e.head.get('Kind') === 'test';
  const answers = formAnswers(nodes);
  const go = (to) => k.ersetze(`#eintrag/${e.id}/formular/${to}`);
  const open = pages.flatMap((p, i) => (isOpen(nodes, p) ? [i] : []));
  const list = el('ul', { class: 'schritte form-summary' }, pages.map((page, i) => {
    const row = el('button', { type: 'button', class: 'schritt' }, el('span', { class: 'nr' }, String(i + 1)),
      el('span', { class: 'was' }, sichtbar(page.title, true), el('span', { class: 'neben' }, sichtbar(answerLine(nodes, page, answers[i], locked), true))),
      // A locked form waits for nobody: an unanswered row has no chip, its answer line says it
      !isOpen(nodes, page) ? el('span', { class: 'urteil s-ok' }, ico('check_circle-f'), t('answered'))
        : locked ? null : el('span', { class: 'urteil offen s-neutral' }, ico('schedule'), t('open')));
    row.addEventListener('click', () => go(i + 1));
    return el('li', {}, row);
  }));
  const head = el('p', { class: 'eintragszeile' }, `${test ? t('Acceptance test') : t('Question')} `, idSpan(idMitStrich(e.id)), ` · ${sichtbar(e.head.title ?? '', true)}`);
  const title = el('h2', {}, t('Your answers'));
  if (locked) {
    return { inhalt: [lockedBand(s, true), isLocalOnly(nodes) ? localBand(k, nodes) : null, head, title, list].filter(Boolean), titel: t('All questions'),
      aktion: [knopf(t('To the entry'), { klasse: 'tonal', an: () => k.schliesseUndGehe(`#eintrag/${e.id}`) })] };
  }
  // The place for a rejection stays with the session, so that a redraw does not take the reason away
  s.sender ??= absender(async (opt) => {
    s.sending = true;
    await s.chain;
    const values = fieldValues(s.nodes);
    const result = await k.schreiben.formularSenden(e.id, { values, entwurf: { schluessel: schluessel.formular(e.id), wert: { key: questionKey(s.nodes), values, at: pages.length } }, ...opt });
    if (!result.ok) s.sending = false;
    return result;
  }, () => k.ersetze('#wartet'));
  const missing = () => {
    if (!test) return null;
    return testAnswer(s.nodes, abnahmeSchritte(e).offen.map((x) => x.n)).missing ?? null;
  };
  const ask = el('div', { role: 'status' });
  const send = (button) => s.sender.los(false, button);
  const disabled = !kannSenden(k);
  const button = knopf(t('Send answers'), { klasse: 'gefuellt', gesperrt: disabled, an: (ev) => {
    if (!open.length && !missing()) return send(ev.currentTarget);
    s.asked = true;
    question();
    return ask.scrollIntoView?.({ block: 'nearest' });
  } });
  button.dataset.handlung = 'formular';
  const resume = knopf(t('Continue filling in'), { klasse: 'text', an: () => go((open[0] ?? pages.length - 1) + 1) });
  function question() {
    const unjudged = missing();
    ask.replaceChildren(askBand(s, k, pages, open, unjudged, send));
    // The warning brings its own two ways on; the bar steps back for them
    button.hidden = resume.hidden = !unjudged;
  }
  if (s.asked && (open.length || missing())) question();
  const stays = el('p', { class: 'neben' }, t('Your answers stay on this device until you send them.'));
  return {
    inhalt: [s.sender.platz, ask, s.stale ? band({ ton: 'warn', symbol: 'warning-f', satz: t('The form has changed. Please answer it again.') }) : null,
      isLocalOnly(nodes) ? localBand(k, nodes) : null, head, title, stays, list].filter(Boolean),
    aktion: [resume, button, disabled ? el('p', { class: 'neben satz' }, SENDEN_FEHLT) : null].filter(Boolean),
    titel: t('All questions'),
  };
}

/** The view of the form of entry o.id: the question o.frage (from 1), 'alle', or without it the place last shown. */
export async function formAnsicht(welt, z, k, o) {
  const placeholder = ohneStand(welt, z, k, { geladen: t('Loading entry'), nichtGeladen: t('Entry not loaded') });
  if (placeholder) return { inhalt: placeholder };
  const e = welt.eintraege.get(o.id);
  if (!e) return { inhalt: [fehltEintrag(welt, o.id, z)] };
  const form = formularVon(welt, e);
  if (!form) return notFound(e.id, t('No form'), t('The entry {id} has no form.', { id: idMitStrich(e.id) }));
  const s = sessionFor(welt, k, e, form);
  await s.ready;
  if (!s.nodes) return { inhalt: [lockedBand(s)], titel: t('Form') };
  const pages = formPages(s.nodes);
  // Without a number: the place last shown; a form that cannot be changed opens on its answers
  const wanted = o.frage ?? (s.locked || s.at >= pages.length ? 'alle' : s.at + 1);
  const at = wanted === 'alle' ? pages.length : wanted - 1;
  if (at > pages.length || at < 0) return notFound(e.id, t('No form'), t('The form has {n} questions.', { n: pages.length }));
  if (s.shown !== at) {
    s.shelf.silence();
    s.viewer?.close?.();
    s.shown = at;
  }
  if (at < pages.length) s.asked = false;
  s.at = at;
  // Saved only when the place changes: a redraw while the answer is on its way must not bring the draft back
  if (!s.locked && !s.sending && !s.stale && s.saved !== at) save(s, k);
  const result = at === pages.length ? summaryPage(s, k, pages) : questionPage(s, k, pages, at);
  if (!s.preloaded) {
    s.preloaded = true;
    preload(s, pages[at]);
  }
  return result;
}
