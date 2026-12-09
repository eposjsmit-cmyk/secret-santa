// Screenshots of the running dev server (npm run dev) through headless Edge, for a visual check.
// Seeds example people into the dev server's in-memory database. Never point this at Supabase.
//   node dev/shots.mjs   ->  dev/shots/*.png
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const BASE = 'http://localhost:8787';
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'shots');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const rpc = async (fn, args = {}) => {
  const res = await fetch(`${BASE}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
  return res.json();
};

// ---- example data (local only)
const ADMIN = 'local-admin';
await rpc('santa_admin_event', { p_code: ADMIN, p_event: { name: 'Art Department', budget: '200', date: '2026-12-11', note: 'Bring your wrapped gift to the staffroom by 10:00.' } });
const people = ['Thandi Mokoena', 'Pieter van Wyk', 'Aisha Khan', 'Lindiwe Dube', 'Sam Petersen', 'Naledi Sithole', 'Grant Fourie', 'Yusuf Daniels'];
const tokens = {};
for (const n of people) {
  const r = await rpc('santa_enter', { p_name: n, p_code: 'demo1234', p_join: true });
  tokens[n] = r.token ?? (await rpc('santa_enter', { p_name: n, p_code: 'demo1234' })).token;
}
// Added by the organiser; hasn't visited yet.
await rpc('santa_admin_add', { p_code: ADMIN, p_name: 'Megan Adams' });
const ideas = {
  'Aisha Khan': [
    { id: 'a1', title: 'Winsor & Newton Cotman watercolour set, 12 half pans', url: 'https://www.takealot.com/winsor-newton-cotman-watercolour-set/PLID00000001', site: 'takealot.com', price: '349' },
    { id: 'a2', title: 'A really good linocut gouge set' },
    { id: 'a3', title: 'Fineliner pens, black, mixed sizes', url: 'https://www.takealot.com/fineliner-pens/PLID00000002', site: 'takealot.com', price: '129.95' },
    { id: 'a4', title: 'Rooibos chai and a nice mug' },
  ],
  'Thandi Mokoena': [
    { id: 't1', title: 'Clay sculpting tools' },
    { id: 't2', title: 'Sketchbook, A5, dot grid' },
  ],
};
for (const [n, items] of Object.entries(ideas)) await rpc('santa_save_wishlist', { p_token: tokens[n], p_items: items });
await rpc('santa_save_wishlist', { p_token: tokens['Pieter van Wyk'], p_items: [{ title: 'Gin' }, { title: 'Charcoal' }, { title: 'Masking tape' }, { title: 'Socks' }, { title: 'A plant' }] });

// ---- browser
await mkdir(OUT, { recursive: true });
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(tmpdir(), 'santa-shots')}`,
  '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let targets;
for (let i = 0; i < 40; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch { /* starting */ }
  await sleep(250);
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  waiting.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

async function viewport(width, height, mobile) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
}
async function go(path, settle = 1400) {
  await send('Page.navigate', { url: BASE + path });
  await sleep(settle);
}
async function shot(name, { full = true, width = 390, mobile = true } = {}) {
  if (full) {
    const h = await evaluate('Math.ceil(document.documentElement.scrollHeight)');
    await viewport(width, Math.min(h, 4000), mobile);
    await sleep(250);
  }
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  const overflow = await evaluate('document.documentElement.scrollWidth > window.innerWidth');
  console.log(`${name}.png${overflow ? '  (!) horizontal overflow' : ''}`);
  await viewport(width, mobile ? 844 : 900, mobile);
}
const setToken = (t) => evaluate(`localStorage.setItem('santa.token', ${JSON.stringify(t)}); true`);

await send('Page.enable');
await send('Runtime.enable');
for (const scheme of ['light', 'dark']) {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await viewport(390, 844, true);
  await go('/');
  await evaluate("localStorage.clear(); true");
  await go('/');
  await shot(`${scheme}-1-gate`);
  if (scheme === 'light') {
    await evaluate("document.querySelector('.chip--add').click(); true");
    await sleep(300);
    await shot('light-2-join');
    await go('/');
    await evaluate("document.querySelector('#people .chip').click(); true");
    await sleep(500);
    await shot('light-3-code');
    await go('/');
    await evaluate("[...document.querySelectorAll('#people .chip')].find((c) => c.textContent.includes('Megan')).click(); true");
    await sleep(700);
    await shot('light-3b-code-added-by-organiser', { full: false });
  }
  await setToken(tokens['Thandi Mokoena']);
  await go('/');
  await shot(`${scheme}-4-home-before-draw`);
}

await rpc('santa_admin_draw', { p_code: ADMIN });
// Sign in as whoever has Aisha, so the reveal shows a full wishlist.
let giver = null;
for (const n of people) {
  const me = await rpc('santa_me', { p_token: tokens[n] });
  if (me.match?.name === 'Aisha Khan') giver = n;
}
for (const scheme of ['light', 'dark']) {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await setToken(tokens[giver]);
  await go('/');
  if (scheme === 'light') await shot('light-5-wrapped', { full: false });
  await evaluate("document.querySelector('.gift__wrap')?.click(); true");
  await sleep(1500);
  await shot(`${scheme}-6-unwrapped`);
}

await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await go('/');
await evaluate("localStorage.setItem('santa.admin', 'local-admin'); true");
await viewport(1280, 900, false);
await go('/admin/', 1800);
await shot('light-7-admin-desktop', { width: 1280, mobile: false });
await viewport(390, 844, true);
await go('/admin/', 1800);
await shot('light-8-admin-phone');
await evaluate("document.querySelector('.row__actions .btn').click(); true");
await sleep(300);
await shot('light-10-admin-edit-open', { full: false });
await go('/', 1500);
await shot('light-9-home-on-organiser-device', { full: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
await go('/admin/', 1800);
await shot('dark-8-admin-phone');

ws.close();
edge.kill();
console.log(`Giver shown: ${giver}`);
