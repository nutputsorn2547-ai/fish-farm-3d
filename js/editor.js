// ✏️ fish creator: draw (layers) → mark parts → species / size / age + live 3D preview
import * as THREE from 'three';
import { W, H, GX, GY, LCOL, $, rand, clamp, pickName, makeCanvas, ctx2, loadImg, readLabels, labelsToCanvas, alphaBBox, normalizeFish, genSampleFish, fdComposite, hueShift, uiAlert, uiConfirm, uiPrompt, uiSaveImage, drawSizeCompare, fmtLen, ROLES, lenFromSlider, sliderFromLen } from './util.js';
import { buildRig, deformRig, applyProfile } from './rig.js';
import { shapeHandles, shapeLabel } from './handles.js';

export const CM_PER_UNIT = 5; // 1 world unit = 5 cm, adult base length = 1.45 units

// layer roles: body = head/body/tail (labelled in step 2) · pair = paired fins (separate L+R models) · median = single mid-line fin
const LROLES = { body: '🐟 ตัวปลา (หัว/ตัว/หาง)', pair: '🪽 ครีบคู่ (ซ้าย+ขวา)', median: '🔺 ครีบเดี่ยว (กลางลำตัว)' };
const hexRGB = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };   // exact sRGB (no colour-space conversion)

