/* SubTrack v1.1.1 app.js — ساخته شده توسط موز کینگدوم / ساخته شده توسط موز کینگدوم / Created by Moz Kingdom.
   Offline subscription manager UI. Data: localStorage.
   Uses window.STCore contracts; every newer core function is guarded with a
   local fallback so a missing/older core can never white-screen the UI. */
(function () {
'use strict';
var C = window.STCore || {};
var LS_KEY = 'subtrack.v1';            /* same key as v1.0: update keeps data */
var LS_BAK = 'subtrack.v1.bak';        /* last good state */
var LS_PREIMPORT = 'subtrack.v1.preimport';
var VERSION = '1.1.1';
var STATUSES = ['active', 'paused', 'cancelled', 'archived'];
var MONTH_FREQ = { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, annual: 12, biennial: 24 };

function defaultSettings() {
  return { lang: 'en', calendar: 'greg', currency: 'USD', theme: 'system',
    notifEnabled: true, notifTime: '09:00', profileName: '', onboarded: false, sampleLoaded: false };
}
function defaultState() {
  return { version: 2, settings: defaultSettings(), subs: [], payments: [], customCategories: [] };
}
function later(fn, ms) { var t = setTimeout(fn, ms); if (t && t.unref) t.unref(); return t; }
function clone(o) { try { return JSON.parse(JSON.stringify(o)); } catch (e) { return o; } }
function esc(s) {
  if (typeof C.escapeHtml === 'function') { try { return C.escapeHtml(s == null ? '' : String(s)); } catch (e) {} }
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}
function safeColor(c) { return /^#[0-9a-fA-F]{3,8}$/.test(String(c || '')) ? String(c) : '#0EA5B7'; }
function safeStatus(s) { return STATUSES.indexOf(s) >= 0 ? s : 'active'; }
function safeUrl(u) {
  u = String(u || '').trim();
  return /^https?:\/\/[^\s]+\.[^\s]+$/i.test(u) ? u : '';
}

/* ---------- core contract wrappers with fallbacks ---------- */
function sanitize(raw) {
  if (typeof C.sanitizeState === 'function') {
    try { var r = C.sanitizeState(raw); if (r && r.state) return r; } catch (e) {}
  }
  var d = defaultState(), s = (raw && typeof raw === 'object') ? raw : {};
  var inner = (s.state && typeof s.state === 'object' && !s.subs) ? s.state : s;
  d.settings = Object.assign(defaultSettings(), inner.settings || {});
  d.subs = (Array.isArray(inner.subs) ? inner.subs : []).filter(function (x) {
    return x && typeof x === 'object' && x.id != null && x.name != null;
  }).map(function (x) { x.id = String(x.id); x.status = safeStatus(x.status); return x; });
  d.payments = (Array.isArray(inner.payments) ? inner.payments : []).filter(function (x) {
    return x && typeof x === 'object' && x.subId != null;
  });
  d.customCategories = (Array.isArray(inner.customCategories) ? inner.customCategories : [])
    .filter(function (x) { return typeof x === 'string' && x; });
  return { state: d, report: { migratedFrom: inner.version || null, repaired: 0,
    droppedSubs: 0, droppedPayments: 0, warnings: [] } };
}
function normalizeSettings(st) {
  var s = Object.assign(defaultSettings(), st || {});
  if (s.lang !== 'fa') s.lang = 'en';
  if (s.calendar !== 'jalali') s.calendar = 'greg';
  if (!C.currencyByCode || !C.currencyByCode(s.currency)) s.currency = s.lang === 'fa' ? 'IRT' : 'USD';
  if (['system', 'light', 'dark'].indexOf(s.theme) < 0) s.theme = 'system';
  if (!/^\d{2}:\d{2}$/.test(String(s.notifTime || ''))) s.notifTime = '09:00';
  s.profileName = String(s.profileName || '');
  s.notifEnabled = s.notifEnabled !== false;
  s.onboarded = !!s.onboarded; s.sampleLoaded = !!s.sampleLoaded;
  return s;
}
function daysInGregMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function advanceDue(sub, fromISO) {
  if (typeof C.advanceDue === 'function') { try { var r = C.advanceDue(sub, fromISO); if (r) return r; } catch (e) {} }
  var months = MONTH_FREQ[sub.freqType];
  if (months && C.parseISO(fromISO)) {
    var p = C.parseISO(fromISO), total = p.y * 12 + (p.m - 1) + months;
    var y = Math.floor(total / 12), m = total - y * 12 + 1;
    var anchor = Math.round(Number(sub.anchorDay)) || p.d;
    return C.toISO(y, m, Math.min(anchor, daysInGregMonth(y, m)));
  }
  return C.advanceISO(fromISO, sub.freqType, sub.customDays);
}
function planPayment(sub, todayISO, periodsWanted) {
  if (typeof C.planPayment === 'function') {
    try { var r = C.planPayment(sub, todayISO, periodsWanted); if (r && r.dueDates) return r; } catch (e) {}
  }
  var due = sub.nextDate, overdue = 0, guard = 0, d = due;
  while (d && d <= todayISO && guard++ < 1000) { overdue++; d = advanceDue(sub, d); }
  var n = periodsWanted ? Math.max(1, Math.round(periodsWanted)) : Math.max(1, overdue);
  var dates = [], cur = due;
  for (var i = 0; i < n && cur; i++) { dates.push(cur); cur = advanceDue(sub, cur); }
  return { periods: dates.length, dueDates: dates, nextDate: cur, overduePeriods: overdue };
}
function occurrences(sub, startISO, endISO, limit) {
  if (typeof C.occurrencesInRange === 'function') {
    try { var r = C.occurrencesInRange(sub, startISO, endISO, limit || 1000);
      if (r && Array.isArray(r.dates)) return r; } catch (e) {}
  }
  var dates = C.occurrencesBetween ? C.occurrencesBetween(sub, startISO, endISO) : [];
  return { dates: dates, truncated: dates.length >= 400 };
}
function analyticsSummary() {
  if (typeof C.analyticsSummary === 'function') {
    try { var r = C.analyticsSummary(state.subs, state.payments, today());
      if (r && r.byCurrency) return r; } catch (e) {}
  }
  var by = {}, td = today();
  function bucket(code) {
    if (!by[code]) by[code] = { monthlyMinor: 0, annualMinor: 0, activeCount: 0, overdueMinor: 0,
      overdueCount: 0, forecast30Minor: 0, forecast90Minor: 0, forecast365Minor: 0,
      mostExpensive: [], paidTotalMinor: 0, categoryMonthly: {} };
    return by[code];
  }
  activeSubs().forEach(function (s) {
    var b = bucket(s.currency), plan = planPayment(s, td);
    b.monthlyMinor += C.monthlyMinor(s); b.annualMinor += C.annualMinor(s); b.activeCount++;
    if (plan.overduePeriods > 0) { b.overdueMinor += plan.overduePeriods * s.amountMinor; b.overdueCount++; }
    [30, 90, 365].forEach(function (n) {
      var occ = occurrences(s, td, C.addDaysISO(td, n), 1000).dates.length;
      b['forecast' + n + 'Minor'] += occ * s.amountMinor;
    });
    b.categoryMonthly[s.category] = (b.categoryMonthly[s.category] || 0) + C.monthlyMinor(s);
    b.mostExpensive.push({ id: s.id, name: s.name, monthlyMinor: C.monthlyMinor(s) });
  });
  state.payments.forEach(function (p) {
    if (p.status === 'paid') bucket(p.currency).paidTotalMinor += Math.round(Number(p.amountMinor)) || 0;
  });
  Object.keys(by).forEach(function (code) {
    by[code].mostExpensive.sort(function (a, b) { return b.monthlyMinor - a.monthlyMinor; });
    by[code].mostExpensive = by[code].mostExpensive.slice(0, 5);
  });
  return { byCurrency: by, currencies: Object.keys(by) };
}
function isoToJalaali(iso) {
  if (typeof C.isoToJalaali === 'function') { try { var r = C.isoToJalaali(iso); if (r) return r; } catch (e) {} }
  var p = C.parseISO(iso); return p ? C.toJalaali(p.y, p.m, p.d) : null;
}
function jalaaliToISO(jy, jm, jd) {
  jy = Math.round(Number(jy)); jm = Math.round(Number(jm)); jd = Math.round(Number(jd));
  if (!(jy >= 1000 && jy <= 2000 && jm >= 1 && jm <= 12 && jd >= 1 && jd <= daysInJalaaliMonth(jy, jm))) return null;
  if (typeof C.jalaaliToISO === 'function') { try { var r = C.jalaaliToISO(jy, jm, jd); if (r) return r; } catch (e) {} }
  var g = C.fromJalaali(jy, jm, jd);
  return g ? C.toISO(g.gy, g.gm, g.gd) : null;
}
function daysInJalaaliMonth(jy, jm) {
  if (typeof C.daysInJalaaliMonth === 'function') { try { return C.daysInJalaaliMonth(jy, jm); } catch (e) {} }
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return (C.isLeapJalaali && C.isLeapJalaali(jy)) ? 30 : 29;
}
function addJalaliMonths(jy, jm, delta) {
  if (typeof C.addJalaliMonths === 'function') { try { var r = C.addJalaliMonths(jy, jm, delta); if (r) return r; } catch (e) {} }
  var total = jy * 12 + (jm - 1) + delta, y = Math.floor(total / 12);
  return { jy: y, jm: total - y * 12 + 1 };
}
function jalaliMonthGrid(jy, jm) {
  if (typeof C.jalaliMonthGrid === 'function') {
    try { var r = C.jalaliMonthGrid(jy, jm); if (r && r.cells && r.cells.length === 42) return r; } catch (e) {}
  }
  var firstISO = jalaaliToISO(jy, jm, 1), p = C.parseISO(firstISO);
  var dow = new Date(Date.UTC(p.y, p.m - 1, p.d, 12)).getUTCDay(); /* 0=Sun */
  var offset = (dow + 1) % 7; /* Saturday-first */
  var start = C.addDaysISO(firstISO, -offset), cells = [];
  for (var i = 0; i < 42; i++) {
    var iso = C.addDaysISO(start, i), j = isoToJalaali(iso);
    cells.push({ iso: iso, jy: j.jy, jm: j.jm, jd: j.jd, inMonth: j.jy === jy && j.jm === jm });
  }
  return { daysInMonth: daysInJalaaliMonth(jy, jm), firstWeekday: offset, cells: cells };
}
function parseAmount(str, code) {
  if (typeof C.parseAmountInput === 'function') {
    try { var r = C.parseAmountInput(str, code);
      if (r && typeof r.ok === 'boolean') {
        if (!r.ok) r.error = r.error === 'amount_too_large' ? 'err_amount_too_large'
          : /ambiguous|invalid_format|too_many_decimals/.test(r.error || '') ? 'err_amount_ambiguous'
          : 'err_amount_positive';
        return r;
      } } catch (e) {}
  }
  var s = String(str == null ? '' : str).trim();
  if (!s) return { ok: false, minor: null, error: 'err_amount_positive' };
  if (/[.,]/.test(s) && s.indexOf('.') >= 0 && s.indexOf(',') >= 0)
    return { ok: false, minor: null, error: 'err_amount_ambiguous' };
  var minor = C.parseAmountToMinor ? C.parseAmountToMinor(s, code) : null;
  if (minor == null || !(minor > 0)) return { ok: false, minor: null, error: 'err_amount_positive' };
  return { ok: true, minor: minor, error: null };
}
function normalizeSearch(s) {
  if (typeof C.normalizeSearchText === 'function') { try { return C.normalizeSearchText(s); } catch (e) {} }
  return String(s == null ? '' : s)
    .replace(/[۰-۹]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); })
    .replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
    .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, '')
    .toLowerCase().trim();
}
function makeBackup() {
  if (typeof C.makeBackup === 'function') {
    try { var r = C.makeBackup(state, new Date().toISOString()); if (r) return r; } catch (e) {}
  }
  return { app: 'SubTrack', backupVersion: 2, version: 2,
    exportedAt: new Date().toISOString(), state: clone(state) };
}
function validateBackup(text) {
  if (typeof C.validateBackup === 'function') {
    try { var r = C.validateBackup(text); if (r && typeof r.ok === 'boolean') return r; } catch (e) {}
  }
  try {
    var data = typeof text === 'string' ? JSON.parse(text) : text;
    var inner = data && data.state ? data.state : data;
    if (!inner || !Array.isArray(inner.subs) || !inner.settings)
      return { ok: false, errors: ['err_import_invalid'], summary: null, state: null };
    var res = sanitize(inner);
    return { ok: true, errors: [], state: res.state,
      summary: { subs: res.state.subs.length, payments: res.state.payments.length,
        exportedAt: data.exportedAt || '', backupVersion: data.backupVersion || data.version || 1,
        droppedSubs: res.report.droppedSubs || 0, droppedPayments: res.report.droppedPayments || 0 } };
  } catch (e) { return { ok: false, errors: ['err_import_invalid'], summary: null, state: null }; }
}
function reminderPlan(nowMillis) {
  if (typeof C.reminderPlan === 'function') {
    try { var r = C.reminderPlan(state.subs, state.settings, nowMillis);
      if (Array.isArray(r)) return r; } catch (e) {}
  }
  /* Fallback policy: future due/trial reminders at notifTime; one overdue
     reminder per overdue sub at the next notifTime (no daily spam: native
     dedupes by key, and the key includes the missed due date). */
  var out = [], td = today(), st = state.settings;
  if (!st.notifEnabled || !st.onboarded) return out;
  function trigger(dateISO, daysBefore) {
    var p = C.parseISO(C.addDaysISO(dateISO, -daysBefore));
    var hm = String(st.notifTime || '09:00').split(':');
    return new Date(p.y, p.m - 1, p.d, Number(hm[0]) || 9, Number(hm[1]) || 0, 0, 0).getTime();
  }
  activeSubs().forEach(function (s) {
    var days = (s.reminderDays && s.reminderDays.length) ? s.reminderDays : [];
    if (s.nextDate < td) {
      var t = trigger(td, 0); if (t <= nowMillis) t = trigger(C.addDaysISO(td, 1), 0);
      out.push({ key: s.id + '|overdue|' + s.nextDate, subId: s.id, kind: 'overdue',
        dueISO: s.nextDate, reminderDaysBefore: 0, triggerMillis: t });
    } else {
      occurrences(s, td, C.addDaysISO(td, 370), 80).dates.forEach(function (due) {
        days.forEach(function (d) {
          var tr = trigger(due, d);
          if (tr <= nowMillis && nowMillis - tr < 86400000 && due >= td) tr = nowMillis + 60000;
          if (tr > nowMillis) out.push({ key: s.id + '|due|' + due + '|' + d, subId: s.id,
            kind: 'due', dueISO: due, reminderDaysBefore: d, triggerMillis: tr });
        });
      });
    }
    if (s.isTrial && s.trialEnd && s.trialEnd >= td) {
      days.forEach(function (d) {
        var tr = trigger(s.trialEnd, d);
        if (tr > nowMillis) out.push({ key: s.id + '|trial|' + s.trialEnd + '|' + d, subId: s.id,
          kind: 'trial', dueISO: s.trialEnd, reminderDaysBefore: d, triggerMillis: tr });
      });
    }
  });
  out.sort(function (a, b) { return a.triggerMillis - b.triggerMillis; });
  return out.slice(0, 400);
}

