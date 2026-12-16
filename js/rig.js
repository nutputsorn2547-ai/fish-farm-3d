import * as THREE from 'three';
import { W, H, GX, GY, clamp, lerp, smooth } from './util.js';
export function gridBFS(seed){
  const N = GX*GY, dist = new Float32Array(N).fill(1e9), src = new Int32Array(N).fill(-1), q = new Int32Array(N);
  let h = 0, t = 0;
  for (let k = 0; k < N; k++) if (seed(k)){ dist[k] = 0; src[k] = k; q[t++] = k; }
  while (h < t){
    const k = q[h++], i = k % GX, j = (k/GX)|0;
    const nb = [i>0?k-1:-1, i<GX-1?k+1:-1, j>0?k-GX:-1, j<GY-1?k+GX:-1];
    for (const n of nb) if (n >= 0 && dist[n] > dist[k]+1){ dist[n] = dist[k]+1; src[n] = src[k]; q[t++] = n; }
  }
  return { dist, src };
}
export function smoothGrid(arr, iters){
  const N = GX*GY, tmp = new Float32Array(N);
  for (let it = 0; it < iters; it++){
    for (let k = 0; k < N; k++){
      const i = k % GX, j = (k/GX)|0; let s = arr[k]*2, n = 2;
      if (i>0){ s += arr[k-1]; n++; } if (i<GX-1){ s += arr[k+1]; n++; } if (j>0){ s += arr[k-GX]; n++; } if (j<GY-1){ s += arr[k+GX]; n++; }
      tmp[k] = s/n;
    }
    arr.set(tmp);
  }
}
function flood(data, from, to, steps){   // copy rgb from 'from' pixels into 'to' pixels, ring by ring
  const done = new Uint8Array(W*H); let cur = [];
  for (let q = 0; q < W*H; q++) if (from(q)){ done[q] = 1; cur.push(q); }
  for (let st = 0; st < steps && cur.length; st++){ const nxt = [];
    for (const q of cur){ const x = q % W;
      for (const n of [x > 0 ? q-1 : -1, x < W-1 ? q+1 : -1, q-W, q+W]) if (n >= 0 && n < W*H && !done[n] && to(n)){ done[n] = 1; const o = n*4, oq = q*4; data[o] = data[oq]; data[o+1] = data[oq+1]; data[o+2] = data[oq+2]; nxt.push(n); } }
    cur = nxt; }
}
export const bleed = (data, steps = 8) => flood(data, q => data[q*4+3] > 0, q => data[q*4+3] === 0, steps);
// 🫧 body-shape profile: PROF_N multipliers along the fish, ring 0 = tail end … last = head end (1 = automatic)
export const PROF_N = 7;
export function profAt(prof, u){
  const n = prof.length - 1, t = clamp(u, 0, 1)*n, i = Math.min(n - 1, Math.floor(t)), f = t - i, g = j => prof[clamp(j, 0, n)];
  const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2);   // Catmull-Rom: smooth, no bumps between rings
  return Math.max(.05, p1 + .5*f*(p2 - p0 + f*(2*p0 - 5*p1 + 4*p2 - p3 + f*(3*(p1 - p2) + p3 - p0))));
}
// ↔ horizontal lines: HPROF_N multipliers from the BACK (0) down to the BELLY (last), measured inside each slice of the body
export const HPROF_N = 5;
export function colSpan(r){   // per grid column: lowest / highest body row, filled across gaps and blurred so the lines run smoothly along the fish
  if (r.cLo) return;
  const lo = new Float32Array(GX), hi = new Float32Array(GX), has = [], got = new Uint8Array(GX);
  for (let i = 0; i < GX; i++){ let a = -1, b = -1; for (let j = 0; j < GY; j++){ const k = j*GX + i; if (r.solid[k] && r.lab[k] !== 4){ if (a < 0) a = j; b = j; } } if (a >= 0){ lo[i] = a; hi[i] = b; has.push(i); got[i] = 1; } }
  if (!has.length) for (let i = 0; i < GX; i++){ lo[i] = 0; hi[i] = GY - 1; }
  else for (let i = 0; i < GX; i++){ if (got[i]) continue; let n = has[0]; for (const h of has) if (Math.abs(h - i) < Math.abs(n - i)) n = h; lo[i] = lo[n]; hi[i] = hi[n]; }
  for (let p = 0; p < Math.round(6*GX/64); p++) for (const a of [lo, hi]){ const t = a.slice(); for (let i = 1; i < GX - 1; i++) a[i] = (t[i-1] + 2*t[i] + t[i+1])/4; }
  r.cLo = lo; r.cHi = hi;
}
export function applyProfile(r, prof, hprof = r.hprof){
  r._pv = (r._pv || 0) + 1;   // shape version (pair fins re-check their clearance)
  r.prof = prof && prof.length === PROF_N ? prof : null;
  r.hprof = hprof && hprof.length === HPROF_N ? hprof : null;
  if (r.hprof) colSpan(r);
  for (let k = 0; k < r.N; k++){ const i = k % GX, u = (i - r.pMin)/Math.max(1, r.pMax - r.pMin); let m = r.prof ? profAt(r.prof, u) : 1;
    if (r.hprof){ const v = ((k/GX)|0) - r.cLo[i], h = Math.max(1, r.cHi[i] - r.cLo[i]); m *= profAt(r.hprof, 1 - v/h); }   // high rows = back
    r.thick[k] = r.thick0[k]*m; }
}
export function buildRig(fd){
  const N = GX*GY, lab = new Uint8Array(N), solid = new Uint8Array(N), d = fd.imgData.data, L = fd.labels, R = Math.max(2, Math.round(W/(GX-1)/2) + 1);
  const CS = 64/GX;   // grid cells were tuned on a 64-wide grid: scale cell-counted distances / smoothing
  const fl = null;   // the FIN layer is not part of the body grid any more: it becomes separate hinged fin models (buildPairFins)
  const finA = q => fl ? fl[q*4+3] : 0;
  for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++){
    const k = j*GX+i, px = Math.round(i/(GX-1)*(W-1)), py = Math.round((1 - j/(GY-1))*(H-1));
    const cnt = [0,0,0,0,0];
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++){
      const x = clamp(px+dx,0,W-1), y = clamp(py+dy,0,H-1), p = y*W+x;
      if (d[p*4+3] > 40) cnt[L[p]||2]++;
      else if (finA(p) > 40) cnt[4]++;          // fin-layer pixel outside the body
    }
    let best = 0, bc = 0; for (let l = 1; l <= 4; l++) if (cnt[l] > bc){ bc = cnt[l]; best = l; }
    if (bc){ solid[k] = 1; lab[k] = best; }
  }
  const s1 = gridBFS(k => solid[k]);
  for (let k = 0; k < N; k++) if (!solid[k]) lab[k] = s1.src[k] >= 0 ? lab[s1.src[k]] : 2;
  const s2 = gridBFS(k => solid[k] && lab[k] !== 4);
  const WT = [0, .05, .45, 1, .5];
  const flex = new Float32Array(N), fin = new Float32Array(N), thick = new Float32Array(N), axis = new Float32Array(N), side = new Float32Array(N);
  for (let k = 0; k < N; k++){
    const base = lab[k]===4 && s2.src[k] >= 0 ? lab[s2.src[k]] : lab[k];
    flex[k] = WT[base] ?? .45;
    if (lab[k]===4) fin[k] = Math.min(s2.dist[k]*CS, 7)/7;
  }
  smoothGrid(flex, Math.round(4/CS)); smoothGrid(fin, Math.round(1/CS));
  // ===== layers: BODY (fins removed / painted over) + FIN (only fin pixels, floats above the body) =====
  const opq = new Uint8Array(W*H); for (let q = 0; q < W*H; q++) opq[q] = d[q*4+3] >= 128 ? 1 : 0;
  // fin pixels lying ON the body (body above AND below in the same column) = pectoral-style fins
  const onPix = new Uint8Array(W*H);
  for (let x = 0; x < W; x++){
    let top = -1, bot = -1;
    for (let y = 0; y < H; y++){ const l = L[y*W+x]; if (opq[y*W+x] && l !== 4){ if (top < 0) top = y; bot = y; } }
    if (top >= 0) for (let y = top+1; y < bot; y++) if (L[y*W+x]===4) onPix[y*W+x] = 1;
  }
  // body silhouette = opaque non-fin pixels + the body area hidden under on-body fins
  // 🐬 a dolphin's fins drawn in the body layer (dorsal fin, flippers) are solid parts of the body with their own volume, not flat sheets
  const DOL = fd.swim?.s === 'dolphin', DFT = Math.max(.1, clamp(fd.swim?.t ?? .5, 0, 1));   // DFT = fin + tail thickness (share of a body part's)
  const bodyM = new Uint8Array(W*H); for (let q = 0; q < W*H; q++) bodyM[q] = opq[q] && (L[q] !== 4 || onPix[q] || DOL) ? 1 : 0;
  const DFT_ = DFT;
  // fin-layer pixels over the body are on-body fins too (the body under them is real, nothing to repaint)
  const finM = new Uint8Array(W*H), layerOn = new Uint8Array(W*H);
  for (let q = 0; q < W*H; q++){ const fa = finA(q) > 40; finM[q] = fa || (L[q] === 4 && d[q*4+3] > 40 && !DOL) ? 1 : 0; if (fa && bodyM[q]){ layerOn[q] = 1; } }
  const bodyC = document.createElement('canvas'), finC = document.createElement('canvas'); bodyC.width = finC.width = W; bodyC.height = finC.height = H;
  const bx2 = bodyC.getContext('2d'), fx2 = finC.getContext('2d'), bd = bx2.createImageData(W, H), fdd = fx2.createImageData(W, H);
  const known = new Uint8Array(W*H), qq = new Int32Array(W*H); let qh = 0, qt = 0;
  for (let q = 0; q < W*H; q++){
    const o = q*4;
    if (L[q] === 4 && d[o+3] > 0){ fdd.data[o] = d[o]; fdd.data[o+1] = d[o+1]; fdd.data[o+2] = d[o+2]; fdd.data[o+3] = d[o+3]; }
    if (fl && fl[o+3] > 0){ const a = fl[o+3]/255, b = 1 - a, ea = fdd.data[o+3]/255;   // fin layer painted over
      fdd.data[o] = fl[o]*a + fdd.data[o]*b; fdd.data[o+1] = fl[o+1]*a + fdd.data[o+1]*b; fdd.data[o+2] = fl[o+2]*a + fdd.data[o+2]*b; fdd.data[o+3] = Math.round((a + ea*b)*255); }
    if (d[o+3] > 0 && (L[q] !== 4 || DOL)){ bd.data[o] = d[o]; bd.data[o+1] = d[o+1]; bd.data[o+2] = d[o+2]; bd.data[o+3] = d[o+3]; known[q] = 1; qq[qt++] = q; }
  }
  // inpaint the body under on-body fins from the nearest body colour
  while (qh < qt){
    const q = qq[qh++], x = q % W;
    for (const n of [x > 0 ? q-1 : -1, x < W-1 ? q+1 : -1, q-W, q+W]) if (n >= 0 && n < W*H && !known[n] && onPix[n]){
      known[n] = 1; const o = n*4, oq = q*4; bd.data[o] = bd.data[oq]; bd.data[o+1] = bd.data[oq+1]; bd.data[o+2] = bd.data[oq+2]; bd.data[o+3] = 255; qq[qt++] = n;
    }
  }
  for (let it = 0; it < 3; it++) for (let q = W; q < W*H - W; q++) if (onPix[q]){
    const o = q*4; for (let ch = 0; ch < 3; ch++) bd.data[o+ch] = (bd.data[o+ch]*2 + bd.data[o-4+ch] + bd.data[o+4+ch] + bd.data[o-W*4+ch] + bd.data[o+W*4+ch]) / 6;
  }
  // body thickness from signed distance to the BODY outline (front & back meet exactly on the edge)
  const dIn = distField(bodyM, 1), dOut = distField(bodyM, 0);
  // local radius: walk uphill (towards the middle line of each part) and take that ridge height,
  // so a thin neck / head / small detail gets a ROUND cross-section of its own size instead of a tent-shaped crease
  const rad = new Float32Array(W*H);
  { const ord = []; for (let q = 0; q < W*H; q++) if (bodyM[q]) ord.push(q);
    ord.sort((a, b) => dIn[b] - dIn[a]);
    for (const q of ord){ let r = dIn[q]; const x = q % W;
      for (const n of [x > 0 ? q-1 : -1, x < W-1 ? q+1 : -1, q-W, q+W, x > 0 ? q-W-1 : -1, x < W-1 ? q-W+1 : -1, x > 0 ? q+W-1 : -1, x < W-1 ? q+W+1 : -1])
        if (n >= 0 && n < W*H && bodyM[n] && dIn[n] > dIn[q] && rad[n] > r) r = rad[n];
      rad[q] = r; }
    // soften the joins (neck → body): blur the radius inside the body so neighbouring parts blend
    const tmp = new Float32Array(W*H);
    for (let it = 0; it < 8; it++){
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++){ const q = y*W+x; if (!bodyM[q]){ tmp[q] = 0; continue; } let s = rad[q]*2, n = 2;
        if (x > 0 && bodyM[q-1]){ s += rad[q-1]; n++; } if (x < W-1 && bodyM[q+1]){ s += rad[q+1]; n++; } if (y > 0 && bodyM[q-W]){ s += rad[q-W]; n++; } if (y < H-1 && bodyM[q+W]){ s += rad[q+W]; n++; }
        tmp[q] = s/n; }
      rad.set(tmp); }
    // carry each edge's radius a little way OUTSIDE the body, so the outside ramp can mirror the inside one
    let cur = []; for (let q = 0; q < W*H; q++) if (bodyM[q]) cur.push(q);
    const seen = Uint8Array.from(bodyM);
    for (let st = 0; st < 12 && cur.length; st++){ const nxt = [];
      for (const q of cur){ const x = q % W; for (const n of [x > 0 ? q-1 : -1, x < W-1 ? q+1 : -1, q-W, q+W]) if (n >= 0 && n < W*H && !seen[n]){ seen[n] = 1; rad[n] = rad[q]; nxt.push(n); } }
      cur = nxt; } }
  { const RIM = 5, b = bd.data; let core = 0; for (let q = 0; q < W*H; q++) if (bodyM[q] && dIn[q] >= RIM) core++;
    if (core > 200) flood(b, q => bodyM[q] && dIn[q] >= RIM && b[q*4+3] > 0, q => bodyM[q] && dIn[q] < RIM && b[q*4+3] > 0, RIM + 2); }
  bleed(bd.data); bleed(fdd.data);
  bx2.putImageData(bd, 0, 0); fx2.putImageData(fdd, 0, 0);
  const on = new Float32Array(N), pm = new Float32Array(N), shape = new Float32Array(N), finSolid = new Uint8Array(N), DD = 16;
  const pair = new Float32Array(N), out = new Float32Array(N);   // pair: fin-layer (paired L/R) share · out: distance outside the body
  for (let k = 0; k < N; k++){
    const i = k%GX, j = (k/GX)|0, px = Math.round(i/(GX-1)*(W-1)), py = Math.round((1 - j/(GY-1))*(H-1)), q = py*W+px;
    const sd = (bodyM[q] ? dIn[q] - .5 : -(dOut[q] - .5)) - .5;
    // round (elliptic) cross-section sized to this part. The last few px at the rim are a straight ramp that continues
    // past the outline with the SAME slope: the mesh interpolates linearly between grid points, so front & back skins
    // then meet exactly on the drawn outline (no gap, no crossing)
    { const Rc = clamp((rad[q] || 4) - 1, 1, 200), C = Math.min(1 - (1 - Math.min(Rc, 2*DD)/(2*DD))**2, 1.3*Rc/(2*DD)),   /* a full ellipse across the part: no flat plateau */   /* thin parts ≈ round, not taller than wide */ rnd = v => { const xx = Math.min(1, v/Rc); return C*Math.sqrt(2*xx - xx*xx); };
      const E = Math.min(6, Rc), sl = rnd(E)/E;
      shape[k] = sd >= E ? rnd(sd) : Math.max(sl*sd, -1); }
    out[k] = bodyM[q] ? 0 : Math.min(dOut[q]/40, 1.6);
    let c = 0, n = 0, np = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++){ const qn = clamp(py+dy,0,H-1)*W + clamp(px+dx,0,W-1); if (finM[qn]){ n++; c += onPix[qn] || layerOn[qn]; if (finA(qn) > 40) np++; } }
    on[k] = n ? c/n : 0; if (n) finSolid[k] = 1; pair[k] = n ? np/n : 0;
    // on-body fins from the fin layer get a gentle flap too
    if (n && fin[k] < .5) fin[k] = Math.max(fin[k], .5*on[k]);
  }
  smoothGrid(on, Math.round(1/CS)); smoothGrid(pair, Math.round(1/CS));
  for (let k = 0; k < N; k++) pm[k] = DOL ? (lab[k] === 3 || lab[k] === 4 ? DFT : 1) : lab[k]===3 ? .3 : 1;   // fish tail fin pressed to 30% · dolphin: tail + fins as set by the player
  smoothGrid(pm, Math.round(2/CS));
  for (let k = 0; k < N; k++) thick[k] = shape[k]*pm[k];
  { // smooth the skin: no steps/bands between neighbouring points (strong in the middle, none at the rim so the edges still meet)
    const tmp = new Float32Array(N);
    for (let it = 0; it < 6; it++){
      for (let k = 0; k < N; k++){ const i = k % GX, j = (k/GX)|0, t = thick[k];
        if (t <= 0 || i === 0 || j === 0 || i === GX-1 || j === GY-1){ tmp[k] = t; continue; }
        const avg = (thick[k-1] + thick[k+1] + thick[k-GX] + thick[k+GX])/4, w = clamp(t/.35, 0, 1)*.8;
        tmp[k] = t + (Math.max(avg, 0) - t)*w; }
      thick.set(tmp); } }
  let minX = GX, maxX = 0, cy = 0, cn = 0;
  for (let k = 0; k < N; k++) if (solid[k]){ const i = k%GX, j = (k/GX)|0; if (i<minX) minX=i; if (i>maxX) maxX=i; if (lab[k]===2 || lab[k]===1){ cy += j; cn++; } }
  cy = cn ? cy/cn : GY/2;
  const bx = new Float32Array(N), by = new Float32Array(N);
  const mkGeom = (useCell) => {
    const pos = new Float32Array(N*2*3), uv = new Float32Array(N*2*2), idx = [];
    for (let k = 0; k < N; k++){ const i = k%GX, j = (k/GX)|0; for (const o of [0, N]){ uv[(k+o)*2] = i/(GX-1); uv[(k+o)*2+1] = j/(GY-1); } }
    const cell = new Uint8Array(N);
    for (let j = 0; j < GY-1; j++) for (let i = 0; i < GX-1; i++){
      const a = j*GX+i, b = a+1, c = a+GX+1, e = a+GX;
      if (!useCell(a, b, c, e)) continue;
      cell[a] = 1; idx.push(a,b,c, a,c,e, N+a,N+c,N+b, N+a,N+e,N+c);
    }
    // 🔭 coarser copies for far-away fish: same vertices, bigger cells (the texture's alpha still cuts the outline)
    const lod = [idx];
    for (const s of [2, 4, 8]){ const q = [];
      for (let j0 = 0; j0 < GY-1; j0 += s) for (let i0 = 0; i0 < GX-1; i0 += s){
        const i1 = Math.min(i0 + s, GX-1), j1 = Math.min(j0 + s, GY-1); let any = 0;
        for (let j = j0; j < j1 && !any; j++) for (let i = i0; i < i1; i++) if (cell[j*GX+i]){ any = 1; break; }
        if (!any) continue;
        const a = j0*GX+i0, b = j0*GX+i1, c = j1*GX+i1, e = j1*GX+i0;
        q.push(a,b,c, a,c,e, N+a,N+c,N+b, N+a,N+e,N+c);
      }
      lod.push(q); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    g.userData.lod = lod.map(a => new THREE.Uint16BufferAttribute(a, 1)); g.setIndex(g.userData.lod[0]);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), .75); return g;
  };
  for (let k = 0; k < N; k++){
    const i = k%GX, j = (k/GX)|0;
    bx[k] = (i/(GX-1) - .5); by[k] = (j/(GY-1) - .5) * .5;
    axis[k] = clamp((maxX - i)/Math.max(1, maxX - minX), 0, 1.15);
    side[k] = j > cy ? 1 : -1;
  }
  const geom = mkGeom((a, b, c, e) => solid[a]||solid[b]||solid[c]||solid[e]);
  const finGeom = mkGeom((a, b, c, e) => finSolid[a]||finSolid[b]||finSolid[c]||finSolid[e]);
  // only the grid points that some triangle uses get animated (most of the grid is empty space around the fish)
  const used = new Uint8Array(N); for (const g of [geom, finGeom]){ for (const L of g.userData.lod){ const ix = L.array; for (let i = 0; i < ix.length; i++) used[ix[i] % N] = 1; } }
  const act = []; for (let k = 0; k < N; k++) if (used[k]) act.push(k);
  const rig = { N, used, act: Int32Array.from(act), yw: new Float32Array(N), swim: fd.swim ? { ...fd.swim } : null, geom, finGeom, bodyCanvas: bodyC, finCanvas: finC, hasFins: finGeom.index.count > 0, bx, by, flex, fin, thick, axis, side, on, pair, out, z: new Float32Array(N), thick0: thick.slice(), minX, maxX, solid, lab };
  // 🔭 per level of detail: which vertices to move and which grid rows to upload
  rig.lv = 0; rig.actL = [rig.act]; rig.usedL = [used]; rig.rowsL = [null];
  for (let lv = 1; lv < 4; lv++){ const u = new Uint8Array(N); for (const g of [geom, finGeom]){ const ix = g.userData.lod[lv].array; for (let i = 0; i < ix.length; i++) u[ix[i] % N] = 1; }
    const a = [], rows = new Set(); for (let k = 0; k < N; k++) if (u[k]){ a.push(k); rows.add((k/GX)|0); }
    rig.actL.push(Int32Array.from(a)); rig.usedL.push(u); rig.rowsL.push([...rows]); }
  { // ring span: from where the body is still deep (not the thin tail stalk / tail fin) to the tip of the head
    const cnt = new Float32Array(GX); for (let k = 0; k < N; k++) if (solid[k] && (lab[k] === 1 || lab[k] === 2)) cnt[k % GX]++;
    const mx = Math.max(...cnt); let a = -1, b = -1; for (let i = 0; i < GX; i++){ if (a < 0 && cnt[i] >= mx*.35) a = i; if (cnt[i] >= 1) b = i; }
    rig.pMin = a >= 0 && b > a ? a : minX; rig.pMax = a >= 0 && b > a ? b : maxX; }
  { // 🐬 dolphin flukes: the part painted as TAIL turns a full 90° about the body axis (as one piece), so a tail drawn from the side lies FLAT
    let tB = -1; for (let k = 0; k < N; k++) if (solid[k] && lab[k] === 3) tB = Math.max(tB, k % GX);
    rig.tw = new Float32Array(N); rig.tyc = 0;
    if (tB > minX){ let s = 0, n = 0; for (let j = 0; j < GY; j++){ const k = j*GX + tB; if (solid[k] && lab[k] !== 4){ s += by[k]; n++; } } rig.tyc = n ? s/n : 0;
      for (let k = 0; k < N; k++) rig.tw[k] = lab[k] === 3 ? 1 : 0;
      smoothGrid(rig.tw, 2);   // only a tiny blend at the join so the skin does not tear
      for (let k = 0; k < N; k++){ const t = clamp((rig.tw[k] - .15)/.5, 0, 1); rig.tw[k] = t*t*(3 - 2*t); } } }
  if (fd.swim?.s === 'dolphin'){ rig.dft = DFT_; dolphinSpine(rig); }
  applyProfile(rig, fd.prof, fd.hprof);
  rig.pf = buildPairFins(fd, bodyM, bodyC);
  deformRig(rig, 0, 0, 0, 0);
  return rig;
}
/* ===== paired fins: every fin blob of the FIN layer is its own little model =====
   Only its ROOT (painted by the player, or guessed) touches the body. The fin hinges on the root line,
   swings out from the flank like a door, and exists twice (right side + left side). */
