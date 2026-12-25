// Abgleich: liest die Einträge aus dem Datenrepo über die GitHub-API in die Datenbank des Geräts. Gewählt nach der
// Probe E6 (Archiv scheitert an CORS, verschachtelte GraphQL-Bäume sind unzuverlässig):
//  1. Baum per REST (git/trees) mit cache 'no-store' (GitHub sendet max-age=60). The whole tree never comes in one
//     request, since GitHub cuts a list off at 100,000 entries or 7 MB: first the root (with our own If-None-Match; a 304
//     costs no limit), then entries/, both without recursive, then recursive only the folders below entries/ whose tree
//     sha is new. Gefiltert auf projects.md und die Dateien der Eintragsordner unter entries/.
//  2. Folders of the list: up to BAUM_STAPEL of them per REST (one request each, the cheapest for a later sync), more by
//     GraphQL, BAUM_STAPEL per query and PARALLEL queries at once. Attachments folders are one level deeper and get the
//     same query.
//  3. Fehlende Prüfsummen per GraphQL object(oid:), STAPEL Aliase je Abfrage (500 brauchen 1,1 bis 1,7 s), PARALLEL
//     Abfragen gleichzeitig. Der POST bleibt ohne no-store, damit der Preflight im Cache bleibt. What gives no text
//     (binary, cut off) comes over REST.
//  In 2 and 3 alike: what GitHub leaves out of an answer is asked again. A failed query (5xx, network, timeout) is tried
//  once more, then in two halves; only what still fails comes one by one over REST, at most REST_GRENZE of each kind.
//  Beyond that the sync stops, and the next one goes on with what is missing.
// Der Abgleich bekommt fetch und die Datenbank als Parameter und läuft so unter node --test gegen eine Mock-Quelle.
// Fortsetzung: Ein neuer Baum steht als 'neu' in der Datenbank, jede geladene Datei ist sofort gespeichert; bricht der
// Abgleich ab, macht der nächste dort weiter. The same holds for the list itself: each folder of it is stored in 'baum' as
// 'ordner:NAME' as soon as it arrives. Erst wenn alle Dateien da sind, wird 'neu' zu 'stand', und was der Baum
// nicht mehr nennt, fällt weg. Gelesen wird immer aus 'stand', der Zustand springt also nie halb um.

import { ANHANG_MAX, anhangPfad, anhangPfadVon } from './anhaenge.js';

import { DEADLINE_MS, DeadlineError, TRIES, fetchWithDeadline, withRetries } from './deadline.js';
import { t } from './i18n.js';

export const API = 'https://api.github.com';
export const STAPEL = 500;
export const BAUM_STAPEL = 10;       // with 40 folders an answer takes up to 10 s, at which GitHub gives up
export const REST_GRENZE = 500;      // GitHub allows 5000 requests an hour, far fewer than there are files
export const PARALLEL = 4;
const FOLDER = 'ordner:';            // key prefix of a stored folder of the list in the store 'baum'
const PROGRESS_FROM = 10;            // report the list as progress only when more folders than this are due
const SHA_RE = /^[0-9a-f]{40}$/;
const REPO_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const ZWEIG_RE = /^[A-Za-z0-9_./-]+$/;

/**
 * Ein Fehler des Abgleichs. `art` sagt, was die Anzeige tun soll:
 *   token (401), limit (GitHub bremst; bis = Zeitpunkt in ms oder null), verboten (403 ohne Limit),
 *   nicht-gefunden (404), zu-gross (Baum abgeschnitten), netz (keine Antwort), antwort (anderer Status),
 *   unvollstaendig (GraphQL keeps failing and the single requests of this sync are used up),
 *   einstellung (Repo oder Zweig ungültig), abgebrochen.
 */
export class AbgleichFehler extends Error {
  constructor(art, meldung, einzelheiten = {}) {
    super(meldung);
    this.name = 'AbgleichFehler';
    this.art = art;
    Object.assign(this, einzelheiten);
  }
}

