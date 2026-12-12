# Theme editor and mock directions

## The editor (`theme-builder/editor.html`)

Start from `assets/editor-template.html`. It is a single self-contained HTML file (no build step, no external requests) that:

- reads the token sets embedded in `<script id="token-sets" type="application/json">`: an object `{ "<direction name>": <merged token tree>, … }`. Embed **merged** trees (baseline + direction) so the editor doesn't need to merge.
- resolves aliases, generates CSS custom properties (`--color-bg-surface`, …) for the current mode and density, and applies them to the preview.
- builds controls automatically: a colour picker for every `color` primitive, sliders for dimension tokens, and a select for font families. Editing a primitive updates every semantic and component token that aliases it.
- has toolbar toggles for direction, light/dark and density, plus **Export tokens** (downloads `.tokens.json`) and **Export CSS** (downloads the variables).
- shows `proposed` tokens with a dot marker.

To build it:

1. Copy the template to `theme-builder/editor.html`.
2. Replace the JSON inside `<script id="token-sets">` with your merged token sets.
   When substituting by text or regex, match the real elements, not the template's comment. The template's comment deliberately avoids the literal tags.
3. Replace the contents of `<div id="preview">…</div>` with the mock screen markup (see below), so the editor previews **the app**, not a generic page. Keep the `<style id="preview-css">` block for the mock's CSS. The mock's CSS must use only `var(--…)` token variables for themeable properties.

The template's variable naming: the token path joined with `-`, prefixed `--`. `color.bg.surface` → `--color-bg-surface`; `button.primary.bg` → `--button-primary-bg`.

## Mocks (`theme-builder/mocks/<direction>.html`)

A mock answers "what would *my app* look like in this theme?", so faithfulness matters more than polish.

**Best route for HTML-rendered apps: reuse the real thing.** Use the DOM saved during the audit as the screen markup, and the app's own stylesheet with its theme variables re-pointed at tokens (`--bg: var(--color-bg-canvas)` …). Fixed heights, widths, padding and gaps get rewritten to density variables. Wrap each screen in a fixed-size frame (e.g. 1440×900). The "Current" direction then reproduces the app almost pixel for pixel, and that tokenised stylesheet is also a preview of the Phase 6 literal replacement. Note that `outerHTML` doesn't capture live properties such as checkbox `.checked`.

**Tokenise structure too, not only colour and size.** If only the colour variables and heights are re-pointed, every direction can only change hue, and the user sees the same app in a different tint. Before building any direction, rewrite the app's structural literals to tokens whose defaults equal the shipped values, so "Current" stays pixel-identical:

- shape: `radius.control / chip / surface / overlay / tab / row / pane / logo` (add `border-radius` rules for these component groups, keeping segmented-button inner corners square);
- type: `font.family.display` (titles, big numbers) and `font.family.label` (pane headers, column headers, form labels), every `font-size` literal mapped to a size token, `font.weight.*`, `label.case` + `label.tracking`, `button.case` / `button.tracking` / `font.size.button`;
- lines, focus, icons: `border.width`, `focus.width` / `focus.offset`, `icon.stroke` / `icon.cap` / `icon.join`;
- depth and indicators: `shadow.card`, the active-tab indicator (`tab.indicator`, `tab.active-bg`, `tab.gap`, `tab.inset`, `tab.divider`), `row.selected-marker`, `row.inset`, `pane.header-bg`, `group.bg` / `group.border`;
- layout: `layout.gutter`, `layout.pane-divider`, `layout.pane-shadow` (floating panels on the canvas vs. edge-to-edge panes).

Put these in a shared `structure.tokens.json` (marked `proposed`), merge it between the baseline and every direction, and append one small "structure layer" stylesheet that applies the variables to the app's component classes. The tokens a direction changes are only worth something if some CSS reads them, so grep the tokenised stylesheet for each new variable.

**Otherwise, rebuild the key screens (1–3, chosen at intake):**
- Same layout regions and proportions as the audit's layout map (sidebar width, header height, grid columns).
- Same content: real labels, menu items, table columns and plausible rows taken from the screenshots or source. Don't use lorem ipsum when the real text is known.
- Same component inventory and variants. If the app has three button styles, show three.
- For native desktop apps, imitate the window chrome and native controls (title bar, menu bar, toolbars, docks, status bar) in HTML, and note at the top that it's an approximation.

**Component gallery** below the screens: every component from the audit in all its variants and states (default, hover, focus, disabled, error), in a grid. It is the quick check that nothing was forgotten.

**Theme plumbing:** all themeable CSS uses `var(--token)`. Each mock file embeds the CSS variables for its direction (generate them with `build_tokens.py --css`) and has small light/dark and density toggles that set `data-theme` / `data-density` on `<html>`. Then one mock structure serves every direction, and only the variables block differs.

A practical way to produce N mocks: write the screen markup and CSS once (`mocks/_screens.html` fragment), then for each direction generate its CSS variables and wrap the fragment in a page shell with them. Use a short Python or shell step for the wrapping rather than hand-copying.

## Directions

- **Current**: the baseline untouched. Always first, so there's a reference point.
- Then the requested number of others. Make them meaningfully different along named axes (colour temperature, contrast, accent count, radius/softness, density, type personality), each tied to something in the audit ("the audit found 14 greys; this direction uses 6"). Two directions that differ only in hue aren't worth the user's time. Concretely, every non-Current direction must change at least four structural axes besides colour: shape (radii), type (a display or label family, size scale, label case/tracking), depth (card/pane shadows or accent edges), indicators (tab and selection style), layout (gutters), and its default density. Give each a personality you can name in three words ("Precise IDE", "Soft and roomy", "Bold and technical"). On Windows, fonts that are always installed give real contrast without web fonts: Bahnschrift (condensed DIN-style), Georgia or Cambria (serif), Cascadia Mono or Consolas (mono).

**Check before showing.** Screenshot the same screen in Current and in each direction and look at them side by side. If a direction reads as "Current in another colour", it isn't done: push its structure further. User feedback that prompted this rule: "your themes only change colors, nothing else".
- Keep brand anchors (logo colour, brand font) unless the user said the brand itself is open.
- When the user asks for more, a mix, or a tweak, create a new direction file rather than editing an old one, so earlier options stay comparable.

## Publishing (local + artifacts)

1. Write the files locally under `theme-builder/`.
2. Call the artifacts `guide` tool (topic `pages`, and `design` before styling) before the first publish in the session.
3. Publish `editor.html` and each mock as private artifacts. Then declare `{"downloads": true}` on the editor (declare_capabilities) and republish it. The template's export code uses `claude.use('downloads')` when available and falls back to a plain download link when the file is opened locally. Titles look like `<App> theme: editor` and `<App> theme: <direction>`. When updating a mock, republish to the same artifact rather than creating a new one.
4. Give the user a short table: direction, one-line rationale, artifact link, local path.
