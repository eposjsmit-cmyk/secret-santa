// Runs the real supabase/setup.sql in PGlite and checks the whole flow.  npm test
import assert from 'node:assert/strict';
import { makeDb, callRpc } from './server.mjs';

const db = await makeDb();
const call = (fn, args = {}) => callRpc(db, fn, args);
const ADMIN = 'local-admin';
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };

// Empty event
let ev = await call('santa_event');
ok(ev.event.name === 'Secret Santa' && ev.people.length === 0 && ev.drawn === false, 'empty event');

// Unknown name without joining
let r = await call('santa_enter', { p_name: 'Thandi' });
ok(r.status === 'unknown', 'unknown name');

// Joining needs a 4+ character code
r = await call('santa_enter', { p_name: 'Thandi', p_code: 'abc', p_join: true });
ok(r.error && r.field === 'code', 'short code rejected');

const names = ['Thandi Mokoena', 'Pieter', 'Aisha', 'Johan', 'Lindiwe', 'Sam'];
const tokens = {};
for (const n of names) {
  r = await call('santa_enter', { p_name: n, p_code: `Code-${n.length}x`, p_join: true });
  ok(r.status === 'ok' && /^[0-9a-f-]{36}\.[0-9a-f]{48}$/.test(r.token), `join ${n}`);
  tokens[n] = r.token;
}

// Same name, different case, wrong code: taken
r = await call('santa_enter', { p_name: 'pieter', p_code: 'nope1234', p_join: true });
ok(r.error && r.field === 'name' && /already joined/.test(r.error), 'duplicate name refused');

// Sign in: codes are not case-sensitive and ignore surrounding spaces
r = await call('santa_enter', { p_name: 'PIETER', p_code: '  code-6X ' });
ok(r.status === 'ok' && r.me.name === 'Pieter', 'sign in, case-insensitive');
const pieterSecondDevice = r.token;
ok(pieterSecondDevice !== tokens.Pieter, 'new session per device');

r = await call('santa_enter', { p_name: 'Pieter', p_code: 'wrong-code' });
ok(r.error && r.field === 'code', 'wrong code');

// Lock-out after 8 wrong codes
for (let i = 0; i < 8; i++) await call('santa_enter', { p_name: 'Sam', p_code: `bad-${i}` });
r = await call('santa_enter', { p_name: 'Sam', p_code: 'Code-3x' });
ok(r.error && /Too many wrong codes/.test(r.error), 'lock-out');

// Public list shows names and colours only
ev = await call('santa_event');
ok(ev.people.length === names.length, 'people listed');
ok(ev.people.every((p) => Object.keys(p).sort().join() === 'name,swatch'), 'public list has only name + swatch');
ok(new Set(ev.people.map((p) => p.swatch)).size === names.length, 'distinct swatches');

// Wishlist
r = await call('santa_save_wishlist', {
  p_token: tokens.Aisha,
  p_items: [
    { id: 'a1', title: '  Winsor & Newton   Cotman set ', url: 'https://www.takealot.com/x/PLID123', image: 'https://media.takealot.com/a.jpg', price: '349', site: 'takealot.com' },
    { id: 'a2', title: 'Good coffee' },
    { id: 'a3', title: 'Bad link', url: 'javascript:alert(1)', image: 'http://insecure.example/a.jpg' },
    { id: 'a4', title: '   ' },
    { id: 'a5', title: 'Linocut tools' },
  ],
});
ok(r.wishlist.length === 4, 'blank item dropped');
ok(r.wishlist[0].title === 'Winsor & Newton Cotman set', 'title tidied');
ok(!('url' in r.wishlist[2]) && !('image' in r.wishlist[2]), 'unsafe url and http image dropped');
r = await call('santa_save_wishlist', { p_token: 'not-a-token', p_items: [] });
ok(r.signedOut, 'bad token refused');
r = await call('santa_save_wishlist', { p_token: tokens.Aisha, p_items: Array.from({ length: 13 }, (_, i) => ({ title: `x${i}` })) });
ok(r.error, 'more than 12 refused');