/* ---------- load / save with recovery ---------- */
var bootNotice = null;
function tryLoadRaw(raw) {
  if (!raw) return null;
  var parsed = JSON.parse(raw); /* throws on corrupt */
  var res = sanitize(parsed);
  res.state.settings = normalizeSettings(res.state.settings);
  res.state.version = 2;
  return res;
}
function load() {
  var raw = null;
  try { raw = localStorage.getItem(LS_KEY); } catch (e) {}
  if (raw) {
    try {
      var res = tryLoadRaw(raw);
      if (res.report && (res.report.droppedSubs || res.report.droppedPayments))
        bootNotice = 'toast_data_repaired';
      return res.state;
    } catch (e) {
      try {
        var bak = localStorage.getItem(LS_BAK);
        if (bak) { var r2 = tryLoadRaw(bak); bootNotice = 'toast_data_recovered'; return r2.state; }
      } catch (e2) {}
      bootNotice = 'toast_data_recovered';
      return defaultState();
    }
  }
  return defaultState();
}
var state = load();
var saveError = false;
function save() {
  var raw;
  try { raw = JSON.stringify(state); } catch (e) { raw = null; }
  if (!raw) { noteSaveFailure(); return false; }
  try {
    var prev = localStorage.getItem(LS_KEY);
    if (prev && prev !== raw) {
      try { JSON.parse(prev); localStorage.setItem(LS_BAK, prev); } catch (e) {}
    }
    localStorage.setItem(LS_KEY, raw);
    if (saveError) { saveError = false; }
    return true;
  } catch (e) { noteSaveFailure(); return false; }
}
function noteSaveFailure() {
  if (!saveError) { saveError = true; toast(t('err_save_failed'), true, 6000); }
  else saveError = true;
}
/* Every mutation: persist, then reschedule reminders. */
function commit() { var ok = save(); syncReminders(); return ok; }

var ui = { screen: state.settings.onboarded ? 'home' : 'onboarding', tab: 'home', stack: [],
  subId: null, editingId: null, filter: 'all', search: '', sort: 'nextDate',
  calMode: 'month', calCursor: C.todayISO(), calSelected: C.todayISO(),
  langSearch: '', obStep: 0, obTouched: {}, form: null, formSnapshot: '', modal: null,
  fieldErrors: {}, formErrors: [], pendingImport: null, payCount: 1, saving: false,
  anCurrency: null, scheduledCount: null, lastToday: C.todayISO(), profileSaved: false,
  currencyPending: null, dupPending: false };

function lang() { return state.settings.lang === 'fa' ? 'fa' : 'en'; }
function t(key, params) {
  if (params) { var p = {}; for (var k in params) p[k] = typeof params[k] === 'number' ? fmtN(params[k]) : params[k]; params = p; }
  return window.ST_T(key, params, lang());
}
function fmtN(n, dec) { return C.formatNum(n, lang(), dec || 0); }
function money(minor, code) { return C.formatMoney(minor, code, lang()); }
function icon(name, cls) { return '<svg class="ic ' + esc(cls || '') + '" aria-hidden="true"><use href="#i-' + esc(name) + '"></use></svg>'; }
function today() { return C.todayISO(); }
function months() { return t(state.settings.calendar === 'jalali' ? 'monthsJalali' : 'monthsGreg').split(','); }
function fmtDate(iso, withYear) {
  if (!iso || !C.isValidISO(iso)) return '—';
  var d, m, y;
  if (state.settings.calendar === 'jalali') { var j = isoToJalaali(iso); d = j.jd; m = j.jm; y = j.jy; }
  else { var p = C.parseISO(iso); d = p.d; m = p.m; y = p.y; }
  return fmtN(d) + ' ' + months()[m - 1] + (withYear === false ? '' : ' ' + fmtN(y));
}
function dueText(sub) {
  var d = C.daysBetween(today(), sub.nextDate);
  if (d < 0) return t('common_days_overdue', { n: -d });
  if (d === 0) return t('common_due_today');
  if (d === 1) return t('common_due_tomorrow');
  return t('common_due_in_days', { n: d });
}
function freqText(sub) {
  if (sub.freqType === 'custom') return t('common_every_n_days', { n: sub.customDays || 30 });
  return t('freq_' + sub.freqType);
}
function catText(cat) {
  var key = 'cat_' + cat, v = t(key);
  return v === key ? String(cat == null ? '' : cat) : v;
}
function avatar(sub, cls) {
  var letter = (sub.name || '?').trim().charAt(0).toUpperCase() || '?';
  return '<div class="avatar ' + esc(cls || '') + '" style="background:' +
    safeColor(sub.color || (C.colorForName ? C.colorForName(sub.name) : '')) + '">' + esc(letter) + '</div>';
}
function badge(sub) {
  var st = safeStatus(sub.status);
  if (sub.isTrial && st === 'active')
    return '<span class="badge badge--trial">' + icon('star', 'ic--sm') + esc(t('status_trial')) + '</span>';
  return '<span class="badge badge--' + st + '">' + esc(t('status_' + st)) + '</span>';
}
function subById(id) { for (var i = 0; i < state.subs.length; i++) if (String(state.subs[i].id) === String(id)) return state.subs[i]; return null; }
function activeSubs() { return state.subs.filter(function (s) { return safeStatus(s.status) === 'active'; }); }
function bridge() { return window.AndroidBridge || null; }
function bridgeCall(name) {
  var b = bridge();
  if (!b || typeof b[name] !== 'function') return undefined;
  try { return b[name].apply(b, Array.prototype.slice.call(arguments, 1)); } catch (e) { return undefined; }
}

function applyTheme() {
  var th = state.settings.theme, dark = th === 'dark' ||
    (th === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  document.documentElement.lang = lang();
  document.documentElement.dir = lang() === 'fa' ? 'rtl' : 'ltr';
  bridgeCall('setStatusBarColor', dark ? '#071E2E' : '#06283D');
}

/* Toast: plain, error, or with one action (Undo). */
var toastTimer = null, toastAction = null;
function toast(msg, isErr, duration, action) {
  var el = document.getElementById('toast');
  if (!el) return;
  toastAction = action || null;
  if (action) {
    el.innerHTML = '<span class="toast-msg">' + esc(msg) + '</span>' +
      '<button class="toast-action" data-act="toast-action">' + esc(action.label) + '</button>';
  } else el.textContent = msg;
  el.className = 'show' + (isErr ? ' toast--error' : '');
  clearTimeout(toastTimer);
  toastTimer = later(function () { el.className = ''; toastAction = null; },
    duration || (action ? 10000 : 2800));
}
function undoToast(msg, restoreFn) {
  toast(msg, false, 10000, { label: t('common_undo'), run: restoreFn });
}

/* ---------- navigation ---------- */
function go(screen, opts) {
  opts = opts || {};
  if (!opts.replace && ui.screen !== screen) ui.stack.push(ui.screen);
  if (ui.stack.length > 30) ui.stack.shift();
  ui.screen = screen;
  if (['home', 'subs', 'calendar', 'analytics'].indexOf(screen) >= 0) ui.tab = screen;
  render();
  var sc = document.getElementById('screen'); if (sc) sc.scrollTop = 0;
}
function formDirty() {
  if (ui.screen !== 'form' || !ui.form) return false;
  try { collectForm(); } catch (e) {}
  return JSON.stringify(ui.form) !== ui.formSnapshot;
}
function requestBack() {
  if (ui.screen === 'form' && formDirty()) {
    confirmDialog(t('confirm_discard_title'), t('confirm_discard_body'),
      'discard-confirm', true, t('common_discard'));
    return true;
  }
  return doBack();
}
function doBack() {
  if (ui.stack.length) {
    var prev = ui.stack.pop(); ui.screen = prev;
    if (['home', 'subs', 'calendar', 'analytics'].indexOf(prev) >= 0) ui.tab = prev;
    render(); return true;
  }
  if (ui.screen !== 'home' && ui.screen !== 'onboarding') {
    ui.screen = 'home'; ui.tab = 'home'; render(); return true;
  }
  return false;
}
window.__onBack = function () {
  if (ui.modal) { closeModal(); return true; }
  if (ui.screen === 'onboarding') return false;
  return requestBack();
};
window.__openSub = function (id) {
  if (subById(id)) { ui.subId = String(id); closeModal(); go('detail'); }
};
function refreshIfDayChanged() {
  var td = today();
  if (td !== ui.lastToday) {
    ui.lastToday = td;
    if (ui.calSelected < td) { /* keep selection; cursor follows today in month view */ }
    render(); syncReminders();
  } else if (ui.screen === 'settings') render();
}
window.__onResume = function () { refreshIfDayChanged(); syncReminders(); };
function armMidnightTimer() {
  var now = new Date();
  var next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5, 0);
  later(function () { refreshIfDayChanged(); armMidnightTimer(); },
    Math.max(1000, next.getTime() - now.getTime()));
}

function headerHTML() {
  if (ui.screen === 'onboarding') return '';
  var backScreens = { detail: 1, form: 1, settings: 1, language: 1, privacy: 1, about: 1, backup: 1 };
  if (backScreens[ui.screen]) {
    var sub = subById(ui.subId);
    var title = ui.screen === 'detail' ? (sub ? esc(sub.name) : '') :
      ui.screen === 'form' ? esc(t(ui.editingId ? 'form_edit_title' : 'form_add_title')) :
      ui.screen === 'settings' ? esc(t('nav_settings')) :
      ui.screen === 'language' ? esc(t('set_language')) :
      ui.screen === 'privacy' ? esc(t('set_privacy')) :
      ui.screen === 'about' ? esc(t('set_about')) : esc(t('backup_export_title'));
    var action = ui.screen === 'form'
      ? '<button class="icon-btn" data-act="form-save" aria-label="' + esc(t('common_save')) + '">' + icon('check') + '</button>'
      : ui.screen === 'detail'
      ? '<button class="icon-btn" data-act="detail-menu" aria-label="' + esc(t('detail_actions')) + '">' + icon('menu') + '</button>'
      : '<span style="width:44px"></span>';
    return '<div class="hdr hdr--plain"><div class="hdr-row">' +
      '<button class="icon-btn" data-act="back" aria-label="' + esc(t('common_back')) + '">' + icon('back', 'dir-flip') + '</button>' +
      '<div class="hdr-title grow" title="' + title + '">' + title + '</div>' + action + '</div></div>';
  }
  return '<div class="hdr hdr--navy"><div class="hdr-row">' +
    '<div class="logo-mark">' + icon('calendar') + '</div>' +
    '<div class="logo-text grow">Sub<span class="accent">Track</span></div>' +
    '<button class="icon-btn icon-btn--navy" data-act="go-settings" aria-label="' + esc(t('nav_settings')) + '">' + icon('gear') + '</button>' +
    '</div></div>';
}
function navHTML() {
  if (ui.screen === 'onboarding' || ui.screen === 'form') return '';
  function item(screen, ic, key) {
    return '<button class="nav-item' + (ui.tab === screen && ui.screen === screen ? ' is-active' : '') +
      '" data-act="tab" data-screen="' + screen + '" aria-label="' + esc(t(key)) + '"><span class="nav-ic">' + icon(ic) +
      '</span><span class="nav-label">' + esc(t(key)) + '</span></button>';
  }
  return '<div class="bnav">' + item('home', 'home', 'nav_home') + item('subs', 'list', 'nav_subs') +
    '<button class="nav-fab" data-act="add" aria-label="' + esc(t('nav_add')) + '">' + icon('plus', 'ic--lg') + '</button>' +
    item('calendar', 'calendar', 'nav_calendar') + item('analytics', 'chart', 'nav_analytics') + '</div>';
}
function subRow(sub, showDue) {
  var st = safeStatus(sub.status), dim = st !== 'active' ? ' is-dim' : '';
  var due = C.dueState ? C.dueState(sub, today()) : 'later';
  if (['overdue', 'today', 'soon', 'later'].indexOf(due) < 0) due = 'later';
  return '<button class="sub-row' + dim + '" data-act="open-sub" data-id="' + esc(sub.id) + '">' + avatar(sub) +
    '<span class="row-main"><span class="row-title" title="' + esc(sub.name) + '">' + esc(sub.name) + '</span>' +
    '<span class="row-sub">' + esc(money(sub.amountMinor, sub.currency)) + ' · ' + esc(freqText(sub)) + '</span>' +
    '<span class="row-sub">' + esc(t('dash_next', { date: fmtDate(sub.nextDate) })) + '</span></span>' +
    '<span class="row-end">' + badge(sub) +
    (showDue && st === 'active' ? '<span class="due-pill due-pill--' + due + '">' + esc(dueText(sub)) + '</span>' : '') +
    '</span></button>';
}
function emptyState(ic, titleKey, bodyKey, btnHTML) {
  return '<div class="empty"><div class="empty-ic">' + icon(ic, 'ic--xl') + '</div>' +
    '<div class="empty-title">' + esc(t(titleKey)) + '</div>' +
    (bodyKey ? '<p class="empty-text">' + esc(t(bodyKey)) + '</p>' : '') + (btnHTML || '') + '</div>';
}

/* ---------- onboarding ---------- */
function onboardingHTML() {
  var step = ui.obStep, slides = [1, 2, 3, 4, 5];
  var illos = ['calendar', 'bell', 'chart', 'shield', 'star'];
  var h = '<div class="page page--navy"><div class="ob">';
  h += '<div class="row" style="justify-content:flex-end">' +
    '<button class="chip' + (lang() === 'en' ? ' is-active' : '') + '" data-act="ob-lang" data-lang="en">English</button>' +
    '<button class="chip' + (lang() === 'fa' ? ' is-active' : '') + '" data-act="ob-lang" data-lang="fa">فارسی</button></div>';
  h += '<div class="ob-hero"><div class="ob-illo"><div class="ob-cal">' + icon(illos[step], 'ic--xl') + '</div>' +
    '<div class="ob-badge ob-badge--check">' + icon('check') + '</div></div></div>';
  if (step === 0) h += '<div class="ob-logo">Sub<span class="accent">Track</span></div><p class="ob-text">' + esc(t('tagline')) + '</p>';
  h += '<h1 class="ob-title">' + esc(t('ob' + (step + 1) + '_title')) + '</h1><p class="ob-text">' + esc(t('ob' + (step + 1) + '_body')) + '</p>';
  if (step === 4) {
    h += '<div class="field" style="text-align:start"><label class="label" style="color:#fff">' +
      esc(t('ob_name_label')) + ' <span class="muted">(' + esc(t('common_optional')) + ')</span></label>' +
      '<input class="input" id="obName" value="' + esc(state.settings.profileName) + '" autocomplete="name"></div>' +
      '<div class="field-row" style="text-align:start">' +
      '<div class="field field--grow"><label class="label" style="color:#fff">' + esc(t('set_calendar')) + '</label>' +
      '<select class="select" id="obCalendar">' +
      '<option value="greg"' + (state.settings.calendar === 'greg' ? ' selected' : '') + '>' + esc(t('set_calendar_greg')) + '</option>' +
      '<option value="jalali"' + (state.settings.calendar === 'jalali' ? ' selected' : '') + '>' + esc(t('set_calendar_jalali')) + '</option></select></div>' +
      '<div class="field field--grow"><label class="label" style="color:#fff">' + esc(t('set_currency')) + '</label>' +
      '<select class="select" id="obCurrency">' +
      options(C.CURRENCIES, state.settings.currency, function (c) { return c.code; }) + '</select></div></div>';
  }
  h += '<div class="dots">' + slides.map(function (_, i) {
    return '<span class="dot' + (i === step ? ' is-active' : '') + '"></span>'; }).join('') + '</div>';
  h += '<div class="ob-actions">';
  if (step < 4) {
    h += '<button class="btn btn--primary btn--block btn--lg" data-act="ob-next">' + esc(step === 0 ? t('ob_get_started') : t('common_next')) + '</button>' +
      '<button class="skip-link" data-act="ob-skip">' + esc(t('common_skip')) + '</button>';
  } else {
    h += '<button class="btn btn--primary btn--block btn--lg" data-act="ob-sample">' + esc(t('ob_load_sample')) + '</button>' +
      '<button class="btn btn--ghost btn--block" data-act="ob-empty">' + esc(t('ob_start_empty')) + '</button>' +
      '<p class="small muted center">' + esc(t('ob_sample_note')) + '</p>';
  }
  return h + '</div></div></div>';
}
function finishOnboarding(withSample) {
  var nameEl = document.getElementById('obName');
  if (nameEl && nameEl.value != null) state.settings.profileName = String(nameEl.value).trim();
  state.settings.onboarded = true;
  if (withSample) loadSample();
  commit(); ui.stack = []; go('home', { replace: true });
  if (withSample) toast(t('toast_sample_loaded'));
  requestNotifPermissionIfNeeded();
}
function loadSample() {
  if (state.subs.some(function (s) { return s.sample; })) { state.settings.sampleLoaded = true; return; }
  var fa = lang() === 'fa', td = today(), cur = state.settings.currency;
  function d(n) { return C.addDaysISO(td, n); }
  /* Amounts follow the chosen currency: IRT/IRR in toman/rial scale,
     zero-decimal currencies scaled up, others USD-like minor units. */
  var names = fa
    ? ['اشتراک موسیقی', 'فیلم و سریال', 'اینترنت خانه', 'باشگاه ورزشی', 'فضای ابری']
    : ['Music Stream', 'Movie Plus', 'Home Internet', 'Gym Membership', 'Cloud Storage'];
  var base = cur === 'IRT' ? [149000, 199000, 250000, 450000, 99000]
    : cur === 'IRR' ? [1490000, 1990000, 2500000, 4500000, 990000]
    : (C.currencyByCode(cur) && C.currencyByCode(cur).decimals === 0)
      ? [999, 1599, 4999, 2999, 11988]
      : [999, 1599, 4999, 2999, 11988];
  var defs = [
    { freqType: 'monthly', nextDate: d(2), category: 'entertainment', type: 'digital' },
    { freqType: 'monthly', nextDate: d(5), category: 'entertainment', type: 'digital' },
    { freqType: 'monthly', nextDate: d(9), category: 'utilities', type: 'household' },
    { freqType: 'monthly', nextDate: d(14), category: 'health', type: 'membership' },
    { freqType: 'annual', nextDate: d(40), category: 'productivity', type: 'digital',
      isTrial: true, trialStart: d(-4), trialEnd: d(3) }
  ];
  defs.forEach(function (s, i) {
    s.name = names[i]; s.amountMinor = base[i]; s.currency = cur;
    s.id = C.uid(); s.status = 'active'; s.customDays = 30; s.paymentLabel = '';
    s.website = ''; s.notes = ''; s.reminderDays = [3, 1];
    s.color = C.colorForName(s.name); s.createdAt = new Date().toISOString(); s.sample = true;
    s.anchorDay = C.parseISO(s.nextDate).d;
    if (!s.isTrial) { s.isTrial = false; s.trialStart = ''; s.trialEnd = ''; }
    state.subs.push(s);
  });
  state.settings.sampleLoaded = true;
}

