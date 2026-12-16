// 🫧 sculpt handles shared by the editor preview and the sculpt window:
//   rings  (PROF_N vertical hoops, tail → head)      pull OUT = that slice gets fatter, push IN = flatter
import * as THREE from 'three';
import { clamp, GX, GY } from './util.js';
import { applyProfile, PROF_N } from './rig.js';

export const RING_NAMES = ['โคนหาง', 'ท้ายตัว', 'หลังตัว', 'กลางตัว', 'อก/ท้อง', 'หลังหัว', 'หัว'];
const RING_C = 0x7fe8ff, HOT_C = 0xffd84a;

// S = { prof } (edited in place) · onChange(kind, j) after every change
export function shapeHandles(rig, parent, cam, cv, S, onChange){
  const mkLine = (n, col) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n*3), 3));
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: .8, depthTest: false })); l.renderOrder = 9; l.frustumCulled = false; parent.add(l); return l; };
  // rings
  const cols = [], hoops = [];
  for (let j = 0; j < PROF_N; j++){
    const ci = clamp(Math.round(rig.pMin + (j/(PROF_N - 1))*(rig.pMax - rig.pMin)), rig.pMin + 1, rig.pMax - 1);
    let lo = 1e9, hi = -1e9; for (let jj = 0; jj < GY; jj++){ const k = jj*GX + ci; if (rig.solid[k] && rig.lab[k] !== 4){ lo = Math.min(lo, rig.by[k]); hi = Math.max(hi, rig.by[k]); } }
    if (lo > hi){ lo = -.05; hi = .05; } cols.push({ i: ci, lo, hi }); hoops.push(mkLine(49, RING_C));
  }
  let hot = null;
  function place(){
    for (let j = 0; j < PROF_N; j++){ const c = cols[j], p = hoops[j].geometry.attributes.position.array; let th = 0, zc = 0, n = 0;
      for (let jj = 0; jj < GY; jj++){ const k = jj*GX + c.i; if (rig.solid[k] && rig.lab[k] !== 4){ th = Math.max(th, rig.thick[k]*.065); zc += rig.z[k]; n++; } }
      zc /= Math.max(1, n); const yc = (c.lo + c.hi)/2, ry = (c.hi - c.lo)/2 + .02, rz = Math.max(th, .004) + .02, x = rig.bx[c.i];
      for (let a = 0; a <= 48; a++){ const q = a/48*Math.PI*2; p[a*3] = x; p[a*3 + 1] = yc + Math.cos(q)*ry; p[a*3 + 2] = zc + Math.sin(q)*rz; }
      hoops[j].geometry.attributes.position.needsUpdate = true; tint(hoops[j], hot && hot.t === 'r' && hot.j === j, RING_C); }
  }
  const tint = (l, on, c) => { l.material.color.set(on ? HOT_C : c); l.material.opacity = on ? 1 : .7; };
  const v3 = new THREE.Vector3();
  const scr = (l, a) => { const p = l.geometry.attributes.position.array; v3.set(p[a*3], p[a*3 + 1], p[a*3 + 2]).applyMatrix4(l.matrixWorld).project(cam);
    const r = cv.getBoundingClientRect(); return [(v3.x + 1)/2*r.width + r.left, (1 - v3.y)/2*r.height + r.top]; };
  const centre = j => { const a = scr(hoops[j], 0), b = scr(hoops[j], 24); return [(a[0] + b[0])/2, (a[1] + b[1])/2]; };
  function hit(e){ let best = null, bd = 22;
    for (let j = 0; j < PROF_N; j++) for (let a = 0; a < 48; a += 2){ const [x, y] = scr(hoops[j], a), d = Math.hypot(e.clientX - x, e.clientY - y); if (d < bd){ bd = d; best = { t: 'r', j }; } }
    return best; }
  return {
    place, hit,
    hover(e){ hot = hit(e); return hot; },
    begin(e){ const H = hit(e); hot = H; if (!H) return null;
      if (H.t === 'r'){ if (!S.prof) S.prof = Array(PROF_N).fill(1); const [cx, cy] = centre(H.j); return { ...H, cx, cy, d0: Math.max(8, Math.hypot(e.clientX - cx, e.clientY - cy)), v0: S.prof[H.j] }; }
      return null; },
    move(d, e){
      S.prof[d.j] = +clamp(d.v0*Math.hypot(e.clientX - d.cx, e.clientY - d.cy)/d.d0, .2, 2.5).toFixed(2);
      applyProfile(rig, S.prof, null); onChange(d.t, d.j); },
    end(){ hot = null; },
  };
}
// status text for the current/last handle
export function shapeLabel(S, d){
  if (d && d.t === 'r' && S.prof){ const v = S.prof[d.j]; return `${RING_NAMES[d.j]} ×${v.toFixed(2)} ${v > 1.05 ? '(อ้วนขึ้น)' : v < .95 ? '(แบนลง)' : ''}`; }
  return S.prof ? 'ปั้นเองแล้ว · ลากวงต่อได้' : 'ทรงอัตโนมัติจากรูปที่วาด';
}
