// Die Schreibschicht (Teil E): `k.schreiben` ist ein Schreiber mit diesen Funktionen; jede gibt eine Zusage zurück und reiht
// die Sendung in die Warteschlange (Speicher „schlange“), statt sofort zu senden:
//
//   antworten(id, { wahl, text, anhaenge, entwurf })  Antwort auf eine Frage (wahl ist der Schlüssel einer Möglichkeit) oder Nachtrag;
//                                                 anhaenge sind [{ name, groesse, typ, daten (Base64) }] (docs: anhaenge.js)
//   urteilSenden(id, { text, entwurf })           Antwort auf eine Abnahme; text ist der Antworttext (abnahme.js antwortText)
//   formularSenden(id, { values, entwurf })       ausgefülltes Formular als Antwort auf Frage oder Abnahme, mit form.txt;
//                                                 values hat je Feld einen Wert (form.js fieldValues)
//   erledigen(id)                                 Eintrag erledigen
//   postpone(id, { until })                       bis zu einem Tag zurückstellen
//   einsortieren(id, { ziel, satz, entwurf })     Nachtrag mit To und Project; ziel ist „user“ oder ein Projektname
//   anlegen({ art, titel, an, text, rang, dringend, anhaenge, labels, entwurf })   neuer Eintrag
//   senden(sendung)                               Sendung aus dem Konflikt trotzdem senden (Trotzdem senden, Als Nachtrag senden)
//   erneut(sendung), verwerfen(sendung), rueckgaengig(sendung)
//
// Ergebnis jeder Einreihung: { ok: true, id } oder { ok: false, fehler } (das Werkzeug nähme die Eingabe nicht an) oder
// { ok: false, pruefung } (Geheimnis oder Personendaten gefunden; pruefung.geheimnisse und pruefung.personen nennen Ort
// und Art, nie den Wert). Mit `personenErlaubt` geht ein Text mit Personendaten durch (wie --allow-personal-data).
// Eine Sendung wartet zehn Sekunden (Rückgängig), ehe sie raus darf. Vor dem Senden gleicht der Schreiber ab (bedingte
// Anfrage, ETag) und prüft, ob die Frage inzwischen beantwortet, der Eintrag erledigt oder einsortiert ist.
//
// Sendung in der Warteschlange: { id, eintrag, art, zustand, zeit, sendenAb, von, dateien, nachricht, anhaenge, ... } mit
//   art      antwort | urteil | erledigt | einsortieren | anlegen
//   zustand  liegt | sendet | gesendet | konflikt | token | verboten | fehler    (Wörter: ansichtstexte.js schlangeZeile)
//   entwurf  { schluessel, wert }: was die Eingabe war; Rückgängig und Verwerfen legen sie zurück (UEI-6)
//   formular true bei einem ausgefüllten Formular; sein Anhang form.txt ist keine Eingabe und geht nie mit einem Nachtrag
//   alsNachtrag true, sobald Trotzdem senden die Dateien zum Nachtrag umgebaut hat; sie bleiben dann fest
//   anhaenge die Anhänge der Eingabe (Base64); sie bleiben mit der Sendung auf dem Gerät, bis sie raus ist, und gehören zum
//            Entwurf anhaenge/SCHLÜSSEL, den Rückgängig zurücklegt
// Die Dateien einer Sendung stehen beim Einreihen fest (Stempel, ULIDs, ID): ein zweiter Versuch schreibt dieselben
// Pfade mit demselben Inhalt, ist also harmlos, falls der erste ankam und die App vor der Antwort endete.
import { adressText, datumZeit, sendungText, um } from './ansichtstexte.js';
import { anhangPfadVon, bytesZuBasis } from './anhaenge.js';
import { fieldValues, finishedCopy, questionAnswer, questionKey, testAnswer, withValues } from './form.js';
import { schluessel } from './entwuerfe.js';
import { t, tn } from './i18n.js';
import { anlegenDateien, antwortDateien, erledigtDateien, kurz, moeglichkeitenRoh, normText, pfadEintrag, pruefeSendung, rangDateien, routeDateien, urteilDateien, verwerfenDateien, postponeFiles } from './dateien.js';
import { korrigierteZeit, merkeUhr, stempel, ulidErzeuger, zufallsbytes } from './erzeugen.js';
import { idMitStrich, ulidZeit, lokalesDatum } from './format.js';
import { uhrzeit } from './texte.js';
import { einstellung } from './speicher.js';
import { DEADLINE_MS } from './deadline.js';
import { schreibTakt, sendeCommit } from './senden.js';
import { AbgleichFehler, fetchFolders, leseStand } from './abgleich.js';
import { Fehler } from './urteil.js';
import { abnahmeSchritte, baueWelt, formularVon, ladeWelt } from './welt.js';
import { absender, adressListe, finde, imEingang, umadressierungen, wirksamerKopf } from './zustand.js';

/** Der Satz, den Ansichten neben einen gesperrten Knopf stellen, wenn kein Schreiber da ist (nur in Tests; die App baut ihn immer). */
export const SENDEN_FEHLT = `${t('Sending is not set up here.')} ${t('Your input stays on this device.')}`;

/** Kann diese Fassung senden? */
export const kannSenden = (kontext) => Boolean(kontext?.schreiben);