const PF_CELL = 4;
export function buildPairFins(fd, bodyM, bodyC = null){
  if (!fd.finData) return null;
  const fa = fd.finData.data, ra = fd.rootData ? fd.rootData.data : null;
  const comp = new Int32Array(W*H).fill(-1), blobs = [];
  // body centroid (for guessing roots)
  let bcx = 0, bcy = 0, bn = 0; for (let q = 0; q < W*H; q++) if (bodyM[q]){ bcx += q % W; bcy += (q/W)|0; bn++; }
  bcx = bn ? bcx/bn : W/2; bcy = bn ? bcy/bn : H/2;
  const st = new Int32Array(W*H);
  for (let q0 = 0; q0 < W*H; q0++){
    if (fa[q0*4+3] <= 40 || comp[q0] >= 0) continue;
    const id = blobs.length, px = []; let sp = 0; st[sp++] = q0; comp[q0] = id;
    while (sp){ const q = st[--sp]; px.push(q); const x = q % W;
      for (const n of [x > 0 ? q-1 : -1, x < W-1 ? q+1 : -1, q-W, q+W]) if (n >= 0 && n < W*H && comp[n] < 0 && fa[n*4+3] > 40){ comp[n] = id; st[sp++] = n; } }
    blobs.push(px);
  }
  const P = { hx: [], hy: [], ux: [], uy: [], nx: [], ny: [], a: [], s: [], side: [], th0: [], ph: [], lift: [], e: [], ly: [], fid: [], inF: [] };
  // 🐢 thick flippers: two skins (ly = +1 / -1); e = how deep inside the fin a point is (0 at its edge) so the skins close at the rim
  const thickF = fd.swim?.s === 'turtle' || fd.swim?.s === 'dolphin', LY = thickF ? [1, -1] : [0];
  let dF = null, dFo = null; if (thickF){ const m = new Uint8Array(W*H); for (let q = 0; q < W*H; q++) m[q] = fa[q*4+3] >= 128 ? 1 : 0; dF = distField(m, 1); dFo = distField(m, 0); }
  // flipper thickness profile: round inside, a straight ramp over the last px that continues (negative) past the outline,
  // so the two skins meet exactly on the drawn edge (same trick as the body: no gap, no sawtooth)
  const finE = (q, mD) => { const E = Math.min(4, mD), rnd = d => Math.sqrt(Math.min(1, d/mD)), sl = rnd(E)/E;
    return dF[q] > 0 ? (dF[q] - .5 >= E ? rnd(dF[q] - .5) : sl*(dF[q] - .5)) : Math.max(-1, -sl*(dFo[q] + .5)); };
  const pos = [], uv = [], idx = [];
  let fi = 0, bodyOut = null, bodyIn = null; const pattern = [];
  const BURY = 14;   // 🐢 px: a turtle flipper's root is sunk this far into the body, so it grows out of the flank
  for (const px of blobs){
    if (px.length < 40) continue;
    // root pixels: painted root on this fin (incl. a 3px halo), else the part nearest the body centre
    let root = [];
    if (ra){ const set = new Set(px); for (const q of px) if (ra[q*4+3] > 40) root.push(q);
      if (!root.length){ for (const q of px){ const x = q % W, y = (q/W)|0; for (let dy = -3; dy <= 3 && root[root.length-1] !== q; dy++) for (let dx = -3; dx <= 3; dx++){ const n = (y+dy)*W + x+dx; if (n >= 0 && n < W*H && ra[n*4+3] > 40){ root.push(q); break; } } } } }
    // a blob lying (almost) entirely on the body with no painted root is just a PATTERN, not a fin:
    // paint it onto the body skin instead of making a flap that leaves a hole in the body
    if (!root.length && bodyC){ let on = 0; for (const q of px) on += bodyM[q]; if (on >= px.length*.85){ pattern.push(px); continue; } }
    // 🐢 turtle: a flipper hinges where it LEAVES the body outline (the part drawn over the body just folds away)
    const turtle = fd.swim?.s === 'turtle', outPx = turtle ? px.filter(q => !bodyM[q]) : px;
    if (!root.length && turtle && outPx.length > 20){
      if (!bodyOut) bodyOut = distField(bodyM, 0);
      root = outPx.filter(q => bodyOut[q] <= 3);
    }
    if (!root.length){
      const dd = px.map(q => Math.hypot(q % W - bcx, ((q/W)|0) - bcy)); let mn = Infinity, mx = -Infinity; for (const v of dd){ mn = Math.min(mn, v); mx = Math.max(mx, v); }
      root = px.filter((q, i) => dd[i] <= mn + (mx - mn)*.15);
    }
    let rx = 0, ry = 0; for (const q of root){ rx += q % W; ry += (q/W)|0; } rx /= root.length; ry /= root.length;
    const dirPx = outPx.length > 20 ? outPx : px;   // fin direction: towards the part that sticks out of the body
    let fx = 0, fy = 0; for (const q of dirPx){ fx += q % W; fy += (q/W)|0; } fx /= dirPx.length; fy /= dirPx.length;
    // plane coordinates (same as the body mesh): x = px/W - .5 , y = (.5 - py/H)*.5
    const toX = x => x/(W-1) - .5, toY = y => (.5 - y/(H-1))*.5;
    let nx = toX(fx) - toX(rx), ny = toY(fy) - toY(ry); const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;   // root → fin direction
    const ux = -ny, uy = nx;                                                                            // hinge line direction
    let hx = toX(rx), hy = toY(ry);
    if (turtle){ hx -= nx*BURY/(W-1); hy -= ny*BURY/(W-1); if (!bodyIn) bodyIn = distField(bodyM, 1); }   // hinge moved INSIDE the body
    // body thickness at the root
    let x0 = W, y0 = H, x1 = 0, y1 = 0; for (const q of px){ const x = q % W, y = (q/W)|0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    x0 = Math.max(0, x0 - PF_CELL); y0 = Math.max(0, y0 - PF_CELL); x1 = Math.min(W-1, x1 + PF_CELL); y1 = Math.min(H-1, y1 + PF_CELL);
    const gx = Math.ceil((x1 - x0)/PF_CELL) + 1, gy = Math.ceil((y1 - y0)/PF_CELL) + 1;
    const cellHas = new Uint8Array(gx*gy);
    for (const q of (turtle && outPx.length > 20 ? px.filter(q => !bodyM[q] || bodyIn[q] <= BURY + 4) : px)){ const cx = Math.floor((q % W - x0)/PF_CELL), cy = Math.floor((((q/W)|0) - y0)/PF_CELL); cellHas[cy*gx + cx] = 1; }
    let mD = 1; if (dF) for (const q of px) mD = Math.max(mD, dF[q]);
    // 2 copies: side +1 (right flank) and -1 (left flank) (×2 skins when the flipper is thick)
    for (const side of [1, -1]) for (const ly of LY){
      const base = pos.length/3;
      for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++){
        const ix = Math.min(W-1, x0 + i*PF_CELL), iy = Math.min(H-1, y0 + j*PF_CELL), X = toX(ix), Y = toY(iy);
        const dx = X - hx, dy = Y - hy;
        P.hx.push(hx); P.hy.push(hy); P.ux.push(ux); P.uy.push(uy); P.nx.push(nx); P.ny.push(ny);
        P.a.push(dx*ux + dy*uy); P.s.push(dx*nx + dy*ny); P.side.push(side); P.th0.push(.1); P.ph.push(fi*.9);
        P.ly.push(ly); P.fid.push(fi); P.inF.push(fa[(iy*W + ix)*4 + 3] > 40 ? 1 : 0); P.e.push(dF ? finE(iy*W + ix, mD) : 0);
        pos.push(X, Y, 0); uv.push(ix/(W-1), 1 - iy/(H-1));
      }
      for (let j = 0; j < gy-1; j++) for (let i = 0; i < gx-1; i++){
        if (!(cellHas[j*gx+i] || (i && cellHas[j*gx+i-1]) || (j && cellHas[(j-1)*gx+i]) || (i && j && cellHas[(j-1)*gx+i-1]))) continue;
        const a = base + j*gx + i, b = a + 1, c = a + gx + 1, e = a + gx;
        // thick flipper: the left copy is the right one MIRRORED (z → -z), and a mirror flips triangle order, so the
        // winding follows the skin (ly) only: both flanks then show their outer faces, exactly like the good side
        if ((ly || side) > 0) idx.push(a, b, c, a, c, e); else idx.push(a, c, b, a, e, c);
      }
    }
    fi++;
  }
  let canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  { const cx = canvas.getContext('2d'), cd = cx.createImageData(W, H); cd.data.set(fa); bleed(cd.data); cx.putImageData(cd, 0, 0); }
  if (pattern.length){
    const bx = bodyC.getContext('2d'), bd = bx.getImageData(0, 0, W, H), b = bd.data;
    const cx = canvas.getContext('2d'), cd = cx.getImageData(0, 0, W, H);
    for (const px of pattern) for (const q of px){
      const o = q*4, a = fa[o+3]/255, ia = 1 - a;
      b[o] = fa[o]*a + b[o]*ia; b[o+1] = fa[o+1]*a + b[o+1]*ia; b[o+2] = fa[o+2]*a + b[o+2]*ia; b[o+3] = Math.max(b[o+3], fa[o+3]);
      cd.data[o+3] = 0;
    }
    bleed(b); bx.putImageData(bd, 0, 0); cx.putImageData(cd, 0, 0);
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2)); g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), .8);
  const F = {}; for (const k in P) F[k] = Float32Array.from(P[k]);
  return { geom: g, canvas, n: pos.length/3, nFin: fi, closed: thickF, ...F };   // closed = thick 2-skin paddle: draw FRONT faces only
}
function deformPairFins(r, finPhase, tur){
  const f = r.pf; if (!f) return;
  const p = f.geom.attributes.position.array;
  const gridK = (x, y) => clamp(Math.round((x + .5)*(GX-1)), 0, GX-1) + clamp(Math.round((y/.5 + .5)*(GY-1)), 0, GY-1)*GX;
  // 🐟 fish: each fin is ONE stiff blade on its root hinge, angled out from the flank just enough to clear the body everywhere
  //    (bending each point out of the body on its own made the fin kink where a round belly ended = looked broken)
  if (!tur && f._pv !== r._pv){ f._pv = r._pv; f.thF = new Float32Array(f.nFin + 1);
    for (let fi = 0; fi <= f.nFin; fi++){ let th = .5;
      for (; th < 1.35; th += .05){ const c = Math.cos(th), sn = Math.sin(th); let ok = true;
        for (let v = 0; v < f.n && ok; v++){ if (f.fid[v] !== fi || f.side[v] < 0 || f.s[v] < .012 || !f.inF[v]) continue;   // only points of the drawn fin
          const kr = gridK(f.hx[v], f.hy[v]), tr = Math.max(r.thick[kr], 0)*.065;
          const kv = gridK(f.hx[v] + f.a[v]*f.ux[v] + f.s[v]*c*f.nx[v], f.hy[v] + f.a[v]*f.uy[v] + f.s[v]*c*f.ny[v]);
          if (f.s[v]*sn < Math.max(r.thick[kv], 0)*.065 - tr + .004) ok = false; }   // never deeper in the body than its own root
        if (ok) break; }
      f.thF[fi] = Math.min(th, 1.3); } }
  const T = tur ? (.25 + .75*clamp(+r.swim.t || 0, 0, 1))*.04 : f.closed ? Math.max(.1, clamp(r.swim?.t ?? .5, 0, 1))*.04 : 0;   // 🐬 dolphin flippers: thick too, by the same setting as tail + fins   // 🐢 flipper half-thickness (never a paper-thin sheet)
  const nrm = T && f.ly[0] && f.geom.attributes.normal ? f.geom.attributes.normal.array : null;
  for (let v = 0; v < f.n; v++){
    // hinge angle: fish = lies along the body and ripples gently · turtle = big rowing strokes, out and back
    const th = tur ? 1.15 + .5*Math.sin(finPhase*.65 + f.ph[v]*1.7) : f.thF[f.fid[v]] + .07*(1 + Math.sin(finPhase*.9 + f.ph[v]));
    const sw = tur ? .3*Math.cos(finPhase*.65 + f.ph[v]*1.7) : 0, cw = Math.cos(sw), sww = Math.sin(sw);
    const nx = f.nx[v]*cw + f.ux[v]*sww, ny = f.ny[v]*cw + f.uy[v]*sww;   // turtle: the stroke also sweeps back
    const s = tur ? Math.max(0, f.s[v]) : f.s[v], c = Math.cos(th), sn = Math.sin(th);   // turtle: the part inside the body folds onto the hinge
    let x = f.hx[v] + f.a[v]*f.ux[v] + s*c*nx, y = f.hy[v] + f.a[v]*f.uy[v] + s*c*ny;
    const kr = gridK(f.hx[v], f.hy[v]), kv = gridK(x, y);
    const rootLift = Math.max(r.thick[kr], 0)*.065*(tur ? .45 : .8);   // turtle: root sits INSIDE the body volume
    // fish: never inside the body (at least the body half-thickness under this point) · turtle: a stiff paddle from the hinge, no bending
    let zr = s*sn + rootLift;   // the part behind the hinge goes into the body (hidden)
    let zo = 0;
    if (f.ly[v]){ const o = f.ly[v]*T*(f.s[v] < 0 ? 0 : f.e[v]);   // thick flipper: two skins pushed apart along the paddle's normal, meeting at its edge
      x += o*sn*f.side[v]*nx; y += o*sn*f.side[v]*ny; zo = -o*c;
      if (nrm){ const q = v*3, l = f.ly[v]; nrm[q] = l*sn*f.side[v]*nx; nrm[q+1] = l*sn*f.side[v]*ny; nrm[q+2] = -l*c; } }   // skin lighting = the paddle's own surface (no streaks at the rim)
    p[v*3] = x; p[v*3+1] = y + r.yw[kr]; p[v*3+2] = r.z[kr] + f.side[v]*zr + zo;   // turtle: one stiff paddle, it does not ride the body wave
  }
  f.geom.attributes.position.needsUpdate = true;
  if (T && nrm) f.geom.attributes.normal.needsUpdate = true; else f.geom.computeVertexNormals();
}
// chamfer distance (px) from each pixel with mask==val to the nearest pixel with mask!=val
export function distField(mask, val){
  const D = new Float32Array(W*H), INF = 1e6, R2 = Math.SQRT2;
  for (let p = 0; p < W*H; p++) D[p] = mask[p] === val ? INF : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++){
    const p = y*W+x; if (!D[p]) continue; let v = D[p];
    if (x > 0) v = Math.min(v, D[p-1]+1);
    if (y > 0){ v = Math.min(v, D[p-W]+1); if (x > 0) v = Math.min(v, D[p-W-1]+R2); if (x < W-1) v = Math.min(v, D[p-W+1]+R2); }
    D[p] = v;
  }
  for (let y = H-1; y >= 0; y--) for (let x = W-1; x >= 0; x--){
    const p = y*W+x; if (!D[p]) continue; let v = D[p];
    if (x < W-1) v = Math.min(v, D[p+1]+1);
    if (y < H-1){ v = Math.min(v, D[p+W]+1); if (x < W-1) v = Math.min(v, D[p+W+1]+R2); if (x > 0) v = Math.min(v, D[p+W-1]+R2); }
    D[p] = v;
  }
  return D;
}
export const SWIMS = { fish: 'ปลาทั่วไป', dolphin: 'โลมา', turtle: 'เต่า' };
// fast lighting normals for the grid sheets: cross product of the neighbouring grid points (front sheet k, back sheet N+k)
function gridNormals(r, g, rim = false){
  if (!g.attributes.normal){ g.computeVertexNormals(); return; }
  const p = g.attributes.position.array, nr = g.attributes.normal.array, N = r.N, U = r.usedL[r.lv], act = r.actL[r.lv], st = 1 << r.lv, sr = st*GX;
  for (let ai = 0, an = act.length; ai < an; ai++){ const k = act[ai], i = k % GX;
    const kl = i >= st && U[k-st] ? k-st : k, kr = i < GX-st && U[k+st] ? k+st : k, kd = k >= sr && U[k-sr] ? k-sr : k, ku = k+sr < N && U[k+sr] ? k+sr : k;
    for (let o = 0, sg = 1; o <= N; o += N, sg = -1){
      const L = (kl+o)*3, R = (kr+o)*3, D = (kd+o)*3, Q = (ku+o)*3;
      const ax = p[R]-p[L], ay = p[R+1]-p[L+1], az = p[R+2]-p[L+2], bx = p[Q]-p[D], by = p[Q+1]-p[D+1], bz = p[Q+2]-p[D+2];
      let nx = ay*bz - az*by, ny = az*bx - ax*bz, nz = ax*by - ay*bx; const l = sg/(Math.sqrt(nx*nx + ny*ny + nz*nz) || 1);
      const v = (k+o)*3; nr[v] = nx*l; nr[v+1] = ny*l; nr[v+2] = nz*l; }
    if (rim){ // at the outline front & back skins meet at an angle: blend both normals towards their shared (outward) direction
      const w = clamp(1 - r.thick0[k]/.25, 0, 1); /* by the un-puffed thickness: fat bodies keep a rounded rim too */ if (w > 0){ const f = k*3, b = (N+k)*3;
        const ax = nr[f] + nr[b], ay = nr[f+1] + nr[b+1], az = nr[f+2] + nr[b+2];
        if (ax*ax + ay*ay + az*az > .09)   // skip flat sheets (tail fins): there the two normals just cancel out
        for (const v of [f, b]){ let x = nr[v] + (ax - nr[v])*w, y = nr[v+1] + (ay - nr[v+1])*w, z = nr[v+2] + (az - nr[v+2])*w; const l = 1/(Math.sqrt(x*x + y*y + z*z) || 1); nr[v] = x*l; nr[v+1] = y*l; nr[v+2] = z*l; } } } }
  markRows(r, g.attributes.normal);
}
// upload only the grid rows this level of detail uses (both skins), or everything at full detail
function markRows(r, at){ at.clearUpdateRanges(); const rows = r.rowsL[r.lv];
  if (rows) for (const j of rows){ at.addUpdateRange(j*GX*3, GX*3); at.addUpdateRange((r.N + j*GX)*3, GX*3); }
  at.needsUpdate = true; }
