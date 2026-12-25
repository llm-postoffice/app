// Vorschau der App mit erfundenen Daten: ein kleiner Server, der die App ausliefert und unter /SZENARIO/ den Einstieg
// js/start.js durch einen Einstieg mit Beispieldaten ersetzt (tests/hilfen/beispieldaten.mjs). Der Einstieg legt Datenbank,
// Anmeldung, Warteschlange und Entwürfe an, gleicht über die Mock-Quelle ab und startet dieselbe App (js/app.js) wie die
// echte Seite; in der App selbst steht kein Hook für Attrappen. Offline lädt der Einstieg keine Beispieldaten nach und
// liest, was beim letzten Laden auf dem Gerät blieb. Genutzt von tools/rendern.mjs; zum Ansehen: node tools/vorschau.mjs.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, extname, join, normalize, relative } from 'node:path';
import { ADRESSEN, JETZT, SZENARIEN } from '../tests/hilfen/beispieldaten.mjs';

const wurzel = new URL('../', import.meta.url).pathname;
const TYP = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };

/** Alle Dateien, die der Einstieg über tests/hilfen/ lädt (Pfade ab der Wurzel), mit ihren Importen. */
async function hilfsdateien() {
  const aus = (await readdir(join(wurzel, 'tests/hilfen'))).filter((d) => d.endsWith('.mjs')).map((d) => `tests/hilfen/${d}`);
  const alle = new Set();
  for (let datei; (datei = aus.pop()) !== undefined;) {
    if (alle.has(datei)) continue;
    alle.add(datei);
    const quelle = await readFile(join(wurzel, datei), 'utf8');
    for (const m of quelle.matchAll(/\bfrom\s+'(\.\.?\/[^']+)'/g)) aus.push(relative(wurzel, join(wurzel, dirname(datei), m[1])));
  }
  return [...alle].sort();
}

