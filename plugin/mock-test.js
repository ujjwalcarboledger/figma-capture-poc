// Dry run of plugin/code.js against a fake Figma API (catches logic errors, not API semantics).
const fs = require("fs");
class N { constructor(t) { this.type = t; this.children = []; this.width = 100; this.height = 20; this.x = 0; this.y = 0; }
  appendChild(c) { this.children.push(c); } resize(w, h) { this.width = w; this.height = h; } async setTextStyleIdAsync() {} }
const pages = [new N("PAGE")]; pages[0].children = [];
const figma = {
  currentPage: pages[0], variables: { createVariableCollection: () => ({ modes: [{ modeId: "m" }] }), createVariable: () => ({ setValueForMode() {} }), setBoundVariableForPaint: (p) => ({ ...p, boundVariables: { color: 1 } }) },
  listAvailableFontsAsync: async () => ["Inter:Regular", "Inter:SemiBold", "Inter:Bold", "Roboto:Regular", "Roboto:Medium", "Roboto Mono:Regular"].map((s) => ({ fontName: { family: s.split(":")[0], style: s.split(":")[1] } })),
  loadFontAsync: async () => {}, setCurrentPageAsync: async () => {}, getNodeByIdAsync: async () => null,
  createPage: () => { if (process.env.LIMIT) throw new Error("Starter plan only comes with 3 pages"); const p = new N("PAGE"); pages.push(p); return p; },
  createFrame: () => new N("FRAME"), createText: () => { const t = new N("TEXT"); t.characters = ""; return t; }, createAutoLayout: undefined,
  createTextStyle: () => ({}), createNodeFromSvg: (s) => { if (!/<svg/.test(s)) throw new Error("bad"); return new N("FRAME"); },
};
global.figma = figma;
const src = fs.readFileSync(__dirname + "/code.js", "utf8") + "\nmodule.exports = importScene;";
const m = { exports: {} }; new Function("module", "figma", "__html__", src.replace("typeof __html__", "typeof undefined"))(m, figma);
(async () => {
  for (const f of process.argv.slice(2)) {
    const d = JSON.parse(fs.readFileSync(f, "utf8"));
    const t0 = Date.now(); const r = await m.exports(d);
    console.log(f.split("/").pop(), JSON.stringify(r), (Date.now() - t0) + "ms");
  }
})().catch((e) => { console.error("FAIL", e.stack); process.exit(1); });
