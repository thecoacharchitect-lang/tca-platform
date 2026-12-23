// The Coach Architect · agency console. Plain JS; server values are always set as text.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const S = { token: sessionStorage.getItem("tca.admin") || "", view: "clients", ws: null, packs: [] };

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "style") el.style.cssText = v; // CSSOM, allowed by the strict CSP (style attributes are not)
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const icon = (d) => {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({ width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, String(v));
    const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); s.append(p);
    return s;
  };
  function toast(msg) { const t = h("div", { class: "toast", role: "status", text: msg }); document.body.append(t); setTimeout(() => t.remove(), 3200); }
  const fmt = (n) => Number(n || 0).toLocaleString("en-IN");
  const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  const stack = (...kids) => h("div", { style: "display:flex;flex-direction:column;gap:10px" }, ...kids);

  async function api(method, path, body) {
    const r = await fetch(`/admin${path}`, { method, headers: { Authorization: `Bearer ${S.token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 401) { lock(); throw new Error("Token not accepted"); }
    if (r.status === 204) return null;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.problems ? j.problems.join(" · ") : j.error || `Error ${r.status}`);
    return j;
  }
  function lock() { sessionStorage.removeItem("tca.admin"); S.token = ""; $("shell").classList.add("hidden"); $("login").classList.remove("hidden"); }
  $("loginForm").addEventListener("submit", (e) => { e.preventDefault(); S.token = $("tokenIn").value.trim(); sessionStorage.setItem("tca.admin", S.token); $("tokenIn").value = ""; start(); });
  $("signout").addEventListener("click", lock);
  $("collapse").addEventListener("click", () => $("gnav").classList.toggle("mini"));
  const phone = () => matchMedia("(max-width:760px)").matches;
  if (phone()) $("gnav").classList.add("mini");

  // Same menu as the approved console design. Billing and Connections come after launch.
  const MENU = [
    ["clients", "Clients", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-7 7-7s7 3 7 7M17 4a4 4 0 0 1 0 8M22 21c0-3-2-6-5-7"],
    ["builder", "Funnel builder", "M3 12h4l3-8 4 16 3-8h4"],
    ["library", "Template library", "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"],
    ["requests", "Change requests", "M12 5v14M5 12h14", "requests"],
    ["usage", "Usage & fair-use", "M4 20V10M10 20V4M16 20v-7M22 20H2"],
    ["alerts", "Alerts", "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4", "alerts"],
    ["billing", "Billing", "M3 6h18v13H3zM3 10h18", null, true],
    ["connections", "Connections", "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1", null, true],
  ];
  S.badges = {};
  function renderMenu() {
    $("menu").replaceChildren(...MENU.map(([key, label, d, badge, soon]) => soon
      ? h("div", { class: "nav soon", title: "Coming after launch" }, h("span", { class: "chip" }, icon(d)), h("span", { class: "t", text: label }), h("span", { class: "soonTag t", text: "SOON" }))
      : h("button", { class: `nav${(S.view === "client" ? "clients" : S.view) === key ? " on" : ""}`, type: "button", "aria-current": (S.view === "client" ? "clients" : S.view) === key ? "page" : null, onclick: () => go(key) }, h("span", { class: "chip" }, icon(d)), h("span", { class: "t", text: label }), badge && S.badges[badge] ? h("span", { class: "badge", text: String(S.badges[badge]) }) : null)));
  }
  async function refreshBadges() {
    try {
      const [r, d] = await Promise.all([api("GET", "/requests"), api("GET", "/dispatches?status=failed")]);
      S.badges = { requests: r.items.filter((x) => x.status === "open").length, alerts: d.items.length };
      renderMenu();
    } catch { /* badges are a nicety */ }
  }
  async function go(view) {
    S.view = view;
    if (phone()) $("gnav").classList.add("mini"); renderMenu(); $("drawer").classList.add("hidden"); $("actions").replaceChildren();
    const el = $("view"); el.replaceChildren(h("p", { class: "muted", text: "Loading…" }));
    try { await VIEWS[view](el); } catch (err) { el.replaceChildren(h("div", { class: "card" }, h("p", { text: err.message }))); }
  }
  function openDrawer(...kids) {
    const d = $("drawer");
    d.replaceChildren(h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn small ghost", type: "button", onclick: () => d.classList.add("hidden") }, "Close")), ...kids.filter(Boolean));
    d.classList.remove("hidden");
  }

  const VIEWS = {
    async client(el) {
      const w = S.client;
      if (!w) return go("clients");
      $("title").textContent = w.name;
      $("actions").append(h("button", { class: "btn small", type: "button", onclick: () => go("clients") }, "← All clients"), openDash(w));
      const tabs = h("div", { class: "row", role: "tablist" });
      const paint = () => tabs.replaceChildren(...SECTIONS.map(([key, label]) => h("button", { class: `btn small${S.section === key ? " primary" : ""}`, type: "button", role: "tab", "aria-selected": String(S.section === key), onclick: () => { S.section = key; S.sub = null; paint(); $("clientBody").replaceChildren(note("Loading…")); drawSection(); } }, label)));
      paint();
      el.replaceChildren(h("div", { style: "display:flex;flex-direction:column;gap:16px" },
        note(`${w.plan} plan · ${w.slug}`), w.status === "closing" ? h("div", {}, h("span", { class: "badge o", text: `Closing · data deleted after ${w.delete_after}` })) : null,
        tabs, h("div", { id: "clientBody", style: "display:flex;flex-direction:column;gap:16px" }, note("Loading…"))));
      await drawSection();
    },

    async clients(el) {
      $("title").textContent = "Clients";
      $("actions").append(h("button", { class: "btn", type: "button", onclick: () => agencyTeam() }, "Agency team"), h("button", { class: "btn primary", type: "button", onclick: () => go("new") }, "+ New workspace"));
      const { items } = await api("GET", "/overview");
      const need = items.filter((w) => w.health !== "healthy").length;
      $("title").textContent = `${items.length} workspace${items.length === 1 ? "" : "s"}${need ? `, ${need} need${need === 1 ? "s" : ""} you` : ""}`;
      if (!items.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "No workspaces yet. Create the first one." })));
      el.replaceChildren(stack(...items.map((w, i) => h("button", { class: "card pick", type: "button", style: `text-align:left;font:inherit;color:inherit;display:flex;flex-wrap:wrap;gap:18px;align-items:center;animation:enter .7s ${i * 0.07}s both`, onclick: () => workspace(w) },
        h("div", { style: "flex:1 1 220px;min-width:0" }, h("div", { class: "row" }, h("span", { class: `dot ${w.health}`, title: w.health }), h("b", { text: w.name })), h("div", { class: "muted", text: `${w.plan} · ${w.slug}${w.status === "closing" ? ` · closing, deleted after ${w.delete_after}` : ""}` })),
        h("div", {}, h("div", { class: "muted", text: "Contacts" }), h("b", { text: fmt(w.contacts) })),
        h("div", {}, h("div", { class: "muted", text: "In funnels" }), h("b", { text: fmt(w.in_funnels) })),
        h("div", {}, h("div", { class: "muted", text: "Approvals" }), h("b", { text: fmt(w.pending_approvals) })),
        h("div", {}, h("div", { class: "muted", text: "Requests" }), h("b", { text: fmt(w.open_requests) })),
        h("div", {}, h("div", { class: "muted", text: "Failed calls" }), h("b", { style: w.failed_dispatches ? "color:#C026D3" : null, text: fmt(w.failed_dispatches) })),
        h("div", { style: "flex:1 1 180px" }, h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "muted", text: "Fair-use this month" }), h("span", { class: "muted", text: w.fair_use ? `${fmt(w.runs_this_month)} / ${fmt(w.fair_use)}` : `${fmt(w.runs_this_month)} · no cap` })),
          h("div", { class: "meter" }, h("i", { class: (w.usage_pct || 0) > 85 ? "hot" : null, style: `width:${Math.min(100, w.usage_pct || 0)}%` })))))));
    },

    async requests(el) {
      $("title").textContent = "Change requests";
      const [{ items }, { items: wss }] = await Promise.all([api("GET", "/requests"), api("GET", "/workspaces")]);
      const name = (id) => (wss.find((w) => w.id === id) || {}).name || "";
      const sel = (r, field, opts) => h("select", { "aria-label": field, onchange: async (e) => { try { await api("PATCH", `/requests/${r.id}`, { [field]: e.target.value }); toast("Saved"); } catch (err) { toast(err.message); } } }, opts.map((o) => h("option", { value: o, selected: r[field] === o ? true : null, text: o.replace("_", " ") })));
      el.replaceChildren(h("div", { class: "wrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Client", "Request", "Size", "Status", "Raised"].map((t) => h("th", { text: t })))),
        h("tbody", {}, items.length ? items.map((r) => h("tr", {}, h("td", { text: name(r.workspace_id) }), h("td", {}, h("b", { text: r.title }), r.details ? h("div", { class: "muted", text: r.details }) : null),
          h("td", {}, sel(r, "size", ["unsized", "small", "medium", "new_flow"])), h("td", {}, sel(r, "status", ["open", "in_progress", "done", "declined"])), h("td", { class: "muted", text: when(r.created_at) }))) : h("tr", {}, h("td", { colspan: "5", class: "muted", text: "No requests." }))))));
    },

    async alerts(el) {
      $("title").textContent = "Alerts · failed Keystone calls";
      const { items } = await api("GET", "/dispatches?status=failed");
      if (!items.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "Every call reached Keystone." })));
      el.replaceChildren(stack(...items.map((d) => h("div", { class: "card row", style: "justify-content:space-between" },
        h("div", {}, h("b", { text: d.keystone_path }), h("div", { class: "muted", text: `${d.kind} · ${d.event} · ${d.attempts} tries · ${when(d.created_at)}` }), d.last_error ? h("div", { class: "muted", text: d.last_error }) : null),
        h("button", { class: "btn primary small", type: "button", onclick: async () => { try { const r = await api("POST", `/dispatches/${d.id}/retry`); toast(r.dispatch.status === "sent" ? "Sent" : `Still failing: ${r.dispatch.last_error || ""}`); go("alerts"); refreshBadges(); } catch (err) { toast(err.message); } } }, "Send again")))));
    },

    async new(el) {
      $("title").textContent = "New workspace";
      const f = {
        name: h("input", { required: true }), slug: h("input", { required: true, pattern: "[a-z0-9][a-z0-9-]{1,40}", placeholder: "e.g. travelco" }),
        plan: h("select", {}, ["starter", "growth", "scale", "internal"].map((p) => h("option", { value: p, text: p }))),
        currency: h("input", { value: "INR", maxlength: "3" }), timezone: h("input", { value: "Asia/Kolkata" }),
      };
      f.name.addEventListener("input", () => { if (!f.slug.dataset.touched) f.slug.value = f.name.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40); });
      f.slug.addEventListener("input", () => { f.slug.dataset.touched = "1"; });
      const form = h("form", { class: "card", style: "max-width:520px;display:flex;flex-direction:column;gap:10px", onsubmit: async (e) => {
        e.preventDefault();
        try {
          const r = await api("POST", "/workspaces", { name: f.name.value, slug: f.slug.value, plan: f.plan.value, currency: f.currency.value, timezone: f.timezone.value });
          toast(`${r.workspace.name} created`); go("clients");
        } catch (err) { toast(err.message); }
      } }, ...Object.entries(f).map(([k, i]) => h("label", { class: "f" }, k, i)), h("div", {}, h("button", { class: "btn primary", type: "submit" }, "Create workspace")));
      el.replaceChildren(form);
    },
    async usage(el) {
      $("title").textContent = "Usage & fair-use";
      const { items } = await api("GET", "/overview");
      el.replaceChildren(h("div", { class: "wrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Client", "Plan", "Automation runs this month", "Fair-use", ""].map((t) => h("th", { text: t })))),
        h("tbody", {}, items.map((w) => h("tr", {}, h("td", {}, h("b", { text: w.name })), h("td", { text: w.plan }), h("td", { text: fmt(w.runs_this_month) }), h("td", { text: w.fair_use ? fmt(w.fair_use) : "no cap" }),
          h("td", { style: "min-width:180px" }, h("div", { class: "meter" }, h("i", { class: (w.usage_pct || 0) > 85 ? "hot" : null, style: `width:${Math.min(100, w.usage_pct || 0)}%` })))))))));
    },

    async library(el) {
      $("title").textContent = "Template library";
      const [{ items }, { items: wss }] = await Promise.all([api("GET", "/templates"), api("GET", "/workspaces")]);
      const groups = {};
      for (const t of items) (groups[t.industry] ??= []).push(t);
      const use = (t) => {
        const ws = h("select", { "aria-label": "Workspace" }, wss.map((w) => h("option", { value: w.id, text: w.name })));
        openDrawer(h("h2", { text: t.name }), h("p", { class: "muted", text: `${t.industry} · runs on ${plural(t.record_type)}` }), h("p", { class: "flow", text: t.stages.join(" → ") }),
          h("label", { class: "f" }, "Add to workspace (as a draft)", ws),
          h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn primary", type: "button", onclick: async () => {
            try { const r = await api("POST", `/workspaces/${ws.value}/funnels/from-template`, { template: t.key }); if (!r.created.length) return toast("That workspace already has a funnel with this key"); toast("Added as a draft"); openBuilder(ws.value, r.created[0]); } catch (err) { toast(err.message); }
          } }, "Add and open in builder")),
          t.built_in ? null : h("button", { class: "btn small ghost", type: "button", style: "margin-top:18px", onclick: async () => { if (!confirm(`Delete the template ${t.name}?`)) return; try { await api("DELETE", `/templates/${t.key}`); toast("Deleted"); go("library"); } catch (err) { toast(err.message); } } }, "Delete template"));
      };
      el.replaceChildren(stack(...Object.entries(groups).map(([g, ts]) => h("div", {}, h("h3", { text: g }),
        h("div", { class: "tmpl" }, ts.map((t, i) => h("button", { class: "card pick", type: "button", style: `text-align:left;font:inherit;color:inherit;animation:enter .6s ${i * 0.05}s both`, onclick: () => use(t) },
          h("div", { class: "row", style: "justify-content:space-between" }, h("b", { text: t.name }), h("span", { class: t.built_in ? "badge g" : "badge v", text: t.built_in ? "built-in" : "saved" })),
          h("div", { class: "muted", style: "margin:4px 0 8px", text: `runs on ${plural(t.record_type)} · ${t.stages.length} stages` }),
          h("div", { class: "flow", text: t.stages.join(" → ") }))))))));
    },

    async builder(el) {
      const wss = (await api("GET", "/workspaces")).items;
      if (!wss.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "Create a workspace first." })));
      S.b ??= { ws: wss[0].id, key: null };
      if (!wss.some((w) => w.id === S.b.ws)) S.b.ws = wss[0].id;
      const wsRow = wss.find((w) => w.id === S.b.ws);
      const funnels = (await api("GET", `/workspaces/${S.b.ws}/funnel-list`)).items;
      if (!S.b.key && funnels.length) S.b.key = funnels[0].key;
      $("title").textContent = "Funnel builder";
      const wsPick = h("select", { "aria-label": "Workspace", onchange: (e) => { S.b = { ws: e.target.value, key: null }; go("builder"); } }, wss.map((w) => h("option", { value: w.id, selected: w.id === S.b.ws ? true : null, text: w.name })));
      const newBtn = h("button", { class: "btn small", type: "button", onclick: () => newFunnel(wsRow) }, "+ New funnel");
      if (!S.b.key) return el.replaceChildren(h("div", { class: "row", style: "margin-bottom:14px" }, wsPick, newBtn), h("div", { class: "card" }, h("p", { text: "This workspace has no funnels yet. Start one, or add one from the template library." })));
      const design = await api("GET", `/workspaces/${S.b.ws}/funnels/${S.b.key}/design`);
      renderBuilder(el, wsRow, design, wsPick, newBtn);
    },
  };

  // Agency admins sign in to the client dashboard and work in every client's workspace.
  // For staff who handle only some clients, invite them to those workspaces as account managers.
  async function agencyTeam() {
    openDrawer(h("p", { class: "muted", text: "Loading…" }));
    try {
      const { items } = await api("GET", "/team");
      const email = h("input", { type: "email", required: true, placeholder: "you@thecoacharchitect.com", "aria-label": "Email" });
      openDrawer(
        h("h2", { text: "Agency team" }),
        h("p", { class: "muted", text: "Agency admins sign in at the client dashboard and can work in every client's workspace, even when \"Client can edit\" is off. Everything they change is logged under their name. They see approvals but can't decide them: those stay the client's." }),
        items.length ? h("ul", {}, items.map((m) => h("li", { class: "row", style: "justify-content:space-between" }, h("span", { text: m.email || m.user_id.slice(0, 8) + "…" }),
          h("button", { class: "btn small ghost", type: "button", onclick: async () => { try { await api("DELETE", `/team/${m.user_id}`); toast("Removed"); agencyTeam(); } catch (err) { toast(err.message); } } }, "Remove")))) : h("p", { class: "muted", text: "Nobody yet. Add yourself first." }),
        h("form", { class: "row", onsubmit: async (e) => { e.preventDefault(); try { await api("POST", "/team", { email: email.value }); toast("Added to the agency team"); agencyTeam(); } catch (err) { toast(err.message); } } }, email, h("button", { class: "btn small primary", type: "submit" }, "Add")),
        h("p", { class: "muted", style: "margin-top:12px", text: "Staff who handle only some clients: open that client and invite them as \"Account manager (agency)\"." }));
    } catch (err) { toast(err.message); }
  }

  const TASK_NAMES = { gst_recon: "GST reconciliation", marketing: "Marketing" };
  const ROLE_LABEL = { owner: "Owner (client)", approver: "Approver (client)", viewer: "Viewer (client)", account_manager: "Account manager (agency)", builder: "Builder (agency)", user: "Task user (client)" };

  // ── Client settings: one page per client, agency only ──
  // These five tabs are fixed. A new module is one more entry in MODULES, never a new tab or column.
  const SECTIONS = [["business", "Business"], ["people", "People"], ["modules", "Modules"], ["connections", "Connections"], ["account", "Account"]];
  function workspace(w) { S.client = w; S.section = "business"; S.sub = null; go("client"); }
  function open(section, sub = null) { S.section = section; S.sub = sub; go("client"); }
  const card = (title, ...kids) => h("div", { class: "card", style: "max-width:820px;display:flex;flex-direction:column;gap:10px" }, title ? h("h3", { text: title }) : null, ...kids);
  const note = (text) => h("p", { class: "muted", text });
  const openDash = (w, view, label = "Open their dashboard") => h("button", { class: "btn small", type: "button", onclick: () => window.open(`/app?console=${w.id}${view ? `&open=${view}` : ""}`, "_blank") }, `${label} ↗`);
  // Two-step buttons (no browser pop-ups): the first click asks, the second does it.
  function armed(label, ask, run, cls = "btn small ghost") {
    const b = h("button", { class: cls, type: "button", onclick: () => {
      if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = ask; b.classList.add("danger"); setTimeout(() => { if (b.isConnected) { b.dataset.armed = ""; b.textContent = label; b.classList.remove("danger"); } }, 5000); return; }
      run();
    } }, label);
    return b;
  }
  // Runs a change, says what happened, and redraws the section.
  async function change(fn, done) { try { await fn(); if (done) toast(done); } catch (err) { toast(err.message); } await drawSection(); }

  // ── Standard building blocks: every list and every module page uses these ──
  const rowList = (rows) => h("div", { style: "display:flex;flex-direction:column" }, ...rows);
  const ROW = "display:flex;flex-wrap:wrap;gap:8px 16px;justify-content:space-between;align-items:center;padding:12px 0;border-top:1px solid var(--line)";
  const linkRow = (title, sub, end, onclick) => h("button", { type: "button", style: `${ROW};border-width:1px 0 0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer;width:100%`, onclick },
    h("span", {}, h("b", { text: title }), h("span", { class: "muted", style: "display:block", text: sub })), h("span", { class: "row" }, end instanceof Node ? end : h("span", { class: "muted", text: end }), h("span", { "aria-hidden": "true", text: "›" })));
  const backTo = (label, section) => h("div", {}, h("button", { class: "btn small ghost", type: "button", onclick: () => open(section) }, `← ${label}`));
  const accounts = async (w) => (await api("GET", `/workspaces/${w.id}/marketing/connections`)).apps;
  const accountRow = (a, sub) => {
    const c = a.connection, ok = c && c.status === "ok";
    return h("div", { style: ROW }, h("span", {}, h("b", { text: a.name }), h("span", { class: "muted", style: "display:block", text: [c && c.label, c && c.detail, sub].filter(Boolean).join(" · ") })),
      h("span", { class: `badge ${ok ? "v" : "o"}`, text: !c ? "Not connected" : ok ? "Connected" : c.status === "broken" ? "Not working" : "Not checked" }));
  };

  // One entry per module. Each gets the same page: status, people, setup, connections, activity.
  const platformsOn = async (w) => {
    const d = await api("GET", `/workspaces/${w.id}/marketing`);
    return { d, on: Object.entries(d.catalog.platforms).filter(([k]) => d.settings?.platforms?.[k]?.on).map(([, name]) => name) };
  };
  const MODULES = [
    { key: "gst_recon", name: TASK_NAMES.gst_recon, log: /recon|gst/i, async setup(w) { return [note("Runs and history are in their dashboard."), h("div", {}, openDash(w, "gst", "Open GST reconciliation"))]; } },
    { key: "marketing", name: TASK_NAMES.marketing, log: /marketing/i, connections: true,
      async state(w) { return (await platformsOn(w)).on.length ? "" : "Needs setup"; },
      async setup(w) { const { d, on } = await platformsOn(w); return [h("p", { text: on.length ? `Platforms switched on: ${on.join(", ")}` : "No platform is switched on yet." }), note(`Library: ${d.items.length} items, ${d.media.length} photos and files`), h("div", {}, openDash(w, "marketing", "Open marketing setup"))]; } },
  ];

  async function modulePage(w, m) {
    const [{ items: mods }, team] = await Promise.all([api("GET", `/workspaces/${w.id}/modules`), api("GET", `/workspaces/${w.id}/team`)]);
    const on = mods.find((x) => x.task_key === m.key);
    const extra = h("input", { type: "number", min: "0", max: "50", value: String(on ? on.extra_users : 0), "aria-label": `Extra users for ${m.name}`, style: "width:80px", disabled: on ? null : true });
    const save = (enabled) => change(() => api("PUT", `/workspaces/${w.id}/modules`, { tasks: [{ key: m.key, enabled, extra_users: Math.max(0, parseInt(extra.value, 10) || 0) }] }), enabled ? `${m.name} saved` : `${m.name} off`);
    const head = [backTo("All modules", "modules"),
      card(m.name, h("div", { class: "row" }, h("span", { class: "badge " + (on ? "v" : "g"), text: on ? "On" : "Off" }), h("label", { class: "muted" }, "Extra users "), extra,
        h("button", { class: on ? "btn small" : "btn small primary", type: "button", onclick: () => save(true) }, on ? "Save seats" : "Turn on"), on ? armed("Turn off", `Turn off ${m.name}?`, () => save(false), "btn small") : null),
        note("Includes the owners plus 2 users. Extra users are an upgrade."))];
    if (!on) return head;
    const workers = team.items.filter((p) => p.tasks.includes(m.key));
    const setup = await m.setup(w);
    const apps = m.connections ? await accounts(w).catch((err) => err) : null;
    const log = h("div", {}, h("button", { class: "btn small", type: "button", onclick: async () => {
      try {
        const items = (await api("GET", `/workspaces/${w.id}/audit`)).items.filter((a) => m.log.test(`${a.action} ${a.target || ""}`)).slice(0, 50);
        log.replaceChildren(items.length ? h("ul", { style: "max-height:260px;overflow:auto" }, items.map((a) => h("li", { text: `${new Date(a.at).toLocaleString("en-IN")} · ${a.actor_kind} · ${a.action}` }))) : note("Nothing logged yet."));
      } catch (err) { toast(err.message); }
    } }, "Show activity"));
    return [...head,
      card("People who can work on it", workers.length ? rowList(workers.map((p) => linkRow(p.email || p.user_id.slice(0, 8) + "…", ROLE_LABEL[p.role], "", () => open("people", p.user_id)))) : note("Nobody yet. Open a person under People and choose Can work.")),
      card("Setup", ...setup),
      card("Connections needed", apps === null ? note("None.") : apps instanceof Error ? note(apps.message) : rowList(apps.map((a) => accountRow(a)))),
      card("Activity", log)];
  }

  function funnelsPage(w, funnels) {
    const pack = h("select", { "aria-label": "Pack" }, S.packs.map((p) => h("option", { value: p.key, text: `${p.name} (${p.funnels.length} funnels)` })));
    return [backTo("All modules", "modules"),
      card("Funnels", funnels.length ? rowList(funnels.map((f) => linkRow(f.name, `${f.total} in it`, "", () => openBuilder(w.id, f.key)))) : note("No funnels yet."),
        h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); change(async () => { const r = await api("POST", `/workspaces/${w.id}/funnels/install`, { pack: pack.value }); toast(`Installed ${r.created.length}, skipped ${r.skipped.length}`); }); } }, pack, h("button", { class: "btn small primary", type: "submit" }, "Install pack")),
        h("div", {}, h("button", { class: "btn small", type: "button", onclick: () => openBuilder(w.id, null) }, "Open funnel builder")))];
  }

  function personPage(w, m, team, who, given, takes) {
    const roleSel = h("select", { "aria-label": `Role for ${who}`, onchange: (e) => change(() => api("POST", `/workspaces/${w.id}/members`, { user_id: m.user_id, role: e.target.value }), `${who} is now ${ROLE_LABEL[e.target.value]}`) },
      Object.keys(ROLE_LABEL).map((r) => h("option", { value: r, selected: r === m.role ? true : null, text: ROLE_LABEL[r] })));
    const none = m.role === "owner" ? "View only" : "No access";
    const picks = team.tasks.map((t) => h("select", { "aria-label": `${t.name} access`, "data-key": t.key, style: "min-width:150px" },
      h("option", { value: "", text: none }), h("option", { value: "work", text: "Can work", selected: given.includes(t.key) ? true : null })));
    const rows = team.tasks.map((t, i) => h("div", { style: ROW }, h("b", { text: t.name }), picks[i]));
    const saveAccess = () => change(() => api("PUT", `/workspaces/${w.id}/team/members/${m.user_id}/tasks`, { tasks: picks.filter((p) => p.value).map((p) => p.dataset.key) }), "Access updated");
    for (const p of picks) p.addEventListener("change", saveAccess);
    // A search box appears only when the list is long.
    const search = team.tasks.length > 8 ? h("input", { type: "search", placeholder: "Find a module", "aria-label": "Find a module", oninput: (e) => { const q = e.target.value.toLowerCase(); rows.forEach((r, i) => { r.style.display = team.tasks[i].name.toLowerCase().includes(q) ? "flex" : "none"; }); } }) : null;
    return [backTo("All people", "people"),
      card(who, h("label", { class: "f" }, "Role", roleSel)),
      card("Module access", !takes ? note("This role has no module access to set.") : team.tasks.length ? h("div", {}, search, rowList(rows)) : note("Switch a module on first, under Modules.")),
      card(null, h("div", {}, armed("Remove this person", `Remove ${who}?`, () => { S.sub = null; change(() => api("DELETE", `/workspaces/${w.id}/members/${m.user_id}`), `${who} removed`); }, "btn small")))];
  }

  let draw = 0;
  async function drawSection() {
    const w = S.client, key = S.section, mine = ++draw, box = $("clientBody");
    if (!box) return;
    let kids;
    try { kids = await PARTS[key](w); } catch (err) { kids = [card(null, h("p", { text: err.message }))]; }
    if (mine === draw && box.isConnected) box.replaceChildren(...kids.filter(Boolean));
  }

  const PARTS = {
    async business(w) {
      const f = (label, el) => h("label", { class: "f" }, label, el);
      const name = h("input", { value: w.name, required: true, maxlength: 120 });
      const slug = h("input", { value: w.slug, required: true, pattern: "[a-z0-9][a-z0-9-]{1,40}" });
      const plan = h("select", {}, ["starter", "growth", "scale", "internal"].map((p) => h("option", { value: p, selected: p === w.plan ? true : null, text: p })));
      const currency = h("input", { value: w.currency || "INR", required: true, pattern: "[A-Z]{3}", maxlength: 3 });
      const tz = h("input", { value: w.timezone || "Asia/Kolkata", required: true });
      return [card("Business details", h("form", { style: "display:flex;flex-direction:column;gap:12px", onsubmit: async (e) => {
        e.preventDefault();
        try {
          const { workspace: row } = await api("PATCH", `/workspaces/${w.id}`, { name: name.value.trim(), slug: slug.value.trim(), plan: plan.value, currency: currency.value.trim().toUpperCase(), timezone: tz.value.trim() });
          toast("Saved"); Object.assign(w, row); go("client");
        } catch (err) { toast(err.message); }
      } }, f("Name", name), f("Address (slug)", slug), f("Plan", plan), f("Currency (3 letters, e.g. INR, AED)", currency), f("Time zone (e.g. Asia/Kolkata, Asia/Dubai)", tz),
        h("div", {}, h("button", { class: "btn primary small", type: "submit" }, "Save"))))];
    },

    async people(w) {
      const [{ items: members }, team] = await Promise.all([api("GET", `/workspaces/${w.id}/members`), api("GET", `/workspaces/${w.id}/team`)]);
      const nameOf = (m) => m.email || m.user_id.slice(0, 8) + "…";
      const tasksOf = (m) => (team.items.find((t) => t.user_id === m.user_id) || {}).tasks || [];
      const takesModules = (m) => m.role === "owner" || m.role === "user";
      const person = S.sub && members.find((m) => m.user_id === S.sub);
      if (person) return personPage(w, person, team, nameOf(person), tasksOf(person), takesModules(person));
      const email = h("input", { type: "email", required: true, placeholder: "client@example.com", "aria-label": "Email", style: "min-width:240px" });
      const role = h("select", { "aria-label": "Role" }, ["owner", "user", "approver", "viewer", "account_manager"].map((r) => h("option", { value: r, text: ROLE_LABEL[r] })));
      return [
        card("People", members.length ? rowList(members.map((m) => linkRow(nameOf(m), ROLE_LABEL[m.role] + (m.telegram_chat_id ? " · Telegram linked" : ""),
          takesModules(m) ? `Works on ${tasksOf(m).filter((k) => team.tasks.some((t) => t.key === k)).length} of ${team.tasks.length} modules` : "", () => open("people", m.user_id)))) : note("Nobody yet.")),
        card("Invite a person", h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); change(() => (role.value === "user" ? api("POST", `/workspaces/${w.id}/team/users`, { email: email.value, tasks: [] }) : api("POST", `/workspaces/${w.id}/invite`, { email: email.value, role: role.value })), "Invite sent"); } }, email, role, h("button", { class: "btn small primary", type: "submit" }, "Invite"))),
      ];
    },

    async modules(w) {
      if (MODULES.some((m) => m.key === S.sub)) return modulePage(w, MODULES.find((m) => m.key === S.sub));
      const [{ items: mods }, { items: funnels }, team] = await Promise.all([api("GET", `/workspaces/${w.id}/modules`), api("GET", `/workspaces/${w.id}/funnels`), api("GET", `/workspaces/${w.id}/team`)]);
      const rows = await Promise.all(MODULES.map(async (m) => {
        const on = mods.some((x) => x.task_key === m.key);
        const people = team.items.filter((p) => p.tasks.includes(m.key)).length;
        const state = on && m.state ? await m.state(w).catch(() => "") : "";
        return linkRow(m.name, on ? [`${people} ${people === 1 ? "person" : "people"}`, state].filter(Boolean).join(" · ") : "Not switched on", h("span", { class: "badge " + (on ? "v" : "g"), text: on ? "On" : "Off" }), () => open("modules", m.key));
      }));
      rows.push(linkRow("Funnels", `${funnels.length} funnel${funnels.length === 1 ? "" : "s"}`, "", () => open("modules", "funnels")));
      if (S.sub === "funnels") { if (!S.packs.length) S.packs = (await api("GET", "/packs")).items; return funnelsPage(w, funnels); }
      return [card("Modules", rowList(rows))];
    },

    async connections(w) {
      const { items: mods } = await api("GET", `/workspaces/${w.id}/modules`);
      const using = MODULES.filter((m) => m.connections && mods.some((x) => x.task_key === m.key));
      if (!using.length) return [card("Connections", note("No switched-on module needs a connected account."))];
      const apps = await accounts(w);
      return [card("Connections", note("Each account is connected once. Only the client can press Connect, from their own login."),
        rowList(apps.map((a) => accountRow(a, `Used by: ${using.map((m) => m.name).join(", ")}`))), h("div", {}, openDash(w, "connections", "Manage in their dashboard")))];
    },

    async account(w) {
      const closing = w.status === "closing";
      const setStatus = (status) => change(async () => { const r = await api("PATCH", `/workspaces/${w.id}`, { status }); Object.assign(w, r.workspace); }, status === "closing" ? "Workspace closing" : "Workspace reopened").then(() => go("client"));
      const log = h("div", {}, h("button", { class: "btn small", type: "button", onclick: async () => {
        try {
          const { items } = await api("GET", `/workspaces/${w.id}/audit`);
          log.replaceChildren(items.length ? h("ul", { style: "max-height:260px;overflow:auto" }, items.slice(0, 50).map((a) => h("li", { text: `${new Date(a.at).toLocaleString("en-IN")} · ${a.actor_kind} · ${a.action}${a.target ? " · " + a.target : ""}` }))) : note("Nothing logged yet."));
        } catch (err) { toast(err.message); }
      } }, "Show activity log"));
      return [
        card("Client can edit", note(w.client_can_edit ? "On: the client can add and import contacts, move records and add notes themselves." : "Off (done-for-you): the client sees everything, approves, ticks off tasks and raises change requests. Your agency team and automations do the rest."),
          h("div", {}, h("button", { class: w.client_can_edit ? "btn small" : "btn small primary", type: "button", onclick: () => change(async () => { const r = await api("PATCH", `/workspaces/${w.id}`, { client_can_edit: !w.client_can_edit }); Object.assign(w, r.workspace); }, w.client_can_edit ? "Client can edit: off" : "Client can edit: on") }, w.client_can_edit ? "Turn off (done-for-you)" : "Turn on"))),
        card("Activity log", log),
        card("Closing", note(closing ? "Changes are stopped. The client can still read and download. Reopen to undo." : "Stops all changes now; the client keeps reading and downloading for 30 days, then everything is deleted."),
          h("div", {}, closing ? h("button", { class: "btn small primary", type: "button", onclick: () => setStatus("active") }, "Reopen workspace") : armed("Close workspace", `Close ${w.name}? Data is deleted in 30 days`, () => setStatus("closing"), "btn small"))),
      ];
    },
  };

  // ── Funnel builder screen (approved "Custom funnel builder" design) ──
  const EVENTS = [["enter", "On enter", "Runs the moment a record arrives here"], ["wait", "While waiting", "Runs once if a record sits here too long"], ["exit", "On exit", "Runs as the record moves on"]];
  const RT = { contact: "Contact", company: "Company", deal: "Deal", order: "Order", ticket: "Ticket" };
  const plural = (rt) => (rt === "company" ? "companies" : `${rt}s`);
  const slugKey = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "s_$1").slice(0, 40) || "stage";

  function renderBuilder(el, wsRow, design, wsPick, newBtn) {
    // Working copy; nothing is saved until "Save changes".
    const D = {
      name: design.funnel.name, kind: design.funnel.kind,
      stages: design.stages.map((s) => ({ id: s.id, key: s.key, name: s.name, wait_hours: s.wait_hours, checklist: s.checklist.map((c) => ({ ...c })), steps: s.steps.map((x) => ({ event: x.event, app: x.app || "Other", label: x.label, path: x.path })), in_it: s.in_it })),
      links: design.links.map((l) => ({ exit_event: l.exit_event, to: l.to })),
    };
    let picked = Math.min(S.b.picked ?? 0, D.stages.length - 1);
    let dirty = false;
    const isDraft = design.funnel.status === "draft";
    const mark = () => { dirty = true; dirtyEl.textContent = "Unsaved changes"; };
    const dirtyEl = h("span", { class: "dirty", role: "status" });
    const funnelPick = h("select", { "aria-label": "Funnel", onchange: (e) => { if (dirty && !confirm("Leave without saving?")) { e.target.value = S.b.key; return; } S.b.key = e.target.value; S.b.picked = 0; go("builder"); } },
      design.funnels.map((f) => h("option", { value: f.key, selected: f.key === design.funnel.key ? true : null, text: `${f.name}${f.status === "draft" ? " (draft)" : ""}` })));

    const save = async () => {
      try {
        const body = { name: D.name, kind: D.kind, stages: D.stages.map(({ in_it, ...s }) => s), links: D.links.filter((l) => l.exit_event && l.to) };
        await api("PUT", `/workspaces/${S.b.ws}/funnels/${S.b.key}/design`, body);
        dirty = false; toast("Saved"); S.b.picked = picked; go("builder");
      } catch (err) { toast(err.message); }
    };
    const needSaved = () => { if (dirty) { toast("Save your changes first"); return false; } return true; };

    $("actions").replaceChildren(...[
      dirtyEl,
      h("button", { class: "btn", type: "button", onclick: async () => { if (!needSaved()) return; try { const r = await api("GET", `/workspaces/${S.b.ws}/funnels/${S.b.key}/simulate`); openDrawer(h("h2", { text: "Test run" }), h("p", { class: "muted", text: "What happens to one record, step by step. Nothing is sent." }), h("ul", { class: "sim", style: "list-style:none;padding:0" }, r.steps.map((x) => h("li", {}, h("span", { class: "t", text: x.hour === undefined ? "" : x.hour ? `+${x.hour} h` : "now" }), h("span", {}, x.app ? h("span", { class: "badge v", style: "margin-right:6px", text: x.app }) : null, x.text, x.path ? h("div", { class: "muted", style: "font-size:11px", text: x.path }) : null))))); } catch (err) { toast(err.message); } } }, "Test run"),
      h("button", { class: "btn", type: "button", onclick: async () => { if (!needSaved()) return; const name = prompt("Template name", D.name); if (!name) return; const industry = prompt("Industry (e.g. Travel, Coaching)", "") || null; try { await api("POST", `/workspaces/${S.b.ws}/funnels/${S.b.key}/save-template`, { name, industry, key: slugKey(name) }); toast("Saved to the template library"); } catch (err) { toast(err.message); } } }, "Save as template"),
      h("button", { class: "btn", type: "button", onclick: save }, "Save changes"),
      isDraft ? h("button", { class: "btn primary", type: "button", onclick: async () => { if (!needSaved()) return; try { await api("POST", `/workspaces/${S.b.ws}/funnels/${S.b.key}/send-for-approval`); toast("Sent to the client for approval"); } catch (err) { toast(err.message); } } }, "Send to client for approval") : null,
    ].filter(Boolean));

    const total = D.stages.reduce((t, s) => t + s.in_it, 0);
    const nameIn = h("input", { value: D.name, "aria-label": "Funnel name", style: "font:600 26px 'Space Grotesk',sans-serif;padding:4px 10px;width:min(520px,100%)", oninput: (e) => { D.name = e.target.value; mark(); } });
    const kindSel = h("select", { "aria-label": "Kind", onchange: (e) => { D.kind = e.target.value; mark(); } }, ["marketing", "main", "nurture", "operations", "support"].map((k) => h("option", { value: k, selected: k === D.kind ? true : null, text: k })));

    const stageBar = h("div", { class: "stagebar" });
    const editor = h("div");

    function drawStages() {
      const entry = h("div", { class: "dash" }, h("div", { class: "h", text: "Entry" }),
        design.entries.length ? design.entries.map((e) => h("div", { style: "margin-top:6px" }, h("b", { style: "color:var(--ink);font-size:13px", text: e.exit_event.replace(/_/g, " ") }), h("div", { text: `from ${e.from_name}` }))) : h("div", { style: "margin-top:6px", text: "Entered by an automation or by hand" }));
      const exits = h("div", { style: "flex:0 0 200px;display:flex;flex-direction:column;gap:8px" },
        D.links.map((l, i) => h("div", { class: i % 2 ? "dash sky" : "dash" }, h("div", { class: "h", text: "Exit" }),
          h("input", { value: l.exit_event, placeholder: "e.g. won", "aria-label": "Exit event", style: "margin-top:6px;padding:6px 8px;width:100%;box-sizing:border-box", oninput: (e) => { l.exit_event = slugKey(e.target.value); mark(); }, onchange: (e) => { e.target.value = l.exit_event; } }),
          h("div", { class: "row", style: "margin-top:6px;gap:6px" }, h("span", { text: "→" }), h("select", { "aria-label": "Starts funnel", style: "padding:6px 8px;flex:1;min-width:0", onchange: (e) => { l.to = e.target.value; mark(); } }, h("option", { value: "", text: "choose funnel" }), design.funnels.filter((f) => f.key !== design.funnel.key).map((f) => h("option", { value: f.key, selected: f.key === l.to ? true : null, text: f.name }))),
            h("button", { class: "x", type: "button", "aria-label": "Remove exit", onclick: () => { D.links.splice(i, 1); mark(); drawStages(); } }, "×")))),
        h("button", { class: "addstep", type: "button", onclick: () => { D.links.push({ exit_event: "", to: "" }); mark(); drawStages(); } }, "+ Add exit"));
      stageBar.replaceChildren(entry, h("div", { class: "lnk" }),
        ...D.stages.flatMap((s, i) => [
          h("button", { class: `stg pick${i === picked ? " on" : ""}`, type: "button", style: `animation-delay:${i * 0.06}s`, onclick: () => { picked = i; drawStages(); drawEditor(); } },
            h("div", { class: "n", text: `Stage ${i + 1}${s.in_it ? ` · ${s.in_it} in it` : ""}` }), h("b", { text: s.name || "Untitled" }), h("div", { class: "a", text: `${s.steps.length} automation${s.steps.length === 1 ? "" : "s"}${s.wait_hours ? ` · waits ${s.wait_hours} h` : ""}` })),
          h("div", { class: "lnk" })]),
        exits);
    }

    function drawEditor() {
      const s = D.stages[picked];
      const stepNo = () => s.steps.length + 1;
      const col = ([ev, title, hint]) => {
        const rows = s.steps.map((x, idx) => ({ x, idx })).filter((r) => r.x.event === ev);
        return h("div", { class: "card" },
          h("div", { class: "row", style: "justify-content:space-between;align-items:baseline" }, h("h3", { style: "margin:0", text: title }), h("span", { class: "muted", style: "font-size:12px", text: s.name })),
          h("div", { class: "muted", style: "font-size:12px;margin-top:4px", text: hint }),
          ev === "wait" ? h("label", { class: "row", style: "gap:8px;margin-top:10px;font-size:13px;color:var(--muted)" }, "After", h("input", { type: "number", min: "1", max: "2160", value: s.wait_hours ?? "", placeholder: "—", style: "width:90px;padding:7px 9px", "aria-label": "Wait hours", oninput: (e) => { s.wait_hours = e.target.value ? Number(e.target.value) : null; mark(); drawStages(); } }), "hours") : null,
          h("div", { style: "display:flex;flex-direction:column;gap:8px;margin-top:12px" },
            rows.map(({ x, idx }) => h("div", { class: "steprow" },
              h("select", { class: "appsel", "aria-label": "App", onchange: (e) => { x.app = e.target.value; mark(); } }, design.apps.map((a) => h("option", { value: a, selected: a === x.app ? true : null, text: a }))),
              h("div", { class: "grow" },
                h("input", { value: x.label, placeholder: "What happens, in plain words", "aria-label": "Step", oninput: (e) => { x.label = e.target.value; mark(); } }),
                h("input", { class: "path", value: x.path, "aria-label": "Keystone path", title: "The Keystone scenario this step runs", oninput: (e) => { x.path = e.target.value.trim(); mark(); } })),
              h("button", { class: "x", type: "button", "aria-label": "Remove step", onclick: () => { s.steps.splice(idx, 1); mark(); drawStages(); drawEditor(); } }, "×"))),
            h("button", { class: "addstep", type: "button", onclick: () => { s.steps.push({ event: ev, app: ev === "wait" ? "Timer" : "Email", label: "", path: `${wsRow.slug}/${s.key.replace(/_/g, "-")}-${ev}-${stepNo()}` }); mark(); drawStages(); drawEditor(); } }, "+ Add step")));
      };
      const tasks = h("div", { class: "card", style: "margin-top:16px" },
        h("h3", { style: "margin:0", text: "Tasks created on entry" }), h("div", { class: "muted", style: "font-size:12px;margin-top:4px", text: "Checklist for the client's team when a record reaches this stage. {name} becomes the record's name." }),
        h("div", { style: "display:flex;flex-direction:column;gap:8px;margin-top:12px" },
          s.checklist.map((t, i) => h("div", { class: "steprow" }, h("div", { class: "grow" }, h("input", { value: t.title, "aria-label": "Task", placeholder: "e.g. Packing list for {name}", oninput: (e) => { t.title = e.target.value; mark(); } })),
            h("input", { type: "number", min: "1", max: "2160", value: t.due_hours ?? "", placeholder: "due h", "aria-label": "Due in hours", style: "width:90px", oninput: (e) => { t.due_hours = e.target.value ? Number(e.target.value) : null; mark(); } }),
            h("button", { class: "x", type: "button", "aria-label": "Remove task", onclick: () => { s.checklist.splice(i, 1); mark(); drawEditor(); } }, "×"))),
          h("button", { class: "addstep", type: "button", onclick: () => { s.checklist.push({ title: "", due_hours: 24 }); mark(); drawEditor(); } }, "+ Add task")));
      const move = (dir) => { const j = picked + dir; if (j < 0 || j >= D.stages.length) return; [D.stages[picked], D.stages[j]] = [D.stages[j], D.stages[picked]]; picked = j; mark(); drawStages(); drawEditor(); };
      editor.replaceChildren(
        h("div", { class: "card row", style: "flex-wrap:wrap;gap:10px;margin-bottom:16px" },
          h("label", { class: "f", style: "flex:1 1 220px" }, "Stage name", h("input", { value: s.name, oninput: (e) => { s.name = e.target.value; if (!s.id) s.key = slugKey(e.target.value); mark(); drawStages(); } })),
          h("div", { class: "row", style: "align-self:flex-end;gap:8px" },
            h("button", { class: "btn small", type: "button", "aria-label": "Move stage left", onclick: () => move(-1) }, "←"),
            h("button", { class: "btn small", type: "button", "aria-label": "Move stage right", onclick: () => move(1) }, "→"),
            h("button", { class: "btn small ghost", type: "button", onclick: () => { if (D.stages.length === 1) return toast("A funnel needs at least one stage"); if (s.in_it) return toast(`${s.in_it} record(s) are in this stage; move them first`); D.stages.splice(picked, 1); picked = Math.max(0, picked - 1); mark(); drawStages(); drawEditor(); } }, "Remove stage"))),
        h("div", { class: "cols3" }, EVENTS.map(col)), tasks);
    }

    drawStages(); drawEditor();
    el.replaceChildren(
      h("div", { class: "row", style: "margin-bottom:14px;flex-wrap:wrap" }, wsPick, funnelPick, newBtn),
      h("div", { class: "eyebrow", text: `${wsRow.name} · ${D.kind} funnel` }), nameIn,
      h("div", { class: "chips", style: "margin:14px 0" },
        h("div", { class: "chipbox" }, h("span", { text: "Record type" }), h("b", { text: RT[design.funnel.record_type] })),
        h("div", { class: "chipbox" }, h("span", { text: "Kind" }), kindSel),
        h("div", { class: "chipbox" }, h("span", { text: "Status" }), h("b", { style: `color:${isDraft ? "#0369A1" : "var(--violet)"}`, text: isDraft ? "Draft · not running" : "Live" })),
        h("div", { class: "chipbox" }, h("span", { text: "Records in it" }), h("b", { text: fmt(total) }))),
      h("div", { class: "card", style: "padding:16px" }, stageBar,
        h("button", { class: "addstep", type: "button", style: "width:auto;padding:0 14px;margin-top:6px", onclick: () => { const n = D.stages.length + 1; let key = `stage_${n}`; while (D.stages.some((x) => x.key === key)) key += "_"; D.stages.push({ key, name: `Stage ${n}`, wait_hours: null, checklist: [], steps: [], in_it: 0 }); picked = D.stages.length - 1; mark(); drawStages(); drawEditor(); } }, "+ Add stage")),
      h("div", { style: "margin-top:16px" }, editor));
  }

  function newFunnel(wsRow) {
    const name = h("input", { required: true, placeholder: "e.g. Visa help" });
    const rt = h("select", {}, Object.entries(RT).map(([k, v]) => h("option", { value: k, text: v })));
    const kind = h("select", {}, ["main", "operations", "nurture", "marketing", "support"].map((k) => h("option", { value: k, text: k })));
    openDrawer(h("form", { style: "display:flex;flex-direction:column;gap:10px", onsubmit: async (e) => {
      e.preventDefault();
      const key = slugKey(name.value);
      try { await api("POST", `/workspaces/${wsRow.id}/funnels/drafts`, { key, name: name.value, record_type: rt.value, kind: kind.value }); toast("Draft created"); S.b = { ws: wsRow.id, key }; go("builder"); } catch (err) { toast(err.message); }
    } }, h("h2", { text: `New funnel for ${wsRow.name}` }), h("p", { class: "muted", text: "It starts as a draft: nothing runs until the client approves it." }),
      h("label", { class: "f" }, "Name", name), h("label", { class: "f" }, "Runs on", rt), h("label", { class: "f" }, "Kind", kind),
      h("button", { class: "btn primary", type: "submit" }, "Create draft")));
  }

  function openBuilder(wsId, key) { S.b = { ws: wsId, key }; go("builder"); }

  async function start() {
    if (!S.token) { $("login").classList.remove("hidden"); return; }
    $("login").classList.add("hidden"); $("shell").classList.remove("hidden");
    go("clients");
    refreshBadges();
  }
  start();
})();
