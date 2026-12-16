// ✏️ AR drawing mode: draw lines in 3D, one stroke at a time (like weaving a basket). The brush is a real object whose tip has a different
// colour from the rest: the game learns that colour, follows the tip on the camera picture and lifts it into the room (no AI, just colour).
// Without a brush you can still draw by dragging a finger on the screen. Everything is simple balls laid along each stroke.
import * as THREE from 'three';
import { $, clamp, lerp } from './util.js';

const CAP = 26000, COLS = ['#ff4d4d', '#ffb02e', '#ffe14d', '#46d36b', '#3fa9ff', '#b36bff', '#ffffff', '#222222'];
const rgb2 = (r, g, b) => [.299*r + .587*g + .114*b, 128 - .1687*r - .3313*g + .5*b, 128 + .5*r - .4187*g - .0813*b];

export function initDraw(X){   // X: { scene(), cam(), video, toWorld(x, y, d, out), st, handPix(r,g,b), toast(msg), back(), camOK() }
  const S = { on: false, mode: 'finger', color: COLS[4], size: .012, ui: 1, mini: false, pen: false, latch: false, penT: 0, strokes: [], cur: null, last: null, brush: null,
    tip: { has: false, x: 0, y: 0, R: 0, d: .35, lost: 99 }, fingerD: .45 };
  let inst = null, group = null, tc = null, tctx = null, TW = 128, TH = 72, fr = 0, tmp = new THREE.Vector3(), dm = new THREE.Object3D(), cvOv = null;
  const col = new THREE.Color();
  function ensure(){
    if (inst) return; const sc = X.scene(); group = new THREE.Group(); group.frustumCulled = false;
    inst = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: .25 }), CAP);
    inst.count = 0; inst.frustumCulled = false; inst.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP*3), 3); group.add(inst); sc.add(group);
    tc = document.createElement('canvas'); tctx = tc.getContext('2d', { willReadFrequently: true });
  }
  const total = () => inst ? inst.count : 0;
  function addBall(p){
    if (inst.count >= CAP) return false; dm.position.copy(p); dm.scale.setScalar(S.size); dm.updateMatrix(); inst.setMatrixAt(inst.count, dm.matrix); col.set(S.color); inst.setColorAt(inst.count, col); inst.count++;
    inst.instanceMatrix.needsUpdate = true; inst.instanceColor.needsUpdate = true; return true;
  }
  function begin(){ if (S.cur) return; S.cur = { start: total(), n: 0 }; S.last = null; }
  function end(){ if (!S.cur) return; if (S.cur.n) S.strokes.push(S.cur); S.cur = null; S.last = null; stat(); }
  function point(p){   // lay balls from the last point to this one
    if (!S.cur) begin(); const step = Math.max(.004, S.size*.7);
    if (!S.last){ if (addBall(p)) S.cur.n++; S.last = p.clone(); return; }
    const d = S.last.distanceTo(p); if (d < step) return; const n = Math.min(40, Math.floor(d/step));
    for (let i = 1; i <= n; i++){ tmp.lerpVectors(S.last, p, i/n); if (!addBall(tmp)) return end(); S.cur.n++; } S.last.copy(p);
  }
  function undo(){ end(); const s = S.strokes.pop(); if (!s) return; inst.count = s.start; inst.instanceMatrix.needsUpdate = true; stat(); }
  function clearAll(){ end(); S.strokes = []; if (inst){ inst.count = 0; inst.instanceMatrix.needsUpdate = true; } stat(); }
  function stat(){ const el = $('arDStat'); if (!el) return; el.textContent = `เส้น ${S.strokes.length} · ${S.mode === 'tip' ? (S.tip.has ? '🎯 เห็นปลายพู่กัน' : '🔎 ไม่เห็นปลายพู่กัน') : '👆 ลากนิ้วบนจอเพื่อวาด'}`; }

  /* ---- the brush tip: learn its colour, then follow it ---- */
  function grab(){   // the camera picture, cropped to what the screen shows, into the small buffer
    const v = X.video; if (!v.videoWidth) return null; const W = innerWidth, H = innerHeight; TW = 128; TH = clamp(Math.round(128*H/W), 40, 160); if (tc.width !== TW || tc.height !== TH){ tc.width = TW; tc.height = TH; }
    const vw = v.videoWidth, vh = v.videoHeight, sa = W/H, va = vw/vh; let sx = 0, sy = 0, sw = vw, sh = vh; if (va > sa){ sw = vh*sa; sx = (vw - sw)/2; } else { sh = vw/sa; sy = (vh - sh)/2; }
    tctx.drawImage(v, sx, sy, sw, sh, 0, 0, TW, TH); return tctx.getImageData(0, 0, TW, TH).data;
  }
  const near = (M, y, cb, cr) => { if (Math.abs(y - M.y) > M.yTol) return false; const a = cb - M.cb, b = cr - M.cr; return M.inv[0]*a*a + 2*M.inv[1]*a*b + M.inv[2]*b*b < M.T*M.T; };
  function mask(px, M){
    const m = new Uint8Array(TW*TH); for (let i = 0; i < TW*TH; i++){ const o = i*4, r = px[o], g = px[o + 1], b = px[o + 2], [y, cb, cr] = rgb2(r, g, b); if (near(M, y, cb, cr) && !X.handPix(r, g, b)) m[i] = 1; } return m;
  }
  function comps(m){   // connected groups of matching pixels
    const lab = new Int32Array(TW*TH), out = [], q = new Int32Array(TW*TH); let id = 0;
    for (let s = 0; s < TW*TH; s++){ if (!m[s] || lab[s]) continue; id++; let h = 0, t = 0; q[t++] = s; lab[s] = id; const c = { n: 0, sx: 0, sy: 0 };
      while (h < t){ const i = q[h++], x = i % TW, y = (i/TW) | 0; c.n++; c.sx += x; c.sy += y;
        for (const j of [x > 0 ? i - 1 : -1, x < TW - 1 ? i + 1 : -1, y > 0 ? i - TW : -1, y < TH - 1 ? i + TW : -1]) if (j >= 0 && m[j] && !lab[j]){ lab[j] = id; q[t++] = j; } }
      out.push(c); }
    return out;
  }
  function learn(){
    if (!X.camOK()) return say('⚠️ ต้องเปิดกล้องธรรมดา (ปุ่ม "ใช้กล้องธรรมดา") จึงจะจับปลายพู่กันได้ ตอนนี้ใช้นิ้วลากบนจอแทน');
    const px = grab(); if (!px) return say('⚠️ ยังไม่มีภาพจากกล้อง'); const cx = TW/2, cy = TH/2, rc = Math.min(TW, TH)*.1, inn = [], ring = [];
    for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++){ const d = Math.hypot(x - cx, y - cy), o = (y*TW + x)*4, v = rgb2(px[o], px[o + 1], px[o + 2]); if (d < rc*.75) inn.push(v); else if (d > rc*1.5 && d < rc*2.6) ring.push(v); }
    const med = a => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };
    let my = med(inn.map(v => v[0])), mb = med(inn.map(v => v[1])), mr = med(inn.map(v => v[2])), S1 = inn.filter(v => Math.hypot(v[1] - mb, v[2] - mr) < 14);
    if (S1.length < inn.length*.6) return say('⚠️ ในวงกลมมีหลายสี ให้เอาเฉพาะปลายพู่กันสีเดียวมาอยู่เต็มวง แล้วกดใหม่');
    mb = S1.reduce((a, v) => a + v[1], 0)/S1.length; mr = S1.reduce((a, v) => a + v[2], 0)/S1.length; my = S1.reduce((a, v) => a + v[0], 0)/S1.length;
    let c11 = 9, c12 = 0, c22 = 9; for (const v of S1){ const a = v[1] - mb, b = v[2] - mr; c11 += a*a/S1.length; c12 += a*b/S1.length; c22 += b*b/S1.length; }
    const det = c11*c22 - c12*c12, vy = S1.reduce((a, v) => a + (v[0] - my)**2, 0)/S1.length, M = { y: my, cb: mb, cr: mr, inv: [c22/det, -c12/det, c11/det], yTol: clamp(3*Math.sqrt(vy) + 14, 30, 70), T: 3 };
    const bad = ring.filter(v => near(M, v[0], v[1], v[2])).length/Math.max(1, ring.length); if (bad > .1) return say('⚠️ ด้ามหรือพื้นหลังมีสีคล้ายปลายพู่กัน ให้ใช้วัตถุที่ปลายสีต่างจากส่วนอื่นชัด ๆ');
    const cs = comps(mask(px, M)).filter(c => Math.hypot(c.sx/c.n - cx, c.sy/c.n - cy) < rc*1.5).sort((a, b) => b.n - a.n)[0]; if (!cs || cs.n < 5) return say('⚠️ จับสีปลายไม่ได้ ลองให้ปลายใหญ่และสว่างขึ้น');
    M.R0 = Math.sqrt(cs.n/Math.PI)*innerWidth/TW; S.brush = M; S.mode = 'tip'; S.tip.has = false; S.tip.lost = 99; $('arDMode').textContent = '🎯 ใช้ปลายพู่กัน'; $('arDLearn').style.display = 'none';
    say('✅ จำปลายพู่กันแล้ว: ยกพู่กันให้ปลายอยู่ในกล้อง แล้วแตะปุ่ม ✏️ ใหญ่เพื่อเริ่ม/จบเส้น'); stat();
  }
  function say(t){ const e = $('arDHint'); if (e){ e.textContent = t; e.style.display = t ? 'block' : 'none'; } }
  function track(){
    const px = grab(); if (!px || !S.brush) return; const cs = comps(mask(px, S.brush)).filter(c => c.n >= 4), W = innerWidth, H = innerHeight; let best = null, bs = 0;
    for (const c of cs){ const x = c.sx/c.n/TW*W, y = c.sy/c.n/TH*H; let sc = c.n; if (S.tip.has) sc *= Math.hypot(x - S.tip.x, y - S.tip.y) < W*.25 ? 1.8 : 1; if (sc > bs){ bs = sc; best = { x, y, R: Math.sqrt(c.n/Math.PI)*W/TW }; } }
    const t = S.tip; if (!best){ if (++t.lost > 6){ t.has = false; } return; }
    t.lost = 0; const a = t.has ? .6 : 1; t.x = lerp(t.x, best.x, a); t.y = lerp(t.y, best.y, a); t.R = lerp(t.R || best.R, best.R, .5);
    const d = clamp(X.st.reach*S.brush.R0/Math.max(2, t.R), .1, 1.4); t.d = t.has ? lerp(t.d, d, .35) : d; t.has = true;
  }
  /* ---- per frame ---- */
  function frame(){
    if (!S.on || !inst) return; fr++;
    if (S.mode === 'tip'){ if (fr % 2 === 0) track();
      if (S.pen && S.tip.has){ X.toWorld(S.tip.x, S.tip.y, S.tip.d, tmp); point(tmp.clone()); } else if (S.cur && !S.pen) end(); if (fr % 6 === 0) stat(); }
    if (!cvOv) cvOv = $('arDrawCv'); const W = innerWidth, H = innerHeight; if (cvOv.width !== W || cvOv.height !== H){ cvOv.width = W; cvOv.height = H; } const c = cvOv.getContext('2d'); c.clearRect(0, 0, W, H);
    if (S.mode === 'tip' && S.tip.has){ c.lineWidth = 3; c.strokeStyle = S.pen ? '#ff4d4d' : '#5fe0ff'; c.beginPath(); c.arc(S.tip.x, S.tip.y, Math.max(8, S.tip.R*1.4), 0, 7); c.stroke(); c.fillStyle = S.color; c.beginPath(); c.arc(S.tip.x, S.tip.y, 5, 0, 7); c.fill(); }
    if (S.mode === 'tip' && !S.brush) { /* nothing */ }
    if (S.learning){ const rr = Math.min(W, H)*.1; c.strokeStyle = '#ffe14d'; c.lineWidth = 3; c.setLineDash([8, 6]); c.beginPath(); c.arc(W/2, H/2, rr, 0, 7); c.stroke(); c.setLineDash([]); }
    $('arDHint2').style.display = H > W ? 'block' : 'none';
  }
  /* ---- finger mode: drag on the screen ---- */
  const tz = $('arDrawTouch');
  tz.onpointerdown = e => { if (S.mode !== 'finger' && !(S.mode === 'tip' && !S.brush)) return; tz.setPointerCapture(e.pointerId); begin(); X.toWorld(e.clientX, e.clientY, S.fingerD, tmp); point(tmp.clone()); };
  tz.onpointermove = e => { if (!S.cur || S.mode === 'tip') return; X.toWorld(e.clientX, e.clientY, S.fingerD, tmp); point(tmp.clone()); };
  tz.onpointerup = tz.onpointercancel = () => { if (S.mode !== 'tip') end(); };
  /* ---- tools ---- */
  const pen = $('arDPen');
  pen.onpointerdown = e => { e.preventDefault(); if (S.mode !== 'tip'){ say('เลือก "จำปลายพู่กัน" ก่อน หรือใช้นิ้วลากบนจอ'); return; }
    if (S.latch){ S.latch = false; S.pen = false; pen.classList.remove('on'); return; } S.pen = true; S.penT = performance.now(); pen.classList.add('on'); try { pen.setPointerCapture(e.pointerId); } catch {} };
  pen.onpointerup = pen.onpointercancel = () => { if (!S.pen) return; if (performance.now() - S.penT < 280){ S.latch = true; } else { S.pen = false; pen.classList.remove('on'); } };
  const sw = $('arDCols'); sw.innerHTML = ''; for (const c of COLS){ const b = document.createElement('button'); b.className = 'arSw'; b.style.background = c; b.onclick = () => { S.color = c; for (const x of sw.children) x.classList.toggle('on', x === b); end(); }; sw.appendChild(b); if (c === S.color) b.classList.add('on'); }
  $('arDSize').oninput = e => { S.size = +e.target.value/1000; $('arDSizeV').textContent = (S.size*200).toFixed(1) + ' ซม.'; end(); };
  $('arDSizeV').textContent = (S.size*200).toFixed(1) + ' ซม.';
  $('arDDist').oninput = e => { S.fingerD = +e.target.value/100; $('arDDistV').textContent = Math.round(S.fingerD*100) + ' ซม.'; };
  const applyUI = () => { const t = $('arDTools'); t.style.setProperty('--dts', S.ui); t.classList.toggle('mini', S.mini); $('arDMin').textContent = S.mini ? '▸' : '▾'; };
  $('arDSm').onclick = () => { S.ui = clamp(S.ui - .15, .5, 1.8); applyUI(); }; $('arDLg').onclick = () => { S.ui = clamp(S.ui + .15, .5, 1.8); applyUI(); };
  $('arDMin').onclick = () => { S.mini = !S.mini; applyUI(); };
  { let p0 = 0; const t = $('arDTools'); const pts = new Map();   // two-finger pinch on the tool panel also shrinks / enlarges it
    t.addEventListener('pointerdown', e => { pts.set(e.pointerId, e); if (pts.size === 2){ const [a, b] = [...pts.values()]; p0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); } });
    t.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, e); if (pts.size === 2 && p0){ const [a, b] = [...pts.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); S.ui = clamp(S.ui*d/p0, .5, 1.8); p0 = d; applyUI(); } });
    for (const ev of ['pointerup', 'pointercancel']) t.addEventListener(ev, e => { pts.delete(e.pointerId); p0 = 0; }); }
  $('arDUndo').onclick = undo; { let ct = 0; const b = $('arDClear'); b.onclick = () => { if (S.strokes.length < 2 || ct){ clearTimeout(ct); ct = 0; b.textContent = '🗑 ล้าง'; clearAll(); } else { b.textContent = 'กดอีกครั้งเพื่อลบทั้งหมด'; ct = setTimeout(() => { ct = 0; b.textContent = '🗑 ล้าง'; }, 2500); } }; }
  $('arDMode').onclick = () => { if (S.mode === 'tip'){ S.mode = 'finger'; end(); S.pen = S.latch = false; pen.classList.remove('on'); $('arDMode').textContent = '👆 ใช้นิ้วลากจอ'; } else if (S.brush){ S.mode = 'tip'; $('arDMode').textContent = '🎯 ใช้ปลายพู่กัน'; } else startLearn(); stat(); };
  function startLearn(){ S.learning = true; $('arDLearn').style.display = 'block'; say('🖌️ ถือวัตถุที่ปลายสีต่างจากส่วนอื่น วางปลายให้เต็มวงกลมเหลืองกลางจอ (ห่างกล้อง ' + Math.round(X.st.reach*100) + ' ซม.) แล้วกด "จำปลายพู่กัน"'); }
  $('arDLearn').onclick = () => { learn(); if (S.brush) S.learning = false; };
  $('arDPick').onclick = () => { startLearn(); };
  $('arDBack').onclick = () => { end(); S.pen = S.latch = false; X.back(); };
  async function landscape(){ try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); await screen.orientation.lock('landscape'); } catch (e){ /* the browser refuses: the hint asks the person to turn the phone */ } }
  function setOn(v){
    if (v === S.on) return; S.on = v; if (v){ ensure(); group.visible = true; applyUI(); S.mode = S.brush ? 'tip' : 'finger'; $('arDMode').textContent = S.mode === 'tip' ? '🎯 ใช้ปลายพู่กัน' : '👆 ใช้นิ้วลากจอ';
      say(X.camOK() ? 'วาดได้ทันทีด้วยนิ้วลากบนจอ หรือกด "🖌️ เลือกพู่กัน" เพื่อใช้ปลายวัตถุเป็นพู่กัน' : 'ตอนนี้ยังไม่มีภาพกล้องธรรมดา: วาดด้วยนิ้วลากบนจอได้ (ใช้ปุ่ม "ใช้กล้องธรรมดา" ในโหมดสัมผัสเพื่อจับพู่กัน)'); setTimeout(() => say(''), 6000); landscape(); stat(); }
    else { end(); S.pen = S.latch = false; S.learning = false; pen.classList.remove('on'); if (group) group.visible = false; try { screen.orientation.unlock(); } catch {} if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
  }
  return { setOn, frame, get on(){ return S.on; }, clear: clearAll };
}
