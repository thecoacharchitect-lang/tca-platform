// Quality checks for the clone recording page: light, clarity and sound. Pure sums, nothing leaves the device.
// Thresholds are on a 0-255 brightness scale; sound levels are decibels below the microphone's maximum.
(() => {
  "use strict";
  const LIMITS = { veryDark: 60, dim: 90, veryBright: 215, glare: 0.18, backlight: 40, blurry: 12, soft: 28, noisy: -45, quiet: -34, loud: 0.02 };

  const luma = (rgba, i) => 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];

  // The whole picture, small: how the face is lit compared with what is around it.
  function light(rgba, w, h) {
    let out = 0, outN = 0, hot = 0;
    const face = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = luma(rgba, (y * w + x) * 4);
      const dx = (x / w - 0.5) / 0.32, dy = (y / h - 0.48) / 0.34;
      const d = dx * dx + dy * dy;
      // The middle of the oval is the face; hair and collar sit nearer the edge.
      if (d <= 0.3) { face.push(v); if (v > 245) hot++; }
      else if (d > 1 && y < h * 0.7) { out += v; outN++; }
    }
    // The brighter part of the middle is skin, whatever hair or beard is beside it.
    return { face: rank(face, 0.7), around: out / outN, glare: hot / face.length };
  }

  // The middle of the picture at full size: how crisp the edges are (variance of the Laplacian).
  function sharpness(rgba, w, h) {
    const g = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) g[i] = luma(rgba, i * 4);
    let sum = 0, sq = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      sum += l; sq += l * l; n++;
    }
    return sq / n - (sum / n) ** 2;
  }

  // "bad" stops the capture (with a way past it), "warn" only suggests.
  function judgePicture(l, sharp) {
    const out = [];
    const add = (group, level, key, text) => out.push({ group, level, key, text });
    if (l.face < LIMITS.veryDark) add("light", "bad", "dark", "Too dark. Face a window or switch on a light in front of you.");
    else if (l.face > LIMITS.veryBright) add("light", "bad", "bright", "Too bright. Move away from the direct light.");
    else if (l.around - l.face > LIMITS.backlight) add("light", "warn", "backlit", "The light is behind you. Turn so the window or lamp faces you.");
    else if (l.face < LIMITS.dim) add("light", "warn", "dim", "A bit dim. Add more light in front of your face.");
    else if (l.glare > LIMITS.glare) add("light", "warn", "glare", "Your face is shining. Soften the light or move back a little.");
    // In the dark the camera cannot be judged for clarity.
    if (l.face >= LIMITS.veryDark) {
      if (sharp < LIMITS.blurry) add("clarity", "bad", "blurry", "The picture is blurred. Wipe the camera lens and hold the phone steady.");
      else if (sharp < LIMITS.soft) add("clarity", "warn", "soft", "A little soft. Wipe the lens and keep still.");
    }
    return out;
  }

  const db = (rms) => 20 * Math.log10(Math.max(rms, 1e-5));
  const rank = (values, p) => { const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

  // levels: recent loudness readings in dB. Before recording only the room is judged; while recording, the voice.
  function judgeSound(levels, clipped, recording) {
    const out = [];
    const add = (key, text) => out.push({ group: "sound", level: "warn", key, text });
    if (levels.length < 20) return out;
    if (!recording) {
      if (rank(levels, 0.1) > LIMITS.noisy) add("noisy", "The room is noisy. Switch off the fan or TV and close the door.");
    } else if (clipped > LIMITS.loud) add("loud", "Your voice is too loud for the mic. Move back a little.");
    else if (rank(levels, 0.9) < LIMITS.quiet) add("quiet", "Speak a little louder, or bring the phone closer.");
    return out;
  }

  globalThis.TCAQuality = { LIMITS, light, sharpness, judgePicture, judgeSound, db };
})();
