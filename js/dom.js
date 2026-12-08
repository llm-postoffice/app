// Elemente nur mit textContent bauen, nie mit innerHTML aus Daten (USI-1). Symbole stehen als Sprite in index.html
// und werden über ein use-Element mit dem Namen des Symbols gerufen; so braucht der Code keine Bilddatei und keine Schrift.
// Den Namensraum von SVG liest der Code vom Sprite in index.html ab, den der HTML-Parser schon richtig angelegt hat; so
// steht in den Modulen keine Adresse eines fremden Hosts (tools/fremdhost.mjs).
const svgRaum = () => document.querySelector('svg.sprite').namespaceURI;

/** Baut ein Element; Attribute mit false entfallen, Kinder sind Text, Knoten oder Listen davon. Text bleibt Text, nie HTML. */
export function el(tag, attr = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attr)) {
    if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kinder.flat(Infinity).filter((k) => k !== null && k !== false && k !== undefined));
  return e;
}

/** Replaces the children and reopens the sections (<details>) whose summary was open before; sections are matched by title. */
export function replaceKeepingOpen(box, children) {
  const title = (d) => d.querySelector('summary')?.textContent;
  const open = new Set([...box.querySelectorAll('details')].filter((d) => d.open).map(title));
  box.replaceChildren(...children);
  for (const d of box.querySelectorAll('details')) if (open.has(title(d))) d.open = true;
}

const ticks = (c) => c.type === 'checkbox' || c.type === 'radio';
const holds = (c) => (ticks(c) ? c.checked : c.value);
const controlKey = (c) => JSON.stringify([c.getAttribute('name'), ticks(c) ? c.value : '']);
const controls = (box) => [...box.querySelectorAll('input, textarea, select')];
const drawn = new WeakMap();   // what a control held when it was drawn, before anybody touched it

/** Notes what the controls in `box` show now; `replaceKeepingInput` takes every later difference as the user's input. */
export function noteDrawn(box) {
  for (const c of controls(box)) drawn.set(c, holds(c));
}

/**
 * Like `replaceKeepingOpen`, and unsaved input survives too: a control the user changed gets that value again, matched by
 * name (ticks and radios also by value). Untouched controls show the new data. `input` and `change` fire for each restored
 * control, so buttons that depend on it follow.
 */
export function replaceKeepingInput(box, children) {
  const edited = new Map(controls(box).filter((c) => drawn.has(c) && drawn.get(c) !== holds(c)).map((c) => [controlKey(c), holds(c)]));
  replaceKeepingOpen(box, children);
  noteDrawn(box);
  for (const c of controls(box)) {
    const value = edited.get(controlKey(c));
    // A radio that lost its tick needs nothing: ticking the chosen one clears the group
    if (value === undefined || (c.type === 'radio' && !value)) continue;
    if (ticks(c)) c.checked = value; else c.value = value;
    for (const type of ['input', 'change']) c.dispatchEvent(new Event(type, { bubbles: true }));
  }
}

/** Ein Symbol aus dem Sprite, 24 px; `klasse` hängt weitere Klassen an. Das Wort daneben trägt die Bedeutung (UFA-2). */
export function ico(name, klasse = '') {
  const s = document.createElementNS(svgRaum(), 'svg');
  s.setAttribute('class', klasse ? `ico ${klasse}` : 'ico');
  s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(svgRaum(), 'use');
  u.setAttribute('href', `#i-${name}`);
  s.append(u);
  return s;
}