/* ---------- dashboard ---------- */
function primaryCurrency(totals) {
  if (totals[state.settings.currency]) return state.settings.currency;
  var keys = Object.keys(totals);
  return keys.length ? keys[0] : state.settings.currency;
}
function homeHTML() {
  var td = today(), act = activeSubs(), totals = C.totalsByCurrency(state.subs);
  var pc = primaryCurrency(totals), tot = totals[pc] || { monthly: 0, annual: 0, count: 0 };
  var upcoming = act.slice().sort(function (a, b) { return a.nextDate < b.nextDate ? -1 : 1; });
  var dueSoon = act.filter(function (s) { var dd = C.daysBetween(td, s.nextDate); return dd >= 0 && dd <= 7; }).length;
  var attention = act.filter(function (s) { return C.daysBetween(td, s.nextDate) <= 1; }).length;
  var trials = act.filter(function (s) { return s.isTrial && s.trialEnd; })
    .sort(function (a, b) { return a.trialEnd < b.trialEnd ? -1 : 1; });
  var name = state.settings.profileName;
  var h = '<div class="page anim-in">';
  h += '<div class="greeting"><div class="greeting-name">' +
    (name ? esc(t('dash_hello_name', { name: name })) : esc(t('dash_hello'))) +
    '</div><div class="greeting-date">' + esc(fmtDate(td)) + '</div></div>';
  if (state.subs.length === 0) {
    h += emptyState('calendar', 'dash_empty_title', 'dash_empty_body',
      '<button class="btn btn--add" data-act="add">' + icon('plus') + ' ' + esc(t('dash_add_first')) + '</button>' +
      '<button class="btn btn--ghost" data-act="load-sample">' + esc(t('set_load_sample')) + '</button>') + '</div>';
    return h;
  }
  h += attention > 0
    ? '<div class="banner banner--warn"><span class="banner-ic">' + icon('alert') + '</span><span class="banner-main">' +
      '<span class="banner-title">' + esc(t('dash_banner_warn_title', { n: attention })) + '</span>' +
      '<span class="banner-sub">' + esc(t('dash_banner_warn_sub')) + '</span></span></div>'
    : '<div class="banner banner--ok"><span class="banner-ic">' + icon('check') + '</span><span class="banner-main">' +
      '<span class="banner-title">' + esc(t('dash_banner_ok_title')) + '</span>' +
      '<span class="banner-sub">' + esc(t('dash_banner_ok_sub')) + '</span></span></div>';
  h += '<div class="stat-grid">' +
    statCard('list', 't-teal', fmtN(act.length), t('dash_active_count')) +
    statCard('wallet', 't-amber', money(tot.monthly, pc), t('dash_monthly_total') + ' · ' + pc) +
    statCard('chart', 't-blue', money(tot.annual, pc), t('dash_annual_total') + ' · ' + pc) +
    statCard('calendar', 't-red', fmtN(dueSoon), t('dash_due_soon')) + '</div>';
  var otherCur = Object.keys(totals).filter(function (c) { return c !== pc; });
  if (otherCur.length) {
    h += '<div class="card card--pad">' + otherCur.map(function (c) {
      return '<div class="kv-row"><span class="kv-label">' + esc(c) + '</span><span class="kv-value">' +
        esc(money(totals[c].monthly, c)) + ' ' + esc(t('dash_per_month')) + '</span></div>'; }).join('') + '</div>';
  }
  h += '<div class="section-head"><span class="section-title">' + esc(t('dash_quick')) + '</span></div>' +
    '<div class="chips">' +
    '<button class="chip" data-act="add">' + icon('plus', 'ic--sm') + ' ' + esc(t('qa_add')) + '</button>' +
    '<button class="chip" data-act="quick-bill">' + icon('home', 'ic--sm') + ' ' + esc(t('qa_bill')) + '</button>' +
    '<button class="chip" data-act="quick-trials">' + icon('star', 'ic--sm') + ' ' + esc(t('qa_trials')) + '</button>' +
    '<button class="chip" data-act="tab" data-screen="calendar">' + icon('calendar', 'ic--sm') + ' ' + esc(t('qa_calendar')) + '</button></div>';
  h += '<div class="section-head"><span class="section-title">' + esc(t('dash_upcoming')) + '</span>' +
    '<button class="view-all" data-act="tab" data-screen="subs">' + esc(t('dash_view_all')) + '</button></div>';
  h += upcoming.length
    ? '<div class="list-card">' + upcoming.slice(0, 5).map(function (s) { return subRow(s, true); }).join('') + '</div>'
    : '<div class="card card--pad muted">' + esc(t('dash_no_upcoming')) + '</div>';
  if (trials.length) {
    h += '<div class="section-head"><span class="section-title">' + esc(t('dash_trials')) + '</span></div><div class="list-card">' +
      trials.map(function (s) {
        var ended = s.trialEnd < td;
        return '<button class="sub-row" data-act="open-sub" data-id="' + esc(s.id) + '">' + avatar(s) +
          '<span class="row-main"><span class="row-title" title="' + esc(s.name) + '">' + esc(s.name) + '</span>' +
          '<span class="row-sub">' + esc(ended ? t('trial_ended_title') : t('dash_trial_ends', { date: fmtDate(s.trialEnd) })) + '</span></span>' +
          '<span class="row-end">' + badge(s) + '</span></button>';
      }).join('') + '</div>';
  }
  var ins = (C.insights ? C.insights(state, td) : []).slice(0, 3);
  if (ins.length) {
    h += '<div class="section-head"><span class="section-title">' + esc(t('dash_insights')) + '</span></div>' +
      ins.map(insightHTML).join('');
  }
  return h + '</div>';
}
function statCard(ic, tint, value, label) {
  return '<div class="stat-card"><span class="stat-ic ' + esc(tint) + '">' + icon(ic) + '</span>' +
    '<span class="stat-value" title="' + esc(value) + '">' + esc(value) + '</span>' +
    '<span class="stat-label">' + esc(label) + '</span></div>';
}
function insightHTML(ins) {
  var p = {}, params = ins.params || {};
  for (var k in params) {
    if (k === 'amountMinor' || k === 'currency') continue;
    if (k === 'category') p.category = catText(params.category);
    else p[k] = params[k];
  }
  if (params.amountMinor != null) p.amount = money(params.amountMinor, params.currency || state.settings.currency);
  var warn = /overdue|trial/.test(ins.key);
  return '<div class="insight-card' + (warn ? ' insight-card--warn' : ' insight-card--good') + '">' +
    '<span class="insight-ic">' + icon(warn ? 'alert' : 'star') + '</span>' +
    '<span class="insight-main"><span class="insight-text">' + esc(t(ins.key, p)) + '</span></span></div>';
}

/* ---------- subscriptions list ---------- */
function subsHTML() {
  var counts = { all: 0, active: 0, paused: 0, cancelled: 0, trial: 0, archived: 0 };
  state.subs.forEach(function (s) {
    var st = safeStatus(s.status);
    if (st !== 'archived') counts.all++;
    counts[st]++; if (s.isTrial && st === 'active') counts.trial++;
  });
  var list = state.subs.filter(function (s) {
    var st = safeStatus(s.status);
    if (ui.filter === 'all') return st !== 'archived';
    if (ui.filter === 'trial') return s.isTrial && st === 'active';
    return st === ui.filter;
  });
  var q = normalizeSearch(ui.search);
  if (q) list = list.filter(function (s) {
    var hay = normalizeSearch([s.name, catText(s.category), s.category, s.notes || '',
      s.paymentLabel || '', s.website || ''].join(' '));
    return hay.indexOf(q) >= 0;
  });
  list = C.sortSubs(list, ui.sort, today());
  var filters = [['all', 'filter_all'], ['active', 'status_active'], ['paused', 'status_paused'],
    ['cancelled', 'status_cancelled'], ['trial', 'filter_trial'], ['archived', 'subs_archived']];
  var h = '<div class="page anim-in"><div class="section-head"><span class="section-title">' +
    esc(t('nav_subs')) + '</span><span class="muted small">' + esc(t('subs_count', { n: list.length })) + '</span></div>';
  h += '<div class="search-wrap"><div class="search-bar grow">' + icon('search') +
    '<input class="search-input" id="subsSearch" placeholder="' + esc(t('subs_search_placeholder')) +
    '" value="' + esc(ui.search) + '" aria-label="' + esc(t('common_search')) + '"></div>' +
    '<select class="select" id="subsSort" style="width:auto" aria-label="' + esc(t('sort_label')) + '">' +
    [['nextDate', 'sort_next'], ['name', 'sort_name'], ['amountDesc', 'sort_amount_high'],
     ['amountAsc', 'sort_amount_low'], ['newest', 'sort_newest']].map(function (o) {
      return '<option value="' + o[0] + '"' + (ui.sort === o[0] ? ' selected' : '') + '>' + esc(t(o[1])) + '</option>';
    }).join('') + '</select></div>';
  h += '<div class="chips">' + filters.map(function (f) {
    return '<button class="chip' + (ui.filter === f[0] ? ' is-active' : '') + '" data-act="filter" data-f="' + f[0] + '">' +
      esc(t(f[1])) + ' <span class="chip-count">' + fmtN(counts[f[0]] || 0) + '</span></button>';
  }).join('') + '</div>';
  if (!list.length) {
    h += emptyState('list', q ? 'subs_no_results' : 'subs_empty_title', 'subs_empty_body',
      '<button class="btn btn--add" data-act="add">' + icon('plus') + ' ' + esc(t('qa_add')) + '</button>');
  } else {
    h += '<div class="list-card">' + list.map(function (s) { return subRow(s, true); }).join('') + '</div>';
  }
  h += '<button class="btn btn--add btn--block mt-16" data-act="add">' + icon('plus') + ' ' + esc(t('qa_add')) + '</button></div>';
  return h;
}

/* ---------- add / edit form ---------- */
var COLORS = ['#0EA5B7', '#159947', '#D92D42', '#7350C9', '#E8890C', '#2E7CD6', '#DB2777', '#0A3552', '#65A30D', '#78716C'];
function blankForm(preset) {
  return Object.assign({ name: '', amount: '', currency: state.settings.currency, freqType: 'monthly',
    customDays: 30, nextDate: C.addDaysISO(today(), 7), category: 'entertainment', customCategory: '',
    type: 'digital', status: 'active', isTrial: false, trialStart: today(), trialEnd: C.addDaysISO(today(), 14),
    paymentLabel: '', website: '', notes: '', reminderDays: [3, 1], color: COLORS[0] }, preset || {});
}
function formFromSub(s) {
  var known = C.CATEGORIES.indexOf(s.category) >= 0;
  return { name: s.name, amount: C.minorToInput(s.amountMinor, s.currency), currency: s.currency,
    freqType: s.freqType, customDays: s.customDays || 30, nextDate: s.nextDate,
    category: known ? s.category : '__custom', customCategory: known ? '' : s.category,
    type: s.type, status: safeStatus(s.status), isTrial: !!s.isTrial,
    trialStart: s.trialStart || today(), trialEnd: s.trialEnd || C.addDaysISO(today(), 14),
    paymentLabel: s.paymentLabel || '', website: s.website || '', notes: s.notes || '',
    reminderDays: (s.reminderDays || []).slice(), color: safeColor(s.color) };
}
function openForm(editId, preset) {
  ui.editingId = editId || null;
  ui.form = editId ? formFromSub(subById(editId)) : blankForm(preset);
  ui.fieldErrors = {}; ui.formErrors = []; ui.dupPending = false;
  ui.formSnapshot = JSON.stringify(ui.form);
  go('form');
}
function fieldError(name) {
  var k = ui.fieldErrors[name];
  return k ? '<div class="error-text" data-field-error="' + esc(name) + '">' + icon('alert', 'ic--sm') +
    esc(t(k)) + '</div>' : '';
}
function field(label, inner, req, name) {
  return '<div class="field"><label class="label">' + esc(label) + (req ? ' <span class="req">*</span>' : '') +
    '</label>' + inner + (name ? fieldError(name) : '') + '</div>';
}
function options(list, val, labelFn) {
  return list.map(function (o) {
    var v = typeof o === 'string' ? o : o.code;
    return '<option value="' + esc(v) + '"' + (v === val ? ' selected' : '') + '>' + esc(labelFn(o)) + '</option>';
  }).join('');
}
/* Date field: Jalali Y/M/D inputs when calendar=jalali (Persian digits via
   fmtN in labels/options), native date input otherwise. A hidden ISO input
   keeps the canonical value and older test harnesses working. */
