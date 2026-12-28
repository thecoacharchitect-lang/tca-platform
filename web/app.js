// The Coach Architect · client dashboard. Plain JS, no build step.
// Every value from the server is set as text (never as HTML), so data can't inject markup.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const S = { cfg: null, token: null, refresh: null, exp: 0, ws: null, wsList: [], view: "journey", funnel: null };

  // ── small DOM helper ──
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
    s.setAttribute("width", "16"); s.setAttribute("height", "16"); s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("fill", "none"); s.setAttribute("stroke-width", "2"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round"); s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); s.append(p);
    return s;
  };
  function toast(msg) {
    const t = h("div", { class: "toast", role: "status", text: msg });
    document.body.append(t);
    setTimeout(() => t.remove(), 3200);
  }
  const fmt = (n) => Number(n || 0).toLocaleString("en-IN");
  const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  function countUp(el, to) {
    const t0 = performance.now();
    const step = (now) => { const t = Math.min(1, (now - t0) / 1200); el.textContent = fmt(Math.round(to * (1 - Math.pow(1 - t, 3)))); if (t < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  // ── auth ──
  function saveSession(access, refresh, expiresIn) {
    S.token = access; S.refresh = refresh; S.exp = Date.now() + (Number(expiresIn) || 3600) * 1000;
    sessionStorage.setItem("tca.session", JSON.stringify({ token: S.token, refresh: S.refresh, exp: S.exp }));
  }
  async function refreshIfNeeded() {
    if (S.token && Date.now() < S.exp - 60000) return;
    if (!S.refresh) throw new Error("signed out");
    const r = await fetch(`${S.cfg.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: { apikey: S.cfg.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: S.refresh }) });
    if (!r.ok) throw new Error("signed out");
    const j = await r.json();
    saveSession(j.access_token, j.refresh_token, j.expires_in);
  }
  function signOut() {
    if (consoleMode()) { location.href = "/console"; return; }
    sessionStorage.removeItem("tca.session");
    S.token = S.refresh = null;
    showLogin();
  }
  // Console mode: opened from the agency console ("Open dashboard"), using the console's own access
  // instead of a person's sign-in. Same screens, agency rights, every change in the audit log.
  const CONSOLE_WS = new URLSearchParams(location.search).get("console");
  const consoleToken = () => { try { return sessionStorage.getItem("tca.admin"); } catch { return null; } };
  const consoleMode = () => !!(CONSOLE_WS && consoleToken());
  async function consoleApi(method, path, body) {
    const r = await fetch(`/admin${path}`, { method, headers: { Authorization: `Bearer ${consoleToken()}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 204) return null;
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { location.href = "/console"; throw new Error("Console locked"); }
    if (!r.ok) throw new Error(j.problems ? j.problems.join(" · ") : j.error || `Error ${r.status}`);
    return j;
  }
  async function api(method, path, body) {
    if (consoleMode()) {
      const m = path.match(/^\/w\/([0-9a-f-]{36})(.*)$/i);
      if (!m) throw new Error("Not available from the console");
      return consoleApi(method, `/workspaces/${m[1]}${m[2]}`, body);
    }
    try { await refreshIfNeeded(); } catch { signOut(); throw new Error("Please sign in again"); }
    const r = await fetch(`/api${path}`, { method, headers: { Authorization: `Bearer ${S.token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 204) return null;
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { signOut(); throw new Error("Please sign in again"); }
    if (!r.ok) throw new Error(j.problems ? j.problems.join(" · ") : j.error || `Error ${r.status}`);
    return j;
  }
  const wsApi = (method, path, body) => api(method, `/w/${S.ws.id}${path}`, body);

  function showLogin() {
    // Shown only once Google sign-in is switched on for this platform (GOOGLE_SIGNIN = "on").
    $("google").hidden = !S.cfg?.googleSignIn;
    $("shell").classList.add("hidden");
    $("login").classList.remove("hidden");
  }
  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("email").value.trim();
    $("loginMsg").textContent = "Sending…";
    const r = await fetch(`${S.cfg.supabaseUrl}/auth/v1/otp?redirect_to=${encodeURIComponent(`${location.origin}/app`)}`, { method: "POST", headers: { apikey: S.cfg.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ email, create_user: false }) });
    $("loginMsg").textContent = r.ok ? "Check your email for the sign-in link."
      : r.status === 429 ? "Too many sign-in emails were sent just now. Please try again in a few minutes."
      : r.status >= 500 ? "Sign-in is having trouble right now. Please try again shortly."
      : "That email isn't set up yet. Ask your agency for an invite.";
  });
  $("google").addEventListener("click", () => {
    location.href = `${S.cfg.supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(location.origin + "/app")}`;
  });
  $("signout").addEventListener("click", signOut);
  $("collapse").addEventListener("click", () => $("gnav").classList.toggle("mini"));
  const phone = () => matchMedia("(max-width:760px)").matches;
  if (phone()) $("gnav").classList.add("mini");

  // ── menu ──
  // Menu as in the approved dashboard design. Inbox needs messaging, which comes later.
  const MENU = [
    ["journey", "Journey", "M3 12h4l3-8 4 16 3-8h4"],
    ["work", "My work", "M9 11l3 3 8-8M20 12v7H4V5h11"],
    ["contacts", "Contacts", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-7 7-7s7 3 7 7M17 4a4 4 0 0 1 0 8M22 21c0-3-2-6-5-7"],
    ["pipelines", "Pipelines", "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v6h-4z"],
    ["inbox", "Inbox", "M4 4h16v12H8l-4 4z", true],
    ["tasks", "Tasks", "M9 11l3 3 8-8M20 12v7H4V5h11"],
    ["quotes", "Quotes & payments", "M3 6h18v13H3zM3 10h18"],
    ["content", "Content", "M4 5h16v14H4zM8 9h8M8 13h5"],
    ["approvals", "Approvals", "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"],
    ["automations", "Automations", "M13 2 4 14h7l-1 8 9-12h-7z"],
    ["reports", "Reports", "M4 20V10M10 20V4M16 20v-7M22 20H2"],
    ["requests", "Change requests", "M12 5v14M5 12h14"],
    ["team", "Team", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-7 7-7s7 3 7 7M19 8v6M16 11h6"],
    ["settings", "Settings", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M4 12h2M18 12h2M12 4v2M12 18v2"],
  ];
  // A task user only sees their own work. Only owners and the agency manage the team.
  const isTaskUser = () => S.ws?.my_role === "user" && !consoleMode();
  const canTeam = () => isAgency() || S.ws?.my_role === "owner";
  const menuItems = () => (isTaskUser() ? MENU.filter(([k]) => k === "work") : MENU.filter(([k]) => k !== "team" || canTeam()));
  const firstView = () => (isTaskUser() ? "work" : "journey");
  // People and companies share the Contacts menu item.
  const PEOPLE = [["contacts", "People"], ["companies", "Companies"]];
  const menuKey = (v) => (PEOPLE.some(([k]) => k === v) ? "contacts" : v === "gst" || v === "marketing" ? "work" : v);
  const peopleTabs = (cur) => h("div", { class: "row", role: "tablist", style: "margin-bottom:14px;flex-wrap:wrap" }, PEOPLE.map(([k, label]) =>
    h("button", { class: `btn small${k === cur ? " primary" : ""}`, type: "button", role: "tab", "aria-selected": String(k === cur), onclick: () => k !== cur && go(k) }, label)));
  const due = (t) => (t.due_at ? new Date(t.due_at) : null);
  // Agency people (agency admins, account managers) work inside the client's dashboard.
  const isAgency = () => S.ws?.access === "agency";
  // Done-for-you unless the agency switched "Client can edit" on, or an agency person is working here.
  const canEdit = () => S.ws?.client_can_edit === true || isAgency();

  function renderMenu(pending) {
    $("menu").replaceChildren(...menuItems().map(([key, label, d, soon]) => soon
      ? h("div", { class: "nav soon", title: "Coming later" }, h("span", { class: "chip" }, icon(d)), h("span", { class: "t", text: label }), h("span", { class: "soonTag t", text: "SOON" }))
      : h("button", { class: `nav${menuKey(S.view) === key ? " on" : ""}`, type: "button", "aria-current": menuKey(S.view) === key ? "page" : null, onclick: () => go(key) },
        h("span", { class: "chip" }, icon(d)), h("span", { class: "t", text: label }),
        key === "approvals" && pending ? h("span", { class: "badge t", text: String(pending) }) : null)));
  }
  async function go(view, opts = {}) {
    if (isTaskUser() && view !== "work" && view !== "gst" && view !== "marketing") view = "work";
    S.view = view;
    if (phone()) $("gnav").classList.add("mini");
    if (opts.funnel) S.funnel = opts.funnel;
    $("drawer").classList.add("hidden");
    renderMenu(S.pending);
    $("actions").replaceChildren();
    $("eyebrow").textContent = S.ws ? (isAgency() ? `${S.ws.name} · managing as agency` : S.ws.name) : "";
    const view_ = $("view");
    view_.replaceChildren(h("p", { class: "muted", text: "Loading…" }));
    try {
      await VIEWS[view](view_);
    } catch (err) {
      view_.replaceChildren(h("div", { class: "card" }, h("p", { text: err.message })));
    }
  }

  // ── views ──
  const VIEWS = {
    async journey(el) {
      $("title").textContent = "Your customer journey, live";
      if (canEdit()) $("actions").append(h("button", { class: "btn primary", type: "button", onclick: () => contactForm() }, "+ New contact"));
      const [{ items }, week, month, { items: quotes }, { items: aps }, { items: people }] = await Promise.all([
        wsApi("GET", "/funnels"), wsApi("GET", "/reports?days=7"), wsApi("GET", "/reports?days=30"),
        wsApi("GET", "/quotes?status=sent&limit=200"), wsApi("GET", "/approvals"), wsApi("GET", "/contacts?limit=200")]);
      S.pending = aps.length; renderMenu(S.pending);
      const money = (o) => Object.entries(o || {}).map(([c, n]) => `${c} ${Number(n).toLocaleString("en-IN")}`).join(" · ") || "0";
      const tile = (label, value, note) => { const v = h("div", { class: "kpi", text: "0" }); typeof value === "number" ? countUp(v, value) : (v.textContent = value); return h("div", { class: "card" }, h("div", { class: "muted", text: label }), v, note ? h("div", { class: "note", text: note }) : null); };
      const top = Object.entries(week.leads.by_source || {}).sort((a, b) => b[1] - a[1])[0];
      const kpis = h("section", { class: "grid4", "aria-label": "Key numbers" },
        tile("New leads this week", week.leads.total, top && week.leads.total ? `${Math.round((top[1] / week.leads.total) * 100)}% from ${top[0].replace(/_/g, " ")}` : null),
        tile("Quotes waiting", quotes.length, null),
        tile("Paid this month", money(month.payments.paid_total), `${fmt(month.payments.paid)} payments`),
        tile("AI calls this week", week.calls.total, null));
      const PLURAL = { contact: "contacts", company: "companies", deal: "deals", order: "orders", ticket: "tickets" };
      const cards = items.length ? items.map((f) => {
        const topN = Math.max(1, ...f.stages.map((s) => s.count));
        const total = h("span", { class: "muted", text: "0" });
        countUp(total, f.total);
        return h("button", { class: "card pick", type: "button", style: "display:block;width:100%;text-align:left;font:inherit;color:inherit", onclick: () => go("pipelines", { funnel: f.key }) },
          h("div", { class: "row", style: "justify-content:space-between" }, h("h3", { text: f.name }), total),
          h("div", { class: "kind", text: `${f.kind} · ${PLURAL[f.record_type] || f.record_type}` }),
          h("div", { class: "stages" }, f.stages.map((s, i) => h("div", { class: "stage-row" },
            h("span", { class: "muted", text: s.name }),
            h("span", { class: "track" }, h("span", { class: `bar s${Math.min(i, 2)}`, style: `width:${s.count ? Math.max(8, Math.round(Math.sqrt(s.count / topN) * 100)) : 0}%;animation-delay:${i * 0.1}s` })),
            h("b", { text: fmt(s.count) })))));
      }) : [h("div", { class: "card" }, h("p", { text: "No funnels yet. Your agency sets them up for your business." }))];
      const apCard = h("div", { class: "card" }, h("h3", { style: "margin:0 0 12px", text: isAgency() ? "Waiting for the client's approval" : "Waiting for your approval" }),
        aps.length ? h("div", { style: "display:flex;flex-direction:column;gap:10px" }, aps.slice(0, 3).map((a) => {
          const c = h("div", { class: "item", style: "cursor:default" }, h("div", { class: "kind", text: a.kind }), h("div", { style: "margin-top:4px", text: a.title }),
            h("div", { class: "row", style: "margin-top:10px" }, isAgency() || (a.post && !a.post.can_decide) ? h("span", { class: "muted", style: "font-size:13px", text: "Waiting for approval" }) : h("button", { class: "btn primary small", type: "button", onclick: () => decide(a, "approved", c, undefined, "journey") }, "Approve"), h("button", { class: "btn small", type: "button", onclick: () => go("approvals") }, "Open")));
          return c;
        })) : h("p", { class: "muted", text: isAgency() ? "Nothing is waiting for the client." : "Nothing is waiting for you." }));
      const hot = people.filter((p) => (p.score ?? 0) > 0 && !p.erased_at).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 5);
      const hotCard = h("div", { class: "card" }, h("h3", { style: "margin:0 0 8px", text: "Hot leads now" }),
        hot.length ? hot.map((p) => h("button", { class: "hot", type: "button", onclick: () => contactDrawer(p.id) },
          h("span", { class: "ini", text: (p.full_name || "?").split(/\s+/).map((x) => x[0]).join("").slice(0, 2).toUpperCase() }),
          h("span", { style: "flex:1;min-width:0;text-align:left" }, h("b", { text: p.full_name }), h("div", { class: "muted", style: "font-size:12px", text: [p.source, ...(p.tags || [])].filter(Boolean).join(" · ") })),
          h("span", { class: "score", text: String(p.score) }))) : h("p", { class: "muted", text: "Scores appear as your automations rate leads." }));
      el.replaceChildren(kpis, h("div", { class: "split" }, h("div", { class: "grid" }, cards), h("aside", { style: "display:flex;flex-direction:column;gap:16px" }, apCard, hotCard)));
    },

    async automations(el) {
      $("title").textContent = "Automations";
      const { items } = await wsApi("GET", "/automations");
      const EV = { enter: "When it arrives", wait: "If it waits", exit: "When it moves on" };
      if (!items.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "No automations yet." })));
      el.replaceChildren(h("p", { class: "muted", style: "margin-top:0", text: "Everything that runs for your business, stage by stage. To change something, raise a change request." }),
        h("div", { style: "display:flex;flex-direction:column;gap:16px" }, items.map((f, i) => h("details", { class: "card", open: i === 0 ? true : null },
          h("summary", { style: "cursor:pointer" }, h("b", { style: "font:600 17px 'Space Grotesk',sans-serif", text: f.name }), h("span", { class: "muted", text: (() => { const n = f.stages.reduce((t, s) => t + s.steps.length, 0); return ` · ${f.stages.length} stages · ${n} automation${n === 1 ? "" : "s"}`; })() })),
          h("div", { class: "autogrid" }, f.stages.map((s) => h("div", { class: "item", style: "cursor:default" },
            h("b", { text: s.name }),
            s.steps.length ? h("ul", { style: "margin:8px 0 0;padding-left:0;list-style:none;display:flex;flex-direction:column;gap:6px" }, s.steps.map((x) => h("li", { style: "font-size:13px" }, x.app ? h("span", { class: "badge v", style: "margin-right:6px", text: x.app }) : null, h("span", { class: "muted", text: `${EV[x.event]}${x.event === "wait" && s.wait_hours ? ` (${s.wait_hours} h)` : ""}: ` }), x.label))) : h("div", { class: "muted", style: "font-size:13px;margin-top:6px", text: "Nothing automatic here." }),
            s.tasks.length ? h("div", { class: "muted", style: "font-size:12px;margin-top:8px", text: `Tasks: ${s.tasks.join(" · ")}` }) : null)))))));
    },

    async contacts(el) {
      $("title").textContent = "Contacts";
      if (canEdit()) $("actions").append(h("button", { class: "btn", type: "button", onclick: () => importForm() }, "Import CSV"), h("button", { class: "btn primary", type: "button", onclick: () => contactForm() }, "+ New contact"));
      let items = (await wsApi("GET", "/contacts?limit=200")).items;
      const search = h("input", { type: "search", placeholder: "Search name, email or phone", "aria-label": "Search contacts", style: "width:min(420px,100%)" });
      const body = h("tbody");
      let timer = 0, asked = 0;
      const draw = (rows) => {
        body.replaceChildren(...rows.map((c) => h("tr", { class: "click", tabindex: "0", onclick: () => contactDrawer(c.id), onkeydown: (e) => e.key === "Enter" && contactDrawer(c.id) },
          h("td", {}, h("b", { text: c.full_name })), h("td", { text: c.email || "" }), h("td", { text: c.phone || "" }), h("td", { text: c.source || "" }),
          h("td", {}, (c.tags || []).map((t) => h("span", { class: "badge g", style: "margin-right:4px", text: t }))))));
        if (!rows.length) body.replaceChildren(h("tr", {}, h("td", { colspan: "5", class: "muted", text: "No contacts match." })));
      };
      const paint = () => {
        clearTimeout(timer);
        const q = search.value.trim();
        if (!q) return draw(items);
        timer = setTimeout(async () => {
          const mine = ++asked;
          try { const r = await wsApi("GET", `/contacts?q=${encodeURIComponent(q)}&limit=100`); if (mine === asked) draw(r.items); } catch (err) { toast(err.message); }
        }, 250);
      };
      search.addEventListener("input", paint);
      paint();
      el.replaceChildren(peopleTabs("contacts"), h("div", { class: "row" }, search), h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Name", "Email", "Phone", "Source", "Tags"].map((t) => h("th", { text: t })))), body)));
    },

    async companies(el) {
      $("title").textContent = "Companies";
      const { items } = await wsApi("GET", "/companies?limit=200");
      el.replaceChildren(peopleTabs("companies"), items.length
        ? h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Company", "Website", "Country", "Industry"].map((t) => h("th", { text: t })))),
          h("tbody", {}, items.map((c) => h("tr", { class: "click", tabindex: "0", onclick: () => companyDrawer(c.id), onkeydown: (e) => e.key === "Enter" && companyDrawer(c.id) },
            h("td", {}, h("b", { text: c.name })), h("td", { text: c.website || "" }), h("td", { text: c.country || "" }), h("td", { text: c.industry || "" }))))))
        : h("div", { class: "card" }, h("p", { class: "muted", text: "No companies yet. Prospects found by your automations appear here." })));
    },

    async tasks(el) {
      $("title").textContent = "Tasks";
      const { items } = await wsApi("GET", "/tasks?status=open&limit=200");
      items.sort((x, y) => (due(x)?.getTime() ?? Infinity) - (due(y)?.getTime() ?? Infinity));
      const now = Date.now();
      el.replaceChildren(items.length
        ? h("div", { class: "grid", style: "grid-template-columns:1fr" }, items.map((t) => {
            const box = h("input", { type: "checkbox", "aria-label": `Done: ${t.title}` });
            const row = h("label", { class: "card row", style: "gap:12px;align-items:center;cursor:pointer" }, box,
              h("div", { style: "flex:1;min-width:0" }, h("div", { text: t.title }), h("div", { class: "muted", text: [t.related_type, due(t) ? `due ${when(t.due_at)}` : "no due date"].filter(Boolean).join(" · ") })),
              due(t) && due(t).getTime() < now ? h("span", { class: "badge r", text: "overdue" }) : null);
            box.addEventListener("change", async () => {
              try { await wsApi("PATCH", `/tasks/${t.id}`, { status: "done" }); row.classList.add("fly"); setTimeout(() => row.remove(), 500); toast("Done"); } catch (err) { box.checked = false; toast(err.message); }
            });
            return row;
          }))
        : h("div", { class: "card" }, h("p", { class: "muted", text: "Nothing open. Tasks appear here when a record reaches a stage with a checklist (meetings, dispatch documents)." })));
    },

    async pipelines(el) {
      $("title").textContent = "Pipelines";
      const { items } = await wsApi("GET", "/funnels");
      if (!items.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "No funnels yet." })));
      if (!S.funnel || !items.some((f) => f.key === S.funnel)) S.funnel = items[0].key;
      const pick = h("select", { "aria-label": "Funnel", onchange: (e) => go("pipelines", { funnel: e.target.value }) }, items.map((f) => h("option", { value: f.key, selected: f.key === S.funnel ? true : null, text: f.name })));
      $("actions").append(pick);
      const b = await wsApi("GET", `/funnels/${S.funnel}`);
      const exits = b.exits || [];
      const cols = b.stages.map((st) => {
        const col = h("div", { class: "col", "data-stage": st.key },
          h("div", { class: "row", style: "justify-content:space-between" }, h("b", { text: st.name }), h("span", { class: "badge v", text: String(st.items.length) })),
          st.automations.length ? h("div", { class: "muted", text: `${st.automations.length} automation${st.automations.length > 1 ? "s" : ""}${st.wait_hours ? ` · waits ${st.wait_hours} h` : ""}` }) : null,
          st.items.map((it) => {
            const card = h("div", { class: "item", draggable: canEdit() ? "true" : null, tabindex: "0", "data-id": it.membership_id },
              h("b", { text: it.label }), h("div", { class: "muted", text: `since ${when(it.since)}` }),
              exits.length && canEdit() ? h("select", { class: "small", "aria-label": `Outcome for ${it.label}`, style: "margin-top:8px;width:100%;padding:6px 8px", onchange: async (e) => {
                if (!e.target.value) return;
                try { await wsApi("POST", `/memberships/${it.membership_id}/exit`, { event: e.target.value }); toast(`${it.label}: ${e.target.value.replace(/_/g, " ")}`); go("pipelines"); } catch (err) { toast(err.message); }
              } }, h("option", { value: "", text: "Outcome…" }), exits.map((x) => h("option", { value: x, text: x.replace(/_/g, " ") }))) : null);
            card.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", it.membership_id); card.classList.add("dragging"); });
            card.addEventListener("dragend", () => card.classList.remove("dragging"));
            return card;
          }));
        if (canEdit()) col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drop"); });
        col.addEventListener("dragleave", () => col.classList.remove("drop"));
        col.addEventListener("drop", async (e) => {
          e.preventDefault(); col.classList.remove("drop");
          const id = e.dataTransfer.getData("text/plain");
          try { await wsApi("POST", `/memberships/${id}/move`, { stage: st.key }); go("pipelines"); } catch (err) { toast(err.message); }
        });
        return col;
      });
      el.replaceChildren(h("p", { class: "muted", text: canEdit() ? "Drag a card to another stage. The automations for that stage start by themselves." : "Where every record is right now. Your automations move them along." }), h("div", { class: "board" }, cols));
    },

    async approvals(el) {
      $("title").textContent = isAgency() ? "Waiting for the client's approval" : "Waiting for your approval";
      const { items } = await wsApi("GET", "/approvals");
      S.pending = items.length; renderMenu(S.pending);
      if (!items.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "Nothing is waiting for you." })));
      el.replaceChildren(h("div", { class: "grid" }, items.map((a) => {
        const note = h("textarea", { class: "hidden", placeholder: "What should change?", "aria-label": "What should change" });
        const card = h("div", { class: "card" },
          h("div", { class: "kind", text: a.kind }), h("h3", { style: "margin:6px 0", text: a.title }),
          a.body ? h("p", { class: "muted", style: "white-space:pre-wrap", text: a.body }) : null,
          a.post ? h("p", {}, a.post.media_urls.map((u, i) => h("a", { href: u, target: "_blank", rel: "noopener noreferrer", style: "margin-right:10px", text: `Open creative ${a.post.media_urls.length > 1 ? i + 1 : ""}` })))
            : a.preview_url && /^https:\/\//.test(a.preview_url) ? h("p", {}, h("a", { href: a.preview_url, target: "_blank", rel: "noopener noreferrer", text: "Open preview" })) : null,
          note,
          isAgency() ? h("p", { class: "muted", style: "margin:10px 0 0", text: "Waiting for the client. Approvals are their decision." })
            : a.post && !a.post.can_decide ? h("p", { class: "muted", style: "margin:10px 0 0", text: "Someone who works on Marketing has to approve this." }) : h("div", { class: "row", style: "margin-top:10px" },
            h("button", { class: "btn primary small", type: "button", onclick: () => decide(a, "approved", card) }, "Approve"),
            h("button", { class: "btn small", type: "button", onclick: () => { if (note.classList.contains("hidden")) { note.classList.remove("hidden"); note.focus(); } else decide(a, "changes_requested", card, note.value); } }, "Request changes"),
            a.post ? null : h("button", { class: "btn small ghost", type: "button", onclick: () => decide(a, "rejected", card) }, "Reject")));
        return card;
      })));
    },

    async quotes(el) {
      $("title").textContent = "Quotes & payments";
      const [{ items: qs }, { items: ps }] = await Promise.all([wsApi("GET", "/quotes?limit=100"), wsApi("GET", "/payments?limit=100")]);
      const money = (cur, n) => `${cur} ${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
      const qTable = h("table", {}, h("thead", {}, h("tr", {}, ["Quote", "Total", "Status", "Valid until", ""].map((t) => h("th", { text: t })))),
        h("tbody", {}, qs.length ? qs.map((q) => h("tr", {}, h("td", {}, h("b", { text: q.title })), h("td", { text: money(q.currency, q.total) }), h("td", {}, h("span", { class: `badge ${q.status === "accepted" ? "" : "v"}`, text: q.status })), h("td", { class: "muted", text: q.valid_until || "" }),
          h("td", {}, q.document_url ? h("a", { href: q.document_url, target: "_blank", rel: "noopener noreferrer", text: "Open" }) : null, q.payment_link_url ? h("span", {}, " · ", h("a", { href: q.payment_link_url, target: "_blank", rel: "noopener noreferrer", text: "Payment link" })) : null))) : h("tr", {}, h("td", { colspan: "5", class: "muted", text: "No quotes yet." }))));
      const pTable = h("table", {}, h("thead", {}, h("tr", {}, ["Amount", "Status", "Provider", "Paid"].map((t) => h("th", { text: t })))),
        h("tbody", {}, ps.length ? ps.map((p) => h("tr", {}, h("td", {}, h("b", { text: money(p.currency, p.amount) })), h("td", {}, h("span", { class: `badge ${p.status === "paid" ? "" : p.status === "failed" ? "o" : "v"}`, text: p.status })), h("td", { class: "muted", text: p.provider || "" }), h("td", { class: "muted", text: when(p.paid_at) }))) : h("tr", {}, h("td", { colspan: "4", class: "muted", text: "No payments yet." }))));
      el.replaceChildren(h("h3", { text: "Quotes" }), h("div", { class: "wrap" }, qTable), h("h3", { style: "margin-top:18px", text: "Payments" }), h("div", { class: "wrap" }, pTable));
    },

    async content(el) {
      $("title").textContent = "Content calendar";
      const { items } = await wsApi("GET", "/content?limit=200");
      const sorted = [...items].sort((a, b) => String(a.scheduled_for || "9").localeCompare(String(b.scheduled_for || "9")));
      if (!sorted.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "No content planned yet." })));
      const tone = { approved: "", published: "", pending_approval: "o", draft: "g", failed: "o", rejected: "g" };
      el.replaceChildren(h("div", { class: "grid" }, sorted.map((c) => h("div", { class: "card" },
        h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "kind", text: c.format ? `${c.channel} · ${c.format.replace("_", " ")}` : c.channel }), h("span", { class: `badge ${tone[c.status] ?? "v"}`, text: c.status.replace("_", " ") })),
        h("h3", { style: "margin:6px 0", text: c.title }),
        h("div", { class: "muted", text: c.scheduled_for ? when(c.scheduled_for) : "Not scheduled" }),
        c.caption ? h("p", { class: "muted", style: "white-space:pre-wrap", text: c.caption.slice(0, 280) }) : null,
        c.status === "pending_approval" ? h("button", { class: "btn small primary", type: "button", onclick: () => go("approvals") }, "Review in approvals") : null,
        c.published_url ? h("a", { href: c.published_url, target: "_blank", rel: "noopener noreferrer", text: "View post" }) : null))));
    },

    async reports(el) {
      $("title").textContent = "Reports";
      const days = S.days || 30;
      const pick = h("select", { "aria-label": "Period", onchange: (e) => { S.days = Number(e.target.value); go("reports"); } }, [7, 30, 90].map((d) => h("option", { value: String(d), selected: d === days ? true : null, text: `Last ${d} days` })));
      $("actions").append(pick);
      const r = await wsApi("GET", `/reports?days=${days}`);
      const money = (o) => Object.entries(o || {}).map(([c, n]) => `${c} ${Number(n).toLocaleString("en-IN")}`).join(" · ") || "0";
      const tile = (label, value, note) => { const v = h("div", { style: "font:600 30px 'Space Grotesk',sans-serif", text: "0" }); typeof value === "number" ? countUp(v, value) : (v.textContent = value); return h("div", { class: "card" }, h("div", { class: "muted", text: label }), v, note ? h("div", { class: "muted", text: note }) : null); };
      const maxDay = Math.max(1, ...r.leads.by_day.map((d) => d.count));
      const chart = h("div", { class: "card" }, h("h3", { text: "New leads per day" }),
        h("div", { class: "spark", role: "img", "aria-label": `New leads per day, ${r.leads.total} in total` }, r.leads.by_day.map((d) => h("span", { title: `${d.day}: ${d.count}`, style: `height:${Math.max(2, Math.round((d.count / maxDay) * 100))}%` }))));
      const sources = Object.entries(r.leads.by_source).sort((a, b) => b[1] - a[1]);
      const maxSrc = Math.max(1, ...sources.map((s) => s[1]));
      const srcCard = h("div", { class: "card" }, h("h3", { text: "Where leads came from" }), h("div", { class: "stages" }, sources.length ? sources.map(([s, n], i) => h("div", { class: "stage-row" }, h("span", { class: "muted", text: s.replace(/_/g, " ") }), h("span", { class: "track" }, h("span", { class: `bar s${Math.min(i, 2)}`, style: `width:${Math.max(6, Math.round((n / maxSrc) * 100))}%` })), h("b", { text: fmt(n) }))) : h("p", { class: "muted", text: "No leads in this period." })));
      const funnelCard = h("div", { class: "card" }, h("h3", { text: "Funnels" }), h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Funnel", "Entered", "In it now", "Outcomes"].map((t) => h("th", { text: t })))),
        h("tbody", {}, r.funnels.map((f) => h("tr", {}, h("td", {}, h("b", { text: f.name })), h("td", { text: fmt(f.entered) }), h("td", { text: fmt(f.active) }), h("td", { class: "muted", text: Object.entries(f.exits).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(" · ") || "—" })))))));
      const adsCard = r.ads.length ? h("div", { class: "card" }, h("h3", { text: "Ads" }), h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Source", "Spend", "Clicks", "Leads", "Cost per lead"].map((t) => h("th", { text: t })))),
        h("tbody", {}, r.ads.map((a) => h("tr", {}, h("td", {}, h("b", { text: a.source.replace(/_/g, " ") })), h("td", { text: `${a.currency || ""} ${fmt(a.spend)}` }), h("td", { text: fmt(a.clicks) }), h("td", { text: fmt(a.leads) }), h("td", { text: a.cost_per_lead === null ? "—" : `${a.currency || ""} ${a.cost_per_lead}` }))))))) : null;
      el.replaceChildren(...[
        h("div", { class: "grid" }, tile("New leads", r.leads.total), tile("Deals won", r.deals.won, `${fmt(r.deals.open)} open`), tile("Paid", money(r.payments.paid_total), `${fmt(r.payments.paid)} payments`), tile("AI calls", r.calls.total), tile("Approvals waiting", r.approvals.pending, r.approvals.avg_hours_to_decide === null ? null : `decided in ${r.approvals.avg_hours_to_decide} h on average`)),
        h("div", { class: "grid", style: "margin-top:16px" }, chart, srcCard), h("div", { style: "margin-top:16px" }, funnelCard), adsCard ? h("div", { style: "margin-top:16px" }, adsCard) : null,
        r.receivables && r.receivables.invoices ? h("div", { class: "card", style: "margin-top:16px" },
          h("h3", { text: `Unpaid invoices · ${r.receivables.invoices}${r.receivables.overdue ? ` · ${r.receivables.overdue} overdue` : ""}` }),
          h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Order", "Owed", "Waiting", ""].map((t) => h("th", { text: t })))),
            h("tbody", {}, r.receivables.items.map((i) => h("tr", {}, h("td", { text: i.reference || i.order_id.slice(0, 8) }), h("td", { text: `${i.currency || ""} ${fmt(i.owed)}`.trim() }), h("td", { text: `${i.days_waiting} days` }),
              h("td", {}, i.overdue ? h("span", { class: "badge r", text: "overdue" }) : null))))))) : null].filter(Boolean));
    },

    async requests(el) {
      $("title").textContent = "Change requests";
      const { items } = await wsApi("GET", "/requests");
      const title = h("input", { placeholder: "What would you like changed or added?", "aria-label": "Request title", required: true });
      const details = h("textarea", { placeholder: "Details (optional)", "aria-label": "Details" });
      const form = h("form", { class: "card", onsubmit: async (e) => {
        e.preventDefault();
        try { await wsApi("POST", "/requests", { title: title.value, details: details.value || undefined }); toast("Request sent to your agency"); go("requests"); } catch (err) { toast(err.message); }
      } }, h("h3", { text: "New request" }), title, details, h("div", {}, h("button", { class: "btn primary", type: "submit" }, "Send request")));
      form.style.display = "flex"; form.style.flexDirection = "column"; form.style.gap = "10px";
      const size = { unsized: "Being sized", small: "Small · in your plan", medium: "Medium · in your plan", new_flow: "New flow · quoted" };
      el.replaceChildren(form, h("div", { class: "wrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Request", "Size", "Status", "Raised"].map((t) => h("th", { text: t })))),
        h("tbody", {}, items.length ? items.map((r) => h("tr", {}, h("td", {}, h("b", { text: r.title }), r.details ? h("div", { class: "muted", text: r.details }) : null), h("td", { text: size[r.size] || r.size }), h("td", {}, h("span", { class: "badge v", text: r.status.replace("_", " ") })), h("td", { class: "muted", text: when(r.created_at) }))) : h("tr", {}, h("td", { colspan: "4", class: "muted", text: "No requests yet." }))))));
    },

    async settings(el) {
      $("title").textContent = "Settings";
      const out = h("div");
      el.replaceChildren(consoleMode() ? h("div", { class: "card", style: "max-width:560px" }, h("h3", { text: "Telegram" }), h("p", { class: "muted", text: "Each person connects their own Telegram from their dashboard." })) : h("div", { class: "card", style: "max-width:560px" },
        h("h3", { text: "Connect Telegram" }),
        h("p", { class: "muted", text: "Get approvals with one-tap buttons, hot-lead alerts and your daily summary on Telegram." }),
        h("button", { class: "btn primary", type: "button", onclick: async () => {
          try {
            const r = await wsApi("POST", "/telegram/link");
            out.replaceChildren(r.url
              ? h("p", {}, "Open ", h("a", { href: r.url, target: "_blank", rel: "noopener noreferrer", text: "this Telegram link" }), ` and tap Start. It works for ${r.expires_in_minutes} minutes.`)
              : h("p", { text: `Send /start ${r.code} to the bot within ${r.expires_in_minutes} minutes.` }));
          } catch (err) { toast(err.message); }
        } }, "Connect Telegram"), out),
        h("div", { class: "card", style: "max-width:560px;margin-top:16px" },
          h("h3", { text: "Download your data" }),
          h("p", { class: "muted", text: S.ws.my_role === "owner" || consoleMode() ? "A spreadsheet (CSV) of each record type." : "A spreadsheet (CSV) of each record type. Only the workspace owner can download it." }),
          S.ws.my_role !== "owner" && !consoleMode() ? null : h("div", { class: "row", style: "flex-wrap:wrap" }, ["contacts", "companies", "deals", "orders", "quotes", "payments", "tickets", "activities"].map((t) =>
            h("button", { class: "btn small", type: "button", onclick: () => download(t) }, t[0].toUpperCase() + t.slice(1))))),
        h("div", { class: "card", style: "max-width:560px;margin-top:16px" },
          h("h3", { text: "Agreements" }),
          h("ul", {}, [["Terms of Use", "/legal/terms-of-use"], ["Privacy Policy", "/legal/privacy-policy"], ["Client Service Agreement", "/legal/client-agreement"], ["Data Processing Terms", "/legal/dpa"]].map(([t, u]) => h("li", {}, h("a", { href: u, target: "_blank", rel: "noopener noreferrer", text: t }))))));
    },
  };

  async function download(type, path) {
    try {
      const sub = path || `/export/${type}`;
      let r;
      if (consoleMode()) r = await fetch(`/admin/workspaces/${S.ws.id}${sub}`, { headers: { Authorization: `Bearer ${consoleToken()}` } });
      else { await refreshIfNeeded(); r = await fetch(`/api/w/${S.ws.id}${sub}`, { headers: { Authorization: `Bearer ${S.token}` } }); }
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `Error ${r.status}`); }
      const name = (r.headers.get("Content-Disposition") || "").match(/filename="([^"]+)"/)?.[1] || `${type}.csv`;
      const url = URL.createObjectURL(await r.blob());
      const a = h("a", { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast(`Downloaded ${name}`);
    } catch (err) { toast(err.message); }
  }

  // Terms each person must accept before working in a workspace (owners also accept the client agreement).
  async function checkTerms() {
    if (consoleMode()) return; // terms are accepted by the client's people, not the console
    let items;
    try { items = (await wsApi("GET", "/terms")).items; } catch { return; }
    const open = items.filter((t) => !t.accepted);
    document.getElementById("termsGate")?.remove();
    if (!open.length) return;
    const tick = h("input", { type: "checkbox", id: "termsTick" });
    const btn = h("button", { class: "btn primary", type: "button", disabled: true }, "Accept and continue");
    tick.addEventListener("change", () => { btn.disabled = !tick.checked; });
    btn.addEventListener("click", async () => {
      try { await wsApi("POST", "/terms/accept", { documents: open.map((t) => t.document) }); gate.remove(); toast("Thank you"); } catch (err) { toast(err.message); }
    });
    const gate = h("div", { id: "termsGate", class: "gate", role: "dialog", "aria-modal": "true", "aria-labelledby": "termsTitle" },
      h("div", { class: "card", style: "max-width:520px;width:100%" },
        h("h2", { id: "termsTitle", text: "Before you continue" }),
        h("p", { class: "muted", text: `Please read and accept${S.ws ? ` for ${S.ws.name}` : ""}:` }),
        h("ul", {}, open.map((t) => h("li", {}, h("a", { href: t.url, target: "_blank", rel: "noopener noreferrer", text: t.title }), ` (version ${t.version})`))),
        h("label", { class: "row", style: "gap:10px;margin:14px 0", for: "termsTick" }, tick, h("span", { text: "I have read these and accept them." })),
        btn));
    document.body.append(gate);
  }

  async function decide(a, decision, card, note, back = "approvals") {
    try {
      // A marketing post is decided on the post itself; it has no "reject", only approve or ask for changes.
      if (a.post) await wsApi("POST", `/marketing/posts/${a.id}/decide`, { decision: decision === "approved" ? "approve" : "changes", note: note || undefined, updated_at: a.post.updated_at || undefined });
      else await wsApi("POST", `/approvals/${a.id}/decide`, { decision, note: note || undefined });
      card.classList.add("fly");
      setTimeout(() => go(back), 600);
    } catch (err) { toast(err.message); }
  }

  function openDrawer(...kids) {
    const d = $("drawer");
    d.replaceChildren(h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn small ghost", type: "button", onclick: () => d.classList.add("hidden") }, "Close")), ...kids.filter(Boolean));
    d.classList.remove("hidden");
  }

  function contactForm() {
    const f = { full_name: h("input", { required: true }), email: h("input", { type: "email" }), phone: h("input", { type: "tel" }), source: h("input") };
    const form = h("form", { style: "display:flex;flex-direction:column;gap:10px", onsubmit: async (e) => {
      e.preventDefault();
      const body = {}; for (const [k, i] of Object.entries(f)) if (i.value.trim()) body[k] = i.value.trim();
      try { await wsApi("POST", "/contacts", body); toast("Contact added"); go("contacts"); } catch (err) { toast(err.message); }
    } }, h("h2", { text: "New contact" }), ...Object.entries(f).map(([k, i]) => h("label", { class: "f" }, k.replace("_", " "), i)), h("button", { class: "btn primary", type: "submit" }, "Save"));
    openDrawer(form);
  }

  async function importForm() {
    let funnels = [];
    try { funnels = (await wsApi("GET", "/funnels")).items.filter((f) => f.record_type === "contact"); } catch { /* the list is optional */ }
    const file = h("input", { type: "file", accept: ".csv,text/csv", required: true, "aria-label": "CSV file" });
    const tag = h("input", { placeholder: "e.g. workshop-nov", "aria-label": "Tag" });
    const funnel = h("select", { "aria-label": "Funnel" }, h("option", { value: "", text: "Don't add to a funnel" }), funnels.map((f) => h("option", { value: f.key, text: f.name })));
    const out = h("div", { role: "status" });
    const form = h("form", { style: "display:flex;flex-direction:column;gap:10px", onsubmit: async (e) => {
      e.preventDefault();
      const f = file.files[0];
      if (!f) return toast("Choose a CSV file");
      if (f.size > 240 * 1024) return toast("That file is too big for one import; split it into files under 240 KB");
      const csv = await f.text();
      const sum = { created: 0, merged: 0, entered: 0, failed: [] };
      let offset = 0, total = 0;
      form.querySelector("button[type=submit]").disabled = true;
      try {
        while (offset !== null) {
          const r = await wsApi("POST", "/import/contacts", { csv, offset, tag: tag.value.trim() || undefined, funnel: funnel.value || undefined, source: "import" });
          sum.created += r.created; sum.merged += r.merged; sum.entered += r.entered; sum.failed.push(...r.failed);
          total = r.total; offset = r.next_offset;
          out.replaceChildren(h("p", { class: "muted", text: `${sum.created + sum.merged + sum.failed.length} of ${total} rows done…` }));
        }
        out.replaceChildren(
          h("p", {}, h("b", { text: `${sum.created} added, ${sum.merged} matched to existing contacts` }), funnel.value ? ` · ${sum.entered} in the funnel` : ""),
          sum.failed.length ? h("ul", {}, sum.failed.slice(0, 20).map((x) => h("li", { class: "muted", text: `Row ${x.row}: ${x.problem}` }))) : null);
        toast("Import finished");
      } catch (err) { toast(err.message); out.replaceChildren(h("p", { text: `Stopped: ${err.message}` })); }
      form.querySelector("button[type=submit]").disabled = false;
    } },
      h("h2", { text: "Import contacts" }),
      h("p", { class: "muted", text: "A CSV with a header line. Columns like Name, Email, Phone/Mobile/WhatsApp, Source, Tags are picked up; other columns are kept as extra details. People already here are matched by email or phone and only gaps are filled." }),
      h("label", { class: "f" }, "CSV file", file), h("label", { class: "f" }, "Add a tag (optional)", tag), h("label", { class: "f" }, "Add everyone to a funnel (its first message goes to each person)", funnel),
      h("button", { class: "btn primary", type: "submit" }, "Import"), out);
    openDrawer(form);
  }

  async function companyDrawer(id) {
    openDrawer(h("p", { class: "muted", text: "Loading…" }));
    try {
      const [{ item: c }, { items: people }, { items: fs }, { items: tasks }, { items: tl }] = await Promise.all([
        wsApi("GET", `/companies/${id}`), wsApi("GET", `/companies/${id}/contacts`), wsApi("GET", `/companies/${id}/funnels`),
        wsApi("GET", `/tasks?related_id=${id}&status=open&limit=50`), wsApi("GET", `/companies/${id}/timeline`)]);
      const picker = await funnelPicker("company", id, fs, () => companyDrawer(id));
      openDrawer(
        h("h2", { text: c.name }),
        h("p", { class: "muted", text: [c.website, c.industry, c.country].filter(Boolean).join(" · ") }),
        h("h3", { style: "margin-top:18px", text: "People" }),
        people.length ? h("ul", {}, people.map((p) => h("li", {}, h("a", { href: "#", text: p.full_name, onclick: (e) => { e.preventDefault(); contactDrawer(p.id); } }), [p.custom?.role, p.email, p.phone].filter(Boolean).length ? ` · ${[p.custom?.role, p.email, p.phone].filter(Boolean).join(" · ")}` : ""))) : h("p", { class: "muted", text: "No people yet." }),
        h("h3", { style: "margin-top:18px", text: "Funnels" }),
        fs.length ? h("ul", {}, fs.map((m) => h("li", { text: `${m.funnel_name}: ${m.stage_name}${m.status === "exited" ? ` (left: ${String(m.exit_event).replace(/_/g, " ")})` : ""}` }))) : h("p", { class: "muted", text: "Not in a funnel." }),
        picker,
        h("h3", { style: "margin-top:18px", text: "Open tasks" }),
        tasks.length ? h("ul", {}, tasks.map((t) => h("li", { text: `${t.title}${t.due_at ? ` · due ${when(t.due_at)}` : ""}` }))) : h("p", { class: "muted", text: "None." }),
        h("h3", { style: "margin:18px 0 8px", text: "Timeline" }),
        h("ul", { class: "tl" }, tl.map((a) => h("li", {}, h("div", { text: a.summary }), h("div", { class: "muted", text: `${when(a.occurred_at)} · ${actorLabel(a.actor)}` })))));
    } catch (err) { openDrawer(h("p", { text: err.message })); }
  }

  // Who made a timeline entry, in the reader's words.
  const actorLabel = (a) => a === "agency" ? (isAgency() ? "agency" : "your agency") : a === "user" ? (isAgency() ? "client" : "your team") : a;

  // Put a record into a live funnel (agency, or a client allowed to edit). Its first automation runs on entry.
  async function funnelPicker(recordType, recordId, current, reopen) {
    if (!canEdit()) return null;
    let items = [];
    try { items = (await wsApi("GET", "/funnels")).items.filter((f) => f.record_type === recordType && !current.some((m) => m.status === "active" && m.funnel_name === f.name)); } catch { return null; }
    if (!items.length) return null;
    const pick = h("select", { "aria-label": "Funnel" }, items.map((f) => h("option", { value: f.key, text: f.name })));
    return h("form", { class: "row", style: "gap:8px;margin-top:8px", onsubmit: async (e) => {
      e.preventDefault();
      try { await wsApi("POST", `/funnels/${encodeURIComponent(pick.value)}/enter`, { record_id: recordId }); toast("Added to the funnel"); reopen(); } catch (err) { toast(err.message); }
    } }, pick, h("button", { class: "btn small primary", type: "submit" }, "Add to funnel"));
  }

  async function contactDrawer(id) {
    openDrawer(h("p", { class: "muted", text: "Loading…" }));
    try {
      const [{ item: c }, { items: tl }, { items: fs }] = await Promise.all([wsApi("GET", `/contacts/${id}`), wsApi("GET", `/contacts/${id}/timeline`), wsApi("GET", `/contacts/${id}/funnels`)]);
      const picker = await funnelPicker("contact", id, fs, () => contactDrawer(id));
      const note = h("textarea", { placeholder: "Add a note to the timeline", "aria-label": "Note" });
      openDrawer(
        h("h2", { text: c.full_name }),
        h("p", { class: "muted", text: [c.email, c.phone, c.source].filter(Boolean).join(" · ") }),
        h("div", { class: "row" }, (c.tags || []).map((t) => h("span", { class: "badge g", text: t })), h("span", { class: "badge v", text: `score ${c.score ?? 0}` })),
        h("h3", { style: "margin-top:18px", text: "Funnels" }),
        fs.length ? h("ul", {}, fs.map((m) => h("li", { text: `${m.funnel_name}: ${m.stage_name}${m.status === "exited" ? ` (left: ${String(m.exit_event).replace(/_/g, " ")})` : ""}` }))) : h("p", { class: "muted", text: "Not in a funnel." }),
        picker,
        h("h3", { style: "margin:18px 0 8px", text: "Timeline" }),
        !canEdit() ? null : h("form", { style: "display:flex;flex-direction:column;gap:8px;margin-bottom:14px", onsubmit: async (e) => {
          e.preventDefault();
          if (!note.value.trim()) return;
          try { await wsApi("POST", "/activities", { contact_id: c.id, kind: "note.added", summary: note.value.trim().slice(0, 500) }); contactDrawer(id); } catch (err) { toast(err.message); }
        } }, note, h("div", {}, h("button", { class: "btn small", type: "submit" }, "Add note"))),
        c.erased_at ? null : h("details", { style: "margin:0 0 14px" }, h("summary", { class: "muted", text: "Data request from this person (owners)" }),
          h("div", { class: "row", style: "margin-top:8px;flex-wrap:wrap" },
            h("button", { class: "btn small", type: "button", onclick: () => download("person", `/contacts/${c.id}/data`) }, "Download their data"),
            h("button", { class: "btn small", type: "button", onclick: async () => {
              if (!confirm(`Erase ${c.full_name}? Their details, timeline and tasks are deleted for good; payments stay for your accounts. This can't be undone.`)) return;
              try { await wsApi("POST", `/contacts/${c.id}/erase`, { note: "Requested by the person" }); toast("Erased"); $("drawer").classList.add("hidden"); go(S.view); } catch (err) { toast(err.message); }
            } }, "Erase this person"))),
        h("ul", { class: "tl" }, tl.map((a) => h("li", {}, h("div", { text: a.summary }), h("div", { class: "muted", text: `${when(a.occurred_at)} · ${actorLabel(a.actor)}` })))));
    } catch (err) { openDrawer(h("p", { text: err.message })); }
  }

  // ── start ──
  async function startConsole() {
    const { items } = await consoleApi("GET", "/overview");
    S.wsList = items.map((w) => ({ ...w, access: "agency", my_role: null }));
    S.ws = S.wsList.find((w) => w.id === CONSOLE_WS);
    if (!S.ws) { location.href = "/console"; return; }
    $("wsPick").replaceChildren(...S.wsList.map((w) => h("option", { value: w.id, selected: w.id === S.ws.id ? true : null, text: `${w.name} (managing)` })));
    $("wsPick").onchange = (e) => { history.replaceState(null, "", `/app?console=${e.target.value}`); location.reload(); };
    const so = $("signout").querySelector(".t"); if (so) so.textContent = "Back to console";
    $("login").classList.add("hidden");
    $("shell").classList.remove("hidden");
    wsApi("GET", "/approvals").then((r) => { S.pending = r.items.length; renderMenu(S.pending); }).catch(() => {});
    // The client settings page can open straight on a module or on Connections.
    const open = new URLSearchParams(location.search).get("open");
    if (open === "connections") window.TCA.openConnections = true;
    go(open === "connections" || open === "marketing" ? "marketing" : open === "gst" ? "gst" : firstView());
  }

  async function start() {
    S.cfg = await (await fetch("/app/config.json")).json();
    if (consoleMode()) { try { await startConsole(); } catch (err) { toast(err.message); } return; }
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get("access_token")) {
      saveSession(hash.get("access_token"), hash.get("refresh_token"), hash.get("expires_in"));
      history.replaceState(null, "", "/app");
    } else {
      try { const s = JSON.parse(sessionStorage.getItem("tca.session") || "null"); if (s) { S.token = s.token; S.refresh = s.refresh; S.exp = s.exp; } } catch { /* ignore */ }
    }
    if (!S.token) return showLogin();
    try {
      const { items } = await api("GET", "/me/workspaces");
      S.wsList = items;
      if (!items.length) { $("login").classList.remove("hidden"); $("loginMsg").textContent = "Your account isn't linked to a workspace yet. Ask your agency."; return; }
      // Coming back from a Connect sign-in: the same business, straight to its connections.
      const query = new URLSearchParams(location.search), back = query.get("open") === "connections", toApprove = query.get("open") === "approvals";
      if (back) history.replaceState(null, "", "/app");
      const saved = (back && query.get("ws")) || localStorage.getItem("tca.ws");
      S.ws = items.find((w) => w.id === saved) || items[0];
      $("wsPick").replaceChildren(...items.map((w) => h("option", { value: w.id, selected: w.id === S.ws.id ? true : null, text: w.access === "agency" ? `${w.name} (managing)` : w.name })));
      $("wsPick").onchange = (e) => { S.ws = S.wsList.find((w) => w.id === e.target.value); try { localStorage.setItem("tca.ws", S.ws.id); } catch { /* private mode */ } go(S.view); checkTerms(); };
      $("login").classList.add("hidden");
      $("shell").classList.remove("hidden");
      if (!isTaskUser()) wsApi("GET", "/approvals").then((r) => { S.pending = r.items.length; renderMenu(S.pending); }).catch(() => {});
      if (back) window.TCA.openConnections = true;
      go(back ? "marketing" : toApprove ? "approvals" : firstView());
      checkTerms();
    } catch (err) { showLogin(); $("loginMsg").textContent = err.message; }
  }
  // Hooks for the task screens in work.js.
  window.TCA = { $, h, icon, S, wsApi, toast, VIEWS, go, fresh: async () => { if (!consoleMode()) await refreshIfNeeded(); }, fileFetch: (sub) => (consoleMode() ? fetch(`/admin/workspaces/${S.ws.id}${sub}`, { headers: { Authorization: `Bearer ${consoleToken()}` } }) : fetch(`/api/w/${S.ws.id}${sub}`, { headers: { Authorization: `Bearer ${S.token}` } })) };
  start();
})();
