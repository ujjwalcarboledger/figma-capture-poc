// Captures the tab, converts it (map.js) and stores the result. Export happens from the page panel.
importScripts("map.js", "configs.js");

const pickConfig = (sel, url) => (sel === "generic" ? CONFIGS.generic : sel === "smartbalance" || /smartbalance|localhost:3000/.test(url) ? CONFIGS.smartbalance || CONFIGS.generic : CONFIGS.generic);

async function thumbOf(dataUrl) {
  const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const w = 220, h = Math.round((bmp.height / bmp.width) * w);
  const c = new OffscreenCanvas(w, h);
  c.getContext("2d").drawImage(bmp, 0, 0, w, h);
  const buf = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.6 })).arrayBuffer());
  let s = ""; for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode(...buf.subarray(i, i + 8192));
  return "data:image/jpeg;base64," + btoa(s);
}

// Chrome/Edge now and then refuse the first script call with 'Cannot access contents of the page'; retrying a few times fixes it
const retry = async (fn) => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= 3) throw e; await new Promise((r) => setTimeout(r, 700 * (i + 1))); } } };

async function capture(tab, { name, cfg, opts }) {
  const shot = await retry(() => chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 60 }));
  const t = { tabId: tab.id };
  chrome.tabs.sendMessage(tab.id, { type: "c2f-shot-done" }).catch(() => {});
  const config = pickConfig(cfg, tab.url);
  await retry(() => chrome.scripting.executeScript({ target: t, world: "MAIN", args: [(opts && opts.dropdowns) !== false, config.openers || []], func: (open, openers) => { window.__CAPTURE_NO_DOWNLOAD = true; window.__C2F_OPEN = open; window.__C2F_OPENERS = openers; } }));
  await retry(() => chrome.scripting.executeScript({ target: t, world: "MAIN", files: ["capture.js"] }));
  const [r] = await retry(() => chrome.scripting.executeScript({ target: t, world: "MAIN", func: () => window.__captureDone.then((s) => JSON.stringify(s)) }));
  if (!r || !r.result) throw new Error("capture returned nothing");
  const { out, logs } = mapScene(JSON.parse(r.result), config, opts);
  const id = Date.now().toString(36);
  const json = JSON.stringify(out);
  const { c2fMeta = { frames: [] } } = await chrome.storage.local.get("c2fMeta");
  c2fMeta.frames.push({ id, name, thumb: await thumbOf(shot) });
  await chrome.storage.local.set({ ["f:" + id]: json, c2fMeta });
  return { n: c2fMeta.frames.length, kb: Math.round(json.length / 1024), info: logs.filter((l) => /sampled|warning|expanded|modal only/.test(l)).join("; ") };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type !== "capture" || !sender.tab) return;
  capture(sender.tab, msg).then(reply, (e) => reply({ error: e.message }));
  return true;
});
