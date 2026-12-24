// Dateien anhängen: der Knopf „Datei anhängen“ öffnet die Dateiauswahl des Systems, darunter steht die Liste der gewählten Dateien mit Größe und Entfernen. Die Dateien liegen als Base64 im
// Entwurf `anhaenge/SCHLÜSSEL` auf dem Gerät, damit Zurück, Neuladen und das Beenden der App sie nicht kosten. Prüfen und
// Annehmen macht anhaenge.js (nimmAuf): zu groß, doppelter Name, Hinweis über 300 KiB; ein Foto kodiert
// verkleinern.js (bereiteVor) immer neu, ein PNG über 1 MiB auch; kein Bild kommt mit Ortsangabe in den Entwurf.
import { el } from './dom.js';
import { ANHANG_MAX, BILD_QUELLE_MAX, basisZuBytes, bereiteVor, groessenWort, nimmAuf, wirdUmkodiert } from './anhaenge.js';
import { verkleinereBild } from './verkleinern.js';
import { knopf } from './karten.js';
import { liesEntwurf, speichereEntwurf } from './entwuerfe.js';

// Beim Zurückkehren aus der Dateiauswahl zeichnet die App die Ansicht oft neu (Abgleich, neue Fassung, Wiederherstellung). Das
// change-Ereignis läuft dann noch am alten, ausgehängten Feld. Darum merkt sich das Modul je Entwurfsschlüssel das neueste Formular;
// wer fertig gewählt und gesichert hat, sagt ihm, den Entwurf neu zu lesen.
const neueste = new Map();

/** Der Schlüssel des Entwurfs der Anhänge zu einem Entwurf. */
export const anhangSchluessel = (schluesselDesEntwurfs) => `anhaenge/${schluesselDesEntwurfs}`;

/**
 * Baut den Anhangsteil eines Formulars. `schluessel` ist der Schlüssel des Texteentwurfs der Ansicht; `gesperrt` sperrt den
 * Knopf (keine Schreibschicht); `verkleinere` verkleinert zu große Bilder. Ergebnis: `platz` (in die Ansicht setzen), `liste()` (die Anhänge für die
 * Schreibschicht), `leer()`.
 */