// Me, before the draw
r = await call('santa_me', { p_token: tokens.Aisha });
ok(r.me.name === 'Aisha' && r.me.wishlist.length === 4 && r.match === null && r.drawn === false && r.count === names.length, 'me before draw');

// Organiser
r = await call('santa_admin', { p_code: 'wrong' });
ok(r.adminSignedOut, 'admin wrong code');
r = await call('santa_admin', { p_code: '  LOCAL-ADMIN ' });
ok(r.people.length === names.length && r.drawnAt === null, 'admin overview');
ok(r.people.find((p) => p.name === 'Aisha').items === 4, 'admin sees item count');

r = await call('santa_admin_event', { p_code: ADMIN, p_event: { name: 'Art Department', budget: 'R200', date: '2026-12-11', note: 'Staffroom, 10:00', extra: 'x' } });
ok(r.event.name === 'Art Department' && r.event.date === '2026-12-11', 'event saved');
r = await call('santa_admin_event', { p_code: ADMIN, p_event: { name: 'Art Department', budget: 'R200', date: 'next friday', note: '' } });
ok(r.event.date === '', 'bad date ignored');

// The organiser adds someone; they make up their own code on their first visit
r = await call('santa_admin_add', { p_code: ADMIN, p_name: '  Grant   Fourie ' });
ok(r.ok && r.name === 'Grant Fourie', 'organiser adds a person');
r = await call('santa_admin_add', { p_code: ADMIN, p_name: 'grant fourie' });
ok(r.error && /already on the list/.test(r.error), 'add: duplicate refused');
r = await call('santa_admin_add', { p_code: ADMIN, p_name: '   ' });
ok(r.error, 'add: blank refused');
r = await call('santa_admin_add', { p_code: 'wrong', p_name: 'Someone' });
ok(r.adminSignedOut, 'add: needs the organiser code');
let grant = (await call('santa_admin', { p_code: ADMIN })).people.find((p) => p.name === 'Grant Fourie');
ok(grant.needsCode && !grant.codeSet && grant.items === 0, 'added person waits for their first visit');
ev = await call('santa_event');
ok(ev.people.some((p) => p.name === 'Grant Fourie'), 'added person shows on the sign-up page');
r = await call('santa_enter', { p_name: 'Grant Fourie' });
ok(r.status === 'reset' && r.fresh === true, 'added person is asked to make up a code');
r = await call('santa_enter', { p_name: 'Grant Fourie', p_code: 'abc', p_set_code: true });
ok(r.error && r.field === 'code', 'added person: short code refused');
r = await call('santa_enter', { p_name: 'Grant Fourie', p_code: 'grant123', p_set_code: true });
ok(r.status === 'ok', 'added person makes up a code');
tokens['Grant Fourie'] = r.token;
grant = (await call('santa_admin', { p_code: ADMIN })).people.find((p) => p.name === 'Grant Fourie');
ok(!grant.needsCode && grant.codeSet, 'added person is signed up');

// Rename
r = await call('santa_admin_rename', { p_code: ADMIN, p_id: grant.id, p_name: 'Grant  Fourié' });
ok(r.ok && r.name === 'Grant Fourié', 'rename');
r = await call('santa_admin_rename', { p_code: ADMIN, p_id: grant.id, p_name: 'pieter' });
ok(r.error && /already on the list/.test(r.error), 'rename to a taken name refused');
r = await call('santa_admin_rename', { p_code: ADMIN, p_id: grant.id, p_name: ' ' });
ok(r.error, 'rename to blank refused');
r = await call('santa_admin_rename', { p_code: 'wrong', p_id: grant.id, p_name: 'X' });
ok(r.adminSignedOut, 'rename needs the organiser code');
r = await call('santa_enter', { p_name: 'grant fourié', p_code: 'grant123' });
ok(r.status === 'ok' && r.me.name === 'Grant Fourié', 'signs in with the new name');
r = await call('santa_me', { p_token: tokens['Grant Fourie'] });
ok(r.me.name === 'Grant Fourié', 'existing session follows the rename');
tokens['Grant Fourié'] = tokens['Grant Fourie'];
delete tokens['Grant Fourie'];

