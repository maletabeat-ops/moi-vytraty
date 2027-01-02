// State, persistence and backup logic. The pure parts are covered by tests/store.test.mjs.
import { SCHEMA, migrateRecord, validateRecord, pad, nextMonth, isValidDate, daysIn } from './money.js';

export const K_SETTINGS = 'vyt_s', K_RECORDS = 'vyt_e', K_BACKUP = 'vyt_lastbk', K_RESCUE = 'vyt_rescue';

const cat = (id, name, emo, color) => ({ id, name, emo, color });
export const DEF_CATS = [
  cat('food', 'Продукти', '🛒', '#ff8fab'), cat('cafe', 'Кафе та кава', '☕', '#c98b6b'), cat('beauty', 'Краса', '💅', '#ff4f8b'),
  cat('clothes', 'Одяг', '👗', '#b98cff'), cat('home', 'Дім', '🏠', '#7cc6b4'), cat('transport', 'Транспорт', '🚕', '#ffb347'),
  cat('health', 'Здоровʼя', '💊', '#6fa8ff'), cat('fun', 'Розваги', '🎀', '#f06fc5'), cat('gifts', 'Подарунки', '🎁', '#e05a5a'), cat('other', 'Інше', '✨', '#a0a0c0')];
export const DEF_ICATS = [
  cat('salary', 'Зарплата', '💼', '#22a883'), cat('side', 'Підробіток', '💻', '#5fb3d6'), cat('gift_in', 'Подарували', '💝', '#ff8fab'),
  cat('cashback', 'Кешбек', '💳', '#b98cff'), cat('other_in', 'Інше', '🌸', '#a0a0c0')];
export const PRESET = { USD: '$', PLN: 'zł', CZK: 'Kč', GBP: '£', CHF: 'Fr', HUF: 'Ft', RON: 'lei', SEK: 'kr', NOK: 'kr', DKK: 'kr', TRY: '₺', MDL: 'L', BGN: 'лв', CAD: 'C$', AED: 'AED', GEL: '₾', JPY: '¥', EUR: '€' };

export function defaultSettings() {
  return {
    v: SCHEMA,
    cats: DEF_CATS.map(c => ({ ...c })), icats: DEF_ICATS.map(c => ({ ...c })),
    curs: [{ code: 'UAH', sym: '₴' }, { code: 'EUR', sym: '€' }],
    budget: 0, bcur: 'UAH', disp: 'ALL', per: 'm', lastCur: {}, rules: []
  };
}

const okColor = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
let bcurOf = 'UAH'; // older limits had no currency: they were in the budget currency
function cleanCat(c, i) {
  if (!c || typeof c !== 'object') return null;
  const o = {
    id: typeof c.id === 'string' && c.id ? c.id.slice(0, 40) : 'c' + i,
    name: String(c.name ?? 'Категорія').slice(0, 30) || 'Категорія',
    emo: String(c.emo ?? '✨').slice(0, 8) || '✨',
    color: okColor(c.color) ? c.color : '#a0a0c0'
  };
  if (Number.isSafeInteger(c.limit) && c.limit > 0) { o.limit = c.limit; o.lcur = /^[A-Z]{3}$/.test(c.lcur) ? c.lcur : (bcurOf || 'UAH'); }
  if (c.archived) o.archived = true;
  return o;
}

