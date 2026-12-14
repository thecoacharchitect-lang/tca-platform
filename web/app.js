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
    sessionStorage.removeItem("tca.session");
    S.token = S.refresh = null;
    showLogin();
  }
  async function api(method, path, body) {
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
    $("shell").classList.add("hidden");
    $("login").classList.remove("hidden");
  }
  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("email").value.trim();
    $("loginMsg").textContent = "Sending…";
    const r = await fetch(`${S.cfg.supabaseUrl}/auth/v1/otp`, { method: "POST", headers: { apikey: S.cfg.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ email, create_user: false, options: { email_redirect_to: `${location.origin}/app` } }) });
    $("loginMsg").textContent = r.ok ? "Check your email for the sign-in link." : "That email isn't set up yet. Ask Pankaj for an invite.";
  });
  $("google").addEventListener("click", () => {
    location.href = `${S.cfg.supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(location.origin + "/app")}`;
  });
  $("signout").addEventListener("click", signOut);
  $("collapse").addEventListener("click", () => $("gnav").classList.toggle("mini"));

  // ── menu ──
  const MENU = [
    ["journey", "Journey", "M3 12h4l3-8 4 16 3-8h4"],
    ["contacts", "Contacts", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-7 7-7s7 3 7 7M17 4a4 4 0 0 1 0 8M22 21c0-3-2-6-5-7"],
    ["pipelines", "Pipelines", "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v6h-4z"],
    ["approvals", "Approvals", "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"],
    ["requests", "Change requests", "M12 5v14M5 12h14"],
    ["settings", "Telegram & settings", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M4 12h2M18 12h2M12 4v2M12 18v2"],
  ];
  function renderMenu(pending) {
    $("menu").replaceChildren(...MENU.map(([key, label, d]) =>
      h("button", { class: `nav${S.view === key ? " on" : ""}`, type: "button", "aria-current": S.view === key ? "page" : null, onclick: () => go(key) },
        h("span", { class: "chip" }, icon(d)), h("span", { class: "t", text: label }),
        key === "approvals" && pending ? h("span", { class: "badge t", text: String(pending) }) : null)));
  }
  async function go(view, opts = {}) {
    S.view = view;
    if (opts.funnel) S.funnel = opts.funnel;
    $("drawer").classList.add("hidden");
    renderMenu(S.pending);
    $("actions").replaceChildren();
    $("eyebrow").textContent = S.ws ? S.ws.name : "";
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
      const { items } = await wsApi("GET", "/funnels");
      if (!items.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "No funnels yet. Pankaj sets them up for your business." })));
      const cards = items.map((f) => {
        const top = Math.max(1, ...f.stages.map((s) => s.count));
        const total = h("span", { class: "muted", text: "0" });
        countUp(total, f.total);
        const PLURAL = { contact: "contacts", company: "companies", deal: "deals", order: "orders", ticket: "tickets" };
        return h("button", { class: "card pick", type: "button", style: "display:block;width:100%;text-align:left;font:inherit;color:inherit", onclick: () => go("pipelines", { funnel: f.key }) },
          h("div", { class: "row", style: "justify-content:space-between" }, h("h3", { text: f.name }), total),
          h("div", { class: "kind", text: `${f.kind} · ${PLURAL[f.record_type] || f.record_type}` }),
          h("div", { class: "stages" }, f.stages.map((s, i) => h("div", { class: "stage-row" },
            h("span", { class: "muted", text: s.name }),
            h("span", { class: "track" }, h("span", { class: `bar s${Math.min(i, 2)}`, style: `width:${s.count ? Math.max(8, Math.round(Math.sqrt(s.count / top) * 100)) : 0}%;animation-delay:${i * 0.1}s` })),
            h("b", { text: fmt(s.count) })))));
      });
      el.replaceChildren(h("div", { class: "grid" }, cards));
    },

    async contacts(el) {
      $("title").textContent = "Contacts";
      $("actions").append(h("button", { class: "btn primary", type: "button", onclick: () => contactForm() }, "+ New contact"));
      const { items } = await wsApi("GET", "/contacts?limit=200");
      const search = h("input", { type: "search", placeholder: "Search name, email or phone", "aria-label": "Search contacts", style: "width:min(420px,100%)" });
      const body = h("tbody");
      const paint = () => {
        const q = search.value.trim().toLowerCase();
        const rows = items.filter((c) => !q || [c.full_name, c.email, c.phone].some((v) => (v || "").toLowerCase().includes(q)));
        body.replaceChildren(...rows.map((c) => h("tr", { class: "click", tabindex: "0", onclick: () => contactDrawer(c.id), onkeydown: (e) => e.key === "Enter" && contactDrawer(c.id) },
          h("td", {}, h("b", { text: c.full_name })), h("td", { text: c.email || "" }), h("td", { text: c.phone || "" }), h("td", { text: c.source || "" }),
          h("td", {}, (c.tags || []).map((t) => h("span", { class: "badge g", style: "margin-right:4px", text: t }))))));
        if (!rows.length) body.replaceChildren(h("tr", {}, h("td", { colspan: "5", class: "muted", text: "No contacts match." })));
      };
      search.addEventListener("input", paint);
      paint();
      el.replaceChildren(h("div", { class: "row" }, search), h("div", { class: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Name", "Email", "Phone", "Source", "Tags"].map((t) => h("th", { text: t })))), body)));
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
            const card = h("div", { class: "item", draggable: "true", tabindex: "0", "data-id": it.membership_id },
              h("b", { text: it.label }), h("div", { class: "muted", text: `since ${when(it.since)}` }),
              exits.length ? h("select", { class: "small", "aria-label": `Outcome for ${it.label}`, style: "margin-top:8px;width:100%;padding:6px 8px", onchange: async (e) => {
                if (!e.target.value) return;
                try { await wsApi("POST", `/memberships/${it.membership_id}/exit`, { event: e.target.value }); toast(`${it.label}: ${e.target.value.replace(/_/g, " ")}`); go("pipelines"); } catch (err) { toast(err.message); }
              } }, h("option", { value: "", text: "Outcome…" }), exits.map((x) => h("option", { value: x, text: x.replace(/_/g, " ") }))) : null);
            card.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", it.membership_id); card.classList.add("dragging"); });
            card.addEventListener("dragend", () => card.classList.remove("dragging"));
            return card;
          }));
        col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drop"); });
        col.addEventListener("dragleave", () => col.classList.remove("drop"));
        col.addEventListener("drop", async (e) => {
          e.preventDefault(); col.classList.remove("drop");
          const id = e.dataTransfer.getData("text/plain");
          try { await wsApi("POST", `/memberships/${id}/move`, { stage: st.key }); go("pipelines"); } catch (err) { toast(err.message); }
        });
        return col;
      });
      el.replaceChildren(h("p", { class: "muted", text: "Drag a card to another stage. The automations for that stage start by themselves." }), h("div", { class: "board" }, cols));
    },

    async approvals(el) {
      $("title").textContent = "Waiting for your approval";
      const { items } = await wsApi("GET", "/approvals");
      S.pending = items.length; renderMenu(S.pending);
      if (!items.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "Nothing is waiting for you." })));
      el.replaceChildren(h("div", { class: "grid" }, items.map((a) => {
        const note = h("textarea", { class: "hidden", placeholder: "What should change?", "aria-label": "What should change" });
        const card = h("div", { class: "card" },
          h("div", { class: "kind", text: a.kind }), h("h3", { style: "margin:6px 0", text: a.title }),
          a.body ? h("p", { class: "muted", style: "white-space:pre-wrap", text: a.body }) : null,
          a.preview_url && /^https:\/\//.test(a.preview_url) ? h("p", {}, h("a", { href: a.preview_url, target: "_blank", rel: "noopener noreferrer", text: "Open preview" })) : null,
          note,
          h("div", { class: "row", style: "margin-top:10px" },
            h("button", { class: "btn primary small", type: "button", onclick: () => decide(a, "approved", card) }, "Approve"),
            h("button", { class: "btn small", type: "button", onclick: () => { if (note.classList.contains("hidden")) { note.classList.remove("hidden"); note.focus(); } else decide(a, "changes_requested", card, note.value); } }, "Request changes"),
            h("button", { class: "btn small ghost", type: "button", onclick: () => decide(a, "rejected", card) }, "Reject")));
        return card;
      })));
    },

    async requests(el) {
      $("title").textContent = "Change requests";
      const { items } = await wsApi("GET", "/requests");
      const title = h("input", { placeholder: "What would you like changed or added?", "aria-label": "Request title", required: true });
      const details = h("textarea", { placeholder: "Details (optional)", "aria-label": "Details" });
      const form = h("form", { class: "card", onsubmit: async (e) => {
        e.preventDefault();
        try { await wsApi("POST", "/requests", { title: title.value, details: details.value || undefined }); toast("Request sent to Pankaj"); go("requests"); } catch (err) { toast(err.message); }
      } }, h("h3", { text: "New request" }), title, details, h("div", {}, h("button", { class: "btn primary", type: "submit" }, "Send request")));
      form.style.display = "flex"; form.style.flexDirection = "column"; form.style.gap = "10px";
      const size = { unsized: "Being sized", small: "Small · in your plan", medium: "Medium · in your plan", new_flow: "New flow · quoted" };
      el.replaceChildren(form, h("div", { class: "wrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Request", "Size", "Status", "Raised"].map((t) => h("th", { text: t })))),
        h("tbody", {}, items.length ? items.map((r) => h("tr", {}, h("td", {}, h("b", { text: r.title }), r.details ? h("div", { class: "muted", text: r.details }) : null), h("td", { text: size[r.size] || r.size }), h("td", {}, h("span", { class: "badge v", text: r.status.replace("_", " ") })), h("td", { class: "muted", text: when(r.created_at) }))) : h("tr", {}, h("td", { colspan: "4", class: "muted", text: "No requests yet." }))))));
    },

    async settings(el) {
      $("title").textContent = "Telegram & settings";
      const out = h("div");
      el.replaceChildren(h("div", { class: "card", style: "max-width:560px" },
        h("h3", { text: "Connect Telegram" }),
        h("p", { class: "muted", text: "Get approvals with one-tap buttons, hot-lead alerts and your daily summary on Telegram." }),
        h("button", { class: "btn primary", type: "button", onclick: async () => {
          try {
            const r = await wsApi("POST", "/telegram/link");
            out.replaceChildren(r.url
              ? h("p", {}, "Open ", h("a", { href: r.url, target: "_blank", rel: "noopener noreferrer", text: "this Telegram link" }), ` and tap Start. It works for ${r.expires_in_minutes} minutes.`)
              : h("p", { text: `Send /start ${r.code} to the bot within ${r.expires_in_minutes} minutes.` }));
          } catch (err) { toast(err.message); }
        } }, "Connect Telegram"), out));
    },
  };

  async function decide(a, decision, card, note) {
    try {
      await wsApi("POST", `/approvals/${a.id}/decide`, { decision, note: note || undefined });
      card.classList.add("fly");
      setTimeout(() => go("approvals"), 600);
    } catch (err) { toast(err.message); }
  }

  function openDrawer(...kids) {
    const d = $("drawer");
    d.replaceChildren(h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn small ghost", type: "button", onclick: () => d.classList.add("hidden") }, "Close")), ...kids);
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

  async function contactDrawer(id) {
    openDrawer(h("p", { class: "muted", text: "Loading…" }));
    try {
      const [{ item: c }, { items: tl }, { items: fs }] = await Promise.all([wsApi("GET", `/contacts/${id}`), wsApi("GET", `/contacts/${id}/timeline`), wsApi("GET", `/contacts/${id}/funnels`)]);
      const note = h("textarea", { placeholder: "Add a note to the timeline", "aria-label": "Note" });
      openDrawer(
        h("h2", { text: c.full_name }),
        h("p", { class: "muted", text: [c.email, c.phone, c.source].filter(Boolean).join(" · ") }),
        h("div", { class: "row" }, (c.tags || []).map((t) => h("span", { class: "badge g", text: t })), h("span", { class: "badge v", text: `score ${c.score ?? 0}` })),
        h("h3", { style: "margin-top:18px", text: "Funnels" }),
        fs.length ? h("ul", {}, fs.map((m) => h("li", { text: `${m.funnel_name}: ${m.stage_name}${m.status === "exited" ? ` (left: ${String(m.exit_event).replace(/_/g, " ")})` : ""}` }))) : h("p", { class: "muted", text: "Not in a funnel." }),
        h("h3", { style: "margin:18px 0 8px", text: "Timeline" }),
        h("form", { style: "display:flex;flex-direction:column;gap:8px;margin-bottom:14px", onsubmit: async (e) => {
          e.preventDefault();
          if (!note.value.trim()) return;
          try { await wsApi("POST", "/activities", { contact_id: c.id, kind: "note.added", summary: note.value.trim().slice(0, 500) }); contactDrawer(id); } catch (err) { toast(err.message); }
        } }, note, h("div", {}, h("button", { class: "btn small", type: "submit" }, "Add note"))),
        h("ul", { class: "tl" }, tl.map((a) => h("li", {}, h("div", { text: a.summary }), h("div", { class: "muted", text: `${when(a.occurred_at)} · ${a.actor}` })))));
    } catch (err) { openDrawer(h("p", { text: err.message })); }
  }

  // ── start ──
  async function start() {
    S.cfg = await (await fetch("/app/config.json")).json();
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
      if (!items.length) { $("login").classList.remove("hidden"); $("loginMsg").textContent = "Your account isn't linked to a workspace yet. Ask Pankaj."; return; }
      const saved = localStorage.getItem("tca.ws");
      S.ws = items.find((w) => w.id === saved) || items[0];
      $("wsPick").replaceChildren(...items.map((w) => h("option", { value: w.id, selected: w.id === S.ws.id ? true : null, text: w.name })));
      $("wsPick").onchange = (e) => { S.ws = S.wsList.find((w) => w.id === e.target.value); try { localStorage.setItem("tca.ws", S.ws.id); } catch { /* private mode */ } go(S.view); };
      $("login").classList.add("hidden");
      $("shell").classList.remove("hidden");
      wsApi("GET", "/approvals").then((r) => { S.pending = r.items.length; renderMenu(S.pending); }).catch(() => {});
      go("journey");
    } catch (err) { showLogin(); $("loginMsg").textContent = err.message; }
  }
  start();
})();
