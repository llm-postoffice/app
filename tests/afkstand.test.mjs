import test from 'node:test';
import assert from 'node:assert/strict';
import { baueWelt, uebersichtModelle, zustandVon } from '../js/welt.js';
import { JETZT, afkEintraege, dateien, ulid } from './hilfen/beispieldaten.mjs';

const welt = (liste = afkEintraege()) => baueWelt({ pfade: dateien(liste), jetzt: JETZT });
const wort = (w, id) => zustandVon(w, w.eintraege.get(id), w.buch.zustand(w.eintraege.get(id))).text;

test('die Liste nennt den Stand von claude-afk statt „offen“', () => {
  const w = welt();
  assert.equal(wort(w, 'a1f0m1'), 'fertig und geprüft, wartet auf Merge');
  assert.equal(wort(w, 'a1f0m2'), 'freigegeben mit Mängeln, wartet auf deine Durchsicht');
  assert.match(wort(w, 'a1f0m3'), /^in Arbeit auf rechner-a seit \d\d:\d\d$/);
  assert.equal(wort(w, 'a1f0m4'), 'bearbeitet, wartet auf deine Durchsicht');
  assert.equal(wort(w, 'a1f0m5'), 'eingereiht für rechner-b');
  assert.equal(wort(w, 'a1f0m6'), 'Lauf auf rechner-a abgebrochen, wartet auf einen neuen Lauf');
});

/** Hängt dem Eintrag a1f0m1 weitere Ereignisse an. */
function mit(...ereignisse) {
  const liste = afkEintraege();
  ereignisse.forEach(([art, text], i) => {
    liste[0].dateien[`${ulid(JETZT - 60000 + i * 1000, 20 + i)}-${art}.md`] = text;
  });
  return welt(liste);
}

test('eine spätere Übernahme ohne claude-afk löscht die alte Spur', () => {
  const w = mit(['status', '- Status: in_progress\n- Holder: session:x\n'], ['status', '- Status: open\n']);
  assert.match(wort(w, 'a1f0m1'), /^offen, für /);
});

const RESERVIERT = [['status', '- Status: in_progress\n- Holder: session:y\n'],
  ['status', '- Status: open\n- Note: claude-afk: Lauf lauf-2 beendet; Rechner rechner-b, Lauf lauf-2\n']];

test('eine bloße Reservierung eines anderen Laufs lässt die frühere Spur stehen', () => {
  assert.equal(wort(mit(...RESERVIERT), 'a1f0m1'), 'fertig und geprüft, wartet auf Merge');
  const merge = ['addendum', '- By: user\n\nclaude-afk, Lauf lauf-1: auf main übernommen (Stand abc); wartet auf Durchsicht\n'];
  assert.equal(wort(mit(merge, ...RESERVIERT), 'a1f0m1'), 'auf main übernommen, wartet auf deine Durchsicht');
});

test('nur eine bereite Frage an dich zählt, eine zurückgestellte nicht', () => {
  const mitFrage = (bedingung) => {
    const kopf = `# Prüfen\n\n- Kind: test\n- To: user\n- Parent: a1f0m1\n${bedingung}\nSchritte.\n`;
    return welt([...afkEintraege(), { id: 'fr4ge1', dateien: { '0-entry.md': kopf } }]);
  };
  assert.equal(wort(mitFrage('- Condition: manual:ausgeliefert\n'), 'a1f0m1'), 'fertig und geprüft, wartet auf Merge');
  assert.equal(wort(mitFrage(''), 'a1f0m1'), 'wartet auf dein Urteil zu fr4-ge1');
});

test('Übernahme auf den Standardzweig, Blockade und erfüllte Bedingung', () => {
  assert.equal(wort(mit(['addendum', '- By: user\n\nclaude-afk, Lauf lauf-1: auf main übernommen (Stand abc); wartet auf Durchsicht\n']), 'a1f0m1'),
    'auf main übernommen, wartet auf deine Durchsicht');
  assert.equal(wort(mit(['addendum', '- By: user\n\nclaude-afk: BLOCKED. Gate rot.\n']), 'a1f0m1'), 'claude-afk ist blockiert, wartet auf dich');
  assert.equal(wort(mit(['status', '- Status: waiting\n- Condition: date:2000-01-01\n- Note: claude-afk: Zweig afk/lauf-1, wartet auf Wahl\n']), 'a1f0m1'),
    'Bedingung erfüllt, wartet auf die nächste Sitzung');
});

test('erfüllte Bedingung ohne Lauf sagt, wer dran ist', () => {
  assert.equal(wort(mit(['status', '- Status: waiting\n- Condition: date:2000-01-01\n']), 'a1f0m1'), 'Bedingung erfüllt, wartet auf die nächste Sitzung');
});

test('Alter: letzte Bewegung nur, wenn seit der Anlage etwas geschah', () => {
  const m = new Map(uebersichtModelle(welt()).map((x) => [x.id, x]));
  assert.equal(m.get('a1f0m1').bewegt, 'vor 2 Std.');
  assert.equal(m.get('a1f0m5').bewegt, 'vor 20 min');
  assert.equal(m.get('j0b0a5').bewegt, null);
});
