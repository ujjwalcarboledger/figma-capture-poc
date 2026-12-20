// Code to Figma (POC): builds a figma-ready-v0 scene (from map.js) as editable layers.
// Runs inside Figma. The UI (ui.html) reads the JSON file and sends it here.

const FALLBACK_FAMILY = "Inter";
// monospace pages need a monospace fallback, or code columns drift and overlap
const MONO_RE = /mono|menlo|consolas|courier|monaco|code|fira|hack/i;
const MONO_FALLBACKS = ["Roboto Mono", "Source Code Pro", "JetBrains Mono", "IBM Plex Mono", "Fira Code", "Space Mono"];
const WEIGHT_BY_NAME = [
  [/thin|hairline/i, 100], [/extra ?light|ultra ?light/i, 200], [/light/i, 300], [/regular|normal|book/i, 400],
  [/medium/i, 500], [/semi ?bold|demi ?bold/i, 600], [/extra ?bold|ultra ?bold|heavy/i, 800],
  [/black/i, 900], [/bold/i, 700],
];
const weightOf = (style) => { for (const [re, w] of WEIGHT_BY_NAME) if (re.test(style)) return w; return 400; };

const rgb = (hex) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 });
// plain createFrame + layout props (figma.createAutoLayout is not in the plugin runtime)
const autoLayout = (dir) => {
  const f = figma.createFrame();
  f.layoutMode = dir; f.primaryAxisSizingMode = "AUTO"; f.counterAxisSizingMode = "AUTO"; f.fills = [];
  return f;
};
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