/** Der Einstieg eines Szenarios als Quelltext eines Moduls (liegt unter /SZENARIO/js/start.js). */
export function einstieg(name) {
  return `// Einstieg der Vorschau, Szenario ${name} (erzeugt von tools/vorschau.mjs)
import { Abgleichsteuerung } from './steuerung.js';
import { starteApp } from './app.js';
import { setzeSuchText } from './anzeigen.js';
import { setzeFilter } from './uebersicht.js';
import { SPEICHER, oeffneOderRueckfall, setzeEinstellung } from './speicher.js';

const NAME = ${JSON.stringify(name)};
// Der Renderer lädt dieselbe Adresse in einem Tab mehrmals neu (hell, dunkel, Größen, ohne Netz). Hat der Tipp eines Szenarios (klick)
// die Adresse schon geändert, nähme das Neuladen die neue, und der Knopf fehlte. Darum gilt die erste Adresse des Tabs für jedes Neuladen.
const ANFANG = sessionStorage.getItem('vorschau-anfang') ?? (sessionStorage.setItem('vorschau-anfang', location.hash), location.hash);
if (location.hash !== ANFANG) history.replaceState(null, '', ANFANG);
const JETZT = ${JETZT};
const MEHRERE_ADRESSEN = ${(ADRESSEN[name]?.length ?? 1) > 1};
const db = await oeffneOderRueckfall();
let fetchen = () => Promise.reject(new TypeError('Failed to fetch'));
let sz = null;
if (navigator.onLine) {
  const { SZENARIEN, REPO, TOKEN } = await import('../../tests/hilfen/beispieldaten.mjs');
  const { mockQuelle, antwort } = await import('../../tests/hilfen/mockquelle.mjs');
  sz = SZENARIEN[NAME];
  for (const speicher of Object.keys(SPEICHER)) for (const k of await db.schluessel(speicher)) await db.entferne(speicher, k);
  await setzeEinstellung(db, 'speicher', { dauerhaft: true });
  if (sz.anmelden !== false) { await setzeEinstellung(db, 'anmeldung', { repo: REPO, token: TOKEN }); await setzeEinstellung(db, 'geraet', 'handy'); }
  const quelle = (extra = {}) => mockQuelle({ dateien: sz.daten, repo: REPO, token: TOKEN, serverzeit: () => JETZT + (sz.uhr ?? 0), ...extra });
  if (sz.seed) {
    const ersteSteuerung = new Abgleichsteuerung({ db, fetch: quelle().fetch, jetzt: () => JETZT, sichtbar: () => false });
    await ersteSteuerung.lauf('vorschau');
    ersteSteuerung.stop();
  }
  for (const s of sz.schlange ?? []) await db.schreibe('schlange', s);
  for (const d of sz.entwuerfe ?? []) await db.schreibe('entwuerfe', d);
  const haengen = new Promise(() => {});
  const live = {
    // entries/ and the first query for folders arrive, the rest of the file list never does
    'haengt-liste': () => quelle({ vorher: (a) => (a.art === 'graphql' && a.n > 1 ? haengen : undefined) }),
    ok: () => quelle(), netz: () => quelle({ amNetz: () => false }),
    haengt: () => quelle({ vorher: (a) => (a.art === 'graphql' || a.art === 'blob' ? haengen : undefined) }),
    503: () => quelle({ vorher: () => antwort(503) }), 401: () => quelle({ vorher: () => antwort(401) }),
  }[sz.live ?? 'ok'];
  fetchen = live().fetch;
  if (sz.suche) setzeSuchText(sz.suche);
  if (sz.filter) setzeFilter({ status: [], projekt: [], art: [], prio: [], sortierung: 'projekt', ...sz.filter });
}
const steuerung = new Abgleichsteuerung({ db, fetch: (...a) => fetchen(...a), jetzt: () => JETZT, sichtbar: () => true, amNetz: () => navigator.onLine });
// Szenario „neue Fassung“: eine Registrierung mit wartendem Worker, wie der Browser sie nach einem Update liefert
let aktualisierung;
if (sz?.neu) {
  const { Aktualisierung } = await import('./aktualisieren.js');
  aktualisierung = new Aktualisierung({ container: { controller: {}, addEventListener() {} }, laden: () => {} });
  aktualisierung.beobachte({ waiting: { postMessage() {} }, addEventListener() {} });
}
// Szenario „Web-Push“: ein nachgebauter Browser (Registrierung, Berechtigung, Zwischenablage); der Renderer hat weder Google Play
// Services noch einen Push-Dienst. 'fehler' lässt subscribe so scheitern, wie es ohne Push-Dienst scheitert; 'ohne' ist ein Browser
// ohne PushManager. Ohne das Feld webpush hat die Vorschau keine Probe, damit kein anderes Szenario den Abschnitt zeigt.
let webpush = null;
if (sz?.webpush) {
  const { WebPushProbe } = await import('./webpush.js');
  const ENDPUNKT = 'https:' + '//fcm.googleapis.com/fcm/send/erfunden';
  const abo = { endpoint: ENDPUNKT, toJSON: () => ({ endpoint: ENDPUNKT, keys: { p256dh: 'x', auth: 'y' } }), unsubscribe: async () => true };
  let aktuell = sz.webpush === 'an' ? abo : null;
  const manager = {
    getSubscription: async () => aktuell,
    subscribe: async () => {
      if (sz.webpush === 'fehler') throw Object.assign(new Error('Registration failed - push service error'), { name: 'AbortError' });
      aktuell = abo; return abo;
    },
  };
  webpush = new WebPushProbe({
    dienst: { getRegistration: async () => ({ pushManager: manager }) },
    benachrichtigung: { permission: 'granted', requestPermission: async () => 'granted' },
    zwischenablage: { writeText: async () => {} }, hatPush: sz.webpush !== 'ohne',
    schluessel: { lies: async () => sz.schluessel ?? '', schreibe: async () => {} },
  });
}
// Die Vorschau sendet nie von allein: der Zeitgeber der Schreibschicht und des Hinweises steht still, so bleibt jeder Zustand
// (noch nicht gesendet, Hinweis mit Rückgängig) für das Bild stehen. Der Abgleich läuft mit seinem eigenen Zeitgeber.
const app = await starteApp({ db, steuerung, fetch: (...a) => fetchen(...a), jetzt: () => JETZT, zeitgeber: { setze: () => 0, loesche: () => {} }, aktualisierung, installiert: sz?.installiert, webpush });
// Sendungen, die erst nach dem Start in der Schlange liegen: der Start setzt „wird gesendet“ zurück (die App wurde beendet), ein
// Szenario für „wird gesendet“ legt sie darum danach an
if (sz?.nachStart) {
  for (const s of sz.nachStart) await db.schreibe('schlange', s);
  app.neuZeichnen();
}
// Tipps, die ein Szenario braucht (ein Hinweis nach dem Senden, eine abgelehnte Eingabe): wie ein Nutzer, über die Knöpfe
for (const wahl of [].concat(sz?.klick ?? [])) {
  const erst = Date.now();
  let knopf = null;
  while (!(knopf = document.querySelector(wahl)) && Date.now() - erst < 4000) await new Promise((r) => setTimeout(r, 100));
  // Ein Szenario mit mehreren Adressen tippt nur dort, wo der Knopf steht (erfassen-senden: nicht in wartet); mit einer Adresse ist ein
  // fehlender Knopf ein Fehler des Szenarios
  if (!knopf) { if (MEHRERE_ADRESSEN) continue; throw new Error('Knopf fehlt: ' + wahl); }
  await new Promise((r) => setTimeout(r, 400));
  (document.querySelector(wahl) ?? knopf).click();   // neu suchen: ein Abgleich kann die Ansicht in der Pause neu gezeichnet haben
  await new Promise((r) => setTimeout(r, 400));
}
// Introduction tour: a scenario with step N opens it as Help does (the same at every load, whatever was seen before)
// and presses Next until that step stands
if (sz?.tour) {
  const gezeichnet = Date.now();
  while (!document.querySelector('main > *') && Date.now() - gezeichnet < 4000) await new Promise((r) => setTimeout(r, 100));
  app.tour();
  const next = () => document.querySelector('.tour-card .gefuellt');
  for (let i = 1; i <= sz.tour; i++) {
    const erst = Date.now();
    while (!next() && Date.now() - erst < 4000) await new Promise((r) => setTimeout(r, 100));
    if (!next()) throw new Error('Tour fehlt');
    if (i < sz.tour) next().click();
  }
}
if (sz?.scroll) {
  // Der Renderer macht ein Bild vom sichtbaren Teil: ein Szenario kann Mehr zu einem Abschnitt scrollen (Überschrift oder id)
  const erst = Date.now();
  let ziel = null;
  while (!(ziel = [...document.querySelectorAll('main h2, #fassung')].find((e) => e.textContent === sz.scroll || e.id === sz.scroll)) && Date.now() - erst < 4000) await new Promise((r) => setTimeout(r, 100));
  if (ziel) scrollTo(0, ziel.getBoundingClientRect().top + scrollY - 90);
}
if (sz?.formular) {
  // Eingaben der Anmeldung, die die Prüfung ablehnt: so zeigt die Vorschau die Fehler am Feld
  await new Promise((r) => setTimeout(r, 200));
  const form = document.getElementById('anmelden-formular');
  for (const [feld, wert] of Object.entries(sz.formular)) {
    const i = form.querySelector('[name="' + feld + '"]');
    i.value = wert; i.dispatchEvent(new Event('input', { bubbles: true }));
  }
  form.requestSubmit();
}
// Marke für den Renderer (--bereit in tools/rendern.mjs): der Abgleich beim Start ist zu Ende (er zeichnet die Ansicht neu; bei
// „haengt“ endet er nie), alle Schritte des Szenarios sind durch und zwei Bilder sind gezeichnet. Unter Last braucht das länger
// als jede feste Pause.
// Die Wartezeit ist begrenzt (5 s, unter der Obergrenze --warte des Renderers): endet der Abgleich in einem Szenario nie, hält das nicht
// die Prüfung auf; document.documentElement.dataset.fertig sagt, wie die Marke zustande kam (abgleich, haengt oder frist).
// 'haengt-liste' is ready once the progress of the file list stands where it stays.
const ende = (z) => (sz?.live === 'haengt-liste' ? (z.fortschritt?.fertig === 10 ? 'haengt' : null) : z.fertig ? 'abgleich' : null);
const abgleichFertig = sz?.live === 'haengt' ? Promise.resolve('haengt') : new Promise((ok) => { if (ende(steuerung.zustand)) ok(ende(steuerung.zustand)); else steuerung.beiAenderung((z) => { if (ende(z)) ok(ende(z)); }); });
document.documentElement.dataset.fertig = await Promise.race([abgleichFertig, new Promise((ok) => setTimeout(() => ok('frist'), 5000))]);
// The app redraws progress at most every 400 ms (app.js).
if (sz?.live === 'haengt-liste') await new Promise((r) => setTimeout(r, 600));
// A tap that has to survive the redraw of the first sync (an opened section of a sheet closes on redraw) comes after it
if (sz?.tapAfterSync) {
  await new Promise((r) => setTimeout(r, 400));
  const target = document.querySelector(sz.tapAfterSync);
  if (!target) throw new Error('Knopf fehlt: ' + sz.tapAfterSync);
  target.click();
}
await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
window.fertig = true;
`;
}

