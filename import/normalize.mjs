// normalize.mjs — the shared vocabulary every import adapter speaks.
//
// Adapters (vCard, CSV, GEDCOM, …) each turn their format into the SAME
// "normalized record" shape defined here; reconcile.mjs then merges those
// records into the app's db.json. Add a new source = write one adapter
// that emits these records. Nothing downstream needs to change.

// ---- a normalized person record (the adapter → reconcile contract) ----
// {
//   source, sourceId,                       // provenance → idempotent re-import
//   name, first, last, nicknames: [],
//   gender: "male"|"female"|"unknown", birth: "", death: "", deceased: false,
//   phones:  [{label, value}],              // label ∈ CONTACT_LABELS
//   emails:  [{label, value}],
//   addresses: [ "one-line string" ], org: "", title: "", notes: "",
//   relations: [{ type: "spouse"|"partner"|"parent"|"child"|"sibling", toName }]
// }
// A family (structural, from GEDCOM): { id, partners:[sourceId], children:[sourceId], status }

export const CONTACT_LABELS = ["", "mobile", "home", "work", "other"];

export const clean = s => (s == null ? "" : String(s)).replace(/\s+/g, " ").trim();
export const nameKey = s => clean(s).toLowerCase();
export const emailKey = s => clean(s).toLowerCase();
// last 10 digits, so "+1 (708) 737-9315" and "708-737-9315" match
export const phoneKey = v => { const d = String(v == null ? "" : v).replace(/\D/g, ""); return d.length > 10 ? d.slice(-10) : d; };

export function makeRecord(source, sourceId) {
  return {
    source, sourceId: String(sourceId),
    name: "", first: "", last: "", nicknames: [],
    gender: "unknown", birth: "", death: "", deceased: false,
    phones: [], emails: [], addresses: [], org: "", title: "", notes: "",
    relations: [],
  };
}

// split a full name into {first, last} (last word = surname), respecting explicit parts
export function splitName(full, first, last) {
  first = clean(first); last = clean(last);
  if (first || last) return { first, last, name: clean([first, last].filter(Boolean).join(" ")) };
  const f = clean(full);
  if (!f) return { first: "", last: "", name: "" };
  const parts = f.split(" ");
  if (parts.length === 1) return { first: parts[0], last: "", name: f };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1], name: f };
}

// map a source's phone/email type ("cell", "iPhone", "Work", …) to the app's labels
export function normLabel(t) {
  t = (t || "").toLowerCase();
  if (/cell|mobile|iphone|main/.test(t)) return "mobile";
  if (/home/.test(t)) return "home";
  if (/work|office|business/.test(t)) return "work";
  return "";
}

// map a source's relationship word to a normalized relation type
export function normRelation(t) {
  t = (t || "").toLowerCase();
  if (/wife|husband|spouse/.test(t)) return "spouse";
  if (/partner|fianc|boyfriend|girlfriend|significant/.test(t)) return "partner";
  if (/mother|father|parent/.test(t)) return "parent";
  if (/son|daughter|child/.test(t)) return "child";
  if (/brother|sister|sibling/.test(t)) return "sibling";
  return "other";
}

// gender from a letter/word (vCard SEX, GEDCOM SEX, a "Gender" column)
export function normGender(v) {
  v = (v || "").toLowerCase().trim();
  if (v === "m" || v.startsWith("male") || v === "man") return "male";
  if (v === "f" || v.startsWith("female") || v === "woman") return "female";
  return "unknown";
}

const pad2 = n => String(n).padStart(2, "0");
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
// normalize a date to ISO YYYY-MM-DD when it's a full date; keep a bare year as-is;
// otherwise return the trimmed original (matches the app's own date handling)
export function toISODate(s) {
  s = clean(s);
  if (!s) return "";
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);           // ISO
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
  m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/);       // MM/DD/YYYY (US)
  if (m) return `${m[3]}-${pad2(m[1])}-${pad2(m[2])}`;
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\s+(\d{4})$/); // GEDCOM "1 JAN 1950"
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad2(MONTHS[m[2].toLowerCase()])}-${pad2(m[1])}`;
  m = s.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{4})$/);           // "JAN 1950"
  if (m && MONTHS[m[1].toLowerCase()]) return `${m[2]}-${pad2(MONTHS[m[1].toLowerCase()])}`;
  m = s.match(/^\d{4}$/);                                      // bare year — keep
  if (m) return s;
  return s;
}
