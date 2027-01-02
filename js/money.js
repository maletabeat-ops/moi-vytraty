// Pure money logic: no DOM, no storage. Covered by tests/money.test.mjs.
//
// Amounts are stored as integers in minor units (kopiyky / cents), so sums are exact.
// Currencies are never converted or added together: spending in UAH and in EUR is
// always shown separately. An exchange record keeps its own two amounts.

export const SCHEMA = 2;
export const PAY = { card: 'Картка', cash: 'Готівка' }; // card or cash: how it was paid / where the money is
export const MAX_MINOR = 1e12; // 10 billion in major units

// ---------- parsing ----------

const RE_PLAIN = /^\d+(?:[.,]\d{1,2})?$/;          // 1234  1234,5  1234.50
// Thousands groups only when there are two separators, so "12,345" is never read as 12 345.
const RE_DOT_GROUPS = /^\d{1,3}(?:(?:\.\d{3}){2,}(?:,\d{1,2})?|(?:\.\d{3})+,\d{1,2})$/;   // 1.234.567  1.234,50
const RE_COMMA_GROUPS = /^\d{1,3}(?:(?:,\d{3}){2,}(?:\.\d{1,2})?|(?:,\d{3})+\.\d{1,2})$/; // 1,234,567  1,234.50

/**
 * Strictly parse a money amount typed by a person.
 * Returns {ok:true, v} with v in minor units, or {ok:false, error} with a message in Ukrainian.
 */
export function parseAmount(input, { allowNegative = false, allowZero = false } = {}) {
  let t = String(input ?? '').replace(/[\s\u00a0\u202f'’]/g, '');
  if (!t) return { ok: false, error: 'Введи суму' };
  let sign = 1;
  if (/^[-−–]/.test(t)) {
    if (!allowNegative) return { ok: false, error: 'Сума не може бути від’ємною' };
    sign = -1;
    t = t.slice(1);
  } else if (t[0] === '+') t = t.slice(1);
  let normalized;
  if (RE_PLAIN.test(t)) normalized = t.replace(',', '.');
  else if (RE_DOT_GROUPS.test(t)) normalized = t.replace(/\./g, '').replace(',', '.');
  else if (RE_COMMA_GROUPS.test(t)) normalized = t.replace(/,/g, '');
  else if (/^\d+[.,]\d{3,}$/.test(t)) return { ok: false, error: 'Не більше 2 знаків після коми. Для тисяч пиши без розділювача: 12345' };
  else return { ok: false, error: 'Незрозуміла сума. Приклад: 150 або 35,50' };
  const [int, frac = ''] = normalized.split('.');
  const v = Number(int) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(v) || v > MAX_MINOR) return { ok: false, error: 'Занадто велика сума' };
  if (v === 0 && !allowZero) return { ok: false, error: 'Сума має бути більша за 0' };
  return { ok: true, v: sign * v };
}

// ---------- formatting ----------

const nf = new Map();
function numberFormat(opts) {
  const k = JSON.stringify(opts);
  if (!nf.has(k)) nf.set(k, new Intl.NumberFormat('uk-UA', opts));
  return nf.get(k);
}

/**
 * Format minor units. exact: always keep kopiyky if there are any;
 * otherwise whole amounts of 100+ drop them. compact: "125 тис." for big numbers.
 */
export function fmtMoney(v, sym, { exact = false, compact = false, sign = false } = {}) {
  if (v == null) return '—';
  const neg = v < 0, a = Math.abs(v) / 100;
  let s;
  if (compact && a >= 10000) s = numberFormat({ notation: 'compact', maximumFractionDigits: a >= 100000 ? 0 : 1 }).format(a);
  else {
    const hasFrac = Math.abs(v) % 100 !== 0;
    const d = exact ? (hasFrac ? 2 : 0) : (a >= 100 ? 0 : (hasFrac ? 2 : 0));
    s = numberFormat({ minimumFractionDigits: d, maximumFractionDigits: d }).format(a);
  }
  return (neg ? '−' : sign ? '+' : '') + s + '\u00a0' + sym; // the symbol never wraps away from the number
}

/**
 * Exchange rate text, always in the same direction:
 * if one side is UAH → "1 € = 48,5 ₴"; otherwise "1 <given> = x <received>".
 */
export function fxRateText(a, ac, b, bc, sym) {
  if (!(a > 0 && b > 0)) return '';
  let one, other, r;
  if (ac === 'UAH') { one = bc; other = ac; r = a / b; }
  else if (bc === 'UAH') { one = ac; other = bc; r = b / a; }
  else { one = ac; other = bc; r = b / a; }
  return '1 ' + sym(one) + ' = ' + numberFormat({ maximumFractionDigits: r < 1 ? 4 : 2 }).format(r) + ' ' + sym(other);
}

export const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 10, b = Math.abs(n) % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};

