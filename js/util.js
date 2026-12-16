export const W = 512, H = 256;           // fish image size
export const GX = 128, GY = 64;           // fish mesh grid
export const SAVE_KEY = 'fishtank3d_v1';
export const TANK = { x0:-5.6, x1:5.6, y0:0.9, y1:6.0, z0:-2.5, z1:2.5 };
export const SURF = 6.5;
export const MAX_POP = 24;
export const LCOL = [null, [255,64,64], [64,200,90], [64,120,255], [255,205,40]];
export const PART_TH = { 1:'หัว', 2:'ตัว', 3:'หาง', 4:'ครีบ' };
export const TS = [{n:'1 วัน = 3 นาที',s:180},{n:'1 วัน = 10 นาที',s:600},{n:'1 วัน = 30 นาที',s:1800},{n:'1 วัน = 1 ชั่วโมง',s:3600},{n:'1 วัน = 1 วันจริง',s:86400}];
export const NAMES = ['ปุยฝ้าย','ส้มจี๊ด','ทองคำ','มะลิ','เมฆ','ฟ้าใส','ขนมปัง','ลูกชิ้น','บัวลอย','กะทิ','ข้าวตัง','ส้มโอ','ทับทิม','น้ำตาล','มะม่วง','ไข่มุก','ดาว','จุ๊บแจง','โมจิ','ป๊อปคอร์น','ตังเม','ลำไย','เปียกปูน','ครีม','ชาเย็น','ถั่วแดง','สายไหม','ทองหยอด','ลูกพีช','ฝอยทอง'];
export const $ = id => document.getElementById(id);
export const rand = (a,b) => a + Math.random()*(b-a);
export const clamp = (v,a,b) => Math.max(a, Math.min(b, v));
export const lerp = (a,b,t) => a + (b-a)*t;
export const smooth = (a,b,x) => { const t = clamp((x-a)/(b-a),0,1); return t*t*(3-2*t); };
export const gauss = () => (Math.random()+Math.random()+Math.random()-1.5)/1.5;
export const pickName = () => NAMES[Math.floor(Math.random()*NAMES.length)];

