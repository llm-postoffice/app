// Mehr: die ruhigen Ziele (Eingang, Ideensammlung, Suche), die Anmeldung, die Mitteilungen über Web-Push, die Installation und
// der Abschnitt Dieses Gerät mit Name, Speicher, Fassung und Stand des Abgleichs. Die Ansicht ist eine Funktion von Welt
// und Zustand des Abgleichs; anzeigen.js zeichnet sie neu, wenn sich etwas ändert. Alle Texte kommen aus texte.js oder
// stehen hier; Daten gehen nur über el() in den Baum (USI-1).
import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { TAKTE } from './steuerung.js';
import { einstellung, leereAlles, setzeEinstellung, stelleWiederHer } from './speicher.js';
import { UHR_WARNUNG_MS, abweichungText } from './erzeugen.js';
import { NEUE_FASSUNG, NEU_STARTET, WEBPUSH, WEITER_BEIM_OEFFNEN, abgleichZeile, fehlerAnzeige, fortschrittAnzeige, installationAnzeige, speicherAnzeige } from './texte.js';
import { VERSION } from './version.js';
import { band, feld, knopf, linkKnopf, ruhigeKarte } from './karten.js';
import { zaehler } from './welt.js';
import { ablaufAnzeige, pruefeGeraet } from './anmeldung.js';
import { fehlerKnoepfe } from './ansichten.js';
import { ladeAnmeldung, mitFett } from './anmelden.js';
import { eintraege as eintraegeText, ideen as ideenText } from './ansichtstexte.js';

const TAKT_TEXT = { 60: t('every minute'), 120: t('every 2 minutes'), 300: t('every 5 minutes'), 900: t('every 15 minutes'), 0: t('only with the button') };
const BAND_TON = { ruhig: 'info', warnung: 'warn', fehler: 'fehler' };

const abschnitt = (titel, ...kinder) => [el('h2', {}, titel), ...kinder];

function fortschritt(z) {
  const a = fortschrittAnzeige(z.fortschritt);
  return el('div', { class: 'fortschritt' },
    el('p', {}, a.text),
    el('progress', { max: a.max ?? false, value: a.max !== null ? a.wert : false, 'aria-label': t('Sync progress') }),
    z.letzter ? null : el('p', { class: 'neben' }, WEITER_BEIM_OEFFNEN));
}

function stand(z, k) {
  if (z.phase === 'laeuft') return [fortschritt(z)];
  if (z.phase === 'ohne-anmeldung') return [el('p', { class: 'neben' }, t('Syncing starts once you have signed in.'))];
  const jetzt = knopf(t('Sync now'), { klasse: 'tonal', an: () => k.steuerung.jetztAbgleichen() });
  if (z.phase === 'fehler') {
    const a = fehlerAnzeige(z.fehler, z.letzter?.geprueft ?? null);
    const knoepfe = fehlerKnoepfe(a, k);
    return [band({
      ton: BAND_TON[a.ton], symbol: a.symbol, titel: a.titel, satz: a.satz, knoepfe,
    }), el('details', {}, el('summary', {}, t('Details')), el('pre', {}, a.einzelheiten)), ...(a.aktion ? [] : [jetzt])];
  }
  return [jetzt];
}

const ERGEBNIS_BAND = { ok: { ton: 'ok', symbol: 'check_circle' }, info: { ton: 'info', symbol: 'info-f' }, fehler: { ton: 'fehler', symbol: 'error-f' } };

/** Der Abschnitt Mitteilungen (Web-Push): Schlüssel eingeben, einschalten, Abo kopieren, beenden. Der genaue Fehlertext des Browsers steht
 *  sichtbar unter dem Band, denn die Probe soll zeigen, woran es scheitert. Ohne `k.webpush` fehlt der Abschnitt. */
