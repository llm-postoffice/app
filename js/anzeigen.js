// Zeigt eine Ansicht: obere Leiste, Navigationsleiste mit Plakette, Inhalt, Aktionsleiste und Blatt. Die Ansicht rechnet sich
// aus der Welt (welt.js, aus den Dateien auf dem Gerät) und dem Zustand des Abgleichs; geladen wird bei jedem Zeichnen neu, weil
// die Datenbank die Quelle der Wahrheit ist. Ein Zeichnen, das ein neueres überholt, wird verworfen.
import { BEREICHE, blattTitelVon, hatZurueck, titelVon } from './adressen.js';
import { el, ico, noteDrawn, replaceKeepingInput, replaceKeepingOpen } from './dom.js';
import { abnahmen, eingang, ideen, sucheAnsicht, wartet } from './ansichten.js';
import { bearbeitenBlatt } from './bearbeiten.js';
import { antwortBlatt, einsortierenBlatt, eintragAnsicht } from './eintrag.js';
import { ergebnisAnsicht, satzBlatt, schrittAnsicht } from './ablauf.js';
import { erfassenAnsicht } from './erfassen.js';
import { anmeldenAnsicht } from './anmelden.js';
import { formAnsicht, leaveForm } from './formview.js';
import { alleAnsicht, auswahlBlatt } from './uebersicht.js';
import { geraetBlatt, mehrAnsicht } from './mehr.js';
import { schlangeAnsicht } from './schlange.js';
import { ladeWelt, zaehler } from './welt.js';
import { knopf, platz } from './karten.js';

const $ = (id) => document.getElementById(id);

// Datenbank, Steuerung und Navigation setzt app.js, ehe die erste Ansicht erscheint.
let k = null;
let nummer = 0;
let shown = '';   // the address whose view is in #inhalt
let page = '';    // the same without its sheet: drawing this page again keeps what the user did in it
let sucheText = '';
export const setzeKontext = (kontext) => { k = kontext; };
export const suchText = () => sucheText;
export const setzeSuchText = (t) => { sucheText = t; };

/** Tippt der Nutzer gerade in ein Feld der Seite? Dann zeichnet ein automatisches Neuzeichnen nichts neu. */
const tippt = () => {
  const a = document.activeElement;
  return Boolean(a && a.matches?.('input:not([type=checkbox]):not([type=radio]), textarea, select') && a.closest('main, #blatt'));
};

