// A half-filled form on the device (store "entwuerfe", key formular/ID): { key, values, at }. `key` names the questions
// (form.js questionKey), so that values never land in a changed form; `at` is the question shown last.
import { liesEntwurf, schluessel, speichereEntwurf } from './entwuerfe.js';
import { pfadEintrag } from './dateien.js';
import { fieldValues, parseForm, questionKey, withValues } from './form.js';

/** The form.txt of the entry as it came from the computer, or null when it is not on the device. */
async function machineForm(db, id) {
  const path = `${pfadEintrag(id)}/attachments/form.txt`;
  const sha = (await db.lies('baum', 'stand'))?.eintraege.find((e) => e.pfad === path)?.sha;
  const file = sha ? await db.lies('dateien', sha) : null;
  return file ? parseForm(file.text) : null;
}

/** `nodes` with the saved values: { nodes, at, stale }; `stale` means the draft belongs to other questions. */
export async function readFormDraft(db, id, nodes) {
  const draft = await liesEntwurf(db, schluessel.formular(id));
  const stale = Boolean(draft) && draft.key !== questionKey(nodes);
  if (!draft || stale) return { nodes, at: 0, stale };
  return { nodes: withValues(nodes, draft.values), at: draft.at, stale };
}

/** Saves what is filled in; values equal to those of the form from the computer leave no draft. */
export async function saveFormDraft(db, id, nodes, at, now = Date.now()) {
  const original = await machineForm(db, id);
  const key = questionKey(nodes);
  const values = fieldValues(nodes);
  const empty = Boolean(original) && questionKey(original) === key && JSON.stringify(fieldValues(original)) === JSON.stringify(values);
  await speichereEntwurf(db, schluessel.formular(id), { key, values, at }, empty, now);
}
