// 📷 AR: the fish swim around you in your real room, at their real size (1 sea unit = 1 metre).
// A web page inside the Claude frame is NOT allowed to use the camera or the motion sensors directly (tested: the browser's
// permissions policy says "camera is not allowed in this document"). The one way in is WebXR "immersive-ar": the browser itself
// shows the camera, tracks the phone (walk around freely) and asks the camera permission. That needs Chrome on an Android phone with ARCore.
// "Scanning" uses no AI: WebXR hit-test (aim at the floor/wall and tap 📍) and, where the phone offers it, detected wall planes.
// Without WebXR the fish just swim in a water scene (drag to look) and the room can be pinned with photos.
import * as THREE from 'three';
import { buildRig, deformRig } from './rig.js';
import { $, clamp, rand, lerp, hueShift, makeCanvas } from './util.js';

const SPD = { herb: 1.1, small: 1.7, big: 1.3 };
const MAXLEN = 7, DEF_R = 4.5, MAX_R = 12, TAU = Math.PI*2;
const fmtLen = m => m < 1 ? `${Math.round(m*100)} ซม.` : `${m.toFixed(m < 10 ? 1 : 0)} ม.`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function initAR(D){            // D: { snapshot(), toast(html, _, ms), onEnter(), onExit(), cloud }
  const st = { active: false, phase: 'off', h: 1.4, scale: 1, count: 14, cam: false, gyro: false, yaw: 0, pitch: 0, lfov: 66, T: 0, frame: 0, build: 0, err: '', src: 'local',
    marks: [], auto: [], planeT: 0, aimHit: null, cx: 0, cz: 0, vx: 0, vy: 1.4, vz: 0, fy: 0, cInit: false };
  const xr = { supported: false, on: false, s: null, ref: null, hit: null, floor: true, err: '' };
  let xrReady = Promise.resolve(false);
  try { xrReady = (navigator.xr?.isSessionSupported?.('immersive-ar') ?? Promise.resolve(false)).then(v => (xr.supported = !!v)).catch(() => false); } catch {}
  let R = null, scene = null, cam = null, stream = null, fish = [], pool = [], nextIdx = 0, snap = null, ori = null, boundLine = null, reticle = null, lastT = 0;
  const video = $('arVideo'), canvas = $('arCanvas'), fg = new THREE.Group(), markG = new THREE.Group(), photoG = new THREE.Group();

  /* ---------- 3D set-up (own renderer: the main one has no transparent background) ---------- */
  function ensureGL(){
    if (R) return;
    R = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); R.setClearColor(0x000000, 0);
    scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(60, 1, .03, 80); cam.rotation.order = 'YXZ';
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb4c4, 1.25)); const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(2, 5, 3); scene.add(sun);
    scene.add(fg, markG, photoG);
    const pts = Array.from({ length: 96 }, () => new THREE.Vector3());
    boundLine = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x5fe0ff })); boundLine.frustumCulled = false; boundLine.visible = false; markG.add(boundLine);
    reticle = new THREE.Mesh(new THREE.RingGeometry(.08, .11, 32).rotateX(-Math.PI/2), new THREE.MeshBasicMaterial({ color: 0x5fe0ff, side: THREE.DoubleSide })); reticle.visible = false; scene.add(reticle);
  }
  function resize(){
    if (!R || xr.on) return; R.setPixelRatio(Math.min(devicePixelRatio, 1.5)); R.setSize(innerWidth, innerHeight, false); updateFov();
  }
  addEventListener('resize', () => { if (st.active) resize(); });
  video.addEventListener('loadedmetadata', () => { if (st.active) updateFov(); });
  function updateFov(){   // vertical field of view that matches what the video shows once it is cropped to fill the screen
    if (!cam || xr.on) return;
    const sa = innerWidth/innerHeight, vw = video.videoWidth, vh = video.videoHeight, va = st.cam && vw && vh ? vw/vh : sa;
    const tl = Math.tan(st.lfov*Math.PI/360), hHalf = va >= 1 ? tl : tl*va, vHalf = va >= 1 ? tl/va : tl;
    const v = sa < va ? vHalf : hHalf/sa;
    cam.fov = 2*Math.atan(v)*180/Math.PI; cam.aspect = sa; cam.updateProjectionMatrix();
  }

  /* ---------- fish looks (same as the aquarium, a bit brighter for daylight rooms) ---------- */
  const tex = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  function fishMats(fd, hue){
    const rig = buildRig(fd);
    const mk = c => { const t = tex(hueShift(c, hue)); return new THREE.MeshLambertMaterial({ map: t, alphaTest: .5, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: .3 }); };
    const mat = mk(rig.bodyCanvas), finMat = mk(rig.finCanvas); finMat.side = THREE.DoubleSide;
    const g = new THREE.Group(), ms = [new THREE.Mesh(rig.geom, mat), new THREE.Mesh(rig.finGeom, finMat)]; ms[1].visible = rig.hasFins;
    if (rig.pf){ const m = mk(rig.pf.canvas); m.side = rig.pf.closed ? THREE.FrontSide : THREE.DoubleSide; ms.push(new THREE.Mesh(rig.pf.geom, m)); }
    g.add(...ms); return { rig, g, ms };
  }
  function disposeTree(o){ o.traverse(n => { if (n.geometry) n.geometry.dispose(); const ms = Array.isArray(n.material) ? n.material : n.material ? [n.material] : []; for (const m of ms){ if (m.map) m.map.dispose(); m.dispose(); } }); }

  /* ---------- 🥽 real AR through WebXR (the browser shows the camera, tracks the phone and asks the permission) ---------- */
  async function startXR(){
    try {
      const s = await navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['local-floor', 'hit-test', 'plane-detection', 'dom-overlay'], domOverlay: { root: $('arUI') } });
      const feats = s.enabledFeatures || [], floor = !feats.length || feats.includes('local-floor');
      R.xr.enabled = true; R.xr.setReferenceSpaceType(floor ? 'local-floor' : 'local'); await R.xr.setSession(s);
      xr.s = s; xr.ref = R.xr.getReferenceSpace(); xr.floor = floor; xr.on = true; xr.hit = null; st.cInit = false; st.fy = 0; lastT = performance.now();
      s.requestReferenceSpace('viewer').then(vs => s.requestHitTestSource ? s.requestHitTestSource({ space: vs }) : null).then(h => { xr.hit = h || null; }).catch(e => console.warn('hit-test', e));
      s.addEventListener('end', onXREnd);
      s.addEventListener('select', onSelect);
      document.body.classList.add('arxr');
      R.setAnimationLoop((t, f) => { const now = performance.now(), dt = Math.min(.05, (now - lastT)/1000); lastT = now; frame(dt, f); });
      return true;
    } catch (e){ console.warn('xr', e); xr.err = e?.name || String(e); return false; }
  }
  function xrCleanup(){
    try { xr.hit?.cancel?.(); } catch {} xr.hit = null; xr.on = false; xr.s = null; xr.ref = null;
    try { R?.setAnimationLoop(null); if (R) R.xr.enabled = false; } catch {}
    document.body.classList.remove('arxr'); if (reticle) reticle.visible = false;
  }
  function onXREnd(){ xrCleanup(); if (st.active) exit(); }
  const m4 = new THREE.Matrix4(), pv = new THREE.Vector3();
  function xrScan(f){
    if (xr.hit){ const p = f.getHitTestResults(xr.hit)[0]?.getPose(xr.ref);
      if (p){ const t = p.transform.position; st.aimHit = { x: t.x, y: t.y, z: t.z }; reticle.visible = true; reticle.position.set(t.x, t.y, t.z); } else { st.aimHit = null; reticle.visible = false; } }
    const now = performance.now();
    if (f.detectedPlanes && now - st.planeT > 700){   // phones that detect planes: the walls (vertical planes) are found without any tapping
      st.planeT = now; const pts = [];
      for (const pl of f.detectedPlanes){ if (pl.orientation !== 'vertical') continue; const pose = f.getPose(pl.planeSpace, xr.ref); if (!pose) continue; m4.fromArray(pose.transform.matrix);
        for (const q of pl.polygon){ pv.set(q.x, q.y, q.z).applyMatrix4(m4); pts.push({ x: pv.x, z: pv.z }); } }
      const step = Math.max(1, Math.ceil(pts.length/120)); st.auto = pts.filter((_, i) => i % step === 0);
      if (st.phase === 'scan') drawMarks();
    }
  }

  /* ---------- 📷 camera and 🧭 motion sensor (only if the page that frames the game ever allows them) ---------- */
  async function startCam(){
    if (!navigator.mediaDevices?.getUserMedia){ st.err = 'NoApi'; return false; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream; await video.play(); st.cam = true; return true;
    } catch (e){ console.warn('camera', e); st.err = e?.name || String(e); stopCam(); return false; }
  }
  function stopCam(){ try { stream?.getTracks().forEach(t => t.stop()); } catch {} stream = null; try { video.srcObject = null; } catch {} st.cam = false; }
  const onOri = e => { if (e.alpha != null) ori = e; };
  async function startGyro(){
    if (typeof DeviceOrientationEvent === 'undefined') return false;
    if (DeviceOrientationEvent.requestPermission){ try { if (await DeviceOrientationEvent.requestPermission() !== 'granted') return false; } catch { return false; } }
    ori = null; addEventListener('deviceorientation', onOri);
    await new Promise(r => setTimeout(r, 1200)); if (!ori){ removeEventListener('deviceorientation', onOri); return false; } return true;
  }
  const Z = new THREE.Vector3(0, 0, 1), q1 = new THREE.Quaternion(-Math.sqrt(.5), 0, 0, Math.sqrt(.5)), qd = new THREE.Quaternion(), q0 = new THREE.Quaternion(), eu = new THREE.Euler();
  function deviceQuat(o){ const d = Math.PI/180, sa = (screen.orientation?.angle ?? window.orientation ?? 0)*d;
    eu.set(o.beta*d, o.alpha*d, -o.gamma*d, 'YXZ'); qd.setFromEuler(eu); qd.multiply(q1); qd.multiply(q0.setFromAxisAngle(Z, -sa)); return qd; }

  /* ---------- 📍 room edge: no AI ---------- */
  function limitR(az){   // free radius around the centre in direction az: blends the marked points / detected walls (nearer ones count more) with a default room
    if (!st.marks.length && !st.auto.length) return DEF_R;
    let sw = .12, sd = .12*DEF_R;
    const add = m => { const dx = m.x - st.cx, dz = m.z - st.cz, d = Math.hypot(dx, dz); if (d < .3) return; let da = Math.abs(az - Math.atan2(dx, dz)); da = Math.min(da, TAU - da); const w = 1/(da*da + .04); sw += w; sd += w*clamp(d, .8, MAX_R); };
    for (const m of st.marks) add(m); for (const m of st.auto) add(m);
    return sd/sw;
  }
  const dir = new THREE.Vector3();
  function aim(){   // where the crosshair meets the floor (or the real surface, with WebXR): { x, z, d } or null
    if (xr.on){ const a = st.aimHit; return a ? { x: a.x, z: a.z, d: Math.hypot(a.x - st.vx, a.z - st.vz) } : null; }
    cam.getWorldDirection(dir); const down = -Math.asin(clamp(dir.y, -1, 1));
    if (down < .06) return null;
    const az = Math.atan2(dir.x, dir.z), d = clamp(st.h/Math.tan(down), .5, MAX_R); return { x: Math.sin(az)*d, z: Math.cos(az)*d, d };
  }
  function drawMarks(){
    for (const c of [...markG.children]) if (c !== boundLine){ markG.remove(c); c.geometry.dispose(); c.material.dispose(); }
    for (const m of st.marks){ const p = new THREE.Mesh(new THREE.CircleGeometry(.12, 20), new THREE.MeshBasicMaterial({ color: 0x5ee08a, side: THREE.DoubleSide })); p.rotation.x = -Math.PI/2; p.position.set(m.x, .03, m.z); markG.add(p); }
    boundLine.visible = st.marks.length + st.auto.length > 0;
    if (boundLine.visible){ const a = boundLine.geometry.attributes.position; for (let i = 0; i < 96; i++){ const az = i/96*TAU, r = limitR(az); a.setXYZ(i, st.cx + Math.sin(az)*r, .02, st.cz + Math.cos(az)*r); } a.needsUpdate = true; }
  }

  /* ---------- 🐟 the fish ---------- */
  function mixed(list){   // round-robin over species so every kind shows up
    const g = new Map(); for (const f of list){ const k = f.species.join() || 'x'; if (!g.has(k)) g.set(k, []); g.get(k).push(f); }
    const lists = [...g.values()].map(l => l.sort(() => Math.random() - .5)).sort(() => Math.random() - .5), out = [];
    for (let i = 0; out.length < list.length; i++) for (const l of lists) if (l[i]) out.push(l[i]);
    return out;
  }
  const ceil = () => (xr.on ? Math.max(1.6, st.vy - st.fy) : st.h) + .9;
  async function addFish(rec, idx, my){
    let fd = snap.designs[rec.d]?.fd;
    if (!fd && st.src === 'cloud'){ try { fd = await D.cloud.design(rec.d); } catch (e){ console.warn(e); } }
    if (!fd || my !== st.build || !st.active) return false;
    let m; try { m = fishMats(fd, rec.hue); } catch (e){ console.warn(e); return false; }
    const s0 = clamp(rec.len, .06, MAXLEN), grp = new THREE.Group(); grp.rotation.order = 'YZX'; grp.add(m.g);
    for (const ms of m.ms) ms.userData.ar = rec;
    const az = rand(0, TAU), r = rand(1 + s0*.8, Math.max(1.6 + s0*.8, limitR(az) - .3));
    const a = { rec, m, grp, pi: idx, s0, disp: s0*st.scale, pos: new THREE.Vector3(st.cx + Math.sin(az)*r, rand(.2, ceil()), st.cz + Math.cos(az)*r), vel: new THREE.Vector3(rand(-.3, .3), 0, rand(-.3, .3)), tgt: new THREE.Vector3(), tT: 0, yaw: rand(0, 6), pitch: 0, bend: 0, ph: rand(0, 6), fph: rand(0, 6), way: Math.random() < .5 ? -1 : 1 };
    grp.scale.setScalar(a.disp); grp.position.copy(a.pos); fg.add(grp); fish.push(a); return true;
  }
  function removeFish(a){ fg.remove(a.grp); disposeTree(a.grp); }
  function clearFish(){ for (const a of fish) removeFish(a); fish = []; nextIdx = 0; }
  async function fill(my){
    const n = Math.min(st.count, pool.length);
    while (fish.length < n && nextIdx < pool.length){
      if (my !== st.build || !st.active) return;
      await addFish(pool[nextIdx], nextIdx, my); nextIdx++; setMsg(`🐟 กำลังเตรียมปลา ${fish.length}/${n}`); await new Promise(r => setTimeout(r, 0));
    }
    while (fish.length > n){ const a = fish.pop(); removeFish(a); nextIdx = a.pi; }
    if (my === st.build) setMsg();
  }
  async function populate(){
    const my = ++st.build; clearFish();
    if (st.src === 'cloud'){
      setMsg('☁️ กำลังโหลดปลาที่คอมส่งมา...'); const m = await D.cloud.check(true); if (my !== st.build || !st.active) return;
      if (!m || !m.fish.length){ pool = []; setMsg(); D.toast('ยังไม่มีปลาที่ส่งมาจากคอม เปิดเกมบนคอมแล้วกดปุ่ม 📷 AR ที่คอมก่อน (ล็อกอินบัญชีเดียวกัน)', null, 8000); return; }
      snap = { fish: m.fish, designs: {} };
    } else snap = D.snapshot();
    const all = snap.fish.filter(f => st.src === 'cloud' || snap.designs[f.d]?.fd); pool = mixed(all);
    $('arN').max = Math.max(1, Math.min(40, pool.length)); if (st.count > +$('arN').max) st.count = +$('arN').max; $('arN').value = st.count; $('arNV').textContent = st.count + ' ตัว';
    if (!pool.length){ D.toast('ยังไม่มีปลาในทะเล สร้างปลาหรือปล่อยปลาตัวอย่างก่อนนะ'); return; }
    await fill(my);
  }
  function pickTarget(a){
    const s = a.disp, rmin = .6 + s*.7, cur = Math.atan2(a.pos.x - st.cx, a.pos.z - st.cz), az = cur + a.way*rand(.5, 1.3);   // keep circling the same way round you
    const rmax = Math.max(rmin + .4, limitR(az) - .3 - s*.35), r = rand(rmin, rmax);
    const lo = Math.max(.1, s*.3), hi = Math.max(lo + .2, ceil() - s*.2);
    a.tgt.set(st.cx + Math.sin(az)*r, rand(lo, hi), st.cz + Math.cos(az)*r); a.tT = rand(3, 8);
    if (Math.random() < .12) a.way = -a.way;
  }
  const des = new THREE.Vector3(), v3 = new THREE.Vector3();
  function swim(dt){
    const vy = st.vy - st.fy;   // the viewer's height above the floor
    for (const a of fish){
      a.disp = lerp(a.disp, a.s0*st.scale, Math.min(1, dt*3)); a.grp.scale.setScalar(a.disp); const s = Math.max(.05, a.disp);
      const sp = SPD[a.rec.role]*(.7 + .4*Math.sqrt(s)); a.tT -= dt;
      if (a.tT < 0 || a.pos.distanceTo(a.tgt) < .3 + s*.4) pickTarget(a);
      des.subVectors(a.tgt, a.pos).normalize().multiplyScalar(sp);
      v3.set(a.pos.x - st.vx, a.pos.y - vy, a.pos.z - st.vz); const dc = v3.length(), minD = .5 + s*.7;   // never swim into the viewer
      if (dc < minD){ v3.normalize(); des.addScaledVector(v3, 1.2 + 2.2*(1 - dc/minD)); if (dc < minD*.6) a.pos.set(st.vx, vy, st.vz).addScaledVector(v3, minD*.6); }
      a.vel.lerp(des, Math.min(1, dt*.9)); a.pos.addScaledVector(a.vel, dt);
      const dx = a.pos.x - st.cx, dz = a.pos.z - st.cz, r = Math.hypot(dx, dz), L = Math.max(.7, limitR(Math.atan2(dx, dz)) - .1 - s*.3);   // stay inside the room
      if (r > L){ const k = L/r; a.pos.x = st.cx + dx*k; a.pos.z = st.cz + dz*k; }
      a.pos.y = clamp(a.pos.y, Math.max(.08, s*.2), Math.max(.4, ceil()));
      const hs = Math.hypot(a.vel.x, a.vel.z), spd = a.vel.length(); let yr = 0;
      if (hs > .03){ let d = Math.atan2(-a.vel.z, a.vel.x) - a.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const t = d*Math.min(1, dt*2.5); a.yaw += t; yr = t/Math.max(dt, 1e-3); }
      a.pitch = lerp(a.pitch, clamp(Math.atan2(a.vel.y, hs + .2), -.6, .6), Math.min(1, dt*2)); a.bend = lerp(a.bend, clamp(-yr*.15, -.35, .35), Math.min(1, dt*4));
      const rel = Math.min(8, spd/Math.max(.25, s));
      a.ph += dt*(2.2 + rel*2.5)/Math.max(.5, Math.sqrt(s))*2.4; a.fph += dt*(3 + spd);
      a.grp.position.copy(a.pos); a.grp.rotation.set(0, a.yaw, a.pitch);
      if (dc > 9 && (st.frame + a.pi) % 2) continue;   // far away: wiggle less often
      deformRig(a.m.rig, a.ph, a.fph, .05 + Math.min(.08, rel*.06), a.bend);
    }
  }

  /* ---------- UI ---------- */
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function showFish(h){ if (!h) return; const r = h.object.userData.ar, a = fish.find(f => f.rec === r);
    D.toast(`<b>${esc(r.name)}</b> ${r.gender === 'm' ? '♂' : '♀'} · ยาวจริง ${fmtLen(r.len)}${a && Math.abs(st.scale - 1) > .02 ? ` (แสดง ${fmtLen(a.s0*st.scale)})` : ''}`, null, 3500); }
  function pick(cx, cy){
    if (st.phase !== 'swim') return; ndc.set(cx/innerWidth*2 - 1, -cy/innerHeight*2 + 1); ray.setFromCamera(ndc, cam);
    showFish(ray.intersectObjects(fish.flatMap(a => a.m.ms), false)[0]);
  }
  function onSelect(e){   // a tap on the screen during a WebXR session
    if (st.phase !== 'swim' || !e.frame || !e.inputSource?.targetRaySpace) return;
    const pose = e.frame.getPose(e.inputSource.targetRaySpace, xr.ref); if (!pose) return;
    const o = pose.transform.position, q = pose.transform.orientation;
    ray.ray.origin.set(o.x, o.y, o.z); ray.ray.direction.set(0, 0, -1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
    showFish(ray.intersectObjects(fish.flatMap(a => a.m.ms), false)[0]);
  }
  let drag = null;
  canvas.addEventListener('pointerdown', e => { if (st.active) drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() }; });
  addEventListener('pointermove', e => { if (!st.active || !drag || xr.on) return; if (!(st.gyro && ori)){ const k = 2.4/Math.max(innerHeight, 300); st.yaw += (e.clientX - drag.x)*k; st.pitch = clamp(st.pitch + (e.clientY - drag.y)*k, -1.4, 1.4); } drag.x = e.clientX; drag.y = e.clientY; });
  addEventListener('pointerup', e => { if (!st.active || !drag) return; const tap = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8 && performance.now() - drag.t < 400; drag = null; if (tap) pick(e.clientX, e.clientY); });
  addEventListener('keydown', e => { if (st.active && e.key === 'Escape') leave(); });

  const camText = () => xr.on ? '📷 AR จริง (WebXR) · เดินและหันรอบห้องได้' : st.cam ? '📷 กล้องหลังพร้อม' : '🌊 ไม่มีภาพกล้อง (ใช้ฉากน้ำแทน)';
  function camError(){
    const n = st.err;
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'เปิดกล้องไม่ได้: หน้านี้ไม่ได้รับสิทธิ์ใช้กล้อง';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'ไม่พบกล้องในเครื่องนี้';
    if (n === 'NotReadableError') return 'กล้องถูกแอปอื่นใช้อยู่';
    if (n === 'NoApi') return 'เบราว์เซอร์นี้ไม่รองรับการเปิดกล้อง';
    return 'เปิดกล้องไม่สำเร็จ (' + n + ')';
  }
  let msgBase = '';
  function setMsg(extra){ $('arMsg').textContent = extra || msgBase; }
  function setPhase(p){
    st.phase = p; fg.visible = p === 'swim'; markG.visible = p === 'scan'; if (reticle) reticle.visible = reticle.visible && p === 'scan';
    $('arScan').style.display = p === 'scan' ? 'flex' : 'none'; $('arSwim').style.display = p === 'swim' ? 'flex' : 'none'; $('arCross').style.display = p === 'scan' ? 'block' : 'none';
    $('arAim').style.display = p === 'scan' ? 'block' : 'none';
    $('arPerm').style.display = p === 'perm' ? 'flex' : 'none';
    for (const b of document.querySelectorAll('.arPhotoBtn')) b.style.display = st.cam || xr.on ? 'none' : '';   // no live camera: offer photos of the room instead
    if (p === 'scan') drawMarks();
    $('arStep').textContent = p === 'scan' ? 'ขั้นที่ 2/3 · สแกนห้อง' : p === 'swim' ? 'ขั้นที่ 3/3 · ปลาว่ายทั่วห้อง' : '';
  }
  function markCount(){ $('arMarkN').textContent = st.marks.length + st.auto.length ? `ปักแล้ว ${st.marks.length} จุด${st.auto.length ? ` · จับผนังได้ ${st.auto.length} จุด` : ''}` : 'ยังไม่ปักจุด (ปลาจะว่ายทะลุทุกอย่าง)'; }
  $('arH').oninput = e => { st.h = +e.target.value; $('arHV').textContent = st.h.toFixed(2) + ' ม.'; };
  for (const b of document.querySelectorAll('[data-arh]')) b.onclick = () => { st.h = +b.dataset.arh; $('arH').value = st.h; $('arHV').textContent = st.h.toFixed(2) + ' ม.'; };
  $('arMark').onclick = () => { const m = aim(); if (!m) return D.toast(xr.on ? 'เล็งไปที่พื้นผิวจริงก่อน (จนเห็นวงกลมสีฟ้า) แล้วกดปัก' : 'เล็งต่ำลงไปที่พื้นก่อน (จุดที่พื้นชนผนังหรือขาเฟอร์นิเจอร์)'); st.marks.push({ x: m.x, z: m.z }); drawMarks(); markCount(); D.toast(`📍 ปักจุดที่ห่างประมาณ ${m.d.toFixed(1)} ม.`, null, 1800); };
  $('arUndo').onclick = () => { st.marks.pop(); drawMarks(); markCount(); };
  $('arGo').onclick = () => { setPhase('swim'); D.toast(st.marks.length + st.auto.length ? `🐟 ปลาว่ายอยู่ในห้องที่สแกนไว้` : '🐟 ปล่อยปลาแล้ว ไม่ได้สแกน ปลาจะว่ายทะลุทุกอย่างได้', null, 4000); };
  $('arRescan').onclick = () => { st.auto = []; setPhase('scan'); markCount(); };
  $('arAgain').onclick = () => populate();
  $('arS').oninput = e => { st.scale = +e.target.value/100; $('arSV').textContent = e.target.value + '%' + (+e.target.value === 100 ? ' (ขนาดจริง)' : ''); };
  $('arN').oninput = e => { st.count = +e.target.value; $('arNV').textContent = st.count + ' ตัว'; fill(st.build); };
  $('arX').onclick = () => leave();
  $('arS').value = Math.round(st.scale*100);

  /* ---------- enter · frame · exit ---------- */
  async function enter(src = 'local'){
    if (st.active) return; st.src = src; st.active = true; D.onEnter(); D.cloud.setAr(true);
    document.body.classList.add('ar'); document.body.classList.remove('arnocam');
    ensureGL(); st.marks = []; st.auto = []; st.yaw = 0; st.pitch = 0; st.err = ''; xr.err = ''; st.frame = 0; st.cx = st.cz = 0; st.fy = 0; ori = null; markCount(); setPhase('boot'); $('arScan').style.display = $('arSwim').style.display = 'none';
    msgBase = ''; setMsg('📷 กำลังเปิดโหมด AR...'); $('arStep').textContent = 'ขั้นที่ 1/3 · เปิดกล้อง';
    await xrReady;
    if (xr.supported && await startXR()){   // the browser asks for the camera itself
      if (!st.active){ xrCleanup(); return; }
      st.cam = true; populate(); proceed(); return;
    }
    if (!st.active) return;
    resize();
    const pol = await camDiag(); let g = false, c = false;
    if (!pol.frame) [g, c] = await Promise.all([startGyro(), startCam()]);   // only if the frame ever allows them
    if (!st.active){ stopCam(); return; }
    st.gyro = g; document.body.classList.toggle('arnocam', !c); updateFov();
    populate();
    if (!g) setTimeout(() => D.toast('ไม่มีเซ็นเซอร์หมุนในหน้านี้ ลากนิ้วเพื่อหันมองแทน', null, 5000), 600);
    if (c) proceed(); else showPerm(pol);
  }
  function proceed(){ msgBase = `${camText()}${xr.on ? '' : ` · ${st.gyro ? '🧭 หมุนตามมือถือ' : '👆 ลากนิ้วเพื่อหันมอง'}`}`; setPhase('scan'); setMsg(); markCount(); }

  /* ---------- explaining why there is no camera ---------- */
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent);
  async function camDiag(){
    const out = {};
    try { const fp = document.featurePolicy || document.permissionsPolicy; if (fp?.allowsFeature && !fp.allowsFeature('camera')) out.frame = true; } catch {}   // the page that frames the game forbids the camera
    try { out.perm = (await navigator.permissions?.query({ name: 'camera' }))?.state; } catch {}
    return out;
  }
  function permText(d){
    if (!xr.supported) return `<b>⚠️ เปิดกล้องในหน้านี้ไม่ได้ (ทดสอบแล้ว)</b> กรอบที่แสดงเกมนี้ปิดกล้องและเซ็นเซอร์หมุนของเบราว์เซอร์ไว้ทั้งหมด AR จริงทำได้ทางเดียวคือ <b>WebXR</b>: ต้องเปิดเกมด้วย <b>Chrome บน Android</b> ที่รองรับ ARCore (${ios ? 'iPhone/Safari ยังไม่รองรับ AR แบบนี้' : 'แอป Claude และเบราว์เซอร์อื่นส่วนใหญ่ยังไม่รองรับ'})<br>ตอนนี้เลือกได้: <b>📸 ถ่ายรูปห้องแทน</b> (ภาพนิ่ง) หรือ <b>🌊 ใช้ฉากน้ำ</b>`;
    return `<b>⚠️ เริ่ม AR ไม่สำเร็จ${xr.err ? ' (' + esc(xr.err) + ')' : ''}</b><br>กด 📷 ลองเริ่ม AR อีกครั้ง แล้วเลือก "อนุญาต" ตอนที่ Chrome ถามสิทธิ์กล้อง ถ้าเคยกดไม่อนุญาตไว้ ให้เปิดที่ไอคอนกุญแจข้างช่องที่อยู่เว็บ > สิทธิ์ > กล้อง`;
  }
  async function showPerm(d){ setPhase('perm'); setMsg('📷 ยังไม่ได้ภาพจากกล้อง'); $('arPermMsg').innerHTML = permText(d || await camDiag()); }
  $('arPermRetry').onclick = async () => {   // asked straight from this tap, so the browser may show its question
    if (!xr.supported){ D.toast('เครื่องนี้ไม่รองรับ AR จริง (ต้อง Chrome บน Android ที่มี ARCore)'); return; }
    setMsg('📷 กำลังเริ่ม AR...'); const ok = await startXR(); if (!st.active){ xrCleanup(); return; }
    if (ok){ st.cam = true; document.body.classList.remove('arnocam'); proceed(); } else showPerm();
  };
  $('arPermSkip').onclick = () => proceed();

  /* ---------- 📸 no live camera: photos of the room, each pinned where it was taken ---------- */
  let shotQ = null;
  const headQuat = () => st.gyro && ori ? deviceQuat(ori).clone() : new THREE.Quaternion().setFromEuler(new THREE.Euler(st.pitch, st.yaw, 0, 'YXZ'));
  function takePhoto(){ shotQ = headQuat(); $('arFile').value = ''; $('arFile').click(); }
  $('arPhoto').onclick = takePhoto; for (const b of document.querySelectorAll('.arPhotoBtn')) b.onclick = takePhoto;
  $('arFile').onchange = async e => {
    const f = e.target.files?.[0], q = shotQ; shotQ = null; if (!f || !q) return;
    try {
      const bmp = await createImageBitmap(f), k = Math.min(1, 1024/Math.max(bmp.width, bmp.height)), c = makeCanvas(Math.round(bmp.width*k), Math.round(bmp.height*k));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const D0 = 9, pa = c.width/c.height, long = 2*D0*Math.tan(st.lfov*Math.PI/360), w = pa >= 1 ? long : long*pa, h = w/pa;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, depthTest: false, depthWrite: false, toneMapped: false })); m.renderOrder = -10;
      m.position.set(0, st.h, 0).addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(q), D0); m.quaternion.copy(q); photoG.add(m);
      D.toast(`📸 วางรูปไว้ที่ทิศนี้แล้ว (${photoG.children.length} รูป) · ลากหันไปทิศอื่นแล้วถ่ายเพิ่มได้`, null, 4500);
      if (st.phase === 'perm') proceed();
    } catch (err){ console.warn(err); D.toast('เปิดรูปที่ถ่ายไม่สำเร็จ ลองถ่ายใหม่อีกครั้ง'); }
  };

  function frame(dt, xf){
    if (!st.active || !R) return; if (xr.on && !xf) return;   // inside a WebXR session only the session's own frames count
    st.T += dt; st.frame++;
    if (xr.on){
      const vp = xf.getViewerPose(xr.ref);
      if (vp){ const p = vp.transform.position; st.vx = p.x; st.vy = p.y; st.vz = p.z; if (!st.cInit){ st.cInit = true; st.cx = p.x; st.cz = p.z; if (!xr.floor) st.fy = p.y - st.h; } }
      st.cx = lerp(st.cx, st.vx, Math.min(1, dt*.15)); st.cz = lerp(st.cz, st.vz, Math.min(1, dt*.15));   // the room's centre follows you slowly as you walk
      fg.position.y = markG.position.y = st.fy;
      if (st.phase === 'scan') xrScan(xf);
    } else {
      st.vx = 0; st.vy = st.h; st.vz = 0; st.cx = st.cz = 0; st.fy = 0;
      cam.position.set(0, st.h, 0);
      if (st.gyro && ori) cam.quaternion.copy(deviceQuat(ori)); else cam.rotation.set(st.pitch, st.yaw, 0, 'YXZ');
    }
    if (st.phase === 'scan'){ const m = aim(); $('arAim').textContent = m ? `เล็งที่${xr.on ? 'พื้นผิว' : 'พื้น'}ห่างประมาณ ${m.d.toFixed(1)} ม.` : xr.on ? '🔎 ขยับมือถือช้า ๆ ให้เห็นพื้นหรือผนังจนมีวงกลมสีฟ้าขึ้น' : '⬇️ ก้มกล้องลงเล็งที่พื้น (ตรงที่พื้นชนผนัง/ขาเฟอร์นิเจอร์)'; if (xr.on && st.frame % 30 === 0) markCount(); }
    if (st.phase === 'swim') swim(Math.min(dt, .05));
    R.render(scene, cam);
  }
  function leave(){ if (xr.s){ try { xr.s.end(); } catch { exit(); } } else exit(); }
  function exit(){
    if (!st.active) return; st.active = false; st.build++; st.phase = 'off'; document.body.classList.remove('ar', 'arnocam');
    const s = xr.s; if (s){ try { s.removeEventListener('end', onXREnd); s.end(); } catch {} } xrCleanup();
    removeEventListener('deviceorientation', onOri); ori = null; st.gyro = false; stopCam(); clearFish(); pool = []; snap = null;
    for (const c of [...photoG.children]){ photoG.remove(c); c.geometry.dispose(); c.material.map?.dispose(); c.material.dispose(); }
    if (R){ for (const c of [...markG.children]) if (c !== boundLine){ markG.remove(c); c.geometry.dispose(); c.material.dispose(); } if (!xr.on) R.clear(); }
    D.cloud.setAr(false); D.onExit();
  }

  /* ---------- 📲 connect the phone first (computer) · start button (phone) ---------- */
  const touch = matchMedia('(pointer: coarse)').matches, LINK = 'https://claude.ai/artifact/MKSFjhoLgGRZEiBMKbBRsv#ar';
  const lm = $('arLinkModal'), sm = $('arStart'); let qrDone = false, linkT = 0;
  function linkStatus(){
    if (lm.style.display === 'none'){ clearInterval(linkT); return; }
    const p = D.cloud.pubState(), m = D.cloud.meta(), on = D.cloud.phoneOnline();
    const a = p.busy ? `☁️ กำลังส่งปลาไปโทรศัพท์ ${p.prog}` : p.err ? `⚠️ ส่งปลาไม่สำเร็จ (${p.err})` : p.t ? `☁️ ส่งปลาไปแล้ว ${m?.fish?.length ?? ''} ตัว` : '☁️ ยังไม่ได้ส่งปลา';
    $('arLinkMsg').textContent = a + ' · ' + (on ? '📱 โทรศัพท์เชื่อมแล้ว และอยู่ในโหมด AR' : '⏳ รอโทรศัพท์สแกน QR...');
  }
  async function openLink(){
    lm.style.display = 'flex'; $('arUrl').textContent = LINK; linkStatus(); clearInterval(linkT); linkT = setInterval(linkStatus, 700);
    D.cloud.publish(true).then(linkStatus);
    if (qrDone) return;
    try { const mod = await Promise.race([import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm'), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]); const qrcode = mod.default || mod;
      const q = qrcode(0, 'M'); q.addData(LINK); q.make(); const n = q.getModuleCount(), cs = 6, c = $('arQR'); c.width = c.height = (n + 8)*cs; const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000'; for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + 4)*cs, (r + 4)*cs, cs, cs);
      c.style.display = 'block'; qrDone = true;
    } catch (e){ console.warn(e); $('arQR').style.display = 'none'; }
  }
  const closeLink = () => { lm.style.display = 'none'; clearInterval(linkT); };
  async function deepLink(){   // the phone scanned the QR
    sm.style.display = 'flex'; $('arStartSrc').textContent = '☁️ กำลังตรวจเครื่องและดูว่าคอมส่งปลามาไหม...';
    await xrReady; const m = await D.cloud.check(true);
    const sup = xr.supported ? '✅ เครื่องนี้เปิด AR จริงได้' : '⚠️ เครื่อง/เบราว์เซอร์นี้เปิด AR จริงไม่ได้ (ต้อง Chrome บน Android ที่มี ARCore) จะได้แค่ฉากน้ำหรือถ่ายรูปห้อง';
    $('arStartSrc').textContent = sup + ' · ' + (m?.fish?.length ? `☁️ ปลาจากคอม ${m.fish.length} ตัว พร้อมแล้ว` : '☁️ ยังไม่พบปลาจากคอม: เปิดเกมบนคอมแล้วกด 📷 AR ที่คอมก่อน (ล็อกอินบัญชีเดียวกัน) หรือใช้ปลาในเครื่องนี้');
  }
  $('arLinkClose').onclick = closeLink;
  $('arResend').onclick = () => D.cloud.publish(true).then(linkStatus);
  $('arCopy').onclick = async () => { try { await navigator.clipboard.writeText(LINK); D.toast('📋 คัดลอกลิงก์แล้ว'); } catch { D.toast('คัดลอกไม่ได้ ลองสแกน QR แทน'); } };
  $('arHere').onclick = () => { closeLink(); enter('local'); };
  $('arStartGo').onclick = () => { sm.style.display = 'none'; enter('cloud'); };
  $('arStartLocal').onclick = () => { sm.style.display = 'none'; enter('local'); };
  // the 📷 button: on a phone go straight in; on a computer connect the phone first
  function press(){ if (st.active) return; if (touch) enter('local'); else openLink(); }
  return { press, deepLink, enter, exit, frame, get active(){ return st.active; } };
}
