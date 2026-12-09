/* Taskpad — a tiny, account-free focus timer. Everything lives in your browser. */
(() => {
  'use strict';

  /* ───────── Helpers ───────── */
  const $ = (s) => document.querySelector(s);
  const root = document.documentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const yesterdayKey = () => { const d = new Date(); d.setDate(d.getDate() - 1); return dayKey(d); };

  const STORE = 'focus.v1';
  const MIN = 5, MAX = 60, STEP = 5;
  const R = 88, C = 2 * Math.PI * R;
  const RARE_SESSION = 0.18, RARE_TASK = 0.12;

  const SESSION_MSGS = ['Deep work, banked.', 'Focus block done.', 'That’s how it’s done.', 'One more brick in the wall.', 'Strong session.', 'Nicely held.'];
  const TASK_MSGS = ['Done.', 'Crossed off.', 'Nice one.', 'Boom.', 'Clean.', 'One less thing.', 'Progress!', 'Smooth.'];
  const BREAK_TIPS = ['Stand up and stretch.', 'Drink some water.', 'Look at something far away.', 'Breathe slowly.', 'Rest your eyes.', 'Roll your shoulders.'];
  const COLORS = ['#2b2bff', '#c8ff3d', '#ff2d87', '#00d1ff', '#ffe14d', '#ffffff'];
  const GOLD = ['#ffe14d', '#fff3a0', '#ffc400', '#ff2d87', '#ffffff'];

  /* ───────── State & storage ───────── */
  function load() {
    const base = {
      tasks: [], selectedId: null, mode: 'pomodoro', minutes: 25, dark: null, sound: true,
      stats: { day: dayKey(), sessions: 0, minutes: 0, done: 0 }, streak: { count: 0, last: '' }, timer: null,
    };
    try {
      const r = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (r && typeof r === 'object') {
        const s = { ...base, ...r, stats: { ...base.stats, ...(r.stats || {}) }, streak: { ...base.streak, ...(r.streak || {}) } };
        s.tasks = (Array.isArray(r.tasks) ? r.tasks : [])
          .filter((t) => t && typeof t.text === 'string')
          .map((t) => ({ id: String(t.id || uid()), text: t.text.slice(0, 120), done: !!t.done, pomos: Math.max(0, +t.pomos || 0), notes: typeof t.notes === 'string' ? t.notes.slice(0, 200000) : '', remind: +t.remind > 0 ? Math.floor(+t.remind) : 0 }));
        if (!(s.minutes >= MIN && s.minutes <= MAX)) s.minutes = 25;
        s.minutes = Math.round(s.minutes);
        if (s.mode !== 'shuffle') s.mode = 'pomodoro';
        s.sound = s.sound !== false;
        return s;
      }
    } catch (e) { /* ignore corrupt storage */ }
    return base;
  }
  const S = load();
  let lastSaveWarn = 0;
  const save = () => {
    syncReminders();
    try { localStorage.setItem(STORE, JSON.stringify(S)); }
    catch (e) {
      if (Date.now() - lastSaveWarn > 60000) { lastSaveWarn = Date.now(); setTimeout(() => toast('Couldn’t save: browser storage is full or blocked.', { ms: 5000 }), 0); }
    }
  };
  const taskById = (id) => S.tasks.find((t) => t.id === id) || null;
  const openTasks = () => S.tasks.filter((t) => !t.done);

  function rollover() {
    if (S.stats.day !== dayKey()) S.stats = { day: dayKey(), sessions: 0, minutes: 0, done: 0 };
  }
  function markActive() {
    const today = dayKey();
    if (S.streak.last === today) return;
    S.streak.count = S.streak.last === yesterdayKey() ? S.streak.count + 1 : 1;
    S.streak.last = today;
  }
  function ensureSelection() {
    const cur = taskById(S.selectedId);
    if (!cur || cur.done) { const f = openTasks()[0]; S.selectedId = f ? f.id : null; }
  }

  /* ───────── Audio (synthesised — no files) ───────── */
  let AC = null, master = null;
  function audio() {
    if (!S.sound) return null;
    if (!AC) {
      try {
        AC = new (window.AudioContext || window.webkitAudioContext)();
        master = AC.createGain(); master.gain.value = 0.9;
        const comp = AC.createDynamicsCompressor();
        master.connect(comp); comp.connect(AC.destination);
      } catch (e) { return null; }
    }
    if (AC.state === 'suspended') AC.resume();
    return AC;
  }
  const mtof = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const PENT = [0, 2, 4, 7, 9];
  const penta = (root, deg) => root + 12 * Math.floor(deg / 5) + PENT[((deg % 5) + 5) % 5];
  function note(midi, at = 0, dur = 0.3, o = {}) {
    const a = audio(); if (!a) return;
    const { type = 'sine', vol = 0.12, attack = 0.008, bend = 0 } = o;
    const t0 = a.currentTime + at, f = mtof(midi);
    const osc = a.createOscillator(), g = a.createGain();
    osc.type = type; osc.frequency.setValueAtTime(f, t0);
    if (bend) osc.frequency.exponentialRampToValueAtTime(f * bend, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }
  let lastTick = 0;
  const sfx = {
    add() { note(76, 0, 0.12, { type: 'triangle', vol: 0.09 }); note(83, 0.05, 0.18, { type: 'triangle', vol: 0.07 }); },
    tick() { const n = performance.now(); if (n - lastTick < 40) return; lastTick = n; note(88, 0, 0.04, { vol: 0.035 }); },
    start() { note(67, 0, 0.18, { vol: 0.1 }); note(74, 0.09, 0.3, { vol: 0.1 }); note(79, 0.18, 0.5, { vol: 0.07 }); },
    pause() { note(70, 0, 0.14, { type: 'triangle', vol: 0.08 }); },
    resume() { note(74, 0, 0.14, { type: 'triangle', vol: 0.08 }); },
    del() { note(64, 0, 0.14, { type: 'triangle', vol: 0.08, bend: 0.8 }); },
    undo() { note(72, 0, 0.1, { type: 'triangle', vol: 0.07 }); note(79, 0.06, 0.14, { type: 'triangle', vol: 0.07 }); },
    done(combo = 0, rare = false) {
      const roots = [60, 62, 65, 67]; const r = pick(roots) + 12;
      const d = Math.min(combo, 7);
      for (let i = 0; i < 3; i++) {
        const m = penta(r, d + i);
        note(m, i * 0.075, 0.45, { type: 'triangle', vol: 0.11 });
        note(m + 12, i * 0.075, 0.5, { vol: 0.035 });
      }
      if (rare) sfx.rare(0.28);
    },
    session() {
      const prog = pick([[72, 76, 79, 84], [69, 73, 76, 81], [74, 78, 81, 86]]);
      prog.forEach((m, i) => {
        note(m, i * 0.11, 1.3, { vol: 0.1 });
        note(m + 12, i * 0.11, 1.0, { vol: 0.03 });
      });
      note(prog[0] - 12, 0, 1.6, { type: 'triangle', vol: 0.08 });
    },
    rare(delay = 0) {
      for (let i = 0; i < 9; i++) note(penta(84, i), delay + i * 0.055, 0.5, { vol: 0.055 });
      note(96, delay + 0.55, 1.4, { vol: 0.07 }); note(91, delay + 0.55, 1.4, { vol: 0.05 });
    },
    finale() {
      [60, 64, 67, 72, 76, 79, 84].forEach((m, i) => note(m, i * 0.09, 1.2, { vol: 0.09 }));
      note(96, 0.7, 1.8, { vol: 0.05 });
    },
    breakEnd() { note(79, 0, 0.4, { vol: 0.09 }); note(72, 0.2, 0.6, { vol: 0.09 }); },
    remind() { [79, 84, 79, 84].forEach((m, i) => note(m, i * 0.16, 0.35, { type: 'triangle', vol: 0.1 })); note(91, 0.64, 0.9, { vol: 0.05 }); },
    shuffle() { for (let i = 0; i < 5; i++) note(penta(72, i * 2 % 7), i * 0.06, 0.08, { type: 'triangle', vol: 0.05 }); },
  };
  // Browsers only allow audio after a gesture; unlock on the first one.
  ['pointerdown', 'keydown'].forEach((ev) => addEventListener(ev, () => { if (S.sound) audio(); }, { once: true, capture: true }));

  /* ───────── Confetti ───────── */
  const cv = $('#fx'), cx = cv.getContext('2d');
  let parts = [], raf = 0;
  function sizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', sizeCanvas); sizeCanvas();
  function burst(x, y, { count = 60, gold = false, power = 1 } = {}) {
    if (reduceMotion.matches) return;
    const cols = gold ? GOLD : COLORS;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, s = (2.5 + Math.random() * 7) * power;
      parts.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 4 * power,
        r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
        w: 5 + Math.random() * 6, h: 3 + Math.random() * 4, c: cols[i % cols.length],
        round: Math.random() < 0.3, life: 0, ttl: 70 + Math.random() * 50,
      });
    }
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function frame() {
    cx.clearRect(0, 0, innerWidth, innerHeight);
    parts = parts.filter((p) => p.life < p.ttl);
    for (const p of parts) {
      p.vy += 0.22; p.vx *= 0.985; p.vy *= 0.985;
      p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life++;
      const fade = 1 - Math.max(0, (p.life - p.ttl * 0.6) / (p.ttl * 0.4));
      cx.globalAlpha = Math.max(0, fade);
      cx.fillStyle = p.c;
      cx.save(); cx.translate(p.x, p.y); cx.rotate(p.r);
      if (p.round) { cx.beginPath(); cx.arc(0, 0, p.h, 0, 6.283); cx.fill(); }
      else cx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      cx.restore();
    }
    cx.globalAlpha = 1;
    raf = parts.length ? requestAnimationFrame(frame) : 0;
    if (!raf) cx.clearRect(0, 0, innerWidth, innerHeight);
  }
  const centerOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

  /* ───────── Toast ───────── */
  const toastEl = $('#toast');
  let toastTimer = 0;
  function toast(text, { label, action, ms = 3400, gold = false } = {}) {
    clearTimeout(toastTimer);
    toastEl.textContent = '';
    toastEl.classList.toggle('gold', gold);
    const span = document.createElement('span'); span.textContent = text; toastEl.appendChild(span);
    if (label && action) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.addEventListener('click', () => { action(); hideToast(); });
      toastEl.appendChild(b); ms = Math.max(ms, 5500);
    }
    toastEl.classList.add('show');
    toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() { toastEl.classList.remove('show'); }

  /* ───────── Timer state ───────── */
  const T = { phase: 'idle', running: false, total: 0, end: 0, left: 0, cycle: 0, taskId: null, tip: '', long: false, bag: [] };
  let loop = 0;
  const startLoop = () => { clearInterval(loop); loop = setInterval(tick, 200); };
  const stopLoop = () => { clearInterval(loop); loop = 0; };

  function pickShuffle(prevId) {
    T.bag = T.bag.filter((id) => { const t = taskById(id); return t && !t.done; });
    if (!T.bag.length) {
      const ids = openTasks().map((t) => t.id);
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
      if (ids.length > 1 && ids[0] === prevId) ids.push(ids.shift());
      T.bag = ids;
    }
    return T.bag.shift() || null;
  }

  /* Keep the running timer across closes/reloads, and (in the Chrome extension)
     tell the background script when to fire a notification. */
  const EXT = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
  function notifyBackground() {
    if (!EXT) return;
    try {
      const msg = T.running && T.phase !== 'idle' ? { type: 'schedule', when: T.end, phase: T.phase } : { type: 'clear' };
      const p = chrome.runtime.sendMessage(msg);
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* extension context gone */ }
  }
  function persistTimer() {
    S.timer = { phase: T.phase, running: T.running, total: T.total, end: T.end, left: T.left, cycle: T.cycle, long: T.long, tip: T.tip, taskId: T.taskId };
    save(); notifyBackground();
  }
  function restoreTimer() {
    const r = S.timer; if (!r || typeof r !== 'object') return;
    T.cycle = Math.max(0, +r.cycle || 0);
    if (r.phase !== 'focus' && r.phase !== 'break') return;
    T.phase = r.phase; T.total = +r.total || 0; T.long = !!r.long; T.tip = r.tip || ''; T.taskId = r.taskId || null;
    if (!r.running) { T.left = +r.left || 0; T.running = false; return; }
    const left = (+r.end || 0) - Date.now();
    if (left > 0) { T.left = left; T.end = +r.end; T.running = true; startLoop(); return; }
    // It ran out while the page was closed: give credit once, then wait for the user.
    if (r.phase === 'focus') {
      const mins = Math.round(T.total / 60000);
      rollover(); S.stats.sessions++; S.stats.minutes += mins; markActive();
      const t = taskById(T.taskId); if (t) t.pomos++;
      if (S.mode === 'pomodoro') T.cycle++;
      setTimeout(() => toast(`Session finished while you were away. ${mins} min banked.`, { ms: 5000 }), 400);
    } else {
      setTimeout(() => toast('Your break ended. Ready when you are.', { ms: 4000 }), 400);
    }
    T.phase = 'idle'; T.running = false; T.left = 0; T.taskId = null; T.long = false;
    persistTimer();
  }

  function morph() {
    dial.classList.add('morph');
    clearTimeout(morph.t); morph.t = setTimeout(() => dial.classList.remove('morph'), 800);
  }
  function beginPhase(phase, ms) {
    T.phase = phase; T.total = ms; T.left = ms; T.end = Date.now() + ms; T.running = true;
    startLoop(); persistTimer(); morph(); renderAll();
  }
  function endToIdle() {
    stopLoop(); T.phase = 'idle'; T.running = false; T.left = 0; T.taskId = null; T.long = false;
    persistTimer(); morph(); renderAll();
  }
  function tick() {
    if (!T.running) return;
    T.left = Math.max(0, T.end - Date.now());
    renderTime();
    if (T.left <= 0) { T.phase === 'focus' ? focusDone() : breakDone(); }
  }

  function startFocus() {
    if (S.mode === 'shuffle') {
      T.bag = [];
      T.taskId = pickShuffle(null);
      if (T.taskId) reveal(T.taskId);
    } else {
      ensureSelection();
      T.taskId = S.selectedId;
    }
    sfx.start();
    beginPhase('focus', S.minutes * 60000);
  }
  function pause() { T.left = Math.max(0, T.end - Date.now()); T.running = false; stopLoop(); persistTimer(); sfx.pause(); renderAll(); }
  function resume() { T.end = Date.now() + T.left; T.running = true; startLoop(); persistTimer(); sfx.resume(); renderAll(); }
  function nextShuffle() {
    const next = pickShuffle(T.taskId);
    if (!next) return;
    T.taskId = next; reveal(next); sfx.shuffle();
    beginPhase('focus', S.minutes * 60000);
  }

  function focusDone() {
    const mins = Math.round(T.total / 60000);
    rollover(); S.stats.sessions++; S.stats.minutes += mins; markActive();
    const t = taskById(T.taskId); if (t) t.pomos++;
    save();
    const rare = Math.random() < RARE_SESSION;

    if (S.mode === 'shuffle') {
      const next = pickShuffle(T.taskId);
      const nextTask = next && taskById(next);
      rewardSession(mins, rare, nextTask ? `Up next: ${nextTask.text}` : '');
      if (nextTask) { T.taskId = next; reveal(next); beginPhase('focus', S.minutes * 60000); }
      else endToIdle();
      return;
    }
    T.cycle++;
    T.long = T.cycle % 4 === 0;
    T.tip = pick(BREAK_TIPS);
    rewardSession(mins, rare, '');
    beginPhase('break', (T.long ? 15 : clamp(Math.round(S.minutes / 5), 3, 10)) * 60000);
  }
  function breakDone() {
    sfx.breakEnd();
    toast('Break’s over. Ready when you are.');
    document.title = 'Break over · Taskpad';
    endToIdle();
  }

  /* ───────── Rewards ───────── */
  function rewardSession(mins, rare, extra) {
    const c = centerOf($('#dialWrap'));
    burst(c.x, c.y, { count: rare ? 160 : 90, gold: rare, power: rare ? 1.3 : 1 });
    if (rare) setTimeout(() => burst(c.x, c.y - 40, { count: 70, gold: true, power: 0.9 }), 260);
    sfx.session(); if (rare) setTimeout(() => sfx.rare(), 500);
    const wrap = $('#dialWrap');
    wrap.classList.remove('celebrate'); void wrap.offsetWidth; wrap.classList.add('celebrate');
    const rp = document.createElement('div'); rp.className = 'ripple'; wrap.appendChild(rp); setTimeout(() => rp.remove(), 1200);
    if (navigator.vibrate) navigator.vibrate(rare ? [40, 40, 80] : 40);
    const head = rare ? `Golden session — ${mins} min locked in` : `${pick(SESSION_MSGS)} ${mins} min.`;
    toast(extra ? `${head} ${extra}` : head, { gold: rare, ms: 4500 });
    document.title = '✓ Session done · Taskpad';
  }

  let lastDone = 0, combo = 0;
  function rewardTask(origin) {
    const now = Date.now();
    combo = now - lastDone < 120000 ? combo + 1 : 0; lastDone = now;
    const rare = Math.random() < RARE_TASK;
    burst(origin.x, origin.y, { count: rare ? 100 : 28, gold: rare, power: rare ? 1 : 0.65 });
    sfx.done(combo, rare);
    if (navigator.vibrate) navigator.vibrate(25);
    toast(rare ? 'Golden! Crushed it.' : pick(TASK_MSGS) + (combo >= 2 ? ` ×${combo + 1} streak` : ''), { gold: rare, ms: 2200 });
    if (S.tasks.length > 0 && openTasks().length === 0) {
      setTimeout(() => {
        const c = { x: innerWidth / 2, y: innerHeight * 0.35 };
        burst(c.x, c.y, { count: 140, power: 1.3 });
        setTimeout(() => burst(innerWidth * 0.25, innerHeight * 0.45, { count: 70, gold: true }), 200);
        setTimeout(() => burst(innerWidth * 0.75, innerHeight * 0.45, { count: 70, gold: true }), 350);
        sfx.finale();
        toast('All clear. Beautiful work.', { gold: true, ms: 4500 });
      }, 380);
    }
  }

  /* ───────── Tasks ───────── */
  const listEl = $('#list'), input = $('#taskInput');
  let lastAdded = null, justDone = null;

  function addTasks(lines) {
    let added = 0;
    for (const raw of lines) {
      const text = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim().slice(0, 120);
      if (!text) continue;
      const t = { id: uid(), text, done: false, pomos: 0, notes: '' };
      S.tasks.push(t); lastAdded = t.id; added++;
    }
    if (!added) return false;
    ensureSelection(); save(); renderAll(); sfx.add();
    const el = listEl.querySelector(`[data-id="${lastAdded}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
    return true;
  }
  function toggleDone(id, origin) {
    const t = taskById(id); if (!t) return;
    t.done = !t.done;
    rollover();
    if (t.done) {
      S.stats.done++; markActive(); justDone = id;
      ensureSelection(); save(); renderAll();
      rewardTask(origin);
    } else {
      S.stats.done = Math.max(0, S.stats.done - 1);
      ensureSelection(); save(); renderAll(); sfx.undo();
    }
  }
  function removeTask(id) {
    const i = S.tasks.findIndex((t) => t.id === id); if (i < 0) return;
    const [t] = S.tasks.splice(i, 1);
    ensureSelection(); save(); renderAll(); sfx.del();
    toast('Task removed', { label: 'Undo', action: () => { S.tasks.splice(Math.min(i, S.tasks.length), 0, t); ensureSelection(); save(); renderAll(); sfx.undo(); } });
  }
  function clearDone() {
    const gone = S.tasks.filter((t) => t.done); if (!gone.length) return;
    const before = S.tasks.slice();
    S.tasks = S.tasks.filter((t) => !t.done);
    ensureSelection(); save(); renderAll(); sfx.del();
    toast(`Cleared ${gone.length} done`, { label: 'Undo', action: () => { S.tasks = before; ensureSelection(); save(); renderAll(); sfx.undo(); } });
  }

  const CHECK_SVG = '<span class="box"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg></span>';
  const NOTE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 3.5H6.5A1.5 1.5 0 0 0 5 5v14a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7"/><path d="M8.5 9h4M8.5 12.5h3M8.5 16h6"/><path d="M19.6 3.4l1.3 1.3-7.2 7.2-2.1.8.8-2.1z"/></svg>';
  const BELL_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z"/><path d="M10 21.2a2.2 2.2 0 0 0 4 0"/></svg>';
  const GRIP_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="5.5" cy="3.5" r="1.3"/><circle cx="10.5" cy="3.5" r="1.3"/><circle cx="5.5" cy="8" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="5.5" cy="12.5" r="1.3"/><circle cx="10.5" cy="12.5" r="1.3"/></svg>';
  const DEL_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  function whenText(ms) {
    const d = new Date(ms), now = new Date();
    const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (days === 0) return `Today ${time}`;
    if (days === 1) return `Tomorrow ${time}`;
    return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
  }
  function setRemindLabel(b, t) {
    b.classList.toggle('has-remind', !!t.remind);
    b.title = t.remind ? `Reminder: ${whenText(t.remind)}` : 'Set a reminder';
    b.setAttribute('aria-label', (t.remind ? `Reminder ${whenText(t.remind)}, change: ` : 'Set a reminder: ') + t.text);
  }
  function rowEl(t) {
    const li = document.createElement('li');
    li.className = 'task'; li.dataset.id = t.id;
    if (t.done) li.classList.add('done');
    if (S.mode === 'pomodoro' && t.id === S.selectedId && !t.done) li.classList.add('selected');
    if (T.phase === 'focus' && t.id === T.taskId && !t.done) li.classList.add('active');
    if (t.id === lastAdded) { li.classList.add('enter'); lastAdded = null; }
    if (t.id === justDone) { li.classList.add('just-done'); justDone = null; }

    const chk = document.createElement('button');
    chk.type = 'button'; chk.className = 'check'; chk.setAttribute('role', 'checkbox');
    chk.setAttribute('aria-checked', String(t.done)); chk.setAttribute('aria-label', `Mark done: ${t.text}`);
    chk.innerHTML = CHECK_SVG;

    const main = document.createElement('button');
    main.type = 'button'; main.className = 'task-main';
    if (S.mode === 'pomodoro' && !t.done) main.setAttribute('aria-pressed', String(t.id === S.selectedId));
    const txt = document.createElement('span'); txt.className = 't-text'; txt.textContent = t.text; main.appendChild(txt);
    if (t.pomos > 0) {
      const p = document.createElement('span'); p.className = 'pomos'; p.title = `${t.pomos} focus session${t.pomos > 1 ? 's' : ''}`;
      if (t.pomos <= 5) for (let i = 0; i < t.pomos; i++) p.appendChild(document.createElement('i'));
      else { p.appendChild(document.createElement('i')); p.append(`×${t.pomos}`); }
      main.appendChild(p);
    }

    if (t.remind && !t.done) {
      const w = document.createElement('span'); w.className = 'when'; w.textContent = whenText(t.remind); main.appendChild(w);
    }

    const del = document.createElement('button');
    del.type = 'button'; del.className = 'del'; del.setAttribute('aria-label', `Delete: ${t.text}`); del.innerHTML = DEL_SVG;

    const nb = document.createElement('button');
    nb.type = 'button'; nb.className = 'note-btn' + (t.notes ? ' has-note' : '');
    nb.setAttribute('aria-label', (t.notes ? 'Open notes: ' : 'Add notes: ') + t.text); nb.title = t.notes ? 'Notes' : 'Add notes';
    nb.innerHTML = NOTE_SVG;

    const rb = document.createElement('button');
    rb.type = 'button'; rb.className = 'remind-btn' + (t.remind ? ' has-remind' : '');
    rb.innerHTML = BELL_SVG;
    setRemindLabel(rb, t);

    if (!t.done) {
      const g = document.createElement('button');
      g.type = 'button'; g.className = 'grip'; g.innerHTML = GRIP_SVG;
      g.setAttribute('aria-label', `Reorder: ${t.text}. Drag, or press Up and Down arrows.`); g.title = 'Drag to reorder';
      li.append(g);
    }
    li.append(chk, main, nb, rb, del);
    return li;
  }
  function renderList() {
    const st = listEl.scrollTop;
    listEl.textContent = '';
    listEl.classList.toggle('shuffle', S.mode === 'shuffle');
    const open = S.tasks.filter((t) => !t.done), done = S.tasks.filter((t) => t.done);
    for (const t of [...open, ...done]) listEl.appendChild(rowEl(t));
    listEl.scrollTop = st;
    const total = S.tasks.length;
    $('#listHead').hidden = total === 0;
    $('#progressText').textContent = `${done.length} of ${total} done`;
    $('#progressBar').style.width = total ? `${(done.length / total) * 100}%` : '0';
    $('#clearDone').hidden = done.length === 0;
  }

  /* ───────── Rendering ───────── */
  const dial = $('#dial'), arc = $('#arc'), knob = $('#knob');
  arc.style.strokeDasharray = C.toFixed(2);
  (function ticks() {
    const g = $('#ticks'); const ns = 'http://www.w3.org/2000/svg';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, l = document.createElementNS(ns, 'line');
      l.setAttribute('class', 'tick');
      l.setAttribute('x1', (100 + 70 * Math.sin(a)).toFixed(2)); l.setAttribute('y1', (100 - 70 * Math.cos(a)).toFixed(2));
      l.setAttribute('x2', (100 + 75 * Math.sin(a)).toFixed(2)); l.setAttribute('y2', (100 - 75 * Math.cos(a)).toFixed(2));
      g.appendChild(l);
    }
  })();

  const fmt = (ms) => { const s = Math.ceil(ms / 1000); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };

  function renderTime() {
    const idle = T.phase === 'idle';
    const frac = idle ? S.minutes / 60 : T.total ? T.left / T.total : 0;
    arc.style.strokeDashoffset = (C * (1 - frac)).toFixed(2);
    const a = frac * Math.PI * 2;
    knob.setAttribute('cx', (100 + R * Math.sin(a)).toFixed(2));
    knob.setAttribute('cy', (100 - R * Math.cos(a)).toFixed(2));
    const label = idle ? fmt(S.minutes * 60000) : fmt(T.left);
    $('#time').textContent = label;
    if (!idle && T.running) document.title = `${label} · ${T.phase === 'focus' ? 'Focus' : 'Break'}`;
  }

  function renderUI() {
    const idle = T.phase === 'idle';
    root.dataset.phase = T.phase;
    dial.classList.toggle('idle', idle);
    dial.classList.toggle('running', !idle);
    if (idle) {
      dial.setAttribute('role', 'slider'); dial.tabIndex = 0;
      dial.setAttribute('aria-valuenow', S.minutes); dial.setAttribute('aria-valuetext', `${S.minutes} minutes`);
    } else {
      dial.setAttribute('role', 'img'); dial.tabIndex = -1;
      dial.setAttribute('aria-label', `${T.phase === 'focus' ? 'Focus' : 'Break'} timer`);
      dial.removeAttribute('aria-valuenow'); dial.removeAttribute('aria-valuetext');
    }
    if (idle) dial.setAttribute('aria-label', 'Session length in minutes');

    $('#phaseLabel').textContent = idle ? 'Set time' : T.phase === 'focus' ? (T.running ? 'Focus' : 'Paused') : (T.long ? 'Long break' : 'Break');

    // mode + presets
    document.querySelectorAll('#modeSeg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === S.mode)));
    document.querySelectorAll('#chips button').forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.min === S.minutes)));
    $('#chips').inert = !idle; $('#modeSeg').inert = !idle;

    // dots
    const cyc = $('#cycle'); cyc.hidden = S.mode !== 'pomodoro';
    const filled = T.phase === 'break' && T.long ? 4 : T.cycle % 4;
    [...cyc.children].forEach((d, i) => d.classList.toggle('on', i < filled));

    // buttons
    const p = $('#primaryBtn'), stop = $('#stopBtn'), next = $('#nextBtn');
    if (idle) p.textContent = 'Start';
    else if (T.phase === 'break') p.textContent = 'Skip break';
    else p.textContent = T.running ? 'Pause' : 'Resume';
    stop.hidden = T.phase !== 'focus';
    stop.textContent = 'Stop';
    next.hidden = !(T.phase === 'focus' && S.mode === 'shuffle' && openTasks().length > 1);

    // "now" line
    const now = $('#now'); now.classList.remove('spin');
    const cur = taskById(T.taskId), sel = taskById(S.selectedId), open = openTasks().length;
    let text = '', muted = false;
    if (T.phase === 'focus') text = cur ? cur.text : 'Free focus';
    else if (T.phase === 'break') { text = T.tip; muted = true; }
    else if (S.mode === 'shuffle') { text = open ? `Random pick from ${open} task${open > 1 ? 's' : ''}` : 'Add tasks to shuffle — or just start'; muted = true; }
    else if (sel) text = sel.text;
    else { text = 'Add a task — or just press start'; muted = true; }
    now.textContent = text; now.classList.toggle('muted', muted);
    now.title = text;

    // stats + streak
    rollover();
    const st = S.stats, bits = [];
    if (st.sessions) bits.push(`${st.sessions} session${st.sessions > 1 ? 's' : ''}`);
    if (st.minutes) bits.push(`${st.minutes} min`);
    if (st.done) bits.push(`${st.done} done`);
    $('#stats').textContent = bits.length ? `Today · ${bits.join(' · ')}` : 'Nothing yet today. Start small.';
    const sk = $('#streak'), live = S.streak.last === dayKey() || S.streak.last === yesterdayKey();
    sk.hidden = !(live && S.streak.count >= 2);
    sk.textContent = `${S.streak.count}-day streak`;

    // toggles
    const sb = $('#soundBtn'); sb.setAttribute('aria-pressed', String(S.sound)); sb.setAttribute('aria-label', S.sound ? 'Sound on' : 'Sound off');
    applyTheme();
  }

  function renderAll() { renderUI(); renderTime(); renderList(); }

  // Slot-machine reveal for shuffle picks (anticipation → variable reward).
  let revealTimer = 0;
  function reveal(finalId) {
    clearInterval(revealTimer);
    const names = S.tasks.filter((t) => !t.done).map((t) => t.text);
    const now = $('#now');
    if (reduceMotion.matches || names.length < 2) return;
    const end = Date.now() + 650; now.classList.add('spin'); now.classList.remove('muted');
    revealTimer = setInterval(() => {
      if (Date.now() >= end) {
        clearInterval(revealTimer); now.classList.remove('spin');
        const t = taskById(finalId); now.textContent = t ? t.text : ''; return;
      }
      now.textContent = pick(names);
    }, 75);
  }

  /* ───────── Theme ───────── */
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const dark = S.dark === null ? darkMQ.matches : S.dark;
    root.dataset.theme = dark ? 'dark' : 'light';
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = dark ? '#07080c' : '#eceff4';
    const b = $('#themeBtn'); b.setAttribute('aria-pressed', String(dark)); b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  }
  darkMQ.addEventListener?.('change', () => { if (S.dark === null) applyTheme(); });

  /* ───────── Dial interaction ───────── */
  let dragging = false, lastMin = S.minutes;
  function setMinutes(m, quiet) {
    m = clamp(Math.round(m / STEP) * STEP, MIN, MAX);
    if (m === S.minutes) return;
    S.minutes = m; save(); renderUI(); renderTime();
    if (!quiet) sfx.tick();
  }
  function minutesFromEvent(e, guard = true) {
    const r = dial.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < r.width * 0.28) return null;
    let deg = Math.atan2(dx, -dy) * 180 / Math.PI; if (deg < 0) deg += 360;
    let m = Math.round(deg / 6 / STEP) * STEP;
    if (m === 0) m = lastMin > 30 ? 60 : MIN;
    // prevent wrapping straight from 60 to 5 (or back) in one move
    if (guard) { if (lastMin >= 50 && m <= 10) m = 60; else if (lastMin <= 10 && m >= 50) m = MIN; }
    return clamp(m, MIN, MAX);
  }
  dial.addEventListener('pointerdown', (e) => {
    if (T.phase !== 'idle') return;
    const m = minutesFromEvent(e, false); if (m == null) return;
    dragging = true; dial.classList.add('dragging');
    try { dial.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
    setMinutes(m); lastMin = m; e.preventDefault();
  });
  dial.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const m = minutesFromEvent(e); if (m == null) return;
    setMinutes(m); lastMin = m;
  });
  const endDrag = () => { dragging = false; dial.classList.remove('dragging'); };
  dial.addEventListener('pointerup', endDrag);
  dial.addEventListener('pointercancel', endDrag);
  dial.addEventListener('keydown', (e) => {
    if (T.phase !== 'idle') return;
    const map = { ArrowUp: STEP, ArrowRight: STEP, ArrowDown: -STEP, ArrowLeft: -STEP, PageUp: 10, PageDown: -10 };
    if (e.key in map) { e.preventDefault(); setMinutes(S.minutes + map[e.key]); lastMin = S.minutes; }
    else if (e.key === 'Home') { e.preventDefault(); setMinutes(MIN); }
    else if (e.key === 'End') { e.preventDefault(); setMinutes(MAX); }
  });

  /* ───────── Events ───────── */
  const blurIfMouse = (e) => { if (e.detail > 0 && e.currentTarget.blur) e.currentTarget.blur(); };

  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-min]'); if (!b) return;
    setMinutes(+b.dataset.min); lastMin = S.minutes; blurIfMouse({ detail: e.detail, currentTarget: b });
  });
  $('#modeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]'); if (!b || b.dataset.mode === S.mode) return;
    S.mode = b.dataset.mode; save(); renderAll(); sfx.tick(); blurIfMouse({ detail: e.detail, currentTarget: b });
  });
  $('#primaryBtn').addEventListener('click', () => {
    audio();
    if (T.phase === 'idle') startFocus();
    else if (T.phase === 'focus') (T.running ? pause() : resume());
    else if (T.phase === 'break') { document.title = 'Taskpad'; stopLoop(); startFocus(); }
  });
  $('#stopBtn').addEventListener('click', (e) => { sfx.pause(); document.title = 'Taskpad'; endToIdle(); blurIfMouse(e); });
  $('#nextBtn').addEventListener('click', nextShuffle);
  $('#clearDone').addEventListener('click', clearDone);

  $('#soundBtn').addEventListener('click', (e) => {
    S.sound = !S.sound; save(); renderUI();
    if (S.sound) { sfx.add(); } blurIfMouse(e);
  });
  $('#themeBtn').addEventListener('click', (e) => {
    const dark = root.dataset.theme === 'dark';
    S.dark = !dark; save(); applyTheme(); sfx.tick(); blurIfMouse(e);
  });

  $('#addForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) { input.focus(); return; }
    if (addTasks([v])) input.value = '';
    input.focus();
  });
  input.addEventListener('paste', (e) => {
    const txt = (e.clipboardData || window.clipboardData).getData('text');
    if (/\r?\n/.test(txt.trim())) { e.preventDefault(); addTasks(txt.split(/\r?\n/)); }
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') input.blur(); });

  listEl.addEventListener('click', (e) => {
    const li = e.target.closest('.task'); if (!li) return;
    const id = li.dataset.id;
    if (e.target.closest('.check')) toggleDone(id, centerOf(e.target.closest('.check').querySelector('.box')));
    else if (e.target.closest('.del')) removeTask(id);
    else if (e.target.closest('.note-btn')) openNotes(id);
    else if (e.target.closest('.remind-btn')) openReminder(id);
    else if (e.target.closest('.task-main')) {
      const t = taskById(id);
      if (S.mode === 'pomodoro' && t && !t.done && S.selectedId !== id) { S.selectedId = id; save(); renderAll(); sfx.tick(); }
    }
  });

  listEl.addEventListener('dblclick', (e) => {
    const li = e.target.closest('.task'); if (!li || !e.target.closest('.task-main')) return;
    openNotes(li.dataset.id);
  });

  function openNotes(id) {
    const t = taskById(id); if (!t || !window.TaskpadNotes) return;
    window.TaskpadNotes.open({
      title: t.text,
      html: t.notes || '',
      onSave(html) {
        if (html.length > 150000) { toast('That note is too big to save. Trim it a little.', { ms: 4500 }); return; }
        const cur = taskById(id); if (!cur || cur.notes === html) return;
        cur.notes = html; save();
        const b = listEl.querySelector(`[data-id="${id}"] .note-btn`);
        if (b) { b.classList.toggle('has-note', !!html); b.title = html ? 'Notes' : 'Add notes'; b.setAttribute('aria-label', (html ? 'Open notes: ' : 'Add notes: ') + cur.text); }
      },
      onClose() { const b = listEl.querySelector(`[data-id="${id}"] .note-btn`); if (b) b.focus(); },
    });
  }

  /* ───────── Reorder (drag the grip, or use arrow keys on it) ───────── */
  function moveTask(id, delta) {
    const open = S.tasks.filter((t) => !t.done);
    const from = open.findIndex((t) => t.id === id), to = clamp(from + delta, 0, open.length - 1);
    if (from < 0 || from === to) return false;
    const [t] = open.splice(from, 1); open.splice(to, 0, t);
    S.tasks = [...open, ...S.tasks.filter((x) => x.done)];
    save(); renderList(); sfx.tick();
    const g = listEl.querySelector(`[data-id="${id}"] .grip`); if (g) g.focus();
    return true;
  }
  let drag = null;
  listEl.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.grip'); if (!g || e.button > 0) return;
    const li = g.closest('.task'); if (!li) return;
    const rows = Array.from(listEl.querySelectorAll('.task:not(.done)'));
    if (rows.length < 2) return;
    e.preventDefault();
    g.setPointerCapture(e.pointerId);
    const rects = rows.map((r) => r.getBoundingClientRect());
    const from = rows.indexOf(li);
    drag = { li, g, rows, rects, from, to: from, y0: e.clientY, id: li.dataset.id, sTop: listEl.scrollTop, h: rects[from].height + 2 };
    li.classList.add('dragging'); listEl.classList.add('reordering');
  });
  listEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const d = drag;
    const dy = e.clientY - d.y0 + (listEl.scrollTop - d.sTop);
    const minDy = d.rects[0].top - d.rects[d.from].top, maxDy = d.rects[d.rects.length - 1].top - d.rects[d.from].top;
    d.li.style.transform = `translateY(${clamp(dy, minDy, maxDy)}px)`;
    const mid = d.rects[d.from].top + d.rects[d.from].height / 2 + clamp(dy, minDy, maxDy);
    let to = d.from;
    const half = d.rects[d.from].height / 2, topEdge = mid - half, botEdge = mid + half;
    d.rects.forEach((r, i) => {
      const c = r.top + r.height / 2;
      if (i < d.from && topEdge < c) to = Math.min(to, i);
      else if (i > d.from && botEdge > c) to = Math.max(to, i);
    });
    d.to = to;
    d.rows.forEach((r, i) => {
      if (i === d.from) return;
      const shift = d.to < d.from && i >= d.to && i < d.from ? d.h : d.to > d.from && i <= d.to && i > d.from ? -d.h : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
    // auto-scroll near the edges of the list
    const lr = listEl.getBoundingClientRect();
    if (e.clientY < lr.top + 28) listEl.scrollTop -= 8; else if (e.clientY > lr.bottom - 28) listEl.scrollTop += 8;
  });
  function endReorder(commit) {
    if (!drag) return;
    const d = drag; drag = null;
    d.rows.forEach((r) => { r.style.transform = ''; });
    d.li.classList.remove('dragging'); listEl.classList.remove('reordering');
    try { d.g.releasePointerCapture && d.g.hasPointerCapture && d.g.hasPointerCapture(0); } catch (e) { /* ignore */ }
    if (commit && d.to !== d.from) moveTask(d.id, d.to - d.from);
  }
  listEl.addEventListener('pointerup', () => endReorder(true));
  listEl.addEventListener('pointercancel', () => endReorder(false));
  listEl.addEventListener('keydown', (e) => {
    const g = e.target.closest && e.target.closest('.grip'); if (!g) return;
    const id = g.closest('.task').dataset.id;
    if (e.key === 'ArrowUp') { e.preventDefault(); moveTask(id, -1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveTask(id, 1); }
  });

  /* ───────── Reminders ───────── */
  function openReminder(id) {
    const t = taskById(id); if (!t || !window.TaskpadRemind) return;
    window.TaskpadRemind.open({
      title: t.text,
      when: t.remind,
      onSave(ms) {
        const cur = taskById(id); if (!cur) return;
        cur.remind = ms; save(); renderList(); sfx.add();
        toast(`Reminder set for ${whenText(ms)}`, { ms: 2800 });
        askNotifyPermission();
      },
      onClear() {
        const cur = taskById(id); if (!cur) return;
        cur.remind = 0; save(); renderList(); sfx.del();
        toast('Reminder removed', { ms: 2200 });
      },
      onClose() { const b = listEl.querySelector(`[data-id="${id}"] .remind-btn`); if (b) b.focus(); },
    });
  }
  // The web app can only notify while the tab is open; ask once, on a click.
  function askNotifyPermission() {
    if (EXT || !('Notification' in window) || Notification.permission !== 'default') return;
    try { const p = Notification.requestPermission(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
  }
  // Tell the extension's background script about every pending reminder (only when something changed).
  let remindSig = '';
  function syncReminders() {
    if (!EXT) return;
    const items = S.tasks.filter((t) => t.remind > 0 && !t.done).map((t) => ({ id: t.id, when: t.remind, title: t.text }));
    const sig = JSON.stringify(items);
    if (sig === remindSig) return;
    remindSig = sig;
    try { const p = chrome.runtime.sendMessage({ type: 'remindSync', items }); if (p && p.catch) p.catch(() => {}); } catch (e) { /* extension context gone */ }
  }
  function checkReminders() {
    const now = Date.now();
    const due = S.tasks.filter((t) => t.remind > 0 && t.remind <= now && !t.done);
    if (!due.length) return;
    const late = due.some((t) => now - t.remind > 90000);
    for (const t of due) t.remind = 0;
    save(); renderList();
    if (S.sound) sfx.remind();
    if (!reduceMotion.matches) pulseBells(due.map((t) => t.id));
    if (due.length === 1) {
      const t = due[0];
      toast(`${late ? 'Missed reminder: ' : 'Reminder: '}${t.text}`, {
        label: 'Snooze 10 min', gold: true, ms: 12000,
        action: () => { const c = taskById(t.id); if (!c) return; c.remind = Date.now() + 600000; save(); renderList(); },
      });
    } else toast(`${due.length} reminders are due: ${due.map((t) => t.text).join(', ')}`, { gold: true, ms: 12000 });
    if (!EXT && 'Notification' in window && Notification.permission === 'granted' && document.hidden) {
      try { new Notification('Taskpad reminder', { body: due.map((t) => t.text).join('\n'), icon: 'favicon.png', tag: 'taskpad-remind' }); } catch (e) { /* ignore */ }
    }
    if (document.hidden) document.title = '⏰ Reminder · Taskpad';
  }
  function pulseBells(ids) {
    for (const id of ids) {
      const b = listEl.querySelector(`[data-id="${id}"] .remind-btn`); if (!b) continue;
      b.classList.remove('ring'); void b.offsetWidth; b.classList.add('ring');
    }
  }
  setInterval(checkReminders, 1000);

  addEventListener('keydown', (e) => {
    if (document.body.classList.contains('modal-open')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
    if (e.key === ' ' && tag !== 'button' && e.target !== dial) { e.preventDefault(); $('#primaryBtn').click(); }
    else if (e.key === 'n' || e.key === 'N' || e.key === '/') { e.preventDefault(); input.focus(); }
    else if (e.key === 'm' || e.key === 'M') $('#soundBtn').click();
    else if (e.key === 'd' || e.key === 'D') $('#themeBtn').click();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { tick(); checkReminders(); if (T.phase === 'idle') document.title = 'Taskpad'; }
  });

  /* ───────── Boot ───────── */
  document.title = 'Taskpad';
  rollover(); ensureSelection(); restoreTimer(); renderAll(); syncReminders(); setTimeout(checkReminders, 600);
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) input.focus({ preventScroll: true });
})();
