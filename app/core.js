/*
 * SubTrack core logic — ساخته شده توسط موز کینگدوم / ساخته شده توسط موز کینگدوم / Created by Moz Kingdom. Pure JS, no DOM. ES2019, safe for older Android WebView
 * (no optional chaining / nullish coalescing / Array.at / structuredClone).
 * Money is always integer minor units. Dates are 'YYYY-MM-DD' strings handled
 * at UTC noon so time zones / DST can never shift a day.
 * Global: STCore. Also module.exports under Node for tests.
 */
(function (root) {
  'use strict';

  var CURRENCIES = [
    { code: 'USD', symbol: '$', decimals: 2 },
    { code: 'EUR', symbol: '€', decimals: 2 },
    { code: 'GBP', symbol: '£', decimals: 2 },
    { code: 'CAD', symbol: '$', decimals: 2 },
    { code: 'AUD', symbol: '$', decimals: 2 },
    { code: 'MXN', symbol: '$', decimals: 2 },
    { code: 'BRL', symbol: 'R$', decimals: 2 },
    { code: 'INR', symbol: '₹', decimals: 2 },
    { code: 'JPY', symbol: '¥', decimals: 0 },
    { code: 'CNY', symbol: '¥', decimals: 2 },
    { code: 'KRW', symbol: '₩', decimals: 0 },
    { code: 'TRY', symbol: '₺', decimals: 2 },
    { code: 'RUB', symbol: '₽', decimals: 2 },
    { code: 'AED', symbol: 'د.إ', decimals: 2 },
    { code: 'SAR', symbol: 'ر.س', decimals: 2 },
    { code: 'IRR', symbol: 'ریال', decimals: 0 },
    { code: 'IRT', symbol: 'تومان', decimals: 0 }
  ];

  var FREQUENCIES = ['daily', 'weekly', 'biweekly', 'monthly', 'bimonthly',
    'quarterly', 'semiannual', 'annual', 'biennial', 'custom'];
  var CATEGORIES = ['entertainment', 'productivity', 'social', 'utilities',
    'health', 'education', 'finance', 'shopping', 'household', 'other'];
  var TYPES = ['digital', 'membership', 'household', 'custom'];
  var STATUSES = ['active', 'paused', 'cancelled', 'archived'];
  var PAYMENT_STATUSES = ['paid', 'planned', 'failed', 'skipped', 'refunded'];

  /* Months per cycle for month-based frequencies; day-based ones below. */
  var FREQ_MONTHS = { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, annual: 12, biennial: 24 };
  var FREQ_DAYS = { daily: 1, weekly: 7, biweekly: 14 };

  function currencyByCode(code) {
    for (var i = 0; i < CURRENCIES.length; i++) {
      if (CURRENCIES[i].code === code) return CURRENCIES[i];
    }
    return null;
  }

  /* ---------------- dates ---------------- */

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function toISO(y, m, d) {
    var ys = String(y);
    while (ys.length < 4) ys = '0' + ys;
    return ys + '-' + pad2(m) + '-' + pad2(d);
  }

  function isLeapGreg(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

  function daysInMonth(y, m) {
    var t = [31, isLeapGreg(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return t[m - 1];
  }

  /* Strict parse: returns {y,m,d} or null for anything invalid (incl. 2026-02-30). */
  function parseISO(s) {
    if (typeof s !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
    if (!m) return null;
    var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    return { y: y, m: mo, d: d };
  }

  function isValidISO(s) { return parseISO(s) !== null; }

  function todayISO() {
    var now = new Date();
    return toISO(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }

  function toUTCNoon(p) { return Date.UTC(p.y, p.m - 1, p.d, 12, 0, 0, 0); }

  function fromUTC(ms) {
    var dt = new Date(ms);
    return toISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }

  function addDaysISO(iso, n) {
    var p = parseISO(iso);
    if (!p) return null;
    return fromUTC(toUTCNoon(p) + Math.round(n) * 86400000);
  }

  /* Jan 31 + 1 month = Feb 28 (Feb 29 in leap years). Day clamps to month end. */
  function addMonthsClampedISO(iso, n) {
    var p = parseISO(iso);
    if (!p) return null;
    var total = (p.y * 12 + (p.m - 1)) + Math.round(n);
    var y = Math.floor(total / 12);
    var m = (total - y * 12) + 1;
    var d = Math.min(p.d, daysInMonth(y, m));
    return toISO(y, m, d);
  }

  function customDaysOf(sub) {
    var d = sub ? Math.round(Number(sub.customDays)) : NaN;
    return (isFinite(d) && d >= 1) ? d : 30;
  }

  /* Valid anchor day-of-month (1..31) or null. Accepts numeric strings. */
  function validAnchorDay(v) {
    var n = Number(v);
    if (!isFinite(n) || Math.round(n) !== n || n < 1 || n > 31) return null;
    return n;
  }

  /*
   * Add months keeping an anchor day: addMonthsAnchoredISO('2024-02-29',1,31)
   * = '2024-03-31'. Without a valid anchor this is addMonthsClampedISO.
   */
  function addMonthsAnchoredISO(iso, n, anchorDay) {
    var p = parseISO(iso);
    if (!p) return null;
    var anchor = validAnchorDay(anchorDay) || p.d;
    var total = (p.y * 12 + (p.m - 1)) + Math.round(n);
    var y = Math.floor(total / 12);
    var m = (total - y * 12) + 1;
    return toISO(y, m, Math.min(anchor, daysInMonth(y, m)));
  }

  /*
   * advanceISO(iso, freq, customDays[, anchorDay]). The optional anchorDay
   * preserves month-end anchors across short months (Feb 28/29 -> Mar 31);
   * without it the historic clamped behaviour is unchanged.
   */
  function advanceISO(iso, freqType, customDays, anchorDay) {
    if (!parseISO(iso)) return null;
    if (Object.prototype.hasOwnProperty.call(FREQ_MONTHS, freqType)) {
      if (validAnchorDay(anchorDay)) {
        return addMonthsAnchoredISO(iso, FREQ_MONTHS[freqType], anchorDay);
      }
      return addMonthsClampedISO(iso, FREQ_MONTHS[freqType]);
    }
    if (Object.prototype.hasOwnProperty.call(FREQ_DAYS, freqType)) {
      return addDaysISO(iso, FREQ_DAYS[freqType]);
    }
    if (freqType === 'custom') {
      var d = Math.round(Number(customDays));
      return addDaysISO(iso, (isFinite(d) && d >= 1) ? d : 30);
    }
    return null;
  }

  /* Signed whole days from a to b (positive when b is after a). */
  function daysBetween(a, b) {
    var pa = parseISO(a), pb = parseISO(b);
    if (!pa || !pb) return NaN;
    return Math.round((toUTCNoon(pb) - toUTCNoon(pa)) / 86400000);
  }

  /*
   * All due dates of sub inside [startISO, endISO] inclusive, ascending.
   * Thin wrapper over occurrencesInRange (defined below) with a 5000 cap;
   * use occurrencesInRange directly when truncation must be visible.
   */
  function occurrencesBetween(sub, startISO, endISO) {
    return occurrencesInRange(sub, startISO, endISO, 5000).dates;
  }

  /* ---------------- money equivalents ---------------- */

  /* Cycles per year, using 365 days so daily/weekly/custom stay consistent. */
  function cyclesPerYear(sub) {
    if (!sub) return 0;
    switch (sub.freqType) {
      case 'daily': return 365;
      case 'weekly': return 365 / 7;
      case 'biweekly': return 365 / 14;
      case 'monthly': return 12;
      case 'bimonthly': return 6;
      case 'quarterly': return 4;
      case 'semiannual': return 2;
      case 'annual': return 1;
      case 'biennial': return 0.5;
      case 'custom': return 365 / customDaysOf(sub);
      default: return 0;
    }
  }

  function amountOf(sub) {
    var a = sub ? Math.round(Number(sub.amountMinor)) : NaN;
    return isFinite(a) ? a : 0;
  }

  function monthlyMinor(sub) {
    return Math.round(amountOf(sub) * cyclesPerYear(sub) / 12);
  }

  function annualMinor(sub) {
    return Math.round(amountOf(sub) * cyclesPerYear(sub));
  }

  /* Active subs only (missing status counts as active), grouped per currency —
     currencies are never mixed or converted. */
  function totalsByCurrency(subs) {
    var out = {};
    if (!Array.isArray(subs)) return out;
    subs.forEach(function (sub) {
      if (!sub) return;
      if (sub.status && sub.status !== 'active') return;
      var code = sub.currency || 'USD';
      if (!out[code]) out[code] = { monthly: 0, annual: 0, count: 0 };
      out[code].monthly += monthlyMinor(sub);
      out[code].annual += annualMinor(sub);
      out[code].count += 1;
    });
    return out;
  }

  /* ---------------- Jalaali calendar ----------------
   * Standard arithmetic Jalaali algorithm (33-year cycle breaks table,
   * as used by jalaali-js). Verified: 2024-03-20 = 1403-01-01,
   * 2025-03-21 = 1404-01-01, 2026-03-21 = 1405-01-01, 2026-12-23 = 1405-10-02.
   */
  var JALAALI_BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210,
    1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

  function jdiv(a, b) { return ~~(a / b); }
  function jmod(a, b) { return a - ~~(a / b) * b; }

  function jalCal(jy) {
    var bl = JALAALI_BREAKS.length;
    var gy = jy + 621;
    var leapJ = -14;
    var jp = JALAALI_BREAKS[0];
    var jump = 0, j, jm;
    for (j = 1; j < bl; j++) {
      jm = JALAALI_BREAKS[j];
      jump = jm - jp;
      if (jy < jm) break;
      leapJ += jdiv(jump, 33) * 8 + jdiv(jmod(jump, 33), 4);
      jp = jm;
    }
    var n = jy - jp;
    leapJ += jdiv(n, 33) * 8 + jdiv(jmod(n, 33) + 3, 4);
    if (jmod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
    var leapG = jdiv(gy, 4) - jdiv((jdiv(gy, 100) + 1) * 3, 4) - 150;
    var march = 20 + leapJ - leapG;
    if (jump - n < 6) n = n - jump + jdiv(jump + 4, 33) * 33;
    var leap = jmod(jmod(n + 1, 33) - 1, 4);
    if (leap === -1) leap = 4;
    return { leap: leap, gy: gy, march: march };
  }

  function g2d(gy, gm, gd) {
    var d = jdiv((gy + jdiv(gm - 8, 6) + 100100) * 1461, 4)
      + jdiv(153 * jmod(gm + 9, 12) + 2, 5) + gd - 34840408;
    d = d - jdiv(jdiv(gy + 100100 + jdiv(gm - 8, 6), 100) * 3, 4) + 752;
    return d;
  }

  function d2g(jdn) {
    var j = 4 * jdn + 139361631;
    j = j + jdiv(jdiv(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
    var i = jdiv(jmod(j, 1461), 4) * 5 + 308;
    var gd = jdiv(jmod(i, 153), 5) + 1;
    var gm = jmod(jdiv(i, 153), 12) + 1;
    var gy = jdiv(j, 1461) - 100100 + jdiv(8 - gm, 6);
    return { gy: gy, gm: gm, gd: gd };
  }

  function j2d(jy, jm, jd) {
    var r = jalCal(jy);
    return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - jdiv(jm, 7) * (jm - 7) + jd - 1;
  }

  function d2j(jdn) {
    var gy = d2g(jdn).gy;
    var jy = gy - 621;
    var r = jalCal(jy);
    var jdn1f = g2d(gy, 3, r.march);
    var k = jdn - jdn1f;
    var jm, jd;
    if (k >= 0) {
      if (k <= 185) { jm = 1 + jdiv(k, 31); jd = jmod(k, 31) + 1; return { jy: jy, jm: jm, jd: jd }; }
      k -= 186;
    } else {
      jy -= 1;
      k += 179;
      if (r.leap === 1) k += 1;
    }
    jm = 7 + jdiv(k, 30);
    jd = jmod(k, 30) + 1;
    return { jy: jy, jm: jm, jd: jd };
  }

  function toJalaali(gy, gm, gd) { return d2j(g2d(gy, gm, gd)); }
  function fromJalaali(jy, jm, jd) { return d2g(j2d(jy, jm, jd)); }
  function isLeapJalaali(jy) { return jalCal(jy).leap === 0; }

  /* ---------------- number / money formatting ---------------- */

  var FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

  function toFaDigits(s) {
    return String(s).replace(/[0-9]/g, function (c) { return FA_DIGITS.charAt(Number(c)); });
  }

  function groupThousands(intPart, sep) {
    var neg = intPart.charAt(0) === '-';
    var digits = neg ? intPart.slice(1) : intPart;
    var out = '';
    while (digits.length > 3) {
      out = sep + digits.slice(digits.length - 3) + out;
      digits = digits.slice(0, digits.length - 3);
    }
    return (neg ? '-' : '') + digits + out;
  }

  /* formatNum(1234567.5,'en',2) = "1,234,567.50"; fa uses Persian digits,
     thousands ٬ and decimal ٫. decimals defaults to 0. */
  function formatNum(n, lang, decimals) {
    var dec = (typeof decimals === 'number' && isFinite(decimals)) ? Math.max(0, Math.round(decimals)) : 0;
    var num = Number(n);
    if (!isFinite(num)) num = 0;
    var fixed = Math.abs(num).toFixed(dec);
    var parts = fixed.split('.');
    var isFa = lang === 'fa';
    var grouped = groupThousands(parts[0], isFa ? '٬' : ',');
    var out = (num < 0 && Number(fixed) !== 0 ? '-' : '') + grouped;
    if (dec > 0) out += (isFa ? '٫' : '.') + parts[1];
    return isFa ? toFaDigits(out) : out;
  }

  /*
   * formatMoney(999,'USD','en') = "$9.99"; (999,'USD','fa') = "۹٫۹۹ $";
   * (150000,'IRT','fa') = "۱۵۰٬۰۰۰ تومان"; (5000,'JPY','en') = "¥5,000".
   * Latin symbols prefix in English; Arabic-script symbols (AED/SAR/IRR/IRT)
   * and everything in Persian suffix after the amount. Negative: "-$9.99".
   */
  function formatMoney(minor, code, lang) {
    var cur = currencyByCode(code) || { code: code || 'USD', symbol: code || '$', decimals: 2 };
    var value = Math.round(Number(minor));
    if (!isFinite(value)) value = 0;
    var neg = value < 0;
    var amount = formatNum(Math.abs(value) / Math.pow(10, cur.decimals), lang, cur.decimals);
    var arabicSymbol = /[\u0600-\u06FF]/.test(cur.symbol);
    var body;
    if (lang === 'fa' || arabicSymbol) body = amount + ' ' + cur.symbol;
    else body = cur.symbol + amount;
    return (neg ? '-' : '') + body;
  }

  /* Plain editable string: minorToInput(999,'USD') = "9.99", (5000,'JPY') = "5000". */
  function minorToInput(minor, code) {
    var cur = currencyByCode(code) || { decimals: 2 };
    var value = Math.round(Number(minor));
    if (!isFinite(value)) value = 0;
    return (value / Math.pow(10, cur.decimals)).toFixed(cur.decimals);
  }

  /*
   * Legacy lenient parser, kept for compatibility: accepts currency symbols /
   * letters around the number and rounds extra decimals
   * (parseAmountToMinor('9.999','USD') = 1000). New UI code should use the
   * strict parseAmountInput below, which rejects ambiguous input instead of
   * silently changing the amount. Strict-parseable input goes through the
   * strict path first so e.g. '12,34' USD is 1234 (decimal comma), not 123400.
   */
  function parseAmountToMinor(str, code) {
    if (str === null || str === undefined) return null;
    var strict = parseAmountInput(str, code);
    if (strict.ok) return strict.minor;
    var cur = currencyByCode(code) || { decimals: 2 };
    var s = String(str);
    s = s.replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); });
    s = s.replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); });
    s = s.replace(/\u066B/g, '.');           /* Arabic decimal separator */
    s = s.replace(/[\u066C,\s'\u2019]/g, ''); /* thousands separators */
    s = s.replace(/[^0-9.\-]/g, '');         /* drop currency symbols / letters */
    if (!s || s === '.' || s === '-') return null;
    if (s.charAt(0) === '-') return null;     /* amounts are never negative here */
    s = s.replace(/-/g, '');
    var dot = s.lastIndexOf('.');
    if (dot !== -1) {
      s = s.slice(0, dot).replace(/\./g, '') + '.' + s.slice(dot + 1);
    }
    if (!/^\d*(\.\d*)?$/.test(s) || s === '' || s === '.') return null;
    var value = parseFloat(s);
    if (!isFinite(value) || value < 0) return null;
    var minor = Math.round(value * Math.pow(10, cur.decimals));
    return minor > 1000000000000000 ? null : minor;
  }

  /* ---------------- misc ---------------- */

  var uidCounter = 0;
  function uid() {
    uidCounter = (uidCounter + 1) % 46656;
    return 's' + Date.now().toString(36) + uidCounter.toString(36) +
      Math.floor(Math.random() * 1679616).toString(36);
  }

  var PALETTE = ['#0EA5B7', '#2563EB', '#7C3AED', '#DB2777', '#EA580C', '#16A34A',
    '#CA8A04', '#0891B2', '#4F46E5', '#BE185D', '#059669', '#B45309',
    '#0369A1', '#9333EA', '#DC2626', '#0F766E'];

  function colorForName(name) {
    var s = String(name || '?');
    var h = 0;
    for (var i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }

  /* overdue | today | soon (within 7 days) | later */
  function dueState(sub, today) {
    if (!sub || !parseISO(sub.nextDate)) return 'later';
    var d = daysBetween(today || todayISO(), sub.nextDate);
    if (isNaN(d)) return 'later';
    if (d < 0) return 'overdue';
    if (d === 0) return 'today';
    if (d <= 7) return 'soon';
    return 'later';
  }

  var STATUS_ORDER = { active: 0, paused: 1, cancelled: 2, archived: 3 };

  /*
   * Returns a NEW sorted array. Modes: 'nextDate' (default; active first, then
   * soonest due), 'name', 'amountDesc', 'amountAsc', 'monthlyDesc',
   * 'newest' / 'createdAt', 'oldest'. Unknown mode falls back to 'nextDate'.
   */
  function sortSubs(subs, mode, today) {
    var arr = Array.isArray(subs) ? subs.slice() : [];
    var t = today || todayISO();
    function byName(a, b) {
      return String(a.name || '').toLowerCase() < String(b.name || '').toLowerCase() ? -1 :
        (String(a.name || '').toLowerCase() > String(b.name || '').toLowerCase() ? 1 : 0);
    }
    arr.sort(function (a, b) {
      switch (mode) {
        case 'name': return byName(a, b);
        case 'amountDesc': return amountOf(b) - amountOf(a) || byName(a, b);
        case 'amountAsc': return amountOf(a) - amountOf(b) || byName(a, b);
        case 'monthlyDesc': return monthlyMinor(b) - monthlyMinor(a) || byName(a, b);
        case 'newest':
        case 'createdAt':
          return String(b.createdAt || '') < String(a.createdAt || '') ? -1 :
            (String(b.createdAt || '') > String(a.createdAt || '') ? 1 : byName(a, b));
        case 'oldest':
          return String(a.createdAt || '') < String(b.createdAt || '') ? -1 :
            (String(a.createdAt || '') > String(b.createdAt || '') ? 1 : byName(a, b));
        default: { /* nextDate */
          var sa = STATUS_ORDER[a.status] !== undefined ? STATUS_ORDER[a.status] : 0;
          var sb = STATUS_ORDER[b.status] !== undefined ? STATUS_ORDER[b.status] : 0;
          if (sa !== sb) return sa - sb;
          var da = parseISO(a.nextDate) ? daysBetween(t, a.nextDate) : 999999;
          var db = parseISO(b.nextDate) ? daysBetween(t, b.nextDate) : 999999;
          return da - db || byName(a, b);
        }
      }
    });
    return arr;
  }

  /* Returns array of i18n error keys; empty = valid. */
  function validateSub(sub) {
    var errors = [];
    if (!sub || typeof sub !== 'object') return ['err_name_required', 'err_amount_positive', 'err_next_date_invalid'];
    if (!sub.name || !String(sub.name).trim()) errors.push('err_name_required');
    var amt = Number(sub.amountMinor);
    if (!isFinite(amt) || Math.round(amt) <= 0) errors.push('err_amount_positive');
    if (!currencyByCode(sub.currency)) errors.push('err_currency_invalid');
    if (FREQUENCIES.indexOf(sub.freqType) === -1) errors.push('err_freq_invalid');
    if (sub.freqType === 'custom') {
      var cd = Math.round(Number(sub.customDays));
      if (!isFinite(cd) || cd < 1 || cd > 3650) errors.push('err_custom_days');
    }
    if (!parseISO(sub.nextDate)) errors.push('err_next_date_invalid');
    if (sub.category !== undefined && sub.category !== null && sub.category !== '' &&
        CATEGORIES.indexOf(sub.category) === -1 &&
        !(sub.customCategory === true)) {
      /* custom category names are allowed as free strings */
    }
    if (sub.type && TYPES.indexOf(sub.type) === -1) errors.push('err_type_invalid');
    if (sub.status && STATUSES.indexOf(sub.status) === -1) errors.push('err_status_invalid');
    if (sub.isTrial) {
      if (sub.trialStart && !parseISO(sub.trialStart)) errors.push('err_trial_dates');
      else if (sub.trialEnd && !parseISO(sub.trialEnd)) errors.push('err_trial_dates');
      else if (sub.trialStart && sub.trialEnd && daysBetween(sub.trialStart, sub.trialEnd) < 0) {
        errors.push('err_trial_dates');
      }
    }
    if (Array.isArray(sub.reminderDays)) {
      for (var i = 0; i < sub.reminderDays.length; i++) {
        var r = Number(sub.reminderDays[i]);
        if (!isFinite(r) || r < 0 || r > 60) { errors.push('err_reminder_invalid'); break; }
      }
    }
    return errors;
  }

  /*
   * Dashboard insights: [{key, params}] with i18n keys insight_*.
   * Money params are raw {amountMinor, currency} so UI formats with lang;
   * insight_monthly_total / insight_annual_total also carry formatted-ready
   * amountMinor for the dominant currency. At most 8, most urgent first.
   */
  function insights(state, today) {
    var out = [];
    var subs = (state && Array.isArray(state.subs)) ? state.subs : [];
    var t = today || todayISO();
    var active = subs.filter(function (s) { return s && (!s.status || s.status === 'active'); });
    var paused = subs.filter(function (s) { return s && s.status === 'paused'; });

    if (active.length === 0) {
      out.push({ key: 'insight_no_active', params: {} });
      if (paused.length) out.push({ key: 'insight_paused', params: { n: paused.length } });
      return out;
    }

    var overdue = 0, dueSoon = 0;
    active.forEach(function (s) {
      var st = dueState(s, t);
      if (st === 'overdue') overdue++;
      else if (st === 'today' || st === 'soon') dueSoon++;
    });
    if (overdue > 0) out.push({ key: 'insight_overdue', params: { n: overdue } });
    if (dueSoon > 0) out.push({ key: 'insight_due_soon', params: { n: dueSoon } });

    active.forEach(function (s) {
      if (s.isTrial && parseISO(s.trialEnd)) {
        var d = daysBetween(t, s.trialEnd);
        if (d >= 0 && d <= 7) {
          out.push({ key: 'insight_trial_ending', params: { name: s.name || '', days: d } });
        }
      }
    });

    var totals = totalsByCurrency(active);
    var codes = Object.keys(totals);
    var mainCode = null;
    codes.forEach(function (c) {
      if (!mainCode || totals[c].monthly > totals[mainCode].monthly) mainCode = c;
    });
    if (mainCode) {
      out.push({ key: 'insight_monthly_total', params: {
        amountMinor: totals[mainCode].monthly, currency: mainCode, count: totals[mainCode].count } });
      out.push({ key: 'insight_annual_total', params: {
        amountMinor: totals[mainCode].annual, currency: mainCode, count: totals[mainCode].count } });
    }

    var top = null;
    active.forEach(function (s) {
      if (!top || monthlyMinor(s) > monthlyMinor(top)) top = s;
    });
    if (top && active.length > 1) {
      out.push({ key: 'insight_most_expensive', params: {
        name: top.name || '', amountMinor: monthlyMinor(top), currency: top.currency || 'USD' } });
    }

    if (mainCode && totals[mainCode].monthly > 0) {
      var byCat = {};
      active.forEach(function (s) {
        if ((s.currency || 'USD') !== mainCode) return;
        var cat = s.category || 'other';
        byCat[cat] = (byCat[cat] || 0) + monthlyMinor(s);
      });
      var topCat = null;
      Object.keys(byCat).forEach(function (c) {
        if (!topCat || byCat[c] > byCat[topCat]) topCat = c;
      });
      if (topCat) {
        out.push({ key: 'insight_category_top', params: {
          category: topCat,
          amountMinor: byCat[topCat], currency: mainCode,
          percent: Math.round(byCat[topCat] * 100 / totals[mainCode].monthly) } });
      }
    }

    if (paused.length) {
      var saving = 0, savingCode = paused[0].currency || 'USD';
      paused.forEach(function (s) {
        if ((s.currency || 'USD') === savingCode) saving += monthlyMinor(s);
      });
      out.push({ key: 'insight_paused', params: { n: paused.length } });
      if (saving > 0) {
        out.push({ key: 'insight_saving_paused', params: { amountMinor: saving, currency: savingCode } });
      }
    }

    return out.slice(0, 8);
  }

  /* ================= v1.1: sanitize / backup / scheduling / analytics =================
   * Data shape v2 (localStorage + backup `data`):
   *   { version:2, subs:[], payments:[], settings:{}, customCategories:[] }
   * v1.0 state (version:1, settings.calendar 'greg'|'jalali', payments with
   * `notes`, customCategories as strings) migrates losslessly: every v1.0
   * field is preserved, calendar 'greg' normalizes to 'gregorian', subs gain
   * anchorDay (derived from nextDate when absent). Unknown extra fields on
   * subs/payments/settings/state are preserved when primitive or an array of
   * primitives (forward compatibility); nested objects and the dangerous keys
   * __proto__/constructor/prototype are dropped.
   */

  var STATE_VERSION = 2;
  var BACKUP_VERSION = 2;
  var MAX_MINOR = 1000000000000000;       /* 10^15, clamp for stored amounts */
  var MAX_PARSE_MINOR = 10000000000000;   /* 10^13, reject typed amounts above */
  var MAX_BACKUP_CHARS = 5 * 1024 * 1024;
  var MAX_SUBS = 5000;
  var MAX_PAYMENTS = 20000;

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isDangerousKey(k) {
    return k === '__proto__' || k === 'constructor' || k === 'prototype';
  }
  /* Assign even '__proto__' as a plain own property (category names etc.). */
  function setOwn(obj, k, v) {
    if (k === '__proto__') {
      Object.defineProperty(obj, k, { value: v, enumerable: true, writable: true, configurable: true });
    } else obj[k] = v;
  }
  function copyExtras(src, dst, known) {
    for (var k in src) {
      if (!hasOwn(src, k) || isDangerousKey(k) || known.indexOf(k) !== -1) continue;
      var v = src[k];
      if (typeof v === 'string') dst[k] = v.slice(0, 5000);
      else if (typeof v === 'boolean' || v === null) dst[k] = v;
      else if (typeof v === 'number' && isFinite(v)) dst[k] = v;
      else if (Array.isArray(v) && v.length <= 100) {
        var okArr = true, copy = [];
        for (var i = 0; i < v.length; i++) {
          var e = v[i];
          if (typeof e === 'string') copy.push(e.slice(0, 500));
          else if (typeof e === 'boolean' || e === null ||
                   (typeof e === 'number' && isFinite(e))) copy.push(e);
          else { okArr = false; break; }
        }
        if (okArr) dst[k] = copy;
      }
      /* nested objects are dropped: they cannot be trusted from a backup */
    }
  }

  function makeCtx() {
    return {
      repaired: 0,
      warnings: [],
      warn: function (code) {
        if (this.warnings.indexOf(code) === -1) this.warnings.push(code);
      },
      repair: function (code) { this.repaired++; this.warn(code); }
    };
  }

  function defaultSettings() {
    return { lang: 'en', calendar: 'gregorian', currency: 'USD', theme: 'system',
      notifEnabled: true, notifTime: '09:00', profileName: '',
      onboarded: false, sampleLoaded: false };
  }
  function defaultStateV2() {
    return { version: 2, subs: [], payments: [], settings: defaultSettings(),
      customCategories: [] };
  }

  function coerceBool(v) { return v === true || v === 1 || v === 'true'; }

  function sanitizeSettings(raw, ctx) {
    var s = defaultSettings();
    if (!isPlainObject(raw)) {
      if (raw !== undefined) ctx.repair('settings_invalid');
      return s;
    }
    if (hasOwn(raw, 'lang')) {
      var lang = typeof raw.lang === 'string' ? raw.lang.toLowerCase().slice(0, 2) : '';
      if (lang === 'fa' || lang === 'en') s.lang = lang;
      else ctx.repair('invalid_lang');
    }
    if (hasOwn(raw, 'calendar')) {
      if (raw.calendar === 'jalali') s.calendar = 'jalali';
      else if (raw.calendar === 'greg' || raw.calendar === 'gregorian') s.calendar = 'gregorian';
      else ctx.repair('invalid_calendar');
    }
    if (hasOwn(raw, 'currency')) {
      var code = typeof raw.currency === 'string' ? raw.currency.toUpperCase() : '';
      if (currencyByCode(code)) s.currency = code;
      else ctx.repair('invalid_currency');
    }
    if (hasOwn(raw, 'theme')) {
      if (raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'system') s.theme = raw.theme;
      else ctx.repair('invalid_theme');
    }
    if (hasOwn(raw, 'notifEnabled')) {
      if (typeof raw.notifEnabled === 'boolean') s.notifEnabled = raw.notifEnabled;
      else { s.notifEnabled = coerceBool(raw.notifEnabled); ctx.repair('invalid_notif_enabled'); }
    }
    if (hasOwn(raw, 'notifTime')) {
      var m = typeof raw.notifTime === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(raw.notifTime.trim()) : null;
      if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59) {
        s.notifTime = pad2(Number(m[1])) + ':' + m[2];
        if (s.notifTime !== raw.notifTime) ctx.repair('notif_time_normalized');
      } else ctx.repair('invalid_notif_time');
    }
    if (hasOwn(raw, 'profileName')) {
      if (typeof raw.profileName === 'string') {
        s.profileName = raw.profileName.slice(0, 60);
        if (raw.profileName.length > 60) ctx.repair('profile_name_truncated');
      } else ctx.repair('invalid_profile_name');
    }
    ['onboarded', 'sampleLoaded'].forEach(function (k) {
      if (hasOwn(raw, k)) {
        if (typeof raw[k] === 'boolean') s[k] = raw[k];
        else { s[k] = coerceBool(raw[k]); ctx.repair('invalid_' + k); }
      }
    });
    copyExtras(raw, s, ['lang', 'calendar', 'currency', 'theme', 'notifEnabled',
      'notifTime', 'profileName', 'onboarded', 'sampleLoaded']);
    return s;
  }

  /* Numeric amount or null. Booleans / empty strings / objects are invalid. */
  function amountValue(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return Number(v);
    return null;
  }
  function cleanString(v, max) {
    return typeof v === 'string' ? v.slice(0, max) : null;
  }
  function validWebsite(v) {
    if (typeof v !== 'string') return '';
    var w = v.trim().slice(0, 500);
    if (!/^https?:\/\/[^\s\/$.?#][^\s]*$/i.test(w)) return '';
    return w;
  }
  function cleanReminderDays(raw, ctx) {
    if (raw === undefined) return [3, 1];
    if (!Array.isArray(raw)) { ctx.repair('invalid_reminder_days'); return [3, 1]; }
    var out = [], bad = false;
    raw.forEach(function (r) {
      var n = Number(r);
      if (typeof r === 'boolean' || !isFinite(n) || Math.round(n) !== n || n < 0 || n > 60) bad = true;
      else if (out.indexOf(n) === -1) out.push(n);
      else bad = true; /* duplicate */
    });
    out.sort(function (a, b) { return b - a; });
    if (bad) ctx.repair('invalid_reminder_days');
    return out;
  }
  function freshId(seen) {
    var id = uid(), guard = 0;
    while (seen[id] && guard++ < 100) id = uid();
    return id;
  }

  var SUB_KNOWN = ['id', 'name', 'amountMinor', 'currency', 'freqType', 'customDays',
    'nextDate', 'anchorDay', 'category', 'type', 'status', 'isTrial', 'trialStart',
    'trialEnd', 'paymentLabel', 'website', 'notes', 'reminderDays', 'color',
    'createdAt', 'sample'];

  function sanitizeSub(raw, ctx, settings, seenIds, idRemap) {
    if (!isPlainObject(raw)) { ctx.warn('sub_dropped'); return null; }
    var name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) { ctx.warn('sub_dropped_name'); return null; }
    if (name.length > 120) { name = name.slice(0, 120); ctx.repair('name_truncated'); }

    var amt = amountValue(raw.amountMinor);
    if (amt === null || amt < 0) { ctx.warn('sub_dropped_amount'); return null; }
    amt = Math.round(amt);
    if (amt > MAX_MINOR) { amt = MAX_MINOR; ctx.repair('amount_clamped'); }

    var nextDate = parseISO(raw.nextDate) ? raw.nextDate.trim() : null;
    if (!nextDate && parseISO(raw.trialEnd)) {
      nextDate = raw.trialEnd.trim();
      ctx.repair('next_date_from_trial_end');
    }
    if (!nextDate) { ctx.warn('sub_dropped_date'); return null; }

    /* id: keep first occurrence; later duplicates / unsafe ids regenerate.
       Payments pointing at a regenerated unsafe id are remapped; payments
       pointing at a duplicated id stay with the first sub (ambiguous). */
    var rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
    var id;
    if (rawId && /^[A-Za-z0-9._:\-]{1,128}$/.test(rawId) && !seenIds[rawId]) {
      id = rawId;
    } else {
      id = freshId(seenIds);
      if (rawId && seenIds[rawId]) ctx.repair('duplicate_sub_id');
      else ctx.repair('id_regenerated');
      if (rawId && !seenIds[rawId] && !hasOwn(idRemap, rawId)) idRemap[rawId] = id;
    }
    seenIds[id] = true;

    var freq = raw.freqType, freqBad = FREQUENCIES.indexOf(freq) === -1;
    if (freqBad) { freq = 'monthly'; ctx.repair('invalid_freq'); }

    var status;
    if (!hasOwn(raw, 'status') || raw.status === undefined) status = 'active';
    else if (STATUSES.indexOf(raw.status) !== -1) status = raw.status;
    else { status = 'paused'; ctx.repair('invalid_status'); }
    if (freqBad && status === 'active') status = 'paused'; /* no surprise reminders */

    var currency = typeof raw.currency === 'string' ? raw.currency.toUpperCase() : '';
    if (!currencyByCode(currency)) {
      currency = settings.currency;
      if (hasOwn(raw, 'currency')) ctx.repair('invalid_currency');
    }

    var customDays = Math.round(Number(raw.customDays));
    if (!isFinite(customDays) || customDays < 1 || customDays > 3650) {
      customDays = 30;
      if (hasOwn(raw, 'customDays') && (freq === 'custom' || raw.customDays !== undefined)) {
        ctx.repair('invalid_custom_days');
      }
    }

    var anchorDay = validAnchorDay(raw.anchorDay);
    if (!anchorDay) {
      anchorDay = parseISO(nextDate).d;
      if (hasOwn(raw, 'anchorDay') && raw.anchorDay !== undefined) ctx.repair('invalid_anchor_day');
    }

    var category = typeof raw.category === 'string' ? raw.category.trim().slice(0, 60) : '';
    if (!category) {
      category = 'other';
      if (hasOwn(raw, 'category') && raw.category !== '' && raw.category !== undefined) {
        ctx.repair('invalid_category');
      }
    }
    var type = TYPES.indexOf(raw.type) !== -1 ? raw.type : 'custom';
    if (type !== raw.type && hasOwn(raw, 'type') && raw.type !== undefined) ctx.repair('invalid_type');

    var isTrial = coerceBool(raw.isTrial);
    var trialStart = parseISO(raw.trialStart) ? raw.trialStart.trim() : '';
    var trialEnd = parseISO(raw.trialEnd) ? raw.trialEnd.trim() : '';
    if ((raw.trialStart && !trialStart) || (raw.trialEnd && !trialEnd)) ctx.repair('invalid_trial_dates');
    if (isTrial && !trialEnd) { isTrial = false; ctx.repair('trial_without_end'); }
    if (trialStart && trialEnd && daysBetween(trialStart, trialEnd) < 0) {
      trialStart = ''; ctx.repair('invalid_trial_dates');
    }

    var paymentLabel = cleanString(raw.paymentLabel, 120);
    if (paymentLabel === null) {
      paymentLabel = '';
      if (hasOwn(raw, 'paymentLabel') && raw.paymentLabel !== undefined) ctx.repair('invalid_payment_label');
    }
    var website = validWebsite(raw.website);
    if (!website && typeof raw.website === 'string' && raw.website.trim() !== '') {
      ctx.repair('invalid_website');
    }
    var notes = cleanString(raw.notes, 2000);
    if (notes === null) {
      notes = '';
      if (hasOwn(raw, 'notes') && raw.notes !== undefined) ctx.repair('invalid_notes');
    }
    var color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color)
      ? raw.color : colorForName(name);
    if (color !== raw.color && hasOwn(raw, 'color') && raw.color !== undefined) {
      ctx.repair('invalid_color');
    }
    var createdAt = '';
    if (typeof raw.createdAt === 'string' && raw.createdAt.length <= 40 &&
        isFinite(Date.parse(raw.createdAt))) createdAt = raw.createdAt;
    else if (hasOwn(raw, 'createdAt') && raw.createdAt) ctx.repair('invalid_created_at');

    var sub = {
      id: id, name: name, amountMinor: amt, currency: currency, freqType: freq,
      customDays: customDays, nextDate: nextDate, anchorDay: anchorDay,
      category: category, type: type, status: status, isTrial: isTrial,
      trialStart: trialStart, trialEnd: trialEnd, paymentLabel: paymentLabel,
      website: website, notes: notes,
      reminderDays: cleanReminderDays(raw.reminderDays, ctx),
      color: color, createdAt: createdAt
    };
    if (hasOwn(raw, 'sample')) {
      sub.sample = raw.sample === true;
      if (typeof raw.sample !== 'boolean') ctx.repair('invalid_sample_flag');
    }
    copyExtras(raw, sub, SUB_KNOWN);
    return sub;
  }

  var PAYMENT_KNOWN = ['id', 'subId', 'amountMinor', 'currency', 'date', 'dueDate',
    'status', 'notes', 'note'];

  function sanitizePayment(raw, ctx, subById, idRemap, seenIds) {
    if (!isPlainObject(raw)) { ctx.warn('payment_dropped'); return null; }
    var subId = typeof raw.subId === 'string' ? raw.subId.trim() : '';
    if (hasOwn(idRemap, subId)) subId = idRemap[subId];
    var sub = subById[subId];
    if (!sub) { ctx.warn('payment_orphan'); return null; }
    var amt = amountValue(raw.amountMinor);
    if (amt === null || amt < 0) { ctx.warn('payment_dropped_amount'); return null; }
    amt = Math.round(amt);
    if (amt > MAX_MINOR) { amt = MAX_MINOR; ctx.repair('amount_clamped'); }
    if (!parseISO(raw.date)) { ctx.warn('payment_dropped_date'); return null; }

    var rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
    var id;
    if (rawId && /^[A-Za-z0-9._:\-]{1,128}$/.test(rawId) && !seenIds[rawId]) id = rawId;
    else {
      id = freshId(seenIds);
      ctx.repair(rawId && seenIds[rawId] ? 'duplicate_payment_id' : 'id_regenerated');
    }
    seenIds[id] = true;

    var currency = typeof raw.currency === 'string' ? raw.currency.toUpperCase() : '';
    if (!currencyByCode(currency)) {
      currency = sub.currency;
      if (hasOwn(raw, 'currency') && raw.currency !== undefined) ctx.repair('invalid_currency');
    }
    var status = PAYMENT_STATUSES.indexOf(raw.status) !== -1 ? raw.status : 'paid';
    if (status !== raw.status && hasOwn(raw, 'status') && raw.status !== undefined) {
      ctx.repair('invalid_payment_status');
    }
    var notes = cleanString(raw.notes, 500);
    var note = cleanString(raw.note, 500);
    if (notes === null) notes = note || '';
    var payment = {
      id: id, subId: subId, amountMinor: amt, currency: currency,
      date: raw.date.trim(), status: status, notes: notes
    };
    if (hasOwn(raw, 'dueDate') && raw.dueDate !== '' && raw.dueDate !== undefined &&
        raw.dueDate !== null) {
      /* A corrupt dueDate is removed, the payment history itself is kept. */
      if (parseISO(raw.dueDate)) payment.dueDate = raw.dueDate.trim();
      else ctx.repair('invalid_due_date');
    }
    if (note !== null) payment.note = note;
    copyExtras(raw, payment, PAYMENT_KNOWN);
    return payment;
  }

  function sanitizeCustomCategories(raw, ctx, subs) {
    var out = [];
    if (raw !== undefined && !Array.isArray(raw)) ctx.repair('invalid_custom_categories');
    if (Array.isArray(raw)) {
      raw.forEach(function (c) {
        var name = typeof c === 'string' ? c
          : (isPlainObject(c) && typeof c.name === 'string' ? c.name : null);
        if (name === null) { ctx.repair('invalid_custom_categories'); return; }
        name = name.trim().slice(0, 40);
        if (!name) { ctx.repair('invalid_custom_categories'); return; }
        if (out.indexOf(name) === -1 && out.length < 50) out.push(name);
        else if (out.length >= 50) ctx.warn('custom_categories_truncated');
      });
    }
    /* Keep custom categories actually used by subs selectable in the UI. */
    subs.forEach(function (s) {
      if (CATEGORIES.indexOf(s.category) === -1 && out.indexOf(s.category) === -1 &&
          out.length < 50) out.push(s.category.slice(0, 40));
    });
    return out;
  }

  /*
   * sanitizeState(raw) -> { state, report }
   * Never throws for any input (null, string, array, corrupt JSON, backup
   * wrapper). Repairs what it safely can, drops records that cannot be
   * trusted (no name, negative/non-finite amount, no usable date, orphan
   * payment), and reports { migratedFrom, repaired, droppedSubs,
   * droppedPayments, warnings:[codes] }. `repaired` counts individual field
   * repairs; migration normalizations (version bump, 'greg'->'gregorian',
   * derived anchorDay) are not counted as repairs.
   */
  function sanitizeState(rawInput) {
    var ctx = makeCtx();
    var droppedSubs = 0, droppedPayments = 0, migratedFrom = null;
    try {
      var raw = rawInput;
      if (typeof raw === 'string') {
        if (raw.trim() === '') { ctx.warn('state_empty'); raw = null; }
        else {
          try { raw = JSON.parse(raw); }
          catch (e) { ctx.warn('state_not_json'); raw = null; }
        }
      }
      if (isPlainObject(raw) && !Array.isArray(raw.subs) &&
          (isPlainObject(raw.state) || isPlainObject(raw.data))) {
        var wv = typeof raw.backupVersion === 'number' ? raw.backupVersion
          : (typeof raw.version === 'number' ? raw.version : null);
        migratedFrom = wv === 2 ? null : wv;
        raw = isPlainObject(raw.data) ? raw.data : raw.state;
      }
      if (!isPlainObject(raw)) {
        if (raw !== null && raw !== undefined) ctx.warn('state_not_object');
        return { state: defaultStateV2(), report: { migratedFrom: null,
          repaired: ctx.repaired, droppedSubs: 0, droppedPayments: 0,
          warnings: ctx.warnings } };
      }
      if (migratedFrom === null) {
        if (typeof raw.version === 'number' && isFinite(raw.version)) {
          migratedFrom = raw.version === 2 ? null : raw.version;
        } else if (hasOwn(raw, 'subs') || hasOwn(raw, 'settings')) migratedFrom = 1;
      }

      var settings = sanitizeSettings(raw.settings, ctx);

      var subsRaw = raw.subs;
      if (!Array.isArray(subsRaw)) {
        if (subsRaw !== undefined) ctx.repair('subs_not_array');
        subsRaw = [];
      }
      if (subsRaw.length > MAX_SUBS) {
        droppedSubs += subsRaw.length - MAX_SUBS;
        ctx.warn('subs_truncated');
        subsRaw = subsRaw.slice(0, MAX_SUBS);
      }
      var subs = [], seenSubIds = Object.create(null), idRemap = Object.create(null);
      var subById = Object.create(null);
      subsRaw.forEach(function (r) {
        var sub = sanitizeSub(r, ctx, settings, seenSubIds, idRemap);
        if (sub) { subs.push(sub); subById[sub.id] = sub; }
        else droppedSubs++;
      });

      var customCategories = sanitizeCustomCategories(raw.customCategories, ctx, subs);

      var paysRaw = raw.payments;
      if (!Array.isArray(paysRaw)) {
        if (paysRaw !== undefined) ctx.repair('payments_not_array');
        paysRaw = [];
      }
      if (paysRaw.length > MAX_PAYMENTS) {
        droppedPayments += paysRaw.length - MAX_PAYMENTS;
        ctx.warn('payments_truncated');
        paysRaw = paysRaw.slice(0, MAX_PAYMENTS);
      }
      var payments = [], seenPayIds = Object.create(null);
      paysRaw.forEach(function (r) {
        var p = sanitizePayment(r, ctx, subById, idRemap, seenPayIds);
        if (p) payments.push(p);
        else droppedPayments++;
      });

      var state = { version: 2, subs: subs, payments: payments,
        settings: settings, customCategories: customCategories };
      copyExtras(raw, state, ['version', 'subs', 'payments', 'settings',
        'customCategories', 'app', 'backupVersion', 'exportedAt', 'state', 'data']);
      return { state: state, report: { migratedFrom: migratedFrom,
        repaired: ctx.repaired, droppedSubs: droppedSubs,
        droppedPayments: droppedPayments, warnings: ctx.warnings } };
    } catch (e) {
      ctx.warn('sanitize_failed');
      return { state: defaultStateV2(), report: { migratedFrom: migratedFrom,
        repaired: ctx.repaired, droppedSubs: droppedSubs,
        droppedPayments: droppedPayments, warnings: ctx.warnings } };
    }
  }

  /* ---------------- backup export / import ---------------- */

  function makeBackup(state, exportedAt) {
    var clean = sanitizeState(state).state;
    var exp = (typeof exportedAt === 'string' && isFinite(Date.parse(exportedAt)))
      ? exportedAt : new Date().toISOString();
    return { app: 'SubTrack', backupVersion: BACKUP_VERSION, exportedAt: exp,
      data: JSON.parse(JSON.stringify(clean)) };
  }

  /*
   * validateBackup(input: string|object) ->
   *   { ok, errors:[codes], summary:{subs,payments,exportedAt,backupVersion,
   *     droppedSubs,droppedPayments}, state }
   * Accepts the v2 format, the v1.0 export {app,version:1,exportedAt,state}
   * and a bare v1/v2 state object. When ok, `errors` carries sanitizer
   * warning codes (records repaired/dropped during import) and summary
   * counts describe the sanitized state that would be imported.
   * Never throws; a rejected backup yields state:null so current data is
   * never touched.
   */
  function validateBackup(input) {
    var summary = { subs: 0, payments: 0, exportedAt: null, backupVersion: null,
      droppedSubs: 0, droppedPayments: 0 };
    function reject(code) {
      return { ok: false, errors: [code], summary: summary, state: null };
    }
    try {
      var obj = input;
      if (typeof obj === 'string') {
        if (obj.length > MAX_BACKUP_CHARS) return reject('backup_too_large');
        try { obj = JSON.parse(obj); }
        catch (e) { return reject('invalid_json'); }
      } else if (isPlainObject(obj)) {
        var serialized;
        try { serialized = JSON.stringify(obj); }
        catch (e2) { return reject('invalid_backup'); }
        if (serialized && serialized.length > MAX_BACKUP_CHARS) {
          return reject('backup_too_large');
        }
      }
      if (!isPlainObject(obj)) return reject('invalid_backup');
      if (hasOwn(obj, 'app') && obj.app !== 'SubTrack') return reject('app_mismatch');
      if (typeof obj.exportedAt === 'string' && isFinite(Date.parse(obj.exportedAt))) {
        summary.exportedAt = obj.exportedAt;
      }

      var bv = null, data = null;
      if (hasOwn(obj, 'backupVersion')) {
        if (typeof obj.backupVersion === 'number' && isFinite(obj.backupVersion)) {
          summary.backupVersion = obj.backupVersion;
        }
        if (obj.backupVersion !== 1 && obj.backupVersion !== 2) {
          return reject('backup_version_unknown');
        }
        bv = obj.backupVersion;
        data = isPlainObject(obj.data) ? obj.data
          : (isPlainObject(obj.state) ? obj.state : obj);
      } else if (isPlainObject(obj.data) &&
                 (obj.version === undefined || obj.version === 2)) {
        bv = 2; data = obj.data;
      } else if (isPlainObject(obj.state)) {
        if (typeof obj.version === 'number' && obj.version > 2) {
          summary.backupVersion = obj.version;
          return reject('backup_version_unknown');
        }
        bv = obj.version === 2 ? 2 : 1;
        data = obj.state;
      } else if (hasOwn(obj, 'subs')) {
        if (typeof obj.version === 'number' && obj.version > 2) {
          summary.backupVersion = obj.version;
          return reject('backup_version_unknown');
        }
        bv = obj.version === 2 ? 2 : 1;
        data = obj;
      } else {
        return reject('invalid_backup');
      }
      summary.backupVersion = bv;
      if (!isPlainObject(data) || !Array.isArray(data.subs)) {
        return reject('subs_missing');
      }
      var result = sanitizeState(data);
      summary.subs = result.state.subs.length;
      summary.payments = result.state.payments.length;
      summary.droppedSubs = result.report.droppedSubs;
      summary.droppedPayments = result.report.droppedPayments;
      return { ok: true, errors: result.report.warnings.slice(),
        summary: summary, state: result.state };
    } catch (e) {
      return reject('invalid_backup');
    }
  }

  /* ---------------- due-date scheduling ---------------- */

  /* {months:n} for month-based, {days:n} for day-based, null if invalid. */
  function freqStep(sub) {
    if (!sub) return null;
    if (hasOwn(FREQ_MONTHS, sub.freqType)) return { months: FREQ_MONTHS[sub.freqType] };
    if (hasOwn(FREQ_DAYS, sub.freqType)) return { days: FREQ_DAYS[sub.freqType] };
    if (sub.freqType === 'custom') return { days: customDaysOf(sub) };
    return null;
  }
  function anchorOf(sub, fallbackISO) {
    var a = sub ? validAnchorDay(sub.anchorDay) : null;
    if (a) return a;
    var p = (sub && parseISO(sub.nextDate)) || parseISO(fallbackISO);
    return p ? p.d : null;
  }
  /* k-th due date (k>=0); k=0 is exactly sub.nextDate, later ones anchored. */
  function occurrenceAt(sub, k) {
    if (k === 0) return sub.nextDate;
    var step = freqStep(sub);
    if (step.months) {
      return addMonthsAnchoredISO(sub.nextDate, k * step.months, anchorOf(sub));
    }
    return addDaysISO(sub.nextDate, k * step.days);
  }

  /*
   * Next due date after fromISO (default sub.nextDate), preserving anchorDay:
   * monthly Jan 31 -> Feb 28/29 -> Mar 31. Null for invalid sub/date/freq.
   */
  function advanceDue(sub, fromISO) {
    if (!sub || !freqStep(sub)) return null;
    var from = parseISO(fromISO) ? fromISO
      : (parseISO(sub.nextDate) ? sub.nextDate : null);
    if (!from) return null;
    return advanceISO(from, sub.freqType, sub.customDays, anchorOf(sub, from));
  }

  /*
   * Due dates in [startISO, endISO] as {dates, truncated}. Occurrences are
   * nextDate + k periods (k>=0); nothing before nextDate is invented, so an
   * overdue sub contributes its future cycle dates only when they fall in
   * range. Day-based cycles jump arithmetically; month-based jump by whole
   * cycles then adjust. Status is ignored (caller filters). Default limit
   * 1000, clamped 1..50000; truncated=true when more dates exist in range.
   */
  function occurrencesInRange(sub, startISO, endISO, limit) {
    var empty = { dates: [], truncated: false };
    if (!sub || !parseISO(sub.nextDate) || !parseISO(startISO) ||
        !parseISO(endISO) || !freqStep(sub)) return empty;
    if (daysBetween(startISO, endISO) < 0) return empty;
    var lim = Math.round(Number(limit));
    if (!isFinite(lim)) lim = 1000;
    lim = Math.max(1, Math.min(50000, lim));
    var step = freqStep(sub);
    var k = 0;
    if (daysBetween(sub.nextDate, startISO) > 0) {
      if (step.days) {
        k = Math.ceil(daysBetween(sub.nextDate, startISO) / step.days);
      } else {
        var pa = parseISO(sub.nextDate), ps = parseISO(startISO);
        var monthsDiff = (ps.y - pa.y) * 12 + (ps.m - pa.m);
        k = Math.max(0, Math.floor(monthsDiff / step.months) - 1);
        var guard = 0;
        while (daysBetween(occurrenceAt(sub, k), startISO) > 0 && guard++ < 10000) k++;
        while (k > 0 && daysBetween(startISO, occurrenceAt(sub, k - 1)) >= 0) k--;
      }
    }
    var dates = [];
    while (dates.length < lim) {
      var iso = occurrenceAt(sub, k);
      if (daysBetween(endISO, iso) > 0) break;
      dates.push(iso);
      k++;
    }
    var truncated = dates.length >= lim &&
      daysBetween(occurrenceAt(sub, k), endISO) >= 0;
    return { dates: dates, truncated: truncated };
  }

  /*
   * Count due dates <= today (inclusive) or < today, capped at 600.
   * Day-based cycles are computed arithmetically.
   */
  function countDue(sub, today, inclusive) {
    var none = { count: 0, capped: false };
    if (!sub || !parseISO(sub.nextDate) || !parseISO(today) || !freqStep(sub)) return none;
    var gap = daysBetween(sub.nextDate, today);
    if (gap < 0 || (!inclusive && gap === 0)) return none;
    var step = freqStep(sub), count;
    if (step.days) {
      count = inclusive ? Math.floor(gap / step.days) + 1
        : Math.floor((gap - 1) / step.days) + 1;
      return { count: Math.min(600, count), capped: count > 600 };
    }
    count = 0;
    while (count < 600) {
      var d = daysBetween(occurrenceAt(sub, count), today);
      if (inclusive ? d < 0 : d <= 0) break;
      count++;
    }
    var capped = count >= 600 &&
      (inclusive ? daysBetween(occurrenceAt(sub, 600), today) >= 0
                 : daysBetween(occurrenceAt(sub, 600), today) > 0);
    return { count: count, capped: capped };
  }

  /*
   * planPayment(sub, todayISO[, periodsWanted]) ->
   *   { periods, dueDates:[...], nextDate, overduePeriods, overdueCapped }
   * overduePeriods counts due dates <= today (due today counts as one period
   * to pay), capped at 600. Without periodsWanted, all overdue periods are
   * paid, or 1 when paying early. periodsWanted clamps to 1..600.
   * dueDates are the periods being paid, starting at sub.nextDate; nextDate
   * is the first due date after them, anchor preserved.
   */
  function planPayment(sub, todayISO, periodsWanted) {
    if (!sub || !parseISO(sub.nextDate) || !freqStep(sub)) {
      return { periods: 0, dueDates: [], nextDate: null,
        overduePeriods: 0, overdueCapped: false };
    }
    var today = parseISO(todayISO) ? todayISO : todayISO();
    var due = countDue(sub, today, true);
    var periods;
    if (periodsWanted === undefined || periodsWanted === null) {
      periods = Math.max(1, due.count);
    } else {
      periods = Math.round(Number(periodsWanted));
      if (!isFinite(periods)) periods = Math.max(1, due.count);
      periods = Math.max(1, Math.min(600, periods));
    }
    var dueDates = [];
    for (var i = 0; i < periods; i++) dueDates.push(occurrenceAt(sub, i));
    return { periods: periods, dueDates: dueDates,
      nextDate: occurrenceAt(sub, periods),
      overduePeriods: due.count, overdueCapped: due.capped };
  }

  /* ---------------- analytics ---------------- */

  /*
   * analyticsSummary(subs, payments, todayISO) -> { byCurrency, currencies }
   * Currencies are never mixed. Per currency: monthly/annual equivalents and
   * activeCount (active subs only), overdueMinor/overdueCount/
   * overduePeriods (active, nextDate < today; amount x unpaid periods,
   * periods capped at 600), forecast30/90/365 Minor+Count (occurrences in
   * (today, today+N], overdue excluded and reported separately),
   * mostExpensive top-3 active within that currency by monthly equivalent,
   * paidTotalMinor (payments with status 'paid'), categoryMonthly.
   * currencies is sorted by activeCount desc, then code (amounts are
   * never compared across currencies).
   */
  function analyticsSummary(subs, payments, todayISOArg) {
    var today = parseISO(todayISOArg) ? todayISOArg : todayISO();
    var byCurrency = {}, candidates = {};
    function bucket(code) {
      if (!byCurrency[code]) {
        byCurrency[code] = { monthlyMinor: 0, annualMinor: 0, activeCount: 0,
          overdueMinor: 0, overdueCount: 0, overduePeriods: 0,
          forecast30Minor: 0, forecast30Count: 0,
          forecast90Minor: 0, forecast90Count: 0,
          forecast365Minor: 0, forecast365Count: 0,
          mostExpensive: [], paidTotalMinor: 0, categoryMonthly: {} };
        candidates[code] = [];
      }
      return byCurrency[code];
    }
    function codeOf(c) {
      var code = typeof c === 'string' ? c.toUpperCase() : '';
      return currencyByCode(code) ? code : null;
    }
    var subCurrency = Object.create(null);
    (Array.isArray(subs) ? subs : []).forEach(function (sub) {
      if (!sub || typeof sub !== 'object') return;
      var code = codeOf(sub.currency) || 'USD';
      if (typeof sub.id === 'string') subCurrency[sub.id] = code;
      if (sub.status && sub.status !== 'active') return;
      var b = bucket(code);
      var amt = Math.max(0, amountOf(sub));
      var monthly = Math.max(0, monthlyMinor(sub));
      b.monthlyMinor += monthly;
      b.annualMinor += Math.max(0, annualMinor(sub));
      b.activeCount++;
      var cat = typeof sub.category === 'string' && sub.category ? sub.category : 'other';
      setOwn(b.categoryMonthly, cat, (hasOwn(b.categoryMonthly, cat)
        ? b.categoryMonthly[cat] : 0) + monthly);
      candidates[code].push({ id: sub.id || '', name: sub.name || '',
        monthlyMinor: monthly, amountMinor: amt, currency: code });
      if (parseISO(sub.nextDate) && daysBetween(sub.nextDate, today) > 0) {
        var periods = countDue(sub, today, false).count;
        if (periods > 0) {
          b.overdueCount++;
          b.overduePeriods += periods;
          b.overdueMinor += amt * periods;
        }
      }
      [30, 90, 365].forEach(function (n) {
        var occ = occurrencesInRange(sub, addDaysISO(today, 1),
          addDaysISO(today, n), 10000);
        b['forecast' + n + 'Minor'] += amt * occ.dates.length;
        b['forecast' + n + 'Count'] += occ.dates.length;
      });
    });
    (Array.isArray(payments) ? payments : []).forEach(function (p) {
      if (!p || typeof p !== 'object' || p.status !== 'paid') return;
      var code = codeOf(p.currency) ||
        (typeof p.subId === 'string' ? subCurrency[p.subId] : null);
      if (!code) return;
      var amt = Math.round(Number(p.amountMinor));
      if (!isFinite(amt) || amt < 0) return;
      bucket(code).paidTotalMinor += Math.min(amt, MAX_MINOR);
    });
    Object.keys(byCurrency).forEach(function (code) {
      candidates[code].sort(function (a, b2) {
        if (b2.monthlyMinor !== a.monthlyMinor) return b2.monthlyMinor - a.monthlyMinor;
        return String(a.name) < String(b2.name) ? -1 : 1;
      });
      byCurrency[code].mostExpensive = candidates[code].slice(0, 3);
    });
    var currencies = Object.keys(byCurrency).sort(function (a, b2) {
      if (byCurrency[b2].activeCount !== byCurrency[a].activeCount) {
        return byCurrency[b2].activeCount - byCurrency[a].activeCount;
      }
      return a < b2 ? -1 : 1; /* neutral tie-break: amounts never compared across currencies */
    });
    return { byCurrency: byCurrency, currencies: currencies };
  }

  /* ---------------- Jalali helpers ---------------- */

  function daysInJalaaliMonth(jy, jm) {
    jy = Math.round(Number(jy)); jm = Math.round(Number(jm));
    if (!isFinite(jy) || !isFinite(jm) || jm < 1 || jm > 12) return null;
    if (jm <= 6) return 31;
    if (jm <= 11) return 30;
    return isLeapJalaali(jy) ? 30 : 29;
  }
  /* Validated Jalali -> ISO, or null (incl. Esfand 30 in a non-leap year). */
  function jalaaliToISO(jy, jm, jd) {
    jy = Number(jy); jm = Number(jm); jd = Number(jd);
    if (Math.round(jy) !== jy || Math.round(jm) !== jm || Math.round(jd) !== jd) return null;
    if (jy < 1 || jy > 2500) return null;
    var dim = daysInJalaaliMonth(jy, jm);
    if (!dim || jd < 1 || jd > dim) return null;
    var g = fromJalaali(jy, jm, jd);
    return toISO(g.gy, g.gm, g.gd);
  }
  /* isoToJalaali('2025-03-21') -> {jy:1404,jm:1,jd:1}; also accepts (y,m,d). */
  function isoToJalaali(iso, m, d) {
    if (typeof iso === 'number') return toJalaali(iso, m, d);
    var p = parseISO(iso);
    return p ? toJalaali(p.y, p.m, p.d) : null;
  }
  function addJalaliMonths(jy, jm, delta) {
    jy = Math.round(Number(jy)); jm = Math.round(Number(jm));
    delta = Math.round(Number(delta));
    if (!isFinite(jy) || !isFinite(jm) || !isFinite(delta) || jm < 1 || jm > 12) return null;
    var total = jy * 12 + (jm - 1) + delta;
    var y = Math.floor(total / 12);
    return { jy: y, jm: total - y * 12 + 1 };
  }
  /*
   * Saturday-start month grid: { jy, jm, daysInMonth, firstWeekday
   * (0=Saturday..6=Friday, weekday of the 1st), startISO, cells[42] of
   * {iso,jy,jm,jd,inMonth} }. Null for an invalid month.
   */
  function jalaliMonthGrid(jy, jm) {
    jy = Math.round(Number(jy)); jm = Math.round(Number(jm));
    var dim = daysInJalaaliMonth(jy, jm);
    var startISO = dim ? jalaaliToISO(jy, jm, 1) : null;
    if (!startISO) return null;
    var p = parseISO(startISO);
    var utcDay = new Date(Date.UTC(p.y, p.m - 1, p.d, 12)).getUTCDay(); /* 0=Sun */
    var firstWeekday = (utcDay + 1) % 7;                                 /* 0=Sat */
    var cells = [];
    for (var i = 0; i < 42; i++) {
      var iso = addDaysISO(startISO, i - firstWeekday);
      var j = isoToJalaali(iso);
      cells.push({ iso: iso, jy: j.jy, jm: j.jm, jd: j.jd,
        inMonth: j.jy === jy && j.jm === jm });
    }
    return { jy: jy, jm: jm, daysInMonth: dim, firstWeekday: firstWeekday,
      startISO: startISO, cells: cells };
  }

  /* ---------------- strict amount parsing ---------------- */

  /*
   * parseAmountInput(str, currencyCode) -> { ok, minor, error }
   * Strict form-field parser. Accepts Persian/Arabic-Indic digits, thousands
   * separators ( , ٬ space NBSP ' ), decimal . ٫ or / (single, digits around),
   * and a decimal comma only when it is a single comma followed by 1-2 digits
   * in a currency with decimals ('12,34' USD = 1234; '1,234' USD = 123400,
   * thousands). When both '.' and ',' appear the last one is the decimal
   * separator. Thousands groups must be well-formed (1-3 then groups of 3),
   * so ambiguous input is rejected, never silently reinterpreted.
   * Errors: 'empty' | 'negative' | 'invalid_characters' | 'invalid_format' |
   * 'too_many_decimals' | 'amount_too_large' (> 10^13 minor). Extra fraction
   * digits are an error unless they are all trailing zeros ('9.990' USD ok,
   * '9.999' not); a non-zero fraction in a 0-decimal currency is an error.
   */
  function parseAmountInput(str, code) {
    function fail(error) { return { ok: false, minor: null, error: error }; }
    if (str === null || str === undefined) return fail('empty');
    var cur = currencyByCode(code) || { decimals: 2 };
    var s = String(str).trim();
    if (s === '') return fail('empty');
    s = s.replace(/[۰-۹]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); });
    s = s.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); });
    if (s.charAt(0) === '-' || s.charAt(0) === '−') return fail('negative');
    s = s.replace(/٫/g, '\u0001');        /* Arabic decimal separator */
    s = s.replace(/\//g, '\u0001');       /* informal Persian decimal slash */
    s = s.replace(/٬/g, ',');            /* Arabic thousands separator */
    s = s.replace(/[\u00A0\u202F]/g, ' ');
    if (/[^0-9.,' \u0001]/.test(s)) return fail('invalid_characters');
    if ((s.match(/\u0001/g) || []).length > 1) return fail('invalid_format');

    var decSep = null; /* '.', ',' or '\u0001' */
    var dots = (s.match(/\./g) || []).length;
    var commas = (s.match(/,/g) || []).length;
    if (s.indexOf('\u0001') !== -1) decSep = '\u0001';
    else if (dots > 0 && commas > 0) {
      decSep = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
      if ((decSep === '.' ? dots : commas) > 1) return fail('invalid_format');
    } else if (commas === 1) {
      var afterComma = s.split(',')[1].replace(/[' ]/g, '');
      if (cur.decimals > 0 && afterComma.length >= 1 && afterComma.length <= 2 &&
          /^\d+$/.test(afterComma)) decSep = ',';
    } else if (dots === 1) {
      var afterDot = s.split('.')[1].replace(/[' ]/g, '');
      var beforeDot = s.split('.')[0].replace(/[' ]/g, '');
      /* '150.000' in a 0-decimal currency is thousands, not 150.000 */
      if (!(cur.decimals === 0 && afterDot.length === 3 &&
            beforeDot.length >= 1 && beforeDot.length <= 3)) decSep = '.';
    }
    /* multiple dots/commas alone are thousands separators */

    var intPart = s, fracPart = '';
    if (decSep) {
      var idx = s.indexOf(decSep);
      intPart = s.slice(0, idx);
      fracPart = s.slice(idx + 1);
      if (!/^\d*$/.test(fracPart)) return fail('invalid_format');
    }
    if (intPart === '' && fracPart === '') return fail('invalid_format');
    var groups = intPart.split(/[.,' ]/);
    var intDigits;
    if (groups.length > 1) {
      if (!/^\d{1,3}$/.test(groups[0])) return fail('invalid_format');
      for (var i = 1; i < groups.length; i++) {
        if (!/^\d{3}$/.test(groups[i])) return fail('invalid_format');
      }
      intDigits = groups.join('');
    } else {
      if (intPart !== '' && !/^\d+$/.test(intPart)) return fail('invalid_format');
      intDigits = intPart;
    }
    if (fracPart.length > cur.decimals) {
      var extra = fracPart.slice(cur.decimals);
      if (/[^0]/.test(extra)) return fail('too_many_decimals');
      fracPart = fracPart.slice(0, cur.decimals);
    }
    while (fracPart.length < cur.decimals) fracPart += '0';
    intDigits = intDigits.replace(/^0+(?=\d)/, '');
    var minorStr = (intDigits === '' ? '0' : intDigits) + fracPart;
    minorStr = minorStr.replace(/^0+(?=\d)/, '');
    if (minorStr.length > 14 ||
        (minorStr.length === 14 && minorStr > String(MAX_PARSE_MINOR))) {
      return fail('amount_too_large');
    }
    return { ok: true, minor: Number(minorStr), error: null };
  }

  /* ---------------- text helpers ---------------- */

  function escapeHtml(s) {
    if (s === null || s === undefined) return '';
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
        "'": '&#39;' }[c];
    });
  }

  /*
   * Search normalization: lowercase, Arabic ي ك ة ى ئ أ إ آ -> Persian forms,
   * diacritics/tatweel stripped, ZWNJ/ZWJ -> space, fa/ar digits -> Latin,
   * whitespace collapsed. Apply to both query and haystack.
   */
  function normalizeSearchText(s) {
    if (s === null || s === undefined) return '';
    var out = String(s).toLowerCase();
    out = out.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه')
      .replace(/ى/g, 'ی').replace(/ئ/g, 'ی')
      .replace(/[أإآ]/g, 'ا').replace(/ؤ/g, 'و');
    out = out.replace(/[\u064B-\u0652\u0670\u0640]/g, '');
    out = out.replace(/[\u200C\u200D]/g, ' ');
    out = out.replace(/[۰-۹]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); });
    out = out.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); });
    return out.replace(/\s+/g, ' ').trim();
  }

  /* ---------------- reminder planning ---------------- */

  /*
   * reminderPlan(subs, settings, nowMillis) ->
   *   [{ key, subId, kind:'due'|'trial'|'overdue', dueISO,
   *      reminderDaysBefore, triggerMillis }] sorted by trigger, cap 200.
   * Key is stable: subId|kind|dueISO|daysBefore, so re-planning replaces
   * rather than duplicates. Triggers are at settings.notifTime LOCAL time on
   * (dueDate - reminderDays); only future triggers are returned. Empty when
   * notifications are disabled.
   *
   * Policy: active subs only; reminderDays missing -> [3,1], empty array ->
   * no reminders at all for that sub (respected). Due reminders cover the
   * next up-to-6 occurrences within 180 days. Trial-end reminders use the
   * same reminderDays (no fixed 1-day rule); when trialEnd equals a due
   * date only the trial reminder is planned for that date. Overdue subs
   * (nextDate < today, trial not still running) get no due reminders; they
   * get a weekly nudge at notifTime starting 1 day after the due date, the
   * next 4 such nudges planned ahead (so a closed app still nudges weekly,
   * never daily, and a missed morning slot moves to next week rather than
   * re-firing on every app open). reminderDaysBefore is negative for
   * overdue nudges (-1, -8, -15, ... days relative to the due date).
   */
  function reminderPlan(subs, settings, nowMillis) {
    if (!Array.isArray(subs) || !settings || !settings.notifEnabled) return [];
    var now = isFinite(Number(nowMillis)) && nowMillis !== null &&
      nowMillis !== undefined ? Number(nowMillis) : Date.now();
    var tm = typeof settings.notifTime === 'string'
      ? /^(\d{1,2}):(\d{2})$/.exec(settings.notifTime.trim()) : null;
    var hh = tm && Number(tm[1]) <= 23 ? Number(tm[1]) : 9;
    var mm = tm && Number(tm[2]) <= 59 ? Number(tm[2]) : 0;
    var nowDate = new Date(now);
    var today = toISO(nowDate.getFullYear(), nowDate.getMonth() + 1, nowDate.getDate());
    var horizon = addDaysISO(today, 180);
    var plan = [], seen = Object.create(null);

    function add(sub, kind, dueISO, daysBefore, triggerDateISO) {
      var p = parseISO(triggerDateISO);
      if (!p) return;
      var trigger = new Date(p.y, p.m - 1, p.d, hh, mm, 0, 0).getTime();
      if (trigger <= now) return;
      var key = sub.id + '|' + kind + '|' + dueISO + '|' + daysBefore;
      if (seen[key]) return;
      seen[key] = true;
      plan.push({ key: key, subId: sub.id, kind: kind, dueISO: dueISO,
        reminderDaysBefore: daysBefore, triggerMillis: trigger });
    }

    subs.forEach(function (sub) {
      if (!sub || typeof sub.id !== 'string' || !sub.id) return;
      if (sub.status && sub.status !== 'active') return;
      if (!parseISO(sub.nextDate) || !freqStep(sub)) return;
      var reminderDays;
      if (!Array.isArray(sub.reminderDays)) reminderDays = [3, 1];
      else {
        reminderDays = [];
        sub.reminderDays.forEach(function (r) {
          var n = Number(r);
          if (isFinite(n) && Math.round(n) === n && n >= 0 && n <= 60 &&
              reminderDays.indexOf(n) === -1) reminderDays.push(n);
        });
        if (reminderDays.length === 0) return; /* user turned reminders off */
      }
      var trialRunning = !!sub.isTrial && parseISO(sub.trialEnd) &&
        daysBetween(today, sub.trialEnd) >= 0;
      if (trialRunning) {
        reminderDays.forEach(function (d) {
          var triggerDate = addDaysISO(sub.trialEnd, -d);
          if (daysBetween(triggerDate, horizon) >= 0) {
            add(sub, 'trial', sub.trialEnd, d, triggerDate);
          }
        });
      }
      if (daysBetween(today, sub.nextDate) >= 0) {
        var occ = occurrencesInRange(sub, today, horizon, 6).dates;
        occ.forEach(function (dueISO) {
          if (trialRunning && dueISO === sub.trialEnd) return;
          reminderDays.forEach(function (d) {
            add(sub, 'due', dueISO, d, addDaysISO(dueISO, -d));
          });
        });
      } else if (!trialRunning) {
        var gap = daysBetween(sub.nextDate, today); /* >= 1 */
        var k = Math.max(0, Math.ceil((gap - 1) / 7));
        var candidate = addDaysISO(sub.nextDate, 1 + 7 * k);
        var cp = parseISO(candidate);
        if (new Date(cp.y, cp.m - 1, cp.d, hh, mm, 0, 0).getTime() <= now) k++;
        for (var j = 0; j < 4; j++) {
          var offset = 1 + 7 * (k + j);
          add(sub, 'overdue', sub.nextDate, -offset,
            addDaysISO(sub.nextDate, offset));
        }
      }
    });

    plan.sort(function (a, b) {
      if (a.triggerMillis !== b.triggerMillis) return a.triggerMillis - b.triggerMillis;
      return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0);
    });
    return plan.slice(0, 200);
  }

  var STCore = {
    CURRENCIES: CURRENCIES,
    FREQUENCIES: FREQUENCIES,
    CATEGORIES: CATEGORIES,
    TYPES: TYPES,
    STATUSES: STATUSES,
    PAYMENT_STATUSES: PAYMENT_STATUSES,
    currencyByCode: currencyByCode,
    todayISO: todayISO,
    parseISO: parseISO,
    isValidISO: isValidISO,
    toISO: toISO,
    addDaysISO: addDaysISO,
    addMonthsClampedISO: addMonthsClampedISO,
    advanceISO: advanceISO,
    daysBetween: daysBetween,
    occurrencesBetween: occurrencesBetween,
    monthlyMinor: monthlyMinor,
    annualMinor: annualMinor,
    totalsByCurrency: totalsByCurrency,
    toJalaali: toJalaali,
    fromJalaali: fromJalaali,
    isLeapJalaali: isLeapJalaali,
    formatMoney: formatMoney,
    formatNum: formatNum,
    parseAmountToMinor: parseAmountToMinor,
    minorToInput: minorToInput,
    uid: uid,
    validateSub: validateSub,
    insights: insights,
    colorForName: colorForName,
    dueState: dueState,
    sortSubs: sortSubs,
    /* v1.1 */
    STATE_VERSION: STATE_VERSION,
    BACKUP_VERSION: BACKUP_VERSION,
    addMonthsAnchoredISO: addMonthsAnchoredISO,
    sanitizeState: sanitizeState,
    makeBackup: makeBackup,
    validateBackup: validateBackup,
    advanceDue: advanceDue,
    planPayment: planPayment,
    occurrencesInRange: occurrencesInRange,
    analyticsSummary: analyticsSummary,
    daysInJalaaliMonth: daysInJalaaliMonth,
    jalaaliToISO: jalaaliToISO,
    isoToJalaali: isoToJalaali,
    jalaliMonthGrid: jalaliMonthGrid,
    addJalaliMonths: addJalaliMonths,
    parseAmountInput: parseAmountInput,
    escapeHtml: escapeHtml,
    normalizeSearchText: normalizeSearchText,
    reminderPlan: reminderPlan
  };

  root.STCore = STCore;
  if (typeof module !== 'undefined' && module.exports) module.exports = STCore;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
