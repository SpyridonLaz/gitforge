'use strict';
(function (App) {
  const { h, api, toast } = App;
  const aliases = { vue: 'xml', svg: 'xml', mjs: 'javascript', cjs: 'javascript', tsx: 'typescript', jsx: 'javascript', h: 'cpp', cs: 'csharp', sh: 'bash', yml: 'yaml', md: 'markdown', kt: 'kotlin', m: 'objectivec' };
  // Saves waiting to run. Main knows whether it is empty, so quitting waits for them.
  const pending = new Set();
  const bridge = window.agm && window.agm.editor;
  let told = false;
  function track(save, dirty) {
    if (dirty) pending.add(save); else pending.delete(save);
    if (told !== pending.size > 0 && bridge) bridge.setDirty(told = pending.size > 0);
  }
  async function flush() {
    await Promise.all([...pending].map(save => save()));
    if (pending.size) throw Error('Unsaved editor changes could not be saved. Fix the error or reload the file from disk.');
  }
  if (bridge) bridge.onFlush(() => flush().then(() => bridge.quit(),
    err => toast('Not quitting: ' + err.message, 'err')));

  function create(repo, file, pin) {
    const input = h('textarea', { class: 'edit-input', spellcheck: 'false', wrap: 'off', 'aria-label': file });
    input.readOnly = true;
    const paint = h('pre', { class: 'edit-paint', 'aria-hidden': 'true' });
    const numbers = h('pre', { class: 'edit-lines', 'aria-hidden': 'true' });
    const surface = h('div', { class: 'edit-surface grow' }, numbers, paint, input);
    const status = h('span', { class: 'mu sm ell' });
    const language = h('select', { class: 'in', title: 'Syntax highlighting', 'aria-label': 'Syntax highlighting' });
    const ext = file.split('.').pop().toLowerCase();
    const grammar = hljs.getLanguage(aliases[ext] || ext);
    for (const id of hljs.listLanguages().sort()) {
      language.add(new Option(id, id, false, hljs.getLanguage(id) === grammar));
    }
    if (!grammar) language.value = 'plaintext';
    const reload = h('button', { class: 'btn xs hidden', text: 'Reload disk', on: { click: async () => {
      if (saving || !await App.confirmDestructive({ title: 'Discard unsaved edits?', message: 'Reload the version on disk.', affects: [file], reversible: false, okLabel: 'Reload' })) return;
      clearTimeout(timer);
      track(save, false);
      conflict = null;
      shown = null;
      version = null;
      input.readOnly = true;
      await refresh();
    } } });
    const blame = h('button', { class: 'btn xs', text: 'Blame', on: { click: async () => {
      if (annotation) { annotation.remove(); annotation = null; surface.classList.remove('hidden'); blame.textContent = 'Blame'; return; }
      await save();
      if (pending.has(save) || annotation) return;
      annotation = App.DiffView.openFileTab({ repo, file, annotate: true }).el;
      surface.classList.add('hidden');
      el.append(annotation);
      blame.textContent = 'Edit';
    } } });
    const el = h('div', { class: 'col grow' }, h('div', { class: 'toolbar' },
      h('span', { class: 'mono sm ell', title: file, text: file }), h('span', { class: 'spacer' }),
      status, reload, language, h('button', { class: 'btn xs', text: 'History', on: { click: () => App.bus.emit('log:file', file) } }), blame), surface);
    let version = null, saved = '', timer, saving, annotation, seq = 0, frame, late, conflict = null, shown = null;
    function scroll() {
      paint.scrollTop = numbers.scrollTop = input.scrollTop;
      paint.scrollLeft = input.scrollLeft;
    }
    // Big files: plain text while typing, colours once typing pauses.
    function color(quick) {
      const text = input.value;
      numbers.textContent = text.split('\n').map((_, i) => i + 1).join('\n');
      if (text.length > 200000 || language.value === 'plaintext' || (quick === true && text.length > 20000)) paint.textContent = text + '\n';
      else paint.innerHTML = hljs.highlight(text + '\n', { language: language.value, ignoreIllegals: true }).value;
      scroll();
    }
    function report(message, error = false) {
      status.textContent = status.title = message;
      status.classList.toggle('erx', error);
      reload.classList.toggle('hidden', !error);
    }
    async function refresh() {
      if (pending.has(save)) return;
      const request = ++seq;
      try {
        const data = await api('editor:read', { repo, file });
        if (request !== seq || data.version === version || pending.has(save)) return;
        version = data.version;
        input.value = saved = data.text;
        input.readOnly = false;
        report(saved.length > 200000 ? 'Autosave · plain text' : 'Autosave');
        color();
      } catch (err) {
        if (request !== seq || pending.has(save)) return;
        input.readOnly = true;
        version = null;
        report(err.message, true);
        if (!input.value) paint.textContent = err.message;
      }
    }
    function save() {
      clearTimeout(timer);
      if (saving || !pending.has(save)) return saving;
      if (input.value === saved) { track(save, false); report('Saved'); return; }
      // After a conflict, saving again can only fail: wait for Reload.
      if (conflict) { report(conflict, true); return; }
      report('Saving…');
      saving = (async () => {
        while (input.value !== saved) {
          const text = input.value;
          const result = await api('editor:save', { repo, file, version, text });
          version = result.version;
          saved = text;
        }
        track(save, false);
        shown = null;
        report('Saved');
        App.bus.emit('repo:changed');
      })().catch(err => {
        if (/changed on disk/i.test(err.message)) conflict = err.message;
        report(err.message, true);
        if (shown !== err.message) toast(file + ' — ' + err.message, 'err');
        shown = err.message;
      }).finally(() => { saving = null; });
      return saving;
    }
    input.oninput = () => {
      seq++;
      pin();
      track(save, true);
      report('Unsaved');
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => color(true));
      clearTimeout(late);
      if (input.value.length > 20000) late = setTimeout(color, 300);
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    };
    input.onscroll = scroll;
    input.onblur = save;
    language.onchange = color;
    input.onkeydown = e => {
      if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
      if (!input.readOnly && e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        document.execCommand('insertText', false, '    ');
      }
    };
    refresh();
    return { el, refresh, dirty: () => pending.has(save), save, title: App.baseName(file), icon: 'eye', tip: file };
  }
  App.Editor = { create, flush, dirty: () => pending.size > 0 };
})(window.App);