function kopf(o, angemeldet) {
  $('titel').textContent = titelVon(o);
  $('titel').hidden = o.ansicht === 'suche';
  $('suchfeld').hidden = o.ansicht !== 'suche';
  $('zurueck').hidden = !(hatZurueck(o) || (o.ansicht === 'anmelden' && angemeldet && (history.state?.tiefe ?? 0) > 0));
  $('suchen').hidden = !BEREICHE.includes(o.ansicht);
  $('leiste').hidden = o.ansicht === 'anmelden' && !angemeldet;
  for (const a of document.querySelectorAll('#leiste a')) {
    if (a.dataset.bereich === o.bereich) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

function plakette(welt) {
  const n = zaehler(welt).fuerDich;
  const p = $('plakette');
  p.hidden = !n;
  p.textContent = n > 99 ? '99+' : String(n);
  p.parentElement.parentElement.setAttribute('aria-label', n ? `Wartet, ${n} für dich` : 'Wartet');
}

async function ansicht(o, welt, z) {
  switch (o.ansicht) {
    case 'wartet': return { inhalt: wartet(welt, z, k) };
    case 'alle': return { inhalt: alleAnsicht(welt, z, k) };
    case 'abnahmen': return { inhalt: abnahmen(welt, z, k) };
    case 'eingang': return { inhalt: eingang(welt, z, k) };
    case 'ideen': return { inhalt: ideen(welt, z, k) };
    case 'suche': return { inhalt: sucheAnsicht(welt, z, k, sucheText) };
    case 'schlange': return { inhalt: schlangeAnsicht(welt, z, k) };
    case 'eintrag': return eintragAnsicht(welt, z, k, o);
    case 'schritt': return schrittAnsicht(welt, z, k, o);
    case 'ergebnis': return ergebnisAnsicht(welt, z, k, o);
    case 'formular': return formAnsicht(welt, z, k, o);
    case 'erfassen': return erfassenAnsicht(welt, z, k);
    case 'mehr': return { inhalt: await mehrAnsicht(welt, z, k) };
    case 'anmelden': return anmeldenAnsicht(k, { fertig: () => k.nachAnmeldung() });
    default: return { inhalt: [] };
  }
}

/** Was die App zeigt, wenn eine Ansicht nicht gezeichnet werden kann: ein Satz, Neu laden und die Fehlermeldung unter Einzelheiten. */
export function fehlerInhalt(fehler, neuLaden = () => globalThis.location?.reload()) {
  return [platz({
    bild: 'warn', titel: 'Diese Ansicht lässt sich nicht zeigen',
    saetze: ['Deine Eingaben und die Warteschlange bleiben auf diesem Gerät. Lade die App neu; hilft das nicht, melde den Fehler mit den Einzelheiten.'],
    knoepfe: [knopf('Neu laden', { klasse: 'tonal', an: () => neuLaden() })],
    einzelheiten: String(fehler?.message ?? fehler).slice(0, 500),
  })];
}

// These show a draft from the database, or apply a choice at once: they restore themselves, and carrying their input over
// would bring a discarded draft back.
const RESTORES_ITSELF = new Set(['erfassen', 'ergebnis', 'formular', 'antworten', 'einsortieren', 'auswahl']);

/** The one place that puts a view or a sheet on screen. `again` says that `box` already shows this very one. */
function put(box, children, name, again) {
  if (!again) { box.replaceChildren(...children); noteDrawn(box); return; }
  (RESTORES_ITSELF.has(name) ? replaceKeepingOpen : replaceKeepingInput)(box, children);
}

let sheetMemory = {};   // belongs to the sheet on screen and survives its redraws

async function blatt(o, welt, mein, automatic) {
  const b = $('blatt');
  const titel = blattTitelVon(o);
  if (!titel) { if (b.open) b.close(); return; }
  const schliessen = () => b.close();
  const sheet = JSON.stringify(o);   // step and verdict belong to it: the sentence for one step never moves to another
  const onScreen = () => b.open && b.dataset.sheet === sheet;
  const memory = onScreen() ? sheetMemory : {};
  let r;
  if (o.blatt === 'antworten') r = await antwortBlatt(welt, k, o, schliessen);
  else if (o.blatt === 'einsortieren') r = await einsortierenBlatt(welt, k, o, schliessen);
  else if (o.blatt === 'bearbeiten') r = await bearbeitenBlatt(welt, k, o, schliessen, memory);
  else if (o.blatt === 'satz') r = await satzBlatt(welt, k, o, schliessen);
  else if (o.blatt === 'auswahl') r = auswahlBlatt(welt, k, o, schliessen);
  else r = await geraetBlatt(k, schliessen);
  if (mein !== nummer) return;   // inzwischen hat eine neuere Anzeige begonnen
  if (automatic && onScreen() && tippt()) return;   // a field of this sheet got the focus while it was being built
  $('blatt-titel').replaceChildren(...(r.symbol ? [el('span', { class: r.rolle }, ico(r.symbol))] : []), titel);
  // A redraw of the sheet on screen keeps sections and unsaved input as the user left them; a newly opened sheet starts fresh.
  put($('blatt-koerper'), r.koerper.filter(Boolean), o.blatt, onScreen());
  b.dataset.sheet = sheet;
  sheetMemory = memory;
  r.onShown?.();
  $('blatt-knoepfe').replaceChildren(...r.knoepfe);
  b.className = `blatt ${r.klasse ?? ''}`.trim();
  if (!b.open) b.showModal();   // Fokus auf das erste bedienbare Feld, keine Tastatur ohne Berührung (UEI-4)
}

/** Zeigt die Ansicht `o` (Ergebnis von parse in adressen.js). `automatisch` heißt: nicht vom Nutzer ausgelöst. */
export async function anzeigen(o, { automatisch = false } = {}) {
  if (automatisch && tippt()) return;
  const mein = ++nummer;
  const view = JSON.stringify(o);
  // A field may get the focus while this redraw waits. Only the view on screen is left alone: a navigation that an automatic
  // redraw has overtaken still has to appear.
  const keepsField = () => automatisch && shown === view && tippt();
  const angemeldet = Boolean(await k.steuerung.anmeldung());
  if (mein !== nummer) return;
  if (!angemeldet && o.ansicht !== 'anmelden') { k.ersetze('#anmelden'); return; }
  try {
    kopf(o, angemeldet);
    const welt = await ladeWelt(k.db, k.jetzt());
    const z = k.steuerung.zustand;
    const r = await ansicht(o, welt, z);
    if (mein !== nummer) return;
    // Only now: a redraw of the form that was overtaken may have opened it again meanwhile
    if (o.ansicht !== 'formular') leaveForm();
    document.title = 'LLM-Post';
    if (r.titel) $('titel').textContent = r.titel;
    plakette(welt);
    if (keepsField()) return;
    const below = JSON.stringify({ ...o, blatt: undefined, wort: undefined, welche: undefined });
    put($('inhalt'), r.inhalt.flat().filter(Boolean), o.ansicht, page === below);
    shown = view;
    page = below;
    const aktion = $('aktion');
    aktion.hidden = !r.aktion;
    aktion.replaceChildren(...(r.aktion ?? []));
    await blatt(o, welt, mein, automatisch);
  } catch (e) {
    if (mein !== nummer || keepsField()) return;
    shown = '';
    page = '';
    $('inhalt').replaceChildren(...fehlerInhalt(e));
    $('aktion').hidden = true;
    $('aktion').replaceChildren();
    if ($('blatt').open) $('blatt').close();
  }
}
