// import/index.mjs — one entrypoint for every source.
//
//   node import/index.mjs <file> [--apply] [--map field=Header ...] [--source name]
//
// It sniffs the format (vCard / CSV / GEDCOM), parses it through that adapter,
// reconciles the results against your genogram, and by default writes a
// non-destructive preview to import-staging.json (nothing in the tree changes).
// Pass --apply to merge into db.json (no backup — db.json is your file; keep
// your own copy). Re-importing an updated export updates the same people, never dupes.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { reconcile } from "./reconcile.mjs";
import { layoutGenogram } from "../layout.mjs";
import * as vcard from "./adapters/vcard.mjs";
import * as csv from "./adapters/csv.mjs";
import * as gedcom from "./adapters/gedcom.mjs";

const ADAPTERS = [vcard, gedcom, csv];   // csv is the generic fallback — check it LAST
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = { file: null, apply: false, source: null, map: {}, genogram: null, out: null, layout: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") args.apply = true;
    else if (a === "--layout") args.layout = true;
    else if (a === "--source") args.source = argv[++i];
    else if (a === "--genogram") args.genogram = argv[++i];
    else if (a === "--out") args.out = argv[++i];
    else if (a === "--map") { const [f, ...h] = (argv[++i] || "").split("="); if (f && h.length) args.map[f] = h.join("="); }
    else if (!a.startsWith("--") && !args.file) args.file = a;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.error("usage: node import/index.mjs <file.vcf|.csv|.ged> [--apply] [--map field=Header ...] [--source name]");
    process.exit(1);
  }
  if (!existsSync(args.file)) { console.error(`file not found: ${args.file}`); process.exit(1); }

  const GENO = args.genogram || join(ROOT, "db.json");
  const STAGING = args.out || join(ROOT, "import-staging.json");
  const content = readFileSync(args.file, "utf8").replace(/^﻿/, "");   // strip UTF-8 BOM
  const adapter = ADAPTERS.find(a => a.detect(args.file, content));
  if (!adapter) { console.error("couldn't recognize this file as vCard, CSV, or GEDCOM."); process.exit(1); }

  const batch = adapter.parse(content, { source: args.source || adapter.id, map: args.map });
  console.log(`Adapter: ${adapter.id}${batch.meta?.flavor ? ` (${batch.meta.flavor})` : ""}`);
  console.log(`Parsed: ${batch.records.length} people, ${(batch.families || []).length} families from ${args.file}`);

  // load the existing tree (or start empty — works on a fresh clone)
  const genogram = existsSync(GENO) ? JSON.parse(readFileSync(GENO, "utf8")) : { people: [], unions: [] };
  const before = { people: (genogram.people || []).length, unions: (genogram.unions || []).length };
  // GEDCOM carries authoritative per-person IDs — never merge its people by name.
  const { people, unions, report } = reconcile(genogram, batch, { source: args.source, trustIds: adapter.id === "gedcom" });

  console.log("\nReconcile:");
  console.log(`  + ${report.added} new people, ~${report.updated} updated, = ${report.unchanged} unchanged`);
  console.log(`  ${report.unions} unions created, ${report.childLinks} child links, ${report.spouseLinks} spouse links`);
  if (report.conflicts.length) console.log(`  ⚠ ${report.conflicts.length} conflicts flagged`);
  console.log(`  totals: ${people.length} people (was ${before.people}), ${unions.length} unions (was ${before.unions})`);

  // A brand-new dataset (or an explicit --layout) gets a real generational tidy
  // layout so it opens legible instead of piled in a row. An incremental import
  // into a tree you've already arranged by hand is left in place unless asked.
  if (args.layout || before.people === 0) {
    layoutGenogram(people, unions);
    console.log(`  ↳ auto-arranged ${people.length} people into a tidy tree`);
  }

  const result = { generatedAt: new Date().toISOString(), source: batch.source, file: args.file, report, people, unions };
  writeFileSync(STAGING, JSON.stringify(result, null, 2) + "\n");
  console.log(`\nPreview written to ${STAGING}`);

  if (args.apply) {
    // write back the WHOLE db (preserving contacts + everything else), bump version.
    // No backup — db.json is your file; keep your own copy if you want one.
    const merged = { ...genogram, people, unions, version: (genogram.version || 0) + 1 };
    writeFileSync(GENO, JSON.stringify(merged, null, 2) + "\n");
    console.log(`✓ Applied to ${GENO} (v${merged.version}). Reload the app to see the imported people.`);
  } else {
    console.log("Nothing changed. Re-run with --apply to merge it into db.json.");
  }
}

main();
