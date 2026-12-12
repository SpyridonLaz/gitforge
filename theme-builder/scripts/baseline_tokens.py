#!/usr/bin/env python3
"""Build a 3-tier DTCG baseline from a role map, without changing any value.

Input (JSON): {
  "semantic": { "color.bg.canvas": {"light": "#edeef2", "dark": "#0f1015", "source": "--bg"}, ...,
                "control.height.md": {"value": "28px", "compact": "24px", "spacious": "32px", "proposed_modes": true}, ...},
  "component": { "button.primary.bg": "{color.action.primary}", ... },     # optional
  "literal": { "font.family.sans": {"$type": "fontFamily", "$value": [...]}, ... }  # optional, written as-is
}
Colour values become primitives auto-named by hue family and lightness (blue.500, neutral.950,
blue.500-a16 for alpha variants); semantic tokens alias them, with dark values in modes.
Non-colour values are written directly on the semantic token (dimension, shadow...).

Usage: python baseline_tokens.py roles.json out.tokens.json
"""
import colorsys
import json
import sys

FAMILIES = [(15, "red"), (40, "orange"), (65, "amber"), (90, "yellow"), (150, "green"), (185, "teal"),
            (205, "cyan"), (250, "blue"), (275, "indigo"), (300, "violet"), (335, "magenta"), (361, "red")]


def lab_l(h):
    rgb = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
    return 116 * (y ** (1 / 3) if y > 0.008856 else 7.787 * y + 16 / 116) - 16


def prim_name(hexv, taken):
    base, alpha = hexv[:7].lower(), hexv[7:9]
    r, g, b = (int(base[i:i + 2], 16) / 255 for i in (1, 3, 5))
    hue, light, sat = colorsys.rgb_to_hls(r, g, b)
    fam = "neutral" if sat < 0.18 or light < 0.06 or light > 0.97 else next(n for lim, n in FAMILIES if hue * 360 < lim)
    step = max(25, min(975, round((100 - lab_l(base)) * 10 / 25) * 25))
    name = f"{fam}.{step}"
    while name in taken and taken[name] != base:
        step += 5
        name = f"{fam}.{step}"
    taken[name] = base
    if alpha:
        pct = round(int(alpha, 16) / 255 * 100)
        return f"{name}-a{pct}"
    return name


def set_path(tree, path, value):
    node = tree
    parts = path.split(".")
    for p in parts[:-1]:
        node = node.setdefault(p, {})
    node[parts[-1]] = value


def main():
    roles = json.load(open(sys.argv[1], encoding="utf-8"))
    tree, taken, prims = {}, {}, {}

    def prim(hexv):
        hexv = hexv.lower()
        if hexv not in prims:
            prims[hexv] = "color." + prim_name(hexv, taken)
            set_path(tree, prims[hexv], {"$type": "color", "$value": hexv})
        return "{" + prims[hexv] + "}"

    for path, spec in roles["semantic"].items():
        ext = {}
        if "source" in spec:
            ext["source"] = spec["source"]
        if "light" in spec:  # colour with light/dark
            tok = {"$type": "color", "$value": prim(spec["light"])}
            if spec.get("dark") and spec["dark"].lower() != spec["light"].lower():
                ext["modes"] = {"dark": prim(spec["dark"])}
        else:
            tok = {"$type": spec.get("type", "dimension"), "$value": spec["value"]}
            modes = {m: spec[m] for m in ("compact", "spacious") if m in spec}
            if modes:
                ext["modes"] = modes
            if spec.get("proposed_modes"):
                ext["proposed"] = True
        if spec.get("description"):
            tok["$description"] = spec["description"]
        if ext:
            tok["$extensions"] = {"theme-builder": ext}
        set_path(tree, path, tok)
    for path, alias in roles.get("component", {}).items():
        target = roles["semantic"].get(alias.strip("{}"), {})
        typ = "color" if "light" in target else target.get("type", "dimension")
        set_path(tree, path, {"$value": alias, "$type": typ})
    for path, tok in roles.get("literal", {}).items():
        set_path(tree, path, tok)
    json.dump(tree, open(sys.argv[2], "w", encoding="utf-8"), indent=2)
    print(f"{len(prims)} colour primitives, {len(roles['semantic'])} semantic, {len(roles.get('component', {}))} component tokens")


if __name__ == "__main__":
    main()
