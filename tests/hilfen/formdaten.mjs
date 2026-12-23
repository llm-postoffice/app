// Invented forms of claude-form for tests: entry t5k9wm (a question with a picture duel, a sound duel, check boxes, a choice
// with a proposal and a text field) and the same as answered, local only, test and approval. Pictures and sounds are made
// here; nothing is real. Runs in Node and in the browser.
import { PROJEKTE, ulid } from './beispieldaten.mjs';
import { anhangPfad } from '../../js/anhaenge.js';
import { fieldValues, finishedCopy, parseForm, questionAnswer, questionKey, setField } from '../../js/form.js';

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

/** A PNG with the colour `pixel(x, y)` gives, its data stored without compression. */
function png(width, height, pixel) {
  const chunk = (type, data) => {
    const body = ascii(type).concat(Array.from(data));
    return be32(data.length).concat(body, be32(crc32(body)));
  };
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (1 + width * 3) + 1 + x * 3);
  }
  let a = 1;
  let b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  // Stored blocks of deflate hold at most 65535 bytes each
  const blocks = [];
  for (let from = 0; from < raw.length; from += 65535) {
    const part = raw.subarray(from, from + 65535);
    blocks.push(from + 65535 >= raw.length ? 1 : 0, ...le16(part.length), ...le16(part.length ^ 0xffff));
    for (const byte of part) blocks.push(byte);
  }
  const zlib = [0x78, 0x01].concat(blocks, be32(b * 65536 + a));
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10].concat(chunk('IHDR', be32(width).concat(be32(height), [8, 2, 0, 0, 0])), chunk('IDAT', zlib), chunk('IEND', [])));
}

