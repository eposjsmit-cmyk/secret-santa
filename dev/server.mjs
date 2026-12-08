// Local stand-in for Supabase: serves the site and runs supabase/setup.sql in PGlite
// (Postgres compiled to WebAssembly), answering /rest/v1/rpc/<fn> like PostgREST does.
//   npm install && npm run dev   ->  http://localhost:8787   (organiser code: local-admin)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8787);

export async function makeDb() {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(`
    create schema if not exists extensions;
    do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
    do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
  `);
  let sql = await readFile(join(ROOT, 'supabase', 'setup.sql'), 'utf8');
  sql = sql
    .replace(/^create extension if not exists http .*$/m, '-- (http extension not available locally)')
    .replace(/^notify pgrst.*$/m, '')
    .replace('__ADMIN_CODE__', process.env.ADMIN_CODE || 'local-admin');
  await db.exec(sql);
  return db;
}

export async function callRpc(db, fn, args) {
  if (!/^santa_[a-z_]+$/.test(fn)) throw new Error('unknown function');
  const keys = Object.keys(args);
  const params = keys.map((k) => {
    const v = args[k];
    return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
  });
  const call = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  const { rows } = await db.query(call, params);
  return rows[0].r;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
};

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const db = await makeDb();
  createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    try {
      const m = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url.pathname);
      if (m && req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const out = await callRpc(db, m[1], body ? JSON.parse(body) : {});
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
        return;
      }
      let path = decodeURIComponent(url.pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = normalize(join(ROOT, path));
      if (!file.startsWith(ROOT)) throw Object.assign(new Error('nope'), { code: 'ENOENT' });
      const buf = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(buf);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'EISDIR') { res.writeHead(404); res.end('Not found'); return; }
      console.error(err);
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: String(err.message || err) }));
    }
  }).listen(PORT, () => console.log(`Secret Santa dev server on http://localhost:${PORT}`));
}