function dateFieldHTML(id, label, iso, req, errName) {
  var err = ui.fieldErrors[errName] ? ' is-error' : '';
  if (state.settings.calendar !== 'jalali') {
    return field(label, '<input class="input' + err + '" id="' + id + '" type="date" value="' + esc(iso || '') + '">', req, errName);
  }
  var j = iso && C.isValidISO(iso) ? isoToJalaali(iso) : isoToJalaali(today());
  var monthNames = t('monthsJalali').split(',');
  var inner = '<div class="jalali-date" dir="rtl">' +
    '<input class="input jalali-y' + err + '" id="' + id + 'Y" inputmode="numeric" aria-label="' + esc(t('field_year')) +
      '" value="' + esc(fmtN(j.jy)) + '">' +
    '<select class="select jalali-m' + err + '" id="' + id + 'M" aria-label="' + esc(t('field_month')) + '">' +
      monthNames.map(function (mn, i) {
        return '<option value="' + (i + 1) + '"' + (j.jm === i + 1 ? ' selected' : '') + '>' + esc(mn) + '</option>';
      }).join('') + '</select>' +
    '<input class="input jalali-d' + err + '" id="' + id + 'D" inputmode="numeric" aria-label="' + esc(t('field_day')) +
      '" value="' + esc(fmtN(j.jd)) + '">' +
    '<input type="hidden" id="' + id + '" value="' + esc(iso || '') + '"></div>' +
    '<div class="hint">' + esc(t('form_jalali_hint', { date: fmtDate(iso) })) + '</div>';
  return field(label, inner, req, errName);
}
function readDateField(id) {
  var g = function (x) { var e = document.getElementById(x); return e && e.value != null ? String(e.value) : ''; };
  if (state.settings.calendar === 'jalali') {
    var y = g(id + 'Y'), m = g(id + 'M'), d = g(id + 'D');
    if (y.trim() || m.trim() || d.trim()) {
      var conv = function (v) { return parseInt(normalizeSearch(v).replace(/[^0-9]/g, ''), 10); };
      var iso = jalaaliToISO(conv(y), conv(m), conv(d));
      return iso || ''; /* '' = invalid, field error shows */
    }
  }
  return g(id);
}
function formHTML() {
  var f = ui.form || blankForm(); ui.form = f;
  var editing = ui.editingId ? subById(ui.editingId) : null;
  var h = '<div class="page page--form anim-in">';
  if (ui.formErrors.length)
    h += ui.formErrors.map(function (k) { return '<div class="error-text">' + esc(t(k)) + '</div>'; }).join('');
  if (editing && (safeStatus(editing.status) === 'archived' || safeStatus(editing.status) === 'cancelled'))
    h += '<div class="banner banner--info"><span class="banner-ic">' + icon('info') + '</span>' +
      '<span class="banner-main"><span class="banner-title">' + esc(t('form_inactive_banner')) + '</span>' +
      '<span class="banner-sub">' + esc(t('form_inactive_banner_sub')) + '</span></span></div>';
  h += '<div class="avatar-pick">' + avatar({ name: f.name || 'S', color: f.color }, 'avatar--xl') +
    '<div class="color-row">' + COLORS.map(function (c) {
      return '<button class="color-dot' + (f.color === c ? ' is-selected' : '') + '" style="--c:' + c +
        ';background:' + c + '" data-act="form-color" data-c="' + c + '" aria-label="' + esc(t('field_color')) + '"></button>';
    }).join('') + '</div></div>';
  h += field(t('field_name'), '<input class="input' + (ui.fieldErrors.name ? ' is-error' : '') +
    '" id="fName" value="' + esc(f.name) + '" placeholder="' + esc(t('field_name_ph')) + '">', true, 'name');
  h += '<div class="field-row"><div class="field field--grow"><label class="label">' + esc(t('field_amount')) +
    ' <span class="req">*</span></label>' +
    '<input class="input' + (ui.fieldErrors.amount ? ' is-error' : '') + '" id="fAmount" inputmode="decimal" value="' +
    esc(f.amount) + '" placeholder="' + esc(t('field_amount_placeholder')) + '">' + fieldError('amount') +
    '<div class="hint">' + esc(t('form_amount_hint')) + '</div></div>' +
    '<div class="field field--side"><label class="label">' + esc(t('field_currency')) + '</label>' +
    '<select class="select" id="fCurrency">' + options(C.CURRENCIES, f.currency, function (c) { return c.code; }) +
    '</select>' + fieldError('currency') + '</div></div>';
  h += '<div class="field-row"><div class="field field--grow"><label class="label">' + esc(t('field_freq')) +
    ' <span class="req">*</span></label>' +
    '<select class="select" id="fFreq">' + options(C.FREQUENCIES, f.freqType, function (x) { return t('freq_' + x); }) +
    '</select>' + fieldError('freq') + '</div>' +
    '<div class="field field--side" id="customDaysWrap" style="' + (f.freqType === 'custom' ? '' : 'display:none') + '">' +
    '<label class="label">' + esc(t('field_custom_days')) + '</label>' +
    '<input class="input" id="fCustomDays" type="number" min="1" max="3650" value="' + esc(f.customDays) + '">' +
    fieldError('customDays') + '</div></div>';
  h += dateFieldHTML('fNext', t('field_next_date'), f.nextDate, true, 'nextDate');
  if (editing) {
    h += field(t('field_status'), '<select class="select" id="fStatus">' +
      options(STATUSES, f.status, function (x) { return t('status_' + x); }) + '</select>', false, 'status');
  }
  h += '<div class="form-section"><div class="form-section-title">' + esc(t('form_optional')) + '</div>';
  h += '<div class="field-row"><div class="field field--grow"><label class="label">' + esc(t('field_category')) + '</label>' +
    '<select class="select" id="fCategory">' +
    options(C.CATEGORIES.concat(['__custom']), f.category, function (c) { return c === '__custom' ? t('field_custom_category') : catText(c); }) +
    '</select></div><div class="field field--grow"><label class="label">' + esc(t('field_type')) + '</label>' +
    '<select class="select" id="fType">' + options(C.TYPES, f.type, function (x) { return t('type_' + x); }) + '</select></div></div>';
  h += '<div id="customCatWrap" style="' + (f.category === '__custom' ? '' : 'display:none') + '">' +
    field(t('field_custom_category'), '<input class="input" id="fCustomCat" value="' + esc(f.customCategory) + '">', false, 'customCategory') + '</div>';
  h += '<label class="check-row"><span class="grow">' + esc(t('field_trial')) + '</span>' +
    '<span class="switch"><input type="checkbox" id="fTrial"' + (f.isTrial ? ' checked' : '') + '><span class="switch-track"></span></span></label>';
  h += '<div id="trialWrap" style="' + (f.isTrial ? '' : 'display:none') + '"><div class="field-row">' +
    '<div class="field field--grow">' + dateFieldHTML('fTrialStart', t('field_trial_start'), f.trialStart, false, 'trialStart') + '</div>' +
    '<div class="field field--grow">' + dateFieldHTML('fTrialEnd', t('field_trial_end'), f.trialEnd, false, 'trialEnd') + '</div></div>' +
    '<p class="hint">' + esc(t('form_trial_hint')) + '</p></div>';
  h += field(t('field_reminder'), '<div class="chips">' + [0, 1, 3, 7, 14].map(function (d) {
    var on = f.reminderDays.indexOf(d) >= 0;
    return '<button class="chip chip-check' + (on ? ' is-on is-active' : '') + '" data-act="form-reminder" data-d="' + d + '">' +
      esc(d === 0 ? t('rem_same_day') : t('rem_days_before', { n: d })) + '</button>';
  }).join('') + '</div>');
  h += field(t('field_payment'), '<input class="input" id="fPayment" value="' + esc(f.paymentLabel) + '">');
  h += field(t('field_website'), '<input class="input' + (ui.fieldErrors.website ? ' is-error' : '') +
    '" id="fWebsite" inputmode="url" value="' + esc(f.website) + '" placeholder="https://">', false, 'website');
  h += field(t('field_notes'), '<textarea class="textarea" id="fNotes" rows="3">' + esc(f.notes) + '</textarea>');
  h += '</div><p class="hint">' + esc(t('form_required_hint')) + '</p>' +
    '<button class="btn btn--primary btn--block btn--lg" data-act="form-save"' +
    (ui.saving ? ' disabled' : '') + '>' + icon('check') + ' ' + esc(t('common_save')) + '</button></div>';
  return h;
}
function collectForm() {
  var f = ui.form; if (!f) return f;
  var g = function (id) { var e = document.getElementById(id); return e && e.value != null ? String(e.value) : ''; };
  /* Only overwrite when the control exists on screen (stub DOM auto-creates,
     real DOM: form screen only). Guard by screen to avoid wiping on render. */
  if (ui.screen !== 'form') return f;
  f.name = g('fName').trim(); f.amount = g('fAmount'); f.currency = g('fCurrency') || f.currency;
  f.freqType = g('fFreq') || f.freqType;
  var cd = parseInt(g('fCustomDays'), 10); if (!isNaN(cd)) f.customDays = cd;
  f.nextDate = readDateField('fNext');
  f.category = g('fCategory') || f.category; f.customCategory = g('fCustomCat').trim();
  f.type = g('fType') || f.type;
  var stEl = document.getElementById('fStatus');
  if (stEl && stEl.value) f.status = stEl.value;
  var tr = document.getElementById('fTrial'); f.isTrial = !!(tr && tr.checked);
  f.trialStart = readDateField('fTrialStart'); f.trialEnd = readDateField('fTrialEnd');
  f.paymentLabel = g('fPayment').trim(); f.website = g('fWebsite').trim(); f.notes = g('fNotes').trim();
  return f;
}
function normalizeWebsite(u) {
  u = String(u || '').trim();
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = 'https://' + u;
  return safeUrl(u);
}
function saveForm() {
  if (ui.saving) return;
  var f = collectForm();
  var errors = {};
  var parsed = parseAmount(f.amount, f.currency);
  if (!f.name) errors.name = 'err_name_required';
  if (!parsed.ok) errors.amount = parsed.error || 'err_amount_positive';
  if (!C.currencyByCode(f.currency)) errors.currency = 'err_currency_invalid';
  if (C.FREQUENCIES.indexOf(f.freqType) < 0) errors.freq = 'err_freq_invalid';
  if (f.freqType === 'custom' && !(f.customDays >= 1 && f.customDays <= 3650)) errors.customDays = 'err_custom_days';
  if (!C.isValidISO(f.nextDate)) errors.nextDate = 'err_next_date_invalid';
  if (f.category === '__custom' && !f.customCategory) errors.customCategory = 'err_custom_category';
  var website = '';
  if (f.website) { website = normalizeWebsite(f.website); if (!website) errors.website = 'err_website_invalid'; }
  if (f.isTrial) {
    if (!C.isValidISO(f.trialStart)) errors.trialStart = 'err_trial_dates';
    if (!C.isValidISO(f.trialEnd)) errors.trialEnd = 'err_trial_dates';
    else if (C.isValidISO(f.trialStart) && f.trialEnd < f.trialStart) errors.trialEnd = 'err_trial_dates';
  }
  ui.fieldErrors = errors; ui.formErrors = [];
  if (Object.keys(errors).length) {
    render();
    var firstId = { name: 'fName', amount: 'fAmount', currency: 'fCurrency', freq: 'fFreq',
      customDays: 'fCustomDays', nextDate: state.settings.calendar === 'jalali' ? 'fNextY' : 'fNext',
      customCategory: 'fCustomCat', website: 'fWebsite',
      trialStart: 'fTrialStart', trialEnd: 'fTrialEnd' }[Object.keys(errors)[0]];
    var el = firstId && document.getElementById(firstId);
    if (el && el.focus) { try { el.focus(); } catch (e) {} }
    toast(t(errors[Object.keys(errors)[0]]), true);
    return;
  }
  var category = f.category === '__custom' ? f.customCategory : f.category;
  var existing = ui.editingId ? subById(ui.editingId) : null;
  var sub = { id: ui.editingId || C.uid(), name: f.name,
    amountMinor: parsed.minor, currency: f.currency,
    freqType: f.freqType, customDays: f.customDays, nextDate: f.nextDate, category: category,
    type: f.type, status: existing ? safeStatus(f.status) : 'active',
    isTrial: f.isTrial, trialStart: f.isTrial ? f.trialStart : '', trialEnd: f.isTrial ? f.trialEnd : '',
    paymentLabel: f.paymentLabel, website: website, notes: f.notes,
    reminderDays: f.reminderDays.slice(), color: safeColor(f.color),
    anchorDay: C.parseISO(f.nextDate).d,
    createdAt: existing ? existing.createdAt : new Date().toISOString() };
  if (existing && existing.sample) sub.sample = true;
  if (C.validateSub) {
    var coreErrs = C.validateSub(sub) || [];
    if (coreErrs.length) { ui.formErrors = coreErrs; render(); toast(t(coreErrs[0]), true); return; }
  }
  /* Gentle duplicate warning, never a hard block. */
  if (!ui.dupPending) {
    var dup = state.subs.some(function (x) {
      return String(x.id) !== String(sub.id) && safeStatus(x.status) === 'active' &&
        normalizeSearch(x.name) === normalizeSearch(sub.name) &&
        x.amountMinor === sub.amountMinor && x.currency === sub.currency;
    });
    if (dup) {
      ui.pendingSub = sub;
      confirmDialog(t('confirm_dup_title'), t('confirm_dup_body', { name: sub.name }),
        'dup-confirm', false, t('common_save_anyway'));
      return;
    }
  }
  ui.dupPending = false;
  finishSaveForm(sub, f);
}
function finishSaveForm(sub, f) {
  ui.saving = true;
  if (f.category === '__custom' && f.customCategory && state.customCategories.indexOf(f.customCategory) < 0)
    state.customCategories.push(f.customCategory);
  if (ui.editingId) {
    for (var i = 0; i < state.subs.length; i++)
      if (String(state.subs[i].id) === String(ui.editingId)) state.subs[i] = sub;
    toast(t('toast_updated'));
  } else { state.subs.push(sub); toast(t('toast_added')); }
  commit();
  ui.saving = false;
  ui.subId = sub.id;
  ui.formSnapshot = JSON.stringify(ui.form);
  ui.stack = ui.stack.filter(function (s) { return s !== 'form'; });
  go('detail', { replace: true });
  requestNotifPermissionIfNeeded();
}

