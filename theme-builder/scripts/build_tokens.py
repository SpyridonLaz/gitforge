#!/usr/bin/env python3
"""Merge, validate, resolve and export W3C (DTCG) design tokens with theme-builder modes.

Usage:
    python build_tokens.py base.tokens.json [override.tokens.json ...] [--check]
                           [--css out.css] [--flat out.json] [--merged out.tokens.json]

- Later files are deep-merged over earlier ones (baseline + direction).
- Aliases "{color.blue.600}" are resolved per mode.
- Modes live in $extensions["theme-builder"].modes, e.g. {"dark": "...", "compact": "..."}.
- --check reports unresolved aliases, cycles, tokens without $type, and proposed tokens.
- --css writes :root (defaults), [data-theme="dark"], [data-density="compact"|"spacious"].
- --flat writes {"light": {...all...}, "dark": {...changed...}, "compact": {...}, "spacious": {...}}.
"""
import argparse
import copy
import json
import re
import sys

ALIAS_RE = re.compile(r"\{([^{}]+)\}")
EXT = "theme-builder"
DARK_MODES = ["dark"]
DENSITY_MODES = ["compact", "spacious"]


def deep_merge(a, b):
    out = copy.deepcopy(a)
    for k, v in b.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict) and "$value" not in v:
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def load_merged(paths):
    tree = {}
    for p in paths:
        with open(p, encoding="utf-8") as fh:
            tree = deep_merge(tree, json.load(fh))
    return tree


def walk(tree, path=(), inherited_type=None):
    """Yield (dotted_path, token_dict, effective_type)."""
    t = tree.get("$type", inherited_type)
    for k, v in tree.items():
        if k.startswith("$") or not isinstance(v, dict):
            continue
        p = path + (k,)
        if "$value" in v:
            yield ".".join(p), v, v.get("$type", t)
        else:
            yield from walk(v, p, t)


def tokens_index(tree):
    return {path: (tok, typ) for path, tok, typ in walk(tree)}


def modes_of(tok):
    return ((tok.get("$extensions") or {}).get(EXT) or {}).get("modes") or {}


def is_alias(v):
    return isinstance(v, str) and ALIAS_RE.fullmatch(v.strip()) is not None


def semantic_keys(tree):
    """Tokens whose default value is an alias (semantic / component tier)."""
    return {p for p, (tok, _) in tokens_index(tree).items() if is_alias(tok["$value"])}


class ResolveError(Exception):
    pass


def fmt(value, typ):
    """Turn DTCG structured values into CSS-ready strings."""
    if isinstance(value, dict):
        if "colorSpace" in value and "components" in value:
            if value.get("hex"):
                return value["hex"]
            c = value["components"]
            if value["colorSpace"] == "srgb":
                s = "#" + "".join(f"{int(round(max(0, min(1, x)) * 255)):02x}" for x in c[:3])
                a = value.get("alpha", 1)
                return s + (f"{int(round(a * 255)):02x}" if a < 1 else "")
            return f"color({value['colorSpace']} {' '.join(map(str, c))})"
        if "value" in value and "unit" in value:
            return f"{value['value']}{value['unit']}"
        if typ == "shadow" or {"offsetX", "offsetY"} <= value.keys():
            parts = [fmt(value.get(k, "0px"), "dimension") for k in ("offsetX", "offsetY", "blur", "spread")]
            s = " ".join(parts) + " " + str(value.get("color", "#000000"))
            return ("inset " if value.get("inset") else "") + s
        if typ == "typography":
            return value  # composite: leave to exporters
        return value
    if isinstance(value, list):
        if typ == "shadow":
            return ", ".join(fmt(v, "shadow") for v in value)
        if typ == "fontFamily":
            return ", ".join(f'"{v}"' if " " in v else v for v in value)
        if typ == "cubicBezier":
            return f"cubic-bezier({', '.join(map(str, value))})"
        return value
    if isinstance(value, (int, float)) and typ == "dimension":
        return f"{value}px"
    return value


def resolve(index, path, mode, stack=()):
    if path in stack:
        raise ResolveError("cycle: " + " -> ".join(stack + (path,)))
    if path not in index:
        raise ResolveError(f"unknown token {{{path}}}" + (f" (referenced from {stack[-1]})" if stack else ""))
    tok, typ = index[path]
    raw = modes_of(tok).get(mode, tok["$value"]) if mode else tok["$value"]

    def sub(v):
        if isinstance(v, str):
            m = ALIAS_RE.fullmatch(v.strip())
            if m:
                return resolve(index, m.group(1), mode, stack + (path,))
            return ALIAS_RE.sub(lambda mm: str(resolve(index, mm.group(1), mode, stack + (path,))), v)
        if isinstance(v, list):
            return [sub(x) for x in v]
        if isinstance(v, dict):
            return {k: sub(x) for k, x in v.items()}
        return v

    return fmt(sub(raw), typ)


def flatten_modes(tree):
    index = tokens_index(tree)
    out = {"light": {p: resolve(index, p, None) for p in index}}
    for mode in DARK_MODES + DENSITY_MODES:
        changed = {}
        for p in index:
            v = resolve(index, p, mode)
            if v != out["light"][p]:
                changed[p] = v
        out[mode] = changed
    return out


def css_name(path):
    return "--" + re.sub(r"[^a-zA-Z0-9-]", "-", path.replace(".", "-"))


def to_css(flat):
    def block(sel, d):
        lines = [f"  {css_name(k)}: {v};" for k, v in d.items() if isinstance(v, (str, int, float))]
        return f"{sel} {{\n" + "\n".join(lines) + "\n}\n" if lines else ""
    css = "/* generated by theme-builder/build_tokens.py */\n"
    css += block(':root, [data-theme="light"]', flat["light"])
    for m in DARK_MODES:
        css += block(f'[data-theme="{m}"]', flat.get(m, {}))
    for m in DENSITY_MODES:
        css += block(f'[data-density="{m}"]', flat.get(m, {}))
    return css


def check(tree):
    index = tokens_index(tree)
    problems, proposed = [], []
    for p, (tok, typ) in index.items():
        if not typ:
            problems.append(f"no $type: {p}")
        ext = (tok.get("$extensions") or {}).get(EXT) or {}
        if ext.get("proposed"):
            proposed.append(p)
        for mode in [None] + list(modes_of(tok)):
            try:
                resolve(index, p, mode)
            except ResolveError as e:
                problems.append(f"{p}{' [' + mode + ']' if mode else ''}: {e}")
    sem = semantic_keys(tree)
    print(f"{len(index)} tokens ({len(index) - len(sem)} primitive, {len(sem)} alias), "
          f"{len(proposed)} proposed, {len(problems)} problems")
    for pr in problems:
        print("  PROBLEM", pr)
    return not problems


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--css")
    ap.add_argument("--flat")
    ap.add_argument("--merged")
    a = ap.parse_args()

    tree = load_merged(a.files)
    ok = check(tree) if a.check else True
    if a.merged:
        with open(a.merged, "w", encoding="utf-8") as fh:
            json.dump(tree, fh, indent=2)
    if a.css or a.flat:
        try:
            flat = flatten_modes(tree)
        except ResolveError as e:
            sys.exit(f"cannot resolve: {e}")
        if a.css:
            with open(a.css, "w", encoding="utf-8") as fh:
                fh.write(to_css(flat))
        if a.flat:
            with open(a.flat, "w", encoding="utf-8") as fh:
                json.dump(flat, fh, indent=2)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
