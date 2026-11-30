// Das Plandokument (plan.md) in der Ansicht eines Plans: kurz offen, lang eingeklappt mit Zeilenzahl, als Markdown ohne HTML.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { installiereFakeDom, suche as finde, textVon } from './hilfen/fakedom.mjs';
import { JETZT, dateien } from './hilfen/beispieldaten.mjs';

let aufraeumen;
let M;
before(async () => {
  aufraeumen = installiereFakeDom();
  M = { welt: await import('../js/welt.js'), eintrag: await import('../js/eintrag.js'), speicher: await import('../js/speicher.js') };
});
after(() => aufraeumen());

const ID = 'p4n7ab';
function planWelt(plan) {
  const pfade = dateien();
  const kopf = pfade.get('entries/q7/q7w2de/0-entry.md').replace('Kind: approval', 'Kind: plan');
  pfade.set(`entries/p4/${ID}/0-entry.md`, kopf);
  if (plan !== null) pfade.set(`entries/p4/${ID}/plan.md`, plan);
  return M.welt.baueWelt({ pfade, baum: { sha: 'x', etag: null, eintraege: [], anhaenge: [] }, jetzt: JETZT });
}
const kontext = () => ({ db: M.speicher.speicherDatenbank(), jetzt: () => JETZT, gehe() {}, ersetze() {}, neuZeichnen() {}, schreiben: null });
const ansicht = async (plan) => (await M.eintrag.eintragAnsicht(planWelt(plan), { phase: 'bereit' }, kontext(), { id: ID })).inhalt;

test('Ein langes Plandokument steht eingeklappt mit Zeilenzahl, nach dem Faden, als Markdown ohne HTML', async () => {
  const plan = `# Plan\n\n- Schritt <script>alert(1)</script>\n${Array.from({ length: 240 }, (_, i) => `Zeile ${i}`).join('\n')}\n`;
  const x = await ansicht(plan);
  assert.ok(finde(x, 'h2').some((h) => textVon(h) === 'Plandokument'));
  const d = finde(x, 'details.plandokument');
  assert.equal(d.length, 1);
  assert.equal(d[0].hasAttribute('open'), false);
  assert.equal(textVon(finde(d, 'summary')[0]), '243 Zeilen anzeigen');
  assert.equal(finde(d, 'h3,h4,h5,h6').length, 1);
  assert.equal(finde(d, 'li').length, 1);
  assert.equal(finde(x, 'script').length, 0);
  assert.ok(textVon(d).includes('<script>alert(1)</script>'));
});

test('Ein kurzes Plandokument steht offen ohne Einklappen; ohne plan.md gibt es keinen Abschnitt', async () => {
  const x = await ansicht('# Kurz\n\nEin Satz.\n');
  assert.equal(finde(x, 'details.plandokument').length, 0);
  assert.ok(finde(x, 'h2').some((h) => textVon(h) === 'Plandokument'));
  assert.ok(textVon(x).includes('Ein Satz.'));
  const keins = await ansicht(null);
  assert.ok(!finde(keins, 'h2').some((h) => textVon(h) === 'Plandokument'));
});
