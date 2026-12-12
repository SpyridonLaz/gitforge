#!/usr/bin/env python3
"""WCAG 2.x contrast checker.

Usage:
    python contrast.py "#1f2937" "#ffffff"                 # one pair (fg bg)
    python contrast.py --tokens final.tokens.json [--mode dark]
        # checks every semantic text/border/action colour against every bg colour
        # using build_tokens.py's resolver; prints failures first.

AA: normal text 4.5, large text / UI components 3.0. AAA: 7.0 / 4.5.
"""
import argparse
import os
import sys


def lum(hexv):
    h = hexv.lstrip("#")[:6]
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def grade(r, ui=False):
    if ui:
        return "AA" if r >= 3 else "FAIL"
    return "AAA" if r >= 7 else "AA" if r >= 4.5 else "AA-large" if r >= 3 else "FAIL"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("colors", nargs="*")
    ap.add_argument("--tokens")
    ap.add_argument("--mode", default="light")
    a = ap.parse_args()

    if a.tokens:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from build_tokens import load_merged, flatten_modes, semantic_keys
        tree = load_merged([a.tokens])
        flat = flatten_modes(tree)
        sem = semantic_keys(tree)  # only check role tokens, not raw primitives
        vals = dict(flat["light"])
        if a.mode != "light":
            vals.update(flat.get(a.mode, {}))
        # semantic colour tokens only (component tokens repeat them and create noise)
        vals = {k: v for k, v in vals.items() if k in sem and k.startswith("color.")
                and isinstance(v, str) and v.startswith("#")}
        canvas = vals.get("color.bg.canvas", "#ffffff" if a.mode == "light" else "#000000")

        def flat(v, under=None):
            """Composite a translucent #rrggbbaa over the canvas so ratios are real."""
            h = v.lstrip("#")
            if len(h) != 8:
                return v
            al = int(h[6:8], 16) / 255
            base = (under or canvas).lstrip("#")[:6]
            mix = [round(int(h[i:i + 2], 16) * al + int(base[i:i + 2], 16) * (1 - al)) for i in (0, 2, 4)]
            return "#" + "".join(f"{c:02x}" for c in mix)

        is_bg = lambda k: k.startswith("color.bg.") and not k.endswith(("overlay", "terminal"))
        bgs = {k: flat(v) for k, v in vals.items() if is_bg(k)}
        fgs = {k: v for k, v in vals.items() if not is_bg(k) and len(v.lstrip("#")) == 6
               and k.split(".")[1] in ("text", "status", "border", "action", "icon", "fg")}
        rows = []
        for fk, fv in fgs.items():
            # "text.on-action" is read on top of action colours, not on page backgrounds
            on = fk.rsplit(".", 1)[-1]
            if on.startswith("on-"):
                target = on[3:]
                pairs = {k: flat(v) for k, v in vals.items() if k.split(".")[1] in (target, "action", "status")
                         and k.rsplit(".", 1)[-1] == target and "on-" not in k} or                         {k: flat(v) for k, v in vals.items() if k == f"color.{target}.primary"}
                ui = False
            else:
                pairs = bgs
                ui = "border" in fk or "action" in fk or "icon" in fk
            for bk, bv in pairs.items():
                r = ratio(fv, bv)
                rows.append((grade(r, ui) == "FAIL", r, fk, fv, bk, bv, grade(r, ui)))
        rows.sort(key=lambda x: (not x[0], x[1]))
        print(f"mode={a.mode}  pairs={len(rows)}  failures={sum(r[0] for r in rows)}")
        for fail, r, fk, fv, bk, bv, g in rows:
            print(f"{'FAIL' if fail else ' ok '}  {r:5.2f}  {g:8}  {fk} {fv}  on  {bk} {bv}")
        return
    if len(a.colors) != 2:
        ap.error("give two colours or --tokens")
    r = ratio(*a.colors)
    print(f"{r:.2f}:1  text={grade(r)}  ui={grade(r, True)}")


if __name__ == "__main__":
    main()