/** So lange kann der Nutzer eine Sendung zurücknehmen (UDI-1, UDI-2). */
export const RUECKGAENGIG_MS = 10_000;
/** Nach einem Fehler, den ein späterer Versuch behebt, versucht der Schreiber es nach dieser Zeit wieder. */
export const WIEDER_MS = 60_000;
/** Ohne Netz fragt der Schreiber nach dieser Zeit wieder (wie die Steuerung des Abgleichs, UOF-4); Netz meldet ihn früher. */
export const NETZ_WIEDER_MS = 10_000;
/** Zustände, in denen die Sendung nicht weiterkommt, bis der Nutzer etwas tut. */
export const STECKT = ['konflikt', 'token', 'verboten', 'fehler'];

// These sendings set the status of an entry: sent over a conflict they would reopen a closed entry, turn done into dropped or
// back, or take it from a working session. They can only be discarded.
const SETS_STATUS = ['erledigt', 'verwerfen', 'postpone'];
export const maySendAnyway = (s) => !SETS_STATUS.includes(s.art);

const geschlossen = (st) => st.status === 'done' || st.status === 'dropped';

/** Wann und von wem wurde der Eintrag zuletzt geschlossen? { ms, dropped, von } oder null. */
function geschlossenSeit(e, st) {
  for (let i = e.events.length - 1; i >= 0; i--) {
    const ev = e.events[i];
    if (ev.type === 'status' && ['done', 'dropped'].includes(ev.doc.get('Status'))) {
      return { ms: ulidZeit(ev.ulid), dropped: ev.doc.get('Status') !== 'done', von: absender(ev.doc) };
    }
  }
  return geschlossen(st) ? { ms: null, dropped: st.status !== 'done', von: null } : null;
}

/**
 * Hat sich der Stand so geändert, dass die Sendung nicht mehr gilt? Ergebnis { titel, grund } oder null. Frage, Abnahme,
 * Erledigen und Einsortieren haben je einen Fall; Antworten auf Nachrichten und neue Einträge gehen immer durch.
 */
export function konfliktVon(welt, s) {
  if (s.art === 'anlegen') return null;
  const e = finde(welt.eintraege, s.eintrag);
  if (!e) return null;
  const st = welt.buch.zustand(e);
  const kind = e.head.get('Kind');
  // Texts are whole sentences: first what happened to the entry, then what did not go out.
  const when = (ms) => (ms ? ` ${um(ms, welt.jetzt)}` : '');
  const entryClosed = (consequence) => {
    const g = geschlossenSeit(e, st);
    const state = g.dropped ? t('The entry was dropped{when}.', { when: when(g.ms) }) : t('The entry was marked done{when}.', { when: when(g.ms) });
    return { titel: t('Already done'), grund: `${state} ${consequence}` };
  };
  // A returned form answers a question even while its status is still open (formularVon): a second one would replace it.
  if (s.formular && s.art === 'antwort' && !geschlossen(st) && formularVon(welt, e)?.sent) {
    return { titel: t('Already answered'), grund: `${t('A filled form is there already.')} ${t('Your answer was not sent.')}` };
  }
  if (s.art === 'antwort' && kind === 'question' && geschlossen(st)) {
    const g = geschlossenSeit(e, st);
    const values = { when: when(g.ms), result: st.result ? ` (${kurz(st.result, 80)})` : '' };
    const state = g.dropped ? t('The question was dropped{when}{result}.', values) : t('The question was answered{when}{result}.', values);
    return { titel: t('Already answered'), grund: `${state} ${t('Your answer was not sent.')}` };
  }
  if (s.art === 'urteil') {
    if (geschlossen(st)) {
      const g = geschlossenSeit(e, st);
      const state = g.dropped ? t('The acceptance test was dropped{when}.', { when: when(g.ms) }) : t('The acceptance test was answered{when}.', { when: when(g.ms) });
      return { titel: t('Already answered'), grund: `${state} ${t('Your verdict was not sent.')}` };
    }
    if (s.runde && abnahmeSchritte(e).runde !== s.runde) {
      return { titel: t('Already answered'), grund: t('This acceptance test has a new round. Your verdict belonged to round {round} and was not sent.', { round: s.runde }) };
    }
  }
  if (['rang', 'verwerfen', 'adressieren', 'nachtrag', 'postpone'].includes(s.art) && geschlossen(st)) return entryClosed(t('Your change was not sent.'));
  if (s.art === 'postpone' && st.status === 'in_progress') {
    return { titel: t('In progress'), grund: t('A session is working on the entry by now. Your postponement was not sent.') };
  }
  if (s.art === 'erledigt' && geschlossen(st)) return entryClosed(t('Your “Done” was not sent.'));
  if (s.art === 'einsortieren') {
    if (geschlossen(st)) return entryClosed(t('Your addendum was not sent.'));
    if (!imEingang(e)) {
      const letzte = umadressierungen(e).at(-1);
      const target = adressText(adressListe(wirksamerKopf(e))) || t('a new target');
      const state = t('The entry was addressed to {target}{when}.', { target, when: when(letzte ? ulidZeit(letzte.ulid) : null) });
      return { titel: t('Already filed'), grund: `${state} ${t('Your addendum to {to} was not sent.', { to: s.ziel === 'user' ? t('you') : s.ziel })}` };
    }
  }
  return null;
}

/** Alle Pfade des Stands: die Dateien der Einträge und die Anhänge. */
const baumPfade = (baum) => new Set([...(baum?.eintraege ?? []).map((x) => x.pfad), ...(baum?.anhaenge ?? []).map(anhangPfadVon)]);

