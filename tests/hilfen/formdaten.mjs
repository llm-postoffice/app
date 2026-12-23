// Invented forms of claude-form for tests: entry t5k9wm (a question with a picture duel, a sound duel, check boxes, a choice
// with a proposal and a text field) and the same as answered, local only, test and approval. Pictures and sounds are made
// here; nothing is real. Runs in Node and in the browser.
import { PROJEKTE, ulid } from './beispieldaten.mjs';
import { anhangPfad } from '../../js/anhaenge.js';

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const le16 = (n) => [n & 255, (n >>> 8) & 255];
const le32 = (n) => [...le16(n), ...le16(n >>> 16)];
const be32 = (n) => le32(n).reverse();

/** 8 kHz, mono, 8 bit, a sine of half a second or of `seconds`. */
export function wav(hz, seconds = 0.5) {
  const samples = Array.from({ length: Math.round(8000 * seconds) }, (_, i) => 128 + Math.round(100 * Math.sin((2 * Math.PI * hz * i) / 8000)));
  return Uint8Array.from([...ascii('RIFF'), ...le32(36 + samples.length), ...ascii('WAVEfmt '), ...le32(16), ...le16(1), ...le16(1),
    ...le32(8000), ...le32(8000), ...le16(1), ...le16(8), ...ascii('data'), ...le32(samples.length), ...samples]);
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** A PNG of one colour, 32 × 24, its data stored without compression. */
function png(rgb) {
  const chunk = (type, data) => {
    const body = [...ascii(type), ...data];
    return [...be32(data.length), ...body, ...be32(crc32(body))];
  };
  const raw = Array.from({ length: 24 }, () => [0, ...Array.from({ length: 32 }, () => rgb).flat()]).flat();
  let a = 1;
  let b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const zlib = [0x78, 0x01, 0x01, ...le16(raw.length), ...le16(raw.length ^ 0xffff), ...raw, ...be32(b * 65536 + a)];
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [...be32(32), ...be32(24), 8, 2, 0, 0, 0]), ...chunk('IDAT', zlib), ...chunk('IEND', [])]);
}

export const MEDIA = {
  'bild-a.png': png([200, 60, 60]),
  'bild-b.png': png([60, 90, 200]),
  'ton-a.wav': wav(440),
  'ton-b.wav': wav(660),
};

export const PICTURE_DUEL = `# Bild-Probe

## Bild-Duell
! bild-a.png: A
! bild-b.png: B
? Schärfer: A | B | kein Unterschied
`;

export const SOUND_DUEL = `# Ton-Probe

## Ton-Duell
! ton-a.wav: A

! ton-b.wav: B
? Klarer: A | B | kein Unterschied
> Notiz:
`;

export const MIXED = `# Zwei Proben

Höre und schau dir beides an.

## Bild-Duell
! bild-a.png: A
! bild-b.png: B
? Schärfer: A | B | kein Unterschied

## Ton-Duell
! ton-a.wav: A
! ton-b.wav: B
? Klarer: A | (B) | kein Unterschied

## Aufräumen
[ ] Protokoll behalten
[x] Proben behalten

## Takt
( ) 2 Minuten (Vorschlag)
( ) 5 Minuten

## Anmerkung
> Notiz: erste Zeile
>| zweite Zeile
`;

export const TEST_FORM = `# Abnahme

### Schritt 1: Hilfe ohne Farbe
( ) PASS
( ) FAIL
> Satz:

### Schritt 2: Fehlermeldung
( ) PASS
( ) FAIL
> Satz:
`;

const asSent = (text) => `${text}Origin: rechner-a ~/demo/probe.txt\n`;
const FILLED = asSent(MIXED).replace('? Schärfer: A |', '? Schärfer: (A) |').replace('( ) 2 Minuten', '(x) 2 Minuten');

export const IDS = { open: 't5k9wm', answered: 't5k9wn', local: 't5k9wp', test: 't5k9wq', approval: 't5k9wr' };

const AT = new Date(2026, 10, 14, 12, 0, 0).getTime();
const stamp = new Date(AT).toISOString().replace(/:\d\d\.\d{3}Z$/, 'Z');
const head = (title, kind, text = 'Bitte fülle das Formular aus.') => `# ${title}\n\n- Kind: ${kind}\n- To: user\n- Project: alpha\n- From: session:cb56d77f, rechner-a, ${stamp}\n- Priority: 2\n\n${text}\n`;
export const folder = (id) => `entries/${id.slice(0, 2)}/${id}`;
export const ANSWER_ULID = ulid(AT + 600000, 1);

/** The files of one variant as [path, content] pairs. */
function variant(name) {
  const id = IDS[name];
  const base = folder(id);
  const own = `${base}/attachments`;
  const entry = (title, kind, text) => [`${base}/0-entry.md`, head(title, kind, text)];
  const form = (text) => [`${own}/form.txt`, text];
  // ton-b.wav travels in two parts, as a file over 1 MiB would
  const media = () => Object.entries(MEDIA).flatMap(([file, bytes]) => (file === 'ton-b.wav'
    ? [[`${own}/${file}.part1of2`, bytes.subarray(0, 2000)], [`${own}/${file}.part2of2`, bytes.subarray(2000)]]
    : [[`${own}/${file}`, bytes]]));
  switch (name) {
    case 'open': return [entry('Zwei Proben beurteilen', 'question'), form(asSent(MIXED)), ...media()];
    case 'answered': return [entry('Proben schon beurteilt', 'question'), form(asSent(MIXED)), ...media(),
      [`${base}/${ANSWER_ULID}-addendum.md`, `- By: user, handy, ${stamp}\n- Attachments: form.txt\n\nSchärfer: A\n`],
      [`${own}/${ANSWER_ULID}/form.txt`, `${FILLED}Finished: 2026-11-14 12:10\n`]];
    case 'local': return [entry('Proben nur am Rechner', 'question'), form(asSent(`Local only\n${PICTURE_DUEL}`))];
    case 'test': return [entry('Abnahme mit Formular', 'test', '1. Hilfe ohne Farbe\n2. Fehlermeldung'), form(asSent(TEST_FORM))];
    case 'approval': return [entry('Freigabe mit Formular', 'approval'), form(asSent(PICTURE_DUEL))];
    default: throw new Error(`unknown variant ${name}`);
  }
}

/** The repo as a Map path to text or bytes, with the given variants. */
export const formRepo = (names = Object.keys(IDS)) => new Map([['projects.md', PROJEKTE], ...names.flatMap(variant)]);

/** The paths the sync reads as text, as baueWelt takes them. */
export const textPaths = (repo) => new Map([...repo].filter(([, content]) => typeof content === 'string'));

/** `baum.anhaenge` as the sync reads it from the tree; the path stands in for the checksum. */
export const attachmentTree = (repo) => ({
  anhaenge: [...repo].flatMap(([path, content]) => {
    const a = anhangPfad(path);
    return a ? [{ ...a, sha: path, groesse: typeof content === 'string' ? new TextEncoder().encode(content).length : content.length }] : [];
  }),
});