function webpushAbschnitt(w, k) {
  const stand = !w.unterstuetzt ? WEBPUSH.stand.nichtUnterstuetzt : w.berechtigung === 'denied' ? WEBPUSH.stand.gesperrt : w.host ? WEBPUSH.stand.an(w.host) : WEBPUSH.stand.aus;
  const danach = (aktion) => async () => { await aktion(); k.neuZeichnen(); };
  const e = w.ergebnis;
  const ergebnis = e ? band({ ...ERGEBNIS_BAND[e.ton], titel: e.titel, satz: e.satz }) : null;
  if (ergebnis && e.einzelheiten) ergebnis.querySelector('div').append(el('pre', {}, e.einzelheiten));
  let bedienung = [];
  if (w.unterstuetzt && w.host) {
    bedienung = [el('div', { class: 'zeilenknoepfe' },
      knopf(WEBPUSH.knoepfe.kopieren, { id: 'webpush-kopieren', klasse: 'tonal', an: danach(() => k.webpush.kopieren()) }),
      knopf(WEBPUSH.knoepfe.beenden, { id: 'webpush-beenden', klasse: 'text', an: danach(() => k.webpush.beenden()) }))];
  } else if (w.unterstuetzt) {
    const eingabe = el('input', { type: 'text', name: 'webpush-schluessel', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
    eingabe.value = w.schluessel;
    eingabe.addEventListener('input', () => k.webpush.merke(eingabe.value));   // überlebt das Neuzeichnen und das Beenden durch das System
    bedienung = [feld({ beschriftung: WEBPUSH.feld.beschriftung, steuerung: eingabe, hinweis: WEBPUSH.feld.hinweis }),
      el('div', { class: 'zeilenknoepfe' }, knopf(WEBPUSH.knoepfe.an, { id: 'webpush-an', klasse: 'gefuellt', an: danach(() => k.webpush.einschalten(eingabe.value)) }))];
  }
  // Ohne Unterstützung steht nur der Stand (ein Satz): die Anleitung hülfe hier nicht
  if (!w.unterstuetzt) return abschnitt(WEBPUSH.titel, el('p', { id: 'webpush-stand' }, stand));
  return abschnitt(WEBPUSH.titel,
    ...WEBPUSH.absaetze.map((a) => el('p', {}, mitFett(a))),
    el('details', {}, el('summary', {}, WEBPUSH.schritte.titel), el('ol', { class: 'ablauf-schritte' }, WEBPUSH.schritte.liste.map((s) => el('li', {}, mitFett(s))))),
    el('p', { id: 'webpush-stand' }, stand),
    ...bedienung, ergebnis,
    ...WEBPUSH.neben.map((a) => el('p', { class: 'neben' }, mitFett(a))));
}

/** Abmelden: wartet einen laufenden Abgleich ab, löscht alle Daten dieses Geräts und bietet zehn Sekunden Rückgängig. */
export async function abmelden(k) {
  globalThis.document?.activeElement?.blur?.();
  k.steuerung.stop();
  await k.steuerung.laufend?.catch(() => {});
  const inhalt = await leereAlles(k.db);
  await k.steuerung.lauf('abmelden');   // ohne Anmeldung: Phase ohne-anmeldung, kein Zeitgeber
  k.ersetze('#anmelden');
  k.hinweis?.({
    text: t('Signed out. Token and entries are deleted from this device.'),
    zurueck: t('Undone. You are signed in again.'),
    nicht: t('You have signed in again since then. The new sign-in stays.'),
    rueckgaengig: async () => {
      if (await einstellung(k.db, 'anmeldung')) return false;
      await stelleWiederHer(k.db, inhalt);
      k.steuerung.jetztAbgleichen();
      k.ersetze('#wartet');
      return true;
    },
  });
}

/** Die Ansicht Mehr. */
export async function mehrAnsicht(welt, z, k) {
  const c = zaehler(welt);
  const a = await ladeAnmeldung(k.db);
  const offeneSendungen = (await k.db.alle('schlange')).filter((s) => s.zustand !== 'gesendet');
  const speicher = speicherAnzeige(await einstellung(k.db, 'speicher'), k.db.art, offeneSendungen);
  const takt = await k.steuerung.takt();
  const taktWahl = el('select', { name: 'takt', id: 'takt' }, TAKTE.map((s) => el('option', { value: String(s), selected: s === takt }, TAKT_TEXT[s])));
  taktWahl.addEventListener('change', async () => {
    await setzeEinstellung(k.db, 'takt', Number(taktWahl.value));
    await k.steuerung.plane();
  });
  const ablauf = a.ablauf ? ablaufAnzeige(a.ablauf, welt.jetzt) : null;
  const anmeldung = a.token
    ? [el('p', {}, `${t('Signed in with a token for {repo}.', { repo: a.repo })} ${ablauf ? ablauf.text : t('No expiry date: the app does not warn before it expires.')}`),
      ablauf?.warnung ? band({ ton: 'warn', symbol: 'key-f', titel: ablauf.abgelaufen ? t('Token expired') : t('Token expires soon'), satz: t('Create a new token and enter it before GitHub rejects the old one.') }) : null,
      linkKnopf(t('Replace token …'), '#anmelden', { klasse: 'tonal' }),
      el('p', { class: 'neben' }, t('Signing out deletes the token and all entries on this device. The token stays valid on GitHub until you delete it there.')),
      ...(offeneSendungen.length
        ? [el('p', { class: 'neben' }, t('You can sign out once the queue is empty. Send or discard what is in it first.')),
          knopf(t('Sign out'), { klasse: 'text', id: 'abmelden', gesperrt: true })]
        : [knopf(t('Sign out'), { klasse: 'text', id: 'abmelden', an: () => abmelden(k) })])]
    : [el('p', {}, t('This device is not signed in.')), linkKnopf(t('Sign in'), '#anmelden', { klasse: 'gefuellt' })];
  // Die Uhr des Geräts ordnet neue Dateien; weicht sie von der Zeit von GitHub ab, nimmt die App die Zeit von GitHub (E, Uhrabweichung)
  const uhr = await einstellung(k.db, 'uhr');
  const uhrBand = uhr && Math.abs(uhr.abweichung) >= UHR_WARNUNG_MS
    ? band({ ton: 'warn', symbol: 'schedule', titel: t('The clock of this device is wrong'), satz: t('It is {offset}. New entries carry the time from GitHub so that they are ordered correctly. Set the clock to automatic in the device settings.', { offset: abweichungText(uhr.abweichung) }) })
    : null;
  const webpush = k.webpush ? webpushAbschnitt(await k.webpush.zustand(), k) : [];
  const installiert = k.installiert ?? globalThis.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const inst = installationAnzeige(installiert);
  // Wartet eine neue Fassung, steht das Band bei Fassung; es lädt nie von selbst neu (UOF-5)
  const neu = k.aktualisierung?.wartet
    ? band({ ton: 'info', symbol: 'info-f', titel: NEUE_FASSUNG.mehr.titel, satz: k.aktualisierung.startet ? NEU_STARTET : NEUE_FASSUNG.mehr.satz,
      knoepfe: k.aktualisierung.startet ? [] : [knopf(NEUE_FASSUNG.knopf, { klasse: 'gefuellt', an: () => k.aktualisierung.neustart() })] })
    : null;
  const werte = el('dl', { class: 'werte' },
    el('div', { class: 'mit-knopf' }, el('dt', {}, t('Device')), el('dd', {}, a.geraet ?? t('no name yet')), linkKnopf(t('Change …'), '#mehr/geraet', { klasse: 'text' })),
    el('div', {}, el('dt', {}, t('Storage')), el('dd', { id: 'speicher' }, speicher.zeile)),
    el('div', {}, el('dt', {}, t('Version')), el('dd', { id: 'fassung' }, VERSION)),
    el('div', {}, el('dt', {}, t('Sync')), el('dd', { id: 'abgleich' }, abgleichZeile(z, welt.jetzt))),
    el('div', {}, el('dt', {}, t('Interval in the foreground')), el('dd', {}, taktWahl)));
  return [
    speicher.warnung ? band({ ton: 'warn', symbol: 'warning-f', satz: speicher.warnung }) : null,
    uhrBand,
    el('ul', { class: 'mehr-liste' },
      ruhigeKarte({ symbol: 'inbox-f', titel: t('Inbox'), zeile: c.eingang ? tn('1 entry to file', '{n} entries to file', c.eingang) : t('nothing to file'), href: '#eingang' }),
      ruhigeKarte({ symbol: 'lightbulb', titel: t('Idea collection'), weich: true, zeile: t('{ideas}, they are not waiting for you', { ideas: c.ideen ? ideenText(c.ideen) : t('no ideas') }), href: '#ideen' }),
      ruhigeKarte({ symbol: 'search', titel: t('Search and archive'), zeile: t('also done and dropped entries'), href: '#suche' })),
    ...abschnitt(t('Sign-in'), ...anmeldung),
    ...webpush,
    ...abschnitt(t('Install the app'),
      el('p', {}, inst.satz),
      inst.schritte.length ? el('ol', { class: 'ablauf-schritte' }, inst.schritte.map((s) => el('li', {}, mitFett(s)))) : null,
      ...inst.hinweise.map((h) => el('p', { class: 'neben' }, mitFett(h)))),
    ...(k.tour ? abschnitt(t('Help'), knopf(t('Tour'), { klasse: 'tonal', id: 'einfuehrung', an: () => k.tour() })) : []),
    ...abschnitt(t('This device'), werte, neu, el('div', { id: 'abgleich-stand' }, stand(z, k))),
    welt.hatStand ? el('p', { class: 'neben' }, t('Stored on this device: {entries}.', { entries: eintraegeText(welt.eintraege.size) })) : null,
  ];
}

/** Blatt Gerätename: der Name steht in jedem gesendeten Eintrag und in Abnahmen für host:NAME. */
export async function geraetBlatt(k, schliessen) {
  const alt = (await einstellung(k.db, 'geraet')) ?? '';
  const eingabe = el('input', { type: 'text', name: 'geraet', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
  eingabe.value = alt;
  let f = feld({ beschriftung: t('Name of this device'), steuerung: eingabe, hinweis: t('Lowercase letters, digits and hyphens are allowed. Addenda already in the queue keep the old name.') });
  const speichern = knopf(t('Save'), { klasse: 'gefuellt', an: async () => {
    const r = pruefeGeraet(eingabe.value);
    if (!r.ok) {
      const neu = feld({ beschriftung: t('Name of this device'), steuerung: eingabe, fehler: r.fehler, hinweis: r.vorschlag ? t('Suggestion: {name}', { name: r.vorschlag }) : null });
      f.replaceWith(neu); f = neu; eingabe.focus();
      return;
    }
    await setzeEinstellung(k.db, 'geraet', r.name);
    schliessen();
  } });
  return { koerper: [f], knoepfe: [knopf(t('Cancel'), { klasse: 'text', an: schliessen }), speichern] };
}