export async function antwortFehler(res, jetzt) {
  const status = res.status;
  if (status === 401) return new AbgleichFehler('token', 'Token abgelehnt', { status });
  if (status === 403 || status === 429) {
    let nachricht = '';
    try { nachricht = String((await res.json())?.message ?? ''); } catch { /* kein JSON */ }
    const rest = res.headers.get('x-ratelimit-remaining');
    if (status === 429 || rest === '0' || /rate limit/i.test(nachricht)) {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      const warte = Number(res.headers.get('retry-after'));   // null wird zu 0 und zählt nicht
      const bis = warte > 0 ? jetzt() + warte * 1000 : reset > 0 ? reset * 1000 : null;
      return new AbgleichFehler('limit', 'GitHub bremst', { status, bis });
    }
    return new AbgleichFehler('verboten', 'Zugriff verweigert', { status });
  }
  if (status === 404) return new AbgleichFehler('nicht-gefunden', 'Repo nicht gefunden', { status });
  return new AbgleichFehler('antwort', `GitHub antwortet mit Status ${status}`, { status });
}

function lesbaresLimit(kopf) {
  const zahl = (n) => { const v = kopf.get(n); return v === null || v === '' ? null : Number(v); };
  const reset = zahl('x-ratelimit-reset');
  return { verbleibend: zahl('x-ratelimit-remaining'), grenze: zahl('x-ratelimit-limit'), zuruecksetzen: reset === null ? null : reset * 1000 };
}

const noAnswer = (ms) => new AbgleichFehler('netz', 'Keine Antwort von GitHub', { frist: ms });

/** Ruft fetch auf und übersetzt Netzfehler und Abbruch in AbgleichFehler; merkt Limit und Serverzeit. */
async function anfrage(ctx, art, url, init) {
  if (ctx.signal?.aborted) throw new AbgleichFehler('abgebrochen', 'Abgleich abgebrochen');
  ctx.anfragen[art]++;
  let res;
  try {
    res = await withRetries(() => fetchWithDeadline(ctx.fetch, url, { ...init, signal: ctx.signal }, { ms: ctx.ms, readBody: art !== 'anhang' }),
      // A GraphQL query is repeated and then halved by askGraphql, so it gets one try here
      { onRetry: ctx.onRetry, tries: art === 'graphql' ? 1 : TRIES });
  } catch (e) {
    if (e instanceof DeadlineError) throw noAnswer(ctx.ms);
    if (e?.name === 'AbortError' || ctx.signal?.aborted) throw new AbgleichFehler('abgebrochen', 'Abgleich abgebrochen');
    throw new AbgleichFehler('netz', 'Keine Antwort von GitHub', { ursache: String(e?.message ?? e) });
  }
  const limit = lesbaresLimit(res.headers);
  if (limit.verbleibend !== null) ctx.limit = limit;
  const datum = res.headers.get('date');
  if (datum && Number.isFinite(Date.parse(datum))) ctx.serverzeit = Date.parse(datum);
  return res;
}

const kopf = (ctx) => ({ Authorization: `Bearer ${ctx.token}` });

/** Liest den JSON-Körper; eine Antwort, die keiner ist (etwa die Seite eines Proxys), ist ein Fehler der Art antwort. */
async function jsonVon(res) {
  try {
    return await res.json();
  } catch {
    throw new AbgleichFehler('antwort', 'GitHub antwortet nicht mit JSON', { status: res.status });
  }
}

/**
 * Which paths does the app read at once? projects.md, the files of the entry folders (entries/XX/ID/FILE) and form.txt
 * among the attachments of an entry or an addendum, so that a form works without network. Other attachments stay out: they
 * are binary and large. The tree names them with name and size (baum.anhaenge); their content is loaded when the user
 * opens one (holeAnhang).
 */
export const liestApp = (pfad) => pfad === 'projects.md' || (pfad.startsWith('entries/') && pfad.split('/').length <= 4)
  || anhangPfad(pfad)?.name === 'form.txt';

/**
 * The rule by which a stored state was read. A state with another one gets no ETag, so the tree comes in full once and
 * the paths added since are loaded. Raise it whenever liestApp reads more or the stored form of the list changes.
 */
export const LESART = 2;

