import {
  rpc, h, store, miniChip, formatDate, formatDateTime, formatBudget,
  paintColourbar, toast, copyText, wireCodeToggles, setBusy,
} from './shared.js';

const KEY = 'santa.admin';
const MIN_ITEMS = 4;
const $ = (id) => document.getElementById(id);

let code = store.get(KEY);
let data = null;
let pending = null;        // { kind: 'reset' | 'remove', id } while a row asks "are you sure?"
let drawConfirm = false;
let formDirty = false;

const signupLink = new URL('../', location.href).href;

// ------------------------------------------------------------------ load

function showGate(message) {
  $('admin-main').hidden = true;
  $('admin-gate').hidden = false;
  const err = $('admin-error');
  err.textContent = message || '';
  err.hidden = !message;
  $('admin-code').focus();
}

async function load({ quiet = false } = {}) {
  if (!code) { showGate(); return; }
  try {
    data = await rpc('santa_admin', { p_code: code });
    $('admin-gate').hidden = true;
    $('admin-main').hidden = false;
    render();
  } catch (err) {
    if (err.adminSignedOut) {
      store.del(KEY);
      code = null;
      showGate(err.message);
    } else if (!quiet) {
      toast(err.message);
    }
  }
}

async function act(fn, args, okMessage) {
  try {
    await rpc(fn, { p_code: code, ...args });
    if (okMessage) toast(okMessage);
  } catch (err) {
    toast(err.message);
  }
  pending = null;
  drawConfirm = false;
  await load();
}

// ------------------------------------------------------------------ render

