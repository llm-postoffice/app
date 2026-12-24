// Senden: eine Sendung ist ein Commit im Datenrepo, geschrieben über die Git-Data-API von GitHub (kein Klon, kein Git auf dem
// Gerät). Ablauf: Kopf des Zweigs lesen, je Datei einen Blob anlegen, einen Baum auf dem Baum des Kopfs (base_tree), einen
// Commit mit dem Kopf als Elternteil und den Zweig dorthin verschieben, ohne force. Weil nur neue Dateien dazukommen,
// gibt es keinen Merge-Konflikt. Hat inzwischen jemand anderes gepusht (Status 409 oder 422 beim Verschieben des
// Zweigs), baut die App Baum und Commit auf dem neuen Kopf neu auf; die Blobs bleiben.
// GitHub verlangt mindestens eine Sekunde zwischen zwei schreibenden Anfragen; eine Sendung hat darum mindestens vier
// Sekunden (drei Blobs und der Rest kommen dazu). Fetch, Uhr und Warten sind Parameter, damit node --test sie prüft.
import { API, AbgleichFehler, antwortFehler } from './abgleich.js';
import { DEADLINE_MS, DeadlineError, TRIES, fetchWithDeadline, withRetries } from './deadline.js';
import { ID_RE } from './format.js';
import { ANHANG_MAX, basisGroesse, nameGueltig } from './anhaenge.js';

export const SCHREIBABSTAND_MS = 1000;
/** So oft baut die App auf einem bewegten Zweig neu auf, bevor sie aufgibt. */
export const NEUBAU_MAX = 5;
const WALK_MAX = 20;   // parents read to find an own commit below a newer head
const REPO_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const ZWEIG_RE = /^[A-Za-z0-9_./-]+$/;

/** Ein Taktgeber für schreibende Anfragen: hält den Abstand ein, auch über Sendungen hinweg. */
export function schreibTakt({ uhr = () => performance.now(), warte = (ms) => new Promise((r) => setTimeout(r, ms)), abstand = SCHREIBABSTAND_MS } = {}) {
  let letzte = null;
  return {
    async vorSchreiben() {
      if (letzte !== null) {
        const rest = letzte + abstand - uhr();
        if (rest > 0) await warte(rest);
      }
    },
    nachSchreiben() { letzte = uhr(); },
  };
}

/** So groß darf eine Datei einer Sendung höchstens sein (wie das Postwerkzeug: größere liest es nicht). */
export const DATEI_MAX = 1024 * 1024;
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
// Narrower than the events the app reads: it never writes ULID-edit.md, which would replace the title and text of an entry.
const WRITABLE_EVENT_RE = /^[0-9A-HJKMNP-TV-Z]{26}-(status|addendum)\.md$/;

/** Darf die App diesen Pfad schreiben? Nur die Dateien eines Eintragsordners: 0-entry.md, ULID-status.md, ULID-addendum.md, Anhänge. */
export function pfadErlaubt(pfad) {
  const t = String(pfad ?? '').split('/');
  if (t[0] !== 'entries' || t.length < 4 || !ID_RE.test(t[2]) || t[1] !== t[2].slice(0, 2)) return false;
  if (t.length === 4) return t[3] === '0-entry.md' || WRITABLE_EVENT_RE.test(t[3]);
  if (t[3] !== 'attachments') return false;
  if (t.length === 5) return nameGueltig(t[4]);
  return t.length === 6 && ULID_RE.test(t[4]) && nameGueltig(t[5]);
}

/** Prüft alle Dateien einer Sendung; wirft AbgleichFehler 'ungueltig' mit dem ersten Grund. */
export function pruefeDateien(dateien) {
  for (const d of dateien) {
    if (!pfadErlaubt(d.pfad)) throw new AbgleichFehler('ungueltig', `Pfad nicht erlaubt: ${String(d.pfad).slice(0, 120)}`);
    const groesse = d.base64 !== undefined ? basisGroesse(d.base64) : new TextEncoder().encode(String(d.inhalt ?? '')).length;
    if (groesse > (d.base64 !== undefined ? ANHANG_MAX : DATEI_MAX)) throw new AbgleichFehler('ungueltig', `Datei zu groß: ${String(d.pfad).slice(0, 120)}`);
  }
}

