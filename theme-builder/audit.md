# Theme audit — GitGoing

## Stack & sources used
- Electron 33, vanilla JS renderer, one stylesheet: `src/renderer/styles.css` (258 lines). No framework, no bundler, strict CSP (`style-src 'self' 'unsafe-inline'`).
- Theme switch: `:root` = dark (default), `:root.light` = light; toggled in `src/renderer/js/app.js:7` and saved in localStorage (`agm.theme`).
- Sources: the declared CSS variables, `scripts/extract_values.py` over `src/` (25 files, 68 distinct colours), and the real app rendered with the project's own `scripts/shot.js` on a fixture workspace (screens in `screens/`). Rendered DOM of each screen was captured too, so the mocks reuse the app's own markup.

## Current palette (theme "Slate Blue", generated earlier by a theme explorer)
Short, cryptic variable names, all used consistently through `var()`:

| Var | Dark | Light | Role |
|---|---|---|---|
| `--bg` | #0f1015 | #edeef2 | canvas, code background |
| `--p1` | #15171e | #fdfefe | panels, appbar, statusbar, cards, modals |
| `--p2` | #1b1e27 | #f4f5f8 | buttons, inputs, group rows, hover |
| `--p3` | #242733 | #e4e6ec | button hover, scrollbar thumb |
| `--ln` / `--ln2` | #2c313f / #3b4154 | #d2d5e0 / #babfcf | borders default / strong |
| `--tx` / `--mu` / `--mu2` | #e5e6eb / #9fa5b7 / #656d86 | #1a1c23 / #535a6e / #858ca3 | text primary / secondary / faint |
| `--ac` / `--acx` | #657bd2 / #8294dc | #354fb6 / #354fb6 | accent fill / accent text |
| `--acf` / `--sel` | ac @16% / ac @22% | ac @12% / ac @16% | accent tint / selection |
| `--onac` | #0c0c0c | #ffffff | text on accent |
| `--ok` `--wa` `--er` | #61d190 #f0aa42 #e6574c | #27864f #a5680d #cd291d | status |
| `--addb/addt` `--delb/delt` | tints + text | tints + text | diff added / deleted |
| `--mo --mt --mx --mb` | tints | tints | merge: ours / theirs / conflict / both |
| `--g0…g7` | 8 hues | 8 hues | commit-graph lanes |
| `--term` | #0d0e12 | #0d0e12 | console background (dark in both modes) |

## Typography
- UI: `"Segoe UI", "IBM Plex Sans", system-ui` — 13px/1.35 body; 11px labels/chips/headers (uppercase, .04em tracking); 12px code, kv, toasts; 14px card titles; 22px KPI values; 10–10.5px kbd/ref chips; 9px badges.
- Mono: `"Cascadia Mono", "Cascadia Code", Consolas, "IBM Plex Mono"`; code line-height `--lh: 18px`.
- Weights: 400 / 600 (700 on badges and merge arrows).

## Spacing, sizes, radii, shadows
- Spacing de facto 2/4/6/8/10/12/14/16/20px; most used 6, 8, 10.
- Control heights: 28px buttons/inputs, 22px xs buttons, 24px list rows, 30px pane headers, 32px tabs, 34px toolbar, 40px appbar & rail, 24px statusbar.
- Radius **0 everywhere** (deliberate, see `.agentic/decisions.md`: "square, dense enterprise").
- Shadows only on overlays: modal `0 16px 48px rgba(0,0,0,.45)`, menu `0 10px 30px rgba(0,0,0,.4)`, toast `0 8px 24px rgba(0,0,0,.35)`.
- Dock widths: 300px dock, 210px refs pane, 320px details, 40px rail.

## Layout
- **Projects overview**: appbar → page header (title, path, filter, toolbar) → 5 KPI tiles → card grid `repeat(auto-fill, minmax(300px,1fr))` → statusbar.
- **Repository**: appbar with breadcrumb + branch + Fetch/Pull/Push/Shelve → left rail (40px tool-window toggles) → resizable dock (Commit tool window: Stage/Shelve tabs, grouped file lists, commit box) → editor area with tabs (Log: branch tree | commit graph table | commit details; Diff; File; Merge) → optional bottom console → statusbar.
- **Merge resolver**: toolbar, three code panes (Ours | Result | Theirs) with 52px gutters, footer action bar.
- Fixed desktop window (1440×900 typical); no responsive breakpoints needed.

## Components found
Buttons (default, `pri`, `dn`, `dn.solid`, `gh`, `sq`, `xs`, `on`, segmented), inputs/select/textarea, checkbox, chips (default, ac, ok, wa, er, fill), kbd, KPI tile, project card (normal, `norepo` dashed, `conf` red border), list row (+ status letters A/M/D/U/?), group header, rail button with badge, tabs, toolbar, pane header, ref chips (local, current, remote, tag, head), commit-graph table, kv details, diff lines (add/del/filler/hunk header), blame gutter, merge chunks (ours/theirs/both/conflict/done/current) and gutter arrows, banner (error/info), modal (normal, wide, danger), context menu, toast (ok/err/info), busy indicator, xterm console.

## Modes
- Light + dark: **present**, complete, token-for-token.
- Density: **none** — all heights/paddings are literals in the CSS.

## Issues
1. **Console theme is hard-coded** (`src/renderer/js/console.js:107`): `#0b0c0f` / `#d7dce2` / selection `#3b82f655` (a Tailwind blue that isn't the app's accent). It ignores `--term`, the palette and the light mode.
2. **Window background drifts**: `src/main.js:36` `backgroundColor: '#111317'` ≠ `--bg #0f1015` (visible flash on launch; wrong in light mode).
3. **Six near-identical near-blacks**: #0b0c0f, #0c0c0c, #0d0e12, #0f1015, #111111, #111317 — `#111` is also hard-coded as text on danger fills and badges (`.btn.dn.solid`, `.rb .badge`) instead of a token.
4. **Near-duplicate hues**: graph lane `--g0 #6177d1` vs accent `#657bd2`; `--g2 #61d195` vs `--ok #61d190` (ΔE < 3 — intended to read as "same", fine to alias).
5. **Contrast** (measured): all primary/secondary text passes AA in both modes; text on accent passes (4.95 dark, 7.13 light). Fails: `--mu2` on `--p3` (2.89 dark, 2.68 light) and `--mu2` on `--bg` in light (2.89). Status colours in light are only AA-large on `--p2/--p3` (ok 3.65–4.18, wa 3.67–4.20). Borders `--ln` are 1.2–1.5:1 — fine for dividers, too faint for input outlines (WCAG asks 3:1 for control boundaries).
6. **No density tokens**: 28/24/30/32/34/40px heights and paddings are literals, so a compact/spacious mode needs these lifted into variables.
7. Overlay shadow/backdrop colours are literals (4 rgba values).
