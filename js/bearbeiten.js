// Das Blatt Bearbeiten (`#eintrag/ID/bearbeiten`): Priorität, Dringend und Adresse eines Eintrags ändern, dazu Nachtrag,
// Zurückstellen bis zu einem Tag (nur Einträge an dich),
// Erledigen mit Ergebnis und Verwerfen mit Grund. Gewählt wurde die Variante A (Entwürfe: docs/entwicklung/ansichten/bearbeiten):
// ein Blatt wie Antworten und Einsortieren. Titel und Text bleiben, wie sie sind; Übernehmen und Zurückgeben gehören Sitzungen.
// Speichern sendet nur, was sich geändert hat: Priorität und Dringend als eine Sendung, die Adresse als eine zweite.
import { el } from './dom.js';
import { t } from './i18n.js';
import { adressen, anDich } from './zustand.js';
import { karteVon } from './welt.js';
import { absender } from './absenden.js';
import { aufklappbar, band, chipAuswahl, feld, knopf } from './karten.js';
import { eintragsZeile } from './eintrag.js';
import { kannSenden, SENDEN_FEHLT } from './schreiben.js';

const geschlossen = (st) => st.status === 'done' || st.status === 'dropped';
const RANG = [['1', t('High')], ['2', t('Normal')], ['3', t('Low')]];

/** Die Adressen, die das Blatt anbietet, nach Gruppen: Du, Projekte, Rechner. Die aktuelle Adresse steht immer mit drin. */
export function adressGruppen(welt, aktuell) {
  const dazu = (liste, vorsilbe) => [...new Set([...liste, ...aktuell.filter((a) => a.startsWith(vorsilbe)).map((a) => a.slice(vorsilbe.length).split('/')[0])])];
  return [
    { titel: t('You'), optionen: [{ wert: 'user', text: t('To you') }] },
    { titel: t('Projects'), optionen: dazu(welt.projektNamen, 'project:').map((p) => ({ wert: `project:${p}`, text: p })) },
    { titel: t('Computers'), optionen: dazu(welt.hostNamen ?? [], 'host:').map((h) => ({ wert: `host:${h}`, text: h })) },
  ].filter((g) => g.optionen.length);
}

/** Ein Abschnitt zum Aufklappen mit einem Textfeld und einem Knopf, der sendet, sobald das Feld gefüllt ist. */
function aktionsAbschnitt(k, { name, titel, beschriftung, knopfText, gesperrt, pflicht, senden, danach }) {
  const input = el('textarea', { name, rows: 3, autocapitalize: 'sentences' });
  const { platz, los } = absender((opt) => senden(input.value.trim(), opt), danach);
  const b = knopf(knopfText, { klasse: 'tonal', gesperrt: gesperrt || pflicht, an: (ev) => los(false, ev.currentTarget) });
  input.addEventListener('input', () => { b.disabled = gesperrt || (pflicht && !input.value.trim()); });
  return aufklappbar(titel, feld({ beschriftung, steuerung: input }), platz, b);
}

/** Postpone: only with a date. The button works once a day after today is picked. */
function postponeSection({ now, disabled, send, after }) {
  const date = new Date(now);
  const tomorrow = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + 1)).toISOString().slice(0, 10);
  const day = el('input', { type: 'date', name: 'until', min: tomorrow });
  const { platz, los } = absender(() => send(day.value), after);
  const button = knopf(t('Send postponement'), { klasse: 'tonal', gesperrt: true, an: (ev) => los(false, ev.currentTarget) });
  day.addEventListener('input', () => { button.disabled = disabled || !(day.value >= tomorrow); });
  return aufklappbar(t('Postpone'), feld({ beschriftung: t('Show again on'), steuerung: day, hinweis: t('Until then the entry does not wait for you.') }), platz, button);
}

/**
 * Das Blatt; gesperrt ohne Schreibschicht, wie die anderen Blätter. `memory` lives as long as the sheet is on screen
 * (anzeigen.js passes the same object to every redraw): what is already queued, and the places of the refusals.
 */