export function deformRig(r, phase, finPhase, amp, bend){
  const N = r.N, p = r.geom.attributes.position.array, fp = r.finGeom.attributes.position.array;
  // 🏊 swim style: fish = tail sweeps left-right · dolphin = tail beats up-down · turtle = body still, paired fins row
  const sw = r.swim?.s || 'fish', dol = sw === 'dolphin', tur = sw === 'turtle' && !!r.pf;
  if (dol && r.dA) return deformDolphin(r, phase, finPhase, amp, bend);
  const ampB = tur ? amp*.12 : amp, act = r.actL[r.lv], AX = r.axis, FX = r.flex, BX = r.bx, BY = r.by, TK = r.thick, RZ = r.z, RY = r.yw, TW = r.tw, YC = r.tyc;
  for (let ai = 0, an = act.length; ai < an; ai++){ const k = act[ai];
    const a = AX[k], fl = FX[k], x = BX[k];
    const wv = ampB*fl*(.3 + a)*Math.sin(a*3.2 - phase);
    const z = (dol ? 0 : wv) + bend*a*a*(.3 + fl), yw = dol ? wv*.85 : 0, y = BY[k] + yw;
    const th = TK[k]*.065; RZ[k] = z; RY[k] = yw;
    // body layer: no fin motion at all
    const tw = dol ? TW[k] : 0;
    let b = (N+k)*3;
    if (tw){ // dolphin tail: rotate this cross-section about the axis line (yc, z) → flukes lie flat and beat up-down
      const ang = tw*1.5708, c = Math.cos(ang), s = Math.sin(ang), yr = BY[k] - YC, yc = YC + yw;
      p[k*3] = x; p[k*3+1] = yc + yr*c - th*s; p[k*3+2] = z + yr*s + th*c;
      p[b] = x; p[b+1] = yc + yr*c + th*s; p[b+2] = z + yr*s - th*c;
    } else { p[k*3] = x; p[k*3+1] = y; p[k*3+2] = z + th; p[b] = x; p[b+1] = y; p[b+2] = z - th; }
    // fin sheets. FRONT copy (k) = right-side fin, BACK copy (N+k) = left-side fin
    const fa = r.fin[k], on = r.on[k], pr = r.pair ? r.pair[k] : 0, ou = r.out ? r.out[k] : 0;
    const flap = Math.sin(finPhase);
    // on-body part: rides just above the skin on BOTH sides
    const lift = Math.max(th, 0) + .012 + fa*.05*(.55 + .45*flap)*on;
    // median fins (dorsal/anal drawn in the body layer): one sheet on the mid-plane that waves sideways
    const offMed = lift*on + (1 - on)*(Math.max(th, 0) + .006);
    const wave = fa*.09*Math.sin(finPhase + r.side[k]*1.4)*(1 - on);
    // paired fins (fin layer): a mirrored pair that splays OUT from both flanks and rows symmetrically
    const offPair = Math.max(th, 0) + .012 + ou*(.11 + .05*flap) + fa*.03*(.6 + .4*flap)*on;
    const off = offMed + (offPair - offMed)*pr, zf = z + wave*(1 - pr);
    const yf = y + fa*.012*Math.cos(finPhase + r.side[k])*(1 - pr) - ou*.02*pr;
    b = (N+k)*3;
    if (tw){ const ang = tw*1.5708, c = Math.cos(ang), s = Math.sin(ang), yr = yf - yw - YC, yc = YC + yw, dz = zf - z;
      fp[k*3] = x; fp[k*3+1] = yc + yr*c - (dz + off)*s; fp[k*3+2] = z + yr*s + (dz + off)*c;
      fp[b] = x; fp[b+1] = yc + yr*c - (dz - off)*s; fp[b+2] = z + yr*s + (dz - off)*c;
    } else { fp[k*3] = x; fp[k*3+1] = yf; fp[k*3+2] = zf + off; fp[b] = x; fp[b+1] = yf; fp[b+2] = zf - off; }
  }
  markRows(r, r.geom.attributes.position); markRows(r, r.finGeom.attributes.position);
  gridNormals(r, r.geom, true); if (r.hasFins) gridNormals(r, r.finGeom);
  if (r.lv < 2 || !r.pf || (r.pfT = (r.pfT || 0) + 1) % 2) deformPairFins(r, finPhase, tur);   // far away: paired fins every other bend
}

