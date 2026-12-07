// Wiedereinstieg, Zurückstellen und die Minutenbremse der Mitteilungen, mit fester Uhr.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/adressen.js';
import { rememberable, startPosition } from '../js/resume.js';
import { MELDE_PAUSE_MS, hinweisOptionen } from '../js/swlogik.js';

test('rememberable: von einem Blatt bleibt die Ansicht darunter; Anmelden und Suche nicht', () => {
  assert.equal(rememberable(parse('#eintrag/abc123/bearbeiten')), '#eintrag/abc123');
  assert.equal(rememberable(parse('#alle/status')), '#alle');
  assert.equal(rememberable(parse('#eintrag/abc123/schritt/2/fail')), '#eintrag/abc123/schritt/2');
  assert.equal(rememberable(parse('#eintrag/abc123/schritt/2')), '#eintrag/abc123/schritt/2');
  assert.equal(rememberable(parse('#anmelden')), null);
  assert.equal(rememberable(parse('#suche')), null);
});

test('startPosition: nur ein frischer Start ohne eigenes Ziel wechselt die Ansicht; der Filter gilt immer', () => {
  const filter = { status: ['dich'], projekt: [], art: [], prio: [], sortierung: 'projekt' };
  const saved = { address: '#alle', filter, scroll: 400 };
  assert.deepEqual(startPosition({ hash: '', fresh: true, saved }), { address: '#alle', filter, scroll: 400 });
  // Neuladen auf der gemerkten Ansicht, auch mit offenem Blatt: Adresse bleibt, Filter und Rollstand kommen wieder
  for (const hash of ['#alle', '#alle/status']) {
    assert.deepEqual(startPosition({ hash, fresh: false, saved }), { address: null, filter, scroll: 400 });
  }
  // ein anderes Ziel behält seinen Anfang, verliert aber den Filter nicht
  for (const hash of ['#wartet', '#eintrag/abc123']) {
    assert.deepEqual(startPosition({ hash, fresh: true, saved }), { address: null, filter, scroll: 0 });
  }
  assert.equal(startPosition({ hash: '', fresh: true, saved: null }), null);
  assert.equal(startPosition({ hash: '', fresh: true, saved: { address: '#unbekannt' } }), null);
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
