'use strict';
// Shared helpers for the git integration tests.
//
// IMPORTANT: require this file BEFORE ../src/git, because src/git.js copies
// process.env once at load time. Everything here isolates git from the
// developer's real configuration and identity.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-test-'));
const GLOBAL_CONFIG = path.join(SANDBOX, 'gitconfig');
const slash = (p) => p.replace(/\\/g, '/');

fs.writeFileSync(GLOBAL_CONFIG, [
  '[user]', '\tname = Test', '\temail = test@example.com',
  '[init]', '\tdefaultBranch = main',
  '[core]', '\tautocrlf = false', '\teditor = true',
  '[commit]', '\tgpgsign = false',
  '[protocol "file"]', '\tallow = always',
  '',
].join('\n'));

Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: GLOBAL_CONFIG,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true',
});

// Make a fake host resolve to a local bare repo so clone() can be tested
// end to end without any network access.
function mapUrl(fakeUrl, localPath) {
  fs.appendFileSync(GLOBAL_CONFIG, `[url "${slash(localPath)}"]\n\tinsteadOf = ${fakeUrl}\n`);
}

function sh(cwd, ...args) {
  return execFileSync('git', args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
}
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

let counter = 0;
function tmpDir(name = 'd') {
  const dir = path.join(SANDBOX, `${name}-${++counter}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// A repo on `main` with one commit containing the given files.
function mkRepo(files = { 'a.txt': 'one\n' }) {
  const dir = tmpDir('repo');
  sh(dir, 'init', '-q', '-b', 'main');
  for (const [f, t] of Object.entries(files)) write(path.join(dir, f), t);
  sh(dir, 'add', '-A');
  sh(dir, 'commit', '-q', '-m', 'initial');
  return dir;
}

// A bare repo to use as a remote.
function mkBare() {
  const dir = tmpDir('bare');
  sh(dir, 'init', '-q', '--bare', '-b', 'main');
  return dir;
}

// Build the project's fixture workspace (alpha is mid-merge with a conflict).
function mkFixture() {
  const dir = tmpDir('fixture');
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'make-fixture.js'), dir],
    { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  return dir;
}

function cleanup() { fs.rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 3 }); }

module.exports = { SANDBOX, sh, write, tmpDir, mkRepo, mkBare, mkFixture, mapUrl, slash, cleanup };
