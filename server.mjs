// server.mjs — tiny zero-dependency local server.
// Serves two apps and their data files:
//   /            Family Book  (cards)      <->  family.json
//   /genogram    Genogram editor (diagram) <->  genogram.json
//
//   node server.mjs      then open http://localhost:4321
//
// Everything stays on your machine. No install, no internet.

import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 4321;

const FAMILY_HTML = join(__dirname, 'Family Book.html');
const FAMILY_DATA = join(__dirname, 'family.json');
const GENO_HTML = join(__dirname, 'Genogram.html');
const GENO_DATA = join(__dirname, 'genogram.json');
const INBOX_HTML = join(__dirname, 'Inbox.html');
const CONTACTS_DATA = join(__dirname, 'contacts-inbox.json');

const EMPTY_FAMILY = '{\n  "people": [],\n  "relationships": []\n}\n';
const EMPTY_GENO = '{\n  "people": [],\n  "unions": []\n}\n';
const EMPTY_CONTACTS = '{\n  "contacts": []\n}\n';

const serveHtml = async (res, path) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(await readFile(path));
};
const serveData = async (res, path, empty) => {
  let text = empty;
  try { text = await readFile(path, 'utf8'); } catch {}
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(text);
};
const saveData = async (req, res, path) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  try {
    const obj = JSON.parse(body);                       // validate before writing
    await writeFile(path, JSON.stringify(obj, null, 2) + '\n');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(e.message || e) }));
  }
};

createServer(async (req, res) => {
  try {
    const { url, method } = req;

    if (url === '/' || url === '/index.html') return serveHtml(res, FAMILY_HTML);
    if (url === '/genogram') return serveHtml(res, GENO_HTML);
    if (url === '/inbox') return serveHtml(res, INBOX_HTML);

    if (url === '/api/data' && method === 'GET') return serveData(res, FAMILY_DATA, EMPTY_FAMILY);
    if (url === '/api/data' && method === 'PUT') return saveData(req, res, FAMILY_DATA);

    if (url === '/api/genogram' && method === 'GET') return serveData(res, GENO_DATA, EMPTY_GENO);
    if (url === '/api/genogram' && method === 'PUT') return saveData(req, res, GENO_DATA);

    // granular update of ONE person — read-merge-write, so it never clobbers
    // concurrent edits to other people (this is the anti-conflict fix).
    const personPatch = url.match(/^\/api\/genogram\/person\/(.+)$/);
    if (personPatch && method === 'PATCH') {
      let body = ''; for await (const chunk of req) body += chunk;
      try {
        const patch = JSON.parse(body);
        const g = JSON.parse(await readFile(GENO_DATA, 'utf8'));
        const p = (g.people || []).find(x => x.id === decodeURIComponent(personPatch[1]));
        if (!p) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"person not found"}'); }
        Object.assign(p, patch);
        await writeFile(GENO_DATA, JSON.stringify(g, null, 2) + '\n');
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(p));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message || e) }));
      }
      return;
    }

    // granular update of ONE union (couple) — same read-merge-write pattern, so
    // editing a relationship status never clobbers other structural edits.
    const unionPatch = url.match(/^\/api\/genogram\/union\/(.+)$/);
    if (unionPatch && method === 'PATCH') {
      let body = ''; for await (const chunk of req) body += chunk;
      try {
        const patch = JSON.parse(body);
        const g = JSON.parse(await readFile(GENO_DATA, 'utf8'));
        const u = (g.unions || []).find(x => x.id === decodeURIComponent(unionPatch[1]));
        if (!u) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"union not found"}'); }
        Object.assign(u, patch);
        await writeFile(GENO_DATA, JSON.stringify(g, null, 2) + '\n');
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(u));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message || e) }));
      }
      return;
    }

    if (url === '/api/contacts' && method === 'GET') return serveData(res, CONTACTS_DATA, EMPTY_CONTACTS);
    if (url === '/api/contacts' && method === 'PUT') return saveData(req, res, CONTACTS_DATA);

    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500); res.end(String(e));
  }
}).listen(PORT, () => console.log(`Serving on http://localhost:${PORT}  (/ = Family Book, /genogram = Genogram)`));
