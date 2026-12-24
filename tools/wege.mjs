#!/usr/bin/env node
// Wegetest der App in Chromium (headless, frisches Profil, nur Node ab 22): Anmeldung, Zurück, Blatt, Leiste, Alle, ein
// Knopf je Handlung, eine linke Kante je Ansicht, Entwürfe, Statusleiste, Netzzeile, Start ohne Netz, neue Fassung,
// Installation, Fassung in Mehr und eine fehlerfreie Konsole. Muster: examples/mobile/paths.mjs im p94-hig-Klon. Ein Weg
// je Zeile: PASS, FAIL oder BLOCKED.
// Dazu IndexedDB und der Abgleich gegen eine nachgebaute GitHub-API: Chromium fängt api.github.com ab, kein Paket
// geht ins Netz.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { VERSION } from '../js/version.js';
import { NETZ_WIEDER_MS, RUECKGAENGIG_MS } from '../js/schreiben.js';
import { mockQuelle } from '../tests/hilfen/mockquelle.mjs';
import { FENSTER_PNG, MESSLAUF, anhaengeDazu } from '../tests/hilfen/anhangdaten.mjs';
import { GPS_MARK, heic, jpegWithGps } from '../tests/hilfen/pictures.mjs';
import { TOUR_KEY } from '../js/tourstate.js';
import { tourSteps } from '../js/toursteps.js';
import { ERFUNDENES_TOKEN, REPO, SZENARIEN, TOKEN, eintraege, entwuerfe } from '../tests/hilfen/beispieldaten.mjs';
import { IDS as FORM_IDS, folder as formFolder, previewRepo } from '../tests/hilfen/formdaten.mjs';

const PROG = 'wege';
const KURZ = `Aufruf: node tools/wege.mjs [OPTIONEN]

Spielt die Wege der App in Chromium nach (headless, frisches Profil, erfundene Daten, GitHub-API abgefangen).

Beispiele:
  Alle Wege prüfen, Chromium aus dem Pfad:
    node tools/wege.mjs
  Dazu die Zustände des Abgleichs in Mehr als Bilder schreiben:
    node tools/wege.mjs --bilder bilder/abgleich

Optionen:
  -b, --bilder ORDNER  Mehr in allen Zuständen des Abgleichs als PNG nach ORDNER schreiben
  -h, --help           diese Hilfe zeigen; --help all zeigt alles
`;
const ALLES = `${KURZ}
Umgebung:
  CHROME  Pfad zum Browser (Vorgabe: chromium)
  TMPDIR  Ort des Profils (Vorgabe /tmp); Chromium bricht bei einem Pfad über etwa 100 Zeichen ab

Geprüft werden Anmeldung, alle Zurück-Wege, Blätter, Navigationsleiste, die Übersicht Alle, ein Knopf zu jeder
Handlung, eine linke Kante je Ansicht, Entwürfe über Neuladen, Statusleiste, Netzzeile, Start ohne Netz, eine zweite
Fassung des Service Workers (Update wartet, Neu starten), Installation, Fassung in Mehr, IndexedDB, der Abgleich und
eine Konsole ohne Fehler. Die Daten stehen in tests/hilfen/beispieldaten.mjs.

Exit-Status: 0 alle Wege PASS, 1 mindestens ein FAIL, 2 falscher Aufruf, 3 Chromium nicht startbar (BLOCKED),
130 nach Strg+C, 143 nach SIGTERM.
`;
const arg = process.argv.slice(2);
if (arg.includes('-h') || arg.includes('--help')) { process.stdout.write(arg.includes('all') ? ALLES : KURZ); process.exit(0); }
let bilderOrdner = null;
if (arg[0] === '-b' || arg[0] === '--bilder') {
  bilderOrdner = arg[1];
  if (!bilderOrdner) { process.stderr.write(`${PROG}: Fehler: ${arg[0]} braucht einen Ordner\nHilfe: node tools/wege.mjs --help\n`); process.exit(2); }
  arg.splice(0, 2);
}
if (arg.length) {
  process.stderr.write(`${PROG}: Fehler: unbekanntes Argument „${arg[0]}“\nHilfe: node tools/wege.mjs --help\n`);
  process.exit(2);
}

