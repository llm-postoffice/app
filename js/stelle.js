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

/** Wohin führt der Start? `null`: dahin, wohin die Adresse zeigt. Nur ein frischer Start ohne eigenes Ziel kehrt zurück. */
export function startStelle({ hash, frisch, gemerkt }) {
  if (!frisch || hash !== '' || !parse(gemerkt?.adresse)) return null;
  return gemerkt;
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