/** Ein Schreiber mit allem, was er braucht, als Parameter (Datenbank, fetch, Uhr, Abgleich), damit node --test ihn prüft. */
export class Schreiber {
  /**
   * @param {object} o
   * @param {object} o.db            Datenbank (speicher.js)
   * @param {Function} o.fetch       wie window.fetch
   * @param {()=>number} [o.jetzt]   Uhr des Geräts in ms
   * @param {()=>Promise<{ok:boolean, fehler?:object}>} o.abgleich   gleicht ab (bedingte Anfrage) und meldet das Ergebnis
   * @param {number} [o.ms]          deadline per request (deadline.js)
   * @param {()=>Promise<object|null>} o.anmeldung   { repo, token } oder null
   * @param {(h:{text:string, rueckgaengig:()=>void, nicht?:string})=>void} [o.hinweis]  zeigt den Hinweis mit Rückgängig
   * @param {(text:string)=>boolean} [o.meldung]  zeigt einen Satz ohne Knopf; `false` heißt: gerade nicht möglich, später noch einmal
   * @param {()=>void} [o.beiAenderung]   sagt der Anzeige, dass sich die Warteschlange geändert hat
   * @param {object} [o.zeitgeber]   { setze(f, ms), loesche(t) }
   * @param {object} [o.takt]        schreibTakt(): Abstand der schreibenden Anfragen
   * @param {(n:number)=>Uint8Array} [o.zufall]
   */
  constructor({ db, fetch, jetzt = () => Date.now(), abgleich, anmeldung, hinweis = () => {}, meldung = () => true, amNetz = () => true, pruefeNetz = async () => {}, beiAenderung = () => {}, ms = DEADLINE_MS,
    zeitgeber = { setze: (f, ms) => setTimeout(f, ms), loesche: (t) => clearTimeout(t) }, takt = schreibTakt(), zufall = zufallsbytes, rueckgaengigMs = RUECKGAENGIG_MS }) {
    Object.assign(this, { db, fetch, jetzt, abgleich, anmeldung, hinweis, meldung, amNetz, pruefeNetz, beiAenderung, ms, zeitgeber, takt, zufall, rueckgaengigMs });
    this.nachlauf = Promise.resolve();   // the sync after a submission, which nothing waits for
    this.timer = null;
    this.laeuft = null;
    this.nochmal = false;
    this.nachgeholt = [];   // Sendungen, die gewartet hatten und jetzt raus sind; ein Hinweis meldet sie nach dem Lauf
  }

  // ---- Zeit und Kennungen

  /** Die Uhr, auf GitHubs Zeit umgerechnet (Uhrabweichung des Geräts). */
  zeit() { return korrigierteZeit(this.db, this.jetzt()); }

  async kontext(welt, ms) {
    const geraet = (await einstellung(this.db, 'geraet')) ?? 'handy';
    const vergeben = new Set();
    for (const e of welt.eintraege.values()) { vergeben.add(e.id); for (const a of e.head.getall('Alias')) vergeben.add(a); }
    for (const s of welt.schlange) if (s.eintrag) vergeben.add(s.eintrag);
    return { stempel: stempel(geraet, ms), ulid: ulidErzeuger(() => ms, this.zufall), vergeben, zufall: this.zufall, geraet };
  }

  // ---- Einreihen

  async einreihen(s, sendung, { entwurf = null, personenErlaubt = false, hinweisText }) {
    const pruefung = pruefeSendung(sendung);
    if (pruefung.geheimnisse.length || (pruefung.personen.length && !personenErlaubt)) return { ok: false, pruefung };
    const jetzt = this.jetzt();
    const eintrag = {
      ...s, id: `s${jetzt.toString(36)}${Array.from(this.zufall(3), (b) => b.toString(16).padStart(2, '0')).join('')}`,
      zustand: 'liegt', zeit: jetzt, sendenAb: jetzt + this.rueckgaengigMs, dateien: sendung.dateien, nachricht: sendung.nachricht,
      entwurf: entwurf ? { schluessel: entwurf.schluessel, wert: entwurf.wert ?? null } : null,
    };
    if (entwurf) { await this.db.entferne('entwuerfe', entwurf.schluessel); await this.db.entferne('entwuerfe', `anhaenge/${entwurf.schluessel}`); }
    await this.db.schreibe('schlange', eintrag);
    this.beiAenderung();
    this.hinweis({ text: hinweisText, rueckgaengig: () => this.rueckgaengig(eintrag.id) });
    this.plane();
    return { ok: true, id: eintrag.id };
  }

  /** Lädt die Welt und baut den Kontext; `id` ist der Eintrag, auf den sich die Sendung bezieht (oder null). */
  async vorbereiten(id) {
    const welt = await ladeWelt(this.db, this.jetzt());
    const e = id ? finde(welt.eintraege, id) : null;
    if (id && !e) throw new Fehler(t('An entry with the ID {id} is not on this device', { id: idMitStrich(id) }), 1);
    return { welt, e, st: e ? welt.buch.zustand(e) : null, ctx: await this.kontext(welt, await this.zeit()) };
  }

  async versuche(f) {
    try { return await f(); } catch (e) {
      if (e instanceof Fehler) return { ok: false, fehler: e.message };
      throw e;
    }
  }