/* ---------- detail / payments / trial conversion ---------- */
function detailHTML() {
  var s = subById(ui.subId);
  if (!s) return '<div class="page">' + emptyState('list', 'subs_no_results', 'subs_empty_body',
    '<button class="btn btn--add" data-act="tab" data-screen="subs">' + esc(t('nav_subs')) + '</button>') + '</div>';
  var st = safeStatus(s.status), td = today();
  var pays = state.payments.filter(function (p) { return String(p.subId) === String(s.id); })
    .sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  var h = '<div class="page anim-in">';
  if (s.isTrial && st === 'active' && s.trialEnd && s.trialEnd < td) {
    /* Trial ended: first charge is nextDate (kept if after trial end,
       otherwise the trial-end date itself). User decides keep or cancel. */
    var firstDue = s.nextDate > s.trialEnd ? s.nextDate : s.trialEnd;
    h += '<div class="banner banner--warn"><span class="banner-ic">' + icon('star') + '</span>' +
      '<span class="banner-main"><span class="banner-title">' + esc(t('trial_ended_title')) + '</span>' +
      '<span class="banner-sub">' + esc(t('trial_ended_body', { date: fmtDate(firstDue) })) + '</span>' +
      '<span class="banner-actions">' +
      '<button class="btn btn--primary btn--sm" data-act="trial-keep">' + esc(t('trial_keep')) + '</button>' +
      '<button class="btn btn--ghost btn--sm" data-act="trial-cancel">' + esc(t('action_cancel_sub')) + '</button>' +
      '</span></span></div>';
  }
  h += '<div class="detail-hero">' + avatar(s, 'avatar--xl detail-avatar') +
    '<div class="detail-name" title="' + esc(s.name) + '">' + esc(s.name) + '</div>' +
    '<div class="detail-amount" title="' + esc(money(s.amountMinor, s.currency)) + '">' + esc(money(s.amountMinor, s.currency)) + '</div>' +
    '<div class="muted">' + esc(t('detail_every', { freq: freqText(s) })) + '</div>' +
    '<div class="mt-8">' + badge(s) + (st === 'active'
      ? ' <span class="due-pill due-pill--' + (C.dueState ? C.dueState(s, td) : 'later') + '">' + esc(dueText(s)) + '</span>' : '') + '</div>' +
    '<div class="detail-meta">' +
    '<div class="detail-meta-item"><span class="dm-label">' + esc(t('detail_next_charge')) + '</span><span class="dm-value">' + esc(fmtDate(s.nextDate)) + '</span></div>' +
    '<div class="detail-meta-item"><span class="dm-label">' + esc(t('detail_monthly_equiv')) + '</span><span class="dm-value">' + esc(money(C.monthlyMinor(s), s.currency)) + '</span></div>' +
    '<div class="detail-meta-item"><span class="dm-label">' + esc(t('detail_annual_equiv')) + '</span><span class="dm-value">' + esc(money(C.annualMinor(s), s.currency)) + '</span></div>' +
    '</div></div>';
  h += '<div class="action-grid">' +
    actionBtn('detail-edit', 'edit', 'common_edit') +
    (st === 'active' ? actionBtn('detail-pause', 'pause', 'action_pause') : '') +
    (st !== 'active' ? actionBtn('detail-resume', 'play', st === 'archived' ? 'action_restore' : 'action_resume') : '') +
    (st === 'active' ? actionBtn('detail-mark-paid', 'check', 'detail_mark_paid') : '') +
    actionBtn('detail-add-payment', 'wallet', 'detail_add_payment') +
    (st !== 'cancelled' && st !== 'archived' ? actionBtn('detail-cancel', 'x', 'action_cancel_sub') : '') +
    (st !== 'archived' ? actionBtn('detail-archive', 'archive', 'action_archive') : '') +
    '<button class="action-btn is-danger" data-act="detail-delete">' + icon('trash') + '<span>' + esc(t('action_delete')) + '</span></button></div>';
  var url = safeUrl(s.website);
  h += '<div class="card card--pad mt-16">' +
    kv(t('detail_category'), esc(catText(s.category))) + kv(t('detail_type'), esc(t('type_' + s.type))) +
    kv(t('detail_status'), esc(t('status_' + st))) +
    (s.isTrial ? kv(t('detail_started'), esc(fmtDate(s.trialStart) + ' → ' + fmtDate(s.trialEnd))) : '') +
    kv(t('detail_reminders'), esc((s.reminderDays && s.reminderDays.length)
      ? s.reminderDays.map(function (d) { return d === 0 ? t('rem_same_day') : t('rem_days_before', { n: d }); }).join(' · ')
      : t('rem_none'))) +
    (s.paymentLabel ? kv(t('detail_payment_method'), esc(s.paymentLabel)) : '') +
    (url ? kv(t('detail_website'),
      '<a class="website-link" href="' + esc(url) + '" data-act="open-website" data-url="' + esc(url) + '">' + esc(url) + '</a>')
      : (s.website ? kv(t('detail_website'), esc(s.website)) : '')) +
    (s.notes ? kv(t('detail_notes'), esc(s.notes)) : '') + '</div>';
  h += '<div class="section-head"><span class="section-title">' + esc(t('detail_history')) + '</span></div>';
  h += pays.length ? '<div class="card card--pad"><div class="timeline">' + pays.map(function (p) {
      var pStatus = ['paid', 'planned', 'failed', 'skipped', 'refunded'].indexOf(p.status) >= 0 ? p.status : 'paid';
      return '<div class="tl-item"><span class="tl-dot tl-dot--' + pStatus + '"></span>' +
        '<div class="history-row grow"><span class="grow">' + esc(fmtDate(p.date)) + ' · ' + esc(t('pay_' + pStatus)) +
        (p.dueDate && p.dueDate !== p.date
          ? '<br><span class="muted small">' + esc(t('pay_due_date', { date: fmtDate(p.dueDate) })) + '</span>' : '') +
        (p.notes ? '<br><span class="muted small">' + esc(p.notes) + '</span>' : '') + '</span>' +
        '<strong>' + esc(money(p.amountMinor, p.currency)) + '</strong>' +
        '<button class="icon-btn icon-btn--sm" data-act="payment-edit" data-id="' + esc(p.id) +
          '" aria-label="' + esc(t('common_edit')) + '">' + icon('edit', 'ic--sm') + '</button>' +
        '<button class="icon-btn icon-btn--sm" data-act="payment-delete" data-id="' + esc(p.id) +
          '" aria-label="' + esc(t('action_delete')) + '">' + icon('trash', 'ic--sm') + '</button>' +
        '</div></div>';
    }).join('') + '</div></div>'
    : '<div class="card card--pad">' + emptyState('wallet', 'detail_no_history', 'detail_no_history_hint', '') + '</div>';
  return h + '</div>';
}
function actionBtn(act, ic, key) {
  return '<button class="action-btn" data-act="' + act + '">' + icon(ic) + '<span>' + esc(t(key)) + '</span></button>';
}
function kv(k, v) {
  return '<div class="kv-row"><span class="kv-label">' + esc(k) + '</span><span class="kv-value">' + v + '</span></div>';
}
function setStatus(s, status, toastKey) {
  s.status = status; commit(); render(); toast(t(toastKey));
}
function recordPayments(s, count) {
  var snapshot = { sub: clone(s), payments: clone(state.payments) };
  var plan = planPayment(s, today(), count);
  plan.dueDates.forEach(function (due) {
    state.payments.push({ id: C.uid(), subId: s.id, amountMinor: s.amountMinor,
      currency: s.currency, date: today(), dueDate: due, status: 'paid', notes: '' });
  });
  s.nextDate = plan.nextDate;
  if (s.isTrial && s.trialEnd && s.trialEnd <= today()) s.isTrial = false;
  commit(); closeModal(); render();
  undoToast(t('toast_marked_paid'), function () {
    var cur = subById(snapshot.sub.id);
    if (cur) { for (var k in snapshot.sub) cur[k] = snapshot.sub[k]; }
    state.payments = snapshot.payments;
    commit(); render(); toast(t('toast_undone'));
  });
}
function markPaid(s) {
  var plan = planPayment(s, today());
  if (plan.overduePeriods > 1) {
    ui.payCount = plan.overduePeriods;
    payPeriodsModal(s, plan);
    return;
  }
  recordPayments(s, 1);
}
function payPeriodsModal(s, plan) {
  plan = plan || planPayment(s, today());
  var n = Math.min(Math.max(1, ui.payCount || plan.overduePeriods), plan.overduePeriods);
  ui.payCount = n;
  var chosen = planPayment(s, today(), n);
  var list = chosen.dueDates.slice(0, 12).map(function (d) {
    return '<div class="kv-row"><span class="kv-label">' + esc(fmtDate(d)) + '</span>' +
      '<span class="kv-value">' + esc(money(s.amountMinor, s.currency)) + '</span></div>';
  }).join('') + (chosen.dueDates.length > 12
    ? '<div class="hint">' + esc(t('pay_more_periods', { n: chosen.dueDates.length - 12 })) + '</div>' : '');
  openModal('<div class="backdrop" data-act="backdrop"><div class="sheet" role="dialog" aria-label="' +
    esc(t('pay_periods_title')) + '"><div class="sheet-handle"></div>' +
    '<div class="sheet-head"><span class="sheet-title">' + esc(t('pay_periods_title')) + ' · ' + esc(s.name) + '</span>' +
    '<button class="icon-btn" data-act="modal-close" aria-label="' + esc(t('common_close')) + '">' + icon('x') + '</button></div>' +
    '<div class="sheet-body"><p class="muted">' +
    esc(t('pay_periods_body', { n: plan.overduePeriods })) + '</p>' + list +
    '<div class="stepper" role="group" aria-label="' + esc(t('pay_periods_count')) + '">' +
    '<button class="stepper-btn" data-act="pay-dec" aria-label="-">−</button>' +
    '<span class="stepper-value">' + fmtN(n) + ' / ' + fmtN(plan.overduePeriods) + '</span>' +
    '<button class="stepper-btn" data-act="pay-inc" aria-label="+">+</button></div>' +
    '<div class="kv-row"><span class="kv-label">' + esc(t('pay_total')) + '</span>' +
    '<span class="kv-value">' + esc(money(s.amountMinor * n, s.currency)) + '</span></div>' +
    '<div class="kv-row"><span class="kv-label">' + esc(t('detail_next_charge')) + '</span>' +
    '<span class="kv-value">' + esc(fmtDate(chosen.nextDate)) + '</span></div></div>' +
    '<div class="sheet-actions"><button class="btn btn--ghost" data-act="pay-one">' + esc(t('pay_one_period')) + '</button>' +
    '<button class="btn btn--primary grow" data-act="pay-confirm">' +
    esc(t('pay_confirm_n', { n: n })) + '</button></div></div></div>');
}
function detailMenu(s) {
  var st = safeStatus(s.status);
  function item(act, ic, key, danger) {
    return '<button class="menu-item' + (danger ? ' is-danger' : '') + '" data-act="' + act + '">' +
      '<span class="menu-ic">' + icon(ic) + '</span><span>' + esc(t(key)) + '</span></button>';
  }
  openModal('<div class="backdrop" data-act="backdrop"><div class="sheet" role="dialog" aria-label="' +
    esc(t('detail_actions')) + '"><div class="sheet-handle"></div>' +
    '<div class="sheet-head"><span class="sheet-title">' + esc(s.name) + '</span>' +
    '<button class="icon-btn" data-act="modal-close" aria-label="' + esc(t('common_close')) + '">' + icon('x') + '</button></div>' +
    '<div class="sheet-body">' +
    item('detail-edit', 'edit', 'common_edit') +
    (st === 'active' ? item('detail-mark-paid', 'check', 'detail_mark_paid') : '') +
    (st === 'active' ? item('detail-pause', 'pause', 'action_pause') : '') +
    (st !== 'active' ? item('detail-resume', 'play', st === 'archived' ? 'action_restore' : 'action_resume') : '') +
    (st !== 'archived' ? item('detail-archive', 'archive', 'action_archive') : '') +
    item('detail-delete', 'trash', 'action_delete', true) +
    '</div></div></div>');
}
function paymentModal(s, existing) {
  ui.editingPaymentId = existing ? existing.id : null;
  var amt = existing ? C.minorToInput(existing.amountMinor, existing.currency)
                     : C.minorToInput(s.amountMinor, s.currency);
  var date = existing ? existing.date : today();
  openModal('<div class="backdrop" data-act="backdrop"><div class="sheet" role="dialog"><div class="sheet-handle"></div>' +
    '<div class="sheet-head"><span class="sheet-title">' + esc(t('payform_title')) + ' · ' + esc(s.name) + '</span>' +
    '<button class="icon-btn" data-act="modal-close" aria-label="' + esc(t('common_close')) + '">' + icon('x') + '</button></div>' +
    '<div class="sheet-body">' +
    field(t('field_pay_amount'), '<input class="input" id="pAmount" inputmode="decimal" value="' + esc(amt) + '">') +
    dateFieldHTML('pDate', t('field_pay_date'), date, false, 'payDate') +
    field(t('field_pay_status'), '<select class="select" id="pStatus">' +
      options(C.PAYMENT_STATUSES, existing ? existing.status : 'paid', function (x) { return t('pay_' + x); }) + '</select>') +
    field(t('field_notes'), '<input class="input" id="pNotes" value="' + esc(existing ? existing.notes || '' : '') + '">') +
    '</div><div class="sheet-actions"><button class="btn btn--primary btn--block btn--lg" data-act="payment-save">' +
    esc(t('common_save')) + '</button></div></div></div>');
}

/* ---------- calendar (true Jalali grid, Saturday-first) ---------- */
function buildEventIndex(startISO, endISO) {
  var map = {}, td = today();
  function push(iso, ev) { (map[iso] = map[iso] || []).push(ev); }
  activeSubs().forEach(function (s) {
    occurrences(s, startISO, endISO, 500).dates.forEach(function (d) {
      push(d, { sub: s, kind: d < td ? 'overdue' : 'pay', date: d });
    });
    if (s.isTrial && s.trialEnd && s.trialEnd >= startISO && s.trialEnd <= endISO)
      push(s.trialEnd, { sub: s, kind: 'trial', date: s.trialEnd });
    if (s.nextDate < td && td >= startISO && td <= endISO)
      push(td, { sub: s, kind: 'overdue', date: s.nextDate });
  });
  return map;
}
function eventRow(ev) {
  var s = ev.sub;
  var label = ev.kind === 'trial' ? t('cal_trial_end')
    : ev.kind === 'overdue' ? t('cal_overdue_since', { date: fmtDate(ev.date) }) : freqText(s);
  return '<button class="sub-row" data-act="open-sub" data-id="' + esc(s.id) + '">' + avatar(s, 'avatar--sm') +
    '<span class="row-main"><span class="row-title" title="' + esc(s.name) + '">' + esc(s.name) + '</span>' +
    '<span class="row-sub">' + esc(label) + '</span></span>' +
    '<span class="row-end"><span class="row-amount">' + esc(money(s.amountMinor, s.currency)) + '</span></span></button>';
}
function weekdayHeaders() {
  var names = t('weekdaysShort').split(','); /* Sunday-first in i18n */
  if (state.settings.calendar === 'jalali')
    return [6, 0, 1, 2, 3, 4, 5].map(function (i) { return names[i]; }); /* Sat..Fri */
  return names;
}
function calendarHTML() {
  var jalali = state.settings.calendar === 'jalali';
  var h = '<div class="page anim-in"><div class="section-head"><span class="section-title">' + esc(t('nav_calendar')) + '</span></div>';
  h += '<div class="segmented">' + [['month', 'cal_month'], ['week', 'cal_week'], ['agenda', 'cal_agenda']].map(function (m) {
    return '<button class="seg-btn' + (ui.calMode === m[0] ? ' is-active' : '') + '" data-act="cal-mode" data-m="' + m[0] + '">' + esc(t(m[1])) + '</button>';
  }).join('') + '</div>';
  if (ui.calMode === 'agenda') {
    var start = today(), end = C.addDaysISO(start, 60);
    var idx = buildEventIndex(start, end);
    var days = Object.keys(idx).sort();
    h += days.length ? days.map(function (d) {
      return '<div class="agenda-head section-head"><span class="section-title">' + esc(fmtDate(d)) + '</span>' +
        '<span class="muted small">' + esc(dueText({ nextDate: d })) + '</span></div>' +
        '<div class="list-card">' + idx[d].map(eventRow).join('') + '</div>';
    }).join('') : emptyState('calendar', 'cal_no_events', 'cal_no_events_hint', '');
    return h + '</div>';
  }
  var cells, title;
  if (ui.calMode === 'week') {
    var p0 = C.parseISO(ui.calCursor);
    var dow = new Date(Date.UTC(p0.y, p0.m - 1, p0.d, 12)).getUTCDay();
    var offset = jalali ? (dow + 1) % 7 : dow;
    var wStart = C.addDaysISO(ui.calCursor, -offset);
    cells = [];
    for (var wi = 0; wi < 7; wi++) {
      var wiso = C.addDaysISO(wStart, wi);
      var wday = jalali ? isoToJalaali(wiso).jd : C.parseISO(wiso).d;
      cells.push({ iso: wiso, day: wday, inMonth: true });
    }
    title = fmtDate(wStart, false) + ' – ' + fmtDate(C.addDaysISO(wStart, 6));
  } else if (jalali) {
    var j = isoToJalaali(ui.calCursor);
    title = months()[j.jm - 1] + ' ' + fmtN(j.jy);
    cells = jalaliMonthGrid(j.jy, j.jm).cells.map(function (c) {
      return { iso: c.iso, day: c.jd, inMonth: c.inMonth };
    });
  } else {
    var cur = C.parseISO(ui.calCursor);
    title = months()[cur.m - 1] + ' ' + fmtN(cur.y);
    var first = C.toISO(cur.y, cur.m, 1);
    var dow1 = new Date(Date.UTC(cur.y, cur.m - 1, 1, 12)).getUTCDay();
    var gStart = C.addDaysISO(first, -dow1);
    cells = [];
    for (var gi = 0; gi < 42; gi++) {
      var giso = C.addDaysISO(gStart, gi), gp = C.parseISO(giso);
      cells.push({ iso: giso, day: gp.d, inMonth: gp.m === cur.m && gp.y === cur.y });
    }
  }
  var rangeStart = cells[0].iso, rangeEnd = cells[cells.length - 1].iso;
  var index = buildEventIndex(rangeStart, rangeEnd);
  h += '<div class="cal-head"><button class="cal-nav-btn" data-act="cal-prev" aria-label="' + esc(t('cal_prev_month')) + '">' + icon('back', 'dir-flip') + '</button>' +
    '<span class="cal-title">' + esc(title) + '</span>' +
    '<button class="cal-nav-btn" data-act="cal-next" aria-label="' + esc(t('cal_next_month')) + '">' + icon('chevron', 'dir-flip') + '</button></div>';
  h += '<div class="cal-grid">' + weekdayHeaders().map(function (w) {
    return '<div class="cal-dow">' + esc(w) + '</div>'; }).join('');
  cells.forEach(function (cell) {
    var evs = index[cell.iso] || [];
    var hasOverdue = evs.some(function (e) { return e.kind === 'overdue'; });
    var hasTrial = evs.some(function (e) { return e.kind === 'trial'; });
    var hasPay = evs.some(function (e) { return e.kind === 'pay'; });
    var cls = 'cal-day';
    if (!cell.inMonth) cls += ' is-out';
    if (cell.iso === today()) cls += ' is-today';
    if (cell.iso === ui.calSelected) cls += ' is-selected';
    if (hasOverdue) cls += ' is-overdue';
    else if (hasPay && C.daysBetween(today(), cell.iso) <= 3 && cell.iso >= today()) cls += ' is-soon';
    else if (hasPay) cls += ' is-due';
    var aria = fmtDate(cell.iso) + (evs.length ? ' · ' + t('cal_events_count', { n: evs.length }) : '');
    h += '<button class="' + cls + '" data-act="cal-day" data-d="' + esc(cell.iso) +
      '" aria-label="' + esc(aria) + '"><span class="cal-num">' + fmtN(cell.day) + '</span>' +
      '<span class="cal-markers">' +
      (hasPay ? '<span class="cal-dot" aria-hidden="true"></span>' : '') +
      (hasOverdue ? '<span class="cal-mark cal-mark--overdue" aria-hidden="true">!</span>' : '') +
      (hasTrial ? '<span class="cal-mark cal-mark--trial" aria-hidden="true">★</span>' : '') +
      '</span></button>';
  });
  h += '</div><div class="cal-legend">' +
    '<span><span class="cal-dot"></span> ' + esc(t('cal_legend_due')) + '</span>' +
    '<span><span class="cal-mark cal-mark--overdue">!</span> ' + esc(t('dash_overdue')) + '</span>' +
    '<span><span class="cal-mark cal-mark--trial">★</span> ' + esc(t('cal_trial_end')) + '</span></div>';
  var sel = index[ui.calSelected] || buildEventIndex(ui.calSelected, ui.calSelected)[ui.calSelected] || [];
  h += '<div class="section-head"><span class="section-title">' + esc(t('cal_events_on', { date: fmtDate(ui.calSelected) })) + '</span></div>';
  h += sel.length ? '<div class="list-card">' + sel.map(eventRow).join('') + '</div>'
    : '<div class="card card--pad">' + emptyState('calendar', 'cal_no_events', 'cal_no_events_hint', '') + '</div>';
  return h + '</div>';
}

