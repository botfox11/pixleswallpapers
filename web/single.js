// One scene filling the page: index.html (lake), snow.html, tokyo.html, scene.html?scene=NAME
(() => {
  const q = new URLSearchParams(location.search);
  const name = q.get('scene') || window.PXW_SCENE || 'lake';
  const cv = document.getElementById('c');
  const view = PXW.addView(cv, name);
  const fit = () => view.layout(innerWidth, innerHeight, devicePixelRatio || 1);
  let tm = 0;
  addEventListener('resize', () => { clearTimeout(tm); tm = setTimeout(fit, PXW.frozenT === null ? 120 : 0); });
  if (q.get('fps')) PXW.setFps(+q.get('fps'));
  fit();
})();
