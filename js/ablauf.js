// Abnahme Schritt für Schritt: ein Schritt je Bildschirm mit Aktion, Befehl, Erwartetem und vier Urteilen, ein Blatt für den
// Satz bei FAIL, BLOCKED und SKIP, und das Ergebnis vor dem Senden. Die Urteile liegen als Entwurf auf dem Gerät
// (entwuerfe.js) und überstehen Zurück, Neuladen und das Ende der App; gesendet wird mit **Antwort senden** über die
// Schreibschicht (schreiben.js), zehn Sekunden Rückgängig, bei FAIL mit dem Folgeauftrag im selben Commit.
import { el, ico } from './dom.js';
import { t, tn } from './i18n.js';
import { abnahmeSchritte, hostsVon } from './welt.js';
import { projektDes } from './zustand.js';
import { sichtbar } from './urteil.js';
import { URTEILE } from './ansichtstexte.js';
import { ergebnisVon, naechsterOffen, einzeilig } from './abnahme.js';
import { band, feld, knopf, linkKnopf, platz } from './karten.js';
import { ohneStand } from './ansichten.js';
import { eintragsZeile } from './eintrag.js';
import { liesEntwurf, schluessel, speichereEntwurf } from './entwuerfe.js';
import { idMitStrich } from './format.js';
import { kannSenden, SENDEN_FEHLT } from './schreiben.js';
import { absender } from './absenden.js';

const WOERTER = ['PASS', 'FAIL', 'BLOCKED', 'SKIP'];
const SATZ_FRAGE = { FAIL: t('What did you see?'), BLOCKED: t('What stopped you?'), SKIP: t('Why are you skipping this step?') };
const SATZ_HINWEIS = { FAIL: t('One sentence is enough. It goes into the follow-up task.'), BLOCKED: t('One sentence is enough. It goes into the follow-up task.'), SKIP: t('One sentence is enough. It goes into the result.') };

/** Die Urteile dieses Geräts zu einer Abnahme: { schritte: { N: { wort, satz } }, anmerkung }. */
export async function ladeUrteile(k, id) {
  const d = await liesEntwurf(k.db, schluessel.urteil(id));
  return { schritte: d?.schritte ?? {}, anmerkung: d?.anmerkung ?? '' };
}

/** Speichert die Urteile; sind keine und keine Anmerkung mehr da, verschwindet der Entwurf. */
export async function speichereUrteile(k, id, u) {
  const leer = !Object.keys(u.schritte).length && !String(u.anmerkung ?? '').trim();
  await speichereEntwurf(k.db, schluessel.urteil(id), { schritte: u.schritte, anmerkung: u.anmerkung ?? '' }, leer, k.jetzt());
}

function nichtGefunden(titel, satz) {
  return { inhalt: [platz({ bild: 'blau', symbol: 'search_off-f', titel, saetze: [satz], knoepfe: [linkKnopf(t('To Waiting'), '#wartet')] })] };
}

function eintragOderLeer(welt, z, k, o) {
  const platzhalter = ohneStand(welt, z, k, { geladen: t('Loading acceptance test'), nichtGeladen: t('Acceptance test not loaded') });
  if (platzhalter) return { fertig: { inhalt: platzhalter } };
  const e = welt.eintraege.get(o.id);
  if (!e || e.head.get('Kind') !== 'test') {
    return { fertig: nichtGefunden(t('Acceptance test not found'), t('No acceptance test with the ID {id} is on this device. Sync in More.', { id: idMitStrich(o.id) })) };
  }
  return { e };
}

