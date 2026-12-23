// The view of a form (js/formview.js) and what the entry shows of it: one question per page, the draft behind every
// change, the page with all answers, sending, the locked states and the files. The mock source stands in for GitHub.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { bytesZuBasis } from '../js/anhaenge.js';
import { eintragAnsicht } from '../js/eintrag.js';
import { parseForm } from '../js/form.js';
import { formAnsicht, formPages, leaveForm } from '../js/formview.js';
import { speichereEntwurf } from '../js/entwuerfe.js';
import { handlungenVon, ladeWelt } from '../js/welt.js';
import { Knoten, installiereFakeDom, suche, textVon } from './hilfen/fakedom.mjs';
import { IDS, MIXED, folder, formRepo } from './hilfen/formdaten.mjs';
import { JETZT, ulid } from './hilfen/beispieldaten.mjs';
import { aufbau } from './hilfen/schreiber.mjs';

after(installiereFakeDom());
const make = document.createElement;
const dialogs = [];
document.createElement = (tag) => {
  const node = make(tag);
  if (tag === 'audio') Object.assign(node, { paused: true, readyState: 1, duration: 1, currentTime: 0, play: async () => {}, pause: () => {} });
  if (tag === 'dialog') {
    Object.assign(node, { open: false, showModal() { node.open = true; dialogs.push(node); }, close() { node.open = false; node.dispatchEvent({ type: 'close' }); },
      remove() {} });
  }
  return node;
};
document.body = new Knoten('body');
beforeEach(() => { leaveForm(); dialogs.length = 0; });

const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((ok) => { setImmediate(ok); }); };
const Z = { phase: 'bereit', fertig: true, fehler: null, ohneNetz: false };

/** A device with the form data: the world is read anew for every view, as the app does it. */
async function device(repo = formRepo(), options = {}) {
  const a = await aufbau({ daten: repo, ...options });
  const went = [];
  const loaded = [];
  const messages = [];
  const k = {
    db: a.db, schreiben: a.schreiber, jetzt: a.jetzt, meldung: (text) => messages.push(text), neuZeichnen() {},
    gehe: (to) => went.push(to), ersetze: (to) => went.push(to), schliesseUndGehe: (to) => went.push(to),
    anhaenge: { inhalt: async (part) => { loaded.push(part.pfad); const c = a.q.dateien.get(part.pfad); return { ok: true, daten: bytesZuBasis(typeof c === 'string' ? new TextEncoder().encode(c) : c) }; } },
  };
  const world = () => ladeWelt(a.db, a.jetzt());
  const view = async (id, frage) => {
    const r = await formAnsicht(await world(), Z, k, { ansicht: 'formular', id, ...(frage ? { frage } : {}) });
    await settle();
    return r;
  };
  const entry = async (id) => eintragAnsicht(await world(), Z, k, { ansicht: 'eintrag', id });
  const draft = (id) => a.db.lies('entwuerfe', `formular/${id}`);
  return { ...a, k, went, loaded, messages, world, view, entry, draft };
}

const buttons = (x) => suche(x, 'button, a');
const button = (x, label) => buttons(x).find((b) => b.textContent === label);
const labels = (x) => [x].flat().filter((b) => b?.tag === 'button' || b?.tag === 'a').map((b) => b.textContent);
const press = async (x, label) => {
  const b = button(x, label);
  assert.ok(b, `${label} in ${buttons(x).map((n) => n.textContent).join(', ')}`);
  await b.klick();
  await settle();
};
/** The radio buttons, boxes and choices of a page. */
const options = (r) => suche(r.inhalt, '.wahl').concat(suche(r.inhalt, '.choice'));
const option = (r, label) => options(r).find((n) => textVon(n).startsWith(label));
const choose = async (r, label) => {
  const node = option(r, label);
  assert.ok(node, label);
  await node.klick();
  await settle();
};

test('the pages of a form: one question per heading, text before the first on the first page', () => {
  const pages = formPages(parseForm(MIXED));
  assert.deepEqual(pages.map((p) => p.title), ['Bild-Duell', 'Ton-Duell', 'Aufräumen', 'Takt', 'Anmerkung']);
  assert.equal(pages[0].from, 0);
  assert.equal(pages.at(-1).to, parseForm(MIXED).length);
  assert.deepEqual(formPages(parseForm('( ) Ja\n( ) Nein\n')).map((p) => p.title), ['Ja']);
});

