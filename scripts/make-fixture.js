'use strict';
// Build a throwaway workspace for trying the app and for tests:
//   node scripts/make-fixture.js <dir>
// Creates:
//   alpha/     repo with branches, a merge, tags, stashes, a bare remote,
//              and a merge stopped on a conflict in src/app.js
//   beta/      clean repo, one commit ahead of its remote
//   gamma/     plain folder (no repo) for Init / Kickoff
//   remotes/   bare repositories used as "origin"
// Then start the app on it:  $env:AGM_WORKSPACE="<dir>"; npm start

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'agm-fixture'));
if (fs.existsSync(root) && fs.readdirSync(root).length) {
  console.error(`Refusing to write into non-empty ${root}`);
  process.exit(1);
}
fs.mkdirSync(root, { recursive: true });

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  GIT_EDITOR: 'true', GIT_TERMINAL_PROMPT: '0',
};
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'config', 'commit.gpgsign', 'false');
}

// remotes
const remotes = path.join(root, 'remotes');
fs.mkdirSync(remotes);
git(remotes, 'init', '-q', '--bare', '-b', 'main', 'alpha.git');
git(remotes, 'init', '-q', '--bare', '-b', 'main', 'beta.git');

// alpha
const a = path.join(root, 'alpha');
initRepo(a);
write(path.join(a, 'src/app.js'), ['function greet(name) {', "  return 'Hello ' + name;", '}', '', 'function add(a, b) {', '  return a + b;', '}', '', 'module.exports = { greet, add };', ''].join('\n'));
write(path.join(a, 'README.md'), '# alpha\n');
write(path.join(a, '.agentic/todo.md'), '- [ ] first task\n');
git(a, 'add', '-A'); git(a, 'commit', '-q', '-m', 'Initial commit');
git(a, 'tag', 'v0.1.0');
git(a, 'remote', 'add', 'origin', path.join(remotes, 'alpha.git'));
git(a, 'push', '-q', '-u', 'origin', 'main');

git(a, 'checkout', '-q', '-b', 'feature/greeting');
write(path.join(a, 'src/app.js'), ['function greet(name) {', "  return 'Hi there, ' + name + '!';", '}', '', 'function add(a, b) {', '  return a + b;', '}', '', 'module.exports = { greet, add };', ''].join('\n'));
git(a, 'commit', '-q', '-am', 'Friendlier greeting');
write(path.join(a, 'docs/usage.md'), 'Call greet(name).\n');
git(a, 'add', '-A'); git(a, 'commit', '-q', '-m', 'Add usage notes');

git(a, 'checkout', '-q', 'main');
write(path.join(a, 'src/app.js'), ['function greet(name) {', "  return 'Hello, ' + name.trim();", '}', '', 'function add(a, b) {', '  return Number(a) + Number(b);', '}', '', 'module.exports = { greet, add };', ''].join('\n'));
git(a, 'commit', '-q', '-am', 'Trim names and coerce numbers');
git(a, 'checkout', '-q', '-b', 'fix/readme');
write(path.join(a, 'README.md'), '# alpha\n\nSmall demo library.\n');
git(a, 'commit', '-q', '-am', 'Describe the library');
git(a, 'checkout', '-q', 'main');
git(a, 'merge', '-q', '--no-ff', '-m', "Merge branch 'fix/readme'", 'fix/readme');
git(a, 'tag', '-a', 'v0.2.0', '-m', 'Release 0.2.0');

// stashes
write(path.join(a, 'notes.txt'), 'scratch notes\n');
git(a, 'stash', 'push', '-q', '--include-untracked', '-m', 'WIP scratch notes');
write(path.join(a, 'README.md'), '# alpha\n\nSmall demo library.\n\nWork in progress.\n');
git(a, 'stash', 'push', '-q', '-m', 'WIP readme tweak');

// local changes + a stopped merge with a conflict
write(path.join(a, '.agentic/todo.md'), '- [x] first task\n- [ ] resolve the greeting conflict\n');
try { git(a, 'merge', 'feature/greeting'); } catch { /* expected: conflict */ }

// beta
const b = path.join(root, 'beta');
initRepo(b);
write(path.join(b, 'index.html'), '<h1>beta</h1>\n');
git(b, 'add', '-A'); git(b, 'commit', '-q', '-m', 'Initial page');
git(b, 'remote', 'add', 'origin', path.join(remotes, 'beta.git'));
git(b, 'push', '-q', '-u', 'origin', 'main');
write(path.join(b, 'index.html'), '<h1>beta</h1>\n<p>Second paragraph.</p>\n');
git(b, 'commit', '-q', '-am', 'Add paragraph');

// gamma
fs.mkdirSync(path.join(root, 'gamma'));
write(path.join(root, 'gamma', 'notes.md'), 'Not a repo yet.\n');

console.log(root);
