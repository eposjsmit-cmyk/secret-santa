// Shared by the sign-up page and the organiser page.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

// Each person gets a watercolour swatch in one of these pigments (names are for us, not shown).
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

// ---------------------------------------------------------------- watercolour
// One SVG filter turns a plain rectangle into a painted swatch: wobbly edge, pigment that pools
// in soft patches, a darker rim where the water dried, and a little grain. Six seeds = six shapes.
const SVG_NS = 'http://www.w3.org/2000/svg';
const SHAPES = 6;

function washFilter(id, seed, warp) {
  return `<filter id="${id}" x="-12%" y="-12%" width="124%" height="124%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.022" numOctaves="3" seed="${seed}" result="warp"/>
    <feDisplacementMap in="SourceGraphic" in2="warp" scale="${warp}" xChannelSelector="R" yChannelSelector="G" result="s1"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.12" numOctaves="2" seed="${seed + 11}" result="warp2"/>
    <feDisplacementMap in="s1" in2="warp2" scale="${(warp / 7).toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="shape"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.016" numOctaves="2" seed="${seed + 23}" result="dn"/>
    <feColorMatrix in="dn" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.6 0 0 0 0.58" result="dens"/>
    <feComposite in="shape" in2="dens" operator="in" result="base"/>
    <feMorphology in="shape" operator="erode" radius="1.1" result="inner"/>
    <feGaussianBlur in="inner" stdDeviation="1.8" result="innerB"/>
    <feComposite in="shape" in2="innerB" operator="out" result="rim0"/>
    <feColorMatrix in="rim0" type="matrix" values=".68 0 0 0 0  0 .68 0 0 0  0 0 .68 0 0  0 0 0 .9 0" result="rim"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${seed + 5}" result="g"/>
    <feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -.6 .36" result="gA"/>
    <feMerge result="paint"><feMergeNode in="base"/><feMergeNode in="rim"/></feMerge>
    <feComposite in="gA" in2="paint" operator="atop"/>
  </filter>`;
}

let washReady = false;
function ensureWash() {
  if (washReady) return;
  washReady = true;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.position = 'absolute';
  svg.innerHTML = `<defs>${Array.from({ length: SHAPES }, (_, i) => washFilter(`wash-${i}`, 3 + i * 17, 9)).join('')}
    ${washFilter('wash-dot', 41, 3)}</defs>`;
  document.body.prepend(svg);
}

// A painted swatch in this person's colour. `wide` is the big one for the reveal.
export function washEl(swatch, { wide = false } = {}) {
  ensureWash();
  const n = Number(swatch) || 0;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `wash${wide ? ' wash--wide' : ''}`);
  svg.setAttribute('viewBox', wide ? '0 0 300 188' : '0 0 100 100');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.setProperty('--c', pigment(n).hex);
  svg.style.setProperty('--tilt', `${((n * 37) % 5) - 2}deg`);
  svg.innerHTML = wide
    ? `<rect class="wash__paint" x="10" y="10" width="280" height="168" rx="3" filter="url(#wash-${n % SHAPES})"/>`
    : `<rect class="wash__paint" x="7" y="7" width="86" height="86" rx="2" filter="url(#wash-${n % SHAPES})"/>`;
  return svg;
}

// A garland of painted baubles strung across the top of the page.
export function paintGarland(el) {
  if (!el) return;
  ensureWash();
  const W = 1200, SPAN = 240, SAG = 24;
  let string = '', knots = '', baubles = '', idx = 0;
  for (let x0 = 0; x0 < W; x0 += SPAN) {
    string += `M${x0} 3 Q${x0 + SPAN / 2} ${3 + SAG * 2} ${x0 + SPAN} 3 `;
    knots += `<circle class="garland__knot" cx="${x0}" cy="4" r="3.2"/>`;
    for (let k = 1; k <= 4; k++) {
      const t = k / 5;
      const x = x0 + SPAN * t;
      const y = 3 + 2 * (1 - t) * t * SAG * 2;
      const len = 4 + ((idx * 5) % 4) * 4.5;
      const r = 9.5 + ((idx * 2) % 3) * 1.6;
      const c = PIGMENTS[(idx * 7 + 2) % PIGMENTS.length].hex;
      const cy = y + len + 3 + r;
      baubles += `<g class="garland__bauble" style="transform-origin:${x}px ${y}px;animation-delay:-${((idx * 1.3) % 6).toFixed(1)}s">
        <line class="garland__thread" x1="${x}" y1="${y}" x2="${x}" y2="${y + len}"/>
        <rect class="garland__cap" x="${x - 2.6}" y="${y + len - 1}" width="5.2" height="4.4" rx="1"/>
        <circle cx="${x}" cy="${cy}" r="${r}" fill="${c}" filter="url(#wash-dot)"/>
        <ellipse class="garland__shine" cx="${x - r * 0.35}" cy="${cy - r * 0.38}" rx="${r * 0.28}" ry="${r * 0.18}"/>
      </g>`;
      idx++;
    }
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} 86" preserveAspectRatio="xMidYMin slice" aria-hidden="true" focusable="false">
    <path class="garland__string" d="${string}"/>${baubles}${knots}</svg>`;
}

export function chipEl(person, { tag = 'div', big = false, onClick, extraClass = '' } = {}) {
  return h(tag, {
      class: `chip${big ? ' chip--big' : ''}${extraClass ? ' ' + extraClass : ''}`,
      style: { '--c': pigment(person.swatch).hex },
      type: tag === 'button' ? 'button' : null,
      onclick: onClick,
    },
    h('span', { class: 'chip__swatch' }, washEl(person.swatch, { wide: big })),
    h('span', { class: 'chip__name', text: person.name }));
}

export function miniChip(person) {
  return h('span', { class: 'mini' }, washEl(person.swatch));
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