/* ---------- analytics (per currency, never mixed) ---------- */
function analyticsHTML() {
  var h = '<div class="page anim-in"><div class="section-head"><span class="section-title">' + esc(t('nav_analytics')) + '</span></div>';
  if (!activeSubs().length) {
    return h + emptyState('chart', 'an_no_data', 'an_top_empty',
      '<button class="btn btn--add" data-act="add">' + icon('plus') + ' ' + esc(t('qa_add')) + '</button>') + '</div>';
  }
  var summary = analyticsSummary();
  var currencies = summary.currencies && summary.currencies.length
    ? summary.currencies : Object.keys(summary.byCurrency);
  var pc = (ui.anCurrency && summary.byCurrency[ui.anCurrency]) ? ui.anCurrency
    : (summary.byCurrency[state.settings.currency] ? state.settings.currency : currencies[0]);
  ui.anCurrency = pc;
  var b = summary.byCurrency[pc];
  if (currencies.length > 1) {
    h += '<div class="chips" role="tablist" aria-label="' + esc(t('field_currency')) + '">' +
      currencies.map(function (c) {
        return '<button class="chip' + (c === pc ? ' is-active' : '') + '" data-act="an-currency" data-c="' +
          esc(c) + '">' + esc(c) + '</button>';
      }).join('') + '</div>';
  }
  h += '<div class="stat-grid">' +
    statCard('wallet', 't-teal', money(b.monthlyMinor, pc), t('an_monthly') + ' · ' + pc) +
    statCard('chart', 't-blue', money(b.annualMinor, pc), t('an_annual') + ' · ' + pc) + '</div>';
  h += '<p class="hint">' + esc(t('an_currency_note')) + '</p>';
  h += '<div class="card card--pad mt-12"><div class="form-section-title">' + esc(t('an_forecast')) + ' · ' + esc(pc) + '</div>' +
    kv(t('an_next_30'), esc(money(b.forecast30Minor, pc))) +
    kv(t('an_next_90'), esc(money(b.forecast90Minor, pc))) +
    kv(t('an_next_365'), esc(money(b.forecast365Minor, pc))) +
    (b.overdueMinor > 0
      ? '<div class="kv-row kv-row--danger"><span class="kv-label">' + icon('alert', 'ic--sm') + ' ' +
        esc(t('an_overdue_total', { n: b.overdueCount })) + '</span><span class="kv-value">' +
        esc(money(b.overdueMinor, pc)) + '</span></div>'
      : kv(t('an_overdue_total', { n: 0 }), esc(money(0, pc)))) +
    '<p class="hint">' + esc(t('an_forecast_note')) + '</p></div>';
  /* donut by category for selected currency */
  var catKeys = Object.keys(b.categoryMonthly || {}).filter(function (c) { return b.categoryMonthly[c] > 0; })
    .sort(function (x, y) { return b.categoryMonthly[y] - b.categoryMonthly[x]; });
  var catTotal = catKeys.reduce(function (sum, c) { return sum + b.categoryMonthly[c]; }, 0);
  var palette = ['#0EA5B7', '#F59E0B', '#2E7CD6', '#159947', '#7350C9', '#D92D42', '#65A30D', '#DB2777', '#78716C', '#0A3552'];
  if (catTotal > 0) {
    var acc = 0, segs = catKeys.map(function (c, i) {
      var pct = b.categoryMonthly[c] / catTotal * 100, from = acc; acc += pct;
      return palette[i % palette.length] + ' ' + from.toFixed(1) + '% ' + acc.toFixed(1) + '%';
    }).join(',');
    h += '<div class="section-head"><span class="section-title">' + esc(t('an_by_category')) + ' · ' + esc(pc) + '</span></div>' +
      '<div class="card card--pad"><div class="donut-wrap">' +
      '<div class="donut" style="background:' + palette[0] + ';background:conic-gradient(' + segs + ')">' +
      '<div class="donut-hole"><span class="donut-value">' + esc(money(catTotal, pc)) + '</span>' +
      '<span class="donut-label">' + esc(t('dash_per_month')) + '</span></div></div>' +
      '<div class="legend">' + catKeys.map(function (c, i) {
        return '<div class="legend-item"><span class="legend-dot" style="background:' + palette[i % palette.length] + '"></span>' +
          '<span class="legend-name" title="' + esc(catText(c)) + '">' + esc(catText(c)) + '</span>' +
          '<span class="legend-val">' + fmtN(Math.round(b.categoryMonthly[c] / catTotal * 100)) + '% · ' +
          esc(money(b.categoryMonthly[c], pc)) + '</span></div>';
      }).join('') + '</div></div></div>';
  }
  /* 6-month bars; first bar = rest of current month, labelled as such */
  var jalali = state.settings.calendar === 'jalali', monthsData = [], maxV = 1, truncated = false;
  for (var mi = 0; mi < 6; mi++) {
    var start, end, label;
    if (jalali) {
      var j0 = isoToJalaali(today()), jm2 = addJalaliMonths(j0.jy, j0.jm, mi);
      start = jalaaliToISO(jm2.jy, jm2.jm, 1);
      end = jalaaliToISO(jm2.jy, jm2.jm, daysInJalaaliMonth(jm2.jy, jm2.jm));
      label = t('monthsJalali').split(',')[jm2.jm - 1];
    } else {
      var cur = C.parseISO(today());
      var total = cur.y * 12 + (cur.m - 1) + mi, y = Math.floor(total / 12), m = total - y * 12 + 1;
      start = C.toISO(y, m, 1); end = C.toISO(y, m, daysInGregMonth(y, m));
      label = t('monthsGreg').split(',')[m - 1];
    }
    var from = start < today() ? today() : start, sum2 = 0;
    activeSubs().filter(function (s) { return s.currency === pc; }).forEach(function (s) {
      var occ = occurrences(s, from, end, 1000);
      if (occ.truncated) truncated = true;
      sum2 += occ.dates.length * s.amountMinor;
    });
    monthsData.push({ label: mi === 0 ? t('an_this_month_from_today') : label,
      short: label, value: sum2, current: mi === 0 });
    if (sum2 > maxV) maxV = sum2;
  }
  h += '<div class="section-head"><span class="section-title">' + esc(t('an_trend')) + ' · ' + esc(pc) + '</span></div>' +
    '<div class="card card--pad"><div class="bars">' + monthsData.map(function (d) {
      return '<div class="bar-col' + (d.current ? ' is-current' : '') + '">' +
        '<span class="tiny muted bar-value" title="' + esc(money(d.value, pc)) + '">' + esc(money(d.value, pc)) + '</span>' +
        '<div class="bar-track"><div class="bar-fill" style="height:' + Math.max(3, Math.round(d.value / maxV * 100)) + '%"></div></div>' +
        '<span class="bar-label" title="' + esc(d.label) + '">' + esc(d.current ? d.label : d.short) + '</span></div>';
    }).join('') + '</div>' +
    (truncated ? '<p class="hint">' + esc(t('an_truncated_note')) + '</p>' : '') + '</div>';
  var top = (b.mostExpensive || []).map(function (x) { return subById(x.id); })
    .filter(function (x) { return x && x.currency === pc; });
  h += '<div class="section-head"><span class="section-title">' +
    esc(t('an_top_subs_currency', { currency: pc })) + '</span></div>';
  h += top.length ? '<div class="list-card">' + top.map(function (s) { return subRow(s, false); }).join('') + '</div>'
    : '<div class="card card--pad muted">' + esc(t('an_top_empty')) + '</div>';
  h += '<div class="section-head"><span class="section-title">' + esc(t('an_paid_history')) + ' · ' + esc(pc) + '</span></div>';
  h += b.paidTotalMinor > 0
    ? '<div class="card card--pad">' + kv(pc, esc(money(b.paidTotalMinor, pc))) + '</div>'
    : '<div class="card card--pad muted">' + esc(t('an_no_history')) + '</div>';
  var ins = C.insights ? C.insights(state, today()) : [];
  if (ins.length) h += '<div class="section-head"><span class="section-title">' + esc(t('dash_insights')) + '</span></div>' + ins.map(insightHTML).join('');
  return h + '</div>';
}