const wurzel = new URL('../', import.meta.url).pathname;
const TYP = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
// Teil F: `zweiteFassung` lässt den Server einen Service Worker mit anderem Cache-Namen ausliefern (eine neue Fassung der Hülle);
// `zugriffe` zählt, was der Server ausliefert, damit der Test zeigt, dass der Start ohne Netz nichts vom Server holt.
let zweiteFassung = false;
let probeAus = false;
const haengende = new Set();
const zugriffe = [];
const server = createServer(async (q, a) => {
  try {
    const pfad = decodeURIComponent(new URL(q.url, 'http://localhost').pathname);
    const p = normalize(join(wurzel, pfad.endsWith('/') ? `${pfad}index.html` : pfad));
    if (!p.startsWith(wurzel)) { a.writeHead(403); a.end(); return; }
    zugriffe.push(pfad);
    a.writeHead(200, { 'content-type': TYP[extname(p)] || 'application/octet-stream' });
    // VPN im Flugmodus: onLine bleibt true, die Probe auf den eigenen Ursprung (HEAD mit ?netz=) bekommt keine Antwort
    if (probeAus && q.method === 'HEAD' && new URL(q.url, 'http://localhost').searchParams.has('netz')) { haengende.add(a); return; }
    if (zweiteFassung && pfad === '/sw.js') { a.end((await readFile(p, 'utf8')).replace(`postfach-${VERSION}`, `postfach-${VERSION}-zwei`)); return; }
    a.end(await readFile(p));
  } catch { if (!a.headersSent) a.writeHead(404); a.end(); }
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const basis = `http://127.0.0.1:${server.address().port}/index.html`;

const profil = await mkdtemp(join(tmpdir(), 'wege-'));
const chrome = spawn(process.env.CHROME || 'chromium', ['--headless', '--remote-debugging-pipe', '--no-first-run', `--user-data-dir=${profil}`,
  // recordings play in the test without a tap of their own and without sound output
  '--autoplay-policy=no-user-gesture-required', '--mute-audio', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let gestartet = true;
chrome.on('error', () => { gestartet = false; });
for (const i of [3, 4]) chrome.stdio[i]?.on('error', () => {});   // Chromium endet vorzeitig: das meldet BLOCKED

let id = 0; let puffer = ''; const offen = new Map();
const abortedScripts = new Set();   // sessions in which the browser cancelled a script request
let abgefangen = null;   // Antwortet auf Anfragen an api.github.com aus der Quelle, die der Weg gerade nachbaut
chrome.stdio[4]?.on('data', (d) => {
  puffer += d; let i;
  while ((i = puffer.indexOf('\0')) >= 0) {
    const m = JSON.parse(puffer.slice(0, i)); puffer = puffer.slice(i + 1);
    if (m.id && offen.has(m.id)) { offen.get(m.id)(m); offen.delete(m.id); }
    else if (m.method === 'Fetch.requestPaused') abgefangen?.(m);
    else if (m.method === 'Network.loadingFailed' && m.params.canceled && m.params.type === 'Script') abortedScripts.add(m.sessionId);
  }
});
// Antwortet Chromium nicht (die Seite lädt gerade neu), gilt die Antwort nach 20 s als leer; unter Last (gleichzeitige Stufen) dauert
// eine Antwort länger als bei einem Lauf allein.
const senden = (method, params = {}, sessionId) => new Promise((r) => {
  if (chrome.exitCode !== null || chrome.signalCode !== null) { r({}); return; }
  const n = ++id; offen.set(n, r); setTimeout(() => { if (offen.delete(n)) r({}); }, 20000);
  try { chrome.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0'); } catch { r({}); }
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** Wartet, bis die Mock-Quelle einen Commit verbucht hat, auf den `passt` zutrifft; gibt ihn zurück oder null. */
const qaWarte = async (q, passt, ms) => { for (let t = 0; t < Math.max(ms * 3, 60000); t += 250) { const c = q.commits.find((x) => !x.fremd && passt(x)); if (c) return c; await pause(250); } return null; };
/** Wartet, bis `ok(f())` zutrifft, höchstens `ms` (großzügig, damit auch ein belasteter Rechner reicht); gibt den letzten Wert zurück. */
const bis = async (f, ok = Boolean, ms = 30000) => { let w; for (let t = 0; t < ms; t += 100) { w = await f(); if (ok(w)) return w; await pause(100); } return w; };
const SPEICHER_ERWARTET = { anhaenge: 1, baum: 1, dateien: 1, einstellungen: 1, entwuerfe: 1, schlange: 1 };

let fehler = 0;
const melde = (ok, weg, ist) => { if (!ok) fehler++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${weg}${ok ? '' : `: ${ist}`}`); };

async function aufraeumen() {
  try { await senden('Browser.close'); } catch { /* schon beendet */ }
  server.close();
  if (chrome.exitCode === null) { chrome.kill('SIGTERM'); await Promise.race([new Promise((r) => chrome.once('exit', r)), pause(3000)]); }
  await rm(profil, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(sig, async () => { await aufraeumen(); process.exit(code); });
}

// Die Einführungstour läge über jeder Seite: sie gilt als gesehen, außer die Adresse trägt `?tour` (Weg „Tour“)
const TOUR_GESEHEN = JSON.stringify({ seen: tourSteps().map((s) => s.id), first_done: true });
// Zeichnet Verstöße gegen die CSP und Fehler im Skript auf, ehe die Seite läuft.
const WAECHTER = `window.__melde = [];
  try { if (location.search !== '?tour') localStorage.setItem(${JSON.stringify(TOUR_KEY)}, ${JSON.stringify(TOUR_GESEHEN)}); } catch {}
  document.addEventListener('securitypolicyviolation', (e) => __melde.push('CSP ' + e.violatedDirective + ' ' + e.blockedURI), true);
  addEventListener('error', (e) => __melde.push('Fehler ' + e.message));
  addEventListener('unhandledrejection', (e) => __melde.push('Zusage abgelehnt ' + e.reason));`;

// Chromium fängt api.github.com ab und beantwortet die Anfragen aus der Mock-Quelle q (wirft sie, fällt das Netz aus).
// Es geht nichts ins Netz; die Anfragen stehen in q.protokoll.
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'etag, retry-after, date, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset' };
const fange = (q) => async (m) => {
  const { requestId, request } = m.params;
  const kopf = (o) => Object.entries(o).map(([name, value]) => ({ name, value: String(value) }));
  if (request.method === 'OPTIONS') {
    await senden('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: kopf({ ...CORS,
      'access-control-allow-headers': 'authorization, content-type, if-none-match', 'access-control-allow-methods': 'GET, POST, PATCH', 'access-control-max-age': '600' }) }, m.sessionId);
    return;
  }
  const eigene = Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k.toLowerCase(), v]));
  let antwort;
  try { antwort = await q.fetch(request.url, { method: request.method, headers: eigene, body: request.postData }); } catch {
    await senden('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }, m.sessionId);   // wirft die Quelle, fällt das Netz aus
    return;
  }
  const koerper = Buffer.from(await antwort.arrayBuffer()).toString('base64');
  await senden('Fetch.fulfillRequest', { requestId, responseCode: antwort.status, responseHeaders: kopf({ ...Object.fromEntries(antwort.headers), ...CORS }), ...(koerper ? { body: koerper } : {}) }, m.sessionId);
};
// Die Standardquelle: die erfundenen Einträge des Szenarios „normal“ (tests/hilfen/beispieldaten.mjs)
const standardQuelle = () => mockQuelle({ dateien: SZENARIEN.normal.daten, repo: REPO, token: TOKEN, serverzeit: () => Date.now() });
let aktuell = null;   // die zuletzt geöffnete Seite; die nächste schließt sie, damit alte Seiten nicht weiter abgleichen

/**
 * Öffnet eine Seite in einem Fenster der Größe breite × hoehe. Sie startet mit dem, was auf dem Gerät liegt (vorbereiten legt
 * Anmeldung und Stand ab); die Anfragen an api.github.com beantwortet `abgefangen`.
 */
async function seite(url, breite = 360, hoehe = 800, ohneNetz = false, vorher = '') {
  if (aktuell) { await aktuell(); aktuell = null; }
  const { result: { targetId } } = await senden('Target.createTarget', { url: 'about:blank' });
  const { result: { sessionId: s } } = await senden('Target.attachToTarget', { targetId, flatten: true });
  await senden('Emulation.setDeviceMetricsOverride', { width: breite, height: hoehe, deviceScaleFactor: 2, mobile: true }, s);
  await senden('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, s);
  await senden('Page.enable', {}, s);
  await senden('Network.enable', {}, s);
  await senden('Fetch.enable', { patterns: [{ urlPattern: 'https://api.github.com/*' }] }, s);
  await senden('Page.addScriptToEvaluateOnNewDocument', { source: WAECHTER + vorher }, s);
  // ohneNetz: das Netz ist schon aus, wenn die Seite zum ersten Mal geladen wird (Start ohne Netz, UOF-1)
  if (ohneNetz) await senden('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, s);
  await senden('Page.navigate', { url }, s);
  const werte = async (x) => (await senden('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }, s)).result?.result?.value;
  // Tippt erst, wenn das Ziel da ist und an derselben Stelle steht wie eine Zehntelsekunde zuvor (die Ansicht baut sich noch auf)
  const tippe = async (sel) => {
    const stelle = `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
    let xy = null; let davor = null;
    for (let t = 0; t < 30000; t += 100) {
      xy = await werte(stelle);
      if (xy && davor && xy[0] === davor[0] && xy[1] === davor[1]) break;
      davor = xy; xy = null; await pause(100);
    }
    if (!xy) throw new Error(`${sel} fehlt oder bewegt sich auch nach 30 s noch`);
    const [x, y] = xy;
    await senden('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }, s);
    await senden('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, s); await pause(400);
  };
  const taste = async (key, code, kc) => {
    for (const type of ['keyDown', 'keyUp']) await senden('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: kc }, s);
    await pause(500);
  };
  // Text eintippen wie auf dem Handy: Feld fokussieren, den Inhalt wählen, Text einfügen (löst input aus)
  const schreibe = async (sel, text) => {
    await warte(`!!document.querySelector(${JSON.stringify(sel)})`);
    await werte(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.select?.(); })()`);
    await senden('Input.insertText', { text }, s); await pause(200);
  };
  // Eine Datei im <input type=file> wählen, wie die Dateiauswahl es täte (löst input und change aus)
  const datei = async (sel, pfade) => {
    await warte(`!!document.querySelector(${JSON.stringify(sel)})`);
    const { result: { root } } = await senden('DOM.getDocument', {}, s);
    const { result: { nodeId } } = await senden('DOM.querySelector', { nodeId: root.nodeId, selector: sel }, s);
    await senden('DOM.setFileInputFiles', { files: pfade, nodeId }, s); await pause(600);
  };
  // Wie `datei`, aber die Ansicht wird zwischen Öffnen und Ende der Dateiauswahl neu gezeichnet (`ausloeser`): die Wahl endet am
  // alten, ausgehängten Feld, wie beim Zurückkehren aus der Dateiauswahl des Systems nach einem Abgleich
  const dateiNachNeuzeichnen = async (sel, pfade, ausloeser) => {
    await warte(`!!document.querySelector(${JSON.stringify(sel)})`);
    // Das Feld als Objekt festhalten: eine nodeId verwirft Chromium, sobald der Knoten ausgehängt ist
    const { result: { result: { objectId } } } = await senden('Runtime.evaluate', { expression: `window.__altesFeld = document.querySelector(${JSON.stringify(sel)})` }, s);
    await ausloeser();
    const ausgehaengt = await warte(`!window.__altesFeld.isConnected && !!document.querySelector(${JSON.stringify(sel)})`, 8000);
    const gesetzt = await senden('DOM.setFileInputFiles', { files: pfade, objectId }, s); await pause(600);
    if (gesetzt.error) console.log(`INFO  DOM.setFileInputFiles: ${gesetzt.error.message}`);
    return ausgehaengt;
  };
  // Zurück ist getan, wenn sich die Adresse ändert (auch beim Verlassen der Seite)
  const zurueck = async () => {
    const vor = await werte('location.href');
    await werte('history.back()');
    for (let t = 0; t < 10000 && await werte('location.href') === vor; t += 100) await pause(100);
    await pause(100);
  };
  const medien = async (modus) => { await senden('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: modus }] }, s); await pause(300); };
  const netz = async (an) => {
    await senden('Network.emulateNetworkConditions', { offline: !an, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, s); await pause(400);
  };
  const quelle = async (q) => { abgefangen = fange(q); };
  // Bilder von Mehr: hell, dunkel, Text 200 % (UEW-2); nur mit --bilder
  const bild = async (name, abschnitt = null) => {
    if (!bilderOrdner) return;
    await mkdir(bilderOrdner, { recursive: true });
    // abschnitt: Überschrift in Mehr, zu der das Bild scrollt (sonst zeigt es den Anfang)
    const hin = async () => { if (abschnitt) await werte(`(() => { const h = [...document.querySelectorAll('main h2')].find((e) => e.textContent === ${JSON.stringify(abschnitt)}); if (h) scrollTo(0, h.getBoundingClientRect().top + scrollY - 90); })()`); await pause(200); };
    await hin();
    const schreibe = async (ende) => {
      const r = await senden('Page.captureScreenshot', { format: 'png' }, s);
      await writeFile(join(bilderOrdner, `${name}-${ende}.png`), Buffer.from(r.result.data, 'base64'));
    };
    await medien('light'); await schreibe('hell');
    await medien('dark'); await schreibe('dunkel');
    await medien('light');
    // Text 200 % über die Wurzel, wie der Browser die Schriftgröße des Systems umsetzt; CSSOM statt <style>, die CSP bleibt an
    await werte(`document.documentElement.style.setProperty('font-size', '200%', 'important')`);
    if (abschnitt) await hin(); else await werte('scrollTo(0, document.body.scrollHeight)');
    await pause(300);
    await schreibe('text200');
    await werte(`document.documentElement.style.removeProperty('font-size'); scrollTo(0, 0)`);
  };
  // Die Grenze ist eine Obergrenze: trifft die Bedingung zu, geht es sofort weiter. Sie ist das Dreifache der genannten Zeit, mindestens
  // 15 s, weil unter Last alles langsamer ist als bei einem Lauf allein.
  const warte = async (bedingung, ms = 5000) => {
    for (let t = 0; t < Math.max(ms * 3, 15000); t += 100) { if (await werte(bedingung)) return true; await pause(100); }
    return false;
  };
  // Wartet, bis sich die Ansicht nicht mehr ändert (Höhe, Zahl der Knoten, Textlänge, Adresse dreimal gleich), höchstens `ms`
  const ruhig = async (ms = 10000) => {
    const stand = `document.readyState + '|' + location.href + '|' + document.body?.scrollHeight + '|' + document.querySelectorAll('*').length + '|' + document.body?.innerText.length`;
    let davor = null; let gleich = 0;
    for (let t = 0; t < ms && gleich < 3; t += 100) {
      const jetzt = await werte(stand);
      gleich = jetzt !== undefined && jetzt === davor ? gleich + 1 : 0;
      davor = jetzt; await pause(100);
    }
  };
  // Waits for two events, not for a duration: this page's own sync has written its result, and the redraws it caused have
  // stopped changing the DOM. A redraw that lands later replaces the field, the file input or the open row a step is using.
  const synced = async () => {
    const done = await warte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); try { return ((await db.lies('baum', 'stand'))?.geprueft ?? 0) >= performance.timeOrigin; } finally { db.schliesse(); } })()`, 20000);
    if (!done) throw new Error(`Der Abgleich der Seite ${await werte('location.hash')} kam auch nach 60 s nicht an`);
    await werte(`new Promise((ok) => { let timer; const observer = new MutationObserver(() => arm()); const arm = () => { clearTimeout(timer); timer = setTimeout(() => { observer.disconnect(); ok(true); }, 500); }; observer.observe(document.body, { childList: true, subtree: true }); arm(); })`);
  };
  // Eine neue Adresse in der Seite: warten, bis sie gilt und die Ansicht steht
  const navigiere = async (ziel) => { await werte(`location.hash = ${JSON.stringify(ziel)}`); await warte(`location.hash === ${JSON.stringify(ziel)}`); await ruhig(); };
  // Neu laden: das alte Dokument trägt eine Marke, das neue nicht; fertig, wenn das neue geladen ist und steht
  const neuLaden = async (js = 'location.reload()') => {
    await werte('window.__alt = true'); await werte(js);
    await warte('window.__alt === undefined && document.readyState === "complete"', 10000); await ruhig();
  };
  // Die Seite ist da, wenn der Browser den Ladevorgang meldet und die Ansicht steht (statt einer festen Pause)
  await warte(`location.href !== 'about:blank' && document.readyState === 'complete'`, 10000);
  await ruhig(5000);
  // A page of the app is ready once it has built its history stack and drawn the first view; before that, Zurück leaves the app.
  const mounted = `!document.getElementById('inhalt') || (history.state?.tiefe !== undefined && document.getElementById('inhalt').childElementCount > 0)`;
  // Workaround for the browser: under load headless Chromium now and then cancels module requests of a page served by the service
  // worker (net::ERR_ABORTED, about 1 in 150 opens), so the app never starts. Only that case loads once more, and it is reported.
  if (!(await warte(mounted, 10000)) && abortedScripts.has(s)) {
    console.log(`INFO  Chromium hat Skripte von ${url.slice(url.lastIndexOf('/') + 1) || '/'} abgebrochen, die Seite wird einmal neu geladen`);
    await werte('window.__alt = true'); await senden('Page.reload', {}, s);
    await warte('window.__alt === undefined && document.readyState === "complete"', 10000); await warte(mounted, 10000); await ruhig(5000);
  }
  // Der Accessibility-Baum, wie Chromium ihn den Bedienhilfen gibt: Rolle, Name und Zustand der Knoten, die eine der Rollen tragen
  const baum = async (rollen) => {
    await senden('Accessibility.enable', {}, s);
    const { result: { nodes } } = await senden('Accessibility.getFullAXTree', {}, s);
    const eig = (n, name) => n.properties?.find((x) => x.name === name)?.value?.value;
    return nodes.filter((n) => !n.ignored && rollen.includes(n.role?.value)).map((n) => ({ rolle: n.role.value, name: n.name?.value ?? '', checked: eig(n, 'checked'), disabled: eig(n, 'disabled') ?? false, fokussierbar: eig(n, 'focusable') ?? false }));
  };
  const schliesse = () => senden('Target.closeTarget', { targetId });
  const groesse = (width, height) => senden('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }, s);
  aktuell = schliesse;
  const stand = async () => werte(`[location.hash, document.getElementById('titel').textContent, document.getElementById('zurueck').hidden ? 'ohne Pfeil' : 'mit Pfeil'].join(' | ')`);
  return { werte, groesse, tippe, schreibe, datei, dateiNachNeuzeichnen, taste, baum, zurueck, medien, netz, quelle, bild, warte, ruhig, navigiere, neuLaden, synced, schliesse, stand, hash: () => werte('location.hash'), draussen: async () => await werte('location.href') === 'about:blank' };
}

// Startet Chromium nicht, ist das BLOCKED und kein FAIL (TXT-14): der Test konnte nicht laufen.
const bereit = gestartet && (await senden('Browser.getVersion')).result;
if (!bereit) {
  await aufraeumen();
  console.log('BLOCKED  Wegetest nicht ausführbar: Chromium startet nicht. Installiere Chromium, setze CHROME=PFAD oder kürze $TMPDIR (Chromium bricht bei einem langen Pfad ab).');
  process.exit(3);
}

try {
  const t = (x) => `${basis}${x}`;
  const ID = 'r2d4vn';        // eine Frage an dich: liegt unter Wartet
  const EINGANG = 'k7m2qa';   // eine Notiz ohne Ziel: liegt im Eingang
  const ABNAHME = '8k3m1x';   // eine Abnahme mit neun Schritten

  // 0. Was auf dem Gerät liegt: Anmeldung, Gerätename und der Stand des ersten Abgleichs. Eine eigene Seite legt es ab
  //    (dieselbe IndexedDB wie bei allen folgenden Seiten) und wartet, bis die Einträge da sind.
  abgefangen = fange(standardQuelle());
  const vorbereiten = async () => {
    const v = await seite(t('#anmelden'));
    await v.werte(`(async () => { const { oeffneDatenbank, setzeEinstellung, SPEICHER } = await import('/js/speicher.js'); const db = await oeffneDatenbank();
      for (const n of Object.keys(SPEICHER)) for (const k of await db.schluessel(n)) await db.entferne(n, k);
      await setzeEinstellung(db, 'anmeldung', { repo: ${JSON.stringify(REPO)}, token: ${JSON.stringify(TOKEN)} }); await setzeEinstellung(db, 'geraet', 'handy'); db.schliesse(); })()`);
    await v.neuLaden("location.hash = '#wartet'; location.reload()");
    const da = await v.warte(`document.querySelectorAll('main .karte').length > 3`, 15000);
    await v.schliesse();
    return da;
  };
  melde(await vorbereiten(), 'der erste Start mit Anmeldung gleicht ab und zeigt Einträge in Wartet', 'keine Karten nach 15 s');
  const vergessen = (seiteP) => seiteP.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); await db.entferne('einstellungen', 'anmeldung'); db.schliesse(); })()`);

  // 1. Hauptbereiche: kein Pfeil, Zurück führt nach Wartet, aus Wartet hinaus
  let p = await seite(t('#wartet'));
  melde(await p.hash() === '#wartet' && await p.werte('document.getElementById("zurueck").hidden'), 'Wartet startet ohne Pfeil Zurück', await p.stand());
  melde(await p.werte('!document.getElementById("suchen").hidden'), 'Wartet zeigt das Symbol Suchen', 'Symbol fehlt');
  await p.tippe('#leiste a[href="#abnahmen"]');
  melde(await p.hash() === '#abnahmen' && await p.werte('document.getElementById("zurueck").hidden'), 'ein Hauptbereich zeigt keinen Pfeil Zurück', await p.stand());
  await p.tippe('#leiste a[href="#mehr"]'); await p.zurueck();
  melde(await p.hash() === '#wartet', 'Zurück aus einem Hauptbereich führt nach Wartet, auch nach einem Wechsel zwischen Bereichen', await p.stand());
  await p.zurueck();
  melde(await p.draussen(), 'Zurück aus Wartet verlässt die App', await p.werte('location.href'));

  // 1a. Einführungstour: einmal von selbst, Weiter und Zurück, das gezeigte Element führt weiter, unter Mehr wieder
  const karte = `document.querySelector('.tour-card #tour-position')?.textContent ?? ''`;
  const tourWeg = `${basis}?tour`;
  p = await seite(t(''));
  await p.werte(`localStorage.removeItem(${JSON.stringify(TOUR_KEY)})`);
  // Unter CDP meldet Chromium navigator.webdriver, die App startet die Tour dann nicht: dieser Weg spielt das Gerät
  p = await seite(`${tourWeg}#wartet`, 360, 800, false, `\nObject.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });`);
  melde(await p.warte(`(${karte}) === '1 von 5'`), 'Tour: startet beim ersten Start von selbst', await p.werte(karte));
  await p.tippe('.tour-card .gefuellt');
  await p.tippe('#leiste a[href="#abnahmen"]');
  melde(await p.warte(`(${karte}) === '3 von 5' && location.hash === '#abnahmen'`), 'Tour: das gezeigte Element führt zum Ziel und zum nächsten Schritt', `${await p.werte(karte)} ${await p.hash()}`);
  await p.werte('history.back()');
  melde(await p.warte(`(${karte}) === '2 von 5' && location.hash === '#abnahmen'`), 'Tour: Zurück geht einen Schritt zurück', `${await p.werte(karte)} ${await p.hash()}`);
  await p.tippe('.tour-card .tour-end');
  melde(await p.warte(`!document.querySelector('.tour') && !history.state?.tour && !document.querySelector('[inert]')`), 'Tour: Tour beenden räumt alles weg', await p.stand());
  await p.neuLaden();
  await p.ruhig();
  melde(await p.werte(`!document.querySelector('.tour')`), 'Tour: startet nach dem Beenden nicht wieder', await p.werte(karte));
  await p.tippe('#leiste a[href="#mehr"]');
  await p.tippe('#einfuehrung');
  melde(await p.warte(`(${karte}) === '1 von 5'`), 'Tour: Mehr öffnet sie wieder', await p.werte(karte));
  for (let i = 0; i < 5; i++) await p.tippe('.tour-card .gefuellt');
  melde(await p.warte(`!document.querySelector('.tour') && location.hash === '#mehr'`), 'Tour: Fertig schließt sie, Mehr bleibt stehen', await p.stand());
  const tourMeldungen = (await p.werte('window.__melde')) ?? [];
  melde(tourMeldungen.length === 0, 'Tour: keine Verstöße gegen die CSP, keine Skriptfehler', tourMeldungen.join('; '));

  // 2. Tiefer Link: der Stapel darunter wird aufgebaut
  p = await seite(t(`#eintrag/${ID}`));
  melde(await p.werte('!document.getElementById("zurueck").hidden && document.querySelector("main .id").textContent') === 'r2d-4vn', 'ein Eintrag zeigt Pfeil Zurück und die ID mit Strich', await p.stand());
  melde(await p.werte('document.querySelector("#leiste [aria-current=page]").dataset.bereich') === 'wartet', 'unter einem Eintrag ist Wartet in der Leiste gewählt', 'anderer Bereich');
  await p.zurueck();
  melde(await p.hash() === '#wartet', 'Zurück aus einem tiefen Link führt nach Wartet', await p.stand());
  await p.zurueck();
  melde(await p.draussen(), 'danach verlässt Zurück die App', await p.werte('location.href'));
  // Neuladen darf den Stapel nicht noch einmal aufbauen
  p = await seite(t(`#eintrag/${ID}`));
  await p.neuLaden();
  await p.zurueck(); const nachReload = await p.hash();
  await p.zurueck();
  melde(nachReload === '#wartet' && await p.draussen(), 'nach Neuladen bleibt der Stapel gleich tief', `${nachReload}, danach ${await p.werte('location.href')}`);
  // Eintrag, dann ein Hauptbereich: der Stapel wird abgebaut
  p = await seite(t(`#eintrag/${ID}`));
  await p.tippe('#leiste a[href="#mehr"]');
  melde(await p.hash() === '#mehr', 'ein Hauptbereich aus der Tiefe öffnet seine Ansicht', await p.stand());
  await p.zurueck();
  melde(await p.hash() === '#wartet', 'Zurück aus einem Hauptbereich nach einem Eintrag führt nach Wartet', await p.stand());

  // 3. Blatt Einsortieren: Zurück schließt zuerst das Blatt, dann geht es eine Ebene nach der anderen hoch
  p = await seite(t(`#eintrag/${EINGANG}/einsortieren`));
  melde(await p.werte('document.getElementById("blatt").open && document.getElementById("blatt-titel").textContent') === 'Einsortieren', 'ein tiefer Link zum Blatt Einsortieren öffnet das Blatt', await p.stand());
  await p.taste('Escape', 'Escape', 27);
  melde(!await p.werte('document.getElementById("blatt").open') && await p.hash() === `#eintrag/${EINGANG}`, 'Esc schließt zuerst das Blatt, der Eintrag bleibt', `${await p.stand()}, Blatt ${await p.werte('document.getElementById("blatt").open') ? 'offen' : 'zu'}`);
  await p.zurueck();
  melde(await p.hash() === '#eingang', 'Zurück vom Eintrag unter Einsortieren führt in den Eingang', await p.stand());
  await p.zurueck();
  melde(await p.hash() === '#wartet', 'Zurück aus dem Eingang führt nach Wartet', await p.stand());
  p = await seite(t(`#eintrag/${EINGANG}/einsortieren`));
  await p.zurueck();
  melde(!await p.werte('document.getElementById("blatt").open') && await p.hash() === `#eintrag/${EINGANG}`, 'der Zurück-Eintrag im Verlauf schließt das Blatt, ohne eine Ebene zu überspringen', `${await p.stand()}, Blatt ${await p.werte('document.getElementById("blatt").open') ? 'offen' : 'zu'}`);
  p = await seite(t('#mehr/geraet'));
  await p.tippe('#blatt-knoepfe button.text');
  melde(!await p.werte('document.getElementById("blatt").open') && await p.hash() === '#mehr', 'Abbrechen schließt das Blatt Gerätename und bleibt in Mehr', await p.stand());

  // 4. Weitere Ebenen
  p = await seite(t('#ideen'));
  melde(await p.werte('document.querySelector("#leiste [aria-current=page]").dataset.bereich') === 'mehr', 'unter der Ideensammlung ist Mehr in der Leiste gewählt', 'anderer Bereich');
  await p.zurueck(); const ideenHoch = await p.hash();
  await p.zurueck();
  melde(ideenHoch === '#mehr' && await p.hash() === '#wartet', 'Zurück aus der Ideensammlung führt über Mehr nach Wartet', `${ideenHoch}, danach ${await p.hash()}`);
  p = await seite(t(`#eintrag/${ABNAHME}/schritt/2`));
  const schritt = await p.stand();
  await p.zurueck(); const schrittHoch = await p.hash();
  await p.zurueck();
  melde(schritt.includes('Schritt 2') && schrittHoch === `#eintrag/${ABNAHME}` && await p.hash() === '#abnahmen', 'Zurück aus einem Schritt führt zum Eintrag, dann zu den Abnahmen', `${schritt}, ${schrittHoch}, danach ${await p.hash()}`);
  p = await seite(t('#wartet'));
  await p.tippe('#suchen');
  melde(await p.hash() === '#suche' && await p.werte('!document.getElementById("zurueck").hidden'), 'das Symbol Suchen öffnet die Suche mit Pfeil Zurück', await p.stand());
  await p.zurueck();
  melde(await p.hash() === '#wartet', 'Zurück aus der Suche führt dorthin, woher du kamst', await p.stand());
  // Wiedereinstieg: ein Start ohne Anker (start_url) öffnet die letzte Ansicht samt Rollstand, Zurück führt nach Wartet
  p = await seite(t('#alle'), 360, 500);
  await p.werte('scrollTo(0, 200)');
  await p.warte(`(async () => { const { oeffneDatenbank, einstellung } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const s = await einstellung(db, 'position'); db.schliesse(); return s?.address === '#alle' && s.scroll === 200; })()`);
  p = await seite(t(''), 360, 500);
  const wieder = [await p.hash(), await p.werte('Math.round(scrollY)')];
  await p.zurueck();
  melde(wieder.join(' ') === '#alle 200' && await p.hash() === '#wartet', 'ein Start ohne Anker öffnet die letzte Ansicht mit Rollstand, Zurück führt nach Wartet', `${wieder.join(' ')}, danach ${await p.hash()}`);
  // Neuladen (Neu starten nach einem Update): Filter und Rollstand der gemerkten Ansicht kommen wieder
  p = await seite(t('#alle'), 360, 500);
  await p.tippe('a.fchip[href="#alle/projekt"]');
  await p.tippe('#blatt input[value="alpha"]');
  await p.zurueck();
  await p.warte('!!document.querySelector(".fchip.an")');
  await p.werte('scrollTo(0, 100)');
  await p.warte(`(async () => { const { oeffneDatenbank, einstellung } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const s = await einstellung(db, 'position'); db.schliesse(); return s?.address === '#alle' && s.scroll === 100 && s.filter.projekt[0] === 'alpha'; })()`);
  await p.werte('location.reload()');
  await p.warte('performance.getEntriesByType("navigation")[0].type === "reload" && !!document.querySelector(".fchip.an") && Math.round(scrollY) === 100');
  const neu = await p.werte('[Math.round(scrollY), document.querySelector(".fchip.an")?.textContent ?? "ohne Filter"]');
  melde(neu[0] === 100 && neu[1].includes('alpha'), 'Neuladen stellt Filter und Rollstand der gemerkten Ansicht wieder her', neu.join(' '));
  // Der Filter bleibt gemerkt: für die folgenden Wege wieder ohne
  await p.werte('[...document.querySelectorAll(".fleiste button")].find((b) => b.textContent === "Zurücksetzen").click()');
  await p.warte(`(async () => { const { oeffneDatenbank, einstellung } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const s = await einstellung(db, 'position'); db.schliesse(); return s?.filter.projekt.length === 0; })()`);
  // Anmeldung und Gerätename: ohne Anmeldung öffnet jede Adresse die Anmeldung (E7), Zurück verlässt die App
  p = await seite(t('#mehr')); await vergessen(p); await p.schliesse();
  p = await seite(t('#wartet'));
  melde(await p.hash() === '#anmelden' && await p.werte('document.getElementById("leiste").hidden && document.getElementById("zurueck").hidden'), 'ohne Anmeldung öffnet jede Adresse die Anmeldung, ohne Navigationsleiste und ohne Pfeil Zurück', await p.stand());
  await p.zurueck();
  melde(await p.draussen(), 'Zurück aus der Anmeldung verlässt die App', await p.werte('location.href'));
  p = await seite(t('#wartet'));
  const gespeichert = () => p.werte(`(async () => { const { oeffneDatenbank, einstellung } = await import('/js/speicher.js'); const db = await oeffneDatenbank();
    const r = { anmeldung: await einstellung(db, 'anmeldung'), geraet: await einstellung(db, 'geraet') }; db.schliesse(); return r; })()`);
  await p.tippe('#anmelden-knopf');
  melde(await p.werte('document.querySelectorAll("#anmelden-formular [aria-invalid=true]").length') === 2 && await p.hash() === '#anmelden'
    && await p.werte('document.activeElement?.name') === 'repo' && (await gespeichert()).anmeldung === null,
  'Anmelden ohne Repo und Token zeigt zwei Fehler am Feld, setzt den Fokus auf das erste und speichert nichts', `${await p.stand()}, Fehler ${await p.werte('document.querySelectorAll("#anmelden-formular [aria-invalid=true]").length')}`);
  await p.schreibe('[name=repo]', REPO); await p.schreibe('[name=token]', TOKEN);
  await p.schreibe('[name=geraet]', 'Pixel 8 Pro');
  await p.tippe('#anmelden-knopf');
  melde(await p.werte('document.querySelectorAll("#anmelden-formular [aria-invalid=true]").length') === 1 && (await gespeichert()).anmeldung === null
    && await p.werte('[...document.querySelectorAll("#anmelden-formular button")].some((b) => b.textContent.trim() === "pixel-8-pro übernehmen")'),
  'ein ungültiger Gerätename zeigt den Fehler und einen Vorschlag zum Übernehmen', await p.werte('document.getElementById("anmelden-formular").innerText'));
  await p.tippe('#anmelden-formular button.text');
  melde(await p.werte('document.querySelector("[name=geraet]").value') === 'pixel-8-pro' && await p.werte('document.querySelector("[name=repo]").value') === REPO,
    'der Vorschlag ersetzt den Namen und die anderen Eingaben bleiben', await p.werte('document.getElementById("anmelden-formular").innerText'));
  await p.schreibe('[name=token]', TOKEN);
  await p.tippe('#anmelden-knopf');
  const nachAnmeldung = await gespeichert();
  melde(await p.warte('location.hash === "#wartet"', 4000) && nachAnmeldung.anmeldung?.repo === REPO && nachAnmeldung.anmeldung?.token === TOKEN && nachAnmeldung.geraet === 'pixel-8-pro',
    'mit gültigen Eingaben speichert Anmelden Repo, Token und Gerätename und öffnet Wartet', `${await p.stand()}, ${JSON.stringify({ ...nachAnmeldung, anmeldung: nachAnmeldung.anmeldung && { repo: nachAnmeldung.anmeldung.repo } })}`);
  melde(await p.warte(`document.querySelectorAll('main .karte').length > 3`, 15000)
    && !await p.werte(`document.body.innerText.includes(${JSON.stringify(TOKEN)}) || location.href.includes(${JSON.stringify(TOKEN)})`),
  'danach zeigt Wartet die Einträge, und das Token steht weder in der Adresse noch im Text der Seite', await p.stand());
  p = await seite(t('#gibtesnicht'));
  melde(await p.hash() === '#wartet', 'eine unbekannte Adresse zeigt Wartet', await p.stand());
  p = await seite(t('#eintrag/R2D-4VN'));
  melde(await p.hash() === `#eintrag/${ID}`, 'eine ID in der Adresse wird ohne Strich und klein geschrieben', await p.stand());

  // 4b. Alle: fünf Reiter in einer Reihe, nach einem Projekt filtern, nach Priorität sortieren, einen Eintrag öffnen und bedienen.
  //     Die Berührungen werden mitgezählt: jede `tippe` ist eine.
  p = await seite(t('#wartet'));
  const reihe = await p.werte(`(() => { const a = [...document.querySelectorAll('#leiste a')]; return { n: a.length, tops: [...new Set(a.map((x) => Math.round(x.getBoundingClientRect().top)))].length, breit: Math.min(...a.map((x) => x.getBoundingClientRect().width)), ueber: document.documentElement.scrollWidth - innerWidth }; })()`);
  melde(reihe.n === 5 && reihe.tops === 1 && reihe.ueber <= 0, 'fünf Reiter stehen bei 360 px in einer Reihe, ohne waagrecht zu scrollen', JSON.stringify(reihe));
  let beruehrungen = 0;
  const tippe = async (sel) => { beruehrungen++; await p.tippe(sel); };
  await tippe('#leiste a[href="#alle"]');
  const zeilen = () => p.werte('[...document.querySelectorAll("main a.zeile")].map((a) => a.getAttribute("href").slice(9))');
  melde(await p.hash() === '#alle' && (await zeilen()).length === 16 && await p.werte('document.querySelector("#leiste [aria-current=page]").dataset.bereich') === 'alle',
    'der Reiter Alle zeigt alle 16 offenen Einträge, auch die, die nicht auf dich warten', `${await p.stand()}, ${(await zeilen()).length} Zeilen`);
  melde((await zeilen()).includes('h2n9vz') && await p.werte('!!document.querySelector("main a.zeile .chip-art")'), 'ein Eintrag eines anderen Projekts steht in der Liste, die Art als Chip mit Wort', 'Eintrag fehlt');
  await tippe('main a.fchip[href="#alle/projekt"]');
  melde(await p.hash() === '#alle/projekt' && await p.werte('document.getElementById("blatt").open && document.getElementById("blatt-titel").textContent') === 'Projekt', 'der Chip Projekt öffnet die Auswahl als Blatt', await p.stand());
  await tippe('#blatt .option input[value="gamma"]');
  melde(await p.werte('document.querySelector("#blatt-knoepfe .gefuellt").textContent') === '2 Einträge zeigen', 'die Wahl im Blatt zählt die Treffer mit', await p.werte('document.querySelector("#blatt-knoepfe .gefuellt")?.textContent'));
  await tippe('#blatt-knoepfe .gefuellt');
  const gefiltert = await zeilen();
  melde(await p.hash() === '#alle' && !await p.werte('document.getElementById("blatt").open') && gefiltert.length === 2 && gefiltert.includes('h2n9vz'), 'Zeigen schließt das Blatt, die Liste nennt nur das gewählte Projekt', `${await p.hash()}, ${gefiltert.join(' ')}`);
  melde(/Projekt: gamma/.test(await p.werte('document.querySelector("main a.fchip.an").textContent')), 'der Chip nennt die Wahl', await p.werte('document.querySelector("main a.fchip.an")?.textContent'));
  await tippe('main a.sortieren');
  await tippe('#blatt .option input[value="prioritaet"]');
  const gruppen = await p.werte('[...document.querySelectorAll("main h2.gruppenkopf b")].map((b) => b.textContent)');
  melde(await p.hash() === '#alle' && !await p.werte('document.getElementById("blatt").open') && gruppen.join(',') === 'Normal,Niedrig', 'Sortieren nach Priorität schließt von allein und gruppiert nach Priorität', `${await p.hash()}, ${gruppen.join(',')}`);
  const nach = beruehrungen;
  await tippe('main a.zeile[href="#eintrag/h2n9vz"]');
  melde(await p.hash() === '#eintrag/h2n9vz' && await p.werte('document.querySelector("main .id")?.textContent') === 'h2n-9vz' && await p.werte('!!document.querySelector("#aktion [data-handlung=abnahme]")'),
    'ein Tipp auf die Zeile öffnet denselben Eintrag mit denselben Knöpfen wie aus Wartet', await p.stand());
  await p.zurueck();
  melde(await p.hash() === '#alle' && (await zeilen()).length === 2 && /Projekt: gamma/.test(await p.werte('document.querySelector("main a.fchip.an")?.textContent ?? ""')),
    'Zurück vom Eintrag führt in Alle mit demselben Filter', `${await p.hash()}, ${(await zeilen()).length} Zeilen`);
  await tippe('main button.text');
  await tippe('main a.zeile[href="#eintrag/r2d4vn"]');
  await tippe('#aktion [data-handlung=antworten]');
  melde(await p.hash() === '#eintrag/r2d4vn/antworten' && await p.werte('document.getElementById("blatt").open'), 'aus Alle zurückgesetzt, Eintrag geöffnet und Antworten erreicht', await p.stand());
  await p.taste('Escape', 'Escape', 27); await p.zurueck();
  melde(await p.hash() === '#alle' && (await zeilen()).length === 16, 'Zurück aus Eintrag und Blatt führt in Alle, der Filter ist zurückgesetzt', `${await p.hash()}, ${(await zeilen()).length}`);
  console.log(`INFO  Alle: ${nach} Berührungen bis zum Filter Projekt und der Sortierung nach Priorität (Alle, Projekt, Wert, Zeigen, Sortieren, Priorität), ${beruehrungen - nach} weitere bis Antworten`);
  // Bei Schrift 200 % läuft nichts waagrecht über: Chips brechen um, das Blatt scrollt
  await p.werte(`document.documentElement.style.setProperty('font-size', '200%', 'important')`); await p.ruhig(3000);
  melde(await p.werte('document.documentElement.scrollWidth - innerWidth') <= 0, 'Alle läuft bei Schrift 200 % nicht waagrecht über', await p.werte('document.documentElement.scrollWidth - innerWidth'));
  await p.werte(`document.documentElement.style.removeProperty('font-size')`);
  await p.schliesse();

  // 5. Fassung, Netzzeile, Statusleiste
  p = await seite(t('#mehr'));
  melde(await p.werte('document.getElementById("fassung").textContent') === VERSION, 'Mehr zeigt die Fassung aus js/version.js', await p.werte('document.getElementById("fassung").textContent'));
  const zeile = 'document.getElementById("stand").hidden';
  melde(await p.werte(zeile) === true, 'mit Netz fehlt die Zeile „Ohne Netz“', 'Zeile da');
  await p.netz(false);
  melde(await p.werte(zeile) === false, 'ohne Netz steht die Zeile „Ohne Netz“ oben', 'Zeile fehlt');
  await p.netz(true);
  melde(await p.werte(zeile) === true, 'mit Netz verschwindet die Zeile wieder', 'Zeile bleibt');
  const gleich = `(() => { const c = document.createElement('canvas').getContext('2d'); const t = document.querySelectorAll('meta[name=theme-color]');
    c.fillStyle = t[0].content; const a = c.fillStyle; c.fillStyle = getComputedStyle(document.querySelector('.kopf')).backgroundColor; return t.length === 1 && a === c.fillStyle ? 'ok ' + a : t.length + ' Tags, ' + t[0].content + ' statt ' + c.fillStyle; })()`;
  const verlauf = [];
  for (const modus of ['light', 'dark', 'light', 'dark']) { await p.medien(modus); verlauf.push(`${modus}: ${await p.werte(gleich)}`); }
  melde(verlauf.every((v) => v.includes(': ok ')) && new Set(verlauf.map((v) => v.split(': ')[1])).size === 2, 'die Statusleiste folgt dem Wechsel Hell, Dunkel, Hell, Dunkel mit der Farbe der oberen Leiste', verlauf.join('; '));

  // 6. Breite Fenster: die Leiste steht an der Seite (UAN-5)
  p = await seite(t('#wartet'), 800, 700);
  const raender = await p.werte(`(() => { const l = document.getElementById('leiste').getBoundingClientRect(); const m = document.querySelector('main').getBoundingClientRect(); return [l.left, l.right, m.left]; })()`);
  melde(raender && raender[0] === 0 && raender[1] <= 96 && raender[2] >= raender[1], 'ab 600 px Breite steht die Navigationsleiste links und deckt den Inhalt nicht', JSON.stringify(raender));

  // 6b. Alle Zurück-Wege der Tabelle (UNA-3): von jeder Adresse aus Schritt für Schritt zurück, bis die App endet.
  //     Ein Blatt zählt als eigene Stufe über der Ansicht, ein tiefer Link baut den Stapel darunter.
  const TABELLE = [
    ['#wartet', []], ['#alle', ['#wartet']], ['#alle/projekt', ['#alle', '#wartet']], ['#abnahmen', ['#wartet']], ['#erfassen', ['#wartet']], ['#mehr', ['#wartet']], ['#mehr/geraet', ['#mehr', '#wartet']],
    ['#eingang', ['#wartet']], ['#ideen', ['#mehr', '#wartet']], ['#suche', ['#wartet']], ['#schlange', ['#wartet']],
    [`#eintrag/${ID}`, ['#wartet']], [`#eintrag/${ID}/antworten`, [`#eintrag/${ID}`, '#wartet']],
    [`#eintrag/${EINGANG}`, ['#eingang', '#wartet']], [`#eintrag/${EINGANG}/einsortieren`, [`#eintrag/${EINGANG}`, '#eingang', '#wartet']],
    ['#eintrag/b3cyxm', ['#ideen', '#mehr', '#wartet']],
    [`#eintrag/${ABNAHME}`, ['#abnahmen', '#wartet']], [`#eintrag/${ABNAHME}/schritt/3`, [`#eintrag/${ABNAHME}`, '#abnahmen', '#wartet']],
    [`#eintrag/${ABNAHME}/schritt/3/fail`, [`#eintrag/${ABNAHME}/schritt/3`, `#eintrag/${ABNAHME}`, '#abnahmen', '#wartet']],
    ['#eintrag/p4m7bt/ergebnis', ['#eintrag/p4m7bt', '#abnahmen', '#wartet']],
    ['#eintrag/q7w2de', ['#wartet']], ['#eintrag/zzzzzz', ['#wartet']],
  ];
  for (const [adr, kette] of TABELLE) {
    p = await seite(t(adr));
    const ist = [await p.hash()];
    for (let i = 0; i <= kette.length; i++) { await p.zurueck(); ist.push(await p.draussen() ? 'außerhalb' : await p.hash()); if (ist.at(-1) === 'außerhalb') break; }
    const soll = [adr, ...kette, 'außerhalb'];
    melde(ist.join(' → ') === soll.join(' → '), `Zurück ab ${adr}: ${kette.length ? kette.join(' → ') : 'die App endet'}`, ist.join(' → '));
  }

  // 6c. E13: zu jeder Handlung eines Eintrags gibt es einen Knopf in der Aktionsleiste, zu jedem Knopf eine Handlung;
  //     Freigaben tragen keinen Knopf, sondern den Satz, dass Freigeben in der App noch nicht geht.
  p = await seite(t('#wartet'));
  const e13 = await p.werte(`(async () => {
    const { oeffneDatenbank } = await import('/js/speicher.js');
    const { ladeWelt, handlungenVon } = await import('/js/welt.js');
    const db = await oeffneDatenbank(); const w = await ladeWelt(db); db.schliesse();
    const fehler = []; let mitKnopf = 0;
    for (const [id, e] of w.eintraege) {
      location.hash = '#eintrag/' + id;
      // Wait until this entry is on screen (its ID in the head), at most 5 s: the action bar is drawn with it
      const shown = id.slice(0, 3) + '-' + id.slice(3);
      for (let n = 0; n < 100 && document.querySelector('main .id')?.textContent !== shown; n++) await new Promise((r) => setTimeout(r, 50));
      const knoepfe = [...document.querySelectorAll('#aktion [data-handlung]')].map((b) => b.dataset.handlung);
      const soll = handlungenVon(w, { e, st: w.buch.zustand(e) });
      if (knoepfe.join() !== soll.join()) fehler.push(id + ': Knöpfe ' + (knoepfe.join() || 'keine') + ', Handlungen ' + (soll.join() || 'keine'));
      if (soll.length) mitKnopf++;
      if (e.head.get('Kind') === 'approval') {
        const satz = /Freigeben und Ablehnen gehen in der App noch nicht/.test(document.getElementById('inhalt').innerText);
        if (document.querySelectorAll('#inhalt button, #aktion button').length || !satz) fehler.push(id + ': Freigabe mit Knopf oder ohne Satz');
      }
    }
    return { n: w.eintraege.size, mitKnopf, fehler };
  })()`);
  melde(e13 && e13.fehler.length === 0 && e13.n > 15 && e13.mitKnopf > 3, `E13: in allen ${e13?.n} Einträgen hat jede Handlung einen Knopf und jeder Knopf eine Handlung (${e13?.mitKnopf} Einträge mit Knöpfen)`, JSON.stringify(e13));

  // 6d. Eine linke Kante je Ansicht (GAN-3): der Inhalt beginnt überall bei derselben x-Stelle, höchstens 1 px Streuung.
  //     Hüllen ohne eigene Fläche (ul, li, form) zählen nicht; ihre Kinder schon.
  const KANTE = `(() => {
    // UL und FORM sind Hüllen; ein LI nur, wenn es weder Rand noch Innenabstand noch Fläche hat (sonst ist es die Karte)
    const dient = (e) => {
      if (e.tagName === 'UL' || e.tagName === 'FORM') return true;
      if (e.tagName !== 'LI') return false;
      if (e.querySelector(':scope > .buchstabe')) return false;   // Zeile einer Liste mit Marke (Möglichkeiten): sie beginnt am Rand, der Text steht hinter der Marke
      const c = getComputedStyle(e);
      return parseFloat(c.paddingLeft) === 0 && parseFloat(c.borderLeftWidth) === 0 && c.backgroundColor === 'rgba(0, 0, 0, 0)';
    };
    const sicht = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    const liste = [];
    const geh = (e) => {
      if (!sicht(e)) return;
      if (dient(e)) { for (const c of e.children) geh(c); return; }
      liste.push([e.tagName.toLowerCase() + (e.classList[0] ? '.' + e.classList[0] : ''), Math.round(e.getBoundingClientRect().left * 10) / 10]);
    };
    // Der Titel der oberen Leiste gehört dazu, solange kein Zurück-Pfeil davor steht (dann beginnt er hinter dem Pfeil)
    const h1 = document.getElementById('titel');
    if (sicht(h1) && document.getElementById('zurueck').hidden) liste.push(['kopf-titel', Math.round(h1.getBoundingClientRect().left * 10) / 10]);
    for (const c of document.querySelector('main').children) geh(c);
    const x = liste.map((l) => l[1]);
    return { n: liste.length, min: Math.min(...x), max: Math.max(...x), ab: liste.filter((l) => l[1] !== Math.min(...x)).slice(0, 4).map((l) => l.join('@')) };
  })()`;
  const KANTE_ANSICHTEN = ['#wartet', '#alle', '#abnahmen', '#erfassen', '#mehr', '#eingang', '#ideen', '#suche', '#anmelden', `#eintrag/${ID}`, '#eintrag/m7q2ke', '#eintrag/q7w2de',
    '#eintrag/x9k3ft', `#eintrag/${ABNAHME}`, `#eintrag/${EINGANG}`, '#eintrag/b3cyxm', `#eintrag/${ABNAHME}/schritt/3`, '#eintrag/p4m7bt/ergebnis', '#eintrag/zzzzzz'];
  const kanten = [];
  p = await seite(t('#wartet'));
  for (const a of KANTE_ANSICHTEN) {
    await p.navigiere(a);
    const k = await p.werte(KANTE);
    if (!k || k.n === 0 || k.max - k.min > 1) kanten.push(`${a}: ${k ? `${k.min}..${k.max} px (${k.ab.join(', ')})` : 'kein Inhalt'}`);
  }
  melde(kanten.length === 0, `eine linke Kante in allen ${KANTE_ANSICHTEN.length} Ansichten bei 360 px Breite, Streuung höchstens 1 px (GAN-3)`, kanten.join('; '));

  // 6d2. Blätter bei Text 200 %: Feld und Knöpfe überlagern sich nie, das Blatt scrollt bis zum letzten Knopf, Felder bleiben
  //      mindestens 48 px hoch (UPL-4, UPL-5, UAN-4)
  const BLATT = `(async () => {
    const b = document.getElementById('blatt'); const inh = b.querySelector('.blatt-inhalt'); const kn = document.getElementById('blatt-knoepfe');
    const r = (e) => e.getBoundingClientRect(); const fehler = [];
    if (!b.open) return ['Blatt nicht offen'];
    const kr = r(kn); const ir = r(inh); const br = r(b);
    if (ir.bottom > kr.top + 0.5) fehler.push('Inhalt reicht ' + Math.round(ir.bottom - kr.top) + ' px unter die Knöpfe');
    if (br.top < -0.5 || br.bottom > innerHeight + 0.5) fehler.push('Blatt ragt aus dem Fenster');
    for (const f of inh.querySelectorAll('input:not([type=radio]):not([type=checkbox]):not([type=file]), select, textarea')) if (r(f).height < 47.5) fehler.push(f.name + ' nur ' + Math.round(r(f).height) + ' px hoch');
    const knoepfe = [...kn.querySelectorAll('button')].map(r);
    for (let i = 0; i < knoepfe.length; i++) for (let j = i + 1; j < knoepfe.length; j++) {
      const a = knoepfe[i]; const c = knoepfe[j];
      if (a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5) fehler.push('Knöpfe überlagern sich');
    }
    // Das Blatt scrollt als Ganzes: am Ende ist der letzte Knopf ganz zu sehen
    b.scrollTop = b.scrollHeight;
    await new Promise((x) => setTimeout(x, 100));
    const letzter = knoepfe.length ? [...kn.querySelectorAll('button')].map(r).at(-1) : null;
    if (letzter && letzter.bottom > r(b).bottom + 1) fehler.push('der letzte Knopf ist nicht erreichbar');
    return fehler;
  })()`;
  const BLAETTER = [[`#eintrag/${ID}/antworten`, 'Antwortblatt'], [`#eintrag/${EINGANG}/einsortieren`, 'Einsortieren'], [`#eintrag/${ABNAHME}/schritt/3/fail`, 'Satz zu FAIL'], ['#mehr/geraet', 'Gerätename']];
  const ueberlagert = [];
  for (const [a, name] of BLAETTER) {
    p = await seite(t(a));
    await p.warte('document.getElementById("blatt").open');
    await p.werte(`document.documentElement.style.setProperty('font-size', '200%', 'important')`); await p.ruhig(3000);
    const f = await p.werte(BLATT);
    if (!f || f.length) ueberlagert.push(`${name}: ${f ? f.join(', ') : 'keine Messung'}`);
  }
  melde(ueberlagert.length === 0, `kein Blatt überlagert Felder und Knöpfe bei Text 200 % (${BLAETTER.length} Blätter)`, ueberlagert.join('; '));

  // 6e. Entwürfe überstehen Zurück, Neuladen und den Wechsel der Ansicht (UEI-6); ein geleertes Feld löscht den Entwurf.
  p = await seite(t('#erfassen'));
  await p.synced();
  const entwurf = (key) => p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const d = await db.lies('entwuerfe', ${JSON.stringify(key)}); db.schliesse(); return d; })()`);
  await p.schreibe('[name=titel]', 'Wegetest: Eintrag in Arbeit');
  const roh1 = await bis(() => entwurf('erfassen'), (d) => d?.titel === 'Wegetest: Eintrag in Arbeit');
  melde(roh1?.titel === 'Wegetest: Eintrag in Arbeit', 'Erfassen sichert den Titel beim Tippen als Entwurf auf dem Gerät', JSON.stringify(roh1));
  await p.tippe('#leiste a[href="#mehr"]'); await p.tippe('#leiste a[href="#erfassen"]');
  melde(await p.werte('document.querySelector("[name=titel]")?.value') === 'Wegetest: Eintrag in Arbeit', 'der Entwurf steht nach dem Wechsel in einen anderen Bereich und zurück wieder im Feld', await p.stand());
  await p.neuLaden();
  melde(await p.werte('document.querySelector("[name=titel]")?.value') === 'Wegetest: Eintrag in Arbeit', 'der Entwurf steht nach Neuladen wieder im Feld', await p.stand());
  melde(await p.werte('document.querySelector("#aktion button[data-handlung=anlegen]")?.disabled') === false
    && !/nicht eingerichtet/.test(await p.werte('document.getElementById("aktion").innerText')), 'Eintrag anlegen ist bedienbar, die Schreibschicht ist angeschlossen', await p.werte('document.getElementById("aktion").innerText'));
  await p.werte('(() => { const i = document.querySelector("[name=titel]"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
  const roh2 = await bis(() => entwurf('erfassen'), (d) => d == null);
  melde(roh2 == null, 'ein geleertes Formular löscht den Entwurf', JSON.stringify(roh2));
  p = await seite(t(`#eintrag/${ID}/antworten`));
  await p.synced();
  await p.schreibe('#blatt textarea', 'Mein Entwurf einer Antwort');
  await p.neuLaden();
  melde(await p.werte('document.querySelector("#blatt textarea")?.value') === 'Mein Entwurf einer Antwort', 'der Text im Antwortblatt steht nach Neuladen wieder da', await p.stand());
  await p.werte('document.getElementById("blatt").close()');
  const roh3 = await bis(() => entwurf(`antwort/${ID}`), (d) => d?.text === 'Mein Entwurf einer Antwort');
  melde(roh3?.text === 'Mein Entwurf einer Antwort', 'der Entwurf bleibt auch nach dem Schließen des Blatts auf dem Gerät', JSON.stringify(roh3));
  await p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); await db.entferne('entwuerfe', 'antwort/${ID}'); db.schliesse(); })()`);
  p = await seite(t(`#eintrag/${ABNAHME}/schritt/4/fail`));
  await p.synced();
  await p.schreibe('#blatt textarea', 'Die Ausgabe bricht in der Pipe um.');
  await p.tippe('#blatt-knoepfe .gefuellt');
  const urteil = await bis(() => entwurf(`urteil/${ABNAHME}`), (d) => d?.schritte?.[4]?.wort === 'FAIL');
  melde(urteil?.schritte?.[4]?.wort === 'FAIL' && urteil.schritte[4].satz === 'Die Ausgabe bricht in der Pipe um.' && /schritt\/5$/.test(await p.hash()),
    'Speichern im Satzblatt legt das Urteil als Entwurf ab und geht zum nächsten Schritt', `${await p.stand()}, ${JSON.stringify(urteil?.schritte?.[4])}`);
  await p.neuLaden();
  p = await seite(t(`#eintrag/${ABNAHME}/ergebnis`));
  await p.synced();
  melde(/Die Ausgabe bricht in der Pipe um\./.test(await p.werte('document.getElementById("inhalt").innerText')), 'das Ergebnis zeigt nach Neuladen das gesicherte Urteil mit seinem Satz', await p.stand());
  await p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); await db.entferne('entwuerfe', 'urteil/${ABNAHME}'); db.schliesse(); })()`);

  // Bearbeiten: ein Abgleich zeichnet das offene Blatt neu; offene Abschnitte bleiben offen, geschlossene zu
  p = await seite(t('#eintrag/x9k3ft/bearbeiten'));
  await p.ruhig();
  const abschnitte = () => p.werte(`[...document.querySelectorAll('#blatt-koerper details')].map((d) => d.querySelector('summary').textContent + (d.open ? ' offen' : ' zu')).join(', ')`);
  const zeichneNeu = async () => {
    await p.werte('document.querySelector("#blatt-koerper details").__alt = true; dispatchEvent(new Event("online"))');
    const neu = await p.warte('document.querySelector("#blatt-koerper details")?.__alt === undefined', 8000);
    await p.ruhig();
    return neu;
  };
  const erster = '#blatt-koerper details:first-of-type summary';
  await p.tippe(erster);
  melde(await zeichneNeu() && /^[^,]+ offen(, [^,]+ zu)+$/.test(await abschnitte()), 'Bearbeiten: nach dem Neuzeichnen ist der geöffnete Abschnitt noch offen, die anderen zu', await abschnitte());
  await p.tippe(erster);
  melde(await zeichneNeu() && !(await abschnitte()).includes(' offen'), 'Bearbeiten: ein wieder geschlossener Abschnitt bleibt beim Neuzeichnen zu', await abschnitte());
  await p.tippe(erster);
  await p.navigiere('#eintrag/x9k3ft');
  await p.navigiere('#eintrag/x9k3ft/bearbeiten');
  melde((await abschnitte()).includes(' zu') && !(await abschnitte()).includes(' offen'), 'Bearbeiten: neu geöffnet sind alle Abschnitte zu', await abschnitte());

  // Unsaved input survives the redraw, focused or not (priority, urgent, address, sentence, addendum); nothing is sent
  const fields = () => p.werte(`(() => { const box = document.getElementById('blatt-koerper'); const f = (s) => box.querySelector(s);
    const button = (text) => [...document.querySelectorAll('#blatt button')].find((b) => b.textContent === text)?.disabled;
    return JSON.stringify({ rank: f('[name=rang]:checked')?.value, urgent: f('[name=dringend]').checked, to: f('[name=an]:checked')?.value ?? null,
      sentence: f('[name=satz]').value, addendum: f('[name=nachtrag]').value, saveLocked: button('Speichern'), sendLocked: button('Nachtrag senden') }); })()`);
  const untouched = await fields();
  await p.werte(`(() => { const box = document.getElementById('blatt-koerper');
    box.querySelector('[name=rang]:not(:checked)').click(); box.querySelector('[name=dringend]').click(); box.querySelector('[name=an]:not(:checked)').click();
    for (const [name, text] of [['satz', 'Satz im Entwurf'], ['nachtrag', 'Nachtrag im Entwurf']]) { const t = box.querySelector('[name=' + name + ']'); t.value = text; t.dispatchEvent(new Event('input')); }
    document.activeElement.blur(); })()`);
  const typed = await fields();
  melde(typed !== untouched && JSON.parse(typed).saveLocked === false && JSON.parse(typed).sendLocked === false, 'Bearbeiten: Eingaben schalten Speichern und Nachtrag senden frei', typed);
  melde(await zeichneNeu() && await fields() === typed, 'Bearbeiten: ungespeicherte Eingaben überstehen das Neuzeichnen', `${typed} / ${await fields()}`);
  melde(await zeichneNeu() && await fields() === typed, 'Bearbeiten: ungespeicherte Eingaben überstehen auch das zweite Neuzeichnen', `${typed} / ${await fields()}`);
  await p.navigiere('#eintrag/x9k3ft');
  await p.navigiere('#eintrag/x9k3ft/bearbeiten');
  melde(await fields() === untouched, 'Bearbeiten: neu geöffnet zeigt das Blatt wieder den Stand des Eintrags', `${untouched} / ${await fields()}`);

  // Priority queued, address refused: the redraw that queueing causes keeps the refusal, and Speichern does not queue again
  const queued = () => p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const n = await db.zaehle('schlange'); db.schliesse(); return n; })()`);
  const save = () => p.werte(`[...document.querySelectorAll('#blatt button')].find((b) => b.textContent === 'Speichern').click()`);
  await p.werte(`(() => { const box = document.getElementById('blatt-koerper');
    box.querySelector('[name=rang]:not(:checked)').click(); box.querySelector('[name=an]:not(:checked)').click();
    box.querySelector('[name=satz]').value = ['jemand', 'beispiel.de'].join('@'); box.querySelector('details').__alt = true; })()`);
  const before = await queued();
  await save();
  const redrawn = await p.warte('document.querySelector("#blatt-koerper details")?.__alt === undefined', 8000);
  await p.ruhig();
  const refusal = () => p.werte(`document.getElementById('blatt-koerper').innerText.includes('Persönliche Angaben gefunden')`);
  melde(redrawn && await refusal(), 'Bearbeiten: die Ablehnung der Adresse ist nach dem Neuzeichnen noch zu sehen');
  await save();
  await p.ruhig();
  melde(await queued() === before + 1, 'Bearbeiten: ein zweiter Tipp auf Speichern reiht die Priorität nicht noch einmal ein', `${before} → ${await queued()}`);
  await p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); for (const k of await db.schluessel('schlange')) await db.entferne('schlange', k); db.schliesse(); })()`);

  // 6f. Teil E, Schreiben: ein Mock-GitHub nimmt die Commits an (Kopf, Blob, Baum, Commit, Zweig). Die Wege laufen in Echtzeit:
  //     zehn Sekunden Rückgängig, mindestens eine Sekunde zwischen schreibenden Anfragen. Es geht nichts nach GitHub.
  const geheim = ERFUNDENES_TOKEN;
  let netzAn = true; let ausfallE = null;
  const qs = mockQuelle({ dateien: new Map(SZENARIEN.normal.daten), repo: REPO, token: TOKEN, serverzeit: () => Date.now(), amNetz: () => netzAn, vorher: (a) => ausfallE?.(a) });
  abgefangen = fange(qs);
  melde(await vorbereiten(), 'Teil E: der Start mit dem schreibenden Mock-Repo gleicht ab', 'keine Karten nach 15 s');
  const db = (f) => `(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); try { return await (${f})(db); } finally { db.schliesse(); } })()`;
  const schlangeJetzt = (pp) => pp.werte(db('(db) => db.alle("schlange")'));
  const eigeneCommits = () => qs.commits.filter((c) => !c.fremd);
  const schreibend = () => qs.protokoll.filter((a) => ['blobNeu', 'baumNeu', 'commitNeu', 'refNeu'].includes(a.art)).length;
  const hinweis = (pp) => pp.werte('document.getElementById("hinweis").hidden ? null : document.getElementById("hinweis-text").textContent');
  const waehle = (pp, sel, wert) => pp.werte(`(() => { const s = document.querySelector(${JSON.stringify(sel)}); s.value = ${JSON.stringify(wert)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);

  // Antwort: ein Tipp, Hinweis mit Rückgängig, Rückgängig nimmt zurück, nichts geht raus
  p = await seite(t(`#eintrag/${ID}/antworten`));
  await p.synced();
  await p.warte('document.getElementById("blatt").open');
  // Der Accessibility-Baum sagt den Bedienhilfen, was gewählt ist: vorher keine Zeile, danach genau die getippte; die Gruppe hat einen Namen
  const radios = async () => (await p.baum(['radio', 'radiogroup'])).map((n) => `${n.rolle}:${n.name}:${n.checked ?? '-'}`);
  const oben = () => p.werte('document.querySelector("#blatt [data-wahl=A]").getBoundingClientRect().top');
  const baumVor = await radios(); const hoeheVor = await oben();
  melde(baumVor.length === 3 && baumVor[0] === 'radiogroup:Möglichkeiten:-' && baumVor.slice(1).every((x) => x.endsWith(':false')),
    'Accessibility-Baum vor der Wahl: eine Radiogruppe „Möglichkeiten“, alle Radios „false“', baumVor.join(' | '));
  await p.tippe('#blatt [data-wahl="A"]');
  const baumNach = await radios();
  melde(baumNach.length === 3 && baumNach[1].startsWith('radio:A ') && baumNach[1].endsWith(':true') && baumNach[2].endsWith(':false'),
    'Accessibility-Baum nach der Wahl: nur das getippte Radio meldet „true“, das andere „false“', baumNach.join(' | '));
  melde(await oben() === hoeheVor, 'nach der Wahl rutscht das Blatt nicht (der Satz behält seinen Platz)', `${hoeheVor} -> ${await oben()}`);
  melde(await p.werte('document.querySelector("#blatt [data-wahl=A]").getAttribute("aria-checked") === "true" && document.getElementById("blatt").open'),
    'ein Tipp auf eine Möglichkeit wählt nur diese, das Blatt bleibt offen', await p.stand());
  await p.werte('document.querySelector("#blatt [data-wahl=A]").focus()');
  await p.taste('ArrowDown', 'ArrowDown', 40);
  melde(await p.werte('document.activeElement?.getAttribute("data-wahl") === "B" && document.querySelector("#blatt [data-wahl=B]").getAttribute("aria-checked") === "true" && document.querySelector("#blatt [data-wahl=A]").getAttribute("aria-checked") === "false"'),
    'Pfeil nach unten wählt die nächste Möglichkeit und setzt den Fokus dorthin', await p.werte('document.activeElement?.outerHTML?.slice(0, 80)'));
  await p.tippe('#blatt [data-wahl="A"]');
  await p.tippe('#blatt-knoepfe .gefuellt');
  melde(await p.warte('!document.getElementById("blatt").open') && await p.hash() === `#eintrag/${ID}`
    && /^Antwort „A“ gespeichert$/.test(await hinweis(p) ?? '') && await p.werte('!document.getElementById("hinweis-knopf").hidden && document.getElementById("hinweis-knopf").textContent') === 'Rückgängig',
  'Senden mit gewählter Möglichkeit schließt das Blatt und zeigt „Antwort „A“ gespeichert“ mit Rückgängig', `${await p.stand()}, Hinweis ${await hinweis(p)}`);
  melde(await p.warte('/noch nicht gesendet/.test(document.querySelector("main .kopfkarte").innerText)', 3000), 'der Eintrag sagt in Worten „noch nicht gesendet“', await p.werte('document.querySelector("main .kopfkarte")?.innerText'));
  const zahlVor = schreibend();
  await p.tippe('#hinweis-knopf');
  await p.warte('/Zurückgenommen/.test(document.getElementById("hinweis-text")?.textContent ?? "")');
  melde((await schlangeJetzt(p)).length === 0 && /Zurückgenommen/.test(await hinweis(p) ?? '') && schreibend() === zahlVor,
    'Rückgängig nimmt die Antwort aus der Schlange, der Hinweis sagt es, und es geht keine schreibende Anfrage raus', `${JSON.stringify(await schlangeJetzt(p))}, ${await hinweis(p)}`);
  await pause(11000);
  melde(schreibend() === zahlVor && eigeneCommits().length === 0, 'auch nach Ablauf der zehn Sekunden bleibt das Zurückgenommene zurückgenommen', `${schreibend() - zahlVor} Anfragen, ${eigeneCommits().length} Commits`);

  // Senden: Antwort, Einsortieren und neuer Eintrag in einer Sitzung; je ein Commit, mindestens eine Sekunde Abstand
  p = await seite(t(`#eintrag/${ID}/antworten`));
  await p.synced();
  await p.warte('document.getElementById("blatt").open');
  await p.tippe('#blatt [data-wahl="A"]');
  await p.tippe('#blatt-knoepfe .gefuellt');
  await p.warte('!document.getElementById("blatt").open');
  p = await seite(t(`#eintrag/${EINGANG}/einsortieren`));
  await p.synced();
  await p.warte('document.getElementById("blatt").open');
  melde(await p.werte('document.querySelector("#blatt-knoepfe .gefuellt").disabled') === true, 'Einsortieren: Senden bleibt gesperrt, bis ein Ziel gewählt ist', 'Senden frei');
  await waehle(p, '#blatt select[name=ziel]', 'alpha'); await pause(200);
  await p.schreibe('#blatt textarea', 'Zu den Hinweisen.');
  await p.tippe('#blatt-knoepfe .gefuellt');
  melde(await p.warte('!document.getElementById("blatt").open') && /^Eintrag k7m-2qa an alpha einsortiert\.$/.test(await hinweis(p) ?? ''), 'Einsortieren schließt das Blatt und zeigt den Hinweis „an alpha einsortiert“', `${await p.stand()}, ${await hinweis(p)}`);
  await p.navigiere('#eingang');
  melde(await p.werte('[...document.querySelectorAll("main .karte")].some((k) => /k7m-2qa/.test(k.innerText) && /Einsortieren an alpha noch nicht gesendet/.test(k.innerText))'),
    'die Karte bleibt im Eingang und sagt „Einsortieren an alpha noch nicht gesendet“, bis die Sendung angekommen ist', await p.werte('document.querySelector("main").innerText'));
  // Hinweis und Ohne Text senden stehen über der klebenden unteren Leiste, auch auf kleiner Anzeige und wenn die Tastatur sie verkleinert
  const aboveBar = () => p.werte(`(() => { const h = document.querySelector('#erfassen-formular .fehlertext')?.getBoundingClientRect(); const b = document.querySelector('[data-handlung=anlegen-ohne-text]')?.getBoundingClientRect();
    const bar = document.querySelector('.boden').getBoundingClientRect().top; return { ok: Boolean(h && b) && h.top >= 0 && b.bottom <= bar + 1, hint: h && Math.round(h.top), button: b && Math.round(b.bottom), bar: Math.round(bar) }; })()`);
  for (const [width, height, keyboard] of [[360, 800, 450], [448, 560, 400]]) {
    p = await seite(t('#erfassen'), width, height);
    await p.synced();
    await p.schreibe('[name=titel]', 'Wegetest: Hinweis sichtbar');
    await p.tippe('#aktion button[data-handlung=anlegen]');
    await p.warte('!!document.querySelector("[data-handlung=anlegen-ohne-text]")', 3000);
    await pause(300);
    const before = await aboveBar();
    melde(before?.ok, `Hinweis und Ohne Text senden stehen bei ${width} × ${height} über der unteren Leiste`, JSON.stringify(before));
    await p.groesse(width, keyboard);
    await pause(300);
    const after = await aboveBar();
    melde(after?.ok, `sie bleiben über der Leiste, wenn die Höhe auf ${keyboard} schrumpft (Tastatur)`, JSON.stringify(after));
    await p.werte(db('(db) => db.entferne("entwuerfe", "erfassen")'));
  }
  p = await seite(t('#erfassen'));
  await p.synced();
  await p.schreibe('[name=titel]', 'Wegetest: neuer Auftrag');
  // Ohne Text: erst der Hinweis, dann Ohne Text senden
  await p.tippe('#aktion button[data-handlung=anlegen]');
  melde(await p.warte('/Schreib einen Text oder sende ohne Text\\./.test(document.querySelector("#erfassen-formular .fehlertext")?.textContent)', 3000)
    && (await p.werte(db('async (db) => (await db.alle("schlange")).filter((s) => s.art === "anlegen").length'))) === 0,
  'Anlegen ohne Text zeigt den Hinweis, nichts kommt in die Schlange', await p.werte('document.querySelector("#erfassen-formular").innerText'));
  await p.tippe('[data-handlung=anlegen-ohne-text]');
  melde(await p.warte('/^Eintrag [a-z0-9]{3}-[a-z0-9]{3} gespeichert$/.test(document.getElementById("hinweis").hidden ? "" : document.getElementById("hinweis-text").textContent)', 3000) && await p.warte('document.querySelector("[name=titel]")?.value === ""', 3000)
    && await p.werte(db('(db) => db.lies("entwuerfe", "erfassen")')) == null, 'Eintrag anlegen zeigt den Hinweis, leert das Formular und löscht den Entwurf', `${await hinweis(p)}, Titel „${await p.werte('document.querySelector("[name=titel]")?.value')}“`);
  melde(await p.werte(db('async (db) => (await db.alle("schlange")).map((s) => s.zustand).join()')) !== '', 'die Sendung liegt in der Schlange', 'Schlange leer');
  melde(await p.werte(db('async (db) => (await db.alle("schlange")).some((s) => s.dateien?.some((d) => d.inhalt.includes("\\n- Labels: needs-text\\n")))')),
    'Ohne Text senden setzt das Etikett needs-text', await p.werte(db('async (db) => JSON.stringify((await db.alle("schlange")).map((s) => s.dateien))')));
  // Entwurf verwerfen: der Knopf steht nur mit Inhalt da, leert Titel und Entwurf, der Hinweis nimmt es mit Rückgängig zurück
  const verwerfenSichtbar = () => p.werte('(() => { const b = document.querySelector("#aktion [data-handlung=entwurf-verwerfen]"); return Boolean(b && b.offsetParent !== null); })()');
  const titelWert = () => p.werte('document.querySelector("[name=titel]")?.value');
  melde(!(await verwerfenSichtbar()), 'Erfassen ohne Entwurf zeigt keinen Knopf „Entwurf verwerfen“', 'Knopf sichtbar');
  await p.synced();
  await p.schreibe('[name=titel]', 'Wegetest: Entwurf verwerfen');
  melde(await p.warte('document.querySelector("#aktion [data-handlung=entwurf-verwerfen]")?.offsetParent !== null', 2000), 'sobald im Entwurf etwas steht, erscheint „Entwurf verwerfen“ neben Anlegen', 'Knopf fehlt');
  await p.tippe('#aktion [data-handlung=entwurf-verwerfen]');
  melde(await p.warte('document.querySelector("[name=titel]")?.value === ""', 3000) && await p.werte(db('(db) => db.lies("entwuerfe", "erfassen")')) == null && !(await verwerfenSichtbar()),
    'Entwurf verwerfen leert das Formular und löscht den Entwurf', `Titel „${await titelWert()}“`);
  melde(/Entwurf verworfen/.test(await hinweis(p) ?? '') && await p.werte('document.getElementById("hinweis-knopf").offsetParent !== null'), 'der Hinweis „Entwurf verworfen“ bietet Rückgängig an', await hinweis(p));
  await p.tippe('#hinweis-knopf');
  melde(await p.warte('document.querySelector("[name=titel]")?.value === "Wegetest: Entwurf verwerfen"', 3000) && await verwerfenSichtbar() && await p.werte(db('(db) => db.lies("entwuerfe", "erfassen")')) != null,
    'Rückgängig holt den Entwurf zurück', `Titel „${await titelWert()}“, ${await hinweis(p)}`);
  await p.werte(db('(db) => db.entferne("entwuerfe", "erfassen")'));

  // Alle drei Sendungen sind in der Schlange; die Seite bleibt offen, bis sie angekommen sind
  const angekommen = async () => p.warte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const n = await db.zaehle('schlange'); db.schliesse(); return n === 0; })()`, 70000);
  const raus = await angekommen();
  melde(raus && eigeneCommits().length === 3, 'nach den zehn Sekunden gehen alle drei Sendungen raus, je ein Commit, und die Schlange ist leer', `${eigeneCommits().length} Commits, Schlange ${JSON.stringify((await schlangeJetzt(p)).map((s) => s.zustand))}`);
  const msgs = eigeneCommits().map((c) => c.message);
  melde(msgs.some((m) => m === `post: answer ${ID}: A`) || msgs.some((m) => m.startsWith(`post: answer ${ID}`)), 'der Commit der Antwort trägt die Nachricht des Postwerkzeugs', msgs.join(' | '));
  melde(msgs.some((m) => m.startsWith(`post: route ${EINGANG}`)) && msgs.some((m) => /^post: new [a-z][a-z0-9]{5}: Wegetest: neuer Auftrag$/.test(m)), 'Einsortieren und neuer Eintrag tragen die Nachrichten des Postwerkzeugs', msgs.join(' | '));
  const neuePfade = [...qs.dateien.keys()].filter((x) => !SZENARIEN.normal.daten.has(x));
  melde(neuePfade.length >= 4 && neuePfade.every((x) => x.startsWith('entries/')), 'die Dateien liegen unter entries/, nirgends sonst', neuePfade.join(', '));
  melde(qs.protokoll.filter((a) => a.methode === 'PATCH' || a.url.includes('/git/refs/')).every((a) => !String(a.body ?? '').includes('"force":true')), 'der Zweig wird nie mit force verschoben', 'force gefunden');
  await p.navigiere('#eingang');
  melde(!(await p.werte('[...document.querySelectorAll("main .karte")].some((k) => /k7m-2qa/.test(k.innerText))')), 'nach dem Abgleich ist der Eintrag aus dem Eingang verschwunden', await p.werte('document.querySelector("main").innerText'));

  // Abnahme: alle Urteile liegen als Entwurf da; Antwort senden bringt Nachtrag, Status und Folgeauftrag in einem Commit
  await p.werte(db('(db) => db.schreibe("entwuerfe", ' + JSON.stringify(entwuerfe()[0]) + ')'));
  const vorAbnahme = eigeneCommits().length;
  p = await seite(t(`#eintrag/${ABNAHME}/ergebnis`));
  await p.synced();
  await p.warte('document.querySelector("#aktion [data-handlung=abnahme]")');
  await p.tippe('#aktion [data-handlung=abnahme]');
  melde(await p.warte('location.hash === "#wartet"') && /^Antwort zur Abnahme 8k3-m1x gespeichert$/.test(await hinweis(p) ?? '')
    && await p.werte(db('async (db) => (await db.lies("entwuerfe", "urteil/' + ABNAHME + '")) == null')), 'Antwort senden geht zu Wartet, zeigt den Hinweis und räumt den Entwurf der Urteile auf', `${await p.stand()}, ${await hinweis(p)}`);
  melde(await p.warte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const n = await db.zaehle('schlange'); db.schliesse(); return n === 0; })()`, 40000)
    && eigeneCommits().length === vorAbnahme + 1 && new RegExp(`^post: answer ${ABNAHME}: FAIL, new [a-z0-9]{6}$`).test(eigeneCommits().at(-1).message),
  'die Abnahme mit FAIL geht in einem Commit raus: Antwort und Folgeauftrag', `${eigeneCommits().length - vorAbnahme} Commits, ${eigeneCommits().at(-1)?.message}`);

  // Prüfung vor dem Senden: ein Geheimnis kommt nie in die Schlange, das Band steht im Blickfeld
  p = await seite(t('#erfassen'));
  await p.synced();
  await p.schreibe('[name=titel]', 'Zugang prüfen');
  await p.schreibe('[name=text]', `Das Token ist ${geheim}.`);
  const vorPruefung = schreibend();
  await p.tippe('#aktion button[data-handlung=anlegen]');
  melde(await p.warte('document.querySelector(".ablehnung .band strong")?.textContent === "Geheimnis gefunden"', 3000)
    && !(await p.werte('document.getElementById("hinweis-knopf").offsetParent !== null')) && (await schlangeJetzt(p)).length === 0 && schreibend() === vorPruefung,
  'ein Geheimnis im Text zeigt „Geheimnis gefunden“, nichts kommt in die Schlange und nichts geht raus', `${await p.werte('document.querySelector(".ablehnung")?.innerText')}`);
  melde(await p.werte(`(() => { const r = document.querySelector('.ablehnung .band').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`), 'das Band steht im Blickfeld, ohne dass du suchen musst', 'Band außerhalb');
  melde(!(await p.werte(`document.body.innerText.includes(${JSON.stringify(geheim)}) && document.querySelector('.ablehnung').innerText.includes(${JSON.stringify(geheim)})`)), 'das Band nennt Ort und Art, nie den Wert', await p.werte('document.querySelector(".ablehnung")?.innerText'));
  await p.werte(db('(db) => db.entferne("entwuerfe", "erfassen")'));

  // Ohne Netz: die Antwort bleibt in der Schlange und sagt „wartet auf Netz“; mit Netz geht sie von allein raus
  const vorOffline = eigeneCommits().length;
  p = await seite(t('#eintrag/m7q2ke/antworten'));
  await p.synced();
  await p.warte('document.getElementById("blatt").open');
  netzAn = false; await p.netz(false);
  await p.schreibe('#blatt textarea', 'Danke, ich kümmere mich darum.');
  await p.tippe('#blatt-knoepfe .gefuellt');
  const gesendetUm = Date.now();
  melde(await p.warte('!document.getElementById("blatt").open') && /gespeichert/.test(await hinweis(p) ?? ''), 'ohne Netz speichert die Antwort und zeigt den Hinweis', `${await p.stand()}, ${await hinweis(p)}`);
  // Der Satz kommt, sobald die Frist von Rückgängig um ist und das Senden am Netz scheitert: ohne Neuöffnen und ohne zweiten
  // Versuch. Obergrenze ist darum der früheste zweite Versuch (Frist plus Wartezeit), nicht eine knappe Spanne, die unter Last reißt.
  const wartetSatz = await p.warte('/wartet auf Netz und geht raus/.test(document.getElementById("hinweis-text")?.textContent ?? "")', 14000);
  const nachSatz = Date.now() - gesendetUm;
  melde(wartetSatz && nachSatz < RUECKGAENGIG_MS + NETZ_WIEDER_MS, `ohne Netz sagt der Hinweis gleich nach dem Ende von Rückgängig, dass die Sendung wartet (nach ${Math.round(nachSatz / 100) / 10} s, ohne Neuöffnen)`, await hinweis(p));
  const wartetKarte = await p.warte('/noch nicht gesendet, wartet auf Netz/.test(document.querySelector("main .kopfkarte")?.innerText ?? "")', 1000);
  const nachKarte = Date.now() - gesendetUm;
  melde(wartetKarte && nachKarte < RUECKGAENGIG_MS + NETZ_WIEDER_MS && await p.werte('/geht raus, sobald du online bist/.test(document.querySelector("main .band")?.innerText ?? "")'),
    `ohne Netz zeigen Kopfkarte und Band des Eintrags dasselbe (nach ${Math.round(nachKarte / 100) / 10} s, ohne Neuöffnen)`, await p.werte('document.querySelector("main .kopfkarte")?.innerText'));
  melde(eigeneCommits().length === vorOffline, 'ohne Netz geht nichts raus', `${eigeneCommits().length - vorOffline} Commits`);
  // Das Band oben in Wartet nennt die wartende Sendung, die Seite „Noch nicht gesendet“ zeigt sie mit Verwerfen
  await p.werte(`location.hash = '#wartet'`);
  melde(await p.warte('/noch nicht gesendet/.test(document.querySelector("main .band")?.innerText ?? "")', 30000), 'ohne Netz nennt ein Band oben in Wartet die wartende Sendung', await p.werte('document.querySelector("main")?.innerText.slice(0, 200)'));
  await p.tippe('main .band a[href="#schlange"]');
  melde(await p.hash() === '#schlange' && await p.werte('document.getElementById("titel").textContent') === 'Noch nicht gesendet'
    && await p.werte('document.querySelectorAll("main .sendung").length') === 1 && await p.werte('!!document.querySelector("main .sendung [data-handlung=verwerfen]")'),
    'Anzeigen öffnet die Seite mit einer Zeile und dem Knopf Verwerfen', `${await p.hash()}, ${await p.werte('document.querySelector("main")?.innerText.slice(0, 200)')}`);
  await p.zurueck();
  netzAn = true; await p.netz(true);
  melde(await p.warte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const n = await db.zaehle('schlange'); db.schliesse(); return n === 0; })()`, 50000)
    && eigeneCommits().length === vorOffline + 1, 'mit Netz geht die Antwort von allein raus und die Schlange leert sich', `${eigeneCommits().length - vorOffline} Commits, ${JSON.stringify((await schlangeJetzt(p)).map((s) => s.zustand))}`);

  // Token abgelehnt: die Eingabe bleibt in der Schlange, der Eintrag zeigt das Band mit dem Weg zum neuen Token
  p = await seite(t('#eintrag/x9k3ft'));
  await p.synced();
  ausfallE = () => new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401, headers: { 'content-type': 'application/json' } });
  await p.tippe('#aktion [data-handlung=erledigt]');
  melde(await p.warte('/Token abgelaufen oder widerrufen/.test(document.querySelector("main .band")?.innerText ?? "")', 40000)
    && (await schlangeJetzt(p)).length === 1 && (await schlangeJetzt(p))[0].zustand === 'token',
  'ein abgelehntes Token lässt die Eingabe in der Schlange und zeigt das Band „Token abgelaufen oder widerrufen“', `${JSON.stringify((await schlangeJetzt(p)).map((s) => s.zustand))}, ${await p.werte('document.querySelector("main")?.innerText.slice(0, 300)')}`);
  ausfallE = null;
  abgefangen = fange(standardQuelle());
  await vorbereiten();   // Anmeldung und Stand der Beispieldaten wiederherstellen, Schlange und Entwürfe leer

  // VPN im Flugmodus: navigator.onLine bleibt true, die Probe scheitert nach 3 s; die Sendung wartet, obwohl die Quelle antworten würde
  const qv = standardQuelle();
  abgefangen = fange(qv);
  const commitsV = () => qv.commits.filter((c) => !c.fremd).length;
  probeAus = true;
  p = await seite(t('#eintrag/x9k3ft'));
  await p.tippe('#aktion [data-handlung=erledigt]');
  const vpnUm = Date.now();
  melde(await p.werte('navigator.onLine') === true, 'der Browser meldet weiter online (wie unter einem VPN im Flugmodus)', 'onLine false');
  const wartetV = await bis(async () => (await schlangeJetzt(p))[0], (z) => z?.zustand === 'liegt' && z.warteArt === 'netz', 60000);
  // Upper bound as in the offline case: a probe that comes late would only show with the second attempt
  melde(wartetV?.warteArt === 'netz' && Date.now() - vpnUm < RUECKGAENGIG_MS + NETZ_WIEDER_MS && commitsV() === 0,
    `ohne antwortenden Ursprung wartet die Sendung auf Netz, obwohl onLine true ist (nach ${Math.round((Date.now() - vpnUm) / 100) / 10} s)`, `${commitsV()} Commits, ${JSON.stringify(wartetV)}`);
  probeAus = false;
  for (const a of haengende) a.destroy();
  haengende.clear();
  melde(await p.warte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const n = await db.zaehle('schlange'); db.schliesse(); return n === 0; })()`, 90000)
    && commitsV() === 1, 'antwortet der Ursprung wieder, geht die Sendung von allein raus', `${commitsV()} Commits`);
  abgefangen = fange(standardQuelle());
  await vorbereiten();

  // 7. IndexedDB und Abgleich: das Schema in Chromium, die Bitte um dauerhaften Speicher, dann ein Abgleich gegen ein
  //    nachgebautes Repo mit allen Zuständen aus Mehr. Das Token ist ein Testwert; Chromium beantwortet die Anfragen.
  p = await seite(t('#mehr'));
  const vertragFehler = await p.werte(`(async () => {
    const { oeffneDatenbank } = await import('/js/speicher.js');
    const { vertrag } = await import('/tests/hilfen/speichervertrag.mjs');
    const name = 'postfach-wege-' + Date.now();
    const db = await oeffneDatenbank(indexedDB, name);
    const f = await vertrag(db);
    db.schliesse();
    const neu = await oeffneDatenbank(indexedDB, name);
    if (await neu.zaehle('einstellungen') !== 1) f.push('das Schema und die Daten überstehen das Schließen nicht');
    neu.schliesse();
    indexedDB.deleteDatabase(name);
    return f;
  })()`);
  melde(Array.isArray(vertragFehler) && vertragFehler.length === 0, 'IndexedDB erfüllt den Vertrag der Schnittstelle und behält Schema und Daten nach dem Schließen', JSON.stringify(vertragFehler));
  const gesichert = await p.werte(`(async () => { const { oeffneDatenbank, einstellung } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const e = await einstellung(db, 'speicher'); db.schliesse(); return e; })()`);
  const speicherText = await p.werte('document.getElementById("speicher").textContent');
  melde([true, false, null].includes(gesichert?.dauerhaft) && typeof gesichert?.geprueft === 'number'
    && speicherText === { true: 'dauerhaft gewährt', false: 'vom Browser verwaltet', null: 'nicht geprüft' }[gesichert.dauerhaft],
  `die App bittet beim Start um dauerhaften Speicher, Mehr zeigt das Ergebnis (hier: „${speicherText}“)`, `${JSON.stringify(gesichert)}, Mehr: ${speicherText}`);
  melde(await p.werte(`/^heute um \\d\\d:\\d\\d, \\d+ Dateien$/.test(document.getElementById("abgleich").textContent)`)
    && await p.werte('document.querySelector("#abgleich-stand button")?.textContent') === 'Jetzt abgleichen', 'nach der Anmeldung steht der Stand des Abgleichs in Mehr und der Knopf Jetzt abgleichen da', await p.werte('document.getElementById("abgleich-stand").textContent'));
  melde(await p.werte('[...document.getElementById("takt").options].map((o) => o.textContent).join("|")') === 'jede Minute|alle 2 Minuten|alle 5 Minuten|alle 15 Minuten|nur mit dem Knopf'
    && await p.werte('document.getElementById("takt").selectedOptions[0].textContent') === 'alle 2 Minuten', 'der Takt im Vordergrund steht in Mehr und beginnt bei alle 2 Minuten', await p.werte('document.getElementById("takt").value'));
  await p.bild('mit-stand');
  await p.schliesse();

  // Ein Repo mit 150 Einträgen zu je zwei Dateien: 301 Dateien, also zwei GraphQL-Aufrufe (250 und 51)
  const daten = new Map([['projects.md', '# Projekte\n\n## demo\n']]);
  for (let i = 0; i < 150; i++) {
    const kenn = `k7${String(i).padStart(4, '0')}`;
    daten.set(`entries/${kenn.slice(0, 2)}/${kenn}/0-entry.md`, `# Eintrag ${i}\n\n- Kind: task\n- To: user\n- From: user, geraet, 2026-11-14T08:00Z\n`);
    daten.set(`entries/${kenn.slice(0, 2)}/${kenn}/01M7CQZS800000000000000001-status.md`, `- By: user\n- Status: done\n- Result: ${i}\n`);
  }
  let ausfall = null;
  const q = mockQuelle({ dateien: daten, repo: 'org/daten', token: 'TESTTOKEN', verzoegerung: 1500, vorher: (a) => ausfall?.(a) });
  const hh = '\\\\d\\\\d:\\\\d\\\\d';   // in den ausgewerteten Quelltext gelangt \\d, im RegExp wird daraus \d
  p = await seite(t('#mehr'));
  await p.quelle(q);
  await p.werte(`(async () => { const { oeffneDatenbank, setzeEinstellung } = await import('/js/speicher.js'); const db = await oeffneDatenbank();
    const { SPEICHER } = await import('/js/speicher.js');
    for (const n of Object.keys(SPEICHER).filter((x) => x !== 'einstellungen')) for (const k of await db.schluessel(n)) await db.entferne(n, k);
    await setzeEinstellung(db, 'anmeldung', { repo: 'org/daten', token: 'TESTTOKEN' }); db.schliesse(); })()`);
  await p.werte('location.reload()');
  const text = () => p.werte('document.getElementById("abgleich-stand").textContent');
  melde(await p.warte(`/^Abgleich läuft: \\d+ von 301 Dateien/.test(document.getElementById("abgleich-stand").textContent.trim()) && document.querySelector("#abgleich-stand progress")?.max === 301`),
    'der erste Abgleich zeigt „N von 301 Dateien“ mit einem Balken, der bis 301 reicht', await text());
  await p.bild('abgleich-laeuft');
  melde(await p.warte(`new RegExp('^heute um ${hh}, 301 Dateien$').test(document.getElementById("abgleich").textContent)`, 15000),
    'danach zeigt Mehr „heute um HH:MM, 301 Dateien“', await p.werte('document.getElementById("abgleich").textContent'));
  q.verzoegerung = 50;   // der Rest der Wege soll nicht auf die Quelle warten
  melde(q.zaehler.baum === 1 && q.graphqlGroessen().join() === '250,51' && q.zaehler.blob === 0, 'der Abgleich brauchte einen Baum und zwei GraphQL-Aufrufe (250 und 51), keinen Blob', `${JSON.stringify(q.zaehler)}, ${q.graphqlGroessen()}`);
  melde(q.protokoll.every((a) => a.url.startsWith('https://api.github.com/')), 'alle Anfragen gehen an api.github.com', q.protokoll.find((a) => !a.url.startsWith('https://api.github.com/'))?.url);
  melde(await p.werte('document.querySelector("#abgleich-stand button")?.textContent') === 'Jetzt abgleichen', 'nach dem Abgleich steht der Knopf Jetzt abgleichen da', await text());
  await p.bild('abgleich-fertig');

  const vorher = { ...q.zaehler };
  await p.tippe('#abgleich-stand button');
  await p.warte(`document.querySelector("#abgleich-stand button")`, 3000); await bis(() => q.zaehler.baum > vorher.baum);
  melde(q.zaehler.baum === vorher.baum + 1 && q.zaehler.graphql === vorher.graphql && q.zaehler.blob === vorher.blob, 'Jetzt abgleichen ohne Änderung fragt nur den Baum und bekommt 304', `${JSON.stringify(vorher)} -> ${JSON.stringify(q.zaehler)}`);
  melde(q.protokoll.at(-1).kopf.get('if-none-match') !== null, 'die Anfrage trägt If-None-Match', 'ohne If-None-Match');

  daten.set('entries/zz/zzzzzz/0-entry.md', '# Neu\n\n- Kind: task\n- To: user\n- From: user, geraet, 2026-11-14T09:00Z\n');
  await p.tippe('#abgleich-stand button');
  melde(await p.warte(`new RegExp('^heute um ${hh}, 302 Dateien$').test(document.getElementById("abgleich").textContent)`, 8000),
    'eine neue Datei im Repo erscheint beim nächsten Abgleich: 302 Dateien', await p.werte('document.getElementById("abgleich").textContent'));
  melde(q.zaehler.graphql === vorher.graphql + 1 && q.graphqlGroessen().at(-1) === 1, 'dafür genügte ein GraphQL-Aufruf für die eine neue Datei', `${q.graphqlGroessen()}`);

  await p.werte(`(() => { const s = document.getElementById('takt'); s.value = '60'; s.dispatchEvent(new Event('change')); })()`);
  await p.warte(`(async () => { const { oeffneDatenbank, einstellung } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const t = await einstellung(db, 'takt'); db.schliesse(); return t === 60; })()`);
  melde(await p.werte(`(async () => { const { oeffneDatenbank, einstellung } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const t = await einstellung(db, 'takt'); db.schliesse(); return t; })()`) === 60,
    'der gewählte Takt liegt in der Datenbank', 'nicht 60');

  // Fehler: 401, Limit, kein Netz. Der Stand auf dem Gerät bleibt, der Text sagt, was geschieht (UOF-4, UOF-6).
  ausfall = () => new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401, headers: { 'content-type': 'application/json' } });
  await p.tippe('#abgleich-stand button');
  melde(await p.warte(`document.querySelector("#abgleich-stand .band strong")?.textContent === 'Token abgelaufen oder widerrufen'`, 5000),
    'ein abgelehntes Token zeigt „Token abgelaufen oder widerrufen“', await text());
  melde(await p.werte(`!document.querySelector("#abgleich-stand button.gefuellt") && /Antworten bleiben auf diesem Gerät in der Schlange/.test(document.querySelector("#abgleich-stand .band").textContent)
    && new RegExp('^heute um ${hh}, 302 Dateien$').test(document.getElementById("abgleich").textContent)`),
    'beim 401 gibt es keinen Knopf Jetzt abgleichen, der Stand bleibt in Mehr stehen', await text());
  await p.bild('token-abgelaufen');

  const ende = Math.floor(Date.now() / 1000) + 3600;
  ausfall = () => new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(ende) } });
  await p.werte('location.reload()'); await p.warte(`document.querySelector("#abgleich-stand .band")`, 6000);
  melde(await p.warte(`document.querySelector("#abgleich-stand .band strong")?.textContent === 'GitHub bremst'`, 3000)
    && await p.werte(`new RegExp('Der nächste Versuch läuft um ${hh}\\\\.').test(document.querySelector("#abgleich-stand .band p").textContent)`),
  'ein ausgeschöpftes Limit zeigt „GitHub bremst“ mit der Zeit des nächsten Versuchs', await text());
  await p.bild('github-bremst');

  ausfall = () => { throw new TypeError('Failed to fetch'); };
  await p.tippe('#abgleich-stand button');
  melde(await p.warte(`document.querySelector("#abgleich-stand .band strong")?.textContent === 'Ohne Netz' && !document.getElementById("stand").hidden`, 5000),
    'fällt das Netz aus, zeigt Mehr „Ohne Netz“ und oben steht die ruhige Zeile', await text());
  melde(await p.werte(`new RegExp('^Ohne Netz: Stand von ${hh}\\\\. Neues kommt, sobald wieder Netz da ist\\\\.$').test(document.getElementById("stand").textContent.trim())`),
    'die Zeile oben nennt den Stand und was als Nächstes geschieht', await p.werte('document.getElementById("stand").textContent'));
  await p.bild('ohne-netz');
  ausfall = null;
  melde(await p.warte('document.getElementById("stand").hidden && !document.querySelector("#abgleich-stand .band")', 16000),
    'ohne Netz fragt die App alle 10 s erneut und zeigt den Stand wieder, sobald das Netz zurück ist (UOF-4)', await text());
  await p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); await db.entferne('einstellungen', 'anmeldung'); db.schliesse(); })()`);
  await p.schliesse();
  abgefangen = fange(standardQuelle());
  await vorbereiten();   // Anmeldung und Stand der Beispieldaten wiederherstellen

  // 7b. Teil F: Start ohne Netz (UOF-1), neue Fassung (UOF-5), Installation und Mitteilungen in Mehr
  //     Der Server liefert auf Wunsch eine zweite Fassung des Service Workers (anderer Cache-Name); so entsteht der Update-Weg.
  const hatSteuerung = 'navigator.serviceWorker.controller !== null';
  const caches_ = `(async () => (await caches.keys()).sort())()`;
  const hueller = [...(/const DATEIEN = \[([^\]]*)\]/s.exec(await readFile(join(wurzel, 'sw.js'), 'utf8'))?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  p = await seite(t('#mehr'));
  melde(await p.warte(hatSteuerung, 10000), 'nach dem ersten Besuch steuert der Service Worker die Seite (UOF-1)', 'keine Steuerung nach 10 s');
  melde(JSON.stringify(await p.werte(caches_)) === JSON.stringify([`postfach-${VERSION}`]), 'der Cache heißt nach der Fassung und ist der einzige', JSON.stringify(await p.werte(caches_)));
  melde(await p.werte(`(async () => (await (await caches.open(${JSON.stringify(`postfach-${VERSION}`)})).keys()).length)()`) === hueller.length,
    `der erste Besuch legt alle ${hueller.length} Dateien der Hülle in den Cache`, `${await p.werte(`(async () => (await (await caches.open(${JSON.stringify(`postfach-${VERSION}`)})).keys()).length)()`)} Dateien`);
  melde(await p.werte('document.getElementById("neu").hidden') === true, 'ohne neue Fassung fehlt das Band „Neue Fassung geladen“', 'Band da');
  await p.bild('mehr-installation', 'App installieren');
  // Mehr in der Hülle: die Installation als nummerierte Liste mit dem Wortlaut der Probe, die Mitteilungen
  melde(await p.werte(`(() => { const l = [...document.querySelectorAll('main ol')].find((o) => /Install and create shortcut/.test(o.textContent)); return !!l && l.querySelectorAll('li').length === 5 && l.querySelector('strong').textContent === 'Install and create shortcut'; })()`),
    'Mehr nennt die Installation in nummerierten Schritten mit „Install and create shortcut“ fett', 'Liste fehlt');
  melde(await p.werte(`/läuft im Browser/.test(document.querySelector('main').innerText) && !/läuft als installierte App/.test(document.querySelector('main').innerText)`), 'im Browser sagt Mehr „läuft im Browser“', 'anderer Satz');
  // Mitteilungen über Web-Push: im Browser mit Service Worker und PushManager zeigt Mehr den Abschnitt mit Feld und Einschalten (das Abo selbst
  // braucht den Push-Dienst von Google und bleibt dem Test auf dem Handy)
  melde(await p.werte(`(() => { const h = [...document.querySelectorAll('main h2')].find((e) => e.textContent === 'Mitteilungen'); return !!h && 'PushManager' in window && !!document.querySelector('main input[name=webpush-schluessel]') && [...document.querySelectorAll('main button')].some((b) => b.textContent === 'Einschalten') && document.getElementById('webpush-stand').textContent === 'Web-Push ist aus.'; })()`),
    'Mehr zeigt im Browser den Abschnitt Mitteilungen mit Feld und Einschalten', await p.stand());
  await p.schliesse();

  // 7c. Tipp auf eine Web-Push-Mitteilung (js/pushklick.js): die App gleicht zuerst ab und öffnet dann den neuen Eintrag, Zurück führt
  //     nach Wartet. Die Nachricht des Service Workers wird in der Seite nachgestellt (ein Tipp auf einen echten Hinweis lässt sich
  //     ohne Gerät nicht auslösen; der Weg im Service Worker steht in tests/webpush.test.mjs). Die Quelle bekommt den neuen
  //     Eintrag erst nach dem Start der Seite, wie ein Push, der zwischen zwei Abgleichen kommt.
  const tippDaten = new Map(SZENARIEN.normal.daten);
  abgefangen = fange(mockQuelle({ dateien: tippDaten, repo: REPO, token: TOKEN, serverzeit: () => Date.now() }));
  const neuerEintrag = (nr, titel) => tippDaten.set(`entries/${nr.slice(0, 2)}/${nr}/0-entry.md`,
    `# ${titel}\n\n- Kind: message\n- To: user\n- Project: alpha\n- From: session:cb56d77f, rechner-a, ${new Date().toISOString().replace(/:\d\d\.\d{3}Z$/, 'Z')}\n- Priority: 2\n\nEin Hinweis für den Tipp-Test.\n`);
  const tippText = (x) => `document.querySelector('main').innerText.includes(${JSON.stringify(x)})`;
  // offene App auf einer anderen Ansicht (Mehr, eine Ebene über Wartet)
  p = await seite(t('#mehr'));
  await p.warte(`document.getElementById('titel').textContent === 'Mehr'`, 8000);
  neuerEintrag('nz4qk7', 'Tipp-Test: erster Hinweis');
  await p.werte(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { art: 'push-klick', ziel: '#wartet' } }))`);
  melde(await p.warte(`location.hash === '#eintrag/nz4qk7' && ${tippText('Tipp-Test: erster Hinweis')}`, 15000),
    'Tipp bei offener App ohne Nutzlast: die App gleicht ab und öffnet den neuen Eintrag, nicht „nicht gefunden“', await p.stand());
  await p.zurueck();
  melde(await p.hash() === '#wartet', 'Zurück vom Eintrag nach dem Tipp führt nach Wartet', await p.stand());
  // Nutzlast: der Eintrag der Nutzlast, auch wenn er schon da ist, ohne zweiten Eintrag im Verlauf
  neuerEintrag('nz6bt2', 'Tipp-Test: zweiter Hinweis');
  await p.werte(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { art: 'push-klick', ziel: '#eintrag/nz6bt2' } }))`);
  melde(await p.warte(`location.hash === '#eintrag/nz6bt2' && ${tippText('Tipp-Test: zweiter Hinweis')}`, 15000), 'Tipp mit Nutzlast öffnet den Eintrag der Nutzlast nach dem Abgleich', await p.stand());
  // Eintrag fehlt auch nach dem Abgleich: der Text führt zurück
  await p.werte(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { art: 'push-klick', ziel: '#eintrag/zzzzzz' } }))`);
  melde(await p.warte(`location.hash === '#eintrag/zzzzzz' && ${tippText('Auch nach dem Abgleich')} && !!document.querySelector('main a[href="#wartet"]')`, 15000),
    'fehlt der Eintrag auch nach dem Abgleich, sagt die Ansicht warum und bietet Zu Wartet an', await p.stand());
  await p.schliesse();
  // geschlossene App: ein neues Fenster mit ?push (nach dem Tippen auf den Hinweis); das Gerät kennt Eintrag 1 und 2, Eintrag 3 ist neu
  neuerEintrag('nz8hd5', 'Tipp-Test: dritter Hinweis');
  p = await seite(t('?push#wartet'));
  melde(await p.warte(`location.hash === '#eintrag/nz8hd5' && ${tippText('Tipp-Test: dritter Hinweis')}`, 15000),
    'Tipp bei geschlossener App (?push): die App gleicht ab und öffnet den neuesten neuen Eintrag', await p.stand());
  melde(await p.werte('location.search') === '', 'die Kennung ?push fällt nach dem Start aus der Adresse', await p.werte('location.href'));
  await p.zurueck();
  melde(await p.hash() === '#wartet', 'Zurück nach einem Tipp bei geschlossener App führt nach Wartet', await p.stand());
  await p.schliesse();
  abgefangen = fange(standardQuelle());
  await vorbereiten();   // Anmeldung und Stand der Beispieldaten wiederherstellen

  // Start ohne Netz: die Seite lädt aus dem Cache, nichts kommt vom Server, die Einträge stehen da, die ruhige Zeile sagt es
  const vorOhneNetz = zugriffe.length;
  p = await seite(t('#wartet'), 360, 800, true);
  const ohne = await p.warte(`document.title === 'LLM-Post' && document.querySelectorAll('main .karte').length > 3`, 8000);
  const geholt = zugriffe.slice(vorOhneNetz).filter((z) => z !== '/sw.js' && !z.startsWith('/js/swlogik'));
  melde(ohne, 'ohne Netz startet die App aus dem Cache und zeigt die Einträge vom letzten Abgleich (UOF-1)', `Titel ${await p.werte('document.title')}, ${await p.werte('document.querySelectorAll("main .karte").length')} Karten`);
  melde(geholt.length === 0, 'beim Start ohne Netz holt die Seite nichts vom Server', geholt.join(', '));
  melde(await p.warte('!document.getElementById("stand").hidden', 3000), 'beim Start ohne Netz steht oben die ruhige Zeile „Ohne Netz“ (UOF-4)', 'Zeile fehlt');
  melde((await p.werte('window.__melde')).length === 0, 'der Start ohne Netz meldet keinen Fehler in der Konsole', (await p.werte('window.__melde')).join('; '));
  await p.schliesse();

  // Neue Fassung: Entwurf und Schlange liegen vor dem Update auf dem Gerät und überstehen es
  const dbLesen = (f) => `(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); try { return await (${f})(db); } finally { db.schliesse(); } })()`;
  p = await seite(t('#mehr'));
  await p.warte(hatSteuerung, 10000);
  await p.werte(dbLesen(`async (db) => { await db.schreibe('entwuerfe', { schluessel: 'erfassen', art: 'idea', titel: 'Vor dem Update', an: 'user', text: '', rang: '2', dringend: false, zeit: Date.now() });
    await db.schreibe('schlange', { id: 'wege-f', eintrag: 'm7q2ke', art: 'antwort', zustand: 'fehler', zeit: Date.now(), grund: 'GitHub lehnt die Sendung ab (Validation Failed).' }); }`));
  await p.schliesse();
  zweiteFassung = true;   // der Server liefert jetzt einen Service Worker mit anderem Cache-Namen
  p = await seite(t('#wartet'));
  melde(await p.warte('!document.getElementById("neu").hidden', 15000), 'eine neue Fassung des Service Workers zeigt unten die Zeile „Neue Fassung geladen.“ (UOF-5)', `${await p.werte('document.getElementById("neu").hidden')}`);
  melde(await p.werte(`document.getElementById('neu-text').textContent === 'Neue Fassung geladen.' && document.getElementById('neu-knopf').textContent === 'Neu starten' && !document.getElementById('blatt').open`),
    'die Zeile trägt den Knopf Neu starten und ist kein Dialog', await p.werte('document.getElementById("neu").innerText'));
  melde(await p.werte('(() => { const b = document.getElementById("neu-knopf").getBoundingClientRect(); return b.width >= 48 && b.height >= 48; })()'), 'der Knopf Neu starten ist mindestens 48 × 48 dp groß (UZI-1)', 'zu klein');
  melde(JSON.stringify(await p.werte(caches_)) === JSON.stringify([`postfach-${VERSION}`, `postfach-${VERSION}-zwei`]), 'beide Fassungen der Hülle liegen im Cache, bis der Nutzer wechselt', JSON.stringify(await p.werte(caches_)));
  melde(await p.werte('navigator.serviceWorker.controller.scriptURL.endsWith("/sw.js")') && await p.werte('(async () => !!(await navigator.serviceWorker.getRegistration()).waiting)()'), 'die alte Fassung steuert weiter, die neue wartet', 'kein wartender Worker');
  await p.bild('neue-fassung');
  // Beim Tippen weicht die Zeile: sie zieht dem Schreibenden nichts unter den Händen weg
  await p.tippe('#leiste a[href="#erfassen"]');
  await p.werte(`document.querySelector('main input[name="titel"]').focus()`);
  await p.warte('getComputedStyle(document.getElementById("neu")).display === "none"');
  melde(await p.werte('getComputedStyle(document.getElementById("neu")).display') === 'none', 'während der Eingabe ist die Zeile ausgeblendet', await p.werte('getComputedStyle(document.getElementById("neu")).display'));
  await p.werte('document.activeElement.blur()');
  await p.warte('getComputedStyle(document.getElementById("neu")).display !== "none"');
  melde(await p.werte('getComputedStyle(document.getElementById("neu")).display') !== 'none', 'nach der Eingabe steht sie wieder da', 'bleibt aus');
  await p.tippe('#leiste a[href="#mehr"]');
  melde(await p.werte(`document.getElementById("neu").hidden && /Neue Fassung geladen/.test(document.querySelector('main .band')?.innerText ?? '')`), 'in Mehr steht das Band bei „Fassung“ und die Zeile unten fehlt', await p.werte('document.querySelector("main .band")?.innerText'));
  await p.bild('mehr-neue-fassung', 'Dieses Gerät');
  // Neu starten: „wechseln“ geht an den wartenden Worker, die Seite lädt einmal neu, die alte Hülle fällt weg
  await p.werte('window.__vorher = 1');
  await p.tippe('main .band button');
  melde(await p.warte('window.__vorher === undefined && navigator.serviceWorker.controller !== null', 15000), 'Neu starten übernimmt die neue Fassung und lädt die Seite neu', 'Seite lädt nicht neu');
  melde(await p.warte(`(async () => JSON.stringify((await caches.keys()).sort()) === ${JSON.stringify(JSON.stringify([`postfach-${VERSION}-zwei`]))})()`, 8000), 'danach bleibt nur die neue Hülle im Cache', JSON.stringify(await p.werte(caches_)));
  melde(await p.werte('document.getElementById("neu").hidden'), 'danach fehlt die Zeile', 'Zeile bleibt');
  const nachher = await p.werte(dbLesen(`async (db) => ({ entwurf: (await db.lies('entwuerfe', 'erfassen'))?.titel, schlange: (await db.alle('schlange')).map((s) => s.id) })`));
  melde(nachher?.entwurf === 'Vor dem Update' && JSON.stringify(nachher.schlange) === '["wege-f"]', 'Entwurf und Schlange überstehen den Neustart', JSON.stringify(nachher));
  melde(await p.werte('(() => { const n = performance.getEntriesByType("navigation")[0]; return n.type; })()') === 'reload', 'die Seite hat genau einmal neu geladen', await p.werte('performance.getEntriesByType("navigation")[0].type'));
  await p.werte(dbLesen(`async (db) => { await db.entferne('entwuerfe', 'erfassen'); await db.entferne('schlange', 'wege-f'); }`));
  await p.schliesse();
  // zurück zur ersten Fassung, damit die folgenden Wege wie zuvor laufen
  zweiteFassung = false;
  p = await seite(t('#wartet'));
  if (await p.warte('!document.getElementById("neu").hidden', 15000)) { await p.tippe('#neu-knopf'); await p.warte('(async () => (await caches.keys()).length === 1 && (await caches.keys())[0] === ' + JSON.stringify(`postfach-${VERSION}`) + ')()', 15000); }
  await p.schliesse();

  // 7b. Anhänge: ein Datenstand der Fassung 1 bleibt beim Öffnen erhalten; Bild und Text erscheinen; Herunterladen löst einen Download
  //     aus, ohne die CSP zu berühren; ohne Netz sagt der Anhang, was hilft; Anhängen und Senden legen die Bytes unter attachments/ ab
  {
    const downloads = join(profil, 'downloads');
    const hochladen = join(profil, 'hochladen');
    await mkdir(downloads, { recursive: true }); await mkdir(hochladen, { recursive: true });
    await senden('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    let netzAn = true;   // Chromium fängt api.github.com ab; die Quelle sagt, ob das Netz da ist
    const qa = mockQuelle({ dateien: anhaengeDazu(new Map(SZENARIEN.normal.daten)), repo: REPO, token: TOKEN, serverzeit: () => Date.now(), amNetz: () => netzAn });
    abgefangen = fange(qa);
    // Datenbank der Fassung 1 (ohne Speicher anhaenge) mit Anmeldung und einem Entwurf anlegen, auf einer Seite ohne die App
    const alt = await seite(t('').replace('index.html', 'manifest.webmanifest'));
    await alt.werte(`(async () => {
      const { SPEICHER, DB_NAME } = await import('/js/speicher.js');
      await new Promise((ok) => { const r = indexedDB.deleteDatabase(DB_NAME); r.onsuccess = ok; r.onerror = ok; r.onblocked = ok; });
      const db = await new Promise((ok, no) => { const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = () => { for (const [n, d] of Object.entries(SPEICHER)) { if (n === 'anhaenge') continue; const o = r.result.createObjectStore(n, { keyPath: d.schluessel }); for (const i of d.indizes ?? []) o.createIndex(i, i); } };
        r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      await new Promise((ok, no) => { const tx = db.transaction(['einstellungen', 'entwuerfe'], 'readwrite');
        tx.objectStore('einstellungen').put({ name: 'anmeldung', wert: { repo: ${JSON.stringify(REPO)}, token: ${JSON.stringify(TOKEN)} } });
        tx.objectStore('einstellungen').put({ name: 'geraet', wert: 'handy' });
        tx.objectStore('entwuerfe').put({ schluessel: 'antwort/alt', text: 'Entwurf aus Fassung 1', zeit: 1 });
        tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
      db.close();
    })()`);
    const vorher = await alt.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank();
      const e = await db.lies('entwuerfe', 'antwort/alt'); const a = await db.lies('einstellungen', 'anmeldung'); await db.schreibe('anhaenge', { sha: 'x', daten: 'QQ==', zeit: 1 });
      const ok = (await db.lies('anhaenge', 'x')).daten === 'QQ=='; db.schliesse();
      const roh = await new Promise((r) => { const q = indexedDB.open('postfach'); q.onsuccess = () => { const v = q.result.version; const n = [...q.result.objectStoreNames].sort(); q.result.close(); r({ v, n }); }; });
      return { entwurf: e?.text, repo: a?.wert?.repo, ok, roh }; })()`);
    melde(vorher?.entwurf === 'Entwurf aus Fassung 1' && vorher?.repo === REPO && vorher?.ok && vorher?.roh?.v === 2 && vorher.roh.n.join() === Object.keys(SPEICHER_ERWARTET).sort().join(),
      'eine Datenbank der Fassung 1 wird beim Öffnen auf Fassung 2 gehoben: Entwurf und Anmeldung bleiben, der Speicher anhaenge ist da', JSON.stringify(vorher));
    await alt.schliesse();

    p = await seite(t(`#eintrag/${ID}`));
    await p.synced();
    const zeigt = await p.warte(`document.querySelectorAll('.anhaenge li').length === 3`, 15000);
    melde(zeigt && await p.werte(`[...document.querySelectorAll('main h2')].some((h) => h.textContent === 'Anhänge (3)')`),
      'der Eintrag zeigt den Abschnitt Anhänge (3) mit drei geschlossenen Zeilen', `${await p.stand()}`);
    melde((qa.zaehler.blob ?? 0) === 0 && await p.werte(`[...document.querySelectorAll('.anhang-inhalt')].every((e) => e.hidden)`),
      'geschlossen lädt die App keinen Anhang', `Blobs ${qa.zaehler.blob}`);
    await p.tippe('.anhaenge li:nth-child(1) .anhang-kopf');
    const bild = await p.warte(`(() => { const i = document.querySelector('.anhaenge li:nth-child(1) img.anhang-bild'); return !!i && i.complete && i.naturalWidth === 300 && i.naturalHeight === 400; })()`, 8000);
    melde(bild && qa.zaehler.blob === 1, 'ein Tipp auf das Bild lädt genau einen Blob und zeigt es als data-Adresse unter der CSP', `Bild ${bild}, Blobs ${qa.zaehler.blob}`);
    await p.tippe('.anhaenge li:nth-child(3) .anhang-kopf');
    melde(await p.warte(`(document.querySelector('.anhaenge li:nth-child(3) pre.anhang-text')?.textContent ?? '') === ${JSON.stringify(MESSLAUF)}`, 8000),
      'der Text steht Zeichen für Zeichen in der Zeile', await p.werte(`document.querySelector('.anhaenge li:nth-child(3) .anhang-inhalt')?.textContent`));
    melde(await p.werte(`getComputedStyle(document.querySelector('.anhaenge li:nth-child(3) pre.anhang-text')).fontFamily.includes('monospace')`), 'der Text steht in fester Schrift',
      await p.werte(`getComputedStyle(document.querySelector('.anhaenge li:nth-child(3) pre.anhang-text')).fontFamily`));
    await p.tippe('.anhaenge li:nth-child(1) button.text');
    let geladen = [];
    for (let n = 0; n < 120 && !geladen.length; n++) { await pause(250); geladen = (await readdir(downloads)).filter((f) => !f.endsWith('.crdownload')); }
    const gespeichert = geladen.length ? await readFile(join(downloads, geladen[0])) : Buffer.alloc(0);
    melde(geladen.join() === 'eingabefelder-standard.png' && Buffer.compare(gespeichert, Buffer.from(FENSTER_PNG)) === 0,
      'Herunterladen im Browser legt die Datei mit Name und gleichen Bytes ab', `Dateien ${JSON.stringify(geladen)}, ${gespeichert.length} Bytes`);
    melde(await p.warte(`/Heruntergeladen\\./.test(document.querySelector('.anhaenge li:nth-child(1)').textContent)`), 'danach steht „Heruntergeladen.“ in der Zeile', 'Meldung fehlt');
    netzAn = false; await p.netz(false);
    await p.tippe('.anhaenge li:nth-child(2) .anhang-kopf');
    melde(await p.warte(`/Ohne Netz/.test(document.querySelector('.anhaenge li:nth-child(2) .anhang-inhalt').textContent) && /Öffne ihn einmal mit Netz/.test(document.querySelector('.anhaenge li:nth-child(2) .anhang-inhalt').textContent)`, 5000),
      'ohne Netz sagt ein noch nie geladener Anhang, was hilft', await p.werte(`document.querySelector('.anhaenge li:nth-child(2) .anhang-inhalt').textContent`));
    melde(await p.werte(`!!document.querySelector('.anhaenge li:nth-child(1) img.anhang-bild') && !document.querySelector('.anhaenge li:nth-child(1) .anhang-inhalt').hidden`), 'ein schon geladener Anhang bleibt ohne Netz sichtbar', 'Bild weg');
    netzAn = true; await p.netz(true);
    await p.warte(`!!document.querySelector('.anhaenge li:nth-child(2) .anhang-inhalt button')`, 8000);
    await p.tippe('.anhaenge li:nth-child(2) .anhang-inhalt button');
    melde(await p.warte(`[...document.querySelectorAll('.anhaenge li:nth-child(2) button')].some((b) => b.textContent === 'Herunterladen')`, 8000), 'Erneut versuchen lädt den Anhang, sobald Netz da ist', 'kein Herunterladen');
    const m1 = (await p.werte('window.__melde')) ?? [];
    melde(m1.length === 0, 'Bild, Text und Download lösen keine Verstöße gegen die CSP und keine Skriptfehler aus', m1.join('; '));

    // Anhängen: Datei wählen, Eintrag anlegen, zehn Sekunden Rückgängig abwarten
    const skizze = join(hochladen, 'skizze.png'); const notiz = join(hochladen, 'notiz.txt');
    await writeFile(skizze, FENSTER_PNG); await writeFile(notiz, 'Zeile 1\nZeile 2\n');
    p = await seite(t('#erfassen'));
    await p.synced();
    await p.warte(`!!document.querySelector('input[type=file]')`);
    await p.schreibe('[name=titel]', 'Mit Skizze');
    await p.schreibe('[name=text]', 'Die Skizze und die Notiz dazu.');
    await p.datei('input[type=file]', [skizze, notiz]);
    await p.warte(`document.querySelectorAll('.gewaehlt li').length === 2`);
    const gewaehlt = await p.werte(`[...document.querySelectorAll('.gewaehlt li')].map((l) => l.textContent).join('|')`);
    melde(gewaehlt === 'skizze.png1,2 KiBEntfernen|notiz.txt16 BEntfernen', 'zwei gewählte Dateien stehen mit Größe und Entfernen unter Datei anhängen', gewaehlt);
    await p.tippe('[data-handlung=anlegen]');
    const angelegt = await qaWarte(qa, (c) => /^post: new [0-9a-z]{6}: Mit Skizze$/.test(c.message), 16000);
    const neuPfade = angelegt ? [...angelegt.dateien.keys()].filter((x) => x.includes('/attachments/') && !x.startsWith(`entries/${ID.slice(0, 2)}/${ID}/`)) : [];
    melde(Boolean(angelegt) && neuPfade.length === 2 && neuPfade.every((x) => /^entries\/[0-9a-z]{2}\/[0-9a-z]{6}\/attachments\/(skizze\.png|notiz\.txt)$/.test(x))
      && Buffer.compare(Buffer.from(angelegt.dateien.get(neuPfade.find((x) => x.endsWith('skizze.png')))), Buffer.from(FENSTER_PNG)) === 0
      && angelegt.dateien.get(neuPfade.find((x) => x.endsWith('notiz.txt'))) === 'Zeile 1\nZeile 2\n',
    'Eintrag anlegen sendet nach zehn Sekunden einen Commit mit beiden Anhängen unter attachments/, Bytes gleich', JSON.stringify(neuPfade));
    const kodierungen = qa.protokoll.filter((a) => a.art === 'blobNeu').map((a) => JSON.parse(a.body).encoding).sort().join();
    melde(kodierungen === 'base64,base64,utf-8', 'Anhänge gehen als Base64, der Eintrag als Text', kodierungen);
    // Die Ansicht wird während der Dateiauswahl neu gezeichnet (Abgleich, neue Fassung): die Datei muss trotzdem im Formular stehen
    p = await seite(t('#erfassen'));
    await p.synced();
    await p.schreibe('[name=titel]', 'Nach Neuzeichnen');
    await p.schreibe('[name=text]', 'Die Skizze dazu.');
    // Der Tipp auf Datei anhängen nimmt dem Titelfeld den Fokus; solange ein Feld ihn hat, zeichnet die App nicht neu
    await p.werte(`document.querySelector('.anhangwahl button').focus()`);
    const neuGezeichnet = await p.dateiNachNeuzeichnen('input[type=file]', [skizze], async () => { await p.netz(false); await p.netz(true); });
    melde(neuGezeichnet, 'die Ansicht wurde während der Dateiauswahl neu gezeichnet (Voraussetzung des Tests)', 'Feld blieb im Baum');
    const nachNeu = await p.warte(`document.querySelectorAll('.gewaehlt li').length === 1`, 5000);
    melde(nachNeu, 'eine nach dem Neuzeichnen gewählte Datei steht im neuen Formular', await p.werte(`document.querySelectorAll('.gewaehlt li').length`));
    melde(await p.werte(`document.querySelector('[name=titel]').value === 'Nach Neuzeichnen'`), 'der getippte Titel steht nach ohne Netz und wieder mit Netz noch da', await p.werte(`document.querySelector('[name=titel]').value`));
    await p.tippe('[data-handlung=anlegen]');
    const angelegt2 = await qaWarte(qa, (c) => /^post: new [0-9a-z]{6}: Nach Neuzeichnen$/.test(c.message), 16000);
    const neueId = angelegt2?.message.split(' ')[2].slice(0, -1);
    const pfade2 = angelegt2 ? [...angelegt2.dateien.keys()].filter((x) => x === `entries/${neueId.slice(0, 2)}/${neueId}/attachments/skizze.png`) : [];
    melde(pfade2.length === 1, 'Eintrag anlegen sendet die nach dem Neuzeichnen gewählte Datei mit', JSON.stringify(pfade2));
    // Antworten mit einer Datei
    p = await seite(t(`#eintrag/${ID}/antworten`));
    await p.synced();
    await p.warte(`!!document.querySelector('input[type=file]')`);
    await p.schreibe('#blatt textarea', 'Mit Notiz.');
    await p.datei('input[type=file]', [notiz]);
    await p.warte(`document.querySelectorAll('.gewaehlt li').length === 1`);
    await p.tippe('#blatt-knoepfe .gefuellt');
    const beantwortet = await qaWarte(qa, (c) => c.message === `post: answer ${ID}`, 16000);
    const nachtrag = beantwortet ? [...beantwortet.dateien.keys()].filter((x) => x.startsWith(`entries/r2/${ID}/`) && x.endsWith('-addendum.md') && beantwortet.dateien.get(x).includes('Mit Notiz.')) : [];
    const ulid = nachtrag[0]?.split('/').pop().split('-')[0];
    melde(nachtrag.length === 1 && beantwortet.dateien.get(nachtrag[0]).includes('- Attachments: notiz.txt\n') && beantwortet.dateien.get(`entries/r2/${ID}/attachments/${ulid}/notiz.txt`) === 'Zeile 1\nZeile 2\n',
      'Antworten mit Datei: Nachtrag mit Feld Attachments und die Datei unter attachments/ULID/', JSON.stringify(nachtrag));
    const m2 = [...((await p.werte('window.__melde')) ?? [])];
    melde(m2.length === 0, 'Dateiauswahl, Senden und Antworten lösen keine Verstöße gegen die CSP aus', m2.join('; '));
    // Ohne Netz und wieder mit Netz zeichnet die App neu: getippte Werte ohne Entwurf und die Wahl auf oder zu bleiben
    const zeichneNachNetz = async (sel) => {
      await p.werte(`document.activeElement?.blur(), window.__altesFeld = document.querySelector(${JSON.stringify(sel)}), true`);
      await p.netz(false); await p.netz(true);
      const neu = await p.warte('!window.__altesFeld.isConnected', 8000);
      await p.ruhig();
      return neu;
    };
    p = await seite(t('#anmelden'));
    await p.synced();
    await p.schreibe('[name=token]', 'nur-getippt');
    await p.werte(`document.querySelector('#inhalt details').open = false`);
    const anmeldenNeu = await zeichneNachNetz('[name=token]');
    melde(anmeldenNeu && await p.werte(`document.querySelector('[name=token]').value === 'nur-getippt'`), 'Anmelden: ein getipptes Feld übersteht das Neuzeichnen der Ansicht', `neu ${anmeldenNeu}`);
    melde(anmeldenNeu && await p.werte(`document.querySelector('#inhalt details').open === false`), 'Anmelden: ein zugeklappter Abschnitt bleibt beim Neuzeichnen zu', `neu ${anmeldenNeu}`);
    await p.werte(`document.querySelector('#inhalt details').open = true`);
    const anmeldenNochmal = await zeichneNachNetz('[name=token]');
    melde(anmeldenNochmal && await p.werte(`document.querySelector('#inhalt details').open && document.querySelector('[name=token]').value === 'nur-getippt'`), 'Anmelden: ein aufgeklappter Abschnitt und das Feld bleiben auch beim zweiten Neuzeichnen', `neu ${anmeldenNochmal}`);
    p = await seite(t('#mehr/geraet'));
    await p.synced();
    await p.schreibe('#blatt [name=geraet]', 'nur-getippt');
    const geraetNeu = await zeichneNachNetz('#blatt [name=geraet]');
    melde(geraetNeu && await p.werte(`document.querySelector('#blatt [name=geraet]').value === 'nur-getippt'`), 'Gerätename: die ungespeicherte Eingabe übersteht das Neuzeichnen des Blatts', `neu ${geraetNeu}`);
    // Ein Foto über 1 MiB über Datei anhängen: die Seite verkleinert es (Chromium: createImageBitmap, OffscreenCanvas); ein kleines PNG bleibt, wie es ist
    p = await seite(t('#erfassen'));
    await p.synced();
    await p.warte(`!!document.querySelector('input[type=file]')`);
    const fotoB64 = await p.werte(`(async () => {
      const c = new OffscreenCanvas(4000, 3000); const z = c.getContext('2d');
      const g = z.createLinearGradient(0, 0, 4000, 3000); g.addColorStop(0, '#1b3a5c'); g.addColorStop(0.5, '#d9a441'); g.addColorStop(1, '#3d7a4a');
      z.fillStyle = g; z.fillRect(0, 0, 4000, 3000);
      const bild = z.getImageData(0, 0, 4000, 3000); let x = 12345;
      for (let i = 0; i < bild.data.length; i += 4) { x = (x * 1103515245 + 12345) & 0x7fffffff; const r = ((x >> 16) % 31) - 15; bild.data[i] += r; bild.data[i + 1] += r; bild.data[i + 2] += r; }
      z.putImageData(bild, 0, 0);
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
      return await new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.readAsDataURL(blob); }); })()`);
    const fotoDatei = join(hochladen, 'IMG_20261117_101530.jpg');
    await writeFile(fotoDatei, Buffer.from(fotoB64, 'base64'));
    await p.datei('input[type=file]', [fotoDatei, skizze]);
    const verkleinert = await p.warte(`[...document.querySelectorAll('.gewaehlt li')].some((l) => l.textContent.includes('verkleinert von'))`, 20000);
    const fotoEintrag = await p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const e = await db.lies('entwuerfe', 'anhaenge/erfassen'); db.schliesse();
      const a = e?.anhaenge?.find((x) => x.name.startsWith('IMG_20261117_101530')); const s = e?.anhaenge?.find((x) => x.name === 'skizze.png'); if (!a || !s) return null;
      const bytes = Uint8Array.from(atob(a.daten), (ch) => ch.charCodeAt(0)); const bild = await createImageBitmap(new Blob([bytes], { type: a.typ }));
      return { name: a.name, typ: a.typ, groesse: a.groesse, vorher: a.vorher, echt: bytes.length, kante: Math.max(bild.width, bild.height), skizzeVorher: s.vorher ?? null,
        zeile: [...document.querySelectorAll('.gewaehlt li')].map((l) => l.textContent).join('|') }; })()`);
    melde(verkleinert && fotoEintrag && Buffer.byteLength(fotoB64, 'base64') > 1048576 && fotoEintrag.echt <= 1048576 && fotoEintrag.echt === fotoEintrag.groesse
      && fotoEintrag.vorher === Buffer.byteLength(fotoB64, 'base64') && fotoEintrag.kante < 4000 && /\.(jpg|webp)$/.test(fotoEintrag.name) && /^image\/(jpeg|webp)$/.test(fotoEintrag.typ)
      && fotoEintrag.skizzeVorher === null && fotoEintrag.zeile.includes('verkleinert von'),
      'ein Foto über 1 MiB wird beim Anhängen auf höchstens 1 MiB verkleinert (Typ, Endung, Zeile verkleinert von … auf …), ein kleines PNG bleibt unverändert', JSON.stringify(fotoEintrag));
    // Photos up to 1 MiB with invented GPS data: a strongly compressed JPEG grows when it is encoded again and still goes out
    // without the location; a HEIC that Chromium cannot decode is refused with a message
    const smallB64 = await p.werte(`(async () => {
      const c = new OffscreenCanvas(800, 600); const z = c.getContext('2d');
      const g = z.createLinearGradient(0, 0, 800, 600); g.addColorStop(0, '#1b3a5c'); g.addColorStop(1, '#d9a441'); z.fillStyle = g; z.fillRect(0, 0, 800, 600);
      for (let i = 0; i < 400; i++) { z.fillStyle = 'hsl(' + (i * 47 % 360) + ' 60% 50%)'; z.fillRect(i * 131 % 800, i * 77 % 600, 9, 7); }
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.05 })).arrayBuffer());
      return btoa(String.fromCharCode(...bytes)); })()`);
    const gpsPhoto = jpegWithGps(Uint8Array.from(Buffer.from(smallB64, 'base64')));
    const gpsFile = join(hochladen, 'gps.jpg'); const heicFile = join(hochladen, 'gps.heic');
    await writeFile(gpsFile, gpsPhoto); await writeFile(heicFile, heic());
    await p.datei('input[type=file]', [gpsFile, heicFile]);
    await p.warte(`document.querySelector('.anhangwahl [role=status]').textContent.includes('gps.heic ist nicht angehängt')`, 20000);
    const gps = await p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); const e = await db.lies('entwuerfe', 'anhaenge/erfassen'); db.schliesse();
      const a = (e?.anhaenge ?? []).filter((x) => x.name.startsWith('gps')); const row = [...document.querySelectorAll('.gewaehlt li')].map((l) => l.textContent).find((x) => x.startsWith('gps')) ?? '';
      const bild = a[0] ? await createImageBitmap(new Blob([Uint8Array.from(atob(a[0].daten), (ch) => ch.charCodeAt(0))], { type: a[0].typ })) : null;
      return { names: a.map((x) => x.name), daten: a[0]?.daten ?? '', breite: bild?.width ?? 0, row, status: document.querySelector('.anhangwahl [role=status]').textContent }; })()`);
    const sentPhoto = Buffer.from(gps.daten, 'base64');
    melde(Buffer.from(gpsPhoto).includes(GPS_MARK) && gps.names.length === 1 && gps.breite === 800 && sentPhoto.length > gpsPhoto.length && !sentPhoto.includes(GPS_MARK) && !sentPhoto.includes('Exif') && !gps.row.includes('verkleinert'),
      'ein Foto unter 1 MiB verliert die Ortsangabe, auch wenn die neue Fassung größer ist', JSON.stringify({ ...gps, daten: undefined, vorher: gpsPhoto.length, nachher: sentPhoto.length }));
    melde(gps.status.includes('Speichere es als JPEG oder mach ein Bildschirmfoto davon'), 'ein Foto, das Chromium nicht lesen kann (HEIC), wird abgelehnt, und die Meldung sagt, was hilft', gps.status);
    const m3 = [...((await p.werte('window.__melde')) ?? [])];
    melde(m3.length === 0, 'Verkleinern beim Anhängen löst keine Verstöße gegen die CSP und keine Skriptfehler aus', m3.join('; '));
    await p.schliesse();
    abgefangen = fange(standardQuelle());
  }

  // 7c. The shared blocks of forms (js/media.js, js/fields.js) on a page of the app, under its CSP: two recordings switch
  //     at the same position, rows and buttons have their size, the picture view shows data: pictures and Back closes it
  {
    p = await seite(t('#wartet'));
    await p.synced();
    await p.werte(`(async () => {
      const { MediaShelf, audioGroup, pictureViewer } = await import('/js/media.js');
      const { fieldList } = await import('/js/fields.js');
      const { FIELDS, parseForm } = await import('/js/form.js');
      const { formFiles } = await import('/js/formfiles.js');
      const { bytesZuBasis } = await import('/js/anhaenge.js');
      const { MEDIA, MIXED, wav } = await import('/tests/hilfen/formdaten.mjs');
      const bytes = { ...MEDIA, 'ton-a.wav': wav(440, 3), 'ton-b.wav': wav(660, 3) };
      const files = formFiles(parseForm(Object.keys(bytes).map((n) => '! ' + n).join('\\n')), Object.entries(bytes).map(([name, b]) => ({ name, sha: name, groesse: b.length })));
      const shelf = new MediaShelf({ holder: { inhalt: async (a) => ({ ok: true, daten: bytesZuBasis(bytes[a.sha]) }) } });
      const nodes = parseForm(MIXED);
      const box = document.createElement('dialog');
      box.className = 'blatt'; box.id = 'blocks';
      box.append(audioGroup(files.filter((f) => f.kind === 'audio'), shelf), ...fieldList(nodes, nodes.flatMap((n, i) => (FIELDS.includes(n.kind) ? [i] : [])), { onChange() {} }));
      document.body.append(box); box.showModal();
      const [a, b] = box.querySelectorAll('audio');
      window.__switch = null; window.__both = false; window.__closed = 0;
      a.addEventListener('pause', () => { window.__switch ??= { a: a.currentTime, b: b.currentTime, aPaused: a.paused, bPaused: b.paused }; });
      for (const x of [a, b]) x.addEventListener('playing', () => { if (!a.paused && !b.paused) window.__both = true; });
      window.__view = () => { box.close(); const view = pictureViewer({ files: files.filter((f) => f.kind === 'image'), shelf, onClose: () => { window.__closed += 1; } }); document.body.append(view); view.showModal(); };
    })()`);
    const loaded = await p.warte(`[...document.querySelectorAll('#blocks .sound-button')].length === 2 && [...document.querySelectorAll('#blocks .sound-button')].every((b) => !b.disabled)`, 8000);
    melde(loaded, 'both recordings load from blob: addresses', await p.werte(`document.getElementById('blocks')?.textContent`));
    const heights = await p.werte(`(() => { const h = (sel) => Math.min(...[...document.querySelectorAll('#blocks ' + sel)].map((e) => e.getBoundingClientRect().height)); return [h('.wahl'), h('.choice'), h('.sound-button'), h('input[type=range]')]; })()`);
    melde(heights?.[0] >= 56 && heights.slice(1).every((h) => h >= 48), 'rows are at least 56 px high, buttons and slider at least 48 px', JSON.stringify(heights));
    await p.tippe('#blocks .sound:nth-child(1) .sound-button');
    melde(await p.warte(`(() => { const [a] = document.querySelectorAll('#blocks audio'); return !a.paused && a.currentTime > 0.3; })()`), 'the first recording plays', 'does not play');
    await p.tippe('#blocks .sound:nth-child(2) .sound-button');
    await p.warte('window.__switch !== null');
    const at = await p.werte('window.__switch');
    melde(at && Math.abs(at.b - at.a) <= 0.15 && at.aPaused && !at.bPaused && at.a > 0.3 && !(await p.werte('window.__both')),
      'a tap on the other recording goes on there within 0.15 s of the first, which is paused; never both play', JSON.stringify(at));
    await p.werte('window.__view()');
    const shows = `(() => { const i = document.querySelector('.picture-slot.shown img'); return i && i.complete && i.naturalWidth === 32 ? i.src : ''; })()`;
    melde(await p.warte(shows), 'the picture view shows a data: picture', 'no picture');
    const first = await p.werte(shows);
    await p.tippe('.picture-slot.shown img');
    melde(await p.werte(shows) !== first && await p.werte(`document.querySelector('.picture-head .buchstabe').textContent`) === '2', 'a tap on the picture shows the next one', 'same picture');
    await p.tippe('.picture-full');
    melde(await p.werte(`(() => { const r = document.querySelector('.picture-slot.shown img').getBoundingClientRect(); return r.width === 32 && r.height === 24; })()`), 'original size shows every pixel', JSON.stringify(await p.werte(`document.querySelector('.picture-slot.shown img').getBoundingClientRect().toJSON()`)));
    await p.taste('Escape', 'Escape', 27);
    melde(await p.warte(`window.__closed === 1 && !document.querySelector('.picture-view')`), 'Back closes the picture view', 'stays open');
    const m = (await p.werte('window.__melde')) ?? [];
    melde(m.length === 0, 'recordings, pictures and fields cause no CSP violation and no script error', m.join('; '));
    await p.schliesse();
  }

  // 7d. A form of claude-form (js/formview.js): from the entry through all questions, out of the enlargement with Back,
  //     a reload in the middle, on without network, send; the mock source then has form.txt with the line Finished
  {
    let online = true;
    const qf = mockQuelle({ dateien: new Map([...SZENARIEN.normal.daten, ...previewRepo()]), repo: REPO, token: TOKEN, serverzeit: () => Date.now(), amNetz: () => online });
    abgefangen = fange(qf);
    melde(await vorbereiten(), 'form: the first sync with the form entry shows cards', 'no cards after 15 s');
    const id = FORM_IDS.open;
    const form = `#eintrag/${id}/formular`;
    const title = () => p.werte(`document.getElementById('titel').textContent`);
    const onPage = async (n) => p.warte(`document.getElementById('titel').textContent === 'Frage ${n} von 5' && !!document.querySelector('main .form-question')`);
    const draft = () => p.werte(`(async () => { const { oeffneDatenbank } = await import('/js/speicher.js'); const db = await oeffneDatenbank(); try { return (await db.lies('entwuerfe', 'formular/${id}')) ?? null; } finally { db.schliesse(); } })()`);
    const choose = (label) => p.werte(`[...document.querySelectorAll('main .choice, main .wahl')].find((e) => e.textContent.startsWith(${JSON.stringify(label)}))?.setAttribute('data-test', ${JSON.stringify(label)})`)
      .then(() => p.tippe(`main [data-test=${JSON.stringify(label)}]`));
    const next = () => p.tippe('#aktion .gefuellt');
    p = await seite(t(`#eintrag/${id}`));
    await p.synced();
    melde(await p.werte(`document.querySelector('#aktion [data-handlung=formular]')?.textContent`) === 'Formular ausfüllen', 'form: the entry offers Fill in form', await p.werte(`document.getElementById('aktion').textContent`));
    await p.tippe('#aktion [data-handlung=formular]');
    melde(await onPage(1) && await p.hash() === form, 'form: the first question opens', `${await p.stand()}`);
    const shown = `(() => { const i = document.querySelector('main .picture-slot.shown img'); return i && i.complete && i.naturalWidth === 640 ? i.src.slice(-40) : ''; })()`;
    melde(await p.warte(shown, 8000), 'form: the picture of the question is loaded', await p.werte(`document.querySelector('main')?.textContent`));
    const first = await p.werte(shown);
    await p.tippe('main .picture-picks button:nth-child(2)');
    melde(await p.warte(shown) && await p.werte(shown) !== first, 'form: B shows the other picture at the same place', 'same picture');
    await p.tippe('main .picture-open');
    const opened = await p.warte(`!!document.querySelector('.picture-view')`);
    await p.taste('Escape', 'Escape', 27);
    melde(opened && await p.warte(`!document.querySelector('.picture-view')`) && await p.hash() === form, 'form: Back closes the enlarged picture and stays on the question', await p.stand());
    await choose('Fassung B');
    melde((await draft())?.values.includes('Fassung B'), 'form: the answer is in the draft at once', JSON.stringify(await draft()));
    await next();
    melde(await onPage(2) && await p.warte(`[...document.querySelectorAll('main .sound-button')].length === 2 && [...document.querySelectorAll('main .sound-button')].every((b) => !b.disabled)`, 8000),
      'form: question 2 with both recordings', await title());
    await p.neuLaden();
    melde(await onPage(2) && await p.hash() === `${form}/2`, 'form: a reload stays on the question', await p.stand());
    await p.zurueck();
    melde(await p.hash() === `#eintrag/${id}`, 'form: Back from a question leads to the entry', await p.stand());
    melde(await p.warte(`document.querySelector('#aktion [data-handlung=formular]')?.textContent === 'Formular weiter ausfüllen (Frage 2 von 5)'`), 'form: the entry now says Continue filling in form', await p.werte(`document.getElementById('aktion').textContent`));
    online = false;
    await p.netz(false);
    await p.tippe('#aktion [data-handlung=formular]');
    melde(await onPage(2), 'form: without network it goes on where it was left', await p.stand());
    await choose('Aufnahme A');
    await next(); await onPage(3);
    await choose('Protokoll behalten');
    await next(); await onPage(4);
    await choose('Jeden Monat');
    await next(); await onPage(5);
    await p.schreibe('main textarea', 'Unterwegs ausgefüllt.');
    await next();
    melde(await p.warte(`document.getElementById('titel').textContent === 'Alle Fragen' && document.querySelectorAll('main .schritt .s-ok').length === 5`),
      'form: after the last question all five answers are listed', await p.werte(`document.querySelector('main')?.innerText`));
    p = await seite(t(form), 360, 800, true);
    melde(await p.warte(`document.getElementById('titel').textContent === 'Alle Fragen' && document.querySelectorAll('main .schritt .s-ok').length === 5`, 10000),
      'form: opened again without network, the answers are still there', await p.werte(`document.querySelector('main')?.innerText`));
    await p.navigiere(`${form}/1`);
    melde(await p.warte(shown, 8000), 'form: without network a new page shows the picture loaded before', await p.werte(`document.querySelector('main')?.innerText`));
    await p.navigiere(`${form}/2`);
    melde(await p.warte(`[...document.querySelectorAll('main .sound-button')].length === 2 && [...document.querySelectorAll('main .sound-button')].every((b) => !b.disabled)`, 8000),
      'form: without network both recordings are there too', await p.werte(`document.querySelector('main')?.innerText`));
    await p.navigiere(`${form}/alle`);
    await p.tippe('#aktion [data-handlung=formular]');
    melde(await p.warte(`location.hash === '#wartet'`), 'form: Send answers leads to Wartet', await p.stand());
    melde(qf.commits.filter((c) => !c.fremd).length === 0, 'form: nothing goes out without network', String(qf.commits.length));
    online = true;
    await p.netz(true);
    const sent = () => [...qf.dateien].find(([path]) => path.startsWith(`${formFolder(id)}/attachments/`) && /\/[0-9A-Z]{26}\/form\.txt$/.test(path));
    for (let i = 0; i < 700 && !sent(); i++) await pause(100);
    const text = sent() ? Buffer.from(sent()[1]).toString('utf8') : '';
    melde(/\nFinished: \d{4}-\d\d-\d\d \d\d:\d\d\n$/.test(text) && text.includes('(Fassung B)') && text.includes('(x) Jeden Monat') && text.includes('Unterwegs ausgefüllt.'),
      'form: with network again the source has form.txt with the answers and the line Finished', text || 'no form.txt');
    const m = (await p.werte('window.__melde')) ?? [];
    melde(m.length === 0, 'form: no CSP violation and no script error', m.join('; '));
    // Large text: the bar gives way to the buttons after the question, the navigation bar stays
    await p.navigiere(`${form}/1`);
    const ways = `[...document.querySelectorAll('.form-nav, #aktion, #leiste')].map((e) => getComputedStyle(e).display !== 'none')`;
    const normal = await p.werte(ways);
    await p.werte(`document.documentElement.style.fontSize = '200%'`);
    const large = await p.werte(ways);
    melde(JSON.stringify(normal) === '[false,true,true]' && JSON.stringify(large) === '[true,false,true]', 'form: at large text the buttons follow the question', JSON.stringify([normal, large]));
    await p.werte(`document.documentElement.style.fontSize = ''`);
    await p.schliesse();
    abgefangen = fange(standardQuelle());
  }

  // 8. Konsole: keine Verstöße gegen die CSP, keine Fehler im Skript, in keiner Ansicht
  const ansichten = ['#wartet', '#alle', '#alle/status', '#alle/sortieren', '#abnahmen', '#erfassen', '#mehr', '#eingang', `#eintrag/${ID}`, `#eintrag/${ID}/schritt/2`, `#eintrag/${ID}/einsortieren`, '#ideen', '#mehr/geraet', '#suche', '#anmelden', `#eintrag/${ID}/antworten`, `#eintrag/${EINGANG}/einsortieren`, `#eintrag/${ABNAHME}/schritt/3/fail`, `#eintrag/${ABNAHME}/ergebnis`];
  const meldungen = [];
  for (const a of ansichten) {
    p = await seite(t(a));
    const m = await p.werte('window.__melde');
    if (m && m.length) meldungen.push(`${a}: ${m.join(', ')}`);
  }
  melde(meldungen.length === 0, `die Konsole bleibt in allen ${ansichten.length} Ansichten frei von CSP-Verstößen und Skriptfehlern`, meldungen.join('; '));
} catch (e) {
  await aufraeumen();
  process.stderr.write(`${PROG}: Fehler: ${e.message}\n`);
  process.exit(1);
}
await aufraeumen();
console.log(fehler ? `${fehler} FAIL` : 'alle Wege PASS');
process.exit(fehler ? 1 : 0);