/**
 * Schreibt `dateien` ([{ pfad, inhalt }] Text oder [{ pfad, base64 }] Bytes, etwa Anhänge) als einen Commit auf den Zweig. Parameter:
 *   fetch    wie window.fetch
 *   quelle   { repo: 'EIGENTÜMER/NAME', token, zweig: 'main' }
 *   dateien  neue Dateien; ein Pfad, der es schon gibt, wäre überschrieben: die ULIDs und IDs machen das unmöglich
 *   nachricht  Text des Commits
 *   takt     schreibTakt()
 *   bei(zustand)  meldet { phase: 'kopf' | 'blobs' | 'baum' | 'commit' | 'zweig', versuch }; for 'blobs' also fertig and
 *                 gesamt; { phase: 'wiederholen', versuch, gesamt } before a request without an answer is sent again
 *   ms      deadline per request. Reads, blobs, trees and commits are sent again (they change nothing a reader sees);
 *           the move of the branch is not: first the branch is read, and if an own commit is on it, the submission is done.
 * Ergebnis: { commit, versuche, serverzeit } (serverzeit: Date-Kopf der letzten Antwort in ms oder null).
 * Fehler: AbgleichFehler mit art token, limit, verboten, nicht-gefunden, netz, antwort, einstellung, ungueltig.
 */
