// js/form.js against claude-form itself: the same texts go through both, the results are compared value for value.
// The tool is only read (python3 -B writes nothing next to it). Without this variable the test skips itself:
//   FORM_TOOL   the folder lib in a clone of claude-tools
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dumpForm, fieldValues, finishedCopy, formAnswers, formQuestions, parseForm, questionAnswer, testAnswer } from '../js/form.js';
import { aufbau } from './hilfen/schreiber.mjs';
import { IDS, MIXED, PICTURE_DUEL, SOUND_DUEL, TEST_FORM, folder, formRepo } from './hilfen/formdaten.mjs';

const { FORM_TOOL } = process.env;
const reason = !FORM_TOOL ? 'FORM_TOOL not set (SKIP: no clone of claude-tools, for instance in CI)'
  : !existsSync(join(FORM_TOOL, 'claude_form.py')) ? `no claude_form.py in ${FORM_TOOL} (SKIP)` : false;
if (reason) process.stderr.write(`SKIP  form-tool.test.mjs: ${reason}\n`);

const PYTHON = `
import json, sys
sys.path.insert(0, sys.argv[1])
import claude_form as f

TEMPLATE = {"words": ["PASS", "FAIL", "BLOCKED", "SKIP"], "steps": [{"n": 1, "open": True}, {"n": 2, "open": True}]}
forms = []
for text in json.loads(sys.stdin.buffer.read()):
    nodes = f.parse(text)
    try:
        verdict = f.test_answer(nodes, TEMPLATE)
    except f.FormError:
        verdict = None
    forms.append({"nodes": [{k: v for k, v in n.items() if k != "line"} for n in nodes], "dump": f.dump(nodes),
                  "questions": f.questions(nodes), "answer": f.question_answer(nodes), "verdict": verdict,
                  "copy": f.copy_text(nodes)})
print(json.dumps({"translated": f._("not answered") != "not answered", "forms": forms}))
`;

// Lines at the edges of the patterns, with CRLF
const EDGES = [
  '#### zu tief', '#nah', '# Kanten', '(X) groß (Proposal)', '( ) klein (vorschlag)', '(o) kein Feld', '', '[X] Haken (proposal)',
  '? Wahl: (a (b)) | (c) (d) | e', '? Leer:  | (x) | ()', '> Feld: a: b', '>| zweite  ', '>|ohne Leerzeichen', '> a:b:', 'Text', '>| verwaist',
  'Entry: t5k-9wm', '**Local-only** bitte', 'nur lokal', 'local onlyx', 'Origin: rechner-a ~/demo/x y.txt', '! a.png', '! b.PNG: ',
  '! proben/c.gif: A', '! notiz.txt: Text: mit Doppelpunkt', '! .png', '  ', 'Weiß\u00a0nicht', '### Step 1: eins', '( ) fail.', '( ) SKIP',
  '### Schritt 2b: keine Zahl', '[x] PASS',
].join('\r\n');

const ANSWERED = MIXED.replace('? Schärfer: A |', '? Schärfer: (A) |').replace('( ) 2 Minuten', '(x) 2 Minuten');
const TESTED = TEST_FORM.replace('( ) PASS', '(x) PASS').replace('( ) PASS\n( ) FAIL\n> Satz:\n', '( ) PASS\n(x) FAIL\n> Satz:\n');
const PROPOSED = TEST_FORM.replaceAll('( ) PASS', '( ) PASS (Vorschlag)');
const TEXTS = [PICTURE_DUEL, SOUND_DUEL, MIXED, ANSWERED, TEST_FORM, TESTED, PROPOSED, EDGES, `${ANSWERED}Finished: 2026-12-23 17:00\n`];

/** Groups compare by which lines share one, not by their number. */
function withPlainGroups(nodes) {
  const groups = [];
  return nodes.map((node) => {
    if (node.group === undefined) return node;
    if (!groups.includes(node.group)) groups.push(node.group);
    return { ...node, group: groups.indexOf(node.group) };
  });
}

test('parse, dump, questions and the answers are those of claude-form', { skip: reason }, (t) => {
  const run = spawnSync('python3', ['-I', '-B', '-c', PYTHON, FORM_TOOL], {
    input: JSON.stringify(TEXTS), encoding: 'utf8', timeout: 60_000, env: { ...process.env, LANGUAGE: 'de', LC_ALL: 'de_DE.UTF-8' },
  });
  assert.equal(run.status, 0, run.stderr);
  const { translated, forms } = JSON.parse(run.stdout);
  if (!translated) t.diagnostic('claude-form found no German catalog: answer texts are compared for fully answered forms only');
  TEXTS.forEach((text, i) => {
    const tool = forms[i];
    const nodes = parseForm(text);
    const where = `form ${i}`;
    assert.deepEqual(withPlainGroups(nodes.map(({ line, ...node }) => node)), withPlainGroups(tool.nodes), where);
    assert.equal(dumpForm(nodes), tool.dump, where);
    assert.deepEqual(formQuestions(nodes).map((q) => [q.title, q.fields]), tool.questions, where);
    if (translated || formAnswers(nodes).every((a) => a.chosen || a.note)) assert.equal(questionAnswer(nodes), tool.answer, where);
    const verdict = testAnswer(nodes, [1, 2]);
    if (translated || tool.verdict === null) assert.equal(verdict.text ?? null, tool.verdict, where);
    if (!nodes.some((n) => n.kind === 'done')) assert.equal(finishedCopy(nodes, '2026-12-23 17:00'), `${tool.copy}Finished: 2026-12-23 17:00\n`, where);
  });
});

const PULL = `
import json, sys
sys.path.insert(0, sys.argv[1])
import claude_form as f

mine, sent = sys.argv[2], sys.argv[3]
form = f.Form(mine)
before = f.signature(form.read())
taken = f.pull(form, {"attachments": [{"name": "form.txt", "addendum": "01M7CQZS800000000000000001", "path": sent}]})
print(json.dumps({"taken": taken, "before": before, "sent": f.signature(f.parse(open(sent, encoding="utf-8").read())),
                  "values": [n["value"] for n in form.read() if n["kind"] in f.FIELDS]}))
`;

test('claude-form takes the answers of the form.txt the app sends', { skip: reason }, async () => {
  const a = await aufbau({ daten: formRepo() });
  const path = `${folder(IDS.open)}/attachments/form.txt`;
  const original = a.q.dateien.get(path);
  const values = fieldValues(parseForm(ANSWERED));
  values[values.length - 1] = 'erste Zeile\nzweite, neu';
  assert.equal((await a.schreiber.formularSenden(IDS.open, { values })).ok, true);
  await a.sende();
  const sent = [...a.q.dateien.keys()].find((p) => p.startsWith(`${folder(IDS.open)}/attachments/`) && /\/[0-9A-Z]{26}\/form\.txt$/.test(p));
  const dir = mkdtempSync(join(tmpdir(), 'form-pull-'));
  try {
    writeFileSync(join(dir, 'mine.txt'), original);
    writeFileSync(join(dir, 'form.txt'), a.q.dateien.get(sent));
    const run = spawnSync('python3', ['-I', '-B', '-c', PULL, FORM_TOOL, join(dir, 'mine.txt'), join(dir, 'form.txt')], { encoding: 'utf8', timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    const r = JSON.parse(run.stdout);
    assert.equal(r.sent, r.before);
    assert.equal(r.taken, true);
    assert.deepEqual(r.values, values);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
