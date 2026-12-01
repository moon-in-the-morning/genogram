// adapters/csv.mjs — CSV → normalized records. Auto-detects Google Contacts
// exports (their fixed column names); otherwise fuzzy-maps common headers and
// accepts an explicit --map override for oddball "contact sheets" / spreadsheets
// (export a spreadsheet to CSV first — keeps the app dependency-free).

import { makeRecord, clean, normLabel, normGender, normRelation } from "../normalize.mjs";

export const id = "csv";
export function detect(name, content) {
  return /\.csv$/i.test(name || "") || (/(^|\n)[^\n]*,[^\n]*,/.test(content || "") && !/^BEGIN:VCARD/im.test(content || ""));
}

// ---- RFC-4180-ish CSV parser (quotes, escaped quotes, newlines in fields) ----
function parseCSV(text) {
  const rows = []; let row = [], field = "", q = false;
  text = text.replace(/^﻿/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => clean(c)));
}

const norm = h => clean(h).toLowerCase();
// fuzzy map from a header name to a canonical field, for generic sheets
function guessField(h) {
  const t = norm(h);
  if (/(^|\b)(full ?name|display name|^name$)/.test(t)) return "name";
  if (/(first|given).*name|^given$/.test(t)) return "first";
  if (/(last|family|sur).*name|^surname$/.test(t)) return "last";
  if (/nick/.test(t)) return "nickname";
  if (/e-?mail/.test(t)) return "email";
  if (/phone|mobile|cell|tel/.test(t)) return "phone";
  if (/birth|dob|b-?day/.test(t)) return "birth";
  if (/death|died|deceased/.test(t)) return "death";
  if (/gender|sex/.test(t)) return "gender";
  if (/org|company|employer/.test(t)) return "org";
  if (/title|role|position/.test(t)) return "title";
  if (/address|street|city/.test(t)) return "address";
  if (/note/.test(t)) return "notes";
  if (/spouse|partner|wife|husband/.test(t)) return "spouse";
  return null;
}

const isGoogle = headers => headers.some(h => /e-?mail 1 - value/i.test(h)) || (headers.includes("Given Name") && headers.includes("Family Name"));

// build a record from a Google Contacts row (their columns are stable & numbered)
function fromGoogleRow(get, headers, rec) {
  rec.first = clean(get("Given Name") || get("First Name"));
  rec.last = clean(get("Family Name") || get("Last Name"));
  rec.name = clean(get("Name")) || clean([rec.first, rec.last].filter(Boolean).join(" "));
  clean(get("Nickname")).split(",").map(clean).filter(Boolean).forEach(x => rec.nicknames.push(x));
  rec.gender = normGender(get("Gender"));
  rec.birth = clean(get("Birthday"));
  rec.org = clean(get("Organization 1 - Name") || get("Organization Name"));
  rec.title = clean(get("Organization 1 - Title") || get("Organization Title"));
  rec.notes = clean(get("Notes"));
  for (const h of headers) {                      // numbered E-mail / Phone / Related columns
    let m = h.match(/^E-?mail (\d+) - Value$/i);
    if (m) { const v = clean(get(h)); if (v) v.split(/ ::: |,/).map(clean).filter(Boolean).forEach(val => rec.emails.push({ label: normLabel(get(`E-mail ${m[1]} - Type`)), value: val })); continue; }
    m = h.match(/^Phone (\d+) - Value$/i);
    if (m) { const v = clean(get(h)); if (v) v.split(/ ::: |,/).map(clean).filter(Boolean).forEach(val => rec.phones.push({ label: normLabel(get(`Phone ${m[1]} - Type`)), value: val })); continue; }
    m = h.match(/^Address (\d+) - Formatted$/i);
    if (m) { const v = clean(get(h)).replace(/\n+/g, ", "); if (v) rec.addresses.push(v); continue; }
    m = h.match(/^Related (\d+) - Value$/i);
    if (m) { const v = clean(get(h)); if (v) rec.relations.push({ type: normRelation(get(`Related ${m[1]} - Type`)), toName: v }); }
  }
}

// build a record from a generic sheet using the fuzzy/override column map
function fromGenericRow(get, colMap, rec) {
  for (const [field, header] of Object.entries(colMap)) {
    const v = clean(get(header)); if (!v) continue;
    if (field === "name") rec.name = v;
    else if (field === "first") rec.first = v;
    else if (field === "last") rec.last = v;
    else if (field === "nickname") v.split(",").map(clean).filter(Boolean).forEach(x => rec.nicknames.push(x));
    else if (field === "email") v.split(/[,;]/).map(clean).filter(Boolean).forEach(x => rec.emails.push({ label: "", value: x }));
    else if (field === "phone") v.split(/[,;]/).map(clean).filter(Boolean).forEach(x => rec.phones.push({ label: "", value: x }));
    else if (field === "birth") rec.birth = v;
    else if (field === "death") rec.death = v;
    else if (field === "gender") rec.gender = normGender(v);
    else if (field === "org") rec.org = v;
    else if (field === "title") rec.title = v;
    else if (field === "address") rec.addresses.push(v);
    else if (field === "notes") rec.notes = v;
    else if (field === "spouse") rec.relations.push({ type: "spouse", toName: v });
  }
  if (!rec.name) rec.name = clean([rec.first, rec.last].filter(Boolean).join(" "));
}

export function parse(content, opts = {}) {
  const src = opts.source || id;
  const rows = parseCSV(content);
  if (rows.length < 2) return { source: src, records: [], families: [] };
  const headers = rows[0].map(clean);
  const google = isGoogle(headers);

  // generic column map: explicit --map overrides (field=Header) win over fuzzy guesses
  const colMap = {};
  if (!google) {
    headers.forEach(h => { const f = guessField(h); if (f && !colMap[f]) colMap[f] = h; });
    for (const [f, h] of Object.entries(opts.map || {})) colMap[f] = h;
  }

  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const get = key => { const i = headers.indexOf(key); return i >= 0 ? (cells[i] || "") : ""; };
    const rec = makeRecord(src, "r" + r);
    if (google) fromGoogleRow(get, headers, rec); else fromGenericRow(get, colMap, rec);
    rec.nicknames = [...new Set(rec.nicknames)];
    if (rec.name || rec.emails.length || rec.phones.length) records.push(rec);
  }
  return { source: src, records, families: [], meta: { flavor: google ? "google" : "generic", columns: google ? "(Google Contacts)" : JSON.stringify(colMap) } };
}
