// reconcile.mjs — merge normalized records + families into a genogram
// ({people, unions}). Matches incoming people to existing ones, merges fields
// without clobbering, builds structure from families, and stays idempotent on
// re-import via per-person `sources: [{source, sourceId}]` provenance.

import { clean, nameKey, emailKey, phoneKey, splitName, toISODate } from "./normalize.mjs";

const uid = () => "n" + Math.random().toString(36).slice(2, 9);

// read a person's phones/emails as [{label,value}], migrating the legacy string field
function contactList(contact, key) {
  const c = contact || {};
  if (Array.isArray(c[key])) return c[key].map(x => typeof x === "string" ? { label: "", value: x } : { label: x.label || x.type || "", value: x.value || "" });
  const legacy = key === "phones" ? c.phone : c.email;
  return legacy ? String(legacy).split(",").map(s => s.trim()).filter(Boolean).map(v => ({ label: "", value: v })) : [];
}
// union two [{label,value}] lists, de-duping by normalized value; keep the first label seen
function mergeContacts(existing, incoming, keyer) {
  const out = existing.slice(), seen = new Set(existing.map(x => keyer(x.value)).filter(Boolean));
  for (const item of incoming) {
    const k = keyer(item.value);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push({ label: item.label || "", value: item.value });
  }
  return out;
}
const hasSource = (p, src, id) => Array.isArray(p.sources) && p.sources.some(s => s.source === src && String(s.sourceId) === String(id));
const appendNote = (existing, add) => {
  existing = clean(existing); add = clean(add);
  if (!add || (existing && existing.toLowerCase().includes(add.toLowerCase()))) return existing;
  return existing ? existing + " · " + add : add;
};

