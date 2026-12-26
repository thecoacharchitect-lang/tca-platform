// The Coach Architect · clone recording page. Opened from a private link, no login.
// Consent, three face photos, then a video read from an on-screen script. Plain JS, text only (no HTML from the server).
(() => {
  "use strict";
  const Q = globalThis.TCAQuality;
  const WAIT_BEFORE_OVERRIDE = 12000;
  const $ = (id) => document.getElementById(id);
  const token = location.hash.slice(1);
  const MIN_SECONDS = 30, MAX_SECONDS = 150;
  const S = { info: null, stream: null, shots: {}, stop: [] };
  const PHOTOS = [["front", "Look straight at the camera"], ["left", "Turn your head a little to your left"], ["right", "Turn your head a little to your right"]];

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    return el;
  }
  const button = (label, onclick, cls, disabled) => h("button", { type: "button", class: cls, onclick, disabled }, label);
  const card = (...kids) => h("div", { class: "card" }, ...kids);

  async function api(method, path, body) {
    const r = await fetch(`/record-api/${path}`, { method, headers: { "X-Record-Token": token, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.problems ? j.problems.join(" · ") : j.error || "Something went wrong. Please try again.");
    return j;
  }

  function show(step, ...kids) {
    for (const f of S.stop.splice(0)) f();
    const names = ["Consent", "Photos", "Video", "Send"];
    $("steps").replaceChildren(...names.map((n, i) => h("li", { class: i === step ? "on" : null, text: n })));
    $("view").replaceChildren(...kids);
    scrollTo(0, 0);
  }

  // ── 1. consent ──
  function consent() {
    const name = h("input", { type: "text", maxlength: "120", autocomplete: "name", value: S.info.name });
    const box = h("input", { type: "checkbox" });
    const words = h("span", { text: S.info.consent_text });
    const err = h("p", { class: "error", role: "alert" });
    name.addEventListener("input", () => (words.textContent = S.info.consent_text.replace(S.info.consent_name || S.info.name, name.value.trim() || "(your name)")));
    const next = button("Agree and continue", async () => {
      next.disabled = true;
      try { await api("POST", "consent", { name: name.value.trim(), agree: box.checked }); photos(0); }
      catch (e) { err.textContent = e.message; next.disabled = false; }
    }, "primary", true);
    box.addEventListener("change", () => (next.disabled = !box.checked));
    show(0,
      card(h("h2", { text: `Hello ${S.info.name}` }), h("p", { text: "This takes about 5 minutes. Before you start:" }),
        h("ul", {}, ["A quiet room, fan and TV off.", "Wipe your camera lens.", "Light in front of your face, not behind you.", "Phone steady at eye level, upright.", "Plain background. No cap or dark glasses."].map((t) => h("li", { text: t })))),
      card(h("label", {}, "Your full name", name), h("label", { class: "tick" }, box, words), err, h("div", { class: "actions" }, next)));
  }

  // ── camera ──
  async function camera() {
    if (S.stream && S.stream.getTracks().every((t) => t.readyState === "live")) return S.stream;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't use the camera. Open the link in Chrome or Safari.");
    try {
      S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    } catch {
      throw new Error("Please allow the camera and microphone, then try again. If you opened this inside WhatsApp or Instagram, open it in Chrome or Safari.");
    }
    return S.stream;
  }
  const live = () => {
    const v = h("video", { class: "mirror", autoplay: true, playsinline: true });
    v.muted = true;
    v.srcObject = S.stream;
    return v;
  };
  const stopCamera = () => { S.stream?.getTracks().forEach((t) => t.stop()); S.stream = null; };
  function cameraProblem(step, message, retry) {
    show(step, card(h("p", { class: "error", text: message }), h("div", { class: "actions" }, button("Try again", retry, "primary"))));
  }

  // ── quality: the picture and the sound are checked on this device while the camera is on ──
  const pad = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
  const small = pad(120, 160), mid = pad(360, 360);
  // Looks at what is shown on screen (the upright middle of the camera picture) and the centre at full size.
  function checkPicture(source, w, h) {
    if (!w || !h) return [];
    const cw = Math.min(w, h * 0.75), ch = cw / 0.75;
    const s = small.getContext("2d", { willReadFrequently: true });
    s.drawImage(source, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, 120, 160);
    const side = Math.min(360, w, h);
    const m = mid.getContext("2d", { willReadFrequently: true });
    m.drawImage(source, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 360, 360);
    const found = Q.judgePicture(Q.light(s.getImageData(0, 0, 120, 160).data, 120, 160), Q.sharpness(m.getImageData(0, 0, 360, 360).data, 360, 360));
    if (Math.min(w, h) < 480) found.push({ group: "clarity", level: "warn", key: "lowres", text: "This camera is low quality. A phone camera will look better." });
    return found;
  }
  function checklist(groups) {
    const names = { light: "Light", clarity: "Clarity", sound: "Sound" };
    const list = h("ul", { class: "checks", role: "status" });
    let shown = "";
    return {
      el: list,
      set(found) {
        const key = found.map((f) => f.key).join();
        if (list.childElementCount && key === shown) return;
        shown = key;
        list.replaceChildren(...groups.map((g) => {
          const f = found.find((x) => x.group === g);
          return h("li", { class: f ? f.level : null }, h("b", { text: names[g] }), h("span", { text: f ? f.text : "✓ Good" }));
        }));
      },
    };
  }
  // Holds the capture button while something is badly wrong; after a while offers a way past, so nobody gets stuck.
  function gate(button, override) {
    let since = 0;
    return (found, ready = true) => {
      const bad = found.some((f) => f.level === "bad");
      since = bad ? since || Date.now() : 0;
      button.disabled = !ready || bad;
      override.hidden = !(bad && Date.now() - since > WAIT_BEFORE_OVERRIDE);
    };
  }
  function every(ms, fn) {
    const id = setInterval(fn, ms);
    S.stop.push(() => clearInterval(id));
  }

  // ── upload: straight to the private folder, with a one-time address ──
  async function upload(slot, blob, progress, notes) {
    const type = blob.type.split(";")[0];
    const t = await api("POST", "upload", { slot, type, size: blob.size, notes });
    await new Promise((ok, no) => {
      const x = new XMLHttpRequest();
      x.open("PUT", t.url);
      x.setRequestHeader("Content-Type", t.type);
      x.setRequestHeader("apikey", t.apikey);
      x.upload.onprogress = (e) => e.lengthComputable && progress?.(e.loaded / e.total);
      x.onload = () => (x.status < 300 ? ok() : no(new Error("The upload did not finish. Please try again.")));
      x.onerror = () => no(new Error("No connection. Check your internet and try again."));
      x.send(blob);
    });
  }

  // ── 2. photos ──
  async function photos(i, back) {
    if (i >= PHOTOS.length) return video();
    const [slot, ask] = PHOTOS[i];
    try { await camera(); } catch (e) { return cameraProblem(1, e.message, () => photos(i, back)); }
    const v = live();
    const err = h("p", { class: "error", role: "alert" });
    const checks = checklist(["light", "clarity"]);
    const shoot = () => {
      if (!v.videoWidth) return;
      const c = pad(v.videoWidth, v.videoHeight);
      c.getContext("2d").drawImage(v, 0, 0);
      const found = checkPicture(c, c.width, c.height);
      c.toBlob((blob) => review(blob, found), "image/jpeg", 0.92);
    };
    const take = button("Take photo", shoot, "primary", true);
    const anyway = button("Take it anyway", shoot);
    anyway.hidden = true;
    const hold = gate(take, anyway);
    function review(blob, found) {
      const url = URL.createObjectURL(blob);
      const img = h("img", { src: url, alt: "Your photo", class: "mirror" });
      const result = checklist(["light", "clarity"]);
      result.set(found);
      const use = button("Use this photo", async () => {
        use.disabled = again.disabled = true;
        err.textContent = "";
        try {
          await upload(slot, blob, null, found.map((f) => f.key));
          if (S.shots[slot]) URL.revokeObjectURL(S.shots[slot]);
          S.shots[slot] = url;
          // Retaken from the final preview: go back there, the video is kept.
          if (back) back(); else photos(i + 1);
        }
        catch (e) { err.textContent = e.message; use.disabled = again.disabled = false; }
      }, found.length ? null : "primary");
      const again = button("Retake", () => { URL.revokeObjectURL(url); photos(i, back); }, found.length ? "primary" : null);
      show(1, card(h("h2", { text: ask }), h("div", { class: "stage" }, img), result.el, err, h("div", { class: "actions" }, again, use)));
    }
    show(1, card(h("h2", { text: `Photo ${i + 1} of 3` }), h("p", { text: ask }), h("div", { class: "stage" }, v, h("div", { class: "oval" })), checks.el, err, h("div", { class: "actions" }, take, anyway)));
    checks.set([]);
    every(500, () => {
      const found = checkPicture(v, v.videoWidth, v.videoHeight);
      checks.set(found);
      hold(found, !!v.videoWidth);
    });
  }

  // ── 3. video ──
  function recorderType() {
    return ["video/mp4;codecs=avc1,mp4a", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find((t) => window.MediaRecorder?.isTypeSupported(t));
  }
  // Reads the microphone ten times a second: a level bar, and the readings the sound check uses.
  function listen(meter) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const heard = { levels: [], clipped: 0, reset() { heard.levels = []; heard.clipped = 0; } };
    if (!Ctx) return heard;
    const ac = new Ctx(), an = ac.createAnalyser(), data = new Float32Array((an.fftSize = 2048));
    ac.createMediaStreamSource(S.stream).connect(an);
    ac.resume().catch(() => {});
    S.stop.push(() => ac.close());
    every(100, () => {
      if (ac.state !== "running") return;
      an.getFloatTimeDomainData(data);
      let sum = 0, over = 0;
      for (const x of data) { sum += x * x; if (Math.abs(x) > 0.98) over++; }
      const rms = Math.sqrt(sum / data.length);
      meter.value = Math.min(1, rms * 6);
      heard.levels.push(Q.db(rms));
      if (heard.levels.length > 60) heard.levels.shift();
      heard.clipped = heard.clipped * 0.95 + (over / data.length) * 0.05 * 20;
    });
    return heard;
  }
  async function video() {
    try { await camera(); } catch (e) { return cameraProblem(2, e.message, video); }
    const type = recorderType();
    if (!type) return cameraProblem(2, "This browser can't record video. Open the link in Chrome or Safari.", video);
    const text = h("p", { text: S.info.script });
    const prompt = h("div", { class: "prompt" }, text);
    const big = h("div", { class: "big" });
    const clock = h("div", { class: "clock", text: "0:00" });
    const meter = h("meter", { min: "0", max: "1", value: "0", "aria-label": "Microphone level" });
    const speed = h("input", { type: "range", min: "8", max: "45", value: "20", "aria-label": "Scroll speed" });
    const go = button("Start recording", start, "primary", true);
    const anyway = button("Start anyway", () => { anyway.hidden = true; start(); });
    anyway.hidden = true;
    const hold = gate(go, anyway);
    const actions = h("div", { class: "actions" }, go, anyway);
    const checks = checklist(["light", "clarity", "sound"]);
    const tip = h("div", { class: "tip", role: "status" });
    const seen = new Map(); // suggestion → number of checks it showed up in, while recording
    let checked = 0, counting = false, heard = null;
    let recorder = null, timers = [];
    S.stop.push(() => { timers.forEach(clearInterval); if (recorder && recorder.state !== "inactive") { recorder.onstop = null; recorder.stop(); } });

    function start() {
      counting = true;
      go.disabled = true;
      anyway.hidden = true;
      let n = 3;
      big.textContent = n;
      const count = setInterval(() => { n -= 1; big.textContent = n || ""; if (!n) { clearInterval(count); record(); } }, 1000);
      timers.push(count);
    }
    function record() {
      const chunks = [];
      recorder = new MediaRecorder(S.stream, { mimeType: type, videoBitsPerSecond: 2000000, audioBitsPerSecond: 128000 });
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      seen.clear(); checked = 0; heard.reset();
      // Anything seen in a quarter of the take or more is worth telling the person about.
      recorder.onstop = () => review({ blob: new Blob(chunks, { type: type.split(";")[0] }), seconds, found: [...seen.values()].filter((x) => x.n >= Math.max(2, checked * 0.25)).map((x) => x.found) });
      recorder.start(1000);
      let seconds = 0, last = performance.now(), at = 0;
      const stop = button(`Stop (after ${MIN_SECONDS} seconds)`, () => recorder.stop(), "stop", true);
      actions.replaceChildren(stop);
      timers.push(setInterval(() => {
        seconds += 1;
        clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
        if (seconds >= MIN_SECONDS) { stop.disabled = false; stop.textContent = "Stop"; }
        if (seconds >= MAX_SECONDS) recorder.stop();
      }, 1000));
      timers.push(setInterval(() => {
        const now = performance.now();
        at += (Number(speed.value) * (now - last)) / 1000;
        last = now;
        prompt.scrollTop = at;
      }, 40));
    }
    const view = live();
    show(2,
      card(h("h2", { text: "Read the script aloud" }), h("p", { class: "muted", text: "Look at the camera, smile, speak as you normally would." }),
        h("div", { class: "stage" }, view, prompt, big, tip, clock), checks.el, h("p", { class: "muted", text: "Microphone" }), meter,
        h("label", { class: "muted" }, "Scroll speed", speed), actions));
    heard = listen(meter);
    checks.set([]);
    every(700, () => {
      const recording = recorder?.state === "recording";
      const found = [...checkPicture(view, view.videoWidth, view.videoHeight), ...Q.judgeSound(heard.levels, heard.clipped, recording)];
      checks.set(found);
      if (!counting) return hold(found, !!view.videoWidth);
      tip.textContent = recording && found.length ? found[0].text : "";
      if (!recording) return;
      checked++;
      for (const f of found) seen.set(f.key, { found: f, n: (seen.get(f.key)?.n ?? 0) + 1 });
    });
  }

  // ── 4. the final preview: watch the take, check the photos, redo anything, then send ──
  function review(take) {
    const { blob, seconds, found } = take;
    const result = checklist(["light", "clarity", "sound"]);
    result.set(found);
    const url = URL.createObjectURL(blob);
    const bar = h("progress", { max: "1", value: "0", hidden: true });
    const err = h("p", { class: "error", role: "alert" });
    const photoRow = h("div", { class: "shots" }, PHOTOS.map(([slot], i) => h("figure", {},
      h("img", { src: S.shots[slot], alt: `Photo ${i + 1}`, class: "mirror" }),
      button("Retake", () => { URL.revokeObjectURL(url); photos(i, () => review(take)); }))));
    const again = button("Record again", () => { URL.revokeObjectURL(url); video(); }, found.length ? "primary" : null);
    const send = button("Send my recording", async () => {
      const redo = photoRow.querySelectorAll("button");
      send.disabled = again.disabled = true;
      redo.forEach((b) => (b.disabled = true));
      bar.hidden = false;
      err.textContent = "";
      try {
        await upload("video", blob, (p) => (bar.value = p), found.map((f) => f.key));
        await api("POST", "submit", {});
        stopCamera();
        thanks();
      } catch (e) { err.textContent = e.message; send.disabled = again.disabled = false; redo.forEach((b) => (b.disabled = false)); }
    }, found.length ? null : "primary");
    show(3, card(h("h2", { text: "Check before you send" }), h("p", { class: "muted", text: `${seconds} seconds. Is your face clear and your voice easy to hear?` }),
      h("div", { class: "stage" }, h("video", { src: url, controls: true, playsinline: true })), result.el, h("p", { class: "muted", text: "Your photos" }), photoRow, bar, err, h("div", { class: "actions" }, again, send)));
  }

  function thanks() {
    show(3, card(h("h2", { text: "Thank you, it is received" }), h("p", { text: "You can close this page now." })));
  }

  async function start() {
    try {
      if (!token) throw new Error("This link is not complete. Please open the full link you were sent.");
      S.info = await api("GET", "session");
    } catch (e) { return show(0, card(h("p", { class: "error", text: e.message }))); }
    $("business").textContent = S.info.business;
    if (S.info.submitted) return thanks();
    consent();
  }
  addEventListener("hashchange", () => location.reload());
  start();
})();
