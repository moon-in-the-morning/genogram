// layout.mjs — turn a genogram ({people, unions}) into a legible tidy tree.
//
// Shared by BOTH the importer (Node) and the Genogram editor (browser, served
// as an ES module), so a freshly imported dataset opens structured instead of
// piled into one row. Pure functions — no Node- or browser-specific APIs.
//
// The model: a child descends from a UNION (a couple), not one parent. So we
//   1. rank people into generations (a child sits one row below BOTH parents,
//      and spouses share a row),
//   2. split the tree into connected families (+ lone singletons),
//   3. order + centre each family so children hang under their couple, then
//   4. pack the families (and a compact grid of singletons) onto shelves.
//
// It mutates each person's x/y in place and returns the people array.

export function layoutGenogram(people, unions, opts = {}) {
  const COL  = opts.col  ?? 160;   // min horizontal gap between neighbours in a row
  const ROW  = opts.row  ?? 200;   // vertical gap between generations
  const GAPX = opts.gapX ?? 200;   // gap between separate families on a shelf
  const GAPY = opts.gapY ?? 160;   // gap between shelves
  const MAXWIDTH = opts.maxWidth ?? 4200;   // wrap families to a new shelf past this

  if (!people || !people.length) return people;

  const byId = new Map(people.map(p => [p.id, p]));
  const uById = new Map();
  const partnersOf = new Map(people.map(p => [p.id, []]));   // personId -> [union]
  const childrenOf = new Map();                               // unionId  -> [person]
  for (const u of unions || []) {
    if (!byId.has(u.a) || !byId.has(u.b)) continue;           // skip dangling unions
    uById.set(u.id, u);
    partnersOf.get(u.a).push(u);
    partnersOf.get(u.b).push(u);
    childrenOf.set(u.id, []);
  }
  for (const p of people) if (p.childOf && childrenOf.has(p.childOf)) childrenOf.get(p.childOf).push(p);
  const spouseId = (u, id) => (u.a === id ? u.b : u.a);

  // ---- 1. generations: cycle-safe longest ancestor chain, then level spouses ----
  // Real family data can be dirty (a GEDCOM may make someone their own ancestor).
  // A plain "push children down" loop would ride such a cycle forever, so we take
  // the longest chain of PARENTS above each person with an on-stack guard that
  // simply ignores any back-edge — bad data can no longer blow the layout up.
  const parentIds = p => { const u = p && p.childOf && uById.get(p.childOf); return u ? [u.a, u.b] : []; };
  const gen = new Map();
  const onStack = new Set();
  const depth = id => {
    if (gen.has(id)) return gen.get(id);
    if (onStack.has(id)) return 0;                            // cycle / self-parent: break it
    onStack.add(id);
    let d = 0;
    for (const par of parentIds(byId.get(id))) if (byId.has(par) && par !== id) d = Math.max(d, depth(par) + 1);
    onStack.delete(id);
    gen.set(id, d);
    return d;
  };
  for (const p of people) depth(p.id);
  for (let it = 0; it < 40; it++) {                           // spouses to the same row; children stay below
    let changed = false;
    for (const u of uById.values()) {
      const g = Math.max(gen.get(u.a), gen.get(u.b));
      if (gen.get(u.a) !== g) { gen.set(u.a, g); changed = true; }
      if (gen.get(u.b) !== g) { gen.set(u.b, g); changed = true; }
    }
    for (const p of people) {
      const u = p.childOf && uById.get(p.childOf); if (!u) continue;
      const g = Math.max(gen.get(u.a), gen.get(u.b)) + 1;
      if (gen.get(p.id) < g) { gen.set(p.id, g); changed = true; }
    }
    if (!changed) break;
  }

  // ---- 2. connected families (edges: couple links + child<->parent links) ----
  const adj = new Map(people.map(p => [p.id, new Set()]));
  const link = (x, y) => { adj.get(x).add(y); adj.get(y).add(x); };
  for (const u of uById.values()) link(u.a, u.b);
  for (const p of people) { const u = p.childOf && uById.get(p.childOf); if (u) { link(p.id, u.a); link(p.id, u.b); } }
  const comp = new Map(); let nc = 0;
  for (const p of people) {
    if (comp.has(p.id)) continue;
    const stack = [p.id]; comp.set(p.id, nc);
    while (stack.length) { const id = stack.pop(); for (const nb of adj.get(id)) if (!comp.has(nb)) { comp.set(nb, nc); stack.push(nb); } }
    nc++;
  }
  const comps = Array.from({ length: nc }, () => []);
  for (const p of people) comps[comp.get(p.id)].push(p);

  // ---- 3. lay out one family: DFS order, then centre children under couples ----
  const byBirth = arr => arr.slice().sort((a, b) =>
    String(a.birth || "9999").localeCompare(String(b.birth || "9999")) ||
    String(a.name || "").localeCompare(String(b.name || "")));

  // Single post-order pass (Reingold–Tilford style): the bottom row of leaves is
  // laid out left→right on a moving cursor, and every parent is then centred over
  // its children. A couple straddles that centre (one partner each side). Because
  // only leaves consume horizontal space, the family stays as narrow as possible —
  // no iterative drift. Vertical row = the person's generation.
  function layoutFamily(members) {
    const inComp = new Set(members.map(m => m.id));
    const minG = Math.min(...members.map(m => gen.get(m.id)));
    const x = new Map();
    const donePerson = new Set();
    const doneUnion = new Set();
    let cursor = 0;

    const place = p => {
      if (donePerson.has(p.id)) return;
      donePerson.add(p.id);
      const kidXs = [], spouses = [];
      for (const u of partnersOf.get(p.id)) {                 // each union this person heads
        if (doneUnion.has(u.id)) continue;
        doneUnion.add(u.id);
        const sp = byId.get(spouseId(u, p.id));
        if (sp && inComp.has(sp.id)) spouses.push(sp);
        for (const k of byBirth((childrenOf.get(u.id) || []).filter(k => inComp.has(k.id)))) { place(k); kidXs.push(x.get(k.id)); }
      }
      if (kidXs.length) {                                     // parent centres over the span of its children
        const c = (Math.min(...kidXs) + Math.max(...kidXs)) / 2;
        x.set(p.id, spouses.length ? c - COL / 2 : c);
        spouses.forEach((sp, i) => { if (!donePerson.has(sp.id)) { donePerson.add(sp.id); x.set(sp.id, c + COL / 2 + i * COL); } });
      } else {                                                // a leaf couple / lone person consumes slots
        x.set(p.id, cursor); cursor += COL;
        spouses.forEach(sp => { if (!donePerson.has(sp.id)) { donePerson.add(sp.id); x.set(sp.id, cursor); cursor += COL; } });
      }
    };

    for (const r of byBirth(members.filter(p => !(p.childOf && uById.get(p.childOf))))) place(r);
    for (const p of members) if (!donePerson.has(p.id)) { x.set(p.id, cursor); cursor += COL; }   // stragglers (data cycles)

    const local = members.map(p => ({ p, gx: x.get(p.id), gy: (gen.get(p.id) - minG) * ROW }));
    const minX = Math.min(...local.map(l => l.gx));
    local.forEach(l => l.gx -= minX);                         // normalise the family to x = 0
    return { local, w: Math.max(...local.map(l => l.gx)), h: Math.max(...local.map(l => l.gy)), n: members.length };
  }

  // ---- 4. pack families onto shelves; gather all singletons into one tidy grid ----
  const boxes = comps.map(layoutFamily);
  const families = boxes.filter(b => b.n > 1);
  const singles  = boxes.filter(b => b.n === 1).flatMap(b => b.local);
  if (singles.length) {
    const cols = Math.ceil(Math.sqrt(singles.length));
    singles.forEach((l, i) => { l.gx = (i % cols) * COL; l.gy = Math.floor(i / cols) * ROW; });
    families.push({ local: singles, n: singles.length,
      w: (Math.min(cols, singles.length) - 1) * COL, h: (Math.ceil(singles.length / cols) - 1) * ROW });
  }
  families.sort((a, b) => b.n - a.n || b.w - a.w);            // biggest families first

  let shelfX = 0, shelfY = 0, shelfH = 0;
  for (const box of families) {
    if (shelfX > 0 && shelfX + box.w > MAXWIDTH) { shelfX = 0; shelfY += shelfH + GAPY; shelfH = 0; }
    for (const l of box.local) { l.p.x = Math.round(shelfX + l.gx); l.p.y = Math.round(shelfY + l.gy); }
    shelfX += box.w + GAPX;
    shelfH = Math.max(shelfH, box.h);
  }
  return people;
}
