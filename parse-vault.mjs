// parse-vault.mjs — Parse the Obsidian "Directory" vault + reconcile it against
// genogram.json to derive the best-truth relationship network, then emit
// reformatted notes (Dataview `::` inline fields + YAML frontmatter) that both
// Dataview and Breadcrumbs can read. Also writes a reconciliation report.
//
//   node parse-vault.mjs           -> writes to ./_vault-out (staging)
//   node parse-vault.mjs --apply   -> writes straight into ./Directory
//
// Every relationship is written on BOTH endpoints (with the correct inverse
// predicate) so the graph is correct regardless of plugin config.

import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const VAULT = join(__dirname, "Directory");
const BACKUP = join(__dirname, "Directory.backup-2026-07-09");
// Always read the PRISTINE originals (from the backup if present) so re-running
// never parses our own reformatted output. Write to the vault only with --apply.
const SRC = existsSync(BACKUP) ? BACKUP : VAULT;
const GENO = join(__dirname, "genogram.json");
const APPLY = process.argv.includes("--apply");
const OUT = APPLY ? VAULT : join(__dirname, "_vault-out");

// ---------------------------------------------------------------- helpers
const clean = s => (s || "").replace(/\s+/g, " ").trim();
const key = s => clean(s).toLowerCase();
const titleCaseFile = s => s.replace(/[\\/:*?"<>|]/g, "-").trim(); // safe filename

// ---------------------------------------------------------------- 1. genogram
const g = JSON.parse(readFileSync(GENO, "utf8"));
const gPerson = id => g.people.find(p => p.id === id);
const gByName = {};
g.people.forEach(p => { if (p.name) gByName[key(p.name)] = p; });

// ---------------------------------------------------------------- 2. alias map
// variant (lowercased) -> canonical display name. Genogram spellings win.
// Entries marked FLAG are uncertain merges surfaced in the report.
const ALIAS = {
  "frances goldwasser": "Francess Goldwasser Reed",
  "penny goldwasser": "Penny Goldwasser",
  "jerry goldwasser": "Jerry Goldwasser",
  "rich wienman": "Rich Weinman",
  "david adams": "David James Adams",
  "rania younes": "Rania Al Hamood Younes",
  "salaam alhamdood": "Salaam Al Hamood",
  "batul alhamood": "Batul Al Hamood",
  "hendrix seeop": "Hendrix",
  "aunt sissy": "Sissy",
  "tabitha": "Tabitha Shelby",
  "amarillus": "Amaryllius",
  "cleaera": "Cleara",
  "llamar": "Lamar",
  "micheal goldstein": "Micheal Goldstein",
  // uncertain — flagged for review
  "sam ceaser reed": "Samantha Reed",            // FLAG
  "david goldwasser reed": "Davis Goldwasser Reed", // FLAG (David vs Davis)
  "suzan": "Auntie Suzan",                         // FLAG
  "ronnie": "Uncle Ronney",                        // FLAG
  "robin": "Robbin Boyarski",                      // FLAG
  // organization name merges
  "al nahda": "Al Nahda Center",
  "arab american action center": "AAAC",
  "uic arab cetner": "UIC Arab Center",
  "uic arab center": "UIC Arab Center",
  "mod ai": "Mod AI",
};
const FLAGGED = new Set(["sam ceaser reed", "david goldwasser reed", "suzan", "ronnie", "robin"]);

function canon(name) {
  let n = clean(name);
  if (!n) return n;
  const k = key(n);
  if (ALIAS[k]) return ALIAS[k];
  if (gByName[k]) return gByName[k].name;     // exact genogram match
  return n;                                    // new person, keep vault spelling
}

// ---------------------------------------------------------------- 3. vocab
// raw label -> canonical predicate. Order matters (check business before partner).
function normPredicate(rawLabel) {
  let t = key(rawLabel).replace(/[^a-z0-9 /-]/g, " ").replace(/\s+/g, " ").trim();
  const has = (...w) => w.some(x => t.includes(x));
  // 1. professional (before "partner"/"friend")
  if (has("buissness parter", "business partner", "buissness partner")) return "businessPartner";
  if (has("business assoc", "buissness assoc", "business associate")) return "businessAssociate";
  if (has("former employer", "employer")) return "employer";
  if (has("employee")) return "employee";
  if (has("owner")) return "employer";
  if (has("founder")) return "founder";
  if (has("manager", "chief financial", "accounting", "communications", "outreach")) return "colleague";
  // 2. romantic / spouse (before "friend"; catches boyfriend/girlfriend before friend)
  if (has("boyfriend", "girlfriend")) return "partner";
  if (has("fiance", "engaged")) return "partner";
  if (has("wife", "husband", "spouse")) return "spouse";
  // 3. social (before kinship, so "childhood" never hits "child")
  if (has("childhood") && has("friend")) return "childhoodFriend";
  if (has("best friend")) return "bestFriend";
  if (has("friend")) return "friend";
  if (has("caretaker", "groundskeeper")) return "friend";
  // 4. education / mentorship
  if (has("mentor")) return "mentor";
  if (has("advisor", "adviser")) return "advisor";
  if (has("professor", "teacher", "principle", "principal", "priciple")) return "teacher";
  if (has("roommate", "room mate")) return "roommate";
  if (has("partner")) return "partner";
  // 5. kinship — specific first
  if (has("half brother", "half-brother")) return "halfBrother";
  if (has("half sister", "half-sister")) return "halfSister";
  if (has("step son", "stepson")) return "stepSon";
  if (has("step father", "stepfather")) return "stepFather";
  if (has("step mother", "stepmother")) return "stepMother";
  if (has("foster brother")) return "fosterBrother";
  if (has("foster")) return "fosterSibling";
  if (has("grandmother", "grandma")) return "grandmother";
  if (has("grandfather", "granddaddy", "grandpa")) return "grandfather";
  if (has("mother")) return "mother";
  if (has("father", "bio-father")) return "father";
  // siblings BEFORE daughter/son/child so "Eldest full sister" -> sister
  if (has("sister", "sisiter")) return "sister";
  if (has("brother")) return "brother";
  if (has("sibling")) return "sibling";
  if (has("daughter", "dautgher")) return "daughter";
  if (has("son")) return "son";
  if (has("aunt")) return "aunt";
  if (has("uncle")) return "uncle";
  if (has("cousin")) return "cousin";
  if (has("niece")) return "niece";
  if (has("nephew")) return "nephew";
  // generic child last (eldest/youngest with no other kin word; "middle child" only — not "Middle School")
  if (has("child") || has("eldest") || has("youngest") || has("middle child")) return "child";
  return null; // unknown -> caller keeps original in the note body
}

// Inverse predicate. An edge {S, pred, O} means "S's <pred> is O"; the inverse
// edge {O, invpred, S} describes S, so its gendered form uses S's gender.
function inverse(pred, subjGender) {
  const byG = (f, m, u) => subjGender === "female" ? f : subjGender === "male" ? m : u;
  switch (pred) {
    case "father": case "mother": case "parent": return byG("daughter", "son", "child");
    case "son": case "daughter": case "child": return byG("mother", "father", "parent");
    case "grandmother": case "grandfather": return byG("granddaughter", "grandson", "grandchild");
    case "brother": case "sister": case "sibling": return byG("sister", "brother", "sibling");
    case "halfBrother": case "halfSister": return byG("halfSister", "halfBrother", "halfSibling");
    case "aunt": case "uncle": return byG("niece", "nephew", "niblingOf");
    case "niece": case "nephew": return byG("aunt", "uncle", "auntUncleOf");
    case "spouse": return "spouse";
    case "partner": return "partner";
    case "exSpouse": return "exSpouse";
    case "cousin": return "cousin";
    case "friend": return "friend";
    case "bestFriend": return "bestFriend";
    case "childhoodFriend": return "childhoodFriend";
    case "roommate": return "roommate";
    case "colleague": return "colleague";
    case "businessPartner": return "businessPartner";
    case "businessAssociate": return "businessAssociate";
    case "employer": return "employee";
    case "employee": return "employer";
    case "founder": return "foundedBy";
    case "mentor": return "mentee";
    case "advisor": return "advisee";
    case "teacher": return "student";
    case "stepSon": return byG("stepMother", "stepFather", "stepParent");
    case "stepFather": case "stepMother": return "stepChild";
    case "fosterBrother": case "fosterSibling": return "fosterSibling";
    case "memberOf": return "member";
    case "member": return "memberOf";
    default: return "relatedTo";
  }
}
const CATEGORY = {
  father:"kin",mother:"kin",parent:"kin",son:"kin",daughter:"kin",child:"kin",
  brother:"kin",sister:"kin",sibling:"kin",halfBrother:"kin",halfSister:"kin",halfSibling:"kin",
  grandmother:"kin",grandfather:"kin",aunt:"kin",uncle:"kin",cousin:"kin",niece:"kin",nephew:"kin",
  spouse:"kin",exSpouse:"kin",partner:"kin",stepSon:"kin",stepFather:"kin",stepMother:"kin",stepChild:"kin",
  fosterBrother:"kin",fosterSibling:"kin",
  friend:"social",bestFriend:"social",childhoodFriend:"social",roommate:"social",
  colleague:"professional",businessPartner:"professional",businessAssociate:"professional",
  employer:"professional",employee:"professional",founder:"professional",foundedBy:"professional",
  mentor:"education",mentee:"education",advisor:"education",advisee:"education",teacher:"education",student:"education",
  memberOf:"org",member:"org",relatedTo:"other",
};

// headers that are relationship CATEGORIES (not orgs); links beneath -> this predicate
const CATEGORY_HEADERS = {
  "childhood friends":"childhoodFriend","friends":"friend","childhood teachers":"teacher",
  "highschool":null,"grad school":null,"college friends":"friend","colledge friends":"friend",
  "college professors/advisors":"advisor","college roommates":"roommate","organizing":"colleague",
  "former employers":null,"business associates":"businessAssociate","buissness assoicates":"businessAssociate",
  "childhood friends:":"childhoodFriend","highschool friends":"friend","high school friends":"friend",
};
// headers that are ORGANIZATIONS; links beneath -> member
const ORG_HEADERS = new Set(["al nahda","al nahda center","security dvr","sdvr","broadway auto",
  "nixie","nixie solutions","jisoor","aaac","arab american action center","uic arab center",
  "uic arab cetner","mod ai","mod valley","aaac:"]);

// ---------------------------------------------------------------- 4. parse vault
const linkRe = /\[\[([^\]]+?)\]\]/g;   // tolerant of stray brackets
const facts = [];                       // {subj, pred, obj, cat, status, src}
const orgs = new Set();
const rawNotes = {};                    // filenameBase -> original text
const unparsed = [];                    // lines we couldn't type

function addFact(subj, pred, obj, status, src) {
  subj = canon(subj); obj = canon(obj);
  if (!subj || !obj || key(subj) === key(obj)) return;
  facts.push({ subj, pred, obj, cat: CATEGORY[pred] || "other", status: status || "", src });
}

for (const file of readdirSync(SRC)) {
  if (!file.endsWith(".md")) continue;
  const subj = file.replace(/\.md$/, "");
  const text = readFileSync(join(SRC, file), "utf8");
  rawNotes[subj] = text;
  const lines = text.split(/\r?\n/);
  let context = null; // {type:'org'|'category', name, pred}

  for (const line of lines) {
    const l = line.trim();
    if (!l) { context = null; continue; }
    const links = [...l.matchAll(linkRe)].map(m => clean(m[1]));
    const beforeColon = l.includes(":") ? l.slice(0, l.indexOf(":")) : "";
    const label = beforeColon;
    const isHeader = /:\s*$/.test(l) || (l.endsWith(":") && links.length === 0);

    // status in trailing parens e.g. (severed) (estranged) (deceased)
    const pm = l.match(/\(([^)]*)\)\s*$/);
    const status = pm ? key(pm[1]) : "";

    if (links.length === 0) {
      // a bare header line -> sets context
      const hk = key(l.replace(/:$/, ""));
      if (ORG_HEADERS.has(hk) || ORG_HEADERS.has(hk + ":")) { context = { type: "org", name: clean(l.replace(/:$/, "")) }; orgs.add(canon(context.name)); }
      else if (hk in CATEGORY_HEADERS) context = { type: "category", pred: CATEGORY_HEADERS[hk] };
      else context = { type: "category", pred: null, name: clean(l.replace(/:$/, "")) }; // unknown header, keep loose
      continue;
    }

    // line has link(s)
    if (label && links.length && !isHeader) {
      // "Predicate: [[Target]]" — but could also be an org role line under org context
      const pred = normPredicate(label);
      if (context && context.type === "org") {
        // role within an org: the target is a member (role captured as status);
        // the note owner is affiliated with the org too and a colleague of the member.
        addFact(subj, "memberOf", context.name, "", "vault");
        links.forEach(t => {
          addFact(t, "memberOf", context.name, key(label), "vault");
          addFact(subj, "colleague", t, "", "vault");
        });
        continue;
      }
      let usePred = pred;
      if (!usePred && context && context.type === "category" && context.pred) usePred = context.pred; // e.g. "Middle School:" under "Childhood Teachers"
      if (usePred) links.forEach(t => addFact(subj, usePred, t, status, "vault"));
      else { unparsed.push(`${subj}: ${l}`); }
      continue;
    }

    // bare "[[Target]]" line(s) under a context
    if (links.length) {
      if (context && context.type === "org") {
        addFact(subj, "memberOf", context.name, "", "vault");
        links.forEach(t => { addFact(t, "memberOf", context.name, "", "vault"); addFact(subj, "colleague", t, "", "vault"); orgs.add(canon(context.name)); });
      } else if (context && context.type === "category" && context.pred) {
        links.forEach(t => addFact(subj, context.pred, t, status, "vault"));
      } else {
        links.forEach(t => addFact(subj, "relatedTo", t, status, "vault"));
      }
    }
  }
}
// org membership subject helper (the note's owner is a member too, when an org header appears on their page)
function subj_of(context, subj) { return subj; }

