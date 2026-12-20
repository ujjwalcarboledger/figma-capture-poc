// Refreshes extension/ from the sources: capture.js, map.js and the configs.
// Put an optional product config (e.g. smartbalance.config.json) next to this file to bundle it too.
const fs = require("fs"), path = require("path");
const ext = path.join(__dirname, "extension");
fs.copyFileSync(path.join(__dirname, "capture.js"), path.join(ext, "capture.js"));
fs.copyFileSync(path.join(__dirname, "map.js"), path.join(ext, "map.js"));
const configs = {};
for (const f of fs.readdirSync(__dirname).filter((x) => x.endsWith(".config.json"))) configs[f.replace(".config.json", "")] = JSON.parse(fs.readFileSync(path.join(__dirname, f), "utf8"));
fs.writeFileSync(path.join(ext, "configs.js"), "const CONFIGS = " + JSON.stringify(configs) + ";\n");
console.log("extension refreshed with configs:", Object.keys(configs).join(", "));
