// 🫧 sculpt the body of a fish that already exists: 7 rings from tail to head, pull out = fatter, push in = flatter
import * as THREE from 'three';
import { clamp, hueShift, GX, GY } from './util.js';
import { buildRig, deformRig, applyProfile } from './rig.js';
import { shapeHandles, shapeLabel } from './handles.js';

const PRESETS = { auto: null, slim: [.55, .6, .7, .72, .7, .62, .55], round: [.8, 1.15, 1.45, 1.55, 1.5, 1.35, 1.1], puff: [.7, 1.25, 1.9, 2.2, 2.1, 1.7, 1.2], flat: [.4, .42, .45, .48, .48, .45, .42] };
let ui = null, R = null, scene = null, cam = null, raf = 0;

function build(){
  const m = document.createElement('div'); m.id = 'sculpt'; m.className = 'modal';
  m.innerHTML = `<div class="card" style="width:min(760px,96vw);text-align:center">
    <h2 style="justify-content:center">🫧 ปั้นทรงตัว <span id="scName" style="color:var(--ok)"></span></h2>
    <canvas id="scCv" style="width:100%;aspect-ratio:2/1;border-radius:12px;background:radial-gradient(ellipse at 50% 40%,#1f5f8a,#071a2b);touch-action:none;display:block"></canvas>
    <div style="margin-top:8px;line-height:1.9"><b>ทรงสำเร็จรูป</b> ${Object.entries({ auto: 'อัตโนมัติ', slim: 'เพรียว', round: 'กลม', puff: 'ป่อง', flat: 'แบน' }).map(([k, n]) => `<button data-sc="${k}" style="margin:2px;padding:4px 10px">${n}</button>`).join('')}</div>
    <div class="muted">ลาก<b>วงแหวน</b>ออก = ส่วนนั้นอ้วนขึ้น · ดันเข้า = แบนลง · ลากที่ว่างเพื่อหมุนดูรอบตัว</div>
    <div id="scT" style="font-weight:700;color:var(--ok);min-height:22px"></div>
    <label id="scAllL" style="display:block;margin:4px 0"><input type="checkbox" id="scAll" checked> <span id="scAllT"></span></label>
    <div style="display:flex;gap:10px;justify-content:center;margin-top:8px"><button id="scCancel" class="big">ยกเลิก</button><button id="scOk" class="big warm">💾 ใช้ทรงนี้</button></div></div>`;
  document.body.appendChild(m);
  const st = document.createElement('style'); st.textContent = '#sculpt [data-sc].on{background:#4fd1ff;color:#04202e}'; document.head.appendChild(st);
  R = new THREE.WebGLRenderer({ canvas: m.querySelector('#scCv'), antialias: true, alpha: true }); R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.2;
  scene = new THREE.Scene(); scene.add(new THREE.HemisphereLight(0xcfefff, 0x334455, 1.1));
  const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(1, 3, 4); scene.add(dl);
  cam = new THREE.PerspectiveCamera(35, 2, .1, 50);
  return { m, cv: m.querySelector('#scCv') };
}

// opts: { fd, hue, name, same (how many fish share this drawing), onSave(prof, all, hprof) }
export function openSculpt(opts){
  if (!ui) ui = build();
  const { m, cv } = ui, $ = s => m.querySelector(s);
  const S = { prof: opts.fd.prof ? [...opts.fd.prof] : null, hprof: null }; let yaw = .55, pitch = .3, t = 0, drag = null;
  $('#scName').textContent = opts.name || '';
  $('#scAllL').style.display = opts.same > 1 ? '' : 'none'; $('#scAllT').textContent = `ใช้กับปลาที่วาดแบบเดียวกันทั้งหมด (${opts.same} ตัว)`;
  m.style.display = 'flex';
  const w = cv.clientWidth || 640, h = cv.clientHeight || 320; R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.setSize(w, h, false); cam.aspect = w/h; cam.updateProjectionMatrix();
  const rig = buildRig(opts.fd);
  const mk = (g, c, dbl) => { const tex = new THREE.CanvasTexture(hueShift(c, opts.hue || 0)); tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, alphaTest: .5, roughness: .55, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: .15, side: dbl ? THREE.DoubleSide : THREE.FrontSide })); };
  const grp = new THREE.Group(); grp.add(mk(rig.geom, rig.bodyCanvas)); const fm = mk(rig.finGeom, rig.finCanvas, true); fm.visible = rig.hasFins; grp.add(fm);
  if (rig.pf) grp.add(mk(rig.pf.geom, rig.pf.canvas, !rig.pf.closed));
  scene.add(grp);
  // rings (tail → head)
  const H = shapeHandles(rig, grp, cam, cv, S, (t, j) => { text({ t, j }); mark(null); });
  const mark = k => m.querySelectorAll('[data-sc]').forEach(b => b.classList.toggle('on', b.dataset.sc === k));
  const text = d => { $('#scT').textContent = shapeLabel(S, d); };
  m.querySelectorAll('[data-sc]').forEach(b => b.onclick = () => { const p = PRESETS[b.dataset.sc]; S.prof = p ? [...p] : null; if (!p) S.hprof = null; applyProfile(rig, S.prof, S.hprof); mark(b.dataset.sc); text(null); });
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); drag = H.begin(e) || { x: e.clientX, y: e.clientY }; };
  cv.onpointermove = e => { if (!drag){ cv.style.cursor = H.hover(e) ? 'grab' : 'move'; return; }
    if (drag.t) H.move(drag, e);
    else { yaw += (e.clientX - drag.x)*.01; pitch = clamp(pitch + (e.clientY - drag.y)*.01, -1.3, 1.3); drag.x = e.clientX; drag.y = e.clientY; } };
  cv.onpointerup = cv.onpointercancel = () => { drag = null; H.end(); };
  applyProfile(rig, S.prof, S.hprof); mark(S.prof ? null : 'auto'); text(null);
  let last = performance.now();
  const tick = now => { raf = requestAnimationFrame(tick); const dt = Math.min(.05, (now - last)/1000); last = now; t += dt;
    const calm = drag?.t ? .2 : 1; deformRig(rig, t*5, t*5.5, .09*calm, Math.sin(t*.7)*.12*calm);
    grp.scale.setScalar(1.9); grp.rotation.set(pitch, yaw + Math.sin(t*.5)*.15*calm, 0); cam.position.set(0, .35, 2.9); cam.lookAt(0, 0, 0);
    grp.updateMatrixWorld(); H.place(); R.render(scene, cam); };
  cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
  const close = () => { cancelAnimationFrame(raf); m.style.display = 'none'; scene.remove(grp);
    grp.traverse(o => { o.geometry?.dispose(); if (o.material){ o.material.map?.dispose(); o.material.dispose(); } }); };
  $('#scCancel').onclick = close;
  $('#scOk').onclick = () => { const all = $('#scAll').checked; close(); opts.onSave(S.prof ? [...S.prof] : null, all, S.hprof ? [...S.hprof] : null); };
}
