"""Build GitForge theme mocks + editor from the app's real DOM and stylesheet.

  python theme-builder/build_mocks.py            (from the project root; TB_SCRIPTS = skill scripts dir)

Reads:  src/renderer/styles.css, theme-builder/screens/dom.json, theme-builder/tokens/*.tokens.json
Writes: theme-builder/mocks/<direction>.html, theme-builder/editor.html, theme-builder/mocks/_app-tokenized.css
"""
import html
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TB = os.path.join(ROOT, "theme-builder")
SCRIPTS = os.environ["TB_SCRIPTS"]
sys.path.insert(0, SCRIPTS)
from build_tokens import load_merged, flatten_modes, to_css  # noqa: E402

DIRECTIONS = [
    ("Current", None, "Slate Blue exactly as the app ships it today (values untouched)."),
    ("Crisp", "crisp", None),
    ("Warm Graphite", "warm-graphite", None),
    ("Deep Teal", "deep-teal", None),
    ("Crisp (refined)", "crisp+refine-crisp", None),
]
VAR_MAP = {  # app variable -> token variable
    "--bg": "color-bg-canvas", "--p1": "color-bg-surface", "--p2": "color-bg-control", "--p3": "color-bg-control-hover",
    "--ln": "color-border-default", "--ln2": "color-border-strong", "--tx": "color-text-primary",
    "--mu": "color-text-secondary", "--mu2": "color-text-faint", "--ac": "color-action-primary",
    "--acx": "color-text-accent", "--acf": "color-action-tint", "--sel": "color-bg-selected",
    "--onac": "color-text-on-action", "--ok": "color-status-success", "--wa": "color-status-warning",
    "--er": "color-status-danger", "--addb": "color-diff-added-bg", "--addt": "color-diff-added-text",
    "--delb": "color-diff-deleted-bg", "--delt": "color-diff-deleted-text", "--mo": "color-merge-ours",
    "--mt": "color-merge-theirs", "--mx": "color-merge-conflict", "--mb": "color-merge-both",
    "--term": "color-bg-terminal", **{f"--g{i}": f"color-graph-lane-{i}" for i in range(8)},
    "--font": "font-family-sans", "--mono": "font-family-mono", "--lh": "size-code-line",
}
SIZE = {"28px": "control-height-md", "22px": "control-height-sm", "24px": "size-row", "30px": "size-pane-header",
        "32px": "size-tabs", "34px": "size-toolbar", "40px": "size-appbar"}
SPACE = {"4px": "space-xs", "6px": "space-sm", "8px": "space-md", "10px": "space-lg", "12px": "space-xl", "20px": "space-page"}


def tokenized_app_css():
    css = open(os.path.join(ROOT, "src/renderer/styles.css"), encoding="utf-8").read()
    # drop the two theme blocks, replace with one alias block onto the tokens
    css = re.sub(r":root\s*\{.*?\n\}\n", "", css, count=1, flags=re.S)
    css = re.sub(r":root\.light\s*\{.*?\n\}\n", "", css, count=1, flags=re.S)
    alias = ":root {\n" + "\n".join(f"  {k}: var(--{v});" for k, v in VAR_MAP.items()) + "\n}\n"
    # density: fixed control/row heights and widths -> size tokens
    css = re.sub(r"\b(height|width|min-height):\s*(\d+px)",
                 lambda m: f"{m.group(1)}: var(--{SIZE[m.group(2)]})" if m.group(2) in SIZE else m.group(0), css)
    # density: spacing inside padding / gap declarations

    def spc(m):
        vals = re.sub(r"\b(\d+px)\b", lambda n: f"var(--{SPACE[n.group(1)]})" if n.group(1) in SPACE else n.group(1), m.group(2))
        return f"{m.group(1)}: {vals}"
    css = re.sub(r"\b(padding|gap):\s*([^;}]+)", spc, css)
    # literals found by the audit
    css = re.sub(r"color:\s*#111\b", "color: var(--color-text-on-danger)", css)
    css = css.replace("box-shadow: 0 16px 48px rgba(0, 0, 0, .45)", "box-shadow: var(--shadow-modal)")
    css = css.replace("box-shadow: 0 10px 30px rgba(0, 0, 0, .4)", "box-shadow: var(--shadow-menu)")
    css = css.replace("box-shadow: 0 8px 24px rgba(0, 0, 0, .35)", "box-shadow: var(--shadow-toast)")
    css = css.replace("background: rgba(5, 7, 10, .55)", "background: var(--color-bg-overlay)")
    css = structure_rewrite(css)
    # mock page: the app frame is a fixed 1440x900 window instead of the viewport
    frame = """
/* --- mock shell --- */
html, body { height: auto; }
body.mock { overflow: auto; user-select: text; }
.frame { width: 1440px; height: 900px; position: relative; overflow: hidden; border: 1px solid var(--color-border-strong);
  zoom: var(--mock-zoom, 1); flex: none; }
.frame #app { height: 100%; }
.frame .modal-back, .frame .menu, .frame #toasts { position: absolute; }
"""
    return alias + css + STRUCTURE_CSS + frame