export function makeCanvas(w=W, h=H){ const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
export function ctx2(c){ return c.getContext('2d', { willReadFrequently:true }); }
export function loadImg(src){ return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }

/* ===================== labels / fish data ===================== */
export function readLabels(lblC, imgC){
  const w = imgC.width, h = imgC.height;
  const ld = ctx2(lblC).getImageData(0,0,w,h).data, id = ctx2(imgC).getImageData(0,0,w,h).data;
  const out = new Uint8Array(w*h);
  for (let i = 0; i < w*h; i++){
    if (id[i*4+3] <= 30) continue;
    if (ld[i*4+3] > 100){
      let best = 2, bd = 1e9;
      for (let l = 1; l <= 4; l++){ const c = LCOL[l]; const d = (ld[i*4]-c[0])**2 + (ld[i*4+1]-c[1])**2 + (ld[i*4+2]-c[2])**2; if (d < bd){ bd = d; best = l; } }
      out[i] = best;
    } else out[i] = 255; // opaque but unlabeled: take label of nearest labeled pixel
  }
  const q = new Int32Array(w*h); let qh = 0, qt = 0;
  for (let i = 0; i < w*h; i++) if (out[i] && out[i] !== 255) q[qt++] = i;
  while (qh < qt){
    const p = q[qh++], x = p % w;
    for (const n of [x > 0 ? p-1 : -1, x < w-1 ? p+1 : -1, p-w, p+w]) if (n >= 0 && n < w*h && out[n] === 255){ out[n] = out[p]; q[qt++] = n; }
  }
  for (let i = 0; i < w*h; i++) if (out[i] === 255) out[i] = 2;
  return out;
}
export function labelsToCanvas(lab){
  const c = makeCanvas(), x = ctx2(c), d = x.createImageData(W,H);
  for (let i = 0; i < W*H; i++) if (lab[i]){ const col = LCOL[lab[i]]; d.data[i*4]=col[0]; d.data[i*4+1]=col[1]; d.data[i*4+2]=col[2]; d.data[i*4+3]=255; }
  x.putImageData(d,0,0); return c;
}
// fish data: BODY layer (img + part labels) and an optional separate FIN layer drawn on top
// root = where each paired fin attaches to the body (painted by the player; optional)
export function makeFD(img, labels, fin = null, root = null){
  if (fin && !alphaBBox(fin)) fin = null;
  if (!fin || (root && !alphaBBox(root))) root = null;
  return { img, labels, imgData: ctx2(img).getImageData(0,0,W,H), fin, finData: fin ? ctx2(fin).getImageData(0,0,W,H) : null,
    root, rootData: root ? ctx2(root).getImageData(0,0,W,H) : null };
}
// body + fin layer flattened (thumbnails, PNG export, previews)
export function fdComposite(fd){ const c = makeCanvas(), x = ctx2(c); x.drawImage(fd.img, 0, 0); if (fd.fin) x.drawImage(fd.fin, 0, 0); return c; }
export function fdAlpha(fd, p){ return Math.max(fd.imgData.data[p*4+3], fd.finData ? fd.finData.data[p*4+3] : 0); }
const hasFinLayer = fd => !!fd.fin;

export function alphaBBox(c){
  const w = c.width, h = c.height, d = ctx2(c).getImageData(0,0,w,h).data;
  let x0=w, y0=h, x1=-1, y1=-1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y*w+x)*4+3] > 30){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
  return x1 < 0 ? null : { x0, y0, x1, y1, w:x1-x0+1, h:y1-y0+1 };
}
// crop to content, flip so head faces +x, fit into W×H
export function normalizeFish(imgC, lblC, finC = null, rootC = null){
  let bb = alphaBBox(imgC); if (!bb) return null;
  const fb = finC ? alphaBBox(finC) : null;
  if (fb){ const x0 = Math.min(bb.x0, fb.x0), y0 = Math.min(bb.y0, fb.y0), x1 = Math.max(bb.x1, fb.x1), y1 = Math.max(bb.y1, fb.y1); bb = { x0, y0, x1, y1, w: x1-x0+1, h: y1-y0+1 }; }
  const lab = readLabels(lblC, imgC), w = imgC.width;
  let hx=0, hn=0, tx=0, tn=0;
  for (let i = 0; i < lab.length; i++){ if (lab[i]===1){ hx += i%w; hn++; } else if (lab[i]===3){ tx += i%w; tn++; } }
  const flip = hn && tn && (hx/hn) < (tx/tn);
  const m = 14, s = Math.min((W-2*m)/bb.w, (H-2*m)/bb.h);
  const oi = makeCanvas(), ol = makeCanvas(), of = fb ? makeCanvas() : null, orr = fb && rootC ? makeCanvas() : null;
  for (const [dst, src, sm] of [[oi, imgC, true], [ol, lblC, false], ...(of ? [[of, finC, true]] : []), ...(orr ? [[orr, rootC, false]] : [])]){
    const x = ctx2(dst); x.imageSmoothingEnabled = sm;
    x.translate(W/2, H/2); x.scale(flip ? -s : s, s); x.translate(-(bb.x0 + bb.w/2), -(bb.y0 + bb.h/2));
    x.drawImage(src, 0, 0);
  }
  return makeFD(oi, readLabels(ol, oi), of, orr);
}
export function bboxOf(lab, part){
  let x0=W,y0=H,x1=-1,y1=-1,n=0;
  for (let i = 0; i < W*H; i++) if (lab[i]===part){ const x=i%W, y=(i/W)|0; n++; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
  return n < 20 ? null : { x0,y0,x1,y1,n,w:x1-x0+1,h:y1-y0+1 };
}
// robust box ignoring stray pixels (columns/rows with few pixels)
export function coreBox(lab, part){
  const cols = new Int32Array(W), rows = new Int32Array(H); let n = 0;
  for (let i = 0; i < W*H; i++) if (lab[i]===part){ cols[i%W]++; rows[(i/W)|0]++; n++; }
  if (n < 20) return null;
  let mc = 0, mr = 0; for (const v of cols) mc = Math.max(mc, v); for (const v of rows) mr = Math.max(mr, v);
  let x0 = 0, x1 = W-1, y0 = 0, y1 = H-1;
  while (cols[x0] < mc*.12) x0++; while (cols[x1] < mc*.12) x1--;
  while (rows[y0] < mr*.12) y0++; while (rows[y1] < mr*.12) y1--;
  return { x0, y0, x1, y1, n, w: x1-x0+1, h: y1-y0+1 };
}
export function colCenter(lab, part, xc, band=3){
  let s = 0, n = 0;
  for (let x = Math.max(0,xc-band); x <= Math.min(W-1,xc+band); x++) for (let y = 0; y < H; y++) if (lab[y*W+x]===part){ s += y; n++; }
  return n ? s/n : null;
}
export function partCanvases(fd, part){
  const ic = makeCanvas(), lc = makeCanvas(), ix = ctx2(ic), lx = ctx2(lc);
  const id = ix.createImageData(W,H), ld = lx.createImageData(W,H), src = fd.imgData.data, col = LCOL[part];
  for (let i = 0; i < W*H; i++) if (fd.labels[i]===part){
    const p = i*4; id.data[p]=src[p]; id.data[p+1]=src[p+1]; id.data[p+2]=src[p+2]; id.data[p+3]=src[p+3];
    ld.data[p]=col[0]; ld.data[p+1]=col[1]; ld.data[p+2]=col[2]; ld.data[p+3]=255;
  }
  ix.putImageData(id,0,0); lx.putImageData(ld,0,0); return [ic, lc];
}

/* ===================== genetics: compose child ===================== */
// opts.gender: child's sex; opts.dimorph: parts mostly follow the same-sex parent; opts.noMutate: for previews
export function breedData(mom, dad, opts = {}){ // mom/dad: Fish
  // opts.pick = { 1:'mom'|'dad', 2:…, 3:…, 4:… } fixes which parent gives each part (no randomness)
  const { gender = Math.random() < .5 ? 'm' : 'f', dimorph = false, pick = null } = opts;
  const noMutate = !!opts.noMutate;   // only the pairing preview turns it off (real broods use a part plan too, and still mutate)
  const inherit = {};
  const same = gender === 'f' ? ['แม่', mom] : ['พ่อ', dad], other = gender === 'f' ? ['พ่อ', dad] : ['แม่', mom];
  const MOM = ['แม่', mom], DAD = ['พ่อ', dad];
  const choose = part => {
    const first = pick ? (pick[part] === 'dad' ? DAD : MOM) : Math.random() < (dimorph ? .85 : .5) ? same : other;
    const second = first[1] === mom ? ['พ่อ', dad] : ['แม่', mom];
    for (const [who, f] of [first, second]) if (bboxOf(f.fd.labels, part) || (part === 4 && hasFinLayer(f.fd))){ inherit[part] = who; return f.fd; }
    return null;
  };
  const B = choose(2), Hd = choose(1), T = choose(3), F = choose(4);
  const CW = W*2, CH = H*2, ci = makeCanvas(CW,CH), cl = makeCanvas(CW,CH), cf = makeCanvas(CW,CH), cr = makeCanvas(CW,CH);
  const cix = ctx2(ci), clx = ctx2(cl), cfx = ctx2(cf), crx = ctx2(cr); clx.imageSmoothingEnabled = false; crx.imageSmoothingEnabled = false;
  const draw = (fd, part, tf) => {
    const [pi, pl] = partCanvases(fd, part);
    for (const [x, c] of [[cix, pi], [clx, pl]]){ x.save(); tf(x); x.drawImage(c,0,0); x.restore(); }
  };
  if (!B) return null;
  const Bb = coreBox(B.labels, 2), midY = (Bb.y0+Bb.y1)/2;
  const ox = CW/2 - (Bb.x0+Bb.x1)/2, oy = CH/2 - midY;
  // each part keeps its size relative to its own parent's body
  const relScale = src => { const sb = coreBox(src.labels, 2); return sb ? clamp(Bb.h/sb.h, .5, 2) : 1; };
  // a part keeps the exact joint it had on its own parent: map that parent's body edge onto the child's body edge
  // (same parent as the body → identity, so the fish looks exactly like the parent)
  const attach = (src, part, front) => {
    if (src === B) return x => x.translate(ox, oy);
    const s = relScale(src), Sb = coreBox(src.labels, 2), Pb = coreBox(src.labels, part);
    if (!Sb){ // parent has no body label: old fallback, snap the part to the body edge
      const py = colCenter(src.labels, part, front ? Pb.x0+2 : Pb.x1-2) ?? (Pb.y0+Pb.y1)/2;
      const by = colCenter(B.labels, 2, front ? Bb.x1-3 : Bb.x0+3) ?? midY;
      return x => { x.translate(ox + (front ? Bb.x1 : Bb.x0), oy + by); x.scale(s,s); x.translate(-(front ? Pb.x0 : Pb.x1), -py); };
    }
    const ex = front ? Sb.x1 : Sb.x0, sy = colCenter(src.labels, 2, front ? Sb.x1-3 : Sb.x0+3) ?? (Sb.y0+Sb.y1)/2;
    const bx = front ? Bb.x1 : Bb.x0, by = colCenter(B.labels, 2, front ? Bb.x1-3 : Bb.x0+3) ?? midY;
    return x => { x.translate(ox + bx, oy + by); x.scale(s,s); x.translate(-ex, -sy); };
  };
  if (T) draw(T, 3, attach(T, 3, false));
  draw(B, 2, x => x.translate(ox, oy));
  if (Hd) draw(Hd, 1, attach(Hd, 1, true));
  if (F){
    const Fb = coreBox(F.labels, 2) || coreBox(F.labels, 4);
    const sx = clamp(Bb.w/Fb.w, .5, 2), sy = clamp(Bb.h/Fb.h, .5, 2);
    const tf = x => { x.translate(ox+Bb.x0, oy+Bb.y0); x.scale(sx, sy); x.translate(-Fb.x0, -Fb.y0); };
    if (bboxOf(F.labels, 4)) draw(F, 4, tf);
    if (F.fin){ cfx.save(); tf(cfx); cfx.drawImage(F.fin, 0, 0); cfx.restore(); }   // fin layer stays a fin layer
    if (F.root){ crx.save(); tf(crx); crx.drawImage(F.root, 0, 0); crx.restore(); }  // …with its painted roots
  }
  const fd = normalizeFish(ci, cl, cf, cr);
  { const pa = mom.fd.prof, pb = dad.fd.prof;   // body shape: mostly from whoever gave the body, a little noise
    if (pa || pb){ const one = [1, 1, 1, 1, 1, 1, 1], A = pa || one, Bp = pb || one, wB = inherit[2] === 'พ่อ' ? .65 : .35;
      fd.prof = A.map((v, i) => +clamp(pick ? (wB > .5 ? Bp[i] : v) : v*(1 - wB) + Bp[i]*wB + gauss()*.05, .2, 2.5).toFixed(2)); } }
  { const sw = (inherit[2] === 'พ่อ' ? dad : mom).fd.swim;   // 🏊 swims like whoever gave the body
    if (sw && sw.s && sw.s !== 'fish') fd.swim = { s: sw.s, t: sw.t || 0 }; }
  // numeric genes
  const pg = (a, b) => Math.random() < .5 ? a : b;
  // fixed plan: colour comes from whoever gives the body; otherwise mixed + a little noise
  let hue = pick ? (inherit[2] === 'พ่อ' ? dad : mom).genes.hue : Math.random() < .5 ? pg(mom.genes.hue, dad.genes.hue) : (mom.genes.hue + dad.genes.hue)/2;
  if (!pick) hue += gauss()*12;
  let mutated = false;
  if (!noMutate && Math.random() < .12){ hue += (Math.random()<.5?-1:1)*rand(45,130); mutated = true; }
  hue = ((hue % 360) + 540) % 360 - 180;
  const genes = {
    hue: Math.round(hue),
    size: +clamp((mom.genes.size+dad.genes.size)/2 + gauss()*.1, .5, 2).toFixed(2),
    speed: +clamp(pg(mom.genes.speed, dad.genes.speed) + gauss()*.12, .6, 1.5).toFixed(2),
  };
  return { fd, genes, inherit, mutated };
}

/* ===================== procedural sample fish ===================== */
export function genSampleFish(){
  const img = makeCanvas(), lbl = makeCanvas(), fin = makeCanvas(), x = ctx2(img), l = ctx2(lbl), fx = ctx2(fin);
  const hue = Math.floor(rand(0,360)), hue2 = (hue + rand(-60,60) + 360) % 360;
  const cx = rand(270,300), cy = 128, rx = rand(105,140), ry = rand(48,78);
  const tailType = Math.floor(rand(0,3));
  const tailPath = c => { const bx = cx-rx+14, L = rand(85,110); c.beginPath(); c.moveTo(bx, cy);
    if (tailType===0){ c.quadraticCurveTo(bx-L*.5, cy-ry*.3, bx-L, cy-ry*1.1); c.quadraticCurveTo(bx-L*.7, cy, bx-L, cy+ry*1.1); c.quadraticCurveTo(bx-L*.5, cy+ry*.3, bx, cy); }
    else if (tailType===1){ c.lineTo(bx-L, cy-ry*.9); c.lineTo(bx-L*.55, cy); c.lineTo(bx-L, cy+ry*.9); c.closePath(); }
    else { c.bezierCurveTo(bx-L*1.3, cy-ry*1.3, bx-L*1.3, cy+ry*1.3, bx, cy); } };
  const dorsal = c => { c.beginPath(); c.moveTo(cx-rx*.5, cy-ry*.8); c.quadraticCurveTo(cx-rx*.2, cy-ry-rand(35,60), cx+rx*.35, cy-ry*.85); c.closePath(); };
  const pelvic = c => { c.beginPath(); c.moveTo(cx-rx*.2, cy+ry*.8); c.quadraticCurveTo(cx-rx*.25, cy+ry+rand(25,40), cx+rx*.2, cy+ry*.85); c.closePath(); };
  const body = c => { c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI*2); };
  const pect = c => { c.beginPath(); c.ellipse(cx+rx*.25, cy+ry*.25, rx*.22, ry*.16, .5, 0, Math.PI*2); };
  const finCol = `hsla(${hue2},85%,62%,.9)`;
  x.lineWidth = 3; x.strokeStyle = `hsl(${hue},60%,25%)`;
  x.fillStyle = finCol; tailPath(x); x.fill(); x.stroke();
  // tail rays
  x.save(); tailPath(x); x.clip(); x.strokeStyle = `hsla(${hue2},60%,35%,.5)`; x.lineWidth = 2;
  for (let i = -4; i <= 4; i++){ x.beginPath(); x.moveTo(cx-rx+14, cy); x.lineTo(cx-rx-120, cy+i*ry*.32); x.stroke(); } x.restore();
  x.strokeStyle = `hsl(${hue},60%,25%)`; x.lineWidth = 3;
  dorsal(x); x.fill(); x.stroke();            // dorsal = single median fin, body layer
  // pelvic fins: paired → FIN layer, only the part outside the body
  fx.lineWidth = 3; fx.strokeStyle = `hsl(${hue},60%,25%)`; fx.fillStyle = finCol;
  pelvic(fx); fx.fill(); fx.stroke();
  fx.save(); fx.globalCompositeOperation = 'destination-out'; fx.beginPath(); fx.ellipse(cx, cy, rx - 1, ry - 1, 0, 0, Math.PI*2); fx.fill(); fx.restore();
  const g = x.createLinearGradient(0, cy-ry, 0, cy+ry);
  g.addColorStop(0, `hsl(${hue},75%,42%)`); g.addColorStop(.55, `hsl(${hue},85%,58%)`); g.addColorStop(1, `hsl(${hue},70%,85%)`);
  x.fillStyle = g; body(x); x.fill();
  x.save(); body(x); x.clip();
  const stripes = Math.floor(rand(0,4));
  x.fillStyle = `hsla(${(hue+180)%360},40%,20%,.35)`;
  for (let i = 0; i < stripes; i++){ const sx = cx - rx*.5 + i*rx*.35; x.fillRect(sx, cy-ry, rx*.13, ry*2); }
  if (Math.random() < .5){ x.fillStyle = 'rgba(255,255,255,.35)'; for (let i = 0; i < 14; i++){ x.beginPath(); x.arc(cx+rand(-rx*.7,rx*.4), cy+rand(-ry*.6,ry*.5), rand(3,7), 0, 7); x.fill(); } }
  x.strokeStyle = `hsla(${hue},60%,20%,.6)`; x.lineWidth = 3; x.beginPath(); x.arc(cx+rx*.55, cy, ry*.75, Math.PI*.6, Math.PI*1.4); x.stroke();
  x.restore();
  x.strokeStyle = `hsl(${hue},60%,25%)`; x.lineWidth = 3; body(x); x.stroke();
  fx.fillStyle = finCol; fx.lineWidth = 3; fx.strokeStyle = `hsl(${hue},60%,25%)`; pect(fx); fx.fill(); fx.stroke();   // pectoral fin: FIN layer on top of the body
  x.fillStyle = '#fff'; x.beginPath(); x.arc(cx+rx*.68, cy-ry*.22, 11, 0, 7); x.fill(); x.stroke();
  x.fillStyle = '#111'; x.beginPath(); x.arc(cx+rx*.7, cy-ry*.22, 6, 0, 7); x.fill();
  x.fillStyle = '#fff'; x.beginPath(); x.arc(cx+rx*.72, cy-ry*.25, 2, 0, 7); x.fill();
  x.strokeStyle = '#3a1a1a'; x.lineWidth = 2.5; x.beginPath(); x.moveTo(cx+rx*.97, cy+ry*.12); x.quadraticCurveTo(cx+rx*.88, cy+ry*.2, cx+rx*.82, cy+ry*.12); x.stroke();
  // labels
  const C = n => `rgb(${LCOL[n].join(',')})`;
  l.lineWidth = 4;
  l.fillStyle = l.strokeStyle = C(3); tailPath(l); l.fill(); l.stroke();
  l.fillStyle = l.strokeStyle = C(4); dorsal(l); l.fill(); l.stroke();
  l.fillStyle = l.strokeStyle = C(2); body(l); l.fill(); l.stroke();
  l.save(); body(l); l.lineWidth = 8; l.clip(); l.fillStyle = C(1); l.fillRect(cx+rx*.4, 0, W, H); l.restore();
  l.save(); l.beginPath(); l.rect(cx+rx*.4, 0, W, H); l.clip(); l.strokeStyle = C(1); l.lineWidth = 4; body(l); l.stroke(); l.restore();
  l.globalCompositeOperation = 'destination-in'; l.drawImage(img, 0, 0); l.globalCompositeOperation = 'source-over';
  // roots: pectoral attaches at its front end, pelvic along the belly line
  const root = makeCanvas(), rt = ctx2(root); rt.fillStyle = '#ff2d55';
  rt.beginPath(); rt.ellipse(cx+rx*.41, cy+ry*.17, 7, 9, .5, 0, 7); rt.fill();
  rt.save(); pelvic(rt); rt.clip(); rt.fillRect(cx-rx*.3, cy+ry*.72, rx*.6, 12); rt.restore();
  rt.globalCompositeOperation = 'destination-in'; rt.drawImage(fin, 0, 0);
  return { img, lbl, fin, root };
}

