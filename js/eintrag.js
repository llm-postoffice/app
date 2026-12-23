// Die Ansicht eines Eintrags: Kopfkarte, Hinweise, Text, Möglichkeiten, Faden, Quelle und die Aktionsleiste; dazu die Blätter
// Deine Antwort und Einsortieren. Jede Handlung, die welt.js (handlungenVon) nennt, hat hier einen Knopf (UGE-2, E13).
// Senden geht über die Schreibschicht (schreiben.js, `k.schreiben`): jede Handlung reiht eine Sendung ein, der Hinweis unten
// bietet zehn Sekunden Rückgängig an, danach geht sie raus. Fehlt die Schreibschicht (Tests), bleiben die Knöpfe gesperrt und
// ein Satz sagt warum. Nichts täuscht einen Erfolg vor: gesendet heißt nur, was GitHub angenommen hat.
import { maySendAnyway } from './schreiben.js';
import { el, ico } from './dom.js';
import { annahmeVon, fadenVon, handlungenVon, karteVon, moeglichkeiten, offenSatz, ortVon, abnahmeSchritte, sendungHaengt, sendungWartet, sendungZu, stufeVon, formPaths, formSendung, formularVon } from './welt.js';
import { PRIO_WORTE, sendungText, sendungZustand } from './ansichtstexte.js';
import { fristKnoten } from './frist.js';
import { verwerfenKnopf } from './schlange.js';
import { idMitStrich } from './format.js';
import { vertrauen } from './zustand.js';
import { markdown } from './markdown.js';
import { sichtbar } from './urteil.js';
import { auswahl, band, feld, idSpan, knopf, kopfkarte, linkKnopf, platz } from './karten.js';
import { ohneStand, fehlerBand } from './ansichten.js';
import { kannSenden, SENDEN_FEHLT } from './schreiben.js';
import { absender } from './absenden.js';
import { URTEILE, zeitpunkt } from './ansichtstexte.js';
import { liesEntwurf, schluessel, speichereEntwurf } from './entwuerfe.js';
import { questionKey, formQuestions } from './form.js';
import { naechsterOffen } from './abnahme.js';
import { anhaengeAbschnitt } from './anhaengeansicht.js';
import { anhangWahl } from './anhangwahl.js';
import { t } from './i18n.js';

/** Die ID im Wortlaut der Ansicht: „Abnahme k7m-2qa“. */
export const eintragsZeile = (art, id) => el('p', { class: 'eintragszeile' }, `${art} `, idSpan(idMitStrich(id)));

/** Der Eintrag liegt auch nach dem Abgleich nicht vor: sagt warum und führt zurück (ein Tipp auf eine Mitteilung endet hier, wenn der Eintrag fehlt). */
export const fehltEintrag = (welt, id, z) => platz({
  bild: 'blau', symbol: 'search_off-f', titel: t('Entry not found'),
  saetze: z.fehler || z.ohneNetz
    ? [t('Entry {id} is not on this device yet. The last sync failed.', { id: idMitStrich(id) }), t('Sync under More once you are online.')]
    : [t('Even after the sync there is no entry {id} on this device.', { id: idMitStrich(id) }), t('It may have been moved or deleted.')],
  knoepfe: [linkKnopf(t('Go to Waiting'), '#wartet', { klasse: 'gefuellt', symbol: 'inbox' }), linkKnopf(t('Search'), '#suche', { symbol: 'search' })],
});

/** Ein Link auf einen Eintrag, den dieses Gerät noch nicht kennt, während der erste Abgleich dieser Sitzung läuft. */
const ladeEintrag = () => platz({
  bild: 'blau', titel: t('Loading entry'),
  saetze: [t('The app is syncing and looking for the entry.')],
  fortschritt: { max: null, wert: 0, text: t('Syncing …'), beschriftung: t('Loading entry') },
});

/** Text eines Eintrags oder Nachtrags als Markdown ohne HTML; von außen kommender Text steht als Zitat (USI-1). */
export function textBlock(text, extern = false) {
  if (!String(text ?? '').trim()) return null;
  const inhalt = markdown(sichtbar(text, false));
  if (!extern) return el('div', { class: 'text-block' }, inhalt);
  return el('div', { class: 'text-block' },
    el('p', { class: 'fremd-hinweis' }, t('This text comes from outside and is shown as a quote. Open links in it at your own risk.')),
    el('blockquote', { class: 'zitat' }, inhalt));
}