// ---------------------------------------------------------------- 5. genogram kinship facts (best-truth enrichment)
function gGender(name) { const p = gByName[key(name)]; return p ? (p.gender || "unknown") : "unknown"; }
for (const u of g.unions) {
  const a = gPerson(u.a), b = gPerson(u.b);
  if (!a || !b || !a.name || !b.name) continue;
  const pred = ["divorced", "separated"].includes(u.status) ? "exSpouse" : "spouse";
  const st = u.status === "estranged" ? "estranged" : (["divorced","separated"].includes(u.status) ? u.status : "");
  addFact(a.name, pred, b.name, st, "genogram");
  addFact(b.name, pred, a.name, st, "genogram");
}
for (const c of g.people.filter(p => p.childOf)) {
  const u = g.unions.find(x => x.id === c.childOf); if (!u) continue;
  const a = gPerson(u.a), b = gPerson(u.b);
  [a, b].forEach(par => { if (par && par.name && c.name) {
    const pred = par.gender === "female" ? "mother" : par.gender === "male" ? "father" : "parent";
    addFact(c.name, pred, par.name, "", "genogram");
  }});
}
// siblings (same union) + half-siblings (share exactly one parent)
const parentsByChild = {};
for (const c of g.people.filter(p => p.childOf)) {
  const u = g.unions.find(x => x.id === c.childOf); if (!u) continue;
  parentsByChild[c.name] = [gPerson(u.a)?.name, gPerson(u.b)?.name].filter(Boolean);
}
const kids = Object.keys(parentsByChild);
for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
  const A = kids[i], B = kids[j];
  const shared = parentsByChild[A].filter(p => parentsByChild[B].includes(p)).length;
  if (shared === 0) continue;
  const full = shared >= 2;
  const gp = full ? { m: "sister", f: "brother", u: "sibling" } : { m: "halfSister", f: "halfBrother", u: "halfSibling" };
  const gA = gGender(A), gB = gGender(B);
  addFact(A, gB === "female" ? gp.m : gB === "male" ? gp.f : gp.u, B, "", "genogram");
  addFact(B, gA === "female" ? gp.m : gA === "male" ? gp.f : gp.u, A, "", "genogram");
}

