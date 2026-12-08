// Die Listen: Wartet, Abnahmen, Eingang, Ideensammlung und Suche. Jede Funktion bekommt die Welt (welt.js) und den
// Zustand des Abgleichs und gibt Knoten zurück; alle Zustände aus dem Entwurf haben hier einen Ort: lädt, Fehler, leer,
// gefüllt, dazu das Band bei Token abgelaufen. Text aus Einträgen geht nur über el() in den Baum (USI-1).
import { el } from './dom.js';
import { abnahmenNachRechner, eingangListe, ideenListe, karteVon, suche, wartetListe, zaehler } from './welt.js';
import { abnahmen as abnahmenText, schritte as schritteText, um, zeitpunkt } from './ansichtstexte.js';
import { schlangeBandKnoten } from './schlange.js';
import { t, tn } from './i18n.js';
import { band, chipDringend, gruppentitel, karten, knopf, linkKnopf, platz, ruhigeKarte, uebersicht } from './karten.js';
import { fristKnoten } from './frist.js';
import { fehlerAnzeige, fortschrittAnzeige, uhrzeit } from './texte.js';

const BILD_TON = { ruhig: 'blau', warnung: 'warn', fehler: 'fehler' };
const BAND_TON = { ruhig: 'info', warnung: 'warn', fehler: 'fehler' };

/**
 * Die Zeilen unter der Zahl: erst der Stand des Abgleichs („Abgeglichen um 14:07“, „Gleicht gerade ab …“, mit Fehler „Stand von
 * 13:50, seitdem nicht abgeglichen“, ohne Netz „Zuletzt abgeglichen …“), dann was als Nächstes kommt: der nächste Abgleich mit
 * Frist, beim nächsten Netz oder nur von Hand. Es sind immer zwei Zeilen (beim Fehler, den nur du beheben kannst, eine): der
 * Wechsel zwischen den Zuständen ändert die Höhe nicht und schiebt nichts unter dem Finger. Ohne Stand eine leere Liste.
 */
export function standZeile(z, jetzt) {
  const letzter = z.letzter?.geprueft;
  if (!letzter) return [];
  const wann = um(letzter, jetzt);
  const frist = (text) => [text, ' ', fristKnoten(z.naechster, jetzt)];
  if (z.phase === 'laeuft') return [t('Syncing now …'), t('Last synced {when}', { when: wann })];
  if (z.ohneNetz) return [t('Last synced {when}', { when: wann }), t('The app syncs when the network is back.')];
  if (z.phase === 'fehler') return [t('Data as of {time}, not synced since', { time: uhrzeit(letzter) }), ...(z.naechster ? [frist(t('Next attempt'))] : [])];
  if (z.naechster) return [t('Synced {when}', { when: wann }), frist(t('Next sync'))];
  return [t('Synced {when}', { when: wann }), ...(z.fertig ? [t('The next sync only runs when you start it.')] : [])];
}

/** Knöpfe zu einem Fehler des Abgleichs: Erneut versuchen oder Neues Token eintragen (E7). */
export function fehlerKnoepfe(a, k) {
  if (a.aktion === 'erneut') return [knopf(t('Try again'), { an: () => k.steuerung.jetztAbgleichen() })];
  if (a.aktion === 'token') return [linkKnopf(t('Enter a new token'), '#anmelden', { klasse: 'tonal' })];
  return [];
}

/**
 * Was die Ansicht zeigt, solange das Gerät noch keinen Stand hat: lädt oder Fehler (UFA-10); sonst null. `name` ist der
 * Gegenstand im Titel („Einträge“, „Eingang“, „Ideen“).
 */
export function ohneStand(welt, z, k, { geladen, nichtGeladen }) {
  if (welt.hatStand) return null;
  if (z.phase === 'fehler' && z.fehler) {
    const a = fehlerAnzeige(z.fehler, null);
    const eigen = z.fehler.art === 'antwort' || z.fehler.art === 'intern';
    return [platz({
      bild: z.fehler.art === 'netz' ? 'blau' : (BILD_TON[a.ton] ?? 'fehler'), symbol: z.fehler.art === 'netz' ? 'cloud_off-f' : null,
      titel: eigen ? nichtGeladen : a.titel,
      saetze: [a.satz.replace(t('This device has no data yet.'), t('This device has not stored any entries yet. As soon as GitHub answers again, the app loads them.'))],
      knoepfe: fehlerKnoepfe(a, k), einzelheiten: a.einzelheiten,
    })];
  }
  const f = fortschrittAnzeige(z.phase === 'laeuft' ? z.fortschritt : null);
  return [platz({
    bild: 'blau', titel: geladen,
    saetze: [t('The first time, the app loads all entries onto this device. After that it fetches the new entries.')],
    fortschritt: { max: f.max, wert: f.wert, text: f.text, beschriftung: geladen },
    neben: [t('You can close the app. The next time you open it, the sync continues where it stopped.')],
  })];
}

