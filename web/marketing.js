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
    if (M.ws !== ws) { M.ws = ws; M.tab = null; M.edit = null; M.post = null; M.month = null; }
    if (T.openConnections) { T.openConnections = false; M.tab = "connections"; }
    draw(el);
  };

  async function reload(el) {
    M.d = await wsApi("GET", "/marketing");
    M.edit = null;
    draw(el);
  }

  function draw(el) {
    const tabs = [["calendar", "Calendar"], ["leads", "Leads"], ["report", "Report"], M.d.can_setup && ["setup", "Setup"], ["items", "Offers and topics"], ["media", "Photos and videos"], ["connections", "Connections"], M.d.can_setup && ["recordings", "Clone recordings"]].filter(Boolean);
    if (!tabs.some(([k]) => k === M.tab)) M.tab = tabs[0][0];
    const bar = h("div", { class: "row", role: "tablist", style: "margin-bottom:14px" }, tabs.map(([k, label]) =>
      h("button", { class: `btn small${k === M.tab ? " primary" : ""}`, type: "button", role: "tab", "aria-selected": String(k === M.tab), onclick: () => { M.tab = k; M.edit = null; M.post = null; draw(el); } }, label)));
    if (M.tab === "connections") return connections(el, bar);
    if (M.tab === "recordings") return recordings(el, bar);
    if (LIVE[M.tab]) return loadTab(el, bar, M.tab);
    el.replaceChildren(bar, M.tab === "setup" ? setup(el) : library(el, M.tab));
  }

  // ── calendar, leads and report: each is read fresh when its tab opens ──
  const LIVE = { calendar: "/marketing/posts", leads: "/marketing/leads", report: "/marketing/report" };
  async function loadTab(el, bar, tab) {
    el.replaceChildren(bar, h("p", { class: "muted", text: "Loading..." }));
    const ws = S.ws.id, here = () => S.ws.id === ws && M.tab === tab;
    let data;
    try { data = await wsApi("GET", LIVE[tab]); } catch (err) { if (here()) el.replaceChildren(bar, h("div", { class: "card" }, h("p", { text: err.message }))); return; }
    if (here()) el.replaceChildren(bar, ({ calendar, leads, report })[tab](el, data));
  }
  // One action against the server, then the tab is read again.
  const run = async (el, button, method, path, body, done) => {
    button.disabled = true;
    try { const r = await wsApi(method, path, body); toast(typeof done === "function" ? done(r) : done); draw(el); } catch (err) { toast(err.message); button.disabled = false; }
  };
  const armed = (label, again, fn) => {
    const b = h("button", { class: "btn small ghost", type: "button", onclick: () => {
      if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = again; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ""; b.textContent = label; } }, 5000); return; }
      fn(b);
    } }, label);
    return b;
  };
  const month = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const TONE = { planned: "g", for_approval: "o", changes: "o", approved: "v", posting: "v", posted: "", failed: "o" };

  // Draws a post's images, stores them, and puts their links on the post.
  async function makeImages(p, photo, layout) {
    // The library's own logo and this location's photos; a chosen background photo comes first.
    const usable = (M.d.media || []).filter((m) => m.rights_ok);
    const place = String(p.location || "").trim().toLowerCase();
    const load = async (m) => { try { const r = await fetch(m.url); return r.ok ? await createImageBitmap(await r.blob()) : null; } catch { return null; } };
    // A picture titled "... cover" is the carousel's cover art; the rest are the photos.
    const here = place ? usable.filter((m) => m.kind === "photo" && m.title.toLowerCase().includes(place)) : [];
    const isCover = (m) => /\bcover\b/i.test(m.title);
    const rest = here.filter((m) => !isCover(m));
    // Pictures needed by a post: one, or a carousel's cover and one per line.
    const need = (q) => { const n = window.TCACreative.points(q).length; return q.format === "post" ? 1 : q.format === "carousel" && n >= 2 ? n + 1 : 0; };
    // Turns are counted over every image post of this location, so a picture comes back only after the others.
    const before = (M.posts || []).filter((q) => String(q.location || "").trim().toLowerCase() === place && (q.post_date < p.post_date || (q.post_date === p.post_date && q.id < p.id)));
    const start = before.reduce((sum, q) => sum + need(q), 0);
    const lines = p.format === "carousel" ? ["", ...window.TCACreative.points(p)] : [p.title];
    const chosen = rest.length ? window.TCACreative.choose(lines, rest.map((m) => m.title), start).map((i) => rest[i]) : [];
    // A single post may be a collage, so it gets a few more than its own.
    const spare = p.format === "post" ? rest.filter((m) => !chosen.includes(m) && !/\(detail\)/i.test(m.title)) : [];
    const from = spare.length ? (start + 1) % spare.length : 0;
    const wanted = [...chosen, ...[...spare.slice(from), ...spare.slice(0, from)].slice(0, 3)];
    const own = await Promise.all(wanted.map(async (m) => ({ title: m.title, img: await load(m) })));
    const all = [{ title: "", img: photo }, ...own].filter((x) => x.img);
    // A chosen background photo is the cover; the slides keep their own pictures.
    if (photo && p.format === "carousel") all.splice(1, 1);
    const photos = all.map((x) => x.img), titles = all.map((x) => x.title);
    const coverArt = here.find(isCover);
    // The newest logo that opens is used, so a link that no longer works does not hide it.
    let logo = null;
    for (const m of usable.filter((m) => m.kind === "logo").reverse()) if ((logo = await load(m))) break;
    const slides = await window.TCACreative.make(p, { brand: M.d.settings?.brand, name: S.ws.name.replace(/ \(managing\)$/, ""), photos, titles, art: coverArt ? await load(coverArt) : null, logo, phone: M.d.settings?.contacts?.lead_whatsapp || "", layout });
    const urls = [];
    for (const image of slides) urls.push((await wsApi("POST", `/marketing/posts/${p.id}/creative`, { image })).url);
    await wsApi("PATCH", `/marketing/posts/${p.id}`, { media_urls: urls });
  }
  async function makeAll(el, button, posts) {
    button.disabled = true;
    let made = 0, held = "";
    const file = M.photo;
    let photo = null;
    try { photo = file ? await createImageBitmap(file) : null; } catch { toast("That photo could not be read"); button.disabled = false; return; }
    for (const [i, p] of posts.entries()) {
      try { await makeImages(p, photo, i); made++; } catch (err) { held = held || `${p.title}: ${err.message}`; }
    }
    toast(held ? `Made ${made} of ${posts.length}. ${held}` : `Made images for ${made} post${made === 1 ? "" : "s"}`);
    draw(el);
  }
  const drawable = (p) => (p.format === "post" || p.format === "carousel") && (p.status === "planned" || p.status === "changes");

  function calendar(el, d) {
    M.posts = d.posts;
    if (M.post) { const p = d.posts.find((x) => x.id === M.post); if (p) return postForm(el, d, p); M.post = null; }
    const months = [...new Set(d.posts.map((p) => p.post_date.slice(0, 7)))].sort();
    const now = new Date().toISOString().slice(0, 7);
    if (M.month !== "all" && !months.includes(M.month)) M.month = months.find((m) => m >= now) || months[0] || "all";
    M.vertical = M.vertical || "all";
    M.status = M.status || "all";
    const pick = (value, options, set) => { const s = select(options, value); s.style.width = "auto"; s.onchange = () => { set(s.value); draw(el); }; return s; };
    const filters = h("div", { class: "row", style: "margin-bottom:14px" },
      pick(M.month, { all: "All months", ...Object.fromEntries(months.map((m) => [m, month(m)])) }, (v) => (M.month = v)),
      pick(M.vertical, { all: "All channels", ...d.verticals }, (v) => (M.vertical = v)),
      pick(M.status, { all: "Every status", ...d.statuses }, (v) => (M.status = v)));
    const shown = d.posts.filter((p) => (M.month === "all" || p.post_date.startsWith(M.month)) && (M.vertical === "all" || p.vertical === M.vertical) && (M.status === "all" || p.status === M.status));
    const waiting = d.posts.filter((p) => p.status === "for_approval").length;
    const note = d.can_decide && waiting ? h("p", { style: "margin-bottom:12px;font-weight:600", text: `${waiting} waiting for your approval.` }) : null;

    const chosen = new Map();
    let tools = null;
    if (d.can_plan) {
      const send = h("button", { class: "btn small primary", type: "button", onclick: () => {
        const ids = [...chosen].filter(([, box]) => box.checked).map(([id]) => id);
        if (!ids.length) return toast("Tick the posts to send first");
        run(el, send, "POST", "/marketing/posts/send", { ids }, (r) => r.held.length ? `Sent ${r.sent}. Held ${r.held.length}: ${r.held[0].title} (${r.held[0].why})` : `Sent ${r.sent} for approval`);
      } }, "Send ticked for approval");
      const all = h("button", { class: "btn small", type: "button", onclick: () => { const on = [...chosen.values()].some((b) => !b.checked); chosen.forEach((b) => (b.checked = on)); } }, "Tick all shown");
      const photo = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", onchange: () => (M.photo = photo.files[0] || null) });
      M.photo = null;
      const make = h("button", { class: "btn small", type: "button", onclick: () => {
        const list = shown.filter((p) => drawable(p) && !p.media_urls?.length);
        if (!list.length) return toast("No image posts or carousels without images here");
        makeAll(el, make, list);
      } }, "Make missing images");
      tools = h("div", { style: "margin-bottom:14px" }, h("div", { class: "row" }, send, all, make), field("Background photo for the images you make (optional)", photo));
    }

    const cards = shown.map((p) => {
      const kids = [
        h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "kind", text: `${day(p.post_date)} · ${d.formats[p.format] || p.format}` }), h("span", { class: `badge ${TONE[p.status]}`, text: d.statuses[p.status] })),
        h("h3", { style: "margin:6px 0;overflow-wrap:anywhere", text: p.title }),
        h("div", { class: "muted", text: [d.verticals[p.vertical], p.location, p.season].filter(Boolean).join(" · ") }),
        h("p", { style: "white-space:pre-wrap;margin-top:8px;overflow-wrap:anywhere", text: p.caption }),
        (p.media_urls || []).map((u, i) => h("a", { href: u, target: "_blank", rel: "noopener noreferrer", style: "margin-right:10px", text: `Open creative ${p.media_urls.length > 1 ? i + 1 : ""}` })),
        p.needs && p.status !== "posted" ? h("p", { class: "muted", style: "margin-top:6px", text: `Needed first: ${p.needs}` }) : null,
        p.status === "changes" && p.feedback ? h("p", { style: "margin-top:6px", text: `Change asked: ${p.feedback}` }) : null,
        p.error ? h("p", { style: "margin-top:6px;overflow-wrap:anywhere", text: p.error }) : null,
      ];
      if (d.can_decide && p.status === "for_approval") {
        const note = input("", { maxlength: "1000", placeholder: "What should change?" });
        const yes = h("button", { class: "btn small primary", type: "button", onclick: () => run(el, yes, "POST", `/marketing/posts/${p.id}/decide`, { decision: "approve", updated_at: p.updated_at }, "Approved") }, "Approve");
        const no = h("button", { class: "btn small", type: "button", onclick: () => run(el, no, "POST", `/marketing/posts/${p.id}/decide`, { decision: "changes", note: note.value, updated_at: p.updated_at }, "Sent back") }, "Ask for changes");
        kids.push(h("div", { style: "margin-top:10px" }, note), h("div", { class: "row", style: "margin-top:8px" }, yes, no));
      }
      if (d.can_plan) {
        const row = h("div", { class: "row", style: "margin-top:10px" });
        if (p.status === "planned" || p.status === "changes") { const t = tick("Send", false); chosen.set(p.id, t.box); row.append(t.el); }
        if (drawable(p)) { const again = h("button", { class: "btn small", type: "button", onclick: () => makeAll(el, again, [p]) }, p.media_urls?.length ? "Make images again" : "Make images"); row.append(again); }
        if (p.status !== "posted" && p.status !== "posting") row.append(h("button", { class: "btn small", type: "button", onclick: () => { M.post = p.id; draw(el); } }, "Edit"));
        if (p.status === "approved" || p.status === "failed") row.append(armed("Mark as posted", "Posted by hand?", (b) => run(el, b, "POST", `/marketing/posts/${p.id}/posted`, {}, "Marked as posted")));
        if (p.status === "failed") { const again = h("button", { class: "btn small", type: "button", onclick: () => run(el, again, "POST", `/marketing/posts/${p.id}/retry`, {}, "Will try again shortly") }, "Try again"); row.append(again); }
        if (p.status !== "posted" && p.status !== "posting") row.append(armed("Delete", "Delete it?", (b) => run(el, b, "DELETE", `/marketing/posts/${p.id}`, undefined, "Deleted")));
        kids.push(row);
      }
      return h("div", { class: "card", style: "min-width:0" }, ...kids);
    });

    return h("div", {}, note, filters, tools,
      shown.length ? h("div", { class: "grid" }, cards) : h("div", { class: "card" }, h("p", { text: d.posts.length ? "Nothing matches these filters." : "No content planned yet." })),
      d.can_plan ? importBox(el, d) : null);
  }

  function importBox(el, d) {
    const vertical = select(d.verticals, "social");
    const year = number(new Date().getFullYear() + 1, 2025, 2100);
    const text = input("", { rows: "6", required: true, placeholder: "Copy the rows from your sheet, including the heading row, and paste here" });
    const add = h("button", { class: "btn small primary", type: "submit" }, "Add to calendar");
    return h("form", { class: "card", style: "margin-top:16px", onsubmit: (e) => { e.preventDefault(); run(el, add, "POST", "/marketing/posts/import", { vertical: vertical.value, year: Number(year.value), text: text.value }, (r) => `Added ${r.added}${r.skipped ? `, ${r.skipped} already there` : ""}`); } },
      h("h3", { text: "Add a content plan" }), h("p", { class: "muted", text: "Headings needed: Date, Media type, Hook (or Title). Also read: Location, Topic, Content type, Season or event, CTA, Caption, Needed before posting, Media link." }),
      field("Which channel is this plan for", vertical), field("Year, when the dates do not show one", year), field("Rows", text), h("div", { style: "margin-top:10px" }, add));
  }

  function postForm(el, d, p) {
    const date = input(p.post_date, { type: "date", required: true });
    const time = input(p.post_time, { type: "time" });
    const format = select(d.formats, p.format);
    const title = input(p.title, { required: true, maxlength: "300" });
    const caption = input(p.caption, { rows: "6", maxlength: "3000" });
    const media = input((p.media_urls || []).join("\n"), { rows: "3", placeholder: "One https:// link per line. It must open the file directly." });
    const needs = input(p.needs, { maxlength: "500" });
    const slides = input((p.slides || []).join("\n"), { rows: "5", placeholder: "Carousel only: one slide per line. Make the images again after a change." });
    const save = h("button", { class: "btn small primary", type: "submit" }, "Save");
    const back = () => { M.post = null; draw(el); };
    return h("form", { class: "card", style: "max-width:640px", onsubmit: async (e) => {
      e.preventDefault();
      save.disabled = true;
      try {
        await wsApi("PATCH", `/marketing/posts/${p.id}`, { post_date: date.value, post_time: time.value, format: format.value, title: title.value, caption: caption.value, media_urls: media.value.split(/\s+/).filter(Boolean), needs: needs.value, slides: slides.value.split("\n").map((t) => t.trim()).filter(Boolean) });
        toast("Saved"); back();
      } catch (err) { toast(err.message); save.disabled = false; }
    } },
      h("h3", { text: "Edit post" }), h("p", { class: "muted", text: "Changing what the client saw sends the post back to Planned, so they approve it again." }),
      field("Date", date), field("Time (empty = the platform's usual time)", time), field("Media type", format), field("Hook or title", title), field("Caption", caption), field("Slide text", slides), field("Creative links", media), field("Still needed (clear when done)", needs),
      h("div", { class: "row", style: "margin-top:14px" }, save, h("button", { class: "btn small", type: "button", onclick: back }, "Cancel")));
  }

  function leads(el, d) {
    const can = d.can_work && (M.d.can_setup || M.d.can_edit_library);
    const rows = [...d.leads].reverse().map((l) => {
      const status = select(d.statuses, l.status);
      status.disabled = !can;
      status.onchange = () => run(el, status, "PATCH", `/marketing/leads/${l.id}`, { status: status.value }, "Saved");
      const hot = tick("Ready to buy", l.hot, !can);
      hot.box.onchange = () => run(el, hot.box, "PATCH", `/marketing/leads/${l.id}`, { hot: hot.box.checked }, "Saved");
      return h("div", { class: "card", style: "min-width:0" },
        h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "kind", text: `${l.platform} · ${l.location || l.keyword}` }), l.hot ? h("span", { class: "badge o", text: "Ready to buy" }) : null),
        h("h3", { style: "margin:6px 0;overflow-wrap:anywhere", text: l.name }),
        h("p", { class: "muted", style: "overflow-wrap:anywhere", text: l.message }),
        h("div", { class: "muted", text: new Date(l.created_at).toLocaleString() }),
        field("Status", status), h("div", { style: "margin-top:8px" }, hot.el));
    });
    let add = null;
    if (M.d.can_setup || M.d.can_edit_library) {
      const platform = select({ instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", youtube: "YouTube" }, "instagram");
      const text = input("", { rows: "4", required: true, placeholder: "One comment per line: name, a tab, then the comment" });
      const button = h("button", { class: "btn small primary", type: "submit" }, "Add leads");
      add = h("form", { class: "card", style: "margin-top:16px", onsubmit: (e) => { e.preventDefault(); run(el, button, "POST", "/marketing/leads/import", { platform: platform.value, text: text.value }, (r) => `Added ${r.added}, ignored ${r.ignored} without a keyword or already there`); } },
        h("h3", { text: "Add comments by hand" }), field("Platform", platform), field("Comments", text), h("div", { style: "margin-top:10px" }, button));
    }
    return h("div", {}, rows.length ? h("div", { class: "grid" }, rows) : h("div", { class: "card" }, h("p", { text: "No leads yet." })), add);
  }

  function report(el, d) {
    const list = (title, data) => h("div", { class: "card" }, h("h3", { text: title }),
      Object.keys(data).length ? Object.entries(data).sort().map(([k, v]) => h("div", { class: "row", style: "justify-content:space-between;margin-top:6px" }, h("span", { text: k }), h("b", { text: String(v) }))) : h("p", { class: "muted", text: "Nothing yet." }));
    const b = d.budget;
    const money = b && h("div", { class: "card" }, h("h3", { text: "Writing cost this month" }),
      h("p", {}, h("b", { text: `$${b.spent.toFixed(2)} of $${b.limit}` })),
      b.raised ? h("p", { class: "muted", text: "$7 approved for this month." })
        : h("div", {}, h("p", { class: "muted", text: "Writing stops near $5." }),
          armed("Approve $7 this month", "Tap again to approve", (btn) => run(el, btn, "POST", "/marketing/budget", {}, "Approved up to $7 for this month"))));
    return h("div", { class: "grid" }, money,
      list("Content by status", d.posts.by_status), list("Published by month", d.posts.by_month), list("Published by location", d.posts.by_location),
      list("Leads by status", d.leads.by_status), list("Leads by location", d.leads.by_location), list("Leads by platform", d.leads.by_platform),
      list("Totals", { "Posts in calendar": d.posts.total, "Leads": d.leads.total, "Ready to buy": d.leads.hot }));
  }

  // ── connections: the client's own accounts. Credentials never reach this page. ──
  const CONNECT = {
    facebook: { field: "Facebook Page ID", how: (p) => `In Meta Business settings, open Partners, add partner ${p} and share your Facebook Page with permission to create content.` },
    instagram: { field: "Instagram account ID", how: (p) => `In Meta Business settings, open Partners, add partner ${p} and share your Instagram business account.` },
    linkedin: { field: "LinkedIn Page ID", how: (p) => `On your LinkedIn Page, open Manage admins and add ${p} as a content admin.` },
    youtube: { field: "YouTube channel ID", signinOnly: true },
    drive: { field: "Drive folder link", how: (p) => `In Google Drive, share your content folder with ${p} as Viewer.` },
  };
  const STATUS = (c) => !c ? ["o", "Not connected"] : c.status === "ok" ? ["v", "Connected"] : c.status === "broken" ? ["o", "Not working"] : ["o", "Not checked"];

  // ── clone recordings (agency only): send a person a private link, then see what came in ──
  async function recordings(el, bar) {
    const ws = S.ws.id, here = () => S.ws.id === ws && M.tab === "recordings";
    el.replaceChildren(bar, h("p", { class: "muted", text: "Loading..." }));
    let d;
    try { d = await wsApi("GET", "/marketing/recordings"); } catch (err) { if (here()) el.replaceChildren(bar, h("div", { class: "card" }, h("p", { text: err.message }))); return; }
    if (!here()) return;
    const linkBox = h("div", {});
    // The link is shown once: only its fingerprint is stored.
    const show = (name, token) => {
      const url = `${location.origin}/record#${token}`;
      const out = input(url, { readonly: true });
      linkBox.replaceChildren(card(`Link for ${name}`, "Copy it now and send it to them. It is shown only once.", out,
        h("button", { class: "btn small primary", type: "button", style: "margin-top:10px", onclick: async () => { try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch { out.select(); toast("Select and copy the link"); } } }, "Copy link")));
      linkBox.scrollIntoView({ block: "nearest" });
    };
    const name = input("", { maxlength: "120", required: true, placeholder: "Person who will record" });
    const language = select(Object.fromEntries(Object.keys(d.scripts).map((k) => [k, k])), "English");
    const script = input(d.scripts[language.value], { rows: "8", maxlength: "3000" });
    language.onchange = () => { script.value = d.scripts[language.value]; };
    const days = number(7, 1, 30);
    const make = h("button", { class: "btn small primary", type: "submit", style: "margin-top:12px" }, "Create link");
    const form = h("form", { onsubmit: async (e) => {
      e.preventDefault(); make.disabled = true;
      try {
        const r = await wsApi("POST", "/marketing/recordings", { name: name.value, language: language.value, script: script.value, days: Number(days.value) });
        await recordings(el, bar);
        el.querySelector("[data-links]").dispatchEvent(new CustomEvent("link", { detail: { name: r.item.name, token: r.token } }));
      } catch (err) { toast(err.message); make.disabled = false; }
    } }, field("Name", name), field("Language", language), field("Script they will read (about 1 minute)", script), field("Link works for (days)", days), make);
    linkBox.dataset.links = "1";
    linkBox.addEventListener("link", (e) => show(e.detail.name, e.detail.token));
    const rows = d.items.map((r) => {
      const files = h("div", { style: "margin-top:10px" });
      const open = h("button", { class: "btn small", type: "button", onclick: async () => {
        try {
          const f = await wsApi("GET", `/marketing/recordings/${r.id}/files`);
          files.replaceChildren(h("p", { class: "muted", text: "These links work for 10 minutes." }), h("div", { class: "row" }, f.items.map((x) => h("a", { class: "btn small", href: x.url, target: "_blank", rel: "noopener noreferrer", text: x.label }))));
        } catch (err) { toast(err.message); }
      } }, "View files");
      const again = h("button", { class: "btn small", type: "button", onclick: async () => {
        try { const x = await wsApi("POST", `/marketing/recordings/${r.id}/link`, {}); show(x.item.name, x.token); } catch (err) { toast(err.message); }
      } }, "New link");
      const remove = armed("Delete", "Delete for good?", async () => {
        try { await wsApi("DELETE", `/marketing/recordings/${r.id}`); toast("Deleted"); await recordings(el, bar); } catch (err) { toast(err.message); }
      });
      return h("div", { class: "card" },
        h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "kind", text: r.language }), h("span", { class: `badge ${r.status === "submitted" ? "v" : "o"}`, text: { submitted: "Received", waiting: "Waiting", expired: "Link expired" }[r.status] })),
        h("h3", { style: "margin:6px 0;overflow-wrap:anywhere", text: r.name }),
        h("div", { class: "muted", text: r.consent_at ? `Consent given by ${r.consent_name} on ${day(r.consent_at.slice(0, 10))}` : "No consent yet" }),
        r.quality.length ? h("p", { style: "margin:8px 0 0;font-size:13px", text: `Quality to check: ${r.quality.join("; ")}` }) : r.status === "submitted" ? h("p", { class: "muted", style: "margin:8px 0 0", text: "Passed the light, clarity and sound checks" }) : null,
        h("div", { class: "row", style: "margin-top:10px" }, r.files.length ? open : null, r.status === "submitted" ? null : again, remove),
        files);
    });
    el.replaceChildren(bar, linkBox, card("New recording link", "They open it on a phone or laptop, agree, take 3 photos and read the script. No login needed.", form),
      rows.length ? h("div", { class: "grid" }, rows) : h("div", { class: "card" }, h("p", { text: "No recordings yet." })));
  }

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
        h("p", { class: "muted", style: "margin-top:8px;overflow-wrap:anywhere", text: info.signinOnly ? "Sign in with the Google account that owns the channel, allow uploads, then choose the channel." : a.ready && a.partner ? info.how(a.partner) : agency ? (a.ready ? "Add the partner ID to the agency connection in Keystone to show the client's steps here." : "First add the agency account for this in Keystone.") : "Not available yet." }),
      ];
      // The account owner's one button: sign in with the service, choose the page, done.
      if (!agency && a.signin) {
        kids.splice(kids.length - 1, 1, h("p", { class: "muted", style: "margin-top:8px", text: c && c.status === "ok" ? "You can connect again at any time." : "Sign in, allow access, then choose yours." }));
        const connect = h("button", { class: `btn${c && c.status === "ok" ? "" : " primary"}`, type: "button", style: "margin-top:10px;width:100%", onclick: async () => {
          connect.disabled = true;
          try { location.assign((await wsApi("POST", "/marketing/connections", { action: "connect", app: a.app })).url); } catch (err) { toast(err.message); connect.disabled = false; }
        } }, `${c ? "Reconnect" : "Connect"} ${a.name}`);
        kids.push(connect);
      }
      if (agency && a.signin) kids.push(h("p", { class: "muted", style: "margin-top:8px", text: "The client sees a Connect button here." }));
      if (agency && a.ready && !info.signinOnly) {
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
      h("p", { class: "muted", style: "margin-bottom:12px", text: "No passwords are needed or stored. Access can be withdrawn at any time. WhatsApp is not available yet." }),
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

    const words = input(s.keywords, { maxlength: "500", placeholder: "e.g. ARMENIA=Armenia, UAE=UAE" });
    read.push((out) => (out.keywords = words.value));
    const replyText = input(s.reply_text, { rows: "3", maxlength: "500", placeholder: "e.g. Thank you. Please message us your dates and group size." });
    read.push((out) => (out.reply_text = replyText.value));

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
      h("p", { class: "muted", style: "margin-bottom:12px", text: "Posts are published only when the Posting step is Automatic and the client has approved them. Image posts and carousels can be made in the Calendar; videos are added by link." }),
      card("Platforms", "Switch on only the platforms this client uses.", platforms),
      card("Where leads come from", "Each source that is on can feed one funnel.", sources, field("Ready-to-buy leads are handled by", hot), field("Comment keywords that make a lead", words), field("Reply sent under a keyword comment (empty sends nothing)", replyText)),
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
    return h("div", {}, note, add, list, can && tab === "media" ? [logoCard(el), many(el)] : null);
  }

  // The logo is kept on the platform, so every image made later can pick it up.
  function logoCard(el) {
    const ok = tick("We have permission to use it", false);
    const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp" });
    const save = h("button", { class: "btn small", type: "button", onclick: async () => {
      if (!file.files[0]) return toast("Choose the logo file first");
      if (!ok.box.checked) return toast("Tick the permission box first");
      save.disabled = true;
      try {
        const pic = await createImageBitmap(file.files[0]);
        const scale = Math.min(1, 512 / Math.max(pic.width, pic.height));
        const canvas = h("canvas", { width: Math.round(pic.width * scale), height: Math.round(pic.height * scale) });
        canvas.getContext("2d").drawImage(pic, 0, 0, canvas.width, canvas.height);
        await wsApi("POST", "/marketing/media/logo", { image: canvas.toDataURL("image/png").split(",")[1], rights_ok: true });
        toast("Logo saved");
        await reload(el);
      } catch (err) { toast(err.message); save.disabled = false; }
    } }, "Save logo");
    return h("div", { class: "card", style: "margin-top:16px" }, h("h3", { text: "Upload your logo" }), field("PNG or JPG file", file), h("div", { style: "margin-top:10px" }, ok.el), h("div", { class: "row", style: "margin-top:12px" }, save));
  }

  // Many photos at once: one "Name | https://link" per line.
  function many(el) {
    const rows = input("", { rows: "6", placeholder: "Armenia Tatev monastery | https://..." });
    const ok = tick("We have permission to use them", false);
    const add = h("button", { class: "btn small", type: "button", onclick: async () => {
      const lines = rows.value.split("\n").map((t) => t.trim()).filter(Boolean);
      const bad = lines.find((t) => !/^[^|]+\|\s*https:\/\/\S+$/.test(t));
      if (!lines.length || bad) return toast(bad ? `Write each line as Name | https://link: ${bad.slice(0, 60)}` : "Paste the list first");
      add.disabled = true;
      let done = 0;
      try {
        for (const line of lines) {
          const [title, url] = line.split("|").map((t) => t.trim());
          if (!M.d.media.some((x) => x.url === url)) { await wsApi("POST", "/marketing/media", { kind: "photo", title, url, rights_ok: ok.box.checked }); done++; }
        }
        toast(`Added ${done} photo${done === 1 ? "" : "s"}`);
      } catch (err) { toast(`Added ${done}, then: ${err.message}`); }
      await reload(el);
    } }, "Add all");
    return h("div", { class: "card", style: "margin-top:16px" }, h("h3", { text: "Add many photos" }), field("One per line: Name | link", rows), h("div", { style: "margin-top:10px" }, ok.el), h("div", { class: "row", style: "margin-top:12px" }, add));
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
