'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { FS, US, sectionOf, parseBranchHeader, parseStatus, parseLog, parseBranches } = require('../src/git-parse');
const { fillTemplate } = require('../src/kickoff');

test('separators', () => {
  assert.equal(FS, '\x1f');
  assert.equal(US, '\x1e');
});

// sectionOf
test('sectionOf: bare .agentic is agentic', () => assert.equal(sectionOf('.agentic'), 'agentic'));
test('sectionOf: leading .agentic/ is agentic', () => assert.equal(sectionOf('.agentic/todo.md'), 'agentic'));
test('sectionOf: nested /.agentic/ is agentic', () => assert.equal(sectionOf('proj/.agentic/x.md'), 'agentic'));
test('sectionOf: backslash paths normalized', () => {
  assert.equal(sectionOf('.agentic\\todo.md'), 'agentic');
  assert.equal(sectionOf('proj\\.agentic\\x.md'), 'agentic');
});
test('sectionOf: normal code path', () => assert.equal(sectionOf('src/a.js'), 'code'));
test('sectionOf: lookalikes are code', () => {
  assert.equal(sectionOf('.agentic-foo/a'), 'code');
  assert.equal(sectionOf('x.agentic/a'), 'code');
  assert.equal(sectionOf('src/.agentic'), 'code');
});
test('sectionOf: empty/undefined are code', () => {
  assert.equal(sectionOf(''), 'code');
  assert.equal(sectionOf(undefined), 'code');
});

// parseBranchHeader
test('header: plain branch', () => {
  assert.deepEqual(parseBranchHeader('## main'),
    { branch: 'main', upstream: null, ahead: 0, behind: 0, detached: false });
});
test('header: upstream', () => {
  const r = parseBranchHeader('## main...origin/main');
  assert.equal(r.branch, 'main');
  assert.equal(r.upstream, 'origin/main');
});
test('header: ahead', () => {
  const r = parseBranchHeader('## main...origin/main [ahead 1]');
  assert.equal(r.ahead, 1);
  assert.equal(r.behind, 0);
  assert.equal(r.upstream, 'origin/main');
});
test('header: behind only', () => {
  const r = parseBranchHeader('## main...origin/main [behind 3]');
  assert.equal(r.ahead, 0);
  assert.equal(r.behind, 3);
});
test('header: ahead and behind', () => {
  const r = parseBranchHeader('## main...origin/main [ahead 1, behind 2]');
  assert.equal(r.ahead, 1);
  assert.equal(r.behind, 2);
});
test('header: multi-digit counts', () => {
  const r = parseBranchHeader('## main...origin/main [ahead 12, behind 105]');
  assert.equal(r.ahead, 12);
  assert.equal(r.behind, 105);
});
test('header: detached', () => {
  const r = parseBranchHeader('## HEAD (no branch)');
  assert.equal(r.detached, true);
  assert.equal(r.branch, 'HEAD');
});
test('header: no commits yet', () => {
  const r = parseBranchHeader('## No commits yet on master');
  assert.equal(r.branch, 'master');
  assert.equal(r.detached, false);
});
test('header: non-header / empty input gives defaults', () => {
  const d = { branch: null, upstream: null, ahead: 0, behind: 0, detached: false };
  assert.deepEqual(parseBranchHeader(''), d);
  assert.deepEqual(parseBranchHeader(undefined), d);
  assert.deepEqual(parseBranchHeader('M  a.js'), d);
});
test('header: branch with slash', () => {
  const r = parseBranchHeader('## feature/x...origin/feature/x [ahead 2]');
  assert.equal(r.branch, 'feature/x');
  assert.equal(r.upstream, 'origin/feature/x');
});

// parseStatus
const RAW = '## main...origin/main [ahead 1]\0' + 'M  src/a.js\0' + ' M .agentic/todo.md\0' +
  '?? new.txt\0' + 'R  b.js\0a.js\0';

