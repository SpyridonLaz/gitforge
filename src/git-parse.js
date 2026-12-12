'use strict';
// Pure parsers for git plumbing output. No I/O here so they can be unit-tested.

const FS = '\x1f'; // field separator we ask git to use in --pretty / --format
const US = '\x1e'; // record separator for log

// Classify a repo-relative path into the "code" or "agentic" side.
// Anything inside a top-level or nested `.agentic/` folder (or a bare
// `.agentic` entry) is the agentic side; everything else is code.
function sectionOf(path) {
  if (!path) return 'code';
  const p = path.replace(/\\/g, '/');
  if (p === '.agentic' || p.startsWith('.agentic/') || p.includes('/.agentic/')) {
    return 'agentic';
  }
  return 'code';
}

// Parse the `## ...` branch header produced by `git status -b --porcelain`.
// Examples:
//   "## main"
//   "## main...origin/main"
//   "## main...origin/main [ahead 1]"
//   "## main...origin/main [ahead 1, behind 2]"
//   "## HEAD (no branch)"
//   "## No commits yet on master"
function parseBranchHeader(line) {
  const out = { branch: null, upstream: null, ahead: 0, behind: 0, detached: false };
  if (!line || !line.startsWith('##')) return out;
  let rest = line.slice(2).trim();

  const noCommits = rest.match(/^No commits yet on (.+)$/);
  if (noCommits) {
    out.branch = noCommits[1].trim();
    return out;
  }
  if (rest.startsWith('HEAD (no branch)')) {
    out.detached = true;
    out.branch = 'HEAD';
    return out;
  }

  const track = rest.match(/\[(.+)\]\s*$/);
  if (track) {
    const a = track[1].match(/ahead (\d+)/);
    const b = track[1].match(/behind (\d+)/);
    if (a) out.ahead = parseInt(a[1], 10);
    if (b) out.behind = parseInt(b[1], 10);
    rest = rest.slice(0, track.index).trim();
  }

  const parts = rest.split('...');
  out.branch = parts[0].trim();
  if (parts[1]) out.upstream = parts[1].trim();
  return out;
}

// True for the two-letter status codes git uses for unmerged paths.
function isConflictCode(x, y) {
  const xy = `${x}${y}`;
  return ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(xy);
}

// Parse `git status --porcelain=v1 -z -b` output.
// Returns { branch info, staged[], unstaged[] } where each change is
// { path, orig, x, y, section, untracked }.
function parseStatus(raw) {
  const result = {
    branch: null, upstream: null, ahead: 0, behind: 0, detached: false,
    staged: [], unstaged: [], conflicted: [],
  };
  if (raw == null) return result;

  // -z uses NUL as the record terminator. Split and drop the trailing empty.
  const tokens = raw.split('\0');
  if (tokens.length && tokens[tokens.length - 1] === '') tokens.pop();

  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (entry === '') continue;

    if (entry.startsWith('##')) {
      Object.assign(result, parseBranchHeader(entry));
      continue;
    }

    const x = entry[0];
    const y = entry[1];
    // entry[2] is a space; path starts at index 3.
    let path = entry.slice(3);
    let orig = null;

    // Rename/copy entries are followed by the original path as the next token.
    if (x === 'R' || x === 'C') {
      orig = tokens[i + 1];
      i++;
    }

    if (x === '?' && y === '?') {
      result.unstaged.push({ path, orig: null, x, y, section: sectionOf(path), untracked: true });
      continue;
    }
    if (x === '!' && y === '!') continue; // ignored

    // Unmerged entries (DD AU UD UA DU AA UU) belong to neither side: they are
    // listed once, under `conflicted`, until the user resolves them.
    if (isConflictCode(x, y)) {
      result.conflicted.push({ path, orig, x, y, section: sectionOf(path), untracked: false });
      continue;
    }

    if (x !== ' ' && x !== '?') {
      result.staged.push({ path, orig, x, y, section: sectionOf(path), untracked: false });
    }
    if (y !== ' ' && y !== '?') {
      result.unstaged.push({ path, orig, x, y, section: sectionOf(path), untracked: false });
    }
  }
  return result;
}

