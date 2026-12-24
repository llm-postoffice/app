// Wortlaut der Ansichten: Zeiten, Mehrzahlen, Zustandswörter und die Wörter der Warteschlange. Reine Funktionen ohne
// Browser, damit node --test den Wortlaut prüft. Die Wörter folgen den Zustandswörtern des Postwerkzeugs (Abschnitt
// „Liste und Zustandswörter“ seines Formats) und dem Entwurf der App: „wartet auf deine Antwort seit 13:47“, nie
// „bereit“ oder „aktiv“ allein (TXT-12). Zeiten rechnen sie in der Zeitzone des Geräts (TXT-6).
import { t, tn } from './i18n.js';
import { uhrzeit } from './texte.js';

const zwei = (n) => String(n).padStart(2, '0');
const tag = (d) => `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
const istHeute = (ms, jetzt) => tag(new Date(ms)) === tag(new Date(jetzt));

/** 2026-11-20 10:03:12: Datum und Uhrzeit mit Sekunden in der Zeitzone des Geräts (ISO 8601, TXT-6). */
export const datumZeit = (ms) => { const d = new Date(ms); return `${tag(d)} ${zwei(d.getHours())}:${zwei(d.getMinutes())}:${zwei(d.getSeconds())}`; };

/** seit 13:47 (heute) oder seit 2026-11-12 18:13 (ISO 8601, TXT-6); der Aufrufer setzt „seit“ davor. */
export const zeitpunkt = (ms, jetzt) => (istHeute(ms, jetzt) ? uhrzeit(ms) : `${tag(new Date(ms))} ${uhrzeit(ms)}`);

/** um 14:09 (heute) oder am 2026-11-12 (sonst). */
export const um = (ms, jetzt) => (istHeute(ms, jetzt) ? t('at {time}', { time: uhrzeit(ms) }) : t('on {date}', { date: tag(new Date(ms)) }));

/** vor 20 min, vor 3 Stunden, vor 2 Tagen (TXT-10: richtige Mehrzahl). */
export function vor(ms, jetzt) {
  const min = Math.max(0, Math.floor((jetzt - ms) / 60000));
  if (min < 1) return t('just now');
  if (min < 60) return t('{n} min ago', { n: min });
  const std = Math.floor(min / 60);
  if (std < 24) return tn('1 hour ago', '{n} hours ago', std);
  const tage = Math.floor(std / 24);
  return tn('1 day ago', '{n} days ago', tage);
}

/** Der Stand von claude-afk in Worten: wer handelt oder worauf gewartet wird (Stand aus `afkStand`). */
export function afkText(a) {
  switch (a.art) {
    case 'eingereiht': return a.rechner ? t('queued for {host}', { host: a.rechner }) : t('queued for claude-afk');
    case 'bedingungErfuellt': return t('condition met, waiting for the next session');
    case 'frage': return { question: t('waiting for your answer on {id}', { id: a.idText }), approval: t('waiting for your approval on {id}', { id: a.idText }), test: t('waiting for your verdict on {id}', { id: a.idText }) }[a.kind];
    case 'blockiert': return t('claude-afk is blocked, waiting for you');
    case 'uebernommen': return t('applied on {branch}, waiting for your review', { branch: a.zweig });
    case 'merge': return t('finished and checked, waiting for the merge');
    case 'geprueft': return t('checked, waiting for your review');
    case 'maengel': return t('approved with defects, waiting for your review');
    case 'abgelehnt': return t('rejected by the reviewer, waiting for you');
    case 'bewertet': return t('assessed, waiting for your yes');
    case 'durchsicht': return t('worked on, waiting for your review');
    default: return a.rechner
      ? t('Run on {host} aborted, waiting for a new run', { host: a.rechner })
      : t('Run aborted, waiting for a new run');
  }
}

/** Alter in Kurzform für eine Zeile der Liste: „gerade eben“, „vor 20 min“, „vor 4 Std.“, „vor 1 Tag“, „vor 3 Wochen“, „vor 4 Mon.“. */
export function kurz(ms, jetzt) {
  const min = Math.max(0, Math.floor((jetzt - ms) / 60000));
  if (min < 1) return t('just now');
  if (min < 60) return t('{n} min ago', { n: min });
  const std = Math.floor(min / 60);
  if (std < 24) return t('{n} h ago', { n: std });
  const tage = Math.floor(std / 24);
  if (tage < 14) return tn('1 day ago', '{n} days ago', tage);
  if (tage < 60) return tn('1 week ago', '{n} weeks ago', Math.floor(tage / 7));
  return t('{n} mo ago', { n: Math.floor(tage / 30) });
}

export const schritte = (n) => tn('1 step', '{n} steps', n);
export const eintraege = (n) => tn('1 entry', '{n} entries', n);
export const abnahmen = (n) => tn('1 acceptance test', '{n} acceptance tests', n);
export const ideen = (n) => tn('1 idea', '{n} ideas', n);

/** Art eines Eintrags: Farbklasse, Wort und Symbol (Entwurf, „Farben je Art und Zustand“). */
export const ARTEN = {
  question: { klasse: 'k-frage', wort: t('Question'), symbol: 'help-f' },
  approval: { klasse: 'k-freigabe', wort: t('Approval'), symbol: 'verified_user-f' },
  test: { klasse: 'k-abnahme', wort: t('Acceptance test'), symbol: 'checklist-f' },
  bug: { klasse: 'k-auftrag', wort: t('Bug'), symbol: 'assignment-f' },
  task: { klasse: 'k-auftrag', wort: t('Task'), symbol: 'assignment-f' },
  plan: { klasse: 'k-auftrag', wort: t('Plan'), symbol: 'assignment-f' },
  message: { klasse: 'k-nachricht', wort: t('Message'), symbol: 'mail-f' },
  idea: { klasse: 'k-nachricht', wort: t('Idea'), symbol: 'lightbulb-f' },
  note: { klasse: 'k-nachricht', wort: t('Note'), symbol: 'edit_note-f' },
};
export const artVon = (kind) => ARTEN[kind] ?? { klasse: 'k-nachricht', wort: t('Entry'), symbol: 'mail-f' };

/** Wörter der Urteile je Schritt: Wort, Bedeutung, Symbol und Rolle der Farbe (Entwurf, Abnahme Schritt für Schritt). */
export const URTEILE = {
  PASS: { bedeutung: t('passed'), symbol: 'check_circle-f', rolle: 's-ok' },
  FAIL: { bedeutung: t('failed'), symbol: 'cancel-f', rolle: 's-fehler' },
  BLOCKED: { bedeutung: t('cannot run'), symbol: 'block-f', rolle: 's-warn' },
  SKIP: { bedeutung: t('skipped on purpose'), symbol: 'skip_next-f', rolle: 's-neutral' },
};

/** Wer hat den Eintrag geschickt? „session:cb56d77f auf rechner-a“ oder „user, handy“. `von` ist der Wert von From. */
export function absenderText(von) {
  const teile = String(von ?? '').split(', ').map((s) => s.trim());
  const wer = teile[0];
  if (!wer) return null;
  const wo = teile[1] && !/^\d{4}-/.test(teile[1]) ? teile[1] : null;
  if (!wo) return { wer, wo: null, trenner: '' };
  return { wer, wo, trenner: wer.startsWith('session:') ? ` ${t('on')} ` : ', ' };
}

/** Wohin geht ein Eintrag? Die Adressen ohne Vorsilbe: project:NAME wird NAME, host:NAME wird „an NAME“. */
export function adressText(adressen) {
  return adressen.map((a) => (a.startsWith('project:') ? a.slice(8) : a.startsWith('host:') ? t('to {name}', { name: a.slice(5) }) : a === 'user' ? t('you') : a)).join(', ');
}

// ---- Warteschlange (UOF-1 bis UOF-3, Entwurf „Zustände der Warteschlange“)

/** Bezeichnung einer Sendung: „Antwort „A““, „Antwort FAIL“, „Einsortieren an dich“. */
export function sendungText(s) {
  // A filled form counts as one whether it answers a question or a test
  if (s.formular) return s.art === 'urteil' && s.verdict ? t('Form, {verdict}', { verdict: s.verdict }) : t('Form');
  switch (s.art) {
    case 'antwort': return s.wahl ? t('Reply “{choice}”', { choice: s.wahl }) : t('Reply');
    case 'urteil': return t('Reply {verdict}', { verdict: s.verdict ?? '' }).trim();
    case 'erledigt': return t('Done');
    case 'einsortieren': return s.ziel === 'user' ? t('Filing to you') : t('Filing to {name}', { name: s.ziel });
    case 'rang': return t('Change priority');
    case 'verwerfen': return t('Discard');
    case 'postpone': return t('Postpone until {date}', { date: s.until });
    case 'adressieren': return t('Readdress');
    case 'nachtrag': return t('Addendum');
    case 'anlegen': return t('New entry');
    default: return '';
  }
}

// The keys are the titles that schreiben.js stores with a conflict.
const KONFLIKT_KURZ = { [t('Already answered')]: t('already answered'), [t('Already filed')]: t('already filed'), [t('Already done')]: t('already done') };

/**
 * Der Satz zur Sendung in der Karte: Symbol, Rolle der Farbe und Text. `ohneNetz` ergänzt „wartet auf Netz“.
 * Zustände: liegt, sendet, gesendet, token, verboten, fehler, konflikt; wer sie setzt, ist die Schreibschicht (schreiben.js).
 */
export function schlangeZeile(s, { ohneNetz = false, jetzt = Date.now() } = {}) {
  const wer = sendungText(s);
  const mit = (text) => (wer ? `${wer} ${text}` : text[0].toUpperCase() + text.slice(1));
  switch (s.zustand) {
    case 'sendet': {
      const what = wer || t('Entry');
      return { symbol: 'sync', rolle: 's-neutral', text: s.schritt?.nr ? `${what} · ${stepText(s.schritt).text}` : t('{what}: sending …', { what }) };
    }
    case 'gesendet':
      return { symbol: 'check_circle-f', rolle: 's-ok', text: t('sent {time}', { time: uhrzeit(s.zeit ?? jetzt) }) };
    case 'token':
      return { symbol: 'error-f', rolle: 's-fehler', text: mit(t('not sent: GitHub rejects the token')) };
    case 'verboten':
      return { symbol: 'error-f', rolle: 's-fehler', text: mit(t('not sent: the token lacks write permission')) };
    case 'fehler':
      return { symbol: 'error-f', rolle: 's-fehler', text: mit(t('not sent: GitHub does not accept the submission')) };
    case 'konflikt':
      return { symbol: 'warning-f', rolle: 's-warn', text: t('not sent: {reason}', { reason: KONFLIKT_KURZ[s.titel] ?? t('already handled') }) };
    default:
      if (!ohneNetz && s.warteArt !== 'netz' && (s.nichtVor ?? 0) > jetzt) return { symbol: 'cloud_upload-f', rolle: 's-warn', text: mit(t('not sent yet, next attempt at {time}', { time: uhrzeit(s.nichtVor) })) };
      return { symbol: 'cloud_upload-f', rolle: 's-warn', text: mit(ohneNetz ? t('not sent yet, waiting for the network') : t('not sent yet')) };
  }
}

function stepText(step) {
  if (!step?.nr) return { text: t('Sending …'), satz: null };
  const v = { n: step.nr, total: step.total, done: Math.min((step.fertig ?? 0) + 1, step.gesamt ?? 1), all: step.gesamt, attempt: step.versuch };
  const text = step.was === 'pruefen' ? (step.gesamt ? t('Sending, step {n} of {total}: checking the entry, file {done} of {all}', v) : t('Sending, step {n} of {total}: checking the entry', v))
    : step.was === 'hochladen' ? t('Sending, step {n} of {total}: uploading file {done} of {all}', v)
      : step.was === 'speichern' ? t('Sending, step {n} of {total}: saving', v)
        : t('Sending, step {n} of {total}: no answer, attempt {attempt} of {all}', v);
  return { text, satz: null };
}

/**
 * Der Zustand einer Sendung auf der Seite „Noch nicht gesendet“ und im Eintrag: Symbol, Rolle, Text und ein Satz, der sagt,
 * was geschieht oder was hilft. `neu` ist wahr, wenn die Sendung ein neuer Eintrag ist.
 */
export function sendungZustand(s, { ohneNetz = false, jetzt = Date.now() } = {}) {
  switch (s.zustand) {
    case 'sendet': return { symbol: 'sync', rolle: 's-neutral', ...stepText(s.schritt) };
    case 'gesendet': return { symbol: 'check_circle-f', rolle: 's-ok', text: t('Sent at {time}', { time: uhrzeit(s.zeit ?? jetzt) }), satz: null };
    case 'token': return { symbol: 'error-f', rolle: 's-fehler', text: t('Not sent: GitHub rejects the token'), satz: t('Enter a new token, then it goes out. Your input stays on this device.') };
    case 'verboten': return { symbol: 'error-f', rolle: 's-fehler', text: t('Not sent: the token lacks write permission'), satz: t('Enter a token with the Contents permission set to read and write. Your input stays on this device.') };
    case 'fehler': return { symbol: 'error-f', rolle: 's-fehler', text: t('Not sent: GitHub does not accept the submission'), satz: t('{reason} Your input stays on this device.', { reason: s.grund ?? t('GitHub did not accept the submission.') }) };
    case 'konflikt': return { symbol: 'warning-f', rolle: 's-warn', text: t('Not sent: {reason}', { reason: KONFLIKT_KURZ[s.titel] ?? t('already handled') }), satz: s.grund ?? t('Another device was faster. Your input was not sent.') };
    default:
      if (s.warteArt === 'netz' || ohneNetz) return { symbol: 'cloud_upload-f', rolle: 's-warn', text: t('Waiting for the network, goes out once you are online'), satz: null };
      if ((s.nichtVor ?? 0) > jetzt) return { symbol: 'schedule', rolle: 's-warn', text: t('Next attempt'), bis: s.nichtVor, jetzt, satz: s.grund ?? null };
      if (s.gewartet && !s.grund) return { symbol: 'schedule', rolle: 's-warn', text: t('Goes out in a moment'), satz: null };
      return { symbol: 'schedule', rolle: 's-warn', text: t('Waiting for a new attempt'), satz: s.grund ?? null };
  }
}

/**
 * Das Band oben in Wartet: Zahl und was geschieht. Die Zahlen: `netz` warten auf Netz, `spaeter` auf einen neuen Versuch,
 * `gleich` gehen als Nächstes raus, `sendet` laufen gerade, `gesendet` sind eben raus, `haengend` brauchen dich. `bis` ist der
 * Zeitpunkt des nächsten Versuchs (ms), `zeit` der des letzten Sendens. Ist alles raus, nennt das Band die Uhrzeit. Die Frist
 * (`frist`) setzt der Aufrufer als laufenden Text an den Satz.
 */
export function schlangeBand({ netz = 0, spaeter = 0, gleich = 0, haengend = 0, sendet = 0, gesendet = 0, bis = null, zeit = null }) {
  const n = netz + spaeter + gleich + haengend + sendet;
  const um = zeit === null ? '' : uhrzeit(zeit);
  if (!n) return { titel: tn('1 submission sent at {time}', '{n} submissions sent at {time}', gesendet, { time: um }), satz: t('The app syncs once more.'), frist: null };
  const titel = tn('One submission not sent yet', '{n} submissions not sent yet', n);
  const teile = [];
  if (sendet) teile.push(tn('One is being sent …', '{n} are being sent …', sendet));
  if (gesendet) teile.push(tn('One was sent at {time}.', '{n} were sent at {time}.', gesendet, { time: um }));
  if (gleich) teile.push(tn('One goes out in a moment.', '{n} go out in a moment.', gleich));
  if (netz) teile.push(tn('One is waiting for the network and goes out once you are online.', '{n} are waiting for the network and go out once you are online.', netz));
  if (spaeter) teile.push(tn('One is waiting for a new attempt.', '{n} are waiting for a new attempt.', spaeter));
  if (haengend) teile.push(tn('One is stuck and needs you.', '{n} are stuck and need you.', haengend));
  return { titel, satz: teile.join(' '), frist: spaeter && bis ? { text: t('Next attempt'), bis } : null };
}

/** Zeile für einen Entwurf einer Abnahme: „Entwurf: 5 von 12 Schritten beurteilt, noch nicht gesendet“. */
export const entwurfZeile = (beurteilt, gesamt) => ({
  symbol: 'edit_note-f', rolle: 's-warn',
  text: tn('Draft: {done} of {n} step judged, not sent yet', 'Draft: {done} of {n} steps judged, not sent yet', gesamt, { done: beurteilt }),
});

// ---- Übersicht „Alle“: Wörter der Filter und der Sortierung

/** Status der Übersicht: Schlüssel, Wort. Die Reihenfolge ist die der Auswahl und der Gruppen. */
export const STATUS_WORTE = [
  { wert: 'dich', text: t('Waiting for you') }, { wert: 'arbeit', text: t('In progress') },
  { wert: 'andere', text: t('Waiting for something else') }, { wert: 'offen', text: t('Open') },
];
/** Priorität: Dringend ist ein eigenes Merkmal, Hoch, Normal und Niedrig stehen für den Rang 1, 2 und 3 und höher. */
export const PRIO_WORTE = [
  { wert: 'dringend', text: t('Urgent') }, { wert: 'hoch', text: t('High') }, { wert: 'normal', text: t('Normal') }, { wert: 'niedrig', text: t('Low') },
];
/** Sortierung: Schlüssel, Wort in der Auswahl und der Satz über der Liste („Gruppiert nach Projekt“). */
export const SORT_WORTE = [
  { wert: 'projekt', text: t('Project'), zeile: t('Grouped by project') },
  { wert: 'prioritaet', text: t('Priority'), zeile: t('Grouped by priority') },
  { wert: 'art', text: t('Kind'), zeile: t('Grouped by kind') },
  { wert: 'status', text: t('Status'), zeile: t('Grouped by status') },
  { wert: 'alter-neu', text: t('Age, newest first'), zeile: t('By age, newest first') },
  { wert: 'alter-alt', text: t('Age, oldest first'), zeile: t('By age, oldest first') },
];
/** Die vier Filter in der Reihenfolge der Chips: Schlüssel im Filter und Wort auf dem Chip. */
export const FILTER_WORTE = [
  { dim: 'status', text: t('Status') }, { dim: 'projekt', text: t('Project') }, { dim: 'art', text: t('Kind') }, { dim: 'prio', text: t('Priority') },
];
