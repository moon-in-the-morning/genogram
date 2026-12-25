# Genogram + Family Book

A small, **local, zero-dependency** app for mapping a family: a drag-to-build
**genogram** (the diagram) and a **Family Book** (per-person cards). Everything
runs on your machine from a single Node file — no install, no internet, no
accounts. Your data stays in local JSON files that are **not** part of this repo.

## The three views

| Route | File | What it is |
|---|---|---|
| `/` | `Family Book.html` | Per-person cards: names, nicknames, dates, contact info; relationships derived from the genogram. |
| `/genogram` | `Genogram.html` | The diagram — drag people, connect couples, add parents/children, set symbols. |
| `/inbox` | `Inbox.html` | A contacts view over imported address-book data. |

All three read and write the same source of truth via a tiny HTTP API in
`server.mjs`. A child descends from a **union** (a couple), so remarriages and
step-relationships model correctly.

## Run it

```bash
npm start        # or: node server.mjs
# then open http://localhost:4321
```

The server creates empty data files on first run, so it works immediately.
To start from the fictional sample instead:

```bash
cp data.example/genogram.json genogram.json
```

## Data & privacy

This repo contains **only the application** — no personal data. The live data
files are git-ignored and never leave your machine:

- `genogram.json` — the family tree (people, couples, dates, contact info)
- `family.json`, `contacts-inbox.json` — address-book data
- `Directory/`, `_vault-out/` — personal notes and exports

See `.gitignore`. A fictional starter tree lives in `data.example/`.

## Importing your data

One entrypoint ingests **Apple Contacts (vCard)**, **Google Contacts (CSV)**,
**generic spreadsheets (CSV)**, and **genealogy files (GEDCOM)** — it sniffs the
format automatically:

```bash
node import/index.mjs ~/Downloads/contacts.vcf     # Apple Contacts export
node import/index.mjs ~/Downloads/google.csv       # Google Contacts export
node import/index.mjs ~/Downloads/family.ged       # GEDCOM (Ancestry, etc.)
node import/index.mjs ~/Downloads/sheet.csv        # any contact spreadsheet
```

By default it writes a **non-destructive preview** to `import-staging.json` and
changes nothing. Add `--apply` to merge into `genogram.json` (a timestamped
backup is written first):

```bash
node import/index.mjs ~/Downloads/family.ged --apply
```

It's **iterative and safe**: people are matched by email → phone → name, so
re-importing an updated export **updates the same people instead of
duplicating** them, and merges (multiple phones/emails, filled-in blanks)
without clobbering what you've edited. GEDCOM also brings real structure
(couples + parent/child); contact files bring people, fields, and spouse links.

Extra flags: `--map field=Header` (map odd spreadsheet columns, e.g.
`--map name="Full Name" --map phone=Mobile`), `--genogram <path>` /
`--out <path>` (target a scratch tree), `--source <name>` (label the provenance).

**Spreadsheets:** export to CSV first (File → Save As → CSV) — this keeps the
app dependency-free. Sample inputs for every format live in `import/examples/`.

### How it's built (extensible)

Each format is a small **adapter** in `import/adapters/` that emits one shared
"normalized record" (`import/normalize.mjs`); `import/reconcile.mjs` merges those
into the tree. **Adding a new source = writing one adapter** — nothing else
changes.

```
import/
├── index.mjs          # detect format → dispatch → reconcile → stage/apply
├── normalize.mjs      # the shared record shape + field cleaners
├── reconcile.mjs      # match, merge, provenance, dedupe, build structure
├── adapters/
│   ├── vcard.mjs      # Apple / generic vCard (.vcf)
│   ├── csv.mjs        # Google Contacts + generic CSV
│   └── gedcom.mjs     # genealogy (.ged) — individuals + families
└── examples/          # fictional sample inputs for each format
```

> `parse-vcf.mjs` / `parse-vault.mjs` in the repo root are the author's older,
> personal migration scripts, kept for reference. The `import/` pipeline above
> supersedes them.

## Layout

```
.
├── server.mjs             # the local server + JSON API
├── Family Book.html       # /        cards
├── Genogram.html          # /genogram diagram
├── Inbox.html             # /inbox    contacts
├── import/                # the import pipeline (vCard / CSV / GEDCOM → tree)
├── parse-vcf.mjs          # older personal migration scripts (superseded)
├── parse-vault.mjs
├── data.example/          # fictional sample data (safe to share)
└── .gitignore             # keeps your real data out of git
```

## License

MIT

## Influences and the projected goal

In its basic format, this app follows the clinical genogram tradition: McGoldrick
and Gerson's genogram handbook supplies the notation and the person-centered card
logic, and Bowen's family systems theory supplies the premise underneath it, that
a person is best understood inside the structure of their relationships.

The projected goal grows past kinship, under two further influences:

**Hadith verification (isnad and rijal criticism).** In the hadith sciences, a
report is only as reliable as its chain of transmitters, and every link in that
chain carries a grade: strong, weak, dependent on the circumstances of the people
it joins. This project borrows that discipline for relationships in general. A
connection between two people is never just present or absent; it has a nature,
a strength, and conditions, and chains of connections can themselves be read and
evaluated the way a chain of transmission is.

**Social networking applications.** Contact and social apps treat each person as
a hub of many simultaneous relationship types rather than one. From them the
project takes the idea of spheres: the same two people may be linked familially,
socially, professionally, and monetarily at once, and each of those ties deserves
its own record rather than a single collapsed line.

Together these point at the destination: a tag architecture in which every edge
records its sphere (familial, social, professional, monetary), its magnitude
(strong, weak, or dependent on a stated variable), and its conditions, over the
kinship trunk the genogram already models. Because every tie is typed and graded,
the whole graph can be exported as reports or network databases for analysis.
The kinship genogram stays the trunk; the tag layer generalizes the couple-and-child
structure into a full, weighted map of a person's worlds.
