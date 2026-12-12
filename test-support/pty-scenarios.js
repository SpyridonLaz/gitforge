'use strict';
// Runs real-pty scenarios for test/console.test.js in a separate process.
// node-pty on Windows keeps the Node process alive after the shell exits when
// there is no console (as under `node --test`), so this script reports a JSON
// result on stdout and then calls process.exit() itself.
const os = require('node:os');
const { ConsoleManager } = require('../src/console');

const CR = String.fromCharCode(13);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(pred, ms) {
  const t0 = Date.now();
  while (!pred() && Date.now() - t0 < ms) await sleep(50);
  return pred();
}
function fakeOwner() {
  const o = { sent: [], destroyed: false, send(c, p) { o.sent.push([c, p]); }, isDestroyed() { return o.destroyed; } };
  return o;
}
const has = (o, ch) => o.sent.some(([c]) => c === ch);
const out = (o) => o.sent.filter(([c]) => c === 'term:data').map(([, p]) => p.data).join('');

async function exitShell(m, o, id) {
  await until(() => has(o, 'term:data'), 15000);
  await sleep(500);
  m.write(o, id, 'exit' + CR);
  return until(() => has(o, 'term:exit'), 10000);
}

async function main() {
  const m = new ConsoleManager();
  const res = { available: m.info().available, shellKeys: m.shells.map((s) => s.key) };
  if (!res.available) return res;
  const key = (m.shells.find((s) => s.key === 'powershell') || m.shells.find((s) => s.key === 'cmd') || m.shells[0]).key;
  res.key = key;

  // 1. an executable path / unknown key never selects an arbitrary program
  for (const name of ['pathShell', 'unknownShell']) {
    const o = fakeOwner();
    const r = m.create(o, { shell: name === 'pathShell' ? 'C:\\Windows\\System32\\calc.exe' : 'nope', cwd: os.tmpdir() });
    res[name] = { shell: r.shell, exited: await exitShell(m, o, r.id) };
  }

  // 2. smoke: echo text, then exit is reported
  {
    const o = fakeOwner();
    const r = m.create(o, { shell: key, cwd: os.tmpdir(), cols: 100, rows: 24 });
    await until(() => has(o, 'term:data'), 15000);
    await sleep(500);
    // marker is built from two parts so the echoed command line cannot match it
    m.write(o, r.id, key === 'cmd' ? 'echo AGM_%OS:~0,0%OK_7' + CR : "Write-Output ('AGM_' + 'OK_7')" + CR);
    const echoed = await until(() => /AGM_OK_7/.test(out(o)), 20000);
    m.write(o, r.id, 'exit' + CR);
    const exited = await until(() => has(o, 'term:exit'), 10000);
    res.smoke = {
      id: r.id, shell: r.shell, echoed, exited,
      termsLeft: m.terms.size,
      idsMatch: o.sent.every(([, p]) => p.id === r.id),
      exitCode: (o.sent.find(([c]) => c === 'term:exit') || [, {}])[1].exitCode,
    };
  }

  // 3. nothing is sent to an owner whose window is gone
  {
    const o = fakeOwner();
    const r = m.create(o, { shell: 'cmd', cwd: os.tmpdir() });
    await until(() => has(o, 'term:data'), 15000);
    await sleep(500);
    o.destroyed = true;
    const before = o.sent.length;
    m.write(o, r.id, 'echo hello' + CR);
    await sleep(800);
    m.write(o, r.id, 'exit' + CR);
    await until(() => m.terms.size === 0, 10000);
    res.destroyed = { extra: o.sent.length - before, termsLeft: m.terms.size };
  }
  return res;
}

main().then((r) => { process.stdout.write(JSON.stringify(r)); process.exit(0); },
  (e) => { process.stdout.write(JSON.stringify({ error: String(e && e.stack || e) })); process.exit(1); });
