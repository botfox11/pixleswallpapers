// Pixel wallpaper core: shared pixel helpers, scene registry, views and the frame loop.
//
// Each scene is drawn on a full-resolution canvas through a whole-number scale
// transform, so every art pixel is a crisp block, but moving things can be
// placed on any physical pixel (PXW.util.snap). That keeps slow drifts smooth
// instead of jumping one whole art pixel at a time.
window.PXW = (() => {
  'use strict';
  const BASE_H = 225;   // art pixels on the screen's height

  // ---------------- helpers ----------------
  function rng(seed) {
    return () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash(a, b) {
    let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const bayer = (x, y) => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
  function layer(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, w); c.height = Math.max(1, h);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    return [c, g];
  }
  const rgbCache = {};
  const rgb = (hex) => rgbCache[hex] || (rgbCache[hex] =
    [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]);
  function put(img, x, y, hex, a = 255) {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
    const i = (y * img.width + x) * 4, c = rgb(hex), d = img.data;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = Math.max(d[i + 3], a);
  }
  // Value noise; periodic along x when period > 0 (period must be a multiple of every cell size used).
  function makeNoise(seed, period) {
    return (x, y, cell) => {
      const gx = x / cell, gy = y / cell;
      const x0 = Math.floor(gx), y0 = Math.floor(gy);
      const fx = gx - x0, fy = gy - y0;
      const pc = period ? Math.round(period / cell) : 0;
      const w = (i) => (pc ? ((i % pc) + pc) % pc : i);
      const h = (i, j) => hash(w(i) + seed * 131, j + seed * 71);
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const a = h(x0, y0), b = h(x0 + 1, y0), c = h(x0, y0 + 1), d = h(x0 + 1, y0 + 1);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };
  }
  function fbm(noise, x, y, cell) {
    let v = 0, amp = 0.5, tot = 0;
    for (let o = 0; o < 4; o++) { v += amp * noise(x, y, cell); tot += amp; amp *= 0.5; cell /= 2; }
    return v / tot;
  }
  function mpd(R, n, rough) {          // midpoint-displacement ridge, normalised 0..1
    let size = 1; while (size < n) size *= 2;
    const a = new Float32Array(size + 1);
    a[0] = R(); a[size] = R();
    let step = size, amp = 1;
    while (step > 1) {
      const half = step / 2;
      for (let i = half; i < size; i += step) a[i] = (a[i - half] + a[i + half]) / 2 + (R() - 0.5) * amp;
      step = half; amp *= rough;
    }
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < n; i++) { mn = Math.min(mn, a[i]); mx = Math.max(mx, a[i]); }
    return Array.from(a.slice(0, n), (v) => (v - mn) / (mx - mn || 1));
  }
  function disc(g, cx, cy, r) {
    const rr = r * r + r * 0.6;
    for (let y = -Math.ceil(r); y <= Math.ceil(r); y++)
      for (let x = -Math.ceil(r); x <= Math.ceil(r); x++)
        if (x * x + y * y <= rr) g.fillRect(cx + x, cy + y, 1, 1);
  }
  // Round an art-space coordinate to the nearest physical pixel.
  const snap = (v, scale) => Math.round(v * scale) / scale;

  const util = { rng, hash, bayer, layer, rgb, put, makeNoise, fbm, mpd, disc, snap };

  // ---------------- debug: frozen time (localhost / file only) ----------------
  let frozenT = null;
  {
    const host = location.hostname;
    const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || location.protocol === 'file:';
    const v = new URLSearchParams(location.search).get('pxw-t');
    if (local && v !== null && !isNaN(parseFloat(v))) frozenT = parseFloat(v);
  }

  // ---------------- music ----------------
  // The program listens to whatever the PC is playing and sends bass / mid /
  // high levels (0..1, auto-gained) plus a beat counter. Scenes read PXW.audio:
  //   bass, mid, high  smoothed levels, already multiplied by the effect strength
  //   beat             1 right on a beat, fading to 0 in ~0.4 s
  //   since            seconds since the last beat
  //   k                effect strength (0 = off)
  // ?pxw-beat=BPM (localhost only) fakes music for previews.
  const audio = { bass: 0, mid: 0, high: 0, beat: 0, since: 99, k: 1 };
  const aEnv = [0, 0, 0];
  let aIn = [0, 0, 0], aBeats = -1, aPending = false, aFeedAt = -9, beatAt = -99, aLast = 0, simBpm = 0;
  {
    const host = location.hostname;
    const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || location.protocol === 'file:';
    const v = new URLSearchParams(location.search).get('pxw-beat');
    if (local && v !== null && parseFloat(v) > 0) simBpm = parseFloat(v);
  }
  function feedAudio(b, m, h, beats) {
    aIn = [b, m, h];
    aFeedAt = performance.now();
    if (aBeats >= 0 && beats !== aBeats) aPending = true;
    aBeats = beats;
  }
  function setStrength(k) { audio.k = Math.max(0, +k || 0); }
  function updateAudio(t) {
    const k = audio.k;
    if (simBpm) {                     // deterministic fake music (also works with frozen time)
      const pos = t * simBpm / 60, p = pos - Math.floor(pos);
      beatAt = t - p * 60 / simBpm;
      aEnv[0] = Math.exp(-p * 4.5) * 0.95;
      aEnv[1] = 0.45 + 0.25 * Math.sin(t * 2.3);
      aEnv[2] = Math.exp(-((p * 2) % 1) * 7) * 0.8;
    } else {
      const dt = Math.min(0.1, Math.max(0, t - aLast));
      const live = performance.now() - aFeedAt < 400;
      const att = 1 - Math.exp(-dt / 0.03), rel = 1 - Math.exp(-dt / 0.22);
      for (let i = 0; i < 3; i++) {
        const target = live ? aIn[i] : 0;
        aEnv[i] += (target - aEnv[i]) * (target > aEnv[i] ? att : rel);
      }
      if (aPending) { aPending = false; beatAt = t; }
    }
    aLast = t;
    audio.since = Math.max(0, t - beatAt);
    audio.bass = aEnv[0] * k; audio.mid = aEnv[1] * k; audio.high = aEnv[2] * k;
    audio.beat = Math.exp(-audio.since * 6) * Math.min(1, k);
  }

  // ---------------- scenes + views ----------------
  const scenes = {};
  const register = (name, factory) => { scenes[name] = factory; };

  class View {
    constructor(canvas, name) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.paused = false;
      this.box = null;
      this.setScene(name);
    }
    setScene(name) {
      if (!scenes[name]) name = 'lake';
      if (name === this.name) return;
      this.name = name;
      this.inst = scenes[name](this.cv, this.ctx, name);
      if (this.box) this.layout(...this.box);
    }
    layout(cssW, cssH, dpr) {
      this.box = [cssW, cssH, dpr];
      const cv = this.cv, ctx = this.ctx;
      const physW = Math.max(1, Math.round(cssW * dpr)), physH = Math.max(1, Math.round(cssH * dpr));
      let scale, W, H;
      const base = this.inst.baseH || BASE_H;      // a scene may ask for finer pixels
      if (physH >= base) {
        scale = Math.max(1, Math.round(physH / base));
        H = Math.ceil(physH / scale); W = Math.ceil(physW / scale);
        cv.width = W * scale; cv.height = H * scale;
        cv.style.width = (W * scale / dpr) + 'px'; cv.style.height = (H * scale / dpr) + 'px';
        cv.style.imageRendering = 'pixelated';
      } else {                       // small previews: draw at full art size, let CSS shrink it
        scale = 1; H = base; W = Math.max(1, Math.round(physW * base / physH));
        cv.width = W; cv.height = H;
        cv.style.width = cssW + 'px'; cv.style.height = cssH + 'px';
        cv.style.imageRendering = 'auto';
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.imageSmoothingEnabled = false;
      this.inst.resize(W, H, scale);
      const t0 = frozenT !== null ? frozenT : clock();
      if (frozenT !== null) updateAudio(t0);
      this.render(t0);
    }
    render(t) {
      if (!this.box) return;
      this.ctx.globalAlpha = 1;
      this.inst.render(t);
    }
  }

  // ---------------- frame loop ----------------
  // Draws on every Nth screen refresh so frames are evenly spaced on any
  // refresh rate (60, 75, 144, 165 Hz...). N is picked from the measured
  // refresh interval and the target fps.
  const views = new Set();
  const start = performance.now();
  const clock = () => (performance.now() - start) / 1000;
  let targetFps = 60, div = 1, count = 0, prev = 0;
  const deltas = [];
  function frame(now) {
    requestAnimationFrame(frame);
    if (prev) {
      const d = now - prev;
      if (d > 2 && d < 100) deltas.push(d);
      if (deltas.length >= 60) {
        deltas.sort((a, b) => a - b);
        const vsync = deltas[30];
        div = Math.max(1, Math.round((1000 / targetFps) / vsync));
        deltas.length = 0;
      }
    }
    prev = now;
    if (++count % div) return;
    const t = (now - start) / 1000;
    updateAudio(t);
    for (const v of views) if (!v.paused) v.render(t);
  }
  if (frozenT === null) requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => { prev = 0; });

  function addView(canvas, name) { const v = new View(canvas, name); views.add(v); return v; }
  function removeView(v) { views.delete(v); }
  function setFps(f) { targetFps = Math.max(10, Math.min(240, f || 60)); deltas.length = 0; }
  function renderAll(t) { updateAudio(t); for (const v of views) v.render(t); }

  return { BASE_H, util, register, scenes, addView, removeView, setFps, renderAll, frozenT,
           audio, feedAudio, setStrength };
})();
window.__pxwRender = (t) => PXW.renderAll(t);
