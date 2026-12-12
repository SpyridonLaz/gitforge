'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const W = require('../src/workspace');

const roots = [];
function tmp() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agm-ws-')));
  roots.push(d);
  return d;
}
function makeWs(dir) {
  fs.mkdirSync(path.join(dir, '.agentic'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.agentic', 'AGENT.md'), '# agent');
  return dir;
}
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

// ---- isWorkspace
test('isWorkspace: true when .agentic/AGENT.md is a file', () => {
  assert.equal(W.isWorkspace(makeWs(tmp())), true);
});
test('isWorkspace: false for empty dir', () => {
  assert.equal(W.isWorkspace(tmp()), false);
});
test('isWorkspace: false when .agentic exists but AGENT.md is missing', () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, '.agentic'));
  assert.equal(W.isWorkspace(d), false);
});
test('isWorkspace: a directory named AGENT.md does not count', () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, '.agentic', 'AGENT.md'), { recursive: true });
  assert.equal(W.isWorkspace(d), false);
});
test('isWorkspace: false for nonexistent dir', () => {
  assert.equal(W.isWorkspace(path.join(tmp(), 'nope')), false);
});

// ---- findUp
test('findUp: returns start itself when it is a workspace', () => {
  const d = makeWs(tmp());
  assert.equal(W.findUp(d), d);
});
test('findUp: finds a workspace several levels up', () => {
  const d = makeWs(tmp());
  const deep = path.join(d, 'a', 'b', 'c');
  fs.mkdirSync(deep, { recursive: true });
  assert.equal(W.findUp(deep), d);
});
test('findUp: nearest workspace wins over a farther one', () => {
  const outer = makeWs(tmp());
  const inner = makeWs(path.join(outer, 'inner'));
  const deep = path.join(inner, 'x');
  fs.mkdirSync(deep);
  assert.equal(W.findUp(deep), inner);
});
test('findUp: returns null for falsy start', () => {
  assert.equal(W.findUp(''), null);
  assert.equal(W.findUp(null), null);
  assert.equal(W.findUp(undefined), null);
});
test('findUp: works for a nonexistent start below a workspace', () => {
  const d = makeWs(tmp());
  assert.equal(W.findUp(path.join(d, 'missing', 'child')), d);
});
test('findUp: returns null when no workspace above (terminates at root)', () => {
  // homeDir = d makes d and every ancestor too broad, so the machine's folders are irrelevant.
  const d = tmp();
  assert.equal(W.findUp(d, { homeDir: d }), null);
});

// ---- save
test('save: creates file and missing parent directory', () => {
  const d = tmp();
  const f = path.join(d, 'deep', 'er', 'settings.json');
  W.save(f, '/some/ws');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { workspace: '/some/ws' });
});
test('save: keeps other existing keys', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, JSON.stringify({ theme: 'dark', n: 3 }));
  W.save(f, '/x');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { theme: 'dark', n: 3, workspace: '/x' });
});
test('save: overwrites a previous workspace value', () => {
  const f = path.join(tmp(), 's.json');
  W.save(f, '/a');
  W.save(f, '/b');
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).workspace, '/b');
});
test('save: replaces corrupt JSON', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, '{not json');
  W.save(f, '/x');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { workspace: '/x' });
});
test('save: JSON null content is treated as empty', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, 'null');
  W.save(f, '/x');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { workspace: '/x' });
});

// ---- resolveWorkspace
function args(over = {}) {
  const base = tmp();
  return {
    env: {},
    packaged: true,
    srcDir: path.join(base, 'ws', 'app', 'src'),
    exeDir: path.join(base, 'exe'),
    documentsDir: path.join(base, 'docs'),
    settingsFile: path.join(base, 'settings.json'),
    ...over,
  };
}