export async function bearbeitenBlatt(welt, k, o, schliessen, memory = {}) {
  const e = welt.eintraege.get(o.id);
  if (!e) return { koerper: [el('p', {}, t('The entry is not on this device.'))], knoepfe: [knopf(t('Close'), { klasse: 'text', an: schliessen })] };
  const st = welt.buch.zustand(e);
  const art = karteVon(welt, { e, st }).art;
  const koerper = [eintragsZeile(art.wort, e.id)];
  if (geschlossen(st)) {
    koerper.push(el('p', {}, t('The entry is already closed. You can no longer change it.')));
    return { koerper, knoepfe: [knopf(t('Close'), { klasse: 'text', an: schliessen })], klasse: art.klasse };
  }
  const gesperrt = !kannSenden(k);
  if (gesperrt) koerper.push(band({ ton: 'info', symbol: 'info-f', satz: SENDEN_FEHLT }));

  const rang = chipAuswahl({ name: 'rang', wert: String(Math.min(st.priority, 3)), optionen: RANG.map(([wert, text]) => ({ wert, text })) });
  const dringend = el('input', { type: 'checkbox', name: 'dringend' });
  dringend.checked = Boolean(st.urgent);

  const jetzt = adressen(e);
  const aktuell = jetzt.length === 1 ? jetzt[0] : null;   // bei mehreren Adressen steht keine vorgewählt
  const gruppen = adressGruppen(welt, jetzt).map((g) => el('fieldset', { class: 'feld' }, el('legend', {}, g.titel),
    chipAuswahl({ name: 'an', wert: aktuell, optionen: g.optionen })));
  const satz = el('textarea', { name: 'satz', rows: 3, autocapitalize: 'sentences' });

  const gewaehlt = (x) => [...x.querySelectorAll('input')].find((i) => i.checked)?.value ?? null;
  const lies = () => ({
    rang: Number(gewaehlt(rang) ?? st.priority),
    dringend: dringend.checked,
    an: gruppen.map(gewaehlt).find(Boolean) ?? null,
  });
  const aenderung = () => {
    const w = lies();
    return { rang: w.rang !== Math.min(st.priority, 3) || w.dringend !== Boolean(st.urgent), adresse: w.an !== null && w.an !== aktuell };
  };

  // Was schon raus ist, geht bei einem zweiten Tipp nach einem gescheiterten Teil nicht noch einmal raus
  const gesendet = memory.sent ??= { rang: null, adresse: null };
  const speichern = knopf(t('Save'), { klasse: 'gefuellt', gesperrt: true, an: async () => {
    const a = aenderung();
    const w = lies();
    const rangJetzt = `${w.rang}/${w.dringend}`;
    const adresseJetzt = `${w.an}`;
    speichern.disabled = true;
    if (a.rang && gesendet.rang !== rangJetzt) {
      const r = await rangPlatz.los(false);
      if (!r.ok) { speichern.disabled = false; return; }
    }
    if (a.adresse && gesendet.adresse !== adresseJetzt) {
      const r = await adressPlatz.los(false);
      if (!r.ok) { speichern.disabled = false; return; }
    }
    schliessen();
  } });
  const zeigeSpeichern = () => {
    const a = aenderung();
    speichern.disabled = gesperrt || !(a.rang || a.adresse);
    hinweis.className = a.rang || a.adresse ? 'neben satz still' : 'neben satz';
  };
  const hinweis = el('p', { class: 'neben satz', hidden: gesperrt }, t('Change the priority or the address, then you can save.'));
  // The senders outlive this draw, so they read the draw on screen (`memory.read`), also for Trotzdem senden
  const read = () => ({ ...lies(), satz: satz.value.trim() });
  memory.read ??= read;
  const rangPlatz = memory.rank ??= absender(async (opt) => {
    const w = memory.read();
    const r = await k.schreiben.rangAendern(e.id, { rang: w.rang, dringend: w.dringend, ...opt });
    if (r.ok) gesendet.rang = `${w.rang}/${w.dringend}`;
    return r;
  }, () => {});
  const adressPlatz = memory.address ??= absender(async (opt) => {
    const w = memory.read();
    const r = await k.schreiben.neuAdressieren(e.id, { an: [w.an], satz: w.satz, ...opt });
    if (r.ok) gesendet.adresse = `${w.an}`;
    return r;
  }, () => {});
  for (const x of [rang, ...gruppen]) x.addEventListener('change', zeigeSpeichern);
  dringend.addEventListener('change', zeigeSpeichern);

  const fertig = () => { schliessen(); k.ersetze('#wartet'); };
  koerper.push(
    el('fieldset', { class: 'feld' }, el('legend', {}, t('Priority')), rang),
    el('label', { class: 'haken' }, dringend, t('Urgent: also notifies between 22:00 and 07:00')),
    el('h3', {}, t('Where does the entry go?')), ...gruppen,
    feld({ beschriftung: t('Sentence on the new address (optional)'), steuerung: satz }),
    rangPlatz.platz, adressPlatz.platz, hinweis,
    aktionsAbschnitt(k, { name: 'nachtrag', titel: t('Addendum'), beschriftung: t('Your addendum'), knopfText: t('Send addendum'), gesperrt, pflicht: true,
      senden: (text, opt) => k.schreiben.nachtragen(e.id, { text, ...opt }), danach: () => schliessen() }),
    anDich(e) && st.status !== 'in_progress' ? postponeSection({ now: welt.jetzt, disabled: gesperrt,
      send: (until) => k.schreiben.postpone(e.id, { until }), after: fertig }) : null,
    aktionsAbschnitt(k, { name: 'erledigen', titel: t('Mark done'), beschriftung: t('Result (optional)'), knopfText: t('Send done'), gesperrt, pflicht: false,
      senden: (text, opt) => k.schreiben.erledigen(e.id, { ergebnis: text || undefined, ...opt }), danach: fertig }),
    aktionsAbschnitt(k, { name: 'verwerfen', titel: t('Drop'), beschriftung: t('Reason'), knopfText: t('Send drop'), gesperrt, pflicht: true,
      senden: (grund, opt) => k.schreiben.eintragVerwerfen(e.id, { grund, ...opt }), danach: fertig }),
  );
  return { koerper, knoepfe: [knopf(t('Cancel'), { klasse: 'text', an: schliessen }), speichern], klasse: art.klasse,
    onShown: () => { memory.read = read; } };
}
