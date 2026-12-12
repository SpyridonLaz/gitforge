"""Structural tokens (shape, type, depth, layout) — defaults reproduce GitGoing exactly as shipped.
Imported by make_directions.py; directions override any of these under their "_struct" key.
Values are DTCG ($type, $value); a tuple (value, {mode: value}) adds density/colour modes.
"""
STRUCTURE = {
    # shape
    "radius.control": ("dimension", "0px"), "radius.chip": ("dimension", "0px"), "radius.surface": ("dimension", "0px"),
    "radius.overlay": ("dimension", "0px"), "radius.tab": ("dimension", "0px"), "radius.row": ("dimension", "0px"),
    "radius.pane": ("dimension", "0px"), "radius.logo": ("dimension", "0px"),
    # type
    "font.family.display": ("fontFamily", "{font.family.sans}"), "font.family.label": ("fontFamily", "{font.family.sans}"),
    "font.size.micro": ("dimension", "9px"), "font.size.2xs": ("dimension", "10px"), "font.size.meta": ("dimension", "12px"),
    "font.size.label": ("dimension", "11px"), "font.size.button": ("dimension", "13px"),
    "font.weight.strong": ("fontWeight", "600"), "font.weight.heavy": ("fontWeight", "700"),
    "font.weight.display": ("fontWeight", "600"), "font.weight.button": ("fontWeight", "400"),
    "font.line-height.body": ("number", "1.35"),
    "label.case": ("string", "uppercase"), "label.tracking": ("dimension", ".04em"),
    "button.case": ("string", "none"), "button.tracking": ("dimension", "0"),
    # lines, focus, icons
    "border.width": ("dimension", "1px"), "focus.width": ("dimension", "1px"), "focus.offset": ("dimension", "-1px"),
    "icon.stroke": ("number", "1.6"), "icon.cap": ("string", "square"), "icon.join": ("string", "miter"),
    # depth + indicators
    "shadow.card": ("shadow", "none"),
    "tab.indicator": ("shadow", "inset 0 2px 0 var(--color-action-primary)"),
    "tab.active-bg": ("color", "var(--color-bg-surface)"), "tab.gap": ("dimension", "0px"), "tab.inset": ("dimension", "0px"),
    "tab.divider": ("dimension", "1px"),
    "row.selected-marker": ("shadow", "none"), "row.inset": ("dimension", "0px"),
    "pane.header-bg": ("color", "var(--color-bg-surface)"), "group.bg": ("color", "var(--color-bg-control)"),
    "group.border": ("color", "var(--color-border-default)"),
    "control.border": ("color", "var(--color-border-default)"),
    # layout
    "layout.gutter": ("dimension", "0px"), "layout.pane-divider": ("color", "var(--color-border-default)"),
    "layout.pane-shadow": ("shadow", "none"),
}