export async function anhangWahl(k, schluessel, { gesperrt = false, nach = null, verkleinere = verkleinereBild } = {}) {
  const key = anhangSchluessel(schluessel);
  let liste = [];
  let lesung = 0;
  const standard = `Bis ${groessenWort(ANHANG_MAX)} je Datei; Fotos verkleinert die App.`;
  const meldung = el('p', { class: 'neben', role: 'status' }, standard);
  const zeilen = el('ul', { class: 'gewaehlt' });
  const eingabe = el('input', { type: 'file', multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  // Ein Entwurf aus einer Fassung bis 20261224.03 kann ein Foto samt Ortsangabe enthalten: was `clean` nicht trägt, geht einmal
  // durch bereiteVor, und der Entwurf merkt sich das Ergebnis
  const saeubere = async (anhaenge) => {
    if (anhaenge.every((a) => a.clean)) return { sauber: anhaenge, fehler: [] };
    const sauber = [];
    const fehler = [];
    for (const a of anhaenge) {
      if (a.clean) { sauber.push(a); continue; }
      const b = await bereiteVor({ name: a.name, typ: a.typ, groesse: a.groesse, bytes: basisZuBytes(a.daten) }, verkleinere);
      if (b.ok) sauber.push({ ...a, name: b.name, typ: b.typ, groesse: b.groesse, daten: b.daten, clean: true }); else fehler.push(b.fehler);
    }
    await speichereEntwurf(k.db, key, { anhaenge: sauber }, sauber.length === 0, k.jetzt());
    return { sauber, fehler };
  };
  const lade = async () => {
    const nr = ++lesung;
    const gemerkt = await liesEntwurf(k.db, key);
    const { sauber, fehler } = await saeubere(gemerkt?.anhaenge ?? []);
    if (nr !== lesung) return;   // ein neueres Lesen oder eine eigene Änderung gilt
    liste = sauber;
    if (fehler.length) { meldung.textContent = fehler.join(' '); meldung.setAttribute('class', 'neben fehler'); }
    zeichne();
  };
  const ich = { lade };
  neueste.set(key, ich);   // vor dem ersten Lesen eintragen, damit eine Wahl währenddessen dieses Formular erreicht
  // Ein Formular, das nicht mehr das neueste ist, meldet sein Ergebnis dem neuesten, das den Entwurf neu liest
  const meldeWeiter = () => { const n = neueste.get(key); if (n && n !== ich) return n.lade(); };
  const sichern = async () => { await speichereEntwurf(k.db, key, { anhaenge: liste }, liste.length === 0, k.jetzt()); await meldeWeiter(); };

  const zeichne = () => {
    zeilen.replaceChildren(...liste.map((a) => {
      const weg = knopf('Entfernen', { klasse: 'text', an: () => { liste = liste.filter((x) => x !== a); meldung.textContent = `${a.name} ist entfernt.`; zeichne(); sichern(); } });
      weg.setAttribute('aria-label', `${a.name} entfernen`);
      return el('li', {}, el('span', { class: 'gewaehlt-name' }, el('b', {}, a.name), el('span', {}, a.vorher ? `verkleinert von ${groessenWort(a.vorher)} auf ${groessenWort(a.groesse)}` : groessenWort(a.groesse))), weg);
    }));
    nach?.(liste);
  };

  eingabe.addEventListener('change', async () => {
    lesung++;   // ein noch laufendes Lesen des Entwurfs darf diese Wahl nicht überschreiben
    const hinweise_ = [];
    const fehler_ = [];
    const gewaehlt = [...(eingabe.files ?? [])];
    // Sofort sagen, dass geladen wird: das Lesen und Umwandeln großer Dateien dauert
    if (gewaehlt.length) {
      meldung.textContent = gewaehlt.length === 1 ? `${gewaehlt[0].name} wird geladen …` : `${gewaehlt.length} Dateien werden geladen …`;
      meldung.setAttribute('class', 'neben');
    }
    for (const f of gewaehlt) {
      if (f.size <= BILD_QUELLE_MAX && wirdUmkodiert(f.name, f.type, f.size)) { meldung.textContent = `${f.name} wird verkleinert …`; meldung.setAttribute('class', 'neben'); }
      let b;
      try { b = await bereiteVor({ name: f.name, typ: f.type, groesse: f.size, blob: f }, verkleinere); } catch { fehler_.push(`${f.name} lässt sich nicht lesen. Wähle sie noch einmal.`); continue; }
      if (!b.ok) { fehler_.push(b.fehler); continue; }
      const r = nimmAuf(liste, { name: b.name, groesse: b.groesse, typ: b.typ, daten: b.daten, vorher: b.vorher, clean: true });
      if (r.ok) { liste = r.liste; if (r.hinweis) hinweise_.push(r.hinweis); } else fehler_.push(r.fehler);
    }
    eingabe.value = '';
    meldung.textContent = [...fehler_, ...hinweise_].join(' ') || standard;
    meldung.setAttribute('class', fehler_.length ? 'neben fehler' : 'neben');
    zeichne();
    await sichern();
  });

  const waehlen = knopf('Datei anhängen', { klasse: 'tonal', symbol: 'attach_file', gesperrt, an: () => eingabe.click() });
  const platz = el('div', { class: 'anhangwahl' }, waehlen, eingabe, zeilen, meldung);
  await lade();   // zeichnet die Liste (und ruft `nach`) einmal mit dem gelesenen Entwurf
  return { platz, liste: () => liste, leer: () => { liste = []; zeichne(); return sichern(); } };
}
