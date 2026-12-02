/* app.js - UI wiring. User text only ever goes in via textContent / .value (never innerHTML). */
(function () {
  'use strict';

  const L = Engine.LIMITS, store = Store.create(() => window.localStorage);
  const $ = id => document.getElementById(id);
  const num = v => (String(v).trim() === '' ? NaN : Number(v));      // '' must not become 0
  const NS = 'http://www.w3.org/2000/svg';
  const reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const GAUGE = 2 * Math.PI * 52;

  const PRESETS = {
    balanced: { hours: 4, days: 21, topics: [
      ['Foundations of AI', 'Search algorithms', 72, 3], ['Foundations of AI', 'Knowledge representation', 55, 4],
      ['Foundations of AI', 'Probabilistic reasoning', 48, 5], ['Foundations of AI', 'Machine learning basics', 80, 3],
      ['Mathematics', 'Linear algebra', 65, 4], ['Mathematics', 'Probability', 58, 4],
      ['DBMS', 'Normalization', 85, 2], ['DBMS', 'Transactions and concurrency', 62, 3]] },
    tight: { hours: 3, days: 4, topics: [
      ['Foundations of AI', 'Probabilistic reasoning', 35, 5], ['Foundations of AI', 'Knowledge representation', 45, 4],
      ['Mathematics', 'Linear algebra', 40, 4], ['DBMS', 'Transactions and concurrency', 55, 3], ['DBMS', 'Normalization', 88, 2]] }
  };

  const state = { hours: 4, days: 21, topics: [], remember: false, optIn: false, plan: null,
                  filter: 'all', sort: 'priority', done: new Set(), newDiff: 3, shown: 0 };

  /* ---------- helpers ---------- */
  const hue = s => { let x = 0; for (const c of String(s).toLowerCase()) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
  const col = s => 'hsl(' + hue(s) + ' 62% 48%)';
  function h(tag, props, attrs) {
    const e = document.createElement(tag);
    Object.assign(e, props || {});
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    return e;
  }
  function svg(tag, attrs) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }
  function fmtTime(hrs) { const m = Math.round(hrs * 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); }
  let toastT;
  function toast(msg, undo) {
    const t = $('toast'); t.replaceChildren(h('span', { textContent: msg }));
    if (undo) { const b = h('button', { type: 'button', textContent: 'Undo' }); b.addEventListener('click', () => { undo(); t.hidden = true; }); t.appendChild(b); }
    t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, undo ? 6000 : 2600);
  }
  const snap = () => ({ hours: $('hoursN').value, days: $('daysN').value, topics: state.topics.map(t => Object.assign({}, t)), done: [...state.done] });
  function setInputs(hours, days) { $('hoursN').value = hours; $('daysN').value = days; $('hours').value = hours; $('days').value = days; }
  function restore(s) { setInputs(s.hours, s.days); state.topics = s.topics; state.done = new Set(s.done || []); renderRows(); update(); }

  /* ---------- difficulty dots (1-5) ---------- */
  function dots(value, onPick) {
    const wrap = h('div', { className: 'dots' }, { role: 'radiogroup', 'aria-label': 'Difficulty' });
    const btns = [1, 2, 3, 4, 5].map(n => {
      const b = h('button', { type: 'button', className: 'dot', textContent: String(n) }, { role: 'radio', 'aria-label': 'Difficulty ' + n + ' of 5' });
      b.addEventListener('click', () => { paint(n); onPick(n); });
      wrap.appendChild(b); return b;
    });
    function paint(v) { btns.forEach((b, i) => { b.classList.toggle('on', i < v); b.setAttribute('aria-checked', String(i + 1 === v)); }); }
    paint(value);
    return { el: wrap, paint };
  }

  /* ---------- topic cards ---------- */
  function renderRows() {
    const box = $('topicRows'); box.replaceChildren();
    $('count').textContent = String(state.topics.length);
    const dl = $('subjects'); dl.replaceChildren();
    [...new Set(state.topics.map(t => t.subject.trim()).filter(Boolean))].forEach(s => dl.appendChild(h('option', { value: s })));
    if (!state.topics.length) { box.appendChild(h('p', { className: 'hint', textContent: 'No topics yet. Add one below or load a sample.' })); return; }

    state.topics.forEach((t, i) => {
      const card = h('div', { className: 'tcard' }); card.style.setProperty('--h', hue(t.subject));
      const subj = h('input', { type: 'text', value: t.subject, maxLength: L.subjectLen, placeholder: 'Subject' }, { 'aria-label': 'Subject, topic ' + (i + 1), list: 'subjects' });
      const top = h('input', { type: 'text', value: t.topic, maxLength: L.topicLen, placeholder: 'Topic' }, { 'aria-label': 'Topic name ' + (i + 1) });
      const del = h('button', { type: 'button', className: 'x', textContent: '\u00d7' }, { 'aria-label': 'Remove topic ' + (i + 1), title: 'Remove' });
      const bubble = h('output', { className: 'bubble' });
      const range = h('input', { type: 'range', min: 0, max: 100, step: 1, value: Number.isFinite(t.score) ? t.score : 0 }, { 'aria-label': 'Quiz score, topic ' + (i + 1) });
      const paintBubble = () => { bubble.textContent = Number.isFinite(t.score) ? t.score + '%' : '?'; bubble.classList.toggle('weak', t.score < Engine.WEAK_BELOW); };
      const diff = dots(t.difficulty, n => { t.difficulty = n; update(); });

      subj.addEventListener('input', () => { t.subject = subj.value; card.style.setProperty('--h', hue(t.subject)); update(); });
      top.addEventListener('input', () => { t.topic = top.value; update(); });
      range.addEventListener('input', () => { t.score = Number(range.value); paintBubble(); update(); });
      del.addEventListener('click', () => { const s = snap(); state.topics.splice(i, 1); renderRows(); update(); toast('Topic removed.', () => restore(s)); });

      paintBubble();
      const line = h('div', { className: 'line' }); line.append(subj, top, del);
      const meta = h('div', { className: 'meta' });
      meta.append(h('span', { className: 'mini', textContent: 'Score' }), range, bubble, h('span', { className: 'mini', textContent: 'Difficulty' }), diff.el);
      card.append(line, meta); box.appendChild(card);
    });
  }

  /* ---------- compute + render everything ---------- */
  function update() {
    state.hours = num($('hoursN').value); state.days = num($('daysN').value);
    const plan = Engine.computePlan(state.hours, state.days, state.topics);
    state.plan = plan;

    const cards = $('topicRows').querySelectorAll('.tcard');
    cards.forEach((c, i) => c.classList.toggle('bad', plan.skipped.some(s => s.index === i)));
    const msgs = plan.errors ? plan.errors.slice() : [];
    plan.skipped.forEach(s => msgs.push('Topic ' + (s.index + 1) + ': ' + s.errors[0]));
    $('msg').textContent = msgs.slice(0, 4).join('\n');

    $('out').hidden = !plan.ok; $('empty').hidden = plan.ok;
    $('mailto').hidden = !(plan.ok && state.optIn && Store.cleanEmail($('email').value));
    if (plan.ok) { renderKpis(plan); renderChips(plan); renderPlan(plan); renderCharts(plan); renderToday(plan); $('breakdown').textContent = breakdown(plan.summary); }
    persist();
  }

  function breakdown(s) {
    return 'Your numbers: mean score ' + s.avg.toFixed(1) + '%, difficulty-weighted ' + s.weighted.toFixed(1) + '%, base ' + s.base.toFixed(1) +
      '%. Needed ' + s.needed.toFixed(1) + ' h vs ' + s.available.toFixed(1) + ' h available (coverage ' + Math.round(s.coverage * 100) + '%). Urgency exponent k = ' + s.urgency.toFixed(2) + '.';
  }

  function countTo(to) {
    const from = state.shown, el = $('rScore'); state.shown = to;
    cancelAnimationFrame(countTo.raf);
    if (reduce || from === to) { el.textContent = String(to); return; }
    const t0 = performance.now();
    (function step(now) {
      const p = Math.min(1, (now - t0) / 700);
      el.textContent = String(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) countTo.raf = requestAnimationFrame(step);
    })(t0);
  }

  function renderKpis(plan) {
    const s = plan.summary, r = Math.round(s.readiness);
    $('gaugeCard').className = 'kpi gaugecard ' + plan.band.key;
    $('gfill').style.strokeDashoffset = (GAUGE * (1 - s.readiness / 100)).toFixed(2) + 'px';
    countTo(r);
    $('rBand').textContent = plan.band.label;
    $('rNote').textContent = 'Starting level ' + Math.round(s.base) + '%, projected after following this plan.';
    $('rHours').textContent = state.hours + ' h';
    $('rHoursSub').textContent = 'for ' + state.days + ' day' + (state.days > 1 ? 's' : '') + ' = ' + s.available.toFixed(0) + ' h total';
    $('rWeak').textContent = String(s.weakCount);
    $('rWeakSub').textContent = 'of ' + plan.rows.length + ' topics';
    $('rCov').textContent = Math.round(s.coverage * 100) + '%';
    $('covBar').style.width = Math.round(s.coverage * 100) + '%';
  }

  function renderChips(plan) {
    const box = $('chips'); box.replaceChildren();
    [[-1, 0], [1, 0], [2, 0], [0, 7]].forEach(([dh, dd]) => {
      const hrs = state.hours + dh, days = state.days + dd;
      if (hrs < L.hoursMin || hrs > L.hoursMax || days > L.daysMax) return;
      const p = Engine.computePlan(hrs, days, state.topics); if (!p.ok) return;
      const diff = Math.round(p.summary.readiness) - Math.round(plan.summary.readiness);
      const b = h('button', { type: 'button', className: 'chip' + (diff > 0 ? ' up' : diff < 0 ? ' down' : '') });
      b.append(h('span', { textContent: dd ? '+' + dd + ' days' : (dh > 0 ? '+' : '\u2212') + Math.abs(dh) + ' h/day' }),
               h('b', { textContent: Math.round(p.summary.readiness) + '% (' + (diff > 0 ? '+' : '') + diff + ')' }));
      b.addEventListener('click', () => { setInputs(hrs, days); update(); });
      box.appendChild(b);
    });
  }

  function renderPlan(plan) {
    const w = $('warnings'); w.replaceChildren();
    plan.warnings.forEach(x => w.appendChild(h('li', { className: x.level, textContent: x.text })));

    let rows = plan.rows.slice();
    if (state.filter === 'weak') rows = rows.filter(r => r.weak);
    if (state.sort === 'score') rows.sort((a, b) => a.score - b.score);
    else if (state.sort === 'subject') rows.sort((a, b) => a.subject.localeCompare(b.subject) || b.priority - a.priority);
    const maxP = Math.max.apply(null, plan.rows.map(r => r.priority));

    const body = $('schedule'); body.replaceChildren();
    if (!rows.length) { const td = h('td', { colSpan: 6, className: 'hint', textContent: 'No weak topics. Nice work.' }); const tr = h('tr'); tr.appendChild(td); body.appendChild(tr); }
    rows.forEach(r => {
      const tr = h('tr'), first = h('td');
      const dot = h('span', { className: 'sdot' }); dot.style.background = col(r.subject);
      first.append(dot, document.createTextNode(r.topic));
      if (r.weak) first.appendChild(h('span', { className: 'tag', textContent: 'weak' }));
      first.appendChild(h('small', { textContent: r.subject }));
      const diff = h('td', { className: 'diff', textContent: '\u25cf'.repeat(r.difficulty) + '\u25cb'.repeat(5 - r.difficulty) }, { 'aria-label': 'Difficulty ' + r.difficulty + ' of 5' });
      const pc = h('td'), cell = h('div', { className: 'pcell' }), bar = h('span', { className: 'pbar' }), fill = h('i');
      fill.style.width = (r.priority / maxP * 100).toFixed(0) + '%'; bar.appendChild(fill);
      cell.append(bar, h('span', { textContent: r.priority.toFixed(1) + '%' })); pc.appendChild(cell);
      tr.append(first, h('td', { className: 'n', textContent: r.score + '%' }), diff, pc,
        h('td', { className: 'n', textContent: fmtTime(r.hoursPerDay) }), h('td', { className: 'n', textContent: r.totalHours.toFixed(1) + ' h' }));
      body.appendChild(tr);
    });
    const subj = {}; plan.rows.forEach(r => { subj[r.subject] = (subj[r.subject] || 0) + r.hoursPerDay; });
    $('bySubject').textContent = 'Per day by subject: ' + Object.keys(subj).map(k => k + ' ' + fmtTime(subj[k])).join(', ') + '.';
  }

  function renderCharts(plan) {
    const subj = {}; plan.rows.forEach(r => { subj[r.subject] = (subj[r.subject] || 0) + r.hoursPerDay; });
    const names = Object.keys(subj), total = state.hours, C = 2 * Math.PI * 42;
    const s = svg('svg', { viewBox: '0 0 120 120', class: 'donut', role: 'img', 'aria-label': 'Daily hours by subject' });
    s.appendChild(svg('circle', { cx: 60, cy: 60, r: 42, fill: 'none', stroke: 'currentColor', 'stroke-opacity': '.12', 'stroke-width': 14 }));
    const nameT = svg('text', { x: 60, y: 56, class: 'dname' }), valT = svg('text', { x: 60, y: 69, class: 'dval' });
    const idle = () => { nameT.textContent = 'per day'; valT.textContent = fmtTime(total); };
    const legend = $('legend'); legend.replaceChildren();
    let acc = 0;
    names.forEach(n => {
      const len = subj[n] / total * C, segs = [];
      const c = svg('circle', { class: 'seg', cx: 60, cy: 60, r: 42, fill: 'none', stroke: col(n), 'stroke-width': 14, 'stroke-dasharray': len.toFixed(2) + ' ' + (C - len).toFixed(2), 'stroke-dashoffset': (-acc).toFixed(2), transform: 'rotate(-90 60 60)' });
      acc += len;
      const li = h('li'), sw = h('span'); sw.style.cssText = ''; sw.style.width = '12px'; sw.style.height = '12px'; sw.style.borderRadius = '3px'; sw.style.background = col(n);
      li.append(sw, h('span', { textContent: n }), h('span', { className: 't', textContent: fmtTime(subj[n]) + ' \u00b7 ' + Math.round(subj[n] / total * 100) + '%' }));
      const on = () => { c.classList.add('hot'); nameT.textContent = n.length > 22 ? n.slice(0, 21) + '\u2026' : n; valT.textContent = fmtTime(subj[n]); };
      const off = () => { c.classList.remove('hot'); idle(); };
      [c, li].forEach(e => { e.addEventListener('mouseenter', on); e.addEventListener('mouseleave', off); });
      s.appendChild(c); legend.appendChild(li); segs.push(c);
    });
    s.append(nameT, valT); idle();
    $('donutWrap').replaceChildren(s);

    const bars = $('scoreBars'); bars.replaceChildren();
    plan.rows.forEach(r => {
      const row = h('div', { className: 'sbar' + (r.weak ? ' weak' : '') }), st = h('div', { className: 'st' }), i = h('i'), m = h('em');
      i.style.width = r.score + '%'; st.append(i, m);
      row.append(h('span', { textContent: r.topic + ' \u2014 ' + r.score + '%' }), st); bars.appendChild(row);
    });
  }

  function renderToday(plan) {
    const list = $('blocks'); list.replaceChildren();
    const parts = ($('start').value || '18:00').split(':').map(Number);
    let t = Number.isFinite(parts[0]) && Number.isFinite(parts[1]) ? parts[0] * 60 + parts[1] : 1080;
    const fmt = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    let done = 0;
    plan.rows.forEach(r => {
      const m = Math.max(5, Math.round(r.hoursPerDay * 60)), key = r.subject + '|' + r.topic, isDone = state.done.has(key);
      if (isDone) done++;
      const li = h('li', { className: 'block' + (isDone ? ' done' : '') }); li.style.setProperty('--h', hue(r.subject));
      const tick = h('button', { type: 'button', className: 'tick', textContent: isDone ? '\u2713' : '' }, { 'aria-pressed': String(isDone), 'aria-label': 'Mark ' + r.topic + ' as done' });
      tick.addEventListener('click', () => { if (isDone) state.done.delete(key); else state.done.add(key); renderToday(state.plan); });
      const info = h('div', { className: 'binfo' }); info.append(h('b', { textContent: r.topic }), h('small', { textContent: r.subject }));
      li.append(tick, h('span', { className: 'btime', textContent: fmt(t) + ' - ' + fmt(t + m) }), info, h('span', { className: 'bdur', textContent: fmtTime(m / 60) }));
      list.appendChild(li); t += m + 5;
    });
    $('dprog').textContent = done + ' of ' + plan.rows.length + ' done';
    $('dbar').style.width = (plan.rows.length ? done / plan.rows.length * 100 : 0) + '%';
  }

  /* ---------- persistence (opt-in, minimal, browser-local) ---------- */
  function persist() {
    if (!state.remember) return;
    const email = state.optIn ? Store.cleanEmail($('email').value) : null;
    store.save({ hours: state.hours, days: state.days, topics: state.topics, optIn: state.optIn, email: email || '' });
  }
  function sanitizeLoaded(d) {   // never trust stored data: coerce and cap everything
    const topics = (Array.isArray(d.topics) ? d.topics : []).slice(0, L.maxTopics).map(t => ({
      subject: String((t && t.subject) || '').slice(0, L.subjectLen), topic: String((t && t.topic) || '').slice(0, L.topicLen),
      score: Number.isFinite(t && t.score) ? t.score : NaN, difficulty: Number.isInteger(t && t.difficulty) ? t.difficulty : 3 }));
    return { hours: Number.isFinite(d.hours) ? d.hours : 4, days: Number.isInteger(d.days) ? d.days : 21, topics, optIn: d.optIn === true, email: Store.cleanEmail(d.email) || '' };
  }
  function applyPreset(p) {
    setInputs(p.hours, p.days);
    state.topics = p.topics.map(a => Array.isArray(a) ? { subject: a[0], topic: a[1], score: a[2], difficulty: a[3] } : a);
    renderRows(); update();
  }

  /* ---------- events ---------- */
  [['hours', 'hoursN'], ['days', 'daysN']].forEach(([r, n]) => {
    $(r).addEventListener('input', () => { $(n).value = $(r).value; update(); });
    $(n).addEventListener('input', () => { $(r).value = $(n).value; update(); });
  });
  $('loadPreset').addEventListener('click', () => { const s = snap(); applyPreset(PRESETS[$('preset').value]); toast('Sample loaded.', () => restore(s)); });
  $('reset').addEventListener('click', () => {
    const s = snap(); setInputs('', ''); state.topics = []; state.done.clear(); renderRows(); update(); toast('Everything cleared.', () => restore(s));
  });

  const addDots = dots(3, n => { state.newDiff = n; }); $('addDiff').appendChild(addDots.el);
  $('nScore').addEventListener('input', () => { $('nBubble').textContent = $('nScore').value + '%'; $('nBubble').classList.toggle('weak', Number($('nScore').value) < Engine.WEAK_BELOW); });
  $('addForm').addEventListener('submit', e => {
    e.preventDefault();
    if (state.topics.length >= L.maxTopics) { $('msg').textContent = 'Topic limit reached (' + L.maxTopics + ').'; return; }
    const t = { subject: $('nSubject').value.trim(), topic: $('nTopic').value.trim(), score: num($('nScore').value), difficulty: state.newDiff };
    const errs = Engine.validateTopic(t);
    if (errs.length) { $('msg').textContent = errs[0]; (t.subject ? $('nTopic') : $('nSubject')).focus(); return; }
    state.topics.push(t); $('nTopic').value = '';
    renderRows(); update(); toast('Added "' + t.topic + '".'); $('nTopic').focus();
  });

  document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== b.dataset.tab; });
  }));
  [['fAll', 'all'], ['fWeak', 'weak']].forEach(([id, f]) => $(id).addEventListener('click', () => {
    state.filter = f; $('fAll').setAttribute('aria-pressed', String(f === 'all')); $('fWeak').setAttribute('aria-pressed', String(f === 'weak')); if (state.plan.ok) renderPlan(state.plan);
  }));
  $('sort').addEventListener('change', () => { state.sort = $('sort').value; if (state.plan.ok) renderPlan(state.plan); });
  $('start').addEventListener('input', () => { if (state.plan.ok) renderToday(state.plan); });
  $('resetTicks').addEventListener('click', () => { state.done.clear(); if (state.plan.ok) renderToday(state.plan); toast('Ticks cleared.'); });

  $('remember').addEventListener('change', e => {
    state.remember = e.target.checked;
    if (state.remember) { persist(); $('storeNote').textContent = 'Saved in this browser only.'; } else { store.clear(); $('storeNote').textContent = 'Saved data removed.'; }
  });
  $('emailOptIn').addEventListener('change', e => { state.optIn = e.target.checked; $('emailBox').hidden = !state.optIn; update(); });
  $('email').addEventListener('input', () => { const v = $('email').value.trim(); $('email').setCustomValidity(!v || Store.cleanEmail(v) ? '' : 'Enter a valid email address'); update(); });
  $('clearData').addEventListener('click', () => {
    const done = store.clear();
    state.remember = false; $('remember').checked = false; state.optIn = false; $('emailOptIn').checked = false; $('email').value = ''; $('emailBox').hidden = true;
    $('storeNote').textContent = done ? 'All saved data removed from this browser.' : 'Browser storage is unavailable, so nothing was saved.';
    update();
  });

  const summary = () => Engine.toText(state.plan, state.hours, state.days);
  $('copy').addEventListener('click', () => {
    if (!state.plan.ok) return;
    const text = summary();
    const fallback = () => {
      const ta = h('textarea', { value: text }, { readonly: '' }); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } ta.remove();
      toast(ok ? 'Summary copied.' : 'Copy blocked. Use Download instead.');
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => toast('Summary copied.'), fallback); else fallback();
  });
  $('download').addEventListener('click', () => {
    if (!state.plan.ok) return;
    const url = URL.createObjectURL(new Blob([summary()], { type: 'text/plain' }));
    const a = h('a', { href: url, download: 'study-plan.txt' }); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Downloaded study-plan.txt');
  });
  $('print').addEventListener('click', () => window.print());
  $('mailto').addEventListener('click', () => {
    const to = Store.cleanEmail($('email').value);
    if (!to || !state.plan.ok) { toast('Enter a valid email first.'); return; }
    window.location.href = 'mailto:' + to + '?subject=' + encodeURIComponent('My study plan') + '&body=' + encodeURIComponent(summary().slice(0, 1500));
  });

  function setTheme(t) { document.documentElement.setAttribute('data-theme', t); $('theme').textContent = t === 'dark' ? 'Light mode' : 'Dark mode'; }
  $('theme').addEventListener('click', () => setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));

  /* ---------- start ---------- */
  setTheme(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  if (!store.available()) { $('remember').disabled = true; $('storeNote').textContent = 'Browser storage is unavailable (private mode or blocked). The planner works, but nothing can be saved.'; }
  const saved = store.load();
  if (saved) {
    const d = sanitizeLoaded(saved);
    state.remember = true; $('remember').checked = true; state.optIn = d.optIn; $('emailOptIn').checked = d.optIn; $('email').value = d.email; $('emailBox').hidden = !d.optIn;
    applyPreset({ hours: d.hours, days: d.days, topics: d.topics });
  } else applyPreset(PRESETS.balanced);
})();
