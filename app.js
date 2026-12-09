import {
  rpc, h, store, pigment, PIGMENTS, chipEl, miniChip, washEl, firstName, possessive, formatPrice,
  renderFacts, paintGarland, toast, wireCodeToggles, setBusy,
} from './shared.js';

const TOKEN_KEY = 'santa.token';
const MIN_ITEMS = 4;
const MAX_ITEMS = 12;

const $ = (id) => document.getElementById(id);
const state = {
  token: store.get(TOKEN_KEY),
  event: null,
  people: [],
  drawn: false,
  count: 0,
  me: null,
  match: null,
  changed: false,         // their person changed after they'd looked (someone left or joined)
  picked: null,
  codeMode: 'existing',   // 'fresh': added by the organiser, no code yet; 'reset': organiser cleared it
};
let current = 'loading';

// ------------------------------------------------------------------ views

function show(view) {
  for (const v of ['loading', 'gate', 'code', 'join', 'home']) $(`view-${v}`).hidden = v !== view;
  current = view;
  window.scrollTo(0, 0);
}

function renderEvent(event) {
  state.event = event;
  const year = (event.date || '').slice(0, 4) || String(new Date().getFullYear());
  const plain = event.name.trim().toLowerCase() === 'secret santa';
  $('event-eyebrow').textContent = plain ? `Gift draw · ${year}` : `Secret Santa · ${year}`;
  $('event-name').textContent = event.name;
  document.title = plain ? 'Secret Santa' : `${event.name} · Secret Santa`;
  renderFacts($('event-facts'), event);
  $('event-note').textContent = event.note || '';
  $('event-note').hidden = !event.note;
}

function setError(id, msg) {
  const el = $(id);
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ------------------------------------------------------------------ gate: who's in

async function openGate() {
  const data = await rpc('santa_event');
  state.people = data.people;
  state.drawn = data.drawn;
  renderEvent(data.event);
  renderGate();
  show('gate');
}

function renderGate() {
  const n = state.people.length;
  $('gate-title').replaceChildren('Who’s in', n ? h('span', { class: 'count', text: `  ${n}` }) : '');
  $('gate-sub').textContent = !n
    ? 'No one has joined yet. Be the first.'
    : state.drawn
      ? 'Names have been drawn. Tap your name to see who you got.'
      : 'Tap your name to open your wishlist. New here? Tap “Add me”.';
  const list = $('people');
  list.replaceChildren(...state.people.map((p) => chipEl(p, { tag: 'button', onClick: () => pick(p) })));
  if (!state.drawn) {
    list.append(h('button', { class: 'chip chip--add', type: 'button', onclick: openJoin },
      h('span', { class: 'chip__swatch', 'aria-hidden': 'true' }, h('span', { class: 'chip__plus', text: '+' })),
      h('span', { class: 'chip__name', text: 'Add me' })));
  }
}

// ------------------------------------------------------------------ sign in

function setCodeMode(mode) {
  state.codeMode = mode;
  const making = mode !== 'existing';
  const first = state.picked ? firstName(state.picked.name) : '';
  $('code-title').textContent = mode === 'fresh' ? `Welcome, ${first}` : `Hi, ${first}`;
  $('code-sub').textContent = mode === 'fresh'
    ? 'Make up a secret code: at least 4 letters or numbers. You’ll use it to get back in.'
    : mode === 'reset'
      ? 'Your organiser reset your code. Make up a new one: at least 4 letters or numbers.'
      : 'Type the secret code you made up.';
  $('code-label').textContent = making ? 'Make up a secret code' : 'Your secret code';
  $('code-input').autocomplete = making ? 'new-password' : 'current-password';
  $('code-submit').textContent = mode === 'fresh' ? 'Save my code' : mode === 'reset' ? 'Save my new code' : 'Open my wishlist';
  $('code-help').hidden = making;
}

async function pick(person) {
  state.picked = person;
  $('code-chip').replaceChildren(chipEl(person, { extraClass: 'chip--side' }));
  $('code-username').value = person.name;
  $('code-input').value = '';
  setError('code-error', '');
  setCodeMode('existing');
  show('code');
  $('code-input').focus();
  try {
    const r = await rpc('santa_enter', { p_name: person.name });
    if (state.picked === person && r.status === 'reset') setCodeMode(r.fresh ? 'fresh' : 'reset');
  } catch { /* the submit will report any problem */ }
}

$('code-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = $('code-input').value.trim();
  if (code.length < 4) {
    setError('code-error', state.codeMode !== 'existing' ? 'Make your code at least 4 characters long.' : 'Type your code first. Codes are at least 4 characters.');
    return;
  }
  setError('code-error', '');
  const btn = $('code-submit');
  setBusy(btn, true, 'Opening…');
  try {
    const r = await rpc('santa_enter', { p_name: state.picked.name, p_code: code, p_set_code: state.codeMode !== 'existing' });
    if (r.status === 'ok') return await signedIn(r.token);
    if (r.status === 'reset') {
      setCodeMode(r.fresh ? 'fresh' : 'reset');
      setError('code-error', r.fresh ? 'Make up a code to finish joining.' : 'Your organiser reset your code. Make up a new one.');
    } else if (r.status === 'unknown') {
      setError('code-error', 'That name isn’t on the list any more. Go back and tap “Add me”.');
    }
  } catch (err) {
    setError('code-error', err.message);
  } finally {
    setBusy(btn, false);
  }
});