export function initEditor(deps){
  // deps: { onFinish(data), species() }
  const ED = { step: 1, tool: 'pen', shape: 'ellipse', shapeFill: true, mvMode: 'lasso', sel: null, lasso: null, mv: null, tf: null, brush: 'solid', pat: null, fillMode: 'flat', color2: '#2f7dff', prevTool: 'pen', shapeEven: false, shapeBase: null, color: '#ff8a3d', size: 12, blend: .55, lbl: 1, lmode: 'brush', lsize: 24, undo: [], drawing: false, last: null, gender: 'm', fd: null,
    layers: [], active: null, nextL: 1, root: false, pre: null };
  const wrap = $('canvWrap'), view = $('canvView');
  const edImg = $('edImg'), edLbl = $('edLbl'), edFin = $('edFin'), edRoot = $('edRoot'), eix = ctx2(edImg), elx = ctx2(edLbl), efx = ctx2(edFin), erx = ctx2(edRoot);
  { const g = $('edGuide').getContext('2d'); g.strokeStyle = 'rgba(0,60,120,.35)'; g.setLineDash([6,6]); g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, H/2); g.lineTo(W, H/2); g.stroke(); g.setLineDash([]);
    g.fillStyle = 'rgba(0,60,120,.35)'; g.font = 'bold 18px Tahoma'; g.fillText('หาง', 14, 24); g.textAlign = 'right'; g.fillText('หัว ➜', W-14, 24); }

  /* ---------- layers ---------- */
  const AL = () => ED.layers.find(l => l.id === ED.active) || ED.layers[ED.layers.length-1];
  const AC = () => AL().x;
  function newLayer(name, role, src, at){
    const c = makeCanvas(); c.className = 'lyr';
    const L = { id: ED.nextL++, name, role, c, x: ctx2(c), vis: true, lock: false };
    if (src) L.x.drawImage(src, 0, 0);
    if (at == null) ED.layers.push(L); else ED.layers.splice(at, 0, L);
    ED.active = L.id; restack(); return L;
  }
  function restack(){ for (const L of ED.layers) view.insertBefore(L.c, edImg); }
  function resetLayers(defs){
    for (const L of ED.layers) L.c.remove();
    ED.layers = []; for (const [n, r, s] of defs) newLayer(n, r, s);
    ED.active = ED.layers[0].id;
  }
  const byRole = (...roles) => ED.layers.filter(l => l.vis && roles.includes(l.role));
  function drawLayers(x, list){ x.clearRect(0,0,W,H); for (const L of list) x.drawImage(L.c, 0, 0); }
  // flatten layers into the working canvases used by step 2/3: body+median → edImg, paired fins → edFin
  function compose(){
    drawLayers(eix, byRole('body', 'median'));
    drawLayers(efx, byRole('pair'));
  }
  function medianMask(){ const c = makeCanvas(), x = ctx2(c); drawLayers(x, byRole('median')); return c; }
  function rooting(){ return ED.step === 1 && ED.root && AL()?.role === 'pair'; }
  /* ---------- ✋ move: lasso / magic wand / whole layer → drag, scale, rotate, flip ---------- */
  const edSel = $('edSel'), esx = ctx2(edSel);
  // sel: piece (the lifted pixels) drawn at centre (cx+ox, cy+oy), turned by rot and scaled by sx, sy (minus = flipped)
  function fwd(s, px, py){ const c = Math.cos(s.rot), n = Math.sin(s.rot), dx = (px - s.cx)*s.sx, dy = (py - s.cy)*s.sy; return [s.cx + s.ox + c*dx - n*dy, s.cy + s.oy + n*dx + c*dy]; }
  function inv(s, x, y){ const c = Math.cos(s.rot), n = Math.sin(s.rot), dx = x - s.cx - s.ox, dy = y - s.cy - s.oy; return [s.cx + (c*dx + n*dy)/s.sx, s.cy + (-n*dx + c*dy)/s.sy]; }
  const hz = () => 10/Math.max(.4, VW.z);
  function handles(s){ const b = s.bb, tl = fwd(s, b[0], b[1]), tr = fwd(s, b[2], b[1]), br = fwd(s, b[2], b[3]), bl = fwd(s, b[0], b[3]), top = fwd(s, s.cx, b[1]), c = [s.cx + s.ox, s.cy + s.oy];
    let ux = top[0] - c[0], uy = top[1] - c[1], ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
    return { box: [tl, tr, br, bl], scale: br, top, rot: [top[0] + ux*hz()*2.2, top[1] + uy*hz()*2.2], c }; }
  function selOutline(){ esx.clearRect(0,0,W,H); const s = ED.sel;
    if (!s){ const pts = ED.lasso; if (pts && pts.length > 1){ esx.save(); esx.beginPath(); pts.forEach(([x, y], i) => i ? esx.lineTo(x, y) : esx.moveTo(x, y)); dash(); esx.restore(); } return; }
    esx.save();
    if (s.path){ esx.beginPath(); s.path.forEach(([x, y], i) => { const [a, b] = fwd(s, x, y); i ? esx.lineTo(a, b) : esx.moveTo(a, b); }); esx.closePath(); esx.fillStyle = 'rgba(80,160,255,.13)'; esx.fill(); dash(); }
    else { esx.save(); esx.globalAlpha = .35; esx.translate(s.cx + s.ox, s.cy + s.oy); esx.rotate(s.rot); esx.scale(s.sx, s.sy); esx.drawImage(s.tint, -s.cx, -s.cy); esx.restore(); }
    const hd = handles(s); esx.beginPath(); hd.box.forEach(([x, y], i) => i ? esx.lineTo(x, y) : esx.moveTo(x, y)); esx.closePath(); esx.lineWidth = .8; esx.setLineDash([3, 3]); esx.strokeStyle = 'rgba(255,255,255,.7)'; esx.stroke(); esx.setLineDash([]);
    esx.beginPath(); esx.moveTo(...hd.top); esx.lineTo(...hd.rot); esx.strokeStyle = '#fff'; esx.lineWidth = 1.2; esx.stroke();
    const r = hz()*.55; esx.lineWidth = 1.5; esx.strokeStyle = '#123';
    esx.beginPath(); esx.arc(...hd.rot, r, 0, Math.PI*2); esx.fillStyle = '#7ad83b'; esx.fill(); esx.stroke();
    esx.beginPath(); esx.rect(hd.scale[0] - r, hd.scale[1] - r, r*2, r*2); esx.fillStyle = '#2f7dff'; esx.fill(); esx.stroke();
    esx.restore();
    function dash(){ esx.lineWidth = 1.6; esx.setLineDash([5, 4]); esx.strokeStyle = '#fff'; esx.stroke(); esx.lineDashOffset = 4.5; esx.strokeStyle = '#000'; esx.stroke(); esx.setLineDash([]); esx.lineDashOffset = 0; }
  }
  function selRender(){ const s = ED.sel, X = s.L.x; X.putImageData(s.base, 0, 0); X.save(); X.translate(s.cx + s.ox, s.cy + s.oy); X.rotate(s.rot); X.scale(s.sx, s.sy); X.drawImage(s.piece, -s.cx, -s.cy); X.restore(); selOutline(); }
  function selCommit(){ if (!ED.sel && !ED.lasso) return; ED.sel = null; ED.lasso = null; ED.mv = ED.tf = null; selOutline(); thumbsLater(); }
  function selMake(L, piece, bb, path, tint){ ED.sel = { L, path, piece, tint, base: L.x.getImageData(0,0,W,H), bb, cx: (bb[0] + bb[2])/2, cy: (bb[1] + bb[3])/2, ox: 0, oy: 0, sx: 1, sy: 1, rot: 0 }; selRender(); }
  function selLift(path){
    const L = AL(), piece = makeCanvas(), px = ctx2(piece), p2 = new Path2D(); path.forEach(([x, y], i) => i ? p2.lineTo(x, y) : p2.moveTo(x, y)); p2.closePath();
    px.save(); px.clip(p2); px.drawImage(L.c, 0, 0); px.restore();
    L.x.save(); L.x.globalCompositeOperation = 'destination-out'; L.x.fill(p2); L.x.restore();
    const xs = path.map(p => p[0]), ys = path.map(p => p[1]);
    selMake(L, piece, [clamp(Math.min(...xs), 0, W), clamp(Math.min(...ys), 0, H), clamp(Math.max(...xs), 0, W), clamp(Math.max(...ys), 0, H)], path); }
  // 🪄 magic wand: the patch of similar colour you tapped, on this layer
  function wandLift(ix, iy){
    const L = AL(), d0 = L.x.getImageData(0,0,W,H); if (!d0.data[(iy*W + ix)*4 + 3]) return false;
    const reg = floodRegion(ix, iy, 70, L.x); if (!reg.length) return false;
    const piece = makeCanvas(), pd = ctx2(piece).createImageData(W, H), tint = makeCanvas(), td = ctx2(tint).createImageData(W, H);
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (const p of reg){ for (let k = 0; k < 4; k++) pd.data[p*4 + k] = d0.data[p*4 + k]; d0.data[p*4 + 3] = 0;
      td.data[p*4] = 80; td.data[p*4 + 1] = 160; td.data[p*4 + 2] = 255; td.data[p*4 + 3] = 255;
      const x = p % W, y = (p/W)|0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    ctx2(piece).putImageData(pd, 0, 0); ctx2(tint).putImageData(td, 0, 0); L.x.putImageData(d0, 0, 0);
    selMake(L, piece, [x0, y0, x1 + 1, y1 + 1], null, tint); return true; }
  const selHit = (x, y) => { const s = ED.sel; if (!s || s.L !== AL()) return false; const [u, v] = inv(s, x, y), b = s.bb, m = 2/Math.min(Math.abs(s.sx), 1);
    return u >= b[0] - m && u <= b[2] + m && v >= b[1] - m && v <= b[3] + m; };
  function handleHit(x, y){ const s = ED.sel; if (!s || s.L !== AL()) return null; const hd = handles(s), r = hz();
    if (Math.hypot(x - hd.rot[0], y - hd.rot[1]) < r) return { kind: 'rot', a0: Math.atan2(y - hd.c[1], x - hd.c[0]), r0: s.rot };
    if (Math.hypot(x - hd.scale[0], y - hd.scale[1]) < r) return { kind: 'scale', d0: Math.max(1, Math.hypot(x - hd.c[0], y - hd.c[1])), sx0: s.sx, sy0: s.sy };
    return null; }
  function selXf(fn){ const s = ED.sel; if (!s) return; snap(); fn(s); selRender(); }
  function selDelete(){ const s = ED.sel; if (!s) return; snap(); s.L.x.putImageData(s.base, 0, 0); ED.sel = null; selOutline(); thumbsLater(); }
  function selCopy(){ const s = ED.sel; if (!s) return; snap(); s.base = s.L.x.getImageData(0,0,W,H); s.ox += 12; s.oy += 12; selRender(); }   // stamps a copy where it is, keeps moving the new one
  function layerView(){ selCommit();
    const dim = $('layerDim').checked, a = AL();
    for (const L of ED.layers){ L.c.style.display = ED.step === 1 && L.vis ? '' : 'none'; L.c.style.opacity = dim && L !== a ? .35 : 1; }
    edImg.style.display = ED.step === 2 ? '' : 'none';
    edFin.style.display = ED.step === 2 ? '' : 'none'; edFin.style.opacity = .35;
    if (a?.role !== 'pair') ED.root = false;
    edRoot.style.display = ED.step === 1 && a?.role === 'pair' ? '' : 'none';
    $('rootBtn').classList.toggle('on', ED.root); $('rootBtn').disabled = a?.role !== 'pair';
    $('layerPanel').style.display = ED.step === 1 ? '' : 'none';
    $('drawArea').classList.toggle('full', ED.step !== 1);
    renderLayerList();
  }
  function renderLayerList(){
    const list = $('layerList'); list.innerHTML = '';
    for (const L of [...ED.layers].reverse()){
      const row = document.createElement('div'); row.className = 'ly' + (L.id === ED.active ? ' on' : '');
      const vis = document.createElement('button'); vis.className = 'vis'; vis.textContent = L.vis ? '👁️' : '🚫'; vis.title = 'ซ่อน/แสดง';
      vis.onclick = e => { e.stopPropagation(); L.vis = !L.vis; layerView(); };
      const lk = document.createElement('button'); lk.className = 'vis lk' + (L.lock ? ' on' : ''); lk.textContent = L.lock ? '🔒' : '🔓';
      lk.title = L.lock ? 'ล็อคอยู่: ระบายได้เฉพาะในส่วนที่วาดไว้แล้ว (คลิกเพื่อปลดล็อค)' : 'ล็อคเลเยอร์: วาดเกินขอบเดิมไม่ได้ แต่ยังระบายสีทับได้';
      lk.onclick = e => { e.stopPropagation(); L.lock = !L.lock; renderLayerList(); };
      const th = makeCanvas(88, 44); th.getContext('2d').drawImage(L.c, 0, 0, 88, 44);
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = L.name;
      nm.ondblclick = async () => { const n = await uiPrompt('ชื่อเลเยอร์', L.name); if (n){ L.name = n.trim() || L.name; renderLayerList(); } };
      const sel = document.createElement('select');
      sel.innerHTML = Object.entries(LROLES).map(([k, v]) => `<option value="${k}" ${k === L.role ? 'selected' : ''}>${v}</option>`).join('');
      sel.onclick = e => e.stopPropagation();
      sel.onchange = () => { L.role = sel.value; layerView(); };
      row.append(vis, th, nm, lk, sel);
      row.onclick = () => { ED.active = L.id; layerView(); };
      list.append(row);
    }
  }
  let thumbT = 0;
  const thumbsLater = () => { clearTimeout(thumbT); thumbT = setTimeout(renderLayerList, 250); };
  $('layerDim').onchange = layerView;
  $('rootBtn').onclick = () => { ED.root = !ED.root; layerView(); };
  $('lyAdd').onclick = () => { const a = AL(); newLayer(`เลเยอร์ ${ED.nextL}`, a?.role || 'body', null, ED.layers.indexOf(a) + 1); layerView(); };
  $('lyDup').onclick = () => { const a = AL(); newLayer(a.name + ' (สำเนา)', a.role, a.c, ED.layers.indexOf(a) + 1); layerView(); };
  $('lyUp').onclick = () => { const i = ED.layers.indexOf(AL()); if (i < ED.layers.length-1){ [ED.layers[i], ED.layers[i+1]] = [ED.layers[i+1], ED.layers[i]]; restack(); layerView(); } };
  $('lyDown').onclick = () => { const i = ED.layers.indexOf(AL()); if (i > 0){ [ED.layers[i], ED.layers[i-1]] = [ED.layers[i-1], ED.layers[i]]; restack(); layerView(); } };
  $('lyMerge').onclick = () => { const i = ED.layers.indexOf(AL()); if (i <= 0) return; snap(); const a = ED.layers[i], b = ED.layers[i-1];
    b.x.drawImage(a.c, 0, 0); a.c.remove(); ED.layers.splice(i, 1); ED.active = b.id; layerView(); };
  $('lyDel').onclick = async () => { if (ED.layers.length <= 1) return uiAlert('ต้องมีอย่างน้อย 1 เลเยอร์');
    const a = AL(); if (alphaBBox(a.c) && !(await uiConfirm(`ลบเลเยอร์ “${a.name}”?`))) return;
    const i = ED.layers.indexOf(a); a.c.remove(); ED.layers.splice(i, 1); ED.active = ED.layers[Math.max(0, i-1)].id; layerView(); };

  /* ---------- tools ---------- */
  const PAL = ['#111111','#ffffff','#ff3b3b','#ff8a3d','#ffd23d','#7ad83b','#22b573','#26c6da','#2f7dff','#7a5cff','#d65cff','#ff5ca8','#8a5a3c','#c0c0c0','#5a6b7a','#ffe0b2'];
  PAL.forEach(c => { const s = document.createElement('div'); s.className = 'sw'; s.style.background = c; s.onclick = () => { ED.color = c; ED.pat = null; $('edColor').value = c; document.querySelectorAll('.sw').forEach(x => x.classList.toggle('on', x === s)); }; $('palette').appendChild(s); });
  $('edColor').oninput = e => { ED.color = e.target.value; ED.pat = null; document.querySelectorAll('.sw').forEach(x => x.classList.remove('on')); };
  $('edSize').oninput = e => { ED.size = +e.target.value; ED.pat = null; };
  $('edBlend').oninput = e => ED.blend = +e.target.value/100;
  $('lblSize').oninput = e => ED.lsize = +e.target.value;
  const group = (sel, fn) => document.querySelectorAll(sel).forEach(b => b.onclick = () => { fn(b); document.querySelectorAll(sel).forEach(x => x.classList.toggle('on', x === b)); });
  group('#penTools [data-t]', b => { if (b.dataset.t !== 'pick') ED.prevTool = b.dataset.t; ED.tool = b.dataset.t; $('brushOpts').style.display = ED.tool === 'pen' ? '' : 'none'; $('fillOpts').style.display = ED.tool === 'fill' ? '' : 'none'; $('blendLbl').style.display = ED.tool === 'blend' ? '' : 'none'; $('shapeOpts').style.display = ED.tool === 'shape' ? '' : 'none'; $('moveOpts').style.display = ED.tool === 'move' ? '' : 'none'; if (ED.tool !== 'move') selCommit(); });
  group('#moveOpts [data-mm]', b => { ED.mvMode = b.dataset.mm; selCommit(); });
  $('mvDone').onclick = selCommit;
  group('#brushOpts [data-br]', b => { ED.brush = b.dataset.br; ED.pat = null; });
  group('#fillOpts [data-fm]', b => ED.fillMode = b.dataset.fm);
  $('edColor2').oninput = e => ED.color2 = e.target.value;
  $('mvFlipH').onclick = () => selXf(s => s.sx *= -1); $('mvFlipV').onclick = () => selXf(s => s.sy *= -1);
  $('mvRotL').onclick = () => selXf(s => s.rot -= Math.PI/12); $('mvRotR').onclick = () => selXf(s => s.rot += Math.PI/12);
  $('mvBig').onclick = () => selXf(s => { s.sx *= 1.1; s.sy *= 1.1; }); $('mvSmall').onclick = () => selXf(s => { s.sx /= 1.1; s.sy /= 1.1; }); $('mvDel').onclick = selDelete; $('mvCopy').onclick = selCopy;
  group('#shapeOpts [data-sh]', b => ED.shape = b.dataset.sh);
  group('#shapeOpts [data-sf]', b => ED.shapeFill = b.dataset.sf === '1');
  $('shapeEven').onchange = e => ED.shapeEven = e.target.checked;
  group('#lblTools [data-l]', b => ED.lbl = +b.dataset.l);
  group('#lblTools [data-lm]', b => ED.lmode = b.dataset.lm);
  group('#st3 [data-g]', b => ED.gender = b.dataset.g);
  $('edSpin').onchange = e => ED.spin = e.target.checked;
  $('toggleLbl').onclick = () => edLbl.style.display = edLbl.style.display === 'none' ? '' : 'none';

  function blankStart(){
    elx.clearRect(0,0,W,H); erx.clearRect(0,0,W,H);
    resetLayers([['ตัวปลา', 'body'], ['ครีบคู่', 'pair']]);
  }
  function open(opts = {}){
    ED.step = 1; ED.undo = []; resetView(); ED.root = false; ED.pre = null; ED.prof = null; ED.hprof = null; ED.swim = null; setEdit(null); blankStart();
    $('edName').value = pickName(); $('edNewSp').value = ''; setRole(opts.role || ED.role || 'herb');
    setStep(1); $('editor').style.display = 'block';
  }
  // start from an existing fish: same shape & parts, recolour / edit freely
  function openFrom(src){
    ED.step = 1; ED.undo = []; resetView(); ED.root = false;
    const fd = src.fd, hue = src.hue || 0;
    elx.clearRect(0,0,W,H); erx.clearRect(0,0,W,H);
    elx.drawImage(labelsToCanvas(fd.labels), 0, 0);
    if (fd.root) erx.drawImage(fd.root, 0, 0);
    resetLayers([['ตัวปลา', 'body', hueShift(fd.img, hue)], ['ครีบคู่', 'pair', fd.fin ? hueShift(fd.fin, hue) : null]]);
    ED.pre = { speciesId: src.speciesId }; ED.prof = src.prof ? [...src.prof] : null; ED.hprof = null; ED.swim = src.swim ? { ...src.swim } : null;
    $('edName').value = pickName(); $('edNewSp').value = ''; setRole(src.role || 'herb', src.len); setEdit(src.edit || null);
    setStep(1); $('editor').style.display = 'block';
  }
  // ✏️ edit mode: the drawing replaces an existing fish instead of releasing new ones
  function setEdit(e){
    ED.edit = e;
    document.querySelectorAll('.edNew').forEach(x => x.style.display = e ? 'none' : '');
    document.querySelectorAll('.edEd').forEach(x => x.style.display = e && e.same > 1 ? '' : 'none');
    $('edTitle').textContent = e ? `✏️ แก้ไข ${e.name}` : '🧬 สร้างปลาตัวใหม่';
    if (e){ $('edName').value = e.name; $('edAllT').textContent = `ใช้กับปลาที่วาดแบบเดียวกันทั้งหมด (${e.same} ตัว)`; $('edAll').checked = true;
      document.querySelector(`#st3 [data-g="${e.gender}"]`)?.click(); }
  }
  function setStep(s){
    ED.step = s;
    for (const i of [1,2,3]) $('st'+i).style.display = i === s ? '' : 'none';
    document.querySelectorAll('#steps span').forEach(x => x.classList.toggle('cur', +x.dataset.s === s));
    edLbl.style.display = s >= 2 ? '' : 'none';
    $('drawArea').style.display = $('edCommon').style.display = s === 3 ? 'none' : '';
    $('edPrev').style.visibility = s > 1 ? 'visible' : 'hidden';
    $('edNext').textContent = s === 3 ? (ED.edit ? '💾 บันทึกการแก้ไข' : '🌊 ปล่อยลงทะเล!') : 'ถัดไป →';
    layerView();
    if (s === 3) enterStep3(); else stopPreview();
  }
  const snap = () => { ED.undo.push({ L: ED.layers.map(l => [l.id, l.x.getImageData(0,0,W,H)]), lbl: elx.getImageData(0,0,W,H), root: erx.getImageData(0,0,W,H) }); if (ED.undo.length > 40) ED.undo.shift(); };
  $('edUndo').onclick = () => { if (ED.sel || ED.lasso){ ED.sel = null; ED.lasso = null; ED.mv = null; selOutline(); } const u = ED.undo.pop(); if (!u) return;
    for (const [id, d] of u.L){ const l = ED.layers.find(x => x.id === id); if (l) l.x.putImageData(d, 0, 0); }
    elx.putImageData(u.lbl, 0, 0); erx.putImageData(u.root, 0, 0); if (ED.step === 2) compose(); thumbsLater(); };
  $('edClear').onclick = () => { snap(); if (ED.step === 2) elx.clearRect(0,0,W,H); else { AC().clearRect(0,0,W,H); if (AL().role === 'pair') erx.clearRect(0,0,W,H); thumbsLater(); } };
  $('edFlip').onclick = () => { snap();
    for (const [c, x] of [...ED.layers.map(l => [l.c, l.x]), [edLbl, elx], [edRoot, erx], [edImg, eix], [edFin, efx]]){
      const t = makeCanvas(); t.getContext('2d').drawImage(c,0,0); x.clearRect(0,0,W,H); x.save(); x.translate(W,0); x.scale(-1,1); x.drawImage(t,0,0); x.restore(); }
    thumbsLater(); };
  $('edImport').onclick = () => $('edFile').click();
  $('edFile').onchange = async e => {
    const file = e.target.files[0]; if (!file) return; e.target.value = '';
    const img = await loadImg(URL.createObjectURL(file));
    const s = Math.min(W/img.width, H/img.height) * .95, a = AL();
    const L = newLayer(file.name.replace(/\.[^.]+$/, '').slice(0, 16) || 'นำเข้า', a?.role || 'body', null, ED.layers.indexOf(a) + 1);
    L.x.drawImage(img, (W - img.width*s)/2, (H - img.height*s)/2, img.width*s, img.height*s);
    layerView();
  };
  $('edExport').onclick = () => { compose(); uiSaveImage(fdComposite({ img: edImg, fin: edFin }).toDataURL('image/png'), ($('edName').value || 'fish') + '.png'); };
  $('edSample').onclick = () => { snap(); const s = genSampleFish();
    elx.clearRect(0,0,W,H); erx.clearRect(0,0,W,H); elx.drawImage(s.lbl,0,0); erx.drawImage(s.root,0,0);
    resetLayers([['ตัวปลา', 'body', s.img], ['ครีบคู่', 'pair', s.fin]]); layerView(); };
  $('edClose').onclick = close;
  function close(){ selCommit(); $('editor').style.display = 'none'; stopPreview(); }
  $('edPrev').onclick = () => setStep(Math.max(1, ED.step - 1));
  $('edNext').onclick = () => {
    if (ED.step === 1){
      compose();
      const bb = alphaBBox(edImg); if (!bb || bb.w * bb.h < 800) return uiAlert('วาดปลาให้ใหญ่กว่านี้หน่อยนะ 🐟 (ต้องมีเลเยอร์ “ตัวปลา” ที่วาดแล้ว)');
      if (!alphaBBox(edLbl)) autoSplit(false);
      // keep labels only where the body exists, and mark single (median) fin layers as fin automatically
      elx.save(); elx.globalCompositeOperation = 'destination-in'; elx.drawImage(edImg, 0, 0); elx.restore();
      const mm = medianMask(); if (alphaBBox(mm)){ const t = makeCanvas(), tx = ctx2(t); tx.drawImage(mm, 0, 0); tx.globalCompositeOperation = 'source-in'; tx.fillStyle = `rgb(${LCOL[4].join(',')})`; tx.fillRect(0,0,W,H); elx.drawImage(t, 0, 0); }
      setStep(2);
    } else if (ED.step === 2){
      const lab = readLabels(edLbl, edImg); let h = 0, t = 0; for (const v of lab){ if (v===1) h++; else if (v===3) t++; }
      if (h < 30 || t < 30) return uiAlert('ต้องระบาย “หัว” และ “หาง” อย่างน้อยอย่างละส่วน (กด ✨ แบ่งอัตโนมัติ ได้)');
      setStep(3);
    } else finish();
  };
  function autoSplit(withSnap = true){
    if (withSnap) snap();
    const bb = alphaBBox(edImg); if (!bb) return;
    const id = eix.getImageData(0,0,W,H).data, ld = elx.getImageData(0,0,W,H);
    const cur = readLabels(edLbl, edImg);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++){
      const i = y*W+x; if (id[i*4+3] <= 30) continue;
      if (cur[i] === 4 && ld.data[i*4+3] > 100) continue;
      const rel = (x - bb.x0)/bb.w, l = rel > .74 ? 1 : rel < .27 ? 3 : 2, c = LCOL[l];
      ld.data[i*4] = c[0]; ld.data[i*4+1] = c[1]; ld.data[i*4+2] = c[2]; ld.data[i*4+3] = 255;
    }
    elx.putImageData(ld, 0, 0);
  }
  $('autoSplit').onclick = () => autoSplit(true);

  /* ---------- step 3: what it eats, how big, species + 3D preview ---------- */
  ED.role = 'herb';
  function setRole(r, len){
    ED.role = r; const R = ROLES[r], sl = $('edOcLen');
    document.querySelectorAll('#edRoles [data-role]').forEach(b => b.classList.toggle('on', b.dataset.role === r));
    sl.min = sliderFromLen(R.len[0]); sl.max = sliderFromLen(R.len[1]); sl.value = sliderFromLen(len ?? R.def);
    $('edRoleTxt').textContent = R.d; ocLabel();
  }
  document.querySelectorAll('#edRoles [data-role]').forEach(b => b.onclick = () => setRole(b.dataset.role));
  function fillSelects(){
    const sp = deps.species();
    $('edSpecies').innerHTML = `<option value="new">➕ สร้างสายพันธุ์ใหม่</option>` + sp.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
    if (ED.pre?.speciesId && sp.some(s => s.id === ED.pre.speciesId)) $('edSpecies').value = ED.pre.speciesId;
  }
  function ocLabel(){ const m = lenFromSlider(+$('edOcLen').value); $('edOcLenT').textContent = fmtLen(m); const fd = ED.fd; if (fd && ED.step === 3) drawSizeCompare($('edCmp'), fdComposite(fd), m); }
  $('edOcLen').addEventListener('input', ocLabel);
  const updateLabels = () => { $('edNewSp').style.display = $('edSpecies').value === 'new' ? '' : 'none'; };
  $('edSpecies').addEventListener('change', updateLabels);
  function enterStep3(){
    ED.fd = normalizeFish(edImg, edLbl, edFin, edRoot); markPreset(ED.prof ? null : 'auto'); ED.fd.swim = ED.swim; swimUI();
    fillSelects();
    if (!$('edNewSp').value) $('edNewSp').value = 'พันธุ์' + ($('edName').value || pickName());
    updateLabels(); ocLabel(); startPreview();
  }
  function finish(){
    const fd = ED.fd || normalizeFish(edImg, edLbl, edFin, edRoot); if (!fd) return; fd.prof = ED.prof ? [...ED.prof] : null; fd.hprof = null; fd.swim = ED.swim && ED.swim.s !== 'fish' ? { s: ED.swim.s, t: ED.swim.t } : null;
    const ok = deps.onFinish({
      fd, name: $('edName').value.trim() || pickName(), gender: ED.gender, count: +$('edCount').value, role: ED.role,
      len: +lenFromSlider(+$('edOcLen').value).toFixed(2),
      speciesId: $('edSpecies').value === 'new' ? null : +$('edSpecies').value,
      newSpeciesName: $('edNewSp').value.trim() || 'สายพันธุ์ใหม่',
      edit: ED.edit, all: ED.edit ? $('edAll').checked && ED.edit.same > 1 : false,
    });
    if (ok !== false) close();
  }

  // live preview with its own tiny renderer
  const pv = { r: null, scene: null, cam: null, mesh: null, raf: 0, t: 0, yaw: .55, pitch: .3, rig: null, drag: null, hot: -1 };
  function startPreview(){
    const cv = $('edPreview');
    if (!pv.r){
      pv.r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
      pv.r.toneMapping = THREE.ACESFilmicToneMapping; pv.r.toneMappingExposure = 1.2;
      pv.scene = new THREE.Scene();
      pv.scene.add(new THREE.HemisphereLight(0xcfefff, 0x334455, 1.1));
      const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(1, 3, 4); pv.scene.add(dl);
      pv.cam = new THREE.PerspectiveCamera(35, 2, .1, 50);
    }
    const w = cv.clientWidth || 480, h = cv.clientHeight || 240;
    pv.r.setPixelRatio(Math.min(devicePixelRatio, 2)); pv.r.setSize(w, h, false); pv.cam.aspect = w/h; pv.cam.updateProjectionMatrix();
    if (pv.mesh){ pv.scene.remove(pv.mesh); pv.mesh.traverse(o => { if (o.isMesh){ o.geometry.dispose(); o.material.map.dispose(); o.material.dispose(); } }); }
    const rig = buildRig(ED.fd);
    const mk = (g, c) => { const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, alphaTest: .5, roughness: .55, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: .15 })); };
    const finM = mk(rig.finGeom, rig.finCanvas); finM.material.side = THREE.DoubleSide;
    pv.mesh = new THREE.Group(); pv.mesh.add(mk(rig.geom, rig.bodyCanvas), finM);
    if (rig.pf){ const pf = mk(rig.pf.geom, rig.pf.canvas); pf.material.side = rig.pf.closed ? THREE.FrontSide : THREE.DoubleSide; pv.mesh.add(pf); }
    pv.scene.add(pv.mesh); pv.rig = rig;
    // 🫧 sculpt rings (tail → head), shared with the sculpt window
    const cv2 = $('edPreview'); pv.H = shapeHandles(rig, pv.mesh, pv.cam, cv2, ED, (t, j) => { shapeText({ t, j }); markPreset(null); });
    pv.drag = null;
    cv2.onpointerdown = e => { cv2.setPointerCapture(e.pointerId); pv.drag = pv.H.begin(e) || { x: e.clientX, y: e.clientY }; };
    cv2.onpointermove = e => { const d = pv.drag;
      if (!d){ cv2.style.cursor = pv.H.hover(e) ? 'grab' : 'move'; return; }
      if (d.t) pv.H.move(d, e);
      else { pv.yaw += (e.clientX - d.x)*.01; pv.pitch = clamp(pv.pitch + (e.clientY - d.y)*.01, -1.3, 1.3); d.x = e.clientX; d.y = e.clientY; } };
    cv2.onpointerup = cv2.onpointercancel = () => { pv.drag = null; pv.H.end(); };
    applyProfile(rig, ED.prof, ED.hprof); shapeText(null); swimUI();
    cancelAnimationFrame(pv.raf);
    let last = performance.now();
    const tick = now => {
      pv.raf = requestAnimationFrame(tick);
      const dt = Math.min(.05, (now - last)/1000); last = now; pv.t += dt;
      const calm = pv.drag?.t ? .2 : 1;   // hold still while you pull a ring
      deformRig(rig, pv.t*5, pv.t*5.5, .09*calm, Math.sin(pv.t*.7)*.12*calm);
      pv.mesh.scale.setScalar(1.9);
      pv.mesh.rotation.set(pv.pitch, pv.yaw + (ED.spin ? pv.t*.8 : Math.sin(pv.t*.5)*.15*calm), 0, 'XYZ');
      pv.cam.position.set(0, .35, 2.9); pv.cam.lookAt(0, 0, 0);
      pv.mesh.updateMatrixWorld(); pv.H.place();
      pv.r.render(pv.scene, pv.cam);
    };
    pv.raf = requestAnimationFrame(tick);
  }
  const PRESETS = { auto: null, slim: [.55, .6, .7, .72, .7, .62, .55], puff: [.7, 1.25, 1.9, 2.2, 2.1, 1.7, 1.2], flat: [.4, .42, .45, .48, .48, .45, .42], round: [.8, 1.15, 1.45, 1.55, 1.5, 1.35, 1.1] };
  function markPreset(k){ document.querySelectorAll('#edShape [data-sh]').forEach(b => b.classList.toggle('on', b.dataset.sh === k)); }
  function shapeText(d){ $('edShapeT').textContent = shapeLabel(ED, d); }
  document.querySelectorAll('#edShape [data-sh]').forEach(b => b.onclick = () => { const p = PRESETS[b.dataset.sh]; ED.prof = p ? [...p] : null; if (!p) ED.hprof = null;
    if (pv.rig) applyProfile(pv.rig, ED.prof, ED.hprof); markPreset(b.dataset.sh); shapeText(null); });
  // 🏊 swim style (+ flipper thickness for turtles)
  const SWT = { fish: 'หางโบกซ้าย-ขวา แบบปลาทั่วไป', dolphin: 'ตัวงอขึ้น-ลง ไม่ส่ายซ้าย-ขวา แบบโลมา · ส่วนที่ระบายสีฟ้า (หาง) จะถูกบิด 90° ให้แบน · ครีบกับหางหนาตามแถบด้านล่าง', turtle: 'ตัวนิ่ง ใช้ครีบคู่พายว่าย แบบเต่า · ครีบต้องวาดในเลเยอร์ “ครีบคู่”' };
  function swimUI(){ const s = ED.swim?.s || 'fish', t = ED.swim?.t ?? .5;
    document.querySelectorAll('#edSwim [data-sw]').forEach(b => b.classList.toggle('on', b.dataset.sw === s));
    $('edSwimT').textContent = SWT[s] + (s === 'turtle' && ED.fd && !buildRigHasPair() ? ' ⚠️ ปลาตัวนี้ยังไม่มีครีบคู่' : '');
    $('edFinTRow').style.display = s === 'turtle' || s === 'dolphin' ? '' : 'none'; $('edFinTL').textContent = s === 'dolphin' ? '🐬 ความหนาครีบ + หาง' : '🦵 ความหนาครีบ'; $('edFinT').value = Math.round(t*100); $('edFinTV').textContent = t ? Math.round(t*100) + '%' : 'บางสุด'; }
  const buildRigHasPair = () => !!pv.rig?.pf;
  document.querySelectorAll('#edSwim [data-sw]').forEach(b => b.onclick = () => {
    ED.swim = { s: b.dataset.sw, t: ED.swim?.t ?? .5 }; if (ED.fd){ ED.fd.swim = ED.swim; if (ED.step === 3) startPreview(); } swimUI(); });
  $('edFinT').addEventListener('input', e => { if (!ED.swim) return; ED.swim.t = +e.target.value/100; if (pv.rig?.swim) pv.rig.swim.t = ED.swim.t; swimUI(); });
  $('edFinT').addEventListener('change', () => { if (ED.fd && ED.step === 3) startPreview(); });
  function stopPreview(){ cancelAnimationFrame(pv.raf); }

  /* ---------- drawing ---------- */
  /* ---------- view: zoom / rotate / pan (only how it looks; pixels stay 512×256) ---------- */
  const VW = { z: 1, rot: 0, px: 0, py: 0 }, ptrs = new Map(); let spaceDown = false, panning = null, pinch = null;
  function applyView(){
    VW.z = clamp(VW.z, .5, 8);
    view.style.transform = `translate(${VW.px}px,${VW.py}px) rotate(${VW.rot}deg) scale(${VW.z})`;
    $('ezZoom').textContent = Math.round(VW.z*100) + '%' + (VW.rot ? ` · ${((VW.rot % 360) + 360) % 360}°` : '');
  }
  // zoom (and/or rotate) around a screen point so the pixel under it stays put
  function zoomAt(cx, cy, nz, drot = 0){
    const r = wrap.getBoundingClientRect(), ox = cx - r.left - r.width/2, oy = cy - r.top - r.height/2;
    nz = clamp(nz, .5, 8); const k = nz/VW.z, a = drot*Math.PI/180, c = Math.cos(a), s = Math.sin(a);
    const dx = (VW.px - ox)*k, dy = (VW.py - oy)*k;
    VW.px = ox + dx*c - dy*s; VW.py = oy + dx*s + dy*c; VW.z = nz; VW.rot += drot; applyView();
  }
  function resetView(){ Object.assign(VW, { z: 1, rot: 0, px: 0, py: 0 }); applyView(); }
  // screen → image pixel (undo translate, rotate, scale)
  const edPt = e => {
    const r = wrap.getBoundingClientRect(), w = wrap.clientWidth, h = wrap.clientHeight;
    let x = e.clientX - r.left - r.width/2 - VW.px, y = e.clientY - r.top - r.height/2 - VW.py;
    const a = -VW.rot*Math.PI/180, c = Math.cos(a), s = Math.sin(a);
    [x, y] = [(x*c - y*s)/VW.z, (x*s + y*c)/VW.z];
    return [(x + w/2)/w*W, (y + h/2)/h*H];
  };
  wrap.addEventListener('wheel', e => { e.preventDefault();
    if (e.shiftKey) zoomAt(e.clientX, e.clientY, VW.z, (e.deltaY || e.deltaX) > 0 ? 15 : -15);
    else zoomAt(e.clientX, e.clientY, VW.z*Math.exp(-e.deltaY*.0015)); }, { passive: false });
  wrap.addEventListener('contextmenu', e => e.preventDefault());
  const mid = () => { const r = wrap.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; };
  $('ezIn').onclick = () => zoomAt(...mid(), VW.z*1.25);
  $('ezOut').onclick = () => zoomAt(...mid(), VW.z/1.25);
  $('ezRotL').onclick = () => zoomAt(...mid(), VW.z, -15);
  $('ezRotR').onclick = () => zoomAt(...mid(), VW.z, 15);
  $('ezReset').onclick = resetView;
  addEventListener('keydown', e => { if ($('editor').style.display !== 'block' || e.target.matches('input,textarea,select')) return;
    if (e.code === 'Space'){ if (!spaceDown){ spaceDown = true; wrap.classList.add('pan'); } e.preventDefault(); }
    else if (e.key === '0') resetView(); else if (e.key === '+' || e.key === '=') $('ezIn').click(); else if (e.key === '-') $('ezOut').click();
    else if (e.key === '[') $('ezRotL').click(); else if (e.key === ']') $('ezRotR').click(); });
  addEventListener('keyup', e => { if (e.code === 'Space'){ spaceDown = false; wrap.classList.remove('pan'); } });
  // pan with Space/middle/right drag; two fingers = pinch zoom + rotate + pan (cancels the stroke the first finger began)
  wrap.addEventListener('pointerdown', e => {
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2){
      if (ED.drawing){ ED.drawing = false; ED.last = null; $('edUndo').click(); }
      const [a, b] = [...ptrs.values()];
      pinch = { d: Math.hypot(b[0]-a[0], b[1]-a[1]), ang: Math.atan2(b[1]-a[1], b[0]-a[0]), mx: (a[0]+b[0])/2, my: (a[1]+b[1])/2 };
      e.stopImmediatePropagation(); return;
    }
    if (spaceDown || e.button === 1 || e.button === 2){
      panning = [e.clientX, e.clientY]; wrap.classList.add('panning'); try { wrap.setPointerCapture(e.pointerId); } catch (_){}
      e.preventDefault(); e.stopImmediatePropagation();
    }
  }, true);
  wrap.addEventListener('pointermove', e => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && ptrs.size >= 2){
      const [a, b] = [...ptrs.values()], d = Math.hypot(b[0]-a[0], b[1]-a[1]), ang = Math.atan2(b[1]-a[1], b[0]-a[0]);
      const mx = (a[0]+b[0])/2, my = (a[1]+b[1])/2;
      VW.px += mx - pinch.mx; VW.py += my - pinch.my;
      zoomAt(mx, my, VW.z*d/pinch.d, (ang - pinch.ang)*180/Math.PI);
      Object.assign(pinch, { d, ang, mx, my }); e.stopImmediatePropagation(); return;
    }
    if (panning){ VW.px += e.clientX - panning[0]; VW.py += e.clientY - panning[1]; panning = [e.clientX, e.clientY]; applyView(); e.stopImmediatePropagation(); }
  }, true);
  const ptrUp = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
    if (panning){ panning = null; wrap.classList.remove('panning'); e.stopImmediatePropagation(); }
    if (ptrs.size){ ED.drawing = false; ED.last = null; } };
  wrap.addEventListener('pointerup', ptrUp, true); wrap.addEventListener('pointercancel', ptrUp, true);
  applyView();
  // 🪣 paint bucket. The boundary comes from what you see (every visible layer of this group), so lines on another layer hold the paint too.
  //    The soft (anti-aliased) rim of a line is painted as well, mixed by how much line is in it, so no white ring is left
  function bucket(ix, iy, grad){
    const X = AC(), L = AL(), lk = L.lock, smp = makeCanvas(), sx = ctx2(smp);
    drawLayers(sx, ED.layers.filter(l => l.vis && (l.role === 'pair') === (L.role === 'pair')));
    if (!L.vis) sx.drawImage(L.c, 0, 0);
    const sd = sx.getImageData(0,0,W,H).data, i0 = (iy*W+ix)*4, T = [sd[i0], sd[i0+1], sd[i0+2], sd[i0+3]], TOL = 90;
    const diff = p => Math.abs(sd[p*4]-T[0]) + Math.abs(sd[p*4+1]-T[1]) + Math.abs(sd[p*4+2]-T[2]) + Math.abs(sd[p*4+3]-T[3])*1.5;
    const reg = floodRegion(ix, iy, TOL, sx), inR = new Uint8Array(W*H); for (const p of reg) inR[p] = 1;
    // the rim: up to 2 px past the region, stopping at the solid core of a line
    let ring = reg, edge = [];
    for (let k = 0; k < 2; k++){ const nx = [];
      for (const p of ring){ const x = p % W, y = (p/W)|0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++){ if (!dx && !dy) continue; const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const q = yy*W + xx; if (inR[q]) continue; inR[q] = 2; edge.push(q); if (diff(q) < 380) nx.push(q); } }
      ring = nx; }
    const id = X.getImageData(0,0,W,H), d = id.data, c1 = hexRGB(ED.color), c2 = hexRGB(ED.color2 || ED.color);
    // 🌈 gradient: along the drag; a plain tap runs it top → bottom over the area
    let gx = 0, gy = 0, gdx = 0, gdy = 0, gl = 0;
    if (grad){ [gx, gy] = grad; gdx = grad[2] - gx; gdy = grad[3] - gy; gl = gdx*gdx + gdy*gdy;
      if (gl < 16){ let y0 = H, y1 = 0; for (const p of reg){ const y = (p/W)|0; if (y < y0) y0 = y; if (y > y1) y1 = y; } gx = ix; gy = y0; gdx = 0; gdy = Math.max(1, y1 - y0); gl = gdy*gdy; } }
    let r, g, b; const col = p => { if (!grad){ [r, g, b] = c1; return; } const t = clamp(((p % W - gx)*gdx + (((p/W)|0) - gy)*gdy)/gl, 0, 1); r = c1[0] + (c2[0] - c1[0])*t; g = c1[1] + (c2[1] - c1[1])*t; b = c1[2] + (c2[2] - c1[2])*t; };
    for (const p of reg){ if (lk && !d[p*4+3]) continue; col(p); d[p*4] = r; d[p*4+1] = g; d[p*4+2] = b; if (!lk) d[p*4+3] = 255; }
    for (const p of edge){ const a = d[p*4+3]/255; col(p);
      if (a < .08){ if (lk || diff(p) >= 380) continue; d[p*4] = r; d[p*4+1] = g; d[p*4+2] = b; d[p*4+3] = 255; continue; }   // empty here (line on another layer): fill under it
      if (a < .98){ d[p*4] = d[p*4]*a + r*(1 - a); d[p*4+1] = d[p*4+1]*a + g*(1 - a); d[p*4+2] = d[p*4+2]*a + b*(1 - a); if (!lk) d[p*4+3] = 255; continue; }   // half-see-through rim: paint behind it
      // solid rim = old colour mixed with line colour: swap the old colour's share for the new colour
      const w = T[3] > 128 ? Math.max(0, 1 - diff(p)/450) : 0; if (!w) continue;
      d[p*4] = clamp(d[p*4] + (r - T[0])*w, 0, 255); d[p*4+1] = clamp(d[p*4+1] + (g - T[1])*w, 0, 255); d[p*4+2] = clamp(d[p*4+2] + (b - T[2])*w, 0, 255); }
    X.putImageData(id, 0, 0); thumbsLater();
  }
  // 💧 eyedropper: the colour you see at that spot (all visible layers)
  function pickColor(ix, iy){ const c = makeCanvas(), x = ctx2(c); drawLayers(x, ED.layers.filter(l => l.vis)); const p = x.getImageData(ix, iy, 1, 1).data; if (p[3] < 20) return;
    const hex = '#' + [p[0], p[1], p[2]].map(v => v.toString(16).padStart(2, '0')).join(''); ED.color = hex; $('edColor').value = hex; document.querySelectorAll('.sw').forEach(s => s.classList.remove('on'));
    $('edColor').style.outline = '3px solid #fff'; setTimeout(() => $('edColor').style.outline = '', 400);
    if (ED.tool === 'pick') document.querySelector(`#penTools [data-t="${ED.prevTool || 'pen'}"]`)?.click(); }
  // 🐠 pattern brushes: a tile in the current colour, repeated from the canvas corner so strokes line up
  function brushPattern(X){
    const t = Math.max(8, Math.round(ED.size*.9)), c = makeCanvas(), x = ctx2(c), [r, g, b] = hexRGB(ED.color), dk = `rgb(${r*.55|0},${g*.55|0},${b*.55|0})`, lt = `rgb(${Math.min(255, r + 70)},${Math.min(255, g + 70)},${Math.min(255, b + 70)})`;
    c.width = t; c.height = t;
    if (ED.brush === 'scales'){ c.height = Math.round(t*.75); x.fillStyle = ED.color; x.fillRect(0, 0, t, c.height); x.lineWidth = Math.max(1, t/10);
      for (const [cx, cy] of [[0, 0], [t, 0], [t/2, c.height/2], [0, c.height], [t, c.height]]){ x.beginPath(); x.arc(cx, cy, t/2, .15, Math.PI - .15); x.strokeStyle = dk; x.stroke(); x.beginPath(); x.arc(cx, cy - t*.08, t/2.6, .5, Math.PI - .5); x.strokeStyle = lt; x.lineWidth = Math.max(1, t/16); x.stroke(); x.lineWidth = Math.max(1, t/10); } }
    else if (ED.brush === 'dots'){ x.fillStyle = ED.color; x.beginPath(); x.arc(t/2, t/2, t*.22, 0, 7); x.fill(); }
    else if (ED.brush === 'stripes'){ x.fillStyle = ED.color; x.fillRect(0, 0, t*.45, t); }
    else if (ED.brush === 'spots'){ x.fillStyle = ED.color; x.beginPath(); x.ellipse(t*.3, t*.35, t*.2, t*.14, .4, 0, 7); x.fill(); x.beginPath(); x.ellipse(t*.78, t*.8, t*.12, t*.09, -.3, 0, 7); x.fill(); }
    return X.createPattern(c, 'repeat'); }
  // 🔷 shapes: drag a box; Shift (or 🔒 สัดส่วน) keeps it even
  function shapePath(X, x0, y0, x1, y1){
    if (ED.shapeEven || ED.shift){ const s = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)); x1 = x0 + Math.sign(x1 - x0 || 1)*s; y1 = y0 + Math.sign(y1 - y0 || 1)*s; }
    const l = Math.min(x0, x1), t = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), cx = l + w/2, cy = t + h/2;
    const poly = pts => { X.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) X.lineTo(p[0], p[1]); X.closePath(); };
    const ngon = (n, rot = -Math.PI/2, inner = 0) => { const pts = [], m = inner ? n*2 : n;
      for (let i = 0; i < m; i++){ const a = rot + i*Math.PI*2/m, k = inner && i % 2 ? inner : 1; pts.push([cx + Math.cos(a)*w/2*k, cy + Math.sin(a)*h/2*k]); } poly(pts); };
    X.beginPath();
    switch (ED.shape){
      case 'line': X.moveTo(x0, y0); X.lineTo(x1, y1); break;
      case 'rect': X.rect(l, t, w, h); break;
      case 'round': { const rr = Math.min(w, h)*.25; X.roundRect ? X.roundRect(l, t, w, h, rr) : X.rect(l, t, w, h); break; }
      case 'ellipse': X.ellipse(cx, cy, w/2, h/2, 0, 0, Math.PI*2); break;
      case 'tri': poly([[cx, t], [l + w, t + h], [l, t + h]]); break;
      case 'rtri': poly([[l, t], [l + w, t + h], [l, t + h]]); break;
      case 'diamond': poly([[cx, t], [l + w, cy], [cx, t + h], [l, cy]]); break;
      case 'pent': ngon(5); break;
      case 'hex': ngon(6, 0); break;
      case 'star': ngon(5, -Math.PI/2, .45); break;
      case 'arrow': poly([[l, cy - h*.18], [l + w*.6, cy - h*.18], [l + w*.6, t], [l + w, cy], [l + w*.6, t + h], [l + w*.6, cy + h*.18], [l, cy + h*.18]]); break;
      case 'heart': X.moveTo(cx, t + h*.3); X.bezierCurveTo(cx, t, l, t, l, t + h*.32); X.bezierCurveTo(l, t + h*.62, cx, t + h*.78, cx, t + h); X.bezierCurveTo(cx, t + h*.78, l + w, t + h*.62, l + w, t + h*.32); X.bezierCurveTo(l + w, t, cx, t, cx, t + h*.3); X.closePath(); break;
    }
  }
  function shapeDraw(x, y){
    const X = AC(), [x0, y0] = ED.shapeFrom; X.putImageData(ED.shapeBase, 0, 0);
    if (Math.hypot(x - x0, y - y0) < 2) return;
    X.save(); X.globalCompositeOperation = ED.tool === 'eraser' ? 'destination-out' : AL().lock ? 'source-atop' : 'source-over';
    X.strokeStyle = X.fillStyle = ED.color; X.lineWidth = ED.size; X.lineCap = 'round'; X.lineJoin = ED.shape === 'star' || ED.shape === 'tri' ? 'miter' : 'round';
    shapePath(X, x0, y0, x, y);
    if (ED.shapeFill && ED.shape !== 'line') X.fill(); else X.stroke();
    X.restore();
  }
  function floodRegion(sx, sy, tol, X = eix){
    const d = X.getImageData(0,0,W,H).data, i0 = (sy*W+sx)*4, t = [d[i0],d[i0+1],d[i0+2],d[i0+3]];
    const seen = new Uint8Array(W*H), st = [sy*W+sx], out = [];
    const ok = p => Math.abs(d[p*4]-t[0]) + Math.abs(d[p*4+1]-t[1]) + Math.abs(d[p*4+2]-t[2]) + Math.abs(d[p*4+3]-t[3])*1.5 <= tol;
    while (st.length){ const p = st.pop(); if (seen[p]) continue; seen[p] = 1; if (!ok(p)) continue; out.push(p);
      const x = p % W, y = (p/W)|0; if (x>0) st.push(p-1); if (x<W-1) st.push(p+1); if (y>0) st.push(p-W); if (y<H-1) st.push(p+W); }
    return out;
  }
  // 🌫️ blend: mixes neighbouring colours inside the brush (soft falloff); keeps the shape (alpha) as it is
  function blendDab(X, cx, cy){
    const r = Math.max(3, ED.size/2), x0 = clamp(Math.floor(cx - r), 0, W-1), y0 = clamp(Math.floor(cy - r), 0, H-1);
    const x1 = clamp(Math.ceil(cx + r), 0, W-1), y1 = clamp(Math.ceil(cy + r), 0, H-1), w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w < 3 || h < 3) return;
    const id = X.getImageData(x0, y0, w, h), d = id.data, n = w*h, k = Math.max(2, Math.round(r*.6));
    // premultiplied channels → separable box blur
    let ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++){ const a = d[i*4+3]/255; ch[0][i] = d[i*4]*a; ch[1][i] = d[i*4+1]*a; ch[2][i] = d[i*4+2]*a; ch[3][i] = a; }
    const pass = (src, horiz) => { const out = new Float32Array(n);
      for (let j = 0; j < (horiz ? h : w); j++) for (let i = 0; i < (horiz ? w : h); i++){
        let s = 0, c = 0; for (let o = -k; o <= k; o++){ const ii = i + o; if (ii < 0 || ii >= (horiz ? w : h)) continue; s += src[horiz ? j*w + ii : ii*w + j]; c++; }
        out[horiz ? j*w + i : i*w + j] = s/c; }
      return out; };
    ch = ch.map(c => pass(pass(c, true), false));
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++){
      const i = yy*w + xx; if (d[i*4+3] < 8 || ch[3][i] < .02) continue;
      const dist = Math.hypot(x0 + xx - cx, y0 + yy - cy); if (dist > r) continue;
      const f = ED.blend*(1 - dist/r)**.7;
      for (let c = 0; c < 3; c++) d[i*4+c] = d[i*4+c]*(1 - f) + (ch[c][i]/ch[3][i])*f;
    }
    X.putImageData(id, x0, y0);
  }
  function strokeTo(x, y){
    const [lx, ly] = ED.last || [x, y];
    if (rooting()){
      // root paint: red marks where the fin is attached; only on paired-fin pixels
      compose();
      erx.save(); erx.globalCompositeOperation = ED.tool === 'eraser' ? 'destination-out' : 'source-over';
      erx.strokeStyle = '#ff2d55'; erx.lineWidth = Math.max(6, ED.size); erx.lineCap = erx.lineJoin = 'round';
      erx.beginPath(); erx.moveTo(lx, ly); erx.lineTo(x + .01, y); erx.stroke();
      erx.globalCompositeOperation = 'destination-in'; erx.drawImage(edFin, 0, 0); erx.restore();
    } else if (ED.step === 1 && ED.tool === 'blend'){
      const X = AC(), len = Math.hypot(x - lx, y - ly), stp = Math.max(2, ED.size/4), n = Math.max(1, Math.ceil(len/stp));
      for (let i = ED.last ? 1 : 0; i <= n; i++) blendDab(X, lx + (x - lx)*i/n, ly + (y - ly)*i/n);
    } else if (ED.step === 1){
      const X = AC();
      X.save(); X.globalCompositeOperation = ED.tool === 'eraser' ? 'destination-out' : AL().lock ? 'source-atop' : 'source-over';
      X.strokeStyle = X.fillStyle = ED.tool === 'pen' && ED.brush && ED.brush !== 'solid' ? (ED.pat || (ED.pat = brushPattern(X))) : ED.color; X.lineWidth = ED.size; X.lineCap = X.lineJoin = 'round';
      X.beginPath(); X.moveTo(lx, ly); X.lineTo(x + .01, y); X.stroke(); X.restore();
    } else {
      elx.save(); elx.globalCompositeOperation = ED.lbl === 0 ? 'destination-out' : 'source-over';
      elx.strokeStyle = ED.lbl ? `rgb(${LCOL[ED.lbl].join(',')})` : '#000'; elx.lineWidth = ED.lsize; elx.lineCap = elx.lineJoin = 'round';
      elx.beginPath(); elx.moveTo(lx, ly); elx.lineTo(x + .01, y); elx.stroke();
      elx.globalCompositeOperation = 'destination-in'; elx.drawImage(edImg, 0, 0); elx.restore();
    }
    ED.last = [x, y];
  }
  wrap.addEventListener('pointerdown', e => {
    if (ED.step === 3) return;
    const [x, y] = edPt(e), ix = clamp(Math.floor(x),0,W-1), iy = clamp(Math.floor(y),0,H-1);
    snap();
    if (ED.step === 1 && (ED.tool === 'pick' || (e.altKey && ED.tool === 'pen'))){ pickColor(ix, iy); ED.undo.pop(); return; }
    if (ED.step === 1 && ED.tool === 'fill' && !rooting()){
      if (ED.fillMode !== 'grad'){ bucket(ix, iy); thumbsLater(); return; }
      ED.gradFrom = [x, y, ix, iy]; ED.drawing = true; try { wrap.setPointerCapture(e.pointerId); } catch (_){} return; }
    if (ED.step === 1 && ED.tool === 'move' && !rooting()){
      const hh = handleHit(x, y);
      if (hh) ED.tf = hh;
      else if (selHit(x, y)) ED.mv = { x, y, ox: ED.sel.ox, oy: ED.sel.oy };
      else { selCommit();
        if (ED.mvMode === 'all'){ selLift([[0, 0], [W, 0], [W, H], [0, H]]); ED.mv = { x, y, ox: 0, oy: 0 }; }
        else if (ED.mvMode === 'wand'){ if (!wandLift(ix, iy)){ ED.undo.pop(); return; } ED.mv = { x, y, ox: 0, oy: 0 }; }
        else ED.lasso = [[x, y]]; }
      ED.drawing = true; try { wrap.setPointerCapture(e.pointerId); } catch (_){} return; }
    if (ED.step === 1 && ED.tool === 'shape' && !rooting()){
      const X = AC(); ED.shapeBase = X.getImageData(0,0,W,H); ED.shapeFrom = [x, y]; ED.drawing = true; try { wrap.setPointerCapture(e.pointerId); } catch (_){} return; }
    if (ED.step === 2 && ED.lmode === 'fill'){
      if (eix.getImageData(ix, iy, 1, 1).data[3] <= 30) return;
      const reg = floodRegion(ix, iy, 110), ld = elx.getImageData(0,0,W,H), c = ED.lbl ? LCOL[ED.lbl] : null;
      for (const p of reg){ if (c){ ld.data[p*4] = c[0]; ld.data[p*4+1] = c[1]; ld.data[p*4+2] = c[2]; ld.data[p*4+3] = 255; } else ld.data[p*4+3] = 0; }
      elx.putImageData(ld, 0, 0); return;
    }
    ED.drawing = true; ED.last = null; try { wrap.setPointerCapture(e.pointerId); } catch (_){} strokeTo(x, y);
  });
  wrap.addEventListener('pointermove', e => { ED.shift = e.shiftKey; if (ED.drawing){ const [x, y] = edPt(e);
    if (ED.lasso){ const [lx, ly] = ED.lasso[ED.lasso.length - 1]; if (Math.hypot(x - lx, y - ly) > 1.5){ ED.lasso.push([x, y]); selOutline(); } }
    else if (ED.tf){ const s = ED.sel, t = ED.tf, c = [s.cx + s.ox, s.cy + s.oy];
      if (t.kind === 'rot'){ let r = t.r0 + Math.atan2(y - c[1], x - c[0]) - t.a0; if (e.shiftKey) r = Math.round(r/(Math.PI/12))*Math.PI/12; s.rot = r; }
      else { const k = Math.max(.05, Math.hypot(x - c[0], y - c[1])/t.d0); s.sx = t.sx0*k; s.sy = t.sy0*k; }
      selRender(); }
    else if (ED.mv){ const s = ED.sel; s.ox = Math.round(ED.mv.ox + x - ED.mv.x); s.oy = Math.round(ED.mv.oy + y - ED.mv.y); selRender(); }
    else if (ED.gradFrom){ const [gx, gy] = ED.gradFrom; esx.clearRect(0,0,W,H); esx.save(); esx.lineWidth = 2; esx.strokeStyle = '#fff'; esx.setLineDash([4, 3]); esx.beginPath(); esx.moveTo(gx, gy); esx.lineTo(x, y); esx.stroke();
      for (const [px, py, cc] of [[gx, gy, ED.color], [x, y, ED.color2]]){ esx.beginPath(); esx.arc(px, py, 5, 0, 7); esx.fillStyle = cc; esx.fill(); esx.stroke(); } esx.restore(); ED.gradTo = [x, y]; }
    else if (ED.shapeBase) shapeDraw(x, y); else strokeTo(x, y); } });
  const endStroke = () => {
    if (ED.lasso){ const L = ED.lasso; ED.lasso = null; if (L.length > 3) selLift(L); else selOutline(); }
    if (ED.gradFrom){ const [gx, gy, ix, iy] = ED.gradFrom, [tx, ty] = ED.gradTo || [gx, gy]; ED.gradFrom = ED.gradTo = null; esx.clearRect(0,0,W,H); bucket(ix, iy, [gx, gy, tx, ty]); }
    ED.mv = ED.tf = null; if (ED.drawing) thumbsLater(); ED.drawing = false; ED.last = null; ED.shapeBase = null; };
  wrap.addEventListener('pointerup', endStroke); wrap.addEventListener('pointercancel', endStroke);
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('editor').style.display === 'block') close();
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && $('editor').style.display === 'block') $('edUndo').click();
    if (ED.sel && $('editor').style.display === 'block' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')){
      if (e.key === 'Delete' || e.key === 'Backspace'){ e.preventDefault(); selDelete(); } else if (e.key === 'Enter') selCommit();
      else if (e.key.startsWith('Arrow')){ e.preventDefault(); const st = e.shiftKey ? 10 : 1; ED.sel.ox += e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0; ED.sel.oy += e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0; selRender(); } }
  });
  return { open, openFrom, close };
}
