// Pixel-art rooftop night, looking down from high above a dark city:
// an original hero (messy white hair, black hooded jacket, red scarf, a mask
// tied behind his head) sits on the edge of a roof with his back to us,
// watching the city lights far below.
// The city is a little 3D model (boxes on a street grid) projected with a
// camera looking 27 degrees down and rasterized straight into pixels, so the
// buildings get real perspective while staying crisp pixel art.
// Music: city lights pulse with the bass, extra windows light up on beats, a red
// aura flashes around the hero and his eye glows; the scarf whips harder.
(() => {
  'use strict';
  const { rng, hash, layer } = PXW.util;

  const C = {
    JK: '#16141b', JK2: '#0f0e13', JKF: '#09080c', HOOD: '#1f1c25', PN: '#141218', SK: '#d6bdb3',
    SKS: '#9a7f77', HR: '#e6e4ee', HRM: '#c4c0d2', HRS: '#a9a5bb', HRD: '#6f6a84', MK: '#f2f0f5', MKS: '#b9b4c6',
    STRAP: '#0b0a0e', RED: '#c3182b', SC: '#b5212c', SC2: '#7d1620',
  };

  function createRooftop(cv, ctx) {
    let W, H, D, LY, HX, HY, F, scale = 1, S, lastT = 0, wind = 0;
    const HERO_FRAMES = 12;
    const A = PXW.audio;
    const u = (v) => Math.round(v * D);
    const CAM_Y = 320, PITCH = 27 * Math.PI / 180, cs = Math.cos(PITCH), sn = Math.sin(PITCH);

    // world (x right, y up, z forward; metres) -> screen [x, y, depth]
    function proj(x, y, z) {
      const ry = y - CAM_Y;
      const cz = -ry * sn + z * cs, cy = ry * cs + z * sn;
      return [W / 2 + (x / cz) * F, H / 2 - (cy / cz) * F, cz];
    }

    // ---------------- static build ----------------
    function build() {
      const R = rng(9241);
      const sc = {};
      const N = W * H;
      const data = new Uint8ClampedArray(N * 4), lights = new Uint8ClampedArray(N * 4);
      const ids = new Int32Array(N);
      const HAZE = [26, 25, 34];
      const fogK = (cz) => Math.min(0.85, 1 - Math.exp(-cz / 2100));
      const fog = (c, f) => [c[0] + (HAZE[0] - c[0]) * f, c[1] + (HAZE[1] - c[1]) * f, c[2] + (HAZE[2] - c[2]) * f];
      const set = (i, c) => { const k = i * 4; data[k] = c[0]; data[k + 1] = c[1]; data[k + 2] = c[2]; data[k + 3] = 255; };
      const glow = (i, c, a) => { const k = i * 4; lights[k] = Math.max(lights[k], c[0] * a); lights[k + 1] = Math.max(lights[k + 1], c[1] * a); lights[k + 2] = Math.max(lights[k + 2], c[2] * a); lights[k + 3] = 255; };

      function fillPoly(P, col, id) {
        let minY = Infinity, maxY = -Infinity;
        for (const p of P) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
        const y0 = Math.max(0, Math.ceil(minY - 0.5)), y1 = Math.min(H - 1, Math.floor(maxY - 0.5));
        for (let y = y0; y <= y1; y++) {
          const ys = y + 0.5;
          let xa = Infinity, xb = -Infinity;
          for (let i = 0; i < P.length; i++) {
            const a = P[i], b = P[(i + 1) % P.length];
            if ((a[1] <= ys && b[1] > ys) || (b[1] <= ys && a[1] > ys)) {
              const x = a[0] + ((ys - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
              if (x < xa) xa = x; if (x > xb) xb = x;
            }
          }
          if (xa > xb) continue;
          const s = Math.max(0, Math.round(xa)), e = Math.min(W - 1, Math.round(xb) - 1);
          for (let x = s; x <= e; x++) { const i = y * W + x; set(i, col); ids[i] = id; }
        }
      }
      function line(a, b, col, id) {
        let x0 = Math.round(a[0]), y0 = Math.round(a[1]);
        const x1 = Math.round(b[0]), y1 = Math.round(b[1]);
        const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
        let err = dx + dy;
        for (let n = 0; n < 4000; n++) {
          if (x0 >= 0 && y0 >= 0 && x0 < W && y0 < H) { const i = y0 * W + x0; if (id < 0 || ids[i] === id) set(i, col); }
          if (x0 === x1 && y0 === y1) break;
          const e2 = 2 * err;
          if (e2 >= dy) { err += dy; x0 += sx; }
          if (e2 <= dx) { err += dx; y0 += sy; }
        }
      }

      // sky band above the horizon, ground below
      const hz = H / 2 - Math.tan(PITCH) * F;
      for (let y = 0; y < H; y++) {
        let c;
        if (y < hz) { const k = Math.max(0, Math.min(1, y / Math.max(1, hz))); c = [6 + k * 22, 6 + k * 18, 11 + k * 24]; }
        else c = fog([5, 5, 8], fogK(CAM_Y / Math.max(0.02, Math.tan(Math.atan((y - H / 2) / F) + PITCH))));
        for (let x = 0; x < W; x++) set(y * W + x, c);
      }
      sc.stars = [];
      for (let i = 0; i < Math.round(W * Math.max(0, hz) / 260); i++) sc.stars.push({ x: Math.floor(R() * W), y: Math.floor(R() * hz * 0.85), b: 0.2 + R() * 0.4, ph: R() * 6.28, sp: 0.6 + R() * 2 });

      // street grid
      const BLK = 70, ST = 22, PIT = BLK + ST, Z0 = 90, ROWS = 30;
      const xr = (z) => (W / 2 / F) * (z * cs + CAM_Y * sn) + 150;
      sc.streets = [];
      for (let gz = 0; gz <= ROWS; gz++) {                      // streets across (along x)
        const z = Z0 + gz * PIT - ST / 2, r = xr(z);
        const a = proj(-r, 0, z), b = proj(r, 0, z), f = fogK(a[2]);
        line(a, b, fog([22, 21, 28], f), -1);
        sc.streets.push({ ax: -r, az: z, bx: r, bz: z, f });
        for (let x = -r; x < r; x += 30) {
          const p = proj(x + (gz % 2) * 15, 0, z - ST * 0.35), i = Math.round(p[1]) * W + Math.round(p[0]);
          if (p[0] >= 0 && p[0] < W && p[1] >= 0 && p[1] < H) { const c = fog([240, 170, 95], f * 0.8); set(i, c); glow(i, c, 0.9 * (1 - f)); }
        }
      }
      const zEnd = Z0 + ROWS * PIT, rEnd = xr(zEnd);
      for (let gx = -Math.ceil(rEnd / PIT); gx <= Math.ceil(rEnd / PIT); gx++) {   // streets going away (along z)
        const x = gx * PIT + BLK / 2 + ST / 2;
        const a = proj(x, 0, Z0 - ST), b = proj(x, 0, zEnd);
        line(a, b, fog([22, 21, 28], 0.3), -1);
        sc.streets.push({ ax: x, az: Z0 - ST, bx: x, bz: zEnd, f: 0.3 });
        for (let z = Z0; z < zEnd; z += 34) {
          const p = proj(x - ST * 0.35, 0, z), f = fogK(p[2]);
          if (p[0] < 0 || p[0] >= W || p[1] < 0 || p[1] >= H) continue;
          const i = Math.round(p[1]) * W + Math.round(p[0]), c = fog([240, 170, 95], f * 0.8);
          set(i, c); glow(i, c, 0.9 * (1 - f));
        }
      }

      // buildings
      const bl = [];
      for (let gz = 0; gz < ROWS; gz++) {
        const bz0 = Z0 + gz * PIT, r = xr(bz0 + BLK);
        for (let gx = -Math.ceil(r / PIT); gx <= Math.ceil(r / PIT); gx++) {
          const bx0 = gx * PIT - BLK / 2;
          const nx = 1 + (R() < 0.55 ? 1 : 0) + (R() < 0.25 ? 1 : 0), nz = R() < 0.5 ? 1 : 2;
          for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
            if (R() < 0.07) continue;
            const lw = BLK / nx, ld = BLK / nz;
            const x0 = bx0 + i * lw + 1 + R() * 4, x1 = bx0 + (i + 1) * lw - 1 - R() * 4;
            const z0 = bz0 + j * ld + 1 + R() * 4, z1 = bz0 + (j + 1) * ld - 1 - R() * 4;
            let h = 14 + Math.pow(R(), 2.2) * 110;
            const centre = Math.exp(-Math.pow((bx0 - 120) / 700, 2) - Math.pow((bz0 - 1100) / 900, 2));
            if (R() < 0.08 + centre * 0.25) h += 70 + R() * 130 * (0.5 + centre);
            bl.push({ x0, x1, z0, z1, h: Math.min(275, h), d: proj((x0 + x1) / 2, h / 2, (z0 + z1) / 2)[2] });
          }
        }
      }
      bl.sort((a, b) => b.d - a.d);
      const PALS = [[[226, 232, 246], [240, 238, 230]], [[245, 206, 140], [236, 186, 118]], [[226, 232, 246], [245, 206, 140], [160, 186, 222]]];
      sc.avi = []; sc.flash = []; sc.wins = [];
      bl.forEach((b, k) => {
        const id = k + 1, f = fogK(b.d), t = (R() - 0.5) * 6;
        const roofC = fog([27 + t, 27 + t, 33 + t], f), frontC = fog([13 + t, 13 + t, 18 + t], f), sideC = fog([9 + t, 9 + t, 13 + t], f);
        const edgeC = fog([52, 52, 64], f), roofEdge = fog([78, 78, 92], f);
        const pal = PALS[R() < 0.72 ? 0 : R() < 0.5 ? 1 : 2];
        const style = R(), p = style < 0.35 ? 0.012 : 0.035 + R() * 0.15;
        const ppm = F / b.d;                                    // pixels per metre here
        const fs = Math.max(3.6, 1.5 / ppm), cstep = Math.max(3.4, 1.5 / ppm);
        const ww = Math.max(1, Math.round(ppm * 1.4)), wh = Math.max(1, Math.round(ppm * 1.1));
        const winA = 1 - f * 0.75;
        const face = (pts, col, wall) => {                       // wall: (s, y) -> world point, plus width
          fillPoly(pts.map((q) => proj(...q)), col, id);
          if (!wall) return;
          for (let y = fs * 0.75; y < b.h - 1.5; y += fs) {
            const band = style > 0.93 ? R() < 0.4 : true;
            for (let s = cstep * 0.5; s < wall.len; s += cstep) {
              const r = R();
              const on = style > 0.93 ? band && r < 0.75 : r < p;
              const q = proj(...wall.at(s, y));
              const x = Math.round(q[0]), yy = Math.round(q[1]);
              if (x < 0 || yy < 0 || x >= W || yy >= H) continue;
              if (on) {
                const c0 = pal[Math.floor(R() * pal.length)], a = (0.55 + R() * 0.45) * winA;
                const c = [col[0] + (c0[0] - col[0]) * a, col[1] + (c0[1] - col[1]) * a, col[2] + (c0[2] - col[2]) * a];
                if (R() < 0.06) { sc.wins.push({ x, y: yy, w: ww, h: wh, c: `rgb(${c.map(Math.round)})`, id, s: Math.floor(R() * 1e6), per: 2 + R() * 9 }); continue; }
                for (let dy = 0; dy < wh; dy++) for (let dx = 0; dx < ww; dx++) {
                  const X = x + dx, Y = yy + dy;
                  if (X < W && Y < H && ids[Y * W + X] === id) { set(Y * W + X, c); glow(Y * W + X, c0, a * 0.55); }
                }
              } else if (r < p + 0.035) sc.flash.push({ x, y: yy, w: ww, h: wh, id, c: `rgb(${pal[0].join(',')})`, s: Math.floor(R() * 1e6), a: winA });
            }
          }
        };
        const { x0, x1, z0, z1, h } = b;
        if (x0 > 0) face([[x0, 0, z0], [x0, 0, z1], [x0, h, z1], [x0, h, z0]], sideC, { len: z1 - z0, at: (s, y) => [x0, y, z0 + s] });
        if (x1 < 0) face([[x1, 0, z0], [x1, 0, z1], [x1, h, z1], [x1, h, z0]], sideC, { len: z1 - z0, at: (s, y) => [x1, y, z0 + s] });
        face([[x0, 0, z0], [x1, 0, z0], [x1, h, z0], [x0, h, z0]], frontC, { len: x1 - x0, at: (s, y) => [x0 + s, y, z0] });
        const roof = [[x0, h, z0], [x1, h, z0], [x1, h, z1], [x0, h, z1]].map((q) => proj(...q));
        fillPoly(roof, roofC, id);
        // edges: roof outline bright, front vertical corners subtle
        for (let i = 0; i < 4; i++) line(roof[i], roof[(i + 1) % 4], roofEdge, -1);
        line(proj(x0, 0, z0), proj(x0, h, z0), edgeC, id);
        line(proj(x1, 0, z0), proj(x1, h, z0), edgeC, id);
        // roof clutter and antennas
        if (ppm > 0.25 && R() < 0.6) {
          const q = proj(x0 + (x1 - x0) * (0.2 + R() * 0.6), h + 2, z0 + (z1 - z0) * (0.2 + R() * 0.6));
          const i = Math.round(q[1]) * W + Math.round(q[0]);
          if (q[0] >= 0 && q[0] < W && q[1] >= 0 && q[1] < H) set(i, fog([40, 40, 48], f));
        }
        if (h > 150 && R() < 0.8) {
          const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, ah = 10 + R() * 22;
          const a = proj(cx, h, cz), t2 = proj(cx, h + ah, cz);
          line(a, t2, fog([30, 30, 38], f), -1);
          sc.avi.push({ x: Math.round(t2[0]), y: Math.round(t2[1]) - 1, ph: R() * 2, f });
        }
        if (h > 120 && style > 0.5 && R() < 0.5) {           // lit crown band
          const c0 = R() < 0.5 ? [200, 225, 255] : [255, 215, 160];
          const a = proj(x0, h - 1.2, z0), b2 = proj(x1, h - 1.2, z0);
          line(a, b2, fog(c0, f * 0.8), id);
        }
      });

      // static image + glow
      const [c, g] = layer(W, H);
      g.putImageData(new ImageData(data, W, H), 0, 0);
      const [lc, lg] = layer(W, H);
      lg.putImageData(new ImageData(lights, W, H), 0, 0);
      const [gc, gg] = layer(W, H);                       // blurred lights, reused for the bass pulse
      gg.filter = `blur(${(0.8 * D).toFixed(1)}px)`; gg.drawImage(lc, 0, 0);
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.45; g.drawImage(gc, 0, 0);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      // haze toward the horizon
      const hg = g.createLinearGradient(0, Math.max(0, hz - u(4)), 0, hz + H * 0.3);
      hg.addColorStop(0, 'rgba(40,36,50,0.75)'); hg.addColorStop(1, 'rgba(40,36,50,0)');
      g.fillStyle = hg; g.fillRect(0, 0, W, H);
      sc.city = c; sc.glow = gc; sc.ids = ids;
      sc.hz = hz;

      // cars on visible streets
      sc.cars = [];
      for (let i = 0; i < 520; i++) {
        const s = sc.streets[Math.floor(R() * sc.streets.length)];
        sc.cars.push({ s, off: R(), sp: (8 + R() * 10) / Math.hypot(s.bx - s.ax, s.bz - s.az), dir: R() < 0.5 ? 1 : -1, side: R() < 0.5 ? -1 : 1 });
      }

      // low fog banks drifting between the towers
      sc.fogs = [];
      for (let i = 0; i < 3; i++) {
        const fw = W * 2, fh = Math.round(H * (0.12 + i * 0.05));
        const [fc, fg2] = layer(fw, fh);
        const img = fg2.createImageData(fw, fh), d = img.data;
        const nz = PXW.util.makeNoise(50 + i, fw);
        for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
          const v = PXW.util.fbm(nz, x, y * 2.2, 32) * Math.sin(Math.PI * y / fh);
          const a = Math.floor(Math.max(0, v - 0.35) * 4 / 0.4 + PXW.util.bayer(x, y) * 0.999) / 4;
          if (a <= 0) continue;
          const k = (y * fw + x) * 4;
          d[k] = 78; d[k + 1] = 75; d[k + 2] = 92; d[k + 3] = Math.min(1, a) * (115 - i * 20);
        }
        fg2.putImageData(img, 0, 0);
        sc.fogs.push({ img: fc, y: Math.round(H * (0.18 + i * 0.2)), sp: (3 + i * 2.5) * D, w: fw });
      }
      sc.roof = buildRoof();
      sc.hero = buildHero();
      {
        const [vc, vg] = layer(W, H);
        const rg = vg.createRadialGradient(W * 0.5, H * 0.5, H * 0.35, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
        rg.addColorStop(0, 'rgba(0,0,0,0)'); rg.addColorStop(1, 'rgba(0,0,0,0.5)');
        vg.fillStyle = rg; vg.fillRect(0, 0, W, H);
        sc.vignette = vc;
      }
      return sc;
    }

    // our roof: the corner of a parapet on the right with a short railing
    function buildRoof() {
      const [c, g] = layer(W, H);
      const x0 = Math.round(W * 0.5);
      g.fillStyle = '#0b0b0f'; g.fillRect(x0, LY + u(5), W - x0, H - LY - u(5));       // roof floor
      for (let y = LY + u(5); y < H; y++) for (let x = x0; x < W; x++) {
        const r = hash(x * 3, y * 7);
        if (r > 0.93) { g.fillStyle = r > 0.985 ? '#1d1d24' : '#121217'; g.fillRect(x, y, 1, 1); }
      }
      g.fillStyle = '#17171d'; g.fillRect(x0, LY + u(2), W - x0, u(3));                  // inner face
      g.fillStyle = '#2f2f38'; g.fillRect(x0, LY, W - x0, u(2));                          // top
      g.fillStyle = '#4d4d58'; g.fillRect(x0, LY, W - x0, 1);
      g.fillStyle = '#5d5d6a'; g.fillRect(x0, LY, 1, u(5));                              // corner
      g.fillStyle = '#08080b'; g.fillRect(x0 - 1, LY, 1, H - LY);
      // railing on the parapet, left of the hero
      const rx1 = HX - u(22), top = LY - u(11);
      g.fillStyle = '#4a4a56';
      for (let x = x0 + u(2); x <= rx1; x += u(7)) g.fillRect(x, top, 1, LY - top);
      g.fillRect(x0 + u(2), top, rx1 - x0 - u(2) + 1, 1);
      g.fillStyle = '#34343e'; g.fillRect(x0 + u(2), top + u(5), rx1 - x0 - u(2) + 1, 1);
      g.fillStyle = '#8a8a99'; g.fillRect(x0 + u(2), top, rx1 - x0 - u(2) + 1, 1);
      return c;
    }

    // The hero from behind, drawn from shapes, hardened to pixels, rim-lit by the city below, outlined.
    // Built as HERO_FRAMES frames: the hair locks sway through one wind cycle.
    function buildHero() {
      const K = 1.45 * D;
      const HW = Math.round(56 * K), HH = Math.round(86 * K), OX = 28 * K, OY = 78 * K;
      const hx = HX - Math.round(OX), hy = HY - Math.round(OY);
      const G = (x, y) => ({ x: hx + Math.round(OX + x * K), y: hy + Math.round(OY + y * K) });
      const frames = [];
      for (let f = 0; f < HERO_FRAMES; f++) frames.push(heroFrame(f / HERO_FRAMES * 6.2832, K, HW, HH, OX, OY));
      return { frames, x: hx, y: hy, K, neck: G(-6, -48.5) };
    }

    function heroFrame(ph, K, HW, HH, OX, OY) {
      const [c, g] = layer(HW, HH);
      const P = (x, y) => [OX + x * K, OY + y * K];
      const poly = (pts, col) => {
        g.fillStyle = col; g.beginPath();
        pts.forEach(([x, y], i) => { const [a, b] = P(x, y); if (i) g.lineTo(a, b); else g.moveTo(a, b); });
        g.closePath(); g.fill();
      };
      const ell = (x, y, rx, ry, col) => { const [a, b] = P(x, y); g.fillStyle = col; g.beginPath(); g.ellipse(a, b, rx * K, ry * K, 0, 0, 6.2832); g.fill(); };
      const limb = (x1, y1, x2, y2, w1, w2, col) => {
        const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
        poly([[x1 + nx * w1 / 2, y1 + ny * w1 / 2], [x2 + nx * w2 / 2, y2 + ny * w2 / 2],
              [x2 - nx * w2 / 2, y2 - ny * w2 / 2], [x1 - nx * w1 / 2, y1 - ny * w1 / 2]], col);
        ell(x1, y1, w1 / 2, w1 / 2, col); ell(x2, y2, w2 / 2, w2 / 2, col);
      };
      const line = (x1, y1, x2, y2, col, w = 0.6) => {
        const [a, b] = P(x1, y1), [e, f] = P(x2, y2);
        g.strokeStyle = col; g.lineWidth = Math.max(1, w * K); g.lineCap = 'round';
        g.beginPath(); g.moveTo(a, b); g.lineTo(e, f); g.stroke();
      };

      // coat on the ledge, seat
      poly([[-14, -5], [-18, 1], [18, 1], [14, -5]], C.JK2);
      ell(0, -3, 13, 4.5, C.PN);
      // arms: left hand on the ledge, right arm forward on his knee
      limb(-13.5, -40, -18.5, -22, 7.5, 6.5, C.JK); limb(-18.5, -22, -19.5, -4, 6.5, 5.5, C.JK);
      ell(-20, -1.6, 2.7, 1.7, C.SK);
      limb(13, -40, 17, -24, 7.5, 6.5, C.JK); limb(17, -24, 15.5, -16, 6.5, 5, C.JK2);
      // back
      poly([[-13, -2], [-15, -14], [-16, -27], [-15, -37], [-11, -44], [-5, -47], [1, -48], [7, -46.5],
            [12, -43], [15, -36], [15.5, -26], [14.5, -14], [13, -2]], C.JK);
      line(0, -42, -0.5, -6, C.JKF, 0.7);
      line(-9, -36, -6, -27, C.JKF); line(8, -36, 6, -28, C.JKF); line(-11, -14, -7, -9, C.JKF); line(10, -15, 7, -9, C.JKF);
      line(-15.5, -30, -17, -26, C.JKF); line(15.2, -31, 16.8, -27, C.JKF);
      // hood, down
      poly([[-9, -46], [-10, -41], [-6, -37.5], [1, -36.5], [7, -38], [10, -42], [9, -46]], C.HOOD);
      line(-6.5, -41.5, 6.5, -41, C.JKF); line(-3, -38.5, 3, -38.3, C.JKF, 0.5);
      // scarf, neck, head
      ell(0.5, -48, 7.5, 2.8, C.SC); line(-5, -48.5, 5.5, -47.6, C.SC2, 0.6);
      limb(0, -49, 0.5, -52.5, 5, 5, C.SKS);
      ell(1, -59, 8, 9, C.SK);
      // hair: shadow locks underneath, a mid-tone mass, then light locks on top that stream left in the wind
      const lean = Math.sin(ph) * 1.2;
      // one lock: root inside the hair, bends with the wind, tapers to a point
      const lock = (rx, ry, a, len, w, i, col) => {
        const s = Math.sin(ph - i * 0.9), a2 = a + s * 0.62, L = len * (1 + 0.08 * Math.sin(ph * 2 - i * 1.3));
        const dx = Math.cos(a), dy = Math.sin(a), ex = Math.cos(a2), ey = Math.sin(a2);
        const mx = rx + dx * L * 0.5, my = ry + dy * L * 0.5, tx = mx + ex * L * 0.5, ty = my + ey * L * 0.5;
        const nx = -(dy + ey) / 2, ny = (dx + ex) / 2;
        poly([[rx - dy * w / 2, ry + dx * w / 2], [mx + nx * w * 0.36, my + ny * w * 0.36], [tx, ty],
              [mx - nx * w * 0.36, my - ny * w * 0.36], [rx + dy * w / 2, ry - dx * w / 2]], col);
      };
      const LEFT = Math.PI;
      lock(-5, -62, LEFT - 0.12, 10, 4, 10, C.HRS);
      lock(-4, -56, LEFT - 0.6, 8.5, 3.8, 11, C.HRS);
      lock(-0.5, -54, LEFT - 1.0, 6.5, 3.4, 12, C.HRS);
      lock(4, -54, LEFT - 1.25, 5.5, 3.2, 13, C.HRS);
      lock(8, -56, 1.35, 4, 3, 14, C.HRS);
      poly([[-8, -56], [-9, -61], [-8.3 + lean * 0.5, -66], [-4 + lean, -69.5], [1 + lean, -70.5], [6 + lean, -69.5],
            [9.5 + lean * 0.5, -66], [10, -61], [9, -56], [7, -52.5], [4, -51], [1, -51.5], [-2, -51], [-5, -52]], C.HRM);
      // the mask: its edge on the left of his face (he looks down-left); the hair blows over it
      poly([[-7.3, -63], [-9.8, -61], [-10.4, -57.5], [-9.6, -54.5], [-7.5, -53.5], [-6.8, -58]], C.MK);
      poly([[-7.3, -63], [-8.2, -62.4], [-8, -54], [-7.5, -53.5], [-6.8, -58]], C.MKS);
      lock(9, -65, LEFT + 0.15, 9, 3.6, 0, C.HR);
      lock(8, -59, LEFT - 0.15, 10, 3.6, 1, C.HR);
      lock(5 + lean, -68.5, LEFT + 0.1, 15, 4, 2, C.HR);
      lock(3 + lean, -69.5, LEFT + 0.35, 11, 3.6, 8, C.HR);
      lock(3, -65.5, LEFT + 0.05, 16.5, 4.2, 3, C.HR);
      lock(5, -62, LEFT - 0.05, 18, 4, 4, C.HR);
      lock(1, -58.5, LEFT - 0.35, 14, 3.8, 5, C.HR);
      lock(6, -55.5, LEFT - 0.7, 9, 3.4, 6, C.HR);
      lock(1.5, -54.5, LEFT - 1.0, 5.5, 3, 7, C.HR);

      // harden, light from the city (below / sides), outline
      const img = g.getImageData(0, 0, HW, HH), d = img.data;
      const solid = new Uint8Array(HW * HH);
      for (let i = 0; i < HW * HH; i++) {
        if (d[i * 4 + 3] >= 110) { d[i * 4 + 3] = 255; solid[i] = 1; } else d[i * 4 + 3] = 0;
      }
      const at = (x, y) => (x >= 0 && y >= 0 && x < HW && y < HH ? solid[y * HW + x] : 0);
      const mix = (i, r, gg, b, k) => { d[i] += (r - d[i]) * k; d[i + 1] += (gg - d[i + 1]) * k; d[i + 2] += (b - d[i + 2]) * k; };
      for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
        if (!solid[y * HW + x]) continue;
        const i = (y * HW + x) * 4;
        if (!at(x - 1, y) || !at(x + 1, y)) mix(i, 175, 185, 210, 0.38);
        else if (!at(x - 2, y) || !at(x + 2, y)) mix(i, 175, 185, 210, 0.12);
        if (!at(x, y - 1)) mix(i, 150, 155, 175, 0.18);
      }
      for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
        if (solid[y * HW + x]) continue;
        if (at(x + 1, y) || at(x - 1, y) || at(x, y + 1) || at(x, y - 1)) { const i = (y * HW + x) * 4; d[i] = 4; d[i + 1] = 4; d[i + 2] = 6; d[i + 3] = 255; }
      }
      g.putImageData(img, 0, 0);

      const filled = (x, y) => x >= 0 && y >= 0 && x < HW && y < HH && d[(y * HW + x) * 4 + 3] > 0;
      const ring1 = [], ring2 = [];
      for (let y = -3; y < HH + 3; y++) for (let x = -3; x < HW + 3; x++) {
        if (filled(x, y)) continue;
        if (filled(x + 1, y) || filled(x - 1, y) || filled(x, y + 1) || filled(x, y - 1)) ring1.push([x, y]);
        else if (filled(x + 2, y) || filled(x - 2, y) || filled(x, y + 2) || filled(x, y - 2) ||
                 filled(x + 1, y + 1) || filled(x - 1, y - 1) || filled(x + 1, y - 1) || filled(x - 1, y + 1)) ring2.push([x, y]);
      }
      return { img: c, ring1, ring2 };
    }

    // ---------------- per-frame drawing ----------------
    function render(t) {
      const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
      wind += dt * (1 + A.bass * 4);
      ctx.globalAlpha = 1;
      ctx.drawImage(S.city, 0, 0);

      for (const s of S.stars) {
        ctx.globalAlpha = s.b * (0.5 + 0.5 * Math.sin(t * s.sp + s.ph)) * (1 + A.high * 0.8);
        ctx.fillStyle = '#d8dbe8'; ctx.fillRect(s.x, s.y, 1, 1);
      }
      // windows switching on and off
      const ids = S.ids;
      for (const w of S.wins) {
        if (hash(w.s, Math.floor(t / w.per + (w.s % 97) / 97)) < 0.4) continue;
        if (ids[w.y * W + w.x] !== w.id) continue;
        ctx.globalAlpha = 1; ctx.fillStyle = w.c; ctx.fillRect(w.x, w.y, w.w, w.h);
      }
      // bass: the city lights swell; beats light extra windows
      if (A.bass > 0.02) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.min(1, A.bass * 0.55 + A.beat * 0.25);
        ctx.drawImage(S.glow, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
      }
      if (A.beat > 0.05) {
        const k = Math.floor(t - A.since);
        for (const w of S.flash) {
          if (hash(w.s, k) > 0.45 || ids[w.y * W + w.x] !== w.id) continue;
          ctx.globalAlpha = A.beat * w.a; ctx.fillStyle = w.c; ctx.fillRect(w.x, w.y, w.w, w.h);
        }
      }
      // aviation lights
      ctx.fillStyle = '#ff3030';
      for (const a of S.avi) {
        const p = (t + a.ph) % 2;
        const k = p < 0.5 ? 1 : p < 0.8 ? 1 - (p - 0.5) / 0.3 : 0;
        if (k <= 0.02) continue;
        ctx.globalAlpha = k * (1 - a.f * 0.7); ctx.fillRect(a.x, a.y, 1, 1);
      }
      // cars, only where the street is not hidden by a building
      for (const c of S.cars) {
        const s = c.s;
        let k = (c.off + t * c.sp * c.dir) % 1; if (k < 0) k += 1;
        const across = s.az === s.bz;
        const x = s.ax + (s.bx - s.ax) * k + (across ? 0 : c.side * 3.5);
        const z = s.az + (s.bz - s.az) * k + (across ? c.side * 3.5 : 0);
        const p = proj(x, 0, z);
        const X = Math.round(p[0]), Y = Math.round(p[1]);
        if (X < 0 || Y < 0 || X >= W || Y >= H || ids[Y * W + X] !== 0) continue;
        const head = across ? (c.dir > 0) === (c.side > 0) : c.dir < 0;
        ctx.globalAlpha = 0.9 * (1 - Math.min(0.8, p[2] / 2600));
        ctx.fillStyle = head ? '#fff3d8' : '#ff3b30';
        ctx.fillRect(X, Y, 1, 1);
      }
      ctx.globalAlpha = 1;

      for (const f of S.fogs) {
        const off = PXW.util.snap((t * f.sp) % f.w, scale);
        ctx.drawImage(f.img, -off, f.y);
        if (f.w - off < W) ctx.drawImage(f.img, f.w - off, f.y);
      }
      drawHeli(t);
      ctx.drawImage(S.roof, 0, 0);
      drawHero(t);
      ctx.drawImage(S.vignette, 0, 0);
    }

    // a helicopter crossing every ~55 s, blinking, with a searchlight on the city
    function drawHeli(t) {
      const lt = (t + 20) % 55, dur = 30;
      if (lt > dur) return;
      const k = lt / dur;
      const x = PXW.util.snap(-u(20) + k * (W + u(40)), scale), y = PXW.util.snap(H * (0.14 + 0.05 * Math.sin(k * 3)), scale);
      // searchlight cone
      const sx = x + Math.sin(t * 0.7) * u(30), sy = y + H * 0.45;
      ctx.globalAlpha = 0.07; ctx.fillStyle = '#dfe8ff';
      ctx.beginPath(); ctx.moveTo(x, y + 1); ctx.lineTo(sx - u(9), sy); ctx.lineTo(sx + u(9), sy); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 0.12; ctx.beginPath(); ctx.ellipse(sx, sy, u(9), u(3), 0, 0, 6.2832); ctx.fill();
      // body
      ctx.globalAlpha = 1; ctx.fillStyle = '#121218';
      ctx.fillRect(x - u(2), y - 1, u(4), Math.max(2, u(1.5))); ctx.fillRect(x - u(5), y - 1, u(3), 1);
      const rot = Math.floor(t * 18) % 2;
      ctx.fillStyle = '#2a2a33'; ctx.fillRect(x - u(rot ? 4 : 2), y - 2, u(rot ? 8 : 4), 1);
      if (t % 1 < 0.15) { ctx.fillStyle = '#ff3030'; ctx.fillRect(x - u(5), y - 1, 1, 1); }
      if ((t + 0.5) % 1.3 < 0.08) { ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y + 1, 1, 1); }
      ctx.globalAlpha = 1;
    }

    function drawHero(t) {
      const h = S.hero, K = h.K;
      // hair frame from the wind (wind runs faster with the bass)
      const fr = h.frames[Math.floor(wind * HERO_FRAMES * 0.38) % HERO_FRAMES];
      if (A.beat > 0.04) {
        ctx.fillStyle = '#ff2236';
        ctx.globalAlpha = A.beat * 0.75;
        for (const [x, y] of fr.ring1) ctx.fillRect(h.x + x, h.y + y, 1, 1);
        ctx.globalAlpha = A.beat * 0.3;
        for (const [x, y] of fr.ring2) ctx.fillRect(h.x + x, h.y + y, 1, 1);
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(fr.img, h.x, h.y);
      // scarf tails blowing to the left
      const n = h.neck, amp = (1 + Math.min(2.5, A.bass * 2.2)) * K, th = Math.max(2, Math.round(1.6 * K));
      for (let tail = 0; tail < 2; tail++) {
        const len = Math.round((tail ? 13 : 18) * K);
        for (let i = 1; i <= len; i++) {
          const k = i / len;
          const y = n.y + tail * Math.round(2 * K) + Math.round(Math.sin(t * 5 + wind * 0.6 - (i / K) * 0.5 + tail * 1.3) * amp * 1.4 * k + k * 3 * K);
          ctx.fillStyle = '#050407'; ctx.fillRect(n.x - i, y + th - (tail ? 1 : 0), 1, 1);
          ctx.fillStyle = tail ? C.SC2 : (Math.floor(i / K) % 4 ? C.SC : '#951b25');
          ctx.fillRect(n.x - i, y, 1, tail ? th - 1 : th);
        }
      }
      ctx.globalAlpha = 1;
    }

    function resize(w, h, s) {
      W = w; H = h; scale = s; D = H / 225;
      F = H * 0.95;
      LY = Math.round(H * 0.82);
      HX = Math.round(W * 0.75); HY = LY + 1;
      S = build();
    }

    return { resize, render };
  }

  PXW.register('rooftop', createRooftop);
})();
