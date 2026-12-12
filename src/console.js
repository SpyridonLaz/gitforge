'use strict';
// Integrated terminals for the console panel.
//
// Each terminal is a real pseudo-terminal (node-pty / Windows ConPTY), so
// interactive programs such as Claude Code, vim or git's pager work the same
// as in Windows Terminal. The renderer only picks a shell *by key*; it never
// passes an executable path. Input comes from the user's keystrokes in
// xterm.js; the only other writer is the renderer's "claude" button, which
// types `claude` + Enter into the active terminal.

const fs = require('node:fs');
const path = require('node:path');

let pty = null;
let ptyError = null;
try { pty = require('node-pty'); } catch (err) { ptyError = err; }

function findOnPath(exe) {
  const dirs = (process.env.PATH || '').split(path.delimiter);
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, exe);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* keep looking */ }
  }
  return null;
}

// The shells offered in the picker, resolved once on this machine.
function availableShells() {
  const out = [];
  if (process.platform === 'win32') {
    const sys = process.env.SystemRoot || 'C:\\Windows';
    const ps = path.join(sys, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const pwsh = findOnPath('pwsh.exe');
    if (pwsh) out.push({ key: 'pwsh', label: 'PowerShell 7', file: pwsh, args: ['-NoLogo'] });
    if (fs.existsSync(ps)) out.push({ key: 'powershell', label: 'Windows PowerShell', file: ps, args: ['-NoLogo'] });
    out.push({ key: 'cmd', label: 'Command Prompt', file: path.join(sys, 'System32', 'cmd.exe'), args: [] });
    const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]
      .filter(Boolean);
    for (const root of pf) {
      const bash = path.join(root, 'Git', 'bin', 'bash.exe');
      if (fs.existsSync(bash)) { out.push({ key: 'gitbash', label: 'Git Bash', file: bash, args: ['--login', '-i'] }); break; }
    }
  } else {
    const sh = process.env.SHELL || '/bin/bash';
    out.push({ key: 'shell', label: path.basename(sh), file: sh, args: ['-l'] });
  }
  return out;
}

class ConsoleManager {
  constructor() {
    this.terms = new Map(); // id -> { proc, owner }
    this.nextId = 1;
    this.shells = availableShells();
  }

  info() {
    return {
      available: !!pty,
      error: ptyError ? String(ptyError.message || ptyError) : null,
      shells: this.shells.map(({ key, label }) => ({ key, label })),
    };
  }

  // owner: the webContents that receives this terminal's output.
  create(owner, { shell, cwd, cols = 100, rows = 24 }) {
    if (!pty) throw new Error(`Terminal support is not available: ${ptyError && ptyError.message}`);
    const s = this.shells.find((x) => x.key === shell) || this.shells[0];
    if (!s) throw new Error('No shell found on this machine.');
    const c = Math.max(10, Math.min(500, parseInt(cols, 10) || 100));
    const r = Math.max(4, Math.min(200, parseInt(rows, 10) || 24));
    const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', AGM_CONSOLE: '1' };
    const proc = pty.spawn(s.file, s.args, { name: 'xterm-256color', cols: c, rows: r, cwd, env, useConpty: true });
    const id = this.nextId++;
    this.terms.set(id, { proc, owner });
    proc.onData((data) => { if (!owner.isDestroyed()) owner.send('term:data', { id, data }); });
    proc.onExit(({ exitCode }) => {
      this.terms.delete(id);
      if (!owner.isDestroyed()) owner.send('term:exit', { id, exitCode });
    });
    return { id, shell: s.key, label: s.label, cwd };
  }

  #get(owner, id) {
    const t = this.terms.get(id);
    if (!t || t.owner !== owner) throw new Error('No such terminal.');
    return t;
  }

  write(owner, id, data) {
    if (typeof data !== 'string' || data.length > 1024 * 1024) return;
    this.#get(owner, id).proc.write(data);
  }

  resize(owner, id, cols, rows) {
    const c = Math.max(10, Math.min(500, parseInt(cols, 10) || 0));
    const r = Math.max(4, Math.min(200, parseInt(rows, 10) || 0));
    try { this.#get(owner, id).proc.resize(c, r); } catch { /* exited */ }
  }

  kill(owner, id) {
    const t = this.terms.get(id);
    if (!t || t.owner !== owner) return;
    this.terms.delete(id);
    try { t.proc.kill(); } catch { /* already gone */ }
  }

  killAllFor(owner) {
    for (const [id, t] of this.terms) if (t.owner === owner) this.kill(owner, id);
  }

  killAll() {
    for (const [id, t] of this.terms) this.kill(t.owner, id);
  }
}

module.exports = { ConsoleManager, availableShells };