test('status: branch header merged into result', () => {
  const r = parseStatus(RAW);
  assert.equal(r.branch, 'main');
  assert.equal(r.upstream, 'origin/main');
  assert.equal(r.ahead, 1);
  assert.equal(r.behind, 0);
  assert.equal(r.detached, false);
});
test('status: staged entries', () => {
  const r = parseStatus(RAW);
  assert.deepEqual(r.staged.map((c) => c.path), ['src/a.js', 'b.js']);
});
test('status: unstaged entries include modified and untracked', () => {
  const r = parseStatus(RAW);
  assert.deepEqual(r.unstaged.map((c) => c.path), ['.agentic/todo.md', 'new.txt']);
});
test('status: change object shape for staged modify', () => {
  const c = parseStatus(RAW).staged[0];
  assert.deepEqual(c, { path: 'src/a.js', orig: null, x: 'M', y: ' ', section: 'code', untracked: false });
});
test('status: agentic section assigned', () => {
  const c = parseStatus(RAW).unstaged[0];
  assert.equal(c.section, 'agentic');
  assert.equal(c.x, ' ');
  assert.equal(c.y, 'M');
});
test('status: untracked flagged, orig null', () => {
  const c = parseStatus(RAW).unstaged[1];
  assert.equal(c.untracked, true);
  assert.equal(c.orig, null);
  assert.equal(c.x, '?');
  assert.equal(c.y, '?');
});
test('status: untracked not in staged', () => {
  assert.ok(!parseStatus(RAW).staged.some((c) => c.path === 'new.txt'));
});
test('status: rename consumes orig token', () => {
  const r = parseStatus(RAW);
  const ren = r.staged.find((c) => c.path === 'b.js');
  assert.equal(ren.orig, 'a.js');
  assert.ok(![...r.staged, ...r.unstaged].some((c) => c.path === 'a.js'));
  assert.equal(r.staged.length + r.unstaged.length, 4);
});
test('status: copy consumes orig token', () => {
  const r = parseStatus('C  copy.js\0src.js\0');
  assert.equal(r.staged.length, 1);
  assert.equal(r.staged[0].orig, 'src.js');
});
test('status: entry after rename still parsed', () => {
  const r = parseStatus('R  b.js\0a.js\0M  c.js\0');
  assert.deepEqual(r.staged.map((c) => c.path), ['b.js', 'c.js']);
});
test('status: MM appears in both lists', () => {
  const r = parseStatus('MM both.js\0');
  assert.equal(r.staged.length, 1);
  assert.equal(r.unstaged.length, 1);
  assert.equal(r.staged[0].path, 'both.js');
  assert.equal(r.unstaged[0].path, 'both.js');
});
test('status: ignored !! skipped', () => {
  const r = parseStatus('!! node_modules/\0M  a.js\0');
  assert.equal(r.unstaged.length, 0);
  assert.deepEqual(r.staged.map((c) => c.path), ['a.js']);
});
test('status: unstaged-only delete', () => {
  const r = parseStatus(' D gone.js\0');
  assert.equal(r.staged.length, 0);
  assert.equal(r.unstaged[0].y, 'D');
});
test('status: empty / null input', () => {
  for (const v of ['', null, undefined]) {
    const r = parseStatus(v);
    assert.deepEqual(r.staged, []);
    assert.deepEqual(r.unstaged, []);
    assert.equal(r.branch, null);
  }
});
test('status: detached header', () => {
  const r = parseStatus('## HEAD (no branch)\0');
  assert.equal(r.detached, true);
  assert.equal(r.branch, 'HEAD');
});
test('status: path with spaces preserved', () => {
  const r = parseStatus('M  my file.js\0');
  assert.equal(r.staged[0].path, 'my file.js');
});

// parseLog
const rec = (h, s) => [h, h.slice(0, 7), 'Ann', '2026-01-01', ' HEAD -> main ', s].join(FS);
test('log: parses fields and trims refs', () => {
  const r = parseLog(rec('abcdef1234', 'first') + US);
  assert.deepEqual(r, [{ hash: 'abcdef1234', shortHash: 'abcdef1', author: 'Ann',
    date: '2026-01-01', refs: 'HEAD -> main', subject: 'first' }]);
});
test('log: multiple records, leading newlines stripped', () => {
  const r = parseLog(rec('aaaaaaaa', 'one') + US + '\n' + rec('bbbbbbbb', 'two') + US + '\n');
  assert.equal(r.length, 2);
  assert.equal(r[1].hash, 'bbbbbbbb');
  assert.equal(r[1].subject, 'two');
});
test('log: empty records dropped', () => {
  assert.equal(parseLog(US + '\n' + US + rec('cccccccc', 'x') + US).length, 1);
});
test('log: empty/null input', () => {
  assert.deepEqual(parseLog(''), []);
  assert.deepEqual(parseLog(null), []);
  assert.deepEqual(parseLog(undefined), []);
});
test('log: empty refs', () => {
  const r = parseLog(['h', 's', 'a', 'd', '', 'subj'].join(FS) + US);
  assert.equal(r[0].refs, '');
});

// parseBranches
test('branches: locals, current and remotes', () => {
  const r = parseBranches(`main${FS}*\ndev${FS}\n`, 'origin/main\norigin/dev\n');
  assert.deepEqual(r, { current: 'main', locals: ['main', 'dev'], remotes: ['origin/main', 'origin/dev'] });
});
test('branches: remote -> alias skipped', () => {
  const r = parseBranches('', 'origin/HEAD -> origin/main\norigin/main\n');
  assert.deepEqual(r.remotes, ['origin/main']);
});
test('branches: current can be non-first', () => {
  assert.equal(parseBranches(`a${FS}\nb${FS}*\n`, '').current, 'b');
});
test('branches: no current when none marked', () => {
  assert.equal(parseBranches(`a${FS}\n`, '').current, null);
});
test('branches: empty/null inputs', () => {
  assert.deepEqual(parseBranches('', ''), { current: null, locals: [], remotes: [] });
  assert.deepEqual(parseBranches(null, undefined), { current: null, locals: [], remotes: [] });
});

// fillTemplate
test('fillTemplate: fills multiple vars', () => {
  assert.equal(fillTemplate('# {{PROJECT_NAME}} on {{DATE}}', { PROJECT_NAME: 'x', DATE: '2026-01-01' }),
    '# x on 2026-01-01');
});
test('fillTemplate: unknown placeholder untouched', () => {
  assert.equal(fillTemplate('{{FOO}} {{A}}', { A: '1' }), '{{FOO}} 1');
});
test('fillTemplate: repeated placeholder replaced everywhere', () => {
  assert.equal(fillTemplate('{{A}}-{{A}}', { A: 'z' }), 'z-z');
});
test('fillTemplate: no placeholders / empty vars', () => {
  assert.equal(fillTemplate('plain', {}), 'plain');
  assert.equal(fillTemplate('{{A}}', {}), '{{A}}');
});
test('fillTemplate: does not match inherited keys', () => {
  assert.equal(fillTemplate('{{toString}}', {}), '{{toString}}');
});
