/* Chunk 1+2: capture the rendered page + enrich form controls. Writes a scene JSON.
   Read-only except it opens/closes dropdowns to read their options (set OPEN_DROPDOWNS=false to skip). */
window.__captureDone = (async () => {
  const OPEN_DROPDOWNS = window.__C2F_OPEN !== false;
  const OPENERS = window.__C2F_OPENERS || [];
  const SETTLE_MS = 150;
  const MAX_SCROLL_STEPS = 200;
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "LINK", "META", "HEAD", "TEMPLATE", "TITLE"]);
  // Omitted style values mean "browser default".
  const DEFAULTS = new Set(["", "none", "normal", "0px", "rgba(0, 0, 0, 0)", "static", "visible"]);
  const STYLE_PROPS = [
    "color", "backgroundColor", "backgroundImage", "opacity", "boxShadow",
    "borderTopWidth", "borderTopStyle", "borderTopColor", "borderRightWidth", "borderRightStyle",
    "borderRightColor", "borderBottomWidth", "borderBottomStyle", "borderBottomColor",
    "borderLeftWidth", "borderLeftStyle", "borderLeftColor",
    "borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius",
    "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "textAlign",
    "textTransform", "textDecorationLine", "display", "flexDirection", "flexWrap", "justifyContent",
    "alignItems", "gap", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "overflowX", "overflowY", "position", "zIndex",
  ];
  const ATTR_KEEP = new Set([
    "id", "class", "role", "type", "name", "placeholder", "title", "alt", "for", "disabled",
    "required", "readonly", "checked", "data-testid",
  ]);
  const OPTION_SEL = "[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]";
  const LIST_SEL = "[role=listbox],[role=menu],[data-dropdown-menu]";

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  const ids = new WeakMap();
  let seq = 0;

  const box = (r) => ({
    x: Math.round((r.left + scrollX) * 100) / 100,
    y: Math.round((r.top + scrollY) * 100) / 100,
    w: Math.round(r.width * 100) / 100,
    h: Math.round(r.height * 100) / 100,
  });

  const pickStyle = (cs) => {
    const out = {};
    for (const p of STYLE_PROPS) {
      const v = cs[p];
      if (!DEFAULTS.has(v) && !(p === "zIndex" && v === "auto")) out[p] = v;
    }
    // where a sticky / fixed element is stuck (needed to place it when a scroll area is expanded)
    if (cs.position === "sticky" || cs.position === "fixed") for (const [k, p] of [["stickTop", "top"], ["stickBottom", "bottom"]]) if (cs[p] !== "auto") out[k] = cs[p];
    // code editors overlay an invisible textarea; its text is drawn elsewhere
    if (cs.webkitTextFillColor === "rgba(0, 0, 0, 0)") out.textFillTransparent = "1";
    return out;
  };

  const pickAttrs = (el) => {
    const out = {};
    for (const a of el.attributes) {
      if (a.name.startsWith("aria-") || ATTR_KEEP.has(a.name)) out[a.name] = a.value;
    }
    if (el.tagName === "IMG") out.src = el.currentSrc?.startsWith("data:") ? "data:(inline)" : (el.currentSrc || "").slice(0, 300);
    if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) && el.type !== "password") out.value = el.value;
    if (el.tagName === "INPUT" && ["checkbox", "radio"].includes(el.type)) out.checked = String(el.checked);
    return out;
  };

  const reactNames = (el) => {
    const k = Object.keys(el).find((x) => x.startsWith("__reactFiber$"));
    if (!k) return undefined;
    const names = [];
    for (let f = el[k]; f && names.length < 3; f = f.return) {
      if (typeof f.type === "function") names.push(f.type.displayName || f.type.name);
    }
    return names.length ? names : undefined;
  };

  const textNode = (tn, parentStyle) => {
    const text = clean(tn.nodeValue);
    if (!text) return null;
    const range = document.createRange();
    range.selectNodeContents(tn);
    const r = range.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return { type: "text", text, box: box(r), lines: range.getClientRects().length, style: parentStyle };
  };

  // a text node that wraps (or starts mid-line after an inline chip) becomes one run per visual line
  const textNodes = (tn, parentStyle) => {
    const t = textNode(tn, parentStyle);
    if (!t) return [];
    if (t.lines <= 1) return [t];
    const raw = tn.nodeValue, rg = document.createRange(), segs = [];
    let cur = null;
    for (let i = 0; i < raw.length; i++) {
      rg.setStart(tn, i); rg.setEnd(tn, i + 1);
      const rc = rg.getClientRects()[0];
      if (!rc || rc.width === 0) { if (cur) cur.text += raw[i]; continue; }
      if (!cur || rc.top >= cur.top + rc.height * 0.5) { cur = { text: "", left: rc.left, top: rc.top, right: rc.right, bottom: rc.bottom }; segs.push(cur); }
      cur.text += raw[i];
      cur.left = Math.min(cur.left, rc.left); cur.right = Math.max(cur.right, rc.right); cur.bottom = Math.max(cur.bottom, rc.bottom);
    }
    return segs.map((s) => ({ type: "text", text: clean(s.text), box: box({ left: s.left, top: s.top, width: s.right - s.left, height: s.bottom - s.top }), lines: 1, style: parentStyle })).filter((s) => s.text);
  };

  // ::before / ::after that paint something (lines, dots, bars) become synthetic boxes; position is estimated from the host
  const pseudoNode = (el, which, hcs, hr) => {
    const p = getComputedStyle(el, which), c = p.content;
    if (!c || c === "none" || c === "normal" || p.display === "none") return null;
    const f = (k) => parseFloat(p[k]) || 0;
    const bw = ["Top", "Right", "Bottom", "Left"].map((k) => (p["border" + k + "Style"] === "none" ? 0 : f("border" + k + "Width")));
    const painted = p.backgroundColor !== "rgba(0, 0, 0, 0)" || bw.some((x) => x > 0) || p.boxShadow !== "none";
    if (!painted) return null;
    const bb = p.boxSizing === "border-box";
    const w = bb ? f("width") : f("width") + f("paddingLeft") + f("paddingRight") + bw[1] + bw[3];
    const h = bb ? f("height") : f("height") + f("paddingTop") + f("paddingBottom") + bw[0] + bw[2];
    if (w <= 0 || h <= 0) return null;
    const hp = (k) => parseFloat(hcs[k]) || 0;
    let left, top;
    if (p.position === "absolute" || p.position === "fixed") {
      left = p.left !== "auto" ? hr.left + hp("borderLeftWidth") + f("left") : p.right !== "auto" ? hr.right - hp("borderRightWidth") - f("right") - w : hr.left;
      top = p.top !== "auto" ? hr.top + hp("borderTopWidth") + f("top") : p.bottom !== "auto" ? hr.bottom - hp("borderBottomWidth") - f("bottom") - h : hr.top;
    } else {
      left = which === "::before" ? hr.left + hp("borderLeftWidth") + hp("paddingLeft") : hr.right - hp("borderRightWidth") - hp("paddingRight") - w;
      top = /flex/.test(hcs.display) && hcs.alignItems !== "flex-start" && hcs.alignItems !== "normal" && hcs.alignItems !== "stretch" ? hr.top + (hr.height - h) / 2 : hr.top + hp("borderTopWidth") + hp("paddingTop");
    }
    return { type: "element", id: ++seq, tag: "pseudo" + which.replace("::", "-"), box: box({ left, top, width: w, height: h }), style: pickStyle(p), attrs: {}, children: [] };
  };

  // images: <img> and CSS background-image url(...) are fetched once and embedded (small ones only)
  const media = new Map();
  const fetchMedia = async (url) => {
    try {
      const blob = await (await fetch(url, { credentials: "include" })).blob();
      if (blob.size > 400 * 1024) return null;
      if (/svg/.test(blob.type) || /\.svg(\?|$)/.test(url)) return { svg: await blob.text() };
      const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(blob); });
      return { data: data.split(",")[1], mime: blob.type };
    } catch (e) { return null; }
  };
  const loadMedia = async () => {
    const cache = new Map();
    const get = (u) => { if (!cache.has(u)) cache.set(u, fetchMedia(u)); return cache.get(u); };
    for (const el of document.querySelectorAll("*")) {
      if (SKIP_TAGS.has(el.tagName) || el instanceof SVGElement) continue;
      if (el.tagName === "IMG" && el.currentSrc) { const m = await get(el.currentSrc); if (m) media.set(el, { img: m }); continue; }
      const cs = getComputedStyle(el), mm = cs.backgroundImage && cs.backgroundImage.match(/url\(["']?([^"')]+)["']?\)/);
      if (mm) { const m = await get(new URL(mm[1], location.href).href); if (m) media.set(el, { bg: m, size: cs.backgroundSize }); }
    }
  };

  const cancelled = () => document.documentElement.dataset.c2fCancel === "1";
  const walk = (el) => {
    if (SKIP_TAGS.has(el.tagName) || (el.id && el.id.startsWith("c2f-"))) return null;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return null;
    const r = el.getBoundingClientRect();
    const node = {
      type: "element",
      id: ++seq,
      tag: el.tagName.toLowerCase(),
      box: box(r),
      style: pickStyle(cs),
      attrs: pickAttrs(el),
    };
    const md = media.get(el);
    if (md && md.img) { node.image = md.img; node.objectFit = cs.objectFit; }
    if (md && md.bg) { node.bgImage = md.bg; node.bgSize = md.size; }
    const rn = reactNames(el);
    if (rn) node.react = rn;
    ids.set(el, node.id);
    if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) node.scroll = { w: el.scrollWidth, h: el.scrollHeight, clientW: el.clientWidth, clientH: el.clientHeight, top: el.scrollTop, left: el.scrollLeft };
    if (el instanceof SVGElement && node.tag === "svg") {
      node.svg = el.outerHTML.slice(0, 20000);
      return node;
    }
    node.children = [];
    for (const c of el.childNodes) {
      if (c.nodeType === 1) {
        const n = walk(c);
        if (n) node.children.push(n);
      } else if (c.nodeType === 3) {
        node.children.push(...textNodes(c, node.style));
      }
    }
    if (!(el instanceof SVGElement)) {
      const b = pseudoNode(el, "::before", cs, r), a = pseudoNode(el, "::after", cs, r);
      if (b) node.children.unshift(b);
      if (a) node.children.push(a);
    }
    if (!node.children.length && r.width === 0 && r.height === 0) return null;
    return node;
  };

  const textOfIds = (list) =>
    (list || "")
      .split(/\s+/)
      .map((i) => clean(document.getElementById(i)?.textContent))
      .filter(Boolean)
      .join(" ");

  const labelFor = (el) => {
    const byIds = textOfIds(el.getAttribute("aria-labelledby"));
    if (byIds) return { text: byIds };
    const aria = el.getAttribute("aria-label");
    if (aria) return { text: clean(aria) };
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) return { text: clean(l.textContent) };
    }
    const wrap = el.closest("label");
    if (wrap) return { text: clean(wrap.textContent) };
    let p = el;
    for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
      const prev = p.previousElementSibling;
      const t = prev && clean(prev.textContent);
      if (t && t.length < 80 && !prev.querySelector("input,select,textarea")) return { text: t, guessed: true };
    }
    return { text: null };
  };

  const readOptions = (list) => {
    let nodes = [...list.querySelectorAll(OPTION_SEL)];
    if (!nodes.length) nodes = [...list.querySelectorAll("li")];
    // name is the first text part; badges / units / ids next to it are kept apart as detail
    const parts = (o) => [...o.children].map((c) => clean(c.textContent)).filter(Boolean);
    return nodes.map((o) => ({
      label: parts(o).length >= 2 ? parts(o)[0] : clean(o.textContent),
      detail: parts(o).length >= 2 ? parts(o).slice(1).join(" · ") : undefined,
      value: o.getAttribute("data-value") ?? o.getAttribute("value") ?? undefined,
      selected: o.getAttribute("aria-selected") === "true" || o.getAttribute("aria-checked") === "true",
      disabled: o.getAttribute("aria-disabled") === "true" || o.hasAttribute("disabled"),
    }));
  };

  const seenPopups = new Set();
  const harvestDropdown = async (trigger) => {
    const before = new Set(document.querySelectorAll(LIST_SEL));
    const wasOpen = trigger.getAttribute("aria-expanded") === "true";
    if (!wasOpen) trigger.click();
    await sleep(SETTLE_MS);
    const cid = trigger.getAttribute("aria-controls");
    let list = cid ? document.getElementById(cid) : null;
    if (!list) list = [...document.querySelectorAll(LIST_SEL)].find((n) => !before.has(n));
    if (!list && wasOpen) list = document.querySelector(LIST_SEL);
    let options = null, popup = null;
    if (list) {
      const all = new Map();
      const add = () => readOptions(list).forEach((o) => all.set(`${o.label}|${o.detail ?? ""}|${o.value ?? ""}`, o));
      const startTop = list.scrollTop;
      list.scrollTop = 0;
      await sleep(30);
      for (let i = 0; i < MAX_SCROLL_STEPS; i++) {
        add();
        if (list.scrollTop + list.clientHeight >= list.scrollHeight - 1) break;
        list.scrollTop += Math.max(list.clientHeight - 20, 40);
        await sleep(30);
      }
      list.scrollTop = startTop;
      options = [...all.values()];
      // also keep the opened list as a mini-scene so it can be drawn like in the app (one per distinct list)
      const key = options.map((o) => o.label).join("|");
      if (!seenPopups.has(key)) {
        seenPopups.add(key);
        let surface = list;
        for (let e = list, i = 0; e && i < 4; e = e.parentElement, i++) {
          const pcs = getComputedStyle(e);
          if (pcs.boxShadow !== "none" || (parseFloat(pcs.borderTopWidth) > 0 && pcs.borderTopStyle !== "none")) { surface = e; break; }
        }
        popup = walk(surface);
      }
    }
    if (!wasOpen) {
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: false }));
      await sleep(SETTLE_MS);
      if (trigger.getAttribute("aria-expanded") === "true") {
        trigger.click();
        await sleep(SETTLE_MS);
      }
    }
    return { options, popup };
  };

  // when a modal is open, only its controls are touched: clicking or pressing Escape elsewhere would close it
  const visible = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const modal = [...document.querySelectorAll("[role=dialog],[aria-modal=true],dialog[open]")].filter(visible).pop() || null;
  const collectControls = async () => {
    const controls = [];
    const doneGroups = new Set();
    const sel = [
      "input", "textarea", "select", "[role=combobox]", "[role=checkbox]", "[role=radio]", "[role=switch]",
      "[aria-haspopup]:not([aria-haspopup=false])",
    ].join(",");
    for (const el of document.querySelectorAll(sel)) {
      if (cancelled()) break;
      const nodeId = ids.get(el);
      if (!nodeId) continue;
      const type = (el.getAttribute("type") || "").toLowerCase();
      const role = el.getAttribute("role");
      if (el.tagName === "INPUT" && ["hidden", "submit", "button", "image", "reset"].includes(type)) continue;
      const lbl = labelFor(el);
      const describedBy = textOfIds(el.getAttribute("aria-describedby"));
      const invalid = el.getAttribute("aria-invalid") === "true";
      const base = {
        nodeId,
        label: lbl.text,
        labelGuessed: lbl.guessed || undefined,
        name: el.getAttribute("name") || undefined,
        disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true",
        required: !!el.required || el.getAttribute("aria-required") === "true" || /\*\s*$/.test(lbl.text || ""),
        invalid,
        error: invalid ? describedBy || undefined : undefined,
        hint: !invalid ? describedBy || undefined : undefined,
      };

      if (el.tagName === "SELECT") {
        controls.push({
          ...base, kind: "select-native",
          options: [...el.options].map((o) => ({ label: clean(o.textContent), value: o.value, selected: o.selected, disabled: o.disabled })),
        });
      } else if (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !["checkbox", "radio", "file"].includes(type) && role !== "combobox" && !el.hasAttribute("aria-haspopup"))) {
        controls.push({
          ...base, kind: el.tagName === "TEXTAREA" ? "textarea" : "text", inputType: type || "text",
          placeholder: el.placeholder || undefined, value: type === "password" ? undefined : el.value,
        });
      } else if (type === "file") {
        controls.push({ ...base, kind: "file" });
      } else if (type === "radio" || role === "radio") {
        const group = el.closest("[role=radiogroup]");
        const key = type === "radio" ? `n:${el.name}` : group ? `g:${ids.get(group)}` : `s:${nodeId}`;
        if (doneGroups.has(key)) continue;
        doneGroups.add(key);
        const members = type === "radio"
          ? [...document.querySelectorAll(`input[type=radio][name="${CSS.escape(el.name)}"]`)]
          : [...(group || el.parentElement).querySelectorAll("[role=radio]")];
        const legend = el.closest("fieldset")?.querySelector("legend");
        controls.push({
          ...base, kind: "radio-group", label: legend ? clean(legend.textContent) : (group && labelFor(group).text) || base.label,
          options: members.map((m) => ({
            label: labelFor(m).text, value: m.value || m.getAttribute("data-value") || undefined,
            selected: m.checked ?? m.getAttribute("aria-checked") === "true", disabled: !!m.disabled || m.getAttribute("aria-disabled") === "true",
          })),
        });
      } else if (type === "checkbox" || role === "checkbox" || role === "switch") {
        controls.push({
          ...base, kind: role === "switch" ? "switch" : "checkbox",
          checked: el.checked ?? el.getAttribute("aria-checked") === "true", indeterminate: !!el.indeterminate || el.getAttribute("aria-checked") === "mixed",
        });
      } else {
        const c = { ...base, kind: "dropdown", popup: el.getAttribute("aria-haspopup") || "combobox", currentText: clean(el.value || el.textContent) };
        if (OPEN_DROPDOWNS && !base.disabled && (!modal || modal.contains(el))) { const h = await harvestDropdown(el); c.options = h.options; if (h.popup) c.popupTree = h.popup; }
        controls.push(c);
      }
    }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    return controls;
  };

  await loadMedia();
  const root = walk(document.body);
  const controls = await collectControls();

  // buttons that open a panel / modal (Filter, Edit column): open, keep what appeared as its own frame, close again
  const shown = (e) => e.isConnected && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
  const harvestPanels = async () => {
    const found = [];
    const triggers = [...document.querySelectorAll("button,[role=button]")].filter((b) => {
      if (b.disabled || !shown(b) || b.getAttribute("role") === "combobox" || b.hasAttribute("aria-haspopup") || b.closest("nav,aside,[role=navigation],table")) return false;
      const t = clean(b.textContent).toLowerCase();
      return b.hasAttribute("aria-expanded") || OPENERS.some((o) => o.toLowerCase() === t);
    });
    for (const trg of triggers) {
      if (cancelled()) break;
      if (trg.getAttribute("aria-expanded") === "true") continue;
      const before = new Set(document.querySelectorAll("body *"));
      trg.click();
      await sleep(700);
      const added = [...document.querySelectorAll("body *")].filter((e) => !before.has(e));
      const big = (e) => { const r = e.getBoundingClientRect(); return r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9; };
      let surface = added.find((e) => !added.includes(e.parentElement) && e.getBoundingClientRect().width > 40 && e.getBoundingClientRect().height > 40);
      if (surface && big(surface)) surface = [...surface.querySelectorAll("*")].find((e) => { const r = e.getBoundingClientRect(); return !big(e) && r.width > 150 && r.height > 100; }) || null;
      const floating = (e) => { for (let i = 0; e && i < 5; e = e.parentElement, i++) if (/fixed|absolute/.test(getComputedStyle(e).position)) return true; return false; };
      if (surface && !floating(surface)) surface = null;
      if (surface) found.push({ label: clean(trg.textContent) || trg.getAttribute("aria-label") || "panel", tree: walk(surface), items: [...new Set([...surface.querySelectorAll("*")].filter((e) => !e.children.length && !e.closest("button")).map((e) => clean(e.textContent)).filter(Boolean))] });
      // close it again, the way a user would
      if (trg.getAttribute("aria-expanded") === "true") { trg.click(); await sleep(300); }
      if (added.some(shown)) { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await sleep(400); }
      if (added.some(shown)) {
        const x = added.flatMap((e) => [...e.querySelectorAll("button,[role=button]")]).find((q) => /^(cancel|close|×|x)$/i.test(clean(q.textContent)) || /close/i.test(q.getAttribute("aria-label") || ""));
        if (x) { x.click(); await sleep(400); }
      }
    }
    return found;
  };
  const panels = OPEN_DROPDOWNS && !modal ? await harvestPanels() : [];
  const scene = {
    schema: "scene-v0",
    meta: {
      url: location.origin + location.pathname, title: document.title, modalId: modal ? ids.get(modal) || null : null, capturedAt: new Date().toISOString(),
      viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
      document: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight },
      openDropdowns: OPEN_DROPDOWNS,
    },
    root,
    controls,
    panels,
  };
  window.__scene = scene;

  const byKind = {};
  controls.forEach((c) => (byKind[c.kind] = (byKind[c.kind] || 0) + 1));
  console.log(`scene captured: ${seq} elements, ${controls.length} controls`, byKind);
  console.table(controls.filter((c) => c.options).map((c) => ({ label: c.label, kind: c.kind, options: c.options.length })));

  if (!window.__CAPTURE_NO_DOWNLOAD) {
    const slug = location.pathname.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || "page";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(scene)], { type: "application/json" }));
    a.download = `scene-${slug}-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  return scene;
})();