function openJoin() {
  $('join-name').value = '';
  $('join-code').value = '';
  setError('join-name-error', '');
  setError('join-code-error', '');
  show('join');
  $('join-name').focus();
}

$('join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('join-name').value.replace(/\s+/g, ' ').trim();
  const code = $('join-code').value.trim();
  setError('join-name-error', name ? '' : 'Type your name first.');
  setError('join-code-error', code.length >= 4 ? '' : 'Make your code at least 4 characters long.');
  if (!name || code.length < 4) return;
  const btn = $('join-submit');
  setBusy(btn, true, 'Joining…');
  try {
    const r = await rpc('santa_enter', { p_name: name, p_code: code, p_join: true });
    if (r.status === 'ok') return await signedIn(r.token);
    if (r.status === 'reset') {
      // They joined before and their code was reset: send them to choose a new one.
      await pick({ name: r.name, swatch: r.swatch });
    }
  } catch (err) {
    setError(err.field === 'code' ? 'join-code-error' : 'join-name-error', err.message);
  } finally {
    setBusy(btn, false);
  }
});

document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => {
  openGate().catch((err) => toast(err.message));
}));

async function signedIn(token) {
  state.token = token;
  store.set(TOKEN_KEY, token);
  await loadMe();
  show('home');
}

function signOut(message) {
  store.del(TOKEN_KEY);
  Object.assign(state, { token: null, me: null, match: null, changed: false });
  revealKey = null;
  openGate().catch((err) => toast(err.message));
  if (message) toast(message);
}
$('sign-out').addEventListener('click', () => signOut());

// ------------------------------------------------------------------ home

async function loadMe({ keepList = false } = {}) {
  let r;
  try {
    r = await rpc('santa_me', { p_token: state.token });
  } catch (err) {
    if (err.signedOut) {
      signOut('Please sign in again.');
      return;
    }
    throw err;
  }
  renderEvent(r.event);
  state.drawn = r.drawn;
  state.count = r.count;
  state.match = r.match;
  state.changed = !!r.changed;
  state.me = keepList && state.me ? { ...r.me, wishlist: state.me.wishlist } : r.me;
  renderHome();
}

function renderHome() {
  const me = state.me;
  $('view-home').style.setProperty('--c', pigment(me.swatch).hex);
  $('me-mini').replaceChildren(miniChip(me));
  $('me-hi').textContent = `Hi, ${firstName(me.name)}`;
  renderMatch();
  renderMine();
}

// ---------- the draw

let revealKey = null;

function renderMatch() {
  const m = state.match;
  if (!state.drawn || !m) {
    $('reveal').hidden = true;
    $('waiting').hidden = false;
    revealKey = null;
    if (state.drawn) {
      $('waiting-title').textContent = 'You’re not in this draw yet';
      $('waiting-sub').textContent = 'Names were drawn before you joined. Ask your organiser to undo the draw and draw again.';
    } else {
      const others = Math.max(0, state.count - 1);
      $('waiting-title').textContent = 'Names haven’t been drawn yet';
      $('waiting-sub').textContent = `When your organiser draws names, you’ll see who you’re buying for right here. ${
        others === 0 ? 'You’re the first one in.' : `${state.count} people have joined so far.`}`;
    }
    return;
  }
  $('waiting').hidden = true;
  $('reveal').hidden = false;
  const key = `${m.name}|${m.swatch}|${state.changed}`;
  $('reveal-title').textContent = state.changed ? 'Plans changed: you have someone new' : 'You’re buying for';
  if (key !== revealKey) {
    revealKey = key;
    buildGift();
  }
  renderTheirList();
}

