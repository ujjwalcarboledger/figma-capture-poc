// Chunk 3: scene + product config -> figma-ready object (tokens, names, options sheets).
// Works in Node (CLI at the bottom) and in the Chrome extension (global mapScene).
// Long lists: keep the first few rows plus one row per distinct status, stacked tight (rows are examples, not data).
// pinned table cells go back to their place in the row, instead of where the screen pins them
// (a cell that does not touch its neighbour is displaced; the longest run of touching cells is the reference)
function unpinColumns(scene) {
  let rows = 0;
  const shift = (n, dx) => { if (n.box) n.box.x = Math.round((n.box.x + dx) * 100) / 100; (n.children || []).forEach((c) => shift(c, dx)); };
  (function walk(n) {
    if (n.type !== "element") return;
    if (n.tag === "tr") {
      const cells = (n.children || []).filter((c) => c.type === "element" && (c.tag === "td" || c.tag === "th"));
      const touches = (i) => Math.abs(cells[i + 1].box.x - (cells[i].box.x + cells[i].box.w)) <= 1;
      let best = [0, 0], start = 0;
      for (let i = 0; i < cells.length; i++) {
        if (i === cells.length - 1 || !touches(i)) { if (i - start > best[1] - best[0]) best = [start, i]; start = i + 1; }
      }
      if (cells.length > 1 && !(best[0] === 0 && best[1] === cells.length - 1)) {
        let x = cells[best[0]].box.x;
        for (let i = best[0] - 1; i >= 0; i--) { x -= cells[i].box.w; shift(cells[i], x - cells[i].box.x); }
        x = cells[best[1]].box.x + cells[best[1]].box.w;
        for (let i = best[1] + 1; i < cells.length; i++) { shift(cells[i], x - cells[i].box.x); x += cells[i].box.w; }
        cells.forEach((c) => { if (c.style && c.style.position === "sticky") c.style.position = "static"; });
        rows++;
      }
    }
    (n.children || []).forEach(walk);
  })(scene.root);
  return rows ? [`pinned columns moved to their natural place in ${rows} rows`] : [];
}

function sampleRows(scene, max) {
  const notes = [];
  const textOf = (n) => (n.type === "text" ? n.text : (n.children || []).map(textOf).join(" ")).replace(/\s+/g, " ").trim();
  const shift = (n, dy) => { if (n.box) n.box.y = Math.round((n.box.y + dy) * 100) / 100; (n.children || []).forEach((c) => shift(c, dy)); };
  const walk = (n, anc) => {
    const rows = (n.children || []).filter((c) => c.type === "element" && c.tag === "tr");
    if (rows.length > max + 3) {
      const table = [...anc, n].reverse().find((a) => a.tag === "table");
      let col = -1;
      const head = table && (function find(x) { return x.tag === "thead" ? x : (x.children || []).map((c) => c.type === "element" && find(c)).find(Boolean); })(table);
      if (head) { const ths = []; (function g(x) { if (x.tag === "th") ths.push(x); (x.children || []).forEach((c) => c.type === "element" && g(c)); })(head); col = ths.findIndex((t) => /^status$/i.test(textOf(t))); }
      const statusOf = (row) => { const tds = row.children.filter((c) => c.type === "element"); return col >= 0 && tds[col] ? textOf(tds[col]).toLowerCase() : ""; };
      const seen = new Set(rows.slice(0, max).map(statusOf));
      const keep = new Set(rows.slice(0, max));
      for (const row of rows.slice(max)) { const s = statusOf(row); if (!seen.has(s)) { seen.add(s); keep.add(row); } }
      const kept = rows.filter((x) => keep.has(x));
      const removed = rows.filter((x) => !keep.has(x)).reduce((a, x) => a + x.box.h, 0);
      let y = rows[0].box.y;
      for (const row of kept) { shift(row, y - row.box.y); y += row.box.h; }
      const gone = scene.__removed || (scene.__removed = new Set());
      rows.filter((x) => !keep.has(x)).forEach((x) => (function ids(z) { gone.add(z.id); (z.children || []).forEach(ids); })(x));
      n.children = n.children.filter((c) => !rows.includes(c) || keep.has(c));
      // close the gap: shrink ancestors up to the scroller (whose scroll height drops) and pull following siblings up
      const chain = [...anc, n];
      for (let i = chain.length - 1; i >= 0; i--) {
        const a = chain[i];
        if (a.scroll) { a.scroll.h = Math.max(a.scroll.h - removed, a.scroll.clientH); break; }
        a.box.h -= removed;
        const p = chain[i - 1];
        if (p) { const at = p.children.indexOf(a); p.children.slice(at + 1).forEach((s) => shift(s, -removed)); }
      }
      notes.push(`list sampled: kept ${kept.length} of ${rows.length} rows (statuses: ${[...seen].filter(Boolean).join(", ") || "n/a"})`);
    }
    (n.children || []).forEach((c) => c.type === "element" && walk(c, [...anc, n]));
  };
  walk(scene.root, []);
  return notes;
}

