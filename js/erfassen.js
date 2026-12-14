// Erfassen: ein Eintrag von Hand (Auftrag, Bug, Idee, Notiz, Nachricht). Das Formular merkt sich jede Eingabe als Entwurf auf
// dem Gerät (UEI-6). **Eintrag anlegen** reiht den Eintrag über die Schreibschicht ein (schreiben.js): Titel und Text gehen
// vorher durch die Prüfung auf Geheimnisse und Personendaten, der Hinweis bietet zehn Sekunden Rückgängig an, danach geht er
// raus. Fehlt die Schreibschicht (Tests), ist der Knopf gesperrt und ein Satz sagt warum.
import { el } from './dom.js';
import { t } from './i18n.js';
import { artVon } from './ansichtstexte.js';
import { auswahl, chipAuswahl, feld, knopf } from './karten.js';
import { liesEntwurf, schluessel, speichereEntwurf } from './entwuerfe.js';
import { kannSenden, SENDEN_FEHLT } from './schreiben.js';
import { absender } from './absenden.js';
import { anhangWahl } from './anhangwahl.js';

const ARTEN = ['task', 'bug', 'idea', 'note', 'message'];
// The form asks for a text for these kinds. Without one the entry can still go out, with the label needs-text: it asks the
// session that takes it to fill the text in from the context instead of asking back.
const NEEDS_TEXT = ['task', 'bug', 'idea'];
const VORGABE = { art: 'task', titel: '', an: '', text: '', rang: '2', dringend: false };

/** Prüft die Eingaben; Ergebnis { ok } oder { fehler: { feld: Satz } }. Der Titel hat 1 bis 120 Zeichen in einer Zeile, eine Nachricht braucht einen Text,
 *  Auftrag, Bug und Idee auch, außer mit `withoutText` (Ohne Text senden). */
export function pruefeEintrag(w, { withoutText = false } = {}) {
  const fehler = {};
  const titel = String(w.titel ?? '').trim();
  if (!titel) fehler.titel = t('Enter a title.');
  else if (titel.length > 120) fehler.titel = t('The title has {n} characters; at most 120 are allowed.', { n: titel.length });
  else if (/[\r\n]/.test(titel)) fehler.titel = t('The title must be on one line.');
  const empty = !String(w.text ?? '').trim();
  if (empty && w.art === 'message') fehler.text = t('A message needs a text.');
  else if (empty && !withoutText && NEEDS_TEXT.includes(w.art)) fehler.text = t('Write a text, or send without text.');
  return Object.keys(fehler).length ? { fehler } : { ok: true };
}

/** Ob der Entwurf noch der Vorgabe entspricht; dann wird er gelöscht. */
export const istLeer = (w) => !w.titel.trim() && !w.text.trim() && !w.an && w.art === VORGABE.art && w.rang === VORGABE.rang && !w.dringend;

/** Scrolls `row` into sight above the bottom bar: the bar is sticky, so scrollIntoView counts what it covers as visible. */
function reveal(row) {
  if (!row?.scrollIntoView) return;
  row.scrollIntoView({ block: 'nearest' });   // moves nothing when the row is on screen
  const bars = globalThis.document?.querySelector('.boden');
  const covered = bars?.getBoundingClientRect ? row.getBoundingClientRect().bottom - bars.getBoundingClientRect().top : 0;
  if (covered > 0) globalThis.scrollBy(0, covered);
}

