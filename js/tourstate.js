// Which steps of the introduction tour a person still has to see (house HIG, GTO-1 and GTO-4). Pure: `store` is
// localStorage or a stand-in. The same rules as examples/tour_state.py of the guide. The state keeps the IDs of
// the seen steps, never a version number, so skipped versions and downgrades need no special case.
export const MAX_NEW = 3;   // after an update: at most this many new steps, the latest ones
export const TOUR_KEY = 'llm-postoffice:tour';

export function tourState(store, key, steps) {
  let seen = new Set(), firstDone = false, broken = false;
  try {
    const raw = store.getItem(key);
    if (raw !== null) {
      const data = JSON.parse(raw);
      if (!Array.isArray(data.seen)) throw new TypeError(key);
      seen = new Set(data.seen);
      firstDone = Boolean(data.first_done);
    }
  } catch { broken = true; }   // unreadable: better no tour than the same tour at every start
  const save = () => {
    try { store.setItem(key, JSON.stringify({ seen: [...seen], first_done: firstDone })); return true; } catch { return false; }
  };
  const none = { kind: 'none', steps: [], start: 0 };
  return {
    /** The tour that starts by itself now. allowed=false: test, screenshot, start through a notification. */
    automatic(allowed = true) {
      if (!allowed || broken || !steps.length || !save()) return none;
      const open = steps.filter((s) => !seen.has(s.id));
      if (!open.length) return none;
      if (!firstDone) return { kind: 'first', steps, start: steps.indexOf(open[0]) };
      return { kind: 'new', steps: open.slice(-MAX_NEW), start: 0 };
    },
    /** The whole tour, on request from Help. */
    replay: () => ({ kind: 'first', steps, start: 0 }),
    mark(step) { seen.add(step.id); return save(); },
    finish() { for (const s of steps) seen.add(s.id); firstDone = true; broken = false; return save(); },
  };
}
