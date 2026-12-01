// adapters/vcard.mjs — Apple Contacts / generic vCard (.vcf) → normalized records.
// Handles standard vCard 3/4 props plus Apple's grouped X-ABRELATEDNAMES for
// spouse/parent links. Skips photos.

import { makeRecord, clean, normLabel, normRelation, normGender } from "../normalize.mjs";

export const id = "vcard";
export function detect(name, content) {
  return /\.vcf$/i.test(name || "") || /^BEGIN:VCARD/im.test(content || "");
}

const decodeAppleLabel = v => { const m = v.match(/_\$!<(.+?)>!\$_/); return m ? m[1] : v; };
const unesc = v => (v || "").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\n/gi, ", ").replace(/\\\\/g, "\\").trim();

export function parse(content, opts = {}) {
  const src = opts.source || id;
  const raw = content.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");   // unfold folded lines
  const records = [];
  let seq = 0;

  for (const block of raw.split("BEGIN:VCARD").slice(1)) {
    const rec = makeRecord(src, "v" + (++seq));
    let fn = "", n = "";
    const relName = {}, relLabel = {};

    for (const line of block.split("\n")) {
      if (line === "END:VCARD") break;
      const i = line.indexOf(":"); if (i < 0) continue;
      const left = line.slice(0, i), value = line.slice(i + 1);
      const segs = left.split(";");
      let prop = segs[0], group = null;
      const dot = prop.indexOf("."); if (dot >= 0) { group = prop.slice(0, dot); prop = prop.slice(dot + 1); }
      prop = prop.toUpperCase();
      const params = segs.slice(1).join(";").toLowerCase();
      const typeOf = () => (params.match(/type=([a-z]+)/) || [, ""])[1];

      if (prop === "FN") fn = unesc(value);
      else if (prop === "N") { const p = value.split(";").map(unesc); rec.last = p[0] || ""; rec.first = p[1] || ""; n = [p[1], p[0]].filter(Boolean).join(" "); }
      else if (prop === "NICKNAME") unesc(value).split(",").map(clean).filter(Boolean).forEach(x => rec.nicknames.push(x));
      else if (prop === "GENDER" || prop === "X-GENDER" || prop === "SEX") rec.gender = normGender(value);
      else if (prop === "TEL") rec.phones.push({ label: normLabel(typeOf()), value: unesc(value) });
      else if (prop === "EMAIL") rec.emails.push({ label: normLabel(typeOf()), value: unesc(value) });
      else if (prop === "ADR") { const a = value.split(";").map(unesc).filter(Boolean).join(", "); if (a) rec.addresses.push(a); }
      else if (prop === "BDAY") rec.birth = unesc(value);
      else if (prop === "ORG") rec.org = unesc(value).replace(/;+$/, "");
      else if (prop === "TITLE") rec.title = unesc(value);
      else if (prop === "NOTE") rec.notes = unesc(value);
      else if (prop === "X-ABRELATEDNAMES" && group) relName[group] = unesc(value);
      else if (prop === "X-ABLABEL" && group) relLabel[group] = decodeAppleLabel(unesc(value));
    }

    for (const g of Object.keys(relName)) {
      const toName = relName[g]; if (!toName) continue;
      rec.relations.push({ type: normRelation(relLabel[g] || ""), toName });
    }
    rec.name = fn || n || "";
    rec.nicknames = [...new Set(rec.nicknames)];
    if (rec.name || rec.emails.length || rec.phones.length) records.push(rec);
  }
  return { source: src, records, families: [] };
}
