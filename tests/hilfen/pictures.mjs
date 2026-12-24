// Pictures built in memory for tests, with invented GPS data. Nothing here comes from a camera.
import { crc32, deflateSync } from 'node:zlib';

/** Stands in the metadata of every test picture; if it is in the output, metadata went out. */
export const GPS_MARK = 'INVENTED-GPS-0N-0E';
export const ascii = (s) => Uint8Array.from(Buffer.from(s, 'latin1'));
export const concat = (...parts) => Uint8Array.from(Buffer.concat(parts.map((p) => Buffer.from(p))));

/** TIFF block of an Exif segment: a description with GPS_MARK and a GPS IFD with the position 1° N, 2° E. */
export function exifBlock() {
  const b = Buffer.alloc(200);
  b.write('MM\0*', 0, 'latin1'); b.writeUInt32BE(8, 4);
  const entry = (at, tag, type, count, value) => { b.writeUInt16BE(tag, at); b.writeUInt16BE(type, at + 2); b.writeUInt32BE(count, at + 4); if (typeof value === 'string') b.write(value, at + 8, 'latin1'); else b.writeUInt32BE(value, at + 8); };
  b.writeUInt16BE(2, 8);
  entry(10, 0x010e, 2, GPS_MARK.length + 1, 160);
  entry(22, 0x8825, 4, 1, 40);
  b.writeUInt16BE(4, 40);
  entry(42, 1, 2, 2, 'N\0'); entry(54, 2, 5, 3, 100); entry(66, 3, 2, 2, 'E\0'); entry(78, 4, 5, 3, 124);
  for (const [at, degrees] of [[100, 1], [124, 2]]) [degrees, 1, 0, 1, 0, 1].forEach((n, i) => b.writeUInt32BE(n, at + 4 * i));
  b.write(GPS_MARK, 160, 'latin1');
  return Uint8Array.from(b);
}

/** Puts the Exif segment behind the start marker of a JPEG; without one, of an empty JPEG that no decoder reads. */
export function jpegWithGps(jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])) {
  const body = concat(ascii('Exif\0\0'), exifBlock());
  const length = body.length + 2;
  return concat(jpeg.subarray(0, 2), [0xff, 0xe1, length >> 8, length & 255], body, jpeg.subarray(2));
}

/** The head of a HEIC or AVIF file with GPS_MARK behind it; no decoder reads it. */
export const heic = (brand = 'heic') => concat([0, 0, 0, 24], ascii(`ftyp${brand}\0\0\0\0mif1${brand}`), ascii(GPS_MARK));

export function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]);
  const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(body));
  return concat(head, body, tail);
}

/** A PNG of one pixel; `extra` chunks go in front of the picture data, `trailer` behind its end. */
export const png = (extra = [], trailer = new Uint8Array(0)) => concat([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10],
  pngChunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), ...extra, pngChunk('IDAT', deflateSync(Buffer.from([0, 200, 100, 50]))), pngChunk('IEND', []), trailer);

/** An endlessly looping GIF of one pixel; with `mark` it also carries a comment, XMP and a trailer. */
export function gif(mark = '') {
  const block = (s) => concat([s.length], ascii(s));
  const loop = concat([0x21, 0xff], block('NETSCAPE2.0'), [3, 1, 0, 0, 0]);
  const meta = mark ? concat([0x21, 0xfe], block(mark), [0], [0x21, 0xff], block('XMP DataXMP'), block(mark), [0]) : [];
  return concat(ascii('GIF89a'), [1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255], loop, meta,
    [0x21, 0xf9, 4, 0, 0, 0, 0, 0], [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0], [0x3b], ascii(mark));
}
