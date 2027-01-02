import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, fmtMoney, fxRateText, migrateRecord, validateRecord, forecast, isValidDate, plural, sumByCur, orderCurs } from '../js/money.js';

test('parseAmount accepts normal forms', () => {
  const ok = (s, v, o) => assert.deepEqual(parseAmount(s, o), { ok: true, v });
  ok('150', 15000); ok('35,5', 3550); ok('35.50', 3550); ok(' 1 200 ', 120000);
  ok('1.234.567', 123456700); ok('1.234,50', 123450); ok('1,234.50', 123450); ok('1,234,567', 123456700);
  ok('-50', -5000, { allowNegative: true }); ok('−50', -5000, { allowNegative: true }); ok('0,1', 10);
});

test('parseAmount rejects garbage instead of guessing', () => {
  for (const s of ['100+50', '12abc', '1.2.3', 'abc', '1,2,3', '--5', '.5', '5.', '1.234.56'])
    assert.equal(parseAmount(s).ok, false, s);
  assert.equal(parseAmount('').error, 'Введи суму');
  assert.equal(parseAmount('0').error, 'Сума має бути більша за 0');
  assert.equal(parseAmount('-5').error, 'Сума не може бути від’ємною');
  for (const s of ['12,345', '0,500', '1.234', '1,234', '1,234567']) assert.match(parseAmount(s).error || '', /Не більше 2 знаків/, s);
});

test('currencies are summed separately, never together', () => {
  const m = sumByCur([{ v: 500000, cur: 'UAH' }, { v: 12000, cur: 'EUR' }, { v: 100, cur: 'UAH' }]);
  assert.equal(m.get('UAH'), 500100);
  assert.equal(m.get('EUR'), 12000);
  assert.equal(m.size, 2);
  assert.deepEqual(orderCurs(['PLN', 'EUR', 'UAH'], [{ code: 'UAH' }, { code: 'EUR' }]), ['UAH', 'EUR', 'PLN']);
});

test('old records migrate to kopiyky', () => {
  const a = migrateRecord({ id: 'a', amt: 5000, cur: 'UAH', r: 1, re: 1, cat: 'food', date: '2027-01-01', ts: 1 });
  assert.equal(a.v, 500000);
  const b = migrateRecord({ id: 'b', amt: 40, cur: 'EUR', rate: 48.5, cat: 'x', date: '2026-12-15' });
  assert.equal(b.v, 4000); assert.equal(b.cur, 'EUR');
  assert.equal(b.type, 'exp');
  const f = migrateRecord({ id: 'f', type: 'fx', a: 100, ac: 'EUR', b: 4850.5, bc: 'UAH', date: '2027-01-01' });
  assert.equal(f.b, 485050);
  assert.equal(validateRecord(a), null); assert.equal(validateRecord(f), null);
  const adj = migrateRecord({ id: 'j', type: 'adj', amt: -12.3, cur: 'UAH', r: 1, re: 48, date: '2027-01-01' });
  assert.equal(adj.v, -1230); assert.equal(validateRecord(adj), null);
});

test('validateRecord catches broken records', () => {
  const good = { id: 'x', type: 'exp', v: 100, cur: 'UAH', cat: 'food', date: '2027-01-01', s: 2 };
  assert.equal(validateRecord(good), null);
  assert.ok(validateRecord({ ...good, date: 20270101 }));
  assert.ok(validateRecord({ ...good, date: '2027-02-30' }));
  assert.ok(validateRecord({ ...good, v: NaN }));
  assert.ok(validateRecord({ ...good, v: 1.5 }));
  assert.ok(validateRecord({ ...good, cur: 'euro' }));
  assert.ok(validateRecord({ id: 'f', type: 'fx', a: 1, ac: 'EUR', b: 1, bc: 'EUR', date: '2027-01-01' }));
});

test('integer sums have no −0', () => {
  const v = [30, -10, -20].reduce((a, b) => a + b, 0);
  assert.equal(v, 0);
  assert.equal(fmtMoney(v, '€'), '0\u00a0€'); // number and symbol never split
});

test('fmtMoney', () => {
  assert.equal(fmtMoney(123450, '₴', { exact: true }).replace(/\s/g, ' '), '1 234,50 ₴');
  assert.equal(fmtMoney(123450, '₴').replace(/\s/g, ' '), '1 235 ₴');
  assert.equal(fmtMoney(12500000, '₴', { compact: true }).replace(/\s/g, ' '), '125 тис. ₴');
  assert.equal(fmtMoney(-5000, '€').replace(/\s/g, ' '), '−50 €');
});

test('fxRateText uses one direction', () => {
  const sym = c => ({ UAH: '₴', EUR: '€' })[c];
  assert.equal(fxRateText(10000, 'EUR', 485000, 'UAH', sym), '1 € = 48,5 ₴');
  assert.equal(fxRateText(485000, 'UAH', 10000, 'EUR', sym), '1 € = 48,5 ₴');
});

test('forecast ignores one big purchase', () => {
  assert.equal(forecast(110000, 100000, 5, 30), 110000 + Math.round(10000 / 5 * 25));
  assert.equal(forecast(1000, 1000, 1, 30), null);
});

test('dates and plurals', () => {
  assert.ok(isValidDate('2024-02-29')); assert.ok(!isValidDate('2023-02-29'));
  assert.equal(plural(1, 'день', 'дні', 'днів'), 'день'); assert.equal(plural(3, 'день', 'дні', 'днів'), 'дні');
  assert.equal(plural(11, 'день', 'дні', 'днів'), 'днів'); assert.equal(plural(22, 'день', 'дні', 'днів'), 'дні');
});

test('payment method is checked', () => {
  const x = { id: 'x', type: 'exp', v: 100, cur: 'UAH', cat: 'food', date: '2027-01-01', s: 2 };
  assert.equal(validateRecord({ ...x, pm: 'card' }), null);
  assert.equal(validateRecord({ ...x, pm: 'cash' }), null);
  assert.equal(validateRecord(x), null); // old records have no method
  assert.ok(validateRecord({ ...x, pm: 'crypto' }));
});
