// 🐠 Tunnel aquarium: walk through a glass tunnel past one tank per species (half the size of the sea).
// Extinct species keep a stone replica in their tank. Works with a mouse, touch, the phone's motion sensor
// and a cardboard VR viewer (split screen). A sea can be sent to the cloud and opened on a phone.
import * as THREE from 'three';
import { StereoEffect } from 'three/addons/effects/StereoEffect.js';
import { buildRig, deformRig } from './rig.js';
import { $, clamp, rand, lerp, hueShift, makeCanvas, ROLES } from './util.js';

const LINK = 'https://claude.ai/artifact/MKSFjhoLgGRZEiBMKbBRsv#vr';   // #vr: open straight into the aquarium headset mode
const AQ_LEN = 110*.5;                     // the sea is 110 m across; the aquarium tunnel is half of that
const TR = 3.3, FLOOR = -1.3, EYE = FLOOR + 1.6, W = 14, BOT = FLOOR - .5, TOP = 9;   // tunnel radius, walkway, eye height, tank half-width, sand, water surface
const SPD = { herb: 1.1, small: 1.7, big: 1.3 };
const DISP_MAX = 7;                        // giant fish are shown at most this long so they fit their tank

export function initAquarium(D){            // D: { R, snapshot(), fdFromURLs(urls), toast(html), onEnter(), onExit() }
  const R = D.R;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05324a); scene.fog = new THREE.FogExp2(0x0a5574, .05);
  const cam = new THREE.PerspectiveCamera(72, innerWidth/innerHeight, .05, 160); cam.rotation.order = 'YXZ';
  const dolly = new THREE.Group(); dolly.add(cam); scene.add(dolly);
  const xr = { supported: false, on: false, s: null };
  navigator.xr?.isSessionSupported?.('immersive-vr').then(v => { xr.supported = !!v; if (v) $('aqVR').textContent = '👓 แว่น VR (Cardboard)'; }).catch(() => {});
  const stereo = new StereoEffect(R);
  scene.add(new THREE.HemisphereLight(0x8fe9ff, 0x01121a, .75));
  const sun = new THREE.DirectionalLight(0xe6fdff, 1.7); sun.position.set(6, 30, 10); scene.add(sun);
  const st = { active: false, x: 0, z: 0, yaw: -Math.PI/2, pitch: 0, walk: 0, auto: false, autoDir: 1, gyro: false, vr: false, deep: false, src: 'local', len: AQ_LEN, x0: -AQ_LEN/2, x1: AQ_LEN/2, building: 0 };
  let world = null, secs = [], fish = [], bubbles = null, Tm = 0, syncT = 0, snap = null, cloudMeta = null, arOn = false;   // arOn: this phone is in AR mode (the computer sees it)

  /* ---------- small helpers ---------- */
  const tex = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  const std = o => { delete o.roughness; delete o.metalness; return new THREE.MeshLambertMaterial(o); };   // Lambert: cheap enough for phones in VR
  function rr(x, X, Y, w, h, r){ x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
  const loadImg = src => new Promise(res => { if (!src) return res(null); const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  const fmtLen = m => m < 1 ? `${Math.round(m*100)} ซม.` : `${m.toFixed(m < 10 ? 1 : 0)} ม.`;

  function fishMats(fd, hue, statue){
    const rig = buildRig(fd);
    const mk = c => { let src = hueShift(c, hue);
      if (statue){ const s = makeCanvas(src.width, src.height), x = s.getContext('2d'); x.filter = 'grayscale(1) sepia(.45) brightness(1.25) contrast(.85)'; x.drawImage(src, 0, 0); src = s; }
      const t = tex(src);
      return statue ? std({ map: t, alphaTest: .5, emissive: 0x3a352c }) : std({ map: t, alphaTest: .5, roughness: .55, metalness: .05, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: .14 }); };
    const mat = mk(rig.bodyCanvas), finMat = mk(rig.finCanvas); finMat.side = THREE.DoubleSide;
    const g = new THREE.Group(), ms = [new THREE.Mesh(rig.geom, mat), new THREE.Mesh(rig.finGeom, finMat)]; ms[1].visible = rig.hasFins;
    if (rig.pf){ const m = mk(rig.pf.canvas); m.side = rig.pf.closed ? THREE.FrontSide : THREE.DoubleSide; ms.push(new THREE.Mesh(rig.pf.geom, m)); }
    g.add(...ms); return { rig, g, ms };
  }
  function disposeTree(o){ o.traverse(n => { if (n.geometry) n.geometry.dispose(); const ms = Array.isArray(n.material) ? n.material : n.material ? [n.material] : []; for (const m of ms){ if (m.map) m.map.dispose(); m.dispose(); } }); }

  /* ---------- 🪧 signs ---------- */
  function drawSign(c, sec, img){
    const x = c.getContext('2d'), w = c.width, h = c.height; x.clearRect(0, 0, w, h);
    rr(x, 4, 4, w - 8, h - 8, 26); x.fillStyle = 'rgba(8,26,40,.94)'; x.fill(); x.lineWidth = 6; x.strokeStyle = sec.color; x.stroke();
    x.fillStyle = sec.color; rr(x, 4, 4, w - 8, 66, 26); x.fill(); x.fillRect(4, 40, w - 8, 30);
    x.fillStyle = '#04202e'; x.font = 'bold 38px "Leelawadee UI","Noto Sans Thai",Tahoma,sans-serif'; x.textBaseline = 'middle'; x.fillText(sec.title, 22, 38, w - 44);
    x.fillStyle = '#e6f3ff'; x.font = '27px "Leelawadee UI","Noto Sans Thai",Tahoma,sans-serif';
    const lines = sec.lines(); let y = 104; for (const L of lines){ x.fillText(L, 22, y, img ? w - 250 : w - 44); y += 40; }
    if (img){ const iw = 210, ih = iw*img.height/img.width; x.drawImage(img, w - iw - 20, 84 + Math.max(0, (130 - ih)/2), iw, ih); }
    if (sec.kind === 'extinct'){ x.save(); x.translate(w - 130, h - 70); x.rotate(-.18); x.strokeStyle = '#ff5c5c'; x.lineWidth = 5; rr(x, -118, -30, 236, 60, 12); x.stroke();
      x.fillStyle = '#ff5c5c'; x.font = 'bold 30px "Leelawadee UI","Noto Sans Thai",Tahoma,sans-serif'; x.textAlign = 'center'; x.fillText('สูญพันธุ์แล้ว', 0, 2); x.restore(); }
  }
  function makeSign(sec, wpx, hpx, wm, hm){
    const c = makeCanvas(wpx, hpx), t = tex(c); drawSign(c, sec, sec.img);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(wm, hm), new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.DoubleSide, toneMapped: false, fog: false }));
    m.userData.redraw = () => { drawSign(c, sec, sec.img); t.needsUpdate = true; }; return m;
  }
  function banner(text, color){
    const c = makeCanvas(1024, 128), x = c.getContext('2d'); rr(x, 4, 4, 1016, 120, 30); x.fillStyle = 'rgba(6,20,32,.92)'; x.fill(); x.lineWidth = 6; x.strokeStyle = color; x.stroke();
    x.fillStyle = '#fff'; x.font = 'bold 60px "Leelawadee UI","Noto Sans Thai",Tahoma,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 512, 68, 980);
    return new THREE.Mesh(new THREE.PlaneGeometry(3.6, .45), new THREE.MeshBasicMaterial({ map: tex(c), transparent: true, toneMapped: false, fog: false }));
  }

  /* ---------- 🎟️ showcase: each tank shows about 30% of its species (at least one fish) ---------- */
  const SHOW_PART = .3;
  const grpKey = (sn, f) => f.species.length === 1 && sn.species.some(s => s.id === f.species[0]) ? 's' + f.species[0] : f.species.length ? 'hy' : 'none';
  const idHash = id => { let h = 7; for (const c of String(id)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; h = Math.imul(h, 2654435761); return h >>> 0; };   // same fish stay on show between updates
  function showcase(sn){
    if (sn.all) return sn;
    const groups = new Map(); for (const f of sn.fish){ const k = grpKey(sn, f); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
    const keep = new Set();
    for (const L of groups.values()){ const n = Math.max(1, Math.ceil(L.length*SHOW_PART)); [...L].sort((a, b) => idHash(a.id) - idHash(b.id)).slice(0, n).forEach(f => keep.add(f.id)); }
    return { ...sn, all: sn.fish, groups, fish: sn.fish.filter(f => keep.has(f.id)) };
  }
  const showTxt = o => o.all.length > o.list.length ? `  (โชว์ ${o.list.length})` : '';

  /* ---------- sections: one tank per species ---------- */
  function buildSections(sn){
    const out = [], byKey = new Map();
    for (const f of sn.fish){ const k = grpKey(sn, f);
      if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(f); }
    const roleOf = list => { const c = {}; for (const f of list) c[f.role] = (c[f.role] || 0) + 1; return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || 'herb'; };
    const common = (s, list) => ({ list, role: list.length ? roleOf(list) : s?.role || 'herb' });
    for (const s of sn.species){
      const list = byKey.get('s' + s.id) || [];
      const mixed = sn.all.filter(f => f.species.length > 1 && f.species.includes(s.id)).length;
      if (list.length){ const o = { kind: 'alive', key: 's' + s.id, all: sn.groups.get('s' + s.id) || list, sp: s, title: s.name, color: s.color, thumb: s.thumb || null, ...common(s, list) };
        o.lines = () => { const L = o.all, m = L.filter(f => f.gender === 'm').length, R0 = ROLES[o.role];
          return [`${R0.ico} ${R0.n}`, `มีอยู่ ${L.length} ตัว  ♂ ${m}  ♀ ${L.length - m}${showTxt(o)}`, `ยาวเฉลี่ย ${fmtLen(L.reduce((a, f) => a + f.len, 0)/L.length)}`, `🥚 วางไข่ครั้งละ ${s.brood[0]}-${s.brood[1]} ฟอง${mixed ? `  ·  ลูกผสม ${mixed} ตัว` : ''}`]; };
        out.push(o); }
      else if (s.status === 'extinct'){ const o = { kind: 'extinct', sp: s, title: s.name, color: '#9aa4ad', thumb: s.thumb || null, list: [], role: s.role || 'herb' };
        o.lines = () => [`${ROLES[o.role].ico} ${ROLES[o.role].n}`, 'จัดแสดงโมเดลจำลอง 🗿', `เคยวางไข่ครั้งละ ${s.brood[0]}-${s.brood[1]} ฟอง`];
        out.push(o); }
    }
    const extra = (k, title, color, line) => { const list = byKey.get(k); if (!list) return; const o = { kind: 'alive', key: k, all: sn.groups.get(k) || list, title, color, list, role: roleOf(list), thumb: null };
      o.lines = () => [line, `มีอยู่ ${o.all.length} ตัว  ♂ ${o.all.filter(f => f.gender === 'm').length}  ♀ ${o.all.filter(f => f.gender === 'f').length}${showTxt(o)}`, `🌿 ${o.all.filter(f => f.role === 'herb').length}  🐟 ${o.all.filter(f => f.role === 'small').length}  🦈 ${o.all.filter(f => f.role === 'big').length}`]; out.push(o); };
    extra('hy', '🧬 ลูกผสมข้ามสายพันธุ์', '#c9a0ff', 'ปลาที่พ่อแม่ต่างสายพันธุ์กัน');
    extra('none', '❔ ไม่ระบุสายพันธุ์', '#8fb0cc', 'ปลาที่ยังไม่ได้ตั้งสายพันธุ์');
    out.sort((a, b) => (a.kind === 'extinct') - (b.kind === 'extinct') || ROLES[a.role].lv - ROLES[b.role].lv);
    if (!out.length){ const o = { kind: 'empty', title: '🫧 ตู้ว่าง', color: '#4fd1ff', list: [], role: 'herb', thumb: null }; o.lines = () => ['ยังไม่มีปลาในทะเล', 'ลองสร้างปลาหรือปล่อยปลาตัวอย่างก่อนนะ']; out.push(o); }
    // tank lengths: share half the sea between the tanks; bigger fish get a little more room
    const base = AQ_LEN/out.length;
    for (const o of out){ const big = Math.max(0, ...o.list.map(f => Math.min(DISP_MAX, f.len))); o.L = Math.max(o.kind === 'extinct' ? 7 : 9, base, big*2.2); }
    let x = -out.reduce((a, o) => a + o.L, 0)/2; for (const o of out){ o.x0 = x; o.x1 = x + o.L; x += o.L; }
    return out;
  }

  /* ---------- 🏗️ build the tunnel and tanks ---------- */
  // dancing sunlight (caustics) on sand, rocks and the walkway, like under a real aquarium's lights
  const causU = { value: 0 };
  function caustic(mat, k){
    mat.onBeforeCompile = s => {
      s.uniforms.uT = causU;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 cwp = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\ncwp = instanceMatrix*cwp;\n#endif\nvWP = (modelMatrix*cwp).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWP; uniform float uT;
float caus(vec2 p, float t){ vec2 q = p; float c = 0.; for (int i = 0; i < 3; i++){ float fi = float(i); q = vec2(q.x + sin(q.y*1.9 + t*.7 + fi)*.5, q.y + cos(q.x*1.7 - t*.6 + fi*1.3)*.5); c += pow(.5 + .5*sin(q.x*2.3)*sin(q.y*2.3), 5.); } return c; }`)
        .replace('#include <dithering_fragment>', `gl_FragColor.rgb += vec3(.6,.95,1.)*caus(vWP.xz*.45 + vWP.y*.1, uT)*${k.toFixed(2)};\n#include <dithering_fragment>`);
    };
    mat.customProgramCacheKey = () => 'caus' + k; return mat;
  }
  // water all around: bright near the surface, deep blue below
  const backdrop = (() => { const c = makeCanvas(4, 256), x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#2b8aa8'); gr.addColorStop(.25, '#17708f'); gr.addColorStop(.45, '#0b5574'); gr.addColorStop(.65, '#053650'); gr.addColorStop(1, '#010c14');
    x.fillStyle = gr; x.fillRect(0, 0, 4, 256); const t = tex(c);
    const m = new THREE.Mesh(new THREE.SphereGeometry(70, 32, 16), new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, fog: false, depthWrite: false })); m.renderOrder = -1; scene.add(m); return m; })();
  const rayTex = (() => { const c = makeCanvas(64, 256), x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.3, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 256); const h = x.createLinearGradient(0, 0, 64, 0); h.addColorStop(0, 'rgba(0,0,0,1)'); h.addColorStop(.5, 'rgba(0,0,0,0)'); h.addColorStop(1, 'rgba(0,0,0,1)');
    x.globalCompositeOperation = 'destination-out'; x.fillStyle = h; x.fillRect(0, 0, 64, 256); return tex(c); })();
  const rock = new THREE.DodecahedronGeometry(1, 1), coralTube = new THREE.CylinderGeometry(.2, .26, 1, 8), kelpG = new THREE.PlaneGeometry(.5, 1, 1, 6); kelpG.translate(0, .5, 0); coralTube.translate(0, .5, 0);
  let rays = [], waterTop = null;
  function buildWorld(){
    const g = new THREE.Group(), L = st.x1 - st.x0, cx = (st.x0 + st.x1)/2, LL = L + 8;
    backdrop.position.set(cx, 4, 0);
    // dark walkway with a moving travelator in the middle, hand rails and blue light strips
    const fw = 2*Math.sqrt(TR*TR - FLOOR*FLOOR) + .5;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(LL, .3, fw), caustic(std({ color: 0x0b1015 }), .12)); floor.position.set(cx, FLOOR - .15, 0); g.add(floor);
    const belt = new THREE.Mesh(new THREE.BoxGeometry(LL, .06, 1.7), std({ color: 0x15191d })); belt.position.set(cx, FLOOR + .03, 0); g.add(belt);
    const metal = std({ color: 0xb8c4cc, emissive: 0x1a2a33 });
    for (const z of [-.95, .95]){
      const edge = new THREE.Mesh(new THREE.BoxGeometry(LL, .08, .12), metal); edge.position.set(cx, FLOOR + .04, z); g.add(edge);
    }
    for (const z of [-(fw/2 - .15), fw/2 - .15]){ const led = new THREE.Mesh(new THREE.BoxGeometry(LL, .03, .05), new THREE.MeshBasicMaterial({ color: 0x5fe0ff })); led.position.set(cx, FLOOR + .01, z); g.add(led); }
    // the acrylic tunnel: nearly invisible, with a few seams
    const tube = new THREE.CylinderGeometry(TR, TR, LL, 56, 1, true, Math.PI*.5 + .38, Math.PI*2 - .76); tube.rotateZ(Math.PI/2);
    const glass = new THREE.Mesh(tube, std({ color: 0xe6fcff, transparent: true, opacity: .06, side: THREE.DoubleSide, depthWrite: false })); glass.position.x = cx; glass.renderOrder = 5; g.add(glass);
    const seamG = new THREE.TorusGeometry(TR + .02, .035, 6, 56, Math.PI*2 - .76); seamG.rotateZ(-Math.PI/2 + .38 - Math.PI); seamG.rotateY(Math.PI/2);
    const seamM = std({ color: 0xdfeef5, emissive: 0x1b3440 });
    for (let x = st.x0 - 4; x <= st.x1 + 4; x += 6){ const r = new THREE.Mesh(seamG, seamM); r.position.x = x; g.add(r); }
    // ends of the tunnel
    for (const [x, t] of [[st.x0 - 4, '🚪 ทางเข้า'], [st.x1 + 4, '🚪 ทางออก']]){
      const w = new THREE.Mesh(new THREE.CircleGeometry(TR, 48), std({ color: 0x101a22 })); w.position.x = x; w.rotation.y = x < 0 ? Math.PI/2 : -Math.PI/2; g.add(w);
      const b = banner(t, '#5fe0ff'); b.position.set(x + (x < 0 ? .05 : -.05), 1.6, 0); b.rotation.y = w.rotation.y; g.add(b); }
    // sand with moving light patterns, and thin sun rays filtering down (the surface itself stays out of sight)
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(LL + 30, 2*W + 30), caustic(std({ color: 0xa8976c }), .6)); sand.rotation.x = -Math.PI/2; sand.position.set(cx, BOT, 0); g.add(sand);
    rays = [];
    const rayM = new THREE.MeshBasicMaterial({ map: rayTex, color: 0xcff4ff, transparent: true, opacity: .1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    for (let i = 0; i < Math.round(L/2.5) + 8; i++){
      const h = TOP - BOT + 10, r = new THREE.Mesh(new THREE.PlaneGeometry(rand(.25, 1.1), h), rayM.clone()); r.geometry.translate(0, -h/2, 0);
      r.position.set(rand(st.x0 - 4, st.x1 + 4), TOP + 4, (Math.random() < .5 ? -1 : 1)*rand(TR + 1.5, W)); r.rotation.set(0, rand(0, Math.PI), rand(-.25, .25)); r.userData.ph = rand(0, 6); r.userData.x = r.position.x; r.userData.rz = r.rotation.z; g.add(r); rays.push(r); }
    const wallM = caustic(std({ color: 0x0a141b, flatShading: true }), .1);
    for (const z of [-1, 1]){ const wg = new THREE.PlaneGeometry(LL + 30, TOP - BOT + 4, 60, 10), p = wg.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i)*.7)*.6 + Math.sin(p.getY(i)*1.3 + p.getX(i)*.3)*.5 + rand(-.25, .25));
      wg.computeVertexNormals(); const w = new THREE.Mesh(wg, wallM); w.position.set(cx, (TOP + BOT)/2 + 1, z*(W + 1.5)); w.rotation.y = z < 0 ? 0 : Math.PI; g.add(w); }
    const holeShape = () => { const s = new THREE.Shape(); s.moveTo(-W, BOT); s.lineTo(W, BOT); s.lineTo(W, TOP); s.lineTo(-W, TOP); s.closePath();
      const h = new THREE.Path(); h.absarc(0, 0, TR + .05, 0, Math.PI*2, true); s.holes.push(h); return s; };
    const partG = new THREE.ShapeGeometry(holeShape(), 32); partG.rotateY(Math.PI/2);
    const partM = std({ color: 0xd6f6ff, transparent: true, opacity: .05, depthWrite: false, side: THREE.DoubleSide });
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), E = new THREE.Euler();
    const rockM = caustic(std({ color: 0xffffff, flatShading: true }), .25), corM = caustic(std({}), .2), kelpM = std({ side: THREE.DoubleSide });
    for (const [si, sec] of secs.entries()){
      const sg = new THREE.Group(); sec.g = sg; g.add(sg); sec.side = si % 2 ? 1 : -1;
      const c = new THREE.Color(sec.color);
      // a faint glass wall between tanks and a coloured joint ring in the tunnel
      const p = new THREE.Mesh(partG, partM); p.position.x = sec.x0; p.renderOrder = 4; sg.add(p);
      const frame = new THREE.Mesh(seamG, std({ color: c, emissive: c, emissiveIntensity: .7 })); frame.position.x = sec.x0 + .05; frame.scale.setScalar(1.01); sg.add(frame);
      // rockwork: big boulders at the back, smaller ones along the glass
      const nr = Math.round(sec.L*1.1), rocks = new THREE.InstancedMesh(rock, rockM, nr);
      for (let i = 0; i < nr; i++){ const back = i < nr*.45, z = (Math.random() < .5 ? -1 : 1)*(back ? rand(W - 2.5, W + 1) : rand(TR + .6, W - 2)), s = back ? rand(1.6, 3.6) : rand(.3, 1.1);
        P.set(rand(sec.x0, sec.x1), BOT + s*(back ? .35 : .15), z); Q.setFromEuler(E.set(rand(0, 3), rand(0, 3), rand(0, 3))); S.set(s, s*rand(.6, back ? 1.4 : .8), s*rand(.8, 1.2)); M.compose(P, Q, S); rocks.setMatrixAt(i, M);
        rocks.setColorAt(i, new THREE.Color().setHSL(rand(.06, .12), rand(.06, .16), rand(.22, .42))); }
      sg.add(rocks);
      // 🪸 tube coral clusters
      const nb = Math.round(sec.L*1.1), cor = new THREE.InstancedMesh(coralTube, corM, nb*6); let ci = 0;
      for (let i = 0; i < nb; i++){ const z0 = (Math.random() < .5 ? -1 : 1)*rand(TR + .5, W), x0 = rand(sec.x0 + .3, sec.x1 - .3), s = rand(.2, .7), hue = rand(0, 1);
        for (let j = 0; j < 6; j++, ci++){ const a = rand(0, 6.3), r = Math.sqrt(Math.random())*s*1.2, th = s*rand(.6, 1.2);
          P.set(x0 + Math.cos(a)*r, BOT - .05, z0 + Math.sin(a)*r); Q.setFromEuler(E.set(rand(-.15, .15), 0, rand(-.15, .15))); S.set(th, s*rand(1.2, 4.5)*(1.2 - r/(s*1.2)*.5), th); M.compose(P, Q, S); cor.setMatrixAt(ci, M); cor.setColorAt(ci, new THREE.Color().setHSL((hue + rand(-.04, .04) + 1) % 1, .75, rand(.55, .66))); } }
      sg.add(cor);
      const nk = Math.round(sec.L*1.2), kelp = new THREE.InstancedMesh(kelpG, kelpM, nk);
      for (let i = 0; i < nk; i++){ const z = (Math.random() < .5 ? -1 : 1)*rand(TR + 2, W), h = rand(2, 8); P.set(rand(sec.x0, sec.x1), BOT, z); Q.setFromEuler(E.set(0, rand(0, 6), 0)); S.set(1, h, 1); M.compose(P, Q, S); kelp.setMatrixAt(i, M); kelp.setColorAt(i, new THREE.Color().setHSL(rand(.24, .34), .55, rand(.3, .45))); }
      sg.add(kelp);
      // signs: one standing by the glass and one banner overhead
      const sz = sec.side*(Math.sqrt(TR*TR - .1) - .55);
      const sign = makeSign(sec, 640, 300, 1.7, .8); sign.position.set(sec.x0 + 1.8, FLOOR + 1.3, sz); sign.rotation.y = sec.side < 0 ? -.3 : Math.PI + .3; sg.add(sign); sec.sign = sign;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, .9), metal); pole.position.set(sec.x0 + 1.8, FLOOR + .45, sz + sec.side*.02); sg.add(pole);
      const ban = banner(sec.title, sec.color); ban.position.set(sec.x0 + .25, 2.4, 0); ban.rotation.y = -Math.PI/2; sg.add(ban);
      const ban2 = banner(sec.title, sec.color); ban2.position.set(sec.x1 - .25, 2.4, 0); ban2.rotation.y = Math.PI/2; sg.add(ban2);
      if (sec.thumb) loadImg(sec.thumb).then(img => { if (!img || !sec.sign) return; sec.img = img; sec.sign.userData.redraw(); });
    }
    // bubbles and floating specks in the water
    const N = 320, bp = new Float32Array(N*3);
    for (let i = 0; i < N; i++){ const z = (Math.random() < .5 ? -1 : 1)*rand(TR + .4, W); bp.set([rand(st.x0, st.x1), rand(BOT, TOP), z], i*3); }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(bp, 3));
    bubbles = new THREE.Points(bg, new THREE.PointsMaterial({ color: 0xffffff, size: .06, transparent: true, opacity: .7, depthWrite: false })); bubbles.frustumCulled = false; g.add(bubbles);
    return g;
  }

  /* ---------- 🐟 fish swimming in their tank, 🗿 replicas of extinct ones ---------- */
  function zoneOK(sec, p, s){ return p.x > sec.x0 + .6 + s*.4 && p.x < sec.x1 - .6 - s*.4 && Math.abs(p.z) < W - .5 - s*.3 && p.y > BOT + .4 + s*.2 && p.y < TOP - .5 && Math.hypot(p.y, p.z) > TR + .5 + s*.35; }
  function randIn(sec, s, out = new THREE.Vector3()){
    for (let i = 0; i < 40; i++){ out.set(rand(sec.x0, sec.x1), rand(BOT, TOP), rand(-W, W)); if (zoneOK(sec, out, s)) return out; }
    return out.set((sec.x0 + sec.x1)/2, TOP - 1.5, (Math.random() < .5 ? -1 : 1)*(W - 2)); }
  function addFish(rec, fd, sec){
    const s = clamp(rec.len, .12, DISP_MAX), m = fishMats(fd, rec.hue, false), grp = new THREE.Group(); grp.rotation.order = 'YZX'; grp.add(m.g); grp.scale.setScalar(s);
    for (const ms of m.ms) ms.userData.aq = rec;
    const a = { rec, sec, m, grp, s, pos: randIn(sec, s), vel: new THREE.Vector3(rand(-.5, .5), 0, rand(-.5, .5)), tgt: null, tT: 0, yaw: rand(0, 6), pitch: 0, bend: 0, ph: rand(0, 6), fph: rand(0, 6) };
    a.tgt = randIn(sec, s); grp.position.copy(a.pos); world.add(grp); fish.push(a); return a;
  }
  function removeAqFish(a){ a.dead = true; world.remove(a.grp); disposeTree(a.grp); fish.splice(fish.indexOf(a), 1); }
  function column(sec, cx, z, topY, r){ const h = topY - BOT, c = new THREE.Mesh(new THREE.CylinderGeometry(r, r*1.2, h, 24), std({ color: 0xd9d2c3, roughness: .9 })); c.position.set(cx, BOT + h/2, z); sec.g.add(c);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(r*1.25, r*1.25, .15, 24), std({ color: 0xbfb6a4, roughness: .8 })); cap.position.set(cx, topY, z); sec.g.add(cap); }
  function addReplica(sec, fd, model){
    const s = clamp(model.len || 1, .5, 5), m = fishMats(fd, model.hue || 0, true);
    deformRig(m.rig, .9, 0, .05, .12);
    const z = (sec.side || -1)*(TR + 1.4 + s*.5), cx = (sec.x0 + sec.x1)/2, y = EYE + .3; column(sec, cx, z, y - s*.3, .6 + s*.12);
    const spin = new THREE.Group(); spin.position.set(cx, y, z); m.g.scale.setScalar(s); spin.add(m.g); sec.g.add(spin); sec.spin = spin;
  }
  // no 3D shape was remembered (it died out before this version): a stone cut-out made from its picture
  async function addPicture(sec){
    const img = await loadImg(sec.thumb); if (!img || !sec.g) return;
    const c = makeCanvas(256, 128), x = c.getContext('2d'); x.filter = 'grayscale(1) sepia(.45) brightness(1.25) contrast(.85)'; x.drawImage(img, 0, 0, 256, 128);
    const s = clamp(ROLES[sec.role].def*1.5, 1.2, 4), z = (sec.side || -1)*(TR + 1.4 + s*.4), cx = (sec.x0 + sec.x1)/2, y = EYE + .3;
    const m = std({ map: tex(c), alphaTest: .4, side: THREE.DoubleSide, emissive: 0x3a352c }), spin = new THREE.Group();
    for (const dz of [-.03, 0, .03]){ const p = new THREE.Mesh(new THREE.PlaneGeometry(s, s/2), m); p.position.z = dz; spin.add(p); }   // a little thickness
    spin.position.set(cx, y, z); sec.g.add(spin); sec.spin = spin; column(sec, cx, z, y - s*.3, .6 + s*.12);
  }

  /* ---------- enter · leave · rebuild ---------- */
  // designs (the drawn pictures) are shared by many fish: each is turned into a 3D rig once
  const fdCache = new Map();
  function designFD(sn, k){
    const d = sn.designs[k]; if (d?.fd) return Promise.resolve(d.fd);
    if (!fdCache.has(k)) fdCache.set(k, (d?.urls ? Promise.resolve(d.urls) : fetchDesign(k)).then(u => D.fdFromURLs(u)).catch(e => { fdCache.delete(k); throw e; }));
    return fdCache.get(k);
  }
  async function build(sn){
    sn = showcase(sn); const my = ++st.building;
    if (world){ scene.remove(world); disposeTree(world); }
    fish = []; snap = sn; secs = buildSections(sn);
    st.x0 = secs[0].x0; st.x1 = secs[secs.length - 1].x1; st.len = st.x1 - st.x0;
    world = buildWorld(); scene.add(world);
    st.x = clamp(st.x, st.x0 - 2, st.x1 + 2); if (!st.placed){ st.x = st.x0 - 1.5; st.z = 0; st.placed = true; }
    updateTop();
    for (const sec of secs){
      for (const rec of sec.list){ try { const fd = await designFD(sn, rec.d); if (my !== st.building) return; addFish(rec, fd, sec); } catch (e){ console.warn(e); } }
      if (sec.kind === 'extinct'){
        if (sec.sp.model){ try { const m = sec.sp.model, fd = m.fd || (m.d != null ? await designFD(sn, m.d) : await D.fdFromURLs(m.urls)); if (my !== st.building) return; addReplica(sec, fd, m); } catch (e){ console.warn(e); } }
        else if (sec.thumb) addPicture(sec);
      }
      await new Promise(r => setTimeout(r, 0));
    }
    updateTop();
  }
  // follow a new snapshot without rebuilding: fish that died leave, newborns join their tank
  let syncing = false, pendingSn = null;
  const frozen = () => st.vr || link.peer?.presence?.aq === 'vr';   // in VR (or showing what the headset sees): keep the tanks as they were
  let wasFrozen = false;
  async function syncTo(sn){
    if (frozen()) return;
    sn = showcase(sn);
    if (syncing){ pendingSn = sn; return; } syncing = true;
    try {
      const my = st.building, alive = new Set(sn.fish.map(f => f.id));
      const keyOf = f => f.species.length === 1 ? secs.find(s => s.sp && s.sp.id === f.species[0] && s.kind === 'alive') : f.species.length ? secs.find(s => s.title.startsWith('🧬')) : secs.find(s => s.title.startsWith('❔'));
      const fresh = sn.fish.filter(f => !fish.some(a => a.rec.id === f.id));
      const spChanged = JSON.stringify(sn.species.map(s => [s.id, s.name, s.color, s.status, s.brood])) !== JSON.stringify(snap.species.map(s => [s.id, s.name, s.color, s.status, s.brood]));
      if (spChanged || fresh.some(f => !keyOf(f)) || secs.some(s => s.kind === 'alive' && !s.list.some(r => alive.has(r.id)))){ await build(sn); return; }   // tanks change: rebuild
      snap = sn;
      for (const s of secs) if (s.key){ const a = sn.groups.get(s.key) || []; const sig = L => L.length + ':' + L.filter(f => f.gender === 'm').length; if (sig(a) !== sig(s.all)) s.dirty = true; s.all = a; }
      for (const a of [...fish]) if (!alive.has(a.rec.id)){ removeAqFish(a); const L = a.sec.list, i = L.indexOf(a.rec); if (i >= 0) L.splice(i, 1); a.sec.dirty = true; }
      for (const f of fresh){ const sec = keyOf(f); try { const fd = await designFD(sn, f.d); if (my !== st.building || fish.some(a => a.rec.id === f.id)) continue; sec.list.push(f); sec.dirty = true; addFish(f, fd, sec); } catch (e){ console.warn(e); } }
      for (const s of secs) if (s.dirty){ s.dirty = false; s.sign?.userData.redraw(); }
      updateTop();
    } finally { syncing = false; if (pendingSn){ const s = pendingSn; pendingSn = null; syncTo(s); } }
  }
  const touch = matchMedia('(pointer: coarse)').matches;
  function enter(){
    if (st.active) return; st.active = true; document.body.classList.add('aq'); D.onEnter();
    if (touch) R.setPixelRatio(Math.min(devicePixelRatio, 1.25));   // phones: fewer pixels, smoother
    st.src = 'local'; build(D.snapshot()); resize(); updateBtns();
    D.toast(touch ? '🐠 ลากนิ้วเพื่อหันมอง · กด ▶ ค้างไว้เพื่อเดิน · 👓 สำหรับแว่น VR' : '🐠 ลากเมาส์เพื่อหันมอง · W A S D เดินไปมา · ←/→ หัน · 👓 แว่น VR บนมือถือ');
    if (!cloudMeta) cloudCheck(true);
    roomJoin(); sendPresence(true);
  }
  function exit(){
    if (!st.active) return; setMirror(false); setVR(false); setGyro(false); st.active = false; st.deep = false; st.walk = 0; st.auto = false; document.body.classList.remove('aq');
    if (world){ scene.remove(world); disposeTree(world); world = null; } fish = []; secs = []; st.building++; unfollowCloud();
    R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.setScissorTest(false); R.setViewport(0, 0, innerWidth, innerHeight); D.onExit(); sendPresence(true);
  }
  function resize(){ cam.aspect = innerWidth/innerHeight; cam.updateProjectionMatrix(); if (st.vr && !xr.on) stereo.setSize(innerWidth, innerHeight); }
  addEventListener('resize', () => { if (st.active) resize(); });

  /* ---------- 🕹️ looking and walking ---------- */
  const keys = new Set();
  addEventListener('keydown', e => { if (!st.active || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return; keys.add(e.key.toLowerCase()); if (e.key === 'Escape' && !st.mirror) exit(); });   // split screen: Esc only frees the mouse
  addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
  let drag = null;
  R.domElement.addEventListener('pointerdown', e => { if (!st.active) return; if (st.mirror && document.pointerLockElement !== R.domElement){ R.domElement.requestPointerLock?.(); return; } drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() }; });
  addEventListener('pointermove', e => { if (!st.active || !drag) return; const k = 2.6/Math.max(innerHeight, 300);
    st.yaw += (e.clientX - drag.x)*k; if (!st.gyro) st.pitch = clamp(st.pitch + (e.clientY - drag.y)*k, -1.3, 1.3); drag.x = e.clientX; drag.y = e.clientY; });
  addEventListener('pointerup', e => { if (!st.active || !drag) return; const tap = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8 && performance.now() - drag.t < 400; drag = null;
    if (!tap) return; if (st.vr){ setAuto(!st.auto); return; } pick(e.clientX, e.clientY); });
  R.domElement.addEventListener('wheel', e => { if (!st.active) return; e.preventDefault(); const [fx, fz] = flatDir(), k = (e.deltaY > 0 ? -1 : 1)*.8; st.x = clamp(st.x + fx*k, st.x0 - 2, st.x1 + 2); st.z = clamp((st.z || 0) + fz*k, -ZW, ZW); }, { passive: false });
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(cx, cy){
    ndc.set(cx/innerWidth*2 - 1, -cy/innerHeight*2 + 1); ray.setFromCamera(ndc, cam);
    const h = ray.intersectObjects(fish.flatMap(a => a.m.ms), false)[0]; if (!h) return;
    const r = h.object.userData.aq, spn = r.species.map(id => snap.species.find(s => s.id === id)?.name || '?').join(' × ') || 'ไม่ระบุ';
    D.toast(`${ROLES[r.role].ico} <b>${esc(r.name)}</b> ${r.gender === 'm' ? '♂' : '♀'} · ${esc(spn)} · ยาว ${fmtLen(r.len)}${r.gen > 1 ? ` · รุ่นที่ ${r.gen}` : ''}`, null, 4000);
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fdir = new THREE.Vector3(), facing = () => { cam.getWorldDirection(fdir); return fdir.x >= 0 ? 1 : -1; };
  const ZW = 2.4, flatDir = () => { cam.getWorldDirection(fdir); fdir.y = 0; if (fdir.lengthSq() < 1e-6) fdir.set(-Math.sin(st.yaw), 0, -Math.cos(st.yaw)); fdir.normalize(); return [fdir.x, fdir.z]; };   // where you look, flat on the floor   // walk along the tunnel the way you look
  function hold(id, dir){ const b = $(id); const on = e => { e.preventDefault(); st.walk = dir; }, off = () => { if (st.walk === dir) st.walk = 0; };
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off); }
  hold('aqFwd', 1); hold('aqBack', -1);
  function setAuto(v){ st.auto = v; st.turning = false; if (v) st.autoDir = facing(); updateBtns(); }

  // 🧭 phone motion sensor
  let ori = null, gyroOff = 0, gyroCal = false;
  const onOri = e => { if (e.alpha != null) ori = e; };
  const Z = new THREE.Vector3(0, 0, 1), q1 = new THREE.Quaternion(-Math.sqrt(.5), 0, 0, Math.sqrt(.5)), qd = new THREE.Quaternion(), q0 = new THREE.Quaternion(), eu = new THREE.Euler(), qy = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
  function deviceQuat(o){ const d = Math.PI/180, sa = (screen.orientation?.angle ?? window.orientation ?? 0)*d;
    eu.set(o.beta*d, o.alpha*d, -o.gamma*d, 'YXZ'); qd.setFromEuler(eu); qd.multiply(q1); qd.multiply(q0.setFromAxisAngle(Z, -sa)); return qd; }
  async function setGyro(v){
    if (v){
      if (typeof DeviceOrientationEvent === 'undefined'){ D.toast('เครื่องนี้ไม่มีเซ็นเซอร์หมุน ใช้นิ้ว/เมาส์ลากเพื่อหันมองแทน'); return false; }
      if (DeviceOrientationEvent.requestPermission){ try { if (await DeviceOrientationEvent.requestPermission() !== 'granted') throw 0; } catch { D.toast('ไม่ได้รับอนุญาตให้ใช้เซ็นเซอร์หมุน ใช้นิ้วลากเพื่อหันมองแทน'); return false; } }
      ori = null; gyroCal = false; addEventListener('deviceorientation', onOri); st.gyro = true; updateBtns();
      setTimeout(() => { if (st.gyro && !ori){ D.toast('โทรศัพท์/เบราว์เซอร์นี้ไม่ส่งการหมุนให้หน้านี้ ใช้นิ้วลากเพื่อหันมองแทน · แว่นกระดาษแบบหันตามหัวใช้ได้กับ Chrome บน Android', null, 9000); setGyro(false); } }, 1800);
      return true;
    }
    removeEventListener('deviceorientation', onOri); st.gyro = false; ori = null; updateBtns(); return false;
  }


  // 👓 cardboard VR: a real WebXR headset session where the browser has one (Chrome on Android), else split screen + motion sensor
  async function startXR(){
    try {
      const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
      R.xr.enabled = true; R.xr.setReferenceSpaceType('local'); R.xr.setFramebufferScaleFactor(touch ? .8 : 1); await R.xr.setSession(s); xr.on = true; xr.s = s;
      let last = performance.now();
      // window frames stop inside a headset session, so this loop also keeps the sea alive (births, deaths)
      R.setAnimationLoop(() => { const now = performance.now(), dt = Math.min(.05, (now - last)/1000); last = now; D.simTick(dt); step(dt); R.render(scene, cam); });
      s.addEventListener('select', () => setAuto(!st.auto));   // the cardboard button: stop / walk on
      s.addEventListener('end', () => { xr.on = false; xr.s = null; R.setAnimationLoop(null); R.xr.enabled = false; dolly.position.set(0, 0, 0); dolly.rotation.set(0, 0, 0);
        st.vr = false; document.body.classList.remove('aqvr'); setAuto(false); R.setSize(innerWidth, innerHeight); resize(); updateBtns(); sendPresence(true); updateTop(); });
      setAuto(true); return true;
    } catch (e){ console.warn('xr', e); return false; }
  }
  async function setVR(v){
    if (v === st.vr) return;
    if (!v && xr.on){ xr.s.end().catch(() => {}); return; }
    if (v) followCloud();
    if (v && xr.supported && await startXR()){ st.vr = true; updateBtns(); sendPresence(true); updateTop(); if (cloudMeta && st.src !== 'cloud') useCloud(cloudMeta); return; }
    st.vr = v; document.body.classList.toggle('aqvr', v);
    if (v){ try { await document.documentElement.requestFullscreen?.(); } catch {} try { await screen.orientation?.lock?.('landscape'); } catch {}
      if (!st.gyro) await setGyro(true); setAuto(true); stereo.setSize(innerWidth, innerHeight);
      if (cloudMeta && st.src !== 'cloud') useCloud(cloudMeta);
      D.toast('👓 ใส่โทรศัพท์ในแว่น VR แนวนอน · หันหัวเพื่อมองรอบ ๆ · เปิดเกมนี้บนคอมแล้วใช้ W A S D เดิน', null, 7000); }
    else { try { if (document.fullscreenElement) await document.exitFullscreen(); } catch {} R.setScissorTest(false); R.setViewport(0, 0, innerWidth, innerHeight); R.setSize(innerWidth, innerHeight); setAuto(false); }
    updateBtns(); sendPresence(true); updateTop();
  }

  // 🖥️ PC split screen for a phone headset fed by a screen-mirroring app: the computer renders both eyes, the mouse turns the head
  const MIR = Object.assign({ eye: 64, fov: 85 }, (() => { try { return JSON.parse(localStorage.getItem('aqMir')) || {}; } catch { return {}; } })());
  const mirApply = () => { stereo.setEyeSeparation(MIR.eye/1000); cam.fov = MIR.fov; cam.updateProjectionMatrix();
    $('aqMirEye').value = MIR.eye; $('aqMirEyeV').textContent = MIR.eye + ' มม.'; $('aqMirFov').value = MIR.fov; $('aqMirFovV').textContent = MIR.fov + '°';
    try { localStorage.setItem('aqMir', JSON.stringify(MIR)); } catch {} };
  async function setMirror(v){
    if (v === !!st.mirror) return;
    if (v && st.vr) await setVR(false);
    st.mirror = v; st.vr = v; document.body.classList.toggle('aqvr', v); document.body.classList.toggle('aqmir', v);
    if (v){ try { await document.documentElement.requestFullscreen?.(); } catch {} mirApply(); stereo.setSize(innerWidth, innerHeight); setAuto(false);
      D.toast('🖥️ จอ VR สำหรับสะท้อนไปโทรศัพท์ · คลิกจอแล้วขยับเมาส์เพื่อหันมอง · W A S D เดิน', null, 6000); }
    else { if (document.pointerLockElement) document.exitPointerLock(); try { if (document.fullscreenElement) await document.exitFullscreen(); } catch {}
      cam.fov = 72; cam.updateProjectionMatrix(); stereo.setEyeSeparation(.064); R.setScissorTest(false); R.setViewport(0, 0, innerWidth, innerHeight); R.setSize(innerWidth, innerHeight); resize(); }
    updateBtns(); sendPresence(true); updateTop();
  }
  document.addEventListener('pointerlockchange', () => document.body.classList.toggle('aqlock', document.pointerLockElement === R.domElement));
  addEventListener('mousemove', e => { if (!st.mirror || document.pointerLockElement !== R.domElement) return;
    st.yaw -= e.movementX*.0025; st.pitch = clamp(st.pitch - e.movementY*.0025, -1.3, 1.3); });
  function updateBtns(){ $('aqAuto').classList.toggle('on', st.auto); $('aqGyro').classList.toggle('on', st.gyro); $('aqVR').classList.toggle('on', st.vr && !st.mirror); $('aqMir').classList.toggle('on', !!st.mirror); }
  function statusText(){
    if (st.vr || st.deep){
      if (link.peer?.presence?.aq === 'pc') return '🖥️ เชื่อมกับคอมแล้ว · กด W A S D บนคอมเพื่อเดิน';
      if (link.peer) return '🖥️ เจอคอมแล้ว กำลังเปิดอควาเรียมบนคอม...';
      if (dbLedFresh()) return '🖥️ เชื่อมกับคอมแล้ว (ผ่านคลาวด์) · W A S D บนคอมเพื่อเดิน';
      if (link.status === 'err') return `⚠️ เชื่อมสดกับคอมไม่ได้ (${link.err || 'ไม่ทราบสาเหตุ'}) · เปิดเกมบนคอมไว้ ปลายังส่งผ่านคลาวด์ได้`;
      if (link.status === 'ok') return '🔎 ยังไม่พบคอม: เปิดเกมนี้บนคอม (ล็อกอินบัญชีเดียวกัน)';
      return window.claude?.use ? '🔌 กำลังเชื่อม...' : '';
    }
    const a = link.peer ? '🥽 เชื่อมกับแว่นแล้ว · หันหัว = หันมอง · W A S D = เดิน' : '';
    const b = pub.busy ? `☁️ กำลังส่งปลาไปโทรศัพท์ ${pub.prog}` : pub.err ? `⚠️ ส่งปลาไปคลาวด์ไม่สำเร็จ (${pub.err})` : pub.t && link.peer ? `☁️ ส่งปลาแล้ว ${cloudMeta?.fish?.length ?? ''} ตัว` : '';
    return [a, b].filter(Boolean).join(' · ');
  }
  function updateTop(){
    const i = secs.findIndex(s => st.x >= s.x0 && st.x < s.x1), sec = secs[i];
    $('aqSec').textContent = sec ? `ตู้ที่ ${i + 1}/${secs.length} · ${sec.title}${sec.kind === 'extinct' ? ' (สูญพันธุ์)' : ` · ${sec.all && sec.all.length > sec.list.length ? `โชว์ ${sec.list.length}/${sec.all.length}` : sec.list.length} ตัว`}` : st.x < st.x0 ? `ทางเข้า · ${secs.length} ตู้` : 'ทางออก';
    const s = statusText(); $('aqPair').textContent = s; $('aqStartStat').textContent = s;
    const n = snap ? snap.fish.length : 0;
    const src = (st.src === 'cloud' ? `☁️ ปลาจากคอม ${n} ตัว` : `🌊 ปลาในเครื่องนี้ ${n} ตัว`) + (frozen() ? ' · 🔒 ล็อกไว้ระหว่าง VR' : '');
    $('aqSrc').textContent = `${src} · ยาว ${Math.round(st.len)} ม. (ครึ่งหนึ่งของทะเล)`; $('aqStartSrc').textContent = src;
  }

  /* ---------- frame ---------- */
  const v3 = new THREE.Vector3(), des = new THREE.Vector3(), cw = new THREE.Vector3();
  let pubT = 0;
  function frame(dt){ if (xr.on) return; step(dt); if (st.vr) stereo.render(scene, cam); else R.render(scene, cam); }
  const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
  const dbLedFresh = () => !!(link.dbLed && performance.now() - link.dbLedAt < 5000 && st.src === 'cloud');
  // who leads this headset's walking: the computer, through the live room or (fallback) through the cloud
  function ledBy(){ if (!headset()) return null; const P = link.peer?.presence?.aq === 'pc' ? link.peer.presence : dbLedFresh() ? link.dbLed : null; if (!P) return null;
    const x = num(P.x) + (num(P.z) || 0)*1000; if (!isNaN(x) && x !== link.pcX){ if (link.pcX != null) link.pcMoveAt = performance.now(); link.pcX = x; }
    return performance.now() - (link.pcMoveAt || -1e9) < 4000 ? P : null; }
  function step(dt){
    Tm += dt; syncT += dt; pubT += dt;
    const fz = frozen(); if (wasFrozen && !fz){ syncT = 0; syncTo(st.src === 'cloud' && cloudMeta ? metaSn(cloudMeta) : D.snapshot()); } wasFrozen = fz;   // left VR: catch up
    if (syncT > 2){ syncT = 0; if (st.src === 'local') syncTo(D.snapshot()); updateTop(); }
    const pt = partner(); if (!!pt !== !!link.peer){ link.peer = pt; onPair(!!pt); } link.peer = pt;
    const P = ledBy(), led = !!P;
    if (led){
      const x = num(P.x), y = num(P.yaw), pi = num(P.pitch), z = num(P.z);
      if (x != null) st.x = lerp(st.x, clamp(x, st.x0 - 3, st.x1 + 3), Math.min(1, dt*10)); if (z != null) st.z = lerp(st.z || 0, clamp(z, -ZW, ZW), Math.min(1, dt*10)); if (y != null) st.yaw = y; if (pi != null) st.pitch = clamp(pi, -1.4, 1.4); st.turning = false;
    }
    // the computer keeps the phone's fish up to date
    if (!headset() && (!touch || pt) && pubT > 3){ pubT = 0; publish(); }
    if (!headset() && !touch && !pt) writeLive();
    // walking
    let mv = led ? 0 : st.walk, sd = 0;
    if (!led){ if (keys.has('w') || keys.has('arrowup')) mv = 1; if (keys.has('s') || keys.has('arrowdown')) mv = -1;
      if (keys.has('a')) sd = -1; if (keys.has('d')) sd = 1;
      if (keys.has('arrowleft')) st.yaw += dt*1.6; if (keys.has('arrowright')) st.yaw -= dt*1.6; }
    if (mv || sd){ const v = dt*(keys.has('shift') ? 5 : 2.2), [fx, fz] = flatDir(), n = Math.hypot(mv, sd) || 1; st.x += (mv*fx - sd*fz)*v/n; st.z += (mv*fz + sd*fx)*v/n; }
    else if (st.auto && !led){
      if (st.turning){ const tgt = st.autoDir > 0 ? -Math.PI/2 : Math.PI/2; let d = tgt - st.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); st.yaw += Math.sign(d)*Math.min(Math.abs(d), dt*.8); if (Math.abs(d) < .01) st.turning = false; }
      else { const near = secs.some(s => Math.abs(st.x - (s.x0 + 1.8)) < 2.5); st.tourV = lerp(st.tourV || 0, near ? .35 : 1.05, Math.min(1, dt*1.5)); st.x += st.autoDir*dt*st.tourV;
        if (st.x > st.x1 + 2 && st.autoDir > 0){ st.autoDir = -1; st.turning = true; } else if (st.x < st.x0 - 2 && st.autoDir < 0){ st.autoDir = 1; st.turning = true; } }
    }
    st.x = clamp(st.x, st.x0 - 3, st.x1 + 3); st.z = clamp(st.z || 0, -ZW, ZW);
    if (st.auto && !mv && !sd && !led) st.z = lerp(st.z, 0, Math.min(1, dt*.5));   // the tour keeps to the middle
    if (xr.on){ dolly.position.set(st.x, EYE, st.z); dolly.rotation.set(0, st.yaw, 0); }   // the headset pose is added on top by WebXR
    else {
      cam.position.set(st.x, EYE + Math.sin((st.x + st.z)*2.2)*.015*(mv || sd || st.auto ? 1 : 0), st.z);
      if (st.gyro && ori){
        const q = deviceQuat(ori);
        if (!gyroCal){ eu.setFromQuaternion(q, 'YXZ'); gyroOff = st.yaw - eu.y; gyroCal = true; st.yaw0 = st.yaw; }
        qy.setFromAxisAngle(Y, gyroOff + (st.yaw - st.yaw0)); cam.quaternion.copy(qy).multiply(q);
      } else if (!headset() && pt?.presence?.aq === 'vr' && validQ(pt.presence.q)){ hq.fromArray(pt.presence.q).normalize(); cam.quaternion.slerp(hq, Math.min(1, dt*14)); }   // the computer sees what the headset sees
      else cam.rotation.set(st.pitch, st.yaw, 0, 'YXZ');
    }
    sendPresence(false);
    // fish
    dolly.updateMatrixWorld(); cam.getWorldPosition(cw); const fr = Math.floor(Tm*60);
    // 🔍 standing at a sign: one fish of that tank swims up to the glass right next to it, so even tiny fish can be seen clearly
    const ns = secs.find(s => s.kind !== 'extinct' && Math.abs(cw.x - (s.x0 + 1.8)) < 4) || null;
    for (const s of secs){ if (s.kind === 'extinct') continue;
      if (!s.guide || s.guide.sec !== s || s.guide.dead){ const c0 = fish.filter(a => a.sec === s && a !== s.guide), sm = c0.filter(a => a.s <= 1.5), c = sm.length ? sm : c0;   // prefer a small fish: a giant one by the glass walls off the whole tunnel
        if (c.length){ s.guide = c[Math.floor(Math.random()*c.length)]; } else s.guide = null; } }
    for (const a of fish){
      const guide = a.sec.guide === a, show = guide && a.sec === ns, ds = show ? Math.max(a.s, .32) : a.s; a.disp = lerp(a.disp ?? a.s, ds, Math.min(1, dt*1.5)); a.grp.scale.setScalar(a.disp);
      const sp = SPD[a.rec.role]*(.7 + .4*Math.sqrt(a.s)); a.tT -= dt;
      const rmin = TR + .5 + a.disp*.35;
      if (guide){ const sc = a.sec, rr = rmin + .1 + (show ? 0 : .4) + Math.max(0, a.s - 1)*1.2, y = Math.min(EYE + .65 + a.disp*.3 + Math.sin(Tm*.5 + a.ph*.1)*.25, rr*.85);
        a.tgt.set(clamp(sc.x0 + 2.4 + Math.sin(Tm*.35 + a.rec.id)*.9, sc.x0 + .8, sc.x1 - .8), y, (sc.side || -1)*Math.sqrt(rr*rr - y*y)); a.tT = 3;
        if (a.pos.z*(sc.side || -1) < .3) a.tgt.set(a.tgt.x, rmin + 1.2, (sc.side || -1)*.8);   // on the far side of the tunnel: swim up and over it first
        const d = a.pos.distanceTo(a.tgt); des.subVectors(a.tgt, a.pos).normalize().multiplyScalar(Math.min(Math.max(sp*1.8, 1.2), d*1.2 + .15)); }
      else { if (a.tT < 0 || a.pos.distanceTo(a.tgt) < .8 + a.s*.5){ randIn(a.sec, a.s, a.tgt); a.tT = rand(4, 10); }
        des.subVectors(a.tgt, a.pos).normalize().multiplyScalar(sp); }
      const r = Math.hypot(a.pos.y, a.pos.z); if ((!guide || a.pos.z*(a.sec.side || -1) < .3) && r < rmin + .8){ des.y += a.pos.y/r*2; des.z += a.pos.z/r*2; }
      a.vel.lerp(des, Math.min(1, dt*(guide ? 1.6 : .9))); a.pos.addScaledVector(a.vel, dt);
      if (r < rmin){ const k = rmin/r; a.pos.y *= k; a.pos.z *= k; }
      a.pos.x = clamp(a.pos.x, a.sec.x0 + .3, a.sec.x1 - .3); a.pos.z = clamp(a.pos.z, -W + .3, W - .3); a.pos.y = clamp(a.pos.y, BOT + .3, TOP - .3);
      const hs = Math.hypot(a.vel.x, a.vel.z), spd = a.vel.length(); let yr = 0;
      if (hs > .03){ let d = Math.atan2(-a.vel.z, a.vel.x) - a.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const s = d*Math.min(1, dt*2.5); a.yaw += s; yr = s/Math.max(dt, 1e-3); }
      a.pitch = lerp(a.pitch, clamp(Math.atan2(a.vel.y, hs + .2), -.6, .6), Math.min(1, dt*2)); a.bend = lerp(a.bend, clamp(-yr*.15, -.35, .35), Math.min(1, dt*4));
      a.ph += dt*(2.2 + spd/Math.max(.25, a.s)*2.5)/Math.max(.5, Math.sqrt(a.s))*2.4; a.fph += dt*(3 + spd);
      a.grp.position.copy(a.pos); a.grp.rotation.set(0, a.yaw, a.pitch);
      const dist = cw.distanceTo(a.pos); a.grp.visible = show || dist < 40 + a.s*2; if (!a.grp.visible) continue;   // lost in the fog anyway
      const q = a.disp/Math.max(.1, dist); if (q < .03) continue; if (q < .1 && (fr + a.rec.id) % 3) continue;   // far fish: wiggle less often
      deformRig(a.m.rig, a.ph, a.fph, .05 + Math.min(.08, spd/Math.max(.3, a.s)*.06), a.bend);
    }
    causU.value = Tm; for (const r of rays){ const u = r.userData; r.material.opacity = Math.max(0, .05 + .05*Math.sin(Tm*.37 + u.ph) + .025*Math.sin(Tm*1.1 + u.ph*2)); r.position.x = u.x + Math.sin(Tm*.08 + u.ph)*1.2; r.rotation.z = u.rz + Math.sin(Tm*.13 + u.ph)*.06; }
    for (const s of secs) if (s.spin) s.spin.rotation.y += dt*.35;
    if (bubbles){ const p = bubbles.geometry.attributes.position.array; for (let i = 1; i < p.length; i += 3){ p[i] += dt*(.5 + (i % 7)*.08); if (p[i] > TOP) p[i] = BOT; } bubbles.geometry.attributes.position.needsUpdate = true; }
    const ix = secs.findIndex(s => st.x >= s.x0 && st.x < s.x1); if (ix !== st.lastSec){ st.lastSec = ix; updateTop(); }
  }

  /* ---------- 🥽 live pairing: your phone (headset) + your computer (W A S D), same Claude account ---------- */
  const link = { room: null, joining: false, peer: null, lastSend: 0, lastP: '', status: 'off', err: '', autoIn: false, dbLed: null, dbLedAt: 0 };
  const wq = new THREE.Quaternion(), hq = new THREE.Quaternion(), validQ = q => Array.isArray(q) && q.length === 4 && q.every(v => typeof v === 'number' && Number.isFinite(v)) && Math.hypot(...q) > .5;
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  async function roomJoin(){
    if (link.room || link.joining || !window.claude?.use) return; link.joining = true; link.status = 'connecting';
    try { const lobby = await withTimeout(window.claude.use('room'), 30000); if (!lobby) throw new Error('ใช้ห้องสดไม่ได้');
      let r; try { r = await lobby.join('aqvr'); } catch (e){ console.warn('join', e); r = lobby; }   // named rooms refused: use the page's own room
      link.room = r; link.status = 'ok';
      r.onPeers(() => {}, e => { if (link.room === r){ link.room = null; link.peer = null; link.status = 'err'; link.err = e?.code || ''; updateTop(); } });
      sendPresence(true);
    } catch (e){ console.warn('room', e); link.status = 'err'; link.err = e?.code || e?.message || ''; } finally { link.joining = false; if (st.active) updateTop(); }
  }
  // only your OWN other device counts, never someone else who has the page open
  function partnerAs(want){ if (!link.room) return null; let best = null;
    for (const p of link.room.peers()) if (p.isMe && !p.sameTab && want.includes(p.presence?.aq) && (!best || p.updatedAt > best.updatedAt)) best = p; return best; }
  const headset = () => st.active && ((st.vr && !st.mirror) || st.deep);   // (the PC split screen is not a headset: it leads itself)   // this device is (or is about to be) the headset
  const partner = () => partnerAs(headset() ? ['pc', 'sea'] : ['vr']);
  const r4 = v => Math.round(v*1e4)/1e4;
  function sendPresence(force){ if (!link.room) return; const now = performance.now(); if (!force && now - link.lastSend < 66) return;
    const p = !st.active ? { aq: arOn ? 'ar' : 'sea', x: null, z: null, yaw: null, pitch: null, q: null }
      : headset() ? { aq: 'vr', x: null, yaw: null, pitch: null, q: xr.on ? cam.getWorldQuaternion(wq).toArray().map(r4) : st.gyro && ori ? cam.quaternion.toArray().map(r4) : null }
      : { aq: 'pc', x: r4(st.x), z: r4(st.z || 0), yaw: r4(st.yaw), pitch: r4(st.pitch), q: null };
    const js = JSON.stringify(p); if (!force && js === link.lastP) return; link.lastSend = now; link.lastP = js;
    link.room.presence(p).catch(() => {}); }
  function onPair(on){
    updateTop();
    if (on) D.toast(headset() ? '🖥️ เจอคอมแล้ว! ใช้ W A S D บนคอมเพื่อเดิน หันหัวเพื่อมอง' : '🥽 เชื่อมกับแว่นในโทรศัพท์แล้ว! กด W A S D เพื่อเดิน จอคอมจะหันตามหัวของคุณ', null, 7000);
    else D.toast(headset() ? '🔌 หลุดจากคอม' : '🔌 แว่นหลุดการเชื่อมต่อ');
    if (on && !headset()) pubT = 99;   // send the fish right away
  }
  // the computer opens the aquarium by itself when your phone goes into VR
  setInterval(() => {
    if (!link.room) return;
    if (!st.active){ const p = partnerAs(['vr']); if (p && !link.autoIn){ link.autoIn = true; enter(); D.toast('🥽 โทรศัพท์เข้าโหมด VR แล้ว เปิดอควาเรียมให้อัตโนมัติ · ใช้ W A S D เดิน', null, 8000); } if (!p) link.autoIn = false; }
  }, 700);
  setTimeout(roomJoin, 1500);

  /* ---------- ☁️ cloud: the computer keeps its sea there, the phone follows it live ---------- */
  let dbP = null;
  async function cloudDB(){
    if (!window.claude?.use) return null;
    if (!dbP) dbP = (async () => { const [db, user] = await withTimeout(Promise.all([window.claude.use('db'), window.claude.use('user')]), 20000); if (!db || !user) return null; const id = await user.id(); return id ? { db, col: db.collection('data/users/' + id) } : null; })().catch(() => null);
    const r = await dbP; if (!r) dbP = null; return r;
  }
  const okMeta = m => m && Array.isArray(m.fish) && Array.isArray(m.species) && m.nd == null ? m : null;   // (older copies used another layout)
  async function cloudCheck(quiet){
    const c = await cloudDB(); if (!c){ if (!quiet) linkMsg('⚠️ เชื่อมคลาวด์ไม่ได้ (ต้องเปิดผ่าน claude.ai และล็อกอินอยู่)'); return null; }
    try { const s = await c.col.doc('aqMeta').get(); cloudMeta = s.exists ? okMeta(s.data()) : null; } catch (e){ console.warn(e); if (!quiet) linkMsg('⚠️ อ่านข้อมูลจากคลาวด์ไม่ได้'); }
    renderLink(); return cloudMeta;
  }
  // a drawing is a few pictures: stored in pieces so no single cloud document gets too big
  const CH = 200000;
  async function putDesign(c, id, urls){ const s = urls.map(u => u || '').join('\n'), n = Math.max(1, Math.ceil(s.length/CH));
    for (let i = 0; i < n; i++) await c.col.doc(`aqD_${id}_${i}`).set({ p: s.slice(i*CH, (i + 1)*CH), n }); }
  async function fetchDesign(id){ const c = await cloudDB(); if (!c) throw new Error('no cloud');
    const first = await c.col.doc(`aqD_${id}_0`).get(); if (!first.exists) throw new Error('missing design ' + id);
    const d0 = first.data(); let s = d0.p; for (let i = 1; i < d0.n; i++){ const d = await c.col.doc(`aqD_${id}_${i}`).get(); s += d.data().p; }
    return s.split('\n').map(u => u || null); }
  const pub = { busy: false, sig: '', t: 0, err: '', prog: '', have: new Set() };
  async function publish(force){
    if (pub.busy) return 0; const c = await cloudDB(); if (!c){ pub.err = 'ไม่ได้เปิดผ่าน claude.ai หรือไม่ได้ล็อกอิน'; updateTop(); return 0; }
    const sn = D.snapshot(true), sig = JSON.stringify([sn.fish.map(f => [f.id, f.d, f.species, f.role]), sn.species.map(s => [s.id, s.name, s.color, s.status, s.brood, s.model?.d])]);
    if (!force && sig === pub.sig) return pub.t; pub.busy = true; updateTop();
    try {
      const ids = Object.keys(sn.designs); let k = 0;
      for (const id of ids){ k++; if (pub.have.has(id)) continue; pub.prog = `${k}/${ids.length}`; updateTop();
        const ex = await c.col.doc(`aqD_${id}_0`).get(); if (!ex.exists) await putDesign(c, id, sn.designs[id].urls); pub.have.add(id); }
      const meta = { t: Date.now(), day: sn.day, species: sn.species, fish: sn.fish };
      await c.col.doc('aqMeta').set(meta); cloudMeta = meta; pub.sig = sig; pub.t = meta.t; pub.err = '';
    } catch (e){ console.warn(e); pub.err = e?.code || e?.message || 'error'; }
    pub.busy = false; pub.prog = ''; updateTop(); renderLink(); return pub.err ? 0 : pub.t;
  }
  // fallback when the live room is out: the computer's walking goes through the cloud too
  const live = { busy: false, last: 0, js: '' };
  async function writeLive(){
    const now = performance.now(); if (live.busy || now - live.last < 250) return;
    const d = { x: r4(st.x), z: r4(st.z || 0), yaw: r4(st.yaw), pitch: r4(st.pitch) }, js = JSON.stringify(d); if (js === live.js && now - live.last < 2000) return;
    const c = await cloudDB(); if (!c) return; live.busy = true; live.last = now; live.js = js;
    try { await c.col.doc('aqLive').set({ ...d, t: Date.now() }); } catch (e){ console.warn(e); } live.busy = false;
  }
  let unsub = null, liveUnsub = null, following = false;
  const metaSn = m => ({ day: m.day, species: m.species, fish: m.fish, designs: {} });
  function useCloud(m){ if (!okMeta(m)) return; st.src = 'cloud'; st.placed = false; build(metaSn(m)); }
  async function followCloud(){
    if (following) return; following = true; const c = await cloudDB(); if (!c){ following = false; return; }
    try {
      unsub = c.col.doc('aqMeta').onSnapshot(s => { const m = s.exists ? okMeta(s.data()) : null; if (!m) return; cloudMeta = m;
          if (st.src === 'cloud') syncTo(metaSn(m)); else if (st.active && (st.vr || st.deep)) useCloud(m);   // syncTo waits while in VR
          renderLink(); if (st.active) updateTop(); }, e => console.warn(e));
      liveUnsub = c.col.doc('aqLive').onSnapshot(s => { if (!s.exists) return; const d = s.data(); if (link.dbLed && d.t === link.dbLed.t) return; link.dbLed = d; link.dbLedAt = performance.now(); }, e => console.warn(e));
    } catch (e){ console.warn(e); following = false; }
  }
  function unfollowCloud(){ try { unsub?.(); liveUnsub?.(); } catch {} unsub = liveUnsub = null; following = false; link.dbLed = null; }
  function linkMsg(t){ $('aqLinkMsg').textContent = t; }
  function renderLink(){
    $('aqCloudInfo').textContent = cloudMeta ? `☁️ ในคลาวด์: ${cloudMeta.fish.length} ตัว · วันที่ ${Math.floor(cloudMeta.day) + 1} ในเกม · อัปเดตเมื่อ ${new Date(cloudMeta.t).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })}` : '☁️ ยังไม่มีทะเลในคลาวด์';
    $('aqDown').disabled = !cloudMeta; $('aqLocal').style.display = st.src === 'cloud' ? '' : 'none';
  }
  let qrDone = false;
  async function openLink(){
    $('aqModal').style.display = 'flex'; linkMsg(''); renderLink(); cloudCheck(true);
    if (qrDone) return; $('aqUrl').textContent = LINK;
    try { const mod = await withTimeout(import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm'), 8000); const qrcode = mod.default || mod;
      const q = qrcode(0, 'M'); q.addData(LINK); q.make(); const n = q.getModuleCount(), cs = 6, c = $('aqQR'); c.width = c.height = (n + 8)*cs; const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000'; for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + 4)*cs, (r + 4)*cs, cs, cs);
      c.style.display = 'block'; qrDone = true;
    } catch (e){ console.warn(e); $('aqQR').style.display = 'none'; }
  }
  $('aqUp').onclick = async () => { linkMsg('📤 กำลังส่ง...'); const t = await publish(true); linkMsg(t ? `✅ ส่งแล้ว ${cloudMeta.fish.length} ตัว` : `⚠️ ส่งไม่สำเร็จ: ${pub.err}`); };
  $('aqDown').onclick = async () => { const m = await cloudCheck(false); if (!m) return linkMsg('ยังไม่มีทะเลในคลาวด์'); followCloud(); useCloud(m); $('aqModal').style.display = 'none'; D.toast(`☁️ เปิดทะเลจากคลาวด์ (${m.fish.length} ตัว) อัปเดตสด`); };
  $('aqLocal').onclick = () => { unfollowCloud(); st.src = 'local'; st.placed = false; build(D.snapshot()); $('aqModal').style.display = 'none'; D.toast('🌊 กลับมาดูทะเลในเครื่องนี้'); };
  $('aqCopy').onclick = async () => { try { await navigator.clipboard.writeText(LINK); D.toast('📋 คัดลอกลิงก์แล้ว'); } catch { D.toast('คัดลอกไม่ได้ ลองกดค้างที่ลิงก์แทน'); } };

  // scanned the QR: straight into the aquarium, showing the computer's fish
  function deep(){ st.deep = true; enter(); followCloud(); $('aqStart').style.display = 'flex'; updateTop(); }
  $('aqGo').onclick = async () => { $('aqStart').style.display = 'none'; await setVR(true); };
  $('aqAuto').onclick = () => setAuto(!st.auto);
  $('aqGyro').onclick = () => setGyro(!st.gyro);
  $('aqVR').onclick = () => setVR(!st.vr);
  $('aqVRExit').onclick = e => { e.stopPropagation(); if (st.mirror) setMirror(false); else setVR(false); };
  $('aqMir').onclick = () => setMirror(!st.mirror);
  $('aqMirEye').oninput = e => { MIR.eye = +e.target.value; mirApply(); };
  $('aqMirFov').oninput = e => { MIR.fov = +e.target.value; mirApply(); };
  $('aqMirUI').addEventListener('pointerdown', e => e.stopPropagation());
  $('aqLink').onclick = openLink;
  $('aqExit').onclick = exit;
  // used by the AR mode: the computer sends its fish through the cloud, the phone reads them and says it is in AR
  const cloud = { publish, check: cloudCheck, meta: () => cloudMeta, design: k => designFD({ designs: {} }, k), pubState: () => pub, phoneOnline: () => !!partnerAs(['ar']),
    setAr: v => { arOn = v; roomJoin(); sendPresence(true); setTimeout(() => sendPresence(true), 1500); } };
  return { enter, exit, frame, deep, cloud, get active(){ return st.active; }, get xr(){ return xr.on; } };
}