// Parse `git log` emitted with fields joined by FS and records by US:
//   %H FS %h FS %an FS %ad FS %D FS %s  (one record)  US
function parseLog(raw) {
  if (!raw) return [];
  return raw
    .split(US)
    .map((r) => r.replace(/^\n+/, ''))
    .filter((r) => r.trim() !== '')
    .map((rec) => {
      const f = rec.split(FS);
      return {
        hash: f[0] || '',
        shortHash: f[1] || '',
        author: f[2] || '',
        date: f[3] || '',
        refs: (f[4] || '').trim(),
        subject: f[5] || '',
      };
    });
}

// Parse `git branch --format=%(refname:short)FS%(HEAD)` (local)
// and `git branch -r --format=%(refname:short)` (remote).
function parseBranches(localRaw, remoteRaw) {
  const locals = [];
  let current = null;
  (localRaw || '').split('\n').forEach((line) => {
    if (!line.trim()) return;
    const [name, head] = line.split(FS);
    if (!name) return;
    locals.push(name);
    if ((head || '').trim() === '*') current = name;
  });
  const remotes = (remoteRaw || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.includes('->')); // skip "origin/HEAD -> origin/main"
  return { current, locals, remotes };
}

// Parse the graph log: %H FS %h FS %P FS %an FS %ad FS %D FS %s, records ended by US.
// `parents` is an array of full hashes (empty for a root commit).
function parseGraphLog(raw) {
  if (!raw) return [];
  return raw
    .split(US)
    .map((r) => r.replace(/^\n+/, ''))
    .filter((r) => r.trim() !== '')
    .map((rec) => {
      const f = rec.split(FS);
      return {
        hash: f[0] || '',
        shortHash: f[1] || '',
        parents: (f[2] || '').trim() ? f[2].trim().split(/\s+/) : [],
        author: f[3] || '',
        date: f[4] || '',
        refs: parseRefDecorations(f[5] || ''),
        subject: f[6] || '',
      };
    });
}

// Turn a %D decoration string into typed refs.
//   "HEAD -> main, origin/main, tag: v1.0"
function parseRefDecorations(d) {
  const out = [];
  (d || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((part) => {
    if (part.startsWith('HEAD -> ')) {
      out.push({ type: 'head', name: 'HEAD' });
      out.push({ type: 'local', name: part.slice(8), current: true });
    } else if (part === 'HEAD') {
      out.push({ type: 'head', name: 'HEAD' });
    } else if (part.startsWith('tag: ')) {
      out.push({ type: 'tag', name: part.slice(5) });
    } else if (part.endsWith('/HEAD')) {
      // origin/HEAD is noise in a graph
    } else if (part.includes('/') && !part.startsWith('refs/')) {
      // Could be a remote ref (origin/main) or a local branch with a slash
      // (feature/x). The caller resolves the ambiguity with the ref list.
      out.push({ type: 'ref', name: part });
    } else {
      out.push({ type: 'local', name: part });
    }
  });
  return out;
}

// Parse `git for-each-ref` output with
//   %(refname) FS %(objectname:short) FS %(upstream:short) FS %(upstream:track) FS %(HEAD) FS %(committerdate:iso8601) FS %(contents:subject)
// into { current, locals[], remotes[], tags[] }.
function parseRefs(raw) {
  const out = { current: null, locals: [], remotes: [], tags: [] };
  (raw || '').split('\n').forEach((line) => {
    if (!line.trim()) return;
    const f = line.split(FS);
    const ref = f[0] || '';
    const track = f[3] || '';
    const a = track.match(/ahead (\d+)/);
    const b = track.match(/behind (\d+)/);
    const base = {
      hash: f[1] || '', upstream: f[2] || null,
      ahead: a ? parseInt(a[1], 10) : 0, behind: b ? parseInt(b[1], 10) : 0,
      gone: track.includes('gone'), date: f[5] || '', subject: f[6] || '',
    };
    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice(11);
      const current = (f[4] || '').trim() === '*';
      if (current) out.current = name;
      out.locals.push({ name, current, ...base });
    } else if (ref.startsWith('refs/remotes/')) {
      const name = ref.slice(13);
      if (name.endsWith('/HEAD')) return;
      const slash = name.indexOf('/');
      out.remotes.push({ name, remote: slash > 0 ? name.slice(0, slash) : name,
        branch: slash > 0 ? name.slice(slash + 1) : '', ...base });
    } else if (ref.startsWith('refs/tags/')) {
      out.tags.push({ name: ref.slice(10), ...base });
    }
  });
  return out;
}

