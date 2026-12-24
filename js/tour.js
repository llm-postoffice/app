// Introduction tour: a card at the element, the rest dimmed (house HIG, GTO and UTO; after the tested example of
// the guide). startTour(tour, state): `tour` and `state` come from tourstate.js, each step names its element with
// a selector. This module listens to the history, so it has to be imported before the app's own listener.
import { el } from './dom.js';
import { t } from './i18n.js';

const RING = 6, GAP = 12, EDGE = 16;
let leaving = null;                              // runs once the level of the tour is gone
let run = null;                                  // the tour on screen, one at most

const element = (step) => { const e = document.querySelector(step.target); return e?.getClientRects().length ? e : null; };
export const tourRunning = () => run !== null;

/** Ends a running tour and calls `then` once its level has left the history: before the app navigates on its own. */
export function closeTour(then) { if (run) finish(then); else then(); }

export function startTour(tour, state) {
  if (run) finish();
  run = { state, isNew: tour.kind === 'new', used: false, scroll: scrollY, focus: document.activeElement, href: location.href };
  const from = tour.steps[tour.start];
  run.steps = tour.steps.filter(element);        // a missing element: its step is skipped
  if (!run.steps.length) { run = null; return; }
  run.index = Math.max(0, run.steps.findIndex((s) => tour.steps.indexOf(s) >= tour.steps.indexOf(from)));
  run.shade = el('div', { class: 'tour-shade' });
  run.ring = el('div', { class: 'tour-ring' });
  run.layer = el('div', { class: 'tour' }, run.shade, run.ring);
  run.quiet = new Set();
  document.body.append(run.layer);
  run.off = new AbortController();
  const on = { signal: run.off.signal };
  for (const name of ['resize', 'scroll']) addEventListener(name, place, { ...on, capture: true });
  document.addEventListener('click', clicked, { ...on, capture: true });
  addEventListener('keydown', keyed, { ...on, capture: true });
  run.watch = new MutationObserver(place);       // the page draws its view again: place the card anew
  run.watch.observe(document.querySelector('main') ?? document.body, { childList: true, subtree: true });
  run.sizes = new ResizeObserver(place);         // larger text fires no resize event
  guard();
  listenForBack();
  show();
}

function show() {
  const { steps, index, isNew } = run, step = steps[index], count = steps.length, last = index + 1 === count;
  const target = element(step);
  if (!target) { next(); return; }
  run.card?.remove();
  const button = (text, cls, act) => {
    const b = el('button', { type: 'button', class: cls }, text);
    b.addEventListener('click', act);
    return b;
  };
  const head = el('div', { class: 'tour-head' }, el('h2', { id: 'tour-title' }, isNew ? t('New: {title}', { title: step.title }) : step.title),
    count > 1 ? el('span', { class: 'neben', id: 'tour-position' }, t('{n} of {count}', { n: index + 1, count })) : null);
  const row = el('div', { class: 'tour-buttons' },
    count > 1 ? button(t('End tour'), 'text tour-end', finish) : null,
    index ? button(t('Back'), 'text', back) : null,
    button(!last ? t('Next') : isNew ? t('Got it') : t('Finish'), 'gefuellt', next));
  // No aria-modal: the shown element stays usable
  const card = run.card = el('section', { class: 'tour-card', role: 'dialog', tabindex: '-1', 'aria-describedby': 'tour-body',
    'aria-labelledby': count > 1 ? 'tour-position tour-title' : 'tour-title' }, head, el('p', { id: 'tour-body' }, step.body), row);
  run.layer.append(card);
  run.sizes.disconnect();
  for (const e of [target, card]) run.sizes.observe(e);
  target.scrollIntoView({ block: 'nearest' });
  place();
  card.focus({ preventScroll: true });
}