FONT_SIZE = {"9px": "font-size-micro", "10px": "font-size-2xs", "10.5px": "font-size-2xs", "11px": "font-size-sm",
             "12px": "font-size-meta", "13px": "font-size-body", "14px": "font-size-title", "22px": "font-size-kpi"}


def structure_rewrite(css):
    """Point the app's shape/type/depth literals at structure tokens (defaults = shipped values)."""
    css = re.sub(r"font-size:\s*([\d.]+px)", lambda m: f"font-size: var(--{FONT_SIZE[m.group(1)]})" if m.group(1) in FONT_SIZE else m.group(0), css)
    css = css.replace("font: 13px/1.35 var(--font)", "font: var(--font-size-body)/var(--font-line-height-body) var(--font)")
    css = css.replace("font-weight: 600", "font-weight: var(--font-weight-strong)").replace("font-weight: 700", "font-weight: var(--font-weight-heavy)")
    css = re.sub(r"1px solid var\(--(ln2?|ac)\)", lambda m: f"var(--border-width) solid var(--{m.group(1)})", css)
    css = css.replace("text-transform: uppercase", "text-transform: var(--label-case)").replace("letter-spacing: .04em", "letter-spacing: var(--label-tracking)")
    css = css.replace("box-shadow: inset 0 2px 0 var(--ac)", "box-shadow: var(--tab-indicator)")
    css = css.replace("stroke-width: 1.6; stroke-linecap: square; stroke-linejoin: miter",
                      "stroke-width: var(--icon-stroke); stroke-linecap: var(--icon-cap); stroke-linejoin: var(--icon-join)")
    css = css.replace(":focus-visible { outline: 1px solid var(--ac); outline-offset: -1px; }",
                      ":focus-visible { outline: var(--focus-width) solid var(--ac); outline-offset: var(--focus-offset); }")
    return css


STRUCTURE_CSS = """
/* --- structure layer (theme-builder): shape, type, depth, layout --- */
.btn, .in, .rb, .mgut .ab, .busy { border-radius: var(--radius-control); }
.seg .btn { border-radius: 0; }
.seg .btn:first-child { border-radius: var(--radius-control) 0 0 var(--radius-control); }
.seg .btn:last-child { border-radius: 0 var(--radius-control) var(--radius-control) 0; }
.btn { font-size: var(--font-size-button); font-weight: var(--font-weight-button); text-transform: var(--button-case); letter-spacing: var(--button-tracking); }
.btn.xs { font-size: var(--font-size-sm); }
.chip, .refchip, .kbd, .rb .badge { border-radius: var(--radius-chip); }
.card, .kpi, .gcard, .affects, .term-sample, .banner { border-radius: var(--radius-surface); }
.card, .kpi, .gcard { box-shadow: var(--shadow-card); }
.modal, .menu, .toast { border-radius: var(--radius-overlay); }
.modal { overflow: hidden; }
.tabs { gap: var(--tab-gap); padding: var(--tab-inset); }
.tab { border-radius: var(--radius-tab); border-right-width: var(--tab-divider); }
.tab.on { background: var(--tab-active-bg); }
.r.sel, .grow2.sel { box-shadow: var(--row-selected-marker); }
.r { border-radius: var(--radius-row); margin: 0 var(--row-inset); }
.card .title, .kpi .v, .modal .mh, .appbar .b { font-family: var(--font-family-display); }
.kpi .v, .card .title { font-weight: var(--font-weight-display); }
label.lb, .ph, .ghead, .grp, .gcard h3, .shot-title { font-family: var(--font-family-label); }
label.lb, .ph, .ghead, .gcard h3 { font-size: var(--font-size-label); }
.logo { border-radius: var(--radius-logo); }
.logo::after { border-radius: inherit; }
#screen-body > .row.grow { gap: var(--layout-gutter); padding: var(--layout-gutter); background: var(--color-bg-canvas); }
#screen-body > .row.grow > .rail, #screen-body > .row.grow > .dock, #screen-body > .row.grow > .pane {
  border-radius: var(--radius-pane); overflow: hidden; border-right-color: var(--layout-pane-divider); box-shadow: var(--layout-pane-shadow); }
.in { border-color: var(--control-border); }
.ph { background: var(--pane-header-bg); }
.grp { background: var(--group-bg); border-color: var(--group-border); }
#screen-body > .row.grow > .splitter-v { margin: 0 calc(-2px - var(--layout-gutter) / 2); }
"""