// ---------------------------------------------------------------- 6. add inverses for vault facts + dedup
const withInv = [];
for (const f of facts) {
  withInv.push(f);
  if (f.src === "genogram") continue; // genogram already emitted both directions
  const invPred = inverse(f.pred, gGender(f.subj));
  withInv.push({ subj: f.obj, pred: invPred, obj: f.subj, cat: CATEGORY[invPred] || f.cat, status: f.status, src: f.src + "-inv" });
}
const seen = new Set(), merged = [];
for (const f of withInv) {
  const k = `${key(f.subj)}|${f.pred}|${key(f.obj)}`;
  if (seen.has(k)) continue; seen.add(k); merged.push(f);
}

// ---------------------------------------------------------------- 7. node registry
const nodes = {}; // key -> {name, type, gender, deceased, sources:Set}
function ensure(name, type) {
  const cn = canon(name); const k = key(cn); if (!k) return null;   // key by CANONICAL so aliases collapse to one node
  if (!nodes[k]) nodes[k] = { name: cn, type: type || "person", gender: gGender(cn), deceased: !!(gByName[k]?.deceased), sources: new Set() };
  if (type === "organization") nodes[k].type = "organization";
  return nodes[k];
}
g.people.forEach(p => { if (p.name) { const n = ensure(p.name, "person"); n.sources.add("genogram"); } });
orgs.forEach(o => { const n = ensure(o, "organization"); n.sources.add("vault"); });
Object.keys(rawNotes).forEach(nm => { const n = ensure(nm, "person"); if (n) n.sources.add("vault"); });
merged.forEach(f => { ensure(f.subj); ensure(f.obj); });