/** One request for one tree (a branch or a tree sha); null on 304. */
async function holeBaum(ctx, ref, { etag = null, recursive = false } = {}) {
  const k = kopf(ctx);
  if (etag) k['If-None-Match'] = etag;
  const res = await anfrage(ctx, 'baum', `${API}/repos/${ctx.repo}/git/trees/${ref}${recursive ? '?recursive=1' : ''}`, { headers: k, cache: 'no-store' });
  if (res.status === 304) return null;
  if (!res.ok) throw await antwortFehler(res, ctx.jetzt);
  const j = await jsonVon(res);
  if (j.truncated) throw new AbgleichFehler('zu-gross', 'Die Liste der Dateien ist zu groß für eine Anfrage');
  // Eine Antwort ohne Liste darf nie als leeres Repo gelten: der Abschluss räumt, was der Baum nicht nennt, weg.
  if (!Array.isArray(j.tree) || typeof j.sha !== 'string') throw new AbgleichFehler('antwort', 'GitHub liefert keine Dateiliste', { status: res.status });
  return { sha: j.sha, etag: res.headers.get('etag'), tree: j.tree };
}

/** Adds what the app keeps of one blob of a tree to { eintraege, anhaenge }; `praefix` is the folder of the tree. */
function merke(liste, t, praefix) {
  if (t.type !== 'blob' || !SHA_RE.test(t.sha)) return;
  const pfad = praefix + t.path;
  if (liestApp(pfad)) liste.eintraege.push({ pfad, sha: t.sha });
  const a = anhangPfad(pfad);
  if (a) liste.anhaenge.push({ ...a, sha: t.sha, groesse: Number.isFinite(t.size) ? t.size : 0 });
}

const anhaengen = (liste, teil) => {
  for (const e of teil.eintraege) liste.eintraege.push(e);
  for (const a of teil.anhaenge) liste.anhaenge.push(a);
};

/** Counts down the single requests that may still stand in for failed queries, for folders or for files. */
function restBudget(grenze) {
  let left = grenze;
  return {
    full: false,
    take(shas) {
      const part = shas.slice(0, left);
      left -= part.length;
      if (part.length < shas.length) this.full = true;
      return part;
    },
    check() {
      if (this.full) throw new AbgleichFehler('unvollstaendig', t('GraphQL keeps failing and the single requests of this sync are used up'));
    },
  };
}

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

const checkAbort = (ctx) => { if (ctx.signal?.aborted) throw new AbgleichFehler('abgebrochen', 'Abgleich abgebrochen'); };

/**
 * Asks for `shas` with `query`, which keeps what an answer holds and returns the ids it dealt with. Returns the ids
 * GraphQL does not give. A failed query is tried once more, then in two halves.
 */
async function askGraphql(shas, query, again = true, halve = true) {
  let open = shas;
  while (open.length) {
    let dealt;
    try {
      dealt = await query(open);
    } catch (e) {
      if (!(e instanceof AbgleichFehler) || ENDGUELTIG.has(e.art)) throw e;
      // A 502 or a timeout often passes; a smaller query costs GitHub less
      if (again) return askGraphql(open, query, false, halve);
      if (!halve || open.length < 2) return open;
      const half = Math.ceil(open.length / 2);
      return [...await askGraphql(open.slice(0, half), query, false, false), ...await askGraphql(open.slice(half), query, false, false)];
    }
    // GitHub leaves out of an answer what costs it too much: ask again while each answer brings something
    if (!dealt.size) break;
    open = open.filter((sha) => !dealt.has(sha));
  }
  return open;
}

/** The entries of a GraphQL tree as REST lists them, two levels deep; null if the answer is broken. */
function flatten(entries) {
  const tree = [];
  const add = (e, prefix) => {
    if (typeof e?.name !== 'string' || !SHA_RE.test(e.oid)) return false;
    tree.push({ path: prefix + e.name, type: e.type, sha: e.oid, size: e.size });
    return true;
  };
  // Files of the first level stay, folders give their children
  for (const e of entries) {
    if (e?.type !== 'tree') { if (!add(e, '')) return null; continue; }
    const below = e.object?.entries;
    if (typeof e.name !== 'string' || !Array.isArray(below) || !below.every((b) => add(b, `${e.name}/`))) return null;
  }
  return tree;
}

const TREE_FIELDS = '... on Tree { entries { name type oid size object { ... on Tree { entries { name type oid size } } } } }';

