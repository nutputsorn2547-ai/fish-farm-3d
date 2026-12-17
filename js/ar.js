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
    marks: [], auto: [], planeT: 0, aimHit: null, cx: 0, cz: 0, vx: 0, vy: 1.4, vz: 0, fy: 0, cInit: false,
    area: 'manual', ceilH: 2.6, touch: false, hd: .6, reach: .35, thumbReq: true };   // area: 'manual' = you mark the floor corners · 'free' = no limit, walk anywhere
  const xr = { supported: false, on: false, s: null, ref: null, hit: null, floor: true, err: '', view: null, bind: null, camOK: false };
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
      const s = await navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['local-floor', 'hit-test', 'camera-access', 'depth-sensing', 'dom-overlay'], domOverlay: { root: $('arUI') }, depthSensing: { usagePreference: ['cpu-optimized', 'gpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] } });
      const feats = s.enabledFeatures || [], floor = !feats.length || feats.includes('local-floor');
      xr.camOK = feats.includes('camera-access'); xr.depthOK = feats.includes('depth-sensing'); xr.bind = null; hGL = null;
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
  const FREE_R = 5;
  const polyOK = () => st.area === 'manual' && st.marks.length >= 3;
  function polyCenter(){ let x = 0, z = 0; for (const m of st.marks){ x += m.x; z += m.z; } const n = st.marks.length || 1; return { x: x/n, z: z/n }; }
  function limitR(az){   // free distance from the centre to the edge in direction az
    if (st.area === 'free') return FREE_R;       // no limit: a roomy bubble that follows you
    if (!polyOK()) return DEF_R;                 // nothing (or too few corners) marked yet
    const dx = Math.sin(az), dz = Math.cos(az), P = st.marks, n = P.length; let best = Infinity;   // your marked corners, joined in the order you pinned them
    for (let i = 0; i < n; i++){
      const a = P[i], b = P[(i + 1) % n], ex = b.x - a.x, ez = b.z - a.z, den = dx*ez - dz*ex; if (Math.abs(den) < 1e-6) continue;
      const ax = a.x - st.cx, bz = a.z - st.cz, t = (ax*ez - bz*ex)/den, u = (ax*dz - bz*dx)/den;
      if (t > .05 && u >= 0 && u <= 1 && t < best) best = t;
    }
    return best === Infinity ? DEF_R : best;
  }
  const dir = new THREE.Vector3();
  function aim(){   // where the crosshair meets the floor (or the real surface, with WebXR): { x, z, d } or null
    if (xr.on){ const a = st.aimHit; return a ? { x: a.x, z: a.z, d: Math.hypot(a.x - st.vx, a.z - st.vz) } : null; }
    cam.getWorldDirection(dir); const down = -Math.asin(clamp(dir.y, -1, 1));
    if (down < .06) return null;
    const az = Math.atan2(dir.x, dir.z), d = clamp(st.h/Math.tan(down), .5, MAX_R); return { x: Math.sin(az)*d, z: Math.cos(az)*d, d };
  }
  function makePin(n){   // a push-pin standing on the floor: red ball head, needle, and a flat ring so it reads from far away
    const g = new THREE.Group(), red = new THREE.MeshBasicMaterial({ color: 0xff3d5a }), ring = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: .9 });
    const head = new THREE.Mesh(new THREE.SphereGeometry(.07, 20, 14), red); head.position.y = .26;
    const needle = new THREE.Mesh(new THREE.ConeGeometry(.022, .2, 10).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xe8eef4 })); needle.position.y = .1;
    const disc = new THREE.Mesh(new THREE.RingGeometry(.07, .13, 28).rotateX(-Math.PI/2), ring); disc.position.y = .02;
    const dot = new THREE.Mesh(new THREE.CircleGeometry(.07, 24).rotateX(-Math.PI/2), red); dot.position.y = .021;
    g.add(head, needle, disc, dot);
    const c = makeCanvas(64, 64), x = c.getContext('2d'); x.fillStyle = '#fff'; x.font = 'bold 46px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(n), 32, 34);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true })); sp.scale.set(.16, .16, 1); sp.position.y = .26; sp.renderOrder = 5; g.add(sp);
    return g;
  }
  function clearMarks(){ for (const c of [...markG.children]) if (c !== boundLine){ markG.remove(c); disposeTree(c); } }
  function drawMarks(){
    clearMarks();
    if (st.area === 'manual') st.marks.forEach((m, i) => { const p = makePin(i + 1); p.position.set(m.x, 0, m.z); markG.add(p); });
    const n = st.marks.length; boundLine.visible = st.area === 'manual' && n >= 2;
    if (boundLine.visible){ const a = boundLine.geometry.attributes.position; for (let i = 0; i < 96; i++){ const m = st.marks[Math.min(n - 1, i)]; a.setXYZ(i, m.x, .03, m.z); } a.needsUpdate = true; }   // the outline through your pins (closed once there are 3)
  }

  /* ---------- 🐟 the fish ---------- */
  function mixed(list){   // round-robin over species so every kind shows up
    const g = new Map(); for (const f of list){ const k = f.species.join() || 'x'; if (!g.has(k)) g.set(k, []); g.get(k).push(f); }
    const lists = [...g.values()].map(l => l.sort(() => Math.random() - .5)).sort(() => Math.random() - .5), out = [];
    for (let i = 0; out.length < list.length; i++) for (const l of lists) if (l[i]) out.push(l[i]);
    return out;
  }
  const ceil = () => st.area === 'free' ? (xr.on ? Math.max(1.6, st.vy - st.fy) : st.h) + .9 : st.ceilH;
  async function addFish(rec, idx, my){
    let fd = snap.designs[rec.d]?.fd;
    if (!fd && st.src === 'cloud'){ try { fd = await D.cloud.design(rec.d); } catch (e){ console.warn(e); } }
    if (!fd && st.src === 'room'){ try { const key = 'd' + rec.d; if (!roomFD.has(key)) roomFD.set(key, Promise.resolve(D.fdFromURLs((snap.designs[rec.d]?.urls || []).map(u => u || null)))); fd = await roomFD.get(key); } catch (e){ console.warn(e); } }
    if (!fd || my !== st.build || !st.active) return false;
    let m; try { m = fishMats(fd, rec.hue); } catch (e){ console.warn(e); return false; }
    const s0 = clamp(rec.len, .06, MAXLEN), grp = new THREE.Group(); grp.rotation.order = 'YZX'; grp.add(m.g);
    for (const ms of m.ms) ms.userData.ar = rec;
    const az = rand(0, TAU), r = rand(1 + s0*.8, Math.max(1.6 + s0*.8, limitR(az) - .3));
    const a = { rec, m, grp, pi: idx, s0, disp: s0*st.scale, pos: new THREE.Vector3(st.cx + Math.sin(az)*r, rand(.2, ceil()), st.cz + Math.cos(az)*r), vel: new THREE.Vector3(rand(-.3, .3), 0, rand(-.3, .3)), tgt: new THREE.Vector3(), tT: 0, yaw: rand(0, 6), pitch: 0, bend: 0, ph: rand(0, 6), fph: rand(0, 6), way: Math.random() < .5 ? -1 : 1, sq: 0, sqSide: 0, feedT: 0, nib: 0, fi: 0 };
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
  const roomFD = new Map(); let roomSnap = null;
  async function populate(){
    const my = ++st.build; clearFish();
    let fromCloud = false;
    if (st.src === 'room' && roomSnap){ snap = roomSnap; fromCloud = true; }
    else if (st.src === 'cloud'){
      setMsg('☁️ กำลังโหลดปลาที่คอมส่งมา...'); const m = await D.cloud.check(true); if (my !== st.build || !st.active) return;
      if (!m || !m.fish.length){ D.toast('ไม่พบปลาที่ส่งมาจากคอม จึงใช้ปลาในเครื่องนี้แทน', null, 4000); snap = D.snapshot(); }
      else { snap = { fish: m.fish, designs: {} }; fromCloud = true; }
    } else snap = D.snapshot();
    const all = snap.fish.filter(f => fromCloud || snap.designs[f.d]?.fd); pool = mixed(all);
    $('arN').max = Math.max(1, Math.min(40, pool.length)); if (st.count > +$('arN').max) st.count = +$('arN').max; $('arN').value = st.count; $('arNV').textContent = st.count + ' ตัว';
    if (!pool.length){ D.toast('ยังไม่มีปลาในทะเล สร้างปลาหรือปล่อยปลาตัวอย่างก่อนนะ'); return; }
    await fill(my);
  }
  const V = { O: new THREE.Vector3(), F: new THREE.Vector3(), ex: new THREE.Vector3(), ey: new THREE.Vector3(), tx: 1, ty: 1, ok: false }, tq = new THREE.Vector3();
  function viewBasis(){   // where the camera looks and how its picture maps to -1..1, to know which fish are on screen (works in WebXR and without)
    const o = rayO, d = rayD; viewRay(0, 0); V.O.copy(o); V.F.copy(d); viewRay(1, 0); let c = d.dot(V.F); V.ex.copy(d).addScaledVector(V.F, -c); V.tx = V.ex.length()/Math.max(.2, c); V.ex.normalize();
    viewRay(0, 1); c = d.dot(V.F); V.ey.copy(d).addScaledVector(V.F, -c); V.ty = V.ey.length()/Math.max(.2, c); V.ey.normalize(); V.ok = true;
  }
  function onScreen(a){   // sets a.ndx / a.ndy (screen position -1..1) and returns whether the fish is in the picture
    tq.set(a.pos.x - V.O.x, a.pos.y + st.fy - V.O.y, a.pos.z - V.O.z); const z = tq.dot(V.F); if (z < .15){ a.ndx = a.ndx || 0; return false; }
    a.ndx = tq.dot(V.ex)/(z*V.tx); a.ndy = tq.dot(V.ey)/(z*V.ty); return Math.abs(a.ndx) < 1.1 && Math.abs(a.ndy) < 1.1;
  }
  function pickInView(a){   // no area limit: always swim across what the camera sees, from one side of the screen to the other
    const s = a.disp, side = a.ndx ? -Math.sign(a.ndx) : (Math.random() < .5 ? -1 : 1), dd = Math.max(.9 + s*.8, rand(.9, 3.4)); viewRay(side*rand(.45, .92), rand(-.6, .6));
    a.tgt.set(rayO.x + rayD.x*dd, clamp(rayO.y + rayD.y*dd - st.fy, Math.max(.1, s*.3), Math.max(.5, ceil() - s*.2)), rayO.z + rayD.z*dd); a.tT = rand(3, 6);
  }
  function pickTarget(a){
    if (st.area === 'free' && V.ok) return pickInView(a);
    const s = a.disp, rmin = .6 + s*.7, cur = Math.atan2(a.pos.x - st.cx, a.pos.z - st.cz), az = cur + a.way*rand(.5, 1.3);   // keep circling the same way round you
    const rmax = Math.max(rmin + .4, limitR(az) - .3 - s*.35), r = rand(rmin, rmax);
    const lo = Math.max(.1, s*.3), hi = Math.max(lo + .2, ceil() - s*.2);
    a.tgt.set(st.cx + Math.sin(az)*r, rand(lo, hi), st.cz + Math.cos(az)*r); a.tT = rand(3, 8);
    if (Math.random() < .12) a.way = -a.way;
  }
  const des = new THREE.Vector3(), v3 = new THREE.Vector3();
  function swim(dt){
    const vy = st.vy - st.fy;   // the viewer's height above the floor
    viewBasis();
    for (const a of fish){
      a.vis = onScreen(a); a.offT = a.vis ? 0 : (a.offT || 0) + dt; if (st.area === 'free' && a.offT > 1.3){ a.offT = 0; pickInView(a); }
      a.disp = lerp(a.disp, a.s0*st.scale, Math.min(1, dt*3)); a.grp.scale.setScalar(a.disp); const s = Math.max(.05, a.disp);
      const sp = SPD[a.rec.role]*(.7 + .4*Math.sqrt(s)); a.tT -= dt;
      if (a.tT < 0 || a.pos.distanceTo(a.tgt) < .3 + s*.4) pickTarget(a);
      des.subVectors(a.tgt, a.pos).normalize().multiplyScalar(sp);
      if (a.feedT > 0 && st.touch){ a.feedT -= dt; feedFish(a, s, sp, dt); } else if (st.touch && hand.has) touchFish(a, s, dt);
      v3.set(a.pos.x - st.vx, a.pos.y - vy, a.pos.z - st.vz); const dc = v3.length(), minD = .5 + s*.7;   // never swim into the viewer
      if (dc < minD){ v3.normalize(); des.addScaledVector(v3, 1.2 + 2.2*(1 - dc/minD)); if (dc < minD*.6) a.pos.addScaledVector(v3, (minD*.6 - dc)*Math.min(1, dt*5)); }   // pushed out smoothly, never snapped
      a.vel.lerp(des, Math.min(1, dt*.9)); a.pos.addScaledVector(a.vel, dt);
      const dx = a.pos.x - st.cx, dz = a.pos.z - st.cz, r = Math.hypot(dx, dz), L = Math.max(.7, limitR(Math.atan2(dx, dz)) - .1 - s*.3);   // stay inside the room
      if (r > L){
        if (st.area === 'free'){ const pull = dt*(2.5 + (r - L)*2); a.vel.x -= dx/r*pull; a.vel.z -= dz/r*pull; }   // no wall: a gentle pull back toward you
        else { const k = L/r; a.pos.x = st.cx + dx*k; a.pos.z = st.cz + dz*k; }
      }
      a.pos.y = clamp(a.pos.y, Math.max(.08, s*.2), Math.max(.4, ceil()));
      if (a.sq > 0) a.sq = Math.max(0, a.sq - dt*1.1);
      const hs = Math.hypot(a.vel.x, a.vel.z), spd = a.vel.length(); let yr = 0;
      if (hs > .03){ let d = Math.atan2(-a.vel.z, a.vel.x) - a.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const t = d*Math.min(1, dt*2.5); a.yaw += t; yr = t/Math.max(dt, 1e-3); }
      a.pitch = lerp(a.pitch, clamp(Math.atan2(a.vel.y, hs + .2), -.6, .6), Math.min(1, dt*2)); a.bend = lerp(a.bend, clamp(-yr*.15, -.35, .35), Math.min(1, dt*4));
      const rel = Math.min(8, spd/Math.max(.25, s)), q = a.sq > 0 ? Math.min(1, a.sq) : 0;
      a.ph += dt*((2.2 + rel*2.5)/Math.max(.5, Math.sqrt(s))*2.4 + q*16); a.fph += dt*(3 + spd + q*10);   // a touched fish thrashes faster
      a.grp.position.copy(a.pos); a.grp.rotation.set(0, a.yaw, a.pitch);
      if (!a.vis && a.offT > .4) continue;   // out of the picture: no need to bend its body
      if (dc > 4 && (st.frame + a.pi) % 2) continue;   // far away: wiggle less often
      deformRig(a.m.rig, a.ph, a.fph, .05 + Math.min(.08, rel*.06) + q*.1, clamp(a.bend + a.sqSide*q*.55, -.8, .8));   // and curls its body away from the side that was touched
    }
  }

  /* ---------- 🖐️ touch the fish: no AI ----------
     Real hand: skin-colour pixels (YCbCr range) of a tiny 80x60 camera picture -> the biggest blob is your hand.
     Distance: you hold your arm fully out once (calibration); after that the size of the blob tells how far the hand is (half the size = twice as far).
     A see-through hand model, sized to your hand and turned like it, replaces the old ball, so you can judge where it is.
     Fish treat the model as a solid object. 👍 + shaking = feed: 1 shake calls small fish, 2 medium, 4 large. */
  const HW = 80, HH = 60, hand = { has: false, lost: 0, pos: new THREE.Vector3(), q: new THREE.Quaternion(), src: 'virtual', flipY: false, flipX: false, buf: new Uint8Array(HW*HH*4), px: new Uint8ClampedArray(HW*HH*4), err: '',
    hs: 1, ref: 0, cal: null, calMsg: '', ang: 0, thumb: false, dist: 0, m: '', model: null, models: [], learn: null, left: false, pu: .5, pv: .5, sk: null, rw: .043, refR: 0, tanH: .8, adj: { ps: 1, fl: 1, ft: 1, dx: 0, dy: 0 } };
  // the hand is drawn from what the camera really sees: a palm circle and up to five fingers (found in the picture), and each one is a solid thing for the fish
  const swPool = Array.from({ length: 24 }, () => ({ p: new THREE.Vector3(), r: 0 })); hand.sw = [swPool[0]];
  let hGL = null, hMesh = null, hCtx = null, hPrev = null; const pel = [];
  const hc = makeCanvas(HW, HH), ZAX = new THREE.Vector3(0, 0, 1), rollQ = new THREE.Quaternion();
  const rayO = new THREE.Vector3(), rayD = new THREE.Vector3(); let rayCos = 1;
  function viewRay(nx, ny){   // a ray out of the camera through screen point (nx, ny) in -1..1
    if (xr.on && xr.view){ const v = xr.view; rayO.copy(v.p); rayD.set(nx, ny, 1).applyMatrix4(v.inv); rayCos = Math.abs(rayD.z)/rayD.length(); rayD.normalize().applyQuaternion(v.q); }
    else { rayCos = 1; cam.updateMatrixWorld(); rayO.copy(cam.position); rayD.set(nx, ny, .5).unproject(cam).sub(cam.position).normalize(); }
  }
  const hView = { _v: null, set visible(v){ if (v === this._v) return; this._v = v; const c = $('arHandCv'); if (c) c.style.display = v ? 'block' : 'none'; } }, maskCv = makeCanvas(HW, HH), tA = new THREE.Vector3();
  function ensureHandMesh(){ if (!hMesh) hMesh = hView; }
  function toWorld(X, Y, dz, out){ viewRay(X/innerWidth*2 - 1, 1 - Y/innerHeight*2); return out.copy(rayO).addScaledVector(rayD, dz/Math.max(.3, rayCos)); }
  function layoutHand(){   // the solid balls that cover the real hand (screen circles) -> balls in the room at the hand's distance, which the fish bump into
    const sk = hand.sk; if (!sk) return; const A = hand.adj, d = hand.dist, k = 2*hand.tanH*d/innerWidth, arr = hand.sw; arr.length = 0;
    for (let i = 0; i < sk.spheres.length && i < 24; i++){ const s = sk.spheres[i], w = swPool[i]; toWorld(s.x + A.dx, s.y + A.dy, d, w.p); w.r = Math.max(.006, s.r*k*A.ps*.95); arr.push(w); }
    if (arr.length) hand.pos.copy(arr[0].p);
  }
  function drawHandView(){   // draws the see-through hand ON the camera picture, exactly where the real hand is: its silhouette + the balls the fish treat as solid
    const cv = $('arHandCv'); if (!cv) return; const W = innerWidth, H = innerHeight; if (cv.width !== W || cv.height !== H){ cv.width = W; cv.height = H; }
    const c = cv.getContext('2d'); c.clearRect(0, 0, W, H); const sk = hand.sk; if (!sk) return; const A = hand.adj;
    if (sk.mask){ c.imageSmoothingEnabled = true; c.drawImage(maskCv, 0, 0, W, H); }
    c.lineWidth = 2; c.strokeStyle = 'rgba(255,255,255,.8)'; c.fillStyle = 'rgba(255,255,255,.12)';
    for (const s of sk.spheres){ c.beginPath(); c.arc(s.x + A.dx, s.y + A.dy, Math.max(3, s.r*A.ps*.95), 0, 7); c.fill(); c.stroke(); }
    if (hand.dist){ c.font = '700 15px system-ui'; c.fillStyle = '#fff'; c.shadowColor = '#000'; c.shadowBlur = 4; c.fillText(Math.round(hand.dist*100) + ' ซม.', sk.C[0] - 18, sk.C[1] + 5); c.shadowBlur = 0; }
  }
  function defaultSk(){   // no camera picture: a fixed hand in the middle of the screen
    const W = innerWidth, H = innerHeight, tan = xr.on && xr.view ? xr.view.tanH : Math.tan(cam.fov*Math.PI/360)*cam.aspect, R = .043*W/(2*tan*st.hd), sp = [{ x: W/2, y: H/2, r: R }]; hand.tanH = tan;
    for (const [a, l] of [[-62, 1.8], [-22, 2.6], [-6, 2.9], [10, 2.7], [25, 2.2]]){ const r = a*Math.PI/180; sp.push({ x: W/2 + Math.sin(r)*R*l, y: H/2 - Math.cos(r)*R*l, r: R*.24 }); }
    return { C: [W/2, H/2], R, spheres: sp, thumb: false, mask: null };
  }
  /* ---- learn the hand: put your bare hand in the frame, the game remembers its colour and shape (no AI) and then follows exactly that ---- */
  const NONE = () => ({ best: null, lab: new Int16Array(HW*HH), bestAny: null });
  const mk = makeCanvas(HW, HH), FING = [[-.18, -.38], [-.06, -.48], [.06, -.42], [.18, -.3]]; let frKey = '', frLast = '', coreM = null, bgM = null;
  function handShape(c, cx, cy, S, g, left, arm, col = '#fff'){   // a hand drawn in simple strokes (units: 1 = frame height). g<0 = only the safe middle of it, g>0 = fatter
    c.save(); c.translate(cx, cy); c.scale(left ? -S : S, S); c.lineCap = 'round'; c.strokeStyle = c.fillStyle = col; const w = Math.max(.02, .105 + g);
    for (const [x, top] of FING){ c.lineWidth = w; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, top + (g < 0 ? .06 : 0)); c.stroke(); }
    c.lineWidth = w*1.1; c.beginPath(); c.moveTo(-.22, .12); c.lineTo(-.37, -.08 + (g < 0 ? .04 : 0)); c.stroke();
    c.fillRect(-.25 - g/2, -.1 - g/2, .5 + g, .38 + g);
    if (g >= 0) c.fillRect(-.14 - g/2, .25, .28 + g, arm ? 3 : .25);
    c.restore();
  }
  const mirrored = () => hand.left !== (hand.learn?.phase === 1);   // turning the hand over puts the thumb on the other side
  const frameS = () => Math.min(innerHeight*.56, innerWidth*.8/.85), frameY = () => innerHeight*.42;
  function frameMasks(){   // which of the 80x60 pixels lie inside the hand frame (core), and which are surely NOT hand (bg: outside the frame and not the arm coming up into it)
    const key = innerWidth + 'x' + innerHeight + mirrored(); if (key === frKey && coreM) return; frKey = key;
    const W = innerWidth, H = innerHeight, c = mk.getContext('2d', { willReadFrequently: true });
    const run = (g, arm) => { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, HW, HH); c.setTransform(HW/W, 0, 0, HH/H, 0, 0); handShape(c, W/2, frameY(), frameS(), g, mirrored(), arm); const d = c.getImageData(0, 0, HW, HH).data, m = new Uint8Array(HW*HH); for (let i = 0; i < m.length; i++) m[i] = d[i*4 + 3] > 160 ? 1 : 0; return m; };
    coreM = run(-.06, false); const o = run(.14, true); bgM = new Uint8Array(o.length); for (let i = 0; i < o.length; i++) bgM[i] = o[i] ? 0 : 1;
  }
  function drawFrame(on, good){
    const cv = $('arFrameCv'); if (!cv) return; $('arUI').classList.toggle('learning', !!on); if (!on){ cv.style.display = 'none'; frLast = ''; return; }
    const W = innerWidth, H = innerHeight, key = W + 'x' + H + (good ? 'g' : 'n') + mirrored(); cv.style.display = 'block'; if (key === frLast) return; frLast = key;
    cv.width = W; cv.height = H; const c = cv.getContext('2d'), S = frameS(), col = good ? '#7dffa0' : '#5fe0ff';
    c.shadowColor = col; c.shadowBlur = 20; c.globalAlpha = .9; handShape(c, W/2, frameY(), S, .03, mirrored(), false, col);
    c.shadowBlur = 0; c.globalCompositeOperation = 'destination-out'; c.globalAlpha = 1; handShape(c, W/2, frameY(), S, -.005, mirrored(), false);
    c.globalCompositeOperation = 'source-over'; c.globalAlpha = .13; handShape(c, W/2, frameY(), S, -.005, mirrored(), false, col);
  }
  const ecc = c => { const cx = c.sx/c.n, cy = c.sy/c.n, a = c.sxx/c.n - cx*cx, b = c.syy/c.n - cy*cy, d = c.sxy/c.n - cx*cy, rt = Math.sqrt(4*d*d + (a - b)**2), l1 = (a + b + rt)/2, l2 = (a + b - rt)/2; return Math.sqrt(Math.max(0, l2)/Math.max(1e-6, l1)); };   // 1 = round, 0 = a line
  function labelAll(m){   // every connected group of 1s, with its pixel count and moments
    const N = HW*HH, lab = new Int16Array(N), stack = [], cs = []; let id = 0;
    for (let s = 0; s < N; s++){
      if (!m[s] || lab[s]) continue; id++; const c = { id, n: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0 }; stack.length = 0; stack.push(s); lab[s] = id;
      while (stack.length){ const p = stack.pop(), x = p % HW, y = (p/HW) | 0; c.n++; c.sx += x; c.sy += y; c.sxx += x*x; c.syy += y*y; c.sxy += x*y;
        if (x > 0 && m[p - 1] && !lab[p - 1]){ lab[p - 1] = id; stack.push(p - 1); }
        if (x < HW - 1 && m[p + 1] && !lab[p + 1]){ lab[p + 1] = id; stack.push(p + 1); }
        if (y > 0 && m[p - HW] && !lab[p - HW]){ lab[p - HW] = id; stack.push(p - HW); }
        if (y < HH - 1 && m[p + HW] && !lab[p + HW]){ lab[p + HW] = id; stack.push(p + HW); } }
      cs.push(c);
    }
    return { lab, cs };
  }
  const mah = (M, cb, cr) => { const a = cb - M.cb, b = cr - M.cr; return M.inv[0]*a*a + 2*M.inv[1]*a*b + M.inv[2]*b*b; };
  function modelMask(){   // pixels whose colour is close to a learned hand colour (back of the hand, palm)
    const Ms = hand.models, px = hand.px, N = HW*HH, m = new Uint8Array(N);
    for (let i = 0; i < N; i++){ const o = i*4, r = px[o], g = px[o + 1], b = px[o + 2], y = .299*r + .587*g + .114*b, cb = 128 - .1687*r - .3313*g + .5*b, cr = 128 + .5*r - .4187*g - .0813*b;
      for (const M of Ms) if (Math.abs(y - M.y) < M.yTol && mah(M, cb, cr) < M.T*M.T){ m[i] = 1; break; } }
    const o = new Uint8Array(N); for (let i = 0; i < N; i++) if (m[i]){ const x = i % HW; if ((x > 0 && m[i - 1]) + (x < HW - 1 && m[i + 1]) + (i >= HW && m[i - HW]) + (i < N - HW && m[i + HW]) >= 2) o[i] = 1; }   // drop lonely specks
    return o;
  }
    function pickHand(m){   // among the groups of hand-coloured pixels: the one with a believable size and shape, and near where the hand was a moment ago
    const { lab, cs } = labelAll(m), M = hand.model, N = HW*HH; let best = null, bs = 0;
    for (const c of cs){ if (c.n < 30 || c.n > N*.7) continue; const r = Math.sqrt(c.n/M.n0); if (r < .2 || r > 4.5) continue;
      let sc = Math.sqrt(c.n)*Math.exp(-1.2*Math.abs(ecc(c) - M.ecc0));
      if (hand.has && Math.hypot((c.sx/c.n + .5)/HW - hand.pu, (c.sy/c.n + .5)/HH - hand.pv) < .22) sc *= 1.6;
      if (sc > bs){ bs = sc; best = c; } }
    return { best: best && { n: best.n, id: best.id, u: (best.sx/best.n + .5)/HW, v: (best.sy/best.n + .5)/HH }, lab, bestAny: best };
  }
  function trackBlob(){ if (hand.learn){ learnStep(); return NONE(); } if (!hand.models.length) return NONE(); return pickHand(modelMask()); }
  function learnStep(){   // while you hold your hand in the frame: is the inside of the frame one steady colour? keep samples of it (and of everything outside it)
    const L = hand.learn, now = performance.now(), px = hand.px, N = HW*HH; frameMasks();
    const cb = [], cr = []; for (let i = 0; i < N; i++) if (coreM[i]){ const o = i*4, r = px[o], g = px[o + 1], b = px[o + 2]; cb.push(128 - .1687*r - .3313*g + .5*b); cr.push(128 + .5*r - .4187*g - .0813*b); }
    if (cb.length < 20) return; const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1], mb = med(cb), mr = med(cr); let ok = 0;
    for (let k = 0; k < cb.length; k++) if (Math.abs(cb[k] - mb) < 10 && Math.abs(cr[k] - mr) < 10) ok++;
    L.fit = ok/cb.length;
    if (L.fit >= .65){
      if (!L.hold) L.hold = now;
      for (let i = 0; i < N; i++){ const o = i*4, r = px[o], g = px[o + 1], b = px[o + 2], y = .299*r + .587*g + .114*b, cbb = 128 - .1687*r - .3313*g + .5*b, crr = 128 + .5*r - .4187*g - .0813*b;
        if (coreM[i]){ if (i % 3 === 0 && Math.abs(cbb - mb) < 12 && Math.abs(crr - mr) < 12 && L.cs.length < 4500) L.cs.push(y, cbb, crr); }
        else if (bgM[i] && i % 5 === 0 && L.bs.length < 9000) L.bs.push(y, cbb, crr); }
    } else { L.hold = 0; L.cs.length = 0; L.bs.length = 0; }
    L.sec = L.hold ? Math.max(0, Math.ceil((2500 - (now - L.hold))/1000)) : 3; drawFrame(true, L.fit >= .65);
    if (L.hold && now - L.hold >= 2500) finishLearn();
  }
  function fitModel(cs, bs){   // flat [y,cb,cr,...] samples of the hand and of the background -> a colour model (mean, spread, how tight) or why not
    let S = []; for (let i = 0; i < cs.length; i += 3) S.push([cs[i], cs[i + 1], cs[i + 2]]); if (S.length < 60) return { err: 'few' };
    let M = null;
    for (let pass = 0; pass < 3; pass++){
      let my = 0, mb = 0, mr = 0; for (const s of S){ my += s[0]; mb += s[1]; mr += s[2]; } my /= S.length; mb /= S.length; mr /= S.length;
      let c11 = 0, c12 = 0, c22 = 0, vy = 0; for (const s of S){ const a = s[1] - mb, b = s[2] - mr; c11 += a*a; c12 += a*b; c22 += b*b; vy += (s[0] - my)**2; }
      c11 = Math.max(16, c11/S.length); c12 /= S.length; c22 = Math.max(16, c22/S.length); const det = Math.max(1e-3, c11*c22 - c12*c12);
      M = { y: my, cb: mb, cr: mr, inv: [c22/det, -c12/det, c11/det], yTol: clamp(3*Math.sqrt(vy/S.length) + 12, 32, 80), T: 3 };
      if (pass < 2){ S = S.filter(s => mah(M, s[1], s[2]) < 6); if (S.length < 40) return { err: 'few' }; }
    }
    const frac = (arr, T) => { let n = 0, h = 0; for (let i = 0; i < arr.length; i += 3){ n++; if (Math.abs(arr[i] - M.y) < M.yTol && mah(M, arr[i + 1], arr[i + 2]) < T*T) h++; } return n ? h/n : 0; };
    let T = 0; for (let t = 3.4; t >= 1.39; t -= .2) if (frac(bs, t) <= .03){ T = t; break; }   // as loose as possible while the background still stays out
    const tight = !T; if (!T) T = 1.4; M.T = T;
    return { M, hf: frac(cs, T), bf: frac(bs, T), tight };
  }
  function applyRef(){ if (!hand.refR || hand.src === 'xrdepth') return; const tan = xr.on && xr.view ? xr.view.tanH : Math.tan(cam.fov*Math.PI/360)*cam.aspect; hand.rw = hand.refR*2*tan*st.reach/innerWidth; }
  const newLearn = phase => ({ phase, fit: 0, hold: 0, sec: 3, cs: [], bs: [] });
  function finishLearn(){
    const L = hand.learn, ph = L.phase; drawFrame(false); hand.m = '';
    const r = fitModel(L.cs, L.bs), retry = t => { D.toast(t, null, 6000); hand.learn = newLearn(ph); hand.m = ''; drawFrame(true, false); setHandMsg(); };
    if (r.err) return retry('⚠️ เรียนรู้ไม่สำเร็จ: เห็นสีในกรอบน้อยเกินไป ลองใหม่ในที่สว่าง ๆ');
    if (r.bf > .2) return retry('⚠️ สีของมือคล้ายฉากหลังมากเกินไป (ปนกัน ' + Math.round(r.bf*100) + '%) ลองหันไปหาฉากหลังที่สีต่างจากมือ เช่น ผนังขาวหรือโต๊ะสีเข้ม แล้วเรียนรู้ใหม่');
    if (r.hf < .5) return retry('⚠️ สีในกรอบไม่นิ่งพอ วางมือให้เต็มกรอบและค้างไว้นิ่ง ๆ แล้วลองใหม่');
    hand.models = hand.models.concat([r.M]); hand.model = hand.models[0]; const { lab, cs } = labelAll(modelMask()), ov = new Map();
    for (let i = 0; i < HW*HH; i++) if (coreM[i] && lab[i]) ov.set(lab[i], (ov.get(lab[i]) || 0) + 1);
    let bid = 0, bo = 0; for (const [k, v] of ov) if (v > bo){ bo = v; bid = k; } const c = cs.find(q => q.id === bid);
    if (!c || c.n < 30){ hand.models.pop(); hand.model = hand.models[0] || null; return retry('⚠️ จับก้อนมือในกรอบไม่ติด ลองใหม่'); }
    const sk = skeleton({ best: { id: bid }, lab });
    if (ph === 0){
      hand.model.n0 = c.n; hand.model.ecc0 = ecc(c); hand.refR = sk ? sk.R : 0; applyRef(); hand.has = false; hand.lost = 9;
      D.toast(`✅ จำด้านที่ 1 แล้ว (สีตรง ${Math.round(r.hf*100)}%) · ต่อไป: พลิกมือให้อีกด้านหันเข้ากล้อง แล้ววางในกรอบ`, null, 5000);
      hand.learn = newLearn(1); drawFrame(true, false); setHandMsg(); return;
    }
    hand.learn = null; hand.has = false; hand.lost = 9; setHandMsg();
    D.toast('✅ จำมือทั้งสองด้านแล้ว · ชูมือเข้ากล้องได้เลย ถ้ามือจำลองไม่ตรง กด 🛠️ จัดมือจำลอง', null, 5000);
  }
  function startLearn(){
    if (hand.src === 'virtual' || hand.src === 'xrdepth') return D.toast(hand.src === 'xrdepth' ? 'เครื่องนี้ใช้เซนเซอร์ระยะ ไม่มีภาพสีให้เรียนรู้มือ' : 'โหมดนี้ไม่มีภาพกล้องให้เรียนรู้มือ');
    frameMasks(); hand.learn = newLearn(0); hand.model = null; hand.models = []; hand.has = false; hand.lost = 9; hand.m = ''; drawFrame(true, false); setHandMsg();
  }
  /* ---- cover the real hand with balls: the fattest spot first, then the next fattest uncovered spot, ... (palm, then fingers, then the arm). Only pixel counting, in real screen pixels ---- */
  function skeleton(blob){
    const id = blob.best.id, lab = blob.lab, N = HW*HH, sx = innerWidth/HW, sy = innerHeight/HH, cd = Math.hypot(sx, sy), dt = new Float32Array(N);
    for (let i = 0; i < N; i++) dt[i] = lab[i] === id ? 1e9 : 0;
    const g = (x, y) => x < 0 || y < 0 || x >= HW || y >= HH ? 0 : dt[y*HW + x];
    for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++){ const i = y*HW + x; if (dt[i]) dt[i] = Math.min(dt[i], g(x - 1, y) + sx, g(x, y - 1) + sy, g(x - 1, y - 1) + cd, g(x + 1, y - 1) + cd); }   // distance to the nearest non-hand pixel, in screen pixels
    for (let y = HH - 1; y >= 0; y--) for (let x = HW - 1; x >= 0; x--){ const i = y*HW + x; if (dt[i]) dt[i] = Math.min(dt[i], g(x + 1, y) + sx, g(x, y + 1) + sy, g(x + 1, y + 1) + cd, g(x - 1, y + 1) + cd); }
    const cov = new Uint8Array(N), out = []; let R1 = 0, n = 0;
    for (let i = 0; i < N; i++) if (lab[i] === id) n++;
    if (n < 12) return null;
    for (let k = 0; k < 24; k++){
      let bi = -1, bv = 0; for (let i = 0; i < N; i++) if (lab[i] === id && !cov[i] && dt[i] > bv){ bv = dt[i]; bi = i; }
      if (bi < 0) break; if (!R1) R1 = bv; if (k >= 3 && bv < .1*R1) break;
      const X = ((bi % HW) + .5)*sx, Y = (((bi/HW) | 0) + .5)*sy; out.push({ x: X, y: Y, r: bv });
      for (let i = 0; i < N; i++) if (lab[i] === id && !cov[i] && Math.hypot(((i % HW) + .5)*sx - X, (((i/HW) | 0) + .5)*sy - Y) < bv*1.2) cov[i] = 1;
    }
    if (!out.length) return null;
    // 👍: a thin single spike on top of a wide fist (one run of pixels in the top rows, narrow, and not too tall)
    let y0 = -1, thumb = false; const rw = new Float32Array(HH), runs = new Uint8Array(HH);
    for (let y = 0; y < HH; y++){ let w = 0, r = 0, prev = 0; for (let x = 0; x < HW; x++){ const on = lab[y*HW + x] === id ? 1 : 0; w += on; if (on && !prev) r++; prev = on; } rw[y] = w*sx; runs[y] = r; if (w && y0 < 0) y0 = y; }
    if (y0 >= 0){ let y1 = y0, wTop = rw[y0] || sx; while (y1 < HH - 1 && rw[y1 + 1] < 2.4*Math.max(wTop, sx*1.5) && runs[y1 + 1] <= 1) y1++;
      const hs = (y1 - y0 + 1)*sy; let one = true; for (let y = y0; y <= y1; y++) if (runs[y] !== 1) one = false;
      thumb = one && hs > .5*R1 && hs < 2.3*R1 && rw[y1] < .75*R1*2 && y1 + 1 < HH && rw[y1 + 1] > 1.8*rw[y1]; }
    const m = maskCv.getContext('2d'), im = m.createImageData(HW, HH); for (let i = 0; i < N; i++) if (lab[i] === id){ const o = i*4; im.data[o] = 255; im.data[o + 1] = 211; im.data[o + 2] = 181; im.data[o + 3] = 110; } m.putImageData(im, 0, 0);
    return { C: [out[0].x, out[0].y], R: R1, spheres: out, thumb, n, mask: true };
  }
  function showPrev(blob){
    if (!hPrev) hPrev = $('arHandPrev'); if (!hPrev) return; const x = hPrev.getContext('2d'), im = x.createImageData(HW, HH), id = blob.best?.id, core = hand.learn && coreM;
    for (let i = 0; i < HW*HH; i++){ const o = i*4, on = id && blob.lab[i] === id, t = core && core[i]; im.data[o] = on ? 80 : t ? 70 : hand.px[o]*.5; im.data[o + 1] = on ? 255 : t ? 200 : hand.px[o + 1]*.5; im.data[o + 2] = on ? 120 : t ? 255 : hand.px[o + 2]*.5; im.data[o + 3] = 255; }
    x.putImageData(im, 0, 0);
  }
  function orient(src, bottomUp){   // put the 80x60 picture upright, whichever way it arrived
    const fy = bottomUp !== hand.flipY, fx = hand.flipX;
    for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++){ const sy = fy ? HH - 1 - y : y, sx = fx ? HW - 1 - x : x, s = (sy*HW + sx)*4, d = (y*HW + x)*4; hand.px[d] = src[s]; hand.px[d + 1] = src[s + 1]; hand.px[d + 2] = src[s + 2]; hand.px[d + 3] = 255; }
  }
  const gs = { x: { dir: 0, ext: 0 }, y: { dir: 0, ext: 0 }, sx: 0, sy: 0, last: 0, fr: 0, th: 0 };
  function gesture(u, v, thumb, now){   // counts the strokes of a shake: every change of direction bigger than ~3 pixels
    const THR = .035; if (!gs.fr){ gs.x.ext = u; gs.y.ext = v; gs.x.dir = gs.y.dir = 0; gs.fr = 1; gs.th = thumb ? 1 : 0; return; }
    for (const [k, val, sk] of [[gs.x, u, 'sx'], [gs.y, v, 'sy']]){
      if (!k.dir){ if (Math.abs(val - k.ext) > THR){ k.dir = Math.sign(val - k.ext); k.ext = val; gs[sk]++; gs.last = now; } }
      else if ((val - k.ext)*k.dir > 0) k.ext = val;
      else if (Math.abs(val - k.ext) > THR){ k.dir = -k.dir; k.ext = val; gs[sk]++; gs.last = now; }
    }
    gs.fr++; if (thumb) gs.th++;
  }
  function gestureDone(now){
    if (!(gs.sx + gs.sy)) return; if (now - gs.last < 900) return;
    const strokes = Math.max(gs.sx, gs.sy), thumbOK = gs.th >= gs.fr*.4; gs.sx = gs.sy = 0; gs.x.dir = gs.y.dir = 0; gs.fr = gs.th = 0;
    if (strokes < 2){ return; }
    if (st.thumbReq && !thumbOK){ D.toast('👍 ยกนิ้วโป้งแล้วเขย่า จึงจะเป็นการให้อาหาร (หรือปิดข้อ "ต้องยกนิ้วโป้ง")', null, 3000); return; }
    feed(Math.floor(strokes/2));
  }
  function handFromBlob(blob, tanH, depthM){
    const now = performance.now(); hand.tanH = tanH; const miss = () => { hand.lost++; if (hand.lost > 6){ hand.has = false; hand.sk = null; } };
    if (!blob.best) return miss(); const sk = skeleton(blob); if (!sk) return miss();
    hand.lost = 0; const W = innerWidth, H = innerHeight;
    const d = depthM ? depthM : hand.refR ? clamp(st.reach*hand.refR/sk.R, .12, 1.6) : clamp(.043*W/(2*tanH*sk.R), .15, 1.4);   // depth sensor: the real distance. Otherwise: how much smaller the fattest part looks than when you learned it
    const old = hand.sk; if (old && hand.has && old.spheres.length === sk.spheres.length && sk.spheres.every((q, i) => Math.hypot(q.x - old.spheres[i].x, q.y - old.spheres[i].y) < 1.2*sk.R)){ const a = .55; sk.spheres.forEach((q, i) => { const o = old.spheres[i]; q.x = lerp(o.x, q.x, a); q.y = lerp(o.y, q.y, a); q.r = lerp(o.r, q.r, a); }); sk.C = [sk.spheres[0].x, sk.spheres[0].y]; }
    hand.dist = hand.has && hand.dist ? lerp(hand.dist, d, .5) : d; hand.sk = sk; hand.has = true; hand.thumb = sk.thumb; hand.pu = sk.C[0]/W; hand.pv = sk.C[1]/H; gesture(hand.pu, hand.pv, sk.thumb, now);
    if (hPrev){ const x = hPrev.getContext('2d'), kx = HW/W, ky = HH/H; x.strokeStyle = '#ffe14d'; x.lineWidth = 1; for (const q of sk.spheres){ x.beginPath(); x.ellipse(q.x*kx, q.y*ky, q.r*kx, q.r*ky, 0, 0, 7); x.stroke(); } }   // preview: the balls covering the hand
  }
  function readVideoHand(){
    if (!st.cam || !video.videoWidth) return false;
    if (!hCtx) hCtx = hc.getContext('2d', { willReadFrequently: true });
    const vw = video.videoWidth, vh = video.videoHeight, sa = innerWidth/innerHeight, va = vw/vh; let sx = 0, sy = 0, sw = vw, sh = vh;   // the part of the video that is on screen
    if (va > sa){ sw = vh*sa; sx = (vw - sw)/2; } else { sh = vw/sa; sy = (vh - sh)/2; }
    hCtx.drawImage(video, sx, sy, sw, sh, 0, 0, HW, HH); orient(hCtx.getImageData(0, 0, HW, HH).data, false);
    const blob = trackBlob(); showPrev(blob); handFromBlob(blob, Math.tan(cam.fov*Math.PI/360)*cam.aspect); return true;
  }
  const dep = new Float32Array(HW*HH);
  function readDepthHand(f){   // depth sensor (no camera picture needed): the nearest thing within arm's reach is the hand
    const v = xr.lastV; if (!v || !f.getDepthInformation) return false; const di = f.getDepthInformation(v); if (!di) return false;
    let near = 9; for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++){ const d = di.getDepthInMeters((x + .5)/HW, (y + .5)/HH); dep[y*HW + x] = d > 0 ? d : 9; if (d > .12 && d < near) near = d; }
    const m = new Uint8Array(HW*HH), lim = near + .17; if (near < .9) for (let i = 0; i < m.length; i++) m[i] = dep[i] < lim && dep[i] > .1 ? 1 : 0;
    for (let i = 0; i < HW*HH; i++){ const g = clamp(255*(1.3 - dep[i])/1.3, 0, 255); hand.px[i*4] = hand.px[i*4 + 1] = hand.px[i*4 + 2] = g; hand.px[i*4 + 3] = 255; }
    const blob = blobOf(m); showPrev(blob); let dm = 0;
    if (blob.best){ const ds = []; for (let i = 0; i < m.length; i++) if (blob.lab[i] === blob.best.id) ds.push(dep[i]); ds.sort((a, b) => a - b); dm = ds[ds.length >> 2]; }   // a near-quartile depth: the hand, not the arm behind it
    handFromBlob(blob, xr.view ? xr.view.tanH : .8, dm || 0); return true;
  }
  const XVS = '#version 300 es\nout vec2 uv; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); uv = p; gl_Position = vec4(p*2.-1., 0., 1.); }';
  const XFS = '#version 300 es\nprecision mediump float; uniform sampler2D t; in vec2 uv; out vec4 o; void main(){ o = vec4(texture(t, uv).rgb, 1.); }';
  function readXRHand(){   // WebXR camera-access: draw the camera image small into our own buffer and read it back
    const v = xr.lastV; if (!xr.camOK || !v?.camera || typeof XRWebGLBinding === 'undefined') return false;
    const gl = R.getContext(); if (!gl.createVertexArray) return false;
    if (!xr.bind) xr.bind = new XRWebGLBinding(xr.s, gl);
    const tex = xr.bind.getCameraImage(v.camera); if (!tex) return false;
    if (!hGL){
      const sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); return o; }, p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, XVS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, XFS)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('shader');
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, HW, HH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const sm = gl.createSampler(); gl.samplerParameteri(sm, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.samplerParameteri(sm, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.samplerParameteri(sm, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.samplerParameteri(sm, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      hGL = { p, fb, sm, vao: gl.createVertexArray(), loc: gl.getUniformLocation(p, 't') };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, hGL.fb); gl.viewport(0, 0, HW, HH); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.useProgram(hGL.p); gl.bindVertexArray(hGL.vao); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.bindSampler(0, hGL.sm); gl.uniform1i(hGL.loc, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, HW, HH, gl.RGBA, gl.UNSIGNED_BYTE, hand.buf);
    gl.bindSampler(0, null); gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); R.resetState();   // give the GL state back to three.js
    orient(hand.buf, true); const blob = trackBlob(); showPrev(blob); handFromBlob(blob, xr.view ? xr.view.tanH : .8); return true;
  }
  function updateHand(dt){
    if (!st.touch) return; ensureHandMesh(); const now = performance.now(), real = st.frame % 4 === 0;
    if (hand.src === 'video'){ if (real && !readVideoHand()) setHandSrc('virtual'); }
    if (hand.src === 'virtual'){ hand.has = true; hand.dist = st.hd; hand.rw = .043; hand.sk = defaultSk(); hand.adjDirty = true; }
    const fitOn = $('arFit').style.display !== 'none';   // the fit panel is open: always show the model, even before a real hand was found, so it can be lined up
    if (fitOn && !hand.has){ hand.sk = defaultSk(); hand.dist = hand.dist || st.hd; hand.adjDirty = true; }
    if (hand.has) layoutHand();
    hMesh.visible = (hand.has || fitOn) && st.phase === 'swim'; if (hMesh.visible && (real || hand.adjDirty)){ drawHandView(); hand.adjDirty = false; }
    gestureDone(now);
    for (let i = pel.length - 1; i >= 0; i--){ const p = pel[i]; p.t -= dt; p.v.y -= .05*dt; p.m.position.addScaledVector(p.v, dt); if (p.t <= 0){ scene.remove(p.m); pel.splice(i, 1); } }
    if (real) setHandMsg();
  }
  function setHandSrc(s){
    hand.src = s; hand.has = s === 'virtual'; hand.lost = 0; hand.cal = null; hand.calMsg = ''; hand.m = ''; hand.learn = null; drawFrame(false);
    const v = s === 'virtual', dp = s === 'xrdepth'; $('arHandPrev').style.display = v ? 'none' : 'block'; $('arHandD').parentElement.style.display = v ? 'flex' : 'none'; $('arHandFlip').style.display = v || dp ? 'none' : ''; $('arHandCal').style.display = $('arHandLR').style.display = v || dp ? 'none' : ''; $('arCamMode').style.display = (v || dp) && xr.on ? '' : 'none'; $('arReach').parentElement.style.display = v || dp ? 'none' : 'flex';
    setHandMsg();
  }
  function setHandMsg(){
    const real = hand.src === 'video' || hand.src === 'xrcam', h = hand.learn ? 'L' + hand.learn.phase + Math.round(hand.learn.fit*20) + '.' + hand.learn.sec : real && !hand.models.length ? 'm' : hand.src === 'virtual' ? 'v' : hand.has ? 'y' + Math.round(hand.dist*20) + (hand.thumb ? 't' : '') : 'n' + (hand.ref ? 'r' : ''); if (hand.m === h) return; hand.m = h;
    $('arLearnSkip').style.display = hand.learn ? '' : 'none'; if (hand.learn) $('arLearnSkip').textContent = hand.learn.phase ? 'ข้าม (ใช้ด้านเดียว)' : 'ยกเลิก';
    $('arHandMsg').innerHTML = hand.learn ? `🖐️ <b>ขั้น ${hand.learn.phase + 1}/2 · ${hand.learn.phase ? 'หงายมือ (ฝ่ามือหันเข้ากล้อง)' : 'คว่ำมือ (หลังมือหันเข้ากล้อง)'}</b> วางมือเปล่า ๆ ให้พอดีกรอบบนจอ ถือห่างราว ${Math.round(st.reach*100)} ซม.<br>${Math.round(hand.learn.fit*100)}% พอดี · ` + (hand.learn.hold ? `<b>ค้างนิ่ง ๆ อีก ${hand.learn.sec} วิ</b>` : 'ขยับจนกรอบเป็นสีเขียว')
      : real && !hand.models.length ? '🖐️ ยังไม่รู้จักมือคุณ กด <b>เรียนรู้มือ</b> แล้ววางมือในกรอบ เกมจะจำสีและรูปทรงของสิ่งที่อยู่ในกรอบว่าเป็นมือ'
      : hand.src === 'virtual' ? '🖐️ <b>ตอนนี้ยังไม่ได้ตามมือจริง</b> โมเดลมือจึงค้างอยู่กลางจอ' + (hand.why ? '<br>สาเหตุ: ' + hand.why : '') + '<br>👉 <b>กดปุ่ม “ใช้กล้องธรรมดา” ด้านล่าง</b> เพื่อให้เกมเห็นมือคุณ (โหมดนี้เปิดเป็นหน้าเว็บแยก ไม่ใช่ AR จริง) หรือ' + '<br>ขยับมือถือให้มือโปร่งแสงไปโดนปลา ปรับระยะด้วยแถบด้านล่าง ใช้ปุ่ม 🍞 ให้อาหารแทนการเขย่ามือ'
      : hand.src === 'xrdepth' ? (hand.has ? `🖐️ ใช้เซนเซอร์ระยะของเครื่อง · วัตถุที่ใกล้ที่สุด (ควรเป็นมือ) ห่าง <b>${Math.round(hand.dist*100)} ซม.</b>${hand.thumb ? ' · 👍' : ''}<br>ชูมือเปล่า ๆ ไว้ข้างหน้า อย่าให้มีของอื่นใกล้กล้องกว่ามือ` : '🖐️ ใช้เซนเซอร์ระยะของเครื่อง · ยังไม่เห็นมือ ชูมือให้ห่างกล้อง 20–90 ซม. และอย่าให้มีของอื่นใกล้กว่ามือ')
      : hand.has ? `🖐️ จับมือได้ · ห่างประมาณ <b>${Math.round(hand.dist*100)} ซม.</b>${hand.thumb ? ' · 👍' : ''}<br><span class="muted">เงาโปร่งใสบนจอ = มือที่เกมเห็น วงกลม = ก้อนที่ปลาชน ถ้าตำแหน่งชนไม่ตรง กด 🛠️ จัดมือจำลอง</span>`
      : '🖐️ ยังไม่เห็นมือ · ชูมือเข้ากล้อง (หาสิ่งที่สีและรูปทรงเหมือนที่เรียนรู้ไว้) · ถ้าจับผิด กดเรียนรู้ใหม่ตรงที่ที่จะเล่น';
  }
  function setTouch(on){
    st.touch = on; $('arTouch').classList.toggle('on', on); $('arHandBox').style.display = on ? 'flex' : 'none'; $('arTouch').textContent = on ? '🖐️ โหมดสัมผัส: เปิด (แตะปิด)' : '🖐️ โหมดสัมผัสปลา';
    if (!on){ hand.has = false; hand.cal = null; hand.calMsg = ''; hand.learn = null; drawFrame(false); if (hMesh) hMesh.visible = false; hand.sk = null; for (const p of pel) scene.remove(p.m); pel.length = 0; for (const a of fish) a.feedT = 0; return; }
    ensureHandMesh(); hand.nocam = 0; if (xr.on && xr.lastV?.camera) xr.camOK = true;
    hand.why = xr.on ? (xr.camOK || xr.depthOK ? '' : 'เบราว์เซอร์/เครื่องนี้ไม่ให้เกมอ่านทั้งภาพกล้อง (camera-access) และเซนเซอร์ระยะ (depth-sensing) ใน AR') : st.cam ? '' : 'ไม่ได้อยู่ในโหมด AR จริง (WebXR) และหน้านี้เปิดกล้องเองไม่ได้ จึงไม่มีภาพให้หามือ';
    setHandSrc(xr.on && xr.camOK ? 'xrcam' : xr.on && xr.depthOK ? 'xrdepth' : st.cam && !xr.on ? 'video' : 'virtual');
    if (hand.src === 'video' || hand.src === 'xrcam') startLearn();   // first thing: show the frame and learn the hand
  }
  const fwd = new THREE.Vector3(), cp = new THREE.Vector3(), away = new THREE.Vector3(), goal = new THREE.Vector3();
  function touchFish(a, s, dt){   // the hand model is solid: the fish swims round it, and if it is really touched it thrashes
    const cy = Math.cos(a.pitch); fwd.set(Math.cos(a.yaw)*cy, Math.sin(a.pitch), -Math.sin(a.yaw)*cy);
    const bodyR = Math.max(.035, s*.14), near0 = .22 + s*.25; let dmin = 1e9, kmin = 0, hit = null, over = 0;
    for (const k of [-.4, -.2, 0, .2, .4]){ cp.copy(a.pos).addScaledVector(fwd, k*s);
      for (const w of hand.sw){ const dd = cp.distanceTo(w.p) - (bodyR + w.r); if (dd < dmin){ dmin = dd; kmin = k; hit = w; over = dd; } } }
    if (dmin > near0) return;
    cp.copy(a.pos).addScaledVector(fwd, kmin*s); away.subVectors(cp, hit.p); if (away.lengthSq() < 1e-8) away.set(rand(-1, 1), .3, rand(-1, 1)); away.normalize();
    des.addScaledVector(away, 1.6*(1 - clamp(dmin, 0, near0)/near0));   // swim round it
    if (dmin < 0){   // contact
      a.pos.addScaledVector(away, -dmin*.9); a.vel.addScaledVector(away, 1.4 + 1.2*s); a.sq = 1;
      const lx = -Math.sin(a.yaw), lz = -Math.cos(a.yaw); a.sqSide = (lx*(hit.p.x - a.pos.x) + lz*(hit.p.z - a.pos.z)) >= 0 ? 1 : -1;   // the body curls away from the side that was touched
    }
  }
  /* ---------- 🍞 feeding: 👍 + shake ---------- */
  const pelGeo = new THREE.SphereGeometry(.008, 6, 4), pelMat = new THREE.MeshBasicMaterial({ color: 0xc98b3a });
  function feed(n){
    if (!fish.length) return; const cls = n >= 4 ? 'l' : n >= 2 ? 'm' : 's', N = fish.length, sorted = [...fish].sort((p, q) => p.s0 - q.s0), t = Math.max(1, Math.ceil(N/3));
    let grp = cls === 's' ? sorted.slice(0, t) : cls === 'm' ? sorted.slice(t, 2*t) : sorted.slice(-t); if (!grp.length) grp = [sorted[cls === 's' ? 0 : cls === 'm' ? N >> 1 : N - 1]];
    grp = grp.sort(() => Math.random() - .5).slice(0, cls === 's' ? 5 : cls === 'm' ? 3 : 2);
    for (const a of grp){ a.feedT = 14; a.nib = rand(.3, 1); a.fi = (Math.random()*hand.sw.length) | 0; }
    for (let i = 0; i < 12; i++){ const m = new THREE.Mesh(pelGeo, pelMat); m.position.copy(hand.pos).add(new THREE.Vector3(rand(-.04, .04), rand(-.02, .04), rand(-.04, .04))); scene.add(m); pel.push({ m, v: new THREE.Vector3(rand(-.08, .08), rand(-.05, .02), rand(-.08, .08)), t: rand(1.5, 2.6) }); }
    D.toast(`🍞 ให้อาหาร${n >= 4 ? ' (เขย่า 4 ครั้ง)' : ''}: เรียกปลา${cls === 's' ? 'ตัวเล็ก' : cls === 'm' ? 'ตัวปานกลาง' : 'ตัวใหญ่'} ${grp.length} ตัวมาตอดมือ`, null, 3500);
  }
  function feedFish(a, s, sp, dt){   // swim to the hand and nibble it
    const w = hand.sw[a.fi] || hand.sw[0], dir0 = away.subVectors(a.pos, w.p); if (dir0.lengthSq() < 1e-8) dir0.set(0, 1, 0); dir0.normalize();
    goal.copy(w.p).addScaledVector(dir0, w.r + s*.14 + .015); const d = a.pos.distanceTo(goal);
    des.subVectors(goal, a.pos).normalize().multiplyScalar(sp*(d > s*1.2 ? 1.8 : .5));
    if (d < s*.45 + .06){ a.nib -= dt; if (a.nib < 0){ a.nib = rand(.45, 1.1); a.sq = .35; a.sqSide = Math.random() < .5 ? -1 : 1; a.fi = (Math.random()*hand.sw.length) | 0; a.vel.addScaledVector(dir0, .6); } }   // a little peck, then another spot on the hand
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
    $('arScan').style.display = p === 'scan' ? 'flex' : 'none'; $('arSwim').style.display = p === 'swim' ? 'flex' : 'none';
    $('arCross').style.display = $('arAim').style.display = p === 'scan' && st.area === 'manual' ? 'block' : 'none';
    if (p !== 'swim' && st.touch) setTouch(false);
    $('arPerm').style.display = p === 'perm' ? 'flex' : 'none';
    for (const b of document.querySelectorAll('.arPhotoBtn')) b.style.display = st.cam || xr.on ? 'none' : '';   // no live camera: offer photos of the room instead
    if (p === 'scan') drawMarks();
    $('arStep').textContent = p === 'scan' ? 'ขั้นที่ 2/3 · สแกนห้อง' : p === 'swim' ? 'ขั้นที่ 3/3 · ปลาว่ายทั่วห้อง' : '';
  }
  function markCount(){ const n = st.marks.length; $('arMarkN').textContent = !n ? 'ยังไม่ปักหมุด (ปลาจะว่ายในพื้นที่มาตรฐานรัศมี 4.5 ม. และทะลุของได้)' : n < 3 ? `ปักแล้ว ${n} หมุด · ต้องมีอย่างน้อย 3 มุมเพื่อปิดพื้นที่` : `ปักแล้ว ${n} หมุด ✅ พื้นที่ปิดแล้ว (เพิ่มมุมได้อีก)`; }
  function setArea(a){
    st.area = a; $('arModeManual').classList.toggle('on', a === 'manual'); $('arModeFree').classList.toggle('on', a === 'free');
    $('arManual').style.display = a === 'manual' ? 'flex' : 'none'; $('arFreeNote').style.display = a === 'free' ? 'block' : 'none';
    $('arCross').style.display = $('arAim').style.display = st.phase === 'scan' && a === 'manual' ? 'block' : 'none';
    drawMarks(); markCount();
  }
  $('arModeManual').onclick = () => setArea('manual'); $('arModeFree').onclick = () => setArea('free');
  $('arC').oninput = e => { st.ceilH = +e.target.value; $('arCV').textContent = st.ceilH.toFixed(1) + ' ม.'; };
  $('arTouch').onclick = () => setTouch(!st.touch);
  $('arHandCal').onclick = startLearn;
  $('arLearnSkip').onclick = () => { const L = hand.learn; if (!L) return; hand.learn = null; drawFrame(false); hand.m = ''; if (!L.phase){ hand.models = []; hand.model = null; } hand.has = false; hand.lost = 9; setHandMsg(); if (L.phase) D.toast('✅ ใช้เฉพาะด้านแรก ถ้าพลิกมือแล้วจับไม่ติด กด “เรียนรู้มือ” ใหม่', null, 4000); };
  $('arFitBtn').onclick = () => { const f = $('arFit'); f.style.display = f.style.display === 'none' ? 'flex' : 'none'; };
  for (const [id, k, sc] of [['arFPS', 'ps', .01], ['arFDX', 'dx', 1], ['arFDY', 'dy', 1]]) $(id).oninput = e => { hand.adj[k] = +e.target.value*sc; hand.adjDirty = true; };
  $('arFReset').onclick = () => { hand.adj = { ps: 1, fl: 1, ft: 1, dx: 0, dy: 0 }; for (const [id, v] of [['arFPS', 100], ['arFDX', 0], ['arFDY', 0]]) $(id).value = v; hand.adjDirty = true; };
  $('arCamMode').onclick = () => {   // WebAR gave no camera picture: use the plain camera instead (needs the game as its own page, not inside claude.ai)
    const GH = 'https://nutputsorn2547-ai.github.io/fish-farm-3d/#arcam';
    if (/github\.io$/.test(location.hostname)){ camOnly = true; leave(); setTimeout(() => enter('local'), 400); return; }
    const w = window.open(GH, '_blank'); if (!w) D.toast('เปิดลิงก์นี้ในเบราว์เซอร์: ' + GH, null, 9000);
  };
  $('arHandLR').onclick = () => { hand.left = !hand.left; $('arHandLR').textContent = hand.left ? '🤚 กรอบมือซ้าย (แตะสลับ)' : '🖐️ กรอบมือขวา (แตะสลับ)'; if (hand.src === 'video' || hand.src === 'xrcam') startLearn(); };
  $('arReach').oninput = e => { st.reach = +e.target.value/100; $('arReachV').textContent = Math.round(st.reach*100) + ' ซม.'; applyRef(); };
  $('arThumb').onclick = () => { st.thumbReq = !st.thumbReq; $('arThumb').textContent = st.thumbReq ? '👍 ต้องยกนิ้วโป้งตอนเขย่า: เปิด' : '👍 ต้องยกนิ้วโป้งตอนเขย่า: ปิด (เขย่ามือเฉย ๆ ก็ได้)'; };
  for (const [id, n] of [['arFeed1', 1], ['arFeed2', 2], ['arFeed4', 4]]) $(id).onclick = () => { if (!st.touch) setTouch(true); feed(n); };
  $('arHandFlip').onclick = () => { if (!hand.flipY && !hand.flipX) hand.flipY = true; else if (hand.flipY && !hand.flipX) hand.flipX = true; else if (hand.flipY) hand.flipY = false; else { hand.flipX = false; } };   // cycles: normal → ⇅ → ⇅+↔ → ↔
  $('arHandD').oninput = e => { st.hd = +e.target.value/100; $('arHandDV').textContent = Math.round(st.hd*100) + ' ซม.'; };
  $('arH').oninput = e => { st.h = +e.target.value; $('arHV').textContent = st.h.toFixed(2) + ' ม.'; };
  for (const b of document.querySelectorAll('[data-arh]')) b.onclick = () => { st.h = +b.dataset.arh; $('arH').value = st.h; $('arHV').textContent = st.h.toFixed(2) + ' ม.'; };
  $('arMark').onclick = () => { const m = aim(); if (!m) return D.toast(xr.on ? 'เล็งไปที่พื้นผิวจริงก่อน (จนเห็นวงกลมสีฟ้า) แล้วกดปัก' : 'เล็งต่ำลงไปที่พื้นก่อน (มุมห้อง หรือจุดที่พื้นชนกำแพง)'); st.marks.push({ x: m.x, z: m.z }); drawMarks(); markCount(); D.toast(`📍 ปักหมุดที่ ${st.marks.length} (ห่างประมาณ ${m.d.toFixed(1)} ม.)`, null, 1800); };
  $('arUndo').onclick = () => { st.marks.pop(); drawMarks(); markCount(); };
  $('arClear').onclick = () => { st.marks = []; drawMarks(); markCount(); };
  $('arGo').onclick = () => { setPhase('swim'); D.toast(st.area === 'free' ? '♾️ ไม่จำกัดพื้นที่: เดินดูปลาได้เรื่อย ๆ ปลาว่ายทะลุของได้' : polyOK() ? `🐟 ปลาว่ายอยู่ในพื้นที่ที่คุณกำหนด (${st.marks.length} มุม)` : '🐟 ปล่อยปลาแล้ว (ยังปักไม่ครบ 3 มุม จึงใช้พื้นที่มาตรฐาน)', null, 4000); };
  $('arRescan').onclick = () => { st.auto = []; setPhase('scan'); markCount(); };
  $('arAgain').onclick = () => populate();
  $('arS').oninput = e => { st.scale = +e.target.value/100; $('arSV').textContent = e.target.value + '%' + (+e.target.value === 100 ? ' (ขนาดจริง)' : ''); };
  $('arN').oninput = e => { st.count = +e.target.value; $('arNV').textContent = st.count + ' ตัว'; fill(st.build); };
  $('arX').onclick = () => leave();
  $('arS').value = Math.round(st.scale*100); $('arC').value = st.ceilH; $('arCV').textContent = st.ceilH.toFixed(1) + ' ม.';

  /* ---------- enter · frame · exit ---------- */
  let camOnly = false;   // plain camera (no WebAR session): the only way to get camera pictures on phones whose WebAR gives none
  async function enter(src = 'local'){
    if (st.active) return; st.src = src; st.active = true; D.onEnter(); D.cloud.setAr(true);
    document.body.classList.add('ar'); document.body.classList.remove('arnocam');
    ensureGL(); st.marks = []; st.auto = []; st.yaw = 0; st.pitch = 0; st.err = ''; xr.err = ''; st.frame = 0; st.cx = st.cz = 0; st.fy = 0; ori = null; markCount(); setPhase('boot'); $('arScan').style.display = $('arSwim').style.display = 'none';
    msgBase = ''; setMsg('📷 กำลังเปิดโหมด AR...'); $('arStep').textContent = 'ขั้นที่ 1/3 · เปิดกล้อง';
    await xrReady;
    if (!camOnly && xr.supported && await startXR()){   // the browser asks for the camera itself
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
  function proceed(){ msgBase = `${camText()}${xr.on ? '' : ` · ${st.gyro ? '🧭 หมุนตามมือถือ' : '👆 ลากนิ้วเพื่อหันมอง'}`}`; setPhase('scan'); setMsg(); setArea(st.area); }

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
      if (vp){ const p = vp.transform.position; st.vx = p.x; st.vy = p.y; st.vz = p.z; if (!st.cInit){ st.cInit = true; st.cx = p.x; st.cz = p.z; if (!xr.floor) st.fy = p.y - st.h; }
        const v = vp.views[0]; xr.lastV = v; if (v){ const o = v.transform.orientation, vv = xr.view || (xr.view = { inv: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), tanH: .8 });
          vv.inv.fromArray(v.projectionMatrix).invert(); vv.p.set(p.x, p.y, p.z); vv.q.set(o.x, o.y, o.z, o.w); vv.tanH = 1/v.projectionMatrix[0]; vv.p.set(v.transform.position.x, v.transform.position.y, v.transform.position.z); } }
      if (st.area === 'free'){ const k = Math.min(1, dt*.6); st.cx = lerp(st.cx, st.vx, k); st.cz = lerp(st.cz, st.vz, k); }   // no limit: the fish's area travels with you
      else if (polyOK()){ const c = polyCenter(); st.cx = c.x; st.cz = c.z; }
      else { st.cx = lerp(st.cx, st.vx, Math.min(1, dt*.15)); st.cz = lerp(st.cz, st.vz, Math.min(1, dt*.15)); }
      fg.position.y = markG.position.y = st.fy;
      if (st.phase === 'scan') xrScan(xf);
    } else {
      st.vx = 0; st.vy = st.h; st.vz = 0; st.fy = 0;
      if (polyOK()){ const c = polyCenter(); st.cx = c.x; st.cz = c.z; } else st.cx = st.cz = 0;
      cam.position.set(0, st.h, 0);
      if (st.gyro && ori) cam.quaternion.copy(deviceQuat(ori)); else cam.rotation.set(st.pitch, st.yaw, 0, 'YXZ');
    }
    if (st.phase === 'scan'){ const m = aim(); $('arAim').textContent = m ? `เล็งที่${xr.on ? 'พื้นผิว' : 'พื้น'}ห่างประมาณ ${m.d.toFixed(1)} ม.` : xr.on ? '🔎 ขยับมือถือช้า ๆ ให้เห็นพื้นหรือผนังจนมีวงกลมสีฟ้าขึ้น' : '⬇️ ก้มกล้องลงเล็งที่พื้น (ตรงที่พื้นชนผนัง/ขาเฟอร์นิเจอร์)'; if (xr.on && st.frame % 30 === 0) markCount(); }
    if (st.phase === 'swim'){ updateHand(Math.min(dt, .05)); swim(Math.min(dt, .05)); } else if (hMesh) hMesh.visible = false;
    R.render(scene, cam);
    if (xr.on && st.touch && hand.src === 'xrdepth' && st.phase === 'swim' && st.frame % 4 === 0){ try { if (readDepthHand(xf)) hand.nocam = 0; else if (++hand.nocam > 20){ hand.why = 'เซนเซอร์ระยะไม่ส่งข้อมูลมา'; setHandSrc('virtual'); } } catch (e){ console.warn('depth', e); hand.why = 'อ่านเซนเซอร์ระยะไม่สำเร็จ (' + (e.message || e) + ')'; setHandSrc('virtual'); } }
    if (xr.on && st.touch && hand.src === 'xrcam' && st.phase === 'swim' && st.frame % 4 === 0){ try { if (readXRHand()) hand.nocam = 0; else if (++hand.nocam > 20){ hand.why = 'WebXR ไม่ส่งภาพกล้องมาให้อ่าน'; setHandSrc(xr.depthOK ? 'xrdepth' : 'virtual'); } } catch (e){ console.warn('hand', e); hand.why = 'อ่านภาพกล้องไม่สำเร็จ (' + (e.message || e) + ')'; setHandSrc(xr.depthOK ? 'xrdepth' : 'virtual'); } }   // read the camera after drawing, so three.js state is never disturbed mid-frame
  }
  function leave(){ if (xr.s){ try { xr.s.end(); } catch { exit(); } } else exit(); }
  function exit(){
    if (!st.active) return; st.active = false; st.build++; st.phase = 'off'; document.body.classList.remove('ar', 'arnocam');
    const s = xr.s; if (s){ try { s.removeEventListener('end', onXREnd); s.end(); } catch {} } xrCleanup();
    removeEventListener('deviceorientation', onOri); ori = null; st.gyro = false; stopCam(); clearFish(); pool = []; snap = null;
    for (const c of [...photoG.children]){ photoG.remove(c); c.geometry.dispose(); c.material.map?.dispose(); c.material.dispose(); }
    setTouch(false); if (R){ clearMarks(); if (!xr.on) R.clear(); }
    D.cloud.setAr(false); D.onExit();
  }

  /* ---------- 📲 connect the phone first (computer) · start button (phone) ---------- */
  const touch = matchMedia('(pointer: coarse)').matches, LINK = 'https://nutputsorn2547-ai.github.io/fish-farm-3d/#arcam';
  const lm = $('arLinkModal'), sm = $('arStart'); let qrDone = false, linkT = 0;
  function linkStatus(){
    if (lm.style.display === 'none'){ clearInterval(linkT); return; }
    if (!onGH) $('arLinkMsg').textContent = '⚠️ รหัสห้องใช้ได้เมื่อเปิดเกมผ่านหน้า GitHub บนคอม (ลิงก์ด้านล่าง) ไม่ใช่ผ่าน claude.ai';
  }
  async function openLink(){
    lm.style.display = 'flex'; $('arUrl').textContent = LINK; linkStatus(); clearInterval(linkT); linkT = setInterval(linkStatus, 700);
    if (onGH) hostRoom(); else $('arRoomCode').textContent = '—';
    if (qrDone) return;
    try { const mod = await Promise.race([import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm'), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]); const qrcode = mod.default || mod;
      const q = qrcode(0, 'M'); q.addData(LINK); q.make(); const n = q.getModuleCount(), cs = 6, c = $('arQR'); c.width = c.height = (n + 8)*cs; const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000'; for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + 4)*cs, (r + 4)*cs, cs, cs);
      c.style.display = 'block'; qrDone = true;
    } catch (e){ console.warn(e); $('arQR').style.display = 'none'; }
  }

  /* ---------- 🔑 room code: the computer (GitHub page) hands its fish to the phone over a direct WebRTC link ---------- */
  const onGH = /github\.io$/.test(location.hostname), PFX = 'ffarm3d-', ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let peerLib = null, hostPeer = null, roomCode = '';
  const loadPeer = () => peerLib || (peerLib = window.Peer ? Promise.resolve(window.Peer) : new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js'; sc.onload = () => window.Peer ? res(window.Peer) : rej(new Error('peerjs')); sc.onerror = () => rej(new Error('โหลดตัวเชื่อมไม่ได้')); document.head.appendChild(sc); }));
  const newCode = () => Array.from({ length: 5 }, () => ALPHA[Math.floor(Math.random()*ALPHA.length)]).join('');
  function roomPayload(){
    const sn = D.snapshot(true), used = new Set(sn.fish.map(f => f.d)), designs = {};
    for (const k of used) if (sn.designs[k]) designs[k] = { urls: sn.designs[k].urls };
    return JSON.stringify({ fish: sn.fish, designs });
  }
  async function hostRoom(){
    if (hostPeer) return; $('arRoomCode').textContent = '...'; $('arRoomSt').textContent = '⏳ กำลังสร้างห้อง...';
    try { const Peer = await loadPeer();
      for (let tries = 0; tries < 6; tries++){
        const code = newCode();
        const ok = await new Promise(res => { const pr = new Peer(PFX + code); const t = setTimeout(() => { try { pr.destroy(); } catch {} res(false); }, 12000);
          pr.on('open', () => { clearTimeout(t); hostPeer = pr; roomCode = code; res(true); });
          pr.on('error', e => { clearTimeout(t); try { pr.destroy(); } catch {} res(e.type === 'unavailable-id' ? null : false); }); });
        if (ok) break; if (ok === false) throw new Error('ต่อเซิร์ฟเวอร์จับคู่ไม่ได้');
      }
      if (!hostPeer) throw new Error('สร้างห้องไม่ได้');
      $('arRoomCode').textContent = roomCode; $('arRoomSt').textContent = '⏳ รอโทรศัพท์กรอกรหัสนี้...';
      hostPeer.on('connection', conn => { conn.on('open', async () => {
        try { $('arRoomSt').textContent = '📤 กำลังส่งปลา...'; const js = roomPayload(), CH = 60000, n = Math.ceil(js.length/CH);
          conn.send({ t: 'start', n, len: js.length });
          for (let i = 0; i < n; i++){ conn.send({ t: 'c', i, s: js.slice(i*CH, (i + 1)*CH) }); while (conn.dataChannel && conn.dataChannel.bufferedAmount > 4e6) await new Promise(r => setTimeout(r, 50)); }
          conn.send({ t: 'end' }); $('arRoomSt').textContent = '✅ ส่งปลาให้โทรศัพท์แล้ว (' + (js.length/1e6).toFixed(1) + ' MB) · รหัสนี้ยังใช้ซ้ำได้';
        } catch (e){ console.warn(e); $('arRoomSt').textContent = '⚠️ ส่งปลาไม่สำเร็จ: ' + (e.message || e); } }); });
      hostPeer.on('disconnected', () => { try { hostPeer.reconnect(); } catch {} });
    } catch (e){ console.warn(e); hostPeer = null; $('arRoomCode').textContent = '—'; $('arRoomSt').textContent = '⚠️ ' + (e.message || e) + ' · ปิดแล้วเปิดใหม่เพื่อลองอีกครั้ง'; }
  }
  function joinRoom(code){   // phone: fetch the fish of the room, then start the camera
    return new Promise(async (res, rej) => {
      const Peer = await loadPeer().catch(rej); if (!Peer) return;
      const pr = new Peer(), fail = m => { try { pr.destroy(); } catch {} rej(new Error(m)); }, T = setTimeout(() => fail('หมดเวลา: ต่อห้องไม่ได้ (ลองใช้ Wi-Fi เดียวกับคอม)'), 25000);
      pr.on('error', e => { clearTimeout(T); fail(e.type === 'peer-unavailable' ? 'ไม่พบห้องรหัสนี้ (เช็กรหัส และเปิดหน้าจอรหัสที่คอมค้างไว้)' : 'ต่อไม่ได้: ' + e.type); });
      pr.on('open', () => { const conn = pr.connect(PFX + code, { reliable: true }); let parts = [], n = 0;
        conn.on('data', d => { clearTimeout(T);
          if (d.t === 'start'){ n = d.n; parts = new Array(n); $('arRoomJoinSt').textContent = '📥 กำลังรับปลา 0%'; }
          else if (d.t === 'c'){ parts[d.i] = d.s; $('arRoomJoinSt').textContent = `📥 กำลังรับปลา ${Math.round((d.i + 1)/n*100)}%`; }
          else if (d.t === 'end'){ try { const o = JSON.parse(parts.join('')); try { pr.destroy(); } catch {} res(o); } catch (e){ fail('ข้อมูลปลาเสียหาย'); } } });
        conn.on('error', e => { clearTimeout(T); fail('ต่อห้องไม่ได้'); }); });
    });
  }
  $('arRoomGo').onclick = async () => {
    const code = $('arRoomIn').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); if (code.length < 5) return D.toast('กรอกรหัสห้อง 5 ตัวอักษรที่คอมแสดง');
    $('arRoomGo').disabled = true; $('arRoomJoinSt').textContent = '⏳ กำลังเชื่อมห้อง ' + code + '...';
    try { roomSnap = await joinRoom(code); roomFD.clear(); $('arRoomModal').style.display = 'none'; enter('room'); }
    catch (e){ $('arRoomJoinSt').textContent = '⚠️ ' + (e.message || e); }
    $('arRoomGo').disabled = false;
  };
  $('arRoomLocal').onclick = () => { $('arRoomModal').style.display = 'none'; enter('local'); };
  const closeLink = () => { lm.style.display = 'none'; clearInterval(linkT); };
  async function deepLink(){   // the phone scanned the QR
    camOnly = /^#arcam/.test(location.hash);
    if (camOnly){ sm.style.display = 'none'; $('arRoomModal').style.display = 'flex'; setTimeout(() => $('arRoomIn').focus(), 100); return; }   // QR → ask for the room code, then straight into the real camera
    sm.style.display = 'flex'; $('arStartSrc').textContent = '☁️ กำลังตรวจเครื่องและดูว่าคอมส่งปลามาไหม...';
    await xrReady; const m = await D.cloud.check(true);
    const sup = camOnly ? '📷 โหมดกล้องธรรมดา (จับมือได้) · ต้องอนุญาตกล้องเมื่อเบราว์เซอร์ถาม' : xr.supported ? '✅ เครื่องนี้เปิด AR จริงได้' : '⚠️ เครื่อง/เบราว์เซอร์นี้เปิด AR จริงไม่ได้ (ต้อง Chrome บน Android ที่มี ARCore) จะได้แค่ฉากน้ำหรือถ่ายรูปห้อง';
    $('arStartSrc').textContent = sup + ' · ' + (m?.fish?.length ? `☁️ ปลาจากคอม ${m.fish.length} ตัว พร้อมแล้ว` : '☁️ ยังไม่พบปลาจากคอม: เปิดเกมบนคอมแล้วกด 📷 AR ที่คอมก่อน (ล็อกอินบัญชีเดียวกัน) หรือใช้ปลาในเครื่องนี้');
  }
  $('arLinkClose').onclick = closeLink;
  $('arCopy').onclick = async () => { try { await navigator.clipboard.writeText(LINK); D.toast('📋 คัดลอกลิงก์แล้ว'); } catch { D.toast('คัดลอกไม่ได้ ลองสแกน QR แทน'); } };
  $('arHere').onclick = () => { closeLink(); enter('local'); };
  $('arStartGo').onclick = () => { sm.style.display = 'none'; enter(camOnly ? 'local' : 'cloud'); };
  $('arStartLocal').onclick = () => { sm.style.display = 'none'; enter('local'); };
  // the 📷 button: on a phone go straight in; on a computer connect the phone first
  function press(){ if (st.active) return; if (touch) enter('local'); else openLink(); }
  return { _t: { hand, fitModel, modelMask, pickHand, labelAll, skeleton }, press, deepLink, enter, exit, frame, get active(){ return st.active; } };
}