/** Zeilen ab dieser Zahl gelten als lang: das Plandokument steht dann eingeklappt, die Zeilenzahl in der Zeile zum Aufklappen. */
export const PLAN_LANG = 30;

/** Das Plandokument (plan.md) eines Plans als Markdown ohne HTML, nach dem Faden; lang eingeklappt mit Zeilenzahl, kurz offen. */
export function planAbschnitt(e, extern = false) {
  const text = String(e.plan ?? '');
  if (!text.trim()) return [];
  const zeilen = text.replace(/\n+$/, '').split('\n').length;
  const inhalt = textBlock(text, extern);
  if (zeilen <= PLAN_LANG) return [el('h2', {}, t('Plan document')), inhalt];
  return [el('h2', {}, t('Plan document')), el('details', { class: 'plandokument' }, el('summary', {}, t('Show {n} lines', { n: zeilen })), inhalt)];
}

function moeglichkeitenListe(e) {
  const liste = moeglichkeiten(e);
  if (!liste.length) return [];
  return [el('h2', {}, t('Options')), el('ul', { class: 'moeglichkeiten' }, liste.map((m) => el('li', {},
    el('span', { class: 'buchstabe' }, m.schluessel),
    el('span', { class: 'was' }, m.text, m.empfehlung ? el('span', { class: 'chip-rat' }, ico('check_circle-f'), t('Recommendation')) : null))))];
}

function fadenListe(welt, e) {
  const posten = fadenVon(welt, e);
  if (!posten.length) return [];
  return [el('h2', {}, t('Thread')), el('ul', { class: 'faden' }, posten.map((p) => {
    const kopf = el('span', { class: 'kopf-zeile' }, `${zeitpunkt(p.zeit, welt.jetzt)} · ${p.kopf}`);
    if (p.ziel) return el('li', {}, el('a', { class: 'folge', href: `#eintrag/${p.ziel}` }, kopf, el('span', {}, sichtbar(p.text, true))));
    return el('li', {}, kopf, ...p.zeilen.map((z) => el('p', { class: 'satz' }, sichtbar(z, true))), textBlock(p.text, p.extern),
      p.gesendet ? el('span', { class: 'neben gesendet' }, p.gesendet) : null);
  }))];
}

/** Band zu einer Sendung dieses Geräts, die nicht durchging: Konflikt, Token, Recht oder Fehler (UOF-3); der Wortlaut kommt aus der Sendung. */
function sendungBand(welt, e, k, z) {
  const s = sendungZu(welt, e.id);
  if (!s) return null;
  if (sendungWartet(welt, s, z.ohneNetz)) {
    const w = sendungZustand(s, { ohneNetz: z.ohneNetz });
    const satz = s.art === 'anlegen' ? t('The entry is on this device and goes out once you are online.') : t('{what} goes out once you are online.', { what: sendungText(s) });
    const [vorFrist, nachFrist] = t('Next attempt {when}.').split('{when}');
    return band({ ton: 'warn', symbol: w.symbol, titel: t('Not sent yet'), satz: s.warteArt === 'netz' || z.ohneNetz ? satz : [[...(w.satz ? [`${w.satz} `] : []), ...(w.bis ? [vorFrist, fristKnoten(w.bis, welt.jetzt), nachFrist] : [t('A new attempt will follow.')])]],
      knoepfe: [verwerfenKnopf(s, k, { ziel: s.art === 'anlegen' ? '#wartet' : null })] });
  }
  if (!sendungHaengt(s)) return null;
  const verwerfen = verwerfenKnopf(s, k, { ziel: s.art === 'anlegen' ? '#wartet' : null });
  if (s.zustand === 'token') {
    return band({ ton: 'warn', symbol: 'key-f', titel: t('Token expired or revoked'), satz: t('GitHub rejects the token. Your input stays in the queue on this device and goes out with a new token.'), knoepfe: [linkKnopf(t('Enter a new token'), '#anmelden')] });
  }
  if (s.zustand === 'verboten') {
    return band({ ton: 'warn', symbol: 'key-f', titel: t('Token may not write'), satz: t('GitHub only lets this token read. Enter a token with the Contents permission set to read and write. Your input stays in the queue.'), knoepfe: [linkKnopf(t('Enter a new token'), '#anmelden'), verwerfen] });
  }
  if (s.zustand === 'fehler') {
    return band({ ton: 'fehler', symbol: 'error-f', titel: t('Not sent'), satz: t('{reason} Your input stays on this device.', { reason: s.grund ?? t('GitHub did not accept the submission.') }),
      knoepfe: [knopf(t('Send again'), { gesperrt: !kannSenden(k), an: async () => { await k.schreiben.erneut(s.id); k.neuZeichnen(); } }), verwerfen] });
  }
  const anZiel = () => (s.ziel === 'user' ? t('Send to you anyway') : t('Send to {target} anyway', { target: s.ziel }));
  const text = s.art === 'einsortieren' ? anZiel() : t('Send as addendum');
  return band({
    ton: 'warn', symbol: 'warning-f', titel: s.titel ?? t('Already handled'), satz: s.grund ?? t('Another device was faster. Your input was not sent.'),
    knoepfe: [maySendAnyway(s) ? knopf(text, { gesperrt: !kannSenden(k), an: async () => { await k.schreiben.senden(s.id); k.neuZeichnen(); } }) : null, verwerfen].filter(Boolean),
  });
}

