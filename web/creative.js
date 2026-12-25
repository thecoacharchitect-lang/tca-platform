// The Coach Architect · draws image posts and carousels from a calendar post, in the browser,
// with the client's brand. No outside service and no client is built in.
(() => {
  "use strict";
  const W = 1080, H = 1350, PAD = 90;
  const FONT = (weight, size) => `${weight} ${size}px Inter, "Noto Sans Devanagari", "Nirmala UI", system-ui, sans-serif`;

  /** Brand colours are read from whatever hex codes are in the setup text. */
  function palette(text) {
    const hex = String(text || "").match(/#[0-9a-fA-F]{6}\b/g) || [];
    return { dark: hex[0] || "#1f1b4d", accent: hex[1] || "#f2a93b", light: hex[2] || "#fbf8f2" };
  }
  const readable = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#111111" : "#ffffff"; };

  function wrap(c, text, width) {
    const lines = [];
    for (const part of text.split("\n")) {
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
  function fit(c, text, width, height, max, min, weight) {
    for (let size = max; size >= min; size -= 4) {
      c.font = FONT(weight, size);
      const lines = wrap(c, text, width);
      if (lines.length * size * 1.22 <= height && lines.every((l) => c.measureText(l).width <= width)) return { lines, size };
    }
    throw new Error("the text is too long to read on one image");
  }
  function write(c, box, x, y, colour, weight) {
    c.fillStyle = colour; c.font = FONT(weight, box.size); c.textBaseline = "top";
    box.lines.forEach((l, i) => c.fillText(l, x, y + i * box.size * 1.22));
    return y + box.lines.length * box.size * 1.22;
  }
  function cover(c, photo) {
    const scale = Math.max(W / photo.width, H / photo.height), w = photo.width * scale, h = photo.height * scale;
    c.drawImage(photo, (W - w) / 2, (H - h) / 2, w, h);
  }

  const mix = (a, b, t) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("")}`;
  function disc(c, x, y, r, colour, alpha) { c.globalAlpha = alpha; c.fillStyle = colour; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); c.globalAlpha = 1; }
  function ring(c, x, y, r, colour, alpha, width) { c.globalAlpha = alpha; c.strokeStyle = colour; c.lineWidth = width; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke(); c.globalAlpha = 1; }
  function pill(c, x, y, w, h, colour) { c.fillStyle = colour; c.beginPath(); c.roundRect(x, y, w, h, h / 2); c.fill(); }

  /** layout 0: dark field · 1: light field · 2: accent field. A photo goes behind a shade. */
  function slide({ brand, name, kicker, title, foot, page, layout, photo, number }) {
    const el = document.createElement("canvas");
    el.width = W; el.height = H;
    const c = el.getContext("2d");
    const p = palette(brand.colours);
    const look = photo ? 0 : layout % 3;
    const ground = [p.dark, p.light, p.accent][look];
    const ink = photo ? "#ffffff" : readable(ground);
    const mark = look === 2 ? p.dark : p.accent; // the second colour on this ground

    const back = c.createLinearGradient(0, 0, W, H);
    back.addColorStop(0, ground); back.addColorStop(1, mix(ground, look === 0 ? "#000000" : p.accent, look === 1 ? 0.14 : 0.28));
    c.fillStyle = back; c.fillRect(0, 0, W, H);
    if (photo) {
      cover(c, photo);
      const shade = c.createLinearGradient(0, 0, 0, H);
      shade.addColorStop(0, "rgba(0,0,0,.45)"); shade.addColorStop(0.45, "rgba(0,0,0,.35)"); shade.addColorStop(1, "rgba(0,0,0,.82)");
      c.fillStyle = shade; c.fillRect(0, 0, W, H);
    } else {
      disc(c, W - 20, 60, 270, mark, look === 1 ? 0.22 : 0.9);
      ring(c, W - 20, 60, 345, mark, 0.35, 5);
      ring(c, W - 20, 60, 420, mark, 0.16, 4);
      disc(c, -80, H - 40, 260, mark, 0.14);
      c.fillStyle = ink; c.globalAlpha = 0.16;
      for (let x = 0; x < 6; x++) for (let y = 0; y < 4; y++) c.fillRect(W - PAD - 150 + x * 28, H - 420 + y * 28, 6, 6);
      c.globalAlpha = 1;
    }

    if (kicker) {
      c.font = FONT(800, 34);
      const label = kicker.toUpperCase().slice(0, 30), width = c.measureText(label).width + 72;
      const chip = look === 2 ? p.dark : p.accent;
      pill(c, PAD, PAD, width, 74, chip);
      c.fillStyle = readable(chip); c.textBaseline = "middle"; c.fillText(label, PAD + 36, PAD + 39);
    }
    if (number) {
      c.font = FONT(900, 190); c.fillStyle = mark === p.accent && look === 1 ? p.dark : mark; c.textBaseline = "alphabetic";
      c.fillText(number, PAD, 430);
    }
    const box = fit(c, title, W - PAD * 2, number ? 470 : 600, number ? 84 : 118, 44, 900);
    const height = box.lines.length * box.size * 1.22;
    const top = number ? 500 : photo ? H - 360 - height : Math.max(330, 330 + (600 - height) / 2);
    write(c, box, PAD, top, ink, 900);
    c.fillStyle = photo ? p.accent : mark; c.fillRect(PAD, top + height + 24, 170, 14);

    if (foot) {
      const line = fit(c, foot, W - PAD * 2 - 80, 90, 40, 26, 800);
      c.font = FONT(800, line.size);
      const button = look === 2 ? p.dark : p.accent, lineHeight = line.size * 1.22, tall = line.lines.length * lineHeight + 44;
      pill(c, PAD, H - 195 - tall, Math.max(...line.lines.map((l) => c.measureText(l).width)) + 80, tall, button);
      write(c, line, PAD + 40, H - 195 - tall + 24, readable(button), 800);
    }
    c.fillStyle = ink; c.globalAlpha = 0.3; c.fillRect(PAD, H - 160, W - PAD * 2, 3); c.globalAlpha = 1;
    write(c, fit(c, name, 620, 50, 36, 22, 700), PAD, H - 130, ink, 700);
    if (brand.tagline) write(c, fit(c, brand.tagline, 760, 40, 26, 18, 500), PAD, H - 80, ink, 500);
    if (page) { c.font = FONT(700, 30); c.fillStyle = ink; c.textAlign = "right"; c.textBaseline = "top"; c.fillText(page, W - PAD, H - 120); c.textAlign = "left"; }
    return el;
  }

  /** The finished slides of one post as JPEG base64 (no "data:" prefix). */
  async function make(post, { brand = {}, name, photo = null, layout = 0 }) {
    if (post.format !== "post" && post.format !== "carousel") throw new Error("only image posts and carousels are made here");
    if (document.fonts?.ready) await document.fonts.ready;
    const base = { brand, name, layout, kicker: post.location || post.content_type };
    let slides;
    if (post.format === "post") slides = [slide({ ...base, photo, title: post.title, foot: post.cta })];
    else {
      const written = post.slides?.length ? post.slides : String(post.caption || "").split(/\n+/);
      const points = written.map((t) => t.trim()).filter((t) => t && t !== post.title && t !== post.cta).slice(0, 8);
      if (points.length < 2) throw new Error("write the slide text in the caption, one line per slide, at least two lines");
      const total = points.length + 2;
      slides = [
        slide({ ...base, photo, title: post.title, foot: "Swipe", page: `1/${total}` }),
        ...points.map((t, i) => slide({ ...base, layout: 1, title: t, number: String(i + 1).padStart(2, "0"), page: `${i + 2}/${total}` })),
        slide({ ...base, layout: 2, title: post.cta || post.title, page: `${total}/${total}` }),
      ];
    }
    return slides.map((el) => el.toDataURL("image/jpeg", 0.9).split(",")[1]);
  }

  window.TCACreative = { make };
})();