/* ===================== hue shift ===================== */
export function hueShift(src, deg){
  const c = makeCanvas(), x = ctx2(c); x.drawImage(src, 0, 0);
  if (!deg) return c;
  const id = x.getImageData(0,0,W,H), d = id.data, sh = deg/360;
  for (let i = 0; i < d.length; i += 4){
    if (!d[i+3]) continue;
    const r = d[i]/255, g = d[i+1]/255, b = d[i+2]/255;
    const mx = Math.max(r,g,b), mn = Math.min(r,g,b), l = (mx+mn)/2;
    if (mx === mn) continue;
    const dd = mx-mn, s = l > .5 ? dd/(2-mx-mn) : dd/(mx+mn);
    let h = mx===r ? (g-b)/dd + (g<b?6:0) : mx===g ? (b-r)/dd + 2 : (r-g)/dd + 4; h /= 6;
    h = (h + sh) % 1; if (h < 0) h += 1;
    const q = l < .5 ? l*(1+s) : l+s-l*s, p = 2*l-q;
    const f = t => { if (t<0) t+=1; if (t>1) t-=1; return t<1/6 ? p+(q-p)*6*t : t<1/2 ? q : t<2/3 ? p+(q-p)*(2/3-t)*6 : p; };
    d[i] = f(h+1/3)*255; d[i+1] = f(h)*255; d[i+2] = f(h-1/3)*255;
  }
  x.putImageData(id,0,0); return c;
}


