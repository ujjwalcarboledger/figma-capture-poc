# Code to Figma Capture (POC)

Turns a live web page into an editable, structured Figma frame: real text, colours, spacing, dropdown options and scroll areas, instead of a flat screenshot.

Two parts:
- **`extension/`** – a Chrome/Edge extension. Open the page, click **Capture this state** (or **Record flow** and click through), then **Export**. You get one `.figma-flow.json` file.
- **`plugin/`** – a Figma plugin. Import the file and it builds one frame per captured state.

## Install (no store needed)

1. Download this repo (green **Code** button → **Download ZIP**) and unzip it.
2. **Extension:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, pick the `extension/` folder. Reload the extension after you update the files; the panel title shows the version.
3. **Figma plugin:** in the Figma **desktop** app, go to **Plugins → Development → Import plugin from manifest…** and pick `plugin/manifest.json`.

## Use

1. Open the page and put it in the state you want. A 1440px-wide window gives the best layout.
2. In the panel on the page: type a flow name, click **Capture this state**. For a click-through, press **Record flow**, then use the page; each click captures the new screen. The page is blurred while a capture runs; **Cancel** (or Esc) drops that frame.
3. Click **Export**, a `.figma-flow.json` downloads.
4. In Figma: **Plugins → Development → Code to Figma (POC)**, choose the file.

Panel options: scroll areas vertical / horizontal, sample long lists, open dropdowns and panels, list every option, keep pinned columns pinned, only the open modal.

## Product configs

A config maps the page's raw colours, fonts and class names to your design-system names (tokens, components, text styles). `generic.config.json` has none, so output uses raw values. To add one for your product, copy `generic.config.json` to `<product>.config.json`, fill it in, and run:

    node make-extension.js

This rebuilds `extension/` with every `*.config.json` in the folder bundled. Pick it by name in `extension/background.js` (`pickConfig`). Product configs named `smartbalance.config.json` are git-ignored on purpose; ask the owner for it if you need the Smart Balance mapping.

## Notes

- Captures contain everything visible on the page, including input values and the page URL path. Use test data, and don't share exports from pages that show personal data.
- Not yet published to the Chrome Web Store; load it unpacked for now.
- Pipeline details (scene format, mapper): `docs/pipeline-notes.md`. Some commands there refer to dev scripts that are not in this repo.