test('resolveWorkspace: env var wins and is resolved to absolute', () => {
  const r = W.resolveWorkspace(args({ env: { AGM_WORKSPACE: '.' } }));
  assert.deepEqual(r, { dir: path.resolve('.'), source: 'env' });
});
test('resolveWorkspace: env var wins even when packaged and a saved dir exists', () => {
  const saved = tmp();
  const a = args({ env: { AGM_WORKSPACE: saved + path.sep + 'other' } });
  W.save(a.settingsFile, saved);
  const r = W.resolveWorkspace(a);
  assert.equal(r.source, 'env');
  assert.equal(r.dir, path.resolve(saved, 'other'));
});
test('resolveWorkspace: empty env var is ignored', () => {
  const r = W.resolveWorkspace(args({ env: { AGM_WORKSPACE: '' }, packaged: false }));
  assert.equal(r.source, 'source');
});
test('resolveWorkspace: not packaged uses two levels above srcDir', () => {
  const a = args({ packaged: false });
  const r = W.resolveWorkspace(a);
  assert.deepEqual(r, { dir: path.resolve(a.srcDir, '..', '..'), source: 'source' });
});
test('resolveWorkspace: not packaged ignores saved settings', () => {
  const a = args({ packaged: false });
  W.save(a.settingsFile, tmp());
  assert.equal(W.resolveWorkspace(a).source, 'source');
});
test('resolveWorkspace: packaged uses saved existing directory', () => {
  const a = args();
  const saved = tmp();
  W.save(a.settingsFile, saved);
  assert.deepEqual(W.resolveWorkspace(a), { dir: path.resolve(saved), source: 'saved' });
});
test('resolveWorkspace: saved dir does not need to be a workspace', () => {
  const a = args();
  const saved = tmp(); // no .agentic
  W.save(a.settingsFile, saved);
  assert.equal(W.resolveWorkspace(a).source, 'saved');
});
test('resolveWorkspace: saved path that no longer exists falls through to ask', () => {
  const a = args();
  W.save(a.settingsFile, path.join(tmp(), 'gone'));
  assert.deepEqual(W.resolveWorkspace(a), { dir: null, source: 'ask' });
});
test('resolveWorkspace: saved path pointing at a file is ignored', () => {
  const a = args();
  const file = path.join(tmp(), 'f.txt');
  fs.writeFileSync(file, 'x');
  W.save(a.settingsFile, file);
  assert.equal(W.resolveWorkspace(a).source, 'ask');
});
test('resolveWorkspace: non-string or empty saved workspace is ignored', () => {
  for (const bad of [42, true, ['x'], { a: 1 }, null, '']) {
    const a = args();
    fs.writeFileSync(a.settingsFile, JSON.stringify({ workspace: bad }));
    assert.equal(W.resolveWorkspace(a).source, 'ask', JSON.stringify(bad));
  }
});
test('resolveWorkspace: corrupt settings JSON is ignored', () => {
  const a = args();
  fs.writeFileSync(a.settingsFile, '{{{');
  assert.equal(W.resolveWorkspace(a).source, 'ask');
});
test('resolveWorkspace: missing settings file is ignored', () => {
  assert.equal(W.resolveWorkspace(args()).source, 'ask');
});
test('resolveWorkspace: stale saved path falls back to found via exeDir', () => {
  const a = args();
  const ws = makeWs(tmp());
  fs.mkdirSync(a.exeDir, { recursive: true });
  const exe = path.join(ws, 'tools');
  fs.mkdirSync(exe);
  W.save(a.settingsFile, path.join(tmp(), 'gone'));
  assert.deepEqual(W.resolveWorkspace({ ...a, exeDir: exe }), { dir: ws, source: 'found' });
});
test('resolveWorkspace: saved wins over found', () => {
  const ws = makeWs(tmp());
  const a = args({ exeDir: ws });
  const saved = tmp();
  W.save(a.settingsFile, saved);
  const r = W.resolveWorkspace(a);
  assert.equal(r.source, 'saved');
  assert.equal(r.dir, path.resolve(saved));
});
test('resolveWorkspace: packaged finds workspace by walking up from exeDir', () => {
  const ws = makeWs(tmp());
  const exe = path.join(ws, 'agentic-git-manager', 'dist');
  fs.mkdirSync(exe, { recursive: true });
  assert.deepEqual(W.resolveWorkspace(args({ exeDir: exe })), { dir: ws, source: 'found' });
});
test('resolveWorkspace: falls back to <documents>/Projects when it is a workspace', () => {
  const docs = tmp();
  const proj = makeWs(path.join(docs, 'Projects'));
  const r = W.resolveWorkspace(args({ documentsDir: docs }));
  assert.deepEqual(r, { dir: path.join(docs, 'Projects'), source: 'found' });
  assert.equal(r.dir, proj);
});
test('resolveWorkspace: exeDir walk-up beats documents/Projects', () => {
  const ws = makeWs(tmp());
  const docs = tmp();
  makeWs(path.join(docs, 'Projects'));
  const r = W.resolveWorkspace(args({ exeDir: ws, documentsDir: docs }));
  assert.equal(r.dir, ws);
});
test('resolveWorkspace: documents/Projects without AGENT.md is not used', () => {
  const docs = tmp();
  fs.mkdirSync(path.join(docs, 'Projects'));
  assert.equal(W.resolveWorkspace(args({ documentsDir: docs })).source, 'ask');
});
test('resolveWorkspace: missing documentsDir and exeDir does not throw', () => {
  const r = W.resolveWorkspace(args({ documentsDir: undefined, exeDir: undefined }));
  // exeDir undefined -> findUp null; result depends only on documents (absent)
  assert.deepEqual(r, { dir: null, source: 'ask' });
});
test('resolveWorkspace: nothing found returns ask with null dir', () => {
  const a = args();
  // homeDir = exeDir makes exeDir and all its ancestors too broad: machine independent.
  assert.deepEqual(W.resolveWorkspace({ ...a, homeDir: a.exeDir }), { dir: null, source: 'ask' });
});

