'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const T = require('../src/tray');
const W = require('../src/workspace');

const roots = [];
function tmp() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agm-tray-')));
  roots.push(d);
  return d;
}
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

// ---- CLOSE_CHOICES / normalizeChoice
test('CLOSE_CHOICES lists ask, tray, quit', () => {
  assert.deepEqual(T.CLOSE_CHOICES, ['ask', 'tray', 'quit']);
});
for (const v of ['ask', 'tray', 'quit']) {
  test(`normalizeChoice keeps valid value ${v}`, () => assert.equal(T.normalizeChoice(v), v));
}
for (const v of [undefined, null, '', 'TRAY', 1, {}, [], 'tray ', true]) {
  test(`normalizeChoice falls back to ask for ${JSON.stringify(v)}`, () => assert.equal(T.normalizeChoice(v), 'ask'));
}

// ---- closeAction
test('closeAction: quitting always quits, whatever is saved', () => {
  for (const s of ['ask', 'tray', 'quit', undefined, 'junk']) assert.equal(T.closeAction(s, true), 'quit');
});
test('closeAction: not quitting returns the saved choice', () => {
  for (const s of ['ask', 'tray', 'quit']) assert.equal(T.closeAction(s, false), s);
});
test('closeAction: invalid saved value asks', () => {
  assert.equal(T.closeAction('nope', false), 'ask');
  assert.equal(T.closeAction(undefined, false), 'ask');
  assert.equal(T.closeAction(null), 'ask');
});

// ---- PROMPT
test('PROMPT has the expected dialog options', () => {
  assert.deepEqual(T.PROMPT.buttons, ['Stay in tray', 'Quit', 'Cancel']);
  assert.equal(T.PROMPT.defaultId, 0);
  assert.equal(T.PROMPT.cancelId, 2);
  assert.equal(T.PROMPT.checkboxLabel, 'Remember my choice');
  assert.equal(T.PROMPT.checkboxChecked, false);
  assert.equal(T.PROMPT.type, 'question');
  assert.equal(T.PROMPT.title, 'GitForge');
});

// ---- promptResult
test('promptResult: button 0 is tray', () => {
  assert.deepEqual(T.promptResult({ response: 0, checkboxChecked: false }), { action: 'tray', remember: null });
});
test('promptResult: button 1 is quit', () => {
  assert.deepEqual(T.promptResult({ response: 1, checkboxChecked: false }), { action: 'quit', remember: null });
});
test('promptResult: remember tray when checkbox ticked', () => {
  assert.deepEqual(T.promptResult({ response: 0, checkboxChecked: true }), { action: 'tray', remember: 'tray' });
});
test('promptResult: remember quit when checkbox ticked', () => {
  assert.deepEqual(T.promptResult({ response: 1, checkboxChecked: true }), { action: 'quit', remember: 'quit' });
});
test('promptResult: cancel never remembers even with checkbox', () => {
  assert.deepEqual(T.promptResult({ response: 2, checkboxChecked: true }), { action: 'cancel', remember: null });
});
for (const r of [undefined, -1, 3]) {
  test(`promptResult: response ${r} is cancel`, () => {
    assert.deepEqual(T.promptResult({ response: r, checkboxChecked: true }), { action: 'cancel', remember: null });
  });
}
test('promptResult: no argument is cancel', () => {
  assert.deepEqual(T.promptResult(), { action: 'cancel', remember: null });
});
test('promptResult: truthy non-boolean checkbox remembers', () => {
  assert.equal(T.promptResult({ response: 0, checkboxChecked: 1 }).remember, 'tray');
});
test('promptResult: missing checkbox does not remember', () => {
  assert.equal(T.promptResult({ response: 1 }).remember, null);
});

// ---- menuTemplate
function mkOn() {
  const calls = [];
  return { calls, open: () => calls.push('open'), quit: () => calls.push('quit'), setChoice: (v) => calls.push('set:' + v) };
}
test('menuTemplate: top-level layout', () => {
  const m = T.menuTemplate('ask', mkOn());
  assert.equal(m.length, 5);
  assert.equal(m[0].label, 'Open GitForge');
  assert.equal(m[1].type, 'separator');
  assert.equal(m[2].label, 'When closing the window');
  assert.equal(m[3].type, 'separator');
  assert.equal(m[4].label, 'Quit GitForge');
});
test('menuTemplate: submenu has three radio items in order', () => {
  const sub = T.menuTemplate('ask', mkOn())[2].submenu;
  assert.deepEqual(sub.map((i) => i.label), ['Ask me', 'Stay in tray', 'Quit']);
  assert.ok(sub.every((i) => i.type === 'radio'));
});
for (const [saved, idx] of [['ask', 0], ['tray', 1], ['quit', 2], [undefined, 0], ['bogus', 0], [null, 0]]) {
  test(`menuTemplate: exactly one checked for saved=${saved}`, () => {
    const sub = T.menuTemplate(saved, mkOn())[2].submenu;
    assert.deepEqual(sub.map((i) => i.checked), [0, 1, 2].map((i) => i === idx));
  });
}
test('menuTemplate: clicks call the matching callbacks', () => {
  const on = mkOn();
  const m = T.menuTemplate('ask', on);
  m[0].click();
  m[4].click();
  m[2].submenu[0].click();
  m[2].submenu[1].click();
  m[2].submenu[2].click();
  assert.deepEqual(on.calls, ['open', 'quit', 'set:ask', 'set:tray', 'set:quit']);
});

