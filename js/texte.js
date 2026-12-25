// Texte des Abgleichs und des Speichers für Mehr: Wortlaut nach dem Entwurf der App (Abschnitte Zustände, Offline und
// Abgleich, Mehr) und den Regeln des Betreibers für Handy, Text und Doku (UOF-4, UOF-6, URM-3, URM-4, TXT-3 bis
// TXT-12). Reine Funktionen, damit node --test den Wortlaut prüft; Zeiten rechnen sie in der Zeitzone des Geräts.

import { t, tn } from './i18n.js';

const zwei = (n) => String(n).padStart(2, '0');
const tag = (d) => `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;

/** 14:07 (24 Stunden, Ortszeit). */
export function uhrzeit(ms) {
  const d = new Date(ms);
  return `${zwei(d.getHours())}:${zwei(d.getMinutes())}`;
}

/** heute um 14:07, gestern um 14:07, sonst 2026-11-12 14:07 (TXT-6). */
export function tagUndUhr(ms, jetzt) {
  const heute = new Date(jetzt);
  const gestern = new Date(jetzt);
  gestern.setDate(heute.getDate() - 1);
  const d = new Date(ms);
  if (tag(d) === tag(heute)) return t('today at {time}', { time: uhrzeit(ms) });
  if (tag(d) === tag(gestern)) return t('yesterday at {time}', { time: uhrzeit(ms) });
  return `${tag(d)} ${uhrzeit(ms)}`;
}

/** 1 Datei, 514 Dateien, keine Datei (TXT-10). */
export const dateien = (n) => (n === 0 ? t('no file') : tn('1 file', '{n} files', n));

/** Zeile Abgleich in Mehr: wann zuletzt und wie viele Dateien. */
export function abgleichZeile(zustand, jetzt) {
  if (zustand.phase === 'ohne-anmeldung') return t('not signed in');
  if (!zustand.letzter) return t('not synced yet');
  return `${tagUndUhr(zustand.letzter.geprueft, jetzt)}, ${dateien(zustand.letzter.dateien)}`;
}

/** Fortschritt mit echter Gesamtzahl (URM-3): Text und Werte für den Balken; ohne Gesamtzahl unbestimmt. */
export function fortschrittAnzeige(fortschritt) {
  if (fortschritt?.phase === 'baum' && fortschritt.gesamt) {
    return {
      text: t('Syncing: file list, part {done} of {total}', { done: fortschritt.fertig, total: fortschritt.gesamt }),
      wert: fortschritt.fertig, max: fortschritt.gesamt,
    };
  }
  if (!fortschritt || fortschritt.phase !== 'dateien' || !fortschritt.gesamt) {
    return { text: t('Syncing: fetching the file list'), wert: null, max: null };
  }
  return {
    text: t('Syncing: {done} of {total}', { done: fortschritt.fertig, total: dateien(fortschritt.gesamt) }),
    wert: fortschritt.fertig, max: fortschritt.gesamt,
  };
}

/** Der Hinweis unter dem Fortschritt des ersten Abgleichs: er geht beim nächsten Öffnen weiter. */
export const WEITER_BEIM_OEFFNEN = t('If syncing is interrupted, it continues where it stopped the next time you open the app.');

const SENDUNG_WORT = {
  antwort: (n) => tn('one reply', '{n} replies', n),
  urteil: (n) => tn('one verdict', '{n} verdicts', n),
  anlegen: (n) => tn('one new entry', '{n} new entries', n),
  erledigt: (n) => tn('one completion', '{n} completions', n),
  einsortieren: (n) => tn('one filing', '{n} filings', n),
};
const SONSTIGE_SENDUNG = (n) => tn('one submission', '{n} submissions', n);

/** „eine Antwort und 2 neue Einträge“: was noch nicht gesendet ist, nach Art der Sendung (`sendungen` sind Sendungen oder ihre Arten). */
export function wartendText(sendungen) {
  const zahl = new Map();
  for (const s of sendungen) { const a = typeof s === 'string' ? s : s.art; zahl.set(a, (zahl.get(a) ?? 0) + 1); }
  const teile = [...zahl].map(([a, n]) => (SENDUNG_WORT[a] ?? SONSTIGE_SENDUNG)(n));
  if (teile.length < 2) return teile[0] ?? '';
  return t('{list} and {last}', { list: teile.slice(0, -1).join(', '), last: teile.at(-1) });
}

/**
 * Zeile Speicher in Mehr und eine Warnung, wenn Sendungen in der Schlange liegen und der Speicher nicht gesichert ist.
 * `schlange` sind die Sendungen, die noch nicht gesendet sind.
 */
export function speicherAnzeige(speicher, art, schlange = []) {
  const wartet = wartendText(schlange);
  if (art === 'arbeitsspeicher') {
    return { zeile: t('in memory only'), warnung: t('This browser does not allow persistent storage. Everything is gone once you close the app.') };
  }
  const dauerhaft = speicher?.dauerhaft;
  const zeile = dauerhaft === true ? t('persistence granted') : dauerhaft === false ? t('managed by the browser') : t('not checked');
  const warnung = dauerhaft !== true && wartet
    ? t('The browser may clear the storage. Not sent yet: {waiting}. This could get lost.', { waiting: wartet }) : null;
  return { zeile, warnung };
}

/** Die ruhige Zeile oben ohne Netz (UOF-4). */
export const ohneNetzZeile = (stand) => (stand
  ? t('Offline: as of {time}. New items arrive once the network is back.', { time: uhrzeit(stand) })
  : t('Offline: new items arrive once the network is back.'));

/**
 * Was Mehr zu einem Fehler des Abgleichs zeigt. ton: ruhig (ein Zustand wie ohne Netz), warnung oder fehler; aktion:
 * erneut (Erneut versuchen), token (Neues Token eintragen, kommt mit der Anmeldung in Teil D) oder null.
 * `stand` ist der Zeitpunkt des letzten vollständigen Abgleichs (ms) oder null.
 */
export function fehlerAnzeige(fehler, stand) {
  const bleibt = stand ? t('Your data as of {time} is kept.', { time: uhrzeit(stand) }) : t('This device has no data yet.');
  const einzelheiten = [t('Kind: {kind}', { kind: fehler.art }), fehler.status ? t('Status: {status}', { status: fehler.status }) : null, t('Message: {message}', { message: fehler.message }),
    fehler.ursache ? t('Cause: {cause}', { cause: fehler.ursache }) : null].filter(Boolean).join('\n');
  switch (fehler.art) {
    case 'netz':
      return { ton: 'ruhig', symbol: 'cloud_off-f', titel: t('Offline'), satz: `${t('Syncing runs once the network is back.')} ${bleibt}`, aktion: null, einzelheiten };
    case 'limit':
      return {
        ton: 'ruhig', symbol: 'schedule', titel: t('GitHub is throttling'), aktion: null, einzelheiten,
        satz: `${fehler.bis ? t('The next attempt runs at {time}.', { time: uhrzeit(fehler.bis) }) : t('The next attempt runs later.')} ${bleibt}`,
      };
    case 'token':
      return {
        ton: 'warnung', symbol: 'key-f', titel: t('Token expired or revoked'), aktion: 'token', einzelheiten,
        satz: t('Reading and sending need a new token. Your replies stay queued on this device.'),
      };
    case 'verboten':
      return {
        ton: 'warnung', symbol: 'key-f', titel: t('Access denied'), aktion: 'token', einzelheiten,
        satz: `${t('GitHub denies the token access. Check that it has the repository and read permission for Contents.')} ${bleibt}`,
      };
    case 'nicht-gefunden':
      return {
        ton: 'fehler', symbol: 'error-f', titel: t('Repository not found'), aktion: 'erneut', einzelheiten,
        satz: `${t('GitHub does not know the repository, or the token has no access to it. Check owner, name and token.')} ${bleibt}`,
      };
    case 'unvollstaendig':
      return {
        ton: 'warnung', symbol: 'cloud_off-f', titel: t('Sync stopped'), aktion: 'erneut', einzelheiten,
        satz: `${t('GitHub keeps failing on bundled requests. The next sync goes on where this one stopped.')} ${bleibt}`,
      };
    case 'zu-gross':
      return {
        ton: 'fehler', symbol: 'error-f', titel: t('Too many files'), aktion: null, einzelheiten,
        satz: `${t('The file list is larger than GitHub returns in one request (100,000 entries or 7 MB).')} ${bleibt}`,
      };
    case 'antwort':
      return {
        ton: 'fehler', symbol: 'cloud_off-f', titel: t('Sync failed'), aktion: 'erneut', einzelheiten,
        satz: `${fehler.status ? t('GitHub does not respond (status {status}).', { status: fehler.status }) : t('GitHub does not respond.')} ${bleibt}`,
      };
    default:
      return {
        ton: 'fehler', symbol: 'cloud_off-f', titel: t('Sync failed'), aktion: 'erneut', einzelheiten,
        satz: `${t('Syncing did not succeed.')} ${bleibt}`,
      };
  }
}

// ---- Teil F: neue Fassung, Installation, Mitteilungen --------------------------------------------------------------
// Text mit **fett** markiert Beschriftungen der Oberfläche (DOB-1); mehr.js macht daraus <strong>.

/** Die Zeile unten und das Band in Mehr, wenn eine neue Fassung wartet (UOF-5). Die Regel nennt den Knopf „Neu laden“; der
 *  Auftrag und der Entwurf der App nennen ihn **Neu starten**, weil die App die Seite wirklich neu startet (Abweichung von UOF-5). */
export const NEUE_FASSUNG = {
  satz: t('New version loaded.'),
  knopf: t('Restart'),
  mehr: {
    titel: t('New version loaded'),
    satz: t('The new version only runs after a restart. Drafts and unsent submissions stay on this device.'),
  },
};
export const NEU_STARTET = t('New version is starting …');

/** Der Abschnitt App installieren (UPL-2). Schritte: Ort vor Aktion, ein Schritt je Zeile (DAN-1 bis DAN-4). */
export function installationAnzeige(installiert) {
  const anmeldung = t('After installing, the app has its own sign-in, separate from a browser tab. Links from other apps open LLM-Post in a tab without it; to work, open the app from the home screen.');
  if (installiert) {
    return { satz: t('LLM-Post is running as an installed app.'), schritte: [], hinweise: [anmeldung] };
  }
  return {
    satz: t('LLM-Post is running in the browser. Installed, it starts without the browser bar, like any app on the home screen.'),
    schritte: [
      t('Open the ⋮ menu in the browser.'),
      t('Tap **Install and create shortcut** in the menu.'),
      t('Confirm the browser\'s question.'),
      t('Then open LLM-Post from the home screen.'),
      t('Enter the token there if the app asks for it.'),
    ],
    hinweise: [
      t('This is the menu item in Vanadium; in Chrome it is usually **Install app**.'),
      anmeldung,
    ],
  };
}

// ---- Mitteilungen über Web-Push ---------------------------------------------------------------------------------------------------
// Nur im Browser mit Service Worker. Text mit **fett** markiert Beschriftungen und Befehle; Sätze in
// Bändern sind reiner Text.

export const WEBPUSH = {
  titel: t('Notifications'),
  absaetze: [
    t('Notifications arrive through Web Push, Google\'s push service. This works in the browser if Google Play services run on this device.'),
  ],
  schritte: { titel: t('How to turn it on'), liste: [
    t('On the computer, run **claude-post webpush setup** and copy the key it shows.'),
    t('Paste the key here and tap **Turn on**.'),
    t('Allow notifications when the browser asks.'),
    t('Tap **Copy subscription**, run **claude-post webpush setup** again and paste the subscription.'),
    t('Check it with **claude-post webpush test**.'),
  ] },
  neben: [t('The push carries no text: the notification always reads “New entries for you”. Tapping it opens **Waiting**.')],
  stand: {
    aus: t('Web Push is off.'),
    an: (host) => t('Web Push is on. Push service: {host}.', { host }),
    nichtUnterstuetzt: t('This browser does not support Web Push. Notifications cannot arrive this way.'),
    gesperrt: t('Notifications are blocked for this site. Allow them in the browser settings.'),
  },
  feld: { beschriftung: t('Public key'), hinweis: t('From the command claude-post webpush setup on the computer, 87 characters.') },
  knoepfe: { an: t('Turn on'), kopieren: t('Copy subscription'), beenden: t('End subscription') },
  ok: { titel: t('Turned on'), satz: (host) => t('The subscription exists at the push service {host}. Now tap Copy subscription and paste it on the computer.', { host }) },
  kopiert: { titel: t('Subscription copied'), satz: t('Paste it into claude-post webpush setup on the computer. It contains the delivery address: do not share it.') },
  beendet: {
    titel: t('Subscription ended'), keins: t('There was no subscription'),
    satz: t('The computer keeps sending until you run claude-post webpush off.'),
  },
  fehler: {
    schluesselTitel: t('Key not usable'),
    schluesselFehlt: t('First paste the public key that claude-post webpush setup shows on the computer.'),
    schluesselZeichen: t('The key contains characters that do not exist in base64url. Copy it again, without spaces or line breaks.'),
    schluesselForm: t('This is not a public VAPID key: it must be 87 characters long. Copy the whole line that claude-post webpush setup shows.'),
    nichtDa: t('Web Push is missing'),
    nichtDaSatz: t('This browser has no service worker, no notifications or no PushManager.'),
    erlaubnisTitel: t('Notifications not allowed'),
    erlaubnisSatz: t('Without permission there is no subscription. Allow notifications for this site in the browser settings and tap Turn on again.'),
    einschaltenTitel: t('Turning on failed'),
    kopierenTitel: t('Copying failed'),
    beendenTitel: t('Ending failed'),
    abfrage: t('Subscription not readable'),
    keinAbo: t('There is no subscription'),
    keinAboSatz: t('Tap Turn on first.'),
    keinWorker: t('No service worker registered'),
    browser: t('The browser reports:'),
  },
};