// ---------- dates ----------

export const pad = n => String(n).padStart(2, '0');
export const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(y, m - 1, d);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d && y >= 1990 && y <= 2200;
}
export const monthKey = (y, m) => y + '-' + pad(m + 1);
export function nextMonth(key) {
  let [y, m] = key.split('-').map(Number);
  m++; if (m > 12) { m = 1; y++; }
  return y + '-' + pad(m);
}
export const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();

// ---------- forecast ----------

/**
 * Month forecast that one big purchase can't inflate:
 * spent so far + (spent without the largest purchase) / days passed × days left.
 */
export function forecast(spent, largest, passed, days) {
  if (passed < 3 || passed >= days) return null;
  return spent + Math.round((spent - largest) / passed * (days - passed));
}

// ---------- migration & validation ----------

const TYPES = ['exp', 'inc', 'fx', 'adj', 'mv']; // mv: money moved between card and cash
const toMinor = n => Math.round(Number(n) * 100);

/** Bring any older record to schema 2. Returns a new object. */
export function migrateRecord(x) {
  if (!x || typeof x !== 'object') return x;
  if (x.s === SCHEMA) return x;
  const y = { id: x.id, type: x.type || 'exp', date: x.date, note: x.note || '', ts: x.ts || 0, s: SCHEMA };
  if (y.type === 'fx') {
    Object.assign(y, { a: toMinor(x.a), ac: x.ac, b: toMinor(x.b), bc: x.bc });
    return y;
  }
  y.v = toMinor(x.amt);
  y.cur = x.cur;
  if (x.cat) y.cat = x.cat;
  // Older versions kept exchange rates in each record; they are not needed any more.
  return y;
}

/** Returns null if the record is valid, else a short reason. Expects schema 2. */
export function validateRecord(x) {
  if (!x || typeof x !== 'object') return 'не обʼєкт';
  if (typeof x.id !== 'string' || !x.id || x.id.length > 80) return 'немає id';
  if (!TYPES.includes(x.type)) return 'невідомий тип';
  if (!isValidDate(x.date)) return 'неправильна дата';
  if (x.note != null && typeof x.note !== 'string') return 'неправильна нотатка';
  const code = c => typeof c === 'string' && /^[A-Z]{3}$/.test(c);
  if (x.type === 'fx') {
    if (!Number.isSafeInteger(x.a) || x.a <= 0 || !Number.isSafeInteger(x.b) || x.b <= 0) return 'неправильна сума обміну';
    if (!code(x.ac) || !code(x.bc) || x.ac === x.bc) return 'неправильні валюти обміну';
    return x.pm != null && !PAY[x.pm] ? 'невідомий спосіб оплати' : null;
  }
  if (x.pm != null && !PAY[x.pm]) return 'невідомий спосіб оплати';
  if (!Number.isSafeInteger(x.v) || Math.abs(x.v) > MAX_MINOR) return 'неправильна сума';
  if (x.type !== 'adj' && x.v <= 0) return 'сума має бути більша за 0';
  if (!code(x.cur)) return 'неправильна валюта';
  if (x.type === 'mv') return PAY[x.from] && PAY[x.to] && x.from !== x.to ? null : 'неправильний переказ';
  if (x.type !== 'adj' && (typeof x.cat !== 'string' || !x.cat)) return 'немає категорії';
  return null;
}

/** Sum record amounts per currency into a Map(cur → minor units). */
export function sumByCur(list, get = x => x.v, cur = x => x.cur) {
  const m = new Map();
  for (const x of list) m.set(cur(x), (m.get(cur(x)) || 0) + get(x));
  return m;
}

/** Sort currency codes in the order of the settings list, unknown ones last. */
export function orderCurs(codes, curs) {
  const idx = c => { const i = curs.findIndex(x => x.code === c); return i < 0 ? 999 : i; };
  return [...codes].sort((a, b) => idx(a) - idx(b) || a.localeCompare(b));
}
