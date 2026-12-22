// The Coach Architect · task modules: My work, GST reconciliation (with history) and Team.
// Plain JS like the rest of the dashboard. Everything from the server is set as text, never as HTML.
// Who may see or change what is decided by the server and the database (migration 0014); this file only
// shows or hides buttons to match.
(() => {
  "use strict";
  const T = window.TCA;
  if (!T) return;
  const { $, h, S, wsApi, toast, VIEWS } = T;
  const inr = (x) => "₹" + (Math.round(x * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const row = (...k) => h("div", { class: "row" }, k.flat(Infinity));
  const hhmm = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  const who = (email) => (email ? String(email).split("@")[0] : "someone");

  // ── help balloons: a small "?" that opens on hover or click and closes on hover-off ──
  const pop = h("div", { id: "pop", role: "tooltip", hidden: true });
  document.body.append(pop);
  let cur = null, tmr = null;
  const hi = (t) => h("button", { type: "button", class: "hi", "data-h": t, "aria-label": "Help" }, "?");
  function place(b) {
    const r = b.getBoundingClientRect();
    pop.style.left = "0px"; pop.style.top = "0px";
    const w = pop.offsetWidth, ht = pop.offsetHeight, vw = document.documentElement.clientWidth;
    const x = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - w - 8));
    let y = r.bottom + 8;
    if (y + ht > innerHeight - 8 && r.top - ht - 8 > 8) y = r.top - ht - 8;
    pop.style.left = `${x + scrollX}px`; pop.style.top = `${y + scrollY}px`;
  }
  function showHelp(b) {
    clearTimeout(tmr);
    if (cur && cur !== b) cur.setAttribute("aria-expanded", "false");
    cur = b; pop.textContent = b.getAttribute("data-h"); pop.hidden = false;
    b.setAttribute("aria-expanded", "true"); b.setAttribute("aria-describedby", "pop"); place(b);
  }
  function hideHelp() {
    clearTimeout(tmr);
    if (cur) { cur.setAttribute("aria-expanded", "false"); cur.removeAttribute("aria-describedby"); }
    cur = null; pop.hidden = true;
  }
  const near = (e, sel) => e.target.closest && e.target.closest(sel);
  document.addEventListener("pointerover", (e) => { if (e.pointerType === "touch") return; const b = near(e, ".hi"); if (b) showHelp(b); else if (near(e, "#pop")) clearTimeout(tmr); });
  document.addEventListener("pointerout", (e) => { if (e.pointerType === "touch") return; if (near(e, ".hi") || near(e, "#pop")) { clearTimeout(tmr); tmr = setTimeout(hideHelp, 160); } });
  document.addEventListener("click", (e) => {
    const b = near(e, ".hi");
    if (b) { if (cur === b && !pop.hidden && e.pointerType && e.pointerType !== "mouse") hideHelp(); else showHelp(b); }
    else if (!near(e, "#pop")) hideHelp();
  });
  document.addEventListener("focusin", (e) => { const b = near(e, ".hi"); if (b) showHelp(b); });
  document.addEventListener("focusout", (e) => { if (near(e, ".hi")) hideHelp(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideHelp(); });
  addEventListener("scroll", () => { if (cur) place(cur); }, { passive: true });
  addEventListener("resize", () => { if (cur) place(cur); });

  // ── loading the heavy libraries only when the GST task is opened ──
  const loaded = {};
  const loadScript = (src) => (loaded[src] ??= new Promise((ok, no) => { const s = h("script", { src }); s.onload = ok; s.onerror = () => no(new Error("Could not load the page's tools. Refresh and try again.")); document.head.append(s); }));
  const libs = async () => { await loadScript("/app/recon-core.js"); await loadScript("/app/xlsx.js"); };

  function saveBlob(blob, name) {
    const u = URL.createObjectURL(blob);
    const a = h("a", { href: u, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  }
  const toB64 = async (blob) => {
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  };
  async function download(fileId, name) {
    try {
      await T.fresh();
      const r = await T.fileFetch(`/recon/files/${fileId}`);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Could not download this file.");
      saveBlob(await r.blob(), name);
    } catch (e) { toast(e.message); }
  }

  // ───────────────────────────── My work ─────────────────────────────
  const WORK_ICON = "M9 11l3 3 8-8M20 12v7H4V5h11";
  // Which screen each task card opens, and what it says.
  const TASK_CARDS = {
    gst_recon: ["gst", "Upload the Tally purchase register and the GSTR-2B file, decide what to chase, and get the vendor emails and the GSTR-3B input credit."],
    marketing: ["marketing", "Platforms, lead sources and schedule, plus the offers, topics, photos and videos used to make content."],
  };
  VIEWS.work = async (el) => {
    $("title").textContent = "My work";
    const w = await wsApi("GET", "/work");
    if (!w.tasks.length) {
      el.replaceChildren(h("div", { class: "card" }, h("p", { text: w.is_owner ? "No tasks are switched on for your business yet. Your agency adds them." : "You haven't been given any tasks yet. Ask the owner of your business." })));
      return;
    }
    el.replaceChildren(h("div", { class: "grid" }, w.tasks.map((t) =>
      h("button", { class: "card pick", type: "button", style: "display:block;width:100%;text-align:left;font:inherit;color:inherit", onclick: () => T.go(TASK_CARDS[t.key]?.[0] ?? "work") },
        h("div", { class: "kind", text: "Task" }),
        h("h3", { style: "margin-top:6px", text: t.name }),
        h("p", { class: "muted", text: TASK_CARDS[t.key]?.[1] ?? "" }),
        h("span", { class: `badge ${t.can_work ? "v" : "g"}`, text: t.can_work ? "You can work on this" : "View only" })))));
  };

  // ───────────────────────────── GST reconciliation ─────────────────────────────
  const TYPES = { missing: "In books, not in 2B", notbooked: "In 2B, not in books", tax: "Tax differs", rcm: "Tax in one place only", gstin: "GSTIN differs", format: "Probable match", timing: "Timing" };
  const HELP = {
    missing: "Booked in Tally with GST, but the supplier has not reported it, so it is not in 2B. Credit is not available until it shows. Ask the vendor to report it.",
    notbooked: "The supplier reported it in 2B, but there is no matching entry in Tally. Book it, or find out why it is missing from your books.",
    tax: "Same invoice on both sides, but the GST amounts differ by more than the rounding allowance. Ask the vendor or correct Tally.",
    rcm: "GST appears on one side only. Often transport or rent booked under reverse charge while the supplier charged GST normally. Check with the CA.",
    gstin: "The invoice number matches but the GSTIN does not, or is blank in Tally. Usually a wrong or missing GSTIN in Tally.",
    format: "The invoice looks the same but the number is written differently, for example a prefix. Confirm it is the same invoice.",
    timing: "Not an error. The vendor looks like a quarterly filer and the quarter has not ended, so the invoice is not expected in 2B yet.",
  };
  const DEC = {
    missing: ["Email vendor", "Ignore", "Adds it to the email draft for this vendor, asking them to report the invoice.", "Drops it. No email is drafted."],
    tax: ["Email vendor", "Ignore", "Adds it to the email draft for this vendor, asking them to correct the tax.", "Drops it. No email is drafted."],
    notbooked: ["Book in Tally", "Ignore", "Adds it to To fix in Tally. Once you mark it Done there, the credit counts in the 3B working.", "Drops it. The credit is held back."],
    rcm: ["Check with CA", "Ignore", "Adds it to To fix in Tally as an item for the CA to review.", "Drops it. Nothing is added to the fix list."],
    gstin: ["Fix in Tally", "Ignore", "Adds it to To fix in Tally, so the GSTIN is corrected.", "Drops it. Nothing is added to the fix list."],
    format: ["Same invoice", "Different", "You confirm both entries are the same invoice. Nothing more to do.", "You say they are different invoices. Check both entries yourself."],
    timing: null,
  };
  const decHelp = (k) => (DEC[k] ? `${DEC[k][0]}: ${DEC[k][2]}\n${DEC[k][1]}: ${DEC[k][3]}` : "Nothing to decide. This is timing, not an error. Recheck in the quarter-end 2B.");
  const viewHelp = (f) => (f !== "all" ? `${TYPES[f]}. ${HELP[f]}` : `Pick a type to see only those items. The types are:\n${Object.keys(TYPES).map((k) => `${TYPES[k]}: ${HELP[k]}`).join("\n")}`);
  const decViewHelp = (f) => (f !== "all" ? `Buttons in this view.\n${decHelp(f)}` : `The buttons change with the type of issue. Click a pressed button again to undo.\n${Object.keys(TYPES).map((k) => `${TYPES[k]} (${DEC[k] ? `${DEC[k][0]} or ${DEC[k][1]}` : "no action"}): ${DEC[k] ? DEC[k][2] : "recheck in the quarter-end 2B."}`).join("\n")}`);

  const G = { tab: "month", runs: [], run: null, info: null, ro: true, canWork: false, T: null, B: null, res: null, tol: 1, status: {}, over: {}, done: {}, by: {}, filter: "all", pend: false, open: {}, lf: { e: "all", t: "all" }, q: {}, sav: "", up: { T: null, B: null, nT: "", nB: "", mT: "", mB: "" }, confirm: false, busy: false, el: null };
  let flushT = null;

  const rep = function (k, v) { return this[k] instanceof Date ? { $d: this[k].getTime() } : v; };
  const rev = (k, v) => (v && typeof v === "object" && v.$d !== undefined ? new Date(v.$d) : v);
  const isDone = (k) => !!G.done[k];

  VIEWS.gst = async (el) => {
    $("title").textContent = "GST reconciliation";
    G.el = el;
    await libs();
    const w = await wsApi("GET", "/work");
    const task = w.tasks.find((t) => t.key === "gst_recon");
    if (!task) throw new Error("You don't have access to this task.");
    G.canWork = task.can_work;
    if (G.run) { await openRun(G.run, true); return; }
    await loadRuns();
    const drafts = G.runs.filter((r) => r.status === "draft");
    if (G.tab === "month" && drafts.length === 1) await openRun(drafts[0].id, true);
    else draw();
  };
  async function loadRuns() { G.runs = (await wsApi("GET", "/recon/runs")).items; }

  function compute() {
    G.res = Recon.reconcile(G.T, G.B, { tol: G.tol, vendorType: G.over });
    const old = G.status;
    G.status = {};
    G.res.disc.forEach((d) => { G.status[d.id] = d.type === "timing" ? "info" : (old[d.id] || "pending"); });
  }
  async function openRun(id, quiet) {
    try {
      const r = await wsApi("GET", `/recon/runs/${id}`);
      if (!r.input) throw new Error("This run has no saved data.");
      const input = JSON.parse(JSON.stringify(r.input), rev);
      Object.assign(G, { run: id, info: r.run, ro: !r.can_work, T: input.T, B: input.B, tol: input.tol || 1, status: {}, over: {}, done: {}, by: {}, q: {}, filter: "all", pend: false, open: {}, confirm: false, tab: "month" });
      for (const it of r.items) {
        const [kind, ...rest] = it.key.split(":"); const k = rest.join(":");
        if (kind === "s") G.status[k] = it.value;
        else if (kind === "v") { if (it.value === "m") G.over[k] = "M"; else if (it.value === "q") G.over[k] = "Q"; }
        else if (kind === "e" || kind === "t") G.done[it.key] = it.value === "done";
        G.by[it.key] = { email: it.by_email, at: it.at };
      }
      compute();
      G.sav = "";
      draw();
    } catch (e) { if (!quiet) toast(e.message); G.run = null; await loadRuns(); draw(); if (quiet) toast(e.message); }
  }

  // Every change is saved as it happens, with who made it.
  function set(key, value) {
    if (G.ro) return;
    G.q[key] = value;
    G.by[key] = { email: "you", at: new Date().toISOString() };
    G.sav = "Saving…";
    clearTimeout(flushT);
    flushT = setTimeout(flush, 500);
  }
  function summary() {
    const d = G.res.disc, n = (s) => d.filter((x) => G.status[x.id] === s).length;
    return { company: G.T.company, tol: G.tol, discrepancies: d.length, accepted: n("accepted"), ignored: n("rejected"), pending: n("pending"), matched: G.res.stats.matched };
  }
  async function flush() {
    if (!G.run || !Object.keys(G.q).length) return;
    const batch = G.q; G.q = {};
    try {
      await wsApi("PUT", `/recon/runs/${G.run}/items`, { items: batch, summary: summary() });
      G.sav = `All changes saved at ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
    } catch (e) {
      G.q = { ...batch, ...G.q };
      G.sav = "Could not save. Will try again.";
      toast(e.message);
      clearTimeout(flushT); flushT = setTimeout(flush, 5000);
    }
    const s = document.getElementById("gSaved"); if (s) s.textContent = G.sav;
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

  function draw() {
    if (!G.el) return;
    const tabs = row(
      h("button", { class: `btn small${G.tab === "month" ? " primary" : ""}`, type: "button", onclick: () => { G.tab = "month"; draw(); } }, "This month"),
      h("button", { class: `btn small${G.tab === "history" ? " primary" : ""}`, type: "button", onclick: async () => { G.tab = "history"; await loadRuns(); draw(); } }, `History (${G.runs.filter((r) => r.status === "final").length})`));
    G.el.replaceChildren(tabs, G.tab === "history" ? historyView() : G.run ? workView() : startView());
  }

  // ── start: open runs and the upload ──
  function startView() {
    const drafts = G.runs.filter((r) => r.status === "draft");
    const parts = [];
    if (drafts.length) parts.push(h("div", { class: "card" }, h("h3", { text: "Open runs" }), h("p", { class: "muted", text: "Work in progress, saved automatically. Anyone with this task can carry on." }),
      drafts.map((r) => row(h("b", { text: r.title }), h("span", { class: "muted", text: `started by ${who(r.created_by_email)}, ${hhmm(r.created_at)}` }), h("button", { class: "btn small primary", type: "button", onclick: () => openRun(r.id) }, "Continue")))));
    if (!G.canWork) { parts.push(h("div", { class: "card" }, h("p", { text: "You can view this task but not start a run. Ask to be given the task if you need to work on it." }))); return h("div", { style: "display:flex;flex-direction:column;gap:16px;margin-top:14px" }, parts); }
    const drop = (which, title, sub) => {
      const k = which === "T" ? "mT" : "mB", name = which === "T" ? "nT" : "nB";
      return h("label", { class: `gdrop${G.up[which] ? " done" : ""}` }, h("b", { text: title }), h("span", { class: "muted", text: G.up[k] || sub }),
        h("input", { type: "file", accept: ".xls,.xlsx,.xlsm", class: "sr", onchange: (e) => e.target.files[0] && readFile(e.target.files[0], which, name, k) }));
    };
    parts.push(h("div", { class: "card" },
      h("h3", {}, "Start a new month", hi("Upload the two raw files. They are read in your browser. When both are in, the run is created and saved, and everything you do from then on is saved automatically.")),
      h("div", { class: "gdrops" }, drop("T", "Tally purchase register", "Choose the .xls or .xlsx file from Tally"), drop("B", "GSTR-2B from the GST portal", "Choose the Excel file you downloaded from the portal")),
      row(h("label", { for: "gtol", class: "muted", text: "Treat tax differences up to ₹" }), h("input", { id: "gtol", type: "number", min: "0", step: "0.5", value: String(G.tol), style: "width:72px", oninput: (e) => { const v = parseFloat(e.target.value); G.tol = isFinite(v) && v >= 0 ? v : 1; } }), h("span", { class: "muted", text: "as rounding" }), hi("Small paise differences between Tally and 2B are normal. A tax difference within this amount is treated as matching."))));
    return h("div", { style: "display:flex;flex-direction:column;gap:16px;margin-top:14px" }, parts);
  }
  async function readFile(file, which, nameKey, msgKey) {
    G.up[msgKey] = `Reading ${file.name}…`; G.up[which] = null; draw();
    try {
      const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array" }), sheets = {};
      wb.SheetNames.forEach((n) => { sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }); });
      if (which === "T") { G.up.T = Recon.parseTally(sheets[wb.SheetNames[0]]); G.up[msgKey] = `${file.name}: ${G.up.T.rows.length} purchase entries`; }
      else { G.up.B = Recon.parse2B(sheets); G.up[msgKey] = `${file.name}: ${G.up.B.inv.length} invoices`; }
    } catch (e) { G.up[which] = null; G.up[msgKey] = e.message || "This file could not be read."; }
    draw();
    if (G.up.T && G.up.B) await beginRun();
  }
  async function beginRun() {
    try {
      const res = Recon.reconcile(G.up.T, G.up.B, { tol: G.tol, vendorType: {} });
      const label = res.rm != null ? Recon.monthLabel(res.rm) : G.up.T.period;
      const input = JSON.parse(JSON.stringify({ T: G.up.T, B: G.up.B, tol: G.tol }, rep));
      const { run } = await wsApi("POST", "/recon/runs", { title: `${G.up.T.company}, ${label}`, period_label: String(label).slice(0, 40), input, summary: { company: G.up.T.company, discrepancies: res.disc.length, pending: res.disc.filter((d) => d.type !== "timing").length, accepted: 0, ignored: 0, tol: G.tol } });
      G.up = { T: null, B: null, nT: "", nB: "", mT: "", mB: "" };
      await openRun(run.id);
    } catch (e) { toast(e.message); G.up = { T: null, B: null, nT: "", nB: "", mT: "", mB: "" }; draw(); }
  }

  // ── history ──
  function historyView() {
    const runs = G.runs;
    if (!runs.length) return h("div", { class: "card", style: "margin-top:14px" }, h("p", { class: "muted", text: "Nothing here yet. Each finished month is kept here with its final Excel and PDF." }));
    return h("div", { class: "card wrap", style: "margin-top:14px" }, h("table", {},
      h("thead", {}, h("tr", {}, ["Month", "Status", "Started by", "Finished", "Progress", "Files", ""].map((t) => h("th", { text: t })))),
      h("tbody", {}, runs.map((r) => {
        const s = r.summary || {};
        return h("tr", {},
          h("td", {}, h("b", { text: r.title })),
          h("td", {}, h("span", { class: `badge ${r.status === "final" ? "v" : "o"}`, text: r.status === "final" ? "Finished" : "In progress" })),
          h("td", { text: `${who(r.created_by_email)}, ${hhmm(r.created_at)}` }),
          h("td", { text: r.status === "final" ? `${who(r.finished_by_email)}, ${hhmm(r.finished_at)}` : "" }),
          h("td", { class: "muted", text: s.discrepancies != null ? `${s.accepted || 0} accepted, ${s.ignored || 0} ignored, ${s.pending || 0} pending of ${s.discrepancies}` : "" }),
          h("td", {}, (r.files || []).map((f) => h("button", { class: "btn small", type: "button", style: "margin-right:6px", onclick: () => download(f.id, f.filename) }, f.kind === "pdf" ? "PDF" : "Excel"))),
          h("td", {}, h("button", { class: "btn small", type: "button", onclick: () => openRun(r.id) }, r.status === "final" || !G.canWork ? "View" : "Continue")));
      }))));
  }

  // ── the working view ──
  const filtered = () => G.res.disc.filter((d) => (G.filter === "all" || d.type === G.filter) && (!G.pend || G.status[d.id] === "pending"));
  const decText = (d) => { const v = G.status[d.id], k = DEC[d.type]; return v === "accepted" ? (k ? k[0] : "Accepted") : v === "rejected" ? (k ? k[1] : "Rejected") : v === "info" ? "No action" : "Pending"; };
  const byLine = (key) => { const b = G.by[key]; return b ? h("div", { class: "muted", style: "font-size:11px", text: `${b.email === "you" ? "you" : who(b.email)}, ${hhmm(b.at)}` }) : null; };
  const SEC = (title, help, ...body) => h("div", { class: "card" }, h("h3", { style: "margin-bottom:10px" }, title, help ? hi(help) : null), body);

  function workView() {
    const R = G.res, st = R.stats, rm = R.rm;
    const pending = R.disc.filter((d) => G.status[d.id] === "pending").length;
    const acc = R.disc.filter((d) => G.status[d.id] === "accepted").length, rej = R.disc.filter((d) => G.status[d.id] === "rejected").length;
    const fin = G.info && G.info.status === "final";
    const out = [];
    out.push(h("div", { class: "card", style: "margin-top:14px" },
      row(h("b", { text: `${G.T.company}, ${rm != null ? Recon.monthLabel(rm) : G.T.period}` }),
        fin ? h("span", { class: "badge v", text: "Finished and locked" }) : G.ro ? h("span", { class: "badge g", text: "View only" }) : h("span", { class: "badge o", text: "In progress" }),
        h("span", { class: "muted", id: "gSaved", text: fin ? `Finished by ${who(G.info.finished_by_email)}, ${hhmm(G.info.finished_at)}` : G.ro ? "You can view this run but not change it." : G.sav || "All changes are saved automatically." }),
        h("button", { class: "btn small", type: "button", style: "margin-left:auto", onclick: async () => { await flush(); G.run = null; G.tab = "month"; await loadRuns(); draw(); } }, "Back to list"))));
    out.push(h("section", { class: "grid4", "aria-label": "Summary" }, [["Tally entries", st.tally], ["2B invoices", st.b2b], ["Matched", st.matched], ["Need a decision", pending], ["Outside the match", st.outside]].map(([l, n]) => h("div", { class: "card" }, h("div", { class: "muted", text: l }), h("div", { class: "kpi", text: String(n) })))));
    out.push(discSection(acc, rej, pending));
    out.push(vendorSection());
    out.push(emailSection());
    out.push(todoSection());
    out.push(itcSection());
    out.push(outsideSection());
    out.push(saveSection(fin));
    return h("div", { style: "display:flex;flex-direction:column;gap:16px;margin-top:14px" }, out);
  }

  function discSection(acc, rej, pending) {
    const R = G.res, counts = {};
    R.disc.forEach((d) => { counts[d.type] = (counts[d.type] || 0) + 1; });
    const chip = (k, label) => h("button", { class: `btn small${G.filter === k ? " primary" : ""}`, type: "button", "aria-pressed": String(G.filter === k), onclick: () => { G.filter = k; draw(); } }, label);
    const rows = filtered();
    const acceptAll = () => {
      R.disc.forEach((d) => { const v = R.vendors.find((x) => x.gstin === d.gstin); if (d.who === "vendor" && G.status[d.id] === "pending" && v && v.eff !== "U") { G.status[d.id] = "accepted"; set(`s:${d.id}`, "accepted"); } });
      draw();
    };
    return SEC("Review the discrepancies", "Decide each item. Vendor issues go into the email drafts, and Tally issues go into the fix list.",
      row(chip("all", `All (${R.disc.length})`), Object.keys(TYPES).filter((k) => counts[k]).map((k) => chip(k, `${TYPES[k]} (${counts[k]})`)), hi(viewHelp(G.filter))),
      row(h("label", { class: "muted" }, h("input", { type: "checkbox", checked: G.pend ? true : null, onchange: (e) => { G.pend = e.target.checked; draw(); } }), " Show pending only"),
        G.ro ? null : h("button", { class: "btn small", type: "button", onclick: acceptAll }, "Accept all vendor mismatches"), hi("Accepts every item to raise with a vendor (missing in 2B, tax differs) for vendors whose filing type is known. Vendors with an unknown type are skipped. Set their type in the vendor section first."),
        h("span", { class: "muted", text: `${acc} accepted, ${rej} ignored, ${pending} pending` })),
      h("div", { class: "wrap" }, h("table", {},
        h("thead", {}, h("tr", {}, [["Issue", "The kind of difference found."], ["Vendor", "The supplier and their GSTIN."], ["In Tally", "The entry in your purchase register."], ["In 2B", "What the supplier reported on the GST portal."], ["Tax difference", "Tally tax minus 2B tax."], ["What to do", "What was found and the suggested next step."]].map(([t, x]) => h("th", {}, t, hi(x))).concat([h("th", {}, "Decision", hi(decViewHelp(G.filter)))]))),
        h("tbody", {}, rows.length ? rows.map(discRow) : h("tr", {}, h("td", { colspan: "7", class: "muted", text: "Nothing to show for this filter." }))))));
  }
  function discRow(d) {
    const s = G.status[d.id], f = Recon.fmtDate, t = d.t, b = d.b;
    const cell = (x, mine) => x ? h("td", {}, h("span", { class: "gmono", text: x.invNo }), h("br"), h("span", { class: "muted", text: `${f(x.invDate)}, tax ${inr(x.tax)}` })) : h("td", {}, h("span", { class: "muted", text: mine }));
    let dec;
    if (s === "info") dec = h("span", { class: "muted", text: "No action now" });
    else if (G.ro) dec = h("div", {}, h("b", { text: decText(d) }), byLine(`s:${d.id}`));
    else {
      const lab = DEC[d.type] || ["Accept", "Reject"], pick = (v) => { const nv = G.status[d.id] === v ? "pending" : v; G.status[d.id] = nv; set(`s:${d.id}`, nv); draw(); };
      dec = h("div", {}, h("div", { class: "gdec" }, h("button", { class: `btn small${s === "accepted" ? " primary" : ""}`, type: "button", "aria-pressed": String(s === "accepted"), onclick: () => pick("accepted") }, lab[0]), h("button", { class: `btn small${s === "rejected" ? " primary" : ""}`, type: "button", "aria-pressed": String(s === "rejected"), onclick: () => pick("rejected") }, lab[1]), hi(decHelp(d.type))), s !== "pending" ? byLine(`s:${d.id}`) : null);
    }
    const unknownType = d.type === "missing" && (G.res.vendors.find((v) => v.gstin === d.gstin) || {}).eff === "U";
    return h("tr", {},
      h("td", {}, h("span", { class: `gtag t-${d.type}`, text: d.label }), hi(HELP[d.type]), h("div", { class: "muted gmono", text: d.rule })),
      h("td", {}, d.vendor, h("br"), h("span", { class: "muted gmono", text: d.gstin })),
      cell(t, "Not in Tally"), cell(b, "Not in 2B"),
      h("td", { class: "gr gmono", text: d.diff ? inr(d.diff) : "—" }),
      h("td", {}, d.note, h("div", { class: "muted", text: d.action }), unknownType ? h("div", { class: "gwarn", text: "Vendor filing type not known" }) : null),
      h("td", {}, dec));
  }

  function vendorSection() {
    const R = G.res, list = R.vendors.filter((v) => R.disc.some((d) => d.gstin === v.gstin && (d.type === "missing" || d.type === "timing")));
    return SEC("Vendor filing type", "Monthly filers should report an invoice in the same month. Quarterly filers may report it only when the quarter ends. Use the guess, or set the type yourself if you know it.",
      h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, [h("th", { text: "Vendor" }), h("th", { text: "What we saw" }), h("th", {}, "Filing type", hi("Monthly: chase a missing invoice now.\nQuarterly: treat a missing invoice as timing until the quarter ends."))])),
        h("tbody", {}, list.length ? list.map((v) => {
          const ov = G.over[v.gstin] || "";
          const ev = v.inferred ? `${{ M: "Looks monthly. ", Q: "Looks quarterly. " }[v.inferred.type]}${v.inferred.evidence}.` : "Not in this 2B, so the type is not known.";
          const sel = h("select", { "aria-label": `Filing type for ${v.name}`, disabled: G.ro ? true : null, onchange: (e) => { const val = e.target.value; if (val) G.over[v.gstin] = val; else delete G.over[v.gstin]; set(`v:${v.gstin}`, val === "M" ? "m" : val === "Q" ? "q" : "auto"); compute(); draw(); } },
            [["", "Use the guess"], ["M", "Monthly"], ["Q", "Quarterly"]].map(([val, text]) => h("option", { value: val, selected: ov === val ? true : null, text })));
          return h("tr", {}, h("td", {}, v.name, h("br"), h("span", { class: "muted gmono", text: v.gstin })), h("td", { class: "muted", text: ev }), h("td", {}, sel));
        }) : h("tr", {}, h("td", { colspan: "3", class: "muted", text: "No vendor-side items to classify." }))))));
  }

  // The Done and Pending filter bar shared by emails and Tally fixes.
  function listBar(key, keys) {
    const n = keys.filter(isDone).length, f = G.lf[key];
    const b = (v, label) => h("button", { class: `btn small${f === v ? " primary" : ""}`, type: "button", "aria-pressed": String(f === v), onclick: () => { G.lf[key] = v; draw(); } }, label);
    return row(b("all", `All (${keys.length})`), b("pending", `Pending (${keys.length - n})`), b("done", `Done (${n})`),
      key === "e" && keys.length ? [h("button", { class: "btn small", type: "button", onclick: () => { G.EM.forEach((m) => { G.open[`e:${m.gstin}`] = 1; }); draw(); } }, "Expand all"), h("button", { class: "btn small", type: "button", onclick: () => { G.open = {}; draw(); } }, "Collapse all")] : null,
      keys.length ? hi("Click Mark done once you have sent the email or fixed the entry in Tally. A Tally entry marked Done is counted in the 3B working. Done items sink to the bottom.") : null);
  }
  const sortFilter = (arr, key, kf) => arr.filter((x) => G.lf[key] === "all" || (G.lf[key] === "done") === isDone(kf(x))).sort((a, b) => isDone(kf(a)) - isDone(kf(b)));
  const doneBtn = (k) => h("button", { class: `btn small${isDone(k) ? " primary" : ""}`, type: "button", disabled: G.ro ? true : null, "aria-pressed": String(isDone(k)), onclick: () => { G.done[k] = !G.done[k]; set(k, G.done[k] ? "done" : "open"); draw(); } }, isDone(k) ? "Done" : "Mark done");

  function emailSection() {
    G.EM = Recon.emails(G.res, G.T.company, G.status, Recon.monthLabel(G.res.rm));
    const ek = (m) => `e:${m.gstin}`;
    const shown = sortFilter(G.EM, "e", ek);
    return SEC("Emails to vendors", "One draft per vendor, built from the items you accepted. Nothing is sent from this page. Use Copy email and paste it into your own mail.",
      h("p", { class: "muted", text: "Drafts for the accepted vendor mismatches. Nothing is sent from this page. Copy a draft into your own mail." }),
      listBar("e", G.EM.map(ek)),
      !G.EM.length ? h("p", { class: "muted", text: "Accept vendor mismatches above and the drafts appear here." }) : !shown.length ? h("p", { class: "muted", text: "Nothing in this filter." }) :
        h("div", { style: "display:flex;flex-direction:column;gap:12px;margin-top:12px" }, shown.map((m) => {
          const k = ek(m), dn = isDone(k), op = !!G.open[k];
          return h("div", { class: `gcard${dn ? " gdone" : ""}` },
            row(h("div", { style: "flex:1;min-width:200px" }, h("b", { text: m.name }), " ", dn ? h("span", { class: "badge v", text: "Done" }) : null, " ", h("span", { class: "muted", text: `${m.count} invoice${m.count > 1 ? "s" : ""}` }), h("div", { class: "muted", text: `Subject: ${m.subject}` }), dn ? byLine(k) : null),
              h("button", { class: "btn small", type: "button", onclick: (e) => copy(`Subject: ${m.subject}\n\n${m.body}`, e.target) }, "Copy email"), doneBtn(k),
              h("button", { class: "btn small", type: "button", "aria-expanded": String(op), onclick: () => { if (G.open[k]) delete G.open[k]; else G.open[k] = 1; draw(); } }, op ? "Minimise" : "Show email")),
            op ? h("pre", { class: "gpre", text: m.body }) : null);
        })));
  }
  function copy(text, btn) {
    const o = btn.textContent, done = (ok) => { btn.textContent = ok ? "Copied" : "Select and copy manually"; setTimeout(() => { btn.textContent = o; }, 1600); };
    try { navigator.clipboard.writeText(text).then(() => done(true), () => done(false)); } catch { done(false); }
  }

  function todoSection() {
    const items = G.res.disc.filter((d) => d.who === "internal" && G.status[d.id] === "accepted"), tk = (d) => `t:${d.id}`;
    const shown = sortFilter(items, "t", tk);
    return SEC("To fix in Tally", "Accepted items that need a change on your side: book a missing invoice, correct a GSTIN, or have the CA check reverse charge. Marking an invoice Done counts its credit in the 3B working.",
      h("p", { class: "muted", text: "Accepted items that need a change on your side." }),
      listBar("t", items.map(tk)),
      !items.length ? h("p", { class: "muted", text: 'Accept items such as "In 2B, not in books" and they are listed here.' }) : !shown.length ? h("p", { class: "muted", text: "Nothing in this filter." }) :
        h("ul", { class: "glist" }, shown.map((d) => h("li", { class: isDone(tk(d)) ? "gdone" : "" }, h("span", {}, h("b", { text: d.vendor }), ` ${d.t ? d.t.invNo : d.b.invNo}: ${d.action}`, isDone(tk(d)) ? byLine(tk(d)) : null), doneBtn(tk(d))))));
  }

  function itcSection() {
    const t = G.res.itc, tot = { i: 0, c: 0, s: 0 };
    let credit = null;
    const rows = t.per2B.map((x) => {
      if (x.label === "Credit notes to net off") { credit = x; return null; }
      tot.i += x.igst; tot.c += x.cgst; tot.s += x.sgst;
      return h("tr", {}, h("td", { text: x.label }), h("td", { class: "gmono", text: x.table }), h("td", { class: "gr gmono", text: inr(x.igst) }), h("td", { class: "gr gmono", text: inr(x.cgst) }), h("td", { class: "gr gmono", text: inr(x.sgst) }));
    }).filter(Boolean);
    const n = credit || { igst: 0, cgst: 0, sgst: 0 };
    if (credit) rows.push(h("tr", {}, h("td", { text: "Credit notes to net off" }), h("td", { class: "gmono", text: credit.table }), h("td", { class: "gr gmono", text: `−${inr(credit.igst)}` }), h("td", { class: "gr gmono", text: `−${inr(credit.cgst)}` }), h("td", { class: "gr gmono", text: `−${inr(credit.sgst)}` })));
    rows.push(h("tr", {}, h("td", {}, h("b", { text: "ITC per 2B, after credit notes" })), h("td"), h("td", { class: "gr gmono" }, h("b", { text: inr(tot.i - n.igst) })), h("td", { class: "gr gmono" }, h("b", { text: inr(tot.c - n.cgst) })), h("td", { class: "gr gmono" }, h("b", { text: inr(tot.s - n.sgst) }))));
    const flag = (v, a, b) => h("div", { class: "row", style: "align-items:baseline" }, h("b", { class: "gmono", style: "min-width:120px", text: inr(v) }), h("span", {}, h("b", { text: `${a}. ` }), h("span", { class: "muted", text: b })));
    return SEC("Input tax credit for GSTR-3B", "Figures come straight from the GSTR-2B summary sheet. They show the credit the GST portal offers. The three notes below show where your books and 2B disagree.",
      h("p", { class: "muted", text: "Figures are taken from the GSTR-2B summary sheet. Sales and the tax payable side are not covered here." }),
      t.per2B.length ? h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, [h("th", {}, "Head", hi("The kind of credit, as grouped in the 2B summary.")), h("th", {}, "3B table", hi("The table of GSTR-3B where this credit is claimed.")), h("th", { class: "gr", text: "IGST" }), h("th", { class: "gr", text: "CGST" }), h("th", { class: "gr", text: "SGST" })])), h("tbody", {}, rows))) : h("p", { class: "muted", text: 'The "ITC Available" sheet was not found in the 2B file.' }),
      h("div", { style: "display:flex;flex-direction:column;gap:8px;margin-top:14px" },
        flag(t.booksNotIn2B, "In books with tax but not in 2B", "This credit is in Tally but the supplier has not reported it. It is not available until it shows in 2B."),
        flag(t.in2BNotBooked, "In 2B but not in books", "This credit is in 2B but has no matching entry in Tally. Check each invoice before claiming it."),
        flag(t.earlier, "Earlier-period invoices in this 2B", "Invoices from earlier months that suppliers reported late. Check they were not claimed already.")));
  }

  function outsideSection() {
    const f = Recon.fmtDate;
    return SEC("Outside the match", "Not errors. These entries cannot be matched to 2B by design, so they are listed to make sure nothing is lost.",
      h("p", { class: "muted", text: "Entries with no GSTIN, or no tax and nothing in 2B. They are not errors but are listed so nothing is lost." }),
      h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Party", "Invoice", "Date", "Amount", "Why"].map((t) => h("th", { text: t })))),
        h("tbody", {}, G.res.outside.length ? G.res.outside.map((o) => h("tr", {}, h("td", { text: o.t.party }), h("td", { class: "gmono", text: o.t.invNo }), h("td", { text: f(o.t.invDate) }), h("td", { class: "gr gmono", text: inr(o.t.gross) }), h("td", { class: "muted", text: o.why }))) : h("tr", {}, h("td", { colspan: "5", class: "muted", text: "Nothing outside the match." }))))));
  }

  // ── files: 3B working, final Excel and PDF ──
  const r2 = (x) => Math.round(x * 100) / 100 + 0;
  function tableRows() {
    const f = Recon.fmtDate, head = ["Issue", "Rule", "Vendor", "GSTIN", "Tally invoice", "Tally date", "Tally tax", "2B invoice", "2B date", "2B tax", "Difference", "Decision", "Note"];
    return [head].concat(G.res.disc.map((d) => [d.label, d.rule, d.vendor, d.gstin, d.t ? d.t.invNo : "", d.t ? f(d.t.invDate) : "", d.t ? d.t.tax : "", d.b ? d.b.invNo : "", d.b ? f(d.b.invDate) : "", d.b ? d.b.tax : "", d.diff, decText(d), d.note]));
  }
  function threeB() {
    const R = G.res, f = Recon.fmtDate, per = {};
    R.itc.per2B.forEach((x) => { per[x.label] = x; });
    const z = { igst: 0, cgst: 0, sgst: 0 };
    const other = per["Other ITC from registered suppliers"] || z, isd = per["Inward supplies from ISD"] || z, rcm = per["Reverse charge supplies"] || z, imp = per["Import of goods"] || z, cn = per["Credit notes to net off"] || z;
    // A 2B invoice that isn't in the books counts as claimed only when accepted and marked Done in To fix in Tally.
    const held = R.disc.filter((d) => d.type === "notbooked" && !(G.status[d.id] === "accepted" && isDone(`t:${d.id}`)));
    const hs = (flag) => { const o = { igst: 0, cgst: 0, sgst: 0 }; held.forEach((d) => { if (!!d.b.rcm === flag) { o.igst += d.b.igst; o.cgst += d.b.cgst; o.sgst += d.b.sgst; } }); return o; };
    const hO = hs(false), hR = hs(true), early = { igst: 0, cgst: 0, sgst: 0 };
    (G.B.inv || []).forEach((x) => { const pk = Recon.periodKey(x.period); if (!x.rcm && pk != null && R.rm != null && pk < R.rm) { early.igst += x.igst; early.cgst += x.cgst; early.sgst += x.sgst; } });
    const line = (a, o, sign) => [a, r2(sign * o.igst), r2(sign * o.cgst), r2(sign * o.sgst)];
    const net = (a, x) => ({ igst: a.igst - x.igst, cgst: a.cgst - x.cgst, sgst: a.sgst - x.sgst });
    const nO = net(other, hO), nR = net(rcm, hR);
    const tot = { igst: nO.igst + isd.igst + nR.igst + imp.igst - cn.igst, cgst: nO.cgst + isd.cgst + nR.cgst + imp.cgst - cn.cgst, sgst: nO.sgst + isd.sgst + nR.sgst + imp.sgst - cn.sgst };
    const n = (s) => R.disc.filter((d) => G.status[d.id] === s).length;
    const A = [
      [`${G.T.company || ""} - GSTR-3B working, ${Recon.monthLabel(R.rm)}`], ["Purchase side and input credit only. Built from the decisions made on the reconciliation page."], [],
      ["A. Input tax credit to claim", "IGST", "CGST", "SGST"],
      line("Other ITC from registered suppliers, per 2B (table 4(A)(5))", other, 1), line("   of which earlier-period invoices (information)", early, 1), line("   Less: 2B invoices not yet booked in Tally, held back", hO, -1),
      line("Other ITC to claim, 4(A)(5)", nO, 1), line("Inward supplies from ISD, 4(A)(4)", isd, 1), line("Reverse charge credit per 2B, 3.1(d) and 4(A)(3)", rcm, 1), line("   Less: reverse charge 2B invoices not yet booked, held back", hR, -1),
      line("Import of goods, 4(A)(1)", imp, 1), line("Less: credit notes", cn, -1), ["Total input credit to claim", r2(tot.igst), r2(tot.cgst), r2(tot.sgst)], [],
      ["B. Not claimed, to follow up", "Tax"], ["In books but not in 2B (vendors to report, or timing)", r2(R.itc.booksNotIn2B)], ["In 2B but not yet booked in Tally, held back this month", r2(held.reduce((a, d) => a + d.b.tax, 0))], [],
      ["C. Sales and tax payable", "IGST", "CGST", "SGST"], ["Outward taxable supplies", "", "", ""], ["Reverse charge payable (from the RCM register)", "", "", ""], ["Less: input credit above", "", "", ""], ["Tax payable", "", "", ""],
      ["Sales are not in the files uploaded, so this part is left blank for the accountant."], [],
      ["How this was worked out"], ["1. The base is the credit shown in GSTR-2B. Credit that is only in Tally cannot be claimed until the vendor reports it."],
      ["2. An invoice that is in 2B but not in books counts as claimed only after you accepted it and marked it Done in To fix in Tally. Pending, ignored or not-yet-done ones are held back."],
      ["3. Decisions on other issue types do not change the amount. They drive the vendor emails and the Tally fix list."],
      [`4. Items decided: ${n("accepted")} accepted of ${R.disc.length}. Pending: ${n("pending")}.`], ["5. Rules R3, R7 and R9 need CA confirmation. Filing on the GST portal stays manual."]];
    const H = [["Vendor", "GSTIN", "2B invoice", "Date", "Period", "IGST", "CGST", "SGST", "Reverse charge", "Your decision"]].concat(held.map((d) => [d.vendor, d.gstin, d.b.invNo, f(d.b.invDate), d.b.period, d.b.igst, d.b.cgst, d.b.sgst, d.b.rcm ? "Yes" : "No", G.status[d.id] === "rejected" ? "Ignored" : G.status[d.id] === "accepted" ? "Accepted, not yet marked done" : "Pending"]));
    const V = [["Vendor", "GSTIN", "Invoices", "Subject", "Status"]].concat(G.EM.map((m) => [m.name, m.gstin, m.count, m.subject, isDone(`e:${m.gstin}`) ? "Done" : "Pending"]));
    const F = [["Vendor", "Invoice", "Issue", "Action", "Status"]].concat(R.disc.filter((d) => d.who === "internal" && G.status[d.id] === "accepted").map((d) => [d.vendor, d.t ? d.t.invNo : d.b.invNo, d.label, d.action, isDone(`t:${d.id}`) ? "Done" : "Pending"]));
    return { A, H, V, F };
  }
  function book(final) {
    const x = threeB(), wb = XLSX.utils.book_new(), f = Recon.fmtDate, ws = XLSX.utils.aoa_to_sheet(x.A);
    ws["!cols"] = [{ wch: 62 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
    const add = (rows, name) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
    XLSX.utils.book_append_sheet(wb, ws, "3B working"); add(x.H, "Held back"); add(x.V, "Vendor follow-up"); add(x.F, "Tally fixes");
    if (final) {
      add(tableRows(), "Discrepancies");
      add([["Vendor", "GSTIN", "Invoice", "Date", "Tally tax", "2B tax"]].concat(G.res.matched.map((m) => [m.b.name, m.b.gstin, m.b.invNo, f(m.b.invDate), m.t.tax, m.b.tax])), "Matched");
      add([["Party", "Invoice", "Date", "Amount", "Why"]].concat(G.res.outside.map((o) => [o.t.party, o.t.invNo, f(o.t.invDate), o.t.gross, o.why])), "Outside the match");
      add([["Vendor", "GSTIN", "Subject", "Email"]].concat(G.EM.map((m) => [m.name, m.gstin, m.subject, m.body])), "Vendor emails");
    }
    return new Blob([XLSX.write(wb, { bookType: "xlsx", type: "array" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }
  const clean = (c) => (typeof c === "number" ? c.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(c == null ? "" : c).replace(/₹/g, "Rs ").replace(/[−–]/g, "-").replace(/[^\x20-\x7E\n]/g, " "));
  async function pdf() {
    await loadScript("/app/jspdf.js"); await loadScript("/app/jspdf-autotable.js");
    const doc = new window.jspdf.jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }), x = threeB(), R = G.res, st = R.stats;
    let y = 40;
    const title = `${clean(G.T.company)} - GST reconciliation, ${Recon.monthLabel(R.rm)}`;
    doc.setFontSize(16); doc.text(title, 40, y); y += 18; doc.setFontSize(9); doc.setTextColor(90);
    doc.text(`Finished ${new Date().toLocaleDateString("en-IN")}. Tally entries ${st.tally}, 2B invoices ${st.b2b}, matched ${st.matched}, discrepancies ${R.disc.length}, outside the match ${st.outside}.`, 40, y); y += 14;
    doc.text("Credit worked out from the accountant's decisions. Rules R3, R7 and R9 need CA confirmation. Filing on the GST portal is manual.", 40, y); doc.setTextColor(0); y += 14;
    const tbl = (head, body, opt) => { doc.autoTable({ startY: y, head: [head.map(clean)], body: body.map((r) => r.map(clean)), styles: { fontSize: 8, cellPadding: 3 }, headStyles: { fillColor: [108, 76, 241] }, margin: { left: 40, right: 40 }, ...(opt || {}) }); y = doc.lastAutoTable.finalY + 18; };
    const head = (t) => { if (y > 520) { doc.addPage(); y = 40; } doc.setFontSize(12); doc.text(t, 40, y); y += 8; };
    head("Input credit for GSTR-3B"); tbl(x.A[3], x.A.slice(4, 14), { columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" } } }); tbl(x.A[15], x.A.slice(16, 18));
    head("Discrepancies and decisions"); const tr = tableRows(); tbl(tr[0], tr.slice(1), { styles: { fontSize: 7, cellPadding: 2 }, columnStyles: { 12: { cellWidth: 150 } } });
    head("Vendor emails"); tbl(x.V[0], x.V.slice(1).length ? x.V.slice(1) : [["None", "", "", "", ""]]);
    head("To fix in Tally"); tbl(x.F[0], x.F.slice(1).length ? x.F.slice(1) : [["None", "", "", "", ""]]);
    head("Held back from the claim"); tbl(x.H[0], x.H.slice(1).length ? x.H.slice(1) : [["None", "", "", "", "", "", "", "", "", ""]], { styles: { fontSize: 7, cellPadding: 2 } });
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120); doc.text(`${title}   Page ${i} of ${n}`, 40, 580); }
    return doc.output("blob");
  }
  const base = () => `${clean(G.T.company).trim()} ${Recon.monthLabel(G.res.rm).replace(" ", "-")}`;

  function saveSection(fin) {
    const msg = h("span", { class: "muted", "aria-live": "polite" });
    const go = async (label, fn) => { try { msg.textContent = "Working…"; await fn(); msg.textContent = ""; } catch (e) { msg.textContent = ""; toast(e.message); } };
    const finish = async () => {
      G.busy = true; draw();
      try {
        await flush();
        const xl = book(true), pd = await pdf();
        await wsApi("POST", `/recon/runs/${G.run}/final`, { filename_base: base(), xlsx: await toB64(xl), pdf: await toB64(pd), summary: summary() });
        toast("Saved to History. The page is clear for the next run.");
        G.run = null; G.info = null; G.confirm = false; G.tab = "history"; G.busy = false;
        await loadRuns(); draw();
      } catch (e) { G.busy = false; G.confirm = false; toast(e.message); draw(); }
    };
    return SEC("Save the result", "Download 3B working gives the GSTR-3B input credit worked out from your decisions. A Tally entry counts once it is accepted and marked Done. Download as Excel saves every list in one workbook. Finish stores the final Excel and PDF in History and starts the next run.",
      row(h("button", { class: "btn primary", type: "button", onclick: () => go("3b", async () => saveBlob(book(false), `GSTR-3B working ${base()}.xlsx`)) }, "Download 3B working"),
        h("button", { class: "btn", type: "button", onclick: () => go("xl", async () => saveBlob(book(true), `GST reconciliation ${base()}.xlsx`)) }, "Download as Excel"), msg),
      fin || G.ro ? null : h("div", { style: "margin-top:14px;padding-top:14px;border-top:1px solid var(--line)" },
        G.confirm
          ? row(h("span", { text: "This stores the final Excel and PDF in History and locks this month. Continue?" }), h("button", { class: "btn primary", type: "button", disabled: G.busy ? true : null, onclick: finish }, G.busy ? "Saving…" : "Save both and finish"), h("button", { class: "btn", type: "button", disabled: G.busy ? true : null, onclick: () => { G.confirm = false; draw(); } }, "Cancel"))
          : row(h("button", { class: "btn", type: "button", onclick: () => { G.confirm = true; draw(); } }, "Finish and start fresh"), hi("Everything is saved automatically while you work. Finish is for when the month is done: it keeps the final Excel and PDF in History for download later, locks this month, and clears the page for the next run."))));
  }

  // ───────────────────────────── Team (owners) ─────────────────────────────
  VIEWS.team = async (el) => {
    $("title").textContent = "Team";
    const t = await wsApi("GET", "/team");
    const owners = t.items.filter((i) => i.role === "owner"), users = t.items.filter((i) => i.role === "user");
    const reload = () => T.go("team");
    const call = async (fn, ok) => { try { await fn(); if (ok) toast(ok); await reload(); } catch (e) { toast(e.message); } };
    const picks = (sel) => t.tasks.map((k) => h("label", { class: "muted", style: "margin-right:12px" }, h("input", { type: "checkbox", value: k.key, checked: sel.includes(k.key) ? true : null }), ` ${k.name}`));
    const chosen = (box) => [...box.querySelectorAll("input[type=checkbox]")].filter((c) => c.checked).map((c) => c.value);

    const ownerRows = owners.map((o) => h("tr", {}, h("td", { text: o.email || o.user_id }), h("td", { class: "muted", text: "Sees everything, including History. Views what users decide." }),
      h("td", {}, owners.length > 1 ? h("button", { class: "btn small danger", type: "button", onclick: () => call(() => wsApi("DELETE", `/team/members/${o.user_id}`), "Owner removed") }, "Remove") : null)));
    const ownerEmail = h("input", { type: "email", placeholder: "Email of the second owner", "aria-label": "Owner email", style: "min-width:240px" });
    const userRows = users.map((u) => {
      const box = h("div", {}, picks(u.tasks));
      box.addEventListener("change", () => call(() => wsApi("PUT", `/team/members/${u.user_id}/tasks`, { tasks: chosen(box) }), "Access updated"));
      return h("tr", {}, h("td", { text: u.email || u.user_id }), h("td", {}, box), h("td", {}, h("button", { class: "btn small danger", type: "button", onclick: () => call(() => wsApi("DELETE", `/team/members/${u.user_id}`), "Person removed") }, "Remove")));
    });
    const newEmail = h("input", { type: "email", placeholder: "Their email", "aria-label": "Email of the person to add", style: "min-width:240px" });
    const newBox = h("div", {}, picks([]));
    el.replaceChildren(h("div", { style: "display:flex;flex-direction:column;gap:16px" },
      h("div", { class: "card" }, h("h3", {}, `Owners (${owners.length} of ${t.max_owners})`, hi("A client can have up to 2 owners with equal rights. Owners see every task and its history, and manage the team. They only view what users decide, unless they are also given the task.")),
        h("div", { class: "wrap" }, h("table", {}, h("tbody", {}, ownerRows))),
        owners.length < t.max_owners ? row(ownerEmail, h("button", { class: "btn small primary", type: "button", onclick: () => call(() => wsApi("POST", "/team/owners", { email: ownerEmail.value.trim() }), "Owner added") }, "Add owner")) : null),
      h("div", { class: "card" }, h("h3", {}, "People and their tasks", hi("A person sees only the tasks ticked here, with each task's history. Untick a task to take it away.")),
        h("p", { class: "muted", text: t.tasks.map((k) => `${k.name}: ${k.used} of ${k.cap} users`).join(" · ") + ". Need more? Ask your agency." }),
        users.length ? h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Person", "Tasks", ""].map((x) => h("th", { text: x })))), h("tbody", {}, userRows))) : h("p", { class: "muted", text: "No one has been added yet." }),
        h("div", { style: "margin-top:14px;padding-top:14px;border-top:1px solid var(--line)" }, h("b", { text: "Add a person" }), row(newEmail, newBox, h("button", { class: "btn small primary", type: "button", onclick: () => call(() => wsApi("POST", "/team/users", { email: newEmail.value.trim(), tasks: chosen(newBox) }), "Person added. They will get an email to sign in.") }, "Add person"))))));
  };
})();
