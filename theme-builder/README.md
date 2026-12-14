# theme-builder output (GitForge)

Made with the `themeforge` skill. The tooling is the `themeforge` CLI (short alias `tb`) from the ThemeForge project (`<Projects>/themeForge`, install once with `pip install -e <Projects>/themeForge/python`). This folder holds only GitForge's own inputs and outputs.

| Path | What |
|---|---|
| `theme.config.json` | Everything GitForge-specific: themes (layer lists), variable map, structure tokens, stylesheet rewrite rules, mocks, runtime themes |
| `base.css` | Hand-written rules (layout, components, features). No theme values |
| `structure.css` | Structure layer appended to the stylesheet (shape, type, depth, indicators) |
| `audit.md`, `audit.json` | Theme and layout audit; raw values from the source scan |
| `screens/` | Real screenshots (fixture workspace) and the rendered DOM used by the mocks |
| `tokens/roles.json` | Map of the app's CSS variables to semantic token names |
| `tokens/baseline.tokens.json` | Original theme as 3-tier W3C tokens; density modes proposed |
| `tokens/directions.json` | Direction spec; `themeforge directions` writes `direction-*.tokens.json` and `structure.tokens.json` |
| `tokens/refine-crisp.tokens.json`, `tokens/indigo.tokens.json` | Refinement and colour layers on top of Crisp |
| `mocks/*.html`, `editor.html` | One page per direction plus the interactive editor (`themeforge mocks`); `mocks/gallery.*`, `mocks/frame.css` are their inputs |

## Applied theme (Crisp, refined, indigo colours)

`src/renderer/styles.css` is generated; never edit it by hand. Change `base.css`, the tokens or `theme.config.json`, then from the project root:

```powershell
themeforge apply
```

`themeforge verify` (run by `test/theme-css.test.js`) fails if `styles.css` and a fresh build differ. Other themes: `themeforge apply --theme warm-graphite` (ids in `theme.config.json` → `themes`).

Rebuild directions and mocks after changing tokens:

```powershell
themeforge directions
themeforge mocks
```

Import colours from an editor export (`*.tokens.css`) as a new layer on top of the current theme:

```powershell
themeforge import <export.tokens.css> <name> --theme crisp --colours --skip color.bg --keep color.bg.selected
```

It writes `tokens/<name>.tokens.json` with only the tokens that differ. Add `<name>` to a theme's layer list in `theme.config.json`.
