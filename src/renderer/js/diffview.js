'use strict';
// Diff viewer: unified or side-by-side, with per-hunk stage / unstage /
// discard for working-tree and index diffs.
(function (App) {
  const { h, icon, api, run, store, confirmDestructive, toast } = App;

  function parse(raw) {
    const lines = (raw || '').replace(/\r\n/g, '\n').split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const header = [], hunks = [];
    let cur = null;
    for (const l of lines) {
      const m = l.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
      if (m) { cur = { head: l, oldStart: +m[1], newStart: +m[3], ctx: (m[5] || '').trim(), lines: [] }; hunks.push(cur); }
      else if (cur) cur.lines.push(l);
      else header.push(l);
    }
    const binary = header.some((l) => l.startsWith('Binary files'));
    return { header, hunks, binary };
  }

  function lineEl(kind, n, text, n2) {
    return h('div', { class: `dl ${kind}` },
      h('span', { class: 'n', text: n == null ? '' : String(n) }),
      n2 !== undefined ? h('span', { class: 'n n2', text: n2 == null ? '' : String(n2) }) : null,
      h('span', { class: 't', text: text }));
  }

  function hunkHeader(hk, i, actions) {
    return h('div', { class: 'hk' },
      h('span', { text: `@@ -${hk.oldStart} +${hk.newStart} @@` }),
      hk.ctx ? h('span', { class: 'mu', text: hk.ctx }) : null,
      actions ? h('span', { class: 'end' }, actions(i)) : null);
  }

  function renderUnified(parsed, actions) {
    const out = h('div', { class: 'code selectable' });
    parsed.hunks.forEach((hk, i) => {
      out.appendChild(hunkHeader(hk, i, actions));
      let o = hk.oldStart, n = hk.newStart;
      for (const l of hk.lines) {
        const c = l[0], t = l.slice(1);
        if (c === '+') out.appendChild(lineEl('a', null, t, n++));
        else if (c === '-') out.appendChild(lineEl('d', o++, t, null));
        else if (c === '\\') out.appendChild(lineEl('c mu', null, l, null));
        else out.appendChild(lineEl('c', o++, t, n++));
      }
    });
    return out;
  }

  // Pair deletions with additions row by row; pad the shorter side.
  function renderSideBySide(parsed, actions) {
    const out = h('div', { class: 'code selectable' });
    parsed.hunks.forEach((hk, i) => {
      out.appendChild(hunkHeader(hk, i, actions));
      const left = h('div', { class: 'side' }), right = h('div', { class: 'side' });
      let o = hk.oldStart, n = hk.newStart;
      let dels = [], adds = [];
      const flush = () => {
        const len = Math.max(dels.length, adds.length);
        for (let k = 0; k < len; k++) {
          left.appendChild(dels[k] ? lineEl('d', dels[k][0], dels[k][1]) : lineEl('f', null, ''));
          right.appendChild(adds[k] ? lineEl('a', adds[k][0], adds[k][1]) : lineEl('f', null, ''));
        }
        dels = []; adds = [];
      };
      for (const l of hk.lines) {
        const c = l[0], t = l.slice(1);
        if (c === '-') { if (adds.length) flush(); dels.push([o++, t]); }
        else if (c === '+') adds.push([n++, t]);
        else if (c === '\\') continue;
        else { flush(); left.appendChild(lineEl('c', o++, t)); right.appendChild(lineEl('c', n++, t)); }
      }
      flush();
      out.appendChild(h('div', { class: 'sbs' }, left, right));
    });
    return out;
  }

  function render(container, raw, { mode = 'unified', actions = null } = {}) {
    App.clear(container);
    const parsed = parse(raw);
    if (parsed.binary) { container.appendChild(h('div', { class: 'empty', text: 'Binary file — no text diff.' })); return parsed; }
    if (!parsed.hunks.length) {
      const note = parsed.header.find((l) => l.startsWith('@@ ')) || '';
      container.appendChild(h('div', { class: 'empty', text: note.includes('symlink') || note.includes('large') ? note : 'No changes to show.' }));
      return parsed;
    }
    container.appendChild(mode === 'sbs' ? renderSideBySide(parsed, actions) : renderUnified(parsed, actions));
    return parsed;
  }

  // ---------- editor tab for one file ----------
  // source: 'working' | 'staged' | 'untracked' | 'commit' | 'stash' | 'compare'
  // ('compare' = revision `hash` vs `against`: a ref, 'HEAD' by default, or null = the working tree;
  // `orig` is the old name of a rename)
  function openDiffTab({ repo, file, source, hash, ref, orig, title, against = 'HEAD' }) {
    const revLabel = (r) => (/^[0-9a-f]{40}$/i.test(String(r)) ? String(r).slice(0, 7) : String(r || ''));
    let mode = store.get('diffMode', 'sbs');
    let whole = false;
    const body = h('div', { class: 'scroll' });
    const modeSeg = h('div', { class: 'seg' },
      h('button', { class: 'btn xs', text: 'Unified', on: { click: () => setMode('unified') } }),
      h('button', { class: 'btn xs', text: 'Side by side', on: { click: () => setMode('sbs') } }));
    const wholeBtn = h('button', { class: 'btn xs', text: 'Whole file', title: 'Show the whole file around the changes', on: { click: () => { whole = !whole; refresh(); } } });
    const stats = h('span', { class: 'mu sm' });
    const fileActs = h('span', { class: 'row' });
    const toolbar = h('div', { class: 'toolbar' },
      h('span', { class: 'chip ' + (source === 'staged' ? 'ac' : ''), text: sourceLabel() }),
      h('span', { class: 'mono sm ell', text: file }),
      h('span', { class: 'spacer' }),
      stats, modeSeg, source === 'working' || source === 'staged' ? wholeBtn : null,
      h('button', { class: 'btn xs gh', title: 'Previous change', on: { click: () => jump(-1) } }, icon('up')),
      h('button', { class: 'btn xs gh', title: 'Next change', on: { click: () => jump(1) } }, icon('down')),
      fileActs);
    const el = h('div', { class: 'col grow' }, toolbar, body);

    function sourceLabel() {
      return { working: 'Working tree', staged: 'Staged', untracked: 'New file', commit: `Commit ${String(hash || '').slice(0, 7)}`, compare: `${revLabel(hash)} ↔ ${against === null ? 'Working tree' : revLabel(against)}`, stash: ref }[source] || source;
    }
    function setMode(m) { mode = m; store.set('diffMode', m); refresh(); }
    function jump(dir) {
      const heads = [...body.querySelectorAll('.hk')];
      if (!heads.length) return;
      const top = body.scrollTop + 4;
      const target = dir > 0 ? heads.find((x) => x.offsetTop > top + 4) : heads.reverse().find((x) => x.offsetTop < top - 4);
      if (target) body.scrollTop = target.offsetTop;
    }

    async function load() {
      if (source === 'commit') return api('commitDiff', { repo, hash, file });
      if (source === 'compare') return api('compareDiff', { repo, rev: hash, against, file, orig: orig || null });
      if (source === 'stash') return api('stashDiff', { repo, ref, file });
      if (source === 'untracked') return api('diff', { repo, file, untracked: true });
      return api('fileDiff', { repo, file, staged: source === 'staged', context: whole ? 100000 : 3 });
    }

    function hunkActions(i) {
      if (source === 'working') {
        return [
          h('button', { class: 'btn xs', text: 'Stage hunk', on: { click: () => hunk(i, 'stage') } }),
          h('button', { class: 'btn xs dn', text: 'Discard…', on: { click: () => hunk(i, 'discard') } }),
        ];
      }
      if (source === 'staged') return [h('button', { class: 'btn xs', text: 'Unstage hunk', on: { click: () => hunk(i, 'unstage') } })];
      return null;
    }

    async function hunk(i, mode2) {
      if (mode2 === 'discard') {
        const ok = await confirmDestructive({
          title: 'Discard this change?',
          message: `The selected hunk in ${file} will be removed from the working tree.`,
          affects: [file], reversible: false, okLabel: 'Discard hunk',
        });
        if (!ok) return;
      }
      if (whole) { toast('Switch off "Whole file" to stage single hunks.', 'info'); return; }
      await run(mode2 === 'stage' ? 'Staging hunk…' : mode2 === 'unstage' ? 'Unstaging hunk…' : 'Discarding hunk…',
        () => {
          const hk = shown && shown.hunks[i];
          if (!hk) throw new Error('This change is no longer shown. Refresh and try again.');
          // The server refuses if the hunk on disk differs from what is on screen.
          return api('applyHunk', { repo, file, index: i, mode: mode2, expect: [hk.head, ...hk.lines].join('\n') });
        });
      App.bus.emit('repo:changed');
    }

    function fileButtons() {
      App.clear(fileActs);
      if (source === 'working' || source === 'untracked') {
        fileActs.append(h('button', { class: 'btn xs', text: 'Stage file', on: { click: async () => { await run('Staging…', () => api('stage', { repo, files: [file] })); App.bus.emit('repo:changed'); } } }));
      } else if (source === 'staged') {
        fileActs.append(h('button', { class: 'btn xs', text: 'Unstage file', on: { click: async () => { await run('Unstaging…', () => api('unstage', { repo, files: [file] })); App.bus.emit('repo:changed'); } } }));
      }
    }

    let shown = null; // the diff currently on screen
    async function refresh() {
      modeSeg.children[0].classList.toggle('on', mode === 'unified');
      modeSeg.children[1].classList.toggle('on', mode === 'sbs');
      wholeBtn.classList.toggle('on', whole);
      fileButtons();
      const keep = body.scrollTop;
      let raw;
      try { raw = await load(); } catch (err) { App.clear(body).appendChild(h('div', { class: 'empty erx', text: err.message })); return; }
      const parsed = shown = render(body, raw, { mode, actions: (source === 'working' || source === 'staged') && !whole ? hunkActions : null });
      let add = 0, del = 0;
      parsed.hunks.forEach((hk) => hk.lines.forEach((l) => { if (l[0] === '+') add++; else if (l[0] === '-') del++; }));
      stats.textContent = parsed.hunks.length ? `${parsed.hunks.length} change${parsed.hunks.length > 1 ? 's' : ''} · +${add} −${del}` : '';
      body.scrollTop = keep;
    }

    refresh();
    return { el, refresh, title: title || App.baseName(file), icon: source === 'commit' || source === 'compare' ? 'commit' : 'diff' };
  }

  // ---------- plain file viewer (with optional blame) ----------
  function openFileTab({ repo, file, annotate = false }) {
    let blame = !!annotate;
    const body = h('div', { class: 'scroll' });
    const blameBtn = h('button', { class: 'btn xs', text: 'Annotate (blame)', on: { click: () => { blame = !blame; refresh(); } } });
    const toolbar = h('div', { class: 'toolbar' },
      h('span', { class: 'chip', text: 'File' }), h('span', { class: 'mono sm ell', text: file }), h('span', { class: 'spacer' }),
      h('button', { class: 'btn xs', text: 'History', on: { click: () => App.bus.emit('log:file', file) } }),
      blameBtn);
    const el = h('div', { class: 'col grow' }, toolbar, body);
    async function refresh() {
      blameBtn.classList.toggle('on', blame);
      try {
        const code = h('div', { class: 'code selectable' });
        if (blame) {
          const rows = await api('blame', { repo, file });
          let prev = null;
          for (const r of rows) {
            const first = r.hash !== prev; prev = r.hash;
            const when = r.time ? new Date(r.time * 1000).toISOString().slice(0, 10) : '';
            code.appendChild(h('div', { class: 'dl c' },
              h('span', { class: 'blame', title: first ? `${r.summary}` : '' },
                first ? [h('span', { class: 'h', text: r.shortHash }), h('span', { class: 'ell', text: r.author }), h('span', { style: { marginLeft: 'auto' }, text: when })] : null),
              h('span', { class: 'n', text: String(r.line) }), h('span', { class: 't', text: r.text })));
          }
        } else {
          const r = await api('readFile', { repo, file });
          if (r.note || !r.exists) { App.clear(body).appendChild(h('div', { class: 'empty', text: r.note || 'File not found.' })); return; }
          r.text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').forEach((t, i) => code.appendChild(lineEl('c', i + 1, t)));
        }
        App.clear(body).appendChild(code);
      } catch (err) {
        App.clear(body).appendChild(h('div', { class: 'empty erx', text: err.message }));
      }
    }
    refresh();
    return { el, refresh, title: App.baseName(file), icon: 'diff' };
  }

  App.DiffView = { parse, render, openDiffTab, openFileTab };
})(window.App);
