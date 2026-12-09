// Anmelden: Repo, Token, Name des Geräts und das Ablaufdatum des Tokens. Das Token steht nie in einer Adresse, einem Log
// oder einer Anzeige; es liegt in IndexedDB (speicher.js, Einstellung „anmeldung“) und im Feld nur als Punkte (type=password).
// Dieselbe Ansicht ersetzt später ein Token („Token ersetzen“) und schreibt „Neues Token eintragen“ nach einem Ablauf.
import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { feld, knopf } from './karten.js';
import { GERAET_VORGABE, pruefeGeraet, pruefeRepo, pruefeToken, ablaufEnde } from './anmeldung.js';
import { einstellung, setzeEinstellung } from './speicher.js';

/** Liest die gespeicherte Anmeldung und den Gerätenamen für Vorbelegung und Mehr. */
export async function ladeAnmeldung(db) {
  const a = await einstellung(db, 'anmeldung');
  return { repo: a?.repo ?? null, token: Boolean(a?.token), ablauf: a?.ablauf ?? null, geraet: (await einstellung(db, 'geraet')) ?? null };
}

/** Text mit **fett** als Knoten: die Beschriftungen der Oberfläche stehen fett (DOB-1). */
export const mitFett = (text) => text.split('**').map((teil, i) => (i % 2 ? el('strong', {}, teil) : teil));

const schritte = () => el('details', { open: true }, el('summary', {}, t('How to create the token')), el('ol', { class: 'ablauf-schritte' },
  el('li', {}, mitFett(t('Open **Settings** on GitHub, then **Developer settings**, **Personal access tokens** and **Fine-grained tokens**. Choose **Generate new token**.'))),
  el('li', {}, mitFett(t('Under **Repository access**, choose **Only select repositories** and then your repo with the entries.'))),
  el('li', {}, mitFett(t('Under **Permissions**, choose **Contents** with **Read and write**.'))),
  el('li', {}, mitFett(t('Under **Expiration**, choose **Custom** and a date one year from now.'))),
  el('li', {}, mitFett(t('Choose **Generate token** and copy it.')))));

/** Die Ansicht Anmelden; `fertig()` ruft die Navigation nach dem Speichern. */
export async function anmeldenAnsicht(k, { fertig }) {
  const alt = await ladeAnmeldung(k.db);
  const werte = { repo: alt.repo ?? '', token: '', geraet: alt.geraet ?? GERAET_VORGABE, ablauf: alt.ablauf ?? '' };
  const fehler = {};
  const form = el('form', { id: 'anmelden-formular', autocomplete: 'off' });
  const zeichne = () => {
    const eingabe = (name, typ, attr = {}) => {
      const i = el('input', { type: typ, name, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-invalid': fehler[name] ? 'true' : false, ...attr });
      i.value = werte[name];
      i.addEventListener('input', () => { werte[name] = i.value; });
      return i;
    };
    const geraetFehler = fehler.geraet;
    form.replaceChildren(
      feld({ beschriftung: t('Repo'), steuerung: eingabe('repo', 'text', { placeholder: t('OWNER/NAME'), inputmode: 'url' }), hinweis: t('The private repo that holds your entries.'), fehler: fehler.repo }),
      feld({ beschriftung: t('Token'), steuerung: eingabe('token', 'password'), hinweis: t('You paste it; it is never shown in plain text.'), fehler: fehler.token }),
      feld({
        beschriftung: t('Name of this device'), steuerung: eingabe('geraet', 'text'), fehler: geraetFehler?.fehler,
        hinweis: t('It appears in every entry this device sends and in acceptance tests for host:{name}. Allowed: lowercase letters, digits, hyphen.', { name: geraetFehler?.vorschlag ?? (werte.geraet || GERAET_VORGABE) }),
      }),
      geraetFehler?.vorschlag ? knopf(t('Use {name}', { name: geraetFehler.vorschlag }), { klasse: 'text', an: () => { werte.geraet = geraetFehler.vorschlag; delete fehler.geraet; zeichne(); } }) : null,
      feld({ beschriftung: t('Expires on (optional)'), steuerung: eingabe('ablauf', 'date'), hinweis: t('The app then warns you 14 days before.'), fehler: fehler.ablauf }),
      el('p', { class: 'neben' }, t('The token stays unencrypted in the storage of this app; the phone lock protects it.')));
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    for (const n of Object.keys(fehler)) delete fehler[n];
    const r = pruefeRepo(werte.repo);
    const tk = pruefeToken(werte.token);
    const g = pruefeGeraet(werte.geraet);
    if (!r.ok) fehler.repo = r.fehler;
    if (!tk.ok) fehler.token = tk.fehler;
    if (!g.ok) fehler.geraet = g;
    if (werte.ablauf && ablaufEnde(werte.ablauf) === null) fehler.ablauf = t('Enter the date as YYYY-MM-DD.');
    if (Object.keys(fehler).length) {
      zeichne();
      form.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }
    await setzeEinstellung(k.db, 'anmeldung', { repo: r.repo, token: tk.token, ablauf: werte.ablauf || null });
    await setzeEinstellung(k.db, 'geraet', g.name);
    werte.token = '';
    k.steuerung.jetztAbgleichen();
    fertig();
  });
  zeichne();
  return { inhalt: [el('h2', { class: 'titel-gross' }, t('Connect this device to GitHub')),
    el('p', {}, t('LLM-Post needs a token and a name for this device.')), schritte(), form],
  // Der Knopf klebt unten in Daumenreichweite (UAN-3) und gehört über das Attribut form zum Formular
  aktion: [knopf(t('Sign in'), { klasse: 'gefuellt', typ: 'submit', id: 'anmelden-knopf', form: 'anmelden-formular' })] };
}
