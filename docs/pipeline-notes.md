# capture.js (Chunk 1+2)

Captures the rendered page plus its form controls and downloads `scene-<path>-<time>.json`.

## Run
1. Log in and open the page you want, in the state you want captured (e.g. the Validate declaration screen). Make the page about 1440px wide (the product targets 1440): undock DevTools and zoom the browser out to 67% (Ctrl and minus). A narrow window changes the layout. Scroll position does not matter.
2. Open DevTools (F12), go to **Console**. If Chrome asks, type `allow pasting` first.
3. Paste the whole of `capture.js` and press Enter.
4. A JSON file downloads. The console shows the counts and a table of dropdowns with their option counts.
5. Send the JSON file back.

## What it does
- Walks every visible element: box, computed styles, text, `aria-*` attributes. A style that is missing means the browser default.
- Lists every form control (text, dropdown, native select, radio group, checkbox, switch) with its label, required / disabled / invalid, error text, and dropdown options.
- To read a dropdown's options it opens the dropdown, scrolls its list, and closes it again. It never picks an option, types or submits. Set `OPEN_DROPDOWNS = false` at the top to skip this.

## Limits
- Password values are never recorded. Everything else shown on the page, including input values, goes into the file: check that it is test data.
- Pseudo-elements (`::before`/`::after`), shadow DOM and canvas are not captured.
- Dropdowns that are not standard listboxes may be missed.
- Behaviour rules that exist only in people's heads can't be read from a page.

# map.js (Chunk 3)

Turns a scene JSON into a "figma-ready" JSON using a per-product config.

    node map.js <scene.json> smartbalance.config.json [out.json]

- Puts everything in one coordinate space: form positions are corrected for how far you had scrolled, and the form scroll area is stretched to its full content height.
- Names nodes from the library's class names (e.g. `TextInput/Field`, `Dropdown: Product name`), maps colours to Figma variable names and font size+weight to Figma text styles.
- Merges each date field with its hidden date input, drops the app header and the PDF text layer.
- Produces an options sheet per dropdown, and a report: unmapped colours, unmapped text styles, unknown class hashes, warnings.
- `smartbalance.config.json` is the only product-specific part. `sample.figma-ready.json` is the output for the Validate declaration capture.

## Run it end to end (no console pasting)

1. Capture at a fixed 1440px width (headless Chrome, no installs):
   `node run-capture.js <url> scene.json`
   (pages behind a login need a logged-in browser; use the console method above for those)
2. Map to a figma-ready file with a per-product config:
   `node map.js scene.json generic.config.json page.figma-ready.json`
   (use `smartbalance.config.json` for Smart Balance Web; copy generic.config.json for a new product)
3. Load the Figma plugin once: Figma desktop app > Plugins > Development > Import plugin from manifest... > pick `plugin/manifest.json`.
4. Run it: Plugins > Development > Code to Figma (POC) > choose `page.figma-ready.json` > Import.
   A new page is created; on a Starter plan (3-page limit) it imports onto the current page instead.

`node plugin/mock-test.js page.figma-ready.json` dry-runs the plugin logic with a fake Figma API (no Figma needed).

## Chrome extension + flows

1. chrome://extensions -> Developer mode -> Load unpacked -> the `extension` folder (press the reload icon after any update).
2. Open the page. A dark panel appears bottom-right.
   - Capture this state: adds the current screen (an open modal is captured as it is, over the page).
   - Record flow: captures now, then after every click that changes the page (once it settles). Press again to stop. Nothing downloads yet.
   - The strip shows the captured frames (x removes one). Export downloads ONE file: <flow>.figma-flow.json.
3. Figma desktop -> plugin Code to Figma (POC) -> choose that single file -> Import. Frames are placed left to right.

Conversion happens inside the extension (map.js + bundled configs). The config is picked automatically (Smart Balance for smartbalance / localhost:3000 pages, else generic). The panel can be dragged by its title and minimized with the - button.
Long tables keep the first 8 rows plus one row per distinct Status value (set maxRows in a config to change). Repeated dropdown option lists appear once (xN).
If you change capture.js / map.js / a config: run node make-extension.js, then reload the extension.

## Panel options (v0.4.0)
- Scroll vertically / horizontally: expand scroll areas (forms / wide tables).
- Sample long lists: keep a few table rows plus one per status.
- Open dropdowns & panels: click dropdowns, Filter and Edit column to capture their options.
- List every dropdown / filter option: off = first 5 names, then "... and N more".
- Keep pinned columns pinned: off = pinned cells go to their natural place (e.g. Action column at the end).
- Only the open modal: leave out the page behind an open modal.
- While a capture runs the page is blurred and input is blocked; Cancel (or Esc) stops it and drops that frame.
