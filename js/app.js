// UI of «Мої витрати». Money rules live in money.js, storage in store.js.
import { parseAmount, fmtMoney, fxRateText, plural, pad, ymd, isValidDate, monthKey, daysIn, forecast, sumByCur, orderCurs, migrateRecord, validateRecord, SCHEMA, PAY } from './money.js';
import { loadLocal, saveLocal, migrateSettings, planRestore, applyRestore, dueRecurring, PRESET, K_SETTINGS, K_RECORDS, K_BACKUP, K_RESCUE } from './store.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const MON = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру'];
const MON_GEN = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const MON_LOC = ['січні', 'лютому', 'березні', 'квітні', 'травні', 'червні', 'липні', 'серпні', 'вересні', 'жовтні', 'листопаді', 'грудні'];
const DAYS = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'Пʼятниця', 'Субота', 'Неділя'];
const EMOJIS = ['🛒', '☕', '💅', '👗', '🏠', '🚕', '💊', '🎀', '🎁', '✨', '🍓', '🍰', '📚', '✈️', '🐱', '💄', '👠', '🌸', '📱', '💡', '🏋️', '🎬', '💐', '🧴', '🍷', '🐶', '🎓', '💳', '💼', '💻', '💝', '💰', '🏦', '🚗', '🧾', '🎮', '🧸', '🍕'];
const inClaude = !!window.claude;

// ---------- state ----------
const boot = loadLocal();
let { S, E } = boot;
// Damaged data is kept aside before anything can overwrite it.
if (boot.damaged && !read(K_RESCUE)) write(K_RESCUE, JSON.stringify({ at: new Date().toISOString(), settings: boot.rawS, records: boot.rawE }));
let unsaved = false;           // last save failed: memory holds changes storage does not
let sync = null;               // Claude account sync, only inside claude.ai
let now = new Date();
let view = { y: now.getFullYear(), m: now.getMonth() };
let page = read('vyt_view') || 'rec';
let ftype = 'exp', fcur = startCur('exp'), fxa = 'EUR', fxb = 'UAH', cat = null, icat = null, fpm = pmFor('exp');
let lf = 'all', catFilter = null, pmFilter = null, curFilter = null, balPm = 'card', mdir = 'card', mcur = 'UAH', ruleEdit = null, ctab = 'cats', shown = 200, editId = null, balCur = null, catEdit = null;

function read(k) { try { return localStorage.getItem(k); } catch { return null; } }
function write(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
/** Currency for a new record: the one picked at the top wins over the one used last time. */
function startCur(t) { const c = S.disp !== 'ALL' ? S.disp : S.lastCur?.[t] || 'UAH'; return S.curs.some(x => x.code === c) ? c : 'UAH'; }
function pmFor(t) { return S.lastPm?.[t] || (t === 'fx' ? 'cash' : 'card'); }
/** Has this record already happened? Records dated in the future are plans. */
const past = x => x.date <= ymd(now);

const curOf = c => S.curs.find(x => x.code === c);
const sym = c => curOf(c)?.sym || (c === 'UAH' ? '₴' : PRESET[c]) || c;
const fm = (v, c, o) => fmtMoney(v, sym(c), o);
const allCats = () => [...S.cats, ...S.icats];
const catOf = id => allCats().find(c => c.id === id) || { id, name: 'Без категорії', emo: '•', color: '#a0a0c0' };
const exps = a => a.filter(x => x.type === 'exp');
const incs = a => a.filter(x => x.type === 'inc');
const isMonth = () => S.per === 'm';
const pKey = (v = view) => isMonth() ? monthKey(v.y, v.m) : String(v.y);
const inPeriod = (x, k = pKey()) => x.date.startsWith(k);
/** Does a record belong to the currency picked at the top? */
const inDisp = x => S.disp === 'ALL' || (x.type === 'fx' ? x.ac === S.disp || x.bc === S.disp : x.cur === S.disp);
const P = () => E.filter(x => inPeriod(x) && inDisp(x));
/** Currencies to show as separate blocks. */
const showCurs = list => S.disp === 'ALL' ? orderCurs(new Set(list.map(x => x.cur)), S.curs) : [S.disp];
/** "5 000 ₴ · 120 €" — currencies side by side, never added together. */
function moneyLine(map, o = {}) {
  const ks = orderCurs([...map.keys()].filter(k => map.get(k)), S.curs);
  if (!ks.length) return o.empty ?? '—';
  return ks.map(k => fm(o.neg ? -map.get(k) : map.get(k), k, o)).join(o.sep ?? ' · ');
}
const isCurMonth = () => view.y === now.getFullYear() && view.m === now.getMonth();
const isFuture = () => isMonth() ? (view.y > now.getFullYear() || (view.y === now.getFullYear() && view.m > now.getMonth())) : view.y > now.getFullYear();
/** Days of the viewed month that already happened. */
function daysPassed() { const n = daysIn(view.y, view.m); return isFuture() ? 0 : isCurMonth() ? now.getDate() : n; }
/** Months of the viewed year to average over: from the first record in that year to now (or December). */
function monthsSpan(list) {
  if (isFuture() || !list.length) return 0;
  const first = Math.min(...list.map(x => +x.date.slice(5, 7)));
  const last = view.y === now.getFullYear() ? now.getMonth() + 1 : 12;
  return Math.max(1, last - first + 1);
}

// ---------- saving ----------
/**
 * Change data safely: re-read what other tabs saved, apply fn, save, and report failures.
 * fn returns {put:[records], del:[ids], settings:true} so the account sync knows what changed.
 */
function mutate(fn, msg, undo) {
  // Pick up what other tabs saved, unless our own last save failed (then memory is newer).
  if (!sync && !unsaved) { const f = loadLocal(); if (!f.error && !f.damaged) { S = f.S; E = f.E; } }
  const ch = fn() || {};
  const ok = saveLocal(S, E);
  unsaved = !ok;
  $('warn').hidden = ok;
  if (sync) { ch.put?.forEach(sync.put); ch.del?.forEach(sync.del); if (ch.settings) sync.settings(S); }
  renderAll();
  if (!ok) toast('Не збережено на пристрої! Збережи копію у файл.', null, true);
  else if (msg) toast(msg, undo);
  return ok;
}

// ---------- header ----------
function renderHeader() {
  $('pname').textContent = isMonth() ? new Date(view.y, view.m, 1).toLocaleDateString('uk-UA', { month: 'long', year: 'numeric' }).replace(' р.', '') : view.y + ' рік';
  for (const b of $('pseg').children) b.setAttribute('aria-pressed', b.dataset.p === S.per);
  $('dseg').innerHTML = [{ code: 'ALL', label: 'Усі валюти' }, ...S.curs.map(c => ({ code: c.code, label: c.sym + ' ' + c.code }))]
    .map(c => '<button type="button" data-d="' + esc(c.code) + '" aria-pressed="' + (c.code === S.disp) + '">' + esc(c.label) + '</button>').join('');
  const A = P(), X = exps(A), I = incs(A), spent = sumByCur(X);
  $('toNow').hidden = isMonth() ? isCurMonth() : view.y === now.getFullYear();
  $('tlbl').textContent = isMonth() ? 'Витрачено за місяць' : 'Витрачено за рік';
  const C = showCurs(X);
  const lines = (S.disp === 'ALL' ? C : [S.disp]).map(c => fm(spent.get(c) || 0, c));
  if (!lines.length) lines.push(fm(0, 'UAH'));
  const t = $('total');
  t.className = 'totals' + (lines.length > 1 ? ' multi' : '');
  t.innerHTML = lines.map(l => '<div>' + esc(l) + '</div>').join('');
  const fut = X.filter(x => !past(x));
  $('plan').textContent = fut.length ? 'З них заплановано наперед: ' + moneyLine(sumByCur(fut)) : '';
  $('cmp').textContent = compareText(C, sumByCur(X.filter(past)));
  $('hInc').textContent = moneyLine(sumByCur(I), { compact: true, sep: '\n' });
  $('hInc').title = moneyLine(sumByCur(I));
  // earned minus spent, per currency; a minus means more was spent than earned
  const net = sumByCur(I); for (const [k, v] of spent) net.set(k, (net.get(k) || 0) - v);
  const nk = orderCurs([...net.keys()], S.curs).filter(k => S.disp === 'ALL' || k === S.disp);
  $('hLeft').innerHTML = nk.length ? nk.map(k => '<span class="' + (net.get(k) < 0 ? 'minus' : '') + '">' + esc(net.get(k) ? fm(net.get(k), k, { compact: true, sign: true }) : fm(0, k)) + '</span>').join('\n') : '—';
  $('hLeft').title = nk.map(k => fm(net.get(k), k, { sign: true })).join(' · ');
  // what is left of the budget per remaining day (today included)
  const showBudget = isMonth() && S.budget > 0 && (S.disp === 'ALL' || S.disp === S.bcur);
  const daysLeft = daysIn(view.y, view.m) - now.getDate() + 1;
  const left = S.budget - (spent.get(S.bcur) || 0);
  $('hDayBox').hidden = !(showBudget && isCurMonth());
  $('hDay').textContent = fm(Math.max(0, Math.floor(left / daysLeft)), S.bcur, { compact: true });
  const bb = $('budgetBox');
  if (showBudget) {
    const s = spent.get(S.bcur) || 0, p = s / S.budget;
    bb.innerHTML = '<div class="bar' + (p > 1 ? ' over' : '') + '"><i style="width:' + Math.min(100, p * 100).toFixed(1) + '%"></i></div><p>' +
      esc(left >= 0 ? 'Бюджет: ще можна ' + fm(left, S.bcur) + ' з ' + fm(S.budget, S.bcur) : 'Бюджет у ' + sym(S.bcur) + ' перевищено на ' + fm(-left, S.bcur)) + '</p>';
  } else bb.innerHTML = '';
}

/** Compare with the same part of the previous month/year, per currency. */
function compareText(C, spent) {
  const pv = isMonth() ? (view.m ? { y: view.y, m: view.m - 1 } : { y: view.y - 1, m: 11 }) : { y: view.y - 1, m: 0 };
  const running = isMonth() ? isCurMonth() : view.y === now.getFullYear();
  const lim = running ? (isMonth() ? pad(now.getDate()) : pad(now.getMonth() + 1) + '-' + pad(now.getDate())) : null;
  const prev = sumByCur(exps(E.filter(x => inPeriod(x, pKey(pv)) && inDisp(x) && (!lim || (isMonth() ? x.date.slice(8, 10) <= lim : x.date.slice(5, 10) <= lim)))));
  const when = isMonth() ? (running ? 'за ті самі дні ' + MON_GEN[pv.m] : 'у ' + MON_LOC[pv.m]) : (running ? 'за той самий час торік' : 'торік');
  const to = isMonth() ? (running ? 'До тих самих днів ' + MON_GEN[pv.m] : 'До ' + MON_GEN[pv.m]) : (running ? 'До того самого часу торік' : 'До минулого року');
  const parts = [];
  for (const c of C) {
    const a = spent.get(c) || 0, b = prev.get(c) || 0;
    if (!a || !b) continue;
    const d = Math.round((a / b - 1) * 100);
    parts.push({ c, d });
  }
  if (!parts.length) return '';
  if (parts.length === 1 && C.length === 1) {
    const { d } = parts[0];
    return d < 0 ? 'На ' + -d + '% менше, ніж ' + when + ' ♥' : d > 0 ? 'На ' + d + '% більше, ніж ' + when : 'Так само, як ' + when;
  }
  return to + ': ' + parts.map(p => sym(p.c) + ' ' + (p.d > 0 ? '+' + p.d + '%' : p.d < 0 ? '−' + -p.d + '%' : 'без змін')).join(', ');
}

// ---------- form ----------
function usage() {
  const since = new Date(now); since.setDate(since.getDate() - 90);
  const s = ymd(since), u = {};
  for (const x of E) if (x.cat && x.date >= s) u[x.cat] = (u[x.cat] || 0) + 1;
  return u;
}
const curBtns = sel => S.curs.map(c => '<button type="button" data-c="' + esc(c.code) + '" aria-pressed="' + (c.code === sel) + '">' + esc(c.sym + ' ' + c.code) + '</button>').join('');
function renderForm() {
  for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.t === ftype);
  $('fMain').hidden = ftype === 'fx'; $('fFx').hidden = ftype !== 'fx';
  if (!curOf(fcur)) fcur = 'UAH';
  if (!curOf(fxa)) fxa = S.curs.find(c => c.code !== 'UAH')?.code || 'UAH';
  if (!curOf(fxb) || fxb === fxa) fxb = S.curs.find(c => c.code !== fxa)?.code || 'UAH';
  $('fCur').innerHTML = curBtns(fcur); $('fxAc').innerHTML = curBtns(fxa); $('fxBc').innerHTML = curBtns(fxb);
  const u = usage();
  const list = (ftype === 'inc' ? S.icats : S.cats).filter(c => !c.archived).map((c, i) => ({ c, i })).sort((a, b) => (u[b.c.id] || 0) - (u[a.c.id] || 0) || a.i - b.i).map(o => o.c);
  let sel = ftype === 'inc' ? icat : cat;
  if (!list.some(c => c.id === sel)) { sel = list[0]?.id; if (ftype === 'inc') icat = sel; else cat = sel; }
  $('chips').innerHTML = list.map(c => '<button type="button" class="chip" data-id="' + esc(c.id) + '" aria-pressed="' + (c.id === sel) + '"><i style="background:' + esc(c.color) + '40">' + esc(c.emo) + '</i>' + esc(c.name) + '</button>').join('') +
    '<button type="button" class="chip add" id="chipNew"><i>＋</i>Нова</button>';
  const selCat = list.find(c => c.id === sel);
  $('catRen').hidden = !selCat;
  if (selCat) $('catRen').textContent = '✏️ Перейменувати «' + selCat.name + '»';
  $('pmL').textContent = ftype === 'inc' ? 'Куди надійшли' : ftype === 'fx' ? 'Картка чи готівка' : 'Як платила';
  $('addT').textContent = ftype === 'inc' ? 'Новий дохід' : ftype === 'fx' ? 'Обмін валют' : 'Нова витрата';
  for (const p of $('pm').children) p.setAttribute('aria-pressed', p.dataset.pm === fpm);
  const b = $('submit');
  b.className = 'btn wide' + (ftype === 'inc' ? ' inc' : ftype === 'fx' ? ' fx' : '');
  b.textContent = ftype === 'inc' ? 'Додати дохід ♥' : ftype === 'fx' ? 'Записати обмін ⇄' : 'Додати витрату ♥';
  $('note').placeholder = ftype === 'inc' ? 'Напр., зарплата за грудень' : ftype === 'fx' ? 'Напр., обмінник на вокзалі' : 'Напр., кава з подругою';
  renderFormNote();
  renderDays();
}
/** "вчора", "позавчора", "14 січня" — how far the chosen day is from today. */
function dayWord(date) {
  const d = Math.round((new Date(ymd(now) + 'T12:00') - new Date(date + 'T12:00')) / 864e5);
  if (d === 0) return 'сьогодні';
  if (d === 1) return 'вчора';
  if (d === 2) return 'позавчора';
  return new Date(date + 'T12:00').toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', ...(date.slice(0, 4) !== String(now.getFullYear()) ? { year: 'numeric' } : {}) }).replace(/ р\.$/, '');
}
function renderDays() {
  const v = $('date').value, w = isValidDate(v) ? dayWord(v) : '';
  const n = { 'сьогодні': '0', 'вчора': '1', 'позавчора': '2' }[w];
  for (const b of $('days').children) b.classList.toggle('on', n ? b.dataset.day === n : b.dataset.day === 'pick' && !!w);
  for (const b of $('days').querySelectorAll('button')) b.setAttribute('aria-pressed', b.classList.contains('on'));
  $('dayPick').textContent = '📅 ' + (w && !n ? w : 'Інший день');
}
const dayTag = date => { const w = dayWord(date); return w === 'сьогодні' ? '' : ' · ' + w; };
function renderFormNote() {
  let t = '';
  if (ftype === 'fx') {
    const a = parseAmount($('fxA').value), b = parseAmount($('fxB').value);
    t = a.ok && b.ok ? 'Курс обміну: ' + fxRateText(a.v, fxa, b.v, fxb, sym)
      : 'Наприклад: віддала 100 €, отримала 4 850 ₴. У гаманці євро стане на 100 менше, а гривень на 4 850 більше. До витрат і доходів обмін не рахується.';
  }
  $('formNote').textContent = t;
}
function setErr(input, errEl, msg) {
  $(errEl).textContent = msg || '';
  if (input) $(input).setAttribute('aria-invalid', msg ? 'true' : 'false');
}