/** Ansicht Schritt: ein Schritt der Abnahme mit den vier Urteilen. */
export async function schrittAnsicht(welt, z, k, o) {
  const { e, fertig } = eintragOderLeer(welt, z, k, o);
  if (fertig) return fertig;
  const a = abnahmeSchritte(e);
  const s = a.schritte.find((x) => x.n === o.schritt);
  if (!s) return nichtGefunden(t('Step not found'), t('The acceptance test {id} has steps 1 to {n}.', { id: idMitStrich(e.id), n: a.schritte.length }));
  const u = await ladeUrteile(k, e.id);
  const offen = a.offen.some((x) => x.n === s.n);
  const beurteilt = a.offen.filter((x) => u.schritte[x.n]?.wort).length;
  const host = hostsVon(e)[0];
  const gewaehlt = u.schritte[s.n]?.wort ?? null;
  const teile = [
    eintragsZeile(t('Acceptance test'), e.id),
    el('h2', { class: 'titel-gross' }, t('Step {n} of {total}', { n: s.n, total: a.schritte.length })),
    el('p', { class: 'neben' }, `${t('{n} of {total} judged', { n: beurteilt, total: a.offen.length })}${host ? `, ${t('on {host}', { host })}` : ''}`),
    el('h2', {}, t('Action')), el('p', {}, sichtbar(s.title, true)),
  ];
  if (s.lines.length) teile.push(el('h2', {}, t('Command')), el('code', { class: 'befehl' }, sichtbar(s.lines.join('\n'))));
  if (s.expect) teile.push(el('h2', {}, t('Expected')), el('p', { class: 'erwartet' }, sichtbar(s.expect, true)));
  if (!offen) {
    teile.push(band({ ton: 'ok', symbol: 'check_circle-f', satz: t('This step got {verdict} in an earlier round and no longer counts.', { verdict: a.ergebnisse.get(s.n) }) }),
      linkKnopf(t('Back to the acceptance test'), `#eintrag/${e.id}`, { klasse: 'tonal' }));
    return { inhalt: teile };
  }
  const weiter = async (urteile) => {
    const naechster = naechsterOffen(a.offen, urteile.schritte, s.n);
    k.ersetze(naechster ? `#eintrag/${e.id}/schritt/${naechster.n}` : `#eintrag/${e.id}/ergebnis`);
  };
  teile.push(el('h2', {}, t('Your verdict')), el('div', { class: 'urteile', role: 'group', 'aria-label': t('Your verdict') }, WOERTER.map((w) => {
    const d = URTEILE[w];
    const b = el('button', { type: 'button', class: `tonal v ${d.rolle}`, 'data-urteil': w, 'aria-pressed': gewaehlt === w ? 'true' : 'false' },
      ico(d.symbol), el('b', {}, w), el('span', {}, d.bedeutung));
    b.addEventListener('click', async () => {
      if (w === 'PASS') {
        const neu = { ...u, schritte: { ...u.schritte, [s.n]: { wort: 'PASS' } } };
        await speichereUrteile(k, e.id, neu);
        weiter(neu);
      } else {
        k.gehe(`#eintrag/${e.id}/schritt/${s.n}/${w.toLowerCase()}`);
      }
    });
    return b;
  })));
  teile.push(el('p', { class: 'neben' }, t('For FAIL, BLOCKED and SKIP you add one sentence.')));
  if (gewaehlt && gewaehlt !== 'PASS') {
    teile.push(el('p', {}, el('strong', {}, `${gewaehlt}: `), einzeilig(u.schritte[s.n].satz)));
  }
  teile.push(el('p', { class: 'neben' }, t('The verdicts stay on this device until you send the answer.')));
  return { inhalt: teile, titel: t('Step {n}', { n: s.n }) };
}

/** Blatt Satz: warum FAIL, BLOCKED oder SKIP; ohne Satz gibt es kein Urteil (das Werkzeug verlangt ihn). */
export async function satzBlatt(welt, k, o, schliessen) {
  const e = welt.eintraege.get(o.id);
  if (!e) return { koerper: [el('p', {}, t('The acceptance test is not on this device.'))], knoepfe: [knopf(t('Close'), { klasse: 'text', an: schliessen })] };
  const a = abnahmeSchritte(e);
  const u = await ladeUrteile(k, e.id);
  const vorher = u.schritte[o.schritt];
  const box = el('textarea', { name: 'satz', rows: 3, autocapitalize: 'sentences' });
  box.value = vorher?.wort === o.wort ? vorher.satz ?? '' : '';
  const feldBauen = (fehler) => feld({ beschriftung: SATZ_FRAGE[o.wort], steuerung: box, hinweis: SATZ_HINWEIS[o.wort], fehler });
  let f = feldBauen(null);
  const koerper = [f];
  const speichern = knopf(t('Save'), { klasse: 'gefuellt', an: async () => {
    if (!box.value.trim()) {
      const neu = feldBauen(t('Add one sentence.'));
      f.replaceWith(neu); f = neu; box.focus();
      return;
    }
    const neu = { ...u, schritte: { ...u.schritte, [o.schritt]: { wort: o.wort, satz: box.value.trim() } } };
    await speichereUrteile(k, e.id, neu);
    const naechster = naechsterOffen(a.offen, neu.schritte, o.schritt);
    k.schliesseUndGehe(naechster ? `#eintrag/${e.id}/schritt/${naechster.n}` : `#eintrag/${e.id}/ergebnis`);
  } });
  return { koerper, knoepfe: [knopf(t('Cancel'), { klasse: 'text', an: schliessen }), speichern], symbol: URTEILE[o.wort].symbol, rolle: URTEILE[o.wort].rolle };
}

