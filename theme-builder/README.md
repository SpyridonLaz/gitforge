# theme-builder output (GitGoing)

Made by the `theme-builder` skill. Nothing in `src/` has been changed yet.

| Path | What |
|---|---|
| `audit.md`, `audit.json` | Theme and layout audit; raw values from the source scan |
| `screens/` | Real screenshots (fixture workspace) and the rendered DOM used by the mocks |
| `tokens/roles.json` | Map of the app's CSS variables to semantic token names |
| `tokens/baseline.tokens.json` | Current theme as 3-tier W3C tokens. Values unchanged; density modes proposed |
| `tokens/direction-*.tokens.json` | Direction overrides: crisp, warm-graphite, deep-teal |
| `mocks/*.html` | One page per direction: real screens and a component gallery, with dark/light and density toggles |
| `mocks/_app-tokenized.css` | `styles.css` re-pointed at tokens, with sizes and spacing lifted into density variables. Preview of the apply step |
| `editor.html` | Interactive theme editor (all directions) |

Rebuild after changing tokens (`TB_SCRIPTS` = the skill's `scripts/` folder):

```powershell
$env:TB_SCRIPTS = "<path to theme-builder skill>\scripts"
python theme-builder/tokens/make_directions.py
python theme-builder/build_mocks.py
```


## Applied theme (Crisp, refined)

The app's `src/renderer/styles.css` is generated; never edit it by hand.

- Hand-written rules (layout, components, new features) go in `theme-builder/base.css`.
- Theme values go in `theme-builder/tokens/` (`direction-crisp` + `refine-crisp`, shared `structure.py`).
- Regenerate from the project root:

```
TB_SCRIPTS=theme-builder/scripts python theme-builder/apply_theme.py crisp refine-crisp
```

`test/theme-css.test.js` fails if `styles.css` and a fresh run differ.
