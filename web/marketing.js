// The Coach Architect · marketing module: setup (agency), offers and topics, photos and videos.
// Plain JS like the rest of the dashboard. Everything from the server is set as text, never as HTML.
// The lists of platforms, formats, steps and sources come from the server, so no client is built in.
(() => {
  "use strict";
  const T = window.TCA;
  if (!T) return;
  const { $, h, S, wsApi, toast, VIEWS } = T;

  const M = { tab: null, d: null, edit: null };
  const DAY = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
  const MODE = { auto: "Automatic", manual: "By hand", off: "Off" };
  const BOX = "width:16px;height:16px;padding:0;margin:0;box-shadow:none";

  const field = (label, el) => h("label", { class: "f", style: "margin-top:10px" }, label, el);
  const tick = (label, checked, disabled) => {
    const box = h("input", { type: "checkbox", style: BOX, checked: checked ? true : null, disabled: disabled ? true : null });
    return { box, el: h("label", { class: "row", style: "gap:6px;font-size:13px" }, box, label) };
  };
  const input = (value, props = {}) => { const el = h(props.rows ? "textarea" : "input", props); el.value = value ?? ""; el.style.width = "100%"; el.style.boxSizing = "border-box"; return el; };
  const number = (value, min, max) => input(value, { type: "number", min: String(min), max: String(max), step: "1", required: true });
  const select = (options, value) => { const el = h("select", {}, Object.entries(options).map(([k, v]) => h("option", { value: k, text: v }))); el.value = value in options ? value : Object.keys(options)[0]; el.style.width = "100%"; return el; };
  const card = (title, note, ...kids) => h("div", { class: "card", style: "margin-bottom:16px" }, h("h3", { text: title }), note ? h("p", { class: "muted", style: "margin-top:4px", text: note }) : null, ...kids);

  VIEWS.marketing = async (el) => {
    $("title").textContent = "Marketing";
    const ws = S.ws.id;
    M.d = await wsApi("GET", "/marketing");
    if (M.ws !== ws) { M.ws = ws; M.tab = null; M.edit = null; }
    draw(el);
  };

  async function reload(el) {
    M.d = await wsApi("GET", "/marketing");
    M.edit = null;
    draw(el);
  }

  function draw(el) {
    const tabs = [M.d.can_setup && ["setup", "Setup"], ["items", "Offers and topics"], ["media", "Photos and videos"], ["connections", "Connections"]].filter(Boolean);
    if (!tabs.some(([k]) => k === M.tab)) M.tab = tabs[0][0];
    const bar = h("div", { class: "row", role: "tablist", style: "margin-bottom:14px" }, tabs.map(([k, label]) =>
      h("button", { class: `btn small${k === M.tab ? " primary" : ""}`, type: "button", role: "tab", "aria-selected": String(k === M.tab), onclick: () => { M.tab = k; M.edit = null; draw(el); } }, label)));
    if (M.tab === "connections") return connections(el, bar);
    el.replaceChildren(bar, M.tab === "setup" ? setup(el) : library(el, M.tab));
  }

  // ── connections: the client's own accounts. Credentials never reach this page. ──
  const CONNECT = {
    facebook: { field: "Facebook Page ID", how: (p) => `In Meta Business settings, open Partners, add partner ${p} and share your Facebook Page with permission to create content.` },
    instagram: { field: "Instagram account ID", how: (p) => `In Meta Business settings, open Partners, add partner ${p} and share your Instagram business account.` },
    linkedin: { field: "LinkedIn Page ID", how: (p) => `On your LinkedIn Page, open Manage admins and add ${p} as a content admin.` },
    drive: { field: "Drive folder link", how: (p) => `In Google Drive, share your content folder with ${p} as Viewer.` },
  };
  const STATUS = (c) => !c ? ["o", "Not connected"] : c.status === "ok" ? ["v", "Connected"] : c.status === "broken" ? ["o", "Not working"] : ["o", "Not checked"];

  async function connections(el, bar) {
    el.replaceChildren(bar, h("p", { class: "muted", text: "Loading..." }));
    const ws = S.ws.id;
    let apps;
    try { apps = (await wsApi("GET", "/marketing/connections")).apps; } catch (err) { if (S.ws.id === ws && M.tab === "connections") el.replaceChildren(bar, h("div", { class: "card" }, h("p", { text: err.message }))); return; }
    if (S.ws.id === ws && M.tab === "connections") showApps(el, bar, apps);
  }

  function showApps(el, bar, apps) {
    const agency = M.d.can_setup;
    const act = async (button, body, done) => {
      button.disabled = true;
      try { const r = await wsApi("POST", "/marketing/connections", body); toast(done); showApps(el, bar, r.apps); } catch (err) { toast(err.message); button.disabled = false; }
    };
    const cards = apps.map((a) => {
      const info = CONNECT[a.app];
      if (!info) return null;
      const c = a.connection, [tone, word] = STATUS(c);
      const kids = [
        h("div", { class: "row", style: "justify-content:space-between" }, h("h3", { text: a.name }), h("span", { class: `badge ${tone}`, text: word })),
        c ? h("div", { class: "muted", style: "overflow-wrap:anywhere", text: c.label }) : null,
        c && c.detail ? h("p", { style: "margin-top:6px", text: c.detail }) : null,
        c && c.checked_at ? h("div", { class: "muted", text: `Last checked ${new Date(c.checked_at).toLocaleString()}` }) : null,
        h("p", { class: "muted", style: "margin-top:8px;overflow-wrap:anywhere", text: a.ready && a.partner ? info.how(a.partner) : agency ? (a.ready ? "Add the partner ID to the agency connection in Keystone to show the client's steps here." : "First add the agency account for this in Keystone.") : "Not available yet." }),
      ];
      if (agency && a.ready) {
        const asset = input(c ? c.asset : "", { required: true, maxlength: "500" });
        const save = h("button", { class: "btn small primary", type: "submit" }, "Save and check");
        const again = c ? h("button", { class: "btn small", type: "button", onclick: () => act(again, { action: "check", app: a.app }, "Checked") }, "Check again") : null;
        const remove = c ? h("button", { class: "btn small ghost", type: "button", onclick: () => {
          if (remove.dataset.armed !== "1") { remove.dataset.armed = "1"; remove.textContent = "Disconnect?"; setTimeout(() => { if (remove.isConnected) { remove.dataset.armed = ""; remove.textContent = "Disconnect"; } }, 5000); return; }
          act(remove, { action: "remove", app: a.app }, "Disconnected");
        } }, "Disconnect") : null;
        kids.push(h("form", { onsubmit: (e) => { e.preventDefault(); act(save, { action: "save", app: a.app, asset: asset.value.trim() }, "Saved"); } }, field(info.field, asset), h("div", { class: "row", style: "margin-top:10px" }, save, again, remove)));
      }
      return h("div", { class: "card", style: "min-width:0" }, ...kids);
    });
    el.replaceChildren(bar,
      h("p", { class: "muted", style: "margin-bottom:12px", text: "No passwords are needed or stored. Access can be withdrawn at any time. WhatsApp and YouTube are not available yet." }),
      h("div", { class: "grid" }, cards));
  }

  // ── setup (agency only) ──
  function setup(el) {
    const { settings: s, catalog: c, funnels } = M.d;
    const read = []; // one function per control: writes its value into the object being saved

    const platforms = h("div", { class: "grid", style: "margin-top:10px" }, Object.entries(c.platforms).map(([key, name]) => {
      const p = s.platforms[key];
      const on = tick("On", p.on);
      const formats = Object.entries(c.formats).map(([k, v]) => [k, tick(v, p.formats.includes(k))]);
      const days = c.days.map((d) => [d, tick(DAY[d], p.days.includes(d))]);
      const time = input(p.time, { type: "time", required: true });
      const note = input(p.caption_note, { maxlength: "500", placeholder: "e.g. short, with 5 hashtags" });
      read.push((out) => (out.platforms[key] = { on: on.box.checked, formats: formats.filter(([, t]) => t.box.checked).map(([k]) => k), days: days.filter(([, t]) => t.box.checked).map(([k]) => k), time: time.value, caption_note: note.value }));
      return h("fieldset", { style: "border:1px solid var(--line);border-radius:14px;padding:12px;margin:0;min-width:0" },
        h("legend", { style: "font-weight:700", text: name }), on.el,
        h("div", { class: "muted", style: "margin-top:10px", text: "What to post" }), h("div", { class: "row", style: "margin-top:4px" }, formats.map(([, t]) => t.el)),
        h("div", { class: "muted", style: "margin-top:10px", text: "Posting days" }), h("div", { class: "row", style: "margin-top:4px" }, days.map(([, t]) => t.el)),
        field("Posting time", time), field("Caption style", note));
    }));

    const funnelOptions = { "": "No funnel yet", ...Object.fromEntries(funnels.map((f) => [f.key, f.name])) };
    const sources = h("div", { class: "grid", style: "margin-top:10px" }, Object.entries(c.sources).map(([key, name]) => {
      const on = tick(name, s.sources[key].on);
      const funnel = select(funnelOptions, s.sources[key].funnel);
      read.push((out) => (out.sources[key] = { on: on.box.checked, funnel: funnel.value }));
      return h("div", {}, on.el, field("Leads go into", funnel));
    }));
    const hot = select(c.handlers, s.hot_lead);
    read.push((out) => (out.hot_lead = hot.value));

    const steps = h("div", { class: "grid", style: "margin-top:6px" }, Object.entries(c.steps).map(([key, name]) => {
      const mode = select(Object.fromEntries(c.modes.map((m) => [m, MODE[m] || m])), s.steps[key]);
      read.push((out) => (out.steps[key] = mode.value));
      return field(name, mode);
    }));

    // A grid of labelled inputs that all belong to one group of settings.
    const group = (name, rows) => h("div", { class: "grid", style: "margin-top:6px" }, rows.map(([key, label, control, value]) => {
      read.push((out) => (out[name][key] = value ? value(control) : control.value));
      return field(label, control);
    }));
    const num = (n) => Number(n.value);

    const quantities = group("quantities", Object.entries(c.formats).map(([k, v]) => [k, v, number(s.quantities[k], 0, 300), num]));
    const sc = s.schedule;
    const paused = tick("Pause everything", sc.paused);
    read.push((out) => (out.schedule.paused = paused.box.checked));
    const schedule = group("schedule", [
      ["start", "Start date", input(sc.start, { type: "date" })],
      ["end", "End date", input(sc.end, { type: "date" })],
      ["advance_days", "Create content this many days ahead", number(sc.advance_days, 0, 60), num],
      ["approval_hours", "Hours the client has to approve", number(sc.approval_hours, 0, 336), num],
      ["revisions", "Rounds of changes", number(sc.revisions, 0, 10), num],
      ["reel_min", "Shortest reel (seconds)", number(sc.reel_min, 3, 180), num],
      ["reel_max", "Longest reel (seconds)", number(sc.reel_max, 3, 180), num],
      ["repeat_days", "Days before a topic can repeat", number(sc.repeat_days, 0, 365), num],
      ["followup_days", "Follow up on these days", input(sc.followup_days.join(", "), { pattern: "[0-9, ]*" }), (i) => i.value.split(",").map((x) => x.trim()).filter(Boolean).map(Number)],
    ]);
    const mix = group("mix", [["offers", "Offers %"], ["education", "Helpful tips %"], ["trust", "Trust and proof %"], ["engagement", "Engagement %"]].map(([k, label]) => [k, label, number(s.mix[k], 0, 100), num]));
    const brand = group("brand", [
      ["tagline", "Tagline", input(s.brand.tagline)],
      ["colours", "Brand colours", input(s.brand.colours)],
      ["fonts", "Fonts", input(s.brand.fonts)],
      ["tone", "Tone of voice", input(s.brand.tone)],
      ["languages", "Languages", input(s.brand.languages)],
      ["audience", "Audience", input(s.brand.audience, { rows: "3" })],
      ["claims", "Claims and prices the client has confirmed", input(s.brand.claims, { rows: "3" })],
      ["avoid", "Never say or show", input(s.brand.avoid, { rows: "3" })],
    ]);
    const contacts = group("contacts", [
      ["approver", "Who approves content", input(s.contacts.approver)],
      ["lead_whatsapp", "WhatsApp number for leads", input(s.contacts.lead_whatsapp, { type: "tel" })],
      ["closer", "Who closes the sale", input(s.contacts.closer)],
    ]);

    const save = h("button", { class: "btn primary", type: "submit" }, "Save setup");
    return h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const out = { platforms: {}, sources: {}, steps: {}, quantities: {}, schedule: {}, mix: {}, brand: {}, contacts: {} };
      read.forEach((f) => f(out));
      save.disabled = true;
      try { await wsApi("PUT", "/marketing/settings", out); toast("Setup saved"); await reload(el); } catch (err) { toast(err.message); save.disabled = false; }
    } },
      h("p", { class: "muted", style: "margin-bottom:12px", text: "Saving records the setup. Content is not created or posted yet; those steps are still being built." }),
      card("Platforms", "Switch on only the platforms this client uses.", platforms),
      card("Where leads come from", "Each source that is on can feed one funnel.", sources, field("Ready-to-buy leads are handled by", hot)),
      card("How each step runs", null, steps),
      card("Posts per month", "The package quantity for each format.", quantities),
      card("Schedule", null, h("div", { style: "margin-top:8px" }, paused.el), schedule),
      card("Content mix", "Must add up to 100%.", mix),
      card("Brand", null, brand),
      card("People", null, contacts),
      save);
  }

  // ── library: offers and topics, photos and videos ──
  const LIB = {
    items: {
      kinds: "item_kinds", tick: "confirmed", tickLabel: "Confirmed by the client", add: "Add offer or topic", empty: "No offers or topics yet.",
      fields: (i) => [["title", "Title", input(i.title, { required: true, maxlength: "200" })], ["price_text", "Price", input(i.price_text, { maxlength: "120" })], ["starts_on", "Starts", input(i.starts_on, { type: "date" })], ["ends_on", "Ends", input(i.ends_on, { type: "date" })], ["url", "Link (https://)", input(i.url, { type: "url" })], ["details", "Details", input(i.details, { rows: "3", maxlength: "4000" })]],
      line: (i) => [i.price_text, i.starts_on || i.ends_on ? `${i.starts_on || "now"} to ${i.ends_on || "open"}` : null].filter(Boolean).join(" · "),
    },
    media: {
      kinds: "media_kinds", tick: "rights_ok", tickLabel: "We have permission to use it", add: "Add photo or video", empty: "No photos or videos yet.",
      fields: (i) => [["title", "Name", input(i.title, { required: true, maxlength: "200" })], ["url", "Link to the file (https://)", input(i.url, { type: "url", required: true })]],
      line: () => "",
    },
  };

  function library(el, tab) {
    const L = LIB[tab], kinds = M.d.catalog[L.kinds], rows = M.d[tab], can = M.d.can_edit_library;
    const note = can ? null : h("p", { class: "muted", style: "margin-bottom:12px", text: "Your agency looks after this. You can view it here." });
    if (M.edit) return form(el, tab, M.edit);
    const add = can ? h("button", { class: "btn small primary", type: "button", style: "margin-bottom:14px", onclick: () => { M.edit = {}; draw(el); } }, L.add) : null;
    const list = rows.length ? h("div", { class: "grid" }, rows.map((i) => {
      const remove = h("button", { class: "btn small ghost", type: "button", onclick: async () => {
        // Two clicks, so nothing is removed by accident.
        if (remove.dataset.armed !== "1") { remove.dataset.armed = "1"; remove.textContent = "Remove it?"; setTimeout(() => { if (remove.isConnected) { remove.dataset.armed = ""; remove.textContent = "Remove"; } }, 5000); return; }
        try { await wsApi("DELETE", `/marketing/${tab}/${i.id}`); toast("Removed"); await reload(el); } catch (err) { toast(err.message); }
      } }, "Remove");
      return h("div", { class: "card" },
        h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "kind", text: kinds[i.kind] || i.kind }), h("span", { class: `badge ${i[L.tick] ? "v" : "o"}`, text: i[L.tick] ? (tab === "items" ? "Confirmed" : "Permission held") : (tab === "items" ? "Not confirmed" : "Permission not confirmed") })),
        h("h3", { style: "margin:6px 0;overflow-wrap:anywhere", text: i.title }),
        L.line(i) ? h("div", { class: "muted", text: L.line(i) }) : null,
        i.details ? h("p", { class: "muted", style: "white-space:pre-wrap", text: i.details.slice(0, 280) }) : null,
        i.url ? h("a", { href: i.url, target: "_blank", rel: "noopener noreferrer", text: "Open link" }) : null,
        can ? h("div", { class: "row", style: "margin-top:10px" }, h("button", { class: "btn small", type: "button", onclick: () => { M.edit = i; draw(el); } }, "Edit"), remove) : null);
    })) : h("div", { class: "card" }, h("p", { text: L.empty }));
    return h("div", {}, note, add, list);
  }

  function form(el, tab, item) {
    const L = LIB[tab];
    const kind = select(M.d.catalog[L.kinds], item.kind);
    const fields = L.fields(item);
    const ok = tick(L.tickLabel, item[L.tick]);
    const save = h("button", { class: "btn primary small", type: "submit" }, "Save");
    return h("form", { class: "card", style: "max-width:560px", onsubmit: async (e) => {
      e.preventDefault();
      // Empty boxes are sent as "nothing" so an old value can be cleared.
      const body = { kind: kind.value, [L.tick]: ok.box.checked };
      for (const [k, , control] of fields) body[k] = control.value.trim() || null;
      save.disabled = true;
      try {
        await wsApi(item.id ? "PATCH" : "POST", `/marketing/${tab}${item.id ? `/${item.id}` : ""}`, body);
        toast("Saved"); await reload(el);
      } catch (err) { toast(err.message); save.disabled = false; }
    } },
      h("h3", { text: item.id ? "Edit" : L.add }),
      field("Type", kind), fields.map(([, label, control]) => field(label, control)),
      h("div", { style: "margin-top:12px" }, ok.el),
      h("div", { class: "row", style: "margin-top:14px" }, save, h("button", { class: "btn small", type: "button", onclick: () => { M.edit = null; draw(el); } }, "Cancel")));
  }
})();