/** Normalise settings of any older version into schema 2. Never throws. */
export function migrateSettings(raw) {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const S = { ...d, ...raw };
  const old = raw.v !== SCHEMA;
  bcurOf = typeof raw.bcur === 'string' ? raw.bcur : 'UAH';
  S.cats = Array.isArray(raw.cats) && raw.cats.length ? raw.cats.map(cleanCat).filter(Boolean) : d.cats;
  S.icats = Array.isArray(raw.icats) && raw.icats.length ? raw.icats.map(cleanCat).filter(Boolean) : d.icats;
  if (!S.cats.length) S.cats = d.cats;
  if (!S.icats.length) S.icats = d.icats;
  let curs = Array.isArray(raw.curs) ? raw.curs.filter(c => c && /^[A-Z]{3}$/.test(c.code)) : null;
  if (!curs || !curs.length) curs = [{ code: 'UAH' }, { code: 'EUR' }];
  curs = curs.map(c => ({ code: c.code, sym: String(c.sym || (c.code === 'UAH' ? '₴' : PRESET[c.code]) || c.code).slice(0, 5) }));
  if (!curs.some(c => c.code === 'UAH')) curs.unshift({ code: 'UAH', sym: '₴' });
  S.curs = curs.filter((c, i) => curs.findIndex(x => x.code === c.code) === i);
  if (old) S.budget = raw.budget > 0 ? Math.round(raw.budget * 100) : 0;
  else S.budget = Number.isSafeInteger(raw.budget) && raw.budget > 0 ? raw.budget : 0;
  // Earlier versions converted everything into one currency; now "all currencies" is the default.
  if (old || (S.disp !== 'ALL' && !S.curs.some(c => c.code === S.disp))) S.disp = 'ALL';
  if (!S.curs.some(c => c.code === S.bcur)) { S.bcur = 'UAH'; S.budget = 0; }
  for (const c of S.cats) if (c.lcur && !S.curs.some(x => x.code === c.lcur)) { delete c.limit; delete c.lcur; }
  if (typeof S.lastPm !== 'object' || !S.lastPm) S.lastPm = S.lastPm === 'cash' ? { exp: 'cash' } : {};
  if (!['m', 'y'].includes(S.per)) S.per = 'm';
  S.lastCur = raw.lastCur && typeof raw.lastCur === 'object' ? { ...raw.lastCur } : {};
  S.rules = Array.isArray(raw.rules) ? raw.rules.filter(validRule) : [];
  delete S.rate; delete S.known;
  S.v = SCHEMA;
  return S;
}

function validRule(r) {
  return r && typeof r.id === 'string' && ['exp', 'inc'].includes(r.type) && (r.pm == null || ['card', 'cash'].includes(r.pm)) && Number.isSafeInteger(r.v) && r.v > 0 &&
    /^[A-Z]{3}$/.test(r.cur) && typeof r.cat === 'string' && r.day >= 1 && r.day <= 31 && /^\d{4}-\d{2}$/.test(r.last);
}

// ---------- recurring payments ----------

/**
 * Records that recurring rules should have made up to `today`.
 * Ids are deterministic (rule + month), so running this twice, or in two tabs, never duplicates.
 */
export function dueRecurring(S, today) {
  const cur = today.getFullYear() + '-' + pad(today.getMonth() + 1);
  const out = [], updates = {};
  for (const r of S.rules) {
    let m = r.last;
    for (let guard = 0; guard < 240; guard++) {
      const n = nextMonth(m);
      if (n > cur) break;
      const [y, mo] = n.split('-').map(Number);
      const day = Math.min(r.day, daysIn(y, mo - 1));
      if (n === cur && day > today.getDate()) break;
      out.push({ id: 'r_' + r.id + '_' + n.replace('-', ''), type: r.type, v: r.v, cur: r.cur, cat: r.cat, note: r.note || '', ...(r.pm ? { pm: r.pm } : {}),
        date: n + '-' + pad(day), ts: Date.now(), rule: r.id, s: SCHEMA });
      m = n;
    }
    if (m !== r.last) updates[r.id] = m;
  }
  return { records: out, updates };
}

// ---------- backup ----------

/**
 * Check a backup file completely before anything is changed.
 * Returns {ok:false, error} or {ok:true, settings, records, stats} where stats compare it with the current data.
 */