/** Die Ansicht Erfassen und ihre Aktionsleiste. */
export async function erfassenAnsicht(welt, _z, k) {
  const w = { ...VORGABE, ...((await liesEntwurf(k.db, schluessel.erfassen)) ?? {}) };
  delete w.schluessel; delete w.zeit;
  // Entwurf verwerfen: der Knopf steht rechts von Anlegen und nur da, wo etwas im Entwurf steht (Text, Wahl oder Anhänge)
  let angehaengt = 0;
  const verwerfen = knopf(t('Discard draft'), { klasse: 'text', gesperrt: !kannSenden(k), an: async () => { globalThis.document?.activeElement?.blur?.(); await k.schreiben.verwirfEntwurf(schluessel.erfassen); } });
  verwerfen.dataset.handlung = 'entwurf-verwerfen';
  const zeigeVerwerfen = () => { verwerfen.hidden = istLeer(w) && !angehaengt; };
  zeigeVerwerfen();
  const sichern = () => { zeigeVerwerfen(); return speichereEntwurf(k.db, schluessel.erfassen, { ...w }, istLeer(w), k.jetzt()); };
  const titelFeld = (fehler) => {
    const i = el('input', { type: 'text', name: 'titel', autocomplete: 'off', autocapitalize: 'sentences', maxlength: 200, placeholder: t('One sentence that says what it is about'), 'aria-invalid': fehler ? 'true' : false });
    i.value = w.titel;
    i.addEventListener('input', () => { w.titel = i.value; sichern(); });
    return feld({ beschriftung: t('Title'), steuerung: i, fehler });
  };
  let titel = titelFeld(null);
  const an = auswahl({
    name: 'an', wert: w.an,
    gruppen: [{ titel: t('Inbox'), optionen: [{ wert: '', text: t('Inbox, I will sort it later') }] },
      { titel: t('To you'), optionen: [{ wert: 'user', text: t('To you (idea collection)') }] },
      ...(welt.projektNamen.length ? [{ titel: t('Projects ({n})', { n: welt.projektNamen.length }), optionen: welt.projektNamen.map((p) => ({ wert: p, text: p })) }] : [])],
  });
  an.addEventListener('change', () => { w.an = an.value; w.anAuto = false; sichern(); });
  const textFeld = (fehler) => {
    const asks = NEEDS_TEXT.includes(w.art);
    const ta = el('textarea', { name: 'text', rows: 3, autocapitalize: 'sentences', placeholder: asks ? t('What do you expect, and where did you notice it?') : false, 'aria-invalid': fehler ? 'true' : false });
    ta.value = w.text;
    const field = feld({ beschriftung: w.art === 'note' ? t('Text (optional)') : t('Text'), steuerung: ta, fehler });
    // After the hint the way out stands right under the field, and only as long as the field is empty
    let way = null;
    if (fehler && asks) {
      const skip = knopf(t('Send without text'), { klasse: 'text', an: (ev) => create(ev.currentTarget, true) });
      skip.dataset.handlung = 'anlegen-ohne-text';
      way = el('div', { class: 'zeilenknoepfe nach-feld' }, skip);
    }
    ta.addEventListener('input', () => { w.text = ta.value; if (way) way.hidden = Boolean(ta.value.trim()); sichern(); });
    return way ? el('div', {}, field, way) : field;
  };
  let text = textFeld(null);
  const arten = chipAuswahl({
    name: 'art', arten: true, wert: w.art,
    optionen: ARTEN.map((a) => ({ wert: a, klasse: artVon(a).klasse, symbol: artVon(a).symbol, text: artVon(a).wort })),
  });
  arten.addEventListener('change', (e) => {
    w.art = e.target.value;
    // Eine Idee ohne Adresse läge im Eingang statt in der Ideensammlung (N3): bei Idee ist An dich vorbelegt
    // Nur was die App selbst vorbelegt hat (anAuto), nimmt sie beim Wechsel weg; eine eigene Wahl bleibt
    if (w.art === 'idea' && !w.an) { w.an = 'user'; w.anAuto = true; an.value = 'user'; }
    else if (w.art !== 'idea' && w.an === 'user' && w.anAuto) { w.an = ''; an.value = ''; w.anAuto = false; }
    else if (w.art !== 'idea') w.anAuto = false;
    const neu = textFeld(null); text.replaceWith(neu); text = neu;   // die Beschriftung sagt, ob der Text Pflicht ist
    sichern();
  });
  const rang = chipAuswahl({ name: 'rang', wert: w.rang, optionen: [['1', t('High')], ['2', t('Normal')], ['3', t('Low')]].map(([wert, text]) => ({ wert, text })) });
  rang.addEventListener('change', (e) => { w.rang = e.target.value; sichern(); });
  const dringend = el('input', { type: 'checkbox', name: 'dringend' });
  dringend.checked = w.dringend;
  dringend.addEventListener('change', () => { w.dringend = dringend.checked; sichern(); });

  const anhang = await anhangWahl(k, schluessel.erfassen, { gesperrt: !kannSenden(k), nach: (liste) => { angehaengt = liste.length; zeigeVerwerfen(); } });

  // Eine Ablehnung steht oben im Formular, damit sie ohne Suchen im Blick ist
  let withoutText = false;   // the last tap was Send without text; Send anyway keeps it
  const { platz: ablehnung, los } = absender(
    (opt) => k.schreiben.anlegen({ art: w.art, titel: w.titel.trim(), an: w.an || null, text: w.text.trim(), rang: Number(w.rang), dringend: w.dringend, anhaenge: anhang.liste(),
      labels: withoutText && !w.text.trim() && NEEDS_TEXT.includes(w.art) ? ['needs-text'] : [],
      entwurf: { schluessel: schluessel.erfassen, wert: { ...w } }, ...opt }),
    () => k.neuZeichnen());
  const inhalt = el('form', { id: 'erfassen-formular' },
    el('p', {}, t('Note what Claude should do or know. After creating it you can take the entry back for ten seconds, then it goes out.')),
    ablehnung,
    el('fieldset', { class: 'feld' }, el('legend', {}, t('Kind')), arten),
    titel,
    feld({ beschriftung: t('To'), steuerung: an, hinweis: welt.projektNamen.length ? null : t('Projects are still missing. Sync in More.') }),
    text,
    anhang.platz,
    el('fieldset', { class: 'feld' }, el('legend', {}, t('Priority')), rang),
    el('label', { class: 'haken' }, dringend, t('Urgent: also notifies between 22:00 and 7:00')));
  inhalt.addEventListener('submit', (e) => e.preventDefault());

  const gesperrt = !kannSenden(k);
  async function create(button, skipText) {
    withoutText = skipText;
    const p = pruefeEintrag(w, { withoutText });
    if (!p.ok) {
      ablehnung.replaceChildren();
      if (p.fehler.titel) { const neu = titelFeld(p.fehler.titel); titel.replaceWith(neu); titel = neu; neu.querySelector('input').focus(); }
      if (p.fehler.text) {
        const neu = textFeld(p.fehler.text); text.replaceWith(neu); text = neu;
        if (!p.fehler.titel) {
          neu.querySelector('textarea').focus();
          const way = neu.querySelector('.nach-feld');
          reveal(way);
          if (way) globalThis.addEventListener?.('resize', () => reveal(way), { once: true });   // the keyboard opens after the focus
        }
      }
      return;
    }
    await los(false, button);
  }
  const anlegen = knopf(t('Create entry'), { klasse: 'gefuellt', gesperrt, an: (ev) => create(ev.currentTarget, false) });
  anlegen.dataset.handlung = 'anlegen';
  return { inhalt: [inhalt], aktion: gesperrt ? [anlegen, verwerfen, el('p', { class: 'neben satz' }, SENDEN_FEHLT)] : [anlegen, verwerfen] };
}