// Parse `git stash list --format=%gd FS %h FS %ci FS %s`.
function parseStashList(raw) {
  return (raw || '').split('\n').filter((l) => l.trim()).map((line) => {
    const f = line.split(FS);
    const ref = f[0] || '';
    const m = ref.match(/^stash@\{(\d+)\}$/);
    return { ref, index: m ? parseInt(m[1], 10) : -1, hash: f[1] || '', date: f[2] || '', message: f[3] || '' };
  }).filter((s) => s.index >= 0);
}

// Parse `git remote -v` into [{ name, fetch, push }].
function parseRemotes(raw) {
  const map = new Map();
  (raw || '').split('\n').forEach((line) => {
    const m = line.match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)\s*$/);
    if (!m) return;
    const [, name, url, kind] = m;
    if (!map.has(name)) map.set(name, { name, fetch: null, push: null });
    map.get(name)[kind] = url;
  });
  return [...map.values()];
}

// Parse `git diff` output for one file into a header plus hunks.
// Each hunk keeps its raw lines so it can be turned back into a patch.
function parseDiff(raw) {
  const lines = (raw || '').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const header = [];
  const hunks = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
    if (m) {
      cur = {
        header: line,
        oldStart: parseInt(m[1], 10), oldLines: m[2] === undefined ? 1 : parseInt(m[2], 10),
        newStart: parseInt(m[3], 10), newLines: m[4] === undefined ? 1 : parseInt(m[4], 10),
        context: (m[5] || '').trim(),
        lines: [],
      };
      hunks.push(cur);
    } else if (cur) {
      cur.lines.push(line);
    } else {
      header.push(line);
    }
  }
  const binary = header.some((l) => l.startsWith('Binary files '));
  return { header, hunks, binary };
}

// Build a patch that contains only hunk `index` of a parsed diff.
// Line counts in the hunk header are recomputed from the hunk's own lines.
function buildHunkPatch(parsed, index) {
  const h = parsed && parsed.hunks && parsed.hunks[index];
  if (!h) throw new Error('No such hunk.');
  if (!parsed.header.some((l) => l.startsWith('--- ')) || !parsed.header.some((l) => l.startsWith('+++ '))) {
    throw new Error('Diff has no file header.');
  }
  let oldN = 0, newN = 0;
  for (const l of h.lines) {
    if (l.startsWith('\\')) continue; // "\ No newline at end of file"
    if (l.startsWith('+')) newN++;
    else if (l.startsWith('-')) oldN++;
    else { oldN++; newN++; }
  }
  const head = `@@ -${h.oldStart},${oldN} +${h.newStart},${newN} @@${h.context ? ' ' + h.context : ''}`;
  return [...parsed.header, head, ...h.lines].join('\n') + '\n';
}

// Parse `git blame --porcelain` into one entry per final line.
function parseBlame(raw) {
  const commits = new Map();
  const out = [];
  const lines = (raw || '').split('\n');
  let i = 0;
  while (i < lines.length) {
    const m = lines[i].match(/^([0-9a-f]{7,64}) (\d+) (\d+)(?: (\d+))?$/);
    if (!m) { i++; continue; }
    const hash = m[1];
    const finalLine = parseInt(m[3], 10);
    if (!commits.has(hash)) commits.set(hash, { hash, author: '', time: 0, summary: '' });
    const c = commits.get(hash);
    i++;
    while (i < lines.length && !lines[i].startsWith('\t')) {
      const l = lines[i];
      if (l.startsWith('author ')) c.author = l.slice(7);
      else if (l.startsWith('author-time ')) c.time = parseInt(l.slice(12), 10) || 0;
      else if (l.startsWith('summary ')) c.summary = l.slice(8);
      i++;
    }
    const text = i < lines.length ? lines[i].slice(1) : '';
    i++;
    out.push({ line: finalLine, hash, shortHash: hash.slice(0, 7), author: c.author, time: c.time, summary: c.summary, text });
  }
  return out;
}

module.exports = {
  FS, US, sectionOf, parseBranchHeader, parseStatus, parseLog, parseBranches, isConflictCode,
  parseGraphLog, parseRefDecorations, parseRefs, parseStashList, parseRemotes,
  parseDiff, buildHunkPatch, parseBlame,
};