/* ===================== in-page dialogs (alert/confirm/prompt are blocked inside a shared-link sandbox) ===================== */
function uiBox(msg, { input = null, ok = 'ตกลง', cancel = null, img = null } = {}){
  return new Promise(res => {
    const bg = document.createElement('div');
    bg.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,10,20,.6);display:flex;align-items:center;justify-content:center;padding:16px';
    const box = document.createElement('div');
    box.style.cssText = 'background:#0f2235;color:#e8f4ff;border:1px solid #2d5878;border-radius:14px;padding:18px;max-width:min(420px,100%);box-shadow:0 12px 40px rgba(0,0,0,.5);font:15px/1.5 inherit';
    const p = document.createElement('div'); p.textContent = msg; p.style.whiteSpace = 'pre-line'; box.appendChild(p);
    let inp = null;
    if (img){ const im = document.createElement('img'); im.src = img; im.style.cssText = 'display:block;max-width:100%;margin:10px auto;background:repeating-conic-gradient(#ccd 0 25%,#fff 0 50%) 0 0/16px 16px;border-radius:8px'; box.appendChild(im); }
    if (input !== null){ inp = document.createElement('input'); inp.value = input; inp.style.cssText = 'width:100%;margin-top:10px;padding:8px 10px;font-size:16px;border-radius:8px;border:1px solid #2d5878;background:#08131f;color:#fff'; box.appendChild(inp); }
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:14px';
    const done = v => { bg.remove(); document.removeEventListener('keydown', key, true); res(v); };
    const mk = (t, v, main) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = `padding:8px 16px;border-radius:9px;border:1px solid #2d5878;cursor:pointer;font:inherit;${main ? 'background:#ffb347;color:#1a1000;font-weight:700' : 'background:#163049;color:#e8f4ff'}`; b.onclick = () => done(v()); row.appendChild(b); return b; };
    if (cancel) mk(cancel, () => input !== null ? null : false);
    const okB = mk(ok, () => input !== null ? inp.value : true, true);
    const key = e => { if (e.key === 'Escape'){ e.stopPropagation(); done(input !== null ? null : !cancel); } else if (e.key === 'Enter'){ e.stopPropagation(); okB.click(); } };
    document.addEventListener('keydown', key, true);
    box.appendChild(row); bg.appendChild(box); document.body.appendChild(bg);
    (inp || okB).focus(); if (inp) inp.select();
  });
}
export const uiAlert = msg => { uiBox(msg); };
export const uiConfirm = msg => uiBox(msg, { ok: 'ตกลง', cancel: 'ยกเลิก' });
export const uiPrompt = (msg, def = '') => uiBox(msg, { input: def, ok: 'ตกลง', cancel: 'ยกเลิก' });
// downloads are blocked inside the shared-link frame: there, show the picture to right-click → save
export function uiSaveImage(url, name){
  let framed = true; try { framed = window.top !== window; } catch { framed = true; }
  if (!framed){ const a = document.createElement('a'); a.href = url; a.download = name; a.click(); return; }
  uiBox('คลิกขวาที่รูป (หรือกดค้างบนมือถือ) แล้วเลือก “บันทึกรูปภาพ”', { img: url, ok: 'ปิด' });
}