export function reconcile(genogram, batch, opts = {}) {
  const source = batch.source || opts.source || "import";
  const people = (genogram.people || []).map(p => ({ ...p }));
  const unions = (genogram.unions || []).map(u => ({ ...u }));
  const report = { source, added: 0, updated: 0, unchanged: 0, unions: 0, childLinks: 0, spouseLinks: 0, conflicts: [] };

  // ---- match indexes over existing people ----
  const byEmail = new Map(), byPhone = new Map(), byName = new Map(), byProv = new Map();
  const index = p => {
    contactList(p.contact, "emails").forEach(e => { const k = emailKey(e.value); if (k && !byEmail.has(k)) byEmail.set(k, p); });
    contactList(p.contact, "phones").forEach(t => { const k = phoneKey(t.value); if (k && !byPhone.has(k)) byPhone.set(k, p); });
    const nk = nameKey(p.name); if (nk && !byName.has(nk)) byName.set(nk, p);
    (p.sources || []).forEach(s => byProv.set(s.source + "|" + s.sourceId, p));
  };
  people.forEach(index);

  // ---- staging layout for brand-new people (a row below everything; drag later) ----
  let sx = 0;
  const sy = (people.length ? Math.max(...people.map(p => p.y || 0)) : 0) + 320;
  const placeNew = () => { const x = sx; sx += 190; return { x, y: sy }; };

  const refToPerson = new Map();  // record.sourceId -> person object (for family/relation resolution)

  // GEDCOM (and any source that carries its own stable per-person IDs) must NOT
  // be de-duped by name: genealogies are full of same-named people across
  // generations (Jr./Sr./II/III, recycled family names). Merging "William
  // Jefferson Blythe II" into his grandfather "William Jefferson Blythe" makes a
  // node its own parent — a cycle. So only trust provenance + contact fields
  // there. Name-matching stays on for vCard/CSV, where it dedupes real contacts.
  const trustIds = opts.trustIds || batch.meta?.trustIds;
  const findMatch = rec => {
    if (byProv.has(source + "|" + rec.sourceId)) return byProv.get(source + "|" + rec.sourceId);
    for (const e of rec.emails) { const p = byEmail.get(emailKey(e.value)); if (p) return p; }
    for (const t of rec.phones) { const p = byPhone.get(phoneKey(t.value)); if (p) return p; }
    if (!trustIds) { const nk = nameKey(rec.name); if (nk && byName.has(nk)) return byName.get(nk); }
    return null;
  };

  for (const rec of batch.records || []) {
    if (!rec.name && !rec.emails.length && !rec.phones.length) continue;   // nothing to key on
    let p = findMatch(rec);

    if (!p) {                       // ---- new person ----
      const nm = splitName(rec.name, rec.first, rec.last);
      const pos = placeNew();
      p = {
        id: uid(), name: nm.name, first: nm.first, last: nm.last,
        nicknames: [...new Set(rec.nicknames.map(clean).filter(Boolean))],
        gender: rec.gender || "unknown", deceased: !!rec.deceased,
        birth: toISODate(rec.birth), death: toISODate(rec.death),
        x: pos.x, y: pos.y, contact: {}, sources: [],
      };
      p.nickname = p.nicknames.join(", ");
      people.push(p); index(p); report.added++;
    } else {                        // ---- merge into existing (never clobber) ----
      const before = JSON.stringify(p);
      const nm = splitName(rec.name, rec.first, rec.last);
      if (!clean(p.name) && nm.name) { p.name = nm.name; p.first = nm.first; p.last = nm.last; }
      const nicks = new Set([...(p.nicknames || []), ...rec.nicknames].map(clean).filter(Boolean));
      p.nicknames = [...nicks]; p.nickname = p.nicknames.join(", ");
      if ((!p.gender || p.gender === "unknown") && rec.gender !== "unknown") p.gender = rec.gender;
      if (!clean(p.birth) && rec.birth) p.birth = toISODate(rec.birth);
      if (!clean(p.death) && rec.death) p.death = toISODate(rec.death);
      if (rec.deceased) p.deceased = true;
      report[before === JSON.stringify(p) ? "unchanged" : "updated"]++;   // provisional; contact merge below may bump it
    }

    // ---- contact fields (same path for new + existing) ----
    const c = Object.assign({}, p.contact);
    const before = JSON.stringify(c);
    c.phones = mergeContacts(contactList(c, "phones"), rec.phones, phoneKey);
    c.emails = mergeContacts(contactList(c, "emails"), rec.emails, emailKey);
    delete c.phone; delete c.email;                                   // drop legacy strings
    if (!clean(c.address) && rec.addresses.length) c.address = rec.addresses.filter(Boolean).join(" | ");
    if (!clean(c.org) && (rec.org || rec.title)) c.org = clean(rec.org || rec.title);
    c.note = appendNote(c.note, rec.notes);
    p.contact = c;
    if (before !== JSON.stringify(c) && report.added === 0) { /* counted via updated below */ }

    // provenance (idempotent re-import)
    p.sources = p.sources || [];
    if (!hasSource(p, source, rec.sourceId)) p.sources.push({ source, sourceId: rec.sourceId });

    refToPerson.set(rec.sourceId, p);
    (rec._relations = rec.relations);  // keep for the relations pass
  }

  const unionBetween = (aId, bId) => unions.find(u => (u.a === aId && u.b === bId) || (u.a === bId && u.b === aId));
  const ensureUnion = (aId, bId, status) => {
    let u = unionBetween(aId, bId);
    if (!u) { u = { id: uid(), a: aId, b: bId, status: status || "married" }; unions.push(u); report.unions++; }
    return u;
  };

  // ---- families (structural, from GEDCOM) → unions + childOf ----
  for (const fam of batch.families || []) {
    const partners = (fam.partners || []).map(ref => refToPerson.get(String(ref))).filter(Boolean);
    let unionId = null;
    if (partners.length === 2) unionId = ensureUnion(partners[0].id, partners[1].id, fam.status || "married").id;
    else if (partners.length === 1) {
      // single known parent: pair with a placeholder ◇ partner so children can hang off a couple
      const ph = { id: uid(), name: "", gender: "unknown", deceased: false, birth: "", death: "", x: partners[0].x + 130, y: partners[0].y, contact: {} };
      people.push(ph);
      unionId = ensureUnion(partners[0].id, ph.id, fam.status || "married").id;
    }
    if (!unionId) continue;
    for (const cref of fam.children || []) {
      const child = refToPerson.get(String(cref));
      if (child && !child.childOf) { child.childOf = unionId; report.childLinks++; }
    }
  }

  // ---- loose spouse/partner relations (from vCard/CSV) → union by name, if resolvable ----
  for (const rec of batch.records || []) {
    const me = refToPerson.get(rec.sourceId); if (!me) continue;
    for (const rel of rec._relations || []) {
      if (rel.type !== "spouse" && rel.type !== "partner") continue;   // structure from names is only safe for couples
      const other = byName.get(nameKey(rel.toName));
      if (!other || other.id === me.id) continue;
      if (!unionBetween(me.id, other.id)) { ensureUnion(me.id, other.id, rel.type === "spouse" ? "married" : "partner"); report.spouseLinks++; }
    }
  }

  people.forEach(p => { delete p._relations; });
  return { people, unions, report };
}