// ---- isTooBroad
test('isTooBroad: filesystem root is too broad', () => {
  const root = path.parse(tmp()).root;
  assert.equal(W.isTooBroad(root, tmp()), true);
});
test('isTooBroad: root is too broad even with falsy homeDir', () => {
  const root = path.parse(tmp()).root;
  assert.equal(W.isTooBroad(root, ''), true);
  assert.equal(W.isTooBroad(root, null), true);
});
test('isTooBroad: home itself is too broad', () => {
  const home = tmp();
  assert.equal(W.isTooBroad(home, home), true);
});
test('isTooBroad: home with trailing separator / unnormalised path is too broad', () => {
  const home = tmp();
  assert.equal(W.isTooBroad(path.join(home, 'x', '..'), home), true);
});
test('isTooBroad: parent of home and grandparent are too broad', () => {
  const home = path.join(tmp(), 'Users', 'me');
  assert.equal(W.isTooBroad(path.dirname(home), home), true);
  assert.equal(W.isTooBroad(path.dirname(path.dirname(home)), home), true);
});
test('isTooBroad: child of home is not too broad', () => {
  const home = tmp();
  assert.equal(W.isTooBroad(path.join(home, 'Projects'), home), false);
  assert.equal(W.isTooBroad(path.join(home, 'a', 'b'), home), false);
});
test('isTooBroad: sibling of home outside it is not too broad', () => {
  const base = tmp();
  assert.equal(W.isTooBroad(path.join(base, 'other'), path.join(base, 'home')), false);
});
test('isTooBroad: sibling whose name starts with home name is not too broad', () => {
  const base = tmp();
  assert.equal(W.isTooBroad(path.join(base, 'home2'), path.join(base, 'home')), false);
});
test('isTooBroad: non-root dir with falsy homeDir is not too broad', () => {
  assert.equal(W.isTooBroad(tmp(), ''), false);
  assert.equal(W.isTooBroad(tmp(), null), false);
});
test('isTooBroad: a child whose name starts with ".." is not too broad', () => {
  const home = tmp();
  assert.equal(W.isTooBroad(path.join(home, '..foo'), home), false);
});

// ---- findUp with homeDir
test('findUp: workspace marker AT fake home is skipped -> null', () => {
  const home = makeWs(tmp());
  const start = path.join(home, 'a');
  fs.mkdirSync(start);
  assert.equal(W.findUp(start, { homeDir: home }), null);
});
test('findUp: start equal to a workspace that is home -> null', () => {
  const home = makeWs(tmp());
  assert.equal(W.findUp(home, { homeDir: home }), null);
});
test('findUp: marker ABOVE fake home is skipped -> null', () => {
  const top = makeWs(tmp());
  const home = path.join(top, 'Users', 'me');
  const start = path.join(home, 'x');
  fs.mkdirSync(start, { recursive: true });
  assert.equal(W.findUp(start, { homeDir: home }), null);
});
test('findUp: marker inside fake home is found', () => {
  const home = tmp();
  const ws = makeWs(path.join(home, 'Projects'));
  const start = path.join(ws, 'app', 'dist');
  fs.mkdirSync(start, { recursive: true });
  assert.equal(W.findUp(start, { homeDir: home }), ws);
});
test('findUp: inside-home workspace wins and broad markers above are never returned', () => {
  const top = makeWs(tmp());
  const home = makeWs(path.join(top, 'me'));
  const ws = makeWs(path.join(home, 'Projects'));
  assert.equal(W.findUp(path.join(ws, 'x'), { homeDir: home }), ws);
});

