# Token format — 3-tier W3C Design Tokens (DTCG)

One JSON file per token set. It follows the W3C Design Tokens Community Group format (`$value`, `$type`, `$description`, `{alias}` references), so Style Dictionary and other tools can read it. Modes (dark, density) live in `$extensions` because DTCG has no standard for modes yet. `scripts/build_tokens.py` understands this convention.

## Tiers

```
primitive  →  semantic  →  component
blue.600      color.action.primary     button.primary.bg
```

- **Primitive** (`color`, `space`, `size`, `radius`, `font`, `shadow`, `duration`, `easing`): raw values only. Name them by what they are, not where they're used (`color.blue.600`, `space.4`), never `color.header-blue`.
- **Semantic**: roles, which only reference primitives. These are what most code should use.
- **Component**: only for components found in the audit; these only reference semantic tokens. Add one only when the component really diverges from the semantic default. Don't mirror every semantic token per component.

App code and theme exports should reference semantic or component tokens, never primitives. That's what lets a direction change the whole look by editing a few semantic aliases.

## Semantic names (starting set; adapt to what the audit found)

```
color.bg.canvas / surface / surface-raised / overlay / inset
color.text.primary / secondary / muted / inverse / on-action
color.border.default / subtle / strong / focus
color.action.primary / primary-hover / primary-active / secondary / danger
color.status.success / warning / danger / info   (+ -subtle background variants)
font.family.sans / mono / display
font.size.xs … 3xl     font.weight.regular / medium / semibold / bold     font.line-height.tight / normal / relaxed
space.inset.xs … xl    space.stack.xs … xl     space.inline.xs … xl
radius.sm / md / lg / full
shadow.sm / md / lg
control.height.sm / md / lg
layout.sidebar.width / header.height / content.max-width / gutter
```

## Modes

The token's `$value` is the default (light, comfortable). Other modes override it in `$extensions["theme-builder"].modes`:

```json
{
  "color": {
    "gray":  { "50": { "$type": "color", "$value": "#f8fafc" }, "900": { "$type": "color", "$value": "#0f172a" } },
    "bg": {
      "surface": {
        "$type": "color",
        "$value": "{color.gray.50}",
        "$extensions": { "theme-builder": { "modes": { "dark": "{color.gray.900}" } } }
      }
    }
  },
  "space": {
    "inset": {
      "md": {
        "$type": "dimension",
        "$value": "12px",
        "$extensions": { "theme-builder": { "modes": { "compact": "8px", "spacious": "16px" } } }
      }
    }
  }
}
```

Mode names used by the tooling: `light` (default), `dark`, and density `comfortable` (default), `compact`, `spacious`. Colour tokens get `dark`; dimension tokens (space, control height, maybe font size) get `compact`/`spacious`. Density modes should scale spacing and control heights, rarely font sizes, and never colours.

## Provenance flags

Under `$extensions["theme-builder"]`:

- `"source": "config" | "literal" | "runtime" | "screenshot"`: where the value was found.
- `"usage": 37`: occurrences, from `audit.json`.
- `"proposed": true`: invented by the skill (e.g. a dark mode the app never had). The editor shows these with a marker. Clear the flag when the user accepts the value in Phase 5.

## Direction files

A direction is a partial token file holding only the tokens it changes. It is deep-merged over the baseline:

```bash
python scripts/build_tokens.py tokens/baseline.tokens.json tokens/direction-calm.tokens.json --css out.css
```

Structural tokens (radius, type family/size/case, shadows, tab and selection indicators, gutters) live in a shared `structure.tokens.json` merged between the baseline and each direction: `baseline → structure → direction`. Their defaults equal the shipped app.

Keep directions small and semantic: changing `color.action.primary` from `{color.blue.600}` to `{color.teal.600}` (adding the teal primitives) re-themes everything consistently.

## Colour types

Write colours as hex (`#rrggbb` or `#rrggbbaa`). DTCG 2025 also allows an object form (`{"colorSpace": "srgb", "components": [...]}`). The build script accepts both, but stick to hex for readability.
