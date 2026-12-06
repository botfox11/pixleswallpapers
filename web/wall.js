// The live wallpaper: one canvas per monitor, driven by the program's state
// (monitor rectangles in physical pixels relative to this window, the scene of
// each monitor, and whether a monitor is covered so it can stop drawing).
(() => {
  const mons = new Map();
  let state = null;

  function apply(st) {
    if (!st) return;
    state = st;
    PXW.setFps(st.fps);
    PXW.setStrength(st.fx === 0 ? 0 : st.fx === 2 ? 1.6 : 1);
    const dpr = devicePixelRatio || 1;
    const seen = new Set();
    for (const m of st.monitors) {
      seen.add(m.id);
      let e = mons.get(m.id);
      if (!e) {
        const box = document.createElement('div'); box.className = 'mon';
        const cv = document.createElement('canvas'); box.appendChild(cv);
        document.body.appendChild(box);
        e = { box, cv, view: PXW.addView(cv, m.scene), key: '' };
        mons.set(m.id, e);
      }
      e.view.setScene(m.scene);
      const key = [m.x, m.y, m.w, m.h, dpr].join(',');
      if (key !== e.key) {
        e.key = key;
        Object.assign(e.box.style, { left: m.x / dpr + 'px', top: m.y / dpr + 'px', width: m.w / dpr + 'px', height: m.h / dpr + 'px' });
        e.view.layout(m.w / dpr, m.h / dpr, dpr);
      }
      e.view.paused = !!(st.paused || m.covered);
    }
    for (const [id, e] of mons) if (!seen.has(id)) { PXW.removeView(e.view); e.box.remove(); mons.delete(id); }
  }

  addEventListener('resize', () => { for (const e of mons.values()) e.key = ''; apply(state); });
  const es = new EventSource('/api/events');
  es.onmessage = (ev) => { try { apply(JSON.parse(ev.data)); } catch (_) {} };
  // music levels: "bass,mid,high,beatCount"
  es.addEventListener('a', (ev) => {
    const p = ev.data.split(',');
    PXW.feedAudio(+p[0] || 0, +p[1] || 0, +p[2] || 0, p[3] | 0);
  });
})();
