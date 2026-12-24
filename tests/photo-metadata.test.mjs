// No photo leaves the app with its location or other metadata (js/anhaenge.js: bereiteVor). The pictures are built here;
// their GPS data is invented. Real decoding and encoding in Chromium is checked by tools/wege.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANHANG_MAX, basisZuBytes, bereiteVor } from '../js/anhaenge.js';
import { ascii, concat, gif, heic, jpegWithGps, png, pngChunk, GPS_MARK } from './hilfen/pictures.mjs';

const has = (bytes, text) => Buffer.from(bytes).includes(text);
const file = (name, typ, bytes) => ({ name, typ, groesse: bytes.length, bytes });
const encoded = (size) => async (blob, name) => ({ ok: true, blob: new Blob([new Uint8Array(size)], { type: 'image/jpeg' }), typ: 'image/jpeg', name: name.replace(/\.\w+$/, '.jpg') });
const undecodable = async () => ({ ok: false, grund: 'nicht-lesbar' });

test('case 1: the re-encoded photo goes out even when it is larger than the original', async () => {
  const photo = jpegWithGps();
  assert.ok(has(photo, GPS_MARK), 'the test picture carries GPS data');
  const r = await bereiteVor(file('a.jpg', 'image/jpeg', photo), encoded(photo.length + 500));
  assert.equal(r.ok, true);
  assert.equal(has(basisZuBytes(r.daten), GPS_MARK), false, 'the location is gone');
  assert.equal(r.groesse, photo.length + 500);
  assert.equal(r.vorher, undefined, 'the row must not say "verkleinert" for a larger file');
});

test('case 2: a photo that cannot be decoded is refused, whatever the reason, and the message says what helps', async () => {
  const photo = heic();
  for (const encode of [undecodable, async () => ({ ok: false, grund: 'nicht-verfuegbar' }), async () => { throw new Error('x'); }, null]) {
    const r = await bereiteVor(file('IMG_2.heic', 'image/heic', photo), encode);
    assert.equal(r.ok, false);
    assert.equal(r.daten, undefined);
    assert.match(r.fehler, /^IMG_2\.heic ist nicht angehängt: .*Ortsangabe.*JPEG/);
  }
});

test('the content decides, not the name or the type', async () => {
  for (const [name, typ] of [['scan.txt', 'text/plain'], ['IMG_3', ''], ['x.png', 'image/png'], ['x.gif', 'image/gif']]) {
    const r = await bereiteVor(file(name, typ, jpegWithGps()), encoded(9000));
    assert.equal(r.ok, true, name);
    assert.equal(has(basisZuBytes(r.daten), GPS_MARK), false, name);
    assert.equal((await bereiteVor(file(name, typ, heic()), undecodable)).ok, false, `${name} with HEIC content`);
  }
  // Formats the app never converted before: AVIF by type, TIFF and camera raw files by content
  assert.equal((await bereiteVor(file('a.avif', 'image/avif', heic('avif')), undecodable)).ok, false);
  assert.equal((await bereiteVor(file('a.dng', '', concat(ascii('II*\0'), ascii(GPS_MARK))), undecodable)).ok, false);
});

test('a small PNG keeps its pixels and loses its metadata without being encoded again', async () => {
  const never = async () => { throw new Error('encoded'); };
  const dirty = png([pngChunk('eXIf', ascii(GPS_MARK)), pngChunk('iTXt', ascii(`XML:com.adobe.xmp\0${GPS_MARK}`)), pngChunk('tEXt', ascii(GPS_MARK))], ascii(GPS_MARK));
  const r = await bereiteVor(file('shot.png', 'image/png', dirty), never);
  assert.equal(r.ok, true);
  assert.deepEqual([...basisZuBytes(r.daten)], [...png()], 'exactly the picture without the metadata');
  assert.deepEqual([r.name, r.typ, r.groesse, r.vorher], ['shot.png', 'image/png', png().length, undefined]);
  assert.equal((await bereiteVor(file('cut.png', 'image/png', dirty.subarray(0, 60)), never)).ok, false, 'a damaged PNG is refused');
});

test('a GIF keeps its frames and loses comments and XMP', async () => {
  const r = await bereiteVor(file('a.gif', 'image/gif', gif(GPS_MARK)), undecodable);
  assert.equal(r.ok, true);
  assert.deepEqual([...basisZuBytes(r.daten)], [...gif()]);
  assert.equal((await bereiteVor(file('a.gif', 'image/gif', gif(GPS_MARK).subarray(0, 40)), undecodable)).ok, false, 'a damaged GIF is refused');
});

test('other files stay byte for byte, a photo at the limit is encoded', async () => {
  const text = ascii('Zeile 1\n');
  assert.deepEqual([...basisZuBytes((await bereiteVor(file('log.txt', 'text/plain', text), undecodable)).daten)], [...text]);
  const big = concat(jpegWithGps(), new Uint8Array(ANHANG_MAX - jpegWithGps().length));
  const r = await bereiteVor(file('b.jpg', 'image/jpeg', big), encoded(ANHANG_MAX));
  assert.equal(r.ok && r.groesse, ANHANG_MAX);
  assert.equal(has(basisZuBytes(r.daten), GPS_MARK), false);
});