/** Map sha to the listing (see flatten) for all trees the answer holds. */
async function graphqlTrees(ctx, shas) {
  const objects = await graphql(ctx, shas, TREE_FIELDS);
  const trees = new Map();
  objects.forEach((o, i) => {
    const tree = Array.isArray(o?.entries) ? flatten(o.entries) : null;
    if (tree) trees.set(shas[i], tree);
  });
  return trees;
}

const isAttachments = (entry) => entry.type === 'tree' && /^[^/]+\/attachments$/.test(entry.path);

/**
 * Lists the folders `offen` of entries/ by GraphQL and hands each listing, as REST would give it recursively, to
 * `store(sha, tree)`. The attachments folders lie one level deeper than one query reaches: they are collected from all
 * answers and asked for in full batches.
 */
async function graphqlFolders(ctx, shas, store) {
  const listed = new Map();    // sha of an attachments folder to its listing
  const waiting = new Map();   // sha of an attachments folder to the folders that need it
  const due = [];              // attachments folders not yet asked for
  const budget = restBudget(ctx.restGrenze);
  const complete = (folder) => store(folder.sha, folder.tree.flatMap((entry) => (isAttachments(entry)
    ? [entry, ...listed.get(entry.sha).map((e) => ({ ...e, path: `${entry.path}/${e.path}` }))] : [entry])));
  const arrived = async (sha, tree) => {
    const missing = new Set(tree.filter(isAttachments).map((e) => e.sha).filter((s) => !listed.has(s)));
    const folder = { sha, tree, open: missing.size };
    if (!missing.size) return complete(folder);
    for (const s of missing) {
      if (waiting.has(s)) waiting.get(s).push(folder);
      else { waiting.set(s, [folder]); due.push(s); }
    }
  };
  const attachmentsArrived = async (sha, tree) => {
    listed.set(sha, tree);
    const folders = waiting.get(sha) ?? [];
    waiting.delete(sha);
    for (const folder of folders) if (--folder.open === 0) await complete(folder);
  };
  const batches = chunks(shas, ctx.baumStapel);
  let next = 0;
  const job = () => {
    if (due.length < ctx.baumStapel && next < batches.length) return { shas: batches[next++], keep: arrived, keepWhole: store };
    return due.length ? { shas: due.splice(0, ctx.baumStapel), keep: attachmentsArrived, keepWhole: attachmentsArrived } : undefined;
  };
  await nebenher(job, ctx.parallel, async ({ shas: batch, keep, keepWhole }) => {
    checkAbort(ctx);
    if (budget.full) return;
    const refused = await askGraphql(batch, async (part) => {
      const trees = await graphqlTrees(ctx, part);
      for (const [sha, tree] of trees) await keep(sha, tree);
      return trees;
    });
    // A recursive REST listing holds the attachments already
    for (const sha of budget.take(refused)) await keepWhole(sha, (await holeBaum(ctx, sha, { recursive: true })).tree);
  });
  budget.check();
}

/**
 * The files below entries/ (tree `sha`). Only folders whose tree sha is not stored yet are asked for; each one is stored as
 * soon as it arrives, so an interrupted first sync continues instead of starting over.
 */
