#!/usr/bin/env python3
"""Scan a project for design values (colours, sizes, fonts, radii, shadows) and
cluster near-duplicates. Read-only. Works across web, Qt, XAML, Flutter and Rust code.

Usage:
    python extract_values.py <project-path> [--out audit.json] [--max-locations 8]

Output JSON:
    { "files_scanned": N,
      "colors":  [ {"value": "#2563eb", "count": 41, "locations": ["src/a.css:12", ...], "cluster": 0}, ... ],
      "color_clusters": [ {"id": 0, "members": ["#2563eb", "#2564ea"], "total": 44} ],
      "lengths": { "padding": [...], "margin": [...], "gap": [...], "radius": [...], "font-size": [...], "other": [...] },
      "fonts":   [ {"value": "Inter", "count": 9, "locations": [...]} ],
      "shadows": [ ... ] }
"""
import argparse
import json
import math
import os
import re
import sys
from collections import defaultdict

SKIP_DIRS = {
    "node_modules", ".git", "dist", "build", "out", "target", ".next", ".nuxt", ".svelte-kit",
    "vendor", "bin", "obj", ".venv", "venv", "__pycache__", ".idea", ".vscode", "coverage",
    ".dart_tool", "Pods", "theme-builder",
}
EXTS = {
    ".css", ".scss", ".sass", ".less", ".styl", ".html", ".htm", ".vue", ".svelte", ".astro",
    ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".php", ".blade.php",
    ".qss", ".qml", ".ui", ".cpp", ".cc", ".h", ".hpp", ".py",
    ".xaml", ".axaml", ".cs",
    ".dart", ".rs", ".slint", ".json", ".toml",
}
MAX_FILE_BYTES = 1_500_000

# ---------- colour patterns ----------
HEX_RE = re.compile(r"(?<![\w&])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-fA-F\w])")
RGB_RE = re.compile(r"rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]+%?))?\s*\)")
HSL_RE = re.compile(r"hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+%?))?\s*\)")
FLUTTER_RE = re.compile(r"Color\(\s*0x([0-9a-fA-F]{8})\s*\)")
RUST_RGB_RE = re.compile(r"(?:from_rgb8?|from_rgba_unmultiplied|from_rgba_premultiplied|from_rgb_additive)\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})")
RUST_HEX_RE = re.compile(r"(?:from_hex\(\s*\"#?|color!\(\s*0x)([0-9a-fA-F]{6,8})")
RUST_FLOAT_RE = re.compile(r"Color::from_rgb\(\s*([01]?\.\d+|[01]\.?0*)\s*,\s*([01]?\.\d+|[01]\.?0*)\s*,\s*([01]?\.\d+|[01]\.?0*)\s*\)")
QT_RGB_RE = re.compile(r"QColor\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})")

# ---------- length patterns ----------
LEN_CTX_RE = re.compile(
    r"(padding|margin|gap|spacing|border-radius|radius|rounding|corner_radius|cornerradius|font-size|fontsize|font_size|"
    r"line-height|width|height|top|left|right|bottom|item_spacing|button_padding|inset)"
    r"[\w-]*\s*[:=(]\s*([^;\n{}]{0,60})", re.IGNORECASE)
NUM_UNIT_RE = re.compile(r"(-?\d*\.?\d+)(px|rem|em|dp|pt|phx|sp)?\b")
FONT_RE = re.compile(r"font-family\s*:\s*([^;\n}]+)|FontFamily(?:=|::new\(|\(\s*)\"?([^\"\n)]+)|fontFamily\s*[:=]\s*['\"]([^'\"]+)", re.IGNORECASE)
SHADOW_RE = re.compile(r"box-shadow\s*:\s*([^;\n}]+)", re.IGNORECASE)


def norm_hex(h):
    h = h.lower()
    if len(h) in (3, 4):
        h = "".join(c * 2 for c in h)
    if len(h) == 8 and h.endswith("ff"):
        h = h[:6]
    return "#" + h


def rgb_to_hex(r, g, b, a=None):
    r, g, b = (max(0, min(255, int(float(x)))) for x in (r, g, b))
    s = f"#{r:02x}{g:02x}{b:02x}"
    if a not in (None, ""):
        a = float(a[:-1]) / 100 if a.endswith("%") else float(a)
        if a < 1:
            s += f"{int(round(a * 255)):02x}"
    return s


def hsl_to_hex(h, s, l, a=None):
    h, s, l = float(h) % 360 / 360, float(s) / 100, float(l) / 100
    def f(n):
        k = (n + h * 12) % 12
        return l - s * min(l, 1 - l) * max(-1, min(k - 3, 9 - k, 1))
    return rgb_to_hex(f(0) * 255, f(8) * 255, f(4) * 255, a)


def hex_to_lab(h):
    h = h.lstrip("#")[:6]
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    x = (lin[0] * 0.4124 + lin[1] * 0.3576 + lin[2] * 0.1805) / 0.95047
    y = (lin[0] * 0.2126 + lin[1] * 0.7152 + lin[2] * 0.0722)
    z = (lin[0] * 0.0193 + lin[1] * 0.1192 + lin[2] * 0.9505) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    fx, fy, fz = f(x), f(y), f(z)
    return (116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz))


def delta_e(a, b):
    return math.dist(hex_to_lab(a), hex_to_lab(b))


