'use strict';
// Git account profiles (GitHub, GitLab, Bitbucket, Azure DevOps, custom hosts).
//
// A profile is identity + routing, never a secret:
//   { id, label, provider, host, username, name, email, sshKey, protocol }
// HTTPS sign-in is left to Git Credential Manager (ships with Git for
// Windows), which keeps tokens in the Windows Credential Manager. SSH uses
// the key file the profile points at. This module never stores a password
// or token.

const fsp = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROVIDERS = {
  github: { label: 'GitHub', host: 'github.com' },
  gitlab: { label: 'GitLab', host: 'gitlab.com' },
  bitbucket: { label: 'Bitbucket', host: 'bitbucket.org' },
  azure: { label: 'Azure DevOps', host: 'dev.azure.com' },
  custom: { label: 'Custom', host: '' },
};

const HOST_RE = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*(?::\d{1,5})?$/;
const USER_RE = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,99}$/;
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+$/;
const REPO_PATH_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+){1,4}$/;

function providerOf(host) {
  const h = (host || '').toLowerCase().replace(/:\d+$/, '');
  for (const [key, p] of Object.entries(PROVIDERS)) if (p.host && (h === p.host || h.endsWith('.' + p.host))) return key;
  if (h === 'ssh.dev.azure.com' || h.endsWith('.visualstudio.com')) return 'azure';
  return 'custom';
}

function clean(s) { return typeof s === 'string' ? s.trim() : ''; }

// Validate and normalise a profile coming from the UI.
function normalizeAccount(input) {
  const a = input || {};
  const provider = Object.hasOwn(PROVIDERS, a.provider) ? a.provider : 'custom';
  const host = (clean(a.host) || PROVIDERS[provider].host).toLowerCase();
  if (!HOST_RE.test(host)) throw new Error('Host must be a plain host name, like github.com or git.example.com.');
  const label = clean(a.label);
  if (!label || label.length > 60 || /[\r\n]/.test(label)) throw new Error('Give the account a short label (1–60 characters).');
  const username = clean(a.username);
  if (username && !USER_RE.test(username)) throw new Error('User name may use letters, digits and . _ @ + -');
  const name = clean(a.name);
  if (name.length > 100 || /[\r\n<>]/.test(name)) throw new Error('Commit name is not valid.');
  const email = clean(a.email);
  if (email && !EMAIL_RE.test(email)) throw new Error('Commit email is not valid.');
  const sshKey = clean(a.sshKey);
  if (sshKey) {
    if (!path.isAbsolute(sshKey) || /["'\r\n`$]/.test(sshKey)) throw new Error('SSH key must be an absolute path without quotes.');
  }
  const protocol = a.protocol === 'ssh' ? 'ssh' : 'https';
  const id = typeof a.id === 'string' && /^[a-f0-9-]{8,40}$/.test(a.id) ? a.id : crypto.randomUUID();
  return { id, label, provider, host, username, name, email, sshKey, protocol };
}

// Build a remote URL for a provider. `repoPath` is owner/repo (GitLab may
// have subgroups; Azure is org/project/repo).
function buildRemoteUrl({ provider = 'custom', host = '', repoPath = '', protocol = 'https' } = {}) {
  // Strip slashes first so "o/r.git/" loses its .git suffix too.
  const p = clean(repoPath).replace(/^\/+|\/+$/g, '').replace(/\.git$/, '').replace(/\/+$/, '');
  if (!REPO_PATH_RE.test(p)) throw new Error('Repository path should look like owner/repo.');
  const h = (clean(host) || (PROVIDERS[provider] && PROVIDERS[provider].host) || '').toLowerCase();
  if (!HOST_RE.test(h)) throw new Error('Host is not valid.');
  if (provider === 'azure') {
    const parts = p.split('/');
    if (parts.length !== 3) throw new Error('Azure DevOps path is organization/project/repository.');
    const [org, project, repo] = parts;
    return protocol === 'ssh'
      ? `git@ssh.dev.azure.com:v3/${org}/${project}/${repo}`
      : `https://dev.azure.com/${org}/${project}/_git/${repo}`;
  }
  if (protocol === 'ssh') {
    const m = h.match(/^(.*?)(?::(\d+))?$/);
    return m[2] ? `ssh://git@${m[1]}:${m[2]}/${p}.git` : `git@${h}:${p}.git`;
  }
  return `https://${h}/${p}.git`;
}

// Git config entries that tie a repo to an account. `null` means unset.
function repoConfigFor(account) {
  const a = normalizeAccount(account);
  const cfg = {
    'agm.account': a.id,
    'user.name': a.name || null,
    'user.email': a.email || null,
    'core.sshCommand': a.sshKey ? `ssh -i "${a.sshKey.replace(/\\/g, '/')}" -o IdentitiesOnly=yes` : null,
  };
  const credHost = a.provider === 'azure' ? 'dev.azure.com' : a.host.replace(/:\d+$/, '');
  if (a.username) cfg[`credential.https://${credHost}.username`] = a.username;
  return cfg;
}

class AccountStore {
  constructor(file) { this.file = file; }

  async list() {
    try {
      const raw = JSON.parse(await fsp.readFile(this.file, 'utf8'));
      return Array.isArray(raw.accounts) ? raw.accounts.map((a) => {
        try { return normalizeAccount(a); } catch { return null; }
      }).filter(Boolean) : [];
    } catch { return []; }
  }

  async #write(accounts) {
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify({ version: 1, accounts }, null, 2), 'utf8');
    await fsp.rename(tmp, this.file);
  }

  async save(input) {
    const a = normalizeAccount(input);
    const all = await this.list();
    const i = all.findIndex((x) => x.id === a.id);
    if (i >= 0) all[i] = a; else all.push(a);
    await this.#write(all);
    return a;
  }

  async remove(id) {
    const all = await this.list();
    await this.#write(all.filter((x) => x.id !== id));
  }

  async get(id) {
    return (await this.list()).find((x) => x.id === id) || null;
  }
}

function sshKeyExists(p) {
  try { return !!p && fs.statSync(p).isFile(); } catch { return false; }
}

module.exports = { PROVIDERS, providerOf, normalizeAccount, buildRemoteUrl, repoConfigFor, AccountStore, sshKeyExists };
