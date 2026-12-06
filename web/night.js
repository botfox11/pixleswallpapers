// Pixel-art night scenes: "lake" and "snow" (registered with PXW, see pxw-core.js).
(() => {
  'use strict';
  const { rng, hash, bayer, layer, put, makeNoise, fbm, mpd, disc, snap } = PXW.util;

  function pine(g, x, baseY, h, dark, lit, snow) {
    const trunkH = Math.max(1, Math.round(h * 0.12));
    const crownH = h - trunkH;
    const small = h < 12;
    const tiers = small ? 1 : Math.max(2, Math.round(h / 6));
    const maxHalf = Math.max(1, Math.round(h * (small ? 0.3 : 0.22)));
    g.fillStyle = dark;
    g.fillRect(x, baseY - trunkH, 1, trunkH + 1);
    for (let r = 0; r < crownH; r++) {
      const tierPos = small ? (r + 1) / crownH : ((r / crownH) * tiers) % 1;
      let half;
      if (small) half = Math.round(tierPos * maxHalf);
      else {
        const tierIdx = Math.min(tiers - 1, Math.floor((r / crownH) * tiers));
        half = Math.round(maxHalf * (0.3 + 0.7 * (tierIdx + 1) / tiers) * (0.3 + 0.7 * tierPos));
      }
      const y = baseY - h + r;
      g.fillStyle = dark; g.fillRect(x - half, y, half * 2 + 1, 1);
      if (snow) {
        if (r === 0) { g.fillStyle = snow[0]; g.fillRect(x, y, 1, 1); }
        else if (small ? r % 2 === 0 : tierPos < 0.55) {
          g.fillStyle = snow[0]; g.fillRect(x + half, y, 1, 1);
          if (half > 0) { g.fillStyle = snow[1]; g.fillRect(x - half, y, 1, 1); }
          if (half > 2 && tierPos < 0.35) { g.fillStyle = snow[0]; g.fillRect(x + half - 1, y, 1, 1); }
          if (half > 3 && tierPos < 0.2 && hash(x * 7 + r, y) < 0.6) { g.fillStyle = snow[1]; g.fillRect(x - half + 1, y, 2, 1); }
        }
      } else if (lit && (!small || r % 2 === 0)) { g.fillStyle = lit; g.fillRect(x + half, y, 1, 1); }
    }
  }

  // ---------------- palettes ----------------
  const SKY = ['#04050f', '#060a1c', '#090e27', '#0d1433', '#121a40', '#18204d', '#202459',
               '#2b2863', '#382c6b', '#493172', '#5c3777', '#713f7b'];
  const MW_BLUE = ['#1f2658', '#2b3370', '#3c4387', '#5458a0'];
  const MW_PINK = ['#2c2358', '#3f2c6c', '#563682', '#704497'];
  const MW_TEAL = ['#1b3058', '#204468', '#2a5a7c', '#3c7290'];
  const STAR_COLORS = ['#ffffff', '#d4e3ff', '#fff1c4', '#ffd9ea', '#c9f2ff'];
  const MOON = ['#fffbea', '#f2e9c8', '#ddd2ad', '#c3b893', '#a99e7c'];
  const AUR = [[190, 255, 220], [96, 240, 168], [58, 196, 204], [140, 96, 220]];

  function createNight(cv, ctx, sceneName) {
  const SNOW = sceneName === 'snow';
  const T = SNOW ? {
    sky: ['#03060f', '#050b1c', '#081127', '#0b1733', '#101e40', '#16274d', '#1d305a',
          '#263a66', '#314671', '#3e527b', '#4c5f85', '#5c6c8d'],
    cloud: ['#252e5a', '#343f74', '#47538c', '#6672aa', '#9aa6d6'],
    haze: ['#33406f', '#3f4c7c'], mist: ['#8592c6', '#b0bce6'],
    snowTree: ['#d8e2ff', '#8592c8'], auroraA: 175,
  } : {
    sky: SKY,
    cloud: ['#262a5c', '#343872', '#474b8a', '#6366a6', '#8e8fc8'],
    haze: ['#342f68', '#40386f'], mist: ['#6a62a6', '#8a80c0'],
    snowTree: null, auroraA: 150,
  };

  let W, H, HZ, SW, S, scale = 1;
  let aur, aurCtx, aurImg, grabC, grabG;
  const A = PXW.audio;          // music levels (see pxw-core.js)
  let lastT = 0, gust = 0;       // snow: bass pushes the flakes sideways

  // ---------------- scene build (static parts) ----------------
  function build() {
    const R = rng(1206);
    const sc = {};
    const noise = makeNoise(7, SW);
    const noise2 = makeNoise(19, SW);
    const nFree = makeNoise(3, 0);

    // Sky gradient (dithered bands)
    {
      const [c, g] = layer(W, HZ);
      const img = g.createImageData(W, HZ);
      for (let y = 0; y < HZ; y++) {
        const f = Math.pow(y / (HZ - 1), 1.35) * (T.sky.length - 1);
        const i = Math.floor(f), fr = f - i;
        for (let x = 0; x < W; x++) put(img, x, y, T.sky[Math.min(T.sky.length - 1, fr > bayer(x, y) ? i + 1 : i)]);
      }
      g.putImageData(img, 0, 0);
      sc.sky = c;
    }

    // Star field: Milky Way + dense faint stars, seamless over SW so it can drift
    {
      const [c, g] = layer(SW, HZ);
      const img = g.createImageData(SW, HZ);
      const bandY = (x) => HZ * 0.36 + HZ * 0.2 * Math.sin((x / SW) * Math.PI * 2 + 0.9);
      const bandW = HZ * 0.11;
      for (let x = 0; x < SW; x++) {
        const yc = bandY(x);
        const bw = bandW * (0.75 + 0.5 * noise(x, 0, 64));
        const y0 = Math.max(0, Math.floor(yc - bw * 2.4)), y1 = Math.min(HZ - 1, Math.ceil(yc + bw * 2.4));
        for (let y = y0; y <= y1; y++) {
          const dy = (y - yc) / bw;
          const gs = Math.exp(-dy * dy);
          const n = fbm(noise, x, y, 32);
          const lane = (y - yc - bw * 0.25 * Math.sin(x * 0.03)) / (bw * 0.28);
          const dust = Math.exp(-lane * lane) * Math.max(0, fbm(noise2, x, y, 16) - 0.35) * 1.6;
          const v = gs * (0.25 + 0.95 * n) - dust * 0.55 + bayer(x, y) * 0.22;
          const lvl = v > 0.92 ? 4 : v > 0.74 ? 3 : v > 0.55 ? 2 : v > 0.38 ? 1 : 0;
          if (!lvl) continue;
          const hue = noise2(x, y + 500, 32);
          const pal = hue > 0.6 ? MW_PINK : hue < 0.38 ? MW_TEAL : MW_BLUE;
          put(img, x, y, pal[lvl - 1], 110 + lvl * 32);
        }
      }
      const nf = Math.round(SW * HZ / 24);
      for (let i = 0; i < nf; i++) {
        const x = Math.floor(R() * SW), y = Math.floor(R() * HZ);
        const dy = (y - bandY(x)) / bandW;
        const gs = Math.exp(-dy * dy);
        if (R() > 0.1 + gs * 0.9) continue;
        const a = Math.floor((50 + R() * 120) * (0.45 + gs * 0.55) * (1 - 0.6 * y / HZ));
        put(img, x, y, R() < 0.8 ? '#cfd8ff' : '#ffe6c9', a);
      }
      g.putImageData(img, 0, 0);
      sc.field = c;
    }

    // Twinkling stars (same drift as the field)
    sc.stars = [];
    {
      const n = Math.round(SW * HZ / 170);
      for (let i = 0; i < n; i++) {
        const roll = R();
        const kind = roll < 0.6 ? 0 : roll < 0.86 ? 1 : roll < 0.965 ? 2 : 3;
        sc.stars.push({
          x: Math.floor(R() * SW), y: Math.floor(Math.pow(R(), 1.15) * (HZ - 8)), kind,
          base: kind === 0 ? 0.35 + R() * 0.35 : 0.65 + R() * 0.35,
          speed: 0.5 + R() * 2.2, phase: R() * 6.28,
          color: kind === 0 ? '#ffffff' : STAR_COLORS[Math.floor(R() * STAR_COLORS.length)],
        });
      }
    }

    // Moon
    {
      const mr = Math.max(10, Math.round(H * 0.068));
      sc.moon = { x: Math.round(W * 0.74), y: Math.round(HZ * 0.3), r: mr };
      const ms = mr * 2 + 1;
      const [c, g] = layer(ms, ms);
      const img = g.createImageData(ms, ms);
      const craters = [];
      for (let k = 0; k < 7; k++) {
        const a = R() * 6.28, rr = R() * mr * 0.7;
        craters.push([Math.cos(a) * rr, Math.sin(a) * rr, 1.2 + R() * mr * 0.16]);
      }
      for (let y = -mr; y <= mr; y++) for (let x = -mr; x <= mr; x++) {
        const d2 = x * x + y * y;
        if (d2 > mr * mr + mr * 0.5) continue;
        const nx = x / mr, ny = y / mr;
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const L = nx * 0.3 - ny * 0.3 + nz * 0.85 + (bayer(x + mr, y + mr) - 0.5) * 0.12;
        let i = L > 0.84 ? 0 : L > 0.62 ? 1 : L > 0.36 ? 2 : 3;
        if (fbm(nFree, x + mr + 200, y + mr + 200, 8) > 0.56) i++;
        for (const [cx, cy, cr] of craters) {
          const dx = x - cx, dy = y - cy, d = Math.sqrt(dx * dx + dy * dy);
          if (d <= cr) i += dx - dy > 0 ? 1 : 0;
          else if (d <= cr + 1 && dx - dy > 0) i -= 1;
        }
        if (d2 > (mr - 1.2) * (mr - 1.2) && x - y < 0) i = Math.max(i, 3);
        put(img, x + mr, y + mr, MOON[Math.max(0, Math.min(4, i))]);
      }
      g.putImageData(img, 0, 0);
      sc.moonImg = c;

      const gr = mr + 26, gsz = gr * 2 + 1;
      const [gc, gg] = layer(gsz, gsz);
      const gimg = gg.createImageData(gsz, gsz);
      for (let y = -gr; y <= gr; y++) for (let x = -gr; x <= gr; x++) {
        const d = Math.sqrt(x * x + y * y);
        if (d <= mr - 1 || d > gr) continue;
        const k = 1 - (d - mr) / (gr - mr);
        if (k * k * 0.95 > bayer(x + gr, y + gr)) {
          put(gimg, x + gr, y + gr, k > 0.75 ? '#6a6aa6' : k > 0.5 ? '#4c4c8a' : k > 0.28 ? '#383b76' : '#2a2d62');
        }
      }
      gg.putImageData(gimg, 0, 0);
      sc.glow = gc; sc.glowR = gr;
    }

    // Clouds (moon-lit tops, dithered undersides)
    sc.clouds = [];
    {
      const nC = Math.max(4, Math.round(W / 75));
      for (let i = 0; i < nC; i++) {
        const cw = 34 + Math.floor(R() * 44), ch = 11 + Math.floor(R() * 7);
        const [c, g] = layer(cw, ch);
        const img = g.createImageData(cw, ch);
        const blobs = [];
        const nb = 3 + Math.floor(R() * 3);
        for (let b = 0; b < nb; b++) {
          const ry = (ch - 3) / 1.8 * (0.5 + 0.5 * Math.sin(Math.PI * (b + 0.5) / nb)) * (0.85 + R() * 0.15);
          const rx = Math.min(ry * (1.2 + R() * 0.5), cw / 2 - 1);
          const bx = Math.max(rx + 1, Math.min(cw - rx - 1, cw * (b + 0.5) / nb + (R() - 0.5) * 4));
          blobs.push([bx, ch - 1 - ry * 0.75, rx, ry]);
        }
        blobs.push([cw / 2, ch - 3, cw * 0.42, 2.2]);
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
          if (y >= ch - 1) continue;
          let best = -1, nx = 0, ny = 0;
          for (const [bx, by, rx, ry] of blobs) {
            const dx = (x - bx) / rx, dy = (y - by) / ry, q = 1 - (dx * dx + dy * dy);
            if (q > best) { best = q; nx = dx; ny = dy; }
          }
          if (best < 0) continue;
          const light = nx * 0.45 - ny * 0.8 + 0.15 + (bayer(x, y) - 0.5) * 0.35;
          const lvl = light > 0.75 ? 4 : light > 0.35 ? 3 : light > 0 ? 2 : light > -0.35 ? 1 : 0;
          if (y >= ch - 2 && bayer(x, y) > 0.5) continue;
          put(img, x, y, T.cloud[best < 0.12 && lvl < 4 ? lvl + 1 > 4 ? 4 : Math.max(lvl, 1) : lvl]);
        }
        g.putImageData(img, 0, 0);
        sc.clouds.push({ img: c, x: R() * (W + cw * 2), y: 4 + R() * (HZ * 0.42), speed: 1 + R() * 2.2, alpha: 0.82 + R() * 0.15 });
      }
    }

    // Mountains, hills, horizon forest
    {
      const [c, g] = layer(W, HZ);
      const img = g.createImageData(W, HZ);
      const hf = mpd(R, W + 8, 0.56).map((v) => 0.22 + 0.78 * Math.pow(v, 1.25));
      const peakH = HZ * 0.34;
      const snowBase = HZ - 10 - peakH * 0.52;
      for (let x = 0; x < W; x++) {
        const top = Math.round(HZ - 10 - hf[x] * peakH);
        const snowY = snowBase + (nFree(x, 50, 6) - 0.5) * 10 + Math.max(0, Math.sin(x * 0.7 + nFree(x, 90, 4) * 4)) * 5;
        for (let y = top; y < HZ; y++) {
          const d = y - top;
          const xs = Math.round(x - d * 0.55 + (nFree(x, y, 5) - 0.5) * 5);
          const xa = Math.max(0, Math.min(W + 7, xs - 2)), xb = Math.max(0, Math.min(W + 7, xs + 2));
          const lit = hf[xa] > hf[xb];
          const snow = SNOW ? !(!lit && nFree(x, y, 3) > 0.58) && !(lit && nFree(x + 40, y, 3) > 0.78)
                            : y < snowY && hf[x] > 0.42;
          let col;
          if (SNOW) {
            if (snow) col = lit ? (d === 0 ? '#eef2ff' : '#bcc6ea') : (d === 0 ? '#8592c6' : '#6774ac');
            else col = lit ? '#3e4a84' : '#28336a';
          } else if (snow) col = lit ? (d === 0 ? '#e0e0f6' : '#b2b4de') : (d === 0 ? '#7e7db6' : '#64639e');
          else col = lit ? (d === 0 ? '#5a589e' : '#3b3878') : (d === 0 ? '#34326c' : '#27255c');
          const hz = (y - (HZ - 36)) / 36;
          if (hz > 0 && hz * 0.85 > bayer(x, y)) col = hz > 0.6 && hz * 0.6 > bayer(x + 1, y) ? T.haze[1] : T.haze[0];
          put(img, x, y, col);
        }
      }
      g.putImageData(img, 0, 0);

      const hm = mpd(R, W + 8, 0.5);
      const midTop = (x) => Math.round(HZ - 4 - hm[x] * HZ * 0.13);
      for (let x = 0; x < W; x++) {
        const top = midTop(x);
        const lit = hm[Math.max(0, x - 2)] > hm[x + 2];
        if (SNOW) {
          for (let y = top; y < HZ; y++) {
            const d = y - top, v = d / 14 + (bayer(x, y) - 0.5) * 0.35;
            g.fillStyle = d === 0 ? (lit ? '#c8d2f2' : '#8f9bd0') : v < 0.3 ? (lit ? '#909cd0' : '#6d7ab0') : v < 0.7 ? '#5a669e' : '#47528a';
            g.fillRect(x, y, 1, 1);
          }
        } else {
          g.fillStyle = '#1a1944'; g.fillRect(x, top, 1, HZ - top);
          if (lit) { g.fillStyle = '#2b2a64'; g.fillRect(x, top, 1, 1); }
        }
      }
      for (let x = 1; x < W; x += 2 + Math.floor(R() * 4)) {
        if (R() < 0.7) pine(g, x, midTop(x) + 2, 5 + Math.floor(R() * 7), SNOW ? '#121a3c' : '#141438', '#25255a', T.snowTree);
      }
      g.fillStyle = SNOW ? '#3c4780' : '#0e0e2a'; g.fillRect(0, HZ - 2, W, 2);
      for (let x = 0; x < W; x += 1 + Math.floor(R() * 3)) pine(g, x, HZ - 1, 3 + Math.floor(R() * 6), SNOW ? '#0d1432' : '#0e0e2a', '#1d1d48', T.snowTree);
      sc.land = c;
    }

    // Low mist strip (seamless, drifts)
    {
      const mh = 14;
      const [c, g] = layer(SW, mh);
      const img = g.createImageData(SW, mh);
      for (let y = 0; y < mh; y++) for (let x = 0; x < SW; x++) {
        const p = 1 - Math.abs(y - mh / 2) / (mh / 2);
        const v = fbm(noise, x, y * 3 + 900, 16) * p * 1.5 - 0.25;
        if (v > bayer(x, y)) put(img, x, y, v > 0.55 ? T.mist[1] : T.mist[0], v > 0.55 ? 90 : 60);
      }
      g.putImageData(img, 0, 0);
      sc.mist = c;
    }

    // Foreground: banks, forest, cabin, dock
    {
      const [c, g] = layer(W, H);
      const [wc, wg] = layer(W, H);   // warm light layer (flickers)
      const lw = Math.round(W * 0.36), rw = Math.round(W * 0.2);
      const plateau = HZ + Math.round((H - HZ) * 0.14);
      const leftTop = (x) => {
        if (x >= lw) return H + 5;
        const u = x / lw;
        if (u < 0.5) return plateau + Math.round(Math.sin(x * 0.2) * 0.8);
        const k = (u - 0.5) / 0.5;
        return Math.round(plateau + (H - plateau + 3) * k * k);
      };
      const rightTop = (x) => {
        if (x < W - rw) return H + 5;
        const u = (x - (W - rw)) / rw;
        return Math.round(H + 3 - (H - (HZ + 4)) * Math.pow(u, 0.55) + Math.sin(x * 0.4) * 1.2);
      };
      const groundTop = (x) => Math.min(leftTop(x), rightTop(x));

      for (let x = 0; x < W; x++) {
        const y = groundTop(x);
        if (y >= H) continue;
        if (SNOW) {
          for (let yy = y; yy < H; yy++) {
            const d = yy - y;
            let col;
            if (d === 0) col = '#eef3ff';
            else if (d < 3) col = '#c9d2f0';
            else {
              const v = Math.min(1, (d - 3) / 34) + (bayer(x, yy) - 0.5) * 0.25 + (nFree(x, yy, 6) - 0.5) * 0.2;
              col = v < 0.22 ? '#a8b2de' : v < 0.48 ? '#8a96c8' : v < 0.74 ? '#6d79ae' : '#555f96';
            }
            g.fillStyle = col; g.fillRect(x, yy, 1, 1);
          }
          if (R() < 0.12) { g.fillStyle = '#eef3ff'; g.fillRect(x, y - 1, 1 + Math.floor(R() * 3), 1); }
          continue;
        }
        g.fillStyle = '#0a0a1f'; g.fillRect(x, y, 1, H - y);
        g.fillStyle = '#1b1b42'; g.fillRect(x, y, 1, 1);
        if (R() < 0.45) {
          const h = 1 + Math.floor(R() * 3);
          g.fillStyle = '#0a0a1f'; g.fillRect(x, y - h, 1, h);
          if (R() < 0.5) { g.fillStyle = '#20204c'; g.fillRect(x, y - h, 1, 1); }
        }
        if (R() < 0.04 && y < H - 3) { g.fillStyle = '#151534'; g.fillRect(x, y + 2 + Math.floor(R() * (H - y - 3)), 2, 1); }
      }

      const cx = Math.round(lw * 0.3), by = plateau;
      // trees behind the cabin + left forest
      for (let x = 3; x < lw * 0.56; x += 5 + Math.floor(R() * 5)) {
        const near = Math.abs(x - cx) < 18;
        const h = near ? 34 + Math.floor(R() * 14) : 24 + Math.floor(R() * 26);
        pine(g, x, leftTop(x) + 1, h, SNOW ? '#0a1130' : '#07071a', '#17173a', T.snowTree);
      }
      for (let x = W - 3; x > W - rw * 0.75; x -= 6 + Math.floor(R() * 7)) {
        pine(g, x, rightTop(x) + 2, 26 + Math.floor(R() * 28), SNOW ? '#0a1130' : '#07071a', '#17173a', T.snowTree);
      }

      // cabin
      const cw = 26, wh = 11, rh = 10, x0 = cx - 13;
      for (let r = 0; r < wh; r++) {
        const y = by - wh + r;
        g.fillStyle = r % 2 ? '#1a1220' : '#281b2e'; g.fillRect(x0, y, cw, 1);
        g.fillStyle = '#35273c'; g.fillRect(x0 - 1, y, 1, 1);
        g.fillStyle = '#4a3a55'; g.fillRect(x0 + cw, y, 1, 1);
      }
      const roofTop = by - wh - rh;
      for (let r = 0; r < rh; r++) {
        const half = Math.round(2 + r * 1.75), y = roofTop + r;
        g.fillStyle = r % 3 === 2 ? '#0d0915' : '#15101f'; g.fillRect(cx - half, y, half * 2, 1);
        g.fillStyle = '#2a2448'; g.fillRect(cx - half, y, 1, 1);
        g.fillStyle = '#4f4882'; g.fillRect(cx + half - 1, y, 1, 1);
      }
      g.fillStyle = '#3a3466'; g.fillRect(cx - 2, roofTop, 4, 1);
      g.fillStyle = '#0b0812'; g.fillRect(x0 - 5, by - wh, cw + 10, 1);
      if (SNOW) {   // thick snow on the roof, icicles under the eave
        for (let r = 0; r < rh; r++) {
          const half = Math.round(2 + r * 1.75), y = roofTop + r - 1;
          for (let x = cx - half; x < cx + half; x++) {
            const edge = x <= cx - half + 1 || x >= cx + half - 2 || r < 2 || r >= rh - 2;
            if (!edge && hash(x, y) > 0.3) continue;
            g.fillStyle = x >= cx ? (r < 2 || x >= cx + half - 2 ? '#f2f6ff' : '#d4dcf6') : '#9ea9da';
            g.fillRect(x, y, 1, 1);
          }
        }
        g.fillStyle = '#eef3ff'; g.fillRect(cx - 19, by - wh - 1, 37, 1);
        g.fillStyle = '#9ea9da'; g.fillRect(cx - 19, by - wh - 1, 3, 1);
        for (let x = x0 - 3; x < x0 + cw + 3; x += 2) {
          const len = 1 + Math.floor(hash(x, 77) * 3);
          g.fillStyle = '#b9c6f0'; g.fillRect(x, by - wh + 1, 1, len);
        }
      }
      // chimney
      g.fillStyle = '#1e1726'; g.fillRect(cx + 6, roofTop - 4, 3, 9);
      g.fillStyle = '#3d355c'; g.fillRect(cx + 8, roofTop - 4, 1, 9);
      g.fillStyle = SNOW ? '#eef3ff' : '#2c2438'; g.fillRect(cx + 5, roofTop - 5, 5, SNOW ? 2 : 1);
      // door + step
      g.fillStyle = '#0f0a14'; g.fillRect(cx - 10, by - 8, 4, 8);
      g.fillStyle = '#b08440'; g.fillRect(cx - 7, by - 4, 1, 1);
      g.fillStyle = '#1e1624'; g.fillRect(cx - 11, by, 6, 1);
      // window frames
      const wins = [[cx - 3, by - 8], [cx + 5, by - 8]];
      for (const [wx, wy] of wins) {
        g.fillStyle = '#120c16'; g.fillRect(wx - 1, wy - 1, 7, 7);
        if (SNOW) { g.fillStyle = '#dfe6ff'; g.fillRect(wx - 1, wy + 6, 7, 1); }
      }
      // woodpile
      for (let i = 0; i < 4; i++) for (let j = 0; j <= i % 2; j++) {
        g.fillStyle = '#2a1e24'; g.fillRect(x0 + cw + 2 + i * 2, by - 2 - j * 2, 2, 2);
        g.fillStyle = '#4a3530'; g.fillRect(x0 + cw + 2 + i * 2, by - 2 - j * 2, 1, 1);
      }
      if (SNOW) {
        g.fillStyle = '#eef3ff'; g.fillRect(x0 + cw + 2, by - 5, 8, 1); g.fillRect(x0 + cw + 2, by - 3, 2, 1);
        // snowman
        const sx = x0 + cw + 16;
        const ball = (yy, r) => {
          for (let y = -Math.ceil(r); y <= Math.ceil(r); y++) for (let x = -Math.ceil(r); x <= Math.ceil(r); x++) {
            if (x * x + y * y > r * r + r * 0.6) continue;
            g.fillStyle = x + y * 0.6 > r * 0.2 ? '#f4f7ff' : x + y * 0.6 > -r * 0.5 ? '#c9d2f0' : '#8f9bcf';
            g.fillRect(sx + x, yy + y, 1, 1);
          }
        };
        ball(by - 3, 3.4); ball(by - 8, 2.4); ball(by - 12, 1.8);
        g.fillStyle = '#141428'; g.fillRect(sx - 1, by - 13, 1, 1); g.fillRect(sx + 1, by - 13, 1, 1);
        g.fillRect(sx, by - 9, 1, 1); g.fillRect(sx, by - 7, 1, 1);
        g.fillStyle = '#e8873a'; g.fillRect(sx + 2, by - 12, 2, 1);
        g.fillStyle = '#10101e'; g.fillRect(sx - 2, by - 15, 5, 1); g.fillRect(sx - 1, by - 18, 3, 3);
        g.fillStyle = '#a0303a'; g.fillRect(sx - 1, by - 16, 3, 1);
        g.fillStyle = '#3a2a22';
        for (let i = 1; i <= 4; i++) { g.fillRect(sx - 2 - i, by - 8 - (i >> 1), 1, 1); g.fillRect(sx + 2 + i, by - 8 - (i >> 1), 1, 1); }
        g.fillStyle = '#a03040'; g.fillRect(sx - 2, by - 10, 5, 1); g.fillRect(sx + 1, by - 9, 1, 2);
      }
      // a couple of trees in front at the left edge
      pine(g, 2, H - 2, 40 + Math.floor(R() * 12), SNOW ? '#070c24' : '#040410', '#111128', T.snowTree);
      sc.chimney = { x: cx + 7, y: roofTop - 6 };

      // warm light: window glow, panes, spill on the ground
      for (const [wx, wy] of wins) {
        const gx = wx + 2, gy = wy + 2;
        for (let y = -11; y <= 11; y++) for (let x = -11; x <= 11; x++) {
          const k = 1 - Math.sqrt(x * x + y * y) / 11;
          if (k <= 0 || k * k * 0.9 <= bayer(gx + x, gy + y)) continue;
          wg.fillStyle = k > 0.6 ? '#7a5040' : k > 0.35 ? '#553848' : '#382a4c';
          wg.fillRect(gx + x, gy + y, 1, 1);
        }
      }
      for (const [wx, wy] of wins) {
        wg.fillStyle = '#ffcf72'; wg.fillRect(wx, wy, 5, 5);
        wg.fillStyle = '#ffeab4'; wg.fillRect(wx, wy, 2, 2);
        wg.fillStyle = '#5a3820'; wg.fillRect(wx + 2, wy, 1, 5); wg.fillRect(wx, wy + 2, 5, 1);
      }
      for (let y = 1; y <= 5; y++) for (let x = -18; x <= 18; x++) {
        const k = 1 - Math.sqrt((x / 18) ** 2 + ((y - 1) / 5) ** 2);
        if (k > 0 && k * 1.1 > bayer(cx + 2 + x, by + y)) { wg.fillStyle = SNOW ? (k > 0.5 ? '#d6a07a' : '#a7808e') : (k > 0.5 ? '#3e2c34' : '#2a2032'); wg.fillRect(cx + 2 + x, by + y, 1, 1); }
      }

      // dock + lantern
      const dy = HZ + Math.round((H - HZ) * 0.42);
      let ds = Math.round(lw * 0.6);
      for (let x = 0; x < lw; x++) if (leftTop(x) >= dy) { ds = x - 5; break; }
      const de = ds + Math.round(W * 0.13);
      for (let x = ds + 3; x <= de; x += 6) {
        const ph = SNOW ? 4 : 6;
        g.fillStyle = '#120c16'; g.fillRect(x, dy + 2, 2, ph);
        g.fillStyle = '#2c2333'; g.fillRect(x + 1, dy + 2, 1, ph);
        if (SNOW) { g.fillStyle = '#c9d2f0'; g.fillRect(x - 1, dy + 2 + ph, 4, 1); }
        else for (let k = 0; k < 4; k++) if ((k + x) % 2 === 0) { g.fillStyle = '#0d0b20'; g.fillRect(x, dy + 8 + k, 2, 1); }
      }
      g.fillStyle = '#433757'; g.fillRect(ds, dy, de - ds + 1, 1);
      if (SNOW) { g.fillStyle = '#eef3ff'; g.fillRect(ds, dy - 1, de - ds - 1, 2); g.fillStyle = '#b9c4ec'; g.fillRect(ds, dy, de - ds - 1, 1); }
      g.fillStyle = '#241b2c'; g.fillRect(ds, dy + 1, de - ds + 1, 2);
      for (let x = ds; x <= de; x += 4) { g.fillStyle = '#17101d'; g.fillRect(x, dy + 1, 1, 2); }
      const lx = de - 1;
      g.fillStyle = '#1a1420'; g.fillRect(lx, dy - 9, 1, 9);
      g.fillRect(lx - 1, dy - 13, 3, 1); g.fillRect(lx - 1, dy - 9, 3, 1); g.fillRect(lx, dy - 14, 1, 1);
      for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) {
        const k = 1 - Math.sqrt(x * x + y * y) / 9;
        if (k <= 0 || k * k * 0.85 <= bayer(lx + x, dy - 11 + y)) continue;
        wg.fillStyle = k > 0.55 ? '#8a5c3c' : k > 0.3 ? '#5a3c44' : '#3a2c4a';
        wg.fillRect(lx + x, dy - 11 + y, 1, 1);
      }
      wg.fillStyle = '#ffd98a'; wg.fillRect(lx - 1, dy - 12, 3, 3);
      wg.fillStyle = '#fff3c8'; wg.fillRect(lx, dy - 11, 1, 1);
      sc.lantern = { x: lx, y: dy - 11, deck: dy };
      if (SNOW) {   // soft lantern glow on the ice
        for (let y = 3; y <= 12; y++) for (let x = -10; x <= 10; x++) {
          const k = 1 - Math.sqrt((x / 10) ** 2 + ((y - 3) / 9) ** 2);
          if (k > 0 && k * 1.1 > bayer(lx + x, dy + y)) { wg.fillStyle = k > 0.55 ? '#a27662' : '#6a5068'; wg.fillRect(lx + x, dy + y, 1, 1); }
        }
        // footprints from the door down to the dock
        for (let x = cx - 8, i = 0; x < ds + 2; x += 3, i++) {
          const y = leftTop(x) + 2 + (i % 2) + Math.round(Math.max(0, (x - cx) / Math.max(1, ds - cx)) * 3);
          g.fillStyle = '#7b87bd'; g.fillRect(x, y, 2, 1);
        }
      }

      // reeds along the water's edge
      sc.reeds = [];
      if (!SNOW) for (let x = Math.round(lw * 0.55); x < lw; x++) {
        if (x >= ds - 2 && x <= ds + 8) continue;
        if (R() < 0.35) sc.reeds.push({ x, base: leftTop(x), h: 4 + Math.floor(R() * 8), amp: 1 + R() * 1.5, ph: x * 0.35 + R(), head: R() < 0.3 });
      }
      if (!SNOW) for (let x = W - rw; x < W - rw * 0.55; x++) {
        if (R() < 0.35) sc.reeds.push({ x, base: rightTop(x), h: 4 + Math.floor(R() * 8), amp: 1 + R() * 1.5, ph: x * 0.35 + R(), head: R() < 0.3 });
      }

      // fireflies around the forest and cabin
      sc.flies = [];
      for (let i = 0; i < (SNOW ? 0 : 22); i++) {
        const left = R() < 0.7;
        sc.flies.push({
          x: left ? R() * lw * 0.9 : W - R() * rw * 0.9,
          y: left ? plateau - 4 - R() * 26 : H - 8 - R() * (H - HZ - 10),
          ax: 5 + R() * 12, ay: 3 + R() * 6, sx: 0.15 + R() * 0.35, sy: 0.2 + R() * 0.4,
          p1: R() * 6.28, p2: R() * 6.28, blink: 0.6 + R() * 1.2, pb: R() * 6.28,
        });
      }
      // snow glints on the ground
      sc.glints = [];
      if (SNOW) for (let i = 0; i < 90; i++) {
        const x = Math.floor(R() * W), top = groundTop(x);
        if (top >= H - 1) { i--; continue; }
        sc.glints.push({ x, y: top + 1 + Math.floor(R() * Math.min(26, H - top - 1)), sp: 0.4 + R() * 1.2, ph: R() * 6.28 });
      }
      sc.fg = c; sc.warm = wc;
    }

    // Shooting stars: deterministic schedule on a 90 s loop
    sc.meteors = [];
    let tm = 2;
    while (tm < 88) {
      sc.meteors.push({
        t0: tm, dur: 0.7 + R() * 0.6,
        x: W * (0.15 + R() * 0.8), y: 4 + R() * HZ * 0.4,
        len: 14 + R() * 16, dx: -(0.75 + R() * 0.2), dy: 0.35 + R() * 0.25, dist: 55 + R() * 70,
      });
      tm += 3 + R() * 7;
    }

    if (SNOW) {
      // frozen lake surface: snow patches, cracks, moon sheen
      const LH = H - HZ;
      const [c, g] = layer(W, LH);
      const img = g.createImageData(W, LH);
      const mx = sc.moon.x;
      for (let y = 0; y < LH; y++) for (let x = 0; x < W; x++) {
        const patch = fbm(nFree, x * 0.6, y * 2.2 + 300, 16) + (y / LH) * 0.12 + (bayer(x, y) - 0.5) * 0.08;
        if (patch > 0.66) put(img, x, y, '#a9b3de');
        else if (patch > 0.58) put(img, x, y, '#7c88bf', 220);
        else {
          const k = 1 - Math.abs(x - mx) / (4 + y * 0.35);
          if (k > 0 && k * 0.8 > bayer(x, y)) put(img, x, y, k > 0.6 ? '#c9d1f0' : '#7f8bc4', k > 0.6 ? 200 : 150);
        }
      }
      for (let n = 0; n < 9; n++) {
        let x = R() * W, y = 2 + R() * (LH - 4);
        const len = 16 + R() * 40, dir = R() < 0.5 ? -1 : 1;
        for (let i = 0; i < len; i++) {
          put(img, Math.round(x), Math.round(y), '#6572ae', 230);
          x += dir; if (R() < 0.3) y += R() < 0.5 ? -1 : 1;
          if (R() < 0.05) { let bx = x, byy = y; for (let j = 0; j < 6; j++) { bx += dir; byy += 1; put(img, Math.round(bx), Math.round(byy), '#5a67a4', 200); } }
        }
      }
      for (let x = 0; x < W; x++) put(img, x, 0, '#8d99cf');
      g.putImageData(img, 0, 0);
      sc.ice = c;
      for (let i = 0; i < 40; i++) sc.glints.push({ x: Math.floor(R() * W), y: HZ + 2 + Math.floor(R() * (LH - 3)), sp: 0.4 + R() * 1.2, ph: R() * 6.28 });

      sc.flakes = [];
      const nF = Math.round(W * H / 220);
      for (let i = 0; i < nF; i++) {
        const r = R(), l = r < 0.5 ? 0 : r < 0.85 ? 1 : 2;
        sc.flakes.push({ l, x: R() * W, y: R() * (H + 4), sp: [7, 13, 24][l] * (0.8 + R() * 0.4),
          amp: [2, 3, 5][l] * (0.5 + R()), fs: 0.5 + R() * 1.2, p: R() * 6.28 });
      }
    }
    return sc;
  }

  // ---------------- per-frame drawing ----------------
  function px(x, y, color, a) {
    ctx.globalAlpha = a;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, 1, 1);
  }

  function drawField(off) {
    ctx.drawImage(S.field, -off, 0);
    if (SW - off < W) ctx.drawImage(S.field, SW - off, 0);
  }

  function drawAurora(t) {
    const d = aurImg.data;
    d.fill(0);
    const top0 = Math.floor(HZ * 0.2);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const env = 1 - Math.pow((u - 0.3) / 0.36, 2);
      if (env <= 0) continue;
      const yb = HZ - 36 + 6 * Math.sin(x * 0.018 + t * 0.12) + 3 * Math.sin(x * 0.051 - t * 0.21) - A.bass * 3;
      const L = 28 + 10 * Math.sin(x * 0.011 + t * 0.08 + 1) + A.bass * 12;
      const band = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(x * 0.035 + t * 0.25 + Math.sin(x * 0.009 + t * 0.05) * 3), 2);
      const ray = 0.7 + 0.3 * Math.sin(x * 0.85 + Math.sin(x * 0.13 + t * 0.5) * 2.5);
      const I0 = env * band * ray * (1 + A.bass * 0.9 + A.beat * 0.4);
      const ya = Math.max(top0, Math.floor(yb - L)), yz = Math.min(HZ - 1, Math.ceil(yb + 2));
      for (let y = ya; y <= yz; y++) {
        const s = (yb - y) / L;
        const v = s < 0 ? Math.max(0, 1 + s * 12) : s < 0.08 ? 1 : Math.pow(1 - s, 1.7);
        const q = Math.floor(I0 * v * 4 + bayer(x, y) * 0.999) / 4;
        if (q <= 0) continue;
        const c = s < 0.05 ? AUR[0] : s < 0.32 ? AUR[1] : s < 0.62 ? AUR[2] : AUR[3];
        const i = (y * W + x) * 4;
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = Math.min(255, q * T.auroraA);
      }
    }
    aurCtx.putImageData(aurImg, 0, 0);
    ctx.drawImage(aur, 0, 0);
  }

  function drawStars(t, off) {
    for (const s of S.stars) {
      let x = s.x - off;
      if (x < 0) x += SW;
      if (x >= W) continue;
      const y = s.y;
      const tw = 0.5 + 0.5 * Math.sin(t * s.speed + s.phase);
      const b = Math.min(1, s.base * (0.45 + 0.55 * tw) * (1 + A.high * 0.9));
      px(x, y, s.color, b);
      if (s.kind >= 2 && tw > 0.3) {
        const a = b * (s.kind === 3 ? 0.8 : 0.5);
        px(x - 1, y, s.color, a); px(x + 1, y, s.color, a);
        px(x, y - 1, s.color, a); px(x, y + 1, s.color, a);
        if (s.kind === 3 && tw > 0.6) {
          const a2 = b * 0.4;
          px(x - 2, y, s.color, a2); px(x + 2, y, s.color, a2);
          px(x, y - 2, s.color, a2); px(x, y + 2, s.color, a2);
          if (tw > 0.85) {
            const a3 = b * 0.25;
            px(x - 3, y, s.color, a3); px(x + 3, y, s.color, a3);
            px(x, y - 3, s.color, a3); px(x, y + 3, s.color, a3);
          }
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawMeteors(t) {
    const lt = t % 90;
    for (const m of S.meteors) {
      const k = (lt - m.t0) / m.dur;
      if (k < 0 || k > 1) continue;
      const hx = m.x + m.dx * m.dist * k, hy = m.y + m.dy * m.dist * k;
      const fade = k < 0.15 ? k / 0.15 : k > 0.75 ? (1 - k) / 0.25 : 1;
      const n = Math.floor(m.len);
      for (let i = 0; i < n; i++) {
        const a = fade * Math.pow(1 - i / n, 1.4);
        px(Math.round(hx - m.dx * i), Math.round(hy - m.dy * i), i < 2 ? '#ffffff' : i < 6 ? '#e2ecff' : '#9fb8ff', a);
      }
      const hxr = Math.round(hx), hyr = Math.round(hy);
      px(hxr - 1, hyr, '#cfe0ff', fade * 0.35); px(hxr, hyr - 1, '#cfe0ff', fade * 0.35);
      px(hxr, hyr + 1, '#cfe0ff', fade * 0.35);
    }
    ctx.globalAlpha = 1;
  }

  function drawClouds(t) {
    for (const c of S.clouds) {
      const span = W + c.img.width * 2;
      const x = ((c.x + t * c.speed) % span) - c.img.width;
      ctx.globalAlpha = c.alpha;
      ctx.drawImage(c.img, snap(x, scale), Math.round(c.y));
    }
    ctx.globalAlpha = 1;
  }

  // Copy the rows the water mirrors (canvas pixels) so they can be read back.
  function grabAbove() {
    const a = Math.max(0, 2 * HZ - H) * scale, b = HZ * scale;
    grabG.drawImage(cv, 0, a, cv.width, b - a, 0, a, cv.width, b - a);
  }

  function drawLake(t) {
    grabAbove();
    const step = Math.floor(t * 6);
    const depth = H - HZ;
    for (let y = HZ; y < H; y++) {
      const d = y - HZ;
      const src = HZ - 1 - d;
      if (src < 0) break;
      const amp = 0.3 + d * 0.05;
      const off = Math.round(Math.sin(t * 1.4 + d * 0.8) * amp + Math.sin(t * 0.7 - d * 0.3) * amp * 0.5);
      ctx.drawImage(grabC, 0, src * scale, W * scale, scale, off, y, W, 1);
    }
    for (let y = HZ; y < H; y++) {
      ctx.globalAlpha = 0.4 + (y - HZ) / depth * 0.32;
      ctx.fillStyle = '#040720';
      ctx.fillRect(0, y, W, 1);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#34377a'; ctx.fillRect(0, HZ, W, 1);
    // ripples
    for (let y = HZ + 2; y < H; y += 2) {
      const d = y - HZ;
      const shift = Math.floor(t * (1 + d * 0.05) * 2);
      for (let x = 0; x < W; x += 2) {
        const r = hash((x + shift) >> 2, y * 31 + (step >> 2));
        if (r > 0.94) {
          ctx.globalAlpha = 0.3 + (r - 0.94) * 6;
          ctx.fillStyle = '#4c52a0';
          ctx.fillRect(x, y, 2 + (d >> 4), 1);
        }
      }
    }
    // moon shimmer
    const mx = S.moon.x;
    for (let y = HZ + 1; y < H; y++) {
      const d = y - HZ;
      const r = hash(y, step);
      if (r < 0.22) continue;
      const w = Math.round(2 + r * 5 + d * 0.14);
      const x = Math.round(mx - w / 2 + (hash(y + 99, step) - 0.5) * (3 + d * 0.18));
      ctx.globalAlpha = Math.min(1, (0.25 + r * 0.6) * (1 - d / depth * 0.45) * (1 + A.bass * 0.5));
      ctx.fillStyle = r > 0.82 ? '#fff6d8' : '#d6cfa8';
      ctx.fillRect(x, y, w, 1);
    }
    ctx.globalAlpha = 1;
    drawBeatRing(mx, HZ + Math.round(depth * 0.35), '#c9c4ff');
  }

  // A flat ring on the water / ice that spreads out from a point on each beat.
  function drawBeatRing(cx, cy, color) {
    if (A.k <= 0 || A.since > 1.6) return;
    const k = A.since / 1.6;
    const r = 6 + k * W * 0.32;
    const a = (1 - k) * (1 - k) * 0.55 * Math.min(1, A.k);
    if (a < 0.02) return;
    ctx.fillStyle = color;
    const n = Math.ceil(r * 2.2);
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2;
      const y = Math.round(cy + Math.sin(ang) * r * 0.16);
      if (y <= HZ || y >= H) continue;
      ctx.globalAlpha = a * (0.6 + 0.4 * hash(i, Math.floor(A.since * 10)));
      ctx.fillRect(Math.round(cx + Math.cos(ang) * r), y, 2, 1);
    }
    ctx.globalAlpha = 1;
  }

  function drawIce() {
    grabAbove();
    const depth = H - HZ;
    for (let y = HZ; y < H; y++) {
      const src = HZ - 1 - (y - HZ);
      if (src < 0) break;
      ctx.drawImage(grabC, 0, src * scale, W * scale, scale, 0, y, W, 1);
    }
    for (let y = HZ; y < H; y++) {
      ctx.globalAlpha = 0.55 + (y - HZ) / depth * 0.25;
      ctx.fillStyle = '#16204a';
      ctx.fillRect(0, y, W, 1);
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(S.ice, 0, HZ);
    drawBeatRing(S.moon.x, HZ + Math.round(depth * 0.45), '#e8f0ff');
  }

  function drawFlakes(t, layers) {
    for (const f of S.flakes) {
      if (!layers.includes(f.l)) continue;
      const y = snap((f.y + t * f.sp) % (H + 4), scale) - 2;
      let x = (f.x + t * 3 * (f.l + 1) + gust * (f.l + 1) + Math.sin(t * f.fs + f.p) * f.amp) % W;
      if (x < 0) x += W;
      x = snap(x, scale);
      if (f.l === 0) px(x, y, '#8e9ed4', 0.55);
      else if (f.l === 1) px(x, y, '#e3eaff', 0.85);
      else {
        px(x, y, '#ffffff', 0.95);
        px(x - 1, y, '#dfe7ff', 0.45); px(x + 1, y, '#dfe7ff', 0.45);
        px(x, y - 1, '#dfe7ff', 0.45); px(x, y + 1, '#dfe7ff', 0.45);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawGlints(t) {
    for (const g of S.glints) {
      const a = Math.min(1, Math.pow(Math.max(0, Math.sin(t * g.sp + g.ph)), 10) + A.high * 0.5 * hash(g.x, g.y));
      if (a < 0.05) continue;
      px(g.x, g.y, '#ffffff', a);
      if (a > 0.6) {
        const b = a * 0.4;
        px(g.x - 1, g.y, '#dfe7ff', b); px(g.x + 1, g.y, '#dfe7ff', b);
        px(g.x, g.y - 1, '#dfe7ff', b); px(g.x, g.y + 1, '#dfe7ff', b);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawMist(t) {
    const off = snap((t * 2.5) % SW, scale);
    const y = HZ - 8;
    ctx.drawImage(S.mist, -off, y);
    if (SW - off < W) ctx.drawImage(S.mist, SW - off, y);
  }

  function drawWarm(t) {
    const f = 0.86 + 0.08 * Math.sin(t * 7.3) + 0.06 * Math.sin(t * 12.7 + 1.3) + A.bass * 0.12;
    ctx.globalAlpha = Math.min(1, f);
    ctx.drawImage(S.warm, 0, 0);
    // lantern reflection
    if (SNOW) { ctx.globalAlpha = 1; return; }
    const L = S.lantern, step = Math.floor(t * 6);
    for (let y = L.deck + 3; y < Math.min(H, L.deck + 30); y++) {
      const d = y - L.deck;
      const r = hash(y * 7, step + 11);
      if (r < 0.35) continue;
      const w = 1 + Math.round(r * 3);
      ctx.globalAlpha = (0.2 + r * 0.55) * (1 - d / 30) * f;
      ctx.fillStyle = r > 0.8 ? '#ffe2a0' : '#d9a560';
      ctx.fillRect(L.x - (w >> 1) + Math.round((hash(y, step) - 0.5) * 3), y, w, 1);
    }
    ctx.globalAlpha = 1;
  }

  function drawSmoke(t) {
    const N = 16, life = 8;
    ctx.fillStyle = '#6e6c9c';
    for (let i = 0; i < N; i++) {
      const age = (t + (i * life) / N) % life;
      const k = age / life;
      const x = Math.round(S.chimney.x + k * 22 + Math.sin(age * 1.3 + i) * 1.5);
      const y = Math.round(S.chimney.y - k * 32);
      ctx.globalAlpha = 0.42 * (1 - k) * Math.min(1, k * 6);
      disc(ctx, x, y, 0.6 + k * 2.6);
    }
    ctx.globalAlpha = 1;
  }

  function drawReeds(t) {
    for (const r of S.reeds) {
      const sw = Math.sin(t * 1.1 + r.ph) * r.amp;
      ctx.fillStyle = '#0b0b21';
      for (let i = 0; i < r.h; i++) {
        const k = i / r.h;
        ctx.fillRect(r.x + Math.round(sw * k * k), r.base - i, 1, 1);
      }
      if (r.head) {
        ctx.fillStyle = '#2e2028';
        ctx.fillRect(r.x + Math.round(sw), r.base - r.h - 1, 1, 3);
      }
    }
  }

  function drawFlies(t) {
    for (const f of S.flies) {
      const x = snap(f.x + Math.sin(t * f.sx + f.p1) * f.ax, scale);
      const y = snap(f.y + Math.cos(t * f.sy + f.p2) * f.ay, scale);
      const b = Math.max(0, Math.sin(t * f.blink + f.pb));
      const a = Math.min(1, b * b * (1 + A.mid * 0.8) + A.beat * 0.35);
      if (a < 0.03) continue;
      px(x, y, '#e8ff90', a);
      const g = a * 0.3;
      px(x - 1, y, '#a8d84a', g); px(x + 1, y, '#a8d84a', g);
      px(x, y - 1, '#a8d84a', g); px(x, y + 1, '#a8d84a', g);
    }
    ctx.globalAlpha = 1;
  }

  function render(t) {
    const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
    gust += dt * A.bass * 28;
    const off = snap((t * 0.55) % SW, scale);
    ctx.globalAlpha = 1;
    ctx.drawImage(S.sky, 0, 0);
    drawField(off);
    drawAurora(t);
    drawStars(t, off);
    drawMeteors(t);

    const m = S.moon;
    ctx.globalAlpha = 0.8 + 0.2 * Math.sin(t * 0.5);
    ctx.drawImage(S.glow, m.x - S.glowR, m.y - S.glowR);
    if (A.bass > 0.02) {
      ctx.globalAlpha = Math.min(1, A.bass * 0.7);
      ctx.drawImage(S.glow, m.x - S.glowR, m.y - S.glowR);
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(S.moonImg, m.x - m.r, m.y - m.r);

    drawClouds(t);
    ctx.drawImage(S.land, 0, 0);
    if (SNOW) drawIce(); else drawLake(t);
    drawMist(t);
    if (SNOW) drawFlakes(t, [0, 1]);
    ctx.drawImage(S.fg, 0, 0);
    drawWarm(t);
    drawSmoke(t);
    drawReeds(t);
    drawFlies(t);
    if (SNOW) { drawGlints(t); drawFlakes(t, [2]); }
  }

  function resize(w, h, s) {
    W = w; H = h; scale = s;
    HZ = Math.round(H * 0.7);
    SW = Math.ceil((W * 2) / 64) * 64;
    [aur, aurCtx] = layer(W, HZ);
    aurImg = aurCtx.createImageData(W, HZ);
    [grabC, grabG] = layer(W * scale, HZ * scale);
    S = build();
  }

  return { resize, render };
  }

  PXW.register('lake', createNight);
  PXW.register('snow', createNight);
})();