def strip_ids(fragment):
    # keep ids the stylesheet targets; screens are repeated on the page
    return fragment.replace(' id="toasts"', "")


def gallery():
    sw = lambda v, label: f'<div class="sw"><span style="background:var(--{v})"></span><code>{label}</code></div>'
    swatches = "".join(sw(v, k) for k, v in VAR_MAP.items() if v.startswith("color-"))
    return f"""
<section class="gal">
  <h2>Component gallery</h2>
  <div class="gal-grid">
    <div class="gcard"><h3>Buttons</h3><div class="row wrap">
      <button class="btn">Default</button><button class="btn pri">Primary</button><button class="btn dn">Danger</button>
      <button class="btn dn solid">Delete</button><button class="btn gh">Ghost</button><button class="btn on">Toggled</button>
      <button class="btn" disabled>Disabled</button><button class="btn xs">Extra small</button>
      <span class="seg"><button class="btn on">Unified</button><button class="btn">Side-by-side</button></span></div></div>
    <div class="gcard"><h3>Inputs</h3><div class="col" style="gap:8px">
      <input class="in" placeholder="Filter projects"><select class="in"><option>origin</option></select>
      <textarea class="in" rows="2">Commit message</textarea>
      <div class="row"><label class="check"><input type="checkbox" checked> Amend</label><label class="check"><input type="checkbox"> Sign-off</label>
      <label class="lb">Label</label><span class="kbd">Ctrl+`</span></div></div></div>
    <div class="gcard"><h3>Chips &amp; refs</h3><div class="row wrap">
      <span class="chip">chip</span><span class="chip ac">.agentic</span><span class="chip ok">clean</span><span class="chip wa">3 changed</span>
      <span class="chip er">1 conflict</span><span class="chip fill">code 1</span>
      <span class="refchip local cur">main</span><span class="refchip local">feature/greeting</span><span class="refchip remote">origin/main</span>
      <span class="refchip tag">v0.2.0</span><span class="refchip head">HEAD</span></div></div>
    <div class="gcard"><h3>Lists &amp; status</h3><div class="pane" style="border:1px solid var(--ln)">
      <div class="grp">Changes · 4</div>
      <div class="r"><span class="st st-A">A</span><span class="nm">usage.md</span><span class="mu2 sm">docs</span></div>
      <div class="r sel"><span class="st st-M">M</span><span class="nm">app.js</span><span class="mu2 sm">src</span></div>
      <div class="r"><span class="st st-D">D</span><span class="nm">old.txt</span></div>
      <div class="r"><span class="st st-U">U</span><span class="nm">merge.js</span><span class="end"><button class="btn xs">Resolve</button></span></div></div></div>
    <div class="gcard"><h3>Diff</h3><div class="code">
      <div class="hk">@@ -1,4 +1,4 @@<span class="end"><button class="btn xs">Stage</button></span></div>
      <div class="dl"><span class="n">1</span><span class="t">function greet(name) {{</span></div>
      <div class="dl d"><span class="n">2</span><span class="t">  return 'Hello ' + name;</span></div>
      <div class="dl a"><span class="n">2</span><span class="t">  return 'Hello, ' + name.trim();</span></div>
      <div class="dl f"><span class="n"></span><span class="t"> </span></div></div></div>
    <div class="gcard"><h3>Merge chunks</h3><div class="code">
      <div class="dl mchunk ch-ours"><span class="n">1</span><span class="t">ours only</span></div>
      <div class="dl mchunk ch-theirs"><span class="n">2</span><span class="t">theirs only</span></div>
      <div class="dl mchunk ch-both"><span class="n">3</span><span class="t">changed on both</span></div>
      <div class="dl mchunk ch-conflict cur"><span class="n">4</span><span class="t">conflict (current)</span></div>
      <div class="dl mchunk done"><span class="n">5</span><span class="t">resolved</span></div></div></div>
    <div class="gcard"><h3>Banners, toasts</h3><div class="col" style="gap:8px">
      <div class="banner"><b>Merge in progress</b><span class="erx">1 file(s) with conflicts</span></div>
      <div class="banner info">Rebase paused at 2/5</div>
      <div class="toast" style="position:static">Pushed main → origin/main</div>
      <div class="toast err" style="position:static">git push failed: rejected</div>
      <div class="toast info" style="position:static">Fetched 3 remotes</div></div></div>
    <div class="gcard"><h3>Dialog &amp; menu</h3><div class="row" style="align-items:flex-start;gap:14px">
      <div class="modal danger" style="width:300px"><div class="mh">Hard reset main?</div>
        <div class="mb"><div class="affects">src/app.js<br>docs/usage.md</div><span class="mu">This cannot be undone.</span></div>
        <div class="mf"><button class="btn">Cancel</button><button class="btn dn solid">Reset</button></div></div>
      <div class="menu" style="position:static;min-width:180px"><div class="mi">Checkout</div><div class="mi">New branch…</div>
        <div class="msep"></div><div class="mi dn">Delete branch</div><div class="mi dis">Push</div></div></div></div>
    <div class="gcard"><h3>KPI &amp; cards</h3><div class="row" style="align-items:stretch">
      <div class="kpi on" style="width:140px"><span class="mu sm">Unpushed</span><span class="v">2</span><span class="mu sm">repositories</span></div>
      <div class="card conf" style="width:160px"><span class="title">alpha</span><span class="chip er">1 conflict</span></div>
      <div class="card norepo" style="width:160px"><span class="title">gamma</span><span class="mu sm">No git repository</span></div></div></div>
    <div class="gcard"><h3>Console</h3><div class="term-sample">PS C:\\Projects\\alpha&gt; git status<br>On branch main<br><span class="tsel">Your branch is ahead of 'origin/main' by 3 commits.</span><br>PS C:\\Projects\\alpha&gt; claude</div></div>
    <div class="gcard"><h3>Graph lanes</h3><div class="row">{''.join(f'<span class="lane" style="background:var(--g{i})"></span>' for i in range(8))}</div></div>
    <div class="gcard wide"><h3>Colour roles</h3><div class="sws">{swatches}</div></div>
  </div>
</section>"""


