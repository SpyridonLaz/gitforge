'use strict';
// Home screen: projects overview (every folder under the workspace).
(function (App) {
  const { h, icon, api, run, store, form, toast, providerName } = App;

  const FILTERS = {
    all: { label: 'Projects', test: () => true },
    changed: { label: 'With changes', test: (p) => p.isRepo && p.dirty > 0 },
    ahead: { label: 'Unpushed', test: (p) => p.isRepo && p.ahead > 0 },
    behind: { label: 'Behind remote', test: (p) => p.isRepo && p.behind > 0 },
    attention: { label: 'Conflicts / in progress', test: (p) => p.conflicts > 0 || !!p.operation },
  };

  let filter = store.get('homeFilter', 'all');
  let query = '';
  let root = null;

  async function load() {
    App.state.projects = await api('projects');
    return App.state.projects;
  }

  function render(container) {
    root = h('div', { class: 'home' });
    container.appendChild(root);
    paint();
    refresh();
  }

  async function refresh() {
    const r = await run('Scanning projects…', load);
    if (r) paint();
  }

  function paint() {
    if (!root) return;
    const ps = App.state.projects || [];
    App.clear(root);
    const search = h('input', { class: 'in', placeholder: 'Filter projects', style: { width: '240px' }, spellcheck: 'false' });
    search.value = query;
    search.addEventListener('input', () => { query = search.value; paintCards(); });
    root.appendChild(h('div', { class: 'row', style: { gap: '8px' } },
      h('span', { style: { fontSize: '18px', fontWeight: '600' }, text: 'Projects' }),
      h('span', { class: 'mu', text: App.state.workspace || '' }),
      h('span', { class: 'spacer' }),
      search,
      h('button', { class: 'btn', on: { click: refresh } }, icon('fetch'), 'Refresh'),
      h('button', { class: 'btn', on: { click: fetchAll } }, icon('cloud'), 'Fetch all'),
      h('button', { class: 'btn', on: { click: cloneDialog } }, icon('plus'), 'Clone'),
      h('button', { class: 'btn', on: { click: () => App.Settings.open() } }, icon('user'), 'Accounts')));

    const kpis = h('div', { class: 'kpis' });
    for (const [key, f] of Object.entries(FILTERS)) {
      const n = ps.filter(f.test).length;
      const sub = key === 'all' ? `${ps.filter((p) => p.isRepo).length} repositories` : key === 'attention' ? 'need a decision' : 'repositories';
      kpis.appendChild(h('div', {
        class: `kpi ${filter === key ? 'on' : ''}`, role: 'button', tabindex: '0',
        on: { click: () => { filter = filter === key && key !== 'all' ? 'all' : key; store.set('homeFilter', filter); paint(); } },
      }, h('span', { class: 'mu sm', text: f.label }),
      h('span', { class: `v ${key === 'attention' && n ? 'erx' : ''}`, text: String(n) }),
      h('span', { class: 'mu sm', text: sub })));
    }
    root.appendChild(kpis);
    root.appendChild(h('div', { class: 'cards', id: 'cards' }));
    paintCards();
  }

  function paintCards() {
    const box = root && root.querySelector('#cards');
    if (!box) return;
    App.clear(box);
    const q = query.trim().toLowerCase();
    const ps = (App.state.projects || []).filter(FILTERS[filter].test).filter((p) => !q || p.name.toLowerCase().includes(q));
    if (!ps.length) { box.appendChild(h('div', { class: 'empty', text: 'No projects match.' })); return; }
    ps.forEach((p) => box.appendChild(card(p)));
  }

  function card(p) {
    const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
    if (!p.isRepo) {
      return h('article', { class: 'card norepo', on: { click: () => {} } },
        h('div', { class: 'row' }, icon('folder'), h('span', { class: 'title ell', text: p.name }),
          p.hasAgentic ? h('span', { class: 'chip ac', text: '.agentic' }) : null),
        h('div', { class: 'mu sm', text: p.hasAgentic ? 'No git repository yet' : 'No git repository · no .agentic' }),
        h('div', { class: 'acts' },
          h('button', { class: 'btn pri xs', on: { click: stop(() => initRepo(p)) } }, 'Initialize git'),
          !p.hasAgentic ? h('button', { class: 'btn xs', on: { click: stop(() => kickoffDialog(p)) } }, 'Kickoff .agentic') : null,
          h('button', { class: 'btn xs gh', on: { click: stop(() => api('reveal', { repo: p.path })) } }, 'Open folder')));
    }
    const attention = p.conflicts > 0 || p.operation;
    const chips = [];
    if (p.operation) chips.push(h('span', { class: 'chip er' }, icon('merge'), `${p.operation} in progress`));
    if (p.conflicts) chips.push(h('span', { class: 'chip er', text: `${p.conflicts} conflict${p.conflicts > 1 ? 's' : ''}` }));
    if (p.dirty) chips.push(h('span', { class: 'chip wa', text: `${p.dirty} changed` }));
    if (p.staged) chips.push(h('span', { class: 'chip ac', text: `${p.staged} staged` }));
    if (p.stashes) chips.push(h('span', { class: 'chip' }, icon('stash'), String(p.stashes)));
    if (!p.dirty && !attention) chips.push(h('span', { class: 'chip ok' }, icon('check'), 'clean'));
    const sync = [];
    if (p.upstream) {
      if (p.ahead) sync.push(h('span', { class: 'chip ok', text: `↑${p.ahead}` }));
      if (p.behind) sync.push(h('span', { class: 'chip wa', text: `↓${p.behind}` }));
      if (!p.ahead && !p.behind) sync.push(h('span', { class: 'mu sm', text: 'in sync' }));
    } else sync.push(h('span', { class: 'mu sm', text: p.remotes.length ? 'no upstream' : 'no remote' }));

    return h('article', {
      class: `card ${attention ? 'conf' : ''}`, tabindex: '0',
      on: { click: () => App.openRepo(p.path), keydown: (e) => { if (e.key === 'Enter') App.openRepo(p.path); } },
    },
    h('div', { class: 'row' }, icon('folder'), h('span', { class: 'title ell', text: p.name }),
      p.hasAgentic ? h('span', { class: 'chip ac', text: '.agentic' }) : null),
    h('div', { class: 'row' }, icon('branch'), h('span', { class: 'mono sm ell', text: p.branch || '—' }), h('span', { class: 'spacer' }), sync),
    h('div', { class: 'row', style: { flexWrap: 'wrap' } }, chips),
    h('div', { class: 'row', style: { flexWrap: 'wrap' } },
      p.remotes.length ? p.remotes.map((r) => h('span', { class: 'chip', title: r.url }, icon('remote'), `${r.name} · ${providerName(r.host)}`))
        : h('span', { class: 'mu sm', text: 'No remotes' })),
    h('div', { class: 'last ell', title: p.lastSubject, text: p.lastSubject ? `${p.lastSubject} · ${p.lastWhen}` : 'No commits yet' }),
    h('div', { class: 'acts' },
      attention ? h('button', { class: 'btn xs pri', on: { click: stop(() => App.openRepo(p.path, { tab: 'merge' })) } }, icon('merge'), 'Resolve')
        : h('button', { class: 'btn xs pri', on: { click: stop(() => App.openRepo(p.path)) } }, 'Open'),
      h('button', { class: 'btn xs', disabled: !p.remotes.length, on: { click: stop(() => sync1(p, 'fetch')) } }, icon('fetch'), 'Fetch'),
      h('button', { class: 'btn xs', disabled: !p.upstream, on: { click: stop(() => sync1(p, 'pull')) } }, icon('pull'), 'Pull'),
      h('button', { class: 'btn xs', disabled: !p.remotes.length, on: { click: stop(() => App.Repo.pushDialog(p.path)) } }, icon('push'), 'Push'),
      h('button', { class: 'btn xs gh', title: 'Open a console in this project', on: { click: stop(() => App.Console.newTerm({ cwd: p.path })) } }, icon('term'))));
  }

  async function sync1(p, op) {
    const r = await run(`${op === 'fetch' ? 'Fetching' : 'Pulling'} ${p.name}…`, () => api(op, { repo: p.path }));
    if (r !== undefined) {
      if (r && r.ok === false && r.conflicts) toast(`${p.name}: pull stopped on ${r.conflicts} conflict(s).`, 'err');
      else toast(`${p.name}: ${op} done.`);
    }
    refresh();
  }

  async function fetchAll() {
    const repos = (App.state.projects || []).filter((p) => p.isRepo && p.remotes.length);
    const done = App.busy(`Fetching ${repos.length} repositories…`);
    const fails = [];
    await Promise.all(repos.map((p) => api('fetch', { repo: p.path }).catch((e) => fails.push(`${p.name}: ${e.message.split('\n')[0]}`))));
    done();
    if (fails.length) toast(`Fetch failed for:\n${fails.join('\n')}`, 'err'); else toast(`Fetched ${repos.length} repositories.`);
    refresh();
  }

  async function initRepo(p) {
    const r = await run('Initializing…', () => api('init', { repo: p.path }), { okMsg: `${p.name} is now a git repository.` });
    if (r !== undefined) refresh();
  }

  async function kickoffDialog(p) {
    const v = await form({
      title: `Kickoff .agentic in ${p.name}`,
      note: 'Copies the workspace templates into .agentic/ (and CLAUDE.md if missing). Nothing is overwritten.',
      fields: [{ key: 'type', label: 'Project type', type: 'select', value: 'software',
        options: ['software', 'business', 'research', 'content', 'core'].map((x) => ({ value: x, label: x })) }],
      ok: 'Kickoff',
    });
    if (!v) return;
    const r = await run('Creating .agentic…', () => api('kickoff', { repo: p.path, type: v.type }), { okMsg: '.agentic created.' });
    if (r !== undefined) refresh();
  }

  async function cloneDialog() {
    const accounts = await api('accounts:list').catch(() => []);
    const v = await form({
      title: 'Clone a repository into the workspace',
      fields: [
        { key: 'url', label: 'Repository URL', placeholder: 'https://github.com/owner/repo.git or git@gitlab.com:group/repo.git' },
        { key: 'dir', label: 'Folder name', placeholder: 'Defaults to the repository name' },
        { key: 'account', label: 'Use account', type: 'select', value: '',
          options: [{ value: '', label: 'None (global git config)' }, ...accounts.map((a) => ({ value: a.id, label: `${a.label} · ${a.host}` }))] },
      ],
      ok: 'Clone',
      note: 'HTTPS sign-in opens Git Credential Manager in its own window if the host asks for it.',
    });
    if (!v || !v.url.trim()) return;
    const dir = v.dir.trim() || (v.url.trim().replace(/\/+$/, '').split(/[/:]/).pop() || '').replace(/\.git$/, '');
    // The account's SSH key / credential user is used for the clone itself and
    // saved into the new repository's config.
    const target = await run(`Cloning into ${dir}…`, () => api('clone', { url: v.url.trim(), dir, account: v.account || null }), { okMsg: `Cloned into ${dir}.` });
    if (!target) return;
    await refresh();
  }

  App.Home = { render, refresh, paint };
})(window.App);
