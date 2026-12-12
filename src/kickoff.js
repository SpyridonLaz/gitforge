'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

// Which extra template folder to copy on top of core/ for each project type.
const TYPE_DIRS = {
  software: 'software',
  business: 'business',
  research: 'research',
  content: 'content',
  core: null, // core only
};

// Fill the placeholders a local (non-interview) kickoff can safely fill.
// Everything else is left as {{...}} for the real /project-kickoff interview.
function fillTemplate(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (m, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : m);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

async function copyTemplateFile(srcFile, destFile, vars) {
  const raw = await fsp.readFile(srcFile, 'utf8');
  await fsp.writeFile(destFile, fillTemplate(raw, vars), 'utf8');
}

// Scaffold .agentic/ + CLAUDE.md for `projectDir` from the workspace templates.
// Refuses if .agentic/ already exists (never overwrite — workspace hard rule).
async function kickoff(workspaceRoot, projectDir, type = 'software') {
  const templates = path.join(workspaceRoot, '.agentic', 'templates');
  if (!fs.existsSync(templates)) {
    throw new Error(`Templates not found at ${templates}`);
  }
  const agenticDir = path.join(projectDir, '.agentic');
  if (fs.existsSync(agenticDir)) {
    throw new Error('.agentic/ already exists here — refusing to overwrite. Use /agentic-sync instead.');
  }

  const vars = {
    PROJECT_NAME: path.basename(projectDir),
    DATE: today(),
  };

  await fsp.mkdir(agenticDir, { recursive: true });
  const written = [];
  let claudeWritten = false;
  const claudePath = path.join(projectDir, 'CLAUDE.md');

  try {
    // core/ first
    const coreDir = path.join(templates, 'core');
    for (const f of await fsp.readdir(coreDir)) {
      await copyTemplateFile(path.join(coreDir, f), path.join(agenticDir, f), vars);
      written.push(f);
    }

    // type-specific extras
    const typeDir = TYPE_DIRS[type];
    if (typeDir) {
      const dir = path.join(templates, typeDir);
      if (fs.existsSync(dir)) {
        for (const f of await fsp.readdir(dir)) {
          // don't clobber a core file of the same name
          if (written.includes(f)) continue;
          await copyTemplateFile(path.join(dir, f), path.join(agenticDir, f), vars);
          written.push(f);
        }
      }
    }

    // CLAUDE.md at the project root, only if missing.
    if (!fs.existsSync(claudePath)) {
      await copyTemplateFile(path.join(templates, 'CLAUDE.md.tmpl'), claudePath, vars);
      claudeWritten = true;
    }
  } catch (err) {
    // Roll back so a retry isn't blocked by a half-written .agentic/. We only
    // created agenticDir in this call, so removing it is safe; only remove the
    // CLAUDE.md we ourselves just wrote.
    await fsp.rm(agenticDir, { recursive: true, force: true }).catch(() => {});
    if (claudeWritten) await fsp.rm(claudePath, { force: true }).catch(() => {});
    err.message = `Kickoff failed and was rolled back: ${err.message}`;
    throw err;
  }

  return { agenticDir, files: written.sort(), claudeWritten, type };
}

module.exports = { kickoff, fillTemplate, TYPE_DIRS };
