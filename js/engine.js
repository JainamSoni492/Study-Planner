/* engine.js - pure calculation module (no DOM access). Loaded before app.js.
 * Exposes a global `Engine`; also works under Node (module.exports) for testing. */
(function (root) {
  'use strict';

  const LIMITS = Object.freeze({
    hoursMin: 0.5, hoursMax: 16,
    daysMin: 1, daysMax: 365,
    maxTopics: 30, subjectLen: 40, topicLen: 60
  });
  const WEAK_BELOW = 60;          // quiz score (%) under which a topic is "weak"
  const PRIORITY_FLOOR = 0.05;    // so no valid topic ever gets zero time

  const isNum = v => typeof v === 'number' && Number.isFinite(v);

  /* Returns an array of human-readable problems (empty array = valid). */
  function validateTopic(t) {
    const errs = [];
    if (!t || typeof t !== 'object') return ['Topic is missing.'];
    const subject = typeof t.subject === 'string' ? t.subject.trim() : '';
    const topic = typeof t.topic === 'string' ? t.topic.trim() : '';
    if (!subject) errs.push('Enter a subject.');
    else if (subject.length > LIMITS.subjectLen) errs.push('Subject must be ' + LIMITS.subjectLen + ' characters or fewer.');
    if (!topic) errs.push('Enter a topic name.');
    else if (topic.length > LIMITS.topicLen) errs.push('Topic must be ' + LIMITS.topicLen + ' characters or fewer.');
    if (!isNum(t.score)) errs.push('Quiz score must be a number from 0 to 100.');
    else if (t.score < 0 || t.score > 100) errs.push('Quiz score must be between 0 and 100.');
    if (!Number.isInteger(t.difficulty) || t.difficulty < 1 || t.difficulty > 5) errs.push('Difficulty must be 1 to 5.');
    return errs;
  }

  function band(readiness) {
    if (readiness >= 75) return { key: 'good', label: 'On track' };
    if (readiness >= 55) return { key: 'mid', label: 'Needs focus' };
    return { key: 'low', label: 'At risk' };
  }

  function failed(errors, skipped) {
    return { ok: false, errors: errors, skipped: skipped || [], rows: [], warnings: [], summary: null, band: null };
  }

  /* hours: study hours per day, days: days until exam, topics: [{subject, topic, score, difficulty}] */
  function computePlan(hours, days, topics) {
    const errors = [];
    if (!isNum(hours)) errors.push('Enter study hours per day.');
    else if (hours < LIMITS.hoursMin || hours > LIMITS.hoursMax) errors.push('Study hours must be between ' + LIMITS.hoursMin + ' and ' + LIMITS.hoursMax + '.');
    if (!isNum(days)) errors.push('Enter days until the exam.');
    else if (!Number.isInteger(days)) errors.push('Days until exam must be a whole number.');
    else if (days < LIMITS.daysMin || days > LIMITS.daysMax) errors.push('Days until exam must be between ' + LIMITS.daysMin + ' and ' + LIMITS.daysMax + '.');

    const list = Array.isArray(topics) ? topics : [];
    const valid = [], skipped = [];
    list.forEach((t, index) => {
      const e = validateTopic(t);
      if (e.length) skipped.push({ index: index, errors: e });
      else valid.push({ subject: t.subject.trim(), topic: t.topic.trim(), score: t.score, difficulty: t.difficulty });
    });
    if (!list.length) errors.push('Add at least one topic.');
    else if (!valid.length) errors.push('No topic has valid values yet.');
    if (errors.length) return failed(errors, skipped);

    /* 1. priority: weak + hard topics weigh more; urgency sharpens the focus */
    const k = 1 + Math.min(2, 3 / days);
    const raw = valid.map(t => Math.max(PRIORITY_FLOOR, 0.6 * (100 - t.score) / 100 + 0.4 * t.difficulty / 5));
    const powered = raw.map(r => Math.pow(r, k));
    const sumP = powered.reduce((a, b) => a + b, 0);

    /* 2. allocate: shares sum to 1, so per-day hours sum to the budget */
    const rows = valid.map((t, i) => {
      const share = powered[i] / sumP;
      const hoursPerDay = hours * share;
      return {
        subject: t.subject, topic: t.topic, score: t.score, difficulty: t.difficulty,
        weak: t.score < WEAK_BELOW,
        priority: share * 100,
        hoursPerDay: hoursPerDay,
        totalHours: hoursPerDay * days
      };
    }).sort((a, b) => b.priority - a.priority);

    /* 3. readiness */
    const n = valid.length;
    const avg = valid.reduce((a, t) => a + t.score, 0) / n;
    const dSum = valid.reduce((a, t) => a + t.difficulty, 0);
    const weighted = valid.reduce((a, t) => a + t.score * t.difficulty, 0) / dSum;
    const base = (avg + weighted) / 2;
    const needed = valid.reduce((a, t) => a + 4 * (1 - t.score / 100) * (0.5 + 0.5 * t.difficulty), 0);
    const available = hours * days;
    const coverage = needed > 0 ? Math.min(1, available / needed) : 1;
    const readiness = Math.max(0, Math.min(100, base + (100 - base) * 0.7 * coverage));
    const weakCount = rows.filter(r => r.weak).length;

    const summary = { avg: avg, weighted: weighted, base: base, needed: needed, available: available,
                      coverage: coverage, urgency: k, readiness: readiness, weakCount: weakCount };

    /* 4. warnings */
    const warnings = [];
    if (skipped.length) warnings.push({ level: 'warn', text: skipped.length + ' topic' + (skipped.length > 1 ? 's are' : ' is') + ' ignored until fixed.' });
    if (coverage < 1) warnings.push({ level: coverage < 0.6 ? 'bad' : 'warn', text: 'About ' + needed.toFixed(1) + ' h of study is needed but you have ' + available.toFixed(1) + ' h. Add hours or days, or focus on the top-priority topics.' });
    else warnings.push({ level: 'ok', text: 'Your available time covers the estimated ' + needed.toFixed(1) + ' h of study.' });
    if (weakCount > 0) warnings.push({ level: weakCount > n / 2 ? 'bad' : 'warn', text: weakCount + ' of ' + n + ' topics score below ' + WEAK_BELOW + '%. They get the largest share of your time.' });
    if (hours > 10) warnings.push({ level: 'warn', text: 'More than 10 hours a day is hard to sustain. Plan breaks and sleep.' });
    if (days === 1) warnings.push({ level: 'warn', text: 'Only one day left: concentrate on the highest-priority topics.' });

    return { ok: true, errors: [], skipped: skipped, rows: rows, warnings: warnings, summary: summary, band: band(readiness) };
  }

  function fmtTime(hrs) {
    const m = Math.round(hrs * 60);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }

  /* Plain-text summary used by Copy / Download / Email. Returns '' if the plan is not valid. */
  function toText(plan, hours, days) {
    if (!plan || !plan.ok) return '';
    const s = plan.summary, out = [];
    out.push('STUDY PLAN');
    out.push('==========');
    out.push('Study hours per day: ' + hours + ' h');
    out.push('Days until exam: ' + days);
    out.push('Predicted readiness: ' + Math.round(s.readiness) + '% (' + plan.band.label + ')');
    out.push('Time coverage: ' + Math.round(s.coverage * 100) + '% (' + s.needed.toFixed(1) + ' h needed, ' + s.available.toFixed(1) + ' h available)');
    out.push('Weak topics (below ' + WEAK_BELOW + '%): ' + s.weakCount + ' of ' + plan.rows.length);
    out.push('');
    out.push('TOPICS BY PRIORITY');
    plan.rows.forEach((r, i) => {
      out.push((i + 1) + '. ' + r.topic + ' (' + r.subject + ') - score ' + r.score + '%, difficulty ' + r.difficulty + '/5, ' +
               r.priority.toFixed(1) + '% priority, ' + fmtTime(r.hoursPerDay) + ' per day, ' + r.totalHours.toFixed(1) + ' h total' + (r.weak ? ' [WEAK]' : ''));
    });
    if (plan.warnings.length) { out.push(''); out.push('NOTES'); plan.warnings.forEach(w => out.push('- ' + w.text)); }
    out.push('');
    out.push('This is a planning aid based on a simple model and the numbers you entered. It is not a prediction of your exam grade.');
    return out.join('\n');
  }

  const api = { LIMITS: LIMITS, WEAK_BELOW: WEAK_BELOW, validateTopic: validateTopic, computePlan: computePlan, toText: toText };
  root.Engine = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
