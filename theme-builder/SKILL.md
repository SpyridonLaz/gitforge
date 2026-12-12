---
name: theme-builder
description: Build a theme builder / design system on top of an EXISTING app, starting from what is already there. First audits the current theme and GUI layout (source code, config files, a running app, a live website the user names, or screenshots), turns it into 3-tier W3C design tokens, then generates an interactive theme editor plus as many mock directions as the user wants (the app's own screens rebuilt + a component gallery), lets the user decide, and only then refines and applies the chosen theme to the stack (CSS/Tailwind, React/Vue/Svelte, Laravel, Electron/Tauri, Qt6 QSS/QML, WPF/WinUI XAML, Flutter, egui, iced, Slint, Dioxus). Use this whenever the user wants to re-theme, restyle, rebrand, add dark mode or density modes to, "make a theme editor for", extract a design system or design tokens from, or modernize the look of an app or website that already exists — local or on the web — even if they never say "theme builder" or "design tokens".
---

# Theme Builder

Build a theme system for an app that already exists. The guiding idea: **understand before you change**. Existing apps carry brand decisions, layout conventions and user habits; a theme that ignores them feels foreign. So this skill audits first, formalises what exists without altering it, shows the user options visually, and only touches values after the user has chosen a direction.

The workflow has seven phases. Do them in order — each phase produces something the next one depends on, and the user signs off at the two decision points (end of audit, choice of direction).

```
0 Intake → 1 Audit (read-only) → 2 Baseline tokens → 3 Editor + mocks ⟲ → 4 User decides → 5 Refine → 6 Apply (ask how) → 7 Hand off
```

Everything the skill writes goes in a `theme-builder/` folder at the project root (or in the session folder if there is no project, e.g. a live website only):

```
theme-builder/
├── audit.md              # human-readable audit
├── audit.json            # raw extracted values (from scripts/extract_values.py + browser/screenshot findings)
├── tokens/
│   ├── baseline.tokens.json      # existing theme, formalised, values untouched
│   ├── direction-<name>.tokens.json  # one per mock direction (overrides on top of baseline)
│   └── final.tokens.json         # after refinement
├── editor.html           # interactive theme editor
├── mocks/<direction>.html
└── export/               # generated theme files per stack
```

## Phase 0 — Intake

Work out what you are theming. You need:

- **Target**: a local project path, a running app (dev server URL or desktop window), a live website URL, and/or screenshots the user provides. Several can combine — e.g. source code *plus* the running dev server gives the best audit.
- **Pages/screens to look at**: if the user gives a website or URLs to navigate, visit exactly those (and links within the same site that are clearly part of the app's main navigation). Ask which 1–3 screens matter most — those become the mock screens later.
- **How many mock directions** to start with (default 3: one faithful to the current look, two that push further). The user can ask for more at any time.

If any of this is unclear, ask with multiple-choice questions (AskUserQuestion) rather than guessing. Don't ask what you can find out by looking.

## Phase 1 — Audit (read-only)

Do not modify the app in this phase. Gather evidence from every source available, because each one catches things the others miss: source code shows intent and tokens that exist, the running app shows what actually renders, screenshots catch native widgets nothing else reveals.

1. **Detect the stack.** Look at manifest files (`package.json`, `Cargo.toml`, `CMakeLists.txt`/`*.pro`, `*.csproj`, `pubspec.yaml`, `composer.json`) and file types. Then read the matching reference:
   - Web (source or live URL), Electron, Tauri/Dioxus front ends → `references/audit-web.md`
   - Qt6 (QSS, QML, QPalette), WPF/WinUI/Avalonia, Flutter, other native desktop → `references/audit-desktop.md`
   - egui/eframe, iced, Slint (and Tauri/Dioxus Rust side) → `references/audit-rust.md`
2. **Read existing theme config first** — Tailwind config, CSS custom properties, theme.ts / MUI / Chakra themes, SCSS variables, XAML ResourceDictionaries, QSS files, QML singletons, `egui::Visuals`, iced `Palette`, Slint globals, Flutter `ThemeData`. These are the app's declared design decisions and get priority over scattered literals.
3. **Scan source for literals** with the bundled script — it finds colours, sizes, fonts, radii, shadows across languages, counts usage and clusters near-duplicates:
   ```bash
   python <skill-dir>/scripts/extract_values.py <project-path> --out theme-builder/audit.json
   ```
4. **Inspect the running app / live site** with the browser tools (navigate the pages from intake, run the computed-style snippet in `references/audit-web.md`, take a screenshot of each screen). For desktop apps, take screenshots (computer-use, or ask the user for them).
   - Look for the project's own dev harness first (a screenshot script, a fixture generator, Playwright/Electron test helpers). Running the app on a throwaway fixture with its own harness gives real screens without touching the user's data. Point it at a temporary profile (e.g. Electron `app.setPath('userData', tmp)`), so the user's saved settings aren't changed.
   - For HTML-rendered apps (web, Electron, Tauri), also save each key screen's rendered DOM (`document.getElementById('app').outerHTML` or similar). The mocks can then reuse the real markup, which makes them exact.
5. **Map the layout**: regions (header, sidebar, toolbar, content, footer, panels), grid/column structure, max widths, breakpoints, the navigation pattern, and the component inventory (buttons, inputs, cards, tables, tabs, dialogs, menus…) with how many variants each has.
6. **Write `theme-builder/audit.md`** using this structure:
   ```
   # Theme audit — <app>
   ## Stack & sources used
   ## Current palette        (swatches as hex, usage count, where used, role guess)
   ## Typography             (families, size scale, weights, line heights)
   ## Spacing, radii, shadows, borders, motion
   ## Layout                 (regions, grid, breakpoints, navigation pattern)
   ## Components found       (name, variants, file/screen)
   ## Modes                  (light/dark present? density?)
   ## Issues                 (near-duplicate values, contrast failures, hard-coded values bypassing the theme, inconsistencies)
   ```
   Run `scripts/contrast.py` on the main text/background pairs so contrast issues are measured, not guessed.

**Decision point 1:** Summarise the audit in a few lines and confirm with the user that it captures the app correctly (e.g. "Is #2563EB really your brand primary, or a leftover?"). Fix the audit before moving on — every later phase is built on it.

## Phase 2 — Baseline tokens

Formalise the existing theme as 3-tier W3C Design Tokens (DTCG) **without changing any value**. Read `references/tokens.md` for the format, naming, and how light/dark and density modes are structured.

- **Primitive** tier: the raw values found (`color.blue.600`, `space.4`, `font.size.300`…).
- **Semantic** tier: roles that reference primitives (`color.bg.surface`, `color.text.primary`, `color.action.primary`…).
- **Component** tier: per-component tokens that reference semantics (`button.primary.bg`, `card.radius`…), only for components found in the audit.
- **Modes**: light + dark, and density (compact / comfortable / spacious). If a mode doesn't exist in the app, generate a *proposed* one and mark each such token with `"$extensions": {"theme-builder": {"proposed": true}}` so the user can see what was invented versus found.

When the app already has a theme (CSS variables, a theme file), write a role map (`semantic path → {light, dark, source}` plus dimensions with proposed `compact`/`spacious` values) and generate the file with `scripts/baseline_tokens.py roles.json baseline.tokens.json`. It auto-names colour primitives by hue and lightness, then aliases the roles to them. Then check that every resolved value still equals the original.

Validate and flatten with:
```bash
python <skill-dir>/scripts/build_tokens.py theme-builder/tokens/baseline.tokens.json --check
```

Near-duplicates (e.g. `#3B82F6` and `#3B83F5`) stay separate here. Merging them is a refinement, and refinements wait for the user's decision.

## Phase 3 — Theme editor + mock directions (loop)

Read `references/editor-and-mocks.md` before building. Summary:

- **Editor** (`theme-builder/editor.html`): built from `assets/editor-template.html`. It loads a token set and renders controls (colour pickers, scale sliders, font selects, radius/spacing sliders), a light/dark toggle, a density toggle, a direction switcher, and a live preview. Every visual property in the preview reads from CSS custom properties generated from tokens, so tweaks show instantly. It exports the edited tokens as `.tokens.json` and CSS.
- **Mocks** (`theme-builder/mocks/<direction>.html`): for each direction, the 1–3 key screens from intake **rebuilt faithfully** in HTML/CSS — same layout regions, same content, same component inventory — plus a component gallery of everything found in the audit. For native desktop apps the mock is an HTML approximation of the native screen; say so, so nobody mistakes it for pixel-exact.
- **Directions**: each is a small override file on top of the baseline (`direction-<name>.tokens.json`). Direction 1 is always "Current" (the baseline as-is), so the user can compare against what they have today. Give each other direction a short descriptive name and a one-line rationale tied to the audit ("Calmer — reduces the 9 accent colours to 3, softens radii"). Directions must differ in **structure, not just colour**: shape, type, depth, indicators, layout and density. That only works if the mocks' stylesheet reads structural tokens too, so tokenise radii, fonts, label case, shadows, tab/selection indicators and gutters before building directions (see `references/editor-and-mocks.md` → structure layer), then compare screenshots of each direction against Current before showing them.
- **Output to both places**: write the files locally in `theme-builder/`, and publish the editor and each mock as a private Claude artifact (call the artifacts `guide` tool before the first publish). Declare the `downloads` capability on the editor artifact so its Export buttons work there. Give the user the links and local paths.
- **Check before showing**: screenshot the "Current" mock next to the real app. It should match closely. If it doesn't, the mock isn't faithful yet.
- **Scrub before publishing**: rendered screens often hold local paths, user names or repository names. Replace them with neutral text before anything becomes an artifact.

Then loop: the user asks for more directions, tweaks to one, mixes ("direction 2's colours with direction 3's type"), or edits in the editor and exports. Keep producing until they say they've decided. There is no limit on the number of mocks.

## Phase 4 — Decision point 2

The user picks a direction (or an exported token file from the editor, or a mix). Confirm the choice explicitly and save it as the starting point for refinement. Don't refine or apply anything before this — the whole point of the mock loop is that the user chooses with their eyes, not that the skill decides for them.

## Phase 5 — Refine the chosen theme

Now improve the chosen token set, and show every change:

- Merge near-duplicate values (ΔE < ~3 for colours, ±1px for sizes) into one token.
- Fill gaps in scales (a full 50–950 ramp per hue, a consistent spacing and type scale).
- Fix contrast: body text ≥ 4.5:1, large text and UI components ≥ 3:1 (WCAG AA), in both light and dark. Re-run `scripts/contrast.py`.
- Complete dark mode and density modes; clear the `proposed` flag on anything the user accepted.
- Remove tokens nothing uses.

Present the changes as a table (`token | before | after | why`) and get approval. Write `theme-builder/tokens/final.tokens.json` and update the editor/artifact so the user can see the refined result.

## Phase 6 — Apply (ask each time)

Ask the user how to apply, every time — don't carry over last time's answer:

1. **Git branch + diff review** — create a branch, write the theme files, replace hard-coded values in the code with token references, show the diff; commit only when the user says so.
2. **Theme files only** — write the exported theme files into the project; the user wires them in.
3. **Nothing in the project** — keep the exports in `theme-builder/export/` and the artifacts.

Generate the stack's theme files with `scripts/build_tokens.py` (CSS variables, flat JSON) plus the stack-specific exporter in `references/exporters.md` (Tailwind, SCSS, TS theme objects, QSS/QML, XAML, Flutter, egui, iced, Slint). When replacing literals in code, work from the `audit.json` locations and replace a value only where it maps unambiguously to a token; list the ones you left alone and why.

## Phase 7 — Hand off

Summarise: where the tokens and exports live, the artifact links, what changed in the code (if anything), and what remains (e.g. literals left in place, proposed tokens still unconfirmed). If the user wants to go on to build or standardise components and screens with this theme, suggest the `ui-system` skill, which can take `final.tokens.json` as its token layer.

## Ground rules

- **Read-only until Phase 6.** Audit, tokens, editor and mocks live in `theme-builder/`; the app's own files are untouched until the user picks an apply option.
- **Only browse what the user named.** Visit the URLs they gave and in-app navigation on the same site; don't crawl the wider web. If a page needs a login, ask the user to sign in themselves in the browser pane — never type their password.
- **Respect git state.** If the project is a git repository, ask which branch the `theme-builder/` output goes on before writing it, and commit nothing unless the user asks.
- **Found vs invented.** Always keep it visible which values came from the app and which the skill proposed.
- **Faithful mocks.** A mock that loses the app's layout makes the theme comparison meaningless. Reproduce structure and content; vary only what the theme controls.