// Remove before the draw
const sam = (await call('santa_admin', { p_code: ADMIN })).people.find((p) => p.name === 'Sam');
r = await call('santa_admin_remove', { p_code: ADMIN, p_id: sam.id });
ok(r.ok, 'remove');
r = await call('santa_me', { p_token: tokens.Sam });
ok(r.signedOut, 'removed person signed out');
delete tokens.Sam;
const group = Object.keys(tokens);

// The draw
r = await call('santa_admin_draw', { p_code: ADMIN });
ok(r.ok && r.count === group.length, 'draw');
r = await call('santa_admin_draw', { p_code: ADMIN });
ok(r.error, 'cannot draw twice');
r = await call('santa_enter', { p_name: 'Late Larry', p_code: 'late1234', p_join: true });
ok(r.error && /already been drawn/.test(r.error), 'sign-ups closed after draw');

const gives = {};
for (const n of group) {
  r = await call('santa_me', { p_token: tokens[n] });
  ok(r.drawn && r.match && r.match.name !== n, `${n} has someone else`);
  gives[n] = r.match.name;
}
ok(new Set(Object.values(gives)).size === group.length, 'everyone receives exactly once');
let cur = group[0];
for (let i = 0; i < group.length; i++) cur = gives[cur];
ok(cur === group[0], 'one big circle');
const cycleLen = (() => { let c = gives[group[0]], k = 1; while (c !== group[0]) { c = gives[c]; k++; } return k; })();
ok(cycleLen === group.length, 'cycle covers everyone');

// Second device sees the same match
r = await call('santa_me', { p_token: pieterSecondDevice });
ok(r.match.name === gives.Pieter, 'second device same match');

// Whoever has Aisha sees her wishlist
const aishasSanta = group.find((n) => gives[n] === 'Aisha');
r = await call('santa_me', { p_token: tokens[aishasSanta] });
ok(r.match.wishlist.length === 4, 'giver sees wishlist');

