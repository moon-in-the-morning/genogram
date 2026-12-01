// adapters/gedcom.mjs — GEDCOM (.ged) → normalized records + families.
// GEDCOM is the standard genealogy interchange format and, unlike flat contact
// files, it carries real structure: INDI (individuals) + FAM (families with
// husband/wife/children). Those families map straight to the app's unions +
// childOf, so an import populates the tree, not just a contact list.

import { makeRecord, clean, normGender } from "../normalize.mjs";

export const id = "gedcom";
export function detect(name, content) {
  return /\.ged(com)?$/i.test(name || "") || /^\s*0\s+HEAD/m.test(content || "") || /^\s*0\s+@\w+@\s+INDI/m.test(content || "");
}

// GEDCOM is line-based: "level tag value", with @XREF@ pointers. Parse into a
// shallow tree of records so we can read sub-tags (e.g. BIRT > DATE).
function parseLines(content) {
  const out = [];
  for (const raw of content.replace(/\r\n?/g, "\n").split("\n")) {
    const m = raw.match(/^\s*(\d+)\s+(@[^@]+@)?\s*(\S+)?\s?(.*)$/);
    if (!m) continue;
    out.push({ level: +m[1], xref: m[2] || null, tag: (m[3] || "").toUpperCase(), value: m[4] || "" });
  }
  return out;
}

// group flat lines into level-0 records, each with its child lines (level >= 1)
function groupRecords(lines) {
  const recs = []; let cur = null;
  for (const ln of lines) {
    if (ln.level === 0) { cur = { xref: ln.xref, tag: ln.tag, lines: [] }; recs.push(cur); }
    else if (cur) cur.lines.push(ln);
  }
  return recs;
}
// value of the DATE sub-line beneath a given tag (e.g. BIRT/DEAT/MARR)
function eventDate(childLines, tag) {
  let inEvent = false;
  for (const ln of childLines) {
    if (ln.level === 1) inEvent = ln.tag === tag;
    else if (inEvent && ln.level === 2 && ln.tag === "DATE") return clean(ln.value);
  }
  return "";
}
const gedName = v => clean((v || "").replace(/\//g, " ")); // "John /Smith/" -> "John Smith"

export function parse(content, opts = {}) {
  const src = opts.source || id;
  const recs = groupRecords(parseLines(content));
  const records = [], families = [];

  for (const r of recs) {
    if (r.tag === "INDI" && r.xref) {
      const rec = makeRecord(src, r.xref);            // sourceId = @I1@ so FAM refs resolve
      for (const ln of r.lines.filter(l => l.level === 1)) {
        if (ln.tag === "NAME" && !rec.name) {
          rec.name = gedName(ln.value);
          const m = (ln.value || "").match(/^(.*?)\/(.*?)\//);
          if (m) { rec.first = clean(m[1]); rec.last = clean(m[2]); }
        } else if (ln.tag === "SEX") rec.gender = normGender(ln.value);
        else if (ln.tag === "NICK") clean(ln.value).split(",").map(clean).filter(Boolean).forEach(x => rec.nicknames.push(x));
        else if (ln.tag === "OCCU") rec.title = clean(ln.value);
        else if (ln.tag === "NOTE") rec.notes = clean(ln.value);
        else if (ln.tag === "EMAIL") rec.emails.push({ label: "", value: clean(ln.value) });
        else if (ln.tag === "PHON") rec.phones.push({ label: "", value: clean(ln.value) });
      }
      rec.birth = eventDate(r.lines, "BIRT");
      const death = eventDate(r.lines, "DEAT");
      const hasDeath = r.lines.some(l => l.level === 1 && l.tag === "DEAT");
      if (death) rec.death = death;
      if (hasDeath) rec.deceased = true;
      records.push(rec);
    } else if (r.tag === "FAM" && r.xref) {
      const fam = { id: r.xref, partners: [], children: [], status: "married" };
      for (const ln of r.lines.filter(l => l.level === 1)) {
        if ((ln.tag === "HUSB" || ln.tag === "WIFE") && ln.value) fam.partners.push(clean(ln.value));
        else if (ln.tag === "CHIL" && ln.value) fam.children.push(clean(ln.value));
        else if (ln.tag === "DIV") fam.status = "divorced";
      }
      families.push(fam);
    }
  }
  return { source: src, records, families };
}