// content we cannot reproduce (PDF canvases, iframes): never expanded, it would only add blank space
// side navigation / app chrome keeps its on-screen size
const isAppChrome = (n) => ["nav", "aside"].includes(n.tag) || (n.attrs && n.attrs.role === "navigation");
const holdsMedia = (n) => ["canvas", "iframe", "embed", "object"].includes(n.tag) || (n.children || []).some((c) => c.type === "element" && holdsMedia(c));
function mapScene(scene, cfg, opts = {}) {
const wantV = opts.vertical !== false, wantH = !!opts.horizontal;
const logs = [];
const expandedAreas = [];
if (opts.pinned === false) unpinColumns(scene).forEach((l) => logs.push(l));
if (opts.sample !== false) sampleRows(scene, cfg.maxRows === undefined ? 8 : cfg.maxRows).forEach((n) => logs.push(n));

const report = { dropped: {}, unmappedColors: {}, unmappedTextStyles: {}, unknownHashes: {}, warnings: [] };
const bump = (o, k) => (o[k] = (o[k] || 0) + 1);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const px = (v) => parseFloat(v) || 0;
const r2 = (n) => Math.round(n * 100) / 100;

// ---- index the scene tree
const parentOf = new Map();
(function index(n, p) {
  if (n.type === "element" && p) parentOf.set(n.id, p.id);
  (n.children || []).forEach((c) => index(c, n));
})(scene.root, null);
const droppedIds = new Set();
const keptById = new Map();
const unclipped = [];

// ---- helpers
const parseColor = (s) => {
  const m = /rgba?\(([^)]+)\)/.exec(s || "");
  if (!m) return null;
  const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  const a = p.length > 3 ? p[3] : 1;
  if (a === 0) return null;
  return { hex: "#" + p.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join(""), a };
};
const token = (kind, hex) => {
  const t = cfg.colors[kind] && cfg.colors[kind][hex];
  if (!t) bump(report.unmappedColors, `${hex} (${kind})`);
  return t || null;
};
const CLASS_RE = /^_([A-Za-z0-9]+)_([a-z0-9]{5})_\d+$/;
const identify = (n) => {
  const parsed = (n.attrs.class || "").split(/\s+/).filter(Boolean).map((c) => { const m = CLASS_RE.exec(c); return m ? { stem: m[1], hash: m[2] } : null; }).filter(Boolean);
  const first = parsed[0];
  let component, inferred = false;
  if (first) {
    if (cfg.hashes[first.hash]) component = cfg.hashes[first.hash];
    else if (cfg.inferredHashes && cfg.inferredHashes[first.hash]) { component = cfg.inferredHashes[first.hash]; inferred = true; }
    else bump(report.unknownHashes, `${first.hash} (${first.stem})`);
  }
  return { component, inferred, role: first && first.stem, stems: parsed.map((p) => p.stem) };
};
const TAG_NAMES = { button: "Button", input: "Input", label: "Label", a: "Link", canvas: "Canvas", img: "Image", p: "Paragraph", li: "ListItem", ul: "List", select: "Select", textarea: "Textarea" };
const nameFor = (n, id) => {
  if (n.tag === "svg") {
    const ic = (n.attrs.class || "").split(/\s+/).find((c) => c.startsWith("lucide-"));
    return ic ? `Icon/${ic.slice(7)}` : "Icon";
  }
  if (id.role) return id.component ? `${id.component}/${id.role === "root" ? "Root" : cap(id.role)}` : cap(id.role);
  return TAG_NAMES[n.tag] || "Frame";
};
const textStyleFor = (size, weight) => {
  const m = cfg.textStyles.find((t) => Math.abs(t.size - size) < 0.01 && t.weight === weight);
  return m ? m.name : null;
};

