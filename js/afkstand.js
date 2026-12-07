// Stand eines Laufs von claude-afk, gelesen aus dem, was im Datenrepo liegt: Hinweise der Statusdateien, Nachträge
// des Wächters und Kind-Einträge (Aufträge „afk: …“ und Fragen). Reine Funktionen; die Worte stehen in ansichtstexte.js.
// Der Laufzustand auf dem Rechner (stand.json) ist für die App nicht erreichbar. Freitext wie „WAITING FOR APPROVAL“
// wird nicht gedeutet: er sagt auch „nichts außer Merge“.
import { ulidZeit } from './format.js';
import { anDich } from './zustand.js';

const HINWEIS = 'claude-afk';
const AUFTRAG = 'Auftrag für claude-afk';
const WAECHTER = /^Wächter \([^\n]*Ergebnis: ([^.\n]+)\./;
const UEBERNOMMEN = /^claude-afk, Lauf [^:\n]+: auf (\S+) übernommen/;
const NUR_RESERVIERT = /^claude-afk: Lauf \S+ beendet/;

const istAuftrag = (e) => e.head.body.trimStart().startsWith(AUFTRAG);

/** Rechner und Beginn der laufenden Übernahme; eine erneute Übernahme desselben Halters verschiebt den Beginn nicht. */
export function arbeitVon(e) {
  let beginn = null;
  let halter = null;
  let rechner = null;
  for (const ev of e.events) {
    if (ev.type !== 'status' || ev.doc.get('Status') === null) continue;
    if (ev.doc.get('Status') !== 'in_progress') { beginn = halter = rechner = null; continue; }
    const wer = ev.doc.get('Holder');
    if (beginn === null || wer !== halter) beginn = ulidZeit(ev.ulid);
    halter = wer;
    rechner = (ev.doc.get('By') || '').split(', ')[1] || null;
  }
  return { rechner, seit: beginn };
}

/** Wann sich zuletzt etwas getan hat (Ereignis oder neuer Auftrag); null, wenn seit der Anlage nichts geschah. */
export function bewegtAm(w, e) {
  const zeiten = e.events.map((ev) => ulidZeit(ev.ulid));
  for (const kind of w.kinder.get(e.id) ?? []) {
    if (istAuftrag(kind)) zeiten.push(w.buch.zustand(kind).created);
  }
  return zeiten.length ? Math.max(...zeiten) : null;
}

/**
 * Die Statuswechsel ohne bloße Reservierungen: Ein Lauf übernimmt Einträge vorab; was er nicht bearbeitet, gibt er mit
 * „claude-afk: Lauf … beendet“ zurück. Übernahme und Rückgabe ändern dann nichts an der Spur des früheren Laufs.
 */
function wechselOhneReservierung(e) {
  const wechsel = [];
  let uebernahmen = [];
  for (const ev of e.events) {
    if (ev.type !== 'status' || ev.doc.get('Status') === null) continue;
    if (ev.doc.get('Status') === 'in_progress') { uebernahmen.push(ev); continue; }
    if (!uebernahmen.length || !NUR_RESERVIERT.test(ev.doc.get('Note') || '')) wechsel.push(...uebernahmen, ev);
    uebernahmen = [];
  }
  return [...wechsel, ...uebernahmen];
}

/**
 * Der Stand von claude-afk zu einem offenen Eintrag, den niemand hält: { art, … } oder null, wenn nichts darauf
 * hinweist. Eine spätere Übernahme ohne claude-afk löscht die Spur des früheren Laufs.
 */
export function afkStand(w, e) {
  let uebernahme = '';
  let letzter = null;
  for (const ev of wechselOhneReservierung(e)) {
    letzter = ev;
    if (ev.doc.get('Status') === 'in_progress') uebernahme = ev.name;
  }
  const notiz = letzter?.doc.get('Note') || '';
  const hinweis = notiz.startsWith(HINWEIS) ? notiz : null;
  let waechter = null;
  let blockiert = false;
  let zweig = null;
  let spurAm = hinweis ? ulidZeit(letzter.ulid) : null;
  for (const ev of e.events) {
    if (ev.type !== 'addendum' || ev.name < uebernahme) continue;
    const text = ev.doc.body.trimStart();
    const urteil = WAECHTER.exec(text);
    const merge = UEBERNOMMEN.exec(text);
    if (urteil) { waechter = { ergebnis: urteil[1], commits: /^Arbeit liegt:/m.test(text) }; blockiert = false; }
    else if (merge) zweig = merge[1];
    else if (text.startsWith('claude-afk: BLOCKED')) blockiert = true;
    else continue;
    spurAm = Math.max(spurAm ?? 0, ulidZeit(ev.ulid));
  }

  const kinder = (w.kinder.get(e.id) ?? []).map((k) => ({ e: k, st: w.buch.zustand(k) }))
    .filter(({ st }) => st.status === 'open' || st.status === 'waiting');
  const auftrag = kinder.filter(({ e: k, st }) => istAuftrag(k) && st.created > (spurAm ?? 0))
    .sort((a, b) => a.st.created - b.st.created).at(-1);
  if (auftrag) return { art: 'eingereiht', rechner: /^Rechner: (\S+)/m.exec(auftrag.e.head.body)?.[1] ?? null };
  if (spurAm === null) return null;

  if (w.buch.zustand(e).status === 'waiting') return { art: 'bedingungErfuellt' };
  const frage = kinder.find(({ e: k, st }) => st.ready && anDich(k) && ['question', 'approval', 'test'].includes(k.head.get('Kind')));
  if (frage) return { art: 'frage', kind: frage.e.head.get('Kind'), id: frage.e.id };
  if (blockiert) return { art: 'blockiert' };
  if (zweig) return { art: 'uebernommen', zweig };
  if (waechter) {
    if (waechter.ergebnis === 'freigegeben') return { art: waechter.commits ? 'merge' : 'geprueft' };
    if (waechter.ergebnis === 'freigegeben mit Mängeln') return { art: 'maengel' };
    if (waechter.ergebnis === 'abgelehnt') return { art: 'abgelehnt' };
  }
  if (!hinweis) return null;
  if (hinweis.includes('wartet auf dein Ja')) return { art: 'bewertet' };
  if (hinweis.includes('wartet auf Durchsicht')) return { art: 'durchsicht' };
  if (/abgebrochen|endete vorzeitig/.test(hinweis)) return { art: 'abgebrochen', rechner: /Rechner ([^,;]+)/.exec(hinweis)?.[1] ?? null };
  return null;
}
