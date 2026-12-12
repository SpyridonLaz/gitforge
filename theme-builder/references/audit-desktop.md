# Auditing native desktop apps

Covers: Qt6 (Widgets + QSS, QML/Qt Quick), WPF / WinUI 3 / Avalonia (XAML), Flutter desktop, and generic native apps with screenshots only. For Rust GUIs see `audit-rust.md`. Electron/Tauri renderers are web — see `audit-web.md`.

## Qt6

| What | Where |
|---|---|
| Stylesheets | `*.qss` files, `setStyleSheet(` calls in C++/Python (PySide6/PyQt6), `.qrc` resources referencing qss |
| Palette | `QPalette` / `setColor(QPalette::…)`, `QApplication::setPalette`, `setStyle("Fusion")` |
| Fonts | `QFont(`, `setFont(`, `QFontDatabase::addApplicationFont` |
| QML | `pragma Singleton` theme files (`Theme.qml`, `Style.qml`), `qmldir`, Material/Universal style config (`qtquickcontrols2.conf`), `Material.accent`, `palette.*` |
| Layout | `.ui` files (Qt Designer XML: `QHBoxLayout`, `QGridLayout`, spacing/margins), QML `RowLayout`/`ColumnLayout`/anchors |
| Dark mode | `QStyleHints::colorScheme()` (Qt 6.5+), alternate qss files |

QSS selectors map to components (`QPushButton`, `QLineEdit`, `QTableView`, `QTabBar::tab`…). Count which widgets are styled and which fall back to the platform style — unstyled widgets will look inconsistent after re-theming.

## WPF / WinUI / Avalonia

- `App.xaml` merged dictionaries, `Themes/*.xaml`, `ResourceDictionary` with `SolidColorBrush`, `Color`, `Thickness`, `CornerRadius`, `FontFamily`, `x:Double` keys.
- `ThemeDictionaries` (WinUI: `Light`, `Dark`, `HighContrast`), Avalonia `FluentTheme` / `ThemeVariant`.
- Inline literals in XAML (`Background="#FF1E1E1E"`, `Margin="12,8"`) — the literal scanner catches these.
- Layout: `Grid` row/column definitions, `NavigationView`, `SplitView`, `DockPanel`.

## Flutter (desktop or mobile)

- `ThemeData(` / `ColorScheme.fromSeed(` / `ColorScheme(` in `main.dart` or `theme.dart`, `TextTheme`, `ThemeExtension` subclasses, `darkTheme:` and `themeMode:` on `MaterialApp`.
- Literals: `Color(0xFF…)`, `Colors.*`, `EdgeInsets.*`, `BorderRadius.circular(`.

## Screenshots (any app, including closed-source)

When source isn't available or to verify what actually renders:

1. Take screenshots of each key screen (computer-use `screenshot` after `request_access` for the app, or ask the user to provide them). Capture light and dark if the app has both.
2. Zoom into regions to read exact colours of backgrounds, text, accents, borders; estimate spacing on an 4/8px grid, radii, and type sizes relative to known UI (window title bar, standard controls).
3. Record the layout regions with approximate proportions (e.g. "sidebar 240px, toolbar 48px, content fluid, status bar 24px").

Values read from screenshots are approximations — mark them `"source": "screenshot"` in `audit.json` so the baseline knows their confidence.

## Component inventory

List the widget/control types used per screen (buttons, line edits, combo boxes, tables/trees, tabs, dock panels, dialogs, menus, toolbars, status bar) and which are custom-drawn. Custom-painted widgets (`paintEvent`, `OnRender`, `CustomPainter`) hold hard-coded colours that tokens must reach later — note their files.
