# Exporting the final tokens per stack

Start with `scripts/build_tokens.py final.tokens.json --css export/tokens.css --flat export/tokens.flat.json`. `tokens.flat.json` has every token resolved per mode:
`{ "light": { "color.bg.surface": "#f8fafc", … }, "dark": {…}, "compact": {…}, "spacious": {…} }`. (Here `light` holds every default value, colours and dimensions alike, so it doubles as the comfortable density. `dark`, `compact` and `spacious` hold only the tokens that change in that mode; merge them over `light`.)
Generate the stack files from that flat JSON. Export only **semantic and component** tokens for app code; primitives stay internal unless the stack needs them (e.g. a Tailwind palette).

Match the app's existing conventions: if it already has `theme.ts`, update that file's shape instead of introducing a parallel one.

## Web

**CSS variables**: `tokens.css` from the script: `:root` (light, comfortable), `[data-theme="dark"]`, `[data-density="compact"]`, `[data-density="spacious"]`. If the app uses `.dark` or `prefers-color-scheme`, add those selectors too.

**Tailwind v3**: point the config at the variables so dark mode and density work at runtime:
```js
// tailwind.config.js
theme: { extend: {
  colors: { surface: 'var(--color-bg-surface)', primary: { DEFAULT: 'var(--color-action-primary)', hover: 'var(--color-action-primary-hover)' } },
  borderRadius: { md: 'var(--radius-md)' },
  spacing: { 'inset-md': 'var(--space-inset-md)' },
}}
```
**Tailwind v4**: `@theme inline { --color-surface: var(--color-bg-surface); … }` in the main CSS.

**SCSS**: `$color-bg-surface: var(--color-bg-surface);` (keeps runtime modes), or raw values if the app needs compile-time maths.

**TS theme objects (MUI / Chakra / Mantine / styled-components)**: generate `theme.ts` with values set to `var(--…)` strings where the library allows it (MUI `cssVariables: true`, Chakra v3 tokens), otherwise one theme object per mode from the flat JSON.

**Laravel Blade/Livewire**: same CSS/Tailwind output, imported in `resources/css/app.css`. Toggle `data-theme` on `<html>` in the layout.

**Electron / Tauri / Dioxus**: web output for the renderer; also set the native window background to `color.bg.canvas` for each mode to avoid a flash on launch.

## Qt6

**QSS**: Qt stylesheets have no variables. Generate one `.qss` per mode from a template with `@token@` placeholders, substituted from the flat JSON:
```
QWidget { background: @color.bg.canvas@; color: @color.text.primary@; font-family: "@font.family.sans@"; }
QPushButton { background: @button.primary.bg@; border-radius: @radius.md@; padding: @space.inset.sm@ @space.inset.md@; }
```
Switch theme at runtime with `qApp->setStyleSheet(loadQss(mode))`. Also set a matching `QPalette` so unstyled widgets follow.

**QML**: a `pragma Singleton` `Theme.qml` with `property bool dark` and `property string density`, and each token as a property that picks its mode value, e.g. `readonly property color bgSurface: dark ? "#0f172a" : "#f8fafc"`. Register it in `qmldir`.

## WPF / WinUI / Avalonia

One `ResourceDictionary` per mode (`Theme.Light.xaml`, `Theme.Dark.xaml`) with `<Color x:Key="ColorBgSurface">` + `<SolidColorBrush x:Key="BgSurfaceBrush" Color="{StaticResource ColorBgSurface}"/>`, `<Thickness>`, `<CornerRadius>`, `<x:Double>`. WinUI: put them in `ThemeDictionaries`. Density goes in separate dictionaries for spacing and size keys. Controls use `{DynamicResource …}` so switching works at runtime.

## Flutter

`app_theme.dart` with `ColorScheme` for light and dark built from semantic tokens, a `ThemeExtension<AppTokens>` for everything `ColorScheme` doesn't cover (spacing, radii, extra colours), and `VisualDensity` / spacing values for the density modes.

## egui

`theme.rs` with `pub fn visuals(dark: bool) -> egui::Visuals` and `pub fn style(density: Density) -> egui::Style`, mapping tokens onto `visuals.panel_fill`, `window_fill`, `widgets.*.bg_fill/weak_bg_fill/bg_stroke/fg_stroke/corner_radius`, `selection`, `hyperlink_color`, `spacing.item_spacing/button_padding/interact_size`, `text_styles`. Use `Color32::from_hex("#…")` or `from_rgb`. Apply with `ctx.set_visuals` / `ctx.set_style`.

## iced

`theme.rs` with `pub fn theme(dark: bool) -> Theme` via `Theme::custom("App", Palette { background, text, primary, success, danger })` plus style functions for the widgets the app customises (`button::Style`, `container::Style`…) that read from a `Tokens` struct. Density lives as constants in that struct (padding, spacing). Check the iced version: 0.13+ uses style functions, older versions use `StyleSheet` traits.

## Slint

`theme.slint`: `export global Theme { in-out property <bool> dark; in-out property <int> density; out property <color> bg-surface: dark ? #0f172a : #f8fafc; out property <length> inset-md: density == 0 ? 8px : density == 2 ? 16px : 12px; … }`. Components use `Theme.bg-surface`. Toggle from Rust with `app.global::<Theme>().set_dark(true)`.

## Replacing literals in code (apply option 1)

Use the `locations` in `audit.json`. Replace a literal only when it maps to exactly one token, i.e. the value matches and the role matches (a `#ffffff` that is a card background → `color.bg.surface`, but a `#ffffff` that is text on a button → `color.text.on-action`). Leave ambiguous ones, and list them with file:line in the hand-off.