  antworten(id, { wahl = null, text = '', anhaenge = [], entwurf = null, personenErlaubt = false } = {}) {
    return this.versuche(async () => {
      const { e, ctx } = await this.vorbereiten(id);
      const sendung = antwortDateien(ctx, e, { wahl, text, anhaenge });
      const roh = wahl ? moeglichkeitenRoh(e).find((m) => m.wahl.toLowerCase() === String(wahl).toLowerCase()) : null;
      const choice = roh ? ` ${t('“{name}”', { name: roh.wahl })}` : '';
      const n = anhaenge.length;
      const withText = Boolean(String(text ?? '').trim());
      let saved;
      if (n && withText) saved = tn('Answer{choice} with text and 1 attachment saved', 'Answer{choice} with text and {n} attachments saved', n, { choice });
      else if (n) saved = tn('Answer{choice} with 1 attachment saved', 'Answer{choice} with {n} attachments saved', n, { choice });
      else saved = withText ? t('Answer{choice} with text saved', { choice }) : t('Answer{choice} saved', { choice });
      return this.einreihen({ eintrag: e.id, art: 'antwort', wahl: roh?.wahl ?? null, text: String(text ?? '').trim(), anhaenge, von: ctx.geraet },
        sendung, { entwurf, personenErlaubt, hinweisText: saved });
    });
  }

  urteilSenden(id, { text, entwurf = null, personenErlaubt = false } = {}) {
    return this.versuche(async () => {
      const { e, st, ctx } = await this.vorbereiten(id);
      const sendung = urteilDateien(ctx, e, st, text);
      return this.einreihen({ eintrag: e.id, art: 'urteil', verdict: sendung.verdict, runde: sendung.runde, antwort: text, von: ctx.geraet },
        sendung, { entwurf, personenErlaubt, hinweisText: t('Answer to acceptance test {id} saved', { id: idMitStrich(e.id) }) });
    });
  }

  /**
   * The filled form as the answer to its question or test, with form.txt attached, as claude-form sends it (deliver()).
   * `values` has one value per field; `entwurf` is the draft that Undo puts back, by default these values under formular/ID.
   * Never for an approval: formularVon has no form for one.
   */
  formularSenden(id, { values, entwurf = null, personenErlaubt = false } = {}) {
    return this.versuche(async () => {
      const { welt, e, st, ctx } = await this.vorbereiten(id);
      const form = formularVon(welt, e);
      if (!form) return { ok: false, fehler: t('There is no form for this entry.') };
      if (form.state !== 'open') return { ok: false, fehler: t('Already answered. Nothing was sent.') };
      // Values that belong to other questions must not be read as answers to these
      const key = questionKey(form.nodes);
      if (values?.length !== fieldValues(form.nodes).length || (entwurf?.wert?.key && entwurf.wert.key !== key)) {
        return { ok: false, fehler: t('The form has changed in the meantime. Nothing was sent.') };
      }
      const nodes = withValues(form.nodes, values);
      const art = e.head.get('Kind') === 'test' ? 'urteil' : 'antwort';
      let text;
      if (art === 'antwort') text = normText(questionAnswer(nodes));
      else {
        const { missing, text: lines } = testAnswer(nodes, abnahmeSchritte(e).offen.map((s) => s.n));
        if (missing) {
          const steps = missing.join(', ');
          return { ok: false, fehler: tn('Step {steps} has no verdict yet. Nothing was sent.', 'Steps {steps} have no verdict yet. Nothing was sent.', missing.length, { steps }) };
        }
        text = normText(lines);
      }
      const finished = datumZeit(await this.zeit()).slice(0, 16);
      const copy = new TextEncoder().encode(finishedCopy(nodes, finished));
      const anhaenge = [{ name: 'form.txt', groesse: copy.length, typ: 'text/plain', daten: bytesZuBasis(copy) }];
      const sendung = art === 'antwort' ? antwortDateien(ctx, e, { text, anhaenge }) : urteilDateien(ctx, e, st, text, { anhaenge });
      // The content of form.txt holds the sender's text and the path of Origin, both in the data repository already. What
      // was typed stands in the answer text and is checked there. A free text outside the steps of a test is only in
      // form.txt, so it is checked on its own.
      const only = nodes.filter((n, i) => n.kind === 'text' && n.value !== form.nodes[i].value && !text.includes(n.value.split(/\s+/).join(' ')));
      const eingaben = [...sendung.eingaben.filter((x) => x.wo !== 'Anhang form.txt'), ...only.map((n) => ({ wo: 'Text', text: n.value }))];
      const draft = entwurf ?? { schluessel: schluessel.formular(e.id), wert: { key, values, at: 0 } };
      const verdict = art === 'urteil' ? { verdict: sendung.verdict, runde: sendung.runde, antwort: text } : {};
      return this.einreihen({ eintrag: e.id, art, formular: true, text, anhaenge, ...verdict, von: ctx.geraet },
        { ...sendung, eingaben }, { entwurf: draft, personenErlaubt, hinweisText: t('Form for {id} saved', { id: idMitStrich(e.id) }) });
    });
  }

  erledigen(id, { entwurf = null, ergebnis = undefined } = {}) {
    return this.versuche(async () => {
      const { e, ctx } = await this.vorbereiten(id);
      return this.einreihen({ eintrag: e.id, art: 'erledigt', von: ctx.geraet }, erledigtDateien(ctx, e, ergebnis), { entwurf, hinweisText: t('Entry {id} saved as done', { id: idMitStrich(e.id) }) });
    });
  }