const chipWort = (w, n) => el('span', { class: `chip-zst ${URTEILE[w].rolle}` }, ico(URTEILE[w].symbol), el('span', {}, `${n} ${w}`));

/** Ansicht Ergebnis: Gesamturteil, Zählung, was nicht PASS ist, alle Schritte zum Ändern und die Anmerkung. */
export async function ergebnisAnsicht(welt, z, k, o) {
  const { e, fertig } = eintragOderLeer(welt, z, k, o);
  if (fertig) return fertig;
  const a = abnahmeSchritte(e);
  const u = await ladeUrteile(k, e.id);
  const r = ergebnisVon({ schritte: a.schritte, offen: a.offen, fruehere: a.ergebnisse, urteile: u.schritte, anmerkung: u.anmerkung });
  const teile = [eintragsZeile(t('Acceptance test'), e.id)];
  if (r.fehler) {
    teile.push(band({ ton: 'fehler', symbol: 'error-f', titel: t('The answer is not complete yet'), satz: r.fehler, knoepfe: [linkKnopf(t('To the steps'), `#eintrag/${e.id}`)] }));
    return { inhalt: teile };
  }
  const rolle = r.verdict === 'PASS' ? 's-ok' : 's-fehler';
  const ziele = projektDes(e);
  const chips = ['PASS', 'FAIL', 'BLOCKED', 'SKIP'].filter((w) => r.zaehlung[w]).map((w) => chipWort(w, r.zaehlung[w]));
  teile.push(el('section', { class: `ergebnis ${rolle}`, 'aria-label': t('Result') },
    el('p', { class: 'gesamt' }, ico(r.verdict === 'PASS' ? 'check_circle-f' : 'cancel-f'), t('Overall: {verdict}', { verdict: r.verdict })),
    el('p', {}, r.satz), chips.length ? el('div', { class: 'chips-reihe' }, chips) : null,
    r.folge.follow_up ? el('p', {}, ziele ? t('On sending, the app creates a follow-up task for {project}.', { project: ziele }) : t('On sending, the app creates a follow-up task.')) : null));
  if (r.nichtPass.length) {
    teile.push(el('h2', {}, t('What is not PASS')), el('ul', { class: 'fall-liste' }, r.nichtPass.map((s) => el('li', {},
      el('span', { class: `chip-zst ${URTEILE[s.wort].rolle}` }, ico(URTEILE[s.wort].symbol), el('span', {}, s.wort)),
      el('p', { class: 'neben' }, `${t('Step {n}', { n: s.n })} · ${s.titel}`), s.satz ? el('p', { class: 'satz' }, s.satz) : null))));
  }
  const liste = el('ul', { class: 'schritte' }, a.offen.map((s) => {
    const w = u.schritte[s.n]?.wort;
    const d = w ? URTEILE[w] : null;
    return el('li', {}, el('a', { class: 'schritt', href: `#eintrag/${e.id}/schritt/${s.n}` }, el('span', { class: 'nr' }, String(s.n)),
      el('span', { class: 'was' }, sichtbar(s.title, true)),
      d ? el('span', { class: `urteil ${d.rolle}` }, ico(d.symbol), w) : el('span', { class: 'urteil offen s-neutral' }, ico('schedule'), t('open'))));
  }));
  teile.push(el('details', {}, el('summary', {}, tn('Show the step', 'Show all {n} steps', a.offen.length)), el('p', { class: 'neben' }, t('Tap a step to change the verdict.')), liste));
  const an = el('textarea', { name: 'anmerkung', rows: 2, autocapitalize: 'sentences' });
  an.value = u.anmerkung;
  an.addEventListener('input', async () => { u.anmerkung = an.value; await speichereUrteile(k, e.id, u); });
  teile.push(feld({ beschriftung: t('Remark (optional)'), steuerung: an }));
  const gesperrt = !kannSenden(k);
  const { platz: ablehnung, los } = absender(
    (opt) => k.schreiben.urteilSenden(e.id, { text: r.text, entwurf: { schluessel: schluessel.urteil(e.id), wert: { schritte: u.schritte, anmerkung: u.anmerkung ?? '' } }, ...opt }),
    () => k.ersetze('#wartet'));
  teile.splice(1, 0, ablehnung);   // oben, damit eine Ablehnung ohne Suchen im Blick ist
  const senden = knopf(t('Send answer'), { klasse: 'gefuellt', gesperrt, an: (ev) => los(false, ev.currentTarget) });
  senden.dataset.handlung = 'abnahme';
  return { inhalt: teile, aktion: gesperrt ? [senden, el('p', { class: 'neben satz' }, SENDEN_FEHLT)] : [senden], titel: t('Result') };
}