async function listeEntries(ctx, db, sha, bei) {
  const oben = await holeBaum(ctx, sha);
  const gemerkt = new Map((await db.alle('baum')).filter((s) => s.name.startsWith(FOLDER)).map((s) => [s.name, s]));
  const ordner = oben.tree.filter((t) => t.type === 'tree' && SHA_RE.test(t.sha));
  const offen = ordner.filter((o) => {
    const s = gemerkt.get(FOLDER + o.path);
    return s?.sha !== o.sha || s.lesart !== LESART;
  });
  let fertig = 0;
  const melde = () => { if (offen.length > PROGRESS_FROM) bei({ phase: 'baum', fertig, gesamt: offen.length }); };
  melde();
  const paths = new Map();   // tree sha to the folders with that content
  for (const o of offen) paths.set(o.sha, [...paths.get(o.sha) ?? [], o.path]);
  const speichere = async (baum, tree) => {
    for (const path of paths.get(baum)) {
      const satz = { name: FOLDER + path, sha: baum, lesart: LESART, eintraege: [], anhaenge: [] };
      for (const t of tree) merke(satz, t, `entries/${path}/`);
      await db.schreibe('baum', satz);
      gemerkt.set(satz.name, satz);
      fertig++;
      melde();
    }
  };
  // Few folders: one recursive request each, attachments included, costs no more than the queries
  if (paths.size <= ctx.baumStapel) {
    await nebenher([...paths.keys()], ctx.parallel, async (s) => speichere(s, (await holeBaum(ctx, s, { recursive: true })).tree));
  } else await graphqlFolders(ctx, [...paths.keys()], speichere);
  const liste = { eintraege: [], anhaenge: [] };
  for (const t of oben.tree) {
    if (t.type === 'tree') { const s = gemerkt.get(FOLDER + t.path); if (s) anhaengen(liste, s); } else merke(liste, t, 'entries/');
  }
  const namen = new Set(ordner.map((o) => FOLDER + o.path));
  const alt = [...gemerkt.keys()].filter((n) => !namen.has(n));
  if (alt.length) await db.aendere(alt.map((n) => ({ speicher: 'baum', entferne: n })));
  return liste;
}

/**
 * The file list of the root tree `wurzel`. `vorher` is a stored state read by the same rule, or null: if entries/ did not
 * change since, its list is taken over without a request.
 */
async function listeVon(ctx, db, wurzel, vorher, bei) {
  const liste = { entries: null, eintraege: [], anhaenge: [] };
  for (const t of wurzel.tree) {
    if (t.type === 'tree' && t.path === 'entries' && SHA_RE.test(t.sha)) {
      liste.entries = t.sha;
      anhaengen(liste, vorher?.entries === t.sha ? {
        eintraege: vorher.eintraege.filter((e) => e.pfad.startsWith('entries/')), anhaenge: vorher.anhaenge,
      } : await listeEntries(ctx, db, t.sha, bei));
    } else merke(liste, t, '');
  }
  return liste;
}

/** One GraphQL query for the objects `shas` with the fields `felder`; gives the objects in that order, null if missing. */
async function graphql(ctx, shas, felder) {
  const teile = shas.map((s, i) => `a${i}: object(oid: "${s}") { ${felder} }`).join(' ');
  const query = `query($o: String!, $n: String!) { repository(owner: $o, name: $n) { ${teile} } }`;
  const res = await anfrage(ctx, 'graphql', `${API}/graphql`, {
    method: 'POST', headers: { ...kopf(ctx), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { o: ctx.eigentuemer, n: ctx.name } }),
  });
  if (!res.ok) throw await antwortFehler(res, ctx.jetzt);
  const j = await jsonVon(res);
  const fehler = j.errors ?? [];
  if (fehler.some((e) => e.type === 'RATE_LIMITED')) throw new AbgleichFehler('limit', 'GitHub bremst', { status: 200, bis: ctx.limit?.zuruecksetzen ?? null });
  const repo = j.data?.repository;
  const objekte = repo ? shas.map((_, i) => repo[`a${i}`] ?? null) : [];
  // Errors and not one object: the query failed, whatever the status says
  if (!repo || (fehler.length && objekte.every((o) => o === null))) throw new AbgleichFehler('antwort', `GraphQL: ${fehler[0]?.message ?? 'keine Daten'}`);
  return objekte;
}

/** Holt Blobs per GraphQL: `texte` (sha zu Text) für alles, was ganz und als Text kam, `ungeeignet` für das, was es nie tut. */
async function graphqlStapel(ctx, shas) {
  const objekte = await graphql(ctx, shas, '... on Blob { text isTruncated isBinary }');
  const texte = new Map();
  const ungeeignet = [];
  objekte.forEach((o, i) => {
    if (!o) return;
    if (typeof o.text === 'string' && !o.isTruncated && !o.isBinary) texte.set(shas[i], o.text);
    else ungeeignet.push(shas[i]);
  });
  return { texte, ungeeignet };
}

function dekodiere(blob) {
  if (blob.encoding === 'base64') return new TextDecoder().decode(Uint8Array.from(atob(blob.content), (c) => c.charCodeAt(0)));
  if (blob.encoding === 'utf-8') return String(blob.content);
  throw new AbgleichFehler('antwort', `Blob mit unbekannter Kodierung ${blob.encoding}`);
}

