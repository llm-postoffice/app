// The files a form names, among the attachments of its entry: type, parts and loading. Pure but for the holder that loads
// (anhangholer.js). A file over 1 MiB travels in parts NAME.part1of3 (claude-post, form_attachments).
import { basisZuBytes, speicherTyp, typVon } from './anhaenge.js';
import { baseName, extension, isLocalOnly } from './form.js';
import { strip } from './pytext.js';

/** All files of one form together, as the post tool allows them. */
export const FORM_MAX_BYTES = 16 * 1024 * 1024;

// What the browser can show or play; SVG can carry script and stays a plain file
const MEDIA = {
  image: { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' },
  audio: { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg' },
  video: { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg' },
};
const TEXT = new Set(['txt', 'log', 'md', 'csv', 'json']);

function typeOf(name) {
  const ext = extension(name);
  for (const [kind, types] of Object.entries(MEDIA)) if (Object.hasOwn(types, ext)) return { kind, type: types[ext] };
  return { kind: TEXT.has(ext) ? 'text' : 'file', type: speicherTyp(typVon(name)) };
}

const sizeOf = (parts) => parts.reduce((n, p) => n + p.groesse, 0);

/** The attachments that make up `name`, in order; null when it or a part is missing or all of it is too large. */
function partsOf(name, attachments) {
  let parts = attachments.filter((a) => a.name === name).slice(0, 1);
  if (!parts.length) {
    const found = [];
    for (const a of attachments) {
      const m = a.name.startsWith(`${name}.part`) && /^([1-9][0-9]*)of([1-9][0-9]*)$/.exec(a.name.slice(name.length + '.part'.length));
      if (m) found.push({ a, n: Number(m[1]), of: Number(m[2]) });
    }
    found.sort((x, y) => x.n - y.n);
    if (!found.length || found.some((p, i) => p.n !== i + 1 || p.of !== found.length)) return null;
    parts = found.map((p) => p.a);
  }
  return sizeOf(parts) > FORM_MAX_BYTES ? null : parts;
}

/**
 * Per file node { node, name, type, kind, size, parts, missing }. `attachments` are those of the entry itself (without
 * ulid), as anhaengeVon() gives them. kind is image, audio, video, text or file; missing is null, 'local' (the form says
 * Local only) or 'gone' (the file or a part is not there).
 */
export function formFiles(nodes, attachments) {
  const local = isLocalOnly(nodes);
  return nodes.filter((n) => n.kind === 'file').map((node) => {
    const name = baseName(strip(node.text));
    const parts = local ? null : partsOf(name, attachments);
    return { node, name, ...typeOf(name), size: parts ? sizeOf(parts) : 0, parts: parts ?? [], missing: local ? 'local' : parts ? null : 'gone' };
  });
}

/** Loads the parts one after the other: { ok: true, bytes, type } or the first { ok: false, art } of the holder. */
export async function loadFormFile(holder, file) {
  if (file.missing) return { ok: false, art: 'missing' };
  const pieces = [];
  for (const part of file.parts) {
    const result = await holder.inhalt(part);
    if (!result.ok) return result;
    pieces.push(basisZuBytes(result.daten));
  }
  const bytes = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return { ok: true, bytes, type: file.type };
}
