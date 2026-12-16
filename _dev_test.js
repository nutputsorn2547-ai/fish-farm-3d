// dev-only test harness (NOT published): draws a test animal in the editor and renders it big in an overlay
export async function setup(drawFn){
  const $ = id => document.getElementById(id);
  document.querySelectorAll('.modal').forEach(m => m.style.display = 'none');
  $('drawBtn').click(); await new Promise(r => setTimeout(r, 300));
  const cs = [...document.querySelectorAll('#canvView canvas')];
  drawFn(cs[1].getContext('2d'), cs[2].getContext('2d'));
  $('edNext').click(); await new Promise(r => setTimeout(r, 400)); $('edNext').click(); await new Promise(r => setTimeout(r, 900));
  const U = await import('/fishtank-sea/js/util.js');
  window._nfd = U.normalizeFish($('edImg'), $('edLbl'), $('edFin'), $('edRoot'));
  $('edClose').click();
}
export async function view(swim, yaw, pitch, zoom = 1.5, ph = 1, ty = 0, bust = ''){
  const THREE = await import('three'); const Rg = await import('/fishtank-sea/js/rig.js' + bust);
  let cv = document.getElementById('tstCv');
  if (!cv){ cv = document.createElement('canvas'); cv.id = 'tstCv'; cv.style.cssText = 'position:fixed;left:0;top:0;width:800px;height:600px;z-index:99999'; document.body.append(cv); cv.width = 800; cv.height = 600; }
  const R = window._tR || (window._tR = new THREE.WebGLRenderer({ canvas: cv, antialias: true })); R.setClearColor(0x3f9fc6);
  const sc = new THREE.Scene(); sc.add(new THREE.HemisphereLight(0xcfefff, 0x334455, 1.1)); const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(1, 3, 4); sc.add(dl);
  window._nfd.swim = swim; const rig = Rg.buildRig(window._nfd);
  const mk = (g, c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: t, alphaTest: .5, roughness: .55, side: THREE.DoubleSide })); };
  const grp = new THREE.Group(); grp.add(mk(rig.geom, rig.bodyCanvas), mk(rig.finGeom, rig.finCanvas)); if (rig.pf){ const m = mk(rig.pf.geom, rig.pf.canvas); if (rig.pf.closed) m.material.side = THREE.FrontSide; if (window._flipSide) m.material.side = THREE.BackSide; grp.add(m); } sc.add(grp);
  Rg.deformRig(rig, ph, ph, .09, 0); grp.rotation.set(pitch, yaw, 0);
  const cam = new THREE.PerspectiveCamera(35, 800/600, .01, 50); cam.position.set(0, ty, zoom); cam.lookAt(0, ty, 0); R.render(sc, cam);
  return rig;
}
export function nessie(x, f){
  x.fillStyle = '#4f6a78'; x.strokeStyle = '#4f6a78';
  x.beginPath(); x.ellipse(230, 160, 100, 40, 0, 0, 7); x.fill();
  x.beginPath(); x.moveTo(130, 150); x.quadraticCurveTo(80, 165, 40, 185); x.lineTo(48, 190); x.quadraticCurveTo(95, 185, 140, 178); x.fill();
  x.lineCap = 'round'; x.lineWidth = 18; x.beginPath(); x.moveTo(300, 145); x.quadraticCurveTo(380, 110, 410, 40); x.stroke();
  x.beginPath(); x.ellipse(432, 32, 26, 12, -.2, 0, 7); x.fill();
  f.fillStyle = '#3d5563';
  // long diagonal flippers pointing down-back, like the player's
  for (const [cx, cy, a] of [[290, 190, .7], [170, 190, .75]]){ f.save(); f.translate(cx, cy); f.rotate(a); f.beginPath(); f.ellipse(0, 40, 14, 52, 0, 0, 7); f.fill(); f.restore(); }
}