/** Band oben, wenn der Abgleich mit Stand scheitert (Token, Zugriff, Repo): Netz und Limit sagt schon die ruhige Zeile oben. */
export function fehlerBand(welt, z, k) {
  if (!welt.hatStand || z.phase !== 'fehler' || !z.fehler || z.fehler.art === 'netz') return null;
  const a = fehlerAnzeige(z.fehler, z.letzter?.geprueft ?? null);
  return band({ ton: BAND_TON[a.ton], symbol: a.symbol, titel: a.titel, satz: a.satz, knoepfe: fehlerKnoepfe(a, k) });
}

const eingangKarte = (n) => ruhigeKarte({ symbol: 'inbox-f', titel: t('Inbox'), zeile: tn('1 entry to file', '{n} entries to file', n), href: '#eingang' });
const hinweisSendung = (welt, liste) => {
  const n = liste.filter(({ e }) => welt.schlange.some((s) => s.eintrag === e.id && s.zustand !== 'gesendet')).length;
  if (!n) return null;
  const several = n === 2 ? t('Two of them are not sent yet.') : t('{n} of them are not sent yet.', { n });
  return el('p', { class: 'neben' }, n === 1 ? t('One of them is not sent yet.') : several);
};

/** Wartet auf dich: Übersicht, Karten nach Rang, darunter der Eingang. */
export function wartet(welt, z, k) {
  const platzhalter = ohneStand(welt, z, k, { geladen: t('Loading entries'), nichtGeladen: t('Entries not loaded') });
  if (platzhalter) return platzhalter;
  const liste = wartetListe(welt);
  const c = zaehler(welt);
  const stand = standZeile(z, welt.jetzt);
  const unten = c.eingang ? [el('ul', { class: 'karten' }, eingangKarte(c.eingang))] : [];
  const oben = [fehlerBand(welt, z, k), schlangeBandKnoten(welt, z)];
  if (!liste.length) {
    return [...oben, platz({
      bild: 'ok', titel: t('Nothing for you'),
      saetze: [t('New questions, approvals and acceptance tests appear here. You set up notifications about new items in More under Notifications.')],
      knoepfe: [linkKnopf(t('Capture something'), '#erfassen')], neben: stand,
    }), ...unten];
  }
  return [...oben, uebersicht({ n: liste.length, wort: t('for you'), chips: c.dringend ? [chipDringend(t('{n} of them urgent', { n: c.dringend }))] : [], neben: stand }),
    karten(liste.map((x) => karteVon(welt, x, { ohneNetz: z.ohneNetz })), (m) => `#eintrag/${m.id}`), ...unten];
}

/** Abnahmen, nach Rechner gruppiert; je Gruppe die Zahl der offenen Schritte und das Alter der ältesten. */
export function abnahmen(welt, z, k) {
  const platzhalter = ohneStand(welt, z, k, { geladen: t('Loading acceptance tests'), nichtGeladen: t('Acceptance tests not loaded') });
  if (platzhalter) return platzhalter;
  const c = zaehler(welt);
  const stand = standZeile(z, welt.jetzt);
  const oben = [fehlerBand(welt, z, k)];
  if (!c.abnahmen) {
    return [...oben, platz({
      bild: 'ok', symbol: 'checklist-f', titel: t('No acceptance tests'),
      saetze: [t('Acceptance tests waiting for your verdict appear here. You judge each step on its own.')], neben: stand,
    })];
  }
  const gruppen = abnahmenNachRechner(welt);
  const teile = [...oben, uebersicht({
    n: c.abnahmen, wort: tn('acceptance test', 'acceptance tests', c.abnahmen),
    neben: [t('{steps} open', { steps: schritteText(c.offeneSchritte) }), ...stand],
  })];
  for (const g of gruppen) {
    teile.push(gruppentitel(t('{host} · {tests} · {steps} open, the oldest waiting since {time}', {
      host: g.host ?? t('no computer'), tests: abnahmenText(g.eintraege.length), steps: schritteText(g.offen), time: zeitpunkt(g.aelteste, welt.jetzt),
    })));
    teile.push(karten(g.eintraege.map((x) => karteVon(welt, x, { ohneNetz: z.ohneNetz })), (m) => `#eintrag/${m.id}`));
  }
  return teile;
}

