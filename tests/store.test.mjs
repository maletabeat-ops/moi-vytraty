import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateSettings, planRestore, applyRestore, dueRecurring, saveLocal, loadLocal, defaultSettings } from '../js/store.js';

test('old settings migrate: budget to kopiyky, all currencies shown by default', () => {
  const S = migrateSettings({ rate: 48.5, budget: 8000, bcur: 'UAH', cats: [{ id: 'a', name: 'A', emo: '🛒', color: 'javascript:x' }] });
  assert.equal(S.budget, 800000);
  assert.equal(S.disp, 'ALL');
  assert.deepEqual(S.curs.map(c => c.code), ['UAH', 'EUR']);
  assert.equal(S.cats[0].color, '#a0a0c0');
  assert.equal(migrateSettings(S).budget, 800000); // idempotent
});

test('budget in a removed currency is reset, not reinterpreted', () => {
  const S = migrateSettings({ v: 2, budget: 50000, bcur: 'PLN', curs: [{ code: 'UAH' }] });
  assert.equal(S.bcur, 'UAH'); assert.equal(S.budget, 0);
});

const rec = (id, extra = {}) => ({ id, type: 'exp', v: 100, cur: 'UAH', cat: 'food', date: '2027-01-01', s: 2, ...extra });

test('planRestore checks the whole file before anything changes', () => {
  const bad = JSON.stringify({ E: [rec('a'), { ...rec('b'), date: 20270101 }] });
  const p = planRestore(bad, []);
  assert.equal(p.ok, false);
  assert.match(p.error, /№2/);
  assert.equal(planRestore('not json', []).ok, false);
  assert.equal(planRestore(JSON.stringify({ E: [{ ...rec('c'), v: 'x' }] }), []).ok, false);
});

test('planRestore counts new, changed and local-only records', () => {
  const cur = [rec('a'), rec('b', { v: 500 }), rec('z')];
  const p = planRestore(JSON.stringify({ E: [rec('a'), rec('b'), rec('c')] }), cur);
  assert.deepEqual(p.stats, { total: 3, added: 1, changed: 1, onlyHere: 1 });
});

test('merge keeps local edits and deletions; replace takes the file', () => {
  const S = defaultSettings();
  const cur = [rec('a'), rec('b', { v: 500 })];
  const p = planRestore(JSON.stringify({ E: [rec('a'), rec('b'), rec('c', { cat: 'newcat', cur: 'PLN' })], S: { ...S, cats: [...S.cats, { id: 'newcat', name: 'Нова', emo: '✨', color: '#ffffff' }], curs: [...S.curs, { code: 'PLN', sym: 'zł' }] } }), cur);
  const m = applyRestore(p, 'merge', S, cur);
  assert.equal(m.E.length, 3);
  assert.equal(m.E.find(x => x.id === 'b').v, 500);
  assert.ok(m.S.cats.some(c => c.id === 'newcat'));
  assert.ok(m.S.curs.some(c => c.code === 'PLN'));
  const r = applyRestore(p, 'replace', S, cur);
  assert.equal(r.E.find(x => x.id === 'b').v, 100);
});

test('recurring payments are generated once per month with stable ids', () => {
  const S = { ...defaultSettings(), rules: [{ id: 'rent', type: 'exp', v: 1000000, cur: 'UAH', cat: 'home', day: 31, last: '2026-12' }] };
  const a = dueRecurring(S, new Date(2027, 1, 28)); // 28 Feb 2027
  assert.deepEqual(a.records.map(x => x.date), ['2027-01-31', '2027-02-28']);
  assert.equal(a.updates.rent, '2027-02');
  const b = dueRecurring(S, new Date(2027, 1, 27));
  assert.deepEqual(b.records.map(x => x.date), ['2027-01-31']);
  assert.equal(a.records[0].id, b.records[0].id);
});

test('saveLocal reports a full storage instead of pretending', () => {
  const full = { setItem() { throw new Error('QuotaExceeded'); }, getItem() { return null; } };
  assert.equal(saveLocal(defaultSettings(), [], full), false);
  const mem = new Map(), ls = { setItem: (k, v) => mem.set(k, v), getItem: k => mem.get(k) ?? null };
  assert.equal(saveLocal(defaultSettings(), [rec('a')], ls), true);
  assert.equal(loadLocal(ls).E.length, 1);
});

test('loadLocal keeps good records and reports damage instead of throwing', async () => {
  const { loadLocal } = await import('../js/store.js');
  const mem = d => ({ getItem: k => d[k] ?? null });
  const good = { id: 'a', type: 'exp', v: 100, cur: 'UAH', cat: 'food', date: '2027-01-01', s: 2 };
  let r = loadLocal(mem({ vyt_e: JSON.stringify([good, null, { id: 'b', type: 'exp', v: 1, cur: 'UAH', cat: 'food', date: 'bad' }]) }));
  assert.equal(r.E.length, 1); assert.equal(r.damaged, true);
  r = loadLocal(mem({ vyt_e: '[{"id":' }));
  assert.equal(r.E.length, 0); assert.equal(r.damaged, true); assert.equal(r.rawE, '[{"id":');
  r = loadLocal(mem({ vyt_s: '{oops', vyt_e: JSON.stringify([good]) }));
  assert.equal(r.E.length, 1); assert.equal(r.damaged, true);
  r = loadLocal(mem({ vyt_e: JSON.stringify([good]) }));
  assert.equal(r.damaged, false);
  r = loadLocal({ getItem() { throw new Error('blocked'); } });
  assert.ok(r.error);
});

test('merge restore brings recurring payments, budget and limits without overwriting', async () => {
  const { planRestore, applyRestore, defaultSettings } = await import('../js/store.js');
  const F = defaultSettings();
  F.budget = 2000000; F.rules = [{ id: 'r1', type: 'exp', v: 100, cur: 'EUR', cat: 'home', day: 5, last: '2026-12' }];
  F.cats[0].limit = 5000; F.cats[0].lcur = 'EUR'; F.cats[1].limit = 700; F.cats[1].lcur = 'UAH';
  const plan = planRestore(JSON.stringify({ S: F, E: [] }), []);
  const S = defaultSettings(); S.cats[1].limit = 100; S.cats[1].lcur = 'UAH';
  const r = applyRestore(plan, 'merge', S, []);
  assert.equal(r.S.rules.length, 1);
  assert.equal(r.S.budget, 2000000);
  assert.equal(r.S.cats[0].limit, 5000); assert.equal(r.S.cats[0].lcur, 'EUR');
  assert.equal(r.S.cats[1].limit, 100); // mine kept
  const again = applyRestore(plan, 'merge', r.S, []);
  assert.equal(again.S.rules.length, 1); // no duplicates
});

test('old limits get the budget currency', async () => {
  const { migrateSettings } = await import('../js/store.js');
  const S = migrateSettings({ v: 2, bcur: 'EUR', curs: [{ code: 'UAH' }, { code: 'EUR' }], cats: [{ id: 'a', name: 'A', emo: 'x', color: '#aaaaaa', limit: 500 }] });
  assert.equal(S.cats[0].lcur, 'EUR');
});

test('move between card and cash is a valid record', async () => {
  const { validateRecord } = await import('../js/money.js');
  const m = { id: 'm', type: 'mv', v: 500, cur: 'UAH', from: 'card', to: 'cash', date: '2027-01-01', s: 2 };
  assert.equal(validateRecord(m), null);
  assert.ok(validateRecord({ ...m, to: 'card' }));
});