test('one question per page: title, strokes, the text above and the way through', async () => {
  const d = await device();
  const first = await d.view(IDS.open);
  assert.equal(first.titel, 'Frage 1 von 5');
  assert.equal(suche(first.inhalt, 'h2')[0].textContent, 'Bild-Duell');
  assert.match(textVon(first.inhalt), /Höre und schau dir beides an\./);
  assert.doesNotMatch(textVon(first.inhalt), /Zwei Proben/, 'the title of the form is the one of the entry');
  const strokes = suche(first.inhalt, '.form-steps')[0];
  assert.equal(strokes.getAttribute('aria-label'), '3 von 5 Fragen beantwortet', 'what the form presets counts');
  assert.deepEqual(suche(strokes, 'span').map((s) => s.className), ['now', 'done', 'done', '', 'done']);
  assert.deepEqual(labels(first.aktion), ['Alle Fragen', 'Weiter']);
  await press(first.aktion, 'Alle Fragen');
  await press(first.aktion, 'Weiter');
  const second = await d.view(IDS.open, 2);
  assert.deepEqual(labels(second.aktion), ['Zurück', 'Weiter']);
  await press(second.aktion, 'Zurück');
  const last = await d.view(IDS.open, 5);
  await press(last.aktion, 'Weiter');
  assert.deepEqual(d.went, ['#eintrag/t5k9wm/formular/alle', '#eintrag/t5k9wm/formular/2', '#eintrag/t5k9wm/formular/1', '#eintrag/t5k9wm/formular/alle']);
  assert.match(textVon((await d.view(IDS.open, 9)).inhalt), /Das Formular hat 5 Fragen\./);
});

test('every change is saved at once with the place, and the form continues there', async () => {
  const d = await device();
  await d.view(IDS.open, 1);
  assert.equal(await d.draft(IDS.open) ?? null, null, 'looking saves nothing');
  const r = await d.view(IDS.open, 2);
  await choose(r, 'A');
  const saved = await d.draft(IDS.open);
  assert.equal(saved.at, 1);
  assert.ok(saved.values.includes('A'));
  leaveForm();
  const again = await d.view(IDS.open);
  assert.equal(again.titel, 'Frage 2 von 5');
  assert.equal(option(again, 'A').getAttribute('aria-checked'), 'true');
  await d.view(IDS.open, 'alle');
  leaveForm();
  assert.equal((await d.view(IDS.open)).titel, 'Alle Fragen');
});

test('a draft of another form says so until something is answered', async () => {
  const d = await device();
  await speichereEntwurf(d.db, `formular/${IDS.open}`, { key: 'other', values: [], at: 2 });
  const r = await d.view(IDS.open);
  assert.match(textVon(r.inhalt), /Das Formular hat sich geändert\. Bitte beantworte es noch einmal\./);
  await d.view(IDS.open, 2);
  assert.equal((await d.draft(IDS.open)).key, 'other', 'turning pages keeps the old draft, so the sentence comes again');
});

test('files of all questions load one after the other, those of the question shown first', async () => {
  const d = await device();
  await d.view(IDS.open, 2);
  const names = d.loaded.map((p) => p.split('/').at(-1));
  assert.deepEqual(names, ['ton-a.wav', 'ton-b.wav.part1of2', 'ton-b.wav.part2of2', 'bild-a.png', 'bild-b.png']);
});

test('pictures: one large with a switch at the same place, and the whole screen', async () => {
  const d = await device();
  const r = await d.view(IDS.open, 1);
  const pictures = suche(r.inhalt, '.form-pictures')[0];
  const slots = () => suche(pictures, '.picture-slot').map((s) => s.className);
  assert.deepEqual(slots(), ['picture-slot shown', 'picture-slot']);
  const [, second] = suche(pictures, '.picture-picks')[0].querySelectorAll('button');
  await second.klick();
  assert.deepEqual(slots(), ['picture-slot', 'picture-slot shown']);
  await suche(pictures, '.picture-open')[0].klick();
  assert.equal(dialogs.length, 1);
  assert.equal(dialogs[0].querySelector('.buchstabe').textContent, 'B', 'opens with the picture shown');
  leaveForm();
  assert.equal(dialogs[0].open, false, 'leaving the form closes it');
});