export function planRestore(text, currentRecords) {
  let d;
  try { d = JSON.parse(text); } catch { return { ok: false, error: 'Файл пошкоджений або це не файл копії' }; }
  if (!d || typeof d !== 'object' || !Array.isArray(d.E)) return { ok: false, error: 'Це не файл копії «Мої витрати»' };
  const records = [];
  const seen = new Set();
  for (let i = 0; i < d.E.length; i++) {
    const x = migrateRecord(d.E[i]);
    const why = validateRecord(x);
    if (why) return { ok: false, error: 'Запис №' + (i + 1) + ' пошкоджений (' + why + '). Нічого не змінено.' };
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    records.push(x);
  }
  const settings = d.S ? migrateSettings(d.S) : null;
  const have = new Map(currentRecords.map(x => [x.id, x]));
  let added = 0, changed = 0;
  for (const x of records) {
    const h = have.get(x.id);
    if (!h) added++;
    else if (JSON.stringify(h) !== JSON.stringify(x)) changed++;
  }
  const onlyHere = currentRecords.filter(x => !seen.has(x.id)).length;
  return { ok: true, settings, records, saved: typeof d.saved === 'string' ? d.saved : null, stats: { total: records.length, added, changed, onlyHere } };
}

/**
 * Apply a checked plan. 'replace': the file replaces everything.
 * 'merge': add missing records and recurring payments; take the budget and category limits
 * from the file only where this device has none. Nothing already here is overwritten.
 */
export function applyRestore(plan, mode, S, E) {
  if (mode === 'replace') return { S: plan.settings || S, E: plan.records.slice() };
  const have = new Set(E.map(x => x.id));
  const add = plan.records.filter(x => !have.has(x.id));
  const S2 = structuredCloneSafe(S);
  const F = plan.settings;
  if (F) {
    const rules = F.rules.filter(r => !S2.rules.some(x => x.id === r.id));
    S2.rules.push(...rules.map(r => ({ ...r })));
    const needCat = id => add.some(x => x.cat === id) || rules.some(r => r.cat === id);
    const needCur = c => add.some(x => x.cur === c || x.ac === c || x.bc === c) || rules.some(r => r.cur === c) || F.cats.some(k => k.limit && k.lcur === c) || (!S2.budget && F.budget && F.bcur === c);
    for (const c of F.curs) if (!S2.curs.some(x => x.code === c.code) && needCur(c.code)) S2.curs.push({ ...c });
    for (const key of ['cats', 'icats']) for (const c of F[key]) {
      const mine = S2[key].find(x => x.id === c.id);
      if (!mine) { if (needCat(c.id) || c.limit) S2[key].push({ ...c }); }
      else if (!mine.limit && c.limit) { mine.limit = c.limit; mine.lcur = c.lcur; }
    }
    if (!S2.budget && F.budget) { S2.budget = F.budget; S2.bcur = F.bcur; }
  }
  return { S: S2, E: E.concat(add) };
}

const structuredCloneSafe = o => JSON.parse(JSON.stringify(o));

// ---------- localStorage (browser only) ----------

/**
 * Read saved data. Never throws. Anything that cannot be read is reported, not dropped:
 * error = storage itself is unavailable; damaged = true when settings, the record list or
 * single records could not be read (rawS/rawE then hold the original text to keep aside).
 */
export function loadLocal(ls = globalThis.localStorage) {
  let S = defaultSettings(), E = [], rawS = null, rawE = null, damaged = false;
  try { rawS = ls.getItem(K_SETTINGS); rawE = ls.getItem(K_RECORDS); }
  catch (error) { return { S, E, error, damaged }; }
  try { S = migrateSettings(JSON.parse(rawS || 'null')); } catch { damaged = true; }
  try {
    const raw = JSON.parse(rawE || '[]');
    if (!Array.isArray(raw)) throw new Error('not a list');
    for (const r of raw) {
      let x = null;
      try { x = migrateRecord(r); } catch { /* counted below */ }
      if (x && !validateRecord(x)) E.push(x); else damaged = true;
    }
  } catch { damaged = true; }
  return { S, E, error: null, damaged, rawS, rawE };
}

/** Save both keys. Returns true on success; false if storage is missing or full. */
export function saveLocal(S, E, ls = globalThis.localStorage) {
  try {
    ls.setItem(K_RECORDS, JSON.stringify(E));
    ls.setItem(K_SETTINGS, JSON.stringify(S));
    return true;
  } catch { return false; }
}

export { isValidDate };