const HANDLUNG = {
  antworten: (id, klasse) => linkKnopf(t('Answer'), `#eintrag/${id}/antworten`, { klasse }),
  einsortieren: (id) => linkKnopf(t('File'), `#eintrag/${id}/einsortieren`, { klasse: 'gefuellt' }),
  bearbeiten: (id) => linkKnopf(t('Edit'), `#eintrag/${id}/bearbeiten`, { klasse: 'text' }),
};

/** The way into the form: filling it in is the main action, looking at sent answers is not. */
function formKnopf(welt, e) {
  const form = formularVon(welt, e);
  const answered = form.state !== 'open' || Boolean(formSendung(welt, e.id));
  const draft = welt.entwuerfe.get(schluessel.formular(e.id));
  const started = !answered && draft?.key === questionKey(form.nodes);
  const total = started ? formQuestions(form.nodes).length : 0;
  // A draft on the page of all answers has no question to name
  const at = started && draft.at < total ? draft.at + 1 : 0;
  const text = answered ? t('View answers') : !started ? t('Fill in form')
    : at ? t('Continue form (question {n} of {total})', { n: at, total }) : t('Continue form');
  return linkKnopf(text, `#eintrag/${e.id}/formular`, { klasse: answered ? 'tonal' : at ? 'gefuellt ganz' : 'gefuellt' });
}

/** Ein Knopf je Handlung der Art; Senden gesperrt, solange es keine Schreibschicht gibt. Erledigt geht über `erledigen` (absenden.js). */
function aktionsLeiste(welt, eintrag, k, extra = [], erledigen = null) {
  const id = eintrag.e.id;
  const liste = handlungenVon(welt, eintrag);
  const knoepfe = [];
  for (const h of liste) {
    let b;
    // Next to a form, Answer is the second way
    if (h === 'antworten') b = HANDLUNG.antworten(id, liste.includes('formular') ? 'text' : 'gefuellt');
    else if (h === 'formular') b = formKnopf(welt, eintrag.e);
    else if (h === 'einsortieren' || h === 'bearbeiten') b = HANDLUNG[h](id);
    else if (h === 'erledigt') b = knopf(t('Done'), { klasse: 'tonal', gesperrt: !kannSenden(k), an: (ev) => erledigen?.los(false, ev.currentTarget) });
    else if (h === 'abnahme') { b = extra[0]; }
    if (b) { b.dataset.handlung = h; knoepfe.push(b); }
  }
  if (!knoepfe.length) return null;
  const gesperrt = knoepfe.some((b) => b.disabled);
  return gesperrt ? [...knoepfe, el('p', { class: 'neben satz' }, SENDEN_FEHLT)] : knoepfe;
}

/** Abnahme als Eintrag: Schritte mit Urteil, darunter der Weg weiter. Das Beurteilen steht in ablauf.js. */
function abnahmeInhalt(welt, e, k) {
  const a = abnahmeSchritte(e);
  const entw = welt.entwuerfe.get(`urteil/${e.id}`)?.schritte ?? {};
  const nachste = naechsterOffen(a.offen, entw, 0);
  const erste = a.offen[0];
  const gesamt = el('p', { class: 'neben' }, a.offen.some((s) => !entw[s.n]) ? t('The overall result is FAIL while a step has no verdict.') : t('Every step has a verdict. Look at the result before you send it.'));
  return { a, entw, nachste, erste, gesamt };
}

