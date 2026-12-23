// The fields of a claude-form form as things to tap: rows for radio buttons and check boxes, a row of buttons for a
// choice, a text field. Built with el() and ico() only and without any assumption about the page around it. It works on the
// nodes of form.js and reports every change with the values setField() takes; what is chosen it keeps itself, so the
// caller does not have to draw again.
import { el, ico } from './dom.js';
import { t } from './i18n.js';

const PROPOSAL_RE = /\s*\((?:proposal|recommended|Vorschlag|Empfehlung)\)\s*$/iu;
const STEPS = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
const PRESS = new Set([' ', 'Enter']);

/** The words without the marker of a proposal, and the chip that says so instead. */
function wordsOf(raw) {
  const text = raw.replace(PROPOSAL_RE, '');
  return [text, text === raw ? null : el('span', { class: 'chip-rat' }, ico('check_circle-f'), t('Proposal'))];
}

function onKeys(item, act) {
  item.addEventListener('keydown', (ev) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (act(ev.key)) ev.preventDefault();
  });
}

/**
 * The ARIA radio group pattern over `items`: Tab reaches only the chosen one (else the first), arrows choose the neighbour,
 * Space and Enter count as a tap (`native` buttons do that themselves), a tap on the chosen one takes the choice back.
 */
function radios(items, { chosen, locked, native = false, choose }) {
  let now = chosen;
  const paint = () => items.forEach((item, i) => {
    item.setAttribute('aria-checked', String(i === now));
    item.setAttribute('tabindex', !locked && i === Math.max(now, 0) ? '0' : '-1');
  });
  const tap = (i) => {
    if (locked) return;
    const on = now !== i;
    now = on ? i : -1;
    paint();
    choose(i, on);
  };
  items.forEach((item, i) => {
    item.addEventListener('click', () => tap(i));
    onKeys(item, (key) => {
      if (locked) return false;
      if (STEPS[key]) {
        const next = (i + STEPS[key] + items.length) % items.length;
        if (next !== now) tap(next);
        items[next].focus();
      } else if (!native && PRESS.has(key)) tap(i);
      else return false;
      return true;
    });
  });
  paint();
}

const dimmed = (locked) => (locked ? 'true' : false);

function row(role, mark, raw, locked) {
  const [text, chip] = wordsOf(raw);
  return el('div', { class: 'wahl', role, 'aria-disabled': dimmed(locked) }, mark, el('span', { class: 'was' }, text, chip));
}

const radioBlock = (nodes, at, { onChange, locked, label }) => {
  const rows = at.map((i) => row('radio', el('span', { class: 'circle', 'aria-hidden': 'true' }), nodes[i].text, locked));
  radios(rows, { chosen: at.findIndex((i) => nodes[i].value), locked, choose: (n, on) => onChange(at[n], on) });
  return el('div', { class: 'antworten', role: 'radiogroup', 'aria-label': label }, rows);
};

const checkBlock = (nodes, at, { onChange, locked, label }) => {
  const rows = at.map((i) => {
    let value = nodes[i].value;
    const item = row('checkbox', el('span', { class: 'box', 'aria-hidden': 'true' }, ico('check')), nodes[i].text, locked);
    item.setAttribute('aria-checked', String(value));
    item.setAttribute('tabindex', locked ? '-1' : '0');
    const toggle = () => {
      if (locked) return;
      value = !value;
      item.setAttribute('aria-checked', String(value));
      onChange(i, value);
    };
    item.addEventListener('click', toggle);
    onKeys(item, (key) => {
      if (!PRESS.has(key)) return false;
      toggle();
      return true;
    });
    return item;
  });
  return el('div', { class: 'antworten', role: 'group', 'aria-label': label }, rows);
};

const choiceBlock = (nodes, [at], { onChange, locked }) => {
  const node = nodes[at];
  const [text, chip] = wordsOf(node.text);
  const buttons = node.options.map((option) => {
    const [word, mark] = wordsOf(option);
    return el('button', { type: 'button', class: 'choice', role: 'radio', 'aria-disabled': dimmed(locked) }, word, mark);
  });
  radios(buttons, { chosen: node.options.indexOf(node.value), locked, native: true, choose: (n, on) => onChange(at, on ? node.options[n] : '') });
  return el('div', { class: 'row-question' }, el('p', { class: 'row-label' }, text, chip),
    el('div', { class: 'choice-row', role: 'radiogroup', 'aria-label': text }, buttons));
};

// The name keeps typed text across a redraw (replaceKeepingInput in dom.js)
const textBlock = (nodes, [at], { onChange, locked }) => {
  const [text, chip] = wordsOf(nodes[at].text);
  const area = el('textarea', { name: `field-${at}`, rows: '2', readonly: locked, 'aria-disabled': dimmed(locked) }, nodes[at].value);
  area.addEventListener('input', () => { if (!locked) onChange(at, area.value); });
  return el('label', { class: 'feld' }, el('span', {}, text), chip, area);
};

const BLOCKS = { radio: radioBlock, check: checkBlock, row: choiceBlock, text: textBlock };

/**
 * DOM nodes for the fields at the positions `fields` of `nodes`. Radio buttons of one group and check boxes in a row make
 * one block each. onChange(index, value) reports every change; `locked` shows the answers and reports nothing; `label`
 * names the groups for screen readers.
 */
export function fieldList(nodes, fields, { onChange, locked = false, label = t('Options') }) {
  const blocks = [];
  for (const i of fields) {
    const { kind, group } = nodes[i];
    const before = blocks.at(-1);
    if (before?.kind === kind && (kind === 'check' || (kind === 'radio' && before.group === group))) before.at.push(i);
    else blocks.push({ kind, group, at: [i] });
  }
  return blocks.map((b) => BLOCKS[b.kind](nodes, b.at, { onChange, locked, label }));
}