GALLERY_CSS = """
.gal { padding: 24px 0 40px; color: var(--tx); font: 13px/1.35 var(--font); }
.gal h2 { font-size: 16px; margin: 0 0 12px; }
.gal-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 14px; }
.gcard { background: var(--p1); border: 1px solid var(--ln); padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.gcard.wide { grid-column: 1 / -1; }
.gcard h3 { margin: 0; text-transform: var(--label-case); letter-spacing: var(--label-tracking); color: var(--mu); }
.row.wrap { flex-wrap: wrap; }
.term-sample { background: var(--color-bg-terminal); color: var(--color-terminal-fg); font: 12px/18px var(--mono); padding: 8px 10px; }
.tsel { background: var(--color-terminal-selection); }
.lane { width: 28px; height: 14px; display: inline-block; }
.sws { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
.sw { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--mu); }
.sw span { width: 22px; height: 22px; border: 1px solid var(--ln2); flex: none; }
"""


def screens_html(dom):
    titles = [("home", "Projects overview"), ("alpha", "Repository · Log + Commit tool window"), ("merge", "Merge resolver")]
    out = []
    for key, title in titles:
        out.append(f'<h2 class="shot-title">{title}</h2><div class="frame">{strip_ids(dom[key])}</div>')
    return "\n".join(out)