async function restBlob(ctx, sha) {
  const res = await anfrage(ctx, 'rest', `${API}/repos/${ctx.repo}/git/blobs/${sha}`, { headers: kopf(ctx) });
  if (!res.ok) throw await antwortFehler(res, ctx.jetzt);
  return dekodiere(await jsonVon(res));
}

/**
 * Arbeitet `liste` mit höchstens n gleichzeitigen Aufrufen ab; nach dem ersten Fehler beginnt keiner mehr. `liste` may
 * also be a function that gives the next job or undefined, for work that grows while it is done.
 */
async function nebenher(liste, n, arbeit) {
  let i = 0;
  let gestoppt = false;
  let fehler;
  const nimm = typeof liste === 'function' ? liste : () => liste[i++];
  const lauf = async () => {
    for (let x; !gestoppt && (x = nimm()) !== undefined;) {
      try { await arbeit(x); } catch (e) { if (!gestoppt) fehler = e; gestoppt = true; }
    }
  };
  // Waits for the running calls too: nothing may still write into the database after the sync has ended (sign-out).
  await Promise.all(Array.from({ length: typeof liste === 'function' ? n : Math.min(n, liste.length) }, lauf));
  if (gestoppt) throw fehler;
}

const ENDGUELTIG = new Set(['token', 'limit', 'verboten', 'nicht-gefunden', 'abgebrochen', 'einstellung']);

/**
 * Gleicht ab. Parameter:
 *   fetch   wie window.fetch
 *   db      Datenbank (speicher.js)
 *   quelle  { repo: 'EIGENTÜMER/NAME', token, zweig: 'main' }
 *   jetzt   Uhr in ms; bei(zustand) meldet { phase: 'baum' | 'dateien' | 'fertig', fertig, gesamt }; for 'baum' the two
 *           numbers count folders of the list and are missing while only a few are due
 *   signal  AbortSignal; stapel, baumStapel, restGrenze und parallel ändern die Größen (für Tests)
 * Ergebnis: { art: 'unveraendert' | 'aktualisiert', dateien, neu, anfragen: { baum, graphql, rest }, limit, serverzeit }.
 * Fehler: AbgleichFehler.
 */