test('two recordings of a question stand together and say how they switch', async () => {
  const d = await device();
  const r = await d.view(IDS.open, 2);
  assert.equal(suche(r.inhalt, '.sound').length, 2);
  assert.match(textVon(r.inhalt), /Ein Tipp auf die andere Aufnahme spielt an derselben Stelle weiter\./);
});

test('a redraw keeps what is built; leaving frees the addresses', async () => {
  const d = await device();
  const revoked = [];
  const revoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => { revoked.push(url); revoke(url); };
  try {
    const before = suche((await d.view(IDS.open, 2)).inhalt, '.sound');
    const again = suche((await d.view(IDS.open, 2)).inhalt, '.sound');
    assert.equal(again[0], before[0], 'the same player, so a recording plays on');
    leaveForm();
    assert.equal(revoked.length, 2);
    assert.notEqual(suche((await d.view(IDS.open, 2)).inhalt, '.sound')[0], before[0]);
  } finally { URL.revokeObjectURL = revoke; }
});

test('a file that is missing is an error at the file, the page stays', async () => {
  const repo = formRepo();
  repo.delete(`${folder(IDS.open)}/attachments/bild-b.png`);
  const d = await device(repo);
  const r = await d.view(IDS.open, 1);
  assert.match(textVon(r.inhalt), /bild-b\.pngDiese Datei fehlt am Eintrag\./);
  assert.equal(options(r).length, 3);
});

test('a local form says where the files are and can still be answered', async () => {
  const d = await device();
  const r = await d.view(IDS.local, 1);
  assert.match(textVon(r.inhalt), /Die Dateien liegen nur auf rechner-a\.claude-form ~\/demo\/probe\.txt/);
  assert.doesNotMatch(textVon(r.inhalt), /Bild-Probe/, 'the title of the form stays away, also below the line Local only');
  assert.equal(suche(r.inhalt, '.form-steps').length, 0, 'one question needs no strokes');
  await choose(r, 'A');
  assert.ok((await d.draft(IDS.local)).values.includes('A'));
});

test('a file that stayed on the computer says so and offers no retry', async () => {
  const d = await device();
  const r = await d.view(IDS.local, 1);
  assert.match(textVon(r.inhalt), /bild-a\.pngDiese Datei liegt nur auf dem Rechner/);
  assert.equal(button(r.inhalt, 'Noch einmal'), undefined);
});

test('a note alone: the row says what holds for the choice', async () => {
  const repo = formRepo();
  repo.set(`${folder(IDS.open)}/attachments/form.txt`, '# Takt\n\n## Wie oft?\n( ) 2 Minuten (Vorschlag)\n( ) 5 Minuten\n> Notiz:\n');
  const d = await device(repo);
  const area = suche((await d.view(IDS.open, 1)).inhalt, 'textarea')[0];
  area.value = 'Egal';
  area.dispatchEvent({ type: 'input' });
  await settle();
  const r = await d.view(IDS.open, 'alle');
  assert.match(textVon(suche(r.inhalt, '.schritt')[0]), /Ohne Antwort gilt der Vorschlag: 2 Minuten · Egal.*beantwortet/);
  assert.match(textVon(r.inhalt), /Deine Antworten bleiben auf diesem Gerät, bis du sie sendest\./);
});

test('large text or a short screen: the way on stands after the question too; the picture switch is named', async () => {
  const d = await device();
  const r = await d.view(IDS.open, 1);
  assert.deepEqual(buttons(suche(r.inhalt, '.form-nav')[0]).map((b) => b.textContent), ['Alle Fragen', 'Weiter']);
  assert.match(textVon(r.inhalt), /Ansehen/);
});

test('all questions: the answers, what applies without one, and the way back to a question', async () => {
  const d = await device();
  await choose(await d.view(IDS.open, 1), 'B');
  const r = await d.view(IDS.open, 'alle');
  assert.equal(r.titel, 'Alle Fragen');
  const rows = suche(r.inhalt, '.schritt');
  assert.equal(rows.length, 5);
  assert.match(textVon(rows[0]), /Bild-Duell.*B.*beantwortet/);
  assert.match(textVon(rows[1]), /Klarer: B.*beantwortet/);
  assert.match(textVon(rows[3]), /Ohne Antwort gilt der Vorschlag: 2 Minuten.*offen/);
  await rows[2].klick();
  assert.deepEqual(d.went, ['#eintrag/t5k9wm/formular/3']);
  assert.deepEqual(labels(r.aktion), ['Weiter ausfüllen', 'Antworten senden']);
  assert.equal(button(r.aktion, 'Antworten senden').getAttribute('data-handlung'), 'formular');
  await press(r.aktion, 'Weiter ausfüllen');
  assert.equal(d.went.at(-1), '#eintrag/t5k9wm/formular/4', 'the first open question');
});

