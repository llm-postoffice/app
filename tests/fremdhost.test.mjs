import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ERLAUBT_APP, ERLAUBT_WERKZEUG, hostsIn } from '../tools/fremdhost.mjs';

// Fremde Adressen entstehen erst zur Laufzeit, damit der Test selbst keinen Fremdhost nennt.
const fremd = (host) => `https:${'//'}${host}`;

test('hostsIn findet Hosts in Adressen, mit Port und Pfad, und die Zeile', () => {
  const f = hostsIn(`ok\nconnect ${fremd('API.Example.org')}:8443/pfad?x=1\n`);
  assert.deepEqual(f, [{ host: 'api.example.org', zeile: 2 }]);
});

test('hostsIn findet protokollrelative Adressen in HTML und CSS', () => {
  const f = hostsIn(`<script src="${'//'}cdn.example.org/a.js"></script>\na { background: url(${'//'}img.example.org/b.png) }`);
  assert.deepEqual(f.map((x) => x.host), ['cdn.example.org', 'img.example.org']);
});

test('hostsIn übersieht relative Adressen, Fragmente und Kommentare mit Doppelstrich', () => {
  assert.deepEqual(hostsIn('<a href="#wartet"></a> <script src="js/start.js"></script> // Kommentar mit a/b'), []);
});

test('die App darf nur api.github.com nennen, die Werkzeuge zusätzlich den eigenen Rechner', () => {
  assert.deepEqual(ERLAUBT_APP, ['api.github.com']);
  assert.deepEqual(ERLAUBT_WERKZEUG, [...ERLAUBT_APP, '127.0.0.1', 'localhost']);
});

test('hostsIn sieht den Host hinter Zugangsdaten (Name@Host)', () => {
  const f = hostsIn(`fetch('${fremd(['api.github.com', 'x.example.org'].join('@'))}/a')`);
  assert.deepEqual(f.map((x) => x.host), ['x.example.org']);
});

test('hostsIn: ein Backslash vor dem @ versteckt den Host nicht (Browser lesen ihn als /)', () => {
  const f = hostsIn(`fetch('${fremd('x.example.org' + '\\' + '@api.github.com')}/a')`);
  assert.deepEqual(f.map((x) => x.host), ['x.example.org']);
});

test('hostsIn findet protokollrelative Adressen in Zeichenketten der App', () => {
  const z = (s) => `${'//'}${s}`;
  const f = hostsIn(`fetch('${z('a.example.org')}/x');\nimport("${z('b.example.org')}/m.js");\n{ "start_url": "${z('c.example.org')}" }\nconst u = \`${z('d.example.org')}/p\`;`, { app: true });
  assert.deepEqual(f.map((x) => x.host), ['a.example.org', 'b.example.org', 'c.example.org', 'd.example.org']);
});

test('hostsIn meldet keinen Kommentar und keinen leeren Doppelstrich', () => {
  assert.deepEqual(hostsIn(`const a = '${'//'}'; // ${'//'} Kommentar\nconst b = "${'//'}#";`, { app: true }), []);
});

test('hostsIn: zusammengesetzte Adressen in Zeichenketten nur in Dateien der App', () => {
  const text = `'https:' + '${'//'}x.example.org/a'`;
  assert.deepEqual(hostsIn(text), []);
  assert.deepEqual(hostsIn(text, { app: true }).map((x) => x.host), ['x.example.org']);
});