function render() {
  const { event, people, drawnAt } = data;
  $('event-name').textContent = event.name;
  document.title = `Organiser · ${event.name}`;

  const ready = people.filter((p) => p.items >= MIN_ITEMS).length;
  const opened = people.filter((p) => p.seen).length;
  const stat = (n, label) => h('span', { class: 'stat' }, h('b', { text: String(n) }), h('span', { text: label }));
  $('summary').replaceChildren(
    stat(people.length, people.length === 1 ? 'person joined' : 'people joined'),
    stat(ready, ready === 1 ? 'wishlist ready' : 'wishlists ready'),
    drawnAt ? stat(opened, 'opened their gift') : stat(people.length - ready, 'still adding ideas'));

  renderRoster(people, !!drawnAt);
  renderDraw(people, drawnAt);
  renderShare(event);
  if (!formDirty) fillForm(event);
  $('refreshed').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function wishlistBadge(n) {
  if (n >= MIN_ITEMS) return h('span', { class: 'badge badge--ok', text: `${n} ideas ✓` });
  if (n > 0) return h('span', { class: 'badge badge--wait', text: `${n} of ${MIN_ITEMS} ideas` });
  return h('span', { class: 'badge badge--none', text: 'No ideas yet' });
}

function renderRoster(people, drawn) {
  const list = $('roster');
  if (!people.length) {
    list.replaceChildren(h('li', { class: 'empty', text: 'No one has joined yet. Send the link in “Invite people”.' }));
    return;
  }
  list.replaceChildren(...people.map((p) => {
    const badges = [wishlistBadge(p.items)];
    if (drawn) {
      badges.push(p.inDraw
        ? h('span', { class: p.seen ? 'badge badge--ok' : 'badge badge--none', text: p.seen ? 'Opened' : 'Not opened yet' })
        : h('span', { class: 'badge badge--wait', text: 'Not in the draw' }));
    }
    if (p.needsCode) badges.push(h('span', { class: 'badge badge--wait', text: 'Code reset' }));

    const actions = h('div', { class: 'row__actions' });
    if (!pending || pending.id !== p.id) {
      if (!p.needsCode) {
        actions.append(h('button', {
          class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Reset code',
          onclick: () => { pending = { kind: 'reset', id: p.id }; render(); },
        }));
      }
      if (!drawn) {
        actions.append(h('button', {
          class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Remove',
          onclick: () => { pending = { kind: 'remove', id: p.id }; render(); },
        }));
      }
    }

    const row = h('li', { class: 'row' },
      h('div', { class: 'row__who' }, miniChip(p),
        h('div', { class: 'row__text' },
          h('span', { class: 'row__name', text: p.name }),
          h('span', { class: 'row__when', text: `Joined ${formatDateTime(p.joinedAt).replace(/^\w+ /, '').replace(/,.*$/, '')}` }))),
      h('div', { class: 'row__list' }, badges),
      actions);

    if (pending && pending.id === p.id) {
      const reset = pending.kind === 'reset';
      row.append(h('div', { class: 'confirm' },
        h('p', { text: reset
          ? `Reset ${p.name}’s code? Next time they tap their name, they make up a new one.`
          : `Remove ${p.name} and their wishlist?` }),
        h('div', { class: 'btn-row' },
          h('button', {
            class: `btn btn--tiny${reset ? '' : ' btn--danger'}`, type: 'button',
            text: reset ? 'Reset code' : 'Remove',
            onclick: () => act(reset ? 'santa_admin_reset' : 'santa_admin_remove', { p_id: p.id },
              reset ? `${p.name} can make up a new code now.` : `${p.name} removed.`),
          }),
          h('button', {
            class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Cancel',
            onclick: () => { pending = null; render(); },
          }))));
    }
    return row;
  }));
}

function renderDraw(people, drawnAt) {
  const body = $('draw-body');
  const n = people.length;
  if (drawnAt) {
    const outside = people.filter((p) => !p.inDraw).length;
    const parts = [
      h('p', { class: 'sub', text: `Drawn on ${formatDateTime(drawnAt)}. Each person sees only who they got.` }),
    ];
    if (outside) {
      parts.push(h('p', { class: 'error', text: `${outside === 1 ? '1 person joined' : `${outside} people joined`} after the draw. Undo the draw and draw again to include them.` }));
    }
    if (drawConfirm) {
      parts.push(h('div', { class: 'confirm' },
        h('p', { text: 'Undo the draw? Every match is cleared and sign-ups open again. Anyone who already looked will get someone new when you draw again.' }),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn--tiny btn--danger', type: 'button', text: 'Undo the draw', onclick: () => act('santa_admin_undraw', {}, 'Draw undone. Sign-ups are open again.') }),
          h('button', { class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Keep it', onclick: () => { drawConfirm = false; render(); } }))));
    } else {
      parts.push(h('button', { class: 'btn btn--small btn--ghost', type: 'button', text: 'Undo the draw', onclick: () => { drawConfirm = true; render(); } }));
    }
    body.replaceChildren(...parts);
    return;
  }

  const notReady = people.filter((p) => p.items < MIN_ITEMS).length;
  const parts = [
    h('p', { class: 'sub', text: 'When everyone has joined, draw names. Each person gets one other person, and only they can see who. Sign-ups close after the draw.' }),
  ];
  if (n >= 3 && notReady) {
    parts.push(h('p', { class: 'hint', text: `${notReady === 1 ? '1 person doesn’t' : `${notReady} people don’t`} have 4 ideas yet. You can still draw; they can keep adding afterwards.` }));
  }
  if (n < 3) {
    parts.push(h('button', { class: 'btn btn--small', type: 'button', disabled: true, text: 'Draw names' }),
      h('p', { class: 'hint', text: `You need at least 3 people. ${n === 0 ? 'No one has' : n === 1 ? 'Only 1 person has' : `Only ${n} people have`} joined.` }));
  } else if (drawConfirm) {
    parts.push(h('div', { class: 'confirm' },
      h('p', { text: `Draw names for ${n} people now?` }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--tiny', type: 'button', text: 'Yes, draw names', onclick: () => act('santa_admin_draw', {}, 'Names drawn. Everyone can see their person now.') }),
        h('button', { class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Not yet', onclick: () => { drawConfirm = false; render(); } }))));
  } else {
    parts.push(h('button', { class: 'btn btn--small', type: 'button', text: `Draw names for ${n} people`, onclick: () => { drawConfirm = true; render(); } }));
  }
  body.replaceChildren(...parts);
}

function renderShare(event) {
  $('share-link').textContent = signupLink;
  const bits = [];
  if (event.budget) bits.push(`Budget ${formatBudget(event.budget)}`);
  if (event.date) bits.push(`swap on ${formatDate(event.date)}`);
  const name = event.name.trim().toLowerCase() === 'secret santa' ? 'our Secret Santa' : `the ${event.name} Secret Santa`;
  const msg = `🎁 Join ${name}! Tap the link, add your name, make up a code and add 4 gift ideas.${bits.length ? ` ${bits.join(', ')}.` : ''}\n${signupLink}`;
  $('whatsapp').href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

function fillForm(event) {
  $('ev-name').value = event.name === 'Secret Santa' ? '' : event.name;
  $('ev-budget').value = event.budget;
  $('ev-date').value = event.date;
  $('ev-note').value = event.note;
}

// ------------------------------------------------------------------ events

$('admin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('admin-code').value.trim();
  if (!v) { showGate('Type the organiser code.'); return; }
  code = v;
  setBusy($('admin-submit'), true, 'Opening…');
  await load();
  setBusy($('admin-submit'), false);
  if (code) {
    store.set(KEY, code);
    $('admin-code').value = '';
  }
});

$('event-form').addEventListener('input', () => { formDirty = true; });
$('event-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('ev-save');
  setBusy(btn, true, 'Saving…');
  try {
    await rpc('santa_admin_event', {
      p_code: code,
      p_event: {
        name: $('ev-name').value,
        budget: $('ev-budget').value,
        date: $('ev-date').value,
        note: $('ev-note').value,
      },
    });
    formDirty = false;
    toast('Details saved. Everyone sees them on the sign-up page.');
    await load();
  } catch (err) {
    toast(err.message);
  } finally {
    setBusy(btn, false);
  }
});

$('copy-link').addEventListener('click', async () => {
  const ok = await copyText(signupLink, $('share-link'));
  toast(ok ? 'Link copied' : 'Link selected. Copy it from there.');
});

$('lock').addEventListener('click', () => {
  store.del(KEY);
  code = null;
  data = null;
  showGate();
});

paintColourbar($('colourbar'));
wireCodeToggles();
load();
setInterval(() => { if (!document.hidden && code && !pending && !drawConfirm) load({ quiet: true }); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && code) load({ quiet: true }); });