// ---- saved settings
test('resolveWorkspace: saved too-broad paths (home, parent, root) are ignored', () => {
  const home = path.join(tmp(), 'Users', 'me');
  fs.mkdirSync(home, { recursive: true });
  for (const bad of [home, path.dirname(home), path.parse(home).root]) {
    const a = args({ homeDir: home });
    fs.writeFileSync(a.settingsFile, JSON.stringify({ workspace: bad }));
    assert.equal(W.resolveWorkspace({ ...a, exeDir: undefined, documentsDir: undefined }).source, 'ask', bad);
  }
});
test('resolveWorkspace: saved too-broad path falls through to found', () => {
  const home = path.join(tmp(), 'me');
  const ws = makeWs(path.join(home, 'Projects'));
  const exe = path.join(ws, 'app');
  fs.mkdirSync(exe, { recursive: true });
  const a = args({ homeDir: home, exeDir: exe });
  fs.writeFileSync(a.settingsFile, JSON.stringify({ workspace: home }));
  assert.deepEqual(W.resolveWorkspace(a), { dir: ws, source: 'found' });
});
test('resolveWorkspace: saved folder inside fake home is used', () => {
  const home = tmp();
  const saved = path.join(home, 'Projects');
  fs.mkdirSync(saved);
  const a = args({ homeDir: home });
  W.save(a.settingsFile, saved);
  assert.deepEqual(W.resolveWorkspace(a), { dir: saved, source: 'saved' });
});
test('resolveWorkspace: relative saved values are ignored', () => {
  for (const rel of ['.', 'C:', 'foo', '..', './x']) {
    const a = args({ homeDir: tmp(), exeDir: undefined, documentsDir: undefined });
    fs.writeFileSync(a.settingsFile, JSON.stringify({ workspace: rel }));
    assert.equal(W.resolveWorkspace(a).source, 'ask', rel);
  }
});
test('resolveWorkspace: settings that are arrays or primitives are ignored', () => {
  for (const raw of ['[]', '[{"workspace":"x"}]', '"str"', '5', 'true', 'null']) {
    const a = args({ exeDir: undefined, documentsDir: undefined });
    fs.writeFileSync(a.settingsFile, raw);
    assert.equal(W.resolveWorkspace(a).source, 'ask', raw);
  }
});
test('resolveWorkspace: settings file with UTF-8 BOM is read', () => {
  const home = tmp();
  const saved = path.join(home, 'P');
  fs.mkdirSync(saved);
  const a = args({ homeDir: home });
  fs.writeFileSync(a.settingsFile, '\uFEFF' + JSON.stringify({ workspace: saved }));
  assert.deepEqual(W.resolveWorkspace(a), { dir: saved, source: 'saved' });
});
test('resolveWorkspace: documents/Projects that is too broad is refused', () => {
  // homeDir = docs/Projects: the folder is home itself, so it is refused despite its marker.
  const docs = tmp();
  const proj = makeWs(path.join(docs, 'Projects'));
  const a = args({ documentsDir: docs, homeDir: proj, exeDir: undefined });
  assert.deepEqual(W.resolveWorkspace(a), { dir: null, source: 'ask' });
});
test('resolveWorkspace: documents/Projects containing home is refused', () => {
  const docs = tmp();
  const proj = makeWs(path.join(docs, 'Projects'));
  const home = path.join(proj, 'me');
  fs.mkdirSync(home);
  const a = args({ documentsDir: docs, homeDir: home, exeDir: undefined });
  assert.equal(W.resolveWorkspace(a).source, 'ask');
});
test('resolveWorkspace: documents/Projects inside fake home is accepted', () => {
  const home = tmp();
  const docs = path.join(home, 'Documents');
  const proj = makeWs(path.join(docs, 'Projects'));
  const a = args({ documentsDir: docs, homeDir: home, exeDir: undefined });
  assert.deepEqual(W.resolveWorkspace(a), { dir: proj, source: 'found' });
});
test('resolveWorkspace: homeDir is passed to findUp (marker at home ignored)', () => {
  const home = makeWs(tmp());
  const exe = path.join(home, 'dist');
  fs.mkdirSync(exe);
  const a = args({ homeDir: home, exeDir: exe, documentsDir: undefined });
  assert.deepEqual(W.resolveWorkspace(a), { dir: null, source: 'ask' });
});
test('resolveWorkspace: env var is not subject to the too-broad check', () => {
  const home = tmp();
  const r = W.resolveWorkspace(args({ env: { AGM_WORKSPACE: home }, homeDir: home }));
  assert.deepEqual(r, { dir: home, source: 'env' });
});

