'use strict';
// Window title bar: the app bar *is* the title bar. Windows draws only the
// minimise / maximise / close buttons on top of it (titleBarOverlay), in the
// theme's colours, which the renderer sends whenever the theme changes.

// Height of the overlay = .appbar height (--size-appbar 40px) minus its 1px bottom border,
// so the border line stays visible under the window buttons.
const OVERLAY_HEIGHT = 39;
const DARK = { color: '#0f1115', symbolColor: '#f2f4f8' }; // = --p1 / --tx (dark) in styles.css

const HEX = /^#[0-9a-f]{6}$/i;
// Accept only plain #rrggbb colours from the renderer; anything else -> null (ignored).
function overlayColors(p) {
  if (!p || typeof p !== 'object') return null;
  const { color, symbolColor } = p;
  if (typeof color !== 'string' || typeof symbolColor !== 'string') return null;
  if (!HEX.test(color) || !HEX.test(symbolColor)) return null;
  return { color: color.toLowerCase(), symbolColor: symbolColor.toLowerCase() };
}

module.exports = { OVERLAY_HEIGHT, DARK, overlayColors };
