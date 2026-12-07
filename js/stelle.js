// Wiedereinstieg: die App merkt Ansicht, Filter in Alle und Rollstand auf dem Gerät und öffnet beim nächsten Start dort.
// `merkbar` und `startStelle` sind rein (node --test); `merkeStelle` hängt sich an den Browser.
import { adresseVon, parse } from './adressen.js';
import { setzeEinstellung } from './speicher.js';

/** Anmelden und Suche (ihr Text bleibt nicht) merkt die App nicht; von einem Blatt merkt sie die Ansicht darunter. */
export function merkbar(o) {
  if (o.ansicht === 'anmelden' || o.ansicht === 'suche') return null;
  if (!o.blatt) return o.adresse;
  return adresseVon({ ...o, blatt: undefined });
}

/**
 * Was vom Gemerkten gilt beim Start? Der Filter immer. `adresse` nur bei einem frischen Start ohne eigenes Ziel, sonst `null`:
 * dann gilt die Adresse der Seite. Der Rollstand gehört zur gemerkten Ansicht und gilt auch, wenn die Seite sie schon nennt
 * (Neustart nach einem Update, von Android verworfene Seite). `null`: nichts gemerkt.
 */
export function startStelle({ hash, frisch, gemerkt }) {
  if (!parse(gemerkt?.adresse)) return null;
  const zurueck = frisch && hash === '';
  const ziel = parse(hash);
  const selbe = Boolean(ziel) && merkbar(ziel) === gemerkt.adresse;
  return { adresse: zurueck ? gemerkt.adresse : null, filter: gemerkt.filter ?? null, rollen: zurueck || selbe ? gemerkt.rollen ?? 0 : 0 };
}

/** Merkt die Stelle nach jedem Wechsel, nach dem Rollen und beim Verlassen. */
export function merkeStelle({ db, ort, filter, fenster = globalThis, dokument = globalThis.document }) {
  let warte = null;
  const merke = () => {
    clearTimeout(warte);
    const adresse = merkbar(ort());
    // Ist ein Blatt offen, gehört der Rollstand trotzdem zur Ansicht darunter
    if (adresse) return setzeEinstellung(db, 'stelle', { adresse, filter: filter(), rollen: Math.round(fenster.scrollY ?? 0) }).catch(() => {});
    return null;
  };
  const bald = () => { clearTimeout(warte); warte = setTimeout(merke, 300); };
  for (const ereignis of ['scroll', 'popstate', 'click', 'change']) fenster.addEventListener(ereignis, bald, { passive: true, capture: true });
  fenster.addEventListener('pagehide', merke);
  dokument.addEventListener('visibilitychange', () => { if (dokument.visibilityState === 'hidden') merke(); });
  return merke;
}