/** Startet den Server auf einem freien Port von 127.0.0.1; gibt { server, basis } zurück. */
export async function starteVorschau() {
  const server = createServer(async (q, a) => {
    try {
      let pfad = decodeURIComponent(new URL(q.url, 'http://localhost').pathname);
      const m = /^\/([a-z-]+)(\/.*)$/.exec(pfad);
      const name = m && Object.hasOwn(SZENARIEN, m[1]) ? m[1] : null;
      if (name) pfad = m[2];
      if (name && pfad === '/js/start.js') {
        a.writeHead(200, { 'content-type': TYP['.js'], 'cache-control': 'no-store' });
        a.end(einstieg(name));
        return;
      }
      if (name && pfad === '/js/i18n.js' && SZENARIEN[name].language) {
        // The app is fixed to German until every text is in the catalogue; a scenario may show another language
        a.writeHead(200, { 'content-type': TYP['.js'], 'cache-control': 'no-store' });
        a.end(`globalThis.APP_LANGUAGE = '${SZENARIEN[name].language}';\n${await readFile(join(wurzel, 'js/i18n.js'), 'utf8')}`);
        return;
      }
      if (name && pfad === '/sw.js') {
        // Der Einstieg lädt die Beispieldaten nach, und die laden weitere Dateien, auch aus js/ unter der Wurzel statt unter /SZENARIO/.
        // Ohne Netz müssen alle in der Hülle liegen, sonst bricht der Start ab, sobald der Renderer den Service Worker vom Netz trennt
        // und eine weitere Adresse öffnet; zurück bleibt die leere Hülle, und die Prüfungen des Renderers melden trotzdem PASS.
        // Darum folgt die Liste den Importen statt einer Auswahl, die beim nächsten Import veraltet.
        const sw = (await readFile(join(wurzel, 'sw.js'), 'utf8')).replace("'./',", `'./', ${(await hilfsdateien()).map((d) => `'../${d}'`).join(', ')},`);
        a.writeHead(200, { 'content-type': TYP['.js'], 'cache-control': 'no-store' });
        a.end(sw);
        return;
      }
      const p = normalize(join(wurzel, pfad.endsWith('/') ? `${pfad}index.html` : pfad));
      if (!p.startsWith(wurzel)) { a.writeHead(403); a.end(); return; }
      a.writeHead(200, { 'content-type': TYP[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' });
      a.end(await readFile(p));
    } catch { a.writeHead(404); a.end(); }
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return { server, basis: `http://127.0.0.1:${server.address().port}` };
}

const HILFE = `Aufruf: node tools/vorschau.mjs [OPTIONEN]

Startet die App mit erfundenen Einträgen auf 127.0.0.1, ein Szenario je Adresse, ohne Token und Netz.

Beispiel:
  Vorschau starten und eine Adresse im Browser öffnen:
    node tools/vorschau.mjs

Optionen:
  -h, --help  diese Hilfe zeigen

Exit-Status: 0 beendet, 2 falscher Aufruf.
`;

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const arg = process.argv.slice(2);
  if (arg[0] === '-h' || arg[0] === '--help') { process.stdout.write(HILFE); process.exit(0); }
  if (arg.length) {
    process.stderr.write(`vorschau: Fehler: unbekanntes Argument „${arg[0]}“\nHilfe: node tools/vorschau.mjs --help\n`);
    process.exit(2);
  }
  const { basis } = await starteVorschau();
  process.stdout.write(`Vorschau läuft: ${Object.keys(SZENARIEN).map((n) => `${basis}/${n}/#wartet`).join('\n  ')}\nBeenden mit Strg+C.\n`);
}