def iter_files(root):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        for name in filenames:
            low = name.lower()
            if low.endswith((".min.js", ".min.css", ".lock", "-lock.json", ".map")) or low == "package-lock.json":
                continue
            if any(low.endswith(e) for e in EXTS):
                path = os.path.join(dirpath, name)
                try:
                    if os.path.getsize(path) <= MAX_FILE_BYTES:
                        yield path
                except OSError:
                    pass


def length_bucket(ctx):
    c = ctx.lower()
    if "radius" in c or "rounding" in c:
        return "radius"
    if "font" in c:
        return "font-size"
    if "line-height" in c:
        return "line-height"
    for k in ("padding", "margin", "gap", "spacing", "inset"):
        if k in c:
            return "spacing" if k in ("gap", "spacing", "inset") else k
    return "other"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("root")
    ap.add_argument("--out", default=None)
    ap.add_argument("--max-locations", type=int, default=8)
    ap.add_argument("--cluster-de", type=float, default=3.0, help="Delta-E threshold for near-duplicate colours")
    args = ap.parse_args()

    colors = defaultdict(list)
    lengths = defaultdict(lambda: defaultdict(list))
    fonts = defaultdict(list)
    shadows = defaultdict(list)
    n = 0

    for path in iter_files(args.root):
        n += 1
        rel = os.path.relpath(path, args.root).replace("\\", "/")
        is_json = path.lower().endswith((".json", ".toml"))
        try:
            with open(path, encoding="utf-8", errors="ignore") as fh:
                lines = fh.readlines()
        except OSError:
            continue
        for i, line in enumerate(lines, 1):
            if len(line) > 2000:
                continue
            loc = f"{rel}:{i}"
            for m in HEX_RE.finditer(line):
                # skip things that look like ids/anchors in HTML (href="#abc")
                pre = line[max(0, m.start() - 6):m.start()]
                if "href=" in pre or "url(" in pre:
                    continue
                colors[norm_hex(m.group(1))].append(loc)
            for m in RGB_RE.finditer(line):
                colors[rgb_to_hex(*m.groups())].append(loc)
            for m in HSL_RE.finditer(line):
                colors[hsl_to_hex(*m.groups())].append(loc)
            for m in FLUTTER_RE.finditer(line):
                v = m.group(1)
                colors[norm_hex(v[2:] + v[:2])].append(loc)
            for m in RUST_RGB_RE.finditer(line):
                colors[rgb_to_hex(*m.groups())].append(loc)
            for m in QT_RGB_RE.finditer(line):
                colors[rgb_to_hex(*m.groups())].append(loc)
            for m in RUST_HEX_RE.finditer(line):
                colors[norm_hex(m.group(1))].append(loc)
            for m in RUST_FLOAT_RE.finditer(line):
                colors[rgb_to_hex(*(float(x) * 255 for x in m.groups()))].append(loc)
            if is_json:
                continue
            for m in LEN_CTX_RE.finditer(line):
                bucket = length_bucket(m.group(1))
                for nm in NUM_UNIT_RE.finditer(m.group(2)):
                    num, unit = nm.group(1), nm.group(2) or ""
                    if unit == "" and not path.lower().endswith((".rs", ".dart", ".qml", ".xaml", ".axaml", ".cs", ".ui", ".slint")):
                        continue
                    if float(num) == 0:
                        continue
                    lengths[bucket][f"{num}{unit}"].append(loc)
            for m in FONT_RE.finditer(line):
                val = next(g for g in m.groups() if g)
                first = val.split(",")[0].strip().strip("'\"")
                if first and not first.startswith(("var(", "$", "@", "{")):
                    fonts[first].append(loc)
            for m in SHADOW_RE.finditer(line):
                shadows[m.group(1).strip()].append(loc)

    def pack(d):
        return sorted(
            ({"value": k, "count": len(v), "locations": v[: args.max_locations]} for k, v in d.items()),
            key=lambda x: -x["count"],
        )

    color_list = pack(colors)
    # greedy clustering by frequency
    clusters = []
    for c in color_list:
        if len(c["value"]) != 7:
            c["cluster"] = None
            continue
        for cl in clusters:
            if delta_e(c["value"], cl["members"][0]) < args.cluster_de:
                cl["members"].append(c["value"])
                cl["total"] += c["count"]
                c["cluster"] = cl["id"]
                break
        else:
            cl = {"id": len(clusters), "members": [c["value"]], "total": c["count"]}
            clusters.append(cl)
            c["cluster"] = cl["id"]

    result = {
        "files_scanned": n,
        "colors": color_list,
        "color_clusters": [c for c in clusters if len(c["members"]) > 1],
        "distinct_colors": len(color_list),
        "lengths": {k: pack(v) for k, v in lengths.items()},
        "fonts": pack(fonts),
        "shadows": pack(shadows),
    }
    out = json.dumps(result, indent=2)
    if args.out:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(out)
        dup = sum(len(c["members"]) - 1 for c in result["color_clusters"])
        print(f"Scanned {n} files: {len(color_list)} distinct colours ({dup} near-duplicates), "
              f"{len(fonts)} font families, {sum(len(v) for v in lengths.values())} distinct lengths -> {args.out}")
    else:
        sys.stdout.write(out)


if __name__ == "__main__":
    main()
