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

  const MENU = [
    ["clients", "Clients", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-7 7-7s7 3 7 7M17 4a4 4 0 0 1 0 8M22 21c0-3-2-6-5-7"],
    ["requests", "Change requests", "M12 5v14M5 12h14"],
    ["failed", "Failed Keystone calls", "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4"],
    ["new", "New workspace", "M4 4h16v16H4zM12 8v8M8 12h8"],
  ];
  function renderMenu() {
    $("menu").replaceChildren(...MENU.map(([key, label, d]) => h("button", { class: `nav${S.view === key ? " on" : ""}`, type: "button", "aria-current": S.view === key ? "page" : null, onclick: () => go(key) }, h("span", { class: "chip" }, icon(d)), h("span", { class: "t", text: label }))));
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
    async clients(el) {
      $("title").textContent = "Clients";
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

    async failed(el) {
      $("title").textContent = "Failed Keystone calls";
      const { items } = await api("GET", "/dispatches?status=failed");
      if (!items.length) return el.replaceChildren(h("div", { class: "card" }, h("p", { text: "Every call reached Keystone." })));
      el.replaceChildren(stack(...items.map((d) => h("div", { class: "card row", style: "justify-content:space-between" },
        h("div", {}, h("b", { text: d.keystone_path }), h("div", { class: "muted", text: `${d.kind} · ${d.event} · ${d.attempts} tries · ${when(d.created_at)}` }), d.last_error ? h("div", { class: "muted", text: d.last_error }) : null),
        h("button", { class: "btn primary small", type: "button", onclick: async () => { try { const r = await api("POST", `/dispatches/${d.id}/retry`); toast(r.dispatch.status === "sent" ? "Sent" : `Still failing: ${r.dispatch.last_error || ""}`); go("failed"); } catch (err) { toast(err.message); } } }, "Send again")))));
    },

    async new(el) {
      $("title").textContent = "New workspace";
      const f = {
        name: h("input", { required: true }), slug: h("input", { required: true, pattern: "[a-z0-9][a-z0-9-]{1,40}", placeholder: "e.g. traveleo" }),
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
  };

  async function workspace(w) {
    openDrawer(h("p", { class: "muted", text: "Loading…" }));
    try {
      const [{ items: members }, { items: funnels }, packs] = await Promise.all([api("GET", `/workspaces/${w.id}/members`), api("GET", `/workspaces/${w.id}/funnels`), S.packs.length ? { items: S.packs } : api("GET", "/packs")]);
      S.packs = packs.items;
      const email = h("input", { type: "email", required: true, placeholder: "client@example.com", "aria-label": "Email" });
      const role = h("select", { "aria-label": "Role" }, ["owner", "approver", "viewer"].map((r) => h("option", { value: r, text: r })));
      const pack = h("select", { "aria-label": "Pack" }, S.packs.map((p) => h("option", { value: p.key, text: `${p.name} (${p.funnels.length} funnels)` })));
      const custom = h("textarea", { placeholder: '{"key":"booking_fulfilment","name":"Booking fulfilment","record_type":"order","kind":"operations","stages":[{"key":"booked","name":"Booked"}]}', "aria-label": "Custom funnel JSON", style: "min-height:120px;font-family:monospace;font-size:12px" });
      openDrawer(
        h("h2", { text: w.name }), h("p", { class: "muted", text: `${w.plan} plan · ${w.slug}` }),
        w.status === "closing" ? h("p", { class: "badge r", text: `Closing · data deleted after ${w.delete_after}` }) : null,
        h("h3", { style: "margin-top:16px", text: "People" }),
        members.length ? h("ul", {}, members.map((m) => h("li", { text: `${m.email || m.user_id.slice(0, 8) + "…"} · ${m.role}${m.telegram_chat_id ? " · Telegram linked" : ""}` }))) : h("p", { class: "muted", text: "Nobody yet." }),
        h("form", { class: "row", onsubmit: async (e) => { e.preventDefault(); try { await api("POST", `/workspaces/${w.id}/invite`, { email: email.value, role: role.value }); toast("Invite sent"); workspace(w); } catch (err) { toast(err.message); } } }, email, role, h("button", { class: "btn small primary", type: "submit" }, "Invite")),
        h("h3", { style: "margin-top:16px", text: "Funnels" }),
        funnels.length ? h("ul", {}, funnels.map((f) => h("li", { text: `${f.name} (${f.kind}) · ${f.total} in it · ${f.stages.map((s) => s.name).join(" → ")}` }))) : h("p", { class: "muted", text: "No funnels yet." }),
        h("form", { class: "row", onsubmit: async (e) => { e.preventDefault(); try { const r = await api("POST", `/workspaces/${w.id}/funnels/install`, { pack: pack.value }); toast(`Installed ${r.created.length}, skipped ${r.skipped.length}`); workspace(w); } catch (err) { toast(err.message); } } }, pack, h("button", { class: "btn small primary", type: "submit" }, "Install pack")),
        h("h3", { style: "margin-top:16px", text: "Add a custom funnel" }),
        h("form", { style: "display:flex;flex-direction:column;gap:8px", onsubmit: async (e) => {
          e.preventDefault();
          let def; try { def = JSON.parse(custom.value); } catch { return toast("That isn't valid JSON"); }
          try { const r = await api("POST", `/workspaces/${w.id}/funnels`, def); toast(`Created ${r.created.join(", ") || "nothing new"}`); workspace(w); } catch (err) { toast(err.message); }
        } }, custom, h("div", {}, h("button", { class: "btn small", type: "submit" }, "Add funnel"))),
        h("h3", { style: "margin-top:16px", text: "Activity log" }),
        h("button", { class: "btn small", type: "button", onclick: async (e) => {
          try {
            const { items } = await api("GET", `/workspaces/${w.id}/audit`);
            e.target.replaceWith(items.length ? h("ul", { style: "max-height:220px;overflow:auto" }, items.slice(0, 50).map((a) => h("li", { text: `${new Date(a.at).toLocaleString("en-IN")} · ${a.actor_kind} · ${a.action}${a.target ? " · " + a.target : ""}` }))) : h("p", { class: "muted", text: "Nothing logged yet." }));
          } catch (err) { toast(err.message); }
        } }, "Show activity log"),
        h("h3", { style: "margin-top:16px", text: "Closing" }),
        h("p", { class: "muted", text: w.status === "closing" ? "Changes are stopped. The client can still read and download. Reopen to undo." : "Stops all changes now; the client keeps reading and downloading for 30 days, then everything is deleted." }),
        h("button", { class: w.status === "closing" ? "btn small primary" : "btn small", type: "button", onclick: async () => {
          const next = w.status === "closing" ? "active" : "closing";
          if (next === "closing" && !confirm(`Close ${w.name}? All its data is deleted in 30 days.`)) return;
          try { const r = await api("PATCH", `/workspaces/${w.id}`, { status: next }); Object.assign(w, r.workspace); toast(next === "closing" ? "Workspace closing" : "Workspace reopened"); workspace(w); } catch (err) { toast(err.message); }
        } }, w.status === "closing" ? "Reopen workspace" : "Close workspace"));
    } catch (err) { openDrawer(h("p", { text: err.message })); }
  }

  async function start() {
    if (!S.token) { $("login").classList.remove("hidden"); return; }
    $("login").classList.add("hidden"); $("shell").classList.remove("hidden");
    go("clients");
  }
  start();
})();
