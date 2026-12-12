# Auditing Rust GUI apps

Check `Cargo.toml` dependencies to identify the framework: `egui`/`eframe`, `iced`, `slint`, `tauri`, `dioxus`.

## egui / eframe

- `ctx.set_visuals(`, `egui::Visuals::dark()` / `light()`, mutations of `visuals.widgets.{noninteractive,inactive,hovered,active,open}` (`bg_fill`, `weak_bg_fill`, `bg_stroke`, `fg_stroke`, `rounding`/`corner_radius`, `expansion`), `visuals.selection`, `visuals.window_fill`, `panel_fill`, `extreme_bg_color`, `hyperlink_color`, `window_rounding`, `window_shadow`.
- `ctx.set_style(` / `style.spacing.{item_spacing, button_padding, indent, interact_size}`, `style.text_styles` (`TextStyle::Heading/Body/Button/Small/Monospace` → `FontId::new(size, FontFamily::…)`).
- Fonts: `FontDefinitions`, `fonts.font_data.insert(`.
- Literals: `Color32::from_rgb(`, `Color32::from_hex(`, `Color32::from_rgba_unmultiplied(`, `egui::vec2(`, `Rounding::same(` / `CornerRadius::same(`.
- Layout: `SidePanel::left/right`, `TopBottomPanel::top/bottom`, `CentralPanel`, `Window::new`, `Grid::new`.
- Light/dark: `ctx.style().visuals.dark_mode`, `eframe` `follow_system_theme` / `ThemePreference`.

## iced

- `Theme::custom(name, Palette { background, text, primary, success, danger })`, built-in `Theme::*` variants, `Theme::extended_palette()`.
- Per-widget style functions/closures: `button::Style { background, text_color, border, shadow }`, `container::Style`, `text_input::Style`; older versions use `StyleSheet` traits — note the iced version.
- Literals: `Color::from_rgb(`, `Color::from_rgb8(`, `color!(0x…)`, `Padding::`, `.spacing(`, `.padding(`, `border::rounded(` / `Border { radius, … }`.
- Layout: `row!`/`column!`, `container`, `pane_grid`, `scrollable`.

## Slint

- `.slint` files: `export global Theme { in-out property <color> primary: #…; }` style globals, `property <length>`, `property <brush>`.
- Built-in styles: `fluent`, `material`, `cupertino`, `cosmic`, `native` — check `build.rs` (`slint_build::CompilerConfiguration::with_style`) or `SLINT_STYLE` env; `Palette.color-scheme`, `Palette.background`, `Palette.accent-background`.
- Literals: `#rrggbb` colours, `px`/`phx`/`rem` lengths, `border-radius`, `font-size`, `font-family`.
- Layout: `HorizontalLayout`, `VerticalLayout`, `GridLayout`, spacing/padding properties.

## Tauri / Dioxus

- The UI is web: audit the front end with `audit-web.md` (Dioxus uses RSX with `class:` and `style:` attributes plus CSS/Tailwind assets).
- Rust side: `tauri.conf.json` window `theme`, `transparent`, `decorations`, `backgroundColor`; Dioxus desktop `Config::with_custom_head` / window `with_background_color`.

## Notes

- Rust GUIs rarely have a central theme; values are usually scattered in `fn ui()` / `view()` code. The literal scanner (`extract_values.py`) handles `.rs` and `.slint` files — rely on its location list to find them.
- egui and iced redraw immediately, so the running app is a good source for screenshots; run it with `cargo run` (in the background) and screenshot via computer-use if the user permits.
