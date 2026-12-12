'use strict';
// Dev harness: start the app, run renderer steps, save screenshots.
//   npx electron scripts/shot.js <outDir> <stepsFile.json>
// Each step: { "js": "<expression run in the page>", "wait": ms, "shot": "name" }
// Console errors from the page are printed.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const outDir = path.resolve(process.argv[2] || 'shots');
const steps = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : [{ wait: 2500, shot: 'home' }];
fs.mkdirSync(outDir, { recursive: true });

require('../src/main.js');

app.on('browser-window-created', (_e, win) => {
  win.setSize(1440, 900);
  win.webContents.setBackgroundThrottling(false);
  win.show();
  win.webContents.on('console-message', (_ev, level, message, line, source) => {
    if (level >= 2) console.log(`[page ${level === 3 ? 'error' : 'warn'}] ${message} (${path.basename(source || '')}:${line})`);
  });
  win.webContents.on('preload-error', (_ev, p, err) => console.log('[preload-error]', err.message));
  win.webContents.once('did-finish-load', async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      for (const s of steps) {
        if (s.js) {
          try {
            const r = await win.webContents.executeJavaScript(s.js, true);
            if (r !== undefined) console.log('[js]', typeof r === 'string' ? r : JSON.stringify(r));
          } catch (err) { console.log('[js error]', err.message); }
        }
        await sleep(s.wait || 300);
        if (s.shot) {
          win.webContents.invalidate();
          await sleep(250);
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(outDir, `${s.shot}.png`), img.toPNG());
          console.log('[shot]', s.shot);
        }
      }
    } finally {
      app.exit(0);
    }
  });
});
