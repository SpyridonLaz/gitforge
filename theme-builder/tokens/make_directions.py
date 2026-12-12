"""Generate direction override files for GitGoing from compact palettes.
Each direction only lists the semantic colours it changes (light, dark); new primitives
live under color.<direction>.* so directions never collide with the baseline or each other.
Run from the project root:  python theme-builder/tokens/make_directions.py
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.environ.get("TB_SCRIPTS", ""))
from baseline_tokens import prim_name  # noqa: E402  (theme-builder skill script)
from structure import STRUCTURE  # noqa: E402

SERIF = ["Georgia", "Cambria", "Iowan Old Style", "serif"]
TECH = ["Bahnschrift", "DIN Alternate", "Barlow Semi Condensed", "Roboto Condensed", "Arial Narrow", "sans-serif"]

DIRECTIONS = {
    "crisp": {
        "_why": "Precise IDE: deeper cooler neutrals, electric blue, 12px type, mono labels and numbers, 2px corners, "
                "underline tabs, left-edge selection marker, 2px focus ring. Fixes the audit's contrast failures.",
        "color.bg.canvas": ("#f3f5f8", "#090a0d"), "color.bg.surface": ("#ffffff", "#0f1115"),
        "color.bg.control": ("#f7f8fa", "#161920"), "color.bg.control-hover": ("#e9ecf1", "#1f232c"),
        "color.border.default": ("#d5dae3", "#262b36"), "color.border.strong": ("#7d879b", "#69728a"),
        "color.text.primary": ("#0d1017", "#f2f4f8"), "color.text.secondary": ("#4a5266", "#a3abbd"),
        "color.text.faint": ("#5f6880", "#8690a6"),
        "color.action.primary": ("#1f5fe0", "#4c8dff"), "color.text.accent": ("#1a54c8", "#7aa9ff"),
        "color.action.tint": ("#1f5fe01a", "#4c8dff24"), "color.bg.selected": ("#1f5fe024", "#4c8dff30"),
        "color.text.on-action": ("#ffffff", "#04070d"),
        "color.status.success": ("#1f7442", "#61d190"), "color.status.warning": ("#8a5608", "#f0aa42"),
        "color.status.danger": ("#c0261b", "#e6574c"), "color.text.on-danger": ("#ffffff", "#111111"),
        "color.merge.ours": ("#1f5fe024", "#4c8dff2e"),
        "color.graph.lane-0": ("#1f5fe0", "#4c8dff"),
        "color.bg.terminal": ("#f7f8fa", "#0b0c10"), "color.terminal.fg": ("#1a1c23", "#d7dce2"),
        "color.terminal.selection": ("#1f5fe033", "#4c8dff55"),
        "_struct": {
            "radius.control": "2px", "radius.chip": "2px", "radius.surface": "3px", "radius.overlay": "4px", "radius.logo": "2px",
            "font.family.label": "{font.family.mono}", "font.family.display": "{font.family.mono}",
            "font.size.body": ("12px", {"spacious": "13px"}), "font.size.meta": "11px", "font.size.sm": "11px",
            "font.size.label": "10px", "font.size.button": "12px", "font.size.title": "13px", "font.size.kpi": "28px",
            "font.weight.display": "700", "font.weight.button": "500", "label.tracking": ".08em",
            "focus.width": "2px", "focus.offset": "1px", "icon.stroke": "1.4",
            "tab.indicator": "inset 0 -2px 0 var(--color-action-primary)", "tab.active-bg": "transparent", "tab.divider": "0px",
            "row.selected-marker": "inset 2px 0 0 var(--color-action-primary)",
            "pane.header-bg": "var(--color-bg-canvas)", "group.bg": "transparent", "group.border": "transparent",
            "control.height.md": ("26px", {"compact": "22px", "spacious": "30px"}),
            "size.row": ("22px", {"compact": "20px", "spacious": "26px"}),
        },
    },
    "warm-graphite": {
        "_why": "Soft and roomy: warm greys, amber accent, floating rounded panels on the canvas, pill chips and tabs, "
                "serif titles and numbers, sentence-case labels, round icon strokes, soft card shadows, taller rows.",
        "color.bg.canvas": ("#ebe7e1", "#0e0d0c"), "color.bg.surface": ("#fdfcfa", "#181715"),
        "color.bg.control": ("#f6f4f0", "#201e1b"), "color.bg.control-hover": ("#ece8e2", "#2a2723"),
        "color.border.default": ("#ddd7ce", "#2e2b27"), "color.border.strong": ("#958b7c", "#6e6558"),
        "color.text.primary": ("#1f1c18", "#ece8e1"), "color.text.secondary": ("#5c554b", "#ada597"),
        "color.text.faint": ("#6f685d", "#8e8679"),
        "color.action.primary": ("#a8560f", "#e0883a"), "color.text.accent": ("#9a4f0e", "#eba066"),
        "color.action.tint": ("#a8560f1f", "#e0883a29"), "color.bg.selected": ("#a8560f24", "#e0883a2e"),
        "color.text.on-action": ("#ffffff", "#141210"),
        "color.status.success": ("#2c7542", "#7cc68a"), "color.status.warning": ("#87600c", "#e6c04a"),
        "color.status.danger": ("#b8352a", "#e0645a"), "color.text.on-danger": ("#ffffff", "#141210"),
        "color.merge.ours": ("#a8560f24", "#e0883a2e"),
        "color.graph.lane-0": ("#a8560f", "#e0883a"), "color.graph.lane-1": ("#3a5fb0", "#7b9be0"),
        "color.bg.terminal": ("#0e0d0c", "#0e0d0c"), "color.terminal.fg": ("#e2ddd4", "#e2ddd4"),
        "color.terminal.selection": ("#e0883a44", "#e0883a44"),
        "_struct": {
            "radius.control": "7px", "radius.chip": "999px", "radius.surface": "12px", "radius.overlay": "14px",
            "radius.tab": "7px", "radius.row": "6px", "radius.pane": "12px", "radius.logo": "6px",
            "font.family.display": SERIF, "font.size.title": "16px", "font.size.kpi": "30px", "font.weight.display": "600",
            "font.size.label": "12px", "label.case": "none", "label.tracking": "0",
            "font.weight.button": "500", "focus.width": "2px", "focus.offset": "2px",
            "icon.stroke": "1.75", "icon.cap": "round", "icon.join": "round",
            "shadow.card": "0 1px 2px rgba(0, 0, 0, .14), 0 6px 18px rgba(0, 0, 0, .10)",
            "tab.indicator": "none", "tab.active-bg": "var(--color-bg-control-hover)", "tab.gap": "4px", "tab.inset": "3px 4px",
            "tab.divider": "0px", "row.inset": "4px",
            "layout.gutter": "8px", "layout.pane-divider": "transparent",
            "layout.pane-shadow": "0 0 0 1px var(--color-border-default), 0 2px 8px rgba(0, 0, 0, .08)",
            "control.height.md": ("32px", {"compact": "28px", "spacious": "36px"}),
            "control.height.sm": ("24px", {"compact": "22px", "spacious": "28px"}),
            "size.row": ("28px", {"compact": "24px", "spacious": "32px"}),
            "size.appbar": ("46px", {"compact": "40px", "spacious": "52px"}),
            "size.pane-header": ("34px", {"compact": "30px", "spacious": "38px"}),
            "size.tabs": ("38px", {"compact": "34px", "spacious": "42px"}),
        },
    },
    "deep-teal": {
        "_why": "Bold and technical: blue-black with teal, condensed DIN-style headings and wide-tracked labels, "
                "uppercase buttons, accent-topped cards, thick underline tabs, strong selection bar, heavier icons.",
        "color.bg.canvas": ("#ecf1f2", "#0b1114"), "color.bg.surface": ("#fcfefe", "#10181c"),
        "color.bg.control": ("#f3f7f8", "#152025"), "color.bg.control-hover": ("#e1e9eb", "#1c2a30"),
        "color.border.default": ("#cfdbde", "#22323a"), "color.border.strong": ("#7f949a", "#5a7882"),
        "color.text.primary": ("#142023", "#e2eef0"), "color.text.secondary": ("#4b5f64", "#93a9ae"),
        "color.text.faint": ("#5a6d72", "#7d949a"),
        "color.action.primary": ("#0f7d70", "#2bb3a0"), "color.text.accent": ("#0c6e63", "#5fd0c0"),
        "color.action.tint": ("#0f7d701f", "#2bb3a029"), "color.bg.selected": ("#0f7d7029", "#2bb3a033"),
        "color.text.on-action": ("#ffffff", "#04110f"),
        "color.status.success": ("#3b7a22", "#8bd46a"), "color.status.warning": ("#8a5a08", "#f2b14a"),
        "color.status.danger": ("#c0332a", "#ef6a5e"), "color.text.on-danger": ("#ffffff", "#0b1114"),
        "color.merge.ours": ("#0f7d7024", "#2bb3a02e"), "color.merge.theirs": ("#3b7a2224", "#8bd46a2e"),
        "color.graph.lane-0": ("#0f7d70", "#2bb3a0"), "color.graph.lane-2": ("#4f8a2a", "#8bd46a"),
        "color.bg.terminal": ("#081013", "#081013"), "color.terminal.fg": ("#d3e3e6", "#d3e3e6"),
        "color.terminal.selection": ("#2bb3a044", "#2bb3a044"),
        "_struct": {
            "font.family.display": TECH, "font.family.label": TECH,
            "font.size.label": "12px", "label.tracking": ".12em", "font.size.kpi": "34px", "font.size.title": "16px",
            "button.case": "uppercase", "button.tracking": ".06em", "font.size.button": "11px", "font.weight.button": "600",
            "radius.control": "3px", "radius.chip": "3px", "radius.surface": "4px", "radius.overlay": "6px", "radius.logo": "50%",
            "shadow.card": "inset 0 3px 0 var(--color-action-primary)",
            "tab.indicator": "inset 0 -3px 0 var(--color-action-primary)", "tab.active-bg": "var(--color-action-tint)",
            "row.selected-marker": "inset 3px 0 0 var(--color-action-primary)",
            "icon.stroke": "2", "focus.width": "2px", "focus.offset": "0px",
        },
    },
}


def set_path(tree, path, value):
    node = tree
    for p in path.split(".")[:-1]:
        node = node.setdefault(p, {})
    node[path.split(".")[-1]] = value


for name, spec in DIRECTIONS.items():
    out, taken, prims = {"$description": spec["_why"]}, {}, {}

    def prim(h):
        h = h.lower()
        if h not in prims:
            prims[h] = f"color.{name}.{prim_name(h, taken)}"
            set_path(out, prims[h], {"$type": "color", "$value": h})
        return "{" + prims[h] + "}"

    for path, pair in spec.items():
        if path.startswith("_"):
            continue
        light, dark = pair
        tok = {"$type": "color", "$value": prim(light)}
        if dark.lower() != light.lower():
            tok["$extensions"] = {"theme-builder": {"modes": {"dark": prim(dark)}}}
        set_path(out, path, tok)
    for path, val in spec.get("_struct", {}).items():
        v, modes = val if isinstance(val, tuple) else (val, None)
        typ = STRUCTURE.get(path, ("dimension",))[0]
        tok = {"$type": typ, "$value": v}
        if modes:
            tok["$extensions"] = {"theme-builder": {"modes": modes}}
        set_path(out, path, tok)
    with open(os.path.join(HERE, f"direction-{name}.tokens.json"), "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=2)
    print(f"direction-{name}: {sum(not k.startswith('_') for k in spec)} semantic overrides, {len(prims)} primitives")


# structure layer shared by every direction (Current = these defaults)
struct = {"$description": "Shape, type, depth and layout tokens; defaults equal the shipped app."}
for path, (typ, val) in STRUCTURE.items():
    set_path(struct, path, {"$type": typ, "$value": val, "$extensions": {"theme-builder": {"proposed": True}}})
with open(os.path.join(HERE, "structure.tokens.json"), "w", encoding="utf-8") as fh:
    json.dump(struct, fh, indent=2)
print(f"structure: {len(STRUCTURE)} tokens")