  /** Priorität und Dringlichkeit eines Eintrags ändern (`rang` 1 bis 3, `dringend` Ja oder Nein; null lässt es stehen). */
  rangAendern(id, { rang = null, dringend = null } = {}) {
    return this.versuche(async () => {
      const { e, st, ctx } = await this.vorbereiten(id);
      const sendung = rangDateien(ctx, e, st, { rang, dringend });
      if (sendung.unveraendert) return { ok: true, id: null, unveraendert: true };
      return this.einreihen({ eintrag: e.id, art: 'rang', rang, dringend, von: ctx.geraet }, sendung, { hinweisText: t('Priority of {id} saved', { id: idMitStrich(e.id) }) });
    });
  }

  /** Postpone an entry until the day `until` (YYYY-MM-DD, after today). */
  postpone(id, { until } = {}) {
    return this.versuche(async () => {
      const { e, st, ctx } = await this.vorbereiten(id);
      const sendung = postponeFiles(ctx, e, st, { until, today: lokalesDatum(this.jetzt()) });
      return this.einreihen({ eintrag: e.id, art: 'postpone', until, von: ctx.geraet }, sendung, { hinweisText: t('Entry {id} postponed until {date}', { id: idMitStrich(e.id), date: until }) });
    });
  }

  /** Einen Eintrag verwerfen; der Grund ist Pflicht. (Nicht `verwerfen`: so heißt der Eingriff, der eine Sendung zurücknimmt.) */
  eintragVerwerfen(id, { grund, entwurf = null, personenErlaubt = false } = {}) {
    return this.versuche(async () => {
      const { e, ctx } = await this.vorbereiten(id);
      return this.einreihen({ eintrag: e.id, art: 'verwerfen', satz: String(grund ?? '').trim(), von: ctx.geraet }, verwerfenDateien(ctx, e, grund),
        { entwurf, personenErlaubt, hinweisText: t('Entry {id} saved as dropped', { id: idMitStrich(e.id) }) });
    });
  }

  /** Neu adressieren an beliebige Adressen (`an`: Liste wie `project:NAME`, `user`, `host:NAME`); der Satz ist optional. */
  neuAdressieren(id, { an, projekt = null, satz = '', entwurf = null, personenErlaubt = false } = {}) {
    return this.versuche(async () => {
      const { e, ctx } = await this.vorbereiten(id);
      const sendung = routeDateien(ctx, e, { to: an, project: projekt, reason: satz });
      if (sendung.unveraendert) return { ok: true, id: null, unveraendert: true };
      return this.einreihen({ eintrag: e.id, art: 'adressieren', an, satz: String(satz ?? '').trim(), von: ctx.geraet },
        sendung, { entwurf, personenErlaubt, hinweisText: t('Entry {id} addressed anew', { id: idMitStrich(e.id) }) });
    });
  }

  /** Ein Nachtrag zu einem beliebigen Eintrag; bei einer Frage ohne Antwort und ohne Status. */
  nachtragen(id, { text, anhaenge = [], entwurf = null, personenErlaubt = false } = {}) {
    return this.versuche(async () => {
      const { e, ctx } = await this.vorbereiten(id);
      const sendung = antwortDateien(ctx, e, { text, anhaenge, nachtrag: true });
      return this.einreihen({ eintrag: e.id, art: 'nachtrag', text: String(text ?? '').trim(), anhaenge, von: ctx.geraet },
        sendung, { entwurf, personenErlaubt, hinweisText: t('Addendum to {id} saved', { id: idMitStrich(e.id) }) });
    });
  }

  einsortieren(id, { ziel, satz = '', entwurf = null, personenErlaubt = false } = {}) {
    return this.versuche(async () => {
      const { e, ctx } = await this.vorbereiten(id);
      const sendung = routeDateien(ctx, e, ziel === 'user' ? { to: ['user'], reason: satz } : { to: [`project:${ziel}`], project: ziel, reason: satz });
      return this.einreihen({ eintrag: e.id, art: 'einsortieren', ziel, satz: String(satz ?? '').trim(), von: ctx.geraet },
        sendung, { entwurf, personenErlaubt, hinweisText: ziel === 'user' ? t('Entry {id} filed to you.', { id: idMitStrich(e.id) }) : t('Entry {id} filed to {target}.', { id: idMitStrich(e.id), target: ziel }) });
    });
  }

  anlegen({ art, titel, an = null, text = '', rang = 2, dringend = false, anhaenge = [], labels = [], entwurf = null, personenErlaubt = false }) {
    return this.versuche(async () => {
      const { ctx } = await this.vorbereiten(null);
      const sendung = anlegenDateien(ctx, { art, titel, an, text, rang, dringend, anhaenge, labels });
      return this.einreihen({ eintrag: sendung.id, art: 'anlegen', neueArt: art, eintragTitel: String(titel).trim(), anhaenge, von: ctx.geraet },
        sendung, { entwurf, personenErlaubt, hinweisText: t('Entry {id} saved', { id: idMitStrich(sendung.id) }) });
    });
  }

  // ---- Eingriffe des Nutzers

  sendung(id) { return this.db.lies('schlange', id); }

  /** Legt den Entwurf zurück, aus dem die Sendung entstand, und nimmt sie aus der Warteschlange. */
  async zuruecknehmen(id) {
    const s = await this.sendung(id);
    if (!s || s.zustand === 'gesendet' || s.zustand === 'sendet') return false;
    if (s.entwurf?.wert && !(await this.db.lies('entwuerfe', s.entwurf.schluessel))) {
      await this.db.schreibe('entwuerfe', { ...s.entwurf.wert, schluessel: s.entwurf.schluessel, zeit: this.jetzt() });
    }
    // The form.txt of a form is rebuilt from its draft; a draft of attachments would be left over without a view
    if (s.entwurf && !s.formular && s.anhaenge?.length && !(await this.db.lies('entwuerfe', `anhaenge/${s.entwurf.schluessel}`))) {
      await this.db.schreibe('entwuerfe', { anhaenge: s.anhaenge, schluessel: `anhaenge/${s.entwurf.schluessel}`, zeit: this.jetzt() });
    }
    await this.db.entferne('schlange', id);
    this.beiAenderung();
    return true;
  }

