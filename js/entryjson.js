// The fields of `claude-post --json` (without `full` and `local`) for one entry: port of entry_json, progress_of,
// afk_trace, wait_text and moved_at of the post tool. The app's views do not read it; the tests compare it with the
// tool field by field. The state of a claude-afk run that the views show comes from afkstand.js, which has its own
// words. The German words below are data: they must equal the tool's output, so they do not go through t().
import { ID_RE, idMitStrich, isoText, lokalesDatum, parseZeit, ulidZeit, zeitText } from './format.js';
import { LEERRAUM, strip } from './pytext.js';
import { sichtbar } from './urteil.js';
import {
  absender, adressen, anDich, finde, geschlossenAm, projektDes, vertrauen,
} from './zustand.js';

/** PROGRESS_WORDS: state key to [short form for the status column, sentence]. */
const PROGRESS_WORDS = {
  running: ['in Arbeit', 'in Arbeit auf {host} seit {since}'],
  queued: ['eingereiht', 'eingereiht für {host}'],
  review: ['beim Wächter', 'bearbeitet, wartet auf den Wächter'],
  evaluated: ['wartet auf Ja', 'bewertet, wartet auf dein Ja'],
  passed: ['Merge offen', 'fertig, wartet auf Merge'],
  flawed: ['mit Mängeln', 'freigegeben mit Mängeln, wartet auf Merge'],
  unpushed: ['nicht gepusht', 'freigegeben, aber nicht gepusht'],
  no_commit: ['ohne Commit', 'freigegeben ohne Commit, wartet auf Durchsicht'],
  no_commit_flawed: ['mit Mängeln', 'freigegeben mit Mängeln ohne Commit, wartet auf Durchsicht'],
  chosen: ['Wahl getroffen', 'Wahl getroffen, wartet auf eine Sitzung'],
  rejected: ['abgelehnt', 'vom Wächter abgelehnt'],
  blocked: ['Lauf blockiert', 'Lauf blockiert, Grund im letzten Nachtrag'],
  stopped: ['abgebrochen', 'Lauf abgebrochen, wartet auf eine neue Sitzung'],
  conflict: ['Merge-Konflikt', 'Konflikt beim Merge, wartet auf eine Sitzung'],
  merged: ['auf {branch}', 'auf {branch}, wartet auf Durchsicht'],
  released: ['veröffentlicht', 'veröffentlicht, wartet auf Durchsicht'],
};

const VERDICT = /^Wächter \([^\n]*claude-afk\): (PASS|WARN|FAIL)(?![\p{L}\p{N}_])/u;
const NO_COMMIT = /(?<![^\n])Ort: keine Commits\.(?![^\n])/;
const MERGED = new RegExp(`^claude-afk, Lauf [^${LEERRAUM}]+: (?:auf ([^${LEERRAUM}]+) übernommen|PR [^\\n]*?gemergt)`, 'u');
const STOPPED = /^claude-afk: [^\n]*(?:Lauf [^\n]+ beendet|abgebrochen|vorzeitig)/;
const JOB_HOST = new RegExp(`(?<![^\\n])Rechner: ([^${LEERRAUM}]+)(?![^\\n])`, 'u');

const AFK_LABEL = 'afk';
const closed = (status) => status === 'done' || status === 'dropped';
const labelsOf = (e) => (e.head.get('Labels') || '').split(',').map(strip).filter(Boolean);
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, name) => values[name]);