async function importScene(data, flow = {}) {
  if (!data || data.schema !== "figma-ready-v0") throw new Error("Not a figma-ready-v0 file (run map.js first).");
  const report = { fontsMissing: [], svgFailed: 0 };

  // ---- fonts: find the closest available style for each family+weight
  const stylesByFamily = new Map();
  for (const f of await figma.listAvailableFontsAsync()) {
    if (!stylesByFamily.has(f.fontName.family)) stylesByFamily.set(f.fontName.family, []);
    stylesByFamily.get(f.fontName.family).push(f.fontName.style);
  }
  const fontCache = new Map();
  async function fontFor(family, weight) {
    const key = family + "|" + weight;
    if (fontCache.has(key)) return fontCache.get(key);
    let fam = family;
    if (!stylesByFamily.has(fam)) {
      if (!report.fontsMissing.includes(family)) report.fontsMissing.push(family);
      fam = FALLBACK_FAMILY;
      if (MONO_RE.test(family) || family === "monospace") fam = MONO_FALLBACKS.find((f) => stylesByFamily.has(f)) || FALLBACK_FAMILY;
    }
    const styles = (stylesByFamily.get(fam) || ["Regular"]).filter((s) => !/italic|oblique/i.test(s));
    let best = styles[0] || "Regular", bd = 1e9;
    for (const s of styles) { const d = Math.abs(weightOf(s) - weight); if (d < bd) { bd = d; best = s; } }
    const fn = { family: fam, style: best };
    await figma.loadFontAsync(fn);
    fontCache.set(key, fn);
    return fn;
  }

  // ---- page + tokens
  // a new page when allowed (Starter plans cap pages), else the current page, placed to the right
  const title = (data.source && (data.source.title || data.source.url)) || data.frame.name;
  let page = flow.page, ox = 0;
  if (page) {
    await figma.setCurrentPageAsync(page);
    for (const c of page.children) ox = Math.max(ox, c.x + c.width + 120);
  } else try {
    page = figma.createPage();
    page.name = String(title).slice(0, 60) + " (capture)";
  } catch (e) {
    page = figma.currentPage;
    await figma.setCurrentPageAsync(page);
    for (const c of page.children) ox = Math.max(ox, c.x + c.width + 120);
    report.samePage = true;
  }
  flow.page = page;
  await figma.setCurrentPageAsync(page);

  const coll = flow.coll || (flow.coll = figma.variables.createVariableCollection("Tokens - " + (data.product || "page")));
  const modeId = coll.modes[0].modeId;
  const vars = flow.vars || (flow.vars = new Map());
  const varFor = (token, hex) => {
    const name = token || hex;
    const key = name + "|" + hex;
    if (!vars.has(key)) {
      const dup = [...vars.keys()].some((k) => k.startsWith(name + "|"));
      const v = figma.variables.createVariable(dup ? `${name} ${hex}` : name, coll, "COLOR");
      v.scopes = ["ALL_FILLS", "STROKE_COLOR"];
      v.setValueForMode(modeId, rgb(hex));
      vars.set(key, v);
    }
    return vars.get(key);
  };
  // translucent colours stay plain paints (binding a variable dropped the opacity); opaque ones bind to a variable
  const paint = (c) => {
    if (c.alpha !== undefined && c.alpha < 1) return { type: "SOLID", color: rgb(c.hex), opacity: c.alpha };
    return figma.variables.setBoundVariableForPaint({ type: "SOLID", color: rgb(c.hex) }, "color", varFor(c.token, c.hex));
  };

  // ---- text styles (only for names the config provided)
  const styleByName = flow.styles || (flow.styles = new Map());
  async function textStyle(n) {
    if (!n.textStyle) return null;
    if (!styleByName.has(n.textStyle)) {
      const st = figma.createTextStyle();
      st.name = n.textStyle;
      st.fontName = await fontFor(n.font.family, n.font.weight);
      st.fontSize = n.font.size;
      const lh = num(n.font.lineHeight);
      if (lh) st.lineHeight = { unit: "PIXELS", value: lh };
      styleByName.set(n.textStyle, st);
    }
    return styleByName.get(n.textStyle);
  }

  let count = 0;
  async function mkText(n, parent) {
    const t = figma.createText();
    parent.appendChild(t);
    const f = n.font;
    const st = await textStyle(n);
    if (st) await t.setTextStyleIdAsync(st.id);
    else {
      t.fontName = await fontFor(f.family, f.weight);
      t.fontSize = f.size;
      const lh = num(f.lineHeight);
      if (lh) t.lineHeight = { unit: "PIXELS", value: lh };
    }
    const ls = num(f.letterSpacing);
    if (ls) t.letterSpacing = { unit: "PIXELS", value: ls };
    t.characters = n.text;
    if (f.transform === "uppercase") t.textCase = "UPPER";
    if (f.decoration && /underline/.test(f.decoration)) t.textDecoration = "UNDERLINE";
    t.fills = [paint(n.color)];
    t.textAlignHorizontal = f.align === "center" ? "CENTER" : f.align === "right" || f.align === "end" ? "RIGHT" : "LEFT";
    const b = n.box;
    if ((n.lines || 1) > 1) { t.resize(Math.max(b.w, 1), Math.max(b.h, 1)); t.textAutoResize = "HEIGHT"; }
    else t.textAutoResize = "WIDTH_AND_HEIGHT";
    // a fallback font has different letter widths: stretch/shrink spacing so the run ends where it did in the browser
    if ((n.lines || 1) <= 1 && n.text.length > 1 && b.w > 0 && !n.synthesized) {
      const diff = b.w - t.width;
      if (Math.abs(diff) > Math.max(1, b.w * 0.015)) {
        const per = Math.max(-3, Math.min(3, diff / n.text.length));
        t.letterSpacing = { unit: "PIXELS", value: (ls || 0) + per };
      }
    }
    t.x = b.x; t.y = b.y; t.name = n.name.slice(0, 40);
    count++;
  }

  function mkSvg(n, parent) {
    try {
      const svg = n.svg.replace(/currentColor/g, n.svgColor || "#000000");
      const v = figma.createNodeFromSvg(svg);
      parent.appendChild(v);
      v.name = n.name; v.resize(Math.max(n.box.w, 1), Math.max(n.box.h, 1)); v.x = n.box.x; v.y = n.box.y;
      count++;
    } catch (e) { report.svgFailed++; }
  }

  async function mkFrame(n, parent, isRoot) {
    const f = figma.createFrame();
    parent.appendChild(f);
    f.name = n.name.slice(0, 80);
    const b = n.box;
    f.x = b.x; f.y = b.y; f.resize(Math.max(b.w, 1), Math.max(b.h, 1));
    f.fills = n.fill ? [paint(n.fill)] : isRoot ? [paint({ hex: "#ffffff" })] : [];
    f.clipsContent = !!n.clip;
    for (const [m, fit] of [[n.bgImage, n.bgFit], [n.image, n.fit]]) {
      if (!m) continue;
      try {
        if (m.svg) { const v = figma.createNodeFromSvg(m.svg); f.appendChild(v); v.resize(Math.max(b.w, 1), Math.max(b.h, 1)); v.x = 0; v.y = 0; v.name = "image"; }
        else f.fills = [...f.fills, { type: "IMAGE", imageHash: figma.createImage(figma.base64Decode(m.data)).hash, scaleMode: fit || "FILL" }];
      } catch (e) { report.svgFailed++; }
    }
    if (n.opacity !== undefined) f.opacity = n.opacity;
    if (n.stroke) {
      const w = n.stroke.weights;
      f.strokes = [paint(n.stroke)]; f.strokeAlign = "INSIDE";
      f.strokeTopWeight = w[0]; f.strokeRightWeight = w[1]; f.strokeBottomWeight = w[2]; f.strokeLeftWeight = w[3];
    }
    const r = n.radius;
    if (Array.isArray(r)) {
      const px = r.map((x) => (typeof x === "string" ? (parseFloat(x) / 100) * Math.min(b.w, b.h) : x));
      f.topLeftRadius = px[0]; f.topRightRadius = px[1]; f.bottomRightRadius = px[2]; f.bottomLeftRadius = px[3];
    } else if (typeof r === "string") f.cornerRadius = (parseFloat(r) / 100) * Math.min(b.w, b.h);
    else if (r) f.cornerRadius = Math.min(r, Math.min(b.w, b.h) / 2);
    if (n.shadow) {
      f.effects = n.shadow.map((s) => ({
        type: s.inset ? "INNER_SHADOW" : "DROP_SHADOW", color: { ...rgb(s.hex), a: s.alpha === undefined ? 1 : s.alpha },
        offset: { x: s.x, y: s.y }, radius: s.blur, spread: s.spread, visible: true, blendMode: "NORMAL",
      }));
    }
    count++;
    for (const c of n.children || []) await mk(c, f);
    return f;
  }

  async function mk(n, parent) {
    if (n.kind === "text") return mkText(n, parent);
    if (n.kind === "svg") return mkSvg(n, parent);
    return mkFrame(n, parent, false);
  }

  data.root.box = { x: ox, y: 0, w: data.frame.w, h: data.frame.h };
  const root = await mkFrame(data.root, page, true);
  root.name = data.frame.name;

  // ---- dropdown lists drawn as in the app, in rows under the page
  let belowY = data.frame.h + 80;
  if (data.dropdowns && data.dropdowns.length) {
    let x = 0, rowH = 0, y = belowY;
    for (const d of data.dropdowns) {
      if (x > 0 && x + d.w > 1400) { x = 0; y += rowH + 40; rowH = 0; }
      d.root.box = { x: ox + x, y, w: d.w, h: d.h };
      await mkFrame(d.root, page, true);
      // every option name, in full, under the drawn sample
      if (!d.options.length) { x += d.w + 40; rowH = Math.max(rowH, d.h); continue; }
      const lh = 16, listH = (d.options.length + 1) * lh;
      const t = figma.createText(); page.appendChild(t);
      t.fontName = await fontFor(FALLBACK_FAMILY, 400); t.fontSize = 12; t.lineHeight = { unit: "PIXELS", value: lh };
      t.characters = (d.total > d.options.length ? "Options (" : "All options (") + (d.total || d.options.length) + ")\n" + d.options.join("\n");
      t.fills = [paint({ hex: "#5f6888" })];
      t.name = "All options: " + d.name.replace("Dropdown list: ", "");
      t.textAutoResize = "HEIGHT"; t.resize(Math.max(d.w, 220), listH);
      t.x = ox + x; t.y = y + d.h + 12;
      x += Math.max(d.w, 220) + 40; rowH = Math.max(rowH, d.h + 12 + listH);
    }
    belowY = y + rowH + 80;
  }

  // ---- options sheets: one card per dropdown / group, beside the page
  let cards = 0;
  if (data.sheets && data.sheets.length) {
    const reg = await fontFor(FALLBACK_FAMILY, 400), semi = await fontFor(FALLBACK_FAMILY, 600);
    const ink = paint({ hex: "#0f1117", token: "text/primary" }), grey = paint({ hex: "#5f6888" });
    const wrap = autoLayout("HORIZONTAL");
    wrap.name = "Options sheets";
    wrap.layoutWrap = "WRAP"; wrap.itemSpacing = 24; wrap.counterAxisSpacing = 24;
    wrap.paddingLeft = wrap.paddingRight = wrap.paddingTop = wrap.paddingBottom = 24;
    wrap.counterAxisAlignItems = "MIN";
    wrap.fills = [paint({ hex: "#f5f6f8" })];
    wrap.resize(1400, 100); wrap.layoutSizingHorizontal = "FIXED"; wrap.layoutSizingVertical = "HUG";
    if (flow.on) { wrap.x = ox; wrap.y = belowY; } else { wrap.x = ox + data.frame.w + 80; wrap.y = 0; }
    page.appendChild(wrap);
    const line = (card, str, font, p) => {
      const t = figma.createText(); card.appendChild(t);
      t.fontName = font; t.fontSize = 12; t.lineHeight = { unit: "PIXELS", value: 18 };
      t.characters = str; t.fills = [p]; t.resize(288, t.height); t.textAutoResize = "HEIGHT";
    };
    for (const s of data.sheets) {
      s.label = s.label || "(no label)";
      const card = autoLayout("VERTICAL");
      wrap.appendChild(card);
      card.name = "Options: " + s.label.slice(0, 60);
      card.itemSpacing = 8;
      card.paddingLeft = card.paddingRight = card.paddingTop = card.paddingBottom = 16;
      card.cornerRadius = 8; card.fills = [paint({ hex: "#ffffff" })];
      card.strokes = [paint({ hex: "#dde0e9" })]; card.strokeWeight = 1; card.strokeAlign = "INSIDE";
      card.resize(320, 100); card.layoutSizingHorizontal = "FIXED"; card.layoutSizingVertical = "HUG";
      line(card, `${s.label} (${s.count})`, semi, ink);
      line(card, s.required ? "Required" : s.disabled ? "Disabled" : "Optional", reg, grey);
      const opts = s.options.map((o) => (o.selected ? "\u2713 " : "") + o.label + (o.disabled ? " (disabled)" : ""));
      line(card, opts.length ? opts.join("\n") : "(no options captured)", reg, ink);
      cards++;
    }
  }

  return { pageId: page.id, rootId: root.id, nodes: count, variables: vars.size, textStyles: styleByName.size, optionCards: cards, fontsMissing: report.fontsMissing, svgFailed: report.svgFailed, samePage: !!report.samePage };
}

if (typeof __html__ !== "undefined") {
  figma.showUI(__html__, { width: 340, height: 260 });
  let flow = { on: false };
  figma.ui.onmessage = async (msg) => {
    if (msg.type !== "import") return;
    try {
      if (msg.first) flow = { on: !!msg.flow };
      const r = await importScene(msg.data, flow);
      figma.viewport.scrollAndZoomIntoView([await figma.getNodeByIdAsync(r.rootId)]);
      figma.ui.postMessage({ type: "done", result: r });
      figma.notify(`Imported ${r.nodes} layers`);
    } catch (e) {
      figma.ui.postMessage({ type: "error", message: String((e && e.message) || e) + "\n" + String((e && e.stack) || "").split("\n").slice(0, 4).join("\n") });
    }
  };
}
