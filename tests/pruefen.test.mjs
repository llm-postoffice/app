// Geheimnisse und Personendaten nach den gemeinsamen Testfällen (secrets, personal). Geheimnisse stehen in der Datei
// der Fälle in Teilen; erst der Test setzt sie zusammen, damit keine Prüfung des Repos (gitleaks) anschlägt.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geheimnisTreffer, ibanGueltig, personenTreffer } from '../js/pruefen.js';
import { TC, textVon } from './hilfen/tc.mjs';

for (const fall of TC.secrets) {
  test(`secrets: ${fall.name}`, () => assert.deepEqual(geheimnisTreffer(textVon(fall)), fall.expect));
}
for (const fall of TC.personal) {
  test(`personal: ${fall.name}`, () => assert.deepEqual(personenTreffer(textVon(fall)), fall.expect));
}

test('kein Teil eines Geheimnisses ist für sich ein Treffer', () => {
  for (const fall of TC.secrets.filter((f) => f.expect.length)) {
    assert.ok(Array.isArray(fall.text), fall.name);
    for (const teil of fall.text) assert.deepEqual(geheimnisTreffer(teil), [], `${fall.name}: Teil „${teil.slice(0, 12)}“`);
  }
});

test('Python- und JavaScript-Muster lesen Unicode gleich: Wortgrenze vor ä, langes s als s', () => {
  // Python-\b liegt nicht zwischen ä und s (beides Wortzeichen); ein ASCII-\b in JavaScript fände hier einen Treffer.
  const schluessel = `sk-${'a1'.repeat(12)}`;
  assert.deepEqual(geheimnisTreffer(`ä${schluessel}`), []);
  assert.deepEqual(geheimnisTreffer(`Schlüssel ${schluessel}`), [[1, 'API-Schlüssel']]);
  // Python-re.I setzt das lange s und das Kelvinzeichen gleich s und k; das Flag u in JavaScript auch
  assert.deepEqual(geheimnisTreffer(`ſk-${'a1'.repeat(12)}`), []);
  assert.equal(geheimnisTreffer(`TOKEN=${'Ab3d'.repeat(3)}`).length, 1);
  assert.equal(geheimnisTreffer(`TOKEN=${'Ab3d'.repeat(3)}`).length, 1);
});

test('IBAN: Prüfsumme nach Modulo 97', () => {
  assert.equal(ibanGueltig('DE89 3704 0044 0532 0130 00'), true);
  assert.equal(ibanGueltig('DE89 3704 0044 0532 0130 01'), false);
  assert.equal(ibanGueltig('DE89'), false);
});

test('E-Mail: eine systemd-Instanz (NAME@INSTANZ.service) ist keine Adresse, eine echte Domain bleibt ein Treffer', () => {
  assert.deepEqual(personenTreffer('dienst@rechner-a.service und getty@tty1.timer'), []);
  assert.deepEqual(personenTreffer('a.b@c.de'), [[1, 'E-Mail']]);
});

test('lange Texte ohne @ und viele Treffer brauchen keine quadratische Zeit', () => {
  const at = '@';   // Adressen entstehen zur Laufzeit, damit keine Prüfung auf Personendaten anschlägt
  for (const [name, x] of [['a', 'a'.repeat(200000)], ['a.', 'a.'.repeat(100000)], ['://', 'a.://a'.repeat(30000)], ['Zeilen', `a${at}b.de\n`.repeat(20000)]]) {
    const t0 = performance.now();
    personenTreffer(x);
    geheimnisTreffer(x);
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `${name}: ${Math.round(ms)} ms`);
  }
});

test('E-Mail mitten in einer Zeichenfolge und am Zeilenanfang bleibt ein Treffer', () => {
  const at = '@';
  assert.deepEqual(personenTreffer(`xx max.muster${at}beispiel.de yy`), [[1, 'E-Mail']]);
  assert.deepEqual(personenTreffer(`erste\nzweite a.b+c${at}beispiel.org`), [[2, 'E-Mail']]);
});

test('Zugangsdaten in URL: Schema jeder Länge nach einer Wortgrenze, Zeile des Treffers', () => {
  const rest = '://nutzer:' + 'geheim123x' + '@' + 'host';   // zur Laufzeit verkettet
  const url = [[1, 'Zugangsdaten in URL']];
  for (const schema of ['https', 'HTTPS', 'git+ssh', 'x'.repeat(5000), 'a.'.repeat(500) + 'a', '1.a', '_+a', 'a1']) {
    assert.deepEqual(geheimnisTreffer(`siehe ${schema}${rest}`), url, schema.slice(0, 20));
  }
  for (const schema of ['', '1a', '_a', 'äa', '123']) assert.deepEqual(geheimnisTreffer(schema + rest), [], schema);
  assert.deepEqual(geheimnisTreffer(`eins\nzwei a${rest} b${rest}\nc${rest}`),
    [[2, 'Zugangsdaten in URL'], [3, 'Zugangsdaten in URL']]);
});