// ---- readSetting / saveSetting
test('readSetting: undefined for missing file', () => {
  assert.equal(W.readSetting(path.join(tmp(), 'nope.json'), 'closeBehavior'), undefined);
});
test('readSetting: undefined for corrupt JSON', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, '{not json');
  assert.equal(W.readSetting(f, 'closeBehavior'), undefined);
});
test('readSetting: undefined for non-object JSON', () => {
  const f = path.join(tmp(), 's.json');
  for (const body of ['[1,2]', '"str"', '42', 'null']) {
    fs.writeFileSync(f, body);
    assert.equal(W.readSetting(f, 'closeBehavior'), undefined, body);
  }
});
test('readSetting: undefined for absent key', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, JSON.stringify({ workspace: '/x' }));
  assert.equal(W.readSetting(f, 'closeBehavior'), undefined);
});
test('readSetting: returns stored value', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, JSON.stringify({ closeBehavior: 'tray' }));
  assert.equal(W.readSetting(f, 'closeBehavior'), 'tray');
});
test('readSetting: handles a UTF-8 BOM', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, '﻿' + JSON.stringify({ closeBehavior: 'quit' }));
  assert.equal(W.readSetting(f, 'closeBehavior'), 'quit');
});
test('saveSetting: creates missing folder and file', () => {
  const f = path.join(tmp(), 'a', 'b', 's.json');
  W.saveSetting(f, 'closeBehavior', 'tray');
  assert.equal(W.readSetting(f, 'closeBehavior'), 'tray');
});
test('saveSetting: keeps workspace and other keys', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, JSON.stringify({ workspace: '/w', other: 1 }));
  W.saveSetting(f, 'closeBehavior', 'quit');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { workspace: '/w', other: 1, closeBehavior: 'quit' });
});
test('saveSetting: overwrites an existing value', () => {
  const f = path.join(tmp(), 's.json');
  W.saveSetting(f, 'closeBehavior', 'tray');
  W.saveSetting(f, 'closeBehavior', 'ask');
  assert.equal(W.readSetting(f, 'closeBehavior'), 'ask');
});
test('saveSetting: rejects the workspace key and writes nothing', () => {
  const f = path.join(tmp(), 's.json');
  assert.throws(() => W.saveSetting(f, 'workspace', '/x'), /Use save\(\) for the workspace\./);
  assert.equal(fs.existsSync(f), false);
});
test('saveSetting: recovers from a corrupt file', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, 'garbage');
  W.saveSetting(f, 'closeBehavior', 'tray');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { closeBehavior: 'tray' });
});
test('save(): workspace save keeps closeBehavior', () => {
  const f = path.join(tmp(), 's.json');
  W.saveSetting(f, 'closeBehavior', 'tray');
  W.save(f, path.join(os.tmpdir(), 'ws'));
  assert.equal(W.readSetting(f, 'closeBehavior'), 'tray');
  assert.equal(W.readSetting(f, 'workspace'), path.join(os.tmpdir(), 'ws'));
});
test('saveSetting after save(): workspace survives', () => {
  const f = path.join(tmp(), 's.json');
  W.save(f, path.join(os.tmpdir(), 'ws'));
  W.saveSetting(f, 'closeBehavior', 'quit');
  assert.equal(W.readSetting(f, 'workspace'), path.join(os.tmpdir(), 'ws'));
});

// ---- assets
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
for (const [name, size] of [['tray.png', 16], ['tray@2x.png', 32], ['icon.png', 256]]) {
  test(`asset ${name} is a valid ${size}x${size} PNG`, () => {
    const b = fs.readFileSync(path.join(__dirname, '..', 'src', 'assets', name));
    assert.ok(b.length > 33);
    assert.ok(b.subarray(0, 8).equals(SIG), 'PNG signature');
    assert.equal(b.readUInt32BE(8), 13, 'IHDR length');
    assert.equal(b.subarray(12, 16).toString('ascii'), 'IHDR');
    assert.equal(b.readUInt32BE(16), size, 'width');
    assert.equal(b.readUInt32BE(20), size, 'height');
    assert.equal(b.subarray(b.length - 8, b.length - 4).toString('ascii'), 'IEND');
  });
}