// ---- save robustness
test('save: existing file with BOM and plain object keeps other keys', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, '\uFEFF' + JSON.stringify({ theme: 'dark' }));
  W.save(f, '/x');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { theme: 'dark', workspace: '/x' });
});
test('save: non-object existing content does not throw and starts from {}', () => {
  for (const raw of ['"str"', '5', 'true', '[]', '[1,2]', 'null', '{bad', '']) {
    const f = path.join(tmp(), 's.json');
    fs.writeFileSync(f, raw);
    assert.doesNotThrow(() => W.save(f, '/x'), raw);
    const out = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.deepEqual(out, { workspace: '/x' }, raw);
    assert.equal(Array.isArray(out), false);
  }
});
test('save then resolveWorkspace round-trips', () => {
  const home = tmp();
  const d = path.join(home, 'P');
  fs.mkdirSync(d);
  const a = args({ homeDir: home });
  W.save(a.settingsFile, d);
  assert.deepEqual(W.resolveWorkspace(a), { dir: d, source: 'saved' });
});

// ---- shouldSave
test('shouldSave: table', () => {
  const table = { found: true, ask: true, env: false, source: false, saved: false, '': false, FOUND: false, other: false };
  for (const [k, v] of Object.entries(table)) assert.equal(W.shouldSave(k), v, k);
  assert.equal(W.shouldSave(undefined), false);
  assert.equal(W.shouldSave(null), false);
  assert.equal(W.shouldSave(1), false);
});

// ---- checkPicked
test('checkPicked: missing dir refused', () => {
  const r = W.checkPicked(path.join(tmp(), 'nope'), { homeDir: tmp() });
  assert.equal(r.ok, false);
  assert.match(r.reason, /does not exist/);
});
test('checkPicked: empty / null / undefined value refused', () => {
  for (const v of ['', null, undefined]) {
    const r = W.checkPicked(v, { homeDir: tmp() });
    assert.equal(r.ok, false);
    assert.ok(r.reason);
  }
});
test('checkPicked: a file is refused as not existing folder', () => {
  const f = path.join(tmp(), 'f.txt');
  fs.writeFileSync(f, 'x');
  assert.equal(W.checkPicked(f, { homeDir: tmp() }).ok, false);
});
test('checkPicked: home, parent of home and root refused', () => {
  const home = path.join(tmp(), 'Users', 'me');
  fs.mkdirSync(home, { recursive: true });
  for (const d of [home, path.dirname(home), path.parse(home).root]) {
    const r = W.checkPicked(d, { homeDir: home });
    assert.equal(r.ok, false, d);
    assert.match(r.reason, /Pick the folder/);
  }
});
test('checkPicked: too-broad dir with marker is still refused', () => {
  const home = makeWs(tmp());
  assert.equal(W.checkPicked(home, { homeDir: home }).ok, false);
});
test('checkPicked: folder inside home without marker -> ok, marker false', () => {
  const home = tmp();
  const d = path.join(home, 'P');
  fs.mkdirSync(d);
  assert.deepEqual(W.checkPicked(d, { homeDir: home }), { ok: true, marker: false });
});
test('checkPicked: folder inside home with marker -> ok, marker true', () => {
  const home = tmp();
  const d = makeWs(path.join(home, 'P'));
  assert.deepEqual(W.checkPicked(d, { homeDir: home }), { ok: true, marker: true });
});
test('checkPicked: falsy homeDir only applies root check', () => {
  const d = tmp();
  assert.equal(W.checkPicked(d, { homeDir: '' }).ok, true);
  assert.equal(W.checkPicked(path.parse(d).root, { homeDir: '' }).ok, false);
});

// ---- isTooBroad: R-24 / R-26 / V-6
const win = process.platform === 'win32';
const { execFileSync } = require('node:child_process');

test('isTooBroad: a path on a different drive than home is not too broad (R-26)', { skip: !win && 'Windows drive paths' }, () => {
  assert.equal(W.isTooBroad('D:\\x', 'C:\\Users\\me'), false);
  assert.equal(W.isTooBroad('D:\\x\\y', 'C:\\Users\\me'), false);
});
test('isTooBroad: home path with a segment starting with ".." makes its parent too broad (R-24)', () => {
  const base = tmp();
  fs.mkdirSync(path.join(base, '..x', 'me'), { recursive: true });
  assert.equal(W.isTooBroad(base, path.join(base, '..x', 'me')), true);
  assert.equal(W.isTooBroad(path.join(base, '..x'), path.join(base, '..x', 'me')), true);
});

