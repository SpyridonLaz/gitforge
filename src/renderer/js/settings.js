'use strict';
// Remotes & Accounts: several remotes per repository, and git accounts on any
// provider (GitHub, GitLab, Bitbucket, Azure DevOps, self-hosted).
(function (App) {
  const { h, icon, api, run, toast, modal, form, confirmDestructive, providerName } = App;

  async function open(initialTab) {
    const repo = App.state.repo;
    let tab = initialTab || (repo ? 'remotes' : 'accounts');
    const tabs = h('div', { class: 'tabs sm' });
    const content = h('div', { class: 'col', style: { minHeight: '420px', gap: '10px' } });
    const paintTabs = () => {
      App.clear(tabs);
      [['remotes', 'Remotes', 'remote'], ['accounts', 'Accounts', 'user']].forEach(([k, label, ic]) => tabs.appendChild(h('div', {
        class: `tab ${tab === k ? 'on' : ''}`, on: { click: () => { tab = k; paintTabs(); paint(); } },
      }, icon(ic), label)));
    };
    const paint = async () => {
      App.clear(content);
      if (tab === 'remotes') await paintRemotes(content, repo, paint);
      else await paintAccounts(content, repo, paint);
    };
    paintTabs();
    paint();
    await modal({ title: 'Remotes & Accounts', wide: true, body: [tabs, content], buttons: [{ label: 'Close', value: null }] });
    App.bus.emit('repo:changed');
  }

  // ---------- remotes ----------
  async function paintRemotes(box, repo, repaint) {
    if (!repo) { box.appendChild(h('div', { class: 'empty', text: 'Open a repository to manage its remotes.' })); return; }
    let remotes = [];
    try { remotes = await api('remotes', { repo }); } catch (err) { box.appendChild(h('div', { class: 'erx', text: err.message })); return; }
    box.appendChild(h('div', { class: 'row' },
      h('span', { class: 'b', text: App.baseName(repo) }), h('span', { class: 'mu', text: `${remotes.length} remote(s)` }), h('span', { class: 'spacer' }),
      h('button', { class: 'btn pri', on: { click: async () => { if (await addRemoteDialog(repo, remotes)) repaint(); } } }, icon('plus'), 'Add remote')));
    if (!remotes.length) box.appendChild(h('div', { class: 'empty', text: 'No remotes yet. Add one to push this repository to GitHub, GitLab or any git server.' }));
    for (const r of remotes) {
      const host = hostOf(r.fetch || r.push);
      box.appendChild(h('div', { class: 'pane', style: { border: '1px solid var(--ln)' } },
        h('div', { class: 'row', style: { padding: '8px 10px', gap: '8px' } },
          icon('remote'), h('span', { class: 'b', text: r.name }), h('span', { class: 'chip', text: providerName(host) }),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn xs', on: { click: () => run(`Fetching ${r.name}…`, () => api('fetch', { repo, remote: r.name }), { okMsg: `Fetched ${r.name}.` }) } }, icon('fetch'), 'Fetch'),
          h('button', { class: 'btn xs', on: { click: async () => { if (await editUrl(repo, r)) repaint(); } } }, 'Edit URL'),
          h('button', { class: 'btn xs', on: { click: async () => { if (await renameRemote(repo, r)) repaint(); } } }, 'Rename'),
          h('button', { class: 'btn xs dn', on: { click: async () => { if (await removeRemote(repo, r)) repaint(); } } }, 'Remove…')),
        h('div', { class: 'kv', style: { paddingTop: '0' } },
          h('span', { class: 'k', text: 'Fetch' }), h('span', { class: 'mono sm selectable ell', text: r.fetch || '—' }),
          h('span', { class: 'k', text: 'Push' }), h('span', { class: 'mono sm selectable ell', text: r.push || '—' }))));
    }
    box.appendChild(h('div', { class: 'mu sm', text: 'HTTPS remotes sign in through Git Credential Manager (a browser window from the provider). SSH remotes use the key of the account applied to this repository.' }));
  }

  function hostOf(url) {
    if (!url) return '';
    let m = url.match(/^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)/i);
    if (m) return m[1];
    m = url.match(/^[^@\s]+@([^:]+):/);
    return m ? m[1] : '';
  }

  async function addRemoteDialog(repo, existing) {
    const accounts = await api('accounts:list').catch(() => []);
    const name = h('input', { class: 'in', spellcheck: 'false' });
    name.value = existing.some((r) => r.name === 'origin') ? '' : 'origin';
    name.placeholder = existing.length ? 'e.g. mirror, upstream, gitlab' : 'origin';
    const mode = { v: accounts.length ? 'account' : 'url' };
    const accSel = h('select', { class: 'in' }, accounts.map((a) => h('option', { value: a.id, text: `${a.label} · ${providerName(a.host)} (${a.host})` })));
    const proto = h('select', { class: 'in' }, h('option', { value: 'https', text: 'HTTPS' }), h('option', { value: 'ssh', text: 'SSH' }));
    const repoPath = h('input', { class: 'in', placeholder: 'owner/repository', spellcheck: 'false' });
    repoPath.placeholder = `owner/${App.baseName(repo)}`;
    const url = h('input', { class: 'in', placeholder: 'https://… or git@host:owner/repo.git', spellcheck: 'false' });
    const preview = h('div', { class: 'mono sm mu ell' });
    const accRows = h('div', { class: 'fgrid' },
      h('label', { class: 'lb', text: 'Account' }), accSel,
      h('label', { class: 'lb', text: 'Protocol' }), proto,
      h('label', { class: 'lb', text: 'Repository' }), repoPath,
      h('span'), preview);
    const urlRows = h('div', { class: 'fgrid' }, h('label', { class: 'lb', text: 'URL' }), url);
    const seg = h('div', { class: 'seg' },
      h('button', { class: 'btn xs', text: 'From an account', on: { click: () => setMode('account') } }),
      h('button', { class: 'btn xs', text: 'Paste a URL', on: { click: () => setMode('url') } }));
    function setMode(m) {
      mode.v = m;
      seg.children[0].classList.toggle('on', m === 'account');
      seg.children[1].classList.toggle('on', m === 'url');
      accRows.classList.toggle('hidden', m !== 'account');
      urlRows.classList.toggle('hidden', m !== 'url');
    }
    const acc = () => accounts.find((a) => a.id === accSel.value);
    accSel.addEventListener('change', () => { const a = acc(); if (a) proto.value = a.protocol || 'https'; upd(); });
    [proto, repoPath].forEach((x) => x.addEventListener('input', upd));
    proto.addEventListener('change', upd);
    async function buildUrl() {
      const a = acc();
      if (!a) throw new Error('Add an account first, or paste a URL.');
      return api('accounts:buildUrl', { provider: a.provider, host: a.host, repoPath: repoPath.value.replace(/^\/+/, ''), protocol: proto.value });
    }
    async function upd() {
      try { preview.textContent = await buildUrl(); preview.className = 'mono sm mu ell'; } catch (e) { preview.textContent = e.message; preview.className = 'sm erx'; }
    }
    if (acc()) proto.value = acc().protocol || 'https';
    setMode(mode.v);
    if (!accounts.length) seg.children[0].disabled = true;
    upd();
    const r = await modal({
      title: 'Add remote',
      body: [h('div', { class: 'fgrid' }, h('label', { class: 'lb', text: 'Name' }), name), seg, accRows, urlRows,
        !accounts.length ? h('div', { class: 'mu sm', text: 'Tip: add an account (Accounts tab) to build GitHub / GitLab / Bitbucket URLs from owner/repo.' }) : null],
      buttons: [{ label: 'Cancel', value: null }, {
        label: 'Add remote', kind: 'pri', default: true, value: () => true,
        validate: async () => {
          try {
            const u = mode.v === 'account' ? await buildUrl() : url.value.trim();
            await api('addRemote', { repo, name: name.value.trim(), url: u });
            const a = acc();
            if (mode.v === 'account' && a) {
              const cur = await api('accounts:forRepo', { repo }).catch(() => ({}));
              if (!cur.id) await api('accounts:apply', { repo, id: a.id }).catch(() => {});
            }
            toast(`Remote ${name.value.trim()} added.`);
            return true;
          } catch (e) { toast(e.message, 'err'); return false; }
        },
      }],
    });
    return !!r;
  }

  async function editUrl(repo, r) {
    const v = await form({
      title: `Edit ${r.name}`,
      fields: [{ key: 'url', label: 'Fetch URL', value: r.fetch || '' }, { key: 'push', label: 'Push URL', value: r.push && r.push !== r.fetch ? r.push : '', placeholder: 'Same as fetch' }],
      ok: 'Save',
    });
    if (!v) return false;
    const ok = await run('Saving…', async () => {
      if (v.url.trim() && v.url.trim() !== r.fetch) await api('setRemoteUrl', { repo, name: r.name, url: v.url.trim() });
      if (v.push.trim()) await api('setRemoteUrl', { repo, name: r.name, url: v.push.trim(), push: true });
      return true;
    }, { okMsg: 'Remote updated.' });
    return !!ok;
  }

  async function renameRemote(repo, r) {
    const v = await form({ title: `Rename ${r.name}`, fields: [{ key: 'to', label: 'New name', value: r.name }], ok: 'Rename' });
    if (!v || !v.to.trim() || v.to.trim() === r.name) return false;
    return (await run('Renaming…', () => api('renameRemote', { repo, from: r.name, to: v.to.trim() }), { okMsg: 'Remote renamed.' })) !== undefined;
  }

  async function removeRemote(repo, r) {
    const ok = await confirmDestructive({
      title: `Remove remote ${r.name}?`,
      message: 'The remote and its remote-tracking branches are removed from this repository. Nothing on the server changes.',
      affects: [`${r.name}  ${r.fetch || ''}`], reversible: 'Add the remote again with the same URL.', okLabel: 'Remove',
    });
    if (!ok) return false;
    return (await run('Removing…', () => api('removeRemote', { repo, name: r.name }), { okMsg: 'Remote removed.' })) !== undefined;
  }

  // ---------- accounts ----------
  async function paintAccounts(box, repo, repaint) {
    let accounts = [], current = null;
    try {
      accounts = await api('accounts:list');
      if (repo) current = await api('accounts:forRepo', { repo });
    } catch (err) { box.appendChild(h('div', { class: 'erx', text: err.message })); return; }
    box.appendChild(h('div', { class: 'row' },
      h('span', { class: 'mu', text: 'Identities per provider. No passwords or tokens are stored by this app.' }), h('span', { class: 'spacer' }),
      h('button', { class: 'btn pri', on: { click: async () => { if (await editAccount(null)) repaint(); } } }, icon('plus'), 'Add account')));
    if (repo && current) {
      box.appendChild(h('div', { class: 'banner info' }, icon('user'),
        h('span', {}, `${App.baseName(repo)} commits as `, h('span', { class: 'b', text: current.name || '(global name)' }), ` <${current.email || 'global email'}>`)));
    }
    if (!accounts.length) { box.appendChild(h('div', { class: 'empty', text: 'No accounts yet. Add your GitHub, GitLab or other git accounts.' })); return; }
    const table = h('table', { style: { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' } },
      h('thead', {}, h('tr', {}, ['Account', 'Provider', 'Host', 'Auth', 'Commit identity', ''].map((t, i) => h('th', {
        style: { textAlign: 'left', padding: '6px 8px', fontSize: '11px', color: 'var(--mu)', background: 'var(--p2)', borderBottom: '1px solid var(--ln)', width: ['16%', '13%', '17%', '16%', '20%', '18%'][i] }, text: t,
      })))),
      h('tbody', {}, accounts.map((a) => {
        const td = (kids, extra) => h('td', { style: { padding: '6px 8px', borderBottom: '1px solid var(--ln)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', ...(extra || {}) } }, kids);
        const inUse = current && current.id === a.id;
        return h('tr', {},
          td([h('span', { class: 'b', text: a.label }), inUse ? h('span', { class: 'chip fill', style: { marginLeft: '6px' }, text: 'this repo' }) : null]),
          td(({ github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket', azure: 'Azure DevOps', custom: 'Custom' })[a.provider] || a.provider),
          td(h('span', { class: 'mono sm', text: a.host })),
          td(a.protocol === 'ssh' ? h('span', { class: a.sshKeyFound ? '' : 'erx', text: a.sshKey ? (a.sshKeyFound ? 'SSH key' : 'SSH key missing') : 'SSH (agent)' }) : 'HTTPS · Credential Manager'),
          td(h('span', { class: 'mu', text: [a.name, a.email].filter(Boolean).join(' · ') || 'global' })),
          td([
            repo ? h('button', { class: 'btn xs', disabled: inUse, title: 'Set this repository\'s commit identity and credentials to this account', on: { click: async () => { await applyAccount(repo, a); repaint(); } } }, 'Use here') : null,
            h('button', { class: 'btn xs gh', on: { click: async () => { if (await editAccount(a)) repaint(); } } }, 'Edit'),
            h('button', { class: 'btn xs gh dn', on: { click: async () => { if (await deleteAccount(a)) repaint(); } } }, icon('trash')),
          ], { textAlign: 'right' }));
      })));
    box.appendChild(table);
  }

  async function applyAccount(repo, a) {
    await run('Applying account…', () => api('accounts:apply', { repo, id: a.id }), { okMsg: `${App.baseName(repo)} now uses ${a.label}.` });
  }

  async function editAccount(a) {
    const providers = await api('accounts:providers');
    const v = await form({
      title: a ? `Edit ${a.label}` : 'Add account',
      wide: false,
      fields: [
        { key: 'provider', label: 'Provider', type: 'select', value: a ? a.provider : 'github', options: Object.entries(providers).map(([k, p]) => ({ value: k, label: p.label })) },
        { key: 'label', label: 'Label', value: a ? a.label : '', placeholder: 'personal, work, client…' },
        { key: 'host', label: 'Host', value: a ? a.host : '', placeholder: 'Leave empty for the provider default', hint: 'Self-hosted GitLab, Gitea, Bitbucket Server…: enter its host name.' },
        { key: 'username', label: 'User name', value: a ? a.username : '', placeholder: 'Login on that host' },
        { key: 'name', label: 'Commit name', value: a ? a.name : '' },
        { key: 'email', label: 'Commit email', value: a ? a.email : '' },
        { key: 'protocol', label: 'Default protocol', type: 'select', value: a ? a.protocol : 'https', options: [{ value: 'https', label: 'HTTPS (Git Credential Manager)' }, { value: 'ssh', label: 'SSH' }] },
        { key: 'sshKey', label: 'SSH private key', value: a ? a.sshKey : '', placeholder: 'C:\\Users\\you\\.ssh\\id_ed25519 (optional)' },
      ],
      ok: a ? 'Save' : 'Add account',
      note: 'Sign-in secrets stay with Git Credential Manager (Windows Credential Manager) or your SSH key file.',
    });
    if (!v) return false;
    const saved = await run('Saving account…', () => api('accounts:save', { account: { ...(a || {}), ...v } }), { okMsg: 'Account saved.' });
    return saved !== undefined;
  }

  async function deleteAccount(a) {
    const ok = await confirmDestructive({
      title: `Delete account ${a.label}?`,
      message: 'The profile is removed from this app. Repositories that used it keep their current git config; stored credentials are not touched.',
      affects: [`${a.label} · ${a.host}`], reversible: 'Add the account again.', okLabel: 'Delete',
    });
    if (!ok) return false;
    return (await run('Deleting…', () => api('accounts:remove', { id: a.id }), { okMsg: 'Account deleted.' })) !== undefined;
  }

  App.Settings = { open, addRemoteDialog, editUrl, renameRemote, removeRemote };
})(window.App);
