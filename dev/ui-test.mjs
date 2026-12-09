// Clicks through the organiser page and the sign-up page in headless Edge, against a fresh
// local server, the way a person would.   node dev/ui-test.mjs
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8791;
const BASE = `http://localhost:${PORT}`;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log('  ✓', msg); };

const server = spawn(process.execPath, [join(ROOT, 'dev', 'server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=9335', `--user-data-dir=${join(tmpdir(), 'santa-ui-test')}`,
  '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { edge.kill(); } catch {} try { server.kill(); } catch {} };
process.on('exit', cleanup);

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await sleep(250); }
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await (await fetch('http://127.0.0.1:9335/json/list')).json(); if (targets.length) break; } catch {} await sleep(250); }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0; const waiting = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const go = async (path) => { await send('Page.navigate', { url: BASE + path }); await sleep(1200); };
  const until = async (expr, what, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await js(`return !!(${expr})`)) return; await sleep(100); }
    throw new Error(`timed out waiting for: ${what}`);
  };
  const names = () => js(`return [...document.querySelectorAll('#roster .row__name')].map((e) => e.textContent)`);
  const clickText = (sel, text) => js(`const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) throw new Error('no button: ' + ${JSON.stringify(text)}); b.click(); return true`);
  const openEdit = (name) => js(`const row = [...document.querySelectorAll('#roster .row')].find((r) => r.querySelector('.row__name').textContent === ${JSON.stringify(name)}); row.querySelector('.row__actions .btn').click(); return true`);
  const addPerson = async (name) => {
    await js(`const i = document.getElementById('add-person'); i.value = ${JSON.stringify(name)}; document.getElementById('add-person-form').requestSubmit(); return true`);
  };

  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  console.log('Organiser page');
  await go('/admin/');
  await js(`localStorage.clear(); return true`);
  await go('/admin/');
  await js(`document.getElementById('admin-code').value = 'wrong'; document.getElementById('admin-form').requestSubmit(); return true`);
  await until(`!document.getElementById('admin-error').hidden`, 'wrong-code message');
  ok(true, 'wrong organiser code is refused');
  await js(`document.getElementById('admin-code').value = 'local-admin'; document.getElementById('admin-form').requestSubmit(); return true`);
  await until(`!document.getElementById('admin-main').hidden`, 'organiser page opens');
  ok(true, 'organiser code opens the page');

  for (const n of ['Thandi Mokoena', 'Pieter van Wyk', 'Aisha Khan', 'Bob Typo']) {
    await addPerson(n);
    await until(`[...document.querySelectorAll('#roster .row__name')].some((e) => e.textContent === ${JSON.stringify(n)})`, `${n} added`);
  }
  ok((await names()).length === 4, 'add four people from the organiser page');
  ok(await js(`return document.getElementById('add-person').value === ''`), 'name box clears after adding');
  await addPerson('aisha khan');
  await until(`!document.getElementById('toast').hidden && /already on the list/.test(document.getElementById('toast').textContent)`, 'duplicate warning');
  ok((await names()).length === 4, 'adding the same name twice is refused');

  await openEdit('Bob Typo');
  await until(`document.querySelector('.editor input')`, 'editor opens');
  await js(`const i = document.querySelector('.editor input'); i.value = 'Bob Smith'; i.form.requestSubmit(); return true`);
  await until(`[...document.querySelectorAll('#roster .row__name')].some((e) => e.textContent === 'Bob Smith')`, 'renamed');
  ok(!(await names()).includes('Bob Typo'), 'rename from the organiser page');

  await openEdit('Bob Smith');
  await clickText('.editor .btn', 'Remove');
  await until(`document.querySelector('.confirm--danger')`, 'remove confirm');
  await clickText('.confirm .btn', 'Remove Bob');
  await until(`![...document.querySelectorAll('#roster .row__name')].some((e) => e.textContent === 'Bob Smith')`, 'removed');
  ok((await names()).length === 3, 'remove (before the draw) from the organiser page');

  await clickText('#draw-body .btn', 'Draw names for 3 people');
  await clickText('#draw-body .btn', 'Yes, draw names');
  await until(`/Drawn on/.test(document.getElementById('draw-body').textContent)`, 'drawn');
  ok(true, 'draw names from the organiser page');

  await addPerson('Late Larry');
  await until(`document.querySelector('#add-person-confirm .confirm')`, 'add-after-draw confirm');
  ok(true, 'adding after the draw asks first');
  await clickText('#add-person-confirm .btn', 'Add Late');
  await until(`[...document.querySelectorAll('#roster .row__name')].some((e) => e.textContent === 'Late Larry')`, 'late add');
  ok(!(await js(`return document.getElementById('roster').textContent.includes('Not in the draw')`)), 'person added after the draw is in the draw');

  await openEdit('Pieter van Wyk');
  await clickText('.editor .btn', 'Remove');
  await clickText('.confirm .btn', 'Remove Pieter');
  await until(`![...document.querySelectorAll('#roster .row__name')].some((e) => e.textContent === 'Pieter van Wyk')`, 'removed after draw');
  ok((await names()).length === 3, 'remove after the draw from the organiser page');
  ok(!(await js(`return document.getElementById('roster').textContent.includes('Not in the draw')`)), 'everyone left is still in the draw');

  console.log('Sign-up page');
  await go('/');
  await until(`document.querySelectorAll('#people .chip').length === 3`, 'gate lists 3 people');
  ok(!(await js(`return !!document.querySelector('.chip--add')`)), '“Add me” is hidden after the draw');
  ok(!(await js(`return document.getElementById('to-admin').hidden`)), 'organiser sees the “Organiser page” button on their device');
  await js(`[...document.querySelectorAll('#people .chip')].find((c) => c.textContent.includes('Late Larry')).click(); return true`);
  await until(`document.getElementById('code-title').textContent === 'Welcome, Late'`, 'welcome screen');
  ok(true, 'person the organiser added gets a welcome and makes up a code');
  await js(`document.getElementById('code-input').value = 'larry123'; document.getElementById('code-form').requestSubmit(); return true`);
  await until(`!document.getElementById('view-home').hidden && !document.getElementById('reveal').hidden`, 'home with reveal');
  ok(true, 'late person signs in and has someone to buy for');
  await js(`document.querySelector('.gift__wrap').click(); return true`);
  await until(`document.querySelector('.gift.is-open .chip__name')`, 'gift opens', 3000);
  const got = await js(`return document.querySelector('.gift .chip__name').textContent`);
  ok(['Thandi Mokoena', 'Aisha Khan'].includes(got), `unwraps a real person (${got})`);
  await js(`const i = document.getElementById('add-input'); for (const t of ['Sketchbook', 'Fineliners', 'Masking tape', 'Coffee']) { i.value = t; document.getElementById('add-form').requestSubmit(); await new Promise((r) => setTimeout(r, 250)); } return true`);
  await until(`document.getElementById('save-state').textContent === 'Saved'`, 'saved');
  ok(await js(`return document.querySelectorAll('#my-items .item').length === 4`), 'adds 4 wishlist ideas');

  await go('/admin/');
  await until(`[...document.querySelectorAll('#roster .row')].some((r) => r.textContent.includes('Late Larry') && r.textContent.includes('4 ideas'))`, 'organiser sees 4 ideas');
  ok(true, 'organiser sees the new wishlist count');
  const adminText = await js(`return document.getElementById('admin-main').textContent`);
  ok(!/buying for|gives to|has [A-Z]/.test(adminText.replace(/Who has whom stays hidden/g, '')), 'organiser page never shows who has whom');

  await openEdit('Late Larry');
  await clickText('.editor .btn', 'Reset code');
  await clickText('.confirm .btn', 'Reset code');
  await until(`[...document.querySelectorAll('#roster .row')].some((r) => r.textContent.includes('Late Larry') && r.textContent.includes('Code reset'))`, 'code reset badge');
  ok(true, 'reset a code from the organiser page');
  await js(`localStorage.removeItem('santa.token'); return true`);
  await go('/');
  await js(`[...document.querySelectorAll('#people .chip')].find((c) => c.textContent.includes('Late Larry')).click(); return true`);
  await until(`/reset your code/.test(document.getElementById('code-sub').textContent)`, 'reset screen');
  await js(`document.getElementById('code-input').value = 'newcode9'; document.getElementById('code-form').requestSubmit(); return true`);
  await until(`!document.getElementById('view-home').hidden`, 'back in');
  ok(await js(`return document.querySelectorAll('#my-items .item').length === 4`), 'after a reset they make a new code and their wishlist is still there');

  console.log(`\nAll ${passed} browser checks passed.`);
  ws.close();
} catch (err) {
  console.error('\nFAILED:', err.message);
  process.exitCode = 1;
} finally {
  cleanup();
}
