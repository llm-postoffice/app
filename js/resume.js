// Resume: the app remembers view, filter of the list and scroll position on the device and opens there on the next start.
// `rememberable` and `startPosition` are pure (node --test); `rememberPosition` hooks into the browser.
import { adresseVon, parse } from './adressen.js';
import { setzeEinstellung } from './speicher.js';

/** Sign-in and search (its text is not kept) are not remembered; for a sheet the view below it is. */
export function rememberable(place) {
  if (place.ansicht === 'anmelden' || place.ansicht === 'suche') return null;
  if (!place.blatt) return place.adresse;
  return adresseVon({ ...place, blatt: undefined });
}

/**
 * What of the remembered position applies on start? The filter always. `address` only on a fresh start without a target of its
 * own, else `null`: then the address of the page counts. The scroll position belongs to the remembered view and also applies
 * when the page names that view already (restart after an update, page discarded by Android). `null`: nothing remembered.
 */
export function startPosition({ hash, fresh, saved }) {
  if (!parse(saved?.address)) return null;
  const resume = fresh && hash === '';
  const target = parse(hash);
  const same = Boolean(target) && rememberable(target) === saved.address;
  return { address: resume ? saved.address : null, filter: saved.filter ?? null, scroll: resume || same ? saved.scroll ?? 0 : 0 };
}

/** Saves the position after each change of view, after scrolling and when the page is left. */
export function rememberPosition({ db, place, filter, view = globalThis, doc = globalThis.document }) {
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    const address = rememberable(place());
    // With a sheet open, the scroll position still belongs to the view below it
    if (address) return setzeEinstellung(db, 'position', { address, filter: filter(), scroll: Math.round(view.scrollY ?? 0) }).catch(() => {});
    return null;
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(save, 300); };
  for (const type of ['scroll', 'popstate', 'click', 'change']) view.addEventListener(type, soon, { passive: true, capture: true });
  view.addEventListener('pagehide', save);
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') save(); });
  return save;
}
