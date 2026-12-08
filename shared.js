// Shared by the sign-up page and the organiser page.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

// Each person gets a paint chip. Real artists' pigments with their Colour Index names.
export const PIGMENTS = [
  { name: 'Cadmium Red', ci: 'PR108', hex: '#C93A2E' },
  { name: 'Quinacridone Rose', ci: 'PV19', hex: '#C93A6B' },
  { name: 'Alizarin Crimson', ci: 'PR83', hex: '#8C2234' },
  { name: 'Cadmium Orange', ci: 'PO20', hex: '#E2782F' },
  { name: 'Cadmium Yellow', ci: 'PY35', hex: '#EDBE34' },
  { name: 'Naples Yellow', ci: 'PY41', hex: '#E9CF8D' },
  { name: 'Yellow Ochre', ci: 'PY43', hex: '#C08F33' },
  { name: 'Burnt Sienna', ci: 'PBr7', hex: '#9A4B2A' },
  { name: 'Raw Umber', ci: 'PBr7', hex: '#6A5338' },
  { name: 'Green Earth', ci: 'PG23', hex: '#7E8A5C' },
  { name: 'Chromium Oxide Green', ci: 'PG17', hex: '#5D7C48' },
  { name: 'Viridian', ci: 'PG18', hex: '#2E7A68' },
  { name: 'Phthalo Green', ci: 'PG7', hex: '#135A4C' },
  { name: 'Cobalt Teal', ci: 'PG50', hex: '#36A497' },
  { name: 'Cerulean Blue', ci: 'PB35', hex: '#3184BC' },
  { name: 'Cobalt Blue', ci: 'PB28', hex: '#2A52A6' },
  { name: 'Ultramarine', ci: 'PB29', hex: '#30388F' },
  { name: 'Prussian Blue', ci: 'PB27', hex: '#20344F' },
  { name: 'Dioxazine Violet', ci: 'PV23', hex: '#4E2C76' },
  { name: 'Cobalt Violet', ci: 'PV14', hex: '#9B62A8' },
];

export const pigment = (i) => {
  const n = PIGMENTS.length;
  return PIGMENTS[(((Number(i) || 0) % n) + n) % n];
};

// On localhost the dev server stands in for Supabase.
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const BASE = LOCAL ? location.origin : SUPABASE_URL;

export async function rpc(fn, args = {}) {
  let res;
  try {
    res = await fetch(`${BASE}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
  } catch {
    throw Object.assign(new Error("Can't reach the server. Check your connection and try again."), { offline: true });
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    console.warn(fn, res.status, data);
    throw Object.assign(new Error('Something went wrong on our side. Try again in a moment.'), { status: res.status });
  }
  if (data && data.error) throw Object.assign(new Error(data.error), data);
  return data;
}

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

export const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

export const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || name;
export const possessive = (name) => `${name}’s`;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return '';
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function formatDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${hh}:${mm}`;
}

export function formatBudget(b) {
  const s = String(b || '').trim();
  return /^\d[\d\s]*([.,]\d+)?$/.test(s) ? `R${s.replace(/\s/g, '')}` : s;
}

export function formatPrice(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  if (!/^\d+(\.\d+)?$/.test(s)) return s;
  const n = Number(s);
  const whole = Math.round(n) === n ? String(n) : n.toFixed(2);
  const [int, dec] = whole.split('.');
  return `R${int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${dec ? '.' + dec : ''}`;
}

// The budget and swap-date pills under the event name.
export function renderFacts(el, event) {
  el.replaceChildren();
  const add = (k, v) => el.append(h('span', { class: 'fact' }, h('span', { class: 'fact__k', text: k }), v));
  if (event.budget) add('Budget', formatBudget(event.budget));
  if (event.date) add('Swap', formatDate(event.date));
  el.hidden = !el.childElementCount;
}

export function paintColourbar(el) {
  el.replaceChildren(...PIGMENTS.map((p) => h('span', { style: { '--c': p.hex } })));
}

export function chipEl(person, { tag = 'div', big = false, onClick, extraClass = '' } = {}) {
  const p = pigment(person.swatch);
  return h(tag, {
      class: `chip${big ? ' chip--big' : ''}${extraClass ? ' ' + extraClass : ''}`,
      style: { '--c': p.hex },
      type: tag === 'button' ? 'button' : null,
      onclick: onClick,
    },
    h('span', { class: 'chip__colour', 'aria-hidden': 'true' }),
    h('span', { class: 'chip__label' },
      h('span', { class: 'chip__name', text: person.name }),
      h('span', { class: 'chip__code' }, h('span', { class: 'chip__ci', text: p.ci }), ` ${p.name}`)));
}

export function miniChip(person) {
  return h('span', { class: 'mini', style: { '--c': pigment(person.swatch).hex }, 'aria-hidden': 'true' });
}

let toastTimer = null;
export function toast(message, { action, onAction, timeout = 5000 } = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  clearTimeout(toastTimer);
  el.replaceChildren(h('span', { text: message }));
  if (action) {
    el.append(h('button', {
      type: 'button',
      text: action,
      onclick: () => { el.hidden = true; onAction?.(); },
    }));
  }
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, timeout);
}

export async function copyText(text, fallbackEl) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (fallbackEl) {
      const range = document.createRange();
      range.selectNodeContents(fallbackEl);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return false;
  }
}

// "Show" buttons next to code fields.
export function wireCodeToggles(root = document) {
  root.querySelectorAll('[data-toggle-for]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.toggleFor);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      input.focus();
    });
  });
}

export function setBusy(btn, busy, busyText) {
  if (busy) {
    btn.dataset.label = btn.textContent;
    btn.disabled = true;
    if (busyText) btn.textContent = busyText;
  } else {
    btn.disabled = false;
    if (btn.dataset.label) btn.textContent = btn.dataset.label;
  }
}