test('an open question without proposal: not answered, a text field alone is optional', async () => {
  const repo = formRepo();
  const path = `${folder(IDS.open)}/attachments/form.txt`;
  repo.set(path, repo.get(path).replace('## Anmerkung', '## Frei\n> Wunsch:\n## Anmerkung'));
  const d = await device(repo);
  const rows = suche((await d.view(IDS.open, 'alle')).inhalt, '.schritt');
  assert.match(textVon(rows[0]), /offen/);
  assert.doesNotMatch(textVon(rows[0]), /nicht beantwortet/, 'the chip says it, the line does not say it twice');
  assert.match(textVon(rows[4]), /freiwillig.*offen/);
});

test('open questions: one sentence, then send anyway or look at the first open one', async () => {
  const d = await device();
  await choose(await d.view(IDS.open, 1), 'B');
  const r = await d.view(IDS.open, 'alle');
  await press(r.aktion, 'Antworten senden');
  assert.match(textVon(r.inhalt), /Eine Frage ist offen\. Ohne Antwort gilt der Vorschlag/);
  assert.deepEqual(r.aktion.map((b) => Boolean(b.hidden)), [true, true], 'the warning brings the two actions, the bar steps back');
  assert.equal((await d.db.alle('schlange')).length, 0);
  assert.match(textVon((await d.view(IDS.open, 'alle')).inhalt), /Eine Frage ist offen/, 'a redraw keeps the question');
  await press(r.inhalt, 'Offene Frage zeigen');
  assert.equal(d.went.at(-1), '#eintrag/t5k9wm/formular/4');
  await press(r.inhalt, 'Trotzdem senden');
  assert.equal((await d.db.alle('schlange')).length, 1);
  assert.equal(d.went.at(-1), '#wartet');
});

test('a test with a step without verdict cannot be sent', async () => {
  const d = await device();
  await choose(await d.view(IDS.test, 1), 'PASS');
  const r = await d.view(IDS.test, 'alle');
  await press(r.aktion, 'Antworten senden');
  assert.match(textVon(r.inhalt), /Für Schritt 2 fehlt noch ein Urteil\. Nichts gesendet\./);
  assert.equal(button(r.inhalt, 'Trotzdem senden'), undefined);
  await press(r.inhalt, 'Offene Frage zeigen');
  assert.equal(d.went.at(-1), '#eintrag/t5k9wq/formular/2');
});

test('a rejected answer stands as a band and stays on the page', async () => {
  const d = await device();
  const r = await d.view(IDS.open, 5);
  const area = suche(r.inhalt, 'textarea')[0];
  area.value = ['gh', 'p_', 'D'.repeat(36)].join('');
  area.dispatchEvent({ type: 'input' });
  await settle();
  const all = await d.view(IDS.open, 'alle');
  await press(all.aktion, 'Antworten senden');
  await press(all.inhalt, 'Trotzdem senden');
  assert.equal((await d.db.alle('schlange')).length, 0);
  assert.ok(suche(all.inhalt, '.ablehnung')[0].textContent.length > 0);
  assert.deepEqual(d.went, []);
});

test('sent and waiting: the answers are shown, locked, without a send button', async () => {
  const d = await device(formRepo(), { schreiber: { amNetz: () => false } });
  await choose(await d.view(IDS.open, 1), 'B');
  await press((await d.view(IDS.open, 'alle')).aktion, 'Antworten senden');
  const ask = await d.view(IDS.open, 'alle');
  await press(ask.inhalt, 'Trotzdem senden');
  const r = await d.view(IDS.open);
  assert.equal(r.titel, 'Alle Fragen');
  assert.match(textVon(r.inhalt), /Noch nicht gesendet, Antworten unten\./);
  assert.doesNotMatch(textVon((await d.view(IDS.open, 1)).inhalt), /Antworten unten/);
  assert.match(textVon(suche(r.inhalt, '.schritt')[0]), /B.*beantwortet/);
  assert.equal(button(r.aktion, 'Antworten senden'), undefined);
  assert.equal(suche(r.inhalt, '.urteil.offen').length, 0, 'a locked form waits for nobody');
  const q = await d.view(IDS.open, 1);
  await choose(q, 'A');
  assert.equal(option(q, 'A').getAttribute('aria-checked'), 'false', 'locked');
});