function place() {
  if (!run?.card) return;
  const target = element(run.steps[run.index]);
  if (!target) return;
  const { card, shade, ring } = run, r = target.getBoundingClientRect(), safe = getComputedStyle(run.layer);
  const top = parseFloat(safe.paddingTop) + 8, bottom = innerHeight - parseFloat(safe.paddingBottom) - 8;
  const left = Math.max(2, r.left - RING), right = Math.min(innerWidth - 2, r.right + RING);
  const from = Math.max(2, r.top - RING), to = Math.min(innerHeight - 2, r.bottom + RING);
  card.style.maxHeight = `${bottom - top}px`;
  const height = card.offsetHeight, width = card.offsetWidth;
  const above = to + GAP + height > bottom;      // the targets are small: there is room on one side
  const middle = (left + right) / 2, x = Math.min(Math.max(EDGE, middle - width / 2), innerWidth - EDGE - width);
  card.style.left = `${x}px`;
  card.style.top = `${above ? Math.max(top, from - GAP - height) : to + GAP}px`;
  card.classList.toggle('above', above);
  card.style.setProperty('--tip', `${Math.min(Math.max(28, middle - x), width - 28)}px`);
  Object.assign(ring.style, { left: `${left}px`, top: `${from}px`, width: `${right - left}px`, height: `${to - from}px` });
  // The hole lets touches through to the element; the dimmed rest takes them and does nothing.
  shade.style.clipPath = `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z M${left + 12} ${from}H${right - 12}a12 12 0 0 1 12 12V${to - 12}a12 12 0 0 1 -12 12H${left + 12}a12 12 0 0 1 -12 -12V${from + 12}a12 12 0 0 1 12 -12Z")`;
  quieten(target);
}

// Only the card and the shown element take keys and touches: the dimmed rest is inert, also for Tab.
function quieten(target) {
  wake();
  for (let e = target; e !== document.body; e = e.parentElement) {
    for (const other of e.parentElement.children) {
      if (other !== e && other !== run.layer && !other.inert) { other.inert = true; run.quiet.add(other); }
    }
  }
}
function wake() { for (const e of run.quiet) e.inert = false; run.quiet.clear(); }

function next() {
  run.state.mark(run.steps[run.index]);
  if (run.index + 1 === run.steps.length) finish();
  else { run.index += 1; show(); }
}
function back() { if (run.index) { run.index -= 1; show(); } else finish(); }

function finish(then) {                          // last step, "End tour" or Back in the first step
  const { state, layer, off, watch, sizes, focus, scroll, href, watcher } = run;
  state.finish();
  wake();
  off.abort(); watch.disconnect(); sizes.disconnect(); watcher?.destroy();
  layer.remove();
  run = null;
  const end = () => {
    if (location.href === href) scrollTo(0, scroll);
    if (focus?.isConnected) focus.focus({ preventScroll: true });
    if (typeof then === 'function') then();      // a button passes its event instead
  };
  if (history.state?.tour) { leaving = end; history.back(); } else end();
}

function clicked(event) {                        // using the shown element goes on as well
  if (run.card.contains(event.target) || !element(run.steps[run.index])?.contains(event.target)) return;
  run.used = true;
  setTimeout(() => { if (run) { next(); guard(); } });
  setTimeout(() => { if (run) run.used = false; }, 500);
}
function keyed(event) {
  if (event.key === 'Enter' && event.target === run.card) { event.preventDefault(); next(); }
  if (event.key !== 'Escape') return;
  if (innerWidth >= 600) { event.preventDefault(); finish(); }   // as in a window
  else if (!run.watcher) back();
}

// Back: Android sends its gesture to the CloseWatcher; the button of a browser goes through the history. For it
// a level lies on top while the tour runs. The app counts levels in `tiefe` and removes this one like any other.
function guard() { if (run && !history.state?.tour) history.pushState({ tiefe: (history.state?.tiefe ?? 0) + 1, tour: true }, ''); }
function listenForBack() {
  if (!('CloseWatcher' in globalThis)) return;
  run.watcher = new CloseWatcher();
  run.watcher.onclose = () => { if (run) { run.watcher = null; back(); if (run) listenForBack(); } };
}
globalThis.addEventListener?.('popstate', (event) => {
  if (run?.used) {                               // the element navigated; the next Back is the person's again
    run.used = false;
    setTimeout(() => { if (run) { guard(); place(); } });
    return;
  }
  if (run) { event.stopImmediatePropagation(); if (run.index) guard(); back(); return; }
  if (leaving) {                                 // same address as before: the page need not draw again
    const end = leaving;
    leaving = null;
    event.stopImmediatePropagation();
    end();
  } else if (history.state?.tour) {              // a level left over from a tour: pass it
    event.stopImmediatePropagation();
    history.back();
  }
});
