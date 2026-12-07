// Wiedereinstieg, Zurückstellen und die Minutenbremse der Mitteilungen, mit fester Uhr.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/adressen.js';
import { merkbar, startStelle } from '../js/stelle.js';
import { MELDE_PAUSE_MS, hinweisOptionen } from '../js/swlogik.js';

test('merkbar: von einem Blatt bleibt die Ansicht darunter; Anmelden und Suche nicht', () => {
  assert.equal(merkbar(parse('#eintrag/abc123/bearbeiten')), '#eintrag/abc123');
  assert.equal(merkbar(parse('#alle/status')), '#alle');
  assert.equal(merkbar(parse('#eintrag/abc123/schritt/2/fail')), '#eintrag/abc123/schritt/2');
  assert.equal(merkbar(parse('#eintrag/abc123/schritt/2')), '#eintrag/abc123/schritt/2');
  assert.equal(merkbar(parse('#anmelden')), null);
  assert.equal(merkbar(parse('#suche')), null);
});

test('startStelle: nur ein frischer Start ohne eigenes Ziel kehrt zurück', () => {
  const gemerkt = { adresse: '#alle', rollen: 400 };
  assert.equal(startStelle({ hash: '#wartet', frisch: true, gemerkt }), null);   // ein genanntes Ziel gilt
  assert.equal(startStelle({ hash: '', frisch: true, gemerkt }), gemerkt);
  assert.equal(startStelle({ hash: '#eintrag/abc123', frisch: true, gemerkt }), null);
  assert.equal(startStelle({ hash: '', frisch: false, gemerkt }), null);
  assert.equal(startStelle({ hash: '', frisch: true, gemerkt: null }), null);
  assert.equal(startStelle({ hash: '', frisch: true, gemerkt: { adresse: '#unbekannt' } }), null);
});

test('Mitteilungen: innerhalb einer Minute still ersetzt, danach meldet sich der Hinweis wieder', () => {
  const t0 = Date.UTC(2026, 11, 7, 12, 0, 0);
  const erste = hinweisOptionen('i.png', './#wartet', { jetzt: t0 });
  assert.equal(erste.renotify, true);
  const zweite = hinweisOptionen('i.png', './#wartet', { jetzt: t0 + 30_000, stehende: [erste] });
  assert.equal(zweite.renotify, false);
  assert.equal(zweite.data.gemeldet, t0);   // die Frist läuft ab der letzten Meldung, nicht ab dem letzten Push
  assert.equal(hinweisOptionen('i.png', './#wartet', { jetzt: t0 + MELDE_PAUSE_MS, stehende: [zweite] }).renotify, true);
});
