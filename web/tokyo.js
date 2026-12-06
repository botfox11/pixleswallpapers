// Pixel-art Tokyo night: skyline, Tokyo Tower, a far TV tower, bridge with cars
// and a train, river reflection with a lantern boat, neon signs, plane.
(() => {
  'use strict';
  const { rng, hash, bayer, layer, put, makeNoise, fbm, disc, snap } = PXW.util;

  const SKY = ['#05061a', '#070923', '#0a0c2c', '#0f1036', '#151340', '#1d1749', '#271b52',
               '#331f5a', '#412361', '#512766', '#632b6a', '#772f6c', '#8b346c', '#9d3b6a'];
  const STAR = ['#ffffff', '#dfe6ff', '#ffe9d0', '#ffd6ec'];
  const WIN_WARM = ['#ffd27a', '#ffc35c', '#ffe3a6'];
  const WIN_COOL = ['#a9d4ff', '#c7e4ff', '#8fc2ff'];
  const WIN_WHITE = ['#fff3d6', '#f4f7ff'];

  // 5x5 katakana-style glyphs ('ー' is the vertical form for vertical signs).
  const GLYPH = {
    'ラ': ['.###.', '.....', '#####', '...#.', '.##..'],
    'ー': ['..#..', '..#..', '..#..', '..#..', '..#..'],
    'メ': ['....#', '.#.#.', '..#..', '.#.#.', '#....'],
    'ン': ['#....', '.#..#', '....#', '...#.', '###..'],
    'カ': ['.#...', '#####', '.#..#', '.#..#', '#..##'],
    'フ': ['#####', '....#', '....#', '...#.', '.##..'],
    'ェ': ['.....', '.###.', '..#..', '..#..', '#####'],
    'ト': ['..#..', '..#..', '..##.', '..#.#', '..#..'],
    'ウ': ['..#..', '#####', '#...#', '...#.', '.##..'],
    'キ': ['..#..', '#####', '..#..', '#####', '..#..'],
    'ョ': ['.###.', '...#.', '.###.', '...#.', '.###.'],
    'ホ': ['..#..', '#####', '..#..', '#.#.#', '..#..'],
    'テ': ['.###.', '.....', '#####', '..#..', '.#...'],
    'ル': ['.#..#', '.#..#', '.#..#', '.#.#.', '#..#.'],
    'ス': ['#####', '...#.', '..#..', '.#.#.', '#...#'],
    'シ': ['#...#', '.#..#', '#..#.', '..#..', '##...'],
  };

  function createTokyo(cv, ctx) {
    let W, H, WL, WB, SW, scale = 1, S, grabC, grabG, hGrad;
    const A = PXW.audio;          // music levels (see pxw-core.js)

    function px(x, y, color, a) {
      ctx.globalAlpha = a;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }

    // ---------------- static build ----------------
    function build() {
      const R = rng(1905);
      const sc = {};
      sc.wins = []; sc.avi = []; sc.screens = []; sc.signs = [];

      // sky gradient with city glow at the bottom
      {
        const [c, g] = layer(W, H);
        const img = g.createImageData(W, H);
        for (let y = 0; y < H; y++) {
          const v = Math.min(1, y / WL);
          const f = Math.pow(v, 1.4) * (SKY.length - 1);
          for (let x = 0; x < W; x++) {
            const k = Math.min(SKY.length - 1, Math.max(0, Math.floor(f + bayer(x, y) - 0.25)));
            put(img, x, y, SKY[k]);
          }
        }
        g.putImageData(img, 0, 0);
        sc.sky = c;
      }

      // stars (few: the city washes them out)
      sc.stars = [];
      for (let i = 0; i < Math.round(W * 0.22); i++) {
        const y = Math.floor(Math.pow(R(), 1.5) * WL * 0.62);
        const r = R();
        sc.stars.push({ x: R() * W, y, c: STAR[Math.floor(R() * STAR.length)],
          base: (0.35 + R() * 0.6) * (1 - y / (WL * 0.75)), kind: r < 0.07 ? 2 : r < 0.3 ? 1 : 0,
          sp: 0.6 + R() * 2.2, ph: R() * 6.28 });
      }

      // crescent moon + glow
      {
        const r = Math.max(5, Math.round(H * 0.034));
        sc.moon = { x: Math.round(W * 0.16), y: Math.round(H * 0.15), r };
        const [c, g] = layer(r * 2 + 3, r * 2 + 3);
        const img = g.createImageData(r * 2 + 3, r * 2 + 3);
        for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
          if (x * x + y * y > r * r + r * 0.5) continue;
          const dx = x - r * 0.55, dy = y + r * 0.35;
          if (dx * dx + dy * dy <= r * r * 0.95) continue;
          const lit = (x - y) / (r * 2);
          put(img, x + r + 1, y + r + 1, lit < -0.25 ? '#fff6dc' : lit < 0.2 ? '#f3e4bb' : '#d8c694');
        }
        g.putImageData(img, 0, 0);
        sc.moonImg = c;
        const G = r * 5;
        const [gc, gg] = layer(G * 2, G * 2);
        const gi = gg.createImageData(G * 2, G * 2);
        for (let y = 0; y < G * 2; y++) for (let x = 0; x < G * 2; x++) {
          const d = Math.hypot(x - G, y - G) / G;
          const a = Math.pow(Math.max(0, 1 - d), 2.2) * 0.55;
          if (a > bayer(x, y) * 0.6) put(gi, x, y, '#b9a6e0', 60);
        }
        gg.putImageData(gi, 0, 0);
        sc.glow = gc; sc.glowR = G;
      }

      // thin clouds lit pink from below by the city
      sc.clouds = [];
      for (let i = 0; i < 5; i++) {
        const w = Math.round(W * (0.18 + R() * 0.22)), h = 5 + Math.floor(R() * 5);
        const [c, g] = layer(w, h);
        const img = g.createImageData(w, h);
        const n = makeNoise(40 + i, 0);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const u = x / w * 2 - 1, v = y / h * 2 - 1;
          const shape = 1 - u * u - v * v * 0.9 + (fbm(n, x, y * 2, 8) - 0.5) * 0.9;
          if (shape < 0.08 + bayer(x, y) * 0.25) continue;
          const lit = y / h;
          put(img, x, y, lit > 0.7 ? '#8a4478' : lit > 0.45 ? '#5e3268' : '#36265a', 255);
        }
        g.putImageData(img, 0, 0);
        sc.clouds.push({ img: c, x: R() * (W + w), y: Math.round(H * (0.08 + R() * 0.3)),
          sp: 0.8 + R() * 1.6, a: 0.55 + R() * 0.3 });
      }

      // ---- far layer: TV tower + far skyline + haze ----
      const [far, fg] = layer(W, H);
      {
        const tx = Math.round(W * 0.8), th = Math.round(H * 0.5);
        for (let r = 0; r <= th; r++) {
          const y = WL - r, k = r / th;
          const hw = k > 0.86 ? 0 : Math.round(3.2 * Math.pow(1 - k / 0.86, 1.3));
          fg.fillStyle = '#353a74'; fg.fillRect(tx - hw, y, hw * 2 + 1, 1);
          if (hw > 0) { fg.fillStyle = '#5c66b0'; fg.fillRect(tx + hw, y, 1, 1); }
          if (k < 0.86 && r % 3 === 0) { fg.fillStyle = r % 6 ? '#7e8cff' : '#b48cff'; fg.fillRect(tx, y, 1, 1); }
        }
        const deck = (k, ww, hh) => {
          const y = WL - Math.round(th * k);
          fg.fillStyle = '#2c3068'; fg.fillRect(tx - ww, y - hh, ww * 2 + 1, hh);
          fg.fillStyle = '#a8c4ff'; fg.fillRect(tx - ww + 1, y - hh + 1, ww * 2 - 1, 1);
        };
        deck(0.6, 4, 3); deck(0.76, 3, 2);
        sc.avi.push({ x: tx, y: WL - th - 1, ph: 0.3, far: true });
      }
      {
        let x = -3;
        while (x < W) {
          const w = 4 + Math.floor(R() * 9);
          const u = x / W;
          const env = 0.55 + 0.45 * Math.sin(u * 5.1 + 1.2) * Math.sin(u * 2.3 + 0.4);
          const h = Math.round(14 + Math.pow(R(), 1.3) * 46 * env + 8 * R());
          fg.fillStyle = '#2a2455'; fg.fillRect(x, WL - h, w, h);
          fg.fillStyle = '#352d63'; fg.fillRect(x + w - 1, WL - h, 1, h);
          if (R() < 0.3) { fg.fillStyle = '#2a2455'; fg.fillRect(x + 1, WL - h - 2, Math.max(1, w - 3), 2); }
          if (R() < 0.25) { fg.fillStyle = '#2a2455'; fg.fillRect(x + (w >> 1), WL - h - 6, 1, 6); }
          for (let yy = WL - h + 2; yy < WL - 2; yy += 2)
            for (let xx = x + 1; xx < x + w - 1; xx += 2)
              if (R() < 0.22) { fg.globalAlpha = 0.45 + R() * 0.3; fg.fillStyle = R() < 0.6 ? '#a38bd0' : '#7f8fd8'; fg.fillRect(xx, yy, 1, 1); }
          fg.globalAlpha = 1;
          if (h > 34 && R() < 0.6) sc.avi.push({ x: x + (w >> 1), y: WL - h - 1, ph: R() * 2, far: true });
          x += w + (R() < 0.35 ? 1 : 0);
        }
        // haze: city glow thickens toward the ground
        for (let y = WL - 50; y < WL; y++) {
          const k = (y - (WL - 50)) / 50;
          fg.globalAlpha = Math.pow(k, 1.6) * 0.5;
          fg.fillStyle = '#6a3376';
          fg.fillRect(0, y, W, 1);
        }
        fg.globalAlpha = 1;
      }
      sc.far = far;

      // ---- Tokyo Tower ----
      const TX = Math.round(W * 0.31), TH = Math.round(H * 0.44);
      sc.tower = { x: TX, h: TH };
      {
        const [tc, tg] = layer(W, H);
        const [gc, gg] = layer(W, H);
        const gi = gg.createImageData(W, H);
        const hwAt = (k) => k < 0.13 ? 0 : 0.6 + 12.5 * Math.pow((k - 0.13) / 0.87, 2.3);
        for (let r = 0; r <= TH; r++) {
          const k = r / TH, y = WL - TH + r, hw = Math.round(hwAt(k));
          if (k < 0.13) {                                   // antenna
            tg.fillStyle = (r >> 1) % 2 ? '#ffe6d0' : '#ff4a2a';
            tg.fillRect(TX, y, 1, 1);
            continue;
          }
          const arch = k > 0.8 ? Math.max(0, (hw - 2.5) * Math.sqrt((k - 0.8) / 0.2)) : -1;
          const white = (k > 0.27 && k < 0.31) || (k > 0.5 && k < 0.53) || (k > 0.78 && k < 0.8);
          for (let dx = -hw; dx <= hw; dx++) {
            const edge = Math.abs(dx) === hw;
            if (!edge && Math.abs(dx) < arch) continue;
            const lat = ((TX + dx + y) % 3 === 0) || ((TX + dx - y + 300) % 3 === 0);
            if (!edge && !lat) continue;
            tg.fillStyle = white ? '#ffe9d6' : edge ? (dx > 0 ? '#ffb27a' : '#ff6a2b') : '#d9481f';
            tg.fillRect(TX + dx, y, 1, 1);
          }
          for (let dx = -hw - 6; dx <= hw + 6; dx++) {      // warm glow around the steel
            const d = Math.max(0, Math.abs(dx) - hw) / 6;
            const a = (1 - d) * (1 - d) * 0.55 * Math.min(1, k * 3);
            if (a > bayer(TX + dx, y)) put(gi, TX + dx, y, '#ff7a3a', 70);
          }
        }
        const deck = (k, ext, hh, lights) => {
          const y = WL - TH + Math.round(k * TH), hw = Math.round(hwAt(k)) + ext;
          tg.fillStyle = '#7a2a18'; tg.fillRect(TX - hw, y, hw * 2 + 1, hh);
          tg.fillStyle = lights; tg.fillRect(TX - hw + 1, y + 1, hw * 2 - 1, 1);
          tg.fillStyle = '#ffb27a'; tg.fillRect(TX - hw, y, hw * 2 + 1, 1);
        };
        deck(0.36, 2, 3, '#fff0c8');
        deck(0.62, 3, 4, '#ffe2a0');
        gg.putImageData(gi, 0, 0);
        sc.towerImg = tc; sc.towerGlow = gc;
        sc.avi.push({ x: TX, y: WL - TH - 1, ph: 1.1 });
      }

      // ---- mid skyline (lit windows) ----
      const [mid, mg] = layer(W, H);
      {
        let x = -2;
        while (x < W) {
          const w = 5 + Math.floor(R() * 11);
          const nearTower = Math.abs(x + w / 2 - TX) < 18;
          const h = nearTower ? 5 + Math.floor(R() * 7) : Math.round(10 + Math.pow(R(), 1.2) * 42);
          const top = WL - h;
          mg.fillStyle = '#17142f'; mg.fillRect(x, top, w, h);
          mg.fillStyle = '#2b2552'; mg.fillRect(x + w - 1, top, 1, h);
          mg.fillStyle = '#231e45'; mg.fillRect(x, top, w, 1);
          if (!nearTower && R() < 0.3) {                    // setback crown
            const cw = Math.max(2, w - 4);
            mg.fillStyle = '#17142f'; mg.fillRect(x + 2, top - 3, cw, 3);
            mg.fillStyle = '#2b2552'; mg.fillRect(x + 1 + cw, top - 3, 1, 3);
          }
          if (!nearTower && R() < 0.3) { mg.fillStyle = '#17142f'; mg.fillRect(x + 1 + Math.floor(R() * (w - 2)), top - 7, 1, 7); }
          if (!nearTower && R() < 0.18) { mg.fillStyle = '#1d1838'; mg.fillRect(x + 1, top - 2, 3, 2); } // water tank
          const style = R();
          const pal = R() < 0.5 ? WIN_WARM : R() < 0.6 ? WIN_COOL : WIN_WHITE;
          const lit = 0.25 + R() * 0.45;
          if (style < 0.45) {                               // window grid
            for (let yy = top + 2; yy < WL - 1; yy += 2)
              for (let xx = x + 1; xx < x + w - 1; xx += 2) {
                if (R() > lit) continue;
                const c = pal[Math.floor(R() * pal.length)];
                if (R() < 0.08) sc.wins.push({ x: xx, y: yy, w: 1, c, s: Math.floor(R() * 1e6), per: 6 + R() * 20 });
                else { mg.fillStyle = c; mg.fillRect(xx, yy, 1, 1); }
              }
          } else if (style < 0.75) {                        // floor bands
            for (let yy = top + 2; yy < WL - 1; yy += 3) {
              if (R() > lit + 0.15) continue;
              const c = pal[Math.floor(R() * pal.length)];
              mg.globalAlpha = 0.65 + R() * 0.35;
              mg.fillStyle = c; mg.fillRect(x + 1, yy, w - 2, 1);
              mg.globalAlpha = 1;
              mg.fillStyle = '#17142f';
              for (let xx = x + 2; xx < x + w - 2; xx += 3 + Math.floor(R() * 3)) mg.fillRect(xx, yy, 1, 1);
            }
          } else {                                          // vertical strips
            for (let xx = x + 1; xx < x + w - 1; xx += 3)
              for (let yy = top + 2; yy < WL - 1; yy++) {
                if (hash(xx * 13, yy >> 2) > lit) continue;
                mg.globalAlpha = 0.7; mg.fillStyle = pal[0]; mg.fillRect(xx, yy, 1, 1); mg.globalAlpha = 1;
              }
          }
          if (h > 26 && R() < 0.7) sc.avi.push({ x: x + (w >> 1), y: top - 1, ph: R() * 2 });
          if (!nearTower && h > 20 && w >= 10 && sc.screens.length < 2 && R() < 0.35) {
            sc.screens.push({ x: x + 1, y: top - 7, w: w - 2, h: 6, seed: R() * 100, post: true });
            mg.fillStyle = '#0d0b1c'; mg.fillRect(x + 1, top - 8, w - 2, 8);
            mg.fillRect(x + 2, top - 1, 1, 1); mg.fillRect(x + w - 3, top - 1, 1, 1);
          }
          x += w + (R() < 0.25 ? 1 : 0);
        }
      }
      sc.mid = mid;

      // ---- bridge: deck, lamps, cars, train ----
      const [br, bg] = layer(W, H);
      sc.deck = WL - 3;
      {
        bg.fillStyle = '#4a4380'; bg.fillRect(0, WL - 5, W, 1);
        for (let x = 0; x < W; x += 3) { bg.fillStyle = '#2c2756'; bg.fillRect(x, WL - 4, 1, 1); }
        bg.fillStyle = '#1a1733'; bg.fillRect(0, WL - 3, W, 3);
        bg.fillStyle = '#3b3570'; bg.fillRect(0, WL - 3, W, 1);
        bg.fillStyle = '#0f0d22'; bg.fillRect(0, WL - 1, W, 1);
        for (let x = 4; x < W; x += 14) {                  // girder marks + lamps
          bg.fillStyle = '#2a2550'; bg.fillRect(x, WL - 2, 1, 2);
          bg.fillStyle = '#2f2a58'; bg.fillRect(x + 7, WL - 9, 1, 6);
          bg.fillStyle = '#ffe6b0'; bg.fillRect(x + 7, WL - 10, 1, 1);
          bg.globalAlpha = 0.35; bg.fillStyle = '#ffcf8a';
          bg.fillRect(x + 6, WL - 10, 1, 1); bg.fillRect(x + 8, WL - 10, 1, 1); bg.fillRect(x + 7, WL - 11, 1, 1);
          bg.globalAlpha = 1;
        }
      }
      sc.bridge = br;
      sc.cars = [];
      for (let i = 0; i < Math.round(W / 22); i++)
        sc.cars.push({ lane: i % 2, off: R() * (W + 40), sp: 9 + R() * 8, len: 3 + Math.floor(R() * 2) });
      for (let i = 0; i < Math.round(W / 40); i++)
        sc.cars.push({ lane: i % 2, off: R() * (W + 40), sp: 9 + R() * 8, len: 3 + Math.floor(R() * 2) });

      // ---- mist strip over the water line ----
      {
        const n = makeNoise(23, SW);
        const [c, g] = layer(SW, 12);
        const img = g.createImageData(SW, 12);
        for (let y = 0; y < 12; y++) for (let x = 0; x < SW; x++) {
          const v = fbm(n, x, y * 3, 32) * Math.sin(Math.PI * (y + 0.5) / 12);
          if (v > 0.32 + bayer(x, y) * 0.3) put(img, x, y, v > 0.5 ? '#9b5a92' : '#6e3d7c', 255);
        }
        g.putImageData(img, 0, 0);
        sc.mist = c;
      }

      // ---- lantern boat ----
      {
        const bw = 34, bh = 11;
        const [c, g] = layer(bw, bh);
        g.fillStyle = '#2b1b24'; g.fillRect(2, 1, bw - 4, 1); g.fillRect(1, 0, 2, 1); g.fillRect(bw - 3, 0, 2, 1);
        g.fillStyle = '#3a2328'; g.fillRect(3, 2, bw - 6, 4);
        for (let x = 4; x < bw - 4; x += 3) { g.fillStyle = '#ffcf7a'; g.fillRect(x, 3, 2, 2); }
        for (let x = 3; x < bw - 3; x += 3) { g.fillStyle = '#ff5544'; g.fillRect(x, 2, 1, 1); }
        g.fillStyle = '#1b1020'; g.fillRect(1, 6, bw - 2, 2); g.fillRect(3, 8, bw - 6, 1);
        g.fillStyle = '#4a2a30'; g.fillRect(1, 6, bw - 2, 1);
        sc.boat = { img: c, w: bw, h: bh, y: WL + Math.round((WB - WL) * 0.32) };
      }

      // ---- foreground: walkway, rail, lamps, side buildings ----
      const [fgc, fgg] = layer(W, H);
      const facade = (x, top, w, edgeLeft) => {
        fgg.fillStyle = '#0d0b1d'; fgg.fillRect(x, top, w, WB - top + 2);
        fgg.fillStyle = '#211b40'; fgg.fillRect(edgeLeft ? x : x + w - 1, top, 1, WB - top);
        fgg.fillStyle = '#1a1533'; fgg.fillRect(x, top, w, 1);
        for (let yy = top + 3; yy < WB - 3; yy += 4)
          for (let xx = x + 2; xx < x + w - 2; xx += 4) {
            const r = hash(xx * 7, yy * 3);
            if (r < 0.2) { fgg.globalAlpha = 0.6 + hash(xx, yy) * 0.4; fgg.fillStyle = r < 0.08 ? '#ffcf86' : r < 0.14 ? '#d99a5a' : '#8aa6e0'; fgg.fillRect(xx, yy, 2, 2); fgg.globalAlpha = 1; }
            else if (r < 0.3) { fgg.fillStyle = '#1b1735'; fgg.fillRect(xx, yy + 1, 2, 1); }   // AC unit
          }
      };
      const L1w = Math.round(W * 0.1), L2w = Math.round(W * 0.07);
      const R1w = Math.round(W * 0.12), R2w = Math.round(W * 0.06);
      const L1t = Math.round(H * 0.3), L2t = Math.round(H * 0.47), R1t = Math.round(H * 0.25), R2t = Math.round(H * 0.5);
      facade(L1w - 2, L2t, L2w, false);
      facade(0, L1t, L1w, false);
      facade(W - R1w - R2w + 2, R2t, R2w, true);
      facade(W - R1w, R1t, R1w, true);
      // walkway
      fgg.fillStyle = '#0f0d20'; fgg.fillRect(0, WB, W, H - WB);
      for (let y = WB + 4; y < H; y += 3) for (let x = (y % 2) * 3; x < W; x += 6) {
        fgg.fillStyle = '#141129'; fgg.fillRect(x, y, 3, 1);
      }
      fgg.fillStyle = '#2d2850'; fgg.fillRect(0, WB, W, 1);
      fgg.fillStyle = '#1e1a38'; for (let x = 0; x < W; x += 3) fgg.fillRect(x, WB + 1, 1, 3);
      fgg.fillStyle = '#26214a'; fgg.fillRect(0, WB + 3, W, 1);
      sc.lamps = [];
      for (const u of [0.24, 0.5, 0.72]) {
        const x = Math.round(W * u), top = WB - 15;
        fgg.fillStyle = '#2e2952'; fgg.fillRect(x, top, 1, H - top);
        fgg.fillStyle = '#3b3566'; fgg.fillRect(x - 2, top, 3, 1); fgg.fillRect(x, top - 1, 1, 1);
        fgg.fillStyle = '#ffeec4'; fgg.fillRect(x - 2, top + 1, 2, 1);
        sc.lamps.push({ x: x - 1, y: top + 1 });
      }
      // lamp light pools on the walkway
      {
        const gi = fgg.getImageData(0, 0, W, H);
        for (const l of sc.lamps) for (let y = l.y + 1; y < H; y++) for (let x = l.x - 12; x <= l.x + 12; x++) {
          const d = Math.abs(x - l.x) / (2 + (y - l.y) * 0.55);
          if (d > 1 || y < WB) continue;
          const a = (1 - d) * 0.5;
          if (a > bayer(x, y)) put(gi, x, y, '#3a3050', 255);
        }
        fgg.putImageData(gi, 0, 0);
      }
      sc.fg = fgc;

      // ---- neon signs ----
      const sign = (text, vertical, tube, core, x, y, mode) => {
        const n = text.length, pad = 2;
        const w = vertical ? 5 + pad * 2 : n * 6 - 1 + pad * 2, h = vertical ? n * 6 - 1 + pad * 2 : 5 + pad * 2;
        const [on, og] = layer(w, h), [off, ofg] = layer(w, h);
        for (const [g, lit] of [[og, true], [ofg, false]]) {
          g.fillStyle = '#16081a'; g.fillRect(0, 0, w, h);
          g.fillStyle = lit ? tube : '#3a2236'; g.globalAlpha = lit ? 0.6 : 1;
          g.fillRect(0, 0, w, 1); g.fillRect(0, h - 1, w, 1); g.fillRect(0, 0, 1, h); g.fillRect(w - 1, 0, 1, h);
          g.globalAlpha = 1;
        }
        const letters = [];
        [...text].forEach((ch, i) => {
          const gl = GLYPH[ch] || GLYPH['ー'];
          const ox = vertical ? pad : pad + i * 6, oy = vertical ? pad + i * 6 : pad;
          letters.push({ ox, oy });
          for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) if (gl[r][c] === '#') {
            og.fillStyle = core; og.fillRect(ox + c, oy + r, 1, 1);
            ofg.fillStyle = '#4a2d44'; ofg.fillRect(ox + c, oy + r, 1, 1);
          }
          // tube colour bleeding round the letter strokes
          og.globalAlpha = 0.55; og.fillStyle = tube;
          for (let r = -1; r <= 5; r++) for (let c = -1; c <= 5; c++) {
            const inG = (rr, cc) => rr >= 0 && rr < 5 && cc >= 0 && cc < 5 && gl[rr][cc] === '#';
            if (inG(r, c)) continue;
            if (inG(r - 1, c) || inG(r + 1, c) || inG(r, c - 1) || inG(r, c + 1)) og.fillRect(ox + c, oy + r, 1, 1);
          }
          og.globalAlpha = 1;
        });
        const G = 5;
        const [gc, gg] = layer(w + G * 2, h + G * 2);
        const gi = gg.createImageData(w + G * 2, h + G * 2);
        for (let yy = 0; yy < h + G * 2; yy++) for (let xx = 0; xx < w + G * 2; xx++) {
          const dx = Math.max(0, G - xx, xx - (w + G - 1)), dy = Math.max(0, G - yy, yy - (h + G - 1));
          const d = Math.hypot(dx, dy) / G;
          if (d >= 1) continue;
          if ((1 - d) * (1 - d) * 0.8 > bayer(xx, yy)) put(gi, xx, yy, tube, 75);
        }
        gg.putImageData(gi, 0, 0);
        sc.signs.push({ on, off, glow: gc, x, y, w, h, mode, seed: sc.signs.length * 17 + 3, letters, vertical });
      };
      sign('ラーメン', true, '#ff3f9e', '#ffe3f2', L1w - 1, Math.round(H * 0.36), 'steady');
      sign('ホテル', true, '#a96bff', '#efe2ff', 3, Math.round(H * 0.33), 'faulty');
      sign('カフェ', true, '#26dcff', '#dcfbff', W - R1w - 6, Math.round(H * 0.56), 'steady');
      {
        const sx = W - R1w + Math.round((R1w - 33) / 2);
        fgg.fillStyle = '#1a1533';
        fgg.fillRect(sx + 4, R1t - 4, 1, 4); fgg.fillRect(sx + 28, R1t - 4, 1, 4); fgg.fillRect(sx + 4, R1t - 2, 25, 1);
        sign('トウキョウ', false, '#ff5236', '#ffe0d4', sx, R1t - 13, 'chase');
      }
      sign('スシ', false, '#ffd23f', '#fff7d6', W - R1w - R2w + 4, R2t - 12, 'blink');
      // LED screen on the left building
      sc.screens.push({ x: Math.round(W * 0.012), y: Math.round(H * 0.6), w: Math.max(10, L1w - 8), h: 9, seed: 7, fg: true });

      return sc;
    }

    // ---------------- per-frame ----------------
    function drawStars(t) {
      const off = snap((t * 0.25) % W, scale);
      for (const s of S.stars) {
        let x = s.x - off; if (x < 0) x += W;
        const tw = 0.5 + 0.5 * Math.sin(t * s.sp + s.ph);
        const a = Math.min(1, s.base * (0.4 + 0.6 * tw) * (1 + A.high * 0.9));
        px(x, s.y, s.c, a);
        if (s.kind === 2 && tw > 0.5) {
          const b = a * 0.45;
          px(x - 1, s.y, s.c, b); px(x + 1, s.y, s.c, b); px(x, s.y - 1, s.c, b); px(x, s.y + 1, s.c, b);
        }
      }
      ctx.globalAlpha = 1;
    }

    function drawPlane(t) {
      const lt = (t + 25) % 85;
      const x = snap(W + 10 - lt * 7, scale);
      if (x < -10) return;
      const y = snap(H * 0.09 + lt * 0.12, scale);
      px(x, y, '#ff3a3a', 0.85);
      px(x + 3, y, '#4dff8a', 0.75);
      const s = t % 1.4;
      if (s < 0.07 || (s > 0.2 && s < 0.27)) { px(x + 1, y - 1, '#ffffff', 1); px(x + 1, y, '#ffffff', 0.5); }
      ctx.globalAlpha = 1;
    }

    function drawClouds(t) {
      for (const c of S.clouds) {
        const span = W + c.img.width;
        const x = ((c.x + t * c.sp) % span) - c.img.width;
        ctx.globalAlpha = c.a;
        ctx.drawImage(c.img, snap(x, scale), c.y);
      }
      ctx.globalAlpha = 1;
    }

    function drawAvi(t, far) {
      for (const a of S.avi) {
        if (!!a.far !== far) continue;
        const p = (t + a.ph) % 2;
        const k = p < 0.5 ? 1 : p < 0.8 ? 1 - (p - 0.5) / 0.3 : 0;
        if (k <= 0.02) continue;
        px(a.x, a.y, '#ff3030', k * (far ? 0.75 : 1));
        const g = k * 0.3;
        px(a.x - 1, a.y, '#ff5050', g); px(a.x + 1, a.y, '#ff5050', g); px(a.x, a.y - 1, '#ff5050', g);
      }
      ctx.globalAlpha = 1;
    }

    function drawWins(t) {
      for (const w of S.wins) {
        if (hash(w.s, Math.floor(t / w.per + (w.s % 97) / 97)) < 0.45 * (1 - A.beat * 0.85)) continue;
        ctx.fillStyle = w.c; ctx.fillRect(w.x, w.y, w.w, 1);
      }
    }

    function drawScreens(t, fgLayer) {
      const music = A.k > 0 && A.bass + A.mid + A.high > 0.08;
      for (const s of S.screens) {
        if (!!s.fg !== fgLayer) continue;
        if (music) { drawEq(s, t); continue; }
        const scene = Math.floor((t + s.seed) / 6) % 4;
        for (let x = 0; x < s.w; x++) for (let y = 0; y < s.h; y++) {
          let hue;
          if (scene === 0) hue = (x * 9 + t * 60 + s.seed * 10) % 360;
          else if (scene === 1) hue = (y * 25 + t * 90) % 360;
          else if (scene === 2) hue = ((x + y) * 12 - t * 80 + 720) % 360;
          else hue = 330 + 30 * Math.sin(x * 0.7 + t * 3);
          const lum = 45 + 15 * Math.sin(x * 0.9 + y * 1.3 + t * 2);
          ctx.fillStyle = `hsl(${hue | 0},85%,${lum | 0}%)`;
          ctx.fillRect(s.x + x, s.y + y, 1, 1);
        }
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(s.x, s.y + (Math.floor(t * 8) % s.h), s.w, 1);
        ctx.globalAlpha = 1;
      }
    }

    function drawEq(s, t) {
      ctx.fillStyle = '#0d0820'; ctx.fillRect(s.x, s.y, s.w, s.h);
      const step = Math.floor(t * 14);
      for (let x = 0; x < s.w; x++) {
        const u = s.w > 1 ? x / (s.w - 1) : 0;
        const v = u < 0.34 ? A.bass : u < 0.67 ? A.mid : A.high;
        const lvl = Math.min(1, v * (0.65 + 0.35 * hash(x + s.seed * 7, step)));
        const hgt = Math.round(lvl * s.h);
        for (let y = 0; y < hgt; y++) {
          const k = y / Math.max(1, s.h - 1);
          ctx.fillStyle = k > 0.75 ? '#ff4f9a' : k > 0.45 ? '#c46cff' : '#46d6ff';
          ctx.fillRect(s.x + x, s.y + s.h - 1 - y, 1, 1);
        }
      }
    }

    function drawTraffic(t) {
      const d = S.deck;
      // train: crosses every 50 s
      const tt = (t + 12) % 50;
      const TL = 64;
      const tx = snap(-TL + tt * 22, scale);
      if (tx < W) {
        ctx.fillStyle = '#c8ccd8'; ctx.fillRect(tx, d - 6, TL, 4);
        ctx.fillStyle = '#5fbf6a'; ctx.fillRect(tx, d - 3, TL, 1);
        ctx.fillStyle = '#4a4e66'; ctx.fillRect(tx, d - 6, TL, 1);
        for (let i = 0; i < TL; i += 2) {
          if (i % 16 === 15) { ctx.fillStyle = '#2a2c3c'; ctx.fillRect(tx + i, d - 5, 1, 2); continue; }
          ctx.fillStyle = '#fff2c8'; ctx.fillRect(tx + i, d - 5, 1, 1);
        }
        ctx.fillStyle = '#ffffff'; ctx.fillRect(tx + TL - 1, d - 4, 1, 1);
      }
      // cars
      for (const c of S.cars) {
        const span = W + 40;
        let x = (c.off + t * c.sp) % span - 20;
        if (c.lane === 0) x = W - x;
        x = snap(x, scale);
        ctx.fillStyle = '#0c0b18'; ctx.fillRect(x, d - 2, c.len, 2);
        if (c.lane === 0) { px(x, d - 2, '#fffbe6', 1); px(x - 1, d - 2, '#fff6d0', 0.5); px(x - 2, d - 2, '#fff6d0', 0.2); }
        else { px(x + c.len - 1, d - 2, '#ff3b30', 1); px(x + c.len, d - 2, '#ff3b30', 0.35); }
        ctx.globalAlpha = 1;
      }
    }

    function grabAbove() {
      const a = Math.max(0, 2 * WL - WB) * scale, b = WL * scale;
      grabG.drawImage(cv, 0, a, cv.width, b - a, 0, a, cv.width, b - a);
    }

    function drawWater(t) {
      grabAbove();
      const depth = WB - WL;
      for (let y = WL; y < WB; y++) {
        const d = y - WL, src = WL - 1 - d;
        if (src < 0) break;
        const amp = 0.3 + d * 0.06;
        const off = Math.round(Math.sin(t * 1.3 + d * 0.9) * amp + Math.sin(t * 0.6 - d * 0.35) * amp * 0.5);
        ctx.drawImage(grabC, 0, src * scale, W * scale, scale, off, y, W, 1);
      }
      for (let y = WL; y < WB; y++) {
        ctx.globalAlpha = 0.38 + (y - WL) / depth * 0.3;
        ctx.fillStyle = '#05061a';
        ctx.fillRect(0, y, W, 1);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#4a3a7a'; ctx.globalAlpha = 0.6; ctx.fillRect(0, WL, W, 1); ctx.globalAlpha = 1;
      const step = Math.floor(t * 6);
      // ripples
      for (let y = WL + 2; y < WB; y += 2) {
        const d = y - WL;
        const shift = Math.floor(t * (1 + d * 0.05) * 2);
        for (let x = 0; x < W; x += 2) {
          const r = hash((x + shift) >> 2, y * 31 + (step >> 2));
          if (r > 0.95) {
            ctx.globalAlpha = 0.25 + (r - 0.95) * 6;
            ctx.fillStyle = r > 0.985 ? '#e85fa8' : '#5a4aa0';
            ctx.fillRect(x, y, 2 + (d >> 4), 1);
          }
        }
      }
      // light columns under the tower and the moon
      const col = (cx, c1, c2, wid, k) => {
        for (let y = WL + 1; y < WB; y++) {
          const d = y - WL;
          const r = hash(y + cx * 3, step);
          if (r < 0.3) continue;
          const w = Math.round(1 + r * wid + d * 0.1);
          const x = Math.round(cx - w / 2 + (hash(y + 99, step + cx) - 0.5) * (2 + d * 0.15));
          ctx.globalAlpha = (0.2 + r * 0.5) * (1 - d / depth * 0.5) * k;
          ctx.fillStyle = r > 0.8 ? c1 : c2;
          ctx.fillRect(x, y, w, 1);
        }
      };
      col(S.tower.x, '#ffc08a', '#d9562a', 4 + A.bass * 3, Math.min(1.6, 1 + A.bass * 0.8));
      col(S.moon.x, '#fff1cf', '#b9a6e0', 3, 0.6 + A.bass * 0.3);
      ctx.globalAlpha = 1;
    }

    function drawBoat(t) {
      const b = S.boat;
      const span = W + b.w * 2 + 120;
      const x = snap(((t * 4.5 + 30) % span) - b.w - 60, scale);
      if (x > W || x < -b.w) return;
      const bob = Math.sin(t * 1.6) > 0.6 ? 1 : 0;
      ctx.drawImage(b.img, x, b.y - b.h + 3 + bob);
      const step = Math.floor(t * 5);
      for (let i = 0; i < 6; i++) {
        const y = b.y + 4 + i * 2;
        if (y >= WB) break;
        const r = hash(i * 13, step);
        ctx.globalAlpha = (0.45 - i * 0.06) * (0.5 + r * 0.5);
        ctx.fillStyle = i % 2 ? '#ff6a50' : '#ffcf7a';
        ctx.fillRect(x + 3 + Math.round(r * 4), y, b.w - 8 - Math.round(r * 6), 1);
      }
      ctx.globalAlpha = 1;
    }

    function signAlpha(s, t) {
      if (s.mode === 'faulty') {
        const k = Math.floor(t * 12);
        const burst = hash(s.seed, Math.floor(t / 3)) > 0.55;
        if (burst && hash(s.seed + 1, k) < 0.45) return 0.15;
        return 0.92 + 0.08 * Math.sin(t * 50);
      }
      if (s.mode === 'blink') return (t % 1.6) < 1.1 ? 1 : 0.1;
      return 0.94 + 0.06 * Math.sin(t * 37 + s.seed);
    }

    function drawSigns(t) {
      for (const s of S.signs) {
        let a = signAlpha(s, t);
        if (s.mode === 'chase') {
          const p = t % 12;
          ctx.globalAlpha = 1;
          ctx.drawImage(s.off, s.x, s.y);
          if (p < 3.5) {                                     // letters light one by one
            const n = Math.min(s.letters.length, Math.floor(p / 0.6) + 1);
            ctx.globalAlpha = 0.6; ctx.drawImage(s.glow, s.x - 5, s.y - 5);
            ctx.globalAlpha = 1;
            const cw = n * 6 + 1;
            ctx.drawImage(s.on, 0, 0, cw, s.h, s.x, s.y, cw, s.h);
            continue;
          }
          if (p > 9 && p < 11) a = (Math.floor(p * 4) % 2) ? 1 : 0.1;
        }
        ctx.globalAlpha = 1;
        ctx.drawImage(s.off, s.x, s.y);
        a = Math.max(a, A.beat * 0.95);
        if (a <= 0.12) continue;
        ctx.globalAlpha = Math.min(1, a * 0.85 + A.bass * 0.45);
        ctx.drawImage(s.glow, s.x - 5, s.y - 5);
        ctx.globalAlpha = a;
        ctx.drawImage(s.on, s.x, s.y);
      }
      ctx.globalAlpha = 1;
    }

    function drawLamps(t) {
      for (const l of S.lamps) {
        const f = (0.9 + 0.1 * Math.sin(t * 9 + l.x)) * (1 + A.bass * 0.5);
        ctx.globalAlpha = 0.3 * f; ctx.fillStyle = '#ffd89a';
        disc(ctx, l.x, l.y, 2.2);
        ctx.globalAlpha = 0.12 * f;
        disc(ctx, l.x, l.y + 1, 4);
      }
      ctx.globalAlpha = 1;
    }

    function render(t) {
      ctx.globalAlpha = 1;
      ctx.drawImage(S.sky, 0, 0);
      drawStars(t);
      const m = S.moon;
      ctx.globalAlpha = Math.min(1, 0.85 + A.bass * 0.4);
      ctx.drawImage(S.glow, m.x - S.glowR, m.y - S.glowR);
      ctx.globalAlpha = 1;
      ctx.drawImage(S.moonImg, m.x - m.r - 1, m.y - m.r - 1);
      drawPlane(t);
      drawClouds(t);
      const hg = A.bass * 0.4 + A.beat * 0.15;
      if (hg > 0.01) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.min(0.7, hg);
        ctx.fillStyle = hGrad;
        ctx.fillRect(0, Math.round(WL * 0.3), W, WL - Math.round(WL * 0.3));
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.drawImage(S.far, 0, 0);
      drawAvi(t, true);
      ctx.globalAlpha = Math.min(1, 0.75 + 0.1 * Math.sin(t * 0.8) + A.bass * 0.5);
      ctx.drawImage(S.towerGlow, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(S.towerImg, 0, 0);
      ctx.drawImage(S.mid, 0, 0);
      drawWins(t);
      drawScreens(t, false);
      drawAvi(t, false);
      const off = snap((t * 3) % SW, scale);
      ctx.globalAlpha = 0.5;
      ctx.drawImage(S.mist, -off, WL - 13);
      if (SW - off < W) ctx.drawImage(S.mist, SW - off, WL - 13);
      ctx.globalAlpha = 1;
      ctx.drawImage(S.bridge, 0, 0);
      drawTraffic(t);
      drawWater(t);
      drawBoat(t);
      ctx.drawImage(S.fg, 0, 0);
      drawScreens(t, true);
      drawSigns(t);
      drawLamps(t);
    }

    function resize(w, h, s) {
      W = w; H = h; scale = s;
      WL = Math.round(H * 0.66);
      WB = H - Math.max(12, Math.round(H * 0.065));
      SW = Math.ceil((W * 2) / 32) * 32;
      [grabC, grabG] = layer(W * scale, WL * scale);
      hGrad = ctx.createLinearGradient(0, Math.round(WL * 0.3), 0, WL);
      hGrad.addColorStop(0, 'rgba(255,60,150,0)');
      hGrad.addColorStop(0.7, 'rgba(255,60,150,0.55)');
      hGrad.addColorStop(1, 'rgba(255,110,170,0.9)');
      S = build();
    }

    return { resize, render };
  }

  PXW.register('tokyo', createTokyo);
})();
