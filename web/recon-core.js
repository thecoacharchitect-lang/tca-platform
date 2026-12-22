(function (root) {
  var MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function num(v) { var x = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(x) ? x : 0; }
  function r2(x) { return Math.round(x * 100) / 100; }
  function normInv(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, ''); }
  function gstinOf(v) {
    var s = String(v == null ? '' : v).trim().toUpperCase();
    return /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(s) ? s : '';
  }
  function pan(g) { return g ? g.slice(2, 12) : ''; }
  function toDate(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return new Date(Math.floor(v - 25569) * 86400000);
    if (v instanceof Date) return v;
    var s = String(v).trim(), m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/);
    if (m) { var y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return new Date(Date.UTC(y, MON.indexOf(m[2].toLowerCase()), +m[1])); }
    return null;
  }
  function monthKey(d) { return d ? d.getUTCFullYear() * 12 + d.getUTCMonth() : null; }
  function fmtDate(d) {
    if (!d) return '';
    var dd = d.getUTCDate(), mm = d.getUTCMonth() + 1;
    return (dd < 10 ? '0' : '') + dd + '/' + (mm < 10 ? '0' : '') + mm + '/' + d.getUTCFullYear();
  }
  function periodKey(p) {
    var m = String(p || '').match(/^([A-Za-z]{3})[a-z]*'?\s*(\d{2,4})$/);
    if (!m) return null;
    var y = +m[2] < 100 ? 2000 + +m[2] : +m[2];
    return y * 12 + MON.indexOf(m[1].toLowerCase());
  }
  function monthLabel(k) { return MONTH_NAMES[k % 12] + ' ' + Math.floor(k / 12); }
  function isQuarterEnd(k) { return [2, 5, 8, 11].indexOf(k % 12) >= 0; }
  function quarterStartKey(k) { var m = k % 12; var qs = [0, 0, 0, 3, 3, 3, 6, 6, 6, 9, 9, 9][m]; return Math.floor(k / 12) * 12 + qs; }

  function parseTally(rows) {
    var h = -1, i;
    for (i = 0; i < rows.length; i++) {
      var r = rows[i] || [];
      if (String(r[0] == null ? '' : r[0]).trim() === 'Date' && r.some(function (c) { return String(c == null ? '' : c).trim() === 'Particulars'; })) { h = i; break; }
    }
    if (h < 0) throw new Error('This does not look like a Tally Purchase Register: the row with "Date" and "Particulars" was not found.');
    var head = rows[h].map(function (c) { return String(c == null ? '' : c).trim(); });
    var idx = function (n) { return head.indexOf(n); };
    var cInv = idx('Supplier Invoice No.'), cDt = idx('Supplier Invoice Date'), cG = idx('GSTIN/UIN'),
      cGross = idx('Gross Total'), cP = idx('Particulars'), cV = idx('Voucher No.'), cD = idx('Date');
    if (cInv < 0 || cG < 0 || cGross < 0 || cP < 0) throw new Error('The Tally file is missing one of: Supplier Invoice No., GSTIN/UIN, Gross Total, Particulars.');
    var tx = { cgst: [], sgst: [], igst: [] };
    head.forEach(function (x, j) {
      if (/^Input\s*CGST/i.test(x)) tx.cgst.push(j); else if (/^Input\s*SGST/i.test(x)) tx.sgst.push(j); else if (/^Input\s*IGST/i.test(x)) tx.igst.push(j);
    });
    var period = '', periodStart = null;
    for (i = 0; i < h; i++) {
      var t = String((rows[i] && rows[i][0]) || ''), m = t.match(/(\d{1,2}-[A-Za-z]{3}-\d{2,4})\s*to\s*(\d{1,2}-[A-Za-z]{3}-\d{2,4})/);
      if (m) { period = m[0]; periodStart = toDate(m[1]); }
    }
    var company = String((rows[0] && rows[0][0]) || '').trim();
    var out = [];
    for (i = h + 1; i < rows.length; i++) {
      var r2_ = rows[i] || [], party = String(r2_[cP] == null ? '' : r2_[cP]).trim();
      if (!party || /^grand total$/i.test(party)) continue;
      var sum = function (arr) { return arr.reduce(function (a, c) { return a + num(r2_[c]); }, 0); };
      var cg = sum(tx.cgst), sg = sum(tx.sgst), ig = sum(tx.igst);
      out.push({
        row: i + 1, date: toDate(r2_[cD]), party: party, voucher: String(r2_[cV] == null ? '' : r2_[cV]),
        invNo: String(r2_[cInv] == null ? '' : r2_[cInv]).trim(), invDate: toDate(r2_[cDt]),
        gstin: gstinOf(r2_[cG]), gross: num(r2_[cGross]), cgst: r2(cg), sgst: r2(sg), igst: r2(ig), tax: r2(cg + sg + ig)
      });
    }
    return { company: company, period: period, returnMonth: monthKey(periodStart), rows: out };
  }

  function findHeader(rows) {
    for (var i = 0; i < rows.length; i++) { if (String((rows[i] || [])[0] || '').indexOf('GSTIN of supplier') === 0) return i; }
    return -1;
  }
  function parse2B(sheets) {
    var b = sheets['B2B'];
    if (!b) throw new Error('The sheet "B2B" was not found. Is this the GSTR-2B Excel downloaded from the GST portal?');
    var h = findHeader(b); if (h < 0) throw new Error('The B2B sheet has no "GSTIN of supplier" header.');
    var inv = [];
    for (var i = h + 2; i < b.length; i++) {
      var r = b[i] || [], g = gstinOf(r[0]); if (!g) continue;
      inv.push({
        row: i + 1, gstin: g, name: String(r[1] || '').trim(), invNo: String(r[2] == null ? '' : r[2]).trim(), type: r[3],
        invDate: toDate(r[4]), invValue: num(r[5]), rcm: String(r[7]).trim() === 'Yes', taxable: num(r[8]),
        igst: num(r[9]), cgst: num(r[10]), sgst: num(r[11]), cess: num(r[12]), period: String(r[13] || '').trim(),
        filing: toDate(r[14]), itc: String(r[15] || '').trim()
      });
    }
    var notes = [], c = sheets['B2B-CDNR'];
    if (c) {
      var ch = findHeader(c);
      for (var j = ch + 2; ch >= 0 && j < c.length; j++) {
        var q = c[j] || [], qg = gstinOf(q[0]); if (!qg) continue;
        notes.push({ gstin: qg, name: String(q[1] || '').trim(), noteNo: String(q[2] || ''), kind: String(q[3] || ''), date: toDate(q[5]), value: num(q[6]),
          rcm: String(q[8]).trim() === 'Yes', igst: num(q[10]), cgst: num(q[11]), sgst: num(q[12]), period: String(q[14] || '').trim() });
      }
    }
    var itc = [], s = sheets['ITC Available'];
    if (s) {
      var want = [[/^All other ITC/i, 'Other ITC from registered suppliers', '4(A)(5)'], [/^Inward Supplies from ISD/i, 'Inward supplies from ISD', '4(A)(4)'],
        [/^Inward Supplies liable for reverse charge/i, 'Reverse charge supplies', '3.1(d) and 4(A)(3)'], [/^Import of Goods/i, 'Import of goods', '4(A)(1)']];
      s.forEach(function (r) {
        var label = String((r || [])[1] || '');
        want.forEach(function (w) { if (w[0].test(label)) itc.push({ label: w[1], table: w[2], igst: num(r[3]), cgst: num(r[4]), sgst: num(r[5]), cess: num(r[6]) }); });
        if (label === 'Others' && /4\(A\)/.test(String(r[2]))) itc.push({ label: 'Credit notes to net off', table: '4(A)', igst: num(r[3]), cgst: num(r[4]), sgst: num(r[5]), cess: num(r[6]) });
      });
    }
    return { inv: inv, notes: notes, itc: itc };
  }

  function inferTypes(inv) {
    var map = {};
    inv.forEach(function (x) {
      var m = map[x.gstin] || (map[x.gstin] = { name: x.name, n: 0, late: 0 });
      m.n++;
      var pk = periodKey(x.period), ik = monthKey(x.invDate);
      if (pk != null && ik != null && ik < pk) m.late++;
    });
    Object.keys(map).forEach(function (g) {
      var m = map[g];
      m.type = m.late > 0 ? 'Q' : 'M';
      m.evidence = m.late > 0 ? m.late + ' of ' + m.n + ' invoices were reported in a later month than the invoice date' : 'All ' + m.n + ' invoices were reported in the invoice month';
    });
    return map;
  }

  var RULES = [
    { id: 'R1', text: 'An invoice matches when supplier GSTIN and invoice number agree. Spaces, symbols and leading zeros are ignored.', ca: false },
    { id: 'R2', text: 'A tax difference up to the tolerance (default ₹1) is rounding, not a discrepancy.', ca: false },
    { id: 'R3', text: 'Same GSTIN, but the invoice number differs only in format or prefix and the value agrees: probable match, the accountant confirms.', ca: true },
    { id: 'R4', text: 'In books with tax but not in 2B: ask the vendor to report it. If the vendor files quarterly and the quarter has not ended, wait for the quarter-end 2B.', ca: false },
    { id: 'R5', text: 'In 2B but not in books: book it or query it. Invoices from an earlier month are marked as earlier-period.', ca: false },
    { id: 'R6', text: 'Tax in books differs from 2B beyond the tolerance: ask the vendor or correct the books.', ca: false },
    { id: 'R7', text: 'No tax in books but GST in 2B (or the reverse): check reverse charge against forward charge.', ca: true },
    { id: 'R8', text: 'Same invoice number under a different or blank GSTIN: possible wrong GSTIN in books.', ca: false },
    { id: 'R9', text: 'Entries with no GSTIN, or with no tax in books and nothing in 2B, sit outside the match and are listed for information.', ca: true }
  ];

  function reconcile(T, B, opt) {
    opt = opt || {};
    var tol = opt.tol == null ? 1 : opt.tol, over = opt.vendorType || {};
    var rm = opt.returnMonth != null ? opt.returnMonth : T.returnMonth;
    var inferred = inferTypes(B.inv);
    var eff = function (g) { return over[g] || (inferred[g] ? inferred[g].type : 'U'); };

    var bRows = B.inv.map(function (x, i) { return Object.assign({}, x, { i: i, used: false, key: x.gstin + '|' + normInv(x.invNo), tax: r2(x.igst + x.cgst + x.sgst) }); });
    var byKey = {};
    bRows.forEach(function (x) { (byKey[x.key] = byKey[x.key] || []).push(x); });
    var links = [], rest = [];
    T.rows.forEach(function (t) {
      var k = t.gstin + '|' + normInv(t.invNo), c = t.gstin && (byKey[k] || []).filter(function (x) { return !x.used; })[0];
      if (c) { c.used = true; links.push({ t: t, b: c, kind: 'exact' }); } else rest.push(t);
    });
    var rest2 = [];
    rest.forEach(function (t) {
      var n = normInv(t.invNo), hit = null;
      if (t.gstin) {
        hit = bRows.filter(function (x) {
          if (x.used || x.gstin !== t.gstin) return false;
          var xn = normInv(x.invNo);
          return (n.length >= 6 && xn.slice(-6) === n.slice(-6)) || (Math.abs(t.gross - x.invValue) <= 1 && monthKey(t.invDate) === monthKey(x.invDate));
        })[0];
      }
      if (hit) { hit.used = true; links.push({ t: t, b: hit, kind: 'format' }); } else rest2.push(t);
    });
    var unmatchedT = [];
    rest2.forEach(function (t) {
      var n = normInv(t.invNo), hit = bRows.filter(function (x) {
        if (x.used) return false;
        var xn = normInv(x.invNo);
        if (!n || n !== xn) return false;
        return n.length >= 4 || Math.abs(t.gross - x.invValue) <= Math.max(1, 0.02 * t.gross);
      })[0];
      if (hit) { hit.used = true; links.push({ t: t, b: hit, kind: 'gstin' }); } else unmatchedT.push(t);
    });

    var out = { matched: [], disc: [], outside: [], rm: rm };
    var D = function (o) { o.id = o.type + '|' + (o.t ? o.t.row : '') + '|' + (o.b ? o.b.row : ''); out.disc.push(o); };
    links.forEach(function (l) {
      var t = l.t, b = l.b, dt = r2(t.tax - b.tax), bad = Math.abs(dt) > tol;
      var base = { t: t, b: b, vendor: b.name || t.party, gstin: b.gstin, diff: dt };
      if (l.kind === 'gstin') {
        var same = pan(t.gstin) && pan(t.gstin) === pan(b.gstin);
        D(Object.assign(base, { type: 'gstin', rule: 'R8', who: 'internal',
          label: 'GSTIN differs', note: (t.gstin ? 'Books show GSTIN ' + t.gstin + (same ? ' (same PAN, another state registration)' : '') : 'Books have no GSTIN') + '; 2B shows ' + b.gstin + ' (' + b.name + ').' + (bad ? ' Tax also differs by ' + dt.toFixed(2) + '.' : ''),
          action: 'Correct the GSTIN in Tally' + (bad ? ' and check the tax' : '') + '.' }));
      } else if (bad) {
        var zero = (t.tax === 0 && b.tax > 0) || (b.tax === 0 && t.tax > 0);
        D(Object.assign(base, zero ? { type: 'rcm', rule: 'R7', who: 'internal', label: 'Tax in one place only',
          note: t.tax === 0 ? 'Books have no GST; 2B shows ₹' + b.tax.toFixed(2) + ' charged by the supplier.' : 'Books show ₹' + t.tax.toFixed(2) + ' GST; 2B shows none.',
          action: 'Check reverse charge against forward charge with the CA.' }
          : { type: 'tax', rule: 'R6', who: 'vendor', label: 'Tax amount differs',
            note: 'Books ₹' + t.tax.toFixed(2) + ' against 2B ₹' + b.tax.toFixed(2) + ' (difference ₹' + dt.toFixed(2) + ').', action: 'Ask the vendor, or correct the books.' }));
      } else if (l.kind === 'format') {
        D(Object.assign(base, { type: 'format', rule: 'R3', who: 'none', label: 'Probable match',
          note: 'Books invoice "' + t.invNo + '" and 2B invoice "' + b.invNo + '" look like the same invoice. Tax agrees.', action: 'Confirm it is the same invoice.' }));
      } else out.matched.push({ t: t, b: b });
    });
    unmatchedT.forEach(function (t) {
      if (!t.gstin) { out.outside.push({ t: t, why: 'No GSTIN in books' }); return; }
      if (t.tax === 0) { out.outside.push({ t: t, why: 'No tax in books, nothing in 2B' }); return; }
      var vt = eff(t.gstin), ik = monthKey(t.invDate), timing = vt === 'Q' && rm != null && !isQuarterEnd(rm) && ik != null && ik >= quarterStartKey(rm);
      var base = { t: t, vendor: t.party, gstin: t.gstin, diff: t.tax };
      if (timing) D(Object.assign(base, { type: 'timing', rule: 'R4', who: 'none', label: 'Timing: quarterly filer',
        note: 'Vendor looks like a quarterly filer and the quarter has not ended. Not expected in 2B yet.', action: 'Recheck in the quarter-end 2B.' }));
      else D(Object.assign(base, { type: 'missing', rule: 'R4', who: 'vendor', label: 'In books, not in 2B',
        note: 'Tax ₹' + t.tax.toFixed(2) + ' on invoice ' + t.invNo + ' does not appear in 2B.' + (vt === 'U' ? ' Vendor filing type is not known: set it before emailing.' : ''),
        action: 'Ask the vendor to report this invoice.' }));
    });
    bRows.forEach(function (x) {
      if (x.used) return;
      var pk = periodKey(x.period), early = pk != null && rm != null && pk < rm;
      D({ type: 'notbooked', rule: 'R5', who: 'internal', label: early ? 'In 2B, earlier period, not in books' : 'In 2B, not in books',
        b: x, vendor: x.name, gstin: x.gstin, diff: -x.tax, note: 'Invoice ' + x.invNo + ' dated ' + fmtDate(x.invDate) + ', period ' + x.period + ', tax ₹' + x.tax.toFixed(2) + '.',
        action: early ? 'Check whether this invoice was booked in an earlier month.' : 'Book the invoice in Tally, or query the vendor.' });
    });

    out.disc.forEach(function (d) {
      if (d.type !== 'missing' && d.type !== 'notbooked') return;
      var other = out.disc.filter(function (o) { return o !== d && o.gstin === d.gstin && (d.type === 'missing' ? o.type === 'notbooked' : o.type === 'missing'); })[0];
      if (!other) return;
      d.note += d.type === 'missing'
        ? ' The same vendor has an unmatched 2B invoice ' + other.b.invNo + ' (tax ₹' + other.b.tax.toFixed(2) + '). It may be the same invoice with a different number.'
        : ' Books have an unmatched entry ' + other.t.invNo + ' for the same vendor (tax ₹' + other.t.tax.toFixed(2) + '). It may be the same invoice with a different number.';
    });

    var vend = {};
    out.disc.forEach(function (d) {
      if (!vend[d.gstin]) vend[d.gstin] = { gstin: d.gstin, name: d.vendor, inferred: inferred[d.gstin] || null, eff: eff(d.gstin), n: 0 };
      vend[d.gstin].n++;
    });
    out.vendors = Object.keys(vend).map(function (k) { return vend[k]; });

    var sum = function (arr, f) { return r2(arr.reduce(function (a, x) { return a + f(x); }, 0)); };
    out.itc = {
      per2B: B.itc,
      booksNotIn2B: sum(out.disc.filter(function (d) { return d.type === 'missing' || d.type === 'timing'; }), function (d) { return d.t.tax; }),
      in2BNotBooked: sum(out.disc.filter(function (d) { return d.type === 'notbooked'; }), function (d) { return d.b.tax; }),
      earlier: sum(bRows.filter(function (x) { var pk = periodKey(x.period); return pk != null && rm != null && pk < rm; }), function (x) { return x.tax; }),
      notes: B.notes
    };
    out.stats = { tally: T.rows.length, b2b: B.inv.length, matched: out.matched.length, disc: out.disc.length, outside: out.outside.length };
    return out;
  }

  function emails(res, company, status, rmLabel) {
    var by = {};
    res.disc.forEach(function (d) {
      if (d.who !== 'vendor' || status[d.id] !== 'accepted') return;
      (by[d.gstin] = by[d.gstin] || { name: d.vendor, gstin: d.gstin, items: [] }).items.push(d);
    });
    return Object.keys(by).map(function (g) {
      var v = by[g], lines = v.items.map(function (d, i) {
        var t = d.t;
        return (i + 1) + '. Invoice ' + t.invNo + ' dated ' + fmtDate(t.invDate) + ': ' + (d.type === 'tax'
          ? 'our books show GST of Rs ' + t.tax.toFixed(2) + ' while your return shows Rs ' + d.b.tax.toFixed(2) + '.'
          : 'GST of Rs ' + t.tax.toFixed(2) + ' (invoice value Rs ' + t.gross.toFixed(2) + ') is not showing in our GSTR-2B.');
      });
      return { gstin: g, name: v.name, count: v.items.length, subject: company + ': GST invoice mismatch for ' + rmLabel,
        body: 'Dear ' + v.name + ',\n\nWhile reconciling our GSTR-2B for ' + rmLabel + ' (your GSTIN ' + g + '), we found the following:\n\n' + lines.join('\n') +
          '\n\nPlease check that these invoices are reported correctly in your GSTR-1 and let us know once corrected, so that we can claim the input tax credit.\n\nRegards,\n' + company };
    });
  }

  var api = { parseTally: parseTally, parse2B: parse2B, reconcile: reconcile, emails: emails, inferTypes: inferTypes, RULES: RULES,
    fmtDate: fmtDate, monthLabel: monthLabel, periodKey: periodKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Recon = api;
})(typeof window !== 'undefined' ? window : this);
