import {
  rpc, h, store, miniChip, firstName, possessive, formatDate, formatDateTime, formatBudget,
  paintGarland, toast, copyText, wireCodeToggles, setBusy,
} from './shared.js';

const KEY = 'santa.admin';
const MIN_ITEMS = 4;
const $ = (id) => document.getElementById(id);

let code = store.get(KEY);
let data = null;
let pending = null;        // { kind: 'edit' | 'reset' | 'remove', id } while a row is open
let addConfirm = null;     // a name waiting for "add to the draw?" after names are drawn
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
    if (pending && !data.people.some((p) => p.id === pending.id)) pending = null;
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

// Runs an organiser action, then reloads. Returns true if it worked.
async function act(fn, args, okMessage) {
  let worked = false;
  try {
    await rpc(fn, { p_code: code, ...args });
    worked = true;
    if (okMessage) toast(okMessage);
  } catch (err) {
    toast(err.message);
  }
  if (worked) pending = null;
  drawConfirm = false;
  await load();
  return worked;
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
    stat(people.length, people.length === 1 ? 'person' : 'people'),
    stat(ready, ready === 1 ? 'wishlist ready' : 'wishlists ready'),
    drawnAt ? stat(opened, 'opened their gift') : stat(people.length - ready, 'still adding ideas'));

  renderAdd(people, !!drawnAt);
  renderRoster(people, !!drawnAt);
  renderDraw(people, drawnAt);
  renderShare(event);
  if (!formDirty) fillForm(event);
  $('refreshed').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function renderAdd(people, drawn) {
  $('add-person-hint').textContent = drawn
    ? 'Names are drawn. Anyone you add is slotted into the draw automatically.'
    : 'They tap their name on the sign-up page and make up their own code.';
  const box = $('add-person-confirm');
  if (!addConfirm) { box.replaceChildren(); return; }
  const first = firstName(addConfirm);
  const unopened = people.filter((p) => p.inDraw && !p.seen).length;
  box.replaceChildren(h('div', { class: 'confirm' },
    h('p', { text: unopened
      ? `Add ${addConfirm} to the draw? One person who hasn’t opened their gift yet will buy for ${first} instead, and ${first} takes over the person they had. Nobody else changes.`
      : `Add ${addConfirm} to the draw? Everyone has opened their gift, so one of them will buy for ${first} instead and see a note that their person changed.` }),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn--tiny', type: 'button', text: `Add ${first}`, onclick: () => addPerson(addConfirm) }),
      h('button', { class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Cancel', onclick: () => { addConfirm = null; render(); } }))));
}

async function addPerson(name) {
  addConfirm = null;
  const btn = $('add-person-btn');
  setBusy(btn, true, 'Adding…');
  const ok = await act('santa_admin_add', { p_name: name }, `${name} added. They tap their name and make up a code.`);
  setBusy(btn, false);
  if (ok) $('add-person').value = '';
  else render();
}

function wishlistBadge(n) {
  if (n >= MIN_ITEMS) return h('span', { class: 'badge badge--ok', text: `${n} ideas ✓` });
  if (n > 0) return h('span', { class: 'badge badge--wait', text: `${n} of ${MIN_ITEMS} ideas` });
  return h('span', { class: 'badge badge--none', text: 'No ideas yet' });
}

const shortDate = (iso) => formatDateTime(iso).replace(/^\w+ /, '').replace(/,.*$/, '');

function renderRoster(people, drawn) {
  const list = $('roster');
  if (!people.length) {
    list.replaceChildren(h('li', { class: 'empty', text: 'No one yet. Add people above, or send the link in “Invite people”.' }));
    return;
  }
  list.replaceChildren(...people.map((p) => {
    const open = pending && pending.id === p.id;
    const badges = [wishlistBadge(p.items)];
    if (p.needsCode) {
      badges.push(h('span', { class: 'badge badge--wait', text: p.codeSet ? 'Code reset' : 'Hasn’t signed in yet' }));
    }
    if (drawn) {
      badges.push(p.inDraw
        ? h('span', { class: p.seen ? 'badge badge--ok' : 'badge badge--none', text: p.seen ? 'Opened' : 'Not opened yet' })
        : h('span', { class: 'badge badge--wait', text: 'Not in the draw' }));
    }

    const actions = h('div', { class: 'row__actions' });
    if (!open) {
      actions.append(h('button', {
        class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Edit', 'aria-label': `Edit ${p.name}`,
        onclick: () => { pending = { kind: 'edit', id: p.id }; render(); $(`rename-${p.id}`)?.focus(); },
      }));
    }

    const row = h('li', { class: `row${open ? ' is-open' : ''}` },
      h('div', { class: 'row__who' }, miniChip(p),
        h('div', { class: 'row__text' },
          h('span', { class: 'row__name', text: p.name }),
          h('span', { class: 'row__when', text: `${p.codeSet ? 'Joined' : 'Added'} ${shortDate(p.joinedAt)}` }))),
      h('div', { class: 'row__list' }, badges),
      actions);

    if (open) row.append(editor(p, drawn));
    return row;
  }));
}

function editor(p, drawn) {
  const first = firstName(p.name);
  const close = h('button', { class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Done', onclick: () => { pending = null; render(); } });

  if (pending.kind === 'reset') {
    return h('div', { class: 'confirm' },
      h('p', { text: `Reset ${possessive(first)} code? Next time ${first} taps their name, they make up a new one. Their wishlist stays.` }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--tiny', type: 'button', text: 'Reset code',
          onclick: () => act('santa_admin_reset', { p_id: p.id }, `${first} can make up a new code now.`) }),
        h('button', { class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Cancel', onclick: () => { pending = { kind: 'edit', id: p.id }; render(); } })));
  }

  if (pending.kind === 'remove') {
    return h('div', { class: 'confirm confirm--danger' },
      h('p', { text: drawn
        ? `Remove ${p.name}? Whoever was buying for ${first} will buy for ${possessive(first)} person instead. Nobody else changes, and you still won’t see who had whom.`
        : `Remove ${p.name} and their wishlist?` }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--tiny btn--danger', type: 'button', text: `Remove ${first}`,
          onclick: () => act('santa_admin_remove', { p_id: p.id }, `${p.name} removed.`) }),
        h('button', { class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Cancel', onclick: () => { pending = { kind: 'edit', id: p.id }; render(); } })));
  }

  const input = h('input', { id: `rename-${p.id}`, type: 'text', maxlength: '40', autocomplete: 'off', autocapitalize: 'words', 'aria-label': 'Name' });
  input.value = p.name;
  const save = h('button', { class: 'btn btn--tiny', type: 'submit', text: 'Save name' });
  const form = h('form', { class: 'adder adder--tight', novalidate: true }, input, save);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = input.value.replace(/\s+/g, ' ').trim();
    if (!v) { input.focus(); return; }
    if (v === p.name) { pending = null; render(); return; }
    setBusy(save, true, 'Saving…');
    await act('santa_admin_rename', { p_id: p.id, p_name: v }, 'Name updated.');
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { pending = null; render(); } });

  return h('div', { class: 'editor' },
    form,
    h('div', { class: 'btn-row' },
      p.needsCode ? null : h('button', { class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Reset code',
        onclick: () => { pending = { kind: 'reset', id: p.id }; render(); } }),
      h('button', { class: 'btn btn--tiny btn--ghost btn--danger-text', type: 'button', text: 'Remove',
        onclick: () => { pending = { kind: 'remove', id: p.id }; render(); } }),
      close));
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
      parts.push(h('p', { class: 'error', text: `${outside === 1 ? '1 person isn’t' : `${outside} people aren’t`} in the draw. Undo the draw and draw again to include them.` }));
    }
    if (drawConfirm) {
      parts.push(h('div', { class: 'confirm confirm--danger' },
        h('p', { text: 'Undo the draw? Every match is cleared. Anyone who already looked will get someone new when you draw again.' }),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn--tiny btn--danger', type: 'button', text: 'Undo the draw', onclick: () => act('santa_admin_undraw', {}, 'Draw undone. You can draw again.') }),
          h('button', { class: 'btn btn--tiny btn--ghost', type: 'button', text: 'Keep it', onclick: () => { drawConfirm = false; render(); } }))));
    } else {
      parts.push(h('button', { class: 'btn btn--small btn--ghost', type: 'button', text: 'Undo the draw', onclick: () => { drawConfirm = true; render(); } }));
    }
    body.replaceChildren(...parts);
    return;
  }

  const notReady = people.filter((p) => p.items < MIN_ITEMS).length;
  const parts = [
    h('p', { class: 'sub', text: 'When everyone’s in, draw names. Each person gets one other person, and only they can see who. You can still add or remove people afterwards.' }),
  ];
  if (n >= 3 && notReady) {
    parts.push(h('p', { class: 'hint', text: `${notReady === 1 ? '1 person doesn’t' : `${notReady} people don’t`} have 4 ideas yet. You can still draw; they can keep adding afterwards.` }));
  }
  if (n < 3) {
    parts.push(h('button', { class: 'btn btn--small', type: 'button', disabled: true, text: 'Draw names' }),
      h('p', { class: 'hint', text: `You need at least 3 people. ${n === 0 ? 'No one is' : n === 1 ? 'Only 1 person is' : `Only ${n} people are`} in so far.` }));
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
  const msg = `🎁 Join ${name}! Tap the link, tap your name (or “Add me”), make up a code and add 4 gift ideas.${bits.length ? ` ${bits.join(', ')}.` : ''}\n${signupLink}`;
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

$('add-person-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('add-person').value.replace(/\s+/g, ' ').trim();
  if (!name) { $('add-person').focus(); return; }
  if (data?.drawnAt) { addConfirm = name; render(); return; }
  addPerson(name);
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

paintGarland($('garland'));
wireCodeToggles();
load();
const busy = () => pending || drawConfirm || addConfirm || document.activeElement?.closest?.('form');
setInterval(() => { if (!document.hidden && code && !busy()) load({ quiet: true }); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && code && !busy()) load({ quiet: true }); });