$('form').addEventListener('submit', async e => {
  e.preventDefault();
  const date = $('date').value;
  if (!isValidDate(date)) { toast('Обери дату', null, true); $('date').focus(); return; }
  const note = $('note').value.trim(), ts = Date.now(), pm = fpm, type = ftype;
  if (type === 'fx') {
    const a = parseAmount($('fxA').value), b = parseAmount($('fxB').value);
    if (!a.ok) { setErr('fxA', 'fxErr', 'Віддала: ' + a.error); $('fxA').focus(); return; }
    if (!b.ok) { setErr('fxB', 'fxErr', 'Отримала: ' + b.error); $('fxB').focus(); return; }
    if (fxa === fxb) { setErr(null, 'fxErr', 'Обери дві різні валюти'); return; }
    setErr('fxA', 'fxErr', ''); setErr('fxB', 'fxErr', '');
    const x = { id: rid(), type: 'fx', a: a.v, ac: fxa, b: b.v, bc: fxb, pm, date, note, ts, s: SCHEMA };
    mutate(() => { E.push(x); S.lastPm = { ...S.lastPm, fx: pm }; return { put: [x], settings: true }; }, 'Обмін: −' + fm(a.v, fxa, { exact: true }) + ' → +' + fm(b.v, fxb, { exact: true }) + dayTag(date));
    // the record is in memory even if saving failed, so the form is cleared either way (no double entry)
    $('fxA').value = ''; $('fxB').value = ''; afterAdd(date, x);
    return;
  }
  const p = parseAmount($('amount').value);
  if (!p.ok) { setErr('amount', 'amtErr', p.error); $('amount').focus(); return; }
  setErr('amount', 'amtErr', '');
  const inc = type === 'inc', c = inc ? icat : cat, cur = fcur;
  if (!c) { toast('Додай категорію в налаштуваннях', null, true); return; }
  const x = { id: rid(), type, v: p.v, cur, cat: c, pm, date, note, ts, s: SCHEMA };
  let rule = null, due = null, backfill = false;
  if ($('repeat').checked) {
    rule = { id: rid(), type, v: p.v, cur, cat: c, note, day: +date.slice(8, 10), last: date.slice(0, 7), pm };
    due = dueRecurring({ rules: [rule] }, now);
    const n = due.records.length;
    if (n) {
      const months = due.records.map(r => MON[+r.date.slice(5, 7) - 1]).join(', ');
      const ans = await ask({
        title: 'Додати пропущені місяці?',
        text: 'Платіж починається ' + new Date(date + 'T12:00').toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/ р\.$/, ' року') + '. Відтоді минуло ще ' + n + ' ' + plural(n, 'місяць', 'місяці', 'місяців') + ' (' + months + ').',
        buttons: [{ id: 'yes', label: 'Додати ще ' + n + ' ' + plural(n, 'запис', 'записи', 'записів'), kind: 'main' }, { id: 'no', label: 'Ні, лише цей і наступні' }, { id: 'cancel', label: 'Скасувати' }]
      });
      if (ans.id !== 'yes' && ans.id !== 'no') return;
      backfill = ans.id === 'yes';
    }
  }
  const extra = backfill ? due.records.length : 0;
  mutate(() => {
    E.push(x);
    S.lastCur = { ...S.lastCur, [type]: cur };
    S.lastPm = { ...S.lastPm, [type]: pm };
    const put = [x];
    if (rule) {
      S.rules.push(rule);
      x.rule = rule.id;
      if (due.records.length) {
        if (backfill) for (const r of due.records) if (!E.some(y => y.id === r.id)) { E.push(r); put.push(r); }
        rule.last = due.updates[rule.id];   // skipped months are not added later either
      }
    }
    return { put, settings: true };
  }, (inc ? 'Дохід +' : 'Додано ') + fm(p.v, cur, { exact: true }) + dayTag(date) + (extra ? ' і ще ' + extra + ' за пропущені місяці' : rule ? ' · щомісяця' : ''));
  $('amount').value = ''; $('repeat').checked = false; hearts(inc ? '✿' : '♥');
  afterAdd(date, x);
});
function afterAdd(date, x) {
  $('note').value = '';
  $('date').value = ymd(now);          // the next entry is for today again
  const [y, m] = date.split('-').map(Number);
  view = { y, m: isMonth() ? m - 1 : view.m };
  catFilter = pmFilter = curFilter = null;   // so the new record is visible in the list
  if (lf !== 'all' && lf !== x.type) lf = 'all';
  closeDlg($('dAdd'));
  renderAll();
  if (!inDisp(x)) toast('Записано в ' + (x.cur || x.ac) + ', а зараз показано лише ' + S.disp + '. Натисни «Усі валюти», щоб побачити.');
}
function applyDue(due, put) {
  const have = new Set(E.map(x => x.id));
  for (const r of due.records) if (!have.has(r.id)) { E.push(r); put.push(r); }
  for (const r of S.rules) if (due.updates[r.id]) r.last = due.updates[r.id];
}