/* ---------- settings / language / backup / privacy / about ---------- */
function setRow(act, ic, tint, title, sub, value) {
  return '<button class="set-row" data-act="' + act + '"><span class="set-ic ' + esc(tint) + '">' + icon(ic) + '</span>' +
    '<span class="set-main"><span class="set-title">' + esc(title) + '</span>' +
    (sub ? '<span class="set-sub">' + esc(sub) + '</span>' : '') + '</span>' +
    (value ? '<span class="set-value">' + esc(value) + '</span>' : '') +
    '<span class="set-chev">' + icon('chevron', 'dir-flip ic--sm') + '</span></button>';
}
function notifStatus() {
  var raw = bridgeCall('getNotificationStatus');
  if (typeof raw === 'string') { try { return JSON.parse(raw); } catch (e) { return null; } }
  if (raw && typeof raw === 'object') return raw;
  var perm = bridgeCall('hasNotificationPermission');
  if (typeof perm === 'boolean')
    return { permission: perm ? 'granted' : 'denied', exactAlarm: null,
      scheduledCount: ui.scheduledCount, nextTriggerMillis: null, notificationsEnabled: perm };
  return null;
}
function notifSectionHTML() {
  var st = state.settings, ns = notifStatus();
  var h = '<div class="set-section-label">' + esc(t('set_sec_alerts')) + '</div><div class="set-group">' +
    '<div class="set-row is-static"><span class="set-ic t-red">' + icon('bell') + '</span>' +
    '<span class="set-main"><span class="set-title">' + esc(t('set_notifications')) + '</span>' +
    '<span class="set-sub">' + esc(t('set_notif_enabled')) + '</span></span>' +
    '<span class="switch"><input type="checkbox" id="setNotif"' + (st.notifEnabled ? ' checked' : '') +
    ' aria-label="' + esc(t('set_notifications')) + '"><span class="switch-track"></span></span></div>' +
    '<div class="set-row is-static"><span class="set-ic t-teal">' + icon('clock') + '</span>' +
    '<span class="set-main"><span class="set-title">' + esc(t('set_notif_time')) + '</span></span>' +
    '<input class="input" id="setNotifTime" type="time" style="width:auto" value="' + esc(st.notifTime) + '"></div>';
  if (!bridge()) {
    h += '<div class="set-row is-static"><span class="set-main"><span class="set-sub">' +
      esc(t('notif_status_unavailable')) + '</span></span></div>';
  } else if (ns) {
    var granted = ns.permission === 'granted' || ns.notificationsEnabled === true;
    h += '<div class="set-row is-static"><span class="set-main">' +
      '<span class="set-title">' + esc(t('notif_permission')) + '</span>' +
      '<span class="set-sub">' + esc(granted ? t('notif_permission_granted') : t('notif_permission_denied')) + '</span></span>' +
      '<span class="badge ' + (granted ? 'badge--active' : 'badge--danger') + '">' +
      esc(granted ? t('notif_on') : t('notif_off')) + '</span></div>';
    if (!granted) {
      h += '<div class="set-row is-static"><span class="set-main"><span class="set-sub">' +
        esc(t('notif_denied_hint')) + '</span></span></div>' +
        '<div class="set-actions">' +
        '<button class="btn btn--primary btn--sm" data-act="notif-request">' + esc(t('notif_request')) + '</button>' +
        '<button class="btn btn--outline btn--sm" data-act="notif-open-settings">' + esc(t('notif_open_settings')) + '</button></div>';
    }
    if (ns.exactAlarm === false) {
      h += '<div class="set-row is-static"><span class="set-main">' +
        '<span class="set-title">' + esc(t('notif_exact_alarm')) + '</span>' +
        '<span class="set-sub">' + esc(t('notif_exact_alarm_hint')) + '</span></span>' +
        '<span class="badge badge--amber">' + esc(t('notif_off')) + '</span></div>' +
        '<div class="set-actions"><button class="btn btn--outline btn--sm" data-act="notif-exact-settings">' +
        esc(t('notif_exact_alarm_open')) + '</button></div>';
    } else if (ns.exactAlarm === true) {
      h += '<div class="set-row is-static"><span class="set-main">' +
        '<span class="set-title">' + esc(t('notif_exact_alarm')) + '</span></span>' +
        '<span class="badge badge--active">' + esc(t('notif_on')) + '</span></div>';
    }
    var count = ns.scheduledCount != null ? ns.scheduledCount : ui.scheduledCount;
    h += '<div class="set-row is-static"><span class="set-main">' +
      '<span class="set-title">' + esc(t('notif_scheduled')) + '</span>' +
      '<span class="set-sub">' + esc(count != null
        ? t('notif_scheduled_count', { n: count }) : t('notif_status_unavailable')) + '</span></span></div>';
    if (ns.nextTriggerMillis) {
      var nd = new Date(ns.nextTriggerMillis);
      var niso = C.toISO(nd.getFullYear(), nd.getMonth() + 1, nd.getDate());
      var ntime = ('0' + nd.getHours()).slice(-2) + ':' + ('0' + nd.getMinutes()).slice(-2);
      h += '<div class="set-row is-static"><span class="set-main">' +
        '<span class="set-title">' + esc(t('notif_next')) + '</span>' +
        '<span class="set-sub">' + esc(fmtDate(niso) + ' · ' + fmtN(Number(ntime.slice(0, 2))) + ':' + fmtN(Number(ntime.slice(3)))) +
        '</span></span></div>';
    }
  }
  return h + '</div>';
}
function settingsHTML() {
  var st = state.settings;
  var langObj = window.ST_LANGS.filter(function (l) { return l.code === lang(); })[0];
  var hasSample = state.subs.some(function (s) { return s.sample; });
  var hasPreimport = false;
  try { hasPreimport = !!localStorage.getItem(LS_PREIMPORT); } catch (e) {}
  var h = '<div class="page anim-in">';
  h += '<div class="profile-card"><div class="profile-avatar">' + icon('user', 'ic--lg') + '</div>' +
    '<div class="grow"><div class="bold">' + esc(st.profileName || t('set_profile')) + '</div>' +
    '<div class="muted small">' + esc(t('set_data_count', { n: state.subs.length, p: state.payments.length })) + '</div></div></div>';
  h += '<div class="set-section-label">' + esc(t('set_sec_general')) + '</div><div class="set-group">' +
    '<div class="set-row is-static"><span class="set-ic t-teal">' + icon('user') + '</span>' +
    '<span class="set-main"><span class="set-title">' + esc(t('set_name')) + '</span>' +
    '<span class="set-sub" id="profileSaved">' + (ui.profileSaved ? esc(t('toast_saved')) + ' ✓' : '') + '</span></span>' +
    '<input class="input" id="setName" style="width:38%" value="' + esc(st.profileName) +
    '" aria-label="' + esc(t('set_name')) + '">' +
    '<button class="btn btn--primary btn--sm" data-act="profile-save">' + esc(t('common_save')) + '</button></div>' +
    setRow('go-language', 'globe', 't-blue', t('set_language'), '', langObj ? langObj.native : '') +
    '<div class="set-row is-static"><span class="set-ic t-purple">' + icon('calendar') + '</span>' +
    '<span class="set-main"><span class="set-title">' + esc(t('set_calendar')) + '</span></span>' +
    '<select class="select" id="setCalendar" style="width:auto">' +
    '<option value="greg"' + (st.calendar === 'greg' ? ' selected' : '') + '>' + esc(t('set_calendar_greg')) + '</option>' +
    '<option value="jalali"' + (st.calendar === 'jalali' ? ' selected' : '') + '>' + esc(t('set_calendar_jalali')) + '</option></select></div>' +
    '<div class="set-row is-static"><span class="set-ic t-amber">' + icon('wallet') + '</span>' +
    '<span class="set-main"><span class="set-title">' + esc(t('set_currency')) + '</span></span>' +
    '<select class="select" id="setCurrency" style="width:auto">' +
    options(C.CURRENCIES, st.currency, function (c) { return c.code; }) + '</select></div>' +
    '<div class="set-row is-static"><span class="set-ic t-gray">' + icon(st.theme === 'dark' ? 'moon' : 'sun') + '</span>' +
    '<span class="set-main"><span class="set-title">' + esc(t('set_theme')) + '</span></span>' +
    '<select class="select" id="setTheme" style="width:auto">' +
    ['system', 'light', 'dark'].map(function (x) {
      return '<option value="' + x + '"' + (st.theme === x ? ' selected' : '') + '>' + esc(t('theme_' + x)) + '</option>';
    }).join('') + '</select></div></div>';
  h += notifSectionHTML();
  h += '<div class="set-section-label">' + esc(t('set_sec_data')) + '</div><div class="set-group">' +
    setRow('go-backup', 'download', 't-green', t('backup_export_title'), t('backup_import_title'), '') +
    (hasPreimport ? setRow('restore-preimport', 'upload', 't-blue', t('backup_restore_preimport'), '', '') : '') +
    (hasSample ? setRow('delete-sample', 'trash', 't-amber', t('set_delete_sample'), '', '')
               : setRow('load-sample', 'star', 't-amber', t('set_load_sample'), '', '')) +
    '</div><div class="danger-zone"><button class="btn btn--danger-soft btn--block" data-act="clear-data">' +
    icon('trash') + ' ' + esc(t('set_clear_data')) + '</button></div>';
  h += '<div class="set-section-label">' + esc(t('set_sec_about')) + '</div><div class="set-group">' +
    setRow('go-privacy', 'shield', 't-blue', t('set_privacy'), '', '') +
    setRow('go-about', 'info', 't-teal', t('set_about'), '', t('set_version', { v: VERSION })) + '</div>';
  return h + '</div>';
}
function languageHTML() {
  var q = normalizeSearch(ui.langSearch);
  var list = window.ST_LANGS.filter(function (l) {
    return !q || normalizeSearch(l.native).indexOf(q) >= 0 || normalizeSearch(l.english).indexOf(q) >= 0;
  });
  var h = '<div class="page anim-in"><div class="search-bar">' + icon('search') +
    '<input class="search-input" id="langSearch" placeholder="' + esc(t('lang_search_ph')) +
    '" value="' + esc(ui.langSearch) + '"></div>' +
    '<p class="hint">' + esc(t('lang_note')) + '</p><div class="list-card mt-8">';
  h += list.map(function (l) {
    var selected = l.complete && l.code === lang();
    return '<button class="lang-row' + (selected ? ' is-selected' : '') + '" data-act="pick-lang" data-code="' + esc(l.code) + '">' +
      '<span class="lang-main grow"><span class="lang-name">' + esc(l.native) + '</span>' +
      '<span class="lang-native">' + esc(l.english) + '</span></span>' +
      (l.complete ? '<span class="lang-badge">' + esc(t('lang_complete')) + '</span>'
                  : '<span class="lang-badge lang-badge--soon">' + esc(t('lang_coming_soon')) + '</span>') +
      '<span class="radio-circle' + (selected ? ' is-selected' : '') + '"></span></button>';
  }).join('') + '</div></div>';
  return h;
}
function backupHTML() {
  var hasPreimport = false;
  try { hasPreimport = !!localStorage.getItem(LS_PREIMPORT); } catch (e) {}
  return '<div class="page anim-in">' +
    '<div class="backup-card card card--pad"><div class="grow"><div class="bold">' + esc(t('backup_export_title')) + '</div>' +
    '<p class="muted">' + esc(t('backup_export_body')) + '</p>' +
    '<button class="btn btn--primary btn--block" data-act="export">' + icon('download') + ' ' + esc(t('backup_save_downloads')) + '</button>' +
    '<button class="btn btn--ghost btn--block mt-8" data-act="share-backup">' + esc(t('backup_share')) + '</button></div></div>' +
    '<div class="backup-card card card--pad mt-16"><div class="grow"><div class="bold">' + esc(t('backup_import_title')) + '</div>' +
    '<p class="muted">' + esc(t('backup_import_body')) + '</p>' +
    '<label class="btn btn--outline btn--block">' + icon('upload') + ' ' + esc(t('backup_import_title')) +
    '<input type="file" id="importFile" accept=".json,application/json" style="display:none"></label>' +
    (hasPreimport ? '<button class="btn btn--ghost btn--block mt-8" data-act="restore-preimport">' +
      esc(t('backup_restore_preimport')) + '</button>' : '') +
    '</div></div></div>';
}
function privacyHTML() {
  return '<div class="page anim-in"><div class="card card--pad"><span class="set-ic t-blue">' + icon('shield') +
    '</span><p class="mt-12">' + esc(t('privacy_body')) + '</p></div></div>';
}
function aboutHTML() {
  return '<div class="page anim-in"><div class="about-hero"><div class="logo-mark">' + icon('calendar', 'ic--lg') + '</div>' +
    '<div class="ob-logo">Sub<span class="accent">Track</span></div><p class="muted">' + esc(t('tagline')) + '</p>' +
    '<div class="app-version">' + esc(t('about_version', { version: VERSION })) + '</div></div>' +
    '<div class="card card--pad mt-16"><p>' + esc(t('about_body')) + '</p>' +
    '<p class="mt-12 bold">' + esc(t('about_team')) + '</p>' +
    '<p class="mt-12">' + esc(t('about_support')) + ' <a class="ltr" dir="ltr" href="mailto:mozkingdom@gmail.com">mozkingdom@gmail.com</a></p></div></div>';
}

/* ---------- modal ---------- */
function openModal(html) {
  ui.modal = true;
  document.getElementById('modalRoot').innerHTML = html;
}
function closeModal() { ui.modal = null; document.getElementById('modalRoot').innerHTML = ''; }
/* Confirm dialog with the EXACT action label (Delete/Purge/…), never "Save"
   for destructive actions. title/body are already-escaped plain text. */
function confirmDialog(title, body, act, danger, confirmLabel) {
  openModal('<div class="backdrop backdrop--center" data-act="backdrop"><div class="dialog" role="alertdialog">' +
    '<div class="dialog-ic' + (danger ? ' dialog-ic--danger' : ' dialog-ic--amber') + '">' +
    icon(danger ? 'trash' : 'alert', 'ic--lg') + '</div>' +
    '<div class="dialog-title">' + esc(title) + '</div><p class="dialog-text">' + esc(body) + '</p>' +
    '<div class="dialog-actions"><button class="btn btn--ghost grow" data-act="modal-close">' + esc(t('common_cancel')) + '</button>' +
    '<button class="btn ' + (danger ? 'btn--danger' : 'btn--primary') + ' grow" data-act="' + esc(act) + '">' +
    esc(confirmLabel || t('common_save')) + '</button></div></div></div>');
}

/* ---------- backup export/import ---------- */
function backupJSON() { return JSON.stringify(makeBackup(), null, 2); }
function backupFileName() { return 'subtrack-backup-' + today() + '.json'; }
function doExport() {
  var name = backupFileName(), content = backupJSON();
  if (bridgeCall('saveFile', name, content) !== undefined) { toast(t('toast_exported')); return; }
  downloadInBrowser(name, content);
}
function doShareBackup() {
  var name = backupFileName(), content = backupJSON();
  var shared = bridgeCall('shareFile', name, content, 'application/json');
  if (shared) { toast(t('toast_exported')); return; }
  if (bridgeCall('shareText', content) !== undefined) return;
  downloadInBrowser(name, content);
}
function downloadInBrowser(name, content) {
  try {
    var blob = new Blob([content], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    later(function () { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) {} }, 500);
    toast(t('toast_exported'));
  } catch (e) { toast(t('toast_error'), true); }
}
function doImport(file) {
  if (file && file.size && file.size > 5 * 1024 * 1024) { toast(t('err_import_too_large'), true); return; }
  var reader = new FileReader();
  reader.onload = function () {
    var result = validateBackup(String(reader.result || ''));
    if (!result.ok || !result.state) {
      var reason = (result.errors && result.errors[0]) || 'err_import_invalid';
      if (reason === 'backup_too_large') reason = 'err_import_too_large';
      toast(t(reason) !== reason ? t(reason) : t('err_import_invalid'), true, 5000);
      return;
    }
    ui.pendingImport = result;
    var sum = result.summary || {};
    var exported = sum.exportedAt ? String(sum.exportedAt).slice(0, 10) : '';
    openModal('<div class="backdrop backdrop--center" data-act="backdrop"><div class="dialog" role="alertdialog">' +
      '<div class="dialog-ic dialog-ic--amber">' + icon('upload', 'ic--lg') + '</div>' +
      '<div class="dialog-title">' + esc(t('backup_import_title')) + '</div>' +
      '<div class="dialog-text" style="text-align:start">' +
      kv(t('nav_subs'), fmtN(sum.subs || 0)) +
      kv(t('detail_history'), fmtN(sum.payments || 0)) +
      (exported ? kv(t('backup_exported_at'), esc(C.isValidISO(exported) ? fmtDate(exported) : exported)) : '') +
      kv(t('backup_file_version'), fmtN(sum.backupVersion || 1)) +
      ((sum.droppedSubs || sum.droppedPayments)
        ? kv(t('backup_dropped'), fmtN((sum.droppedSubs || 0) + (sum.droppedPayments || 0))) : '') +
      '<p class="hint">' + esc(t('backup_confirm_import')) + '</p></div>' +
      '<div class="dialog-actions"><button class="btn btn--ghost grow" data-act="modal-close">' + esc(t('common_cancel')) + '</button>' +
      '<button class="btn btn--danger grow" data-act="import-confirm">' + esc(t('backup_replace')) + '</button>' +
      '</div></div></div>');
  };
  reader.onerror = function () { toast(t('err_import_invalid'), true); };
  reader.readAsText(file);
}
function restorePreimport() {
  var raw = null;
  try { raw = localStorage.getItem(LS_PREIMPORT); } catch (e) {}
  if (!raw) { toast(t('err_import_invalid'), true); return false; }
  try {
    var res = tryLoadRaw(raw);
    state = res.state;
    commit(); closeModal(); ui.stack = []; go('home', { replace: true });
    toast(t('toast_import_undone'));
    return true;
  } catch (e) { toast(t('err_import_invalid'), true); return false; }
}

/* ---------- reminders: native scheduling + in-app fallback ---------- */
var inAppNotified = {};
function syncReminders() {
  try {
    var plan = reminderPlan(Date.now());
    var items = plan.map(function (item) {
      var s = subById(item.subId);
      if (!s) return null;
      var kind = /trial/.test(item.kind) ? 'trial' : /overdue/.test(item.kind) ? 'overdue' : 'due';
      var title = kind === 'trial' ? t('notif_trial_title', { name: s.name })
        : kind === 'overdue' ? t('notif_overdue_title', { name: s.name })
        : t('notif_due_title', { name: s.name });
      var body = kind === 'trial'
        ? t('notif_trial_body', { name: s.name, amount: money(s.amountMinor, s.currency), date: fmtDate(item.dueISO) })
        : kind === 'overdue'
        ? t('notif_overdue_body', { name: s.name, amount: money(s.amountMinor, s.currency), date: fmtDate(item.dueISO) })
        : t('toast_notif_body', { name: s.name, amount: money(s.amountMinor, s.currency), date: fmtDate(item.dueISO) });
      return { key: String(item.key), subId: String(item.subId), kind: kind,
        dueISO: item.dueISO, triggerMillis: item.triggerMillis, title: title, body: body };
    }).filter(Boolean);
    var scheduled = bridgeCall('scheduleReminders', JSON.stringify(items));
    if (typeof scheduled === 'number') { ui.scheduledCount = scheduled; return; }
    if (scheduled !== undefined) { ui.scheduledCount = items.length; return; }
    /* No native scheduler (browser): in-app check only, once per key/session.
       The home attention banner covers due-today/overdue persistently. */
    if (!state.settings.notifEnabled || !state.settings.onboarded) return;
    var now = Date.now();
    items.forEach(function (item) {
      if (item.triggerMillis <= now && !inAppNotified[item.key]) {
        inAppNotified[item.key] = true;
        toast(item.title + ' · ' + item.body, false, 5000);
      }
    });
  } catch (e) { /* reminders must never break the UI */ }
}
function requestNotifPermissionIfNeeded() {
  if (!state.settings.notifEnabled) return;
  var ns = notifStatus();
  if (ns && ns.permission && ns.permission !== 'granted')
    bridgeCall('requestNotificationPermission');
}