export const MEDIA = {
  'bild-a.png': png(32, 24, () => [200, 60, 60]),
  'bild-b.png': png(32, 24, () => [60, 90, 200]),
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

// ---- The scenarios of the preview (tools/vorschau.mjs): the same entries with the questions of a believable form

/** A page with a heading and lines of text, as a preview picture of a document would show it; `soft` blurs the edges. */
function sheet(soft) {
  const inside = (x, y) => {
    const line = Math.floor((y - 110) / 42);
    if (y >= 40 && y < 76 && x >= 48 && x < 400) return 1;
    return y >= 110 && line < 6 && (y - 110) % 42 < 16 && x >= 48 && x < 592 - ((line * 97) % 180) && (x % 58) < 46 ? 0.75 : 0;
  };
  const r = soft ? 4 : 0;
  return png(640, 400, (x, y) => {
    let ink = 0;
    for (let dy = -r; dy <= r; dy += 2) for (let dx = -r; dx <= r; dx += 2) ink += inside(x + dx, y + dy);
    ink /= (r + 1) ** 2;
    return [Math.round(244 - 208 * ink), Math.round(241 - 190 * ink), Math.round(236 - 150 * ink)];
  });
}

const PREVIEW_FORM = `# Vorschaubilder

Schau dir zuerst beide Fassungen an und wähle dann.

## Welches Bild ist schärfer?
! bild-a.png: A
! bild-b.png: B
? Schärfer: Fassung A | Fassung B | Kein Unterschied

## Welcher Signalton passt besser?
! ton-a.wav: A
! ton-b.wav: B
? Besser: Aufnahme A | Aufnahme B | Kein Unterschied
> Notiz:

## Was soll mit den Probedateien passieren?
[ ] Protokoll behalten
[ ] Proben behalten

## Wie oft soll neu geprüft werden?
( ) Jede Woche (Vorschlag)
( ) Jeden Monat
( ) Nur auf Wunsch

## Möchtest du noch etwas ergänzen?
> Anmerkung:
`;

const LONG_QUESTIONS = [
  ['Welche Fassung der Startseite soll in die nächste Ausgabe übernommen werden?', ['Die bisherige Fassung mit der großen Überschrift und den drei Kacheln darunter (Vorschlag)', 'Die neue Fassung mit einer Liste statt der Kacheln', 'Keine von beiden, ich beschreibe unten, was fehlt']],
  ['Soll die Anleitung zuerst auf Deutsch oder zuerst auf Englisch erscheinen?', ['Zuerst Deutsch', 'Zuerst Englisch', 'Beide gleichzeitig']],
  ['Wie lange bleiben die alten Messdaten auf dem Rechner liegen?', ['Vier Wochen', 'Drei Monate', 'Bis ich sie selbst lösche']],
  ['Darf die nächtliche Prüfung auch laufen, wenn der Rechner auf Akku ist?', ['Ja', 'Nein', 'Nur über 80 Prozent Ladung']],
  ['Welche Schriftgröße liest sich auf dem Fernseher noch gut?', ['24 Punkt', '28 Punkt', '32 Punkt']],
  ['Was passiert mit Einträgen, die seit einem halben Jahr niemand angefasst hat?', ['Liegen lassen', 'Zur Durchsicht vorlegen', 'Ablegen']],
  ['Wohin sollen die fertigen Berichte?', ['In den Ordner für Ergebnisse', 'Als Anhang an den Eintrag', 'Beides']],
  ['Wie soll das Werkzeug melden, dass es fertig ist?', ['Mit einer Mitteilung', 'Nur in der Liste', 'Gar nicht']],
  ['Welche Farbe bekommt die Markierung für dringende Einträge?', ['Rot', 'Orange', 'Kupfer wie die Kennung']],
  ['Ist die Reihenfolge der Bereiche unten in der Leiste so richtig?', ['Ja, so lassen', 'Abnahmen nach vorn', 'Erfassen in die Mitte']],
];

const LONG_FORM = `# Viele Fragen\n\n${LONG_QUESTIONS.map(([question, choices]) => `## ${question}\n${choices.map((c) => `( ) ${c}\n`).join('')}`).join('\n')}`;

/** The repo of a scenario: the given variants with the questions of `text` and sharp and soft preview pictures. */
export function previewRepo({ names = ['open', 'answered', 'local'], text = PREVIEW_FORM } = {}) {
  const repo = formRepo(names);
  for (const name of names) {
    const base = folder(IDS[name]);
    const local = name === 'local' ? 'Local only\n' : '';
    repo.set(`${base}/attachments/form.txt`, asSent(local + (name === 'local' ? PICTURE_DUEL : text)));
    repo.set(`${base}/0-entry.md`, head(name === 'local' ? 'Nur am Rechner: zwei Bilder' : 'Vergleich der Vorschaubilder', 'question'));
    if (name === 'local') continue;
    repo.set(`${base}/attachments/bild-a.png`, sheet(false));
    repo.set(`${base}/attachments/bild-b.png`, sheet(true));
    repo.set(`${base}/attachments/ton-a.wav`, wav(440, 20));
    repo.delete(`${base}/attachments/ton-b.wav.part1of2`);
    repo.delete(`${base}/attachments/ton-b.wav.part2of2`);
    repo.set(`${base}/attachments/ton-b.wav`, wav(660, 20));
  }
  if (names.includes('answered')) {
    let nodes = parseForm(asSent(text));
    for (const label of ['Fassung A', 'Aufnahme B']) {
      const at = nodes.findIndex((n) => n.options?.includes(label));
      if (at >= 0) nodes = setField(nodes, at, label);
    }
    repo.set(`${folder(IDS.answered)}/attachments/${ANSWER_ULID}/form.txt`, finishedCopy(nodes, '2026-11-14 12:10'));
    // The addendum names every answer, as the app writes it when it sends
    repo.set(`${folder(IDS.answered)}/${ANSWER_ULID}-addendum.md`, `- By: user, handy, ${stamp}\n- Attachments: form.txt\n\n${questionAnswer(nodes)}`);
    // Sending a form closes the entry
    repo.set(`${folder(IDS.answered)}/${ulid(AT + 600000, 2)}-status.md`, `- By: user, handy, ${stamp}\n- Status: done\n- Result: Formular beantwortet\n`);
  }
  return repo;
}

export function longRepo() { return previewRepo({ names: ['open'], text: LONG_FORM }); }

/** A half filled form of the preview as the device keeps it: the picture question answered, a note, shown last: the third. */
export function previewDraft() {
  let nodes = parseForm(asSent(PREVIEW_FORM));
  const set = (find, value) => { nodes = setField(nodes, nodes.findIndex(find), value); };
  set((n) => n.options?.includes('Fassung B'), 'Fassung B');
  set((n) => n.text === 'Notiz', 'B klingt weicher, A ist deutlicher.');
  return { schluessel: `formular/${IDS.open}`, key: questionKey(nodes), values: fieldValues(nodes), at: 2, zeit: AT };
}