export async function sendeCommit({ fetch, quelle, dateien, nachricht, takt = schreibTakt(), jetzt = () => Date.now(), bei = () => {}, signal, ms = DEADLINE_MS }) {
  const m = REPO_RE.exec(quelle?.repo ?? '');
  const zweig = quelle?.zweig ?? 'main';
  if (!m || !ZWEIG_RE.test(zweig) || !quelle.token) throw new AbgleichFehler('einstellung', 'Repo, Zweig oder Token fehlt');
  if (!dateien?.length) throw new AbgleichFehler('einstellung', 'Nichts zu senden');
  pruefeDateien(dateien);
  let serverzeit = null;

  const noAnswer = () => new AbgleichFehler('netz', 'Keine Antwort von GitHub', { frist: ms });
  async function rufe(methode, pfad, body, erlaubt = []) {
    const tries = methode === 'PATCH' ? 1 : TRIES;
    try {
      return await withRetries(() => einmal(methode, pfad, body, erlaubt), { tries, onRetry: (versuch, gesamt) => bei({ phase: 'wiederholen', versuch, gesamt }) });
    } catch (e) {
      if (e instanceof DeadlineError) throw noAnswer();
      throw e;
    }
  }

  async function einmal(methode, pfad, body, erlaubt) {
    const schreibt = methode !== 'GET';
    if (schreibt) await takt.vorSchreiben();
    if (signal?.aborted) throw new AbgleichFehler('abgebrochen', 'Senden abgebrochen');
    let res;
    try {
      res = await fetchWithDeadline(fetch, `${API}/repos/${quelle.repo}${pfad}`, {
        method: methode, signal, cache: 'no-store',
        headers: { Authorization: `Bearer ${quelle.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }, { ms });
    } catch (e) {
      if (e instanceof DeadlineError) throw e;
      if (e?.name === 'AbortError' || signal?.aborted) throw new AbgleichFehler('abgebrochen', 'Senden abgebrochen');
      throw new AbgleichFehler('netz', 'Keine Antwort von GitHub', { ursache: String(e?.message ?? e) });
    } finally {
      if (schreibt) takt.nachSchreiben();
    }
    const datum = res.headers.get('date');
    if (datum && Number.isFinite(Date.parse(datum))) serverzeit = Date.parse(datum);
    if (!res.ok && !erlaubt.includes(res.status)) throw await antwortFehler(res, jetzt);
    if (!res.ok) return { status: res.status, daten: null };
    try { return { status: res.status, daten: await res.json() }; } catch {
      throw new AbgleichFehler('antwort', 'GitHub antwortet nicht mit JSON', { status: res.status });
    }
  }

  const lies = async (was, pfad) => {
    const { daten } = await rufe('GET', pfad);
    return was(daten);
  };
  async function kopf() {
    const sha = await lies((d) => d?.object?.sha, `/git/ref/heads/${zweig}`);
    if (typeof sha !== 'string') throw new AbgleichFehler('antwort', 'GitHub liefert keinen Kopf des Zweigs');
    const baum = await lies((d) => d?.tree?.sha, `/git/commits/${sha}`);
    if (typeof baum !== 'string') throw new AbgleichFehler('antwort', 'GitHub liefert den Baum des Kopfs nicht');
    return { sha, baum };
  }

  bei({ phase: 'kopf', versuch: 1 });
  let k = await kopf();
  const eintraege = [];
  for (const d of dateien) {
    bei({ phase: 'blobs', versuch: 1, fertig: eintraege.length, gesamt: dateien.length });
    // Text geht als UTF-8, Anhänge als Base64: GitHub legt die Bytes unverändert ab
    const { daten } = await rufe('POST', '/git/blobs', d.base64 !== undefined ? { content: d.base64, encoding: 'base64' } : { content: d.inhalt, encoding: 'utf-8' });
    if (typeof daten?.sha !== 'string') throw new AbgleichFehler('antwort', 'GitHub legt den Blob nicht an');
    eintraege.push({ path: d.pfad, mode: '100644', type: 'blob', sha: daten.sha });
  }
  // Own commits whose move of the branch got no answer: one of them may be on the branch after all
  const open = [];
  async function landed(head) {
    for (let n = 0, sha = head; n < WALK_MAX && typeof sha === 'string'; n++) {
      if (open.includes(sha)) return sha;
      sha = await lies((d) => d?.parents?.[0]?.sha, `/git/commits/${sha}`);
    }
    return null;
  }

  for (let versuch = 1; versuch <= NEUBAU_MAX; versuch++) {
    bei({ phase: 'baum', versuch });
    const baum = (await rufe('POST', '/git/trees', { base_tree: k.baum, tree: eintraege })).daten;
    bei({ phase: 'commit', versuch });
    const commit = (await rufe('POST', '/git/commits', { message: nachricht, tree: baum?.sha, parents: [k.sha] })).daten;
    if (typeof baum?.sha !== 'string' || typeof commit?.sha !== 'string') throw new AbgleichFehler('antwort', 'GitHub legt Baum oder Commit nicht an');
    bei({ phase: 'zweig', versuch });
    let r = null;
    try { r = await rufe('PATCH', `/git/refs/heads/${zweig}`, { sha: commit.sha, force: false }, [409, 422]); } catch (e) {
      if (!e.frist) throw e;
      open.push(commit.sha);
    }
    if (r && r.status < 300) return { commit: commit.sha, versuche: versuch, serverzeit };
    // No answer, 409 or 422: look at the branch before writing again. It moved if its head is another one.
    const neu = await kopf();
    if (neu.sha !== k.sha && open.length) {
      const da = await landed(neu.sha);
      if (da) return { commit: da, versuche: versuch, serverzeit };
    }
    if (r && neu.sha === k.sha) throw new AbgleichFehler('antwort', `GitHub lehnt das Verschieben des Zweigs ab (Status ${r.status})`, { status: r.status });
    if (!r && versuch >= TRIES) throw noAnswer();
    k = neu;
  }
  throw new AbgleichFehler('antwort', 'Der Zweig bewegt sich zu oft; die Sendung bleibt in der Schlange', { status: 409 });
}