const sides = ["Top", "Right", "Bottom", "Left"];
const strokeOf = (st) => {
  const w = [], cols = [];
  for (const s of sides) {
    const on = st[`border${s}Style`] && st[`border${s}Style`] !== "none" && px(st[`border${s}Width`]) > 0;
    w.push(on ? px(st[`border${s}Width`]) : 0);
    if (on) cols.push(parseColor(st[`border${s}Color`]));
  }
  if (!cols.length || !cols[0]) return null;
  const hex = cols[0].hex;
  return { weights: w, hex, token: token("stroke", hex), mixed: cols.some((c) => !c || c.hex !== hex) || undefined };
};
const radiusOf = (st) => {
  const v = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map((c) => st[`border${c}Radius`] || "0px");
  if (v.every((x) => x === "0px")) return null;
  const val = v.map((x) => (x.endsWith("%") ? x : px(x)));
  return val.every((x) => x === val[0]) ? val[0] : val;
};
const shadowsOf = (bs) => {
  const out = [];
  const re = /(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px\s+(-?[\d.]+)px(\s+inset)?/g;
  let m;
  while ((m = re.exec(bs || ""))) {
    const c = parseColor(m[1]);
    if (c) out.push({ x: +m[2], y: +m[3], blur: +m[4], spread: +m[5], hex: c.hex, alpha: c.a, inset: !!m[6] || undefined });
  }
  return out.length ? out : null;
};
const layoutOf = (st) => {
  const d = st.display || "";
  if (!/flex|grid/.test(d)) return null;
  const gaps = (st.gap || "0px").split(" ").map(px);
  const pad = [st.paddingTop, st.paddingRight, st.paddingBottom, st.paddingLeft].map(px);
  const col = st.flexDirection && st.flexDirection.startsWith("column");
  return {
    mode: d.includes("grid") ? "grid" : col ? "column" : "row",
    gap: d.includes("grid") ? gaps : col ? gaps[0] : gaps[gaps.length > 1 ? 1 : 0],
    padding: pad.some(Boolean) ? pad : undefined,
    justify: st.justifyContent, align: st.alignItems, wrap: st.flexWrap && st.flexWrap !== "nowrap" ? true : undefined,
  };
};

// ---- controls: merge date helper inputs, then index by scene id
const controlIds = new Set();
let controls = [];
for (const c of scene.controls) {
  const prev = controls[controls.length - 1];
  if (c.kind === "text" && c.inputType === "date" && !c.label && prev && prev.kind === "text") {
    prev.datePicker = true;
    prev.isoValue = c.value || undefined;
    continue;
  }
  controls.push({ ...c });
}
controls.forEach((c) => controlIds.add(c.nodeId));

// ---- build: scene tree -> mapped tree in page space
const INTERACTIVE = new Set(["button", "input", "select", "textarea", "a", "canvas", "img", "svg"]);
const markDropped = (n) => { if (n.type === "element") { droppedIds.add(n.id); (n.children || []).forEach(markDropped); } };

function buildText(n, off, ctx) {
  const c = parseColor(n.style.color);
  if (!c) { bump(report.dropped, "transparent-text"); return []; }
  const size = px(n.style.fontSize), weight = parseInt(n.style.fontWeight, 10) || 400;
  const ts = textStyleFor(size, weight);
  if (!ts) bump(report.unmappedTextStyles, `${size}px/${weight}`);
  const t = {
    kind: "text", name: n.text.slice(0, 40), text: n.text,
    abs: { x: n.box.x + off.x, y: n.box.y + off.y, w: n.box.w, h: n.box.h },
    textStyle: ts,
    font: { family: (n.style.fontFamily || "").split(",")[0].replace(/"/g, ""), size, weight, lineHeight: n.style.lineHeight, letterSpacing: n.style.letterSpacing, align: n.style.textAlign, transform: n.style.textTransform, decoration: n.style.textDecorationLine },
    color: { hex: c.hex, alpha: c.a < 1 ? c.a : undefined, token: token("text", c.hex) },
    children: [],
  };
  if (n.lines > 1) t.lines = n.lines;
  if (ctx.typo && ctx.typo.length) t.variant = ctx.typo;
  return [t];
}

// Input values and placeholders are not text nodes in the DOM: synthesize one.
function inputText(n, abs, st) {
  const value = n.attrs.value, text = value || n.attrs.placeholder;
  if (!text || st.textFillTransparent) return null;
  const c = value ? parseColor(st.color) : { hex: "#8e96ad" };
  if (!c) return null;
  const size = px(st.fontSize), weight = parseInt(st.fontWeight, 10) || 400;
  const lh = parseFloat(st.lineHeight) || size * 1.4;
  const padL = px(st.paddingLeft) + px(st.borderLeftWidth), padR = px(st.paddingRight) + px(st.borderRightWidth);
  const padT = px(st.paddingTop) + px(st.borderTopWidth), padB = px(st.paddingBottom) + px(st.borderBottomWidth);
  const ts = textStyleFor(size, weight);
  if (!ts) bump(report.unmappedTextStyles, size + "px/" + weight);
  return {
    kind: "text", name: text.slice(0, 40), text, synthesized: value ? "input-value" : "placeholder",
    abs: { x: abs.x + padL, y: abs.y + padT + (abs.h - padT - padB - lh) / 2, w: Math.max(abs.w - padL - padR, 1), h: lh },
    textStyle: ts,
    font: { family: (st.fontFamily || "").split(",")[0].replace(/"/g, ""), size, weight, lineHeight: st.lineHeight, align: st.textAlign },
    color: { hex: c.hex, token: token("text", c.hex) }, children: [],
  };
}

function build(n, off, ctx) {
  if (n.type === "text") return buildText(n, off, ctx);
  const cls = n.attrs.class || "";
  if (cfg.dropTags.includes(n.tag) || cfg.dropClassContains.some((s) => cls.includes(s))) {
    bump(report.dropped, cfg.dropTags.includes(n.tag) ? `tag:${n.tag}` : "pdf-text-layer");
    markDropped(n);
    return [];
  }
  const id = identify(n);
  const st = n.style;
  if (st.opacity === "0") { bump(report.dropped, "opacity-0"); markDropped(n); return []; }
  const abs = { x: n.box.x + off.x, y: n.box.y + off.y, w: n.box.w, h: n.box.h };
  // an expanded scroll area has no scrollbar: wide strips fill the freed gutter, small right-aligned items move into it
  let gutterDx = 0, stretched = false;
  if (ctx.gutter) {
    const right = n.box.x + n.box.w;
    if (Math.abs(right - ctx.gutter.right) <= 2 && n.box.w >= 200) { abs.w += ctx.gutter.add; stretched = true; }
    else if (ctx.gutter.stretchedAbove && right >= ctx.gutter.right - 40 && n.box.w < 200) { abs.x += ctx.gutter.add; gutterDx = ctx.gutter.add; }
  }
  // inside an expanded scroll area a stuck footer goes to the end of the content, a stuck strip stays at the top
  let stickDy = 0, stuck = null;
  if (ctx.stick && (st.position === "sticky" || st.position === "fixed")) {
    const k = ctx.stick, top = parseFloat(st.stickTop), bot = parseFloat(st.stickBottom);
    const ref = st.position === "fixed" ? { top: 0, bottom: scene.meta.viewport.h } : { top: k.boxTop, bottom: k.boxBottom };
    if (!isNaN(bot) && Math.abs(n.box.y + n.box.h - (ref.bottom - bot)) <= 3) { stuck = "bottom"; stickDy = k.bottom - n.box.h - abs.y; }
    else if (!isNaN(top) && Math.abs(n.box.y - (ref.top + top)) <= 3) { stuck = "top"; stickDy = -k.scrollTop; }
    abs.y += stickDy;
  }
  const scrollY = /auto|scroll/.test(st.overflowY || "");
  const scrollX = /auto|scroll/.test(st.overflowX || "") || (!!n.scroll && n.scroll.w > n.scroll.clientW + 1 && !/visible/.test(st.overflow || ""));
  const isScroller = !!n.scroll && (scrollY || scrollX);
  const inModal = !!ctx.inModal || (scene.meta.modalId != null && n.id === scene.meta.modalId);
  // with a modal open, only the modal's own scrollers grow; the page behind stays as seen
  const bigScroller = scrollY && !!n.scroll && n.box.h >= 0.35 * scene.meta.viewport.h && n.scroll.h > n.scroll.clientH + 1;
  const growH = !!n.scroll && n.scroll.h > n.scroll.clientH + 1, growW = !!n.scroll && n.scroll.w > n.scroll.clientW + 1;
  const doUnclip = isScroller && (scene.meta.modalId == null || inModal) && ((id.role && cfg.unclipStems.includes(id.role)) || bigScroller || ctx.panel) && ((wantV && growH) || (wantH && growW)) && !holdsMedia(n) && !ctx.noUnclip && !isAppChrome(n);
  let childOff = off, unclipDy = 0;
  if (doUnclip) {
    // each axis grows only when the user asked for it; otherwise it stays clipped like the screen
    if (wantH && growW) abs.w = n.box.w - n.scroll.clientW + n.scroll.w;
    if (wantV && growH) abs.h = n.box.h - n.scroll.clientH + n.scroll.h;
    unclipDy = abs.h - n.box.h;
    childOff = { x: off.x + (wantH && growW ? n.scroll.left : 0), y: off.y + (wantV && growH ? n.scroll.top : 0) };
    expandedAreas.push((id.role || n.tag) + " " + Math.round(abs.w) + "x" + Math.round(abs.h));
  }
  const typo = id.component === "Typography" ? id.stems.filter((s) => s !== "root") : ctx.typo;
  if (stickDy || gutterDx) childOff = { x: childOff.x + gutterDx, y: childOff.y + stickDy };
  const gap = doUnclip && wantV && growH ? n.box.w - n.scroll.clientW : 0;
  const gutter = gap >= 8 && gap <= 24 ? { right: n.box.x + n.scroll.clientW, add: gap, stretchedAbove: false }
    : isScroller || gutterDx ? null
    : ctx.gutter ? { ...ctx.gutter, stretchedAbove: ctx.gutter.stretchedAbove || stretched } : null;
  const stick = doUnclip && wantV && growH ? { top: abs.y, bottom: abs.y + abs.h, boxTop: n.box.y, boxBottom: n.box.y + n.scroll.clientH, scrollTop: n.scroll.top } : isScroller ? null : ctx.stick;
  const kids = (n.children || []).flatMap((c) => build(c, childOff, { typo, inModal, noUnclip: ctx.noUnclip, panel: ctx.panel, stick, gutter }));
  if ((n.tag === "input" && !["checkbox", "radio", "hidden", "file", "date"].includes(n.attrs.type)) || n.tag === "textarea") {
    const t = inputText(n, abs, st);
    if (t) kids.push(t);
  }

  const bg = parseColor(st.backgroundColor);
  const fill = bg ? { hex: bg.hex, alpha: bg.a < 1 ? bg.a : undefined, token: token("fill", bg.hex) } : null;
  let stroke = strokeOf(st);
  // native checkbox/radio are drawn by the browser, so give them a plain outline
  if (!stroke && n.tag === "input" && ["checkbox", "radio"].includes(n.attrs.type)) stroke = { weights: [1, 1, 1, 1], hex: "#767676", token: null };
  const shadow = shadowsOf(st.boxShadow);
  const visual = !!(fill || stroke || shadow);
  const structural = !!id.role && !cfg.nonStructuralComponents.includes(id.component);
  const isControl = controlIds.has(n.id);
  if (!(visual || structural || isControl || isScroller || INTERACTIVE.has(n.tag))) return kids;

  const node = { id: n.id, kind: n.tag === "svg" ? "svg" : n.tag === "canvas" ? "canvas" : "frame", name: nameFor(n, id), tag: n.tag, abs, children: kids };
  if (id.component) node.component = id.component;
  if (id.inferred) node.componentInferred = true;
  if (id.role) node.role = id.role;
  if (id.stems.length > 1) node.variants = id.stems.slice(1);
  if (fill) node.fill = fill;
  if (stroke) node.stroke = stroke;
  const radius = radiusOf(st);
  if (radius !== null) node.radius = radius;
  if (shadow) node.shadow = shadow;
  if (st.opacity && st.opacity !== "1") node.opacity = parseFloat(st.opacity);
  const layout = layoutOf(st);
  if (layout) node.layout = layout;
  if (n.svg) node.svg = n.svg;
  if (n.image) { node.image = n.image; node.fit = n.objectFit === "contain" ? "FIT" : "FILL"; }
  if (n.bgImage) { node.bgImage = n.bgImage; node.bgFit = /contain/.test(n.bgSize || "") ? "FIT" : "FILL"; }
  if (n.svg) { const sc = parseColor(st.color); if (sc) node.svgColor = sc.hex; }
  if (/hidden|clip|auto|scroll/.test((st.overflowX || "") + (st.overflowY || "")) && (!doUnclip || (growW && !wantH) || (growH && !wantV))) node.clip = true;
  if (isScroller) node.scroller = { content: { w: n.scroll.w, h: n.scroll.h }, offset: { top: n.scroll.top, left: n.scroll.left }, unclipped: doUnclip || undefined };
  if (doUnclip) { node.unclipDy = unclipDy; unclipped.push(node); }
  if (stuck) node.stuck = stuck;
  if (st.position === "absolute" || st.position === "fixed") node.pos = st.position;
  if (st.position === "fixed" && !isNaN(parseFloat(st.stickBottom))) node.fixedBottom = true;
  keptById.set(n.id, node);
  return [node];
}

const top = build(scene.root, { x: 0, y: 0 }, { typo: [] });

// ---- shift content that sat below an un-clipped scroller
// each element moves down by what the scrollers above it (in its own column) grew.
// scrollers stacked in one column add up; scrollers side by side (form + preview, sidebar + table) do not
const pushDown = (grow, roots) => {
  if (!grow.length) return;
  const origTop = new Map(), origBottom = new Map(grow.map((s) => [s, s.abs.y + s.abs.h - s.unclipDy]));
  const inside = new Map(grow.map((s) => [s, new Set()]));
  (function snap(list, owners) {
    for (const x of list) {
      origTop.set(x, x.abs.y);
      owners.forEach((o) => inside.get(o).add(x));
      snap(x.children, grow.includes(x) ? [...owners, x] : owners);
    }
  })(roots, []);
  const overlapX = (p, q) => p.abs.x < q.abs.x + q.abs.w && q.abs.x < p.abs.x + p.abs.w;
  const holds = (x, s) => x === s || x.children.some((c) => holds(c, s));
  const dyFor = (x) => {
    const hit = grow.filter((s) => s !== x && !inside.get(s).has(x) && (origTop.get(x) >= origBottom.get(s) - 0.5 || (x.fixedBottom && !holds(x, s) && origTop.get(x) + x.abs.h >= origBottom.get(s) - 0.5)) && overlapX(x, s));
    const cols = [];
    for (const s of hit) {
      const col = cols.find((c) => c.some((t) => overlapX(t, s)));
      if (col) col.push(s); else cols.push([s]);
    }
    return Math.max(0, ...cols.map((c) => c.reduce((sum, s) => sum + s.unclipDy, 0)));
  };
  const apply = (list, inherited) => {
    for (const x of list) {
      const eff = Math.max(inherited, dyFor(x));
      x.abs.y += eff;
      apply(x.children, eff);
    }
  };
  apply(roots, 0);
};
{
  const modalNode = scene.meta.modalId != null ? keptById.get(scene.meta.modalId) : null;
  pushDown(unclipped.filter((s) => s.unclipDy > 0), modalNode ? modalNode.children : top);
}

// ---- 'modal only': the open modal becomes the whole frame, the page behind it is left out
if (opts.modalOnly && scene.meta.modalId != null && keptById.get(scene.meta.modalId)) {
  const mod = keptById.get(scene.meta.modalId);
  const move = (nd, dx, dy) => { nd.abs.x += dx; nd.abs.y += dy; nd.children.forEach((c) => move(c, dx, dy)); };
  move(mod, -mod.abs.x, -mod.abs.y);
  top.splice(0, top.length, mod);
  logs.push("modal only: page behind the modal left out");
} else if (opts.modalOnly) logs.push("modal only: no open modal found, whole page captured");

// ---- fit containers to children, then convert to parent-relative boxes
// inside an open modal the panel keeps its size; a wide table just overflows it (like the designers draw it)
const extent = (nd) => (nd.clip ? nd.abs.x + nd.abs.w : Math.max(nd.abs.x + nd.abs.w, ...nd.children.map(extent)));
const modalFitNode = scene.meta.modalId != null ? keptById.get(scene.meta.modalId) : null;
const fit = (nd, inM = false) => {
  const m = inM || nd === modalFitNode;
  let hasUnclipped = !!(nd.scroller && nd.scroller.unclipped);
  nd.children.forEach((c) => { c.y0 = c.abs.y; c.h0 = c.abs.h; });
  nd.children.forEach((c) => { if (fit(c, m)) hasUnclipped = true; });
  // a child that grew while fitting (e.g. a modal body holding an expanded table) pushes its in-flow siblings below it down
  const flow = nd.children.filter((c) => c.pos !== "absolute" && c.pos !== "fixed").sort((a, b) => a.y0 - b.y0);
  const shiftTree = (x, dy) => { x.abs.y += dy; x.children.forEach((c) => shiftTree(c, dy)); };
  flow.forEach((s, i) => {
    let want = s.abs.y;
    for (const c of flow.slice(0, i)) if (s.y0 >= c.y0 + c.h0 - 0.5 && s.abs.x < c.abs.x + c.abs.w && c.abs.x < s.abs.x + s.abs.w) want = Math.max(want, c.abs.y + c.abs.h);
    if (want > s.abs.y + 0.5) shiftTree(s, want - s.abs.y);
  });
  if (hasUnclipped && !(nd.scroller && nd.scroller.unclipped && nd.clip)) {
    // a scroll area that was not expanded keeps its clip (content scrolled away stays hidden) but gets as wide as what it holds
    if (nd.scroller && nd.clip && nd.children.length) nd.abs.w = Math.max(nd.abs.w, Math.max(...nd.children.map(extent)) - nd.abs.x);
    else delete nd.clip;
  }
  if (nd.clip || !nd.children.length) return hasUnclipped;
  const right = Math.max(...nd.children.map((c) => c.abs.x + c.abs.w));
  const bottom = Math.max(...nd.children.map((c) => c.abs.y + c.abs.h));
  if (!m) nd.abs.w = Math.max(nd.abs.w, right - nd.abs.x);
  nd.abs.h = Math.max(nd.abs.h, bottom - nd.abs.y);
  return hasUnclipped;
};
top.forEach((c) => fit(c));
const page = {
  kind: "frame", name: cfg.frameName || scene.meta.title, abs: { x: 0, y: 0, w: Math.max(...top.map(extent)), h: Math.max(...top.map((c) => c.abs.y + c.abs.h)) },
  children: top,
};
const relativize = (nd, parent) => {
  nd.box = { x: r2(nd.abs.x - parent.abs.x), y: r2(nd.abs.y - parent.abs.y), w: r2(nd.abs.w), h: r2(nd.abs.h) };
  nd.children.forEach((c) => relativize(c, nd));
};
page.children.forEach((c) => relativize(c, page));
const strip = (nd) => { nd.children.forEach(strip); delete nd.unclipDy; delete nd.stuck; delete nd.fixedBottom; delete nd.y0; delete nd.h0; delete nd.pos; delete nd.abs; if (!nd.children.length) delete nd.children; };
const pageBox = { w: r2(page.abs.w), h: r2(page.abs.h) };

// ---- attach controls to nodes, build options sheets
const ownerOf = (id) => { for (let i = id; i != null; i = parentOf.get(i)) if (keptById.has(i)) return keptById.get(i); return null; };
const KIND_NAME = { dropdown: "Dropdown", text: "Input", textarea: "Textarea", "select-native": "Select", "radio-group": "Radio group", checkbox: "Checkbox", switch: "Switch", file: "File input" };
// with 'all options' off only the first few names are listed, the rest are counted
const SHOW_FEW = 5;
const shortList = (list) => (opts.allOptions === false && list.length > SHOW_FEW ? [...list.slice(0, SHOW_FEW), `... and ${list.length - SHOW_FEW} more`] : list);
const optText = (o) => o.label + (o.detail ? "  [" + o.detail + "]" : "") + (o.disabled ? " (disabled)" : "");
const controlsOut = [], sheets = [], popups = [];
(scene.panels || []).forEach((pn) => popups.push({ label: pn.label, popup: pn.tree, options: (pn.items || []).map((label) => ({ label })), panel: true }));
const listKey = (c) => c.options.map((o) => o.label).join("|");
const drawn = new Set(controls.filter((c) => c.popupTree && c.options).map(listKey));
for (const c of controls) {
  if (droppedIds.has(c.nodeId) || (scene.__removed && scene.__removed.has(c.nodeId))) { bump(report.dropped, "control-in-dropped-area"); continue; }
  const owner = ownerOf(c.nodeId);
  const label = (c.label || "").replace(/\s*\*\s*$/, "").trim();
  const entry = {
    nodeId: owner ? owner.id : null, kind: c.kind, label: c.label, required: c.required, disabled: c.disabled, invalid: c.invalid,
    error: c.error, hint: c.hint, placeholder: c.placeholder, value: c.value, currentText: c.currentText, datePicker: c.datePicker,
    optionCount: c.options ? c.options.length : undefined,
  };
  controlsOut.push(entry);
  if (owner) {
    owner.control = { kind: c.kind, label: c.label, required: c.required, disabled: c.disabled, invalid: c.invalid, error: c.error };
    if (!owner.renamed) { owner.name = `${c.datePicker ? "Date input" : KIND_NAME[c.kind] || c.kind}: ${label || "(no label)"}`; owner.renamed = true; }
  }
  if (c.options && c.popupTree) popups.push({ label: c.label, popup: c.popupTree, options: c.options });
  else if (c.options && !drawn.has(listKey(c))) sheets.push({ label: c.label, kind: c.kind, required: c.required, disabled: c.disabled, count: c.options.length, options: c.options.map((o) => ({ ...o, label: optText(o) })) });
  else if (!c.options && c.kind === "dropdown" && !c.disabled) report.warnings.push(`dropdown "${c.label}" has no options captured`);
}
{ // one card per distinct option list; repeats (one per table row) become x N
  const byKey = new Map();
  for (const s of sheets) {
    const key = s.label + "|" + s.options.map((o) => o.label + (o.disabled ? "!" : "")).join("/");
    if (byKey.has(key)) byKey.get(key).repeat++; else byKey.set(key, Object.assign(s, { repeat: 1 }));
  }
  sheets.length = 0;
  for (const s of byKey.values()) { if (s.repeat > 1) s.label = (s.label || "") + " x" + s.repeat; delete s.repeat; sheets.push(s); }
}
// dropdown lists drawn as in the app, each as its own small frame
const dropdowns = popups.map((p) => {
  const from = unclipped.length;
  const t = build(p.popup, { x: -p.popup.box.x, y: -p.popup.box.y }, { typo: [], noUnclip: !p.panel, panel: !!p.panel });
  if (p.panel) pushDown(unclipped.slice(from).filter((s) => s.unclipDy > 0), t);
  const pg = { kind: "frame", name: (p.panel ? "Panel: " : "Dropdown list: ") + (p.label || "(no label)"), abs: { x: 0, y: 0, w: Math.max(1, p.popup.box.w), h: Math.max(1, p.popup.box.h) }, children: t };
  t.forEach(fit); fit(pg);
  if (pg.abs.w > 900) { pg.abs.w = 900; pg.clip = true; }
  pg.children.forEach((c) => relativize(c, pg));
  (function cl(nd) { delete nd.renamed; nd.children.forEach(cl); })(pg);
  const w = r2(pg.abs.w), h = r2(pg.abs.h);
  strip(pg);
  return { name: pg.name, w, h, root: pg, options: shortList(p.options.map(optText)), total: p.options.length };
});
(function clean(nd) { delete nd.renamed; nd.children.forEach(clean); })(page);
strip(page);

if (scene.meta.viewport.w < 1200) report.warnings.push(`captured at ${scene.meta.viewport.w}px wide; the product targets 1440px, so layout may differ from the design`);
let kept = 0;
(function count(nd) { kept++; (nd.children || []).forEach(count); })(page);
const textCount = (function c(nd) { return (nd.kind === "text" ? 1 : 0) + (nd.children || []).reduce((a, x) => a + c(x), 0); })(page);

const out = {
  schema: "figma-ready-v0",
  source: { url: scene.meta.url, title: scene.meta.title, capturedAt: scene.meta.capturedAt, viewport: scene.meta.viewport },
  product: cfg.product, notes: cfg.notes,
  frame: { name: page.name, w: pageBox.w, h: pageBox.h },
  root: page, controls: controlsOut, sheets, dropdowns, report,
};
logs.push(`frame ${pageBox.w} x ${pageBox.h}; nodes kept ${kept} (text ${textCount}); controls ${controlsOut.length}; option sheets ${sheets.length}`);
logs.push("dropped: " + JSON.stringify(report.dropped));
logs.push("unmapped colors: " + JSON.stringify(report.unmappedColors));
logs.push("unmapped text styles: " + JSON.stringify(report.unmappedTextStyles));
logs.push("unknown hashes: " + JSON.stringify(report.unknownHashes));
report.warnings.forEach((w) => logs.push("warning: " + w));
logs.push(`expanded ${expandedAreas.length} scroll area(s)${expandedAreas.length ? ": " + expandedAreas.slice(0, 4).join(", ") : ""}`);
return { out, logs };
}

if (typeof module !== "undefined") {
  module.exports = { mapScene };
  if (require.main === module) {
    const fs = require("fs"), path = require("path");
    const [scenePath, configPath, outArg] = process.argv.slice(2);
    if (!scenePath || !configPath) { console.error("usage: node map.js <scene.json> <config.json> [out.json]"); process.exit(1); }
    const { out, logs } = mapScene(JSON.parse(fs.readFileSync(scenePath, "utf8")), JSON.parse(fs.readFileSync(configPath, "utf8")));
    const outPath = outArg || scenePath.replace(/\.json$/, "") + ".figma-ready.json";
    fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
    console.log(`wrote ${path.basename(outPath)} (${Math.round(fs.statSync(outPath).size / 1024)} KB)`);
    logs.forEach((l) => console.log(l));
  }
}