/** Der Inhalt der Ansicht Eintrag und ihre Aktionsleiste. */
export function eintragAnsicht(welt, z, k, o) {
  const e = welt.eintraege.get(o.id);
  const platzhalter = ohneStand(welt, z, k, { geladen: t('Loading entry'), nichtGeladen: t('Entry not loaded') });
  if (platzhalter) return { inhalt: platzhalter };
  if (!e) return { inhalt: [z.fertig === false ? ladeEintrag() : fehltEintrag(welt, o.id, z)] };
  const st = welt.buch.zustand(e);
  const eintrag = { e, st };
  const m = karteVon(welt, eintrag, { ohneNetz: z.ohneNetz });
  const kind = e.head.get('Kind');
  const extern = vertrauen(e.head) === 'external';
  const teile = [fehlerBand(welt, z, k), kopfkarte(m, { rangText: t('Priority {rank}', { rank: PRIO_WORTE.find((p) => p.wert === stufeVon(st)).text }) })];
  teile.push(sendungBand(welt, e, k, z));
  const erledigen = handlungenVon(welt, eintrag).includes('erledigt') ? absender(() => k.schreiben.erledigen(e.id), () => k.ersetze('#wartet')) : null;
  if (erledigen) teile.push(erledigen.platz);
  const wartetFrage = kind === 'question' && handlungenVon(welt, eintrag).includes('antworten');
  const annahme = wartetFrage ? annahmeVon(e) : null;
  if (annahme) teile.push(el('p', {}, t('Without your answer the session continues with assumption {assumption}.', { assumption: annahme })));
  if (ortVon(welt, e.id) === 'eingang') teile.push(el('p', {}, t('The entry has no target. It stays in the inbox until you file it.')));
  if (kind === 'approval' && st.status === 'open') {
    teile.push(band({ ton: 'info', symbol: 'lock-f', titel: t('Approving is not available yet'), satz: t('The app cannot approve or reject yet. Approve on the computer.') }));
  }
  teile.push(textBlock(e.head.body, extern));
  let extra = [];
  if (kind === 'test') {
    const a = abnahmeInhalt(welt, e, k);
    const begonnen = Object.keys(a.entw).length;
    // One filled button per view: with a form to fill in, the steps are the second way
    const second = handlungenVon(welt, eintrag).includes('formular');
    const weiter = a.nachste
      ? linkKnopf(begonnen ? t('Continue with step {n}', { n: a.nachste.n }) : t('Start with step {n}', { n: a.nachste.n }), `#eintrag/${e.id}/schritt/${a.nachste.n}`, { klasse: second ? 'tonal' : 'gefuellt' })
      : linkKnopf(t('View result'), `#eintrag/${e.id}/ergebnis`, { klasse: second ? 'tonal' : 'gefuellt' });
    extra = [weiter];
    teile.push(el('h2', {}, t('Steps')), el('ul', { class: 'schritte' }, abnahmeSchritte(e).schritte.map((s) => schrittZeile(welt, e, s, a.entw))), a.gesamt);
    if (a.a.runde > 1) teile.push(el('p', { class: 'neben' }, t('Round {round}: {open}. Steps with PASS or SKIP from earlier rounds no longer count.', { round: a.a.runde, open: offenSatz(e) })));
  } else {
    teile.push(...moeglichkeitenListe(e));
  }
  teile.push(...fadenListe(welt, e));
  teile.push(...planAbschnitt(e, extern));
  teile.push(...anhaengeAbschnitt(welt, e, k, formPaths(welt, e)));
  const quelle = e.head.get('Source');
  if (quelle) teile.push(el('h2', {}, t('Source')), el('p', { class: 'quelle' }, el('code', {}, sichtbar(quelle, true))));
  return { inhalt: teile, aktion: aktionsLeiste(welt, eintrag, k, extra, erledigen), titel: m.art.wort };
}