// 🐬 the spine follows the DRAWN body (a leaping, arched dolphin too): walking distance through the body from the tip of the
//    snout gives every point its place along the fish (0 = snout … 1 = tail tip); the middle of each slice = the spine point
const DNB = 40;
function dolphinSpine(r){
  const N = r.N, M = new Uint8Array(N), g = new Float32Array(N).fill(1e9);
  for (let k = 0; k < N; k++) M[k] = r.solid[k] && r.lab[k] !== 4 ? 1 : 0;
  let hx = -1; for (let k = 0; k < N; k++) if (M[k] && r.lab[k] === 1) hx = Math.max(hx, k % GX);
  if (hx < 0) for (let k = 0; k < N; k++) if (M[k]) hx = Math.max(hx, k % GX);
  for (let k = 0; k < N; k++) if (M[k] && k % GX >= hx - 1) g[k] = 0;
  const WK = r.solid, R2 = Math.SQRT2, rl = (k, n, c) => { if (WK[n] && g[n] + c < g[k]){ g[k] = g[n] + c; return 1; } return 0; };
  for (let it = 0, ch = 1; ch && it < 80; it++){ ch = 0;
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++){ const k = j*GX + i; if (!WK[k]) continue;
      if (i > 0) ch |= rl(k, k-1, 1); if (j > 0){ ch |= rl(k, k-GX, 1); if (i > 0) ch |= rl(k, k-GX-1, R2); if (i < GX-1) ch |= rl(k, k-GX+1, R2); } }
    for (let j = GY-1; j >= 0; j--) for (let i = GX-1; i >= 0; i--){ const k = j*GX + i; if (!WK[k]) continue;
      if (i < GX-1) ch |= rl(k, k+1, 1); if (j < GY-1){ ch |= rl(k, k+GX, 1); if (i < GX-1) ch |= rl(k, k+GX+1, R2); if (i > 0) ch |= rl(k, k+GX-1, R2); } } }
  let gm = 1; for (let k = 0; k < N; k++) if (M[k] && g[k] < 1e8) gm = Math.max(gm, g[k]);
  const a = new Float32Array(N);
  const near = gridBFS(k => M[k] && g[k] < 1e8);   // fins, the space around the outline and stray islands follow the nearest reached body point
  for (let k = 0; k < N; k++){ const b = M[k] && g[k] < 1e8 ? k : near.src[k]; a[k] = b >= 0 ? g[b]/gm : 1; }
  // spine point of each slice + its direction (towards the tail) and side normal
  const S = new Float32Array(DNB*2), cn = new Float32Array(DNB);
  for (let k = 0; k < N; k++) if (M[k] && g[k] < 1e8){ const b = Math.min(DNB-1, Math.floor(a[k]*DNB)); S[b*2] += r.bx[k]; S[b*2+1] += r.by[k]; cn[b]++; }
  for (let b = 0; b < DNB; b++) if (cn[b]){ S[b*2] /= cn[b]; S[b*2+1] /= cn[b]; }
  for (let b = 0; b < DNB; b++) if (!cn[b]){ let p = b, q = b; while (p >= 0 && !cn[p]) p--; while (q < DNB && !cn[q]) q++;
    const P = p >= 0 ? p : q, Q2 = q < DNB ? q : p, t = P === Q2 ? 0 : (b - P)/(Q2 - P); S[b*2] = lerp(S[P*2], S[Q2*2], t); S[b*2+1] = lerp(S[P*2+1], S[Q2*2+1], t); }
  for (let it = 0; it < 3; it++){ const t = S.slice(); for (let b = 1; b < DNB-1; b++) for (const o of [0, 1]) S[b*2+o] = (t[(b-1)*2+o] + 2*t[b*2+o] + t[(b+1)*2+o])/4; }
  const T = new Float32Array(DNB*2);
  for (let b = 0; b < DNB; b++){ const p = Math.max(0, b-1), q = Math.min(DNB-1, b+1); let tx = S[q*2] - S[p*2], ty = S[q*2+1] - S[p*2+1]; const l = Math.hypot(tx, ty) || 1; T[b*2] = tx/l; T[b*2+1] = ty/l; }
  // the TAIL = what the player painted blue. It is cut straight across the body where the blue starts (the first slice that is
  // mostly tail) and that whole piece is turned 90° as one stiff part; the turn is blended over a few slices so the cut does not show
  const tl = new Float32Array(DNB); for (let k = 0; k < N; k++) if (M[k] && g[k] < 1e8 && r.lab[k] === 3) tl[Math.min(DNB-1, Math.floor(a[k]*DNB))]++;
  let nb = -1; for (let b = Math.floor(DNB*.4); b < DNB; b++) if (cn[b] && tl[b] >= cn[b]*.5){ nb = b; break; }
  let ar = 1;
  if (nb <= 0){ r.tw = new Float32Array(N); for (let k = 0; k < N; k++) r.tw[k] = r.lab[k] === 3 ? 1 : 0; }   // no clear tail slice: cut along the paint
  if (nb > 0){ ar = nb/DNB; r.tw = new Float32Array(N);
    for (let k = 0; k < N; k++) if (r.lab[k] !== 4) r.tw[k] = a[k] >= ar ? 1 : 0;   // a clean CUT: the tail piece turns as one, no gradual twist (that made it lopsided)
    // the tail turns about the stalk's own axis (a tail drawn hanging down turns about ITS line), and past the cut the spine runs straight on
    { const q = Math.max(0, nb - 3), tx = S[nb*2] - S[q*2], ty = S[nb*2+1] - S[q*2+1], l = Math.hypot(tx, ty); if (l > 0){ T[nb*2] = tx/l; T[nb*2+1] = ty/l; } }
    const st = gm/(GX-1)/DNB; for (let b = nb + 1; b < DNB; b++){ T[b*2] = T[nb*2]; T[b*2+1] = T[nb*2+1]; S[b*2] = S[nb*2] + T[nb*2]*st*(b - nb); S[b*2+1] = S[nb*2+1] + T[nb*2+1]*st*(b - nb); } }
  Object.assign(r, { dA: a, dS: S, dT: T, dL: gm/(GX-1), dRoot: ar });
  // a dolphin seen from above: widest behind the head, then a long taper into a slim tail stalk (the flukes keep their own thinness)
  for (let k = 0; k < N; k++){ const u = 1 - a[k], w = u < .62 ? .5 + .5*smooth(0, .62, u) : 1 - .22*smooth(.62, 1, u); r.thick0[k] *= lerp(w, 1, r.tw[k]); }
  // pinch the join: around the cut the body narrows (both its thickness and its height), so the tail does not start with a lump
  r.dPin = new Float32Array(N).fill(1);
  if (ar < 1) for (let k = 0; k < N; k++) if (r.lab[k] !== 4){ const d = (a[k] - ar)*DNB/(a[k] < ar ? 5 : 4), m = 1 - .55*Math.exp(-d*d);   /* narrows gradually into the cut from both sides: a slim waist, no knob */ r.dPin[k] = m; r.thick0[k] *= m; }
  // the tail piece is a PLATE: no thicker than the tail stalk (× the fin/tail setting) — where the two lobes meet it would
  // otherwise swell into a lump, since that spot is wide in the drawing
  if (ar < 1){ const nb = Math.round(ar*DNB); let st = 0; for (let k = 0; k < N; k++){ const b = Math.floor(a[k]*DNB); if (M[k] && b >= nb - 5 && b <= nb - 3) st = Math.max(st, r.thick0[k]); }
    // scale the whole tail down evenly (a hard cap would flatten its middle and leave a saw-tooth rim)
    let mt = 0; for (let k = 0; k < N; k++) if (r.tw[k] > 0) mt = Math.max(mt, r.thick0[k]);
    const cap = st*(.35 + 1.3*(r.dft ?? .5)); if (cap > 0 && mt > cap) for (let k = 0; k < N; k++) if (r.tw[k] > 0) r.thick0[k] *= cap/mt; }
  // ⚖️ equal flukes: a tail drawn from the side shows one lobe foreshortened. Measured across the tail's own line (the line it
  //    turns about), the shorter lobe is stretched to the longer one's span and reach — smoothly, no pixels copied
  r.dX = r.bx; r.dY = r.by;
  if (ar < 1){ const nb = Math.min(DNB - 1, Math.round(ar*DNB)), sx = S[nb*2], sy = S[nb*2+1], tx = T[nb*2], ty = T[nb*2+1], nx = -ty, ny = tx;
    const ext = [0, 0], reach = [0, 0];
    for (let k = 0; k < N; k++){ if (!M[k] || !(r.tw[k] > 0)) continue; const vx = r.bx[k] - sx, vy = r.by[k] - sy, lt = vx*tx + vy*ty, ly = vx*nx + vy*ny; if (lt <= 0) continue;
      const i = ly > 0 ? 0 : 1; ext[i] = Math.max(ext[i], Math.abs(ly)); reach[i] = Math.max(reach[i], lt); }
    if (ext[0] > .005 && ext[1] > .005){ const E = Math.max(ext[0], ext[1]), Rc = Math.max(reach[0], reach[1]), se = [E/ext[0], E/ext[1]], sr = [Rc/(reach[0] || Rc), Rc/(reach[1] || Rc)];
      r.dX = r.bx.slice(); r.dY = r.by.slice();
      for (let k = 0; k < N; k++){ if (!(r.tw[k] > 0)) continue; const vx = r.bx[k] - sx, vy = r.by[k] - sy, lt = vx*tx + vy*ty, ly = vx*nx + vy*ny; if (lt <= 0) continue;
        const i = ly > 0 ? 0 : 1, w = smooth(0, .35, Math.abs(ly)/ext[i]), l2 = ly*se[i], t2 = lt*(1 + (sr[i] - 1)*w);
        r.dX[k] = sx + t2*tx + l2*nx; r.dY[k] = sy + t2*ty + l2*ny; } } }
}
// 🐬 dolphin stroke: the front of the body stays almost still, the back half beats up-down in one smooth arc and the
//    flukes pitch on top of it. Every cross-section is ROTATED to follow the bend (not just shifted), so the tail stalk
//    keeps its thickness instead of shearing into a kink.
let PK = 1;   // pinch of the point being placed (narrower around the tail cut)
const DC = new Float32Array(DNB), DSN = new Float32Array(DNB), SPX = new Float32Array(DNB), SPY = new Float32Array(DNB), OUT = [0, 0, 0];
function deformDolphin(r, phase, finPhase, amp, bend){
  const N = r.N, p = r.geom.attributes.position.array, fp = r.finGeom.attributes.position.array;
  const act = r.actL[r.lv], BX = r.bx, BY = r.by, TK = r.thick, RZ = r.z, RY = r.yw, TW = r.tw, GA = r.dA, S = r.dS, T = r.dT, DX = r.dX || BX, DY = r.dY || BY;
  // the body BENDS like a chain of slices: each slice turns a little against the one before it (a travelling wave of joint
  // angles, none at the head, most in the back half), and every slice behind a joint swings with it. So the part of the body
  // near the tail rises and falls around the middle of the body — even when the tail is drawn hanging down — instead of sliding.
  const DUB = -.8, K = 2.4, TH = amp*9, rb = Math.min(DNB - 1, Math.max(1, Math.round(r.dRoot*DNB)));
  let wsum = 0; for (let b = 1; b < rb; b++) wsum += smooth(.35, .9, (b + .5)/DNB);
  let ang = 0;
  for (let b = 0; b < DNB; b++){ const a = (b + .5)/DNB;
    if (b > 0 && b < rb) ang += TH*smooth(.35, .9, a)/(wsum || 1)*(Math.sin(phase - K*a) + DUB);   /* DUB: the drawing already curls down, so the stroke is centred higher */
    if (b === rb) ang += .8*Math.min(1.3, amp/.08)*Math.sin(phase - K*a - 1.25);   // the flukes pitch at their root, lagging the stroke
    DC[b] = Math.cos(ang); DSN[b] = Math.sin(ang);
    if (!b){ SPX[0] = S[0]; SPY[0] = S[1]; }
    else { const dx = S[b*2] - S[b*2-2], dy = S[b*2+1] - S[b*2-1]; SPX[b] = SPX[b-1] + DC[b]*dx - DSN[b]*dy; SPY[b] = SPY[b-1] + DSN[b]*dx + DC[b]*dy; } }
  // one point of slice b: offset from the spine (along / across), across turned into depth for the tail, then the whole offset
  // turns with the slice and hangs off the slice's new spine point
  const at = (b, X, Y, lz, tw) => { const sx = S[b*2], sy = S[b*2+1], tx = T[b*2], ty = T[b*2+1], nx = -ty, ny = tx;
    const vx = X - sx, vy = Y - sy, lt = vx*tx + vy*ty; let ly = (vx*nx + vy*ny)*PK, z = lz;
    if (tw){ const g = tw*1.5708, gc = Math.cos(g), gs = Math.sin(g); z = ly*gs + lz*gc; ly = ly*gc - lz*gs; }
    const ox = lt*tx + ly*nx, oy = lt*ty + ly*ny, c = DC[b], s = DSN[b];
    OUT[0] = SPX[b] + c*ox - s*oy; OUT[1] = SPY[b] + s*ox + c*oy; OUT[2] = z; };
  const put = (arr, o, f, b0, X, Y, lz, tw, zb) => { const b1 = Math.min(DNB-1, b0 + 1);
    at(b0, X, Y, lz, tw); const x0 = OUT[0], y0 = OUT[1], z0 = OUT[2]; at(b1, X, Y, lz, tw);
    arr[o] = x0 + (OUT[0] - x0)*f; arr[o+1] = y0 + (OUT[1] - y0)*f; arr[o+2] = zb + z0 + (OUT[2] - z0)*f; };
  for (let ai = 0, an = act.length; ai < an; ai++){ const k = act[ai];
    const a = GA[k], fb = clamp(a*DNB - .5, 0, DNB - 1), b0 = Math.min(DNB-2, Math.floor(fb)), f = fb - b0, tw = TW[k];
    const zb = 0, th = TK[k]*.065;   // no side-to-side at all (turning comes from the whole body)
    PK = r.dPin ? r.dPin[k] : 1;
    put(p, k*3, f, b0, DX[k], DY[k], th, tw, zb); put(p, (N+k)*3, f, b0, DX[k], DY[k], -th, tw, zb);
    RZ[k] = zb; RY[k] = p[k*3+1] - BY[k];
    // fins drawn in the body layer (dorsal fin…): stiff, a single thin sheet on the mid-plane — a dolphin's dorsal fin does not flap
    const on = r.on[k], pr = r.pair ? r.pair[k] : 0, ou = r.out ? r.out[k] : 0, fa = r.fin[k], flap = Math.sin(finPhase);
    const offMed = on*(Math.max(th, 0) + .012) + (1 - on)*(Math.max(th, 0) + .0015);
    const offPair = Math.max(th, 0) + .012 + ou*(.11 + .05*flap) + fa*.03*(.6 + .4*flap)*on;
    const off = offMed + (offPair - offMed)*pr, Y = BY[k] - ou*.02*pr;
    put(fp, k*3, f, b0, DX[k], Y + DY[k] - BY[k], off, tw, zb); put(fp, (N+k)*3, f, b0, DX[k], Y + DY[k] - BY[k], -off, tw, zb);
  }
  markRows(r, r.geom.attributes.position); markRows(r, r.finGeom.attributes.position);
  gridNormals(r, r.geom, true); if (r.hasFins) gridNormals(r, r.finGeom);
  if (r.lv < 2 || !r.pf || (r.pfT = (r.pfT || 0) + 1) % 2) deformPairFins(r, finPhase, false);
}

// ♻️ a fresh copy of an already-built rig (same look, own moving parts): far cheaper than buildRig for fish that share a look
export function cloneRig(t){
  const cg = g => { const c = g.clone(); c.userData = g.userData; if (g.userData.lod) c.setIndex(g.userData.lod[0]); return c; };
  const r = { ...t, z: new Float32Array(t.N), yw: new Float32Array(t.N), thick: t.thick.slice(), lv: 0, pfT: 0, geom: cg(t.geom), finGeom: cg(t.finGeom) };
  if (t.pf) r.pf = { ...t.pf, geom: cg(t.pf.geom), thF: null, _pv: undefined };
  return r;
}