function buildGift() {
  const opened = !!state.me.seen && !state.changed;
  const chip = chipEl(state.match, { big: true });
  const gift = h('div', { class: `gift${opened ? ' is-open' : ''}` }, chip);
  if (!opened) {
    chip.setAttribute('aria-hidden', 'true');
    const wrap = h('button', {
        class: 'gift__wrap',
        type: 'button',
        'aria-label': 'Unwrap to see who you’re buying for',
        onclick: () => unwrap(gift, wrap, chip),
      },
      h('span', { class: 'gift__paper gift__paper--l' }),
      h('span', { class: 'gift__paper gift__paper--r' }),
      h('span', { class: 'gift__ribbon gift__ribbon--v' }),
      h('span', { class: 'gift__ribbon gift__ribbon--h' }),
      bowEl(),
      h('span', { class: 'gift__tag' },
        h('span', { class: 'gift__tag-k', text: 'For you' }),
        h('span', { class: 'gift__tag-v', text: 'Tap to unwrap' })));
    gift.append(wrap);
  }
  $('reveal-gift').replaceChildren(gift);
  $('their').hidden = !opened;
}

function bowEl() {
  const span = h('span', { class: 'gift__bow', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 120 74" focusable="false">
    <path class="bow__loop" d="M60 34 C44 8 10 4 12 26 C13 44 42 44 60 34Z"/>
    <path class="bow__loop" d="M60 34 C76 8 110 4 108 26 C107 44 78 44 60 34Z"/>
    <path class="bow__inner" d="M58 33 C46 18 26 16 25 27 C25 36 44 37 58 33Z"/>
    <path class="bow__inner" d="M62 33 C74 18 94 16 95 27 C95 36 76 37 62 33Z"/>
    <path class="bow__tail" d="M57 37 L42 70 L50 66 L54 74 L61 39Z"/>
    <path class="bow__tail" d="M63 37 L78 70 L70 66 L66 74 L59 39Z"/>
    <ellipse class="bow__knot" cx="60" cy="35" rx="8.5" ry="7.5"/>
  </svg>`;
  return span;
}

// A few drops of paint fly out when the gift opens.
function splash(gift) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const d = 38 + Math.random() * 30;
    const s = 6 + Math.random() * 12;
    gift.append(h('span', {
      class: 'splat',
      'aria-hidden': 'true',
      style: {
        '--x': `${50 + Math.cos(a) * d}%`, '--y': `${45 + Math.sin(a) * d}%`,
        '--s': `${s}px`, '--c': PIGMENTS[(i * 7 + 3) % PIGMENTS.length].hex,
        '--d': `${(Math.random() * 0.25).toFixed(2)}s`,
      },
    }));
  }
}

function unwrap(gift, wrap, chip) {
  wrap.disabled = true;
  chip.removeAttribute('aria-hidden');
  gift.classList.add('is-opening');
  splash(gift);
  state.me.seen = true;
  const wasChanged = state.changed;
  state.changed = false;
  revealKey = `${state.match.name}|${state.match.swatch}|false`;
  rpc('santa_seen', { p_token: state.token }).catch(() => { /* only for the organiser's tally */ });
  const finish = () => {
    wrap.remove();
    gift.classList.replace('is-opening', 'is-open');
    $('their').hidden = false;
    if (wasChanged) $('reveal-title').textContent = 'You’re now buying for';
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) finish();
  else setTimeout(finish, 950);
}

function renderTheirList() {
  const m = state.match;
  const first = firstName(m.name);
  const list = Array.isArray(m.wishlist) ? m.wishlist : [];
  $('their-title').textContent = `${possessive(first)} wishlist`;
  $('their-sub').textContent = list.length === 0
    ? `${first} hasn’t added any ideas yet. Check back soon.`
    : list.length < MIN_ITEMS
      ? `${first} is still adding ideas. Here’s what’s there so far.`
      : 'Pick one, or treat it as a hint.';
  $('their-items').replaceChildren(...list.map((it, i) => itemEl(it, i, { theirs: true, swatch: m.swatch })));
}

// ---------- my wishlist

function renderMine() {
  const items = state.me.wishlist;
  const n = items.length;
  const prog = $('progress');
  prog.replaceChildren(
    ...Array.from({ length: MIN_ITEMS }, (_, i) => h('span', { class: `pip${i < n ? ' on' : ''}` })),
    h('span', { class: 'progress__label', text: n >= MIN_ITEMS ? `${n} ideas ✓` : `${n} of ${MIN_ITEMS}` }));
  prog.classList.toggle('is-done', n >= MIN_ITEMS);
  prog.setAttribute('aria-label', n >= MIN_ITEMS ? `${n} ideas, all set` : `${n} of ${MIN_ITEMS} ideas`);

  $('mine-sub').textContent = n === 0
    ? 'Add at least 4 ideas so your Santa has choices. Paste a Takealot link and it shows the item.'
    : n < MIN_ITEMS
      ? `${MIN_ITEMS - n} more to go. Links show the item; plain ideas are fine too.`
      : n >= MAX_ITEMS
        ? `That’s the maximum of ${MAX_ITEMS}. Remove one to add another.`
        : 'All set. Add more if you like, up to 12.';
  $('add-form').hidden = n >= MAX_ITEMS;
  $('my-items').replaceChildren(...items.map((it, i) => itemEl(it, i, { swatch: state.me.swatch })));
}

const ICONS = {
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
  remove: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

function iconButton(kind, label, onclick) {
  const b = h('button', { class: 'icon-btn', type: 'button', 'aria-label': label, title: label, onclick });
  b.innerHTML = ICONS[kind];
  return b;
}

function ideaThumb(i, swatch) {
  return h('span', { class: 'item__thumb item__thumb--idea', 'aria-hidden': 'true' },
    washEl(swatch), h('span', { class: 'item__no', text: String(i + 1) }));
}

const safeHref = (url) => (/^https?:\/\//i.test(url || '') ? url : null);
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

function itemEl(it, i, { theirs = false, swatch }) {
  const thumb = it.image && /^https:\/\//i.test(it.image)
    ? h('span', { class: 'item__thumb' },
        h('img', {
          src: it.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer',
          onerror: (e) => e.target.parentElement.replaceWith(ideaThumb(i, swatch)),
        }))
    : ideaThumb(i, swatch);

  const meta = [];
  const href = safeHref(it.url);
  if (href) {
    meta.push(h('a', {
      class: 'item__link', href, target: '_blank', rel: 'noopener noreferrer',
      text: `${theirs ? 'Open on ' : ''}${it.site || hostOf(href)} ↗`,
    }));
  }
  if (it.price) meta.push(h('span', { class: 'item__price', text: formatPrice(it.price) }));
  if (it.loading) meta.push(h('span', { text: 'Getting the details…' }));
  if (!href && !it.loading && !theirs) meta.push(h('span', { text: 'Idea' }));

  const title = h('p', { class: 'item__title', text: it.title });
  const body = h('div', { class: 'item__body' }, title, meta.length ? h('p', { class: 'item__meta' }, meta) : null);
  const li = h('li', { class: `item${theirs ? ' item--theirs' : ''}${it.loading ? ' is-loading' : ''}` }, thumb, body);
  if (!theirs) {
    li.append(h('div', { class: 'item__actions' },
      iconButton('edit', 'Rename', () => editTitle(it, title)),
      iconButton('remove', 'Remove', () => removeItem(it.id))));
  }
  return li;
}

function editTitle(item, titleEl) {
  const input = h('input', { class: 'item__edit', type: 'text', maxlength: '160', 'aria-label': 'Item name' });
  input.value = item.title;
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const v = input.value.replace(/\s+/g, ' ').trim();
    if (save && v && v !== item.title) {
      item.title = v;
      persist();
    }
    renderMine();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  titleEl.replaceWith(input);
  input.focus();
  input.select();
}

function removeItem(id) {
  const list = state.me.wishlist;
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [gone] = list.splice(i, 1);
  renderMine();
  persist();
  toast('Removed', {
    action: 'Undo',
    onAction: () => {
      if (list.length >= MAX_ITEMS) return;
      list.splice(Math.min(i, list.length), 0, gone);
      renderMine();
      persist();
    },
  });
}

// ---------- adding

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/i;
const BARE_RE = /\b(?:www\.)?takealot\.com\/[^\s<>"']*/i;

function findUrl(text) {
  const m = URL_RE.exec(text) || BARE_RE.exec(text);
  if (!m) return null;
  let url = m[0].replace(/[).,;!?]+$/, '');
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  try { return new URL(url).href; } catch { return null; }
}

// Takealot addresses read like /winsor-newton-cotman-watercolour-set/PLID12345678.
function titleFromUrl(href) {
  let u;
  try { u = new URL(href); } catch { return null; }
  const segs = u.pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  const plid = segs.findIndex((s) => /^PLID\d+$/i.test(s));
  let slug = plid > 0 ? segs[plid - 1]
    : segs.filter((s) => /[a-z]/i.test(s) && /[-_]/.test(s)).sort((a, b) => b.length - a.length)[0];
  if (!slug || slug === 'x') return null;
  slug = slug.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').trim();
  if (slug.length < 3) return null;
  return slug.charAt(0).toUpperCase() + slug.slice(1);
}

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

async function addEntry(text) {
  const list = state.me.wishlist;
  if (list.length >= MAX_ITEMS) {
    toast(`That’s ${MAX_ITEMS} ideas. Remove one to add another.`);
    return;
  }
  const url = findUrl(text);
  if (!url) {
    list.push({ id: newId(), title: text.replace(/\s+/g, ' ').trim().slice(0, 160) });
    renderMine();
    persist();
    return;
  }
  // Text shared from the Takealot app often wraps the link in a sentence; keep the product part.
  const hint = text.replace(URL_RE, '').replace(BARE_RE, '')
    .replace(/check (out )?(this|what i found)[^:]*:?/i, '').replace(/on takealot\.?/i, '')
    .replace(/\s+/g, ' ').trim().replace(/^[-–:|]+|[-–:|]+$/g, '').trim();
  const item = {
    id: newId(),
    url,
    site: hostOf(url),
    title: (hint.length >= 4 ? hint : titleFromUrl(url)) || hostOf(url),
    loading: true,
  };
  list.push(item);
  renderMine();
  persist();
  try {
    const p = await rpc('santa_preview', { p_token: state.token, p_url: url });
    if (p.title) item.title = p.title;
    if (p.image) item.image = p.image;
    if (p.price) item.price = p.price;
  } catch { /* keep the name from the address */ }
  delete item.loading;
  if (list.includes(item)) {
    renderMine();
    persist();
  }
}

$('add-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('add-input');
  const v = input.value.trim();
  if (!v) { input.focus(); return; }
  input.value = '';
  addEntry(v);
});

// Pasting a link into the empty box adds it straight away.
$('add-input').addEventListener('paste', (e) => {
  const input = e.currentTarget;
  const text = e.clipboardData?.getData('text') || '';
  if (input.value.trim() === '' && findUrl(text)) {
    e.preventDefault();
    addEntry(text);
  }
});

// ---------- saving (one save at a time; the last edit always wins)

let saving = false;
let again = false;

async function persist() {
  if (saving) { again = true; return; }
  saving = true;
  $('save-state').textContent = 'Saving…';
  try {
    do {
      again = false;
      const items = state.me.wishlist.map(({ loading, ...rest }) => rest);
      await rpc('santa_save_wishlist', { p_token: state.token, p_items: items });
    } while (again);
    $('save-state').textContent = 'Saved';
  } catch (err) {
    $('save-state').textContent = '';
    if (err.signedOut) signOut('Please sign in again.');
    else toast(`Not saved: ${err.message}`);
  } finally {
    saving = false;
  }
}

// ------------------------------------------------------------------ boot

paintGarland($('garland'));
wireCodeToggles();
// Only on the organiser's own device (where they've typed the organiser code).
$('to-admin').hidden = !store.get('santa.admin');

function refresh() {
  if (document.hidden) return;
  if (current === 'home' && state.token) {
    const busy = saving || again || !!document.querySelector('.item__edit');
    loadMe({ keepList: busy }).catch(() => {});
  } else if (current === 'gate') {
    openGate().catch(() => {});
  }
}
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 60000);

(async function boot() {
  try {
    if (state.token) {
      await loadMe();
      if (state.me) { show('home'); return; }
    }
    await openGate();
  } catch (err) {
    const el = $('view-loading');
    el.replaceChildren(
      h('span', { text: `${err.message} ` }),
      h('button', { class: 'link', type: 'button', text: 'Try again', onclick: () => location.reload() }));
    show('loading');
  }
}());