/** Eine Zeile der Schrittliste: Nummer, Aktion, Urteil als Wort mit Symbol; frühere Runden zählen mit. */
function schrittZeile(welt, e, s, entw) {
  const a = abnahmeSchritte(e);
  const frueher = a.ergebnisse.get(s.n);
  const urteil = entw[s.n]?.wort ?? (a.offen.includes(s) ? null : frueher);
  const u = urteil ? URTEILE[urteil] : null;
  return el('li', {}, el('a', { class: 'schritt', href: `#eintrag/${e.id}/schritt/${s.n}` },
    el('span', { class: 'nr' }, String(s.n)), el('span', { class: 'was' }, sichtbar(s.title, true)),
    u ? el('span', { class: `urteil ${u.rolle}` }, ico(u.symbol), urteil)
      : el('span', { class: 'urteil offen s-neutral' }, ico('schedule'), t('open'))));
}

// ---- Blätter

async function textFeld(k, entwurf, name, beschriftung, bei) {
  const t = el('textarea', { name, rows: 3, autocapitalize: 'sentences' });
  t.value = entwurf?.text ?? '';
  t.addEventListener('input', bei);
  return { feld: feld({ beschriftung, steuerung: t }), t };
}

/** Blatt Deine Antwort: die Möglichkeiten als Auswahl, darunter ein freier Text; Senden schickt die gewählte Möglichkeit und den Text. Gesperrt ohne Schreibschicht. */
export async function antwortBlatt(welt, k, o, schliessen) {
  const e = welt.eintraege.get(o.id);
  if (!e) return { koerper: [el('p', {}, t('The entry is not on this device.'))], knoepfe: [knopf(t('Close'), { klasse: 'text', an: schliessen })] };
  const gesperrt = !kannSenden(k);
  const liste = moeglichkeiten(e);
  const key = schluessel.antwort(e.id);
  const entwurf = await liesEntwurf(k.db, key);
  const koerper = [eintragsZeile(karteVon(welt, { e, st: welt.buch.zustand(e) }).art.wort, e.id)];
  if (gesperrt) koerper.push(band({ ton: 'info', symbol: 'info-f', satz: SENDEN_FEHLT }));
  let wahl = liste.some((m) => m.schluessel === entwurf?.wahl) ? entwurf.wahl : null;
  let text = null;
  const wert = () => ({ text: text.t.value, ...(wahl ? { wahl } : {}) });
  const fehlt = el('p', { class: 'neben satz', hidden: gesperrt }, liste.length ? t('Choose an option or write your own answer.') : t('Write an answer.'));
  let senden = null;
  const merken = () => {
    const leer = !text.t.value.trim() && !wahl;
    if (senden) senden.disabled = gesperrt || leer;
    fehlt.className = leer ? 'neben satz' : 'neben satz still';
    return speichereEntwurf(k.db, key, wert(), leer, k.jetzt());
  };
  const anhang = await anhangWahl(k, key, { gesperrt });
  const { platz: ablehnung, los } = absender(
    (opt) => k.schreiben.antworten(e.id, { wahl, text: text.t.value.trim(), anhaenge: anhang.liste(), entwurf: { schluessel: key, wert: wert() }, ...opt }),
    () => schliessen());
  if (liste.length) {
    // Radiogruppe nach dem ARIA-Muster: jede Zeile ist selbst das Radio (role, aria-checked), kein verstecktes Eingabefeld in einem
    // label; so liest eine Bedienhilfe den Zustand direkt von dem Knoten, den man sieht und antippt. Tab erreicht nur die gewählte
    // (sonst die erste) Zeile, Pfeile wählen die nächste, Leertaste und Eingabe wählen die Zeile im Fokus.
    const zeilen = liste.map((m) => el('div', { class: 'wahl', role: 'radio', 'data-wahl': m.schluessel, 'aria-checked': 'false', 'aria-disabled': gesperrt ? 'true' : false, tabindex: '-1' },
      el('span', { class: 'buchstabe' }, m.schluessel),
      el('span', { class: 'was' }, m.text, m.empfehlung ? el('span', { class: 'chip-rat' }, ico('check_circle-f'), t('Recommendation')) : null),
      ico('check_circle-f', 'an')));
    const zeigeWahl = () => {
      const eine = zeilen.some((z) => z.getAttribute('data-wahl') === wahl) ? wahl : zeilen[0].getAttribute('data-wahl');
      for (const z of zeilen) {
        z.setAttribute('aria-checked', String(z.getAttribute('data-wahl') === wahl));
        z.setAttribute('tabindex', !gesperrt && z.getAttribute('data-wahl') === eine ? '0' : '-1');
      }
    };
    const waehle = (z, fokus) => {
      if (gesperrt) return;
      wahl = z.getAttribute('data-wahl'); zeigeWahl(); merken();
      if (fokus) z.focus();
    };
    zeilen.forEach((z, i) => {
      z.addEventListener('click', () => waehle(z, false));
      z.addEventListener('keydown', (ev) => {
        if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
        const schritt = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[ev.key];
        if (schritt) waehle(zeilen[(i + schritt + zeilen.length) % zeilen.length], true);
        else if (ev.key === ' ' || ev.key === 'Enter') waehle(z, true);
        else return;
        ev.preventDefault();
      });
    });
    const gruppe = el('div', { class: 'antworten', role: 'radiogroup', 'aria-label': t('Options') }, zeilen);
    zeigeWahl();
    koerper.push(gruppe);
  }
  text = await textFeld(k, entwurf, 'antwort', liste.length ? t('Own answer') : t('Your answer'), merken);
  koerper.push(text.feld, anhang.platz, fehlt, ablehnung);
  senden = knopf(t('Send'), { klasse: 'gefuellt', gesperrt: gesperrt || (!wahl && !text.t.value.trim()), an: async (ev) => {
    if (!wahl && !text.t.value.trim()) return;
    await los(false, ev.currentTarget);
  } });
  fehlt.className = senden.disabled ? 'neben satz' : 'neben satz still';
  return { koerper, knoepfe: [knopf(t('Cancel'), { klasse: 'text', an: schliessen }), senden] };
}