export async function abgleichen({ fetch, db, quelle, jetzt = () => Date.now(), bei = () => {}, signal, stapel = STAPEL, baumStapel = BAUM_STAPEL, restGrenze = REST_GRENZE, parallel = PARALLEL, ms = DEADLINE_MS }) {
  const m = REPO_RE.exec(quelle?.repo ?? '');
  const zweig = quelle?.zweig ?? 'main';
  if (!m || !ZWEIG_RE.test(zweig) || !quelle.token) throw new AbgleichFehler('einstellung', 'Repo, Zweig oder Token fehlt');
  const ctx = {
    fetch, signal, jetzt, ms, repo: quelle.repo, eigentuemer: m[1], name: m[2], zweig, token: quelle.token, parallel, baumStapel, restGrenze,
    anfragen: { baum: 0, graphql: 0, rest: 0 }, limit: null, serverzeit: null,
  };
  bei({ phase: 'baum' });
  const stand = await db.lies('baum', 'stand');
  const neu = await db.lies('baum', 'neu');
  // Ein Stand aus einer Fassung ohne Anhänge hat keine Liste davon: ohne ETag kommt der Baum noch einmal ganz
  const vorher = neu ?? stand;
  const kennt = vorher?.lesart === LESART && Array.isArray(vorher.anhaenge);
  const baum = await holeBaum(ctx, zweig, { etag: kennt ? vorher.etag ?? null : null });
  let ziel = neu ?? stand;
  if (baum) {
    if (stand && stand.sha === baum.sha && stand.lesart === LESART && Array.isArray(stand.anhaenge)) {
      // Derselbe Inhalt unter neuer Kennung (etwa nach einem Revert): nichts zu laden, nur die Kennung merken.
      ziel = { ...stand, etag: baum.etag };
      await db.aendere([{ speicher: 'baum', setze: ziel }, { speicher: 'baum', entferne: 'neu' }]);
    } else {
      const liste = await listeVon(ctx, db, baum, kennt ? vorher : null, bei);
      ziel = { name: 'neu', sha: baum.sha, etag: baum.etag, ...liste, vollstaendig: false, zeit: jetzt(), geprueft: null, lesart: LESART };
      await db.schreibe('baum', ziel);
    }
  }
  if (!ziel) throw new AbgleichFehler('antwort', 'GitHub antwortet ohne Dateiliste');

  const vorhanden = new Set(await db.schluessel('dateien'));
  const gesamt = ziel.eintraege.length;
  const proSha = new Map();
  for (const e of ziel.eintraege) proSha.set(e.sha, (proSha.get(e.sha) ?? 0) + 1);
  const fehlend = [...proSha.keys()].filter((sha) => !vorhanden.has(sha));
  let fertig = gesamt - fehlend.reduce((n, sha) => n + proSha.get(sha), 0);
  bei({ phase: 'dateien', fertig, gesamt });

  const speichern = async (texte) => {
    if (!texte.size) return;
    await db.aendere([...texte].map(([sha, text]) => ({ speicher: 'dateien', setze: { sha, text } })));
    for (const sha of texte.keys()) fertig += proSha.get(sha);
    bei({ phase: 'dateien', fertig, gesamt });
  };
  const budget = restBudget(restGrenze);
  const einzeln = [];
  await nebenher(chunks(fehlend, stapel), parallel, async (teil) => {
    checkAbort(ctx);
    if (budget.full) return;
    const abgelehnt = await askGraphql(teil, async (shas) => {
      const { texte, ungeeignet } = await graphqlStapel(ctx, shas);
      await speichern(texte);
      einzeln.push(...ungeeignet);
      return new Set([...texte.keys(), ...ungeeignet]);
    });
    einzeln.push(...budget.take(abgelehnt));
  });
  // The single requests start only after the queries, so that never more than `parallel` run at once
  await nebenher(einzeln, parallel, async (sha) => { checkAbort(ctx); await speichern(new Map([[sha, await restBlob(ctx, sha)]])); });
  checkAbort(ctx);
  budget.check();

  const alle = new Set(await db.schluessel('dateien'));
  if (ziel.eintraege.some((e) => !alle.has(e.sha))) throw new AbgleichFehler('antwort', 'Nicht alle Dateien sind angekommen');
  const art = ziel.name === 'stand' && !fehlend.length ? 'unveraendert' : 'aktualisiert';
  const jetztMs = jetzt();
  const gebraucht = new Set(proSha.keys());
  const anhangShas = new Set((ziel.anhaenge ?? []).map((a) => a.sha));
  const fertigerStand = { ...ziel, name: 'stand', vollstaendig: true, zeit: ziel.name === 'stand' ? ziel.zeit : jetztMs, geprueft: jetztMs };
  await db.aendere([
    { speicher: 'baum', setze: fertigerStand },
    { speicher: 'baum', entferne: 'neu' },
    ...[...alle].filter((sha) => !gebraucht.has(sha)).map((sha) => ({ speicher: 'dateien', entferne: sha })),
    // Geladene Anhänge, die der Baum nicht mehr nennt, fallen weg
    ...(await db.schluessel('anhaenge')).filter((sha) => !anhangShas.has(sha)).map((sha) => ({ speicher: 'anhaenge', entferne: sha })),
  ]);
  bei({ phase: 'fertig', fertig: gesamt, gesamt });
  return { art, dateien: gesamt, neu: fehlend.length, anfragen: ctx.anfragen, limit: ctx.limit, serverzeit: ctx.serverzeit };
}

/**
 * The files of single entry folders as they are on GitHub now, without a sync: a submission is checked against them before
 * its commit, however long the full sync takes. `ids` are entry IDs; a folder that does not exist yet is simply empty.
 * Result: { texts: Map path to text (what the app reads), paths: Set of all paths, serverzeit }. Nothing is stored.
 * onProgress(done, total) counts the files that still have to be loaded.
 */
