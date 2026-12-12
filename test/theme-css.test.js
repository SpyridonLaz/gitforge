'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const CSS_PATH = path.join(ROOT, 'src/renderer/styles.css');
const css = fs.readFileSync(CSS_PATH, 'utf8');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const RUNTIME_VARS = new Set(['--gcols']); // set from JS

// Return the body of the first top-level block whose selector equals `sel`.
function block(sel) {
  const re = new RegExp(String.raw`(^|\n)` + sel.replace(/[.]/g, '\\.') + String.raw`\s*\{([^}]*)\}`);
  const m = re.exec(css);
  assert.ok(m, `block ${sel} present`);
  return m[2];
}
const declared = (body) => new Set([...body.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const darkVars = declared(block(':root'));
const lightVars = declared(block(':root.light'));

test('theme css: dark :root defines the app short variable names', () => {
  for (const v of ['--bg', '--p1', '--p2', '--p3', '--ln', '--ln2', '--tx', '--mu', '--mu2', '--ac', '--acx', '--acf',
    '--sel', '--onac', '--ok', '--wa', '--er', '--addb', '--addt', '--delb', '--delt', '--mo', '--mt', '--mx', '--mb',
    '--term', '--tfg', '--tsel', '--g0', '--g1', '--g2', '--g3', '--g4', '--g5', '--g6', '--g7', '--font', '--mono',
    '--lh', '--size-row']) {
    assert.ok(darkVars.has(v), `${v} defined in :root`);
  }
});

test('theme css: every var(--x) used is defined in :root (or a runtime var)', () => {
  const used = new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
  const missing = [...used].filter((v) => !darkVars.has(v) && !RUNTIME_VARS.has(v));
  assert.deepEqual(missing, []);
});

test('theme css: :root.light only overrides vars that :root defines', () => {
  const extra = [...lightVars].filter((v) => !darkVars.has(v));
  assert.deepEqual(extra, []);
});

test('theme css: light theme overrides the core palette and terminal colours', () => {
  for (const v of ['--bg', '--p1', '--tx', '--term', '--tfg', '--tsel']) {
    assert.ok(lightVars.has(v), `${v} overridden in :root.light`);
  }
});

test('theme css: no leftover var(--color-...) token names or unresolved placeholders', () => {
  assert.doesNotMatch(css, /var\(\s*--color-/);
  assert.doesNotMatch(css, /--color-[\w-]+\s*:/);
  assert.doesNotMatch(css, /undefined|\{\{|\}\}|\bNone\b/);
});

test('theme css: braces are balanced and custom property values are non-empty', () => {
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
  assert.doesNotMatch(css, /--[\w-]+\s*:\s*;/);
});

test('theme css: --size-row token is 22px', () => {
  assert.match(block(':root'), /--size-row:\s*22px/);
});

test('theme css: hard-coded #111 text colour was replaced by a token', () => {
  assert.doesNotMatch(css, /color:\s*#111\b/);
});

// Return the declaration block body of the first rule whose selector is exactly `sel`.
const rule = (sel) => block(sel);
const prop = (sel, name) => {
  const m = new RegExp(String.raw`(?:^|[;\s])` + name + String.raw`:\s*([^;]+)`).exec(rule(sel));
  assert.ok(m, `${sel} has ${name}`);
  return m[1].trim();
};

test('theme css: graph row, .r, .grow2 and .grow2 .gcell heights all follow var(--size-row)', () => {
  for (const sel of ['.r', '.grow2', '.grow2 .gcell']) {
    assert.equal(prop(sel, 'height'), 'var(--size-row)', `${sel} height`);
  }
});

test('theme css: density-token sizes are applied by selector', () => {
  const expect = {
    '.btn': ['height', 'var(--control-height-md)'], '.btn.xs': ['height', 'var(--control-height-sm)'],
    '.btn.xs.sq': ['width', 'var(--control-height-sm)'], '.statusbar': ['height', 'var(--size-statusbar)'],
  };
  for (const [sel, [p, v]] of Object.entries(expect)) assert.equal(prop(sel, p), v, `${sel} ${p}`);
  assert.match(block(':root'), /--size-statusbar:\s*24px/);
});

test('theme css: fixed-size rules stay literal (not tokenised)', () => {
  assert.equal(prop('.rail', 'width'), '40px');
  assert.equal(prop('.rb', 'width'), '32px');
  assert.equal(prop('.rb', 'height'), '32px');
  assert.equal(prop('.tabs.sm', 'height'), '28px');
  assert.equal(prop('.mgut .ab', 'width'), '22px');
  assert.equal(prop('.mgut .ab', 'height'), '18px');
  assert.equal(prop('.modal .mh', 'height'), '40px');
});

test('theme css: .grp keeps room for xs buttons plus its 1px top and bottom borders', () => {
  assert.equal(prop('.grp', 'height'), 'max(var(--size-row), calc(var(--control-height-sm) + 2px))');
  assert.match(rule('.grp'), /border-top:\s*1px/);
  assert.match(rule('.grp'), /border-bottom:\s*1px/);
  const px = (n) => parseFloat(new RegExp('--' + n + String.raw`:\s*([\d.]+)px`).exec(block(':root'))[1]);
  const grp = Math.max(px('size-row'), px('control-height-sm') + 2);
  assert.ok(grp - 2 >= px('control-height-sm'), 'inner height fits a btn xs');
  assert.equal(grp, 24);
});

test('theme css: xterm viewport rule is present', () => {
  assert.match(css, /\.xterm-viewport/);
});

test('apply_theme.py is deterministic and reproduces the committed stylesheet', (t) => {
  const py = spawnSync('python', ['--version']);
  if (py.error || py.status !== 0) return t.skip('python not available');
  const before = fs.readFileSync(CSS_PATH);
  try {
    const run = () => spawnSync('python', ['theme-builder/apply_theme.py', 'crisp', 'refine-crisp'], {
      cwd: ROOT, env: { ...process.env, TB_SCRIPTS: 'theme-builder/scripts', PYTHONIOENCODING: 'utf-8' }, encoding: 'utf8',
    });
    const r1 = run();
    assert.equal(r1.status, 0, r1.stderr);
    const a = fs.readFileSync(CSS_PATH);
    const r2 = run();
    assert.equal(r2.status, 0, r2.stderr);
    const b = fs.readFileSync(CSS_PATH);
    const lf = (buf) => buf.toString('utf8').replace(/\r/g, '');
    assert.equal(lf(a), lf(b), 'two runs identical');
    assert.equal(lf(a), lf(before), 'regenerated output equals the working-tree file (CRLF-normalised)');
  } finally {
    fs.writeFileSync(CSS_PATH, before);
  }
});

test('generator reads theme-builder/base.css, never git, and output has no stacked layers', () => {
  const py = read('theme-builder/apply_theme.py').split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n'); // code only
  assert.match(py, /BASE_FILE\s*=\s*os\.path\.join\(TB,\s*"base\.css"\)/);
  assert.match(py, /open\(BASE_FILE\b/);
  assert.doesNotMatch(py, /BASE_REF/);
  assert.doesNotMatch(py, /git show|HEAD/);
  assert.doesNotMatch(py, /["']git["']/);
  const base = read('theme-builder/base.css');
  assert.doesNotMatch(base, /structure layer \(theme-builder\)/);
  assert.doesNotMatch(base, /Generated by theme-builder/);
  assert.equal((css.match(/structure layer \(theme-builder\)/g) || []).length, 1, 'one structure layer marker');
  assert.equal((css.match(/\.xterm-viewport\s*\{/g) || []).length, 1, 'one xterm-viewport rule');
  assert.equal((css.match(/^:root\s*\{/gm) || []).length, 1, 'one :root block');
});

// --- JS wiring (static) ---

test('log.js graphCell uses its ROW parameter for height, never a literal', () => {
  const src = read('src/renderer/js/log.js');
  const start = src.indexOf('function graphCell(row, width, ROW)');
  assert.ok(start >= 0, 'graphCell(row, width, ROW) signature');
  const body = src.slice(start, src.indexOf('function refChips', start));
  assert.match(body, /svg\('svg',\s*\{[^}]*height:\s*ROW\b/);
  assert.doesNotMatch(body, /svg\('svg',\s*\{[^}]*height:\s*\d/);
  assert.match(body, /ROW \/ 2/);
});

test('log.js graphCell output height tracks the ROW argument (behavioural)', () => {
  const src = read('src/renderer/js/log.js');
  const start = src.indexOf('function graphCell(row, width, ROW)');
  const body = src.slice(start, src.indexOf('function refChips', start));
  const mk = (ROW) => {
    const calls = [];
    const svg = (tag, attrs) => { calls.push([tag, attrs]); return { appendChild() {}, setAttribute() {} }; };
    new Function('svg', 'LANE', 'laneColor', body + '; return graphCell;')(svg, 12, () => 'c')(
      { segments: [], col: 0, color: 0, merge: false }, 1, ROW);
    return calls.find((c) => c[0] === 'svg')[1].height;
  };
  assert.equal(mk(22), 22);
  assert.equal(mk(31), 31);
});

test('log.js paintRows passes the --size-row value into graphCell', () => {
  const src = read('src/renderer/js/log.js');
  assert.match(src, /const rowH = parseFloat\(App\.cssVar\('--size-row'/);
  assert.match(src, /graphCell\(row, width, rowH\)/);
  assert.doesNotMatch(src, /graphCell\(row, width, \d+\)/);
});

test('console.js Terminal options use termTheme() and set minimumContrastRatio', () => {
  const con = read('src/renderer/js/console.js');
  const i = con.indexOf('new window.Terminal(');
  assert.ok(i >= 0, 'new window.Terminal(');
  const opts = con.slice(i, con.indexOf('});', i));
  assert.match(opts, /theme:\s*termTheme\(\)/);
  assert.match(opts, /minimumContrastRatio:\s*(?:[4-9]|1\d)(?:\.\d+)?\b/);
  assert.doesNotMatch(opts, /theme:\s*\{/);
});


test('App.cssVar: reads computed value, trims, falls back when empty', () => {
  const line = read('src/renderer/js/core.js').split(String.fromCharCode(10)).find((l) => /const cssVar = /.test(l));
  assert.ok(line);
  const make = (val) => new Function('document', 'getComputedStyle',
    line.replace('const cssVar =', 'return') + ';')(
    { documentElement: {} }, () => ({ getPropertyValue: () => val }));
  assert.equal(make('  22px ')('--size-row', '24'), '22px');
  assert.equal(make('')('--size-row', '24'), '24');
  assert.equal(make('  ')('--x'), '');
});

test('wiring: applyTheme emits theme:changed; console and log consume theme vars', () => {
  assert.match(read('src/renderer/js/app.js'), /bus\.emit\(\s*'theme:changed'/);
  const con = read('src/renderer/js/console.js');
  assert.match(con, /theme:changed/);
  assert.match(con, /--tfg/);
  assert.match(con, /--tsel/);
  assert.match(con, /options.theme = theme/);
  assert.match(read('src/renderer/js/log.js'), /cssVar\(\s*'--size-row'/);
  assert.match(read('src/main.js'), /backgroundColor:\s*'#090a0d'/i);
});

// --- R-49: console theme behaviour ---
const conSrc = () => read('src/renderer/js/console.js');
function loadTermTheme(vars) {
  const src = conSrc();
  const a = src.indexOf('const termTheme = ');
  const b = src.indexOf('App.bus.on(', a);
  assert.ok(a >= 0 && b > a, 'termTheme located');
  const cssVar = (n, fb) => (n in vars ? vars[n] : fb);
  return new Function('cssVar', src.slice(a, b) + '; return termTheme;')(cssVar);
}

test('console.js termTheme takes background/foreground/cursor/selection from --term/--tfg/--tsel', () => {
  const t = loadTermTheme({ '--term': '#111111', '--tfg': '#222222', '--tsel': '#33333355' })();
  assert.equal(t.background, '#111111');
  assert.equal(t.foreground, '#222222');
  assert.equal(t.cursor, '#222222');
  assert.equal(t.cursorAccent, '#111111');
  assert.equal(t.selectionBackground, '#33333355');
  const u = loadTermTheme({ '--term': '#abcdef', '--tfg': '#fedcba', '--tsel': '#01020355' })();
  assert.notEqual(u.background, t.background);
  assert.equal(u.background, '#abcdef');
});

test('console.js termTheme falls back to dark defaults when variables are missing', () => {
  const t = loadTermTheme({})();
  assert.match(t.background, /^#[0-9a-f]{6}$/i);
  assert.match(t.foreground, /^#[0-9a-f]{6}$/i);
});

test('console.js theme:changed handler applies the new theme to every terminal', () => {
  const src = conSrc();
  const a = src.indexOf("App.bus.on('theme:changed'");
  assert.ok(a >= 0);
  const stmt = src.slice(a, src.indexOf('\n', a));
  let handler;
  const App = { bus: { on: (ev, fn) => { assert.equal(ev, 'theme:changed'); handler = fn; } } };
  let n = 0;
  const termTheme = () => ({ id: ++n });
  const S = { terms: [0, 1, 2].map(() => ({ term: { options: {} } })) };
  new Function('App', 'termTheme', 'S', stmt)(App, termTheme, S);
  handler();
  assert.equal(S.terms.length, 3);
  for (const t of S.terms) assert.deepEqual(t.term.options.theme, { id: 1 });
  handler();
  for (const t of S.terms) assert.deepEqual(t.term.options.theme, { id: 2 });
});

// --- title bar ---
const TBM = require('../src/titlebar');

test('titlebar.overlayColors accepts #rrggbb and returns a copy', () => {
  const input = { color: '#0f1115', symbolColor: '#f2f4f8' };
  const out = TBM.overlayColors(input);
  assert.deepEqual(out, input);
  assert.notEqual(out, input);
});

test('titlebar.overlayColors lower-cases upper-case input and drops extra keys', () => {
  assert.deepEqual(TBM.overlayColors({ color: '#ABCDEF', symbolColor: '#0A0B0C', extra: 'x' }),
    { color: '#abcdef', symbolColor: '#0a0b0c' });
});

test('titlebar.overlayColors rejects anything but two #rrggbb strings', () => {
  const ok = '#123456';
  const bad = ['#fff', '#12345678', '#12345', '#12345g', '123456', 'rgb(1,2,3)', 'red', '', ' #123456', '#123456 ',
    '#123456\n', '#123456; x', 'url(javascript:1)', '#123456"><script>', 5, null, undefined, {}, [], ['#123456']];
  for (const b of bad) {
    assert.equal(TBM.overlayColors({ color: b, symbolColor: ok }), null, `color ${JSON.stringify(b)}`);
    assert.equal(TBM.overlayColors({ color: ok, symbolColor: b }), null, `symbolColor ${JSON.stringify(b)}`);
  }
});

test('titlebar.overlayColors rejects missing fields and non-object payloads', () => {
  for (const p of [undefined, null, 0, 1, '', '#123456', true, [], ['#123456', '#123456'], {}, { color: '#123456' },
    { symbolColor: '#123456' }]) {
    assert.equal(TBM.overlayColors(p), null, JSON.stringify(p));
  }
});

test('titlebar.DARK matches dark --p1 / --tx and is itself valid', () => {
  const root = block(':root');
  const v = (n) => new RegExp(n + String.raw`:\s*(#[0-9a-fA-F]{6})\b`).exec(root)[1].toLowerCase();
  assert.equal(TBM.DARK.color, v('--p1'));
  assert.equal(TBM.DARK.symbolColor, v('--tx'));
  assert.deepEqual(TBM.overlayColors(TBM.DARK), TBM.DARK);
});

test('titlebar.OVERLAY_HEIGHT equals --size-appbar minus the 1px border', () => {
  const px = parseFloat(/--size-appbar:\s*([\d.]+)px/.exec(block(':root'))[1]);
  assert.equal(TBM.OVERLAY_HEIGHT, px - 1);
  assert.match(css, /\.appbar\s*\{[^}]*border-bottom:\s*1px/);
});

test('title bar css: appbar drags, reserves overlay space, interactive children and overlays do not drag', () => {
  assert.match(css, /\.appbar\s*\{[^}]*-webkit-app-region:\s*drag/);
  assert.match(css, /\.appbar\s*\{[^}]*padding-right:\s*calc\(100vw - env\(titlebar-area-x, 0px\) - env\(titlebar-area-width, 100vw\) \+ 8px\)/);
  const nd = /([^{}]+)\{\s*-webkit-app-region:\s*no-drag;?\s*\}/g;
  const sels = [...css.matchAll(nd)].map((m) => m[1]).join(',');
  for (const s of ['.appbar button', '.appbar input', '.appbar select', '.appbar a', '.appbar .chip', '.modal-back', '.menu', '#toasts', '.busy']) {
    assert.ok(sels.includes(s), `${s} is no-drag`);
  }
});

test('title bar wiring: preload channel is send-only; main validates and uses it; window is frameless-overlay', () => {
  const pre = read('src/preload.js');
  assert.match(pre, /setTitleBar:\s*\(colors\)\s*=>\s*ipcRenderer\.send\('window:titlebar',\s*colors\)/);
  assert.doesNotMatch(pre, /invoke\('window:titlebar'/);
  const main = read('src/main.js');
  assert.match(main, /ipcMain\.on\('window:titlebar'/);
  assert.doesNotMatch(main, /ipcMain\.handle\('window:titlebar'/);
  assert.match(main, /setTitleBarOverlay\(c\)/);
  assert.match(main, /TB\.overlayColors\(p\)/);
  assert.match(main, /titleBarStyle:\s*'hidden'/);
  assert.match(main, /titleBarOverlay:\s*\{\s*\.\.\.TB\.DARK,\s*height:\s*TB\.OVERLAY_HEIGHT\s*\}/);
  assert.match(read('src/renderer/js/app.js'), /setTitleBar\(\{\s*color:\s*App\.cssVar\('--p1'\),\s*symbolColor:\s*App\.cssVar\('--tx'\)\s*\}\)/);
});

test('.gitattributes pins styles.css to LF', () => {
  assert.match(read('.gitattributes'), /^src\/renderer\/styles\.css\s+text\s+eol=lf/m);
});
