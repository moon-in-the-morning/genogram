// parse-vcf.mjs — read an Apple vCard export into a slim staging list (contacts-inbox.json).
// Skips photos. Keeps name, nickname, phones, emails, address, birthday, org, title, note, related names.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SRC = process.argv[2] || join(homedir(), 'Documents', 'contacts.vcf');
const raw = readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, ''); // unfold folded lines

const decodeLabel = v => { const m = v.match(/_\$!<(.+?)>!\$_/); return m ? m[1] : v; };
const clean = v => (v || '').replace(/\\,/g, ',').replace(/\;/g, ';').replace(/\\n/gi, ', ').replace(/\\\\/g, '\\').trim();

let seq = 0;
const contacts = [];
for (const block of raw.split('BEGIN:VCARD').slice(1)) {
  const lines = block.split('\n');
  const c = { id: 'c' + (++seq), name: '', nickname: '', phones: [], emails: [], address: '', birthday: '', org: '', title: '', note: '', related: [] };
  let fn = '', n = '';
  const relName = {}, relLabel = {};
  for (const line of lines) {
    if (line === 'END:VCARD') break;
    const i = line.indexOf(':'); if (i < 0) continue;
    let left = line.slice(0, i), value = line.slice(i + 1);
    const parts = left.split(';');
    let prop = parts[0], group = null;
    const dot = prop.indexOf('.'); if (dot >= 0) { group = prop.slice(0, dot); prop = prop.slice(dot + 1); }
    prop = prop.toUpperCase();
    const params = parts.slice(1).join(';').toLowerCase();
    const typeOf = () => (params.match(/type=([a-z]+)/) || [, ''])[1];
    if (prop === 'FN') fn = clean(value);
    else if (prop === 'N') { const p = value.split(';').map(clean); n = [p[1], p[0]].filter(Boolean).join(' '); }
    else if (prop === 'NICKNAME') c.nickname = clean(value);
    else if (prop === 'TEL') c.phones.push({ type: typeOf(), value: clean(value) });
    else if (prop === 'EMAIL') c.emails.push({ type: typeOf(), value: clean(value) });
    else if (prop === 'ADR' && !c.address) c.address = value.split(';').map(clean).filter(Boolean).join(', ');
    else if (prop === 'BDAY') c.birthday = clean(value);
    else if (prop === 'ORG') c.org = clean(value).replace(/;+$/, '');
    else if (prop === 'TITLE') c.title = clean(value);
    else if (prop === 'NOTE') c.note = clean(value);
    else if (prop === 'X-ABRELATEDNAMES' && group) relName[group] = clean(value);
    else if (prop === 'X-ABLABEL' && group) relLabel[group] = decodeLabel(clean(value));
  }
  for (const g of Object.keys(relName)) c.related.push({ label: relLabel[g] || 'related', name: relName[g] });
  c.name = fn || n || '';
  c.status = 'pending';
  if (c.name) contacts.push(c);
}

writeFileSync('contacts-inbox.json', JSON.stringify({ contacts }, null, 2) + '\n');

// ---- report + name-match against people already in the genogram ----
const g = JSON.parse(readFileSync('genogram.json', 'utf8'));
const existing = new Map(g.people.filter(p => p.name).map(p => [p.name.trim().toLowerCase(), p.name]));
const matches = contacts.filter(c => existing.has(c.name.trim().toLowerCase()));
const withPhone = contacts.filter(c => c.phones.length).length;
const withEmail = contacts.filter(c => c.emails.length).length;

console.log(`Parsed ${contacts.length} contacts -> contacts-inbox.json`);
console.log(`  with phone: ${withPhone} | with email: ${withEmail} | with nickname: ${contacts.filter(c=>c.nickname).length} | with related-names: ${contacts.filter(c=>c.related.length).length}`);
console.log(`  name-matches people already in your genogram: ${matches.length}`);
console.log('  matched names:', matches.map(c => c.name).join(', ') || '(none)');
console.log(`  inbox file size: ${(readFileSync('contacts-inbox.json').length/1024).toFixed(0)} KB`);