  /**
   * Entwurf verwerfen (Erfassen): Text und Anhänge des Entwurfs `schluessel` werden gelöscht, der Hinweis bietet zehn Sekunden
   * Rückgängig an. Rückgängig stellt beides wieder her, es sei denn, im Entwurf steht inzwischen wieder etwas.
   */
  async verwirfEntwurf(schluessel) {
    const anhangKey = `anhaenge/${schluessel}`;
    const text = await this.db.lies('entwuerfe', schluessel);
    const anhang = await this.db.lies('entwuerfe', anhangKey);
    if (!text && !anhang) return { ok: false };
    await this.db.entferne('entwuerfe', schluessel);
    await this.db.entferne('entwuerfe', anhangKey);
    this.beiAenderung();
    this.hinweis({
      text: t('Draft discarded'),
      nicht: t('There is something in the draft again. It stays as it is.'),
      rueckgaengig: async () => {
        if ((await this.db.lies('entwuerfe', schluessel)) || (await this.db.lies('entwuerfe', anhangKey))) return false;
        if (text) await this.db.schreibe('entwuerfe', text);
        if (anhang) await this.db.schreibe('entwuerfe', anhang);
        this.beiAenderung();
        return true;
      },
    });
    return { ok: true };
  }

  /** Rückgängig: solange die Sendung noch nicht unterwegs ist. */
  rueckgaengig(id) { return this.zuruecknehmen(id); }

  verwerfen(id) { return this.zuruecknehmen(id); }

  /** Trotzdem senden, Als Nachtrag senden: ohne Prüfung auf Konflikte, Antworten als reiner Nachtrag. */
  async senden(id) {
    const s = await this.sendung(id);
    if (!s || s.zustand === 'gesendet' || s.zustand === 'sendet' || !maySendAnyway(s)) return false;
    const { titel, grund, ...rest } = s;
    await this.db.schreibe('schlange', { ...rest, zustand: 'liegt', trotzdem: true, gewartet: true, sendenAb: this.jetzt(), nichtVor: undefined });
    this.beiAenderung();
    this.plane();
    return true;
  }

  /** Erneut senden: nach einem neuen Token oder einem Fehler; die Prüfung auf Konflikte gilt weiter. */
  async erneut(id) {
    const s = await this.sendung(id);
    if (!s || !['token', 'verboten', 'fehler'].includes(s.zustand)) return false;
    const { grund, ...rest } = s;
    await this.db.schreibe('schlange', { ...rest, zustand: 'liegt', gewartet: true, sendenAb: this.jetzt(), nichtVor: undefined });
    this.beiAenderung();
    this.plane();
    return true;
  }

  /** Nach einer neuen Anmeldung: alles, was am Token scheiterte, geht noch einmal los. */
  async erneutAlle() {
    for (const s of await this.db.alle('schlange')) if (s.zustand === 'token' || s.zustand === 'verboten') await this.erneut(s.id);
  }

  /** Das Gerät meldet Netz oder der Abgleich gelang: was auf Netz wartet, geht jetzt los. */
  async weckeNetz() {
    for (const s of await this.db.alle('schlange')) {
      if (s.zustand === 'liegt' && s.warteArt === 'netz') await this.db.schreibe('schlange', { ...s, nichtVor: undefined, warteArt: undefined });
    }
    return this.lauf();
  }

  /** Beim Start: eine Sendung, die beim Beenden der App unterwegs war, liegt wieder (siehe Kopf: der zweite Versuch ist harmlos). */
  async aufraeumenBeimStart() {
    for (const s of await this.db.alle('schlange')) if (s.zustand === 'sendet') await this.db.schreibe('schlange', { ...s, zustand: 'liegt' });
    await this.raeume();
    this.beiAenderung();
    this.plane();
  }

  // ---- Senden

  /** Plant den nächsten Lauf: zur nächsten Sendung, die raus darf. */
  async plane() {
    this.zeitgeber.loesche(this.timer);
    this.timer = null;
    const liegt = (await this.db.alle('schlange')).filter((s) => s.zustand === 'liegt');
    if (!liegt.length) return;
    const faellig = Math.min(...liegt.map((s) => Math.max(s.sendenAb ?? 0, s.nichtVor ?? 0)));
    this.timer = this.zeitgeber.setze(() => { this.timer = null; this.lauf(); }, Math.max(0, faellig - this.jetzt()));
  }

  /** Sendet, was raus darf; läuft schon ein Lauf, wird danach noch einmal geprüft. */
  lauf() {
    if (this.laeuft) { this.nochmal = true; return this.laeuft; }
    this.laeuft = (async () => {
      try {
        do { this.nochmal = false; await this.laufEinmal(); } while (this.nochmal);
      } finally { this.laeuft = null; this.meldeNachgeholt(); await this.plane(); }
    })();
    return this.laeuft;
  }

  async setze(s, teil) {
    const neu = { ...s, ...teil };
    await this.db.schreibe('schlange', neu);
    this.beiAenderung();
    return neu;
  }

