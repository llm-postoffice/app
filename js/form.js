// The form of claude-form (lib/claude_form.py in claude-tools), rebuilt: parse, dump, questions and the text of the answer.
// Pure, runs under node --test; tests/form-tool.test.mjs compares it with the tool. The words of an answer go into data
// files, so they stay German and do not run through t().
import { LEERRAUM, ZIFFER, rstrip, strip, stripZeichen, zeilen } from './pytext.js';

export const FIELDS = ['radio', 'check', 'row', 'text'];

const HEADING_RE = /^(#{1,3}) (.+)$/;
const RADIO_RE = /^\(([ xX])\) (.+)$/;
const CHECK_RE = /^\[([ xX])\] (.+)$/;
const ROW_RE = /^\? (.+?): (.+)$/;
const TEXT_RE = /^> (.+?):(?: (.*))?$/;
const MORE_RE = /^>\| ?(.*)$/;
const FILE_RE = /^! (.+?)(?:: (.*))?$/;
const DONE_RE = new RegExp(`^Finished: (${ZIFFER}{4}-${ZIFFER}{2}-${ZIFFER}{2} ${ZIFFER}{2}:${ZIFFER}{2})$`, 'u');
const ENTRY_RE = /^Entry: ([0-9a-hjkmnp-tv-z]{3}-?[0-9a-hjkmnp-tv-z]{3})$/;
// [\W_] of Python is everything but letters and digits
const LOCAL_RE = /^[^\p{L}\p{N}]*(?:local[^\p{L}\p{N}]*only|nur[^\p{L}\p{N}]*lokal)(?![a-z]).*$/iu;
const ORIGIN_RE = new RegExp(`^Origin: ([^${LEERRAUM}]+) (.+)$`, 'u');
const PROPOSAL_RE = new RegExp(`[${LEERRAUM}]*\\((?:proposal|Vorschlag)\\)`, 'giu');
const STEP_RE = /^(?:Step|Schritt) ([0-9]+)(?![\p{L}\p{N}_])/u;
const SPACES_RE = new RegExp(`[${LEERRAUM}]+`, 'u');
const PICTURES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg']);
const VERDICTS = new Set(['PASS', 'FAIL', 'BLOCKED', 'SKIP']);

/** The file name without folders, as Path(…).name in Python. */
export const baseName = (path) => path.split('/').filter((p) => p && p !== '.').at(-1) ?? '';

/** The extension in lower case without the dot, '' without one (a leading or trailing dot is none). */
export function extension(name) {
  const base = baseName(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : '';
}

const isPicture = (node) => node.kind === 'file' && PICTURES.has(extension(strip(node.text)));

/** The option inside "(option)" when the outer brackets belong together, else null. */
function unwrap(option) {
  if (!([...option].length > 2 && option.startsWith('(') && option.endsWith(')'))) return null;
  let depth = 0;
  for (let i = 0; i < option.length - 1; i++) {
    depth += (option[i] === '(') - (option[i] === ')');
    if (depth === 0) return null;
  }
  return option.slice(1, -1);
}

/** One line as a node, without `line`; null when it only continues the text field before it. */
function parseLine(line, before, number) {
  let m;
  if ((m = HEADING_RE.exec(line))) return { kind: `h${m[1].length}`, text: m[2] };
  if ((m = RADIO_RE.exec(line))) return { kind: 'radio', text: m[2], value: m[1] !== ' ', group: before?.kind === 'radio' ? before.group : number };
  if ((m = CHECK_RE.exec(line))) return { kind: 'check', text: m[2], value: m[1] !== ' ' };
  if ((m = ROW_RE.exec(line))) {
    const options = m[2].split('|').map(strip);
    return { kind: 'row', text: m[1], value: options.map(unwrap).find(Boolean) ?? '', options: options.map((o) => unwrap(o) || o) };
  }
  if ((m = TEXT_RE.exec(line))) return { kind: 'text', text: m[1], value: m[2] ?? '' };
  if ((m = MORE_RE.exec(line)) && before?.kind === 'text') {
    before.value += `\n${m[1]}`;
    return null;
  }
  if ((m = DONE_RE.exec(line))) return { kind: 'done', text: m[1] };
  if ((m = ENTRY_RE.exec(line))) return { kind: 'entry', text: line, id: m[1] };
  if (LOCAL_RE.test(line)) return { kind: 'local', text: line };
  if (ORIGIN_RE.test(line)) return { kind: 'origin', text: line };
  if ((m = FILE_RE.exec(line))) return { kind: 'file', text: m[1], caption: m[2] ?? null, number: 0 };
  return { kind: 'p', text: line };
}

/** Pictures on lines without a gap belong together. */
function pictureGroups(nodes) {
  const groups = [[]];
  for (const node of nodes) {
    if (isPicture(node)) groups.at(-1).push(node);
    else if (groups.at(-1).length) groups.push([]);
  }
  return groups.filter((g) => g.length);
}

/**
 * The text as nodes { kind, text, value?, group?, options?, caption?, number?, mark?, line }; dumpForm() turns them back.
 * Pictures that stand together are numbered from two on; captions that are all different capital letters name them (`mark`).
 */
export function parseForm(text) {
  const nodes = [];
  zeilen(String(text)).forEach((line, i) => {
    const node = parseLine(line, nodes.at(-1), i + 1);
    if (node) nodes.push({ ...node, line: i + 1 });
  });
  for (const group of pictureGroups(nodes)) {
    if (group.length < 2) continue;
    group.forEach((node, i) => { node.number = i + 1; });
    const marks = group.map((node) => strip(node.caption ?? ''));
    if (new Set(marks).size === marks.length && marks.every((mark) => /^[A-Z]$/.test(mark))) {
      group.forEach((node, i) => { node.mark = marks[i]; });
    }
  }
  return nodes;
}

function dumpNode({ kind, text, value, options, caption }) {
  switch (kind) {
    case 'h1': case 'h2': case 'h3': return `${'#'.repeat(Number(kind[1]))} ${text}`;
    case 'radio': return `(${value ? 'x' : ' '}) ${text}`;
    case 'check': return `[${value ? 'x' : ' '}] ${text}`;
    case 'row': return `? ${text}: ${options.map((o) => (o === value ? `(${o})` : o)).join(' | ')}`;
    case 'text': {
      const [first, ...more] = value.split('\n');
      return [`> ${text}: ${first}`, ...more.map((line) => `>| ${line}`)].map(rstrip).join('\n');
    }
    case 'done': return `Finished: ${text}`;
    case 'file': return `! ${text}${caption === null ? '' : `: ${caption}`}`;
    default: return text;
  }
}

/** The nodes as text, ending with exactly one line break. */
export const dumpForm = (nodes) => `${nodes.map(dumpNode).join('\n')}\n`;

/** Names the questions without the answers: two forms ask the same when their keys are equal. */
export const questionKey = (nodes) => JSON.stringify(nodes.filter((n) => FIELDS.includes(n.kind)).map((n) => [n.kind, n.text, n.options ?? null]));

/** [{ title, fields }] per heading that has fields; `fields` are positions in `nodes`, without a heading `title` is ''. */
export function formQuestions(nodes) {
  const groups = [{ title: '', fields: [] }];
  nodes.forEach((n, i) => {
    if (['h1', 'h2', 'h3'].includes(n.kind)) groups.push({ title: n.text, fields: [] });
    else if (FIELDS.includes(n.kind)) groups.at(-1).fields.push(i);
  });
  return groups.filter((g) => g.fields.length);
}

/** The titles of the questions without any answer. */
export const openQuestions = (nodes) => formQuestions(nodes)
  .filter((q) => !q.fields.some((i) => nodes[i].value))
  .map((q) => q.title || nodes[q.fields[0]].text);

/** A copy of the nodes with the field at position `index` set. */
export function setField(nodes, index, value) {
  const copy = nodes.map((n) => ({ ...n }));
  const node = copy[index];
  if (!FIELDS.includes(node?.kind)) throw new Error(`no field at position ${index}`);
  if (node.kind === 'radio' || node.kind === 'check') {
    if (node.kind === 'radio' && value === true) {
      for (const other of copy) if (other.kind === 'radio' && other.group === node.group) other.value = false;
    }
    node.value = value === true;
  } else if (node.kind === 'row') node.value = node.options.includes(value) ? value : '';
  else node.value = strip(zeilen(String(value)).join('\n'));
  return copy;
}

/** The values of all fields in their order. */
export const fieldValues = (nodes) => nodes.filter((n) => FIELDS.includes(n.kind)).map((n) => n.value);

/** A copy of the nodes with these values, one per field. */
export function withValues(nodes, values) {
  const count = fieldValues(nodes).length;
  if (values.length !== count) throw new Error(`${values.length} values for ${count} fields`);
  let next = 0;
  return nodes.map((n) => (FIELDS.includes(n.kind) ? { ...n, value: values[next++] } : { ...n }));
}

const withoutProposal = (text) => text.replace(PROPOSAL_RE, '');

/** Per question { title, chosen, proposed, note }; answer and proposal are '' without one. */
export function formAnswers(nodes) {
  return formQuestions(nodes).map(({ title, fields }) => {
    const chosen = [];
    const proposed = [];
    const notes = [];
    for (const n of fields.map((i) => nodes[i])) {
      if (n.kind === 'radio' || n.kind === 'check') {
        if (n.value) chosen.push(n.text);
        if (n.text.search(PROPOSAL_RE) >= 0) proposed.push(withoutProposal(n.text));
      } else if (n.kind === 'row' && n.value) chosen.push(`${n.text}: ${n.value}`);
      else if (n.kind === 'text' && n.value) notes.push(strip(n.value).split(SPACES_RE).join(' '));
    }
    return { title: title || nodes[fields[0]].text, chosen: chosen.map(withoutProposal).join(', '), proposed: proposed.join(', '), note: notes.join(' ') };
  });
}

/** The answer to a question: one line per question, "Title: answer · note". */
export function questionAnswer(nodes) {
  const lines = formAnswers(nodes).map(({ title, chosen, proposed, note }) => {
    const answer = chosen || (note ? '' : proposed ? `${proposed} (nicht beantwortet, Vorschlag gilt)` : 'nicht beantwortet');
    return `${title}: ${[answer, note].filter(Boolean).join(' · ')}`;
  });
  return `${lines.join('\n')}\n`;
}

/**
 * The answer to a test; `steps` are the numbers of the open steps. The question "### Schritt 2: …" gives the verdict of
 * step 2, its free text the sentence. An open step takes the proposal. { text } with lines "N: WORD sentence", or
 * { missing } with the steps that have neither: then nothing may be sent, or a test would pass unseen.
 */
export function testAnswer(nodes, steps) {
  const words = new Map();
  for (const { title, chosen, proposed, note } of formAnswers(nodes)) {
    const m = STEP_RE.exec(title);
    if (!m) continue;
    const first = strip(chosen || proposed).split(SPACES_RE)[0];
    const word = stripZeichen(first, '.,:;').toUpperCase();
    if (!VERDICTS.has(word)) continue;
    let sentence = note || (word !== 'PASS' ? 'im Formular ohne Satz' : '');
    if (!chosen) sentence = ['(nicht beantwortet, Vorschlag gilt)', note].filter(Boolean).join(' ');
    words.set(Number(m[1]), strip(`${word} ${sentence}`));
  }
  const missing = steps.filter((n) => !words.has(n));
  return missing.length ? { missing } : { text: steps.map((n) => `${n}: ${words.get(n)}\n`).join('') };
}

/** The text of the attachment that goes back: without Entry, files by name only, the last line says when it was finished. */
export function finishedCopy(nodes, stamp) {
  const kept = nodes.filter((n) => n.kind !== 'entry' && n.kind !== 'done')
    .map((n) => (n.kind === 'file' ? { ...n, text: baseName(n.text) } : n));
  return dumpForm([...kept, { kind: 'done', text: stamp }]);
}

/** "Local only": the files of the form never left their machine. */
export const isLocalOnly = (nodes) => nodes.some((n) => n.kind === 'local');

/** { host, path } of the line "Origin: HOST PATH" (where the original lies), or null. */
export function originOf(nodes) {
  const node = nodes.find((n) => n.kind === 'origin');
  const m = node && ORIGIN_RE.exec(node.text);
  return m ? { host: m[1], path: m[2] } : null;
}
