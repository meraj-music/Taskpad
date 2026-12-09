/* Taskpad reminders popup: pick a date on a calendar and a time from a dropdown.
   window.TaskpadRemind.open({ title, when, onSave(ms), onClear(), onClose() }) */
(() => {
  'use strict';
  const EXT = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
  const STEP = 15; // minutes between dropdown options
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const at = (d, mins) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, mins);
  const fmtTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const app = document.querySelector('.app');

  function firstDay() {
    try {
      const l = new Intl.Locale(navigator.language);
      const wi = l.getWeekInfo ? l.getWeekInfo() : l.weekInfo;
      if (wi && wi.firstDay) return wi.firstDay % 7; // 1 = Monday ... 7 = Sunday
    } catch (e) { /* fall through */ }
    return 0;
  }

  /* Minutes-of-day options that are still in the future on a given day. */
  function slotsFor(day, extra) {
    const now = Date.now(), out = [];
    for (let m = 0; m < 1440; m += STEP) if (at(day, m).getTime() > now) out.push(m);
    if (extra != null && !out.includes(extra) && at(day, extra).getTime() > now) { out.push(extra); out.sort((a, b) => a - b); }
    return out;
  }
  const dayOpen = (day) => at(day, 1439).getTime() > Date.now() && slotsFor(day).length > 0;

  /* A sensible first choice: the next quarter-hour at least 15 min away, else 9:00 tomorrow. */
  function suggest() {
    const t = new Date(Date.now() + 15 * 60000);
    const mins = Math.ceil((t.getHours() * 60 + t.getMinutes()) / STEP) * STEP;
    const base = startOfDay(t);
    if (mins < 1440) return at(base, mins);
    return at(addDays(base, 1), 9 * 60);
  }

  let state = null, els = null;

  function build() {
    if (els) return;
    const backdrop = document.createElement('div');
    backdrop.className = 'note-backdrop'; backdrop.hidden = true;
    backdrop.innerHTML = `
      <div class="note-dialog rem-dialog" role="dialog" aria-modal="true" aria-labelledby="remTitle">
        <div class="note-head"><h2 id="remTitle"></h2>
          <button type="button" class="note-close" data-act="close" aria-label="Close"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg></button>
        </div>
        <div class="rem-body">
          <div class="cal-nav">
            <button type="button" class="cal-step" data-act="prev" aria-label="Previous month"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5"/></svg></button>
            <div class="cal-month" id="calMonth" aria-live="polite"></div>
            <button type="button" class="cal-step" data-act="next" aria-label="Next month"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg></button>
          </div>
          <div class="cal-grid" role="grid" aria-labelledby="calMonth" id="calGrid"></div>
          <label class="rem-time"><span>Time</span><select id="remTime"></select></label>
          <div class="rem-summary" id="remSummary" aria-live="polite"></div>
        </div>
        <div class="rem-actions">
          <button type="button" class="rem-clear" data-act="clear">Remove</button>
          <span class="rem-spacer"></span>
          <button type="button" class="rem-cancel" data-act="close">Cancel</button>
          <button type="button" class="rem-save" data-act="save">Set reminder</button>
        </div>
        <div class="note-foot" id="remFoot"></div>
      </div>`;
    document.body.appendChild(backdrop);
    els = {
      backdrop, dlg: backdrop.firstElementChild, title: backdrop.querySelector('#remTitle'), month: backdrop.querySelector('#calMonth'),
      grid: backdrop.querySelector('#calGrid'), time: backdrop.querySelector('#remTime'), sum: backdrop.querySelector('#remSummary'),
      clear: backdrop.querySelector('.rem-clear'), save: backdrop.querySelector('.rem-save'), foot: backdrop.querySelector('#remFoot'),
    };
    els.foot.textContent = EXT ? 'You get a notification even if the panel is closed.' : 'Reminders fire while this tab is open.';
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
    backdrop.addEventListener('click', onClick);
    backdrop.addEventListener('keydown', onKey);
    els.time.addEventListener('change', () => { state.min = +els.time.value; summary(); });
  }

  function render() {
    const { view, day, today } = state;
    const first = new Date(view.getFullYear(), view.getMonth(), 1);
    els.month.textContent = first.toLocaleDateString([], { month: 'long', year: 'numeric' });
    const fd = firstDay();
    const g = els.grid; g.textContent = '';
    const head = document.createElement('div'); head.className = 'cal-row'; head.setAttribute('role', 'row');
    for (let i = 0; i < 7; i++) {
      const d = addDays(new Date(2023, 0, 1), (fd + i) % 7); // 2023-01-01 is a Sunday
      const c = document.createElement('div'); c.className = 'cal-dow'; c.setAttribute('role', 'columnheader');
      c.textContent = d.toLocaleDateString([], { weekday: 'narrow' }); c.title = d.toLocaleDateString([], { weekday: 'long' });
      head.appendChild(c);
    }
    g.appendChild(head);
    const lead = (first.getDay() - fd + 7) % 7;
    const start = addDays(first, -lead);
    // keep one focusable cell: the chosen day if it is in view, else the first open day
    let focusKey = ymd(day);
    for (let r = 0; r < 6; r++) {
      const row = document.createElement('div'); row.className = 'cal-row'; row.setAttribute('role', 'row');
      for (let c = 0; c < 7; c++) {
        const d = addDays(start, r * 7 + c), key = ymd(d);
        const b = document.createElement('button'); b.type = 'button'; b.className = 'cal-day'; b.setAttribute('role', 'gridcell');
        b.dataset.day = key; b.textContent = d.getDate();
        b.setAttribute('aria-label', d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
        if (d.getMonth() !== view.getMonth()) b.classList.add('out');
        if (key === ymd(today)) b.classList.add('today');
        const open = dayOpen(d);
        if (!open) b.disabled = true;
        const sel = key === ymd(day);
        b.classList.toggle('sel', sel); b.setAttribute('aria-selected', String(sel));
        b.tabIndex = key === focusKey ? 0 : -1;
        row.appendChild(b);
      }
      g.appendChild(row);
    }
    if (!g.querySelector('[tabindex="0"]')) { const f = g.querySelector('.cal-day:not(:disabled):not(.out)'); if (f) f.tabIndex = 0; }
    // can't go back before the current month
    const prev = els.backdrop.querySelector('[data-act="prev"]');
    prev.disabled = first.getFullYear() * 12 + first.getMonth() <= today.getFullYear() * 12 + today.getMonth();
    fillTimes();
  }

  function fillTimes() {
    const slots = slotsFor(state.day, state.min);
    els.time.textContent = '';
    if (!slots.length) { state.min = null; summary(); return; }
    if (state.min == null || !slots.includes(state.min)) state.min = slots.find((m) => m >= (state.pref != null ? state.pref : 0)) ?? slots[0];
    for (const m of slots) {
      const o = document.createElement('option'); o.value = m; o.textContent = fmtTime(at(state.day, m)); els.time.appendChild(o);
    }
    els.time.value = String(state.min);
    summary();
  }

  function summary() {
    if (state.min == null) { els.sum.textContent = 'Pick a day to continue.'; els.save.disabled = true; return; }
    const d = at(state.day, state.min);
    const diff = Math.round((startOfDay(d) - startOfDay(new Date())) / 86400000);
    const dayTxt = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    els.sum.textContent = `${dayTxt} at ${fmtTime(d)}`;
    els.save.disabled = false;
  }

  function pickDay(key) {
    const [y, m, dd] = key.split('-').map(Number);
    const d = new Date(y, m - 1, dd);
    if (!dayOpen(d)) return;
    state.day = d; state.pref = state.min; // try to keep the same time on the new day
    if (d.getMonth() !== state.view.getMonth() || d.getFullYear() !== state.view.getFullYear()) state.view = new Date(y, m - 1, 1);
    render();
  }

  function shiftMonth(n) {
    const v = state.view; state.view = new Date(v.getFullYear(), v.getMonth() + n, 1); render();
  }

  function onClick(e) {
    const day = e.target.closest('.cal-day');
    if (day && !day.disabled) { pickDay(day.dataset.day); const b = els.grid.querySelector(`[data-day="${day.dataset.day}"]`); if (b) b.focus(); return; }
    const a = e.target.closest('[data-act]'); if (!a || a.disabled) return;
    const act = a.dataset.act;
    if (act === 'prev') shiftMonth(-1);
    else if (act === 'next') shiftMonth(1);
    else if (act === 'close') close();
    else if (act === 'clear') { const s = state; s.onClear && s.onClear(); close(); }
    else if (act === 'save') {
      if (state.min == null) return;
      const ms = at(state.day, state.min).getTime();
      if (ms <= Date.now()) { fillTimes(); return; } // went stale while open
      const s = state; s.onSave && s.onSave(ms); close();
    }
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') {
      const f = Array.from(els.dlg.querySelectorAll('button, select')).filter((n) => !n.disabled && n.tabIndex >= 0 && !n.closest('[hidden]'));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    const cell = e.target.closest && e.target.closest('.cal-day');
    if (!cell) return;
    const [y, m, dd] = cell.dataset.day.split('-').map(Number);
    let d = new Date(y, m - 1, dd);
    const k = e.key;
    if (k === 'ArrowLeft') d = addDays(d, -1);
    else if (k === 'ArrowRight') d = addDays(d, 1);
    else if (k === 'ArrowUp') d = addDays(d, -7);
    else if (k === 'ArrowDown') d = addDays(d, 7);
    else if (k === 'PageUp') d = new Date(y, m - 2, dd);
    else if (k === 'PageDown') d = new Date(y, m, dd);
    else if (k === 'Home') d = addDays(d, -((d.getDay() - firstDay() + 7) % 7));
    else if (k === 'End') d = addDays(d, 6 - ((d.getDay() - firstDay() + 7) % 7));
    else return;
    e.preventDefault();
    if (d < state.today) return;
    // move the view if needed, then focus the target cell (even if it is a disabled day, stay put)
    if (d.getMonth() !== state.view.getMonth() || d.getFullYear() !== state.view.getFullYear()) { state.view = new Date(d.getFullYear(), d.getMonth(), 1); }
    state.focusKey = ymd(d);
    const keep = state.day; render();
    const t = els.grid.querySelector(`[data-day="${state.focusKey}"]`);
    els.grid.querySelectorAll('.cal-day').forEach((b) => { b.tabIndex = -1; });
    if (t && !t.disabled) { t.tabIndex = 0; t.focus(); } else { const c = els.grid.querySelector(`[data-day="${ymd(keep)}"]`); if (c) { c.tabIndex = 0; c.focus(); } }
  }

  function open(opts) {
    build();
    if (state) return;
    const today = startOfDay(new Date());
    const existing = opts.when && opts.when > Date.now() ? new Date(opts.when) : null;
    const init = existing || suggest();
    state = { ...opts, today, day: startOfDay(init), view: new Date(init.getFullYear(), init.getMonth(), 1), min: init.getHours() * 60 + init.getMinutes(), pref: null };
    els.title.textContent = opts.title ? `Remind me: ${opts.title}` : 'Set a reminder';
    els.clear.hidden = !existing;
    els.save.textContent = existing ? 'Update' : 'Set reminder';
    render();
    els.backdrop.hidden = false;
    document.body.classList.add('modal-open');
    if (app) app.inert = true;
    const f = els.grid.querySelector('.cal-day.sel') || els.grid.querySelector('[tabindex="0"]');
    if (f) f.focus();
  }
  function close() {
    if (!state) return;
    const done = state.onClose; state = null;
    els.backdrop.hidden = true;
    document.body.classList.remove('modal-open');
    if (app) app.inert = false;
    if (done) done();
  }

  window.TaskpadRemind = { open, close, isOpen: () => !!state };
})();