/** human_time: local time, only the clock when it is the day of `at`. */
function humanTime(ms, at) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  const clock = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return lokalesDatum(ms) === lokalesDatum(at) ? clock : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clock}`;
}

/** _short: one clean line of at most `n` characters (code points, as in Python). */
function short(text, n = 60) {
  const chars = [...sichtbar(text || '', true)];
  return chars.length <= n ? chars.join('') : `${chars.slice(0, n - 1).join('')}…`;
}

/** Host and start of the running claim: the first of the latest claims of the same holder in a row. */
function runningSince(e, holder) {
  let host = null;
  let since = null;
  for (let i = e.events.length - 1; i >= 0; i--) {
    const ev = e.events[i];
    if (ev.type !== 'status') continue;
    if (ev.doc.get('Status') !== 'in_progress' || (ev.doc.get('Holder') || holder) !== holder) break;
    const parts = (ev.doc.get('By') || '').split(',');
    if (parts.length > 2) host = strip(parts[1]);
    since = ulidZeit(ev.ulid);
  }
  return { host, since };
}

/**
 * The part of wait_text that progress needs: the sentence when the first unmet condition waits for the user,
 * otherwise null.
 */
function waitsForUser(st, ledger) {
  const first = st.conditions.find(({ met }) => !met);
  if (!first || !['done', 'answered'].includes(first.c.kind)) return null;
  const target = finde(ledger.eintraege, first.c.arg);
  if (!target || ledger.wirksamerStatus(target).status === 'dropped' || !anDich(target)) return null;
  const review = st.review ? `, Wiedervorlage am ${st.review}` : '';
  const what = { question: 'Antwort', approval: 'Freigabe', test: 'Abnahme' }[target.head.get('Kind')];
  const text = what ? `wartet auf deine ${what} zu ${idMitStrich(target.id)}${review}`
    : `wartet auf dich: ${idMitStrich(target.id)} ${short(target.head.title)}${review}`;
  return { short: 'auf dich', text };
}

/**
 * afk_trace: the last trace claude-afk left on an entry as { key, when, values }. A claim deletes the trace before it,
 * external text does not count, and an entry given back with "wartet auf Wahl" is not finished after a verdict.
 */
function afkTrace(e) {
  let key = null;
  let when = null;
  let values = {};
  let choice = null;
  for (const ev of e.events) {
    if (vertrauen(ev.doc) === 'external') continue;
    let found = null;
    let extra = {};
    if (ev.type === 'status') {
      const note = ev.doc.get('Note') || '';
      const ours = note.startsWith('claude-afk: ');
      if (ev.doc.get('Status') === 'in_progress') { key = when = choice = null; values = {}; }
      else if (ours && note.includes('wartet auf Wahl')) choice = ulidZeit(ev.ulid);
      else if (ours && note.includes('wartet auf Durchsicht')) found = 'review';
      else if (ours && note.includes('wartet auf dein Ja')) found = 'evaluated';
      else if ((key === null || key === 'review') && STOPPED.test(note)) found = 'stopped';
    } else if (ev.type === 'addendum') {
      const body = ev.doc.body || '';
      const verdict = VERDICT.exec(body);
      const merged = MERGED.exec(body);
      if (verdict) {
        found = { PASS: 'passed', WARN: 'flawed', FAIL: 'rejected' }[verdict[1]];
        if (found !== 'rejected' && body.includes('\nNicht gepusht (BLOCKED)')) found = 'unpushed';
        else if (found !== 'rejected' && NO_COMMIT.test(body)) found = found === 'passed' ? 'no_commit' : 'no_commit_flawed';
      } else if (body.startsWith('claude-afk: BLOCKED.')) found = 'blocked';
      else if (merged) { found = 'merged'; extra = { branch: sichtbar(merged[1] || 'main', true) }; }
      else if (body.startsWith('claude-afk, Lauf ')) {
        const line = body.split('\n', 1)[0];
        if (line.includes('Konflikt bei der Übernahme')) found = 'conflict';
        else if (line.includes(': veröffentlicht in ')) found = 'released';
      }
    }
    if (found) { key = found; when = ulidZeit(ev.ulid); values = extra; }
  }
  if (choice !== null && !['rejected', 'blocked', 'stopped', 'conflict', 'evaluated'].includes(key)) {
    return { key: 'chosen', when: Math.max(choice, when ?? choice), values: {} };
  }
  return { key, when, values };
}

const ledgerJobs = new WeakMap();

/** afk_jobs: the jobs for claude-afk (label afk) of an entry, read once per ledger. */
function afkJobs(ledger, id) {
  let jobs = ledgerJobs.get(ledger);
  if (!jobs) {
    ledgerJobs.set(ledger, jobs = new Map());
    for (const e of ledger.eintraege.values()) {
      const parent = e.head.get('Parent');
      if (parent && labelsOf(e).includes(AFK_LABEL) && vertrauen(e.head) !== 'external') {
        if (!jobs.has(parent)) jobs.set(parent, []);
        jobs.get(parent).push(e);
      }
    }
  }
  return jobs.get(id) ?? [];
}

/** progress_of: { state, short, text, mine } for a living entry, otherwise null. `mine`: it waits for the user. */
function progressOf(e, st, ledger) {
  if (closed(st.status)) return null;
  const result = (key, mine = false, values = {}) => {
    const [shortForm, text] = PROGRESS_WORDS[key];
    return { state: key, short: fill(shortForm, values), text: fill(text, values), mine };
  };
  if (st.status === 'in_progress') {
    if (!(st.holder || '').startsWith('session:')) return null;
    const { host, since } = runningSince(e, st.holder);
    if (!host || since === null) return null;
    return result('running', false, { host: sichtbar(host, true), since: humanTime(since, ledger.at) });
  }
  if (st.status === 'waiting' && !st.ready) {
    const wait = waitsForUser(st, ledger);
    return wait ? { state: 'answer', short: wait.short, text: wait.text, mine: true } : null;
  }
  const { key, when, values } = afkTrace(e);
  const jobs = afkJobs(ledger, e.id).filter((j) => !closed(ledger.zustand(j).status));
  if (jobs.length) {
    const job = jobs.reduce((a, b) => (ledger.zustand(b).created > ledger.zustand(a).created ? b : a));
    const host = JOB_HOST.exec(job.head.body || '');
    if (host && (key === null || ledger.zustand(job).created > when)) return result('queued', false, { host: sichtbar(host[1], true) });
  }
  return key ? result(key, key === 'evaluated', values) : null;
}

/** moved_at: the last movement of an entry: created, latest event or newest job for claude-afk. */
const movedAt = (e, st, ledger) => Math.max(st.created, ...e.events.map((ev) => ulidZeit(ev.ulid)),
  ...afkJobs(ledger, e.id).map((j) => ledger.zustand(j).created));

/** The fields of the tool's JSON output for one entry; `ledger` is the Hauptbuch that holds it. */
export function eintragJson(e, ledger) {
  const st = ledger.zustand(e);
  const head = e.head;
  const closedTime = geschlossenAm(e, st);
  return {
    id: e.id, kind: head.get('Kind'), title: head.title, to: adressen(e), project: projektDes(e), from: head.get('From'),
    labels: labelsOf(e),
    priority: st.priority, urgent: st.urgent, status: st.status,
    effective_status: st.status === 'waiting' && st.ready ? 'open' : st.status,
    ready: st.ready, ready_reason: st.ready_reason,
    holder: st.holder, until: st.until === null ? null : zeitText(st.until),
    conditions: st.conditions.map(({ c, met }) => ({ text: c.text, met })),
    trust: vertrauen(head), claimed_sender: absender(head), created: isoText(st.created),
    parent: head.get('Parent'), aliases: head.getall('Alias'), review: st.review,
    closed: closedTime === null ? null : isoText(closedTime), result: st.result, reason: st.reason,
    moved: isoText(movedAt(e, st, ledger)), progress: progressOf(e, st, ledger), body: head.body,
  };
}