// ---------- statistics ----------
const emptyHeart = m => '<div class="empty"><svg width="70" height="54" viewBox="0 0 80 60" aria-hidden="true"><path d="M40 52S12 36 12 20a13 13 0 0 1 28-6 13 13 0 0 1 28 6c0 16-28 32-28 32z" fill="var(--pink2)"/></svg>' + m + '</div>';
const curHead = (c, many) => many ? '<div class="curh"><span class="badge">' + esc(sym(c)) + '</span>' + esc(c === 'UAH' ? 'У гривнях' : c === 'EUR' ? 'В євро' : 'У ' + c) + '</div>' : '';
function groupBy(list) {
  const g = new Map();
  for (const x of list) { const o = g.get(x.cat) || { v: 0, n: 0 }; o.v += x.v; o.n++; g.set(x.cat, o); }
  return [...g].sort((a, b) => b[1].v - a[1].v);
}
function catRows(rows, c, clickable, withLimits) {
  const tot = rows.reduce((s, [, o]) => s + o.v, 0), top = rows[0][1].v;
  return rows.map(([k, o]) => {
    const ct = catOf(k), lim = withLimits && ct.limit;
    const over = lim && o.v > ct.limit;
    const info = o.n + ' ' + plural(o.n, 'запис', 'записи', 'записів') + ' · ' + Math.round(o.v / tot * 100) + '%' + (lim ? ' · ліміт ' + fm(ct.limit, c) : '');
    const w = lim ? Math.min(100, o.v / ct.limit * 100) : o.v / top * 100;
    const tag = clickable ? 'button type="button" data-cat="' + esc(k) + '" data-cur="' + esc(c) + '"' : 'div';
    return '<' + tag + ' class="r"><span>' + esc(ct.emo + ' ' + ct.name) + '</span><b>' + esc(fm(o.v, c)) + '</b><span class="t"><i style="width:' + w.toFixed(1) + '%;background:' + (over ? 'var(--bad)' : esc(ct.color)) + '"></i></span><small' + (over ? ' class="over"' : '') + '>' + esc(over ? 'Ліміт перевищено на ' + fm(o.v - ct.limit, c) + ' · ' + info : info) + '</small></' + (clickable ? 'button' : 'div') + '>';
  }).join('');
}
function donut(rows) {
  const tot = rows.reduce((s, [, o]) => s + o.v, 0), R = 58, C = 2 * Math.PI * R;
  let off = 0;
  const arcs = rows.map(([k, o]) => {
    const l = o.v / tot * C;
    const s = '<circle r="' + R + '" cx="80" cy="80" fill="none" stroke="' + esc(catOf(k).color) + '" stroke-width="24" stroke-dasharray="' + Math.max(0, l - (rows.length > 1 ? 2 : 0)).toFixed(2) + ' ' + C.toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 80 80)"/>';
    off += l; return s;
  }).join('');
  const top = catOf(rows[0][0]);
  return '<svg viewBox="0 0 160 160" role="img" aria-label="Кругова діаграма: найбільше ' + esc(top.name) + '"><circle r="' + R + '" cx="80" cy="80" fill="none" stroke="var(--soft)" stroke-width="24"/>' + arcs +
    '<text x="80" y="76" text-anchor="middle" font-size="26">' + esc(top.emo) + '</text><text x="80" y="100" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor">' + Math.round(rows[0][1].v / tot * 100) + '%</text></svg>';
}
function renderCats() {
  const X = exps(P()), C = showCurs(X), many = C.length > 1;
  const blocks = C.map(c => {
    const rows = groupBy(X.filter(x => x.cur === c));
    if (!rows.length) return '';
    const top = catOf(rows[0][0]);
    return curHead(c, many) + '<p style="margin:0 0 12px">Найбільше пішло на <b>' + esc(top.name.toLowerCase()) + '</b>: ' + esc(fm(rows[0][1].v, c)) + '</p><div class="donut">' + donut(rows) + '<div class="rows">' + catRows(rows, c, true, false) + '</div></div>';
  }).join('');
  $('cats').innerHTML = blocks || emptyHeart(isMonth() ? 'У цьому місяці ще немає витрат' : 'У цьому році ще немає витрат');
}
function renderLimits() {
  const L = S.cats.filter(c => c.limit && !c.archived && (S.disp === 'ALL' || c.lcur === S.disp));
  $('limCard').hidden = !isMonth() || !L.length;
  if ($('limCard').hidden) return;
  const X = exps(P());
  $('limits').innerHTML = '<div class="rows">' + L.map(c => {
    const s = X.filter(x => x.cat === c.id && x.cur === c.lcur).reduce((a, x) => a + x.v, 0), over = s > c.limit;
    const info = over ? 'Перевищено на ' + fm(s - c.limit, c.lcur) : s ? 'Ще можна ' + fm(c.limit - s, c.lcur) : 'Ще нічого не витрачено';
    return '<button type="button" class="r" data-cat="' + esc(c.id) + '" data-cur="' + esc(c.lcur) + '"><span>' + esc(c.emo + ' ' + c.name) + '</span><b>' + esc(fm(s, c.lcur) + ' з ' + fm(c.limit, c.lcur)) + '</b><span class="t"><i style="width:' + Math.min(100, s / c.limit * 100).toFixed(1) + '%;background:' + (over ? 'var(--bad)' : esc(c.color)) + '"></i></span><small' + (over ? ' class="over"' : '') + '>' + esc(info) + '</small></button>';
  }).join('') + '</div>';
}
function renderIncs() {
  const I = incs(P()), C = showCurs(I), many = C.length > 1;
  const blocks = C.map(c => { const rows = groupBy(I.filter(x => x.cur === c)); return rows.length ? curHead(c, many) + '<div class="rows">' + catRows(rows, c, true, false) + '</div>' : ''; }).join('');
  $('incs').innerHTML = blocks || emptyHeart('Доходів за цей період ще немає. Додай їх у вкладці «Дохід»');
}
function renderChart() {
  const X = exps(P()), C = showCurs(X), many = C.length > 1;
  if (!X.length) { $('chart').innerHTML = emptyHeart('Тут зʼявиться графік'); $('chT').textContent = isMonth() ? 'По днях' : 'По місяцях'; return; }
  let html = '';
  if (isMonth()) {
    $('chT').textContent = 'По днях';
    const n = daysIn(view.y, view.m), today = ymd(now);
    for (const c of C) {
      const v = Array(n).fill(0);
      for (const x of X) if (x.cur === c) v[+x.date.slice(8, 10) - 1] += x.v;
      const mx = Math.max(...v, 1), hi = Math.max(...v);
      html += curHead(c, many) + '<div class="chart days">' + v.map((x, i) => {
        const lab = (i + 1) + ' ' + MON_GEN[view.m] + ': ' + fm(x, c);
        return '<button type="button" class="g' + (monthKey(view.y, view.m) + '-' + pad(i + 1) === today ? ' cur' : '') + '" data-cap="' + esc(lab) + '" aria-label="' + esc(lab) + '"><i class="e' + (x === hi && x > 0 ? ' hi' : '') + '" style="height:' + (x / mx * 100).toFixed(1) + '%"></i></button>';
      }).join('') + '</div><div class="clab"><span>1</span><span>' + Math.ceil(n / 2) + '</span><span>' + n + '</span></div>';
    }
  } else {
    $('chT').textContent = 'По місяцях';
    const I = incs(P()), cm = view.y === now.getFullYear() ? now.getMonth() : -1;
    for (const c of C) {
      const e = Array(12).fill(0), inc = Array(12).fill(0);
      for (const x of X) if (x.cur === c) e[+x.date.slice(5, 7) - 1] += x.v;
      for (const x of I) if (x.cur === c) inc[+x.date.slice(5, 7) - 1] += x.v;
      const mx = Math.max(...e, ...inc, 1);
      html += curHead(c, many) + '<div class="chart">' + e.map((x, i) => {
        const lab = MON[i] + ': витратила ' + fm(x, c) + ', заробила ' + fm(inc[i], c);
        return '<button type="button" class="g' + (i === cm ? ' cur' : '') + '" data-cap="' + esc(lab) + '" aria-label="' + esc(lab) + '"><i class="in" style="height:' + (inc[i] / mx * 100).toFixed(1) + '%"></i><i class="e" style="height:' + (x / mx * 100).toFixed(1) + '%"></i></button>';
      }).join('') + '</div><div class="clab m">' + MON.map(m => '<span>' + m + '</span>').join('') + '</div>';
    }
    html += '<div class="legend"><span><i style="background:var(--mint)"></i>Заробила</span><span><i style="background:var(--pink)"></i>Витратила</span></div>';
  }
  $('chart').innerHTML = html + '<p class="cap" aria-live="polite">Натисни на стовпчик, щоб побачити суму</p>';
}
const ML = m => moneyLine(m, { sep: '\n' });
function perCur(X, f) { const m = new Map(); for (const c of showCurs(X)) { const v = f(X.filter(x => x.cur === c), c); if (v != null) m.set(c, v); } return m; }
function renderFacts() {
  const X = exps(P()), many = showCurs(X).length > 1, f = [];
  const biggest = list => list.reduce((a, x) => !a || x.v > a.v ? x : a, null);
  if (isMonth()) {
    const n = daysIn(view.y, view.m), d = daysPassed(), Xp = X.filter(past);
    const days = new Set(Xp.map(x => x.date));
    const noSpend = d ? d - [...days].filter(s => +s.slice(8, 10) <= d).length : 0;
    f.push([d ? ML(perCur(Xp, l => Math.round(l.reduce((s, x) => s + x.v, 0) / d))) : '—', 'в середньому на день']);
    if (!many) { const b = biggest(X); f.push([b ? fm(b.v, b.cur) : '—', b ? 'найбільша: ' + catOf(b.cat).name : 'найбільша покупка']); }
    else f.push([ML(perCur(X, l => biggest(l)?.v)), 'найбільші покупки']);
    f.push([d ? String(noSpend) : '—', plural(noSpend, 'день', 'дні', 'днів') + ' без витрат']);
    f.push([String(X.length), plural(X.length, 'покупка', 'покупки', 'покупок') + ' за місяць']);
    f.push([ML(perCur(X, l => l.length ? Math.round(l.reduce((s, x) => s + x.v, 0) / l.length) : null)), 'середній чек']);
    // a forecast needs a few days and a few purchases, otherwise it only repeats them
    const fc = isCurMonth() ? perCur(Xp, l => l.length >= 3 ? forecast(l.reduce((s, x) => s + x.v, 0), biggest(l).v, d, n) : null) : new Map();
    if (fc.size) f.push([ML(fc), 'так вийде до кінця місяця']);
  } else {
    const span = monthsSpan(X);
    f.push([span ? ML(perCur(X, l => Math.round(l.reduce((s, x) => s + x.v, 0) / span))) : '—', 'в середньому на місяць']);
    f.push([String(X.length), plural(X.length, 'покупка', 'покупки', 'покупок') + ' за рік']);
    if (!many && X.length) {
      const me = Array(12).fill(0); for (const x of X) me[+x.date.slice(5, 7) - 1] += x.v;
      const act = me.map((v, i) => ({ v, i })).filter(o => o.v > 0);
      const hi = act.reduce((a, o) => o.v > a.v ? o : a), lo = act.reduce((a, o) => o.v < a.v ? o : a);
      f.push([MON[hi.i], 'найдорожчий місяць: ' + fm(hi.v, X[0].cur)]);
      f.push(act.length > 1 ? [MON[lo.i], 'найекономніший: ' + fm(lo.v, X[0].cur)] : ['—', 'найекономніший місяць: потрібно хоча б 2 місяці']);
    }
    const byCount = {}; for (const x of X) byCount[x.cat] = (byCount[x.cat] || 0) + 1;
    const topCat = Object.entries(byCount).sort((a, b) => b[1] - a[1])[0];
    f.push([topCat ? catOf(topCat[0]).emo + ' ' + catOf(topCat[0]).name : '—', 'найчастіше купую']);
    if (!many) { const b = biggest(X); f.push([b ? fm(b.v, b.cur) : '—', b ? 'найбільша: ' + catOf(b.cat).name : 'найбільша покупка']); }
    else f.push([ML(perCur(X, l => biggest(l)?.v)), 'найбільші покупки']);
  }
  $('facts').innerHTML = f.map(([b, s]) => '<div><b>' + esc(b) + '</b><small>' + esc(s) + '</small></div>').join('');
  // weekdays, per currency
  const C = showCurs(X);
  $('wk').innerHTML = X.length ? C.map(c => {
    const w = Array(7).fill(0);
    for (const x of X) if (x.cur === c) w[(new Date(x.date + 'T12:00').getDay() + 6) % 7] += x.v;
    const mw = Math.max(...w, 1), hi = w.indexOf(Math.max(...w));
    return curHead(c, C.length > 1) + '<div class="wk">' + w.map((v, i) => '<button type="button" data-cap="' + esc(DAYS[i] + ': ' + fm(v, c)) + '" aria-label="' + esc(DAYS[i] + ': ' + fm(v, c)) + '" class="' + (i === hi && v > 0 ? 'hi' : '') + '" style="height:' + Math.max(4, v / mw * 100).toFixed(1) + '%"></button>').join('') + '</div><div class="wkl">' + ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'].map(d => '<span>' + d + '</span>').join('') + '</div>';
  }).join('') + '<p class="cap" aria-live="polite"></p>' : emptyHeart('Ще немає витрат');
}
function renderPays() {
  const X = exps(P()), C = showCurs(X), many = C.length > 1;
  const kinds = [['card', '💳 Картка', 'var(--lil)'], ['cash', '💵 Готівка', 'var(--mint)'], ['none', 'Не вказано', 'var(--pink2)']];
  $('pays').innerHTML = X.length ? C.map(c => {
    const L = X.filter(x => x.cur === c), tot = L.reduce((s, x) => s + x.v, 0) || 1;
    const sums = kinds.map(([k]) => L.filter(x => (x.pm || 'none') === k).reduce((s, x) => s + x.v, 0));
    return curHead(c, many) + '<div class="split" aria-hidden="true">' + kinds.map(([, , col], i) => sums[i] ? '<i style="width:' + (sums[i] / tot * 100).toFixed(1) + '%;background:' + col + '"></i>' : '').join('') + '</div><div class="rows">' +
      kinds.map(([k, label], i) => sums[i] ? '<button type="button" class="r" data-pmf="' + k + '" data-cur="' + esc(c) + '"><span>' + esc(label) + '</span><b>' + esc(fm(sums[i], c)) + '</b><small>' + Math.round(sums[i] / tot * 100) + '%</small></button>' : '').join('') + '</div>';
  }).join('') : emptyHeart('Ще немає витрат');
}
function renderTop() {
  const X = exps(P()), C = showCurs(X), many = C.length > 1;
  $('top5').innerHTML = X.length ? C.map(c => curHead(c, many) + X.filter(x => x.cur === c).sort((a, b) => b.v - a.v).slice(0, 5)
    .map((x, i) => itemHTML(x, (i + 1) + ' місце · ' + new Date(x.date + 'T12:00').toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' }))).join('')).join('')
    : emptyHeart('Тут зʼявляться твої найбільші покупки');
}

// ---------- history ----------
function itemHTML(x, sub) {
  const open = '<button type="button" class="item" data-id="' + esc(x.id) + '">';
  if (x.type === 'fx') return open + '<span class="ic" style="background:var(--soft);color:var(--lil)">⇄</span><span><b>' + esc(x.note || 'Обмін валют') + '</b><small>' + esc(fxRateText(x.a, x.ac, x.b, x.bc, sym) + (x.pm ? ' · ' + PAY[x.pm].toLowerCase() : '')) + '</small></span><span class="s sx">−' + esc(fm(x.a, x.ac, { exact: true })) + '<small>+' + esc(fm(x.b, x.bc, { exact: true })) + '</small></span></button>';
  if (x.type === 'mv') return open + '<span class="ic" style="background:var(--soft)">🏧</span><span><b>' + esc(x.note || (x.from === 'card' ? 'Зняла готівку' : 'Поклала на картку')) + '</b><small>' + esc(PAY[x.from] + ' → ' + PAY[x.to].toLowerCase() + (past(x) ? '' : ' · заплановано')) + '</small></span><span class="s sx">' + esc(fm(x.v, x.cur, { exact: true })) + '</span></button>';
  if (x.type === 'adj') return open + '<span class="ic" style="background:var(--soft)">⚖️</span><span><b>Звірка залишку</b><small>' + esc(x.note || 'не йде в статистику') + '</small></span><span class="s">' + esc(fm(x.v, x.cur, { exact: true, sign: true })) + '</span></button>';
  const c = catOf(x.cat), inc = x.type === 'inc';
  const small = sub || [x.note ? c.name : '', x.pm ? (x.pm === 'card' ? '💳 ' : '💵 ') + PAY[x.pm].toLowerCase() : '', x.rule && S.rules.some(r => r.id === x.rule) ? 'щомісяця' : '', past(x) ? '' : 'заплановано'].filter(Boolean).join(' · ');
  return open + '<span class="ic" style="background:' + esc(c.color) + '40">' + esc(c.emo) + '</span><span><b>' + esc(x.note || c.name) + '</b><small>' + esc(small) + '</small></span><span class="s' + (inc ? ' p' : '') + '">' + (inc ? '+' : '−') + esc(fm(x.v, x.cur, { exact: true })) + '</span></button>';
}
const norm = s => s.toLowerCase().replace(/[ʼ’'`ʹ′]/g, "'");
function matches(x, q) {
  const parts = [x.note || '', x.type === 'fx' ? 'обмін' : x.type === 'adj' ? 'звірка' : x.type === 'mv' ? 'готівка картка переказ' : catOf(x.cat).name, x.pm ? PAY[x.pm] : ''];
  for (const v of x.type === 'fx' ? [x.a, x.b] : [x.v]) {
    const a = Math.abs(v) / 100;
    parts.push(String(a), String(a).replace('.', ','), a.toFixed(2), a.toFixed(2).replace('.', ','), fmtMoney(Math.abs(v), '', { exact: true }).replace(/\s/g, ' ').trim());
  }
  return norm(parts.join(' ')).includes(q);
}
function renderList() {
  const q = norm($('q').value.trim().replace(/\s+/g, ' '));
  let M = q ? E.filter(inDisp) : P();
  if (lf !== 'all') M = M.filter(x => x.type === lf || (lf === 'fx' && (x.type === 'adj' || x.type === 'mv')));
  if (curFilter) M = M.filter(x => x.cur === curFilter);
  if (catFilter) M = M.filter(x => x.cat === catFilter);
  if (pmFilter) M = M.filter(x => x.type === 'exp' && (pmFilter === 'none' ? !x.pm : x.pm === pmFilter));
  if (q) M = M.filter(x => matches(x, q));
  for (const b of $('filt').children) b.setAttribute('aria-pressed', b.dataset.f === lf);
  $('catFilt').innerHTML = (catFilter || pmFilter) ? '<div class="filt">' + (catFilter ? '<button type="button" id="clearCat" aria-pressed="true">' + esc(catOf(catFilter).emo + ' ' + catOf(catFilter).name + (curFilter ? ' · ' + sym(curFilter) : '')) + ' ✕</button>' : '') +
    (pmFilter ? '<button type="button" id="clearPm" aria-pressed="true">' + esc((pmFilter === 'none' ? 'Спосіб не вказано' : PAY[pmFilter]) + (curFilter && !catFilter ? ' · ' + sym(curFilter) : '')) + ' ✕</button>' : '') + '</div>' : '';
  M.sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts);
  const sx = sumByCur(exps(M)), si = sumByCur(incs(M));
  const head = q ? '<p class="found">Пошук по всіх місяцях: знайдено ' + M.length + (sx.size ? '. Витрати: ' + esc(moneyLine(sx)) : '') + (si.size ? '. Доходи: ' + esc(moneyLine(si)) : '') + '</p>' : '';
  if (!M.length) { $('list').innerHTML = head + '<div class="empty">' + (q ? 'Нічого не знайдено' : lf !== 'all' || catFilter || pmFilter ? 'Нічого не знайдено за цей період' : 'Тут зʼявляться твої записи ✨<div class="btns" style="justify-content:center"><button type="button" class="btn" id="addFirst">+ Додати запис</button></div>') + '</div>'; return; }
  const part = M.slice(0, shown), by = new Map();
  for (const x of part) { if (!by.has(x.date)) by.set(x.date, []); by.get(x.date).push(x); }
  const yest = new Date(now); yest.setDate(yest.getDate() - 1);
  $('list').innerHTML = head + [...by].map(([d, xs]) => {
    const lab = d === ymd(now) ? 'Сьогодні' : d === ymd(yest) ? 'Вчора' : new Date(d + 'T12:00').toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long', ...(d.slice(0, 4) !== String(now.getFullYear()) ? { year: 'numeric' } : {}) });
    return '<div class="day"><span>' + esc(lab) + '</span><span>' + esc(moneyLine(sumByCur(exps(xs)), { neg: true, empty: '' })) + '</span></div>' + xs.map(x => itemHTML(x)).join('');
  }).join('') + (M.length > part.length ? '<div class="btns"><button type="button" class="ghost" id="more">Показати ще (' + (M.length - part.length) + ')</button></div>' : '');
}

// ---------- wallets ----------
/** Money per currency and per pocket (card / cash / not said). Planned records are not counted yet. */
function balances() {
  const z = () => ({ card: 0, cash: 0, none: 0 });
  const b = new Map(S.curs.map(c => [c.code, z()]));
  const add = (c, pm, v) => { if (!b.has(c)) b.set(c, z()); b.get(c)[pm || 'none'] += v; };
  for (const x of E) {
    if (!past(x)) continue;
    if (x.type === 'fx') { add(x.ac, x.pm, -x.a); add(x.bc, x.pm, x.b); }
    else if (x.type === 'mv') { add(x.cur, x.from, -x.v); add(x.cur, x.to, x.v); }
    else add(x.cur, x.pm, x.type === 'exp' ? -x.v : x.v);
  }
  return b;
}
const tot = o => o.card + o.cash + o.none;
function renderWallets() {
  const b = balances(), ks = orderCurs([...b.keys()], S.curs);
  const row = (k, pm, label, v) => '<button type="button" class="wrow" data-c="' + esc(k) + '" data-pm="' + pm + '"><span>' + label + '</span><b class="' + (v < 0 ? 'neg' : '') + '">' + esc(fm(v, k, { exact: true })) + '</b></button>';
  $('wal').innerHTML = '<div class="wal">' + ks.map(k => {
    const o = b.get(k);
    return '<div class="wcur"><div class="wh"><small>' + esc(k) + '</small><b class="' + (tot(o) < 0 ? 'neg' : '') + '">' + esc(fm(tot(o), k, { exact: true })) + '</b></div>' +
      row(k, 'card', '💳 Картка', o.card) + row(k, 'cash', '💵 Готівка', o.cash) +
      (o.none ? '<div class="wrow none"><span>Спосіб не вказано</span><b>' + esc(fm(o.none, k, { exact: true })) + '</b></div>' : '') + '</div>';
  }).join('') + '</div>';
  const neg = ks.some(k => Object.values(b.get(k)).some(v => v < 0)) && !E.some(x => x.type === 'adj');
  const fut = E.filter(x => !past(x)).length;
  $('walN').textContent = (neg ? 'Мінус означає, що ще не вказано, скільки грошей було на початку. Натисни на картку чи готівку і введи, скільки є зараз. '
    : 'Кожна валюта окремо, нічого не перераховується. Натисни на картку чи готівку, щоб вказати, скільки є насправді. ') +
    (ks.some(k => b.get(k).none) ? '«Спосіб не вказано» — старі записи без картки чи готівки, їх можна змінити в історії. ' : '') +
    (fut ? 'Записи на майбутнє (' + fut + ') врахуються в день, на який вони записані.' : '');
  $('rules').innerHTML = S.rules.length ? S.rules.map(r => {
    const c = catOf(r.cat);
    return '<button type="button" class="rule" data-rule="' + esc(r.id) + '"><span class="ic" style="background:' + esc(c.color) + '40">' + esc(c.emo) + '</span><span><b>' + esc(r.note || c.name) + '</b><small>' + esc((r.type === 'inc' ? '+' : '−') + fm(r.v, r.cur, { exact: true }) + ' · щомісяця ' + r.day + ' числа' + (r.pm ? ' · ' + PAY[r.pm].toLowerCase() : '')) + '</small></span><span class="chev" aria-hidden="true">›</span></button>';
  }).join('') : '<p class="empty" style="padding:8px">Поки немає регулярних платежів</p>';
}

// ---------- settings ----------
function renderSettings() {
  $('budget').value = S.budget ? String(S.budget / 100).replace('.', ',') : '';
  $('bcur').innerHTML = S.curs.map(c => '<option value="' + esc(c.code) + '">' + esc(c.sym) + '</option>').join('');
  $('bcur').value = S.bcur;
  $('curList').innerHTML = S.curs.map(c => '<div class="crow"><b>' + esc(c.sym + ' ' + c.code) + '</b><span>' + (c.code === 'UAH' ? 'основна' : '') + '</span><button type="button" class="x" data-dc="' + esc(c.code) + '" aria-label="Прибрати ' + esc(c.code) + '"' + (c.code === 'UAH' ? ' disabled' : '') + '>×</button></div>').join('');
  $('ncode').innerHTML = '<option value="">Обери валюту…</option>' + Object.keys(PRESET).filter(k => !curOf(k)).map(k => '<option value="' + k + '">' + esc(PRESET[k] + ' ' + k) + '</option>').join('');
  for (const b of $('ctabs').children) b.setAttribute('aria-pressed', b.dataset.k === ctab);
  const used = {}; for (const x of E) if (x.cat) used[x.cat] = (used[x.cat] || 0) + 1;
  $('clist').innerHTML = S[ctab].map(c => '<button type="button" data-ce="' + esc(c.id) + '" class="' + (c.archived ? 'arch' : '') + '"><i style="background:' + esc(c.color) + '40">' + esc(c.emo) + '</i><span>' + esc(c.name) + (c.archived ? ' (архів)' : '') + '</span><small>' + (c.limit ? esc('ліміт ' + fm(c.limit, c.lcur || S.bcur) + ' · ') : '') + (used[c.id] || 0) + '</small><span class="pen" aria-hidden="true">✏️</span></button>').join('');
  const last = +read(K_BACKUP) || 0;
  $('bkInfo').textContent = 'Записи зберігаються лише на цьому пристрої. Остання копія: ' + (last ? new Date(last).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' }) : 'ще не було') + '.';
  $('howText').innerHTML = installHelp(false);
  $('nothing')?.remove();
}
function renderBanners() {
  const last = +read(K_BACKUP) || 0, days = (Date.now() - last) / 864e5;
  const need = !sync && E.length >= 10 && (!last || days > 30) && (+read('vyt_bk_later') || 0) < Date.now();
  $('bkRemind').hidden = !need;
  $('rescue').hidden = !read(K_RESCUE);
  if (need) $('bkText').textContent = last ? 'Остання копія була ' + Math.floor(days) + ' ' + plural(Math.floor(days), 'день', 'дні', 'днів') + ' тому. Збережи нову, щоб нічого не загубити.' : 'Ти ще жодного разу не зберігала копію. Записи живуть лише на цьому телефоні.';
}
function renderPage() {
  for (const v of document.querySelectorAll('.view')) v.hidden = v.dataset.view !== page;
  for (const b of document.querySelectorAll('.tabbar [data-go]')) b.toggleAttribute('aria-current', b.dataset.go === page), b.dataset.go === page ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
}
function renderAll() {
  renderHeader(); renderPage(); renderBanners();
  if (page === 'rec') renderList();
  if ($('dAdd').open) renderForm();
  if (page === 'stat') { renderCats(); renderLimits(); renderChart(); renderIncs(); renderFacts(); renderPays(); renderTop(); }
  if (page === 'wal') renderWallets();
  if (page === 'set') renderSettings();
}

// ---------- dialogs ----------
function openDlg(d) { if (d.showModal) { if (!d.open) d.showModal(); } else d.setAttribute('open', ''); }
function closeDlg(d) { if (d.close) { if (d.open) d.close(); } else d.removeAttribute('open'); }
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => { if (e.target === d) closeDlg(d); });
/** Ask with custom buttons. Resolves to {id, value} (id null if closed). */
function ask({ title, text = '', buttons, select }) {
  return new Promise(res => {
    const d = $('dAsk');
    $('aT').textContent = title; $('aText').textContent = text;
    $('aSelBox').hidden = !select;
    if (select) { $('aSelL').textContent = select.label; $('aSel').innerHTML = select.options.map(o => '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>').join(''); }
    $('aBtns').innerHTML = buttons.map(b => '<button type="button" class="' + (b.kind === 'main' ? 'btn' : 'ghost' + (b.kind === 'danger' ? ' danger' : '')) + '" data-a="' + esc(b.id) + '">' + esc(b.label) + '</button>').join('');
    let done = false;
    const finish = id => { if (done) return; done = true; closeDlg(d); res({ id, value: select ? $('aSel').value : null }); };
    $('aBtns').onclick = e => { const b = e.target.closest('[data-a]'); if (b) finish(b.dataset.a); };
    d.onclose = () => finish(null);
    openDlg(d);
    $('aBtns').querySelector('button')?.focus();
  });
}

// edit record
const curOpts = () => S.curs.map(c => '<option value="' + esc(c.code) + '">' + esc(c.sym + ' ' + c.code) + '</option>').join('');
const fmtInput = v => (Math.abs(v) / 100).toFixed(2).replace(/\.00$/, '').replace('.', ',');
function fillCatSelect(type, current) {
  const L = type === 'inc' ? S.icats : S.cats;
  $('ecat').innerHTML = (current && !L.some(c => c.id === current) ? '<option value="' + esc(current) + '">• Без категорії (видалена)</option>' : '') +
    L.filter(c => !c.archived || c.id === current).map(c => '<option value="' + esc(c.id) + '">' + esc(c.emo + ' ' + c.name) + '</option>').join('');
  if (current) $('ecat').value = current;
}
function openEdit(id) {
  const x = E.find(y => y.id === id); if (!x) return;
  editId = id;
  const fx = x.type === 'fx', adj = x.type === 'adj';
  const mv = x.type === 'mv';
  $('eMain').hidden = fx; $('eFx').hidden = !fx;
  $('eT').textContent = fx ? 'Обмін валют' : adj ? 'Звірка залишку' : mv ? 'Картка ⇄ готівка' : 'Редагувати запис';
  $('epmL').textContent = mv ? 'Звідки взяла гроші' : x.type === 'inc' ? 'Куди надійшли' : x.type === 'exp' ? 'Як платила' : 'Картка чи готівка';
  $('epm').options[0].hidden = mv;
  $('epm').value = mv ? x.from : x.pm || '';
  $('edate').value = x.date; $('enote').value = x.note || ''; $('eErr').textContent = '';
  if (fx) {
    $('efac').innerHTML = $('efbc').innerHTML = curOpts();
    $('efa').value = fmtInput(x.a); $('efb').value = fmtInput(x.b); $('efac').value = x.ac; $('efbc').value = x.bc;
  } else {
    $('eTypeBox').hidden = adj || mv; $('ecatBox').hidden = adj || mv; $('esign').hidden = !adj;
    if (!adj && !mv) $('etype').value = x.type;
    $('esign').textContent = x.v < 0 ? '−' : '+';
    $('eamount').value = fmtInput(x.v);
    $('ecur').innerHTML = curOpts(); $('ecur').value = x.cur;
    if (!adj && !mv) fillCatSelect(x.type, x.cat);
  }
  openDlg($('dEdit'));
}
$('etype').addEventListener('change', () => {
  const x = E.find(y => y.id === editId), t = $('etype').value;
  fillCatSelect(t, x && x.type === t ? x.cat : null);   // switching back restores the original category
  $('epmL').textContent = t === 'inc' ? 'Куди надійшли' : 'Як платила';
});
$('esign').addEventListener('click', () => { $('esign').textContent = $('esign').textContent === '−' ? '+' : '−'; });
$('ecancel').addEventListener('click', () => closeDlg($('dEdit')));
$('eform').addEventListener('submit', e => {
  e.preventDefault();
  const x0 = E.find(y => y.id === editId); if (!x0) return closeDlg($('dEdit'));
  const date = $('edate').value, note = $('enote').value.trim();
  if (!isValidDate(date)) { $('eErr').textContent = 'Обери дату'; return; }
  let patch;
  if (x0.type === 'fx') {
    const a = parseAmount($('efa').value), b = parseAmount($('efb').value);
    if (!a.ok) { $('eErr').textContent = 'Віддала: ' + a.error; return; }
    if (!b.ok) { $('eErr').textContent = 'Отримала: ' + b.error; return; }
    if ($('efac').value === $('efbc').value) { $('eErr').textContent = 'Обери дві різні валюти'; return; }
    patch = { a: a.v, ac: $('efac').value, b: b.v, bc: $('efbc').value, date, note, pm: $('epm').value || undefined };
  } else {
    const adj = x0.type === 'adj', mv = x0.type === 'mv';
    const p = parseAmount($('eamount').value, { allowZero: adj });
    if (!p.ok) { $('eErr').textContent = p.error; return; }
    patch = { v: adj && $('esign').textContent === '−' ? -p.v : p.v, cur: $('ecur').value, date, note };
    if (mv) { patch.from = $('epm').value || 'card'; patch.to = patch.from === 'card' ? 'cash' : 'card'; }
    else patch.pm = $('epm').value || undefined;
    if (!adj && !mv) {
      patch.type = $('etype').value; patch.cat = $('ecat').value;
      if (!patch.cat) { $('eErr').textContent = 'Обери категорію'; return; }
    }
  }
  const id = editId;
  closeDlg($('dEdit'));
  mutate(() => { const x = E.find(y => y.id === id); if (!x) return {}; Object.assign(x, patch); if (x.pm === undefined) delete x.pm; return { put: [x] }; }, 'Збережено');
  if (!past({ date })) toast('Збережено. Запис на майбутнє: у гаманці врахується ' + new Date(date + 'T12:00').toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' }));
});
$('edel').addEventListener('click', async () => {
  const id = editId, x0 = E.find(y => y.id === id);
  closeDlg($('dEdit'));
  let stop = false;
  const rule = x0?.rule && S.rules.find(r => r.id === x0.rule);
  if (rule) {
    const r = await ask({ title: 'Це регулярний платіж', text: 'Запис повторюється щомісяця ' + rule.day + ' числа. Зупинити й сам платіж?', buttons: [{ id: 'both', label: 'Видалити й зупинити платіж', kind: 'main' }, { id: 'one', label: 'Видалити лише цей запис' }, { id: 'no', label: 'Скасувати' }] });
    if (r.id !== 'both' && r.id !== 'one') return;
    stop = r.id === 'both';
  }
  let removed = null;
  mutate(() => { const i = E.findIndex(y => y.id === id); if (i < 0) return {}; [removed] = E.splice(i, 1); if (stop) S.rules = S.rules.filter(r => r.id !== rule.id); return { del: [id], settings: stop }; }, stop ? 'Запис видалено, платіж зупинено' : 'Запис видалено',
    () => { if (removed) mutate(() => { if (!E.some(y => y.id === removed.id)) E.push(removed); if (stop && !S.rules.some(r => r.id === rule.id)) S.rules.push(rule); return { put: [removed], settings: stop }; }, 'Повернуто'); });
});

// balance reconcile
$('bsign').addEventListener('click', () => { $('bsign').textContent = $('bsign').textContent === '−' ? '+' : '−'; });
$('bcancel').addEventListener('click', () => closeDlg($('dBal')));
$('bform').addEventListener('submit', e => {
  e.preventDefault();
  const p = parseAmount($('bamt').value, { allowZero: true, allowNegative: true });
  if (!p.ok) { $('bErr').textContent = p.error; return; }
  const v = $('bsign').textContent === '−' ? -Math.abs(p.v) : p.v;
  const d = v - ((balances().get(balCur) || {})[balPm] || 0);
  closeDlg($('dBal'));
  if (!d) { toast('Усе сходиться ✨'); return; }
  const x = { id: rid(), type: 'adj', v: d, cur: balCur, pm: balPm, date: ymd(now), note: '', ts: Date.now(), s: SCHEMA };
  mutate(() => { E.push(x); return { put: [x] }; }, (balPm === 'card' ? 'Картку ' : 'Готівку ') + balCur + ' оновлено');
});

// category dialog
function openCat(id, key, fresh) {
  const c = fresh || S[key].find(x => x.id === id); if (!c) return;
  catEdit = { id, key, fresh: !!fresh };
  $('cdel').hidden = $('carch').hidden = !!fresh;
  $('cT').textContent = 'Категорія ' + (key === 'icats' ? 'доходів' : 'витрат');
  $('cname').value = c.name; $('ccolor').value = c.color; $('cErr').textContent = '';
  $('cemo').innerHTML = [...new Set([c.emo, ...EMOJIS])].map(e => '<option' + (e === c.emo ? ' selected' : '') + '>' + esc(e) + '</option>').join('');
  $('climBox').hidden = key !== 'cats';
  $('clcur').innerHTML = S.curs.map(k => '<option value="' + esc(k.code) + '">' + esc(k.sym + ' ' + k.code) + '</option>').join('');
  $('clcur').value = c.lcur || S.bcur;
  $('climit').value = c.limit ? fmtInput(c.limit) : '';
  $('carch').textContent = c.archived ? 'Повернути з архіву' : 'В архів';
  openDlg($('dCat'));
  $('cname').focus();
}
$('ccancel').addEventListener('click', () => closeDlg($('dCat')));
$('cform').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('cname').value.trim();
  if (!name) { $('cErr').textContent = 'Введи назву'; return; }
  let limit = 0;
  if ($('climit').value.trim()) { const p = parseAmount($('climit').value); if (!p.ok) { $('cErr').textContent = 'Ліміт: ' + p.error; return; } limit = p.v; }
  const { id, key, fresh } = catEdit, emo = $('cemo').value, color = $('ccolor').value, lcur = $('clcur').value;
  closeDlg($('dCat'));
  mutate(() => { if (fresh && !S[key].some(x => x.id === id)) S[key].push({ id }); const c = S[key].find(x => x.id === id); if (c) { Object.assign(c, { name: name.slice(0, 60), emo, color }); if (limit && key === 'cats') { c.limit = limit; c.lcur = lcur; } else { delete c.limit; delete c.lcur; } } return { settings: true }; }, fresh ? 'Додано категорію «' + name.slice(0, 60) + '»' : 'Категорію збережено');
  // made from the add form: pick it right away
  if (fresh && $('dAdd').open) { if (key === 'icats') icat = id; else cat = id; renderForm(); }
});
$('carch').addEventListener('click', () => {
  const { id, key } = catEdit, c = S[key].find(x => x.id === id);
  if (c && !c.archived && !S[key].some(x => x.id !== id && !x.archived)) { $('cErr').textContent = 'Має лишитися хоча б одна категорія не в архіві'; return; }
  closeDlg($('dCat'));
  mutate(() => { const c = S[key].find(x => x.id === id); if (c) { if (c.archived) delete c.archived; else c.archived = true; } return { settings: true }; }, 'Готово');
});
$('cdel').addEventListener('click', async () => {
  const { id, key } = catEdit, c = S[key].find(x => x.id === id);
  closeDlg($('dCat'));
  if (!c) return;
  const active = S[key].filter(x => x.id !== id && !x.archived);
  if (!active.length) { toast('Має лишитися хоча б одна категорія', null, true); return; }
  const n = E.filter(x => x.cat === id).length, nr = S.rules.filter(r => r.cat === id).length;
  if (!n && !nr) {
    const i = S[key].indexOf(c);
    mutate(() => { S[key] = S[key].filter(x => x.id !== id); return { settings: true }; }, 'Категорію «' + c.name + '» видалено',
      () => mutate(() => { if (!S[key].some(x => x.id === id)) S[key].splice(i, 0, c); return { settings: true }; }, 'Повернуто'));
    return;
  }
  const r = await ask({
    title: 'Видалити «' + c.name + '»?', text: 'У цій категорії ' + [n ? n + ' ' + plural(n, 'запис', 'записи', 'записів') : '', nr ? nr + ' ' + plural(nr, 'регулярний платіж', 'регулярні платежі', 'регулярних платежів') : ''].filter(Boolean).join(' і ') + '. Куди їх перенести?',
    select: { label: 'Перенести записи в', options: active.map(x => ({ value: x.id, label: x.emo + ' ' + x.name })) },
    buttons: [{ id: 'move', label: 'Перенести й видалити', kind: 'main' }, { id: 'arch', label: 'Краще сховати в архів' }, { id: 'no', label: 'Скасувати' }]
  });
  if (r.id === 'move') mutate(() => { const put = []; for (const x of E) if (x.cat === id) { x.cat = r.value; put.push(x); } for (const k of S.rules) if (k.cat === id) k.cat = r.value; S[key] = S[key].filter(x => x.id !== id); return { put, settings: true }; }, 'Записи перенесено, категорію видалено');
  if (r.id === 'arch') mutate(() => { const k = S[key].find(x => x.id === id); if (k) k.archived = true; return { settings: true }; }, 'Категорію сховано в архів');
});

// ---------- backup, restore, export ----------
async function saveFile(name, text, mime) {
  if (inClaude) {
    const m = await import('./claude.js');
    await m.download(name, text);
    return true;
  }
  const file = new File([text], name, { type: mime });
  if (navigator.canShare?.({ files: [file] }) && /iphone|ipad|android/i.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e?.name === 'AbortError') throw e; /* the share sheet failed: download the usual way */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
async function backup() {
  const text = JSON.stringify({ app: 'moi-vytraty', v: SCHEMA, saved: new Date().toISOString(), S, E });
  try {
    await saveFile('vytraty-' + ymd(now) + '.json', text, 'application/json');
    write(K_BACKUP, String(Date.now()));
    toast('Копію збережено'); renderAll();
  } catch (e) { if (e?.name !== 'AbortError') toast('Не вдалося зберегти копію', null, true); }
}
document.addEventListener('click', e => { if (e.target.closest('[data-act=backup]')) backup(); });
$('rescueBtn').addEventListener('click', async () => {
  try {
    await saveFile('vytraty-original-' + ymd(now) + '.json', read(K_RESCUE) || '', 'application/json');
    const r = await ask({ title: 'Файл збережено?', text: 'Якщо файл з оригіналом збережено, попередження можна прибрати. Файл можна надіслати розробнику, щоб витягти з нього записи.', buttons: [{ id: 'yes', label: 'Так, прибрати попередження', kind: 'main' }, { id: 'no', label: 'Ще ні' }] });
    if (r.id === 'yes') { try { localStorage.removeItem(K_RESCUE); } catch { /* ignore */ } renderBanners(); }
  } catch (e) { if (e?.name !== 'AbortError') toast('Не вдалося зберегти файл', null, true); }
});
$('restoreBtn').addEventListener('click', () => $('restore').click());
$('restore').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const plan = planRestore(await f.text(), E);
  if (!plan.ok) { toast(plan.error, null, true); return; }
  const st = plan.stats, when = plan.saved ? new Date(plan.saved).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' }) : 'невідомо коли';
  const empty = !E.length;
  const info = 'Копія від ' + when + ', у ній ' + st.total + ' ' + plural(st.total, 'запис', 'записи', 'записів') + (plan.settings?.rules.length ? ' і ' + plan.settings.rules.length + ' ' + plural(plan.settings.rules.length, 'регулярний платіж', 'регулярні платежі', 'регулярних платежів') : '') + '.';
  const r = await ask(empty ? {
    title: 'Відновити з копії?',
    text: info + '\nНа цьому пристрої ще немає записів, тож відновиться все: записи, категорії, бюджет, ліміти й регулярні платежі.',
    buttons: [{ id: 'replace', label: 'Відновити все', kind: 'main' }, { id: 'no', label: 'Скасувати' }]
  } : {
    title: 'Відновити з копії?',
    text: info + '\nНових для цього пристрою: ' + st.added + '.\nЗмінені тут пізніше: ' + st.changed + '.\nЄ лише тут: ' + st.onlyHere + '.\n\n«Додати нове» переносить записи, регулярні платежі, а також бюджет і ліміти, якщо їх тут ще немає. Нічого з цього пристрою не змінюється.',
    buttons: [{ id: 'merge', label: 'Додати нове з копії', kind: 'main' }, { id: 'replace', label: 'Замінити все даними з файлу', kind: 'danger' }, { id: 'no', label: 'Скасувати' }]
  });
  if (r.id !== 'merge' && r.id !== 'replace') return;
  const prevS = S, prevE = E, next = applyRestore(plan, r.id, S, E);
  S = next.S; E = next.E;
  if (!saveLocal(S, E)) { S = prevS; E = prevE; saveLocal(S, E); toast('Не вдалося зберегти. Нічого не змінено.', null, true); renderAll(); return; }
  if (sync) { const ids = new Set(E.map(x => x.id)); for (const x of prevE) if (!ids.has(x.id)) sync.del(x.id); E.forEach(sync.put); sync.settings(S); }
  renderSettings(); renderAll();
  toast(r.id === 'merge' ? 'Додано записів: ' + st.added : empty ? 'Усе відновлено з копії' : 'Дані замінено копією');
  setTimeout(runRecurring, 2600);   // payments missed since the copy appear right away
});
async function exportCsv(list, name) {
  const T = { exp: 'Витрата', inc: 'Дохід', adj: 'Звірка' };
  const num = v => (v / 100).toFixed(2).replace('.', ',');
  const cell = s => { s = String(s ?? ''); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [['Дата', 'Тип', 'Категорія', 'Сума', 'Валюта', 'Картка чи готівка', 'Нотатка']];
  for (const x of list.slice().sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts)) {
    if (x.type === 'fx') { rows.push([x.date, 'Обмін: віддала', '', num(-x.a), x.ac, x.pm ? PAY[x.pm] : '', x.note]); rows.push([x.date, 'Обмін: отримала', '', num(x.b), x.bc, x.pm ? PAY[x.pm] : '', x.note]); }
    else if (x.type === 'mv') { rows.push([x.date, 'Переказ: звідки', '', num(-x.v), x.cur, PAY[x.from], x.note]); rows.push([x.date, 'Переказ: куди', '', num(x.v), x.cur, PAY[x.to], x.note]); }
    else rows.push([x.date, T[x.type], x.cat ? catOf(x.cat).name : '', num(x.type === 'exp' ? -x.v : x.v), x.cur, x.pm ? PAY[x.pm] : '', x.note]);
  }
  const text = '\ufeff' + rows.map(r => r.map(cell).join(';')).join('\r\n');
  try { await saveFile(name, text, 'text/csv'); toast('Файл CSV готовий. Витрати з мінусом, доходи з плюсом.'); }
  catch (e) { if (e?.name !== 'AbortError') toast('Не вдалося зберегти файл', null, true); }
}
$('csv').addEventListener('click', () => exportCsv(P(), 'vytraty-' + pKey() + (S.disp !== 'ALL' ? '-' + S.disp : '') + '.csv'));
$('csvAll').addEventListener('click', () => exportCsv(E, 'vytraty-vse-' + ymd(now) + '.csv'));

// ---------- events ----------
$('pseg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.dataset.p === S.per) return; mutate(() => { S.per = b.dataset.p; return { settings: true }; }); });
$('prev').addEventListener('click', () => { if (isMonth()) { view.m--; if (view.m < 0) { view.m = 11; view.y--; } } else view.y--; renderAll(); });
$('next').addEventListener('click', () => { if (isMonth()) { view.m++; if (view.m > 11) { view.m = 0; view.y++; } } else view.y++; renderAll(); });
$('dseg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset.d; if (d !== 'ALL') fcur = d; mutate(() => { S.disp = d; return { settings: true }; }); });
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; ftype = b.dataset.t; if (ftype !== 'fx') fcur = startCur(ftype); fpm = pmFor(ftype); renderForm(); });
$('fCur').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { fcur = b.dataset.c; renderForm(); } });
$('fxAc').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; fxa = b.dataset.c; if (fxa === fxb) fxb = S.curs.find(c => c.code !== fxa)?.code || fxb; renderForm(); });
$('fxBc').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; fxb = b.dataset.c; if (fxa === fxb) fxa = S.curs.find(c => c.code !== fxb)?.code || fxa; renderForm(); });
$('catRen').addEventListener('click', () => { const id = ftype === 'inc' ? icat : cat; if (id) openCat(id, ftype === 'inc' ? 'icats' : 'cats'); });
$('chips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; if (b.id === 'chipNew') { newCat(ftype === 'inc' ? 'icats' : 'cats'); return; } if (ftype === 'inc') icat = b.dataset.id; else cat = b.dataset.id; renderForm(); });
for (const id of ['fxA', 'fxB']) $(id).addEventListener('input', () => { renderFormNote(); $('fxErr').textContent = ''; $(id).setAttribute('aria-invalid', 'false'); });
$('amount').addEventListener('input', () => setErr('amount', 'amtErr', ''));
$('days').addEventListener('click', e => {
  const b = e.target.closest('button[data-day]'); if (!b) return;
  const d = new Date(now); d.setDate(d.getDate() - +b.dataset.day);
  $('date').value = ymd(d); renderDays();
});
$('date').addEventListener('change', renderDays);
$('date').addEventListener('click', () => { try { $('date').showPicker(); } catch { /* the phone opens its own picker */ } });
$('q').addEventListener('input', () => { shown = 200; renderList(); });
$('filt').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { lf = b.dataset.f; shown = 200; renderList(); } });
$('list').addEventListener('click', e => { if (e.target.id === 'more') { shown += 200; renderList(); return; } if (e.target.id === 'addFirst') { openAdd(); return; } const b = e.target.closest('.item'); if (b) openEdit(b.dataset.id); });
$('catFilt').addEventListener('click', e => { if (e.target.closest('#clearCat')) catFilter = null; else if (e.target.closest('#clearPm')) pmFilter = null; else return; if (!catFilter && !pmFilter) curFilter = null; renderList(); });
$('pm').addEventListener('click', e => { const b = e.target.closest('[data-pm]'); if (b) { fpm = b.dataset.pm; renderForm(); } });
$('pays').addEventListener('click', e => { const b = e.target.closest('[data-pmf]'); if (!b) return; pmFilter = b.dataset.pmf; curFilter = b.dataset.cur || null; catFilter = null; lf = 'all'; go('rec'); $('list').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
$('top5').addEventListener('click', e => { const b = e.target.closest('.item'); if (b) openEdit(b.dataset.id); });
for (const id of ['cats', 'incs', 'limits']) $(id).addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (!b) return; catFilter = b.dataset.cat; curFilter = b.dataset.cur || null; pmFilter = null; lf = 'all'; go('rec'); $('list').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
for (const id of ['chart', 'wk']) $(id).addEventListener('click', e => {
  const g = e.target.closest('[data-cap]'); if (!g) return;
  for (const o of $(id).querySelectorAll('[aria-pressed]')) o.removeAttribute('aria-pressed');
  g.setAttribute('aria-pressed', 'true');
  const c = $(id).querySelector('.cap'); if (c) c.textContent = g.dataset.cap;
});
$('wal').addEventListener('click', e => {
  const b = e.target.closest('button[data-pm]'); if (!b) return;
  balCur = b.dataset.c; balPm = b.dataset.pm;
  const bal = (balances().get(balCur) || {})[balPm] || 0;
  $('bT').textContent = balPm === 'card' ? 'Скільки на картці, ' + balCur + '?' : 'Скільки готівки, ' + balCur + '?';
  $('bN').textContent = 'Зараз за записами: ' + fm(bal, balCur, { exact: true }) + '. Введи, скільки є насправді, і я додам звірку. Вона не потрапить у витрати чи доходи. Для боргу натисни «+», щоб стало «−».';
  $('bamt').value = ''; $('bsign').textContent = '+'; $('bErr').textContent = '';
  openDlg($('dBal')); $('bamt').focus();
});
$('rules').addEventListener('click', e => {
  const b = e.target.closest('[data-rule]'); if (!b) return;
  const r = S.rules.find(x => x.id === b.dataset.rule); if (!r) return;
  ruleEdit = r.id;
  $('rT').textContent = (r.type === 'inc' ? 'Регулярний дохід: ' : 'Регулярний платіж: ') + catOf(r.cat).name;
  $('ramt').value = fmtInput(r.v); $('rday').value = r.day; $('rnote').value = r.note || ''; $('rErr').textContent = '';
  openDlg($('dRule'));
});
$('rcancel').addEventListener('click', () => closeDlg($('dRule')));
$('rform').addEventListener('submit', e => {
  e.preventDefault();
  const p = parseAmount($('ramt').value), day = +$('rday').value;
  if (!p.ok) { $('rErr').textContent = p.error; return; }
  if (!Number.isInteger(day) || day < 1 || day > 31) { $('rErr').textContent = 'День від 1 до 31'; return; }
  const id = ruleEdit, note = $('rnote').value.trim();
  closeDlg($('dRule'));
  mutate(() => { const r = S.rules.find(x => x.id === id); if (r) Object.assign(r, { v: p.v, day, note }); return { settings: true }; }, 'Платіж змінено');
});
$('rstop').addEventListener('click', async () => {
  const id = ruleEdit;
  closeDlg($('dRule'));
  const r = await ask({ title: 'Зупинити регулярний платіж?', text: 'Вже додані записи лишаться. Нові більше не зʼявлятимуться.', buttons: [{ id: 'yes', label: 'Зупинити', kind: 'main' }, { id: 'no', label: 'Скасувати' }] });
  if (r.id === 'yes') mutate(() => { S.rules = S.rules.filter(x => x.id !== id); return { settings: true }; }, 'Зупинено');
});

// card <-> cash
$('mvBtn').addEventListener('click', () => {
  mdir = 'card'; mcur = startCur('exp');
  $('mamt').value = ''; $('mdate').value = ymd(now); $('mErr').textContent = '';
  renderMove(); openDlg($('dMove')); $('mamt').focus();
});
function renderMove() {
  for (const b of $('mdir').children) b.setAttribute('aria-selected', b.dataset.d === mdir);
  $('mcur').innerHTML = curBtns(mcur);
}
$('mdir').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (b) { mdir = b.dataset.d; renderMove(); } });
$('mcur').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) { mcur = b.dataset.c; renderMove(); } });
$('mcancel').addEventListener('click', () => closeDlg($('dMove')));
$('mform').addEventListener('submit', e => {
  e.preventDefault();
  const p = parseAmount($('mamt').value), date = $('mdate').value;
  if (!p.ok) { $('mErr').textContent = p.error; return; }
  if (!isValidDate(date)) { $('mErr').textContent = 'Обери дату'; return; }
  const x = { id: rid(), type: 'mv', v: p.v, cur: mcur, from: mdir, to: mdir === 'card' ? 'cash' : 'card', date, note: '', ts: Date.now(), s: SCHEMA };
  closeDlg($('dMove'));
  mutate(() => { E.push(x); return { put: [x] }; }, (mdir === 'card' ? 'Знято готівку: ' : 'Покладено на картку: ') + fm(p.v, mcur, { exact: true }));
});
$('budget').addEventListener('change', () => {
  const t = $('budget').value.trim();
  if (!t) { $('budErr').textContent = ''; mutate(() => { S.budget = 0; return { settings: true }; }, 'Бюджет прибрано'); return; }
  const p = parseAmount(t);
  if (!p.ok) { $('budErr').textContent = p.error; return; }
  $('budErr').textContent = '';
  mutate(() => { S.budget = p.v; return { settings: true }; }, 'Бюджет збережено');
});
$('bcur').addEventListener('change', async () => {
  const to = $('bcur').value, from = S.bcur;
  let reset = false;
  if (S.budget) {
    const r = await ask({ title: 'Бюджет у ' + to + '?', text: 'Зараз бюджет ' + fm(S.budget, from) + '. Валюти не перераховуються, тому те саме число стало б ' + fm(S.budget, to) + '.',
      buttons: [{ id: 'reset', label: 'Змінити й ввести нову суму', kind: 'main' }, { id: 'keep', label: 'Залишити ' + fm(S.budget, to) }, { id: 'no', label: 'Скасувати' }] });
    if (r.id !== 'reset' && r.id !== 'keep') { $('bcur').value = from; return; }
    reset = r.id === 'reset';
  }
  mutate(() => { S.bcur = to; if (reset) S.budget = 0; return { settings: true }; }, reset ? 'Введи бюджет у ' + to : 'Валюту бюджету змінено');
  if (reset) $('budget').focus();
});
$('curList').addEventListener('click', async e => {
  const b = e.target.closest('[data-dc]'); if (!b || b.disabled) return;
  const code = b.dataset.dc;
  const n = E.filter(x => x.cur === code || x.ac === code || x.bc === code).length;
  if (n) { toast('Є ' + n + ' ' + plural(n, 'запис', 'записи', 'записів') + ' у ' + code + '. Спочатку зміни або видали їх.', null, true); return; }
  if (S.rules.some(r => r.cur === code)) { toast('Є регулярний платіж у ' + code + '. Спочатку зупини його.', null, true); return; }
  const lims = S.cats.filter(c => c.limit && c.lcur === code);
  const lose = [S.bcur === code && S.budget ? 'бюджет ' + fm(S.budget, code) : '', ...lims.map(c => 'ліміт «' + c.name + '» ' + fm(c.limit, code))].filter(Boolean);
  if (lose.length) {
    const r = await ask({ title: 'Прибрати ' + code + '?', text: 'Разом з валютою буде скинуто:\n' + lose.join('\n'), buttons: [{ id: 'yes', label: 'Скинути й прибрати', kind: 'danger' }, { id: 'no', label: 'Скасувати' }] });
    if (r.id !== 'yes') return;
  }
  mutate(() => {
    S.curs = S.curs.filter(c => c.code !== code);
    if (S.bcur === code) { S.bcur = 'UAH'; S.budget = 0; }
    for (const c of S.cats) if (c.lcur === code) { delete c.limit; delete c.lcur; }
    if (S.disp === code) S.disp = 'ALL';
    return { settings: true };
  }, 'Валюту ' + code + ' прибрано');
});
$('addCur').addEventListener('click', () => {
  const code = $('ncode').value; if (!code) { $('ncode').focus(); return; }
  mutate(() => { if (!curOf(code)) S.curs.push({ code, sym: PRESET[code] || code }); return { settings: true }; }, 'Додано валюту ' + code);
});
$('ctabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { ctab = b.dataset.k; renderSettings(); } });
$('clist').addEventListener('click', e => { const b = e.target.closest('[data-ce]'); if (b) openCat(b.dataset.ce, ctab); });
/** A new category is created only when its dialog is saved. */
function newCat(key) {
  const n = S[key].length;
  openCat(rid(), key, { name: 'Нова категорія', emo: EMOJIS[(n * 7) % EMOJIS.length], color: ['#ff8fab', '#b98cff', '#7cc6b4', '#ffb347', '#6fa8ff'][n % 5] });
  $('cname').select();
}
$('addCat').addEventListener('click', () => newCat(ctab));

// bottom navigation
function go(p, fromHistory) {
  if (!fromHistory && p !== page) history.pushState({ page: p }, '');
  page = p; write('vyt_view', p); renderAll();
}
// the system Back button walks back through sections
addEventListener('popstate', e => {
  for (const d of document.querySelectorAll('dialog[open]')) closeDlg(d);
  go(e.state?.page || 'rec', true); scrollTo({ top: 0 });
});
function openAdd() {
  if (ftype !== 'fx') fcur = startCur(ftype);
  fpm = pmFor(ftype);
  $('date').value = $('date').value || ymd(now);
  renderForm();
  openDlg($('dAdd'));
  (ftype === 'fx' ? $('fxA') : $('amount')).focus();
}
$('addClose').addEventListener('click', () => closeDlg($('dAdd')));
$('toNow').addEventListener('click', () => { view = { y: now.getFullYear(), m: now.getMonth() }; renderAll(); });
$('bkLater').addEventListener('click', () => { write('vyt_bk_later', String(Date.now() + 7 * 864e5)); renderBanners(); });
document.querySelector('.tabbar').addEventListener('click', e => {
  const b = e.target.closest('[data-go]');
  if (b) { go(b.dataset.go); scrollTo({ top: 0 }); }
});
$('plus').addEventListener('click', openAdd);

// toast & hearts
let tt, undoFn;
function toast(m, undo, bad) {
  $('tmsg').textContent = m; undoFn = undo;
  $('tundo').hidden = !undo;
  $('toast').className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(tt); tt = setTimeout(() => $('toast').classList.remove('show'), undo ? 6000 : bad ? 5000 : 2500);
}
$('tundo').addEventListener('click', () => { const f = undoFn; undoFn = null; $('toast').classList.remove('show'); f?.(); });
function hearts(ch) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < 8; i++) {
    const s = document.createElement('span');
    s.textContent = ch; s.style.left = (10 + Math.random() * 80) + '%'; s.style.animationDelay = (Math.random() * .4) + 's';
    s.style.fontSize = (14 + Math.random() * 20) + 'px'; if (ch !== '♥') s.style.color = 'var(--mint)';
    $('hearts').append(s); setTimeout(() => s.remove(), 2200);
  }
}