/* ===================== size comparison: creature vs a 1.75 m person ===================== */
export const HUMAN_M = 1.75;
export function fmtLen(m){ return m < 1 ? `${Math.round(m*100)} ซม.` : `${m < 10 ? m.toFixed(1) : Math.round(m)} ม.`; }
// img: canvas/image whose full width == the animal's length × imgScale (fish images span exactly the body length)
export function drawSizeCompare(cv, img, lenM, imgScale = 1, name = ''){
  const x = cv.getContext('2d'), w = cv.width, h = cv.height; x.clearRect(0, 0, w, h);
  x.fillStyle = 'rgba(0,30,60,.45)'; x.fillRect(0, 0, w, h);
  const pad = 12, base = h - 20, top = 22;
  const iw = lenM*imgScale, ih = iw/2, gap = Math.max(.5, Math.min(lenM, HUMAN_M)*.3);
  const spanW = HUMAN_M*.45 + gap + iw, spanH = Math.max(HUMAN_M, ih*.8)*1.05;
  const k = Math.min((w - 2*pad)/spanW, (base - top)/spanH);
  const steps = [.05,.1,.2,.5,1,2,5,10,20,50]; let st = steps.find(s => s*k >= 34) || 100;
  x.strokeStyle = 'rgba(160,220,255,.18)'; x.fillStyle = 'rgba(190,230,255,.75)'; x.font = '10px sans-serif'; x.lineWidth = 1;
  for (let m = 0; pad + m*k <= w; m += st){ const X = pad + m*k; x.beginPath(); x.moveTo(X, top - 6); x.lineTo(X, base); x.stroke(); x.fillText(fmtLen(m).replace(' ', ''), X + 2, h - 6); }
  x.strokeStyle = 'rgba(190,230,255,.6)'; x.beginPath(); x.moveTo(0, base); x.lineTo(w, base); x.stroke();
  // person
  const ph = HUMAN_M*k, cx = pad + HUMAN_M*.22*k;
  x.fillStyle = '#ffcf9e'; x.strokeStyle = '#7a4a25'; x.lineWidth = 1.2;
  x.beginPath(); x.arc(cx, base - ph + ph*.065, ph*.065, 0, 7); x.fill(); x.stroke();
  x.fillStyle = '#2c6fb5';
  x.beginPath(); x.moveTo(cx - ph*.11, base - ph*.84); x.lineTo(cx + ph*.11, base - ph*.84); x.lineTo(cx + ph*.085, base - ph*.47); x.lineTo(cx + ph*.07, base); x.lineTo(cx + ph*.015, base);
  x.lineTo(cx, base - ph*.42); x.lineTo(cx - ph*.015, base); x.lineTo(cx - ph*.07, base); x.lineTo(cx - ph*.085, base - ph*.47); x.closePath(); x.fill(); x.stroke();
  x.strokeStyle = '#ffcf9e'; x.lineWidth = Math.max(1.5, ph*.04); x.beginPath(); x.moveTo(cx - ph*.11, base - ph*.82); x.lineTo(cx - ph*.15, base - ph*.5); x.moveTo(cx + ph*.11, base - ph*.82); x.lineTo(cx + ph*.15, base - ph*.5); x.stroke();
  // animal
  if (img){ const X = pad + (HUMAN_M*.45 + gap)*k, iwp = iw*k, ihp = ih*k; x.drawImage(img, X, base - ihp*.9, iwp, ihp); }
  const r = lenM/HUMAN_M;
  x.fillStyle = '#fff'; x.font = 'bold 12px sans-serif';
  x.fillText(`${name ? name + ' ' : ''}ยาว ${fmtLen(lenM)} · ${r >= 1 ? `≈ ${r < 10 ? r.toFixed(1) : Math.round(r)} เท่าของคน` : `≈ ${Math.round(r*100)}% ของความสูงคน`}`, 8, 15);
}

