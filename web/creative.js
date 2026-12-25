// The Coach Architect · draws image posts and carousels from a calendar post, in the browser, with the
// client's brand, logo and photos. The layouts follow the approved samples: photo-led, big type,
// infographic, collage, and a carousel of cover, one photo per point and an end card. No client is built in.
(() => {
  "use strict";
  const W = 1080, H = 1350, PAD = 60;
  let family = "Poppins";
  const FONT = (weight, size) => `${weight} ${size}px "${family}", "Noto Sans Devanagari", "Nirmala UI", system-ui, sans-serif`;

  /** Brand colours: the hex codes in the setup text, in the order main, dark, highlight, light. */
  function palette(text) {
    const hex = String(text || "").match(/#[0-9a-fA-F]{6}\b/g) || [];
    return { main: hex[0] || "#1f4fd8", dark: hex[1] || "#0d1530", gold: hex[2] || "#ffc43d", light: hex[3] || "#f4f1ea" };
  }
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",")},${a})`;

  /** Loads the brand font (the first name in the setup text) from Google Fonts. Falls back quietly. */
  async function fonts(text, words) {
    family = (String(text || "").split(/[,:;(]/)[0].trim() || "Poppins").replace(/[^A-Za-z0-9 ]/g, "") || "Poppins";
    if (!document.fonts) return;
    const id = `tca-font-${family.replace(/ /g, "-")}`;
    let link = document.getElementById(id);
    if (!link) {
      link = document.createElement("link");
      link.id = id; link.rel = "stylesheet";
      link.href = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@500;600;700;800&display=swap`;
      await new Promise((done) => { link.onload = link.onerror = done; setTimeout(done, 5000); document.head.appendChild(link); });
    }
    await Promise.all([500, 600, 700, 800].map((w) => document.fonts.load(FONT(w, 40), words).catch(() => null)));
  }
  /** A data: link or an already decoded picture. */
  async function picture(src) {
    if (typeof src !== "string") return src || null;
    const img = new Image();
    img.src = src;
    try { await img.decode(); return img; } catch { return null; }
  }

  function wrap(c, text, width) {
    const lines = [];
    for (const part of String(text).split("\n")) {
      let line = "";
      for (const word of part.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (c.measureText(next).width <= width || !line) line = next;
        else { lines.push(line); line = word; }
      }
      if (line) lines.push(line);
    }
    return lines;
  }
  /** The largest size at which the text fits the box. Throws when it never does: that is the quality check. */
  function fit(c, text, width, height, max, min, weight, lead = 1.1) {
    for (let size = max; size >= min; size -= 4) {
      c.font = FONT(weight, size);
      const lines = wrap(c, text, width);
      if (lines.length * size * lead <= height && lines.every((l) => c.measureText(l).width <= width)) return { lines, size, weight, lead, height: lines.length * size * lead };
    }
    throw new Error("the text is too long to read on one image");
  }
  /** Writes a fitted box with its top at y; returns the bottom. `colours` may give one colour per line. */
  function write(c, box, x, y, colours, align = "left") {
    c.font = FONT(box.weight, box.size); c.textBaseline = "middle"; c.textAlign = align;
    box.lines.forEach((l, i) => { c.fillStyle = Array.isArray(colours) ? colours[i] : colours; c.fillText(l, x, y + (i + 0.5) * box.size * box.lead); });
    c.textAlign = "left";
    return y + box.height;
  }
  function round(c, x, y, w, h, r, colour) { c.fillStyle = colour; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }
  function cover(c, img, x = 0, y = 0, w = W, h = H, r = 0) {
    const scale = Math.max(w / img.width, h / img.height), iw = img.width * scale, ih = img.height * scale;
    c.save(); c.beginPath(); c.roundRect(x, y, w, h, r); c.clip();
    c.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
    c.restore();
  }
  function shade(c, dark, from) {
    const g = c.createLinearGradient(0, from, 0, H);
    g.addColorStop(0, rgba(dark, 0)); g.addColorStop(0.6, rgba(dark, 0.93)); g.addColorStop(1, rgba(dark, 0.97));
    c.fillStyle = g; c.fillRect(0, from, W, H - from);
    const top = c.createLinearGradient(0, 0, 0, 280);
    top.addColorStop(0, "rgba(0,0,0,.3)"); top.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = top; c.fillRect(0, 0, W, 280);
  }
  /** The logo in a rounded frame; without one, the business name. */
  function mark(c, k, x, y, s, ink) {
    if (k.logo) {
      c.save(); c.beginPath(); c.roundRect(x, y, s, s, s / 4); c.clip(); c.drawImage(k.logo, x, y, s, s); c.restore();
      c.strokeStyle = "#ffffff"; c.lineWidth = 4; c.beginPath(); c.roundRect(x, y, s, s, s / 4); c.stroke();
      return;
    }
    const box = fit(c, k.name, 460, 100, 36, 22, 800);
    write(c, box, x + (x > W / 2 ? s : 0), y, ink, x > W / 2 ? "right" : "left");
  }
  /** The contact button near the bottom: WhatsApp when a number is set, else the call to action. */
  function button(c, k, fill, ink, y = 1188) {
    const text = k.phone ? `WhatsApp ${k.phone}` : k.cta;
    if (!text) return;
    const box = fit(c, text, 880, 90, 46, 26, 800);
    round(c, PAD, y, W - PAD * 2, 108, 54, fill);
    write(c, box, W / 2, y + 54 - box.height / 2, ink, "center");
  }
  function progress(c, k, i, total) {
    let x = 70;
    for (let n = 0; n < total; n++) { const w = n === i ? 36 : 16; round(c, x, 1274, w, 16, 8, n === i ? k.p.gold : "rgba(255,255,255,.45)"); x += w + 14; }
    if (i < total - 1) { c.font = FONT(700, 36); c.fillStyle = "#ffffff"; c.textAlign = "right"; c.textBaseline = "middle"; c.fillText("Swipe →", W - PAD, 1282); c.textAlign = "left"; }
  }
  function sheet(colour) {
    const el = document.createElement("canvas");
    el.width = W; el.height = H;
    const c = el.getContext("2d");
    c.fillStyle = colour; c.fillRect(0, 0, W, H);
    return [el, c];
  }

  // ── single image posts ──
  function photoLed(k, title, photo) {
    const [el, c] = sheet(k.p.dark);
    cover(c, photo); shade(c, k.p.dark, 520);
    mark(c, k, PAD, PAD, 120, "#ffffff");
    const sub = k.tagline || k.cta, small = sub ? fit(c, sub, 960, 100, 44, 28, 700) : null;
    const bottom = 1150 - (small ? small.height + 20 : 0);
    const head = fit(c, title, 960, 420, 104, 48, 800, 1.08);
    write(c, head, PAD, bottom - head.height, "#ffffff");
    if (small) write(c, small, PAD, bottom + 20, k.p.gold);
    button(c, k, k.p.main, "#ffffff");
    return el;
  }
  function typography(k, title, ground, kicker) {
    const [el, c] = sheet(ground);
    mark(c, k, PAD, PAD, 120, "#ffffff");
    if (kicker) write(c, fit(c, kicker, 960, 80, 52, 30, 600), PAD, 250, "#ffffff");
    const head = fit(c, title, 960, 790, 180, 56, 800, 1.04);
    // The punch line (the last sentence, or the last third) is in the highlight colour.
    const last = title.split(/(?<=[.?!])\s+/).filter(Boolean);
    c.font = FONT(800, head.size);
    const gold = last.length > 1 ? wrap(c, last[last.length - 1], 960).length : Math.floor(head.lines.length / 3) || (head.lines.length > 1 ? 1 : 0);
    write(c, head, PAD, 350 + Math.max(0, (790 - head.height) / 2), head.lines.map((_, i) => (i >= head.lines.length - gold ? k.p.gold : "#ffffff")));
    button(c, k, "#ffffff", ground);
    return el;
  }
  const ICONS = [
    [/transfer|bus|airport|pickup|transport/i, "M3 8a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9H3z M3 11h18 M7 20v-3 M17 20v-3"],
    [/stay|hotel|room/i, "M3 19V6 M3 15h18v4 M21 15v-3a3 3 0 0 0-3-3h-7v6"],
    [/sight|tour|visit|place|city/i, "M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"],
    [/dinner|food|meal|lunch|breakfast/i, "M6 3v18 M4 3v5a2 2 0 0 0 4 0V3 M17 3c-2 1-3 4-3 8h4v10 M18 3v8"],
  ];
  const parts = (line) => { const m = String(line).match(/^(.{2,40}?)\s*(?::|\s[-–—]\s)\s*(.+)$/); return m ? [m[1], m[2]] : [String(line), ""]; };
  function infographic(k, title, points) {
    const [el, c] = sheet(k.p.light);
    mark(c, k, W - PAD - 120, PAD, 120, k.p.dark);
    const head = fit(c, title, 800, 270, 80, 40, 800, 1.08);
    const under = write(c, head, PAD, 80, k.p.dark);
    if (k.kicker) write(c, fit(c, k.kicker, 960, 60, 36, 24, 600), PAD, under + 20, k.p.main);
    const rows = points.slice(0, 5), step = Math.min(178, 720 / rows.length), tall = step - 24;
    rows.forEach((line, i) => {
      const y = 430 + i * step, [name, detail] = parts(line);
      c.shadowColor = rgba(k.p.dark, 0.12); c.shadowBlur = 34; c.shadowOffsetY = 14;
      round(c, PAD, y, 960, tall, 36, "#ffffff");
      c.shadowColor = "transparent"; c.shadowBlur = 0; c.shadowOffsetY = 0;
      const side = Math.min(104, tall - 30), top = y + (tall - side) / 2;
      round(c, 90, top, side, side, 30, k.p.main);
      const icon = ICONS.find(([word]) => word.test(name));
      if (icon) {
        c.save(); c.translate(90 + side * 0.19, top + side * 0.19); c.scale((side * 0.62) / 24, (side * 0.62) / 24);
        c.strokeStyle = "#ffffff"; c.lineWidth = 1.8; c.lineCap = "round"; c.lineJoin = "round"; c.stroke(new Path2D(icon[1])); c.restore();
      } else write(c, fit(c, String(i + 1), side, side, 50, 24, 800), 90 + side / 2, top + (side - 55) / 2, "#ffffff", "center");
      const main = fit(c, name, 750, detail ? 60 : tall - 20, detail ? 46 : 42, 22, 700);
      const more = detail ? fit(c, detail, 750, tall - main.height - 16, 30, 20, 500) : null;
      const at = y + (tall - main.height - (more ? more.height : 0)) / 2;
      write(c, main, 230, at, k.p.dark);
      if (more) write(c, more, 230, at + main.height, "#5b6478");
    });
    button(c, k, k.p.main, "#ffffff");
    return el;
  }
  function collage(k, title, photos) {
    const [el, c] = sheet("#ffffff");
    mark(c, k, 920, 60, 110, k.p.dark);
    const head = fit(c, k.kicker || k.name, 840, 100, 88, 44, 800);
    write(c, head, 40, 48, k.p.dark);
    write(c, fit(c, title, 840, 90, 42, 24, 600), 40, 152, k.p.main);
    photos.slice(0, 4).forEach((photo, i) => cover(c, photo, 40 + (i % 2) * 510, 260 + Math.floor(i / 2) * 450, 490, 430, 30));
    button(c, k, k.p.main, "#ffffff");
    return el;
  }

  // ── carousel ──
  function first(k, title, photo, total) {
    const [el, c] = sheet(k.p.main);
    if (photo) { cover(c, photo); shade(c, k.p.dark, 500); }
    mark(c, k, photo ? W - PAD - 110 : PAD, PAD, 110, "#ffffff");
    const head = fit(c, title, 940, photo ? 440 : 760, photo ? 104 : 150, 48, 800, 1.08);
    const top = photo ? 1190 - head.height : 330 + (760 - head.height) / 2;
    if (k.kicker) {
      const tag = fit(c, k.kicker, 700, 50, 34, 24, 700);
      c.font = FONT(700, tag.size);
      round(c, 70, top - 90, c.measureText(tag.lines[0]).width + 52, 62, 31, photo ? k.p.main : k.p.dark);
      write(c, tag, 96, top - 59 - tag.height / 2, "#ffffff");
    }
    write(c, head, 70, top, "#ffffff");
    progress(c, k, 0, total);
    return el;
  }
  function point(k, line, photo, i, total) {
    const [el, c] = sheet(k.p.dark);
    if (photo) { cover(c, photo); shade(c, k.p.dark, 560); }
    mark(c, k, W - PAD - 110, PAD, 110, "#ffffff");
    const [name, detail] = parts(line);
    const main = fit(c, name, 940, detail ? 300 : 440, detail ? 112 : 84, 44, 800, 1.08);
    const more = detail ? fit(c, detail, 940, 130, 42, 28, 500, 1.2) : null;
    const top = (photo ? 1225 : 900) - main.height - (more ? more.height + 24 : 0);
    const label = `${i} of ${total - 2}`;
    c.font = FONT(700, 34);
    round(c, 70, top - 80, c.measureText(label).width + 52, 58, 29, k.p.main);
    c.fillStyle = "#ffffff"; c.textBaseline = "middle"; c.fillText(label, 96, top - 50);
    write(c, main, 70, top, "#ffffff");
    if (more) write(c, more, 70, top + main.height + 24, k.p.gold);
    progress(c, k, i, total);
    return el;
  }
  function last(k, title, total) {
    const [el, c] = sheet(k.p.main);
    mark(c, k, 390, 110, 300, "#ffffff");
    const head = fit(c, k.tagline ? k.tagline.replace(/([.?!])\s+/g, "$1\n") : title, 940, 330, 92, 44, 800, 1.15);
    const under = write(c, head, W / 2, 480, "#ffffff", "center");
    if (k.cta) write(c, fit(c, k.cta, 920, 140, 42, 26, 600, 1.4), W / 2, under + 50, "#ffffff", "center");
    button(c, k, "#ffffff", k.p.main, 1060);
    progress(c, k, total - 1, total);
    return el;
  }

  /**
   * The finished slides of one post as JPEG base64 (no "data:" prefix).
   * photos: pictures of this post's own location. logo and phone are the client's.
   */
  async function make(post, { brand = {}, name, photos = [], logo = null, phone = "", layout = 0 }) {
    if (post.format !== "post" && post.format !== "carousel") throw new Error("only image posts and carousels are made here");
    const written = post.slides?.length ? post.slides : post.format === "carousel" ? String(post.caption || "").split(/\n+/) : [];
    const points = written.map((t) => t.trim()).filter((t) => t && t !== post.title && t !== post.cta).slice(0, 8);
    if (post.format === "carousel" && points.length < 2) throw new Error("write the slide text in the caption, one line per slide, at least two lines");
    await fonts(brand.fonts, [post.title, post.cta, post.location, name, brand.tagline, ...points].join(" ") || "Aa");
    const pics = (await Promise.all(photos.map(picture))).filter(Boolean);
    const k = { p: palette(brand.colours), name, phone, cta: post.cta || "", tagline: brand.tagline || "", kicker: post.location || "", logo: await picture(logo) };
    const n = Math.abs(Number(layout) || 0);
    let slides;
    if (post.format === "post") {
      if (points.length >= 2) slides = [infographic(k, post.title, points)];
      else if (pics.length >= 4 && n % 3 === 1) slides = [collage(k, post.title, pics)];
      else if (pics.length && n % 3 !== 2) slides = [photoLed(k, post.title, pics[n % pics.length])];
      else slides = [typography(k, post.title, n % 2 ? k.p.dark : k.p.main, k.kicker)];
    } else {
      const total = points.length + 2;
      slides = [
        first(k, post.title, pics[0], total),
        ...points.map((t, i) => point(k, t, pics.length ? pics[(i + 1) % pics.length] : null, i + 1, total)),
        last(k, post.title, total),
      ];
    }
    return slides.map((el) => el.toDataURL("image/jpeg", 0.92).split(",")[1]);
  }

  window.TCACreative = { make };
})();
