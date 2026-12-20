// Floating panel: Capture / Record flow, a strip of captured frames, one Export button.
(() => {
  document.documentElement.dataset.c2f = "started";
  if (window.top !== window || document.getElementById("c2f-host")) return;
  const KEY = "c2f";
  const VER = "0.4.1";
  let st = { flow: "flow", recording: false, min: false, pos: null, opts: { vertical: true, horizontal: false, sample: true, dropdowns: true, allOptions: true, pinned: true, modalOnly: false } };
  let busy = false, cancelled = false;

  // blur + Cancel while the extension works on its own, so the user's clicks and keys cannot disturb it
  const blk = document.createElement("div");
  blk.id = "c2f-block";
  blk.style.cssText = "position:fixed;inset:0;z-index:2147483646;display:none;";
  const bs = blk.attachShadow({ mode: "open" });
  bs.innerHTML = `<style>.v{position:fixed;inset:0;backdrop-filter:blur(3px);background:#0b1b4a22;cursor:progress}
    .b{position:fixed;top:0;left:50%;transform:translateX(-50%);background:#111;color:#fff;font:13px system-ui,sans-serif;padding:8px 14px;border-radius:0 0 10px 10px;display:flex;gap:12px;align-items:center;box-shadow:0 4px 20px #0006}
    .b button{border:0;border-radius:6px;padding:5px 12px;font:inherit;font-weight:600;cursor:pointer;background:#e5484d;color:#fff}</style>
    <div class="v" id="v"></div><div class="b"><span>Capturing… please wait</span><button id="x">Cancel</button></div>`;
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "contextmenu", "touchstart", "touchend"].forEach((t) => bs.getElementById("v").addEventListener(t, stop));
  bs.getElementById("v").addEventListener("wheel", stop, { passive: false });
  const doCancel = () => { cancelled = true; document.documentElement.dataset.c2fCancel = "1"; bs.getElementById("x").textContent = "Cancelling…"; };
  const keyBlock = (e) => { if (!e.isTrusted) return; if (e.key === "Escape") doCancel(); stop(e); };
  const block = (on) => {
    blk.style.display = on ? "" : "none";
    ["keydown", "keyup", "keypress"].forEach((t) => (on ? window.addEventListener(t, keyBlock, true) : window.removeEventListener(t, keyBlock, true)));
    if (on) bs.getElementById("x").textContent = "Cancel";
  };
  bs.getElementById("x").onclick = doCancel;
  chrome.runtime.onMessage.addListener((m) => { if (m && m.type === "c2f-shot-done") blk.style.opacity = ""; });

  const host = document.createElement("div");
  host.id = "c2f-host";
  host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    .p{font:13px system-ui,sans-serif;background:#111;color:#fff;border-radius:10px;padding:10px;width:300px;box-shadow:0 4px 20px #0006}
    input,select{width:100%;box-sizing:border-box;margin:3px 0;padding:5px;border-radius:5px;border:0;font:inherit}
    button{width:100%;margin:3px 0;padding:7px;border:0;border-radius:6px;font:inherit;font-weight:600;cursor:pointer}
    .cap{background:#0d99ff;color:#fff}.rec{background:#333;color:#fff}.rec.on{background:#e5484d}.exp{background:#fff;color:#111}.clr{background:none;color:#aaa;font-weight:400;padding:2px}
    .s{font-size:12px;opacity:.8;min-height:16px}
    .strip{display:flex;gap:6px;overflow-x:auto;padding:6px 0}
    .f{position:relative;flex:0 0 auto;width:84px}
    .f img{width:84px;border-radius:4px;display:block;border:1px solid #444}
    .f b{position:absolute;left:3px;top:3px;background:#000b;border-radius:3px;padding:0 4px;font-size:11px}
    .f i{position:absolute;right:3px;top:3px;background:#000b;border-radius:3px;padding:0 5px;font-size:12px;font-style:normal;cursor:pointer}
    .f span{display:block;font-size:10px;opacity:.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .hd{display:flex;align-items:center;justify-content:space-between;cursor:move;user-select:none;margin:-4px -2px 4px;font-weight:600;font-size:12px;opacity:.85}
    .hd button{width:auto;margin:0;padding:0 8px;background:#333;color:#fff;font-size:14px}
    .body.hide{display:none}
    .o{margin:4px 0}.o label{display:block;font-size:12px;margin:2px 0}.o input{width:auto;margin:0 6px 0 0;vertical-align:middle}
  </style><div class="p"><div class="hd" id="hd"><span id="ttl">⠿ Code to Figma</span><button id="mn">–</button></div><div class="body" id="bd">
    <input id="flow" placeholder="Flow name">
    <input id="name" placeholder="Frame name (optional)">
    <div class="o"><label><input type="checkbox" id="ov"> Scroll vertically (forms)</label><label><input type="checkbox" id="oh"> Scroll horizontally (wide tables)</label><label><input type="checkbox" id="os"> Sample long lists (few rows)</label><label><input type="checkbox" id="om"> Only the open modal (no page behind)</label><label><input type="checkbox" id="op"> Keep pinned columns pinned</label><label><input type="checkbox" id="oa"> List every dropdown / filter option</label><label><input type="checkbox" id="od"> Open dropdowns &amp; panels (Filter, Edit column)</label></div>
    <button class="cap" id="cap">Capture this state</button>
    <button class="rec" id="rec">Record flow</button>
    <div class="strip" id="strip"></div>
    <button class="exp" id="exp">Export</button>
    <button class="clr" id="clr">Clear all frames</button>
    <div class="s" id="s"></div></div></div>`;
  const $ = (id) => root.getElementById(id);
  const status = (t) => { $("s").textContent = t; };
  const save = () => chrome.storage.local.set({ [KEY]: st });
  let frames = [];
  const place = () => {
    if (!st.pos) return;
    host.style.left = Math.max(0, Math.min(st.pos.x, innerWidth - 60)) + "px";
    host.style.top = Math.max(0, Math.min(st.pos.y, innerHeight - 40)) + "px";
    host.style.right = host.style.bottom = "auto";
  };
  $("mn").onclick = () => { st.min = !st.min; save(); paint(); };
  $("hd").onpointerdown = (e) => {
    if (e.target.id === "mn") return;
    const b = host.getBoundingClientRect(), dx = e.clientX - b.left, dy = e.clientY - b.top;
    $("hd").setPointerCapture(e.pointerId);
    $("hd").onpointermove = (m) => { st.pos = { x: m.clientX - dx, y: m.clientY - dy }; place(); };
    $("hd").onpointerup = () => { $("hd").onpointermove = null; save(); };
  };

  const paint = () => {
    $("flow").value = st.flow;
    $("ov").checked = st.opts.vertical; $("oh").checked = st.opts.horizontal; $("os").checked = st.opts.sample; $("od").checked = st.opts.dropdowns; $("oa").checked = st.opts.allOptions; $("op").checked = st.opts.pinned; $("om").checked = st.opts.modalOnly;
    $("bd").classList.toggle("hide", st.min); $("mn").textContent = st.min ? "+" : "–";
    $("ttl").textContent = "⠿ Code to Figma v" + VER + (st.min ? ` · ${frames.length} frame${frames.length === 1 ? "" : "s"}${st.recording ? " · REC" : ""}` : "");
    place();
    $("rec").textContent = st.recording ? "Recording… (click to stop)" : "Record flow";
    $("rec").classList.toggle("on", st.recording);
    $("strip").innerHTML = frames.map((f, i) => `<div class="f"><img src="${f.thumb}"><b>${i + 1}</b><i data-id="${f.id}">×</i><span>${f.name.replace(/</g, "&lt;")}</span></div>`).join("");
    $("exp").textContent = frames.length ? `Export ${frames.length} frame${frames.length > 1 ? "s" : ""}` : "Export (nothing captured)";
    $("exp").disabled = !frames.length;
    root.querySelectorAll(".f i").forEach((x) => (x.onclick = () => removeFrame(x.dataset.id)));
  };
  const loadMeta = async () => { frames = ((await chrome.storage.local.get("c2fMeta")).c2fMeta || { frames: [] }).frames; paint(); };
  chrome.storage.onChanged.addListener((ch) => { if (ch.c2fMeta) { frames = ch.c2fMeta.newValue ? ch.c2fMeta.newValue.frames : []; paint(); } });

  async function removeFrame(id) {
    const { c2fMeta = { frames: [] } } = await chrome.storage.local.get("c2fMeta");
    c2fMeta.frames = c2fMeta.frames.filter((f) => f.id !== id);
    await chrome.storage.local.remove("f:" + id); await chrome.storage.local.set({ c2fMeta });
  }

  async function capture(name) {
    if (busy) return;
    busy = true; cancelled = false; delete document.documentElement.dataset.c2fCancel; status("Capturing…");
    host.style.display = "none"; blk.style.opacity = "0"; block(true);
    await new Promise((r) => setTimeout(r, 80));
    let r = null;
    try {
      r = await chrome.runtime.sendMessage({ type: "capture", name: `${name}`, cfg: "auto", opts: st.opts });
      status(r && r.error ? "Failed: " + r.error : `Captured #${r.n} (${r.kb} KB)${r.info ? " · " + r.info : ""}`);
    } catch (e) { status("Failed: " + e.message); }
    block(false); blk.style.opacity = "";
    if (cancelled && r && !r.error) {
      const { c2fMeta = { frames: [] } } = await chrome.storage.local.get("c2fMeta");
      const last = c2fMeta.frames[c2fMeta.frames.length - 1];
      if (last) await removeFrame(last.id);
      status("Cancelled. This frame was not kept.");
    }
    host.style.display = ""; busy = false;
  }

  // wait until the DOM stops changing; resolves false if nothing changed at all
  function settle({ firstMs = 1200, quietMs = 800, maxMs = 6000 } = {}) {
    return new Promise((resolve) => {
      const url0 = location.href; let changed = false, timer = null;
      const mo = new MutationObserver(() => { changed = true; arm(quietMs); });
      const done = () => { mo.disconnect(); resolve(changed || location.href !== url0); };
      const arm = (ms) => { clearTimeout(timer); timer = setTimeout(done, ms); };
      mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      arm(firstMs); setTimeout(done, maxMs);
    });
  }

  const labelOf = (el) => {
    const e = el.closest("button,a,[role=button],[role=tab],[role=menuitem],label,input") || el;
    return (e.getAttribute("aria-label") || e.textContent || e.value || e.tagName).trim().replace(/\s+/g, " ").slice(0, 30);
  };

  document.addEventListener("click", async (ev) => {
    if (!st.recording || ev.composedPath().includes(host) || ev.composedPath().includes(blk) || busy) return;
    const label = labelOf(ev.target);
    cancelled = false; delete document.documentElement.dataset.c2fCancel;
    blk.style.opacity = ""; block(true);
    const changed = await settle();
    if (cancelled) { block(false); status("Cancelled."); return; }
    if (changed) await capture("after " + label); else block(false);
  }, true);

  let leftTab = false;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && st.recording) leftTab = true;
    else if (!document.hidden && leftTab) { leftTab = false; status("You switched tabs while recording. Nothing done elsewhere was recorded."); }
  });
  $("cap").onclick = () => capture($("name").value.trim() || "state");
  $("rec").onclick = async () => {
    st.flow = $("flow").value.trim() || "flow"; st.recording = !st.recording; if (st.recording) st.origin = location.origin; save(); paint();
    if (st.recording) { await capture("start"); status("Recording: click through the flow, then press Export"); } else status("Stopped. Press Export to download all frames as one file.");
  };
  for (const [id, k] of [["ov", "vertical"], ["oh", "horizontal"], ["os", "sample"], ["od", "dropdowns"], ["oa", "allOptions"], ["op", "pinned"], ["om", "modalOnly"]]) $(id).onchange = () => { st.opts[k] = $(id).checked; save(); };
  $("flow").onchange = () => { st.flow = $("flow").value.trim() || "flow"; save(); };
  $("clr").onclick = async () => { const keys = frames.map((f) => "f:" + f.id); await chrome.storage.local.remove(keys); await chrome.storage.local.set({ c2fMeta: { frames: [] } }); status("Cleared."); };
  $("exp").onclick = async () => {
    status("Exporting…");
    const got = await chrome.storage.local.get(frames.map((f) => "f:" + f.id));
    const list = frames.map((f, i) => { const d = JSON.parse(got["f:" + f.id]); d.frame.name = `${String(i + 1).padStart(2, "0")} ${f.name}`; return d; });
    const blob = new Blob([JSON.stringify({ schema: "figma-flow-v0", name: st.flow, frames: list })], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${st.flow.replace(/[^a-z0-9-_]+/gi, "-")}.figma-flow.json`;
    document.body.appendChild(a); a.click(); a.remove();
    status(`Exported ${list.length} frames: ${a.download}`);
  };

  chrome.storage.local.get(KEY).then(async (v) => {
    if (v[KEY]) st = { ...st, ...v[KEY], opts: { ...st.opts, ...(v[KEY].opts || {}) } };
    document.body.appendChild(host); document.body.appendChild(blk); await loadMeta();
    if (st.recording && st.origin && st.origin !== location.origin) { st.recording = false; save(); paint(); status("Recording stopped: you left " + st.origin); return; }
    if (st.recording && frames.length) settle({ firstMs: 1500 }).then(() => capture("page " + (document.title || location.pathname).slice(0, 25)));
  });
})();