/* ===================== 🍽️ food chain roles ===================== */
// lv: level in the chain · len: allowed length (m) · burn: energy used per day · life: days · cool: days between broods
export const ROLES = {
  herb:  { lv: 1, ico: '🌿', n: 'ปลากินพืช / สาหร่าย / ซาก', short: 'กินพืช', col: '#5ee08a', len: [.1, 1.2], def: .4, burn: 30, life: 9,  cool: 1, brood: [2, 3], adult: 1,
           d: 'เล็มสาหร่าย กินอาหารที่โปรย และเก็บกินซากปลา' },
  small: { lv: 2, ico: '🐟', n: 'ปลากินเนื้อขนาดเล็ก', short: 'กินเนื้อเล็ก', col: '#ffb347', len: [.3, 2.5], def: 1, burn: 32, life: 14, cool: 1.6, brood: [1, 3], adult: 1.5,
           d: 'ล่าปลากินพืชที่ตัวเล็กกว่า' },
  big:   { lv: 3, ico: '🦈', n: 'ปลากินเนื้อขนาดใหญ่', short: 'นักล่าใหญ่', col: '#ff6464', len: [1.5, 30], def: 3.5, burn: 15, life: 8, cool: 2, brood: [1, 2], adult: 2,
           d: 'ผู้ล่าสูงสุด ล่าปลากินเนื้อขนาดเล็ก' },
};
const LEN_MIN = .05, LEN_MAX = 60;
export const lenFromSlider = s => LEN_MIN*Math.pow(LEN_MAX/LEN_MIN, s/1000);
export const sliderFromLen = m => Math.round(1000*Math.log(clamp(m, LEN_MIN, LEN_MAX)/LEN_MIN)/Math.log(LEN_MAX/LEN_MIN));