/** Blatt Einsortieren: Ziel (An dich oder ein Projekt) und ein freiwilliger Satz; Senden wartet auf ein Ziel. */
export async function einsortierenBlatt(welt, k, o, schliessen) {
  const e = welt.eintraege.get(o.id);
  if (!e) return { koerper: [el('p', {}, t('The entry is not on this device.'))], knoepfe: [knopf(t('Close'), { klasse: 'text', an: schliessen })] };
  const gesperrt = !kannSenden(k);
  const art = karteVon(welt, { e, st: welt.buch.zustand(e) }).art;
  const entwurf = await liesEntwurf(k.db, schluessel.einsortieren(e.id));
  const ziel = auswahl({
    name: 'ziel', wert: entwurf?.ziel ?? '', platzhalter: t('Choose a target'),
    gruppen: [{ titel: t('For you'), optionen: [{ wert: 'user', text: t('For you') }] },
      ...(welt.projektNamen.length ? [{ titel: t('Projects ({n})', { n: welt.projektNamen.length }), optionen: welt.projektNamen.map((p) => ({ wert: p, text: p })) }] : [])],
  });
  const satz = el('textarea', { name: 'satz', rows: 1, autocapitalize: 'sentences' });
  satz.value = entwurf?.satz ?? '';
  const sichern = () => speichereEntwurf(k.db, schluessel.einsortieren(e.id), { ziel: ziel.value, satz: satz.value }, !ziel.value && !satz.value.trim(), k.jetzt());
  const { platz: ablehnung, los } = absender(
    (opt) => k.schreiben.einsortieren(e.id, { ziel: ziel.value, satz: satz.value.trim(), entwurf: { schluessel: schluessel.einsortieren(e.id), wert: { ziel: ziel.value, satz: satz.value } }, ...opt }),
    () => schliessen());
  const senden = knopf(t('Send'), { klasse: 'gefuellt', gesperrt: gesperrt || !ziel.value, an: (ev) => (ziel.value ? los(false, ev.currentTarget) : undefined) });
  ziel.addEventListener('change', () => { senden.disabled = gesperrt || !ziel.value; sichern(); });
  satz.addEventListener('input', sichern);
  const koerper = [eintragsZeile(art.wort, e.id)];
  if (gesperrt) koerper.push(band({ ton: 'info', symbol: 'info-f', satz: SENDEN_FEHLT }));
  koerper.push(feld({ beschriftung: t('Where does the entry belong?'), steuerung: ziel }));
  if (!welt.projektNamen.length) koerper.push(el('p', { class: 'neben' }, t('No projects yet. Sync under More.')));
  koerper.push(feld({ beschriftung: t('A sentence about it (optional)'), steuerung: satz }), ablehnung);
  return { koerper, knoepfe: [knopf(t('Cancel'), { klasse: 'text', an: schliessen }), senden], klasse: art.klasse };
}