// The organiser never sees who has whom
r = await call('santa_admin', { p_code: ADMIN });
const adminJson = JSON.stringify(r);
ok(!/match_enc|match"|gives|receiver/i.test(adminJson), 'admin payload has no match fields');
ok(r.people.every((p) => Object.keys(p).sort().join() === 'codeSet,id,inDraw,items,joinedAt,name,needsCode,seen,swatch'), 'admin fields are exactly the safe set');
const raw = await db.query('select match_enc from santa.people limit 1');
ok(raw.rows[0].match_enc instanceof Uint8Array && !/[0-9a-f]{8}-/.test(Buffer.from(raw.rows[0].match_enc).toString('latin1')), 'stored match is encrypted');

// Seen
r = await call('santa_seen', { p_token: tokens.Johan });
r = await call('santa_admin', { p_code: ADMIN });
ok(r.people.find((p) => p.name === 'Johan').seen === true && r.people.find((p) => p.name === 'Lindiwe').seen === false, 'opened tally');

const overview = r;

// Reset a code
const lindiwe = overview.people.find((p) => p.name === 'Lindiwe');
r = await call('santa_admin_reset', { p_code: ADMIN, p_id: lindiwe.id });
ok(r.ok, 'reset');
r = await call('santa_me', { p_token: tokens.Lindiwe });
ok(r.signedOut, 'reset signs out');
r = await call('santa_enter', { p_name: 'Lindiwe' });
ok(r.status === 'reset' && r.fresh === false, 'reset status');
r = await call('santa_enter', { p_name: 'Lindiwe', p_code: 'newcode1', p_set_code: true });
ok(r.status === 'ok', 'new code set');
tokens.Lindiwe = r.token;
r = await call('santa_me', { p_token: r.token });
ok(r.match.name === gives.Lindiwe, 'match kept after reset');

// Reads the circle straight from the database (tests only; the website can't do this).
async function circle(d = db) {
  const { rows } = await d.query(`
    select p.name, r.name as gets from santa.people p
      left join santa.people r on r.id = santa.match_of(p.match_enc, (select match_key from santa.settings))`);
  return Object.fromEntries(rows.map((x) => [x.name, x.gets]));
}
function isOneCircle(g) {
  const ks = Object.keys(g);
  if (ks.some((k) => !g[k] || g[k] === k)) return false;
  if (new Set(Object.values(g)).size !== ks.length) return false;
  let c = g[ks[0]], n = 1;
  while (c !== ks[0] && n <= ks.length) { c = g[c]; n++; }
  return n === ks.length;
}

// Remove someone after the draw, whose Santa has already opened their gift (Johan)
let before = await circle();
ok(isOneCircle(before), 'circle intact before removing');
const target = before.Johan;
r = await call('santa_admin_remove', { p_code: ADMIN, p_id: overview.people.find((p) => p.name === target).id });
ok(r.ok, 'remove after the draw');
let after = await circle();
ok(isOneCircle(after) && Object.keys(after).length === Object.keys(before).length - 1, 'circle closes up after removing');
ok(after.Johan === before[target], 'their Santa takes over their person');
ok(Object.keys(after).filter((n) => n !== 'Johan').every((n) => after[n] === before[n]), 'nobody else changes after removing');
r = await call('santa_me', { p_token: tokens.Johan });
ok(r.changed === true && r.match.name === before[target], 'their Santa is told about the change');
r = await call('santa_admin', { p_code: ADMIN });
ok(r.people.find((p) => p.name === 'Johan').seen === true, 'organiser tally gives no hint of who had whom');
ok(r.people.length === Object.keys(after).length && r.people.every((p) => p.inDraw), 'everyone left is in the draw');
await call('santa_seen', { p_token: tokens.Johan });
r = await call('santa_me', { p_token: tokens.Johan });
ok(r.changed === false && r.me.seen === true, 'unwrapping again clears the change');
r = await call('santa_me', { p_token: tokens[target] });
ok(r.signedOut, 'removed person signed out');
delete tokens[target];

// Add someone after the draw: slotted into the circle via a Santa who hasn't opened yet
before = await circle();
r = await call('santa_admin_add', { p_code: ADMIN, p_name: 'Late Larry' });
ok(r.ok, 'add after the draw');
after = await circle();
ok(isOneCircle(after) && Object.keys(after).length === Object.keys(before).length + 1, 'new person slotted into the circle');
const larrysSanta = Object.keys(after).find((n) => after[n] === 'Late Larry');
ok(after['Late Larry'] === before[larrysSanta], 'new person takes over that Santa’s old person');
ok(Object.keys(before).filter((n) => n !== larrysSanta).every((n) => after[n] === before[n]), 'nobody else changes after adding');
r = await call('santa_admin', { p_code: ADMIN });
ok(r.people.find((p) => p.name === larrysSanta).seen === false, 'the Santa picked hadn’t opened their gift yet');
r = await call('santa_enter', { p_name: 'Late Larry', p_code: 'larry123', p_set_code: true });
ok(r.status === 'ok', 'late person makes up a code');
tokens['Late Larry'] = r.token;
r = await call('santa_me', { p_token: r.token });
ok(r.match && r.match.name === after['Late Larry'] && r.changed === false, 'late person sees who they got');
r = await call('santa_me', { p_token: tokens[larrysSanta] });
ok(r.match.name === 'Late Larry' && r.changed === false, 'their Santa (not opened yet) simply gets the new person');

// Rename after the draw keeps everyone's person
before = await circle();
r = await call('santa_admin_rename', { p_code: ADMIN, p_id: (await call('santa_admin', { p_code: ADMIN })).people.find((p) => p.name === 'Late Larry').id, p_name: 'Larry Late' });
after = await circle();
ok(r.ok && after['Larry Late'] === before['Late Larry'] && after[larrysSanta] === 'Larry Late', 'rename after the draw keeps the circle');

// Undo the draw
r = await call('santa_admin_undraw', { p_code: ADMIN });
ok(r.ok, 'undraw');
r = await call('santa_me', { p_token: tokens.Johan });
ok(r.drawn === false && r.match === null && r.me.seen === false, 'match cleared');

// Preview: non-Takealot links come back as-is; Takealot falls back quietly without the http extension
r = await call('santa_preview', { p_token: tokens.Johan, p_url: 'https://example.com/thing' });
ok(r.url === 'https://example.com/thing' && !r.title, 'preview non-takealot');
r = await call('santa_preview', { p_token: tokens.Johan, p_url: 'https://www.takealot.com/x/PLID1' });
ok(r.url && !r.error, 'preview falls back');
r = await call('santa_preview', { p_token: 'bad', p_url: 'https://www.takealot.com/x/PLID1' });
ok(r.signedOut, 'preview needs sign-in');

// Meta parsing helper
const meta = await db.query(`select santa.meta($1, 'og:image') a, santa.meta($1, 'og:title') b`,
  ['<meta content="https://media.takealot.com/x.jpg" property="og:image"><meta property="og:title" content="Paint &amp; Brushes | Buy Online">']);
ok(meta.rows[0].a === 'https://media.takealot.com/x.jpg' && meta.rows[0].b === 'Paint & Brushes | Buy Online', 'meta parsing both orders');

// Small group: removing down to two works, below that the organiser must undo the draw
const db2 = await makeDb();
const call2 = (fn, args = {}) => callRpc(db2, fn, args);
for (const n of ['A1', 'B2', 'C3']) await call2('santa_admin_add', { p_code: ADMIN, p_name: n });
r = await call2('santa_admin_draw', { p_code: ADMIN });
ok(r.ok && isOneCircle(await circle(db2)), 'draw works with people the organiser added');
let small = (await call2('santa_admin', { p_code: ADMIN })).people;
r = await call2('santa_admin_remove', { p_code: ADMIN, p_id: small[0].id });
ok(r.ok && isOneCircle(await circle(db2)), 'down to two still works');
small = (await call2('santa_admin', { p_code: ADMIN })).people;
r = await call2('santa_admin_remove', { p_code: ADMIN, p_id: small[0].id });
ok(r.error && /Undo the draw/.test(r.error), 'below two: organiser is asked to undo the draw');
r = await call2('santa_admin_undraw', { p_code: ADMIN });
r = await call2('santa_admin_remove', { p_code: ADMIN, p_id: small[0].id });
ok(r.ok, 'after undoing, removing works');

// Repeated add/remove after the draw keeps one circle every time
const db3 = await makeDb();
const call3 = (fn, args = {}) => callRpc(db3, fn, args);
for (let i = 0; i < 8; i++) await call3('santa_admin_add', { p_code: ADMIN, p_name: `P${i}` });
await call3('santa_admin_draw', { p_code: ADMIN });
let stillOne = true;
for (let i = 0; i < 12; i++) {
  if (i % 3 === 2) {
    await call3('santa_admin_add', { p_code: ADMIN, p_name: `New${i}` });
  } else {
    const ppl = (await call3('santa_admin', { p_code: ADMIN })).people;
    await call3('santa_admin_remove', { p_code: ADMIN, p_id: ppl[i % ppl.length].id });
  }
  const g = await circle(db3);
  if (Object.keys(g).length >= 2 && !isOneCircle(g)) stillOne = false;
}
ok(stillOne, 'circle survives a dozen adds and removes');

console.log(`All ${passed} checks passed.`);
