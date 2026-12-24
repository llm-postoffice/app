// Pictures without metadata: which format a file really has, and PNG and GIF without location, comments and other
// metadata. Photos are encoded again instead (verkleinern.js); bereiteVor in anhaenge.js decides. Pure, runs under node --test.

const text = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));
const HEIF_BRAND = /^(?:hei[cxms]|hev[cxms]|mif1|msf1|avi[fs]|crx )$/;
const RAW_START = /^(?:II\*\0|MM\0\*|IIU\0|IIR[OS]|FUJI)/;

/** The format by content: 'png', 'gif', 'photo' (JPEG, WebP, HEIC, AVIF, JPEG XL, TIFF, camera raw) or null. */
export function imageKind(bytes) {
  const start = text(bytes, 0, 12);
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (/^GIF8[79]a/.test(start)) return 'gif';
  if (start.startsWith('\xff\xd8\xff') || start.startsWith('\xff\x0a') || start.startsWith('\0\0\0\x0cJXL ')) return 'photo';
  if (start.startsWith('RIFF') && start.slice(8) === 'WEBP') return 'photo';
  if (start.slice(4, 8) === 'ftyp' && HEIF_BRAND.test(start.slice(8))) return 'photo';
  return RAW_START.test(start) ? 'photo' : null;
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// What a decoder needs for the pixels, their colours, their size and an animation; everything else goes, known or not
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);

/** The PNG with only the chunks of PNG_KEEP and nothing behind its end; null if it is damaged. */
export function stripPng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const parts = [bytes.subarray(0, 8)];
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return null;
    const type = text(bytes, at + 4, at + 8);
    if (PNG_KEEP.has(type)) parts.push(bytes.subarray(at, end));
    if (type === 'IEND') return join(parts);
    at = end;
  }
  return null;
}

/** The GIF without comments, XMP and other extensions (the loop stays) and nothing behind its end; null if it is damaged. */
export function stripGif(bytes) {
  const table = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  // The position behind a chain of sub-blocks, or past the end of the file
  const behind = (at) => { while (at < bytes.length && bytes[at] !== 0) at += bytes[at] + 1; return at + 1; };
  let at = 13 + table(bytes[10]);
  const parts = [bytes.subarray(0, at)];
  while (at < bytes.length) {
    if (bytes[at] === 0x3b) { parts.push(bytes.subarray(at, at + 1)); return join(parts); }
    let end;
    let keep = true;
    if (bytes[at] === 0x2c) end = behind(at + 11 + table(bytes[at + 9]));
    else if (bytes[at] === 0x21) {
      end = behind(at + 2);
      keep = bytes[at + 1] === 0xf9 || (bytes[at + 1] === 0xff && /^(?:NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(text(bytes, at + 3, at + 14)));
    } else return null;
    if (end > bytes.length) return null;
    if (keep) parts.push(bytes.subarray(at, end));
    at = end;
  }
  return null;
}
