// 📷 AR: the fish swim around you over the phone's rear camera, at their real size (1 sea unit = 1 metre).
// Works without glasses: camera video behind a transparent 3D canvas, the phone's motion sensor turns the view.
// "Scanning" uses no AI: a phone has no depth sensor, so the room edge is marked by aiming at the line where the
// floor meets a wall/furniture and measuring it from the phone's height and tilt (distance = height / tan(angle down)).
// If nothing is marked (or the camera / sensor is refused) the fish simply swim through everything.
import * as THREE from 'three';
import { buildRig, deformRig } from './rig.js';
import { $, clamp, rand, lerp, hueShift, makeCanvas } from './util.js';

const SPD = { herb: 1.1, small: 1.7, big: 1.3 };
const MAXLEN = 7, DEF_R = 4.5, MAX_R = 12, TAU = Math.PI*2;
const fmtLen = m => m < 1 ? `${Math.round(m*100)} ซม.` : `${m.toFixed(m < 10 ? 1 : 0)} ม.`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function initAR(D){            // D: { snapshot(), toast(html, _, ms), onEnter(), onExit() }
  const st = { active: false, phase: 'off', h: 1.4, scale: 1, count: 14, cam: false, gyro: false, yaw: 0, pitch: 0, lfov: 66, T: 0, marks: [], build: 0, err: '', src: 'local' };   // src: 'local' = this device's sea · 'cloud' = the fish the computer sent
  let R = null, scene = null, cam = null, stream = null, fish = [], pool = [], nextIdx = 0, snap = null, ori = null, boundLine = null;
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
  }
  function resize(){
    if (!R) return; R.setPixelRatio(Math.min(devicePixelRatio, 1.5)); R.setSize(innerWidth, innerHeight, false); updateFov();
  }
  addEventListener('resize', () => { if (st.active) resize(); });
  video.addEventListener('loadedmetadata', () => { if (st.active) updateFov(); });
  // vertical field of view that matches what the video shows once it is cropped to fill the screen
  function updateFov(){
    if (!cam) return;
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

  /* ---------- 📷 camera and 🧭 motion sensor ---------- */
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

  /* ---------- 📍 room edge: no AI, just geometry ---------- */
  function limitR(az){   // free radius around you in direction az: blends the marked points (nearer marks count more) with a default room
    if (!st.marks.length) return DEF_R;
    let sw = .12, sd = .12*DEF_R;
    for (const m of st.marks){ let d = Math.abs(az - m.az); d = Math.min(d, TAU - d); const w = 1/(d*d + .04); sw += w; sd += w*m.d; }
    return sd/sw;
  }
  const dir = new THREE.Vector3();
  function aim(){   // where the crosshair meets the floor: { az, d } or null while looking too high
    cam.getWorldDirection(dir); const down = -Math.asin(clamp(dir.y, -1, 1));
    if (down < .06) return null;
    return { az: Math.atan2(dir.x, dir.z), d: clamp(st.h/Math.tan(down), .5, MAX_R) };
  }
  function drawMarks(){
    for (const c of [...markG.children]) if (c !== boundLine){ markG.remove(c); c.geometry.dispose(); c.material.dispose(); }
    for (const m of st.marks){ const p = new THREE.Mesh(new THREE.CircleGeometry(.12, 20), new THREE.MeshBasicMaterial({ color: 0x5ee08a, side: THREE.DoubleSide })); p.rotation.x = -Math.PI/2; p.position.set(Math.sin(m.az)*m.d, .03, Math.cos(m.az)*m.d); markG.add(p); }
    boundLine.visible = st.marks.length > 0;
    if (boundLine.visible){ const a = boundLine.geometry.attributes.position; for (let i = 0; i < 96; i++){ const az = i/96*TAU, r = limitR(az); a.setXYZ(i, Math.sin(az)*r, .02, Math.cos(az)*r); } a.needsUpdate = true; }
  }

  /* ---------- 🐟 the fish ---------- */
  function mixed(list){   // round-robin over species so every kind shows up
    const g = new Map(); for (const f of list){ const k = f.species.join() || 'x'; if (!g.has(k)) g.set(k, []); g.get(k).push(f); }
    const lists = [...g.values()].map(l => l.sort(() => Math.random() - .5)).sort(() => Math.random() - .5), out = [];
    for (let i = 0; out.length < list.length; i++) for (const l of lists) if (l[i]) out.push(l[i]);
    return out;
  }
  const ceil = () => st.h + .9;
  async function addFish(rec, idx, my){
    let fd = snap.designs[rec.d]?.fd;
    if (!fd && st.src === 'cloud'){ try { fd = await D.cloud.design(rec.d); } catch (e){ console.warn(e); } }
    if (!fd || my !== st.build || !st.active) return false;
    let m; try { m = fishMats(fd, rec.hue); } catch (e){ console.warn(e); return false; }
    const s0 = clamp(rec.len, .06, MAXLEN), grp = new THREE.Group(); grp.rotation.order = 'YZX'; grp.add(m.g);
    for (const ms of m.ms) ms.userData.ar = rec;
    const az = rand(0, TAU), r = rand(1 + s0*.8, Math.max(1.6 + s0*.8, limitR(az) - .3));
    const a = { rec, m, grp, pi: idx, s0, disp: s0*st.scale, pos: new THREE.Vector3(Math.sin(az)*r, rand(.2, ceil()), Math.cos(az)*r), vel: new THREE.Vector3(rand(-.3, .3), 0, rand(-.3, .3)), tgt: new THREE.Vector3(), tT: 0, yaw: rand(0, 6), pitch: 0, bend: 0, ph: rand(0, 6), fph: rand(0, 6), way: Math.random() < .5 ? -1 : 1 };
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
    const s = a.disp, rmin = .6 + s*.7, cur = Math.atan2(a.pos.x, a.pos.z), az = cur + a.way*rand(.5, 1.3);   // keep circling the same way round you
    const rmax = Math.max(rmin + .4, limitR(az) - .3 - s*.35), r = rand(rmin, rmax);
    const lo = Math.max(.1, s*.3), hi = Math.max(lo + .2, ceil() - s*.2);
    a.tgt.set(Math.sin(az)*r, rand(lo, hi), Math.cos(az)*r); a.tT = rand(3, 8);
    if (Math.random() < .12) a.way = -a.way;
  }
  const des = new THREE.Vector3(), v3 = new THREE.Vector3(), cp = new THREE.Vector3();
  function swim(dt){
    cp.set(0, st.h, 0);
    for (const a of fish){
      a.disp = lerp(a.disp, a.s0*st.scale, Math.min(1, dt*3)); a.grp.scale.setScalar(a.disp); const s = Math.max(.05, a.disp);
      const sp = SPD[a.rec.role]*(.7 + .4*Math.sqrt(s)); a.tT -= dt;
      if (a.tT < 0 || a.pos.distanceTo(a.tgt) < .3 + s*.4) pickTarget(a);
      des.subVectors(a.tgt, a.pos).normalize().multiplyScalar(sp);
      v3.subVectors(a.pos, cp); const dc = v3.length(), minD = .5 + s*.7;   // never swim into the viewer
      if (dc < minD){ v3.normalize(); des.addScaledVector(v3, 1.2 + 2.2*(1 - dc/minD)); if (dc < minD*.6) a.pos.copy(cp).addScaledVector(v3, minD*.6); }
      a.vel.lerp(des, Math.min(1, dt*.9)); a.pos.addScaledVector(a.vel, dt);
      const r = Math.hypot(a.pos.x, a.pos.z), L = Math.max(.7, limitR(Math.atan2(a.pos.x, a.pos.z)) - .1 - s*.3);   // stay inside the marked room
      if (r > L){ const k = L/r; a.pos.x *= k; a.pos.z *= k; }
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
  function pick(cx, cy){
    if (st.phase !== 'swim') return; ndc.set(cx/innerWidth*2 - 1, -cy/innerHeight*2 + 1); ray.setFromCamera(ndc, cam);
    const h = ray.intersectObjects(fish.flatMap(a => a.m.ms), false)[0]; if (!h) return; const r = h.object.userData.ar, a = fish.find(f => f.rec === r);
    D.toast(`<b>${esc(r.name)}</b> ${r.gender === 'm' ? '♂' : '♀'} · ยาวจริง ${fmtLen(r.len)}${a && Math.abs(st.scale - 1) > .02 ? ` (แสดง ${fmtLen(a.s0*st.scale)})` : ''}`, null, 3500);
  }
  let drag = null;
  canvas.addEventListener('pointerdown', e => { if (st.active) drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() }; });
  addEventListener('pointermove', e => { if (!st.active || !drag) return; if (!(st.gyro && ori)){ const k = 2.4/Math.max(innerHeight, 300); st.yaw += (e.clientX - drag.x)*k; st.pitch = clamp(st.pitch + (e.clientY - drag.y)*k, -1.4, 1.4); } drag.x = e.clientX; drag.y = e.clientY; });
  addEventListener('pointerup', e => { if (!st.active || !drag) return; const tap = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8 && performance.now() - drag.t < 400; drag = null; if (tap) pick(e.clientX, e.clientY); });
  addEventListener('keydown', e => { if (st.active && e.key === 'Escape') exit(); });

  const camText = () => st.cam ? '📷 กล้องหลังพร้อม' : '🌊 ไม่มีภาพกล้อง (ใช้ฉากน้ำแทน)';
  function camError(){
    const n = st.err;
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'เปิดกล้องไม่ได้: หน้านี้ไม่ได้รับสิทธิ์ใช้กล้อง (ถูกกดไม่อนุญาต หรือกรอบที่แสดง artifact บล็อกกล้องไว้)';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'ไม่พบกล้องในเครื่องนี้';
    if (n === 'NotReadableError') return 'กล้องถูกแอปอื่นใช้อยู่';
    if (n === 'NoApi') return 'เบราว์เซอร์นี้ไม่รองรับการเปิดกล้อง';
    return 'เปิดกล้องไม่สำเร็จ (' + n + ')';
  }
  let msgBase = '';
  function setMsg(extra){ $('arMsg').textContent = extra || msgBase; }
  function setPhase(p){
    st.phase = p; fg.visible = p === 'swim'; markG.visible = p === 'scan';
    $('arScan').style.display = p === 'scan' ? 'flex' : 'none'; $('arSwim').style.display = p === 'swim' ? 'flex' : 'none'; $('arCross').style.display = p === 'scan' ? 'block' : 'none';
    $('arAim').style.display = p === 'scan' ? 'block' : 'none';
    $('arPerm').style.display = p === 'perm' ? 'flex' : 'none';
    for (const b of document.querySelectorAll('.arPhotoBtn')) b.style.display = st.cam ? 'none' : '';   // no live camera: offer photos of the room instead
    if (p === 'scan') drawMarks();
    $('arStep').textContent = p === 'scan' ? 'ขั้นที่ 2/3 · สแกนห้อง' : p === 'swim' ? 'ขั้นที่ 3/3 · ปลาว่ายทั่วห้อง' : '';
  }
  function markCount(){ $('arMarkN').textContent = st.marks.length ? `ปักแล้ว ${st.marks.length} จุด` : 'ยังไม่ปักจุด (ปลาจะว่ายทะลุทุกอย่าง)'; }
  $('arH').oninput = e => { st.h = +e.target.value; $('arHV').textContent = st.h.toFixed(2) + ' ม.'; };
  for (const b of document.querySelectorAll('[data-arh]')) b.onclick = () => { st.h = +b.dataset.arh; $('arH').value = st.h; $('arHV').textContent = st.h.toFixed(2) + ' ม.'; };
  $('arMark').onclick = () => { const m = aim(); if (!m) return D.toast('เล็งต่ำลงไปที่พื้นก่อน (จุดที่พื้นชนผนังหรือขาเฟอร์นิเจอร์)'); st.marks.push(m); drawMarks(); markCount(); D.toast(`📍 ปักจุดที่ห่างประมาณ ${m.d.toFixed(1)} ม.`, null, 1800); };
  $('arUndo').onclick = () => { st.marks.pop(); drawMarks(); markCount(); };
  $('arGo').onclick = () => { setPhase('swim'); D.toast(st.marks.length ? `🐟 ปลาว่ายอยู่ในห้องที่ปักไว้ ${st.marks.length} จุด` : '🐟 ปล่อยปลาแล้ว ไม่ได้สแกน ปลาจะว่ายทะลุทุกอย่างได้', null, 4000); };
  $('arRescan').onclick = () => setPhase('scan');
  $('arAgain').onclick = () => populate();
  $('arS').oninput = e => { st.scale = +e.target.value/100; $('arSV').textContent = e.target.value + '%' + (+e.target.value === 100 ? ' (ขนาดจริง)' : ''); };
  $('arN').oninput = e => { st.count = +e.target.value; $('arNV').textContent = st.count + ' ตัว'; fill(st.build); };
  $('arX').onclick = () => exit();
  $('arS').value = Math.round(st.scale*100);

  /* ---------- enter · frame · exit ---------- */
  async function enter(src = 'local'){
    if (st.active) return; st.src = src; st.active = true; D.onEnter(); D.cloud.setAr(true); document.body.classList.add('ar'); document.body.classList.remove('arnocam');
    ensureGL(); st.marks = []; st.yaw = 0; st.pitch = 0; st.err = ''; st.frame = 0; ori = null; markCount(); setPhase('boot'); $('arScan').style.display = $('arSwim').style.display = 'none';
    msgBase = ''; setMsg('📷 กำลังขออนุญาตเปิดกล้องและเซ็นเซอร์หมุน...'); $('arStep').textContent = 'ขั้นที่ 1/3 · เปิดกล้อง'; resize();
    const [g, c] = await Promise.all([startGyro(), startCam()]);   // (the sensor permission must be asked straight from the tap on iPhone)
    if (!st.active) { stopCam(); return; }
    st.gyro = g; document.body.classList.toggle('arnocam', !c); updateFov();
    populate();   // the fish get ready while the permission question is answered
    if (!c) showPerm();
    if (!g) setTimeout(() => D.toast('ไม่ได้รับการหมุนจากเซ็นเซอร์ ใช้นิ้วลากเพื่อหันมองแทน', null, 5000), 600);
    if (c) proceed();
  }
  function proceed(){ msgBase = `${camText()} · ${st.gyro ? '🧭 หมุนตามมือถือ' : '👆 ลากนิ้วเพื่อหันมอง'}`; setPhase('scan'); setMsg(); }

  /* ---------- 📷 asking for the camera, step by step ---------- */
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent);
  async function camDiag(){
    const out = {};
    try { const fp = document.featurePolicy || document.permissionsPolicy; if (fp?.allowsFeature && !fp.allowsFeature('camera')) out.frame = true; } catch {}   // the page that frames the game may forbid the camera
    try { out.perm = (await navigator.permissions?.query({ name: 'camera' }))?.state; } catch {}
    return out;
  }
  function permText(d){
    const how = ios ? 'ตั้งค่า (Settings) > Safari > กล้อง = ถาม/อนุญาต (ถ้าเปิดในแอป Claude: ตั้งค่า > Claude > กล้อง)' : 'แตะไอคอนกุญแจข้างช่องที่อยู่เว็บ > สิทธิ์ > กล้อง = อนุญาต (ถ้าเปิดในแอป Claude: ตั้งค่าแอป > Claude > สิทธิ์ > กล้อง)';
    if (d.frame) return '<b>⚠️ กรอบที่แสดงเกมนี้ไม่อนุญาตให้ใช้กล้อง</b> เบราว์เซอร์จึงไม่เด้งถามสิทธิ์ แก้จากฝั่งเกมไม่ได้<br>ใช้ <b>📸 ถ่ายรูปห้องแทน</b> ได้: ถ่ายหลายรูปรอบตัว ภาพจะถูกวางตามทิศที่ถ่าย แล้วปลาว่ายทับบนภาพ';
    if (d.perm === 'denied') return `<b>🚫 เคยกดไม่อนุญาตกล้องไว้</b> ต้องเปิดเองที่: ${how}<br>แล้วกด 📷 ขอสิทธิ์กล้องอีกครั้ง`;
    return `<b>⚠️ ${camError()}</b><br>กด 📷 ขอสิทธิ์กล้องอีกครั้ง แล้วเลือก "อนุญาต" ตอนที่มีหน้าต่างถาม · ถ้าไม่มีหน้าต่างถามขึ้นมา แปลว่ากรอบนี้บล็อกกล้อง ให้ใช้ 📸 ถ่ายรูปห้องแทน`;
  }
  async function showPerm(){ setPhase('perm'); setMsg('📷 ยังไม่ได้ภาพจากกล้อง'); $('arPermMsg').textContent = '⏳ กำลังตรวจสอบสิทธิ์กล้อง...'; $('arPermMsg').innerHTML = permText(await camDiag()); }
  $('arPermRetry').onclick = async () => {   // asked straight from this tap, so the browser may show its question
    setMsg('📷 กำลังขอสิทธิ์กล้อง...'); const c = await startCam(); if (!st.active){ stopCam(); return; }
    document.body.classList.toggle('arnocam', !c); if (c){ updateFov(); proceed(); } else showPerm();
  };
  $('arPermSkip').onclick = () => proceed();

  /* ---------- 📸 no live camera: photos of the room, each pinned where it was taken (the motion sensor gives the direction) ---------- */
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
      D.toast(`📸 วางรูปไว้ที่ทิศนี้แล้ว (${photoG.children.length} รูป) · หันไปทิศอื่นแล้วถ่ายเพิ่มให้รอบห้องได้`, null, 4500);
      if (st.phase === 'perm') proceed();
    } catch (err){ console.warn(err); D.toast('เปิดรูปที่ถ่ายไม่สำเร็จ ลองถ่ายใหม่อีกครั้ง'); }
  };
  function frame(dt){
    if (!st.active || !R) return; st.T += dt; st.frame++;
    cam.position.set(0, st.h, 0);
    if (st.gyro && ori) cam.quaternion.copy(deviceQuat(ori)); else cam.rotation.set(st.pitch, st.yaw, 0, 'YXZ');
    if (st.phase === 'scan'){ const m = aim(); $('arAim').textContent = m ? `เล็งที่พื้นห่างประมาณ ${m.d.toFixed(1)} ม.` : '⬇️ ก้มกล้องลงเล็งที่พื้น (ตรงที่พื้นชนผนัง/ขาเฟอร์นิเจอร์)'; }
    if (st.phase === 'swim') swim(Math.min(dt, .05));
    R.render(scene, cam);
  }
  function exit(){
    if (!st.active) return; st.active = false; st.build++; st.phase = 'off'; document.body.classList.remove('ar', 'arnocam');
    removeEventListener('deviceorientation', onOri); ori = null; st.gyro = false; stopCam(); clearFish(); pool = []; snap = null;
    for (const c of [...photoG.children]){ photoG.remove(c); c.geometry.dispose(); c.material.map?.dispose(); c.material.dispose(); }
    if (R){ for (const c of [...markG.children]) if (c !== boundLine){ markG.remove(c); c.geometry.dispose(); c.material.dispose(); } R.clear(); }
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
    sm.style.display = 'flex'; $('arStartSrc').textContent = '☁️ กำลังดูว่าคอมส่งปลามาไหม...';
    const m = await D.cloud.check(true);
    $('arStartSrc').textContent = m?.fish?.length ? `☁️ ปลาจากคอม ${m.fish.length} ตัว พร้อมแล้ว` : '☁️ ยังไม่พบปลาจากคอม: เปิดเกมบนคอมแล้วกด 📷 AR ที่คอมก่อน (ล็อกอินบัญชีเดียวกัน) หรือใช้ปลาในเครื่องนี้';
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