/* ---------- render + events ---------- */
function render() {
  applyTheme();
  document.getElementById('appHeader').innerHTML = headerHTML();
  document.getElementById('bottomNav').innerHTML = navHTML();
  var html = ui.screen === 'onboarding' ? onboardingHTML() :
    ui.screen === 'home' ? homeHTML() :
    ui.screen === 'subs' ? subsHTML() :
    ui.screen === 'form' ? formHTML() :
    ui.screen === 'detail' ? detailHTML() :
    ui.screen === 'calendar' ? calendarHTML() :
    ui.screen === 'analytics' ? analyticsHTML() :
    ui.screen === 'settings' ? settingsHTML() :
    ui.screen === 'language' ? languageHTML() :
    ui.screen === 'backup' ? backupHTML() :
    ui.screen === 'privacy' ? privacyHTML() : aboutHTML();
  if (saveError && ui.screen !== 'onboarding') {
    html = '<div class="save-error-banner" role="alert">' + icon('alert') +
      '<span class="grow">' + esc(t('err_save_failed')) + '</span>' +
      '<button class="btn btn--primary btn--sm" data-act="go-backup">' + esc(t('backup_export_title')) + '</button></div>' + html;
  }
  document.getElementById('screen').innerHTML = html;
  bindInputs();
}
function bindInputs() {
  var on = function (id, ev, fn) {
    var e = document.getElementById(id);
    if (e && e.addEventListener) e.addEventListener(ev, fn);
  };
  function searchBind(id, key) {
    on(id, 'input', function (e) {
      ui[key] = e.target.value; var pos = e.target.selectionStart;
      render(); var n = document.getElementById(id);
      if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (err) {} }
    });
  }
  searchBind('subsSearch', 'search');
  searchBind('langSearch', 'langSearch');
  on('subsSort', 'change', function (e) { ui.sort = e.target.value; render(); });
  on('fFreq', 'change', function (e) { collectForm(); ui.form.freqType = e.target.value; render(); });
  on('fCategory', 'change', function (e) { collectForm(); ui.form.category = e.target.value; render(); });
  on('fTrial', 'change', function (e) { collectForm(); ui.form.isTrial = e.target.checked; render(); });
  on('fName', 'input', function (e) {
    if (ui.form) ui.form.name = e.target.value;
    var av = document.querySelector('.avatar-pick .avatar');
    if (av) av.textContent = (e.target.value.trim().charAt(0) || 'S').toUpperCase();
  });
  on('fCurrency', 'change', function (e) {
    var next = e.target.value, prev = ui.form ? ui.form.currency : next;
    collectForm(); /* collect reads the new currency into ui.form */
    if (ui.editingId && next !== prev) {
      /* Warn: same number, new currency. Keep-minor vs re-enter vs cancel. */
      ui.currencyPending = { from: prev, to: next };
      ui.form.currency = prev;
      openModal('<div class="backdrop backdrop--center" data-act="backdrop"><div class="dialog" role="alertdialog">' +
        '<div class="dialog-ic dialog-ic--amber">' + icon('alert', 'ic--lg') + '</div>' +
        '<div class="dialog-title">' + esc(t('confirm_currency_title')) + '</div>' +
        '<p class="dialog-text">' + esc(t('confirm_currency_body', { from: prev, to: next })) + '</p>' +
        '<div class="dialog-actions dialog-actions--col">' +
        '<button class="btn btn--primary btn--block" data-act="curr-keep-minor">' + esc(t('confirm_currency_keep')) + '</button>' +
        '<button class="btn btn--outline btn--block" data-act="curr-reenter">' + esc(t('confirm_currency_reenter')) + '</button>' +
        '<button class="btn btn--ghost btn--block" data-act="curr-cancel">' + esc(t('common_cancel')) + '</button>' +
        '</div></div></div>');
    } else if (ui.form) ui.form.currency = next;
  });
  on('obCalendar', 'change', function (e) {
    ui.obTouched.calendar = true; state.settings.calendar = e.target.value; save();
  });
  on('obCurrency', 'change', function (e) {
    ui.obTouched.currency = true; state.settings.currency = e.target.value; save();
  });
  function saveProfile() {
    var e = document.getElementById('setName');
    if (!e) return;
    state.settings.profileName = String(e.value || '').trim();
    ui.profileSaved = save();
    render(); toast(t('toast_saved'));
  }
  on('setName', 'blur', saveProfile);
  ui._saveProfile = saveProfile;
  on('setCalendar', 'change', function (e) {
    state.settings.calendar = e.target.value; commit(); render();
  });
  on('setCurrency', 'change', function (e) {
    state.settings.currency = e.target.value; ui.anCurrency = null; commit(); render();
  });
  on('setTheme', 'change', function (e) { state.settings.theme = e.target.value; save(); render(); });
  on('setNotif', 'change', function (e) {
    state.settings.notifEnabled = e.target.checked; commit(); render();
    if (e.target.checked) requestNotifPermissionIfNeeded();
  });
  on('setNotifTime', 'change', function (e) {
    if (/^\d{2}:\d{2}$/.test(e.target.value)) {
      state.settings.notifTime = e.target.value; commit(); render(); toast(t('toast_saved'));
    }
  });
  on('importFile', 'change', function (e) {
    if (e.target.files && e.target.files[0]) doImport(e.target.files[0]);
  });
}

document.addEventListener('click', function (e) {
  var el = e.target.closest ? e.target.closest('[data-act]') : null;
  if (!el) return;
  var act = el.getAttribute('data-act');
  if (act === 'backdrop' && e.target !== el) return;
  var s = subById(ui.subId);
  switch (act) {
    case 'toast-action':
      if (toastAction && toastAction.run) { var run = toastAction.run; toastAction = null;
        document.getElementById('toast').className = ''; run(); }
      break;
    case 'tab': ui.stack = []; go(el.getAttribute('data-screen'), { replace: true }); break;
    case 'back': window.__onBack(); break;
    case 'discard-confirm': closeModal(); ui.formSnapshot = JSON.stringify(ui.form); doBack(); break;
    case 'add': openForm(null); break;
    case 'quick-bill': openForm(null, { type: 'household', category: 'household' }); break;
    case 'quick-trials': ui.filter = 'trial'; ui.stack = []; go('subs', { replace: true }); break;
    case 'go-settings': go('settings'); break;
    case 'go-language': go('language'); break;
    case 'go-backup': closeModal(); go('backup'); break;
    case 'go-privacy': go('privacy'); break;
    case 'go-about': go('about'); break;
    case 'open-sub': closeModal(); ui.subId = el.getAttribute('data-id'); go('detail'); break;
    case 'open-website': {
      var url = safeUrl(el.getAttribute('data-url'));
      /* Native WebView intercepts http(s) navigation and opens it externally;
         use openExternal only if the bridge provides it. */
      if (url && bridge() && typeof bridge().openExternal === 'function') {
        e.preventDefault(); bridgeCall('openExternal', url);
      }
      break; }
    case 'filter': ui.filter = el.getAttribute('data-f'); render(); break;
    case 'ob-lang': {
      var code = el.getAttribute('data-lang');
      state.settings.lang = code;
      /* Language defaults apply only to choices the user hasn't touched. */
      if (!ui.obTouched.calendar) state.settings.calendar = code === 'fa' ? 'jalali' : 'greg';
      if (!ui.obTouched.currency) state.settings.currency = code === 'fa' ? 'IRT' : 'USD';
      save(); render(); break; }
    case 'ob-next': ui.obStep = Math.min(4, ui.obStep + 1); render(); break;
    case 'ob-skip': ui.obStep = 4; render(); break;
    case 'ob-sample': finishOnboarding(true); break;
    case 'ob-empty': finishOnboarding(false); break;
    case 'load-sample':
      if (state.subs.some(function (x) { return x.sample; })) { toast(t('toast_sample_loaded')); break; }
      loadSample(); commit(); render(); toast(t('toast_sample_loaded')); break;
    case 'delete-sample':
      confirmDialog(t('confirm_sample_del_title'), t('confirm_sample_del_body'),
        'delete-sample-confirm', true, t('common_delete_confirm')); break;
    case 'delete-sample-confirm': {
      var sampleIds = state.subs.filter(function (x) { return x.sample; }).map(function (x) { return String(x.id); });
      state.subs = state.subs.filter(function (x) { return !x.sample; });
      state.payments = state.payments.filter(function (p) { return sampleIds.indexOf(String(p.subId)) < 0; });
      state.settings.sampleLoaded = false; commit(); closeModal(); render();
      toast(t('toast_sample_deleted')); break; }
    case 'form-color': collectForm(); ui.form.color = el.getAttribute('data-c'); render(); break;
    case 'form-reminder': {
      collectForm();
      var d = parseInt(el.getAttribute('data-d'), 10), i = ui.form.reminderDays.indexOf(d);
      if (i >= 0) ui.form.reminderDays.splice(i, 1); else ui.form.reminderDays.push(d);
      render(); break; }
    case 'form-save': saveForm(); break;
    case 'dup-confirm':
      closeModal(); ui.dupPending = true;
      if (ui.pendingSub) { var ps = ui.pendingSub; ui.pendingSub = null; finishSaveForm(ps, ui.form); }
      break;
    case 'curr-keep-minor': case 'curr-reenter': case 'curr-cancel': {
      var cp = ui.currencyPending; ui.currencyPending = null; closeModal();
      if (cp && act !== 'curr-cancel' && ui.form) {
        if (act === 'curr-keep-minor') {
          var orig = subById(ui.editingId);
          if (orig) ui.form.amount = C.minorToInput(orig.amountMinor, cp.to);
        }
        ui.form.currency = cp.to;
      }
      render(); break; }
    case 'detail-menu': if (s) detailMenu(s); break;
    case 'detail-edit': closeModal(); if (s) openForm(s.id); break;
    case 'detail-pause': closeModal(); if (s) setStatus(s, 'paused', 'toast_paused'); break;
    case 'detail-resume':
      closeModal();
      if (s) setStatus(s, 'active', safeStatus(s.status) === 'archived' ? 'toast_restored' : 'toast_resumed');
      break;
    case 'detail-archive': closeModal(); if (s) setStatus(s, 'archived', 'toast_archived'); break;
    case 'detail-cancel':
      confirmDialog(t('confirm_cancel_title'),
        t('confirm_cancel_body', { name: s ? s.name : '' }),
        'detail-cancel-confirm', false, t('action_cancel_sub')); break;
    case 'detail-cancel-confirm': closeModal(); if (s) setStatus(s, 'cancelled', 'toast_cancelled'); break;
    case 'trial-keep':
      if (s) {
        s.isTrial = false;
        if (s.nextDate <= s.trialEnd) s.nextDate = s.trialEnd;
        s.anchorDay = C.parseISO(s.nextDate).d;
        commit(); render(); toast(t('toast_trial_converted'));
      } break;
    case 'trial-cancel':
      if (s) { s.isTrial = false; setStatus(s, 'cancelled', 'toast_cancelled'); } break;
    case 'detail-delete':
      confirmDialog(t('confirm_delete_title'),
        t('confirm_delete_body', { name: s ? s.name : '' }),
        'detail-delete-confirm', true, t('common_delete_confirm')); break;
    case 'detail-delete-confirm': {
      var delId = String(ui.subId);
      state.subs = state.subs.filter(function (x) { return String(x.id) !== delId; });
      state.payments = state.payments.filter(function (p) { return String(p.subId) !== delId; });
      commit(); closeModal(); toast(t('toast_deleted')); ui.stack = []; go('subs', { replace: true }); break; }
    case 'detail-mark-paid': closeModal(); if (s) markPaid(s); break;
    case 'pay-dec': if (s) { ui.payCount = Math.max(1, ui.payCount - 1); payPeriodsModal(s); } break;
    case 'pay-inc':
      if (s) { ui.payCount = Math.min(planPayment(s, today()).overduePeriods, ui.payCount + 1); payPeriodsModal(s); }
      break;
    case 'pay-one': if (s) recordPayments(s, 1); break;
    case 'pay-confirm': if (s) recordPayments(s, ui.payCount); break;
    case 'detail-add-payment': if (s) paymentModal(s); break;
    case 'payment-edit': {
      var pay = state.payments.filter(function (p) { return String(p.id) === String(el.getAttribute('data-id')); })[0];
      if (s && pay) paymentModal(s, pay);
      break; }
    case 'payment-delete':
      ui.deletingPaymentId = el.getAttribute('data-id');
      confirmDialog(t('confirm_payment_delete_title'), t('confirm_payment_delete_body'),
        'payment-delete-confirm', true, t('common_delete_confirm')); break;
    case 'payment-delete-confirm': {
      var beforePays = clone(state.payments);
      state.payments = state.payments.filter(function (p) {
        return String(p.id) !== String(ui.deletingPaymentId); });
      commit(); closeModal(); render();
      undoToast(t('toast_payment_deleted'), function () {
        state.payments = beforePays; commit(); render(); toast(t('toast_undone'));
      });
      break; }
    case 'payment-save': {
      if (!s) { closeModal(); break; }
      var amtEl = document.getElementById('pAmount');
      var parsedPay = parseAmount(amtEl ? amtEl.value : '', s.currency);
      var pdate = readDateField('pDate');
      if (!parsedPay.ok || !C.isValidISO(pdate)) {
        ui.fieldErrors = { payDate: 'err_next_date_invalid' };
        toast(t(!parsedPay.ok ? 'err_amount_positive' : 'err_next_date_invalid'), true);
        break;
      }
      var pStatus = document.getElementById('pStatus').value;
      if (C.PAYMENT_STATUSES.indexOf(pStatus) < 0) pStatus = 'paid';
      var pNotes = document.getElementById('pNotes').value.trim();
      if (ui.editingPaymentId) {
        state.payments.forEach(function (p) {
          if (String(p.id) === String(ui.editingPaymentId)) {
            p.amountMinor = parsedPay.minor; p.date = pdate; p.status = pStatus; p.notes = pNotes;
          }
        });
        ui.editingPaymentId = null;
      } else {
        state.payments.push({ id: C.uid(), subId: s.id, amountMinor: parsedPay.minor,
          currency: s.currency, date: pdate, dueDate: s.nextDate, status: pStatus, notes: pNotes });
      }
      commit(); closeModal(); render(); toast(t('toast_payment_added')); break; }
    case 'cal-mode': ui.calMode = el.getAttribute('data-m'); render(); break;
    case 'cal-prev': case 'cal-next': {
      var delta = act === 'cal-next' ? 1 : -1;
      if (ui.calMode === 'week') ui.calCursor = C.addDaysISO(ui.calCursor, delta * 7);
      else if (state.settings.calendar === 'jalali') {
        var jj = isoToJalaali(ui.calCursor), moved = addJalaliMonths(jj.jy, jj.jm, delta);
        ui.calCursor = jalaaliToISO(moved.jy, moved.jm, 1);
      } else {
        var cp2 = C.parseISO(ui.calCursor);
        ui.calCursor = C.addMonthsClampedISO(C.toISO(cp2.y, cp2.m, 1), delta);
      }
      render(); break; }
    case 'cal-day': ui.calSelected = el.getAttribute('data-d'); ui.calCursor = ui.calSelected; render(); break;
    case 'an-currency': ui.anCurrency = el.getAttribute('data-c'); render(); break;
    case 'profile-save': if (ui._saveProfile) ui._saveProfile(); break;
    case 'notif-request':
      bridgeCall('requestNotificationPermission');
      later(function () { syncReminders(); if (ui.screen === 'settings') render(); }, 600);
      break;
    case 'notif-open-settings': bridgeCall('openNotificationSettings'); break;
    case 'notif-exact-settings': bridgeCall('openExactAlarmSettings'); break;
    case 'pick-lang': {
      var lcode = el.getAttribute('data-code');
      var lo = window.ST_LANGS.filter(function (l) { return l.code === lcode; })[0];
      if (lo && lo.complete) {
        state.settings.lang = lcode; commit(); render(); toast(t('toast_saved'));
      } else toast(t('lang_coming_soon'));
      break; }
    case 'export': doExport(); break;
    case 'share-backup': doShareBackup(); break;
    case 'import-confirm': {
      var pending = ui.pendingImport; ui.pendingImport = null; closeModal();
      if (pending && pending.state) {
        try {
          var currentRaw = localStorage.getItem(LS_KEY) || JSON.stringify(state);
          localStorage.setItem(LS_PREIMPORT, currentRaw);
        } catch (e) {}
        state = pending.state;
        state.settings = normalizeSettings(state.settings);
        state.version = 2;
        ui.anCurrency = null;
        commit(); ui.stack = []; go('home', { replace: true });
        undoToast(t('toast_imported', { n: state.subs.length }), function () { restorePreimport(); });
      }
      break; }
    case 'restore-preimport':
      confirmDialog(t('backup_restore_preimport'), t('backup_restore_preimport_body'),
        'restore-preimport-confirm', false, t('backup_restore')); break;
    case 'restore-preimport-confirm': restorePreimport(); break;
    case 'clear-data':
      confirmDialog(t('confirm_clear_title'), t('confirm_clear_body'),
        'clear-confirm', true, t('common_purge_confirm')); break;
    case 'clear-confirm': {
      var keep = state.settings;
      state = defaultState(); state.settings = keep; state.settings.sampleLoaded = false;
      commit(); closeModal(); ui.stack = []; go('home', { replace: true });
      toast(t('toast_cleared')); break; }
    case 'modal-close': case 'backdrop': closeModal(); break;
  }
});

if (window.matchMedia) {
  var mq = window.matchMedia('(prefers-color-scheme: dark)');
  if (mq.addEventListener) mq.addEventListener('change', function () {
    if (state.settings.theme === 'system') render();
  });
}
render();
syncReminders();
armMidnightTimer();
if (bootNotice) toast(t(bootNotice), false, 5000);
window.__subtrackBooted = true;
})();