  async laufEinmal() {
    for (;;) {
      const jetzt = this.jetzt();
      const liste = (await this.db.alle('schlange')).filter((s) => s.zustand === 'liegt' && (s.sendenAb ?? 0) <= jetzt && (s.nichtVor ?? 0) <= jetzt)
        .sort((a, b) => (a.zeit ?? 0) - (b.zeit ?? 0));
      if (!liste.length) return;
      let wie;
      try { wie = await this.sendeEine(liste[0]); } catch (e) {
        // Ein Fehler im eigenen Code darf die Sendung nicht auf „wird gesendet“ stehen lassen
        const s = await this.sendung(liste[0].id);
        if (s) await this.setze(s, { zustand: 'fehler', grund: t('Sending failed ({error}).', { error: String(e?.message ?? e) }) });
        wie = 'halt';
      }
      if (wie === 'halt') return;
    }
  }

  /** The IDs of the entry folders a submission writes into or is about. */
  folderIds(s) {
    const ids = s.dateien.map((d) => /^entries\/[^/]+\/([^/]+)\//.exec(d.pfad)?.[1]).filter(Boolean);
    return [...new Set([...ids, ...(s.eintrag ? [s.eintrag] : [])])];
  }

  /**
   * The world as the conflict check needs it: the stored state with the folders of this submission read just now. It does
   * not wait for the sync, which after an update can take minutes (it then loads every folder of the list again).
   */
  async freshWorld(s, quelle, step) {
    const ids = this.folderIds(s);
    const r = await fetchFolders({ fetch: this.fetch, db: this.db, quelle, ids, jetzt: this.jetzt, ms: this.ms,
      onProgress: (fertig, gesamt) => step({ was: 'pruefen', fertig, gesamt }), onRetry: (versuch, gesamt) => step({ was: 'wiederholen', versuch, gesamt }) });
    await merkeUhr(this.db, r.serverzeit, this.jetzt());
    const stand = await leseStand(this.db);
    const pfade = new Map([...(stand?.pfade ?? [])].filter(([p]) => !ids.some((id) => p.startsWith(`${pfadEintrag(id)}/`))));
    for (const [p, text] of r.texts) pfade.set(p, text);
    const welt = baueWelt({ pfade, baum: stand?.baum ?? null, schlange: await this.db.alle('schlange'), jetzt: this.jetzt() });
    return { welt, paths: r.paths };
  }

  /** Syncs in the background after a submission and then clears it from the queue. */
  nachziehen(id) {
    this.nachlauf = (async () => {
      // Twice at most: the first call may join a sync that started before the commit
      for (let i = 0; i < 2; i++) {
        const a = await this.abgleich();
        if (!a.ok) return;
        await this.raeume();
        // Only a sent submission waits for the state; a conflict stays in the queue until the user decides
        if ((await this.sendung(id))?.zustand !== 'gesendet') return;
      }
    })().catch(() => {});   // the sync shows its own errors, and the next one clears the queue
  }

  /** Eine Sendung: Ordner des Eintrags frisch lesen, auf Konflikte prüfen, Commit schreiben. Ergebnis 'weiter' oder 'halt' (nichts mehr versuchen). */
  async sendeEine(s0) {
    const quelle = await this.anmeldung();
    if (!quelle) return 'halt';
    let s = s0;
    const liegen = async (teil) => { await this.setze(s, { zustand: 'liegt', warteArt: undefined, schritt: undefined, gewartet: true, ...teil }); return 'halt'; };
    // Fehler des Abgleichs und des Sendens: netz und limit bleiben liegen, 401 wird zum Token, der Rest steht in der Zeile
    const behandle = async (f) => {
      // A request without an answer: the line says so and counts down to the next attempt
      if (f.frist) return liegen({ nichtVor: this.jetzt() + NETZ_WIEDER_MS, grund: t('GitHub did not answer within {n} seconds.', { n: Math.ceil(f.frist / 1000) }) });
      if (f.art === 'netz' || f.art === 'abgebrochen') {
        // Einmal je Sendung sagen, dass sie auf Netz wartet: nach Ablauf von Rückgängig verschwindet sonst jedes Zeichen von ihr
        const wer = sendungText(s) || t('The submission');
        const gesagt = s.netzGemeldet || this.meldung(t('{what} is waiting for the network and goes out as soon as you are online.', { what: wer })) !== false;
        return liegen({ nichtVor: this.jetzt() + NETZ_WIEDER_MS, warteArt: 'netz', netzGemeldet: gesagt });
      }
      if (f.art === 'limit') return liegen({ nichtVor: f.bis ?? this.jetzt() + WIEDER_MS });
      if (f.art === 'token') { await this.setze(s, { zustand: 'token' }); return 'halt'; }
      if (f.art === 'verboten') { await this.setze(s, { zustand: 'verboten' }); return 'halt'; }
      if (f.art === 'nicht-gefunden') { await this.setze(s, { zustand: 'fehler', grund: t('GitHub does not find the repository. Check under More that repository and token belong together.') }); return 'halt'; }
      if ((f.status ?? 0) >= 500 || f.art === 'intern') return liegen({ nichtVor: this.jetzt() + WIEDER_MS, grund: t('GitHub answers with status {status}.', { status: f.status ?? '?' }) });
      if (f.art === 'ungueltig') { await this.setze(s, { zustand: 'fehler', grund: t('The submission does not go out because the app considers it invalid ({reason}). Discard it and enter it again.', { reason: f.message }) }); return 'halt'; }
      await this.setze(s, { zustand: 'fehler', grund: t('GitHub rejects the submission ({reason}).', { reason: f.message ?? f.art }) });
      return 'halt';
    };
    // Meldet das Gerät kein Netz, wartet die Sendung gleich, ohne je „wird gesendet“ zu zeigen
    await this.pruefeNetz();   // Probe: ein VPN hält navigator.onLine im Flugmodus auf true
    if (!this.amNetz()) return behandle(new AbgleichFehler('netz', t('The device reports no network')));
    // A new entry has nothing to conflict with; only a repeated attempt looks whether its files arrived after all
    const check = s.art !== 'anlegen' || Boolean(s0.versucht);
    const total = check ? 3 : 2;
    const step = async (schritt) => {
      s = await this.setze(s, { schritt: { ...schritt, nr: schritt.was === 'speichern' ? total : schritt.was === 'hochladen' ? total - 1 : schritt.was === 'pruefen' ? 1 : s.schritt?.nr, total } });
    };
    s = await this.setze(s0, { zustand: 'sendet', versucht: true, schritt: undefined, grund: undefined });
    let dateien = s.dateien;
    let nachricht = s.nachricht;
    let schonDa = false;
    try {
      if (check) {
        await step({ was: 'pruefen' });
        const { welt, paths } = await this.freshWorld(s, quelle, step);
        schonDa = s.dateien.every((d) => paths.has(d.pfad));
        if (!schonDa && !s.trotzdem) {
          const k = konfliktVon(welt, s);
          if (k) {
            await this.setze(s, { zustand: 'konflikt', schritt: undefined, ...k });
            this.nachziehen(s.id);
            return 'weiter';
          }
        } else if (!schonDa && !s.alsNachtrag && (s.art === 'antwort' || s.art === 'urteil') && finde(welt.eintraege, s.eintrag)) {
          // Als Nachtrag senden: allein der Text, ohne Answer, Verdict und Status. A form goes without form.txt: claude-form
          // reads the last form.txt of an addendum and would replace the valid answer with this one.
          const e = finde(welt.eintraege, s.eintrag);
          const st = welt.buch.zustand(e);
          const ctx = await this.kontext(welt, await this.zeit());
          const neu = s.art === 'antwort'
            ? antwortDateien(ctx, e, { wahl: s.wahl, text: s.text, nachtrag: true, anhaenge: s.formular ? [] : s.anhaenge ?? [] })
            : urteilDateien(ctx, e, st, s.antwort, { nachtrag: true });
          dateien = neu.dateien; nachricht = neu.nachricht;
          s = await this.setze(s, { dateien, nachricht, alsNachtrag: true });
        }
      }
      if (!schonDa) {
        const bei = (z) => {
          const was = { blobs: 'hochladen', zweig: 'speichern', baum: 'speichern', wiederholen: 'wiederholen' }[z.phase];
          // Not awaited: the display must not slow the requests down. The writes keep their order in the database.
          if (was) progress = progress.then(() => step({ was, fertig: z.fertig, gesamt: z.gesamt, versuch: z.versuch }));
        };
        let progress = Promise.resolve();
        let r;
        try {
          r = await sendeCommit({ fetch: this.fetch, quelle: { repo: quelle.repo, token: quelle.token, zweig: quelle.zweig ?? 'main' }, dateien, nachricht, takt: this.takt, jetzt: this.jetzt, ms: this.ms, bei });
        } finally { await progress; }   // no late progress write may overwrite the result
        await merkeUhr(this.db, r.serverzeit, this.jetzt());
        s = await this.setze(s, { zustand: 'gesendet', zeit: this.jetzt(), schritt: undefined, dateien, commit: r.commit });
      } else {
        s = await this.setze(s, { zustand: 'gesendet', zeit: this.jetzt(), schritt: undefined });
      }
    } catch (e) {
      if (e?.name !== 'AbgleichFehler') throw e;
      return behandle(e);
    }
    if (s0.gewartet) this.nachgeholt.push({ wer: sendungText(s), zeit: s.zeit });
    // Danach gleicht der Schreiber ab: die Dateien stehen dann im Stand, und die Sendung verlässt die Warteschlange.
    // Nothing waits for that sync, so the next submission goes out right away.
    this.nachziehen(s.id);
    return 'weiter';
  }

  /** Nach einem Lauf: was gewartet hatte und jetzt raus ist, meldet ein Hinweis mit der Uhrzeit (das Band verschwindet sonst ohne Wort). */
  meldeNachgeholt() {
    const fertig = this.nachgeholt.splice(0);
    if (!fertig.length) return;
    const um = uhrzeit(fertig.at(-1).zeit);
    this.meldung(fertig.length === 1 ? t('{what} sent at {time}.', { what: fertig[0].wer || t('The submission'), time: um }) : tn('1 submission sent at {time}.', '{n} submissions sent at {time}.', fertig.length, { time: um }));
  }

  /** Entfernt gesendete Sendungen, deren Dateien der Abgleich schon kennt. */
  async raeume() {
    const baum = await this.db.lies('baum', 'stand');
    if (!baum) return;
    const pfade = baumPfade(baum);
    let geaendert = false;
    for (const s of await this.db.alle('schlange')) {
      if (s.zustand === 'gesendet' && s.dateien?.length && s.dateien.every((d) => pfade.has(d.pfad))) { await this.db.entferne('schlange', s.id); geaendert = true; }
    }
    if (geaendert) this.beiAenderung();
  }
}