/** Eingang: Einträge ohne Ziel, neueste zuerst; Einsortieren steht im Eintrag. */
export function eingang(welt, z, k) {
  const platzhalter = ohneStand(welt, z, k, { geladen: t('Loading inbox'), nichtGeladen: t('Inbox not loaded') });
  if (platzhalter) return platzhalter;
  const liste = eingangListe(welt);
  const stand = standZeile(z, welt.jetzt);
  const oben = [fehlerBand(welt, z, k)];
  if (!liste.length) {
    return [...oben, platz({ bild: 'ok', titel: t('Everything filed'), saetze: [t('Entries without a target appear here until you file them.')], neben: stand })];
  }
  return [...oben, uebersicht({
    n: liste.length, wort: t('to file'),
    neben: [t('Entries without a target. Filing gives them a project, or they go to you.'), ...stand],
  }), hinweisSendung(welt, liste),
  karten(liste.map((x) => karteVon(welt, x, { ohneNetz: z.ohneNetz })), (m) => `#eintrag/${m.id}`),
  el('p', { class: 'neben' }, t('Tap an entry to read and file it.'))];
}

/** Ideensammlung: Ideen an dich, die nicht auf dich warten; neueste zuerst. */
export function ideen(welt, z, k) {
  const platzhalter = ohneStand(welt, z, k, { geladen: t('Loading ideas'), nichtGeladen: t('Ideas not loaded') });
  if (platzhalter) return platzhalter;
  const liste = ideenListe(welt);
  const stand = standZeile(z, welt.jetzt);
  const oben = [fehlerBand(welt, z, k)];
  if (!liste.length) {
    return [...oben, platz({
      bild: 'nachricht', titel: t('No ideas'), saetze: [t('Ideas that sessions note down for you appear here. They are not waiting for you.')],
      knoepfe: [linkKnopf(t('Capture an idea'), '#erfassen')], neben: stand,
    })];
  }
  return [...oben, uebersicht({
    n: liste.length, wort: tn('idea', 'ideas', liste.length),
    neben: [t('Ideas that sessions note down for you. They are not waiting for you.'), t('Newest first.'), ...stand],
  }), hinweisSendung(welt, liste),
  karten(liste.map((x) => karteVon(welt, x, { ohneNetz: z.ohneNetz })), (m) => `#eintrag/${m.id}`)];
}

/** Suche: Eingabe oben in der Leiste; hier der Zustand dazu: Start, Treffer, nichts gefunden. */
export function sucheAnsicht(welt, z, k, eingabe) {
  const platzhalter = ohneStand(welt, z, k, { geladen: t('Loading entries'), nichtGeladen: t('Entries not loaded') });
  if (platzhalter) return platzhalter;
  const q = String(eingabe ?? '').trim();
  if (!q) {
    return [platz({
      bild: 'blau', symbol: 'search', titel: t('Search'),
      saetze: [t('Search by title or ID, also in done and dropped entries. The ID works with or without the hyphen.')],
    })];
  }
  const r = suche(welt, q);
  if (!r.gesamt) {
    return [platz({
      bild: 'blau', symbol: 'search_off-f', titel: t('Nothing found'),
      saetze: [t('No entry with “{q}” in the title or ID. Check the ID or sync in More.', { q })],
    })];
  }
  const hits = tn('1 result', '{n} results', r.gesamt);
  const more = r.gesamt > r.treffer.length ? ` ${t('The first {n} are shown here; narrow your search.', { n: r.treffer.length })}` : '';
  return [el('p', { class: 'neben', role: 'status' }, `${t('{hits} for “{q}”. Search understands an ID with and without the hyphen.', { hits, q })}${more}`),
    karten(r.treffer.map((x) => karteVon(welt, x, { ohneNetz: z.ohneNetz })), (m) => `#eintrag/${m.id}`)];
}