// other tabs of the same browser
addEventListener('storage', e => {
  if (sync || unsaved || (e.key !== K_SETTINGS && e.key !== K_RECORDS)) return;
  const f = loadLocal(); if (f.error || f.damaged) return;
  S = f.S; E = f.E;
  if (editId && !E.some(x => x.id === editId)) closeDlg($('dEdit'));
  renderAll();
});

// keep "today" fresh when the app stays open for days
function tick() {
  const t = new Date();
  if (ymd(t) === ymd(now)) return;
  const old = ymd(now), wasCur = view.y === now.getFullYear() && (!isMonth() || view.m === now.getMonth());
  now = t;
  if ($('date').value === old) $('date').value = ymd(t);
  if (wasCur) view = { y: t.getFullYear(), m: t.getMonth() };
  runRecurring();
  renderAll();
}
addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
addEventListener('focus', tick);
setInterval(tick, 60000);

function runRecurring() {
  const due = dueRecurring(S, now);
  if (!due.records.length && !Object.keys(due.updates).length) return;
  mutate(() => { const put = []; applyDue(due, put); return { put, settings: true }; }, due.records.length ? 'Додано регулярних платежів: ' + due.records.length : null);
}

// ---------- install ----------
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let deferred = null;
function installHelp(short) {
  const ios = '<ol><li>Відкрий цю сторінку в Safari</li><li>Натисни «Поділитися» (квадрат зі стрілкою)</li><li>Обери «На початковий екран», потім «Додати»</li></ol><p class="note" style="color:inherit">Важливо: записи, зроблені в Safari, не переносяться в застосунок на екрані. Щоб перенести, збережи копію в Safari і віднови її в застосунку.</p>';
  const android = '<ol><li>Відкрий сторінку в Chrome</li><li>Натисни меню ⋮</li><li>Обери «Встановити застосунок» або «Додати на головний екран»</li></ol>';
  if (short) return deferred ? '<p>Застосунок відкриватиметься з іконки і працюватиме без інтернету.</p>' : '<p>Так застосунок відкриватиметься з іконки і працюватиме без інтернету:</p>' + (isIOS ? ios : android);
  return standalone ? '<p class="note" style="margin:0">Застосунок уже встановлено ♥</p>' : '<p class="f" style="margin-top:0">iPhone</p>' + ios + '<p class="f">Android</p>' + android;
}
function showInstall() {
  if (standalone || inClaude || +read('vyt_inst_hide') > Date.now()) { $('install').hidden = true; return; }
  $('instText').innerHTML = installHelp(true);
  $('instBtn').hidden = !deferred; $('install').hidden = false;
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; showInstall(); });
$('instBtn').addEventListener('click', async () => { if (!deferred) return; deferred.prompt(); const r = await deferred.userChoice; deferred = null; if (r.outcome === 'accepted') $('install').hidden = true; });
$('instHide').addEventListener('click', () => { $('install').hidden = true; write('vyt_inst_hide', String(Date.now() + 14 * 864e5)); });
addEventListener('appinstalled', () => { $('install').hidden = true; toast('Готово! Шукай іконку на екрані ♥'); });

// ---------- start ----------
$('date').value = ymd(now);
history.replaceState({ page }, '');
showInstall();
runRecurring();
renderAll();
if (!boot.error) { unsaved = !saveLocal(S, E); $('warn').hidden = !unsaved; }   // also writes migrated data in the new format
else $('warn').hidden = false;
if (!inClaude && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
if (!inClaude) navigator.storage?.persist?.().catch(() => {});

// Inside claude.ai the same page can sync through the person's account.
if (inClaude) import('./claude.js').then(async m => {
  const c = await m.connect(); if (!c) return;
  const local = E.slice();
  if (c.initial.empty) { c.settings(S); local.forEach(c.put); }
  else {
    if (c.initial.settings) S = migrateSettings(c.initial.settings);
    E = c.initial.records.map(migrateRecord).filter(x => !validateRecord(x));
  }
  sync = c;
  saveLocal(S, E); renderAll();
  $('sync').textContent = 'Синхронізується з твоїм акаунтом Claude';
  c.subscribe(recs => { E = recs.map(migrateRecord).filter(x => !validateRecord(x)); saveLocal(S, E); renderAll(); });
}).catch(() => {});
