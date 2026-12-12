# Auditing web apps (source, running, or live URL)

Covers: plain HTML/CSS, Tailwind, SCSS/LESS, CSS-in-JS (styled-components, Emotion), React/Next, Vue/Nuxt, Svelte/SvelteKit, Angular, Laravel Blade/Livewire, Electron and Tauri/Dioxus front ends.

## 1. Declared theme — where to look first

| What | Files / patterns |
|---|---|
| Tailwind | `tailwind.config.{js,ts,cjs}` (`theme`, `theme.extend`), Tailwind v4 `@theme { … }` blocks in CSS |
| CSS custom properties | `:root { --… }`, `[data-theme=dark]`, `.dark { … }`, `@media (prefers-color-scheme: dark)` |
| SCSS / LESS | `_variables.scss`, `_tokens.scss`, `$primary:`, `@primary:` |
| Component-library themes | MUI `createTheme`, Chakra `extendTheme`, Mantine `createTheme`, Ant Design `ConfigProvider theme`, Vuetify `createVuetify({ theme })`, shadcn/ui `globals.css` HSL vars, Bootstrap `$theme-colors` |
| CSS-in-JS | `ThemeProvider theme={…}`, `theme.ts`, `styled.*` template literals |
| Fonts | `@font-face`, Google Fonts `<link>`, `next/font`, `font-family` declarations |
| Breakpoints | Tailwind `screens`, `@media (min-width: …)`, library breakpoints |
| Electron / Tauri | Same as web for the renderer; also `BrowserWindow({ backgroundColor, titleBarStyle })`, `tauri.conf.json` window `theme` / `decorations` |

Record whether the app has a dark mode, how it is toggled (class, attribute, media query), and whether components actually use the declared tokens or bypass them with literals.

## 2. Literal scan

Run `scripts/extract_values.py` over the project. It skips `node_modules`, build output and lock files. Then look at the top of each category: high-count values are the de facto theme; values used once or twice are either one-offs or mistakes.

## 3. Running app or live website

Use the built-in browser tools. For each page the user named (and each key screen from intake):

1. `navigate` to it, take a screenshot, and note the layout regions.
2. Run this snippet with `javascript_tool` to collect computed styles across the visible DOM:

```js
(() => {
  const props = ['color','backgroundColor','borderTopColor','fontFamily','fontSize','fontWeight','lineHeight',
    'letterSpacing','paddingTop','paddingLeft','marginTop','gap','borderTopLeftRadius','boxShadow','borderTopWidth'];
  const tally = {}; props.forEach(p => tally[p] = {});
  const els = [...document.querySelectorAll('body *')].filter(e => {
    const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0;
  }).slice(0, 4000);
  for (const el of els) {
    const cs = getComputedStyle(el);
    for (const p of props) {
      const v = cs[p];
      if (!v || v === 'none' || v === '0px' || v === 'normal' || v === 'rgba(0, 0, 0, 0)') continue;
      tally[p][v] = (tally[p][v] || 0) + 1;
    }
  }
  const top = o => Object.entries(o).sort((a,b) => b[1]-a[1]).slice(0, 25);
  const rootVars = {};
  for (const sheet of document.styleSheets) {
    try { for (const rule of sheet.cssRules) {
      if (rule.selectorText && /:root|\.dark|\[data-theme/.test(rule.selectorText))
        for (const name of rule.style) if (name.startsWith('--')) rootVars[rule.selectorText + ' ' + name] = rule.style.getPropertyValue(name).trim();
    } } catch (e) { /* cross-origin sheet */ }
  }
  const regions = [...document.querySelectorAll('header,nav,aside,main,footer,[role=banner],[role=navigation],[role=main]')]
    .map(e => { const r = e.getBoundingClientRect(); return { tag: e.tagName.toLowerCase(), cls: e.className?.toString().slice(0,60), x: r.x|0, y: r.y|0, w: r.width|0, h: r.height|0 }; });
  return { url: location.href, viewport: [innerWidth, innerHeight],
    styles: Object.fromEntries(props.map(p => [p, top(tally[p])])), rootVars, regions };
})()
```

3. Resize to mobile (`resize_window` preset mobile), reload, and capture again to see the responsive layout, then reset to desktop.
4. If the site has a theme toggle, switch it and capture the dark values too.

Merge these results into `audit.json` under a `"runtime"` key per URL.

## 4. Component inventory

From source: component files/folders (`components/`, `ui/`, Blade components, Vue SFCs) and how many variants each has (props like `variant`, `size`, `intent`). From the running app: the distinct-looking buttons, inputs, cards, tables, tabs, badges, alerts, modals, menus. Note anything the mocks will need to reproduce.
