// Gemeinsamer Weg der Ansichten zur Schreibschicht: eine Eingabe einreihen, bei einer Ablehnung das Band zeigen. Die
// Schreibschicht antwortet mit { ok: true, id }, { ok: false, fehler } (das Werkzeug nähme die Eingabe nicht an) oder
// { ok: false, pruefung } (Geheimnis oder Personendaten); sie nennt Ort und Art, nie den Wert (USI, SCH-3). Bei Personendaten
// kann der Nutzer trotzdem senden, ein Geheimnis geht nie raus.
import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { band, knopf } from './karten.js';

const countWord = (n) => (n === 2 ? t('two') : n === 3 ? t('three') : n);

/** „im Text, Zeile 2 (Zugangsdaten)“ für die ersten Funde; weitere zählt der Satz mit. */
const ort = (liste) => liste.slice(0, 3).map((hit) => `${hit.wo}${hit.zeile ? t(', line {line}', { line: hit.zeile }) : ''} (${hit.art})`).join('; ');

/** Der Satz zur Ablehnung durch die Prüfung. */
export function pruefungSatz(pruefung) {
  const g = pruefung.geheimnisse ?? [];
  if (g.length) {
    const satz = tn('The app finds a secret: {where}. It does not send it. Remove it and send again.',
      'The app finds {count} secrets: {where}. It does not send them. Remove them and send again.', g.length, { count: countWord(g.length), where: ort(g) });
    return { titel: t('Secret found'), satz };
  }
  const p = pruefung.personen ?? [];
  return { titel: t('Personal details found'), satz: t('The app finds personal details: {where}. Remove them, or send anyway if you need them here.', { where: ort(p) }) };
}

/** Das Band zu einer abgelehnten Einreihung; `trotzdem` sendet noch einmal mit freigegebenen Personendaten. */
export function ablehnungBand(r, trotzdem) {
  if (r.pruefung) {
    const { titel, satz } = pruefungSatz(r.pruefung);
    const nurPersonen = !(r.pruefung.geheimnisse ?? []).length;
    return band({ ton: nurPersonen ? 'warn' : 'fehler', symbol: nurPersonen ? 'warning-f' : 'error-f', titel, satz,
      knoepfe: nurPersonen && trotzdem ? [knopf(t('Send anyway'), { klasse: 'text', an: trotzdem })] : [] });
  }
  return band({ ton: 'fehler', symbol: 'error-f', titel: t('Not saved'), satz: `${r.fehler ?? t('The app could not save your input.')} ${t('Your input stays on this device.')}` });
}

/**
 * Baut den Platz für die Ablehnung und die Funktion, die eine Eingabe einreiht. `aufruf({ personenErlaubt })` ruft die
 * Schreibschicht; `danach(r)` läuft nur, wenn die Sendung in der Warteschlange liegt. `platz` gehört in die Ansicht.
 */
export function absender(aufruf, danach) {
  const platz = el('div', { class: 'ablehnung', role: 'status' });
  const los = async (personenErlaubt = false, knopfAus = null) => {
    platz.replaceChildren();
    if (knopfAus) knopfAus.disabled = true;
    let r;
    try { r = await aufruf({ personenErlaubt }); } catch (e) { r = { ok: false, fehler: t('Saving failed ({error}).', { error: String(e?.message ?? e) }) }; }
    if (knopfAus) knopfAus.disabled = false;
    if (r.ok) { await danach(r); return r; }
    platz.replaceChildren(ablehnungBand(r, () => los(true)));
    platz.scrollIntoView?.({ block: 'nearest' });
    return r;
  };
  return { platz, los };
}