def page(name, why, token_css, app_css, body):
    return f"""<!DOCTYPE html>
<html lang="en" data-theme="dark" data-density="comfortable">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>GitForge theme: {html.escape(name)}</title>
<meta name="claude:search" content="Theme mock for the GitForge desktop git manager in the {html.escape(name)} direction. Shows the projects overview, repository log and three-way merge screens plus a component gallery, with dark/light and compact/comfortable/spacious toggles. A design-system preview or theme comparison sheet.">
<style>{token_css}</style>
<style>{app_css}{GALLERY_CSS}
.mock-head {{ position: sticky; top: 0; z-index: 400; display: flex; gap: 12px; align-items: center; padding: 10px 20px;
  background: var(--p1); border-bottom: 1px solid var(--ln); color: var(--tx); font: 13px/1.35 var(--font); }}
.mock-head .btn {{ text-transform: none; letter-spacing: 0; font-size: 13px; }}
.mock-head h1 {{ font-size: 15px; margin: 0; }} .mock-head p {{ margin: 0; color: var(--mu); }}
.mock-body {{ padding: 16px 20px; display: flex; flex-direction: column; gap: 10px; background: var(--bg); }}
.shot-title {{ font-weight: 600; font-size: 12px; color: var(--mu); text-transform: var(--label-case); letter-spacing: var(--label-tracking); margin: 14px 0 0; }}
.note {{ color: var(--mu2); font-size: 11px; }}
</style></head>
<body class="mock">
<div class="mock-head"><h1>GitForge — {html.escape(name)}</h1><p>{html.escape(why)}</p><span class="spacer"></span>
  <span class="seg"><button class="btn on" data-set="theme=dark">Dark</button><button class="btn" data-set="theme=light">Light</button></span>
  <span class="seg"><button class="btn" data-set="density=compact">Compact</button><button class="btn on" data-set="density=comfortable">Comfortable</button><button class="btn" data-set="density=spacious">Spacious</button></span>
</div>
<div class="mock-body">
<p class="note">Screens are the app's real rendered DOM (fixture workspace) with its own stylesheet, re-pointed at this direction's tokens. Compact / spacious density modes are proposals.</p>
{body}
</div>
<script>
document.querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', () => {{
  const [k, v] = b.dataset.set.split('=');
  document.documentElement.dataset[k] = v;
  b.parentElement.querySelectorAll('.btn').forEach(x => x.classList.toggle('on', x === b));
}}));
</script>
</body></html>"""


def main():
    dom = json.load(open(os.path.join(TB, "screens/dom.json"), encoding="utf-8"))
    app_css = tokenized_app_css()
    os.makedirs(os.path.join(TB, "mocks"), exist_ok=True)
    open(os.path.join(TB, "mocks/_app-tokenized.css"), "w", encoding="utf-8").write(app_css)
    body = screens_html(dom) + gallery()
    base = os.path.join(TB, "tokens/baseline.tokens.json")
    sets = {}
    for name, slug, why in DIRECTIONS:
        parts = slug.split("+") if slug else []
        files = [base, os.path.join(TB, "tokens/structure.tokens.json")] + [
            os.path.join(TB, f"tokens/{'direction-' + s if i == 0 else s}.tokens.json") for i, s in enumerate(parts)]
        tree = load_merged(files)
        why = why or tree.get("$description", "")
        sets[name] = tree
        token_css = to_css(flatten_modes(tree))
        fname = (parts[-1] if parts else "current")
        open(os.path.join(TB, f"mocks/{fname}.html"), "w", encoding="utf-8").write(page(name, why, token_css, app_css, body))
        print("mock:", f"mocks/{fname}.html")
    # editor
    tpl = open(os.path.join(os.path.dirname(SCRIPTS), "assets/editor-template.html"), encoding="utf-8").read()
    tpl = re.sub(r'(<script id="token-sets" type="application/json">).*?(</script>)',
                 lambda m: m.group(1) + "\n" + json.dumps(sets).replace("</", "<\\/") + "\n" + m.group(2), tpl, flags=re.S)
    tpl = re.sub(r'(<style id="preview-css">).*?(</style>)',
                 lambda m: m.group(1) + app_css + GALLERY_CSS +
                 "\n#preview { padding: 16px; background: var(--bg); --mock-zoom: .7; }\n.shot-title { font-weight: 600; font-size: 12px; color: var(--mu); text-transform: var(--label-case); margin: 14px 0 6px; }\n" + m.group(2),
                 tpl, flags=re.S)
    tpl = re.sub(r'(<div id="preview">).*?(</div>\s*</main>)',
                 lambda m: m.group(1) + body + "\n    " + m.group(2), tpl, flags=re.S)
    tpl = tpl.replace("<title>Theme editor</title>", "<title>GitForge theme editor</title>\n<meta name=\"claude:search\" content=\"Interactive theme editor for the GitForge desktop git manager. Switch between four colour directions, dark or light and three densities, retarget colour roles or edit raw colours, and watch the real app screens update; export the result as design tokens or CSS. A design-token editor or theme customizer.\">").replace(">Theme editor</h1>", ">GitForge theme</h1>")
    open(os.path.join(TB, "editor.html"), "w", encoding="utf-8").write(tpl)
    print("editor: editor.html")


if __name__ == "__main__":
    main()
