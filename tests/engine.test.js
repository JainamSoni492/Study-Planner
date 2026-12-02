// Run: node tests/engine.test.js   (no dependencies)
const assert = require('assert');
const Engine = require('../js/engine.js');
const Store = require('../js/store.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const T = (subject, topic, score, difficulty) => ({ subject, topic, score, difficulty });
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, a + ' != ' + b);

t('hours per day always sum to the budget', () => {
  for (const [h, d] of [[0.5, 1], [4, 21], [16, 365], [3, 4], [7.5, 2], [2.5, 120]]) {
    const p = Engine.computePlan(h, d, [T('A', 'a', 0, 5), T('A', 'b', 100, 1), T('B', 'c', 59, 3), T('B', 'd', 60, 3), T('C', 'e', 33, 2)]);
    near(p.rows.reduce((a, r) => a + r.hoursPerDay, 0), h); near(p.rows.reduce((a, r) => a + r.priority, 0), 100);
    near(p.rows.reduce((a, r) => a + r.totalHours, 0), h * d, 1e-6); assert.ok(p.rows.every(r => r.hoursPerDay > 0));
  }
});
t('priority formula matches documented model (k = 1 + min(2, 3/days))', () => {
  const p = Engine.computePlan(4, 3, [T('A', 'x', 40, 4), T('A', 'y', 80, 2)]); const k = 1 + Math.min(2, 3 / 3);
  const raw = [0.6 * 0.6 + 0.4 * 0.8, 0.6 * 0.2 + 0.4 * 0.4].map(r => Math.pow(r, k)); const sum = raw[0] + raw[1];
  near(p.rows.find(r => r.topic === 'x').priority, raw[0] / sum * 100); near(p.summary.urgency, 2);
});
t('priority floor: a 100%-score topic still gets time', () => {
  const p = Engine.computePlan(4, 10, [T('A', 'x', 100, 1), T('A', 'y', 0, 5)]); assert.ok(p.rows.find(r => r.topic === 'x').hoursPerDay > 0);
});
t('weak topics (<60) outrank equal-difficulty stronger topics', () => {
  const p = Engine.computePlan(4, 10, [T('A', 'w', 59, 3), T('A', 's', 60, 3)]); assert.ok(p.rows[0].topic === 'w' && p.rows[0].weak && !p.rows[1].weak);
});
t('readiness formula', () => {
  const p = Engine.computePlan(4, 21, [T('A', 'a', 50, 3)]); const s = p.summary; near(s.base, 50); near(s.needed, 4 * 0.5 * 2); near(s.coverage, 1); near(s.readiness, 50 + 50 * 0.7);
  const q = Engine.computePlan(1, 1, [T('A', 'a', 50, 3)]).summary; near(q.coverage, 0.25); near(q.readiness, 50 + 50 * 0.7 * 0.25);
});
t('readiness stays within 0..100 and is monotonic in time', () => {
  const tp = [T('A', 'a', 0, 5), T('A', 'b', 0, 5)]; let prev = -1;
  for (const [h, d] of [[0.5, 1], [1, 2], [4, 5], [8, 30], [16, 365]]) { const r = Engine.computePlan(h, d, tp).summary.readiness; assert.ok(r >= 0 && r <= 100 && r >= prev); prev = r; }
  near(Engine.computePlan(4, 5, [T('A', 'a', 100, 3)]).summary.readiness, 100);
});
t('invalid / empty inputs never throw and never produce a plan', () => {
  const bad = [[NaN, 5, []], [4, NaN, []], [null, undefined, null], [4, 5, undefined], [0, 5, [T('a', 'b', 5, 3)]], [-1, 5, [T('a', 'b', 5, 3)]], [17, 5, [T('a', 'b', 5, 3)]],
    [4, 0, [T('a', 'b', 5, 3)]], [4, 2.5, [T('a', 'b', 5, 3)]], [4, 366, [T('a', 'b', 5, 3)]], [Infinity, 5, [T('a', 'b', 5, 3)]], [4, 5, [T('', '', NaN, 9)]], [4, 5, [null]], [4, 5, [T('a', 'b', '50', 3)]], [4, 5, [T('a', 'b', 101, 3)]], [4, 5, [T('a', 'b', -1, 3)]], [4, 5, [T('a', 'b', 50, 3.5)]]];
  bad.forEach(a => { const p = Engine.computePlan(...a); assert.strictEqual(p.ok, false); assert.ok(p.errors.length && p.rows.length === 0 && Array.isArray(p.skipped)); });
});
t('invalid topics are skipped but valid ones are planned', () => {
  const p = Engine.computePlan(4, 5, [T('a', 'ok', 50, 3), T('', 'bad', 50, 3)]); assert.ok(p.ok && p.rows.length === 1 && p.skipped[0].index === 1); near(p.rows[0].hoursPerDay, 4);
});
t('boundaries are accepted: 0.5h, 16h, 1 day, 365 days, scores 0 and 100', () => {
  assert.ok(Engine.computePlan(0.5, 1, [T('a', 'b', 0, 1)]).ok); assert.ok(Engine.computePlan(16, 365, [T('a', 'b', 100, 5)]).ok);
});
t('text summary: valid plan has content, invalid plan is empty string', () => {
  const p = Engine.computePlan(4, 5, [T('Maths', 'Algebra', 40, 4)]); const s = Engine.toText(p, 4, 5);
  assert.ok(s.includes('Algebra') && s.includes('Maths') && !s.includes('NaN') && !s.includes('undefined')); assert.strictEqual(Engine.toText(Engine.computePlan(NaN, 1, []), NaN, 1), '');
});
t('email validation rejects header/URL injection', () => {
  assert.strictEqual(Store.cleanEmail('a@b.co'), 'a@b.co');
  for (const e of ['', ' ', 'x', 'a@b', 'a@@b.co', 'a b@c.co', 'a@b.co?bcc=evil@x.com', 'a&cc=x@y.com@b.co', 'a@b.co,c@d.co', 'a%0Abcc@b.co', 'a..b@c.co', 5, null, undefined, {}, 'a'.repeat(300) + '@b.co'])
    assert.strictEqual(Store.cleanEmail(e), '', String(e).slice(0, 30));
});
t('store: save/load/clear round trip and failure safety', () => {
  const mem = {}; const fake = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
  const s = Store.create(() => fake); assert.ok(s.available()); assert.strictEqual(s.load(), null);
  assert.ok(s.save({ a: 1 })); assert.deepStrictEqual(s.load(), { a: 1 }); assert.ok(s.clear()); assert.strictEqual(s.load(), null);
  mem[Store.KEY] = '{bad'; assert.strictEqual(s.load(), null); mem[Store.KEY] = '[1]'; assert.strictEqual(s.load(), null);
  const dead = Store.create(() => { throw new Error('blocked'); }); assert.ok(!dead.available() && dead.load() === null && !dead.save({}) && !dead.clear());
  const full = Store.create(() => ({ getItem() { return null; }, setItem() { throw new Error('quota'); }, removeItem() {} })); assert.ok(!full.save({ a: 1 }) && !full.available());
  assert.ok(!s.save({ big: 'x'.repeat(200000) }));
});
console.log('\n' + n + ' engine/store tests passed');