// mark org nodes (targets of memberOf)
merged.forEach(f => { if (f.pred === "memberOf") ensure(f.obj, "organization"); });

// group each node's outgoing edges
const outEdges = {};
merged.forEach(f => { (outEdges[key(f.subj)] ||= []).push(f); });

// ---------------------------------------------------------------- 8. emit notes
if (!APPLY) { rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true }); }
else { for (const file of readdirSync(VAULT)) if (file.endsWith(".md")) rmSync(join(VAULT, file)); }

const CAT_ORDER = ["kin", "social", "professional", "education", "org", "other"];
function emitNode(n) {
  const edges = outEdges[key(n.name)] || [];
  // frontmatter
  const fm = ["---", `type: ${n.type}`, `name: "${n.name.replace(/"/g,'\\"')}"`];
  if (n.type === "person") { if (n.gender && n.gender !== "unknown") fm.push(`gender: ${n.gender}`); if (n.deceased) fm.push("deceased: true"); }
  fm.push(`sources: [${[...n.sources].join(", ") || "vault"}]`);
  fm.push("---");
  // body: fields grouped by category
  const body = [`# ${n.name}`, ""];
  const byCat = {};
  edges.forEach(e => { (byCat[e.cat] ||= []).push(e); });
  for (const cat of CAT_ORDER) {
    const es = byCat[cat]; if (!es) continue;
    body.push(`## ${cat[0].toUpperCase() + cat.slice(1)}`);
    // stable order by predicate then name
    es.sort((a, b) => a.pred.localeCompare(b.pred) || a.obj.localeCompare(b.obj));
    es.forEach(e => body.push(`${e.pred}:: [[${e.obj}]]${e.status ? `  <!-- ${e.status} -->` : ""}`));
    body.push("");
  }
  // preserve original note text if this was a vault note
  const orig = rawNotes[n.name] || Object.entries(rawNotes).find(([k]) => key(k) === key(n.name))?.[1]
            || Object.entries(rawNotes).find(([k]) => canon(k) === n.name)?.[1];
  if (orig && orig.trim()) { body.push("---", "> [!note]- Original note (pre-reformat)", ...orig.trim().split(/\r?\n/).map(x => "> " + x), ""); }
  writeFileSync(join(OUT, titleCaseFile(n.name) + ".md"), fm.join("\n") + "\n\n" + body.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n");
}
Object.values(nodes).forEach(emitNode);

// ---------------------------------------------------------------- 9. reconciliation report
const onlyGeno = g.people.filter(p => p.name && !Object.keys(rawNotes).some(nm => canon(nm) === p.name)).map(p => p.name);
const onlyVault = Object.keys(rawNotes).filter(nm => !gByName[key(canon(nm))]).map(canon);
const aliasApplied = Object.entries(ALIAS).map(([v, c]) => `- \`${v}\` → **${c}**${FLAGGED.has(v) ? "  ⚠️ VERIFY" : ""}`);
const personCount = Object.values(nodes).filter(n => n.type === "person").length;
const orgList = Object.values(nodes).filter(n => n.type === "organization").map(n => n.name).sort();

const report = [
  "---", "type: report", "---",
  "# Reconciliation report", "",
  `_Generated by \`parse-vault.mjs\`. Vault backed up to \`Directory.backup-2026-07-09\`._`, "",
  `- **${personCount}** people · **${orgList.length}** organizations · **${merged.length}** typed relationships (both directions).`,
  `- Sources merged: your ${Object.keys(rawNotes).length} vault notes + ${g.people.length} genogram people (+ their marriages & parent-child links).`, "",
  "## ⚠️ Name merges to verify",
  "I treated these vault spellings as the same person as a genogram entry. Check the flagged ones:", "",
  ...aliasApplied, "",
  "## Organizations discovered", "", ...orgList.map(o => `- [[${o}]]`), "",
  "## People only in the genogram (no vault note)", "", ...onlyGeno.map(n => `- [[${n}]]`), "",
  "## People only in your vault (not yet in the genogram)", "", ...onlyVault.map(n => `- [[${n}]]`), "",
  "## Lines I couldn't type automatically", "",
  "These were kept verbatim inside each note's *Original note* callout; review if you want them structured:", "",
  ...(unparsed.length ? unparsed.map(u => `- ${u}`) : ["- (none)"]), "",
].join("\n");
writeFileSync(join(OUT, "_Reconciliation.md"), report + "\n");

// ---------------------------------------------------------------- 10. dashboard note (Dataview)
const dash = `---
type: dashboard
---
# Network dashboard

> Requires the **Dataview** plugin. Live queries over your reformatted notes.

## People (${personCount})
\`\`\`dataview
TABLE gender AS "Gender", sources AS "Source"
FROM ""
WHERE type = "person"
SORT file.name ASC
\`\`\`

## Organizations & their members
\`\`\`dataview
LIST member
FROM ""
WHERE type = "organization"
\`\`\`

## Everyone's business & professional ties
\`\`\`dataview
TABLE businessPartner, businessAssociate, employer, colleague
FROM ""
WHERE businessPartner OR businessAssociate OR employer OR colleague
\`\`\`

## Friendships
\`\`\`dataview
TABLE friend, bestFriend, childhoodFriend
FROM ""
WHERE friend OR bestFriend OR childhoodFriend
\`\`\`

## People with no relationships mapped yet (orphans)
\`\`\`dataview
LIST
FROM ""
WHERE type = "person" AND !friend AND !father AND !mother AND !spouse AND !partner AND !member AND !memberOf AND !colleague AND !sibling AND !child
\`\`\`
`;
writeFileSync(join(OUT, "_Network Dashboard.md"), dash);

console.log(`Wrote ${Object.keys(nodes).length} nodes (${personCount} people, ${orgList.length} orgs) + report + dashboard to ${APPLY ? "Directory/" : "_vault-out/"}`);
console.log(`Relationships: ${merged.length}. Unparsed lines: ${unparsed.length}.`);
console.log(`Orgs: ${orgList.join(", ")}`);