function junction(target) {
  const link = path.join(tmp(), 'link');
  fs.symlinkSync(target, link, 'junction');
  return link;
}
const jskip = !win && 'junctions are Windows-only';

test('isTooBroad: a junction pointing at home is too broad (V-6)', { skip: jskip }, () => {
  const home = tmp();
  const link = junction(home);
  assert.equal(W.isTooBroad(link, home), true);
});
test('isTooBroad: a junction pointing above home is too broad (V-6)', { skip: jskip }, () => {
  const top = tmp();
  const home = path.join(top, 'me');
  fs.mkdirSync(home);
  assert.equal(W.isTooBroad(junction(top), home), true);
});
test('isTooBroad: a junction pointing inside home is allowed', { skip: jskip }, () => {
  const home = tmp();
  const inside = path.join(home, 'Projects');
  fs.mkdirSync(inside);
  assert.equal(W.isTooBroad(junction(inside), home), false);
});
test('isTooBroad: home given as a junction is resolved too', { skip: jskip }, () => {
  const home = tmp();
  assert.equal(W.isTooBroad(home, junction(home)), true);
});
test('checkPicked: a junction pointing at home is refused (V-6)', { skip: jskip }, () => {
  const home = tmp();
  assert.equal(W.checkPicked(junction(home), { homeDir: home }).ok, false);
});
test('checkPicked: a junction pointing inside home is accepted', { skip: jskip }, () => {
  const home = tmp();
  const inside = path.join(home, 'P');
  fs.mkdirSync(inside);
  assert.equal(W.checkPicked(junction(inside), { homeDir: home }).ok, true);
});
test('resolveWorkspace: a saved junction pointing at home is ignored (V-6)', { skip: jskip }, () => {
  const home = tmp();
  const a = args({ homeDir: home, exeDir: undefined, documentsDir: undefined });
  fs.writeFileSync(a.settingsFile, JSON.stringify({ workspace: junction(home) }));
  assert.deepEqual(W.resolveWorkspace(a), { dir: null, source: 'ask' });
});
test('findUp: marker in fake home reached through a junction -> null (V-6)', { skip: jskip }, () => {
  const home = makeWs(tmp());
  fs.mkdirSync(path.join(home, 'dist'));
  const link = junction(home);
  assert.equal(W.findUp(path.join(link, 'dist'), { homeDir: home }), null);
});
test('findUp: workspace inside home reached through a junction is found', { skip: jskip }, () => {
  const home = tmp();
  const ws = makeWs(path.join(home, 'Projects'));
  const link = junction(ws);
  assert.equal(W.findUp(link, { homeDir: home }), link);
});

test('isTooBroad: 8.3 short name of home is too broad (V-6)', { skip: !win && 'Windows only' }, (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agm-long-folder-name-')));
  roots.push(home);
  let short;
  try {
    short = execFileSync('cmd', ['/c', 'for %I in ("' + home + '") do @echo %~sI'], { encoding: 'utf8' }).trim();
  } catch { return t.skip('cannot query short name'); }
  if (!short || short.toLowerCase() === home.toLowerCase() || !short.includes('~')) return t.skip('8.3 names disabled');
  assert.equal(W.isTooBroad(short, home), true);
  assert.equal(W.isTooBroad(home, short), true);
});
test('isTooBroad: \\\\?\\ form of home is too broad (V-6)', { skip: !win && 'Windows only' }, () => {
  const home = tmp();
  assert.equal(W.isTooBroad('\\\\?\\' + home, home), true);
});

test('isTooBroad: admin shares are too broad', { skip: !win && 'UNC paths' }, () => {
  const h = 'C:\\Users\\me';
  assert.equal(W.isTooBroad('\\\\localhost\\C$\\Users\\x', h), true);
  assert.equal(W.isTooBroad('\\\\host\\D$', h), true);
  assert.equal(W.isTooBroad('\\\\host\\D$\\proj', h), true);
});
test('isTooBroad: a normal share subfolder is not too broad', { skip: !win && 'UNC paths' }, () => {
  assert.equal(W.isTooBroad('\\\\host\\share\\proj', 'C:\\Users\\me'), false);
});
