'use strict';
// JetBrains-style 3-pane merge resolver:
//   Ours (left) | Result (middle, editable) | Theirs (right)
// Changed chunks are tinted by kind; ribbons in the gutters connect each side
// chunk to the lines it maps to in the result. >> / << apply a side, x ignores it.
(function (App) {
  const { h, icon, svg, api, run, toast, confirmDestructive, store } = App;

  const COLORS = { ours: 'var(--g0)', theirs: 'var(--g2)', both: 'var(--wa)', conflict: 'var(--er)' };
  const LH = 18;

  function create(ctx) {
    const repo = ctx.repo;
    let files = [];
    let file = null;
    let data = null;
    let res = []; // per chunk resolution state
    let curChunk = -1;
    let syncing = false;

    // ---- skeleton ----
    const fileTabs = h('div', { class: 'tabs sm' });
    const counter = h('span', { class: 'mu sm' });
    const toolbar = h('div', { class: 'mergebar' },
      h('button', { class: 'btn xs', title: 'Previous change (Shift+F7)', on: { click: () => nav(-1) } }, icon('up'), 'Prev'),
      h('button', { class: 'btn xs', title: 'Next change (F7)', on: { click: () => nav(1) } }, icon('down'), 'Next'),
      h('span', { class: 'sep' }),
      h('button', { class: 'btn xs pri', on: { click: applyNonConflicting } }, icon('check'), 'Apply non-conflicting'),
      h('button', { class: 'btn xs', on: { click: () => acceptAll('left') } }, 'Accept left'),
      h('button', { class: 'btn xs', on: { click: () => acceptAll('right') } }, 'Accept right'),
      h('button', { class: 'btn xs gh', on: { click: resetAll } }, icon('undo'), 'Reset'),
      h('span', { class: 'sep' }),
      h('span', { class: 'mu sm' }, 'Whole file:'),
      h('button', { class: 'btn xs', on: { click: () => takeSide('ours') } }, 'Use ours'),
      h('button', { class: 'btn xs', on: { click: () => takeSide('theirs') } }, 'Use theirs'),
      h('span', { class: 'spacer' }),
      h('span', { class: 'row sm mu', style: { gap: '10px' } },
        legend('ours', 'Left only'), legend('theirs', 'Right only'), legend('conflict', 'Conflict')),
      counter);

    const pane = (cls) => {
      const head = h('div', { class: 'ph' });
      const scroll = h('div', { class: 'scroll' });
      const code = h('div', { class: 'code selectable' });
      scroll.appendChild(code);
      return { el: h('div', { class: `mpane ${cls}` }, head, scroll), head, scroll, code };
    };
    const L = pane('left'), M = pane('mid'), Rt = pane('right');
    const gutL = h('div', { class: 'mgut', 'aria-label': 'Connections between ours and result' });
    const gutR = h('div', { class: 'mgut', 'aria-label': 'Connections between result and theirs' });
    const status = h('span', { class: 'mu sm' });
    const applyBtn = h('button', { class: 'btn pri', on: { click: apply } }, icon('check'), 'Apply and mark resolved');
    const footer = h('div', { class: 'mfoot' },
      h('button', { class: 'btn dn', on: { click: abort } }, 'Abort…'),
      status, h('span', { class: 'spacer' }),
      h('span', { class: 'mu sm', text: 'Double-click a result chunk to edit it' }),
      applyBtn);
    const body = h('div', { class: 'mpanes' }, L.el, gutL, M.el, gutR, Rt.el);
    const empty = h('div', { class: 'empty' });
    const el = h('div', { class: 'col grow' }, fileTabs, toolbar, body, footer, empty);

    [L, M, Rt].forEach((p) => p.scroll.addEventListener('scroll', () => onScroll(p)));
    new ResizeObserver(() => drawGutters()).observe(body);

    function legend(kind, label) {
      const sw = h('span', { class: 'legend' });
      sw.style.background = COLORS[kind];
      return h('span', { class: 'row', style: { gap: '4px' } }, sw, label);
    }

    // ---- loading ----
    async function refresh(preferFile) {
      let st;
      try { st = await api('conflictState', { repo }); } catch (err) { showEmpty(err.message); return; }
      files = st.files.map((f) => f.path);
      if (preferFile) file = preferFile;
      if (!files.includes(file)) file = files[0] || null;
      paintTabs(st.kind);
      if (!file) {
        showEmpty(st.kind ? `No conflicts left. Finish the ${st.kind} with Continue in the banner above.` : 'No merge conflicts in this repository.');
        return;
      }
      await loadFile(file);
    }

    function showEmpty(text) {
      empty.textContent = text;
      [toolbar, body, footer].forEach((x) => x.classList.add('hidden'));
      empty.classList.remove('hidden');
    }

    function paintTabs(kind) {
      App.clear(fileTabs);
      files.forEach((f) => fileTabs.appendChild(h('div', {
        class: `tab ${f === file ? 'on' : ''}`, title: f,
        on: { click: () => { if (f !== file) { file = f; paintTabs(kind); loadFile(f); } } },
      }, icon('merge'), App.baseName(f))));
      if (kind) fileTabs.appendChild(h('div', { class: 'row sm mu', style: { marginLeft: 'auto', padding: '0 10px' } }, `${kind} in progress · ${files.length} file(s) with conflicts`));
    }

    async function loadFile(f) {
      let d;
      try { d = await api('mergeData', { repo, file: f }); } catch (err) { showEmpty(err.message); return; }
      if (file !== f) return;
      // A background refresh (console activity, window focus) must not wipe
      // decisions made so far: if the three versions are unchanged, keep them.
      const sig = (x) => JSON.stringify([x.file, x.base, x.ours, x.theirs]);
      if (data && sig(data) === sig(d)) {
        [toolbar, body, footer].forEach((x) => x.classList.remove('hidden'));
        empty.classList.add('hidden');
        return;
      }
      data = d;
      res = data.chunks.map((c) => ({
        left: c.type === 'both' ? 'applied' : null, // null | 'applied' | 'ignored'
        right: c.type === 'both' ? 'applied' : null,
        edited: null,
      }));
      curChunk = -1;
      [toolbar, body, footer].forEach((x) => x.classList.remove('hidden'));
      empty.classList.add('hidden');
      const rebasing = data.kind === 'rebase';
      L.head.textContent = rebasing ? 'Ours · branch being rebased onto' : 'Ours · current branch (HEAD)';
      Rt.head.textContent = rebasing ? 'Theirs · your commit being replayed' : 'Theirs · incoming changes';
      M.head.textContent = `Result · ${f}`;
      paint();
      nav(1);
    }

    // ---- model ----
    function resultLines(i) {
      const c = data.chunks[i], r = res[i];
      if (c.type === 'same') return c.oursLines;
      if (r.edited != null) return r.edited;
      if (c.type === 'both') return c.oursLines;
      const out = [];
      const takeL = r.left === 'applied', takeR = r.right === 'applied';
      if (!takeL && !takeR) return c.baseLines;
      if (takeL) out.push(...c.oursLines);
      if (takeR) out.push(...c.theirsLines);
      return out;
    }
    const hasLeft = (c) => c.type === 'ours' || c.type === 'conflict';
    const hasRight = (c) => c.type === 'theirs' || c.type === 'conflict';
    function resolved(i) {
      const c = data.chunks[i], r = res[i];
      if (c.type === 'same' || c.type === 'both') return true;
      if (r.edited != null) return true;
      return (!hasLeft(c) || r.left) && (!hasRight(c) || r.right);
    }
    function unresolvedCount() {
      let conflicts = 0, changes = 0;
      data.chunks.forEach((c, i) => { if (!resolved(i)) { if (c.type === 'conflict') conflicts++; else changes++; } });
      return { conflicts, changes };
    }

    // ---- rendering ----
    function lines(code, arr, startNo, cls, i) {
      const block = h('div', { class: `mchunk ${cls}`, dataset: { i: String(i) } });
      if (!arr.length && cls) { block.style.height = '0'; block.style.borderTop = `2px solid ${COLORS[data.chunks[i].type] || 'var(--ln)'}`; }
      arr.forEach((t, k) => block.appendChild(h('div', { class: 'dl' },
        h('span', { class: 'n', text: String(startNo + k + 1) }), h('span', { class: 't', text: t }))));
      code.appendChild(block);
      return block;
    }

    function paint() {
      const keep = [L.scroll.scrollTop, M.scroll.scrollTop, Rt.scroll.scrollTop];
      [L.code, M.code, Rt.code].forEach(App.clear);
      let mNo = 0;
      data.chunks.forEach((c, i) => {
        const changed = c.type !== 'same';
        const done = changed && resolved(i);
        const cur = i === curChunk ? ' cur' : '';
        const sideCls = (side) => {
          if (!changed) return '';
          const relevant = side === 'left' ? hasLeft(c) || c.type === 'both' : hasRight(c) || c.type === 'both';
          if (!relevant) return '';
          const st = res[i][side];
          return `ch-${c.type}${st ? ' done' : ''}${cur}`;
        };
        lines(L.code, c.oursLines, c.ours[0], sideCls('left'), i);
        lines(Rt.code, c.theirsLines, c.theirs[0], sideCls('right'), i);
        const rl = resultLines(i);
        const mb = lines(M.code, rl, mNo, changed ? `ch-${c.type}${done ? ' done' : ''}${cur}` : '', i);
        mNo += rl.length;
        mb.addEventListener('dblclick', () => editChunk(i, mb));
      });
      [L.scroll.scrollTop, M.scroll.scrollTop, Rt.scroll.scrollTop] = keep;
      const u = unresolvedCount();
      counter.textContent = u.conflicts + u.changes
        ? `${u.conflicts} conflict(s), ${u.changes} change(s) left`
        : 'All changes handled';
      status.textContent = `Ours ${data.ours.length} lines · Result ${mNo} · Theirs ${data.theirs.length}`;
      applyBtn.classList.toggle('pri', u.conflicts + u.changes === 0);
      requestAnimationFrame(drawGutters);
    }

    function editChunk(i, block) {
      const cur = resultLines(i);
      const ta = h('textarea', { rows: Math.max(1, cur.length), spellcheck: 'false' });
      ta.value = cur.join('\n');
      App.clear(block).appendChild(ta);
      block.style.height = ''; block.style.borderTop = '';
      ta.focus();
      ta.addEventListener('input', () => { ta.rows = Math.max(1, ta.value.split('\n').length); drawGutters(); });
      const done = () => {
        const v = ta.value;
        const before = cur.join('\n');
        if (v !== before) res[i].edited = v === '' ? [] : v.split('\n');
        paint();
      };
      ta.addEventListener('blur', done, { once: true });
      ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') { ta.value = cur.join('\n'); ta.blur(); } });
    }

    // Block geometry relative to the visible top of a pane.
    function blockRange(p, i) {
      const b = p.code.querySelector(`.mchunk[data-i="${i}"]`);
      if (!b) return null;
      const top = b.offsetTop - p.scroll.scrollTop;
      return [top, top + b.offsetHeight];
    }

    function drawGutters() {
      if (!data) return;
      for (const [gut, side, P] of [[gutL, 'left', L], [gutR, 'right', Rt]]) {
        App.clear(gut);
        const H = gut.clientHeight, W = gut.clientWidth;
        if (!H) continue;
        const gTop = gut.getBoundingClientRect().top;
        const offA = P.scroll.getBoundingClientRect().top - gTop;
        const offM = M.scroll.getBoundingClientRect().top - gTop;
        const s = svg('svg', { width: W, height: H });
        gut.appendChild(s);
        data.chunks.forEach((c, i) => {
          if (c.type === 'same') return;
          const relevant = side === 'left' ? hasLeft(c) || c.type === 'both' : hasRight(c) || c.type === 'both';
          if (!relevant) return;
          const a = blockRange(P, i), m = blockRange(M, i);
          if (!a || !m) return;
          const [a1, a2] = a.map((y) => y + offA);
          const [m1, m2] = m.map((y) => y + offM);
          if (Math.max(a2, m2) < 0 || Math.min(a1, m1) > H) return;
          const [x0, x1] = side === 'left' ? [0, W] : [W, 0];
          const cx = W / 2;
          const d = `M${x0} ${a1}C${cx} ${a1} ${cx} ${m1} ${x1} ${m1}L${x1} ${Math.max(m2, m1 + 1)}C${cx} ${Math.max(m2, m1 + 1)} ${cx} ${Math.max(a2, a1 + 1)} ${x0} ${Math.max(a2, a1 + 1)}Z`;
          const path = svg('path', { d, 'stroke-width': '1' });
          const done = !!res[i][side] || res[i].edited != null;
          path.setAttribute('style', `fill:${COLORS[c.type]};fill-opacity:${done ? 0.08 : 0.28};stroke:${COLORS[c.type]};stroke-opacity:${done ? 0.4 : 0.9}`);
          s.appendChild(path);
          if (!res[i][side] && res[i].edited == null && c.type !== 'both') {
            const y = Math.max(2, Math.min(H - 40, a1 + 1));
            const applyB = h('button', {
              class: 'ab', title: side === 'left' ? 'Apply left change' : 'Apply right change', text: side === 'left' ? '>>' : '<<',
              on: { click: () => { res[i][side] = 'applied'; curChunk = i; paint(); } },
            });
            const ignoreB = h('button', {
              class: 'ab x', title: 'Ignore this change',
              on: { click: () => { res[i][side] = 'ignored'; curChunk = i; paint(); } },
            }, icon('x'));
            applyB.style.top = `${y}px`; ignoreB.style.top = `${y + 20}px`;
            applyB.style.left = ignoreB.style.left = `${(W - 22) / 2}px`;
            gut.append(applyB, ignoreB);
          }
        });
      }
    }

    // ---- scroll sync: keep the same chunk at the top of every pane ----
    function onScroll(src) {
      if (syncing || !data) { requestAnimationFrame(drawGutters); return; }
      syncing = true;
      const top = src.scroll.scrollTop;
      const blocks = [...src.code.querySelectorAll('.mchunk')];
      let idx = blocks.findIndex((b) => b.offsetTop + b.offsetHeight > top);
      if (idx < 0) idx = blocks.length - 1;
      const b = blocks[idx];
      const frac = b && b.offsetHeight ? (top - b.offsetTop) / b.offsetHeight : 0;
      for (const p of [L, M, Rt]) {
        if (p === src || !b) continue;
        const ob = p.code.querySelector(`.mchunk[data-i="${b.dataset.i}"]`);
        if (ob) p.scroll.scrollTop = ob.offsetTop + Math.max(0, Math.min(1, frac)) * ob.offsetHeight;
        p.scroll.scrollLeft = src.scroll.scrollLeft;
      }
      requestAnimationFrame(() => { syncing = false; drawGutters(); });
    }

    // ---- navigation & bulk actions ----
    function nav(dir) {
      if (!data) return;
      const n = data.chunks.length;
      const isTarget = (i) => data.chunks[i].type !== 'same' && !resolved(i);
      let i = curChunk;
      for (let k = 0; k < n; k++) {
        i = (i + dir + n) % n;
        if (isTarget(i)) break;
        if (k === n - 1) i = -1;
      }
      if (i < 0) { // nothing unresolved: walk all changes
        i = curChunk;
        for (let k = 0; k < n; k++) { i = (i + dir + n) % n; if (data.chunks[i].type !== 'same') break; }
      }
      if (i < 0 || data.chunks[i].type === 'same') return;
      curChunk = i;
      paint();
      const b = M.code.querySelector(`.mchunk[data-i="${i}"]`);
      if (b) M.scroll.scrollTop = Math.max(0, b.offsetTop - 80);
    }

    function applyNonConflicting() {
      data.chunks.forEach((c, i) => {
        if (c.type === 'ours' && !res[i].left) res[i].left = 'applied';
        if (c.type === 'theirs' && !res[i].right) res[i].right = 'applied';
      });
      paint();
      const u = unresolvedCount();
      toast(u.conflicts ? `Applied. ${u.conflicts} conflict(s) still need a decision.` : 'Applied. No conflicts left in this file.', 'info');
    }

    function acceptAll(side) {
      data.chunks.forEach((c, i) => {
        if (c.type === 'same' || c.type === 'both') return;
        res[i].edited = null;
        if (side === 'left') { if (hasLeft(c)) res[i].left = 'applied'; if (hasRight(c)) res[i].right = 'ignored'; }
        else { if (hasRight(c)) res[i].right = 'applied'; if (hasLeft(c)) res[i].left = 'ignored'; }
      });
      paint();
    }

    function resetAll() {
      res = data.chunks.map((c) => ({ left: c.type === 'both' ? 'applied' : null, right: c.type === 'both' ? 'applied' : null, edited: null }));
      paint();
    }

    function resultText() {
      const all = [];
      data.chunks.forEach((_, i) => all.push(...resultLines(i)));
      const eol = data.crlf ? '\r\n' : '\n';
      return all.join(eol) + (all.length && data.eofNewline !== false ? eol : '');
    }

    async function apply() {
      const u = unresolvedCount();
      if (u.conflicts + u.changes) {
        const ok = await confirmDestructive({
          title: 'Some changes are not handled yet',
          message: `${u.conflicts} conflict(s) and ${u.changes} change(s) are not fully decided. The Result pane is saved exactly as shown (untouched chunks keep the base version). Mark the file resolved anyway?`,
          affects: [file], reversible: 'Until you continue the merge, "git checkout -m <file>" brings the conflict back.', okLabel: 'Save anyway',
        });
        if (!ok) return;
      }
      const f = file;
      const r = await run('Saving result…', () => api('resolveFile', { repo, file: f, text: resultText() }), { okMsg: `${f} marked as resolved.` });
      if (r === undefined) return;
      App.bus.emit('repo:changed');
      await refresh();
    }

    async function takeSide(side) {
      const ok = await confirmDestructive({
        title: `Use ${side} for the whole file?`,
        message: `${file} will be replaced with the ${side} version and marked resolved. Changes from the other side are dropped.`,
        affects: [file], reversible: 'Until you continue, "git checkout -m <file>" restores the conflict.', okLabel: `Use ${side}`,
      });
      if (!ok) return;
      const r = await run('Resolving…', () => api('checkoutSide', { repo, file, side }), { okMsg: `${file} resolved with ${side}.` });
      if (r === undefined) return;
      App.bus.emit('repo:changed');
      refresh();
    }

    async function abort() { await ctx.sequencer('abort'); }

    // F7 / Shift+F7 navigation while this tab is visible.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'F7' || !el.isConnected || el.offsetParent === null) return;
      e.preventDefault(); nav(e.shiftKey ? -1 : 1);
    });

    refresh();
    return { el, refresh, title: 'Merge', open: (f) => refresh(f) };
  }

  App.Merge = { create };
})(window.App);