export async function fetchFolders({ fetch, db, quelle, ids, jetzt = () => Date.now(), signal, ms = DEADLINE_MS, onProgress = () => {}, onRetry }) {
  const zweig = quelle.zweig ?? 'main';
  if (!REPO_RE.test(quelle.repo ?? '') || !ZWEIG_RE.test(zweig) || !quelle.token) throw new AbgleichFehler('einstellung', 'Repo, Zweig oder Token fehlt');
  const ctx = { fetch, signal, jetzt, ms, onRetry, repo: quelle.repo, token: quelle.token, anfragen: { baum: 0, rest: 0 }, limit: null, serverzeit: null };
  const folderIn = (tree, name) => tree.find((t) => t.type === 'tree' && t.path === name && SHA_RE.test(t.sha));
  const list = { eintraege: [], anhaenge: [] };
  const entries = folderIn((await holeBaum(ctx, zweig)).tree, 'entries');
  if (entries) {
    const top = (await holeBaum(ctx, entries.sha)).tree;
    for (const xx of new Set(ids.map((id) => id.slice(0, 2)))) {
      const folder = folderIn(top, xx);
      if (folder) for (const t of (await holeBaum(ctx, folder.sha, { recursive: true })).tree) merke(list, t, `entries/${xx}/`);
    }
  }
  const wanted = (path) => ids.some((id) => path.startsWith(`entries/${id.slice(0, 2)}/${id}/`));
  const files = list.eintraege.filter((e) => wanted(e.pfad));
  const texts = new Map();
  const missing = [];
  for (const e of files) {
    const known = await db.lies('dateien', e.sha);
    if (known) texts.set(e.pfad, known.text); else missing.push(e);
  }
  let done = 0;
  if (missing.length) await onProgress(done, missing.length);
  await nebenher(missing, PARALLEL, async (e) => { texts.set(e.pfad, await restBlob(ctx, e.sha)); await onProgress(++done, missing.length); });
  const paths = new Set([...files.map((e) => e.pfad), ...list.anhaenge.map(anhangPfadVon).filter(wanted)]);
  return { texts, paths, serverzeit: ctx.serverzeit };
}

/** Liest den vollständig geladenen Stand aus der Datenbank: Map Pfad zu Text, dazu den Baum; null, wenn es keinen gibt. */
export async function leseStand(db) {
  const baum = await db.lies('baum', 'stand');
  if (!baum) return null;
  const nachSha = new Map((await db.alle('dateien')).map((d) => [d.sha, d.text]));
  const pfade = new Map();
  for (const e of baum.eintraege) if (nachSha.has(e.sha)) pfade.set(e.pfad, nachSha.get(e.sha));
  return { pfade, baum };
}

/**
 * Lädt den Inhalt eines Anhangs über die Blob-Abfrage (Base64, GitHub setzt Zeilenumbrüche hinein) und gibt ihn als Base64
 * ohne Umbrüche zurück. Fehler: AbgleichFehler (netz, token, limit, verboten, nicht-gefunden, antwort) und `zu-gross` für
 * eine Datei über 1 MiB. Die Abfrage geht an api.github.com, das die CSP schon erlaubt.
 */
export async function holeAnhang({ fetch, quelle, sha, jetzt = () => Date.now(), signal }) {
  const m = REPO_RE.exec(quelle?.repo ?? '');
  if (!m || !SHA_RE.test(sha ?? '') || !quelle.token) throw new AbgleichFehler('einstellung', 'Repo, Token oder Anhang fehlt');
  const ctx = { fetch, signal, jetzt, ms: DEADLINE_MS, repo: quelle.repo, token: quelle.token, anfragen: { anhang: 0 }, limit: null, serverzeit: null };
  const res = await anfrage(ctx, 'anhang', `${API}/repos/${ctx.repo}/git/blobs/${sha}`, { headers: kopf(ctx) });
  if (!res.ok) throw await antwortFehler(res, jetzt);
  const blob = await jsonVon(res);
  if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new AbgleichFehler('antwort', `Blob mit unbekannter Kodierung ${blob.encoding}`);
  if (Number(blob.size) > ANHANG_MAX) throw new AbgleichFehler('zu-gross', 'Der Anhang ist größer als 1 MiB');
  return blob.content.replace(/\s+/g, '');
}