test('answered elsewhere: when, the sent answers, nothing to change', async () => {
  const d = await device();
  const r = await d.view(IDS.answered);
  assert.equal(r.titel, 'Alle Fragen');
  assert.match(textVon(r.inhalt), /Beantwortet 2026-11-14 12:10, Antworten unten\./);
  assert.match(textVon(suche(r.inhalt, '.schritt')[0]), /A.*beantwortet/);
  assert.equal(button(r.aktion, 'Antworten senden'), undefined);
  await press(r.aktion, 'Zum Eintrag');
  assert.deepEqual(d.went, ['#eintrag/t5k9wn']);
});

test('closed without a returned form: only the reference to the entry', async () => {
  const repo = formRepo();
  repo.set(`${folder(IDS.open)}/${ulid(JETZT - 60_000, 9)}-status.md`, '- By: user\n- Status: dropped\n- Reason: doppelt\n');
  const d = await device(repo);
  const r = await d.view(IDS.open, 1);
  assert.match(textVon(r.inhalt), /Verworfen 2026-11-14 14:06\./);
  assert.equal(options(r).length, 0);
  assert.ok(button(r.inhalt, 'Zum Eintrag'));
});

test('an approval has no form view', async () => {
  const d = await device();
  const r = await d.view(IDS.approval);
  assert.match(textVon(r.inhalt), /Der Eintrag t5k-9wr hat kein Formular\./);
});

const actions = (r) => suche(r.aktion, '[data-handlung]').map((b) => [b.getAttribute('data-handlung'), b.textContent, b.className]);
const attachmentsHead = (r) => suche(r.inhalt, 'h2, h3').map((h) => h.textContent).find((x) => x.startsWith('Anhänge')) ?? null;

test('entry: filling in is the main action, Answer the second way, the files are not listed twice', async () => {
  const d = await device();
  const r = await d.entry(IDS.open);
  assert.deepEqual(actions(r).map(([h]) => h), ['formular', 'antworten', 'bearbeiten']);
  assert.equal(actions(r)[0][1], 'Formular ausfüllen');
  assert.match(actions(r)[0][2], /gefuellt/);
  assert.equal(actions(r)[1][1], 'Antworten');
  assert.doesNotMatch(actions(r)[1][2], /gefuellt/);
  assert.equal(attachmentsHead(r), null);
  await choose(await d.view(IDS.open, 1), 'B');
  assert.equal(actions(await d.entry(IDS.open))[0][1], 'Formular weiter ausfüllen (Frage 1 von 5)');
  await d.view(IDS.open, 3);
  assert.equal(actions(await d.entry(IDS.open))[0][1], 'Formular weiter ausfüllen (Frage 3 von 5)');
  await d.view(IDS.open, 'alle');
  assert.equal(actions(await d.entry(IDS.open))[0][1], 'Formular weiter ausfüllen', 'no question to name on the page of all answers');
});

test('entry: after the answer the button shows the answers', async () => {
  const d = await device();
  const r = await d.entry(IDS.answered);
  assert.deepEqual(actions(r).map(([h, text]) => [h, text]).slice(0, 1), [['formular', 'Antworten ansehen']]);
  assert.equal(attachmentsHead(r), null);
});

test('entry: a test keeps its steps as the second way, an approval stays as it is', async () => {
  const d = await device();
  const t = await d.entry(IDS.test);
  assert.deepEqual(actions(t).map(([h]) => h), ['formular', 'abnahme', 'bearbeiten']);
  assert.match(actions(t)[0][2], /gefuellt/);
  assert.match(actions(t)[1][2], /tonal/);
  const approval = await d.entry(IDS.approval);
  assert.deepEqual(actions(approval).map(([h]) => h), ['bearbeiten']);
  assert.ok(attachmentsHead(approval));
  const world = await d.world();
  assert.deepEqual(handlungenVon(world, { e: world.eintraege.get(IDS.approval), st: { status: 'open' } }), ['bearbeiten']);
});
